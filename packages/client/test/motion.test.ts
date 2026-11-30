/**
 * Animations: Off (the default) / On. The play setting, the queue's still mode (the player's own batches play without
 * waits, the rivals' keep their beats, a holding animator keeps its own), and the still frames a Web Animation is given
 * with animations off (src/game/motion.ts).
 */
import { afterEach, describe, expect, it } from "vitest";
import type { GameEvent } from "@lien/engine";
import { Animators } from "../src/game/bus";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EXEMPT, stillFrames } from "../src/game/motion";
import { AnimationQueue } from "../src/game/queue";
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from "../src/game/settings";
import type { Batch, SeatView } from "../src/source/types";

function fakeStore(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
  return m;
}
afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe("the Animations setting", () => {
  it("is off by default: no store, an empty store, a store from before the setting", () => {
    expect(DEFAULT_SETTINGS.animations).toBe("off");
    expect(loadSettings().animations).toBe("off"); // no localStorage at all (Node)
    fakeStore();
    expect(loadSettings()).toEqual({ pace: "normal", animations: "off" });
    fakeStore({ "ll.play": JSON.stringify({ pace: "fast" }) });
    expect(loadSettings()).toEqual({ pace: "fast", animations: "off" });
    fakeStore({ "ll.play": JSON.stringify({ animations: "sideways" }) });
    expect(loadSettings().animations).toBe("off");
  });

  it("is kept on when turned on, per machine", () => {
    const m = fakeStore();
    saveSettings({ pace: "normal", animations: "on" });
    expect(JSON.parse(m.get("ll.play")!)).toEqual({ pace: "normal", animations: "on" });
    expect(loadSettings().animations).toBe("on");
  });
});

function view(version: number, waitingOn: string[] = []): SeatView {
  return { room: "T", seat: "s0", version, epoch: 0, eventSeq: version, state: { status: "playing" } as never, docket: [], waitingOn: waitingOn as never, waitingFor: "turn", answers: [], post: null, redactions: [] };
}
let seq = 0;
function batch(by: "player" | "ai", events: string[], v: SeatView): Batch {
  return { seq: ++seq, events: events.map((type) => ({ type }) as unknown as GameEvent), view: v, cause: { seat: by === "ai" ? "s1" : "s0", by, type: "x", logIndex: 0 } };
}

describe("the queue with animations off", () => {
  it("plays the player's own batch without waits, and tells the animators", async () => {
    const animators = new Animators();
    let off = true;
    const q = new AnimationQueue({ seat: "s0", animators, apply: () => {}, still: () => off });
    const seen: boolean[] = [];
    animators.on("core/diceRolled", async (_e, a) => {
      seen.push(a.still);
      await a.wait(5000);
      await a.wait(5000);
    });
    const t0 = Date.now();
    q.push(batch("player", ["core/diceRolled", "core/diceRolled"], view(1)));
    await q.idle();
    expect(Date.now() - t0).toBeLessThan(200);
    expect(seen).toEqual([true, true]);
    // turned back on: the same batch waits again
    off = false;
    const t1 = Date.now();
    animators.on("core/moved", async (_e, a) => void seen.push(a.still));
    q.push(batch("player", ["core/moved"], view(2)));
    await q.idle();
    expect(seen.at(-1)).toBe(false);
    expect(Date.now() - t1).toBeLessThan(200);
  });

  it("keeps the rivals' beats (at the chosen pace)", async () => {
    const animators = new Animators();
    const q = new AnimationQueue({ seat: "s0", animators, apply: () => {}, still: () => true });
    animators.on("core/diceRolled", (_e, a) => a.wait(150));
    const t0 = Date.now();
    q.push(batch("ai", ["core/diceRolled"], view(1, ["s1"])));
    await q.idle();
    expect(Date.now() - t0).toBeGreaterThanOrEqual(140);
  });

  it("leaves a holding animator's waits alone (the Gazette's press room)", async () => {
    const animators = new Animators();
    const q = new AnimationQueue({ seat: "s0", animators, apply: () => {}, still: () => true });
    animators.on("core/quarterEnded", (_e, a) => a.wait(150), { hold: true });
    const t0 = Date.now();
    q.push(batch("player", ["core/quarterEnded"], view(1)));
    await q.idle();
    expect(Date.now() - t0).toBeGreaterThanOrEqual(140);
  });
});

describe("still frames (a Web Animation with animations off)", () => {
  const f = (o: Record<string, unknown>, offset: number) => ({ ...o, offset, computedOffset: offset, easing: "linear", composite: "auto" });

  it("ends a glide, a fade or a slide on its last frame", () => {
    expect(stillFrames([f({ transform: "translateY(14px)", opacity: "0" }, 0), f({ transform: "none", opacity: "1" }, 1)])).toBeNull();
    expect(stillFrames([f({ opacity: "1" }, 0), f({ opacity: "0" }, 1)])).toBeNull();
    // a page leaf turning, a pad bobbing: no frame that is shown then hidden
    expect(stillFrames([f({ transform: "rotateY(0deg)" }, 0), f({ transform: "rotateY(-90deg)" }, 0.5), f({ transform: "rotateY(-180deg)" }, 1)])).toBeNull();
    // a stamp coming down and staying
    expect(stillFrames([f({ transform: "scale(1.55)", opacity: "0" }, 0), f({ transform: "scale(1)", opacity: "0.88" }, 0.3), f({ transform: "scale(1)", opacity: "0.88" }, 1)])).toBeNull();
  });

  it("holds a floating figure still where it is clearest, for as long as it showed, then takes it away", () => {
    const frames = [
      f({ transform: "translateY(6px) scale(.8)", opacity: "0" }, 0),
      f({ transform: "translateY(-14px) scale(1.06)", opacity: "1" }, 0.1),
      f({ transform: "translateY(-22px) scale(1)", opacity: "1" }, 0.2),
      f({ transform: "translateY(-48px)", opacity: "1" }, 0.78),
      f({ transform: "translateY(-62px)", opacity: "0" }, 1),
    ];
    const s = stillFrames(frames)!;
    expect(s).toHaveLength(3);
    expect(s.map((x) => x.transform)).toEqual(["translateY(-14px) scale(1.06)", "translateY(-14px) scale(1.06)", "translateY(-14px) scale(1.06)"]);
    expect(s.map((x) => x.opacity)).toEqual(["1", "1", "0"]);
    expect(s.map((x) => x.offset)).toEqual([0, 0.78, 1]);
    expect(s[1]!.easing).toBe("steps(1, end)");
    expect(s.some((x) => "computedOffset" in x)).toBe(false);
  });

  it("holds a notice that is shown from its first frame (calm motion's fade-out) until it would have gone", () => {
    const s = stillFrames([f({ opacity: "1" }, 0), f({ opacity: "1" }, 0.85), f({ opacity: "0" }, 1)])!;
    expect(s.map((x) => [x.offset, x.opacity])).toEqual([
      [0, "1"],
      [0.85, "1"],
      [1, "0"],
    ]);
  });
});

describe("what keeps its motion", () => {
  it("motion.css spares exactly what motion.ts spares (the Gazettes, the council, the street, the markers, the tape, the dice reels)", () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../src/game/motion.css"), "utf8");
    const list = EXEMPT.split(",").map((x) => x.trim());
    expect(list).toEqual(["#qzRoom", "#qzEnd", "#czRoom", "#street", "#evLayer", ".ll-door__run", "#dicePlate"]);
    const rules = [...css.matchAll(/:where\(:not\(([^:]+), :is\(([^)]+)\) \*\)\)/g)];
    expect(rules.length).toBe(3);
    for (const m of rules) {
      expect(m[1]!.split(",").map((x) => x.trim())).toEqual(list);
      expect(m[2]!.split(",").map((x) => x.trim())).toEqual(list);
    }
  });
});

