/**
 * The bourse's net-worth contribution (ECONOMY_MATH §11): shares at liquidation
 * value at P_ref (with impact, after spread and commission), bonds held at the
 * dealer bid + accrued, own bonds at −(face + accrued), and every bourse-owned
 * position for both sides (margin loans, shorts, company loans, MBP refinancing,
 * bond-default claims), plus tender-offer escrow due back to the bidder.
 */
import type { EntityId, GameState } from "../../core/types";
import { bondAssets, bondLiabilities } from "./bonds";
import { bourseOf, companyOf, liquidationValue, replacementCost, selfPermanentImpact } from "./market";

export function shareAssets(state: Readonly<GameState>, entity: EntityId): number {
  const book = state.shares.holdings[entity];
  if (!book) return 0;
  let v = 0;
  for (const t of Object.keys(book)) {
    const q = book[t]!;
    // A long is valued without the price rise its holder's own buys caused this quarter.
    if (q > 0 && companyOf(state, t)) v += liquidationValue(state, t, q, -Math.max(0, selfPermanentImpact(state, entity, t)));
  }
  return v;
}

export function positionValue(state: Readonly<GameState>, entity: EntityId): number {
  let v = 0;
  for (const p of Object.values(state.positions)) {
    if (p.module !== "bourse" || p.status !== "open") continue;
    const isC = p.creditor === entity;
    const isD = p.debtor === entity;
    if (!isC && !isD) continue;
    switch (p.kind) {
      case "short":
        // The short seller: collateral due back minus the cost of buying the shares back.
        // …and a short without the fall its seller's own sales caused this quarter.
        if (isD) {
          const tk = String(p.terms.ticker);
          v += Number(p.terms.collateralCents) - replacementCost(state, tk, Number(p.terms.qty), -Math.min(0, selfPermanentImpact(state, entity, tk)));
        }
        break;
      default:
        if (isC) v += p.principal;
        if (isD) v -= p.principal;
    }
  }
  return v;
}

export function escrowDue(state: Readonly<GameState>, entity: EntityId): number {
  let v = 0;
  for (const o of Object.values(bourseOf(state).offers ?? {})) if (o.bidder === entity) v += o.escrowCents;
  return v;
}

export function bourseNetWorth(state: Readonly<GameState>, entity: EntityId): number {
  if (!bourseOf(state)?.companies) return 0;
  return shareAssets(state, entity) + bondAssets(state, entity) - bondLiabilities(state, entity) + positionValue(state, entity) + escrowDue(state, entity);
}
