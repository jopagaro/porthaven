/**
 * Attacks on the REAL rules-edition-3 engine (no bundle patches): whole AI games at 4 seats, each
 * attack arm paired with a control (`ctl`) on the same seed, line-up and seat order. The line-ups
 * are a round robin over the seven rivals (every 4 of 7, rotated), `--rot` passes of 35.
 *
 *   node packages/sim/node_modules/.bin/esbuild packages/sim/src/ed3-attack-run.ts --bundle \
 *     --platform=node --format=esm --target=node20 --outfile=<scratch>/ed3-attack.mjs
 *   node <scratch>/ed3-attack.mjs --conds ctl,cent,donor100,gang --rot 2 --workers 3 --minutes 18 --json a.json
 *
 * Arms: ed3-attack-arms.ts. Summary: ed3-attack-report.ts.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { createAiDriver, rivalBrain, RIVAL_IDS, type Brain } from "../../ai/src/index";
import { EngineError, MODULES, createEngine, isEngineError, makeConfig, type Action, type ApplyOptions, type Engine, type GameEvent, type GameState, type SeatId } from "../../engine/src/index";
import { chairOf } from "../../engine/src/modules/politics/levers";
import { armsFor, newArmMem, type Arm, type ArmCtx, type ArmMem, type Cond } from "./ed3-attack-arms";

declare const process: { argv: string[]; exit(code: number): never; stdout: { write(s: string): void } };

export interface AJob {
  id: number;
  cond: Cond;
  /** Attacking seat indices (empty for ctl and gang, where every seat is armed). */
  att: number[];
  labels: string[];
  seed: number;
  cap: number;
  diff: "easy" | "normal" | "hard" | "master";
  pairKey: string;
}

export interface AElection {
  q: number;
  kind: string;
  result: string;
  winner: number | null;
  best: number;
  need: number;
  bar: number;
  mood: number;
}

export interface AOutcome {
  job: AJob;
  error: string | null;
  route: string;
  winner: number | null;
  reason: string | null;
  turns: number;
  quarters: number;
  actions: number;
  bankrupt: number;
  elections: AElection[];
  /** Mood after each quarter-end, index 0 = after Q1. */
  mood: number[];
  minMood: number;
  riots: number;
  /** No Confidence votes: [sponsor index, passed, quarter]. */
  nc: Array<[number | null, boolean, number]>;
  /** Arm statistics summed over the armed seats, and the arm's own actions refused by the engine. */
  armStat: Record<string, number>;
  armActs: number;
  armRefused: number;
  /** The engine's refusals of arm actions: "type: message" → count. */
  refusedWhy: Record<string, number>;
  vetoes: number;
  /** Levers pulled by the attacking seats: "TICKER:lever:outcome" → count. */
  levers: Record<string, number>;
  /** Quarters (at each quarter-end) the attacking seats held each of FSI, PWW, GLC, HSL. */
  chairQ: Record<string, number>;
  /** Quarter in which the first attacker first held a bomb chair, or null. */
  firstChairQ: number | null;
  ms: number;
}

const DESK = new Set(["desk", "resolve", "morningPost"]);
const BOMB = ["FSI", "PWW", "GLC", "HSL"];
const HOOK_CAP = 16;

export function playJob(job: AJob): AOutcome {
  const t0 = Date.now();
  const base = createEngine(MODULES);
  const cfg = makeConfig({ seed: job.seed, rulesVersion: 3, seatCount: job.labels.length, seats: job.labels.map((id, i) => ({ kind: "ai" as const, name: `${id}-${i}` })) });
  const o: AOutcome = {
    job,
    error: null,
    route: "unfinished",
    winner: null,
    reason: null,
    turns: 0,
    quarters: 0,
    actions: 0,
    bankrupt: 0,
    elections: [],
    mood: [],
    minMood: 100,
    riots: 0,
    nc: [],
    armStat: {},
    armActs: 0,
    armRefused: 0,
    refusedWhy: {},
    vetoes: 0,
    levers: {},
    chairQ: {},
    firstChairQ: null,
    ms: 0,
  };
  let state: GameState = base.newGame(cfg);
  const seats = state.seats.map((s) => s.id);
  const idx = (s: SeatId | null | undefined) => (s ? seats.indexOf(s) : -1);
  const arms = armsFor(job.cond, job.att, seats);
  const attSeats = new Set(job.att.map((i) => seats[i]!));
  const mems: Partial<Record<SeatId, ArmMem>> = {};
  const brains: Partial<Record<SeatId, Brain>> = {};
  seats.forEach((s, i) => (brains[s] = rivalBrain(job.labels[i] as never, job.diff)));
  const ctxFor = (seat: SeatId, st: Readonly<GameState>): ArmCtx => {
    const mem = (mems[seat] ??= newArmMem());
    if (mem.refusedTurn !== st.turn.turnNumber) (mem.refusedTurn = st.turn.turnNumber), mem.refused.clear();
    return { engine: base, state: st, seat, brain: brains[seat]!, mem };
  };
  const vetoEngine: Engine = {
    ...base,
    apply: (s: GameState, a: Action, opts?: ApplyOptions) => {
      const seat = (a as { seat?: SeatId }).seat;
      const arm = seat ? arms[seat] : undefined;
      if (seat && arm?.veto && arm.veto(ctxFor(seat, s), a)) {
        o.vetoes += 1;
        throw new EngineError("ILLEGAL_ACTION", "vetoed by the attack arm");
      }
      return base.apply(s, a, opts);
    },
  };
  const driver = createAiDriver(vetoEngine, brains);
  let lastQ = state.clock.quarter;
  let lastTurn = state.turn.turnNumber;
  let sinceTurn = 0;
  let hookTurn = -1;
  let hookN = 0;

  const onEvents = (evs: readonly GameEvent[]) => {
    for (const e of evs as any[]) {
      if (e.type === "politics/mayorElection") {
        const el = e.election;
        let best = 0;
        for (const v of Object.values(el.votes ?? {}) as number[]) best = Math.max(best, v ?? 0);
        o.elections.push({ q: el.quarter, kind: el.kind, result: el.result, winner: el.winner ? idx(el.winner) : null, best, need: el.need, bar: el.bar, mood: el.mood });
      } else if (e.type === "politics/vote" && e.result?.spec?.kind === "noConfidence") {
        o.nc.push([e.result.sponsor ? idx(e.result.sponsor) : null, !!e.result.passed, e.result.quarter]);
      } else if (e.type === "politics/riot" || (e.type === "events/disaster" && e.kind === "riot")) o.riots += 1;
      else if (e.type === "core/seatBankrupt") o.bankrupt += 1;
      else if (e.type === "politics/leverPulled" && attSeats.has(e.lever.seat)) {
        const k = `${e.lever.ticker}:${e.lever.lever}`;
        o.levers[k] = (o.levers[k] ?? 0) + 1;
        if (e.lever.outcome) o.levers[`${k}:${e.lever.outcome}`] = (o.levers[`${k}:${e.lever.outcome}`] ?? 0) + 1;
      } else if (e.type === "politics/wardOutage" && attSeats.has(e.seat)) {
        const k = `outage:${e.outage ? "yes" : "no"}`;
        o.levers[k] = (o.levers[k] ?? 0) + 1;
      }
    }
  };
  const tryArm = (seat: SeatId, arm: Arm, kind: "move" | "offTurn"): boolean => {
    for (let k = 0; k < 4; k++) {
      const c = ctxFor(seat, state);
      const a = arm[kind]?.(c) ?? null;
      if (!a) return false;
      try {
        const r = base.apply(state, a, { checkInvariants: false });
        state = r.state;
        o.actions += 1;
        o.armActs += 1;
        onEvents(r.events);
        return true;
      } catch (e) {
        if (!isEngineError(e)) throw e;
        c.mem.refused.add(JSON.stringify(a));
        o.armRefused += 1;
        const why = `${a.type}: ${e.message.replace(/[0-9.,ƒ¢]+/g, "#").slice(0, 90)}`;
        o.refusedWhy[why] = (o.refusedWhy[why] ?? 0) + 1;
      }
    }
    return false;
  };

  try {
    while (state.status === "playing" && state.clock.quarter <= job.cap) {
      let acted = false;
      if (state.pending.length === 0 && DESK.has(state.turn.phase)) {
        if (hookTurn !== state.turn.turnNumber) (hookTurn = state.turn.turnNumber), (hookN = 0);
        if (hookN < HOOK_CAP) {
          for (const s of seats) {
            const arm = arms[s];
            if (!arm?.offTurn || s === state.turn.active || state.seats.find((x) => x.id === s)!.status !== "active") continue;
            if (tryArm(s, arm, "offTurn")) {
              acted = true;
              break;
            }
          }
          const act = state.turn.active;
          const arm = arms[act];
          if (!acted && arm?.move && state.pending.length === 0 && DESK.has(state.turn.phase) && tryArm(act, arm, "move")) acted = true;
          if (acted) hookN += 1;
        }
      }
      if (!acted) {
        const r = driver.step(state);
        if (!r) throw new Error(`STALL: no actor at turn ${state.turn.turnNumber} (${state.turn.phase})`);
        state = r.state;
        o.actions += 1;
        onEvents(r.events);
      }
      if (state.clock.quarter !== lastQ) {
        const m = (state.modules as any).politics?.mood ?? 60;
        o.mood.push(m);
        o.minMood = Math.min(o.minMood, m);
        for (const t of BOMB) {
          const ch = chairOf(state, t);
          if (ch && attSeats.has(ch)) {
            o.chairQ[t] = (o.chairQ[t] ?? 0) + 1;
            if (o.firstChairQ === null) o.firstChairQ = lastQ;
          }
        }
        lastQ = state.clock.quarter;
      }
      if (state.turn.turnNumber !== lastTurn) (lastTurn = state.turn.turnNumber), (sinceTurn = 0);
      else if (++sinceTurn > 5_000) throw new Error(`STALL: 5000 actions in turn ${lastTurn} (${state.turn.phase})`);
    }
    if (state.status === "over") {
      const res = state.result;
      o.reason = res?.reason ?? null;
      o.winner = res?.winner ? idx(res.winner) : null;
      const last = o.elections[o.elections.length - 1];
      if (last && last.result === "elected" && last.winner === o.winner) o.route = `mayor:${last.kind}`;
      else if (res?.reason && /mayor/i.test(res.reason)) o.route = "mayor:other";
      else o.route = o.winner === null ? "none" : "lastSolvent";
    }
  } catch (e) {
    o.error = e instanceof Error ? (e.stack ?? e.message).slice(0, 700) : String(e);
    o.route = "error";
  }
  o.turns = state.turn.turnNumber;
  o.quarters = state.clock.quarter;
  for (const s of seats) {
    const m = mems[s];
    if (!m) continue;
    for (const [k, v] of Object.entries(m.stat)) o.armStat[k] = (o.armStat[k] ?? 0) + v;
  }
  o.ms = Date.now() - t0;
  return o;
}

// ------------------------------------------------------------------ jobs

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

export function buildJobs(conds: readonly Cond[], rot: number, cap: number, seedBase: number, diff: AJob["diff"]): AJob[] {
  const jobs: AJob[] = [];
  const subs = subsets(RIVAL_IDS, 4);
  let id = 0;
  for (let b = 0; b < rot; b++)
    subs.forEach((sub, li) => {
      const r = (b + li) % 4;
      const labels = [...sub.slice(r), ...sub.slice(0, r)] as string[];
      const seed = (seedBase + b * 10_007 + li * 101) >>> 0;
      const one = (2 * b + li) % 4;
      const two = (b + li) % 2 === 0 ? [0, 2] : [1, 3];
      for (const cond of conds) {
        const att = cond === "pact" ? two : cond === "ctl" || cond === "gang" ? [] : [one];
        jobs.push({ id: id++, cond, att, labels, seed, cap, diff, pairKey: `${seed}|${labels.join(",")}` });
      }
    });
  return jobs;
}

async function main(): Promise<void> {
  const conds = arg("conds", "ctl").split(",") as Cond[];
  const jobs = buildJobs(conds, Number(arg("rot", "2")), Number(arg("cap", "48")), Number(arg("seed", "31001")), arg("diff", "master") as AJob["diff"]);
  const lim = Number(arg("limit", "0"));
  const todo = lim > 0 ? jobs.slice(0, lim * conds.length) : jobs;
  const workers = Math.min(3, Number(arg("workers", "3")));
  const minutes = Number(arg("minutes", "18"));
  const json = arg("json", "");
  const t0 = Date.now();
  const deadline = t0 + minutes * 60_000;
  const results: AOutcome[] = [];
  let next = 0;
  let lastLog = t0;
  process.stdout.write(`[ed3-attack] ${todo.length} games (${conds.join(",")}), ${workers} workers, ${minutes} min\n`);
  if (workers <= 0) {
    for (const j of todo) {
      if (Date.now() > deadline) break;
      results.push(playJob(j));
    }
  } else
    await new Promise<void>((done) => {
      let live = 0;
      const self = fileURLToPath(import.meta.url);
      const dispatch = (w: Worker) => {
        if (next < todo.length && Date.now() <= deadline) return void w.postMessage(todo[next++]!);
        void w.terminate();
        if (--live === 0) done();
      };
      for (let i = 0; i < Math.min(workers, todo.length); i++) {
        const w = new Worker(self, { workerData: { worker: true } });
        live += 1;
        w.on("message", (r: AOutcome) => {
          results.push(r);
          const now = Date.now();
          if (now - lastLog > 60_000) {
            lastLog = now;
            process.stdout.write(`[ed3-attack] ${results.length}/${todo.length}, ${((now - t0) / 1000).toFixed(0)} s, errors ${results.filter((x) => x.error).length}\n`);
          }
          dispatch(w);
        });
        w.on("error", (e) => {
          process.stdout.write(`[ed3-attack] worker error: ${String(e)}\n`);
          if (--live === 0) done();
        });
        dispatch(w);
      }
    });
  const wall = (Date.now() - t0) / 1000;
  process.stdout.write(`[ed3-attack] ${results.length} games in ${(wall / 60).toFixed(1)} min; errors ${results.filter((x) => x.error).length}\n`);
  for (const r of results.filter((x) => x.error).slice(0, 5)) process.stdout.write(`  error ${r.job.cond} seed ${r.job.seed}: ${r.error}\n`);
  if (json) writeFileSync(resolve(json), JSON.stringify({ results, wall, args: process.argv.slice(2) }));
}

if (isMainThread) {
  main().catch((e) => {
    process.stdout.write(`[ed3-attack] failed: ${e instanceof Error ? e.stack : String(e)}\n`);
    process.exit(1);
  });
} else {
  parentPort!.on("message", (job: AJob) => parentPort!.postMessage(playJob(job)));
}
