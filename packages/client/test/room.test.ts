/**
 * RoomSource against a real room server, in-process (packages/server's
 * createLienServer on a free localhost port): the drop-in for LocalSource on the LAN.
 *
 * Two seats are RoomSources played by a bot that proposes from the batches' views, as a
 * screen would; the other two are the server's own bot clients. One RoomSource seat
 * never answers an English auction, so the room's auction clock passes it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { engine, type Action, type SeatId } from "@lien/engine";
import { createLienServer, startBot, stateHash, type Bot, type LienServer } from "@lien/server";
import { RoomError, RoomSource, joinCodeFrom, roomWsUrl, savedRoom, type SocketLike, type StorageLike } from "../src/source/room";
import type { Batch, SeatView } from "../src/source/types";
import { botAction } from "./helpers";

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

function until(cond: () => boolean, ms: number, what: string): Promise<void> {
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (cond()) return resolve();
      if (Date.now() - t0 > ms) return reject(new Error(`timed out waiting for ${what}`));
      setTimeout(tick, 5);
    };
    tick();
  });
}

const isAuction = (v: SeatView) => v.answers.some((a) => a.type === "property/bid" || a.type === "property/pass");

/** Play a seat from the source's batches, as a screen would: propose from the newest view. */
function play(source: RoomSource, opts: { skipAuctions?: boolean } = {}) {
  let busy = false;
  let stopped = false;
  const refused: Array<{ action: Action; code: string; message: string }> = [];
  const avoid = new Set<string>();
  let avoidAt = -1;
  const tick = async () => {
    if (busy || stopped) return;
    const v = source.view;
    if (!v || v.state.status !== "playing" || !v.seat || !v.waitingOn.includes(v.seat)) return;
    if (opts.skipAuctions && isAuction(v)) return;
    if (v.version !== avoidAt) {
      avoid.clear();
      avoidAt = v.version;
    }
    let a = botAction(v);
    if (a && avoid.has(JSON.stringify(a))) a = v.docket.find((d) => d.available !== false && !avoid.has(JSON.stringify(d.action)))?.action ?? null;
    if (!a) return;
    busy = true;
    try {
      const r = await source.propose(a);
      if (!r.ok) {
        refused.push({ action: a, code: r.code, message: r.message });
        avoid.add(JSON.stringify(a));
      }
    } finally {
      busy = false;
    }
    setTimeout(() => void tick(), 0);
  };
  const off = source.subscribe(() => void tick());
  void tick();
  return {
    refused,
    stop() {
      stopped = true;
      off();
    },
    kick: () => void tick(),
  };
}

describe("RoomSource on a real room server", () => {
  let server: LienServer;
  let url: string;
  const bots: Bot[] = [];
  const sources: RoomSource[] = [];

  beforeAll(async () => {
    // edition 2: the dry run below checks a share order off-turn (edition 3 keeps share orders to the seat's own turn)
    server = await createLienServer({ port: 0, host: "127.0.0.1", ai: null, aiDelayMs: 0, takeoverMs: 2000, heartbeatMs: 60_000, rulesVersion: 2, log: () => {} });
    const { port } = await server.listen();
    url = `ws://127.0.0.1:${port}/ws`;
  });
  afterAll(async () => {
    for (const b of bots) b.stop();
    for (const s of sources) s.close();
    await Promise.all(bots.map((b) => b.client.disconnect()));
    await server.close();
  });

  it("joins by code, claims seats, plays, refuses with the engine's words, survives a drop and a reload, and saves", async () => {
    const hostStore = memoryStorage();
    const ada = await RoomSource.create({ url, name: "Ada", storage: hostStore, settings: { seatCount: 4, seed: 5150, clocks: { auction: 150, sealed: 300, turn: 0 } } });
    sources.push(ada);
    expect(ada.room).toMatch(/^[A-Z]{4}$/);
    expect(ada.isHost).toBe(true);
    const code = ada.room!;
    const lobbies: number[] = [];
    ada.onLobby((l) => lobbies.push(l.seats.filter((s) => s.claimed).length));
    await ada.claim("s0");
    expect(ada.seat).toBe("s0");
    expect(savedRoom(hostStore)).toMatchObject({ room: code, seat: "s0", name: "Ada" });
    expect(savedRoom(hostStore)!.token).toBe(ada.token);
    expect(savedRoom(hostStore)!.hostToken).toBe(ada.hostToken);

    const basilStore = memoryStorage();
    const basil = await RoomSource.join({ url, room: code.toLowerCase(), name: "Basil", storage: basilStore });
    sources.push(basil);
    expect(basil.isHost).toBe(false);
    expect(basil.lobby!.seats.map((s) => s.claimed)).toEqual([true, false, false, false]);
    expect(basil.lobby!.settings.seed).toBeUndefined();
    expect(basil.lobby!.settings.clocks).toEqual({ auction: 150, sealed: 300, turn: 0 });
    // A taken seat is refused with the server's code.
    await expect(basil.claim("s0")).rejects.toMatchObject({ code: "SEAT_TAKEN" });
    await basil.claim("s1", "Basil");

    bots.push(await startBot({ url, room: code, name: "Cora", style: "buyer", seat: "s2" }));
    bots.push(await startBot({ url, room: code, name: "Dmitri", style: "plain", seat: "s3" }));
    await until(() => lobbies.includes(4), 5000, "four claimed seats in Ada's lobby");

    const adaBatches: Batch[] = [];
    ada.subscribe((b) => adaBatches.push(b));
    const basilBatches: Batch[] = [];
    basil.subscribe((b) => basilBatches.push(b));
    const clockSeen: string[] = [];
    basil.onClocks((c) => {
      for (const it of c.items) if (it.kind === "auction" && basil.remainingMs(it) > 0) clockSeen.push(it.id);
    });

    // A spectator can watch, but not act or save.
    const eve = await RoomSource.join({ url, room: code, name: "Eve", storage: null });
    sources.push(eve);
    await expect(basil.save()).rejects.toBeInstanceOf(RoomError);
    await expect(basil.start()).rejects.toMatchObject({ code: "NOT_HOST" });

    const first = await ada.start();
    expect(first.seat).toBe("s0");
    expect(ada.status).toBe("ready");
    expect(adaBatches[0]!.reset).toBe(true);
    expect(adaBatches[0]!.cause.type).toBe("start");
    expect(adaBatches[0]!.events.length).toBeGreaterThan(0);
    const eveView = await eve.ready();
    expect(eveView.seat).toBeNull();
    expect((await eve.propose({ type: "core/roll", seat: "s0" } as Action)).ok).toBe(false);

    // Refusals carry the engine's code and its plain words (no "[CODE]" prefix).
    const wrong = await basil.propose({ type: "core/endTurn", seat: "s1" } as Action);
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) {
      expect(wrong.code).toMatch(/^[A-Z_]+$/);
      expect(wrong.message).not.toMatch(/^\[/);
    }
    const notMine = await basil.propose({ type: "core/roll", seat: "s0" } as Action);
    expect(notMine).toMatchObject({ ok: false, code: "NOT_YOUR_SEAT" });

    // A dry run (check) asks the server's engine about this seat's own share order and applies nothing: the engine's
    // refusal in plain words, or ok; other seats' orders, other action types and spectators get no verdict.
    const v0 = server.rooms.get(code)!.version;
    const huge = await basil.check({ type: "bourse/buy", seat: "s1", ticker: "PTC", qty: 5000 } as unknown as Action);
    expect(huge?.ok).toBe(false);
    if (huge && !huge.ok) expect(huge.message).not.toMatch(/^\[/);
    expect(await basil.check({ type: "bourse/buy", seat: "s1", ticker: "PTC", qty: 1 } as unknown as Action)).toEqual({ ok: true });
    expect(await basil.check({ type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 1 } as unknown as Action)).toMatchObject({ ok: false, code: "NOT_YOUR_SEAT" });
    expect(await basil.check({ type: "core/roll", seat: "s1" } as Action)).toBeNull();
    expect(await eve.check({ type: "bourse/buy", seat: "s1", ticker: "PTC", qty: 1 } as unknown as Action)).toBeNull();
    expect(server.rooms.get(code)!.version).toBe(v0);

    // propose() resolves after its batch has been delivered.
    const room = server.rooms.get(code)!;
    await until(() => !!ada.view && ada.view.waitingOn.includes("s0"), 10_000, "Ada's turn");
    const roll = ada.view!.docket.find((d) => d.action.type === "core/roll" && d.available !== false)!.action;
    const before = adaBatches.length;
    const r = await ada.propose(roll);
    expect(r).toEqual({ ok: true });
    const mine = adaBatches.slice(before).find((b) => b.cause.type === "core/roll" && b.cause.seat === "s0");
    expect(mine).toBeDefined();
    expect(mine!.cause.by).toBe("player");
    expect(mine!.view.version).toBe(mine!.cause.logIndex + 1);

    const pa = play(ada);
    let pb = play(basil, { skipAuctions: true });
    try {
      await until(() => (room.state?.clock.quarter ?? 0) >= 2, 120_000, "quarter 2");

      // ---- a drop: the socket dies; the source reconnects and resumes by itself
      const sinceDrop = basilBatches.length;
      const conn: string[] = [];
      basil.onConnection((c) => conn.push(c));
      (basil as unknown as { ws: SocketLike }).ws.close();
      await until(() => conn.includes("reconnecting") && basil.connection === "online", 10_000, "reconnect");
      await until(() => basilBatches.slice(sinceDrop).some((b) => b.reset && b.cause.type === "resume"), 10_000, "a resume batch");
      expect(basil.seat).toBe("s1");
      pb.kick();

      // ---- a reload: the page goes away; a new source resumes from storage
      await until(() => (room.state?.clock.quarter ?? 0) >= 3, 120_000, "quarter 3");
      pb.stop();
      basil.close();
      expect(basil.status).toBe("closed");
      const basil2 = await RoomSource.resume({ url, room: code, storage: basilStore });
      sources.push(basil2);
      expect(basil2.seat).toBe("s1");
      expect(basil2.name).toBe("Basil");
      const v2 = await basil2.ready();
      expect(v2.seat).toBe("s1");
      expect(room.lobby().seats[1]!.controller).toBe("player");
      // Its next actions are applied, not taken for duplicates of the old page's.
      const logBefore = room.log.filter((e) => e.by === "player" && (e.action as { seat?: string }).seat === "s1").length;
      pb = play(basil2, { skipAuctions: true });
      await until(() => room.log.filter((e) => e.by === "player" && (e.action as { seat?: string }).seat === "s1").length > logBefore, 60_000, "s1 to act after the reload");

      await until(() => (room.state?.clock.quarter ?? 0) >= 4 || room.over, 180_000, "quarter 4");
      pa.stop();
      pb.stop();
      for (const b of bots) b.stop();
      await room.idle();

      // One batch per action for Ada (after the reset), in log order, each with the view after it.
      const live = adaBatches.filter((b) => !b.reset && b.cause.logIndex >= 0);
      for (let i = 1; i < live.length; i++) {
        expect(live[i]!.cause.logIndex).toBe(live[i - 1]!.cause.logIndex + 1);
        expect(live[i]!.view.version).toBe(live[i]!.cause.logIndex + 1);
      }
      expect(live.length).toBeGreaterThan(50);
      for (let i = 1; i < adaBatches.length; i++) expect(adaBatches[i]!.seq).toBe(adaBatches[i - 1]!.seq + 1);
      // The auction clock ran out on Basil (who never answers auctions) and Basil saw it running.
      expect(room.log.some((e) => e.by === "server" && e.action.type === "property/pass" && (e.action as { seat: SeatId }).seat === "s1")).toBe(true);
      expect(clockSeen.length).toBeGreaterThan(0);
      // Nothing the bots proposed was refused but what the engine refused for a reason.
      for (const x of [...pa.refused, ...pb.refused]) expect(x.code).toMatch(/^[A-Z_]+$/);

      // ---- host save and load
      await until(() => ada.view?.version === room.version, 10_000, "Ada up to date");
      const save = await ada.save();
      expect(save.format).toBe("lien-ledger-save");
      expect(save.actions.length).toBe(room.version);
      expect(stateHash(engine.replay(save.config, save.actions.map((e) => e.action)))).toBe(save.stateHash);
      const loadBatch = new Promise<Batch>((resolve) => {
        const off = basil2.subscribe((b) => {
          if (b.reset && b.cause.type === "load") {
            off();
            resolve(b);
          }
        });
      });
      await ada.load(save);
      const lb = await loadBatch;
      expect(lb.view.epoch).toBe(1);
      expect(lb.view.version).toBe(save.actions.length);
    } finally {
      pa.stop();
      pb.stop();
    }
  });

  it("refuses a resume without a valid token", async () => {
    await expect(RoomSource.resume({ url, room: "ABCD", token: "nope", storage: null })).rejects.toMatchObject({ code: "NO_SUCH_ROOM" });
    const host = await RoomSource.create({ url, name: "Host", storage: null });
    sources.push(host);
    await expect(RoomSource.resume({ url, room: host.room!, token: "nope", storage: null })).rejects.toMatchObject({ code: "BAD_TOKEN" });
    await expect(RoomSource.resume({ url, room: host.room!, storage: memoryStorage() })).rejects.toMatchObject({ code: "NO_TOKEN" });
  });
});

describe("RoomSource frame mapping (a fake socket)", () => {
  class FakeSocket implements SocketLike {
    readyState = 0;
    sent: unknown[] = [];
    onopen: ((ev: unknown) => void) | null = null;
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    onclose: ((ev: unknown) => void) | null = null;
    onerror: ((ev: unknown) => void) | null = null;
    send(d: string) {
      this.sent.push(JSON.parse(d));
    }
    close() {
      this.readyState = 3;
      this.onclose?.({});
    }
    open() {
      this.readyState = 1;
      this.onopen?.({});
    }
    push(m: unknown) {
      this.onmessage?.({ data: JSON.stringify(m) });
    }
  }
  const view = (version: number, extra: Partial<SeatView> = {}): SeatView =>
    ({ room: "QPLM", seat: "s1", version, epoch: 0, eventSeq: version, state: { status: "playing", turn: { turnNumber: 1 } }, docket: [], waitingOn: [], waitingFor: "turn", answers: [], post: { items: [], unread: 0 }, redactions: [], ...extra }) as unknown as SeatView;

  it("asks for a view per action, pairs events with views, merges coalesced frames, and resolves propose on its batch", async () => {
    let sock!: FakeSocket;
    const p = RoomSource.join({ url: "ws://x/ws", room: "QPLM", name: "Basil", storage: null, socket: () => (sock = new FakeSocket()) });
    sock.open();
    await new Promise((r) => setTimeout(r, 0));
    expect(sock.sent[0]).toEqual({ t: "prefs", views: "each" });
    expect(sock.sent[1]).toEqual({ t: "join", room: "QPLM", name: "Basil" });
    sock.push({ t: "joined", room: "QPLM", lobby: { room: "QPLM", started: true, over: false, seats: [], settings: {} } });
    const src = await p;
    const out: Batch[] = [];
    src.subscribe((b) => out.push(b));
    const claim = src.claim("s1");
    await new Promise((r) => setTimeout(r, 0));
    sock.push({ t: "seat", room: "QPLM", seat: "s1", token: "T", lastSeq: 41 });
    await claim;
    sock.push({ t: "view", view: view(3) });
    expect(out[0]!.reset).toBe(true);
    expect(out[0]!.cause.type).toBe("claim");
    // each mode: events, view
    sock.push({ t: "events", from: 10, seq: 11, events: [{ type: "a" }, { type: "b" }], cause: { seat: "s0", type: "core/roll", by: "player", logIndex: 3 } });
    sock.push({ t: "view", view: view(4) });
    expect(out[1]).toMatchObject({ events: [{ type: "a" }, { type: "b" }], cause: { seat: "s0", type: "core/roll", by: "player", logIndex: 3 } });
    expect(out[1]!.reset).toBeUndefined();
    // coalesced: two frames, one view → one merged batch with the last cause
    sock.push({ t: "events", from: 12, seq: 12, events: [{ type: "c" }], cause: { seat: "s2", type: "x/one", by: "ai", logIndex: 4 } });
    sock.push({ t: "events", from: 13, seq: 13, events: [{ type: "d" }], cause: { seat: "s3", type: "x/two", by: "ai", logIndex: 5 } });
    sock.push({ t: "view", view: view(6) });
    expect(out[2]!.events.map((e) => e.type)).toEqual(["c", "d"]);
    expect(out[2]!.cause.type).toBe("x/two");
    // a duplicate view adds nothing; an older one is ignored
    sock.push({ t: "view", view: view(6) });
    sock.push({ t: "view", view: view(5) });
    expect(out).toHaveLength(3);
    // propose: numbering continues above the server's lastSeq; resolves once its batch is out
    const pr = src.propose({ type: "core/roll", seat: "s1" } as Action);
    const sent = sock.sent[sock.sent.length - 1] as { t: string; seq: number; turn: number };
    expect(sent).toMatchObject({ t: "action", seq: 42, turn: 1 });
    let settled = false;
    void pr.then(() => (settled = true));
    sock.push({ t: "ack", seq: 42, logIndex: 6 }); // coalesced order: the ack before the view
    await Promise.resolve();
    expect(settled).toBe(false);
    sock.push({ t: "events", from: 14, seq: 14, events: [{ type: "e" }], cause: { seat: "s1", type: "core/roll", by: "player", logIndex: 6 } });
    sock.push({ t: "view", view: view(7) });
    expect(await pr).toEqual({ ok: true });
    // a refusal comes back in plain words
    const bad = src.propose({ type: "core/endTurn", seat: "s1" } as Action);
    sock.push({ t: "reject", seq: 43, code: "WRONG_PHASE", message: "[WRONG_PHASE] roll first", version: 7 });
    expect(await bad).toEqual({ ok: false, code: "WRONG_PHASE", message: "roll first" });
    // clocks
    const seen: number[] = [];
    src.onClocks((c) => seen.push(c.items.length));
    sock.push({ t: "clocks", clocks: { now: Date.now(), items: [{ id: "auction:D1", kind: "auction", pending: "D1", auction: "AU1", seats: ["s1"], deadline: Date.now() + 10_000, durationMs: 10_000 }] } });
    expect(seen).toEqual([1]);
    expect(src.remainingMs(src.clocks.items[0]!)).toBeGreaterThan(9000);
    // offline: propose fails fast instead of hanging
    (src as unknown as { autoReconnect: boolean }).autoReconnect = false;
    sock.close();
    expect(await src.propose({ type: "core/roll", seat: "s1" } as Action)).toMatchObject({ ok: false, code: "OFFLINE" });
    src.close();
  });

  it("keeps reconnecting when a socket reports an error and never a close (WebKit, a refused port)", async () => {
    const socks: FakeSocket[] = [];
    const p = RoomSource.join({ url: "ws://x/ws", room: "QPLM", name: "Basil", storage: null, socket: () => { const s = new FakeSocket(); socks.push(s); return s; } });
    socks[0]!.open();
    await new Promise((r) => setTimeout(r, 0));
    socks[0]!.push({ t: "joined", room: "QPLM", lobby: { room: "QPLM", started: false, over: false, seats: [], settings: {} } });
    const src = await p;
    const conn: string[] = [];
    src.onConnection((c) => conn.push(c));
    socks[0]!.close(); // the line drops
    await until(() => socks.length === 2, 3000, "a second socket");
    // the second attempt fails with an error and no close event
    socks[1]!.readyState = 3;
    socks[1]!.onerror?.({});
    await until(() => socks.length === 3, 3000, "a third socket after the silent failure");
    socks[2]!.open();
    await until(() => src.connection === "online", 1000, "online again");
    expect(conn).toContain("reconnecting");
    src.close();
  });

  it("page helpers: the ws URL of the page's server and the join code in the address", () => {
    expect(roomWsUrl({ protocol: "http:", host: "192.168.1.23:4192" })).toBe("ws://192.168.1.23:4192/ws");
    expect(joinCodeFrom({ search: "?join=qplm" })).toBe("QPLM");
    expect(joinCodeFrom({ search: "", hash: "#join=ABCD" })).toBe("ABCD");
    expect(joinCodeFrom({ search: "?join=nope1" })).toBeNull();
  });
});
