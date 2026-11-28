/**
 * Room clocks: the English auction's "going, going, gone", the sealed-bid deadline and
 * the gentle turn timer. Each runs out on the server, which then proposes exactly the
 * move a player would (logged with by: "server"), so the log still replays exactly.
 */
import { afterEach, describe, expect, it } from "vitest";
import { engine, type Action, type GameState, type SeatId } from "@lien/engine";
import { autoplay, type GameClient } from "../src/client";
import { botChoice } from "../src/botplay";
import { resolveClocks, timeoutAnswer } from "../src/clocks";
import { normaliseSettings, publicSettings, stateHash, type Room } from "../src/room";
import type { ClockInfo, ServerMsg } from "../src/protocol";
import { rng, sleep, startServer, until, type TestServer } from "./helpers";

let ts: TestServer | null = null;
afterEach(async () => {
  await ts?.close();
  ts = null;
});

function clockMsgs(c: GameClient): ClockInfo[][] {
  return c.messages.filter((m): m is Extract<ServerMsg, { t: "clocks" }> => m.t === "clocks").map((m) => m.clocks.items);
}

describe("clock settings", () => {
  it("defaults suit four friends: a 10 s auction clock, a 45 s sealed deadline, no turn timer", () => {
    expect(resolveClocks(undefined)).toEqual({ auction: 10_000, sealed: 45_000, turn: 0 });
    expect(resolveClocks({ turn: 90_000 })).toEqual({ auction: 10_000, sealed: 45_000, turn: 90_000 });
    expect(normaliseSettings({ clocks: { auction: 5000, sealed: -1, turn: "x" as never, bogus: 3 } as never }).clocks).toEqual({ auction: 5000, sealed: 45_000 });
    expect(normaliseSettings({}).clocks).toBeUndefined();
  });

  it("players see the clocks resolved and never the seed", () => {
    const pub = publicSettings(normaliseSettings({ seed: 1234, clocks: { auction: 0 } }));
    expect(pub.seed).toBeUndefined();
    expect(pub.clocks).toEqual({ auction: 0, sealed: 45_000, turn: 0 });
  });
});

describe("the English auction clock", () => {
  it("starts with the auction, restarts on a bid, and passes the silent human when it runs out", async () => {
    ts = await startServer();
    const a = await ts.client();
    const b = await ts.client();
    const code = (await a.create("Ada", { seatCount: 2, seed: 4242, clocks: { auction: 300, sealed: 0, turn: 0 } })).room;
    await b.join(code, "Basil");
    await a.claim("s0");
    await b.claim("s1");
    await a.start();
    const room = ts.server.rooms.get(code)!;

    // Both decline every purchase; s0 never answers an auction; s1 bids the minimum once, 60 ms after it opens.
    const bidOnce = new Set<string>();
    b.on((m) => {
      if (m.t !== "view") return;
      const bid = m.view.answers.find((x) => x.type === "property/bid") as (Action & { auction: string; cents: number }) | undefined;
      if (!bid || bidOnce.has(bid.auction)) return;
      bidOnce.add(bid.auction);
      setTimeout(() => void b.act(bid), 60);
    });
    const stops = [
      autoplay(a, { rnd: rng(1), choose: (v, r, av) => botChoice("sleepy", v, r, av) }),
      autoplay(b, { rnd: rng(2), choose: (v, r, av) => (v.answers.some((x) => x.type === "property/bid") ? null : botChoice("plain", v, r, av)) }),
    ];
    try {
      await until(() => room.log.some((e) => e.by === "server" && e.action.type === "property/pass"), 30_000, "a clock pass");
    } finally {
      stops.forEach((s) => s());
    }
    await room.idle();
    const pass = room.log.find((e) => e.by === "server" && e.action.type === "property/pass")!;
    expect((pass.action as { seat: SeatId }).seat).toBe("s0");
    const auction = (pass.action as { auction: string }).auction;
    // s1 had bid in that auction, as a player.
    expect(room.log.some((e) => e.by === "player" && e.action.type === "property/bid" && (e.action as { auction: string }).auction === auction)).toBe(true);
    // The pass came no sooner than the clock after the bid.
    const bidAt = room.log.findIndex((e) => e.action.type === "property/bid" && (e.action as { auction: string }).auction === auction);
    expect(bidAt).toBeLessThan(pass.i);
    // Clients saw the clock: first with both humans, then restarted (later deadline) with only s0 left.
    const seen = clockMsgs(a).flat().filter((c) => c.kind === "auction" && c.auction === auction);
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen[0]!.seats.sort()).toEqual(["s0", "s1"]);
    expect(seen[0]!.durationMs).toBe(300);
    const after = seen.filter((c) => c.seats.length === 1 && c.seats[0] === "s0");
    expect(after.length).toBeGreaterThan(0);
    expect(after[0]!.deadline).toBeGreaterThan(seen[0]!.deadline);
    await until(() => a.lastSeq >= room.eventSeq, 5000, "a's events");
    // s1 won it.
    expect(a.events.some((e) => e.type === "property/auctionWon" && (e as { auction?: string }).auction === auction && (e as { seat?: string }).seat === "s1")).toBe(true);
    // Views carry the clocks too, with the server's time for skew.
    expect(a.view!.clocks).toBeDefined();
    expect(typeof a.view!.clocks!.now).toBe("number");
    // The log (with the server's passes) replays to the same state.
    expect(stateHash(engine.replay(room.config!, room.log.map((e) => e.action)))).toBe(stateHash(room.state!));
  });

  it("is off when set to 0: a silent bidder holds the auction open", async () => {
    ts = await startServer();
    const a = await ts.client();
    const code = (await a.create("Ada", { seatCount: 2, seed: 4242, clocks: { auction: 0 } })).room;
    await a.claim("s0");
    await a.start();
    const room = ts.server.rooms.get(code)!;
    const stop = autoplay(a, { rnd: rng(1), choose: (v, r, av) => botChoice("sleepy", v, r, av) });
    try {
      // s1 is an AI seat: it bids automatically, so the auction waits on s0 only.
      await until(() => room.state!.pending.some((p) => p.kind === "englishAuction"), 20_000, "an auction");
      await sleep(400);
      expect(room.state!.pending.some((p) => p.kind === "englishAuction")).toBe(true);
      expect(room.clockView().items).toEqual([]);
      expect(room.log.some((e) => e.by === "server")).toBe(false);
    } finally {
      stop();
    }
  });
});

describe("the sealed-bid deadline", () => {
  it("seals an empty bid for each human who has not bid", async () => {
    ts = await startServer();
    const a = await ts.client();
    const b = await ts.client();
    const code = (await a.create("Ada", { seatCount: 3, seed: 99, clocks: { sealed: 250, auction: 0, turn: 0 } })).room;
    await b.join(code, "Basil");
    await a.claim("s0");
    await b.claim("s1");
    await a.start();
    const room = ts.server.rooms.get(code)!;
    await room.idle();
    await until(() => !!room.state && room.state.turn.active === "s0" && room.state.pending.length === 0, 5000, "s0's turn");

    // A sealed liquidation auction, as the engine opens one (GAME_DESIGN §3.4): s2 is an AI and has bid already.
    injectSealed(room, ["s0", "s1"]);
    await until(() => a.view?.answers.some((x) => x.type === "property/sealedBid") === true, 5000, "the sealed decision");
    const clock = room.clockView().items.find((c) => c.kind === "sealed")!;
    expect(clock).toBeDefined();
    expect(clock.seats.sort()).toEqual(["s0", "s1"]);
    expect(clock.pending).toBe("PD-TEST");

    // s0 seals "no bid" itself; s1 says nothing.
    const zero = a.view!.answers.find((x) => x.type === "property/sealedBid" && (x as { cents: number }).cents === 0)!;
    expect((await a.act(zero)).ok).toBe(true);
    expect(room.clockView().items.find((c) => c.kind === "sealed")!.seats).toEqual(["s1"]);
    // ... and the deadline is not moved by a sealed bid.
    expect(room.clockView().items.find((c) => c.kind === "sealed")!.deadline).toBe(clock.deadline);
    await until(() => !room.state!.pending.some((p) => p.id === "PD-TEST"), 5000, "the reveal");
    const last = room.log[room.log.length - 1]!;
    expect(last.by).toBe("server");
    expect(last.action).toEqual({ type: "property/sealedBid", seat: "s1", auction: "AU-TEST", cents: 0 });
    expect(room.clockView().items.filter((c) => c.kind === "sealed")).toEqual([]);
  });

  it("timeoutAnswer picks the abstention among the engine's own answers", () => {
    const st = injectSealed(null, ["s0", "s1"]);
    const p = st.pending.find((x) => x.id === "PD-TEST")!;
    expect(timeoutAnswer(engine, st, p, "s1")).toEqual({ type: "property/sealedBid", seat: "s1", auction: "AU-TEST", cents: 0 });
  });
});

describe("the turn timer", () => {
  it("is off by default", async () => {
    ts = await startServer();
    const a = await ts.client();
    const code = (await a.create("Ada", { seatCount: 2, seed: 7 })).room;
    await a.claim("s0");
    await a.start();
    await sleep(300);
    const room = ts.server.rooms.get(code)!;
    expect(room.lobby().seats[0]!.controller).toBe("player");
    expect(room.clockView().items.filter((c) => c.kind === "turn")).toEqual([]);
  });

  it("hands an idle human to the AI, and gives the seat back on their next message", async () => {
    ts = await startServer();
    const a = await ts.client();
    // Short auction/sealed clocks too: the turn timer stands aside for a decision another clock
    // times, and a default 10 s auction clock (an AI decline after "back") would outlast the waits below.
    const code = (await a.create("Ada", { seatCount: 2, seed: 7, clocks: { turn: 250, auction: 200, sealed: 200 } })).room;
    await a.claim("s0");
    await a.start();
    const room = ts.server.rooms.get(code)!;
    // s0 opens the game and does nothing: the turn clock runs.
    await until(() => room.clockView().items.some((c) => c.kind === "turn" && c.seats[0] === "s0"), 5000, "the turn clock");
    expect(room.clockView().items.find((c) => c.id === "turn:s0")!.durationMs).toBe(250);
    await until(() => room.lobby().seats[0]!.idle === true, 5000, "idle takeover");
    expect(room.lobby().seats[0]!.controller).toBe("ai");
    expect(room.lobby().seats[0]!.connected).toBe(true);
    await until(() => a.lobby?.seats[0]?.idle === true, 5000, "the lobby says so");
    // The AI plays s0's turn meanwhile.
    await until(() => room.log.some((e) => e.by === "ai" && (e.action as { seat?: string }).seat === "s0"), 10_000, "an AI move for s0");
    // "I'm back." (Waits are on the lobby messages, not polls, so a busy machine cannot miss the window.)
    const seatBack = () => a.waitFor((m) => m.t === "lobby" && m.lobby.seats[0]!.controller === "player" && !m.lobby.seats[0]!.idle, 5000);
    let back = seatBack();
    a.send({ t: "back" });
    await back;
    // Next time the game waits on s0 the clock runs again; an action (not just "back") also takes the seat back.
    if (!room.over) {
      await a.waitFor((m) => (m.t === "lobby" && m.lobby.seats[0]!.idle === true) || m.t === "gameOver", 10_000);
      if (!room.over) {
        back = seatBack();
        const v = a.view!;
        const move = v.answers[0] ?? v.docket.find((d) => d.available !== false)?.action ?? ({ type: "core/roll", seat: "s0" } as Action);
        void a.act(move, { turn: (v.state.turn as { turnNumber: number }).turnNumber });
        await back; // accepted or refused, the action itself hands the seat back
      }
    }
    await room.idle();
    expect(stateHash(engine.replay(room.config!, room.log.map((e) => e.action)))).toBe(stateHash(room.state!));
  });
});

/** Put a sealed liquidation auction of square 1 into `room`'s state (or a fresh game's), awaiting `seats`. */
function injectSealed(room: Room | null, seats: SeatId[]): GameState {
  const st: GameState = room ? room.state! : engine.start({ seatCount: 3, seed: 99, seats: [{ kind: "human" }, { kind: "human" }, { kind: "ai" }] } as never).state;
  const prop = (st.modules as unknown as { property: { auctions: unknown[] } }).property;
  prop.auctions.push({
    id: "AU-TEST",
    kind: "sealed",
    subject: { kind: "lot", square: 1 },
    reason: "other",
    seller: "EXCHEQUER",
    reserve: 1000,
    bids: { s2: 0 },
    awaiting: [...seats],
    claims: [],
    proceedsTo: "EXCHEQUER",
    ifUnsold: "keep",
    pendingId: "PD-TEST",
  });
  st.pending.push({ id: "PD-TEST", module: "property", kind: "sealedAuction", seats: [...seats], data: { auction: "AU-TEST", square: 1, reserve: 1000 }, createdTurn: st.turn.turnNumber } as never);
  if (room) (room as unknown as { reconcileClocks(e: unknown[], a: null): void }).reconcileClocks([], null);
  if (room) room.broadcastLobby();
  if (room) for (const p of (room as unknown as { peers: Set<import("../src/room").Peer> }).peers) room.sendView(p);
  return st;
}
