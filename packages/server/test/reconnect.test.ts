/**
 * Reconnect with a seat token, AI takeover of an abandoned seat, and reclaiming it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { autoplay, GameClient } from "../src/client";
import { rng, sleep, startServer, until, type TestServer, type ViewState } from "./helpers";

describe("reconnect", () => {
  let ts: TestServer;
  let host: GameClient, b: GameClient;
  let code: string;
  let stopHost: () => void;

  beforeAll(async () => {
    ts = await startServer({ takeoverMs: 150 });
    host = await ts.client();
    code = (await host.create("Ada", { seatCount: 3, seed: 77 })).room;
    b = await ts.client();
    await b.join(code, "Basil");
    await host.claim("s0");
    await b.claim("s1");
    await host.start();
    stopHost = autoplay(host, { rnd: rng(1) });
  });
  afterAll(async () => {
    stopHost();
    await ts.close();
  });

  it("a quick reconnect keeps the seat with its player and resends missed events", async () => {
    const stopB = autoplay(b, { rnd: rng(2) });
    const room = ts.server.rooms.get(code)!;
    await until(() => room.version > 10, 10_000, "some play");
    stopB();
    const token = b.token!;
    const since = b.lastSeq;
    await b.disconnect();
    // Back before the takeover delay: the seat never leaves its player.
    const b2 = await ts.client();
    const seat = await b2.resume(code, token, since);
    expect(seat.seat).toBe("s1");
    expect(seat.token).toBe(token);
    const view = await b2.waitView(() => true);
    expect(view.seat).toBe("s1");
    expect(room.lobby().seats[1]!.controller).toBe("player");
    expect(room.lobby().seats[1]!.connected).toBe(true);
    // Missed events arrive (from `since + 1`), so the client's log has no gap.
    await until(() => b2.lastSeq >= view.eventSeq, 5000, "catch-up events");
    const firstEvents = b2.messages.find((m) => m.t === "events");
    expect(firstEvents && firstEvents.t === "events" ? firstEvents.from : -1).toBe(since + 1);
    b = b2;
  });

  it("after the takeover delay the AI plays the abandoned seat, and the player can reclaim it", async () => {
    const room = ts.server.rooms.get(code)!;
    const token = b.token!;
    await b.disconnect();
    await until(() => room.lobby().seats[1]!.controller === "ai", 5000, "AI takeover");
    expect(room.lobby().seats[1]!.connected).toBe(false);
    // The host sees it in the lobby.
    await until(() => host.lobby?.seats[1]?.controller === "ai", 5000, "lobby shows takeover");
    // The AI now moves for s1 while the host keeps playing.
    const before = room.log.filter((e) => (e.action as { seat?: string }).seat === "s1" && e.by === "ai").length;
    await until(() => room.log.filter((e) => (e.action as { seat?: string }).seat === "s1" && e.by === "ai").length > before + 3 || room.over, 20_000, "AI moves for s1");

    const b3 = await ts.client();
    await b3.resume(code, token);
    expect(b3.seat).toBe("s1");
    await until(() => room.lobby().seats[1]!.controller === "player", 5000, "reclaimed");
    const v = await b3.waitView(() => true);
    expect(v.seat).toBe("s1");
    expect(v.post).not.toBeNull();
    b = b3;
  });

  it("a wrong token is refused", async () => {
    const x = await ts.client();
    await expect(x.resume(code, "not-a-token")).rejects.toThrow(/BAD_TOKEN/);
  });

  it("an unknown room is refused", async () => {
    const x = await ts.client();
    await expect(x.resume("ZZZZ", "whatever")).rejects.toThrow(/NO_SUCH_ROOM/);
  });

  it("the room pauses when every seated player is gone", async () => {
    const room = ts.server.rooms.get(code)!;
    stopHost();
    await b.disconnect();
    await host.disconnect();
    await until(() => room.lobby().seats.every((s) => s.controller === "ai"), 5000, "all away");
    await sleep(100);
    const v = room.version;
    await sleep(200);
    expect(room.version).toBe(v);
  });
});
