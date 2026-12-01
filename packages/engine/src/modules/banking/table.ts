/**
 * Edition 3: "Ask the table" (docs/MULTIPLAYER_ECONOMY.md §2 rules 11–13).
 *
 * A seat names a sum (ƒ50 steps from ƒ100), a term (4 or 8 quarters) and an optional pledge of
 * its own free deeds worth at most twice the sum. Every other solvent seat may bid an annual
 * rate on its own turn (sealed; one standing bid each, a new bid replaces it). At the start of
 * the asker's next turn the lowest bid wins (ties to the earlier bid, then seat order) and the
 * winner lends: a fixed-rate note repaid in equal quarterly instalments, secured on the pledge.
 * Two missed instalments hand the pledge to the lender. With no bid the Bank lends at its own
 * quote within its limit; otherwise the request lapses. No player charges more than 6% a quarter.
 */
import { annuityPaymentExact } from "../../finance/finance";
import { roundHalfEven, type Cents } from "../../math/money";
import { isOwnable, square } from "../../core/board";
import { mayoralty } from "../../core/edition";
import type { ModuleContext } from "../../core/module";
import type { GameState, Position, SeatId } from "../../core/types";
import { T, accrueTo, bk, isSeat, tauNow } from "./common";
import {
  TABLE_MIN_CENTS,
  TABLE_PLEDGE_MAX_X,
  TABLE_RATE_STEP_BP,
  TABLE_STEP_CENTS,
  TABLE_TERMS,
  USURY_CAP_BP,
} from "./constants";
import { inReceivership, rerate, termCapacity, termLoanQuote } from "./credit";
import { moveDeed, returnLotToCity } from "./insolvency";
import { applyPaymentOrder, closeLoan, collateralLots, openLoan, openTermLoan, owedTotal, type Owed } from "./loans";
import { baseRateBp, inGaol } from "./readers";
import { inHiding } from "./harbourmaster";
import type { TableRequest } from "./state";
import { assessedValue } from "./valuation";
import { formatFlorins } from "../../math/money";
import { deedEncumbrance as contractsDeedEncumbrance } from "../contracts/assets";

export interface TableRefusal {
  code: string;
  message: string;
}

const no = (code: string, message: string): TableRefusal => ({ code, message });

export function tableRequests(state: Readonly<GameState>): readonly TableRequest[] {
  return bk(state).tableRequests ?? [];
}

export function tableRequest(state: Readonly<GameState>, id: string): TableRequest | null {
  return tableRequests(state).find((r) => r.id === id) ?? null;
}

/** The seat's own open request, if any (one at a time). */
export function requestOf(state: Readonly<GameState>, seat: SeatId): TableRequest | null {
  return tableRequests(state).find((r) => r.seat === seat) ?? null;
}

function contractsPresent(state: Readonly<GameState>): boolean {
  const c = (state.modules as unknown as Record<string, unknown>)["contracts"] as { contracts?: unknown } | undefined;
  return !!c && typeof c === "object" && c.contracts !== undefined;
}

/** The deed already secures something (a loan's collateral or pledge list, or a contract's escrow). */
export function deedPledged(state: Readonly<GameState>, sq: number): boolean {
  for (const id of Object.keys(state.positions)) {
    const p = state.positions[id]!;
    if (p.status !== "open") continue;
    if (p.collateral?.kind === "lot" && p.collateral.square === sq) return true;
    const pl = (p.terms as Record<string, unknown>)["pledged"];
    if (Array.isArray(pl) && pl.includes(sq)) return true;
  }
  if (contractsPresent(state)) {
    const why = contractsDeedEncumbrance(state, sq);
    if (why !== null && why.startsWith("it is pledged under contract")) return true;
  }
  return false;
}

/** Σ assessed value of a pledge. */
export function pledgeValue(state: Readonly<GameState>, pledge: readonly number[]): Cents {
  let v = 0;
  for (const sq of pledge) v += assessedValue(state, sq);
  return v;
}

function pledgeRefusal(state: Readonly<GameState>, seat: SeatId, pledge: unknown, cents: Cents): TableRefusal | null {
  if (!Array.isArray(pledge) || new Set(pledge).size !== pledge.length) return no("INVALID_ARGUMENT", "the pledge must list distinct deeds");
  for (const sq of pledge) {
    if (typeof sq !== "number" || !Number.isInteger(sq) || sq < 0 || sq > 39 || !isOwnable(square(sq))) return no("INVALID_ARGUMENT", `bad square ${String(sq)}`);
    const lot = state.lots[sq]!;
    if (lot.owner !== seat) return no("BANKING_NOT_OWNER", `You do not own ${square(sq).name}`);
    if (lot.mortgaged) return no("BANKING_MORTGAGED", `${square(sq).name} is mortgaged`);
    if (lot.underConstruction) return no("BANKING_UNDER_CONSTRUCTION", `${square(sq).name} is under construction`);
    if (deedPledged(state, sq)) return no("BANKING_PLEDGED", `${square(sq).name} is already pledged`);
  }
  const v = pledgeValue(state, pledge as number[]);
  if (v > TABLE_PLEDGE_MAX_X * cents) return no("BANKING_PLEDGE_TOO_LARGE", `A pledge may be worth at most twice the sum: ${formatFlorins(v)} against ${formatFlorins(cents)}`);
  return null;
}

function deskOpen(state: Readonly<GameState>): boolean {
  return state.status === "playing" && (state.turn.phase === "desk" || state.turn.phase === "resolve");
}

function gate(state: Readonly<GameState>, seat: SeatId): TableRefusal | null {
  if (!mayoralty(state.config)) return no("BANKING_EDITION", "Asking the table is a rule of the third edition");
  if (!deskOpen(state)) return no("WRONG_PHASE", "The table is asked during the desk phase only");
  if (inReceivership(state, seat)) return no("BANKING_RECEIVERSHIP", "In receivership: you may only accept rescue offers");
  if (inHiding(state, seat)) return no("BANKING_IN_HIDING", "In Hiding: payments by telephone only");
  if (inGaol(state, seat)) return no("BANKING_IN_GAOL", "No borrowing or lending from the Debtors' Gaol");
  return null;
}

export function askRefusal(state: Readonly<GameState>, seat: SeatId, cents: unknown, quarters: unknown, pledge: unknown): TableRefusal | null {
  const g = gate(state, seat);
  if (g) return g;
  if (typeof cents !== "number" || !Number.isSafeInteger(cents) || cents < TABLE_MIN_CENTS || cents % TABLE_STEP_CENTS !== 0)
    return no("INVALID_ARGUMENT", `Name a sum in ƒ50 steps, at least ${formatFlorins(TABLE_MIN_CENTS)}`);
  if (typeof quarters !== "number" || !TABLE_TERMS.includes(quarters)) return no("INVALID_ARGUMENT", "The term is 4 or 8 quarters");
  if (requestOf(state, seat)) return no("BANKING_REQUEST_OPEN", "You already have a request before the table");
  if (bk(state).tableWithdrawn?.[seat] === state.turn.turnNumber) return no("BANKING_REQUEST_WITHDRAWN", "You withdrew a request this turn");
  return pledgeRefusal(state, seat, pledge ?? [], cents);
}

/**
 * The most a seat may bid on `r`: the Bank's quote to the asker when the Bank could lend the
 * whole sum on the same pledge, otherwise the usury cap. Never above the cap.
 */
export function bidCeilingBp(state: Readonly<GameState>, r: TableRequest): number {
  const quote = termLoanQuote(state, r.seat);
  if (!quote) return USURY_CAP_BP;
  const cap = termCapacity(state, r.seat, r.pledge);
  const bankLends = !(cap.securedOnly && r.pledge.length === 0) && cap.capacity >= r.cents;
  return bankLends ? Math.min(USURY_CAP_BP, quote.rateBp) : USURY_CAP_BP;
}

/** The least a seat may bid: the Bank Rate (a loan below it would give the interest away). */
export function bidFloorBp(state: Readonly<GameState>): number {
  return Math.ceil(Math.max(0, baseRateBp(state)) / TABLE_RATE_STEP_BP) * TABLE_RATE_STEP_BP;
}

export function bidRefusal(state: Readonly<GameState>, seat: SeatId, request: unknown, rateBp: unknown): TableRefusal | null {
  const g = gate(state, seat);
  if (g) return g;
  const r = typeof request === "string" ? tableRequest(state, request) : null;
  if (!r) return no("INVALID_ARGUMENT", "No such request before the table");
  if (r.seat === seat) return no("ILLEGAL_ACTION", "You cannot bid on your own request");
  if (typeof rateBp !== "number" || !Number.isSafeInteger(rateBp) || rateBp < 0 || rateBp % TABLE_RATE_STEP_BP !== 0)
    return no("INVALID_ARGUMENT", "Bid a rate in steps of 0.25% a year");
  const floor = bidFloorBp(state);
  if (rateBp < floor) return no("BANKING_UNDER_FLOOR", `Bids start at the Bank Rate, ${(floor / 100).toFixed(2)}% a year`);
  const ceiling = bidCeilingBp(state, r);
  if (rateBp > ceiling)
    return no("BANKING_OVER_CEILING", ceiling === USURY_CAP_BP ? "No player charges more than 6% a quarter (24.00% a year)" : `The Bank lends this at ${(ceiling / 100).toFixed(2)}% a year: bid at or below it`);
  if ((state.ledger.cash[seat] ?? 0) < r.cents) return no("INSUFFICIENT_FUNDS", `You need ${formatFlorins(r.cents)} in hand to bid`);
  return null;
}

export function withdrawRefusal(state: Readonly<GameState>, seat: SeatId, request: unknown): TableRefusal | null {
  if (!mayoralty(state.config)) return no("BANKING_EDITION", "Asking the table is a rule of the third edition");
  const r = typeof request === "string" ? tableRequest(state, request) : null;
  if (!r || r.seat !== seat) return no("INVALID_ARGUMENT", "No request of yours before the table");
  return null;
}

// ---------------------------------------------------------------- Handlers

export function askTable(ctx: ModuleContext, seat: SeatId, cents: Cents, quarters: number, pledge: readonly number[]): void {
  const b = bk(ctx.state);
  const r: TableRequest = { id: ctx.nextId("TR"), seat, cents, quarters, pledge: [...pledge], madeTurn: ctx.state.turn.turnNumber, bids: [] };
  (b.tableRequests ??= []).push(r);
  ctx.emit({ type: "banking/tableRequest", request: r.id, seat, cents, quarters, pledge: [...pledge] });
}

export function bidLoan(ctx: ModuleContext, seat: SeatId, id: string, rateBp: number): void {
  const r = tableRequest(ctx.state, id)!;
  r.bids = r.bids.filter((x) => x.seat !== seat);
  r.bids.push({ seat, rateBp, turn: ctx.state.turn.turnNumber });
  ctx.emit({ type: "banking/tableBid", request: id, seat });
}

export function withdrawRequest(ctx: ModuleContext, seat: SeatId, id: string): void {
  const b = bk(ctx.state);
  b.tableRequests = tableRequests(ctx.state).filter((r) => r.id !== id);
  (b.tableWithdrawn ??= {})[seat] = ctx.state.turn.turnNumber;
  ctx.emit({ type: "banking/tableWithdrawn", request: id, seat });
}

function seatOrder(seat: SeatId): number {
  return Number(seat.slice(1));
}

function lapse(ctx: ModuleContext, r: TableRequest, why: string): void {
  ctx.emit({ type: "banking/tableSettled", request: r.id, seat: r.seat, lender: null, rateBp: 0, position: null, why });
}

/** Open a seat-to-seat note: the lender's cash to the borrower, a fixed-rate annuity, secured on the pledge. */
export function openTableNote(ctx: ModuleContext, lender: SeatId, borrower: SeatId, cents: Cents, quarters: number, rateBp: number, pledge: readonly number[]): Position {
  const state = ctx.state;
  const tau = tauNow(state);
  const base = Math.max(0, termLoanQuote(state, borrower)?.baseBp ?? 0);
  const p = openLoan(ctx, {
    loan: "termLoan",
    creditor: lender,
    debtor: borrower,
    principal: cents,
    collateral: pledge.length > 0 ? { kind: "lot", square: pledge[0]! } : null,
    seniority: pledge.length > 0 ? "secured" : "unsecured",
    terms: {
      rateBp,
      baseBp: base,
      spreadBp: rateBp - base,
      floating: false,
      paymentCents: roundHalfEven(annuityPaymentExact(cents, rateBp, quarters)),
      periods: quarters,
      periodsPaid: 0,
      stub: tau.num > 0,
      pledged: [...pledge],
      tableNote: true,
    },
  });
  ctx.transfer(lender, borrower, cents, "banking:tableLoan", { ref: p.id });
  return p;
}

/** Settle the requests `seat` posted before this turn (run at the start of its turn). */
export function settleRequestsOf(ctx: ModuleContext, seat: SeatId): void {
  const state = ctx.state;
  const b = bk(state);
  const mine = tableRequests(state).filter((r) => r.seat === seat && r.madeTurn < state.turn.turnNumber);
  if (mine.length === 0) return;
  b.tableRequests = tableRequests(state).filter((r) => !mine.includes(r));
  for (const r of mine) {
    if (inReceivership(state, seat)) {
      lapse(ctx, r, "the asker is in receivership");
      continue;
    }
    const pr = pledgeRefusal(state, seat, r.pledge, r.cents);
    if (pr) {
      lapse(ctx, r, `the pledge no longer stands (${pr.message})`);
      continue;
    }
    const valid = r.bids
      .filter((x) => {
        const s = state.seats.find((z) => z.id === x.seat);
        return !!s && s.status === "active" && !inReceivership(state, x.seat) && x.rateBp <= USURY_CAP_BP && (state.ledger.cash[x.seat] ?? 0) >= r.cents;
      })
      .sort((x, y) => x.rateBp - y.rateBp || x.turn - y.turn || seatOrder(x.seat) - seatOrder(y.seat));
    const win = valid[0];
    if (win) {
      const p = openTableNote(ctx, win.seat, seat, r.cents, r.quarters, win.rateBp, r.pledge);
      ctx.emit({ type: "banking/tableSettled", request: r.id, seat, lender: win.seat, rateBp: win.rateBp, position: p.id, why: null });
      continue;
    }
    // No bid: the Bank lends at its own quote, within its limit.
    const quote = termLoanQuote(state, seat);
    const cap = termCapacity(state, seat, r.pledge);
    if (!quote) lapse(ctx, r, "no bid, and the Bank does not lend at a D rating");
    else if (inHiding(state, seat) || inGaol(state, seat)) lapse(ctx, r, "no bid, and the Bank does not lend to you in your condition");
    else if (cap.securedOnly && r.pledge.length === 0) lapse(ctx, r, `no bid, and the Bank lends only against pledged deeds at ${cap.rating}`);
    else if (cap.capacity < r.cents) lapse(ctx, r, `no bid, and the Bank's limit is ${formatFlorins(cap.capacity)}`);
    else {
      const p = openTermLoan(ctx, seat, r.cents, r.quarters, quote, r.pledge);
      ctx.emit({ type: "banking/tableSettled", request: r.id, seat, lender: "MBP", rateBp: quote.rateBp, position: p.id, why: null });
    }
  }
}

/** A seat that enters receivership or goes bankrupt: its request lapses and its bids are withdrawn. */
export function dropTableSeat(ctx: ModuleContext, seat: SeatId): void {
  const b = bk(ctx.state);
  if (!b.tableRequests) return;
  for (const r of b.tableRequests.filter((x) => x.seat === seat)) lapse(ctx, r, "the asker can no longer borrow");
  b.tableRequests = b.tableRequests.filter((x) => x.seat !== seat);
  for (const r of b.tableRequests) r.bids = r.bids.filter((x) => x.seat !== seat);
}

// ---------------------------------------------------------------- Rule 12: two misses hand the pledge to the lender

/**
 * The pledged deeds pass to the lender, their assessed value set against the debt (fees,
 * arrears, interest, then principal). Any remainder is an unsecured claim due at once.
 */
export function forfeitPledge(ctx: ModuleContext, p: Position): void {
  const state = ctx.state;
  const t = T(p);
  const squares = collateralLots(state, p);
  let value = 0;
  for (const sq of squares) value += assessedValue(state, sq);
  accrueTo(p, tauNow(state));
  t.pledged = [];
  p.collateral = null;
  p.seniority = "unsecured";
  for (const sq of squares) {
    if (isSeat(p.creditor)) moveDeed(ctx, sq, p.creditor);
    else returnLotToCity(state, sq);
  }
  const owed: Owed = { fees: t.fees, arrearsInterest: t.arrearsInterest, arrearsPrincipal: t.arrearsPrincipal, currentInterest: t.accrued, currentPrincipal: p.principal };
  const alloc = applyPaymentOrder(owed, Math.min(value, owedTotal(owed)));
  t.fees = alloc.remaining.fees;
  t.arrearsInterest = alloc.remaining.arrearsInterest;
  t.arrearsPrincipal = alloc.remaining.arrearsPrincipal;
  t.accrued = alloc.remaining.currentInterest;
  p.principal = alloc.remaining.currentPrincipal;
  const left = owedTotal(alloc.remaining);
  ctx.emit({ type: "banking/pledgeForfeited", position: p.id, seat: p.debtor, lender: p.creditor, squares, valueCents: value, remainingCents: left });
  if (left === 0) closeLoan(ctx, p, "foreclosed");
  else {
    p.kind = "deficiency";
    t.loan = "deficiency";
    t.paymentCents = 0;
    t.calledDueQuarter = state.clock.quarter;
    t.missedConsecutive = 0;
  }
  if (isSeat(p.debtor)) rerate(ctx, p.debtor, "pledge forfeited");
}
