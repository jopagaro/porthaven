/**
 * Corporate actions: IPOs (§8.10, GAME_DESIGN §5.5), tender offers and their
 * defences, the squeeze-out, payout policy, municipalisation (§8.11), player and
 * corporate bond issues and dealer bond trades (§7.5–7.6), and liquidation.
 */
import { roundHalfEven, type Cents } from "../../math/money";
import { nextFloat, nextNormal, type RngState } from "../../math/rng";
import { hashString } from "../../math/rng";
import { WARDS, printedRent, square } from "../../core/board";
import type { ModuleContext } from "../../core/module";
import {
  bondsOf,
  getBond,
  issueShares,
  listCompany,
  lotsOwnedBy,
  positionsOf,
  setLotOwner,
  sharesOf,
  shareholders,
  transferBonds,
  transferShares,
} from "../../core/tables";
import type { EntityId, GameState, SeatId, Ticker } from "../../core/types";
import {
  BOND_FACE,
  BOND_MAX_N,
  BOND_MIN_N,
  CONTROL_BP,
  COUNTER_BID_STEP,
  DEFAULT_PAYOUT_BP,
  INJUNCTION_COST,
  IPO_FILING_FEE,
  IPO_MAX_FLOAT_BP,
  IPO_MIN_FLOAT_BP,
  IPO_MIN_REPUTATION,
  IPO_REOFFER_DISCOUNT,
  IPO_SHARES,
  IPO_UNDERWRITING,
  LOG,
  PLAYER_BOND_CAP,
  POISON_PILL_SHARES,
  PX,
  SQUEEZE_OUT_BP,
  TAKEOVER_PREMIUM,
  bondMarketOpen,
  type Rating,
} from "./params";
import { assessedValue, personalityOf, ratingOf, recentDefault, recordedRent, reputationOf } from "./readers";
import { bourseOf, companyOf, mustCompany, outstanding, refCents, setRefCents } from "./market";
import { fairValueCents, peCyclical } from "./company";
import { macroView } from "./readers";
import {
  assertMarketOpen,
  assertOwnDesk,
  assertPositiveInt,
  assertTradable,
  controllerOf,
  defenderOf,
  freeHoldings,
  holdingBp,
  isSeat,
  lentShares,
  marginPos,
  settleCarry,
  shortPos,
  shortQty,
} from "./ops";
import { assertFullExchange, cover, sell } from "./trading";
import { e3, ipoShares, poisonPillShares } from "./edition3";
import { callChairLoansOf } from "./chair";
import { bondLiabilities, dealerTotal, faceOutstanding, issueBonds } from "./bonds";
import type { CompanyState, TenderOffer } from "./state";
import { bourseNetWorth } from "./networth";

// ------------------------------------------------------------------ Company records

export function newCompany(
  ticker: Ticker,
  name: string,
  model: CompanyState["model"],
  listingPriceCents: Cents,
  rng: RngState,
): CompanyState {
  return {
    ticker,
    name,
    model,
    listingPriceCents,
    refE4: listingPriceCents * PX,
    tempE9: 0,
    crowdE9: 0,
    absorbE9: 0,
    crowdCumE9: 0,
    etaMilli: 1400,
    nextNoiseE9: roundHalfEven(nextNormal(rng) * LOG),
    quarterOpenE4: listingPriceCents * PX,
    earningsHist: [],
    lastRevenue: 0,
    lastEbt: 0,
    lossCarryForward: 0,
    payoutBp: DEFAULT_PAYOUT_BP,
    fixedCostAdj: 0,
    surpriseBp: 0,
    pendingShockE9: 0,
    scheduledShocks: [],
    lastDpsCents: 0,
    pillUsed: false,
    tariffMilli: 1000,
    expectedTariffMilli: null,
    windfallLevyBp: 0,
    windfallLevyUntilQuarter: 0,
    usageMultMilli: 1000,
    rateFreezeUntilQuarter: 0,
    ward: null,
    founder: null,
    cashSnapshot: 0,
    nonOperating: 0,
    feesThisQuarter: 0,
    municipalised: false,
  };
}

// ------------------------------------------------------------------ IPO (§8.10)

/** V = 0.8 × assessed value of the ward + 8 × average quarterly rent (last 4 quarters). Cents (real). */
export function ipoValuation(state: Readonly<GameState>, ward: number): number {
  const w = WARDS[ward - 1];
  if (!w) return 0;
  let assessed = 0;
  let rent = 0;
  for (const sq of w.streets) {
    assessed += assessedValue(state, sq);
    const rec = recordedRent(state, sq);
    if (rec && rec.length > 0) {
      const last = rec.slice(-4);
      rent += last.reduce((a, b) => a + b, 0) / last.length;
    } else {
      // No recorded history: expected rent = printed rent (chartered) × 16/40 landings a quarter (§10.2).
      rent += printedRent(sq, state.lots[sq]!.level, true) * 0.4;
    }
  }
  return 0.8 * assessed + 8 * rent;
}

export interface IpoCheck {
  ok: boolean;
  reason: string;
}

export function ipoEligibility(state: Readonly<GameState>, seat: SeatId, ward: number): IpoCheck {
  const w = WARDS[ward - 1];
  if (!w) return { ok: false, reason: `no ward ${ward}` };
  for (const sq of w.streets) {
    const l = state.lots[sq]!;
    if (l.owner !== seat) return { ok: false, reason: `you need the full ${w.name} charter` };
    if (l.mortgaged) return { ok: false, reason: `${square(sq).name} is mortgaged` };
    if (l.underConstruction) return { ok: false, reason: `${square(sq).name} is under construction` };
  }
  if (reputationOf(state, seat) < IPO_MIN_REPUTATION) return { ok: false, reason: "Reputation must be 40 or more" };
  if (recentDefault(state, seat, 4)) return { ok: false, reason: "a default in the last 4 quarters" };
  return { ok: true, reason: "" };
}

const SUBSCRIPTION: Record<Rating, number> = { AAA: 1.15, AA: 1.1, A: 1.05, BBB: 1.0, BB: 0.85, B: 0.7, CCC: 0.5, D: 0.2 };

export function ipo(state: GameState, ctx: ModuleContext, seat: SeatId, ward: number, ticker: Ticker, floatBp: number): void {
  assertFullExchange(state, ctx, "Floating a ward company");
  assertOwnDesk(state, ctx, seat);
  const chk = ipoEligibility(state, seat, ward);
  if (!chk.ok) ctx.fail("BOURSE_IPO_INELIGIBLE", chk.reason);
  if (typeof ticker !== "string" || !/^[A-Z]{3}$/.test(ticker)) ctx.fail("INVALID_ARGUMENT", "the ticker must be three capital letters");
  if (state.shares.outstanding[ticker] !== undefined || Object.prototype.hasOwnProperty.call(state.ledger.cash, ticker)) ctx.fail("INVALID_ARGUMENT", `${ticker} is taken`);
  if (!Number.isInteger(floatBp) || floatBp < IPO_MIN_FLOAT_BP || floatBp > IPO_MAX_FLOAT_BP)
    ctx.fail("INVALID_ARGUMENT", "float must be 20%–100% of the shares");
  const V = ipoValuation(state, ward);
  const N = e3(state) ? ipoShares(state) : IPO_SHARES;
  let price = Math.floor(V / N);
  if (price < 1) ctx.fail("BOURSE_IPO_INELIGIBLE", "the ward is worth too little to list");
  const floatShares = Math.floor((N * floatBp) / 10000);
  // Book-building: investors subscribe according to the founder's rating.
  const rng = ctx.rng("bourse");
  const demand = SUBSCRIPTION[ratingOf(state, seat)] * (0.7 + 0.6 * nextFloat(rng));
  let sold = Math.min(floatShares, Math.floor(floatShares * demand));
  let reoffered = false;
  if (sold < floatShares) {
    reoffered = true;
    price = Math.floor(price * IPO_REOFFER_DISCOUNT);
    sold = Math.min(floatShares, Math.floor((floatShares * demand) / IPO_REOFFER_DISCOUNT));
  }
  const gross = sold * price;
  const fee = IPO_FILING_FEE + roundHalfEven(gross * IPO_UNDERWRITING);
  listCompany(state, ticker, N, seat);
  const name = `${WARDS[ward - 1]!.name} Holdings`;
  const c = newCompany(ticker, name, "ipo", price, ctx.rng("market"));
  c.ward = ward;
  c.founder = seat;
  const pe = peCyclical(macroView(state).baseBp, macroView(state).phase, e3(state));
  const e = roundHalfEven((price * N) / (4 * pe));
  c.earningsHist = [e, e, e, e];
  const b = bourseOf(state);
  b.companies[ticker] = c;
  b.order.push(ticker);
  if (sold > 0) transferShares(state, seat, "ECONOMY", ticker, sold);
  ctx.post(
    [
      { from: "ECONOMY", to: seat, cents: gross },
      { from: seat, to: "MBP", cents: fee },
    ],
    "bourse:ipo",
    { ref: ticker },
  );
  const mbp = b.companies.MBP;
  if (mbp) mbp.feesThisQuarter += fee;
  for (const sq of WARDS[ward - 1]!.streets) setLotOwner(state, sq, ticker);
  c.cashSnapshot = state.ledger.cash[ticker] ?? 0;
  ctx.emit({ type: "bourse/ipo", seat, ticker, ward, priceCents: price, floated: sold, proceeds: gross - fee, reoffered });
}

// ------------------------------------------------------------------ Tender offers (§8.10, GAME_DESIGN §5.5)

export function minOfferPrice(state: Readonly<GameState>, ticker: Ticker): Cents {
  return Math.ceil(TAKEOVER_PREMIUM * refCents(mustCompany(state, ticker)) - 1e-9);
}

/** Shares a bidder must buy to pass 50%. */
export function sharesToControl(state: Readonly<GameState>, bidder: SeatId, ticker: Ticker): number {
  const n = outstanding(state, ticker);
  return Math.max(0, Math.floor(n / 2) + 1 - sharesOf(state as GameState, bidder, ticker));
}

export function activeOffer(state: Readonly<GameState>, ticker: Ticker): TenderOffer | null {
  for (const o of Object.values(bourseOf(state).offers)) if (o.ticker === ticker) return o;
  return null;
}

function refundOffer(state: GameState, ctx: ModuleContext, o: TenderOffer): void {
  if (o.escrowCents > 0) ctx.transfer("ESCROW", o.bidder, o.escrowCents, "bourse:offerRefund", { ref: o.id });
  o.escrowCents = 0;
  delete bourseOf(state).offers[o.id];
}

export function tenderOffer(state: GameState, ctx: ModuleContext, seat: SeatId, ticker: Ticker, priceCents: Cents, qty: number): void {
  assertOwnDesk(state, ctx, seat);
  assertTradable(state, ctx, ticker);
  assertPositiveInt(ctx, priceCents, "priceCents");
  assertPositiveInt(ctx, qty, "qty");
  const min = minOfferPrice(state, ticker);
  if (priceCents < min) ctx.fail("BOURSE_OFFER_TOO_LOW", `the offer must be at least 10% above market (ƒ${(min / 100).toFixed(2)})`);
  const needed = sharesToControl(state, seat, ticker);
  if (needed <= 0) ctx.fail("ILLEGAL_ACTION", `${seat} already controls ${ticker}`);
  if (qty < needed) ctx.fail("INVALID_ARGUMENT", `the offer must seek at least ${needed} shares to pass 50%`);
  const others = outstanding(state, ticker) - sharesOf(state, seat, ticker);
  if (qty > others) ctx.fail("INVALID_ARGUMENT", `only ${others} shares are held by others`);
  const prev = activeOffer(state, ticker);
  if (prev) {
    if (priceCents < Math.ceil(prev.priceCents * COUNTER_BID_STEP - 1e-9))
      ctx.fail("BOURSE_OFFER_TOO_LOW", "a counter-bid must beat the standing offer by 5%");
    refundOffer(state, ctx, prev);
  }
  const id = ctx.nextId("TO");
  const escrow = priceCents * qty;
  ctx.transfer(seat, "ESCROW", escrow, "bourse:offerEscrow", { ref: id });
  bourseOf(state).offers[id] = {
    id,
    bidder: seat,
    ticker,
    priceCents,
    qty,
    escrowCents: escrow,
    openedQuarter: state.clock.quarter,
    closesQuarter: state.clock.quarter + 1,
    tenders: {},
    injunctionUsed: false,
    whiteKnightInvited: false,
    // Edition 3 (M1 rule 10): the public's reference is the market price when the offer was made.
    ...(e3(state) ? { refAtOfferCents: Math.max(1, roundHalfEven(refCents(mustCompany(state, ticker)))) } : {}),
  };
  ctx.emit({ type: "bourse/tenderOffer", offer: id, bidder: seat, ticker, priceCents, qty });
}

function mustOffer(state: Readonly<GameState>, ctx: ModuleContext, id: string): TenderOffer {
  const o = bourseOf(state).offers[id];
  if (!o) ctx.fail("BOURSE_NO_OFFER", `no open offer ${id}`);
  return o;
}

export function freeShares(state: Readonly<GameState>, seat: SeatId, ticker: Ticker): number {
  return freeHoldings(state, seat, ticker);
}

export function tender(state: GameState, ctx: ModuleContext, seat: SeatId, offer: string, qty: number): void {
  assertMarketOpen(state, ctx);
  const o = mustOffer(state, ctx, offer);
  assertPositiveInt(ctx, qty, "qty");
  if (seat === o.bidder) ctx.fail("INVALID_ARGUMENT", "the bidder cannot tender to itself");
  const free = freeShares(state, seat, o.ticker);
  if (qty > free) ctx.fail("INSUFFICIENT_HOLDINGS", `${seat} has ${free} unpledged ${o.ticker}`);
  o.tenders[seat] = qty;
  ctx.emit({ type: "bourse/tendered", offer, seat, qty });
}

export function withdrawTender(state: GameState, ctx: ModuleContext, seat: SeatId, offer: string): void {
  assertMarketOpen(state, ctx);
  const o = mustOffer(state, ctx, offer);
  if (o.tenders[seat] === undefined) ctx.fail("INVALID_ARGUMENT", `${seat} has not tendered`);
  delete o.tenders[seat];
}

/** An AI holder's reservation multiple of fair value, 1.0–1.2 by personality (stable hash). */
export function aiReservation(state: Readonly<GameState>, seat: SeatId): number {
  return 1 + (hashString(personalityOf(state, seat)) % 201) / 1000;
}

/** Largest-remainder integer allocation of `total` across weights (never negative, sums exactly). */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0 || total <= 0) return weights.map(() => 0);
  const t = Math.min(total, sum);
  const raw = weights.map((w) => (t * w) / sum);
  const out = raw.map((r, i) => Math.min(weights[i]!, Math.floor(r)));
  let left = t - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, b) => b.f - a.f || a.i - b.i);
  for (let k = 0; left > 0 && k < order.length * 2; k++) {
    const i = order[k % order.length]!.i;
    if (out[i]! < weights[i]!) {
      out[i] = out[i]! + 1;
      left -= 1;
    }
  }
  return out;
}

/** Close an offer at its quarter-end: collect tenders, buy if the bidder passes 50%, else refund. */
export function closeOffer(state: GameState, ctx: ModuleContext, o: TenderOffer): void {
  const t = o.ticker;
  const fair = fairValueCents(state, t);
  const sellers: Array<{ entity: EntityId; qty: number }> = [];
  for (const s of state.seats) {
    if (s.id === o.bidder || s.status !== "active") continue;
    const explicit = o.tenders[s.id];
    const free = freeShares(state, s.id, t);
    let q = 0;
    if (explicit !== undefined) q = Math.min(explicit, free);
    else if (s.kind === "ai" && o.priceCents >= fair * aiReservation(state, s.id)) q = free;
    if (q > 0) sellers.push({ entity: s.id, qty: q });
  }
  // The public tenders progressively as the premium over fair value grows (reservations 1.0–1.2× fair).
  // Edition 3: over the market price at the offer, which every holder saw (all of it at a 20% premium).
  const pubRef = e3(state) && o.refAtOfferCents !== undefined && o.refAtOfferCents > 0 ? o.refAtOfferCents : fair;
  const pubFrac = Math.max(0, Math.min(1, (o.priceCents / pubRef - 1) / 0.2));
  const pubFree = Math.max(0, sharesOf(state, "ECONOMY", t) - lentShares(state, t));
  const pubQ = Math.floor(pubFree * pubFrac);
  if (pubQ > 0) sellers.push({ entity: "ECONOMY", qty: pubQ });
  const offered = sellers.reduce((a, x) => a + x.qty, 0);
  const buyQty = Math.min(o.qty, offered);
  const n = outstanding(state, t);
  const success = (sharesOf(state, o.bidder, t) + buyQty) * 10000 > CONTROL_BP * n;
  let bought = 0;
  if (success) {
    const alloc = allocate(buyQty, sellers.map((x) => x.qty));
    const postings = [];
    for (let i = 0; i < sellers.length; i++) {
      const q = alloc[i]!;
      if (q <= 0) continue;
      transferShares(state, sellers[i]!.entity, o.bidder, t, q);
      postings.push({ from: "ESCROW" as EntityId, to: sellers[i]!.entity, cents: q * o.priceCents });
      bought += q;
    }
    ctx.post(postings, "bourse:tenderSettlement", { ref: o.id });
    o.escrowCents -= bought * o.priceCents;
    bourseOf(state).lastOfferPrice[t] = { bidder: o.bidder, priceCents: o.priceCents, quarter: state.clock.quarter };
  }
  refundOffer(state, ctx, o);
  ctx.emit({
    type: "bourse/offerClosed",
    offer: o.id,
    ticker: t,
    bought,
    success,
    bidderPctBp: roundHalfEven(holdingBp(state, o.bidder, t)),
  });
  if (success) ctx.emit({ type: "bourse/control", seat: o.bidder, ticker: t, pctBp: roundHalfEven(holdingBp(state, o.bidder, t)) });
}

/**
 * The squeeze-out completes a tender offer (§8.10): it may be used until the end of the
 * quarter after the offer closed. Without a window the offer price would be a perpetual
 * option to buy out the minority at a stale price, however far the market has risen.
 */
export function squeezeOutOpen(state: Readonly<GameState>, last: { quarter?: number }): boolean {
  return typeof last.quarter === "number" && state.clock.quarter <= last.quarter + 1;
}

export function squeezeOut(state: GameState, ctx: ModuleContext, seat: SeatId, ticker: Ticker): void {
  assertFullExchange(state, ctx, "The squeeze-out");
  assertOwnDesk(state, ctx, seat);
  assertTradable(state, ctx, ticker);
  const last = bourseOf(state).lastOfferPrice[ticker];
  if (!last || last.bidder !== seat) ctx.fail("ILLEGAL_ACTION", "only a successful bidder may squeeze out");
  if (!squeezeOutOpen(state, last))
    ctx.fail("ILLEGAL_ACTION", `the right to squeeze out at the Q${last.quarter} offer price has lapsed (it runs to the end of the next quarter)`);
  if (holdingBp(state, seat, ticker) < SQUEEZE_OUT_BP) ctx.fail("ILLEGAL_ACTION", "the squeeze-out needs 90% of the shares");
  // Borrowed shares are recalled first (forced buy-ins at market).
  for (const s of state.seats) {
    const p = shortPos(state, s.id, ticker);
    if (p) cover(state, ctx, s.id, ticker, shortQty(p), "buyIn");
  }
  const postings = [];
  let total = 0;
  for (const h of shareholders(state, ticker)) {
    if (h.entity === seat) continue;
    const mp = isSeat(state, h.entity) ? marginPos(state, h.entity, ticker) : null;
    if (mp) settleCarry(state, ctx, mp);
    transferShares(state, h.entity, seat, ticker, h.qty);
    postings.push({ from: seat as EntityId, to: h.entity, cents: h.qty * last.priceCents });
    total += h.qty;
    if (mp) {
      // Proceeds of pledged shares repay the margin loan.
      const repay = Math.min(mp.principal, h.qty * last.priceCents);
      postings.push({ from: h.entity, to: "MBP" as EntityId, cents: repay });
      mp.principal -= repay;
      if (mp.collateral?.kind === "shares") mp.collateral.qty = 0;
      if (mp.principal > 0) postings.push({ from: h.entity, to: "MBP" as EntityId, cents: mp.principal });
      mp.principal = 0;
      mp.status = "closed";
      delete bourseOf(state).marginCalls[mp.id];
    }
  }
  ctx.post(postings, "bourse:squeezeOut", { ref: ticker });
  ctx.emit({ type: "bourse/squeezeOut", seat, ticker, qty: total, priceCents: last.priceCents });
}

export function poisonPill(state: GameState, ctx: ModuleContext, seat: SeatId, ticker: Ticker): void {
  assertFullExchange(state, ctx, "The poison pill");
  assertOwnDesk(state, ctx, seat);
  const c = mustCompany(state, ticker);
  const o = activeOffer(state, ticker);
  if (!o) ctx.fail("ILLEGAL_ACTION", "a poison pill needs a bid to defend against");
  if (defenderOf(state, ticker, o.bidder) !== seat) ctx.fail("ILLEGAL_ACTION", "only the controlling holder may swallow the pill");
  if (c.pillUsed) ctx.fail("ILLEGAL_ACTION", "the poison pill has already been used");
  const holders = shareholders(state, ticker).filter((h) => h.entity !== o.bidder);
  const pill = e3(state) ? poisonPillShares(state) : POISON_PILL_SHARES;
  const alloc = allocate(pill, holders.map((h) => h.qty));
  const n0 = outstanding(state, ticker);
  holders.forEach((h, i) => {
    if (alloc[i]! > 0) issueShares(state, ticker, h.entity, alloc[i]!);
  });
  // The company is worth no more for having more shares: the price dilutes, so the pill moves
  // value from the bidder to the other holders instead of printing it (and the free shares
  // cannot be dumped on the jobber at the undiluted price).
  const dil = n0 / Math.max(1, outstanding(state, ticker));
  setRefCents(c, refCents(c) * dil);
  c.quarterOpenE4 = Math.max(1, roundHalfEven(c.quarterOpenE4 * dil));
  c.pillUsed = true;
  ctx.emit({ type: "bourse/poisonPill", ticker, shares: pill });
}

export function injunction(state: GameState, ctx: ModuleContext, seat: SeatId, offer: string): void {
  assertFullExchange(state, ctx, "An injunction against a bid");
  assertOwnDesk(state, ctx, seat);
  const o = mustOffer(state, ctx, offer);
  if (defenderOf(state, o.ticker, o.bidder) !== seat) ctx.fail("ILLEGAL_ACTION", "only the controlling holder may seek an injunction");
  if (o.injunctionUsed) ctx.fail("ILLEGAL_ACTION", "an injunction has already delayed this offer");
  ctx.transfer(seat, "EXCHEQUER", INJUNCTION_COST, "bourse:injunction", { ref: o.id });
  o.injunctionUsed = true;
  o.closesQuarter += 1;
  ctx.emit({ type: "bourse/offerDelayed", offer: o.id, closesQuarter: o.closesQuarter });
}

export function inviteWhiteKnight(state: GameState, ctx: ModuleContext, seat: SeatId, offer: string): void {
  assertFullExchange(state, ctx, "Inviting a white knight");
  assertOwnDesk(state, ctx, seat);
  const o = mustOffer(state, ctx, offer);
  if (defenderOf(state, o.ticker, o.bidder) !== seat) ctx.fail("ILLEGAL_ACTION", "only the controlling holder may invite a white knight");
  if (o.whiteKnightInvited) ctx.fail("ILLEGAL_ACTION", "a white knight has already been invited");
  o.whiteKnightInvited = true;
  ctx.emit({ type: "bourse/whiteKnight", offer: o.id, seat });
}

export function setPayout(state: GameState, ctx: ModuleContext, seat: SeatId, ticker: Ticker, payoutBp: number): void {
  assertMarketOpen(state, ctx);
  const c = mustCompany(state, ticker);
  if (!Number.isInteger(payoutBp) || payoutBp < 0 || payoutBp > 10000) ctx.fail("INVALID_ARGUMENT", "payout must be 0–10000 bp");
  if (controllerOf(state, ticker) !== seat) ctx.fail("ILLEGAL_ACTION", "only a holder of more than 50% sets the payout");
  c.payoutBp = payoutBp;
  ctx.emit({ type: "bourse/payoutSet", ticker, payoutBp });
}

/** The city buys every share at `fairBp` of fair value, in cash (§8.11). */
export function municipalise(state: GameState, ctx: ModuleContext, ticker: Ticker, fairBp: number): void {
  const c = mustCompany(state, ticker);
  if (c.municipalised) ctx.fail("ILLEGAL_ACTION", `${ticker} is already municipal`);
  if (!Number.isInteger(fairBp) || fairBp < 8000 || fairBp > 10000) ctx.fail("INVALID_ARGUMENT", "municipalisation pays 80–100% of fair value");
  const o = activeOffer(state, ticker);
  if (o) refundOffer(state, ctx, o);
  for (const s of state.seats) {
    const p = shortPos(state, s.id, ticker);
    if (p) cover(state, ctx, s.id, ticker, shortQty(p), "buyIn");
  }
  const price = roundHalfEven((fairValueCents(state, ticker) * fairBp) / 10000);
  const postings = [];
  for (const h of shareholders(state, ticker)) {
    if (h.entity === "EXCHEQUER") continue;
    const mp = isSeat(state, h.entity) ? marginPos(state, h.entity, ticker) : null;
    if (mp) settleCarry(state, ctx, mp);
    transferShares(state, h.entity, "EXCHEQUER", ticker, h.qty);
    postings.push({ from: "EXCHEQUER" as EntityId, to: h.entity, cents: h.qty * price });
    if (mp) {
      postings.push({ from: h.entity, to: "MBP" as EntityId, cents: mp.principal });
      mp.principal = 0;
      if (mp.collateral?.kind === "shares") mp.collateral.qty = 0;
      mp.status = "closed";
      delete bourseOf(state).marginCalls[mp.id];
    }
  }
  ctx.post(postings, "bourse:municipalisation", { ref: ticker, allowNegative: true });
  c.municipalised = true;
  ctx.emit({ type: "bourse/municipalised", ticker, priceCents: price });
}

// ------------------------------------------------------------------ Bonds: issue and trade (§7.5–7.6)

/** Liquidation net worth approximation for the player-bond size cap (§7.5). */
export function approxLiquidationNetWorth(state: Readonly<GameState>, seat: SeatId): number {
  let nw = (state.ledger.cash[seat] ?? 0) + bourseNetWorth(state, seat);
  for (const l of lotsOwnedBy(state as GameState, seat)) nw += assessedValue(state, l.square);
  for (const p of Object.values(state.positions)) {
    if (p.status !== "open" || p.module === "bourse") continue;
    if (p.debtor === seat) nw -= p.principal;
    if (p.creditor === seat) nw += p.principal;
  }
  return nw;
}

/** Book equity for a company's bond cap: cash + deeds − loans − bonds. */
export function bookEquity(state: Readonly<GameState>, ticker: Ticker): number {
  let v = state.ledger.cash[ticker] ?? 0;
  for (const l of lotsOwnedBy(state as GameState, ticker)) v += assessedValue(state, l.square);
  for (const p of positionsOf(state as GameState, ticker, "debtor")) v -= p.principal;
  v -= bondLiabilities(state, ticker);
  return v;
}

export interface BondIssueCheck {
  ok: boolean;
  reason: string;
  capFace: number;
}

export function bondIssueCheck(state: Readonly<GameState>, seat: SeatId, issuer: EntityId, units: number, n: number): BondIssueCheck {
  const face = units * BOND_FACE;
  if (n < BOND_MIN_N || n > BOND_MAX_N) return { ok: false, reason: "maturity must be 4–16 quarters", capFace: 0 };
  if (issuer === seat) {
    const r = ratingOf(state, seat);
    if (!bondMarketOpen(r)) return { ok: false, reason: `the bond market is closed to a ${r} credit`, capFace: 0 };
    const cap = PLAYER_BOND_CAP * approxLiquidationNetWorth(state, seat) - faceOutstanding(state, seat);
    if (face > cap) return { ok: false, reason: "bonds are capped at 50% of liquidation net worth", capFace: Math.max(0, cap) };
    return { ok: true, reason: "", capFace: cap };
  }
  if (!companyOf(state, issuer) || companyOf(state, issuer)!.municipalised) return { ok: false, reason: `${issuer} cannot issue`, capFace: 0 };
  if (controllerOf(state, issuer) !== seat) return { ok: false, reason: `you do not control ${issuer}`, capFace: 0 };
  const r = ratingOf(state, issuer);
  if (!bondMarketOpen(r)) return { ok: false, reason: `the bond market is closed to a ${r} credit`, capFace: 0 };
  const cap = bookEquity(state, issuer);
  if (face > cap) return { ok: false, reason: "corporate bonds are capped at book equity", capFace: Math.max(0, cap) };
  return { ok: true, reason: "", capFace: cap };
}

export function issueBond(state: GameState, ctx: ModuleContext, seat: SeatId, units: number, n: number, issuerTicker?: Ticker): void {
  assertFullExchange(state, ctx, issuerTicker ? "Issuing corporate bonds" : "Issuing your own bonds");
  assertOwnDesk(state, ctx, seat);
  assertPositiveInt(ctx, units, "units");
  assertPositiveInt(ctx, n, "quarters");
  const issuer: EntityId = issuerTicker ?? seat;
  const chk = bondIssueCheck(state, seat, issuer, units, n);
  if (!chk.ok) ctx.fail("BOURSE_BOND_INELIGIBLE", chk.reason);
  const r = issueBonds(state, ctx, issuer, n, units);
  const c = companyOf(state, issuer);
  if (c) c.nonOperating += r.proceeds;
  const mbp = bourseOf(state).companies.MBP;
  if (mbp) mbp.feesThisQuarter += r.fee;
}

export function buyBond(state: GameState, ctx: ModuleContext, seat: SeatId, bond: string, units: number): void {
  assertMarketOpen(state, ctx);
  assertPositiveInt(ctx, units, "units");
  const b = getBond(state, bond);
  if (b.status === "matured") ctx.fail("ILLEGAL_ACTION", `${bond} has matured`);
  const avail = bondsOf(state, "ECONOMY", bond);
  if (avail < units) ctx.fail("INSUFFICIENT_HOLDINGS", `the dealer has ${avail} units of ${bond}`);
  const cash = dealerTotal(state, bond, 1, units);
  ctx.transfer(seat, "ECONOMY", cash, "bourse:bondBuy", { ref: bond });
  transferBonds(state, "ECONOMY", seat, bond, units);
  ctx.emit({ type: "bourse/bondTrade", seat, bond, units, priceCents: roundHalfEven(cash / units), cash: -cash });
}

export function sellBond(state: GameState, ctx: ModuleContext, seat: SeatId, bond: string, units: number, forced = false): void {
  if (!forced) assertMarketOpen(state, ctx);
  assertPositiveInt(ctx, units, "units");
  const b = getBond(state, bond);
  if (b.status === "matured") ctx.fail("ILLEGAL_ACTION", `${bond} has matured`);
  const have = bondsOf(state, seat, bond);
  if (have < units) ctx.fail("INSUFFICIENT_HOLDINGS", `${seat} holds ${have} units of ${bond}`);
  const cash = dealerTotal(state, bond, -1, units);
  ctx.transfer("ECONOMY", seat, cash, "bourse:bondSell", { ref: bond });
  transferBonds(state, seat, "ECONOMY", bond, units);
  ctx.emit({ type: "bourse/bondTrade", seat, bond, units: -units, priceCents: roundHalfEven(cash / units), cash });
}

// ------------------------------------------------------------------ Liquidation (insolvency support)

/** Sell every share and bond a seat holds, cover its shorts and repay its margin loans (for the receiver). */
export function liquidateSeat(state: GameState, ctx: ModuleContext, seat: SeatId): void {
  // Edition 3: a Chair's loan is paid from its locked shares first (the company's pledge).
  if (e3(state)) callChairLoansOf(state, ctx, seat);
  for (const p of Object.values(state.positions))
    if (p.module === "bourse" && p.kind === "short" && p.status === "open" && p.debtor === seat)
      cover(state, ctx, seat, String(p.terms.ticker), shortQty(p), "buyIn");
  const book = state.shares.holdings[seat];
  for (const t of Object.keys(book ?? {})) {
    const q = sharesOf(state, seat, t);
    if (q > 0 && companyOf(state, t)) sell(state, ctx, seat, t, q, "forced");
  }
  for (const id of Object.keys(state.bonds.holdings[seat] ?? {})) {
    const u = bondsOf(state, seat, id);
    const b = state.bonds.issues[id];
    if (u > 0 && b && b.status !== "matured" && b.issuer !== seat) sellBond(state, ctx, seat, id, u, true);
  }
  for (const p of Object.values(state.positions))
    if (p.module === "bourse" && p.kind === "margin" && p.status === "open" && p.debtor === seat && p.principal > 0) {
      settleCarry(state, ctx, p);
      ctx.post({ from: seat, to: "MBP", cents: p.principal }, "bourse:marginRepay", { allowNegative: true, ref: p.id });
      p.principal = 0;
      p.status = "closed";
    }
}

