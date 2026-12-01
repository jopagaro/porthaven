/**
 * Every number the events module uses, with its source in GAME_DESIGN.
 * Money is integer cents; chances are integer basis points (10000 = 100%);
 * multipliers are integer millis (1000 = ×1.000) unless noted.
 */
import type { Cents } from "../../math/money";

const f = (florins: number): Cents => florins * 100;

// ------------------------------------------------------------------ §8.2 Debtors' Gaol

export const GAOL_SQUARE = 10;
/** Bail: ƒ100, or ƒ200 if the offence was contempt or smuggling. */
export const BAIL: Cents = f(100);
export const BAIL_SERIOUS: Cents = f(200);
/** Serve your time: released after 3 turns (and must then pay bail). */
export const GAOL_MAX_TURNS = 3;
/** Scandal 100 → indictment, Gaol for 2 turns (§12.2). */
export const INDICTMENT_TURNS = 2;

/** §14.2 counsel tiers: fee per case and jail-appeal success chance. */
export interface LawyerTier {
  tier: 0 | 1 | 2 | 3;
  name: string;
  fee: Cents;
  appealBp: number;
}
export const LAWYER_TIERS: readonly LawyerTier[] = [
  { tier: 0, name: "Clerk-at-law", fee: f(50), appealBp: 3000 },
  { tier: 1, name: "Competent Solicitor", fee: f(200), appealBp: 4500 },
  { tier: 2, name: "Barrister", fee: f(500), appealBp: 6000 },
  { tier: 3, name: "King's Counsel", fee: f(1200), appealBp: 7500 },
];
/** The Barrister background gets +20% on top and pays half fees (§14.2). */
export const BARRISTER_APPEAL_BONUS_BP = 2000;
export const BARRISTER_FEE_BP = 5000;

// ------------------------------------------------------------------ §8.3 Infirmary

export const INFIRMARY_BILL: Cents = f(50);
export const FLOWERS_COST: Cents = f(10);
export const FLOWERS_REPUTATION = 1;

// ------------------------------------------------------------------ §8.1 Conditions (default durations)

export const DURATION = {
  injured: { unit: "turns", n: 1 },
  brokenFingers: { unit: "turns", n: 1 },
  inHiding: { unit: "turns", n: 2 },
  inGaol: { unit: "open", n: 0 },
  underInvestigation: { unit: "quarters", n: 2 },
  audited: { unit: "quarters", n: 1 },
  inReceivership: { unit: "open", n: 0 },
  celebrated: { unit: "quarters", n: 2 },
  personaNonGrata: { unit: "quarters", n: 8 },
  marginWatch: { unit: "open", n: 0 },
} as const;
export const GRIEVING_PUBLIC_QUARTERS = 2;
export const GRIEVING_PUBLIC_MOOD = -5;
export const UNDER_INVESTIGATION_DISPOSITION = -10;
export const CELEBRATED_DISPOSITION = 5;
/** Celebrated: Reputation gains ×2 (millis). */
export const CELEBRATED_REP_GAIN_MULT = 2000;

// ------------------------------------------------------------------ §3.5 Taxes on the board

export const ASSESSOR_FLAT: Cents = f(150);
export const ASSESSOR_NET_WORTH_BP = 800;
export const ASSESSOR_AUDIT_PENALTY_BP = 2500;
export const LUXURY_LEVY_FLAT: Cents = f(100);
export const LUXURY_LEVY_PER_TOWER: Cents = f(25);

// ------------------------------------------------------------------ §11.5 Insurance

export const FIRE_PREMIUM_BP = 100; // 1% of building value × (1 + crime/10)
export const FIRE_PAYOUT_BP = 8000; // 80% of rebuild cost
export const RENT_GUARANTEE_PREMIUM_BP = 300; // 3% of the ward's last-quarter rent
export const RENT_GUARANTEE_PAYOUT_BP = 5000; // 50% of lost rent
/** Resolution: a policy always costs at least ƒ1 a quarter (no free cover on tiny rents). */
export const MIN_PREMIUM: Cents = f(1);
export const MUTUAL_AID_PREMIUM: Cents = f(20);
export const DIRECTORS_OFFICERS_PREMIUM: Cents = f(50);
/** D&O halves fines from audits and investigations. */
export const DIRECTORS_OFFICERS_FINE_BP = 5000;

/**
 * Rent a mortgaged deed still earns under the modern mortgage rule (property's
 * MODERN_MORTGAGE_RENT_MILLIS = 500); used only for events' rent estimates
 * (Rent Guarantee premium, a break-in's lost round of rent).
 */
export const MODERN_MORTGAGE_RENT_FACTOR = 0.5;

// ------------------------------------------------------------------ §11.4 Crime

/** Starting crime: Docks 6, Tannery 5, Old Market 4, Foundry 5, Canal 4, University 2, Embassy 1, Crown 1. */
export const CRIME_START: readonly number[] = [6, 5, 4, 5, 4, 2, 1, 1];
export const CRIME_MIN = 0;
export const CRIME_MAX = 10;
/** rent × (1 − crime × 2%). */
export const CRIME_RENT_BP_PER_POINT = 200;
/** Break-ins: crime × 2% per property per quarter. */
export const BREAK_IN_BP_PER_POINT = 200;
/** Paying off the police chief halves the chance of break-ins on your properties. */
export const POLICE_PAYOFF_BREAK_IN_BP = 5000;

// ------------------------------------------------------------------ §11.2 Strikes

export type RentPolicy = "benevolent" | "fair" | "firm" | "gouging";
export const RENT_POLICIES: readonly RentPolicy[] = ["benevolent", "fair", "firm", "gouging"];
/** Rent policy multiplier (millis), §11.1. */
export const RENT_POLICY_MULT: Record<RentPolicy, number> = { benevolent: 800, fair: 1000, firm: 1200, gouging: 1500 };

export type CyclePhase = "recovery" | "expansion" | "boom" | "overheating" | "contraction" | "bust";
export const CYCLE_PHASES: readonly CyclePhase[] = ["recovery", "expansion", "boom", "overheating", "contraction", "bust"];
/** Cycle rent multiplier (millis), §4.1. */
export const CYCLE_RENT_MULT: Record<CyclePhase, number> = {
  recovery: 850,
  expansion: 1000,
  boom: 1200,
  overheating: 1400,
  contraction: 900,
  bust: 700,
};
/** Wage index (millis), §11.2. */
export const WAGE_INDEX: Record<CyclePhase, number> = {
  recovery: 900,
  expansion: 1000,
  boom: 1100,
  overheating: 1150,
  contraction: 950,
  bust: 800,
};
/** strikeChance = max(0, burden − 1.1) × 60% + 25% if the ward had an outage this quarter. */
export const STRIKE_BURDEN_THRESHOLD = 1100; // millis
export const STRIKE_SLOPE_BP_PER_MILLI = 6; // 60% per 1.000 of burden = 6 bp per milli
export const STRIKE_OUTAGE_BP = 2500;
export const STRIKE_MOOD = -3;
export const CONCEDE_QUARTERS = 4;
export const CONCEDE_REPUTATION = 2;
export const STRIKEBREAKERS_COST: Cents = f(150);
export const STRIKEBREAKERS_SUCCESS_BP = 5000;
export const STRIKEBREAKERS_SCANDAL = 5;
export const STRIKEBREAKERS_MOOD = -3;
/** Edition 3: the Police Budget cannot take a ward below this crime level (docs/MAYORALTY.md §6 row 3). */
export const POLICE_CRIME_FLOOR = 2;

// ------------------------------------------------------------------ §11.6 Disasters, §9.7 riots

export const DISASTER_BASE_BP = 800;
export const DISASTER_PER_BLIGHTED_WARD_BP = 400;
export const HARBOUR_FIRE_WARDS: readonly number[] = [1, 5];
export const HARBOUR_FIRE_LOSS_BP = 3000;
export const HARBOUR_FIRE_HSL_BP = -1500;
export const FLOOD_WARDS: readonly number[] = [5, 1];
export const FLOOD_LOSS_BP = 2500;
export const FLOOD_RENT_MULT_BP = 5000;
export const TRAM_DERAILMENT_PTC_BP = -1000;
export const INFLUENZA_BILL: Cents = f(25);
export const INFLUENZA_MOOD = -2;
export const RIOT_MOOD_THRESHOLD = 20;
/** Default public mood if politics publishes none (§9.7 starts at 60). */
export const DEFAULT_MOOD = 60;

// ------------------------------------------------------------------ §17 card amounts

export const HOUSING_SUBSIDY_PER_LEVEL: Cents = f(25);
export const LUXURY_SURCHARGE_PER_TOWER: Cents = f(50);
export const TENDER_PAYMENT: Cents = f(150);
export const TENDER_QUARTERS = 4;
export const REQUISITION_BP = 11000;
export const CLERICAL_ERROR: Cents = f(100);
export const CLERICAL_QUARTERS = 4;
export const CYCLE_ADVISORY_BP = 1500;
export const BASE_RATE_CARD_BP = 100;
export const CENSUS_LVI_BP = 500;
export const COMMENDATION_REPUTATION = 5;
export const COMMENDATION_SCANDAL = -10;
export const EXPOSE_SCANDAL = 10;

// ------------------------------------------------------------------ §5.6 / §17.3 Market Tips

export const TIP_TRUE_BP = 7000;
export const TIP_TRUE_SPECULATOR_BP = 8000;
export const TIP_TRUE_HARBOURMASTER_BP = 6000;
export const TIP_PGZ_CONTROL_BONUS_BP = 500;
export const TIP_RAID_CRASH_BP = 3000;

/** Default base rate if macro publishes none (§3.2: 4%). */
export const DEFAULT_BASE_RATE_BP = 400;
/** How many quarterly Gazette editions to keep in state. */
export const EDITIONS_KEPT = 8;
/** Effects older than this many quarters are pruned from the outbox. */
export const EFFECTS_KEPT_QUARTERS = 2;
