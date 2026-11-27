import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { amortizationSchedule } from "../../../src/index";
import {
  applyPaymentOrder,
  assessedValue,
  bankingPositions,
  loanTerms,
  owedNow,
  scheduleFor,
  termCapacity,
  termLoanQuote,
} from "../../../src/modules/banking";
import { BIG_ESTATE, act, adjustCash, bankOnly, fresh, ofType, own, playUntil, setCash, setLvi, setMacro, toNextQuarter } from "./helpers";

describe("ECONOMY_MATH §5.2 level-payment annuity (golden)", () => {
  it("ƒ1,000 at 8% over 4 quarters", () => {
    const rows = scheduleFor(100_000, 800, 4);
    expect(rows.map((r) => [r.interest, r.payment, r.principal, r.balance])).toEqual([
      [2000, 26262, 24262, 75738],
      [1515, 26262, 24747, 50991],
      [1020, 26262, 25242, 25749],
      [515, 26264, 25749, 0],
    ]);
    expect(rows.reduce((a, r) => a + r.principal, 0)).toBe(100_000);
    expect(rows.reduce((a, r) => a + r.interest, 0)).toBe(5050);
  });

  it("a real MBP term loan at 8% follows the golden schedule through the quarter pipeline", () => {
    let s = fresh({ seats: 2 });
    setMacro(s, 550); // base 5.50% + BBB 2.50% × 1.0 = 8.00%
    own(s, "s0", BIG_ESTATE);
    const q = termLoanQuote(s, "s0")!;
    expect(q.rating).toBe("BBB");
    expect(q.rateBp).toBe(800);
    expect(termCapacity(s, "s0").capacity).toBeGreaterThanOrEqual(100_000);
    s = act(bankOnly, s, { type: "banking/takeLoan", seat: "s0", cents: 100_000, quarters: 4 }).state;
    const [p] = bankingPositions(s, { debtor: "s0", loan: "termLoan" });
    expect(loanTerms(p!).paymentCents).toBe(26262);
    expect(loanTerms(p!).stub).toBe(false);
    const balances: number[] = [];
    const payments: number[] = [];
    for (let k = 0; k < 4; k++) {
      setMacro(s, 550);
      const r = toNextQuarter(bankOnly, s);
      s = r.state;
      for (const e of ofType(r.events, "banking/paymentMade")) if (e.position === p!.id) payments.push(e.interest + e.principal);
      balances.push(s.positions[p!.id]!.principal);
    }
    expect(payments).toEqual([26262, 26262, 26262, 26264]);
    expect(balances).toEqual([75738, 50991, 25749, 0]);
    expect(s.positions[p!.id]!.status).toBe("closed");
  });

  it("property: Σ principal = L and the final balance is 0 for any loan", () => {
    fc.assert(
      fc.property(fc.integer({ min: 100, max: 50_000_000 }), fc.integer({ min: 0, max: 3000 }), fc.integer({ min: 4, max: 12 }), (L, bp, n) => {
        const rows = amortizationSchedule(L, bp, n);
        expect(rows.reduce((a, r) => a + r.principal, 0)).toBe(L);
        expect(rows[rows.length - 1]!.balance).toBe(0);
      }),
    );
  });
});

describe("payment application order (ECONOMY_MATH §5.3)", () => {
  it("fees → arrears interest → arrears principal → current interest → current principal", () => {
    const owed = { fees: 100, arrearsInterest: 200, arrearsPrincipal: 300, currentInterest: 400, currentPrincipal: 500 };
    expect(applyPaymentOrder(owed, 250).paid).toEqual({ fees: 100, arrearsInterest: 150, arrearsPrincipal: 0, currentInterest: 0, currentPrincipal: 0 });
    expect(applyPaymentOrder(owed, 1000).paid).toEqual({ fees: 100, arrearsInterest: 200, arrearsPrincipal: 300, currentInterest: 400, currentPrincipal: 0 });
    expect(applyPaymentOrder(owed, 99999).total).toBe(1500);
    expect(applyPaymentOrder(owed, -5).total).toBe(0);
  });

  it("property: paid + remaining = owed, nothing negative, total = min(cash, owed)", () => {
    const amt = fc.integer({ min: 0, max: 1_000_000 });
    fc.assert(
      fc.property(amt, amt, amt, amt, amt, fc.integer({ min: -100, max: 6_000_000 }), (a, b, c, d, e, cash) => {
        const owed = { fees: a, arrearsInterest: b, arrearsPrincipal: c, currentInterest: d, currentPrincipal: e };
        const r = applyPaymentOrder(owed, cash);
        for (const k of Object.keys(owed) as (keyof typeof owed)[]) {
          expect(r.paid[k] + r.remaining[k]).toBe(owed[k]);
          expect(r.paid[k]).toBeGreaterThanOrEqual(0);
          expect(r.remaining[k]).toBeGreaterThanOrEqual(0);
        }
        expect(r.total).toBe(Math.min(Math.max(0, cash), a + b + c + d + e));
      }),
    );
  });
});

describe("mortgages", () => {
  it("lend 50% of list price, floating base + 2%, interest-only, redeem at par + accrued", () => {
    let s = fresh();
    own(s, "s0", [39]); // Sovereign Parade, list ƒ370
    const before = s.ledger.cash.s0!;
    s = act(bankOnly, s, { type: "banking/mortgage", seat: "s0", square: 39 }).state;
    expect(s.ledger.cash.s0! - before).toBe(18_500);
    expect(s.lots[39]!.mortgaged).toBe(true);
    const [m] = bankingPositions(s, { debtor: "s0", loan: "mortgage" });
    expect(loanTerms(m!).rateBp).toBe(600); // base 4% + 2%
    // second mortgage on the same deed is refused
    expect(() => bankOnly.apply(s, { type: "banking/mortgage", seat: "s0", square: 39 })).toThrow(/mortgaged/);
    // a quarter of interest-only: 18,500 × 6% / 4 = 277.50 → 278 (half-even)
    const r = toNextQuarter(bankOnly, s);
    s = r.state;
    const paid = ofType(r.events, "banking/paymentMade").find((e) => e.position === m!.id)!;
    expect(paid.interest).toBe(278);
    expect(paid.principal).toBe(0);
    expect(s.positions[m!.id]!.principal).toBe(18_500);
    s = act(bankOnly, s, { type: "banking/redeem", seat: s.turn.active === "s0" ? "s0" : "s0", square: 39 }).state;
    expect(s.lots[39]!.mortgaged).toBe(false);
    expect(s.positions[m!.id]!.status).toBe("closed");
  });

  it("missed payments: arrears at contract + 2%, 5% late fee, marks, then foreclosure after two misses", () => {
    let s = fresh({ seats: 2 });
    own(s, "s0", [39]);
    s = act(bankOnly, s, { type: "banking/mortgage", seat: "s0", square: 39 }).state;
    const [m] = bankingPositions(s, { debtor: "s0", loan: "mortgage" });
    setCash(s, "s0", 0);
    // s0 gets the stipend each lap; keep them broke at each quarter-end by draining before the pipeline
    s = playUntil(bankOnly, s, (x) => x.turn.phase === "quarterEnd" || (x.clock.round === x.clock.roundsPerQuarter && x.turn.active === "s1" && x.turn.phase === "desk")).state;
    setCash(s, "s0", 0);
    let r = toNextQuarter(bankOnly, s);
    s = r.state;
    const miss1 = ofType(r.events, "banking/paymentMissed").find((e) => e.position === m!.id)!;
    expect(miss1).toBeTruthy();
    expect(miss1.unpaid).toBe(278);
    expect(miss1.lateFee).toBe(14); // 5% of 278 = 13.9 → 14
    let t = loanTerms(s.positions[m!.id]!);
    expect(t.arrearsInterest).toBe(278);
    expect(t.fees).toBe(14);
    expect(t.missedConsecutive).toBe(1);
    expect(s.modules.banking.credit.s0!.missedMarks).toEqual([1]);

    s = playUntil(bankOnly, s, (x) => x.clock.round === x.clock.roundsPerQuarter && x.turn.active === "s1" && x.turn.phase === "desk").state;
    setCash(s, "s0", 0);
    setCash(s, "s1", 500_000);
    r = playUntil(bankOnly, s, (x) => x.pending.length > 0 || x.clock.quarter > 2);
    s = r.state;
    t = loanTerms(s.positions[m!.id]!);
    expect(t.missedConsecutive).toBe(2);
    // arrears accrued default interest at 8%: 278 × 8% / 4 = 5.56 → 6
    expect(t.arrearsInterest).toBe(278 + 6 + 278);
    expect(s.pending.length).toBe(1);
    expect(s.pending[0]!.kind).toBe("foreclosure");
    const auction = s.pending[0]!.id;
    const reserve = Math.round((assessedValue(s, 39) * 4000) / 10000);
    expect(s.modules.banking.auctions[auction]!.items[0]!.reserve).toBe(reserve);
    r = act(bankOnly, s, { type: "banking/sealedBid", seat: "s1", auction, bids: { "lot:39": 30_000 } });
    s = r.state;
    expect(s.lots[39]!.owner).toBe("s1");
    expect(s.lots[39]!.mortgaged).toBe(false);
    // second-price with one bidder: pays the reserve
    expect(ofType(r.events, "banking/lotSold")[0]!.price).toBe(reserve);
    // proceeds (the reserve) < claim: the deficiency becomes an unsecured claim
    const claim = 18_500 + (278 + 6 + 278) + 28;
    const d = s.positions[m!.id]!;
    expect(d.status).toBe("open");
    expect(d.kind).toBe("deficiency");
    expect(d.seniority).toBe("unsecured");
    expect(d.collateral).toBeNull();
    expect(owedNow(s, d)).toBe(claim - reserve);
    expect(s.modules.banking.foreclosures.map((f) => f.square)).toEqual([39]);
    expect(s.ledger.cash.s0!).toBe(0);
  });
});

describe("MBP lending gates and capacity (ECONOMY_MATH §5.4, §6.3)", () => {
  it("capacity = 40% × Σ assessed unpledged × rating factor − existing term debt", () => {
    const s = fresh();
    own(s, "s0", [37, 39]);
    setLvi(s, 8, 1500);
    const assessed = assessedValue(s, 37) + assessedValue(s, 39);
    expect(assessed).toBe(Math.round(35_000 * 1.5) + Math.round(37_000 * 1.5));
    expect(termCapacity(s, "s0").capacity).toBe(Math.round((assessed * 4000 * 80) / 1_000_000));
  });

  it("rejects over-limit, bad terms, D, and requires pledges at B", () => {
    let s = fresh();
    own(s, "s0", BIG_ESTATE);
    expect(() => bankOnly.apply(s, { type: "banking/takeLoan", seat: "s0", cents: 10_000_000, quarters: 8 })).toThrow(/limit/);
    expect(() => bankOnly.apply(s, { type: "banking/takeLoan", seat: "s0", cents: 10_000, quarters: 3 })).toThrow(/term/);
    expect(() => bankOnly.apply(s, { type: "banking/takeLoan", seat: "s0", cents: 10_000, quarters: 13 })).toThrow(/term/);
    s.modules.banking.credit.s0!.rating = "B";
    expect(() => bankOnly.apply(s, { type: "banking/takeLoan", seat: "s0", cents: 10_000, quarters: 8 })).toThrow(/pledged/);
    const ok = act(bankOnly, s, { type: "banking/takeLoan", seat: "s0", cents: 10_000, quarters: 8, pledge: [37, 39] }).state;
    const [p] = bankingPositions(ok, { debtor: "s0", loan: "termLoan" });
    expect(p!.seniority).toBe("secured");
    expect(loanTerms(p!).pledged).toEqual([37, 39]);
    expect(loanTerms(p!).rateBp).toBe(400 + 600);
    // pledged deeds cannot be mortgaged
    expect(() => bankOnly.apply(ok, { type: "banking/mortgage", seat: "s0", square: 37 })).toThrow(/pledged/);
    s.modules.banking.credit.s0!.rating = "D";
    expect(() => bankOnly.apply(s, { type: "banking/takeLoan", seat: "s0", cents: 10_000, quarters: 8, pledge: [37] })).toThrow(/D/);
  });

  it("MBP refinances at the Exchequer when it lacks cash, and repays from principal received", () => {
    let s = fresh();
    own(s, "s0", BIG_ESTATE);
    expect(s.ledger.cash.MBP).toBe(0);
    s = act(bankOnly, s, { type: "banking/takeLoan", seat: "s0", cents: 50_000, quarters: 4 }).state;
    const [refi] = bankingPositions(s, { debtor: "MBP", loan: "mbpRefi" });
    expect(refi!.principal).toBe(50_000);
    const [loan] = bankingPositions(s, { debtor: "s0", loan: "termLoan" });
    s = act(bankOnly, s, { type: "banking/repay", seat: "s0", position: loan!.id, cents: owedNow(s, loan!) }).state;
    expect(s.positions[loan!.id]!.status).toBe("closed");
    expect(s.positions[refi!.id]!.principal).toBe(0);
  });

  it("prepayment mid-quarter pays principal + accrued bal × i × τ, no penalty", () => {
    let s = fresh();
    own(s, "s0", BIG_ESTATE);
    setMacro(s, 550);
    s = act(bankOnly, s, { type: "banking/takeLoan", seat: "s0", cents: 100_000, quarters: 4 }).state;
    const [p] = bankingPositions(s, { debtor: "s0", loan: "termLoan" });
    // advance 4 turns into the quarter (2 seats × 8 rounds = 16 turns per quarter → τ = 4/16)
    s = playUntil(bankOnly, s, (x) => x.clock.turnsThisQuarter === 4 && x.turn.phase === "desk").state;
    expect(owedNow(s, p!)).toBe(100_000 + Math.round(100_000 * 0.02 * 0.25));
    adjustCash(s, s.turn.active, 0);
    const payer = "s0";
    if (s.turn.active !== "s0") s = playUntil(bankOnly, s, (x) => x.turn.active === "s0" && x.turn.phase === "desk").state;
    const owed = owedNow(s, p!);
    s = act(bankOnly, s, { type: "banking/repay", seat: payer, position: p!.id, cents: owed }).state;
    expect(s.positions[p!.id]!.status).toBe("closed");
  });
});

describe("an unsecured debt left unpaid sends the debtor into receivership (§15.1)", () => {
  it("three missed quarter-ends in a row on an unsecured MBP loan call in the Receiver", () => {
    let s = fresh();
    own(s, "s0", BIG_ESTATE); // assets to lend against, none pledged
    s = act(bankOnly, s, { type: "banking/takeLoan", seat: "s0", cents: 50_000, quarters: 8 }).state;
    const [loan] = bankingPositions(s, { debtor: "s0", loan: "termLoan" });
    expect(loan!.seniority).toBe("unsecured");
    const events: string[] = [];
    for (let q = 0; q < 4 && !s.modules.banking.receiverships.s0; q++) {
      s = playUntil(bankOnly, s, (x) => x.clock.round === x.clock.roundsPerQuarter && x.turn.active === "s1" && x.turn.phase === "desk").state;
      setCash(s, "s0", 0); // nothing to pay the instalment with (not negative: no shortfall)
      const r = toNextQuarter(bankOnly, s);
      s = r.state;
      events.push(...r.events.map((e) => e.type));
    }
    expect(events).toContain("banking/unpaidDebtReceivership");
    expect(events.filter((t) => t.startsWith("banking/receiv")).length, events.filter((t) => t.startsWith("banking/")).join(",")).toBeGreaterThan(0);
  });
});
