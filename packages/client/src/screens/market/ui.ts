/**
 * Small display helpers shared by the Market chapter and the Terminal: escaping, engraved numerals, kit v2's press
 * cycle and sounds. Loosely typed handles on the mock-ups' classic-script libraries (window.LL, window.Kit,
 * window.PorthavenAudio); every call is guarded so a missing library degrades to plain markup.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { instantMotion } from "../../game/motion";
import { florins } from "../../game/money";

type Any = any;
const W = (): Any => (typeof window !== "undefined" ? window : {});
export const LL = (): Any => W().LL ?? null;
export const Kit = (): Any => W().Kit ?? null;

export const esc = (s: unknown): string =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const F = (c: number): string => florins(Math.round(c));
export const F2 = (c: number): string => florins(Math.round(c), { pence: "always" });
/** Cents as plain "62.40" (phosphor columns, where the ƒ heads the column). */
export const P2 = (c: number): string => (Math.round(c) / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Engraved numerals: <span class="cur">ƒ</span>1,126<span class="dec">.50</span>. */
export function NUM(c: number, pence = false): string {
  const s = florins(Math.round(c), { pence: pence ? "always" : "auto" });
  const m = s.match(/^(−?)ƒ([\d,]+)(?:\.(\d+))?$/);
  if (!m) return esc(s);
  return `${m[1] ? '<span class="sgn">−</span>' : ""}<span class="cur">ƒ</span>${m[2]}${m[3] ? `<span class="dec">.${m[3]}</span>` : ""}`;
}
export const num = (c: number, size = "", o: { pence?: boolean; cls?: string; id?: string } = {}): string =>
  `<span class="ll-num${size ? " ll-num--" + size : ""}${o.cls ? " " + o.cls : ""}"${o.id ? ` id="${o.id}"` : ""}>${NUM(c, o.pence)}</span>`;
export const plainNum = (n: number | string, size = "", id = ""): string => `<span class="ll-num${size ? " ll-num--" + size : ""}"${id ? ` id="${id}"` : ""}>${esc(n)}</span>`;

export function fig(k: string, html: string, sub = "", tip = ""): string {
  return `<div class="ll-figure"${tip}><span class="ll-figure__k">${esc(k)}</span>${html}${sub ? `<span class="ll-figure__sub">${sub}</span>` : ""}</div>`;
}

export function sfx(name: string, ...args: unknown[]): void {
  try {
    const k = Kit();
    if (k?.sfx?.[name]) k.sfx[name](...args);
    else LL()?.sfx?.[name]?.(...args);
  } catch {
    /* sound is never essential */
  }
}

/** docs/audio/audio.js under the kit's one mute; false when it is not running. */
export function civic(name: string, o?: Record<string, unknown>): boolean {
  const P = W().PorthavenAudio;
  if (!P || LL()?.audio?.muted) return false;
  try {
    return !!P.sfx(name, o);
  } catch {
    return false;
  }
}

/** Calm motion, or animations off (game/motion.ts): the reduced-motion paths. */
export const reduced = (): boolean => !!(Kit()?.reduced || (typeof document !== "undefined" && document.documentElement.classList.contains("ll-rm")) || instantMotion());

/** kit v2's §2.3 press cycle on the controls in root: sound on press-down, a bubbling ll-commit on release (ll-refuse when aria-disabled). */
const OWN = "[role=radio], .ll-regkeys *, .ll-fkey, .ll-sec, .ll-ibtn, [data-own-press]";
export function wirePress(root: HTMLElement): void {
  const L = LL();
  if (!L?.press) return;
  root.querySelectorAll<HTMLElement>("button, [data-press]").forEach((el) => {
    const e = el as HTMLElement & { _llp?: unknown; _ll2?: unknown; _mk?: boolean };
    if (e._mk || e._llp || e._ll2 || el.matches(OWN)) return;
    e._mk = true;
    const s = el.dataset.press || el.dataset.sound;
    const snd = s === "none" ? null : s || (el.classList.contains("ll-btn") ? (el.classList.contains("ll-btn--secondary") ? "click" : "clunk") : "paper");
    try {
      L.press(el, {
        sound: snd,
        onCommit: () => el.dispatchEvent(new CustomEvent("ll-commit", { bubbles: true, detail: { via: "press" } })),
        onRefuse: () => el.dispatchEvent(new CustomEvent("ll-refuse", { bubbles: true })),
      });
    } catch {
      /* a control without kit v2 still works by click */
    }
  });
}

/** kit v2's hydrate (hang tags, numerals, keycaps) plus the press cycle. */
export function hydrate(root: HTMLElement): void {
  try {
    LL()?.hydrate?.(root);
  } catch {
    /* decorative */
  }
  wirePress(root);
}

/** A rubber stamp on a document (kit v2's Kit.stamp). */
export function stamp(target: HTMLElement | null, text: string, color: string, sub?: string, at?: { x: number; y: number }): void {
  if (!target) return;
  try {
    Kit()?.stamp?.(target, { text, color, size: "sm", ...(sub ? { sub } : {}), at: at ?? { x: target.clientWidth * 0.66, y: target.clientHeight * 0.8 } });
  } catch {
    /* the stamp is a nicety */
  }
}

/** Plain words for an engine message shown on paper: first letter up, a full stop. */
export function sentence(s: string): string {
  const t = String(s ?? "").trim();
  if (!t) return "";
  return t.charAt(0).toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? "" : ".");
}
