/**
 * mp-micro: a parameterised replica of the Bourse price/fill model (audit 3, 2026-11-30), so that
 * candidate cost models can be compared with the current one on the same scenarios and seeds.
 * The replica is checked against the engine (mp-micro-engine.ts) for the current parameters.
 *
 * Run from packages/sim:  RUNS=20000 OUT=... npx vite-node src/mp-micro-model.ts
 */
import { writeFileSync } from "node:fs";
import { createRng, nextFloat, nextNormal, type RngState } from "../../engine/src/index";

export interface Params {
  name: string;
  form: "sqrt" | "linear";
  /** sqrt: I = c·sqrt(q/N).  linear: I = c·(q/N). */
  c: number;
  halfSpread: number;
  commission: number;
  perm: number;
  decay: number;
  /** Trade-driven crowd: total drift = η·I, η lognormal (mean, log-dispersion). 0 = no trade crowd. */
  etaMean: number;
  etaDisp: number;
  rho: number;
  cap: number;
  absorb: boolean;
}

export const NOW: Params = { name: "NOW", form: "sqrt", c: 0.25, halfSpread: 0.01, commission: 0.01, perm: 0.25, decay: 0.5, etaMean: 1.4, etaDisp: 1.0, rho: 0.8, cap: 0.6, absorb: true };

const N = 500;
const TPQ = 16;
const KAPPA = 0.25;

interface Mkt {
  ref: number; // log P_ref relative to fair (fair = 0)
  T: number;
  S: number;
  cum: number;
  eta: number;
  absorbS: number;
  eps: number;
  tickNo: number;
  sd: number;
  rng: RngState;
  p: Params;
}

function mkt(p: Params, seed: number, sigmaQ: number, tickNo?: number): Mkt {
  const rng = createRng(seed, "model");
  const eps = nextNormal(rng);
  const t0 = tickNo ?? Math.floor(nextFloat(rng) * TPQ);
  return { ref: 0, T: 0, S: 0, cum: 0, eta: 0, absorbS: 0, eps, tickNo: t0, sd: sigmaQ / Math.sqrt(TPQ), rng, p };
}

function absorbK(m: Mkt, qty: number): number {
  if (!m.p.absorb) return 1;
  const r = m.absorbS / (1 - m.p.rho);
  const aligned = qty < 0 ? r : -r;
  return aligned <= 0 ? 1 : Math.max(0.3, 1 - 4 * aligned);
}

/** Fill against the jobber; returns cash delta in units of fair value per share (P = e^{ref+T}). */
function fill(m: Mkt, qty: number, floor: boolean, absorb = true): number {
  const p = m.p;
  const q = Math.abs(qty);
  const sg = Math.sign(qty);
  const k = absorb ? absorbK(m, qty) : 1;
  const mid = Math.exp(m.ref + m.T);
  let I: number, avg: number;
  if (p.form === "sqrt") {
    const a = (p.c * k) / Math.sqrt(N);
    const z = a * Math.sqrt(q);
    I = z;
    if (sg > 0) avg = z < 1e-3 ? 1 + (2 * z) / 3 : (2 / (a * a * q)) * (Math.exp(z) * (z - 1) + 1);
    else avg = z < 1e-3 ? 1 - (2 * z) / 3 : (2 / (a * a * q)) * (1 - Math.exp(-z) * (z + 1));
  } else {
    I = (p.c * k * q) / N;
    avg = I < 1e-9 ? 1 : sg > 0 ? (Math.exp(I) - 1) / I : (1 - Math.exp(-I)) / I;
  }
  const hs = floor ? 0 : p.halfSpread;
  const cm = floor ? 0 : p.commission;
  const px = mid * avg * (1 + sg * hs);
  const notional = px * q;
  const comm = notional * cm;
  const signedI = sg * I;
  m.ref += p.perm * signedI;
  m.T += (1 - p.perm) * signedI;
  if (p.etaMean > 0) {
    if (Math.abs(m.S) < 1e-6) {
      const mu = Math.log(p.etaMean) - (p.etaDisp * p.etaDisp) / 2;
      m.eta = Math.exp(mu + p.etaDisp * nextNormal(m.rng));
      m.cum = 0;
    }
    m.S += m.eta * signedI * (1 - p.rho);
  }
  return sg > 0 ? -(notional + comm) : notional - comm;
}

function addCrowdTotal(m: Mkt, total: number): void {
  if (Math.abs(m.S) < 1e-6) m.cum = 0;
  m.S += total * (1 - m.p.rho);
}

function tick(m: Mkt): void {
  const p = m.p;
  let x = m.sd * m.eps - (m.sd * m.sd) / 2;
  m.eps = nextNormal(m.rng);
  if (m.S !== 0) {
    let ap = m.S;
    if (m.cum + ap > p.cap) ap = Math.max(0, p.cap - m.cum);
    if (m.cum + ap < -p.cap) ap = Math.min(0, -p.cap - m.cum);
    x += ap;
    m.cum += ap;
    m.S *= p.rho;
    if (Math.abs(m.S) < 1e-6) m.S = 0;
  }
  m.absorbS = m.S;
  m.ref += x;
  m.T *= p.decay;
  m.tickNo++;
  if (m.tickNo % TPQ === 0) m.ref += KAPPA * (0 - m.ref);
}

// ------------------------------------------------------------------ stats
interface Stat { mean: number; sd: number; win: number }
function stat(xs: number[]): Stat {
  const n = xs.length;
  const mean = xs.reduce((a, x) => a + x, 0) / n;
  const sd = Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / n);
  return { mean, sd, win: xs.filter((x) => x > 0).length / n };
}
const pc = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;
const fs = (s: Stat) => `${pc(s.mean)} (${pc(s.win, 0)} win)`;

function commissionNow(profit: number, k: number, q: number, rumour: boolean, rng: RngState): number {
  if (profit <= 0 || k > 8) return profit;
  const pr = Math.min(0.6, 0.05 + (2 * q) / N + (rumour ? 0.15 : 0));
  return nextFloat(rng) < pr ? -0.5 * profit : profit;
}

const RUNS = Number(process.env.RUNS ?? 20000);
const SIG = 0.05;

function roundTrip(p: Params, q: number, fb: boolean, fsl: boolean): number {
  const m = mkt(p, 1, 0, 0);
  const pay = -fill(m, q, fb);
  const get = fill(m, -q, fsl, false);
  return get / pay - 1;
}

function pump(p: Params, q: number, k: number, floorBuy: boolean, opts: { rumour?: number; comm?: boolean; sigma?: number } = {}): Stat {
  const xs: number[] = [];
  const cR = createRng(99, "comm");
  for (let r = 0; r < RUNS; r++) {
    const m = mkt(p, 10_000 + r, opts.sigma ?? SIG);
    let pay = -fill(m, q, floorBuy);
    if (opts.rumour !== undefined) {
      pay += opts.rumour * q; // rumour cost expressed per share of fair value
      if (nextFloat(m.rng) < 0.7) addCrowdTotal(m, 0.08 * Math.exp(0.5 * nextNormal(m.rng) - 0.125));
    }
    for (let i = 0; i < k; i++) tick(m);
    const get = fill(m, -q, false, true);
    let profit = get - pay;
    if (opts.comm) profit = commissionNow(profit, k, q, opts.rumour !== undefined, cR);
    xs.push(profit / pay);
  }
  return stat(xs);
}

/** B front-runs (buys before) A's buy of qa, both off the floor; B sells after kb turns, A after ka. */
function front(p: Params, qa: number, qb: number, kb: number, ka: number): { b: Stat; a: Stat } {
  const rb: number[] = [], ra: number[] = [];
  for (let r = 0; r < RUNS; r++) {
    const m = mkt(p, 40_000 + r, SIG);
    const payB = -fill(m, qb, false);
    const payA = -fill(m, qa, false);
    let getA = 0, getB = 0;
    for (let t = 1; t <= Math.max(ka, kb); t++) {
      tick(m);
      if (t === kb) getB = fill(m, -qb, false, true);
      if (t === ka) getA = fill(m, -qa, false, true);
    }
    rb.push(getB / payB - 1);
    ra.push(getA / payA - 1);
  }
  return { b: stat(rb), a: stat(ra) };
}

/** B follows A's buy one turn later; both sell; B sells at kb (counted from A's buy), A at ka. */
function follow(p: Params, qa: number, qb: number, kb: number, ka: number): Stat {
  const rb: number[] = [];
  for (let r = 0; r < RUNS; r++) {
    const m = mkt(p, 45_000 + r, SIG);
    fill(m, qa, false);
    tick(m);
    const payB = -fill(m, qb, false);
    let getB = 0;
    for (let t = 2; t <= Math.max(ka, kb); t++) {
      tick(m);
      if (t === ka && ka <= kb) fill(m, -qa, false, true);
      if (t === kb) getB = fill(m, -qb, false, true);
      if (t === ka && ka > kb) fill(m, -qa, false, true);
    }
    rb.push(getB / payB - 1);
  }
  return stat(rb);
}

function shortRaid(p: Params, q: number, k: number): { pl: Stat; drop: number } {
  const xs: number[] = [];
  let drop = 0;
  for (let r = 0; r < RUNS; r++) {
    const m = mkt(p, 60_000 + r, SIG);
    const proceeds = fill(m, -q, false);
    let fee = 0;
    for (let i = 0; i < k; i++) {
      fee += (0.015 * Math.exp(m.ref) * q) / TPQ;
      tick(m);
    }
    drop += Math.exp(m.ref) - 1;
    const cost = -fill(m, q, false, true);
    xs.push((proceeds - cost - fee) / proceeds);
  }
  return { pl: stat(xs), drop: drop / RUNS };
}

function accumulate(p: Params, plan: number[], gap: number): { cost: number; late: number } {
  let cost = 0, late = 0;
  const R = Math.min(RUNS, 5000);
  for (let r = 0; r < R; r++) {
    const m = mkt(p, 70_000 + r, 0.0001, 0);
    let paid = 0, n = 0;
    for (const [i, q] of plan.entries()) {
      if (i > 0) for (let j = 0; j < gap; j++) tick(m);
      paid += -fill(m, q, false);
      n += q;
    }
    cost += paid / n - 1;
    for (let j = 0; j < 16; j++) tick(m);
    late += Math.exp(m.ref) - 1;
  }
  return { cost: cost / R, late: late / R };
}

/** Bystander C sells 50 k turns after A buys qa: extra proceeds vs no buy. */
function bystander(p: Params, qa: number, k: number): number {
  let s = 0;
  for (let r = 0; r < RUNS; r++) {
    const m1 = mkt(p, 50_000 + r, SIG);
    fill(m1, qa, false);
    for (let i = 0; i < k; i++) tick(m1);
    const g1 = fill(m1, -50, false, true);
    const m2 = mkt(p, 50_000 + r, SIG);
    for (let i = 0; i < k; i++) tick(m2);
    const g2 = fill(m2, -50, false, true);
    s += g1 / g2 - 1;
  }
  return s / RUNS;
}

// ------------------------------------------------------------------ variants
const V = (o: Partial<Params> & { name: string }): Params => ({ ...NOW, ...o });
export const VARIANTS: Params[] = [
  NOW,
  V({ name: "NOW, no trade crowd", etaMean: 0 }),
  V({ name: "NOW, crowd η 0.5", etaMean: 0.5, etaDisp: 0.5, cap: 0.3 }),
  V({ name: "sqrt, fee 1% only, crowd η 0.5", halfSpread: 0, etaMean: 0.5, etaDisp: 0.5, cap: 0.3 }),
  V({ name: "LIN λ.25, fee 1%, no crowd", form: "linear", c: 0.25, halfSpread: 0, etaMean: 0 }),
  V({ name: "LIN λ.25, fee 1%, crowd η 0.5", form: "linear", c: 0.25, halfSpread: 0, etaMean: 0.5, etaDisp: 0.5, cap: 0.3 }),
  V({ name: "LIN λ.5, fee 1%, no crowd", form: "linear", c: 0.5, halfSpread: 0, etaMean: 0 }),
  V({ name: "LIN λ.5, fee 1%, crowd η 0.5", form: "linear", c: 0.5, halfSpread: 0, etaMean: 0.5, etaDisp: 0.5, cap: 0.3 }),
  V({ name: "LIN λ.5, fee 1%, crowd η 1.4 (as now)", form: "linear", c: 0.5, halfSpread: 0, etaMean: 1.4 }),
  V({ name: "LIN λ.4, fee 1%, no crowd", form: "linear", c: 0.4, halfSpread: 0, etaMean: 0 }),
  V({ name: "LIN λ.4, fee 1%, crowd η .25 fixed", form: "linear", c: 0.4, halfSpread: 0, etaMean: 0.25, etaDisp: 0.0001, cap: 0.3 }),
];

const out: string[] = [];
const log = (s = "") => {
  out.push(s);
  console.log(s);
};
const only = process.env.ONLY;
log(`# Model lab (replica), runs=${RUNS}, N=${N}, σ=${SIG * 100}%/qtr, ${TPQ} ticks/qtr, fair = start price`);
log("\nNote: % of float is what matters; at S2 (companies a tenth the size, same 500 shares) each florin buys 10× the float.");

for (const p of VARIANTS) {
  if (only && !p.name.includes(only)) continue;
  log(`\n## ${p.name}`);
  log("Immediate round trip off/off (floor/floor), by % of float: " + [1, 5, 10, 20, 50, 100, 250].map((q) => `${pc(q / N)}: ${pc(roundTrip(p, q, false, false))} (${pc(roundTrip(p, q, true, true))})`).join("; "));
  const rows: string[] = [];
  for (const q of [25, 100, 250]) {
    const cells = [4, 9, 16].map((k) => {
      const off = pump(p, q, k, false);
      const fl = pump(p, q, k, true);
      return `k${k}: ${fs(off)} / floor-buy ${pc(fl.mean)}`;
    });
    rows.push(`| ${q} (${pc(q / N, 0)}) | ${cells.join(" | ")} |`);
  }
  log("Pump: buy q, hold k turns, sell (off/off; floor-buy), NO Commission:");
  log("| q | k=4 | k=9 | k=16 |\n|---|---|---|---|\n" + rows.join("\n"));
  if (p === NOW) {
    log("Replica check vs engine (NOW, with Commission): q100 k9 off/off " + pc(pump(p, 100, 9, false, { comm: true }).mean) + ", q25 k9 " + pc(pump(p, 25, 9, false, { comm: true }).mean) + ", q100 k4 " + pc(pump(p, 100, 4, false, { comm: true }).mean));
  }
  const rp = [9].map((k) => `rumour pump q100 k${k} floor-buy (ƒ100 rumour at ƒ50 shares = 2% of outlay): ${fs(pump(p, 100, k, true, { rumour: 0.02 }))}`);
  log(rp.join("; "));
  const f1 = front(p, 100, 25, 9, 12);
  const f2 = front(p, 250, 25, 9, 12);
  log(`Front-run: B buys 25 just before A buys 100 → B ${fs(f1.b)}, A ${pc(f1.a.mean)}; before A buys 250 (a takeover block) → B ${fs(f2.b)}, A ${pc(f2.a.mean)}`);
  log(`Follow: B buys 25 one turn after A's 100, B sells at 9 (A at 12): ${fs(follow(p, 100, 25, 9, 12))}; B sells at 13 (after A): ${fs(follow(p, 100, 25, 13, 12))}`);
  log(`Bystander selling 50, 4 turns after A buys 100: +${pc(bystander(p, 100, 4))} vs no buy`);
  const sr = [50, 100].map((q) => { const s = shortRaid(p, q, 9); return `short ${q} cover at 9: ${fs(s.pl)}, P_ref ${pc(s.drop)}`; });
  log("Short raid: " + sr.join("; "));
  const acc = ([[251, 0], [50, 4], [50, 16]] as const).map(([sz, gap]) => {
    const plan = sz === 251 ? [251] : [51, 50, 50, 50, 50];
    const a = accumulate(p, plan, gap);
    return `${sz === 251 ? "one block" : `5 lots every ${gap}`}: avg ${pc(a.cost)} over start, P_ref +16 turns ${pc(a.late)}`;
  });
  log("Accumulate 251: " + acc.join("; "));
}

writeFileSync(process.env.OUT ?? "/dev/null", out.join("\n") + "\n");
