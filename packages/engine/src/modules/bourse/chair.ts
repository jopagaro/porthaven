/**
 * The Chair's loan (rules edition 3, docs/MULTIPLAYER_ECONOMY.md §2 rule 9).
 *
 *   Who        the Chair: the seat holding more than half the shares (51 of 100)
 *   Amount     the Chair's loans together ≤ half the company's spare cash (cash − reserve − its own
 *              loans, counting what the Chair already owes), and ≤ the Chair's free shares × the
 *              price; in ƒ10 steps
 *   Rate       base + 1% a year, accruing through the quarter, paid to the company at each
 *              quarter-end (and on every repayment)
 *   Security   the Chair's own shares in that company, locked while the loan is open: they cannot
 *              be sold, tendered or pledged elsewhere
 *   Due        in full at the first quarter-end at which the seat is no longer Chair, and at once
 *              in receivership
 *   Default    what the seat's cash does not cover, the company takes in locked shares at the
 *              price and cancels them; anything still owed stays a claim on the seat
 *
 * A position {module: "bourse", kind: "chairLoan", creditor: ticker, debtor: seat}; collateral is
 * the locked shares. The company's fair value counts the loan as its cash (company.ts).
 */
import { roundHalfEven, type Cents } from "../../math/money";
import type { ModuleContext } from "../../core/module";
import { closePosition, openPosition, positionsOf, retireShares, sharesOf } from "../../core/tables";
import type { GameState, Position, SeatId, Ticker } from "../../core/types";
import { macroView } from "./readers";
import { companyOf, mustCompany, refCents } from "./market";
import { companySpareCash } from "./company";
import { PPM, assertOwnDesk, assertPositiveInt, assertTradable, controllerOf, marginPos, pledged, tauPpm } from "./ops";
import { bankingPledged, contractsEncumbered, inReceivership } from "./integration";
import { CHAIR_LOAN_SHARE_BP, CHAIR_LOAN_SPREAD_BP, CHAIR_LOAN_STEP, e3 } from "./edition3";

// ------------------------------------------------------------------ Readers

/** The open Chair's loan `seat` owes `ticker`, if any. */
export function chairLoanOf(state: Readonly<GameState>, seat: SeatId, ticker: Ticker): Position | null {
  return positionsOf(state as GameState, seat, "debtor", { module: "bourse", kind: "chairLoan" }).find((p) => p.creditor === ticker) ?? null;
}

/** Shares of `ticker` that `seat` has locked under Chair's loans. */
export function chairLocked(state: Readonly<GameState>, seat: SeatId, ticker: Ticker): number {
  let n = 0;
  for (const p of positionsOf(state as GameState, seat, "debtor", { module: "bourse", kind: "chairLoan" }))
    if (p.creditor === ticker && p.collateral?.kind === "shares") n += p.collateral.qty;
  return n;
}

/** Everything the company's Chairs (past and present) owe it. */
export function chairLoansOutstanding(state: Readonly<GameState>, ticker: Ticker): Cents {
  let s = 0;
  for (const p of positionsOf(state as GameState, ticker, "creditor", { module: "bourse", kind: "chairLoan" })) s += p.principal;
  return s;
}

/** Shares the seat could lock now: held, less those pledged to margin loans or tied up under contracts. */
function lockable(state: Readonly<GameState>, seat: SeatId, ticker: Ticker): number {
  const held = sharesOf(state as GameState, seat, ticker);
  return Math.max(0, held - pledged(marginPos(state, seat, ticker)) - bankingPledged(state, seat, ticker) - contractsEncumbered(state, seat, ticker));
}

export interface ChairLoanRoom {
  /** What the seat may borrow now, cents (a multiple of ƒ10; 0 when nothing). */
  room: Cents;
  /** Half the company's spare cash (the ceiling on all its Chair's loans together). */
  halfSpare: Cents;
  /** What the seat already owes the company. */
  owed: Cents;
  /** Shares that would be locked. */
  shares: number;
  /** Why nothing may be borrowed (empty when room > 0). */
  reason: string;
}

/** How much `seat` may borrow from `ticker` as its Chair. */
export function chairLoanRoom(state: Readonly<GameState>, seat: SeatId, ticker: Ticker): ChairLoanRoom {
  const none = (reason: string, halfSpare = 0, owed = 0, shares = 0): ChairLoanRoom => ({ room: 0, halfSpare, owed, shares, reason });
  if (!e3(state)) return none("the Chair's loan is a rule of the Mayoralty edition");
  const c = companyOf(state, ticker);
  if (!c || c.municipalised) return none(`${ticker} is not listed`);
  if (controllerOf(state, ticker) !== seat) return none(`only the Chair of ${ticker} (more than half its shares) may borrow from it`);
  const owed = chairLoanOf(state, seat, ticker)?.principal ?? 0;
  const halfSpare = Math.floor((companySpareCash(state, ticker) * CHAIR_LOAN_SHARE_BP) / 10000);
  const shares = lockable(state, seat, ticker);
  const byCash = halfSpare - chairLoansOutstanding(state, ticker);
  const byShares = Math.floor(shares * refCents(c)) - owed;
  const room = Math.floor(Math.max(0, Math.min(byCash, byShares)) / CHAIR_LOAN_STEP) * CHAIR_LOAN_STEP;
  if (room <= 0) return none(byCash < CHAIR_LOAN_STEP ? `${ticker} has no spare cash to lend` : "your free shares do not cover more", halfSpare, owed, shares);
  return { room, halfSpare, owed, shares, reason: "" };
}

/** Interest the loan has accrued since its last charge, at base + 1% a year, cents. */
export function chairCarryDue(state: Readonly<GameState>, p: Position, toPpm: number = tauPpm(state)): Cents {
  const from = typeof p.terms.accrualPpm === "number" ? p.terms.accrualPpm : 0;
  const span = toPpm - from;
  if (span <= 0 || p.status !== "open" || p.principal <= 0) return 0;
  return roundHalfEven((((p.principal * (macroView(state).baseBp + CHAIR_LOAN_SPREAD_BP)) / 40000) * span) / PPM);
}

function settleChairCarry(state: GameState, ctx: ModuleContext, p: Position, toPpm: number = tauPpm(state)): void {
  const due = chairCarryDue(state, p, toPpm);
  if (due > 0) ctx.transfer(p.debtor, p.creditor, due, "bourse:chairLoanInterest", { allowNegative: true, ref: p.id });
  p.terms.accrualPpm = toPpm >= PPM ? 0 : toPpm;
}

// ------------------------------------------------------------------ Actions

export function chairLoan(state: GameState, ctx: ModuleContext, seat: SeatId, ticker: Ticker, cents: Cents): void {
  if (!e3(state)) ctx.fail("ILLEGAL_ACTION", "the Chair's loan is a rule of the Mayoralty edition");
  assertOwnDesk(state, ctx, seat);
  assertTradable(state, ctx, ticker);
  assertPositiveInt(ctx, cents, "cents");
  if (cents % CHAIR_LOAN_STEP !== 0) ctx.fail("INVALID_ARGUMENT", "the Chair borrows in steps of ƒ10");
  const r = chairLoanRoom(state, seat, ticker);
  if (r.room <= 0) ctx.fail("BOURSE_CHAIR_LOAN", r.reason);
  if (cents > r.room) ctx.fail("BOURSE_CHAIR_LOAN", `the Chair may borrow at most ƒ${(r.room / 100).toFixed(2)} from ${ticker} now`);
  let p = chairLoanOf(state, seat, ticker);
  if (p) settleChairCarry(state, ctx, p);
  else {
    const id = openPosition(state, {
      kind: "chairLoan",
      module: "bourse",
      creditor: ticker,
      debtor: seat,
      principal: 0,
      collateral: { kind: "shares", ticker, qty: 0 },
      seniority: "secured",
      terms: { ticker, spreadBp: CHAIR_LOAN_SPREAD_BP, accrualPpm: tauPpm(state) },
    });
    p = state.positions[id]!;
  }
  p.principal += cents;
  if (p.collateral?.kind === "shares") p.collateral.qty = r.shares;
  const c = mustCompany(state, ticker);
  c.nonOperating -= cents;
  ctx.transfer(ticker, seat, cents, "bourse:chairLoan", { ref: p.id });
  ctx.emit({ type: "bourse/chairLoan", seat, ticker, position: p.id, cents, owed: p.principal, locked: r.shares });
}

export function repayChairLoan(state: GameState, ctx: ModuleContext, seat: SeatId, ticker: Ticker, cents: Cents): void {
  assertPositiveInt(ctx, cents, "cents");
  const p = chairLoanOf(state, seat, ticker);
  if (!p) return ctx.fail("BOURSE_NO_POSITION", `${seat} owes ${ticker} nothing`);
  settleChairCarry(state, ctx, p);
  const amt = Math.min(cents, p.principal, Math.max(0, state.ledger.cash[seat] ?? 0));
  if (amt <= 0) ctx.fail("INSUFFICIENT_FUNDS", `${seat} has no cash left to repay ${ticker}`);
  ctx.transfer(seat, ticker, amt, "bourse:chairLoanRepay", { ref: p.id });
  mustCompany(state, ticker).nonOperating += amt;
  p.principal -= amt;
  if (p.principal === 0) closeChairLoan(state, p);
  ctx.emit({ type: "bourse/chairLoanRepaid", seat, ticker, cents: amt, owed: p.principal });
}

function closeChairLoan(state: GameState, p: Position): void {
  if (p.collateral?.kind === "shares") p.collateral.qty = 0;
  closePosition(state, p.id);
}

/**
 * Call the loan: the seat's cash pays first (unless `sharesOnly`, in receivership, where the
 * company is paid from its pledge alone); the rest is taken in locked shares at the price and
 * cancelled. What the shares do not cover stays owed, unsecured, as a claim on the seat.
 */
export function callChairLoan(state: GameState, ctx: ModuleContext, p: Position, sharesOnly: boolean): void {
  const seat = p.debtor as SeatId;
  const ticker = p.creditor;
  settleChairCarry(state, ctx, p, sharesOnly ? tauPpm(state) : PPM);
  let cash = 0;
  if (!sharesOnly) {
    cash = Math.min(p.principal, Math.max(0, state.ledger.cash[seat] ?? 0));
    if (cash > 0) {
      ctx.transfer(seat, ticker, cash, "bourse:chairLoanRepay", { ref: p.id });
      p.principal -= cash;
    }
  }
  let cancelled = 0;
  let value = 0;
  const c = companyOf(state, ticker);
  const locked = Math.min(p.collateral?.kind === "shares" ? p.collateral.qty : 0, sharesOf(state, seat, ticker));
  if (p.principal > 0 && locked > 0 && c) {
    const px = Math.max(1, refCents(c));
    cancelled = Math.min(locked, Math.ceil(p.principal / px - 1e-9));
    value = Math.min(p.principal, roundHalfEven(cancelled * px));
    retireShares(state, ticker, seat, cancelled);
    p.principal -= value;
  }
  if (c) c.nonOperating += cash;
  if (p.principal <= 0) {
    p.principal = 0;
    closeChairLoan(state, p);
  } else {
    // The pledge is spent: what is left is owed unsecured.
    if (p.collateral?.kind === "shares") p.collateral.qty = 0;
    p.collateral = null;
    p.seniority = "unsecured";
  }
  ctx.emit({ type: "bourse/chairLoanCalled", seat, ticker, cashPaid: cash, sharesCancelled: cancelled, sharesValue: value, owed: p.principal });
}

/**
 * Quarter-end (debt service): every Chair's loan pays its interest to the company; a loan whose
 * debtor is no longer Chair falls due in full.
 */
export function chairLoanService(state: GameState, ctx: ModuleContext): void {
  if (!e3(state)) return;
  for (const id of Object.keys(state.positions).sort()) {
    const p = state.positions[id]!;
    if (p.module !== "bourse" || p.kind !== "chairLoan" || p.status !== "open") continue;
    const seat = p.debtor as SeatId;
    const st = state.seats.find((s) => s.id === seat);
    if (!st || st.status !== "active") {
      // A bankrupt debtor owes nothing more: the loan is written off, never charged again.
      writeOffChairLoan(state, ctx, p, 0);
      continue;
    }
    if (inReceivership(state, seat)) {
      callChairLoan(state, ctx, p, true);
      continue;
    }
    if (p.collateral === null) {
      // Called earlier and not covered by the pledge: the seat's cash pays what it can each quarter-end.
      callChairLoan(state, ctx, p, false);
      continue;
    }
    if (controllerOf(state, p.creditor) !== seat) callChairLoan(state, ctx, p, false);
    else settleChairCarry(state, ctx, p, PPM);
  }
}

/** Close the loan after `paid` reached the company outside the loan's own flows; the rest is written off. */
function writeOffChairLoan(state: GameState, ctx: ModuleContext, p: Position, paid: Cents): void {
  const got = Math.min(Math.max(0, paid), p.principal);
  const c = companyOf(state, p.creditor);
  if (c) c.nonOperating += got;
  const writtenOff = p.principal - got;
  p.principal = 0;
  closeChairLoan(state, p);
  ctx.emit({ type: "bourse/chairLoanSettled", seat: p.debtor as SeatId, ticker: p.creditor, paid: got, writtenOff });
}

/**
 * The receiver paid `paid` on a Chair's loan in its distribution (banking's notifyOwners). The
 * receivership settles every claim: the seat comes out solvent (paid in full) or bankrupt (the rest
 * is written off), so the loan closes either way.
 */
export function settleChairClaim(state: GameState, ctx: ModuleContext, position: string, paid: Cents): void {
  if (!e3(state)) return;
  const p = state.positions[position];
  if (!p || p.module !== "bourse" || p.kind !== "chairLoan" || p.status !== "open") return;
  writeOffChairLoan(state, ctx, p, paid);
}

/** Receivership: every Chair's loan the seat owes is paid from its pledge at once. */
export function callChairLoansOf(state: GameState, ctx: ModuleContext, seat: SeatId): void {
  for (const p of positionsOf(state, seat, "debtor", { module: "bourse", kind: "chairLoan" }))
    if (p.collateral !== null) callChairLoan(state, ctx, p, true);
}
