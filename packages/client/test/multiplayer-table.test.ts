/**
 * The host-chosen table in the multiplayer screens: the seating board's AI rivals line
 * (model.ts), the Charter Office's terms as a host-chosen table (entry.ts), and
 * RoomSource.setTable against a real room server (live lobby updates, a person moved up
 * a chair, a full table and Begin below two chairs refused with the server's words).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLienServer, type LienServer } from "@lien/server";
import type { LobbyInfo, TableInfo } from "@lien/server/browser";
import { RoomError, RoomSource } from "../src/source/room";
import { beginEffect, chairRows, openChair, tableControl, takenLine, termsLines } from "../src/screens/multiplayer/model";
import { roomSettingsFromCharter } from "../src/screens/multiplayer/entry";
import { SOLO } from "./helpers";

const seat = (s: string, o: Partial<LobbyInfo["seats"][number]> = {}): LobbyInfo["seats"][number] => ({
  seat: s as never,
  name: `Magnate ${Number(s.slice(1)) + 1}`,
  kind: "ai",
  claimed: false,
  connected: false,
  controller: "ai",
  ...o,
});
const person = (s: string, name: string) => seat(s, { name, kind: "human", claimed: true, connected: true, controller: "player" });
const table = (o: Partial<TableInfo>): TableInfo => ({
  mode: "rivals",
  humans: 2,
  aiRivals: 3,
  aiDifficulty: "master",
  chairs: 5,
  open: 3,
  min: 2,
  max: 8,
  canBegin: true,
  beginRefusal: null,
  ...o,
});
const LOBBY: LobbyInfo = {
  room: "QPLM",
  started: false,
  over: false,
  settings: { aiRivals: 3, aiDifficulty: "master", seatCount: 5 },
  seats: [person("s0", "Ada"), person("s1", "Bo"), seat("s2", { name: "Baron Ashgrove" }), seat("s3", { name: "Mrs. Vell" }), seat("s4", { name: "Dmitri Sol" })],
  table: table({}),
};

const until = (cond: () => boolean, ms: number, what: string) =>
  new Promise<void>((resolve, reject) => {
    const t0 = Date.now();
    const tick = () => (cond() ? resolve() : Date.now() - t0 > ms ? reject(new Error(`timed out waiting for ${what}`)) : setTimeout(tick, 5));
    tick();
  });

describe("the seating board's AI rivals", () => {
  it("names the rivals' chairs with their difficulty; they are not for taking before Begin", () => {
    const rows = chairRows(LOBBY, { mySeat: null, hostSeat: "s0" as never });
    expect(rows.slice(2).map((r) => [r.chair, r.state, r.name, r.status, r.claimable])).toEqual([
      ["III", "rival", "Baron Ashgrove", "AI rival · Tycoon", false],
      ["IV", "rival", "Mrs. Vell", "AI rival · Tycoon", false],
      ["V", "rival", "Dmitri Sol", "AI rival · Tycoon", false],
    ]);
    // A window without a chair is offered the next free one.
    expect(openChair(LOBBY, null)).toEqual({ seat: "s5", status: "3 more people can sit" });
    expect(openChair(LOBBY, "s1" as never)).toBeNull();
    expect(openChair({ ...LOBBY, table: table({ open: 0 }) }, null)).toBeNull();
    // Once the game is under way they are AI rivals' chairs, open to claim as before.
    expect(chairRows({ ...LOBBY, started: true }, { mySeat: null })[2]).toMatchObject({ state: "ai", claimable: true });
  });

  it("the host's stepper runs from 0 to as many as fit; joiners read the same facts", () => {
    expect(tableControl(LOBBY, true)).toMatchObject({ editable: true, aiRivals: 3, difficulty: "master", canLess: true, canMore: true, line: "3 AI rivals · Tycoon" });
    expect(tableControl(LOBBY, false)).toMatchObject({ editable: false, canLess: false, canMore: false, line: "3 AI rivals · Tycoon" });
    expect(tableControl({ ...LOBBY, table: table({ humans: 2, aiRivals: 6, chairs: 8 }) }, true).canMore).toBe(false);
    expect(tableControl({ ...LOBBY, table: table({ aiRivals: 0 }) }, true)).toMatchObject({ canLess: false, line: "No AI rivals" });
    expect(tableControl({ ...LOBBY, started: true }, true).editable).toBe(false);
  });

  it("states the table and what Begin deals, or the server's reason it cannot", () => {
    expect(takenLine(LOBBY)).toBe("2 in person · 3 AI rivals");
    expect(beginEffect(LOBBY)).toBe("Begin deals 5 chairs: 2 in person and 3 AI rivals at Tycoon.");
    expect(beginEffect({ ...LOBBY, table: table({ humans: 4, aiRivals: 0, chairs: 4 }) })).toBe("Begin deals 4 chairs: 4 in person and no AI rivals.");
    const why = "A game needs 2 chairs at least; the table has 1 in person and 0 AI rivals.";
    expect(beginEffect({ ...LOBBY, table: table({ humans: 1, aiRivals: 0, chairs: 1, canBegin: false, beginRefusal: why }) })).toBe(why);
    const t = Object.fromEntries(termsLines(LOBBY.settings, LOBBY.table));
    expect(t["Chairs"]).toBe("5 (2 in person)");
    expect(t["AI rivals"]).toBe("3 · Tycoon");
  });

  it("the Charter Office's AI chairs become the starting rivals, at the difficulty most were set to", () => {
    const s = roomSettingsFromCharter({
      ...SOLO,
      mode: "friends",
      seats: 5,
      chairs: [
        { chair: 2, kind: "friend" },
        { chair: 3, kind: "ai", rival: "Mrs. Vell", difficulty: "Magnate" },
        { chair: 4, kind: "ai", rival: "Dmitri Sol", difficulty: "Magnate" },
        { chair: 5, kind: "ai", rival: "Baron Ashgrove", difficulty: "Clerk" },
      ],
    });
    expect(s).toMatchObject({ aiRivals: 3, aiDifficulty: "hard" });
    expect(s!.seatCount).toBeUndefined();
  });
});

describe("RoomSource.setTable against a room server", () => {
  let server: LienServer;
  let url: string;
  beforeAll(async () => {
    server = await createLienServer({ port: 0, host: "127.0.0.1", ai: null, aiDelayMs: 0, heartbeatMs: 60_000, log: () => {} });
    url = `ws://127.0.0.1:${(await server.listen()).port}/ws`;
  });
  afterAll(async () => {
    await server.close();
  });

  it("the host changes the rivals live; a joiner sees it, moves up a chair, and cannot set it", async () => {
    const host = await RoomSource.create({ url, name: "Ada", storage: null, settings: { aiRivals: 2, seed: 3 } });
    await host.claim("s0", "Ada");
    const bo = await RoomSource.join({ url, room: host.room!, name: "Bo", storage: null });
    const cy = await RoomSource.join({ url, room: host.room!, name: "Cy", storage: null });
    expect((await bo.claim(openChair(bo.lobby!, null)!.seat, "Bo")).seat).toBe("s1");
    expect((await cy.claim(openChair(cy.lobby!, null)!.seat, "Cy")).seat).toBe("s2");

    const lobbies: LobbyInfo[] = [];
    bo.onLobby((l) => lobbies.push(l));
    const l = await host.setTable({ aiRivals: 4, aiDifficulty: "easy" });
    expect(l.table).toMatchObject({ humans: 3, aiRivals: 4, aiDifficulty: "easy", chairs: 7 });
    await until(() => lobbies.some((x) => x.table?.aiRivals === 4 && x.table.aiDifficulty === "easy"), 5000, "Bo's lobby update");
    expect(chairRows(bo.lobby!, { mySeat: bo.seat }).map((r) => r.state)).toEqual(["player", "you", "player", "rival", "rival", "rival", "rival"]);

    await expect(bo.setTable({ aiRivals: 0 })).rejects.toThrow(/host/);
    await expect(host.setTable({ aiRivals: 6 })).rejects.toMatchObject({ code: "TABLE_FULL" });

    // Bo stands up: Cy moves up to Bo's chair, and the source follows.
    bo.leave();
    await until(() => cy.seat === "s1", 5000, "Cy moved up");
    // the lobby frame follows the seat frame (a separate frame; compressed, it can land a moment later)
    await until(() => cy.lobby?.seats[1]?.name === "Cy", 5000, "the lobby showing Cy in chair 2");
    expect(cy.lobby!.seats[1]!.name).toBe("Cy");
    await host.start();
    await until(() => cy.view?.seat === "s1", 5000, "Cy's first view");
    expect((cy.view!.state as unknown as { seats: unknown[] }).seats.length).toBe(6);
    for (const s of [host, bo, cy]) s.close();
  });

  it("Begin below two chairs is refused with the server's reason", async () => {
    const host = await RoomSource.create({ url, name: "Ada", storage: null, settings: { aiRivals: 0 } });
    await host.claim("s0", "Ada");
    expect(host.lobby!.table).toMatchObject({ canBegin: false });
    const err = await host.start().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RoomError);
    expect((err as RoomError).code).toBe("TOO_FEW_CHAIRS");
    await host.setTable({ aiRivals: 1 });
    await host.start();
    expect((host.view!.state as unknown as { seats: Array<{ kind: string }> }).seats.map((s) => s.kind)).toEqual(["human", "ai"]);
    host.close();
  });
});
