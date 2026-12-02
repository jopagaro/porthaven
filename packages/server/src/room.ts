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
import { hashString, isEngineError, makeConfig, mayoralty, type Action, type Engine, type GameConfig, type GameEvent, type GameState, type SeatId } from "@lien/engine";
import { whoMustAct } from "./act";
import { auctionIdOf, bidIn, clerkMs, clockKindOf, normaliseClocks, resolveClocks, timeoutAnswer } from "./clocks";
import { fallbackChooser, seededRandom, type Chooser, type LoadedAi } from "./choosers";
import { crisisCards } from "@lien/engine/src/modules/politics/index";
import { crisisLetter, emptyMailbox, file, markRead, unread, type Mailbox } from "./post";
import { AI_DIFFICULTIES, AI_DIFFICULTY_NAMES, CHECKABLE_ACTIONS, TABLE_MAX, TABLE_MIN } from "./protocol";
import type { ActionCause, AiDifficulty, ClientMsg, ClockInfo, ClockSettings, LobbyInfo, LogEntry, RoomClocks, RoomSettings, SaveFile, SeatInfo, ServerMsg, TableInfo } from "./protocol";
import { emptyPrivacyBook, redactCause, redactEvent, updatePrivacyBook, type PrivacyBook } from "./redact";
import { replaySave, stampRules, stateHash } from "./save";
import { buildView } from "./view";

export { replaySave, stateHash } from "./save";

export interface Peer {
  readonly id: number;
  send(msg: ServerMsg): void;
  room: Room | null;
  seat: SeatId | null;
  name: string;
  /** "each": send this peer a view after every action, right behind its events (see the `prefs` message). */
  views?: "each" | "coalesced";
  /** `${epoch}:${version}` of the last view sent after an action (each-mode peers skip the coalesced flush when current). */
  lastViewKey?: string;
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
  /** The rules edition new games here are dealt under. Default: the current edition (stampRules). */
  rulesVersion?: number;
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
  /** The turn timer handed this seat to the AI (its player is connected but idle); their next action takes it back. */
  idle: boolean;
  /** An AI chair's personality before Begin (a host-chosen table deals them in the lobby); null: dealt at Begin. */
  personality: string | null;
}

/** A running room clock: what clients see, plus its timer and what it is keyed on. */
interface LiveClock {
  info: ClockInfo;
  timer: ReturnType<typeof setTimeout> | null;
  /** For the turn timer: what the seat is being waited on for (a new wait restarts the clock). */
  key: string;
}

/** A queued task that runs this long is logged (it holds every seat's action behind it). */
const SLOW_TASK_MS = 750;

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

  private readonly opts: Required<Omit<RoomOptions, "onAutosave" | "ai" | "rulesVersion">> & { ai: LoadedAi | null; onAutosave: RoomOptions["onAutosave"] | null; rulesVersion: number | undefined };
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
  /** Edition 3: the crisis cards each seat has already been told of (by card id), so each goes to the Post once. */
  private crisisSeen: Partial<Record<SeatId, Set<string>>> = {};

  private queue: Promise<unknown> = Promise.resolve();
  private pumpTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private viewsPending = false;
  private closed = false;
  private rnd: () => number = seededRandom(1);
  /** The AI package's chooser for this room, made at Begin / load with the room's difficulty (null: fallback only). */
  private aiChooser: Chooser | null = null;
  /** The AI personalities in the order this room deals them to AI chairs (shuffled once, so tables vary). */
  private readonly rivalOrder: readonly string[];
  private lastQuarter = 0;
  /** Bumped by load(): clients drop their old view and event log. */
  epoch = 0;
  /** Running clocks by id (auction:<pending>, sealed:<pending>, turn:<seat>). */
  private readonly clocks = new Map<string, LiveClock>();
  private clocksSig = "";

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
      rulesVersion: opts.rulesVersion,
      log: opts.log ?? (() => {}),
    };
    this.rivalOrder = dealRivals(opts.ai?.personalities ?? [], this.settings.seed);
    this.seats = this.rivalsMode ? [] : makeSeats(this.settings.seatCount!);
    this.layoutLobby();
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

  /** A host-chosen table (settings.aiRivals): people join beside the AI rivals the host set. Else an older room of fixed chairs. */
  get rivalsMode(): boolean {
    return this.settings.aiRivals !== undefined;
  }

  lobby(): LobbyInfo {
    const pub = publicSettings(this.settings);
    return {
      room: this.code,
      started: this.started,
      over: this.over,
      // Older clients read the chairs in all from seatCount.
      settings: this.rivalsMode ? { ...pub, seatCount: this.seats.length } : pub,
      seats: this.seats.map((s, i): SeatInfo => {
        const personality = s.claimed ? null : this.config ? (this.config.seats[i]?.personality ?? null) : s.personality;
        return {
          seat: s.seat,
          name: s.name,
          kind: s.claimed ? "human" : "ai",
          claimed: s.claimed,
          connected: s.peers.size > 0,
          controller: s.controller,
          ...(s.idle ? { idle: true } : {}),
          ...(personality ? { personality } : {}),
          ...(this.state?.seats.find((x) => x.id === s.seat)?.status === "bankrupt" ? { bankrupt: true } : {}),
        };
      }),
      table: this.tableInfo(),
    };
  }

  /** The table as it stands (people, AI rivals, what Begin would do). */
  tableInfo(): TableInfo {
    const humans = this.seats.filter((s) => s.claimed).length;
    const chairs = this.seats.length;
    const aiRivals = chairs - humans;
    const bankrupt = (seat: SeatId) => this.state?.seats.find((x) => x.id === seat)?.status === "bankrupt";
    const open = this.state
      ? this.over
        ? 0
        : this.seats.filter((s) => !s.claimed && !bankrupt(s.seat)).length
      : this.rivalsMode
        ? Math.max(0, TABLE_MAX - chairs)
        : aiRivals;
    const refusal = this.state ? null : this.beginRefusal();
    return {
      mode: this.rivalsMode ? "rivals" : "fixed",
      humans,
      aiRivals,
      aiDifficulty: this.settings.aiDifficulty ?? "normal",
      chairs,
      open,
      min: TABLE_MIN,
      max: TABLE_MAX,
      canBegin: !this.state && refusal === null,
      beginRefusal: refusal,
    };
  }

  /** Why Begin would be refused now (null: it would be accepted). */
  private beginRefusal(): string | null {
    if (this.seats.length >= TABLE_MIN) return null;
    const humans = this.seats.filter((s) => s.claimed).length;
    const ai = this.seats.length - humans;
    return `A game needs ${TABLE_MIN} chairs at least; the table has ${humans} in person and ${ai} AI ${ai === 1 ? "rival" : "rivals"}. Seat an AI rival, or wait for a friend to sit down.`;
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
    const table = this.rivalsMode && !this.state;
    let s = this.seats.find((x) => x.seat === seat);
    if (table) {
      // A host-chosen table: sitting down adds a person beside the AI rivals (any free chair id will do).
      if (!SEAT_ORDER.includes(seat)) return peer.send(err("NO_SUCH_SEAT", `there is no chair ${String(seat)}`));
      // (the chair named need not be free: two friends who press "Take a chair" at once both asked for the same open
      // chair, and each is seated in the next one)
      const humans = this.seats.filter((x) => x.claimed).length;
      const ai = this.settings.aiRivals ?? 0;
      if (humans + ai >= TABLE_MAX)
        return peer.send(
          err(
            "TABLE_FULL",
            `The table is full: ${TABLE_MAX} chairs, ${humans} in person and ${ai} AI ${ai === 1 ? "rival" : "rivals"}.${ai > 0 ? " The host can seat fewer AI rivals to make room." : ""}`,
          ),
        );
      s = makeSeat(humans);
      this.seats.splice(humans, 0, s);
    }
    if (!s) return peer.send(err("NO_SUCH_SEAT", `this room has no seat ${String(seat)}`));
    if (s.claimed) return peer.send(err("SEAT_TAKEN", `Chair ${this.seats.indexOf(s) + 1}${s.name ? ` (${s.name})` : ""} is already taken: take an open chair`));
    if (this.state && this.state.seats.find((x) => x.id === seat)?.status === "bankrupt")
      return peer.send(err("SEAT_BANKRUPT", `${s.name || seat} is bankrupt: that chair is out of the game`));
    s.claimed = true;
    s.token = newToken();
    s.name = cleanName(name ?? peer.name) || s.name;
    s.controller = "player";
    s.idle = false;
    s.lastSeq = -1;
    const wasEmpty = !this.anyoneHome();
    this.attach(peer, s);
    if (table) this.layoutLobby();
    peer.send({ t: "seat", room: this.code, seat: s.seat, token: s.token, lastSeq: s.lastSeq });
    this.broadcastLobby();
    this.reconcileClocks([], null, wasEmpty);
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
    s.idle = false;
    this.clearTakeover(s);
    if (this.rivalsMode && !this.state) {
      // A host-chosen table: the chair goes (the AI rivals stay as many as the host set); later people move up.
      this.seats = this.seats.filter((x) => x !== s);
      this.layoutLobby();
    }
    this.broadcastLobby();
    this.reconcileClocks([], null);
    this.schedulePump();
  }

  /**
   * Host only, before Begin: how many AI rivals sit at the table and how they play. An
   * older fixed-chairs room becomes a host-chosen table (its people keep their order).
   */
  setTable(peer: Peer | null, hostToken: string, want: { aiRivals?: unknown; aiDifficulty?: unknown }): void {
    if (hostToken !== this.hostToken) return peer?.send(err("NOT_HOST", "only the host can set the table"));
    if (this.state) return peer?.send(err("ALREADY_STARTED", "the game has started; the table is set"));
    const humans = this.seats.filter((s) => s.claimed).length;
    let rivals = this.settings.aiRivals ?? this.seats.length - humans;
    if (want.aiRivals !== undefined) {
      const n = Number(want.aiRivals);
      if (!Number.isInteger(n) || n < 0 || n > TABLE_MAX)
        return peer?.send(err("BAD_SETTINGS", `the number of AI rivals is a whole number from 0 to ${TABLE_MAX}`));
      rivals = n;
    }
    let level: AiDifficulty = this.settings.aiDifficulty ?? "normal";
    if (want.aiDifficulty !== undefined) {
      const d = difficultyOf(want.aiDifficulty);
      if (!d)
        return peer?.send(err("BAD_SETTINGS", `the AI difficulty is one of ${AI_DIFFICULTIES.map((x) => `${AI_DIFFICULTY_NAMES[x]} (${x})`).join(", ")}`));
      level = d;
    }
    if (humans + rivals > TABLE_MAX)
      return peer?.send(
        err("TABLE_FULL", `${humans} ${humans === 1 ? "person is" : "people are"} seated, so at most ${TABLE_MAX - humans} AI ${TABLE_MAX - humans === 1 ? "rival fits" : "rivals fit"} at a table of ${TABLE_MAX}.`),
      );
    const { seatCount: _legacy, ...rest } = this.settings;
    this.settings = { ...rest, aiRivals: rivals, aiDifficulty: level };
    this.layoutLobby();
    this.touch();
    this.opts.log(`[${this.code}] table: ${humans} in person + ${rivals} AI (${level})`);
    this.broadcastLobby();
  }

  /**
   * A host-chosen table before Begin: the people in s0.. in the order they sat, then the
   * AI rivals' chairs (each with the next personality this room deals). A person who
   * moves chair (someone before them stood up) gets a fresh `seat` frame, same token.
   */
  private layoutLobby(): void {
    if (!this.rivalsMode || this.state) return;
    const humans = this.seats.filter((s) => s.claimed);
    const ai = Math.max(0, Math.min(this.settings.aiRivals ?? 0, TABLE_MAX - humans.length));
    const moved: RoomSeat[] = [];
    const next: RoomSeat[] = humans.map((s, i) => {
      const id = SEAT_ORDER[i]!;
      if (s.seat !== id) {
        s.seat = id;
        for (const p of s.peers) p.seat = id;
        moved.push(s);
      }
      return s;
    });
    for (let k = 0; k < ai; k++) {
      const seat = makeSeat(humans.length + k);
      seat.personality = this.rivalAt(k);
      seat.name = this.rivalName(seat.personality, humans.length + k);
      next.push(seat);
    }
    this.seats = next;
    for (const s of moved) for (const p of s.peers) if (s.token) p.send({ t: "seat", room: this.code, seat: s.seat, token: s.token, lastSeq: s.lastSeq });
  }

  /** The k-th AI chair's personality (no repeats while the AI package has enough). */
  private rivalAt(k: number): string | null {
    return this.rivalOrder.length ? this.rivalOrder[k % this.rivalOrder.length]! : null;
  }

  private rivalName(personality: string | null, index: number): string {
    return (personality && this.opts.ai?.names?.[personality]) || `Magnate ${index + 1}`;
  }

  /** Reconnect with a seat token; resend what was missed since `since`. */
  resume(peer: Peer, token: string, since?: number): void {
    const s = this.seats.find((x) => x.token !== null && x.token === token);
    if (!s) return peer.send(err("BAD_TOKEN", "that seat token is not valid in this room"));
    if (peer.seat && peer.seat !== s.seat) return peer.send(err("ALREADY_SEATED", `you already hold ${peer.seat}`));
    const wasEmpty = !this.anyoneHome();
    this.peers.add(peer);
    peer.room = this;
    this.attach(peer, s);
    this.clearTakeover(s);
    s.controller = "player";
    s.idle = false;
    this.reconcileClocks([], null, wasEmpty);
    peer.send({ t: "seat", room: this.code, seat: s.seat, token: s.token!, lastSeq: s.lastSeq });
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

  /** "I'm back": a seat the turn timer handed to the AI returns to its player. */
  back(peer: Peer): void {
    const s = this.seatOf(peer);
    if (!s) return peer.send(err("NOT_SEATED", "you hold no seat"));
    this.reclaimIdle(s);
  }

  private reclaimIdle(s: RoomSeat): void {
    if (!s.idle) return;
    s.idle = false;
    if (s.peers.size > 0) s.controller = "player";
    this.opts.log(`[${this.code}] ${s.seat} (${s.name}) is back from idle`);
    this.broadcastLobby();
    this.reconcileClocks([], null);
  }

  private attach(peer: Peer, s: RoomSeat): void {
    s.peers.add(peer);
    peer.seat = s.seat;
  }

  /**
   * The seat a connected player holds (claimed by a person, the peer one of its sockets), or null for a spectator. The
   * Notary desk serves only these: the AI plays its chairs inside the room and never asks.
   */
  playerSeat(peer: Peer): SeatId | null {
    const s = this.seatOf(peer);
    return s && s.claimed ? s.seat : null;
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
    this.layoutLobby();
    const refusal = this.beginRefusal();
    if (refusal) return peer?.send(err("TOO_FEW_CHAIRS", refusal));
    const st = this.settings;
    let k = 0;
    const config = stampRules(makeConfig({
      seatCount: this.seats.length,
      seats: this.seats.map((s) => {
        if (s.claimed) return { name: s.name, kind: "human" as const, personality: null };
        const personality = s.personality ?? this.rivalAt(k);
        k++;
        return { name: s.name, kind: "ai" as const, personality };
      }),
      ...(st.instantVictories ? { instantVictories: st.instantVictories } : {}),
      ...(st.rules ? { rules: st.rules } : {}),
      seed: st.seed ?? randomSeed(),
      ...(this.opts.rulesVersion !== undefined ? { rulesVersion: this.opts.rulesVersion } : {}),
    }));
    let result;
    try {
      result = this.opts.engine.start(config);
    } catch (e) {
      return peer?.send(err("BAD_SETTINGS", e instanceof Error ? e.message : String(e)));
    }
    this.installGame(config, result.state, [], result.events);
    this.broadcast({ t: "started", room: this.code });
    this.broadcastLobby();
    this.reconcileClocks(result.events, null);
    this.broadcastEvents(result.events, 0, null);
    this.scheduleViews();
    this.schedulePump();
  }

  private installGame(config: GameConfig, state: GameState, log: LogEntry[], events: GameEvent[]): void {
    this.config = config;
    this.state = state;
    const level = this.settings.aiDifficulty;
    this.aiChooser = this.opts.ai ? this.opts.ai.createChooser(this.opts.engine, level ? { difficulty: level } : undefined) : null;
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
    this.clearClocks();
    // File the post for the events so far.
    for (const s of this.seats) for (const ev of events) {
      const r = redactEvent(ev, s.seat, this.book);
      if (r) file(this.mail[s.seat]!, s.seat, r, state);
    }
    this.crisisSeen = {};
    this.postCrises(state, true);
  }

  /**
   * Rules edition 3 (MAYORALTY §4.2): a crisis that touches a seat opens a card; one that opens off the seat's own turn
   * waits in its Post (the card and its answers are drawn from the seat's view). `quiet`: note the cards open now
   * without filing letters (a game just started or loaded).
   */
  private postCrises(state: GameState, quiet: boolean): void {
    if (!mayoralty(state.config) || state.status !== "playing") return;
    for (const s of this.seats) {
      let cards: ReturnType<typeof crisisCards>;
      try {
        cards = crisisCards(state, s.seat, []);
      } catch (e) {
        this.opts.log(`[${this.code}] crisis cards for ${s.seat} failed: ${String(e)}`);
        continue;
      }
      const seen = (this.crisisSeen[s.seat] ??= new Set<string>());
      const open = new Set(cards.map((c) => c.id));
      for (const c of cards) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        const box = this.mail[s.seat];
        if (quiet || !box || s.seat === state.turn.active) continue;
        file(box, s.seat, crisisLetter(s.seat, c), state);
      }
      for (const id of [...seen]) if (!open.has(id)) seen.delete(id);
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
    this.reclaimIdle(s);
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
    }, `${s.seat} ${action.type}`);
  }

  /**
   * A dry run (`check`): would the engine take this action from the peer's own seat now? Nothing is applied, logged,
   * queued or broadcast, and the seat's idle clock is left alone. Only CHECKABLE_ACTIONS: the answer is the same
   * code and words a proposal of that order would get back, so it tells the seat nothing a proposal would not.
   */
  check(peer: Peer, msg: Extract<ClientMsg, { t: "check" }>): void {
    const id = typeof msg.id === "number" ? msg.id : -1;
    const no = (code: string, message: string) => peer.send({ t: "checked", id, ok: false, code, message, version: this.version });
    if (!this.state) return no("NOT_STARTED", "the game has not started");
    if (this.over) return no("GAME_OVER", "the game is over");
    const s = this.seatOf(peer);
    if (!s) return no("NOT_SEATED", "spectators cannot act; claim a seat first");
    const action = msg.action as Action | undefined;
    if (!action || typeof action !== "object" || typeof (action as { type?: unknown }).type !== "string")
      return no("BAD_ACTION", "action must be an object with a string type");
    if (!CHECKABLE_ACTIONS.includes(action.type)) return no("NOT_CHECKABLE", `${action.type} cannot be checked in advance`);
    const actSeat = (action as { seat?: unknown }).seat;
    if (actSeat === undefined) return no("NO_SEAT", "player actions must name your seat");
    if (actSeat !== s.seat) return no("NOT_YOUR_SEAT", `you hold ${s.seat}, not ${String(actSeat)}`);
    try {
      this.opts.engine.apply(this.state, action);
    } catch (e) {
      if (isEngineError(e)) return no(String(e.code), e.message);
      return no("ENGINE_ERROR", e instanceof Error ? e.message : String(e));
    }
    peer.send({ t: "checked", id, ok: true, version: this.version });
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

  private enqueue<T>(task: () => T | Promise<T>, what = "task"): Promise<T | undefined> {
    const run = this.queue.then(async () => {
      if (this.closed) return undefined;
      const t0 = Date.now();
      try {
        return await task();
      } finally {
        // A task that holds the room's queue this long holds every seat's action behind it: worth a line in the log.
        const ms = Date.now() - t0;
        if (ms >= SLOW_TASK_MS) this.opts.log(`[${this.code}] slow ${what}: ${ms} ms (version ${this.version})`);
      }
    });
    this.queue = run.catch((e) => this.opts.log(`[${this.code}] task failed: ${e instanceof Error ? e.stack ?? e.message : String(e)}`));
    return run;
  }

  /** Wait until every queued action has been applied (tests, saving). */
  idle(): Promise<void> {
    return this.queue.then(() => undefined);
  }

  /** Apply one action now (inside the queue). */
  private applyNow(action: Action, by: "player" | "ai" | "server"): Outcome {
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
    this.postCrises(result.state, false);
    const seat = (action as { seat?: SeatId }).seat ?? null;
    this.reconcileClocks(result.events, by === "player" ? seat : null);
    this.broadcastEvents(result.events, from, { seat, type: action.type, by, logIndex: index });
    this.sendEachViews();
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
      void this.enqueue(() => this.aiStep(), "AI step");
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
      }, "auto-clerk");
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
    const { state, events, config } = replaySave(this.opts.engine, save);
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
    this.installGame(config, state, save.actions.map((e) => ({ ...e })), events);
    this.epoch++;
    for (const s of this.seats) s.idle = false;
    this.broadcast({ t: "loaded", room: this.code, epoch: this.epoch, eventSeq: this.eventSeq });
    this.broadcastLobby();
    this.reconcileClocks([], null);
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
    // An action with no events still gets its frame (empty), so every action has a cause on the wire.
    if (events.length === 0 && cause === null) return;
    for (const p of this.peers) {
      const seat = this.seatOf(p)?.seat ?? null;
      const mine: GameEvent[] = [];
      for (const ev of events) {
        const r = redactEvent(ev, seat, this.book);
        if (r) mine.push(r);
      }
      p.send({ t: "events", from, seq: from + events.length - 1, events: mine, cause: cause ? redactCause(cause, seat, mine.length, events.length) : null });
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
      const key = `${this.epoch}:${this.version}`;
      for (const p of this.peers) if (p.views !== "each" || p.lastViewKey !== key) this.sendView(p);
    });
  }

  /** Each-mode peers get the view after this action right behind its events. */
  private sendEachViews(): void {
    const key = `${this.epoch}:${this.version}`;
    for (const p of this.peers) {
      if (p.views !== "each") continue;
      this.sendView(p);
      p.lastViewKey = key;
    }
  }

  sendView(peer: Peer): void {
    if (!this.state) return;
    const seat = this.seatOf(peer)?.seat ?? null;
    const box = seat ? this.mail[seat] : undefined;
    const view = buildView({
        room: this.code,
        engine: this.opts.engine,
        state: this.state,
        seat,
        version: this.version,
        epoch: this.epoch,
        eventSeq: this.eventSeq,
        book: this.book,
        post: box ? { items: box.items, unread: unread(box) } : null,
      });
    view.clocks = this.clockView();
    peer.send({ t: "view", view });
  }

  // ------------------------------------------------------------------ clocks

  /** The clock settings in force (defaults filled in). */
  get clockSettings(): Required<ClockSettings> {
    return { ...resolveClocks(this.settings.clocks), clerk: clerkMs(this.settings.clocks) };
  }

  /** What clients see of the running clocks. */
  clockView(): RoomClocks {
    return { now: Date.now(), items: [...this.clocks.values()].map((c) => ({ ...c.info, seats: [...c.info.seats] })) };
  }

  private clearClocks(): void {
    for (const c of this.clocks.values()) if (c.timer) clearTimeout(c.timer);
    this.clocks.clear();
  }

  private setClock(id: string, info: Omit<ClockInfo, "id" | "deadline" | "durationMs">, durationMs: number, key: string, onFire: () => void | Promise<void>): void {
    const old = this.clocks.get(id);
    if (old?.timer) clearTimeout(old.timer);
    const c: LiveClock = { info: { id, ...info, deadline: Date.now() + durationMs, durationMs }, timer: null, key };
    c.timer = setTimeout(() => {
      c.timer = null;
      void this.enqueue(async () => {
        if (this.clocks.get(id) !== c || this.closed || !this.state || this.over) return;
        // An empty room is paused: the clock waits (and restarts when someone comes back).
        if (!this.opts.playWhenEmpty && !this.anyoneHome()) return;
        await onFire();
      }, `clock ${id}`);
    }, durationMs);
    this.clocks.set(id, c);
  }

  private dropClock(id: string): void {
    const c = this.clocks.get(id);
    if (!c) return;
    if (c.timer) clearTimeout(c.timer);
    this.clocks.delete(id);
  }

  /**
   * Bring the clocks in line with the state after an action (or a seat change):
   * start a clock for each new timed decision, restart an auction's on a bid, drop the
   * ones whose decision is gone. `actor` is the seat whose player just acted (restarts
   * its turn timer). `restart` re-arms clocks that ran out while the room was empty.
   */
  private reconcileClocks(events: readonly GameEvent[], actor: SeatId | null, restart = false): void {
    const st = this.state;
    if (!st || st.status !== "playing") {
      if (this.clocks.size) {
        this.clearClocks();
        this.broadcastClocks();
      }
      return;
    }
    const cfg = this.clockSettings;
    const live = new Set<string>();
    const now = Date.now();
    for (const p of st.pending) {
      const kind = clockKindOf(p, st.turn.active);
      if (!kind) continue;
      const dur = kind === "auction" ? cfg.auction : kind === "sealed" ? cfg.sealed : cfg.clerk;
      if (dur <= 0) continue;
      const id = `${kind}:${p.id}`;
      live.add(id);
      const auction = auctionIdOf(p);
      // (the clerk's clock answers only for the seats whose turn it is not: the turn timer covers the active seat)
      const humans = p.seats.filter((x) => this.seats.some((s) => s.seat === x && s.claimed) && (kind !== "clerk" || x !== st.turn.active));
      const old = this.clocks.get(id);
      const stale = !!old && (restart && (old.timer === null || old.info.deadline <= now));
      if (!old || stale || (kind === "auction" && bidIn(events, auction))) {
        this.setClock(id, { kind, pending: p.id, auction, seats: humans }, dur, "", () => this.clockRanOut(id, p.id));
      } else {
        old.info.seats = humans;
      }
    }
    // The turn timer: humans the game is waiting on (outside timed decisions).
    if (cfg.turn > 0) {
      const needs = whoMustAct(this.opts.engine, st);
      for (const seat of needs.seats) {
        const s = this.seats.find((x) => x.seat === seat);
        if (!s || !s.claimed || s.controller !== "player" || s.peers.size === 0) continue;
        // Waiting on this seat only for decisions another clock already times? Then no turn timer.
        if (needs.mode === "answer") {
          const mine = st.pending.filter((p) => p.seats.includes(seat));
          if (mine.length > 0 && mine.every((p) => this.clocks.has(`${clockKindOf(p, st.turn.active)}:${p.id}`) && live.has(`${clockKindOf(p, st.turn.active)}:${p.id}`))) continue;
        }
        const id = `turn:${seat}`;
        live.add(id);
        const key = `${this.epoch}:${st.turn.turnNumber}:${needs.mode}:${needs.mode === "answer" ? st.pending.filter((p) => p.seats.includes(seat)).map((p) => p.id).join(",") : ""}`;
        const old = this.clocks.get(id);
        const stale = !!old && restart && (old.timer === null || old.info.deadline <= now);
        if (!old || old.key !== key || actor === seat || stale) {
          this.setClock(id, { kind: "turn", pending: null, auction: null, seats: [seat] }, cfg.turn, key, () => this.turnRanOut(seat, key));
        }
      }
    }
    for (const id of [...this.clocks.keys()]) if (!live.has(id)) this.dropClock(id);
    this.broadcastClocks();
  }

  /** Tell everyone when the set of clocks (or a deadline) changed. */
  private broadcastClocks(): void {
    const items = [...this.clocks.values()].map((c) => c.info);
    const sig = JSON.stringify(items);
    if (sig === this.clocksSig) return;
    this.clocksSig = sig;
    this.broadcast({ t: "clocks", clocks: this.clockView() });
  }

  /** An auction or sealed-bid clock ran out: each human still to answer makes the empty move. */
  private async clockRanOut(id: string, pendingId: string): Promise<void> {
    for (let guard = 0; guard < 16; guard++) {
      const st = this.state;
      const c = this.clocks.get(id);
      if (!st || st.status !== "playing" || !c) return;
      if (c.info.deadline > Date.now() + 5) return; // a bid restarted it meanwhile
      const p = st.pending.find((x) => x.id === pendingId);
      if (!p || p.seats.length === 0) return;
      let moved = false;
      for (const seat of [...p.seats]) {
        const cur = this.state!.pending.find((x) => x.id === pendingId);
        if (!cur || !cur.seats.includes(seat)) continue;
        if (c.info.kind === "clerk" && seat === this.state!.turn.active) continue;
        const s = this.seats.find((x) => x.seat === seat);
        let action = timeoutAnswer(this.opts.engine, this.state!, cur, seat);
        if (!action && cur.kind === "englishAuction" && auctionIdOf(cur)) action = { type: "property/pass", seat, auction: auctionIdOf(cur)! } as Action;
        if (action && this.applyNow(action, "server").ok) {
          moved = true;
          this.opts.log(`[${this.code}] ${c.info.kind} clock ran out: ${action.type} for ${seat}${s ? ` (${s.name})` : ""}`);
        } else if (await this.aiMove(seat, "answer")) {
          moved = true;
          this.opts.log(`[${this.code}] ${c.info.kind} clock ran out: the AI answered for ${seat}`);
        }
        const now = this.clocks.get(id);
        if (!now || now.info.deadline > Date.now() + 5) return; // the decision closed, or a bid restarted the clock
      }
      if (!moved) {
        this.opts.log(`[${this.code}] ${c.info.kind} clock ran out but no move applied for ${p.seats.join(", ")}`);
        return;
      }
    }
  }

  /** The turn timer ran out on `seat`: the AI plays it until its player acts again. */
  private turnRanOut(seat: SeatId, key: string): void {
    const s = this.seats.find((x) => x.seat === seat);
    const c = this.clocks.get(`turn:${seat}`);
    if (!s || !c || c.key !== key || s.controller !== "player" || !s.claimed) return;
    this.dropClock(`turn:${seat}`);
    s.idle = true;
    s.controller = "ai";
    this.opts.log(`[${this.code}] ${seat} (${s.name}) is idle: the AI plays until they are back`);
    this.broadcastLobby();
    this.broadcastClocks();
    this.schedulePump();
  }

  private touch(): void {
    this.lastActivity = Date.now();
  }

  close(): void {
    this.closed = true;
    if (this.pumpTimer) clearTimeout(this.pumpTimer);
    if (this.idleTimer) clearTimeout(this.idleTimer);
    for (const s of this.seats) this.clearTakeover(s);
    this.clearClocks();
    this.pumpTimer = null;
    this.idleTimer = null;
  }
}

// ------------------------------------------------------------------ helpers

function makeSeat(i: number): RoomSeat {
  return {
    seat: SEAT_ORDER[i]!,
    name: `Magnate ${i + 1}`,
    claimed: false,
    token: null,
    peers: new Set<Peer>(),
    controller: "ai" as const,
    takeoverTimer: null,
    lastSeq: -1,
    aiExtra: { turn: 0, count: 0 },
    idle: false,
    personality: null,
  };
}

function makeSeats(n: number): RoomSeat[] {
  return Array.from({ length: n }, (_, i) => makeSeat(i));
}

/** The room's order for dealing AI personalities: shuffled (by the seed when the host fixed one), so tables vary. */
function dealRivals(ids: readonly string[], seed: RoomSettings["seed"]): string[] {
  const out = [...ids];
  const rnd = seededRandom(seed === undefined ? randomSeed() : typeof seed === "number" ? (seed ^ 0x2545f491) >>> 0 : hashString(`rivals:${seed}`));
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** "hard", "Magnate", "MAGNATE" → "hard"; anything else → null. */
export function difficultyOf(v: unknown): AiDifficulty | null {
  if (typeof v !== "string") return null;
  const t = v.trim().toLowerCase();
  for (const d of AI_DIFFICULTIES) if (d === t || AI_DIFFICULTY_NAMES[d].toLowerCase() === t) return d;
  return null;
}

export function normaliseSettings(s: RoomSettings = {}): RoomSettings {
  const out: RoomSettings = {};
  const rivals = s.aiRivals === undefined || s.aiRivals === null ? NaN : Math.trunc(Number(s.aiRivals));
  const level = difficultyOf(s.aiDifficulty);
  if (Number.isFinite(rivals)) {
    // A host-chosen table: the AI count and difficulty; no fixed chairs.
    out.aiRivals = Math.min(TABLE_MAX, Math.max(0, rivals));
    out.aiDifficulty = level ?? "normal";
  } else {
    const n = Math.trunc(Number(s.seatCount ?? 4));
    out.seatCount = Number.isFinite(n) ? Math.min(TABLE_MAX, Math.max(TABLE_MIN, n)) : 4;
    if (level) out.aiDifficulty = level;
  }
  if (Array.isArray(s.instantVictories)) {
    const want = s.instantVictories as unknown[];
    out.instantVictories = (["mayor", "monopolist"] as const).filter((v) => want.includes(v));
  }
  if (s.rules && typeof s.rules === "object") {
    const r = s.rules as Record<string, unknown>;
    const rules: NonNullable<RoomSettings["rules"]> = {};
    for (const k of ["harbourmaster", "bribery", "comeback", "secretObjectives", "fullExchange"] as const) if (typeof r[k] === "boolean") rules[k] = r[k] as boolean;
    if (r.mortgageRule === "classic" || r.mortgageRule === "modern") rules.mortgageRule = r.mortgageRule;
    out.rules = rules;
  }
  if (typeof s.seed === "number" && Number.isInteger(s.seed) && s.seed >= 0 && s.seed <= 0xffffffff) out.seed = s.seed;
  else if (typeof s.seed === "string" && s.seed.length > 0) out.seed = s.seed.slice(0, 64);
  const clocks = normaliseClocks(s.clocks);
  if (clocks) out.clocks = clocks;
  return out;
}

/** Settings as players see them: everything but the seed (seed + log would predict every die). */
export function publicSettings(s: RoomSettings): RoomSettings {
  const { seed: _seed, ...rest } = s;
  return { ...rest, clocks: resolveClocks(s.clocks) };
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
