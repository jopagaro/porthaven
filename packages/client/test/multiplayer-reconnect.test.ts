/**
 * The connection banner's source of truth: RoomSource.connection goes "reconnecting" when the
 * socket drops and back to "online" by itself once the server can be reached again (the
 * multiplayer screen's banner follows onConnection). Against a real room server.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { createLienServer, type LienServer } from "@lien/server";
import { RoomSource, type SocketLike } from "../src/source/room";

function until(cond: () => boolean, ms: number, what: string): Promise<void> {
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (cond()) return resolve();
      if (Date.now() - t0 > ms) return reject(new Error(`timed out waiting for ${what}`));
      setTimeout(tick, 10);
    };
    tick();
  });
}

describe("reconnecting", () => {
  let server: LienServer;
  let url: string;
  beforeAll(async () => {
    server = await createLienServer({ port: 0, host: "127.0.0.1", ai: null, aiDelayMs: 0, heartbeatMs: 60_000, log: () => {} });
    url = `ws://127.0.0.1:${(await server.listen()).port}/ws`;
  });
  afterAll(async () => {
    await server.close();
  });

  it("reports the drop and the return, and keeps the chair", async () => {
    let down = false;
    const sockets: SocketLike[] = [];
    const factory = (u: string): SocketLike => {
      if (down) throw new Error("down");
      const ws = new WebSocket(u) as unknown as SocketLike;
      sockets.push(ws);
      return ws;
    };
    const s = await RoomSource.create({ url, name: "Ada", storage: null, socket: factory, settings: { seatCount: 2 } });
    await s.claim("s0", "Ada");
    await s.start();
    const seen: string[] = [];
    s.onConnection((c) => seen.push(c));
    down = true;
    sockets[sockets.length - 1]!.close();
    await until(() => s.connection === "reconnecting", 3000, "reconnecting");
    await new Promise((r) => setTimeout(r, 1200));
    expect(s.connection).toBe("reconnecting");
    down = false;
    await until(() => s.connection === "online", 8000, "back online");
    await until(() => s.seat === "s0" && s.lobby?.seats[0]?.connected === true, 3000, "the chair back");
    expect(seen[0]).toBe("reconnecting");
    expect(seen[seen.length - 1]).toBe("online");
    s.close();
  });
});
