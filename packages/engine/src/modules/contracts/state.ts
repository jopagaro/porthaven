/**
 * Contracts module state. Lives at GameState.modules.contracts. Plain JSON only.
 * Only this module writes it; others read it through ctx.read("contracts") or the
 * query helpers exported from ./queries.
 */
import type { Cents } from "../../math/money";
import type { EntityId, SeatId } from "../../core/types";
import type { AssetRef, Clause, CollateralPledge, ContractDraft, Governing, RestrictKind, RestrictTarget } from "./dsl";
import type { CounselTier, JudgeRuling, Remedy } from "./judge";

export type ContractStatus =
  | "offered" //   waiting for signatures
  | "active" //    in force
  | "completed" // ended with no breach
  | "closed" //    ended after a breach
  | "rejected"
  | "withdrawn"
  | "void"; //     voided (a party went bankrupt)

export type ClauseStatus =
  | "waiting" //  trigger not yet fired
  | "standing" // fired; a standing clause in force (rent_*, restrict, vote_with, gentleman)
  | "open" //     a loan or option position is open
  | "due" //      handshake: waiting for the obligor to perform voluntarily
  | "done" //     performed (one-shot) / settled
  | "breached"
  | "lapsed"; //  expired without firing, or an option that lapsed

export interface ClauseRuntime {
  status: ClauseStatus;
  /** Times the clause has fired. */
  fired: number;
  lastFiredQuarter: number | null;
  /** Last evaluation of an `if` trigger (for edge detection with repeat). */
  condPrev: boolean;
  /** Loan / option position id. */
  position: string | null;
  /** vote_with: votes seen so far, by council item. */
  votes: Record<string, { party: string | null; other: string | null }>;
}

export interface BreachRecord {
  id: string;
  clause: string | null;
  party: SeatId;
  victim: SeatId;
  kind: "nonpayment" | "nondelivery" | "restrict" | "vote" | "handshake" | "loan_default" | "gentleman";
  quarter: number;
  turn: number;
  /** Loss to the victim (the value of the failed obligation). */
  lossCents: Cents;
  /** Value already recovered through automatic remedies. */
  recoveredCents: Cents;
  /** Liquidated damages already applied automatically. */
  ldApplied: boolean;
  ambiguous: boolean;
  /** Handshake: published in the Gazette by the victim. */
  published: boolean;
  caseId: string | null;
}

export interface EscrowEntry {
  /** Index into the contract's collateral list. */
  index: number;
  party: SeatId;
  asset: AssetRef;
  /**
   * Cash is held physically in the ESCROW account; deeds, shares and bonds are
   * pledged in place (they stay with the owner, encumbered, and cannot be sold,
   * mortgaged or re-pledged).
   */
  status: "held" | "returned" | "forfeited";
}

/** Handshake obligations the engine watches but never forces. */
export interface DueObligation {
  id: string;
  clause: string;
  obligor: SeatId;
  beneficiary: SeatId;
  what: { kind: "pay"; cents: Cents } | { kind: "deed"; square: number } | { kind: "shares"; ticker: string; qty: number; priceCents: Cents };
  createdTurn: number;
  status: "open" | "performed" | "broken";
}

export interface ContractRecord {
  id: string;
  draft: ContractDraft;
  proposer: SeatId;
  status: ContractStatus;
  signatures: SeatId[];
  proposedTurn: number;
  proposedQuarter: number;
  signedQuarter: number | null;
  signedTurn: number | null;
  faceValueCents: Cents;
  registrationFeeCents: Cents;
  escrow: EscrowEntry[];
  clauseState: Record<string, ClauseRuntime>;
  breaches: BreachRecord[];
  dues: DueObligation[];
  /** Standing clauses end at expiry; the contract stays active while loans remain open. */
  standingEnded: boolean;
  /** Registered contracts are public; handshakes are private until published. */
  visibility: "public" | "private";
  endedQuarter: number | null;
  /** Edition 3 (§4 holes 1 and 4): what each party has performed so far, and the gift tax and gifts charged on it. */
  giftBook?: DealBook;
}

/** Edition 3: a contract's running book of what was actually performed under it (edition3.ts). */
export interface DealBook {
  /** Per party: value given and received so far, cents. */
  sides: Record<string, { given: Cents; received: Cents }>;
  /** Gift tax each party has paid on this contract so far (net of refunds). */
  taxPaid: Record<string, Cents>;
  /** Gifts recorded so far, keyed "from>to". */
  gifted: Record<string, Cents>;
}

export interface CaseOffer {
  id: string;
  from: SeatId;
  cents: Cents;
  status: "open" | "accepted" | "rejected" | "lapsed";
}

export interface CaseOutcome {
  plaintiffWins: boolean;
  /** Plaintiff win probability in bp (10000 for exact claims with a breach). */
  pBp: number;
  roll: number | null;
  evidenceBp: number;
  damagesCents: Cents;
  paidCents: Cents;
  remedies: Remedy[];
  frivolous: boolean;
  /** Total value awarded: cash damages plus anything delivered by specific performance. */
  awardCents: Cents;
  /** What specific performance delivered (so a reversal on appeal can undo it). */
  delivered: null | { kind: "deed"; square: number } | { kind: "shares"; ticker: string; qty: number; priceCents: Cents };
  quarter: number;
  source: "exact" | "judge" | "fallback";
  reasoning: string;
}

export interface CourtCase {
  id: string;
  contract: string | null;
  clause: string | null;
  plaintiff: SeatId;
  defendant: SeatId;
  kind: Governing;
  claimCents: Cents;
  filedQuarter: number;
  filedTurn: number;
  /** Judged in the end-of-quarter pipeline of this quarter. */
  hearingQuarter: number;
  judge: { id: string; name: string; temperamentBp: number };
  counsel: { plaintiff: CounselTier; defendant: CounselTier };
  /** Legal fees paid so far (filing + counsel), per side. */
  fees: { plaintiff: Cents; defendant: Cents };
  filingFeeCents: Cents;
  /** Cash escrowed from the defendant at filing (the lien on cash equal to the claim). */
  courtBondCents: Cents;
  /** Court lien position on a disputed deed or shares. */
  lienPosition: string | null;
  status: "open" | "settled" | "judged" | "dismissed" | "withdrawn" | "appealed" | "closed";
  /** A structured ruling submitted by the Judge (LLM), stored as data. */
  ruling: JudgeRuling | null;
  outcome: CaseOutcome | null;
  offers: CaseOffer[];
  appeal: null | {
    by: SeatId;
    feeCents: Cents;
    counsel: CounselTier;
    hearingQuarter: number;
    status: "pending" | "upheld" | "reversed";
    pBp: number | null;
    roll: number | null;
  };
  counterOf: string | null;
  counterCase: string | null;
  /** Filed fee-free on a Summons (court square 3–4). */
  feeWaived: boolean;
  /** Opened automatically by the engine on an ambiguous breach. */
  automatic: boolean;
}

export interface Injunction {
  id: string;
  party: SeatId;
  beneficiary: SeatId;
  what: RestrictKind;
  target: RestrictTarget;
  untilQuarter: number;
  caseId: string;
}

export interface RepEntry {
  seat: SeatId;
  delta: number;
  reason: string;
  quarter: number;
}

export interface HandshakeFlow {
  contract: string;
  payer: SeatId;
  payee: SeatId;
  cents: Cents;
  quarter: number;
  audited: boolean;
}

export interface SeatCourtStats {
  casesWon: number;
  casesLost: number;
  frivolous: number;
  breaches: number;
  handshakesHonoured: number;
  handshakesBroken: number;
  contractsFulfilled: number;
}

export interface ContractsState {
  contracts: Record<string, ContractRecord>;
  cases: Record<string, CourtCase>;
  injunctions: Injunction[];
  /** Reputation deltas caused by contracts and the court (the reputation owner folds these in). */
  reputation: Record<string, number>;
  /** Scandal deltas caused by contracts and the court. */
  scandal: Record<string, number>;
  repLog: RepEntry[];
  handshakeFlows: HandshakeFlow[];
  /** Unaudited handshake money flows by seat, cents (read by the events Assessor and the politics audit fine). */
  undeclaredFlows: Record<string, number>;
  /** Seats audited this action: their undeclaredFlows reset at the next hook, after every module has read them. */
  auditClearPending: SeatId[];
  /** Summons (court square 3–4): `seat` may file one claim against `against` fee-free until `untilQuarter`. */
  freeFilings: Array<{ seat: SeatId; against: SeatId; untilQuarter: number }>;
  /** Jury duty (court square 5): the seat's next desk phase is skipped (turn number blocked). */
  juryDuty: Record<string, { pending: boolean; turn: number | null }>;
  /** Contempt of court (ignoring an injunction): the events module sends these seats to the Gaol. */
  contempt: Array<{ seat: SeatId; caseId: string; quarter: number; turn: number; handled: boolean }>;
  /** Audit fraud (undeclared handshake flows over ƒ1,000): for the events module (Gaol). */
  auditFraud: Array<{ seat: SeatId; cents: Cents; quarter: number }>;
  /** Gazette "Notices" column: registered contracts and published handshake breaches. */
  notices: Array<{ kind: "registered" | "breach" | "judgment"; ref: string; quarter: number; text: string }>;
  stats: Record<string, SeatCourtStats>;
  /** The quarter of each seat's last "contract fulfilled" Reputation award (at most one per quarter). */
  repAwardQuarter: Record<string, number>;
  /** Seats whose bankruptcy has already been processed. */
  bankruptHandled: SeatId[];
  /** Parties of a trigger chain currently executing (re-entrancy guard). */
  firing: number;
  /** Edition 3: gifts made by deal in this and the last quarter, reversible at the giver's receivership (absent before). */
  gifts?: Array<{ contract: string; from: SeatId; to: SeatId; cents: Cents; quarter: number; reversed: boolean }>;
}

export type { Clause, CollateralPledge, ContractDraft, EntityId };
