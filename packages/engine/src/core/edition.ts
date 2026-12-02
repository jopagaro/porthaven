/**
 * Rules editions (GameConfig.rulesVersion). A save replays under the edition it was started in.
 *
 *   1  saves from before 2026-11-28 (every audit floored at 10% of net worth)
 *   2  2026-11-28: only the Scandal-75 audit has the floor
 *   3  2026-12-01: the Mayoralty (docs/MAYORALTY.md §2, §4) and the town-sized economy
 *      (docs/MULTIPLAYER_ECONOMY.md §2, M1 rules 1–3 and 5–14, without the Bell, Keys or contested Mayor)
 *   4  2026-12-01 (night): the Bourse square's floor privilege (no commission, no spread) lasts for as long
 *      as your token stays on the square, not only the turn you land there
 *
 * Every rule that edition 3 adds or changes must be gated with `edition(state.config) >= EDITION_MAYORALTY`,
 * so games saved under editions 1–2 replay exactly. A config with no rulesVersion is the current edition.
 */
import type { GameConfig } from "./types";

/** The edition new games are started under. */
export const CURRENT_EDITION = 4;
export const EDITION_MAYORALTY = 3;
/** The floor privilege lasts until you move off the Bourse square. */
export const EDITION_FLOOR_STAYS = 4;

export function edition(config: Pick<GameConfig, "rulesVersion">): number {
  return config.rulesVersion ?? CURRENT_EDITION;
}

/** True for a game played under the Mayoralty edition or later. */
export function mayoralty(config: Pick<GameConfig, "rulesVersion">): boolean {
  return edition(config) >= EDITION_MAYORALTY;
}
