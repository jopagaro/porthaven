/**
 * The title page hand-off (build/docs.ts) and the room boot's address reading: index.html is docs/title.html byte for
 * byte except the HANDOFF line and the ?join redirect; play.html's addresses pick the lobby mode; the pause board's
 * plaques in a room.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HANDOFF_FROM, HANDOFF_TO, JOIN_REDIRECT, patchTitle } from "../build/docs";
import { hostCharter, roomRequest, TABLE_KEY } from "../src/screens/multiplayer/entry";
import { plaquesFor } from "../src/screens/quarter/pause";

const docs = join(__dirname, "..", "..", "..", "docs");
const src = readFileSync(join(docs, "title.html"), "utf8");

function memStore(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

describe("the title hand-off", () => {
  const out = patchTitle(src);

  it("changes only the hand-off line and adds the join redirect", () => {
    expect(out).not.toContain(HANDOFF_FROM);
    expect(out.split(HANDOFF_TO).length - 1).toBe(1);
    expect(out.replace(HANDOFF_TO, HANDOFF_FROM).replace(`<head>\n${JOIN_REDIRECT}`, "<head>")).toBe(src);
  });

  it("leaves the mock-up with no fake room code or 'not wired' text", () => {
    expect(src).not.toMatch(/Networking is not wired yet/);
    expect(src).not.toMatch(/porthaven\.local/);
    expect(src).not.toMatch(/six-letter/);
    expect(src).toMatch(/id="roomCode" maxlength="4"/);
  });

  it("routes every hand-off to play.html", () => {
    const go = (to: unknown, tauri = false): { href: string; canHost: boolean } => {
      const loc = { href: "" };
      const win: Record<string, unknown> = tauri ? { __TAURI__: { core: { invoke: () => 0 } } } : {};
      const H = new Function("location", "window", `${HANDOFF_TO}; return HANDOFF;`)(loc, win) as { canHost(): boolean; go(t: unknown): void };
      H.go(to);
      return { href: loc.href, canHost: H.canHost() };
    };
    expect(go("new").href).toBe("play.html#new");
    expect(go("continue").href).toBe("play.html#continue");
    expect(go("host").href).toBe("play.html#host");
    expect(go("rejoin").href).toBe("play.html#room");
    expect(go({ join: "QPLM" }).href).toBe("play.html?join=QPLM");
    expect(go("new").canHost).toBe(false);
    expect(go("new", true).canHost).toBe(true);
  });

  it("sends a /join/CODE arrival straight on to play.html", () => {
    const run = (search: string) => {
      let to: string | null = null;
      const body = JOIN_REDIRECT.replace(/^<script>|<\/script>$/g, "");
      new Function("location", body)({ search, replace: (u: string) => (to = u) });
      return to;
    };
    expect(run("?join=QPLM")).toBe("play.html?join=QPLM");
    expect(run("")).toBeNull();
    expect(run("?joiner=1")).toBeNull();
  });
});

describe("play.html's room addresses", () => {
  it("reads host, join, resume and solo", () => {
    const none = memStore();
    expect(roomRequest({ search: "", hash: "#host" }, none)).toEqual({ mode: "host", code: null });
    expect(roomRequest({ search: "?join=qplm", hash: "" }, none)).toEqual({ mode: "join", code: "QPLM" });
    const held = memStore({ "ll.room": JSON.stringify({ url: "ws://x/ws", room: "QPLM", name: "Ada", seat: "s1", token: "t", hostToken: null }) });
    expect(roomRequest({ search: "?join=QPLM", hash: "" }, held)).toEqual({ mode: "resume", code: "QPLM" });
    expect(roomRequest({ search: "", hash: "#room" }, held)).toEqual({ mode: "resume", code: "QPLM" });
    expect(roomRequest({ search: "", hash: "#new" }, none)).toBeNull();
    expect(roomRequest({ search: "", hash: "" }, none)).toBeNull();
  });

  it("takes a hosted table's terms from ll.table, not the solo ll.save", () => {
    const table = { mode: "friends", seats: 4, chairs: [{ chair: 2, kind: "friend" }], name: "Ada" };
    const solo = { mode: "solo", seats: 4, chairs: [{ chair: 2, kind: "ai", rival: "Mrs. Vell", difficulty: "Broker" }], name: "Solo" };
    expect(hostCharter(memStore({ [TABLE_KEY]: JSON.stringify(table), "ll.save": JSON.stringify(solo) }))?.name).toBe("Ada");
    expect(hostCharter(memStore({ "ll.save": JSON.stringify(solo) }))?.name).toBe("Solo");
  });
});

describe("the pause board in a room", () => {
  it("offers Save to the host only", () => {
    expect(plaquesFor(false, false).map((p) => p.id)).toEqual(["resume", "save", "settings", "almanac", "menu"]);
    expect(plaquesFor(true, true).map((p) => p.id)).toEqual(["resume", "save", "settings", "almanac", "menu"]);
    expect(plaquesFor(true, false).map((p) => p.id)).toEqual(["resume", "settings", "almanac", "menu"]);
    expect(plaquesFor(true, false).find((p) => p.id === "menu")!.d).toMatch(/Rejoin/);
    expect(plaquesFor(true, true).find((p) => p.id === "save")!.d).not.toMatch(/Continue/);
  });
});
