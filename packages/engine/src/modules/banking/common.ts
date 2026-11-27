/**
 * Shared helpers: state access, loan terms, interest accrual, notices.
 */
import { interestCents, roundHalfEven, type Cents } from "../../math/money";
import { activeSeats } from "../../core/turn";
import type { ModuleContext } from "../../core/module";
import { isEngineError } from "../../core/errors";
import type { Action, EntityId, GameState, Position, SeatId } from "../../core/types";
import { NOTICE_RETENTION_QUARTERS, OLD_MONEY_START_RATING, START_RATING } from "./constants";
import type { BankingNotice, BankingState, CreditFile, HmSeat, LoanKind, LoanTerms } from "./state";

export function bk(state: Readonly<GameState>): BankingState {
  return state.modules.banking as BankingState;
}

export function T(p: Readonly<Position>): LoanTerms {
  return p.terms as unknown as LoanTerms;
}

export function isBankingLoan(p: Readonly<Position>): boolean {
  return p.module === "banking" && p.status === "open";
}

/** Open banking positions, in id-creation order (deterministic). */
export function bankingPositions(
  state: Readonly<GameState>,
  filter: { debtor?: EntityId; creditor?: EntityId; loan?: LoanKind | readonly LoanKind[] } = {},
): Position[] {
  const kinds = filter.loan === undefined ? null : Array.isArray(filter.loan) ? filter.loan : [filter.loan];
  const out: Position[] = [];
  for (const id of Object.keys(state.positions)) {
    const p = state.positions[id]!;
    if (!isBankingLoan(p)) continue;
    if (filter.debtor !== undefined && p.debtor !== filter.debtor) continue;
    if (filter.creditor !== undefined && p.creditor !== filter.creditor) continue;
    if (kinds && !kinds.includes(T(p).loan)) continue;
    out.push(p as Position);
  }
  return out.sort((a, b) => idOrder(a.id) - idOrder(b.id) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function idOrder(id: string): number {
  const n = Number(id.replace(/^\D+/, ""));
  return Number.isFinite(n) ? n : 0;
}

export function newTerms(loan: LoanKind, partial: Partial<LoanTerms> = {}): LoanTerms {
  return {
    loan,
    rateBp: 0,
    baseBp: 0,
    spreadBp: 0,
    floating: false,
    paymentCents: 0,
    periods: 0,
    periodsPaid: 0,
    stub: false,
    arrearsPrincipal: 0,
    arrearsInterest: 0,
    fees: 0,
    accrued: 0,
    tauNum: 0,
    tauDen: 1,
    missedConsecutive: 0,
    missedTotal: 0,
    pledged: [],
    calledDueQuarter: null,
    covenantCalled: false,
    originQuarter: 0,
    originalPrincipal: 0,
    foreclosure: null,
    ticker: null,
    qty: 0,
    callTurn: null,
    dueQuarter: null,
    rollovers: 0,
    autoRollover: true,
    rung: 0,
    rungTurn: 0,
    discovered: true,
    reported: false,
    ...partial,
  };
}

// ---------------------------------------------------------------- Time & accrual

export interface Tau {
  num: number;
  den: number;
}

/** τ as an exact fraction (same formula as core quarterFraction; 0 during the quarter-end pipeline). */
export function tauNow(state: Readonly<GameState>): Tau {
  // During the quarter-end pipeline every accrual period has just restarted (step 1, debtService).
  if (state.turn.phase === "quarterEnd") return { num: 0, den: 1 };
  const perQuarter = state.clock.roundsPerQuarter * Math.max(1, activeSeats(state as GameState).length);
  return { num: Math.min(state.clock.turnsThisQuarter, perQuarter - 1), den: perQuarter };
}

export const QUARTER_END: Tau = { num: 1, den: 1 };

function fraction(from: { tauNum: number; tauDen: number }, to: Tau): number {
  const f = to.num / to.den - from.tauNum / from.tauDen;
  return f > 0 ? f : 0;
}

/** Interest accrued on the position's principal since its accrual start, up to `to` (not mutated). */
export function pendingAccrual(p: Readonly<Position>, to: Tau): Cents {
  const t = T(p);
  if (p.principal <= 0 || t.rateBp <= 0) return t.accrued;
  return t.accrued + interestCents(p.principal, t.rateBp, fraction(t, to));
}

/** Book interest up to `to` into terms.accrued and restart the accrual period there. */
export function accrueTo(p: Position, to: Tau): void {
  const t = T(p);
  t.accrued = pendingAccrual(p, to);
  t.tauNum = to.num;
  t.tauDen = to.den;
}

export function resetAccrualPeriod(p: Position): void {
  const t = T(p);
  t.accrued = 0;
  t.tauNum = 0;
  t.tauDen = 1;
}

/** Everything owed on a banking position right now: principal + arrears + fees + accrued interest. */
export function owedNow(state: Readonly<GameState>, p: Readonly<Position>): Cents {
  const t = T(p);
  return p.principal + t.arrearsPrincipal + t.arrearsInterest + t.fees + pendingAccrual(p, tauNow(state));
}

/** True when the position counts on the borrower's visible books (Harbourmaster debt is hidden until audited). */
export function isVisibleDebt(p: Readonly<Position>): boolean {
  return T(p).loan !== "harbourmaster" || T(p).discovered;
}

// ---------------------------------------------------------------- Seat records

export function isSeat(id: EntityId): id is SeatId {
  return /^s[0-7]$/.test(id);
}

export function newCreditFile(state: Readonly<GameState>, entity: EntityId): CreditFile {
  const seat = isSeat(entity) ? state.seats.find((s) => s.id === entity) : undefined;
  return {
    rating: seat?.background === "oldMoney" ? OLD_MONEY_START_RATING : START_RATING,
    scoreMilli: 0,
    outlook: "stable",
    lastQuarterEndRating: null,
    assetsAtScore: 0,
    judgmentsSeen: 0,
    judgmentsRecorded: 0,
    missedMarks: [],
    fraudMarks: [],
    interestDueHistory: [],
    incomeHistory: [],
    incomeUnknown: true,
    interestDueThisQuarter: 0,
    bankingIncomeThisQuarter: 0,
  };
}

export function creditFile(state: GameState, entity: EntityId): CreditFile {
  const b = bk(state);
  let f = b.credit[entity];
  if (!f) {
    f = newCreditFile(state, entity);
    b.credit[entity] = f;
  }
  return f;
}

export function newHmSeat(): HmSeat {
  return {
    turns: 0,
    brokenFingersTurns: 0,
    brokenFingersSetTurn: 0,
    inHidingTurns: 0,
    inHidingSetTurn: 0,
    pngUntilQuarter: null,
    auditedUntilQuarter: null,
    bodyguardsQuarter: null,
    bodyguardBlockUsedQuarter: null,
    policeQuarter: null,
    favours: 0,
    nextLoanExtraQBp: 0,
    smugglingOfferTurn: null,
  };
}

export function hmSeat(state: GameState, seat: SeatId): HmSeat {
  const b = bk(state);
  let h = b.hm.seats[seat];
  if (!h) {
    h = newHmSeat();
    b.hm.seats[seat] = h;
  }
  return h;
}

export function readHmSeat(state: Readonly<GameState>, seat: SeatId): HmSeat {
  return bk(state).hm.seats[seat] ?? newHmSeat();
}

// ---------------------------------------------------------------- Notices

export function notice(
  ctx: ModuleContext,
  n: { seat: SeatId | null; kind: BankingNotice["kind"]; delta: number; reason: string; ticker?: string | null; square?: number | null },
): void {
  const state = ctx.state;
  const b = bk(state);
  b.noticeSeq += 1;
  b.notices.push({
    seq: b.noticeSeq,
    quarter: state.clock.quarter,
    seat: n.seat,
    kind: n.kind,
    delta: n.delta,
    reason: n.reason,
    ticker: n.ticker ?? null,
    square: n.square ?? null,
  });
  const cutoff = state.clock.quarter - NOTICE_RETENTION_QUARTERS;
  while (b.notices.length > 0 && b.notices[0]!.quarter < cutoff) b.notices.shift();
  ctx.emit({ type: "banking/notice", seat: n.seat, kind: n.kind, delta: n.delta, reason: n.reason });
}

/** `bp` basis points of an amount, rounded half-even to the cent. */
export function bpOf(cents: number, bp: number): Cents {
  return roundHalfEven((cents * bp) / 10000);
}

/** Try an internal action on another module; returns false (and changes nothing) if no module handles it. */
export function tryDispatch(ctx: ModuleContext, action: unknown): boolean {
  try {
    ctx.dispatch(action as Action);
    return true;
  } catch (e) {
    if (isEngineError(e) && e.code === "UNKNOWN_ACTION") return false;
    throw e;
  }
}

/**
 * Ask the owning module to apply an effect banking cannot apply itself; if no module
 * handles the action, publish a notice instead (consumers keep a cursor on `seq`).
 */
export function outbound(
  ctx: ModuleContext,
  action: Record<string, unknown> & { type: string },
  fallback: { seat: SeatId | null; kind: BankingNotice["kind"]; delta: number; reason: string; ticker?: string | null; square?: number | null } | null,
): void {
  if (tryDispatch(ctx, action)) return;
  if (fallback) notice(ctx, fallback);
}

export function reputationHit(ctx: ModuleContext, seat: SeatId, delta: number, reason: string): void {
  outbound(ctx, { type: "politics/adjustReputation", seat, delta, reason }, { seat, kind: "reputation", delta, reason });
}

export function scandalHit(ctx: ModuleContext, seat: SeatId, delta: number, reason: string): void {
  outbound(ctx, { type: "politics/adjustScandal", seat, delta, reason }, { seat, kind: "scandal", delta, reason });
}

/** Mirror a banking condition onto the events module's condition tags (for other modules' readers). */
export function addCondition(ctx: ModuleContext, seat: SeatId, condition: string, duration: number | null): void {
  const a: Record<string, unknown> & { type: string } = { type: "events/addCondition", seat, condition, source: "banking" };
  if (duration !== null) a.duration = duration;
  tryDispatch(ctx, a);
}

export function removeCondition(ctx: ModuleContext, seat: SeatId, condition: string, reason: string): void {
  if (!hasEventsCondition(ctx.state, seat, condition)) return;
  tryDispatch(ctx, { type: "events/removeCondition", seat, condition, reason });
}

function hasEventsCondition(state: Readonly<GameState>, seat: SeatId, condition: string): boolean {
  const ev = (state.modules as unknown as Record<string, { conditions?: Record<string, unknown> } | undefined>).events;
  const list = ev?.conditions?.[seat];
  return Array.isArray(list) && list.includes(condition);
}

export function markDefault(state: GameState, entity: EntityId): void {
  bk(state).lastDefaultQuarter[entity] = state.clock.quarter;
}
