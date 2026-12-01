/**
 * Equities audit runner (multiplayer, master rivals). Build with mp-eq-build.ts, then:
 *
 *   node packages/sim/dist/mp-eq.mjs --variants E0 --blocks 4:20,6:10 --cap 60 --workers 3 --minutes 20 --json out.json
 *
 * Every variant plays the same seeds and rotations (paired). Writes raw per-game JSON;
 * mp-eq-analyze.ts turns it into tables.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { DIFFICULTIES, RIVAL_IDS, RIVALS, seatDebts, standardPersonality, type Personality, type RivalId } from "../../ai/src/index";

/** Controlled equity-appetite experiment: identical magnates (40% leverage) whose only difference is the equity cap / style. */
export const CAP_POLICIES = ["c0", "c20", "c40", "c60"] as const;
function capPersonality(label: string): Personality {
  const p = standardPersonality({ kind: "fixed", targetBp: 4000 }, label);
  const cap = Number(label.slice(1)) * 100;
  return { ...p, name: `Magnate ${label}`, stocks: cap === 0 ? "none" : "diversified", equityCapBp: cap };
}
import { MODULES, createEngine } from "@lien/engine";
import { PHASE_PARAMS as BOURSE_PHASES } from "@lien/engine/src/modules/bourse/params";
import { PHASE_PARAMS as MACRO_PHASES } from "@lien/engine/src/modules/macro/params";

const baseSigma = Object.fromEntries(Object.entries(BOURSE_PHASES).map(([k, v]) => [k, v.sigma]));
const baseSigmaBp = Object.fromEntries(Object.entries(MACRO_PHASES).map(([k, v]) => [k, v.sigmaBp]));
import { applyVariant, VARIANTS as RS_VARIANTS, type Variant } from "./rescale-variants";
import { playEqGame, type EqGame } from "./mp-eq-game";
import { crnSchedule, interleaveWeighted, type Job } from "./schedule";

declare const process: { argv: string[]; exit(code: number): never; stdout: { write(s: string): void } };

export interface EqVariant {
  id: string;
  text: string;
  /** rescale-variants id(s) to apply as well (e.g. S2). */
  rs?: string[];
  eq?: { kappa?: number; mktRho?: number; sigma?: Record<string, number>; payoutBp?: number; peFloorYield?: number; peMaxYield?: number; peTargetRate?: boolean; cashInFair?: boolean; reserveCents?: number; growthQ?: number };
  /** AI equity cap override (bp of net worth) for every rival. */
  equityCapBp?: number;
}

const SIG: Record<string, number> = { recovery: 0.09, expansion: 0.08, boom: 0.08, overheating: 0.1, contraction: 0.11, bust: 0.14 };

export const EQ_VARIANTS: EqVariant[] = [
  { id: "E0", text: "Baseline (stock rules)." },
  { id: "EA", text: "Payout 100% (default 40%).", eq: { payoutBp: 10000 } },
  { id: "EB", text: "Fair value counts net company cash per share.", eq: { cashInFair: true } },
  { id: "EP20", text: "Cyclical P/E capped at 20 (floor earnings yield 5%, was 3% = P/E 33).", eq: { peFloorYield: 0.05 } },
  { id: "EP16", text: "Cyclical P/E band 7–16.", eq: { peFloorYield: 1 / 16, peMaxYield: 1 / 7 } },
  { id: "EBP16", text: "EB + P/E band 7–16.", eq: { cashInFair: true, peFloorYield: 1 / 16, peMaxYield: 1 / 7 } },
  { id: "EAP16", text: "EA + P/E band 7–16.", eq: { payoutBp: 10000, peFloorYield: 1 / 16, peMaxYield: 1 / 7 } },
  { id: "EBP20", text: "EB + P/E cap 20.", eq: { cashInFair: true, peFloorYield: 0.05 } },
  { id: "EG", text: "Operations grow 1% a quarter (revenue and costs × 1.01^q).", eq: { growthQ: 0.01 } },
  { id: "EBP16M", text: "EBP16 + common market factor (ρ = 0.7) in the per-roll noise of non-utility stocks.", eq: { cashInFair: true, peFloorYield: 1 / 16, peMaxYield: 1 / 7, mktRho: 0.7 } },
  { id: "EBP16MS", text: "EBP16M + calm-phase σ raised: recovery 9%, expansion 8%, boom 8%, overheating 10%, contraction 11% (bust 14%).", eq: { cashInFair: true, peFloorYield: 1 / 16, peMaxYield: 1 / 7, mktRho: 0.7, sigma: SIG } },
  { id: "EP16MS", text: "EP16 + market factor + σ as EBP16MS (no cash in fair value).", eq: { peFloorYield: 1 / 16, peMaxYield: 1 / 7, mktRho: 0.7, sigma: SIG } },
  { id: "EBP16K", text: "EBP16 + κ 0.5 (price closes half the log gap to fair value each quarter, was 25%).", eq: { cashInFair: true, peFloorYield: 1 / 16, peMaxYield: 1 / 7, kappa: 0.5 } },
  { id: "EBP16MSK", text: "EBP16MS + κ 0.5.", eq: { cashInFair: true, peFloorYield: 1 / 16, peMaxYield: 1 / 7, mktRho: 0.7, sigma: SIG, kappa: 0.5 } },
  { id: "S2", text: "Town-sized companies (rescale S2, ÷10).", rs: ["S2"] },
  { id: "S2BP16", text: "S2 + EB + P/E band 7–16.", rs: ["S2"], eq: { cashInFair: true, reserveCents: 10000, peFloorYield: 1 / 16, peMaxYield: 1 / 7 } },
];

function arg(name: string, dflt: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : dflt;
}

type EJob = Job & { variant: EqVariant };

const engine = createEngine(MODULES);

function applyEq(v: EqVariant): void {
  const rs: Variant = { id: v.id, text: v.text };
  for (const id of v.rs ?? []) Object.assign(rs, RS_VARIANTS.find((x) => x.id === id) ?? {});
  applyVariant(rs);
  (globalThis as { __EQ?: unknown }).__EQ = v.eq ?? {};
  // σ by phase: the bourse's price noise and the AI's (public) risk table move together.
  for (const ph of Object.keys(baseSigma)) {
    const sig = v.eq?.sigma?.[ph] ?? baseSigma[ph]!;
    (BOURSE_PHASES as Record<string, { sigma: number }>)[ph]!.sigma = sig;
    (MACRO_PHASES as Record<string, { sigmaBp: number }>)[ph]!.sigmaBp = v.eq?.sigma?.[ph] !== undefined ? Math.round(sig * 10000) : baseSigmaBp[ph]!;
  }
}

function runJob(job: EJob): { job: EJob; g: EqGame | null; err?: string } {
  try {
    applyEq(job.variant);
    const difficulty = DIFFICULTIES[job.difficulty];
    const seats = job.labels.map((label) => {
      const p = job.experiment === "leverage" ? capPersonality(label) : RIVALS[label as RivalId];
      const cap = job.variant.equityCapBp;
      return { label, brain: { personality: cap === undefined ? p : { ...p, equityCapBp: Math.min(p.equityCapBp, cap) }, difficulty } };
    });
    const g = playEqGame({
      seed: job.seed,
      seats,
      maxQuarters: job.maxQuarters ?? 60,
      engine,
      debts: (s, id) => seatDebts(s, id, (s.modules.macro as { baseBp?: number } | undefined)?.baseBp ?? 400).reduce((a, d) => a + d.owed, 0),
    });
    return { job, g };
  } catch (e) {
    return { job, g: null, err: e instanceof Error ? e.message.slice(0, 300) : String(e) };
  }
}

async function main(): Promise<void> {
  if (!(globalThis as { __LLparams?: unknown }).__LLparams) throw new Error("run the patched bundle (mp-eq-build.ts → dist/mp-eq.mjs)");
  const cap = Number(arg("cap", "60"));
  const workers = Number(arg("workers", "3"));
  const minutes = Number(arg("minutes", "20"));
  const seedBase = Number(arg("seed", "20261201"));
  const json = arg("json", "mp-eq.json");
  const ids = arg("variants", "E0").split(",");
  const variants = ids.map((id) => {
    const v = EQ_VARIANTS.find((x) => x.id === id);
    if (!v) throw new Error(`unknown variant ${id}`);
    return v;
  });
  const lists: EJob[][] = [];
  let id = 0;
  const exp = arg("exp", "rivals");
  const policies: readonly string[] = exp === "eqcap" ? CAP_POLICIES : RIVAL_IDS;
  for (const blk of arg("blocks", "4:10").split(",")) {
    const [n, b] = blk.split(":").map(Number) as [number, number];
    for (const v of variants) {
      const l = crnSchedule({ experiment: exp === "eqcap" ? "leverage" : "rivals", policies, seats: n, blocks: b, seedBase: seedBase + n * 100_019, difficulty: "master", startId: id, extras: { tag: "eq", maxQuarters: cap } }).map((j) => ({ ...j, variant: v }));
      id += l.length;
      lists.push(l);
    }
  }
  const jobs = interleaveWeighted(lists) as EJob[];
  const t0 = Date.now();
  const deadline = t0 + minutes * 60_000;
  const out: Array<{ job: EJob; g: EqGame | null; err?: string }> = [];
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
      w.on("message", (r: { job: EJob; g: EqGame | null; err?: string }) => {
        out.push(r);
        const now = Date.now();
        if (now - lastLog > 30000) {
          lastLog = now;
          process.stdout.write(`[mp-eq] ${out.length}/${jobs.length} games, ${((now - t0) / 1000).toFixed(0)}s\n`);
        }
        dispatch(w);
      });
      w.on("error", (e) => {
        process.stdout.write(`[mp-eq] worker error: ${String(e)}\n`);
        live -= 1;
        if (live === 0) done();
      });
      dispatch(w);
    }
  });
  // Keep complete blocks only, so variants stay paired.
  const byBlock = new Map<string, typeof out>();
  for (const r of out) {
    const k = `${r.job.variant.id}|${r.job.seats}|${r.job.block}`;
    byBlock.set(k, [...(byBlock.get(k) ?? []), r]);
  }
  const kept = [...byBlock.values()].filter((b) => b.length === policies.length).flat();
  writeFileSync(resolve(json), JSON.stringify({ wall: (Date.now() - t0) / 1000, results: kept.map((r) => ({ variant: r.job.variant.id, seats: r.job.seats, block: r.job.block, rotation: r.job.rotation, err: r.err ?? null, g: r.g })) }));
  process.stdout.write(`[mp-eq] kept ${kept.length} of ${out.length}; ${next}/${jobs.length} dispatched; ${((Date.now() - t0) / 60000).toFixed(1)} min → ${json}\n`);
}

if (isMainThread) {
  main().catch((e) => {
    process.stdout.write(`[mp-eq] failed: ${e instanceof Error ? e.stack : String(e)}\n`);
    process.exit(1);
  });
} else {
  parentPort!.on("message", (job: EJob) => parentPort!.postMessage(runJob(job)));
}
