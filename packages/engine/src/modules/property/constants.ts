/**
 * Property rule constants, straight from GAME_DESIGN §2–3, §4.1, §11 and
 * ECONOMY_MATH §5, §10, §12. Multipliers are integer millis; percentages are bp.
 */
import type { Cents } from "../../math/money";
import type { CyclePhase, RentPolicy } from "./state";

// ------------------------------------------------------------------ Macro cycle (GAME_DESIGN §4.1)

export const CYCLE_PHASES: readonly CyclePhase[] = ["recovery", "expansion", "boom", "overheating", "contraction", "bust"];

/** Rent multiplier and LVI drift per quarter (bp of percent) by phase. */
export const CYCLE_EFFECTS: Record<CyclePhase, { rentMillis: number; lviDriftBp: number }> = {
  recovery: { rentMillis: 850, lviDriftBp: 50 },
  expansion: { rentMillis: 1000, lviDriftBp: 100 },
  boom: { rentMillis: 1200, lviDriftBp: 300 },
  overheating: { rentMillis: 1400, lviDriftBp: 200 },
  contraction: { rentMillis: 900, lviDriftBp: -200 },
  bust: { rentMillis: 700, lviDriftBp: -400 },
};
export const DEFAULT_PHASE: CyclePhase = "expansion";
/** Base rate at the start (GAME_DESIGN §3.2), used when macro exposes none. */
export const DEFAULT_BASE_RATE_BP = 400;

// ------------------------------------------------------------------ Rent policy (§11.1)

export const RENT_POLICIES: readonly RentPolicy[] = ["benevolent", "fair", "firm", "gouging"];
export const RENT_POLICY_MILLIS: Record<RentPolicy, number> = { benevolent: 800, fair: 1000, firm: 1200, gouging: 1500 };

// ------------------------------------------------------------------ Crime (§11.4; events owns the crime index)

/** rent × (1 − 0.02 × crime) → millis lost per crime point. */
export const CRIME_RENT_MILLIS_PER_POINT = 20;

// ------------------------------------------------------------------ LVI (§2.4)

export const LVI_START = 1000;
export const LVI_MIN = 400;
export const LVI_MAX = 2500;
/** +1.0% per new building level this quarter, at most 5 levels counted. */
export const LVI_PER_NEW_LEVEL_BP = 100;
export const LVI_NEW_LEVEL_CAP = 5;
/** −3.0% per foreclosure this quarter. */
export const LVI_PER_FORECLOSURE_BP = 300;
/** −0.3% per crime point. */
export const LVI_PER_CRIME_BP = 30;
/** −4.0% while Blighted. */
export const LVI_BLIGHT_BP = 400;
/** Blighted when LVI < 0.70 or ≥ 2 foreclosures within 4 quarters. */
export const BLIGHT_LVI_BELOW = 700;
export const BLIGHT_FORECLOSURES = 2;
export const BLIGHT_WINDOW_QUARTERS = 4;
/** Gentrified when LVI > 1.50. */
export const GENTRIFY_LVI_ABOVE = 1500;
export const BLIGHT_RENT_MILLIS = 850;
export const GENTRIFIED_RENT_MILLIS = 1100;

// ------------------------------------------------------------------ Council levers (§9.6; politics owns them)

/** Rent Control: rents ×0.80 (and policy capped at Fair). */
export const RENT_CONTROL_MILLIS = 800;
/** Default land tax: 1.0% of assessed value per quarter. */
export const DEFAULT_LAND_TAX_BP = 100;
/** Police Budget: land tax +0.1% per level. */
export const POLICE_LAND_TAX_BP = 10;
/** Utility outage: every ward's rent −30% for one round (§10.3). */
export const OUTAGE_RENT_MILLIS = 700;

// ------------------------------------------------------------------ Mortgages (§6.1, ECONOMY_MATH §5)

/** Mortgage rate = base + 200 bp, floating (reset each quarter). */
export const MORTGAGE_SPREAD_BP = 200;
/** Modern rule: a mortgaged deed earns 50% rent; classic: none. */
export const MODERN_MORTGAGE_RENT_MILLIS = 500;
/** Missed payments: arrears accrue at contract rate + 200 bp, late fee 5% of the instalment. */
export const DEFAULT_INTEREST_BP = 200;
export const LATE_FEE_BP = 500;
/** Two consecutive misses on a secured loan → automatic foreclosure. */
export const FORECLOSE_AFTER_MISSES = 2;
/** τ is stored in parts per million. */
export const PPM = 1_000_000;

// ------------------------------------------------------------------ Auctions (§3.4, ECONOMY_MATH §12.2)

export const AUCTION_OPENING_BP = 5000;
export const AUCTION_INCREMENT: Cents = 1000;
export const LIQUIDATION_RESERVE_BP = 4000;
/** AI valuation multipliers: completes own charter ×1.6, blocks a rival's ×1.3; stops at 60% of cash. */
export const AI_COMPLETES_CHARTER = 1.6;
export const AI_BLOCKS_RIVAL = 1.3;
export const AI_CASH_CAP = 0.6;
export const AI_CASH_SCALE = 3;
/**
 * personalityMult for the §16.4 rivals (matched case-insensitively against the
 * seat's `personality`, by any word of the name). Unknown or null → 1.0.
 */
export const PERSONALITY_BID_MULT: Record<string, number> = {
  ashgrove: 1.3, // land hoarder
  vell: 0.9, // value investor, hates debt
  corran: 1.15, // speculator
  brask: 1.0, // political
  hollis: 0.8, // conservative bond-buyer
  sol: 1.0, // litigator
  marchetti: 1.0, // utility collector (utilities ×1.4 below)
};
export const MARCHETTI_UTILITY_MULT = 1.4;

// ------------------------------------------------------------------ Building (§2.3, §16.3)

export const SELF_MADE_DISCOUNT_BP = 2500;

// ------------------------------------------------------------------ Utilities (ECONOMY_MATH §10.3)

/** Usage U = 100 + 0.8 B, stored ×10: U10 = 1000 + 8 B. */
export const USAGE_BASE_X10 = 1000;
export const USAGE_PER_WEIGHT_X10 = 8;
/** The franchise holder's royalty: 20% of usage revenue. */
export const ROYALTY_BP = 2000;
export const UTILITY_FEE_DICE_MULT = 4;
/** Gas & Light ×1.5 in Q4 (winter). */
export const GAS_WINTER_MILLIS = 1500;
/** Telephone tariff +ƒ0.25 per year ("the march of progress"). */
export const TELEPHONE_TARIFF_STEP: Cents = 25;

/** Government land sale: reserve on a city-held deed, as a share of assessed value (§3.4). */
export const LAND_SALE_CITY_RESERVE_BP = 11000;
