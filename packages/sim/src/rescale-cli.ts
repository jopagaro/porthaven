/**
 * Economy-rescale study (reports/rescale-2026-11-30.md): stock, rent-tail and income
 * variants under the untimed rules, as sim-only rule variants. Must run from the
 * patched bundle:
 *
 *   node --experimental-strip-types packages/sim/src/rescale-build.ts   (→ packages/sim/dist/rescale.mjs)
 *   node packages/sim/dist/rescale.mjs --variants V0,S1,S2 --blocks 4:15,2:6,6:3 --minutes 20 --json out.json
 *
 * Options:
 *   --variants LIST    ids from rescale-variants.ts, or combos "ID=A+B[+rescale]"
 *   --blocks 4:15,...  rivals (seven, rotated) at --difficulty (default hard = "Magnate")
 *   --lev-blocks 4:20  the §14.1 leverage test (seven L-policies at master) for --lev-variants
 *   --lev-variants LIST
 *   --cap 200 --workers K --minutes M --seed S --json FILE --merge FILE[,FILE] --from-json FILE[,FILE] --out FILE
 */
import { availableParallelism } from "node:os";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { DIFFICULTIES, LEVERAGE_POLICY_IDS, RIVAL_IDS, leveragePolicy, type RivalId } from "../../ai/src/index";
import { RESCALE, VARIANTS, applyVariant, combo, engineFor, patched, rivalPersonality, type Variant } from "./rescale-variants";
import { playRescaleGame } from "./rescale-game";
import { buildRescaleReport, type RJob, type RResult } from "./rescale-report";
import { crnSchedule, interleaveWeighted } from "./schedule";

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

export function parseVariants(list: string): Variant[] {
  if (!list || list === "none") return [];
  return list.split(",").map((tok) => {
    const [id, def] = tok.split("=");
    if (!def) {
      const x = VARIANTS.find((y) => y.id === id);
      if (!x) throw new Error(`unknown variant ${id}`);
      return x;
    }
    const parts = def.split("+");
    const resc = parts.includes("rescale");
    return combo(id!, parts.filter((p) => p !== "rescale"), resc ? RESCALE : {});
  });
}

function runJob(job: RJob): RResult {
  try {
    applyVariant(job.variant);
    const difficulty = DIFFICULTIES[job.difficulty];
    const seats = job.labels.map((label) => {
      if (job.experiment === "rivals") return { label, brain: { personality: rivalPersonality(label as RivalId, job.variant), difficulty } };
      const p = leveragePolicy(label as (typeof LEVERAGE_POLICY_IDS)[number]);
      const cap = job.variant.equityCapBp;
      return { label, brain: { personality: cap === undefined ? p : { ...p, equityCapBp: Math.min(p.equityCapBp, cap) }, difficulty } };
    });
    const outcome = playRescaleGame({ seed: job.seed, seats, maxQuarters: job.maxQuarters ?? 200, engine: engineFor(job.variant) });
    return { job, outcome };
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 300) : String(e);
    return { job, outcome: { seed: job.seed, seats: [], winner: null, winnerLabel: null, reason: "error", unfinished: false, quarters: 0, turns: 0, snapshots: [], actions: 0, refusals: 0, phases: [], moneyGrowthBpPerYear: null, ms: 0, error: `uncaught: ${msg}`, x: null as never } };
  }
}

function loadDumps(list: string): { results: RResult[]; wall: number } {
  const out: RResult[] = [];
  let wall = 0;
  for (const f of list.split(",").filter(Boolean)) {
    const d = JSON.parse(readFileSync(resolve(f), "utf8")) as { results: RResult[]; wall: number };
    out.push(...d.results);
    wall += d.wall;
  }
  return { results: out, wall };
}

async function main(): Promise<void> {
  const cap = Number(arg("cap", "200"));
  const workers = Number(arg("workers", String(Math.max(1, availableParallelism() - 1))));
  const minutes = Number(arg("minutes", "0"));
  const seedBase = Number(arg("seed", "20261130"));
  const date = arg("date", new Date().toISOString().slice(0, 10));
  const here = dirname(fileURLToPath(import.meta.url));
  const out = resolve(arg("out", resolve(here, "..", "reports", `rescale-${date}.md`)));
  const json = arg("json", "");
  const fromJson = arg("from-json", "");
  if (fromJson) {
    const d = loadDumps(fromJson);
    const md = buildRescaleReport({ date, cap, wallSeconds: d.wall, workers, results: d.results });
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, md);
    process.stdout.write(`[sim] wrote ${out}\n`);
    return;
  }
  if (!patched()) throw new Error("run the patched bundle (rescale-build.ts → dist/rescale.mjs); the variants need its source patches");

  const difficulty = arg("difficulty", "hard") as RJob["difficulty"];
  const variants = parseVariants(arg("variants", "V0"));
  const levVariants = parseVariants(arg("lev-variants", "none"));
  const lists: RJob[][] = [];
  let id = 0;
  for (const [n, b] of blocksArg("blocks", "4:15"))
    for (const v of variants) {
      const l = crnSchedule({ experiment: "rivals", policies: RIVAL_IDS, seats: n, blocks: b, seedBase: seedBase + 7 + n * 100_019, difficulty, startId: id, extras: { tag: "main", maxQuarters: cap } }).map((j) => ({ ...j, variant: v }));
      id += l.length;
      lists.push(l);
    }
  for (const [n, b] of blocksArg("lev-blocks", "none"))
    for (const v of levVariants) {
      const l = crnSchedule({ experiment: "leverage", policies: LEVERAGE_POLICY_IDS, seats: n, blocks: b, seedBase: seedBase + n * 100_003, difficulty: "master", startId: id, extras: { tag: "leverage", maxQuarters: cap } }).map((j) => ({ ...j, variant: v }));
      id += l.length;
      lists.push(l);
    }
  const jobs = interleaveWeighted(lists) as RJob[];
  const prior = arg("merge", "") ? loadDumps(arg("merge", "")) : { results: [], wall: 0 };

  const t0 = Date.now();
  const deadline = minutes > 0 ? t0 + minutes * 60_000 : Infinity;
  const results: RResult[] = [];
  let next = 0;
  let lastLog = 0;
  const log = () => {
    const now = Date.now();
    if (now - lastLog < 15000 && results.length < jobs.length) return;
    lastLog = now;
    process.stdout.write(`[sim] ${results.length}/${jobs.length} games, ${((now - t0) / 1000).toFixed(0)}s, errors ${results.filter((r) => r.outcome.error).length}\n`);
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
          return;
        }
        void w.terminate();
        live -= 1;
        if (live === 0) done();
      };
      for (let i = 0; i < Math.min(workers, jobs.length); i++) {
        const w = new Worker(self, { workerData: { worker: true } });
        live += 1;
        w.on("message", (r: RResult) => {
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
  // Keep complete seed blocks only (every rotation played), so every variant stays paired.
  const byBlock = new Map<string, RResult[]>();
  for (const r of [...prior.results, ...results]) {
    const k = `${r.job.tag}|${r.job.variant.id}|${r.job.seats}|${r.job.block}`;
    byBlock.set(k, [...(byBlock.get(k) ?? []), r]);
  }
  const P = (r: RResult) => (r.job.experiment === "rivals" ? RIVAL_IDS.length : LEVERAGE_POLICY_IDS.length);
  const kept = [...byBlock.values()].filter((b) => new Set(b.map((x) => x.job.rotation)).size === P(b[0]!)).flat();
  const wall = (Date.now() - t0) / 1000 + prior.wall;
  process.stdout.write(`[sim] kept ${kept.length} of ${results.length + prior.results.length} games; ${next} of ${jobs.length} dispatched; ${(wall / 60).toFixed(1)} min\n`);
  if (json) writeFileSync(resolve(json), JSON.stringify({ results: kept, wall }));
  const md = buildRescaleReport({ date, cap, wallSeconds: wall, workers: Math.max(1, workers), results: kept });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, md);
  process.stdout.write(`[sim] wrote ${out}\n`);
}

if (isMainThread) {
  main().catch((e) => {
    process.stdout.write(`[sim] failed: ${e instanceof Error ? e.stack : String(e)}\n`);
    process.exit(1);
  });
} else {
  parentPort!.on("message", (job: RJob) => {
    parentPort!.postMessage(runJob(job));
  });
}
