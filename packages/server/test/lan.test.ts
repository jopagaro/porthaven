/**
 * The target table: four people on the LAN. Four bot clients (botplay.ts, what
 * `npm run bot` runs) take every seat of a 4-seat room and play to quarter 6 or later.
 * On the way one of them drops and comes back with its seat token, and a "sleepy" bot
 * never answers an auction, so the English auction clock has to pass it.
 */
import { afterAll, describe, expect, it } from "vitest";
import { checkInvariants, engine, type GameState } from "@lien/engine";
import { startBot, type Bot } from "../src/botplay";
import { GameClient } from "../src/client";
import { stateHash } from "../src/room";
import { seenCash } from "./helpers";
import { rng, sleep, startServer, until, type TestServer, type ViewState } from "./helpers";

describe("four bots on the LAN", () => {
  let ts: TestServer;
  const bots: Bot[] = [];
  afterAll(async () => {
    for (const b of bots) b.stop();
    await Promise.all(bots.map((b) => b.client.disconnect()));
    await ts.close();
  });

  it("play to quarter 6+, with a reconnect mid-game and auction clocks running out", async () => {
    ts = await startServer({ takeoverMs: 150 });
    const clocks = { auction: 120, sealed: 200, turn: 0 };
    const host = await startBot({ url: ts.url, name: "Ada", style: "buyer", create: { seatCount: 4, seed: 20261127, clocks }, start: false, rnd: rng(10) });
    bots.push(host);
    for (const [i, style] of (["plain", "sleepy", "buyer"] as const).entries()) {
      bots.push(await startBot({ url: ts.url, name: `Bot ${i + 1}`, style, room: host.room, rnd: rng(11 + i) }));
    }
    expect(bots.map((b) => b.seat)).toEqual(["s0", "s1", "s2", "s3"]);
    const room = ts.server.rooms.get(host.room)!;
    expect(room.lobby().seats.every((s) => s.claimed && s.kind === "human")).toBe(true);
    expect(room.lobby().settings.clocks).toEqual(clocks);
    await host.client.start();

    const q = () => room.state?.clock.quarter ?? 0;
    const over = () => room.state?.status === "over";

    // ---- mid-game: s1 drops (long enough for the AI to take over), then comes back with its token
    await until(() => q() >= 3 || over(), 240_000, "quarter 3");
    const dropper = bots[1]!;
    dropper.stop();
    const token = dropper.client.token!;
    const since = dropper.client.lastSeq;
    await dropper.client.disconnect();
    await until(() => room.lobby().seats[1]!.controller === "ai", 5000, "AI takeover of s1");
    const aiBefore = room.log.filter((e) => e.by === "ai" && (e.action as { seat?: string }).seat === "s1").length;
    await until(() => room.log.filter((e) => e.by === "ai" && (e.action as { seat?: string }).seat === "s1").length > aiBefore || over(), 20_000, "the AI plays s1");
    await sleep(50);
    const back = await new GameClient(ts.url).connect();
    const seat = await back.resume(host.room, token, since);
    expect(seat.seat).toBe("s1");
    expect(typeof seat.lastSeq).toBe("number");
    await back.waitView(() => true);
    expect(room.lobby().seats[1]!.controller).toBe("player");
    // The missed events come first, from since + 1.
    const firstEvents = back.messages.find((m) => m.t === "events");
    expect(firstEvents && firstEvents.t === "events" ? firstEvents.from : -1).toBe(since + 1);
    dropper.play(back);

    // ---- on to quarter 6
    await until(() => q() >= 6 || over(), 400_000, "quarter 6");
    for (const b of bots) b.stop();
    await room.idle();
    const st = room.state!;
    expect(q() >= 6 || over()).toBe(true);
    expect(checkInvariants(st)).toEqual([]);

    // Every seat acted as a player through its socket; s1 was also played by the AI while away.
    for (const s of ["s0", "s1", "s2", "s3"]) expect(room.log.some((e) => e.by === "player" && (e.action as { seat?: string }).seat === s)).toBe(true);
    expect(room.log.some((e) => e.by === "ai" && (e.action as { seat?: string }).seat === "s1")).toBe(true);

    // The auction clock ran out on the sleepy bot (s2), which never passes by itself.
    const clockPasses = room.log.filter((e) => e.by === "server" && e.action.type === "property/pass");
    expect(clockPasses.length).toBeGreaterThan(0);
    expect(clockPasses.some((e) => (e.action as { seat: string }).seat === "s2")).toBe(true);
    expect(room.log.some((e) => e.by === "player" && (e.action as { seat?: string }).seat === "s2" && e.action.type === "property/pass")).toBe(false);
    // Any sealed decision the sleepy bot faced was answered by the deadline.
    const sealedBySleepy = room.log.filter((e) => e.by === "player" && (e.action as { seat?: string }).seat === "s2" && /sealedBid|tenderBid/.test(e.action.type));
    expect(sealedBySleepy).toEqual([]);

    // Clients converge on the server's state; nobody sees the seed.
    await until(() => bots.every((b) => b.client.view?.version === room.version), 10_000, "views to converge");
    for (const b of bots) {
      const vs = b.client.view!.state as unknown as ViewState & GameState;
      expect(vs.turn.turnNumber).toBe(st.turn.turnNumber);
      // its own cash exactly; every other seat's as the floor of its band
      expect(vs.ledger.cash).toEqual(seenCash(st, b.client.seat));
      expect(vs.config.seed).toBe(0);
      expect(b.client.lobby!.settings.seed).toBeUndefined();
    }

    // The buyers bought: the game is not just four people declining everything.
    expect((st.lots as Array<{ owner: string | null }>).filter((l) => (l.owner ?? "").startsWith("s")).length).toBeGreaterThan(4);

    // The log, clock moves included, replays to the identical state.
    expect(stateHash(engine.replay(room.config!, room.log.map((e) => e.action)))).toBe(stateHash(st));
    // A save round-trips too.
    const save = await host.client.save();
    expect(save.actions.some((e) => e.by === "server")).toBe(true);
  });
});
