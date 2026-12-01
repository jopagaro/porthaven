/**
 * Pure, read-only helpers other modules use to honour events-module rules:
 * conditions, the Gaol, crime, strikes, timed modifiers, insurance and the effect
 * outbox. Import from "../events/queries" (this file imports nothing from the
 * registry, so it is safe from any module).
 *
 * All helpers tolerate a missing/stubbed events state and then return the
 * "nothing special" answer.
 */
import { square } from "../../core/board";
import { roundHalfEven } from "../../math/money";
import { mayoralty } from "../../core/edition";
import type { GameState, ModuleName, SeatId } from "../../core/types";
import {
  CELEBRATED_DISPOSITION,
  CELEBRATED_REP_GAIN_MULT,
  CRIME_RENT_BP_PER_POINT,
  CRIME_START,
  DIRECTORS_OFFICERS_FINE_BP,
  RENT_POLICIES,
  UNDER_INVESTIGATION_DISPOSITION,
  type RentPolicy,
} from "./constants";
import { ownerRentPolicy } from "./external";
import type {
  CityCondition,
  Condition,
  ConditionKind,
  Effect,
  EventsState,
  GaolRecord,
  InsurancePolicy,
  Modifier,
  PolicyKind,
  SeatEvents,
  Strike,
  TipCard,
} from "./state";

type R = Readonly<GameState>;

/** The events state, or an empty object if the module is stubbed. */
export function eventsState(state: R): Partial<EventsState> {
  const e = (state.modules as unknown as Record<string, unknown>).events;
  return e && typeof e === "object" ? (e as Partial<EventsState>) : {};
}

export function seatEvents(state: R, seat: SeatId): SeatEvents | null {
  return eventsState(state).seats?.[seat] ?? null;
}

/**
 * Absolute round number: (quarter − 1) × roundsPerQuarter + round. Edition 3 changes
 * roundsPerQuarter between quarters, so it counts the rounds actually played (clock.roundsBefore).
 */
export function absRound(state: R): number {
  const c = state.clock;
  if (mayoralty(state.config)) return (c.roundsBefore ?? (c.quarter - 1) * c.roundsPerQuarter) + c.round;
  return (c.quarter - 1) * c.roundsPerQuarter + c.round;
}

// ------------------------------------------------------------------ Conditions

export function conditionsOf(state: R, seat: SeatId): readonly Condition[] {
  return seatEvents(state, seat)?.conditions ?? [];
}

export function hasCondition(state: R, seat: SeatId, kind: ConditionKind): boolean {
  return conditionsOf(state, seat).some((c) => c.kind === kind);
}

export function gaolRecord(state: R, seat: SeatId): GaolRecord | null {
  return seatEvents(state, seat)?.gaol ?? null;
}

export function isInGaol(state: R, seat: SeatId): boolean {
  return gaolRecord(state, seat) !== null;
}

export function isInInfirmary(state: R, seat: SeatId): boolean {
  return (seatEvents(state, seat)?.infirmary ?? null) !== null;
}

/**
 * What a seat may do right now, given its conditions (§8.1, §8.2). Other modules
 * gate their own actions on these flags.
 */
export interface SeatRestrictions {
  /** Injured / In Hiding skip their roll. (A gaoled seat rolls only for doubles.) */
  mayRoll: boolean;
  /** Injured or In Hiding: only cash payments and stock orders "by telephone". */
  telephoneOnly: boolean;
  canTradeStocks: boolean;
  /** In Gaol: stocks trade through your lawyer at 1% extra commission. */
  stockCommissionExtraBp: number;
  canDraftContracts: boolean;
  canSignContracts: boolean;
  canRegisterContracts: boolean;
  /** In Gaol you may accept, but not draft, contracts. */
  canAcceptContracts: boolean;
  canTableMotions: boolean;
  canLobby: boolean;
  /** In Gaol all council influence is frozen. */
  councilInfluenceFrozen: boolean;
  canDevelop: boolean;
  canSellBuildings: boolean;
  /** Borrow from MBP. */
  canBorrowBank: boolean;
  canBorrowHarbourmaster: boolean;
  canBidAtAuction: boolean;
  canMakePayments: boolean;
  /** In Hiding: "the rent collector can't find you". */
  collectsRent: boolean;
  /** Margin Watch: no new margin buys. */
  canMarginBuy: boolean;
  /** In Receivership: you may only accept rescue offers. */
  onlyRescueOffers: boolean;
  /** Added to every councillor's disposition toward the seat. */
  dispositionDelta: number;
  /** Multiplier on Reputation gains, millis (Celebrated ×2). */
  reputationGainMillis: number;
}

export function restrictions(state: R, seat: SeatId): SeatRestrictions {
  const has = (k: ConditionKind) => hasCondition(state, seat, k);
  const gaol = isInGaol(state, seat) || has("inGaol");
  const injured = has("injured");
  const hiding = has("inHiding");
  const fingers = has("brokenFingers");
  const receivership = has("inReceivership");
  const telephone = injured || hiding;
  const free = !receivership;
  return {
    mayRoll: !injured && !hiding,
    telephoneOnly: telephone,
    // In Hiding: "payments by telephone only" (Injured may still phone in stock orders).
    canTradeStocks: free && !hiding,
    stockCommissionExtraBp: gaol ? 100 : 0,
    canDraftContracts: free && !fingers && !gaol && !telephone,
    canSignContracts: free && !fingers && !telephone,
    canRegisterContracts: free && !fingers && !telephone && !has("underInvestigation"),
    canAcceptContracts: !fingers && !telephone,
    canTableMotions: free && !fingers && !gaol && !telephone,
    canLobby: free && !gaol && !telephone,
    councilInfluenceFrozen: gaol,
    canDevelop: free && !gaol && !telephone,
    canSellBuildings: free && !gaol && !telephone,
    canBorrowBank: free && !gaol && !telephone,
    // Injured / In Hiding are limited to payments (and, Injured, stock orders) by telephone.
    canBorrowHarbourmaster: free && !telephone && !has("audited") && !has("personaNonGrata"),
    canBidAtAuction: free && !gaol && !telephone,
    canMakePayments: true,
    collectsRent: !hiding,
    canMarginBuy: !has("marginWatch"),
    onlyRescueOffers: receivership,
    dispositionDelta: (has("underInvestigation") ? UNDER_INVESTIGATION_DISPOSITION : 0) + (has("celebrated") ? CELEBRATED_DISPOSITION : 0),
    reputationGainMillis: has("celebrated") ? CELEBRATED_REP_GAIN_MULT : 1000,
  };
}

/** Shorthand used by property when paying rent. */
export function collectsRent(state: R, seat: SeatId): boolean {
  return restrictions(state, seat).collectsRent;
}

// ------------------------------------------------------------------ Crime (§11.4)

export function crimeOf(state: R, ward: number): number {
  return eventsState(state).crime?.[ward - 1] ?? CRIME_START[ward - 1] ?? 0;
}

/** Rent factor (1 − crime × 2%) in bp. */
export function crimeRentMultBp(state: R, ward: number): number {
  return 10000 - crimeOf(state, ward) * CRIME_RENT_BP_PER_POINT;
}

// ------------------------------------------------------------------ Modifiers & strikes

export function modifierActive(state: R, m: Readonly<Modifier>): boolean {
  if (m.untilRound !== null && absRound(state) >= m.untilRound) return false;
  if (m.untilTurn !== null && state.turn.turnNumber > m.untilTurn) return false;
  if (m.untilQuarter !== null && state.clock.quarter >= m.untilQuarter) return false;
  return true;
}

export function activeModifiers(state: R, kind?: Modifier["kind"]): readonly Modifier[] {
  return (eventsState(state).modifiers ?? []).filter((m) => (kind === undefined || m.kind === kind) && modifierActive(state, m));
}

export function strikeActive(state: R, s: Readonly<Strike>): boolean {
  if (s.untilTurn !== null && s.untilTurn !== undefined) return state.turn.turnNumber <= s.untilTurn;
  return absRound(state) < s.untilRound;
}

/** Ward condition On Strike (§11.2): the ward pays no rent. */
export function isWardOnStrike(state: R, ward: number): boolean {
  return (eventsState(state).strikes ?? []).some((s) => s.ward === ward && strikeActive(state, s));
}

export function wardsOnStrike(state: R): number[] {
  return [...new Set((eventsState(state).strikes ?? []).filter((s) => strikeActive(state, s)).map((s) => s.ward))].sort((a, b) => a - b);
}

/** Tram squares charge nothing (Tramway walk-out, tram derailment). */
export function tramFeesSuspended(state: R): boolean {
  return activeModifiers(state, "noTramFees").length > 0;
}

/**
 * Temporary rent multiplier from events (bp) for a square: the flood's ×0.5, and 0
 * for a ward on strike. Property multiplies this into rent (together with
 * crimeRentMultBp, which is permanent).
 */
export function eventRentMultBp(state: R, sq: number): number {
  const s = square(sq);
  const ward = s.kind === "street" ? s.ward : null;
  if (ward !== null && isWardOnStrike(state, ward)) return 0;
  let bp = 10000;
  for (const m of activeModifiers(state, "rentMult")) {
    if (m.wards.length === 0 || (ward !== null && m.wards.includes(ward))) bp = roundHalfEven((bp * m.value) / 10000);
  }
  return bp;
}

/** Margin maintenance override in bp (Run on the Merchant Bank: 40% this turn), or null. */
export function marginMaintenanceBp(state: R): number | null {
  const ms = activeModifiers(state, "marginMaintenance");
  return ms.length ? Math.max(...ms.map((m) => m.value)) : null;
}

/** Stock volatility multiplier, millis (Speculative Mania: σ doubles for one quarter). */
export function volatilityMultMillis(state: R): number {
  let v = 1000;
  for (const m of activeModifiers(state, "volatilityMult")) v = roundHalfEven((v * m.value) / 1000);
  return v;
}

const POLICY_RANK: Record<RentPolicy, number> = { benevolent: 0, fair: 1, firm: 2, gouging: 3 };

/** Highest rent policy a ward may use (Dockers Unionise caps the Docks at Firm), or null for no cap. */
export function rentPolicyCap(state: R, ward: number): RentPolicy | null {
  let cap: RentPolicy | null = null;
  for (const m of activeModifiers(state, "rentPolicyCap")) {
    if (!m.wards.includes(ward) || !m.policy) continue;
    if (cap === null || POLICY_RANK[m.policy] < POLICY_RANK[cap]) cap = m.policy;
  }
  return cap;
}

/** A policy the ward must use (conceding a strike locks it at Fair for 4 quarters), or null. */
export function rentPolicyLock(state: R, ward: number): RentPolicy | null {
  const m = activeModifiers(state, "rentPolicyLock").find((x) => x.wards.includes(ward));
  return m?.policy ?? null;
}

/** The rent policy actually in force: the owner's choice, forced by a lock and limited by a cap. */
export function effectiveRentPolicy(state: R, ward: number): RentPolicy {
  const lock = rentPolicyLock(state, ward);
  let p = lock ?? ownerRentPolicy(state, ward);
  const cap = rentPolicyCap(state, ward);
  if (cap && POLICY_RANK[p] > POLICY_RANK[cap]) p = cap;
  return p;
}

/** Whether a rent policy is allowed in a ward right now (for property's policy-setting action). */
export function rentPolicyAllowed(state: R, ward: number, p: RentPolicy): boolean {
  if (!(RENT_POLICIES as readonly string[]).includes(p)) return false;
  const lock = rentPolicyLock(state, ward);
  if (lock && lock !== p) return false;
  const cap = rentPolicyCap(state, ward);
  return !cap || POLICY_RANK[p] <= POLICY_RANK[cap];
}

export function cityConditions(state: R): readonly CityCondition[] {
  return eventsState(state).cityConditions ?? [];
}

/** Grieving Public (§8.1): Populists +2 to all anti-landlord motions while active. */
export function isGrievingPublic(state: R): boolean {
  return cityConditions(state).some((c) => c.kind === "grievingPublic" && c.remaining > 0);
}

// ------------------------------------------------------------------ Insurance (§11.5)

export function policiesOf(state: R, seat: SeatId): readonly InsurancePolicy[] {
  return (eventsState(state).policies ?? []).filter((p) => p.seat === seat);
}

export function findPolicy(state: R, seat: SeatId, kind: PolicyKind, target: number | null = null): InsurancePolicy | null {
  return (
    policiesOf(state, seat).find(
      (p) => p.kind === kind && (kind === "fire" ? p.square === target : kind === "rentGuarantee" ? p.ward === target : true),
    ) ?? null
  );
}

export function hasInsurance(state: R, seat: SeatId, kind: PolicyKind, target: number | null = null): boolean {
  return findPolicy(state, seat, kind, target) !== null;
}

/** Multiplier (bp) on fines from audits and investigations: Directors & Officers halves them. */
export function fineMultiplierBp(state: R, seat: SeatId): number {
  return hasInsurance(state, seat, "directorsOfficers") ? DIRECTORS_OFFICERS_FINE_BP : 10000;
}

// ------------------------------------------------------------------ Tips & the effect outbox

/** Private: the Market Tips a seat holds. */
export function tipsOf(state: R, seat: SeatId): readonly TipCard[] {
  return seatEvents(state, seat)?.tips ?? [];
}

/**
 * Effects published for `target` with seq > sinceSeq, oldest first. A consumer
 * keeps the last seq it processed in its own state and polls (e.g. in each hook
 * or at the relevant quarter step). Effects are pruned after 2 quarters.
 */
export function effectsFor(state: R, target: ModuleName, sinceSeq = 0): readonly Effect[] {
  return (eventsState(state).effects ?? []).filter((e) => e.target === target && e.seq > sinceSeq);
}
