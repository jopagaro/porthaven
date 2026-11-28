/**
 * The multiplayer harness (dev only; see harness.html). Boots the lobby from the address,
 * then the real game screens on the RoomSource, as play.ts will after integration.
 * `window.__mp` exposes the lobby source and the game for scripted checks.
 */
import type { Action } from "@lien/engine";
import type { Game } from "../../game/game";
import type { RoomSource } from "../../source/room";
import type { SeatView } from "../../source/types";
import type { HostApi } from "./lobby";
import { httpBaseFromWs } from "./model";
import { roomRequest, runLobby, startRoomGame } from "./entry";
import type { HostStatus } from "../../source/machost";

// The M1 screens and this one (play.ts globs every folder; the harness names them, so a
// parallel team's half-built folder cannot break or reload it).
import "../board/index";
import "../moments/index";
import "../book/index";
import "../quarter/index";
import "./index";

const q = new URLSearchParams(location.search);
const server = q.get("server") ?? undefined;
const name = q.get("name") ?? undefined;

interface Mp {
  phase: string;
  auto?: (style: string) => void;
  source: RoomSource | null;
  game: Game | null;
  code: string | null;
  error?: string;
}
const mp: Mp = { phase: "lobby", source: null, game: null, code: null };
(window as unknown as { __mp: Mp }).__mp = mp;

/** A stand-in for the Mac app's host commands over an already-running room server (?fakehost=1). */
function fakeHost(ws: string): HostApi {
  const base = httpBaseFromWs(ws);
  const status = async (): Promise<HostStatus> => {
    const j = (await (await fetch(`${base}/status.json`, { cache: "no-store" })).json()) as { urls?: { http?: string[]; ws?: string[]; game?: string[] } };
    const http = j.urls?.http ?? [];
    const lan = http.filter((u) => !/localhost|127\./.test(u));
    return {
      running: true, starting: false, port: Number(new URL(base).port), pid: null, lan: true, code: null, hostToken: null,
      lanUrls: lan, wsUrls: (j.urls?.ws ?? []).filter((u) => !/localhost|127\./.test(u)), localUrl: `${base}/`, localWsUrl: ws,
      addresses: [], saveDir: null, clientDir: null, servingClient: (j.urls?.game ?? []).length > 0, ready: j, exitCode: null, error: null, log: [],
    };
  };
  return { canHost: () => true, hostStart: status, hostStatus: status, hostStop: status, onHostExited: async () => () => {} };
}

let autoStyle = "";
function autoplay(source: RoomSource, style: string): void {
  const first = autoStyle === "";
  autoStyle = style;
  if (!first) return;
  let busy = false;
  const pick = (v: SeatView): Action | null => {
    const seat = v.seat;
    if (!seat || !v.waitingOn.includes(seat)) return null;
    if (autoStyle === "off") return null;
    if (autoStyle === "noauction" && v.answers.some((a) => a.type === "property/pass" || a.type === "property/bid")) return null;
    if (v.answers.length) return v.answers.find((a) => /decline|pass/.test(a.type)) ?? v.answers[0]!;
    const line = (t: string) => v.docket.find((d) => d.action.type === t && d.available !== false);
    return (line("core/roll") ?? line("core/endTurn"))?.action ?? null;
  };
  const tick = async () => {
    const v = source.view;
    if (busy || !v || v.state.status !== "playing") return;
    const a = pick(v);
    if (!a) return;
    busy = true;
    try {
      await source.propose(a);
    } finally {
      busy = false;
      setTimeout(() => void tick(), 400);
    }
  };
  source.subscribe(() => setTimeout(() => void tick(), 400));
  void tick();
}

async function boot(): Promise<void> {
  const stage = document.getElementById("stage")!;
  const req = roomRequest(location) ?? { mode: "join" as const, code: null };
  const mode = (q.get("mode") as "host" | "join" | "resume" | null) ?? req.mode;
  const clocks = q.get("clocks"); // e.g. "30000,45000,20000" = auction, sealed, turn (ms)
  const victories = (q.get("victories") ?? "mayor,monopolist").split(",").filter((v): v is "mayor" | "monopolist" => v === "mayor" || v === "monopolist");
  // ?rivals=3&difficulty=hard: a host-chosen table (the default, 3 Brokers); ?seats=4: an older fixed-chairs room.
  const table = q.has("seats") ? { seatCount: Number(q.get("seats")) } : { aiRivals: Number(q.get("rivals") ?? 3), aiDifficulty: (q.get("difficulty") ?? "normal") as "normal" };
  const settings = mode === "host" ? { ...table, instantVictories: victories, ...(clocks ? { clocks: { auction: +clocks.split(",")[0]!, sealed: +clocks.split(",")[1]!, turn: +clocks.split(",")[2]! } } : {}) } : undefined;
  const source = await runLobby(stage, {
    mode,
    code: req.code,
    ...(name ? { name } : {}),
    ...(server ? { server } : {}),
    ...(settings ? { settings } : {}),
    ...(q.has("fakehost") && server ? { hostApi: fakeHost(server) } : {}),
  });
  if (!source) {
    mp.phase = "left";
    return;
  }
  mp.source = source;
  mp.code = source.room;
  mp.game = startRoomGame({ stage, source, titleUrl: location.href });
  mp.phase = "game";
  mp.auto = (style) => autoplay(source, style);
  if (q.has("auto")) autoplay(source, q.get("auto") ?? "");
}

// The lobby's source is reachable while it is open (for scripted checks).
const poll = setInterval(() => {
  const el = document.querySelector(".mp-fileno");
  const m = el?.textContent?.match(/ROOM ([A-Z]{4})/);
  if (m) mp.code = m[1]!;
  if (mp.phase !== "lobby") clearInterval(poll);
}, 200);

boot().catch((e) => {
  console.error(e);
  mp.phase = "error";
  mp.error = String(e instanceof Error ? e.message : e);
});
