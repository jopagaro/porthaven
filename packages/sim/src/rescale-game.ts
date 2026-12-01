/**
 * One headless game for the economy-rescale study: game.ts's loop (AI brains in every
 * seat) plus the measurements the study needs: the largest rent per landing, what
 * each bankrupt seat paid just before it failed, the equity share of gross assets at
 * every quarter end, and the runner-up's last net worth.
 */
import { createAiDriver, seatDebts, type Brain } from "../../ai/src/index";
import { makeConfig, type Engine, type GameState, type SeatId } from "@lien/engine";
import type { GameOutcome, SeatOutcome, YearSnap } from "./game";

export interface RescaleExtra {
  /** Largest single rent / tram / utility fee paid seat → anyone in the game, cents. */
  maxRent: number;
  /** Largest street rent, cents. */
  maxStreetRent: number;
  /** Per bankruptcy: quarter, and the largest single rent the seat paid in that quarter or the one before. */
  busts: Array<{ seat: SeatId; quarter: number; maxRecentRent: number }>;
  /** Σ and count of (equity ÷ gross assets) over solvent seat-quarter-ends with gross > 0. */
  eqShareSum: number;
  eqShareN: number;
  /** Same, by year (index = year − 1), for the trend. */
  eqByYear: Array<[number, number]>;
  /** Winner's equity ÷ gross assets at the end (null when no winner). */
  winnerEqShare: number | null;
  /** Winner's final net worth and the runner-up's (last-bankrupt seat) net worth at its last solvent quarter end, cents. */
  winnerNw: number | null;
  runnerUpNw: number | null;
  /** Total stock purchases (bourse/buy + opening bell) by seats, cents, and dividends received. */
  stockBuys: number;
  /** Mean listed share price at the start, cents (to check the scale). */
  meanListPrice: number;
  /** Mean over the eight companies of P_ref ÷ listing price, at each year end. */
  priceRatio?: number[];
}

function equityOf(state: GameState, seat: SeatId): number {
  let equity = 0;
  const book = state.shares.holdings[seat] ?? {};
  for (const t of Object.keys(book)) {
    const c = state.modules.bourse?.companies?.[t];
    if (c && (book[t] ?? 0) > 0) equity += (book[t] ?? 0) * (c.refE4 / 1e4);
  }
  return equity;
}

function debtOf(state: GameState, seat: SeatId): number {
  return seatDebts(state, seat, state.modules.macro?.baseBp ?? 400).reduce((a, d) => a + d.owed, 0);
}

export interface RescaleGameSpec {
  seed: number;
  seats: Array<{ label: string; brain: Brain }>;
  maxQuarters: number;
  engine: Engine;
}

export function playRescaleGame(spec: RescaleGameSpec): GameOutcome & { x: RescaleExtra } {
  const t0 = Date.now();
  const eng = spec.engine;
  const n = spec.seats.length;
  const cfg = makeConfig({ seed: spec.seed, seatCount: n, seats: spec.seats.map((s) => ({ kind: "ai" as const, name: s.brain.personality.name, personality: s.brain.personality.configPersonality })) });
  let state = eng.newGame(cfg);
  const brains: Partial<Record<SeatId, Brain>> = {};
  spec.seats.forEach((s, i) => (brains[`s${i}` as SeatId] = s.brain));
  const driver = createAiDriver(eng, brains);
  const ids = state.seats.map((s) => s.id);
  const z = () => Object.fromEntries(ids.map((id) => [id, 0])) as Record<string, number>;
  const rent = z(), levSum = z(), levN = z(), levPeak = z(), hm = z();
  const bankruptQ: Record<string, number> = {};
  const lastNw: Record<string, number> = {};
  const recentRents: Record<string, Array<[number, number]>> = {};
  const snapshots: YearSnap[] = [];
  const phases: string[] = [];
  const x: RescaleExtra = { maxRent: 0, maxStreetRent: 0, busts: [], eqShareSum: 0, eqShareN: 0, eqByYear: [], winnerEqShare: null, winnerNw: null, runnerUpNw: null, stockBuys: 0, meanListPrice: 0, priceRatio: [] };
  const listRef: Record<string, number> = {};
  {
    const cs = Object.values((state.modules.bourse?.companies ?? {}) as Record<string, { refE4: number }>);
    x.meanListPrice = cs.length ? cs.reduce((a, c) => a + c.refE4 / 1e4, 0) / cs.length : 0;
    for (const [t, c] of Object.entries((state.modules.bourse?.companies ?? {}) as Record<string, { refE4: number }>)) listRef[t] = c.refE4;
  }
  let turns = 0, actions = 0, refusals = 0;
  let error: string | null = null;
  const max = 2_000_000;
  try {
    while (state.status === "playing" && actions < max && state.clock.quarter <= spec.maxQuarters) {
      const before = state;
      const r = driver.step(state);
      if (!r) {
        error = `no actor (phase ${state.turn.phase})`;
        break;
      }
      actions += 1;
      refusals += r.refusals;
      if (r.action.type === "banking/hmBorrow") hm[r.seat] = (hm[r.seat] ?? 0) + 1;
      if (r.action.type === "bourse/buy" || r.action.type === "bourse/openingBell") {
        const d = (before.ledger.cash[r.seat] ?? 0) - (r.state.ledger.cash[r.seat] ?? 0);
        if (d > 0) x.stockBuys += d;
      }
      for (const e of r.events) {
        if (e.type === "core/turnStarted") turns += 1;
        else if (e.type === "property/rentPaid") {
          if (rent[e.owner] !== undefined && e.owner !== e.payer) rent[e.owner]! += e.cents;
          if (e.cents > x.maxRent) x.maxRent = e.cents;
          if (e.kind === "rent" && e.cents > x.maxStreetRent) x.maxStreetRent = e.cents;
          (recentRents[e.payer] ??= []).push([r.state.clock.quarter, e.cents]);
        } else if (e.type === "core/seatBankrupt") {
          const q = r.state.clock.quarter;
          bankruptQ[e.seat] = q;
          const rr = (recentRents[e.seat] ?? []).filter(([qq]) => qq >= q - 1).reduce((a, [, c]) => Math.max(a, c), 0);
          x.busts.push({ seat: e.seat, quarter: q, maxRecentRent: rr });
        } else if (e.type === "core/quarterEnded") {
          phases.push(String(r.state.modules.macro?.phase ?? "?"));
          if (e.quarter % 4 === 0) {
            const act = r.state.seats.filter((s) => s.status === "active");
            snapshots.push({ quarter: e.quarter, active: act.length, moneySupply: e.moneySupply, netWorths: act.map((s) => eng.netWorth(r.state, s.id)) });
            const cs = (r.state.modules.bourse?.companies ?? {}) as Record<string, { refE4: number }>;
            const ratios = Object.keys(listRef).filter((t) => cs[t]).map((t) => cs[t]!.refE4 / listRef[t]!);
            x.priceRatio!.push(ratios.length ? ratios.reduce((a, b) => a + b, 0) / ratios.length : 0);
          }
          const yi = Math.floor((e.quarter - 1) / 4);
          for (const id of ids) {
            if (r.state.seats.find((s) => s.id === id)?.status !== "active") continue;
            const nw = eng.netWorth(r.state, id);
            lastNw[id] = nw;
            const debt = debtOf(r.state, id);
            const gross = nw + debt;
            if (gross > 0) {
              const share = Math.min(1, equityOf(r.state, id) / gross);
              x.eqShareSum += share;
              x.eqShareN += 1;
              while (x.eqByYear.length <= yi) x.eqByYear.push([0, 0]);
              x.eqByYear[yi]![0] += share;
              x.eqByYear[yi]![1] += 1;
            }
            const l = debt <= 0 ? 0 : gross <= 0 ? 1 : Math.min(1, debt / gross);
            levSum[id]! += l;
            levN[id]! += 1;
            if (l > levPeak[id]!) levPeak[id] = l;
          }
          // Keep the per-seat rent memory short.
          for (const k of Object.keys(recentRents)) recentRents[k] = recentRents[k]!.filter(([qq]) => qq >= e.quarter - 1);
        }
      }
      state = r.state;
    }
    if (state.status === "playing" && !error && state.clock.quarter <= spec.maxQuarters) error = `action cap ${max} reached at Q${state.clock.quarter}`;
  } catch (e) {
    error = e instanceof Error ? `${e.message}`.slice(0, 300) : String(e);
  }
  const res = state.result;
  const unfinished = !error && state.status === "playing";
  const winner = res?.winner ?? null;
  const seats: SeatOutcome[] = ids.map((id, i) => {
    const nw = res?.netWorth?.[id] ?? eng.netWorth(state, id);
    const eq = equityOf(state, id);
    return {
      seat: id,
      label: spec.seats[i]!.label,
      finalNetWorth: nw,
      bankrupt: state.seats[i]!.status === "bankrupt",
      bankruptQuarter: bankruptQ[id] ?? null,
      rentReceived: rent[id]!,
      meanLeverage: levN[id]! ? levSum[id]! / levN[id]! : 0,
      peakLeverage: levPeak[id]!,
      equityShare: nw > 0 ? Math.min(1, eq / nw) : 0,
      harbourmasterLoans: hm[id]!,
      deedsBought: 0,
      auctionsWon: 0,
      auctionSpend: 0,
      auctionList: 0,
      deedsQ8: null,
      levelsQ8: null,
      chartersQ8: null,
    };
  });
  if (winner && !error) {
    const nw = eng.netWorth(state, winner);
    const gross = nw + debtOf(state, winner);
    x.winnerEqShare = gross > 0 ? Math.min(1, equityOf(state, winner) / gross) : null;
    x.winnerNw = nw;
    const last = [...x.busts].sort((a, b) => b.quarter - a.quarter)[0];
    x.runnerUpNw = last ? lastNw[last.seat] ?? null : null;
  }
  const ms = state.modules.macro?.moneySupply ?? [];
  let growth: number | null = null;
  if (ms.length >= 2) {
    const first = ms[0]!.supplyCents;
    const lastS = ms[ms.length - 1]!.supplyCents;
    const years = (ms.length - 1) / 4;
    if (first > 0 && lastS > 0 && years > 0) growth = (Math.pow(lastS / first, 1 / years) - 1) * 10000;
  }
  if (!error) {
    const act = state.seats.filter((s) => s.status === "active");
    snapshots.push({ quarter: state.clock.quarter, active: act.length, moneySupply: ms.length ? ms[ms.length - 1]!.supplyCents : 0, netWorths: act.map((s) => eng.netWorth(state, s.id)) });
  }
  return {
    seed: spec.seed,
    seats,
    winner,
    winnerLabel: winner ? spec.seats[Number(winner.slice(1))]!.label : null,
    reason: res?.reason ?? (error ? "error" : "unfinished"),
    unfinished,
    quarters: res ? state.clock.quarter : Math.min(state.clock.quarter, spec.maxQuarters),
    turns,
    snapshots,
    actions,
    refusals,
    phases,
    moneyGrowthBpPerYear: growth,
    ms: Date.now() - t0,
    error,
    x,
  };
}
