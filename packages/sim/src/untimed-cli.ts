/**
 * Tournaments for the untimed rules (no time limit; last magnate standing).
 *
 *   npm run sim:untimed -w @lien/sim -- --minutes 13
 *   (or: npm run build:untimed -w @lien/sim && node packages/sim/dist/untimed.mjs ...)
 *
 * Options (blocks are "seats:blocks" lists; a block = one seed × 7 or 9 rotations):
 *   --len-blocks 2:60,4:60,6:15,8:15     section 1: rivals at normal, no instant victories
 *   --lev-blocks 2:30,4:30,6:8           section 2: leverage policies + pure traders at master
 *   --iv-blocks 2:20,4:20,6:6,8:6        section 3: rivals with Mayor + Monopolist on
 *   --press-blocks 4:15,6:6,8:4          section 4: rivals under each pressure option
 *   --cap 200                            harness safety cap, quarters
 *   --workers K --minutes M --seed S --out FILE --json FILE
 *   --from-json FILE                     rebuild the report from a dump, no replay
 */
import { availableParallelism } from "node:os";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { LEVERAGE_POLICY_IDS, RIVAL_IDS } from "../../ai/src/index";
import type { PressureId } from "./pressure";
import { TRADER_IDS, runJob, type JobResult } from "./run";
import { crnSchedule, interleaveWeighted, type Job } from "./schedule";
import { buildUntimedReport } from "./untimed";

declare const process: { argv: string[]; exit(code: number): never; stdout: { write(s: string): void } };

function arg(name: string, dflt: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : dflt;
}
function blocksArg(name: string, dflt: string): Array<[number, number]> {
  const v = arg(name, dflt);
  if (!v || v === "none") return [];
  return v.split(",").map((p) => p.split(":").map(Number) as [number, number]);
}

/** A game that throws outside the engine's refusal path is recorded as an error outcome, not lost with its worker. */
function safeRun(job: Job): JobResult {
  try {
    return runJob(job);
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 300) : String(e);
    return { job, outcome: { seed: job.seed, seats: [], winner: null, winnerLabel: null, reason: "error", unfinished: false, quarters: 0, turns: 0, snapshots: [], actions: 0, refusals: 0, phases: [], moneyGrowthBpPerYear: null, ms: 0, error: `uncaught: ${msg}` } };
  }
}

const LEV_LABELS = [...LEVERAGE_POLICY_IDS, ...TRADER_IDS];
const PRESSURES: PressureId[] = (arg("pressures", "landTax,stipendCut,credit,all")).split(",") as PressureId[];

function report(kept: JobResult[], opts: { date: string; cap: number; wall: number; workers: number; notes: string[]; out: string }): void {
  const bySeats = (tag: string) => {
    const m = new Map<number, JobResult[]>();
    for (const r of kept.filter((x) => x.job.tag === tag)) m.set(r.job.seats, [...(m.get(r.job.seats) ?? []), r]);
    for (const v of m.values()) v.sort((a, b) => a.job.id - b.job.id);
    return m;
  };
  const pressure = new Map<string, JobResult[]>();
  for (const r of kept.filter((x) => x.job.tag === "pressure")) {
    const k = `${r.job.seats}|${r.job.pressure}`;
    pressure.set(k, [...(pressure.get(k) ?? []), r]);
  }
  const md = buildUntimedReport({ date: opts.date, cap: opts.cap, wallSeconds: opts.wall, workers: opts.workers, notes: opts.notes, length: bySeats("length"), leverage: bySeats("leverage"), victories: bySeats("victories"), pressure });
  mkdirSync(dirname(opts.out), { recursive: true });
  writeFileSync(opts.out, md);
  process.stdout.write(`[sim] wrote ${opts.out}\n`);
}

async function main(): Promise<void> {
  const cap = Number(arg("cap", "200"));
  const workers = Number(arg("workers", String(Math.max(1, availableParallelism() - 1))));
  const minutes = Number(arg("minutes", "0"));
  const seedBase = Number(arg("seed", "20261127"));
  const date = arg("date", new Date().toISOString().slice(0, 10));
  const here = dirname(fileURLToPath(import.meta.url));
  const out = resolve(arg("out", resolve(here, "..", "reports", `untimed-${date}.md`)));
  const json = arg("json", "");
  const fromJson = arg("from-json", "");
  if (fromJson) {
    const dump = JSON.parse(readFileSync(resolve(fromJson), "utf8")) as { results: JobResult[]; wall: number; workers: number; notes: string[]; cap: number };
    report(dump.results, { date, cap: dump.cap, wall: dump.wall, workers: dump.workers, notes: dump.notes, out });
    return;
  }

  // Rivals' seeds per seat count are shared by sections 1, 3 and 4 (paired comparisons).
  const rivalSeed = (n: number) => seedBase + 7 + n * 100_019;
  const lists: Job[][] = [];
  let id = 0;
  const add = (l: Job[]) => {
    id += l.length;
    lists.push(l);
  };
  for (const [n, b] of blocksArg("len-blocks", "2:60,4:60,6:15,8:15"))
    add(crnSchedule({ experiment: "rivals", policies: RIVAL_IDS, seats: n, blocks: b, seedBase: rivalSeed(n), difficulty: "normal", startId: id, extras: { tag: "length", maxQuarters: cap } }));
  for (const [n, b] of blocksArg("lev-blocks", "2:30,4:30,6:8"))
    add(crnSchedule({ experiment: "leverage", policies: LEV_LABELS, seats: n, blocks: b, seedBase: seedBase + n * 100_003, difficulty: "master", startId: id, extras: { tag: "leverage", maxQuarters: cap } }));
  for (const [n, b] of blocksArg("iv-blocks", "2:20,4:20,6:6,8:6"))
    add(crnSchedule({ experiment: "rivals", policies: RIVAL_IDS, seats: n, blocks: b, seedBase: rivalSeed(n), difficulty: "normal", startId: id, extras: { tag: "victories", maxQuarters: cap, instantVictories: ["mayor", "monopolist"] } }));
  for (const [n, b] of blocksArg("press-blocks", "4:15,6:6,8:4"))
    for (const p of PRESSURES)
      add(crnSchedule({ experiment: "rivals", policies: RIVAL_IDS, seats: n, blocks: b, seedBase: rivalSeed(n), difficulty: "normal", startId: id, extras: { tag: "pressure", maxQuarters: cap, pressure: p } }));
  let jobs = interleaveWeighted(lists);
  const idsFrom = arg("ids-from", "");
  if (idsFrom) {
    const want = new Set(JSON.parse(readFileSync(resolve(idsFrom), "utf8")) as number[]);
    jobs = jobs.filter((j) => want.has(j.id));
  }
  const prior: JobResult[] = arg("merge", "") ? (JSON.parse(readFileSync(resolve(arg("merge", "")), "utf8")) as { results: JobResult[] }).results : [];
  const priorMeta = arg("merge", "") ? (JSON.parse(readFileSync(resolve(arg("merge", "")), "utf8")) as { wall: number; notes: string[] }) : null;
  const listIds = arg("list-ids", "");
  if (listIds) {
    writeFileSync(resolve(listIds), JSON.stringify(arg("full-jobs", "") ? jobs : jobs.map((j) => j.id)));
    return;
  }

  const t0 = Date.now();
  const deadline = minutes > 0 ? t0 + minutes * 60_000 : Infinity;
  const results: JobResult[] = [];
  let next = 0;
  let lastLog = 0;
  const log = () => {
    const now = Date.now();
    if (now - lastLog < 10000 && results.length < jobs.length) return;
    lastLog = now;
    const errs = results.filter((r) => r.outcome.error).length;
    process.stdout.write(`[sim] ${results.length}/${jobs.length} games, ${((now - t0) / 1000).toFixed(0)}s, errors ${errs}\n`);
  };
  if (workers <= 0) {
    for (const j of jobs) {
      if (Date.now() > deadline) break;
      results.push(safeRun(j));
      log();
    }
  } else {
    await new Promise<void>((done) => {
      let live = 0;
      const self = fileURLToPath(import.meta.url);
      const dispatch = (w: Worker) => {
        if (next < jobs.length && Date.now() <= deadline) {
          w.postMessage(jobs[next++]!);
          return;
        }
        void w.terminate();
        live -= 1;
        if (live === 0) done();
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

  // Keep only complete seed blocks (every rotation played).
  const byBlock = new Map<string, JobResult[]>();
  for (const r of [...prior, ...results]) {
    const k = `${r.job.tag}|${r.job.pressure ?? ""}|${r.job.seats}|${r.job.block}`;
    byBlock.set(k, [...(byBlock.get(k) ?? []), r]);
  }
  const P = (r: JobResult) => (r.job.experiment === "rivals" ? RIVAL_IDS.length : LEV_LABELS.length);
  const kept = [...byBlock.values()].filter((b) => new Set(b.map((x) => x.job.rotation)).size === P(b[0]!)).flat();
  const notes: string[] = priorMeta ? [...priorMeta.notes] : [];
  if (kept.length < results.length + prior.length) notes.push(`${results.length + prior.length - kept.length} games from incomplete seed blocks (cut by the time budget) were dropped.`);
  if (next < jobs.length && !priorMeta) notes.push(`The time budget stopped dispatch after ${next} of ${jobs.length} scheduled games; every section was cut in proportion (weighted interleave).`);
  const wall = (Date.now() - t0) / 1000 + (priorMeta?.wall ?? 0);
  const w = Math.max(1, workers);
  if (json) writeFileSync(resolve(json), JSON.stringify({ results: kept, wall, workers: w, notes, cap }));
  report(kept, { date, cap, wall, workers: w, notes, out });
}

if (isMainThread) {
  main().catch((e) => {
    process.stdout.write(`[sim] failed: ${e instanceof Error ? e.stack : String(e)}\n`);
    process.exit(1);
  });
} else {
  parentPort!.on("message", (job: Job) => {
    parentPort!.postMessage(safeRun(job));
  });
}
