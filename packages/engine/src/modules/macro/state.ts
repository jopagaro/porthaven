/**
 * Macro module state. Lives at GameState.modules.macro. Plain JSON only. Only
 * this module writes it; others read it through ctx.read("macro") or the
 * accessors exported from ./index.
 *
 * NOTE: `phase` and `ageInPhase` are HIDDEN information (GAME_DESIGN §4.1). The
 * engine and AI may read them; a client UI must not display them. Everything
 * else here is public (the base rate, the curve, the minutes, money supply).
 */
import type { Bp, Cents } from "../../math/money";
import type { PublicObservation } from "./belief";
import type { MacroPhase } from "./params";

export interface MacroHistoryEntry {
  /** The quarter this setting is in force for (1-based). */
  quarter: number;
  phase: MacroPhase;
  baseBp: Bp;
  /** Change versus the previous setting, bp. */
  moveBp: Bp;
  /** "start" (opening), "exchequer" (quarter-end decision), "memo" (off-cycle shift). */
  cause: "start" | "exchequer" | "memo";
}

export interface MoneySupplyEntry {
  /** 0 = the opening books (before turn 1); otherwise the quarter just ended. */
  quarter: number;
  /** M = −(Exchequer + Economy + Harbourmaster) (ECONOMY_MATH §2.2). */
  supplyCents: Cents;
  changeCents: Cents;
  /** changeCents / previous supply, bp (0 for the opening entry or a zero base). */
  growthBp: number;
  exchequerCents: Cents;
  economyCents: Cents;
  harbourmasterCents: Cents;
}

export interface MacroState {
  phase: MacroPhase;
  /** Quarters the current phase has been in force, including the current one (≥ 1, uncapped). */
  ageInPhase: number;
  /** The Exchequer base rate, bp p.a., on the 25bp grid, 0..2000. */
  baseBp: Bp;
  /** Mirror of baseBp under the name other modules probe for. Always equal to baseBp. */
  baseRateBp: Bp;
  /** Mirror of the phase in force's credit-spread multiplier (cycleMult), millis. */
  creditSpreadMultMilli: number;
  /** Mirror of the phase in force's trade factor, millis. */
  tradeFactorMilli: number;
  /** One-quarter modifier to the advance chance, bp of probability (Memo 14: ±1500). Cleared at the tick. */
  advanceModBp: number;
  /** Rate surprise applied at the next tick on top of the rule (Market Tip 10), bp. Cleared at the tick. */
  pendingSurpriseBp: Bp;
  /** The market's E[b_{t+k}], k = 1..16, rounded half-even to whole bp (display / show-working). */
  expectedPathBp: Bp[];
  /** The risk-free curve y_rf(n), n = 1..16, rounded half-even to whole bp. Canonical for pricing. */
  curveBp: Bp[];
  /** Public barometer signal: the 8-quarter BBB corporate yield, bp. */
  corporateIndexBp: Bp;
  /** The Exchequer minutes: a one-line hint printed after each rate decision. */
  minutes: string;
  /** The public record the market's belief is filtered from (see ./belief). */
  observations: PublicObservation[];
  /** One entry per rate setting (quarter-end decisions and memo shifts), starting with the opening quarter. */
  history: MacroHistoryEntry[];
  /** Money-supply track, one entry per quarter end, plus the opening books. */
  moneySupply: MoneySupplyEntry[];
  /**
   * Edition 3 only: the announced opening phase and base rate (PUBLIC, unlike `phase`). Absent
   * before edition 3, where every game opens in Expansion at 4%.
   */
  opening?: { phase: MacroPhase; baseBp: Bp };
}
