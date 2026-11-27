/**
 * Net worth (ECONOMY_MATH §11): core counts cash; each module adds the value of
 * what it prices via netWorthContribution.
 */
import { assertCents, roundHalfEven, type Cents } from "../math/money";
import type { ModuleList } from "./registry";
import type { EntityId, GameState } from "./types";

export function netWorthWith(modules: ModuleList, state: Readonly<GameState>, entity: EntityId): Cents {
  let nw = state.ledger.cash[entity] ?? 0;
  for (const m of modules) {
    if (!m.netWorthContribution) continue;
    const c = roundHalfEven(m.netWorthContribution(state, entity));
    assertCents(c, `${m.name} net worth contribution`);
    nw += c;
  }
  return nw;
}
