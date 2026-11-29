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
import { engine } from "@lien/engine";
import type { SaveFile } from "../src/protocol";
import { CURRENT_RULES_VERSION, replaySave, stampRules, stateHash } from "../src/save";
import { startServer, until, type TestServer } from "./helpers";

const family = (): SaveFile => JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures/family-MPVC-q3-t46.json"), "utf8")) as SaveFile;

describe("rules editions", () => {
  let ts: TestServer | null = null;
  afterAll(async () => ts?.close());

  it("the family's save names no edition and does not match under the current rules", () => {
    const save = family();
    expect(save.config.rulesVersion).toBeUndefined();
    let st = engine.start(save.config).state;
    for (const e of save.actions) st = engine.apply(st, e.action).state;
    expect(stateHash(st)).not.toBe(save.stateHash);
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
