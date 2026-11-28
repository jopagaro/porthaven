import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  RATING_PD_QTR_BP,
  RATING_SPREAD_BP,
  bondMarketOpen,
  computeCreditScore,
  currentRating,
  effectiveRating,
  ratingForScore,
  ratingSpreadBp,
  scoreMilli,
  termLoanQuote,
} from "../../../src/modules/banking";
import { outlookFor } from "../../../src/modules/banking/credit";
import { BIG_ESTATE, act, actAs, bankOnly, fresh, ofType, own, playUntil, setCash, setMacro, toNextQuarter } from "./helpers";

describe("credit score (GAME_DESIGN §6.3, ECONOMY_MATH §6.3 worked example)", () => {
  it("the slide from BBB to CCC", () => {
    const boom = scoreMilli({ assets: 1_000_000, debt: 450_000, coverage: 2.0, missed8q: 0, reputation: 50, judgments: 0, fraudMarks: 0 });
    expect(boom).toBe(63_667);
    expect(ratingForScore(boom)).toBe("BBB");
    const bust = scoreMilli({ assets: 800_000, debt: 450_000, coverage: 1.2, missed8q: 1, reputation: 47, judgments: 0, fraudMarks: 0 });
    expect(bust).toBe(47_200);
    expect(ratingForScore(bust)).toBe("B");
    const worse = scoreMilli({ assets: 800_000, debt: 450_000, coverage: 1.2, missed8q: 2, reputation: 47, judgments: 1, fraudMarks: 0 });
    expect(worse).toBe(37_200);
    expect(ratingForScore(worse)).toBe("CCC");
  });

  it("grade boundaries", () => {
    expect(ratingForScore(90_000)).toBe("AAA");
    expect(ratingForScore(89_999)).toBe("AA");
    expect(ratingForScore(60_000)).toBe("BBB");
    expect(ratingForScore(25_000)).toBe("CCC");
    expect(ratingForScore(24_999)).toBe("D");
  });

  it("no interest due counts as full coverage; no assets with debt is the worst leverage", () => {
    expect(scoreMilli({ assets: 0, debt: 0, coverage: null, missed8q: 0, reputation: 0, judgments: 0, fraudMarks: 0 })).toBe(85_000);
    expect(scoreMilli({ assets: 0, debt: 1, coverage: null, missed8q: 0, reputation: 0, judgments: 0, fraudMarks: 0 })).toBe(45_000);
  });

  it("property: score is monotone in leverage, misses and judgments", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10_000_000 }),
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.integer({ min: 0, max: 6 }),
        fc.integer({ min: 0, max: 100 }),
        (assets, debt, missed, rep) => {
          const base = { assets, debt, coverage: 1.5, missed8q: missed, reputation: rep, judgments: 0, fraudMarks: 0 };
          const s = scoreMilli(base);
          expect(scoreMilli({ ...base, debt: debt + 1000 })).toBeLessThanOrEqual(s);
          expect(scoreMilli({ ...base, missed8q: missed + 1 })).toBeLessThanOrEqual(s);
          expect(scoreMilli({ ...base, judgments: 1 })).toBe(s - 5000);
        },
      ),
    );
  });

  it("negative outlook within 3 points of the next grade down", () => {
    expect(outlookFor("BBB", 62_999)).toBe("negative");
    expect(outlookFor("BBB", 63_000)).toBe("stable");
    expect(outlookFor("D", 0)).toBe("stable");
  });

  it("PD table and spreads cover expected loss", () => {
    for (const r of ["AAA", "AA", "A", "BBB", "BB", "B", "CCC"] as const) {
      const lossPerYear = (1 - (1 - RATING_PD_QTR_BP[r] / 10000) ** 4) * 0.5 * 10000;
      expect(RATING_SPREAD_BP[r]!).toBeGreaterThan(lossPerYear);
    }
  });
});

describe("ratings over time", () => {
  it("starts BBB (Old Money AA); upgrades need two consecutive quarter-ends", () => {
    let s = fresh({ backgrounds: [null, "oldMoney"] });
    expect(currentRating(s, "s0")).toBe("BBB");
    expect(currentRating(s, "s1")).toBe("AA");
    expect(computeCreditScore(s, "s0").rating).toBe("AAA"); // cash only, no debt
    s = toNextQuarter(bankOnly, s).state;
    expect(currentRating(s, "s0")).toBe("BBB");
    expect(s.modules.banking.credit.s0!.lastQuarterEndRating).toBe("AAA");
    const r = toNextQuarter(bankOnly, s);
    s = r.state;
    expect(currentRating(s, "s0")).toBe("AAA");
    expect(ofType(r.events, "banking/ratingChanged").some((e) => e.entity === "s0" && e.to === "AAA")).toBe(true);
  });

  it("downgrades are immediate on a missed payment; the on-demand score gates new lending", () => {
    let s = fresh();
    own(s, "s0", [39]);
    s = act(bankOnly, s, { type: "banking/mortgage", seat: "s0", square: 39 }).state;
    (s.modules as unknown as Record<string, unknown>).politics = { seats: { s0: { reputation: 0 } } };
    s.modules.banking.credit.s0!.missedMarks = [1, 1, 1, 1];
    setCash(s, "s0", 0);
    // the on-demand score already says B, and new lending is priced at the worse grade
    expect(computeCreditScore(s, "s0").rating).toBe("B");
    expect(currentRating(s, "s0")).toBe("BBB");
    expect(effectiveRating(s, "s0")).toBe("B");
    expect(termLoanQuote(s, "s0")!.rating).toBe("B");
    // a ≥10% fall in assets alone re-rates at once (the cash we just drained)
    const fall = actAs(bankOnly, s, { type: "banking/hireBodyguards", seat: "s1" });
    expect(ofType(fall.events, "banking/ratingChanged").find((e) => e.entity === "s0")?.reason).toBe("assets fell 10%");
    // the miss lands at quarter-end step 1 and re-rates at once (not waiting for step 9)
    s = playUntil(bankOnly, s, (x) => x.clock.round === x.clock.roundsPerQuarter && x.turn.active === "s1" && x.turn.phase === "desk").state;
    setCash(s, "s0", 0);
    s.modules.banking.credit.s0!.assetsAtScore = 0; // isolate the missed-payment trigger
    s.modules.banking.credit.s0!.rating = "BBB";
    const r = toNextQuarter(bankOnly, s);
    const changes = ofType(r.events, "banking/ratingChanged").filter((e) => e.entity === "s0");
    expect(changes[0]?.reason).toBe("missed payment");
    expect(["B", "CCC"]).toContain(changes[0]?.to);
  });

  it("gating: bond market open to BB, closed at B; spreads × cycle multiplier", () => {
    const s = fresh();
    s.modules.banking.credit.s0!.rating = "BB";
    expect(bondMarketOpen(s, "s0")).toBe(true);
    s.modules.banking.credit.s0!.rating = "B";
    expect(bondMarketOpen(s, "s0")).toBe(false);
    setMacro(s, 300, "bust");
    expect(ratingSpreadBp(s, "s0", "BBB")).toBe(400); // 250 × 1.6
    expect(termLoanQuote(s, "s0")!.rateBp).toBe(300 + 960); // B: 600 × 1.6
    s.modules.banking.credit.s0!.rating = "D";
    expect(termLoanQuote(s, "s0")).toBeNull();
  });

  it("Ex-Banker gets −0.5% on loans", () => {
    const s = fresh({ backgrounds: ["exBanker", null] });
    expect(ratingSpreadBp(s, "s0", "BBB")).toBe(200);
    expect(ratingSpreadBp(s, "s1", "BBB")).toBe(250);
  });
});

describe("covenants", () => {
  function borrower() {
    let s = fresh();
    own(s, "s0", BIG_ESTATE);
    s = act(bankOnly, s, { type: "banking/takeLoan", seat: "s0", cents: 100_000, quarters: 12 }).state;
    const id = Object.keys(s.positions).find((k) => s.positions[k]!.kind === "termLoan")!;
    expect((s.positions[id]!.terms as { rateBp: number }).rateBp).toBe(650);
    return { s, id };
  }

  it("at B, existing term loans are repriced to the new spread", () => {
    const { s: s0, id } = borrower();
    s0.modules.banking.credit.s0!.rating = "B";
    s0.modules.banking.credit.s0!.lastQuarterEndRating = "B";
    const r = toNextQuarter(bankOnly, s0);
    expect(currentRating(r.state, "s0")).toBe("B"); // an upgrade needs two quarter-ends
    const ev = ofType(r.events, "banking/loanRepriced").find((e) => e.position === id)!;
    expect(ev).toMatchObject({ fromBp: 650, toBp: 1000 });
    expect(ofType(r.events, "banking/loanCalled")).toEqual([]);
  });

  it("at CCC, MBP calls the loan: the whole balance falls due in 2 quarters", () => {
    const { s: s0, id } = borrower();
    s0.modules.banking.credit.s0!.rating = "CCC";
    s0.modules.banking.credit.s0!.lastQuarterEndRating = "CCC";
    let r = toNextQuarter(bankOnly, s0);
    let s = r.state;
    expect(ofType(r.events, "banking/loanCalled")[0]).toMatchObject({ position: id, dueQuarter: 3 });
    expect((s.positions[id]!.terms as { rateBp: number }).rateBp).toBe(400 + 900);
    s = toNextQuarter(bankOnly, s).state;
    expect(s.positions[id]!.status).toBe("open");
    r = toNextQuarter(bankOnly, s);
    s = r.state;
    expect(s.positions[id]!.status).toBe("closed");
    const last = ofType(r.events, "banking/paymentMade").filter((e) => e.position === id).at(-1)!;
    expect(last.principal).toBeGreaterThan(80_000);
  });
});
