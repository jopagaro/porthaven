/**
 * Tournament schedules with common random numbers (ECONOMY_MATH §14.1 item 2).
 *
 * A "block" is one seed played P times (P = number of policies), rotating the
 * policies through the seats: in rotation r, seat i plays policy
 * (r + i × stride) mod P. Within a block every policy sits in every seat
 * exactly once, under the same seed (the same dice sequence), so differences
 * come from strategy rather than dice. The stride cycles across blocks so that,
 * with fewer seats than policies, every pair of policies meets.
 */
import type { PressureId } from "./pressure";

export interface Job {
  id: number;
  experiment: "leverage" | "rivals";
  seats: number;
  seed: number;
  block: number;
  rotation: number;
  /** Policy (or rival) id for each seat. */
  labels: string[];
  difficulty: "easy" | "normal" | "hard" | "master";
  /** Grouping key for reports that run several configurations of one experiment. */
  tag?: string;
  /** Sim-only rule variant (pressure.ts). Default "none". */
  pressure?: PressureId;
  /** Instant victories switched on (GAME_DESIGN §16.2). */
  instantVictories?: Array<"mayor" | "monopolist">;
  /** Rules edition (GameConfig.rulesVersion). Default: the current edition. */
  rulesVersion?: number;
  /** Harness safety cap in quarters (game.ts DEFAULT_MAX_QUARTERS when absent). */
  maxQuarters?: number;
}

/** Optional per-job settings copied onto every job of a schedule. */
export type JobExtras = Pick<Job, "tag" | "pressure" | "instantVictories" | "maxQuarters">;

function strides(p: number): number[] {
  const out: number[] = [];
  for (let k = 1; k <= Math.floor(p / 2); k++) out.push(k);
  return out.length ? out : [1];
}

export function crnSchedule(opts: { experiment: Job["experiment"]; policies: readonly string[]; seats: number; blocks: number; seedBase: number; difficulty: Job["difficulty"]; startId?: number; extras?: JobExtras }): Job[] {
  const P = opts.policies.length;
  const ks = strides(P);
  const jobs: Job[] = [];
  let id = opts.startId ?? 0;
  for (let b = 0; b < opts.blocks; b++) {
    const seed = (opts.seedBase + b * 7919) >>> 0;
    const k = ks[b % ks.length]!;
    for (let r = 0; r < P; r++) {
      const labels = Array.from({ length: opts.seats }, (_, i) => opts.policies[(r + i * k) % P]!);
      jobs.push({ id: id++, experiment: opts.experiment, seats: opts.seats, seed, block: b, rotation: r, labels, difficulty: opts.difficulty, ...(opts.extras ?? {}) });
    }
  }
  return jobs;
}

/** Interleave several job lists so a run cut short by a time budget stays balanced across configurations. */
export function interleave(lists: Job[][]): Job[] {
  const out: Job[] = [];
  const idx = lists.map(() => 0);
  let left = lists.reduce((a, l) => a + l.length, 0);
  while (left > 0) {
    for (let i = 0; i < lists.length; i++) {
      const l = lists[i]!;
      // Whole blocks at a time, so every block that is played is complete.
      const P = l[0] ? new Set(l.filter((j) => j.block === l[0]!.block).map((j) => j.rotation)).size : 0;
      for (let n = 0; n < P && idx[i]! < l.length; n++) {
        out.push(l[idx[i]!]!);
        idx[i]! += 1;
        left -= 1;
      }
    }
  }
  return out;
}

/**
 * Weighted interleave: each list advances in proportion to its length (in whole
 * blocks), so a run cut short by a time budget has played about the same share of
 * every list's plan.
 */
export function interleaveWeighted(lists: Job[][]): Job[] {
  const blocksOf = (l: Job[]) => {
    const m = new Map<number, Job[]>();
    for (const j of l) m.set(j.block, [...(m.get(j.block) ?? []), j]);
    return [...m.values()];
  };
  const bl = lists.map(blocksOf).filter((b) => b.length);
  const maxB = Math.max(0, ...bl.map((b) => b.length));
  const done = bl.map(() => 0);
  const out: Job[] = [];
  for (let step = 1; step <= maxB; step++)
    for (let i = 0; i < bl.length; i++) {
      const target = Math.round((step * bl[i]!.length) / maxB);
      while (done[i]! < target) out.push(...bl[i]![done[i]!++]!);
    }
  return out;
}
