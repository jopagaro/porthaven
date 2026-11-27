/**
 * The market's belief about the hidden cycle state (ECONOMY_MATH §4.3 + GAME_DESIGN §4.1).
 *
 * The phase is hidden, but the base rate is public, and the game's rules are
 * public. The market therefore prices the curve from the exact Bayesian
 * posterior over (phase, age, base) given the public record:
 *   - the opening state (Expansion, age 1, 4%: GAME_DESIGN §3.2, a published rule);
 *   - every Exchequer decision (the rule result is observed; a surprise on top is
 *     announced in the minutes);
 *   - every off-cycle shift (Ministry Memo 1/2, announced);
 *   - the credit-spread multiplier of the phase in force, which every quoted
 *     corporate/player yield and the corporate bond yield index reveal
 *     (GAME_DESIGN §4.1 lists that index as a public signal). Ignoring it would
 *     leave the curve predictably wrong against public information.
 * The published 35% advance chance is used throughout: Memo 14 (Cycle Advisory)
 * and Market Tip 10 are private, which is how their holders beat the curve.
 *
 * Because each observation pins the base rate exactly, the posterior lives on a
 * single base value; the uncertainty is over (phase, age). It is recomputed from
 * the integer log, so no float ever lands in GameState.
 */
import type { Bp } from "../../math/money";
import {
  STATE_COUNT,
  pointDistribution,
  propagate,
  snapBase,
  stateAt,
  stateIndex,
  type CycleDistribution,
  type CyclePoint,
} from "./cycle";
import { ADVANCE_PROB_BP, AGE_AND_BASE_STATES, BASE_GRID_BP, BASE_GRID_POINTS, PHASES, PROB_ONE_BP, phaseParams } from "./params";

export type PublicObservation =
  /**
   * A quarter-end decision: the rule moved the rate to ruleBaseBp, then a surprise of
   * surpriseBp was added. spreadMultMilli is the published credit-spread multiplier of
   * the phase now in force (optional only for records written before it was logged).
   */
  | { kind: "tick"; ruleBaseBp: Bp; surpriseBp: Bp; spreadMultMilli?: number }
  /** An announced off-cycle move (already snapped and clamped: the applied delta). */
  | { kind: "shift"; deltaBp: Bp };

/** Move every state's base by `deltaBp` (snapped and clamped). */
export function shiftDistribution(dist: readonly number[], deltaBp: Bp): CycleDistribution {
  const out = new Array<number>(STATE_COUNT).fill(0);
  for (let i = 0; i < STATE_COUNT; i++) {
    const m = dist[i]!;
    if (m === 0) continue;
    const s = stateAt(i);
    out[stateIndex(s.phase, s.ageInPhase, snapBase(s.baseBp + deltaBp))]! += m;
  }
  return out;
}

/** Condition on the base rate being exactly `baseBp`. null if that has zero probability. */
export function conditionOnBase(dist: readonly number[], baseBp: Bp): CycleDistribution | null {
  const bIdx = snapBase(baseBp) / BASE_GRID_BP;
  const out = new Array<number>(STATE_COUNT).fill(0);
  let total = 0;
  for (let i = bIdx; i < STATE_COUNT; i += BASE_GRID_POINTS) total += dist[i]!;
  if (!(total > 0)) return null;
  for (let i = bIdx; i < STATE_COUNT; i += BASE_GRID_POINTS) out[i] = dist[i]! / total;
  return out;
}

/** Condition on the phase in force having credit-spread multiplier `multMilli`. null if impossible. */
export function conditionOnSpreadMult(dist: readonly number[], multMilli: number): CycleDistribution | null {
  const out = new Array<number>(STATE_COUNT).fill(0);
  let total = 0;
  PHASES.forEach((ph, p) => {
    if (phaseParams(ph).creditSpreadMilli !== multMilli) return;
    for (let i = p * AGE_AND_BASE_STATES; i < (p + 1) * AGE_AND_BASE_STATES; i++) total += dist[i]!;
  });
  if (!(total > 0)) return null;
  PHASES.forEach((ph, p) => {
    if (phaseParams(ph).creditSpreadMilli !== multMilli) return;
    for (let i = p * AGE_AND_BASE_STATES; i < (p + 1) * AGE_AND_BASE_STATES; i++) out[i] = dist[i]! / total;
  });
  return out;
}

/**
 * The posterior after a public record. `truth` is the actual current state, used
 * only as a fallback should the record ever be inconsistent with the prior
 * (impossible under the rules, since the public chance is strictly between 0 and 1).
 */
export function publicBelief(
  start: CyclePoint,
  log: readonly PublicObservation[],
  truth: CyclePoint | null = null,
  pAdvance = ADVANCE_PROB_BP / PROB_ONE_BP,
): CycleDistribution {
  let d = pointDistribution(start);
  for (const o of log) {
    if (o.kind === "shift") {
      d = shiftDistribution(d, o.deltaBp);
    } else {
      let c = conditionOnBase(propagate(d, pAdvance), o.ruleBaseBp);
      if (c && o.spreadMultMilli !== undefined) c = conditionOnSpreadMult(c, o.spreadMultMilli);
      if (!c) return truth ? pointDistribution(truth) : d;
      d = o.surpriseBp === 0 ? c : shiftDistribution(c, o.surpriseBp);
    }
  }
  return d;
}
