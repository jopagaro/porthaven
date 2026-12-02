/**
 * Endorsement-parity round: the edition-3 game (ed3-game.ts) under the rule options of
 * endorse-build.ts. Build with endorse-build.ts, then:
 *
 *   node <outDir>/endorse.mjs --variants SHIP,E1 --groups rot4,rot6 --n4 200 --n6 60 --threads 2 \
 *     --minutes 60 --out <outDir>/results.jsonl
 *
 * Paired seeds (the ed3 seeds: rot4 40001…, rot6 60001…, the 7 stock rivals rotated by seed).
 * Jobs already in --out are skipped, so a run that hits its time limit resumes where it stopped.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { cpus } from "node:os";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { RIVAL_IDS, type RivalId } from "../../ai/src/index";
import { playEd3, type Ed3Job } from "./ed3-game";

type G = typeof globalThis & { __ENDV?: Record<string, unknown> };

export interface EndorseVariant {
  enK?: number;
  enPts?: number;
  clK?: number;
  clPts?: number;
  e5?: boolean;
}

export const VARIANTS: Readonly<Record<string, EndorseVariant>> = {
  SHIP: {},
  // The shipped rules again on a subset of the same seeds: the determinism check.
  SHIPR: {},
  // E1: the endorsement reaches 2 at-large councillors of the chair's choosing.
  E1: { enK: 2 },
  // E2: the endorsement reaches 1 at-large councillor, at +10.
  E2: { enK: 1, enPts: 10 },
  // E3: the Crown Club reaches 3 at-large councillors (the chair picks); endorsement unchanged.
  E3: { clK: 3 },
  // E4: E1 + E3.
  E4: { enK: 2, clK: 3 },
  // E5: the endorsement cannot flip a councillor who already prefers another player.
  E5: { e5: true },
  // E6: E5's rule with the endorsement at 2 councillors (E1 + E5).
  E6: { enK: 2, e5: true },
  // E7: both levers reach 2 at-large councillors at +5.
  E7: { enK: 2, clK: 2 },
  // E8: the endorsement reaches 1 councillor at +5 (the Club's own shape).
  E8: { enK: 1 },
  // E9: E8 + E3 (the endorsement at 1 councillor, the Club at 3).
  E9: { enK: 1, clK: 3 },
  // E10: E8 with the Club at +10 (one councillor each; the Club's points doubled).
  E10: { enK: 1, clPts: 10 },
  // E11: E8 with the Club at +7 (the parity point interpolated between E8 and E10).
  E11: { enK: 1, clPts: 7 },
  // E1R: E1 again on a subset (determinism under a variant).
  E1R: { enK: 2 },
};

function jobsFor(variant: string, groups: string[], n4: number, n6: number): Ed3Job[] {
  const out: Ed3Job[] = [];
  const R = RIVAL_IDS as readonly RivalId[];
  for (const g of groups) {
    if (g !== "rot4" && g !== "rot6") throw new Error(`unknown group ${g}`);
    const seats = g === "rot4" ? 4 : 6;
    const n = g === "rot4" ? n4 : n6;
    const base = g === "rot4" ? 40_000 : 60_000;
    for (let i = 1; i <= n; i++) {
      const seed = base + i;
      out.push({ variant, group: g, seed, labels: Array.from({ length: seats }, (_, k) => R[(k + seed) % R.length]!) });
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
  const n4 = Number(arg("n4", "200"));
  const n6 = Number(arg("n6", "60"));
  const threads = Math.min(2, Number(arg("threads", "2")), cpus().length);
  const minutes = Number(arg("minutes", "60"));
  const outFile = arg("out", "endorse.jsonl");
  const capQ = Number(arg("capq", "60"));
  for (const v of variants) if (!VARIANTS[v]) throw new Error(`unknown variant ${v}`);
  const done = new Set<string>();
  if (existsSync(outFile))
    for (const line of readFileSync(outFile, "utf8").split("\n"))
      if (line.trim()) done.add(key((JSON.parse(line) as { job: Ed3Job }).job));
  const per = variants.map((v) => jobsFor(v, groups, n4, n6));
  const queue: Ed3Job[] = [];
  for (let i = 0; i < Math.max(...per.map((p) => p.length)); i++) for (const p of per) if (p[i] && !done.has(key(p[i]!))) queue.push({ ...p[i]!, capQ });
  const total = queue.length;
  const deadline = Date.now() + minutes * 60_000;
  let finished = 0;
  const t0 = Date.now();
  process.stderr.write(`[endorse] ${total} jobs (${done.size} already done), ${threads} threads, ${minutes} min\n`);
  const self = fileURLToPath(import.meta.url);
  const start = (w: Worker) => {
    if (Date.now() > deadline || !queue.length) {
      void w.terminate();
      return;
    }
    w.postMessage(queue.shift());
  };
  for (let t = 0; t < threads; t++) {
    const w = new Worker(self);
    w.on("message", (r: { job: Ed3Job; ms: number; ending: string; turns: number; error: string | null }) => {
      finished++;
      appendFileSync(outFile, JSON.stringify(r) + "\n");
      if (finished % 10 === 0 || r.error)
        process.stderr.write(`[endorse] ${finished}/${total} ${((Date.now() - t0) / 1000).toFixed(0)}s last ${key(r.job)} ${r.ending} ${r.turns}t ${(r.ms / 1000).toFixed(1)}s${r.error ? " ERROR " + r.error : ""}\n`);
      start(w);
    });
    w.on("error", (e) => process.stderr.write(`[endorse] worker error ${String(e)}\n`));
    start(w);
  }
  process.on("exit", () => process.stderr.write(`[endorse] stopped: ${finished} written, ${queue.length} left\n`));
} else {
  parentPort!.on("message", (job: Ed3Job) => {
    (globalThis as G).__ENDV = { ...VARIANTS[job.variant] };
    parentPort!.postMessage(playEd3(job));
  });
}
