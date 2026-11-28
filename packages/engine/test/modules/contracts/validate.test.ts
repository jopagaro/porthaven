import { describe, expect, it } from "vitest";
import { configureContractsHost, draftIssues, faceValue, registrationFee, resetContractsHost, stakeValue } from "../../../src/modules/contracts";
import { MAX_CONTRACT_TERM_QUARTERS } from "../../../src/modules/contracts/validate";
import { E, clause, draft, fresh, giveDeed, giveShares, expectFail } from "./helpers";

describe("validation at proposal (§13.1)", () => {
  it("parties, past quarters, expiry, self-dealing", () => {
    const s = fresh(3);
    const pay = clause("c1", { kind: "pay", from: "s2", to: "s0", cents: 100 });
    expect(draftIssues(s, draft(["s0", "s1"], [pay]), "s0", false).join()).toMatch(/s2 is not a party/);
    expect(draftIssues(s, draft(["s0", "s1"], [pay]), "s2", false).join()).toMatch(/proposer s2 must be a party/);
    const late = clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 100 }, { trigger: { kind: "at_quarter", n: 99 } });
    expect(draftIssues(s, draft(["s0", "s1"], [late]), "s0", false).join()).toMatch(/at_quarter/);
    const after = clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 100 }, { trigger: { kind: "at_quarter", n: 5 } });
    expect(draftIssues(s, draft(["s0", "s1"], [after], { expiryQuarter: 3 }), "s0", false).join()).toMatch(/after the contract expires/);
    const self = clause("c1", { kind: "pay", from: "s1", to: "s1", cents: 100 });
    expect(draftIssues(s, draft(["s0", "s1"], [self]), "s0", false).join()).toMatch(/same party/);
  });

  it("the maximum contract term is a fixed 40 quarters from now, not a game length", () => {
    const s = fresh(3);
    const pay = clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 100 });
    const q = s.clock.quarter;
    expect(MAX_CONTRACT_TERM_QUARTERS).toBe(40);
    expect(draftIssues(s, draft(["s0", "s1"], [pay], { expiryQuarter: q + 40 }), "s0", false)).toEqual([]);
    expect(draftIssues(s, draft(["s0", "s1"], [pay], { expiryQuarter: q + 41 }), "s0", false).join()).toMatch(/expiryQuarter must be between/);
    // Deep into a game (no time limit), the window moves with the clock.
    const late = { ...s, clock: { ...s.clock, quarter: 60 } };
    expect(draftIssues(late, draft(["s0", "s1"], [pay], { expiryQuarter: 100 }), "s0", false)).toEqual([]);
    expect(draftIssues(late, draft(["s0", "s1"], [pay], { expiryQuarter: 101 }), "s0", false).join()).toMatch(/between Q60 and Q100/);
    const sched = clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 100 }, { trigger: { kind: "every_quarter", from: 61, to: 100 } });
    expect(draftIssues(late, draft(["s0", "s1"], [sched], { expiryQuarter: 100 }), "s0", false)).toEqual([]);
  });

  it("DSL rules: one-shot kinds cannot repeat, rent shares ≤ 100%, ticker restrictions only no_sell", () => {
    const s = fresh();
    giveDeed(s, 39, "s0");
    const d = draft(["s0", "s1"], [
      clause("a", { kind: "rent_share", owner: "s0", beneficiary: "s1", square: 39, bp: 6000 }),
      clause("b", { kind: "rent_share", owner: "s0", beneficiary: "s1", square: 39, bp: 6000 }),
      clause("c", { kind: "restrict", party: "s1", beneficiary: "s0", what: "no_build", target: { kind: "ticker", ticker: "PTC" } }),
      clause("d", { kind: "loan", lender: "s0", borrower: "s1", principalCents: 1, rateBp: 0, termQuarters: 1, schedule: "bullet", collateral: [] }, { repeat: true }),
    ], { expiryQuarter: 4 });
    const issues = draftIssues(s, d, "s0", false).join("\n");
    expect(issues).toMatch(/exceed 100%/);
    expect(issues).toMatch(/only be restricted with no_sell/);
    expect(issues).toMatch(/cannot repeat/);
  });

  it("the Paranoid vice caps contracts at 4 quarters", () => {
    resetContractsHost();
    const s = E.newGame({ seats: [{ kind: "human" }, { kind: "ai", vices: ["paranoid"] }], seatCount: 2, seed: 1 });
    const pay = clause("c1", { kind: "pay", from: "s0", to: "s1", cents: 100 });
    expect(draftIssues(s, draft(["s0", "s1"], [pay]), "s0", false).join()).toMatch(/Paranoid/);
    expect(draftIssues(s, draft(["s0", "s1"], [pay], { expiryQuarter: 5 }), "s0", false)).toEqual([]);
    expect(draftIssues(s, draft(["s0", "s1"], [pay], { expiryQuarter: 6 }), "s0", false).join()).toMatch(/Paranoid/);
  });

  it("Broken Fingers bars drafting; Under Investigation bars registering", () => {
    const s = fresh();
    const pay = clause("c1", { kind: "pay", from: "s0", to: "s1", cents: 100 });
    configureContractsHost({ hasCondition: (_s, seat, c) => seat === "s0" && c === "brokenFingers" });
    expectFail(() => E.apply(s, { type: "contracts/propose", seat: "s0", draft: draft(["s0", "s1"], [pay]) }), "CONTRACTS_INVALID");
    configureContractsHost({ hasCondition: (_s, seat, c) => seat === "s1" && c === "underInvestigation" });
    expect(draftIssues(s, draft(["s0", "s1"], [pay]), "s0", false).join()).toMatch(/Under Investigation/);
    expect(draftIssues(s, draft(["s0", "s1"], [pay], { registered: false }), "s0", false)).toEqual([]);
    resetContractsHost();
  });

  it("Notorious parties (Reputation < 20) must post 100% collateral on registered contracts", () => {
    const s = fresh();
    configureContractsHost({ reputation: (_s, seat) => (seat === "s1" ? 10 : 50) });
    const pay = clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 10_000 }, { trigger: { kind: "at_quarter", n: 2 } });
    expect(draftIssues(s, draft(["s0", "s1"], [pay]), "s0", false).join()).toMatch(/Notorious/);
    expect(draftIssues(s, draft(["s0", "s1"], [pay], { collateral: [{ party: "s1", asset: { kind: "cash", cents: 10_000 } }] }), "s0", false)).toEqual([]);
    resetContractsHost();
  });
});

describe("validation at signing: both parties can perform", () => {
  it("aggregates cash, shares and collateral across clauses", () => {
    const s = fresh();
    giveShares(s, "s1", "PTC", 10);
    const d = draft(["s0", "s1"], [
      clause("a", { kind: "transfer_shares", from: "s1", to: "s0", ticker: "PTC", qty: 6, priceCents: 5_000 }),
      clause("b", { kind: "transfer_shares", from: "s1", to: "s0", ticker: "PTC", qty: 6, priceCents: 5_000 }, { trigger: { kind: "at_quarter", n: 3 } }),
    ]);
    expect(draftIssues(s, d, "s0", true).join()).toMatch(/free PTC shares/);
    const cashD = draft(["s0", "s1"], [clause("a", { kind: "pay", from: "s1", to: "s0", cents: 150_000 }), clause("b", { kind: "pay", from: "s1", to: "s0", cents: 60_000 })]);
    expect(draftIssues(s, cashD, "s0", true).join()).toMatch(/s1 has less than the ƒ2100\.00 due at signing/);
    const pledged = draft(["s0", "s1"], [clause("a", { kind: "pay", from: "s1", to: "s0", cents: 1 }, { trigger: { kind: "at_quarter", n: 2 } })], {
      collateral: [{ party: "s1", asset: { kind: "shares", ticker: "PTC", qty: 11 } }],
    });
    expect(draftIssues(s, pledged, "s0", true).join()).toMatch(/free PTC/);
  });

  it("a pledged deed cannot be transferred, mortgaged collateral elsewhere blocks it", () => {
    let s = fresh();
    giveDeed(s, 39, "s1");
    const pledge = draft(["s0", "s1"], [clause("a", { kind: "pay", from: "s1", to: "s0", cents: 1 }, { trigger: { kind: "at_quarter", n: 2 } })], {
      collateral: [{ party: "s1", asset: { kind: "deed", square: 39 } }],
      expiryQuarter: 3,
    });
    const p = E.apply(s, { type: "contracts/propose", seat: "s0", draft: pledge }).state;
    const id = Object.keys(p.modules.contracts.contracts)[0]!;
    const t = E.apply(p, { type: "contracts/sign", seat: "s1", contract: id }).state;
    const sell = draft(["s0", "s1"], [clause("a", { kind: "transfer_deed", from: "s1", to: "s0", square: 39 })]);
    expect(draftIssues(t, sell, "s0", true).join()).toMatch(/pledged under contract/);
  });
});

describe("face value and fee", () => {
  it("face counts every scheduled occurrence; stake adds collateral; fee = ƒ10 + 1%, ƒ10..ƒ250", () => {
    const s = fresh();
    const d = draft(["s0", "s1"], [
      clause("a", { kind: "pay", from: "s1", to: "s0", cents: 10_000 }, { trigger: { kind: "every_quarter", from: 1, to: 4 } }),
      clause("b", { kind: "loan", lender: "s0", borrower: "s1", principalCents: 50_000, rateBp: 800, termQuarters: 2, schedule: "annuity", collateral: [] }),
    ], { collateral: [{ party: "s1", asset: { kind: "cash", cents: 5_000 } }] });
    expect(faceValue(s, d)).toBe(90_000);
    expect(stakeValue(s, d)).toBe(95_000);
    expect(registrationFee(s, d, "s0")).toBe(1_000 + 900);
    expect(registrationFee(s, { ...d, registered: false }, "s0")).toBe(0);
  });
});
