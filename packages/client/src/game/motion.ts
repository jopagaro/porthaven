/**
 * Animations: Off (the default) or On. One switch, the play setting `animations` (settings.ts).
 *
 * With animations off nothing on the desk moves: a change is shown at once, in its end state. It works in three places:
 *
 *   1. html.ll-instant (motion.css): every CSS transition and keyframe animation ends at once.
 *   2. Element.prototype.animate: a Web Animation ends at once on its last frame (an animation that only shows a thing
 *      for a while, a floating figure, is held still for as long as it would have been shown, then goes). Its finish
 *      and onfinish still come, so nothing waits for an end that never fires.
 *   3. The kit's own animated helpers (the typewriter, the odometer, the flying banknotes, the count-ups, the panel
 *      desk's open and close timers) take their existing reduced-motion path, made instant by 1 and 2.
 *
 * The screens' own motion (the board's dice, the token's walk, the camera, the Book's page turn, the moment cards'
 * timers) asks instantMotion() / instantMs(). The animation queue plays the player's own batches without waits
 * (QueueOptions.still); the rivals' turns keep their reading beats at the chosen pace.
 *
 * Kept moving (EXEMPT, never touched here): the quarter's press room and Gazette and the final Gazette (#qzRoom,
 * #qzEnd), the council's sitting (#czRoom), the street-view scenes (#street), the event markers over the wards
 * (#evLayer) and the Bourse door's quote tape (.ll-door__run). The board's ambient life (boats, smoke, flags) is drawn
 * on its canvas and is not affected. The title (index.html) never loads this module.
 */
import "./motion.css";

export const INSTANT_CLASS = "ll-instant";
/** What keeps its motion with animations off (kept in step with motion.css). */
export const EXEMPT = "#qzRoom, #qzEnd, #czRoom, #street, #evLayer, .ll-door__run, #dicePlate";

const root = (): HTMLElement | null => (typeof document !== "undefined" ? document.documentElement : null);

/** True while animations are off (the default). */
export function instantMotion(): boolean {
  return !!root()?.classList.contains(INSTANT_CLASS);
}

/** `ms`, or 0 while animations are off: for a timer that waits out an animation. */
export function instantMs(ms: number): number {
  return instantMotion() ? 0 : ms;
}

/** True when `el` lives where motion is kept (the Gazette, the street, ...). */
export function exempt(el: unknown): boolean {
  const e = el as Element | null;
  return !!e && typeof e.closest === "function" && !!e.closest(EXEMPT);
}

/** Turn animations on or off for this page. Dispatches "ll-anim" ({detail: {on}}) on the document. */
export function setAnimations(on: boolean): void {
  const r = root();
  if (!r) return;
  install();
  const before = instantMotion();
  r.classList.toggle(INSTANT_CLASS, !on);
  if (!announced || before === on) document.dispatchEvent(new CustomEvent("ll-anim", { detail: { on } }));
  announced = true;
}
let announced = false;

// ------------------------------------------------------------------ Web Animations

type Frame = Record<string, unknown> & { offset?: number | null; computedOffset?: number; easing?: string; composite?: string };
const META = new Set(["offset", "computedOffset", "easing", "composite"]);
const num = (v: unknown): number | null => {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const props = (f: Frame): Frame => {
  const o: Frame = {};
  for (const k of Object.keys(f)) if (!META.has(k)) o[k] = f[k];
  return o;
};

/**
 * The still version of an animation's frames, or null to end it on its last frame. An animation that shows a thing for
 * a while and then takes it away (its last frame hidden, an earlier one shown: a floating figure, a flag, a notice) is
 * held still on its most visible frame until its last shown moment, then goes: it is information, shown for as long as
 * before, without the motion.
 */
export function stillFrames(frames: Frame[]): Frame[] | null {
  const n = frames.length;
  if (n < 3) return null;
  const op = frames.map((f) => num(f.opacity));
  const last = op[n - 1] ?? null;
  if (last === null || last > 0.3) return null;
  let peak = -1;
  for (let i = 0; i < n - 1; i++) {
    const o = op[i] ?? null;
    if (o !== null && o >= 0.5 && (peak < 0 || o > (op[peak] ?? 0))) peak = i;
  }
  if (peak < 0) return null;
  let lastShown = peak;
  for (let i = peak; i < n - 1; i++) if ((op[i] ?? 0) >= 0.5) lastShown = i;
  const at = (i: number): number => Number(frames[i]!.computedOffset ?? frames[i]!.offset ?? i / (n - 1));
  const shown = props(frames[peak]!);
  const end = frames[n - 1]!;
  const hidden: Frame = { ...shown, opacity: end.opacity };
  if ("clipPath" in end) hidden.clipPath = end.clipPath;
  return [
    { ...shown, offset: 0 },
    { ...shown, offset: Math.max(0, Math.min(1, at(lastShown))), easing: "steps(1, end)" },
    { ...hidden, offset: 1 },
  ];
}

/** Make an animation that has started end at once (or hold still, see stillFrames). */
function still(anim: Animation): void {
  const eff = anim.effect as KeyframeEffect | null;
  if (!eff || typeof eff.updateTiming !== "function") return;
  const t = eff.getTiming();
  const iterations = Number(t.iterations ?? 1);
  let frames: Frame[] | null = null;
  try {
    if (Number.isFinite(iterations) && typeof eff.getKeyframes === "function") frames = stillFrames(eff.getKeyframes() as Frame[]);
  } catch {
    frames = null;
  }
  const dur = typeof t.duration === "number" ? t.duration : 0;
  if (frames) {
    try {
      eff.setKeyframes(frames as Keyframe[]);
      eff.updateTiming({ delay: 0, endDelay: 0, easing: "linear", iterations: 1, duration: dur * Math.max(1, iterations) });
      return;
    } catch {
      /* fall through: end it */
    }
  }
  eff.updateTiming({ delay: 0, endDelay: 0, duration: 0, iterations: 1 });
}

// ------------------------------------------------------------------ the kit's animated helpers

/* eslint-disable @typescript-eslint/no-explicit-any */
const W = (): any => (typeof window !== "undefined" ? window : null);

/** Run fn with every kit family's reduced-motion flag set (the calm paths), then put them back. */
function asCalm<T>(fn: () => T): T {
  const w = W();
  const K = w?.Kit, F = w?.LLFeedback, N = w?.LLNav, r = root();
  const was = { k: K?.reduced, f: F?.reduced, n: N?.reduced, m: r?.dataset.motion };
  try {
    if (K) K.reduced = true;
    if (F) F.reduced = true;
    if (N) N.reduced = true;
    if (r) r.dataset.motion = "calm";
    return fn();
  } finally {
    if (K) K.reduced = was.k;
    if (F) F.reduced = was.f;
    if (N) N.reduced = was.n;
    if (r) {
      if (was.m === undefined) delete r.dataset.motion;
      else r.dataset.motion = was.m;
    }
  }
}

/** Wrap obj[name] so that, with animations off and no exempt element among its arguments, it takes the calm path. */
function calmWrap(obj: any, name: string): void {
  const f = obj?.[name];
  if (typeof f !== "function" || f.__llInstant) return;
  const g = function (this: unknown, ...args: unknown[]) {
    if (!instantMotion() || args.some(exempt)) return f.apply(this, args);
    return asCalm(() => f.apply(this, args));
  };
  (g as any).__llInstant = true;
  obj[name] = g;
}

const KIT_CALLS: Array<[() => any, string[]]> = [
  [() => W()?.Kit, ["type", "odometer", "flyNotes", "cash", "shake"]],
  [() => W()?.LLFeedback, ["notes", "flag", "delta", "tube"]],
  [() => W()?.PA, ["primary", "lever", "countTo", "flag", "seal", "floatNum", "shake"]],
  [() => W()?.LLPanels, ["type", "shake", "pop"]],
];

/**
 * The panel desk (LL.panels.mount): a panel opens and closes at once (its open and close timers run at time scale 0),
 * with its sound. Exempt panels (the Gazette's room, the street) keep their timing.
 */
export function instantDesk<T>(desk: T): T {
  const d = desk as any;
  if (!d || d.__llInstant) return desk;
  const P = () => W()?.LLPanels;
  const timed = (name: "open" | "close") => {
    const f = d[name];
    if (typeof f !== "function") return;
    d[name] = function (this: unknown, el: unknown, ...rest: unknown[]) {
      const p = P();
      if (!p || !instantMotion() || exempt(el ?? d.top?.()?.el)) return f.call(this, el, ...rest);
      const was = p.timeScale;
      p.timeScale = 0;
      try {
        return f.call(this, el, ...rest);
      } finally {
        p.timeScale = was;
      }
    };
  };
  timed("open");
  timed("close");
  d.__llInstant = true;
  return desk;
}

let installed = false;
function install(): void {
  if (installed || typeof window === "undefined" || typeof Element === "undefined") return;
  installed = true;
  const proto = Element.prototype as any;
  const animate = proto.animate;
  if (typeof animate === "function") {
    proto.animate = function (this: Element, ...args: unknown[]) {
      const a = animate.apply(this, args) as Animation;
      if (instantMotion() && !exempt(this))
        try {
          still(a);
        } catch {
          /* an animation that cannot be stilled plays as it is */
        }
      return a;
    };
  }
  for (const [obj, names] of KIT_CALLS) for (const n of names) calmWrap(obj(), n);
}
