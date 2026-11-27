/**
 * Host-side save and load, the status page, and saves on disk.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { engine } from "@lien/engine";
import { autoplay, type GameClient } from "../src/client";
import type { SaveFile } from "../src/protocol";
import { replaySave, stateHash } from "../src/room";
import { rng, startServer, until, type TestServer } from "./helpers";

describe("save and load", () => {
  let ts: TestServer;
  let host: GameClient, b: GameClient;
  let code: string;
  let dir: string;
  let save: SaveFile;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "lien-saves-"));
    ts = await startServer({ saveDir: dir });
    host = await ts.client();
    code = (await host.create("Ada", { seatCount: 3, seed: 555 })).room;
    b = await ts.client();
    await b.join(code, "Basil");
    await host.claim("s0");
    await b.claim("s1");
    await host.start();
  });
  afterAll(async () => {
    await ts.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("plays into quarter 2 (autosaving at the quarter end), then the host saves", async () => {
    const room = ts.server.rooms.get(code)!;
    const stops = [autoplay(host, { rnd: rng(7) }), autoplay(b, { rnd: rng(8) })];
    await until(() => room.state!.clock.quarter >= 2, 60_000, "quarter 2");
    stops.forEach((s) => s());
    await room.idle();
    save = await host.save();
    expect(save.format).toBe("lien-ledger-save");
    expect(save.actions.length).toBe(room.version);
    expect(save.stateHash).toBe(stateHash(room.state!));
    expect(save.config.seed).toBe(555);
    // The save is plain JSON and replays exactly.
    const roundTrip = JSON.parse(JSON.stringify(save)) as SaveFile;
    expect(stateHash(replaySave(engine, roundTrip).state)).toBe(save.stateHash);
    // Files on disk: the quarter-end autosave and the host's save.
    const files = readdirSync(dir);
    expect(files.some((f) => f.includes("-auto"))).toBe(true);
    expect(files.some((f) => f.startsWith(code) && !f.includes("-auto"))).toBe(true);
    const onDisk = JSON.parse(readFileSync(join(dir, files.find((f) => !f.includes("-auto"))!), "utf8")) as SaveFile;
    expect(onDisk.stateHash).toBe(save.stateHash);
  });

  it("loading rewinds the room to the save, players keep their seats, and play continues", async () => {
    const room = ts.server.rooms.get(code)!;
    // Play on a little, then load the earlier save.
    const stops = [autoplay(host, { rnd: rng(9) }), autoplay(b, { rnd: rng(10) })];
    await until(() => room.version > save.actions.length + 5, 20_000, "more play");
    stops.forEach((s) => s());
    await room.idle();
    await host.load(save);
    expect(room.version).toBe(save.actions.length);
    expect(stateHash(room.state!)).toBe(save.stateHash);
    expect(room.lobby().seats.slice(0, 2).map((s) => s.claimed)).toEqual([true, true]);
    await until(() => host.view?.version === save.actions.length && b.view?.version === save.actions.length, 5000, "views after load");
    const stops2 = [autoplay(host, { rnd: rng(11) }), autoplay(b, { rnd: rng(12) })];
    await until(() => room.version > save.actions.length + 10, 20_000, "play after load");
    stops2.forEach((s) => s());
  });

  it("refuses a tampered save", async () => {
    const bad = { ...save, stateHash: (save.stateHash + 1) >>> 0 };
    const p = host.waitType("error");
    host.send({ t: "load", hostToken: host.hostToken!, save: bad });
    expect((await p).code).toBe("LOAD_FAILED");
  });

  it("opens a new room straight from a save (the CLI's --load)", () => {
    const r = ts.server.loadRoom(save);
    expect(r.code).not.toBe(code);
    expect(r.version).toBe(save.actions.length);
    expect(r.lobby().seats.every((s) => !s.claimed)).toBe(true);
  });
});

describe("status page", () => {
  let ts: TestServer;
  beforeAll(async () => {
    ts = await startServer();
    const c = await ts.client();
    await c.create("Ada <script>", { seatCount: 2 });
  });
  afterAll(async () => ts.close());

  it("serves HTML and JSON with the rooms and the LAN address", async () => {
    const base = ts.url.replace("ws://", "http://").replace(/\/ws$/, "");
    const html = await (await fetch(`${base}/`)).text();
    expect(html).toContain("Lien &amp; Ledger");
    expect(html).not.toContain("<script>");
    const json = (await (await fetch(`${base}/status.json`)).json()) as { rooms: Array<{ code: string; open: string[] }>; port: number };
    expect(json.rooms).toHaveLength(1);
    expect(json.rooms[0]!.code).toMatch(/^[A-Z]{4}$/);
    expect(json.rooms[0]!.open).toEqual(["s0", "s1"]);
    expect(await (await fetch(`${base}/healthz`)).text()).toBe("ok");
    expect((await fetch(`${base}/nope`)).status).toBe(404);
  });
});
