/**
 * Multiplayer credit & bonds audit (AUDIT 2). Sim-only. Runs from the patched bundle
 * (mp-credit-build.ts → dist/mp-credit.mjs) so the rescale package (Cr) is available;
 * with no variant set the bundle plays the stock rules.
 *
 *   node packages/sim/dist/mp-credit.mjs --table "V0,Cr" --blocks 4:20,6:4 --workers 3 --minutes 18 --json out.json
 *   node packages/sim/dist/mp-credit.mjs --probe "base,bonds,lend4,lend2,tricky,bondslend" --probe-blocks 12 --json probe.json
 *
 * Experiments:
 *   table  seven rivals rotated through the seats (CRN), at master. A "+lend" suffix on a variant
 *          gives every rival bonds:true and lender:"fair" at +200bp (a table where credit is used).
 *   probe  one standard magnate (L60) with a lending toggle vs three rivals (the 35 trios in turn),
 *          the probe rotated through all four seats; every probe kind plays the same seeds.
 */
import { availableParallelism } from "node:os";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { DIFFICULTIES, LEVERAGE_POLICY_IDS, RIVAL_IDS, leveragePolicy, standardPersonality, type LeveragePolicyId, type Personality, type RivalId } from "../../ai/src/index";
import { RESCALE, VARIANTS, applyVariant, combo, engineFor, patched, rivalPersonality, type Variant } from "./rescale-variants";
import { playCreditGame, type CreditGame } from "./mp-credit-game";

declare const process: { argv: string[]; exit(code: number): never; stdout: { write(s: string): void } };

function arg(name: string, dflt: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : dflt;
}

/** Credit modifiers (mp-credit-patches.ts), set on top of the rescale variant's globals. */
export const CREDIT_MODS: Record<string, Record<string, unknown>> = {
  C2: { spreadMult: 2, mortgageSpreadBp: 500, marginSpreadBp: 600 },
  C3: { spreadMult: 3, mortgageSpreadBp: 800, marginSpreadBp: 900 },
  W: { bondWaterfall: true },
};

/** "V0", "Cr", optionally followed by "+lend", "+C2", "+C3", "+W". */
function parseVariant(tok: string): { v: Variant; lend: boolean; mods: Record<string, unknown> } {
  const [t, ...rest] = tok.split("+");
  const lend = rest.includes("lend");
  const mods: Record<string, unknown> = {};
  for (const r of rest) if (r !== "lend") Object.assign(mods, CREDIT_MODS[r] ?? (() => { throw new Error(`unknown modifier ${r}`); })());
  if (t === "V0") return { v: VARIANTS[0]!, lend, mods };
  if (t === "Cr") return { v: combo("Cr", ["S2", "S3", "R1a"], RESCALE), lend, mods };
  const x = VARIANTS.find((y) => y.id === t);
  if (!x) throw new Error(`unknown variant ${t}`);
  return { v: x, lend, mods };
}

export interface MJob {
  id: number;
  exp: "table" | "probe" | "leverage";
  variantTok: string;
  seats: number;
  seed: number;
  block: number;
  rotation: number;
  labels: string[];
  probe?: string;
  cap: number;
}

export interface MResult {
  job: MJob;
  game: CreditGame;
}

function lendify(p: Personality): Personality {
  return { ...p, bonds: true, lender: p.lender === "none" ? "fair" : p.lender, lenderPremiumBp: p.lender === "none" ? 200 : p.lenderPremiumBp };
}

/** Probe personalities: the standard magnate at L60 (the best leverage policy) with a lending toggle. */
export function probePersonality(kind: string): Personality {
  const base = standardPersonality({ kind: "fixed", targetBp: 6000 }, `probe-${kind}`);
  switch (kind) {
    case "base":
      return base;
    case "bonds":
      return { ...base, bonds: true };
    case "lend4":
      return { ...base, lender: "fair", lenderPremiumBp: 400 };
    case "lend2":
      return { ...base, lender: "fair", lenderPremiumBp: 200 };
    case "tricky":
      return { ...base, lender: "tricky", lenderPremiumBp: 100 };
    case "bondslend":
      return { ...base, bonds: true, lender: "fair", lenderPremiumBp: 200 };
    case "nobonds":
      // L60 but never issues bonds (bond issue needs L* ≥ 50%: L45 is the nearest policy that cannot).
      return standardPersonality({ kind: "fixed", targetBp: 4500 }, "probe-nobonds");
    default:
      throw new Error(`unknown probe ${kind}`);
  }
}

function trios(): RivalId[][] {
  const out: RivalId[][] = [];
  const r = RIVAL_IDS;
  for (let a = 0; a < r.length; a++) for (let b = a + 1; b < r.length; b++) for (let c = b + 1; c < r.length; c++) out.push([r[a]!, r[b]!, r[c]!]);
  return out;
}

function runJob(job: MJob): MResult {
  const { v, lend, mods } = parseVariant(job.variantTok);
  applyVariant(v);
  (globalThis as { __LL?: Record<string, unknown> }).__LL = { ...((globalThis as { __LL?: Record<string, unknown> }).__LL ?? {}), ...mods };
  const difficulty = DIFFICULTIES.master;
  const seats = job.labels.map((label) => {
    if ((LEVERAGE_POLICY_IDS as readonly string[]).includes(label)) {
      const p = leveragePolicy(label as LeveragePolicyId);
      return { label, brain: { personality: v.equityCapBp ? { ...p, equityCapBp: Math.min(p.equityCapBp, v.equityCapBp) } : p, difficulty } };
    }
    if (label.startsWith("probe-")) {
      const p = probePersonality(label.slice(6));
      return { label, brain: { personality: v.equityCapBp ? { ...p, equityCapBp: Math.min(p.equityCapBp, v.equityCapBp) } : p, difficulty } };
    }
    let p = rivalPersonality(label as RivalId, v);
    if (lend) p = lendify(p);
    return { label, brain: { personality: p, difficulty } };
  });
  try {
    const game = playCreditGame({ seed: job.seed, seats, maxQuarters: job.cap, engine: engineFor(v) });
    return { job, game };
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 300) : String(e);
    return { job, game: { seed: job.seed, labels: job.labels, winner: null, winnerLabel: null, reason: "error", unfinished: false, error: `uncaught: ${msg}`, quarters: 0, turns: 0, seats: [], issues: [], defaults: [], waterfall: {}, writeOff: 0, p2p: [], why: {}, phases: [], baseBp: [], ms: 0 } };
  }
}

async function main(): Promise<void> {
  if (!patched()) throw new Error("run dist/mp-credit.mjs (built by mp-credit-build.ts)");
  const cap = Number(arg("cap", "120"));
  const workers = Math.min(3, Number(arg("workers", String(Math.min(3, availableParallelism() - 1)))));
  const minutes = Number(arg("minutes", "18"));
  const seedBase = Number(arg("seed", "20261201"));
  const jobs: MJob[] = [];
  let id = 0;
  const table = arg("table", "");
  const blocks = arg("blocks", "4:10").split(",").filter(Boolean).map((p) => p.split(":").map(Number) as [number, number]);
  if (table) {
    const lists: MJob[][] = [];
    for (const [n, B] of blocks)
      for (const tok of table.split(",")) {
        const l: MJob[] = [];
        for (let b = 0; b < B; b++) {
          const seed = (seedBase + n * 100_019 + b * 7919) >>> 0;
          const k = [1, 2, 3][b % 3]!;
          for (let r = 0; r < RIVAL_IDS.length; r++) {
            const labels = Array.from({ length: n }, (_, i) => RIVAL_IDS[(r + i * k) % RIVAL_IDS.length]!);
            l.push({ id: id++, exp: "table", variantTok: tok, seats: n, seed, block: b, rotation: r, labels, cap });
          }
        }
        lists.push(l);
      }
    // Interleave by block so a time-cut run stays balanced.
    const maxLen = Math.max(...lists.map((l) => l.length));
    for (let i = 0; i < maxLen; i += 7) for (const l of lists) jobs.push(...l.slice(i, i + 7));
  }
  const lev = arg("lev", "");
  if (lev) {
    const lists: MJob[][] = [];
    const P = LEVERAGE_POLICY_IDS;
    for (const [n, B] of arg("lev-blocks", "4:20").split(",").map((p) => p.split(":").map(Number) as [number, number]))
      for (const tok of lev.split(",")) {
        const l: MJob[] = [];
        for (let b = 0; b < B; b++) {
          const seed = (seedBase + 31_337 + n * 100_003 + b * 7919) >>> 0;
          const k = [1, 2, 3][b % 3]!;
          for (let r = 0; r < P.length; r++) l.push({ id: id++, exp: "leverage", variantTok: tok, seats: n, seed, block: b, rotation: r, labels: Array.from({ length: n }, (_, i) => P[(r + i * k) % P.length]!), cap });
        }
        lists.push(l);
      }
    const maxLen = Math.max(...lists.map((l) => l.length));
    for (let i = 0; i < maxLen; i += 7) for (const l of lists) jobs.push(...l.slice(i, i + 7));
  }
  const probe = arg("probe", "");
  if (probe) {
    const kinds = probe.split(",");
    const B = Number(arg("probe-blocks", "10"));
    const variantTok = arg("probe-variant", "V0");
    const T = trios();
    for (let b = 0; b < B; b++) {
      const seed = (seedBase + 555_555 + b * 7919) >>> 0;
      const trio = T[(b * 11) % T.length]!;
      for (let pos = 0; pos < 4; pos++)
        for (const kind of kinds) {
          const labels: string[] = [...trio];
          labels.splice(pos, 0, `probe-${kind}`);
          jobs.push({ id: id++, exp: "probe", variantTok, seats: 4, seed, block: b, rotation: pos, labels, probe: kind, cap });
        }
    }
  }
  const t0 = Date.now();
  const deadline = t0 + minutes * 60_000;
  const results: MResult[] = [];
  let next = 0;
  let lastLog = 0;
  const self = fileURLToPath(import.meta.url);
  await new Promise<void>((done) => {
    let live = 0;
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
        if (now - lastLog > 20000) {
          lastLog = now;
          process.stdout.write(`[mp-credit] ${results.length}/${jobs.length} games, ${((now - t0) / 1000).toFixed(0)}s, errors ${results.filter((x) => x.game.error).length}\n`);
        }
        dispatch(w);
      });
      w.on("error", (e) => {
        process.stdout.write(`[mp-credit] worker error: ${String(e)}\n`);
        live -= 1;
        if (live === 0) done();
      });
      dispatch(w);
    }
    if (live === 0) done();
  });
  const wall = (Date.now() - t0) / 1000;
  process.stdout.write(`[mp-credit] ${results.length} of ${jobs.length} games in ${(wall / 60).toFixed(1)} min\n`);
  writeFileSync(resolve(arg("json", "mp-credit.json")), JSON.stringify({ wall, results }));
}

if (isMainThread) {
  main().catch((e) => {
    process.stdout.write(`[mp-credit] failed: ${e instanceof Error ? e.stack : String(e)}\n`);
    process.exit(1);
  });
} else {
  parentPort!.on("message", (job: MJob) => parentPort!.postMessage(runJob(job)));
}
