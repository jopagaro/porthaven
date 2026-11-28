/**
 * A small Node client for the room server: used by the integration tests, the
 * `bot` CLI, and as a reference for the browser client (which speaks the same JSON).
 */
import { WebSocket } from "ws";
import type { Action, GameEvent, SeatId } from "@lien/engine";
import type { AiDifficulty, ClientMsg, LobbyInfo, RoomSettings, SaveFile, ServerMsg } from "./protocol";
import type { SeatView } from "./view";

type Msg<T extends ServerMsg["t"]> = Extract<ServerMsg, { t: T }>;

export interface ActResult {
  ok: boolean;
  code?: string;
  message?: string;
  logIndex?: number;
  duplicate?: boolean;
}

export class GameClient {
  readonly url: string;
  ws: WebSocket | null = null;
  room: string | null = null;
  seat: SeatId | null = null;
  token: string | null = null;
  hostToken: string | null = null;
  lobby: LobbyInfo | null = null;
  view: SeatView | null = null;
  /** Every (redacted) event received, in order. */
  readonly events: GameEvent[] = [];
  /** Highest event seq received. */
  lastSeq = -1;
  readonly messages: ServerMsg[] = [];
  errors: Array<Msg<"error">> = [];
  gameOver: Msg<"gameOver">["result"] | null = null;
  private seq = 0;
  private readonly waiters = new Map<number, (r: ActResult) => void>();
  private listeners: Array<(m: ServerMsg) => void> = [];

  constructor(url: string) {
    this.url = url;
  }

  connect(): Promise<this> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      ws.once("error", reject);
      ws.on("message", (data) => this.onMessage(JSON.parse(data.toString()) as ServerMsg));
      ws.once("open", () => {
        ws.off("error", reject);
        ws.on("error", () => {});
        resolve(this);
      });
    });
  }

  /** Close the socket (the seat stays claimed; resume with the token). */
  disconnect(): Promise<void> {
    const ws = this.ws;
    this.ws = null;
    if (!ws || ws.readyState === WebSocket.CLOSED) return Promise.resolve();
    return new Promise((resolve) => {
      ws.once("close", () => resolve());
      ws.close();
    });
  }

  send(msg: ClientMsg): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) throw new Error("not connected");
    this.ws.send(JSON.stringify(msg));
  }

  sendRaw(text: string): void {
    this.ws?.send(text);
  }

  on(fn: (m: ServerMsg) => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((f) => f !== fn);
    };
  }

  /** Resolve with the first message matching `pred` (from now on). */
  waitFor<T extends ServerMsg = ServerMsg>(pred: (m: ServerMsg) => boolean, timeoutMs = 10_000): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`timed out waiting for a message (${timeoutMs} ms)`));
      }, timeoutMs);
      const off = this.on((m) => {
        if (pred(m)) {
          clearTimeout(timer);
          off();
          resolve(m as T);
        }
      });
    });
  }

  waitType<T extends ServerMsg["t"]>(t: T, timeoutMs = 10_000): Promise<Msg<T>> {
    return this.waitFor<Msg<T>>((m) => m.t === t, timeoutMs);
  }

  /** Wait until the latest view satisfies `pred` (checks the current one first). */
  waitView(pred: (v: SeatView) => boolean, timeoutMs = 10_000): Promise<SeatView> {
    if (this.view && pred(this.view)) return Promise.resolve(this.view);
    return this.waitFor<Msg<"view">>((m) => m.t === "view" && pred(m.view), timeoutMs).then((m) => m.view);
  }

  // ------------------------------------------------------------------ requests

  async create(name: string, settings: RoomSettings = {}): Promise<Msg<"created">> {
    const p = this.waitFor<Msg<"created">>((m) => m.t === "created" || m.t === "error");
    this.send({ t: "create", name, settings });
    const m = await p;
    if ((m as ServerMsg).t === "error") throw new Error(JSON.stringify(m));
    return m;
  }

  async join(room: string, name: string): Promise<Msg<"joined">> {
    const p = this.waitFor<Msg<"joined">>((m) => m.t === "joined" || m.t === "error");
    this.send({ t: "join", room, name });
    const m = await p;
    if ((m as ServerMsg).t === "error") throw new Error(JSON.stringify(m));
    return m;
  }

  async claim(seat: SeatId, name?: string): Promise<Msg<"seat">> {
    const p = this.waitFor<Msg<"seat">>((m) => m.t === "seat" || m.t === "error");
    this.send(name === undefined ? { t: "claim", seat } : { t: "claim", seat, name });
    const m = await p;
    if ((m as ServerMsg).t === "error") throw new Error(JSON.stringify(m));
    return m;
  }

  async resume(room: string, token: string, since?: number): Promise<Msg<"seat">> {
    const p = this.waitFor<Msg<"seat">>((m) => m.t === "seat" || m.t === "error");
    this.send(since === undefined ? { t: "resume", room, token } : { t: "resume", room, token, since });
    const m = await p;
    if ((m as ServerMsg).t === "error") throw new Error(JSON.stringify(m));
    return m;
  }

  async start(): Promise<void> {
    if (!this.hostToken) throw new Error("not the host");
    const p = this.waitFor((m) => m.t === "started" || m.t === "error");
    this.send({ t: "start", hostToken: this.hostToken });
    const m = await p;
    if (m.t === "error") throw new Error(JSON.stringify(m));
  }

  /** Host only, before Begin: the number of AI rivals and/or their difficulty. Resolves with the lobby that shows it. */
  async setTable(t: { aiRivals?: number; aiDifficulty?: AiDifficulty }): Promise<LobbyInfo> {
    if (!this.hostToken) throw new Error("not the host");
    const matches = (l: LobbyInfo) =>
      !!l.table && (t.aiRivals === undefined || l.table.aiRivals === t.aiRivals) && (t.aiDifficulty === undefined || l.table.aiDifficulty === t.aiDifficulty);
    const p = this.waitFor((m) => (m.t === "lobby" && matches(m.lobby)) || m.t === "error");
    this.send({ t: "table", hostToken: this.hostToken, ...t });
    const m = await p;
    if (m.t === "error") throw new Error(JSON.stringify(m));
    return (m as Msg<"lobby">).lobby;
  }

  async save(): Promise<SaveFile> {
    if (!this.hostToken) throw new Error("not the host");
    const p = this.waitFor<Msg<"saved">>((m) => m.t === "saved" || m.t === "error");
    this.send({ t: "save", hostToken: this.hostToken });
    const m = await p;
    if ((m as ServerMsg).t === "error") throw new Error(JSON.stringify(m));
    return m.save;
  }

  async load(save: SaveFile): Promise<void> {
    if (!this.hostToken) throw new Error("not the host");
    const p = this.waitFor((m) => m.t === "loaded" || m.t === "error");
    this.send({ t: "load", hostToken: this.hostToken, save });
    const m = await p;
    if (m.t === "error") throw new Error(JSON.stringify(m));
  }

  /** Propose an action; resolves with the server's ack or reject. */
  act(action: Action, opts: { turn?: number; seq?: number } = {}): Promise<ActResult> {
    const seq = opts.seq ?? ++this.seq;
    if (seq > this.seq) this.seq = seq;
    return new Promise((resolve) => {
      this.waiters.set(seq, resolve);
      this.send({ t: "action", action, seq, ...(opts.turn !== undefined ? { turn: opts.turn } : {}) });
    });
  }

  /** Dry-run an action (`check`): the engine's verdict on it now, nothing applied. */
  check(action: Action): Promise<Msg<"checked">> {
    const id = ++this.checkId;
    const p = this.waitFor<Msg<"checked">>((m) => m.t === "checked" && m.id === id);
    this.send({ t: "check", id, action });
    return p;
  }
  private checkId = 0;

  // ------------------------------------------------------------------ inbound

  private onMessage(m: ServerMsg): void {
    this.messages.push(m);
    if (this.messages.length > 2000) this.messages.splice(0, 1000);
    switch (m.t) {
      case "created":
        this.room = m.room;
        this.hostToken = m.hostToken;
        this.lobby = m.lobby;
        break;
      case "joined":
        this.room = m.room;
        this.lobby = m.lobby;
        break;
      case "seat":
        this.room = m.room;
        this.seat = m.seat;
        this.token = m.token;
        break;
      case "lobby":
        this.lobby = m.lobby;
        break;
      case "view":
        if (!this.view || m.view.epoch !== this.view.epoch || m.view.version >= this.view.version) this.view = m.view;
        break;
      case "events":
        this.events.push(...m.events);
        if (m.seq > this.lastSeq) this.lastSeq = m.seq;
        break;
      case "ack": {
        const w = m.seq !== null ? this.waiters.get(m.seq) : undefined;
        if (w && m.seq !== null) {
          this.waiters.delete(m.seq);
          w({ ok: true, logIndex: m.logIndex, ...(m.duplicate ? { duplicate: true } : {}) });
        }
        break;
      }
      case "reject": {
        const w = m.seq !== null ? this.waiters.get(m.seq) : undefined;
        if (w && m.seq !== null) {
          this.waiters.delete(m.seq);
          w({ ok: false, code: m.code, message: m.message });
        }
        break;
      }
      case "loaded":
        this.view = null;
        this.events.length = 0;
        this.lastSeq = m.eventSeq;
        this.gameOver = null;
        break;
      case "gameOver":
        this.gameOver = m.result;
        break;
      case "error":
        this.errors.push(m);
        break;
    }
    for (const f of [...this.listeners]) f(m);
  }
}

// ------------------------------------------------------------------ a simple player

/**
 * Choose a move from a view: answer a decision addressed to me (prefer passing /
 * declining / the smallest bid), else roll, else end the turn. Returns null when the
 * game is not waiting on me.
 */
export function chooseFromView(v: SeatView, rnd: () => number = Math.random, avoid: Set<string> = new Set()): Action | null {
  if (!v.seat || !v.waitingOn.includes(v.seat)) return null;
  const ok = (a: Action) => !avoid.has(JSON.stringify(a));
  if (v.waitingFor === "answer") {
    const answers = v.answers.filter(ok);
    const cheap = answers.filter((a) => /pass|decline/.test(a.type));
    const cents = (a: Action) => ((a as { cents?: unknown }).cents as number | undefined) ?? 0;
    const pool = cheap.length ? cheap : [...answers].sort((x, y) => cents(x) - cents(y)).slice(0, 1);
    return pool.length ? pool[Math.floor(rnd() * pool.length)]! : null;
  }
  const legal = v.docket.filter((d) => d.available !== false).map((d) => d.action).filter(ok);
  return legal.find((a) => a.type === "core/roll") ?? legal.find((a) => a.type === "core/endTurn") ?? null;
}

/**
 * Play automatically: whenever a new view says the game waits on this seat, send a
 * move. After a move is accepted it waits for a view that includes it; a refused
 * move is not retried on the same view. Returns a stop function.
 */
export interface AutoplayOptions {
  rnd?: () => number;
  onAct?: (a: Action, r: ActResult) => void;
  /** Choose the move instead of chooseFromView (return null to wait; e.g. to let a room clock run out). */
  choose?: (v: SeatView, rnd: () => number, avoid: Set<string>) => Action | null;
}

export function autoplay(client: GameClient, opts: AutoplayOptions = {}): () => void {
  const rnd = opts.rnd ?? Math.random;
  const choose = opts.choose ?? chooseFromView;
  let busy = false;
  let lastVersion = -1;
  let lastEpoch = -1;
  let minVersion = 0;
  const avoid = new Set<string>();
  let stopped = false;
  const tick = async () => {
    if (stopped || busy || !client.view || client.gameOver) return;
    const v = client.view;
    if (v.epoch !== lastEpoch) {
      lastEpoch = v.epoch;
      minVersion = 0;
    }
    if (v.version < minVersion) return; // our last move is not in this view yet
    if (v.version !== lastVersion) avoid.clear();
    lastVersion = v.version;
    const a = choose(v, rnd, avoid);
    if (!a) return;
    busy = true;
    try {
      const turn = (v.state.turn as { turnNumber: number }).turnNumber;
      const r = await client.act(a, { turn });
      opts.onAct?.(a, r);
      if (r.ok && typeof r.logIndex === "number" && r.logIndex >= 0) minVersion = r.logIndex + 1;
      if (!r.ok) avoid.add(JSON.stringify(a));
    } catch {
      /* disconnected */
    } finally {
      busy = false;
    }
    setImmediate(() => void tick());
  };
  const off = client.on((m) => {
    if (m.t === "view") void tick();
  });
  void tick();
  return () => {
    stopped = true;
    off();
  };
}
