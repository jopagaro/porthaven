/**
 * A room: one game, its seats, its connected peers and its action log.
 *
 * Everything that changes the game goes through one serial queue per room, so
 * actions from several seats (the simultaneous desk phase: any seat may trade,
 * borrow or lobby while the active seat rolls) are applied one at a time in
 * arrival order. Each is validated by the engine's `apply`; an illegal action is
 * refused and leaves the state untouched. After each action the room sends every
 * peer the events it may see, files their post, and later a fresh redacted view.
 *
 * The room knows nothing about sockets: a Peer is anything with `send`.
 */
import { randomBytes } from "node:crypto";
import { isEngineError, makeConfig, type Action, type Engine, type GameConfig, type GameEvent, type GameState, type SeatId } from "@lien/engine";
import { whoMustAct } from "./act";
import { fallbackChooser, seededRandom, type Chooser, type LoadedAi } from "./choosers";
import { emptyMailbox, file, markRead, unread, type Mailbox } from "./post";
import type { ActionCause, ClientMsg, LobbyInfo, LogEntry, RoomSettings, SaveFile, SeatInfo, ServerMsg } from "./protocol";
import { emptyPrivacyBook, redactEvent, updatePrivacyBook, type PrivacyBook } from "./redact";
import { replaySave, stateHash } from "./save";
import { buildView } from "./view";

export { replaySave, stateHash } from "./save";

export interface Peer {
  readonly id: number;
  send(msg: ServerMsg): void;
  room: Room | null;
  seat: SeatId | null;
  name: string;
}

export interface RoomOptions {
  engine: Engine;
  /** The AI package, if loaded; the fallback plays otherwise. */
  ai: LoadedAi | null;
  /** Pause between AI actions, ms (lets people watch). Default 300. */
  aiDelayMs?: number;
  /** A disconnected player's seat is handed to the AI after this long, ms. Default 120 000 (2 minutes). */
  takeoverMs?: number;
  /** When > 0, the AI makes one move for a connected player who has kept the game waiting this long, ms. */
  idleMs?: number;
  /** Keep playing AI turns while no seated player is connected. Default false (the room pauses). */
  playWhenEmpty?: boolean;
  /** Events kept for reconnecting clients. Default 100 000. */
  maxEventsKept?: number;
  /** Called with a save file at the end of every quarter and at game over. */
  onAutosave?: (room: Room, save: SaveFile) => void;
  log?: (msg: string) => void;
}

interface RoomSeat {
  seat: SeatId;
  name: string;
  claimed: boolean;
  token: string | null;
  peers: Set<Peer>;
  controller: "player" | "ai";
  takeoverTimer: ReturnType<typeof setTimeout> | null;
  /** Highest client `seq` seen from this seat (duplicates are acknowledged, not re-applied). */
  lastSeq: number;
  /** AI desk actions taken this turn: { turn, count }. */
  aiExtra: { turn: number; count: number };
}

export const SEAT_ORDER: readonly SeatId[] = ["s0", "s1", "s2", "s3", "s4", "s5", "s6", "s7"];

export function newToken(): string {
  return randomBytes(18).toString("base64url");
}

type Outcome = { ok: true; index: number } | { ok: false; code: string; message: string };

export class Room {
  readonly code: string;
  readonly hostToken: string;
  settings: RoomSettings;
  readonly createdAt = Date.now();
  lastActivity = Date.now();

  private readonly opts: Required<Omit<RoomOptions, "onAutosave" | "ai">> & { ai: LoadedAi | null; onAutosave: RoomOptions["onAutosave"] | null };
  private seats: RoomSeat[];
  private readonly peers = new Set<Peer>();

  config: GameConfig | null = null;
  state: GameState | null = null;
  readonly log: LogEntry[] = [];
  /** Raw (unredacted) engine events; events[k] has seq eventBase + k. */
  private events: GameEvent[] = [];
  private eventBase = 0;
  private book: PrivacyBook = emptyPrivacyBook();
  private mail: Partial<Record<SeatId, Mailbox>> = {};

  private queue: Promise<unknown> = Promise.resolve();
  private pumpTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private viewsPending = false;
  private closed = false;
  private rnd: () => number = seededRandom(1);
  /** The AI package's chooser for this room (null: fallback only). */
  private readonly aiChooser: Chooser | null;
  private lastQuarter = 0;
  /** Bumped by load(): clients drop their old view and event log. */
  epoch = 0;

  constructor(code: string, settings: RoomSettings, opts: RoomOptions) {
    this.code = code;
    this.hostToken = newToken();
    this.settings = normaliseSettings(settings);
    this.opts = {
      engine: opts.engine,
      ai: opts.ai,
      aiDelayMs: opts.aiDelayMs ?? 300,
      takeoverMs: opts.takeoverMs ?? 120_000,
      idleMs: opts.idleMs ?? 0,
      playWhenEmpty: opts.playWhenEmpty ?? false,
      maxEventsKept: opts.maxEventsKept ?? 100_000,
      onAutosave: opts.onAutosave ?? null,
      log: opts.log ?? (() => {}),
    };
    this.seats = makeSeats(this.settings.seatCount!);
    this.aiChooser = opts.ai ? opts.ai.createChooser(opts.engine) : null;
  }

  // ------------------------------------------------------------------ info

  get started(): boolean {
    return this.state !== null;
  }

  get over(): boolean {
    return this.state?.status === "over";
  }

  get version(): number {
    return this.log.length;
  }

  get eventSeq(): number {
    return this.eventBase + this.events.length - 1;
  }

  get peerCount(): number {
    return this.peers.size;
  }

  lobby(): LobbyInfo {
    return {
      room: this.code,
      started: this.started,
      over: this.over,
      settings: this.settings,
      seats: this.seats.map((s): SeatInfo => ({
        seat: s.seat,
        name: s.name,
        kind: s.claimed ? "human" : "ai",
        claimed: s.claimed,
        connected: s.peers.size > 0,
        controller: s.controller,
      })),
    };
  }

  seatInfo(seat: SeatId): SeatInfo | null {
    return this.lobby().seats.find((s) => s.seat === seat) ?? null;
  }

  // ------------------------------------------------------------------ membership

  /** Enter as a spectator. */
  join(peer: Peer): void {
    this.peers.add(peer);
    peer.room = this;
    peer.seat = null;
    this.touch();
    peer.send({ t: "joined", room: this.code, lobby: this.lobby() });
    if (this.state) this.sendView(peer);
  }

  claim(peer: Peer, seat: SeatId, name?: string): void {
    if (peer.room !== this) return peer.send(err("NOT_IN_ROOM", "join the room first"));
    if (peer.seat) return peer.send(err("ALREADY_SEATED", `you already hold ${peer.seat}; leave it first`));
    const s = this.seats.find((x) => x.seat === seat);
    if (!s) return peer.send(err("NO_SUCH_SEAT", `this room has no seat ${String(seat)}`));
    if (s.claimed) return peer.send(err("SEAT_TAKEN", `${seat} is already claimed`));
    if (this.state && this.state.seats.find((x) => x.id === seat)?.status === "bankrupt")
      return peer.send(err("SEAT_BANKRUPT", `${seat} is bankrupt`));
    s.claimed = true;
    s.token = newToken();
    s.name = cleanName(name ?? peer.name) || s.name;
    s.controller = "player";
    s.lastSeq = -1;
    this.attach(peer, s);
    peer.send({ t: "seat", room: this.code, seat, token: s.token });
    this.broadcastLobby();
    if (this.state) this.sendView(peer);
    this.schedulePump();
  }

  /** Give the seat back to the AI (the token stops working). */
  leave(peer: Peer): void {
    const s = this.seatOf(peer);
    if (!s) return peer.send(err("NOT_SEATED", "you hold no seat"));
    for (const p of s.peers) p.seat = null;
    s.peers.clear();
    s.claimed = false;
    s.token = null;
    s.controller = "ai";
    this.clearTakeover(s);
    this.broadcastLobby();
    this.schedulePump();
  }

  /** Reconnect with a seat token; resend what was missed since `since`. */
  resume(peer: Peer, token: string, since?: number): void {
    const s = this.seats.find((x) => x.token !== null && x.token === token);
    if (!s) return peer.send(err("BAD_TOKEN", "that seat token is not valid in this room"));
    if (peer.seat && peer.seat !== s.seat) return peer.send(err("ALREADY_SEATED", `you already hold ${peer.seat}`));
    this.peers.add(peer);
    peer.room = this;
    this.attach(peer, s);
    this.clearTakeover(s);
    s.controller = "player";
    peer.send({ t: "seat", room: this.code, seat: s.seat, token: s.token! });
    peer.send({ t: "joined", room: this.code, lobby: this.lobby() });
    if (this.state) {
      if (typeof since === "number") this.sendEventsSince(peer, since);
      this.sendView(peer);
      if (this.over && this.state.result) peer.send({ t: "gameOver", result: this.state.result });
    }
    this.broadcastLobby();
    this.schedulePump();
  }

  /** A peer's connection closed. */
  detach(peer: Peer): void {
    this.peers.delete(peer);
    const s = this.seatOf(peer);
    peer.room = null;
    peer.seat = null;
    if (!s) return;
    s.peers.delete(peer);
    if (s.peers.size === 0 && s.claimed) {
      if (this.state && !this.over) {
        this.clearTakeover(s);
        const take = () => {
          s.takeoverTimer = null;
          if (s.peers.size > 0 || !s.claimed) return;
          s.controller = "ai";
          this.opts.log(`[${this.code}] ${s.seat} (${s.name}) is away: the AI takes over`);
          this.broadcastLobby();
          this.schedulePump();
        };
        if (this.opts.takeoverMs <= 0) take();
        else s.takeoverTimer = setTimeout(take, this.opts.takeoverMs);
      }
    }
    this.broadcastLobby();
  }

  private attach(peer: Peer, s: RoomSeat): void {
    s.peers.add(peer);
    peer.seat = s.seat;
  }

  private seatOf(peer: Peer): RoomSeat | null {
    if (!peer.seat) return null;
    return this.seats.find((x) => x.seat === peer.seat && x.peers.has(peer)) ?? null;
  }

  private clearTakeover(s: RoomSeat): void {
    if (s.takeoverTimer) clearTimeout(s.takeoverTimer);
    s.takeoverTimer = null;
  }

  // ------------------------------------------------------------------ game start

  start(peer: Peer | null, hostToken: string): void {
    if (hostToken !== this.hostToken) return peer?.send(err("NOT_HOST", "only the host can start the game"));
    if (this.state) return peer?.send(err("ALREADY_STARTED", "the game has started"));
    const st = this.settings;
    const config = makeConfig({
      seatCount: this.seats.length,
      seats: this.seats.map((s, i) => {
        const pers = this.opts.ai?.personalities ?? [];
        return {
          name: s.name,
          kind: s.claimed ? ("human" as const) : ("ai" as const),
          personality: !s.claimed && pers.length ? pers[i % pers.length]! : null,
        };
      }),
      ...(st.instantVictories ? { instantVictories: st.instantVictories } : {}),
      ...(st.rules ? { rules: st.rules } : {}),
      seed: st.seed ?? randomSeed(),
    });
    let result;
    try {
      result = this.opts.engine.start(config);
    } catch (e) {
      return peer?.send(err("BAD_SETTINGS", e instanceof Error ? e.message : String(e)));
    }
    this.installGame(config, result.state, [], result.events);
    this.broadcast({ t: "started", room: this.code });
    this.broadcastLobby();
    this.broadcastEvents(result.events, 0, null);
    this.scheduleViews();
    this.schedulePump();
  }

  private installGame(config: GameConfig, state: GameState, log: LogEntry[], events: GameEvent[]): void {
    this.config = config;
    this.state = state;
    this.log.length = 0;
    this.log.push(...log);
    this.events = [...events];
    this.eventBase = 0;
    this.book = emptyPrivacyBook();
    updatePrivacyBook(this.book, state);
    this.mail = {};
    for (const s of this.seats) this.mail[s.seat] = emptyMailbox();
    this.rnd = seededRandom((config.seed ^ 0x5bd1e995) >>> 0);
    this.lastQuarter = state.clock.quarter;
    // File the post for the events so far.
    for (const s of this.seats) for (const ev of events) {
      const r = redactEvent(ev, s.seat, this.book);
      if (r) file(this.mail[s.seat]!, s.seat, r, state);
    }
  }

  // ------------------------------------------------------------------ actions

  /** A client proposes an action. Checks the seat, then queues it behind any action in progress. */
  submit(peer: Peer, msg: Extract<ClientMsg, { t: "action" }>): void {
    const seq = typeof msg.seq === "number" ? msg.seq : null;
    const reject = (code: string, message: string) => peer.send({ t: "reject", seq, code, message, version: this.version });
    if (!this.state) return reject("NOT_STARTED", "the game has not started");
    if (this.over) return reject("GAME_OVER", "the game is over");
    const s = this.seatOf(peer);
    if (!s) return reject("NOT_SEATED", "spectators cannot act; claim a seat first");
    const action = msg.action as Action | undefined;
    if (!action || typeof action !== "object" || typeof (action as { type?: unknown }).type !== "string")
      return reject("BAD_ACTION", "action must be an object with a string type");
    const actSeat = (action as { seat?: unknown }).seat;
    if (actSeat === undefined) return reject("NO_SEAT", "player actions must name your seat");
    if (actSeat !== s.seat) return reject("NOT_YOUR_SEAT", `you hold ${s.seat}, not ${String(actSeat)}`);
    if (seq !== null) {
      if (seq <= s.lastSeq) return peer.send({ t: "ack", seq, logIndex: -1, duplicate: true });
      s.lastSeq = seq;
    }
    this.touch();
    void this.enqueue(() => {
      const st = this.state;
      if (!st) return reject("NOT_STARTED", "the game has not started");
      // A roll or end-turn proposed from an older turn is refused (it was meant for a turn that is gone).
      if (typeof msg.turn === "number" && action.type.startsWith("core/") && msg.turn !== st.turn.turnNumber)
        return reject("STALE_TURN", `that was for turn ${msg.turn}; it is now turn ${st.turn.turnNumber}`);
      const out = this.applyNow(action, "player");
      if (out.ok) peer.send({ t: "ack", seq, logIndex: out.index });
      else reject(out.code, out.message);
    });
  }

  markRead(peer: Peer, upTo: number): void {
    const s = this.seatOf(peer);
    if (!s) return peer.send(err("NOT_SEATED", "spectators have no post"));
    const box = this.mail[s.seat];
    if (box && typeof upTo === "number") markRead(box, upTo);
    this.sendView(peer);
  }

  sync(peer: Peer, since?: number): void {
    if (!this.state) return peer.send({ t: "lobby", lobby: this.lobby() });
    if (typeof since === "number") this.sendEventsSince(peer, since);
    this.sendView(peer);
  }

  private enqueue<T>(task: () => T | Promise<T>): Promise<T | undefined> {
    const run = this.queue.then(() => (this.closed ? undefined : task()));
    this.queue = run.catch((e) => this.opts.log(`[${this.code}] task failed: ${e instanceof Error ? e.stack ?? e.message : String(e)}`));
    return run;
  }

  /** Wait until every queued action has been applied (tests, saving). */
  idle(): Promise<void> {
    return this.queue.then(() => undefined);
  }

  /** Apply one action now (inside the queue). */
  private applyNow(action: Action, by: "player" | "ai"): Outcome {
    const st = this.state!;
    let result;
    try {
      result = this.opts.engine.apply(st, action);
    } catch (e) {
      if (isEngineError(e)) return { ok: false, code: String(e.code), message: e.message };
      return { ok: false, code: "ENGINE_ERROR", message: e instanceof Error ? e.message : String(e) };
    }
    const index = this.log.length;
    this.state = result.state;
    this.log.push({ i: index, action, by, turn: st.turn.turnNumber, quarter: st.clock.quarter });
    updatePrivacyBook(this.book, result.state);
    const from = this.eventBase + this.events.length;
    this.events.push(...result.events);
    if (this.events.length > this.opts.maxEventsKept) {
      const drop = this.events.length - this.opts.maxEventsKept;
      this.events.splice(0, drop);
      this.eventBase += drop;
    }
    for (const s of this.seats) {
      const box = this.mail[s.seat];
      if (!box) continue;
      for (const ev of result.events) {
        const r = redactEvent(ev, s.seat, this.book);
        if (r) file(box, s.seat, r, result.state);
      }
    }
    const seat = (action as { seat?: SeatId }).seat ?? null;
    this.broadcastEvents(result.events, from, { seat, type: action.type, by, logIndex: index });
    this.scheduleViews();
    const q = result.state.clock.quarter;
    if (q !== this.lastQuarter || result.state.status === "over") {
      this.lastQuarter = q;
      if (this.opts.onAutosave) {
        try {
          this.opts.onAutosave(this, this.save());
        } catch (e) {
          this.opts.log(`[${this.code}] autosave failed: ${String(e)}`);
        }
      }
    }
    if (result.state.status === "over" && result.state.result) {
      this.broadcast({ t: "gameOver", result: result.state.result });
      this.broadcastLobby();
    }
    this.schedulePump();
    return { ok: true, index };
  }

  // ------------------------------------------------------------------ the AI

  private aiControls(seat: SeatId): boolean {
    const s = this.seats.find((x) => x.seat === seat);
    return !s || s.controller === "ai";
  }

  private anyoneHome(): boolean {
    return this.seats.some((s) => s.claimed && s.peers.size > 0);
  }

  private schedulePump(): void {
    if (this.closed || !this.state || this.over || this.pumpTimer) return;
    this.pumpTimer = setTimeout(() => {
      this.pumpTimer = null;
      void this.enqueue(() => this.aiStep());
    }, this.opts.aiDelayMs);
  }

  /** One AI move, if the game is waiting on a seat the AI plays. */
  private async aiStep(): Promise<void> {
    const st = this.state;
    if (!st || st.status !== "playing") return;
    if (!this.opts.playWhenEmpty && !this.anyoneHome()) return; // paused until someone comes back
    const needs = whoMustAct(this.opts.engine, st);
    const mine = needs.seats.filter((s) => this.aiControls(s));
    if (mine.length === 0) {
      this.armIdle(needs.seats);
      return;
    }
    for (const seat of mine) if (await this.aiMove(seat, needs.mode === "answer" ? "answer" : "turn")) return;
    this.opts.log(`[${this.code}] the AI found no move for ${mine.join(", ")} (waiting on ${needs.mode})`);
  }

  /** Let the AI make one move for `seat`. True if an action was applied. */
  private async aiMove(seat: SeatId, mode: "answer" | "turn"): Promise<boolean> {
    const s = this.seats.find((x) => x.seat === seat);
    const st = this.state!;
    if (s && s.aiExtra.turn !== st.turn.turnNumber) s.aiExtra = { turn: st.turn.turnNumber, count: 0 };
    const ctx = { engine: this.opts.engine, mode, extraThisTurn: s?.aiExtra.count ?? 0, rnd: this.rnd };
    const choosers: Chooser[] = this.aiChooser ? [this.aiChooser, fallbackChooser, fallbackChooser] : [fallbackChooser, fallbackChooser];
    for (const choose of choosers) {
      let action: Action | null = null;
      try {
        action = await choose(this.state!, seat, ctx);
      } catch (e) {
        this.opts.log(`[${this.code}] AI chooser threw for ${seat}: ${String(e)}`);
      }
      if (!action) continue;
      if ((action as { seat?: unknown }).seat !== undefined && (action as { seat?: unknown }).seat !== seat) continue;
      const out = this.applyNow(action, "ai");
      if (out.ok) {
        if (s && mode === "turn" && !action.type.startsWith("core/")) s.aiExtra.count++;
        return true;
      }
    }
    // Last resort: a core move or any answer the Docket lists.
    const legal = this.opts.engine.legalActions(this.state!, seat);
    const core = legal.filter((a) => a.type.startsWith("core/"));
    for (const a of [...core.filter((x) => x.type === "core/roll"), ...core, ...legal]) {
      if (this.applyNow(a, "ai").ok) return true;
    }
    return false;
  }

  /** The auto-clerk: a connected player who keeps the game waiting longer than idleMs gets one AI move. */
  private armIdle(waitingOn: SeatId[]): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    if (this.opts.idleMs <= 0 || waitingOn.length === 0) return;
    const version = this.version;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      void this.enqueue(async () => {
        if (this.version !== version || !this.state || this.over) return;
        const needs = whoMustAct(this.opts.engine, this.state);
        for (const seat of needs.seats) if (await this.aiMove(seat, needs.mode === "answer" ? "answer" : "turn")) return;
      });
    }, this.opts.idleMs);
  }

  // ------------------------------------------------------------------ save / load

  save(): SaveFile {
    if (!this.state || !this.config) throw new Error("the game has not started");
    return {
      format: "lien-ledger-save",
      version: 1,
      room: this.code,
      savedAt: new Date().toISOString(),
      config: this.config,
      settings: this.settings,
      seats: this.seats.map((s) => ({ seat: s.seat, name: s.name, claimed: s.claimed })),
      actions: this.log.map((e) => ({ ...e })),
      stateHash: stateHash(this.state),
      turn: this.state.turn.turnNumber,
      quarter: this.state.clock.quarter,
    };
  }

  /**
   * Replace this room's game with a save (replayed through the engine and checked
   * against its hash). Players keep their seats by seat id; seats the save had
   * claimed but nobody holds now are open to claim and played by the AI meanwhile.
   */
  load(save: SaveFile): void {
    const { state, events } = replaySave(this.opts.engine, save);
    this.settings = normaliseSettings({ ...save.settings, seatCount: save.config.seats.length });
    const old = this.seats;
    this.seats = makeSeats(save.config.seats.length);
    for (const s of this.seats) {
      const prev = old.find((o) => o.seat === s.seat);
      const saved = save.seats.find((x) => x.seat === s.seat);
      if (prev && prev.claimed) {
        Object.assign(s, { name: prev.name, claimed: true, token: prev.token, peers: prev.peers, controller: prev.controller, lastSeq: prev.lastSeq });
        this.clearTakeover(prev);
      } else if (saved) s.name = saved.name;
    }
    for (const o of old) if (!this.seats.some((s) => s.seat === o.seat)) for (const p of o.peers) p.seat = null;
    // Seats whose holders are away go to the AI at once (they can resume with their token).
    for (const s of this.seats) if (s.claimed && s.peers.size === 0) s.controller = "ai";
    this.installGame(save.config, state, save.actions.map((e) => ({ ...e })), events);
    this.epoch++;
    this.broadcast({ t: "loaded", room: this.code, epoch: this.epoch, eventSeq: this.eventSeq });
    this.broadcastLobby();
    this.scheduleViews();
    this.schedulePump();
  }

  // ------------------------------------------------------------------ sending

  private broadcast(msg: ServerMsg): void {
    for (const p of this.peers) p.send(msg);
  }

  broadcastLobby(): void {
    this.broadcast({ t: "lobby", lobby: this.lobby() });
  }

  private broadcastEvents(events: GameEvent[], from: number, cause: ActionCause | null): void {
    if (events.length === 0) return;
    for (const p of this.peers) {
      const seat = this.seatOf(p)?.seat ?? null;
      const mine: GameEvent[] = [];
      for (const ev of events) {
        const r = redactEvent(ev, seat, this.book);
        if (r) mine.push(r);
      }
      p.send({ t: "events", from, seq: from + events.length - 1, events: mine, cause });
    }
  }

  private sendEventsSince(peer: Peer, since: number): void {
    const seat = this.seatOf(peer)?.seat ?? null;
    const start = Math.max(since + 1, this.eventBase);
    const CHUNK = 500;
    for (let i = start; i <= this.eventSeq; i += CHUNK) {
      const slice = this.events.slice(i - this.eventBase, i - this.eventBase + CHUNK);
      const mine = slice.map((ev) => redactEvent(ev, seat, this.book)).filter((e): e is GameEvent => e !== null);
      peer.send({ t: "events", from: i, seq: i + slice.length - 1, events: mine, cause: null });
    }
  }

  private scheduleViews(): void {
    if (this.viewsPending) return;
    this.viewsPending = true;
    setImmediate(() => {
      this.viewsPending = false;
      for (const p of this.peers) this.sendView(p);
    });
  }

  sendView(peer: Peer): void {
    if (!this.state) return;
    const seat = this.seatOf(peer)?.seat ?? null;
    const box = seat ? this.mail[seat] : undefined;
    peer.send({
      t: "view",
      view: buildView({
        room: this.code,
        engine: this.opts.engine,
        state: this.state,
        seat,
        version: this.version,
        epoch: this.epoch,
        eventSeq: this.eventSeq,
        book: this.book,
        post: box ? { items: box.items, unread: unread(box) } : null,
      }),
    });
  }

  private touch(): void {
    this.lastActivity = Date.now();
  }

  close(): void {
    this.closed = true;
    if (this.pumpTimer) clearTimeout(this.pumpTimer);
    if (this.idleTimer) clearTimeout(this.idleTimer);
    for (const s of this.seats) this.clearTakeover(s);
    this.pumpTimer = null;
    this.idleTimer = null;
  }
}

// ------------------------------------------------------------------ helpers

function makeSeats(n: number): RoomSeat[] {
  return Array.from({ length: n }, (_, i) => ({
    seat: SEAT_ORDER[i]!,
    name: `Magnate ${i + 1}`,
    claimed: false,
    token: null,
    peers: new Set<Peer>(),
    controller: "ai" as const,
    takeoverTimer: null,
    lastSeq: -1,
    aiExtra: { turn: 0, count: 0 },
  }));
}

export function normaliseSettings(s: RoomSettings = {}): RoomSettings {
  const n = Math.trunc(Number(s.seatCount ?? 4));
  const out: RoomSettings = { seatCount: Number.isFinite(n) ? Math.min(8, Math.max(2, n)) : 4 };
  if (Array.isArray(s.instantVictories)) {
    const want = s.instantVictories as unknown[];
    out.instantVictories = (["mayor", "monopolist"] as const).filter((v) => want.includes(v));
  }
  if (s.rules && typeof s.rules === "object") {
    const r = s.rules as Record<string, unknown>;
    const rules: NonNullable<RoomSettings["rules"]> = {};
    for (const k of ["harbourmaster", "bribery", "comeback", "secretObjectives"] as const) if (typeof r[k] === "boolean") rules[k] = r[k] as boolean;
    if (r.mortgageRule === "classic" || r.mortgageRule === "modern") rules.mortgageRule = r.mortgageRule;
    out.rules = rules;
  }
  if (typeof s.seed === "number" && Number.isInteger(s.seed) && s.seed >= 0 && s.seed <= 0xffffffff) out.seed = s.seed;
  else if (typeof s.seed === "string" && s.seed.length > 0) out.seed = s.seed.slice(0, 64);
  return out;
}

function randomSeed(): number {
  return randomBytes(4).readUInt32LE(0);
}

export function cleanName(name: unknown): string {
  return typeof name === "string" ? name.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 32) : "";
}

function err(code: string, message: string): ServerMsg {
  return { t: "error", code, message };
}
