import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  START_POINT,
  advanceProbabilityBp,
  conditionOnBase,
  cycleTransition,
  phaseProbabilities,
  pointDistribution,
  propagate,
  publicBelief,
  shiftDistribution,
  snapBase,
  stateIndex,
  type CyclePoint,
  type PublicObservation,
} from "../../../src/modules/macro";
import { createRng, nextInt } from "../../../src/math/rng";

/** Simulate the true cycle with random draws and produce the public record. */
function simulate(seed: number, quarters: number, shifts: number[]): { truth: CyclePoint; log: PublicObservation[] } {
  const rng = createRng(seed, "test");
  let s: CyclePoint = { ...START_POINT };
  const log: PublicObservation[] = [];
  for (let q = 0; q < quarters; q++) {
    const shift = shifts[q] ?? 0;
    if (shift !== 0) {
      const to = snapBase(s.baseBp + shift);
      if (to !== s.baseBp) log.push({ kind: "shift", deltaBp: to - s.baseBp });
      s = { ...s, baseBp: to };
    }
    const t = cycleTransition(s, nextInt(rng, 0, 9999) < advanceProbabilityBp());
    log.push({ kind: "tick", ruleBaseBp: t.baseBp, surpriseBp: 0 });
    s = { phase: t.phase, ageInPhase: t.ageInPhase, baseBp: t.baseBp };
  }
  return { truth: s, log };
}

describe("market belief from the public record", () => {
  it("empty record: the published opening state", () => {
    expect(publicBelief(START_POINT, [])).toEqual(pointDistribution(START_POINT));
  });

  it("property: belief is a distribution concentrated on the observed base, with the truth in its support", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 0xffffffff }),
        fc.integer({ min: 0, max: 24 }),
        fc.array(fc.constantFrom(0, 0, 0, 100, -100), { maxLength: 24 }),
        (seed, quarters, shifts) => {
          const { truth, log } = simulate(seed, quarters, shifts);
          const d = publicBelief(START_POINT, log, truth);
          let total = 0;
          d.forEach((x, i) => {
            expect(x).toBeGreaterThanOrEqual(0);
            total += x;
            if (x > 0) expect((i % 81) * 25).toBe(truth.baseBp);
          });
          expect(Math.abs(total - 1)).toBeLessThan(1e-12);
          expect(d[stateIndex(truth.phase, truth.ageInPhase, truth.baseBp)]!).toBeGreaterThan(0);
        },
      ),
      { numRuns: 80 },
    );
  });

  it("an unambiguous rate move reveals the phase change", () => {
    // Expansion at 4%: Q1 hold (age 1, must hold), Q2 the rate rises to 4.5% → Boom
    const d = publicBelief(START_POINT, [
      { kind: "tick", ruleBaseBp: 400, surpriseBp: 0 },
      { kind: "tick", ruleBaseBp: 450, surpriseBp: 0 },
    ]);
    expect(phaseProbabilities(d).boom).toBeCloseTo(1, 12);
  });

  it("an ambiguous move leaves the market uncertain (the reader's edge)", () => {
    // Memo cut the rate to 3.50% in Expansion (age ≥ 2). Next quarter both "stay in
    // Expansion" and "advance to Boom" raise the rate by 50bp to 4.00%.
    const log: PublicObservation[] = [
      { kind: "tick", ruleBaseBp: 400, surpriseBp: 0 },
      { kind: "shift", deltaBp: -100 }, // 300
      { kind: "tick", ruleBaseBp: 350, surpriseBp: 0 }, // Exp: 300→350, Boom: 300→350 too
    ];
    const pp = phaseProbabilities(publicBelief(START_POINT, log));
    expect(pp.expansion).toBeCloseTo(0.65, 12);
    expect(pp.boom).toBeCloseTo(0.35, 12);
  });

  it("surprises and shifts move the belief's base without changing phase odds", () => {
    const d0 = propagate(pointDistribution({ phase: "boom", ageInPhase: 3, baseBp: 500 }));
    const c = conditionOnBase(d0, 500)!;
    const s = shiftDistribution(c, 100);
    expect(phaseProbabilities(s)).toEqual(phaseProbabilities(c));
    s.forEach((x, i) => { if (x > 0) expect((i % 81) * 25).toBe(600); });
    expect(conditionOnBase(d0, 1500)).toBeNull();
    // clamping at the bounds
    const top = shiftDistribution(pointDistribution({ phase: "bust", ageInPhase: 1, baseBp: 1950 }), 200);
    expect(top[stateIndex("bust", 1, 2000)]).toBe(1);
  });

  it("falls back to the truth if the record were impossible", () => {
    const truth: CyclePoint = { phase: "bust", ageInPhase: 2, baseBp: 300 };
    const d = publicBelief(START_POINT, [{ kind: "tick", ruleBaseBp: 1500, surpriseBp: 0 }], truth);
    expect(d).toEqual(pointDistribution(truth));
  });
});
