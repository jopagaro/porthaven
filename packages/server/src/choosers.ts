/**
 * The AI choosers that play empty or abandoned seats: the cautious random-legal
 * fallback, and the adapter that turns an AI module's exports into a chooser.
 *
 * Pure (no Node APIs): loading the AI package from disk lives in ai.ts.
 */
import type { Action, Engine, GameState, PendingDecision, SeatId } from "@lien/engine";
import { answersFor } from "./act";

// ------------------------------------------------------------------ choosers

export interface ChooseContext {
  engine: Engine;
  mode: "answer" | "turn";
  /** Desk actions this seat's AI already took this turn. */
  extraThisTurn: number;
  /** Deterministic random in [0, 1). */
  rnd: () => number;
}

export type Chooser = (state: GameState, seat: SeatId, ctx: ChooseContext) => Action | null | Promise<Action | null>;

/** Desk actions the fallback never takes on its own (they ruin seats or need judgement). */
const RISKY = /hm|bribe|smuggl|short|margin|takeLoan|fileSuit|rumour|ipo|tenderOffer|issueBond|propose|table|report|counterSue|appeal|poisonPill|squeezeOut|payPoliceChief|rescue|mortgage|demolish|antagonise|requestPardon|setPayout/i;

/** The cautious random-legal fallback. */
export const fallbackChooser: Chooser = (state, seat, ctx) => {
  const { engine, rnd } = ctx;
  if (state.status !== "playing") return null;
  if (state.pending.length > 0) {
    for (const p of state.pending) {
      const answers = answersFor(engine, state, p, seat);
      if (answers.length) return pickAnswer(state, seat, p, answers, rnd);
    }
    // Named by a decision but with no recognisable answer: anything of that module.
    for (const p of state.pending) {
      if (!p.seats.includes(seat)) continue;
      const any = engine.legalActions(state, seat).filter((a) => a.type.startsWith(`${p.module}/`));
      if (any.length) return any[Math.floor(rnd() * any.length)]!;
    }
    return null;
  }
  if (state.turn.active !== seat) return null;
  const legal = engine.legalActions(state, seat);
  const core = legal.filter((a) => a.type.startsWith("core/"));
  const desk = legal.filter((a) => !a.type.startsWith("core/") && !RISKY.test(a.type));
  if (desk.length > 0 && ctx.extraThisTurn < 2 && rnd() < 0.15) return desk[Math.floor(rnd() * desk.length)]!;
  return core.find((a) => a.type === "core/roll") ?? core.find((a) => a.type === "core/endTurn") ?? legal[0] ?? null;
};

function pickAnswer(state: GameState, seat: SeatId, p: PendingDecision, answers: Action[], rnd: () => number): Action {
  const cash = state.ledger.cash[seat] ?? 0;
  const cents = (a: Action) => {
    const v = (a as { cents?: unknown }).cents;
    return typeof v === "number" ? v : 0;
  };
  switch (p.kind) {
    case "buyOrDecline": {
      const price = typeof p.data.price === "number" ? p.data.price : Infinity;
      const buy = answers.find((a) => a.type === "property/buy");
      const decline = answers.find((a) => a.type === "property/decline");
      if (buy && cash >= price * 2 && rnd() < 0.7) return buy;
      return decline ?? buy ?? answers[0]!;
    }
    case "englishAuction": {
      const pass = answers.find((a) => a.type === "property/pass");
      const bids = answers.filter((a) => a.type === "property/bid" && cents(a) * 3 <= cash).sort((x, y) => cents(x) - cents(y));
      if (bids.length && rnd() < 0.35) return bids[0]!;
      return pass ?? bids[0] ?? answers[0]!;
    }
    default: {
      // Sealed bids, tenders and other choices: the smallest (a pass) most of the time.
      const sorted = [...answers].sort((x, y) => cents(x) - cents(y));
      if (sorted.length > 1 && rnd() < 0.2) return sorted[1]!;
      return sorted[0]!;
    }
  }
}

// ------------------------------------------------------------------ the AI package

export interface LoadedAi {
  name: string;
  /** Personality ids to give AI seats in the engine config (a room deals them out without repeats while they last). */
  personalities: readonly string[];
  /** The names the personalities go by at the table ("Baron Ashgrove"), when the module says. */
  names?: Readonly<Record<string, string>>;
  /** A chooser for one room (it may keep per-seat memory). `difficulty` overrides the package default (a room's aiDifficulty). */
  createChooser(engine: Engine, opts?: { difficulty?: string }): Chooser;
}

type Fn = (...args: unknown[]) => unknown;

/**
 * @lien/ai's own API (packages/ai): `createAiDriver(engine, brains)` with
 * `rivalBrain(id, difficulty)` and `RIVAL_IDS`. The driver decides and applies for
 * the seat whose brain is present; the room re-applies the chosen action itself so
 * it lands in the room's log (apply is pure, so the result is identical).
 */
function adaptLienAi(ns: Record<string, unknown>, source: string, difficulty: string): LoadedAi | null {
  const createAiDriver = ns.createAiDriver as Fn | undefined;
  const rivalBrain = ns.rivalBrain as Fn | undefined;
  const ids = ns.RIVAL_IDS as readonly string[] | undefined;
  if (typeof createAiDriver !== "function" || typeof rivalBrain !== "function" || !Array.isArray(ids) || ids.length === 0) return null;
  const rivals = ns.RIVALS as Record<string, { name?: unknown }> | undefined;
  const names: Record<string, string> = {};
  for (const id of ids) {
    const n = rivals?.[id]?.name;
    if (typeof n === "string" && n) names[id] = n;
  }
  const known = new Set(["easy", "normal", "hard", "master"]);
  return {
    name: `${source} (createAiDriver, ${difficulty})`,
    personalities: ids,
    names,
    createChooser(engine, opts) {
      const level = opts?.difficulty && known.has(opts.difficulty) ? opts.difficulty : difficulty;
      const brains: Record<string, unknown> = {};
      const driver = createAiDriver(engine, brains) as { step(s: GameState): { action: Action } | null };
      return (state, seat) => {
        const idx = Number(seat.slice(1));
        const configured = state.config.seats[idx]?.personality;
        const id = configured && ids.includes(configured) ? configured : ids[idx % ids.length]!;
        for (const k of Object.keys(brains)) delete brains[k];
        brains[seat] = rivalBrain(id, level);
        const r = driver.step(state);
        return r && (r.action as { seat?: unknown }).seat === seat ? r.action : null;
      };
    },
  };
}

const CHOOSER_NAMES = ["chooseAction", "decideAction", "pickAction", "nextAction", "choose"];

/**
 * Adapt whatever an AI module exports into a LoadedAi, or null when nothing fits.
 * Recognised, in order: @lien/ai's `createAiDriver` + `rivalBrain` + `RIVAL_IDS`; then
 * a plain function `chooseAction | decideAction | pickAction | nextAction | choose`
 * called as `(state, seat, { engine, rng, mode })`, returning an Action or a Docket item.
 */
export function adaptAiModule(mod: Record<string, unknown>, source: string, difficulty = "normal"): LoadedAi | null {
  const ns: Record<string, unknown> = { ...(typeof mod.default === "object" && mod.default ? (mod.default as Record<string, unknown>) : {}), ...mod };
  const lien = adaptLienAi(ns, source, difficulty);
  if (lien) return lien;
  for (const n of CHOOSER_NAMES) {
    const f = ns[n];
    if (typeof f !== "function") continue;
    return {
      name: `${source}:${n}`,
      personalities: [],
      createChooser: () => wrap((s, seat, ctx) => (f as Fn)(s, seat, { engine: ctx.engine, rng: ctx.rnd, mode: ctx.mode })),
    };
  }
  return null;
}

/** Normalise the AI's return value (an Action, a Docket item, or { action }) to an Action. */
function wrap(f: (s: GameState, seat: SeatId, ctx: ChooseContext) => unknown): Chooser {
  const norm = (v: unknown): Action | null => {
    if (!v || typeof v !== "object") return null;
    const o = v as { type?: unknown; action?: unknown };
    if (typeof o.type === "string") return v as Action;
    if (o.action && typeof o.action === "object" && typeof (o.action as { type?: unknown }).type === "string") return o.action as Action;
    return null;
  };
  return (s, seat, ctx) => {
    const r = f(s, seat, ctx);
    if (r && typeof (r as Promise<unknown>).then === "function") return (r as Promise<unknown>).then(norm);
    return norm(r);
  };
}

/** mulberry32: a small seeded PRNG for AI choices (outside the engine; never Math.random). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
