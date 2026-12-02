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
  // edition 3 (docs/MAYORALTY.md §2.4)
  noConfidence: row(1, -3, 2, 0, -1),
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

// ------------------------------------------------------------------ The Mayoralty (edition 3, docs/MAYORALTY.md §2, §4.5)
/** Seven votes of thirteen elect a player Mayor. */
export const MAYOR_SEATS_TO_WIN = 7;
/** A councillor votes for the player he favours most at this score or more (mood 35–75). */
export const MAYOR_VOTE_BAR = 10;
/** The bar above mood 75, below 35 and below 20. */
export const MAYOR_VOTE_BAR_CONTENT = 15;
export const MAYOR_VOTE_BAR_UNHAPPY = 5;
export const MAYOR_VOTE_BAR_RIOTOUS = 0;
/** Standing for Mayor: Reputation 20 or more at the start of the quarter. */
export const MAYOR_MIN_REPUTATION = 20;
/** Players first stand for Mayor at the Q8 election; the Q4 election is the council's own (§2.3). */
export const PLAYERS_FIRST_STAND_QUARTER = 8;
/** The Gazette's endorsement: +5 election score with one at-large councillor of the chair's choosing (§4.3, 1 December). */
export const ENDORSEMENT_POINTS = 5;
/** The Crown Club: +5 election score with one at-large councillor this quarter. */
export const CLUB_POINTS = 7;
/** Motion of No Confidence: 3 councillors at +20 table it; fee ƒ150; 2 quarters' lock after a vote. */
export const NO_CONFIDENCE_SEATS = 3;
/** No Motion of No Confidence before quarter 8, when players first stand (§2.4). */
export const NO_CONFIDENCE_FROM_QUARTER = 8;
export const NO_CONFIDENCE_DISPOSITION = 20;
export const FILING_FEE_NO_CONFIDENCE: Cents = 15_000;
export const NO_CONFIDENCE_LOCK_QUARTERS = 2;
/** No Confidence mood term: (75 − mood) / 10, and −1 more above mood 75. */
export const NO_CONFIDENCE_MOOD_CENTRE = 75;
/** Lobbying + donations + Mayoral backing: at most ƒ200 per councillor, per player, per quarter. */
export const COUNCILLOR_SPEND_CAP: Cents = 20_000;
/** The top-donor bonus goes only to a gift of ƒ100 or more. */
export const TOP_DONOR_MIN: Cents = 10_000;
/** Bribe scandal: +5 (+15 to a Reformer) for each ƒ250 or part of it. */
export const BRIBE_SCANDAL_STEP: Cents = 25_000;
/** A Ward Charter's nominee who wins the seat starts at +15 toward his nominator. */
export const NOMINEE_BONUS = 15;

// ------------------------------------------------------------------ Edition 3: the chairs, the telephone, mood and crises (§2.7–2.8, §4)
/** New rolls of edition 3 (lock-outs, deferred upkeep, exposure) draw from their own stream. */
export const MAYORALTY_STREAM = "mayoralty";
/** The company each lever belongs to. */
export const LEVER_TICKERS = ["PGZ", "PWW", "GLC", "PTC", "FSI", "HSL", "MBP", "CHR"] as const;
/** The operating company of each regulated utility (its chair may defer upkeep and petition rate cases). */
export const OPERATOR_UTILITY: Readonly<Record<string, "waterworks" | "gasLight">> = { PWW: "waterworks", GLC: "gasLight" };
/** The employers' wards: the Foundry Quarter (FSI) and the Docks (HSL). */
export const EMPLOYER_WARD: Readonly<Record<string, WardId>> = { FSI: 4, HSL: 1 };
/** Gazette story: the rival's Reputation −5; once per rival per 4 quarters. */
export const STORY_REPUTATION = -5;
export const STORY_EVERY_QUARTERS = 4;
/** Deferred upkeep: 30% outage in the ward; the chair's Reputation −3 if it comes. */
export const DEFER_OUTAGE_CHANCE = 0.3;
export const DEFER_OUTAGE_REPUTATION = -3;
/** Free fares: mood +2, Populists +5 toward the chair. */
export const FREE_FARES_MOOD = 2;
export const FREE_FARES_POPULIST = 5;
/** Lock-out: 50% the men strike; mood −3; Developers +3 toward the chair. */
export const LOCKOUT_STRIKE_CHANCE = 0.5;
export const LOCKOUT_MOOD = -3;
export const LOCKOUT_DEVELOPER = 3;
/** Settling the ward's tenants' strike: ƒ100 of company cash; mood +3; Reputation +2; Populists +5. */
export const SETTLE_COST: Cents = 10_000;
export const SETTLE_MOOD = 3;
export const SETTLE_REPUTATION = 2;
export const SETTLE_POPULIST = 5;
/** Underwriting: +2 on the bill from Machine and Developer councillors; 2% fee; Machine +5 if it passes. */
export const UNDERWRITE_POINTS = 2;
export const UNDERWRITE_FEE_BP = 200;
export const UNDERWRITE_MACHINE = 5;

/** The telephone: cost, the fixed chance it comes out, and the scandal if it does. */
export const DARK_COST: Readonly<Record<"strike" | "arson" | "police", Cents>> = { strike: 10_000, arson: 20_000, police: 15_000 };
export const DARK_EXPOSURE: Readonly<Record<"strike" | "arson" | "police", number>> = { strike: 0.25, arson: 0.35, police: 0.15 };
export const DARK_SCANDAL: Readonly<Record<"strike" | "arson" | "police", number>> = { strike: 10, arson: 20, police: 15 };
/** A stirred ward's strike chance +40 points at this quarter-end. */
export const STIR_STRIKE_BP = 4000;
/** An exposed arsonist upheld at the second Investigation vote: the Gaol, 2 turns. */
export const ARSON_GAOL_TURNS = 2;

/** Mood comes a twentieth of the way back to 60 at each quarter-end. */
export const MOOD_CENTRE = 60;
export const MOOD_PULL_DIVISOR = 20;
/** Each chartered ward on Gouging −1 a quarter, on Benevolent +1. */
export const MOOD_GOUGING = -1;
export const MOOD_BENEVOLENT = 1;
/** Hard Times by the business cycle, at each quarter-end. */
export const HARD_TIMES: Readonly<Record<string, number>> = { recovery: -2, contraction: -3, bust: -6 };
/** A tenants' strike that runs to its end: the charter holder −3 with every Populist. */
export const STRIKE_RAN_POPULIST = -3;
/** The Relief Bill: the city pays half the uninsured rebuild; mood +3 if passed, −2 if refused. */
export const RELIEF_SHARE_BP = 5000;
export const RELIEF_MIN_LEVELS = 2;
export const RELIEF_INSTALMENTS = 2;
export const MOOD_RELIEF_PASSED = 3;
export const MOOD_RELIEF_REFUSED = -2;
/** A crime wave: declared at crime 8 or more, over below 6. */
export const CRIME_WAVE_AT = 8;
export const CRIME_WAVE_ENDS_BELOW = 6;
/** The credit an adopted automatic motion earns its sponsor if it passes, by trait. */
export const ADOPTED_CREDIT: Readonly<Partial<Record<string, Partial<Record<Trait, number>>>>> = {
  rentControl: { populist: 5 },
  reliefBill: { populist: 5, machine: 5 },
  policeBudget: { machine: 5, corrupt: 5 },
};
