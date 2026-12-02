/**
 * Rules editions (GameConfig.rulesVersion). The family's game (fixtures/family-MPVC-q3-t46.json, the save their room
 * server wrote, unchanged) was played before commit c38a3ba changed the audit rule; on the current rules it replays to a
 * different state and was refused ("the replayed game does not match the save's hash"). A save with no edition whose
 * replay does not match is tried under edition 1: it matches, and the game goes on under its own rules, its later saves
 * carrying `rulesVersion: 1`. New games carry the current edition.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { CURRENT_EDITION, engine, makeConfig, type GameConfig, type GameState, type SeatId } from "@lien/engine";
import type { LogEntry, SaveFile } from "../src/protocol";
import { CURRENT_RULES_VERSION, replaySave, stampRules, stateHash } from "../src/save";
import { startServer, until, type TestServer } from "./helpers";

/** A short game under `config` (three humans, first legal move for whoever must act), as a save file. */
function saveOf(config: GameConfig, moves: number): { save: SaveFile; state: GameState } {
  let state = engine.start(config).state;
  const actions: LogEntry[] = [];
  for (let i = 0; i < moves && state.status === "playing"; i++) {
    const seat = state.pending[0]?.seats[0] ?? state.turn.active;
    const legal = engine.legalActions(state, seat);
    const action = legal.find((a) => a.type === "core/roll") ?? legal.find((a) => a.type === "core/endTurn") ?? legal[0]!;
    actions.push({ i, action, by: "player", turn: state.turn.turnNumber, quarter: state.clock.quarter });
    state = engine.apply(state, action).state;
  }
  const save: SaveFile = {
    format: "lien-ledger-save", version: 1, room: "ED2", savedAt: "2026-11-28T18:00:00Z", config, settings: {} as SaveFile["settings"],
    seats: config.seats.map((_, i) => ({ seat: `s${i}` as SeatId, name: `P${i}`, claimed: true })),
    actions, stateHash: stateHash(state), turn: state.turn.turnNumber, quarter: state.clock.quarter,
  };
  return { save, state };
}

const humans3 = (seed: number): GameConfig => makeConfig({ seatCount: 3, seed, seats: [0, 1, 2].map((i) => ({ kind: "human" as const, name: `P${i}` })) });

const family = (): SaveFile => JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures/family-MPVC-q3-t46.json"), "utf8")) as SaveFile;

describe("rules editions", () => {
  let ts: TestServer | null = null;
  afterAll(async () => ts?.close());

  it("the family's save names no edition and does not match under edition 2 (the rules current when it was refused)", () => {
    const save = family();
    expect(save.config.rulesVersion).toBeUndefined();
    let st = engine.start({ ...save.config, rulesVersion: 2 }).state;
    for (const e of save.actions) st = engine.apply(st, e.action).state;
    const { rulesVersion: _v, ...bare } = st.config;
    expect(stateHash({ ...st, config: bare } as GameState)).not.toBe(save.stateHash);
  });

  it("loads under edition 1, matching its hash, and says so in its config", () => {
    const save = family();
    const { state, config } = replaySave(engine, save);
    expect(config.rulesVersion).toBe(1);
    expect(state.config.rulesVersion).toBe(1);
    expect(state.turn.turnNumber).toBe(save.turn);
    expect(state.clock.quarter).toBe(save.quarter);
    // a tampered save is still refused
    expect(() => replaySave(engine, { ...save, stateHash: (save.stateHash + 1) >>> 0 })).toThrow(/hash/);
  });

  it("a room loads it (as --load and the host's Load do), plays on, and its next save keeps edition 1 and replays", async () => {
    ts = await startServer();
    const room = ts.server.loadRoom(family());
    expect(room.config!.rulesVersion).toBe(1);
    const host = await ts.client();
    await host.join(room.code, "JP");
    await host.claim("s0", "JP");
    await until(() => !!host.view, 5000, "JP's view");
    expect(host.view!.version).toBe(family().actions.length);
    const again = room.save();
    expect(again.config.rulesVersion).toBe(1);
    const back = replaySave(engine, JSON.parse(JSON.stringify(again)) as SaveFile);
    expect(stateHash(back.state)).toBe(again.stateHash);
    expect(back.config.rulesVersion).toBe(1);
  });

  it("the current edition is 4 (the Mayoralty is edition 3; edition 4 keeps the floor privilege until you move off)", () => {
    expect(CURRENT_EDITION).toBe(4);
    expect(CURRENT_RULES_VERSION).toBe(4);
  });

  it("a save that names edition 2 replays under it, and a room keeps it", () => {
    const { save, state } = saveOf({ ...humans3(41), rulesVersion: 2 }, 150);
    const back = replaySave(engine, JSON.parse(JSON.stringify(save)) as SaveFile);
    expect(back.config.rulesVersion).toBe(2);
    expect(stateHash(back.state)).toBe(stateHash(state));
    expect(back.state.shares.outstanding.PTC).toBe(500);
  });

  it("an edition-2 save from before saves named their edition loads under edition 2, not the current one", () => {
    // played under edition 2, written with no rulesVersion and hashed that way (as d2ce8ec's saves were)
    const { save, state } = saveOf({ ...humans3(42), rulesVersion: 2 }, 150);
    const { rulesVersion: _v, ...bare } = state.config;
    const unstamped: SaveFile = { ...save, config: bare as GameConfig, stateHash: stateHash({ ...state, config: bare } as GameState) };
    // read as the current edition (3) it would not match
    expect(engine.start(unstamped.config).state.shares.outstanding.PTC).toBe(100);
    const { state: back, config } = replaySave(engine, JSON.parse(JSON.stringify(unstamped)) as SaveFile);
    expect(config.rulesVersion).toBe(2);
    expect(back.config.rulesVersion).toBe(2);
    expect(stateHash(back)).toBe(stateHash(state));
    // with no hash to check it is still taken as edition 2
    const noHash = { ...unstamped, stateHash: undefined } as unknown as SaveFile;
    expect(replaySave(engine, noHash).config.rulesVersion).toBe(2);
    // a tampered one is refused
    expect(() => replaySave(engine, { ...unstamped, stateHash: (unstamped.stateHash + 1) >>> 0 })).toThrow(/hash/);
  });

  it("an edition-3 save replays under edition 3", () => {
    const { save, state } = saveOf(stampRules({ ...humans3(43), rulesVersion: 3 }), 150);
    expect(save.config.rulesVersion).toBe(3);
    const back = replaySave(engine, JSON.parse(JSON.stringify(save)) as SaveFile);
    expect(back.config.rulesVersion).toBe(3);
    expect(stateHash(back.state)).toBe(stateHash(state));
    expect(back.state.modules.politics.race).toBeDefined();
  });

  it("new games carry the current edition", async () => {
    expect(stampRules({ ...family().config }).rulesVersion).toBe(CURRENT_RULES_VERSION);
    expect(stampRules({ ...family().config, rulesVersion: 1 }).rulesVersion).toBe(1);
    ts ??= await startServer();
    const a = await ts.client();
    const code = (await a.create("Ada", { seatCount: 2, seed: 9 })).room;
    await a.claim("s0");
    await a.start();
    const room = ts.server.rooms.get(code)!;
    expect(room.config!.rulesVersion).toBe(CURRENT_RULES_VERSION);
    expect(room.save().config.rulesVersion).toBe(CURRENT_RULES_VERSION);
  });
});
