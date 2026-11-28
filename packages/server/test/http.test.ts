/**
 * The room server serves the game: the built client on the same port as the
 * WebSocket, /join/<CODE> into a room's join flow, and the JSON the lobby reads.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GameClient } from "../src/client";
import type { RoomSummary } from "../src/server";
import { startServer, type TestServer } from "./helpers";

const www = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "www");

describe("serving the client", () => {
  let ts: TestServer;
  let base: string;
  let host: GameClient;
  let code: string;

  beforeAll(async () => {
    ts = await startServer({ clientDir: www, joinPath: "/index.html?join={code}" });
    base = ts.url.replace("ws://", "http://").replace(/\/ws$/, "");
    host = await ts.client();
    code = (await host.create("Ada", { seatCount: 4, seed: 31337, clocks: { turn: 60_000 } })).room;
    await host.claim("s0");
  });
  afterAll(async () => ts.close());

  it("serves index.html at / and the build's files, with their types", async () => {
    const root = await fetch(`${base}/`);
    expect(root.status).toBe(200);
    expect(root.headers.get("content-type")).toMatch(/^text\/html/);
    expect(await root.text()).toContain("fixture title");
    expect(await (await fetch(`${base}/play.html`)).text()).toContain("fixture play");
    const js = await fetch(`${base}/assets/app.js`);
    expect(js.headers.get("content-type")).toMatch(/^text\/javascript/);
    expect(await js.text()).toContain("export const x");
    expect(ts.server.clientDir).toBeTruthy();
  });

  it("answers byte ranges (Safari's audio) and HEAD", async () => {
    const r = await fetch(`${base}/assets/tone.mp3`, { headers: { range: "bytes=2-5" } });
    expect(r.status).toBe(206);
    expect(r.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(await r.text()).toBe("2345");
    const tail = await fetch(`${base}/assets/tone.mp3`, { headers: { range: "bytes=-3" } });
    expect(await tail.text()).toBe("789");
    expect((await fetch(`${base}/assets/tone.mp3`, { headers: { range: "bytes=20-" } })).status).toBe(416);
    const head = await fetch(`${base}/assets/tone.mp3`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-length")).toBe("10");
    expect(head.headers.get("content-type")).toBe("audio/mpeg");
  });

  it("never serves outside the build, dot-files or directories", async () => {
    expect((await fetch(`${base}/.hidden`)).status).toBe(404);
    expect((await fetch(`${base}/%2e%2e/http.test.ts`)).status).toBe(404);
    expect((await fetch(`${base}/assets/..%2f..%2fhttp.test.ts`)).status).toBe(404);
    expect((await fetch(`${base}/nope.js`)).status).toBe(404);
    expect((await fetch(`${base}/`, { method: "POST" })).status).toBe(405);
  });

  it("keeps the status page at /status, and /status.json lists the game's addresses", async () => {
    const html = await (await fetch(`${base}/status`)).text();
    expect(html).toContain(code);
    const st = (await (await fetch(`${base}/status.json`)).json()) as { urls: { game: string[]; join: string[] } };
    expect(st.urls.game.length).toBeGreaterThan(0);
    expect(st.urls.join[0]).toMatch(/\/join\/$/);
  });

  it("/join/<CODE> sends a browser to the room's join flow", async () => {
    const r = await fetch(`${base}/join/${code.toLowerCase()}`, { redirect: "manual" });
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe(`/index.html?join=${code}`);
  });

  it("/api/rooms/<CODE> gives the lobby its seats, settings (no seed), clocks and where to connect", async () => {
    const r = await fetch(`${base}/api/rooms/${code}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    const s = (await r.json()) as RoomSummary;
    expect(s.room).toBe(code);
    expect(s.started).toBe(false);
    expect(s.seats).toHaveLength(4);
    expect(s.seats[0]).toMatchObject({ seat: "s0", name: "Ada", claimed: true, connected: true, controller: "player" });
    expect(s.open).toEqual(["s1", "s2", "s3"]);
    expect(s.settings.seed).toBeUndefined();
    expect(s.settings.clocks).toEqual({ auction: 10_000, sealed: 45_000, turn: 60_000 });
    // The host the browser used comes first.
    expect(s.ws[0]).toBe(ts.url);
    expect(s.join[0]).toBe(`${base}/join/${code}`);
    expect((await fetch(`${base}/api/rooms/ZZZZ`)).status).toBe(404);
    const all = (await (await fetch(`${base}/api/rooms`)).json()) as { rooms: RoomSummary[] };
    expect(all.rooms.map((x) => x.room)).toContain(code);
  });

  it("the WebSocket shares the port with the files", async () => {
    const c = await ts.client();
    const j = await c.join(code, "Basil");
    expect(j.lobby.room).toBe(code);
  });
});

describe("without a client build", () => {
  it("serves the status page at / as before", async () => {
    const ts = await startServer({ clientDir: join(www, "assets") }); // no index.html there: ignored
    try {
      const base = ts.url.replace("ws://", "http://").replace(/\/ws$/, "");
      expect(ts.server.clientDir).toBeNull();
      expect(await (await fetch(`${base}/`)).text()).toContain("Lien &amp; Ledger");
      expect((await fetch(`${base}/assets/app.js`)).status).toBe(404);
    } finally {
      await ts.close();
    }
  });
});
