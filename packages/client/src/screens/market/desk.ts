/**
 * The player's own figures on a Docket line (Book Chapter III): a bid's price, a tender's shares, a ward's float, a
 * bond issue's units and term, a margin repayment's amount. Each builder takes the Docket's own line (pre-filled with
 * the engine's figure) and returns it with the player's figure in its action, its label and its cost; the engine
 * judges the action when it is sent and refuses it with its reason. What a line costs or raises is the engine's own
 * reader (issueTerms), or plain arithmetic on the figures (price × shares). No rule is computed here.
 *
 * Also the lines the Boardroom shows for a company or an offer: the squeeze-out, rumours and reports (the press and the
 * Commission), and the defender's three defences against a bid.
 */
import type { DocketItem, GameState, SeatId } from "@lien/engine";
import { issueTerms } from "@lien/engine/src/modules/bourse/bonds";
import { couponText, pctOf } from "./facts";
import { F, F2 } from "./ui";

type A = Record<string, unknown>;
const act = (d: DocketItem): A => d.action as unknown as A;
const withAction = (d: DocketItem, patch: A, label: string, hint: string | undefined, cost: number | undefined): DocketItem => {
  const { cost: _c, ...rest } = d;
  const out: DocketItem = { ...rest, action: { ...act(d), ...patch } as unknown as DocketItem["action"], label };
  if (hint !== undefined) out.hint = hint;
  if (cost !== undefined && cost > 0) out.cost = cost;
  return out;
};

/** A figure kept within [lo, hi]; a missing or non-finite one takes the default. */
export function clampTo(n: number | undefined, lo: number, hi: number, dflt: number): number {
  if (typeof n !== "number" || !Number.isFinite(n)) return Math.max(lo, Math.min(hi, dflt));
  return Math.max(lo, Math.min(hi, n));
}

// ------------------------------------------------------------------ takeovers

/** The price steps of a bid, cents: ƒ0.50 for a hundred-share company (edition 3), ƒ1 before. */
export const bidStep = (e3: boolean): number => (e3 ? 50 : 100);

/** The most a share a bid may offer with the cash in hand (its escrow is price × shares), never below the Docket's price. */
export function bidMax(d: DocketItem, cash: number): number {
  const a = act(d);
  const qty = Number(a.qty) || 1;
  return Math.max(Number(a.priceCents) || 0, Math.floor(cash / qty));
}

/** A bid for control at the player's price (≥ the Docket's, which is the least the engine takes): escrow = price × shares. */
export function bidAt(d: DocketItem, priceCents: number, refCents: number): DocketItem {
  const a = act(d);
  const qty = Number(a.qty) || 0;
  const t = String(a.ticker ?? "");
  const prem = refCents > 0 ? ` That is ${pctOf(priceCents / refCents - 1, 1)} on today's price (${F2(refCents)}).` : "";
  return withAction(d, { priceCents }, `Bid ${F2(priceCents)} for ${qty} ${t}`, `${F2(priceCents)} a share for ${qty} shares: ${F(priceCents * qty)} held in escrow.${prem} ${d.hint ?? ""}`.trim(), priceCents * qty);
}

/** A tender of some of the free shares (the Docket's line tenders all of them). */
export function tenderAt(d: DocketItem, qty: number): DocketItem {
  return withAction(d, { qty }, `Tender ${qty}`, d.hint, undefined);
}

/** The defender's lines against an offer: the poison pill (by company), the injunction and the white knight (by offer). */
export function defenceLines(docket: DocketItem[], o: { id: string; ticker: string }): DocketItem[] {
  return docket.filter((d) => {
    const a = act(d);
    if (d.action.type === "bourse/poisonPill") return a.ticker === o.ticker;
    return (d.action.type === "bourse/injunction" || d.action.type === "bourse/inviteWhiteKnight") && a.offer === o.id;
  });
}

/** A company's own lines in the Boardroom beyond the Chair's desk: the squeeze-out, rumours and reports on it. */
export function companyLines(docket: DocketItem[], ticker: string, types: string[]): DocketItem[] {
  return docket.filter((d) => types.includes(d.action.type) && act(d).ticker === ticker);
}

/** A rumour's key: the direction alone (FACTS ONLY: its odds are not printed). */
export const rumourLabel = (d: DocketItem): string => (Number(act(d).direction) > 0 ? "Plant a bullish rumour" : "Plant a bearish rumour");

// ------------------------------------------------------------------ floating a ward

/** The floats the sheet offers, bp of the shares (the engine takes 20%–100%; the Docket's line floats 49%). */
export const FLOATS: readonly number[] = [2000, 3500, 4900, 7500, 10000];

export function ipoAt(d: DocketItem, floatBp: number): DocketItem {
  const t = String(act(d).ticker ?? "");
  return withAction(d, { floatBp }, `Float ${floatBp / 100}% of ${t}`, d.hint, d.cost);
}

// ------------------------------------------------------------------ bonds of your own

/** The terms a bond issue may run, quarters (the engine takes 4–16; the Docket's line runs 8). */
export const ISSUE_TERMS: readonly number[] = [4, 8, 12, 16];

/** An issue of `units` × ƒ100 for `quarters`: the coupon and what it raises are the engine's own terms (issueTerms). */
export function issueAt(st: GameState, seat: SeatId, d: DocketItem, units: number, quarters: number): DocketItem {
  const a = act(d);
  const issuer = typeof a.issuer === "string" ? a.issuer : seat;
  let label = `Issue ${units} × ƒ100 bonds, ${quarters} quarters`;
  let hint = d.hint;
  try {
    const t = issueTerms(st, issuer, quarters, units);
    const coupons = Math.round((units * 10000 * t.couponBp) / 40000);
    label = typeof a.issuer === "string" ? `Issue ${units} ${issuer} bonds, ${quarters} quarters at ${couponText(t.couponBp)}` : `Issue ${units} × ƒ100 bonds, ${quarters} quarters at ${couponText(t.couponBp)}`;
    hint =
      typeof a.issuer === "string"
        ? `Raises ${F(t.proceeds)} for ${issuer} after the ${t.fee ? "2% fee" : "issue"}; coupons ${F2(coupons)} a quarter; repaid at the end of the term.`
        : `Raises ${F(t.proceeds)} after the 2% fee; coupons ${F2(coupons)} a quarter; repaid at the end of the term.`;
  } catch {
    /* the Docket's own words stand */
  }
  return withAction(d, { units, quarters }, label, hint, undefined);
}

// ------------------------------------------------------------------ margin

/** A margin repayment of `cents` (the Docket's line repays all it can). */
export function repayAt(d: DocketItem, cents: number): DocketItem {
  const t = String(act(d).ticker ?? "");
  return withAction(d, { cents }, `Repay ${F2(cents)} of the ${t} margin loan`, d.hint, cents);
}
