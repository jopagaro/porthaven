/**
 * The AI's belief about the hidden cycle phase. It starts from the market's
 * public posterior (the exact Bayesian filter over the Exchequer's published
 * record: macro/belief.ts), which is the best estimate any player can make
 * without private cards. Lower difficulties blend in noise that is fixed for a
 * quarter. The true phase (state.modules.macro.phase) is never read.
 */
import { PHASES, STATE_COUNT, phaseParams, publicBelief, startPointOf, stateAt, type GameState, type MacroPhase, type SeatId } from "./engine";
import { quarterRng } from "./rng";
import { nextFloat } from "./engine";
import type { Difficulty } from "./types";

const PHASE_OF_STATE: number[] = Array.from({ length: STATE_COUNT }, (_, i) => PHASES.indexOf(stateAt(i).phase));
const cache = new Map<string, number[]>();

/** P(phase) for the six phases, in PHASES order, from the public record. */
export function publicPhaseBelief(state: Readonly<GameState>): number[] {
  const macro = state.modules.macro;
  const obs = macro?.observations;
  // Edition 3 announces the opening phase (macro.opening); earlier editions all start at START_POINT.
  const start = macro ? startPointOf(macro as never) : startPointOf({} as never);
  if (!obs) return PHASES.map((p) => (p === start.phase ? 1 : 0));
  const key = `${start.phase}|${start.baseBp}|${JSON.stringify(obs)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const dist = publicBelief(start, obs as never);
  const out = PHASES.map(() => 0);
  for (let i = 0; i < dist.length; i++) out[PHASE_OF_STATE[i]!]! += dist[i]!;
  const tot = out.reduce((a, b) => a + b, 0) || 1;
  const norm = out.map((x) => x / tot);
  if (cache.size > 4096) cache.clear();
  cache.set(key, norm);
  return norm;
}

export function seatPhaseBelief(state: Readonly<GameState>, seat: SeatId, difficulty: Difficulty): number[] {
  const base = publicPhaseBelief(state);
  const n = Math.max(0, Math.min(1, difficulty.beliefNoise));
  if (n === 0) return base;
  const rng = quarterRng(state, seat, "belief");
  const noise = PHASES.map(() => nextFloat(rng) + 1e-9);
  const ns = noise.reduce((a, b) => a + b, 0);
  return base.map((p, i) => (1 - n) * p + (n * noise[i]!) / ns);
}

export function expectation(belief: readonly number[], f: (p: MacroPhase) => number): number {
  let s = 0;
  PHASES.forEach((p, i) => (s += belief[i]! * f(p)));
  return s;
}

export function mostLikelyPhase(belief: readonly number[]): MacroPhase {
  let best = 0;
  for (let i = 1; i < belief.length; i++) if (belief[i]! > belief[best]!) best = i;
  return PHASES[best]!;
}

/** Expected rent multiplier under the belief. */
export function expectedRentMult(belief: readonly number[]): number {
  return expectation(belief, (p) => phaseParams(p).rentMultMilli / 1000);
}

/** P(phase ∈ set). */
export function pIn(belief: readonly number[], set: readonly MacroPhase[]): number {
  return PHASES.reduce((s, p, i) => (set.includes(p) ? s + belief[i]! : s), 0);
}
