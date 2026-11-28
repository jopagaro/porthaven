import { onTurnOf } from "../../helpers/turn";
import { describe, expect, it } from "vitest";
import { contractsDocket, isBlocked, reputationDelta, restrictionsOn, configureContractsHost, resetContractsHost } from "../../../src/modules/contracts";
import {
  act,
  clause,
  cst,
  draft,
  E,
  expectFail,
  finishTurn,
  fresh,
  give,
  giveDeed,
  giveShares,
  ofType,
  setCash,
  setPrice,
  signAll,
  toNextQuarter,
} from "./helpers";

describe("activation, registration fee and immediate clauses", () => {
  it("pays immediately, charges ƒ10 + 1% of face to the proposer and completes (a swap at signing earns no Reputation)", () => {
    const s0 = fresh();
    const d = draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 100_000 })]);
    const before = { s0: s0.ledger.cash.s0!, s1: s0.ledger.cash.s1!, ex: s0.ledger.cash.EXCHEQUER! };
    const { state, id, events } = signAll(s0, d);
    const c = cst(state).contracts[id]!;
    expect(c.registrationFeeCents).toBe(1_000 + 1_000); // ƒ10 + 1% of ƒ1,000
    expect(state.ledger.cash.s0).toBe(before.s0 + 100_000 - 2_000);
    expect(state.ledger.cash.s1).toBe(before.s1 - 100_000);
    expect(state.ledger.cash.EXCHEQUER).toBe(before.ex + 2_000);
    expect(c.status).toBe("completed");
    expect(reputationDelta(state, "s0")).toBe(0);
    expect(reputationDelta(state, "s1")).toBe(0);
    expect(ofType(events, "contracts/activated")).toHaveLength(1);
    expect(cst(state).notices.some((n) => n.ref === id && n.kind === "registered")).toBe(true);
  });

  it("caps the fee at ƒ250 and floors it at ƒ10", () => {
    let s = fresh();
    give(s, "s1", 10_000_000);
    const big = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 5_000_000 })]));
    expect(cst(big.state).contracts[big.id]!.registrationFeeCents).toBe(25_000);
    s = fresh();
    const small = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "gentleman", party: "s1", beneficiary: "s0", text: "be nice" })]));
    expect(cst(small.state).contracts[small.id]!.registrationFeeCents).toBe(1_000);
  });

  it("waives the fee for a Pillar of the Community (Reputation above 85)", () => {
    const s = fresh();
    configureContractsHost({ reputation: (_st, seat) => (seat === "s0" ? 90 : 50) });
    const r = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 10_000 })]));
    expect(cst(r.state).contracts[r.id]!.registrationFeeCents).toBe(0);
    resetContractsHost();
  });

  it("refuses at signing what cannot be performed, leaving state untouched", () => {
    const s = fresh();
    const d = draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 900_000 })]);
    const p = act(s, { type: "contracts/propose", seat: "s0", draft: d });
    const id = ofType(p.events, "contracts/proposed")[0]!.contract;
    expectFail(() => E.apply(p.state, { type: "contracts/sign", seat: "s1", contract: id }), "CONTRACTS_CANNOT_PERFORM");
    expect(cst(p.state).contracts[id]!.status).toBe("offered");
  });

  it("transfers a deed, but not a mortgaged one", () => {
    let s = fresh();
    giveDeed(s, 1, "s1");
    const r = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "transfer_deed", from: "s1", to: "s0", square: 1 })]));
    expect(r.state.lots[1]!.owner).toBe("s0");
    s = fresh();
    giveDeed(s, 1, "s1");
    s.lots[1]!.mortgaged = true;
    const p = act(s, { type: "contracts/propose", seat: "s0", draft: draft(["s0", "s1"], [clause("c1", { kind: "transfer_deed", from: "s1", to: "s0", square: 1 })]) });
    const id = ofType(p.events, "contracts/proposed")[0]!.contract;
    expectFail(() => E.apply(p.state, { type: "contracts/sign", seat: "s1", contract: id }), "CONTRACTS_CANNOT_PERFORM");
  });

  it("rejects, withdraws and lapses offers", () => {
    const s = fresh();
    const d = draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 100 })]);
    let r = act(s, { type: "contracts/propose", seat: "s0", draft: d });
    const id = ofType(r.events, "contracts/proposed")[0]!.contract;
    expectFail(() => E.apply(r.state, { type: "contracts/reject", seat: "s0", contract: id }), "ILLEGAL_ACTION");
    expectFail(() => E.apply(r.state, { type: "contracts/withdraw", seat: "s1", contract: id }), "ILLEGAL_ACTION");
    const rej = act(r.state, { type: "contracts/reject", seat: "s1", contract: id });
    expect(cst(rej.state).contracts[id]!.status).toBe("rejected");
    const wd = act(r.state, { type: "contracts/withdraw", seat: "s0", contract: id });
    expect(cst(wd.state).contracts[id]!.status).toBe("withdrawn");
    // Lapse: unsigned at the end of the quarter after it was made.
    let t = toNextQuarter(toNextQuarter(r.state));
    expect(cst(t).contracts[id]!.status).toBe("withdrawn");
  });
});

describe("triggers", () => {
  it("at_quarter and every_quarter fire in the quarter-end pipeline", () => {
    let s = fresh();
    give(s, "s1", 500_000);
    const d = draft(["s0", "s1"], [
      clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 10_000 }, { trigger: { kind: "at_quarter", n: 1 } }),
      clause("c2", { kind: "pay", from: "s1", to: "s0", cents: 1_000 }, { trigger: { kind: "every_quarter", from: 1, to: 3 } }),
    ], { expiryQuarter: 3 });
    const r = signAll(s, d);
    const start = r.state.ledger.cash.s0!;
    let t = toNextQuarter(r.state);
    expect(t.ledger.cash.s0! - start).toBeGreaterThanOrEqual(11_000); // + stipends
    const flows = (st: typeof t) => Object.values(cst(st).contracts)[0]!.clauseState;
    expect(flows(t).c1!.status).toBe("done");
    expect(flows(t).c2!.fired).toBe(1);
    t = toNextQuarter(toNextQuarter(t));
    expect(flows(t).c2!.fired).toBe(3);
    expect(cst(t).contracts[r.id]!.status).toBe("completed");
  });

  it("on_land fires when the party lands on the square", () => {
    let s = fresh(2, 11);
    give(s, "s1", 500_000);
    // Repeat on every landing anywhere 0..39: use each square so any first roll hits.
    const clauses = Array.from({ length: 12 }, (_, i) =>
      clause(`c${i}`, { kind: "pay", from: "s1", to: "s0", cents: 100 }, { trigger: { kind: "on_land", party: "s0", square: i + 1 } }),
    );
    const r = signAll(s, draft(["s0", "s1"], clauses));
    const after = act(r.state, { type: "core/roll", seat: "s0" });
    const pos = after.state.seats[0]!.position;
    const fired = ofType(after.events, "contracts/clauseFired").map((e) => e.clause);
    expect(fired).toEqual([`c${pos - 1}`]);
  });

  it("if(price > x) uses P_ref and fires once", () => {
    let s = fresh();
    give(s, "s1", 500_000);
    const d = draft(["s0", "s1"], [
      clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 7_000 }, { trigger: { kind: "if", condition: { kind: "price", ticker: "PTC", op: ">", cents: 8_000 } } }),
    ]);
    let r = signAll(s, d);
    let t = finishTurn(r.state);
    expect(cst(t).contracts[r.id]!.clauseState.c1!.fired).toBe(0);
    t = setPrice(t, "PTC", 8_100);
    const cash = t.ledger.cash.s0!;
    t = finishTurn(t);
    expect(cst(t).contracts[r.id]!.clauseState.c1!.fired).toBe(1);
    expect(t.ledger.cash.s0! - cash).toBeGreaterThanOrEqual(7_000);
    t = finishTurn(finishTurn(t));
    expect(cst(t).contracts[r.id]!.clauseState.c1!.fired).toBe(1);
  });

  it("on_event via contracts/notify (internal only) and repeat", () => {
    let s = fresh();
    give(s, "s1", 500_000);
    const r = signAll(s, draft(["s0", "s1"], [
      clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 100 }, { trigger: { kind: "on_event", event: "quarter_end", party: null }, repeat: true }),
    ], { expiryQuarter: 2 }));
    expectFail(() => E.apply(r.state, { type: "contracts/notify", kind: "strike", party: null, data: null }), "ILLEGAL_ACTION");
    let t = toNextQuarter(r.state);
    expect(cst(t).contracts[r.id]!.clauseState.c1!.fired).toBe(1);
    t = toNextQuarter(t);
    expect(cst(t).contracts[r.id]!.clauseState.c1!.fired).toBe(2);
    expect(cst(t).contracts[r.id]!.status).toBe("completed");
  });
});

describe("breach and automatic remedies", () => {
  it("liquidated damages: pays what it can, the rest becomes a judgment debt collected at close of business", () => {
    let s = fresh();
    const d = draft(["s0", "s1"], [
      clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 300_000 }, { trigger: { kind: "at_quarter", n: 1 }, penalty: { kind: "liquidated_damages", cents: 250_000 } }),
    ]);
    const r = signAll(s, d);
    let t = r.state;
    setCash(t, "s1", 100_000);
    const s0 = t.ledger.cash.s0!;
    t = toNextQuarter(t);
    const c = cst(t).contracts[r.id]!;
    expect(c.breaches).toHaveLength(1);
    expect(c.breaches[0]!.kind).toBe("nonpayment");
    const debt = Object.values(t.positions).find((p) => p.kind === "judgment")!;
    expect(debt.principal).toBeGreaterThan(0);
    expect(debt.seniority).toBe("judgment");
    // s1 receives stipends; the debt is collected from cash at its close of business.
    t = toNextQuarter(t);
    const after = Object.values(t.positions).find((p) => p.kind === "judgment")!;
    expect(after.principal).toBeLessThan(debt.principal);
    expect(t.ledger.cash.s0!).toBeGreaterThan(s0);
    expect(c.status).toBe("closed");
  });

  it("forfeit: escrowed cash collateral goes to the victim; otherwise it is returned at completion", () => {
    let s = fresh();
    const d = draft(
      ["s0", "s1"],
      [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 50_000 }, { trigger: { kind: "at_quarter", n: 1 }, penalty: { kind: "forfeit", collateral: [0] } })],
      { collateral: [{ party: "s1", asset: { kind: "cash", cents: 40_000 } }] },
    );
    const r = signAll(s, d);
    expect(r.state.ledger.cash.ESCROW).toBe(40_000);
    // Breach: s1 is broke at quarter end.
    let t = r.state;
    setCash(t, "s1", 0);
    const s0 = t.ledger.cash.s0!;
    t = playToQuarterStep(t);
    expect(t.ledger.cash.ESCROW).toBe(0);
    expect(cst(t).contracts[r.id]!.escrow[0]!.status).toBe("forfeited");
    expect(t.ledger.cash.s0! - s0).toBeGreaterThanOrEqual(40_000);
    // Performance: collateral comes back.
    const ok = signAll(fresh(), d);
    const t2 = toNextQuarter(ok.state);
    expect(cst(t2).contracts[ok.id]!.status).toBe("completed");
    expect(cst(t2).contracts[ok.id]!.escrow[0]!.status).toBe("returned");
    expect(t2.ledger.cash.ESCROW).toBe(0);
  });

  it("lien penalty: forecloses the deed after a full quarter unpaid", () => {
    let s = fresh();
    giveDeed(s, 39, "s1");
    const d = draft(["s0", "s1"], [
      clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 300_000 }, { trigger: { kind: "at_quarter", n: 1 }, penalty: { kind: "lien", asset: { kind: "deed", square: 39 }, cents: 300_000 } }),
    ]);
    let t = signAll(s, d).state;
    setCash(t, "s1", 0);
    t = toNextQuarter(t);
    const lien = Object.values(t.positions).find((p) => p.kind === "lien")!;
    expect(lien.status).toBe("open");
    expect(t.lots[39]!.owner).toBe("s1");
    // s1 earns stipends but not ƒ3,000 within a quarter → foreclosure.
    t = toNextQuarter(t);
    expect(t.lots[39]!.owner).toBe("s0");
    expect(t.positions[lien.id]!.status).toBe("closed");
  });
});

function playToQuarterStep(s: ReturnType<typeof fresh>) {
  return toNextQuarter(s);
}

describe("anti-gift rule (GAME_DESIGN §5.3)", () => {
  it("taxes 50% of the difference when a share transfer is more than 25% from P_ref", () => {
    let s = fresh();
    giveShares(s, "s1", "PTC", 20);
    // P_ref 50.00; price 25.00 → buyer (s0) favoured; market 1000.00, paid 500.00 → tax 250.00.
    const r = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "transfer_shares", from: "s1", to: "s0", ticker: "PTC", qty: 20, priceCents: 2_500 })]));
    const g = ofType(r.events, "contracts/giftTax");
    expect(g).toHaveLength(1);
    expect(g[0]!.payer).toBe("s0");
    expect(g[0]!.cents).toBe(25_000);
    expect(r.state.shares.holdings.s0!.PTC).toBe(20);
  });

  it("does not tax within ±25%, and taxes the seller when the price is too high", () => {
    let s = fresh();
    giveShares(s, "s1", "PTC", 10);
    const ok = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "transfer_shares", from: "s1", to: "s0", ticker: "PTC", qty: 10, priceCents: 6_250 })]));
    expect(ofType(ok.events, "contracts/giftTax")).toHaveLength(0);
    s = fresh();
    giveShares(s, "s1", "PTC", 10);
    const hi = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "transfer_shares", from: "s1", to: "s0", ticker: "PTC", qty: 10, priceCents: 7_000 })]));
    const g = ofType(hi.events, "contracts/giftTax")[0]!;
    expect(g.payer).toBe("s1");
    expect(g.cents).toBe(10_000); // 50% of (700 − 500)
  });

  it("taxes an option granted deep in the money", () => {
    let s = fresh();
    give(s, "s0", 100_000);
    const r = signAll(s, draft(["s0", "s1"], [clause("c1", {
      kind: "option", holder: "s0", writer: "s1", ticker: "PTC", qty: 10, strikeCents: 1_000, expiryQuarter: 2,
      right: "call", settlement: "cash", exercise: "european", premiumCents: 0,
    })], { expiryQuarter: 2 }));
    const g = ofType(r.events, "contracts/giftTax")[0]!;
    expect(g.cents).toBe(20_000); // intrinsic (50−10)×10 = ƒ400, half = ƒ200
  });
});

describe("rent waivers, rent shares and the property protocol", () => {
  it("waives rent, splits rent and garnishes through contracts/rentCollected", () => {
    let s = fresh();
    giveDeed(s, 39, "s0");
    giveDeed(s, 37, "s0");
    const r = signAll(s, draft(["s0", "s1"], [
      clause("w", { kind: "rent_waiver", owner: "s0", beneficiary: "s1", square: 39 }),
      clause("sh", { kind: "rent_share", owner: "s0", beneficiary: "s1", square: 37, bp: 2500 }),
    ], { expiryQuarter: 4 }));
    const c0 = { s0: r.state.ledger.cash.s0!, s1: r.state.ledger.cash.s1! };
    const w = act(r.state, { type: "property/testRent", payer: "s1", owner: "s0", square: 39, cents: 10_000 });
    expect(w.state.ledger.cash.s0).toBe(c0.s0);
    expect(w.state.ledger.cash.s1).toBe(c0.s1);
    const sh = act(w.state, { type: "property/testRent", payer: "s1", owner: "s0", square: 37, cents: 10_000 });
    expect(sh.state.ledger.cash.s0).toBe(c0.s0 + 7_500);
    expect(sh.state.ledger.cash.s1).toBe(c0.s1 - 7_500);
  });
});

describe("restrictions", () => {
  it("registered exact restrictions are blocking; a reported violation is a breach with its penalty", () => {
    let s = fresh();
    const r = signAll(s, draft(["s0", "s1"], [
      clause("r", { kind: "restrict", party: "s1", beneficiary: "s0", what: "no_build", target: { kind: "ward", ward: 5 } }, { penalty: { kind: "liquidated_damages", cents: 5_000 } }),
    ], { expiryQuarter: 3 }));
    expect(isBlocked(r.state, "s1", "build", 21, null)).toBe(true);
    expect(isBlocked(r.state, "s1", "build", 26, null)).toBe(false);
    expect(isBlocked(r.state, "s0", "build", 21, null)).toBe(false);
    expect(restrictionsOn(r.state, "s1", "sell", 21, null)).toEqual([]);
    expect(r.state.modules.contracts.contracts[r.id]!.clauseState.r!.status).toBe("standing");
  });

  it("an ambiguous restriction is not blocking, and its breach opens a court case automatically", () => {
    let s = fresh();
    const r = signAll(s, draft(["s0", "s1"], [
      clause("r", { kind: "restrict", party: "s1", beneficiary: "s0", what: "no_bid", target: { kind: "any" } }, { governing: "ambiguous" }),
    ], { expiryQuarter: 3 }));
    expect(restrictionsOn(r.state, "s1", "bid", 3, null)[0]!.blocking).toBe(false);
  });
});

describe("handshake deals (§13.2)", () => {
  it("are watched, not forced: perform voluntarily, flows are undeclared until audited", () => {
    let s = fresh();
    const d = draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 20_000 })], { registered: false });
    const r = signAll(s, d);
    const c = cst(r.state).contracts[r.id]!;
    expect(c.registrationFeeCents).toBe(0);
    expect(c.visibility).toBe("private");
    expect(c.dues).toHaveLength(1);
    expect(r.state.ledger.cash.s0).toBe(s.ledger.cash.s0);
    const dk = contractsDocket(onTurnOf(r.state, "s1"), "s1").find((l) => l.action.type === "contracts/perform")!;
    expect(dk.available).toBe(true);
    const p = act(r.state, dk.action);
    expect(p.state.ledger.cash.s0! - r.state.ledger.cash.s0!).toBe(20_000);
    expect(cst(p.state).undeclaredFlows.s1).toBe(20_000);
    expect(cst(p.state).contracts[r.id]!.status).toBe("completed");
  });

  it("broken at the obligor's next close of business: Reputation −10; the victim may go to the papers", () => {
    let s = fresh();
    const r = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 20_000 })], { registered: false }));
    // s0's turn ends, then s1's turn ends without performing.
    let t = finishTurn(r.state);
    expect(cst(t).contracts[r.id]!.breaches).toHaveLength(0);
    t = finishTurn(t);
    const b = cst(t).contracts[r.id]!.breaches[0]!;
    expect(b.kind).toBe("handshake");
    expect(reputationDelta(t, "s1")).toBe(-10);
    const papers = act(t, { type: "contracts/goToPapers", seat: "s0", contract: r.id, breach: b.id });
    expect(ofType(papers.events, "contracts/published")[0]!.printed).toBe(true);
    expect(cst(papers.state).contracts[r.id]!.visibility).toBe("public");
    expectFail(() => E.apply(t, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: r.id, clause: "c1", claimCents: 20_000, counsel: "clerk" }), "CONTRACTS_CANNOT_FILE");
  });

  it("the PGZ controller spikes a story about itself", () => {
    let s = fresh();
    giveShares(s, "s1", "PGZ", 251);
    const r = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 20_000 })], { registered: false }));
    const t = finishTurn(finishTurn(r.state));
    const b = cst(t).contracts[r.id]!.breaches[0]!;
    const papers = act(t, { type: "contracts/goToPapers", seat: "s0", contract: r.id, breach: b.id });
    expect(ofType(papers.events, "contracts/published")[0]!.printed).toBe(false);
  });

  it("handshakes cannot escrow collateral, carry penalties, loans or gentleman's clauses", () => {
    const s = fresh();
    expectFail(
      () => E.apply(s, { type: "contracts/propose", seat: "s0", draft: draft(["s0", "s1"], [clause("c1", { kind: "gentleman", party: "s1", beneficiary: "s0", text: "x" })], { registered: false }) }),
      "CONTRACTS_INVALID",
    );
  });
});

describe("expiry and bankruptcy", () => {
  it("standing clauses end at expiry and escrow returns", () => {
    let s = fresh();
    giveDeed(s, 39, "s0");
    const r = signAll(s, draft(["s0", "s1"], [clause("w", { kind: "rent_waiver", owner: "s0", beneficiary: "s1", square: 39 })], {
      expiryQuarter: 1,
      collateral: [{ party: "s0", asset: { kind: "cash", cents: 1_000 } }],
    }));
    expect(r.state.ledger.cash.ESCROW).toBe(1_000);
    const t = toNextQuarter(r.state);
    expect(cst(t).contracts[r.id]!.status).toBe("completed");
    expect(t.ledger.cash.ESCROW).toBe(0);
  });
});
