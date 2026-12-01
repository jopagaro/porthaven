/**
 * Strategy tournament (audit 5): eight archetypes at `master`, every k-subset of the eight
 * as a lineup (70 at 4 seats, 28 at 6), the seat order rotated by block, each lineup and
 * seed played under every rule set (paired). Must run from the patched bundle:
 *
 *   node --experimental-strip-types packages/sim/src/mp-strat-build.ts   (→ dist/mp-strat.mjs)
 *   node packages/sim/dist/mp-strat.mjs --rules V0,Cr --blocks 4:4,6:2 --workers 3 --minutes 20 --json out.json
 *   node packages/sim/dist/mp-strat.mjs --from-json a.json,b.json --out report.md
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { DIFFICULTIES } from "../../ai/src/index";
import { ARCHETYPES, archetypePersonality, hooksFor, type ArchetypeId } from "./mp-strat-archetypes";
import { playStratGame, stratEngine, type StratOutcome } from "./mp-strat-game";
import { applyVariant, patched, type Variant } from "./rescale-variants";
import { buildStratReport } from "./mp-strat-report";

declare const process: { argv: string[]; exit(code: number): never; stdout: { write(s: string): void } };

export const RULESETS: Record<string, Variant> = {
  V0: { id: "V0", text: "Today's rules." },
  // S3 (the rivals' 35% equity cap) is a rule on the AI rivals, not on human players; the
  // archetypes stand in for humans, so it is left out (it would only cap holder/trader/tycoon).
  Cr: { id: "Cr", text: "S2 town-sized companies (÷10) + R1a rent ≤ 1× assessed + rescale (S3 moot for human stand-ins).", coScale: 0.1, rentCapAssessed: 1, rescale: true },
  K15: { id: "K15", text: "As Cr, but companies at 0.15 of today's size (a company ≈ 1.5 wards).", coScale: 0.15, rentCapAssessed: 1, rescale: true },
  V0n: { id: "V0n", text: "Today's rules, instant victories off." },
};

export interface SJob {
  id: number;
  rules: string;
  seats: number;
  block: number;
  lineup: number;
  labels: ArchetypeId[];
  seed: number;
  cap: number;
  instant: boolean;
}
export interface SResult {
  job: SJob;
  o: StratOutcome;
}

function arg(name: string, dflt: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : dflt;
}

export function subsets<T>(xs: readonly T[], k: number): T[][] {
  const out: T[][] = [];
  const rec = (start: number, cur: T[]) => {
    if (cur.length === k) return void out.push([...cur]);
    for (let i = start; i < xs.length; i++) rec(i + 1, [...cur, xs[i]!]);
  };
  rec(0, []);
  return out;
}

function runJob(job: SJob): SResult {
  try {
    const v = RULESETS[job.rules]!;
    applyVariant(v);
    const seats = job.labels.map((label) => ({ label, brain: { personality: archetypePersonality(label), difficulty: DIFFICULTIES.master }, hooks: hooksFor(label) }));
    const o = playStratGame({ seed: job.seed, seats, maxQuarters: job.cap, engine: stratEngine(!!v.rescale), instant: job.instant });
    return { job, o };
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 300) : String(e);
    return { job, o: { seed: job.seed, quarters: 0, turns: 0, reason: "error", winner: null, leaderAtCap: null, unfinished: false, error: `uncaught: ${msg}`, seats: [], coRet: [], coPath: [], ms: 0 } };
  }
}

async function main(): Promise<void> {
  const out = resolve(arg("out", "mp-strat-report.md"));
  const fromJson = arg("from-json", "");
  if (fromJson) {
    const rs: SResult[] = [];
    let wall = 0;
    for (const f of fromJson.split(",").filter(Boolean)) {
      const d = JSON.parse(readFileSync(resolve(f), "utf8")) as { results: SResult[]; wall: number };
      rs.push(...d.results);
      wall += d.wall;
    }
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, buildStratReport(rs, wall));
    process.stdout.write(`[strat] wrote ${out} from ${rs.length} games\n`);
    return;
  }
  if (!patched()) throw new Error("run the patched bundle (mp-strat-build.ts → dist/mp-strat.mjs)");
  if (arg("debug", "")) {
    (globalThis as { __MPDBG?: Record<string, number> }).__MPDBG = {};
    const r = runJob({ id: 0, rules: arg("debug", "V0"), seats: 4, block: 0, lineup: 0, labels: ["balanced", "holder", "land", "tycoon"], seed: 7, cap: 12, instant: true });
    process.stdout.write(JSON.stringify({ q: r.o.quarters, err: r.o.error, co: r.o.coRet, ev: (globalThis as { __MPDBG?: unknown }).__MPDBG, seats: r.o.seats.map((s) => [s.label, s.flows, s.comp.slice(0, 3)]) }) + "\n");
    return;
  }
  const rules = arg("rules", "V0,Cr").split(",");
  const cap = Number(arg("cap", "100"));
  const workers = Math.min(3, Number(arg("workers", "3")));
  const minutes = Number(arg("minutes", "20"));
  const seedBase = Number(arg("seed", "51130"));
  const blockStart = Number(arg("block-start", "0"));
  const instant = arg("instant", "1") !== "0";
  const json = arg("json", "");
  const blocks = arg("blocks", "4:2").split(",").map((p) => p.split(":").map(Number) as [number, number]);
  // Block-major order so complete blocks finish first; rule sets interleaved within a lineup.
  const jobs: SJob[] = [];
  let id = 0;
  const maxB = Math.max(...blocks.map(([, b]) => b));
  for (let b = blockStart; b < blockStart + maxB; b++)
    for (const [n, nb] of blocks) {
      if (b - blockStart >= nb) continue;
      const fixed = arg("lineups", "") ? arg("lineups", "").split(";").map((l) => l.split(",") as ArchetypeId[]).filter((l) => l.length === n) : null;
      (fixed ?? subsets(ARCHETYPES, n)).forEach((sub, li) => {
        const rot = b % n;
        const labels = [...sub.slice(rot), ...sub.slice(0, rot)];
        const seed = seedBase + n * 1_000_003 + b * 10_007 + li * 101;
        for (const r of rules) jobs.push({ id: id++, rules: r, seats: n, block: b, lineup: li, labels, seed, cap, instant: r === "V0n" ? false : instant });
      });
    }
  const t0 = Date.now();
  const deadline = t0 + minutes * 60_000;
  const results: SResult[] = [];
  let next = 0;
  let lastLog = 0;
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
      w.on("message", (r: SResult) => {
        results.push(r);
        const now = Date.now();
        if (now - lastLog > 30000) {
          lastLog = now;
          process.stdout.write(`[strat] ${results.length}/${jobs.length} games, ${((now - t0) / 1000).toFixed(0)}s, errors ${results.filter((x) => x.o.error).length}\n`);
        }
        dispatch(w);
      });
      w.on("error", (e) => {
        process.stdout.write(`[strat] worker error: ${String(e)}\n`);
        live -= 1;
        if (live === 0) done();
      });
      dispatch(w);
    }
  });
  const wall = (Date.now() - t0) / 1000;
  process.stdout.write(`[strat] ${results.length} games in ${(wall / 60).toFixed(1)} min; ${next} of ${jobs.length} dispatched\n`);
  if (json) writeFileSync(resolve(json), JSON.stringify({ results, wall }));
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, buildStratReport(results, wall));
  process.stdout.write(`[strat] wrote ${out}\n`);
}

if (isMainThread) {
  main().catch((e) => {
    process.stdout.write(`[strat] failed: ${e instanceof Error ? e.stack : String(e)}\n`);
    process.exit(1);
  });
} else {
  parentPort!.on("message", (job: SJob) => parentPort!.postMessage(runJob(job)));
}
