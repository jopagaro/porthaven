/**
 * Macro module actions and events. All macro actions are INTERNAL: only other
 * modules may send them, via ctx.dispatch (e.g. events, for Ministry Memo cards
 * and Market Tips). Players have no macro actions.
 */
import type { Bp, Cents } from "../../math/money";
import type { SeatId } from "../../core/types";
import type { MacroPhase } from "./params";

export type MacroAction =
  /** Memo 1/2: move the base rate now, outside the 50bp cap (multiple of 25bp; clamped to 0..2000). Repriced at once. */
  | { type: "macro/shiftBase"; deltaBp: Bp; source: string; seat?: SeatId }
  /** Memo 14 (Cycle Advisory): change this quarter's advance chance (bp of probability, e.g. ±1500). Private: not priced. */
  | { type: "macro/adjustAdvance"; deltaBp: number; source: string; seat?: SeatId }
  /**
   * Market Tip 10 (when true): the Exchequer surprises at the next tick by deltaBp (multiple of 25). Private: not priced.
   * One surprise per tick: further tips the same quarter do not add (first direction stands).
   */
  | { type: "macro/scheduleSurprise"; deltaBp: Bp; source: string; seat?: SeatId };

export type MacroEvent =
  | {
      type: "macro/baseRateSet";
      /** The quarter the new rate applies to. */
      quarter: number;
      fromBp: Bp;
      toBp: Bp;
      cause: "exchequer" | "memo";
      /** Part of the move that came from a scheduled surprise (exchequer ticks only). */
      surpriseBp: Bp;
      source: string | null;
    }
  /** HIDDEN: the cycle ticked. Clients must not show phase information. */
  | { type: "macro/cycleTicked"; quarter: number; phase: MacroPhase; ageInPhase: number; advanceProbBp: number; advanced: boolean }
  /** HIDDEN: the phase advanced. */
  | { type: "macro/phaseChanged"; quarter: number; from: MacroPhase; to: MacroPhase }
  | { type: "macro/minutes"; quarter: number; text: string }
  | { type: "macro/curveUpdated"; quarter: number; curveBp: Bp[]; corporateIndexBp: Bp }
  /** Private to `seat` (if given). */
  | { type: "macro/advanceAdjusted"; deltaBp: number; source: string; seat: SeatId | null }
  /** Private to `seat` (if given). */
  | { type: "macro/surpriseScheduled"; deltaBp: Bp; source: string; seat: SeatId | null }
  | { type: "macro/moneySupply"; quarter: number; supplyCents: Cents; changeCents: Cents; growthBp: number }
  /** Edition 3: the announced opening phase (public). */
  | { type: "macro/openingPhase"; phase: MacroPhase; baseBp: Bp; text: string };
