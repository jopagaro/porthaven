/** Turn a scheduled job into a game and play it (shared by the CLI's main thread and its workers). */
import { DIFFICULTIES, RIVALS, leveragePolicy, standardPersonality, type Brain, type LeveragePolicyId, type Personality, type RivalId } from "../../ai/src/index";
import type { SeatId } from "@lien/engine";
import { playGame, type GameOutcome } from "./game";
import { pressureEngine } from "./pressure";
import type { Job } from "./schedule";

/** Pure Bourse traders (sim-only, question 2): never hold deeds; see pressure.ts restrictedEngine. */
export const TRADER_IDS = ["traderD", "traderM"] as const;
export type TraderId = (typeof TRADER_IDS)[number];
export const isTrader = (label: string): label is TraderId => (TRADER_IDS as readonly string[]).includes(label);

/**
 * traderD: the standard magnate's diversified stock picking with no debt and up to 95% of
 * net worth in shares. traderM: momentum trading on margin (leverage rule `max`), as
 * "Lucky" Corran but without deeds. Both may not buy, bid for, build on or contract for deeds.
 */
export function traderPersonality(id: TraderId): Personality {
  const base = standardPersonality(id === "traderM" ? { kind: "max" } : { kind: "fixed", targetBp: 0 }, id);
  return { ...base, name: id === "traderM" ? "Margin trader" : "Bourse trader", stocks: id === "traderM" ? "momentum" : "diversified", equityCapBp: 9500, bufferQuarters: 1, rentReserveBp: 3000 };
}

export function brainFor(job: Job, label: string): Brain {
  const difficulty = DIFFICULTIES[job.difficulty];
  if (job.experiment === "rivals") return { personality: RIVALS[label as RivalId], difficulty };
  if (isTrader(label)) return { personality: traderPersonality(label), difficulty };
  return { personality: leveragePolicy(label as LeveragePolicyId), difficulty };
}

export interface JobResult {
  job: Job;
  outcome: GameOutcome;
}

export function runJob(job: Job): JobResult {
  const traders = job.labels.map((l, i) => (isTrader(l) ? (`s${i}` as SeatId) : null)).filter((s): s is SeatId => s !== null);
  const outcome = playGame({
    seed: job.seed,
    seats: job.labels.map((label) => ({ label, brain: brainFor(job, label) })),
    ...(job.instantVictories ? { instantVictories: job.instantVictories } : {}),
    ...(job.maxQuarters ? { maxQuarters: job.maxQuarters, maxActions: 2_000_000 } : {}),
    ...(job.pressure && job.pressure !== "none" ? { engine: pressureEngine(job.pressure) } : {}),
    ...(traders.length ? { traders } : {}),
    ...(job.rulesVersion !== undefined ? { rulesVersion: job.rulesVersion } : {}),
  });
  return { job, outcome };
}
