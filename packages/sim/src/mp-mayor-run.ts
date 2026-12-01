/**
 * The Mayoralty study (b-mayor-spec.md). Run only from the patched bundle:
 *
 *   node --experimental-strip-types packages/sim/src/mp-mayor-bundle.ts      (→ dist/mp-mayor.mjs)
 *   node packages/sim/dist/mp-mayor.mjs --mode smoke --rules P0,PM --games 4 --workers 3
 *   node packages/sim/dist/mp-mayor.mjs --mode rivals --rules P0,PM,PM-G,PM-T30,PM-T30-G --blocks 4:20,6:6 --workers 3 --minutes 18 --json r1.json
 *   node packages/sim/dist/mp-mayor.mjs --mode rr --rules … --rot 4 --six 6 --json r2.json
 *   node packages/sim/dist/mp-mayor.mjs --mode h2h --pairs boss:land,boss:landLev --games 100 --rules … --json r3.json
 *
 * Every job is played under every listed rule set with the same seed, lineup and seat order
 * (paired). Jobs are lineup-major so a run cut short by --minutes stays balanced.
 */
import "./mp-mayor-rules";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { DIFFICULTIES } from "../../ai/src/index";
import { MAYOR_ARCH, mayorHooks, mayorPersonality, RIVALS_ALL, type MayorLabel } from "./mp-mayor-hooks";
import { playMayor, type POutcome } from "./mp-mayor-play";
import { ruleOf } from "./mp-mayor-variants";
import { stratEngine } from "./mp-strat-game";
import { applySim } from "./mp-sim-variants";
import { patched } from "./rescale-variants";

declare const process: { argv: string[]; exit(code: number): never; stdout: { write(s: string): void } };

export interface MJob {
  id: number;
  mode: string;
  rules: string;
  seats: number;
  group: string;
  labels: MayorLabel[];
  seed: number;
  cap: number;
}
export interface MResult {
  job: MJob;
  o: POutcome;
}

function arg(name: string, dflt: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : dflt;
}

function subsets<T>(xs: readonly T[], k: number): T[][] {
  const out: T[][] = [];
  const rec = (start: number, cur: T[]) => {
    if (cur.length === k) return void out.push([...cur]);
    for (let i = start; i < xs.length; i++) rec(i + 1, [...cur, xs[i]!]);
  };
  rec(0, []);
  return out;
}

export function runJob(job: MJob): MResult {
  try {
    const v = ruleOf(job.rules);
    if (!v) throw new Error(`unknown rules ${job.rules}`);
    const phase = applySim(v, job.seed);
    const seats = job.labels.map((label) => ({ label, brain: { personality: mayorPersonality(label, v), difficulty: DIFFICULTIES.master }, hooks: mayorHooks(label, v) }));
    const o = playMayor({ seed: job.seed, seats, maxQuarters: job.cap, engine: stratEngine(!!v.rescale), variant: v, startPhase: phase });
    return { job, o };
  } catch (e) {
    const msg = e instanceof Error ? (e.stack ?? e.message).slice(0, 600) : String(e);
    return { job, o: { error: `uncaught: ${msg}`, ending: "error", seats: [] } as unknown as POutcome };
  }
}

function buildJobs(): MJob[] {
  const mode = arg("mode", "smoke");
  const rules = arg("rules", "P0,PM").split(",");
  const cap = Number(arg("cap", "40"));
  const seedBase = Number(arg("seed", "91201"));
  const jobs: MJob[] = [];
  let id = 0;
  const push = (seats: number, group: string, labels: MayorLabel[], seed: number) => {
    for (const r of rules) jobs.push({ id: id++, mode, rules: r, seats, group, labels, seed, cap });
  };
  if (mode === "rivals") {
    const blocks = arg("blocks", "4:4").split(",").map((p) => p.split(":").map(Number) as [number, number]);
    const P = RIVALS_ALL.length;
    const maxB = Math.max(...blocks.map(([, b]) => b));
    for (let b = 0; b < maxB; b++)
      for (const [n, nb] of blocks) {
        if (b >= nb) continue;
        const k = [1, 2, 3][b % 3]!;
        const seed = (seedBase + n * 1_000_003 + b * 7919) >>> 0;
        for (let r = 0; r < P; r++) push(n, `rivals${n}`, Array.from({ length: n }, (_, i) => RIVALS_ALL[(r + i * k) % P]!), seed + r);
      }
  } else if (mode === "rr") {
    const rot = Number(arg("rot", "1"));
    const six = Number(arg("six", "0"));
    const subs4 = subsets(MAYOR_ARCH, 4);
    const subs6 = subsets(MAYOR_ARCH, 6);
    for (let b = 0; b < Math.max(rot, six); b++) {
      if (b < rot)
        subs4.forEach((sub, li) => {
          const r = (b + li) % 4;
          push(4, "rr4", [...sub.slice(r), ...sub.slice(0, r)], (seedBase + 4 * 1_000_003 + b * 10_007 + li * 101) >>> 0);
        });
      if (b < six)
        subs6.forEach((sub, li) => {
          const r = (b + li) % 6;
          push(6, "rr6", [...sub.slice(r), ...sub.slice(0, r)], (seedBase + 6 * 1_000_003 + b * 10_007 + li * 101) >>> 0);
        });
    }
  } else if (mode === "h2h") {
    const pairs = arg("pairs", "boss:land").split(",").map((p) => p.split(":") as [MayorLabel, MayorLabel]);
    const games = Number(arg("games", "40"));
    for (let gI = 0; gI < games; gI++)
      for (const [a, b] of pairs) {
        const labels: MayorLabel[] = gI % 2 === 0 ? [a, b, a, b] : [b, a, b, a];
        push(4, `h2h:${a}:${b}`, labels, (seedBase + 77_777 + gI * 4093) >>> 0);
      }
  } else if (mode === "smoke") {
    const games = Number(arg("games", "4"));
    const lineup = arg("lineup", "boss,market,politician,land").split(",") as MayorLabel[];
    for (let gI = 0; gI < games; gI++) {
      const r = gI % lineup.length;
      push(lineup.length, `smoke:${lineup.join("+")}`, [...lineup.slice(r), ...lineup.slice(0, r)], (seedBase + gI * 131) >>> 0);
    }
  }
  const lim = Number(arg("limit", "0"));
  return lim > 0 ? jobs.slice(0, lim * rules.length) : jobs;
}

async function main(): Promise<void> {
  if (!patched()) throw new Error("run the patched bundle (mp-mayor-bundle.ts → dist/mp-mayor.mjs)");
  const jobs = buildJobs();
  const workers = Math.min(3, Number(arg("workers", "3")));
  const minutes = Number(arg("minutes", "18"));
  const json = arg("json", "");
  const t0 = Date.now();
  const deadline = t0 + minutes * 60_000;
  const results: MResult[] = [];
  let next = 0;
  let lastLog = 0;
  process.stdout.write(`[mp-mayor] ${jobs.length} jobs, ${workers} workers, ${minutes} min\n`);
  if (workers <= 0) {
    for (const j of jobs) {
      if (Date.now() > deadline) break;
      results.push(runJob(j));
    }
  } else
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
        w.on("message", (r: MResult) => {
          results.push(r);
          const now = Date.now();
          if (now - lastLog > 60000) {
            lastLog = now;
            process.stdout.write(`[mp-mayor] ${results.length}/${jobs.length} games, ${((now - t0) / 1000).toFixed(0)}s, errors ${results.filter((x) => x.o.error).length}\n`);
          }
          dispatch(w);
        });
        w.on("error", (e) => {
          process.stdout.write(`[mp-mayor] worker error: ${String(e)}\n`);
          live -= 1;
          if (live === 0) done();
        });
        dispatch(w);
      }
    });
  const wall = (Date.now() - t0) / 1000;
  const byKey = new Map<string, MResult[]>();
  for (const r of results) {
    const k = `${r.job.group}|${r.job.seed}|${r.job.labels.join(",")}`;
    (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(r);
  }
  const nr = arg("rules", "P0,PM").split(",").length;
  const paired = [...byKey.values()].filter((xs) => xs.length === nr).flat();
  process.stdout.write(`[mp-mayor] ${results.length} games (${paired.length} in complete pairs) in ${(wall / 60).toFixed(1)} min; errors ${results.filter((x) => x.o.error).length}\n`);
  for (const r of results.filter((x) => x.o.error).slice(0, 5)) process.stdout.write(`  error ${r.job.rules} seed ${r.job.seed}: ${r.o.error}\n`);
  if (json) writeFileSync(resolve(json), JSON.stringify({ results: paired, wall, args: process.argv.slice(2) }));
  if (arg("print", ""))
    for (const r of results)
      process.stdout.write(
        JSON.stringify({ rules: r.job.rules, labels: r.job.labels, q: r.o.quarters, turns: r.o.turns, end: r.o.ending, win: r.o.winner, rich: r.o.winnerWasRichest, err: r.o.error, ms: r.o.ms, elec: r.o.elections?.length, nc: r.o.nc, lev: r.o.leverLog?.length, dark: r.o.darkLog?.length, ev: r.o.ev, hook: r.o.seats?.map((s) => s.hook) }) + "\n",
      );
}

if (isMainThread) {
  main().catch((e) => {
    process.stdout.write(`[mp-mayor] failed: ${e instanceof Error ? e.stack : String(e)}\n`);
    process.exit(1);
  });
} else {
  parentPort!.on("message", (job: MJob) => parentPort!.postMessage(runJob(job)));
}
