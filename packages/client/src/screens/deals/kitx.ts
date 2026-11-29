/**
 * The kit v2 calls the deal sheets and the Post make (window.LL, window.Kit, the portraits, the cards, the audio), loosely typed:
 * these are the mock-ups' classic-script libraries (see docs/ui/components/README.md). Every call is guarded, so a
 * missing library degrades to plain markup instead of breaking the game.
 */
import { instantMotion } from "../../game/motion";
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const W = (): Any => (typeof window !== "undefined" ? window : {});
export const Kit = (): Any => W().Kit ?? null;
export const LL = (): Any => W().LL ?? null;
export const PA = (): Any => W().LL?.actions ?? W().PA ?? null;
export const Cards = (): Any => W().PorthavenCards ?? null;

export function $<T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T | null {
  return root.querySelector(sel) as T | null;
}
export function $$<T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T[] {
  return [...root.querySelectorAll(sel)] as T[];
}

/** Calm motion, or animations off (game/motion.ts): the kit's reduced-motion paths. */
export const reduced = (): boolean => {
  const k = Kit();
  return !!(k?.reduced || document.documentElement.classList.contains("ll-rm") || instantMotion());
};

export function sfx(name: string, ...args: unknown[]): void {
  try {
    const k = Kit();
    if (k?.sfx?.[name]) k.sfx[name](...args);
    else LL()?.sfx?.[name]?.(...args);
  } catch {
    /* sound is never essential */
  }
}

/** docs/audio/audio.js for the stamps, under the kit's one mute; false when it is not running. */
export function pha(name: string, o?: Record<string, unknown>): boolean {
  const P = W().PorthavenAudio;
  if (!P || LL()?.audio?.muted) return false;
  try {
    return !!P.sfx(name, o);
  } catch {
    return false;
  }
}

/** The paper key's engraved icon (deed, note, raise, gavel) from the actions family. */
export function icon(n: string): string {
  const icons = PA()?.icons ?? {};
  const s: string = icons[n] || icons.note || "";
  return s.replace("<svg", '<svg class="ll-act__icon"');
}

export function kitIcon(n: string): string {
  try {
    return Kit()?.icon?.(n) ?? "";
  } catch {
    return "";
  }
}

/** "label  value" working lines → the hang tag's ruled working (docs/ui/moments.html workSpec). */
export const workSpec = (lines: string[]) =>
  lines
    .map((l) => {
      let p = "";
      if (l[0] === "=") {
        p = "=";
        l = l.slice(1);
      } else if (l[0] === " ") p = ">";
      l = l.trim();
      const w = l.match(/^(.*?)\s{2,}(.*)$/);
      return p + (w ? w[1] + "|" + w[2] : l);
    })
    .join("\n");

/** Wire injected markup: kit v2 families, the engraved portraits. */
export function hydrate(root: HTMLElement): void {
  try {
    LL()?.hydrate?.(root);
  } catch (e) {
    console.error("[deals] hydrate", e);
  }
  $$<HTMLElement>("[data-work]", root).forEach((el) => {
    el.setAttribute("data-tag-work", workSpec(el.getAttribute("data-work")!.split("\n")));
    el.removeAttribute("data-work");
  });
  portraits(root);
}

/** Engraved portraits (docs/art/portraits.js) into [data-por] slots. */
export function portraits(root: ParentNode): void {
  const P = W().PorthavenPortraits;
  if (!P) return;
  $$<HTMLElement & { _por?: number }>("[data-por]", root).forEach((el) => {
    if (el._por) return;
    el._por = 1;
    const w = el.offsetWidth || Number(el.dataset.size) || 56;
    try {
      const cv = P.render(el.dataset.por, w, { frame: "oval" });
      el.innerHTML = "";
      el.appendChild(cv);
    } catch {
      /* keep the slot empty */
    }
  });
}

/** A kit .ll-act key commits (press on down, commit on release inside); greyed keys never commit. */
export function onCommit(el: HTMLElement | null, fn: () => void): void {
  if (!el) return;
  el.addEventListener("ll-commit", () => {
    if (el.getAttribute("aria-disabled") === "true") return;
    fn();
  });
}

/** The §2.3 press cycle for a control we build ourselves (rows, chips, the card backs). */
export function press(el: HTMLElement | null, fn: () => void, sound: string | null = "click"): void {
  if (!el) return;
  const l = LL();
  const go = () => {
    if (el.getAttribute("aria-disabled") === "true") {
      sfx("denied");
      try {
        l?.tag?.show?.(el, true);
      } catch {
        /* no tag */
      }
      return;
    }
    fn();
  };
  if (l?.press) {
    try {
      l.press(el, { sound, onCommit: go });
      return;
    } catch {
      /* fall through */
    }
  }
  el.addEventListener("click", go);
}

/** Grey a kit key with the engine's reason (the hang tag shows it), or ungrey it. */
export function setOff(el: HTMLElement | null, why: string | null | undefined): void {
  if (!el) return;
  const p = PA();
  if (why) {
    if (p?.disable) p.disable(el, why);
    else el.setAttribute("aria-disabled", "true");
    el.dataset.tagWhy = why;
  } else {
    if (p?.enable) p.enable(el);
    else el.removeAttribute("aria-disabled");
    delete el.dataset.tagWhy;
  }
}

/** Space presses this key (kit v2's one primary). Returns the previous one. */
export function primary(el: HTMLElement | null): HTMLElement | null {
  const k = Kit();
  if (!k) return null;
  const prev = k._primary ?? null;
  k.primary?.(el);
  return prev;
}
export function primaryNow(): HTMLElement | null {
  return Kit()?._primary ?? null;
}

/** An ink impression on paper (the cards family); the thump is audio.js's stamp when it runs. */
export function stampOn(el: HTMLElement | null, o: { text: string; sub?: string | undefined; color?: string; at?: { x: number; y: number }; size?: "sm" | "round"; tilt?: number; quiet?: boolean }): void {
  if (!el) return;
  const text = o.text;
  const w = Math.max(170, Math.round(44 + text.length * 29.8));
  try {
    LL()?.cards?.impress?.(el, {
      text,
      sub: o.sub,
      color: o.color || "red",
      shape: o.size === "round" ? "round" : "rect",
      at: o.at,
      tilt: o.tilt,
      size: o.size === "sm" ? Math.round(w * 0.6) : Math.round(w * 0.82),
      sound: o.quiet ? false : !pha("stamp", { delay: 0.05 }),
    });
  } catch (e) {
    console.error("[deals] stamp", e);
  }
}

export function shake(el: HTMLElement | null, tier: "small" | "medium" | "large" = "small"): void {
  if (!el) return;
  try {
    LL()?.shake?.(el, tier);
  } catch {
    /* no shake */
  }
}

export function typeInto(el: HTMLElement | null, text: string, o: Record<string, unknown> = {}): Promise<void> {
  if (!el) return Promise.resolve();
  const k = Kit();
  if (!k?.type || reduced()) {
    el.textContent = text;
    return Promise.resolve();
  }
  try {
    return Promise.resolve(k.type(el, text, { speed: 14, sound: false, caret: false, ...o })).then(() => undefined);
  } catch {
    el.textContent = text;
    return Promise.resolve();
  }
}

export function hideTag(): void {
  try {
    LL()?.tag?.hide?.();
  } catch {
    /* none */
  }
}

/** A plain timer wait for the player's own actions (rivals' animations use the queue's ctx.wait). */
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, instantMotion() ? 0 : reduced() ? Math.min(ms, 150) : ms));

/**
 * The §2.3 press cycle on the paper keys a screen builds (.ll-btn): sound on press-down, `ll-commit` on release inside,
 * `ll-refuse` on a greyed key (the book binding's press(), for this screen's own markup). Kit-owned controls
 * (.ll-sec, .ll-ibtn, .ll-regkeys) commit on their own after hydrate.
 */
export function pressAll(root: ParentNode): void {
  const l = LL();
  $$<HTMLElement & { _llp?: unknown; _ll2?: unknown; _dlp?: number }>("button.ll-btn", root).forEach((el) => {
    if (el._llp || el._ll2 || el._dlp) return;
    el._dlp = 1;
    const s = el.dataset.sound;
    const snd = s === "none" ? null : s || (el.classList.contains("ll-btn--secondary") ? "click" : "clunk");
    const commit = () => el.dispatchEvent(new CustomEvent("ll-commit", { bubbles: true, detail: { via: "press" } }));
    const refuse = () => el.dispatchEvent(new CustomEvent("ll-refuse", { bubbles: true }));
    if (l?.press) {
      try {
        l.press(el, { sound: snd, onCommit: commit, onRefuse: refuse });
        return;
      } catch {
        /* fall through */
      }
    }
    el.addEventListener("click", () => (el.getAttribute("aria-disabled") === "true" ? refuse() : commit()));
  });
}

/** Paint the engraved portraits again once their panel is on screen (a canvas drawn while hidden stays blank). */
export function repaintPortraits(root: ParentNode, ms = 380): void {
  setTimeout(() => {
    $$<HTMLElement & { _por?: number }>("[data-por]", root).forEach((el) => {
      el._por = 0;
    });
    portraits(root);
  }, instantMotion() ? 0 : ms);
}
