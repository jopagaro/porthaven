/**
 * Politics constants: the exact numbers of GAME_DESIGN §9, §10, §12 and
 * ECONOMY_MATH §8.11 / §10.3. Money in cents, rates in bp, meters as integers.
 */
import type { Cents } from "../../math/money";
import type { UtilityId, WardId } from "../../core/board";
import type { InfrastructureProject, MotionKind, Trait } from "./state";

export const POLITICS_STREAM = "politics";

// ------------------------------------------------------------------ Council (§9.1–9.5)
export const COUNCIL_SIZE = 13;
export const WARD_SEATS = 8;
export const AT_LARGE_SEATS = 5;
export const QUORUM = 7;
export const SUPERMAJORITY = 9; // veto override and municipalisation
export const DISPOSITION_MIN = -50;
export const DISPOSITION_MAX = 50;
/** Disposition decays 10% toward 0 each quarter. The √-terms decay 10% when their spend decays ×0.81. */
export const DECAY_BONUS_NUM = 9;
export const DECAY_BONUS_DEN = 10;
export const DECAY_SPEND_NUM = 81;
export const DECAY_SPEND_DEN = 100;
/** Vote thresholds: Yes if S > 1, No if S < −1. */
export const YES_THRESHOLD = 1;
export const NOISE_SD = 3;
/** 1 vote point per ƒ50 of bribe (×2 for Corrupt). */
export const BRIBE_CENTS_PER_POINT = 5000;
/** The Mayor vetoes a passed motion when his own leaning is below this (one veto per year). */
export const VETO_LEANING = -3;
/** Mayor victory: 7 councillors at disposition ≥ +30 for 2 consecutive quarters (§16.2). */
export const CONTROL_DISPOSITION = 30;
export const CONTROL_SEATS = 7;
export const CONTROL_QUARTERS = 2;
/** Party Man background: one councillor at +30 (§16.3). */
export const PARTY_MAN_BONUS = 30;
export const UNION_MAN_POPULIST_BONUS = 10;
/** Old Money: −10% council influence (applied to lobbying and donation terms). */
export const OLD_MONEY_INFLUENCE_BP = 9000;
export const INVESTIGATION_DISPOSITION = -10;
export const CELEBRATED_DISPOSITION = 5;
/** Mayor's pardon (§8.2): thresholds 60 / 40 read on a 0–100 influence scale = +30 / +20 disposition. */
export const PARDON_DISPOSITION = 30;
export const PARDON_DISPOSITION_PILLAR = 20;
export const PARDON_INFLUENCE_COST = 20;

// ------------------------------------------------------------------ Tabling (§9.4)
export const MIN_REPUTATION_TO_TABLE = 20;
export const AGENDA_PLAYER_CAP = 5;
export const FILING_FEE: Cents = 5_000;
export const FILING_FEE_INFRASTRUCTURE: Cents = 15_000;
export const FILING_FEE_RATE_CASE: Cents = 10_000;
export const EDITORIAL_MOOD_POINTS = 2;
/** A controller of PGZ holds more than half its shares. */
export const PGZ_TICKER = "PGZ";

// ------------------------------------------------------------------ Elections & mood (§9.7)
export const ELECTION_SPEND_SCALE_FLORINS = 600;
export const ELECTION_SPEND_MAX_POINTS = 15;
export const ELECTION_NOISE_SD = 5;
export const TOP_DONOR_BONUS = 15;
export const LANDOWNER_BACKING_POINTS = 10;
/**
 * The landowner's backing counts once they put real money behind a side (not invented
 * in GAME_DESIGN, which gives no amount): ƒ100, so a 1¢ "backing" can't buy ±10 points
 * when ƒ600 of ordinary spending buys only 9.5.
 */
export const LANDOWNER_BACKING_MIN: Cents = 10_000;
export const MOOD_START = 60;
export const MOOD_POPULIST_BELOW = 35;
export const MOOD_RIOT_BELOW = 20;
export const MOOD_INCUMBENT_ABOVE = 75;
export const MOOD_OUTAGE = -5;
export const MOOD_INFRASTRUCTURE = 3;
export const MOOD_LAND_TAX_CUT = 2;
export const MOOD_BOOM = 1;
export const MOOD_PUBLIC_HOLIDAY = 8;
export const MOOD_GRIEVING = -5;
export const GRIEVING_QUARTERS = 2;
export const GRIEVING_POPULIST_BONUS = 2;
/** Mood −2 per 10% of rate rise. */
export const MOOD_PER_10PCT_RISE = -2;

// ------------------------------------------------------------------ Bribery & reputation (§9.8, §12)
export const BRIBE_SCANDAL = 5;
export const BRIBE_SCANDAL_REFORMER = 15;
export const REFORMER_REPORT_CHANCE = 0.3;
export const REPORTED_BRIBE_SCANDAL = 10;
export const EXPOSE_SCANDAL = 10;
export const REPUTATION_START = 50;
export const REPUTATION_START_HARBOUR_RAT = 40;
export const NOTORIOUS_BELOW = 20;
export const PILLAR_ABOVE = 85;
export const REPUTATION_QUARTER_CLEAN = 1;
export const REPUTATION_MISSED_PAYMENT = -3;
export const REPUTATION_CLEARED = 5;
export const COMMEND_REPUTATION = 5;
export const COMMEND_SCANDAL = -10;
export const CELEBRATED_QUARTERS = 2;
export const SCANDAL_VISIBLE = 25;
export const SCANDAL_DECAY = 2;
export const SCANDAL_DECAY_REFORMER_MAYOR = 3;
export const SCANDAL_STORY_REPUTATION = -5;
export const SCANDAL_STORY_REFORMER_DISPOSITION = -10;
export const SCANDAL_INDICTMENT_RESET = 60;
export const INVESTIGATION_SCANDAL = 10;
export const PARDON_SCANDAL = 5;
export const OUTAGE_SCANDAL = 3;
/** Audit fine: 25% of hidden flows, or 10% of net worth if larger. */
export const AUDIT_HIDDEN_BP = 2500;
export const AUDIT_NET_WORTH_BP = 1000;
export const AUDIT_QUARTERS = 1;
export const MARGIN_SUSPEND_QUARTERS = 2;
export const INDICTMENT_QUARTERS = 4;
export const INDICTMENT_GAOL_TURNS = 2;
export const INVESTIGATION_MAX_QUARTERS = 2;
/** Scandal-Prone vice: +50% scandal from every source. */
export const SCANDAL_PRONE_BP = 15000;

// ------------------------------------------------------------------ Taxes and bills (§4.2, §9.6)
export const LAND_TAX_DEFAULT_BP = 100;
export const LAND_TAX_MIN_BP = 50;
export const LAND_TAX_MAX_BP = 250;
export const POLICE_LAND_TAX_BP = 10;
export const CAPITAL_GAINS_BP = 1500;
export const RENT_CONTROL_QUARTERS = 8;
export const RENT_CONTROL_FACTOR_BP = 8000;
export const RENT_CONTROL_LVI_BP = -1000;
export const OUTAGE_RENT_FACTOR_BP = 7000;
export const COMPULSORY_PURCHASE_BP = 11000;
export const MUSIC_HALL_RENT_BP = 15000;
export const TRAM_EXTENSION_FEE_BP = 2500;

export interface ProjectInfo {
  project: InfrastructureProject;
  name: string;
  /** Public spend (cents), funded by city bonds; reported as public-works spend for FSI. */
  spend: Cents;
  needsWard: boolean;
  /** One-off ward LVI shocks (ward, bp). For tramExtension the ward comes from the motion. */
  lvi: Array<{ ward: WardId | null; pctBp: number }>;
}
export const PROJECTS: Record<InfrastructureProject, ProjectInfo> = {
  tramExtension: { project: "tramExtension", name: "Tram Extension", spend: 200_000, needsWard: true, lvi: [{ ward: null, pctBp: 500 }] },
  powerStation: { project: "powerStation", name: "Power Station", spend: 400_000, needsWard: false, lvi: [] },
  harbourExpansion: { project: "harbourExpansion", name: "Harbour Expansion", spend: 300_000, needsWard: false, lvi: [{ ward: 1, pctBp: 1000 }] },
  airshipMast: { project: "airshipMast", name: "Airship Mast", spend: 250_000, needsWard: false, lvi: [{ ward: 8, pctBp: 1000 }] },
  grandLibrary: { project: "grandLibrary", name: "Grand Library", spend: 200_000, needsWard: false, lvi: [{ ward: 6, pctBp: 800 }] },
  sewerWorks: { project: "sewerWorks", name: "Sewer Works", spend: 150_000, needsWard: false, lvi: [] },
};
export const HARBOUR_EXPANSION_HSL_BP = 2000;
export const SEWER_WARDS: readonly WardId[] = [1, 2, 3, 4];

// ------------------------------------------------------------------ Utilities (§10, ECONOMY_MATH §8.11, §10.3)
export const T_ONE_BP = 10_000;
export const RATE_CASE_MAX_RISE_BP = 3000;
export const RATE_CUT_MAX_BP = 9000;
export const INFLATION_AWARD_BP = 250;
export const RATE_FREEZE_QUARTERS = 4;
export const RATE_CASE_REFILE_QUARTERS = 2;
export const WINDFALL_MIN_BP = 1000;
export const WINDFALL_MAX_BP = 2500;
export const WINDFALL_QUARTERS = 4;
export const FRANCHISE_EXTENSION_BP = 2000;
export const MUNICIPAL_MIN_BP = 8000;
export const MUNICIPAL_MAX_BP = 10000;
export const FRANCHISE_TERM_QUARTERS = 12;
export const FRANCHISE_COMPENSATION_BP = 6000;
export const ROYALTY_BP = 2000;
export const UPKEEP_BP = 2500;
export const UPKEEP_MIN: Cents = 1000;
export const OUTAGE_CHANCE_PER_SKIP = 0.15;
export const OUTAGE_GAS_WINTER = 0.05;
export const CLASS_ACTION_PER_BUILDING: Cents = 2500;
export const CLASS_ACTION_CAP: Cents = 100_000;
export const TELEPHONE_MARCH_OF_PROGRESS: Cents = 25;
export const GAS_WINTER_TARIFF_BP = 15000;
/** Usage U = 100 + 0.8 B (ECONOMY_MATH §8.11, canonical over GAME_DESIGN's 5B). */
export const USAGE_BASE = 100;
export const USAGE_PER_B = 0.8;
/** Renewal record: −3 per outage, −1 per 10% of rises, +mood/20. */
export const RENEWAL_PER_OUTAGE = -3;
export const RENEWAL_PER_10PCT_RISE = -1;
export const RENEWAL_MOOD_DIVISOR = 20;

/** Operating-company model for regulated utilities (ECONOMY_MATH §8.11). */
export interface RegulatedParams {
  ticker: string;
  utility: UtilityId;
  k: number;
  v: number;
  F: number;
}
export const REGULATED: readonly RegulatedParams[] = [
  { ticker: "PWW", utility: "waterworks", k: 13.81, v: 0.45, F: 150 },
  { ticker: "GLC", utility: "gasLight", k: 12.88, v: 0.45, F: 150 },
];
export const CORPORATE_TAX_BP = 2000;
export const UTIL_PE_FLOOR = 0.04;
/** PE_util = 1 / max(4%, b + 3.5% − 1%). */
export const UTIL_ERP = 0.035;
export const UTIL_G = 0.01;

// ------------------------------------------------------------------ Trait biases (§9.3)
type Row = Record<Trait, number>;
const row = (reformer: number, machine: number, populist: number, developer: number, corrupt: number): Row => ({
  reformer,
  machine,
  populist,
  developer,
  corrupt,
});

/**
 * Bias rows. The first eleven are GAME_DESIGN §9.3 verbatim; the rest are not in the
 * table and are derived (documented in the module summary): a cut is the negated rise,
 * renewal is the negated revocation, the Police Budget ↓ is the negated ↑, a windfall
 * levy and the Capital Gains Bill read as a tax rise, a franchise extension as an
 * Infrastructure Bill.
 */
export const BIAS = {
  zoningVariance: row(-1, 0, -1, 4, 1),
  landTaxUp: row(2, 1, 3, -3, -1),
  landTaxDown: row(-1, 0, -3, 3, 1),
  rateRise: row(-2, 0, -4, -1, 0),
  infrastructure: row(2, 3, 2, 3, 2),
  rentControl: row(1, -1, 5, -5, -1),
  compulsoryPurchase: row(1, 2, 1, 2, 0),
  franchiseRevocation: row(2, -1, 3, 0, 0),
  investigation: row(4, -2, 2, -1, -4),
  policeUp: row(1, 2, 0, 1, 3),
  censure: row(2, 0, 1, 0, -1),
  // derived
  rateCut: row(2, 0, 4, 1, 0),
  rateFreeze: row(1, 0, 2, 0, 0),
  windfallLevy: row(2, 1, 3, -3, -1),
  municipalisation: row(2, 1, 3, -3, -2),
  franchiseRenewal: row(-2, 1, -3, 0, 0),
  policeDown: row(-1, -2, 0, -1, -3),
  capitalGains: row(2, 1, 3, -3, -1),
  liquorLicense: row(-2, 1, 1, 2, 3),
  publicHoliday: row(0, 1, 4, -2, 1),
} as const;
export type BiasRow = keyof typeof BIAS;

export const TRAITS: readonly Trait[] = ["reformer", "machine", "populist", "developer", "corrupt"];

export const FIRST_NAMES = [
  "Aldous", "Beatrix", "Cornelius", "Dorothea", "Edmund", "Florence", "Gideon", "Harriet", "Ignatius", "Josephine",
  "Lucius", "Mathilda", "Nathaniel", "Octavia", "Percival", "Rosalind", "Silas", "Temperance", "Ulysses", "Winifred",
];
export const SURNAMES = [
  "Ashcombe", "Blackwood", "Crane", "Dunmore", "Ellery", "Fairweather", "Grimsby", "Hollis", "Ingram", "Jessop",
  "Kettering", "Lowther", "Marchbank", "Nettleford", "Oakhurst", "Pemberton", "Quayle", "Ravensworth", "Stroud",
  "Thistlewood", "Underhill", "Vane", "Whitlock", "Yarrow",
];

/** Motion kinds that only the engine (or other modules) may table. */
export const EVENT_ONLY_KINDS: readonly MotionKind[] = ["inflationAward", "franchiseRenewal"];
