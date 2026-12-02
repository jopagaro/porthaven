/**
 * Shared stateful helpers for the bourse handlers: funding (MBP refinancing and
 * company loans), control tests, phase guards, scandal/Reputation records, and
 * the Bourse Commission (ECONOMY_MATH §8.12, GAME_DESIGN §5.3).
 */
import { roundHalfEven, type Cents } from "../../math/money";
import { nextFloat } from "../../math/rng";
import { SQUARE_BOURSE } from "../../core/board";
import { EDITION_FLOOR_STAYS, edition } from "../../core/edition";
import type { ModuleContext } from "../../core/module";
import { fundMBP as bankingFundMBP } from "../banking/loans";
import { fineMultiplierBp as eventsFineMultiplierBp } from "../events/queries";
import { openPosition, positionsOf, sharesOf, shareholders } from "../../core/tables";
import type { EntityId, GameState, Position, SeatId, Ticker } from "../../core/types";
import {
  COMMISSION_BASE,
  COMMISSION_CAP,
  COMMISSION_FINE,
  COMMISSION_PGZ,
  COMMISSION_RUMOUR,
  COMMISSION_SCANDAL,
  COMMISSION_WINDOW_TURNS,
  COMPANY_LOAN_SPREAD_BP,
  CONTROL_BP,
  INSIDER_CHANCE,
  INSIDER_QTY,
  INSIDER_SCANDAL,
  MAINTENANCE_BP,
  MARGIN_SPREAD_BP,
  SHORT_FEE_PER_QUARTER,
  WORKING_CONTROL_BP,
} from "./params";
import { bourseOf, companyOf, outstanding, refCents } from "./market";
import { macroView } from "./readers";
import { quarterFraction } from "../../core/turn";
import { bankingLive, bankingPledged, contractsEncumbered, eventsTipThisTurn, politicsBoardBan, politicsMunicipalised, tryDispatch } from "./integration";
import type { TripBook } from "./state";
import { e3, fullExchange, insiderQty } from "./edition3";

// ------------------------------------------------------------------ Guards

export function isSeat(state: Readonly<GameState>, e: EntityId): e is SeatId {
  return state.seats.some((s) => s.id === e);
}

/** Trading is open whenever the game is running, except during the quarter-end pipeline. */
export function assertMarketOpen(state: Readonly<GameState>, ctx: ModuleContext): void {
  if (state.status !== "playing") ctx.fail("GAME_OVER", "the game is over");
  if (state.turn.phase === "quarterEnd" || state.turn.phase === "gameOver")
    ctx.fail("WRONG_PHASE", "the Bourse is closed while the quarter is being settled");
}

export function marketOpen(state: Readonly<GameState>): boolean {
  return state.status === "playing" && state.turn.phase !== "quarterEnd" && state.turn.phase !== "gameOver";
}

/** Corporate actions (IPO, tender offers, bond issues) happen at the seat's own desk. */
export function assertOwnDesk(state: Readonly<GameState>, ctx: ModuleContext, seat: SeatId): void {
  assertMarketOpen(state, ctx);
  if (state.turn.active !== seat) ctx.fail("NOT_YOUR_TURN", `only the active seat may do this (it is ${state.turn.active}'s turn)`);
  if (state.turn.phase !== "desk" && state.turn.phase !== "resolve") ctx.fail("WRONG_PHASE", `not at the desk (phase ${state.turn.phase})`);
}

export function ownDesk(state: Readonly<GameState>, seat: SeatId): boolean {
  return marketOpen(state) && state.turn.active === seat && (state.turn.phase === "desk" || state.turn.phase === "resolve");
}

/** The floor privilege: the active seat has landed on the Bourse square this turn (no spread, no commission). */
export function onFloor(state: Readonly<GameState>, seat: SeatId): boolean {
  const s = state.seats.find((x) => x.id === seat);
  // edition 4: for as long as the token stays on the square (until it moves off), not only the landing turn
  if (edition(state.config) >= EDITION_FLOOR_STAYS) return !!s && s.status === "active" && s.position === SQUARE_BOURSE;
  return (
    !!s &&
    state.turn.active === seat &&
    state.turn.rolled &&
    state.turn.phase === "resolve" &&
    s.position === SQUARE_BOURSE
  );
}

export function assertPositiveInt(ctx: ModuleContext, v: unknown, what: string): asserts v is number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v <= 0) ctx.fail("INVALID_ARGUMENT", `${what} must be a positive integer`);
}

export function assertTradable(state: Readonly<GameState>, ctx: ModuleContext, ticker: unknown): asserts ticker is Ticker {
  if (typeof ticker !== "string" || !companyOf(state, ticker)) ctx.fail("BOURSE_UNKNOWN_TICKER", `${String(ticker)} is not listed`);
  if (isMunicipal(state, ticker)) ctx.fail("BOURSE_DELISTED", `${ticker} has been municipalised`);
}

/** Municipalised by the bourse's own record or by the politics module (which moves the shares itself). */
export function isMunicipal(state: Readonly<GameState>, ticker: Ticker): boolean {
  return !!companyOf(state, ticker)?.municipalised || politicsMunicipalised(state, ticker);
}

/** Shares a seat may sell or tender: holdings minus shares pledged to margin loans (bourse or banking), locked under a Chair's loan or encumbered by contracts. */
export function freeHoldings(state: Readonly<GameState>, seat: SeatId, ticker: Ticker): number {
  return Math.max(
    0,
    sharesOf(state as GameState, seat, ticker) -
      pledged(marginPos(state, seat, ticker)) -
      bankingPledged(state, seat, ticker) -
      contractsEncumbered(state, seat, ticker) -
      chairLockedShares(state, seat, ticker),
  );
}

/** Edition 3: shares of `ticker` the seat has locked under Chair's loans (chair.ts owns the loans). */
export function chairLockedShares(state: Readonly<GameState>, seat: EntityId, ticker: Ticker): number {
  let n = 0;
  for (const p of positionsOf(state as GameState, seat, "debtor", { module: "bourse", kind: "chairLoan" }))
    if (p.creditor === ticker && p.collateral?.kind === "shares") n += p.collateral.qty;
  return n;
}

/** Edition 3 with the Full Exchange off: no Bourse Commission and no insider rule. */
export function commissionSits(state: Readonly<GameState>): boolean {
  return !e3(state) || fullExchange(state);
}

// ------------------------------------------------------------------ Control

export function holdingBp(state: Readonly<GameState>, e: EntityId, ticker: Ticker): number {
  const n = outstanding(state, ticker);
  return n > 0 ? (sharesOf(state as GameState, e, ticker) * 10000) / n : 0;
}

/** The seat holding more than 50% (sets the payout, issues corporate bonds). */
export function controllerOf(state: Readonly<GameState>, ticker: Ticker): SeatId | null {
  for (const h of shareholders(state as GameState, ticker))
    if (isSeat(state, h.entity) && holdingBp(state, h.entity, ticker) > CONTROL_BP && !politicsBoardBan(state, h.entity)) return h.entity;
  return null;
}

/** The board's defender against a bid: the controller, else the largest seat holder with ≥ 20%. */
export function defenderOf(state: Readonly<GameState>, ticker: Ticker, exclude: SeatId | null): SeatId | null {
  let best: SeatId | null = null;
  let bestQ = 0;
  for (const h of shareholders(state as GameState, ticker)) {
    if (!isSeat(state, h.entity) || h.entity === exclude || politicsBoardBan(state, h.entity)) continue;
    if (h.qty > bestQ) {
      best = h.entity;
      bestQ = h.qty;
    }
  }
  return best && holdingBp(state, best, ticker) >= WORKING_CONTROL_BP ? best : null;
}

// ------------------------------------------------------------------ Margin and short positions

export function marginPos(state: Readonly<GameState>, seat: EntityId, ticker: Ticker): Position | null {
  return positionsOf(state as GameState, seat, "debtor", { module: "bourse", kind: "margin" }).find((p) => p.terms.ticker === ticker) ?? null;
}

export function shortPos(state: Readonly<GameState>, seat: EntityId, ticker: Ticker): Position | null {
  return positionsOf(state as GameState, seat, "debtor", { module: "bourse", kind: "short" }).find((p) => p.terms.ticker === ticker) ?? null;
}

export function pledged(p: Position | null): number {
  return p && p.collateral?.kind === "shares" ? p.collateral.qty : 0;
}

export function shortQty(p: Position | null): number {
  return p ? Number(p.terms.qty) : 0;
}

export function shortCollateral(p: Position | null): Cents {
  return p ? Number(p.terms.collateralCents) : 0;
}

/** Shares lent to short sellers, all seats. */
export function lentShares(state: Readonly<GameState>, ticker: Ticker): number {
  let s = 0;
  for (const p of Object.values(state.positions))
    if (p.module === "bourse" && p.kind === "short" && p.status === "open" && p.terms.ticker === ticker) s += Number(p.terms.qty);
  return s;
}

/** Shares available to borrow: what the public holds minus what is already lent. */
export function lendable(state: Readonly<GameState>, ticker: Ticker): number {
  return Math.max(0, sharesOf(state as GameState, "ECONOMY", ticker) - lentShares(state, ticker));
}

export function maintenanceBp(state: Readonly<GameState>): number {
  const b = bourseOf(state);
  return b.maintenanceOverrideBp !== null && state.turn.turnNumber <= b.maintenanceUntilTurn ? b.maintenanceOverrideBp : MAINTENANCE_BP;
}

// ------------------------------------------------------------------ Carry (margin interest, short fee) accrues pro rata in τ

export const PPM = 1_000_000;

/** τ (ECONOMY_MATH §3) now, in integer parts per million (it is stored in position terms). */
export function tauPpm(state: Readonly<GameState>): number {
  return roundHalfEven(quarterFraction(state as GameState) * PPM);
}

/**
 * Charge a bourse margin loan's interest, (base + 3%)/4 per quarter, or a short's fee,
 * 1.5% of the P_ref value per quarter, for the part of the quarter since the last
 * charge, and move the accrual point to `toPpm` (PPM = the quarter end, which resets
 * it to 0). Called before every change of principal or short quantity and at debt
 * service, so a position pays for exactly the time it was open: nobody borrows money
 * or shares for free by closing before the quarter ends.
 */
export function settleCarry(state: GameState, ctx: ModuleContext, pos: Position, toPpm: number = tauPpm(state)): void {
  const due = carryDue(state, pos, toPpm);
  if (due > 0) {
    if (pos.kind === "margin") ctx.transfer(pos.debtor, "MBP", due, "bourse:marginInterest", { allowNegative: true, ref: pos.id });
    else {
      ctx.transfer(pos.debtor, "MBP", due, "bourse:shortFee", { allowNegative: true, ref: pos.id });
      const mbp = bourseOf(state).companies.MBP;
      if (mbp) mbp.feesThisQuarter += due;
    }
  }
  pos.terms.accrualPpm = toPpm >= PPM ? 0 : toPpm;
}

/** The carry (margin interest or short fee) a position owes from its last charge to `toPpm`, cents. */
export function carryDue(state: Readonly<GameState>, pos: Position, toPpm: number = tauPpm(state)): Cents {
  const from = typeof pos.terms.accrualPpm === "number" ? pos.terms.accrualPpm : 0;
  const span = toPpm - from;
  if (span <= 0 || pos.status !== "open" || pos.module !== "bourse") return 0;
  if (pos.kind === "margin" && pos.principal > 0) {
    const spread = typeof pos.terms.spreadBp === "number" ? pos.terms.spreadBp : MARGIN_SPREAD_BP;
    return roundHalfEven((((pos.principal * (macroView(state).baseBp + spread)) / 40000) * span) / PPM);
  }
  if (pos.kind === "short") {
    const qty = Number(pos.terms.qty);
    const c = companyOf(state, String(pos.terms.ticker));
    if (qty > 0 && c) return roundHalfEven((SHORT_FEE_PER_QUARTER * refCents(c) * qty * span) / PPM);
  }
  return 0;
}

// ------------------------------------------------------------------ Funding

/** MBP refinances from the Exchequer at the base rate whenever it needs cash (ECONOMY_MATH §2.3). */
export function fundMbp(state: GameState, ctx: ModuleContext, need: Cents): void {
  const have = state.ledger.cash.MBP ?? 0;
  if (have >= need) return;
  // One refinancing line: when the banking module runs, MBP draws on banking's
  // Exchequer line (serviced and repaid by banking); the bourse's own line is
  // the fallback for engines without banking.
  if (bankingLive(state)) return bankingFundMBP(ctx, need);
  const amt = need - have;
  let p = positionsOf(state, "MBP", "debtor", { module: "bourse", kind: "mbpRefinance" })[0];
  if (!p) {
    const id = openPosition(state, {
      kind: "mbpRefinance",
      module: "bourse",
      creditor: "EXCHEQUER",
      debtor: "MBP",
      principal: 0,
      seniority: "unsecured",
      terms: { spreadBp: 0 },
    });
    p = state.positions[id]!;
  }
  p.principal += amt;
  ctx.transfer("EXCHEQUER", "MBP", amt, "bourse:mbpRefinance");
}

/**
 * Bring a company's cash up to `need` with an MBP loan (base + 4%). Returns false
 * when `capped` and the loan would exceed four quarters of revenue (then the
 * caller treats the shortfall as a default).
 */
export function fundCompany(state: GameState, ctx: ModuleContext, ticker: Ticker, need: Cents, capped = false): boolean {
  if (ticker === "MBP") {
    fundMbp(state, ctx, need);
    return true;
  }
  const c = companyOf(state, ticker);
  const have = state.ledger.cash[ticker] ?? 0;
  if (have >= need) return true;
  const amt = need - have;
  let p = positionsOf(state, ticker, "debtor", { module: "bourse", kind: "companyLoan" })[0];
  if (capped) {
    const limit = Math.max(500_000, 4 * Math.abs(c?.lastRevenue ?? 0));
    if ((p?.principal ?? 0) + amt > limit) return false;
  }
  fundMbp(state, ctx, amt);
  if (!p) {
    const id = openPosition(state, {
      kind: "companyLoan",
      module: "bourse",
      creditor: "MBP",
      debtor: ticker,
      principal: 0,
      seniority: "unsecured",
      terms: { spreadBp: COMPANY_LOAN_SPREAD_BP },
    });
    p = state.positions[id]!;
    ctx.emit({ type: "bourse/companyLoan", ticker, position: id, cents: amt });
  }
  p.principal += amt;
  if (c) c.nonOperating += amt;
  ctx.transfer("MBP", ticker, amt, "bourse:companyLoan", { ref: p.id });
  return true;
}

// ------------------------------------------------------------------ Scandal & Reputation (owned elsewhere; recorded here)

/** Scandal is owned by politics: forwarded there when present, and always recorded here. */
export function addScandal(state: GameState, ctx: ModuleContext, seat: SeatId, delta: number, reason: string): void {
  const b = bourseOf(state);
  b.scandal[seat] = (b.scandal[seat] ?? 0) + delta;
  ctx.emit({ type: "bourse/scandal", seat, delta, reason });
  tryDispatch(ctx, { type: "politics/adjustScandal", seat, delta, reason: `bourse:${reason}` });
}

export function addReputation(state: GameState, ctx: ModuleContext, seat: SeatId, delta: number, reason: string): void {
  const b = bourseOf(state);
  b.reputation[seat] = (b.reputation[seat] ?? 0) + delta;
  ctx.emit({ type: "bourse/reputation", seat, delta, reason });
  tryDispatch(ctx, { type: "politics/adjustReputation", seat, delta, reason: `bourse:${reason}` });
}

// ------------------------------------------------------------------ The Bourse Commission (§8.12)

export function tripBook(state: GameState, seat: SeatId, ticker: Ticker): TripBook {
  const b = bourseOf(state);
  const bySeat = (b.trips[seat] ??= {});
  return (bySeat[ticker] ??= { buys: [], shorts: [], rumourTurn: null, reportedUntilTurn: null, lastBuyTurn: null, lastSellTurn: null });
}

/** May this order be absorbed by the crowd? Not after an opposite trade in the same ticker this turn. */
export function absorbAllowed(state: Readonly<GameState>, seat: SeatId, ticker: Ticker, qty: number): boolean {
  const t = bourseOf(state).trips[seat]?.[ticker];
  if (!t) return true;
  const turn = state.turn.turnNumber;
  return qty < 0 ? t.lastBuyTurn !== turn : t.lastSellTurn !== turn;
}

/** Record the direction of a trade for the absorption rule. */
export function markDirection(state: GameState, seat: SeatId, ticker: Ticker, qty: number): void {
  const t = tripBook(state, seat, ticker);
  if (qty > 0) t.lastBuyTurn = state.turn.turnNumber;
  else t.lastSellTurn = state.turn.turnNumber;
}

function prune(lots: TripBook["buys"], turn: number): void {
  for (let i = lots.length - 1; i >= 0; i--) if (turn - lots[i]!.turn > COMMISSION_WINDOW_TURNS) lots.splice(i, 1);
}

/** Match `qty` against recent lots FIFO; returns matched qty and the matched cash. */
function matchLots(lots: TripBook["buys"], qty: number): { qty: number; cash: number } {
  let left = qty;
  let cash = 0;
  while (left > 0 && lots.length > 0) {
    const l = lots[0]!;
    const take = Math.min(left, l.qty);
    const part = (l.cost * take) / l.qty;
    cash += part;
    l.cost -= roundHalfEven(part);
    l.qty -= take;
    left -= take;
    if (l.qty === 0) lots.shift();
  }
  return { qty: qty - left, cash };
}

export function recordOpen(state: GameState, seat: SeatId, ticker: Ticker, side: "buys" | "shorts", qty: number, cash: Cents): void {
  const t = tripBook(state, seat, ticker);
  prune(t[side], state.turn.turnNumber);
  t[side].push({ turn: state.turn.turnNumber, qty, cost: cash });
}

export function pgzControlledBy(state: Readonly<GameState>, seat: SeatId): boolean {
  return companyOf(state, "PGZ") !== null && controllerOf(state, "PGZ") === seat;
}

/** Probability of an inquiry for a profitable round trip of `qty` shares. */
export function inquiryChance(state: Readonly<GameState>, seat: SeatId, ticker: Ticker, qty: number, t: TripBook): number {
  const turn = state.turn.turnNumber;
  const rumour = t.rumourTurn !== null && turn - t.rumourTurn <= COMMISSION_WINDOW_TURNS;
  const p = Math.min(
    COMMISSION_CAP,
    COMMISSION_BASE + 2 * (qty / Math.max(1, outstanding(state, ticker))) + (rumour ? COMMISSION_RUMOUR : 0) + (pgzControlledBy(state, seat) ? COMMISSION_PGZ : 0),
  );
  const reported = t.reportedUntilTurn !== null && turn <= t.reportedUntilTurn;
  return Math.min(1, reported ? 2 * p : p);
}

/**
 * A closing trade (sell against recent buys, or cover against recent shorts):
 * if the round trip within 8 rolls was profitable, the Commission may inquire.
 * `cash` is the closing trade's net cash (proceeds for a sell, cost for a cover).
 */
export function recordClose(
  state: GameState,
  ctx: ModuleContext,
  seat: SeatId,
  ticker: Ticker,
  side: "buys" | "shorts",
  qty: number,
  cash: Cents,
): void {
  if (!commissionSits(state)) return;
  const t = tripBook(state, seat, ticker);
  const turn = state.turn.turnNumber;
  prune(t[side], turn);
  const closed = side === "buys" ? (t.closedBuys ??= []) : (t.closedShorts ??= []);
  prune(closed, turn);
  // The episode's size is every share opened in the window (still open or already closed),
  // so dumping a pump in slices across turns faces the same odds as one big sale.
  const episode = t[side].reduce((a, l) => a + l.qty, 0) + closed.reduce((a, l) => a + l.qty, 0);
  const m = matchLots(t[side], qty);
  if (m.qty <= 0) return;
  closed.push({ turn, qty: m.qty, cost: 0 });
  const closing = (cash * m.qty) / qty;
  const profit = roundHalfEven(side === "buys" ? closing - m.cash : m.cash - closing);
  if (profit <= 0) return;
  const p = inquiryChance(state, seat, ticker, Math.max(m.qty, episode), t);
  if (nextFloat(ctx.rng("bourse")) >= p) return;
  // Directors & Officers insurance (events) halves the fine, not the disgorged profit.
  const fine = roundHalfEven((profit * COMMISSION_FINE * eventsFineMultiplierBp(state, seat)) / 10000);
  ctx.post({ from: seat, to: "EXCHEQUER", cents: profit + fine }, "bourse:commissionPenalty", { allowNegative: true, ref: ticker });
  addScandal(state, ctx, seat, COMMISSION_SCANDAL, "Bourse Commission inquiry");
  bourseOf(state).inquiries.push({ seat, ticker, turn: state.turn.turnNumber, quarter: state.clock.quarter, profit, fine });
  ctx.emit({ type: "bourse/inquiry", seat, ticker, profit, fine, reason: "roundTrip" });
}

/**
 * Trading more than 50 shares on a genuine Market Tip in the turn it was drawn: 10% inquiry
 * chance, scandal +5. The shares traded in the turn are summed, so splitting the order
 * does not dodge the rule; the check runs once, when the total first passes 50. Tips held
 * by the events module (which owns the deck when present) count too.
 */
export function checkInsider(state: GameState, ctx: ModuleContext, seat: SeatId, ticker: Ticker, qty: number): void {
  if (!commissionSits(state)) return;
  const book = tripBook(state, seat, ticker);
  const turn = state.turn.turnNumber;
  const prev = book.insiderTurn === turn ? (book.insiderQty ?? 0) : 0;
  book.insiderTurn = turn;
  book.insiderQty = prev + qty;
  const limit = e3(state) ? insiderQty(state) : INSIDER_QTY;
  if (prev > limit || prev + qty <= limit) return;
  const tips = bourseOf(state).tips[seat] ?? [];
  const hit = tips.some((t) => t.genuine && t.ticker === ticker && t.drawnTurn === turn) || eventsTipThisTurn(state, seat, ticker);
  if (!hit) return;
  if (nextFloat(ctx.rng("bourse")) >= INSIDER_CHANCE) return;
  addScandal(state, ctx, seat, INSIDER_SCANDAL, "insider trading inquiry");
  bourseOf(state).inquiries.push({ seat, ticker, turn: state.turn.turnNumber, quarter: state.clock.quarter, profit: 0, fine: 0 });
  ctx.emit({ type: "bourse/inquiry", seat, ticker, profit: 0, fine: 0, reason: "insider" });
}
