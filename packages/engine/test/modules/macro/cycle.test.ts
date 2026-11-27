import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  PHASES,
  PHASE_PARAMS,
  STATE_COUNT,
  advanceProbabilityBp,
  baseRateStep,
  canAdvance,
  clampBase,
  cycleSpreadBp,
  cycleTransition,
  discountFactor,
  discountFactors,
  expectedBase,
  expectedBasePath,
  issuerYieldBp,
  phaseProbabilities,
  pointDistribution,
  propagate,
  riskFreeCurve,
  riskFreeCurveFromPath,
  round25,
  snapBase,
  stateAt,
  stateIndex,
  termLoanRateBp,
  termPremiumBp,
  type CyclePoint,
  type MacroPhase,
  RATINGS,
} from "../../../src/modules/macro";

const arbPhase = fc.constantFrom(...PHASES);
const arbBase = fc.integer({ min: 0, max: 80 }).map((i) => i * 25);
const arbPoint: fc.Arbitrary<CyclePoint> = fc.record({ phase: arbPhase, ageInPhase: fc.integer({ min: 1, max: 6 }), baseBp: arbBase });

/** Independent reference: enumerate every branch of the tree. */
function bruteForcePath(p: CyclePoint, horizon: number, pAdv: number): number[] {
  const sums = new Array<number>(horizon).fill(0);
  const go = (s: CyclePoint, prob: number, depth: number) => {
    if (depth === horizon || prob === 0) return;
    if (canAdvance(s.ageInPhase)) {
      const a = cycleTransition(s, true);
      const b = cycleTransition(s, false);
      sums[depth]! += prob * pAdv * a.baseBp + prob * (1 - pAdv) * b.baseBp;
      go(a, prob * pAdv, depth + 1);
      go(b, prob * (1 - pAdv), depth + 1);
    } else {
      const b = cycleTransition(s, false);
      sums[depth]! += prob * b.baseBp;
      go(b, prob, depth + 1);
    }
  };
  go(p, 1, 0);
  return sums;
}

describe("base-rate rule (ECONOMY_MATH §4.2)", () => {
  it("moves at most 50bp toward the target", () => {
    expect(baseRateStep(400, 500)).toBe(450);
    expect(baseRateStep(450, 500)).toBe(500);
    expect(baseRateStep(500, 500)).toBe(500);
    expect(baseRateStep(400, 900)).toBe(450);
    expect(baseRateStep(900, 300)).toBe(850);
    expect(baseRateStep(325, 300)).toBe(300);
    expect(baseRateStep(275, 300)).toBe(300);
  });

  it("snaps to the 25bp grid (ties to even) and clamps to 0..2000", () => {
    expect(round25(412)).toBe(400);
    expect(round25(413)).toBe(425);
    expect(round25(12.5)).toBe(0);
    expect(round25(37.5)).toBe(50);
    expect(snapBase(2100)).toBe(2000);
    expect(snapBase(-100)).toBe(0);
    expect(clampBase(1999)).toBe(1999);
    expect(baseRateStep(2000, 2500)).toBe(2000);
    expect(baseRateStep(0, -100)).toBe(0);
  });

  it("property: result is on the grid, in bounds, within 50bp, and never overshoots", () => {
    fc.assert(
      fc.property(arbBase, arbPhase, (b, ph) => {
        const t = PHASE_PARAMS[ph].targetBp;
        const n = baseRateStep(b, t);
        expect(n % 25).toBe(0);
        expect(n).toBeGreaterThanOrEqual(0);
        expect(n).toBeLessThanOrEqual(2000);
        expect(Math.abs(n - b)).toBeLessThanOrEqual(50);
        expect(Math.abs(t - n)).toBeLessThanOrEqual(Math.abs(t - b));
      }),
    );
  });
});

describe("Markov cycle (§4.1)", () => {
  it("a phase cannot advance in its first quarter", () => {
    expect(canAdvance(1)).toBe(false);
    expect(canAdvance(2)).toBe(true);
    const t = cycleTransition({ phase: "expansion", ageInPhase: 1, baseBp: 400 }, true);
    expect(t).toEqual({ phase: "expansion", ageInPhase: 2, baseBp: 400, advanced: false });
  });

  it("advancing resets the age and steps toward the NEW phase's target", () => {
    expect(cycleTransition({ phase: "expansion", ageInPhase: 2, baseBp: 400 }, true)).toEqual({ phase: "boom", ageInPhase: 1, baseBp: 450, advanced: true });
    expect(cycleTransition({ phase: "bust", ageInPhase: 5, baseBp: 300 }, true)).toEqual({ phase: "recovery", ageInPhase: 1, baseBp: 250, advanced: true });
    expect(cycleTransition({ phase: "boom", ageInPhase: 3, baseBp: 500 }, false)).toEqual({ phase: "boom", ageInPhase: 4, baseBp: 500, advanced: false });
  });

  it("advance probability: 35%, ±15% from the Memo, clamped to [0, 100%]", () => {
    expect(advanceProbabilityBp()).toBe(3500);
    expect(advanceProbabilityBp(1500)).toBe(5000);
    expect(advanceProbabilityBp(-1500)).toBe(2000);
    expect(advanceProbabilityBp(-9999)).toBe(0);
    expect(advanceProbabilityBp(9999)).toBe(10000);
  });

  it("state indexing round-trips over all 1,458 states", () => {
    expect(STATE_COUNT).toBe(1458);
    for (let i = 0; i < STATE_COUNT; i++) {
      const s = stateAt(i);
      expect(stateIndex(s.phase, s.ageInPhase, s.baseBp)).toBe(i);
    }
    expect(stateIndex("boom", 7, 500)).toBe(stateIndex("boom", 3, 500)); // 3+ bucket
  });
});

describe("exact expected path (§4.3)", () => {
  it("golden: first two quarters from Expansion, age 3+, 4.00%", () => {
    const p = expectedBasePath({ phase: "expansion", ageInPhase: 3, baseBp: 400 }, 2);
    expect(p[0]).toBeCloseTo(0.65 * 400 + 0.35 * 450, 12); // 417.5
    expect(p[1]).toBeCloseTo(0.65 * (0.65 * 400 + 0.35 * 450) + 0.35 * 500, 12); // 446.375
  });

  it("matches brute-force tree enumeration (fast-check)", () => {
    fc.assert(
      fc.property(arbPoint, fc.integer({ min: 1, max: 10 }), fc.double({ min: 0, max: 1, noNaN: true }), (pt, h, pAdv) => {
        const exact = expectedBasePath(pt, h, pAdv);
        const brute = bruteForcePath(pt, h, pAdv);
        for (let k = 0; k < h; k++) expect(Math.abs(exact[k]! - brute[k]!)).toBeLessThan(1e-9);
      }),
      { numRuns: 60 },
    );
  });

  it("propagation conserves probability and keeps it non-negative", () => {
    fc.assert(
      fc.property(arbPoint, fc.integer({ min: 1, max: 16 }), (pt, h) => {
        let d = pointDistribution(pt);
        for (let k = 0; k < h; k++) d = propagate(d);
        let s = 0;
        for (const x of d) {
          expect(x).toBeGreaterThanOrEqual(0);
          s += x;
        }
        expect(Math.abs(s - 1)).toBeLessThan(1e-12);
        const pp = phaseProbabilities(d);
        expect(Math.abs(Object.values(pp).reduce((a, b) => a + b, 0) - 1)).toBeLessThan(1e-12);
        const e = expectedBase(d);
        expect(e).toBeGreaterThanOrEqual(0);
        expect(e).toBeLessThanOrEqual(2000);
      }),
      { numRuns: 60 },
    );
  });

  it("with p = 0 the path is the deterministic rule path; E[b] moves ≤ 50bp per quarter", () => {
    fc.assert(
      fc.property(arbPoint, (pt) => {
        const path = expectedBasePath(pt, 16, 0);
        let b = pt.baseBp;
        for (const e of path) {
          b = baseRateStep(b, PHASE_PARAMS[pt.phase].targetBp);
          expect(e).toBe(b);
        }
        const p35 = expectedBasePath(pt, 16);
        let prev = pt.baseBp;
        for (const e of p35) {
          expect(Math.abs(e - prev)).toBeLessThanOrEqual(50 + 1e-9);
          prev = e;
        }
      }),
      { numRuns: 60 },
    );
  });

  it("is deterministic (bit-identical on repeat)", () => {
    const a = expectedBasePath({ phase: "contraction", ageInPhase: 2, baseBp: 875 });
    const b = expectedBasePath({ phase: "contraction", ageInPhase: 2, baseBp: 875 });
    expect(a).toEqual(b);
  });

  it("accepts a distribution as well as a point", () => {
    const pt: CyclePoint = { phase: "boom", ageInPhase: 2, baseBp: 500 };
    expect(expectedBasePath(pointDistribution(pt))).toEqual(expectedBasePath(pt));
    // a 50/50 mixture gives the average path
    const a: CyclePoint = { phase: "recovery", ageInPhase: 3, baseBp: 200 };
    const mix = pointDistribution(pt).map((x, i) => 0.5 * x + 0.5 * pointDistribution(a)[i]!);
    const pm = expectedBasePath(mix);
    const p1 = expectedBasePath(pt);
    const p2 = expectedBasePath(a);
    pm.forEach((x, i) => expect(x).toBeCloseTo(0.5 * p1[i]! + 0.5 * p2[i]!, 9));
  });
});

describe("risk-free curve (§4.4)", () => {
  it("term premium: 75bp × min(n,16)/16", () => {
    expect(termPremiumBp(1)).toBe(4.6875);
    expect(termPremiumBp(8)).toBe(37.5);
    expect(termPremiumBp(16)).toBe(75);
    expect(termPremiumBp(40)).toBe(75);
    expect(() => termPremiumBp(0)).toThrow();
  });

  it("golden: Expansion, 4.00%, aged 3+ — the exact 8-quarter yield", () => {
    const pt: CyclePoint = { phase: "expansion", ageInPhase: 3, baseBp: 400 };
    const path = expectedBasePath(pt, 8);
    const avg8 = path.reduce((a, b) => a + b, 0) / 8;
    const y = riskFreeCurve(pt);
    expect(y).toHaveLength(16);
    expect(y[7]).toBeCloseTo(avg8 + 37.5, 9);
    // The doc's "≈ 5.0%" counts only the drift to the Boom's 5%; the exact chain
    // also prices Overheating's 9% target behind it: 5.5426%.
    expect(y[7]).toBeCloseTo(554.2554923435, 6);
    expect(y[0]).toBeCloseTo(417.5 + 4.6875, 12);
    // upward-sloping out to 16 quarters here
    for (let n = 1; n < 16; n++) expect(y[n]!).toBeGreaterThan(y[n - 1]!);
  });

  it("flat path: y_rf(n) = b + TP(n)", () => {
    const curve = riskFreeCurveFromPath(new Array(16).fill(400));
    curve.forEach((y, i) => expect(y).toBeCloseTo(400 + termPremiumBp(i + 1), 12));
  });

  it("discount factors: DF(n) = (1 + y/4)^-n", () => {
    expect(discountFactor(800, 8)).toBeCloseTo(1 / 1.02 ** 8, 14);
    expect(discountFactor(0, 5)).toBe(1);
    const dfs = discountFactors([400, 500]);
    expect(dfs[0]).toBeCloseTo(1 / 1.01, 14);
    expect(dfs[1]).toBeCloseTo(1 / 1.0125 ** 2, 14);
    expect(() => discountFactor(400, 0)).toThrow();
  });

  it("property: every curve point lies within [min path, max path] + TP and DF ∈ (0, 1]", () => {
    fc.assert(
      fc.property(arbPoint, (pt) => {
        const path = expectedBasePath(pt);
        const curve = riskFreeCurveFromPath(path);
        const lo = Math.min(...path);
        const hi = Math.max(...path);
        curve.forEach((y, i) => {
          const tp = termPremiumBp(i + 1);
          expect(y).toBeGreaterThanOrEqual(lo + tp - 1e-9);
          expect(y).toBeLessThanOrEqual(hi + tp + 1e-9);
          const df = discountFactor(y, i + 1);
          expect(df).toBeGreaterThan(0);
          expect(df).toBeLessThanOrEqual(1);
        });
      }),
      { numRuns: 40 },
    );
  });
});

describe("issuer yields (§6.2, §7.2)", () => {
  it("spread × cycleMult is an integer for every rating and phase", () => {
    for (const r of RATINGS)
      for (const p of PHASES) {
        const s = cycleSpreadBp(r, p);
        if (r === "D") expect(s).toBeNull();
        else expect(Number.isSafeInteger(s)).toBe(true);
      }
    expect(cycleSpreadBp("BBB", "expansion")).toBe(250);
    expect(cycleSpreadBp("BBB", "bust")).toBe(400); // credit crunch ×1.6
    expect(cycleSpreadBp("AAA", "boom")).toBe(45);
    expect(cycleSpreadBp("CCC", "contraction")).toBe(1170);
  });

  it("y(n) = y_rf(n) + spread × cycleMult + liquidity premium", () => {
    expect(issuerYieldBp(500, "city", null, "bust")).toBe(500);
    expect(issuerYieldBp(500, "city", "CCC", "bust")).toBe(500); // rating ignored for the city
    expect(issuerYieldBp(500, "corporate", "BBB", "expansion")).toBe(500 + 250 + 25);
    expect(issuerYieldBp(500, "player", "BB", "bust")).toBe(500 + 640 + 50);
    expect(issuerYieldBp(500, "player", "D", "boom")).toBeNull();
    expect(() => issuerYieldBp(500, "corporate", null, "boom")).toThrow();
  });

  it("issuer yields order by rating and issuer kind", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2075 }), arbPhase, (y, ph: MacroPhase) => {
        const ys = RATINGS.slice(0, 7).map((r) => issuerYieldBp(y, "corporate", r, ph)!);
        for (let i = 1; i < ys.length; i++) expect(ys[i]!).toBeGreaterThan(ys[i - 1]!);
        expect(issuerYieldBp(y, "player", "A", ph)!).toBeGreaterThan(issuerYieldBp(y, "corporate", "A", ph)!);
        expect(issuerYieldBp(y, "corporate", "AAA", ph)!).toBeGreaterThan(issuerYieldBp(y, "city", null, ph)!);
      }),
    );
  });

  it("term-loan rate: b + spread × cycleMult (§5.1)", () => {
    expect(termLoanRateBp(400, "BBB", "expansion")).toBe(650);
    expect(termLoanRateBp(300, "B", "bust")).toBe(300 + 960);
    expect(termLoanRateBp(300, "D", "bust")).toBeNull();
  });
});
