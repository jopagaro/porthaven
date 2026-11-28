/**
 * On other players' turns (GAME_DESIGN §3.7), as a property test: four AI magnates play,
 * and between their moves random seats that are NOT the active seat place Bourse orders
 * and make, sign, decline and withdraw contracts. Every interleaved Docket line applies
 * (a line the Docket offers never throws), the ledger invariants hold after every action,
 * own-turn lines stay greyed "Only on your turn" for those seats, and the games go on.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  BOARD,
  MODULES,
  ONLY_ON_YOUR_TURN,
  checkInvariants,
  createEngine,
  isEngineError,
  makeConfig,
  turnRuleOf,
  type Action,
  type GameState,
  type SeatId,
} from "@lien/engine";
import { refPriceCents } from "@lien/engine/src/modules/bourse/market";
import { RIVALS, RIVAL_IDS, createAiDriver, rivalBrain, type Brain } from "../src/index";

const engine = createEngine(MODULES);
const SEATS = 4;

/** Test-only PRNG (mulberry32): never Math.random, so every run is reproducible. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function setup(seed: number): { s: GameState; brains: Record<SeatId, Brain> } {
  const ids = Array.from({ length: SEATS }, (_, i) => RIVAL_IDS[(i + seed) % RIVAL_IDS.length]!);
  const cfg = makeConfig({ seed, seatCount: SEATS, seats: ids.map((id) => ({ kind: "ai" as const, name: RIVALS[id].name, personality: RIVALS[id].configPersonality })) });
  const brains = Object.fromEntries(ids.map((id, i) => [`s${i}`, rivalBrain(id, (["easy", "normal", "hard", "master"] as const)[i % 4])])) as Record<SeatId, Brain>;
  return { s: engine.newGame(cfg), brains };
}

const clause = (id: string, action: Record<string, unknown>, trigger: Record<string, unknown> = { kind: "immediately" }) => ({ id, trigger, action, penalty: null, repeat: false, governing: null });

/** A random, plausible deal from `from` to `to` (it may still be refused: proposals are not Docket lines). */
function randomDraft(s: GameState, from: SeatId, to: SeatId, r: () => number): Record<string, unknown> | null {
  const kind = Math.floor(r() * 3);
  let clauses: unknown[] = [];
  if (kind === 0) {
    const deeds = s.lots.filter((l) => l.owner === from && !l.mortgaged && l.level === 0).map((l) => l.square);
    if (!deeds.length) return null;
    const sq = deeds[Math.floor(r() * deeds.length)]!;
    const price = Math.floor((((BOARD[sq] as { price?: number }).price ?? 10_000) * (0.6 + r())) / 100) * 100;
    clauses = [clause("deed", { kind: "transfer_deed", from, to, square: sq }), clause("pay", { kind: "pay", from: to, to: from, cents: price })];
  } else if (kind === 1) {
    const book = s.shares.holdings[from] ?? {};
    const tickers = Object.keys(book).filter((t) => (book[t] ?? 0) > 0);
    if (!tickers.length) return null;
    const t = tickers[Math.floor(r() * tickers.length)]!;
    const qty = 1 + Math.floor(r() * Math.min(10, book[t]!));
    clauses = [clause("shares", { kind: "transfer_shares", from, to, ticker: t, qty, priceCents: Math.max(1, Math.round(refPriceCents(s, t) * (0.9 + 0.2 * r()))) })];
  } else {
    const q = s.clock.quarter;
    clauses = [clause("annuity", { kind: "pay", from, to, cents: 100 * (1 + Math.floor(r() * 20)) }, { kind: "every_quarter", from: q + 1, to: q + 2 })];
  }
  return { title: "Off-turn deal", parties: [from, to], clauses, collateral: [], registered: r() < 0.5, expiryQuarter: null, governing: "exact" };
}

interface Tally {
  lines: number;
  /** Lines applied while a decision (buy-or-decline, auction...) was pending. */
  duringPending: number;
  proposals: number;
  activated: number;
  lineErrors: string[];
}

/** One off-turn act by a random seat that is not the active seat. */
function offTurnAct(s: GameState, r: () => number, t: Tally): GameState {
  const others = s.seats.filter((x) => x.status === "active" && x.id !== s.turn.active).map((x) => x.id);
  if (!others.length) return s;
  const seat = others[Math.floor(r() * others.length)]!;

  // The Docket mirrors the rule for this seat.
  const full = engine.fullDocket(s, seat);
  for (const l of full)
    if (turnRuleOf(MODULES, l.action.type) === "own") {
      expect(l.available, `${l.action.type} offered to ${seat} off-turn`).toBe(false);
      expect(l.reason).toBe(ONLY_ON_YOUR_TURN);
    }
  const offTurn = engine.docket(s, seat).filter((d) => turnRuleOf(MODULES, d.action.type) === "offTurn");
  for (const d of engine.docket(s, seat)) expect(turnRuleOf(MODULES, d.action.type), d.action.type).not.toBe("own");

  let action: Action | null = null;
  let fromDocket = false;
  if (offTurn.length && r() < 0.7) {
    // Answer open offers often (sign / decline / withdraw), else any order.
    const deals = offTurn.filter((d) => d.action.type.startsWith("contracts/"));
    const pool = deals.length && r() < 0.5 ? deals : offTurn;
    action = pool[Math.floor(r() * pool.length)]!.action;
    fromDocket = true;
  } else {
    const to = s.seats.filter((x) => x.status === "active" && x.id !== seat).map((x) => x.id);
    const d = to.length ? randomDraft(s, seat, to[Math.floor(r() * to.length)]!, r) : null;
    if (d) action = { type: "contracts/propose", seat, draft: d } as unknown as Action;
  }
  if (!action) return s;
  try {
    const res = engine.apply(s, action);
    expect(checkInvariants(res.state)).toEqual([]);
    if (fromDocket) t.lines += 1;
    else t.proposals += 1;
    if (fromDocket && s.pending.length > 0) t.duringPending += 1;
    if (res.events.some((e) => e.type === "contracts/activated")) t.activated += 1;
    return res.state;
  } catch (e) {
    if (!isEngineError(e)) throw e;
    if (fromDocket) t.lineErrors.push(`${JSON.stringify(action)} → ${e.message}`);
    return s;
  }
}

function play(seed: number, opts: { steps: number; maxQuarter: number; pOff: number }): { s: GameState; t: Tally } {
  const r = prng(seed ^ 0x2545f491);
  let { s, brains } = setup(seed);
  const driver = createAiDriver(engine, brains);
  const t: Tally = { lines: 0, duringPending: 0, proposals: 0, activated: 0, lineErrors: [] };
  for (let i = 0; i < opts.steps && s.status === "playing" && s.clock.quarter <= opts.maxQuarter; i++) {
    const step = driver.step(s);
    if (!step) break;
    s = step.state;
    expect(checkInvariants(s), `after ${step.action.type}`).toEqual([]);
    if (r() < opts.pOff) {
      const k = 1 + Math.floor(r() * 3);
      for (let j = 0; j < k && s.status === "playing"; j++) s = offTurnAct(s, r, t);
    }
  }
  return { s, t };
}

describe("off-turn Bourse orders and deals interleaved into AI games (property test)", () => {
  it("keep every ledger invariant, never throw from a Docket line, and leave the games playable", () => {
    const totals: Tally = { lines: 0, duringPending: 0, proposals: 0, activated: 0, lineErrors: [] };
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1_000_000 }), (seed) => {
        const { s, t } = play(seed, { steps: 2500, maxQuarter: 10, pOff: 0.3 });
        expect(t.lineErrors, `seed ${seed}`).toEqual([]);
        expect(s.status === "playing" || s.status === "over").toBe(true);
        totals.lines += t.lines;
        totals.duringPending += t.duringPending;
        totals.proposals += t.proposals;
        totals.activated += t.activated;
      }),
      { numRuns: 6, seed: 20261127 },
    );
    // The interleaving really happened.
    expect(totals.lines).toBeGreaterThan(300);
    expect(totals.duringPending).toBeGreaterThan(0);
    expect(totals.proposals).toBeGreaterThan(10);
    expect(totals.activated).toBeGreaterThan(5);
    console.log(`OFFTURN ${JSON.stringify({ ...totals, lineErrors: totals.lineErrors.length })}`);
  }, 600_000);
});
