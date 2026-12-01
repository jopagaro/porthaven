/**
 * Banking module state. Lives at GameState.modules.banking. Plain JSON only (no classes,
 * Maps, undefined or floats in money). Only this module writes it; others read it
 * through ctx.read("banking") or the query helpers exported from ./index.
 *
 * Loans themselves are NOT kept here: every loan is a two-sided Position in the
 * core `state.positions` table (module "banking"), with its servicing fields in
 * `position.terms` (see LoanTerms). This state holds credit files, the
 * Harbourmaster's per-seat book, insolvency procedures and sealed-bid auctions.
 */
import type { Cents } from "../../math/money";
import type { PendingId, PositionId, SeatId } from "../../core/types";

export type Rating = "AAA" | "AA" | "A" | "BBB" | "BB" | "B" | "CCC" | "D";
export type Outlook = "stable" | "negative";

/** Kinds of banking positions (Position.kind). */
export type LoanKind =
  | "termLoan" //      MBP fixed-rate annuity (ECONOMY_MATH §5.1–5.2)
  | "mortgage" //      deed-secured, floating base+200bp, interest-only
  | "marginLoan" //    share-secured, floating base+300bp, interest-only, callable
  | "harbourmaster" // the loan shark: 25%/qtr, bullet, off-books
  | "hmNote" //        Harbourmaster debt sold at rung 5: 15%/qtr, registered, interest-only
  | "deficiency" //    unsecured remainder after a foreclosure
  | "mbpRefi"; //      MBP's refinancing line at the Exchequer (base rate)

/**
 * Servicing fields of a banking position (stored in Position.terms). One shape for
 * every kind; fields that do not apply are 0 / null / [].
 */
export interface LoanTerms {
  loan: LoanKind;
  /** Current annual rate in bp (fixed for term loans; reset each quarter when floating). */
  rateBp: number;
  /** Base-rate component at origination (fixed loans) or at the last reset (floating). */
  baseBp: number;
  /** Margin over base in bp, after cycle multiplier, reputation and background adjustments. */
  spreadBp: number;
  floating: boolean;
  /** Level payment Apay (term loans). 0 for interest-only loans. */
  paymentCents: Cents;
  /** Scheduled instalments in total, and instalments that have fallen due so far. */
  periods: number;
  periodsPaid: number;
  /** True until the first quarter-end after a mid-quarter origination (stub interest only). */
  stub: boolean;
  /** Arrears and fees (ECONOMY_MATH §5.3). position.principal holds the not-yet-due balance. */
  arrearsPrincipal: Cents;
  arrearsInterest: Cents;
  fees: Cents;
  /** Interest accrued since the start of the accrual period, not yet due. */
  accrued: Cents;
  /** Start of the current accrual period as a fraction tauNum/tauDen of the quarter. */
  tauNum: number;
  tauDen: number;
  missedConsecutive: number;
  missedTotal: number;
  /** Deeds pledged to a secured term loan. */
  pledged: number[];
  /** Quarter at the end of which the whole balance is due (covenant call), or null. */
  calledDueQuarter: number | null;
  /** True once a CCC covenant call has been issued, so it is issued once. */
  covenantCalled: boolean;
  originQuarter: number;
  /** Original principal at origination. */
  originalPrincipal: Cents;
  /** Pending id of a running foreclosure auction, or null. */
  foreclosure: PendingId | null;
  /** Edition 3: a note won at "Ask the table" (another seat is the lender); two misses hand it the pledge. */
  tableNote?: boolean;
  // ---- margin loans
  ticker: string | null;
  /** Shares pledged. */
  qty: number;
  /** The debtor's banking turn count when the margin call was issued, or null. */
  callTurn: number | null;
  // ---- Harbourmaster loans
  /** Due at the end of this quarter (Harbourmaster bullet). */
  dueQuarter: number | null;
  rollovers: number;
  autoRollover: boolean;
  /** Escalation rung 0..5 (GAME_DESIGN §7.2); 0 = not overdue. */
  rung: number;
  /** The debtor's banking turn count when the last rung was applied. */
  rungTurn: number;
  /** Off-books until an audit discovers it (ECONOMY_MATH §6.3). */
  discovered: boolean;
  /** The Harbourmaster has already been reported over this loan (one report per loan). */
  reported: boolean;
}

export interface CreditFile {
  rating: Rating;
  /** Last computed score × 1000 (integer). */
  scoreMilli: number;
  outlook: Outlook;
  /** Rating the score implied at the previous quarter-end (two-quarter upgrade rule). */
  lastQuarterEndRating: Rating | null;
  /** Assets (liquidation basis) when the score was last computed: the ≥10% fall trigger. */
  assetsAtScore: Cents;
  /** Unpaid court judgments last seen (positions with seniority "judgment" + recorded). */
  judgmentsSeen: number;
  /** Judgments recorded through banking/recordJudgment. */
  judgmentsRecorded: number;
  /** Quarters in which a payment was missed (each mark lasts 8 quarters). */
  missedMarks: number[];
  /** Quarters of audit fraud marks (−10 each, 8 quarters). */
  fraudMarks: number[];
  /** Interest due on visible debt, the four most recent completed quarters (oldest first). */
  interestDueHistory: Cents[];
  /** Coverage income, the four most recent completed quarters (oldest first). */
  incomeHistory: Cents[];
  /** True when no flow data was available for incomeHistory (coverage then counts as max). */
  incomeUnknown: boolean;
  interestDueThisQuarter: Cents;
  /** Interest received on banking positions this quarter (always known). */
  bankingIncomeThisQuarter: Cents;
}

export interface HmSeat {
  /** Count of this seat's turns started (banking's own counter). */
  turns: number;
  brokenFingersTurns: number;
  brokenFingersSetTurn: number;
  inHidingTurns: number;
  inHidingSetTurn: number;
  /** Persona non grata until the end of this quarter (inclusive), or null. */
  pngUntilQuarter: number | null;
  /** Audited: no new Harbourmaster loans until the end of this quarter, or null. */
  auditedUntilQuarter: number | null;
  bodyguardsQuarter: number | null;
  bodyguardBlockUsedQuarter: number | null;
  policeQuarter: number | null;
  /** Favour tokens from side jobs (§7.4). */
  favours: number;
  /** Extra Harbourmaster rate (per-quarter bp) on the next loan after a refused favour. */
  nextLoanExtraQBp: number;
  /** Turn number on which a smuggling crate was offered (landing on 1 or 3), or null. */
  smugglingOfferTurn: number | null;
  /**
   * A report to the police failed: he remembers, and the seat never gets another report
   * (otherwise repay, re-borrow and report again is a risk-free loop to a free loan; audit).
   */
  reportFailed?: boolean;
}

export interface Shortfall {
  /** Global turn number when the shortfall was recorded. Grace is the seat's next desk phase. */
  sinceTurn: number;
  cents: Cents;
}

export interface Receivership {
  sinceTurn: number;
  auction: PendingId | null;
}

/** One lot in a sealed-bid second-price auction (GAME_DESIGN §3.4, ECONOMY_MATH §12.2). */
export type AuctionItem =
  | { id: string; kind: "lot"; square: number; reserve: Cents }
  | { id: string; kind: "shares"; ticker: string; qty: number; reserve: Cents }
  | { id: string; kind: "bonds"; bond: string; units: number; reserve: Cents }
  | { id: string; kind: "hmDebt"; position: PositionId; reserve: Cents };

export interface Auction {
  id: PendingId;
  purpose: "foreclosure" | "receivership" | "hmDebtSale";
  /** The seat whose assets (or debt) are sold. */
  seat: SeatId;
  position: PositionId | null;
  items: AuctionItem[];
  /** bids[seat][itemId] = cents. A seat that has bid (even nothing) is listed in `sealed`. */
  bids: Record<string, Record<string, Cents>>;
  sealed: SeatId[];
  bidders: SeatId[];
}

export interface RescueOffer {
  id: string;
  rescuer: SeatId;
  target: SeatId;
  /** Cash the rescuer pays into the target's estate. */
  cents: Cents;
  /** Deeds the target transfers to the rescuer (mortgages on them are assumed). */
  squares: number[];
  shares: Array<{ ticker: string; qty: number }>;
  /** Banking loans of the target that the rescuer assumes. */
  assumeLoans: PositionId[];
  madeTurn: number;
}

/**
 * Outbound notices for effects banking cannot apply itself (reputation, scandal,
 * Gaol, insurance, forced sales). Consumers keep their own cursor on `seq`.
 * Entries older than 4 quarters are dropped.
 */
export interface BankingNotice {
  seq: number;
  quarter: number;
  seat: SeatId | null;
  kind: "reputation" | "scandal" | "gaol" | "arson" | "forcedSale" | "lvi";
  delta: number;
  reason: string;
  ticker: string | null;
  square: number | null;
}

/** Edition 3: a sealed bid on a request at the table (annual rate in bp). */
export interface TableBid {
  seat: SeatId;
  rateBp: number;
  turn: number;
}

/** Edition 3: "Ask the table" — a seat names a sum, a term and any pledge; the others bid a rate. */
export interface TableRequest {
  id: string;
  seat: SeatId;
  cents: Cents;
  quarters: number;
  pledge: number[];
  /** Global turn number when posted; it is settled at the start of the asker's next turn. */
  madeTurn: number;
  bids: TableBid[];
}

export interface BankingState {
  /** Credit files by entity (seats). */
  credit: Record<string, CreditFile>;
  hm: {
    seats: Record<string, HmSeat>;
    /** After a successful police raid the Harbourmaster vanishes until the end of this quarter. */
    vanishedUntilQuarter: number | null;
  };
  shortfalls: Record<string, Shortfall>;
  receiverships: Record<string, Receivership>;
  /** Seats that have used the comeback rule's Clerk's Restart. */
  restarted: SeatId[];
  rescueOffers: RescueOffer[];
  auctions: Record<string, Auction>;
  /** Every foreclosure, for LVI (−3% per foreclosure) and blight (≥ 2 in 4 quarters). */
  foreclosures: Array<{ square: number; ward: number | null; quarter: number }>;
  /** Margin maintenance in bp (30%; the MBP "bank run" card raises it to 40%). */
  maintenanceBp: number;
  maintenanceUntilQuarter: number | null;
  /** Turn-limited override (the Bank-run card: "this turn"); null when none. */
  maintenanceUntilTurn?: number | null;
  /** MBP principal written off (for MBP's linked earnings: −0.5 × principalDefaulted). */
  principalDefaultedThisQuarter: Cents;
  principalDefaultedTotal: Cents;
  notices: BankingNotice[];
  noticeSeq: number;
  /** Wards where the Harbourmaster applied a rung this quarter (crime +1, GAME_DESIGN §11.4). Reset at step 9. */
  harbourmasterWards: number[];
  /** Last quarter each entity missed a payment, was foreclosed on or entered receivership. */
  lastDefaultQuarter: Record<string, number>;
  /**
   * Shares banking itself sold into the jobber this turn, by ticker (only when no Bourse
   * module prices the sale): later slices start from the price earlier slices pushed
   * down (ECONOMY_MATH §8.5), so splitting an order never avoids impact.
   */
  jobberSold: Record<string, { turn: number; qty: number }>;
  /** Edition 3: open requests at the table (absent before edition 3). */
  tableRequests?: TableRequest[];
  /** Edition 3: the turn a seat last withdrew a request (no new request that turn). */
  tableWithdrawn?: Record<string, number>;
}
