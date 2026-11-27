/**
 * Auctions (GAME_DESIGN §3.4, §15; ECONOMY_MATH §12.2).
 *
 * - English auction after a declined purchase:
 *   opening bid 50% of list, ƒ10 minimum increment, no reserve, every solvent seat may
 *   bid (including the one who declined). AI seats bid automatically up to their §3.4
 *   limit, ƒ10 at a time, taking turns in seat order. Human seats get a pending
 *   decision (bid or pass); passing is final. It closes when no one but the leader is left.
 * - Sealed-bid second-price liquidation auction: reserve 40% of assessed value; every
 *   solvent seat except the seller bids once (0 = no bid); bids are revealed together;
 *   the highest bid at or above the reserve wins and pays max(second-highest valid
 *   bid, reserve). Ties go to the earlier seat in turn order.
 */
import type { Cents } from "../../math/money";
import { seatIndex } from "../../core/config";
import type { ModuleContext } from "../../core/module";
import { setLotMortgaged } from "../../core/tables";
import type { EntityId, GameState, Posting, SeatId } from "../../core/types";
import {
  aiBidLimit,
  liquidationReserve,
  mortgageOn,
  ownable,
  positionClaim,
  pstate,
  seatMay,
} from "./calc";
import { AUCTION_INCREMENT, AUCTION_OPENING_BP } from "./constants";
import { clearDevelopment, contractBlocks, moveDeed, payable, recordForeclosure, toDeficiency } from "./ops";
import type { AuctionSubject, EnglishAuction, LiquidationClaim, SealedAuction } from "./state";

export const MAX_AI_STEPS = 100_000;

function seatKind(state: GameState, seat: SeatId): "human" | "ai" {
  return state.seats[seatIndex(seat)]!.kind;
}

/**
 * Solvent seats allowed to bid on `sq` (events: not in Gaol, Injured, In Hiding
 * or receivership; contracts: no registered no_bid clause or injunction on it).
 */
function eligibleBidders(state: GameState, sq: number): SeatId[] {
  return state.seats
    .filter((s) => s.status === "active" && seatMay(state, s.id, "canBidAtAuction") && !contractBlocks(state, s.id, "bid", sq))
    .map((s) => s.id);
}

function removeAuction(state: GameState, id: string): void {
  const p = pstate(state);
  const i = p.auctions.findIndex((a) => a.id === id);
  if (i >= 0) p.auctions.splice(i, 1);
}

export function getAuction(state: GameState, id: string) {
  return pstate(state).auctions.find((a) => a.id === id) ?? null;
}

export function englishNextMin(a: EnglishAuction): Cents {
  return a.highBid === null ? a.openingBid : a.highBid + a.increment;
}

// ------------------------------------------------------------------ English

export function openEnglish(state: GameState, ctx: ModuleContext, subject: AuctionSubject, initiator: SeatId | null): EnglishAuction {
  const list = ownable(subject.square)!.price;
  const bidders = eligibleBidders(state, subject.square);
  const aiLimits: Record<string, Cents> = {};
  for (const s of bidders) if (seatKind(state, s) === "ai") aiLimits[s] = aiBidLimit(state, s, subject);
  const a: EnglishAuction = {
    id: ctx.nextId("AU"),
    kind: "english",
    subject,
    listPrice: list,
    openingBid: Math.floor((list * AUCTION_OPENING_BP) / 10000),
    increment: AUCTION_INCREMENT,
    highBid: null,
    leader: null,
    bidders,
    aiLimits,
    initiator,
    pendingId: null,
    escrow: null,
  };
  pstate(state).auctions.push(a);
  ctx.emit({ type: "property/auctionOpened", auction: a.id, kind: "english", subject, minimum: a.openingBid, bidders: [...bidders] });
  advanceEnglish(state, ctx, a);
  return a;
}

function dropBidder(ctx: ModuleContext, a: EnglishAuction, seat: SeatId, why: "passed" | "limit" | "cash"): void {
  const i = a.bidders.indexOf(seat);
  if (i < 0) return;
  a.bidders.splice(i, 1);
  ctx.emit({ type: "property/bidderOut", auction: a.id, seat, why });
}

/** Seats in rotation starting after `after` (or from seat 0). */
function rotation(seats: SeatId[], after: SeatId | null): SeatId[] {
  if (after === null) return [...seats].sort((x, y) => seatIndex(x) - seatIndex(y));
  const k = seatIndex(after);
  return [...seats].sort((x, y) => ((seatIndex(x) - k + 8) % 8 || 8) - ((seatIndex(y) - k + 8) % 8 || 8));
}

/** Return the escrowed high bid (if any) to its bidder. */
function releaseEnglishEscrow(ctx: ModuleContext, a: EnglishAuction): void {
  const e = a.escrow ?? null;
  if (e && e.cents > 0) ctx.transfer("ESCROW", e.seat, e.cents, "property:auctionEscrowRelease", { ref: a.id });
  a.escrow = null;
}

/** Lock the standing high bid in ESCROW while the auction waits on other seats. */
function holdEnglishEscrow(state: GameState, ctx: ModuleContext, a: EnglishAuction): void {
  if (a.leader === null || a.highBid === null || a.highBid <= 0) return;
  const amt = Math.min(a.highBid, payable(state, a.leader));
  if (amt <= 0) return;
  ctx.transfer(a.leader, "ESCROW", amt, "property:auctionEscrow", { ref: a.id });
  a.escrow = { seat: a.leader, cents: amt };
}

/** Let AI seats respond, drop seats that can no longer bid, then close or wait for humans. */
export function advanceEnglish(state: GameState, ctx: ModuleContext, a: EnglishAuction): void {
  // The standing bid comes out of escrow while the bidding moves (so every seat's cash is its own again).
  releaseEnglishEscrow(ctx, a);
  for (let step = 0; step < MAX_AI_STEPS; step++) {
    const need = englishNextMin(a);
    for (const s of [...a.bidders]) {
      if (s === a.leader) continue;
      if (state.seats[seatIndex(s)]!.status !== "active") dropBidder(ctx, a, s, "cash");
      else if (seatKind(state, s) === "ai") {
        if ((a.aiLimits[s] ?? 0) < need || payable(state, s) < need) dropBidder(ctx, a, s, "limit");
      } else if (payable(state, s) < need) dropBidder(ctx, a, s, "cash");
    }
    const ai = rotation(a.bidders, a.leader ?? a.initiator).find((s) => s !== a.leader && seatKind(state, s) === "ai");
    if (!ai) break;
    a.highBid = need;
    a.leader = ai;
    ctx.emit({ type: "property/bidPlaced", auction: a.id, seat: ai, cents: need, ai: true });
  }
  const waiting = a.bidders.filter((s) => s !== a.leader && seatKind(state, s) === "human");
  if (waiting.length === 0) return closeEnglish(state, ctx, a);
  holdEnglishEscrow(state, ctx, a);
  if (a.pendingId === null) {
    a.pendingId = ctx.addPending({
      kind: "englishAuction",
      seats: waiting,
      data: { auction: a.id, subject: subjectJson(a.subject) },
    });
  } else {
    if (ctx.myPending().some((p) => p.id === a.pendingId)) ctx.updatePending(a.pendingId, { seats: waiting });
  }
}

function subjectJson(s: AuctionSubject): { kind: string; square: number } {
  return { kind: s.kind, square: s.square };
}

export function englishBid(state: GameState, ctx: ModuleContext, a: EnglishAuction, seat: SeatId, cents: Cents): void {
  if (!a.bidders.includes(seat)) ctx.fail("PROPERTY_NOT_BIDDING", `${seat} is not in auction ${a.id}`);
  if (a.leader === seat) ctx.fail("ILLEGAL_ACTION", `${seat} already holds the high bid`);
  if (!Number.isSafeInteger(cents) || cents % 100 !== 0) ctx.fail("INVALID_ARGUMENT", "bids are whole florins");
  const need = englishNextMin(a);
  if (cents < need) ctx.fail("PROPERTY_BID_TOO_LOW", `the minimum bid is ${need}¢`, { minimum: need });
  if (payable(state, seat) < cents) ctx.fail("INSUFFICIENT_FUNDS", `${seat} cannot cover a bid of ${cents}¢`);
  a.highBid = cents;
  a.leader = seat;
  ctx.emit({ type: "property/bidPlaced", auction: a.id, seat, cents, ai: false });
  advanceEnglish(state, ctx, a);
}

export function englishPass(state: GameState, ctx: ModuleContext, a: EnglishAuction, seat: SeatId): void {
  if (!a.bidders.includes(seat)) ctx.fail("PROPERTY_NOT_BIDDING", `${seat} is not in auction ${a.id}`);
  if (a.leader === seat) ctx.fail("ILLEGAL_ACTION", "the high bidder cannot pass");
  dropBidder(ctx, a, seat, "passed");
  advanceEnglish(state, ctx, a);
}

function closeEnglish(state: GameState, ctx: ModuleContext, a: EnglishAuction): void {
  releaseEnglishEscrow(ctx, a);
  if (a.pendingId !== null && ctx.myPending().some((p) => p.id === a.pendingId)) ctx.resolvePending(a.pendingId);
  a.pendingId = null;
  removeAuction(state, a.id);
  const winner = a.leader;
  const price = a.highBid ?? 0;
  if (winner === null || state.seats[seatIndex(winner)]!.status !== "active" || payable(state, winner) < price) {
    ctx.emit({ type: "property/auctionUnsold", auction: a.id, subject: a.subject, bids: null });
    return;
  }
  ctx.transfer(winner, "EXCHEQUER", price, "property:auction", { ref: a.id });
  moveDeed(state, ctx, a.subject.square, winner, price);
  ctx.emit({ type: "property/auctionWon", auction: a.id, seat: winner, price, subject: a.subject, bids: null });
}

// ------------------------------------------------------------------ Sealed second-price

export interface LiquidationParams {
  square: number;
  reason: SealedAuction["reason"];
  claims: LiquidationClaim[];
  proceedsTo: EntityId | null;
  ifUnsold: SealedAuction["ifUnsold"];
  /** Overrides the 40%-of-assessed liquidation reserve (the government land sale). */
  reserve?: Cents;
}

export function openSealed(state: GameState, ctx: ModuleContext, p: LiquidationParams): SealedAuction {
  const lot = state.lots[p.square]!;
  if (lot.owner === null) ctx.fail("PROPERTY_UNOWNED", `square ${p.square} has no owner to liquidate`);
  const seller = lot.owner;
  if (p.reason === "foreclosure") recordForeclosure(state, p.square);
  const reserve = p.reserve ?? liquidationReserve(state, p.square);
  const bidders = eligibleBidders(state, p.square).filter((s) => s !== seller);
  const bids: Record<string, Cents> = {};
  const awaiting: SeatId[] = [];
  const subject = { kind: "lot" as const, square: p.square };
  for (const s of bidders) {
    if (seatKind(state, s) === "ai") {
      const limit = aiBidLimit(state, s, subject);
      bids[s] = limit >= reserve && limit > 0 ? limit : 0;
    } else if (payable(state, s) >= Math.max(reserve, 100)) awaiting.push(s);
    else bids[s] = 0;
  }
  const a: SealedAuction = {
    id: ctx.nextId("AU"),
    kind: "sealed",
    subject,
    reason: p.reason,
    seller,
    reserve,
    bids,
    awaiting,
    claims: p.claims.map((c) => ({ to: c.to, cents: c.cents, ref: c.ref })),
    proceedsTo: p.proceedsTo ?? seller,
    ifUnsold: p.ifUnsold,
    pendingId: null,
  };
  pstate(state).auctions.push(a);
  ctx.emit({ type: "property/auctionOpened", auction: a.id, kind: "sealed", subject, minimum: reserve, bidders });
  if (awaiting.length === 0) revealSealed(state, ctx, a);
  else a.pendingId = ctx.addPending({ kind: "sealedAuction", seats: [...awaiting], data: { auction: a.id, square: p.square, reserve } });
  return a;
}

/**
 * A seat that went bankrupt while a sealed auction waited on its bid is dropped from the
 * auction; if nobody else is left to bid, the bids are revealed. Called at every hook.
 */
export function pruneBankruptBidders(state: GameState, ctx: ModuleContext): void {
  const active = new Set(state.seats.filter((s) => s.status === "active").map((s) => s.id));
  for (const a of [...pstate(state).auctions]) {
    if (a.kind !== "sealed" || a.awaiting.every((s) => active.has(s))) continue;
    a.awaiting = a.awaiting.filter((s) => active.has(s));
    if (a.awaiting.length === 0) revealSealed(state, ctx, a);
    else if (a.pendingId !== null && ctx.myPending().some((p) => p.id === a.pendingId)) ctx.updatePending(a.pendingId, { seats: [...a.awaiting] });
  }
}

/** Smallest legal non-zero sealed bid (whole florins, at least the reserve). */
export function sealedMinimum(a: SealedAuction): Cents {
  return Math.max(100, Math.ceil(a.reserve / 100) * 100);
}

export function sealedBid(state: GameState, ctx: ModuleContext, a: SealedAuction, seat: SeatId, cents: Cents): void {
  if (!a.awaiting.includes(seat)) ctx.fail("PROPERTY_NOT_BIDDING", `${seat} has no bid outstanding in auction ${a.id}`);
  if (!Number.isSafeInteger(cents) || cents < 0 || cents % 100 !== 0) ctx.fail("INVALID_ARGUMENT", "bids are whole florins (0 = no bid)");
  if (cents > 0 && cents < a.reserve) ctx.fail("PROPERTY_BID_TOO_LOW", `the reserve is ${a.reserve}¢`, { minimum: sealedMinimum(a) });
  if (cents > payable(state, seat)) ctx.fail("INSUFFICIENT_FUNDS", `${seat} cannot cover a bid of ${cents}¢`);
  a.bids[seat] = cents;
  a.awaiting = a.awaiting.filter((s) => s !== seat);
  ctx.emit({ type: "property/sealedBidSubmitted", auction: a.id, seat });
  if (a.awaiting.length === 0) revealSealed(state, ctx, a);
  else {
    if (a.pendingId !== null && ctx.myPending().some((p) => p.id === a.pendingId)) ctx.updatePending(a.pendingId, { seats: [...a.awaiting] });
  }
}

/**
 * Winner and price of a sealed second-price auction. A bid counts only if its bidder is still
 * solvent and can still fund the whole bid at the reveal: a bid that was spent away after it
 * was submitted can neither win nor set the price (no unfunded shill bids). Bids are not
 * escrowed, because a journal posting would reveal the sealed amount.
 */
export function sealedOutcome(state: GameState, a: SealedAuction): { winner: SeatId; price: Cents } | null {
  const valid = Object.keys(a.bids)
    .map((s) => ({ seat: s as SeatId, cents: a.bids[s]! }))
    .filter((b) => b.cents > 0 && b.cents >= a.reserve && state.seats[seatIndex(b.seat)]!.status === "active" && payable(state, b.seat) >= b.cents)
    .sort((x, y) => y.cents - x.cents || seatIndex(x.seat) - seatIndex(y.seat));
  const top = valid[0];
  if (!top) return null;
  return { winner: top.seat, price: Math.max(valid[1]?.cents ?? 0, a.reserve) };
}

function revealSealed(state: GameState, ctx: ModuleContext, a: SealedAuction): void {
  if (a.pendingId !== null && ctx.myPending().some((p) => p.id === a.pendingId)) ctx.resolvePending(a.pendingId);
  a.pendingId = null;
  removeAuction(state, a.id);
  const sq = a.subject.square;
  const bids = { ...a.bids };
  const out = sealedOutcome(state, a);
  const mort = mortgageOn(state, sq);

  if (!out) {
    ctx.emit({ type: "property/auctionUnsold", auction: a.id, subject: a.subject, bids });
    let deficiency = 0;
    if (a.ifUnsold === "creditor" && mort) {
      // The secured lender takes the deed with a credit bid of min(claim, reserve).
      const claim = positionClaim(state, mort);
      const credit = Math.min(claim, a.reserve);
      deficiency = claim - credit;
      toDeficiency(state, mort, deficiency);
      setLotMortgaged(state, sq, false);
      moveDeed(state, ctx, sq, mort.creditor, credit);
    } else if (a.ifUnsold === "city") {
      if (mort) {
        deficiency = positionClaim(state, mort);
        toDeficiency(state, mort, deficiency);
      }
      setLotMortgaged(state, sq, false);
      clearDevelopment(state, sq);
      moveDeed(state, ctx, sq, null, 0);
    }
    ctx.emit({ type: "property/liquidationSettled", auction: a.id, square: sq, reason: a.reason, buyer: null, price: 0, distribution: [], mortgageDeficiency: deficiency });
    return;
  }

  // Proceeds: the property mortgage first (secured), then the caller's claims in order, the rest to proceedsTo.
  const { winner, price } = out;
  let left = price;
  const dist: Array<{ to: EntityId; cents: Cents; ref: string | null }> = [];
  let deficiency = 0;
  if (mort) {
    const claim = positionClaim(state, mort);
    const pay = Math.min(left, claim);
    left -= pay;
    dist.push({ to: mort.creditor, cents: pay, ref: mort.id });
    deficiency = claim - pay;
    toDeficiency(state, mort, deficiency);
  }
  for (const c of a.claims) {
    const pay = Math.min(left, c.cents);
    left -= pay;
    if (pay > 0) dist.push({ to: c.to, cents: pay, ref: c.ref });
  }
  if (left > 0) dist.push({ to: a.proceedsTo, cents: left, ref: null });
  const postings: Posting[] = dist.filter((d) => d.to !== winner && d.cents > 0).map((d) => ({ from: winner, to: d.to, cents: d.cents }));
  ctx.post(postings, a.reason === "landSale" ? "property:landSale" : "property:liquidation", { ref: a.id });
  setLotMortgaged(state, sq, false);
  moveDeed(state, ctx, sq, winner, price);
  ctx.emit({ type: "property/auctionWon", auction: a.id, seat: winner, price, subject: a.subject, bids });
  ctx.emit({ type: "property/liquidationSettled", auction: a.id, square: sq, reason: a.reason, buyer: winner, price, distribution: dist, mortgageDeficiency: deficiency });
}
