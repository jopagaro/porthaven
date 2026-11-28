/** The Book's binding (binding.js, ported from the docs/ui/book-*.html BOOK BINDING block). Typed loosely: it is the mock-up's code. */
import type { PanelDesk } from "../../game/kit";
export function esc(s: unknown): string;
export function press(root: HTMLElement): void;
export function imp(holder: HTMLElement, slam?: boolean): unknown;
export function hydrate(root: HTMLElement): HTMLElement;
export function back(id: string, label?: string): string;
export interface BookApi {
  el: HTMLElement;
  spread: HTMLElement;
  pgL: HTMLElement;
  pgR: HTMLElement;
  tabs: { index: number; select(i: number, via?: string, o?: Record<string, unknown>): void; unread(i: number, n: number): void };
  isOpen(): boolean;
  open(p?: { instant?: boolean; opener?: HTMLElement | null; focus?: string }): void;
  close(reason?: string): boolean;
  select(chapter: string): void;
  readonly chapter: string;
  sub(chapter: string, text: string): void;
  unread(chapter: string, n: number): void;
  turn(dir: number, apply: () => void, p?: { leaves?: number; sound?: boolean; instant?: boolean }): Promise<void>;
}
export function makeBook(
  el: HTMLElement,
  o: {
    chapters: Array<{ id: string; rn: string; name: string; sub: string }>;
    chapter: string;
    desk: PanelDesk | null;
    opener?: () => HTMLElement | null;
    onTab?: (chapter: string, d?: { via?: string }) => void;
    onClose?: (reason: string) => boolean | void;
    onClosed?: (reason: string) => void;
  },
): BookApi;
export function turn(spread: HTMLElement, dir: number, apply: () => void, p?: Record<string, unknown>): Promise<void>;
export interface MiniSprite { img: HTMLCanvasElement; alpha: Uint8ClampedArray | null; hit(x: number, y: number): boolean }
export function paintMinis(root: HTMLElement, get: (img: HTMLImageElement) => { sprite: MiniSprite | null; key: string } | null): void;
export function clearMinis(): void;
