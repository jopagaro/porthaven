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
  | { kind: "publicHoliday" }
  /** Edition 3 (the Mayoralty): a player with 3 councillors at +20 calls a snap election of a Mayor. */
  | { kind: "noConfidence" }
  /**
   * Edition 3 (§4.2): tabled by the council after a disaster or riot. The city pays half the
   * uninsured rebuild of the levels lost in `quarter` (`cents` in all) and recovers it from every
   * landowner by assessed value, half at each of the next two quarter-ends.
   */
  | { kind: "reliefBill"; quarter: number; wards: WardId[]; cents: Cents };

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
  /**
   * Edition 3 (§4.2): tabled by the council in answer to a crisis. Heard with the event motions;
   * any player may adopt it (become its sponsor) for the filing fee. Absent otherwise.
   */
  auto?: CrisisKind;
  /** Edition 3: an Investigation's second vote names its first (so a conviction is tied to its own case). Absent otherwise. */
  parent?: string;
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

  /**
   * Edition 3 only (docs/MAYORALTY.md §2): the race for the Mayor's chair. Absent in games
   * started under editions 1–2, so their saves and hashes are unchanged. (The key is not
   * `mayor`: that already holds the council's Mayor.)
   */
  race?: MayoraltyState;
}

/** What the quarter's Mayor vote reads "as at the start of the quarter" (§2.2). */
export interface QuarterStartSnapshot {
  quarter: number;
  /** Reputation of each active seat (who stands at this quarter's election). */
  reputation: Partial<Record<SeatId, number>>;
  /** Assessed value (list price + build spend) each active seat holds in each ward, index ward − 1. */
  wardValue: Array<Partial<Record<SeatId, number>>>;
  /** The ward's whole assessed value, index ward − 1. */
  wardTotal: number[];
  /** The Gazette's (PGZ) chair at the quarter's start, or null (for the endorsement lever). */
  pgzChair: SeatId | null;
}

export type MayorElectionKind = "regular" | "snap" | "vacancy" | "acclamation";
/**
 * elected: a player reached the 7 votes (or was acclaimed); kept: no player won, the council's
 * candidate holds the chair.
 */
export type MayorElectionResult = "elected" | "kept";
/** A councillor's vote at a Mayor election: a seat, or the council's candidate. */
export type MayorBallot = SeatId | "council";

export interface MayorElectionRecord {
  kind: MayorElectionKind;
  result: MayorElectionResult;
  quarter: number;
  year: number;
  quarterOfYear: number;
  winner: SeatId | null;
  /** The council's own candidate (a councillor id), or null. */
  councilCandidate: string | null;
  /** Votes cast for each standing seat. */
  votes: Partial<Record<SeatId, number>>;
  councilVotes: number;
  /** Votes needed: 7 at every election. */
  need: number;
  /** The vote bar at the election's mood. */
  bar: number;
  mood: number;
  /** Each sitting councillor's vote. */
  ballot: Record<string, MayorBallot>;
}

export interface MayoraltyState {
  /** A player elected (or acclaimed) Mayor at this quarter-end: he wins the game. */
  playerMayor: SeatId | null;
  playerMayorReason: string;
  /** A Motion of No Confidence passed at this quarter's sitting: a snap election follows. */
  snapDue: boolean;
  /** No Motion of No Confidence may be tabled while clock.quarter < ncLockUntil. */
  ncLockUntil: number;
  snapshot: QuarterStartSnapshot | null;
  /** The ƒ200 cap: lobbying + donations + Mayoral backing this quarter, cents, by `${councillor}|${seat}`. */
  spendQuarter: number;
  spend: Record<string, number>;
  /** Ward Charter nominations for the coming council elections, by councillor id. */
  nominees: Record<string, { seat: SeatId; traits: Trait[] }>;
  /** The Gazette's endorsement at this quarter's election: +5 with the one at-large councillor named. */
  endorse: { seat: SeatId; quarter: number; councillor?: string } | null;
  /** The Crown Club: +5 election score from one at-large councillor this quarter. */
  club: { councillor: string; seat: SeatId; quarter: number } | null;
  /** The last Mayor elections, newest last. */
  elections: MayorElectionRecord[];
  /** The chairs' levers (§2.7, §4.3). Created on first use. */
  levers?: LeversState;
  /** The telephone (§2.8). SECRET: a server strips it from every view, the actor's included. */
  dark?: DarkState;
  /** Calls the Gazette has printed (PUBLIC), the last 40, newest last. Created on first exposure. */
  exposed?: DarkExposure[];
  /** Crises and the council's answers (§4.1–4.2). Created on first use. */
  crises?: CrisesState;
}

// ------------------------------------------------------------------ Edition 3: the chairs' levers

/** The lever a company's chair may pull once a quarter (§2.7 as changed by §4.3). */
export type LeverKind =
  | "endorse" //      PGZ: the chair endorses himself at this quarter's election
  | "slant" //        PGZ: ±2 on one motion (the editorial)
  | "story" //        PGZ: a rival with public scandal, Reputation −5
  | "deferUpkeep" //  PWW, GLC: 30% chance of an outage in one ward
  | "freeFares" //    PTC: no fares this quarter
  | "lockOut" //      FSI, HSL: 50% chance the men strike
  | "settleStrike" // FSI, HSL: end the tenants' strike in the company's ward for ƒ100
  | "underwrite" //   MBP: +2 from Machine and Developer councillors on an Infrastructure Bill
  | "crownClub"; //   CHR: one at-large councillor +5 at this quarter's election

export interface LeverRecord {
  ticker: string;
  lever: LeverKind;
  seat: SeatId;
  quarter: number;
  /** The motion, rival, ward or councillor it was pulled on. */
  target: string | number | null;
  /** What came of it, when it is rolled: "struck" / "not struck", "outage" / "no outage". */
  outcome: string | null;
}

export interface LeversState {
  /** The quarter each company's lever was last pulled, by ticker. */
  used: Record<string, number>;
  /** The last levers pulled, newest last (public). */
  log: LeverRecord[];
  /** The quarter of the last Gazette story on each rival. */
  story: Partial<Record<SeatId, number>>;
  /** Deferred upkeep, rolled at this quarter-end's utilities step. */
  deferred: Partial<Record<UtilityId, { ward: WardId; quarter: number; seat: SeatId }>>;
  /** One ward's rent −30% during this (quarter, round) after a deferred-upkeep outage. */
  wardOutage: { ward: WardId; quarter: number; round: number } | null;
  /** The quarter PTC carried passengers free. */
  freeFares: number | null;
  /** The quarter each locked-out company's men struck (it earns nothing that quarter). */
  struck: Record<string, number>;
  /** Infrastructure Bills underwritten by MBP's chair, motion id → chair. */
  underwrite: Record<string, SeatId>;
  /** MBP's 2% underwriting fees, cents, by the quarter the bill passed (earned the next quarter). */
  fees: Record<string, Cents>;
}

// ------------------------------------------------------------------ Edition 3: the telephone

export type DarkTool = "strike" | "arson" | "police";

export interface DarkAct {
  id: number;
  tool: DarkTool;
  seat: SeatId;
  quarter: number;
  cents: Cents;
  /** The ward stirred, the lot burnt, or null (police). */
  target: number | null;
  /** The owner of the lot to be burnt. */
  victim: SeatId | null;
  /** Rolled at the call; told to nobody (the caller included) until the quarter-end Gazette. */
  exposed: boolean;
  /** Printed (or passed over) by this quarter-end's Gazette. */
  revealed: boolean;
  /** Arson: "pending" until the victim's close of business, then "burnt", "guarded" or "moot". */
  fire: "pending" | "burnt" | "guarded" | "moot" | null;
  /** Arson exposed and upheld at the second Investigation vote: the Gaol was ordered. */
  gaoled: boolean;
}

/** A call the quarter-end Gazette printed (public: the caller, the tool, the target, the quarter). */
export interface DarkExposure {
  seat: SeatId;
  tool: DarkTool;
  target: number | null;
  /** The quarter of the call (and of the Gazette that printed it). */
  quarter: number;
  /** The Investigation it tabled or found pending, or null. */
  motion: string | null;
}

export interface DarkState {
  seq: number;
  /** Every call, newest last (the last 120). */
  acts: DarkAct[];
  /** The quarter each `${seat}|${tool}` was last used. */
  used: Record<string, number>;
  /** The quarter each ward was stirred (+40 points on its strike chance at that quarter-end). */
  stirred: Record<string, number>;
  /** The quarter each victim's lot was last fired (one hired fire per victim a quarter). */
  fires: Partial<Record<SeatId, number>>;
  /** The police chief's shield: the first Investigation vote against the payer this quarter fails. */
  shields: Partial<Record<SeatId, { quarter: number; used: boolean; void: boolean }>>;
  /** Investigation motions the shield cannot stop (tabled on an exposure). */
  noShield: string[];
}

// ------------------------------------------------------------------ Edition 3: crises

export type CrisisKind = "strike" | "disaster" | "crimeWave" | "outage" | "investigation" | "exposure";

/** A level lost to fire, flood, riot or explosion (for the Relief Bill). */
export interface LossRecord {
  quarter: number;
  square: number;
  ward: WardId;
  owner: SeatId;
  levels: number;
  cause: string;
  /** Insurance paid for it (the Relief Bill pays only what no insurance did). */
  insured: boolean;
}

export interface ReliefRecord {
  quarter: number;
  /** Half the uninsured rebuild, by owner, cents. */
  payout: Partial<Record<SeatId, Cents>>;
  paid: boolean;
}

export interface ReliefLevy {
  /** The Relief Bill's quarter of damage. */
  quarter: number;
  /** Cents still to recover. */
  remaining: Cents;
  /** Quarter-ends still to come (2, then 1). */
  instalments: number;
  /** The first quarter whose quarter-end collects. */
  fromQuarter: number;
}

export interface CrisesState {
  /** Levels lost to disasters and riots this quarter and last. */
  losses: LossRecord[];
  relief: Record<string, ReliefRecord>;
  levies: ReliefLevy[];
  /** Wards in a crime wave (crime 8 or more; ends below 6), ward → quarter declared. */
  waves: Record<string, number>;
  /** Crises whose deadline has passed and whose motion was tabled (or found moot), by key. */
  answered: Record<string, number>;
}
