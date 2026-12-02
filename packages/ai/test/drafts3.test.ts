/**
 * The rivals price every clause the Notary can draft (planner draftTerms) instead of refusing the
 * clever ones: a loan they make, restrictions, vote pledges, rent waivers, options, bonds and notes.
 * They refuse only a negative value or a risk they cannot bound (a naked call, an unsecured handshake
 * loan to a poor credit, free text), and counter a near miss with a cash term. Seat-scoped: what
 * they read comes from their own view.
 */
import { describe, expect, it } from "vitest";
import { MODULES, createEngine, deepClone, makeConfig, type Action, type GameState, type SeatId } from "@lien/engine";
import type { Clause, ContractDraft } from "../src/engine";
import { COUNTER_PREFIX, RIVALS, createAiDriver, decide, draftTerms, newMemo, rivalBrain, type Brain, type RivalId } from "../src/index";
import { makeCtx } from "../src/planner";

const engine = createEngine(MODULES);
type Obj = Record<string, any>;
const IDS: RivalId[] = ["hollis", "vell", "sol", "ashgrove"];

function brains(): Partial<Record<SeatId, Brain>> {
  const b: Partial<Record<SeatId, Brain>> = {};
  IDS.forEach((id, i) => (b[`s${i}` as SeatId] = rivalBrain(id, "master")));
  return b;
}

/** An edition-3 game played by the rivals until `seat` is at its desk, at least `minTurn` turns in. */
function toDesk(seed: number, seat: SeatId, minTurn: number): GameState {
  let s = engine.newGame({ ...makeConfig({ seed, seatCount: 4, seats: IDS.map((id) => ({ kind: "ai" as const, name: RIVALS[id].name, personality: RIVALS[id].configPersonality })) }), rulesVersion: 3 });
  const driver = createAiDriver(engine, brains());
  for (let i = 0; i < 40000; i++) {
    if (s.turn.turnNumber >= minTurn && s.turn.active === seat && s.turn.phase === "desk" && s.pending.length === 0) return s;
    s = driver.step(s)!.state;
  }
  throw new Error("never reached the desk");
}

const clause = (id: string, action: Clause["action"]): Clause => ({ id, trigger: { kind: "immediately" }, action, penalty: null, repeat: false, governing: null });
function draft(title: string, clauses: Clause[], extra: Partial<ContractDraft> = {}): ContractDraft {
  return { title, parties: ["s0", "s1"], clauses, collateral: [], registered: true, expiryQuarter: null, governing: "exact", ...extra };
}
const pay = (from: SeatId, to: SeatId, cents: number) => clause("pay", { kind: "pay", from, to, cents });

/** Hollis (s0) at its desk with cash to lend; the proposer is s1. */
const BASE = (() => {
  const s = deepClone(toDesk(23, "s0", 3));
  const cash = s.ledger.cash as Record<string, number>;
  cash.s0 = (cash.s0 ?? 0) + 300_000;
  cash.ECONOMY = (cash.ECONOMY ?? 0) - 300_000;
  return s;
})();
const valueTo = (s: GameState, d: ContractDraft, seat: SeatId = "s0", proposer: SeatId = "s1") => draftTerms(makeCtx(engine, s, seat, rivalBrain(IDS[Number(seat.slice(1))]!, "master"), newMemo(s.turn.turnNumber)), d, proposer).val;

describe("a loan the rival makes", () => {
  const loan = (rateBp: number, collateral: number[], extra: Partial<ContractDraft> = {}) =>
    draft("Loan", [clause("loan", { kind: "loan", lender: "s0", borrower: "s1", principalCents: 50_000, rateBp, termQuarters: 8, schedule: "annuity", collateral })], extra);
  it("lends at a fair rate with security, not below its hurdle", () => {
    const s = deepClone(BASE);
    const sq = s.lots.find((l) => l.owner === null && l.square > 30)!.square;
    s.lots[sq]!.owner = "s1";
    const secured = { collateral: [{ party: "s1" as SeatId, asset: { kind: "deed" as const, square: sq } }] };
    expect(valueTo(s, loan(2400, [0], secured))).toBeGreaterThan(0);
    expect(valueTo(s, loan(300, [0], secured))).toBeLessThan(0);
    // Unsecured costs it more than secured at the same rate.
    expect(valueTo(s, loan(1200, []))).toBeLessThan(valueTo(s, loan(1200, [0], secured)));
  });
  it("never lends what it cannot spare, nor on a handshake to a poor credit", () => {
    const s = deepClone(BASE);
    expect(valueTo(s, draft("Big", [clause("loan", { kind: "loan", lender: "s0", borrower: "s1", principalCents: 50_000_000, rateBp: 3000, termQuarters: 4, schedule: "bullet", collateral: [] })]))).toBe(-Infinity);
    (s.modules.banking as Obj).credit.s1.rating = "B";
    expect(valueTo(s, loan(3000, [], { registered: false }))).toBe(-Infinity);
  });
});

describe("restrictions, vote pledges and rent waivers, priced in cash", () => {
  it("signs a no-build covenant on a ward it does not hold for a fee, and asks more where it holds streets", () => {
    const s = deepClone(BASE);
    const ward = 8; // Crown Heights: 37, 39
    s.lots[37]!.owner = null;
    s.lots[39]!.owner = null;
    const cov = (cents: number) => draft("Covenant", [clause("r", { kind: "restrict", party: "s0", beneficiary: "s1", what: "no_build", target: { kind: "ward", ward } }), pay("s1", "s0", cents)], { expiryQuarter: s.clock.quarter + 4 });
    expect(valueTo(s, cov(0))).toBeLessThan(0);
    expect(valueTo(s, cov(5_000))).toBeGreaterThan(0);
    const held = deepClone(s);
    held.lots[37]!.owner = "s0";
    expect(valueTo(held, cov(5_000))).toBeLessThan(valueTo(s, cov(5_000)));
  });
  it("prices a vote pledge (dearer with the leader) and a rent waiver, and takes them for enough", () => {
    const s = deepClone(BASE);
    const vote = (cents: number) => draft("Votes", [clause("v", { kind: "vote_with", party: "s0", other: "s1", items: "all" }), pay("s1", "s0", cents)], { expiryQuarter: s.clock.quarter + 2 });
    expect(valueTo(s, vote(0))).toBeLessThan(0);
    expect(valueTo(s, vote(200_000))).toBeGreaterThan(0);
    const sq = s.lots.find((l) => l.owner === null && l.square > 30)!.square;
    s.lots[sq]!.owner = "s0";
    const waive = (cents: number) => draft("Waiver", [clause("w", { kind: "rent_waiver", owner: "s0", beneficiary: "s1", square: sq }), pay("s1", "s0", cents)], { expiryQuarter: s.clock.quarter + 4 });
    expect(valueTo(s, waive(0))).toBeLessThan(0);
    expect(valueTo(s, waive(100_000))).toBeGreaterThan(0);
  });
  it("still will not bind itself to free text (a gentleman's clause it cannot price)", () => {
    const s = deepClone(BASE);
    expect(valueTo(s, draft("Word", [clause("g", { kind: "gentleman", party: "s0", beneficiary: "s1", text: "be nice" }), pay("s1", "s0", 100_000)]))).toBe(-Infinity);
  });
});

describe("options", () => {
  it("writes a covered call for its premium but never a naked one; buys a call below its value", () => {
    const s = deepClone(BASE);
    const t = "PGZ";
    const opt = (holder: SeatId, writer: SeatId, premium: number) =>
      draft("Option", [clause("o", { kind: "option", holder, writer, ticker: t, qty: 10, strikeCents: 1e9, expiryQuarter: s.clock.quarter + 2, right: "call", settlement: "cash", exercise: "european", premiumCents: premium })]);
    expect(valueTo(s, opt("s1", "s0", 5_000))).toBe(-Infinity); // s0 holds no PGZ: naked
    (s.shares.holdings as Obj).s0 = { ...((s.shares.holdings as Obj).s0 ?? {}), [t]: 10 };
    expect(valueTo(s, opt("s1", "s0", 5_000))).toBeGreaterThan(0); // far out of the money: the premium is profit
    expect(valueTo(s, opt("s0", "s1", 5_000))).toBeLessThan(0); // and paying it for that call is not
  });
});

describe("bonds and notes at their value", () => {
  const PLAYED = (() => toDesk(29, "s0", 120))();
  it("buys a note under its expected recovery, not over what is owed", () => {
    const s = deepClone(PLAYED);
    const note = Object.values(s.positions).find((p) => p.module === "banking" && p.status === "open" && p.debtor !== "s0" && p.principal > 0);
    expect(note).toBeDefined();
    (note as Obj).creditor = "s1";
    const buy = (cents: number) => draft("Note", [clause("n", { kind: "transfer_note", from: "s1", to: "s0", position: note!.id, priceCents: cents })]);
    expect(valueTo(s, buy(Math.round(note!.principal * 0.5)))).toBeGreaterThan(0);
    expect(valueTo(s, buy(Math.round(note!.principal * 1.5)))).toBeLessThan(0);
  });
  it("prices a bond at the issuer's curve", () => {
    const s = deepClone(PLAYED);
    const bond = Object.values(s.bonds.issues).find((b) => b.status === "active");
    expect(bond).toBeDefined();
    if (!bond) return;
    const buy = (unit: number) => draft("Bond", [clause("b", { kind: "transfer_bonds", from: "s1", to: "s0", bond: bond.id, units: 2, priceCents: unit })]);
    expect(valueTo(s, buy(Math.round(bond.faceCents * 0.5)))).toBeGreaterThan(0);
    expect(valueTo(s, buy(Math.round(bond.faceCents * 2)))).toBeLessThan(0);
  });
});

describe("a counter-offer", () => {
  it("counters a near-miss covenant with the cash that makes it worth signing, and the engine takes the counter", () => {
    const s = deepClone(BASE);
    s.lots[37]!.owner = null;
    s.lots[39]!.owner = null;
    const offer = draft("Covenant", [clause("r", { kind: "restrict", party: "s0", beneficiary: "s1", what: "no_build", target: { kind: "ward", ward: 8 } }), pay("s1", "s0", 500)], { expiryQuarter: s.clock.quarter + 4 });
    expect(valueTo(s, offer)).toBeLessThan(0);
    const r = engine.apply(s, { type: "contracts/propose", seat: "s1", draft: offer } as Action);
    const d = decide(engine, r.state, "s0", rivalBrain("hollis", "master"), newMemo(r.state.turn.turnNumber))!;
    const counter = d.considered.find((c) => c.action.type === "contracts/propose" && ((c.action as Obj).draft.title as string).startsWith(COUNTER_PREFIX));
    expect(counter).toBeDefined();
    // It goes before the decline of the original (a counter is a decline plus a new proposal).
    const decline = d.considered.find((c) => c.action.type === "contracts/reject");
    expect(counter!.score).toBeGreaterThan(decline!.score);
    const cd = (counter!.action as Obj).draft as ContractDraft;
    const extra = cd.clauses.find((c) => c.id === "counter-pay")!.action as Obj;
    expect(extra).toMatchObject({ kind: "pay", from: "s1", to: "s0" });
    expect(valueTo(r.state, cd, "s0", "s0")).toBeGreaterThan(0);
    const r2 = engine.apply(r.state, counter!.action);
    expect(r2.events.some((e) => e.type === "contracts/proposed")).toBe(true);
  });
  it("never counters a counter-offer, nor a deal it will not sign at any price", () => {
    const s = deepClone(BASE);
    const ctx = makeCtx(engine, s, "s0", rivalBrain("hollis", "master"), newMemo(s.turn.turnNumber));
    const word = draft("Word", [clause("g", { kind: "gentleman", party: "s0", beneficiary: "s1", text: "be nice" })]);
    expect(draftTerms(ctx, word, "s1").val).toBe(-Infinity);
    const again = draft(`${COUNTER_PREFIX}Covenant`, [clause("r", { kind: "restrict", party: "s0", beneficiary: "s1", what: "no_build", target: { kind: "ward", ward: 8 } })], { expiryQuarter: s.clock.quarter + 4 });
    const r = engine.apply(s, { type: "contracts/propose", seat: "s1", draft: again } as Action);
    const d = decide(engine, r.state, "s0", rivalBrain("hollis", "master"), newMemo(r.state.turn.turnNumber))!;
    expect(d.considered.some((c) => c.action.type === "contracts/propose" && ((c.action as Obj).draft.title as string).startsWith(COUNTER_PREFIX + COUNTER_PREFIX))).toBe(false);
  });
});
