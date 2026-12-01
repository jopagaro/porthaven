/**
 * The M1 multiplayer study (mp-sim-*). Run only from the patched bundle:
 *
 *   node --experimental-strip-types packages/sim/src/mp-sim-build.ts         (→ dist/mp-sim.mjs)
 *   node packages/sim/dist/mp-sim.mjs --mode rivals --rules V0,Cr,M1 --blocks 4:10,6:2 --workers 3 --minutes 18 --json r.json
 *   node packages/sim/dist/mp-sim.mjs --mode rr --rules M1 --rot 1 --six 1 --workers 3 --json rr.json
 *   node packages/sim/dist/mp-sim.mjs --mode h2h --arch holder,keys --rules M1 --games 40 --workers 3 --json h.json
 *   node packages/sim/dist/mp-sim.mjs --mode smoke --rules C0,M1 --games 6
 *
 * Every job is played under every listed rule set with the same seed, lineup and seat order
 * (paired). Jobs are ordered lineup-major so a run cut short by --minutes stays balanced.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { DIFFICULTIES } from "../../ai/src/index";
import { RIVAL_LABELS, SIM_ARCHETYPES, simHooks, simPersonality, type SimArchetype } from "./mp-sim-hooks";
import { playSimGame, type SimOutcome } from "./mp-sim-game";
import { stratEngine } from "./mp-strat-game";
import { SIM_RULES, applySim } from "./mp-sim-variants";
import { patched } from "./rescale-variants";

declare const process: { argv: string[]; exit(code: number): never; stdout: { write(s: string): void } };

export interface MJob {
  id: number;
  mode: string;
  rules: string;
  seats: number;
  group: string;
  labels: SimArchetype[];
  seed: number;
  cap: number;
}
export interface MResult {
  job: MJob;
  o: SimOutcome;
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
    const v = SIM_RULES[job.rules];
    if (!v) throw new Error(`unknown rules ${job.rules}`);
    const phase = applySim(v, job.seed);
    const seats = job.labels.map((label) => ({ label, brain: { personality: simPersonality(label, v), difficulty: DIFFICULTIES.master }, hooks: simHooks(label, v) }));
    const o = playSimGame({ seed: job.seed, seats, maxQuarters: v.bell ? 13 : job.cap, engine: stratEngine(!!v.rescale), variant: v, startPhase: phase });
    return { job, o };
  } catch (e) {
    const msg = e instanceof Error ? (e.stack ?? e.message).slice(0, 600) : String(e);
    return { job, o: { error: `uncaught: ${msg}`, ending: "error", seats: [], cos: [] } as unknown as SimOutcome };
  }
}

function buildJobs(): MJob[] {
  const mode = arg("mode", "rivals");
  const rules = arg("rules", "V0,M1").split(",");
  const cap = Number(arg("cap", "100"));
  const seedBase = Number(arg("seed", "61130"));
  const jobs: MJob[] = [];
  let id = 0;
  const push = (seats: number, group: string, labels: SimArchetype[], seed: number) => {
    for (const r of rules) jobs.push({ id: id++, mode, rules: r, seats, group, labels, seed, cap });
  };
  if (mode === "rivals") {
    // The seven rivals rotated through the seats (crnSchedule's strides), one seed a block.
    const blocks = arg("blocks", "4:4").split(",").map((p) => p.split(":").map(Number) as [number, number]);
    const P = RIVAL_LABELS.length;
    const maxB = Math.max(...blocks.map(([, b]) => b));
    for (let b = 0; b < maxB; b++)
      for (const [n, nb] of blocks) {
        if (b >= nb) continue;
        const k = [1, 2, 3][b % 3]!;
        const seed = (seedBase + n * 1_000_003 + b * 7919) >>> 0;
        for (let r = 0; r < P; r++) push(n, `rivals${n}`, Array.from({ length: n }, (_, i) => RIVAL_LABELS[(r + i * k) % P]!), seed + r);
      }
  } else if (mode === "rr") {
    const rot = Number(arg("rot", "1"));
    const six = Number(arg("six", "0"));
    const four = Number(arg("four", "1"));
    const lim = Number(arg("limit", "100000"));
    const subs4 = four ? subsets(SIM_ARCHETYPES, 4) : [];
    const subs6 = six ? subsets(SIM_ARCHETYPES, 6) : [];
    for (let b = 0; b < Math.max(rot, six); b++) {
      if (b < rot)
        subs4.slice(0, lim).forEach((sub, li) => {
          const r = (b + li) % 4;
          push(4, "rr4", [...sub.slice(r), ...sub.slice(0, r)], (seedBase + 4 * 1_000_003 + b * 10_007 + li * 101) >>> 0);
        });
      if (b < six)
        subs6.slice(0, lim).forEach((sub, li) => {
          const r = (b + li) % 6;
          push(6, "rr6", [...sub.slice(r), ...sub.slice(0, r)], (seedBase + 6 * 1_000_003 + b * 10_007 + li * 101) >>> 0);
        });
    }
  } else if (mode === "h2h") {
    const arch = arg("arch", "holder").split(",") as SimArchetype[];
    const ctrl = arg("ctrl", "dev40") as SimArchetype;
    const games = Number(arg("games", "40"));
    for (let gI = 0; gI < games; gI++)
      for (const a of arch) {
        const labels: SimArchetype[] = gI % 2 === 0 ? [a, ctrl, a, ctrl] : [ctrl, a, ctrl, a];
        push(4, `h2h:${a}`, labels, (seedBase + 77_777 + gI * 4093) >>> 0);
      }
  } else if (mode === "appetite") {
    const games = Number(arg("games", "40"));
    const L = ["c0", "c20", "c40", "c60"] as SimArchetype[];
    for (let gI = 0; gI < games; gI++) {
      const r = gI % 4;
      push(4, "appetite", [...L.slice(r), ...L.slice(0, r)], (seedBase + 55_555 + Math.floor(gI / 4) * 3001) >>> 0);
    }
  } else if (mode === "smoke") {
    const games = Number(arg("games", "4"));
    const lineup = arg("lineup", "keys,holder,landLev,financier").split(",") as SimArchetype[];
    for (let gI = 0; gI < games; gI++) {
      const r = gI % lineup.length;
      push(lineup.length, "smoke", [...lineup.slice(r), ...lineup.slice(0, r)], (seedBase + gI * 131) >>> 0);
    }
  }
  return jobs;
}

async function main(): Promise<void> {
  if (!patched()) throw new Error("run the patched bundle (mp-sim-build.ts → dist/mp-sim.mjs)");
  const jobs = buildJobs();
  const workers = Math.min(3, Number(arg("workers", "3")));
  const minutes = Number(arg("minutes", "18"));
  const json = arg("json", "");
  const t0 = Date.now();
  const deadline = t0 + minutes * 60_000;
  const results: MResult[] = [];
  let next = 0;
  let lastLog = 0;
  process.stdout.write(`[mp-sim] ${jobs.length} jobs, ${workers} workers, ${minutes} min\n`);
  if (workers <= 0) {
    for (const j of jobs) results.push(runJob(j));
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
          if (now - lastLog > 30000) {
            lastLog = now;
            process.stdout.write(`[mp-sim] ${results.length}/${jobs.length} games, ${((now - t0) / 1000).toFixed(0)}s, errors ${results.filter((x) => x.o.error).length}\n`);
          }
          dispatch(w);
        });
        w.on("error", (e) => {
          process.stdout.write(`[mp-sim] worker error: ${String(e)}\n`);
          live -= 1;
          if (live === 0) done();
        });
        dispatch(w);
      }
    });
  const wall = (Date.now() - t0) / 1000;
  // Keep only complete pairs (every rule set of a lineup finished).
  const byKey = new Map<string, MResult[]>();
  for (const r of results) {
    const k = `${r.job.group}|${r.job.seed}|${r.job.labels.join(",")}`;
    (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(r);
  }
  const nr = arg("rules", "V0,M1").split(",").length;
  const paired = [...byKey.values()].filter((xs) => xs.length === nr).flat();
  process.stdout.write(`[mp-sim] ${results.length} games (${paired.length} in complete pairs) in ${(wall / 60).toFixed(1)} min; errors ${results.filter((x) => x.o.error).length}\n`);
  for (const r of results.filter((x) => x.o.error).slice(0, 5)) process.stdout.write(`  error ${r.job.rules} seed ${r.job.seed}: ${r.o.error}\n`);
  if (json) writeFileSync(resolve(json), JSON.stringify({ results: paired, wall, args: process.argv.slice(2) }));
  if (arg("print", "")) for (const r of results) process.stdout.write(JSON.stringify({ rules: r.job.rules, labels: r.job.labels, q: r.o.quarters, turns: r.o.turns, end: r.o.ending, win: r.o.winner, err: r.o.error, worth: r.o.seats.map((s) => s.worth), keys: r.o.seats.map((s) => s.maxKeys), loans: r.o.loans, tenders: r.o.tenders?.length, basket: r.o.basketTR?.toFixed(2), maxPay: r.o.maxPayment, phase: r.o.startPhase }) + "\n");
}

if (isMainThread) {
  main().catch((e) => {
    process.stdout.write(`[mp-sim] failed: ${e instanceof Error ? e.stack : String(e)}\n`);
    process.exit(1);
  });
} else {
  parentPort!.on("message", (job: MJob) => parentPort!.postMessage(runJob(job)));
}
