import { describe, expect, it } from "vitest";
import { checkInvariants, engine, makeConfig, type Action, type GameState } from "../../../src/index";
import { nextInt, createRng } from "../../../src/math/rng";

/** Politics together with every other registered module (the real registry). */
describe("politics in the full engine", () => {
  it("a sprint game with random legal actions keeps every invariant", () => {
    let s: GameState = engine.newGame(makeConfig({ seatCount: 4, seed: 2026, length: "sprint" }));
    const r = createRng(3, "integration");
    let politicsActions = 0;
    for (let i = 0; i < 1500 && s.status === "playing"; i++) {
      const legal = engine.legalActions(s, s.turn.active);
      const pol = legal.filter((a) => a.type.startsWith("politics/"));
      const core = legal.filter((a) => a.type.startsWith("core/"));
      let a: Action;
      if (pol.length && nextInt(r, 0, 9) === 0) {
        a = pol[nextInt(r, 0, pol.length - 1)]!;
        politicsActions++;
      } else a = core[0] ?? legal[nextInt(r, 0, legal.length - 1)]!;
      s = engine.apply(s, a).state;
      expect(checkInvariants(s)).toEqual([]);
    }
    expect(s.modules.politics.councillors).toHaveLength(13);
    expect(politicsActions).toBeGreaterThan(0);
  });
});
