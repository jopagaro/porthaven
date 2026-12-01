/**
 * Banking numbers, verbatim from ECONOMY_MATH §5–6, §8.8, §12 and GAME_DESIGN §6–7, §15.
 * Money in cents, rates in bp p.a. unless the name says QBp (bp per quarter).
 */
import type { Cents } from "../../math/money";
import type { Rating } from "./state";

export const RATINGS: readonly Rating[] = ["AAA", "AA", "A", "BBB", "BB", "B", "CCC", "D"];

/** Minimum score for each grade, × 1000 (GAME_DESIGN §6.3). D is anything below 25 or in receivership. */
export const RATING_MIN_SCORE_MILLI: Record<Exclude<Rating, "D">, number> = {
  AAA: 90_000,
  AA: 80_000,
  A: 70_000,
  BBB: 60_000,
  BB: 50_000,
  B: 40_000,
  CCC: 25_000,
};

/** Rating spread p.a. in bp (before the cycle multiplier). D: no lending. */
export const RATING_SPREAD_BP: Record<Rating, number | null> = {
  AAA: 50,
  AA: 100,
  A: 150,
  BBB: 250,
  BB: 400,
  B: 600,
  CCC: 900,
  D: null,
};

/** Hidden probability of default per quarter, in bp (ECONOMY_MATH §6.2). */
export const RATING_PD_QTR_BP: Record<Rating, number> = {
  AAA: 2,
  AA: 5,
  A: 10,
  BBB: 25,
  BB: 60,
  B: 120,
  CCC: 300,
  D: 10_000,
};

/**
 * Expected loss per year at LGD 50%, bp (ECONOMY_MATH §6.2 table). Every all-in MBP
 * spread is floored here, so reputation and background discounts can never push a
 * loan below MBP's funding cost plus expected loss (no borrow-below-base carry trade).
 */
export const RATING_EL_YR_BP: Record<Rating, number> = {
  AAA: 4,
  AA: 10,
  A: 20,
  BBB: 50,
  BB: 119,
  B: 236,
  CCC: 574,
  D: 10_000,
};

/** Loss given default, bp. */
export const LGD_UNSECURED_BP = 5000;
export const LGD_SECURED_BP = 2000;

/** MBP new-lending factor = the rating factor of the capacity formula (§5.4, §6.3), percent. */
export const RATING_FACTOR_PCT: Record<Rating, number> = {
  AAA: 100,
  AA: 100,
  A: 100,
  BBB: 80,
  BB: 60,
  B: 40,
  CCC: 20,
  D: 0,
};

/** Grades at which new MBP term lending must be secured (pledged deeds). */
export const SECURED_ONLY: readonly Rating[] = ["B", "CCC"];
/** Last grade with an open bond market / AI unsecured deals. */
export const BOND_MARKET_MIN: Rating = "BB";

export type CyclePhase = "recovery" | "expansion" | "boom" | "overheating" | "contraction" | "bust";
export const CYCLE_PHASES: readonly CyclePhase[] = ["recovery", "expansion", "boom", "overheating", "contraction", "bust"];
/** Credit spread × by phase (GAME_DESIGN §4.1), in millis. */
export const CYCLE_SPREAD_MULT_MILLI: Record<CyclePhase, number> = {
  recovery: 1200,
  expansion: 1000,
  boom: 900,
  overheating: 1000,
  contraction: 1300,
  bust: 1600,
};
export const DEFAULT_BASE_RATE_BP = 400;
export const DEFAULT_PHASE: CyclePhase = "expansion";

// ---------------------------------------------------------------- Loans (§5)
export const TERM_MIN_QUARTERS = 4;
export const TERM_MAX_QUARTERS = 12;
/** MBP term-loan capacity = 40% × Σ assessed of unpledged deeds × ratingFactor − existing MBP term debt. */
export const TERM_CAPACITY_BP = 4000;
export const MORTGAGE_SPREAD_BP = 200;
/** CCC: new mortgages at +4%. */
export const CCC_MORTGAGE_EXTRA_BP = 400;
export const MARGIN_SPREAD_BP = 300;
/** Arrears accrue at the contract rate + 200 bp. */
export const DEFAULT_INTEREST_BP = 200;
/** Late fee: 5% of the instalment. */
export const LATE_FEE_BP = 500;
export const MISSED_MARK_QUARTERS = 8;
export const MISSED_REPUTATION_HIT = -3;
/** Covenant call: due in 2 quarters. */
export const COVENANT_CALL_QUARTERS = 2;
/** Reputation spread adjustments (GAME_DESIGN §12.1). */
export const REP_HIGH = 80;
export const REP_HIGH_ADJ_BP = -50;
export const REP_LOW = 30;
export const REP_LOW_ADJ_BP = 100;
/** Ex-Banker background: −0.5% on all loans. */
export const EX_BANKER_ADJ_BP = -50;

// ---------------------------------------------------------------- Margin (§8.8)
export const INITIAL_MARGIN_BP = 5000;
export const MAINTENANCE_BP = 3000;
export const MARGIN_RESTORE_BP = 5000;
export const JOBBER_HALF_SPREAD = 0.01;
export const JOBBER_COMMISSION = 0.01;

// ---------------------------------------------------------------- Credit score (§6.3)
export const OUTLOOK_BAND_MILLI = 3000;
export const FRAUD_MARK_POINTS = 10;
export const FRAUD_MARK_QUARTERS = 8;
export const JUDGMENT_POINTS = 5;
export const ASSET_FALL_TRIGGER_BP = 1000;
export const START_RATING: Rating = "BBB";
export const OLD_MONEY_START_RATING: Rating = "AA";
export const START_REPUTATION = 50;
export const HARBOUR_RAT_START_REPUTATION = 40;

// ---------------------------------------------------------------- The Harbourmaster (§7)
export const HM_RATE_QBP = 2500;
export const HM_HARBOUR_RAT_RATE_QBP = 1500;
export const HM_ROLLOVER_STEP_QBP = 500;
export const HM_RATE_CAP_QBP = 4000;
export const HM_CAPACITY_BP = 3000;
export const HM_CAPACITY_MAX: Cents = 300_000;
export const HM_RUNG1_FEE_BP = 1000;
export const HM_DOCTOR_BILL: Cents = 5_000;
export const HM_BROKEN_FINGERS_TURNS = 2;
export const HM_REPOSSESS_CAP_BP = 15_000;
export const HM_FENCE_BP = 5000;
export const HM_ARSON_LEVELS = 2;
export const HM_IN_HIDING_TURNS = 2;
export const HM_PNG_QUARTERS = 8;
export const HM_NOTE_RATE_QBP = 1500;
/**
 * Rung 5 with no buyer (GAME_DESIGN §7.2): the Harbourmaster keeps the debt as a registered
 * note capped at what was owed when you fled + 15%, with no further interest, default
 * interest or late fees. Repay it in one sum at any time; it falls due 4 quarters on.
 */
export const HM_UNSOLD_PREMIUM_BP = 1500;
export const HM_UNSOLD_DUE_QUARTERS = 4;
/** An unsecured MBP or Harbourmaster note unpaid for this many quarter-ends in a row sends the debtor into receivership (§15.1). */
export const UNSECURED_RECEIVERSHIP_MISSES = 3;
export const HM_BODYGUARDS: Cents = 7_500;
export const HM_POLICE: Cents = 20_000;
export const HM_POLICE_SCANDAL = 3;
export const HM_REPORT_BASE_PCT = 40;
export const HM_REPORT_POLICE_PCT = 20;
export const HM_REPORT_REFORMER_PCT = 10;
export const HM_REPORT_POCKET_PCT = -15;
export const HM_REPORT_SCANDAL = 10;
export const HM_VANISH_QUARTERS = 4;
export const HM_PAY_IN_KIND_BP = 6000;
export const HM_FAVOUR_REFUSAL_QBP = 1000;
export const HM_SMUGGLE_PAY_MIN = 150;
export const HM_SMUGGLE_PAY_MAX = 400;
export const HM_SMUGGLE_FINE: Cents = 20_000;
export const HM_SMUGGLE_SEIZED_SCANDAL = 8;
export const HM_SMUGGLE_CAUGHT_SCANDAL = 15;
export const HM_SMUGGLE_SQUARES: readonly number[] = [1, 3];
export const HM_RUNG_NAMES = ["", "A Friendly Word", "The Visit", "Repossession", "Arson", "A Long Walk Off the Pier"] as const;

// ---------------------------------------------------------------- Insolvency (§12, §15)
/** Liquidation / foreclosure auction reserve: 40% of assessed value. */
export const LIQUIDATION_RESERVE_BP = 4000;
export const RESCUE_REPUTATION = 5;
export const CLERKS_RESTART_CASH: Cents = 50_000;
export const CLERKS_RESTART_RATING: Rating = "B";
export const CLERKS_RESTART_REPUTATION = 30;
export const POST_RECEIVERSHIP_RATING: Rating = "CCC";
/** Notices older than this many quarters are dropped. */
export const NOTICE_RETENTION_QUARTERS = 4;

// ---------------------------------------------------------------- Edition 3 (MULTIPLAYER_ECONOMY §2 rules 11–14)

/** "Ask the table": sums in ƒ50 steps from ƒ100; terms of 4 or 8 quarters. */
export const TABLE_STEP_CENTS = 5_000;
export const TABLE_MIN_CENTS = 10_000;
export const TABLE_TERMS: readonly number[] = [4, 8];
/** A pledge may be worth at most twice the sum asked (assessed value). */
export const TABLE_PLEDGE_MAX_X = 2;
/** Bids are whole quarter-points of annual rate. */
export const TABLE_RATE_STEP_BP = 25;
/** Usury: no player charges more than 6% a quarter (24% a year). */
export const USURY_CAP_BP = 2_400;
/** Two missed instalments on an unsecured debt call in the Receiver (it is three before edition 3). */
export const E3_UNSECURED_RECEIVERSHIP_MISSES = 2;
/** Smuggling pays ƒ50–150 (it is ƒ150–400 before edition 3). */
export const E3_HM_SMUGGLE_PAY_MIN = 50;
export const E3_HM_SMUGGLE_PAY_MAX = 150;
/** A white-knight rescue is priced within 75–125% of what it takes (§4 hole 3). */
export const RESCUE_BAND_LO_BP = 7_500;
export const RESCUE_BAND_HI_BP = 12_500;
