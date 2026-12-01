/**
 * Valuation on the liquidation basis (ECONOMY_MATH §11) and the balance sheet the
 * credit score uses (§6.1).
 *
 * - `liquidationNetWorth(modules, state, entity)` is the core-callable net worth:
 *   cash + every module's netWorthContribution (each module prices what it owns).
 * - `creditBalanceSheet(state, entity)` values everything straight from the shared
 *   tables (lots, share and bond registries, positions), so the credit score works
 *   the same whatever the other modules implement.
 */
import { fillOrder } from "../../finance/finance";
import { roundHalfEven, type Cents } from "../../math/money";
import { netWorthWith } from "../../core/networth";
import type { EngineModule } from "../../core/module";
import type { EntityId, GameState, ModuleName } from "../../core/types";
import { isVisibleDebt, owedNow } from "./common";
import { JOBBER_COMMISSION, JOBBER_HALF_SPREAD } from "./constants";
import { listPrice, lviMillis, refPriceCents } from "./readers";

/** Assessed value = (list + build spend) × LVI (ECONOMY_MATH §10.3), cents. */
export function assessedValue(state: Readonly<GameState>, sq: number): Cents {
  const lot = state.lots[sq]!;
  return roundHalfEven(((listPrice(sq) + lot.buildSpend) * lviMillis(state, sq)) / 1000);
}

/** Market value of a block at P_ref, no impact. */
export function shareMarketValue(state: Readonly<GameState>, ticker: string, qty: number): Cents {
  return roundHalfEven(refPriceCents(state, ticker) * qty);
}

/**
 * Liquidation value of selling `qty` shares into the jobber at P_ref, with impact,
 * after spread and commission (ECONOMY_MATH §8.5, §11). Never negative.
 */
export function shareLiquidationValue(state: Readonly<GameState>, ticker: string, qty: number): Cents {
  if (qty <= 0) return 0;
  const mid = refPriceCents(state, ticker);
  const float = state.shares.outstanding[ticker] ?? 0;
  if (mid <= 0 || float <= 0) return 0;
  const fill = fillOrder({ midCents: mid, qty: -qty, float, halfSpread: JOBBER_HALF_SPREAD, commission: JOBBER_COMMISSION });
  return Math.max(0, fill.cashDelta);
}

export interface BalanceSheet {
  cash: Cents;
  deeds: Cents;
  shares: Cents;
  bonds: Cents;
  receivables: Cents;
  /** Liquidation-basis assets before liabilities (ECONOMY_MATH §6.1). */
  assets: Cents;
  /** Visible debt: loans + arrears + accrued, own bonds at face, other positions' principal, negative cash. */
  debt: Cents;
  /** Harbourmaster debt not yet found by an audit (off the score, on net worth). */
  hiddenDebt: Cents;
  /** Harbourmaster's "visible assets": cash + list value of deeds + market value of shares (GAME_DESIGN §7.1). */
  visibleAssets: Cents;
}

export function creditBalanceSheet(state: Readonly<GameState>, entity: EntityId): BalanceSheet {
  const rawCash = state.ledger.cash[entity] ?? 0;
  const cash = Math.max(0, rawCash);
  let debt = rawCash < 0 ? -rawCash : 0;
  let hiddenDebt = 0;

  let deeds = 0;
  let deedList = 0;
  for (const lot of state.lots) {
    if (lot.owner !== entity) continue;
    deeds += assessedValue(state, lot.square);
    deedList += listPrice(lot.square);
  }

  let shares = 0;
  let shareMkt = 0;
  const book = state.shares.holdings[entity] ?? {};
  for (const t of Object.keys(book).sort()) {
    const q = book[t]!;
    if (q > 0) {
      shares += shareLiquidationValue(state, t, q);
      shareMkt += shareMarketValue(state, t, q);
    } else if (q < 0) {
      debt += shareMarketValue(state, t, -q);
    }
  }

  let bonds = 0;
  const bbook = state.bonds.holdings[entity] ?? {};
  for (const id of Object.keys(bbook).sort()) {
    const issue = state.bonds.issues[id];
    if (!issue || issue.issuer === entity) continue;
    bonds += issue.faceCents * bbook[id]!;
  }
  for (const id of Object.keys(state.bonds.issues).sort()) {
    const issue = state.bonds.issues[id]!;
    if (issue.issuer !== entity || issue.status === "matured") continue;
    const own = bbook[id] ?? 0;
    debt += issue.faceCents * Math.max(0, issue.unitsOutstanding - own);
  }

  let receivables = 0;
  for (const id of Object.keys(state.positions).sort()) {
    const p = state.positions[id]!;
    if (p.status !== "open") continue;
    const amount = p.module === "banking" ? owedNow(state, p) : Math.max(0, p.principal);
    if (p.creditor === entity) receivables += amount;
    // Edition 3: an unpaid landing fee still held in escrow is already counted in the debtor's negative cash.
    const escrowed = (p.terms as Record<string, unknown>)["escrowCents"];
    if (p.debtor === entity && p.module === "property" && typeof escrowed === "number" && escrowed > 0) {
      debt += Math.max(0, amount - escrowed);
      continue;
    }
    if (p.debtor === entity) {
      if (p.module === "banking" && !isVisibleDebt(p)) hiddenDebt += amount;
      else debt += amount;
    }
  }

  const assets = cash + deeds + shares + bonds + receivables;
  return {
    cash,
    deeds,
    shares,
    bonds,
    receivables,
    assets,
    debt,
    hiddenDebt,
    visibleAssets: cash + deedList + shareMkt,
  };
}

/** Banking's own net-worth contribution: every banking position, + for the creditor and − for the debtor. */
export function bankingNetWorthContribution(state: Readonly<GameState>, entity: EntityId): Cents {
  let v = 0;
  for (const id of Object.keys(state.positions)) {
    const p = state.positions[id]!;
    if (p.module !== "banking" || p.status !== "open") continue;
    if (p.creditor !== entity && p.debtor !== entity) continue;
    const owed = owedNow(state, p);
    if (p.creditor === entity) v += owed;
    if (p.debtor === entity) v -= owed;
  }
  return v;
}

/** Net worth on the liquidation basis: cash + Σ module contributions (ECONOMY_MATH §11). */
export function liquidationNetWorth(
  modules: readonly EngineModule<ModuleName>[],
  state: Readonly<GameState>,
  entity: EntityId,
): Cents {
  return netWorthWith(modules, state, entity);
}

/** Net worth broken down by source, for "show working" cards. */
export function netWorthBreakdown(
  modules: readonly EngineModule<ModuleName>[],
  state: Readonly<GameState>,
  entity: EntityId,
): { cash: Cents; byModule: Record<string, Cents>; total: Cents } {
  const cash = state.ledger.cash[entity] ?? 0;
  const byModule: Record<string, Cents> = {};
  let total = cash;
  for (const m of modules) {
    if (!m.netWorthContribution) continue;
    const c = roundHalfEven(m.netWorthContribution(state, entity));
    byModule[m.name] = c;
    total += c;
  }
  return { cash, byModule, total };
}

/** Value of a pledged/held block for margin purposes: P_ref × min(pledged, held). */
export function marginCollateralValue(state: Readonly<GameState>, debtor: EntityId, ticker: string, pledged: number): Cents {
  const held = state.shares.holdings[debtor]?.[ticker] ?? 0;
  return shareMarketValue(state, ticker, Math.max(0, Math.min(pledged, held)));
}

