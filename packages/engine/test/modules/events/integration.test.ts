import { describe, expect, it } from "vitest";
import { MODULES, checkInvariants, deepClone, engine, setLotLevel, setLotOwner, type Action, type GameEvent, type GameState } from "../../../src/index";
import { ctxFor, makeRuntime } from "../../../src/core/runtime";
import { drawAndResolve } from "../../../src/modules/events/effects";
import { drawTip, triggerDisaster } from "../../../src/modules/events/logic";
import type { DisasterKind } from "../../../src/modules/events/actions";

function answerOrPlay(s: GameState, i: number): { state: GameState; events: GameEvent[] } {
  if (s.pending.length) {
    const p = s.pending[0]!;
    for (const seat of p.seats) {
      const items = engine.docket(s, seat).filter((x) => x.action.type.startsWith(`${p.module}/`));
      if (items.length) return engine.apply(s, items[i % items.length]!.action);
    }
    throw new Error(`no answer for ${p.module}/${p.kind}`);
  }
  const legal = engine.legalActions(s, s.turn.active);
  const a: Action | undefined = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn");
  if (!a) throw new Error(`stuck in ${s.turn.phase}`);
  return engine.apply(s, a);
}

/** Run events logic inside the real registry and return effects that no owner accepted. */
function inRegistry(f: (d: GameState, ctx: ReturnType<typeof ctxFor>) => void): { state: GameState; failed: string[] } {
  const d = deepClone(engine.newGame({ seed: 5, seatCount: 4 }));
  for (const [sq, lvl] of [[1, 2], [3, 2], [21, 3], [23, 3], [31, 4]] as const) {
    setLotOwner(d, sq, "s1");
    setLotLevel(d, sq, lvl);
  }
  const rt = makeRuntime(d, MODULES);
  f(d, ctxFor(rt, "events"));
  expect(checkInvariants(d)).toEqual([]);
  const failed = d.modules.events.effects
    .filter((e) => !e.delivered && e.dueQuarter === null && e.deliveryError !== "no owner action")
    .map((e) => `${e.source} ${e.target}:${e.kind} → ${e.deliveryError}`);
  return { state: d, failed };
}

describe("events inside the full registry", () => {
  it("plays with every module wired", () => {
    let s = engine.newGame({ seed: 99, seatCount: 4 });
    for (let i = 0; i < 600 && s.status === "playing" && s.clock.quarter < 3; i++) s = answerOrPlay(s, i).state;
    expect(s.clock.quarter).toBeGreaterThanOrEqual(2);
  });

  it("every card, tip and disaster delivers its effects to the owning modules", () => {
    const failed: string[] = [];
    for (const deck of ["gazette", "memo"] as const)
      for (let n = 1; n <= 14; n++)
        failed.push(
          ...inRegistry((d, ctx) => {
            const k = d.modules.events.decks[deck];
            k.draw = [n, ...k.draw.filter((x) => x !== n)];
            drawAndResolve(d, ctx, "s0", deck);
          }).failed,
        );
    for (let i = 0; i < 24; i++) failed.push(...inRegistry((d, ctx) => void drawTip(d, ctx, "s0", "bourse")).failed);
    for (const kind of ["harbourFire", "greatFlood", "gasExplosion", "tramDerailment", "influenza", "riot"] as DisasterKind[])
      failed.push(...inRegistry((d, ctx) => triggerDisaster(d, ctx, kind, "test")).failed);
    expect(failed, failed.join("\n")).toEqual([]);
  });
});
