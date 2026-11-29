/**
 * What goes over the wire per action, at a table like the family's (three people, views "each"): one `events` frame and
 * one `view` per action per seat, nothing twice; and the views compressed (permessage-deflate), since a mid-game view
 * is the whole redacted state and the Docket, some 80-100 KB of JSON, sent to every seat after every action.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WebSocket } from "ws";
import { autoplay, type GameClient } from "../src/client";
import { rng, startServer, until, type TestServer } from "./helpers";

describe("the wire", () => {
  let ts: TestServer;
  let cs: GameClient[];
  let code: string;

  beforeAll(async () => {
    ts = await startServer();
    cs = [await ts.client(), await ts.client(), await ts.client()];
    code = (await cs[0]!.create("Ada", { seatCount: 3, seed: 2026 })).room;
    await cs[1]!.join(code, "Basil");
    await cs[2]!.join(code, "Cora");
    for (const [i, c] of cs.entries()) {
      c.send({ t: "prefs", views: "each" });
      await c.claim(`s${i}` as "s0");
    }
    await cs[0]!.start();
    await until(() => cs.every((c) => !!c.view), 5000, "first views");
  });
  afterAll(async () => ts.close());

  it("negotiates permessage-deflate, and a view costs a fraction of its JSON on the wire", async () => {
    for (const c of cs) expect((c.ws as WebSocket).extensions).toContain("permessage-deflate");
    const room = ts.server.rooms.get(code)!;
    const socket = (c: GameClient) => (c.ws as unknown as { _socket: { bytesRead: number } })._socket;
    const before = cs.map((c) => socket(c).bytesRead);
    const json = cs.map(() => 0);
    const offs = cs.map((c, i) => c.on((m) => void (json[i]! += JSON.stringify(m).length)));
    const counts = cs.map(() => ({ events: 0, view: 0 }));
    const offs2 = cs.map((c, i) =>
      c.on((m) => {
        if (m.t === "events") counts[i]!.events++;
        if (m.t === "view") counts[i]!.view++;
      }),
    );
    const v0 = room.version;
    const stops = cs.map((c, i) => autoplay(c, { rnd: rng(40 + i) }));
    await until(() => room.version >= v0 + 40, 60_000, "40 actions");
    stops.forEach((s) => s());
    await room.idle();
    await new Promise((r) => setTimeout(r, 100));
    offs.forEach((f) => f());
    offs2.forEach((f) => f());
    const actions = room.version - v0;
    for (const [i, c] of cs.entries()) {
      const wire = socket(c).bytesRead - before[i]!;
      // the JSON of every frame received vs the bytes that crossed the socket
      expect(wire).toBeLessThan(json[i]! / 3);
      // one events frame and one view per action, no second copy of a view for the same version
      expect(counts[i]!.events).toBe(actions);
      expect(counts[i]!.view).toBe(actions);
    }
  });
});
