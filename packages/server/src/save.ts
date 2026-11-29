/**
 * Save files: the state hash, and replaying a save (config + action log) through the
 * engine. Pure (no Node APIs): the browser client uses it for its own saves.
 */
import { hashString, type Engine, type GameConfig, type GameEvent, type GameState } from "@lien/engine";
import { CURRENT_RULES_VERSION } from "@lien/engine/src/modules/politics/reputation";
import type { SaveFile } from "./protocol";

export { CURRENT_RULES_VERSION };

/**
 * A new game's config with the rules edition it is played under (GameConfig.rulesVersion), so its saves replay with
 * the same rules after the rules change. A config that already names one keeps it.
 */
export function stampRules<C extends GameConfig>(config: C): C {
  return config.rulesVersion === undefined ? { ...config, rulesVersion: CURRENT_RULES_VERSION } : config;
}

/** FNV-1a of the state's JSON: what a save's `stateHash` records. */
export function stateHash(state: GameState): number {
  return hashString(JSON.stringify(state));
}

/**
 * Replay a save through the engine, checking its hash. Throws on a malformed or mismatched save.
 *
 * A save from before the rules carried an edition (no `config.rulesVersion`) and whose replay does not match its hash
 * is tried again under edition 1, the rules it was played under (every audit floored at 10% of net worth). If that
 * matches, `config` comes back with `rulesVersion: 1`: the game goes on under its own rules, and its later saves say so.
 * The hash such a save recorded was taken of a state whose config had no edition, and is checked that way.
 */
export function replaySave(engine: Engine, save: SaveFile): { state: GameState; events: GameEvent[]; config: GameConfig } {
  if (!save || save.format !== "lien-ledger-save" || save.version !== 1) throw new Error("not a Lien & Ledger save (format/version)");
  if (!save.config || !Array.isArray(save.actions)) throw new Error("the save has no config or action log");
  let first: { state: GameState; events: GameEvent[] } | null = null;
  let failure: unknown = null;
  try {
    first = replay(engine, save, save.config);
  } catch (e) {
    failure = e; // an action the current rules refuse: the older edition may still take it
  }
  if (first && (typeof save.stateHash !== "number" || stateHash(first.state) === save.stateHash)) return { ...first, config: save.config };
  if (save.config.rulesVersion === undefined) {
    const config: GameConfig = { ...save.config, rulesVersion: 1 };
    let older: { state: GameState; events: GameEvent[] } | null = null;
    try {
      older = replay(engine, save, config);
    } catch {
      older = null;
    }
    if (older && (typeof save.stateHash !== "number" || hashWithoutEdition(older.state) === save.stateHash)) return { ...older, config };
  }
  if (failure) throw failure;
  throw new Error("the replayed game does not match the save's hash (was it made by another engine version?)");
}

function replay(engine: Engine, save: SaveFile, config: GameConfig): { state: GameState; events: GameEvent[] } {
  const started = engine.start(config);
  let state = started.state;
  const events: GameEvent[] = [...started.events];
  for (const [i, e] of save.actions.entries()) {
    try {
      const r = engine.apply(state, e.action);
      state = r.state;
      events.push(...r.events);
    } catch (err) {
      throw new Error(`the save's action ${i} (${e.action?.type}) no longer applies: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { state, events };
}

/** The state's hash as it was before configs named their rules edition. */
function hashWithoutEdition(state: GameState): number {
  const { rulesVersion: _edition, ...config } = state.config;
  return stateHash({ ...state, config } as GameState);
}
