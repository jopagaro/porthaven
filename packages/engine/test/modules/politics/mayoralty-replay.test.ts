/**
 * Rules editions: games under edition 2 replay bit-for-bit after the Mayoralty build, and an
 * edition-3 game played by random legal-action bots keeps every invariant and replays exactly.
 *
 * The pinned hashes were computed with the engine at commit 3c67683 (before edition 3), with
 * the bots of test/integration/sim.ts. If a hash changes, an edition-2 rule changed: gate it.
 */
import { describe, expect, it } from "vitest";
import { MODULES, checkInvariants, createEngine, makeConfig, stateHash, type Action, type GameState } from "../../../src/index";
import { politicsModule } from "../../../src/modules/politics";
import { botOptions, botRng, playGame, realEngine, simConfig } from "../../integration/sim";

/**
 * The state's hash as configs were before they named an edition: playGame pins `rulesVersion: 2` now that the
 * default is 3, and the pinned hashes were taken of configs with no such field.
 */
function hashAsBefore(state: GameState): string {
  const { rulesVersion, ...config } = state.config;
  expect(rulesVersion).toBe(2);
  return stateHash({ ...state, config } as GameState);
}

describe("edition 2 replays unchanged", () => {
  it("a politics-only game (Q4, Q8 and Q12 sittings) ends in the same state as before edition 3", () => {
    const pe = createEngine([politicsModule]);
    const r = playGame(pe, simConfig(77, 4), { ...botOptions(77), checkEveryAction: false, maxQuarters: 13, budget: 6000 });
    expect(`${hashAsBefore(r.state)} q${r.state.clock.quarter} n${r.actions.length}`).toBe("4e3068ec50713a5f q14 n693");
    expect(r.state.modules.politics.race).toBeUndefined();
  }, 120_000);

  it("a full game with every module ends in the same state as before edition 3", () => {
    const r = playGame(realEngine, simConfig(9101, 4), { ...botOptions(9101), checkEveryAction: false, maxQuarters: 13 });
    expect(`${hashAsBefore(r.state)} q${r.state.clock.quarter} n${r.actions.length}`).toBe("5662f2e791a591a2 q14 n798");
  }, 120_000);
});

describe("edition 3 under random play", () => {
  it("random legal actions through every module keep the invariants; the game replays exactly", () => {
    const eng = createEngine(MODULES);
    for (const seed of [301, 302]) {
      const config = { ...makeConfig(simConfig(seed, 4)), rulesVersion: 3 };
      let s: GameState = eng.newGame(config);
      const rnd = botRng(seed);
      const log: Action[] = [];
      for (let i = 0; i < 2500 && s.status === "playing" && s.clock.quarter <= 9; i++) {
        const legal = eng.legalActions(s, s.turn.active);
        const core = legal.filter((a) => a.type === "core/roll" || a.type === "core/endTurn");
        const pool = rnd() < 0.6 && core.length ? core : legal;
        const a = pool[Math.floor(rnd() * pool.length)]!;
        log.push(a);
        s = eng.apply(s, a).state;
        if (i % 50 === 0) expect(checkInvariants(s)).toEqual([]);
      }
      expect(s.modules.politics.race).toBeDefined();
      const replayed = eng.replay(config, log);
      expect(stateHash(replayed)).toBe(stateHash(s));
    }
  }, 240_000);
});
