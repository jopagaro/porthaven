/**
 * Player-to-player loans and options written as contract clauses.
 *
 * Loans (ECONOMY_MATH §5.1–5.3): annuity (level payment, §5.2 exact, the final
 * period absorbs the residual), interest-only or bullet (interest capitalised,
 * all due at maturity). Instalments fall due in the debt-service step of each
 * quarter after origination. A missed instalment becomes arrears that accrue at
 * the contract rate + 200 bp, with a 5% late fee and Reputation −3. Payments are
 * applied fees → arrears interest → arrears principal → current interest →
 * current principal. Two consecutive misses on a secured loan foreclose
 * automatically (ECONOMY_MATH §12.2): the lender receives the collateral up to
 * the claim, any surplus goes back to the borrower, and any deficiency stays as
 * an unsecured claim.
 *
 * Options (ECONOMY_MATH §9): settled at P_ref at expiry (European, automatic if
 * in the money) or on exercise (American). Physical or cash, as written.
 */
import { interestCents, roundHalfEven, type Cents } from "../../math/money";
import { amortizationSchedule, blackScholes, payoffAmount } from "../../finance/finance";
import { cashOf } from "../../core/ledger";
import type { ModuleContext } from "../../core/module";
import { getPosition, openPosition, transferShares } from "../../core/tables";
import type { Position, SeatId } from "../../core/types";
import { contractsPositions, freeShares, release, seizeCollateral, toCollateral } from "./assets";
import type { Clause, ClauseAction } from "./dsl";
import { adjustRep, applyPenalty, consumeSharePledges, frozen, inReceivership, maybeFinish, recordBreach, REP_MISSED_PAYMENT, C, clauseOf } from "./exec";
import { getHost } from "./host";
import type { ContractRecord } from "./state";

export const DEFAULT_INTEREST_BP = 200;
export const LATE_FEE_BP = 500;
export const FORECLOSE_AFTER_MISSES = 2;
/** Options deep in the money at grant are a disguised gift (anti-gift rule, GAME_DESIGN §5.3). */
export const OPTION_GIFT_BAND_BP = 2500;

type LoanAction = Extract<ClauseAction, { kind: "loan" }>;
type OptionAction = Extract<ClauseAction, { kind: "option" }>;

export interface LoanTerms {
  contract: string;
  clause: string;
  rateBp: number;
  schedule: "annuity" | "interest_only" | "bullet" | "deficiency";
  term: number;
  startQuarter: number;
  /** Periods processed so far. */
  k: number;
  /** Scheduled outstanding principal (excludes arrears). */
  bal: Cents;
  /** Level payment (annuity), cents. */
  apay: Cents;
  arrFees: Cents;
  arrInt: Cents;
  arrPrin: Cents;
  misses: number;
  consecutive: number;
  collateral: number[];
  lastPaidQuarter: number | null;
}

export function loanTerms(p: Position): LoanTerms {
  return p.terms as unknown as LoanTerms;
}

function syncPrincipal(p: Position): void {
  const t = loanTerms(p);
  p.principal = t.bal + t.arrPrin + t.arrInt + t.arrFees;
}

/**
 * The receiver (banking's insolvency waterfall) paid `cents` toward this
 * contracts-owned position directly to the creditor. Apply it in the §5.3
 * order (fees → arrears interest → arrears principal → balance) and close the
 * position when nothing is left. Other contracts positions (judgments, liens,
 * deficiencies) simply reduce principal.
 */
export function settleReceiverPayment(p: Position, cents: Cents): Cents {
  if (p.status !== "open" || cents <= 0) return 0;
  let left = cents;
  if (p.kind === "contract_loan") {
    const t = loanTerms(p);
    for (const k of ["arrFees", "arrInt", "arrPrin", "bal"] as const) {
      const x = Math.min(left, t[k]);
      t[k] -= x;
      left -= x;
    }
    syncPrincipal(p);
  } else {
    const x = Math.min(left, p.principal);
    p.principal -= x;
    left -= x;
  }
  if (p.principal === 0) p.status = "closed";
  return cents - left;
}

export function arrearsOf(t: LoanTerms): Cents {
  return t.arrFees + t.arrInt + t.arrPrin;
}

// ------------------------------------------------------------------ Loans

export function openLoan(ctx: ModuleContext, c: ContractRecord, cl: Clause, a: LoanAction): string {
  const st = ctx.state;
  const apay = a.schedule === "annuity" ? amortizationSchedule(a.principalCents, a.rateBp, a.termQuarters)[0]!.payment : 0;
  const firstCollateral = a.collateral.length ? c.escrow[a.collateral[0]!] ?? null : null;
  const terms: LoanTerms = {
    contract: c.id,
    clause: cl.id,
    rateBp: a.rateBp,
    schedule: a.schedule,
    term: a.termQuarters,
    startQuarter: st.clock.quarter,
    k: 0,
    bal: a.principalCents,
    apay,
    arrFees: 0,
    arrInt: 0,
    arrPrin: 0,
    misses: 0,
    consecutive: 0,
    collateral: [...a.collateral],
    lastPaidQuarter: null,
  };
  const id = openPosition(st, {
    kind: "contract_loan",
    module: "contracts",
    creditor: a.lender,
    debtor: a.borrower,
    principal: a.principalCents,
    collateral: firstCollateral ? toCollateral(firstCollateral.asset) : null,
    seniority: a.collateral.length ? "secured" : "unsecured",
    terms: terms as unknown as Position["terms"],
  });
  c.clauseState[cl.id]!.position = id;
  ctx.transfer(a.lender, a.borrower, a.principalCents, "contracts:loanAdvance", { ref: id });
  ctx.emit({ type: "contracts/clauseExecuted", contract: c.id, clause: cl.id, kind: "loan", detail: `${a.lender} lent ${a.borrower} ${a.principalCents}¢ (${id})` });
  return id;
}

/** Apply `cash` to a loan in the standard order; returns what was applied to each bucket. */
function applyPayment(t: LoanTerms, cash: Cents, curInt: Cents, curPrin: Cents) {
  let left = cash;
  const take = (x: Cents) => {
    const y = Math.min(x, left);
    left -= y;
    return y;
  };
  const fees = take(t.arrFees);
  const aInt = take(t.arrInt);
  const aPrin = take(t.arrPrin);
  const cInt = take(curInt);
  const cPrin = take(curPrin);
  t.arrFees -= fees;
  t.arrInt -= aInt;
  t.arrPrin -= aPrin;
  return { cInt, cPrin, used: cash - left };
}

/** The debt-service step: each open contract loan's instalment falls due. */
export function loanDebtService(ctx: ModuleContext): void {
  const st = ctx.state;
  const q = st.clock.quarter;
  for (const p of contractsPositions(st, "contract_loan")) {
    const t = loanTerms(p);
    if (q <= t.startQuarter || t.lastPaidQuarter === q) continue;
    const c = C(st).contracts[t.contract]!;
    // §15.1: every contract with a seat in receivership is frozen (the schedule pauses).
    if (frozen(st, c)) continue;
    t.lastPaidQuarter = q;
    // 1. Default interest on arrears: contract rate + 200 bp.
    const arrBase = t.arrPrin + t.arrInt;
    if (arrBase > 0) t.arrInt += interestCents(arrBase, t.rateBp + DEFAULT_INTEREST_BP);
    // 2. The current instalment.
    let curInt = 0;
    let curPrin = 0;
    const kk = t.k + 1;
    if (t.schedule !== "deficiency" && kk <= t.term) {
      const interest = interestCents(t.bal, t.rateBp);
      if (t.schedule === "annuity") {
        const payment = kk < t.term ? t.apay : t.bal + interest;
        curInt = interest;
        curPrin = Math.min(t.bal, payment - interest);
      } else if (t.schedule === "interest_only") {
        curInt = interest;
        curPrin = kk === t.term ? t.bal : 0;
      } else if (kk < t.term) {
        t.bal += interest; // bullet: capitalise
      } else {
        curInt = interest;
        curPrin = t.bal;
      }
      t.k = kk;
    }
    const instalment = curInt + curPrin;
    const due = arrearsOf(t) + instalment;
    if (due === 0) {
      syncPrincipal(p);
      continue;
    }
    // 3. Pay what the borrower can.
    const cash = Math.max(0, cashOf(st, p.debtor));
    const paid = Math.min(cash, due);
    if (paid > 0) ctx.transfer(p.debtor, p.creditor, paid, "contracts:loanPayment", { ref: p.id });
    const r = applyPayment(t, paid, curInt, curPrin);
    t.bal -= curPrin; // the schedule moves on; any unpaid part becomes arrears
    t.arrInt += curInt - r.cInt;
    t.arrPrin += curPrin - r.cPrin;
    const missed = paid < due;
    if (missed) {
      // §5.3: the late fee is 5% of the instalment; after maturity there is none (default interest still runs).
      const fee = roundHalfEven((instalment * LATE_FEE_BP) / 10000);
      t.arrFees += fee;
      t.misses += 1;
      t.consecutive += 1;
      adjustRep(ctx, p.debtor as SeatId, REP_MISSED_PAYMENT, `missed a payment on ${p.id}`);
      const cl = clauseOf(c, t.clause);
      recordBreach(ctx, c, cl, p.debtor as SeatId, p.creditor as SeatId, "nonpayment", due - paid, false, { applyPenalty: false });
    } else t.consecutive = 0;
    syncPrincipal(p);
    ctx.emit({ type: "contracts/loanPayment", contract: c.id, clause: t.clause, position: p.id, paidCents: paid, dueCents: due, missed });
    if (t.consecutive >= FORECLOSE_AFTER_MISSES && t.collateral.some((i) => c.escrow[i]?.status === "held")) foreclose(ctx, c, p);
    else maybeCloseLoan(ctx, c, p);
  }
}

/** Pay arrears / deficiency from cash at the borrower's close of business (cures the arrears). */
export function cureArrears(ctx: ModuleContext, seat: SeatId): void {
  const st = ctx.state;
  if (inReceivership(st, seat)) return;
  for (const p of contractsPositions(st, "contract_loan")) {
    if (p.debtor !== seat) continue;
    const t = loanTerms(p);
    const owed = t.schedule === "deficiency" ? p.principal : arrearsOf(t);
    const cash = Math.max(0, cashOf(st, seat));
    if (owed <= 0 || cash <= 0) continue;
    const pay = Math.min(cash, owed);
    ctx.transfer(seat, p.creditor, pay, "contracts:loanPayment", { ref: p.id });
    if (t.schedule === "deficiency") t.bal -= pay;
    else applyPayment(t, pay, 0, 0);
    if (arrearsOf(t) === 0) t.consecutive = 0;
    syncPrincipal(p);
    const c = C(st).contracts[t.contract]!;
    ctx.emit({ type: "contracts/loanPayment", contract: c.id, clause: t.clause, position: p.id, paidCents: pay, dueCents: owed, missed: false });
    maybeCloseLoan(ctx, c, p);
  }
}

function releaseLoanCollateral(ctx: ModuleContext, c: ContractRecord, t: LoanTerms): void {
  for (const i of t.collateral) {
    const e = c.escrow[i];
    if (e) release(ctx, c, e);
  }
}

function maybeCloseLoan(ctx: ModuleContext, c: ContractRecord, p: Position): void {
  const t = loanTerms(p);
  const finished = t.schedule === "deficiency" ? p.principal === 0 : t.k >= t.term && p.principal === 0;
  if (!finished) return;
  p.status = "closed";
  releaseLoanCollateral(ctx, c, t);
  const rt = c.clauseState[t.clause];
  if (rt && rt.status === "open") rt.status = c.breaches.some((b) => b.clause === t.clause) ? "breached" : "done";
  maybeFinish(ctx, c);
}

/** Automatic foreclosure after two consecutive misses on a secured loan (ECONOMY_MATH §12.2, GAME_DESIGN §6.2). */
export function foreclose(ctx: ModuleContext, c: ContractRecord, p: Position): void {
  const t = loanTerms(p);
  const claim = p.principal;
  let recovered = 0;
  for (const i of t.collateral) {
    const e = c.escrow[i];
    if (e && e.status === "held" && e.party === p.debtor) recovered += seizeCollateral(ctx, c, e, p.creditor as SeatId, claim - recovered);
  }
  const deficiency = Math.max(0, claim - recovered);
  t.bal = deficiency;
  t.arrFees = t.arrInt = t.arrPrin = 0;
  t.schedule = "deficiency";
  t.collateral = [];
  p.collateral = null;
  p.seniority = "unsecured";
  syncPrincipal(p);
  ctx.emit({ type: "contracts/foreclosed", contract: c.id, clause: t.clause, position: p.id, recoveredCents: recovered, deficiencyCents: deficiency });
  const cl = clauseOf(c, t.clause);
  const b = recordBreach(ctx, c, cl, p.debtor as SeatId, p.creditor as SeatId, "loan_default", claim, false, { applyPenalty: false });
  b.recoveredCents = recovered;
  applyPenalty(ctx, c, cl, b);
  const rt = c.clauseState[t.clause];
  if (deficiency === 0) {
    p.status = "closed";
    if (rt) rt.status = "breached";
    maybeFinish(ctx, c);
  }
}

/** Prepay in full: balance + interest accrued for τ of the quarter + arrears (ECONOMY_MATH §5.1). */
export function payoffOf(ctx: { state: ModuleContext["state"]; quarterFraction(): number }, p: Position): Cents {
  const t = loanTerms(p);
  if (t.schedule === "deficiency") return p.principal;
  return arrearsOf(t) + payoffAmount(t.bal, t.rateBp, ctx.quarterFraction());
}

export function repayLoan(ctx: ModuleContext, c: ContractRecord, clause: string, seat: SeatId): void {
  const rt = c.clauseState[clause];
  if (!rt || !rt.position) ctx.fail("CONTRACTS_NO_LOAN", `clause ${clause} has no open loan`);
  const p = getPosition(ctx.state, rt.position);
  if (p.status !== "open" || p.kind !== "contract_loan") ctx.fail("CONTRACTS_NO_LOAN", `loan ${p.id} is not open`);
  if (p.debtor !== seat) ctx.fail("ILLEGAL_ACTION", `${seat} is not the borrower`);
  const amount = payoffOf(ctx, p);
  if (cashOf(ctx.state, seat) < amount) ctx.fail("INSUFFICIENT_FUNDS", `the payoff is ${amount}¢`);
  ctx.transfer(seat, p.creditor, amount, "contracts:loanPayoff", { ref: p.id });
  const t = loanTerms(p);
  t.bal = 0;
  t.arrFees = t.arrInt = t.arrPrin = 0;
  t.k = t.term;
  if (t.schedule === "deficiency") t.schedule = "annuity";
  syncPrincipal(p);
  ctx.emit({ type: "contracts/loanPayment", contract: c.id, clause, position: p.id, paidCents: amount, dueCents: amount, missed: false });
  maybeCloseLoan(ctx, c, p);
}

/**
 * The scheduled instalments still to come on a loan, assuming they are paid:
 * [{ quarter, cents }], computed exactly as loanDebtService would post them.
 */
export function remainingSchedule(p: Position): Array<{ quarter: number; cents: Cents }> {
  const t = loanTerms(p);
  const out: Array<{ quarter: number; cents: Cents }> = [];
  if (t.schedule === "deficiency") return out;
  let bal = t.bal;
  for (let kk = t.k + 1; kk <= t.term; kk++) {
    const interest = interestCents(bal, t.rateBp);
    let pay = 0;
    if (t.schedule === "annuity") {
      pay = kk < t.term ? t.apay : bal + interest;
      bal -= Math.min(bal, pay - interest);
    } else if (t.schedule === "interest_only") {
      pay = interest + (kk === t.term ? bal : 0);
      if (kk === t.term) bal = 0;
    } else if (kk < t.term) bal += interest;
    else {
      pay = bal + interest;
      bal = 0;
    }
    if (pay > 0) out.push({ quarter: t.startQuarter + kk, cents: pay });
  }
  return out;
}

/** Value of a loan to the borrower (a liability): principal + arrears + accrued interest (ECONOMY_MATH §11). */
export function loanValue(state: ModuleContext["state"], p: Position, tau: number): Cents {
  const t = loanTerms(p);
  if (t.schedule === "deficiency") return p.principal;
  return arrearsOf(t) + payoffAmount(t.bal, t.rateBp, tau);
}

// ------------------------------------------------------------------ Options

export interface OptionTerms {
  contract: string;
  clause: string;
  ticker: string;
  qty: number;
  strikeCents: Cents;
  expiryQuarter: number;
  right: "call" | "put";
  settlement: "physical" | "cash";
  exercise: "european" | "american";
}

export function optionTerms(p: Position): OptionTerms {
  return p.terms as unknown as OptionTerms;
}

export function intrinsicPerShare(t: { right: "call" | "put"; strikeCents: Cents }, pRef: Cents): Cents {
  return t.right === "call" ? Math.max(0, pRef - t.strikeCents) : Math.max(0, t.strikeCents - pRef);
}

export function openOption(ctx: ModuleContext, c: ContractRecord, cl: Clause, a: OptionAction): string {
  const st = ctx.state;
  if (a.premiumCents > 0) ctx.transfer(a.holder, a.writer, a.premiumCents, "contracts:optionPremium", { ref: `${c.id}/${cl.id}` });
  const terms: OptionTerms = {
    contract: c.id,
    clause: cl.id,
    ticker: a.ticker,
    qty: a.qty,
    strikeCents: a.strikeCents,
    expiryQuarter: a.expiryQuarter,
    right: a.right,
    settlement: a.settlement,
    exercise: a.exercise,
  };
  const id = openPosition(st, { kind: "option", module: "contracts", creditor: a.holder, debtor: a.writer, principal: 0, seniority: "unsecured", terms: terms as unknown as Position["terms"] });
  c.clauseState[cl.id]!.position = id;
  // Anti-gift: an option granted deep in the money (strike > 25% through P_ref) is a disguised transfer.
  const px = getHost().refPrice(st, a.ticker);
  const deep = a.right === "call" ? a.strikeCents * 10000 < px * (10000 - OPTION_GIFT_BAND_BP) : a.strikeCents * 10000 > px * (10000 + OPTION_GIFT_BAND_BP);
  if (deep) {
    const gift = intrinsicPerShare(a, px) * a.qty - a.premiumCents;
    if (gift > 0) {
      const tax = roundHalfEven(gift / 2);
      ctx.transfer(a.holder, "EXCHEQUER", tax, "contracts:giftTax", { ref: `${c.id}/${cl.id}`, allowNegative: true });
      ctx.emit({ type: "contracts/giftTax", contract: c.id, clause: cl.id, payer: a.holder, cents: tax, marketCents: intrinsicPerShare(a, px) * a.qty, priceCents: a.premiumCents });
    }
  }
  ctx.emit({ type: "contracts/clauseExecuted", contract: c.id, clause: cl.id, kind: "option", detail: `${a.right} on ${a.qty} ${a.ticker} @ ${a.strikeCents}¢ (${id})` });
  return id;
}

/** Settle (exercise or lapse) an option at P_ref now. */
export function settleOption(ctx: ModuleContext, p: Position, exercise: boolean): void {
  const st = ctx.state;
  const t = optionTerms(p);
  const c = C(st).contracts[t.contract]!;
  const cl = clauseOf(c, t.clause);
  const rt = c.clauseState[t.clause]!;
  const px = getHost().refPrice(st, t.ticker);
  const holder = p.creditor as SeatId;
  const writer = p.debtor as SeatId;
  const payoff = intrinsicPerShare(t, px) * t.qty;
  let note = "";
  let status: "done" | "lapsed" | "breached" = "lapsed";
  p.status = "closed";
  if (!exercise || payoff <= 0) {
    note = "out of the money: lapsed";
  } else if (t.settlement === "cash") {
    if (cashOf(st, writer) >= payoff) {
      ctx.transfer(writer, holder, payoff, "contracts:optionSettlement", { ref: p.id });
      status = "done";
      note = "cash settled";
    } else {
      status = "breached";
      note = "writer could not pay";
      recordBreach(ctx, c, cl, writer, holder, "nonpayment", payoff, false);
    }
  } else if (t.right === "call") {
    const price = t.strikeCents * t.qty;
    if (cashOf(st, holder) < price) note = "holder could not pay the strike: lapsed";
    else if (freeShares(st, writer, t.ticker, c.id) < t.qty) {
      status = "breached";
      note = "writer could not deliver";
      recordBreach(ctx, c, cl, writer, holder, "nondelivery", payoff, false);
    } else {
      ctx.transfer(holder, writer, price, "contracts:optionStrike", { ref: p.id });
      transferShares(st, writer, holder, t.ticker, t.qty);
      consumeSharePledges(c, writer, t.ticker, st.shares.holdings[writer]?.[t.ticker] ?? 0);
      status = "done";
      note = "exercised (physical)";
    }
  } else {
    const price = t.strikeCents * t.qty;
    if (freeShares(st, holder, t.ticker, c.id) < t.qty) note = "holder could not deliver the shares: lapsed";
    else if (cashOf(st, writer) < price) {
      status = "breached";
      note = "writer could not pay the strike";
      recordBreach(ctx, c, cl, writer, holder, "nonpayment", payoff, false);
    } else {
      transferShares(st, holder, writer, t.ticker, t.qty);
      consumeSharePledges(c, holder, t.ticker, st.shares.holdings[holder]?.[t.ticker] ?? 0);
      ctx.transfer(writer, holder, price, "contracts:optionStrike", { ref: p.id });
      status = "done";
      note = "exercised (physical)";
    }
  }
  rt.status = status;
  ctx.emit({ type: "contracts/optionSettled", contract: c.id, clause: t.clause, exercised: status === "done", refPrice: px, payoffCents: status === "done" ? payoff : 0, note });
  maybeFinish(ctx, c);
}

/** European options expire (auto-exercised if in the money) in the quarter-end after the price update. */
export function expireOptions(ctx: ModuleContext): void {
  const q = ctx.state.clock.quarter;
  for (const p of contractsPositions(ctx.state, "option")) {
    const c = C(ctx.state).contracts[optionTerms(p).contract];
    if (optionTerms(p).expiryQuarter <= q && !(c && frozen(ctx.state, c))) settleOption(ctx, p, true);
  }
}

/** σ_phase per quarter by macro phase (ECONOMY_MATH §8.4), in bp. */
export { SIGMA_BP as SIGMA_PHASE_BP } from "./host";

/**
 * The Notary's fair-value hint per share (ECONOMY_MATH §9): Black–Scholes with time
 * in quarters to the expiry quarter's end, σ = σ_phase (per quarter) and r = base/4.
 * Display and AI only: it never moves money. `sigmaBp` overrides the host's σ_phase.
 */
export function optionFairValueCents(
  state: ModuleContext["state"],
  o: { right: "call" | "put"; ticker: string; strikeCents: Cents; expiryQuarter: number },
  sigmaBp: number | null = null,
): Cents {
  const host = getHost();
  const S = host.refPrice(state, o.ticker);
  const T = o.expiryQuarter - state.clock.quarter;
  if (T <= 0 || S <= 0) return intrinsicPerShare(o, S);
  const sigma = (sigmaBp ?? host.sigmaPerQuarterBp(state)) / 10000;
  const r = host.baseRateBp(state) / 40000;
  return roundHalfEven(Math.max(0, blackScholes(o.right, S, o.strikeCents, T, sigma, r)));
}

/** Option value (intrinsic at P_ref) for net worth. */
export function optionValue(state: ModuleContext["state"], p: Position): Cents {
  const t = optionTerms(p);
  return intrinsicPerShare(t, getHost().refPrice(state, t.ticker)) * t.qty;
}
