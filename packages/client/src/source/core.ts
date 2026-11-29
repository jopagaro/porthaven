/**
 * The local game: the engine, the AI rivals, the action log, and the human seat's
 * view and post. This is what runs inside the Web Worker (worker.ts), and it is plain
 * TypeScript with no DOM and no worker APIs, so the tests drive it in-process.
 *
 * It mirrors the room server (packages/server/src/room.ts) on purpose: the same
 * redaction, the same post, the same view (buildView), the same save file. So a
 * screen cannot tell a LocalSource from a RoomSource.
 *
 *   const core = new LocalCore({ emit: (batch) => ... , onAutosave: (save) => ... });
 *   core.start(spec);            // one reset batch
 *   core.runAi();                // rivals play until a human must act: one batch per action
 *   core.propose(action);        // the human acts: one batch (or a refusal)
 */
import { engine as defaultEngine, isEngineError, type Action, type Engine, type GameEvent, type GameState, type SeatId } from "@lien/engine";
import { createAiDriver, rivalBrain, RIVAL_IDS, type AiDriver, type Brain } from "@lien/ai";
import {
  buildView,
  emptyMailbox,
  emptyPrivacyBook,
  fallbackChooser,
  file,
  markRead,
  redactCause,
  redactEvent,
  replaySave,
  seededRandom,
  stampRules,
  stateHash,
  unread,
  updatePrivacyBook,
  whoMustAct,
  type LogEntry,
  type Mailbox,
  type PrivacyBook,
  type RoomSettings,
  type SeatView,
} from "@lien/server/browser";
import { plainReason, type AiSeats, type Batch, type BatchCause, type LocalSaveFile, type NewGameSpec, type ProposeResult } from "./types";

export interface CoreOptions {
  engine?: Engine;
  /** Called with every batch, in order. */
  emit(batch: Batch): void;
  /** Called with a save at the end of every quarter and at game over. */
  onAutosave?(save: LocalSaveFile): void;
  /** ISO time for `savedAt` (informational only). */
  now?(): string;
}

/** Why runAi() stopped. */
export type AiStop = "human" | "over" | "budget" | "stuck" | "idle";

export class LocalCore {
  readonly engine: Engine;
  private readonly opts: CoreOptions;

  state: GameState | null = null;
  private spec: NewGameSpec | null = null;
  readonly log: LogEntry[] = [];
  private book: PrivacyBook = emptyPrivacyBook();
  private mail: Mailbox = emptyMailbox();
  private driver: AiDriver | null = null;
  private brains: Partial<Record<SeatId, Brain>> = {};
  private humans: SeatId[] = [];
  /** The seat whose view the batches carry (the first human; null if all seats are AI). */
  viewer: SeatId | null = null;
  private epoch = 0;
  private eventSeq = -1;
  private batchSeq = 0;
  private lastQuarter = 0;
  private rnd: () => number = seededRandom(1);

  constructor(opts: CoreOptions) {
    this.engine = opts.engine ?? defaultEngine;
    this.opts = opts;
  }

  // ------------------------------------------------------------------ info

  get started(): boolean {
    return this.state !== null;
  }

  get over(): boolean {
    return this.state?.status === "over";
  }

  /** True when the game is waiting on a human seat (its turn, or a decision it must answer). */
  humanMustAct(): boolean {
    if (!this.state || this.state.status !== "playing") return false;
    const needs = whoMustAct(this.engine, this.state);
    return needs.seats.some((s) => this.humans.includes(s));
  }

  view(): SeatView {
    const st = this.state;
    if (!st) throw new Error("no game");
    return buildView({
      room: this.spec?.room ?? "SOLO",
      engine: this.engine,
      state: st,
      seat: this.viewer,
      version: this.log.length,
      epoch: this.epoch,
      eventSeq: this.eventSeq,
      book: this.book,
      post: this.viewer ? { items: this.mail.items, unread: unread(this.mail) } : null,
    });
  }

  // ------------------------------------------------------------------ start / load

  /** Deal a new game. Emits one reset batch with the opening events. */
  start(spec0: NewGameSpec): Batch {
    // the rules edition the game is played under goes into its config, so its saves replay with these rules later
    const spec = { ...spec0, config: stampRules(spec0.config) };
    const r = this.engine.start(spec.config);
    this.install(spec, r.state, [], r.events);
    return this.send(r.events, { seat: null, by: "server", type: "start", logIndex: -1 }, true);
  }

  /** Replace the game with a save: replays the log, checks the hash (throws if bad). Emits one reset batch. */
  load(save: LocalSaveFile): Batch {
    // an older save may come back under its own rules edition (config.rulesVersion 1): it plays on, and saves, with it
    const { state, events, config } = replaySave(this.engine, save);
    const ai = save.ai ?? defaultAi(save);
    this.install({ config, ai, settings: save.settings ?? {}, room: save.room || "SOLO" }, state, save.actions.map((e) => ({ ...e })), events);
    this.epoch += 1;
    // A loaded game shows where it stands; its history is not replayed on screen.
    return this.send([], { seat: null, by: "server", type: "load", logIndex: -1 }, true);
  }

  private install(spec: NewGameSpec, state: GameState, log: LogEntry[], events: GameEvent[]): void {
    this.spec = { ...spec, ai: { ...spec.ai } };
    this.state = state;
    this.log.length = 0;
    this.log.push(...log);
    this.humans = state.seats.filter((s) => !spec.ai[s.id]).map((s) => s.id);
    this.viewer = this.humans[0] ?? null;
    this.brains = {};
    for (const [seat, p] of Object.entries(spec.ai) as Array<[SeatId, NonNullable<AiSeats[SeatId]>]>) this.brains[seat] = rivalBrain(p.personality, p.difficulty);
    this.driver = createAiDriver(this.engine, this.brains);
    this.book = emptyPrivacyBook();
    updatePrivacyBook(this.book, state);
    this.mail = emptyMailbox();
    if (this.viewer) for (const ev of events) {
      const r = redactEvent(ev, this.viewer, this.book);
      if (r) file(this.mail, this.viewer, r, state);
    }
    this.eventSeq = events.length - 1;
    this.lastQuarter = state.clock.quarter;
    this.rnd = seededRandom((spec.config.seed ^ 0x5bd1e995) >>> 0);
  }

  // ------------------------------------------------------------------ actions

  /** A human proposes an action. Applies it (one batch) or refuses it with the engine's code. */
  propose(action: Action): ProposeResult {
    const st = this.state;
    if (!st) return { ok: false, code: "NOT_STARTED", message: "the game has not started" };
    if (st.status !== "playing") return { ok: false, code: "GAME_OVER", message: "the game is over" };
    if (!action || typeof action !== "object" || typeof (action as { type?: unknown }).type !== "string")
      return { ok: false, code: "BAD_ACTION", message: "action must be an object with a string type" };
    const seat = (action as { seat?: unknown }).seat;
    if (seat === undefined) return { ok: false, code: "NO_SEAT", message: "player actions must name your seat" };
    if (!this.humans.includes(seat as SeatId)) return { ok: false, code: "NOT_YOUR_SEAT", message: `${String(seat)} is not yours to play` };
    let result;
    try {
      result = this.engine.apply(st, action);
    } catch (e) {
      if (isEngineError(e)) return { ok: false, code: String(e.code), message: plainReason(e.message) };
      return { ok: false, code: "ENGINE_ERROR", message: e instanceof Error ? e.message : String(e) };
    }
    this.commit(action, "player", st, result.state, result.events);
    return { ok: true };
  }

  /** A dry run of propose(): the engine's verdict on `action` now. Nothing is applied, logged or emitted. */
  check(action: Action): ProposeResult {
    const st = this.state;
    if (!st) return { ok: false, code: "NOT_STARTED", message: "the game has not started" };
    if (st.status !== "playing") return { ok: false, code: "GAME_OVER", message: "the game is over" };
    if (!action || typeof action !== "object" || typeof (action as { type?: unknown }).type !== "string")
      return { ok: false, code: "BAD_ACTION", message: "action must be an object with a string type" };
    const seat = (action as { seat?: unknown }).seat;
    if (seat === undefined) return { ok: false, code: "NO_SEAT", message: "player actions must name your seat" };
    if (!this.humans.includes(seat as SeatId)) return { ok: false, code: "NOT_YOUR_SEAT", message: `${String(seat)} is not yours to play` };
    try {
      this.engine.apply(st, action);
    } catch (e) {
      if (isEngineError(e)) return { ok: false, code: String(e.code), message: plainReason(e.message) };
      return { ok: false, code: "ENGINE_ERROR", message: e instanceof Error ? e.message : String(e) };
    }
    return { ok: true };
  }

  /** Mark the viewer's post read up to item `upTo`. Emits a view-only batch (no events). */
  markRead(upTo: number): Batch {
    if (!this.state) throw new Error("no game");
    markRead(this.mail, upTo);
    return this.send([], { seat: this.viewer, by: "player", type: "post/read", logIndex: -1 }, false);
  }

  /**
   * Let the rivals play until a human must act or the game ends. One batch per
   * action. `budget` caps the number of actions (the worker runs in slices).
   */
  runAi(budget = Infinity): { steps: number; stop: AiStop } {
    let steps = 0;
    while (steps < budget) {
      const st = this.state;
      if (!st || !this.driver) return { steps, stop: "idle" };
      if (st.status !== "playing") return { steps, stop: "over" };
      const needs = whoMustAct(this.engine, st);
      if (needs.mode === "none") return { steps, stop: "over" };
      const aiSeats = needs.seats.filter((s) => !this.humans.includes(s));
      if (aiSeats.length === 0) return { steps, stop: "human" };
      const r = this.driver.step(st);
      if (r) {
        this.commit(r.action, "ai", st, r.state, r.events);
        steps++;
        continue;
      }
      // The driver found no AI actor (its first pending decision waits on a human) but
      // another decision waits on an AI seat: answer it plainly, as the server does.
      if (needs.seats.some((s) => this.humans.includes(s))) return { steps, stop: "human" };
      if (!this.fallback(aiSeats, needs.mode === "answer" ? "answer" : "turn")) return { steps, stop: "stuck" };
      steps++;
    }
    return { steps, stop: "budget" };
  }

  private fallback(seats: SeatId[], mode: "answer" | "turn"): boolean {
    const st = this.state!;
    for (const seat of seats) {
      const a = fallbackChooser(st, seat, { engine: this.engine, mode, extraThisTurn: 99, rnd: this.rnd });
      const tries: Action[] = [];
      if (a && !(a instanceof Promise)) tries.push(a);
      tries.push(...this.engine.legalActions(st, seat));
      for (const action of tries) {
        try {
          const r = this.engine.apply(st, action);
          this.commit(action, "ai", st, r.state, r.events);
          return true;
        } catch (e) {
          if (!isEngineError(e)) throw e;
        }
      }
    }
    return false;
  }

  /** Record an applied action, file the post, emit its batch, autosave at a quarter end. */
  private commit(action: Action, by: "player" | "ai", before: GameState, after: GameState, events: GameEvent[]): void {
    const index = this.log.length;
    this.state = after;
    this.log.push({ i: index, action, by, turn: before.turn.turnNumber, quarter: before.clock.quarter });
    updatePrivacyBook(this.book, after);
    const seat = (action as { seat?: SeatId }).seat ?? null;
    this.send(events, { seat, by, type: action.type, logIndex: index }, false);
    const q = after.clock.quarter;
    if (q !== this.lastQuarter || after.status === "over") {
      this.lastQuarter = q;
      if (this.opts.onAutosave) this.opts.onAutosave(this.save());
    }
  }

  /** Redact `events` for the viewer, file their post, and emit a batch with the view after them. */
  private send(events: GameEvent[], cause: BatchCause, reset: boolean): Batch {
    const st = this.state!;
    const mine: GameEvent[] = [];
    for (const ev of events) {
      const r = this.viewer ? redactEvent(ev, this.viewer, this.book) : redactEvent(ev, null, this.book);
      if (!r) continue;
      mine.push(r);
      if (this.viewer && !reset) file(this.mail, this.viewer, r, st);
    }
    if (!reset) this.eventSeq += events.length;
    const batch: Batch = { seq: ++this.batchSeq, events: mine, view: this.view(), cause: redactCause(cause, this.viewer, mine.length, events.length) };
    if (reset) batch.reset = true;
    this.opts.emit(batch);
    return batch;
  }

  // ------------------------------------------------------------------ saves

  save(): LocalSaveFile {
    const st = this.state;
    const spec = this.spec;
    if (!st || !spec) throw new Error("the game has not started");
    return {
      format: "lien-ledger-save",
      version: 1,
      room: spec.room ?? "SOLO",
      savedAt: this.opts.now ? this.opts.now() : new Date().toISOString(),
      config: spec.config,
      settings: spec.settings,
      seats: st.seats.map((s) => ({ seat: s.id, name: s.name, claimed: this.humans.includes(s.id) })),
      actions: this.log.map((e) => ({ ...e })),
      stateHash: stateHash(st),
      turn: st.turn.turnNumber,
      quarter: st.clock.quarter,
      ai: { ...spec.ai },
      clock: { quarterOfYear: st.clock.quarterOfYear, year: st.clock.year },
    };
  }

  /** The room settings this game was dealt with. */
  get settings(): RoomSettings {
    return this.spec?.settings ?? {};
  }
}

/** A save without rivals' brains (a LAN save, say): AI seats keep their configured personality at Broker (normal). */
function defaultAi(save: LocalSaveFile): AiSeats {
  const ai: AiSeats = {};
  save.config.seats.forEach((s, i) => {
    const claimed = save.seats?.find((x) => x.seat === `s${i}`)?.claimed;
    if (s.kind === "ai" || claimed === false) {
      const p = RIVAL_IDS.find((id) => id === s.personality) ?? RIVAL_IDS[i % RIVAL_IDS.length]!;
      ai[`s${i}` as SeatId] = { personality: p, difficulty: "normal" };
    }
  });
  return ai;
}
