/**
 * Banking module actions and events. Every action type starts with "banking/" (that is
 * how the reducer routes it); every event type also starts with "banking/".
 * Player actions carry the acting `seat`.
 */
import type { Cents } from "../../math/money";
import type { EntityId, PendingId, PositionId, SeatId } from "../../core/types";
import type { LoanKind, Outlook, Rating } from "./state";

export type PayInKindAsset = { kind: "lot"; square: number } | { kind: "shares"; ticker: string; qty: number };

export type BankingPlayerAction =
  // ---- MBP (desk phase; not in Gaol, not in receivership)
  | { type: "banking/takeLoan"; seat: SeatId; cents: Cents; quarters: number; pledge?: number[] }
  | { type: "banking/mortgage"; seat: SeatId; square: number }
  | { type: "banking/redeem"; seat: SeatId; square: number }
  | { type: "banking/marginBorrow"; seat: SeatId; ticker: string; qty: number; cents: Cents }
  | { type: "banking/marginSell"; seat: SeatId; position: PositionId; qty: number }
  /** Prepay any banking loan you owe (cents ≥ payoff closes it). Allowed at any time ("by telephone"). */
  | { type: "banking/repay"; seat: SeatId; position: PositionId; cents: Cents }
  // ---- The Harbourmaster (any time, any phase)
  | { type: "banking/hmBorrow"; seat: SeatId; cents: Cents }
  | { type: "banking/hmSetRollover"; seat: SeatId; auto: boolean }
  | { type: "banking/hmPayInKind"; seat: SeatId; asset: PayInKindAsset }
  | { type: "banking/hmReport"; seat: SeatId }
  | { type: "banking/hireBodyguards"; seat: SeatId }
  | { type: "banking/payPoliceChief"; seat: SeatId }
  | { type: "banking/smuggle"; seat: SeatId }
  | { type: "banking/refuseFavour"; seat: SeatId }
  // ---- Auctions, insolvency, rescue
  | { type: "banking/sealedBid"; seat: SeatId; auction: PendingId; bids: Record<string, Cents> }
  | {
      type: "banking/offerRescue";
      seat: SeatId;
      target: SeatId;
      cents: Cents;
      squares?: number[];
      shares?: Array<{ ticker: string; qty: number }>;
      assumeLoans?: PositionId[];
    }
  | { type: "banking/acceptRescue"; seat: SeatId; offer: string }
  | { type: "banking/withdrawRescue"; seat: SeatId; offer: string }
  // ---- Edition 3: Ask the table (MULTIPLAYER_ECONOMY §2 rule 11)
  | { type: "banking/askTable"; seat: SeatId; cents: Cents; quarters: number; pledge?: number[] }
  | { type: "banking/bidLoan"; seat: SeatId; request: string; rateBp: number }
  | { type: "banking/withdrawRequest"; seat: SeatId; request: string };

/** Internal-only actions (other modules send these with ctx.dispatch). */
export type BankingInternalAction =
  /** An audit (Court square, Memo card, scandal ≥ 75): reveals Harbourmaster debt, fraud mark, Audited 1 quarter. */
  | { type: "banking/audit"; seat: SeatId }
  /** A court judgment entered (+1) or paid (−1) against a seat; triggers an immediate re-rating. */
  | { type: "banking/recordJudgment"; seat: SeatId; delta: number }
  /** The MBP "bank run" card: margin maintenance raised for `quarters` quarters. */
  /** Override margin maintenance for `quarters` quarters, or (when `turns` is given) through turnNumber + turns. */
  | { type: "banking/setMaintenance"; bp: number; quarters: number; turns?: number }
  /** A company shortfall: MBP lends to a company (term loan at BBB spread). */
  | { type: "banking/companyLoan"; company: string; cents: Cents; quarters: number }
  /** Recompute a seat's rating on demand (downgrades only). */
  | { type: "banking/rerate"; seat: SeatId; reason: string };

export type BankingAction = BankingPlayerAction | BankingInternalAction;

export type BankingEvent =
  | { type: "banking/loanOpened"; position: PositionId; loan: LoanKind; debtor: EntityId; creditor: EntityId; cents: Cents; rateBp: number; quarters: number }
  | {
      type: "banking/paymentMade";
      position: PositionId;
      debtor: EntityId;
      fees: Cents;
      arrearsInterest: Cents;
      arrearsPrincipal: Cents;
      interest: Cents;
      principal: Cents;
    }
  | { type: "banking/paymentMissed"; position: PositionId; debtor: EntityId; unpaid: Cents; lateFee: Cents; consecutive: number }
  | { type: "banking/loanClosed"; position: PositionId; reason: "repaid" | "foreclosed" | "written off" | "erased" | "sold" | "assumed" }
  | { type: "banking/statement"; seat: SeatId; position: PositionId; loan: LoanKind; dueCents: Cents; quarter: number }
  | { type: "banking/ratingChanged"; entity: EntityId; from: Rating; to: Rating; scoreMilli: number; reason: string }
  | { type: "banking/outlookChanged"; entity: EntityId; outlook: Outlook; scoreMilli: number }
  | { type: "banking/loanCalled"; position: PositionId; dueQuarter: number }
  | { type: "banking/loanRepriced"; position: PositionId; fromBp: number; toBp: number }
  | { type: "banking/marginCall"; seat: SeatId; position: PositionId; ratioBp: number }
  | { type: "banking/marginCured"; seat: SeatId; position: PositionId }
  | { type: "banking/marginLiquidated"; seat: SeatId; position: PositionId; ticker: string; qty: number; proceeds: Cents }
  | { type: "banking/hmLoan"; seat: SeatId; position: PositionId; cents: Cents; rateQBp: number }
  | { type: "banking/hmRollover"; seat: SeatId; position: PositionId; interest: Cents; rateQBp: number }
  | { type: "banking/hmRung"; seat: SeatId; position: PositionId; rung: number; name: string; detail: string }
  | { type: "banking/hmReported"; seat: SeatId; success: boolean; chancePct: number }
  | { type: "banking/hmDebtSold"; seat: SeatId; buyer: SeatId | null; price: Cents; position: PositionId | null }
  | { type: "banking/unpaidDebtReceivership"; seat: SeatId; position: PositionId; missed: number }
  | { type: "banking/hmPaidInKind"; seat: SeatId; valueCents: Cents; balance: Cents }
  | { type: "banking/smuggling"; seat: SeatId; outcome: "paid" | "seized" | "caught"; cents: Cents }
  | { type: "banking/audited"; seat: SeatId; discoveredCents: Cents }
  | { type: "banking/foreclosure"; position: PositionId; seat: EntityId; squares: number[]; auction: PendingId }
  | { type: "banking/auctionOpened"; auction: PendingId; purpose: string; seat: SeatId; items: number }
  | { type: "banking/bidSealed"; auction: PendingId; seat: SeatId }
  | { type: "banking/lotSold"; auction: PendingId; item: string; buyer: EntityId; price: Cents }
  | { type: "banking/shortfall"; seat: SeatId; cents: Cents }
  | { type: "banking/shortfallCured"; seat: SeatId }
  | { type: "banking/receivership"; seat: SeatId; claims: Cents }
  | { type: "banking/distribution"; seat: SeatId; claim: string; rank: number; claimCents: Cents; paid: Cents }
  | { type: "banking/receivershipEnded"; seat: SeatId; solvent: boolean }
  | { type: "banking/rescueOffered"; offer: string; rescuer: SeatId; target: SeatId; cents: Cents }
  | { type: "banking/rescued"; offer: string; rescuer: SeatId; target: SeatId }
  | { type: "banking/bankrupt"; seat: SeatId; writtenOff: Cents }
  | { type: "banking/tableRequest"; request: string; seat: SeatId; cents: Cents; quarters: number; pledge: number[] }
  /** A sealed bid: who bid is public, the rate is not until the request is settled. */
  | { type: "banking/tableBid"; request: string; seat: SeatId }
  | { type: "banking/tableWithdrawn"; request: string; seat: SeatId }
  | {
      type: "banking/tableSettled";
      request: string;
      seat: SeatId;
      /** The winning seat, "MBP" when nobody bid and the Bank lent, or null when the request lapsed. */
      lender: SeatId | "MBP" | null;
      rateBp: number;
      position: PositionId | null;
      why: string | null;
    }
  | { type: "banking/pledgeForfeited"; position: PositionId; seat: EntityId; lender: EntityId; squares: number[]; valueCents: Cents; remainingCents: Cents }
  | { type: "banking/clerksRestart"; seat: SeatId }
  | { type: "banking/notice"; seat: SeatId | null; kind: string; delta: number; reason: string };

/** Margin trades, allowed on other seats' turns (GAME_DESIGN §3.7). Loans, mortgages and the Harbourmaster stay own-turn. */
export const BANKING_OFF_TURN_ACTIONS = ["banking/marginBorrow", "banking/marginSell"] as const;
/** Answers: sealed bids in a receiver's or foreclosure sale, and white-knight rescues (§15.2: "at any point from Grace to the final auction"). */
export const BANKING_ANSWER_ACTIONS = ["banking/sealedBid", "banking/offerRescue", "banking/acceptRescue", "banking/withdrawRescue"] as const;
