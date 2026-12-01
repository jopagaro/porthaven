/**
 * Contracts module actions and events. Every type starts with "contracts/".
 *
 * Player actions carry `seat`. Internal actions (listed in INTERNAL_ACTIONS) can
 * only be sent by other modules through ctx.dispatch; they are how the owners of
 * rent, council votes and building tell the contracts module what happened.
 * `contracts/submitRuling` has no seat: only the host (the server relaying the
 * LLM Judge) may submit it; the multiplayer server must not accept it from clients.
 */
import type { Cents } from "../../math/money";
import type { EntityId, JsonObject, SeatId } from "../../core/types";
import type { AssetRef, ContractDraft } from "./dsl";
import type { CounselTier, JudgeRuling } from "./judge";
import type { BreachRecord, CaseOutcome, ContractStatus, DueObligation } from "./state";

export type ContractsAction =
  // ---- Notary's desk
  | { type: "contracts/propose"; seat: SeatId; draft: ContractDraft }
  | { type: "contracts/sign"; seat: SeatId; contract: string }
  | { type: "contracts/reject"; seat: SeatId; contract: string }
  | { type: "contracts/withdraw"; seat: SeatId; contract: string }
  /** Perform a handshake obligation voluntarily. */
  | { type: "contracts/perform"; seat: SeatId; contract: string; due: string }
  /** Prepay a contract loan in full (balance + accrued interest + arrears). */
  | { type: "contracts/repayLoan"; seat: SeatId; contract: string; clause: string }
  /** Exercise an American option early. */
  | { type: "contracts/exercise"; seat: SeatId; contract: string; clause: string }
  /** Publish a broken handshake in the Gazette. */
  | { type: "contracts/goToPapers"; seat: SeatId; contract: string; breach: string }
  // ---- Court of Chancery
  | {
      type: "contracts/fileSuit";
      seat: SeatId;
      defendant: SeatId;
      contract: string | null;
      clause: string | null;
      claimCents: Cents;
      counsel: CounselTier;
    }
  | { type: "contracts/hireCounsel"; seat: SeatId; case: string; tier: CounselTier }
  | { type: "contracts/offerSettlement"; seat: SeatId; case: string; cents: Cents }
  | { type: "contracts/answerSettlement"; seat: SeatId; case: string; offer: string; accept: boolean }
  | { type: "contracts/withdrawSuit"; seat: SeatId; case: string }
  | { type: "contracts/appeal"; seat: SeatId; case: string; counsel: CounselTier }
  | { type: "contracts/counterSue"; seat: SeatId; case: string; claimCents: Cents; counsel: CounselTier }
  /** Host-only: the LLM Judge's structured ruling, stored as data. */
  | { type: "contracts/submitRuling"; case: string; ruling: JudgeRuling }
  // ---- Internal (ctx.dispatch only)
  /** Property: rent was just posted payer → owner on `square`. */
  | { type: "contracts/rentCollected"; square: number; payer: EntityId; owner: EntityId; cents: Cents }
  /** Anyone: an event of `kind` happened (fires on_event triggers). */
  | { type: "contracts/notify"; kind: string; party: SeatId | null; data: JsonObject | null }
  /** Property / bourse: `party` just built, sold or bid (for restrict clauses and injunctions). */
  | { type: "contracts/performed"; party: SeatId; act: "build" | "sell" | "bid"; square: number | null; ticker: string | null }
  /** Politics: `party` voted on council item `item`. */
  | { type: "contracts/voteCast"; party: SeatId; item: string; vote: "yes" | "no" | "abstain" }
  /** Events / property: an Audit of `party` (§4.2); the contracts part checks handshake flows. */
  | { type: "contracts/audit"; party: SeatId }
  /** Banking's receiver paid `paidCents` toward contracts position `position` (insolvency waterfall, §15). */
  | { type: "contracts/settleClaim"; position: string; paidCents: Cents; claimCents: Cents }
  /** Banking's receiver (edition 3): reverse the gifts `seat` made by deal in this and the last quarter. */
  | { type: "contracts/unwindGifts"; seat: SeatId };

export const INTERNAL_ACTIONS = [
  "contracts/rentCollected",
  "contracts/notify",
  "contracts/performed",
  "contracts/voteCast",
  "contracts/audit",
  "contracts/settleClaim",
  "contracts/unwindGifts",
] as const;

export type ContractsEvent =
  | { type: "contracts/claimSettled"; position: string; cents: Cents; remaining: Cents }
  | { type: "contracts/proposed"; contract: string; proposer: SeatId; parties: SeatId[]; registered: boolean }
  | { type: "contracts/signed"; contract: string; seat: SeatId }
  | { type: "contracts/activated"; contract: string; registered: boolean; feeCents: Cents; faceValueCents: Cents }
  | { type: "contracts/rejected"; contract: string; seat: SeatId }
  | { type: "contracts/withdrawn"; contract: string; seat: SeatId }
  | { type: "contracts/clauseFired"; contract: string; clause: string; trigger: string }
  | { type: "contracts/clauseExecuted"; contract: string; clause: string; kind: string; detail: string }
  | { type: "contracts/breach"; contract: string; breach: BreachRecord }
  | { type: "contracts/penalty"; contract: string; clause: string | null; party: SeatId; kind: string; cents: Cents }
  | { type: "contracts/collateralForfeited"; contract: string; from: SeatId; to: SeatId; asset: AssetRef; valueCents: Cents }
  | { type: "contracts/judgmentDebt"; position: string; creditor: SeatId; debtor: SeatId; cents: Cents; reason: string }
  | { type: "contracts/debtPaid"; position: string; debtor: SeatId; creditor: SeatId; cents: Cents; remaining: Cents }
  | { type: "contracts/obligationDue"; contract: string; due: DueObligation }
  | { type: "contracts/obligationPerformed"; contract: string; due: string }
  | { type: "contracts/handshakeBroken"; contract: string; due: string | null; seat: SeatId }
  | { type: "contracts/published"; contract: string; breach: string; printed: boolean }
  | { type: "contracts/ended"; contract: string; status: ContractStatus }
  | { type: "contracts/loanPayment"; contract: string; clause: string; position: string; paidCents: Cents; dueCents: Cents; missed: boolean }
  | { type: "contracts/foreclosed"; contract: string; clause: string; position: string; recoveredCents: Cents; deficiencyCents: Cents }
  | { type: "contracts/optionSettled"; contract: string; clause: string; exercised: boolean; refPrice: Cents; payoffCents: Cents; note: string }
  | { type: "contracts/giftTax"; contract: string; clause: string; payer: SeatId; cents: Cents; marketCents: Cents; priceCents: Cents }
  /** Edition 3: the other side's later performance closed the gap; part of the gift tax comes back. */
  | { type: "contracts/giftTaxRefunded"; contract: string; clause: string; payer: SeatId; cents: Cents; marketCents: Cents; priceCents: Cents }
  | { type: "contracts/giftReversed"; contract: string; from: SeatId; to: SeatId; cents: Cents }
  | { type: "contracts/reputation"; seat: SeatId; delta: number; reason: string }
  | { type: "contracts/scandal"; seat: SeatId; delta: number; reason: string }
  | { type: "contracts/rentRedirected"; square: number; from: EntityId; to: EntityId; cents: Cents; reason: string }
  | { type: "contracts/suitFiled"; case: string; plaintiff: SeatId; defendant: SeatId; kind: string; claimCents: Cents; hearingQuarter: number }
  | { type: "contracts/counselHired"; case: string; seat: SeatId; tier: CounselTier; feeCents: Cents }
  | { type: "contracts/settlementOffered"; case: string; offer: string; from: SeatId; cents: Cents }
  | { type: "contracts/settlementAnswered"; case: string; offer: string; accepted: boolean }
  | { type: "contracts/suitWithdrawn"; case: string }
  | { type: "contracts/rulingSubmitted"; case: string }
  | { type: "contracts/judgment"; case: string; outcome: CaseOutcome }
  | { type: "contracts/appealFiled"; case: string; by: SeatId; hearingQuarter: number }
  | { type: "contracts/appealDecided"; case: string; reversed: boolean; pBp: number; roll: number }
  | { type: "contracts/injunction"; case: string; party: SeatId; what: string; untilQuarter: number }
  | { type: "contracts/contempt"; seat: SeatId; case: string }
  | { type: "contracts/courtSquare"; seat: SeatId; roll: number; outcome: "audit" | "summons" | "juryDuty" | "clerksFavour"; detail: string }
  | { type: "contracts/audited"; seat: SeatId; flowsCents: Cents; fineCents: Cents };

/**
 * Deals any seat may make on another seat's turn (GAME_DESIGN §3.7): propose, sign,
 * decline or withdraw an offer (a counter-offer is a decline plus a new proposal), and
 * answer a settlement offer. Performing, exercising, the papers and the rest of the
 * Court stay own-turn.
 */
export const OFF_TURN_ACTIONS = ["contracts/propose", "contracts/sign", "contracts/reject", "contracts/withdraw", "contracts/answerSettlement"] as const;
