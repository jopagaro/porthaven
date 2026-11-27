/**
 * Macro-cycle constants and per-phase parameters.
 *
 * Sources: GAME_DESIGN §4.1 (cycle table), ECONOMY_MATH §4 (base rate, curve),
 * §6.2 (spreads), §7.2 (liquidity premia), §7.6 (bond dealer spread), §8.1
 * (demand), §8.3 (ERP, g, P/E), §8.4 (σ), §8.11 (utility demand band).
 *
 * Units follow the engine conventions: rates and spreads in integer bp p.a.,
 * multipliers and indices in integer millis (1.000 = 1000), percentages per
 * quarter in bp (1% = 100).
 */
import type { Bp } from "../../math/money";

export const PHASES = ["recovery", "expansion", "boom", "overheating", "contraction", "bust"] as const;
export type MacroPhase = (typeof PHASES)[number];

/** The phase that follows `p` (Bust → Recovery). */
export function nextPhaseOf(p: MacroPhase): MacroPhase {
  return PHASES[(PHASES.indexOf(p) + 1) % PHASES.length]!;
}
export function prevPhaseOf(p: MacroPhase): MacroPhase {
  return PHASES[(PHASES.indexOf(p) + PHASES.length - 1) % PHASES.length]!;
}
export function phaseIndex(p: MacroPhase): number {
  const i = PHASES.indexOf(p);
  if (i < 0) throw new Error(`unknown macro phase ${String(p)}`);
  return i;
}

// ------------------------------------------------------------------ Cycle rules

/** GAME_DESIGN §3.2: the economy starts in Expansion at 4%. */
export const START_PHASE: MacroPhase = "expansion";
export const START_BASE_BP: Bp = 400;
/** The opening quarter is the first quarter of the starting phase. */
export const START_AGE = 1;

/** A phase lasts at least this many quarters before it may advance (§4.1). */
export const MIN_PHASE_QUARTERS = 2;
/** Advance chance per quarter once the minimum is met: 35%, in bp of probability (10000 = certain). */
export const ADVANCE_PROB_BP = 3500;
/** Ministry Memo 14 (Cycle Advisory): ±15% for one quarter. */
export const MEMO_ADVANCE_MOD_BP = 1500;
export const PROB_ONE_BP = 10000;

/** Base-rate rule (ECONOMY_MATH §4.2). */
export const BASE_MIN_BP: Bp = 0;
export const BASE_MAX_BP: Bp = 2000;
export const BASE_STEP_CAP_BP: Bp = 50;
export const BASE_GRID_BP: Bp = 25;
/** Number of points on the base-rate grid (0, 25, ..., 2000). */
export const BASE_GRID_POINTS = BASE_MAX_BP / BASE_GRID_BP + 1; // 81
/** States per phase in the exact distribution: 3 age buckets (1, 2, 3+) × 81 base points. */
export const AGE_AND_BASE_STATES = 3 * BASE_GRID_POINTS;
/** Ministry Memo 1/2 and Market Tip 10 move the rate by one point. */
export const MEMO_RATE_SHOCK_BP: Bp = 100;

/** The curve horizon, in quarters (ECONOMY_MATH §4.3–4.4). */
export const CURVE_HORIZON = 16;
/** TP(n) = 75bp × min(n, 16) / 16. */
export const TERM_PREMIUM_MAX_BP: Bp = 75;
export const TERM_PREMIUM_FULL_QUARTERS = 16;

// ------------------------------------------------------------------ Phase parameters

export interface PhaseParams {
  phase: MacroPhase;
  label: string;
  /** Exchequer base-rate target, bp p.a. */
  targetBp: Bp;
  /** Credit-spread multiplier ("cycleMult"), millis. */
  creditSpreadMilli: number;
  /** Rent multiplier, millis. */
  rentMultMilli: number;
  /** LVI drift per quarter, bp of the index (1.0% = 100). */
  lviDriftBp: number;
  /** Cyclical stock volatility per quarter, bp (5% = 500). */
  sigmaBp: number;
  /** Cyclical sector P/E at the target base rate. */
  sectorPE: number;
  /** Equity risk premium, bp p.a. (may be negative: euphoria). */
  erpBp: number;
  /**
   * Earnings growth g in bp p.a. Defined so that 1/(target + ERP − g) reproduces
   * sectorPE exactly (ECONOMY_MATH §8.3 prints g rounded: 1.67%, 1.89%, 1.33%).
   * Not an integer for three phases; use only in valuation math, never post it.
   */
  gBp: number;
  /** Company revenue demand(phase), millis (§8.1). */
  demandMilli: number;
  /**
   * Trade-cycle factor (HSL revenue in place of demand, Harbourmaster side-job pay), millis.
   * Not specified in the docs: chosen more cyclical than demand(phase), 1.000 in Expansion
   * (the calibration point), and matching the bourse module's values.
   */
  tradeFactorMilli: number;
  /** Regulated-utility demand demandUtil(phase) ∈ [0.97, 1.03], millis (§8.11). */
  demandUtilMilli: number;
  /** MBP bond dealer half-spread, bp of price (§7.6: 0.50%, 1.00% in Bust). */
  bondDealerHalfSpreadBp: number;
}

function phaseRow(r: Omit<PhaseParams, "gBp">): PhaseParams {
  return { ...r, gBp: r.targetBp + r.erpBp - 10000 / r.sectorPE };
}

export const PHASE_PARAMS: Readonly<Record<MacroPhase, PhaseParams>> = {
  recovery: phaseRow({
    phase: "recovery", label: "Recovery", targetBp: 200, creditSpreadMilli: 1200, rentMultMilli: 850,
    lviDriftBp: 50, sigmaBp: 700, sectorPE: 10, erpBp: 1100,
    demandMilli: 900, tradeFactorMilli: 900, demandUtilMilli: 1010, bondDealerHalfSpreadBp: 50,
  }),
  expansion: phaseRow({
    phase: "expansion", label: "Expansion", targetBp: 400, creditSpreadMilli: 1000, rentMultMilli: 1000,
    lviDriftBp: 100, sigmaBp: 500, sectorPE: 12, erpBp: 600,
    demandMilli: 1000, tradeFactorMilli: 1000, demandUtilMilli: 1000, bondDealerHalfSpreadBp: 50,
  }),
  boom: phaseRow({
    phase: "boom", label: "Boom", targetBp: 500, creditSpreadMilli: 900, rentMultMilli: 1200,
    lviDriftBp: 300, sigmaBp: 600, sectorPE: 16, erpBp: 350,
    demandMilli: 1150, tradeFactorMilli: 1200, demandUtilMilli: 980, bondDealerHalfSpreadBp: 50,
  }),
  overheating: phaseRow({
    phase: "overheating", label: "Overheating", targetBp: 900, creditSpreadMilli: 1000, rentMultMilli: 1400,
    lviDriftBp: 200, sigmaBp: 900, sectorPE: 20, erpBp: -100,
    demandMilli: 1250, tradeFactorMilli: 1250, demandUtilMilli: 970, bondDealerHalfSpreadBp: 50,
  }),
  contraction: phaseRow({
    phase: "contraction", label: "Contraction", targetBp: 700, creditSpreadMilli: 1300, rentMultMilli: 900,
    lviDriftBp: -200, sigmaBp: 1000, sectorPE: 9, erpBp: 600,
    demandMilli: 900, tradeFactorMilli: 850, demandUtilMilli: 1020, bondDealerHalfSpreadBp: 50,
  }),
  bust: phaseRow({
    phase: "bust", label: "Bust", targetBp: 300, creditSpreadMilli: 1600, rentMultMilli: 700,
    lviDriftBp: -400, sigmaBp: 1400, sectorPE: 6, erpBp: 1500,
    demandMilli: 750, tradeFactorMilli: 700, demandUtilMilli: 1030, bondDealerHalfSpreadBp: 100,
  }),
};

export function phaseParams(p: MacroPhase): PhaseParams {
  const r = PHASE_PARAMS[p];
  if (!r) throw new Error(`unknown macro phase ${String(p)}`);
  return r;
}

/** Floor on the cyclical earnings yield (ECONOMY_MATH §8.3): PE ≤ 1/3%. */
export const MIN_EARNINGS_YIELD_BP = 300;

/** Cyclical P/E at the live base rate: 1 / max(3%, b + ERP − g) (ECONOMY_MATH §8.3). */
export function cyclicalPE(baseBp: Bp, phase: MacroPhase): number {
  const p = phaseParams(phase);
  const ey = Math.max(MIN_EARNINGS_YIELD_BP, baseBp + p.erpBp - p.gBp);
  return 10000 / ey;
}

/** Utility P/E: 1 / max(4%, b + 3.5% − 1%) (ECONOMY_MATH §8.11). Phase-independent. */
export function utilityPE(baseBp: Bp): number {
  return 10000 / Math.max(400, baseBp + 350 - 100);
}

// ------------------------------------------------------------------ Credit spreads (§6.2, §7.2)

export const RATINGS = ["AAA", "AA", "A", "BBB", "BB", "B", "CCC", "D"] as const;
export type Rating = (typeof RATINGS)[number];

/** Spread p.a. by rating, before the cycle multiplier. D: no lending (null). */
export const RATING_SPREAD_BP: Readonly<Record<Rating, Bp | null>> = {
  AAA: 50,
  AA: 100,
  A: 150,
  BBB: 250,
  BB: 400,
  B: 600,
  CCC: 900,
  D: null,
};

export type IssuerKind = "city" | "corporate" | "player";
export const LIQUIDITY_PREMIUM_BP: Readonly<Record<IssuerKind, Bp>> = { city: 0, corporate: 25, player: 50 };

/** Maturity and rating used for the "corporate bond yield index" signal on the barometer. */
export const CORPORATE_INDEX_QUARTERS = 8;
export const CORPORATE_INDEX_RATING: Rating = "BBB";
