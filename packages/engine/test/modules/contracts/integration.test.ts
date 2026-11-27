/**
 * Smoke test with the full registry (the real property, banking, bourse, macro,
 * politics and events modules): a registered contract runs alongside them.
 */
import { describe, expect, it } from "vitest";
import { checkInvariants, engine, type Action, type GameState } from "../../../src/index";
import { resetContractsHost } from "../../../src/modules/contracts";
import { clause, draft } from "./helpers";

function drive(s: GameState, n: number): GameState {
  for (let i = 0; i < n && s.status === "playing"; i++) {
    const seat = s.pending[0]?.seats[0] ?? s.turn.active;
    const legal = engine.legalActions(s, seat);
    const a: Action | undefined =
      legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn") ?? legal.find((x) => !x.type.startsWith("contracts/"));
    if (!a) break;
    s = engine.apply(s, a).state;
    expect(checkInvariants(s)).toEqual([]);
  }
  return s;
}

describe("contracts with the real modules", () => {
  it("a registered every-quarter payment runs through the full pipeline", () => {
    resetContractsHost();
    let s = engine.newGame({ seatCount: 3, seed: 21 });
    const d = draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 1_000 }, { trigger: { kind: "every_quarter", from: 1, to: 2 } })], { expiryQuarter: 2 });
    s = engine.apply(s, { type: "contracts/propose", seat: "s0", draft: d }).state;
    const id = Object.keys(s.modules.contracts.contracts)[0]!;
    s = engine.apply(s, { type: "contracts/sign", seat: "s1", contract: id }).state;
    expect(s.modules.contracts.contracts[id]!.status).toBe("active");
    s = drive(s, 400);
    const c = s.modules.contracts.contracts[id]!;
    if (s.clock.quarter > 2) expect(["completed", "closed"]).toContain(c.status);
    expect(c.clauseState.c1!.fired).toBeGreaterThanOrEqual(1);
  });
});
