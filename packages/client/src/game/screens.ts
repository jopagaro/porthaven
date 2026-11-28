/**
 * The screen registry: how the screens plug into the game without editing each
 * other's files.
 *
 * Each screen lives in its own folder, src/screens/<id>/, and its index.ts calls
 * registerScreen() when imported. play.ts imports every src/screens/* /index.ts (by
 * glob), so adding a folder is all it takes; no shared list to edit.
 *
 * A screen gets a ScreenContext (its mount element, the applied view, propose, the
 * bus, the animators, the kit v2 panel desk) and returns a ScreenInstance (onView,
 * open, close). See packages/client/README.md for the full contract.
 */
import type { Action, DocketItem, SeatId } from "@lien/engine";
import type { Batch, GameSource, ProposeResult, SeatView } from "../source/types";
import type { Animators, Bus } from "./bus";
import type { PanelDesk } from "./kit";
import type { AnimationQueue } from "./queue";
import type { PlaySettings } from "./settings";

/** The screens M1 builds (other folders may register more ids). "board" and "hud" are the city and its plates. */
export type ScreenId = "board" | "hud" | "moments" | "book" | "quarter" | (string & {});

export type DocketFilter = string | RegExp | ((item: DocketItem) => boolean);

export interface ScreenContext {
  readonly id: ScreenId;
  /** This screen's element inside the 1920×1080 stage: play.html's [data-screen-mount="<id>"], or one made for it. */
  readonly mount: HTMLElement;
  /** The stage (the kit v2 panel root, holding the one .ll-scrim). */
  readonly stage: HTMLElement;
  /** The seat the player plays (null: watching). */
  readonly seat: SeatId | null;
  /** The view to show now: the last one whose events have played. Null before the first. */
  view(): SeatView | null;
  /**
   * The player's Docket lines (greyed ones included: `available: false` + `reason`).
   * Filter by action-type prefix ("property/"), RegExp, or predicate. Every button is one of these.
   */
  docket(filter?: DocketFilter): DocketItem[];
  /** The actions that answer the decisions pending on the player (from view.answers), optionally filtered. */
  answers(filter?: string | RegExp): Action[];
  /** Send an action. A refusal is also published on the bus as "refused" (the hang tag shows its message). */
  propose(action: Action): Promise<ProposeResult>;
  /**
   * A dry run: what the engine would answer to `action` now, nothing applied (the source's check(): the worker's
   * engine, or the room server's for this seat's own share orders). A refusal is in the player's words; null when the
   * source cannot say. Keys that send a typed quantity grey themselves with the engine's reason before sending.
   */
  check(action: Action): Promise<ProposeResult | null>;
  readonly bus: Bus;
  readonly animators: Animators;
  readonly queue: AnimationQueue;
  readonly source: GameSource;
  /** The kit v2 panel stack (LL.panels.mount(stage)): open panels through it for focus, Esc and the scrim. Null without kit v2. */
  readonly desk: PanelDesk | null;
  readonly settings: PlaySettings;
  /** Change a setting (saved, and published on the bus where it matters, e.g. pace). */
  setSetting<K extends keyof PlaySettings>(key: K, value: PlaySettings[K]): void;
  /** Open or close another screen (by id). */
  open(id: ScreenId, arg?: unknown): void;
  close(id: ScreenId, reason?: string): void;
  /** Save into the Continue slot (and return the save). */
  saveGame(): Promise<void>;
  /** Save, then leave for the title. */
  quit(): Promise<void>;
}

export interface ScreenInstance {
  /** A batch's view was applied (after its events animated); `batch` is null for the first view. */
  onView?(view: SeatView, batch: Batch | null): void;
  /** Show the screen (arg: what to show, e.g. a chapter or a pending id). */
  open?(arg?: unknown): void;
  /** Hide it. */
  close?(reason?: string): void;
  isOpen?(): boolean;
  dispose?(): void;
}

export interface ScreenModule {
  id: ScreenId;
  /** A human name, for logs and the debug desk. */
  title: string;
  /** Init order (lower first): the board before the HUD before panels. Default 100. */
  order?: number;
  init(ctx: ScreenContext): ScreenInstance | void;
}

const registry = new Map<string, ScreenModule>();

/** Called by each screen's index.ts. Registering an id twice replaces the earlier module (hot reload). */
export function registerScreen(mod: ScreenModule): void {
  registry.set(mod.id, mod);
}

export function registeredScreens(): ScreenModule[] {
  return [...registry.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}

/** For tests. */
export function clearScreens(): void {
  registry.clear();
}

export type ContextBase = Omit<ScreenContext, "id" | "mount">;

/** Builds each registered screen and feeds it views. */
export class ScreenHost {
  private readonly instances = new Map<string, ScreenInstance>();
  private readonly base: ContextBase;
  private readonly root: HTMLElement;

  constructor(root: HTMLElement, base: ContextBase) {
    this.root = root;
    this.base = base;
  }

  /** Init every registered screen (in order). Call once. */
  start(): void {
    for (const mod of registeredScreens()) {
      if (this.instances.has(mod.id)) continue;
      const mount = this.mountFor(mod.id);
      // Copy the base's property descriptors (not values), so getters such as `seat` stay live.
      const ctx = Object.defineProperties({}, {
        ...Object.getOwnPropertyDescriptors(this.base),
        id: { value: mod.id, enumerable: true },
        mount: { value: mount, enumerable: true },
      }) as ScreenContext;
      try {
        this.instances.set(mod.id, mod.init(ctx) ?? {});
      } catch (e) {
        console.error(`[screens] ${mod.id} failed to start`, e);
      }
    }
    this.base.bus.on("view", ({ view, batch }) => {
      for (const [id, inst] of this.instances) {
        try {
          inst.onView?.(view, batch);
        } catch (e) {
          console.error(`[screens] ${id}.onView failed`, e);
        }
      }
    });
  }

  has(id: ScreenId): boolean {
    return this.instances.has(id);
  }

  get(id: ScreenId): ScreenInstance | undefined {
    return this.instances.get(id);
  }

  ids(): string[] {
    return [...this.instances.keys()];
  }

  open(id: ScreenId, arg?: unknown): void {
    const inst = this.instances.get(id);
    if (!inst?.open) return console.warn(`[screens] no screen "${id}" to open`);
    inst.open(arg);
    this.base.bus.emit("screen:open", arg === undefined ? { id } : { id, arg });
  }

  close(id: ScreenId, reason?: string): void {
    const inst = this.instances.get(id);
    if (!inst?.close) return;
    inst.close(reason);
    this.base.bus.emit("screen:close", reason === undefined ? { id } : { id, reason });
  }

  private mountFor(id: string): HTMLElement {
    const found = this.root.querySelector<HTMLElement>(`[data-screen-mount="${CSS.escape(id)}"]`);
    if (found) return found;
    const el = document.createElement("div");
    el.dataset.screenMount = id;
    el.className = `ll-screen ll-screen--${id}`;
    const scrim = this.root.querySelector(":scope > .ll-scrim");
    this.root.insertBefore(el, scrim);
    return el;
  }
}

export { Animators, Bus, type AnimateContext, type Animator, type BusTopics, type Pace } from "./bus";
