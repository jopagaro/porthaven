/**
 * The host-chosen table: the host sets how many AI rivals sit (0 upwards) and how they
 * play; people join beside them; Begin deals the people seated plus exactly that many AI.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { engine } from "@lien/engine";
import { fallbackChooser, loadAiPackage, type LoadedAi } from "../src/ai";
import { autoplay, type GameClient } from "../src/client";
import type { LobbyInfo, ServerMsg } from "../src/protocol";
import { normaliseSettings, replaySave } from "../src/room";
import { rng, startServer, until, type TestServer } from "./helpers";

/** A stand-in AI package: four personalities with names, recording the difficulty each room asks for. */
function fakeAi(): LoadedAi & { asked: Array<string | undefined> } {
  const asked: Array<string | undefined> = [];
  return {
    name: "fake",
    personalities: ["ashgrove", "vell", "corran", "brask"],
    names: { ashgrove: "Baron Ashgrove", vell: "Mrs. Vell", corran: "Lucky Corran", brask: "Councillor Brask" },
    asked,
    createChooser(_engine, opts) {
      asked.push(opts?.difficulty);
      return fallbackChooser;
    },
  };
}

const kinds = (l: LobbyInfo) => l.seats.map((s) => `${s.seat}:${s.kind}`).join(" ");
const errorOf = (c: GameClient, code: string) => c.waitFor<Extract<ServerMsg, { t: "error" }>>((m) => m.t === "error" && m.code === code);

let ts: TestServer | null = null;
afterEach(async () => {
  await ts?.close();
  ts = null;
});

async function friends(n: number, code: string): Promise<GameClient[]> {
  const out: GameClient[] = [];
  for (let i = 0; i < n; i++) {
    const c = await ts!.client();
    await c.join(code, `Friend ${i + 1}`);
    out.push(c);
  }
  return out;
}

describe("normaliseSettings: the table", () => {
  it("keeps aiRivals (0..8) and a known difficulty, by id or by name; drops seatCount beside them", () => {
    expect(normaliseSettings({ aiRivals: 3, aiDifficulty: "master", seatCount: 6 })).toMatchObject({ aiRivals: 3, aiDifficulty: "master" });
    expect(normaliseSettings({ aiRivals: 3, seatCount: 6 }).seatCount).toBeUndefined();
    expect(normaliseSettings({ aiRivals: 0 }).aiRivals).toBe(0);
    expect(normaliseSettings({ aiRivals: 99 }).aiRivals).toBe(8);
    expect(normaliseSettings({ aiRivals: -2 }).aiRivals).toBe(0);
    expect(normaliseSettings({ aiRivals: 2, aiDifficulty: "Tycoon" as never }).aiDifficulty).toBe("master");
    expect(normaliseSettings({ aiRivals: 2, aiDifficulty: "godlike" as never }).aiDifficulty).toBe("normal");
    expect(normaliseSettings({ aiRivals: "x" as never }).aiRivals).toBeUndefined();
  });

  it("old settings keep their fixed chairs", () => {
    expect(normaliseSettings({ seatCount: 5 })).toMatchObject({ seatCount: 5 });
    expect(normaliseSettings({}).seatCount).toBe(4);
    expect(normaliseSettings({}).aiRivals).toBeUndefined();
  });
});

describe("the host-chosen table", () => {
  it("four people and no AI: a family game", async () => {
    ts = await startServer();
    const host = await ts.client();
    const code = (await host.create("Ada", { aiRivals: 0, seed: 11 })).room;
    expect(host.lobby!.seats).toEqual([]);
    expect(host.lobby!.table!).toMatchObject({ mode: "rivals", humans: 0, aiRivals: 0, chairs: 0, open: 8 });
    await host.claim("s0", "Ada");
    const fs = await friends(3, code);
    const got: string[] = [];
    // Any free chair id seats a person next to the others.
    for (const [i, f] of fs.entries()) got.push((await f.claim(`s${5 + i}` as "s5")).seat);
    expect(got).toEqual(["s1", "s2", "s3"]);
    const room = ts.server.rooms.get(code)!;
    expect(kinds(room.lobby())).toBe("s0:human s1:human s2:human s3:human");
    expect(room.lobby().table!).toMatchObject({ humans: 4, aiRivals: 0, chairs: 4, open: 4, canBegin: true });
    await host.start();
    expect(room.config!.seats.map((s) => s.kind)).toEqual(["human", "human", "human", "human"]);
    expect(room.config!.seats.map((s) => s.name)).toEqual(["Ada", "Friend 1", "Friend 2", "Friend 3"]);
    const stops = [host, ...fs].map((c, i) => autoplay(c, { rnd: rng(40 + i) }));
    try {
      await until(() => room.state!.turn.turnNumber >= 6, 30_000, "turn 6");
    } finally {
      stops.forEach((s) => s());
    }
    await room.idle();
    expect(room.log.every((e) => e.by !== "ai")).toBe(true);
  });

  it("two friends who press the same open chair at once are both seated, in the next chairs", async () => {
    ts = await startServer();
    const host = await ts.client();
    const code = (await host.create("Ada", { aiRivals: 0, seed: 12 })).room;
    await host.claim("s0", "Ada");
    const [a, b] = await friends(2, code);
    // both saw chair s1 open and asked for it
    const got = await Promise.all([a!.claim("s1"), b!.claim("s1")]);
    expect(got.map((g) => g.seat).sort()).toEqual(["s1", "s2"]);
    expect(kinds(ts.server.rooms.get(code)!.lobby())).toBe("s0:human s1:human s2:human");
  });

  it("two people and three AI rivals at Tycoon: distinct personalities, the room's difficulty", async () => {
    const ai = fakeAi();
    ts = await startServer({ ai });
    const host = await ts.client();
    const code = (await host.create("Ada", { aiRivals: 3, aiDifficulty: "master", seed: 5 })).room;
    await host.claim("s0", "Ada");
    const [bo] = await friends(1, code);
    // An old-style client picks a listed AI chair: it still adds a person, the rivals stay three.
    const aiChair = bo!.lobby!.seats.find((s) => !s.claimed)!.seat;
    expect((await bo!.claim(aiChair, "Bo")).seat).toBe("s1");
    const room = ts.server.rooms.get(code)!;
    const lobby = room.lobby();
    expect(kinds(lobby)).toBe("s0:human s1:human s2:ai s3:ai s4:ai");
    expect(lobby.table!).toMatchObject({ humans: 2, aiRivals: 3, aiDifficulty: "master", chairs: 5, open: 3 });
    expect(lobby.settings.seatCount).toBe(5);
    const names = lobby.seats.slice(2).map((s) => s.name);
    expect(new Set(names).size).toBe(3);
    for (const n of names) expect(Object.values(ai.names!)).toContain(n);
    await host.start();
    const pers = room.config!.seats.map((s) => s.personality);
    expect(pers.slice(0, 2)).toEqual([null, null]);
    expect(new Set(pers.slice(2)).size).toBe(3);
    // The lobby's names and personalities are the game's.
    expect(room.config!.seats.slice(2).map((s) => s.name)).toEqual(names);
    expect(ai.asked).toEqual(["master"]);
    const stops = [autoplay(host, { rnd: rng(1) }), autoplay(bo!, { rnd: rng(2) })];
    try {
      await until(() => room.log.some((e) => e.by === "ai"), 20_000, "an AI move");
    } finally {
      stops.forEach((s) => s());
    }
    // The save keeps the table; loading it asks for the same difficulty.
    await room.idle();
    const save = room.save();
    expect(save.settings).toMatchObject({ aiRivals: 3, aiDifficulty: "master" });
    expect(replaySave(engine, JSON.parse(JSON.stringify(save))).state.seats.length).toBe(5);
    room.load(save);
    expect(ai.asked).toEqual(["master", "master"]);
  });

  it("the host changes the count and difficulty in the lobby; everyone sees it; only the host may", async () => {
    ts = await startServer({ ai: fakeAi() });
    const host = await ts.client();
    const code = (await host.create("Ada", { aiRivals: 3 })).room;
    await host.claim("s0", "Ada");
    const [bo, cy] = await friends(2, code);
    await bo!.claim("s1", "Bo");
    expect(bo!.lobby!.table!.aiRivals).toBe(3);

    const seen = bo!.waitFor<Extract<ServerMsg, { t: "lobby" }>>((m) => m.t === "lobby" && m.lobby.table!.aiRivals === 1);
    const l = await host.setTable({ aiRivals: 1 });
    expect(kinds(l)).toBe("s0:human s1:human s2:ai");
    expect(kinds((await seen).lobby)).toBe("s0:human s1:human s2:ai");
    await until(() => cy!.lobby!.table!.aiRivals === 1, 5000, "Cy sees one rival");

    const l2 = await host.setTable({ aiDifficulty: "easy", aiRivals: 4 });
    expect(l2.table!).toMatchObject({ aiRivals: 4, aiDifficulty: "easy", chairs: 6 });

    // A joiner's copy is read-only: the server refuses anyone but the host.
    const denied = errorOf(bo!, "NOT_HOST");
    bo!.send({ t: "table", hostToken: "nope", aiRivals: 0 });
    await denied;
    const bad = errorOf(host, "BAD_SETTINGS");
    host.send({ t: "table", hostToken: host.hostToken!, aiDifficulty: "godlike" as never });
    await bad;

    // Someone stands up: the people after them move up a chair and are told so (same token).
    await cy!.claim("s7", "Cy");
    expect(cy!.seat).toBe("s2");
    const cyToken = cy!.token;
    const moved = cy!.waitFor<Extract<ServerMsg, { t: "seat" }>>((m) => m.t === "seat");
    bo!.send({ t: "leave" });
    const m = await moved;
    expect(m.seat).toBe("s1");
    expect(m.token).toBe(cyToken);
    const room = ts.server.rooms.get(code)!;
    expect(kinds(room.lobby())).toBe("s0:human s1:human s2:ai s3:ai s4:ai s5:ai");
    expect(room.lobby().seats[1]!.name).toBe("Cy");
    await host.start();
    expect(room.config!.seats.map((s) => s.kind)).toEqual(["human", "human", "ai", "ai", "ai", "ai"]);
    // Cy plays from the chair they were moved to.
    await cy!.waitView((v) => v.seat === "s1");

    const late = errorOf(host, "ALREADY_STARTED");
    host.send({ t: "table", hostToken: host.hostToken!, aiRivals: 0 });
    await late;
  });

  it("refuses a ninth chair, too many rivals, and Begin below two chairs, with reasons", async () => {
    ts = await startServer();
    const host = await ts.client();
    const code = (await host.create("Ada", { aiRivals: 7 })).room;
    await host.claim("s0", "Ada");
    expect(host.lobby!.table!).toMatchObject({ chairs: 8, open: 0 });
    const [bo] = await friends(1, code);
    await expect(bo!.claim("s3", "Bo")).rejects.toThrow(/TABLE_FULL.*The table is full: 8 chairs, 1 in person and 7 AI rivals\. The host can seat fewer AI rivals/);
    await host.setTable({ aiRivals: 6 });
    expect((await bo!.claim("s3", "Bo")).seat).toBe("s1");
    await expect(host.setTable({ aiRivals: 7 })).rejects.toThrow(/TABLE_FULL.*2 people are seated, so at most 6 AI rivals fit/);

    // Alone with no rivals: Begin is refused, and the lobby already says why.
    await host.setTable({ aiRivals: 0 });
    bo!.send({ t: "leave" });
    await until(() => host.lobby!.table!.humans === 1, 5000, "Bo stands up");
    expect(host.lobby!.table!).toMatchObject({ canBegin: false });
    expect(host.lobby!.table!.beginRefusal).toMatch(/two|2 chairs/);
    await expect(host.start()).rejects.toThrow(/TOO_FEW_CHAIRS.*A game needs 2 chairs at least; the table has 1 in person and 0 AI rivals/);
    await host.setTable({ aiRivals: 1 });
    await host.start();
    expect(ts.server.rooms.get(code)!.config!.seats.map((s) => s.kind)).toEqual(["human", "ai"]);
  });

  it("an older fixed-chairs room works as before, and the host's table message turns it into a host-chosen one", async () => {
    ts = await startServer();
    const host = await ts.client();
    const code = (await host.create("Ada", { seatCount: 4 })).room;
    await host.claim("s0", "Ada");
    const [bo] = await friends(1, code);
    await bo!.claim("s2", "Bo");
    expect(bo!.seat).toBe("s2");
    await until(() => host.lobby!.table!.humans === 2, 5000, "the host sees Bo");
    expect(host.lobby!.table!).toMatchObject({ mode: "fixed", humans: 2, aiRivals: 2, chairs: 4, open: 2 });
    const moved = bo!.waitFor<Extract<ServerMsg, { t: "seat" }>>((m) => m.t === "seat");
    const l = await host.setTable({ aiRivals: 1 });
    expect(l.table!.mode).toBe("rivals");
    expect(kinds(l)).toBe("s0:human s1:human s2:ai");
    expect((await moved).seat).toBe("s1");
    expect(ts.server.rooms.get(code)!.settings.seatCount).toBeUndefined();
  });
});

const hasAi = existsSync(fileURLToPath(new URL("../../ai/src/index.ts", import.meta.url)));

describe.skipIf(!hasAi)("the host-chosen table with the AI package", () => {
  it("names the AI chairs after distinct rivals and plays them at the host's difficulty", async () => {
    const ai = await loadAiPackage();
    expect(ai?.names && Object.keys(ai.names).length).toBeGreaterThan(0);
    ts = await startServer({ ai });
    const host = await ts.client();
    const code = (await host.create("Ada", { aiRivals: 7, aiDifficulty: "Tycoon" as never })).room;
    await host.claim("s0", "Ada");
    const room = ts.server.rooms.get(code)!;
    const names = room.lobby().seats.slice(1).map((s) => s.name);
    expect(new Set(names).size).toBe(7);
    for (const n of names) expect(Object.values(ai!.names!)).toContain(n);
    await host.setTable({ aiRivals: 2 });
    await host.start();
    expect(room.config!.seats.slice(1).map((s) => s.name)).toEqual(names.slice(0, 2));
    const stop = autoplay(host, { rnd: rng(9) });
    try {
      await until(() => room.log.filter((e) => e.by === "ai").length >= 4, 60_000, "AI moves");
    } finally {
      stop();
    }
  });
});
