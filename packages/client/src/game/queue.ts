/**
 * The animation queue: the one place batches become pictures, in order, at the
 * player's pace.
 *
 * A source may run ahead (the worker plays the rivals' whole round in milliseconds).
 * The queue holds the batches and plays each one: it announces the batch, runs the
 * animators registered for each of its events in turn, and only then applies the
 * batch's view (the HUD, the Docket, the board's truth). So the screens never show
 * a number before the animation that explains it.
 *
 * Pacing (rivals' batches only; your own actions always play at normal speed):
 *   setPace("normal" | "fast")   the setting ("a setting for fast")
 *   skipToMyTurn()               Space: rivals' batches play instantly until the game
 *                                waits on you again (or ends)
 *
 * Catching up: a screen must not fall behind the table. When the queue is behind (catchUpAt batches waiting behind the
 * one playing, or the next one has waited maxBehindMs: a card held the queue, the room played on), or the page is
 * hidden, the rivals' batches play instantly until it is current again; the player's own batches still play in full.
 */
import type { SeatId } from "@lien/engine";
import type { Batch, SeatView } from "../source/types";
import type { AnimateContext, Animators, Pace } from "./bus";

export interface QueueOptions {
  /** The seat the player plays: its turns and decisions end a skip. */
  seat: SeatId | null;
  animators: Animators;
  /** Apply a batch's view (after its events have played). */
  apply(batch: Batch): void;
  /** A batch is about to play. */
  onStart?(batch: Batch, rival: boolean): void;
  /** Tell the source the page has shown batch `seq` (LocalSource.consumed). */
  consumed?(seq: number): void;
  /** Pacing changed. */
  onPace?(pace: Pace, skipping: boolean): void;
  pace?: Pace;
  /** The duration multiplier at fast pace (default 0.35). */
  fastSpeed?: number;
  /** Longest any one event may hold the queue, ms (default 20 000). */
  maxEventMs?: number;
  /** Rivals' batches play instantly while this many batches wait behind the one playing (default 3; 0: never). */
  catchUpAt?: number;
  /** ...or while the next batch has waited this long, ms (default 5000; 0: never). */
  maxBehindMs?: number;
  /** ...or while nobody can see the page (a hidden tab: its timers crawl, so it would fall minutes behind). */
  hidden?: () => boolean;
  /**
   * Animations are off (game/motion.ts): the player's own batches play without waits (their animators show the end
   * state at once). The rivals' turns keep their beats at the chosen pace, and holding animators (the Gazette, the
   * council's sitting) are untouched.
   */
  still?: () => boolean;
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

export class AnimationQueue {
  private readonly opts: QueueOptions;
  private readonly items: Batch[] = [];
  private running = false;
  private _view: SeatView | null = null;
  private _pace: Pace;
  private _skipping = false;
  private skipWaiters = new Set<() => void>();
  /** Rivals' waits inside a holding animator: Space ends them, catching up does not. */
  private holdWaiters = new Set<() => void>();
  private idleWaiters: Array<() => void> = [];
  /** Bumped by a reset: the batch now playing stops animating. */
  private generation = 0;
  /** Holding animators running now (see Animator.hold). */
  private _holding = 0;
  /** When each waiting batch arrived (performance.now()). */
  private readonly arrived = new WeakMap<Batch, number>();
  private behindTimer: ReturnType<typeof setTimeout> | null = null;
  seat: SeatId | null;

  constructor(opts: QueueOptions) {
    this.opts = opts;
    this.seat = opts.seat;
    this._pace = opts.pace ?? "normal";
  }

  /** The view the screens should show: the last one whose events have played. */
  get view(): SeatView | null {
    return this._view;
  }

  /** Batches waiting (not counting the one playing). */
  get length(): number {
    return this.items.length;
  }

  get busy(): boolean {
    return this.running || this.items.length > 0;
  }

  /** True while a holding animator (one waiting for the player, e.g. the Gazette) has the queue. */
  get holding(): boolean {
    return this._holding > 0;
  }

  get pace(): Pace {
    return this._pace;
  }

  get skipping(): boolean {
    return this._skipping;
  }

  /** True while the queue is behind the source (see QueueOptions.catchUpAt / maxBehindMs): rivals' batches play instantly. */
  get catchingUp(): boolean {
    if (this.opts.hidden?.()) return true;
    const n = this.opts.catchUpAt ?? 3;
    if (n > 0 && this.items.length >= n) return true;
    const ms = this.opts.maxBehindMs ?? 5000;
    const next = this.items[0];
    return ms > 0 && !!next && now() - (this.arrived.get(next) ?? now()) >= ms;
  }

  /** Look again whether the queue is behind (the page was hidden, say): if so the rivals' waits end now. */
  nudge(): void {
    this.checkBehind();
  }

  /** The queue fell behind: end the rivals' waits now (as Space does), and look again when the next batch is due to. */
  private checkBehind(): void {
    if (this.behindTimer) clearTimeout(this.behindTimer);
    this.behindTimer = null;
    if (!this.running) return;
    if (this.catchingUp) {
      this.releaseWaits();
      return;
    }
    const ms = this.opts.maxBehindMs ?? 5000;
    const next = this.items[0];
    if (ms > 0 && next) this.behindTimer = setTimeout(() => this.checkBehind(), Math.max(0, ms - (now() - (this.arrived.get(next) ?? now()))) + 5);
  }

  private releaseWaits(): void {
    const w = [...this.skipWaiters];
    this.skipWaiters.clear();
    for (const r of w) r();
  }

  setPace(p: Pace): void {
    if (p === this._pace) return;
    this._pace = p;
    this.opts.onPace?.(p, this._skipping);
  }

  /** Space: play the rivals' batches instantly until the game waits on this seat again. */
  skipToMyTurn(): void {
    if (this._skipping) return;
    if (!this.busy && this.waitsOnMe(this._view)) return;
    this._skipping = true;
    this.releaseWaits();
    const h = [...this.holdWaiters];
    this.holdWaiters.clear();
    for (const r of h) r();
    this.opts.onPace?.(this._pace, true);
  }

  stopSkipping(): void {
    if (!this._skipping) return;
    this._skipping = false;
    this.opts.onPace?.(this._pace, false);
  }

  push(batch: Batch): void {
    if (batch.reset) {
      // A new game or a load: everything before it is history.
      this.items.length = 0;
      this.generation++;
      this.stopSkipping();
    }
    this.items.push(batch);
    this.arrived.set(batch, now());
    if (!this.running) void this.drain();
    else this.checkBehind();
  }

  /** Resolves when every queued batch has played. */
  idle(): Promise<void> {
    if (!this.busy) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  private isRival(b: Batch): boolean {
    if (b.cause.by === "server") return false;
    if (b.cause.by === "ai") return true;
    return this.seat !== null && b.cause.seat !== null && b.cause.seat !== this.seat;
  }

  private waitsOnMe(v: SeatView | null): boolean {
    if (!v) return false;
    if (v.state.status !== "playing") return true;
    return this.seat !== null && v.waitingOn.includes(this.seat);
  }

  private async drain(): Promise<void> {
    this.running = true;
    try {
      while (this.items.length) {
        const b = this.items.shift()!;
        this.checkBehind();
        const gen = this.generation;
        const rival = this.isRival(b);
        this.opts.onStart?.(b, rival);
        if (!b.reset) await this.play(b, rival, gen);
        if (gen !== this.generation && !b.reset) continue; // superseded by a reset mid-play
        this._view = b.view;
        try {
          this.opts.apply(b);
        } catch (e) {
          console.error("[queue] applying a view failed", e);
        }
        this.opts.consumed?.(b.seq);
        if (this._skipping && this.waitsOnMe(b.view)) this.stopSkipping();
      }
    } finally {
      this.running = false;
      if (this.behindTimer) clearTimeout(this.behindTimer);
      this.behindTimer = null;
      const w = this.idleWaiters;
      this.idleWaiters = [];
      for (const r of w) r();
    }
  }

  private async play(b: Batch, rival: boolean, gen: number): Promise<void> {
    const self = this;
    const fast = this.opts.fastSpeed ?? 0.35;
    const maxMs = this.opts.maxEventMs ?? 20_000;
    // A holding animator (a moment the player reads: the Gazette, the council's sitting) is not cut short by catching
    // up, only by the player's own Space; the batches behind it then catch up.
    let holdRunning = false;
    const instant = () => (rival && (self._skipping || (!holdRunning && self.catchingUp))) || gen !== self.generation;
    const still = () => !!self.opts.still?.();
    const ctx: AnimateContext = {
      batch: b,
      rival,
      get instant() {
        return instant();
      },
      get still() {
        return still();
      },
      get speed() {
        return instant() ? 0 : rival && self._pace === "fast" ? fast : 1;
      },
      wait(ms: number) {
        if (!rival && !holdRunning && still()) return Promise.resolve();
        return self.wait(ms * ctx.speed, instant, rival, holdRunning);
      },
    };
    for (const ev of b.events) {
      if (gen !== this.generation) return;
      for (const fn of this.opts.animators.for(ev)) {
        holdRunning = fn.hold === true;
        let done: Promise<unknown>;
        try {
          done = Promise.resolve(fn(ev, ctx));
        } catch (e) {
          console.error(`[queue] animator for ${ev.type} threw`, e);
          continue;
        }
        // An animator that ignores skipping (or never finishes) cannot hold the game up.
        // (A holding animator, e.g. the Gazette, waits for the player instead: no cap, no release on skip.)
        let timer: ReturnType<typeof setTimeout> | undefined;
        let release: (() => void) | undefined;
        const hold = fn.hold === true;
        const guards: Array<Promise<unknown>> = [done.catch((e) => console.error(`[queue] animator for ${ev.type} failed`, e))];
        if (!hold) guards.push(new Promise<void>((r) => (timer = setTimeout(r, maxMs))));
        if (rival && !hold) guards.push(new Promise<void>((r) => this.skipWaiters.add((release = r))));
        if (hold) this._holding++;
        try {
          await Promise.race(guards);
        } finally {
          if (hold) this._holding--;
        }
        clearTimeout(timer);
        if (release) this.skipWaiters.delete(release);
      }
    }
  }

  /** Wait ms; a rival's wait ends early when skipping starts (or catching up, unless a holding animator waits). */
  private wait(ms: number, instant: () => boolean, skippable: boolean, inHold = false): Promise<void> {
    if (ms <= 0 || instant()) return Promise.resolve();
    return new Promise((resolve) => {
      const set = inHold ? this.holdWaiters : this.skipWaiters;
      const done = () => {
        clearTimeout(t);
        set.delete(done);
        resolve();
      };
      const t = setTimeout(done, ms);
      if (skippable) set.add(done);
    });
  }
}
