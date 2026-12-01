/**
 * The running game on the page: one GameSource, one animation queue, one bus, the
 * screens. play.ts boots it; screens see it only through their ScreenContext.
 *
 *   source batches ──▶ queue (animators play the events) ──▶ view applied ──▶ bus "view" ──▶ screens.onView
 *   screens ──propose──▶ source ──▶ engine (ok: a batch; refused: bus "refused")
 */
import type { Action, DocketItem, SeatId } from "@lien/engine";
import { namedReason, type GameSource, type LocalSaveFile, type ProposeResult, type SeatView } from "../source/types";
import { Animators, Bus } from "./bus";
import { mountDesk, type PanelDesk } from "./kit";
import { instantDesk, setAnimations } from "./motion";
import { AnimationQueue } from "./queue";
import { clearContinue, writeContinue } from "./saves";
import { ScreenHost, type DocketFilter, type ScreenContext, type ScreenId } from "./screens";
import { loadSettings, saveSettings, type PlaySettings } from "./settings";

export interface GameOptions {
  stage: HTMLElement;
  source: GameSource & { consumed?(seq: number): void };
  /** Where Quit goes (default "index.html", the title). */
  titleUrl?: string;
  /** Write the Continue slot when the game waits on the player (default true): a closed window loses nothing. */
  saveEachTurn?: boolean;
  /**
   * Use the solo Continue slot (ll.continue, and title.html's ll.save record) at all. Default: true for a local
   * source, false for a room (a LAN game's saves are the host's own files and the server's autosaves; a room game
   * must never overwrite or clear the player's solo Continue).
   */
  continueSlot?: boolean;
  /** Called by quit() before it leaves the page (a room game: close the socket, forget a finished room). */
  onQuit?: () => void | Promise<void>;
}

export class Game {
  readonly bus = new Bus();
  readonly animators = new Animators();
  readonly queue: AnimationQueue;
  readonly screens: ScreenHost;
  readonly source: GameOptions["source"];
  readonly desk: PanelDesk | null;
  readonly settings: PlaySettings;
  private readonly opts: GameOptions;
  private lastSaveVersion = -1;
  private readonly continueSlot: boolean;

  constructor(opts: GameOptions) {
    this.opts = opts;
    this.source = opts.source;
    this.continueSlot = opts.continueSlot ?? opts.source.kind !== "room";
    this.settings = loadSettings();
    setAnimations(this.settings.animations === "on");
    this.desk = instantDesk(mountDesk(opts.stage));
    const self = this;
    this.queue = new AnimationQueue({
      seat: opts.source.seat,
      animators: this.animators,
      pace: this.settings.pace,
      // animations off (the default): the player's own batches play without waits, the change shown at once
      still: () => this.settings.animations !== "on",
      onStart: (batch, rival) => this.bus.emit("batch", { batch, rival }),
      apply: (batch) => this.bus.emit("view", { view: batch.view, batch }),
      consumed: (seq) => opts.source.consumed?.(seq),
      onPace: (pace, skipping) => this.bus.emit("pace", { pace, skipping }),
      // catching up is for a room, where the table plays on without this window. A solo game's rivals are worked out in
      // the page's own engine ahead of what it shows, so a queue is always waiting: counting it as "behind" put most
      // rivals' tokens straight on their squares. Here every rival's turn plays at the chosen pace (Space still skips).
      ...(opts.source.kind === "local" ? { catchUpAt: 0, maxBehindMs: 0 } : {}),
      // a hidden tab's timers crawl (a background tab, a phone's locked screen): the rivals' turns play instantly
      // there, so the window is current the moment it is looked at again
      hidden: () => typeof document !== "undefined" && document.visibilityState === "hidden",
    });
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => this.queue.nudge());
    const base: Omit<ScreenContext, "id" | "mount"> = {
      stage: opts.stage,
      get seat() {
        return self.queue.seat;
      },
      view: () => this.queue.view,
      docket: (f) => this.docket(f),
      answers: (f) => this.answers(f),
      propose: (a) => this.propose(a),
      check: (a) => this.check(a),
      bus: this.bus,
      animators: this.animators,
      queue: this.queue,
      source: this.source,
      desk: this.desk,
      settings: this.settings,
      setSetting: (k, v) => this.setSetting(k, v),
      open: (id, arg) => this.screens.open(id, arg),
      close: (id, reason) => this.screens.close(id, reason),
      saveGame: () => this.saveGame(),
      quit: () => this.quit(),
    };
    this.screens = new ScreenHost(opts.stage, base);

    this.source.subscribe((b) => {
      if (this.queue.seat === null && b.view.seat) this.queue.seat = b.view.seat;
      this.queue.push(b);
    });
    this.source.onAutosave((save) => this.store(save, true));
    this.source.onError((message) => this.bus.emit("notice", { text: message, kind: "error" }));
    this.bus.on("view", ({ view }) => this.afterView(view));
    addEventListener("keydown", (e) => this.onKey(e), true);
  }

  /** Init the screens. Call after the screen modules have registered. */
  start(): void {
    this.screens.start();
    const v = this.queue.view;
    if (v) this.bus.emit("view", { view: v, batch: null });
  }

  get view(): SeatView | null {
    return this.queue.view;
  }

  docket(filter?: DocketFilter): DocketItem[] {
    const lines = this.queue.view?.docket ?? [];
    if (filter === undefined) return lines;
    if (typeof filter === "string") return lines.filter((d) => d.action.type.startsWith(filter));
    if (filter instanceof RegExp) return lines.filter((d) => filter.test(d.action.type));
    return lines.filter(filter);
  }

  answers(filter?: string | RegExp): Action[] {
    const a = this.queue.view?.answers ?? [];
    if (filter === undefined) return a;
    return a.filter((x) => (typeof filter === "string" ? x.type.startsWith(filter) : filter.test(x.type)));
  }

  async propose(action: Action): Promise<ProposeResult> {
    const r0 = await this.source.propose(action);
    if (r0.ok) return r0;
    // the refusal in the player's words: names, not seat ids
    const seats = (this.queue.view ?? this.source.view)?.state.seats as ReadonlyArray<{ id: string; name: string }> | undefined;
    const r = { ...r0, message: namedReason(r0.message, this.source.seat, seats ?? []) };
    this.bus.emit("refused", { action, code: r.code, message: r.message });
    return r;
  }

  /** A dry run of propose(): the engine's verdict, nothing applied; a refusal in the player's words (no bus "refused"). */
  async check(action: Action): Promise<ProposeResult | null> {
    let r0: ProposeResult | null;
    try {
      r0 = await this.source.check(action);
    } catch {
      return null;
    }
    if (!r0 || r0.ok) return r0;
    const seats = (this.queue.view ?? this.source.view)?.state.seats as ReadonlyArray<{ id: string; name: string }> | undefined;
    return { ...r0, message: namedReason(r0.message, this.source.seat, seats ?? []) };
  }

  setSetting<K extends keyof PlaySettings>(key: K, value: PlaySettings[K]): void {
    this.settings[key] = value;
    saveSettings(this.settings);
    if (key === "pace") this.queue.setPace(value as PlaySettings["pace"]);
    if (key === "animations") setAnimations(value === "on");
  }

  /** True when this window may save the game: always in solo; in a room only the host (the server refuses guests). */
  get canSave(): boolean {
    if (this.source.kind !== "room") return true;
    return !!(this.source as { isHost?: boolean }).isHost;
  }

  /**
   * Solo: write the Continue slot. A room: the host's save is fetched from the server (bus "saved"); a guest has
   * nothing to save, so this resolves quietly (the server keeps the game and autosaves it each quarter).
   */
  async saveGame(): Promise<void> {
    if (!this.canSave) return;
    const save = await this.source.save();
    this.store(save, false);
  }

  async quit(): Promise<void> {
    try {
      if (this.continueSlot && this.source.view?.state.status === "playing") await this.saveGame();
      await this.opts.onQuit?.();
    } catch {
      /* leaving never waits on a save */
    } finally {
      location.href = this.opts.titleUrl ?? "index.html";
    }
  }

  private store(save: LocalSaveFile, auto: boolean): void {
    if (save.actions.length < this.lastSaveVersion) return; // an older save arriving late
    this.lastSaveVersion = save.actions.length;
    const over = this.source.view?.state.status === "over";
    if (!this.continueSlot) {
      this.bus.emit("saved", { save, auto });
      return;
    }
    if (over) clearContinue();
    else if (!writeContinue(save)) this.bus.emit("notice", { text: "Could not write the Continue slot (storage is full or blocked). Export the save instead.", kind: "error" });
    this.bus.emit("saved", { save, auto });
  }

  private afterView(view: SeatView): void {
    if (view.state.status === "over") {
      if (this.continueSlot) clearContinue();
      return;
    }
    // The game waits on the player and nothing is left to play: keep the Continue slot current.
    if (this.continueSlot && (this.opts.saveEachTurn ?? true) && this.queue.length === 0 && view.seat && view.waitingOn.includes(view.seat) && view.version !== this.lastSaveVersion)
      void this.source.save().then((s) => this.store(s, true)).catch(() => {});
  }

  /** Space skips the rivals' turns (when the game is not waiting on you); the action key has it otherwise. */
  private onKey(e: KeyboardEvent): void {
    if (e.key !== " " || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    if (this.queue.holding) return; // a moment the player reads (the Gazette) has Space for itself
    const v = this.queue.view;
    const mine = !!(v && this.queue.seat && v.waitingOn.includes(this.queue.seat));
    if (this.queue.busy || !mine) {
      if (v && v.state.status !== "playing") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.queue.skipToMyTurn();
    }
  }
}

export type { ScreenId, SeatId };
