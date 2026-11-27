/**
 * Credit score, rating, outlook, spreads, gating and capacity
 * (GAME_DESIGN §6.1, §6.3; ECONOMY_MATH §5.4, §6).
 */
import { roundHalfEven, type Cents } from "../../math/money";
import type { ModuleContext } from "../../core/module";
import type { EntityId, GameState, SeatId } from "../../core/types";
import { T, bankingPositions, bk, creditFile, isSeat, newCreditFile, owedNow } from "./common";
import {
  BOND_MARKET_MIN,
  CCC_MORTGAGE_EXTRA_BP,
  EX_BANKER_ADJ_BP,
  FRAUD_MARK_POINTS,
  FRAUD_MARK_QUARTERS,
  HM_CAPACITY_BP,
  HM_CAPACITY_MAX,
  JUDGMENT_POINTS,
  MARGIN_SPREAD_BP,
  MISSED_MARK_QUARTERS,
  MORTGAGE_SPREAD_BP,
  OUTLOOK_BAND_MILLI,
  RATINGS,
  RATING_FACTOR_PCT,
  RATING_MIN_SCORE_MILLI,
  RATING_EL_YR_BP,
  RATING_PD_QTR_BP,
  RATING_SPREAD_BP,
  REP_HIGH,
  REP_HIGH_ADJ_BP,
  REP_LOW,
  REP_LOW_ADJ_BP,
  SECURED_ONLY,
  START_REPUTATION,
  TERM_CAPACITY_BP,
} from "./constants";
import { baseRateBp, creditSpreadMultMilli, reputationOf } from "./readers";
import type { CreditFile, Rating } from "./state";
import { assessedValue, creditBalanceSheet } from "./valuation";

// ---------------------------------------------------------------- Rating arithmetic

/** 0 = AAA (best) … 7 = D (worst). */
export function ratingRank(r: Rating): number {
  return RATINGS.indexOf(r);
}

export function worseOf(a: Rating, b: Rating): Rating {
  return ratingRank(a) >= ratingRank(b) ? a : b;
}

export function atLeast(r: Rating, min: Rating): boolean {
  return ratingRank(r) <= ratingRank(min);
}

export function ratingForScore(scoreMilli: number): Rating {
  for (const r of ["AAA", "AA", "A", "BBB", "BB", "B", "CCC"] as const) if (scoreMilli >= RATING_MIN_SCORE_MILLI[r]) return r;
  return "D";
}

export function pdPerQuarterBp(r: Rating): number {
  return RATING_PD_QTR_BP[r];
}

// ---------------------------------------------------------------- The score (§6.3)

export interface ScoreInputs {
  assets: Cents;
  debt: Cents;
  /** Interest coverage; null = no interest due (counts as ≥ 3). */
  coverage: number | null;
  missed8q: number;
  reputation: number;
  judgments: number;
  fraudMarks: number;
}

/**
 * score = 40 × (1 − clamp(debt/assets, 0, 1)) + 25 × min(coverage/3, 1)
 *       + 20 × (1 − min(missed8q, 4)/4) + 10 × reputation/100 − 5 × judgments
 *       − 10 × fraud marks.  Returned × 1000, rounded half-even.
 */
export function scoreMilli(i: ScoreInputs): number {
  const ratio = i.assets > 0 ? Math.min(1, Math.max(0, i.debt / i.assets)) : i.debt > 0 ? 1 : 0;
  const cov = i.coverage === null ? 1 : Math.min(1, Math.max(0, i.coverage) / 3);
  const s =
    40 * (1 - ratio) +
    25 * cov +
    20 * (1 - Math.min(i.missed8q, 4) / 4) +
    (10 * i.reputation) / 100 -
    JUDGMENT_POINTS * i.judgments -
    FRAUD_MARK_POINTS * i.fraudMarks;
  return roundHalfEven(s * 1000);
}

export interface CreditScore extends ScoreInputs {
  scoreMilli: number;
  rating: Rating;
  hiddenDebt: Cents;
}

function marksWithin(marks: readonly number[], quarter: number, span: number): number {
  return marks.filter((q) => q > quarter - span).length;
}

export function unpaidJudgments(state: Readonly<GameState>, entity: EntityId, f: CreditFile): number {
  let n = Math.max(0, f.judgmentsRecorded);
  for (const id of Object.keys(state.positions)) {
    const p = state.positions[id]!;
    if (p.status === "open" && p.debtor === entity && p.seniority === "judgment") n += 1;
  }
  return n;
}

/**
 * Operating income for interest coverage: rent (and rent shares), tram and
 * utility fees, royalties, dividends, coupons and contract pay clauses. Loan
 * advances, escrow releases, sale proceeds and the like are not income.
 */
const INCOME_REASON = /^(property:(rent|tramFee|utilityFee|utilityRoyalty)|bourse:(dividend|coupon)|contracts:(pay|rentShare|optionPremium)|politics:.*royalt)/;

/** Coverage income from the core's per-entity flows (ledger.entityFlows). */
export function flowIncome(state: Readonly<GameState>, entity: EntityId): Cents | null {
  const flows = (state.ledger as unknown as { entityFlows?: Record<string, Record<string, unknown>> }).entityFlows;
  if (!flows || typeof flows !== "object") return null;
  const mine = flows[entity];
  if (!mine) return 0;
  let s = 0;
  for (const reason of Object.keys(mine)) {
    if (!INCOME_REASON.test(reason) || reason.startsWith("banking:")) continue;
    const v = mine[reason];
    if (typeof v === "number") s += Math.max(0, v);
    else if (v && typeof v === "object" && typeof (v as { in?: unknown }).in === "number") s += Math.max(0, (v as { in: number }).in);
  }
  return s;
}

/** The single score function used at quarter-end and on demand (ECONOMY_MATH §6.1). */
export function computeCreditScore(state: Readonly<GameState>, entity: EntityId): CreditScore {
  const f = bk(state).credit[entity] ?? newCreditFile(state, entity);
  const bs = creditBalanceSheet(state, entity);
  const due = f.interestDueHistory.reduce((a, b) => a + b, 0);
  const income = f.incomeHistory.reduce((a, b) => a + b, 0);
  const coverage = due <= 0 || f.incomeUnknown ? null : income / due;
  const inputs: ScoreInputs = {
    assets: bs.assets,
    debt: bs.debt,
    coverage,
    missed8q: marksWithin(f.missedMarks, state.clock.quarter, MISSED_MARK_QUARTERS),
    reputation: isSeat(entity) ? reputationOf(state, entity) : START_REPUTATION,
    judgments: unpaidJudgments(state, entity, f),
    fraudMarks: marksWithin(f.fraudMarks, state.clock.quarter, FRAUD_MARK_QUARTERS),
  };
  const s = scoreMilli(inputs);
  return { ...inputs, scoreMilli: s, rating: ratingForScore(s), hiddenDebt: bs.hiddenDebt };
}

export function inReceivership(state: Readonly<GameState>, entity: EntityId): boolean {
  return !!bk(state).receiverships[entity];
}

/** The published rating (receivership is D). */
export function currentRating(state: Readonly<GameState>, entity: EntityId): Rating {
  if (inReceivership(state, entity)) return "D";
  const f = bk(state).credit[entity];
  return f ? f.rating : newCreditFile(state, entity).rating;
}

/** Rating used to price and gate a new request: the worse of the published and the on-demand rating. */
export function effectiveRating(state: Readonly<GameState>, entity: EntityId): Rating {
  const pub = currentRating(state, entity);
  if (pub === "D") return "D";
  return worseOf(pub, computeCreditScore(state, entity).rating);
}

export function outlookFor(rating: Rating, score: number): "stable" | "negative" {
  if (rating === "D") return "stable";
  return score < RATING_MIN_SCORE_MILLI[rating] + OUTLOOK_BAND_MILLI ? "negative" : "stable";
}

/**
 * Recompute and publish a rating. On demand (missed payment, judgment, foreclosure,
 * ≥10% asset fall, a loan request): downgrades only. At quarter-end: downgrades at
 * once; upgrades need two consecutive quarter-ends at the higher grade.
 */
export function rerate(ctx: ModuleContext, entity: EntityId, reason: string, quarterEnd = false): Rating {
  const state = ctx.state;
  const f = creditFile(state, entity);
  const s = computeCreditScore(state, entity);
  const implied: Rating = inReceivership(state, entity) ? "D" : s.rating;
  const before = f.rating;
  let after = before;
  if (ratingRank(implied) > ratingRank(before)) after = implied;
  else if (quarterEnd && ratingRank(implied) < ratingRank(before)) {
    const last = f.lastQuarterEndRating;
    if (last !== null && ratingRank(last) < ratingRank(before)) after = worseOf(last, implied);
  }
  if (quarterEnd) f.lastQuarterEndRating = implied;
  f.rating = after;
  f.scoreMilli = s.scoreMilli;
  f.assetsAtScore = s.assets;
  f.judgmentsSeen = s.judgments;
  const outlook = outlookFor(after, s.scoreMilli);
  if (after !== before) ctx.emit({ type: "banking/ratingChanged", entity, from: before, to: after, scoreMilli: s.scoreMilli, reason });
  if (outlook !== f.outlook) {
    f.outlook = outlook;
    ctx.emit({ type: "banking/outlookChanged", entity, outlook, scoreMilli: s.scoreMilli });
  }
  return after;
}

// ---------------------------------------------------------------- Spreads and rates

function adjustmentsBp(state: Readonly<GameState>, entity: EntityId): number {
  if (!isSeat(entity)) return 0;
  let adj = 0;
  const rep = reputationOf(state, entity);
  if (rep >= REP_HIGH) adj += REP_HIGH_ADJ_BP;
  else if (rep <= REP_LOW) adj += REP_LOW_ADJ_BP;
  if (state.seats.find((s) => s.id === entity)?.background === "exBanker") adj += EX_BANKER_ADJ_BP;
  return adj;
}

/**
 * Rating spread × cycle multiplier + reputation / Ex-Banker adjustments, bp. null for D.
 * Floored at the grade's expected loss (ECONOMY_MATH §6.2: spreads must cover it).
 */
export function ratingSpreadBp(state: Readonly<GameState>, entity: EntityId, rating: Rating): number | null {
  const base = RATING_SPREAD_BP[rating];
  if (base === null) return null;
  return Math.max(RATING_EL_YR_BP[rating], roundHalfEven((base * creditSpreadMultMilli(state)) / 1000) + adjustmentsBp(state, entity));
}

/** Quote for a new MBP term loan: fixed b + spread(rating) × cycleMult (+ adjustments). */
export function termLoanQuote(state: Readonly<GameState>, entity: EntityId): { rating: Rating; baseBp: number; spreadBp: number; rateBp: number } | null {
  const rating = effectiveRating(state, entity);
  const spread = ratingSpreadBp(state, entity, rating);
  if (spread === null) return null;
  const base = baseRateBp(state);
  return { rating, baseBp: base, spreadBp: spread, rateBp: Math.max(0, base + spread) };
}

/** Mortgage margin over base: 200bp (+400bp for new mortgages at CCC) + adjustments. */
export function mortgageSpreadBp(state: Readonly<GameState>, entity: EntityId, rating: Rating): number {
  return MORTGAGE_SPREAD_BP + (rating === "CCC" ? CCC_MORTGAGE_EXTRA_BP : 0) + adjustmentsBp(state, entity);
}

export function marginSpreadBp(state: Readonly<GameState>, entity: EntityId): number {
  return MARGIN_SPREAD_BP + adjustmentsBp(state, entity);
}

// ---------------------------------------------------------------- Gating

export function bondMarketOpen(state: Readonly<GameState>, entity: EntityId): boolean {
  return atLeast(effectiveRating(state, entity), BOND_MARKET_MIN);
}

export function aiUnsecuredAllowed(state: Readonly<GameState>, entity: EntityId): boolean {
  return atLeast(effectiveRating(state, entity), BOND_MARKET_MIN);
}

export function mortgagesAllowed(state: Readonly<GameState>, entity: EntityId): boolean {
  return effectiveRating(state, entity) !== "D";
}

/** Squares pledged to an open banking term loan. */
export function pledgedSquares(state: Readonly<GameState>): Set<number> {
  const s = new Set<number>();
  for (const p of bankingPositions(state, { loan: "termLoan" })) for (const sq of T(p).pledged) s.add(sq);
  return s;
}

/** Deeds an entity may pledge: owned, unmortgaged, not already pledged, not under construction. */
export function unpledgedDeeds(state: Readonly<GameState>, entity: EntityId): number[] {
  const pledged = pledgedSquares(state);
  return state.lots.filter((l) => l.owner === entity && !l.mortgaged && !pledged.has(l.square)).map((l) => l.square);
}

export interface TermCapacity {
  rating: Rating;
  factorPct: number;
  securedOnly: boolean;
  /** Σ assessed value the capacity is computed on. */
  base: Cents;
  /** Existing MBP debt outside mortgages (term, margin and deficiency principal + arrears). */
  existing: Cents;
  capacity: Cents;
}

/**
 * MBP term-loan capacity = 40% × Σ assessed value of unpledged deeds × ratingFactor −
 * existing MBP debt (ECONOMY_MATH §5.4). At B and CCC lending is secured only,
 * so the base is the deeds pledged to this loan.
 */
export function termCapacity(state: Readonly<GameState>, entity: EntityId, pledge: readonly number[] = []): TermCapacity {
  const rating = effectiveRating(state, entity);
  const factorPct = RATING_FACTOR_PCT[rating];
  const securedOnly = (SECURED_ONLY as readonly string[]).includes(rating);
  const eligible = new Set(unpledgedDeeds(state, entity));
  const squares = securedOnly ? pledge.filter((sq) => eligible.has(sq)) : [...eligible];
  let base = 0;
  for (const sq of squares) base += assessedValue(state, sq);
  let existing = 0;
  // Mortgaged deeds are already outside the base, so mortgages are not deducted again; every
  // other MBP claim is (a foreclosure deficiency or margin loan must not leave the limit untouched).
  for (const p of bankingPositions(state, { debtor: entity, loan: ["termLoan", "deficiency", "marginLoan"] })) {
    if (p.creditor === "MBP") existing += p.principal + T(p).arrearsPrincipal;
  }
  const gross = roundHalfEven((base * TERM_CAPACITY_BP * factorPct) / (10000 * 100));
  return { rating, factorPct, securedOnly, base, existing, capacity: Math.max(0, gross - existing) };
}

/** Harbourmaster capacity = min(30% × visible assets, ƒ3,000) − what you already owe him. */
export function hmCapacity(state: Readonly<GameState>, seat: SeatId): Cents {
  const bs = creditBalanceSheet(state, seat);
  const cap = Math.min(roundHalfEven((bs.visibleAssets * HM_CAPACITY_BP) / 10000), HM_CAPACITY_MAX);
  let owed = 0;
  for (const p of bankingPositions(state, { debtor: seat, loan: "harbourmaster" })) owed += owedNow(state, p);
  return Math.max(0, cap - owed);
}
