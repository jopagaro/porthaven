/**
 * Adversarial review of the banking module: each test pins a defect found against
 * GAME_DESIGN.md / ECONOMY_MATH.md (it failed before the fix).
 */
import { describe, expect, it } from "vitest";
import { createEngine, defineModule, engine as defaultEngine, post, roundHalfEven, setLotOwner, transferShares, type GameState, type SeatId } from "../../../src/index";
import {
  assessedValue,
  bankingModule,
  bankingPositions,
  bankingRefusal,
  hmLoanOf,
  loanTerms,
  owedNow,
  refPriceCents,
  termCapacity,
  termLoanQuote,
} from "../../../src/modules/banking";
import { BIG_ESTATE, act, actAs, bankOnly, fresh, giveShares, ofType, own, playUntil, setCash, setMacro, setPrice, toNextQuarter } from "./helpers";

function lastRoundS1Desk(x: GameState): boolean {
  return x.clock.round === x.clock.roundsPerQuarter && x.turn.active === "s1" && x.turn.phase === "desk";
}

/** Drive `seat` (with negative cash) through shortfall and grace into receivership. */
function toReceivership(engine: typeof bankOnly, s: GameState, seat: SeatId, cash: number): GameState {
  s = playUntil(engine, s, (x) => x.turn.active === seat && x.turn.phase === "desk").state;
  for (let k = 0; k < 2; k++) {
    s = act(engine, s, { type: "core/roll", seat }).state;
    while (s.turn.mayRollAgain && s.turn.active === seat) s = act(engine, s, { type: "core/roll", seat }).state;
    setCash(s, seat, cash);
    s = act(engine, s, { type: "core/endTurn", seat }).state;
    if (s.modules.banking.receiverships[seat]) return s;
    s = playUntil(engine, s, (x) => x.turn.active === seat && x.turn.phase === "desk").state;
  }
  return s;
}

describe("Harbourmaster: reporting him cannot be re-rolled", () => {
  it("one report per loan: after a failure the second report is refused (no repeated 40% erase attempts)", () => {
    let failures = 0;
    for (let seed = 1; seed <= 40 && failures < 2; seed++) {
      let s = fresh({ seed });
      s = act(bankOnly, s, { type: "banking/hmBorrow", seat: "s0", cents: 60_000 }).state;
      s = act(bankOnly, s, { type: "banking/hmReport", seat: "s0" }).state;
      const p = hmLoanOf(s, "s0");
      if (!p) continue; // success: the debt is erased and he vanishes
      failures++;
      expect(loanTerms(p).rung).toBe(4);
      expect(() => bankOnly.apply(s, { type: "banking/hmReport", seat: "s0" })).toThrow(/already reported/);
    }
    expect(failures).toBeGreaterThan(0);
  });
});

describe("Harbourmaster: rollover off means the bullet is collected", () => {
  it("at the due date a seat that has turned rollover off and can pay is charged in full, not sent up the ladder", () => {
    let s = fresh();
    s = act(bankOnly, s, { type: "banking/hmBorrow", seat: "s0", cents: 50_000 }).state;
    s = act(bankOnly, s, { type: "banking/hmSetRollover", seat: "s0", auto: false }).state;
    const id = hmLoanOf(s, "s0")!.id;
    s = toNextQuarter(bankOnly, s).state;
    s = playUntil(bankOnly, s, lastRoundS1Desk).state;
    setCash(s, "s0", 1_000_000);
    const r = toNextQuarter(bankOnly, s);
    expect(ofType(r.events, "banking/hmRung")).toEqual([]);
    expect(r.state.positions[id]!.status).toBe("closed");
    expect(r.state.ledger.cash.s0).toBe(1_000_000 - 78_125); // 500 × 1.25 × 1.25
  });
});

describe("Harbourmaster: rung wards are per quarter", () => {
  it("harbourmasterWards (crime +1 at the next cityIndices) is reset each quarter instead of accumulating forever", () => {
    let s = fresh();
    s.modules.banking.harbourmasterWards = [3, 5];
    s = toNextQuarter(bankOnly, s).state;
    expect(s.modules.banking.harbourmasterWards).toEqual([]);
  });

  it("the ladder is frozen while the seat is in receivership (no repossession out of the estate)", () => {
    let s = fresh();
    giveShares(s, "s0", "PTC", 10);
    s = act(bankOnly, s, { type: "banking/hmBorrow", seat: "s0", cents: 10_000 }).state;
    const p = hmLoanOf(s, "s0")!;
    loanTerms(p).rung = 2;
    s.modules.banking.receiverships.s0 = { sinceTurn: s.turn.turnNumber, auction: null };
    const r = playUntil(bankOnly, s, (x) => x.turn.active === "s1" && x.turn.phase === "desk");
    expect(ofType(r.events, "banking/hmRung")).toEqual([]);
    expect(r.state.shares.holdings.s0?.PTC).toBe(10);
  });
});

describe("share sales: no impact-free slicing, no P_ref arbitrage", () => {
  function pledged(): GameState {
    let s = fresh();
    giveShares(s, "s0", "PTC", 60);
    setPrice(s, "PTC", 5000);
    s = act(bankOnly, s, { type: "banking/marginBorrow", seat: "s0", ticker: "PTC", qty: 60, cents: 150_000 }).state;
    return s;
  }
  const value = (s: GameState) => s.ledger.cash.s0! - owedNow(s, bankingPositions(s, { debtor: "s0", loan: "marginLoan" })[0]!);

  it("selling a pledged block in 1-share slices within a turn never beats selling it at once (ECONOMY_MATH §8.5)", () => {
    let whole = pledged();
    const [p] = bankingPositions(whole, { debtor: "s0", loan: "marginLoan" });
    whole = act(bankOnly, whole, { type: "banking/marginSell", seat: "s0", position: p!.id, qty: 25 }).state;
    let sliced = pledged();
    for (let k = 0; k < 25; k++) sliced = act(bankOnly, sliced, { type: "banking/marginSell", seat: "s0", position: p!.id, qty: 1 }).state;
    expect(value(sliced)).toBeLessThanOrEqual(value(whole));
  });

  it("with the Bourse present, a margin sale trades at the market mid through the Bourse, not at P_ref", () => {
    let s = defaultEngine.newGame({ seats: [{ kind: "human", name: "A" }, { kind: "human", name: "B" }], seatCount: 2, seed: 99, rulesVersion: 2 });
    s = playUntil(defaultEngine, s, (x) => x.turn.active === "s0" && x.turn.phase === "desk", 50).state;
    transferShares(s, "ECONOMY", "s0", "PTC", 20);
    const ref = refPriceCents(s, "PTC");
    s = act(defaultEngine, s, { type: "banking/marginBorrow", seat: "s0", ticker: "PTC", qty: 20, cents: 1_000 }).state;
    // a rival has just dumped PTC: the mid sits 15% below P_ref (temporary impact T = −0.15)
    (s.modules.bourse.companies as Record<string, { tempE9: number }>).PTC!.tempE9 = -150_000_000;
    const [p] = bankingPositions(s, { debtor: "s0", loan: "marginLoan" });
    const before = s.ledger.cash.s0!;
    const r = act(defaultEngine, s, { type: "banking/marginSell", seat: "s0", position: p!.id, qty: 10 });
    expect(ofType(r.events, "bourse/trade").length).toBe(1);
    const received = r.state.ledger.cash.s0! - before + 1_000 + loanTerms(p!).accrued; // add back the loan repayment
    expect(received).toBeLessThan(ref * 10 * 0.9); // P_ref × 0.98 would be the arbitrage
  });
});

describe("MBP pricing: never below its funding cost", () => {
  it("reputation and Ex-Banker discounts cannot push an AA/AAA spread below the grade's expected loss", () => {
    const s = fresh({ backgrounds: ["exBanker", null] });
    setMacro(s, 400, "boom"); // AA 1.00% × 0.9 = 90bp; −50 (Rep ≥ 80) −50 (Ex-Banker) = −10bp before the floor
    (s.modules as unknown as Record<string, unknown>).politics = { seats: { s0: { reputation: 90 } } };
    s.modules.banking.credit.s0!.rating = "AA";
    const q = termLoanQuote(s, "s0")!;
    expect(q.rating).toBe("AA");
    expect(q.spreadBp).toBe(10); // the AA expected loss per year (ECONOMY_MATH §6.2)
    expect(q.rateBp).toBeGreaterThan(400);
  });
});

describe("credit limits (ECONOMY_MATH §5.4): existing MBP debt", () => {
  it("margin loans owed to MBP reduce term-loan capacity", () => {
    let s = fresh();
    own(s, "s0", BIG_ESTATE);
    giveShares(s, "s0", "PTC", 40);
    setPrice(s, "PTC", 5000);
    const before = termCapacity(s, "s0").capacity;
    s = act(bankOnly, s, { type: "banking/marginBorrow", seat: "s0", ticker: "PTC", qty: 40, cents: 50_000 }).state;
    expect(termCapacity(s, "s0").existing).toBe(50_000);
    expect(termCapacity(s, "s0").capacity).toBe(before - 50_000);
  });
});

describe("pledged deeds: due on sale", () => {
  it("selling a pledged deed away makes its share of the term loan due (no 'secured only' bypass)", () => {
    let s = fresh();
    own(s, "s0", [37, 39]);
    s = act(bankOnly, s, { type: "banking/takeLoan", seat: "s0", cents: 20_000, quarters: 8, pledge: [37, 39] }).state;
    const [p] = bankingPositions(s, { debtor: "s0", loan: "termLoan" });
    const owed = owedNow(s, p!);
    setLotOwner(s, 39, "s1"); // e.g. sold through the property module
    const cash = s.ledger.cash.s0!;
    s = act(bankOnly, s, { type: "banking/repay", seat: "s0", position: p!.id, cents: 1 }).state; // any banking action reconciles
    const after = s.positions[p!.id]!;
    expect(loanTerms(after).pledged).toEqual([37]);
    const due = roundHalfEven((owed * assessedValue(s, 39)) / (assessedValue(s, 37) + assessedValue(s, 39)));
    expect(cash - s.ledger.cash.s0!).toBe(due + 1);
  });
});

describe("margin loans: collateral and missed payments", () => {
  it("a margin loan whose pledged shares have left the seat falls due at close of business", () => {
    let s = fresh();
    giveShares(s, "s0", "PTC", 40);
    setPrice(s, "PTC", 5000);
    s = act(bankOnly, s, { type: "banking/marginBorrow", seat: "s0", ticker: "PTC", qty: 40, cents: 50_000 }).state;
    const [p] = bankingPositions(s, { debtor: "s0", loan: "marginLoan" });
    transferShares(s, "s0", "s1", "PTC", 40); // moved by another module (e.g. a contract)
    const r = playUntil(bankOnly, s, (x) => x.turn.active === "s1" && x.turn.phase === "desk");
    expect(r.state.positions[p!.id]!.status).toBe("closed");
  });

  it("two consecutive missed margin interest payments sell the pledged shares (secured loan, §5.3)", () => {
    let s = fresh();
    giveShares(s, "s0", "PTC", 40);
    setPrice(s, "PTC", 5000);
    s = act(bankOnly, s, { type: "banking/marginBorrow", seat: "s0", ticker: "PTC", qty: 40, cents: 50_000 }).state;
    const [p] = bankingPositions(s, { debtor: "s0", loan: "marginLoan" });
    for (let k = 0; k < 2; k++) {
      s = playUntil(bankOnly, s, lastRoundS1Desk).state;
      setCash(s, "s0", 0);
      setPrice(s, "PTC", 5000);
      s = toNextQuarter(bankOnly, s).state;
    }
    expect(s.shares.holdings.s0?.PTC ?? 0).toBe(0);
    expect(s.positions[p!.id]!.status).toBe("closed");
  });
});

describe("foreclosure deficiency", () => {
  it("is an unsecured claim due at the next quarter-end, not a perpetual interest-only loan", () => {
    let s = fresh({ seats: 2 });
    own(s, "s0", [39]);
    s = act(bankOnly, s, { type: "banking/mortgage", seat: "s0", square: 39 }).state;
    const [m] = bankingPositions(s, { debtor: "s0", loan: "mortgage" });
    for (let k = 0; k < 2; k++) {
      s = playUntil(bankOnly, s, lastRoundS1Desk).state;
      setCash(s, "s0", 0);
      s = playUntil(bankOnly, s, (x) => x.pending.length > 0 || x.clock.quarter > k + 1).state;
    }
    s = act(bankOnly, s, { type: "banking/sealedBid", seat: "s1", auction: s.pending[0]!.id, bids: {} }).state;
    const d = s.positions[m!.id]!;
    expect(d.kind).toBe("deficiency");
    const owed = owedNow(s, d);
    s = playUntil(bankOnly, s, lastRoundS1Desk).state;
    setCash(s, "s0", 1_000_000);
    s = toNextQuarter(bankOnly, s).state;
    expect(s.positions[m!.id]!.status).toBe("closed");
    expect(1_000_000 - s.ledger.cash.s0!).toBeGreaterThanOrEqual(owed);
  });
});

describe("receivership: margin collateral pays MBP first", () => {
  /** A stand-in Bourse whose liquidate sells every share at P_ref, ignoring pledges (as the real one does, kind "forced"). */
  const bourseStub = defineModule({
    name: "bourse",
    initState: () => ({}) as never,
    handle(state, a, ctx) {
      if ((a as { type: string }).type !== "bourse/liquidate") ctx.fail("UNKNOWN_ACTION", "stub");
      const seat = (a as unknown as { seat: SeatId }).seat;
      for (const t of Object.keys(state.shares.holdings[seat] ?? {})) {
        const q = state.shares.holdings[seat]![t]!;
        transferShares(state, seat, "ECONOMY", t, q);
        post(state, { from: "ECONOMY", to: seat, cents: refPriceCents(state, t) * q }, "stub:sale");
      }
    },
  });
  const engine = createEngine([bankingModule, bourseStub]);

  it("the margin lender is paid from the pledged shares, not demoted behind the shortfall", () => {
    let s = engine.newGame({ seats: [{ kind: "human", name: "A" }, { kind: "human", name: "B" }], seatCount: 2, seed: 7, rulesVersion: 2, rules: { harbourmaster: true, comeback: false } });
    giveShares(s, "s0", "PTC", 40);
    setPrice(s, "PTC", 5000);
    s = act(engine, s, { type: "banking/marginBorrow", seat: "s0", ticker: "PTC", qty: 40, cents: 50_000 }).state;
    const [p] = bankingPositions(s, { debtor: "s0", loan: "marginLoan" });
    s = toReceivership(engine, s, "s0", -500_000);
    expect(s.seats[0]!.status === "bankrupt" || !!s.modules.banking.receiverships.s0).toBe(true);
    const closed = s.positions[p!.id]!;
    expect(closed.status).toBe("closed"); // repaid from its own collateral, not written off
  });
});

describe("bankruptcy keeps the estate's receivables", () => {
  it("a loan owed TO the bankrupt seat passes to the Exchequer instead of being erased", () => {
    let s = fresh({ seats: 3 });
    own(s, "s1", [39]);
    s = actAs(bankOnly, s, { type: "banking/mortgage", seat: "s1", square: 39 }).state;
    const [m] = bankingPositions(s, { debtor: "s1", loan: "mortgage" });
    s.positions[m!.id]!.creditor = "s0"; // s0 holds the paper (as a buyer of a note would)
    s = toReceivership(bankOnly, s, "s0", -10_000_000);
    expect(s.seats[0]!.status).toBe("bankrupt");
    const after = s.positions[m!.id]!;
    expect(after.status).toBe("open");
    expect(after.creditor).toBe("EXCHEQUER");
    expect(s.lots[39]!.mortgaged).toBe(true);
  });
});

describe("white-knight rescue: what may be assumed", () => {
  it("refuses the Harbourmaster's loan, a mortgage without its deed, a margin loan without its shares, and a loan owed to the rescuer", () => {
    let s = fresh({ seats: 3 });
    own(s, "s0", [37, 39]);
    giveShares(s, "s0", "PTC", 20);
    setPrice(s, "PTC", 5000);
    s = act(bankOnly, s, { type: "banking/hmBorrow", seat: "s0", cents: 10_000 }).state;
    s = act(bankOnly, s, { type: "banking/mortgage", seat: "s0", square: 39 }).state;
    s = act(bankOnly, s, { type: "banking/marginBorrow", seat: "s0", ticker: "PTC", qty: 20, cents: 10_000 }).state;
    const hm = hmLoanOf(s, "s0")!.id;
    const mort = bankingPositions(s, { debtor: "s0", loan: "mortgage" })[0]!.id;
    const marg = bankingPositions(s, { debtor: "s0", loan: "marginLoan" })[0]!.id;
    setCash(s, "s0", -100);
    s.modules.banking.shortfalls.s0 = { sinceTurn: s.turn.turnNumber, cents: 100 };
    const offer = (extra: Record<string, unknown>) => bankingRefusal(s, { type: "banking/offerRescue", seat: "s1", target: "s0", cents: 100, ...extra } as never);
    expect(offer({ assumeLoans: [hm] })?.message).toMatch(/Harbourmaster/);
    expect(offer({ assumeLoans: [mort] })?.message).toMatch(/with its deed/);
    expect(offer({ assumeLoans: [mort], squares: [39] })).toBeNull();
    expect(offer({ assumeLoans: [marg] })?.message).toMatch(/pledged/);
    s.positions[mort]!.creditor = "s1";
    expect(offer({ assumeLoans: [mort], squares: [39] })?.message).toMatch(/owed to you/);
  });
});
