/**
 * Adversarial review of the contracts module: each test pins a defect found
 * against GAME_DESIGN §5.3, §8, §12–§14 and ECONOMY_MATH §1.2, §5.3, §9, §11, §12.2.
 */
import { applyAs, onTurnOf } from "../../helpers/turn";
import { describe, expect, it } from "vitest";
import { blackScholes } from "../../../src/finance/finance";
import type { GameState } from "../../../src/index";
import {
  configureContractsHost,
  contractsDocket,
  contractsNetWorth,
  optionFairValueCents,
  reputationDelta,
  resetContractsHost,
} from "../../../src/modules/contracts";
import { appealIssues, exactDamages, reversePlaintiffWin } from "../../../src/modules/contracts/court";
import { collectDebt } from "../../../src/modules/contracts/assets";
import { getHost } from "../../../src/modules/contracts/host";
import { foreclose, loanTerms } from "../../../src/modules/contracts/loans";
import { foreclosePenaltyLiens, handleBankruptcies, openLienPosition } from "../../../src/modules/contracts/exec";
import { draftIssues } from "../../../src/modules/contracts/validate";
import {
  act,
  clause,
  cst,
  draft,
  draftCtx,
  E,
  expectFail,
  fresh,
  give,
  giveDeed,
  giveShares,
  ofType,
  runQuarter,
  setCash,
  setPrice,
  signAll,
  toNextQuarter,
} from "./helpers";

const loanDraft = (collateral: Parameters<typeof draft>[2] extends infer O ? (O extends { collateral?: infer C } ? C : never) : never, principal = 10_000) =>
  draft(
    ["s0", "s1"],
    [clause("L", { kind: "loan", lender: "s0", borrower: "s1", principalCents: principal, rateBp: 800, termQuarters: 4, schedule: "annuity", collateral: collateral.length ? [0] : [] })],
    { collateral, expiryQuarter: 6 },
  );

function loanPos(s: GameState) {
  return Object.values(s.positions).find((p) => p.kind === "contract_loan")!;
}

/** Breached exact pay clause (at_quarter 1, s1 → s0 ƒ3,000, no penalty). */
function breached(): { state: GameState; id: string } {
  const s = fresh();
  const r = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 300_000 }, { trigger: { kind: "at_quarter", n: 1 } })], { expiryQuarter: 6 }));
  setCash(r.state, "s1", 0);
  return { state: toNextQuarter(r.state), id: r.id };
}

describe("court exploits", () => {
  it("a plaintiff cannot appeal an exact claim dismissed for lack of any breach in the log (no 25%+counsel lottery on the full claim)", () => {
    const s = fresh();
    const r = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 1_000 }, { trigger: { kind: "at_quarter", n: 2 } })], { expiryQuarter: 3 }));
    let t = act(r.state, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: r.id, clause: "c1", claimCents: 2_000, counsel: "clerk" }).state;
    t = runQuarter(t).state;
    const k = Object.values(cst(t).cases)[0]!;
    expect(k.status).toBe("dismissed");
    give(t, "s0", 1_000_000);
    expect(appealIssues(t, "s0", k, "silk").length).toBeGreaterThan(0);
    expectFail(() => E.apply(t, { type: "contracts/appeal", seat: "s0", case: k.id, counsel: "silk" }), "CONTRACTS_CANNOT_APPEAL");
  });

  it("a breach already judged cannot be litigated again (no repeated −15 Reputation for one breach)", () => {
    const b = breached();
    give(b.state, "s0", 100_000);
    let t = act(b.state, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: b.id, clause: "c1", claimCents: 300_000, counsel: "clerk" }).state;
    t = runQuarter(t).state;
    expect(reputationDelta(t, "s1")).toBe(-15);
    give(t, "s0", 100_000);
    const rep0 = reputationDelta(t, "s1");
    let u = act(t, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: b.id, clause: "c1", claimCents: 300_000, counsel: "clerk" }).state;
    u = runQuarter(u).state;
    expect(reputationDelta(u, "s1")).toBe(rep0);
    const second = Object.values(cst(u).cases).at(-1)!;
    expect(second.outcome!.plaintiffWins).toBe(false);
  });

  it("the ambiguous damages cap is 2× (face + the defendant's collateral): the plaintiff's own pledge cannot inflate it", () => {
    const s = fresh();
    giveDeed(s, 39, "s0");
    const r = signAll(
      s,
      draft(["s0", "s1"], [clause("g", { kind: "gentleman", party: "s1", beneficiary: "s0", text: "act in good faith" })], {
        expiryQuarter: 8,
        collateral: [{ party: "s0", asset: { kind: "deed", square: 39 } }],
      }),
    );
    // Face 0, defendant pledged nothing: only the general floor (ƒ100) can be claimed.
    expectFail(
      () => E.apply(r.state, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: r.id, clause: "g", claimCents: 50_000, counsel: "clerk" }),
      "CONTRACTS_CANNOT_FILE",
    );
  });

  it("a missed loan instalment is not also court damages: the arrears stay on the loan (no double recovery)", () => {
    const s = fresh();
    const r = signAll(s, loanDraft([], 100_000));
    let t = toNextQuarter(r.state);
    const q = t.clock.quarter;
    while (t.clock.quarter === q) {
      setCash(t, "s1", 0);
      const a = E.legalActions(t, t.turn.active).find((z) => z.type === "core/roll") ?? E.legalActions(t, t.turn.active).find((z) => z.type === "core/endTurn")!;
      t = act(t, a).state;
    }
    const lt = loanTerms(loanPos(t));
    expect(lt.misses).toBe(1);
    const arrears = lt.arrFees + lt.arrInt + lt.arrPrin;
    expect(arrears).toBeGreaterThan(0);
    const probe = { id: "", contract: r.id, clause: "L", plaintiff: "s0", defendant: "s1", counsel: { plaintiff: "clerk", defendant: "none" }, claimCents: Number.MAX_SAFE_INTEGER };
    expect(exactDamages(t, probe as never)).toBe(0);
  });

  it("offer-to-settle compares the whole award, including specific performance", () => {
    const s = fresh();
    giveDeed(s, 39, "s1");
    const r = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "transfer_deed", from: "s1", to: "s0", square: 39 }, { trigger: { kind: "at_quarter", n: 2 } })], { expiryQuarter: 4 }));
    // s1 mortgages nothing but pledges the deed elsewhere? Simplest breach: s1 gives the deed away before Q2.
    let t = r.state;
    t.lots[39]!.mortgaged = true; // cannot deliver at Q2 → breach
    t = toNextQuarter(t);
    t = toNextQuarter(t);
    const c = cst(t).contracts[r.id]!;
    expect(c.breaches).toHaveLength(1);
    t.lots[39]!.mortgaged = false;
    give(t, "s0", 100_000);
    give(t, "s1", 100_000);
    t = act(t, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: r.id, clause: "c1", claimCents: 50_000, counsel: "clerk" }).state;
    const k = Object.values(cst(t).cases)[0]!;
    t = act(t, { type: "contracts/hireCounsel", seat: "s1", case: k.id, tier: "clerk" }).state;
    t = act(t, { type: "contracts/offerSettlement", seat: "s1", case: k.id, cents: 30_000 }).state;
    t = act(t, { type: "contracts/answerSettlement", seat: "s0", case: k.id, offer: cst(t).cases[k.id]!.offers[0]!.id, accept: false }).state;
    const q = runQuarter(t);
    expect(q.state.lots[39]!.owner).toBe("s0"); // specific performance
    expect(ofType(q.events, "core/journal").filter((x) => x.entry.reason === "contracts:offerToSettle")).toHaveLength(0);
  });

  it("a defendant cannot bait the offer-to-settle rule with an offer it could never pay", () => {
    const b = breached();
    let t = b.state;
    give(t, "s0", 100_000);
    t = act(t, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: b.id, clause: "c1", claimCents: 300_000, counsel: "clerk" }).state;
    const k = Object.values(cst(t).cases)[0]!;
    setCash(t, "s1", 0);
    expectFail(() => applyAs(E, t, { type: "contracts/offerSettlement", seat: "s1", case: k.id, cents: 250_000 }), "INSUFFICIENT_FUNDS");
    // And the docket never lists an unpayable defendant offer.
    for (const l of contractsDocket(onTurnOf(t, "s1"), "s1")) if (l.action.type === "contracts/offerSettlement") expect(l.available).toBe(false);
  });

  it("an appeal that reverses a judgment refunds everything collected on it, garnishments and cash collections included", () => {
    const b = breached();
    let t = b.state;
    give(t, "s0", 100_000);
    t = act(t, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: b.id, clause: "c1", claimCents: 300_000, counsel: "clerk" }).state;
    t = runQuarter(t).state;
    const k = Object.values(cst(t).cases)[0]!;
    expect(k.outcome!.plaintiffWins).toBe(true);
    const paidAtJudgment = k.outcome!.paidCents;
    const debt = Object.values(t.positions).find((p) => p.kind === "judgment" && p.terms["case"] === k.id)!;
    // Collect ƒ400 on the judgment debt (as close of business or garnishment would).
    const { state: d, ctx } = draftCtx(t);
    give(d, "s1", 40_000);
    collectDebt(ctx, d.positions[debt.id]!, 40_000);
    const s0 = d.ledger.cash.s0!;
    reversePlaintiffWin(ctx, cst(d).cases[k.id]!);
    const refunded = s0 - d.ledger.cash.s0!;
    const owed = Object.values(d.positions)
      .filter((x) => x.kind === "judgment" && x.status === "open" && x.creditor === "s1" && x.debtor === "s0")
      .reduce((a, x) => a + x.principal, 0);
    expect(refunded + owed).toBe(paidAtJudgment + 40_000);
    expect(d.positions[debt.id]!.status).toBe("closed");
  });
});

describe("foreclosure returns the surplus (ECONOMY_MATH §12.2)", () => {
  it("a secured loan forecloses only as many shares as the claim needs; the rest go back to the borrower", () => {
    const s = fresh();
    giveShares(s, "s1", "FSI", 100); // 100 × ƒ45 = ƒ4,500 against a ƒ100 loan
    const r = signAll(s, loanDraft([{ party: "s1", asset: { kind: "shares", ticker: "FSI", qty: 100 } }], 10_000));
    const { state: d, ctx } = draftCtx(r.state);
    const p = d.positions[loanPos(d).id]!;
    const claim = p.principal;
    foreclose(ctx, cst(d).contracts[r.id]!, p);
    const toLender = d.shares.holdings.s0?.FSI ?? 0;
    expect(toLender).toBe(Math.ceil(claim / 4_500));
    expect(d.shares.holdings.s1?.FSI).toBe(100 - toLender);
  });

  it("a deed worth more than the claim passes to the lender, who pays the surplus to the borrower", () => {
    const s = fresh();
    giveDeed(s, 39, "s1");
    const r = signAll(s, loanDraft([{ party: "s1", asset: { kind: "deed", square: 39 } }], 10_000));
    const { state: d, ctx } = draftCtx(r.state);
    const p = d.positions[loanPos(d).id]!;
    const claim = p.principal;
    const s1 = d.ledger.cash.s1!;
    foreclose(ctx, cst(d).contracts[r.id]!, p);
    expect(d.lots[39]!.owner).toBe("s0");
    const assessed = getHost().assessedValue(d, 39);
    const surplusPaid = d.ledger.cash.s1! - s1;
    const surplusOwed = Object.values(d.positions)
      .filter((x) => x.kind === "judgment" && x.creditor === "s1" && x.debtor === "s0")
      .reduce((a, x) => a + x.principal, 0);
    expect(surplusPaid + surplusOwed).toBe(assessed - claim);
  });

  it("a penalty lien takes the asset only up to what is owed: surplus back, deficiency as a judgment debt", () => {
    const s = fresh();
    giveDeed(s, 39, "s1");
    const { state: d, ctx } = draftCtx(s);
    openLienPosition(ctx, "s0", "s1", 1_000, { kind: "lot", square: 39 }, { contract: null, clause: null, kind: "lien" });
    d.clock.quarter += 1;
    const s1 = d.ledger.cash.s1!;
    const value = getHost().assessedValue(d, 39);
    foreclosePenaltyLiens(ctx);
    expect(d.lots[39]!.owner).toBe("s0");
    const owedBack = Object.values(d.positions).filter((p) => p.kind === "judgment" && p.creditor === "s1").reduce((a, p) => a + p.principal, 0);
    expect(d.ledger.cash.s1! - s1 + owedBack).toBe(value - 1_000); // the surplus goes back to the debtor
    // Shares worth less than the lien: the shortfall stays owed.
    const s2 = fresh();
    giveShares(s2, "s1", "FSI", 2); // ƒ90
    const x = draftCtx(s2);
    openLienPosition(x.ctx, "s0", "s1", 50_000, { kind: "shares", ticker: "FSI", qty: 2 }, { contract: null, clause: null, kind: "lien" });
    x.state.clock.quarter += 1;
    foreclosePenaltyLiens(x.ctx);
    expect(x.state.shares.holdings.s0?.FSI).toBe(2);
    const def = Object.values(x.state.positions).filter((p) => p.kind === "judgment" && p.debtor === "s1").reduce((a, p) => a + p.principal, 0);
    expect(def).toBe(50_000 - 9_000);
  });

  it("a bankrupt party's pledge covers only what it still owed; the rest is not a windfall to the counterparty", () => {
    const s = fresh();
    const r = signAll(
      s,
      draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 1_000 }, { trigger: { kind: "at_quarter", n: 3 } })], {
        expiryQuarter: 4,
        collateral: [{ party: "s1", asset: { kind: "cash", cents: 100_000 } }],
      }),
    );
    const { state: d, ctx } = draftCtx(r.state);
    d.seats.find((x) => x.id === "s1")!.status = "bankrupt";
    const s0 = d.ledger.cash.s0!;
    const s1 = d.ledger.cash.s1!;
    handleBankruptcies(ctx);
    expect(d.ledger.cash.s0! - s0).toBe(1_000);
    expect(d.ledger.cash.s1! - s1).toBe(99_000);
    expect(d.ledger.cash.ESCROW).toBe(0);
  });
});

describe("signing rules", () => {
  it("a seat in the Debtors' Gaol may accept but not draft contracts (§8.2)", () => {
    const s = fresh();
    configureContractsHost({ hasCondition: (_st, seat, cond) => seat === "s0" && cond === "inGaol" });
    try {
      const d = draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 1_000 })]);
      expect(draftIssues(s, d, "s0", false).some((x) => /Gaol/.test(x))).toBe(true);
      expect(draftIssues(s, d, "s1", false).some((x) => /Gaol/.test(x))).toBe(false);
    } finally {
      resetContractsHost();
    }
  });

  it("performability at signing counts the gift tax on an immediate off-market share transfer", () => {
    const s = fresh();
    giveShares(s, "s1", "PTC", 100); // P_ref ƒ50 → market ƒ5,000; gift tax at price 0 = ƒ2,500
    setCash(s, "s0", 200_000); // enough for the fee, not for fee + tax
    const d = draft(["s0", "s1"], [clause("c1", { kind: "transfer_shares", from: "s1", to: "s0", ticker: "PTC", qty: 100, priceCents: 0 })]);
    const p = act(s, { type: "contracts/propose", seat: "s0", draft: d });
    const id = ofType(p.events, "contracts/proposed")[0]!.contract;
    expectFail(() => E.apply(p.state, { type: "contracts/sign", seat: "s1", contract: id }), "CONTRACTS_CANNOT_PERFORM");
  });
});

describe("reputation farming", () => {
  it("a contract that completes at signing (a cash swap) earns no 'fulfilled on time' Reputation", () => {
    const s = fresh();
    const r = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 100 })]));
    expect(cst(r.state).contracts[r.id]!.status).toBe("completed");
    expect(reputationDelta(r.state, "s0")).toBe(0);
    expect(reputationDelta(r.state, "s1")).toBe(0);
  });

  it("many trivial contracts fulfilled in one quarter give at most +2 per seat, and only to a seat that performed", () => {
    let s = fresh();
    for (let i = 0; i < 5; i++) s = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 100 }, { trigger: { kind: "at_quarter", n: 1 } })], { expiryQuarter: 2 })).state;
    const t = toNextQuarter(s);
    expect(Object.values(cst(t).contracts).every((c) => c.status === "completed")).toBe(true);
    expect(reputationDelta(t, "s1")).toBe(2);
    expect(reputationDelta(t, "s0")).toBe(0);
  });
});

describe("loans", () => {
  it("no late fee accrues after maturity when there is no instalment (fee = 5% of the instalment, §5.3)", () => {
    const s = fresh();
    const d = draft(
      ["s0", "s1"],
      [clause("L", { kind: "loan", lender: "s0", borrower: "s1", principalCents: 100_000, rateBp: 800, termQuarters: 1, schedule: "bullet", collateral: [] })],
      { expiryQuarter: 6 },
    );
    let t = signAll(s, d).state;
    const drain = (x: GameState) => {
      let y = x;
      const q = y.clock.quarter;
      while (y.clock.quarter === q) {
        setCash(y, "s1", 0);
        const a = E.legalActions(y, y.turn.active).find((z) => z.type === "core/roll") ?? E.legalActions(y, y.turn.active).find((z) => z.type === "core/endTurn")!;
        y = act(y, a).state;
      }
      setCash(y, "s1", 0);
      return y;
    };
    t = drain(t); // Q1: nothing due
    t = drain(t); // Q2: maturity missed: fee 5% of 102,000
    expect(loanTerms(loanPos(t)).arrFees).toBe(5_100);
    t = drain(t); // Q3: no instalment, no new fee (default interest only)
    expect(loanTerms(loanPos(t)).arrFees).toBe(5_100);
  });

  it("exercising an American option out of the money is refused instead of destroying it", () => {
    const s = fresh();
    const r = signAll(
      s,
      draft(["s0", "s1"], [clause("O", { kind: "option", holder: "s0", writer: "s1", ticker: "PTC", qty: 10, strikeCents: 6_000, expiryQuarter: 2, right: "call", settlement: "cash", exercise: "american", premiumCents: 0 })], { expiryQuarter: 2 }),
    );
    expectFail(() => E.apply(r.state, { type: "contracts/exercise", seat: "s0", contract: r.id, clause: "O" }), "CONTRACTS_OUT_OF_THE_MONEY");
  });
});

describe("numbers", () => {
  it("net worth contributions are integer cents (discounted receivables are rounded half-even)", () => {
    const s = fresh();
    const r = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 123_457 }, { trigger: { kind: "at_quarter", n: 3 } })], { expiryQuarter: 4 }));
    for (const seat of ["s0", "s1"] as const) expect(Number.isSafeInteger(contractsNetWorth(r.state, seat))).toBe(true);
  });

  it("golden §9: the Notary's Black–Scholes fair-value hint gives ƒ0.93 for S=50, K=55, T=4q, σ=5%/q, r=1%/q", () => {
    expect(blackScholes("call", 50, 55, 4, 0.05, 0.01)).toBeCloseTo(0.9344, 3);
    const s = setPrice(fresh(), "PTC", 5_000); // base rate 400 bp → r = 1%/quarter; Q1 → expiry Q5 is T = 4
    const v = optionFairValueCents(s, { right: "call", ticker: "PTC", strikeCents: 5_500, expiryQuarter: 5 }, 500);
    expect(v).toBe(93);
  });
});

describe("second pass", () => {
  it("breaches that arrive between filing and hearing are adjudicated by that hearing and cannot be sued on twice", () => {
    const s = fresh();
    const r = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 100_000 }, { trigger: { kind: "every_quarter", from: 1, to: 3 } })], { expiryQuarter: 4 }));
    let t = r.state;
    setCash(t, "s1", 0);
    t = toNextQuarter(t); // Q1 instalment breached
    give(t, "s0", 100_000);
    t = act(t, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: r.id, clause: "c1", claimCents: 200_000, counsel: "clerk" }).state;
    // s1 stays broke, so the Q2 instalment is breached in the same pipeline, before the gazette hearing.
    const q = t.clock.quarter;
    while (t.clock.quarter === q) {
      setCash(t, "s1", 0);
      const a = E.legalActions(t, t.turn.active).find((z) => z.type === "core/roll") ?? E.legalActions(t, t.turn.active).find((z) => z.type === "core/endTurn")!;
      t = act(t, a).state;
    }
    const c = cst(t).contracts[r.id]!;
    expect(c.breaches.length).toBe(2);
    const k = Object.values(cst(t).cases)[0]!;
    expect(k.outcome!.damagesCents).toBe(200_000);
    expect(c.breaches.every((b) => b.caseId === k.id)).toBe(true);
    const probe = { id: "", contract: r.id, clause: "c1", plaintiff: "s0", defendant: "s1", counsel: { plaintiff: "clerk", defendant: "none" }, claimCents: Number.MAX_SAFE_INTEGER };
    expect(exactDamages(t, probe as never)).toBe(0);
  });

  it("a seat in receivership is frozen (§15.1): no loan instalments or judgment collections jump the waterfall", () => {
    const s = fresh();
    give(s, "s1", 1_000_000);
    const r = signAll(s, loanDraft([], 100_000));
    configureContractsHost({ hasCondition: (_st, seat, cond) => seat === "s1" && cond === "inReceivership" });
    try {
      let t = toNextQuarter(r.state);
      t = toNextQuarter(t);
      const lt = loanTerms(loanPos(t));
      expect(lt.k).toBe(0); // the schedule paused
      expect(lt.misses).toBe(0);
    } finally {
      resetContractsHost();
    }
  });
});
