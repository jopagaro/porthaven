/**
 * MBP lending: term loans (fixed-rate annuities), mortgages (floating, interest-only),
 * margin loans (floating, callable), servicing, arrears, late fees and the payment
 * application order (ECONOMY_MATH §5, §8.8). MBP refinances at the Exchequer.
 */
import { amortizationSchedule, annuityPaymentExact } from "../../finance/finance";
import { assertCents, interestCents, roundHalfEven, type Cents } from "../../math/money";
import { square } from "../../core/board";
import { cashOf } from "../../core/ledger";
import { isEngineError } from "../../core/errors";
import type { ModuleContext } from "../../core/module";
import { openPosition, closePosition, setLotMortgaged, transferShares } from "../../core/tables";
import type { Collateral, EntityId, GameState, Position, PositionId, SeatId } from "../../core/types";
import {
  QUARTER_END,
  T,
  accrueTo,
  bankingPositions,
  bk,
  bpOf,
  creditFile,
  hmSeat,
  isSeat,
  isVisibleDebt,
  markDefault,
  newTerms,
  notice,
  outbound,
  owedNow,
  resetAccrualPeriod,
  tauNow,
  tryDispatch,
} from "./common";
import {
  COVENANT_CALL_QUARTERS,
  DEFAULT_INTEREST_BP,
  INITIAL_MARGIN_BP,
  JOBBER_COMMISSION,
  JOBBER_HALF_SPREAD,
  LATE_FEE_BP,
  MAINTENANCE_BP,
  MARGIN_RESTORE_BP,
  MISSED_REPUTATION_HIT,
  UNSECURED_RECEIVERSHIP_MISSES,
  E3_UNSECURED_RECEIVERSHIP_MISSES,
} from "./constants";
import { mayoralty } from "../../core/edition";
import { forfeitPledge } from "./table";

/** The Harbourmaster's ledger entity (as harbourmaster.ts's HM; not imported, to avoid a cycle). */
const HM_ENTITY = "HARBOURMASTER";
import { currentRating, effectiveRating, marginSpreadBp, mortgageSpreadBp, ratingSpreadBp, rerate } from "./credit";
import { enterReceivership, startForeclosure } from "./insolvency";
import { baseRateBp } from "./readers";
import type { LoanKind, LoanTerms } from "./state";
import { fillOrder } from "../../finance/finance";
import { marginCollateralValue } from "./valuation";
import { refPriceCents } from "./readers";

export const MBP = "MBP";

// ---------------------------------------------------------------- Payment application (§5.3)

export interface Owed {
  fees: Cents;
  arrearsInterest: Cents;
  arrearsPrincipal: Cents;
  currentInterest: Cents;
  currentPrincipal: Cents;
}

export const PAYMENT_ORDER: readonly (keyof Owed)[] = ["fees", "arrearsInterest", "arrearsPrincipal", "currentInterest", "currentPrincipal"];

export function owedTotal(o: Owed): Cents {
  return o.fees + o.arrearsInterest + o.arrearsPrincipal + o.currentInterest + o.currentPrincipal;
}

/**
 * Apply `cash` to what is owed in the standard order:
 * fees → arrears interest → arrears principal → current interest → current principal.
 */
export function applyPaymentOrder(owed: Owed, cash: Cents): { paid: Owed; remaining: Owed; total: Cents } {
  let left = Math.max(0, cash);
  const paid: Owed = { fees: 0, arrearsInterest: 0, arrearsPrincipal: 0, currentInterest: 0, currentPrincipal: 0 };
  const remaining: Owed = { ...owed };
  for (const k of PAYMENT_ORDER) {
    const x = Math.min(left, remaining[k]);
    paid[k] = x;
    remaining[k] -= x;
    left -= x;
  }
  return { paid, remaining, total: owedTotal(paid) };
}

// ---------------------------------------------------------------- MBP funding

/** MBP's refinancing line at the Exchequer (created on first use). */
function refiPosition(state: GameState): Position | null {
  return bankingPositions(state, { debtor: MBP, loan: "mbpRefi" })[0] ?? null;
}

/** Ensure MBP holds at least `cents`, drawing the difference from the Exchequer at the base rate. */
export function fundMBP(ctx: ModuleContext, cents: Cents): void {
  const state = ctx.state;
  const have = cashOf(state, MBP);
  if (have >= cents) return;
  const draw = cents - have;
  let p = refiPosition(state);
  if (!p) {
    const id = openPosition(state, {
      kind: "mbpRefi",
      module: "banking",
      creditor: "EXCHEQUER",
      debtor: MBP,
      principal: 0,
      seniority: "unsecured",
      terms: newTerms("mbpRefi", { floating: true, rateBp: baseRateBp(state), baseBp: baseRateBp(state), originQuarter: state.clock.quarter }) as never,
    });
    p = state.positions[id]!;
    const tau = tauNow(state);
    T(p).tauNum = tau.num;
    T(p).tauDen = tau.den;
  }
  accrueTo(p, tauNow(state));
  p.principal += draw;
  ctx.transfer("EXCHEQUER", MBP, draw, "banking:mbpRefinance", { ref: p.id });
}

/** Repay MBP's refinancing line with principal MBP just received. */
export function mbpRepayRefi(ctx: ModuleContext, principalReceived: Cents): void {
  if (principalReceived <= 0) return;
  const state = ctx.state;
  const p = refiPosition(state);
  if (!p || p.principal <= 0) return;
  accrueTo(p, tauNow(state));
  const x = Math.min(principalReceived, p.principal, Math.max(0, cashOf(state, MBP)));
  if (x <= 0) return;
  p.principal -= x;
  ctx.transfer(MBP, "EXCHEQUER", x, "banking:mbpRefinanceRepay", { ref: p.id });
}

function serviceRefi(ctx: ModuleContext, p: Position): void {
  const state = ctx.state;
  accrueTo(p, QUARTER_END);
  const interest = T(p).accrued;
  resetAccrualPeriod(p);
  const pay = Math.min(interest, Math.max(0, cashOf(state, MBP)));
  ctx.transfer(MBP, "EXCHEQUER", pay, "banking:mbpRefinanceInterest", { ref: p.id });
  p.principal += interest - pay; // capitalised
}

// ---------------------------------------------------------------- Opening loans

export interface NewLoan {
  loan: LoanKind;
  creditor: EntityId;
  debtor: EntityId;
  principal: Cents;
  terms: Partial<LoanTerms>;
  collateral?: Collateral | null;
  seniority?: Position["seniority"];
}

/** Open a banking position, start its accrual period now, and emit loanOpened. Cash is moved by the caller. */
export function openLoan(ctx: ModuleContext, l: NewLoan): Position {
  const state = ctx.state;
  assertCents(l.principal, "loan principal");
  const tau = tauNow(state);
  const terms = newTerms(l.loan, {
    originQuarter: state.clock.quarter,
    originalPrincipal: l.principal,
    tauNum: tau.num,
    tauDen: tau.den,
    ...l.terms,
  });
  const id = openPosition(state, {
    kind: l.loan,
    module: "banking",
    creditor: l.creditor,
    debtor: l.debtor,
    principal: l.principal,
    collateral: l.collateral ?? null,
    seniority: l.seniority ?? (l.collateral ? "secured" : "unsecured"),
    terms: terms as never,
  });
  const p = state.positions[id]!;
  ctx.emit({
    type: "banking/loanOpened",
    position: id,
    loan: l.loan,
    debtor: l.debtor,
    creditor: l.creditor,
    cents: l.principal,
    rateBp: terms.rateBp,
    quarters: terms.periods,
  });
  return p;
}

/** Disburse an MBP loan: MBP → debtor, refinancing first if needed. */
function disburseFromMBP(ctx: ModuleContext, to: EntityId, cents: Cents, reason: string, ref: string): void {
  fundMBP(ctx, cents);
  ctx.transfer(MBP, to, cents, reason, { ref });
}

/** An MBP term loan: fixed rate, level-payment annuity over `quarters` (4–12). */
export function openTermLoan(
  ctx: ModuleContext,
  debtor: EntityId,
  cents: Cents,
  quarters: number,
  quote: { baseBp: number; spreadBp: number; rateBp: number },
  pledge: readonly number[],
): Position {
  const state = ctx.state;
  const tau = tauNow(state);
  const payment = roundHalfEven(annuityPaymentExact(cents, quote.rateBp, quarters));
  const p = openLoan(ctx, {
    loan: "termLoan",
    creditor: MBP,
    debtor,
    principal: cents,
    collateral: pledge.length > 0 ? { kind: "lot", square: pledge[0]! } : null,
    seniority: pledge.length > 0 ? "secured" : "unsecured",
    terms: {
      rateBp: quote.rateBp,
      baseBp: quote.baseBp,
      spreadBp: quote.spreadBp,
      floating: false,
      paymentCents: payment,
      periods: quarters,
      periodsPaid: 0,
      stub: tau.num > 0,
      pledged: [...pledge],
    },
  });
  disburseFromMBP(ctx, debtor, cents, "banking:termLoan", p.id);
  return p;
}

export function openMortgage(ctx: ModuleContext, seat: SeatId, sq: number): Position {
  const state = ctx.state;
  const s = square(sq);
  const principal = s.kind === "street" || s.kind === "tram" || s.kind === "utility" ? s.mortgageValue : 0;
  const base = baseRateBp(state);
  const spread = mortgageSpreadBp(state, seat, effectiveRating(state, seat));
  const p = openLoan(ctx, {
    loan: "mortgage",
    creditor: MBP,
    debtor: seat,
    principal,
    collateral: { kind: "lot", square: sq },
    seniority: "secured",
    terms: { floating: true, baseBp: base, spreadBp: spread, rateBp: Math.max(0, base + spread) },
  });
  setLotMortgaged(state, sq, true);
  disburseFromMBP(ctx, seat, principal, "banking:mortgage", p.id);
  return p;
}

// ---------------------------------------------------------------- Margin loans (§8.8)

export function maintenanceBp(state: Readonly<GameState>): number {
  const b = bk(state);
  if (b.maintenanceUntilQuarter !== null && state.clock.quarter <= b.maintenanceUntilQuarter) return b.maintenanceBp;
  if (b.maintenanceUntilTurn != null && state.turn.turnNumber <= b.maintenanceUntilTurn) return b.maintenanceBp;
  return MAINTENANCE_BP;
}

/** Shares of `ticker` already pledged by `seat` to margin loans. */
export function pledgedShares(state: Readonly<GameState>, seat: EntityId, ticker: string): number {
  let n = 0;
  for (const p of bankingPositions(state, { debtor: seat, loan: "marginLoan" })) if (T(p).ticker === ticker) n += T(p).qty;
  return n;
}

/**
 * Shares a seat may not pledge for margin: those already pledged, and in edition 3 those locked as
 * security for a Chair's loan from the company (a bourse "chairLoan" position).
 */
export function lockedShares(state: Readonly<GameState>, seat: EntityId, ticker: string): number {
  let n = pledgedShares(state, seat, ticker);
  if (!mayoralty(state.config)) return n;
  for (const id of Object.keys(state.positions)) {
    const p = state.positions[id]!;
    if (p.status !== "open" || p.module !== "bourse" || p.kind !== "chairLoan" || p.debtor !== seat) continue;
    if (p.collateral?.kind === "shares" && p.collateral.ticker === ticker) n += p.collateral.qty;
  }
  return n;
}

/** Equity ratio in bp: (P_ref × q − loan) / (P_ref × q). 0 when the collateral is worthless. */
export function marginRatioBp(state: Readonly<GameState>, p: Readonly<Position>): number {
  const t = T(p);
  const value = marginCollateralValue(state, p.debtor, t.ticker ?? "", t.qty);
  if (value <= 0) return 0;
  return Math.floor(((value - owedNow(state, p)) * 10000) / value);
}

/** Max additional margin borrowing against `qty` more shares (initial margin 50%). */
export function marginHeadroom(state: Readonly<GameState>, seat: SeatId, ticker: string, addQty: number): Cents {
  const existing = bankingPositions(state, { debtor: seat, loan: "marginLoan" }).find((p) => T(p).ticker === ticker) ?? null;
  const qty = (existing ? T(existing).qty : 0) + addQty;
  const value = marginCollateralValue(state, seat, ticker, qty);
  const limit = roundHalfEven((value * (10000 - INITIAL_MARGIN_BP)) / 10000);
  return Math.max(0, limit - (existing ? owedNow(state, existing) : 0));
}

export function openOrTopUpMargin(ctx: ModuleContext, seat: SeatId, ticker: string, qty: number, cents: Cents): Position {
  const state = ctx.state;
  let p = bankingPositions(state, { debtor: seat, loan: "marginLoan" }).find((x) => T(x).ticker === ticker) ?? null;
  if (p) {
    accrueTo(p, tauNow(state));
    p.principal += cents;
    T(p).qty += qty;
    p.collateral = { kind: "shares", ticker, qty: T(p).qty };
  } else {
    const base = baseRateBp(state);
    const spread = marginSpreadBp(state, seat);
    p = openLoan(ctx, {
      loan: "marginLoan",
      creditor: MBP,
      debtor: seat,
      principal: cents,
      collateral: { kind: "shares", ticker, qty },
      seniority: "secured",
      terms: { floating: true, baseBp: base, spreadBp: spread, rateBp: Math.max(0, base + spread), ticker, qty },
    });
  }
  disburseFromMBP(ctx, seat, cents, "banking:marginLoan", p.id);
  return p;
}

/** True when a Bourse module is present and prices `ticker` itself. */
function bourseQuotes(state: Readonly<GameState>, ticker: string): boolean {
  const b = (state.modules as unknown as Record<string, { companies?: Record<string, unknown> } | undefined>).bourse;
  return !!b && typeof b.companies === "object" && b.companies !== null && !!b.companies[ticker];
}

/**
 * Sell `qty` shares of `ticker` from `seat` to the public through the jobber (ECONOMY_MATH
 * §8.5) and return the cash the seat received.
 *
 * When the Bourse module prices the ticker, the sale goes through its own market
 * (`bourse/sell`): the real mid (P_ref × e^T, not P_ref), impact that actually moves the
 * price, commission and capital-gains tax. Selling at P_ref while the market trades
 * below it would be a risk-free round trip, and an order banking priced on its own
 * would never move the price. The caller must already have released the pledge on
 * these shares. A forced sale that the Bourse refuses (e.g. during the quarter-end
 * settlement, when the Bourse is closed) falls back to banking's own pricing.
 *
 * Banking's own pricing (no Bourse) fills at P_ref with impact, spread and commission;
 * slices sold earlier in the same turn push the price down for later ones, so
 * splitting an order never avoids impact.
 */
export function sellToJobber(ctx: ModuleContext, seat: EntityId, ticker: string, qty: number, reason: string, forced = true): Cents {
  const state = ctx.state;
  if (qty <= 0) return 0;
  if (isSeat(seat) && bourseQuotes(state, ticker)) {
    const before = cashOf(state, seat);
    try {
      if (tryDispatch(ctx, { type: "bourse/sell", seat, ticker, qty })) return cashOf(state, seat) - before;
    } catch (e) {
      if (!forced || !isEngineError(e)) throw e;
    }
  }
  const mid = refPriceCents(state, ticker);
  const float = state.shares.outstanding[ticker] ?? 0;
  const b = bk(state);
  b.jobberSold ??= {};
  const prior = b.jobberSold[ticker]?.turn === state.turn.turnNumber ? b.jobberSold[ticker]!.qty : 0;
  const cash = (n: number) =>
    n <= 0 || mid <= 0 || float <= 0 ? 0 : Math.max(0, fillOrder({ midCents: mid, qty: -n, float, halfSpread: JOBBER_HALF_SPREAD, commission: JOBBER_COMMISSION }).cashDelta);
  const proceeds = Math.max(0, cash(prior + qty) - cash(prior));
  b.jobberSold[ticker] = { turn: state.turn.turnNumber, qty: prior + qty };
  transferShares(state, seat, "ECONOMY", ticker, qty);
  ctx.transfer("ECONOMY", seat, proceeds, reason, { ref: ticker });
  notice(ctx, { seat: isSeat(seat) ? seat : null, kind: "forcedSale", delta: -qty, reason, ticker });
  return proceeds;
}

/** Smallest whole number of pledged shares to sell (with impact) to restore 50% equity or close the loan. */
export function sharesToRestoreWithImpact(state: Readonly<GameState>, p: Readonly<Position>): number {
  const t = T(p);
  const ticker = t.ticker ?? "";
  const held = Math.max(0, Math.min(t.qty, state.shares.holdings[p.debtor]?.[ticker] ?? 0));
  const mid = refPriceCents(state, ticker);
  const float = state.shares.outstanding[ticker] ?? 0;
  const owed = owedNow(state, p);
  if (mid <= 0 || float <= 0) return held;
  for (let s = 1; s <= held; s++) {
    const proceeds = Math.max(0, fillOrder({ midCents: mid, qty: -s, float, halfSpread: JOBBER_HALF_SPREAD, commission: JOBBER_COMMISSION }).cashDelta);
    const loan = owed - proceeds;
    if (loan <= 0) return s;
    const value = mid * (held - s);
    if (value > 0 && (value - loan) * 10000 >= MARGIN_RESTORE_BP * value) return s;
  }
  return held;
}

/**
 * Sell pledged shares and apply the proceeds to the margin loan; surplus stays with the
 * seat. If no pledged shares remain afterwards, the rest of the loan falls due at once
 * (from cash, which may go negative and open a shortfall), as on the Bourse.
 */
export function marginSell(ctx: ModuleContext, p: Position, qty: number, reason: string, forced = true): Cents {
  const state = ctx.state;
  const t = T(p);
  const ticker = t.ticker!;
  const held = Math.max(0, state.shares.holdings[p.debtor]?.[ticker] ?? 0);
  const n = Math.max(0, Math.min(qty, t.qty, held));
  // release the pledge first, so the Bourse lets the shares be sold
  t.qty -= n;
  p.collateral = { kind: "shares", ticker, qty: Math.max(0, t.qty) };
  const proceeds = sellToJobber(ctx, p.debtor, ticker, n, reason, forced);
  const toLoan = Math.min(proceeds, owedNow(state, p));
  if (toLoan > 0) payLoan(ctx, p, toLoan, p.debtor, { forced: true });
  if (p.status === "open") collateralGone(ctx, p);
  return proceeds;
}

/** A margin loan with no pledged shares left in the debtor's hands is due now (ECONOMY_MATH §8.8). */
export function collateralGone(ctx: ModuleContext, p: Position): boolean {
  const state = ctx.state;
  const t = T(p);
  if (p.status !== "open" || t.loan !== "marginLoan") return false;
  const held = Math.max(0, state.shares.holdings[p.debtor]?.[t.ticker ?? ""] ?? 0);
  if (Math.min(t.qty, held) > 0) return false;
  t.qty = 0;
  t.callTurn = null;
  p.collateral = null;
  p.seniority = "unsecured";
  // In receivership the remainder is an ordinary unsecured claim in the waterfall.
  if (bk(state).receiverships[p.debtor]) return true;
  const owed = owedNow(state, p);
  if (owed > 0) payLoan(ctx, p, owed, p.debtor, { forced: true });
  return true;
}

/** Close-of-business margin step for one seat (GAME_DESIGN §5.5). */
export function marginStep(ctx: ModuleContext, seat: SeatId): void {
  const state = ctx.state;
  if (bk(state).receiverships[seat]) return;
  const turns = hmSeat(state, seat).turns;
  const maint = maintenanceBp(state);
  for (const p of bankingPositions(state, { debtor: seat, loan: "marginLoan" })) {
    const t = T(p);
    if (collateralGone(ctx, p)) continue;
    const ratio = marginRatioBp(state, p);
    const below = ratio < maint;
    if (t.callTurn !== null) {
      if (!below) {
        t.callTurn = null;
        ctx.emit({ type: "banking/marginCured", seat, position: p.id });
      } else if (turns > t.callTurn) {
        const qty = sharesToRestoreWithImpact(state, p);
        const proceeds = qty > 0 ? marginSell(ctx, p, qty, "banking:marginLiquidation") : 0;
        ctx.emit({ type: "banking/marginLiquidated", seat, position: p.id, ticker: t.ticker!, qty, proceeds });
        t.callTurn = null;
      }
    } else if (below) {
      t.callTurn = turns;
      ctx.emit({ type: "banking/marginCall", seat, position: p.id, ratioBp: ratio });
    }
  }
}

export function onMarginWatch(state: Readonly<GameState>, seat: SeatId): boolean {
  return bankingPositions(state, { debtor: seat, loan: "marginLoan" }).some((p) => T(p).callTurn !== null);
}

// ---------------------------------------------------------------- Prepayment / repayment

/**
 * Pay `cents` toward a banking position from `payer`, any time: accrues interest to
 * now, then applies fees → arrears interest → arrears principal → accrued interest →
 * principal. Re-amortises a term loan's level payment; closes the loan when nothing
 * is owed. `forced` lets the payer go negative (receiver / forced applications).
 */
export function payLoan(ctx: ModuleContext, p: Position, cents: Cents, payer: EntityId, opts: { forced?: boolean } = {}): Cents {
  const state = ctx.state;
  const t = T(p);
  accrueTo(p, tauNow(state));
  const owed: Owed = {
    fees: t.fees,
    arrearsInterest: t.arrearsInterest,
    arrearsPrincipal: t.arrearsPrincipal,
    currentInterest: t.accrued,
    currentPrincipal: p.principal,
  };
  const alloc = applyPaymentOrder(owed, Math.min(cents, owedTotal(owed)));
  if (alloc.total <= 0) return 0;
  ctx.transfer(payer, p.creditor, alloc.total, "banking:repayment", { ref: p.id, allowNegative: opts.forced === true });
  t.fees = alloc.remaining.fees;
  t.arrearsInterest = alloc.remaining.arrearsInterest;
  t.arrearsPrincipal = alloc.remaining.arrearsPrincipal;
  t.accrued = alloc.remaining.currentInterest;
  p.principal = alloc.remaining.currentPrincipal;
  creditIncome(state, p, alloc.paid.arrearsInterest + alloc.paid.currentInterest);
  ctx.emit({
    type: "banking/paymentMade",
    position: p.id,
    debtor: p.debtor,
    fees: alloc.paid.fees,
    arrearsInterest: alloc.paid.arrearsInterest,
    arrearsPrincipal: alloc.paid.arrearsPrincipal,
    interest: alloc.paid.currentInterest,
    principal: alloc.paid.currentPrincipal,
  });
  if (p.creditor === MBP) mbpRepayRefi(ctx, alloc.paid.arrearsPrincipal + alloc.paid.currentPrincipal);
  if (t.loan === "termLoan" && alloc.paid.currentPrincipal > 0) reamortise(p);
  if (owedTotal(alloc.remaining) === 0) closeLoan(ctx, p, "repaid");
  return alloc.total;
}

/** Recompute a term loan's level payment over its remaining instalments. */
export function reamortise(p: Position): void {
  const t = T(p);
  const n = t.periods - t.periodsPaid;
  if (n >= 1 && p.principal > 0) t.paymentCents = roundHalfEven(annuityPaymentExact(p.principal, t.rateBp, n));
}

function creditIncome(state: GameState, p: Position, interest: Cents): void {
  if (interest > 0 && isSeat(p.creditor)) creditFile(state, p.creditor).bankingIncomeThisQuarter += interest;
}

export function closeLoan(ctx: ModuleContext, p: Position, reason: "repaid" | "foreclosed" | "written off" | "erased" | "sold" | "assumed", status: "closed" | "defaulted" = "closed"): void {
  const state = ctx.state;
  const t = T(p);
  if (t.loan === "mortgage" && p.collateral?.kind === "lot") {
    const lot = state.lots[p.collateral.square]!;
    if (lot.mortgaged) setLotMortgaged(state, p.collateral.square, false);
  }
  if (status === "defaulted") (p.terms as Record<string, unknown>).defaultedQuarter = state.clock.quarter;
  closePosition(state, p.id, status);
  ctx.emit({ type: "banking/loanClosed", position: p.id, reason });
}

// ---------------------------------------------------------------- Quarter-end servicing

/** Total due at the next quarter-end if nothing changes (for statements and the Docket). */
export function nextInstalment(state: Readonly<GameState>, p: Readonly<Position>): Cents {
  const t = T(p);
  const interest = T(p).accrued + interestCents(p.principal, t.rateBp, Math.max(0, 1 - t.tauNum / t.tauDen));
  let principal = 0;
  if (t.loan === "termLoan" && !t.stub) {
    principal = t.periodsPaid + 1 >= t.periods ? p.principal : Math.min(p.principal, Math.max(0, t.paymentCents - interest));
  }
  if (t.calledDueQuarter !== null && state.clock.quarter >= t.calledDueQuarter) principal = p.principal;
  return t.fees + t.arrearsInterest + t.arrearsPrincipal + interest + principal;
}

/**
 * Service one MBP-style loan at quarter-end step 1 (debtService): interest falls due,
 * default interest accrues on arrears, the instalment is auto-debited from cash, and
 * anything unpaid becomes arrears with a 5% late fee and a missed-payment mark.
 */
export function serviceLoan(ctx: ModuleContext, p: Position): void {
  const state = ctx.state;
  const t = T(p);
  if (t.loan === "mbpRefi") return serviceRefi(ctx, p);
  const q = state.clock.quarter;
  accrueTo(p, QUARTER_END);
  // The Harbourmaster's capped note (§7.2) never grows past its face: no default interest, no late fee.
  const capped = t.loan === "hmNote" && p.creditor === HM_ENTITY;
  const arrearsBase = t.arrearsPrincipal + t.arrearsInterest;
  if (arrearsBase > 0 && !capped) t.arrearsInterest += interestCents(arrearsBase, t.rateBp + DEFAULT_INTEREST_BP);
  const currentInterest = t.accrued;
  let currentPrincipal = 0;
  if (t.loan === "termLoan") {
    if (t.stub) t.stub = false;
    else {
      t.periodsPaid += 1;
      currentPrincipal = t.periodsPaid >= t.periods ? p.principal : Math.min(p.principal, Math.max(0, t.paymentCents - currentInterest));
    }
  }
  if (t.calledDueQuarter !== null && q >= t.calledDueQuarter) currentPrincipal = p.principal;
  p.principal -= currentPrincipal;
  resetAccrualPeriod(p);

  const owed: Owed = { fees: t.fees, arrearsInterest: t.arrearsInterest, arrearsPrincipal: t.arrearsPrincipal, currentInterest, currentPrincipal };
  const available = Math.max(0, state.ledger.cash[p.debtor] ?? 0);
  const alloc = applyPaymentOrder(owed, available);
  if (alloc.total > 0) {
    ctx.transfer(p.debtor, p.creditor, alloc.total, "banking:debtService", { ref: p.id });
    ctx.emit({
      type: "banking/paymentMade",
      position: p.id,
      debtor: p.debtor,
      fees: alloc.paid.fees,
      arrearsInterest: alloc.paid.arrearsInterest,
      arrearsPrincipal: alloc.paid.arrearsPrincipal,
      interest: alloc.paid.currentInterest,
      principal: alloc.paid.currentPrincipal,
    });
  }
  t.fees = alloc.remaining.fees;
  t.arrearsInterest = alloc.remaining.arrearsInterest + alloc.remaining.currentInterest;
  t.arrearsPrincipal = alloc.remaining.arrearsPrincipal + alloc.remaining.currentPrincipal;
  creditIncome(state, p, alloc.paid.arrearsInterest + alloc.paid.currentInterest);
  if (isSeat(p.debtor) && isVisibleDebt(p)) creditFile(state, p.debtor).interestDueThisQuarter += currentInterest;
  if (p.creditor === MBP) mbpRepayRefi(ctx, alloc.paid.arrearsPrincipal + alloc.paid.currentPrincipal);

  const instalment = currentInterest + currentPrincipal;
  const unpaid = owedTotal(alloc.remaining);
  if (unpaid > 0 && instalment > 0) {
    const lateFee = capped ? 0 : bpOf(instalment, LATE_FEE_BP);
    t.fees += lateFee;
    t.missedConsecutive += 1;
    t.missedTotal += 1;
    ctx.emit({ type: "banking/paymentMissed", position: p.id, debtor: p.debtor, unpaid, lateFee, consecutive: t.missedConsecutive });
    markDefault(state, p.debtor);
    if (isSeat(p.debtor)) {
      creditFile(state, p.debtor).missedMarks.push(q);
      outbound(ctx, { type: "politics/reportMissedPayment", seat: p.debtor }, { seat: p.debtor, kind: "reputation", delta: MISSED_REPUTATION_HIT, reason: "missed loan payment" });
      rerate(ctx, p.debtor, "missed payment");
    }
  } else if (instalment > 0) {
    t.missedConsecutive = 0;
  }

  if (p.principal + t.arrearsPrincipal + t.arrearsInterest + t.fees === 0) {
    closeLoan(ctx, p, "repaid");
    return;
  }
  if (t.missedConsecutive < 2 || bk(state).receiverships[p.debtor]) return; // the receiver deals with secured claims
  // Two consecutive misses on a secured loan: automatic foreclosure (ECONOMY_MATH §5.3, §12.2).
  // Edition 3: a note won at the table hands its pledge to the lender instead (MULTIPLAYER_ECONOMY rule 12).
  if (isSecuredByLots(state, p) && t.foreclosure === null) {
    if (t.tableNote && mayoralty(state.config)) forfeitPledge(ctx, p);
    else startForeclosure(ctx, p);
  }
  else if (t.loan === "marginLoan" && t.qty > 0) {
    // share-secured: the pledged shares are sold and the proceeds applied (the rest falls due)
    const qty = Math.min(t.qty, Math.max(0, state.shares.holdings[p.debtor]?.[t.ticker ?? ""] ?? 0));
    const ticker = t.ticker!;
    const proceeds = marginSell(ctx, p, t.qty, "banking:marginForeclosure");
    ctx.emit({ type: "banking/marginLiquidated", seat: p.debtor as SeatId, position: p.id, ticker, qty, proceeds });
  } else if (t.missedConsecutive >= (mayoralty(state.config) ? E3_UNSECURED_RECEIVERSHIP_MISSES : UNSECURED_RECEIVERSHIP_MISSES) && isSeat(p.debtor)) {
    // An unsecured debt left unpaid three quarter-ends running: the creditors call in the Receiver (§15.1).
    ctx.emit({ type: "banking/unpaidDebtReceivership", seat: p.debtor, position: p.id, missed: t.missedConsecutive });
    enterReceivership(ctx, p.debtor);
  }
}

/** Deeds securing a loan that the debtor still owns. */
export function collateralLots(state: Readonly<GameState>, p: Readonly<Position>): number[] {
  const t = T(p);
  const squares = t.loan === "termLoan" ? t.pledged : p.collateral?.kind === "lot" ? [p.collateral.square] : [];
  return squares.filter((sq) => state.lots[sq]?.owner === p.debtor);
}

export function isSecuredByLots(state: Readonly<GameState>, p: Readonly<Position>): boolean {
  return collateralLots(state, p).length > 0;
}

/** After the macro step: floating loans reset to the new base rate (ECONOMY_MATH §5.1). */
export function resetFloatingRates(ctx: ModuleContext): void {
  const state = ctx.state;
  const base = baseRateBp(state);
  for (const p of bankingPositions(state)) {
    const t = T(p);
    if (!t.floating) continue;
    accrueTo(p, tauNow(state));
    t.baseBp = base;
    t.rateBp = Math.max(0, base + (t.loan === "mbpRefi" ? 0 : t.spreadBp));
  }
}

/**
 * Covenants at quarter-end (ECONOMY_MATH §6.3): at B existing term loans are repriced to
 * the new spread (if higher); at CCC MBP calls them, due in 2 quarters.
 */
export function applyCovenants(ctx: ModuleContext, seat: EntityId): void {
  const state = ctx.state;
  const rating = currentRating(state, seat);
  for (const p of bankingPositions(state, { debtor: seat, loan: "termLoan" })) {
    if (p.creditor !== MBP) continue;
    const t = T(p);
    if (rating === "B" || rating === "CCC") {
      const spread = ratingSpreadBp(state, seat, rating);
      if (spread !== null && spread > t.spreadBp) {
        const from = t.rateBp;
        accrueTo(p, tauNow(state));
        t.spreadBp = spread;
        t.rateBp = Math.max(0, t.baseBp + spread);
        reamortise(p);
        ctx.emit({ type: "banking/loanRepriced", position: p.id, fromBp: from, toBp: t.rateBp });
      }
    }
    if (rating === "CCC" && !t.covenantCalled) {
      t.covenantCalled = true;
      t.calledDueQuarter = state.clock.quarter + COVENANT_CALL_QUARTERS;
      ctx.emit({ type: "banking/loanCalled", position: p.id, dueQuarter: t.calledDueQuarter });
    }
  }
}

/** Statements land one turn before payment is due: the seat's last turn of the quarter. */
export function statementsFor(ctx: ModuleContext, seat: SeatId): void {
  const state = ctx.state;
  if (state.clock.round !== state.clock.roundsPerQuarter) return;
  for (const p of bankingPositions(state, { debtor: seat })) {
    const t = T(p);
    if (t.loan === "mbpRefi") continue;
    const due = t.loan === "harbourmaster" ? owedNow(state, p) : nextInstalment(state, p);
    ctx.emit({ type: "banking/statement", seat, position: p.id, loan: t.loan, dueCents: due, quarter: state.clock.quarter });
  }
}

/** For tests and "show working": the golden schedule. */
export function scheduleFor(principal: Cents, rateBp: number, quarters: number) {
  return amortizationSchedule(principal, rateBp, quarters);
}

export type { PositionId };
