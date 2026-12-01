/**
 * The Market's facts, read from the applied view (and the engine's own readers of it). Display only: no rule is
 * computed here. Prices are the engine's (midPriceCents, refCents); a quote for a chosen quantity is the engine's own
 * `quote()` (the very function its fill runs), with the floor and absorption flags the engine itself would use.
 *
 * What is NOT here, on purpose (FACTS ONLY): yields, P/E, fair value, forecasts, "movers" commentary, odds.
 */
import { SQUARE_BOURSE, type DocketItem, type GameState, type SeatId } from "@lien/engine";
import { midPriceCents, quote, refCents } from "@lien/engine/src/modules/bourse/market";
import { absorbAllowed, lendable, onFloor } from "@lien/engine/src/modules/bourse/ops";
import { coverTicket, shortTicket } from "@lien/engine/src/modules/bourse/trading";
import { COMMISSION, MARGIN_SPREAD_BP } from "@lien/engine/src/modules/bourse/params";
import { e3 as e3Of, fullExchange as fullExchangeOf } from "@lien/engine/src/modules/bourse/edition3";
import type { SeatView } from "../../source/types";

export const stateOf = (v: SeatView): GameState => v.state as unknown as GameState;

type Bourse = GameState["modules"]["bourse"];
type Company = Bourse["companies"][string];

export interface Quote {
  ticker: string;
  name: string;
  /** Mid price now, cents (the engine's midPriceCents). */
  mid: number;
  /** P_ref, cents (rounded): what margin, collateral and net worth read. */
  ref: number;
  /** P_ref at the quarter's opening, cents. */
  open: number;
  /** Mid vs the quarter's opening, as a fraction (a report of what the price did). */
  chg: number;
  listing: number;
  outstanding: number;
  /** Shares the jobber (ECONOMY) holds. */
  jobber: number;
  /** Your shares. */
  held: number;
  /** What you paid for the shares you hold (the engine's cost basis, cents), or null. */
  paid: number | null;
  /** The last four quarters' earnings, cents, oldest first. */
  earnings: number[];
  /** Dividend a share at the last quarter end, cents. */
  lastDps: number;
  payoutBp: number;
  municipal: boolean;
  /** Seats (and the city) holding ≥ 10%: [name, shares]. Public: the share register. */
  holders: Array<{ who: string; seat: string; qty: number }>;
}

export interface BondFact {
  id: string;
  issuer: string;
  issuerName: string;
  couponBp: number;
  issuedQuarter: number;
  maturityQuarter: number;
  outstanding: number;
  status: "active" | "matured" | "defaulted";
  /** Your units. */
  held: number;
  /** Units the dealer (ECONOMY) holds. */
  dealer: number;
}

export interface MarginFact {
  id: string;
  ticker: string;
  principal: number;
  pledged: number;
  /** base + spread, bp, from the position's terms and the base rate. */
  rateBp: number | null;
  called: boolean;
}

export interface ShortFact {
  id: string;
  ticker: string;
  qty: number;
  collateral: number;
  /** The turn the short was opened. */
  openedTurn: number | null;
}

export interface TipFact {
  id: string;
  text: string;
  ticker: string | null;
  direction: 1 | -1;
  source: string;
  drawnTurn: number;
  drawnQuarter: number;
}

export interface MarketFacts {
  st: GameState;
  seat: SeatId;
  cash: number;
  grade: string;
  baseBp: number;
  quarterLabel: string;
  quarterOfYear: number;
  year: number;
  round: number;
  quotes: Quote[];
  bonds: BondFact[];
  margin: MarginFact[];
  shorts: ShortFact[];
  /** On the Bourse square this turn (the engine's onFloor): no spread, no commission. */
  floor: boolean;
  /** Your Market Tips (the engine's record of them; whether one is genuine is never shown). */
  tips: TipFact[];
  /** Your turn? (the engine's turn.active) */
  myTurn: boolean;
  sharesAtQuote: number;
  bondUnits: number;
  /** The game is played under rules edition 3 (the town-sized Bourse: 100 shares, own-turn orders, the price on the slip). */
  e3: boolean;
  /** The host's "Full Exchange" setting (shorts, margin, the opening bell, rumours, issues, takeover defences): on unless edition 3 has it off. */
  fullExchange: boolean;
  /** The commission on an order away from the Bourse square, bp (the engine's COMMISSION). */
  commissionBp: number;
}

function nameOf(st: GameState, id: string, me: string | null): string {
  if (id === me) return "You";
  const s = st.seats.find((x) => x.id === id);
  if (s) return s.name;
  if (id === "ECONOMY") return "The jobber";
  if (id === "EXCHEQUER" || id === "CITY") return "The City";
  const c = st.modules.bourse?.companies?.[id];
  return c ? c.name : id;
}

export function quoteOf(st: GameState, t: string, me: SeatId | null): Quote {
  const b = st.modules.bourse;
  const c: Company = b.companies[t]!;
  const mid = midPriceCents(st, t);
  const open = Math.round(refCents({ ...c, refE4: c.quarterOpenE4 }));
  const holdings = st.shares.holdings ?? {};
  const outstanding = st.shares.outstanding[t] ?? 0;
  const held = me ? holdings[me]?.[t] ?? 0 : 0;
  const basis = me ? (b.basis?.[me] as Record<string, { qty: number; cost: number }> | undefined)?.[t] : undefined;
  const holders: Quote["holders"] = [];
  for (const [who, h] of Object.entries(holdings)) {
    const q = (h as Record<string, number>)[t] ?? 0;
    if (who === "ECONOMY" || q <= 0 || outstanding <= 0 || q * 10 < outstanding) continue;
    holders.push({ who: nameOf(st, who, me), seat: who, qty: q });
  }
  holders.sort((a, z) => z.qty - a.qty);
  return {
    ticker: t,
    name: c.name,
    mid,
    ref: Math.round(refCents(c)),
    open,
    chg: open > 0 ? mid / open - 1 : 0,
    listing: c.listingPriceCents,
    outstanding,
    jobber: holdings.ECONOMY?.[t] ?? 0,
    held,
    paid: basis && basis.qty > 0 ? basis.cost : null,
    earnings: [...(c.earningsHist ?? [])],
    lastDps: c.lastDpsCents ?? 0,
    payoutBp: c.payoutBp,
    municipal: !!c.municipalised,
    holders,
  };
}

export function readMarket(v: SeatView | null): MarketFacts | null {
  if (!v || !v.seat) return null;
  const st = stateOf(v);
  const b = st.modules.bourse;
  if (!b?.companies) return null;
  const seat = v.seat;
  const quotes = (b.order ?? []).filter((t) => b.companies[t]).map((t) => quoteOf(st, t, seat));
  const bonds: BondFact[] = Object.values(st.bonds?.issues ?? {})
    .filter((x) => x.status !== "matured")
    .map((x) => ({
      id: x.id,
      issuer: x.issuer,
      issuerName: nameOf(st, x.issuer, seat),
      couponBp: x.couponBp,
      issuedQuarter: x.issuedQuarter,
      maturityQuarter: x.maturityQuarter,
      outstanding: x.unitsOutstanding,
      status: x.status,
      held: st.bonds.holdings[seat]?.[x.id] ?? 0,
      dealer: st.bonds.holdings.ECONOMY?.[x.id] ?? 0,
    }))
    .sort((a, z) => a.maturityQuarter - z.maturityQuarter || a.id.localeCompare(z.id));
  const baseBp = (st.modules.macro as unknown as { baseBp?: number }).baseBp ?? 0;
  const margin: MarginFact[] = [];
  const shorts: ShortFact[] = [];
  for (const p of Object.values(st.positions ?? {})) {
    if (p.status !== "open" || p.debtor !== seat) continue;
    // the Merchant Bank's margin loans (the banking module's, when it runs): share-secured, base + 3%
    if (p.module === "banking" && p.terms.loan === "marginLoan") {
      const rate = typeof p.terms.rateBp === "number" ? p.terms.rateBp : baseBp + MARGIN_SPREAD_BP;
      margin.push({ id: p.id, ticker: String(p.terms.ticker ?? ""), principal: p.principal, pledged: Number(p.terms.qty ?? 0), rateBp: rate, called: p.terms.callTurn !== null && p.terms.callTurn !== undefined });
      continue;
    }
    if (p.module !== "bourse") continue;
    const t = String(p.terms.ticker ?? "");
    if (p.kind === "margin") {
      const spread = typeof p.terms.spreadBp === "number" ? p.terms.spreadBp : MARGIN_SPREAD_BP;
      margin.push({ id: p.id, ticker: t, principal: p.principal, pledged: p.collateral?.kind === "shares" ? p.collateral.qty : 0, rateBp: baseBp + spread, called: p.id in (b.marginCalls ?? {}) });
    } else if (p.kind === "short") shorts.push({ id: p.id, ticker: t, qty: Number(p.terms.qty ?? 0), collateral: Number(p.terms.collateralCents ?? 0), openedTurn: typeof p.terms.openedTurn === "number" ? p.terms.openedTurn : null });
  }
  const tips: TipFact[] = ((b.tips?.[seat] ?? []) as unknown as Array<Record<string, unknown>>).map((x) => ({
    id: String(x.id),
    text: String(x.text ?? ""),
    ticker: (x.ticker as string | null) ?? null,
    direction: (x.direction as 1 | -1) ?? 1,
    source: String(x.source ?? ""),
    drawnTurn: Number(x.drawnTurn ?? -1),
    drawnQuarter: Number(x.drawnQuarter ?? -1),
  }));
  const credit = (st.modules.banking as unknown as { credit?: Record<string, { rating?: string }> }).credit ?? {};
  const c = st.clock;
  let floor = false;
  try {
    floor = onFloor(st, seat);
  } catch {
    floor = false;
  }
  return {
    st,
    seat,
    cash: st.ledger.cash[seat] ?? 0,
    grade: credit[seat]?.rating ?? "",
    baseBp,
    quarterLabel: `Q${c.quarterOfYear} · Year ${c.year}`,
    quarterOfYear: c.quarterOfYear,
    year: c.year,
    round: c.round,
    quotes,
    bonds,
    margin,
    shorts,
    floor,
    tips,
    myTurn: st.turn.active === seat,
    sharesAtQuote: quotes.reduce((s, q) => s + q.held * q.mid, 0),
    bondUnits: bonds.reduce((s, x) => s + x.held, 0),
    e3: e3Of(st),
    fullExchange: fullExchangeOf(st),
    commissionBp: Math.round(COMMISSION * 10000),
  };
}

/** The square the floor privilege is on (for the venue's wording: a fact of the board). */
export const BOURSE_SQUARE = SQUARE_BOURSE;

export interface SlipQuote {
  qty: number;
  side: 1 | -1;
  /** Average fill a share, cents (unrounded, as the engine computes it). */
  avg: number;
  notional: number;
  commission: number;
  /** Change in your cash, cents (− pay, + receive). */
  cash: number;
  /** Mid after the order, cents. */
  newMid: number;
  floor: boolean;
}

/**
 * The engine's exact quote for `qty` shares of `ticker` (side +1 buy, −1 sell), with the floor and absorption flags
 * the engine applies to this seat now. Null if the engine cannot quote it.
 */
export function slipQuote(st: GameState, seat: SeatId, ticker: string, side: 1 | -1, qty: number): SlipQuote | null {
  if (!(qty >= 1) || !Number.isInteger(qty)) return null;
  try {
    const floor = onFloor(st, seat);
    const n = side * qty;
    const f = quote(st, ticker, n, { onFloor: floor, absorb: absorbAllowed(st, seat, ticker, n), seat });
    return { qty, side, avg: f.avgPrice, notional: f.notional, commission: f.commission, cash: f.cashDelta, newMid: f.newMid, floor };
  } catch {
    return null;
  }
}

/** The price path along an order, from the engine's quote at fractions of it (for the slip's small chart). */
export function slipPath(st: GameState, seat: SeatId, ticker: string, side: 1 | -1, qty: number, steps = 24): number[] {
  const out: number[] = [midPriceCents(st, ticker)];
  for (let k = 1; k <= steps; k++) {
    const q = Math.max(1, Math.round((qty * k) / steps));
    const f = slipQuote(st, seat, ticker, side, q);
    if (f) out.push(f.newMid);
  }
  return out;
}

// ------------------------------------------------------------------ the Docket, sorted for the Market's pages

export type LineKind = "buy" | "sell" | "margin" | "short" | "cover" | "repay" | "bell" | "rumour" | "payout" | "chairLoan" | "lever" | "takeover" | "buyBond" | "sellBond" | "issueBond" | "ipo" | "other";

export function lineKind(d: DocketItem): LineKind {
  const a = d.action as unknown as { type: string; borrow?: number };
  switch (a.type) {
    case "bourse/buy":
      return a.borrow ? "margin" : "buy";
    case "bourse/sell":
      return "sell";
    case "bourse/short":
      return "short";
    case "bourse/cover":
      return "cover";
    case "bourse/repayMargin":
    case "banking/marginSell":
      return "repay";
    case "banking/marginBorrow":
      return "margin";
    case "bourse/openingBell":
      return "bell";
    case "bourse/rumour":
    case "bourse/report":
      return "rumour";
    case "bourse/setPayout":
      return "payout";
    case "bourse/chairLoan":
    case "bourse/repayChairLoan":
      return "chairLoan";
    case "politics/lever":
      return "lever";
    case "bourse/buyBond":
      return "buyBond";
    case "bourse/sellBond":
      return "sellBond";
    case "bourse/issueBond":
      return "issueBond";
    case "bourse/ipo":
      return "ipo";
    case "bourse/tenderOffer":
    case "bourse/tender":
    case "bourse/withdrawTender":
    case "bourse/squeezeOut":
    case "bourse/poisonPill":
    case "bourse/injunction":
    case "bourse/inviteWhiteKnight":
      return "takeover";
    default:
      return "other";
  }
}

export const tickerOf = (d: DocketItem): string | null => {
  const a = d.action as unknown as { ticker?: string };
  return typeof a.ticker === "string" ? a.ticker : null;
};
export const bondOf = (d: DocketItem): string | null => {
  const a = d.action as unknown as { bond?: string };
  return typeof a.bond === "string" ? a.bond : null;
};
export const qtyOf = (d: DocketItem): number => {
  const a = d.action as unknown as { qty?: number; units?: number };
  return typeof a.qty === "number" ? a.qty : typeof a.units === "number" ? a.units : 0;
};

/** The ticker's Docket lines of a kind (greyed ones included), in the Docket's order. */
export function linesFor(docket: DocketItem[], ticker: string | null, kind: LineKind): DocketItem[] {
  return docket.filter((d) => lineKind(d) === kind && (ticker === null || tickerOf(d) === ticker));
}

/**
 * The order slip's template line for a side: the Docket's own line of that kind for the ticker (an available one first).
 * The slip sends that line's action with the quantity the player set; the engine accepts it or refuses with its reason.
 */
export function templateLine(docket: DocketItem[], ticker: string, side: 1 | -1): DocketItem | null {
  const ls = linesFor(docket, ticker, side > 0 ? "buy" : "sell");
  return ls.find((d) => d.available !== false) ?? ls[0] ?? null;
}

/** The order slip's four registers: shares bought or sold, and shares borrowed and sold (short) or bought back (cover). */
export type SlipKind = "buy" | "sell" | "short" | "cover";
/** The direction a kind trades in against the jobber: +1 buys shares (buy, cover), −1 sells them (sell, short). */
export const sideOf = (k: SlipKind): 1 | -1 => (k === "buy" || k === "cover" ? 1 : -1);

/** The slip's template line for a kind: the Docket's own buy, sell, short or cover line for the ticker (an available one first). */
export function slipLine(docket: DocketItem[], ticker: string, kind: SlipKind): DocketItem | null {
  if (kind === "buy" || kind === "sell") return templateLine(docket, ticker, sideOf(kind));
  const ls = linesFor(docket, ticker, kind);
  return ls.find((d) => d.available !== false) ?? ls[0] ?? null;
}

/** Shares the Bourse has free to lend for a short (the engine's lendable). */
export function lendableOf(st: GameState, ticker: string): number {
  try {
    return lendable(st, ticker);
  } catch {
    return 0;
  }
}

/** A short or cover on the slip: the engine's own figures (shortTicket / coverTicket), nothing applied. */
export interface SlipTicket extends SlipQuote {
  kind: "short" | "cover";
  /** Short fee owed to now, charged first. */
  fee: number;
  /** Short: collateral taken. Cover: collateral released. */
  collateral: number;
  leftQty: number;
  leftCollateral: number;
  /** Above this price (cents a share) the collateral is topped up from cash at close of business. */
  topUpAbove: number | null;
  /** Above this price the Bourse buys shares back (collateral and cash no longer cover 150%). */
  buyInAbove: number | null;
}

export function slipTicket(st: GameState, seat: SeatId, ticker: string, kind: "short" | "cover", qty: number): SlipTicket | null {
  if (!(qty >= 1) || !Number.isInteger(qty)) return null;
  try {
    const t = kind === "short" ? shortTicket(st, seat, ticker, qty) : coverTicket(st, seat, ticker, qty);
    if (!t) return null;
    return {
      kind,
      qty,
      side: sideOf(kind),
      avg: t.avgPrice,
      notional: t.notional,
      commission: t.commission,
      cash: t.cash,
      newMid: t.newMid,
      floor: t.floor,
      fee: t.fee,
      collateral: t.collateral,
      leftQty: t.leftQty,
      leftCollateral: t.leftCollateral,
      topUpAbove: t.topUpAbove,
      buyInAbove: t.buyInAbove,
    };
  } catch {
    return null;
  }
}

/** The most shares the Docket offers to sell in one line (its "Sell all" line), or 0. */
export function sellableOf(docket: DocketItem[], ticker: string): number {
  return Math.max(0, ...linesFor(docket, ticker, "sell").filter((d) => d.available !== false).map(qtyOf));
}

/** The price an edition-3 order line carries (the mid it was written at; the engine refuses it if the price has moved), or null. */
export const shownPriceOf = (d: DocketItem | null): number | null => {
  const p = (d?.action as unknown as { priceCents?: number } | undefined)?.priceCents;
  return typeof p === "number" ? p : null;
};

/** The engine's refusal code when an order's price has moved since the slip was written. */
export const PRICE_MOVED = "BOURSE_PRICE_MOVED";

/** A bond line's hint, with the yield the engine's hint leads with left out (FACTS ONLY: no yields on the page). */
export function bondHint(d: DocketItem): string {
  return String(d.hint ?? "").replace(/^\s*Yield [^;]*;\s*/i, "").replace(/^./, (c) => c.toUpperCase());
}

/** "+1.2%" / "−0.4%" from a fraction (what a price did). */
export function pctOf(x: number, d = 1): string {
  const s = Math.abs(x * 100).toFixed(d);
  if (Number(s) === 0) return (0).toFixed(d) + "%";
  return (x > 0 ? "+" : "−") + s + "%";
}

export const couponText = (bp: number): string => (bp / 100).toFixed(2) + "%";

/** A quarter index (clock.quarter) as "Q3 · Year 2". */
export function quarterName(q: number): string {
  if (!Number.isFinite(q)) return "";
  const k = q - 1;
  return `Q${((k % 4) + 4) % 4 + 1} · Year ${Math.floor(k / 4) + 1}`;
}
