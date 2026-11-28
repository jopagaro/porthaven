/**
 * The worker side of a LocalSource: messages in, LocalCore, messages out.
 *
 * worker.ts wires this to the Web Worker's `self`; inprocess.ts wires it to a fake
 * worker in the same thread (tests, and pages where module workers are missing).
 *
 * After a start, a load or each human action, the host lets the rivals play in
 * slices (`slice` actions, then it yields to the event loop so a save or a proposal
 * can get in) until a human must act or the game ends. It keeps at most `window`
 * batches ahead of what the page has shown (the page acks with `consumed`), so a
 * long run of rivals' turns (after the human's bankruptcy, say) never floods the page.
 */
import type { Engine } from "@lien/engine";
import { LocalCore } from "./core";
import type { Action } from "@lien/engine";
import type { Batch, LocalSaveFile, NewGameSpec, ProposeResult } from "./types";

/** Page → worker. */
export type ToWorker =
  | { t: "start"; id: number; spec: NewGameSpec }
  | { t: "load"; id: number; save: LocalSaveFile }
  | { t: "propose"; id: number; action: Action }
  /** A dry run of propose (nothing applied). */
  | { t: "check"; id: number; action: Action }
  | { t: "save"; id: number }
  | { t: "markRead"; id: number; upTo: number }
  /** The page has shown every batch up to `seq`. */
  | { t: "consumed"; seq: number };

/** Worker → page. */
export type FromWorker =
  | { t: "batch"; batch: Batch }
  | { t: "reply"; id: number; ok: true; value?: ProposeResult | LocalSaveFile | null }
  | { t: "reply"; id: number; ok: false; error: string }
  | { t: "autosave"; save: LocalSaveFile }
  /** The rivals are done for now: why they stopped. */
  | { t: "idle"; stop: string }
  | { t: "error"; message: string };

export interface HostOptions {
  engine?: Engine;
  /** Run `fn` later (default setTimeout 0). */
  schedule?: (fn: () => void) => void;
  /** AI actions per slice (default 8). */
  slice?: number;
  /** Batches the worker may run ahead of the page; Infinity turns flow control off (default 256). */
  window?: number;
}

export interface Host {
  handle(msg: ToWorker): void;
  readonly core: LocalCore;
}

export function createHost(post: (msg: FromWorker) => void, opts: HostOptions = {}): Host {
  const schedule = opts.schedule ?? ((fn: () => void) => void setTimeout(fn, 0));
  const slice = opts.slice ?? 8;
  const windowSize = opts.window ?? 256;
  let sent = 0;
  let consumed = 0;
  let pumping = false;
  let waitingForPage = false;

  const core = new LocalCore({
    ...(opts.engine ? { engine: opts.engine } : {}),
    emit(batch) {
      sent = batch.seq;
      post({ t: "batch", batch });
    },
    onAutosave(save) {
      post({ t: "autosave", save });
    },
  });

  function pump(): void {
    if (pumping) return;
    pumping = true;
    schedule(step);
  }

  function step(): void {
    pumping = false;
    if (!core.started) return;
    if (sent - consumed >= windowSize) {
      waitingForPage = true;
      return;
    }
    const room = Math.max(1, Math.min(slice, windowSize - (sent - consumed)));
    let r;
    try {
      r = core.runAi(room);
    } catch (e) {
      post({ t: "error", message: `the rivals' play failed: ${e instanceof Error ? e.message : String(e)}` });
      return;
    }
    if (r.stop === "budget") pump();
    else {
      if (r.stop === "stuck") post({ t: "error", message: "no rival has a legal move, and no human is asked to act" });
      post({ t: "idle", stop: r.stop });
    }
  }

  function reply(id: number, fn: () => ProposeResult | LocalSaveFile | null | void): void {
    try {
      const value = fn();
      post(value === undefined ? { t: "reply", id, ok: true } : { t: "reply", id, ok: true, value });
    } catch (e) {
      post({ t: "reply", id, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }

  function handle(msg: ToWorker): void {
    switch (msg.t) {
      case "start":
        reply(msg.id, () => {
          core.start(msg.spec);
          return null;
        });
        pump();
        return;
      case "load":
        reply(msg.id, () => {
          core.load(msg.save);
          return null;
        });
        pump();
        return;
      case "propose": {
        let ok = false;
        reply(msg.id, () => {
          const r = core.propose(msg.action);
          ok = r.ok;
          return r;
        });
        if (ok) pump();
        return;
      }
      case "check":
        reply(msg.id, () => core.check(msg.action));
        return;
      case "save":
        reply(msg.id, () => core.save());
        return;
      case "markRead":
        reply(msg.id, () => {
          core.markRead(msg.upTo);
          return null;
        });
        return;
      case "consumed":
        consumed = Math.max(consumed, msg.seq);
        if (waitingForPage && sent - consumed < windowSize) {
          waitingForPage = false;
          pump();
        }
        return;
    }
  }

  return { handle, core };
}
