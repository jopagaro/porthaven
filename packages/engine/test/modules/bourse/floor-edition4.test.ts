/**
 * Rules edition 4: the Bourse square's floor privilege (no commission, no spread) lasts for as long as the
 * token stays on the square, not only the turn it lands there. Edition 3 keeps the landing turn only.
 */
import { describe, expect, it } from "vitest";
import { MODULES, createEngine, makeConfig, type GameState } from "../../../src/index";
import { SQUARE_BOURSE } from "../../../src/core/board";
import { onFloor } from "../../../src/modules/bourse/ops";

const eng = createEngine(MODULES);
const game = (rulesVersion: number): GameState => eng.newGame(makeConfig({ seatCount: 4, seed: 9, rulesVersion }));

/** s0's token on the Bourse square at the start of its next turn: not yet rolled. */
function parked(rulesVersion: number): GameState {
  const s = game(rulesVersion);
  s.seats.find((x) => x.id === "s0")!.position = SQUARE_BOURSE;
  s.turn.active = "s0";
  s.turn.rolled = false;
  return s;
}

describe("the floor privilege lasts until you move off (edition 4)", () => {
  it("edition 4: still on the square at the start of the next turn, the privilege holds", () => {
    expect(onFloor(parked(4), "s0")).toBe(true);
  });

  it("edition 3: only the turn you land there", () => {
    expect(onFloor(parked(3), "s0")).toBe(false);
  });

  it("off the square, no privilege in either edition", () => {
    for (const v of [3, 4]) {
      const s = parked(v);
      s.seats.find((x) => x.id === "s0")!.position = SQUARE_BOURSE + 1;
      expect(onFloor(s, "s0")).toBe(false);
    }
  });

  it("edition 4: the Docket's buy lines carry no commission while parked there", () => {
    const s = parked(4);
    const buys = eng.docket(s, "s0").filter((d) => d.action.type === "bourse/buy");
    expect(buys.length).toBeGreaterThan(0);
    for (const d of buys) expect(d.hint ?? "").toMatch(/no commission/);
  });
});
