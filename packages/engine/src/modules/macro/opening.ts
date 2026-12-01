/**
 * Edition 3 (docs/MULTIPLAYER_ECONOMY.md §2 rule 5): the cycle opens in a phase drawn from the
 * seed, Recovery, Expansion, Boom or Contraction (never Overheating or Bust), at that phase's
 * base-rate target and age 1, and the phase is announced at the start. Before edition 3 every
 * game opens in Expansion at 4%.
 *
 * The draw is a pure function of the config (its own RNG, never stored in state), so the macro
 * module and the bourse (which prices the cyclical listings for it) read the same opening point
 * without either touching the other's streams.
 */
import { mayoralty } from "../../core/edition";
import type { GameConfig } from "../../core/types";
import { createRng, nextInt } from "../../math/rng";
import type { Bp } from "../../math/money";
import { START_AGE, START_BASE_BP, START_PHASE, type MacroPhase } from "./params";

/** The phases a game may open in (edition 3), in cycle order. */
export const OPENING_PHASES: readonly MacroPhase[] = ["recovery", "expansion", "boom", "contraction"];

/** Each opening phase's base rate: its Exchequer target (2 / 4 / 5 / 7%). */
export const OPENING_BASE_BP: Readonly<Record<string, Bp>> = { recovery: 200, expansion: 400, boom: 500, contraction: 700 };

/** The name of the private stream the opening phase is drawn from. */
export const OPENING_STREAM = "macroOpening";

export interface OpeningPoint {
  phase: MacroPhase;
  ageInPhase: number;
  baseBp: Bp;
}

/** Where the cycle starts for a game under `config`. */
export function openingPoint(config: Pick<GameConfig, "rulesVersion" | "seed">): OpeningPoint {
  if (!mayoralty(config)) return { phase: START_PHASE, ageInPhase: START_AGE, baseBp: START_BASE_BP };
  const rng = createRng(config.seed >>> 0, OPENING_STREAM);
  const phase = OPENING_PHASES[nextInt(rng, 0, OPENING_PHASES.length - 1)]!;
  return { phase, ageInPhase: START_AGE, baseBp: OPENING_BASE_BP[phase]! };
}

const LABEL: Record<MacroPhase, string> = {
  recovery: "Recovery",
  expansion: "Expansion",
  boom: "Boom",
  overheating: "Overheating",
  contraction: "Contraction",
  bust: "Bust",
};

/** The phase as it is printed. */
export function phaseLabel(p: MacroPhase): string {
  return LABEL[p];
}
