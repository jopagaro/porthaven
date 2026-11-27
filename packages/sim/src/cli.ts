/**
 * Headless tournament runner.
 *
 *   npm run sim -w @lien/sim -- --blocks 60 --seats 2,4,6,8 --minutes 10
 *   (or: npm run build -w @lien/sim && node packages/sim/dist/cli.mjs ...)
 *
 * Options:
 *   --experiment leverage|rivals|all   (default all)
 *   --seats 2,4,6,8                    seat counts for the leverage test
 *   --blocks N                         seed blocks per seat count (games = N × 7 policies)
 *   --rival-seats 4,6                  seat counts for the rivals tournament
 *   --rival-blocks N                   seed blocks per rivals seat count
 *   --workers K                        worker threads (0 = run in this thread; default cores − 1)
 *   --minutes M                        stop dispatching new games after M minutes
 *   --seed S                           seed base (default 20261127)
 *   --out FILE                         report path (default reports/leverage-<date>.md)
 *   --json FILE                        also dump raw outcomes as JSON
 */
import { availableParallelism } from "node:os";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { LEVERAGE_POLICY_IDS, RIVAL_IDS } from "../../ai/src/index";
import { buildReport } from "./report";
import { runJob, type JobResult } from "./run";
import { crnSchedule, interleave, type Job } from "./schedule";

declare const process: { argv: string[]; exit(code: number): never; stdout: { write(s: string): void } };

function arg(name: string, dflt: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : dflt;
}

async function main(): Promise<void> {
  const experiment = arg("experiment", "all");
  const seats = arg("seats", "2,4,6,8").split(",").map(Number);
  const blocks = Number(arg("blocks", "43"));
  const rivalSeats = arg("rival-seats", "6").split(",").map(Number);
  const rivalBlocks = Number(arg("rival-blocks", "43"));
  const workers = Number(arg("workers", String(Math.max(1, availableParallelism() - 1))));
  const minutes = Number(arg("minutes", "0"));
  const seedBase = Number(arg("seed", "20261127"));
  const date = new Date().toISOString().slice(0, 10);
  const here = dirname(fileURLToPath(import.meta.url));
  const out = resolve(arg("out", resolve(here, "..", "reports", `leverage-${date}.md`)));
  const json = arg("json", "");

  const lists: Job[][] = [];
  let id = 0;
  if (experiment === "all" || experiment === "leverage")
    for (const n of seats) {
      const l = crnSchedule({ experiment: "leverage", policies: LEVERAGE_POLICY_IDS, seats: n, blocks, seedBase: seedBase + n * 100_003, difficulty: "master", startId: id });
      id += l.length;
      lists.push(l);
    }
  if (experiment === "all" || experiment === "rivals")
    for (const n of rivalSeats) {
      const l = crnSchedule({ experiment: "rivals", policies: RIVAL_IDS, seats: n, blocks: rivalBlocks, seedBase: seedBase + 7 + n * 100_019, difficulty: "normal", startId: id });
      id += l.length;
      lists.push(l);
    }
  const jobs = interleave(lists);
  const t0 = Date.now();
  const deadline = minutes > 0 ? t0 + minutes * 60_000 : Infinity;
  const results: JobResult[] = [];
  let next = 0;
  let lastLog = 0;
  const log = () => {
    const now = Date.now();
    if (now - lastLog < 5000 && results.length < jobs.length) return;
    lastLog = now;
    const errs = results.filter((r) => r.outcome.error).length;
    process.stdout.write(`[sim] ${results.length}/${jobs.length} games, ${((now - t0) / 1000).toFixed(0)}s, errors ${errs}\n`);
  };

  if (workers <= 0) {
    for (const j of jobs) {
      if (Date.now() > deadline) break;
      results.push(runJob(j));
      log();
    }
  } else {
    await new Promise<void>((done) => {
      let live = 0;
      const self = fileURLToPath(import.meta.url);
      const dispatch = (w: Worker) => {
        if (next < jobs.length && Date.now() <= deadline) {
          w.postMessage(jobs[next++]!);
          return true;
        }
        void w.terminate();
        live -= 1;
        if (live === 0) done();
        return false;
      };
      for (let i = 0; i < Math.min(workers, jobs.length); i++) {
        const w = new Worker(self, { workerData: { worker: true } });
        live += 1;
        w.on("message", (r: JobResult) => {
          results.push(r);
          log();
          dispatch(w);
        });
        w.on("error", (e) => {
          process.stdout.write(`[sim] worker error: ${String(e)}\n`);
          live -= 1;
          if (live === 0) done();
        });
        dispatch(w);
      }
      if (live === 0) done();
    });
  }

  // Keep only complete seed blocks, so every policy has the same seats and seeds.
  const complete = (rs: JobResult[]) => {
    const byBlock = new Map<string, JobResult[]>();
    for (const r of rs) {
      const k = `${r.job.experiment}|${r.job.seats}|${r.job.block}`;
      byBlock.set(k, [...(byBlock.get(k) ?? []), r]);
    }
    const P = (b: JobResult[]) => (b[0]!.job.experiment === "rivals" ? RIVAL_IDS.length : LEVERAGE_POLICY_IDS.length);
    return [...byBlock.values()].filter((b) => new Set(b.map((x) => x.job.rotation)).size === P(b)).flat();
  };
  const kept = complete(results);
  if (json) writeFileSync(resolve(json), JSON.stringify(kept));
  const group = (exp: Job["experiment"]) => {
    const m = new Map<number, JobResult[]>();
    for (const r of kept.filter((x) => x.job.experiment === exp)) m.set(r.job.seats, [...(m.get(r.job.seats) ?? []), r]);
    for (const v of m.values()) v.sort((a, b) => a.job.id - b.job.id);
    return m;
  };
  const notes: string[] = [];
  if (kept.length < results.length) notes.push(`${results.length - kept.length} games from incomplete seed blocks (cut by the time budget) were dropped.`);
  const rep = buildReport({ date, leverage: group("leverage"), rivals: group("rivals"), wallSeconds: (Date.now() - t0) / 1000, workers: Math.max(1, workers), notes });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, rep.markdown);
  process.stdout.write(`[sim] wrote ${out}\n`);
  for (const [n, v] of rep.verdicts) process.stdout.write(`[sim] ${n} seats: debt always right = ${v.debtAlwaysRight}; interior optimum ${v.interiorOptimum}; cycle beats fixed ${v.cycleBeatsFixed}\n`);
}

if (isMainThread) {
  main().catch((e) => {
    process.stdout.write(`[sim] failed: ${e instanceof Error ? e.stack : String(e)}\n`);
    process.exit(1);
  });
} else {
  parentPort!.on("message", (job: Job) => {
    parentPort!.postMessage(runJob(job));
  });
}
