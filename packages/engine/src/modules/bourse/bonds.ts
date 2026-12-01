/**
 * Bonds (ECONOMY_MATH §7): city, corporate and player issues, pricing off the
 * curve, accrued interest, dealer quotes, coupons, maturity, default and
 * acceleration. Bond math comes from finance.ts.
 */
import { roundHalfEven, type Cents } from "../../math/money";
import { bondQuote, couponCents, issueCouponBp } from "../../finance/finance";
import type { ModuleContext } from "../../core/module";
import { bondholders, bondsOf, createBondIssue, getBond, positionsOf, redeemBonds } from "../../core/tables";
import type { BondId, BondIssue, EntityId, GameState } from "../../core/types";
import { quarterFraction } from "../../core/turn";
import {
  BOND_FACE,
  CITY_SERIES_TENORS,
  CITY_SERIES_UNITS,
  DEALER_HALF_SPREAD,
  DEALER_HALF_SPREAD_BUST,
  DEFAULT_RECOVERY_BP,
  SIZE_FREE_FACE,
  SIZE_STEP_FACE,
  SIZE_STEP_PENALTY,
  UNDERWRITING_FEE,
} from "./params";
import { issuerKind, issuerYield } from "./rates";
import { assessedValue, macroView } from "./readers";
import { tryDispatch } from "./integration";
import { bourseOf } from "./market";
import type { BondMeta } from "./state";
import { e3 } from "./edition3";

// ------------------------------------------------------------------ Pricing

export function bondMeta(state: Readonly<GameState>, id: BondId): BondMeta {
  const m = bourseOf(state).bondMeta[id];
  if (m) return m;
  const b = state.bonds.issues[id]!;
  return { kind: issuerKind(state, b.issuer), lastPaidQuarter: b.issuedQuarter - 1, recoveryBp: DEFAULT_RECOVERY_BP, tenor: b.maturityQuarter - b.issuedQuarter + 1 };
}

/** Coupon dates remaining (including the current quarter's, if not yet paid). */
export function quartersRemaining(state: Readonly<GameState>, b: BondIssue): number {
  return Math.max(0, b.maturityQuarter - bondMeta(state, b.id).lastPaidQuarter);
}

/** τ for this bond: 0 right after its coupon was paid this quarter-end, else the quarter fraction. */
export function bondTau(state: Readonly<GameState>, b: BondIssue): number {
  return bondMeta(state, b.id).lastPaidQuarter >= state.clock.quarter ? 0 : quarterFraction(state as GameState);
}

export interface BondFair {
  yieldBp: number;
  /** Per unit, cents (real). */
  dirty: number;
  accrued: number;
  clean: number;
  n: number;
  tau: number;
}

/** Fair value per unit at the issuer's curve yield (§7.2–7.4). */
export function bondFair(state: Readonly<GameState>, id: BondId): BondFair {
  const b = getBond(state as GameState, id);
  const n = quartersRemaining(state, b);
  const tau = bondTau(state, b);
  if (n <= 0) return { yieldBp: 0, dirty: b.faceCents, accrued: 0, clean: b.faceCents, n, tau };
  const y = issuerYield(state, b.issuer, n);
  const q = bondQuote({ couponBp: b.couponBp, quartersRemaining: n, faceCents: b.faceCents }, y, tau);
  const scale = b.faceCents / 100;
  return { yieldBp: y, dirty: q.dirty * scale, accrued: q.accrued * scale, clean: q.clean * scale, n, tau };
}

export function dealerHalfSpread(state: Readonly<GameState>): number {
  return macroView(state).phase === "bust" ? DEALER_HALF_SPREAD_BUST : DEALER_HALF_SPREAD;
}

/** Size discount: +0.5% of price per additional ƒ1,000 face above ƒ2,000. */
export function sizePenalty(faceTotal: Cents): number {
  if (faceTotal <= SIZE_FREE_FACE) return 0;
  return SIZE_STEP_PENALTY * Math.ceil((faceTotal - SIZE_FREE_FACE) / SIZE_STEP_FACE - 1e-9);
}

/** A defaulted bond's claim per unit and its recovery price per unit. */
export function defaultedUnitValue(state: Readonly<GameState>, id: BondId): { claim: number; recovery: number } {
  const b = getBond(state as GameState, id);
  const claim = b.faceCents + couponCents({ couponBp: b.couponBp, quartersRemaining: 1, faceCents: b.faceCents });
  return { claim, recovery: (claim * bondMeta(state, id).recoveryBp) / 10000 };
}

/** Dealer price per unit (cents, real) for a buy (side +1) or sell (−1) of `units`. */
export function dealerUnitPrice(state: Readonly<GameState>, id: BondId, side: 1 | -1, units: number): number {
  const b = getBond(state as GameState, id);
  if (cityBondE3(state, b)) {
    // Edition 3 (MULTIPLAYER_ECONOMY rule 14): city bonds sell at the posted yield and the Exchequer
    // buys them back at 2% under their value.
    const f = bondFair(state, id);
    return side > 0 ? f.dirty : f.dirty * (1 - E3_CITY_BUYBACK_DISCOUNT);
  }
  const spread = dealerHalfSpread(state) + sizePenalty(units * b.faceCents);
  if (b.status === "defaulted") return defaultedUnitValue(state, id).recovery * (1 + side * spread);
  const f = bondFair(state, id);
  return f.clean * (1 + side * spread) + f.accrued;
}

/** Edition 3: the Exchequer buys back its own bonds at 2% under value. */
export const E3_CITY_BUYBACK_DISCOUNT = 0.02;

function cityBondE3(state: Readonly<GameState>, b: BondIssue): boolean {
  return b.issuer === "EXCHEQUER" && b.status === "active" && e3(state);
}

/** Total cash for a dealer trade, cents (rounded once). */
export function dealerTotal(state: Readonly<GameState>, id: BondId, side: 1 | -1, units: number): Cents {
  return roundHalfEven(dealerUnitPrice(state, id, side, units) * units);
}

// ------------------------------------------------------------------ Issuance (§7.5)

export interface IssueResult {
  bond: BondId;
  couponBp: number;
  unitPrice: number;
  gross: Cents;
  fee: Cents;
  proceeds: Cents;
}

/** Terms a new issue would get now: coupon = y(n) rounded up to 25bp; price = fair dirty at τ (≥ par). */
export function issueTerms(state: Readonly<GameState>, issuer: EntityId, n: number, units: number, atQuarterEnd = false): Omit<IssueResult, "bond"> {
  const y = issuerYield(state, issuer, n);
  const couponBp = issueCouponBp(y);
  const tau = atQuarterEnd ? 0 : quarterFraction(state as GameState);
  const q = bondQuote({ couponBp, quartersRemaining: n, faceCents: BOND_FACE }, y, tau);
  const unitPrice = (q.dirty * BOND_FACE) / 100;
  const gross = roundHalfEven(unitPrice * units);
  // The city pays no fee; MBP underwrites its own issues (a fee would be MBP paying itself).
  const fee = issuer === "EXCHEQUER" || issuer === "MBP" ? 0 : roundHalfEven(gross * UNDERWRITING_FEE);
  return { couponBp, unitPrice, gross, fee, proceeds: gross - fee };
}

/**
 * Issue `units` of an n-quarter bond for `issuer`. The public (Economy) absorbs
 * every unit at the fair price; the issuer pays the 2% underwriting fee to MBP.
 * `atQuarterEnd`: issued during the quarter-end pipeline, so accrual starts next quarter.
 */
export function issueBonds(
  state: GameState,
  ctx: ModuleContext,
  issuer: EntityId,
  n: number,
  units: number,
  atQuarterEnd = false,
): IssueResult {
  const t = issueTerms(state, issuer, n, units, atQuarterEnd);
  const q = state.clock.quarter;
  const lastPaid = atQuarterEnd ? q : q - 1;
  const bond = createBondIssue(state, {
    issuer,
    couponBp: t.couponBp,
    maturityQuarter: lastPaid + n,
    units,
    to: "ECONOMY",
    module: "bourse",
  });
  bourseOf(state).bondMeta[bond] = { kind: issuerKind(state, issuer), lastPaidQuarter: lastPaid, recoveryBp: DEFAULT_RECOVERY_BP, tenor: n };
  ctx.post(
    [
      { from: "ECONOMY", to: issuer, cents: t.gross },
      ...(t.fee > 0 ? [{ from: issuer, to: "MBP", cents: t.fee }] : []),
    ],
    "bourse:bondIssue",
    { ref: bond },
  );
  ctx.emit({ type: "bourse/bondIssued", bond, issuer, units, couponBp: t.couponBp, quarters: n, priceCents: roundHalfEven(t.unitPrice), proceeds: t.proceeds });
  return { bond, ...t };
}

/** Keep one live city series per tenor (4, 8 and 16 quarters) for the public and players to trade. */
export function ensureCitySeries(state: GameState, ctx: ModuleContext, atQuarterEnd: boolean): void {
  const meta = bourseOf(state).bondMeta;
  for (const n of CITY_SERIES_TENORS) {
    const live = Object.values(state.bonds.issues).some(
      (b) => b.issuer === "EXCHEQUER" && b.module === "bourse" && b.status === "active" && meta[b.id]?.tenor === n,
    );
    if (!live) issueBonds(state, ctx, "EXCHEQUER", n, CITY_SERIES_UNITS, atQuarterEnd);
  }
}

// ------------------------------------------------------------------ Coupons, maturity, default (§7.1, §7.7)

/** Debt service at quarter-end step 1: coupons, redemptions, defaults. `canPay` decides company funding. */
export function serviceBonds(
  state: GameState,
  ctx: ModuleContext,
  fund: (issuer: EntityId, need: Cents) => boolean,
): void {
  const q = state.clock.quarter;
  const issues = Object.values(state.bonds.issues)
    .filter((b) => b.module === "bourse" && b.status === "active")
    .map((b) => b.id);
  const defaulters = new Set<EntityId>();
  for (const id of issues) {
    const b = state.bonds.issues[id]!;
    if (b.status !== "active" || defaulters.has(b.issuer)) continue;
    const meta = bourseOf(state).bondMeta[id];
    if (!meta || meta.lastPaidQuarter >= q || b.maturityQuarter <= meta.lastPaidQuarter) continue;
    const coupon = couponCents({ couponBp: b.couponBp, quartersRemaining: 1, faceCents: b.faceCents });
    const final = b.maturityQuarter <= q;
    const perUnit = coupon + (final ? b.faceCents : 0);
    const holders = bondholders(state, id).filter((h) => h.entity !== b.issuer);
    let total = 0;
    for (const h of holders) total += perUnit * h.units;
    if (b.issuer !== "EXCHEQUER" && (state.ledger.cash[b.issuer] ?? 0) < total && !fund(b.issuer, total)) {
      defaulters.add(b.issuer);
      continue;
    }
    ctx.post(
      holders.map((h) => ({ from: b.issuer, to: h.entity, cents: perUnit * h.units })),
      final ? "bourse:bondRedemption" : "bourse:coupon",
      { ref: id, allowNegative: b.issuer === "EXCHEQUER" },
    );
    meta.lastPaidQuarter = q;
    ctx.emit({ type: "bourse/coupon", bond: id, perUnit: coupon, total: coupon * holders.reduce((a, h) => a + h.units, 0) });
    if (final) {
      for (const h of bondholders(state, id)) redeemBonds(state, id, h.entity, h.units);
      b.status = "matured";
      ctx.emit({ type: "bourse/bondMatured", bond: id, total });
    }
  }
  for (const issuer of defaulters) defaultIssuer(state, ctx, issuer);
}

/**
 * Event of default (§7.7): every bond of the issuer accelerates and is due at
 * face + accrued (the missed coupon). Holders keep their units as unsecured
 * claims: the insolvency waterfall (banking) redeems them, or the issuer cures
 * by paying everything at a later debt-service step. Defaulted bonds trade at
 * the receiver's recovery estimate.
 */
export function defaultIssuer(state: GameState, ctx: ModuleContext, issuer: EntityId, recoveryBp?: number): BondId[] {
  const bonds: BondId[] = [];
  let claims = 0;
  const rec = recoveryBp ?? estimateRecoveryBp(state, issuer);
  for (const b of Object.values(state.bonds.issues)) {
    if (b.issuer !== issuer || b.module !== "bourse" || b.status !== "active") continue;
    bonds.push(b.id);
    const own = bondsOf(state, issuer, b.id);
    if (own > 0) redeemBonds(state, b.id, issuer, own);
    b.status = "defaulted";
    const meta = bourseOf(state).bondMeta[b.id];
    if (meta) meta.recoveryBp = rec;
    claims += roundHalfEven(defaultedUnitValue(state, b.id).claim * b.unitsOutstanding);
  }
  if (bonds.length) {
    ctx.emit({ type: "bourse/bondDefault", issuer, bonds, claims });
    if (state.seats.some((s) => s.id === issuer)) {
      tryDispatch(ctx, { type: "politics/reportMissedPayment", seat: issuer });
      tryDispatch(ctx, { type: "banking/rerate", seat: issuer, reason: "bond default" });
    }
  }
  return bonds;
}

/** Accelerated claims outstanding against an issuer (face + missed coupon on every unit). */
export function acceleratedClaims(state: Readonly<GameState>, issuer: EntityId): Cents {
  let v = 0;
  for (const b of Object.values(state.bonds.issues))
    if (b.issuer === issuer && b.module === "bourse" && b.status === "defaulted" && b.unitsOutstanding > 0)
      v += roundHalfEven(defaultedUnitValue(state, b.id).claim * b.unitsOutstanding);
  return v;
}

/** A defaulted issuer that can now pay every accelerated claim in full does so (the default is cured). */
export function cureDefaults(state: GameState, ctx: ModuleContext): void {
  const issuers = new Set<EntityId>();
  for (const b of Object.values(state.bonds.issues))
    if (b.module === "bourse" && b.status === "defaulted" && b.unitsOutstanding > 0) issuers.add(b.issuer);
  for (const issuer of issuers) {
    const seat = state.seats.find((s) => s.id === issuer);
    if (seat && seat.status !== "active") continue;
    const total = acceleratedClaims(state, issuer);
    if ((state.ledger.cash[issuer] ?? 0) < total) continue;
    for (const b of Object.values(state.bonds.issues)) {
      if (b.issuer !== issuer || b.module !== "bourse" || b.status !== "defaulted" || b.unitsOutstanding <= 0) continue;
      const per = defaultedUnitValue(state, b.id).claim;
      const holders = bondholders(state, b.id);
      ctx.post(
        holders.map((h) => ({ from: issuer, to: h.entity, cents: roundHalfEven(per * h.units) })),
        "bourse:bondAcceleration",
        { ref: b.id },
      );
      for (const h of holders) redeemBonds(state, b.id, h.entity, h.units);
      b.status = "matured";
      ctx.emit({ type: "bourse/bondMatured", bond: b.id, total });
    }
  }
}

/** Receiver's recovery estimate: liquid assets ÷ debts, clamped to [5%, 100%]. */
export function estimateRecoveryBp(state: Readonly<GameState>, issuer: EntityId): number {
  const cash = Math.max(0, state.ledger.cash[issuer] ?? 0);
  let assets = cash;
  for (const l of state.lots) if (l.owner === issuer) assets += assessedValue(state, l.square);
  let debts = 0;
  for (const p of positionsOf(state as GameState, issuer, "debtor")) debts += p.principal;
  for (const b of Object.values(state.bonds.issues))
    if (b.issuer === issuer && (b.status === "active" || b.status === "defaulted"))
      debts += b.faceCents * (b.unitsOutstanding - bondsOf(state as GameState, issuer, b.id));
  if (debts <= 0) return 10000;
  return Math.max(500, Math.min(10000, roundHalfEven((assets / debts) * 10000)));
}

// ------------------------------------------------------------------ Net worth pieces (§11)

/** A holder's bonds at the dealer bid (clean) + accrued; defaulted bonds at the recovery estimate. */
export function bondAssets(state: Readonly<GameState>, entity: EntityId): number {
  const book = state.bonds.holdings[entity];
  if (!book) return 0;
  let v = 0;
  const hs = dealerHalfSpread(state);
  for (const id of Object.keys(book)) {
    const b = state.bonds.issues[id];
    if (!b || b.issuer === entity) continue;
    if (b.status === "defaulted") {
      v += defaultedUnitValue(state, id).recovery * book[id]!;
      continue;
    }
    if (b.status !== "active") continue;
    const f = bondFair(state, id);
    v += (cityBondE3(state, b) ? f.dirty * (1 - E3_CITY_BUYBACK_DISCOUNT) : f.clean * (1 - hs) + f.accrued) * book[id]!;
  }
  return v;
}

/** An issuer's own bonds: face + accrued on every unit held by others. */
export function bondLiabilities(state: Readonly<GameState>, issuer: EntityId): number {
  let v = 0;
  for (const b of Object.values(state.bonds.issues)) {
    if (b.issuer !== issuer || (b.status !== "active" && b.status !== "defaulted")) continue;
    const units = b.unitsOutstanding - bondsOf(state as GameState, issuer, b.id);
    if (units <= 0) continue;
    if (b.status === "defaulted") {
      v += defaultedUnitValue(state, b.id).claim * units;
      continue;
    }
    const f = bondFair(state, b.id);
    v += (b.faceCents + f.accrued) * units;
  }
  return v;
}

/** Total face of active bonds an issuer has outstanding. */
export function faceOutstanding(state: Readonly<GameState>, issuer: EntityId): Cents {
  let v = 0;
  for (const b of Object.values(state.bonds.issues)) if (b.issuer === issuer && b.status === "active") v += b.faceCents * b.unitsOutstanding;
  return v;
}
