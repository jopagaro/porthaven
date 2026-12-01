/**
 * Bourse module state. Lives at GameState.modules.bourse. Plain JSON only (no classes,
 * Maps, undefined or floats in money). Only this module writes it; others read it
 * through ctx.read("bourse").
 *
 * Fixed-point conventions (see params.ts):
 *   *E4 = share price in 1e-4 cents;  *E9 = log quantity in 1e-9 units;
 *   *Milli = multiplier × 1000;       *Bp = basis points.
 */
import type { Cents } from "../../math/money";
import type { BondId, SeatId, Ticker } from "../../core/types";

export interface CompanyState {
  ticker: Ticker;
  name: string;
  /** cyclical (§8.1–8.2), utility (§8.11) or ipo (a player's ward company, §8.10). */
  model: "cyclical" | "utility" | "ipo";
  listingPriceCents: Cents;
  /** P_ref: the price excluding temporary impact (§8.4, §8.7). */
  refE4: number;
  /** Temporary log impact T (mid = P_ref × e^T); decays 50% per roll. */
  tempE9: number;
  /** Crowd drift S (log per roll); S ← ρS each roll. */
  crowdE9: number;
  /** S as of the last tick: the crowd that can absorb an order this turn (trades this turn do not add to it). */
  absorbE9: number;
  /** Cumulative crowd drift applied in this episode (capped at ±60%). */
  crowdCumE9: number;
  /** This crowd episode's η × 1000. */
  etaMilli: number;
  /** The next tick's normal draw (× 1e9), pre-drawn so a Speculator can see it one tick early. */
  nextNoiseE9: number;
  /** P_ref at the last quarter-end (for big movers). */
  quarterOpenE4: number;
  /** Last four quarterly earnings E in cents, oldest first. */
  earningsHist: Cents[];
  lastRevenue: Cents;
  lastEbt: Cents;
  lossCarryForward: Cents;
  payoutBp: number;
  /** Permanent fixed-cost adjustment per quarter (e.g. Dockers unionise +ƒ100). */
  fixedCostAdj: Cents;
  /** Next quarter's EBT surprise (sum of tips / cards), bp. Cleared after use. */
  surpriseBp: number;
  /** News shock (log) applied at the next quarter-end price update. */
  pendingShockE9: number;
  /** Log shocks to apply at a later quarter-end (tips: takeover rumour, Harbourmaster raid). */
  scheduledShocks: Array<{ quarter: number; e9: number }>;
  /** DPS paid at step 4, removed from the price at step 5 (ex-dividend). */
  lastDpsCents: Cents;
  pillUsed: boolean;
  /** Utilities: political tariff multiplier T and the market's expected T. */
  tariffMilli: number;
  expectedTariffMilli: number | null;
  windfallLevyBp: number;
  windfallLevyUntilQuarter: number;
  usageMultMilli: number;
  /** Rate cases blocked until this quarter (inclusive). */
  rateFreezeUntilQuarter: number;
  /** IPO companies: the ward, founder and cash snapshot for earnings. */
  ward: number | null;
  founder: SeatId | null;
  cashSnapshot: Cents;
  /** Non-operating cash flows posted by the bourse this quarter (excluded from IPO earnings). */
  nonOperating: Cents;
  /** Fees MBP earned this quarter (commission, underwriting, short fees): counted in MBP's revenue. */
  feesThisQuarter: Cents;
  /** Bought out by the city (§8.11 municipalisation). */
  municipalised: boolean;
}

export interface TenderOffer {
  id: string;
  bidder: SeatId;
  ticker: Ticker;
  priceCents: Cents;
  /** Shares sought. */
  qty: number;
  escrowCents: Cents;
  openedQuarter: number;
  /** The offer resolves at this quarter's end. */
  closesQuarter: number;
  /** seat → shares tendered (irrevocable once the offer closes). */
  tenders: Partial<Record<SeatId, number>>;
  injunctionUsed: boolean;
  whiteKnightInvited: boolean;
  /** Edition 3: P_ref when the offer was made (the public tenders in step with the premium over it). */
  refAtOfferCents?: Cents;
}

export interface BondMeta {
  kind: "city" | "corporate" | "player";
  /** Last quarter whose coupon has been paid (issuedQuarter − 1 before the first). */
  lastPaidQuarter: number;
  /** Receiver's recovery estimate once defaulted, bp of claim. */
  recoveryBp: number;
  /** Original term in quarters. */
  tenor: number;
}

export interface TipState {
  id: string;
  card: number;
  text: string;
  ticker: Ticker | null;
  /** Direction shown to the seat: +1 up, −1 down. */
  direction: 1 | -1;
  /** True = genuine; false = a plant. Private to the holder (the UI must not show this). */
  genuine: boolean;
  source: "bourse" | "card" | "harbourmaster";
  drawnTurn: number;
  drawnQuarter: number;
  /** For "someone is short": the answer the tip gives. */
  revealsShort: boolean | null;
}

export interface BuyLot {
  turn: number;
  qty: number;
  /** Cash paid including commission. */
  cost: Cents;
}

export interface TripBook {
  /** Recent buys (long) within the Commission window. */
  buys: BuyLot[];
  /** Recent short sales (proceeds) within the window. */
  shorts: BuyLot[];
  /** Turn of the last rumour this seat planted on the ticker (null = none). */
  rumourTurn: number | null;
  /** Turn until which a report doubles the inquiry chance. */
  reportedUntilTurn: number | null;
  /** Last turn this seat bought (or covered) / sold (or shorted) this ticker: no crowd absorption after an opposite trade in the same turn. */
  lastBuyTurn: number | null;
  lastSellTurn: number | null;
  /** Closing trades matched against `buys` / `shorts` within the window: with the open lots they size the episode (§8.12 q). */
  closedBuys?: BuyLot[];
  closedShorts?: BuyLot[];
  /**
   * Permanent log impact (× 1e9, signed) this seat's own trades put into P_ref during quarter
   * `selfPermQuarter`. Net worth values the seat's own position without it (ECONOMY_MATH §8.7:
   * "your own position is valued as if you dumped it into your own impact"), so a large holder
   * cannot raise its score by buying on the last turn (§13.9; audit).
   */
  selfPermE9?: number;
  selfPermQuarter?: number;
  /** Shares traded in this ticker during turn `insiderTurn` (the insider rule counts the whole turn, however split). */
  insiderTurn?: number | null;
  insiderQty?: number;
}

export interface RumourState {
  seat: SeatId;
  ticker: Ticker;
  direction: 1 | -1;
  believed: boolean;
  turn: number;
}

export interface QuarterCounters {
  tramLandings: number;
  /** Σ lot buildSpend at the start of the quarter. */
  buildSpendSnapshot: Cents;
  publicWorks: Cents;
  scandalStories: number;
  bigMovers: number;
  /** Edition 3: the ward levy received this quarter, by ticker (absent before edition 3). */
  levy?: Record<Ticker, Cents>;
}

export interface BourseState {
  /** Tickers in listing order (the 8 founders first, then IPOs). */
  order: Ticker[];
  companies: Record<Ticker, CompanyState>;
  counters: QuarterCounters;
  /** σ multiplier (Speculative Mania) × 1000, active through `sigmaMultUntilQuarter`. */
  sigmaMultMilli: number;
  sigmaMultUntilQuarter: number;
  /** Margin maintenance override (MBP bank run), active through `maintenanceUntilTurn`. */
  maintenanceOverrideBp: number | null;
  maintenanceUntilTurn: number;
  /** Margin calls outstanding: margin position id → turn the call was issued. */
  marginCalls: Record<string, number>;
  offers: Record<string, TenderOffer>;
  /** Last completed offer per ticker (for the 90% squeeze-out, open until the end of the quarter after `quarter`). */
  lastOfferPrice: Record<Ticker, { bidder: SeatId; priceCents: Cents; quarter: number }>;
  bondMeta: Record<BondId, BondMeta>;
  tips: Partial<Record<SeatId, TipState[]>>;
  rumours: RumourState[];
  trips: Partial<Record<SeatId, Record<Ticker, TripBook>>>;
  /** Opening bell spend per seat (cents at listing prices). */
  openingBell: Partial<Record<SeatId, Cents>>;
  /** Cumulative scandal and Reputation deltas the bourse has caused, for the owning module to read. */
  scandal: Partial<Record<SeatId, number>>;
  reputation: Partial<Record<SeatId, number>>;
  /** MBP positions already counted as defaulted in MBP's earnings. */
  defaultsSeen: string[];
  /** Tip 10: an Exchequer surprise the macro module may honour next quarter (bp, signed). */
  macroSurprise: { quarter: number; bp: number } | null;
  /** Inquiries opened by the Bourse Commission (Gazette). */
  inquiries: Array<{ seat: SeatId; ticker: Ticker; turn: number; quarter: number; profit: Cents; fine: Cents }>;
  /** Cost basis per seat and ticker (for the Capital Gains Bill), cents. */
  basis: Partial<Record<SeatId, Record<Ticker, { qty: number; cost: Cents }>>>;
}
