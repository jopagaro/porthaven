/* The endgame save for a scenario's "endgame" task: a room's own save (an autosave or the host's), or a fresh game
   for N people (`fresh:N`), played on by the AI for every seat until the game is over, then cut a few actions before
   the end. Loaded at the table, the last moves play out and the end (last solvent, or a Mayor elected) reaches every
   window. A room's load keeps its own people in their chairs, by seat.

     ../../../../node_modules/.bin/vite-node endgame.ts -- <save.json | fresh:N> <out.json> [actionsBeforeEnd=6] [maxActions=60000]

   Run from packages/server (run.mjs does: the engine and the AI resolve from there). Prints ENDGAME {json}. */
import { readFileSync, writeFileSync } from "node:fs";
import { engine, makeConfig, type Action, type GameState, type SeatId } from "@lien/engine";
import { fallbackChooser, loadAiPackage, seededRandom, whoMustAct } from "../../../server/src/ai";
import { replaySave, stampRules, stateHash } from "../../../server/src/save";
import type { LogEntry, SaveFile } from "../../../server/src/protocol";

const args = process.argv.slice(2).filter((a) => a !== "--");
const [inFile, outFile] = args;
const before = Number(args[2] ?? 6);
const maxActions = Number(args[3] ?? 60000);
if (!inFile || !outFile) throw new Error("usage: endgame.ts <save.json> <out.json> [actionsBeforeEnd] [maxActions]");

function fresh(n: number): SaveFile {
  const names = ["Ada", "Basil", "Clara", "Dmitri", "Edith", "Felix", "Greta", "Hugo"];
  const config = stampRules(makeConfig({ seatCount: n, seats: names.slice(0, n).map((name) => ({ name, kind: "human" as const, personality: null })), seed: 20261201 }));
  const st = engine.start(config).state;
  return { format: "lien-ledger-save", version: 1, room: "ENDG", savedAt: "", config, settings: {}, seats: config.seats.map((s, i) => ({ seat: `s${i}` as SeatId, name: s.name, claimed: true })), actions: [], stateHash: stateHash(st), turn: st.turn.turnNumber, quarter: st.clock.quarter };
}
const save = /^fresh:\d$/.test(inFile) ? fresh(Number(inFile.slice(6))) : (JSON.parse(readFileSync(inFile, "utf8")) as SaveFile);
let { state } = replaySave(engine, save);
const log: LogEntry[] = save.actions.map((e) => ({ ...e }));
const ai = await loadAiPackage(() => {}, "hard");
const choose = ai ? ai.createChooser(engine, { difficulty: "hard" }) : null;
const rnd = seededRandom(7);
const extra: Record<string, { turn: number; count: number }> = {};

function tryApply(a: Action | null, by: "ai"): boolean {
  if (!a) return false;
  try {
    const st0 = state;
    const r = engine.apply(state, a);
    log.push({ i: log.length, action: a, by, turn: st0.turn.turnNumber, quarter: st0.clock.quarter });
    state = r.state;
    return true;
  } catch {
    return false;
  }
}

const t0 = Date.now();
while (state.status === "playing" && log.length < maxActions) {
  const needs = whoMustAct(engine, state);
  let moved = false;
  for (const seat of needs.seats as SeatId[]) {
    const e = (extra[seat] ??= { turn: -1, count: 0 });
    if (e.turn !== state.turn.turnNumber) Object.assign(e, { turn: state.turn.turnNumber, count: 0 });
    const ctx = { engine, mode: needs.mode === "answer" ? ("answer" as const) : ("turn" as const), extraThisTurn: e.count, rnd };
    for (const c of choose ? [choose, fallbackChooser] : [fallbackChooser]) {
      let a: Action | null = null;
      try {
        a = await c(state as GameState, seat, ctx);
      } catch {
        a = null;
      }
      if (a && (a as { seat?: unknown }).seat !== undefined && (a as { seat?: unknown }).seat !== seat) continue;
      if (tryApply(a, "ai")) {
        if (!a!.type.startsWith("core/")) e.count++;
        moved = true;
        break;
      }
    }
    if (!moved) for (const a of engine.legalActions(state, seat)) if (tryApply(a, "ai")) { moved = true; break; }
    if (moved) break;
  }
  if (!moved) throw new Error(`no move at version ${log.length} (waiting on ${needs.seats.join(",")} for ${needs.mode})`);
  if (log.length % 2000 === 0) console.log(`... ${log.length} actions, Q${state.clock.quarter}, ${state.seats.filter((s) => s.status === "active").length} solvent, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
if (state.status !== "over") throw new Error(`not over after ${log.length} actions (Q${state.clock.quarter})`);
const result = state.result;
const cut = Math.max(save.actions.length, log.length - before);
const actions = log.slice(0, cut);
const { state: at } = replaySave(engine, { ...save, actions, stateHash: undefined as unknown as number });
const out: SaveFile = { ...save, savedAt: new Date().toISOString(), actions, stateHash: stateHash(at), turn: at.turn.turnNumber, quarter: at.clock.quarter };
writeFileSync(outFile, JSON.stringify(out));
console.log("ENDGAME " + JSON.stringify({ from: save.actions.length, end: log.length, cut, quarter: at.clock.quarter, solvent: at.seats.filter((s) => s.status === "active").map((s) => s.id), result }));
