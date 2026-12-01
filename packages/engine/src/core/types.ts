/**
 * Core types for the Lien & Ledger engine.
 *
 * GameState is a plain JSON tree (no classes, no Maps, no undefined values where
 * avoidable, no floats in money). The reducer clones it before every action, so
 * handlers and hooks mutate the clone ("draft") in place.
 *
 * Each module contributes:
 *   - its state type   (src/modules/<name>/state.ts)   -> GameState.modules[<name>]
 *   - its action union (src/modules/<name>/actions.ts) -> Action
 *   - its event union  (src/modules/<name>/actions.ts) -> GameEvent
 */
import type { Cents, Bp } from "../math/money";
import type { RngState, StreamName } from "../math/rng";

import type { PropertyState } from "../modules/property/state";
import type { BankingState } from "../modules/banking/state";
import type { BourseState } from "../modules/bourse/state";
import type { MacroState } from "../modules/macro/state";
import type { ContractsState } from "../modules/contracts/state";
import type { EventsState } from "../modules/events/state";
import type { PoliticsState } from "../modules/politics/state";

import type { PropertyAction, PropertyEvent } from "../modules/property/actions";
import type { BankingAction, BankingEvent } from "../modules/banking/actions";
import type { BourseAction, BourseEvent } from "../modules/bourse/actions";
import type { MacroAction, MacroEvent } from "../modules/macro/actions";
import type { ContractsAction, ContractsEvent } from "../modules/contracts/actions";
import type { EventsAction, EventsEvent } from "../modules/events/actions";
import type { PoliticsAction, PoliticsEvent } from "../modules/politics/actions";

export type { Cents, Bp };

// ------------------------------------------------------------------ JSON helpers

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [k: string]: JsonValue };
export type JsonObject = { [k: string]: JsonValue };

export type DeepReadonly<T> = T extends (infer U)[]
  ? readonly DeepReadonly<U>[]
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

// ------------------------------------------------------------------ Entity ids

/** Seats are 's0'..'s7', in turn order. */
export type SeatId = "s0" | "s1" | "s2" | "s3" | "s4" | "s5" | "s6" | "s7";
export const SEAT_IDS: readonly SeatId[] = ["s0", "s1", "s2", "s3", "s4", "s5", "s6", "s7"];

/**
 * Sector accounts. EXCHEQUER, ECONOMY and HARBOURMASTER (a sub-account of the
 * Economy, kept separate so his book is visible) MAY go negative: a negative
 * balance is money they created. ESCROW (the Bureau of Deeds) may not.
 */
export type SectorId = "EXCHEQUER" | "ECONOMY" | "HARBOURMASTER" | "ESCROW";
export const SECTOR_IDS: readonly SectorId[] = ["EXCHEQUER", "ECONOMY", "HARBOURMASTER", "ESCROW"];
/** Sectors whose cash may be negative (ECONOMY_MATH §2.1). */
export const MONEY_CREATING_SECTORS: readonly SectorId[] = ["EXCHEQUER", "ECONOMY", "HARBOURMASTER"];

/** Companies are identified by ticker ('PTC', 'MBP', ...). 'MBP' is both the bank and a listed company. */
export type Ticker = string;

/** Any account holder: a seat, a company ticker, or a sector. */
export type EntityId = SeatId | SectorId | Ticker;

export type BondId = string;
export type PositionId = string;
export type PendingId = string;

// ------------------------------------------------------------------ Config

export type BackgroundId =
  | "oldMoney"
  | "selfMade"
  | "exBanker"
  | "unionMan"
  | "barrister"
  | "speculator"
  | "partyMan"
  | "harbourRat";

/**
 * Optional instant victories (GAME_DESIGN §16.2), switched on by the host at setup.
 * There is no time limit: a game always ends when one solvent magnate is left, or
 * earlier when an enabled instant victory fires.
 */
export type InstantVictory = "mayor" | "monopolist";
export const INSTANT_VICTORIES: readonly InstantVictory[] = ["mayor", "monopolist"];

export interface SeatConfig {
  name: string;
  kind: "human" | "ai";
  /** Ink colour id or hex, used for ownership marks only. */
  ink: string;
  /** Solo games only (§16.3); always null when more than one human is seated. */
  background: BackgroundId | null;
  /** AI personality id (ai package); null for humans. */
  personality: string | null;
  /** Vice ids (§16.3), interpreted by whichever module owns the vice. Solo games only. */
  vices: string[];
}

export interface RuleToggles {
  harbourmaster: boolean;
  bribery: boolean;
  mortgageRule: "classic" | "modern";
  /** §15.4 comeback rule. */
  comeback: boolean;
  /** §16.2 secret objectives. */
  secretObjectives: boolean;
  /**
   * Edition 3 (docs/MULTIPLAYER_ECONOMY.md §2): the "Full Exchange" setting. On (the default when
   * absent), shorts, margin, the opening bell, rumours, the Bourse Commission and its insider rule,
   * seat and corporate bonds, IPOs and the takeover defences are in play; off, they are refused.
   * Editions 1–2 ignore it (everything is in play).
   */
  fullExchange?: boolean;
}

export interface GameConfig {
  /** 2..8 seats in turn order; seat i becomes SeatId `s${i}`. */
  seats: SeatConfig[];
  /** Enabled instant victories (may be empty). There is no game length (§16.1). */
  instantVictories: InstantVictory[];
  rules: RuleToggles;
  /** uint32 seed. */
  seed: number;
  /**
   * Which edition of the rules this game was started under (absent = the
   * current edition). A save from an older edition replays with its own rules,
   * so it still matches its hash. Edition 1: every audit fined at least 10% of
   * net worth; edition 2 (2026-11-28): only the Scandal-75 audit does.
   */
  rulesVersion?: number;
}

// ------------------------------------------------------------------ Seats, turn, clock

export interface SeatState {
  id: SeatId;
  name: string;
  kind: "human" | "ai";
  ink: string;
  background: BackgroundId | null;
  /** Board square 0..39. */
  position: number;
  status: "active" | "bankrupt";
}

/**
 * Turn phases (GAME_DESIGN §3.3). 'roll' and 'move' are transient inside a
 * `core/roll` action; 'quarterEnd' runs the §3.6 pipeline; 'gameOver' is terminal.
 */
export type Phase =
  | "morningPost"
  | "desk"
  | "roll"
  | "move"
  | "resolve"
  | "closeOfBusiness"
  | "quarterEnd"
  | "gameOver";

export interface DiceRoll {
  d1: number;
  d2: number;
  total: number;
  doubles: boolean;
}

export interface TurnState {
  active: SeatId;
  phase: Phase;
  /** Global turn counter, 1-based. */
  turnNumber: number;
  /** Doubles rolled so far this turn. */
  doublesThisTurn: number;
  /** True once the seat has rolled (or forfeited its roll) this turn. */
  rolled: boolean;
  /** True when the last roll was doubles and the seat may roll again. */
  mayRollAgain: boolean;
  lastRoll: DiceRoll | null;
  /** Close-of-business steps already run this turn (index into CLOSE_OF_BUSINESS_STEPS). */
  cobStep: number;
}

export interface ClockState {
  /** Absolute quarter, 1-based (Q1 Y1 = 1). */
  quarter: number;
  /** 1..4 */
  quarterOfYear: number;
  /** 1-based */
  year: number;
  roundsPerQuarter: number;
  /**
   * Edition 3: rounds played in all earlier quarters (set at each quarter's close). Edition 3
   * changes roundsPerQuarter as seats go bankrupt, so absolute rounds are counted from this
   * rather than (quarter − 1) × roundsPerQuarter. Absent before the first quarter-end, and always
   * absent under editions 1–2.
   */
  roundsBefore?: number;
  /** Round within the quarter, 1-based. */
  round: number;
  /** Turns completed in this quarter (for the intra-quarter fraction τ). */
  turnsThisQuarter: number;
  /** Next index into QUARTER_STEPS while phase === 'quarterEnd', else null. */
  quarterStep: number | null;
}

// ------------------------------------------------------------------ Ledger

export interface Posting {
  from: EntityId;
  to: EntityId;
  /** Positive safe-integer cents. Zero postings are dropped. */
  cents: Cents;
  memo?: string;
}

export interface JournalEntry {
  seq: number;
  /** Convention: '<module>:<what>', e.g. 'core:stipend', 'property:rent'. */
  reason: string;
  /** Optional reference (square, position id, contract id, ...). */
  ref: string | null;
  postings: Posting[];
  quarter: number;
  turn: number;
}

export interface LedgerState {
  cash: Record<EntityId, Cents>;
  /** Last journal sequence number used. */
  seq: number;
  /** Σ cents posted this quarter, by reason (reset after the Gazette step). */
  quarterFlows: Record<string, Cents>;
  /**
   * Per-entity flows this quarter: entityFlows[entity][reason] = { in, out }
   * (cents received / paid under that reason). Reset with quarterFlows after
   * the Gazette step. Used for interest coverage (ECONOMY_MATH §6.1).
   */
  entityFlows: Record<EntityId, Record<string, EntityFlow>>;
}

export interface EntityFlow {
  in: Cents;
  out: Cents;
}

// ------------------------------------------------------------------ Shared ownership tables

export type DevLevel = 0 | 1 | 2 | 3 | 4;

export interface LotState {
  square: number;
  /** null = unowned (held by the city). */
  owner: EntityId | null;
  level: DevLevel;
  mortgaged: boolean;
  underConstruction: boolean;
  /** Total build spend in cents (for assessed value). */
  buildSpend: Cents;
}

export interface ShareRegistry {
  outstanding: Record<Ticker, number>;
  /** holdings[entity][ticker] = share count. Invariant S: Σ = outstanding. */
  holdings: Record<EntityId, Record<Ticker, number>>;
}

export interface BondIssue {
  id: BondId;
  issuer: EntityId;
  /** Face per unit, cents (ƒ100 = 10000). */
  faceCents: Cents;
  couponBp: Bp;
  issuedQuarter: number;
  maturityQuarter: number;
  unitsOutstanding: number;
  status: "active" | "matured" | "defaulted";
  /** Which module created it. */
  module: ModuleName;
}

export interface BondRegistry {
  issues: Record<BondId, BondIssue>;
  /** holdings[entity][bondId] = units. Invariant B: Σ = unitsOutstanding. */
  holdings: Record<EntityId, Record<BondId, number>>;
}

export type Collateral =
  | { kind: "lot"; square: number }
  | { kind: "shares"; ticker: Ticker; qty: number }
  | { kind: "bonds"; bond: BondId; units: number }
  | { kind: "cash"; cents: Cents }
  | { kind: "position"; position: PositionId };

/**
 * A two-sided claim: loans, mortgages, Harbourmaster debts, options, shorts,
 * margin, liens, contract obligations. One object referenced by both sides
 * (invariant L). Only `module` mutates it; anyone may read it.
 */
export interface Position {
  id: PositionId;
  kind: string;
  module: ModuleName;
  /** The side that is owed / long. */
  creditor: EntityId;
  /** The side that owes / short. */
  debtor: EntityId;
  /** Outstanding principal in cents (0 when not applicable). */
  principal: Cents;
  collateral: Collateral | null;
  /** Rank in the insolvency waterfall (ECONOMY_MATH §12.1). */
  seniority: "secured" | "tax" | "judgment" | "unsecured" | "subordinated";
  status: "open" | "closed" | "defaulted";
  openedQuarter: number;
  /** Module-specific, JSON-only terms. */
  terms: JsonObject;
}

// ------------------------------------------------------------------ Pending decisions

/**
 * A decision the game is waiting on (buy-or-auction, an auction, an Assessor
 * choice, a shortfall, a council vote...). While any pending decision exists the
 * active seat cannot roll or end its turn, and the CoB / quarter pipelines pause.
 */
export interface PendingDecision {
  id: PendingId;
  module: ModuleName;
  kind: string;
  /** Seats expected to act (may be several, e.g. bidders). */
  seats: SeatId[];
  data: JsonObject;
  createdTurn: number;
}

// ------------------------------------------------------------------ Modules

export type ModuleName = "property" | "banking" | "bourse" | "macro" | "contracts" | "events" | "politics";
export const MODULE_NAMES: readonly ModuleName[] = [
  "property",
  "banking",
  "bourse",
  "macro",
  "contracts",
  "events",
  "politics",
];

export interface ModuleStates {
  property: PropertyState;
  banking: BankingState;
  bourse: BourseState;
  macro: MacroState;
  contracts: ContractsState;
  events: EventsState;
  politics: PoliticsState;
}

export interface ModuleActions {
  property: PropertyAction;
  banking: BankingAction;
  bourse: BourseAction;
  macro: MacroAction;
  contracts: ContractsAction;
  events: EventsAction;
  politics: PoliticsAction;
}

export interface ModuleEvents {
  property: PropertyEvent;
  banking: BankingEvent;
  bourse: BourseEvent;
  macro: MacroEvent;
  contracts: ContractsEvent;
  events: EventsEvent;
  politics: PoliticsEvent;
}

// ------------------------------------------------------------------ Game state

export interface GameResult {
  winner: SeatId | null;
  reason: string;
  /** Final net worth by seat (cents). */
  netWorth: Partial<Record<SeatId, Cents>>;
}

export interface GameState {
  version: 1;
  config: GameConfig;
  status: "playing" | "over";
  seats: SeatState[];
  turn: TurnState;
  clock: ClockState;
  ledger: LedgerState;
  lots: LotState[];
  shares: ShareRegistry;
  bonds: BondRegistry;
  positions: Record<PositionId, Position>;
  pending: PendingDecision[];
  /** One RNG stream per subsystem; created lazily by name. */
  rng: Record<string, RngState>;
  /** Monotonic id counters by prefix (nextId). */
  ids: Record<string, number>;
  modules: ModuleStates;
  result: GameResult | null;
}

/** RNG stream names: the standard six, plus any module-specific name. */
export type RngStreamName = StreamName | (string & {});

// ------------------------------------------------------------------ Actions & events

/** Every action has a namespaced type '<module>/<verb>' (core actions use 'core/'). */
export interface ActionBase {
  type: string;
  /** The acting seat, for player actions. Internal sub-actions may omit it. */
  seat?: SeatId;
}

export type CoreAction =
  | { type: "core/roll"; seat: SeatId }
  | { type: "core/endTurn"; seat: SeatId };

export type Action =
  | CoreAction
  | PropertyAction
  | BankingAction
  | BourseAction
  | MacroAction
  | ContractsAction
  | EventsAction
  | PoliticsAction;

export type CoreEvent =
  | { type: "core/gameStarted"; seats: SeatId[]; seed: number }
  | { type: "core/turnStarted"; seat: SeatId; turnNumber: number; quarter: number; round: number }
  | { type: "core/phaseChanged"; seat: SeatId; phase: Phase }
  | { type: "core/diceRolled"; seat: SeatId; d1: number; d2: number; total: number; doubles: boolean; doublesThisTurn: number }
  | { type: "core/threeDoubles"; seat: SeatId }
  | { type: "core/rollHeld"; seat: SeatId }
  | { type: "core/moved"; seat: SeatId; from: number; to: number; steps: number; passedStart: boolean; direct: boolean }
  | { type: "core/stipendPaid"; seat: SeatId; cents: Cents; landed: boolean }
  | { type: "core/landed"; seat: SeatId; square: number }
  | { type: "core/turnEnded"; seat: SeatId; turnNumber: number }
  | { type: "core/quarterStep"; quarter: number; step: string }
  | { type: "core/quarterEnded"; quarter: number; moneySupply: Cents }
  | { type: "core/quarterStarted"; quarter: number; year: number; quarterOfYear: number }
  | { type: "core/journal"; entry: JournalEntry }
  | { type: "core/pendingAdded"; pending: PendingDecision }
  | { type: "core/pendingUpdated"; pending: PendingDecision }
  | { type: "core/pendingResolved"; id: PendingId; module: ModuleName; kind: string }
  | { type: "core/seatBankrupt"; seat: SeatId }
  | { type: "core/gameOver"; result: GameResult };

export type GameEvent =
  | CoreEvent
  | PropertyEvent
  | BankingEvent
  | BourseEvent
  | MacroEvent
  | ContractsEvent
  | EventsEvent
  | PoliticsEvent;

export interface ApplyResult {
  state: GameState;
  events: GameEvent[];
}
