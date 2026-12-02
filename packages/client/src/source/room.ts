/**
 * RoomSource: a GameSource over the room server's WebSocket (packages/server), so the
 * screens play a LAN game exactly as they play a LocalSource game.
 *
 *   // the host (the Mac app's page, or any browser)
 *   const src = await RoomSource.create({ url, name: "Ada", settings: { aiRivals: 3 } });
 *   await src.claim("s0");                      // a seat token, kept in localStorage
 *   await src.setTable({ aiRivals: 3, aiDifficulty: "hard" });  // host only, in the lobby: the AI rivals
 *   await src.start();                          // host only; the people seated + the AI rivals
 *
 *   // a friend (http://<host>:<port>/join/QPLM → ?join=QPLM)
 *   const src = await RoomSource.join({ url: roomWsUrl(location), room: "QPLM", name: "Basil" });
 *   src.onLobby((lobby) => render(lobby));      // pick a seat
 *   await src.claim("s2");
 *
 *   // after a reload
 *   const src = await RoomSource.resume({ url, room: "QPLM" });   // the token comes from storage
 *
 * Then, as with LocalSource: `subscribe(batch => queue.push(batch))`, `propose(action)`.
 *
 * How the server's frames become Batches. The source asks for `views: "each"`, so the
 * server sends a view right behind every action's events: one `events` frame + the
 * next `view` = one Batch, with the server's ActionCause as its cause. Should frames
 * arrive coalesced anyway (an older server), the events since the last view are merged
 * into one Batch. The first view after a join, a claim, a resume or a load is a
 * `reset` Batch; a resume's reset Batch carries the events missed while away (the queue
 * does not animate a reset, so a long absence is not replayed on screen).
 *
 * Drops: the source reconnects by itself (backoff 0.25 s → 5 s) and resumes with its
 * seat token and the last event seq it saw; actions in flight are re-sent with their
 * original `seq` (the server acknowledges one it already applied as a duplicate).
 *
 * The client never computes a rule: proposals go to the server's engine, and a
 * refusal comes back with the engine's code and plain words.
 */
import type { Action, SeatId } from "@lien/engine";
import { CHECKABLE_ACTIONS, type AiDifficulty, type ClientMsg, type ClockInfo, type LobbyInfo, type NotaryReply, type NotaryRequest, type RoomClocks, type RoomSettings, type SaveFile, type ServerMsg, type SeatView } from "@lien/server/browser";
import { plainReason, type Batch, type BatchCause, type GameSource, type LocalSaveFile, type ProposeResult, type SourceStatus } from "./types";

// ------------------------------------------------------------------ plumbing types

/** The part of the browser's WebSocket that RoomSource uses (a real one, or a test double). */
export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}
export type SocketFactory = (url: string) => SocketLike;

/** localStorage, or anything with the same three methods. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** What the source remembers between page loads (localStorage `ll.room`). */
export interface RoomCredentials {
  url: string;
  room: string;
  name: string;
  seat: SeatId | null;
  token: string | null;
  hostToken: string | null;
}

export type Connection = "connecting" | "online" | "reconnecting" | "offline";

export interface RoomSourceOptions {
  /** ws://host:port/ws (see roomWsUrl()). */
  url: string;
  /** The player's name (for the lobby). */
  name?: string;
  /** Defaults to the global WebSocket. */
  socket?: SocketFactory;
  /** Where credentials live (default: localStorage when there is one; null: nowhere). */
  storage?: StorageLike | null;
  /** The storage key (default "ll.room"). */
  storageKey?: string;
  /** Reconnect after a drop (default true). */
  reconnect?: boolean;
  /** How long create/join/claim/resume/save/load wait for the server, ms (default 15 000). */
  timeoutMs?: number;
}

export const ROOM_STORAGE_KEY = "ll.room";

const OPEN = 1;
const CLOSING = 2;
/** How long a connection may take to open before it is given up and tried again. */
const CONNECT_TIMEOUT_MS = 10_000;
const HOST_ERRORS = new Set(["NOT_HOST", "SAVE_FAILED", "LOAD_FAILED", "NOT_IN_ROOM", "NOT_STARTED", "ALREADY_STARTED", "BAD_SETTINGS", "TABLE_FULL", "TOO_FEW_CHAIRS"]);

type Msg<T extends ServerMsg["t"]> = Extract<ServerMsg, { t: T }>;
type EventsFrame = Msg<"events">;

interface InFlight {
  seq: number;
  action: Action;
  turn: number | undefined;
  resolve: (r: ProposeResult) => void;
  /** Set by the ack: resolve once a batch with this version has gone out. */
  needVersion?: number;
}

/** A server `error` with its code, thrown by the request methods. */
export class RoomError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "RoomError";
  }
}

// ------------------------------------------------------------------ helpers for the page

/** The room server's WebSocket URL for a page it served (http://h:p/... → ws://h:p/ws). */
export function roomWsUrl(loc: { protocol: string; host: string }): string {
  return `${loc.protocol === "https:" ? "wss:" : "ws:"}//${loc.host}/ws`;
}

/** The room code a /join/<CODE> link left in the address (?join=CODE), or null. */
export function joinCodeFrom(loc: { search: string; hash?: string }): string | null {
  const q = new URLSearchParams(loc.search).get("join") ?? new URLSearchParams((loc.hash ?? "").replace(/^#/, "")).get("join");
  const code = (q ?? "").trim().toUpperCase();
  return /^[A-Z]{4}$/.test(code) ? code : null;
}

/** GET /api/rooms/<CODE> on the server that served the page (or `base`): the lobby's seats, settings and clocks. */
export async function fetchRoomInfo(code: string, base = ""): Promise<RoomSummaryJson | null> {
  const r = await fetch(`${base.replace(/\/$/, "")}/api/rooms/${encodeURIComponent(code.toUpperCase())}`, { cache: "no-store" });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`the room server answered ${r.status}`);
  return (await r.json()) as RoomSummaryJson;
}

/** The JSON of /api/rooms/<CODE> (packages/server's RoomSummary). */
export interface RoomSummaryJson {
  room: string;
  protocol: number;
  started: boolean;
  over: boolean;
  quarter: number | null;
  turn: number | null;
  active: string | null;
  actions: number;
  seats: LobbyInfo["seats"];
  open: string[];
  settings: RoomSettings;
  ws: string[];
  join: string[];
}

/** The remembered credentials, if any (e.g. to offer "Rejoin QPLM" on the title page). */
export function savedRoom(storage: StorageLike | null = defaultStorage(), key = ROOM_STORAGE_KEY): RoomCredentials | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const c = JSON.parse(raw) as RoomCredentials;
    return c && typeof c.room === "string" && typeof c.url === "string" ? c : null;
  } catch {
    return null;
  }
}

export function forgetRoom(storage: StorageLike | null = defaultStorage(), key = ROOM_STORAGE_KEY): void {
  try {
    storage?.removeItem(key);
  } catch {
    /* blocked storage */
  }
}

function defaultStorage(): StorageLike | null {
  try {
    const ls = (globalThis as { localStorage?: StorageLike }).localStorage;
    return ls ?? null;
  } catch {
    return null;
  }
}

function defaultSocket(): SocketFactory {
  const WS = (globalThis as { WebSocket?: new (url: string) => SocketLike }).WebSocket;
  if (!WS) throw new Error("this environment has no WebSocket; pass `socket`");
  return (url) => new WS(url);
}

// ------------------------------------------------------------------ the source

export class RoomSource implements GameSource {
  readonly kind = "room" as const;
  readonly url: string;
  private readonly socketFactory: SocketFactory;
  private readonly storage: StorageLike | null;
  private readonly storageKey: string;
  private readonly autoReconnect: boolean;
  private readonly timeoutMs: number;

  private ws: SocketLike | null = null;
  private _connection: Connection = "connecting";
  private _status: SourceStatus = "connecting";
  private closed = false;
  private backoff = 250;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  name: string;
  private _room: string | null = null;
  private _seat: SeatId | null = null;
  private _token: string | null = null;
  private _hostToken: string | null = null;
  private _lobby: LobbyInfo | null = null;
  private _clocks: RoomClocks = { now: 0, items: [] };
  /** server clock − local clock, ms (from the last `now` the server sent). */
  private skew = 0;

  private latest: SeatView | null = null;
  private lastSeq = -1;
  private batchSeq = 0;
  private emittedVersion = -1;
  private emittedEpoch = -1;
  private emittedSig = "";
  private pendingFrames: EventsFrame[] = [];
  /** Why the next view is a reset (join, claim, resume, load, start), or null. */
  private resetNext: BatchCause["type"] | null = "join";
  private gameOver = false;

  private seq = 0;
  private readonly inflight = new Map<number, InFlight>();
  private readonly subs = new Set<(b: Batch) => void>();
  private readonly lobbySubs = new Set<(l: LobbyInfo) => void>();
  private readonly clockSubs = new Set<(c: RoomClocks) => void>();
  private readonly connSubs = new Set<(c: Connection) => void>();
  private readonly errorSubs = new Set<(m: string) => void>();
  private readonly autosaveSubs = new Set<(s: LocalSaveFile) => void>();
  private readyWaiters: Array<(v: SeatView) => void> = [];
  private viewWaiters: Array<() => void> = [];
  private hostChain: Promise<unknown> = Promise.resolve();
  private hostWaiter: { want: ServerMsg["t"]; match?: (m: ServerMsg) => boolean; resolve: (m: ServerMsg) => void; reject: (e: Error) => void } | null = null;
  private msgWaiters = new Set<(m: ServerMsg) => boolean>();
  /** Dry runs waiting for their `checked`, by id. */
  private checks = new Map<number, (r: ProposeResult | null) => void>();
  private checkId = 0;
  /** The server does not know `check` (an older build): ask no more. */
  private noCheck = false;
  private openWaiters: Array<{ resolve: () => void; reject: (e: Error) => void }> = [];

  constructor(opts: RoomSourceOptions) {
    this.url = opts.url;
    this.name = opts.name ?? "";
    this.socketFactory = opts.socket ?? defaultSocket();
    this.storage = opts.storage === undefined ? defaultStorage() : opts.storage;
    this.storageKey = opts.storageKey ?? ROOM_STORAGE_KEY;
    this.autoReconnect = opts.reconnect ?? true;
    this.timeoutMs = opts.timeoutMs ?? 15_000;
  }

  // ------------------------------------------------------------------ factories

  /** Open a new room; you are its host (claim a seat, then start()). */
  static async create(opts: RoomSourceOptions & { name: string; settings?: RoomSettings }): Promise<RoomSource> {
    const s = new RoomSource(opts);
    await s.open();
    const m = await s.request({ t: "create", name: opts.name, ...(opts.settings ? { settings: opts.settings } : {}) }, "created");
    s._room = m.room;
    s._hostToken = m.hostToken;
    s.setLobby(m.lobby);
    s.remember();
    return s;
  }

  /** Enter a room as a spectator (then claim a seat). */
  static async join(opts: RoomSourceOptions & { room: string; name: string }): Promise<RoomSource> {
    const s = new RoomSource(opts);
    await s.open();
    const m = await s.request({ t: "join", room: opts.room.toUpperCase(), name: opts.name }, "joined");
    s._room = m.room;
    s.setLobby(m.lobby);
    s.remember();
    return s;
  }

  /**
   * Back to your seat with its token (after a reload). The token (and the host token)
   * default to the stored credentials for that room. Rejects with RoomError BAD_TOKEN
   * if the seat was given up, NO_SUCH_ROOM if the server no longer has the room.
   */
  static async resume(opts: RoomSourceOptions & { room?: string; token?: string; hostToken?: string }): Promise<RoomSource> {
    const s = new RoomSource(opts);
    const saved = savedRoom(s.storage, s.storageKey);
    const room = (opts.room ?? saved?.room ?? "").toUpperCase();
    const same = saved && saved.room === room ? saved : null;
    const token = opts.token ?? same?.token ?? null;
    if (!room || !token) throw new RoomError("NO_TOKEN", "no seat token for that room");
    s._room = room;
    s._token = token;
    s._hostToken = opts.hostToken ?? same?.hostToken ?? null;
    if (!s.name) s.name = same?.name ?? "";
    await s.open();
    s.resetNext = "resume";
    const m = await s.request({ t: "resume", room, token }, "seat");
    s.takeSeat(m);
    s.remember();
    return s;
  }

  // ------------------------------------------------------------------ GameSource

  get view(): SeatView | null {
    return this.latest;
  }
  get seat(): SeatId | null {
    return this._seat;
  }
  get status(): SourceStatus {
    return this._status;
  }

  ready(): Promise<SeatView> {
    if (this.latest) return Promise.resolve(this.latest);
    return new Promise((r) => this.readyWaiters.push(r));
  }

  subscribe(fn: (batch: Batch) => void): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  async propose(action: Action): Promise<ProposeResult> {
    if (this.closed) return { ok: false, code: "CLOSED", message: "the game is closed" };
    if (!this._seat) return { ok: false, code: "NOT_SEATED", message: "claim a seat first" };
    if (!this.online) return { ok: false, code: "OFFLINE", message: "not connected to the room (reconnecting)" };
    const seq = ++this.seq;
    const turn = (this.latest?.state.turn as { turnNumber?: number } | undefined)?.turnNumber;
    return new Promise((resolve) => {
      const f: InFlight = { seq, action, turn, resolve };
      this.inflight.set(seq, f);
      this.sendAction(f);
    });
  }

  /**
   * A dry run (`check`): the server asks the engine about this seat's own action against the room's state and applies
   * nothing. Null when it cannot say: offline, not seated, an older server, a type it does not check, or no answer.
   */
  check(action: Action): Promise<ProposeResult | null> {
    if (this.closed || !this._seat || !this.online || this.noCheck || !CHECKABLE_ACTIONS.includes(action.type)) return Promise.resolve(null);
    const id = ++this.checkId;
    return new Promise((resolve) => {
      const timer = setTimeout(() => done(null), Math.min(this.timeoutMs, 5000));
      const done = (r: ProposeResult | null) => {
        clearTimeout(timer);
        this.checks.delete(id);
        resolve(r);
      };
      this.checks.set(id, done);
      try {
        this.send({ t: "check", id, action });
      } catch {
        done(null);
      }
    });
  }

  async markRead(upTo: number): Promise<void> {
    if (!this.online || !this._seat) return;
    const next = new Promise<void>((r) => this.viewWaiters.push(r));
    this.send({ t: "read", upTo });
    await withTimeout(next, this.timeoutMs, "the server did not answer");
  }

  /** Host only: the game as a save file. */
  save(): Promise<LocalSaveFile> {
    return this.hostRequest(() => {
      if (!this._hostToken) throw new RoomError("NOT_HOST", "only the host can save the game");
      return { msg: { t: "save", hostToken: this._hostToken }, want: "saved" as const };
    }).then((m) => (m as Msg<"saved">).save as LocalSaveFile);
  }

  /** Host only: replace the room's game with a save. Resolves after its reset batch. */
  load(save: LocalSaveFile): Promise<void> {
    return this.hostRequest(() => {
      if (!this._hostToken) throw new RoomError("NOT_HOST", "only the host can load a game");
      const { ai: _ai, clock: _clock, ...plain } = save;
      return { msg: { t: "load", hostToken: this._hostToken, save: plain as SaveFile }, want: "loaded" as const };
    }).then(() => this.nextBatch());
  }

  /**
   * The room server writes its own autosaves (every quarter end, in its --save-dir), so
   * this never fires for a room; it exists so screens need not know which source they have.
   */
  onAutosave(fn: (save: LocalSaveFile) => void): () => void {
    this.autosaveSubs.add(fn);
    return () => this.autosaveSubs.delete(fn);
  }

  onError(fn: (message: string) => void): () => void {
    this.errorSubs.add(fn);
    return () => this.errorSubs.delete(fn);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this._status = "closed";
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    for (const f of this.inflight.values()) f.resolve({ ok: false, code: "CLOSED", message: "the game was closed" });
    this.inflight.clear();
    for (const done of [...this.checks.values()]) done(null);
    if (this.hostWaiter) this.hostWaiter.reject(new Error("the game was closed"));
    this.hostWaiter = null;
    const ws = this.ws;
    this.ws = null;
    try {
      ws?.close(1000, "closed");
    } catch {
      /* already closed */
    }
    this.setConnection("offline");
  }

  // ------------------------------------------------------------------ the room (lobby UI)

  get room(): string | null {
    return this._room;
  }
  get token(): string | null {
    return this._token;
  }
  get hostToken(): string | null {
    return this._hostToken;
  }
  get isHost(): boolean {
    return this._hostToken !== null;
  }
  get lobby(): LobbyInfo | null {
    return this._lobby;
  }
  get connection(): Connection {
    return this._connection;
  }
  get online(): boolean {
    return this._connection === "online" && !!this.ws && this.ws.readyState === OPEN;
  }
  /** The running clocks (auction countdowns, sealed deadlines, the turn timer). */
  get clocks(): RoomClocks {
    return this._clocks;
  }

  /** Time left on a clock, ms (corrected for the server's clock). */
  remainingMs(c: ClockInfo, now = Date.now()): number {
    return Math.max(0, c.deadline - (now + this.skew));
  }

  onLobby(fn: (lobby: LobbyInfo) => void): () => void {
    this.lobbySubs.add(fn);
    return () => this.lobbySubs.delete(fn);
  }

  onClocks(fn: (clocks: RoomClocks) => void): () => void {
    this.clockSubs.add(fn);
    return () => this.clockSubs.delete(fn);
  }

  onConnection(fn: (c: Connection) => void): () => void {
    this.connSubs.add(fn);
    return () => this.connSubs.delete(fn);
  }

  /** Take an open seat (in the lobby, or an AI seat mid-game). The token is remembered. */
  async claim(seat: SeatId, name?: string): Promise<{ seat: SeatId; token: string }> {
    if (name) this.name = name;
    this.resetNext = "claim";
    const m = await this.request({ t: "claim", seat, ...(name ? { name } : {}) }, "seat");
    this.takeSeat(m);
    this.remember();
    return { seat: m.seat, token: m.token };
  }

  /** Give the seat back to the AI (its token stops working). */
  leave(): void {
    if (!this._seat) return;
    this.send({ t: "leave" });
    this._seat = null;
    this._token = null;
    this.remember();
  }

  /** Host only: deal the game. Resolves with the first view. */
  async start(): Promise<SeatView> {
    if (!this._hostToken) throw new RoomError("NOT_HOST", "only the host can start the game");
    this.resetNext = "start";
    await this.hostRequest(() => ({ msg: { t: "start", hostToken: this._hostToken! }, want: "started" as const }));
    return this.ready();
  }

  /**
   * Host only, before Begin: how many AI rivals sit at the table and/or how they play.
   * Resolves with the lobby that shows it (everyone in the room gets the same lobby
   * update); rejects with the server's reason (TABLE_FULL, BAD_SETTINGS, ALREADY_STARTED).
   */
  async setTable(t: { aiRivals?: number; aiDifficulty?: AiDifficulty }): Promise<LobbyInfo> {
    if (!this._hostToken) throw new RoomError("NOT_HOST", "only the host can set the table");
    const shows = (l: LobbyInfo) =>
      !!l.table && (t.aiRivals === undefined || l.table.aiRivals === t.aiRivals) && (t.aiDifficulty === undefined || l.table.aiDifficulty === t.aiDifficulty);
    const m = await this.hostRequest(() => ({
      msg: { t: "table", hostToken: this._hostToken!, ...(t.aiRivals !== undefined ? { aiRivals: t.aiRivals } : {}), ...(t.aiDifficulty ? { aiDifficulty: t.aiDifficulty } : {}) },
      want: "lobby" as const,
      match: (x: ServerMsg) => x.t === "lobby" && shows(x.lobby),
    }));
    return (m as Msg<"lobby">).lobby;
  }

  /** "I'm back": take the seat back after the turn timer handed it to the AI (any proposal also does). */
  back(): void {
    if (this.online && this._seat) this.send({ t: "back" });
  }

  /**
   * Ask the room's Notary (docs/NOTARY.md §2.3): a draft from words, a reading of a contract, or whether the desk is open.
   * Resolves with the server's answer to this request (only this seat ever gets it), or null when there is none to
   * have: offline, an older server that does not know `notary/*`, or no answer within `timeoutMs`. Nothing is applied:
   * a draft reaches the game only when the player sends it from the deal sheet.
   */
  notary(req: NotaryRequest, timeoutMs = 150_000): Promise<NotaryReply | null> {
    if (this.closed || !this.online) return Promise.resolve(null);
    const id = req.requestId ?? null;
    return new Promise((resolve) => {
      let settled = false;
      const done = (r: NotaryReply | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.msgWaiters.delete(w);
        resolve(r);
      };
      const w = (m: ServerMsg): boolean => {
        if (m.t === "error" && m.code === "UNKNOWN_MESSAGE" && /notary/.test(m.message)) {
          done(null);
          return true;
        }
        if (m.t.startsWith("notary/") && ((m as { requestId?: string | null }).requestId ?? null) === id) {
          done(m as NotaryReply);
          return true;
        }
        return false;
      };
      const timer = setTimeout(() => done(null), timeoutMs);
      this.msgWaiters.add(w);
      try {
        this.send(req);
      } catch {
        done(null);
      }
    });
  }

  /** Ask for a fresh view (and the events since the last one seen). */
  sync(): void {
    if (this.online) this.send({ t: "sync", since: this.lastSeq });
  }

  // ------------------------------------------------------------------ connection

  private open(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.openWaiters.push({ resolve, reject });
      this.connect();
    });
  }

  private connect(): void {
    if (this.closed) return;
    let ws: SocketLike;
    try {
      ws = this.socketFactory(this.url);
    } catch (e) {
      this.failOpen(e instanceof Error ? e : new Error(String(e)));
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    // A socket that hangs while connecting (a Wi-Fi that dropped mid-handshake can hold one for a minute or more), or
    // that reports an error and never a close (WebKit does this for some refused connections), would otherwise stop
    // the reconnecting for good: after CONNECT_TIMEOUT_MS, or just after such an error, it is treated as closed.
    const watchdog = setTimeout(() => {
      if (this.ws !== ws || ws.readyState === OPEN) return;
      try {
        ws.close();
      } catch {
        /* already gone */
      }
      lost();
    }, CONNECT_TIMEOUT_MS);
    ws.onopen = () => {
      clearTimeout(watchdog);
      if (this.ws !== ws) return;
      this.backoff = 250;
      this.send({ t: "prefs", views: "each" });
      const reconnecting = this._connection === "reconnecting";
      this.setConnection("online");
      const w = this.openWaiters;
      this.openWaiters = [];
      for (const x of w) x.resolve();
      if (reconnecting) this.rejoin();
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      let m: ServerMsg;
      try {
        m = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data)) as ServerMsg;
      } catch {
        return;
      }
      this.receive(m);
    };
    ws.onerror = () => {
      setTimeout(() => {
        if (this.ws === ws && ws.readyState >= CLOSING) lost();
      }, 50);
    };
    const lost = () => {
      clearTimeout(watchdog);
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.closed) return;
      this.failOpen(new Error(`could not reach the room server at ${this.url}`));
      this.setConnection(this.autoReconnect && this._room ? "reconnecting" : "offline");
      // Nothing in flight will be answered on this socket; the rejoin re-sends it.
      if (this.hostWaiter) {
        this.hostWaiter.reject(new RoomError("OFFLINE", "the connection to the room dropped"));
        this.hostWaiter = null;
      }
      this.scheduleReconnect();
    };
    ws.onclose = lost;
  }

  private failOpen(e: Error): void {
    const w = this.openWaiters;
    this.openWaiters = [];
    for (const x of w) x.reject(e);
  }

  private scheduleReconnect(): void {
    if (this.closed || !this.autoReconnect || !this._room || this.reconnectTimer) return;
    const delay = this.backoff;
    this.backoff = Math.min(5000, this.backoff * 2);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this._connection !== "online") {
        this.setConnection("reconnecting");
        this.connect();
      }
    }, delay);
  }

  /** After a reconnect: back to the seat (or the room as a spectator), then re-send what was in flight. */
  private rejoin(): void {
    const room = this._room;
    if (!room) return;
    if (this._token) {
      this.resetNext = "resume";
      void this.request({ t: "resume", room, token: this._token, since: this.lastSeq }, "seat")
        .then((m) => {
          this.takeSeat(m);
          for (const f of [...this.inflight.values()].sort((a, b) => a.seq - b.seq)) this.sendAction(f);
        })
        .catch((e: unknown) => this.fatal(e));
    } else {
      this.resetNext = "join";
      void this.request({ t: "join", room, name: this.name || "Guest" }, "joined").catch((e: unknown) => this.fatal(e));
    }
  }

  private fatal(e: unknown): void {
    const code = e instanceof RoomError ? e.code : "ERROR";
    const message = e instanceof Error ? e.message : String(e);
    if (code === "BAD_TOKEN" || code === "NO_SUCH_ROOM") {
      // The seat (or the room) is gone for good: forget it.
      this._token = null;
      this._seat = null;
      this.remember();
      this._status = "error";
      for (const f of this.inflight.values()) f.resolve({ ok: false, code, message });
      this.inflight.clear();
    }
    this.emitError(message);
  }

  private setConnection(c: Connection): void {
    if (this._connection === c) return;
    this._connection = c;
    for (const fn of [...this.connSubs]) fn(c);
  }

  private send(msg: ClientMsg): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== OPEN) throw new RoomError("OFFLINE", "not connected to the room");
    ws.send(JSON.stringify(msg));
  }

  private sendAction(f: InFlight): void {
    try {
      this.send({ t: "action", action: f.action, seq: f.seq, ...(f.turn !== undefined ? { turn: f.turn } : {}) });
    } catch {
      /* offline: re-sent on resume */
    }
  }

  /** Send `msg` and wait for the reply of type `want` (or an error). */
  private request<T extends ServerMsg["t"]>(msg: ClientMsg, want: T): Promise<Msg<T>> {
    return new Promise<Msg<T>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.msgWaiters.delete(check);
        reject(new RoomError("TIMEOUT", `the room server did not answer ${msg.t}`));
      }, this.timeoutMs);
      const check = (m: ServerMsg): boolean => {
        if (m.t === want) {
          clearTimeout(timer);
          resolve(m as Msg<T>);
          return true;
        }
        if (m.t === "error") {
          clearTimeout(timer);
          reject(new RoomError(m.code, m.message));
          return true;
        }
        return false;
      };
      this.msgWaiters.add(check);
      try {
        this.send(msg);
      } catch (e) {
        clearTimeout(timer);
        this.msgWaiters.delete(check);
        reject(e);
      }
    });
  }

  /** Host requests (start, save, load, table) go one at a time, so a host `error` belongs to the one outstanding. */
  private hostRequest(make: () => { msg: ClientMsg; want: ServerMsg["t"]; match?: (m: ServerMsg) => boolean }): Promise<ServerMsg> {
    const run = async (): Promise<ServerMsg> => {
      const { msg, want, match } = make();
      return withTimeout(
        new Promise<ServerMsg>((resolve, reject) => {
          this.hostWaiter = { want, ...(match ? { match } : {}), resolve, reject };
          try {
            this.send(msg);
          } catch (e) {
            this.hostWaiter = null;
            reject(e);
          }
        }),
        this.timeoutMs,
        `the room server did not answer ${msg.t}`,
      ).finally(() => {
        this.hostWaiter = null;
      });
    };
    const p = this.hostChain.then(run, run);
    this.hostChain = p.catch(() => undefined);
    return p;
  }

  private nextBatch(): Promise<void> {
    return new Promise((resolve) => {
      const off = this.subscribe(() => {
        off();
        resolve();
      });
    });
  }

  // ------------------------------------------------------------------ inbound

  private receive(m: ServerMsg): void {
    if (m.t === "checked") {
      this.checks.get(m.id)?.(m.ok ? { ok: true } : m.code === "NOT_CHECKABLE" ? null : { ok: false, code: m.code, message: plainReason(m.message) });
      return;
    }
    if (m.t === "error" && m.code === "UNKNOWN_MESSAGE" && /\bcheck\b/.test(m.message)) {
      // a server from before the dry run: the order keys stay as the Docket has them, and the engine judges on sending
      this.noCheck = true;
      for (const done of [...this.checks.values()]) done(null);
      return;
    }
    let answered = false;
    for (const w of [...this.msgWaiters])
      if (w(m)) {
        this.msgWaiters.delete(w);
        answered = true;
      }
    const hw = this.hostWaiter;
    if (hw && !answered) {
      if (m.t === hw.want && (!hw.match || hw.match(m))) {
        this.hostWaiter = null;
        hw.resolve(m);
      } else if (m.t === "error" && HOST_ERRORS.has(m.code)) {
        this.hostWaiter = null;
        hw.reject(new RoomError(m.code, m.message));
        answered = true;
      }
    }
    switch (m.t) {
      case "created":
      case "joined":
        this._room = m.room;
        this.setLobby(m.lobby);
        return;
      case "lobby":
        this.setLobby(m.lobby);
        return;
      case "seat":
        // Unasked, with our token: a host-chosen lobby moved us up a chair (someone before us stood up; the lobby frame follows).
        if (this._token !== null && m.token === this._token && m.seat !== this._seat) {
          this.takeSeat(m);
          this.remember();
        }
        return;
      case "started":
        this.resetNext = "start";
        this.gameOver = false;
        return;
      case "events":
        this.pendingFrames.push(m);
        if (m.seq > this.lastSeq) this.lastSeq = m.seq;
        return;
      case "view":
        this.onView(m.view);
        return;
      case "ack":
        this.onAck(m);
        return;
      case "reject": {
        const f = m.seq !== null ? this.inflight.get(m.seq) : undefined;
        if (!f) return;
        this.inflight.delete(f.seq);
        f.resolve({ ok: false, code: m.code, message: plainReason(m.message) });
        return;
      }
      case "loaded":
        this.pendingFrames = [];
        this.lastSeq = m.eventSeq;
        this.resetNext = "load";
        this.gameOver = false;
        return;
      case "gameOver":
        this.gameOver = true;
        this._status = "over";
        return;
      case "clocks":
        this.setClocks(m.clocks);
        return;
      case "error":
        // An error answering a request rejects that request; anything else goes to onError.
        if (!answered) this.emitError(`${m.message} (${m.code})`);
        return;
      default:
        return;
    }
  }

  private takeSeat(m: Msg<"seat">): void {
    this._room = m.room;
    this._seat = m.seat;
    this._token = m.token;
    if (typeof m.lastSeq === "number" && m.lastSeq > this.seq) this.seq = m.lastSeq;
  }

  private onAck(m: Msg<"ack">): void {
    const f = m.seq !== null ? this.inflight.get(m.seq) : undefined;
    if (!f) return;
    if (m.duplicate || m.logIndex < 0) {
      this.inflight.delete(f.seq);
      f.resolve({ ok: true });
      return;
    }
    f.needVersion = m.logIndex + 1;
    this.settle();
  }

  /** Resolve acknowledged proposals whose batch has been delivered. */
  private settle(): void {
    for (const f of [...this.inflight.values()]) {
      if (f.needVersion !== undefined && this.emittedVersion >= f.needVersion) {
        this.inflight.delete(f.seq);
        f.resolve({ ok: true });
      }
    }
  }

  private onView(view: SeatView): void {
    if (view.clocks) this.setClocks(view.clocks, false);
    const frames = this.pendingFrames;
    this.pendingFrames = [];
    const reset = this.resetNext;
    const epochChanged = view.epoch !== this.emittedEpoch && this.emittedEpoch !== -1;
    // A view older than one already delivered (a late coalesced flush): keep the newer.
    if (!reset && !epochChanged && view.version < this.emittedVersion) return;
    const events = frames.flatMap((f) => f.events);
    let cause: BatchCause;
    let isReset = false;
    if (reset || epochChanged || this.emittedVersion === -1) {
      isReset = true;
      cause = { seat: null, by: "server", type: reset ?? (epochChanged ? "load" : "join"), logIndex: -1 };
      this.resetNext = null;
    } else if (frames.length > 0) {
      const last = [...frames].reverse().find((f) => f.cause)?.cause ?? null;
      cause = last ? { seat: last.seat, by: last.by, type: last.type, logIndex: last.logIndex } : { seat: null, by: "server", type: "sync", logIndex: -1 };
    } else {
      // A view without new events: the post was read, a fresh sync, a duplicate flush.
      const sig = viewSig(view);
      if (view.version === this.emittedVersion && view.epoch === this.emittedEpoch && sig === this.emittedSig) {
        this.latest = view;
        this.flushViewWaiters();
        return;
      }
      cause = { seat: this._seat, by: "server", type: "view", logIndex: -1 };
    }
    this.latest = view;
    this.emittedVersion = view.version;
    this.emittedEpoch = view.epoch;
    this.emittedSig = viewSig(view);
    if (view.state.status === "over") this._status = "over";
    else if (!this.gameOver && this._status !== "error") this._status = "ready";
    const batch: Batch = { seq: ++this.batchSeq, events, view, cause };
    if (isReset) batch.reset = true;
    for (const fn of [...this.subs]) {
      try {
        fn(batch);
      } catch (e) {
        console.error("[room] a batch subscriber threw", e);
      }
    }
    const w = this.readyWaiters;
    this.readyWaiters = [];
    for (const r of w) r(view);
    this.flushViewWaiters();
    this.settle();
  }

  private flushViewWaiters(): void {
    const v = this.viewWaiters;
    this.viewWaiters = [];
    for (const r of v) r();
  }

  private setLobby(l: LobbyInfo): void {
    this._lobby = l;
    for (const fn of [...this.lobbySubs]) fn(l);
  }

  private setClocks(c: RoomClocks, notify = true): void {
    this.skew = c.now - Date.now();
    const changed = JSON.stringify(c.items) !== JSON.stringify(this._clocks.items);
    this._clocks = c;
    if (changed || notify) for (const fn of [...this.clockSubs]) fn(c);
  }

  private emitError(message: string): void {
    for (const fn of [...this.errorSubs]) fn(message);
  }

  private remember(): void {
    if (!this.storage || !this._room) return;
    const c: RoomCredentials = { url: this.url, room: this._room, name: this.name, seat: this._seat, token: this._token, hostToken: this._hostToken };
    try {
      this.storage.setItem(this.storageKey, JSON.stringify(c));
    } catch {
      /* storage full or blocked: the seat still works until the page closes */
    }
  }
}

function viewSig(v: SeatView): string {
  return `${v.epoch}:${v.version}:${v.post?.items.length ?? -1}:${v.post?.unread ?? -1}:${v.seat ?? "-"}`;
}

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new RoomError("TIMEOUT", message)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}
