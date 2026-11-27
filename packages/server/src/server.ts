/**
 * The HTTP + WebSocket front door: rooms by 4-letter code, the wire protocol, the
 * status page, heartbeats, and (optionally) saves on disk.
 *
 *   GET /             a tiny status page (LAN address, rooms, seats)
 *   GET /status.json  the same as JSON (CORS-open, for a web client's "find a game")
 *   GET /healthz      "ok"
 *   WS  /ws           the game protocol (see protocol.ts); any path is accepted
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { randomInt } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";
import { engine as defaultEngine, type Engine, type SeatId } from "@lien/engine";
import { loadAiPackage, type LoadedAi } from "./ai";
import { serverUrls, lanAddresses } from "./lan";
import { PROTOCOL_VERSION, type ClientMsg, type SaveFile, type ServerMsg } from "./protocol";
import { cleanName, normaliseSettings, Room, type Peer, type RoomOptions } from "./room";

export const SERVER_NAME = "Lien & Ledger room server";
/** Room-code alphabet: no I or O (they read as 1 and 0). */
export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";

export interface ServerOptions {
  port?: number;
  /** Interface to bind. Default 0.0.0.0 (every interface, so the LAN can reach it). */
  host?: string;
  engine?: Engine;
  /** "auto" (default) loads packages/ai if present; null forces the random-legal fallback. */
  ai?: LoadedAi | null | "auto";
  /** Write autosaves (end of each quarter, game over) and host saves here. */
  saveDir?: string | null;
  aiDelayMs?: number;
  takeoverMs?: number;
  idleMs?: number;
  playWhenEmpty?: boolean;
  /** Ping clients this often and drop the ones that stop answering, ms. Default 15 000. */
  heartbeatMs?: number;
  /** Rooms with nobody connected are closed after this long, ms. Default 6 hours. */
  emptyRoomTtlMs?: number;
  maxRooms?: number;
  log?: (msg: string) => void;
}

export interface LienServer {
  readonly http: Server;
  readonly wss: WebSocketServer;
  readonly rooms: Map<string, Room>;
  readonly ai: LoadedAi | null;
  listen(): Promise<{ port: number; host: string; urls: { http: string[]; ws: string[] } }>;
  close(): Promise<void>;
  /** Create a room programmatically (the CLI uses this for --load). */
  createRoom(settings?: Parameters<typeof normaliseSettings>[0]): Room;
  /** Create a room from a save file. */
  loadRoom(save: SaveFile): Room;
}

let peerIds = 0;

export async function createLienServer(opts: ServerOptions = {}): Promise<LienServer> {
  const log = opts.log ?? ((m: string) => console.log(m));
  const engine = opts.engine ?? defaultEngine;
  const ai = opts.ai === undefined || opts.ai === "auto" ? await loadAiPackage(log) : opts.ai;
  const host = opts.host ?? "0.0.0.0";
  const rooms = new Map<string, Room>();
  const heartbeatMs = opts.heartbeatMs ?? 15_000;
  const ttl = opts.emptyRoomTtlMs ?? 6 * 3600_000;
  const maxRooms = opts.maxRooms ?? 64;
  let boundPort = opts.port ?? 8787;

  const writeSave = (room: Room, save: SaveFile, label: string) => {
    if (!opts.saveDir) return null;
    mkdirSync(opts.saveDir, { recursive: true });
    const path = join(opts.saveDir, `${room.code}-q${save.quarter}-t${save.turn}${label}.json`);
    writeFileSync(path, JSON.stringify(save));
    return path;
  };

  const roomOptions: RoomOptions = {
    engine,
    ai,
    ...(opts.aiDelayMs !== undefined ? { aiDelayMs: opts.aiDelayMs } : {}),
    ...(opts.takeoverMs !== undefined ? { takeoverMs: opts.takeoverMs } : {}),
    ...(opts.idleMs !== undefined ? { idleMs: opts.idleMs } : {}),
    ...(opts.playWhenEmpty !== undefined ? { playWhenEmpty: opts.playWhenEmpty } : {}),
    onAutosave: (room, save) => {
      const p = writeSave(room, save, "-auto");
      if (p) log(`[${room.code}] autosaved ${p}`);
    },
    log,
  };

  function newCode(): string {
    for (let tries = 0; tries < 1000; tries++) {
      let c = "";
      for (let i = 0; i < 4; i++) c += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
      if (!rooms.has(c)) return c;
    }
    throw new Error("no free room code");
  }

  function createRoom(settings = {}): Room {
    if (rooms.size >= maxRooms) throw new Error("the server is full");
    const room = new Room(newCode(), settings, roomOptions);
    rooms.set(room.code, room);
    log(`[${room.code}] room opened`);
    return room;
  }

  function loadRoom(save: SaveFile): Room {
    const room = createRoom(save.settings);
    try {
      room.load(save);
    } catch (e) {
      rooms.delete(room.code);
      room.close();
      throw e;
    }
    return room;
  }

  // ------------------------------------------------------------------ HTTP

  const http = createServer((req, res) => handleHttp(req, res));

  function handleHttp(req: IncomingMessage, res: ServerResponse): void {
    const url = new URL(req.url ?? "/", "http://x");
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405).end();
      return;
    }
    if (url.pathname === "/healthz") {
      res.writeHead(200, { "content-type": "text/plain" }).end("ok");
      return;
    }
    if (url.pathname === "/status.json") {
      res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*", "cache-control": "no-store" });
      res.end(JSON.stringify(status()));
      return;
    }
    if (url.pathname === "/" || url.pathname === "/index.html") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(statusPage(status()));
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" }).end("not found");
  }

  function status() {
    const urls = serverUrls(host, boundPort);
    return {
      server: SERVER_NAME,
      protocol: PROTOCOL_VERSION,
      port: boundPort,
      lan: lanAddresses(),
      urls,
      ai: ai?.name ?? "random-legal fallback",
      rooms: [...rooms.values()].map((r) => ({
        code: r.code,
        started: r.started,
        over: r.over,
        quarter: r.state?.clock.quarter ?? null,
        turn: r.state?.turn.turnNumber ?? null,
        active: r.state?.turn.active ?? null,
        actions: r.version,
        seats: r.lobby().seats,
        open: r.lobby().seats.filter((s) => !s.claimed).map((s) => s.seat),
      })),
    };
  }

  // ------------------------------------------------------------------ WebSocket

  const wss = new WebSocketServer({ server: http, maxPayload: 4 * 1024 * 1024 });
  const alive = new WeakMap<WebSocket, boolean>();

  wss.on("connection", (ws) => {
    alive.set(ws, true);
    ws.on("pong", () => alive.set(ws, true));
    const peer: Peer = {
      id: ++peerIds,
      name: "",
      room: null,
      seat: null,
      send(msg: ServerMsg) {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
      },
    };
    peer.send({ t: "welcome", protocol: PROTOCOL_VERSION, server: SERVER_NAME });
    ws.on("message", (data, isBinary) => {
      if (isBinary) return peer.send({ t: "error", code: "BAD_FRAME", message: "send JSON text frames" });
      let msg: ClientMsg;
      try {
        msg = JSON.parse(data.toString()) as ClientMsg;
      } catch {
        return peer.send({ t: "error", code: "BAD_JSON", message: "frame is not valid JSON" });
      }
      try {
        handle(peer, msg);
      } catch (e) {
        log(`message handler failed: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
        peer.send({ t: "error", code: "SERVER_ERROR", message: e instanceof Error ? e.message : String(e) });
      }
    });
    ws.on("close", () => {
      peer.room?.detach(peer);
    });
    ws.on("error", () => {});
  });

  function handle(peer: Peer, msg: ClientMsg): void {
    if (!msg || typeof msg !== "object" || typeof (msg as { t?: unknown }).t !== "string")
      return peer.send({ t: "error", code: "BAD_MESSAGE", message: "messages need a string `t`" });
    const room = peer.room;
    const needRoom = (): Room | null => {
      if (!room) peer.send({ t: "error", code: "NOT_IN_ROOM", message: "create, join or resume a room first" });
      return room;
    };
    switch (msg.t) {
      case "ping":
        return peer.send({ t: "pong", n: typeof msg.n === "number" ? msg.n : null });
      case "create": {
        if (room) return peer.send({ t: "error", code: "ALREADY_IN_ROOM", message: `you are in room ${room.code}` });
        let r: Room;
        try {
          r = createRoom(msg.settings ?? {});
        } catch (e) {
          return peer.send({ t: "error", code: "SERVER_FULL", message: e instanceof Error ? e.message : String(e) });
        }
        peer.name = cleanName(msg.name) || "Host";
        r.join(peer);
        return peer.send({ t: "created", room: r.code, hostToken: r.hostToken, lobby: r.lobby() });
      }
      case "join": {
        if (room) return peer.send({ t: "error", code: "ALREADY_IN_ROOM", message: `you are in room ${room.code}` });
        const r = rooms.get(String(msg.room ?? "").toUpperCase());
        if (!r) return peer.send({ t: "error", code: "NO_SUCH_ROOM", message: `no room ${String(msg.room)}` });
        peer.name = cleanName(msg.name) || "Guest";
        return r.join(peer);
      }
      case "resume": {
        const r = rooms.get(String(msg.room ?? "").toUpperCase());
        if (!r) return peer.send({ t: "error", code: "NO_SUCH_ROOM", message: `no room ${String(msg.room)}` });
        if (room && room !== r) return peer.send({ t: "error", code: "ALREADY_IN_ROOM", message: `you are in room ${room.code}` });
        return r.resume(peer, String(msg.token ?? ""), typeof msg.since === "number" ? msg.since : undefined);
      }
      case "claim":
        return needRoom()?.claim(peer, msg.seat as SeatId, msg.name);
      case "leave":
        return needRoom()?.leave(peer);
      case "start":
        return needRoom()?.start(peer, String(msg.hostToken ?? ""));
      case "action":
        return needRoom()?.submit(peer, msg);
      case "read":
        return needRoom()?.markRead(peer, Number(msg.upTo));
      case "sync":
        return needRoom()?.sync(peer, typeof msg.since === "number" ? msg.since : undefined);
      case "save": {
        const r = needRoom();
        if (!r) return;
        if (msg.hostToken !== r.hostToken) return peer.send({ t: "error", code: "NOT_HOST", message: "only the host can save" });
        void r.idle().then(() => {
          try {
            const save = r.save();
            const p = writeSave(r, save, "");
            if (p) log(`[${r.code}] host saved ${p}`);
            peer.send({ t: "saved", save });
          } catch (e) {
            peer.send({ t: "error", code: "SAVE_FAILED", message: e instanceof Error ? e.message : String(e) });
          }
        });
        return;
      }
      case "load": {
        const r = needRoom();
        if (!r) return;
        if (msg.hostToken !== r.hostToken) return peer.send({ t: "error", code: "NOT_HOST", message: "only the host can load" });
        void r.idle().then(() => {
          try {
            r.load(msg.save);
          } catch (e) {
            peer.send({ t: "error", code: "LOAD_FAILED", message: e instanceof Error ? e.message : String(e) });
          }
        });
        return;
      }
      default:
        return peer.send({ t: "error", code: "UNKNOWN_MESSAGE", message: `unknown message type ${String((msg as { t: unknown }).t)}` });
    }
  }

  // Heartbeat: drop sockets that stop answering pings (a laptop lid closed on the LAN).
  const beat = setInterval(() => {
    for (const ws of wss.clients) {
      if (alive.get(ws) === false) {
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      try {
        ws.ping();
      } catch {
        /* closing */
      }
    }
    const now = Date.now();
    for (const [code, r] of rooms) {
      if (r.peerCount === 0 && now - r.lastActivity > ttl) {
        r.close();
        rooms.delete(code);
        log(`[${code}] closed (empty)`);
      }
    }
  }, heartbeatMs);
  beat.unref();

  return {
    http,
    wss,
    rooms,
    ai,
    createRoom,
    loadRoom,
    listen() {
      return new Promise((resolve, reject) => {
        http.once("error", reject);
        http.listen(opts.port ?? 8787, host, () => {
          const addr = http.address();
          boundPort = typeof addr === "object" && addr ? addr.port : boundPort;
          resolve({ port: boundPort, host, urls: serverUrls(host, boundPort) });
        });
      });
    },
    close() {
      clearInterval(beat);
      for (const r of rooms.values()) r.close();
      for (const ws of wss.clients) ws.terminate();
      return new Promise((resolve) => {
        wss.close(() => http.close(() => resolve()));
      });
    },
  };
}

// ------------------------------------------------------------------ the status page

function esc(s: unknown): string {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function statusPage(st: {
  server: string;
  port: number;
  urls: { http: string[]; ws: string[] };
  ai: string;
  rooms: Array<{ code: string; started: boolean; over: boolean; quarter: number | null; turn: number | null; active: string | null; actions: number; seats: Array<{ seat: string; name: string; claimed: boolean; connected: boolean; controller: string }> }>;
}): string {
  const rooms = st.rooms.length
    ? st.rooms
        .map((r) => {
          const state = r.over ? "game over" : r.started ? `Q${r.quarter} · turn ${r.turn} · ${esc(r.active)} to play` : "in the lobby";
          const seats = r.seats
            .map((s) => `<li><b>${esc(s.seat)}</b> ${esc(s.name)} <span class="tag">${s.claimed ? (s.connected ? "player" : s.controller === "ai" ? "away · AI" : "away") : "AI · open"}</span></li>`)
            .join("");
          return `<section class="room"><h2>${esc(r.code)}</h2><p>${state} · ${r.actions} actions</p><ul>${seats}</ul></section>`;
        })
        .join("")
    : `<p class="muted">No rooms yet. A client creates one with <code>{"t":"create"}</code>.</p>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lien &amp; Ledger server</title><meta http-equiv="refresh" content="5">
<style>
:root{--bg:#f4ecd8;--ink:#2a2118;--muted:#7a6a55;--rule:#c9b896;--accent:#8b1e1e}
@media (prefers-color-scheme:dark){:root{--bg:#1d1812;--ink:#eadfc8;--muted:#a8977d;--rule:#4a3e2e;--accent:#d06a5a}}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 Georgia,serif;padding:24px 16px}
main{max-width:720px;margin:0 auto}h1{font-size:1.6rem;margin:0 0 4px}h2{margin:0;font-size:1.3rem;letter-spacing:.15em;color:var(--accent)}
.muted,.tag{color:var(--muted)}.tag{font-size:.85em}code{font-family:ui-monospace,Menlo,monospace;font-size:.9em;overflow-wrap:anywhere}
.room{border-top:1px solid var(--rule);padding:12px 0}ul{margin:4px 0 0;padding-left:18px}
</style></head><body><main>
<h1>Lien &amp; Ledger</h1><p class="muted">${esc(st.server)} · AI: ${esc(st.ai)}</p>
<p>Players on this network join at:</p><ul>${st.urls.ws.map((u) => `<li><code>${esc(u)}</code></li>`).join("")}</ul>
${rooms}
<p class="muted">Machine-readable: <a href="/status.json">/status.json</a></p>
</main></body></html>`;
}
