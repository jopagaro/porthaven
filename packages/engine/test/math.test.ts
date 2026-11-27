import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  detExp, detLn, detPow, detPowInt, pow2int,
  roundHalfEven, interestCents, effectiveAnnual, proRata, formatFlorins,
  createRng, nextInt, nextNormal, nextU32, cloneRng,
} from "../src";

const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);

describe("deterministic transcendental functions", () => {
  it("detExp matches Math.exp to ~1 ulp across the game range", () => {
    fc.assert(fc.property(fc.double({ min: -50, max: 50, noNaN: true }), (x) => rel(detExp(x), Math.exp(x)) < 4e-15));
  });
  it("detLn matches Math.log to ~1 ulp", () => {
    fc.assert(fc.property(fc.double({ min: 1e-12, max: 1e12, noNaN: true }), (x) => {
      const l = Math.log(x);
      return Math.abs(detLn(x) - l) <= 4e-16 * Math.max(1, Math.abs(l)) * 8;
    }));
  });
  it("exp and ln are inverses", () => {
    fc.assert(fc.property(fc.double({ min: -30, max: 30, noNaN: true }), (x) => Math.abs(detLn(detExp(x)) - x) < 1e-13));
  });
  it("edge cases", () => {
    expect(detExp(0)).toBe(1);
    expect(detLn(1)).toBe(0);
    expect(detLn(0)).toBe(-Infinity);
    expect(Number.isNaN(detLn(-1))).toBe(true);
    expect(pow2int(10)).toBe(1024);
    expect(pow2int(-3)).toBe(0.125);
    expect(detPowInt(1.02, 4)).toBeCloseTo(1.08243216, 12);
    expect(detPowInt(2, -2)).toBe(0.25);
    expect(detPow(1.02, 0.5)).toBeCloseTo(Math.sqrt(1.02), 14);
  });
});

describe("money", () => {
  it("rounds half to even", () => {
    expect(roundHalfEven(0.5)).toBe(0);
    expect(roundHalfEven(1.5)).toBe(2);
    expect(roundHalfEven(2.5)).toBe(2);
    expect(roundHalfEven(-0.5)).toBe(0);
    expect(roundHalfEven(-1.5)).toBe(-2);
    expect(roundHalfEven(195312.5)).toBe(195312); // ƒ1,953.125 → ƒ1,953.12 (ECONOMY_MATH §5.5)
    expect(roundHalfEven(2.4999)).toBe(2);
    expect(roundHalfEven(2.5001)).toBe(3);
  });
  it("interest: ƒ1,000 at 8% for a quarter is ƒ20.00", () => {
    expect(interestCents(100000, 800)).toBe(2000);
    expect(interestCents(100000, 800, 0.5)).toBe(1000);
  });
  it("effective annual rates", () => {
    expect(effectiveAnnual(800)).toBeCloseTo(0.08243216, 10);
    expect(effectiveAnnual(10000 * 4 * 0.25 * 100 / 100)).toBeCloseTo(1.44140625, 10); // 25%/qtr
  });
  it("pro rata split is exact and never exceeds claims", () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 10_000_000 }),
      fc.array(fc.integer({ min: 0, max: 5_000_000 }), { minLength: 1, maxLength: 8 }),
      (amount, claims) => {
        const out = proRata(amount, claims);
        const total = claims.reduce((a, b) => a + b, 0);
        const paid = out.reduce((a, b) => a + b, 0);
        return paid === Math.min(amount, total) && out.every((o, i) => o >= 0 && o <= claims[i]!);
      },
    ));
  });
});

describe("proRata (largest remainder, ECONOMY_MATH §12.1)", () => {
  /** Exact quota pay × c / Σ as a rational, compared without floats: floor and ceil. */
  const quota = (pay: number, c: number, total: number) => {
    const num = BigInt(pay) * BigInt(c);
    const T = BigInt(total);
    const lo = Number(num / T);
    return { lo, hi: num % T === BigInt(0) ? lo : lo + 1, rem: num % T };
  };
  const claimsArb = fc.array(fc.integer({ min: 0, max: 5_000_000 }), { minLength: 1, maxLength: 12 });

  it("the reported bug: ƒ0.03 over five equal claims gives 1,1,1,0,0 (never negative)", () => {
    expect(proRata(3, [5, 5, 5, 5, 5])).toEqual([1, 1, 1, 0, 0]);
    expect(proRata(1, [1, 1, 1])).toEqual([1, 0, 0]);
    expect(proRata(2, [1, 1, 1])).toEqual([1, 1, 0]);
  });

  it("worked examples: exact splits, ties to the larger claim, residual to the largest remainder", () => {
    expect(proRata(100, [50, 50])).toEqual([50, 50]);
    expect(proRata(10, [1, 2, 3])).toEqual([1, 2, 3]); // pay is capped at Σclaims
    expect(proRata(5, [1, 2, 3])).toEqual([1, 2, 2]); // quotas 0.83, 1.67, 2.5 → remainders .83 > .67 > .5
    expect(proRata(7, [3, 3, 4])).toEqual([2, 2, 3]); // quotas 2.1, 2.1, 2.8
    expect(proRata(1, [2, 3])).toEqual([0, 1]); // remainders .4 < .6
    expect(proRata(1, [3, 3])).toEqual([1, 0]); // a perfect tie: the earlier claim
    expect(proRata(0, [5, 5])).toEqual([0, 0]);
    expect(proRata(-5, [5, 5])).toEqual([0, 0]);
    expect(proRata(9, [0, 0])).toEqual([0, 0]);
    expect(proRata(9, [-4, 3])).toEqual([0, 3]); // a non-positive claim gets nothing
    expect(proRata(9, [])).toEqual([]);
  });

  it("is exact for amounts whose products exceed 2^53", () => {
    const big = 4_000_000_000_000; // ƒ40bn in cents
    const out = proRata(big - 1, [big, big, 7]);
    expect(out.reduce((a, b) => a + b, 0)).toBe(big - 1);
    expect(out.every((o) => Number.isSafeInteger(o) && o >= 0)).toBe(true);
  });

  it("property: non-negative, never over the claim, sums exactly to min(amount, Σclaims)", () => {
    fc.assert(fc.property(fc.integer({ min: -1_000, max: 20_000_000 }), claimsArb, (amount, claims) => {
      const out = proRata(amount, claims);
      const total = claims.reduce((a, b) => a + b, 0);
      expect(out).toHaveLength(claims.length);
      expect(out.reduce((a, b) => a + b, 0)).toBe(amount <= 0 || total === 0 ? 0 : Math.min(amount, total));
      out.forEach((o, i) => {
        expect(Number.isSafeInteger(o)).toBe(true);
        expect(o).toBeGreaterThanOrEqual(0);
        expect(o).toBeLessThanOrEqual(claims[i]!);
      });
    }), { numRuns: 500 });
  });

  it("property: as fair as possible: every share is its exact quota rounded down or up", () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 20_000_000 }), claimsArb, (amount, claims) => {
      const total = claims.reduce((a, b) => a + b, 0);
      fc.pre(total > 0);
      const pay = Math.min(amount, total);
      const out = proRata(amount, claims);
      out.forEach((o, i) => {
        const q = quota(pay, claims[i]!, total);
        expect(o === q.lo || o === q.hi).toBe(true);
      });
    }), { numRuns: 500 });
  });

  it("property: the leftover cents go to the largest remainders (Hamilton)", () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 20_000_000 }), claimsArb, (amount, claims) => {
      const total = claims.reduce((a, b) => a + b, 0);
      fc.pre(total > 0);
      const pay = Math.min(amount, total);
      const out = proRata(amount, claims);
      const q = claims.map((c) => quota(pay, c, total));
      // No claim that was rounded down has a strictly larger remainder than one rounded up.
      for (let i = 0; i < claims.length; i++)
        for (let j = 0; j < claims.length; j++)
          if (out[i] === q[i]!.lo + 1 && out[j] === q[j]!.lo && q[j]!.rem > BigInt(0)) expect(q[j]!.rem <= q[i]!.rem).toBe(true);
    }), { numRuns: 300 });
  });

  it("property: order-equivariant up to ties, and equal claims differ by at most one cent", () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 1_000_000 }), fc.integer({ min: 1, max: 10_000 }), fc.integer({ min: 1, max: 12 }), (amount, c, n) => {
      const out = proRata(amount, Array.from({ length: n }, () => c));
      expect(Math.max(...out) - Math.min(...out)).toBeLessThanOrEqual(1);
      // Ties go to the earlier claim: the shares are non-increasing.
      for (let i = 1; i < n; i++) expect(out[i]!).toBeLessThanOrEqual(out[i - 1]!);
    }), { numRuns: 300 });
  });

  it("property: a larger claim never receives less than a smaller one", () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 20_000_000 }), claimsArb, (amount, claims) => {
      const out = proRata(amount, claims);
      for (let i = 0; i < claims.length; i++)
        for (let j = 0; j < claims.length; j++) if (claims[i]! > claims[j]!) expect(out[i]!).toBeGreaterThanOrEqual(out[j]!);
    }), { numRuns: 300 });
  });
  it("formats florins", () => {
    expect(formatFlorins(123456)).toBe("ƒ1,234.56");
    expect(formatFlorins(200000)).toBe("ƒ2,000");
    expect(formatFlorins(-5000, true)).toBe("−ƒ50.00");
  });
});

describe("rng", () => {
  it("is reproducible per seed and stream", () => {
    const a = createRng(42, "dice"), b = createRng(42, "dice");
    for (let i = 0; i < 100; i++) expect(nextU32(a)).toBe(nextU32(b));
  });
  it("streams are independent", () => {
    const d = createRng(42, "dice"), m = createRng(42, "market");
    expect(nextU32(d)).not.toBe(nextU32(m));
  });
  it("golden first dice rolls for seed 1931 (guards determinism across engines)", () => {
    const r = createRng(1931, "dice");
    const rolls = Array.from({ length: 10 }, () => nextInt(r, 1, 6));
    expect(rolls).toMatchSnapshot();
  });
  it("dice are fair (chi-square, 60k rolls)", () => {
    const r = createRng(7, "dice");
    const counts = [0, 0, 0, 0, 0, 0];
    const n = 60000;
    for (let i = 0; i < n; i++) counts[nextInt(r, 1, 6) - 1]!++;
    const chi = counts.reduce((s, c) => s + ((c - n / 6) ** 2) / (n / 6), 0);
    expect(chi).toBeLessThan(20.5); // p ≈ 0.001 for 5 dof
  });
  it("normals have mean 0 and variance 1", () => {
    const r = createRng(99, "market");
    let s = 0, s2 = 0;
    const n = 100000;
    for (let i = 0; i < n; i++) { const z = nextNormal(r); s += z; s2 += z * z; }
    expect(Math.abs(s / n)).toBeLessThan(0.015);
    expect(Math.abs(s2 / n - 1)).toBeLessThan(0.02);
  });
  it("state clones are independent", () => {
    const a = createRng(1, "x"); const b = cloneRng(a);
    nextU32(a);
    expect(nextU32(b)).not.toBe(nextU32(a));
  });
});
