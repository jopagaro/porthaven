/**
 * Property module actions and events. Every type starts with "property/".
 *
 * Player actions carry the acting `seat`. Internal actions (marked INTERNAL) are
 * listed in `propertyModule.internalActions`: players cannot submit them, other
 * modules send them with ctx.dispatch.
 */
import type { Cents } from "../../math/money";
import type { DevLevel, EntityId, SeatId } from "../../core/types";
import type { UtilityId } from "../../core/board";
import type { AuctionSubject, RentPolicy } from "./state";

export type WardRef = number | "all";

export type PropertyAction =
  // ---- Buying and auctions (§3.4)
  | { type: "property/buy"; seat: SeatId; square: number }
  | { type: "property/decline"; seat: SeatId; square: number }
  | { type: "property/bid"; seat: SeatId; auction: string; cents: Cents }
  | { type: "property/pass"; seat: SeatId; auction: string }
  | { type: "property/sealedBid"; seat: SeatId; auction: string; cents: Cents }
  // ---- Desk actions (§2.3, §6.1, §11.1, §10.3)
  | { type: "property/build"; seat: SeatId; square: number }
  | { type: "property/demolish"; seat: SeatId; square: number }
  | { type: "property/mortgage"; seat: SeatId; square: number }
  | { type: "property/redeem"; seat: SeatId; square: number }
  | { type: "property/setRentPolicy"; seat: SeatId; ward: number; policy: RentPolicy }
  | { type: "property/payArrears"; seat: SeatId }
  // ---- INTERNAL: events / politics (cards, bills, disasters, scandal)
  | { type: "property/adjustLvi"; ward: WardRef; pctBp: number; when: "now" | "nextUpdate" }
  | { type: "property/addRentEffect"; scope: "all" | "ward" | "trams" | "utilities"; ward: number | null; multMillis: number; rounds: number; reason: string }
  | { type: "property/clearRentEffects"; reason: string; ward: number | null }
  | { type: "property/destroyLevels"; square: number; levels: number }
  | { type: "property/suspendCharters"; seat: SeatId; quarters: number }
  // ---- INTERNAL: banking / contracts (insolvency, deed transfers)
  | {
      type: "property/liquidate";
      square: number;
      reason: "foreclosure" | "receivership" | "bankruptcy" | "landSale" | "other";
      claims: Array<{ to: EntityId; cents: Cents; ref: string | null }>;
      proceedsTo: EntityId | null;
      ifUnsold: "keep" | "city" | "creditor";
    }
  | { type: "property/sellBuildings"; square: number }
  | { type: "property/transferDeed"; square: number; to: EntityId }
  | { type: "property/applyPositionPayment"; position: string; cents: Cents };

export type PropertyEvent =
  | { type: "property/offered"; seat: SeatId; square: number; price: Cents }
  | { type: "property/bought"; seat: SeatId; square: number; price: Cents }
  | { type: "property/declined"; seat: SeatId; square: number }
  | { type: "property/auctionOpened"; auction: string; kind: "english" | "sealed"; subject: AuctionSubject; minimum: Cents; bidders: SeatId[] }
  | { type: "property/bidPlaced"; auction: string; seat: SeatId; cents: Cents; ai: boolean }
  | { type: "property/bidderOut"; auction: string; seat: SeatId; why: "passed" | "limit" | "cash" }
  | { type: "property/sealedBidSubmitted"; auction: string; seat: SeatId }
  | { type: "property/auctionWon"; auction: string; seat: SeatId; price: Cents; subject: AuctionSubject; bids: Record<string, Cents> | null }
  | { type: "property/landSaleOffered"; square: number; holder: EntityId; reserve: Cents }
  | { type: "property/auctionUnsold"; auction: string; subject: AuctionSubject; bids: Record<string, Cents> | null }
  | {
      type: "property/liquidationSettled";
      auction: string;
      square: number;
      reason: string;
      buyer: EntityId | null;
      price: Cents;
      distribution: Array<{ to: EntityId; cents: Cents; ref: string | null }>;
      mortgageDeficiency: Cents;
    }
  | {
      type: "property/rentPaid";
      payer: SeatId;
      owner: EntityId;
      square: number;
      cents: Cents;
      kind: "rent" | "tram" | "utility";
      /** Edition 3: the ward levy taken from what was paid, and the company it went to. */
      levyCents?: Cents;
      levyTo?: string;
      /** Edition 3: the part the tenant could not pay, held as an unpaid claim (position `unpaidPosition`). */
      unpaidCents?: Cents;
      unpaidPosition?: string;
    }
  /** Edition 3: an unpaid landing fee is settled once the tenant's cash is back above zero. */
  | { type: "property/unpaidRentSettled"; position: string; payer: EntityId; owner: EntityId; square: number; cents: Cents; levyCents: Cents }
  | { type: "property/rentWaived"; payer: SeatId; owner: EntityId; square: number; why: string }
  | { type: "property/constructionStarted"; owner: EntityId; square: number; level: DevLevel; cost: Cents }
  | { type: "property/constructionCompleted"; owner: EntityId | null; square: number; level: DevLevel }
  | { type: "property/demolished"; owner: EntityId; square: number; level: DevLevel; refund: Cents }
  | { type: "property/levelsDestroyed"; owner: EntityId | null; square: number; level: DevLevel }
  | { type: "property/mortgaged"; seat: SeatId; square: number; principal: Cents; position: string }
  | { type: "property/redeemed"; seat: EntityId; square: number; paid: Cents }
  | { type: "property/mortgageServiced"; debtor: EntityId; square: number | null; due: Cents; paid: Cents; missed: boolean; misses: number }
  | { type: "property/foreclosure"; debtor: EntityId; square: number; position: string }
  | { type: "property/landTax"; entity: EntityId; charged: Cents; paid: Cents; arrears: Cents }
  | { type: "property/utilityRoyalty"; utility: UtilityId; holder: EntityId; usageX10: number; revenue: Cents; royalty: Cents }
  | { type: "property/wardIndices"; ward: number; lviMillis: number; deltaBp: number; blighted: boolean; gentrified: boolean }
  | { type: "property/wardFlag"; ward: number; flag: "blighted" | "gentrified"; on: boolean }
  | { type: "property/charterChanged"; ward: number; from: EntityId | null; to: EntityId | null }
  | { type: "property/rentPolicySet"; ward: number; policy: RentPolicy; by: EntityId | null }
  | { type: "property/deedTransferred"; square: number; from: EntityId | null; to: EntityId | null; price: Cents }
  | { type: "property/modifierChanged"; what: string; ward: number | null; value: number };

/** Answers to an offer or an auction the seat was invited to (GAME_DESIGN §3.7); every other property action is own-turn. */
export const PROPERTY_ANSWER_ACTIONS = ["property/buy", "property/decline", "property/bid", "property/pass", "property/sealedBid"] as const;
