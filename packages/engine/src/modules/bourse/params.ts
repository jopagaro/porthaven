/**
 * Bourse constants (ECONOMY_MATH §7, §8; GAME_DESIGN §5). Money in cents, rates in bp.
 */
import type { Cents } from "../../math/money";
import type { Ticker } from "../../core/types";

// ------------------------------------------------------------------ Fixed-point scales used in state

/** Share prices are stored as integer 1e-4 cents (a ƒ50 share = 50_000_000). */
export const PX = 10_000;
/** Log quantities (impact, crowd drift) are stored as integer 1e-9 log units. */
export const LOG = 1_000_000_000;

// ------------------------------------------------------------------ Macro phases (GAME_DESIGN §4.1, ECONOMY_MATH §8.1–8.3)

export const PHASES = ["recovery", "expansion", "boom", "overheating", "contraction", "bust"] as const;
export type Phase = (typeof PHASES)[number];

export interface PhaseParams {
  /** Base-rate target, bp. */
  targetBp: number;
  /** Equity risk premium, bp. */
  erpBp: number;
  /** P/E at the target rate (g is derived so this is exact). */
  peAtTarget: number;
  /** Demand multiplier for cyclical revenue (§8.1). */
  demand: number;
  /** Utility demand (§8.11): people heat homes in a bust. */
  demandUtil: number;
  /** Trade factor for HSL (replaces demand). */
  tradeFactor: number;
  /** Stock σ per quarter (log). */
  sigma: number;
  /** Credit spread multiplier. */
  spreadMult: number;
}

export const PHASE_PARAMS: Record<Phase, PhaseParams> = {
  recovery: { targetBp: 200, erpBp: 1100, peAtTarget: 10, demand: 0.9, demandUtil: 1.01, tradeFactor: 0.9, sigma: 0.07, spreadMult: 1.2 },
  expansion: { targetBp: 400, erpBp: 600, peAtTarget: 12, demand: 1.0, demandUtil: 1.0, tradeFactor: 1.0, sigma: 0.05, spreadMult: 1.0 },
  boom: { targetBp: 500, erpBp: 350, peAtTarget: 16, demand: 1.15, demandUtil: 0.98, tradeFactor: 1.2, sigma: 0.06, spreadMult: 0.9 },
  overheating: { targetBp: 900, erpBp: -100, peAtTarget: 20, demand: 1.25, demandUtil: 0.97, tradeFactor: 1.25, sigma: 0.09, spreadMult: 1.0 },
  contraction: { targetBp: 700, erpBp: 600, peAtTarget: 9, demand: 0.9, demandUtil: 1.02, tradeFactor: 0.85, sigma: 0.1, spreadMult: 1.3 },
  bust: { targetBp: 300, erpBp: 1500, peAtTarget: 6, demand: 0.75, demandUtil: 1.03, tradeFactor: 0.7, sigma: 0.14, spreadMult: 1.6 },
};

/** Long-run growth g(phase) as a fraction, derived so PE(target b) is exactly the table's P/E. */
export function growthOf(p: Phase): number {
  const x = PHASE_PARAMS[p];
  return x.targetBp / 10000 + x.erpBp / 10000 - 1 / x.peAtTarget;
}

// ------------------------------------------------------------------ Valuation (§8.3, §8.11)

export const PE_FLOOR_YIELD = 0.03;
export const PE_UTIL_FLOOR_YIELD = 0.04;
export const UTIL_ERP = 0.035;
export const UTIL_G = 0.01;
export const SIGMA_UTIL = 0.025;
export const MIN_FAIR_CENTS: Cents = 100;

// ------------------------------------------------------------------ Company P&L (§8.1–8.2, §8.11)

export const CORPORATE_TAX = 0.2;
export const DEFAULT_PAYOUT_BP = 4000;
export const DIVIDEND_CASH_BUFFER: Cents = 50_000; // ƒ500
export const COMPANY_STARTING_CASH: Cents = 200_000; // ƒ2,000 paid-in capital (from the public)
export const COMPANY_LOAN_SPREAD_BP = 400;
export const COMPANY_RESERVE: Cents = 100_000; // keeps ƒ1,000 before repaying MBP loans

export type CyclicalDriver = "PTC" | "FSI" | "HSL" | "MBP" | "PGZ" | "CHR";

export interface CyclicalParams {
  model: "cyclical";
  /** H in cents. */
  H: Cents;
  v: number;
  /** F in cents. */
  F: Cents;
}
export interface UtilityParams {
  model: "utility";
  /** k (ƒ per usage unit at T = 1). */
  k: number;
  v: number;
  F: Cents;
  /** GLC winter bonus: revenue ×1.5 and costs ×1.2 in Q4. */
  winter: boolean;
}

export const COMPANY_PARAMS: Record<string, CyclicalParams | UtilityParams> = {
  PTC: { model: "cyclical", H: 116_800, v: 0.35, F: 15_000 },
  PWW: { model: "utility", k: 13.81, v: 0.45, F: 15_000, winter: false },
  GLC: { model: "utility", k: 12.88, v: 0.45, F: 15_000, winter: true },
  FSI: { model: "cyclical", H: 163_500, v: 0.55, F: 15_000 },
  HSL: { model: "cyclical", H: 141_800, v: 0.4, F: 20_000 },
  MBP: { model: "cyclical", H: 151_600, v: 0.3, F: 15_000 },
  PGZ: { model: "cyclical", H: 100_500, v: 0.4, F: 10_000 },
  CHR: { model: "cyclical", H: 177_700, v: 0.35, F: 15_000 },
};

/** PGZ linked revenue. */
export const PGZ_PER_SCANDAL: Cents = 8_000;
export const PGZ_PER_BIG_MOVER: Cents = 3_000;
/** A "big mover" is a stock whose P_ref moved by at least this much (log) over the quarter. */
export const BIG_MOVER_LOG = 0.075;
export const PTC_PER_TRAM_LANDING: Cents = 4_000;

// ------------------------------------------------------------------ Price dynamics (§8.4)

export const KAPPA = 0.25;
export const CROWD_RHO = 0.8;
export const CROWD_CAP = 0.6;
export const ETA_MEAN = 1.4;
export const ETA_DISPERSION = 1.0;
export const TEMP_DECAY = 0.5;
export const PERMANENT_SHARE = 0.25;

// ------------------------------------------------------------------ Trading (§8.5)

export const HALF_SPREAD = 0.01;
export const COMMISSION = 0.01;
export const OPENING_BELL_CAP: Cents = 50_000; // ƒ500 per seat at listing prices

// ------------------------------------------------------------------ Margin & shorts (§8.8–8.9, GAME_DESIGN §5.5)

export const INITIAL_MARGIN = 0.5;
export const MAINTENANCE_BP = 3000;
export const MARGIN_SPREAD_BP = 300;
export const SHORT_COLLATERAL = 1.5;
export const SHORT_FEE_PER_QUARTER = 0.015;
export const RECALL_CHANCE = 0.1;

// ------------------------------------------------------------------ Unlocks (GAME_DESIGN §5.5)

export const UNLOCK = { equities: 1, margin: 1, playerBonds: 3, shorts: 5, ipo: 5, takeovers: 5 } as const;

// ------------------------------------------------------------------ IPO & takeovers (§8.10, GAME_DESIGN §5.5)

export const IPO_SHARES = 500;
export const IPO_FILING_FEE: Cents = 20_000;
export const IPO_UNDERWRITING = 0.05;
export const IPO_MIN_REPUTATION = 40;
export const IPO_MIN_FLOAT_BP = 2000;
export const IPO_MAX_FLOAT_BP = 10000;
export const IPO_REOFFER_DISCOUNT = 0.9;
export const TAKEOVER_PREMIUM = 1.1;
export const POISON_PILL_SHARES = 100;
export const SQUEEZE_OUT_BP = 9000;
export const INJUNCTION_COST: Cents = 10_000; // ƒ100 court filing fee (exact claim, GAME_DESIGN §14.1)
export const COUNTER_BID_STEP = 1.05;
export const CONTROL_BP = 5000;
export const WORKING_CONTROL_BP = 2000;

// ------------------------------------------------------------------ Bonds (§7)

export const BOND_FACE: Cents = 10_000;
export const BOND_MIN_N = 4;
export const BOND_MAX_N = 16;
export const UNDERWRITING_FEE = 0.02;
export const DEALER_HALF_SPREAD = 0.005;
export const DEALER_HALF_SPREAD_BUST = 0.01;
export const SIZE_FREE_FACE: Cents = 200_000; // ƒ2,000
export const SIZE_STEP_FACE: Cents = 100_000; // ƒ1,000
export const SIZE_STEP_PENALTY = 0.005;
export const LIQUIDITY_PREMIUM_BP = { city: 0, corporate: 25, player: 50 } as const;
export const PLAYER_BOND_CAP = 0.5;
export const CITY_SERIES_TENORS = [4, 8, 16] as const;
export const CITY_SERIES_UNITS = 1000;
export const DEFAULT_RECOVERY_BP = 4000;

export const RATINGS = ["AAA", "AA", "A", "BBB", "BB", "B", "CCC", "D"] as const;
export type Rating = (typeof RATINGS)[number];
export const RATING_SPREAD_BP: Record<Rating, number> = {
  AAA: 50,
  AA: 100,
  A: 150,
  BBB: 250,
  BB: 400,
  B: 600,
  CCC: 900,
  D: 1500,
};
/** Bond market open at BB or better (§6.3). */
export function bondMarketOpen(r: Rating): boolean {
  return RATINGS.indexOf(r) <= RATINGS.indexOf("BB");
}

// ------------------------------------------------------------------ Term premium (§4.4)

export const TERM_PREMIUM_BP = 75;
export const PHASE_ADVANCE_P = 0.35;
export const MIN_PHASE_AGE = 2;
export const RATE_STEP_BP = 50;

// ------------------------------------------------------------------ Rumours, Commission, tips (§8.12, GAME_DESIGN §5.6, §17.3)

export const RUMOUR_COST: Cents = 10_000;
export const RUMOUR_COST_PGZ: Cents = 5_000;
export const RUMOUR_BELIEF = 0.7;
export const RUMOUR_BELIEF_PGZ = 0.85;
export const RUMOUR_DRIFT = 0.08;
export const RUMOUR_DISPERSION = 0.5;
export const RUMOUR_SCANDAL = 3;
export const COMMISSION_WINDOW_TURNS = 8;
export const COMMISSION_BASE = 0.05;
export const COMMISSION_CAP = 0.6;
export const COMMISSION_RUMOUR = 0.15;
export const COMMISSION_PGZ = 0.1;
export const COMMISSION_FINE = 0.5;
export const COMMISSION_SCANDAL = 10;
export const REPORT_COST: Cents = 5_000;
export const INSIDER_QTY = 50;
export const INSIDER_CHANCE = 0.1;
export const INSIDER_SCANDAL = 5;
export const TIP_TRUE = 0.7;
export const TIP_TRUE_SPECULATOR = 0.8;
export const TIP_TRUE_HARBOURMASTER = 0.6;
export const TIP_PGZ_BONUS = 0.05;
export const MINORITY_OPPRESSION_REP = -2;

export interface TipCard {
  id: number;
  text: string;
  /** 'earnings' = next quarter EBT surprise; 'shock' = price shock at next quarter end. */
  effect: "earnings" | "shock" | "takeover" | "macro" | "shortInfo" | "harbourmaster";
  ticker: Ticker | null;
  bp: number;
}

export const TIP_DECK: readonly TipCard[] = [
  { id: 1, text: "PTC ridership will beat forecast.", effect: "earnings", ticker: "PTC", bp: 2500 },
  { id: 2, text: "A pipe audit is coming at the Waterworks.", effect: "earnings", ticker: "PWW", bp: -2000 },
  { id: 3, text: "GLC directors are quietly selling.", effect: "earnings", ticker: "GLC", bp: -1500 },
  { id: 4, text: "FSI is about to land a big order.", effect: "earnings", ticker: "FSI", bp: 3000 },
  { id: 5, text: "HSL has unreported hull losses.", effect: "earnings", ticker: "HSL", bp: -2500 },
  { id: 6, text: "MBP is sitting on bad loans.", effect: "earnings", ticker: "MBP", bp: -2000 },
  { id: 7, text: "PGZ circulation is surging.", effect: "earnings", ticker: "PGZ", bp: 2000 },
  { id: 8, text: "CHR's land bank will be revalued upward.", effect: "earnings", ticker: "CHR", bp: 2000 },
  { id: 9, text: "A takeover bid for {T} is being prepared.", effect: "takeover", ticker: null, bp: 1500 },
  { id: 10, text: "The Exchequer will surprise markets next quarter.", effect: "macro", ticker: null, bp: 100 },
  { id: 11, text: "Someone at this table is short {T}.", effect: "shortInfo", ticker: null, bp: 0 },
  { id: 12, text: "The Harbourmaster is buying {T} with dirty money.", effect: "harbourmaster", ticker: null, bp: 1000 },
];
export const HARBOURMASTER_CRASH_CHANCE = 0.3;
export const HARBOURMASTER_CRASH_BP = -2500;
