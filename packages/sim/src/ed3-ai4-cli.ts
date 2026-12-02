/**
 * A copy of ed3-cli.ts with more seeds for the round robin, for AI tuning: rr4b and rr4c are rr4
 * on other seeds (71001…, 72001…), h2hb is h2h on 81001…. Built by ed3-ai4-build.ts.
 *
 * Edition-3 simulation round (the real engine, the shipped AI; variants by bundle-time rewrites only).
 * Build with ed3-build.ts, then:
 *
 *   node packages/sim/dist/ed3.mjs --variants SHIP,V1 --groups rot4,rot6 --n4 300 --n6 120 \
 *     --threads 3 --minutes 20 --out /path/results.jsonl
 *
 * Groups: rot4 / rot6 (the 7 stock rivals rotated by seed), rr4 (every 4 of the 7 rivals, two seat
 * orders), h2h (Brask ×2 against Ashgrove ×2). Paired seeds: every variant plays the same seeds.
 * Jobs already in --out are skipped, so a run that hits its time limit resumes where it stopped.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { cpus } from "node:os";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { RIVAL_IDS, type RivalId } from "../../ai/src/index";
import { VARIANTS, playEd3, type Ed3Job } from "./ed3-game";

type G = typeof globalThis & { __ED3V?: Record<string, unknown> };

function jobsFor(variant: string, groups: string[], n4: number, n6: number): Ed3Job[] {
  const out: Ed3Job[] = [];
  const R = RIVAL_IDS as readonly RivalId[];
  for (const g of groups) {
    if (g === "rot4" || g === "rot6") {
      const seats = g === "rot4" ? 4 : 6;
      const n = g === "rot4" ? n4 : n6;
      const base = g === "rot4" ? 40_000 : 60_000;
      for (let i = 1; i <= n; i++) {
        const seed = base + i;
        out.push({ variant, group: g, seed, labels: Array.from({ length: seats }, (_, k) => R[(k + seed) % R.length]!) });
      }
    } else if (g === "rr4" || g === "rr4b" || g === "rr4c") {
      let seed = g === "rr4" ? 70_000 : g === "rr4b" ? 71_000 : 72_000;
      for (let a = 0; a < 7; a++)
        for (let b = a + 1; b < 7; b++)
          for (let c = b + 1; c < 7; c++)
            for (let d = c + 1; d < 7; d++)
              for (const rev of [false, true]) {
                const l = [R[a]!, R[b]!, R[c]!, R[d]!];
                out.push({ variant, group: g, seed: ++seed, labels: rev ? l.reverse() : l });
              }
    } else if (g === "h2h" || g === "h2hb") {
      for (let i = 1; i <= n4; i++) {
        const seed = (g === "h2h" ? 80_000 : 81_000) + i;
        out.push({ variant, group: g, seed, labels: i % 2 ? ["brask", "ashgrove", "brask", "ashgrove"] : ["ashgrove", "brask", "ashgrove", "brask"] });
      }
    }
  }
  return out;
}

const key = (j: Ed3Job) => `${j.variant}|${j.group}|${j.seed}`;

if (isMainThread) {
  const args = process.argv.slice(2);
  const arg = (k: string, d: string) => {
    const i = args.indexOf(`--${k}`);
    return i >= 0 ? args[i + 1]! : d;
  };
  const variants = arg("variants", "SHIP").split(",");
  const groups = arg("groups", "rot4,rot6").split(",");
  const n4 = Number(arg("n4", "300"));
  const n6 = Number(arg("n6", "120"));
  const threads = Math.min(3, Number(arg("threads", "3")), cpus().length);
  const minutes = Number(arg("minutes", "20"));
  const outFile = arg("out", "ed3.jsonl");
  const capQ = Number(arg("capq", "60"));
  for (const v of variants) if (!VARIANTS[v]) throw new Error(`unknown variant ${v}`);
  const done = new Set<string>();
  if (existsSync(outFile))
    for (const line of readFileSync(outFile, "utf8").split("\n"))
      if (line.trim()) {
        const r = JSON.parse(line) as { job: Ed3Job };
        done.add(key(r.job));
      }
  // Interleave variants seed by seed so a time-limited run keeps the pairs together.
  const per = variants.map((v) => jobsFor(v, groups, n4, n6));
  const queue: Ed3Job[] = [];
  for (let i = 0; i < Math.max(...per.map((p) => p.length)); i++) for (const p of per) if (p[i] && !done.has(key(p[i]!))) queue.push({ ...p[i]!, capQ });
  const total = queue.length;
  const deadline = Date.now() + minutes * 60_000;
  let finished = 0;
  let running = 0;
  const t0 = Date.now();
  process.stderr.write(`[ed3] ${total} jobs (${done.size} already done), ${threads} threads, ${minutes} min\n`);
  const self = fileURLToPath(import.meta.url);
  const start = (w: Worker) => {
    if (Date.now() > deadline || !queue.length) {
      void w.terminate();
      return;
    }
    running++;
    w.postMessage(queue.shift());
  };
  for (let t = 0; t < threads; t++) {
    const w = new Worker(self);
    w.on("message", (r: { job: Ed3Job; ms: number; ending: string; turns: number; error: string | null }) => {
      running--;
      finished++;
      appendFileSync(outFile, JSON.stringify(r) + "\n");
      if (finished % 10 === 0 || r.error)
        process.stderr.write(`[ed3] ${finished}/${total} ${((Date.now() - t0) / 1000).toFixed(0)}s last ${key(r.job)} ${r.ending} ${r.turns}t ${(r.ms / 1000).toFixed(1)}s${r.error ? " ERROR " + r.error : ""}\n`);
      start(w);
    });
    w.on("error", (e) => process.stderr.write(`[ed3] worker error ${String(e)}\n`));
    start(w);
  }
  process.on("exit", () => process.stderr.write(`[ed3] stopped: ${finished} written, ${queue.length} left\n`));
} else {
  parentPort!.on("message", (job: Ed3Job) => {
    (globalThis as G).__ED3V = { ...VARIANTS[job.variant] };
    parentPort!.postMessage(playEd3(job));
  });
}
