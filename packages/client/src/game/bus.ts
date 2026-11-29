/**
 * The event bus: how the screens hear about the game and about each other, without
 * importing each other. Plus the animator registry: how a screen claims the engine
 * events it animates.
 *
 * Topics (payloads in BusTopics):
 *   view           the animation queue applied a batch's view (after its events played)
 *   batch          a batch starts playing (before its events animate)
 *   refused        propose() came back refused: the engine's code and plain-words reason
 *   screen:open    a screen was opened (id, arg)        screen:close  a screen was closed
 *   pace           the rivals' pace changed, or skipping started / stopped
 *   saved          a save was written (autosave or manual)
 *   notice         a line for the prompt plate / status (e.g. "Saved", an error)
 */
import type { Action, GameEvent } from "@lien/engine";
import type { Batch, LocalSaveFile, SeatView } from "../source/types";

export type Pace = "normal" | "fast";

export interface BusTopics {
  view: { view: SeatView; batch: Batch | null };
  batch: { batch: Batch; rival: boolean };
  refused: { action: Action; code: string; message: string };
  "screen:open": { id: string; arg?: unknown };
  "screen:close": { id: string; reason?: string };
  pace: { pace: Pace; skipping: boolean };
  saved: { save: LocalSaveFile; auto: boolean };
  notice: { text: string; kind: "info" | "error" };
}

type Handler<T> = (payload: T) => void;

export class Bus {
  private readonly handlers = new Map<string, Set<Handler<never>>>();

  on<K extends keyof BusTopics>(topic: K, fn: Handler<BusTopics[K]>): () => void {
    let set = this.handlers.get(topic);
    if (!set) this.handlers.set(topic, (set = new Set()));
    set.add(fn as Handler<never>);
    return () => set!.delete(fn as Handler<never>);
  }

  emit<K extends keyof BusTopics>(topic: K, payload: BusTopics[K]): void {
    const set = this.handlers.get(topic);
    if (!set) return;
    for (const fn of [...set]) {
      try {
        (fn as Handler<BusTopics[K]>)(payload);
      } catch (e) {
        console.error(`[bus] a ${topic} handler failed`, e);
      }
    }
  }
}

// ------------------------------------------------------------------ animators

/** What an animator gets with each event. */
export interface AnimateContext {
  batch: Batch;
  /** True when the batch is a rival's (an AI seat's) action. */
  rival: boolean;
  /** Duration multiplier: 1 at normal pace, about 0.35 when fast, 0 while skipping. */
  readonly speed: number;
  /** True while the player is skipping to their turn: finish at once, no sound. Can flip to true mid-animation. */
  readonly instant: boolean;
  /**
   * Animations are off (the play setting, game/motion.ts): show the end state at once, with no motion. The player's own
   * waits resolve at once (a rival's keep the pace's beats; a holding animator's are its own).
   */
  readonly still: boolean;
  /** Wait `ms` (scaled by speed); resolves early the moment skipping starts. Use it instead of setTimeout. */
  wait(ms: number): Promise<void>;
}

/**
 * `hold: true` (set by animators.on(match, fn, {hold: true})): the animator holds the queue until it resolves, with
 * no time cap and no release when the player skips. For a moment the player must read and dismiss (the Gazette).
 */
export type Animator = ((event: GameEvent, ctx: AnimateContext) => void | Promise<void>) & { hold?: boolean };
export type EventMatch = string | RegExp | ((event: GameEvent) => boolean);

/**
 * The animator registry. A screen registers what it animates:
 *   animators.on("core/diceRolled", async (ev, ctx) => { ... await ctx.wait(600) ... });
 *   animators.on(/^property\//, ...);
 * For each event of a batch, every matching animator runs in registration order, one
 * after another; the next event waits for them.
 */
export class Animators {
  private readonly list: Array<{ match: EventMatch; fn: Animator }> = [];

  on(match: EventMatch, fn: Animator, opts?: { hold?: boolean }): () => void {
    let f = fn;
    if (opts?.hold) {
      f = (e, c) => fn(e, c);
      f.hold = true;
    }
    const entry = { match, fn: f };
    this.list.push(entry);
    return () => {
      const i = this.list.indexOf(entry);
      if (i >= 0) this.list.splice(i, 1);
    };
  }

  for(event: GameEvent): Animator[] {
    const out: Animator[] = [];
    for (const { match, fn } of this.list) {
      const hit = typeof match === "string" ? event.type === match : match instanceof RegExp ? match.test(event.type) : match(event);
      if (hit) out.push(fn);
    }
    return out;
  }
}
