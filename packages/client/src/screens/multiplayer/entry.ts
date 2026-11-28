/**
 * play.html's way into a LAN game (for the integration step; play.ts calls this before
 * it deals a solo game):
 *
 *   const req = roomRequest(location);                 // null: a solo game as before
 *   if (req) {
 *     const source = await runLobby(stage, req);       // the Telephone Exchange; null if the player left
 *     if (!source) return void (location.href = "index.html");
 *     const game = startRoomGame({ stage, source });   // Game + screens on the room
 *   }
 *
 * The addresses it answers:
 *   play.html#host          the Mac app hosts: host_start, a room with the Charter Office's terms (ll.save)
 *   play.html?join=QPLM     join table QPLM (a /join/QPLM link lands here via the title page); after a
 *                           reload, back to the remembered chair (ll.room) if this window held one
 *   play.html#room          back to the remembered room (ll.room), e.g. from a title "Rejoin" plaque
 * Once a room is open the address becomes play.html?join=<CODE>, so a reload rejoins.
 */
import type { AiDifficulty, RoomSettings } from "@lien/server/browser";
import { configFromCharter, type CharterHandoff } from "../../game/charter";
import { Game } from "../../game/game";
import { readCharter } from "../../game/saves";
import { forgetRoom, joinCodeFrom, savedRoom, type RoomSource, type StorageLike } from "../../source/room";
import type { Batch, GameSource } from "../../source/types";
import { MAC_HOST, mountLobby, type HostApi, type LobbyOptions } from "./lobby";

export interface RoomRequest {
  mode: LobbyOptions["mode"];
  code: string | null;
}

/** What the page's address asks for: a room (host, join or resume), or null for a solo game. */
export function roomRequest(loc: { search: string; hash: string }, storage: StorageLike | null | undefined = undefined): RoomRequest | null {
  const hash = loc.hash.replace(/^#/, "");
  if (hash === "host") return { mode: "host", code: null };
  const code = joinCodeFrom({ search: loc.search, hash: "" });
  const saved = savedRoom(storage === undefined ? undefined : storage);
  if (code) return { mode: saved && saved.room === code && saved.token ? "resume" : "join", code };
  if (hash === "room" || hash === "rejoin") return saved ? { mode: "resume", code: saved.room } : { mode: "join", code: null };
  if (hash === "join") return { mode: "join", code: null };
  return null;
}

/**
 * The room's terms from the Charter Office (ll.save): instant victories, house rules,
 * seed, and the table as a host-chosen one: the charter's AI chairs become the starting
 * number of AI rivals (its friends' chairs are left for the people who join), at the
 * difficulty most of them were set to. The host changes both in the lobby.
 */
export function roomSettingsFromCharter(charter: CharterHandoff | null): RoomSettings | undefined {
  if (!charter || !Array.isArray(charter.chairs)) return undefined;
  try {
    const spec = configFromCharter({ ...charter, mode: "friends" });
    const { seatCount: _fixed, ...rest } = spec.settings;
    const levels = Object.values(spec.ai).map((a) => a?.difficulty).filter((d): d is AiDifficulty => !!d);
    const count = new Map<AiDifficulty, number>();
    for (const d of levels) count.set(d, (count.get(d) ?? 0) + 1);
    const aiDifficulty = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "normal";
    return { ...rest, aiRivals: spec.config.seats.filter((x) => x.kind === "ai").length, aiDifficulty };
  } catch {
    return undefined;
  }
}

/**
 * The Charter Office's terms for a table hosted on this Mac: title.html's Begin leaves them under "ll.table" (so a
 * hosted game never overwrites the solo Continue plaque's "ll.save"); older title pages left them in "ll.save".
 */
export const TABLE_KEY = "ll.table";
export function hostCharter(storage: StorageLike | null = defaultStorage()): (CharterHandoff & { name?: string }) | null {
  try {
    const raw = storage?.getItem(TABLE_KEY);
    if (raw) {
      const c = JSON.parse(raw) as CharterHandoff & { name?: string };
      if (c && Array.isArray(c.chairs)) return c;
    }
  } catch {
    /* fall back to the title's record */
  }
  return readCharter<CharterHandoff & { name?: string }>(storage);
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export interface RunLobbyOptions extends RoomRequest {
  name?: string;
  server?: string;
  settings?: RoomSettings;
  hostApi?: HostApi;
  /** Rewrite the address to ?join=<CODE> once a room is open (default true). */
  rewriteUrl?: boolean;
}

/** Show the lobby until the game begins with this window seated (the source), or the player leaves (null). */
export function runLobby(stage: HTMLElement, o: RunLobbyOptions): Promise<RoomSource | null> {
  return new Promise((resolve) => {
    const charter = o.mode === "host" ? hostCharter() : null;
    const settings = o.mode === "host" ? o.settings ?? roomSettingsFromCharter(charter) : undefined;
    const name = o.name ?? (typeof charter?.name === "string" && charter.name.trim() ? charter.name.trim().slice(0, 24) : undefined);
    const lobby = mountLobby(stage, {
      mode: o.mode,
      code: o.code,
      ...(name ? { name } : {}),
      ...(o.server ? { server: o.server } : {}),
      ...(o.hostApi ? { hostApi: o.hostApi } : {}),
      ...(settings ? { settings } : {}),
      onRoom: (code) => {
        if (o.rewriteUrl === false) return;
        const q = new URLSearchParams(location.search);
        q.set("join", code);
        history.replaceState(null, "", `${location.pathname}?${q.toString()}`);
      },
      onBegin: (source) => {
        setTimeout(() => lobby.dispose(), 600);
        resolve(source);
      },
      onLeave: () => resolve(null),
    });
  });
}

/**
 * The source as the Game should see it: its newest view replayed as the first (reset)
 * batch. The lobby consumed the room's first batches before the Game existed, and a
 * RoomSource does not repeat a view it has already delivered.
 */
export function withFirstView(source: RoomSource): RoomSource {
  const subscribe = (fn: (b: Batch) => void) => {
    const off = source.subscribe(fn);
    const v = source.view;
    if (v) fn({ seq: 0, events: [], view: v, cause: { seat: null, by: "server", type: "join", logIndex: -1 }, reset: true });
    return off;
  };
  return new Proxy(source, {
    get(target, prop) {
      if (prop === "subscribe") return subscribe;
      const v = Reflect.get(target, prop, target) as unknown;
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
}

/**
 * What leaving a room game does (the pause board's Main Menu, the end of the game): the socket closes. In a game
 * under way the chair stays this window's (ll.room keeps its token: the AI plays it after two minutes away, and
 * Play with Friends › Rejoin, or a reload of the room's address, takes it back); the Mac host's table stays open
 * while the app runs, so a host who stepped out can rejoin too. Once the game is over the room is forgotten, and
 * the host's room server is stopped (it saves its rooms first).
 */
export async function leaveRoom(source: RoomSource, o: { hostApi?: Pick<HostApi, "canHost" | "hostStop">; storage?: StorageLike | null } = {}): Promise<void> {
  const over = source.view?.state.status === "over" || !!source.lobby?.over;
  const host = source.isHost;
  source.close();
  if (!over) return;
  forgetRoom(o.storage === undefined ? undefined : o.storage);
  const api = o.hostApi ?? MAC_HOST;
  if (host && api.canHost()) await api.hostStop().catch(() => undefined);
}

/** Start the Game on a room: every registered screen, no Continue slot (a room's saves are the host's and the server's). */
export function startRoomGame(o: { stage: HTMLElement; source: RoomSource; titleUrl?: string; hostApi?: HostApi }): Game {
  const source = withFirstView(o.source) as GameSource;
  const game = new Game({
    stage: o.stage,
    source,
    saveEachTurn: false,
    continueSlot: false,
    onQuit: () => leaveRoom(o.source, o.hostApi ? { hostApi: o.hostApi } : {}),
    ...(o.titleUrl ? { titleUrl: o.titleUrl } : {}),
  });
  game.start();
  return game;
}
