/**
 * The Contract DSL (GAME_DESIGN §13.3) as TypeScript types.
 *
 * A contract compiles to this JSON. It is what the engine runs, what the
 * multiplayer server stores and what the Notary's `draft_contract` tool emits
 * (the JSON Schema in ./schema.ts mirrors these types).
 *
 * Conventions: money in integer cents, percentages in basis points
 * (10000 = 100%), rates in bp per annum, quarters are absolute (Q1 Y1 = 1).
 * No optional properties: "none" is null, so the JSON is always complete.
 */
import type { Cents } from "../../math/money";
import type { SeatId, Ticker } from "../../core/types";

// ------------------------------------------------------------------ Assets

export type AssetRef =
  | { kind: "cash"; cents: Cents }
  | { kind: "deed"; square: number }
  | { kind: "shares"; ticker: Ticker; qty: number }
  | { kind: "bonds"; bond: string; units: number };

/** Collateral pledged by one party, escrowed at signing (registered contracts only). */
export interface CollateralPledge {
  party: SeatId;
  asset: AssetRef;
}

// ------------------------------------------------------------------ Conditions

export type CompareOp = "<" | "<=" | ">" | ">=" | "==";

/** Credit grades, best first (GAME_DESIGN §6.3). */
export const RATING_GRADES = ["AAA", "AA", "A", "BBB", "BB", "B", "CCC", "D"] as const;
export type RatingGrade = (typeof RATING_GRADES)[number];

export type Condition =
  | { kind: "cash"; party: SeatId; op: CompareOp; cents: Cents }
  /** Uses P_ref, the reference price excluding temporary impact (ECONOMY_MATH §8.7). */
  | { kind: "price"; ticker: Ticker; op: CompareOp; cents: Cents }
  | { kind: "owns"; party: SeatId; square: number }
  /** Compared by credit quality: `rating <= BB` means BB or worse. */
  | { kind: "rating"; party: SeatId; op: CompareOp; grade: RatingGrade }
  | { kind: "quarter"; op: CompareOp; n: number }
  | { kind: "in_condition"; party: SeatId; condition: string }
  | { kind: "and"; all: Condition[] }
  | { kind: "or"; any: Condition[] }
  | { kind: "not"; of: Condition };

// ------------------------------------------------------------------ Triggers

export type Trigger =
  /** When the contract takes effect (the last signature). */
  | { kind: "immediately" }
  /** During the end-of-quarter pipeline of quarter n (debt-service step). */
  | { kind: "at_quarter"; n: number }
  /** During the end-of-quarter pipeline of every quarter from..to inclusive. */
  | { kind: "every_quarter"; from: number; to: number }
  /** When `party` lands on `square`. */
  | { kind: "on_land"; party: SeatId; square: number }
  /**
   * When an event of `event` kind happens (optionally only for `party`). Kinds the
   * contracts module raises itself: quarter_end, three_doubles, bankrupt,
   * court_square, judgment. Other modules raise any kind with the internal
   * action `contracts/notify` (e.g. strike, disaster, margin_call, gaol, default).
   */
  | { kind: "on_event"; event: string; party: SeatId | null }
  /** The first check at which the condition holds (each close of business and quarter end). */
  | { kind: "if"; condition: Condition };

// ------------------------------------------------------------------ Clause actions

export type RestrictKind = "no_build" | "no_sell" | "no_bid";
export type RestrictTarget =
  | { kind: "square"; square: number }
  | { kind: "ward"; ward: number }
  | { kind: "ticker"; ticker: Ticker }
  | { kind: "any" };

export type LoanSchedule = "annuity" | "interest_only" | "bullet";

export type ClauseAction =
  | { kind: "pay"; from: SeatId; to: SeatId; cents: Cents }
  | { kind: "transfer_deed"; from: SeatId; to: SeatId; square: number }
  /**
   * `priceCents` is the consideration per share the receiver pays the giver at
   * execution (0 = a gift). Subject to the anti-gift rule (GAME_DESIGN §5.3).
   */
  | { kind: "transfer_shares"; from: SeatId; to: SeatId; ticker: Ticker; qty: number; priceCents: Cents }
  /**
   * Edition 3 (registered only): `from` sells a note it holds (a banking loan owed to it, by
   * position id) to `to` for `priceCents` in all; the debtor then owes `to`.
   */
  | { kind: "transfer_note"; from: SeatId; to: SeatId; position: string; priceCents: Cents }
  /** Edition 3 (registered only): `from` sells `units` of bond `bond` to `to` at `priceCents` a unit. */
  | { kind: "transfer_bonds"; from: SeatId; to: SeatId; bond: string; units: number; priceCents: Cents }
  /** `owner` passes `bp` of every rent collected on `square` to `beneficiary`. */
  | { kind: "rent_share"; owner: SeatId; beneficiary: SeatId; square: number; bp: number }
  /** `owner` waives the rent `beneficiary` would pay on `square`. */
  | { kind: "rent_waiver"; owner: SeatId; beneficiary: SeatId; square: number }
  /**
   * A European (exercised automatically at expiry if in the money, at P_ref) or
   * American (the holder may also exercise early) option on `qty` shares.
   * `premiumCents` (total) is paid holder → writer when the clause fires.
   */
  | {
      kind: "option";
      holder: SeatId;
      writer: SeatId;
      ticker: Ticker;
      qty: number;
      strikeCents: Cents;
      expiryQuarter: number;
      right: "call" | "put";
      settlement: "physical" | "cash";
      exercise: "european" | "american";
      premiumCents: Cents;
    }
  /**
   * `collateral` lists indices into the contract's `collateral`, each pledged by
   * the borrower. Payments fall due at each quarter end from the quarter after
   * origination; two consecutive misses on a secured loan forecloses.
   */
  | {
      kind: "loan";
      lender: SeatId;
      borrower: SeatId;
      principalCents: Cents;
      rateBp: number;
      termQuarters: number;
      schedule: LoanSchedule;
      collateral: number[];
    }
  /** `party` may not do `what` to `target` (blocked by the owning module when registered). */
  | { kind: "restrict"; party: SeatId; beneficiary: SeatId; what: RestrictKind; target: RestrictTarget }
  /**
   * `party` votes as `other` does on council `items`: 'all' items, a list of item
   * ids (exact) or 'support' (general support: ambiguous, court only).
   */
  | { kind: "vote_with"; party: SeatId; other: SeatId; items: "all" | "support" | string[] }
  /** A free-text gentleman's clause: registered only, ambiguous, enforceable only in court. */
  | { kind: "gentleman"; party: SeatId; beneficiary: SeatId; text: string };

export type ClauseKind = ClauseAction["kind"];

// ------------------------------------------------------------------ Penalties

export type Penalty =
  | { kind: "liquidated_damages"; cents: Cents }
  /** Forfeit the breaching party's escrowed collateral (indices into contract.collateral). */
  | { kind: "forfeit"; collateral: number[] }
  /** A lien for `cents` on an asset of the breaching party; it forecloses after a quarter unpaid. */
  | { kind: "lien"; asset: { kind: "deed"; square: number } | { kind: "shares"; ticker: Ticker; qty: number }; cents: Cents };

// ------------------------------------------------------------------ Clauses & contracts

export type Governing = "exact" | "ambiguous";

export interface Clause {
  /** Unique within the contract, e.g. "c1". */
  id: string;
  trigger: Trigger;
  action: ClauseAction;
  /** Applied automatically when the clause is breached (registered contracts only). */
  penalty: Penalty | null;
  /**
   * Fire again on every later trigger (on_land, on_event, if-edges). Ignored for
   * every_quarter (which repeats by definition) and for loan / option / standing clauses.
   */
  repeat: boolean;
  /** null = the contract's default (or the clause kind's nature, see GOVERNING_BY_KIND). */
  governing: Governing | null;
}

export interface ContractDraft {
  title: string;
  /** 2..8 distinct seats; every party must sign. */
  parties: SeatId[];
  clauses: Clause[];
  collateral: CollateralPledge[];
  /** Registered at the Bureau of Deeds (engine-enforced) or a handshake (reputation only). */
  registered: boolean;
  /** The quarter at whose end the contract lapses; null = open-ended. */
  expiryQuarter: number | null;
  governing: Governing;
}

/** Clauses whose performance is a single act. */
export const ONE_SHOT_KINDS: readonly ClauseKind[] = ["pay", "transfer_deed", "transfer_shares", "transfer_note", "transfer_bonds", "option", "loan"];
/** Clauses that, once fired, stand until the contract ends. */
export const STANDING_KINDS: readonly ClauseKind[] = ["rent_share", "rent_waiver", "restrict", "vote_with", "gentleman"];

/** Who is bound by a clause (the obligor), and who it protects (the beneficiary). */
export function clauseObligor(a: ClauseAction): SeatId {
  switch (a.kind) {
    case "pay":
    case "transfer_deed":
    case "transfer_shares":
    case "transfer_note":
    case "transfer_bonds":
      return a.from;
    case "rent_share":
    case "rent_waiver":
      return a.owner;
    case "option":
      return a.writer;
    case "loan":
      return a.borrower;
    case "restrict":
    case "vote_with":
    case "gentleman":
      return a.party;
  }
}

export function clauseBeneficiary(a: ClauseAction): SeatId {
  switch (a.kind) {
    case "pay":
    case "transfer_deed":
    case "transfer_shares":
    case "transfer_note":
    case "transfer_bonds":
      return a.to;
    case "rent_share":
    case "rent_waiver":
      return a.beneficiary;
    case "option":
      return a.holder;
    case "loan":
      return a.lender;
    case "restrict":
    case "gentleman":
      return a.beneficiary;
    case "vote_with":
      return a.other;
  }
}

/** Every seat a clause mentions. */
export function clauseSeats(c: Clause): SeatId[] {
  const out: SeatId[] = [];
  const a = c.action;
  const add = (s: SeatId) => {
    if (!out.includes(s)) out.push(s);
  };
  switch (a.kind) {
    case "pay":
    case "transfer_deed":
    case "transfer_shares":
    case "transfer_note":
    case "transfer_bonds":
      add(a.from);
      add(a.to);
      break;
    case "rent_share":
    case "rent_waiver":
      add(a.owner);
      add(a.beneficiary);
      break;
    case "option":
      add(a.holder);
      add(a.writer);
      break;
    case "loan":
      add(a.lender);
      add(a.borrower);
      break;
    case "restrict":
    case "gentleman":
      add(a.party);
      add(a.beneficiary);
      break;
    case "vote_with":
      add(a.party);
      add(a.other);
      break;
  }
  const t = c.trigger;
  if (t.kind === "on_land") add(t.party);
  if (t.kind === "on_event" && t.party) add(t.party);
  return out;
}

/**
 * Whether a clause is exact or ambiguous (GAME_DESIGN §13.3): pay, transfer_*,
 * rent_*, option and loan are always exact; restrict is exact unless the
 * contract or clause says ambiguous; vote_with is exact for listed items or
 * 'all' and ambiguous for general 'support'; gentleman's clauses are always
 * ambiguous.
 */
export function clauseGoverning(c: Clause, contractDefault: Governing): Governing {
  const a = c.action;
  switch (a.kind) {
    case "gentleman":
      return "ambiguous";
    case "vote_with":
      if (a.items === "support") return "ambiguous";
      return c.governing ?? contractDefault;
    case "restrict":
      return c.governing ?? contractDefault;
    default:
      return "exact";
  }
}
