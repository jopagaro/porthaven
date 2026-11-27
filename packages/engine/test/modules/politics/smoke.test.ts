import { describe, it, expect } from "vitest";
import { nextInt, createRng } from "../../../src/math/rng";
import { pEngine, game } from "./helpers";

describe("smoke", () => {
  it("random legal actions through a full sprint game", () => {
    let s = game({ length: "sprint", seed: 3 });
    const r = createRng(1, "test");
    let n = 0;
    while (s.status === "playing" && n < 4000) {
      const legal = pEngine.legalActions(s, s.turn.active);
      const core = legal.filter((a) => a.type.startsWith("core/"));
      const pick = nextInt(r, 0, 9) < 3 && legal.length > core.length ? legal[nextInt(r, 0, legal.length - 1)]! : core[0] ?? legal[0]!;
      s = pEngine.apply(s, pick).state;
      n++;
    }

    expect(n).toBeGreaterThan(10);
  });
});
