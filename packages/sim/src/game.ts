/**
 * One headless game: AI brains in every seat, played to the end, with the
 * per-seat measurements the tournaments need. The sim is an omniscient
 * observer: it may read hidden state (the true cycle phase) for analysis, but
 * the AI never does.
 */
import { MODULES, createEngine, makeConfig, type Engine, type GameState, type SeatId } from "@lien/engine";
import { createAiDriver, seatDebts, type Brain } from "../../ai/src/index";
import { restrictedEngine } from "./pressure";

export const engine: Engine = createEngine(MODULES);

export interface SeatSpec {
  /** Label used in reports (policy or rival id). */
  label: string;
  brain: Brain;
}

export interface GameSpec {
  seed: number;
  seats: SeatSpec[];
  /** Optional instant victories to switch on (GAME_DESIGN §16.2). Default: none. */
  instantVictories?: Array<"mayor" | "monopolist">;
  /**
   * Harness safety cap, not a game rule (the game has no time limit): stop once the
   * clock passes this quarter and report the game as "unfinished". Default 40.
   */
  maxQuarters?: number;
  /** Hard cap on actions (guards against a runaway game; reported as an error). */
  maxActions?: number;
  /** Engine to play with (a sim-only rule variant, see pressure.ts). Default: the stock engine. */
  engine?: Engine;
  /** Seats that may not acquire deeds (pure Bourse traders, see pressure.ts). */
  traders?: SeatId[];
}

/** A snapshot taken at the end of every fourth quarter (and at the end of the game). */
export interface YearSnap {
  quarter: number;
  active: number;
  /** Money supply M at the quarter end, cents. */
  moneySupply: number;
  /** Net worth of each solvent seat, cents, in seat order. */
  netWorths: number[];
}

/** Default harness cap: ten in-game years. */
export const DEFAULT_MAX_QUARTERS = 40;

export interface SeatOutcome {
  seat: SeatId;
  label: string;
  finalNetWorth: number;
  bankrupt: boolean;
  bankruptQuarter: number | null;
  /** Rent, tram and utility fees received from other seats (dice luck). */
  rentReceived: number;
  /** Mean of quarter-end leverage (debt ÷ assets) while solvent. */
  meanLeverage: number;
  peakLeverage: number;
  /** Equity value at the end ÷ final net worth (0 when net worth ≤ 0). */
  equityShare: number;
  harbourmasterLoans: number;
}

export interface GameOutcome {
  seed: number;
  seats: SeatOutcome[];
  winner: SeatId | null;
  winnerLabel: string | null;
  /** The engine's reason, or "unfinished" when the harness's quarter cap stopped the game. */
  reason: string;
  /** True when the quarter cap stopped a game that still had two or more solvent seats. */
  unfinished: boolean;
  quarters: number;
  /** Seat turns started (a turn with doubles counts once). */
  turns: number;
  /** Per-year snapshots (every fourth quarter end). */
  snapshots: YearSnap[];
  actions: number;
  refusals: number;
  /** True phase at the end of each quarter (index 0 = Q1). */
  phases: string[];
  /** Money supply growth per year, bp, compounded over the game (ECONOMY_MATH §14). */
  moneyGrowthBpPerYear: number | null;
  ms: number;
  error: string | null;
}

function leverageOf(state: GameState, seat: SeatId): number {
  const nw = engine.netWorth(state, seat);
  const debt = seatDebts(state, seat, state.modules.macro?.baseBp ?? 400).reduce((a, d) => a + d.owed, 0);
  if (debt <= 0) return 0;
  const assets = nw + debt;
  return assets <= 0 ? 1 : Math.min(1, debt / assets);
}

function snap(state: GameState, quarter: number, moneySupply: number): YearSnap {
  const act = state.seats.filter((s) => s.status === "active");
  return { quarter, active: act.length, moneySupply, netWorths: act.map((s) => engine.netWorth(state, s.id)) };
}

export function playGame(spec: GameSpec): GameOutcome {
  const t0 = Date.now();
  const n = spec.seats.length;
  const cfg = makeConfig({
    seed: spec.seed,
    seatCount: n,
    ...(spec.instantVictories ? { instantVictories: spec.instantVictories } : {}),
    // Pure traders sit as "human" seats driven by their AI brain, so the engine's own §3.4
    // auction bidder (which bids for "ai" seats) never wins them a deed.
    seats: spec.seats.map((s, i) => ({ kind: spec.traders?.includes(`s${i}` as SeatId) ? ("human" as const) : ("ai" as const), name: s.brain.personality.name, personality: s.brain.personality.configPersonality })),
  });
  let state = (spec.engine ?? engine).newGame(cfg);
  const brains: Partial<Record<SeatId, Brain>> = {};
  spec.seats.forEach((s, i) => (brains[`s${i}` as SeatId] = s.brain));
  const eng = spec.traders?.length ? restrictedEngine(spec.engine ?? engine, spec.traders) : spec.engine ?? engine;
  const driver = createAiDriver(eng, brains);
  const snapshots: YearSnap[] = [];
  let turns = 0;
  const ids = state.seats.map((s) => s.id);
  const rent: Record<string, number> = {};
  const levSum: Record<string, number> = {};
  const levN: Record<string, number> = {};
  const levPeak: Record<string, number> = {};
  const bankruptQ: Record<string, number> = {};
  const hm: Record<string, number> = {};
  const phases: string[] = [];
  for (const id of ids) {
    rent[id] = 0;
    levSum[id] = 0;
    levN[id] = 0;
    levPeak[id] = 0;
    hm[id] = 0;
  }
  let actions = 0;
  let refusals = 0;
  let error: string | null = null;
  const max = spec.maxActions ?? 60_000;
  const maxQuarters = spec.maxQuarters ?? DEFAULT_MAX_QUARTERS;
  try {
    while (state.status === "playing" && actions < max && state.clock.quarter <= maxQuarters) {
      const r = driver.step(state);
      if (!r) {
        error = `no actor (phase ${state.turn.phase})`;
        break;
      }
      actions += 1;
      refusals += r.refusals;
      if (r.action.type === "banking/hmBorrow") hm[r.seat] = (hm[r.seat] ?? 0) + 1;
      for (const e of r.events) {
        if (e.type === "core/turnStarted") turns += 1;
        else if (e.type === "property/rentPaid") {
          if (rent[e.owner] !== undefined && e.owner !== e.payer) rent[e.owner]! += e.cents;
        } else if (e.type === "core/seatBankrupt") {
          bankruptQ[e.seat] = r.state.clock.quarter;
        } else if (e.type === "core/quarterEnded") {
          phases.push(String(r.state.modules.macro?.phase ?? "?"));
          if (e.quarter % 4 === 0) snapshots.push(snap(r.state, e.quarter, e.moneySupply));
          for (const id of ids) {
            if (r.state.seats.find((s) => s.id === id)?.status !== "active") continue;
            const l = leverageOf(r.state, id);
            levSum[id]! += l;
            levN[id]! += 1;
            if (l > levPeak[id]!) levPeak[id] = l;
          }
        }
      }
      state = r.state;
    }
    if (state.status === "playing" && !error && state.clock.quarter <= maxQuarters) error = `action cap ${max} reached at Q${state.clock.quarter}`;
  } catch (e) {
    error = e instanceof Error ? `${e.message}`.slice(0, 300) : String(e);
  }
  const res = state.result;
  const unfinished = !error && state.status === "playing";
  const seats: SeatOutcome[] = ids.map((id, i) => {
    const nw = res?.netWorth?.[id] ?? engine.netWorth(state, id);
    let equity = 0;
    const book = state.shares.holdings[id] ?? {};
    for (const t of Object.keys(book)) {
      const c = state.modules.bourse?.companies?.[t];
      if (c && (book[t] ?? 0) > 0) equity += (book[t] ?? 0) * (c.refE4 / 1e4);
    }
    return {
      seat: id,
      label: spec.seats[i]!.label,
      finalNetWorth: nw,
      bankrupt: state.seats[i]!.status === "bankrupt",
      bankruptQuarter: bankruptQ[id] ?? null,
      rentReceived: rent[id]!,
      meanLeverage: levN[id]! ? levSum[id]! / levN[id]! : 0,
      peakLeverage: levPeak[id]!,
      equityShare: nw > 0 ? Math.min(1, equity / nw) : 0,
      harbourmasterLoans: hm[id]!,
    };
  });
  const ms = state.modules.macro?.moneySupply ?? [];
  let growth: number | null = null;
  if (ms.length >= 2) {
    const first = ms[0]!.supplyCents;
    const last = ms[ms.length - 1]!.supplyCents;
    const years = (ms.length - 1) / 4;
    // Compound annual growth. The old simple average ((last/first − 1) / years) grows
    // with game length for the same yearly rate: a 10-year game at 20% a year read 52%.
    if (first > 0 && last > 0 && years > 0) growth = (Math.pow(last / first, 1 / years) - 1) * 10000;
  }
  const winner = res?.winner ?? null;
  if (!error) snapshots.push(snap(state, state.clock.quarter, ms.length ? ms[ms.length - 1]!.supplyCents : 0));
  return {
    seed: spec.seed,
    seats,
    winner,
    winnerLabel: winner ? spec.seats[Number(winner.slice(1))]!.label : null,
    reason: res?.reason ?? (error ? "error" : "unfinished"),
    unfinished,
    quarters: res ? state.clock.quarter : Math.min(state.clock.quarter, maxQuarters),
    turns,
    snapshots,
    actions,
    refusals,
    phases,
    moneyGrowthBpPerYear: growth,
    ms: Date.now() - t0,
    error,
  };
}
