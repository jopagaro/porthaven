/**
 * The contracts module's share of net worth (ECONOMY_MATH §11):
 * - escrowed cash collateral and court bonds the entity will get back;
 * - contract loans: principal + arrears + accrued interest (creditor +, debtor −);
 * - options at intrinsic value at P_ref (holder +, writer −);
 * - judgment debts and penalty liens at face (creditor +, debtor −);
 * - scheduled contract payments (at_quarter / every_quarter pay clauses of registered
 *   contracts): receivables discounted at base + the payer's rating spread, payables at
 *   the base rate (never your own spread, §11).
 * Pledged deeds, shares and bonds stay with their owner and are priced by their own modules.
 */
import { detPowInt } from "../../math/det";
import type { Cents } from "../../math/money";
import type { EntityId, GameState } from "../../core/types";
import { contractsPositions, cs } from "./assets";
import { getHost, RATING_SPREAD_BP } from "./host";
import { loanValue, optionValue } from "./loans";

type Rd = Readonly<GameState>;

/** τ (ECONOMY_MATH §3), as core/turn computes it. */
export function tauOf(state: Rd): number {
  const active = state.seats.filter((s) => s.status === "active").length;
  const per = state.clock.roundsPerQuarter * Math.max(1, active);
  return Math.min(state.clock.turnsThisQuarter / per, (per - 1) / per);
}

function discount(cents: Cents, bp: number, quarters: number): number {
  return quarters <= 0 ? cents : cents * detPowInt(1 + bp / 40000, -quarters);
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
  for (const p of contractsPositions(state)) {
    if (p.creditor !== entity && p.debtor !== entity) continue;
    let x = 0;
    if (p.kind === "contract_loan") x = loanValue(state as GameState, p, tau);
    else if (p.kind === "option") x = optionValue(state as GameState, p);
    else if (p.kind === "judgment" || p.kind === "lien") x = p.principal;
    if (p.creditor === entity) v += x;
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
        if (a.to === entity) {
          const spread = RATING_SPREAD_BP[host.rating(state, a.from)];
          if (spread !== null) v += discount(a.cents, base + spread, n);
        }
        if (a.from === entity) v -= discount(a.cents, base, n);
      }
    }
  }
  return v;
}
