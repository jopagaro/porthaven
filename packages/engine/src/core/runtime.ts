/**
 * The per-apply runtime: the draft state, the event buffer, the module list, and
 * the ModuleContext factory. Internal to the core; modules only ever see
 * ModuleContext.
 */
import { createRng, type RngState } from "../math/rng";
import type { Cents } from "../math/money";
import { EngineError, fail } from "./errors";
import { post, journalEvent, transfer, type PostOptions } from "./ledger";
import type { EngineModule, ModuleContext, NewPending } from "./module";
import type { ModuleList } from "./registry";
import { nextId } from "./tables";
import { netWorthWith } from "./networth";
import { forfeitRoll, markBankrupt, moveSeat, moveSeatTo, quarterFraction } from "./turn";
import type {
  Action,
  DeepReadonly,
  EntityId,
  GameEvent,
  GameState,
  ModuleName,
  ModuleStates,
  PendingDecision,
  Posting,
  RngStreamName,
  SeatId,
} from "./types";

export const MAX_DISPATCH_DEPTH = 32;

export interface Runtime {
  state: GameState;
  events: GameEvent[];
  modules: ModuleList;
  byName: Map<string, EngineModule<ModuleName>>;
  depth: number;
  /**
   * Seats declared bankrupt during this action, in order, with their shortfall (debts the estate
   * could not pay) when the declaring module gave one. Edition 3 decides a game whose last seats all
   * fail at once from it (finishGame).
   */
  bankruptNow: Array<{ seat: SeatId; shortfall: number | null }>;
}

export function makeRuntime(state: GameState, modules: ModuleList): Runtime {
  const byName = new Map<string, EngineModule<ModuleName>>();
  for (const m of modules) {
    if (byName.has(m.name)) throw new Error(`duplicate module ${m.name}`);
    byName.set(m.name, m);
  }
  return { state, events: [], modules, byName, depth: 0, bankruptNow: [] };
}

export function emit(rt: Runtime, e: GameEvent): void {
  rt.events.push(e);
}

/** The persistent RNG stream `name`, created from the game seed on first use. */
export function getStream(state: GameState, name: RngStreamName): RngState {
  let s = state.rng[name];
  if (!s) {
    s = createRng(state.config.seed, name);
    state.rng[name] = s;
  }
  return s;
}

function enter(rt: Runtime): void {
  rt.depth += 1;
  if (rt.depth > MAX_DISPATCH_DEPTH) fail("DISPATCH_DEPTH", `dispatch / landing recursion deeper than ${MAX_DISPATCH_DEPTH}`);
}

/** Split 'property/buy' → 'property'. */
export function actionPrefix(type: string): string {
  const i = type.indexOf("/");
  return i <= 0 ? "" : type.slice(0, i);
}

/** Route a module action to its owner's handle(). `internal` = came from ctx.dispatch. */
export function routeAction(rt: Runtime, action: Action, internal: boolean): void {
  const type = (action as { type: unknown }).type;
  if (typeof type !== "string") fail("UNKNOWN_ACTION", "action has no type");
  const prefix = actionPrefix(type);
  if (prefix === "core") fail("ILLEGAL_ACTION", `core actions cannot be dispatched by modules (${type})`);
  const m = rt.byName.get(prefix);
  if (!m) fail("UNKNOWN_ACTION", `no module handles ${type}`);
  if (!internal && m.internalActions?.includes(type)) fail("ILLEGAL_ACTION", `${type} is internal-only`);
  enter(rt);
  try {
    m.handle(rt.state, action as never, ctxFor(rt, m.name));
  } finally {
    rt.depth -= 1;
  }
}

/** Run `fn` for every module that defines hook `k`, in registry order. */
export function forEachHook<K extends keyof EngineModule>(
  rt: Runtime,
  k: K,
  fn: (m: EngineModule<ModuleName>, ctx: ModuleContext) => void,
): void {
  for (const m of rt.modules) {
    if (typeof m[k] === "function") fn(m, ctxFor(rt, m.name));
  }
}

export function addPending(rt: Runtime, module: ModuleName, p: NewPending): string {
  const st = rt.state;
  const pending: PendingDecision = {
    id: nextId(st, "D"),
    module,
    kind: p.kind,
    seats: [...p.seats],
    data: p.data ?? {},
    createdTurn: st.turn.turnNumber,
  };
  st.pending.push(pending);
  emit(rt, { type: "core/pendingAdded", pending });
  return pending.id;
}

export function resolvePending(rt: Runtime, by: ModuleName | "core", id: string): void {
  const st = rt.state;
  const i = st.pending.findIndex((p) => p.id === id);
  if (i < 0) fail("INVALID_ARGUMENT", `no pending decision ${id}`);
  const p = st.pending[i]!;
  if (by !== "core" && p.module !== by) fail("ILLEGAL_ACTION", `${by} cannot resolve ${p.module}'s pending ${id}`);
  st.pending.splice(i, 1);
  emit(rt, { type: "core/pendingResolved", id, module: p.module, kind: p.kind });
}

export function ctxFor(rt: Runtime, module: ModuleName | "core"): ModuleContext {
  const ctx: ModuleContext = {
    module,
    get state() {
      return rt.state;
    },
    post(postings: Posting | readonly Posting[], reason: string, opts?: PostOptions) {
      const e = post(rt.state, postings, reason, opts);
      if (e) emit(rt, journalEvent(e));
      return e;
    },
    transfer(from: EntityId, to: EntityId, cents: Cents, reason: string, opts?: PostOptions) {
      const e = transfer(rt.state, from, to, cents, reason, opts);
      if (e) emit(rt, journalEvent(e));
      return e;
    },
    emit(event: GameEvent) {
      emit(rt, event);
    },
    rng(stream: RngStreamName) {
      return getStream(rt.state, stream);
    },
    dispatch(action: Action) {
      routeAction(rt, action, true);
    },
    read<K extends ModuleName>(name: K) {
      return rt.state.modules[name] as DeepReadonly<ModuleStates[K]>;
    },
    addPending(p: NewPending) {
      if (module === "core") fail("ILLEGAL_ACTION", "core context cannot own pending decisions");
      return addPending(rt, module, p);
    },
    resolvePending(id: string) {
      resolvePending(rt, module, id);
    },
    myPending() {
      return rt.state.pending.filter((p) => p.module === module);
    },
    updatePending(id, patch) {
      const p = rt.state.pending.find((x) => x.id === id);
      if (!p) fail("INVALID_ARGUMENT", `no pending decision ${id}`);
      if (module !== "core" && p.module !== module) fail("ILLEGAL_ACTION", `${module} cannot update ${p.module}'s pending ${id}`);
      if (patch.seats) p.seats = [...patch.seats];
      if (patch.data) p.data = patch.data;
      emit(rt, { type: "core/pendingUpdated", pending: p });
    },
    netWorth(entity: EntityId) {
      return netWorthWith(rt.modules, rt.state, entity);
    },
    hasModule(name: ModuleName) {
      return rt.byName.has(name);
    },
    moveBy(seat: SeatId, steps: number, opts = {}) {
      moveSeat(rt, seat, steps, opts);
    },
    moveTo(seat: SeatId, square: number, opts = {}) {
      moveSeatTo(rt, seat, square, opts);
    },
    forfeitRoll(seat: SeatId) {
      forfeitRoll(rt, seat);
    },
    declareBankrupt(seat: SeatId, shortfall?: number) {
      markBankrupt(rt, seat, shortfall);
    },
    nextId(prefix: string) {
      return nextId(rt.state, prefix);
    },
    quarterFraction() {
      return quarterFraction(rt.state);
    },
    fail(code, message, details) {
      throw new EngineError(code, message, details ?? null);
    },
  };
  return ctx;
}
