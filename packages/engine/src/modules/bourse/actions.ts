/**
 * Bourse module actions and events. Every action type starts with "bourse/" (that is
 * how the reducer routes it); every event type also starts with "bourse/".
 * Player actions carry the acting `seat`. Internal actions (listed in
 * BOURSE_INTERNAL_ACTIONS) may only be sent by other modules through ctx.dispatch.
 */
import type { Cents } from "../../math/money";
import type { BondId, EntityId, PositionId, SeatId, Ticker } from "../../core/types";

// ------------------------------------------------------------------ Player actions

export type BoursePlayerAction =
  /**
   * Buy `qty` shares from the jobber; `borrow` (cents) is an optional margin loan (≤ 50% of the pledged value).
   * `priceCents` (edition 3, LAN fix 2): the price a share the order slip showed (the mid, to the cent);
   * the order is refused if the price has moved since.
   */
  | { type: "bourse/buy"; seat: SeatId; ticker: Ticker; qty: number; borrow?: Cents; priceCents?: Cents }
  | { type: "bourse/sell"; seat: SeatId; ticker: Ticker; qty: number; priceCents?: Cents }
  /** Before the first roll: up to ƒ500 of shares at listing prices (GAME_DESIGN §3.2). */
  | { type: "bourse/openingBell"; seat: SeatId; ticker: Ticker; qty: number }
  | { type: "bourse/repayMargin"; seat: SeatId; ticker: Ticker; cents: Cents }
  | { type: "bourse/short"; seat: SeatId; ticker: Ticker; qty: number; priceCents?: Cents }
  | { type: "bourse/cover"; seat: SeatId; ticker: Ticker; qty: number; priceCents?: Cents }
  | { type: "bourse/rumour"; seat: SeatId; ticker: Ticker; direction: 1 | -1 }
  | { type: "bourse/report"; seat: SeatId; target: SeatId; ticker: Ticker }
  | { type: "bourse/buyBond"; seat: SeatId; bond: BondId; units: number }
  | { type: "bourse/sellBond"; seat: SeatId; bond: BondId; units: number }
  /** Issue bonds as the seat, or (issuer = ticker) for a company the seat controls. */
  | { type: "bourse/issueBond"; seat: SeatId; units: number; quarters: number; issuer?: Ticker }
  | { type: "bourse/ipo"; seat: SeatId; ward: number; ticker: Ticker; floatBp: number }
  | { type: "bourse/tenderOffer"; seat: SeatId; ticker: Ticker; priceCents: Cents; qty: number }
  | { type: "bourse/tender"; seat: SeatId; offer: string; qty: number }
  | { type: "bourse/withdrawTender"; seat: SeatId; offer: string }
  | { type: "bourse/squeezeOut"; seat: SeatId; ticker: Ticker }
  | { type: "bourse/setPayout"; seat: SeatId; ticker: Ticker; payoutBp: number }
  | { type: "bourse/poisonPill"; seat: SeatId; ticker: Ticker }
  | { type: "bourse/injunction"; seat: SeatId; offer: string }
  | { type: "bourse/inviteWhiteKnight"; seat: SeatId; offer: string }
  /** Edition 3: the Chair borrows from the company (ƒ10 steps) against their own shares, which are locked. */
  | { type: "bourse/chairLoan"; seat: SeatId; ticker: Ticker; cents: Cents }
  | { type: "bourse/repayChairLoan"; seat: SeatId; ticker: Ticker; cents: Cents };

// ------------------------------------------------------------------ Internal actions (ctx.dispatch only)

export type BourseInternalAction =
  /**
   * News. target 'price' moves P_ref now; 'quarterEnd' queues a log shock for the next
   * quarter-end update; 'earnings' surprises next quarter's EBT; 'crowd' adds crowd drift.
   * ticker null = every listed company.
   */
  | { type: "bourse/shock"; ticker: Ticker | null; bp: number; target: "price" | "quarterEnd" | "earnings" | "crowd" }
  | { type: "bourse/sigma"; multMilli: number; quarters: number }
  | { type: "bourse/maintenance"; bp: number; turns: number }
  | { type: "bourse/fixedCost"; ticker: Ticker; cents: Cents }
  | { type: "bourse/news"; kind: "scandalStory"; count: number }
  | { type: "bourse/publicWorks"; cents: Cents }
  /** Edition 3: the ward levy on street rent (property), counted in the ward company's quarterly revenue. */
  | { type: "bourse/wardLevy"; ticker: Ticker; cents: Cents }
  | { type: "bourse/tariff"; ticker: Ticker; multMilli: number }
  | { type: "bourse/expectedTariff"; ticker: Ticker; multMilli: number | null }
  | { type: "bourse/windfallLevy"; ticker: Ticker; bp: number; quarters: number }
  | { type: "bourse/rateFreeze"; ticker: Ticker; quarters: number }
  | { type: "bourse/franchiseExtension"; ticker: Ticker; bp: number }
  | { type: "bourse/municipalise"; ticker: Ticker; fairBp: number }
  | { type: "bourse/drawTip"; seat: SeatId; source: "card" | "harbourmaster" }
  | { type: "bourse/delayOffer"; offer: string }
  | { type: "bourse/liquidate"; seat: SeatId }
  | { type: "bourse/issueCityBonds"; units: number; quarters: number }
  /**
   * Edition 3, from the receiver (banking): it paid `paidCents` on a Chair's loan (a bourse
   * position). The receivership settles the claim: the rest is written off and the loan closes.
   */
  | { type: "bourse/settleClaim"; position: PositionId; paidCents: Cents; claimCents: Cents };

export type BourseAction = BoursePlayerAction | BourseInternalAction;

export const BOURSE_INTERNAL_ACTIONS = [
  "bourse/shock",
  "bourse/sigma",
  "bourse/maintenance",
  "bourse/fixedCost",
  "bourse/news",
  "bourse/publicWorks",
  "bourse/wardLevy",
  "bourse/tariff",
  "bourse/expectedTariff",
  "bourse/windfallLevy",
  "bourse/rateFreeze",
  "bourse/franchiseExtension",
  "bourse/municipalise",
  "bourse/drawTip",
  "bourse/delayOffer",
  "bourse/liquidate",
  "bourse/issueCityBonds",
  "bourse/settleClaim",
] as const;

// ------------------------------------------------------------------ Events

export type BourseEvent =
  | {
      type: "bourse/trade";
      seat: SeatId;
      ticker: Ticker;
      /** + bought, − sold. */
      qty: number;
      avgPriceCents: Cents;
      notional: Cents;
      commission: Cents;
      onFloor: boolean;
      refAfterCents: Cents;
      kind: "buy" | "sell" | "short" | "cover" | "forced" | "openingBell" | "buyIn";
    }
  | { type: "bourse/marginOpened"; seat: SeatId; ticker: Ticker; position: PositionId; loan: Cents }
  | { type: "bourse/marginCall"; seat: SeatId; ticker: Ticker; position: PositionId; ratioBp: number; callPriceCents: Cents }
  | { type: "bourse/marginCallMet"; seat: SeatId; ticker: Ticker; position: PositionId }
  | { type: "bourse/forcedLiquidation"; seat: SeatId; ticker: Ticker; position: PositionId; sold: number; ratioAfterBp: number }
  | { type: "bourse/shortOpened"; seat: SeatId; ticker: Ticker; position: PositionId; qty: number; collateral: Cents }
  | { type: "bourse/shortCovered"; seat: SeatId; ticker: Ticker; qty: number; forced: boolean }
  | { type: "bourse/shortRecalled"; seat: SeatId; ticker: Ticker; qty: number }
  | { type: "bourse/earnings"; ticker: Ticker; revenue: Cents; ebt: Cents; tax: Cents; earnings: Cents; eps: number; fairCents: Cents }
  | { type: "bourse/dividend"; ticker: Ticker; dps: Cents; total: Cents }
  | { type: "bourse/priceUpdate"; ticker: Ticker; refCents: Cents; fairCents: Cents; changeBp: number }
  | { type: "bourse/rumour"; seat: SeatId; ticker: Ticker; believed: boolean }
  | { type: "bourse/inquiry"; seat: SeatId; ticker: Ticker; profit: Cents; fine: Cents; reason: "roundTrip" | "insider" }
  | { type: "bourse/reported"; seat: SeatId; target: SeatId; ticker: Ticker }
  | { type: "bourse/scandal"; seat: SeatId; delta: number; reason: string }
  | { type: "bourse/reputation"; seat: SeatId; delta: number; reason: string }
  | { type: "bourse/tip"; seat: SeatId; tip: string; text: string; ticker: Ticker | null; direction: 1 | -1 }
  | { type: "bourse/bondIssued"; bond: BondId; issuer: EntityId; units: number; couponBp: number; quarters: number; priceCents: Cents; proceeds: Cents }
  | { type: "bourse/bondTrade"; seat: SeatId; bond: BondId; units: number; priceCents: Cents; cash: Cents }
  | { type: "bourse/coupon"; bond: BondId; perUnit: Cents; total: Cents }
  | { type: "bourse/bondMatured"; bond: BondId; total: Cents }
  | { type: "bourse/bondDefault"; issuer: EntityId; bonds: BondId[]; claims: Cents }
  | { type: "bourse/companyLoan"; ticker: Ticker; position: PositionId; cents: Cents }
  | { type: "bourse/ipo"; seat: SeatId; ticker: Ticker; ward: number; priceCents: Cents; floated: number; proceeds: Cents; reoffered: boolean }
  | { type: "bourse/tenderOffer"; offer: string; bidder: SeatId; ticker: Ticker; priceCents: Cents; qty: number }
  | { type: "bourse/tendered"; offer: string; seat: SeatId; qty: number }
  | { type: "bourse/offerClosed"; offer: string; ticker: Ticker; bought: number; success: boolean; bidderPctBp: number }
  | { type: "bourse/offerDelayed"; offer: string; closesQuarter: number }
  | { type: "bourse/whiteKnight"; offer: string; seat: SeatId }
  | { type: "bourse/squeezeOut"; seat: SeatId; ticker: Ticker; qty: number; priceCents: Cents }
  | { type: "bourse/poisonPill"; ticker: Ticker; shares: number }
  | { type: "bourse/payoutSet"; ticker: Ticker; payoutBp: number }
  | { type: "bourse/municipalised"; ticker: Ticker; priceCents: Cents }
  | { type: "bourse/control"; seat: SeatId; ticker: Ticker; pctBp: number }
  | { type: "bourse/policy"; ticker: Ticker; what: string; value: number }
  /** Edition 3: the Chair's loan (creditor the company). `locked` = the Chair's shares now locked. */
  | { type: "bourse/chairLoan"; seat: SeatId; ticker: Ticker; position: PositionId; cents: Cents; owed: Cents; locked: number }
  | { type: "bourse/chairLoanRepaid"; seat: SeatId; ticker: Ticker; cents: Cents; owed: Cents }
  /** The loan was called: cash paid, locked shares taken and cancelled at the price, what is still owed. */
  | { type: "bourse/chairLoanCalled"; seat: SeatId; ticker: Ticker; cashPaid: Cents; sharesCancelled: number; sharesValue: Cents; owed: Cents }
  /** Edition 3: a Chair's loan closed by the seat's receivership or bankruptcy; `writtenOff` is what the company lost. */
  | { type: "bourse/chairLoanSettled"; seat: SeatId; ticker: Ticker; paid: Cents; writtenOff: Cents };

/**
 * Orders any seat may place on another seat's turn (GAME_DESIGN §3.7): shares, bonds,
 * margin and shorts, the opening bell, and tendering into a standing bid. Rumours,
 * reports, payout policy and every corporate action (IPO, bids, defences, bond issues)
 * stay at the seat's own desk.
 */
export const BOURSE_OFF_TURN_ACTIONS = [
  "bourse/buy",
  "bourse/sell",
  "bourse/openingBell",
  "bourse/repayMargin",
  "bourse/short",
  "bourse/cover",
  "bourse/buyBond",
  "bourse/sellBond",
  "bourse/tender",
  "bourse/withdrawTender",
] as const;
