/**
 * Typed handles on the mock-ups' shared libraries, which play.html loads as classic
 * scripts before the game module: kit v2 (window.LL), the portraits, the cards, the
 * audio and the street renderer. Only the parts the plumbing touches are typed; a
 * screen may cast to `any` for the rest (see docs/ui/components/README.md).
 */

/** One stack of kit v2 panels for a screen root: LL.panels.mount(stage). */
export interface PanelDesk {
  open(el: HTMLElement, opts?: {
    kind?: "book" | "drawer" | "tool" | "wicket" | "letter" | "clip" | "board" | "gazette" | "doc";
    opener?: HTMLElement | null;
    parent?: HTMLElement | null;
    mandatory?: boolean;
    modal?: boolean;
    trap?: boolean;
    focus?: HTMLElement | string | null;
    returnTo?: HTMLElement | null;
    onClose?: (reason: string) => void;
    instant?: boolean;
    [k: string]: unknown;
  }): unknown;
  close(el?: HTMLElement, opts?: { reason?: string; [k: string]: unknown }): unknown;
  top(): unknown;
  isOpen(el: HTMLElement): boolean;
  on(fn: (...args: unknown[]) => void): unknown;
  escape(): unknown;
  readonly stack: unknown[];
}

export interface KitV2 {
  panels?: { mount(root: HTMLElement, opts?: unknown): PanelDesk; [k: string]: unknown };
  hydrate?(root: HTMLElement): void;
  setCalm?(on: boolean | null): void;
  calm?(): boolean;
  audio?: { setMuted(m: boolean): void; toggle(): void; [k: string]: unknown };
  tag?: { show(el: HTMLElement, now?: boolean): void; hide(): void; refresh(): void; [k: string]: unknown };
  [family: string]: unknown;
}

declare global {
  interface Window {
    LL?: KitV2;
    PorthavenAudio?: { sfx(name: string, opts?: Record<string, unknown>): unknown; [k: string]: unknown };
  }
}

export function kit(): KitV2 | null {
  return typeof window !== "undefined" && window.LL ? window.LL : null;
}

/** The kit v2 panel stack for `root`, or null when kit v2 is not loaded (tests). */
export function mountDesk(root: HTMLElement): PanelDesk | null {
  const k = kit();
  try {
    return k?.panels ? k.panels.mount(root) : null;
  } catch (e) {
    console.error("[kit] LL.panels.mount failed", e);
    return null;
  }
}
