/**
 * Money and rate units (ECONOMY_MATH §1.1–1.2).
 * - Money is integer cents (ƒ1 = 100¢).
 * - Rates are integer basis points per annum.
 */

export type Cents = number;
export type Bp = number;

export const CENTS_PER_FLORIN = 100;

export function assertCents(x: number, what = "amount"): asserts x is Cents {
  if (!Number.isSafeInteger(x)) throw new Error(`${what} must be a safe integer number of cents, got ${x}`);
}

export function florins(f: number): Cents {
  const c = roundHalfEven(f * CENTS_PER_FLORIN);
  assertCents(c);
  return c;
}

/**
 * Round a real number to the nearest integer, ties to even (banker's rounding).
 * A tolerance absorbs binary representation noise (e.g. 0.1 + 0.2), so values that
 * are mathematically exact halves (like 1953.125 cents × 100) round to even.
 */
export function roundHalfEven(x: number): number {
  if (!Number.isFinite(x)) throw new Error(`cannot round ${x}`);
  const f = Math.floor(x);
  const d = x - f;
  const eps = 1e-9 * Math.max(1, Math.abs(x));
  if (d > 0.5 + eps) return f + 1;
  if (d < 0.5 - eps) return f;
  return f % 2 === 0 ? f : f + 1;
}

/** Quarterly rate from an annual basis-point rate: i = bp / 40000. */
export function quarterlyRate(annualBp: Bp): number {
  return annualBp / 40000;
}

/** Interest on a balance for a fraction of a quarter, rounded half-even to the cent. */
export function interestCents(balance: Cents, annualBp: Bp, fractionOfQuarter = 1): Cents {
  assertCents(balance, "balance");
  return roundHalfEven(balance * quarterlyRate(annualBp) * fractionOfQuarter);
}

/** Effective annual rate for a nominal annual rate compounded quarterly. */
export function effectiveAnnual(annualBp: Bp): number {
  const i = quarterlyRate(annualBp);
  return (1 + i) * (1 + i) * (1 + i) * (1 + i) - 1;
}

/** Format cents for display: ƒ1,234.56 (or ƒ1,234 when whole). */
export function formatFlorins(c: Cents, alwaysCents = false): string {
  const neg = c < 0;
  const abs = Math.abs(c);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  const w = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const body = alwaysCents || frac !== 0 ? `${w}.${frac.toString().padStart(2, "0")}` : w;
  return `${neg ? "−" : ""}ƒ${body}`;
}

/**
 * Split an amount pro rata across claims (ECONOMY_MATH §12.1) by the largest-remainder
 * (Hamilton) method:
 * - each claim first gets floor(pay × claim / Σclaims), computed exactly in integers;
 * - the leftover cents (fewer than the number of claims) go one each to the largest
 *   remainders, ties to the larger claim, then to the earlier claim.
 *
 * `pay = min(amount, Σclaims)`. Every share is non-negative, is the exact quota rounded
 * down or up (so it never exceeds its claim), and the shares sum exactly to `pay`.
 * Non-positive claims (and a non-positive amount) receive nothing.
 */
export function proRata(amount: Cents, claims: readonly Cents[]): Cents[] {
  assertCents(amount);
  for (const c of claims) assertCents(c, "claim");
  const weights = claims.map((c) => (c > 0 ? c : 0));
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0 || amount <= 0) return claims.map(() => 0);
  const pay = Math.min(amount, total);
  // Exact integer arithmetic: pay × claim can exceed 2^53.
  const P = BigInt(pay);
  const T = BigInt(total);
  const out: Cents[] = [];
  const rem: bigint[] = [];
  let given = 0;
  for (const w of weights) {
    const num = P * BigInt(w);
    const q = Number(num / T);
    out.push(q);
    rem.push(num % T);
    given += q;
  }
  let left = pay - given;
  if (left > 0) {
    const order = weights
      .map((_, i) => i)
      .filter((i) => weights[i]! > 0)
      .sort((a, b) => (rem[a]! > rem[b]! ? -1 : rem[a]! < rem[b]! ? 1 : weights[b]! - weights[a]! || a - b));
    for (const i of order) {
      if (left === 0) break;
      out[i]! += 1;
      left -= 1;
    }
  }
  return out;
}
