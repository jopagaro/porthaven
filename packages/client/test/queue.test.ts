import { describe, expect, it } from "vitest";
import type { GameEvent } from "@lien/engine";
import { Animators } from "../src/game/bus";
import { AnimationQueue, type QueueOptions } from "../src/game/queue";
import type { Batch, SeatView } from "../src/source/types";

function view(version: number, waitingOn: string[] = [], status = "playing"): SeatView {
  return { room: "T", seat: "s0", version, epoch: 0, eventSeq: version, state: { status } as never, docket: [], waitingOn: waitingOn as never, waitingFor: "turn", answers: [], post: null, redactions: [] };
}
let seq = 0;
function batch(by: "player" | "ai" | "server", events: string[], v: SeatView, reset = false): Batch {
  const b: Batch = { seq: ++seq, events: events.map((type) => ({ type }) as unknown as GameEvent), view: v, cause: { seat: by === "ai" ? "s1" : by === "player" ? "s0" : null, by, type: "x", logIndex: 0 } };
  if (reset) b.reset = true;
  return b;
}

function setup(extra: Partial<QueueOptions> = {}) {
  const animators = new Animators();
  const applied: number[] = [];
  const log: string[] = [];
  const consumed: number[] = [];
  const q = new AnimationQueue({ seat: "s0", animators, apply: (b) => applied.push(b.view.version), consumed: (s) => consumed.push(s), ...extra });
  return { q, animators, applied, log, consumed };
}

describe("the animation queue", () => {
  it("applies each batch's view only after its events have animated, in order", async () => {
    const { q, animators, applied, log, consumed } = setup();
    animators.on("core/diceRolled", async (_e, ctx) => {
      log.push(`dice@${applied.length}`);
      await ctx.wait(30);
      log.push("dice done");
    });
    animators.on(/^core\/moved$/, () => void log.push(`moved@${applied.length}`));
    q.push(batch("server", ["core/gameStarted"], view(0, ["s0"]), true));
    q.push(batch("player", ["core/diceRolled", "core/moved"], view(1)));
    q.push(batch("ai", ["core/diceRolled"], view(2, ["s0"])));
    await q.idle();
    expect(applied).toEqual([0, 1, 2]);
    expect(log).toEqual(["dice@1", "dice done", "moved@1", "dice@2", "dice done"]);
    expect(q.view!.version).toBe(2);
    expect(consumed.length).toBe(3);
  });

  it("skip-to-my-turn plays the rivals' batches instantly and stops when the game waits on me", async () => {
    const { q, animators, applied } = setup();
    let slow = 0;
    animators.on("core/diceRolled", async (_e, ctx) => {
      await ctx.wait(400);
      if (!ctx.instant) slow++;
    });
    q.push(batch("server", [], view(0), true));
    for (let i = 1; i <= 5; i++) q.push(batch("ai", ["core/diceRolled"], view(i, i === 5 ? ["s0"] : ["s1"])));
    q.push(batch("player", ["core/diceRolled"], view(6, ["s0"])));
    const t0 = Date.now();
    setTimeout(() => q.skipToMyTurn(), 50);
    await q.idle();
    expect(applied).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(q.skipping).toBe(false); // stopped at view 5, which waits on s0
    // The first rival roll was cut short, the rest instant; my own roll played in full (400 ms).
    expect(Date.now() - t0).toBeLessThan(1200);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(400);
    expect(slow).toBe(1); // only my own roll was not instant
  });

  it("fast pace scales the rivals' waits, not mine", async () => {
    const { q, animators } = setup();
    const speeds: Array<[boolean, number]> = [];
    animators.on("x", (_e, ctx) => void speeds.push([ctx.rival, ctx.speed]));
    q.setPace("fast");
    q.push(batch("ai", ["x"], view(1)));
    q.push(batch("player", ["x"], view(2)));
    await q.idle();
    expect(speeds).toEqual([
      [true, 0.35],
      [false, 1],
    ]);
  });

  it("a reset batch drops what was queued before it and applies at once", async () => {
    const { q, animators, applied } = setup();
    animators.on("slow", (_e, ctx) => ctx.wait(100));
    q.push(batch("ai", ["slow"], view(1)));
    q.push(batch("ai", ["slow"], view(2)));
    q.push(batch("server", [], view(10), true));
    await q.idle();
    expect(applied).toEqual([10]);
  });

  it("an animator that never finishes cannot hold up the game", async () => {
    const animators = new Animators();
    const applied: number[] = [];
    const q = new AnimationQueue({ seat: "s0", animators, apply: (b) => applied.push(b.view.version), maxEventMs: 50 });
    animators.on("stuck", () => new Promise(() => {}));
    animators.on("boom", () => {
      throw new Error("boom");
    });
    q.push(batch("player", ["stuck", "boom"], view(1)));
    await q.idle();
    expect(applied).toEqual([1]);
  });

  // The family table (3 people, one AI): a card held one window's queue, or the AI's moves came in a burst, and that
  // window played every rival batch at the normal pace afterwards, seconds behind the room (its chips, tokens and date
  // stale meanwhile). Behind, the rivals' batches play instantly until it is current again.
  it("catches up: with three batches waiting behind the one playing, the rivals' batches play instantly", async () => {
    const { q, animators, applied } = setup();
    const played: Array<[number, boolean]> = [];
    animators.on("core/diceRolled", async (_e, ctx) => {
      played.push([ctx.batch.view.version, ctx.instant]);
      await ctx.wait(300);
    });
    q.push(batch("server", [], view(0), true));
    for (let i = 1; i <= 5; i++) q.push(batch("ai", ["core/diceRolled"], view(i)));
    q.push(batch("player", ["core/diceRolled"], view(6)));
    const t0 = Date.now();
    await q.idle();
    expect(applied).toEqual([0, 1, 2, 3, 4, 5, 6]);
    // 1 started at pace (nothing behind it yet) and was cut as the others came in; 2 and 3 had three or more behind them:
    // instant; 4 and 5 (one or two behind) play at pace; my own roll in full
    expect(played).toEqual([[1, false], [2, true], [3, true], [4, false], [5, false], [6, false]]);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(850);
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  // A solo game (game.ts: a local source) turns catching up off: its rivals are worked out ahead of the page, so the
  // queue is always "behind", and every rival's token went straight to its square.
  it("solo (catchUpAt 0, maxBehindMs 0): every rival batch plays at pace however many wait", async () => {
    const { q, animators, applied } = setup({ catchUpAt: 0, maxBehindMs: 0 });
    const played: Array<[number, boolean]> = [];
    animators.on("core/diceRolled", async (_e, ctx) => {
      played.push([ctx.batch.view.version, ctx.instant]);
      await ctx.wait(60);
    });
    for (let i = 1; i <= 5; i++) q.push(batch("ai", ["core/diceRolled"], view(i)));
    const t0 = Date.now();
    await q.idle();
    expect(applied).toEqual([1, 2, 3, 4, 5]);
    expect(played.every(([, instant]) => !instant)).toBe(true);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(5 * 60 - 20);
  });

  it("catches up: a rival batch that waited too long behind a held card plays instantly, and a wait in progress ends", async () => {
    const animators = new Animators();
    const applied: number[] = [];
    const q = new AnimationQueue({ seat: "s0", animators, apply: (b) => applied.push(b.view.version), maxBehindMs: 150 });
    const played: Array<[number, boolean]> = [];
    animators.on("card", () => new Promise<void>((r) => setTimeout(r, 400)), { hold: true });
    animators.on("core/diceRolled", async (_e, ctx) => {
      played.push([ctx.batch.view.version, ctx.instant]);
      await ctx.wait(2000);
    });
    q.push(batch("player", ["card"], view(1)));
    q.push(batch("ai", ["core/diceRolled"], view(2)));
    await q.idle();
    expect(applied).toEqual([1, 2]);
    expect(played).toEqual([[2, false]]);
    // no batch behind it now: it played at pace (2 s)... the next case shows the cut
    const t0 = Date.now();
    q.push(batch("ai", ["core/diceRolled"], view(3)));
    setTimeout(() => q.push(batch("ai", ["core/diceRolled"], view(4))), 50);
    await q.idle();
    // batch 3 started at pace; batch 4 had waited 150 ms behind it: 3's wait ended, 4 played at pace (nothing behind it)
    expect(applied).toEqual([1, 2, 3, 4]);
    expect(Date.now() - t0).toBeLessThan(2000 + 600);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(2000);
  });

  it("catches up while the page is hidden (a background tab), and a nudge on showing it ends a wait", async () => {
    const animators = new Animators();
    let hidden = false;
    const q = new AnimationQueue({ seat: "s0", animators, apply: () => {}, hidden: () => hidden });
    const played: Array<[number, boolean]> = [];
    animators.on("core/diceRolled", async (_e, ctx) => {
      played.push([ctx.batch.view.version, ctx.instant]);
      await ctx.wait(1500);
    });
    q.push(batch("ai", ["core/diceRolled"], view(1)));
    const t0 = Date.now();
    setTimeout(() => {
      hidden = true;
      q.nudge();
    }, 50);
    await q.idle();
    expect(Date.now() - t0).toBeLessThan(800);
    hidden = false;
    q.push(batch("ai", ["core/diceRolled"], view(2)));
    q.push(batch("player", ["core/diceRolled"], view(3)));
    await q.idle();
    expect(played).toEqual([[1, false], [2, false], [3, false]]);
    hidden = true;
    q.push(batch("ai", ["core/diceRolled"], view(4)));
    await q.idle();
    expect(played.at(-1)).toEqual([4, true]);
  });

  it("catching up does not cut a holding animator short (the Gazette, the council); the batches behind it catch up", async () => {
    const { q, animators } = setup();
    const seen: Array<[string, number, boolean]> = [];
    animators.on("gazette", async (_e, ctx) => {
      seen.push(["gazette", ctx.batch.view.version, ctx.instant]);
      await ctx.wait(300);
    }, { hold: true });
    animators.on("core/diceRolled", async (_e, ctx) => {
      seen.push(["dice", ctx.batch.view.version, ctx.instant]);
      await ctx.wait(300);
    });
    q.push(batch("ai", ["gazette"], view(1)));
    for (let i = 2; i <= 5; i++) q.push(batch("ai", ["core/diceRolled"], view(i)));
    const t0 = Date.now();
    await q.idle();
    expect(Date.now() - t0).toBeGreaterThanOrEqual(290); // the paper's 300 ms were not cut
    expect(seen[0]).toEqual(["gazette", 1, false]);
    expect(seen[1]).toEqual(["dice", 2, true]); // three behind it: caught up
  });
});

