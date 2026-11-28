/**
 * LocalSource: a solo (or hot-seat) game whose engine and AI rivals run in a Web
 * Worker in this page. See types.ts for the GameSource contract and host.ts for the
 * worker side.
 *
 *   const source = new LocalSource();          // starts the worker
 *   await source.start(newGameSpec);           // or: await source.load(saveFile)
 *   source.subscribe((batch) => queue.push(batch));
 *   await source.propose({ type: "core/roll", seat: "s0" });
 */
import type { Action } from "@lien/engine";
import type { SeatView } from "@lien/server/browser";
import type { FromWorker, ToWorker } from "./host";
import type { Batch, GameSource, LocalSaveFile, NewGameSpec, ProposeResult, SourceStatus } from "./types";

/** The part of a Worker that LocalSource uses (a real Worker, or inprocess.ts's fake). */
export interface WorkerLike {
  postMessage(msg: unknown): void;
  onmessage: ((ev: { data: unknown }) => void) | null;
  terminate(): void;
}

export interface LocalSourceOptions {
  /** Supply a worker (tests: inProcessWorker()). Default: the module worker in worker.ts. */
  worker?: WorkerLike;
  /**
   * When true, the page reports what it has shown with consumed(seq) (the animation
   * queue does this), and the worker keeps a bounded lead. When false (default), every
   * batch counts as shown on arrival.
   */
  paced?: boolean;
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

export function defaultWorker(): WorkerLike {
  return new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "lien-ledger-engine" }) as unknown as WorkerLike;
}

export class LocalSource implements GameSource {
  readonly kind = "local" as const;
  private readonly worker: WorkerLike;
  private readonly paced: boolean;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly subs = new Set<(b: Batch) => void>();
  private readonly autosaves = new Set<(s: LocalSaveFile) => void>();
  private readonly errors = new Set<(m: string) => void>();
  private readonly idles = new Set<(stop: string) => void>();
  private latest: SeatView | null = null;
  private _status: SourceStatus = "connecting";
  private readyWaiters: Array<(v: SeatView) => void> = [];

  constructor(opts: LocalSourceOptions = {}) {
    this.worker = opts.worker ?? defaultWorker();
    this.paced = opts.paced ?? false;
    this.worker.onmessage = (ev) => this.receive(ev.data as FromWorker);
  }

  get view(): SeatView | null {
    return this.latest;
  }

  get seat() {
    return this.latest?.seat ?? null;
  }

  get status(): SourceStatus {
    return this._status;
  }

  ready(): Promise<SeatView> {
    if (this.latest) return Promise.resolve(this.latest);
    return new Promise((r) => this.readyWaiters.push(r));
  }

  /** Deal a new game. Resolves with its first view. */
  async start(spec: NewGameSpec): Promise<SeatView> {
    this.latest = null;
    await this.call({ t: "start", id: 0, spec });
    return this.ready();
  }

  async load(save: LocalSaveFile): Promise<void> {
    await this.call({ t: "load", id: 0, save });
  }

  subscribe(fn: (batch: Batch) => void): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  async propose(action: Action): Promise<ProposeResult> {
    if (this._status === "closed") return { ok: false, code: "CLOSED", message: "the game is closed" };
    return (await this.call({ t: "propose", id: 0, action })) as ProposeResult;
  }

  async check(action: Action): Promise<ProposeResult | null> {
    if (this._status === "closed") return null;
    try {
      return (await this.call({ t: "check", id: 0, action })) as ProposeResult;
    } catch {
      return null;
    }
  }

  async markRead(upTo: number): Promise<void> {
    await this.call({ t: "markRead", id: 0, upTo });
  }

  async save(): Promise<LocalSaveFile> {
    return (await this.call({ t: "save", id: 0 })) as LocalSaveFile;
  }

  /** The page has shown every batch up to `seq` (the animation queue calls this when paced). */
  consumed(seq: number): void {
    if (this.paced) this.worker.postMessage({ t: "consumed", seq } satisfies ToWorker);
  }

  onAutosave(fn: (save: LocalSaveFile) => void): () => void {
    this.autosaves.add(fn);
    return () => this.autosaves.delete(fn);
  }

  onError(fn: (message: string) => void): () => void {
    this.errors.add(fn);
    return () => this.errors.delete(fn);
  }

  /** The rivals have stopped (a human must act, the game is over, or they are stuck). */
  onIdle(fn: (stop: string) => void): () => void {
    this.idles.add(fn);
    return () => this.idles.delete(fn);
  }

  close(): void {
    this._status = "closed";
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new Error("the game was closed"));
    this.pending.clear();
  }

  private call(msg: ToWorker & { id: number }): Promise<unknown> {
    if (this._status === "closed") return Promise.reject(new Error("the game is closed"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ ...msg, id });
    });
  }

  private receive(msg: FromWorker): void {
    switch (msg.t) {
      case "batch": {
        const b = msg.batch;
        this.latest = b.view;
        this._status = b.view.state.status === "over" ? "over" : "ready";
        if (!this.paced) this.worker.postMessage({ t: "consumed", seq: b.seq } satisfies ToWorker);
        for (const fn of [...this.subs]) fn(b);
        const w = this.readyWaiters;
        this.readyWaiters = [];
        for (const r of w) r(b.view);
        return;
      }
      case "reply": {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.ok) p.resolve(msg.value ?? null);
        else p.reject(new Error(msg.error));
        return;
      }
      case "autosave":
        for (const fn of [...this.autosaves]) fn(msg.save);
        return;
      case "idle":
        for (const fn of [...this.idles]) fn(msg.stop);
        return;
      case "error":
        this._status = "error";
        for (const fn of [...this.errors]) fn(msg.message);
        return;
    }
  }
}
