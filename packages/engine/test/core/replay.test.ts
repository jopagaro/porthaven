import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  deepClone,
  makeConfig,
  stateHash,
  type GameState,
} from "../../src/index";
import { playUntil, engine, newGame, replay } from "./helpers";

function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object") {
    Object.freeze(o);
    for (const k of Object.keys(o)) deepFreeze((o as Record<string, unknown>)[k]);
  }
  return o;
}

describe("replay determinism", () => {
  it("same seed + same actions → deep-equal state and equal hash", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0xffffffff }), fc.integer({ min: 2, max: 8 }), fc.integer({ min: 1, max: 400 }), (seed, seats, n) => {
        const config = makeConfig({ seatCount: seats, seed });
        const played = playUntil(engine, newGame(config), () => false, n);
        const again = replay(config, played.actions);
        expect(again).toEqual(played.state);
        expect(stateHash(again)).toBe(stateHash(played.state));
      }),
      { numRuns: 30 },
    );
  });

  it("different seeds diverge", () => {
    const a = playUntil(engine, newGame({ seed: 1 }), () => false, 100).state;
    const b = playUntil(engine, newGame({ seed: 2 }), () => false, 100).state;
    expect(stateHash(a)).not.toBe(stateHash(b));
  });

  it("string seeds hash deterministically", () => {
    expect(newGame({ seed: "porthaven" }).config.seed).toBe(newGame({ seed: "porthaven" }).config.seed);
  });

  it("apply never mutates its input, and state survives a JSON round trip", () => {
    let s: GameState = newGame({ seatCount: 4, seed: 99 });
    for (let i = 0; i < 300 && s.status === "playing"; i++) {
      const frozen = deepFreeze(deepClone(s));
      const legal = engine.legalActions(frozen, frozen.turn.active);
      const a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn")!;
      s = engine.apply(frozen, a).state; // throws if it tries to write to the frozen input
      expect(JSON.parse(JSON.stringify(s))).toEqual(s);
    }
  });

  it("a long replayed game (16 quarters) matches end to end", () => {
    const config = makeConfig({ seatCount: 6, seed: 2024 });
    const played = playUntil(engine, newGame(config), (s) => s.clock.quarter > 16);
    expect(played.state.clock.quarter).toBe(17);
    expect(stateHash(replay(config, played.actions))).toBe(stateHash(played.state));
  });
});
