/**
 * mp-micro: market-microstructure lab, ENGINE arithmetic (audit 3, 2026-11-30).
 *
 * Uses the real engine functions (quote / executeFill / tickCompany / quarterEndUpdate) on a real
 * new-game state, one ticker, with fair value held at the listing price so only the microstructure
 * shows. No engine file is edited. Run from packages/sim:  npx vite-node src/mp-micro-engine.ts
 */
import { MODULES, createEngine, makeConfig, createRng, nextFloat, nextNormal, type GameState, type RngState } from "../../engine/src/index";
import * as M from "../../engine/src/modules/bourse/market";
import type { CompanyState, BourseState } from "../../engine/src/modules/bourse/state";

const T = "PTC";
const eng = createEngine(MODULES);
const base: GameState = eng.newGame(makeConfig({ seed: 7, seatCount: 4 }));
const b0 = base.modules.bourse as BourseState;
const c0: CompanyState = JSON.parse(JSON.stringify(b0.companies[T]));
const N = base.shares.outstanding[T]!;
const P0 = c0.listingPriceCents; // 5000 = ƒ50
const TPQ = M.ticksPerQuarter(base);

export interface Lab {
  st: GameState;
  c: CompanyState;
  rng: RngState;
  tickNo: number;
}

function lab(seed: number, sigmaMult: number): Lab {
  const st = { ...base, modules: { ...base.modules, bourse: { ...b0, companies: { ...b0.companies } } } } as GameState;
  const b = st.modules.bourse as BourseState;
  b.sigmaMultMilli = Math.max(1, Math.round(sigmaMult * 1000));
  b.sigmaMultUntilQuarter = 1_000_000;
  const c = JSON.parse(JSON.stringify(c0)) as CompanyState;
  b.companies[T] = c;
  const rng = createRng(seed, "lab");
  // The next tick's noise is pre-drawn into state: re-draw it per run, or every run shares the base game's first tick.
  c.nextNoiseE9 = Math.round(nextNormal(rng) * 1e9);
  return { st, c, rng, tickNo: Math.floor(nextFloat(rng) * TPQ) };
}

/** One turn end: a tick, and at the quarter boundary the κ pull back to fair (= listing price). */
function tick(L: Lab): void {
  M.tickCompany(L.st, L.c, L.rng);
  L.tickNo++;
  if (L.tickNo % TPQ === 0) M.quarterEndUpdate(L.c, P0, 0);
}

function trade(L: Lab, qty: number, floor: boolean, absorb = true): number {
  return M.executeFill(L.st, T, qty, floor, L.rng, absorb).cashDelta;
}

const ref = (L: Lab) => M.refCents(L.c);

// ------------------------------------------------------------------ stats
interface Stat { mean: number; sd: number; win: number; p10: number; p50: number; p90: number }
function stat(xs: number[]): Stat {
  const n = xs.length;
  const mean = xs.reduce((a, x) => a + x, 0) / n;
  const sd = Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / n);
  const s = [...xs].sort((a, b) => a - b);
  return { mean, sd, win: xs.filter((x) => x > 0).length / n, p10: s[Math.floor(n * 0.1)]!, p50: s[Math.floor(n * 0.5)]!, p90: s[Math.floor(n * 0.9)]! };
}
const pc = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;
const fmt = (s: Stat) => `${pc(s.mean)} (sd ${pc(s.sd)}, win ${pc(s.win, 0)}, p10 ${pc(s.p10)}, p90 ${pc(s.p90)})`;

/** Commission (§8.12) on a profitable close within 8 turns: P = min(.6, .05 + 2q/N [+.15 rumour]); disgorge + 50%. */
function commission(profit: number, k: number, q: number, rumour: boolean, rng: RngState): number {
  if (profit <= 0 || k > 8) return profit;
  const p = Math.min(0.6, 0.05 + (2 * q) / N + (rumour ? 0.15 : 0));
  return nextFloat(rng) < p ? -0.5 * profit : profit;
}

const RUNS = Number(process.env.RUNS ?? 20000);
const out: string[] = [];
const log = (s = "") => {
  out.push(s);
  console.log(s);
};

log(`# Engine lab: ${T}, N=${N}, P0=ƒ${P0 / 100}, ticks/quarter=${TPQ}, runs=${RUNS}`);

// ------------------------------------------------------------------ A. immediate round trips
log("\n## A. Immediate round trip (buy then sell at once, same turn; no absorption on the sell)");
log("| q | % float | I total | avg buy vs mid | buy all-in | sell all-in | RT off/off | RT floor/off | RT floor/floor | ƒ lost off/off at ƒ50 | at ƒ5 (S2) |");
log("|---|---|---|---|---|---|---|---|---|---|---|");
for (const q of [1, 5, 10, 20, 50, 100, 250]) {
  const row = (fb: boolean, fs: boolean) => {
    const L = lab(1, 1);
    const pay = -trade(L, q, fb);
    const get = trade(L, -q, fs, false);
    return { pay, get, rt: (get - pay) / pay };
  };
  const a = row(false, false), bq = row(true, false), cq = row(true, true);
  const I = 0.25 * Math.sqrt(q / N);
  const Lq = lab(1, 1);
  const f = M.quote(Lq.st, T, q, { onFloor: true });
  log(`| ${q} | ${pc(q / N)} | ${pc(I, 2)} | ${pc(f.avgPrice / P0 - 1, 2)} | ${pc(a.pay / (q * P0) - 1, 2)} | ${pc(a.get / (q * P0) - 1, 2)} | ${pc(a.rt, 2)} | ${pc(bq.rt, 2)} | ${pc(cq.rt, 2)} | ƒ${((a.pay - a.get) / 100).toFixed(2)} | ƒ${((a.pay - a.get) / 1000).toFixed(2)} |`);
}

// ------------------------------------------------------------------ B. how far a buy moves P_ref and how much sticks
log("\n## B. One buy of q: P_ref path (σ≈0, mean over the η draw); fair value = listing price");
log("| q | I | mid jump | P_ref now | +1 tick | +4 | +8 | +16 (incl. 1 qtr-end pull) | after 4 qtr-ends | E[crowd total] |");
log("|---|---|---|---|---|---|---|---|---|---|");
for (const q of [10, 25, 50, 100, 250]) {
  const marks = [0, 1, 4, 8, 16, 64];
  const acc = marks.map(() => 0);
  let crowdTot = 0;
  let midJ = 0;
  for (let r = 0; r < RUNS; r++) {
    const L = lab(1000 + r, 0.001);
    L.tickNo = 1; // quarter end after 15 more ticks
    trade(L, q, false);
    midJ += M.midCents(L.c) / P0 - 1;
    crowdTot += M.remainingCrowd(L.c);
    let k = 0;
    for (const [i, m] of marks.entries()) {
      while (k < m) {
        tick(L);
        k++;
      }
      acc[i]! += Math.log(ref(L) / P0);
    }
  }
  const I = 0.25 * Math.sqrt(q / N);
  log(`| ${q} | ${pc(I)} | ${pc(midJ / RUNS)} | ${acc.map((x) => pc(Math.exp(x / RUNS) - 1)).join(" | ")} | ${pc(crowdTot / RUNS)} |`);
}

// ------------------------------------------------------------------ C. self-pump: buy q, hold k turns, sell q
function pump(q: number, k: number, sigmaMult: number, floorBuy: boolean, floorSell: boolean, rumour: number, seedBase: number) {
  const gross: number[] = [];
  const net: number[] = [];
  const cR = createRng(seedBase + 7, "comm");
  for (let r = 0; r < RUNS; r++) {
    const L = lab(seedBase + r, sigmaMult);
    let pay = -trade(L, q, floorBuy);
    if (rumour) {
      pay += rumour; // rumour cost
      if (nextFloat(L.rng) < 0.7) {
        const z = (() => {
          const u = Math.max(1e-12, nextFloat(L.rng));
          const v = nextFloat(L.rng);
          return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
        })();
        M.addCrowdTotal(L.c, 0.08 * Math.exp(0.5 * z - 0.125));
      }
    }
    for (let i = 0; i < k; i++) tick(L);
    const get = trade(L, -q, floorSell, true);
    const profit = get - pay;
    gross.push(profit / pay);
    net.push(commission(profit, k, q, rumour > 0, cR) / pay);
  }
  return { gross: stat(gross), net: stat(net) };
}
log("\n## C. Self-pump / momentum: buy q, hold k turns, sell q (Expansion σ 5%/qtr; fair = listing)");
log("Return on outlay. 'net' applies the Commission (profitable close within 8 turns: disgorge + 50% fine).");
log("| q | k | off/off gross | off/off net | floor-buy net | floor/floor net |");
log("|---|---|---|---|---|---|");
for (const q of [10, 25, 50, 100, 250]) {
  for (const k of [1, 2, 4, 8, 9, 12, 16, 24]) {
    const a = pump(q, k, 1, false, false, 0, 10_000);
    const bq = pump(q, k, 1, true, false, 0, 10_000);
    const cq = pump(q, k, 1, true, true, 0, 10_000);
    log(`| ${q} | ${k} | ${fmt(a.gross)} | ${pc(a.net.mean)} | ${pc(bq.net.mean)} | ${pc(cq.net.mean)} |`);
  }
}
log("\n### C2. Same in a Bust (σ 14%/qtr), q = 100");
log("| k | off/off net | floor-buy net |");
log("|---|---|---|");
for (const k of [4, 9, 16]) {
  const a = pump(100, k, 2.8, false, false, 0, 20_000);
  const bq = pump(100, k, 2.8, true, false, 0, 20_000);
  log(`| ${k} | ${fmt(a.net)} | ${fmt(bq.net)} |`);
}
log("\n### C3. Pump + bullish rumour (ƒ100; at ƒ50 shares; at S2's ƒ5 the same ƒ100 is 10× heavier)");
log("| q | k | off/off net (V0 ƒ50) | floor-buy net (V0) | floor-buy net (S2 ƒ5 price, rumour ƒ100) |");
log("|---|---|---|---|---|");
for (const q of [50, 100]) {
  for (const k of [4, 9, 12]) {
    const a = pump(q, k, 1, false, false, 10_000, 30_000);
    const bq = pump(q, k, 1, true, false, 10_000, 30_000);
    const s2 = pump(q, k, 1, true, false, 100_000, 30_000); // ƒ100 against a 10× smaller outlay ≡ ƒ1,000 at V0 prices
    log(`| ${q} | ${k} | ${fmt(a.net)} | ${pc(bq.net.mean)} | ${pc(s2.net.mean)} |`);
  }
}

// ------------------------------------------------------------------ D. piggyback / front-run / bystander
function multi(qa: number, qb: number, mode: "follow0" | "follow1" | "follow4" | "front", kb: number, ka: number, seedBase: number) {
  const rb: number[] = [];
  const ra: number[] = [];
  const raSolo: number[] = [];
  for (let r = 0; r < RUNS; r++) {
    // A alone (same seed) for the comparison
    {
      const L = lab(seedBase + r, 1);
      const payA = -trade(L, qa, false);
      for (let i = 0; i < ka; i++) tick(L);
      raSolo.push((trade(L, -qa, false) - payA) / payA);
    }
    const L = lab(seedBase + r, 1);
    let payA = 0, payB = 0, getA = 0, getB = 0;
    let t = 0;
    const events: Array<[number, () => void]> = [];
    if (mode === "front") {
      payB = -trade(L, qb, false);
      payA = -trade(L, qa, false);
    } else {
      payA = -trade(L, qa, false);
      const lag = mode === "follow0" ? 0 : mode === "follow1" ? 1 : 4;
      events.push([lag, () => (payB = -trade(L, qb, false))]);
    }
    const startB = mode === "front" ? 0 : mode === "follow0" ? 0 : mode === "follow1" ? 1 : 4;
    events.push([startB + kb, () => (getB = trade(L, -qb, false, true))]);
    events.push([ka, () => (getA = trade(L, -qa, false, true))]);
    events.sort((x, y) => x[0] - y[0]);
    for (const [when, fn] of events) {
      while (t < when) {
        tick(L);
        t++;
      }
      fn();
    }
    rb.push((getB - payB) / payB);
    ra.push((getA - payA) / payA);
  }
  return { b: stat(rb), a: stat(ra), aSolo: stat(raSolo) };
}
log("\n## D. Two players. A buys 100 (20% of float) and sells after 12 turns. B piggybacks or front-runs with qb and sells after kb turns (returns gross, no Commission).");
log("| B's play | qb | kb | B return | A return with B | A return alone |");
log("|---|---|---|---|---|---|");
for (const mode of ["front", "follow0", "follow1", "follow4"] as const) {
  for (const qb of [10, 25, 50]) {
    for (const kb of [4, 9, 12]) {
      const r = multi(100, qb, mode, kb, 12, 40_000);
      log(`| ${mode} | ${qb} | ${kb} | ${fmt(r.b)} | ${pc(r.a.mean)} | ${pc(r.aSolo.mean)} |`);
    }
  }
}

// bystander: C already holds 50 bought at P0 earlier; A buys q; C sells at k into the crowd, vs C selling with no pump
log("\n## E. Bystander: C already holds 50 shares. Value of C's sale k turns after A buys q, vs selling 50 with no pump (same seeds).");
log("| A's q | k | C's extra proceeds vs no-pump | ");
log("|---|---|---|");
for (const qa of [25, 100, 250]) {
  for (const k of [0, 1, 4, 9]) {
    const d: number[] = [];
    for (let r = 0; r < RUNS; r++) {
      const L1 = lab(50_000 + r, 1);
      trade(L1, qa, false);
      for (let i = 0; i < k; i++) tick(L1);
      const g1 = trade(L1, -50, false, true);
      const L2 = lab(50_000 + r, 1);
      for (let i = 0; i < k; i++) tick(L2);
      const g2 = trade(L2, -50, false, true);
      d.push(g1 / g2 - 1);
    }
    log(`| ${qa} | ${k} | ${fmt(stat(d))} |`);
  }
}

// ------------------------------------------------------------------ F. shorts / bear raid
log("\n## F. Short raid: short q, cover after k turns (fee 1.5%/qtr pro rata). Return on the short's notional. Expansion σ.");
log("| q | k | gross | net of Commission | E[P_ref drop at cover] |");
log("|---|---|---|---|---|");
for (const q of [25, 50, 100]) {
  for (const k of [4, 9, 16]) {
    const g: number[] = [], n: number[] = [], drop: number[] = [];
    const cR = createRng(61, "comm");
    for (let r = 0; r < RUNS; r++) {
      const L = lab(60_000 + r, 1);
      const proceeds = trade(L, -q, false);
      let fee = 0;
      for (let i = 0; i < k; i++) {
        fee += (0.015 * ref(L) * q) / TPQ;
        tick(L);
      }
      drop.push(ref(L) / P0 - 1);
      const cost = -trade(L, q, false, true);
      const profit = proceeds - cost - fee;
      g.push(profit / proceeds);
      n.push(commission(profit, k, q, false, cR) / proceeds);
    }
    log(`| ${q} | ${k} | ${fmt(stat(g))} | ${pc(stat(n).mean)} | ${pc(stat(drop).mean)} |`);
  }
}

// ------------------------------------------------------------------ G. accumulating control (251 shares)
log("\n## G. Accumulating 251 shares (50%+1): average cost a share vs listing, and P_ref at the end (σ≈0, mean over η).");
log("| plan | avg cost/share vs P0 | P_ref after last buy | P_ref 16 turns later |");
log("|---|---|---|---|");
for (const plan of [[251], [126, 125], [51, 50, 50, 50, 50], [26, 25, 25, 25, 25, 25, 25, 25, 25, 25]]) {
  for (const gap of [4, 16]) {
    if (plan.length === 1 && gap === 16) continue;
    let costs = 0, pEnd = 0, pLate = 0;
    const R = Math.min(RUNS, 5000);
    for (let r = 0; r < R; r++) {
      const L = lab(70_000 + r, 0.001);
      let paid = 0;
      for (const [i, q] of plan.entries()) {
        if (i > 0) for (let j = 0; j < gap; j++) tick(L);
        paid += -trade(L, q, false);
      }
      costs += paid / 251 / P0 - 1;
      pEnd += ref(L) / P0 - 1;
      for (let j = 0; j < 16; j++) tick(L);
      pLate += ref(L) / P0 - 1;
    }
    log(`| ${plan.length}×~${plan[1] ?? plan[0]} every ${plan.length > 1 ? gap : "-"} turns | ${pc(costs / R)} | ${pc(pEnd / R)} | ${pc(pLate / R)} |`);
  }
}

import { writeFileSync } from "node:fs";
writeFileSync(process.env.OUT ?? "/dev/null", out.join("\n") + "\n");
