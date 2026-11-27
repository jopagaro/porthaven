/**
 * Engine invariants (ECONOMY_MATH §2.2, §13): M (cash sums to zero), S (shares),
 * B (bonds), L (loans are single well-formed positions), integer cents, no non-finite numbers anywhere in state.
 * The reducer checks these after every action unless told not to.
 */
import { fail } from "./errors";
import { sumCash } from "./ledger";
import type { GameState } from "./types";

export function checkInvariants(state: GameState): string[] {
  const errs: string[] = [];

  // M
  for (const id of Object.keys(state.ledger.cash)) {
    const c = state.ledger.cash[id]!;
    if (!Number.isSafeInteger(c)) errs.push(`cash of ${id} is not integer cents: ${c}`);
  }
  const m = sumCash(state);
  if (m !== 0) errs.push(`invariant M: Σ cash = ${m}, expected 0`);

  // S
  const held: Record<string, number> = {};
  for (const e of Object.keys(state.shares.holdings)) {
    const book = state.shares.holdings[e]!;
    for (const t of Object.keys(book)) {
      const q = book[t]!;
      if (!Number.isSafeInteger(q)) errs.push(`holding ${e}/${t} not an integer: ${q}`);
      held[t] = (held[t] ?? 0) + q;
    }
  }
  for (const t of Object.keys(state.shares.outstanding)) {
    if ((held[t] ?? 0) !== state.shares.outstanding[t]) errs.push(`invariant S: ${t} held ${held[t] ?? 0} ≠ outstanding ${state.shares.outstanding[t]}`);
  }
  for (const t of Object.keys(held)) if (state.shares.outstanding[t] === undefined) errs.push(`invariant S: holdings of unlisted ${t}`);

  // B
  const units: Record<string, number> = {};
  for (const e of Object.keys(state.bonds.holdings)) {
    const book = state.bonds.holdings[e]!;
    for (const b of Object.keys(book)) units[b] = (units[b] ?? 0) + book[b]!;
  }
  for (const b of Object.keys(state.bonds.issues)) {
    const out = state.bonds.issues[b]!.unitsOutstanding;
    if ((units[b] ?? 0) !== out) errs.push(`invariant B: ${b} held ${units[b] ?? 0} ≠ outstanding ${out}`);
  }
  for (const b of Object.keys(units)) if (!state.bonds.issues[b]) errs.push(`invariant B: holdings of unknown bond ${b}`);

  // L: every loan is one Position object referenced by both sides, so the
  // lender's receivable and the borrower's liability are the same number by
  // construction. Check that each position is well formed: a known creditor
  // and debtor (both with cash accounts), distinct, and a non-negative
  // integer principal keyed by its own id.
  for (const id of Object.keys(state.positions)) {
    const p = state.positions[id]!;
    if (p.id !== id) errs.push(`invariant L: position keyed ${id} has id ${p.id}`);
    if (!Number.isSafeInteger(p.principal)) errs.push(`position ${id} principal not integer cents: ${p.principal}`);
    else if (p.principal < 0) errs.push(`invariant L: position ${id} principal negative: ${p.principal}`);
    if (p.creditor === p.debtor) errs.push(`invariant L: position ${id} owed by ${p.debtor} to itself`);
    if (!Object.prototype.hasOwnProperty.call(state.ledger.cash, p.creditor)) errs.push(`invariant L: position ${id} creditor ${p.creditor} unknown`);
    if (!Object.prototype.hasOwnProperty.call(state.ledger.cash, p.debtor)) errs.push(`invariant L: position ${id} debtor ${p.debtor} unknown`);
  }
  for (const l of state.lots) {
    if (!Number.isInteger(l.level) || l.level < 0 || l.level > 4) errs.push(`lot ${l.square} bad level ${l.level}`);
    if (!Number.isSafeInteger(l.buildSpend)) errs.push(`lot ${l.square} buildSpend not integer cents`);
  }
  for (const s of state.seats) {
    if (!Number.isInteger(s.position) || s.position < 0 || s.position > 39) errs.push(`seat ${s.id} bad position ${s.position}`);
  }

  // No NaN / Infinity anywhere (state must serialise losslessly).
  const walk = (v: unknown, path: string): void => {
    if (typeof v === "number") {
      if (!Number.isFinite(v)) errs.push(`non-finite number at ${path}`);
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === "object") for (const k of Object.keys(v)) walk((v as Record<string, unknown>)[k], `${path}.${k}`);
    else if (v === undefined) errs.push(`undefined at ${path}`);
  };
  walk(state, "state");

  return errs;
}

export function assertInvariants(state: GameState): void {
  const errs = checkInvariants(state);
  if (errs.length) fail("INVARIANT_VIOLATION", errs.join("; "), { errors: errs });
}
