/**
 * Rules edition 3 at the Notary (docs/MULTIPLAYER_ECONOMY.md §2 rules 11–13, §4 holes 1, 4, 5):
 * the whole-deal gift tax, gifts reversed at the giver's receivership, no rent waivers or no-bid
 * clauses between players at a multiplayer table, the usury cap and equal instalments on contract
 * loans, and notes and bonds sold on through the Notary. Editions 1–2 are untouched.
 */
import { describe, expect, it } from "vitest";
import {
  MODULES,
  checkInvariants,
  createEngine,
  deepClone,
  isEngineError,
  makeConfig,
  type Action,
  type GameEvent,
  type GameState,
  type SeatId,
} from "../../../src/index";
import { ctxFor, makeRuntime } from "../../../src/core/runtime";
import { setLotOwner } from "../../../src/core/tables";
import { enterReceivership } from "../../../src/modules/banking/insolvency";
import { owedNow } from "../../../src/modules/banking/common";
import { settleRequestsOf, tableRequests } from "../../../src/modules/banking/table";
import { assessedValue } from "../../../src/modules/banking/valuation";
import { dealSides, wholeDealTax } from "../../../src/modules/contracts/edition3";
import type { ContractDraft } from "../../../src/modules/contracts/dsl";
import { applyAs } from "../../helpers/turn";
import { clause, draft } from "./helpers";

const E = createEngine(MODULES);

function start(v: number, opts: { solo?: boolean; seed?: number } = {}): GameState {
  const seats = Array.from({ length: 4 }, (_, i) => ({ kind: (opts.solo && i > 0 ? "ai" : "human") as "ai" | "human", name: `P${i}` }));
  const base = makeConfig({ seatCount: 4, seed: opts.seed ?? 5, seats });
  return E.newGame({ ...base, rulesVersion: v });
}
function edit(s: GameState, f: (d: GameState) => void): GameState {
  const d = deepClone(s);
  f(d);
  return d;
}
const cash = (s: GameState, e: string) => s.ledger.cash[e] ?? 0;
const ofType = <T extends GameEvent["type"]>(ev: GameEvent[], t: T) => ev.filter((e) => e.type === t) as Array<Extract<GameEvent, { type: T }>>;
function code(f: () => unknown): string {
  try {
    f();
  } catch (e) {
    if (isEngineError(e)) return e.code;
    throw e;
  }
  return "OK";
}
/** Propose with the first party and have every other party sign (the full engine). */
function signAll(s: GameState, d: ContractDraft): { state: GameState; events: GameEvent[] } {
  let r = E.apply(s, { type: "contracts/propose", seat: d.parties[0]!, draft: d } as Action);
  const id = ofType(r.events, "contracts/proposed")[0]!.contract;
  const events = [...r.events];
  for (const p of d.parties.slice(1)) {
    r = E.apply(r.state, { type: "contracts/sign", seat: p, contract: id } as Action);
    events.push(...r.events);
  }
  expect(checkInvariants(r.state)).toEqual([]);
  return { state: r.state, events };
}
const withDeed = (v: number, o: { solo?: boolean } = {}) => edit(start(v, o), (d) => setLotOwner(d, 39, "s0"));
const gift = (): ContractDraft =>
  draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s0", to: "s1", cents: 150_000 }), clause("c2", { kind: "transfer_deed", from: "s0", to: "s1", square: 39 })]);

describe("editions 1–2 are untouched", () => {
  it("a gift of cash and a deed pays only the registration fee", () => {
    const r = signAll(withDeed(2), gift());
    expect(ofType(r.events, "contracts/giftTax")).toHaveLength(0);
    expect(r.state.lots[39]!.owner).toBe("s1");
  });
  it("rent waivers, interest-only loans and high rates are allowed; note sales are not", () => {
    const s = withDeed(2);
    expect(code(() => signAll(s, draft(["s0", "s1"], [clause("w", { kind: "rent_waiver", owner: "s0", beneficiary: "s1", square: 39 })], { expiryQuarter: 4 })))).toBe("OK");
    const loan = (rateBp: number, schedule: "annuity" | "interest_only") =>
      draft(["s0", "s1"], [clause("l", { kind: "loan", lender: "s0", borrower: "s1", principalCents: 10_000, rateBp, termQuarters: 4, schedule, collateral: [] })], { expiryQuarter: 8 });
    expect(code(() => signAll(s, loan(3000, "interest_only")))).toBe("OK");
    expect(code(() => signAll(s, draft(["s0", "s1"], [clause("n", { kind: "transfer_note", from: "s0", to: "s1", position: "P1", priceCents: 0 })])))).not.toBe("OK");
  });
});

describe("hole 1: the whole deal is valued, and a gift outside ±25% is taxed half the gap", () => {
  it("a gift of ƒ1,500 and a deed costs the favoured side half of it", () => {
    const s = withDeed(3);
    const value = 150_000 + assessedValue(s, 39);
    expect(dealSides(s, gift()).s1).toEqual({ given: 0, received: value });
    const r = signAll(s, gift());
    const t = ofType(r.events, "contracts/giftTax");
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ payer: "s1", cents: Math.round(value / 2) });
    expect(cash(r.state, "s1")).toBe(cash(s, "s1") + 150_000 - Math.round(value / 2));
  });

  it("a deed sold near its value is not taxed, and share sales are valued with the rest of the deal", () => {
    const s = withDeed(3);
    const v = assessedValue(s, 39);
    const sale = draft(["s0", "s1"], [clause("d", { kind: "transfer_deed", from: "s0", to: "s1", square: 39 }), clause("p", { kind: "pay", from: "s1", to: "s0", cents: Math.round(v * 0.8) })]);
    expect(wholeDealTax(s, sale)).toEqual({});
    expect(ofType(signAll(s, sale).events, "contracts/giftTax")).toHaveLength(0);
    // a cheap deed at 60% is a gift of the gap
    const cheap = draft(["s0", "s1"], [clause("d", { kind: "transfer_deed", from: "s0", to: "s1", square: 39 }), clause("p", { kind: "pay", from: "s1", to: "s0", cents: Math.round(v * 0.6) })]);
    expect(wholeDealTax(s, cheap).s1).toBe(Math.round((v - Math.round(v * 0.6)) / 2));
  });
});

describe("hole 4: gifts come back at the giver's receivership", () => {
  it("what the favoured party gained (less its gift tax) is returned to the estate", () => {
    const s = withDeed(3);
    const r = signAll(s, gift());
    const value = 150_000 + assessedValue(s, 39);
    const tax = Math.round(value / 2);
    const d = deepClone(r.state);
    const rt = makeRuntime(d, E.modules);
    const before1 = cash(d, "s1");
    enterReceivership(ctxFor(rt, "banking"), "s0");
    const back = ofType(rt.events, "contracts/giftReversed");
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ from: "s1", to: "s0", cents: value - tax });
    expect(cash(rt.state, "s1")).toBe(before1 - (value - tax));
    expect(checkInvariants(rt.state)).toEqual([]);
  });
});

describe("hole 5 and rules 12–13: what a contract between players may not say", () => {
  const waiver = draft(["s0", "s1"], [clause("w", { kind: "rent_waiver", owner: "s0", beneficiary: "s1", square: 39 })], { expiryQuarter: 4 });
  const ring = draft(["s0", "s1"], [clause("r", { kind: "restrict", party: "s1", beneficiary: "s0", what: "no_bid", target: { kind: "any" } })], { expiryQuarter: 4 });
  it("at a multiplayer table rent waivers and no-bid clauses are refused; a solo game keeps them", () => {
    expect(code(() => signAll(withDeed(3), waiver))).not.toBe("OK");
    expect(code(() => signAll(withDeed(3), ring))).not.toBe("OK");
    expect(code(() => signAll(withDeed(3, { solo: true }), waiver))).toBe("OK");
    const noBuild = draft(["s0", "s1"], [clause("r", { kind: "restrict", party: "s1", beneficiary: "s0", what: "no_build", target: { kind: "ward", ward: 8 } })], { expiryQuarter: 4 });
    expect(code(() => signAll(withDeed(3), noBuild))).toBe("OK");
  });

  it("contract loans are equal instalments at no more than 6% a quarter", () => {
    const loan = (rateBp: number, schedule: "annuity" | "interest_only") =>
      draft(["s0", "s1"], [clause("l", { kind: "loan", lender: "s0", borrower: "s1", principalCents: 10_000, rateBp, termQuarters: 4, schedule, collateral: [] })], { expiryQuarter: 8 });
    expect(code(() => signAll(withDeed(3), loan(2500, "annuity")))).not.toBe("OK");
    expect(code(() => signAll(withDeed(3), loan(1200, "interest_only")))).not.toBe("OK");
    expect(code(() => signAll(withDeed(3), loan(1200, "annuity")))).toBe("OK");
  });
});

describe("rule 11: notes and bonds are sold on through the Notary", () => {
  it("a note changes hands with its debt; the debtor then owes the buyer", () => {
    let s = applyAs(E, withDeed(3), { type: "banking/askTable", seat: "s0", cents: 50_000, quarters: 8, pledge: [39] } as Action).state;
    s = applyAs(E, s, { type: "banking/bidLoan", seat: "s1", request: tableRequests(s)[0]!.id, rateBp: 1200 } as Action).state;
    const d = edit(s, (x) => {
      x.turn.turnNumber += 4;
    });
    const rt = makeRuntime(d, E.modules);
    settleRequestsOf(ctxFor(rt, "banking"), "s0");
    s = rt.state;
    const note = Object.values(s.positions).find((p) => p.creditor === "s1" && p.debtor === "s0")!;
    const owed = owedNow(s, note);
    const sale = draft(["s1", "s2"], [clause("n", { kind: "transfer_note", from: "s1", to: "s2", position: note.id, priceCents: owed })]);
    expect(wholeDealTax(s, sale)).toEqual({});
    const r = signAll(s, sale);
    expect(r.state.positions[note.id]!.creditor).toBe("s2");
    expect(cash(r.state, "s2")).toBe(cash(s, "s2") - owed);
    expect(code(() => signAll(s, draft(["s2", "s0"], [clause("n", { kind: "transfer_note", from: "s2", to: "s0", position: note.id, priceCents: 0 })])))).not.toBe("OK");
  });

  it("every deed a note lists as pledged moves only with the note (§4 hole 3)", () => {
    const pledgeBoth = (): GameState => {
      let s = edit(withDeed(3), (d) => setLotOwner(d, 37, "s0"));
      s = applyAs(E, s, { type: "banking/askTable", seat: "s0", cents: 50_000, quarters: 8, pledge: [39, 37] } as Action).state;
      s = applyAs(E, s, { type: "banking/bidLoan", seat: "s1", request: tableRequests(s)[0]!.id, rateBp: 1200 } as Action).state;
      const rt = makeRuntime(edit(s, (x) => (x.turn.turnNumber += 4)), E.modules);
      settleRequestsOf(ctxFor(rt, "banking"), "s0");
      return rt.state;
    };
    const sell = (sq: number) => draft(["s0", "s2"], [clause("d", { kind: "transfer_deed", from: "s0", to: "s2", square: sq }), clause("p", { kind: "pay", from: "s2", to: "s0", cents: 40_000 })]);
    const s = pledgeBoth();
    const note = Object.values(s.positions).find((p) => p.creditor === "s1" && p.debtor === "s0")!;
    expect((note.terms as { pledged: number[] }).pledged).toEqual([39, 37]);
    expect(code(() => signAll(s, sell(37)))).not.toBe("OK");
    expect(code(() => signAll(s, sell(39)))).not.toBe("OK");
  });

  it("bond units move between players at the agreed price", () => {
    let s = start(3);
    const bond = Object.values(s.bonds.issues).find((b) => b.issuer === "EXCHEQUER")!.id;
    s = applyAs(E, s, { type: "bourse/buyBond", seat: "s1", bond, units: 5 } as Action).state;
    expect(s.bonds.holdings.s1?.[bond]).toBe(5);
    const r = signAll(s, draft(["s1", "s2"], [clause("b", { kind: "transfer_bonds", from: "s1", to: "s2", bond, units: 5, priceCents: 10_000 })]));
    expect(r.state.bonds.holdings.s2?.[bond]).toBe(5);
    expect(r.state.bonds.holdings.s1?.[bond] ?? 0).toBe(0);
    expect(cash(r.state, "s2")).toBe(cash(s, "s2") - 50_000);
  });
});

export type { SeatId };
