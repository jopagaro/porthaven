/**
 * Expected base-rate path and the risk-free curve (ECONOMY_MATH §4.3–4.4), plus
 * issuer yields (§7.2).
 *
 * If the macro module publishes a curve in its state it is used as is.
 * Otherwise the exact §4.3 propagation is run here over (phase, age ∈ {1,2,3+},
 * b on the 25bp grid). The result is a pure function of (phase, age, b), so it is
 * memoised in a module-level cache (never in state).
 */
import type { EntityId, GameState } from "../../core/types";
import {
  BOND_MAX_N,
  LIQUIDITY_PREMIUM_BP,
  MIN_PHASE_AGE,
  PHASES,
  PHASE_ADVANCE_P,
  PHASE_PARAMS,
  RATE_STEP_BP,
  RATING_SPREAD_BP,
  TERM_PREMIUM_BP,
  type Phase,
  type Rating,
} from "./params";
import { macroView, ratingOf } from "./readers";

const GRID = 81; // 0..2000bp in 25bp steps
const HORIZON = 16;

function round25(bp: number): number {
  return Math.round(bp / 25) * 25;
}

/** One deterministic step of the base-rate rule (§4.2). */
export function nextBaseRate(b: number, phase: Phase): number {
  const target = PHASE_PARAMS[phase].targetBp;
  const d = Math.max(-RATE_STEP_BP, Math.min(RATE_STEP_BP, target - b));
  return Math.max(0, Math.min(2000, round25(b + d)));
}

const pathCache = new Map<string, number[]>();

function add(a: Float64Array, i: number, v: number): void {
  a[i] = (a[i] ?? 0) + v;
}

/** E[b_{t+k}] for k = 1..16 under the game's own Markov rules, in bp (real). */
export function expectedRatePath(phase: Phase, age: number, baseBp: number): number[] {
  const b0 = Math.max(0, Math.min(2000, round25(baseBp)));
  const a0 = Math.max(1, Math.min(3, Math.round(age)));
  const key = `${phase}|${a0}|${b0}`;
  const hit = pathCache.get(key);
  // The cache is shared by every game in the process (a server runs many rooms): hand out
  // copies, so a caller that mutates its array cannot change another game's prices.
  if (hit) return hit.slice();
  const nP = PHASES.length;
  const size = nP * 3 * GRID;
  let dist = new Float64Array(size);
  const idx = (p: number, a: number, b: number) => (p * 3 + (a - 1)) * GRID + b / 25;
  dist[idx(PHASES.indexOf(phase), a0, b0)] = 1;
  const out: number[] = [];
  for (let k = 1; k <= HORIZON; k++) {
    const next = new Float64Array(size);
    let eb = 0;
    for (let p = 0; p < nP; p++)
      for (let a = 1; a <= 3; a++)
        for (let g = 0; g < GRID; g++) {
          const pr = dist[(p * 3 + (a - 1)) * GRID + g]!;
          if (pr === 0) continue;
          const b = g * 25;
          if (a >= MIN_PHASE_AGE) {
            const np = (p + 1) % nP;
            const nb = nextBaseRate(b, PHASES[np]!);
            add(next, idx(np, 1, nb), pr * PHASE_ADVANCE_P);
            const sb = nextBaseRate(b, PHASES[p]!);
            add(next, idx(p, Math.min(3, a + 1), sb), pr * (1 - PHASE_ADVANCE_P));
            eb += pr * PHASE_ADVANCE_P * nb + pr * (1 - PHASE_ADVANCE_P) * sb;
          } else {
            const sb = nextBaseRate(b, PHASES[p]!);
            add(next, idx(p, a + 1, sb), pr);
            eb += pr * sb;
          }
        }
    out.push(eb);
    dist = next;
  }
  if (pathCache.size > 4096) pathCache.clear();
  pathCache.set(key, out);
  return out.slice();
}

export function termPremiumBp(n: number): number {
  return (TERM_PREMIUM_BP * Math.min(n, 16)) / 16;
}

/** Risk-free curve y_rf(n), n = 1..16 quarters, annual bp (real). */
export function riskFreeCurve(state: Readonly<GameState>): number[] {
  const m = macroView(state);
  if (m.curveBp) return m.curveBp.slice(0, HORIZON);
  const path = expectedRatePath(m.phase, m.phaseAge, m.baseBp);
  const out: number[] = [];
  let sum = 0;
  for (let n = 1; n <= HORIZON; n++) {
    sum += path[n - 1]!;
    out.push(sum / n + termPremiumBp(n));
  }
  return out;
}

export function riskFreeYield(state: Readonly<GameState>, n: number): number {
  const c = riskFreeCurve(state);
  const k = Math.max(1, Math.min(BOND_MAX_N, Math.round(n)));
  return c[k - 1]!;
}

export type IssuerKind = "city" | "corporate" | "player";

export function issuerKind(state: Readonly<GameState>, issuer: EntityId): IssuerKind {
  if (issuer === "EXCHEQUER") return "city";
  if (state.seats.some((s) => s.id === issuer)) return "player";
  return "corporate";
}

/** y(n) = y_rf(n) + spread(rating) × cycleMult + liquidityPremium (§7.2), annual bp (real). */
export function issuerYield(state: Readonly<GameState>, issuer: EntityId, n: number, rating?: Rating): number {
  const kind = issuerKind(state, issuer);
  const yrf = riskFreeYield(state, n);
  if (kind === "city") return yrf;
  const r = rating ?? ratingOf(state, issuer);
  const m = macroView(state);
  return yrf + RATING_SPREAD_BP[r] * m.spreadMult + LIQUIDITY_PREMIUM_BP[kind];
}
