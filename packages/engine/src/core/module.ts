/**
 * The EngineModule interface: how a subsystem (property, banking, bourse, macro,
 * contracts, events, politics) plugs into the core. See src/modules/README.md.
 */
import type { Cents } from "../math/money";
import type { RngState } from "../math/rng";
import type { EngineErrorCode } from "./errors";
import type { PostOptions } from "./ledger";
import type {
  Action,
  DeepReadonly,
  DiceRoll,
  EntityId,
  GameConfig,
  GameEvent,
  GameState,
  JournalEntry,
  JsonObject,
  ModuleActions,
  ModuleName,
  ModuleStates,
  PendingDecision,
  PendingId,
  Posting,
  RngStreamName,
  SeatId,
} from "./types";

// ------------------------------------------------------------------ Pipelines

/** End-of-quarter pipeline, in the exact order of GAME_DESIGN §3.6. */
export const QUARTER_STEPS = [
  "debtService", //       1. interest accrues, payments fall due (loans, mortgages, bonds, Harbourmaster)
  "landTax", //           2. land tax is charged
  "utilities", //         3. utilities collect usage revenue and pay upkeep
  "earningsDividends", // 4. companies report earnings, then dividends are paid
  "stockPrices", //       5. stock prices make their quarterly update
  "cityIndices", //       6. LVIs, crime, mood and blight update
  "council", //           7. the Council sits
  "macro", //             8. the macro cycle ticks, the Exchequer moves the base rate
  "creditRatings", //     9. credit ratings are recalculated
  "strikesDisasters", // 10. strikes and disasters are rolled
  "gazette", //          11. the Gazette prints the quarterly edition
] as const;
export type QuarterStep = (typeof QUARTER_STEPS)[number];

/** Close of business, in the order of GAME_DESIGN §3.3 step 5. */
export const CLOSE_OF_BUSINESS_STEPS = [
  "contracts", //     contract triggers fire
  "margin", //        margin calls resolve
  "harbourmaster", // Harbourmaster escalation steps
  "conditions", //    conditions tick down
  "shortfall", //     any seat with negative cash enters the shortfall procedure (§15)
] as const;
export type CloseOfBusinessStep = (typeof CLOSE_OF_BUSINESS_STEPS)[number];

// ------------------------------------------------------------------ Hook payloads

export interface RollInfo extends DiceRoll {
  seat: SeatId;
  /** Doubles rolled so far this turn, including this roll. */
  doublesThisTurn: number;
}

/**
 * Returned by interceptRoll. If any module says move:false the token stays put
 * (Gaol, Infirmary, In Hiding) and the seat may not roll again this turn. If any
 * module says extraRoll:false, doubles do not grant another roll (e.g. leaving
 * the Gaol on doubles).
 */
export type RollVerdict = { move: false } | { move: true; extraRoll?: boolean };

export interface MoveOptions {
  /** Pay the Customs House stipend if the move passes or lands on square 0. Default true. */
  collectStipend?: boolean;
  /** Run onLand hooks at the destination. Default true. */
  land?: boolean;
}

/** One line of the in-game Docket: a concrete, currently legal action. */
export interface DocketItem {
  action: Action;
  label: string;
  /** Docket section, e.g. 'Property', 'Bourse', 'Loans'. */
  group: string;
  /** Up-front cash cost to the seat, if any (for display and AI). */
  cost?: Cents;
  /** Short plain-language explanation shown beside the Docket line. */
  hint?: string;
  /**
   * false = shown greyed out with `reason` (INTERFACE §7). Such items are never
   * returned by legalActions. Omitted means available.
   */
  available?: boolean;
  /** Why the item is unavailable (when available === false). */
  reason?: string | null;
}

export interface VictoryResult {
  winner: SeatId;
  reason: string;
}

export interface NewPending {
  kind: string;
  seats: SeatId[];
  data?: JsonObject;
}

// ------------------------------------------------------------------ Context

/**
 * Passed to every handler and hook. All writes go to the draft state of the
 * action being applied.
 */
export interface ModuleContext {
  /** The module this context was made for ('core' for core-originated calls). */
  readonly module: ModuleName | "core";
  /** The draft state (same object as the `state` argument). */
  readonly state: GameState;

  /** Post a balanced journal entry through the core ledger and emit 'core/journal'. */
  post(postings: Posting | readonly Posting[], reason: string, opts?: PostOptions): JournalEntry | null;
  /** Shorthand for one posting. */
  transfer(from: EntityId, to: EntityId, cents: Cents, reason: string, opts?: PostOptions): JournalEntry | null;
  /** Emit an event to the caller of apply(). */
  emit(event: GameEvent): void;
  /** The persistent RNG stream with this name (one stream per subsystem). Draws mutate it. */
  rng(stream: RngStreamName): RngState;
  /**
   * Route a sub-action to its owning module's handle() (by type prefix), e.g. the
   * events module dispatching { type: 'bourse/shock', ... } for a Gazette card.
   * Internal-only actions (listed in that module's internalActions) are allowed here.
   */
  dispatch(action: Action): void;
  /** Read-only view of another module's state. */
  read<K extends ModuleName>(name: K): DeepReadonly<ModuleStates[K]>;

  /** Add a blocking decision; returns its id. */
  addPending(p: NewPending): PendingId;
  /** Remove a pending decision (only the module that created it). */
  resolvePending(id: PendingId): void;
  /** Pending decisions created by this module. */
  myPending(): PendingDecision[];
  /** Change the seats or data of one of this module's own pending decisions (emits core/pendingUpdated). */
  updatePending(id: PendingId, patch: { seats?: SeatId[]; data?: JsonObject }): void;

  /** Liquidation-basis net worth of an entity across every registered module (ECONOMY_MATH §11). */
  netWorth(entity: EntityId): Cents;
  /** True when a module with this name is registered (not a no-op double is not distinguished). */
  hasModule(name: ModuleName): boolean;

  /** Move a seat forward by `steps` (negative = backwards, never collects the stipend). */
  moveBy(seat: SeatId, steps: number, opts?: MoveOptions): void;
  /** Move a seat to a square. Moving forward past square 0 collects the stipend if opts.collectStipend (default true). */
  moveTo(seat: SeatId, square: number, opts?: MoveOptions): void;
  /** Mark the active seat as having rolled this turn without rolling (skip-a-roll conditions). */
  forfeitRoll(seat: SeatId): void;
  /**
   * Mark a seat bankrupt (insolvency). It is skipped in turn order from now on. `shortfall`: what
   * its debts exceeded its assets by, cents (edition 3 decides a game whose last seats fail together by it).
   */
  declareBankrupt(seat: SeatId, shortfall?: number): void;

  /** Deterministic id: nextId('P') → 'P1', 'P2', ... */
  nextId(prefix: string): string;
  /** Intra-quarter fraction τ ∈ [0, 1) (ECONOMY_MATH §3). */
  quarterFraction(): number;
  /** Throw a typed EngineError. */
  fail(code: EngineErrorCode, message: string, details?: Record<string, unknown>): never;
}

/** The state handed to initState for drawing initial random values. */
export type RngFactory = (stream: RngStreamName) => RngState;

// ------------------------------------------------------------------ The module interface

export interface EngineModule<N extends ModuleName = ModuleName> {
  readonly name: N;

  /** Initial module state (plain JSON). May draw from rng streams; draws persist. */
  initState(config: GameConfig, rng: RngFactory): ModuleStates[N];

  /** After every module's initState and the core's opening postings; may post (e.g. company starting cash). */
  onGameStart?(state: GameState, ctx: ModuleContext): void;

  /**
   * Action types that players may NOT submit directly; only ctx.dispatch may
   * send them (e.g. 'bourse/shock').
   */
  readonly internalActions?: readonly string[];

  /**
   * Player actions any seat may take during another seat's turn (GAME_DESIGN
   * §3.7): Bourse orders and deals. The core refuses them from a seat that is not
   * the active seat while any decision is pending. Every player action listed in
   * neither this nor answerActions is own-turn only (src/core/turnRules.ts).
   */
  readonly offTurnActions?: readonly string[];
  /**
   * Optional: true when an action listed in offTurnActions is own-turn only in this game (a rules
   * edition may narrow the off-turn list, e.g. edition 3 trades shares on your own turn only).
   */
  readonly offTurnNarrowed?: (state: Readonly<GameState>, type: string) => boolean;
  /**
   * Player actions that answer something put to the seat (auction bids, a
   * pending choice, a rescue offer). The core never turn-gates them; the module
   * checks that the seat was asked.
   */
  readonly answerActions?: readonly string[];

  /**
   * Handle one of this module's own actions (type prefix '<name>/'). Validate
   * first and throw EngineError (ctx.fail) for illegal actions; then mutate.
   */
  handle(state: GameState, action: ModuleActions[N], ctx: ModuleContext): void;

  /** Start of a seat's turn (the morning post). Add pending items for things that need an answer. */
  onTurnStart?(state: GameState, seat: SeatId, ctx: ModuleContext): void;
  /** After the dice are thrown, before the token moves (not called on the third double). */
  interceptRoll?(state: GameState, roll: RollInfo, ctx: ModuleContext): RollVerdict | void;
  /** Third consecutive double: send the seat to the Gaol (events module). */
  onThreeDoubles?(state: GameState, seat: SeatId, ctx: ModuleContext): void;
  /** The seat's token arrived on `square` (a dice move, or a moveTo/moveBy with land). */
  onLand?(state: GameState, seat: SeatId, square: number, ctx: ModuleContext): void;
  /** One step of close of business for the active seat. */
  onCloseOfBusiness?(state: GameState, seat: SeatId, step: CloseOfBusinessStep, ctx: ModuleContext): void;
  /** A seat has just been declared bankrupt: release anything still waiting on it. */
  onSeatBankrupt?(state: GameState, seat: SeatId, ctx: ModuleContext): void;
  /** After close of business, just before the next seat's turn. */
  onTurnEnd?(state: GameState, seat: SeatId, ctx: ModuleContext): void;
  /** One step of the end-of-quarter pipeline. Every module is called for every step; switch on `step`. */
  onQuarterEnd?(state: GameState, step: QuarterStep, ctx: ModuleContext): void;
  /** A new quarter has begun (after core/quarterStarted, before its first turn). Not called for quarter 1: use onGameStart. */
  onQuarterStart?(state: GameState, ctx: ModuleContext): void;

  /**
   * This module's contribution to an entity's net worth (ECONOMY_MATH §11), in
   * cents, positive or negative. Count only the things this module prices (see
   * README: no double counting). Core counts cash.
   */
  netWorthContribution?(state: Readonly<GameState>, entity: EntityId): Cents;

  /** Concrete legal actions for the Docket / AI. Must only list actions that apply without error. */
  availableActions?(state: Readonly<GameState>, seat: SeatId): DocketItem[];

  /**
   * The full Docket for the UI (INTERFACE §7): every line this module would
   * show, the unavailable ones with available:false and a reason. Optional;
   * without it the Docket shows availableActions. Never used for legalActions.
   */
  docketLines?(state: Readonly<GameState>, seat: SeatId): DocketItem[];

  /** Optional instant victory (mayor, monopolist); checked after every quarter. Return null unless it is enabled in `config.instantVictories`. */
  victoryCheck?(state: Readonly<GameState>): VictoryResult | null;
}

/** Helper for authoring: `export const propertyModule = defineModule({ name: 'property', ... })`. */
export function defineModule<N extends ModuleName>(m: EngineModule<N>): EngineModule<N> {
  return m;
}
