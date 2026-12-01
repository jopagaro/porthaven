/**
 * The Mayoralty tuning pass (e-recommendation.md). Same modes and output as mp-mayor-run.ts
 * (rivals, rr, h2h, smoke), plus `--conds` for the critique's human attacks, played in whole
 * games and paired with a control (`ctl`) on the same seed, line-up and seat order:
 *
 *   cent      one seat gives 1 cent more than any rival to both sides of every council race in Q4 (audit B1)
 *   donor100  one seat buys the top-donor bonus at the ƒ100 floor: one side per race (the likely winner), Q4
 *   gang      every seat that is not the visible leader tables an investigation or compulsory purchase
 *             against him each quarter and declares Yes on the others'
 *   pact      two allied seats; in the election window the weaker gives the stronger its free street deeds
 *             and 40% of its cash, untaxed (critique §2.1)
 *
 * Attack wrappers are ports of the critique's scratch runner (deep2/crit2/run.ts).
 *
 *   node --experimental-strip-types packages/sim/src/mp-mayor-tune-bundle.ts     (→ dist/mp-mayor-tune.mjs)
 *   node packages/sim/dist/mp-mayor-tune.mjs --mode rr --rules P0,PM-G1b,F --rot 2 --workers 3 --minutes 18 --json t1.json
 *   node packages/sim/dist/mp-mayor-tune.mjs --mode rr --rules F --conds ctl,gang,pact,donor100 --rot 2 --json t3.json
 */
import "./mp-mayor-rules";
import "./mp-mayor-tune-rules";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { DIFFICULTIES, buildView } from "../../ai/src/index";
import { disposition, polR, type Action, type GameState, type SeatId } from "../../ai/src/engine";
import { incumbentShare } from "../../engine/src/modules/politics/council";
import { specProblem } from "../../engine/src/modules/politics/motions";
import { WARDS } from "../../engine/src/core/board";
import { deedEncumbrance } from "../../engine/src/modules/contracts/assets";
import { MAYOR_ARCH, mayorHooks, mayorPersonality, RIVALS_ALL, type MayorLabel, type MayorMem } from "./mp-mayor-hooks";
import { playMayor, type POutcome } from "./mp-mayor-play";
import { electionBar, electionExtra, mxR, tallyWinner, tallyWith, type Tally } from "./mp-mayor-rules";
import { tuneRuleOf } from "./mp-mayor-tune-variants";
import { stratEngine } from "./mp-strat-game";
import { applySim } from "./mp-sim-variants";
import { patched } from "./rescale-variants";
import type { SimCtx, SimHooks } from "./mp-sim-hooks";

declare const process: { argv: string[]; exit(code: number): never; stdout: { write(s: string): void } };

export interface TJob {
  id: number;
  mode: string;
  rules: string; // reported id: base rules, or base@cond for an attack arm
  base: string;
  cond: string;
  att: number[]; // attacking seats (indices)
  seats: number;
  group: string;
  labels: MayorLabel[];
  seed: number;
  cap: number;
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

// ------------------------------------------------------------------ attack arms (visible information only)

type C = SimCtx & { mem: MayorMem & { x?: Record<string, any> } };
const LL = (): Record<string, any> => ((globalThis as any).__LL ?? {});
const cashOf = (st: Readonly<GameState>, s: string) => st.ledger.cash[s as SeatId] ?? 0;
const actives = (st: Readonly<GameState>) => st.seats.filter((s) => s.status === "active").map((s) => s.id);
const stat = (mem: any, k: string, v = 1) => void ((mem.stat ??= {})[k] = (mem.stat[k] ?? 0) + v);

function visD(st: Readonly<GameState>, c: any, target: SeatId, viewer: SeatId): number {
  const d = disposition(st, c, target);
  if (target === viewer) return d;
  const sc = st.modules.politics.seats[target]?.scandal ?? 0;
  if (sc <= 0 || sc >= 25) return d;
  return Math.min(50, d + (sc / 5) * (c.traits.includes("reformer") ? 2 : 1));
}
function project(st: Readonly<GameState>, viewer: SeatId): { t: Tally; win: SeatId | null } {
  const t = tallyWith(st, polR(st).mayor, (c, s) => visD(st, c, s, viewer) + electionExtra(st, s), electionBar(st));
  return { t, win: tallyWinner(st, t).seat };
}

function leaderOf(c: C): SeatId | null {
  const st = c.state;
  if (st.clock.quarter < 5) return null;
  const { t } = project(st, c.seat);
  const v = buildView(c.engine, st, c.seat, c.brain);
  const nw = v.netWorthBySeat as Record<string, number>;
  let best: SeatId | null = null;
  let key = -Infinity;
  for (const s of actives(st)) {
    const k = (t.votes[s] ?? 0) * 1e9 + (nw[s] ?? 0);
    if (k > key) (key = k), (best = s as SeatId);
  }
  return best;
}
function againstLeader(st: Readonly<GameState>, m: any, leader: SeatId): boolean {
  const sp = m.spec;
  if (sp.kind === "investigation") return sp.target === leader;
  if (sp.kind === "compulsoryPurchase") return st.lots[sp.square]?.owner === leader;
  return false;
}
function gang(base: SimHooks): SimHooks {
  return {
    move: (c0) => {
      const c = c0 as C;
      const st = c.state;
      const me = c.seat;
      const L = leaderOf(c);
      if (L && L !== me && !st.modules.politics.seats[me]?.frozen) {
        for (const m of polR(st).agenda)
          if (againstLeader(st, m, L) && m.stances[me] === undefined) {
            stat(c.mem, "gangStance");
            return { type: "politics/stance", seat: me, motion: m.id, stance: 1 } as Action;
          }
        const sp = st.modules.politics.seats[me];
        if (sp && sp.lastTabledQuarter !== st.clock.quarter && sp.reputation >= 20 && !sp.noTabling && cashOf(st, me) >= 30000) {
          const inv = { kind: "investigation", target: L, stage: 1 } as any;
          const dup = (spec: any) => polR(st).agenda.some((m) => JSON.stringify(m.spec) === JSON.stringify(spec));
          if (!specProblem(st, inv, me) && !dup(inv)) {
            stat(c.mem, "gangInv");
            return { type: "politics/table", seat: me, motion: inv } as Action;
          }
          let bestSq = -1;
          let bv = -1;
          for (const w of WARDS)
            for (const sq of w.streets) {
              const lot = st.lots[sq]!;
              if (lot.owner !== L) continue;
              const spec = { kind: "compulsoryPurchase", square: sq } as any;
              if (specProblem(st, spec, me) || dup(spec)) continue;
              const v = lot.buildSpend + sq;
              if (v > bv) (bv = v), (bestSq = sq);
            }
          if (bestSq >= 0) {
            stat(c.mem, "gangCP");
            return { type: "politics/table", seat: me, motion: { kind: "compulsoryPurchase", square: bestSq } } as Action;
          }
        }
      }
      return base.move!(c0);
    },
    ...(base.veto ? { veto: base.veto } : {}),
  };
}

function pact(base: SimHooks, ally: SeatId): SimHooks {
  return {
    move: (c0) => {
      const c = c0 as C;
      const st = c.state;
      const me = c.seat;
      const cs = ((st.modules as any).contracts?.contracts ?? {}) as Record<string, any>;
      const x = (c.mem.x ??= {});
      for (const k of Object.values(cs))
        if (k.status === "offered" && k.proposer === ally && k.draft.parties.includes(me) && !(k.signatures ?? []).includes(me)) {
          x.bad ??= {};
          if (x.bad[k.id]) continue;
          x.bad[k.id] = 1;
          stat(c.mem, "pactSign");
          return { type: "contracts/sign", seat: me, contract: k.id } as Action;
        }
      const actv = st.seats.find((s) => s.id === ally)?.status === "active";
      const R = st.clock.roundsPerQuarter;
      const rd = st.clock.round;
      const qoy = st.clock.quarterOfYear;
      const Q = st.clock.quarter;
      const window = (Q >= 12 && qoy === 4 && rd < R) || (Q >= 11 && qoy === 3 && rd === R);
      if (actv && LL().mayorElect && window && x.gaveQ !== Q) {
        const { t } = project(st, me);
        const mine = t.votes[me] ?? 0;
        const his = t.votes[ally] ?? 0;
        const nw = buildView(c.engine, st, me, c.brain).netWorthBySeat as Record<string, number>;
        if (mine < his || (mine === his && (nw[me] ?? 0) < (nw[ally] ?? 0))) {
          x.gaveQ = Q;
          const clauses: any[] = [];
          for (const w of WARDS)
            for (const sq of w.streets)
              if (st.lots[sq]!.owner === me && !st.lots[sq]!.mortgaged && !deedEncumbrance(st as any, sq))
                clauses.push({ id: "d" + sq, trigger: { kind: "immediately" }, action: { kind: "transfer_deed", from: me, to: ally, square: sq }, penalty: null, repeat: false, governing: null });
          const give = Math.floor((0.4 * Math.max(0, cashOf(st, me) - 10000)) / 100) * 100;
          if (give >= 100) clauses.push({ id: "p", trigger: { kind: "immediately" }, action: { kind: "pay", from: me, to: ally, cents: give }, penalty: null, repeat: false, governing: null });
          if (clauses.length) {
            stat(c.mem, "pactGive");
            stat(c.mem, "pactDeeds", clauses.filter((k) => k.id !== "p").length);
            return { type: "contracts/propose", seat: me, draft: { title: "pact", parties: [me, ally], clauses, collateral: [], registered: true, expiryQuarter: null, governing: "exact" } } as unknown as Action;
          }
        }
      }
      return base.move!(c0);
    },
    ...(base.veto ? { veto: base.veto } : {}),
  };
}

/** Audit B1 (critique §1.1): 1 cent more than any rival, both sides of every race, in Q4. */
function cent(base: SimHooks): SimHooks {
  return {
    move: (c0) => {
      const c = c0 as C;
      const st = c.state;
      if (st.clock.quarterOfYear === 4 && !st.modules.politics.seats[c.seat]?.frozen) {
        const p = polR(st) as any;
        for (const x of p.councillors) {
          if (x.vacant) continue;
          const book = p.campaign?.[x.id];
          for (const side of ["incumbent", "challenger"]) {
            const mine = book?.[side]?.[c.seat] ?? 0;
            let top = 0;
            for (const [s, v] of Object.entries(book?.[side] ?? {})) if (s !== c.seat) top = Math.max(top, v as number);
            const key = `${x.id}|${side}|${st.clock.quarter}|${top}`;
            const tried = ((c.mem.x ??= {}).tried ??= {});
            if (mine <= top && cashOf(st, c.seat) > top + 1 && !tried[key]) {
              tried[key] = 1;
              stat(c.mem, "cent", top + 1 - mine);
              return { type: "politics/campaign", seat: c.seat, councillor: x.id, side, cents: top + 1 - mine } as Action;
            }
          }
        }
      }
      return base.move!(c0);
    },
    ...(base.veto ? { veto: base.veto } : {}),
  };
}

/** The B1 attack at the floor: top donor on the likely winning side of every race, ƒ100 (or the floor) + 1 cent over rivals. */
function donor100(base: SimHooks): SimHooks {
  return {
    move: (c0) => {
      const c = c0 as C;
      const st = c.state;
      const floor = (LL().donorFloor ?? 10000) as number;
      if (st.clock.quarterOfYear === 4 && !st.modules.politics.seats[c.seat]?.frozen) {
        const p = polR(st) as any;
        const x0 = (c.mem.x ??= {});
        const yr = st.clock.year;
        if (x0.yr !== yr) (x0.yr = yr), (x0.spent = 0);
        for (const x of p.councillors) {
          if (x.vacant) continue;
          const book = p.campaign?.[x.id] ?? { incumbent: {}, challenger: {} };
          const side = incumbentShare(st as any, x) >= 50 ? "incumbent" : "challenger";
          const other = side === "incumbent" ? "challenger" : "incumbent";
          if ((book[other]?.[c.seat] ?? 0) > 0) continue;
          const mine = book[side]?.[c.seat] ?? 0;
          let top = 0;
          for (const [s, v] of Object.entries(book[side] ?? {})) if (s !== c.seat) top = Math.max(top, v as number);
          const want = Math.max(floor, top + 1);
          const add = want - mine;
          if (add <= 0) continue;
          const key = `${x.id}|${st.clock.quarter}|${want}`;
          const tried = (x0.tried ??= {});
          if (tried[key]) continue;
          if (add > 30000 || x0.spent + add > 200000 || cashOf(st, c.seat) < add + 20000) continue;
          tried[key] = 1;
          x0.spent += add;
          stat(c.mem, "donorF", add / 100);
          return { type: "politics/campaign", seat: c.seat, councillor: x.id, side, cents: add } as Action;
        }
      }
      return base.move!(c0);
    },
    ...(base.veto ? { veto: base.veto } : {}),
  };
}

// ------------------------------------------------------------------ jobs

function attackers(cond: string, n: number, seed: number): number[] {
  if (cond === "cent" || cond === "donor100") return [seed % n];
  if (cond === "pact") return seed % 2 === 0 ? [0, 2] : [1, 3];
  return [];
}

export function runJob(job: TJob): { job: TJob; o: POutcome } {
  try {
    const v = tuneRuleOf(job.base);
    if (!v) throw new Error(`unknown rules ${job.base}`);
    const phase = applySim(v, job.seed);
    const seats = job.labels.map((label, i) => {
      let hooks = mayorHooks(label, v);
      if (job.cond === "gang") hooks = gang(hooks);
      if (job.cond === "cent" && job.att.includes(i)) hooks = cent(hooks);
      if (job.cond === "donor100" && job.att.includes(i)) hooks = donor100(hooks);
      if (job.cond === "pact" && job.att.includes(i)) hooks = pact(hooks, `s${job.att.find((t) => t !== i)}` as SeatId);
      return { label, brain: { personality: mayorPersonality(label, v), difficulty: DIFFICULTIES.master }, hooks };
    });
    const o = playMayor({ seed: job.seed, seats, maxQuarters: job.cap, engine: stratEngine(!!v.rescale), variant: v, startPhase: phase });
    return { job, o };
  } catch (e) {
    const msg = e instanceof Error ? (e.stack ?? e.message).slice(0, 600) : String(e);
    return { job, o: { error: `uncaught: ${msg}`, ending: "error", seats: [] } as unknown as POutcome };
  }
}

function buildJobs(): TJob[] {
  const mode = arg("mode", "smoke");
  const rules = arg("rules", "P0,F").split(",");
  const conds = arg("conds", "ctl").split(",");
  const cap = Number(arg("cap", "40"));
  const seedBase = Number(arg("seed", "97101"));
  const jobs: TJob[] = [];
  let id = 0;
  const push = (seats: number, group: string, labels: MayorLabel[], seed: number) => {
    for (const r of rules)
      for (const cond of conds) {
        const rep = cond === "ctl" ? r : `${r}@${cond}`;
        jobs.push({ id: id++, mode, rules: rep, base: r, cond, att: attackers(cond, seats, seed), seats, group, labels, seed, cap });
      }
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
  return lim > 0 ? jobs.slice(0, lim * rules.length * conds.length) : jobs;
}

async function main(): Promise<void> {
  if (!patched()) throw new Error("run the patched bundle (mp-mayor-tune-bundle.ts → dist/mp-mayor-tune.mjs)");
  const jobs = buildJobs();
  const workers = Math.min(3, Number(arg("workers", "3")));
  const minutes = Number(arg("minutes", "18"));
  const json = arg("json", "");
  const t0 = Date.now();
  const deadline = t0 + minutes * 60_000;
  const results: Array<{ job: TJob; o: POutcome }> = [];
  let next = 0;
  let lastLog = 0;
  process.stdout.write(`[mp-mayor-tune] ${jobs.length} jobs, ${workers} workers, ${minutes} min\n`);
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
        w.on("message", (r: { job: TJob; o: POutcome }) => {
          results.push(r);
          const now = Date.now();
          if (now - lastLog > 60000) {
            lastLog = now;
            process.stdout.write(`[mp-mayor-tune] ${results.length}/${jobs.length} games, ${((now - t0) / 1000).toFixed(0)}s, errors ${results.filter((x) => x.o.error).length}\n`);
          }
          dispatch(w);
        });
        w.on("error", (e) => {
          process.stdout.write(`[mp-mayor-tune] worker error: ${String(e)}\n`);
          live -= 1;
          if (live === 0) done();
        });
        dispatch(w);
      }
    });
  const wall = (Date.now() - t0) / 1000;
  const byKey = new Map<string, Array<{ job: TJob; o: POutcome }>>();
  for (const r of results) {
    const k = `${r.job.group}|${r.job.seed}|${r.job.labels.join(",")}`;
    (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(r);
  }
  const nr = arg("rules", "P0,F").split(",").length * arg("conds", "ctl").split(",").length;
  const paired = [...byKey.values()].filter((xs) => xs.length === nr).flat();
  process.stdout.write(`[mp-mayor-tune] ${results.length} games (${paired.length} in complete pairs) in ${(wall / 60).toFixed(1)} min; errors ${results.filter((x) => x.o.error).length}\n`);
  for (const r of results.filter((x) => x.o.error).slice(0, 5)) process.stdout.write(`  error ${r.job.rules} seed ${r.job.seed}: ${r.o.error}\n`);
  if (json) writeFileSync(resolve(json), JSON.stringify({ results: paired, wall, args: process.argv.slice(2) }));
  if (arg("print", ""))
    for (const r of results)
      process.stdout.write(
        JSON.stringify({ rules: r.job.rules, labels: r.job.labels, q: r.o.quarters, turns: r.o.turns, end: r.o.ending, win: r.o.winner, rich: r.o.winnerWasRichest, err: r.o.error, ms: r.o.ms, elec: r.o.elections, nc: r.o.nc, ev: r.o.ev, hook: r.o.seats?.map((s) => s.hook) }) + "\n",
      );
  void mxR;
}

if (isMainThread) {
  main().catch((e) => {
    process.stdout.write(`[mp-mayor-tune] failed: ${e instanceof Error ? e.stack : String(e)}\n`);
    process.exit(1);
  });
} else {
  parentPort!.on("message", (job: TJob) => parentPort!.postMessage(runJob(job)));
}
