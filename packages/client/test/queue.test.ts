import { describe, expect, it } from "vitest";
import type { GameEvent } from "@lien/engine";
import { Animators } from "../src/game/bus";
import { AnimationQueue } from "../src/game/queue";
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

function setup() {
  const animators = new Animators();
  const applied: number[] = [];
  const log: string[] = [];
  const consumed: number[] = [];
  const q = new AnimationQueue({ seat: "s0", animators, apply: (b) => applied.push(b.view.version), consumed: (s) => consumed.push(s) });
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
});
