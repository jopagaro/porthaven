/**
 * Politics module actions and events. Every type starts with "politics/".
 *
 * Player actions (desk phase, own turn) carry `seat`. Internal actions (listed in
 * POLITICS_INTERNAL_ACTIONS) are the API other modules use through ctx.dispatch to
 * move reputation, scandal and mood, report favours, table event motions, etc.
 */
import type { Cents } from "../../math/money";
import type { UtilityId } from "../../core/board";
import type { SeatId } from "../../core/types";
import type { MotionResult, MotionSpec, Stance, Vote } from "./state";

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
  | { type: "politics/requestPardon"; seat: SeatId };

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
  | { type: "politics/audit"; seat: SeatId; reason: string };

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
  | { type: "politics/notice"; kind: string; seq: number };
