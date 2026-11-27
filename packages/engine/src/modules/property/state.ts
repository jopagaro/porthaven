/**
 * Property module state. Lives at GameState.modules.property. Plain JSON only (no
 * classes, Maps, undefined or floats in money). Only this module writes it; others
 * read it through ctx.read("property") (or the calculators exported from ./index)
 * and change it through the internal actions listed in ./actions.ts.
 *
 * Indices (LVI, multipliers) are integer millis (1.000 = 1000). Percent changes are
 * integer basis points of percent (5% = 500).
 *
 * Council levers (land-tax rate, zoning variances, rent control, tariffs, tram-fee
 * bonus, the Power Station, public holidays, outage rounds) live in politics state;
 * crime, strikes, timed rent modifiers and rent-policy locks/caps live in events
 * state. Property reads them (see calc.ts, "Inputs from other modules").
 */
import type { Cents } from "../../math/money";
import type { EntityId, SeatId } from "../../core/types";
import type { UtilityId } from "../../core/board";

export type RentPolicy = "benevolent" | "fair" | "firm" | "gouging";
export type CyclePhase = "recovery" | "expansion" | "boom" | "overheating" | "contraction" | "bust";

/** Per-ward indices and flags (GAME_DESIGN §2.4, §11.1). Keyed by ward id "1".."8". */
export interface WardState {
  /** Land Value Index in millis, clamped to 400..2500. Starts at 1000. */
  lviMillis: number;
  blighted: boolean;
  gentrified: boolean;
  /** Rent policy chosen by the charter holder (§11.1). Applies only while `policySetBy` still holds the charter. */
  policy: RentPolicy;
  policySetBy: EntityId | null;
  /**
   * A change the holder asked for, in force from `fromQuarter` (the next quarter). Changes never
   * apply mid-quarter, so the policy that earned the quarter's rents is the one strikes and mood
   * are judged on (no gouge-all-quarter, benevolent-at-the-bell round trip).
   */
  nextPolicy?: { policy: RentPolicy; by: EntityId; fromQuarter: number } | null;
  /** Counters for this quarter's ΔLVI (reset after cityIndices). newLevelsThisQuarter is net of demolitions (may go negative; ΔLVI counts max(0, n)). */
  newLevelsThisQuarter: number;
  towersBuiltThisQuarter: number;
  foreclosuresThisQuarter: number;
  /** Quarter numbers of foreclosures in this ward (kept for the last 4 quarters; blight rule). */
  foreclosureQuarters: number[];
  /** One-off bill effects queued for the next ΔLVI update, in bp of percent. */
  pendingLviBp: number;
  /** The last quarterly ΔLVI applied, in bp of percent (for the Gazette / show-working card). */
  lastDeltaBp: number;
}

/** A level under construction (§2.3: "Construction takes one turn"). */
export interface ConstructionState {
  square: number;
  /** The level the street reaches when the scaffolding comes down. */
  targetLevel: 0 | 1 | 2 | 3 | 4;
  /** Global turn number when building started; completes at the owner's next turn start. */
  startedTurn: number;
  /** Cash paid, in cents. */
  cost: Cents;
}

/** Utility bookkeeping published for the Gazette and the bourse (ECONOMY_MATH §10.3). */
export interface UtilityLedger {
  id: UtilityId;
  /** Royalty paid to the holder at the last utilities step. */
  lastRoyalty: Cents;
  /** Usage U at the last utilities step, ×10. */
  lastUsageX10: number;
  /** Usage revenue Rv at the last utilities step (display). */
  lastRevenue: Cents;
}

/** A temporary rent modifier other modules can add (outages, holidays, derailments). */
export interface RentEffect {
  id: string;
  /** 'all' = every street; 'ward' = streets of `ward`; 'trams' = tram fees; 'utilities' = utility landing fees. */
  scope: "all" | "ward" | "trams" | "utilities";
  ward: number | null;
  multMillis: number;
  /** Last global turn number (inclusive) the effect applies to. */
  untilTurn: number;
  reason: string;
}

export type AuctionSubject = { kind: "lot"; square: number };

/** Declined purchase → English auction (§3.4). */
export interface EnglishAuction {
  id: string;
  kind: "english";
  subject: AuctionSubject;
  listPrice: Cents;
  openingBid: Cents;
  increment: Cents;
  /** Current high bid, or null before the first bid. */
  highBid: Cents | null;
  leader: SeatId | null;
  /** Seats still in the bidding (human and AI), in seat order. */
  bidders: SeatId[];
  /** AI seats' private limits (min(V, 60% cash), §3.4), in cents. */
  aiLimits: Record<string, Cents>;
  /** The seat whose decline opened the auction. */
  initiator: SeatId | null;
  pendingId: string | null;
  /**
   * The standing high bid, held in ESCROW while the auction waits on human bidders, so the
   * leader cannot spend it away and void the sale. Released when outbid or at the hammer.
   */
  escrow?: { seat: SeatId; cents: Cents } | null;
}

export interface LiquidationClaim {
  to: EntityId;
  cents: Cents;
  /** Optional reference (a position id) echoed back in the settlement event. */
  ref: string | null;
}

/** Sealed-bid second-price liquidation auction (§3.4, §15, ECONOMY_MATH §12.2). */
export interface SealedAuction {
  id: string;
  kind: "sealed";
  subject: AuctionSubject;
  reason: "foreclosure" | "receivership" | "bankruptcy" | "landSale" | "other";
  seller: EntityId;
  /** 40% of assessed value at the start of the auction (a land sale sets its own), in cents. */
  reserve: Cents;
  /** Submitted bids; 0 = no bid. Hidden from the Docket until the reveal. */
  bids: Record<string, Cents>;
  /** Human seats that have not submitted yet. */
  awaiting: SeatId[];
  /** Paid from the proceeds, in order, after any property mortgage and before the rest goes to `proceedsTo`. */
  claims: LiquidationClaim[];
  proceedsTo: EntityId;
  ifUnsold: "keep" | "city" | "creditor";
  pendingId: string | null;
}

export type Auction = EnglishAuction | SealedAuction;

export interface PropertyState {
  wards: Record<string, WardState>;
  utilities: Record<UtilityId, UtilityLedger>;
  construction: ConstructionState[];
  rentEffects: RentEffect[];
  auctions: Auction[];
  /** Indictment (§12.2): the entity's charters are suspended up to and including this quarter. */
  charterSuspendedUntil: Record<string, number>;
  /** Self-Made background: the quarter in which the seat last used its 25% build discount. */
  selfMadeDiscountQuarter: Record<string, number>;
  /** Last events effect seq and politics notice seq consumed. */
  eventsSeq: number;
  politicsSeq: number;

  // ---- Read-only mirrors for other modules (refreshed after every property hook/action)
  /** LVI by ward id "1".."8", millis. */
  lvi: Record<string, number>;
  blightedWards: number[];
  gentrifiedWards: number[];
  /** The charter holder's chosen rent policy by ward id ("fair" when none). Events applies its locks/caps on top. */
  rentPolicy: Record<string, RentPolicy>;
  /** Assessed value of every owned deed by square, cents. */
  assessed: Record<string, Cents>;
}
