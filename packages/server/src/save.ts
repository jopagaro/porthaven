/**
 * Save files: the state hash, and replaying a save (config + action log) through the
 * engine. Pure (no Node APIs): the browser client uses it for its own saves.
 */
import { hashString, type Engine, type GameEvent, type GameState } from "@lien/engine";
import type { SaveFile } from "./protocol";

/** FNV-1a of the state's JSON: what a save's `stateHash` records. */
export function stateHash(state: GameState): number {
  return hashString(JSON.stringify(state));
}

/** Replay a save through the engine, checking its hash. Throws on a malformed or mismatched save. */
export function replaySave(engine: Engine, save: SaveFile): { state: GameState; events: GameEvent[] } {
  if (!save || save.format !== "lien-ledger-save" || save.version !== 1) throw new Error("not a Lien & Ledger save (format/version)");
  if (!save.config || !Array.isArray(save.actions)) throw new Error("the save has no config or action log");
  const started = engine.start(save.config);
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
  if (typeof save.stateHash === "number" && stateHash(state) !== save.stateHash)
    throw new Error("the replayed game does not match the save's hash (was it made by another engine version?)");
  return { state, events };
}
