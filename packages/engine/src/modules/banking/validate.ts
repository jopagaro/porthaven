/**
 * One validation function for every banking action. The handler fails with its
 * result; the Docket uses the same function to show why an action is unavailable,
 * so every listed action applies without error.
 */
import { isOwnable, square } from "../../core/board";
import { isListed } from "../../core/tables";
import type { GameState, SeatId } from "../../core/types";
import type { BankingAction } from "./actions";
import { T, bk, owedNow, readHmSeat } from "./common";
import { HM_BODYGUARDS, HM_POLICE, TERM_MAX_QUARTERS, TERM_MIN_QUARTERS } from "./constants";
import { effectiveRating, hmCapacity, inReceivership, mortgagesAllowed, pledgedSquares, termCapacity, termLoanQuote } from "./credit";
import {
  bodyguardsActive,
  hmLoanOf,
  hmRefusal,
  hmVanished,
  inHiding,
  payInKindAccepted,
  payInKindValue,
  policePaid,
  smugglingOffered,
} from "./harbourmaster";
import { rescueResultCash, rescueTargets } from "./insolvency";
import { lockedShares, marginHeadroom, onMarginWatch } from "./loans";
import { fullExchangeOn } from "../../core/config";
import { bourseMunicipal, inGaol } from "./readers";
import { restrictions as eventsRestrictions } from "../events/queries";
import { formatFlorins } from "../../math/money";
import { mayoralty } from "../../core/edition";
import { askRefusal, bidRefusal, deedPledged, withdrawRefusal } from "./table";
import { RESCUE_BAND_HI_BP, RESCUE_BAND_LO_BP } from "./constants";
import { assessedValue } from "./valuation";
import { refPriceCents } from "./readers";

export interface Refusal {
  code: string;
  message: string;
}

const r = (code: string, message: string): Refusal => ({ code, message });

function posInt(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0;
}

function cashOf(state: Readonly<GameState>, id: string): number {
  return state.ledger.cash[id] ?? 0;
}

/** MBP is open during the desk phase (before and after the roll), not mid close-of-business. */
function deskOpen(state: Readonly<GameState>): boolean {
  return state.status === "playing" && (state.turn.phase === "desk" || state.turn.phase === "resolve");
}

/** The property module is registered (it owns deed mortgages). */
export function propertyModuleLive(state: Readonly<GameState>): boolean {
  const p = (state.modules as unknown as Record<string, unknown>)["property"] as { lvi?: unknown } | undefined;
  return !!p && typeof p === "object" && p.lvi !== undefined;
}

function mbpGate(state: Readonly<GameState>, seat: SeatId): Refusal | null {
  if (!deskOpen(state)) return r("WRONG_PHASE", "The Merchant Bank is open during the desk phase only");
  if (inReceivership(state, seat)) return r("BANKING_RECEIVERSHIP", "In receivership: you may only accept rescue offers");
  if (inHiding(state, seat)) return r("BANKING_IN_HIDING", "In Hiding: payments by telephone only");
  if (inGaol(state, seat)) return r("BANKING_IN_GAOL", "No MBP borrowing from the Debtors' Gaol");
  return null;
}

function ownedFreeDeed(state: Readonly<GameState>, seat: SeatId, sq: unknown): Refusal | null {
  if (typeof sq !== "number" || !Number.isInteger(sq) || sq < 0 || sq > 39 || !isOwnable(square(sq))) return r("INVALID_ARGUMENT", `bad square ${String(sq)}`);
  const lot = state.lots[sq]!;
  if (lot.owner !== seat) return r("BANKING_NOT_OWNER", `You do not own ${square(sq).name}`);
  if (lot.mortgaged) return r("BANKING_MORTGAGED", `${square(sq).name} is mortgaged`);
  if (pledgedSquares(state).has(sq)) return r("BANKING_PLEDGED", `${square(sq).name} is pledged to a loan`);
  return null;
}

export function bankingRefusal(state: Readonly<GameState>, a: BankingAction): Refusal | null {
  const b = bk(state);
  if (state.status !== "playing") return r("GAME_OVER", "the game is over");
  const seat = (a as { seat?: SeatId }).seat;
  if (seat && inReceivership(state, seat) && a.type !== "banking/acceptRescue" && a.type !== "banking/audit" && a.type !== "banking/recordJudgment" && a.type !== "banking/rerate")
    return r("BANKING_RECEIVERSHIP", "In receivership: you may only accept rescue offers");
  switch (a.type) {
    case "banking/takeLoan": {
      const g = mbpGate(state, a.seat);
      if (g) return g;
      if (!posInt(a.cents)) return r("INVALID_ARGUMENT", "loan amount must be a positive whole number of cents");
      if (!Number.isInteger(a.quarters) || a.quarters < TERM_MIN_QUARTERS || a.quarters > TERM_MAX_QUARTERS)
        return r("INVALID_ARGUMENT", `term must be ${TERM_MIN_QUARTERS}–${TERM_MAX_QUARTERS} quarters`);
      const pledge = a.pledge ?? [];
      if (!Array.isArray(pledge) || new Set(pledge).size !== pledge.length) return r("INVALID_ARGUMENT", "pledge must list distinct squares");
      for (const sq of pledge) {
        const e = ownedFreeDeed(state, a.seat, sq);
        if (e) return e;
      }
      const quote = termLoanQuote(state, a.seat);
      if (!quote) return r("BANKING_RATING", "Rated D: MBP will not lend");
      const cap = termCapacity(state, a.seat, pledge);
      if (cap.securedOnly && pledge.length === 0) return r("BANKING_SECURED_ONLY", `Rated ${cap.rating}: MBP lends against pledged deeds only`);
      if (a.cents > cap.capacity) return r("BANKING_OVER_LIMIT", `Credit limit is ${formatFlorins(cap.capacity)}`);
      return null;
    }
    case "banking/mortgage": {
      // One owner for deed mortgages: when the property module is running it
      // writes them (property/mortgage, ECONOMY_MATH §5.1); banking's own
      // mortgage remains for engines without a property module.
      if (propertyModuleLive(state)) return r("BANKING_USE_PROPERTY", "Deed mortgages are arranged at the property desk (property/mortgage)");
      const g = mbpGate(state, a.seat);
      if (g) return g;
      const e = ownedFreeDeed(state, a.seat, a.square);
      if (e) return e;
      if (!mortgagesAllowed(state, a.seat)) return r("BANKING_RATING", "Rated D: no mortgages");
      return null;
    }
    case "banking/redeem": {
      if (inReceivership(state, a.seat)) return r("BANKING_RECEIVERSHIP", "In receivership");
      const p = mortgageOn(state, a.seat, a.square);
      if (!p) return r("BANKING_NO_MORTGAGE", "No mortgage of yours on that deed");
      if (cashOf(state, a.seat) < owedNow(state, p)) return r("INSUFFICIENT_FUNDS", `Redemption costs ${formatFlorins(owedNow(state, p))}`);
      return null;
    }
    case "banking/marginBorrow": {
      // Edition 3: margin is played only with the Full Exchange (MULTIPLAYER_ECONOMY §2).
      if (!fullExchangeOn(state.config)) return r("FULL_EXCHANGE_OFF", "Borrowing on margin is played only with the Full Exchange (the host has it off)");
      const g = mbpGate(state, a.seat);
      if (g) return g;
      if (typeof a.ticker !== "string" || !isListed(state as GameState, a.ticker)) return r("INVALID_ARGUMENT", `${String(a.ticker)} is not listed`);
      if (!Number.isSafeInteger(a.qty) || a.qty < 0) return r("INVALID_ARGUMENT", "qty must be a whole number of shares");
      if (!posInt(a.cents)) return r("INVALID_ARGUMENT", "loan amount must be positive cents");
      if (effectiveRating(state, a.seat) === "D") return r("BANKING_RATING", "Rated D: no margin");
      if (onMarginWatch(state, a.seat)) return r("BANKING_MARGIN_WATCH", "Margin Watch: no new margin borrowing until the call is cured");
      const held = state.shares.holdings[a.seat]?.[a.ticker] ?? 0;
      if (held - lockedShares(state, a.seat, a.ticker) < a.qty) return r("INSUFFICIENT_HOLDINGS", `Not enough unpledged ${a.ticker} shares`);
      const room = marginHeadroom(state, a.seat, a.ticker, a.qty);
      if (a.cents > room) return r("BANKING_OVER_LIMIT", `Margin limit (50% of value) is ${formatFlorins(room)} more`);
      return null;
    }
    case "banking/marginSell": {
      const p = state.positions[a.position];
      if (!p || p.module !== "banking" || p.status !== "open" || T(p).loan !== "marginLoan" || p.debtor !== a.seat) return r("INVALID_ARGUMENT", "not your margin loan");
      if (state.turn.phase === "quarterEnd" || state.turn.phase === "gameOver") return r("WRONG_PHASE", "the Bourse is closed while the quarter is being settled");
      if (bourseMunicipal(state, T(p).ticker ?? "")) return r("BOURSE_DELISTED", `${T(p).ticker} has been municipalised`);
      // A voluntary margin sale is a Bourse order: a seat In Hiding or in Receivership places none (§8.1).
      if (!eventsRestrictions(state, a.seat).canTradeStocks) return r("BOURSE_RESTRICTED", "you cannot place Bourse orders under your current condition");
      const held = state.shares.holdings[a.seat]?.[T(p).ticker ?? ""] ?? 0;
      if (!posInt(a.qty) || a.qty > Math.min(T(p).qty, held)) return r("INVALID_ARGUMENT", "bad quantity of pledged shares");
      return null;
    }
    case "banking/repay": {
      const p = state.positions[a.position];
      if (!p || p.module !== "banking" || p.status !== "open" || p.debtor !== a.seat || T(p).loan === "mbpRefi") return r("INVALID_ARGUMENT", "not a loan you owe");
      if (!posInt(a.cents)) return r("INVALID_ARGUMENT", "payment must be positive cents");
      const pay = Math.min(a.cents, owedNow(state, p));
      if (cashOf(state, a.seat) < pay) return r("INSUFFICIENT_FUNDS", `You have ${formatFlorins(Math.max(0, cashOf(state, a.seat)))}`);
      return null;
    }
    case "banking/hmBorrow": {
      const why = hmRefusal(state, a.seat);
      if (why) return r("BANKING_HM_REFUSES", why);
      if (!posInt(a.cents)) return r("INVALID_ARGUMENT", "amount must be positive cents");
      const cap = hmCapacity(state, a.seat);
      if (a.cents > cap) return r("BANKING_OVER_LIMIT", `He'll go to ${formatFlorins(cap)}`);
      return null;
    }
    case "banking/hmSetRollover":
      if (!hmLoanOf(state, a.seat)) return r("BANKING_NO_LOAN", "You owe the Harbourmaster nothing");
      if (typeof a.auto !== "boolean") return r("INVALID_ARGUMENT", "auto must be true or false");
      return null;
    case "banking/hmPayInKind": {
      if (!hmLoanOf(state, a.seat)) return r("BANKING_NO_LOAN", "You owe the Harbourmaster nothing");
      const asset = a.asset;
      if (!asset || typeof asset !== "object") return r("INVALID_ARGUMENT", "no asset");
      if (asset.kind === "lot") {
        const e = ownedFreeDeed(state, a.seat, asset.square);
        if (e) return e;
        if (state.lots[asset.square]!.underConstruction) return r("BANKING_UNDER_CONSTRUCTION", "That building is under construction");
      } else if (asset.kind === "shares") {
        if (typeof asset.ticker !== "string" || !isListed(state as GameState, asset.ticker) || !posInt(asset.qty)) return r("INVALID_ARGUMENT", "bad shares");
        const held = state.shares.holdings[a.seat]?.[asset.ticker] ?? 0;
        if (held - lockedShares(state, a.seat, asset.ticker) < asset.qty) return r("INSUFFICIENT_HOLDINGS", `Not enough unpledged ${asset.ticker}`);
      } else return r("INVALID_ARGUMENT", "asset must be a deed or shares");
      if (!payInKindAccepted(state, a.seat, payInKindValue(state, asset))) return r("BANKING_HM_REFUSES", "At 60% of value it doesn't cover the balance");
      return null;
    }
    case "banking/hmReport":
      if (!state.config.rules.harbourmaster) return r("BANKING_HM_REFUSES", "The Harbourmaster is not in this game");
      if (hmVanished(state)) return r("BANKING_HM_REFUSES", "He has already vanished");
      if (!hmLoanOf(state, a.seat)) return r("BANKING_NO_LOAN", "You owe the Harbourmaster nothing");
      if (T(hmLoanOf(state, a.seat)!).reported) return r("BANKING_HM_REFUSES", "You have already reported him over this debt");
      if (readHmSeat(state, a.seat).reportFailed) return r("BANKING_HM_REFUSES", "Your last report failed: the police will not listen twice");
      return null;
    case "banking/hireBodyguards":
      if (bodyguardsActive(state, a.seat)) return r("ILLEGAL_ACTION", "Bodyguards already hired this quarter");
      if (cashOf(state, a.seat) < HM_BODYGUARDS) return r("INSUFFICIENT_FUNDS", "Bodyguards cost ƒ75 a quarter");
      return null;
    case "banking/payPoliceChief":
      if (!state.config.rules.bribery) return r("ILLEGAL_ACTION", "Bribery is off in this game");
      if (policePaid(state, a.seat)) return r("ILLEGAL_ACTION", "The chief is already paid this quarter");
      if (cashOf(state, a.seat) < HM_POLICE) return r("INSUFFICIENT_FUNDS", "The chief wants ƒ200 a quarter");
      return null;
    case "banking/smuggle":
      if (!smugglingOffered(state, a.seat)) return r("ILLEGAL_ACTION", "No crate on offer");
      return null;
    case "banking/refuseFavour":
      if ((b.hm.seats[a.seat]?.favours ?? 0) <= 0) return r("ILLEGAL_ACTION", "You owe him no favour");
      return null;
    case "banking/sealedBid": {
      const au = b.auctions[a.auction];
      if (!au) return r("INVALID_ARGUMENT", "no such auction");
      if (!au.bidders.includes(a.seat)) return r("ILLEGAL_ACTION", "You are not a bidder in this auction");
      if (au.sealed.includes(a.seat)) return r("ILLEGAL_ACTION", "Your bid is already sealed");
      if (!a.bids || typeof a.bids !== "object") return r("INVALID_ARGUMENT", "bids must be an object");
      for (const k of Object.keys(a.bids)) {
        const v = a.bids[k];
        if (!au.items.some((i) => i.id === k)) return r("INVALID_ARGUMENT", `no lot ${k} in this auction`);
        if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) return r("INVALID_ARGUMENT", "bids must be whole cents ≥ 0");
        if (v > cashOf(state, a.seat)) return r("INSUFFICIENT_FUNDS", "A bid exceeds your cash");
      }
      return null;
    }
    case "banking/offerRescue": {
      if (a.target === a.seat) return r("INVALID_ARGUMENT", "You cannot rescue yourself");
      if (!rescueTargets(state).includes(a.target)) return r("ILLEGAL_ACTION", `${a.target} is not in shortfall or receivership`);
      if (rescueTargets(state).includes(a.seat)) return r("ILLEGAL_ACTION", "You are insolvent yourself");
      if (!Number.isSafeInteger(a.cents) || a.cents < 0) return r("INVALID_ARGUMENT", "cents must be ≥ 0");
      if (cashOf(state, a.seat) < a.cents) return r("INSUFFICIENT_FUNDS", "You cannot fund that rescue");
      return rescueAssets(state, a.seat, a.target, a.squares ?? [], a.shares ?? [], a.assumeLoans ?? []) ?? rescuePrice(state, a.cents, a.squares ?? [], a.shares ?? [], a.assumeLoans ?? []);
    }
    case "banking/acceptRescue": {
      const o = b.rescueOffers.find((x) => x.id === a.offer);
      if (!o || o.target !== a.seat) return r("INVALID_ARGUMENT", "no such offer to you");
      if (cashOf(state, o.rescuer) < o.cents) return r("INSUFFICIENT_FUNDS", "The rescuer can no longer fund it");
      const e = rescueAssets(state, o.rescuer, o.target, o.squares, o.shares, o.assumeLoans) ?? rescuePrice(state, o.cents, o.squares, o.shares, o.assumeLoans);
      if (e) return e;
      if (rescueResultCash(state, o) < 0) return r("BANKING_RESCUE_SHORT", "The offer does not cover your shortfall");
      return null;
    }
    case "banking/askTable":
      return askRefusal(state, a.seat, a.cents, a.quarters, a.pledge ?? []);
    case "banking/bidLoan":
      return bidRefusal(state, a.seat, a.request, a.rateBp);
    case "banking/withdrawRequest":
      return withdrawRefusal(state, a.seat, a.request);
    case "banking/withdrawRescue": {
      const o = b.rescueOffers.find((x) => x.id === a.offer);
      if (!o || o.rescuer !== a.seat) return r("INVALID_ARGUMENT", "no such offer of yours");
      return null;
    }
    case "banking/audit":
    case "banking/rerate":
      return null;
    case "banking/recordJudgment":
      if (!Number.isInteger(a.delta)) return r("INVALID_ARGUMENT", "delta must be an integer");
      return null;
    case "banking/setMaintenance":
      if (!Number.isInteger(a.bp) || a.bp < 0 || a.bp > 10000 || !posInt(a.quarters)) return r("INVALID_ARGUMENT", "bad maintenance");
      if (a.turns !== undefined && (!Number.isInteger(a.turns) || a.turns < 0)) return r("INVALID_ARGUMENT", "bad maintenance turns");
      return null;
    case "banking/companyLoan":
      if (typeof a.company !== "string" || a.company === "MBP" || !isListed(state as GameState, a.company)) return r("INVALID_ARGUMENT", "MBP lends to other listed companies only");
      if (!posInt(a.cents)) return r("INVALID_ARGUMENT", "loan amount must be positive cents");
      if (!Number.isInteger(a.quarters) || a.quarters < TERM_MIN_QUARTERS || a.quarters > TERM_MAX_QUARTERS) return r("INVALID_ARGUMENT", "bad term");
      return null;
    default:
      return r("UNKNOWN_ACTION", `banking does not handle ${(a as { type: string }).type}`);
  }
}

/** Every open position the deed secures (other than its own deed mortgage, which travels with it) is among `loans`. */
function securedOnlyBy(state: Readonly<GameState>, sq: number, loans: readonly string[]): boolean {
  let any = false;
  for (const id of Object.keys(state.positions)) {
    const p = state.positions[id]!;
    if (p.status !== "open" || p.kind === "mortgage") continue;
    const pl = (p.terms as Record<string, unknown>)["pledged"];
    const secures = (p.collateral?.kind === "lot" && p.collateral.square === sq) || (Array.isArray(pl) && pl.includes(sq));
    if (!secures) continue;
    any = true;
    if (!loans.includes(p.id)) return false;
  }
  // A contract escrow pledge (no position) cannot be assumed in a rescue.
  return any;
}

export function mortgageOn(state: Readonly<GameState>, seat: SeatId, sq: number) {
  for (const id of Object.keys(state.positions)) {
    const p = state.positions[id]!;
    if (p.module === "banking" && p.status === "open" && T(p).loan === "mortgage" && p.debtor === seat && p.collateral?.kind === "lot" && p.collateral.square === sq) return p;
  }
  return null;
}

/**
 * Edition 3 (MULTIPLAYER_ECONOMY §4 hole 3): what a rescue takes — deeds at assessed value less the
 * mortgages that travel with them, shares at the market price, less the loans the rescuer assumes.
 */
export function rescueTakenValue(state: Readonly<GameState>, squares: readonly number[], shares: ReadonlyArray<{ ticker: string; qty: number }>, loans: readonly string[]): number {
  let v = 0;
  for (const sq of squares) {
    v += assessedValue(state, sq);
    for (const id of Object.keys(state.positions)) {
      const p = state.positions[id]!;
      if (p.status === "open" && p.kind === "mortgage" && p.collateral?.kind === "lot" && p.collateral.square === sq && !loans.includes(p.id))
        v -= p.module === "banking" ? owedNow(state, p) : p.principal;
    }
  }
  for (const s of shares) v += refPriceCents(state, s.ticker) * s.qty;
  for (const id of loans) {
    const p = state.positions[id];
    if (p && p.status === "open") v -= p.module === "banking" ? owedNow(state, p) : p.principal;
  }
  return Math.max(0, v);
}

/** Edition 3: the payment must lie within 75–125% of what is taken (a rescue buys assets; it gives nothing away). */
function rescuePrice(
  state: Readonly<GameState>,
  cents: number,
  squares: readonly number[],
  shares: ReadonlyArray<{ ticker: string; qty: number }>,
  loans: readonly string[],
): Refusal | null {
  if (!mayoralty(state.config)) return null;
  const v = rescueTakenValue(state, squares, shares, loans);
  const lo = Math.ceil((v * RESCUE_BAND_LO_BP) / 10000);
  const hi = Math.floor((v * RESCUE_BAND_HI_BP) / 10000);
  if (cents < lo) return r("BANKING_RESCUE_PRICE", `A rescue pays at least 75% of what it takes: ${formatFlorins(lo)} for ${formatFlorins(v)}`);
  if (cents > hi) return r("BANKING_RESCUE_PRICE", `A rescue pays at most 125% of what it takes: ${formatFlorins(hi)} for ${formatFlorins(v)}`);
  return null;
}

function rescueAssets(
  state: Readonly<GameState>,
  rescuer: SeatId | null,
  target: SeatId,
  squares: readonly number[],
  shares: ReadonlyArray<{ ticker: string; qty: number }>,
  loans: readonly string[],
): Refusal | null {
  if (!Array.isArray(squares) || new Set(squares).size !== squares.length) return r("INVALID_ARGUMENT", "squares must be distinct");
  for (const sq of squares) {
    if (typeof sq !== "number" || !Number.isInteger(sq) || sq < 0 || sq > 39 || state.lots[sq]!.owner !== target) return r("INVALID_ARGUMENT", `${target} does not own square ${String(sq)}`);
    // Edition 3 (§4 hole 3): a pledged deed moves only with the loan it secures.
    if (mayoralty(state.config) && deedPledged(state, sq) && !securedOnlyBy(state, sq, loans))
      return r("BANKING_PLEDGED", `${square(sq).name} is pledged: it moves only with the loan it secures`);
  }
  if (!Array.isArray(shares)) return r("INVALID_ARGUMENT", "shares must be a list");
  const tickers = new Set<string>();
  for (const s of shares) {
    if (!s || typeof s.ticker !== "string" || !posInt(s.qty) || tickers.has(s.ticker)) return r("INVALID_ARGUMENT", "bad shares");
    tickers.add(s.ticker);
    const held = state.shares.holdings[target]?.[s.ticker] ?? 0;
    if (held - lockedShares(state, target, s.ticker) < s.qty) return r("INSUFFICIENT_HOLDINGS", `${target} lacks ${s.qty} unpledged ${s.ticker}`);
  }
  if (!Array.isArray(loans) || new Set(loans).size !== loans.length) return r("INVALID_ARGUMENT", "loans must be distinct");
  for (const id of loans) {
    const p = state.positions[id];
    if (!p || p.module !== "banking" || p.status !== "open" || p.debtor !== target || T(p).loan === "mbpRefi") return r("INVALID_ARGUMENT", `${id} is not a loan of ${target}`);
    const t = T(p);
    if (rescuer !== null && p.creditor === rescuer) return r("INVALID_ARGUMENT", `${id} is owed to you: forgive it instead of assuming it`);
    if (t.loan === "harbourmaster") return r("ILLEGAL_ACTION", "The Harbourmaster's loan cannot be assumed: pay it off or buy it");
    // collateral must travel with the loan, or the rescuer's own assets would silently secure it
    if (t.loan === "mortgage" && !(p.collateral?.kind === "lot" && squares.includes(p.collateral.square)))
      return r("INVALID_ARGUMENT", `${id}: a mortgage is assumed only with its deed`);
    if (t.loan === "marginLoan" && t.qty > 0 && !shares.some((s) => s.ticker === t.ticker && s.qty >= t.qty))
      return r("INVALID_ARGUMENT", `${id}: a margin loan is assumed only with its ${t.qty} pledged ${t.ticker} shares`);
    // Edition 3 (§4 hole 3): a term loan or table note is assumed only with every pledged deed the target still owns.
    if (mayoralty(state.config) && t.loan === "termLoan") {
      const left = (t.pledged ?? []).find((sq) => state.lots[sq]?.owner === target && !squares.includes(sq));
      if (left !== undefined) return r("BANKING_PLEDGED", `${id}: a loan is assumed only with the deeds pledged to it (${square(left).name})`);
    }
  }
  return null;
}
