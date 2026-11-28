import { applyAs } from "../../helpers/turn";
import { describe, expect, it } from "vitest";
import { detPowInt } from "../../../src/math/det";
import { roundHalfEven } from "../../../src/math/money";
import { contractsNetWorth, reputationDelta } from "../../../src/modules/contracts";
import { loanTerms } from "../../../src/modules/contracts/loans";
import type { GameState } from "../../../src/index";
import { act, clause, cst, draft, E, expectFail, fresh, give, giveShares, ofType, runQuarter, setCash, setPrice, signAll, toNextQuarter } from "./helpers";

const loanDraft = (over: Partial<{ principal: number; rate: number; term: number; schedule: "annuity" | "interest_only" | "bullet"; collateral: boolean }> = {}) => {
  const o = { principal: 100_000, rate: 800, term: 4, schedule: "annuity" as const, collateral: false, ...over };
  return draft(
    ["s0", "s1"],
    [clause("L", { kind: "loan", lender: "s0", borrower: "s1", principalCents: o.principal, rateBp: o.rate, termQuarters: o.term, schedule: o.schedule, collateral: o.collateral ? [0] : [] })],
    { collateral: o.collateral ? [{ party: "s1", asset: { kind: "shares", ticker: "FSI", qty: 20 } }] : [], expiryQuarter: 1 + o.term },
  );
};

function loanPos(s: GameState) {
  return Object.values(s.positions).find((p) => p.kind === "contract_loan")!;
}

describe("contract loans (ECONOMY_MATH §5)", () => {
  it("golden §5.2: ƒ1,000 at 8% over 4 quarters pays 262.62 ×3 then 262.64; Σ interest 50.50", () => {
    let s = fresh();
    give(s, "s1", 1_000_000);
    const r = signAll(s, loanDraft());
    const pos = loanPos(r.state);
    expect(pos.principal).toBe(100_000);
    expect(pos.seniority).toBe("unsecured");
    let t = r.state;
    const balances: number[] = [];
    for (let q = 0; q < 5; q++) {
      t = toNextQuarter(t);
      balances.push(loanTerms(loanPos(t)).bal);
    }
    const p = Object.values(t.positions).find((x) => x.kind === "contract_loan")!;
    expect(p.status).toBe("closed");
    expect(balances.slice(0, 4)).toEqual([100_000, 75_738, 50_991, 25_749]);
    expect(cst(t).contracts[r.id]!.status).toBe("completed");
  });

  it("posts exactly the §5.2 schedule (events)", () => {
    let s = fresh();
    give(s, "s1", 1_000_000);
    let t = signAll(s, loanDraft()).state;
    const paid: number[] = [];
    for (let q = 0; q < 5; q++) {
      const q0 = t.clock.quarter;
      // step action by action to capture loanPayment events
      while (t.clock.quarter === q0) {
        const a = E.legalActions(t, t.turn.active).find((x) => x.type === "core/roll") ?? E.legalActions(t, t.turn.active).find((x) => x.type === "core/endTurn")!;
        const r = act(t, a);
        for (const e of ofType(r.events, "contracts/loanPayment")) paid.push(e.paidCents);
        t = r.state;
      }
    }
    expect(paid).toEqual([26_262, 26_262, 26_262, 26_264]);
    expect(paid.reduce((a, b) => a + b, 0) - 100_000).toBe(5_050);
  });

  it("interest-only and bullet schedules", () => {
    let s = fresh();
    give(s, "s1", 1_000_000);
    const io = collect(signAll(s, loanDraft({ schedule: "interest_only", term: 3 })).state, 4);
    expect(io).toEqual([2_000, 2_000, 102_000]);
    s = fresh();
    give(s, "s1", 1_000_000);
    const bullet = collect(signAll(s, loanDraft({ schedule: "bullet", term: 3 })).state, 4);
    // 100000 → 102000 → 104040 → payment 104040 + 2080.80 (half-even → 2081)
    expect(bullet).toEqual([106_121]);
  });

  it("missed payments: arrears at rate + 200 bp, 5% late fee, Reputation −3; two in a row foreclose secured loans", () => {
    let s = fresh();
    giveShares(s, "s1", "FSI", 20);
    let t = signAll(s, loanDraft({ collateral: true })).state;
    expect(loanPos(t).seniority).toBe("secured");
    // Drain s1 so it cannot pay (it still gets stipends; drain again before each quarter end).
    const drainAndAdvance = (x: GameState) => {
      let y = x;
      const q = y.clock.quarter;
      while (y.clock.quarter === q) {
        if (y.turn.phase === "desk" || y.turn.phase === "resolve") setCash(y, "s1", 0);
        const a = E.legalActions(y, y.turn.active).find((z) => z.type === "core/roll") ?? E.legalActions(y, y.turn.active).find((z) => z.type === "core/endTurn")!;
        if (y.turn.active === "s1" && a.type === "core/endTurn") setCash(y, "s1", 0);
        y = act(y, a).state;
      }
      return y;
    };
    t = drainAndAdvance(t); // Q1 end: no payment due yet (originated in Q1)
    expect(loanTerms(loanPos(t)).misses).toBe(0);
    setCash(t, "s1", 0);
    t = drainAndAdvance(t); // Q2 end: first instalment missed
    const lt = loanTerms(loanPos(t));
    expect(lt.misses).toBe(1);
    expect(lt.arrFees).toBe(1_313); // 5% of 262.62 → 13.13
    expect(reputationDelta(t, "s1")).toBe(-3);
    setCash(t, "s1", 0);
    const before = t.shares.holdings.s0?.FSI ?? 0;
    t = drainAndAdvance(t); // Q3 end: second miss → foreclosure
    expect(reputationDelta(t, "s1")).toBe(-6);
    expect((t.shares.holdings.s0?.FSI ?? 0) - before).toBe(20);
    const p = Object.values(t.positions).find((x) => x.kind === "contract_loan")!;
    expect(p.seniority).toBe("unsecured");
    expect(loanTerms(p).schedule).toBe("deficiency");
  });

  it("arrears accrue default interest and are cured from cash at close of business", () => {
    let s = fresh();
    let t = signAll(s, loanDraft()).state;
    t = toNextQuarter(t);
    // Make s1 broke exactly at the next quarter end, then rich.
    const q = t.clock.quarter;
    while (t.clock.quarter === q) {
      setCash(t, "s1", 0);
      const a = E.legalActions(t, t.turn.active).find((z) => z.type === "core/roll") ?? E.legalActions(t, t.turn.active).find((z) => z.type === "core/endTurn")!;
      t = act(t, a).state;
    }
    expect(loanTerms(loanPos(t)).misses).toBe(1);
    setCash(t, "s1", 1_000_000);
    // s1's next close of business cures the arrears.
    let guard = 0;
    while (loanTerms(loanPos(t)).arrPrin + loanTerms(loanPos(t)).arrInt + loanTerms(loanPos(t)).arrFees > 0 && guard++ < 50) {
      const a = E.legalActions(t, t.turn.active).find((z) => z.type === "core/roll") ?? E.legalActions(t, t.turn.active).find((z) => z.type === "core/endTurn")!;
      t = act(t, a).state;
    }
    expect(loanTerms(loanPos(t)).consecutive).toBe(0);
  });

  it("prepayment pays balance + bal × i × τ and releases collateral", () => {
    let s = fresh();
    giveShares(s, "s1", "FSI", 20);
    give(s, "s1", 1_000_000);
    const r = signAll(s, loanDraft({ collateral: true }));
    expectFail(() => E.apply(r.state, { type: "contracts/repayLoan", seat: "s0", contract: r.id, clause: "L" }), "ILLEGAL_ACTION");
    const cash = r.state.ledger.cash.s1!;
    const p = act(r.state, { type: "contracts/repayLoan", seat: "s1", contract: r.id, clause: "L" });
    expect(cash - p.state.ledger.cash.s1!).toBe(100_000); // τ = 0 at the first turn
    expect(cst(p.state).contracts[r.id]!.escrow[0]!.status).toBe("returned");
    expect(cst(p.state).contracts[r.id]!.status).toBe("completed");
  });

  it("net worth (§11): the borrower owes par; the lender holds the PV of the instalments at base + the borrower's spread, capped at the payoff", () => {
    let s = fresh();
    const r = signAll(s, loanDraft());
    expect(contractsNetWorth(r.state, "s1")).toBe(-100_000);
    // Default host: base 400 bp, borrower BBB (+250 bp) → 650 bp; instalments at the ends of Q2..Q5 (n = 1..4).
    const pv = [26_262, 26_262, 26_262, 26_264].reduce((a, c, i) => a + roundHalfEven(c * detPowInt(1 + 650 / 40000, -(i + 1))), 0);
    expect(pv).toBeGreaterThan(100_000); // an 8% loan to a 6.5% credit has a PV above par…
    // …but the borrower may prepay at par at any time, so the lender is owed at most the payoff
    // (audit: otherwise a usurious loan between two seats conjures net worth from nothing).
    expect(contractsNetWorth(r.state, "s0")).toBe(Math.min(pv, 100_000));
    // A 0% loan is worth less than par to the lender: lending cheaply to a friend is not free net worth.
    const z = signAll(fresh(), loanDraft({ rate: 0 }));
    expect(contractsNetWorth(z.state, "s0")).toBeLessThan(100_000);
  });

  it("a lender who cannot advance the principal breaches", () => {
    let s = fresh();
    const d = loanDraft();
    d.clauses[0]!.trigger = { kind: "at_quarter", n: 1 };
    const r = signAll(s, d);
    let t = r.state;
    setCash(t, "s0", 0);
    t = toNextQuarter(t);
    const c = cst(t).contracts[r.id]!;
    expect(c.breaches[0]!.party).toBe("s0");
    expect(c.clauseState.L!.status).toBe("breached");
  });
});

describe("options (ECONOMY_MATH §9)", () => {
  const opt = (over: Record<string, unknown> = {}) =>
    draft(["s0", "s1"], [clause("O", {
      kind: "option", holder: "s0", writer: "s1", ticker: "PTC", qty: 10, strikeCents: 6_000, expiryQuarter: 1,
      right: "call", settlement: "cash", exercise: "european", premiumCents: 1_000, ...over,
    } as never)], { expiryQuarter: (over["expiryQuarter"] as number | undefined) ?? 1 });

  it("European cash call settles at P_ref at expiry", () => {
    let s = fresh();
    const r = signAll(s, opt());
    expect(r.state.ledger.cash.s1! - s.ledger.cash.s1!).toBe(1_000 - 0); // premium (fee paid by proposer s0)
    const q = runQuarter(setPrice(r.state, "PTC", 7_000));
    const ev = cst(q.state).contracts[r.id]!;
    expect(ev.clauseState.O!.status).toBe("done");
    const settled = ofType(q.events, "contracts/optionSettled")[0]!;
    expect(settled.refPrice).toBe(7_000);
    expect(settled.payoffCents).toBe(10_000); // 10 × (70 − 60)
    const journal = ofType(q.events, "core/journal").filter((j) => j.entry.reason === "contracts:optionSettlement");
    expect(journal[0]!.entry.postings).toEqual([{ from: "s1", to: "s0", cents: 10_000 }]);
    expect(ev.status).toBe("completed");
  });

  it("lapses out of the money", () => {
    const r = signAll(fresh(), opt());
    const t = toNextQuarter(r.state);
    expect(cst(t).contracts[r.id]!.clauseState.O!.status).toBe("lapsed");
  });

  it("physical call delivers shares against the strike; a writer who cannot deliver breaches (forfeit covers it)", () => {
    let s = fresh();
    giveShares(s, "s1", "PTC", 10);
    const d = opt({ settlement: "physical" });
    d.collateral = [{ party: "s1", asset: { kind: "shares", ticker: "PTC", qty: 10 } }];
    const r = signAll(s, d);
    let t = setPrice(r.state, "PTC", 7_000);
    t = toNextQuarter(t);
    expect(t.shares.holdings.s0?.PTC).toBe(10);
    expect(t.shares.holdings.s1?.PTC ?? 0).toBe(0);
    expect(cst(t).contracts[r.id]!.status).toBe("completed");
  });

  it("American options may be exercised early by the holder only", () => {
    let s = fresh();
    const r = signAll(s, opt({ exercise: "american", expiryQuarter: 2 }), "s0");
    let t = setPrice(r.state, "PTC", 9_000);
    expectFail(() => applyAs(E, t, { type: "contracts/exercise", seat: "s1", contract: r.id, clause: "O" }), "ILLEGAL_ACTION");
    const x = act(t, { type: "contracts/exercise", seat: "s0", contract: r.id, clause: "O" });
    expect(ofType(x.events, "contracts/optionSettled")[0]!.payoffCents).toBe(30_000);
  });

  it("net worth values an option at intrinsic value at P_ref", () => {
    const r = signAll(fresh(), opt({ expiryQuarter: 2 }));
    const t = setPrice(r.state, "PTC", 6_500);
    expect(contractsNetWorth(t, "s0")).toBe(5_000);
    expect(contractsNetWorth(t, "s1")).toBe(-5_000);
  });
});

function collect(start: GameState, quarters: number): number[] {
  let t = start;
  const paid: number[] = [];
  for (let q = 0; q < quarters; q++) {
    const q0 = t.clock.quarter;
    while (t.clock.quarter === q0 && t.status === "playing") {
      const a = E.legalActions(t, t.turn.active).find((x) => x.type === "core/roll") ?? E.legalActions(t, t.turn.active).find((x) => x.type === "core/endTurn")!;
      const r = act(t, a);
      for (const e of ofType(r.events, "contracts/loanPayment")) if (e.paidCents > 0) paid.push(e.paidCents);
      t = r.state;
    }
  }
  return paid;
}
