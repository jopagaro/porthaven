import {
  MODULES,
  createEngine,
  defineModule,
  type Action,
  type Engine,
  type EngineModule,
  type GameState,
  type ModuleName,
} from "../../src/index";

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

/** Replace some registry modules with test doubles. */
export function engineWith(overrides: EngineModule<ModuleName>[]): Engine {
  const byName = new Map(overrides.map((m) => [m.name, m]));
  return createEngine(MODULES.map((m) => byName.get(m.name) ?? m));
}

export { defineModule };
