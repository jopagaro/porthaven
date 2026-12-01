/**
 * Insolvency (GAME_DESIGN §15; ECONOMY_MATH §12): sealed-bid second-price auctions,
 * foreclosure, the shortfall → grace → receivership procedure, the distribution
 * waterfall, white-knight rescues, bankruptcy and the comeback rule.
 */
import { proRata, type Cents } from "../../math/money";
import { wardOfSquare } from "../../core/board";
import { isEngineError } from "../../core/errors";
import type { ModuleContext } from "../../core/module";
import { mayoralty } from "../../core/edition";
import {
  addLotBuildSpend,
  redeemBonds,
  setLotLevel,
  setLotMortgaged,
  setLotOwner,
  setLotUnderConstruction,
  transferBonds,
  transferShares,
} from "../../core/tables";
import type { Action, EntityId, GameState, JsonValue, Position, SeatId } from "../../core/types";
import { T, accrueTo, addCondition, bankingPositions, bk, bpOf, creditFile, isSeat, markDefault, notice, owedNow, removeCondition, reputationHit, tauNow, tryDispatch } from "./common";
import {
  CLERKS_RESTART_CASH,
  CLERKS_RESTART_RATING,
  CLERKS_RESTART_REPUTATION,
  LIQUIDATION_RESERVE_BP,
  POST_RECEIVERSHIP_RATING,
  RESCUE_REPUTATION,
} from "./constants";
import { rerate } from "./credit";
import { dropTableSeat } from "./table";
import { sellHmDebt } from "./harbourmaster";
import { MBP, closeLoan, collateralLots, marginSell, payLoan } from "./loans";
import { reputationOf } from "./readers";
import type { Auction, AuctionItem, RescueOffer } from "./state";
import { assessedValue, shareLiquidationValue } from "./valuation";

// ---------------------------------------------------------------- Asset helpers

/** A deed goes back to the city: unowned, unmortgaged, undeveloped. */
export function returnLotToCity(state: GameState, sq: number): void {
  const lot = state.lots[sq]!;
  setLotOwner(state, sq, null);
  if (lot.mortgaged) setLotMortgaged(state, sq, false);
  if (lot.underConstruction) setLotUnderConstruction(state, sq, false);
  if (lot.level !== 0) setLotLevel(state, sq, 0);
  if (lot.buildSpend > 0) addLotBuildSpend(state, sq, -lot.buildSpend);
}

/**
 * Split `amount` across `claims` pro rata (ECONOMY_MATH §12.1) by the largest-remainder
 * method (math/money proRata): never more than a claim is owed, never a negative share,
 * and the shares sum exactly to min(amount, Σclaims).
 */
export function allocateProRata(amount: Cents, claims: readonly Cents[]): Cents[] {
  return proRata(amount, claims);
}

/** Move a deed to a seat through the property module (charter bookkeeping), or directly if it cannot. */
export function moveDeed(ctx: ModuleContext, sq: number, to: SeatId): void {
  const state = ctx.state;
  if (state.lots[sq]!.owner === to) return;
  try {
    if (tryDispatch(ctx, { type: "property/transferDeed", square: sq, to })) return;
  } catch (e) {
    if (!isEngineError(e)) throw e;
  }
  setLotOwner(state, sq, to);
}

// ---------------------------------------------------------------- Sealed-bid auctions

function eligibleBidders(state: GameState, exclude: SeatId): SeatId[] {
  const b = bk(state);
  return state.seats.filter((s) => s.status === "active" && s.id !== exclude && !b.receiverships[s.id]).map((s) => s.id);
}

/** Open an auction (a pending decision for every other solvent seat). Settles at once if nobody can bid. */
export function openAuction(ctx: ModuleContext, purpose: Auction["purpose"], seat: SeatId, position: string | null, items: AuctionItem[]): string | null {
  const state = ctx.state;
  const bidders = eligibleBidders(state, seat);
  const auction: Auction = { id: "", purpose, seat, position, items, bids: {}, sealed: [], bidders };
  if (bidders.length === 0 || items.length === 0) {
    settleAuction(ctx, auction);
    return null;
  }
  const id = ctx.addPending({
    kind: purpose,
    seats: bidders,
    data: { seat, position, items: items as unknown as JsonValue },
  });
  auction.id = id;
  bk(state).auctions[id] = auction;
  ctx.emit({ type: "banking/auctionOpened", auction: id, purpose, seat, items: items.length });
  return id;
}

export function auctionComplete(state: Readonly<GameState>, a: Auction): boolean {
  return a.bidders.every((s) => a.sealed.includes(s) || state.seats.find((x) => x.id === s)?.status !== "active");
}

export function submitBids(ctx: ModuleContext, seat: SeatId, a: Auction, bids: Record<string, Cents>): void {
  a.bids[seat] = { ...bids };
  a.sealed.push(seat);
  ctx.emit({ type: "banking/bidSealed", auction: a.id, seat });
  if (auctionComplete(ctx.state, a)) settleAuction(ctx, a);
  else if (ctx.myPending().some((p) => p.id === a.id)) {
    // The decision lists only the bidders still to seal (who the table is waiting on).
    const waiting = a.bidders.filter((s) => !a.sealed.includes(s) && ctx.state.seats.find((x) => x.id === s)?.status === "active");
    ctx.updatePending(a.id, { seats: waiting });
  }
}

/** Seal an empty bid for `seat` in every open auction that still waits on it (receivership, bankruptcy). */
export function releaseBidder(ctx: ModuleContext, seat: SeatId): void {
  const b = bk(ctx.state);
  for (const id of Object.keys(b.auctions)) {
    const a = b.auctions[id];
    if (!a || a.seat === seat || !a.bidders.includes(seat) || a.sealed.includes(seat)) continue;
    submitBids(ctx, seat, a, {});
  }
}

export function cancelAuction(ctx: ModuleContext, id: string): void {
  const b = bk(ctx.state);
  if (!b.auctions[id]) return;
  delete b.auctions[id];
  if (ctx.state.pending.some((p) => p.id === id)) ctx.resolvePending(id);
}

interface Award {
  buyer: EntityId;
  price: Cents;
}

/**
 * Second-price: the highest valid bid (≥ reserve) wins and pays max(second bid, reserve).
 * A winner who cannot pay is skipped. hmDebt sales are first-price. Ties go to seat order.
 */
function award(state: GameState, a: Auction, item: AuctionItem, committed: Map<string, Cents>): Award | null {
  const valid = a.bidders
    .map((s, order) => ({ s, order, cents: a.bids[s]?.[item.id] ?? 0 }))
    .filter((x) => x.cents > 0 && x.cents >= item.reserve && state.seats.find((z) => z.id === x.s)?.status === "active")
    .sort((x, y) => y.cents - x.cents || x.order - y.order);
  while (valid.length > 0) {
    const w = valid[0]!;
    const price = a.purpose === "hmDebtSale" ? w.cents : Math.max(item.reserve, valid[1]?.cents ?? item.reserve);
    const free = (state.ledger.cash[w.s] ?? 0) - (committed.get(w.s) ?? 0);
    if (free >= price) {
      committed.set(w.s, (committed.get(w.s) ?? 0) + price);
      return { buyer: w.s, price };
    }
    valid.shift();
  }
  return null;
}

/** Move a sold item from the estate to the buyer and the price from the buyer to the estate. */
function deliver(ctx: ModuleContext, seat: SeatId, item: AuctionItem, buyer: EntityId, price: Cents, ref: string): void {
  const state = ctx.state;
  if (item.kind === "lot") {
    if (isSeat(buyer)) {
      moveDeed(ctx, item.square, buyer);
      if (state.lots[item.square]!.mortgaged) setLotMortgaged(state, item.square, false);
    } else returnLotToCity(state, item.square);
  } else if (item.kind === "shares") {
    transferShares(state, seat, buyer, item.ticker, item.qty);
  } else if (item.kind === "bonds") {
    transferBonds(state, seat, buyer, item.bond, item.units);
  }
  ctx.transfer(buyer, seat, price, "banking:liquidationSale", { ref });
  ctx.emit({ type: "banking/lotSold", auction: ref, item: item.id, buyer, price });
}

/** Buyer of last resort at the reserve: the city for deeds, the public (jobber) for securities. */
function fallbackBuyer(item: AuctionItem): EntityId {
  return item.kind === "lot" ? "EXCHEQUER" : "ECONOMY";
}

function stillOwned(state: GameState, seat: SeatId, item: AuctionItem): boolean {
  if (item.kind === "lot") return state.lots[item.square]?.owner === seat;
  if (item.kind === "shares") return (state.shares.holdings[seat]?.[item.ticker] ?? 0) >= item.qty;
  if (item.kind === "bonds") return (state.bonds.holdings[seat]?.[item.bond] ?? 0) >= item.units;
  return true;
}

export function settleAuction(ctx: ModuleContext, a: Auction): void {
  const b = bk(ctx.state);
  if (a.id) {
    delete b.auctions[a.id];
    if (ctx.state.pending.some((p) => p.id === a.id)) ctx.resolvePending(a.id);
  }
  if (a.purpose === "foreclosure") settleForeclosure(ctx, a);
  else if (a.purpose === "hmDebtSale") settleHmDebtSale(ctx, a);
  else settleReceivership(ctx, a);
}

// ---------------------------------------------------------------- Foreclosure (§12.2)

/** Two consecutive missed secured instalments: the collateral goes to auction, reserve 40% of assessed. */
export function startForeclosure(ctx: ModuleContext, p: Position): void {
  const state = ctx.state;
  const squares = collateralLots(state, p);
  if (squares.length === 0) return;
  const items: AuctionItem[] = squares.map((sq) => ({ id: `lot:${sq}`, kind: "lot", square: sq, reserve: bpOf(assessedValue(state, sq), LIQUIDATION_RESERVE_BP) }));
  T(p).foreclosure = "opening";
  const id = openAuction(ctx, "foreclosure", p.debtor as SeatId, p.id, items);
  if (id !== null) {
    T(p).foreclosure = id;
    ctx.emit({ type: "banking/foreclosure", position: p.id, seat: p.debtor, squares, auction: id });
  }
}

function settleForeclosure(ctx: ModuleContext, a: Auction): void {
  const state = ctx.state;
  const p = a.position ? state.positions[a.position] : undefined;
  const seat = a.seat;
  const committed = new Map<string, Cents>();
  let proceeds = 0;
  for (const item of a.items) {
    if (!stillOwned(state, seat, item)) continue;
    const w = award(state, a, item, committed) ?? { buyer: fallbackBuyer(item), price: item.reserve };
    deliver(ctx, seat, item, w.buyer, w.price, a.id || "foreclosure");
    proceeds += w.price;
    if (item.kind === "lot") {
      const ward = wardOfSquare(item.square);
      bk(state).foreclosures.push({ square: item.square, ward: ward ? ward.id : null, quarter: state.clock.quarter });
      notice(ctx, { seat, kind: "lvi", delta: -1, reason: "foreclosure", square: item.square });
    }
  }
  if (p && p.status === "open") {
    const t = T(p);
    t.foreclosure = null;
    const pay = Math.min(proceeds, owedNow(state, p));
    if (pay > 0) payLoan(ctx, p, pay, seat, { forced: true });
    if (p.status === "open") {
      // the deficiency becomes an unsecured claim (interest-only at the contract rate)
      p.kind = "deficiency";
      t.loan = "deficiency";
      p.collateral = null;
      p.seniority = "unsecured";
      t.pledged = [];
      t.paymentCents = 0;
      // an unsecured claim, due in full at the next quarter-end (not a perpetual interest-only loan)
      t.calledDueQuarter = state.clock.quarter;
      t.missedConsecutive = 0;
    }
  }
  rerate(ctx, seat, "foreclosure");
}

function settleHmDebtSale(ctx: ModuleContext, a: Auction): void {
  const state = ctx.state;
  const p = a.position ? state.positions[a.position] : undefined;
  if (!p || p.status !== "open") return;
  const item = a.items[0]!;
  const w = award(state, a, item, new Map());
  sellHmDebt(ctx, p, w ? (w.buyer as SeatId) : null, w ? w.price : 0);
}

// ---------------------------------------------------------------- Shortfall → grace → receivership (§15.1)

export function inShortfall(state: Readonly<GameState>, seat: SeatId): boolean {
  return !!bk(state).shortfalls[seat];
}

/** Close-of-business "shortfall" step. */
export function shortfallStep(ctx: ModuleContext): void {
  const state = ctx.state;
  const b = bk(state);
  const active = state.turn.active;
  for (const s of state.seats) {
    if (s.status !== "active" || b.receiverships[s.id]) continue;
    const cash = state.ledger.cash[s.id] ?? 0;
    const sf = b.shortfalls[s.id];
    if (cash >= 0) {
      if (sf) {
        delete b.shortfalls[s.id];
        ctx.emit({ type: "banking/shortfallCured", seat: s.id });
      }
      continue;
    }
    if (!sf) {
      b.shortfalls[s.id] = { sinceTurn: state.turn.turnNumber, cents: -cash };
      ctx.emit({ type: "banking/shortfall", seat: s.id, cents: -cash });
    } else {
      sf.cents = -cash;
      if (s.id === active && sf.sinceTurn < state.turn.turnNumber) enterReceivership(ctx, s.id);
    }
  }
}

interface Claim {
  id: string;
  rank: 1 | 2 | 3 | 4 | 5;
  amount: Cents;
  creditor: EntityId;
  position: Position | null;
  bond: { id: string; holder: EntityId } | null;
  /** Receivership item ids whose proceeds secure this claim, with the share of each item that is pledged. */
  collateral: Array<{ item: string; numerator: number; denominator: number }>;
}

function receivershipItems(state: GameState, seat: SeatId): AuctionItem[] {
  const items: AuctionItem[] = [];
  const book = state.shares.holdings[seat] ?? {};
  const shareItems: AuctionItem[] = [];
  for (const t of Object.keys(book).sort()) {
    const q = book[t]!;
    if (q > 0) shareItems.push({ id: `shares:${t}`, kind: "shares", ticker: t, qty: q, reserve: shareLiquidationValue(state, t, q) });
  }
  shareItems.sort((x, y) => y.reserve - x.reserve || (x.id < y.id ? -1 : 1));
  items.push(...shareItems);
  const bbook = state.bonds.holdings[seat] ?? {};
  const bondItems: AuctionItem[] = [];
  for (const id of Object.keys(bbook).sort()) {
    const issue = state.bonds.issues[id];
    if (!issue || issue.issuer === seat) continue;
    const u = bbook[id]!;
    if (u > 0) bondItems.push({ id: `bonds:${id}`, kind: "bonds", bond: id, units: u, reserve: issue.faceCents * u });
  }
  bondItems.sort((x, y) => y.reserve - x.reserve || (x.id < y.id ? -1 : 1));
  items.push(...bondItems);
  const lots = state.lots.filter((l) => l.owner === seat);
  const developed = lots.filter((l) => l.level > 0);
  const bare = lots.filter((l) => l.level === 0);
  for (const group of [developed, bare]) {
    const g = group
      .map((l) => ({ sq: l.square, value: assessedValue(state, l.square) }))
      .sort((x, y) => y.value - x.value || x.sq - y.sq)
      .map((x): AuctionItem => ({ id: `lot:${x.sq}`, kind: "lot", square: x.sq, reserve: bpOf(x.value, LIQUIDATION_RESERVE_BP) }));
    items.push(...g);
  }
  return items;
}

const RANK_OF: Record<Position["seniority"], 1 | 2 | 3 | 4 | 5> = { secured: 1, tax: 2, judgment: 3, unsecured: 4, subordinated: 5 };

export function assembleClaims(state: GameState, seat: SeatId): Claim[] {
  const claims: Claim[] = [];
  for (const id of Object.keys(state.positions).sort()) {
    const p = state.positions[id]!;
    if (p.status !== "open" || p.debtor !== seat) continue;
    if (p.module === "banking") {
      const t = T(p);
      const amount = owedNow(state, p);
      if (amount <= 0) continue;
      const collateral: Claim["collateral"] = [];
      for (const sq of collateralLots(state, p)) collateral.push({ item: `lot:${sq}`, numerator: 1, denominator: 1 });
      if (t.loan === "marginLoan" && t.ticker) {
        const held = state.shares.holdings[seat]?.[t.ticker] ?? 0;
        if (held > 0) collateral.push({ item: `shares:${t.ticker}`, numerator: Math.min(t.qty, held), denominator: held });
      }
      // Edition 3 (MULTIPLAYER_ECONOMY rule 13): the Harbourmaster is paid first after the secured lenders.
      const rank = t.loan === "harbourmaster" ? (mayoralty(state.config) ? 2 : 5) : collateral.length > 0 ? 1 : RANK_OF[p.seniority];
      claims.push({ id: p.id, rank, amount, creditor: p.creditor, position: p, bond: null, collateral });
    } else if (p.principal > 0) {
      const collateral: Claim["collateral"] = [];
      if (p.collateral?.kind === "lot" && state.lots[p.collateral.square]?.owner === seat) collateral.push({ item: `lot:${p.collateral.square}`, numerator: 1, denominator: 1 });
      const rank = p.seniority === "secured" && collateral.length === 0 ? 4 : RANK_OF[p.seniority];
      claims.push({ id: p.id, rank, amount: p.principal, creditor: p.creditor, position: p, bond: null, collateral });
    }
  }
  for (const id of Object.keys(state.bonds.issues).sort()) {
    const issue = state.bonds.issues[id]!;
    if (issue.issuer !== seat || issue.unitsOutstanding <= 0 || issue.status !== "active") continue;
    for (const holder of Object.keys(state.bonds.holdings).sort()) {
      const u = state.bonds.holdings[holder]?.[id] ?? 0;
      if (u <= 0 || holder === seat) continue;
      claims.push({ id: `bond:${id}:${holder}`, rank: 4, amount: u * issue.faceCents, creditor: holder, position: null, bond: { id, holder }, collateral: [] });
    }
  }
  return claims;
}

export function enterReceivership(ctx: ModuleContext, seat: SeatId): void {
  const state = ctx.state;
  const b = bk(state);
  delete b.shortfalls[seat];
  // running foreclosures on this seat fold into the receivership
  for (const id of Object.keys(b.auctions)) {
    const a = b.auctions[id]!;
    if (a.seat === seat && a.purpose === "foreclosure") {
      if (a.position && state.positions[a.position]) T(state.positions[a.position]!).foreclosure = null;
      cancelAuction(ctx, id);
    }
  }
  b.receiverships[seat] = { sinceTurn: state.turn.turnNumber, auction: null };
  // A seat in receivership can no longer bid: seal an empty bid for it in every other open
  // auction still waiting on it, so none of them waits forever (rivals-balance report, 2026-11-27).
  releaseBidder(ctx, seat);
  if (mayoralty(state.config)) {
    dropTableSeat(ctx, seat);
    // §4 hole 4: gifts the seat made below 75% of value in this and the last quarter come back to the estate.
    tryDispatch(ctx, { type: "contracts/unwindGifts", seat });
  }
  markDefault(state, seat);
  addCondition(ctx, seat, "inReceivership", null);
  // Margin collateral first, so MBP is paid from its own collateral (secured, §12.1 rank 1)
  // before the Bourse sells everything else into its market.
  for (const p of bankingPositions(state, { debtor: seat, loan: "marginLoan" })) if (T(p).qty > 0) marginSell(ctx, p, T(p).qty, "banking:receiverSale");
  // the most liquid assets first: the Bourse sells the seat's securities into its own market
  tryDispatch(ctx, { type: "bourse/liquidate", seat });
  const f = creditFile(state, seat);
  if (f.rating !== "D") {
    ctx.emit({ type: "banking/ratingChanged", entity: seat, from: f.rating, to: "D", scoreMilli: f.scoreMilli, reason: "receivership" });
    f.rating = "D";
  }
  const claims = assembleClaims(state, seat);
  ctx.emit({ type: "banking/receivership", seat, claims: claims.reduce((x, c) => x + c.amount, 0) });
  const id = openAuction(ctx, "receivership", seat, null, receivershipItems(state, seat));
  if (id !== null && b.receiverships[seat]) b.receiverships[seat]!.auction = id;
}

function payClaim(ctx: ModuleContext, seat: SeatId, c: Claim, cents: Cents, paidSoFar: Map<string, Cents>): void {
  if (cents <= 0) return;
  paidSoFar.set(c.id, (paidSoFar.get(c.id) ?? 0) + cents);
  if (c.position && c.position.module === "banking") payLoan(ctx, c.position, cents, seat, { forced: true });
  else ctx.transfer(seat, c.creditor, cents, "banking:receiverDistribution", { ref: c.id, allowNegative: true });
}

/** Tell the owning module what its position received from the receiver. */
function notifyOwners(ctx: ModuleContext, claims: readonly Claim[], paid: Map<string, Cents>): void {
  for (const c of claims) {
    const p = c.position;
    if (!p || p.module === "banking" || p.status !== "open") continue;
    const cents = paid.get(c.id) ?? 0;
    if (p.module === "property") {
      if (cents > 0) tryDispatch(ctx, { type: "property/applyPositionPayment", position: p.id, cents });
    } else if (p.module === "bourse") {
      if (p.kind === "bondClaim") tryDispatch(ctx, { type: "bourse/settleClaim", position: p.id });
      // Edition 3: a Chair's loan takes what the receiver paid it and closes (the rest is written off).
      else if (p.kind === "chairLoan" && mayoralty(ctx.state.config)) tryDispatch(ctx, { type: "bourse/settleClaim", position: p.id, paidCents: cents, claimCents: c.amount });
    } else {
      tryDispatch(ctx, { type: `${p.module}/settleClaim`, position: p.id, paidCents: cents, claimCents: c.amount });
    }
  }
}

function settleReceivership(ctx: ModuleContext, a: Auction): void {
  const state = ctx.state;
  const seat = a.seat;
  const b = bk(state);
  if (!b.receiverships[seat]) return;
  b.receiverships[seat]!.auction = null;
  if (mayoralty(state.config)) recallEscrowedFees(ctx, seat);
  const claims = assembleClaims(state, seat);
  const totalClaims = claims.reduce((x, c) => x + c.amount, 0);

  // Sell, most liquid first, until the estate covers every claim.
  const proceedsByItem = new Map<string, Cents>();
  const committed = new Map<string, Cents>();
  for (const item of a.items) {
    if ((state.ledger.cash[seat] ?? 0) >= totalClaims) break;
    if (!stillOwned(state, seat, item)) continue;
    const w = award(state, a, item, committed) ?? { buyer: fallbackBuyer(item), price: item.reserve };
    deliver(ctx, seat, item, w.buyer, w.price, a.id || "receivership");
    proceedsByItem.set(item.id, w.price);
  }

  // 1. Secured claims from their own collateral; deficiencies join the unsecured class.
  const paidSoFar = new Map<string, Cents>();
  const unpaid = new Map<string, Cents>();
  for (const c of claims) unpaid.set(c.id, c.amount);
  for (const c of claims.filter((x) => x.rank === 1)) {
    let fromCollateral = 0;
    for (const k of c.collateral) {
      const pr = proceedsByItem.get(k.item);
      if (pr !== undefined) fromCollateral += Math.floor((pr * k.numerator) / k.denominator);
    }
    const pay = Math.min(c.amount, fromCollateral);
    payClaim(ctx, seat, c, pay, paidSoFar);
    unpaid.set(c.id, c.amount - pay);
    ctx.emit({ type: "banking/distribution", seat, claim: c.id, rank: 1, claimCents: c.amount, paid: pay });
  }
  // 2–5. Negative cash (unpaid taxes, fines, rent) absorbs the estate first; then each class pro rata.
  // Edition 3 (rule 13): the Harbourmaster is a class of his own, after the secured lenders and before tax.
  const e3 = mayoralty(state.config);
  const isHm = (c: Claim) => c.position !== null && c.position.module === "banking" && T(c.position).loan === "harbourmaster";
  const classes: Array<{ rank: 2 | 3 | 4 | 5; hm: boolean | null }> = e3
    ? [{ rank: 2, hm: true }, { rank: 2, hm: false }, { rank: 3, hm: null }, { rank: 4, hm: null }, { rank: 5, hm: null }]
    : [{ rank: 2, hm: null }, { rank: 3, hm: null }, { rank: 4, hm: null }, { rank: 5, hm: null }];
  for (const { rank, hm } of classes) {
    const cls = claims.filter((c) => (rank === 4 ? c.rank === 4 || (c.rank === 1 && unpaid.get(c.id)! > 0) : c.rank === rank && (hm === null || isHm(c) === hm)));
    const amounts = cls.map((c) => unpaid.get(c.id)!);
    const available = Math.max(0, state.ledger.cash[seat] ?? 0);
    const pays = allocateProRata(available, amounts);
    cls.forEach((c, i) => {
      const pay = pays[i]!;
      payClaim(ctx, seat, c, pay, paidSoFar);
      unpaid.set(c.id, unpaid.get(c.id)! - pay);
      ctx.emit({ type: "banking/distribution", seat, claim: c.id, rank, claimCents: amounts[i]!, paid: pay });
    });
  }
  notifyOwners(ctx, claims, paidSoFar);
  // Bonds of the estate are cancelled (holders have received their distribution).
  for (const c of claims) if (c.bond) redeemBonds(state, c.bond.id, c.bond.holder, state.bonds.holdings[c.bond.holder]?.[c.bond.id] ?? 0);

  const remaining = [...unpaid.values()].reduce((x, y) => x + y, 0);
  const solvent = remaining === 0 && (state.ledger.cash[seat] ?? 0) >= 0;
  if (solvent) {
    delete b.receiverships[seat];
    removeCondition(ctx, seat, "inReceivership", "receivership ended");
    const f = creditFile(state, seat);
    f.rating = POST_RECEIVERSHIP_RATING;
    f.lastQuarterEndRating = null;
    ctx.emit({ type: "banking/ratingChanged", entity: seat, from: "D", to: POST_RECEIVERSHIP_RATING, scoreMilli: f.scoreMilli, reason: "receivership ended" });
    ctx.emit({ type: "banking/receivershipEnded", seat, solvent: true });
    return;
  }
  // What the estate fell short by: the claims left unpaid and any cash still below zero.
  bankrupt(ctx, seat, remaining + Math.max(0, -(state.ledger.cash[seat] ?? 0)));
}

/**
 * Edition 3: landing fees the seat could not pay are held in ESCROW against its negative cash
 * (property's "unpaidRent" positions). The receiver takes them back into the estate, and each
 * landlord's claim then ranks with the unsecured creditors.
 */
function recallEscrowedFees(ctx: ModuleContext, seat: SeatId): void {
  const state = ctx.state;
  for (const id of Object.keys(state.positions).sort()) {
    const p = state.positions[id]!;
    if (p.status !== "open" || p.module !== "property" || p.debtor !== seat) continue;
    const t = p.terms as Record<string, unknown>;
    const held = typeof t["escrowCents"] === "number" ? (t["escrowCents"] as number) : 0;
    if (held <= 0) continue;
    ctx.transfer("ESCROW", seat, held, "banking:receiverRecall", { ref: p.id });
    t["escrowCents"] = 0;
  }
}

/** Write off what is left, then remove the seat (or Clerk's Restart under the comeback rule). */
export function bankrupt(ctx: ModuleContext, seat: SeatId, shortfall?: Cents): void {
  const state = ctx.state;
  const b = bk(state);
  let writtenOff = 0;
  for (const p of bankingPositions(state, { debtor: seat })) {
    const owed = owedNow(state, p);
    writtenOff += owed;
    if (p.creditor === MBP) {
      b.principalDefaultedThisQuarter += p.principal + T(p).arrearsPrincipal;
      b.principalDefaultedTotal += p.principal + T(p).arrearsPrincipal;
    }
    closeLoan(ctx, p, "written off", "defaulted");
  }
  // Loans owed TO the bankrupt seat are estate assets, not gifts to their debtors: the city takes them over.
  for (const p of bankingPositions(state, { creditor: seat })) {
    accrueTo(p, tauNow(state));
    p.creditor = "EXCHEQUER";
  }
  // anything the receiver did not sell
  for (const lot of state.lots) if (lot.owner === seat) returnLotToCity(state, lot.square);
  const book = state.shares.holdings[seat] ?? {};
  for (const t of Object.keys(book).sort()) if ((book[t] ?? 0) > 0) transferShares(state, seat, "ECONOMY", t, book[t]!);
  const bbook = state.bonds.holdings[seat] ?? {};
  for (const id of Object.keys(bbook).sort()) if ((bbook[id] ?? 0) > 0) transferBonds(state, seat, "ECONOMY", id, bbook[id]!);
  const cash = state.ledger.cash[seat] ?? 0;
  if (cash < 0) {
    ctx.transfer("EXCHEQUER", seat, -cash, "banking:writeOff");
    writtenOff += -cash;
  }
  delete b.receiverships[seat];
  delete b.shortfalls[seat];
  removeCondition(ctx, seat, "inReceivership", "bankruptcy");
  b.rescueOffers = b.rescueOffers.filter((o) => o.target !== seat && o.rescuer !== seat);
  for (const id of Object.keys(b.auctions)) if (b.auctions[id]!.seat === seat) cancelAuction(ctx, id);

  if (state.config.rules.comeback && !b.restarted.includes(seat)) {
    b.restarted.push(seat);
    ctx.transfer("EXCHEQUER", seat, CLERKS_RESTART_CASH, "banking:clerksRestart");
    const f = creditFile(state, seat);
    f.rating = CLERKS_RESTART_RATING;
    f.lastQuarterEndRating = null;
    reputationHit(ctx, seat, CLERKS_RESTART_REPUTATION - reputationOf(state, seat), "Clerk's Restart");
    ctx.emit({ type: "banking/clerksRestart", seat });
    ctx.emit({ type: "banking/receivershipEnded", seat, solvent: false });
    return;
  }
  ctx.emit({ type: "banking/bankrupt", seat, writtenOff });
  ctx.emit({ type: "banking/receivershipEnded", seat, solvent: false });
  ctx.declareBankrupt(seat, shortfall);
}

// ---------------------------------------------------------------- White-knight rescue (§15.2)

export function rescueTargets(state: Readonly<GameState>): SeatId[] {
  const b = bk(state);
  return state.seats.filter((s) => s.status === "active" && (b.shortfalls[s.id] || b.receiverships[s.id])).map((s) => s.id);
}

/** Cash position of the target after the offer (must be ≥ 0 for the rescue to be accepted). */
export function rescueResultCash(state: Readonly<GameState>, o: RescueOffer): Cents {
  return (state.ledger.cash[o.target] ?? 0) + o.cents;
}

export function acceptRescue(ctx: ModuleContext, o: RescueOffer): void {
  const state = ctx.state;
  const b = bk(state);
  ctx.transfer(o.rescuer, o.target, o.cents, "banking:rescue", { ref: o.id });
  // Assumed loans first: a term loan keeps only the pledges on deeds the rescuer receives.
  for (const id of o.assumeLoans) {
    const p = state.positions[id];
    if (p && p.status === "open") {
      accrueTo(p, tauNow(state));
      p.debtor = o.rescuer;
      if (T(p).loan === "termLoan") {
        T(p).pledged = T(p).pledged.filter((sq) => o.squares.includes(sq));
        p.collateral = T(p).pledged.length ? { kind: "lot", square: T(p).pledged[0]! } : null;
        p.seniority = T(p).pledged.length ? "secured" : "unsecured";
      }
    }
  }
  for (const sq of o.squares) {
    moveDeed(ctx, sq, o.rescuer);
    // mortgages travel with the deed; pledges for loans the target keeps are released
    for (const p of bankingPositions(state, { debtor: o.target, loan: "mortgage" })) {
      if (p.collateral?.kind === "lot" && p.collateral.square === sq) {
        accrueTo(p, tauNow(state));
        p.debtor = o.rescuer;
      }
    }
    // Property owns deed mortgages when it is registered: those travel with the deed too
    // (interest accrued so far included), or the rescued seat would keep a debt secured on a
    // deed it no longer owns while the rescuer holds the deed unencumbered (audit).
    for (const id of Object.keys(state.positions)) {
      const p = state.positions[id]!;
      if (p.module === "property" && p.kind === "mortgage" && p.status === "open" && p.debtor === o.target && p.collateral?.kind === "lot" && p.collateral.square === sq) {
        // A zero payment makes property crystallise the interest accrued at the target's rate.
        tryDispatch(ctx, { type: "property/applyPositionPayment", position: p.id, cents: 0 });
        p.debtor = o.rescuer;
      }
    }
    for (const p of bankingPositions(state, { debtor: o.target, loan: "termLoan" })) {
      if (T(p).pledged.includes(sq)) {
        T(p).pledged = T(p).pledged.filter((x) => x !== sq);
        if (T(p).pledged.length === 0) {
          p.collateral = null;
          p.seniority = "unsecured";
        } else p.collateral = { kind: "lot", square: T(p).pledged[0]! };
      }
    }
  }
  for (const s of o.shares) transferShares(state, o.target, o.rescuer, s.ticker, s.qty);
  b.rescueOffers = b.rescueOffers.filter((x) => x.target !== o.target);
  const rs = b.receiverships[o.target];
  if (rs) {
    if (rs.auction) cancelAuction(ctx, rs.auction);
    delete b.receiverships[o.target];
    removeCondition(ctx, o.target, "inReceivership", "rescued");
    const f = creditFile(state, o.target);
    f.rating = POST_RECEIVERSHIP_RATING;
    f.lastQuarterEndRating = null;
    ctx.emit({ type: "banking/receivershipEnded", seat: o.target, solvent: true });
  }
  delete b.shortfalls[o.target];
  reputationHit(ctx, o.rescuer, RESCUE_REPUTATION, "white-knight rescue");
  ctx.emit({ type: "banking/rescued", offer: o.id, rescuer: o.rescuer, target: o.target });
}

export type { Claim };
