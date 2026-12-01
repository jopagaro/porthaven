/**
 * Share prices: P_ref, temporary impact, the crowd, intra-quarter ticks and the
 * quarter-end update (ECONOMY_MATH §8.4–8.5, §8.7, §8.12). No ledger postings here.
 */
import { detExp, detLn } from "../../math/det";
import { roundHalfEven, type Cents } from "../../math/money";
import { nextNormal, type RngState } from "../../math/rng";
import { fillOrder, type Fill } from "../../finance/finance";
import type { EntityId, GameState, SeatId, Ticker } from "../../core/types";
import { restrictions as eventsRestrictions } from "../events/queries";
import { fail } from "../../core/errors";
import {
  COMMISSION,
  CROWD_CAP,
  CROWD_RHO,
  ETA_DISPERSION,
  ETA_MEAN,
  HALF_SPREAD,
  KAPPA,
  LOG,
  PERMANENT_SHARE,
  PHASE_PARAMS,
  PX,
  SIGMA_UTIL,
  TEMP_DECAY,
} from "./params";
import { macroView } from "./readers";
import type { BourseState, CompanyState } from "./state";
import { E3_DEPTH_CENTS, e3 } from "./edition3";

export function bourseOf(state: Readonly<GameState>): BourseState {
  return state.modules.bourse as BourseState;
}

export function companyOf(state: Readonly<GameState>, ticker: Ticker): CompanyState | null {
  return bourseOf(state).companies?.[ticker] ?? null;
}

export function mustCompany(state: Readonly<GameState>, ticker: Ticker): CompanyState {
  const c = companyOf(state, ticker);
  if (!c) fail("BOURSE_UNKNOWN_TICKER", `${String(ticker)} is not listed on the Bourse`);
  return c;
}

export function outstanding(state: Readonly<GameState>, ticker: Ticker): number {
  return state.shares.outstanding[ticker] ?? 0;
}

// ------------------------------------------------------------------ Price accessors

/** P_ref in cents (real). */
export function refCents(c: CompanyState): number {
  return c.refE4 / PX;
}

/** Mid price = P_ref × e^T in cents (real). */
export function midCents(c: CompanyState): number {
  return refCents(c) * detExp(c.tempE9 / LOG);
}

export function setRefCents(c: CompanyState, cents: number): void {
  c.refE4 = Math.max(1, roundHalfEven(cents * PX));
}

/** Multiply P_ref by e^x. */
export function shiftRefLog(c: CompanyState, x: number): void {
  setRefCents(c, refCents(c) * detExp(x));
}

/** P_ref rounded to the cent (what contracts, options and margin read). */
export function refPriceCents(state: Readonly<GameState>, ticker: Ticker): Cents {
  const c = companyOf(state, ticker);
  return c ? roundHalfEven(refCents(c)) : 0;
}

export function midPriceCents(state: Readonly<GameState>, ticker: Ticker): Cents {
  const c = companyOf(state, ticker);
  return c ? roundHalfEven(midCents(c)) : 0;
}

/** σ per quarter for a company in the current phase (incl. the Speculative Mania multiplier). */
export function sigmaOf(state: Readonly<GameState>, c: CompanyState): number {
  const b = bourseOf(state);
  const mult = state.clock.quarter <= b.sigmaMultUntilQuarter ? b.sigmaMultMilli / 1000 : 1;
  const base = c.model === "utility" ? SIGMA_UTIL : PHASE_PARAMS[macroView(state).phase].sigma;
  return base * mult;
}

/** Turns in a quarter (ticks per quarter); 16 for 2, 4 and 8 seats. */
export function ticksPerQuarter(state: Readonly<GameState>): number {
  const active = state.seats.filter((s) => s.status === "active").length;
  return Math.max(1, state.clock.roundsPerQuarter * Math.max(1, active));
}

// ------------------------------------------------------------------ The crowd (§8.4, §8.12)

/** Crowd drift still to come (log): Σ_k S ρ^k = S / (1 − ρ). */
export function remainingCrowd(c: CompanyState): number {
  return c.crowdE9 / LOG / (1 - CROWD_RHO);
}

function drawEta(rng: RngState): number {
  // Lognormal with mean ETA_MEAN and log-dispersion ETA_DISPERSION.
  const mu = detLn(ETA_MEAN) - (ETA_DISPERSION * ETA_DISPERSION) / 2;
  return detExp(mu + ETA_DISPERSION * nextNormal(rng));
}

/** A trade with permanent impact p: S += η · p · (1 − ρ) / 0.25 (η drawn per episode). */
export function crowdOnTrade(c: CompanyState, permanent: number, rng: RngState): void {
  if (permanent === 0) return;
  if (Math.abs(c.crowdE9) < 1000) {
    c.etaMilli = roundHalfEven(drawEta(rng) * 1000);
    c.crowdCumE9 = 0;
  }
  const eta = c.etaMilli / 1000;
  addCrowd(c, (eta * permanent * (1 - CROWD_RHO)) / PERMANENT_SHARE);
}

/** Add total crowd drift `total` (log) to come, spread geometrically (S += total × (1 − ρ)). */
export function addCrowdTotal(c: CompanyState, total: number): void {
  if (Math.abs(c.crowdE9) < 1000) c.crowdCumE9 = 0;
  addCrowd(c, total * (1 - CROWD_RHO));
}

function addCrowd(c: CompanyState, dS: number): void {
  c.crowdE9 = roundHalfEven(c.crowdE9 + dS * LOG);
}

/**
 * Crowd absorption (§8.12): selling into a rising crowd (or buying into a panic) has a
 * smaller impact: c × max(0.3, 1 − 4 × remainingCrowdDrift). Only the crowd as of the
 * last tick absorbs, so an order cannot be absorbed by the crowd it just created.
 */
export function absorptionFactor(c: CompanyState, qty: number): number {
  const r = c.absorbE9 / LOG / (1 - CROWD_RHO);
  const aligned = qty < 0 ? r : -r;
  if (aligned <= 0) return 1;
  return Math.max(0.3, 1 - 4 * aligned);
}

// ------------------------------------------------------------------ Trading (§8.5)

export interface QuoteOptions {
  /** On the Bourse square: no spread, no commission. */
  onFloor: boolean;
  /** Price off P_ref instead of mid (liquidation valuation ignores temporary impact). */
  fromRef?: boolean;
  /** Apply crowd absorption (live trades). */
  absorb?: boolean;
  /** The trading seat: a seat in the Gaol pays 1% extra commission (GAME_DESIGN §8.2, events restrictions). */
  seat?: SeatId;
  /** With fromRef: price off P_ref × e^refLog (net worth strips a seat's own permanent impact). */
  refLog?: number;
}

/**
 * Why `seat` may not place orders or run corporate actions on the Bourse right now
 * (GAME_DESIGN §8.1, §15.1): In Receivership the Receiver holds the seat's book; In Hiding
 * the seat can only make payments by telephone. Null when it may.
 */
export function tradingRestriction(state: Readonly<GameState>, seat: SeatId): string | null {
  if (eventsRestrictions(state, seat).canTradeStocks) return null;
  return eventsRestrictions(state, seat).onlyRescueOffers
    ? "In Receivership: the Receiver holds your book; you may only accept rescue offers"
    : "In Hiding: payments by telephone only";
}

/** Extra commission (as a fraction) a seat pays off the floor: 1% from the Gaol. */
export function commissionExtra(state: Readonly<GameState>, seat: SeatId | undefined): number {
  if (!seat) return 0;
  return eventsRestrictions(state, seat).stockCommissionExtraBp / 10000;
}

/** Quote a fill against the jobber for `qty` (+ buy, − sell) without changing state. */
export function quote(state: Readonly<GameState>, ticker: Ticker, qty: number, o: QuoteOptions): Fill {
  const c = mustCompany(state, ticker);
  const N = Math.max(1, outstanding(state, ticker));
  if (e3(state)) {
    // Edition 3 (M1 rule 8): linear impact (ƒ100 moves 1%), no spread, no crowd absorption.
    return fillOrder({
      midCents: o.fromRef ? (o.refLog ? refCents(c) * detExp(o.refLog) : refCents(c)) : midCents(c),
      qty,
      float: N,
      halfSpread: 0,
      commission: o.onFloor ? 0 : COMMISSION + commissionExtra(state, o.seat),
      depthCents: E3_DEPTH_CENTS,
    });
  }
  const k = o.absorb ? absorptionFactor(c, qty) : 1;
  return fillOrder({
    midCents: o.fromRef ? (o.refLog ? refCents(c) * detExp(o.refLog) : refCents(c)) : midCents(c),
    qty,
    float: N / (k * k),
    halfSpread: o.onFloor ? 0 : HALF_SPREAD,
    commission: o.onFloor ? 0 : COMMISSION + commissionExtra(state, o.seat),
  });
}

/**
 * Execute against the jobber: returns the fill and moves the price (25% of the log
 * impact permanent into P_ref, 75% temporary) and the crowd. The caller posts cash
 * and moves shares.
 */
export function executeFill(state: GameState, ticker: Ticker, qty: number, onFloor: boolean, rng: RngState, absorb = true, seat?: SeatId): Fill {
  const fill = quote(state, ticker, qty, seat ? { onFloor, absorb, seat } : { onFloor, absorb });
  const c = mustCompany(state, ticker);
  const I = fill.logImpact;
  const perm = PERMANENT_SHARE * I;
  shiftRefLog(c, perm);
  c.tempE9 = roundHalfEven(c.tempE9 + (1 - PERMANENT_SHARE) * I * LOG);
  // Edition 3: trades raise no crowd (rumour, news and Gazette crowds stay).
  if (!e3(state)) crowdOnTrade(c, perm, rng);
  return fill;
}

/**
 * Value of selling `qty` shares into the jobber at P_ref (off the floor): the liquidation basis (§11).
 * `refLog` shifts P_ref (log) first: net worth strips the holder's own permanent impact this quarter.
 */
export function liquidationValue(state: Readonly<GameState>, ticker: Ticker, qty: number, refLog = 0): Cents {
  if (qty <= 0 || !companyOf(state, ticker)) return 0;
  return quote(state, ticker, -qty, { onFloor: false, fromRef: true, refLog }).cashDelta;
}

/** Cash needed to buy back `qty` shares at P_ref (off the floor), e.g. to cover a short. `refLog` as above. */
export function replacementCost(state: Readonly<GameState>, ticker: Ticker, qty: number, refLog = 0): Cents {
  if (qty <= 0 || !companyOf(state, ticker)) return 0;
  return -quote(state, ticker, qty, { onFloor: false, fromRef: true, refLog }).cashDelta;
}

/** The permanent log impact `seat`'s own trades put into `ticker`'s P_ref this quarter (signed). */
export function selfPermanentImpact(state: Readonly<GameState>, seat: EntityId, ticker: Ticker): number {
  const t = bourseOf(state).trips?.[seat as SeatId]?.[ticker];
  if (!t || t.selfPermQuarter !== state.clock.quarter || !t.selfPermE9) return 0;
  return t.selfPermE9 / LOG;
}

// ------------------------------------------------------------------ Ticks (per roll) and the quarter-end update

/** One intra-quarter tick: noise, crowd drift (capped), crowd and temporary-impact decay. */
export function tickCompany(state: Readonly<GameState>, c: CompanyState, rng: RngState): void {
  const sd = sigmaOf(state, c) / Math.sqrt(ticksPerQuarter(state));
  const eps = c.nextNoiseE9 / LOG;
  c.nextNoiseE9 = roundHalfEven(nextNormal(rng) * LOG);
  let x = sd * eps - (sd * sd) / 2;
  // Crowd: ln P += S (cumulative capped at ±60%), then S ← ρS.
  const S = c.crowdE9 / LOG;
  if (S !== 0) {
    const cum = c.crowdCumE9 / LOG;
    let applied = S;
    if (cum + applied > CROWD_CAP) applied = Math.max(0, CROWD_CAP - cum);
    if (cum + applied < -CROWD_CAP) applied = Math.min(0, -CROWD_CAP - cum);
    x += applied;
    c.crowdCumE9 = roundHalfEven(c.crowdCumE9 + applied * LOG);
    c.crowdE9 = roundHalfEven(c.crowdE9 * CROWD_RHO);
    if (Math.abs(c.crowdE9) < 1000) c.crowdE9 = 0;
  }
  c.absorbE9 = c.crowdE9;
  shiftRefLog(c, x);
  c.tempE9 = roundHalfEven(c.tempE9 * TEMP_DECAY);
  if (Math.abs(c.tempE9) < 10) c.tempE9 = 0;
}

/** Quarter-end: ln P += κ ln(fair / P) + newsShock; then ex-dividend P ← P − DPS. Returns the log change. */
export function quarterEndUpdate(c: CompanyState, fairCents: number, shockLog: number): number {
  const before = refCents(c);
  const pull = KAPPA * detLn(Math.max(1, fairCents) / before);
  shiftRefLog(c, pull + shockLog);
  if (c.lastDpsCents > 0) setRefCents(c, Math.max(1, refCents(c) - c.lastDpsCents));
  c.lastDpsCents = 0;
  return detLn(refCents(c) / before);
}

export type { Fill };
