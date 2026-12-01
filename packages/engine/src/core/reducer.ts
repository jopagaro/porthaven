/**
 * The reducer: newGame(config) and apply(state, action) → { state, events }.
 *
 * apply() deep-clones the state, routes the action (core actions here, module
 * actions to their module by type prefix), runs drive() to advance automatic
 * phases, checks invariants and returns the new state plus the events emitted.
 * An illegal action throws EngineError and leaves the input state untouched.
 */
import { STREAMS, createRng } from "../math/rng";
import type { Cents } from "../math/money";
import { deepClone } from "./clone";
import { listedCompanies, makeConfig, roundsPerQuarter, seatIdOf, startingCash, validateConfig, type ConfigInput } from "./config";
import { fail } from "./errors";
import { assertInvariants } from "./invariants";
import { journalEvent, openAccount, post } from "./ledger";
import type { DocketItem, EngineModule } from "./module";
import { netWorthWith } from "./networth";
import { MODULES, type ModuleList } from "./registry";
import { gateAvailable, gateLines, turnRefusal } from "./turnRules";
import { actionPrefix, emit, getStream, makeRuntime, routeAction, type Runtime } from "./runtime";
import { initLots, listCompany } from "./tables";
import { beginCloseOfBusiness, canEndTurn, canRoll, doRoll, drive, openGame, seatState } from "./turn";
import type { Action, ApplyResult, EntityId, GameConfig, GameState, ModuleName, ModuleStates, SeatId } from "./types";
import { SECTOR_IDS } from "./types";

export interface ApplyOptions {
  /** Check invariants M/S/B etc. after the action (default true; the sim harness may turn it off). */
  checkInvariants?: boolean;
}

export interface Engine {
  readonly modules: ModuleList;
  /** A fresh game at seat s0's desk phase. */
  newGame(config: GameConfig | ConfigInput): GameState;
  /** newGame, plus the opening events. */
  start(config: GameConfig | ConfigInput): ApplyResult;
  apply(state: GameState, action: Action, opts?: ApplyOptions): ApplyResult;
  /** Concrete legal actions for a seat (core + every module's availableActions). */
  legalActions(state: GameState, seat: SeatId): Action[];
  /** The Docket: the currently legal actions with labels (core + every module's availableActions). */
  docket(state: GameState, seat: SeatId): DocketItem[];
  /**
   * The UI Docket (INTERFACE §7): like docket, plus the lines modules show
   * greyed out (available === false, with a reason) via their docketLines hook.
   */
  fullDocket(state: GameState, seat: SeatId): DocketItem[];
  netWorth(state: GameState, entity: EntityId): Cents;
  /** Replay an action log from a config. Same config + same actions → identical state. */
  replay(config: GameConfig | ConfigInput, actions: readonly Action[], opts?: ApplyOptions): GameState;
}

function isFullConfig(c: GameConfig | ConfigInput): c is GameConfig {
  return Array.isArray(c.seats) && typeof c.seed === "number" && Array.isArray((c as Partial<GameConfig>).instantVictories) && "rules" in c && c.rules !== undefined && "mortgageRule" in c.rules && c.seats.every((s) => "kind" in s && "vices" in s);
}

export function createEngine(modules: ModuleList = MODULES): Engine {
  function start(input: GameConfig | ConfigInput): ApplyResult {
    const config: GameConfig = deepClone(isFullConfig(input) ? input : makeConfig(input));
    validateConfig(config);
    const n = config.seats.length;
    const rng: GameState["rng"] = {};
    for (const s of STREAMS) rng[s] = createRng(config.seed, s);

    const state: GameState = {
      version: 1,
      config,
      status: "playing",
      seats: config.seats.map((s, i) => ({
        id: seatIdOf(i),
        name: s.name,
        kind: s.kind,
        ink: s.ink,
        background: s.background,
        position: 0,
        status: "active",
      })),
      turn: {
        active: "s0",
        phase: "morningPost",
        turnNumber: 0,
        doublesThisTurn: 0,
        rolled: false,
        mayRollAgain: false,
        lastRoll: null,
        cobStep: 0,
      },
      clock: {
        quarter: 1,
        quarterOfYear: 1,
        year: 1,
        roundsPerQuarter: roundsPerQuarter(n),
        round: 1,
        turnsThisQuarter: 0,
        quarterStep: null,
      },
      ledger: { cash: {}, seq: 0, quarterFlows: {}, entityFlows: {} },
      lots: initLots(),
      shares: { outstanding: {}, holdings: {} },
      bonds: { issues: {}, holdings: {} },
      positions: {},
      pending: [],
      rng,
      ids: {},
      modules: {} as ModuleStates,
      result: null,
    };

    // Accounts: seats, sectors, listed companies (all shares start with the public).
    for (const s of state.seats) openAccount(state, s.id);
    for (const id of SECTOR_IDS) openAccount(state, id);
    for (const c of listedCompanies(config)) listCompany(state, c.ticker, c.shares, "ECONOMY");

    // Module state.
    const rngFactory = (name: string) => getStream(state, name);
    const seen = new Set<string>();
    for (const m of modules) {
      seen.add(m.name);
      (state.modules as unknown as Record<string, unknown>)[m.name] = m.initState(config, rngFactory);
    }
    for (const name of ["property", "banking", "bourse", "macro", "contracts", "events", "politics"] as ModuleName[])
      if (!seen.has(name)) (state.modules as unknown as Record<string, unknown>)[name] = {};

    const rt = makeRuntime(state, modules);
    emit(rt, { type: "core/gameStarted", seats: state.seats.map((s) => s.id), seed: config.seed });
    // Starting cash (§3.2): Exchequer → seat.
    for (const s of state.seats) {
      const e = post(state, { from: "EXCHEQUER", to: s.id, cents: startingCash(s.background) }, "core:startingCash");
      if (e) emit(rt, journalEvent(e));
    }
    openGame(rt);
    assertInvariants(state);
    return { state, events: rt.events };
  }

  function applyCore(rt: Runtime, action: Action): void {
    const st = rt.state;
    const seat = (action as { seat?: SeatId }).seat;
    if (!seat) fail("INVALID_ARGUMENT", `${action.type} needs a seat`);
    if (st.turn.active !== seat) fail("NOT_YOUR_TURN", `it is ${st.turn.active}'s turn, not ${seat}'s`);
    if (st.pending.length > 0)
      fail("PENDING_DECISION", `waiting on ${st.pending.map((p) => `${p.module}/${p.kind}`).join(", ")}`, {
        pending: st.pending.map((p) => p.id),
      });
    switch (action.type) {
      case "core/roll":
        if (!canRoll(st, seat)) fail("WRONG_PHASE", `cannot roll in phase ${st.turn.phase}${st.turn.rolled ? " (already rolled)" : ""}`);
        doRoll(rt, seat);
        return;
      case "core/endTurn":
        if (!canEndTurn(st, seat))
          fail("WRONG_PHASE", st.turn.mayRollAgain ? "doubles: roll again first" : `cannot end turn in phase ${st.turn.phase}`);
        beginCloseOfBusiness(rt);
        return;
      default:
        fail("UNKNOWN_ACTION", `unknown core action ${(action as { type: string }).type}`);
    }
  }

  function apply(state: GameState, action: Action, opts: ApplyOptions = {}): ApplyResult {
    if (state.status !== "playing") fail("GAME_OVER", "the game is over");
    if (!action || typeof (action as { type?: unknown }).type !== "string") fail("UNKNOWN_ACTION", "action must have a string type");
    const draft = deepClone(state);
    const rt = makeRuntime(draft, modules);
    const seat = (action as { seat?: unknown }).seat;
    if (seat !== undefined) {
      if (typeof seat !== "string" || !draft.seats.some((s) => s.id === seat)) fail("INVALID_ARGUMENT", `no seat ${String(seat)}`);
      if (seatState(draft, seat as SeatId).status === "bankrupt") fail("SEAT_BANKRUPT", `${seat} is bankrupt`);
    }
    if (actionPrefix(action.type) === "core") applyCore(rt, action);
    else {
      // Whose turn it is (GAME_DESIGN §3.7): own-turn actions, and off-turn ones behind a pending decision.
      const t = turnRefusal(modules, draft, action);
      if (t) fail(t.code, t.message, { reason: t.reason });
      routeAction(rt, action, false);
    }
    drive(rt);
    if (opts.checkInvariants !== false) assertInvariants(draft);
    return { state: draft, events: rt.events };
  }

  function docket(state: GameState, seat: SeatId): DocketItem[] {
    if (state.status !== "playing") return [];
    const items: DocketItem[] = [];
    if (canRoll(state, seat))
      items.push({ action: { type: "core/roll", seat }, label: state.turn.mayRollAgain ? "Roll again (doubles)" : "Roll the dice", group: "Turn" });
    if (canEndTurn(state, seat)) items.push({ action: { type: "core/endTurn", seat }, label: "Close the books (end turn)", group: "Turn" });
    for (const m of modules as readonly EngineModule[]) {
      if (m.availableActions) items.push(...gateAvailable(modules, state, m.availableActions(state, seat)));
    }
    return items;
  }

  /** The UI Docket: core lines, then each module's full Docket (greyed lines included) or its available actions. */
  function fullDocket(state: GameState, seat: SeatId): DocketItem[] {
    if (state.status !== "playing") return [];
    const items = docket(state, seat).filter((i) => i.action.type.startsWith("core/"));
    for (const m of modules as readonly EngineModule[]) {
      if (m.docketLines) items.push(...gateLines(modules, state, m.docketLines(state, seat)));
      else if (m.availableActions) items.push(...gateLines(modules, state, m.availableActions(state, seat)));
    }
    return items;
  }

  return {
    modules,
    start,
    newGame: (config) => start(config).state,
    apply,
    legalActions: (state, seat) => docket(state, seat).filter((i) => i.available !== false).map((i) => i.action),
    docket,
    fullDocket,
    netWorth: (state, entity) => netWorthWith(modules, state, entity),
    replay(config, actions, opts) {
      let s = start(config).state;
      for (const a of actions) s = apply(s, a, opts).state;
      return s;
    },
  };
}

/** The default engine, wired to every module in the registry. */
export const engine: Engine = createEngine(MODULES);
export const newGame = engine.newGame;
export const startGame = engine.start;
export const apply = engine.apply;
export const legalActions = engine.legalActions;
export const docket = engine.docket;
export const fullDocket = engine.fullDocket;
export const netWorth = engine.netWorth;
export const replay = engine.replay;
