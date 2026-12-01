/**
 * The multiplayer screens' pure half (src/screens/multiplayer/model.ts, entry.ts): chairs from
 * the lobby, the terms, the clocks' words, codes and links, the address → lobby mode, and the
 * Game's first view on a RoomSource the lobby already consumed (against a real room server).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLienServer, type LienServer } from "@lien/server";
import type { LobbyInfo, RoomClocks } from "@lien/server/browser";
import { RoomSource, type StorageLike } from "../src/source/room";
import type { Batch } from "../src/source/types";
import {
  bareLink,
  beginEffect,
  chairRows,
  clockRows,
  codeChars,
  connectionBanner,
  fmtClock,
  httpBaseFromWs,
  isLoopback,
  joinLink,
  normaliseCode,
  takenLine,
  termsLines,
} from "../src/screens/multiplayer/model";
import { roomRequest, withFirstView } from "../src/screens/multiplayer/entry";

function memoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

const seat = (s: string, o: Partial<LobbyInfo["seats"][number]> = {}): LobbyInfo["seats"][number] => ({
  seat: s as never,
  name: `Magnate ${Number(s.slice(1)) + 1}`,
  kind: "ai",
  claimed: false,
  connected: false,
  controller: "ai",
  ...o,
});

const LOBBY: LobbyInfo = {
  room: "QPLM",
  started: false,
  over: false,
  settings: { seatCount: 4, instantVictories: ["mayor"], rules: { harbourmaster: true, bribery: false }, clocks: { auction: 10000, sealed: 45000, turn: 0 } },
  seats: [
    seat("s0", { name: "Ada", kind: "human", claimed: true, connected: true, controller: "player" }),
    seat("s1", { name: "Basil", kind: "human", claimed: true, connected: false, controller: "player" }),
    seat("s2", { name: "Cora", kind: "human", claimed: true, connected: true, controller: "ai", idle: true }),
    seat("s3"),
  ],
};

describe("chairs", () => {
  it("names each chair's state as a fact, from the host's window", () => {
    const rows = chairRows(LOBBY, { mySeat: "s0" as never, hostSeat: "s0" as never });
    expect(rows.map((r) => [r.chair, r.state, r.lamp, r.claimable])).toEqual([
      ["I", "you", "green", false],
      ["II", "away", "amber", false],
      ["III", "held", "amber", false],
      ["IV", "open", "off", false],
    ]);
    expect(rows[0]!.status).toBe("You · host");
    expect(rows[2]!.status).toMatch(/idle, the AI is playing/);
    expect(rows[3]!.name).toBe("Open chair");
    expect(takenLine(LOBBY)).toBe("3 of 4 chairs taken");
    expect(beginEffect(LOBBY)).toBe("Begin deals the open chair to an AI rival.");
  });

  it("offers open chairs only to a window without one; in a game under way they are AI rivals", () => {
    const watching = chairRows({ ...LOBBY, started: true }, { mySeat: null, bankrupt: new Set(["s3"]), names: new Map([["s3", "Mrs. Vell"]]) });
    expect(watching[3]).toMatchObject({ state: "bankrupt", claimable: false, name: "Mrs. Vell" });
    // before this window has a view (the lobby of a game under way), the server's own flag marks the chair
    const fromLobby = chairRows({ ...LOBBY, started: true, seats: LOBBY.seats.map((x, i) => (i === 2 ? { ...x, bankrupt: true } : x)) }, { mySeat: null });
    expect(fromLobby[2]).toMatchObject({ state: "bankrupt", claimable: false });
    const ai = chairRows({ ...LOBBY, started: true }, { mySeat: null });
    expect(ai[3]).toMatchObject({ state: "ai", status: "AI rival", claimable: true });
    expect(ai.filter((r) => r.claimable)).toHaveLength(1);
    const seated = chairRows({ ...LOBBY, started: true }, { mySeat: "s2" as never });
    expect(seated[2]).toMatchObject({ state: "held" });
    expect(seated.some((r) => r.claimable)).toBe(false);
  });

  it("states what Begin does", () => {
    const two = { ...LOBBY, seats: [LOBBY.seats[0]!, seat("s1"), seat("s2")] };
    expect(beginEffect(two)).toBe("Begin deals the 2 open chairs to AI rivals.");
    expect(beginEffect({ ...LOBBY, seats: [LOBBY.seats[0]!] })).toBe("Every chair is taken.");
  });
});

describe("terms, codes and links", () => {
  it("lists the room's terms as facts (no game length)", () => {
    const t = Object.fromEntries(termsLines(LOBBY.settings));
    expect(t["Chairs"]).toBe("4");
    expect(t["Purse"]).toBe("ƒ2,000 each, nothing else");
    // rules edition 3 (the current one): two wins, stated as a fact, whatever instant victories the room lists
    expect(t["Win"]).toBe("Become Mayor of Porthaven, or be the last solvent magnate.");
    expect(t["Victory"]).toBeUndefined();
    expect(JSON.stringify(t)).not.toMatch(/Monopolist/);
    expect(t["House rules"]).toBe("Harbourmaster on · Bribery off");
    expect(t["Clocks"]).toBe("Auction 10 s · Sealed bids 45 s · Turn off");
    expect(JSON.stringify(t)).not.toMatch(/years?|quarters? left|time limit|locked/i);
    // an older edition's game (a loaded save) shows the instant victories it was dealt
    const old = Object.fromEntries(termsLines({ ...LOBBY.settings, instantVictories: ["mayor", "monopolist"] }, undefined, 2));
    expect(old["Victory"]).toBe("Last standing, or Mayor or Monopolist");
    expect(old["Win"]).toBeUndefined();
  });

  it("normalises codes and builds links", () => {
    expect(normaliseCode(" qp-lm ")).toBe("QPLM");
    expect(normaliseCode("QPL")).toBeNull();
    expect(codeChars("q1p2lmx")).toBe("QPLM");
    expect(httpBaseFromWs("ws://192.168.1.20:4560/ws")).toBe("http://192.168.1.20:4560");
    expect(httpBaseFromWs("wss://h.test/ws")).toBe("https://h.test");
    expect(joinLink("http://192.168.1.20:4560/", "QPLM")).toBe("http://192.168.1.20:4560/join/QPLM");
    expect(bareLink("http://192.168.1.20:4560/join/QPLM")).toBe("192.168.1.20:4560/join/QPLM");
    expect(isLoopback("http://localhost:4560/")).toBe(true);
    expect(isLoopback("http://127.0.0.1:4560/")).toBe(true);
    expect(isLoopback("http://192.168.1.20:4560/")).toBe(false);
  });
});

describe("clocks and the connection", () => {
  it("words each clock by what the server does at 0:00", () => {
    const clocks: RoomClocks = {
      now: 1000,
      items: [
        { id: "auction:p1", kind: "auction", pending: "p1", auction: "a1", seats: ["s0" as never, "s1" as never], deadline: 9000, durationMs: 10000 },
        { id: "sealed:p2", kind: "sealed", pending: "p2", auction: null, seats: ["s1" as never], deadline: 40000, durationMs: 45000 },
        { id: "turn:s2", kind: "turn", pending: null, auction: null, seats: ["s2" as never], deadline: 20000, durationMs: 30000 },
      ],
    };
    const rows = clockRows(clocks, {
      mySeat: "s0" as never,
      nameOf: (s) => ({ s1: "Basil", s2: "Cora" })[s] ?? s,
      pending: [
        { id: "p1", kind: "englishAuction", data: { auction: "a1", subject: { kind: "lot", square: 1 } } },
        { id: "p2", kind: "tender", data: {} },
      ],
    });
    expect(rows[0]!.title).toMatch(/^English auction · /);
    expect(rows[0]!.effect).toBe("At 0:00 a pass is entered for you and Basil.");
    expect(rows[0]!.mine).toBe(true);
    expect(rows[1]).toMatchObject({ title: "Public Works tender", effect: "At 0:00 an empty bid is sealed for Basil.", mine: false });
    expect(rows[2]).toMatchObject({ title: "Turn clock · Cora", effect: "At 0:00 the AI plays for Cora until they act again." });
    // "you" leads, whatever chair the viewer sits in
    const mid = clockRows({ now: 0, items: [{ ...clocks.items[0]!, seats: ["s1" as never, "s2" as never, "s3" as never] }] }, { mySeat: "s2" as never, nameOf: (s) => ({ s1: "Basil", s3: "Dmitri" })[s] ?? s, pending: [] });
    expect(mid[0]!.effect).toBe("At 0:00 a pass is entered for you, Basil and Dmitri.");
    expect(fmtClock(7400)).toBe("0:08");
    expect(fmtClock(0)).toBe("0:00");
    expect(fmtClock(65_000)).toBe("1:05");
  });

  it("shows a banner only off line", () => {
    expect(connectionBanner("online", false)).toBeNull();
    expect(connectionBanner("reconnecting", false)!.title).toBe("Reconnecting to the table…");
    expect(connectionBanner("offline", true)!.title).toBe("The table is closed");
  });
});

describe("the address", () => {
  it("maps play.html's address to a lobby mode (null: solo)", () => {
    const store = memoryStorage();
    expect(roomRequest({ search: "", hash: "" }, store)).toBeNull();
    expect(roomRequest({ search: "", hash: "#new" }, store)).toBeNull();
    expect(roomRequest({ search: "", hash: "#host" }, store)).toEqual({ mode: "host", code: null });
    expect(roomRequest({ search: "?join=qplm", hash: "" }, store)).toEqual({ mode: "join", code: "QPLM" });
    store.setItem("ll.room", JSON.stringify({ url: "ws://x/ws", room: "QPLM", name: "Ada", seat: "s1", token: "t", hostToken: null }));
    expect(roomRequest({ search: "?join=QPLM", hash: "" }, store)).toEqual({ mode: "resume", code: "QPLM" });
    expect(roomRequest({ search: "?join=ABCD", hash: "" }, store)).toEqual({ mode: "join", code: "ABCD" });
    expect(roomRequest({ search: "", hash: "#room" }, store)).toEqual({ mode: "resume", code: "QPLM" });
  });
});

describe("the Game's first view on a room source", () => {
  let server: LienServer;
  let url: string;
  beforeAll(async () => {
    server = await createLienServer({ port: 0, host: "127.0.0.1", ai: null, aiDelayMs: 0, heartbeatMs: 60_000, log: () => {} });
    url = `ws://127.0.0.1:${(await server.listen()).port}/ws`;
  });
  afterAll(async () => {
    await server.close();
  });

  it("replays the view the lobby already took as a reset batch, then passes batches through", async () => {
    const host = await RoomSource.create({ url, name: "Ada", storage: null, settings: { seatCount: 2, seed: 7 } });
    await host.claim("s0", "Ada");
    await host.start();
    expect(host.view?.seat).toBe("s0");
    const wrapped = withFirstView(host);
    expect(wrapped).toBeInstanceOf(RoomSource);
    expect(wrapped.room).toBe(host.room);
    const got: Batch[] = [];
    wrapped.subscribe((b) => got.push(b));
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ reset: true, events: [] });
    expect(got[0]!.view).toBe(host.view);
    const roll = host.view!.docket.find((d) => d.action.type === "core/roll" && d.available !== false);
    expect(roll).toBeTruthy();
    const r = await wrapped.propose(roll!.action);
    expect(r.ok).toBe(true);
    expect(got.length).toBeGreaterThan(1);
    expect(got[got.length - 1]!.reset).toBeUndefined();
    host.close();
  });
});
