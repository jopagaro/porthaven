/**
 * Events module state. Lives at GameState.modules.events. Plain JSON only (no classes,
 * Maps, undefined or floats in money). Only this module writes it; others read it
 * through ctx.read("events") or the pure helpers in ./queries.
 */
import type { Cents } from "../../math/money";
import type { JsonObject, ModuleName, SeatId } from "../../core/types";
import type { CyclePhase, RentPolicy } from "./constants";

// ------------------------------------------------------------------ Conditions (§8.1)

export type ConditionKind =
  | "injured"
  | "brokenFingers"
  | "inHiding"
  | "inGaol"
  | "underInvestigation"
  | "audited"
  | "inReceivership"
  | "celebrated"
  | "personaNonGrata"
  | "marginWatch";

export const CONDITION_KINDS: readonly ConditionKind[] = [
  "injured",
  "brokenFingers",
  "inHiding",
  "inGaol",
  "underInvestigation",
  "audited",
  "inReceivership",
  "celebrated",
  "personaNonGrata",
  "marginWatch",
];

/** 'turns' tick at the seat's close of business; 'quarters' at the quarter end; 'open' only by removal. */
export type DurationUnit = "turns" | "quarters" | "open";

export interface Condition {
  id: string;
  kind: ConditionKind;
  unit: DurationUnit;
  /** Turns / quarters left (0 for 'open'). */
  remaining: number;
  /** turnNumber when applied: a turn-condition never ticks at the close of the turn it was applied in. */
  appliedTurn: number;
  appliedQuarter: number;
  /** Applied during a quarter-end pipeline: skip that quarter end's tick (a quarter condition lasts a full quarter). */
  freshAtQuarterEnd: boolean;
  source: string;
}

// ------------------------------------------------------------------ Gaol (§8.2) & Infirmary (§8.3)

export type GaolOffence =
  | "irregularAccounting"
  | "contempt"
  | "auditFraud"
  | "smuggling"
  | "indictment"
  | "card"
  | "other";

export interface GaolRecord {
  offence: GaolOffence;
  bail: Cents;
  enteredTurn: number;
  enteredQuarter: number;
  /** Own turns completed inside (ticks at the seat's close of business). */
  turnsServed: number;
  /** Released (with bail due) once turnsServed reaches this. */
  maxTurns: number;
  /** Doubles attempts used. */
  attempts: number;
  /** turnNumber of the last lawyer appeal (one per turn). */
  lastAppealTurn: number | null;
}

export interface InfirmaryRecord {
  cause: string;
  enteredTurn: number;
  bill: Cents;
  /** Seats that already sent flowers this stay. */
  flowersFrom: SeatId[];
}

// ------------------------------------------------------------------ Market tips (§17.3)

export type TipSource = "bourse" | "harbourmaster" | "card";

export interface TipCard {
  /** Instance id ('T1', ...). */
  id: string;
  /** Card number 1..12. */
  card: number;
  text: string;
  ticker: string | null;
  /** Direction the tip claims. */
  direction: "up" | "down" | null;
  /** Claimed size in bp (e.g. +2500 = +25%). */
  magnitudeBp: number | null;
  /** Whether the tip is true (decided when drawn). Hidden information: clients must not show it. */
  truthful: boolean;
  /** Tip 11 only: the answer the tip gives ("someone is short"). */
  answer: boolean | null;
  source: TipSource;
  drawnQuarter: number;
  /** Quarter the claimed move lands (null for tip 11). */
  effectQuarter: number | null;
}

// ------------------------------------------------------------------ Per-seat record

export interface SeatEvents {
  conditions: Condition[];
  gaol: GaolRecord | null;
  infirmary: InfirmaryRecord | null;
  /** Private: Market Tips held (newest last). */
  tips: TipCard[];
  /** Private notes (e.g. the Cycle Advisory direction). */
  notes: string[];
  /** Year of the last Mayor's pardon (once per year per seat). */
  lastPardonYear: number | null;
  /** Police chief paid off through this quarter (inclusive), or null. */
  policePayoffThroughQuarter: number | null;
  /** 'ask' raises a pending Assessor decision on landing; otherwise the standing instruction is used. */
  assessorPreference: "ask" | "flat" | "percent";
}

// ------------------------------------------------------------------ Decks (§17)

export type DeckName = "gazette" | "memo" | "tip";

export interface Deck {
  /** Card numbers, top of the pile first. */
  draw: number[];
  discard: number[];
  /** Times the deck has been (re)shuffled. */
  shuffles: number;
}

// ------------------------------------------------------------------ City

export interface Strike {
  ward: number;
  startedRound: number;
  /** Absolute round (exclusive) at which the strike ends (strikes rolled at a quarter end). */
  untilRound: number;
  /**
   * For a strike that starts during play (Cold Snap, a dispatched strike): the last
   * turn number it covers. A round is one turn per solvent seat starting with the
   * current turn, so a mid-round strike still stops every seat's rent for 1d2 full
   * rounds instead of ending with the current absolute round. null = use untilRound.
   */
  untilTurn: number | null;
  cause: string;
  strikebreakersTried: boolean;
}

export type ModifierKind = "noTramFees" | "rentMult" | "marginMaintenance" | "rentPolicyCap" | "rentPolicyLock" | "volatilityMult";

/**
 * A timed, queryable city-wide effect. Active while every non-null bound holds:
 * absRound < untilRound, turnNumber <= untilTurn, quarter < untilQuarter.
 */
export interface Modifier {
  id: string;
  kind: ModifierKind;
  /** Wards it applies to ([] = city-wide). */
  wards: number[];
  /** Multiplier / level in bp or millis depending on kind (see queries.ts). */
  value: number;
  policy: RentPolicy | null;
  untilRound: number | null;
  untilTurn: number | null;
  untilQuarter: number | null;
  source: string;
}

export interface CityCondition {
  kind: "grievingPublic";
  remaining: number;
  appliedQuarter: number;
  freshAtQuarterEnd: boolean;
  source: string;
}

export type PolicyKind = "fire" | "rentGuarantee" | "mutualAid" | "directorsOfficers";

export interface InsurancePolicy {
  id: string;
  kind: PolicyKind;
  seat: SeatId;
  /** Fire & Casualty: the insured square. */
  square: number | null;
  /** Rent Guarantee: the insured ward. */
  ward: number | null;
  /** Last premium charged. */
  premium: Cents;
  /**
   * Fire & Casualty: development levels the last premium was rated on (the sum
   * insured). A claim pays for at most this many levels, so building up after
   * paying a one-level premium is not covered until the next renewal re-rates it.
   */
  insuredLevels: number | null;
  startedQuarter: number;
  /** Premium paid through this quarter (inclusive). */
  paidThroughQuarter: number;
}

/**
 * One-shot request for another module (a stock shock, a base-rate move, a mood
 * change, a motion to table...). The events module cannot write other modules'
 * state, so it publishes these in an outbox; the target module consumes the
 * entries with seq greater than the last one it processed (see effectsFor()).
 */
export interface Effect {
  seq: number;
  target: ModuleName;
  kind: string;
  data: JsonObject;
  /** e.g. 'gazette:7', 'memo:1', 'tip:T3', 'disaster:harbourFire'. */
  source: string;
  quarter: number;
  turn: number;
  /** Hidden information: only this seat should be told (e.g. Cycle Advisory). */
  privateTo: SeatId | null;
  /** Deliver at the first turn of this quarter (e.g. a takeover announced next quarter); null = at once. */
  dueQuarter: number | null;
  /**
   * Deliver at the start of this quarter's end-of-quarter pipeline (before earnings
   * and the Exchequer move); null = not held. Used for secret effects that must not
   * be visible while the quarter is still being played.
   */
  dueAtQuarterEnd: number | null;
  /**
   * Hidden information: the effect's existence reveals something no seat may know
   * yet (a Market Tip being true). No 'events/effect' event is emitted for it until
   * it is delivered, and a client view must strip undelivered secret effects.
   */
  secret: boolean;
  /** True once dispatched to the owner's internal action (then the owner must not apply it again from the outbox). */
  delivered: boolean;
  deliveryError: string | null;
}

export interface Tender {
  pendingId: string;
  drawer: SeatId;
  /** Sealed bids in cents (0 = pass), keyed by seat. */
  bids: Partial<Record<SeatId, Cents>>;
  openedTurn: number;
  /** The seats invited to bid (the pending decision then lists only those still to bid). */
  seats?: SeatId[];
}

/**
 * Inputs owned by other modules. A non-null value here (set with the internal
 * 'events/setInputs' action) overrides what the adapters read from the owner's
 * state; null means "read it from the owning module, or use the default".
 */
export interface CityInputs {
  cyclePhase: CyclePhase | null;
  mood: number | null;
  blightedWards: number[] | null;
  gentrifiedWards: number[] | null;
  /** Rent policy by ward id ('1'..'8'). */
  rentPolicy: Partial<Record<string, RentPolicy>> | null;
  /** Wards in which the Harbourmaster had an active ladder rung this quarter. */
  harbourmasterWards: number[] | null;
  /** Police Budget crime delta per quarter, −1 / 0 / +1. */
  policeBudgetCrimeDelta: number | null;
  baseRateBp: number | null;
}

export interface GazetteEdition {
  quarter: number;
  year: number;
  quarterOfYear: number;
  headlines: string[];
  /** The quarter's flows by reason (copy of ledger.quarterFlows at print time). */
  flows: Record<string, Cents>;
  moneySupply: Cents;
  crime: number[];
  wardsOnStrike: number[];
}

export interface EventsState {
  decks: Record<DeckName, Deck>;
  seats: Partial<Record<SeatId, SeatEvents>>;
  /** Mirror for readers: the condition kinds each seat holds (kept in sync with seats[seat].conditions). */
  conditions: Partial<Record<SeatId, ConditionKind[]>>;
  /** Mirror for readers: seats in the Debtors' Gaol. */
  inGaol: Partial<Record<SeatId, boolean>>;
  /** Crime 0..10 by ward (index = ward id − 1). */
  crime: number[];
  /** Towers standing per ward at the last crime update (to count Towers built). */
  towersAtLastUpdate: number[];
  strikes: Strike[];
  modifiers: Modifier[];
  cityConditions: CityCondition[];
  /** Wards that had an outage this quarter (cleared after the Gazette). */
  outageWards: number[];
  /** Utility id → last quarter its upkeep was skipped. */
  upkeepSkipped: Record<string, number>;
  policies: InsurancePolicy[];
  effects: Effect[];
  effectSeq: number;
  tender: Tender | null;
  inputs: CityInputs;
  /** Headlines this quarter (printed in the Gazette, then cleared). */
  headlines: string[];
  editions: GazetteEdition[];
  lastDisaster: { quarter: number; kind: string } | null;
}
