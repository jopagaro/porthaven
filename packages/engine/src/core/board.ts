/**
 * The canonical 40-square board (GAME_DESIGN §2.1–2.3). All money in integer cents.
 */
import type { Cents } from "../math/money";
import type { DevLevel, Ticker } from "./types";

export const BOARD_SIZE = 40;

export type WardId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export type WardTier = "industrial" | "working" | "merchant" | "premium";
export type CornerKind = "customsHouse" | "gaol" | "bourse" | "court";
export type CardDeck = "gazette" | "memo";
export type UtilityId = "waterworks" | "gasLight" | "telephone" | "power";
export type TramId = "harbour" | "market" | "canal" | "heights";

export interface WardInfo {
  id: WardId;
  name: string;
  tier: WardTier;
  /** Street squares, ascending; the last one is the premium street. */
  streets: number[];
  /** Base list price of an ordinary street in the ward. */
  price: Cents;
  baseRent: Cents;
  buildCost: Cents;
  /** Highest level allowed without a council variance (§2.3). Tower always needs one. */
  zoningCap: DevLevel;
}

interface SquareBase {
  index: number;
  name: string;
}
export interface CornerSquare extends SquareBase {
  kind: "corner";
  corner: CornerKind;
}
export interface StreetSquare extends SquareBase {
  kind: "street";
  ward: WardId;
  /** True for the highest-numbered street of its ward (+ƒ20 price, +ƒ2 rent). */
  premium: boolean;
  price: Cents;
  baseRent: Cents;
  buildCost: Cents;
  mortgageValue: Cents;
}
export interface TramSquare extends SquareBase {
  kind: "tram";
  tram: TramId;
  price: Cents;
  mortgageValue: Cents;
  /** Operating company. */
  operator: Ticker;
}
export interface UtilitySquare extends SquareBase {
  kind: "utility";
  utility: UtilityId;
  price: Cents;
  mortgageValue: Cents;
  /** Operating listed company, or null if none is listed (Telephone Exchange). */
  operator: Ticker | null;
}
export interface CardSquare extends SquareBase {
  kind: "card";
  deck: CardDeck;
}
export interface TaxSquare extends SquareBase {
  kind: "tax";
  tax: "income" | "luxury";
}

export type Square = CornerSquare | StreetSquare | TramSquare | UtilitySquare | CardSquare | TaxSquare;
export type OwnableSquare = StreetSquare | TramSquare | UtilitySquare;

const f = (florins: number): Cents => florins * 100;

// ------------------------------------------------------------------ Wards (§2.2, §2.3 zoning)

export const WARDS: readonly WardInfo[] = [
  { id: 1, name: "The Docks", tier: "industrial", streets: [1, 3], price: f(60), baseRent: f(4), buildCost: f(50), zoningCap: 2 },
  { id: 2, name: "Tannery Hill", tier: "industrial", streets: [6, 8, 9], price: f(100), baseRent: f(6), buildCost: f(50), zoningCap: 2 },
  { id: 3, name: "Old Market", tier: "working", streets: [11, 13, 14], price: f(140), baseRent: f(10), buildCost: f(100), zoningCap: 3 },
  { id: 4, name: "Foundry Quarter", tier: "working", streets: [16, 18, 19], price: f(180), baseRent: f(14), buildCost: f(100), zoningCap: 3 },
  { id: 5, name: "Canal District", tier: "merchant", streets: [21, 23], price: f(220), baseRent: f(18), buildCost: f(150), zoningCap: 3 },
  { id: 6, name: "University Heights", tier: "merchant", streets: [26, 27, 29], price: f(260), baseRent: f(22), buildCost: f(150), zoningCap: 2 },
  { id: 7, name: "Embassy Row", tier: "premium", streets: [31, 32, 34], price: f(300), baseRent: f(26), buildCost: f(200), zoningCap: 2 },
  { id: 8, name: "Crown Heights", tier: "premium", streets: [37, 39], price: f(350), baseRent: f(35), buildCost: f(200), zoningCap: 2 },
];

export const PREMIUM_STREET_PRICE_BONUS: Cents = f(20);
export const PREMIUM_STREET_RENT_BONUS: Cents = f(2);

// ------------------------------------------------------------------ Development ladder (§2.3)

export interface DevLevelInfo {
  level: DevLevel;
  name: string;
  /** Rent multiplier × base. */
  rentMult: number;
  /** Usage weight for utilities (B = Σ weights). */
  usageWeight: number;
}

export const DEV_LEVELS: readonly DevLevelInfo[] = [
  { level: 0, name: "Lot", rentMult: 1, usageWeight: 0 },
  { level: 1, name: "Terrace", rentMult: 5, usageWeight: 1 },
  { level: 2, name: "Tenement", rentMult: 15, usageWeight: 2 },
  { level: 3, name: "Block", rentMult: 45, usageWeight: 4 },
  { level: 4, name: "Tower", rentMult: 80, usageWeight: 6 },
];
/** An undeveloped Lot in a chartered ward pays double. */
export const CHARTER_LOT_MULT = 2;
export const MAX_LEVEL: DevLevel = 4;
/** Demolition / sale back to the city refunds 50% of build cost per level. */
export const DEMOLITION_REFUND_BP = 5000;

// ------------------------------------------------------------------ Trams & utilities (§2.2, §10)

export const TRAM_PRICE: Cents = f(200);
/** Landing fee by number of lines owned by the same holder (1..4). */
export const TRAM_FEES: readonly Cents[] = [f(25), f(50), f(100), f(200)];
export const UTILITY_PRICE: Cents = f(150);

export interface UtilityInfo {
  id: UtilityId;
  name: string;
  /** Board square, or null for the off-board Power Station. */
  square: number | null;
  operator: Ticker | null;
  /** Base tariff per usage unit, cents (ECONOMY_MATH §10.3). */
  baseTariff: Cents;
}

export const UTILITIES: readonly UtilityInfo[] = [
  { id: "waterworks", name: "Porthaven Waterworks", square: 12, operator: "PWW", baseTariff: 200 },
  { id: "gasLight", name: "Gas & Light Co.", square: 24, operator: "GLC", baseTariff: 250 },
  { id: "telephone", name: "Telephone Exchange", square: 28, operator: null, baseTariff: 150 },
  { id: "power", name: "Power Station", square: null, operator: null, baseTariff: 300 },
];

// ------------------------------------------------------------------ Taxes (§3.5)

export const ASSESSOR_FLAT: Cents = f(150);
export const ASSESSOR_NET_WORTH_BP = 800;
export const ASSESSOR_AUDIT_PENALTY_BP = 2500;
export const LUXURY_LEVY_FLAT: Cents = f(100);
export const LUXURY_LEVY_PER_TOWER: Cents = f(25);

// ------------------------------------------------------------------ Special squares

export const SQUARE_CUSTOMS_HOUSE = 0;
export const SQUARE_ASSESSOR = 4;
export const SQUARE_GAOL = 10;
export const SQUARE_BOURSE = 20;
export const SQUARE_COURT = 30;
export const SQUARE_LUXURY_LEVY = 38;
export const GAZETTE_SQUARES: readonly number[] = [2, 17, 33];
export const MEMO_SQUARES: readonly number[] = [7, 22, 36];
export const TRAM_SQUARES: readonly number[] = [5, 15, 25, 35];
export const UTILITY_SQUARES: readonly number[] = [12, 24, 28];

// ------------------------------------------------------------------ The board (§2.1)

function street(index: number, name: string, wardId: WardId): StreetSquare {
  const ward = WARDS[wardId - 1]!;
  const premium = ward.streets[ward.streets.length - 1] === index;
  const price = ward.price + (premium ? PREMIUM_STREET_PRICE_BONUS : 0);
  return {
    index,
    name,
    kind: "street",
    ward: wardId,
    premium,
    price,
    baseRent: ward.baseRent + (premium ? PREMIUM_STREET_RENT_BONUS : 0),
    buildCost: ward.buildCost,
    mortgageValue: price / 2,
  };
}
const tram = (index: number, name: string, id: TramId): TramSquare => ({
  index,
  name,
  kind: "tram",
  tram: id,
  price: TRAM_PRICE,
  mortgageValue: TRAM_PRICE / 2,
  operator: "PTC",
});
const utility = (index: number, name: string, id: UtilityId, operator: Ticker | null): UtilitySquare => ({
  index,
  name,
  kind: "utility",
  utility: id,
  price: UTILITY_PRICE,
  mortgageValue: UTILITY_PRICE / 2,
  operator,
});
const card = (index: number, deck: CardDeck): CardSquare => ({
  index,
  name: deck === "gazette" ? "Gazette" : "Ministry Memo",
  kind: "card",
  deck,
});
const corner = (index: number, name: string, c: CornerKind): CornerSquare => ({ index, name, kind: "corner", corner: c });

export const BOARD: readonly Square[] = [
  corner(0, "Customs House", "customsHouse"),
  street(1, "Wharf Row", 1),
  card(2, "gazette"),
  street(3, "Chandler's Lane", 1),
  { index: 4, name: "Assessor's Office", kind: "tax", tax: "income" },
  tram(5, "Harbour Tramway", "harbour"),
  street(6, "Tanner's Yard", 2),
  card(7, "memo"),
  street(8, "Hide Street", 2),
  street(9, "Lime Kiln Road", 2),
  corner(10, "Debtors' Gaol", "gaol"),
  street(11, "Corn Exchange", 3),
  utility(12, "Porthaven Waterworks", "waterworks", "PWW"),
  street(13, "Fishmonger's Row", 3),
  street(14, "Guildhall Lane", 3),
  tram(15, "Market Tramway", "market"),
  street(16, "Bellows Street", 4),
  card(17, "gazette"),
  street(18, "Anvil Row", 4),
  street(19, "Smelter's Way", 4),
  corner(20, "The Bourse", "bourse"),
  street(21, "Lock Street", 5),
  card(22, "memo"),
  street(23, "Barge Walk", 5),
  utility(24, "Gas & Light Co.", "gasLight", "GLC"),
  tram(25, "Canal Tramway", "canal"),
  street(26, "Scholar's Gate", 6),
  street(27, "Observatory Rise", 6),
  utility(28, "Telephone Exchange", "telephone", null),
  street(29, "Lyceum Crescent", 6),
  corner(30, "Court of Chancery", "court"),
  street(31, "Consulate Square", 7),
  street(32, "Legation Walk", 7),
  card(33, "gazette"),
  street(34, "Ambassador's Mile", 7),
  tram(35, "Heights Tramway", "heights"),
  card(36, "memo"),
  street(37, "Crown Terrace", 8),
  { index: 38, name: "Luxury Levy", kind: "tax", tax: "luxury" },
  street(39, "Sovereign Parade", 8),
];

// ------------------------------------------------------------------ Lookups

export function square(index: number): Square {
  const s = BOARD[index];
  if (!s) throw new RangeError(`no square ${index}`);
  return s;
}

export function isOwnable(s: Square): s is OwnableSquare {
  return s.kind === "street" || s.kind === "tram" || s.kind === "utility";
}

export function ownableSquare(index: number): OwnableSquare | null {
  const s = square(index);
  return isOwnable(s) ? s : null;
}

export function ward(id: WardId): WardInfo {
  return WARDS[id - 1]!;
}

export function wardOfSquare(index: number): WardInfo | null {
  const s = square(index);
  return s.kind === "street" ? ward(s.ward) : null;
}

export const OWNABLE_SQUARES: readonly number[] = BOARD.filter(isOwnable).map((s) => s.index);
export const STREET_SQUARES: readonly number[] = BOARD.filter((s) => s.kind === "street").map((s) => s.index);

/**
 * Printed rent (all modifiers 1.0) for a street at a level. A Lot (level 0) in a
 * chartered ward pays CHARTER_LOT_MULT × base.
 */
export function printedRent(index: number, level: DevLevel, chartered: boolean): Cents {
  const s = square(index);
  if (s.kind !== "street") throw new Error(`square ${index} is not a street`);
  const mult = level === 0 && chartered ? CHARTER_LOT_MULT : DEV_LEVELS[level]!.rentMult;
  return s.baseRent * mult;
}

/** Tram landing fee for a holder owning `linesOwned` lines (1..4). */
export function tramFee(linesOwned: number): Cents {
  if (linesOwned < 1) return 0;
  return TRAM_FEES[Math.min(linesOwned, 4) - 1]!;
}

/** Forward distance from `from` to `to` around the board (0..39). */
export function distanceForward(from: number, to: number): number {
  return (((to - from) % BOARD_SIZE) + BOARD_SIZE) % BOARD_SIZE;
}
