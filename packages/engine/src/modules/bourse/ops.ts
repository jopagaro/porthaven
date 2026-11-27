/**
 * Shared stateful helpers for the bourse handlers: funding (MBP refinancing and
 * company loans), control tests, phase guards, scandal/Reputation records, and
 * the Bourse Commission (ECONOMY_MATH §8.12, GAME_DESIGN §5.3).
 */
import { roundHalfEven, type Cents } from "../../math/money";
import { nextFloat } from "../../math/rng";
import { SQUARE_BOURSE } from "../../core/board";
import type { ModuleContext } from "../../core/module";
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
  WORKING_CONTROL_BP,
} from "./params";
import { bourseOf, companyOf, outstanding } from "./market";
import { bankingPledged, politicsBoardBan, politicsMunicipalised, tryDispatch } from "./integration";
import type { TripBook } from "./state";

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

/** Shares a seat may sell or tender: holdings minus shares pledged to margin loans (bourse or banking). */
export function freeHoldings(state: Readonly<GameState>, seat: SeatId, ticker: Ticker): number {
  return Math.max(0, sharesOf(state as GameState, seat, ticker) - pledged(marginPos(state, seat, ticker)) - bankingPledged(state, seat, ticker));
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

// ------------------------------------------------------------------ Funding

/** MBP refinances from the Exchequer at the base rate whenever it needs cash (ECONOMY_MATH §2.3). */
export function fundMbp(state: GameState, ctx: ModuleContext, need: Cents): void {
  const have = state.ledger.cash.MBP ?? 0;
  if (have >= need) return;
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
  const t = tripBook(state, seat, ticker);
  prune(t[side], state.turn.turnNumber);
  const m = matchLots(t[side], qty);
  if (m.qty <= 0) return;
  const closing = (cash * m.qty) / qty;
  const profit = roundHalfEven(side === "buys" ? closing - m.cash : m.cash - closing);
  if (profit <= 0) return;
  const p = inquiryChance(state, seat, ticker, m.qty, t);
  if (nextFloat(ctx.rng("bourse")) >= p) return;
  const fine = roundHalfEven(profit * COMMISSION_FINE);
  ctx.post({ from: seat, to: "EXCHEQUER", cents: profit + fine }, "bourse:commissionPenalty", { allowNegative: true, ref: ticker });
  addScandal(state, ctx, seat, COMMISSION_SCANDAL, "Bourse Commission inquiry");
  bourseOf(state).inquiries.push({ seat, ticker, turn: state.turn.turnNumber, quarter: state.clock.quarter, profit, fine });
  ctx.emit({ type: "bourse/inquiry", seat, ticker, profit, fine, reason: "roundTrip" });
}

/** Trading more than 50 shares on a genuine Market Tip in the turn it was drawn: 10% inquiry chance, scandal +5. */
export function checkInsider(state: GameState, ctx: ModuleContext, seat: SeatId, ticker: Ticker, qty: number): void {
  if (qty <= INSIDER_QTY) return;
  const tips = bourseOf(state).tips[seat] ?? [];
  const hit = tips.some((t) => t.genuine && t.ticker === ticker && t.drawnTurn === state.turn.turnNumber);
  if (!hit) return;
  if (nextFloat(ctx.rng("bourse")) >= INSIDER_CHANCE) return;
  addScandal(state, ctx, seat, INSIDER_SCANDAL, "insider trading inquiry");
  bourseOf(state).inquiries.push({ seat, ticker, turn: state.turn.turnNumber, quarter: state.clock.quarter, profit: 0, fine: 0 });
  ctx.emit({ type: "bourse/inquiry", seat, ticker, profit: 0, fine: 0, reason: "insider" });
}
