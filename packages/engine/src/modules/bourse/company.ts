/**
 * Company profit and loss and valuation (ECONOMY_MATH §8.1–8.3, §8.11).
 * Pure functions of state: the quarter-end handler posts the results.
 */
import { roundHalfEven, type Cents } from "../../math/money";
import type { GameState, Ticker } from "../../core/types";
import { positionsOf } from "../../core/tables";
import {
  COMPANY_LOAN_SPREAD_BP,
  COMPANY_PARAMS,
  CORPORATE_TAX,
  MIN_FAIR_CENTS,
  PE_FLOOR_YIELD,
  PE_UTIL_FLOOR_YIELD,
  PGZ_PER_BIG_MOVER,
  PGZ_PER_SCANDAL,
  PHASE_PARAMS,
  PTC_PER_TRAM_LANDING,
  RATING_SPREAD_BP,
  UTIL_ERP,
  UTIL_G,
  growthOf,
  type CyclicalParams,
  type Phase,
  type UtilityParams,
} from "./params";
import { assessedValue, buildingCount, macroView, publicWorksFlows, totalBuildSpend, wardLvi, wardStreets } from "./readers";
import { bourseOf, mustCompany, outstanding } from "./market";
import {
  politicsEarningsMult,
  politicsExpectedTariff,
  politicsLevyBp,
  politicsPublicWorks,
  politicsTariff,
  politicsUsageMult,
  visibleScandals,
} from "./integration";
import type { CompanyState } from "./state";
import { leverEarnings } from "../politics";
import { E3_PE_CAP_YIELD, E3_PE_FLOOR_YIELD, companyReserve, e3, minFairCents, pnlScale } from "./edition3";

// ------------------------------------------------------------------ P/E (§8.3, §8.11)

/**
 * Cyclical P/E from the base rate and the phase. `banded` (edition 3, M1 rule 7) holds it in the
 * 7–16 band; before edition 3 only the 3% earnings-yield floor applies (P/E ≤ 33).
 */
export function peCyclical(baseBp: number, phase: Phase, banded = false): number {
  const p = PHASE_PARAMS[phase];
  const y = baseBp / 10000 + p.erpBp / 10000 - growthOf(phase);
  if (banded) return 1 / Math.min(E3_PE_CAP_YIELD, Math.max(E3_PE_FLOOR_YIELD, y));
  return 1 / Math.max(PE_FLOOR_YIELD, y);
}

export function peUtility(baseBp: number): number {
  return 1 / Math.max(PE_UTIL_FLOOR_YIELD, baseBp / 10000 + UTIL_ERP - UTIL_G);
}

export function peOf(state: Readonly<GameState>, c: CompanyState): number {
  const m = macroView(state);
  return c.model === "utility" ? peUtility(m.baseBp) : peCyclical(m.baseBp, m.phase, e3(state));
}

// ------------------------------------------------------------------ P&L inputs

export interface PnlInputs {
  B: number;
  phase: Phase;
  baseBp: number;
  tradeFactor: number;
  quarterOfYear: number;
}

export function pnlInputs(state: Readonly<GameState>): PnlInputs {
  const m = macroView(state);
  return { B: buildingCount(state), phase: m.phase, baseBp: m.baseBp, tradeFactor: m.tradeFactor, quarterOfYear: state.clock.quarterOfYear };
}

/** One quarter's P&L in cents (real numbers until posting). */
export interface Pnl {
  /** Revenue posted Economy → company. */
  revenueCash: number;
  /** Revenue recognised but already received or not cash (MBP's interest margin and fees, net of defaults). */
  revenueNoncash: number;
  costs: number;
  interest: number;
  ebt: number;
}

/** MBP's linked term: Σ loanBalance × spread / 4 − 0.5 × principal newly defaulted (+ fees, counted separately). */
export function mbpLinked(state: Readonly<GameState>): { margin: number; defaulted: number; newDefaults: string[] } {
  const base = macroView(state).baseBp;
  let margin = 0;
  for (const p of positionsOf(state as GameState, "MBP", "creditor")) {
    if (p.kind === "short") continue;
    const t = p.terms;
    const spread =
      typeof t.spreadBp === "number" ? t.spreadBp : typeof t.rateBp === "number" ? t.rateBp - base : RATING_SPREAD_BP.BBB;
    margin += (p.principal * spread) / 40000;
  }
  const seen = new Set(bourseOf(state).defaultsSeen);
  let defaulted = 0;
  const newDefaults: string[] = [];
  for (const id of Object.keys(state.positions)) {
    const p = state.positions[id]!;
    if (p.creditor !== "MBP" || p.status !== "defaulted" || seen.has(id)) continue;
    defaulted += p.principal;
    newDefaults.push(id);
  }
  return { margin, defaulted, newDefaults };
}

/** Edition 3: the ward levy the company has received this quarter (0 before edition 3). */
export function wardLevyThisQuarter(state: Readonly<GameState>, ticker: Ticker): number {
  return bourseOf(state).counters.levy?.[ticker] ?? 0;
}

/** Interest on a company's bourse loans this quarter (base + spread). */
export function companyInterest(state: Readonly<GameState>, ticker: Ticker): number {
  const base = macroView(state).baseBp;
  let s = 0;
  for (const p of positionsOf(state as GameState, ticker, "debtor", { module: "bourse", kind: "companyLoan" }))
    s += (p.principal * (base + (typeof p.terms.spreadBp === "number" ? p.terms.spreadBp : COMPANY_LOAN_SPREAD_BP))) / 40000;
  return s;
}

function cyclicalPnl(state: Readonly<GameState>, c: CompanyState, prm: CyclicalParams, x: PnlInputs): Pnl {
  const b = bourseOf(state);
  const k = b.counters;
  const demand = PHASE_PARAMS[x.phase].demand;
  let revenueCash = 0;
  let revenueNoncash = 0;
  switch (c.ticker) {
    case "PTC":
      // Edition 3 (docs/MAYORALTY.md §4.3): the chair's free fares take no fare income this quarter.
      revenueCash = leverEarnings(state, "PTC").noFares ? 0 : prm.H * (1 + x.B / 60) * demand + PTC_PER_TRAM_LANDING * k.tramLandings;
      break;
    case "FSI": {
      const build = Math.max(0, totalBuildSpend(state) - k.buildSpendSnapshot);
      // Politics records each project's spend in its own book *and* delivers the same
      // spend here as `bourse/publicWorks`, so with politics running the counter is the
      // whole of it. Adding politics' book on top would count every project twice.
      const pol = politicsPublicWorks(state);
      const works = pol !== null || k.publicWorks > 0 ? k.publicWorks : publicWorksFlows(state);
      revenueCash = prm.H * demand + 0.6 * build + 0.4 * works;
      break;
    }
    case "HSL":
      revenueCash = prm.H * (0.8 + 0.2 * wardLvi(state, 1) + x.B / 200) * x.tradeFactor;
      break;
    case "MBP": {
      revenueCash = prm.H * (1 + x.B / 150) * demand;
      const l = mbpLinked(state);
      revenueNoncash = l.margin - 0.5 * l.defaulted + c.feesThisQuarter;
      break;
    }
    case "PGZ":
      revenueCash = prm.H * (1 + x.B / 100) * demand + PGZ_PER_SCANDAL * scandalStories(state) + PGZ_PER_BIG_MOVER * k.bigMovers;
      break;
    case "CHR": {
      const streets = [...wardStreets(7), ...wardStreets(8)];
      const lvi = (wardLvi(state, 7) + wardLvi(state, 8)) / 2;
      let assessed = 0;
      for (const sq of streets) assessed += assessedValue(state, sq);
      revenueCash = prm.H * lvi * demand + 0.04 * assessed;
      break;
    }
    default:
      revenueCash = prm.H * demand;
  }
  const revenue = revenueCash + revenueNoncash;
  const costs = prm.F + c.fixedCostAdj + prm.v * revenue;
  const interest = companyInterest(state, c.ticker);
  // Edition 3: the company is town-sized, every line but interest × 0.07 (its loans are its own).
  const sc = pnlScale(state);
  // The ward levy is cash already collected from the town's rents: it is not scaled and carries no costs.
  const lv = wardLevyThisQuarter(state, c.ticker);
  if (sc !== 1) return { revenueCash: revenueCash * sc + lv, revenueNoncash: revenueNoncash * sc, costs: costs * sc, interest, ebt: (revenue - costs) * sc + lv - interest };
  return { revenueCash: revenueCash + lv, revenueNoncash, costs, interest, ebt: revenue - costs + lv - interest };
}

/** Gazette scandal stories this quarter: reported stories, Commission inquiries and seats whose scandal is public. */
export function scandalStories(state: Readonly<GameState>): number {
  const b = bourseOf(state);
  const q = state.clock.quarter;
  const inquiries = b.inquiries.filter((i) => i.quarter === q).length;
  return b.counters.scandalStories + inquiries + visibleScandals(state);
}

export interface UtilityPolicy {
  tariff: number;
  expectedTariff: number;
  levyBp: number;
  usageMult: number;
}

/** The political terms a utility operates under: politics' when present, else the bourse's own record. */
export function utilityPolicy(state: Readonly<GameState>, c: CompanyState): UtilityPolicy {
  const tariff = politicsTariff(state, c.ticker) ?? c.tariffMilli / 1000;
  const expectedTariff = politicsExpectedTariff(state, c.ticker) ?? (c.expectedTariffMilli ?? c.tariffMilli) / 1000;
  const levyBp = politicsLevyBp(state, c.ticker) ?? (state.clock.quarter <= c.windfallLevyUntilQuarter ? c.windfallLevyBp : 0);
  const usageMult = politicsUsageMult(state, c.ticker) ?? c.usageMultMilli / 1000;
  return { tariff, expectedTariff, levyBp, usageMult };
}

/** Earnings multiplier from council bills (politics), e.g. Harbour Expansion lifts HSL 20%. */
export function billEarningsMult(state: Readonly<GameState>, ticker: Ticker): number {
  return politicsEarningsMult(state, ticker);
}

/** Utility revenue and costs at tariff T (§8.11): costs scale with usage, not tariff. */
export function utilityRevenueCosts(
  state: Readonly<GameState>,
  c: CompanyState,
  prm: UtilityParams,
  x: PnlInputs,
  tariff: number,
): { revenue: number; costs: number } {
  const U = (100 + 0.8 * x.B) * utilityPolicy(state, c).usageMult;
  const winter = prm.winter && x.quarterOfYear === 4;
  const revenue = tariff * prm.k * 100 * U * PHASE_PARAMS[x.phase].demandUtil * (winter ? 1.5 : 1);
  const costs = (prm.F + c.fixedCostAdj + prm.v * prm.k * 100 * U) * (winter ? 1.2 : 1);
  const k = pnlScale(state);
  if (k !== 1) return { revenue: revenue * k, costs: costs * k };
  return { revenue, costs };
}

function utilityPnl(state: Readonly<GameState>, c: CompanyState, prm: UtilityParams, x: PnlInputs): Pnl {
  const { revenue, costs } = utilityRevenueCosts(state, c, prm, x, utilityPolicy(state, c).tariff);
  const interest = companyInterest(state, c.ticker);
  const lv = wardLevyThisQuarter(state, c.ticker);
  return { revenueCash: revenue + lv, revenueNoncash: 0, costs, interest, ebt: revenue + lv - costs - interest };
}

function ipoPnl(state: Readonly<GameState>, c: CompanyState): Pnl {
  const cash = state.ledger.cash[c.ticker] ?? 0;
  const operating = cash - c.cashSnapshot - c.nonOperating;
  const interest = companyInterest(state, c.ticker);
  // Rents and land tax already moved the company's cash: nothing to post but interest and tax.
  return { revenueCash: 0, revenueNoncash: operating, costs: 0, interest, ebt: operating - interest };
}

export function quarterPnl(state: Readonly<GameState>, ticker: Ticker, x: PnlInputs = pnlInputs(state)): Pnl {
  const c = mustCompany(state, ticker);
  if (c.model === "ipo") return ipoPnl(state, c);
  const prm = COMPANY_PARAMS[ticker];
  if (!prm) return ipoPnl(state, c);
  return withLevers(state, ticker, prm.model === "utility" ? utilityPnl(state, c, prm, x) : cyclicalPnl(state, c, prm, x));
}

/**
 * Edition 3 (docs/MAYORALTY.md §2.7, §4.3; politics' chairs' levers): a company whose men struck
 * after a lock-out earns nothing this quarter; MBP's underwriting fees are earned after the scale.
 * Before edition 3 politics has no levers and this returns `p` unchanged.
 */
function withLevers(state: Readonly<GameState>, ticker: Ticker, p: Pnl): Pnl {
  const l = leverEarnings(state, ticker);
  if (l.struck) return { revenueCash: 0, revenueNoncash: 0, costs: 0, interest: p.interest, ebt: -p.interest };
  if (l.feeCents > 0) return { ...p, revenueCash: p.revenueCash + l.feeCents, ebt: p.ebt + l.feeCents };
  return p;
}

/** Tax 20% × max(0, EBT − lossCarryForward) and the new carry-forward. */
export function corporateTax(ebt: number, lossCF: Cents): { tax: Cents; lossCF: Cents } {
  const e = roundHalfEven(ebt);
  if (e <= 0) return { tax: 0, lossCF: lossCF - e };
  const used = Math.min(lossCF, e);
  return { tax: roundHalfEven(CORPORATE_TAX * (e - used)), lossCF: lossCF - used };
}

// ------------------------------------------------------------------ Valuation (§8.3, §8.11)

/** Trailing 4-quarter average quarterly EPS, cents per share. */
export function trailingEps(state: Readonly<GameState>, c: CompanyState): number {
  const h = c.earningsHist;
  if (h.length === 0) return 0;
  let s = 0;
  for (const e of h) s += e;
  return s / h.length / Math.max(1, outstanding(state, c.ticker));
}

/** fairValue = max(ƒ1, 4 × EPS_4q × PE); utilities price the expected tariff forward. Cents (real). */
export function fairValueCents(state: Readonly<GameState>, ticker: Ticker): number {
  const c = mustCompany(state, ticker);
  let eps = trailingEps(state, c);
  const prm = COMPANY_PARAMS[ticker];
  const pol = c.model === "utility" ? utilityPolicy(state, c) : null;
  if (pol && prm?.model === "utility" && pol.expectedTariff !== pol.tariff) {
    const x = { ...pnlInputs(state), quarterOfYear: 1 };
    const now = utilityRevenueCosts(state, c, prm, x, pol.tariff);
    const exp = utilityRevenueCosts(state, c, prm, x, pol.expectedTariff);
    const keep = 1 - CORPORATE_TAX - pol.levyBp / 10000;
    eps += ((exp.revenue - now.revenue) * keep) / Math.max(1, outstanding(state, ticker));
  }
  if (e3(state)) return Math.max(minFairCents(state), 4 * eps * peOf(state, c) + netCashPerShare(state, ticker));
  return Math.max(MIN_FAIR_CENTS, 4 * eps * peOf(state, c));
}

/**
 * Edition 3 (M1 rule 7): the company's spare cash, cash − the reserve − its own loans + what its
 * Chair owes it, never below 0. Cents.
 */
export function companySpareCash(state: Readonly<GameState>, ticker: Ticker): number {
  let loans = 0;
  for (const p of positionsOf(state as GameState, ticker, "debtor", { module: "bourse", kind: "companyLoan" })) loans += p.principal;
  let lent = 0;
  for (const p of positionsOf(state as GameState, ticker, "creditor", { module: "bourse", kind: "chairLoan" })) if (p.status === "open") lent += p.principal;
  return Math.max(0, (state.ledger.cash[ticker] ?? 0) - companyReserve(state) - loans + lent);
}

/** Edition 3: a share's slice of the company's spare cash (IPO companies excluded: their cash is rent). Cents. */
export function netCashPerShare(state: Readonly<GameState>, ticker: Ticker): number {
  const c = mustCompany(state, ticker);
  if (c.model === "ipo") return 0;
  return companySpareCash(state, ticker) / Math.max(1, outstanding(state, ticker));
}

/**
 * Seed for the trailing-earnings history: the quarterly E at which fair value equals
 * the listing price (§8.2: H is solved so this holds at game start, with the linked
 * terms at their expected values, e.g. 1.6 tram landings a quarter for PTC).
 * Edition 3: fair value also counts a share's net cash, so earnings are solved for the listing
 * price less that cash (or listings would open below fair value and drift up).
 */
export function calibratedEarnings(state: Readonly<GameState>, ticker: Ticker): Cents {
  const c = mustCompany(state, ticker);
  const target = e3(state) ? Math.max(0, c.listingPriceCents - netCashPerShare(state, ticker)) : c.listingPriceCents;
  return roundHalfEven((target * Math.max(1, outstanding(state, ticker))) / (4 * peOf(state, c)));
}

/**
 * Fair value from one quarter's P&L at the given inputs (no trailing history): the
 * calibration view of ECONOMY_MATH §8.2 / §8.11. Cents (real).
 */
export function pnlFairValueCents(state: Readonly<GameState>, ticker: Ticker, x: PnlInputs = pnlInputs(state)): number {
  const c = mustCompany(state, ticker);
  const p = quarterPnl(state, ticker, x);
  const ebt = p.ebt;
  const levy = c.model === "utility" ? (utilityPolicy(state, c).levyBp * Math.max(0, ebt)) / 10000 : 0;
  const e = ebt - CORPORATE_TAX * Math.max(0, ebt) - levy;
  const m = macroView(state);
  const pe = c.model === "utility" ? peUtility(x.baseBp) : peCyclical(x.baseBp, x.phase ?? m.phase, e3(state));
  return Math.max(e3(state) ? minFairCents(state) : MIN_FAIR_CENTS, (4 * e * pe) / Math.max(1, outstanding(state, ticker)));
}
