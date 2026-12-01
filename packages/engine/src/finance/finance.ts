/**
 * Core finance (ECONOMY_MATH §5, §7, §8.5, §8.8, §9).
 * Money in integer cents; rates in annual basis points; time in quarters.
 */
import { detExp, detLn, detPow, detPowInt, normCdf } from "../math/det";
import { assertCents, interestCents, quarterlyRate, roundHalfEven, type Bp, type Cents } from "../math/money";

// ---------------------------------------------------------------- Loans (§5.2)

export interface ScheduleRow {
  period: number;
  interest: Cents;
  payment: Cents;
  principal: Cents;
  balance: Cents;
}

/** Exact (unrounded) level payment A = L·i / (1 − (1+i)^−n), in cents. */
export function annuityPaymentExact(principal: Cents, annualBp: Bp, n: number): number {
  const i = quarterlyRate(annualBp);
  if (i === 0) return principal / n;
  return (principal * i) / (1 - detPowInt(1 + i, -n));
}

/** Level-payment schedule; the final payment absorbs the rounding residual. */
export function amortizationSchedule(principal: Cents, annualBp: Bp, n: number): ScheduleRow[] {
  assertCents(principal, "principal");
  if (!Number.isInteger(n) || n < 1) throw new Error(`term must be a positive integer, got ${n}`);
  const pay = roundHalfEven(annuityPaymentExact(principal, annualBp, n));
  const rows: ScheduleRow[] = [];
  let bal = principal;
  for (let k = 1; k <= n; k++) {
    const interest = interestCents(bal, annualBp);
    const payment = k < n ? pay : bal + interest;
    const principalPart = payment - interest;
    bal -= principalPart;
    rows.push({ period: k, interest, payment, principal: principalPart, balance: bal });
  }
  return rows;
}

/** Payoff amount mid-quarter: balance + interest accrued for fraction τ of the quarter. */
export function payoffAmount(balance: Cents, annualBp: Bp, tau: number): Cents {
  return balance + interestCents(balance, annualBp, tau);
}

/** Harbourmaster balance after q unpaid quarters at 25%/qtr, posted (rounded) each quarter. */
export function harbourmasterBalance(principal: Cents, quarters: number): Cents {
  let b = principal;
  for (let k = 0; k < quarters; k++) b = roundHalfEven(b * 1.25);
  return b;
}

// ---------------------------------------------------------------- Bonds (§7)

export interface BondTerms {
  /** Annual coupon rate in bp. */
  couponBp: Bp;
  /** Coupon dates remaining (quarters to maturity). */
  quartersRemaining: number;
  /** Face per unit in cents (ƒ100 = 10000). */
  faceCents?: Cents;
}

/** Coupon per unit, rounded half-even to the cent (ƒ100 at 6% → 150¢). */
export function couponCents(t: BondTerms): Cents {
  const face = t.faceCents ?? 10000;
  return roundHalfEven((face * t.couponBp) / 40000);
}

/** Price per ƒ100 face at a coupon date (clean = dirty), as a real number. */
export function bondPrice(t: BondTerms, yieldBp: Bp): number {
  const face = (t.faceCents ?? 10000) / 100;
  const c = (face * t.couponBp) / 40000;
  const y = quarterlyRate(yieldBp);
  const n = t.quartersRemaining;
  let pv = 0;
  let df = 1;
  const step = 1 / (1 + y);
  for (let k = 1; k <= n; k++) {
    df *= step;
    pv += c * df;
  }
  return ((pv + face * df) * 100) / face; // normalise to per-100
}

/** dP/dy per unit of quarterly yield (analytic), for Newton's method. */
function bondPriceDerivQ(t: BondTerms, yq: number): number {
  const c = t.couponBp / 400; // per 100 face
  let d = 0;
  for (let k = 1; k <= t.quartersRemaining; k++) d -= (k * c) / detPowInt(1 + yq, k + 1);
  d -= (t.quartersRemaining * 100) / detPowInt(1 + yq, t.quartersRemaining + 1);
  return d;
}

/**
 * Yield to maturity (annual bp, real-valued) from a price per 100 at a coupon date.
 * Newton with bisection fallback in [−500bp, 20000bp]; fixed 60-iteration budget.
 */
export function bondYield(t: BondTerms, price: number): number {
  let lo = -0.05 / 4;
  let hi = 2.0 / 4;
  const f = (yq: number) => bondPrice(t, yq * 40000) - price;
  if (f(lo) < 0 || f(hi) > 0) throw new Error(`price ${price} outside solvable range`);
  let yq = (t.couponBp / 40000) || 0.01;
  for (let it = 0; it < 60; it++) {
    const fy = f(yq);
    if (Math.abs(fy) < 1e-10) break;
    if (fy > 0) lo = yq; else hi = yq; // price falls as yield rises
    const d = bondPriceDerivQ(t, yq);
    let next = yq - fy / d;
    if (!(next > lo && next < hi)) next = (lo + hi) / 2;
    yq = next;
  }
  return yq * 40000;
}

export interface DirtyQuote { dirty: number; accrued: number; clean: number }

/** Price between coupon dates: τ ∈ [0,1) is the fraction of the current quarter elapsed. */
export function bondQuote(t: BondTerms, yieldBp: Bp, tau: number): DirtyQuote {
  if (tau < 0 || tau >= 1) throw new Error(`tau must be in [0,1), got ${tau}`);
  const p = bondPrice(t, yieldBp);
  const dirty = p * detPow(1 + quarterlyRate(yieldBp), tau);
  const accrued = (t.couponBp / 400) * tau;
  return { dirty, accrued, clean: dirty - accrued };
}

/** Macaulay and modified duration in quarters. */
export function bondDuration(t: BondTerms, yieldBp: Bp): { macaulay: number; modified: number } {
  const c = t.couponBp / 400;
  const y = quarterlyRate(yieldBp);
  let pv = 0;
  let w = 0;
  for (let k = 1; k <= t.quartersRemaining; k++) {
    const df = detPowInt(1 + y, -k);
    const cf = c + (k === t.quartersRemaining ? 100 : 0);
    pv += cf * df;
    w += k * cf * df;
  }
  const mac = w / pv;
  return { macaulay: mac, modified: mac / (1 + y) };
}

/** Coupon for a new issue: the issuer's yield rounded UP to the next 25bp (§7.5). */
export function issueCouponBp(issuerYieldBp: number): Bp {
  return Math.ceil(issuerYieldBp / 25 - 1e-9) * 25;
}

// ---------------------------------------------------------------- Equity trading (§8.5)

export const IMPACT_C = 0.25;

/** Total log-impact of an order of q shares against a float of N shares. */
export function logImpact(q: number, float: number, c = IMPACT_C): number {
  return (c / Math.sqrt(float)) * Math.sqrt(Math.abs(q));
}

/**
 * Exact average of e^{a√x} over x ∈ [0, q]: (2/(a² q))·[e^{a√q}(a√q − 1) + 1].
 * For small a√q a series is used to avoid cancellation.
 */
export function averageImpactMultiplier(q: number, float: number, c = IMPACT_C): number {
  if (q <= 0) return 1;
  const a = c / Math.sqrt(float);
  const z = a * Math.sqrt(q);
  if (z < 1e-3) return 1 + (2 * z) / 3 + (z * z) / 4 + (z * z * z) / 15;
  return (2 / (a * a * q)) * (detExp(z) * (z - 1) + 1);
}

export interface FillInput {
  /** Mid price before the order, cents per share. */
  midCents: number;
  /** Shares: positive = buy, negative = sell. */
  qty: number;
  float: number;
  halfSpread: number; // e.g. 0.01
  commission: number; // e.g. 0.01 of notional
  /**
   * Linear impact (rules edition 3): the order's florins at the mid ÷ this depth is its log impact
   * (ƒ100 against ƒ10,000 moves the price 1%), with exact exponential averages for the fill.
   * Absent: the square-root impact against `float`.
   */
  depthCents?: number;
}
export interface Fill {
  avgPrice: number; // cents per share, unrounded
  notional: Cents; // rounded total paid (+) or received (−), before commission
  commission: Cents;
  cashDelta: Cents; // change in trader's cash
  newMid: number;
  logImpact: number; // signed
}

/** Execute against the Bourse jobber. Buys walk up the curve, sells walk down. */
export function fillOrder(x: FillInput): Fill {
  const q = Math.abs(x.qty);
  const sign = Math.sign(x.qty);
  if (q === 0) throw new Error("empty order");
  const linear = x.depthCents !== undefined && x.depthCents > 0;
  const I = (linear ? (q * x.midCents) / x.depthCents! : logImpact(q, x.float)) * sign;
  // Buys walk up e^{a√x}; sells walk down e^{−a√x}. Linear: the average of e^{±t} over [0, |I|].
  const avgMult = linear ? linearAverageMultiplier(I) : sign > 0 ? averageImpactMultiplier(q, x.float) : averageImpactMultiplierDown(q, x.float);
  const avgPrice = x.midCents * avgMult * (1 + sign * x.halfSpread);
  const notional = roundHalfEven(avgPrice * q);
  const commission = roundHalfEven(notional * x.commission);
  const cashDelta = sign > 0 ? -(notional + commission) : notional - commission;
  return { avgPrice, notional, commission, cashDelta, newMid: x.midCents * detExp(I), logImpact: I };
}

/** Exact average of e^{t} over t between 0 and I (signed): (e^I − 1) / I, 1 at I = 0. */
export function linearAverageMultiplier(I: number): number {
  const a = Math.abs(I);
  if (a < 1e-9) return 1;
  return I > 0 ? (detExp(a) - 1) / a : (1 - detExp(-a)) / a;
}

/** Exact average of e^{−a√x} over [0, q]: (2/(a² q))·[1 − e^{−z}(z + 1)]. */
export function averageImpactMultiplierDown(q: number, float: number, c = IMPACT_C): number {
  const a = c / Math.sqrt(float);
  const z = a * Math.sqrt(q);
  if (z < 1e-3) return 1 - (2 * z) / 3 + (z * z) / 4 - (z * z * z) / 15;
  return (2 / (a * a * q)) * (1 - detExp(-z) * (z + 1));
}

// ---------------------------------------------------------------- Margin (§8.8)

/** Reference price below which a margin call triggers. */
export function marginCallPrice(loan: number, qty: number, maintenance = 0.3): number {
  return loan / ((1 - maintenance) * qty);
}

export function equityRatio(price: number, qty: number, loan: number): number {
  const v = price * qty;
  return v <= 0 ? 0 : (v - loan) / v;
}

/** Smallest whole number of shares to sell at `price` (ignoring impact) to restore `target`. */
export function sharesToRestore(price: number, qty: number, loan: number, target = 0.5): number {
  for (let s = 0; s <= qty; s++) {
    const v = price * (qty - s);
    const l = loan - price * s;
    if (l <= 0) return s;
    if (v > 0 && (v - l) / v >= target) return s;
  }
  return qty;
}

// ---------------------------------------------------------------- Options (§9) — display/AI only

export function blackScholes(
  kind: "call" | "put",
  S: number,
  K: number,
  quarters: number,
  sigmaPerQuarter: number,
  rPerQuarter: number,
): number {
  const sT = sigmaPerQuarter * Math.sqrt(quarters);
  const d1 = (detLn(S / K) + (rPerQuarter + (sigmaPerQuarter * sigmaPerQuarter) / 2) * quarters) / sT;
  const d2 = d1 - sT;
  const disc = detExp(-rPerQuarter * quarters);
  return kind === "call"
    ? S * normCdf(d1) - K * disc * normCdf(d2)
    : K * disc * normCdf(-d2) - S * normCdf(-d1);
}
