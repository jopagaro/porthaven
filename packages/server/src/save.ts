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
 * The editions a save from before configs named their edition (no `config.rulesVersion`) may have been played under,
 * tried in this order: edition 2 (2026-11-28, before saves were stamped) and edition 1. Such a save can never be
 * edition 3 or later, which came after the stamp; read with no edition it would replay under the current one.
 */
export const UNSTAMPED_EDITIONS: readonly number[] = [2, 1];

/**
 * Replay a save through the engine, checking its hash. Throws on a malformed or mismatched save.
 *
 * A save that names its edition replays under it. A save from before the rules carried an edition (no
 * `config.rulesVersion`) is tried under edition 2, then edition 1 (every audit floored at 10% of net worth), and the
 * first whose replay matches its hash is taken: `config` comes back with that `rulesVersion`, so the game goes on
 * under its own rules and its later saves say so. The hash such a save recorded was taken of a state whose config had
 * no edition, and is checked that way. With no hash to check, it is taken as edition 2.
 */
export function replaySave(engine: Engine, save: SaveFile): { state: GameState; events: GameEvent[]; config: GameConfig } {
  if (!save || save.format !== "lien-ledger-save" || save.version !== 1) throw new Error("not a Lien & Ledger save (format/version)");
  if (!save.config || !Array.isArray(save.actions)) throw new Error("the save has no config or action log");
  const mismatch = () => new Error("the replayed game does not match the save's hash (was it made by another engine version?)");
  if (save.config.rulesVersion !== undefined) {
    const r = replay(engine, save, save.config);
    if (typeof save.stateHash === "number" && stateHash(r.state) !== save.stateHash) throw mismatch();
    return { ...r, config: save.config };
  }
  let failure: unknown = null;
  let replayed = false;
  for (const v of UNSTAMPED_EDITIONS) {
    const config: GameConfig = { ...save.config, rulesVersion: v };
    let r: { state: GameState; events: GameEvent[] };
    try {
      r = replay(engine, save, config);
    } catch (e) {
      failure ??= e; // an action this edition refuses: an older one may still take it
      continue;
    }
    replayed = true;
    if (typeof save.stateHash !== "number" || hashWithoutEdition(r.state) === save.stateHash) return { ...r, config };
  }
  if (!replayed && failure) throw failure;
  throw mismatch();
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
