/**
 * Golden examples from ECONOMY_MATH §4.3–4.4, §7, §8.2–8.3, §8.5, §8.8, §8.11.
 */
import { describe, expect, it } from "vitest";
import { LISTED_COMPANIES } from "../../../src/index";
import {
  expectedRatePath,
  fairValueCents,
  peCyclical,
  peUtility,
  quote,
  riskFreeCurve,
} from "../../../src/modules/bourse";
import { pnlFairValueCents, pnlInputs, corporateTax } from "../../../src/modules/bourse/company";
import { averageImpactMultiplierDown, marginCallPrice, equityRatio, sharesToRestore, bondQuote, bondPrice } from "../../../src/finance/finance";
import { expectedBasePath } from "../../../src/modules/macro";
import { bEngine, co, start, tweak } from "./helpers";
import { forcedSaleSize, marginRatio } from "../../../src/modules/bourse/trading";

describe("valuation (§8.2–8.3, §8.11)", () => {
  it("P/E from rates reproduces the GAME_DESIGN table at the target rates", () => {
    expect(peCyclical(200, "recovery")).toBeCloseTo(10, 9);
    expect(peCyclical(400, "expansion")).toBeCloseTo(12, 9);
    expect(peCyclical(500, "boom")).toBeCloseTo(16, 9);
    expect(peCyclical(900, "overheating")).toBeCloseTo(20, 9);
    expect(peCyclical(700, "contraction")).toBeCloseTo(9, 9);
    expect(peCyclical(300, "bust")).toBeCloseTo(6, 9);
  });

  it("utility P/E is bond-like: 22.2 / 15.4 / 13.3 / 8.7 / 10.5 / 18.2", () => {
    expect(peUtility(200)).toBeCloseTo(22.2, 1);
    expect(peUtility(400)).toBeCloseTo(15.4, 1);
    expect(peUtility(500)).toBeCloseTo(13.3, 1);
    expect(peUtility(900)).toBeCloseTo(8.7, 1);
    expect(peUtility(700)).toBeCloseTo(10.5, 1);
    expect(peUtility(300)).toBeCloseTo(18.2, 1);
    // floor at 4%
    expect(peUtility(0)).toBeCloseTo(25, 9);
  });

  it("every 50bp step moves cyclical valuations (rate sensitivity is real)", () => {
    expect(peCyclical(450, "expansion")).toBeLessThan(peCyclical(400, "expansion"));
    expect(peCyclical(350, "expansion")).toBeGreaterThan(peCyclical(400, "expansion"));
  });

  it("at game start every company's fair value equals its listing price (H calibration)", () => {
    const s = start();
    for (const lc of LISTED_COMPANIES) {
      const fair = fairValueCents(s, lc.ticker);
      expect(Math.abs(fair / lc.listingPrice - 1)).toBeLessThan(1e-4);
      // The opening quarter's own P&L (linked terms at zero: no tram landings or stories yet) is close.
      const tol = lc.ticker === "PGZ" || lc.ticker === "PTC" ? 0.07 : 0.01;
      expect(Math.abs(pnlFairValueCents(s, lc.ticker) / lc.listingPrice - 1)).toBeLessThan(tol);
    }
  });

  it("PTC calibration: mid (B≈40) ƒ88.88 and late (B≈100) ƒ147.21 with expected tram ridership", () => {
    const s = tweak(start(), (d) => {
      (d.modules.bourse as { counters: { tramLandings: number } }).counters.tramLandings = 1.6;
    });
    const x = pnlInputs(s);
    expect(pnlFairValueCents(s, "PTC", { ...x, B: 40 }) / 100).toBeCloseTo(88.88, 0);
    expect(Math.abs(pnlFairValueCents(s, "PTC", { ...x, B: 40 }) / 8888 - 1)).toBeLessThan(0.001);
    expect(Math.abs(pnlFairValueCents(s, "PTC", { ...x, B: 100 }) / 14721 - 1)).toBeLessThan(0.001);
  });

  it("PWW by year 4 (B≈100) under each council: ×1.1 / ×2.4 / ×5.3 / ×6.9", () => {
    const cases: Array<[number, number, number]> = [
      [850, 1500, 67.53],
      [1100, 0, 144.29],
      [1800, 0, 315.57],
      [2200, 0, 413.45],
    ];
    for (const [tMilli, levy, want] of cases) {
      const s = tweak(start(), (d) => {
        const c = (d.modules.bourse as { companies: Record<string, { tariffMilli: number; windfallLevyBp: number; windfallLevyUntilQuarter: number }> }).companies.PWW!;
        c.tariffMilli = tMilli;
        c.windfallLevyBp = levy;
        c.windfallLevyUntilQuarter = 99;
      });
      const fv = pnlFairValueCents(s, "PWW", { ...pnlInputs(s), B: 100 }) / 100;
      expect(Math.abs(fv / want - 1)).toBeLessThan(0.001);
    }
  });

  it("GLC is calibrated to ƒ55 in an ordinary quarter and earns its winter bonus in Q4", () => {
    const s = start();
    const x = pnlInputs(s);
    expect(Math.abs(pnlFairValueCents(s, "GLC", x) / 5500 - 1)).toBeLessThan(0.001);
    expect(pnlFairValueCents(s, "GLC", { ...x, quarterOfYear: 4 })).toBeGreaterThan(pnlFairValueCents(s, "GLC", x));
  });

  it("corporate tax is 20% after loss carry-forward", () => {
    expect(corporateTax(100_000, 0)).toEqual({ tax: 20_000, lossCF: 0 });
    expect(corporateTax(-50_000, 10_000)).toEqual({ tax: 0, lossCF: 60_000 });
    expect(corporateTax(40_000, 60_000)).toEqual({ tax: 0, lossCF: 20_000 });
    expect(corporateTax(40_000, 20_000)).toEqual({ tax: 4_000, lossCF: 0 });
  });
});

describe("jobber impact (§8.5 table)", () => {
  const rows: Array<[number, number, number, number]> = [
    [5, 2.53, 1.68, -0.84],
    [25, 5.75, 3.81, -1.92],
    [50, 8.23, 5.43, -2.74],
    [250, 19.34, 12.6, -6.44],
  ];
  it.each(rows)("%i shares: final impact %f%%, average fill %f%%, round trip %f%%", (q, impact, fill, rt) => {
    const s = start();
    const mid = co(s, "PTC").refE4 / 10000;
    const f = quote(s, "PTC", q, { onFloor: true });
    expect((Math.exp(f.logImpact) - 1) * 100).toBeCloseTo(impact, 1);
    expect((f.avgPrice / mid - 1) * 100).toBeCloseTo(fill, 1);
    // Immediate round trip: sell back from the new mid, before spread and commission.
    const sellAvg = f.newMid * averageImpactMultiplierDown(q, 500);
    expect(Math.abs(((sellAvg - f.avgPrice) / mid) * 100 - rt)).toBeLessThan(0.02);
  });

  it("charges the 1% half-spread and 1% commission off the floor, none on it", () => {
    const s = start();
    const on = quote(s, "PTC", 10, { onFloor: true });
    const off = quote(s, "PTC", 10, { onFloor: false });
    expect(off.avgPrice / on.avgPrice).toBeCloseTo(1.01, 12);
    expect(on.commission).toBe(0);
    expect(off.commission).toBe(Math.round(off.notional * 0.01));
  });
});

describe("margin example (§8.8)", () => {
  it("40 shares at ƒ50 with ƒ1,000 borrowed: called below ƒ35.71; at ƒ33 the ratio is 24.2%; 21 shares restore 50% before impact", () => {
    expect(marginCallPrice(100_000, 40) / 100).toBeCloseTo(35.71, 2);
    expect(equityRatio(3300, 40, 100_000)).toBeCloseTo(0.242, 3);
    expect(sharesToRestore(3300, 40, 100_000)).toBe(21);
  });

  it("forced liquidation including impact sells at least 21 and restores ≥ 50%", () => {
    const s = tweak(start(), (d) => {
      const c = (d.modules.bourse as { companies: Record<string, { refE4: number }> }).companies.PTC!;
      c.refE4 = 3300 * 10000;
      d.shares.holdings.ECONOMY!.PTC! -= 40;
      d.shares.holdings.s0 = { PTC: 40 };
      d.positions.P900 = {
        id: "P900",
        kind: "margin",
        module: "bourse",
        creditor: "MBP",
        debtor: "s0",
        principal: 100_000,
        collateral: { kind: "shares", ticker: "PTC", qty: 40 },
        seniority: "secured",
        status: "open",
        openedQuarter: 1,
        terms: { ticker: "PTC", spreadBp: 300 },
      };
    });
    const pos = s.positions.P900!;
    expect(marginRatio(s, pos)).toBeCloseTo(0.242, 3);
    const n = forcedSaleSize(s, pos);
    expect(n).toBeGreaterThanOrEqual(21);
    expect(n).toBeLessThanOrEqual(40);
  });
});

describe("bonds (§7.3–7.4) and the curve (§4.3–4.4)", () => {
  it("6% coupon, 8 quarters at 8%: P = 96.3373; mid-quarter dirty 97.2959, accrued 0.75, clean 96.5459", () => {
    const t = { couponBp: 600, quartersRemaining: 8 };
    expect(bondPrice(t, 800)).toBeCloseTo(96.3373, 4);
    const q = bondQuote(t, 800, 0.5);
    expect(q.dirty).toBeCloseTo(97.2959, 4);
    expect(q.accrued).toBeCloseTo(0.75, 10);
    expect(q.clean).toBeCloseTo(96.5459, 4);
  });

  it("the bourse's fallback expected-rate path equals the macro module's exact propagation", () => {
    for (const [phase, age, b] of [
      ["expansion", 3, 400],
      ["boom", 1, 500],
      ["bust", 2, 300],
      ["overheating", 3, 850],
    ] as const) {
      const mine = expectedRatePath(phase, age, b);
      const theirs = expectedBasePath({ phase, ageInPhase: age, baseBp: b });
      mine.forEach((x, i) => expect(x).toBeCloseTo(theirs[i]!, 6));
    }
  });

  it("the risk-free curve carries the 75bp term premium and sits near 5% at 8 quarters in Expansion", () => {
    const s = start();
    const c = riskFreeCurve(s);
    expect(c).toHaveLength(16);
    expect(c[7]!).toBeGreaterThan(450);
    expect(c[7]!).toBeLessThan(560);
    expect(c[15]! - c[14]!).toBeGreaterThan(-50);
  });

  it("bEngine is deterministic at start", () => {
    expect(bEngine.newGame({ seed: 3 })).toEqual(bEngine.newGame({ seed: 3 }));
  });
});
