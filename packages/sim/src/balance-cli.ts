/**
 * Rival balance tournaments (4 seats).
 *
 *   npm run sim:balance -w @lien/sim -- --minutes 20
 *   (or: npm run build:balance -w @lien/sim && node packages/sim/dist/balance.mjs ...)
 *
 * Options (a block = one seed × its rotations):
 *   --rivals-blocks 30       section 1: the seven rivals at each of --diffs (7 rotations per block)
 *   --diffs easy,normal,hard,master
 *   --noiv-blocks 15         section 1b: Broker with no instant victories (same seeds)
 *   --ladder-blocks 15       section 2: one personality in every seat, difficulties rotated (4 per block)
 *   --ladder ashgrove,...,standard
 *   --bot-blocks 20          section 3: bots vs the default trio at each of --diffs (4 per block)
 *   --bots passive,plain
 *   --bot-all-blocks 35      section 3b: the plain bot vs all 35 trios at --bot-all-diffs
 *   --bot-all-diffs normal,master
 *   --variant-blocks 20      section 4: --variants (sim-only AI behaviour) on section 1/3 seeds at Broker
 *   --variants noCharterGifts
 *   --only REGEX             schedule only the sections whose tag matches
 *   --cap 200 --workers K --minutes M --seed S --out FILE --json FILE --merge FILE --from-json FILE --build LABEL
 */
import { availableParallelism } from "node:os";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { RIVAL_IDS, type RivalId } from "../../ai/src/index";
import { botSchedule, buildBalanceReport, completeBlocks, ladderSchedule, rivalsSchedule, runBalanceJob, type BalanceJob, type BalanceResult, type DifficultyId } from "./balance";
import type { BotId } from "./bots";
import type { VariantId } from "./variants";

declare const process: { argv: string[]; exit(code: number): never; stdout: { write(s: string): void } };

function arg(name: string, dflt: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : dflt;
}
const list = (name: string, dflt: string) => arg(name, dflt).split(",").filter(Boolean);

function safeRun(job: BalanceJob): BalanceResult {
  try {
    return runBalanceJob(job);
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 300) : String(e);
    return { job, outcome: { seed: job.seed, seats: [], winner: null, winnerLabel: null, reason: "error", unfinished: false, quarters: 0, turns: 0, snapshots: [], actions: 0, refusals: 0, phases: [], moneyGrowthBpPerYear: null, ms: 0, error: `uncaught: ${msg}` } };
  }
}

/** Interleave job lists block by block in proportion to their length (a time-cut run stays balanced). */
function interleave(lists: BalanceJob[][]): BalanceJob[] {
  const blocks = lists.map((l) => {
    const m = new Map<number, BalanceJob[]>();
    for (const j of l) m.set(j.block, [...(m.get(j.block) ?? []), j]);
    return [...m.values()];
  }).filter((b) => b.length);
  const maxB = Math.max(0, ...blocks.map((b) => b.length));
  const done = blocks.map(() => 0);
  const out: BalanceJob[] = [];
  for (let step = 1; step <= maxB; step++)
    for (let i = 0; i < blocks.length; i++) {
      const target = Math.round((step * blocks[i]!.length) / maxB);
      while (done[i]! < target) out.push(...blocks[i]![done[i]!++]!);
    }
  return out;
}

async function main(): Promise<void> {
  const cap = Number(arg("cap", "200"));
  const workers = Number(arg("workers", String(Math.max(1, availableParallelism() - 1))));
  const minutes = Number(arg("minutes", "0"));
  const seedBase = Number(arg("seed", "20261127"));
  const date = arg("date", new Date().toISOString().slice(0, 10));
  const here = dirname(fileURLToPath(import.meta.url));
  const out = resolve(arg("out", resolve(here, "..", "reports", `rivals-balance-${date}.md`)));
  const json = arg("json", "");
  const build = arg("build", "");
  const fromJson = arg("from-json", "");
  const writeReport = (results: BalanceResult[], wall: number, w: number, notes: string[]) => {
    const md = buildBalanceReport({ date, wallSeconds: wall, workers: w, cap, notes, results, ...(build ? { build } : {}) });
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, md);
    process.stdout.write(`[sim] wrote ${out}\n`);
  };
  if (fromJson) {
    const dumps = fromJson.split(",").map((f) => JSON.parse(readFileSync(resolve(f), "utf8")) as { results: BalanceResult[]; wall: number; workers: number; notes: string[] });
    writeReport(dumps.flatMap((d) => d.results), dumps.reduce((a, d) => a + d.wall, 0), Math.max(...dumps.map((d) => d.workers)), dumps.flatMap((d) => d.notes));
    return;
  }

  const iv: Array<"mayor" | "monopolist"> = ["mayor", "monopolist"];
  const lists: BalanceJob[][] = [];
  let id = 0;
  const add = (l: BalanceJob[]) => {
    id += l.length;
    if (l.length) lists.push(l);
  };
  const diffs = list("diffs", "easy,normal,hard,master") as DifficultyId[];
  const rivalSeed = seedBase + 41;
  for (const d of diffs) add(rivalsSchedule(d, { blocks: Number(arg("rivals-blocks", "30")), seedBase: rivalSeed, startId: id, instantVictories: iv, maxQuarters: cap }));
  add(rivalsSchedule("normal", { blocks: Number(arg("noiv-blocks", "15")), seedBase: rivalSeed, startId: id, instantVictories: [], maxQuarters: cap }, "rivals-noiv|normal"));
  for (const who of list("ladder", [...RIVAL_IDS, "standard"].join(","))) add(ladderSchedule(who, { blocks: Number(arg("ladder-blocks", "15")), seedBase: seedBase + 3_001, startId: id, instantVictories: iv, maxQuarters: cap }));
  const bots = list("bots", "passive,plain") as BotId[];
  for (const bot of bots) for (const d of diffs) add(botSchedule(bot, d, ["ashgrove", "vell", "corran"] as RivalId[], { blocks: Number(arg("bot-blocks", "20")), seedBase: seedBase + 5_003, startId: id, instantVictories: iv, maxQuarters: cap }));
  for (const d of list("bot-all-diffs", "normal,master") as DifficultyId[]) add(botSchedule("plain", d, "all", { blocks: Number(arg("bot-all-blocks", "35")), seedBase: seedBase + 7_007, startId: id, instantVictories: iv, maxQuarters: cap }));
  for (const variant of list("variants", "noCharterGifts") as VariantId[]) {
    const vb = Number(arg("variant-blocks", "20"));
    add(rivalsSchedule("normal", { blocks: vb, seedBase: rivalSeed, startId: id, instantVictories: iv, maxQuarters: cap, variant }, `var|${variant}|rivals|normal`));
    add(botSchedule("plain", "normal", ["ashgrove", "vell", "corran"] as RivalId[], { blocks: vb, seedBase: seedBase + 5_003, startId: id, instantVictories: iv, maxQuarters: cap, variant }, `var|${variant}|bot`));
  }
  const only = arg("only", "");
  const jobs = interleave(only ? lists.filter((l) => new RegExp(only).test(l[0]!.tag)) : lists);
  const prior: BalanceResult[] = arg("merge", "") ? (JSON.parse(readFileSync(resolve(arg("merge", "")), "utf8")) as { results: BalanceResult[] }).results : [];
  process.stdout.write(`[sim] ${jobs.length} jobs scheduled on ${workers} workers\n`);

  const t0 = Date.now();
  const deadline = minutes > 0 ? t0 + minutes * 60_000 : Infinity;
  const results: BalanceResult[] = [];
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
        w.on("message", (r: BalanceResult) => {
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
  const all = [...prior, ...results];
  const kept = completeBlocks(all);
  const notes: string[] = [];
  if (kept.length < all.length) notes.push(`${all.length - kept.length} games from incomplete seed blocks (cut by the time budget) were dropped.`);
  if (next < jobs.length) notes.push(`The time budget stopped dispatch after ${next} of ${jobs.length} scheduled games; every section was cut in proportion.`);
  const wall = (Date.now() - t0) / 1000;
  const w = Math.max(1, workers);
  if (json) writeFileSync(resolve(json), JSON.stringify({ results: kept, wall, workers: w, notes, cap }));
  writeReport(kept, wall, w, notes);
}

if (isMainThread) {
  main().catch((e) => {
    process.stdout.write(`[sim] failed: ${e instanceof Error ? e.stack : String(e)}\n`);
    process.exit(1);
  });
} else {
  parentPort!.on("message", (job: BalanceJob) => {
    parentPort!.postMessage(safeRun(job));
  });
}
