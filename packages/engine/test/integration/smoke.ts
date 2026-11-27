/**
 * The 200-game smoke simulation, split across several test files so vitest
 * runs them in parallel. Each file plays a block of seeds and asserts:
 * no exceptions, no Docket line that throws, no stuck game, invariants
 * M/S/B/L after every action (checked by the harness), and that each game
 * ends (16 quarters, or one solvent seat left).
 */
import { expect, it } from "vitest";
import { botOptions, playGame, realEngine, simConfig, type SimResult } from "./sim";

declare const console: { log(...a: unknown[]): void };

export const GAMES = 200;
export const FILES = 8;
export const SEED_BASE = 7_000;

export interface BlockStats {
  games: number;
  /** Stopped by the harness's quarter cap while two or more seats were solvent. */
  unfinished: number;
  lastSolvent: number;
  altVictory: number;
  avgQuarters: number;
  avgTurns: number;
  avgActions: number;
  bankruptcies: number;
  gamesWithBankruptcy: number;
  minSeatCash: number;
  maxSeatCash: number;
}

export function summarise(results: SimResult[]): BlockStats {
  const n = results.length;
  return {
    games: n,
    unfinished: results.filter((r) => r.unfinished).length,
    lastSolvent: results.filter((r) => r.state.result?.reason === "last solvent magnate").length,
    altVictory: results.filter((r) => r.state.result !== null && r.state.result.reason !== "last solvent magnate").length,
    avgQuarters: results.reduce((a, r) => a + r.quarters, 0) / n,
    avgTurns: results.reduce((a, r) => a + r.turns, 0) / n,
    avgActions: results.reduce((a, r) => a + r.actions.length, 0) / n,
    bankruptcies: results.reduce((a, r) => a + r.bankrupt, 0),
    gamesWithBankruptcy: results.filter((r) => r.bankrupt > 0).length,
    minSeatCash: Math.min(...results.map((r) => r.minSeatCash)),
    maxSeatCash: Math.max(...results.map((r) => r.maxSeatCash)),
  };
}

/** Register the test for block `index` (0-based) of FILES. */
export function smokeBlock(index: number): void {
  const per = Math.ceil(GAMES / FILES);
  const seeds = Array.from({ length: per }, (_, i) => SEED_BASE + index * per + i).filter((s) => s < SEED_BASE + GAMES);
  it(`plays ${seeds.length} seeded 6-seat games to one solvent seat (or the 16-quarter harness cap) with invariants after every action`, () => {
    const results: SimResult[] = [];
    for (const seed of seeds) {
      const r = playGame(realEngine, simConfig(seed), { ...botOptions(seed), checkEveryAction: true, maxQuarters: 16 });
      expect(r.docketErrors, `seed ${seed}: Docket lines that threw`).toEqual([]);
      expect(r.stuck, `seed ${seed}`).toBeNull();
      if (r.unfinished) {
        // The harness stopped it: no time limit means the game itself would go on.
        expect(r.state.status, `seed ${seed}`).toBe("playing");
        expect(r.state.result, `seed ${seed}`).toBeNull();
        expect(r.state.seats.length - r.bankrupt, `seed ${seed}`).toBeGreaterThanOrEqual(2);
      } else {
        expect(r.state.status, `seed ${seed}`).toBe("over");
        expect(r.state.result, `seed ${seed}`).not.toBeNull();
        // It ended for a rule reason: one solvent seat left, or an instant victory the config enabled.
        const reason = r.state.result!.reason;
        const ended =
          (r.bankrupt >= r.state.seats.length - 1 && reason === "last solvent magnate") ||
          (r.state.config.instantVictories.length > 0 && reason !== "last solvent magnate");
        expect(ended, `seed ${seed}: game ended at Q${r.quarters} with ${r.bankrupt} bankrupt (${reason})`).toBe(true);
      }
      results.push(r);
    }
    console.log(`SIMSTATS ${JSON.stringify({ block: index, seeds: [seeds[0], seeds.at(-1)], ...summarise(results) })}`);
  }, 900_000);
}
