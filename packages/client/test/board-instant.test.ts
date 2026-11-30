/**
 * The board's animators with animations off (AnimateContext.still): the player's Roll shows the two dice and the total
 * at once and leaves them on the table, the token is put down on its square (city.putDown marks the landing), the camera
 * is only asked to show the square (city.reveal: it cuts only when the square is out of sight), and nothing walks. With
 * animations on the token walks as before.
 *
 * city.js is the canvas and the DOM; here it is a stand-in that records what the screen asks of it.
 */
import { describe, expect, it, vi } from "vitest";
import type { GameEvent } from "@lien/engine";
import { Animators, Bus, type AnimateContext } from "../src/game/bus";
import type { Batch, SeatView } from "../src/source/types";
import { localSource, soloSpec } from "./helpers";

const calls: Array<[string, ...unknown[]]> = [];
const rec =
  (name: string, ret?: unknown) =>
  (...a: unknown[]) => {
    calls.push([name, ...a]);
    return ret;
  };
const fakeCity = {
  boot: rec("boot"),
  sync: rec("sync"),
  booted: true,
  setPrompt: rec("setPrompt"),
  quiet: rec("quiet"),
  pending: rec("pending"),
  pendingKey: false,
  throwDice: (...a: unknown[]) => (calls.push(["throwDice", ...a]), Promise.resolve()),
  clearDice: rec("clearDice"),
  walk: (...a: unknown[]) => (calls.push(["walk", ...a]), Promise.resolve()),
  finishWalk: rec("finishWalk"),
  putDown: rec("putDown"),
  reveal: rec("reveal"),
  follow: rec("follow"),
  flyTo: rec("flyTo"),
  camHome: rec("camHome"),
  focusLot: rec("focusLot"),
  unfocus: rec("unfocus"),
  framed: -1,
  setActive: rec("setActive"),
  room: rec("room"),
  snd: rec("snd"),
  slip: rec("slip"),
  sfx: {},
};
vi.mock("../src/screens/board/city.js", () => ({ createCity: () => fakeCity }));

async function boardWith(view: SeatView) {
  // the screen leaves debug handles on window (the play-through reads them)
  (globalThis as { window?: unknown }).window ??= globalThis;
  const { registeredScreens } = await import("../src/game/screens");
  await import("../src/screens/board/index");
  const mod = registeredScreens().find((m) => m.id === "board")!;
  const el = () => ({ innerHTML: "", querySelector: () => el(), addEventListener() {} });
  const animators = new Animators();
  const ctx = {
    id: "board",
    mount: el(),
    stage: el(),
    seat: view.seat,
    view: () => view,
    docket: () => [],
    answers: () => [],
    propose: async () => ({ ok: true }),
    check: async () => null,
    bus: new Bus(),
    animators,
    queue: { busy: true, skipping: false, idle: async () => {} },
    source: { view },
    desk: null,
    settings: { pace: "normal", animations: "off" },
    setSetting() {},
    open() {},
    close() {},
    saveGame: async () => {},
    quit: async () => {},
  };
  const api = mod.init(ctx as never) as { onView(v: SeatView, b: Batch | null): void };
  api.onView(view, null);
  return animators;
}

function actx(view: SeatView, still: boolean): AnimateContext {
  return {
    batch: { seq: 1, events: [], view, cause: { seat: view.seat, by: "player", type: "core/roll", logIndex: 0 } },
    rival: false,
    speed: 1,
    instant: false,
    still,
    wait: (ms: number) => (still ? Promise.resolve() : new Promise((r) => setTimeout(r, Math.min(ms, 5)))),
  };
}

async function play(animators: Animators, ev: Record<string, unknown>, a: AnimateContext) {
  for (const fn of animators.for(ev as unknown as GameEvent)) await fn(ev as unknown as GameEvent, a);
}

describe("the board with animations off", () => {
  it("spins the dice, walks the token square by square, then marks its landing", async () => {
    const { source } = localSource();
    const view = await source.start(soloSpec());
    const animators = await boardWith(view);
    const me = view.seat!;
    calls.length = 0;
    const a = actx(view, true);
    await play(animators, { type: "core/diceRolled", seat: me, d1: 3, d2: 4, total: 7, doubles: false }, a);
    await play(animators, { type: "core/moved", seat: me, from: 0, to: 7, steps: 7, direct: false }, a);
    const names = calls.map((c) => c[0]);
    expect(calls.find((c) => c[0] === "throwDice")).toEqual(["throwDice", 3, 4]);
    expect(names).not.toContain("clearDice"); // the dice plate keeps the throw
    expect(calls.some((c) => c[0] === "setPrompt" && String(c[1]).startsWith("3 and 4") && String(c[1]).includes("7 squares"))).toBe(true);
    expect(calls.some((c) => c[0] === "setPrompt" && c[1] === "Rolling…")).toBe(true); // the reels spin first
    expect(calls.find((c) => c[0] === "putDown")).toEqual(["putDown", 0, 7]);
    expect(calls.find((c) => c[0] === "reveal")).toEqual(["reveal", 7]);
    expect(calls.find((c) => c[0] === "walk")).toEqual(["walk", 0, 0, 7, { force: true, step: 220 }]);
    expect(names).not.toContain("flyTo");
    // the next turn takes the dice off the table at once
    calls.length = 0;
    await play(animators, { type: "core/turnStarted", seat: me }, a);
    expect(calls.find((c) => c[0] === "clearDice")).toEqual(["clearDice", true]);
    source.close();
  });

  it("with animations on, the token walks as before", async () => {
    const { source } = localSource();
    const view = await source.start(soloSpec());
    const animators = await boardWith(view);
    calls.length = 0;
    await play(animators, { type: "core/moved", seat: view.seat, from: 0, to: 7, steps: 7, direct: false }, actx(view, false));
    const names = calls.map((c) => c[0]);
    expect(names).toContain("walk");
    expect(names).not.toContain("putDown");
    source.close();
  });
});
