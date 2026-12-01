/**
 * Politics module actions and events. Every type starts with "politics/".
 *
 * Player actions (desk phase, own turn) carry `seat`. Internal actions (listed in
 * POLITICS_INTERNAL_ACTIONS) are the API other modules use through ctx.dispatch to
 * move reputation, scandal and mood, report favours, table event motions, etc.
 */
import type { Cents } from "../../math/money";
import type { UtilityId, WardId } from "../../core/board";
import type { SeatId } from "../../core/types";
import type { DarkTool, LeverKind, LeverRecord, MayorElectionRecord, MotionResult, MotionSpec, Stance, Trait, Vote } from "./state";

export type PoliticsPlayerAction =
  /** Table a motion. bidCents (≥ the filing fee) is the total paid; more than the fee jumps the queue. */
  | { type: "politics/table"; seat: SeatId; motion: MotionSpec; bidCents?: Cents }
  /** Declare support (+1), opposition (−1) or neutrality (0) on a pending motion. */
  | { type: "politics/stance"; seat: SeatId; motion: string; stance: Stance }
  /** Legal, logged lobbying of one councillor. */
  | { type: "politics/lobby"; seat: SeatId; councillor: string; cents: Cents }
  /** Public campaign donation to one councillor. */
  | { type: "politics/donate"; seat: SeatId; councillor: string; cents: Cents }
  /** Secret bribe on one motion (requires the bribery rule). side +1 = for, −1 = against. */
  | { type: "politics/bribe"; seat: SeatId; councillor: string; motion: string; side: 1 | -1; cents: Cents }
  /** Campaign spending in the next election for a councillor's seat. */
  | { type: "politics/campaign"; seat: SeatId; councillor: string; side: "incumbent" | "challenger"; cents: Cents }
  /** Back a councillor's candidacy for Mayor (donation). */
  | { type: "politics/backMayor"; seat: SeatId; councillor: string; cents: Cents }
  /** PGZ controller: slant one motion's coverage this quarter (moodTerm ±2). */
  | { type: "politics/editorial"; seat: SeatId; motion: string; slant: 1 | -1 }
  /** Franchise holder: skip (or resume) upkeep from the next utilities step. */
  | { type: "politics/setUpkeep"; seat: SeatId; utility: UtilityId; skip: boolean }
  /** Sealed tender bid for an open franchise: fee (held in escrow) + promised maximum T. */
  | { type: "politics/tenderBid"; seat: SeatId; utility: UtilityId; feeCents: Cents; promisedTBp: number }
  /** Ask the Mayor for a pardon from the Gaol (§8.2): influence −20, scandal +5, once a year. */
  | { type: "politics/requestPardon"; seat: SeatId }
  /** Edition 3: a Ward Charter holder names the challenger (one or two traits) for that ward's council seat. */
  | { type: "politics/nominate"; seat: SeatId; ward: WardId; traits: Trait[] }
  /**
   * Edition 3 (§2.7): a company's chair pulls its lever, once a quarter. `motion` for slant and
   * underwrite, `slant` for slant, `target` (a rival) for story, `ward` for deferUpkeep,
   * `councillor` (at-large) for crownClub.
   */
  | {
      type: "politics/lever";
      seat: SeatId;
      ticker: string;
      lever: LeverKind;
      motion?: string;
      slant?: 1 | -1;
      target?: SeatId;
      ward?: WardId;
      councillor?: string;
    }
  /** Edition 3 (§2.8): the telephone. `target` is the ward (strike), the lot (arson) or null (police). SECRET. */
  | { type: "politics/dark"; seat: SeatId; tool: DarkTool; target: number | null }
  /** Edition 3 (§4.2): adopt a motion the council tabled in answer to a crisis, for the filing fee. */
  | { type: "politics/adopt"; seat: SeatId; motion: string };

export type PoliticsInternalAction =
  | { type: "politics/adjustReputation"; seat: SeatId; delta: number; reason: string }
  | { type: "politics/adjustScandal"; seat: SeatId; delta: number; reason: string }
  | { type: "politics/adjustMood"; delta: number; reason: string }
  | { type: "politics/favour"; seat: SeatId; councillor: string; count?: number }
  | { type: "politics/antagonise"; seat: SeatId; councillor: string; count?: number }
  /** A missed loan payment: Reputation −3 and no +1 this quarter. */
  | { type: "politics/reportMissedPayment"; seat: SeatId }
  /** Handshake money flows the Assessor could find in an audit. */
  | { type: "politics/reportHiddenFlows"; seat: SeatId; cents: Cents }
  | { type: "politics/setFlag"; seat: SeatId; flag: "frozen" | "noTabling"; on: boolean }
  /**
   * Event motions (Gazette 12, Memo 7, ...): no fee, outside the 5-motion cap. `motion`
   * is a MotionSpec, or an alias: "capitalGainsBill", "infrastructureBill" (with
   * `project`, default "airshipMast"), "publicHoliday", "investigation" (with `target`).
   */
  | { type: "politics/tableEventMotion"; motion: MotionSpec | string; project?: string; target?: SeatId; ward?: number | null }
  /** Gazette 6: a Corrupt councillor (random if null) resigns; their bribers' scandal +10. */
  | { type: "politics/exposeCouncillor"; councillor: string | null }
  /** Memo 9: Reputation +5, scandal −10, Celebrated for 2 quarters. */
  | { type: "politics/commend"; seat: SeatId }
  /** The events module grants a Mayor's pardon: influence −20, scandal +5, once a year. */
  | { type: "politics/chargePardon"; seat: SeatId }
  /** Typhoid Scare and similar: an outage now. */
  | { type: "politics/forceOutage"; utility: UtilityId }
  /** An audit (Court square, Memo card): fines hidden flows. */
  | { type: "politics/audit"; seat: SeatId; reason: string }
  /** Edition 3: a tenants' strike ran to its end (events): the charter holder −3 with every Populist. */
  | { type: "politics/strikeRan"; ward: WardId }
  /** Edition 3: a level lost to fire, flood, riot or explosion (events), for the Relief Bill. */
  | { type: "politics/reportLoss"; square: number; owner: SeatId; levels: number; cause: string; insured: boolean }
  /** Edition 3: the Harbourmaster's police payoff (banking): the exposure roll and the shield. */
  | { type: "politics/policePayoffMade"; seat: SeatId; cents: Cents };

export type PoliticsAction = PoliticsPlayerAction | PoliticsInternalAction;

export const POLITICS_INTERNAL_ACTIONS = [
  "politics/adjustReputation",
  "politics/adjustScandal",
  "politics/adjustMood",
  "politics/favour",
  "politics/antagonise",
  "politics/reportMissedPayment",
  "politics/reportHiddenFlows",
  "politics/setFlag",
  "politics/tableEventMotion",
  "politics/exposeCouncillor",
  "politics/commend",
  "politics/chargePardon",
  "politics/forceOutage",
  "politics/audit",
  "politics/strikeRan",
  "politics/reportLoss",
  "politics/policePayoffMade",
] as const;

export type PoliticsEvent =
  | { type: "politics/motionTabled"; motion: string; spec: MotionSpec; sponsor: SeatId | null; bidCents: Cents }
  | { type: "politics/stanceDeclared"; motion: string; seat: SeatId; stance: Stance }
  | { type: "politics/lobbied"; seat: SeatId; councillor: string; cents: Cents }
  | { type: "politics/donated"; seat: SeatId; councillor: string; cents: Cents }
  /** Secret: the UI shows it only to `seat`. */
  | { type: "politics/bribed"; seat: SeatId; councillor: string; motion: string; cents: Cents; reported: boolean }
  | { type: "politics/campaignSpent"; seat: SeatId; councillor: string; side: "incumbent" | "challenger"; cents: Cents }
  | { type: "politics/mayorBacked"; seat: SeatId; councillor: string; cents: Cents }
  | { type: "politics/editorial"; seat: SeatId; motion: string; slant: 1 | -1 }
  | { type: "politics/vote"; result: MotionResult }
  | { type: "politics/councillorVote"; motion: string; councillor: string; vote: Vote }
  | { type: "politics/motionCarried"; motion: string; reason: string }
  | { type: "politics/vetoed"; motion: string; mayor: string }
  | { type: "politics/mayorElected"; councillor: string; votes: number }
  | { type: "politics/electionResult"; councillor: string; incumbentWon: boolean; incumbentShareBp: number; newCouncillor: string }
  | { type: "politics/byElection"; councillor: string; name: string }
  | { type: "politics/councillorResigned"; councillor: string }
  | { type: "politics/censured"; councillor: string; times: number }
  | { type: "politics/moodChanged"; mood: number; delta: number; reason: string }
  | { type: "politics/riot"; ward: number | null; buildingsDamaged: number }
  | { type: "politics/reputationChanged"; seat: SeatId; reputation: number; delta: number; reason: string }
  | { type: "politics/scandalChanged"; seat: SeatId; scandal: number; delta: number; reason: string }
  | { type: "politics/scandalThreshold"; seat: SeatId; threshold: 25 | 50 | 75 | 100 }
  | { type: "politics/audited"; seat: SeatId; fineCents: Cents; reason: string }
  | { type: "politics/indicted"; seat: SeatId }
  | { type: "politics/investigationOpened"; seat: SeatId }
  | { type: "politics/investigationClosed"; seat: SeatId; cleared: boolean }
  | { type: "politics/tariffChanged"; utility: UtilityId; fromBp: number; toBp: number; fromQuarter: number }
  | { type: "politics/tariffCapBreached"; utility: UtilityId; holder: string; capBp: number; newBp: number }
  | { type: "politics/upkeep"; utility: UtilityId; holder: string; cents: Cents; paid: boolean }
  | { type: "politics/outage"; utility: UtilityId; holder: string | null; classActionCents: Cents }
  | { type: "politics/franchiseRenewed"; utility: UtilityId; holder: string }
  | { type: "politics/franchiseRevoked"; utility: UtilityId; holder: string | null; compensationCents: Cents }
  | { type: "politics/revocationStayed"; utility: UtilityId; why: string }
  | { type: "politics/tenderOpened"; utility: UtilityId }
  | { type: "politics/tenderBid"; utility: UtilityId; seat: SeatId }
  | { type: "politics/tenderAwarded"; utility: UtilityId; winner: SeatId | null; feeCents: Cents; promisedTBp: number | null }
  | { type: "politics/municipalised"; utility: UtilityId; ticker: string; priceCents: Cents; shares: number }
  | { type: "politics/compulsoryPurchase"; square: number; owner: string; priceCents: Cents }
  | { type: "politics/compulsoryPurchaseStayed"; square: number; why: string }
  | { type: "politics/projectBuilt"; project: string; ward: number | null; spendCents: Cents }
  | { type: "politics/pardonCharged"; seat: SeatId }
  /**
   * Edition 3: a Mayor election (regular, snap, vacancy) or an acclamation, with each councillor's
   * vote. `scores` holds each candidate's election score with each councillor, keyed by seat: a
   * server shows each seat only its own row.
   */
  | { type: "politics/mayorElection"; election: MayorElectionRecord; scores: Partial<Record<SeatId, Record<string, number>>> }
  /** Edition 3: a Ward Charter holder named the challenger for his ward's seat. */
  | { type: "politics/challengerNamed"; seat: SeatId; ward: WardId; councillor: string; name: string; traits: Trait[] }
  /** Edition 3: the named challenger won the seat (+15 toward his nominator). */
  | { type: "politics/nomineeElected"; seat: SeatId; councillor: string }
  /** Edition 3: a chair pulled his company's lever (public). */
  | { type: "politics/leverPulled"; lever: LeverRecord }
  /** Edition 3: a deferred-upkeep roll at the quarter-end (public). */
  | { type: "politics/wardOutage"; utility: UtilityId; ward: WardId; seat: SeatId; outage: boolean }
  /** Edition 3: MBP's underwriting fee on a carried bill (public). */
  | { type: "politics/underwritingFee"; motion: string; seat: SeatId; cents: Cents }
  /** Edition 3: a call on the telephone. SECRET: only the caller may see it. */
  | { type: "politics/darkCall"; seat: SeatId; tool: DarkTool; target: number | null; cents: Cents }
  /** Edition 3: the victim's bodyguards stopped a hired fire (public; the hirer is not named). */
  | { type: "politics/fireStopped"; square: number; owner: SeatId }
  /** Edition 3: the Gazette names a caller (public). `motion`: the Investigation it tabled or found pending. */
  | { type: "politics/darkExposed"; seat: SeatId; tool: DarkTool; target: number | null; quarter: number; motion: string | null }
  /** Edition 3: a tenants' strike ran to its end: the charter holder −3 with every Populist (public). */
  | { type: "politics/strikeBlame"; ward: WardId; seat: SeatId }
  /** Edition 3: a crime wave declared (crime 8+) or over (below 6). */
  | { type: "politics/crimeWave"; ward: WardId; crime: number; declared: boolean }
  /** Edition 3: a player adopted the council's automatic motion. */
  | { type: "politics/motionAdopted"; motion: string; seat: SeatId }
  | { type: "politics/reliefPaid"; quarter: number; cents: Cents }
  | { type: "politics/reliefLevy"; quarter: number; cents: Cents }
  | { type: "politics/notice"; kind: string; seq: number };
