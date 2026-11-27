/**
 * Zoning variances (GAME_DESIGN §2.3, §9.6): every AI values a variance by the rent it
 * unlocks on a ward it holds outright, and tables one once that ward is built to its cap.
 */
import { describe, expect, it } from "vitest";
import { MODULES, createEngine, makeConfig, type GameState, type SeatId } from "@lien/engine";
import { RIVALS, RIVAL_IDS, DIFFICULTIES, decide, newMemo, type Brain } from "../src/index";
import { makeCtx } from "../src/planner";
import { motionSelfImpact, zoningCapOf } from "../src/valuation";

const engine = createEngine(MODULES);
const DOCKS = 1; // streets 1 and 3, board cap Tenement (2)

function game(): { state: GameState; brain: Brain } {
  const ids = RIVAL_IDS.slice(0, 3);
  const cfg = makeConfig({ seed: 11, seatCount: 3, seats: ids.map((id) => ({ kind: "ai" as const, name: RIVALS[id].name, personality: RIVALS[id].configPersonality })) });
  const state = engine.newGame(cfg);
  // A "self" politician: before this change only zoning-minded rivals ever tabled variances.
  const self = RIVAL_IDS.find((id) => RIVALS[id].politics === "self")!;
  return { state, brain: { personality: RIVALS[self], difficulty: DIFFICULTIES.normal } };
}

function holdDocks(state: GameState, seat: SeatId, level: number): void {
  for (const sq of [1, 3]) {
    state.lots[sq]!.owner = seat;
    state.lots[sq]!.level = level as 0;
  }
}

describe("zoning variances", () => {
  it("are worth the rent of one more level once the ward sits at its cap", () => {
    const { state, brain } = game();
    const v = makeCtx(engine, state, "s0", brain, newMemo(0)).view;
    const spec = { kind: "zoningVariance" as const, ward: DOCKS as 1 };
    expect(zoningCapOf(state, DOCKS)).toBe(2);
    expect(motionSelfImpact(state, v, "s0", spec)).toBe(0); // not the charter holder
    holdDocks(state, "s0", 1);
    expect(motionSelfImpact(state, v, "s0", spec)).toBe(3000); // below the cap: it doesn't bind yet
    holdDocks(state, "s0", 2);
    expect(motionSelfImpact(state, v, "s0", spec)).toBeGreaterThan(3000);
  });

  it("any AI tables one for its own ward when it is built to the cap", () => {
    const { state, brain } = game();
    holdDocks(state, state.turn.active, 2);
    state.ledger.cash[state.turn.active] = (state.ledger.cash[state.turn.active] ?? 0) + 500_000;
    const d = decide(engine, state, state.turn.active, brain, newMemo(state.turn.turnNumber));
    const tabled = d?.considered.find((c) => c.action.type === "politics/table" && (c.action as { motion: { kind: string } }).motion.kind === "zoningVariance");
    expect(tabled?.reason).toContain("zoning variance for The Docks");
  });
});
