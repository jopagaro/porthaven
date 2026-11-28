/**
 * The server refuses illegal actions and leaves the game untouched.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Action } from "@lien/engine";
import type { GameClient } from "../src/client";
import { stateHash } from "../src/room";
import { startServer, until, type TestServer } from "./helpers";

describe("illegal actions", () => {
  let ts: TestServer;
  let a: GameClient, b: GameClient, spectator: GameClient;
  let code: string;

  beforeAll(async () => {
    ts = await startServer();
    a = await ts.client();
    code = (await a.create("Ada", { seatCount: 2, seed: 9 })).room;
    b = await ts.client();
    spectator = await ts.client();
    await b.join(code, "Basil");
    await spectator.join(code, "Watcher");
    await a.claim("s0");
    await b.claim("s1");
  });
  afterAll(async () => ts.close());

  const room = () => ts.server.rooms.get(code)!;

  it("refuses actions before the game starts", async () => {
    const r = await a.act({ type: "core/roll", seat: "s0" });
    expect(r).toMatchObject({ ok: false, code: "NOT_STARTED" });
  });

  it("refuses a second claim and claims of taken seats", async () => {
    await expect(spectator.claim("s0")).rejects.toThrow(/SEAT_TAKEN/);
    await expect(a.claim("s1")).rejects.toThrow(/ALREADY_SEATED/);
    await expect(spectator.claim("s7" as never)).rejects.toThrow(/NO_SUCH_SEAT/);
  });

  it("refuses everything illegal and leaves the state as it was", async () => {
    await a.start();
    await until(() => !!a.view && !!b.view, 5000, "views");
    const v0 = room().version;
    const h0 = stateHash(room().state!);
    const turn = room().state!.turn.turnNumber;

    const cases: Array<[GameClient, Action | Record<string, unknown>, string, { turn?: number }?]> = [
      [b, { type: "core/roll", seat: "s1" }, "NOT_YOUR_TURN"], // s0's turn
      [b, { type: "core/roll", seat: "s0" }, "NOT_YOUR_SEAT"], // impersonation
      [a, { type: "core/endTurn", seat: "s0" }, "WRONG_PHASE"], // must roll first
      [a, { type: "core/teleport", seat: "s0" }, "UNKNOWN_ACTION"],
      [a, { type: "nonsense", seat: "s0" }, "UNKNOWN_ACTION"],
      [a, { type: "bourse/shock", seat: "s0", ticker: "PTC", bp: 5000 } as Record<string, unknown>, "ILLEGAL_ACTION"], // internal-only
      [a, { type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 1_000_000 }, "INSUFFICIENT"],
      [a, { type: "bourse/buy", seat: "s0", ticker: "NOPE", qty: 1 }, "BOURSE_UNKNOWN_TICKER"],
      [a, { type: "property/buy", seat: "s0", square: 1 }, ""], // nothing on offer
      [a, { type: "core/roll" }, "NO_SEAT"],
      [a, { type: "core/roll", seat: "s0" }, "STALE_TURN", { turn: turn - 1 }],
      [spectator, { type: "core/roll", seat: "s0" }, "NOT_SEATED"],
    ];
    for (const [cl, action, code_, opts] of cases) {
      const r = await cl.act(action as Action, opts ?? {});
      expect(r.ok, `${JSON.stringify(action)} should be refused`).toBe(false);
      if (code_) expect(r.code, JSON.stringify(action)).toContain(code_);
    }
    expect(room().version).toBe(v0);
    expect(stateHash(room().state!)).toBe(h0);
  });

  it("checks an order without applying it: the engine's own refusal, for your own seat only", async () => {
    const v0 = room().version;
    const h0 = stateHash(room().state!);
    const poor = await a.check({ type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 1_000_000 } as Action);
    expect(poor).toMatchObject({ t: "checked", ok: false });
    if (!poor.ok) expect(poor.code).toContain("INSUFFICIENT");
    const fine = await a.check({ type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 1 } as Action);
    expect(fine).toMatchObject({ t: "checked", ok: true });
    // another seat's action, a spectator, and anything but a share order are not checked
    expect(await b.check({ type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 1 } as Action)).toMatchObject({ ok: false, code: "NOT_YOUR_SEAT" });
    expect(await spectator.check({ type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 1 } as Action)).toMatchObject({ ok: false, code: "NOT_SEATED" });
    expect(await a.check({ type: "contracts/propose", seat: "s0", draft: {} } as unknown as Action)).toMatchObject({ ok: false, code: "NOT_CHECKABLE" });
    expect(room().version).toBe(v0);
    expect(stateHash(room().state!)).toBe(h0);
  });

  it("refuses malformed frames", async () => {
    let p = a.waitType("error");
    a.sendRaw("{not json");
    expect((await p).code).toBe("BAD_JSON");
    p = a.waitType("error");
    a.sendRaw(JSON.stringify({ hello: 1 }));
    expect((await p).code).toBe("BAD_MESSAGE");
    p = a.waitType("error");
    a.sendRaw(JSON.stringify({ t: "launchMissiles" }));
    expect((await p).code).toBe("UNKNOWN_MESSAGE");
    const r = await a.act(null as unknown as Action);
    expect(r).toMatchObject({ ok: false, code: "BAD_ACTION" });
  });

  it("applies a duplicate (resent) action only once", async () => {
    const v0 = room().version;
    const turn = room().state!.turn.turnNumber;
    const first = await a.act({ type: "core/roll", seat: "s0" }, { seq: 1000, turn });
    expect(first.ok).toBe(true);
    const again = await a.act({ type: "core/roll", seat: "s0" }, { seq: 1000, turn });
    expect(again).toMatchObject({ ok: true, duplicate: true });
    expect(room().log.slice(v0).filter((e) => e.action.type === "core/roll").length).toBe(1);
  });

  it("refuses host-only requests from other players", async () => {
    let p = b.waitType("error");
    b.send({ t: "save", hostToken: "guess" });
    expect((await p).code).toBe("NOT_HOST");
    p = b.waitType("error");
    b.send({ t: "load", hostToken: "guess", save: {} as never });
    expect((await p).code).toBe("NOT_HOST");
  });
});
