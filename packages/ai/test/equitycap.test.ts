/**
 * A personality's equity cap (Personality.equityCapBp: the most of its net worth it holds
 * in shares) binds at the opening bell too. The opening-bell Docket line offers the whole
 * ƒ500 allowance, 25% of the ƒ2,000 start; Councillor Brask and Dmitri Sol cap shares at
 * 20%, so they must buy fewer than the line offers.
 */
import { describe, expect, it } from "vitest";
import { MODULES, createEngine, makeConfig, type GameState, type SeatId } from "@lien/engine";
import { refPriceCents } from "@lien/engine/src/modules/bourse/market";
import { RIVALS, createAiDriver, rivalBrain, type Brain, type RivalId } from "../src/index";

const engine = createEngine(MODULES);

function equity(state: GameState, seat: SeatId): number {
  const book = state.shares.holdings[seat] ?? {};
  return Object.keys(book).reduce((a, t) => a + (book[t] ?? 0) * refPriceCents(state, t), 0);
}

describe("equity cap at the opening bell", () => {
  for (const seed of [3, 11, 29, 47]) {
    it(`Brask and Sol stay within 20% of net worth through the opening bell (seed ${seed})`, () => {
      const ids: RivalId[] = ["brask", "sol", "vell", "marchetti"];
      // edition 2: in edition 3 shares bought toward a company's chair are outside the cap
      let state = engine.newGame(makeConfig({ seed, seatCount: 4, rulesVersion: 2, seats: ids.map((id) => ({ kind: "ai" as const, name: RIVALS[id].name, personality: RIVALS[id].configPersonality })) }));
      const brains: Partial<Record<SeatId, Brain>> = {};
      ids.forEach((id, i) => (brains[`s${i}` as SeatId] = rivalBrain(id, "master")));
      const driver = createAiDriver(engine, brains);
      let bells = 0;
      for (let n = 0; n < 5000 && state.clock.quarter === 1 && state.clock.round === 1; n++) {
        const r = driver.step(state)!;
        if (r.action.type === "bourse/openingBell") bells += 1;
        state = r.state;
        for (const seat of ["s0", "s1"] as SeatId[]) {
          // One share of slack: the cap is checked before each purchase at the price then.
          const slack = Math.max(...Object.keys(state.modules.bourse!.companies).map((t) => refPriceCents(state, t)));
          expect(equity(state, seat)).toBeLessThanOrEqual(0.2 * engine.netWorth(state, seat) + slack);
        }
      }
      expect(bells).toBeGreaterThan(0);
    });
  }
});
