/**
 * The kit v2 calls Chapter II makes (window.LL, window.Kit, window.LLStamps), loosely typed: these are the mock-ups'
 * classic-script libraries. Every call is guarded, so a missing library degrades to plain markup instead of breaking
 * the game (and the Node tests never touch them).
 */
import { instantMotion } from "../../game/motion";
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const W = (): Any => (typeof window !== "undefined" ? window : {});
export const LL = (): Any => W().LL ?? null;
export const Kit = (): Any => W().Kit ?? null;
export const Stamps = (): Any => W().LLStamps ?? W().LL?.stamps ?? null;

export const esc = (s: unknown): string =>
  String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function sfx(name: string, ...args: unknown[]): void {
  try {
    const k = Kit();
    if (k?.sfx?.[name]) k.sfx[name](...args);
    else LL()?.sfx?.[name]?.(...args);
  } catch {
    /* sound is never essential */
  }
}

/** The §2.3 press cycle on the chapter's document controls: sound on press-down, `ll-commit` on release inside. */
const OWN =
  ".ll-chapters *, .ll-regkeys *, .ll-pushbank *, .ll-rotary *, .ll-sec, .ll-ibtn, .ll-door, .ll-link, .ll-stamper, .bkm-hold, [role=radio], [data-own-press]";
export function press(root: HTMLElement): void {
  const L = LL();
  if (!L?.press) return;
  root.querySelectorAll<HTMLElement>("button, [data-press]").forEach((el) => {
    const e = el as HTMLElement & { _llp?: unknown; _ll2?: unknown; _bkm?: boolean };
    if (e._llp || e._ll2 || e._bkm || el.matches(OWN)) return;
    e._bkm = true;
    const s = el.dataset.press || el.dataset.sound;
    const snd =
      s === "none"
        ? null
        : s || (el.classList.contains("ll-btn") ? (el.classList.contains("ll-btn--secondary") ? "click" : "clunk") : el.classList.contains("ll-back") || el.classList.contains("ll-close") ? "click" : "paper");
    try {
      L.press(el, {
        sound: snd,
        onCommit: () => el.dispatchEvent(new CustomEvent("ll-commit", { bubbles: true, detail: { via: "press" } })),
        onRefuse: () => el.dispatchEvent(new CustomEvent("ll-refuse", { bubbles: true })),
      });
    } catch {
      el.addEventListener("click", () => el.dispatchEvent(new CustomEvent("ll-commit", { bubbles: true, detail: { via: "click" } })));
    }
  });
}

/** A static impression on a document: <span class="bkm-imp" data-imp="MORTGAGED" data-imp-size="140" data-imp-tilt="-7">. */
export function imp(h: HTMLElement, slam = false): void {
  try {
    h.querySelectorAll(".ll-impress").forEach((x) => x.remove());
    LL()?.cards?.impress?.(h, {
      text: h.dataset.imp,
      sub: h.dataset.impSub,
      color: h.dataset.impColor || "red",
      shape: h.dataset.impShape || "rect",
      size: Number(h.dataset.impSize) || undefined,
      tilt: h.dataset.impTilt != null ? Number(h.dataset.impTilt) : -6,
      opacity: 0.86,
      slam,
      sound: slam,
    });
  } catch {
    /* an impression is a nicety */
  }
}

/** kit v2 families (hang tags, register keys, figures), the press cycle and the impressions, on injected markup. */
export function hydrate(root: HTMLElement): HTMLElement {
  try {
    LL()?.hydrate?.(root);
  } catch {
    /* plain markup still works */
  }
  press(root);
  root.querySelectorAll<HTMLElement>("[data-imp]").forEach((h) => {
    if (!h.querySelector(".ll-impress")) imp(h);
  });
  return root;
}

/** kit v2's register keys on a radiogroup: ll-change {value, user} when the player picks a key. */
export function regkeys(group: HTMLElement): void {
  try {
    const L = LL();
    if (L?.controls?.regkeys) L.controls.regkeys(group);
    else if (L?.hydrate) L.hydrate(group.parentElement ?? group);
  } catch {
    /* falls back to the click handler the sheet adds */
  }
}

/** The hold-to-stamp control (LLStamps.stamper) on a button. Returns its controller, or null without kit v2. */
export function stamper(btn: HTMLElement, o: Record<string, unknown>): Any {
  const S = Stamps();
  if (!S?.stamper) return null;
  try {
    return S.stamper(btn, o);
  } catch {
    return null;
  }
}

export function say(text: string): void {
  try {
    Stamps()?.say?.(text);
  } catch {
    /* the announcer is a nicety */
  }
}

export const calm = (): boolean => {
  try {
    return !!(Kit()?.reduced || document.documentElement.classList.contains("ll-rm") || LL()?.calm?.() || instantMotion());
  } catch {
    return false;
  }
};
