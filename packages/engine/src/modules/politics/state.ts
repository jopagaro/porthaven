/**
 * Politics module state (GAME_DESIGN §9, §10.2–10.5, §12; ECONOMY_MATH §8.11, §10.3).
 * Lives at GameState.modules.politics. Plain JSON only: integers for money (cents),
 * rates (bp) and meters; `null` for "none". Only this module writes it; other modules
 * read it through ctx.read("politics") or, better, the query functions exported from
 * ./index (tariffBp, landTaxRateBp, zoningCap, reputationOf, ...).
 */
import type { Cents } from "../../math/money";
import type { UtilityId, WardId } from "../../core/board";
import type { SeatId } from "../../core/types";

export type Trait = "reformer" | "machine" | "populist" | "developer" | "corrupt";

export type InfrastructureProject =
  | "tramExtension"
  | "powerStation"
  | "harbourExpansion"
  | "airshipMast"
  | "grandLibrary"
  | "sewerWorks";

/** What a motion proposes. Every variant is plain JSON. */
export type MotionSpec =
  | { kind: "zoningVariance"; ward: WardId }
  /** New land-tax rate in bp per quarter (50..250 = 0.5%..2.5%). */
  | { kind: "landTax"; rateBp: number }
  /** Holder's petition: tariff change in bp of T (−9000..+3000, non-zero). */
  | { kind: "rateCase"; utility: UtilityId; changeBp: number }
  /** Routine +2.5% a year; tabled automatically; passes unless some seat opposes it. */
  | { kind: "inflationAward"; utility: UtilityId }
  /** Council rate cut: T down by cutBp (1..9000). */
  | { kind: "rateCut"; utility: UtilityId; cutBp: number }
  | { kind: "rateFreeze"; utility: UtilityId }
  /** Extra tax on the operator's profits, 1000..2500 bp, for 4 quarters. */
  | { kind: "windfallLevy"; utility: UtilityId; levyBp: number }
  /** Franchise extension / new territory: usage +20%. */
  | { kind: "franchiseExtension"; utility: UtilityId }
  /** 9 of 13: the city buys every share of the operator at priceBp (8000..10000) of fair value. */
  | { kind: "municipalisation"; utility: UtilityId; priceBp: number }
  | { kind: "infrastructure"; project: InfrastructureProject; ward: WardId | null }
  | { kind: "rentControl"; ward: WardId }
  | { kind: "compulsoryPurchase"; square: number }
  /** Tabled automatically every 12 quarters of a franchise term. */
  | { kind: "franchiseRenewal"; utility: UtilityId }
  | { kind: "franchiseRevocation"; utility: UtilityId }
  /** Stage 1 opens the investigation; stage 2 (automatic, next quarter) decides audit vs cleared. */
  | { kind: "investigation"; target: SeatId; stage: 1 | 2 }
  | { kind: "policeBudget"; direction: 1 | -1 }
  | { kind: "capitalGains" }
  | { kind: "censure"; councillor: string }
  | { kind: "liquorLicense"; ward: WardId }
  | { kind: "publicHoliday" };

export type MotionKind = MotionSpec["kind"];
export type Stance = -1 | 0 | 1;

export interface Bribe {
  seat: SeatId;
  councillor: string;
  /** +1 = for the motion, −1 = against. */
  side: 1 | -1;
  cents: Cents;
}

export interface Motion {
  id: string;
  spec: MotionSpec;
  /** Tabling seat; null for event / automatic motions. */
  sponsor: SeatId | null;
  /** Filing fee + any queue-jumping bid paid (cents). 0 for event motions. */
  bidCents: Cents;
  tabledQuarter: number;
  tabledTurn: number;
  /** Filing order (earliest first among equal bids). */
  seq: number;
  /** Declared stances by seat (a seat that never declared uses its default stance). */
  stances: Partial<Record<SeatId, Stance>>;
  bribes: Bribe[];
  /** PGZ editorial slant (±1 ⇒ moodTerm ±2) and who wrote it. */
  editorial: Stance;
  editorialBy: SeatId | null;
}

export type Vote = "yes" | "no" | "abstain" | "absent";

export interface MotionResult {
  id: string;
  spec: MotionSpec;
  sponsor: SeatId | null;
  quarter: number;
  /** Vote by councillor id. */
  votes: Record<string, Vote>;
  yes: number;
  no: number;
  abstain: number;
  passed: boolean;
  vetoed: boolean;
  /** Probability of passing just before the vote (the market's view). */
  pPassBp: number;
  reason: string;
}

export interface Councillor {
  id: string;
  name: string;
  traits: Trait[];
  /** Ward councillors sit for a ward (1..8); at-large councillors have null. */
  ward: WardId | null;
  /** Seat vacated (resignation) until the by-election at the next sitting. */
  vacant: boolean;
  /** Times censured (twice ⇒ by-election). */
  censures: number;
  /** Influence removed while clock.quarter < censuredUntil. */
  censuredUntil: number;
  /** Lobbying spend, cents, decayed so that the √ term decays 10%/quarter (×0.81). */
  lobby: Partial<Record<SeatId, Cents>>;
  /** Campaign donations, cents, decayed the same way. */
  donations: Partial<Record<SeatId, Cents>>;
  /** One-off disposition points in millipoints (favours ×5, antagonism −10, Party Man +30, ...); ×0.9 per quarter. */
  bonus: Partial<Record<SeatId, number>>;
  /** Mayoral backing donations received (cents) this cycle. */
  backing: Cents;
}

export interface Challenger {
  name: string;
  traits: Trait[];
}

export interface CampaignBook {
  /** Spending by seat for the incumbent, cents. */
  incumbent: Partial<Record<SeatId, Cents>>;
  /** Spending by seat for the challenger, cents. */
  challenger: Partial<Record<SeatId, Cents>>;
}

export interface UtilityPolitics {
  id: UtilityId;
  /** Political tariff multiplier T in bp (10000 = 1.00). */
  tBp: number;
  /** A passed change takes effect from `nextFromQuarter`. */
  nextTBp: number | null;
  nextFromQuarter: number | null;
  /** Windfall levy on the operator's profits (bp) while clock.quarter < levyUntil. */
  levyBp: number;
  levyUntil: number;
  /** No rate cases while clock.quarter < freezeUntil. */
  freezeUntil: number;
  /** The holder may not refile a rate case while clock.quarter < refileFrom. */
  refileFrom: number;
  /** Usage bonus from franchise extensions, bp (each +2000). */
  usageBonusBp: number;
  /** The franchise holder tracked for the current term (to detect changes of hands). */
  holder: string | null;
  /** First quarter of the current 12-quarter franchise term (null: not held). */
  termStart: number | null;
  outagesThisTerm: number;
  /** Σ approved rises this term, bp. */
  rateRiseBpThisTerm: number;
  /** Tender-promised maximum T (bp), or null. */
  promisedCapBp: number | null;
  /**
   * What the current holder paid for the franchise when it came from a tender (cents),
   * or null for a deed bought or traded on the board. Revocation compensation is 60% of
   * list, capped at 60% of this, so a franchise won cheaply can't be revoked for profit.
   */
  compBasisCents: number | null;
  /** Quarter of the last franchise extension (one per 12-quarter term), or null. */
  lastExtensionQuarter: number | null;
  /** Consecutive quarters of skipped upkeep. */
  skipped: number;
  /** True if upkeep was skipped at the last utilities step. */
  skippedLast: boolean;
  /** Holder's standing instruction: skip upkeep at the next utilities step. */
  skipUpkeep: boolean;
  /** Quarter of the last outage, or null. */
  lastOutageQuarter: number | null;
  /** Operator taken into public ownership. */
  municipalised: boolean;
  /** Power Station only: built by the Infrastructure Bill. Always true for the board utilities. */
  built: boolean;
  /** Off-board franchise holder (Power Station). Board utilities use the lot owner. */
  offBoardHolder: string | null;
}

export interface TenderBid {
  seat: SeatId;
  feeCents: Cents;
  /** Promised maximum T for the next term, bp. */
  promisedTBp: number;
  seq: number;
}

export interface Tender {
  utility: UtilityId;
  openedQuarter: number;
  /** Outgoing holder (for the record); compensation is paid when the tender opens. */
  outgoing: string | null;
  bids: TenderBid[];
}

/**
 * A one-off effect meant for another module (seq-numbered). Politics also dispatches
 * the owner's internal action when that module is running: `delivered` says whether
 * that succeeded, so a module that polls the log must skip delivered notices.
 */
export interface Notice {
  seq: number;
  quarter: number;
  turn: number;
  kind:
    | "lviShock" //          { ward, pctBp }                 → property/adjustLvi
    | "crimeShock" //        { ward, delta }                 → events/adjustCrime
    | "priceShock" //        { ticker, pctBp }               → bourse/shock (price)
    | "earningsShock" //     { ticker, pctBp }               → the bourse reads earningsMultBp (no dispatch)
    | "gaol" //              { seat, turns, reason }         → events/sendToGaol
    | "chartersSuspended" // { seat, quarters }              → property/suspendCharters
    | "typhoidScare" //      { utility }
    | "classAction" //       { seat, cents }                 (already paid by politics)
    | "riot" //              { ward }                        (politics-only games)
    | "outage" //            { utility }                     → events/reportOutage
    | "upkeepSkipped" //     { utility }                     → events/reportUpkeepSkipped
    | "publicWorks" //       { cents }                       → bourse/publicWorks
    | "scandalStory" //      { seat }                        → bourse/news
    | "tariff" //            { ticker, multMilli }           → bourse/tariff
    | "windfallLevy" //      { ticker, bp, quarters }        → bourse/windfallLevy
    | "rateFreeze" //        { ticker, quarters }            → bourse/rateFreeze
    | "franchiseExtension" // { ticker, bp }                 → bourse/franchiseExtension
    | "municipalise"; //     { ticker, fairBp }              → bourse/municipalise
  data: Record<string, string | number | null>;
  delivered: boolean;
}

export interface SeatPolitics {
  /** 0..100, public. */
  reputation: number;
  /** 0..100, hidden until 25. */
  scandal: number;
  /** Highest quarter a motion was tabled (one per quarter). */
  lastTabledQuarter: number | null;
  /** Under Investigation while clock.quarter < investigatedUntil. */
  investigatedUntil: number;
  /** Audited while clock.quarter < auditedUntil. */
  auditedUntil: number;
  /** Bourse margin and shorts suspended while clock.quarter < marginSuspendedUntil (scandal 75). */
  marginSuspendedUntil: number;
  /** Indicted: no company-board control votes while clock.quarter < boardBanUntil. */
  boardBanUntil: number;
  /** Indicted: Ward Charters suspended while clock.quarter < chartersSuspendedUntil. */
  chartersSuspendedUntil: number;
  /** Celebrated (commendation) while clock.quarter < celebratedUntil. */
  celebratedUntil: number;
  /** Council influence frozen (in Gaol), set by the events module. */
  frozen: boolean;
  /** May not table motions (Broken Fingers), set by the events module. */
  noTabling: boolean;
  /** A payment was missed this quarter (no +1 reputation at quarter end). */
  missedPayment: boolean;
  /** Undeclared handshake flows reported since the last audit, cents. */
  hiddenFlows: Cents;
  /** Year of the last Mayor's pardon. */
  pardonYear: number | null;
  /** Motions this seat tabled that passed (Kingmaker credential at 3). */
  motionsPassed: number;
  /** Consecutive quarters controlling ≥ 7 councillors at disposition ≥ +30. */
  controlStreak: number;
}

export interface PoliticsState {
  councillors: Councillor[];
  /** Mayor's councillor id. */
  mayor: string | null;
  /** Year the Mayor's veto was last used. */
  vetoYear: number | null;
  /** Challengers for the next election, by councillor id. */
  challengers: Record<string, Challenger>;
  campaign: Record<string, CampaignBook>;

  agenda: Motion[];
  history: MotionResult[];
  motionSeq: number;

  /** Public mood 0..100 (starts 60). */
  mood: number;
  /** Grieving Public while clock.quarter < grievingUntil. */
  grievingUntil: number;
  /** Quarter of the last riot. */
  riotQuarter: number | null;

  /** Land tax per quarter, bp (100 = 1.0%), before the police surcharge. */
  landTaxBp: number;
  /** Police Budget level (−1..+1): crime −level per quarter, land tax +10 bp × level. */
  policeLevel: number;
  capitalGainsTax: boolean;
  /** Zoning variances granted per ward (index ward−1). */
  zoningVariances: number[];
  /** Rent control active while rentControlFrom[w] ≤ quarter < rentControlUntil[w]. */
  rentControlFrom: number[];
  rentControlUntil: number[];
  liquorLicense: boolean[];
  /** Public Holiday: no rent during this (quarter, round). */
  publicHoliday: { quarter: number; round: number } | null;
  /** All wards' rent −30% during this (quarter, round) after an outage. */
  outageRound: { quarter: number; round: number } | null;
  /** Projects built (in order). */
  projects: Array<{ project: InfrastructureProject; ward: WardId | null; quarter: number }>;
  /** Tram fees bonus, bp (+2500 per Tram Extension). */
  tramFeeBonusBp: number;
  /** Earnings multipliers from bills, bp, by ticker (Harbour Expansion: HSL +2000). */
  earningsBonusBp: Record<string, number>;
  /** Public-works spend by quarter (cents), for FSI's linked revenue (ECONOMY_MATH §8.2). */
  publicWorks: Record<string, Cents>;
  /** Editorial already used this quarter (quarter number). */
  editorialQuarter: number | null;

  utilities: Record<UtilityId, UtilityPolitics>;
  tenders: Tender[];

  seats: Partial<Record<SeatId, SeatPolitics>>;
  /** Every bribe ever paid (secret; revealed by the Gazette "Exposes Councillor" card). */
  bribeLog: Array<{ seat: SeatId; councillor: string; cents: Cents; quarter: number }>;

  notices: Notice[];
  noticeSeq: number;

  /** Inbound cursors: banking notices consumed, contracts' cumulative reputation/scandal deltas folded in. */
  inbound: { bankingSeq: number; contractsRep: Record<string, number>; contractsScandal: Record<string, number> };
  /** Last T_expected pushed to the bourse, milli, by ticker (null = none / equal to T). */
  expectedPushed: Record<string, number | null>;

  // ---- Read-only mirrors for other modules (refreshed after every politics action and hook)
  /** The Mayor's leading trait ("reformer" if the Mayor is a Reformer at all), or null. */
  mayorFaction: Trait | null;
  /** City-wide crime change per quarter from the Police Budget (−policeLevel). */
  policeBudgetCrimeDelta: number;
}
