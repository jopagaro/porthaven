/**
 * The contracts module's share of net worth (ECONOMY_MATH §11):
 * - escrowed cash collateral and court bonds the entity will get back;
 * - contract loans: for the borrower, principal + arrears + accrued interest (−); for the
 *   lender, arrears at face plus the PV of the remaining instalments at base + the
 *   borrower's rating spread (+), as receivables are valued in §11;
 * - options at intrinsic value at P_ref (holder +, writer −);
 * - judgment debts and penalty liens at face (creditor +, debtor −);
 * - scheduled contract payments (at_quarter / every_quarter pay clauses of registered
 *   contracts): receivables discounted at base + the payer's rating spread, payables at
 *   the base rate (never your own spread, §11).
 * Pledged deeds, shares and bonds stay with their owner and are priced by their own modules.
 */
import { detPowInt } from "../../math/det";
import { roundHalfEven, type Cents } from "../../math/money";
import type { EntityId, GameState } from "../../core/types";
import { contractsPositions, cs } from "./assets";
import { getHost, RATING_SPREAD_BP } from "./host";
import { loanTerms, loanValue, optionValue, remainingSchedule, arrearsOf } from "./loans";

type Rd = Readonly<GameState>;

/** τ (ECONOMY_MATH §3), as core/turn computes it. */
export function tauOf(state: Rd): number {
  const active = state.seats.filter((s) => s.status === "active").length;
  const per = state.clock.roundsPerQuarter * Math.max(1, active);
  return Math.min(state.clock.turnsThisQuarter / per, (per - 1) / per);
}

/** PV of `cents` due in `quarters`, posted to the cent (half-even): net worth is integer cents (ECONOMY_MATH §1.2). */
function discount(cents: Cents, bp: number, quarters: number): Cents {
  return quarters <= 0 ? cents : roundHalfEven(cents * detPowInt(1 + bp / 40000, -quarters));
}

/**
 * A loan to the lender: arrears (or the deficiency) at face, plus the remaining instalments
 * discounted at base + the borrower's spread, capped at the payoff. The borrower may prepay at
 * par (balance + accrued + arrears) at any time, so the lender can never be owed more than
 * that, and a usurious rate between two seats cannot conjure net worth out of nothing: the
 * lender's receivable never exceeds the borrower's liability (audit).
 */
export function loanReceivable(state: Rd, p: import("../../core/types").Position): Cents {
  const t = loanTerms(p);
  if (t.schedule === "deficiency") return p.principal;
  const host = getHost();
  const spread = RATING_SPREAD_BP[host.rating(state, p.debtor as import("../../core/types").SeatId)];
  let v = arrearsOf(t);
  if (spread === null) return v;
  const base = host.baseRateBp(state);
  for (const r of remainingSchedule(p)) v += discount(r.cents, base + spread, r.quarter - state.clock.quarter);
  return Math.min(v, loanValue(state as GameState, p, tauOf(state)));
}

export function contractsNetWorth(state: Rd, entity: EntityId): number {
  const st = cs(state);
  let v = 0;
  for (const id of Object.keys(st.contracts)) {
    const c = st.contracts[id]!;
    for (const e of c.escrow) if (e.status === "held" && e.party === entity && e.asset.kind === "cash") v += e.asset.cents;
  }
  for (const k of Object.values(st.cases)) if (k.courtBondCents > 0 && k.defendant === entity) v += k.courtBondCents;

  const tau = tauOf(state);
  // A bankrupt seat will never pay: what it still owes is worth nothing to its creditors
  // (ECONOMY_MATH §11, receivables valued at the counterparty's credit; audit).
  const bankrupt = (id: string) => state.seats.some((s) => s.id === id && s.status === "bankrupt");
  for (const p of contractsPositions(state)) {
    if (p.creditor !== entity && p.debtor !== entity) continue;
    let x = 0;
    if (p.kind === "contract_loan") {
      if (p.debtor === entity) v -= loanValue(state as GameState, p, tau);
      if (p.creditor === entity && !bankrupt(p.debtor)) v += loanReceivable(state, p);
      continue;
    }
    if (p.kind === "option") x = optionValue(state as GameState, p);
    else if (p.kind === "judgment" || p.kind === "lien") x = p.principal;
    if (p.creditor === entity && !bankrupt(p.debtor)) v += x;
    if (p.debtor === entity) v -= x;
  }

  const q = state.clock.quarter;
  const host = getHost();
  const base = host.baseRateBp(state);
  for (const id of Object.keys(st.contracts)) {
    const c = st.contracts[id]!;
    if (c.status !== "active" || !c.draft.registered) continue;
    for (const cl of c.draft.clauses) {
      const a = cl.action;
      const rt = c.clauseState[cl.id]!;
      if (a.kind !== "pay" || rt.status !== "waiting") continue;
      if (a.from !== entity && a.to !== entity) continue;
      const t = cl.trigger;
      const quarters: number[] = [];
      if (t.kind === "at_quarter" && t.n >= q) quarters.push(t.n);
      if (t.kind === "every_quarter") for (let k = Math.max(q, t.from); k <= t.to; k++) if (rt.lastFiredQuarter !== k) quarters.push(k);
      for (const qq of quarters) {
        const n = qq - q;
        if (a.to === entity && !bankrupt(a.from)) {
          const spread = RATING_SPREAD_BP[host.rating(state, a.from)];
          if (spread !== null) v += discount(a.cents, base + spread, n);
        }
        if (a.from === entity) v -= discount(a.cents, base, n);
      }
    }
  }
  return v;
}
