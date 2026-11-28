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
}

export class AnimationQueue {
  private readonly opts: QueueOptions;
  private readonly items: Batch[] = [];
  private running = false;
  private _view: SeatView | null = null;
  private _pace: Pace;
  private _skipping = false;
  private skipWaiters = new Set<() => void>();
  private idleWaiters: Array<() => void> = [];
  /** Bumped by a reset: the batch now playing stops animating. */
  private generation = 0;
  /** Holding animators running now (see Animator.hold). */
  private _holding = 0;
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
    const w = [...this.skipWaiters];
    this.skipWaiters.clear();
    for (const r of w) r();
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
    if (!this.running) void this.drain();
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
      const w = this.idleWaiters;
      this.idleWaiters = [];
      for (const r of w) r();
    }
  }

  private async play(b: Batch, rival: boolean, gen: number): Promise<void> {
    const self = this;
    const fast = this.opts.fastSpeed ?? 0.35;
    const maxMs = this.opts.maxEventMs ?? 20_000;
    const instant = () => (rival && self._skipping) || gen !== self.generation;
    const ctx: AnimateContext = {
      batch: b,
      rival,
      get instant() {
        return instant();
      },
      get speed() {
        return instant() ? 0 : rival && self._pace === "fast" ? fast : 1;
      },
      wait(ms: number) {
        return self.wait(ms * ctx.speed, instant, rival);
      },
    };
    for (const ev of b.events) {
      if (gen !== this.generation) return;
      for (const fn of this.opts.animators.for(ev)) {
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

  /** Wait ms; a rival's wait ends early when skipping starts. */
  private wait(ms: number, instant: () => boolean, skippable: boolean): Promise<void> {
    if (ms <= 0 || instant()) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(t);
        this.skipWaiters.delete(done);
        resolve();
      };
      const t = setTimeout(done, ms);
      if (skippable) this.skipWaiters.add(done);
    });
  }
}
