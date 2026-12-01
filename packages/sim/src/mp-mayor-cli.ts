/**
 * The politics audit (mp-mayor-*). Run only from the patched bundle:
 *
 *   node --experimental-strip-types packages/sim/src/mp-mayor-build.ts        (→ dist/mp-mayor.mjs)
 *   node packages/sim/dist/mp-mayor.mjs --mode rivals --rules V0,M1nb --blocks 4:10,6:4 --workers 3 --minutes 18 --json r.json
 *   node packages/sim/dist/mp-mayor.mjs --mode pol --rules V0,M1nb --four 35 --six 21 --workers 3 --json p.json
 *
 * Rule sets:
 *   V0    today's rules, played out (Mayor + Monopolist on).
 *   M1nb  M1's money side (rent ceiling, no printed money, EBP16, random start, own-turn linear trading,
 *         1.5-ward companies with 100 shares, 20% levy, loan auction) with NO Closing Bell, no half-table
 *         ending, no Keys, no Monopolist and today's Mayor rule (7 at +30 for 2 quarter-ends).
 * Every job is played under every listed rule set with the same seed, lineup and seat order (paired).
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import type { Action } from "@lien/engine";
import { DIFFICULTIES } from "../../ai/src/index";
import { RIVAL_LABELS, simHooks, simPersonality, type SimArchetype, type SimHooks } from "./mp-sim-hooks";
import { playMayorGame, type MOutcome } from "./mp-mayor-game";
import { stratEngine } from "./mp-strat-game";
import { SIM_RULES, applySim, type SimVariant } from "./mp-sim-variants";
import { patched } from "./rescale-variants";

declare const process: { argv: string[]; exit(code: number): never; stdout: { write(s: string): void } };

function m1nb(): SimVariant {
  const base = SIM_RULES.M1!;
  const dp = { ...(base.dp ?? {}) } as Record<string, unknown>;
  delete dp.bellQ;
  delete dp.councilMargin;
  delete dp.councilSeats;
  return { ...base, id: "M1nb", text: "M1 money side, no Bell / half-table / Keys / Monopolist / contested Mayor; today's Mayor rule.", bell: false, dp };
}
/** "…ns": the same rules, but no seat declares a stance (an AI sensitivity: what antagonism from stances costs). */
const RULES: Record<string, SimVariant> = { V0: SIM_RULES.V0!, M1nb: m1nb(), V0ns: { ...SIM_RULES.V0!, id: "V0ns" }, M1nbns: { ...m1nb(), id: "M1nbns" } };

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
  o: MOutcome;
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

/** Under M1nb the Keys stand-ins (block buying, the keys programme) have no target: keep only the politics moves. */
function hooksFor(label: SimArchetype, v: SimVariant): SimHooks {
  const h0 = simHooks(label, v);
  const h: SimHooks = v.id.endsWith("ns")
    ? { ...h0, veto: (d, c) => d.action.type === "politics/stance" || (h0.veto ? h0.veto(d, c) : false) }
    : h0;
  if (!v.m1 || !h.move) return h;
  const move = h.move;
  return { ...h, move: (c) => { const a = move(c); return a && (a as Action).type.startsWith("politics/") ? a : null; } };
}

/**
 * Probe "+1c": the same seat, plus one action: from the third quarter of each year it puts 1 cent
 * on both sides of every councillor's race (politics/campaign), to become each winner's top donor.
 */
function oneCent(base: SimHooks): SimHooks {
  return {
    ...base,
    move: (c) => {
      const st = c.state;
      if (st.clock.quarterOfYear >= 3) {
        const p = st.modules.politics;
        for (const x of p.councillors) {
          if (x.vacant) continue;
          const book = p.campaign[x.id] ?? { incumbent: {}, challenger: {} };
          for (const side of ["incumbent", "challenger"] as const) {
            const vals = Object.values(book[side] ?? {}) as number[];
            if ((book[side] as Record<string, number>)[c.seat] === undefined && vals.every((v) => v === 0))
              return { type: "politics/campaign", seat: c.seat, councillor: x.id, side, cents: 1 } as unknown as Action;
          }
        }
      }
      return base.move ? base.move(c) : null;
    },
  };
}
const baseLabel = (l: string) => l.replace(/\+1c$/, "") as SimArchetype;

export function runJob(job: MJob): MResult {
  try {
    const v = RULES[job.rules];
    if (!v) throw new Error(`unknown rules ${job.rules}`);
    const phase = applySim(v, job.seed);
    const seats = job.labels.map((label) => {
      const b = baseLabel(label);
      const h = hooksFor(b, v);
      return { label, brain: { personality: simPersonality(b, v), difficulty: DIFFICULTIES.master }, hooks: label.endsWith("+1c") ? oneCent(h) : h };
    });
    const o = playMayorGame({ seed: job.seed, seats, maxQuarters: job.cap, engine: stratEngine(!!v.rescale), variant: v, startPhase: phase });
    return { job, o };
  } catch (e) {
    const msg = e instanceof Error ? (e.stack ?? e.message).slice(0, 600) : String(e);
    return { job, o: { error: `uncaught: ${msg}`, ending: "error", seats: [] } as unknown as MOutcome };
  }
}

const POL_POOL: SimArchetype[] = ["land", "landLev", "balanced", "holder", "lender", "financier", "trader"];

function buildJobs(): MJob[] {
  const mode = arg("mode", "rivals");
  const rules = arg("rules", "V0,M1nb").split(",");
  const cap = Number(arg("cap", "32"));
  const seedBase = Number(arg("seed", "81201"));
  const jobs: MJob[] = [];
  let id = 0;
  const push = (seats: number, group: string, labels: SimArchetype[], seed: number) => {
    for (const r of rules) jobs.push({ id: id++, mode, rules: r, seats, group, labels, seed, cap });
  };
  if (mode === "rivals") {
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
  } else if (mode === "pol") {
    // The politician (m5's Mayor campaign) with 3 (or 5) others from the non-Keys archetypes; its seat rotates.
    const four = Number(arg("four", "35"));
    const six = Number(arg("six", "21"));
    const reps = Number(arg("reps", "1"));
    const npol = Number(arg("npol", "1"));
    const head: SimArchetype[] = Array.from({ length: npol }, () => "politician" as SimArchetype);
    const s4 = subsets(POL_POOL, 4 - npol).slice(0, four);
    const s6 = subsets(POL_POOL, 6 - npol).slice(0, six);
    const n = Math.max(s4.length, s6.length);
    for (let b = 0; b < reps; b++)
      for (let i = 0; i < n; i++) {
        if (i < s4.length) {
          const L: SimArchetype[] = npol === 2 ? [head[0]!, s4[i]![0]!, head[1]!, s4[i]![1]!] : [...head, ...s4[i]!];
          const r = (i + b) % 4;
          push(4, `pol${npol}x4`, [...L.slice(r), ...L.slice(0, r)], (seedBase + 4 * 1_000_003 + b * 10_007 + i * 101) >>> 0);
        }
        if (i < s6.length) {
          const L: SimArchetype[] = npol === 2 ? [head[0]!, s6[i]![0]!, s6[i]![1]!, head[1]!, s6[i]![2]!, s6[i]![3]!] : [...head, ...s6[i]!];
          const r = (i + b) % 6;
          push(6, `pol${npol}x6`, [...L.slice(r), ...L.slice(0, r)], (seedBase + 6 * 1_000_003 + b * 10_007 + i * 101) >>> 0);
        }
      }
  } else if (mode === "probe") {
    // Paired twins: the probed seat with and without "+1c", same seed and seats.
    const games = Number(arg("games", "40"));
    const who = arg("who", "balanced,politician").split(",") as SimArchetype[];
    const others: SimArchetype[] = ["land", "balanced", "landLev", "holder"];
    for (let gI = 0; gI < games; gI++)
      for (const w of who) {
        const rest = others.filter((o) => o !== w).slice(0, 3);
        const r = gI % 4;
        const rot = <T,>(L: T[]) => [...L.slice(r), ...L.slice(0, r)];
        const seed = (seedBase + 33_333 + gI * 4093) >>> 0;
        push(4, `probe:${w}`, rot([w, ...rest]), seed);
        push(4, `probe:${w}+1c`, rot([`${w}+1c` as SimArchetype, ...rest]), seed);
      }
  } else if (mode === "smoke") {
    const games = Number(arg("games", "2"));
    const lineup = arg("lineup", "politician,land,balanced,holder").split(",") as SimArchetype[];
    for (let gI = 0; gI < games; gI++) push(lineup.length, "smoke", lineup, (seedBase + gI * 131) >>> 0);
  }
  return jobs;
}

async function main(): Promise<void> {
  if (!patched()) throw new Error("run the patched bundle (mp-mayor-build.ts → dist/mp-mayor.mjs)");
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
  const nr = arg("rules", "V0,M1nb").split(",").length;
  const paired = [...byKey.values()].filter((xs) => xs.length === nr).flat();
  process.stdout.write(`[mp-mayor] ${results.length} games (${paired.length} in complete pairs) in ${(wall / 60).toFixed(1)} min; errors ${results.filter((x) => x.o.error).length}\n`);
  for (const r of results.filter((x) => x.o.error).slice(0, 5)) process.stdout.write(`  error ${r.job.rules} seed ${r.job.seed}: ${r.o.error}\n`);
  if (json) writeFileSync(resolve(json), JSON.stringify({ results: paired, wall, args: process.argv.slice(2) }));
  if (arg("print", "")) for (const r of results) process.stdout.write(JSON.stringify({ rules: r.job.rules, labels: r.job.labels, q: r.o.quarters, turns: r.o.turns, end: r.o.ending, win: r.o.winner, err: r.o.error, ms: r.o.ms, n30: r.o.seats.map((s) => s.maxN30), ev: r.o.ev }) + "\n");
}

if (isMainThread) {
  main().catch((e) => {
    process.stdout.write(`[mp-mayor] failed: ${e instanceof Error ? e.stack : String(e)}\n`);
    process.exit(1);
  });
} else {
  parentPort!.on("message", (job: MJob) => parentPort!.postMessage(runJob(job)));
}
