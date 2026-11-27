import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  amortizationSchedule, annuityPaymentExact, harbourmasterBalance, payoffAmount,
  bondPrice, bondYield, bondQuote, bondDuration, couponCents, issueCouponBp,
  averageImpactMultiplier, averageImpactMultiplierDown, logImpact, fillOrder,
  marginCallPrice, equityRatio, sharesToRestore, blackScholes,
} from "../src";

describe("loans — golden examples (ECONOMY_MATH §5.2, §5.5)", () => {
  it("ƒ1,000 at 8% over 4 quarters", () => {
    expect(annuityPaymentExact(100000, 800, 4)).toBeCloseTo(26262.37526712875, 6);
    expect(amortizationSchedule(100000, 800, 4)).toEqual([
      { period: 1, interest: 2000, payment: 26262, principal: 24262, balance: 75738 },
      { period: 2, interest: 1515, payment: 26262, principal: 24747, balance: 50991 },
      { period: 3, interest: 1020, payment: 26262, principal: 25242, balance: 25749 },
      { period: 4, interest: 515, payment: 26264, principal: 25749, balance: 0 },
    ]);
  });
  it("schedules always repay exactly (property)", () => {
    fc.assert(fc.property(
      fc.integer({ min: 100, max: 50_000_000 }),
      fc.integer({ min: 0, max: 3000 }),
      fc.integer({ min: 1, max: 40 }),
      (L, bp, n) => {
        const rows = amortizationSchedule(L, bp, n);
        const sumPrin = rows.reduce((s, r) => s + r.principal, 0);
        const last = rows[rows.length - 1]!;
        const level = rows.slice(0, -1).every((r) => r.payment === rows[0]!.payment);
        return sumPrin === L && last.balance === 0 && level && rows.every((r) => Number.isSafeInteger(r.interest));
      },
    ));
  });
  it("zero-rate loans split evenly", () => {
    const rows = amortizationSchedule(100000, 0, 3);
    expect(rows.map((r) => r.payment)).toEqual([33333, 33333, 33334]);
  });
  it("mid-quarter payoff accrues pro rata", () => {
    expect(payoffAmount(100000, 800, 0.25)).toBe(100500);
  });
  it("Harbourmaster compounding", () => {
    expect([0, 1, 2, 3, 4].map((q) => harbourmasterBalance(100000, q))).toEqual([100000, 125000, 156250, 195312, 244140]);
  });
});

describe("bonds — golden examples (ECONOMY_MATH §7)", () => {
  const b = { couponBp: 600, quartersRemaining: 8 };
  it("coupon per unit", () => expect(couponCents(b)).toBe(150));
  it("price at 8% yield", () => expect(bondPrice(b, 800)).toBeCloseTo(96.33725927975277, 10));
  it("par when coupon = yield", () => expect(bondPrice({ couponBp: 800, quartersRemaining: 8 }, 800)).toBeCloseTo(100, 10));
  it("duration", () => {
    const d = bondDuration(b, 800);
    expect(d.macaulay).toBeCloseTo(7.588937135037435, 9);
    expect(d.modified).toBeCloseTo(7.440134446115132, 9);
  });
  it("YTM recovers the yield", () => expect(bondYield(b, 96.33725927975277)).toBeCloseTo(800, 6));
  it("YTM round-trips (property)", () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 2000 }), fc.integer({ min: 1, max: 16 }), fc.integer({ min: -100, max: 5000 }),
      (cpn, n, y) => Math.abs(bondYield({ couponBp: cpn, quartersRemaining: n }, bondPrice({ couponBp: cpn, quartersRemaining: n }, y)) - y) < 1e-5,
    ));
  });
  it("dirty/accrued/clean halfway through a quarter", () => {
    const q = bondQuote(b, 800, 0.5);
    expect(q.dirty).toBeCloseTo(97.2958625844131, 9);
    expect(q.accrued).toBeCloseTo(0.75, 12);
    expect(q.clean).toBeCloseTo(96.5458625844131, 9);
  });
  it("issue coupons round up to 25bp", () => {
    expect(issueCouponBp(612.3)).toBe(625);
    expect(issueCouponBp(625)).toBe(625);
    expect(issueCouponBp(600.0000001)).toBe(625); // any excess rounds up
    expect(issueCouponBp(600 + 1e-12)).toBe(600); // float noise does not
  });
});

describe("equity trading — impact and no-arbitrage (ECONOMY_MATH §8.5)", () => {
  const N = 500;
  it("impact table", () => {
    expect(Math.exp(logImpact(5, N)) - 1).toBeCloseTo(0.0253, 4);
    expect(Math.exp(logImpact(50, N)) - 1).toBeCloseTo(0.0823, 4);
    expect(Math.exp(logImpact(250, N)) - 1).toBeCloseTo(0.1934, 4);
    expect(averageImpactMultiplier(50, N)).toBeCloseTo(1.0543006180348513, 12);
  });
  it("closed form matches numeric integration", () => {
    for (const q of [1, 5, 50, 250, 500]) {
      const a = 0.25 / Math.sqrt(N);
      const steps = 20000;
      let up = 0, down = 0;
      for (let k = 0; k < steps; k++) {
        const x = ((k + 0.5) / steps) * q;
        up += Math.exp(a * Math.sqrt(x));
        down += Math.exp(-a * Math.sqrt(x));
      }
      expect(averageImpactMultiplier(q, N)).toBeCloseTo(up / steps, 7) // midpoint rule is ~5e-9 accurate here (√x kink at 0);
      expect(averageImpactMultiplierDown(q, N)).toBeCloseTo(down / steps, 7);
    }
  });
  it("any immediate round trip loses money, even with zero spread and commission (property)", () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 500 }), fc.integer({ min: 100, max: 50000 }), (q, mid) => {
      const buy = fillOrder({ midCents: mid, qty: q, float: N, halfSpread: 0, commission: 0 });
      const sell = fillOrder({ midCents: buy.newMid, qty: -q, float: N, halfSpread: 0, commission: 0 });
      return buy.cashDelta + sell.cashDelta <= 0;
    }));
  });
  it("splitting a buy within a turn costs more, not less (property)", () => {
    fc.assert(fc.property(fc.integer({ min: 2, max: 200 }), fc.integer({ min: 2, max: 10 }), (q, k) => {
      const whole = fillOrder({ midCents: 5000, qty: q, float: N, halfSpread: 0, commission: 0 });
      let mid = 5000, cost = 0, left = q;
      for (let i = 0; i < k && left > 0; i++) {
        const slice = i === k - 1 ? left : Math.max(1, Math.floor(q / k));
        const f = fillOrder({ midCents: mid, qty: Math.min(slice, left), float: N, halfSpread: 0, commission: 0 });
        cost += f.cashDelta; mid = f.newMid; left -= Math.min(slice, left);
      }
      return cost <= whole.cashDelta + 1; // more negative (or equal within a cent of rounding)
    }));
  });
});

describe("margin (ECONOMY_MATH §8.8)", () => {
  it("call price and forced sale", () => {
    expect(marginCallPrice(1000, 40)).toBeCloseTo(35.714285714, 8);
    expect(equityRatio(33, 40, 1000)).toBeCloseTo(0.2424, 4);
    expect(sharesToRestore(33, 40, 1000)).toBe(21);
    expect(equityRatio(33, 40 - 21, 1000 - 33 * 21)).toBeGreaterThanOrEqual(0.5);
  });
});

describe("options hint (ECONOMY_MATH §9)", () => {
  it("call S=50 K=55 T=4q σ=5%/q r=1%/q ≈ ƒ0.93", () => {
    expect(blackScholes("call", 50, 55, 4, 0.05, 0.01)).toBeCloseTo(0.9344, 3);
  });
  it("put-call parity", () => {
    const c = blackScholes("call", 60, 55, 3, 0.07, 0.01);
    const p = blackScholes("put", 60, 55, 3, 0.07, 0.01);
    expect(c - p).toBeCloseTo(60 - 55 * Math.exp(-0.03), 5);
  });
});
