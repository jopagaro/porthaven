/**
 * Three clients and one AI seat play two full quarters over real WebSockets.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkInvariants, engine, type GameState } from "@lien/engine";
import { autoplay, type GameClient } from "../src/client";
import { stateHash } from "../src/room";
import { seenCash } from "./helpers";
import { rng, startServer, until, type TestServer, type ViewState } from "./helpers";

describe("three clients play two quarters", () => {
  let ts: TestServer;
  let host: GameClient, b: GameClient, c: GameClient;
  let code: string;

  beforeAll(async () => {
    ts = await startServer();
    host = await ts.client();
    const created = await host.create("Ada", { seatCount: 4, seed: 20261127 });
    code = created.room;
    expect(code).toMatch(/^[A-Z]{4}$/);
    b = await ts.client();
    c = await ts.client();
    await b.join(code, "Basil");
    await c.join(code, "Cora");
    await host.claim("s0");
    await b.claim("s1");
    await c.claim("s2");
  });
  afterAll(async () => ts.close());

  it("lobby shows three claimed seats and one AI seat", async () => {
    await until(() => host.lobby!.seats.filter((s) => s.claimed).length === 3, 5000, "lobby update");
    const seats = host.lobby!.seats;
    expect(seats.map((s) => s.claimed)).toEqual([true, true, true, false]);
    expect(seats[3]!.controller).toBe("ai");
    expect(b.token).toBeTruthy();
    expect(new Set([host.token, b.token, c.token]).size).toBe(3);
  });

  it("only the host can start", async () => {
    const p = b.waitType("error");
    b.send({ t: "start", hostToken: "nope" });
    expect((await p).code).toBe("NOT_HOST");
  });

  it("plays until the third quarter begins, every client converging on the server's state", async () => {
    await host.start();
    const stops = [host, b, c].map((cl, i) => autoplay(cl, { rnd: rng(100 + i) }));
    const room = ts.server.rooms.get(code)!;
    try {
      await until(() => !!room.state && (room.state.clock.quarter >= 3 || room.state.status === "over"), 90_000, "quarter 3");
    } finally {
      stops.forEach((s) => s());
    }
    await room.idle();
    const st = room.state!;
    expect(st.clock.quarter >= 3 || st.status === "over").toBe(true);
    expect(checkInvariants(st)).toEqual([]);

    // Every seat (human and AI) acted; humans through the socket.
    const bySeat = new Map<string, number>();
    for (const e of room.log) {
      const s = (e.action as { seat?: string }).seat ?? "-";
      bySeat.set(`${s}:${e.by}`, (bySeat.get(`${s}:${e.by}`) ?? 0) + 1);
    }
    for (const s of ["s0", "s1", "s2"]) expect(bySeat.get(`${s}:player`) ?? 0).toBeGreaterThan(0);
    expect(bySeat.get("s3:ai") ?? 0).toBeGreaterThan(0);

    // Clients converge on the latest version.
    await until(() => [host, b, c].every((cl) => cl.view?.version === room.version), 10_000, "views to converge");
    for (const cl of [host, b, c]) {
      const v = cl.view!;
      const vs = v.state as unknown as ViewState;
      expect(vs.turn.turnNumber).toBe(st.turn.turnNumber);
      expect(vs.clock.quarter).toBe(st.clock.quarter);
      // its own cash exactly; every other seat's as the floor of its band
      expect((vs as unknown as GameState).ledger.cash).toEqual(seenCash(st, cl.seat));
      // Never the seed or the RNG streams.
      expect((vs as unknown as GameState).config.seed).toBe(0);
      expect((vs as unknown as GameState).rng).toEqual({});
      expect(cl.lastSeq).toBe(room.eventSeq);
    }

    // The action log replays to the identical state.
    const replayed = engine.replay(room.config!, room.log.map((e) => e.action));
    expect(stateHash(replayed)).toBe(stateHash(st));
  });
});
