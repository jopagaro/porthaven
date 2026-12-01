/**
 * Replay determinism with every real module (ECONOMY_MATH §13 item 7): five
 * bot games (played to the end, or to the harness's 16-quarter safety cap), replayed from their config and action log, reproduce the
 * final state exactly (deep-equal and the same state hash). The state also
 * survives a JSON round trip.
 */
import { describe, expect, it } from "vitest";
import { makeConfig, stateHash } from "../../src/index";
import { botOptions, playGame, realEngine, simConfig } from "./sim";

describe("replay determinism (real registry, full games)", () => {
  for (const seed of [9001, 9002, 9003, 9004, 9005]) {
    it(`game ${seed} replays to the identical state`, () => {
      const cfg = simConfig(seed);
      const played = playGame(realEngine, cfg, { ...botOptions(seed), checkEveryAction: false });
      expect(played.stuck).toBeNull();
      expect(played.state.status === "over" || played.unfinished).toBe(true);
      expect(played.actions.length).toBeGreaterThan(300);
      const replayed = realEngine.replay(makeConfig({ ...cfg, rulesVersion: 2 }), played.actions); // playGame plays edition 2
      expect(stateHash(replayed)).toBe(stateHash(played.state));
      expect(replayed).toEqual(played.state);
      expect(JSON.parse(JSON.stringify(played.state))).toEqual(played.state);
    }, 300_000);
  }

  it("different seeds diverge", () => {
    const a = playGame(realEngine, simConfig(1), { budget: 300, checkEveryAction: false }).state;
    const b = playGame(realEngine, simConfig(2), { budget: 300, checkEveryAction: false }).state;
    expect(stateHash(a)).not.toBe(stateHash(b));
  }, 120_000);
});
