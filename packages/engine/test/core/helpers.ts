import {
  MODULE_NAMES,
  createEngine,
  defineModule,
  type Action,
  type Engine,
  type EngineModule,
  type GameState,
  type ModuleName,
} from "../../src/index";

/**
 * The core tests exercise the core in isolation: every subsystem module is
 * replaced by a no-op double (empty state, no hooks, no Docket), so only the
 * core's own cash flows (starting cash, stipend) and phases are observed. The
 * real registry is exercised by test/integration and each module's own suite.
 */
export function noopModule(name: ModuleName): EngineModule<ModuleName> {
  return defineModule({
    name,
    initState: () => ({}) as never,
    handle(_s, action, ctx) {
      ctx.fail("UNKNOWN_ACTION", `no-op ${name} module does not handle ${(action as { type: string }).type}`);
    },
  }) as EngineModule<ModuleName>;
}

export const NOOP_MODULES: readonly EngineModule<ModuleName>[] = MODULE_NAMES.map(noopModule);

/** The core-only engine (every module a no-op double). */
export const engine: Engine = createEngine(NOOP_MODULES);
export const newGame = engine.newGame;
export const apply = engine.apply;
export const replay = engine.replay;

/** Take the first legal action for the active seat (roll if possible, else end turn). */
export function step(engine: Engine, s: GameState): GameState {
  const actions = engine.legalActions(s, s.turn.active);
  const a = actions.find((x) => x.type === "core/roll") ?? actions.find((x) => x.type === "core/endTurn");
  if (!a) throw new Error(`no core action available in phase ${s.turn.phase}`);
  return engine.apply(s, a).state;
}

/** Play until `stop` returns true (or the game ends / the budget runs out), recording the actions. */
export function playUntil(
  engine: Engine,
  s: GameState,
  stop: (s: GameState) => boolean,
  budget = 100_000,
): { state: GameState; actions: Action[] } {
  const actions: Action[] = [];
  for (let i = 0; i < budget && s.status === "playing" && !stop(s); i++) {
    const legal = engine.legalActions(s, s.turn.active);
    const a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn");
    if (!a) throw new Error(`stuck in phase ${s.turn.phase}`);
    actions.push(a);
    s = engine.apply(s, a).state;
  }
  return { state: s, actions };
}

/** The core-only engine with some no-op modules replaced by test doubles. */
export function engineWith(overrides: EngineModule<ModuleName>[]): Engine {
  const byName = new Map(overrides.map((m) => [m.name, m]));
  return createEngine(NOOP_MODULES.map((m) => byName.get(m.name) ?? m));
}

export { defineModule };
