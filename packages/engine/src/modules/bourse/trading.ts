/**
 * Equity trading against the jobber (§8.5), margin (§8.8), shorts (§8.9), the
 * opening bell (GAME_DESIGN §3.2), rumours and reports (§8.12).
 */
import { detExp } from "../../math/det";
import { roundHalfEven, type Cents } from "../../math/money";
import { nextFloat, nextNormal } from "../../math/rng";
import type { ModuleContext } from "../../core/module";
import { closePosition, openPosition, sharesOf, transferShares } from "../../core/tables";
import type { GameState, Position, SeatId, Ticker } from "../../core/types";
import { equityRatio } from "../../finance/finance";
import {
  INITIAL_MARGIN,
  LOG,
  MARGIN_SPREAD_BP,
  OPENING_BELL_CAP,
  PERMANENT_SHARE,
  REPORT_COST,
  RUMOUR_BELIEF,
  RUMOUR_BELIEF_PGZ,
  RUMOUR_COST,
  RUMOUR_COST_PGZ,
  RUMOUR_DISPERSION,
  RUMOUR_DRIFT,
  RUMOUR_SCANDAL,
  SHORT_COLLATERAL,
} from "./params";
import { addCrowdTotal, bourseOf, executeFill, midCents, mustCompany, quote, refCents, shiftRefLog, type Fill } from "./market";
import { bankingLive, bankingPledged, contractsEncumbered, contractsForbidSale, politicsCgtBp, politicsMarginBan, reportSaleToContracts } from "./integration";
import {
  absorbAllowed,
  addScandal,
  carryDue,
  assertMarketOpen,
  assertPositiveInt,
  assertTradable,
  checkInsider,
  fundMbp,
  lendable,
  marginPos,
  markDirection,
  onFloor,
  pgzControlledBy,
  pledged,
  recordClose,
  settleCarry,
  tauPpm,
  recordOpen,
  shortCollateral,
  shortPos,
  shortQty,
  tripBook,
  chairLockedShares,
} from "./ops";
import { FULL_EXCHANGE_OFF, e3, fullExchange, fullExchangeReason, openingBellCap } from "./edition3";

// ------------------------------------------------------------------ Edition 3: own-turn orders at the price shown

/** Edition 3 (M1 rule 8): orders for shares a seat places on its own turn only (the core turn rule reads this). */
export const E3_OWN_TURN_ORDERS: readonly string[] = ["bourse/buy", "bourse/sell", "bourse/short", "bourse/cover"];

/**
 * Edition 3 (LAN fix 2): an order that carries the price its slip showed (the mid, to the cent) is
 * refused if the price has moved, with the new price in the reason. No-op before edition 3.
 * (Own-turn trading is the core turn rule: `bourseModule.offTurnNarrowed`.)
 */
export function assertOrderTerms(state: Readonly<GameState>, ctx: ModuleContext, ticker: unknown, priceCents: unknown): void {
  if (!e3(state)) return;
  if (priceCents === undefined || priceCents === null) return;
  if (typeof priceCents !== "number" || !Number.isSafeInteger(priceCents) || priceCents <= 0) ctx.fail("INVALID_ARGUMENT", "priceCents must be a positive integer");
  if (typeof ticker !== "string" || !bourseOf(state).companies[ticker]) return;
  const now = roundHalfEven(midCents(mustCompany(state, ticker)));
  if (now !== priceCents)
    ctx.fail("BOURSE_PRICE_MOVED", `The price of ${ticker} has moved: ƒ${(now / 100).toFixed(2)} a share now, against ƒ${(priceCents / 100).toFixed(2)} on your slip`);
}

/** Refuse a Full Exchange action when the host has the Full Exchange off (edition 3). */
export function assertFullExchange(state: Readonly<GameState>, ctx: ModuleContext, what: string): void {
  if (!fullExchange(state)) ctx.fail(FULL_EXCHANGE_OFF, fullExchangeReason(what));
}

function emitTrade(
  state: GameState,
  ctx: ModuleContext,
  seat: SeatId,
  ticker: Ticker,
  qty: number,
  fill: Pick<Fill, "avgPrice" | "notional" | "commission">,
  floor: boolean,
  kind: "buy" | "sell" | "short" | "cover" | "forced" | "openingBell" | "buyIn",
): void {
  ctx.emit({
    type: "bourse/trade",
    seat,
    ticker,
    qty,
    avgPriceCents: roundHalfEven(fill.avgPrice),
    notional: fill.notional,
    commission: fill.commission,
    onFloor: floor,
    refAfterCents: roundHalfEven(refCents(mustCompany(state, ticker))),
    kind,
  });
}

/** Execute against the jobber for a seat: crowd absorption only if the seat has not traded the other way this turn. */
function trade(state: GameState, ctx: ModuleContext, seat: SeatId, ticker: Ticker, qty: number, floor: boolean): Fill {
  const fill = executeFill(state, ticker, qty, floor, ctx.rng("market"), absorbAllowed(state, seat, ticker, qty), seat);
  markDirection(state, seat, ticker, qty);
  const tb = tripBook(state, seat, ticker);
  if (tb.selfPermQuarter !== state.clock.quarter) {
    tb.selfPermQuarter = state.clock.quarter;
    tb.selfPermE9 = 0;
  }
  tb.selfPermE9 = roundHalfEven((tb.selfPermE9 ?? 0) + PERMANENT_SHARE * fill.logImpact * LOG);
  return fill;
}

function addFee(state: GameState, cents: Cents): void {
  const mbp = bourseOf(state).companies.MBP;
  if (mbp) mbp.feesThisQuarter += cents;
}

// ------------------------------------------------------------------ Buy / sell

export function buy(state: GameState, ctx: ModuleContext, seat: SeatId, ticker: Ticker, qty: number, borrow: Cents): void {
  assertMarketOpen(state, ctx);
  assertTradable(state, ctx, ticker);
  assertPositiveInt(ctx, qty, "qty");
  if (!Number.isSafeInteger(borrow) || borrow < 0) ctx.fail("INVALID_ARGUMENT", "borrow must be a non-negative integer of cents");
  if (borrow > 0) assertFullExchange(state, ctx, "Buying on margin");
  if (borrow > 0 && politicsMarginBan(state, seat)) ctx.fail("BOURSE_MARGIN_SUSPENDED", "margin is suspended while your scandal is 75 or more");
  const avail = sharesOf(state, "ECONOMY", ticker);
  if (avail < qty) ctx.fail("INSUFFICIENT_HOLDINGS", `the jobber has only ${avail} ${ticker} to sell`);
  const floor = onFloor(state, seat);
  const fill = trade(state, ctx, seat, ticker, qty, floor);
  const cost = -fill.cashDelta;
  if (borrow > cost) ctx.fail("INVALID_ARGUMENT", `cannot borrow more than the purchase cost (${cost}¢)`);
  if (borrow > 0 && bankingLive(state)) {
    // Banking owns margin loans when it is present: buy, then borrow against the new shares.
    ctx.post(
      [
        { from: seat, to: "ECONOMY", cents: fill.notional },
        { from: seat, to: "MBP", cents: fill.commission },
      ],
      "bourse:buy",
      { ref: ticker, allowNegative: true },
    );
    addFee(state, fill.commission);
    transferShares(state, "ECONOMY", seat, ticker, qty);
    ctx.dispatch({ type: "banking/marginBorrow", seat, ticker, qty, cents: borrow } as never);
    if ((state.ledger.cash[seat] ?? 0) < 0) ctx.fail("INSUFFICIENT_FUNDS", `${seat} cannot pay ƒ${((cost - borrow) / 100).toFixed(2)} for ${qty} ${ticker} after the margin loan`);
    afterBuy(state, ctx, seat, ticker, qty, cost, fill, floor);
    return;
  }
  let pos = marginPos(state, seat, ticker);
  if (borrow > 0) {
    const loan = (pos?.principal ?? 0) + borrow;
    const value = refCents(mustCompany(state, ticker)) * (pledged(pos) + qty);
    if (loan > INITIAL_MARGIN * value + 1e-6)
      ctx.fail("BOURSE_MARGIN_LIMIT", `margin loan ${loan}¢ exceeds 50% of the pledged value ${roundHalfEven(value)}¢`);
    fundMbp(state, ctx, borrow);
  }
  ctx.post(
    [
      { from: seat, to: "ECONOMY", cents: fill.notional },
      { from: seat, to: "MBP", cents: fill.commission },
      { from: "MBP", to: seat, cents: borrow },
    ],
    "bourse:buy",
    { ref: ticker },
  );
  addFee(state, fill.commission);
  transferShares(state, "ECONOMY", seat, ticker, qty);
  if (borrow > 0) {
    if (!pos) {
      const id = openPosition(state, {
        kind: "margin",
        module: "bourse",
        creditor: "MBP",
        debtor: seat,
        principal: 0,
        collateral: { kind: "shares", ticker, qty: 0 },
        seniority: "secured",
        terms: { ticker, spreadBp: MARGIN_SPREAD_BP, accrualPpm: tauPpm(state) },
      });
      pos = state.positions[id]!;
    } else settleCarry(state, ctx, pos);
    pos.principal += borrow;
    if (pos.collateral?.kind === "shares") pos.collateral.qty += qty;
    ctx.emit({ type: "bourse/marginOpened", seat, ticker, position: pos.id, loan: pos.principal });
  }
  afterBuy(state, ctx, seat, ticker, qty, cost, fill, floor);
}

function afterBuy(state: GameState, ctx: ModuleContext, seat: SeatId, ticker: Ticker, qty: number, cost: Cents, fill: Fill, floor: boolean): void {
  addBasis(state, seat, ticker, qty, cost);
  recordOpen(state, seat, ticker, "buys", qty, cost);
  checkInsider(state, ctx, seat, ticker, qty);
  emitTrade(state, ctx, seat, ticker, qty, fill, floor, "buy");
}

// ------------------------------------------------------------------ Cost basis and capital gains tax

export function addBasis(state: GameState, seat: SeatId, ticker: Ticker, qty: number, cost: Cents): void {
  const b = bourseOf(state);
  const book = (b.basis[seat] ??= {});
  const e = (book[ticker] ??= { qty: 0, cost: 0 });
  e.qty += qty;
  e.cost += cost;
}

/** Remove `qty` from the basis; returns the realised gain on the shares that had a recorded basis. */
export function realise(state: GameState, seat: SeatId, ticker: Ticker, qty: number, proceeds: Cents): Cents {
  const book = bourseOf(state).basis[seat];
  const e = book?.[ticker];
  if (!book || !e || e.qty <= 0) return 0;
  const m = Math.min(qty, e.qty);
  const part = m === e.qty ? e.cost : roundHalfEven((e.cost * m) / e.qty);
  e.qty -= m;
  e.cost -= part;
  if (e.qty === 0) delete book[ticker];
  return roundHalfEven((proceeds * m) / qty) - part;
}

/**
 * Sell `qty` shares. Free shares go first; if pledged shares are sold the proceeds
 * repay the margin loan before anything reaches the seat.
 */
export function sell(
  state: GameState,
  ctx: ModuleContext,
  seat: SeatId,
  ticker: Ticker,
  qty: number,
  kind: "sell" | "forced" = "sell",
): Fill {
  if (kind === "sell") {
    assertMarketOpen(state, ctx);
    assertTradable(state, ctx, ticker);
  }
  assertPositiveInt(ctx, qty, "qty");
  const held = sharesOf(state, seat, ticker);
  if (held < qty) ctx.fail("INSUFFICIENT_HOLDINGS", `${seat} holds ${held} ${ticker}`);
  const bankPledge = kind === "sell" ? bankingPledged(state, seat, ticker) : 0;
  if (held - bankPledge < qty)
    ctx.fail("INSUFFICIENT_HOLDINGS", `${bankPledge} of your ${held} ${ticker} are pledged to an MBP margin loan (sell them through the loan)`);
  if (kind === "sell") {
    const tied = contractsEncumbered(state, seat, ticker);
    if (held - bankPledge - tied < qty) ctx.fail("INSUFFICIENT_HOLDINGS", `${tied} of your ${held} ${ticker} are pledged or liened under a contract or court case`);
    if (contractsForbidSale(state, seat, ticker)) ctx.fail("BOURSE_CONTRACT_RESTRICTED", `a registered contract or court injunction forbids selling ${ticker}`);
    const locked = chairLockedShares(state, seat, ticker);
    if (locked > 0 && held - bankPledge - tied - locked < qty)
      ctx.fail("INSUFFICIENT_HOLDINGS", `${locked} of your ${held} ${ticker} are locked under your Chair's loan from ${ticker}`);
  }
  const floor = kind === "sell" && onFloor(state, seat);
  const fill = trade(state, ctx, seat, ticker, -qty, floor);
  const proceeds = fill.cashDelta;
  const pos = marginPos(state, seat, ticker);
  const free = held - pledged(pos);
  const pledgedSold = Math.max(0, qty - free);
  if (pos && pledgedSold > 0) settleCarry(state, ctx, pos);
  const repay = pos && pledgedSold > 0 ? Math.min(pos.principal, proceeds) : 0;
  ctx.post(
    [
      { from: "ECONOMY", to: seat, cents: fill.notional },
      { from: seat, to: "MBP", cents: fill.commission },
      { from: seat, to: "MBP", cents: repay },
    ],
    kind === "forced" ? "bourse:forcedSale" : "bourse:sell",
    { ref: ticker, allowNegative: kind === "forced" },
  );
  addFee(state, fill.commission);
  transferShares(state, seat, "ECONOMY", ticker, qty);
  if (pos && pledgedSold > 0) {
    pos.principal -= repay;
    if (pos.collateral?.kind === "shares") pos.collateral.qty -= pledgedSold;
    if (pledged(pos) === 0 && pos.principal > 0) {
      // Every pledged share is gone: the rest of the loan falls due now.
      ctx.post({ from: seat, to: "MBP", cents: pos.principal }, "bourse:marginRepay", { allowNegative: true, ref: pos.id });
      pos.principal = 0;
    }
    if (pos.principal === 0) closeMargin(state, pos);
  }
  const gain = realise(state, seat, ticker, qty, proceeds);
  const cgt = politicsCgtBp(state);
  if (gain > 0 && cgt > 0)
    ctx.post({ from: seat, to: "EXCHEQUER", cents: roundHalfEven((gain * cgt) / 10000) }, "bourse:capitalGainsTax", { allowNegative: true, ref: ticker });
  if (kind === "sell") {
    recordClose(state, ctx, seat, ticker, "buys", qty, proceeds);
    checkInsider(state, ctx, seat, ticker, qty);
    reportSaleToContracts(state, ctx, seat, ticker);
  }
  emitTrade(state, ctx, seat, ticker, -qty, fill, floor, kind);
  return fill;
}

export function closeMargin(state: GameState, pos: Position): void {
  if (pos.collateral?.kind === "shares") pos.collateral.qty = 0;
  closePosition(state, pos.id);
  delete bourseOf(state).marginCalls[pos.id];
}

export function repayMargin(state: GameState, ctx: ModuleContext, seat: SeatId, ticker: Ticker, cents: Cents): void {
  assertMarketOpen(state, ctx);
  assertPositiveInt(ctx, cents, "cents");
  const pos = marginPos(state, seat, ticker);
  if (!pos) ctx.fail("BOURSE_NO_POSITION", `${seat} has no margin loan on ${ticker}`);
  settleCarry(state, ctx, pos);
  // Repay up to the request, out of what is left after the interest just charged.
  const amt = Math.min(cents, pos.principal, Math.max(0, state.ledger.cash[seat] ?? 0));
  if (amt <= 0) ctx.fail("INSUFFICIENT_FUNDS", `${seat} has no cash left to repay the ${ticker} margin loan`);
  ctx.transfer(seat, "MBP", amt, "bourse:marginRepay", { ref: pos.id });
  pos.principal -= amt;
  if (pos.principal === 0) closeMargin(state, pos);
}

// ------------------------------------------------------------------ Opening bell (GAME_DESIGN §3.2)

export function openingBellOpen(state: Readonly<GameState>, seat: SeatId): boolean {
  if (state.clock.quarter !== 1 || state.clock.round !== 1) return false;
  if (state.turn.phase === "quarterEnd" || state.status !== "playing") return false;
  const idx = state.seats.findIndex((s) => s.id === seat);
  const activeIdx = state.seats.findIndex((s) => s.id === state.turn.active);
  if (idx < activeIdx) return false;
  if (idx === activeIdx) return !state.turn.rolled;
  return true;
}

/**
 * Opening-bell price per share: the listing price, but never below the current mid.
 * Later seats bell after earlier turns have ticked and traded; a stale listing price
 * would let them buy below the market for free.
 */
export function openingBellPrice(state: Readonly<GameState>, ticker: Ticker): Cents {
  const c = mustCompany(state, ticker);
  return Math.max(c.listingPriceCents, Math.ceil(midCents(c) - 1e-9));
}

export function openingBell(state: GameState, ctx: ModuleContext, seat: SeatId, ticker: Ticker, qty: number): void {
  assertFullExchange(state, ctx, "The opening bell");
  assertTradable(state, ctx, ticker);
  assertPositiveInt(ctx, qty, "qty");
  if (!openingBellOpen(state, seat)) ctx.fail("WRONG_PHASE", "the opening bell has rung: only before your first roll");
  const price = openingBellPrice(state, ticker);
  const cost = price * qty;
  const b = bourseOf(state);
  const spent = b.openingBell[seat] ?? 0;
  const cap = e3(state) ? openingBellCap(state) : OPENING_BELL_CAP;
  if (spent + cost > cap) ctx.fail("BOURSE_OPENING_CAP", `the opening bell allows ƒ${cap / 100} per seat (ƒ${(cap - spent) / 100} left)`);
  if (sharesOf(state, "ECONOMY", ticker) < qty) ctx.fail("INSUFFICIENT_HOLDINGS", `not enough ${ticker} for sale`);
  ctx.transfer(seat, "ECONOMY", cost, "bourse:openingBell", { ref: ticker });
  transferShares(state, "ECONOMY", seat, ticker, qty);
  b.openingBell[seat] = spent + cost;
  addBasis(state, seat, ticker, qty, cost);
  emitTrade(state, ctx, seat, ticker, qty, { avgPrice: price, notional: cost, commission: 0 }, false, "openingBell");
}

// ------------------------------------------------------------------ Shorts (§8.9)

function requiredCollateral(state: Readonly<GameState>, ticker: Ticker, qty: number): Cents {
  return roundHalfEven(SHORT_COLLATERAL * refCents(mustCompany(state, ticker)) * qty);
}

export function short(state: GameState, ctx: ModuleContext, seat: SeatId, ticker: Ticker, qty: number): void {
  assertFullExchange(state, ctx, "Short selling");
  assertMarketOpen(state, ctx);
  assertTradable(state, ctx, ticker);
  assertPositiveInt(ctx, qty, "qty");
  if (politicsMarginBan(state, seat)) ctx.fail("BOURSE_MARGIN_SUSPENDED", "short selling is suspended while your scandal is 75 or more");
  const avail = lendable(state, ticker);
  if (avail < qty) ctx.fail("BOURSE_NO_BORROW", `only ${avail} ${ticker} available to borrow`);
  const floor = onFloor(state, seat);
  const fill = trade(state, ctx, seat, ticker, -qty, floor);
  let pos = shortPos(state, seat, ticker);
  if (pos) settleCarry(state, ctx, pos);
  const total = shortQty(pos) + qty;
  const need = requiredCollateral(state, ticker, total);
  const add = Math.max(0, need - shortCollateral(pos));
  ctx.post(
    [
      { from: "ECONOMY", to: seat, cents: fill.notional },
      { from: seat, to: "MBP", cents: fill.commission },
      { from: seat, to: "ESCROW", cents: add },
    ],
    "bourse:short",
    { ref: ticker },
  );
  addFee(state, fill.commission);
  if (!pos) {
    const id = openPosition(state, {
      kind: "short",
      module: "bourse",
      creditor: "MBP",
      debtor: seat,
      principal: 0,
      collateral: { kind: "cash", cents: 0 },
      seniority: "secured",
      terms: { ticker, qty: 0, collateralCents: 0, openedTurn: state.turn.turnNumber, accrualPpm: tauPpm(state) },
    });
    pos = state.positions[id]!;
  }
  setShort(state, pos, total, shortCollateral(pos) + add);
  recordOpen(state, seat, ticker, "shorts", qty, fill.cashDelta);
  checkInsider(state, ctx, seat, ticker, qty);
  ctx.emit({ type: "bourse/shortOpened", seat, ticker, position: pos.id, qty, collateral: shortCollateral(pos) });
  emitTrade(state, ctx, seat, ticker, -qty, fill, floor, "short");
}

export function setShort(state: Readonly<GameState>, pos: Position, qty: number, collateral: Cents): void {
  const ticker = String(pos.terms.ticker);
  pos.terms.qty = qty;
  pos.terms.collateralCents = collateral;
  pos.collateral = { kind: "cash", cents: collateral };
  // The obligation is to return shares, not cash: principal stays 0 (the waterfall ignores it) and the
  // market value at P_ref is kept in terms for display; collateral in escrow covers the buy-in.
  pos.principal = 0;
  pos.terms.valueCents = qty > 0 ? roundHalfEven(refCents(mustCompany(state, ticker)) * qty) : 0;
}

/**
 * Buy back `qty` borrowed shares. Voluntary covers must be funded; forced buy-ins
 * (margin step, recall, squeeze-out) are paid from escrow first and then by the
 * seat, which may go negative into the shortfall procedure.
 */
export function cover(
  state: GameState,
  ctx: ModuleContext,
  seat: SeatId,
  ticker: Ticker,
  qty: number,
  kind: "cover" | "buyIn" = "cover",
): void {
  if (kind === "cover") assertMarketOpen(state, ctx);
  assertPositiveInt(ctx, qty, "qty");
  const pos = shortPos(state, seat, ticker);
  if (!pos) ctx.fail("BOURSE_NO_POSITION", `${seat} is not short ${ticker}`);
  const have = shortQty(pos);
  if (qty > have) ctx.fail("INVALID_ARGUMENT", `${seat} is short only ${have} ${ticker}`);
  settleCarry(state, ctx, pos);
  const floor = kind === "cover" && onFloor(state, seat);
  const fill = trade(state, ctx, seat, ticker, qty, floor);
  const cost = -fill.cashDelta;
  const coll = shortCollateral(pos);
  const release =
    kind === "cover" ? (qty === have ? coll : roundHalfEven((coll * qty) / have)) : qty === have ? coll : Math.min(coll, cost);
  ctx.post(
    [
      { from: "ESCROW", to: seat, cents: release },
      { from: seat, to: "ECONOMY", cents: fill.notional },
      { from: seat, to: "MBP", cents: fill.commission },
    ],
    kind === "cover" ? "bourse:cover" : "bourse:buyIn",
    { ref: ticker, allowNegative: kind === "buyIn" },
  );
  addFee(state, fill.commission);
  const leftQty = have - qty;
  const leftColl = coll - release;
  if (leftQty === 0) {
    if (leftColl > 0) ctx.transfer("ESCROW", seat, leftColl, "bourse:collateralRelease", { ref: pos.id });
    setShort(state, pos, 0, 0);
    closePosition(state, pos.id);
  } else setShort(state, pos, leftQty, leftColl);
  if (kind === "cover") {
    recordClose(state, ctx, seat, ticker, "shorts", qty, cost);
    checkInsider(state, ctx, seat, ticker, qty);
  }
  ctx.emit({ type: "bourse/shortCovered", seat, ticker, qty, forced: kind !== "cover" });
  emitTrade(state, ctx, seat, ticker, qty, fill, floor, kind);
}

/**
 * Close of business: mark the active seat's shorts to P_ref (150%). Top up from
 * cash, release any excess, or force a buy-in of the smallest number of shares
 * that restores the requirement.
 */
export function markShorts(state: GameState, ctx: ModuleContext, seat: SeatId): void {
  for (const pos of Object.values(state.positions)) {
    if (pos.module !== "bourse" || pos.kind !== "short" || pos.status !== "open" || pos.debtor !== seat) continue;
    const ticker = String(pos.terms.ticker);
    const qty = shortQty(pos);
    const need = requiredCollateral(state, ticker, qty);
    let coll = shortCollateral(pos);
    if (coll > need) {
      ctx.transfer("ESCROW", seat, coll - need, "bourse:collateralRelease", { ref: pos.id });
      setShort(state, pos, qty, need);
      continue;
    }
    if (coll < need) {
      const top = Math.min(need - coll, Math.max(0, state.ledger.cash[seat] ?? 0));
      if (top > 0) ctx.transfer(seat, "ESCROW", top, "bourse:collateralTopUp", { ref: pos.id });
      coll += top;
      setShort(state, pos, qty, coll);
    }
    if (coll >= need) {
      setShort(state, pos, qty, coll);
      continue;
    }
    // Smallest buy-in k such that collateral left covers 150% of what is still short.
    let k = qty;
    for (let j = 1; j < qty; j++) {
      const f = quote(state, ticker, j, { onFloor: false, absorb: absorbAllowed(state, seat, ticker, j) });
      const newRef = refCents(mustCompany(state, ticker)) * detExp(PERMANENT_SHARE * f.logImpact);
      if (coll + f.cashDelta >= SHORT_COLLATERAL * newRef * (qty - j)) {
        k = j;
        break;
      }
    }
    cover(state, ctx, seat, ticker, k, "buyIn");
  }
}

// ------------------------------------------------------------------ Short and cover previews (the order slip's exact figures)

/** What a short sale or a cover would do to the seat's cash and collateral: the engine's own arithmetic, nothing applied. */
export interface ShortTicket {
  ticker: Ticker;
  qty: number;
  /** Average fill a share, cents (unrounded). */
  avgPrice: number;
  notional: Cents;
  commission: Cents;
  /** Short fee owed up to now on the open short, charged before the order. */
  fee: Cents;
  /** Short: collateral added (from the proceeds first, then your cash). Cover: collateral released to you. */
  collateral: Cents;
  /** The change in your cash, cents. */
  cash: Cents;
  /** Mid after the order, cents. */
  newMid: number;
  floor: boolean;
  /** The short after the order: shares and collateral held. */
  leftQty: number;
  leftCollateral: Cents;
  /** At close of business the collateral is reset to 150% of the price: above this price (cents a share) it is topped up from cash. */
  topUpAbove: number | null;
  /** Above this price (cents a share) the collateral and your cash after the order no longer cover 150%: the Bourse buys shares back. */
  buyInAbove: number | null;
}

function thresholds(qty: number, coll: Cents, cash: Cents): Pick<ShortTicket, "topUpAbove" | "buyInAbove"> {
  if (qty <= 0) return { topUpAbove: null, buyInAbove: null };
  return { topUpAbove: coll / (SHORT_COLLATERAL * qty), buyInAbove: (coll + Math.max(0, cash)) / (SHORT_COLLATERAL * qty) };
}

/** short(state, …, qty) as figures: proceeds, the collateral it takes, the fee, your cash after. Null if it cannot be quoted. */
export function shortTicket(state: Readonly<GameState>, seat: SeatId, ticker: Ticker, qty: number): ShortTicket | null {
  if (!(qty >= 1) || !Number.isInteger(qty)) return null;
  const c0 = bourseOf(state).companies[ticker];
  if (!c0) return null;
  const floor = onFloor(state, seat);
  const fill = quote(state, ticker, -qty, { onFloor: floor, absorb: absorbAllowed(state, seat, ticker, -qty), seat });
  // the trade moves P_ref first (its permanent share); the fee and the collateral are read after it, as short() does
  const c1 = { ...c0 };
  shiftRefLog(c1, PERMANENT_SHARE * fill.logImpact);
  const b = bourseOf(state);
  const after = { ...state, modules: { ...state.modules, bourse: { ...b, companies: { ...b.companies, [ticker]: c1 } } } } as GameState;
  const pos = shortPos(state, seat, ticker);
  const fee = pos ? carryDue(after, pos, tauPpm(state)) : 0;
  const total = shortQty(pos) + qty;
  const need = roundHalfEven(SHORT_COLLATERAL * refCents(c1) * total);
  const add = Math.max(0, need - shortCollateral(pos));
  const cash = fill.notional - fill.commission - add - fee;
  const leftCollateral = shortCollateral(pos) + add;
  return {
    ticker, qty, avgPrice: fill.avgPrice, notional: fill.notional, commission: fill.commission, fee, collateral: add, cash, newMid: fill.newMid, floor,
    leftQty: total, leftCollateral, ...thresholds(total, leftCollateral, (state.ledger.cash[seat] ?? 0) + cash),
  };
}

/** cover(state, …, qty) as figures: what the shares cost, the collateral released, the fee, your cash after. Null if not short. */
export function coverTicket(state: Readonly<GameState>, seat: SeatId, ticker: Ticker, qty: number): ShortTicket | null {
  if (!(qty >= 1) || !Number.isInteger(qty)) return null;
  const pos = shortPos(state, seat, ticker);
  if (!pos) return null;
  const have = shortQty(pos);
  if (qty > have) return null;
  const fee = carryDue(state, pos, tauPpm(state));
  const floor = onFloor(state, seat);
  const fill = quote(state, ticker, qty, { onFloor: floor, absorb: absorbAllowed(state, seat, ticker, qty), seat });
  const coll = shortCollateral(pos);
  const release = qty === have ? coll : roundHalfEven((coll * qty) / have);
  const cash = release - fill.notional - fill.commission - fee;
  const leftQty = have - qty;
  const leftCollateral = coll - release;
  return {
    ticker, qty, avgPrice: fill.avgPrice, notional: fill.notional, commission: fill.commission, fee, collateral: release, cash, newMid: fill.newMid, floor,
    leftQty, leftCollateral, ...thresholds(leftQty, leftCollateral, (state.ledger.cash[seat] ?? 0) + cash),
  };
}

// ------------------------------------------------------------------ Margin calls (§8.8, GAME_DESIGN §5.5)

/** Smallest whole number of shares to sell (with impact) so the equity ratio is back to 50%, or everything. */
export function forcedSaleSize(state: Readonly<GameState>, pos: Position): number {
  const ticker = String(pos.terms.ticker);
  const q = pledged(pos);
  const c = mustCompany(state, ticker);
  for (let s = 1; s <= q; s++) {
    const f = quote(state, ticker, -s, { onFloor: false, absorb: absorbAllowed(state, pos.debtor as SeatId, ticker, -s) });
    const loanAfter = pos.principal - f.cashDelta;
    if (loanAfter <= 0) return s;
    const ref = refCents(c) * detExp(PERMANENT_SHARE * f.logImpact);
    if (s < q && equityRatio(ref, q - s, loanAfter) >= INITIAL_MARGIN) return s;
  }
  return q;
}

export function marginRatio(state: Readonly<GameState>, pos: Position): number {
  const ticker = String(pos.terms.ticker);
  return equityRatio(refCents(mustCompany(state, ticker)), pledged(pos), pos.principal);
}

/** Margin step of close of business: issue calls for every seat; liquidate the active seat's unmet calls. */
export function runMarginStep(state: GameState, ctx: ModuleContext, active: SeatId, maintenance: number): void {
  const b = bourseOf(state);
  for (const pos of Object.values(state.positions)) {
    if (pos.module !== "bourse" || pos.kind !== "margin" || pos.status !== "open") continue;
    const seat = pos.debtor as SeatId;
    const ticker = String(pos.terms.ticker);
    // Shares may have left by contract: the pledge cannot exceed the holding.
    const held = sharesOf(state, seat, ticker);
    if (pos.collateral?.kind === "shares" && pos.collateral.qty > held) pos.collateral.qty = held;
    if (pos.principal <= 0) {
      closeMargin(state, pos);
      continue;
    }
    const ratio = marginRatio(state, pos);
    const callAt = b.marginCalls[pos.id];
    if (ratio >= maintenance) {
      if (callAt !== undefined) {
        delete b.marginCalls[pos.id];
        ctx.emit({ type: "bourse/marginCallMet", seat, ticker, position: pos.id });
      }
      continue;
    }
    if (callAt === undefined) {
      b.marginCalls[pos.id] = state.turn.turnNumber;
      const q = pledged(pos);
      ctx.emit({
        type: "bourse/marginCall",
        seat,
        ticker,
        position: pos.id,
        ratioBp: roundHalfEven(ratio * 10000),
        callPriceCents: q > 0 ? roundHalfEven(pos.principal / ((1 - maintenance) * q)) : 0,
      });
      continue;
    }
    if (seat !== active || callAt >= state.turn.turnNumber) continue;
    // The call was not met at the seat's desk: force-sell at the bid with impact.
    const s = pledged(pos) > 0 ? forcedSaleSize(state, pos) : 0;
    if (s > 0) sell(state, ctx, seat, ticker, s, "forced");
    const after = state.positions[pos.id]!;
    if (after.status === "open" && pledged(after) === 0 && after.principal > 0) {
      ctx.post({ from: seat, to: "MBP", cents: after.principal }, "bourse:marginRepay", { allowNegative: true, ref: pos.id });
      after.principal = 0;
      closeMargin(state, after);
    }
    delete b.marginCalls[pos.id];
    ctx.emit({
      type: "bourse/forcedLiquidation",
      seat,
      ticker,
      position: pos.id,
      sold: s,
      ratioAfterBp: after.status === "open" ? roundHalfEven(marginRatio(state, after) * 10000) : 10000,
    });
  }
}

// ------------------------------------------------------------------ Rumours and reports (§8.12)

export function rumour(state: GameState, ctx: ModuleContext, seat: SeatId, ticker: Ticker, direction: 1 | -1): void {
  assertFullExchange(state, ctx, "Planting a rumour");
  assertMarketOpen(state, ctx);
  assertTradable(state, ctx, ticker);
  if (direction !== 1 && direction !== -1) ctx.fail("INVALID_ARGUMENT", "direction must be 1 or -1");
  const pgz = pgzControlledBy(state, seat);
  const cost = pgz ? RUMOUR_COST_PGZ : RUMOUR_COST;
  ctx.transfer(seat, "PGZ", cost, "bourse:rumour", { ref: ticker });
  const c = mustCompany(state, ticker);
  addScandal(state, ctx, seat, RUMOUR_SCANDAL, "planted a rumour");
  const rng = ctx.rng("market");
  const believed = nextFloat(rng) < (pgz ? RUMOUR_BELIEF_PGZ : RUMOUR_BELIEF);
  if (believed) {
    const L = detExp(RUMOUR_DISPERSION * nextNormal(rng) - (RUMOUR_DISPERSION * RUMOUR_DISPERSION) / 2);
    addCrowdTotal(c, direction * RUMOUR_DRIFT * L);
  }
  bourseOf(state).rumours.push({ seat, ticker, direction, believed, turn: state.turn.turnNumber });
  tripBook(state, seat, ticker).rumourTurn = state.turn.turnNumber;
  ctx.emit({ type: "bourse/rumour", seat, ticker, believed });
}

export function report(state: GameState, ctx: ModuleContext, seat: SeatId, target: SeatId, ticker: Ticker): void {
  assertFullExchange(state, ctx, "Reporting to the Bourse Commission");
  assertMarketOpen(state, ctx);
  assertTradable(state, ctx, ticker);
  if (target === seat) ctx.fail("INVALID_ARGUMENT", "you cannot report yourself");
  if (!state.seats.some((s) => s.id === target)) ctx.fail("INVALID_ARGUMENT", `no seat ${target}`);
  ctx.transfer(seat, "EXCHEQUER", REPORT_COST, "bourse:report", { ref: ticker });
  tripBook(state, target, ticker).reportedUntilTurn = state.turn.turnNumber + 8;
  ctx.emit({ type: "bourse/reported", seat, target, ticker });
}

/** Crowd drift in log units for display. */
export function crowdLog(state: Readonly<GameState>, ticker: Ticker): number {
  return mustCompany(state, ticker).crowdE9 / LOG;
}

