/**
 * Smoke-simulation harness: simple random-legal-action bots play seeded games
 * through the real module registry. Bots draw from their own seeded PRNG (not
 * the engine's streams, and never Math.random), so a game is a pure function of
 * its seed; the recorded action log replays it exactly.
 */
import {
  MODULES,
  checkInvariants,
  createEngine,
  makeConfig,
  type Action,
  type BackgroundId,
  type ConfigInput,
  type Engine,
  type GameState,
  type SeatId,
} from "../../src/index";

export const realEngine: Engine = createEngine(MODULES);

/** mulberry32: a tiny seeded PRNG for the bots (test-only, outside the engine). */
export function botRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BACKGROUNDS: (BackgroundId | null)[] = [null, "oldMoney", "selfMade", "exBanker", "unionMan", "barrister", "speculator", "partyMan", "harbourRat"];

/**
 * A seeded smoke config. Even seeds are solo games (one human; every seat may carry
 * a background, §16.3); odd seeds are multiplayer (several humans), where makeConfig
 * drops backgrounds so every seat is identical.
 */
export function simConfig(seed: number, seats = 6): ConfigInput {
  const r = botRng(seed ^ 0x9e3779b9);
  const solo = seed % 2 === 0;
  return {
    seed,
    seatCount: seats,
    // Every third seed switches on both optional instant victories (§16.2).
    ...(seed % 3 === 0 ? { instantVictories: ["mayor", "monopolist"] as const } : {}),
    seats: Array.from({ length: seats }, (_, i) => {
      const human = i === 0 || r() < 0.3;
      return {
        kind: i === 0 || (!solo && human) ? ("human" as const) : ("ai" as const),
        background: BACKGROUNDS[Math.floor(r() * BACKGROUNDS.length)]!,
      };
    }),
  };
}

export interface SimOptions {
  /** Max module (non-core) actions a seat takes per turn before rolling / ending. */
  maxExtraPerTurn?: number;
  /** Probability of taking a module action when one is available (vs. a core action). */
  pExtra?: number;
  /** Check M/S/B/L after every action (the reducer does too; this double-checks the returned state). */
  checkEveryAction?: boolean;
  /** Hard cap on actions. */
  budget?: number;
  /**
   * Harness safety cap (not a game rule; the game has no time limit): stop once the
   * clock passes this quarter and report the game as unfinished. Default 16.
   */
  maxQuarters?: number;
}

export interface SimResult {
  state: GameState;
  actions: Action[];
  /** Actions the Docket listed that then threw (should be 0). */
  docketErrors: { action: Action; error: string }[];
  /** The quarter the game reached when it ended or the harness stopped it. */
  quarters: number;
  /** True when the harness's quarter cap stopped a game that was still being played. */
  unfinished: boolean;
  turns: number;
  bankrupt: number;
  stuck: string | null;
  /** Lowest / highest seat cash seen after any action (cents). */
  minSeatCash: number;
  maxSeatCash: number;
}

/** Bot temperament by seed: from cautious (rarely leaves roll / end turn) to hyperactive. */
export function botOptions(seed: number): SimOptions {
  const k = seed % 4;
  return { pExtra: [0.15, 0.35, 0.6, 0.85][k]!, maxExtraPerTurn: [2, 3, 6, 10][k]! };
}

/** Who must act next: the first pending decision's seats, else the active seat. */
function actors(s: GameState): SeatId[] {
  if (s.pending.length > 0) {
    const seats = new Set<SeatId>();
    for (const p of s.pending) for (const x of p.seats) seats.add(x);
    return [...seats];
  }
  return [s.turn.active];
}

const isCore = (a: Action) => a.type.startsWith("core/");

export function playGame(engine: Engine, config: ConfigInput, opts: SimOptions = {}): SimResult {
  const { maxExtraPerTurn = 3, pExtra = 0.35, checkEveryAction = true, budget = 40_000, maxQuarters = 16 } = opts;
  const rnd = botRng((config.seed as number) ^ 0x5bd1e995);
  let s = engine.newGame(makeConfig({ rulesVersion: 2, ...config })); // edition 2 unless the config names another
  const actions: Action[] = [];
  const docketErrors: SimResult["docketErrors"] = [];
  let extraThisTurn = 0;
  let lastTurn = s.turn.turnNumber;
  let stuck: string | null = null;
  let minSeatCash = Infinity;
  let maxSeatCash = -Infinity;

  for (let i = 0; i < budget && s.status === "playing" && s.clock.quarter <= maxQuarters; i++) {
    if (s.turn.turnNumber !== lastTurn) {
      lastTurn = s.turn.turnNumber;
      extraThisTurn = 0;
    }
    const pendingMode = s.pending.length > 0;
    let candidates: Action[] = [];
    if (pendingMode) {
      // Answer the oldest pending decision: its own module's actions for its seats.
      const p = s.pending[0]!;
      for (const seat of p.seats) candidates.push(...engine.legalActions(s, seat).filter((a) => a.type.startsWith(`${p.module}/`)));
      if (candidates.length === 0) for (const seat of actors(s)) candidates.push(...engine.legalActions(s, seat).filter((a) => !isCore(a)));
    } else candidates = engine.legalActions(s, s.turn.active);
    if (candidates.length === 0) {
      stuck = `no legal action in phase ${s.turn.phase} (pending: ${s.pending.map((p) => `${p.module}/${p.kind}[${p.seats.join(",")}]`).join(" ") || "none"})`;
      break;
    }
    const core = candidates.filter(isCore);
    const extra = candidates.filter((a) => !isCore(a));
    let a: Action;
    if (pendingMode || core.length === 0) a = extra[Math.floor(rnd() * extra.length)]!;
    else if (extra.length > 0 && extraThisTurn < maxExtraPerTurn && rnd() < pExtra) {
      a = extra[Math.floor(rnd() * extra.length)]!;
      extraThisTurn += 1;
    } else a = core.find((x) => x.type === "core/roll") ?? core[0]!;

    let next: GameState;
    try {
      next = engine.apply(s, a, { checkInvariants: !checkEveryAction }).state;
    } catch (e) {
      if (e instanceof Error && /INVARIANT_VIOLATION|invariant/.test(e.message)) throw e;
      docketErrors.push({ action: a, error: e instanceof Error ? e.message : String(e) });
      // A listed action that throws is a Docket bug; fall back to a core move so the game goes on.
      const fallback = core.find((x) => x.type === "core/roll") ?? core[0];
      if (!fallback || pendingMode) {
        stuck = `docket action threw with no fallback: ${a.type}: ${docketErrors.at(-1)!.error}`;
        break;
      }
      a = fallback;
      next = engine.apply(s, a, { checkInvariants: !checkEveryAction }).state;
    }
    if (checkEveryAction) {
      const errs = checkInvariants(next);
      if (errs.length) throw new Error(`invariants after ${a.type} (action ${actions.length}): ${errs.join("; ")}`);
    }
    actions.push(a);
    s = next;
    for (const seat of s.seats) {
      const c = s.ledger.cash[seat.id]!;
      if (c < minSeatCash) minSeatCash = c;
      if (c > maxSeatCash) maxSeatCash = c;
    }
  }
  const unfinished = !stuck && s.status === "playing" && s.clock.quarter > maxQuarters;
  if (!stuck && s.status === "playing" && !unfinished) stuck = `budget of ${budget} actions exhausted at quarter ${s.clock.quarter}`;
  return {
    state: s,
    actions,
    docketErrors,
    quarters: s.clock.quarter,
    unfinished,
    turns: s.turn.turnNumber,
    bankrupt: s.seats.filter((x) => x.status === "bankrupt").length,
    stuck,
    minSeatCash,
    maxSeatCash,
  };
}
