/**
 * Deterministic transcendental functions (ECONOMY_MATH §1.3).
 *
 * IEEE-754 guarantees correctly rounded + − × ÷ and sqrt, so anything built only
 * from those operations gives bit-identical results on V8 (Node, Chromium) and
 * JavaScriptCore (the Tauri Mac app). Math.exp / Math.log / Math.pow are NOT
 * guaranteed identical across engines, so state-affecting code must use these.
 */

const LN2 = 0.6931471805599453; // correctly rounded double of ln 2
// Cody–Waite split of ln 2: LN2_HI has trailing zero bits so k * LN2_HI is exact for |k| < 2^11.
const LN2_HI = 0.693147180369123816490;
const LN2_LO = 1.90821492927058770002e-10;
const SQRT1_2 = 0.7071067811865476;

/** 2^k for integer k, built by exact doubling/halving (powers of two are exact). */
export function pow2int(k: number): number {
  let r = 1;
  let b = k >= 0 ? 2 : 0.5;
  let e = Math.abs(k);
  while (e > 0) {
    if (e & 1) r *= b;
    b *= b;
    e >>>= 1;
  }
  return r;
}

/** Deterministic e^x. Relative error < 1e-15 over the range games use. */
export function detExp(x: number): number {
  if (Number.isNaN(x)) return NaN;
  if (x > 709.78) return Infinity;
  if (x < -745) return 0;
  // Range reduction: x = k ln2 + r, |r| <= ln2/2
  const k = Math.round(x / LN2);
  const r = x - k * LN2_HI - k * LN2_LO;
  // Taylor series of e^r, fixed 18 terms (|r| <= 0.347 → last term < 1e-25)
  let term = 1;
  let sum = 1;
  for (let n = 1; n <= 18; n++) {
    term = (term * r) / n;
    sum += term;
  }
  return sum * pow2int(k);
}

/** Deterministic natural log. Relative error < 1e-15. */
export function detLn(x: number): number {
  if (Number.isNaN(x) || x < 0) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return Infinity;
  // Decompose x = m * 2^e with m in [sqrt(1/2), sqrt(2)) using exact scaling.
  let m = x;
  let e = 0;
  while (m >= 2) { m *= 0.5; e++; }
  while (m < 1) { m *= 2; e--; }
  if (m >= 2 * SQRT1_2) { m *= 0.5; e++; }
  // ln m = 2 atanh(t), t = (m-1)/(m+1), |t| <= 0.1716
  const t = (m - 1) / (m + 1);
  const t2 = t * t;
  let power = t;
  let sum = 0;
  for (let n = 0; n < 14; n++) {
    sum += power / (2 * n + 1);
    power *= t2;
  }
  return e * LN2_HI + e * LN2_LO + 2 * sum;
}

/** base^n for integer n by repeated squaring (deterministic). */
export function detPowInt(base: number, n: number): number {
  if (!Number.isInteger(n)) throw new Error(`detPowInt needs an integer exponent, got ${n}`);
  let r = 1;
  let b = n >= 0 ? base : 1 / base;
  let e = Math.abs(n);
  while (e > 0) {
    if (e & 1) r *= b;
    b *= b;
    e = Math.floor(e / 2);
  }
  return r;
}

/** base^y for real y, base > 0. Integer exponents take the exact path. */
export function detPow(base: number, y: number): number {
  if (Number.isInteger(y)) return detPowInt(base, y);
  if (base <= 0) throw new Error(`detPow needs a positive base for real exponents, got ${base}`);
  return detExp(y * detLn(base));
}

/**
 * Standard normal CDF Φ(x) via erf (Abramowitz & Stegun 7.1.26), absolute error < 1.5e-7.
 * Used only for display/AI valuation hints (option fair values), never for postings.
 */
export function normCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      detExp(-z * z);
  const erf = x >= 0 ? y : -y;
  return 0.5 * (1 + erf);
}
