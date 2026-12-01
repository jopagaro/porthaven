/**
 * The simultaneous desk phase: other seats act while the active seat rolls, and the
 * server applies everything one at a time in arrival order.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { GameClient } from "../src/client";
import { startServer, until, type TestServer } from "./helpers";

describe("simultaneous desk phase", () => {
  let ts: TestServer;
  let a: GameClient, b: GameClient, c: GameClient;
  let code: string;

  beforeAll(async () => {
    ts = await startServer({ rulesVersion: 2 }); // edition 2: share orders go through off-turn (edition 3 keeps them to the seat's own turn)
    a = await ts.client();
    code = (await a.create("Ada", { seatCount: 3, seed: 4242 })).room;
    b = await ts.client();
    c = await ts.client();
    await b.join(code, "Basil");
    await c.join(code, "Cora");
    await a.claim("s0");
    await b.claim("s1");
    await c.claim("s2");
    await a.start();
    await until(() => !!b.view && !!c.view, 5000, "views");
    expect(ts.server.rooms.get(code)!.config!.rulesVersion).toBe(2);
  });
  afterAll(async () => ts.close());

  it("lets other seats trade while the active seat rolls, serialized in arrival order", async () => {
    const room = ts.server.rooms.get(code)!;
    expect(room.state!.turn.active).toBe("s0");
    // b's Docket offers desk actions although it is not b's turn.
    const bDesk = b.view!.docket.filter((d) => d.available !== false && d.action.type === "bourse/buy");
    expect(bDesk.length).toBeGreaterThan(0);
    const v0 = room.version;
    // Fire all three at once.
    const [roll, buyB, buyC] = await Promise.all([
      a.act({ type: "core/roll", seat: "s0" }),
      b.act({ type: "bourse/buy", seat: "s1", ticker: "PTC", qty: 5 }),
      c.act({ type: "bourse/buy", seat: "s2", ticker: "HSL", qty: 3 }),
    ]);
    expect(roll.ok).toBe(true);
    expect(buyB.ok).toBe(true);
    expect(buyC.ok).toBe(true);
    const applied = room.log.slice(v0).map((e) => e.action.type);
    expect(applied).toEqual(["core/roll", "bourse/buy", "bourse/buy"]); // arrival order
    expect(new Set([roll.logIndex, buyB.logIndex, buyC.logIndex]).size).toBe(3);
    expect(room.state!.shares.holdings.s1?.PTC).toBeGreaterThanOrEqual(5);
    expect(room.state!.shares.holdings.s2?.HSL).toBeGreaterThanOrEqual(3);
  });

  it("broadcasts each action's events to every seat, tagged with its cause", async () => {
    await until(() => a.messages.some((m) => m.t === "events" && m.cause?.seat === "s2" && m.cause.type === "bourse/buy"), 5000, "events at a");
    const ev = a.messages.find((m) => m.t === "events" && m.cause?.seat === "s1");
    expect(ev && ev.t === "events" ? ev.cause?.by : null).toBe("player");
  });
});
