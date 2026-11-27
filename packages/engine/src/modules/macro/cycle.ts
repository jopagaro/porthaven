/**
 * Pure macro math: the Markov cycle, the base-rate rule, the exact expected
 * base-rate path, the risk-free curve and issuer yields (ECONOMY_MATH §4, §7.2).
 *
 * Everything here is built from + − × ÷ only (plus detPowInt), so results are
 * bit-identical across JS engines. Nothing here touches GameState.
 */
import { detPowInt } from "../../math/det";
import { roundHalfEven, type Bp } from "../../math/money";
import {
  ADVANCE_PROB_BP,
  BASE_GRID_BP,
  BASE_GRID_POINTS,
  BASE_MAX_BP,
  BASE_MIN_BP,
  BASE_STEP_CAP_BP,
  CURVE_HORIZON,
  LIQUIDITY_PREMIUM_BP,
  MIN_PHASE_QUARTERS,
  PHASES,
  PROB_ONE_BP,
  RATING_SPREAD_BP,
  TERM_PREMIUM_FULL_QUARTERS,
  TERM_PREMIUM_MAX_BP,
  nextPhaseOf,
  phaseIndex,
  phaseParams,
  type IssuerKind,
  type MacroPhase,
  type Rating,
} from "./params";

// ------------------------------------------------------------------ Base-rate rule (§4.2)

/** Snap to the 25bp grid (ties to even grid point). */
export function round25(bp: number): Bp {
  return roundHalfEven(bp / BASE_GRID_BP) * BASE_GRID_BP;
}

/** Clamp to 0 ≤ b ≤ 2000bp. */
export function clampBase(bp: number): Bp {
  return Math.min(BASE_MAX_BP, Math.max(BASE_MIN_BP, bp));
}

/** round25 then clamp: every base rate the engine stores passes through this. */
export function snapBase(bp: number): Bp {
  return clampBase(round25(bp));
}

/** b_{t+1} = round25(b_t + clamp(target − b_t, −50bp, +50bp)), within [0, 2000]. */
export function baseRateStep(baseBp: Bp, targetBp: Bp): Bp {
  const move = Math.min(BASE_STEP_CAP_BP, Math.max(-BASE_STEP_CAP_BP, targetBp - baseBp));
  return snapBase(baseBp + move);
}

// ------------------------------------------------------------------ The Markov cycle (§4.1)

/** May a phase that has been in force for `ageInPhase` quarters advance at this tick? */
export function canAdvance(ageInPhase: number): boolean {
  return ageInPhase >= MIN_PHASE_QUARTERS;
}

/** The advance probability in bp, with a one-quarter Memo modifier, clamped to [0, 10000]. */
export function advanceProbabilityBp(modBp = 0): number {
  return Math.min(PROB_ONE_BP, Math.max(0, ADVANCE_PROB_BP + modBp));
}

export interface CyclePoint {
  phase: MacroPhase;
  /** Quarters the phase has been in force, including the current one (≥ 1). */
  ageInPhase: number;
  baseBp: Bp;
}

/**
 * One quarter-end tick given whether the phase advances (the caller draws that).
 * `advanced` is ignored when the phase is too young. The base rate then steps
 * toward the target of the phase in force next quarter.
 */
export function cycleTransition(from: CyclePoint, advanced: boolean): CyclePoint & { advanced: boolean } {
  const adv = advanced && canAdvance(from.ageInPhase);
  const phase = adv ? nextPhaseOf(from.phase) : from.phase;
  const ageInPhase = adv ? 1 : from.ageInPhase + 1;
  const baseBp = baseRateStep(from.baseBp, phaseParams(phase).targetBp);
  return { phase, ageInPhase, baseBp, advanced: adv };
}

// ------------------------------------------------------------------ Exact distribution (§4.3)

/** Age buckets: 1, 2, 3+. */
export const AGE_BUCKETS = 3;
/** 6 × 3 × 81 = 1,458 states. */
export const STATE_COUNT = PHASES.length * AGE_BUCKETS * BASE_GRID_POINTS;

/** A probability vector over the 1,458 (phase, age, base) states. Plain number[] (never stored in GameState). */
export type CycleDistribution = number[];

export function ageBucket(ageInPhase: number): number {
  if (!Number.isInteger(ageInPhase) || ageInPhase < 1) throw new Error(`ageInPhase must be an integer ≥ 1, got ${ageInPhase}`);
  return Math.min(ageInPhase, AGE_BUCKETS) - 1;
}

export function stateIndex(phase: MacroPhase, ageInPhase: number, baseBp: Bp): number {
  const b = snapBase(baseBp);
  return (phaseIndex(phase) * AGE_BUCKETS + ageBucket(ageInPhase)) * BASE_GRID_POINTS + b / BASE_GRID_BP;
}

export function stateAt(index: number): CyclePoint {
  if (!Number.isInteger(index) || index < 0 || index >= STATE_COUNT) throw new Error(`bad state index ${index}`);
  const bIdx = index % BASE_GRID_POINTS;
  const rest = (index - bIdx) / BASE_GRID_POINTS;
  const a = rest % AGE_BUCKETS;
  const p = (rest - a) / AGE_BUCKETS;
  return { phase: PHASES[p]!, ageInPhase: a + 1, baseBp: bIdx * BASE_GRID_BP };
}

/** Point mass on one state. */
export function pointDistribution(p: CyclePoint): CycleDistribution {
  const d = new Array<number>(STATE_COUNT).fill(0);
  d[stateIndex(p.phase, p.ageInPhase, p.baseBp)] = 1;
  return d;
}

/** Precomputed transitions: for each state, [stayIndex, advanceIndex | -1]. Deterministic, built once. */
const TRANSITIONS: readonly (readonly [number, number])[] = (() => {
  const t: [number, number][] = [];
  for (let i = 0; i < STATE_COUNT; i++) {
    const s = stateAt(i);
    const stay = cycleTransition(s, false);
    const stayIdx = stateIndex(stay.phase, stay.ageInPhase, stay.baseBp);
    let advIdx = -1;
    if (canAdvance(s.ageInPhase)) {
      const adv = cycleTransition(s, true);
      advIdx = stateIndex(adv.phase, adv.ageInPhase, adv.baseBp);
    }
    t.push([stayIdx, advIdx]);
  }
  return t;
})();

/** One quarter forward: a sparse matrix-vector product. `pAdvance` ∈ [0, 1]. */
export function propagate(dist: readonly number[], pAdvance = ADVANCE_PROB_BP / PROB_ONE_BP): CycleDistribution {
  if (dist.length !== STATE_COUNT) throw new Error(`distribution must have ${STATE_COUNT} entries`);
  if (!(pAdvance >= 0 && pAdvance <= 1)) throw new Error(`pAdvance must be in [0,1], got ${pAdvance}`);
  const out = new Array<number>(STATE_COUNT).fill(0);
  const q = 1 - pAdvance;
  for (let i = 0; i < STATE_COUNT; i++) {
    const m = dist[i]!;
    if (m === 0) continue;
    const [stay, adv] = TRANSITIONS[i]!;
    if (adv < 0) out[stay]! += m;
    else {
      out[stay]! += m * q;
      out[adv]! += m * pAdvance;
    }
  }
  return out;
}

/** E[b] under a distribution, bp. */
export function expectedBase(dist: readonly number[]): number {
  let e = 0;
  for (let i = 0; i < STATE_COUNT; i++) {
    const m = dist[i]!;
    if (m !== 0) e += m * ((i % BASE_GRID_POINTS) * BASE_GRID_BP);
  }
  return e;
}

/** Marginal probability of each phase. */
export function phaseProbabilities(dist: readonly number[]): Record<MacroPhase, number> {
  const out = {} as Record<MacroPhase, number>;
  const per = AGE_BUCKETS * BASE_GRID_POINTS;
  PHASES.forEach((ph, p) => {
    let s = 0;
    for (let i = p * per; i < (p + 1) * per; i++) s += dist[i]!;
    out[ph] = s;
  });
  return out;
}

/**
 * The exact expected base-rate path E[b_{t+k}], k = 1..horizon (bp, real-valued),
 * from a known state or from any distribution (e.g. an AI's belief).
 * `pAdvance` defaults to the published 35%: Memo modifiers are private, so the
 * market does not price them.
 */
export function expectedBasePath(
  from: CyclePoint | readonly number[],
  horizon = CURVE_HORIZON,
  pAdvance = ADVANCE_PROB_BP / PROB_ONE_BP,
): number[] {
  if (!Number.isInteger(horizon) || horizon < 0) throw new Error(`horizon must be a non-negative integer, got ${horizon}`);
  let d: CycleDistribution = Array.isArray(from) ? [...(from as readonly number[])] : pointDistribution(from as CyclePoint);
  const path: number[] = [];
  for (let k = 1; k <= horizon; k++) {
    d = propagate(d, pAdvance);
    path.push(expectedBase(d));
  }
  return path;
}

// ------------------------------------------------------------------ The risk-free curve (§4.4)

/** TP(n) = 75bp × min(n, 16) / 16. */
export function termPremiumBp(n: number): number {
  assertQuarters(n);
  return (TERM_PREMIUM_MAX_BP * Math.min(n, TERM_PREMIUM_FULL_QUARTERS)) / TERM_PREMIUM_FULL_QUARTERS;
}

/**
 * y_rf(n) = (1/n) Σ_{k=1..n} E[b_{t+k}] + TP(n), for n = 1..path.length (bp p.a., real).
 * Entry n−1 of the result is the n-quarter yield.
 */
export function riskFreeCurveFromPath(path: readonly number[]): number[] {
  const out: number[] = [];
  let sum = 0;
  for (let k = 0; k < path.length; k++) {
    sum += path[k]!;
    const n = k + 1;
    out.push(sum / n + termPremiumBp(n));
  }
  return out;
}

/** The exact risk-free curve for n = 1..horizon from a cycle state. */
export function riskFreeCurve(from: CyclePoint | readonly number[], horizon = CURVE_HORIZON): number[] {
  return riskFreeCurveFromPath(expectedBasePath(from, horizon));
}

/** DF(n) = (1 + y/4)^(−n), y in bp p.a. */
export function discountFactor(yieldBp: number, n: number): number {
  assertQuarters(n);
  return detPowInt(1 + yieldBp / 40000, -n);
}

/** Discount factors for a curve: DF(n) at y_rf(n), n = 1..curve.length. */
export function discountFactors(curveBp: readonly number[]): number[] {
  return curveBp.map((y, i) => discountFactor(y, i + 1));
}

function assertQuarters(n: number): void {
  if (!Number.isInteger(n) || n < 1) throw new Error(`n must be a positive integer number of quarters, got ${n}`);
}

// ------------------------------------------------------------------ Issuer yields (§6.2, §7.2)

/** spread(rating) × cycleMult, bp p.a. (integer for every rating × phase). null for D (no lending). */
export function cycleSpreadBp(rating: Rating, phase: MacroPhase): Bp | null {
  const s = RATING_SPREAD_BP[rating];
  if (s === undefined) throw new Error(`unknown rating ${String(rating)}`);
  if (s === null) return null;
  return roundHalfEven((s * phaseParams(phase).creditSpreadMilli) / 1000);
}

/**
 * y(n) = y_rf(n) + spread(rating) × cycleMult + liquidityPremium (ECONOMY_MATH §7.2).
 * The city pays no credit spread (rating is ignored). null when the rating is D.
 */
export function issuerYieldBp(yRfBp: number, kind: IssuerKind, rating: Rating | null, phase: MacroPhase): number | null {
  const lp = LIQUIDITY_PREMIUM_BP[kind];
  if (lp === undefined) throw new Error(`unknown issuer kind ${String(kind)}`);
  if (kind === "city") return yRfBp;
  if (rating === null) throw new Error(`${kind} issuer needs a rating`);
  const s = cycleSpreadBp(rating, phase);
  return s === null ? null : yRfBp + s + lp;
}

/** Loan rate for an MBP term loan (ECONOMY_MATH §5.1): b + spread(rating) × cycleMult. null for D. */
export function termLoanRateBp(baseBp: Bp, rating: Rating, phase: MacroPhase): Bp | null {
  const s = cycleSpreadBp(rating, phase);
  return s === null ? null : baseBp + s;
}
