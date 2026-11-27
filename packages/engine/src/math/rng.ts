/**
 * Seeded randomness (ECONOMY_MATH §1.3).
 * sfc32 generator, seeded via splitmix32, with one independent stream per subsystem
 * so that adding draws in one subsystem never changes the dice.
 */
import { detLn } from "./det";

export type StreamName = "dice" | "market" | "events" | "ai" | "cards" | "court";
export const STREAMS: readonly StreamName[] = ["dice", "market", "events", "ai", "cards", "court"];

/** Serializable generator state (4 × uint32, plus a spare normal for the polar method). */
export interface RngState {
  s: [number, number, number, number];
  spare: number | null;
}

function splitmix32(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (x + 0x9e3779b9) >>> 0;
    let z = x;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  };
}

/** Hash a string (seed text or stream name) to uint32 (FNV-1a). */
export function hashString(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function createRng(seed: number, stream: string): RngState {
  const sm = splitmix32((seed ^ hashString(stream)) >>> 0);
  const st: RngState = { s: [sm(), sm(), sm(), sm()], spare: null };
  for (let i = 0; i < 15; i++) nextU32(st); // warm up
  return st;
}

/** Next uint32. Mutates the state in place. */
export function nextU32(st: RngState): number {
  let [a, b, c, d] = st.s;
  const t = (((a + b) >>> 0) + d) >>> 0;
  d = (d + 1) >>> 0;
  a = b ^ (b >>> 9);
  b = (c + (c << 3)) >>> 0;
  c = ((c << 21) | (c >>> 11)) >>> 0;
  c = (c + t) >>> 0;
  st.s = [a >>> 0, b >>> 0, c, d];
  return t;
}

/** Uniform in [0, 1) with 32 bits of resolution. */
export function nextFloat(st: RngState): number {
  return nextU32(st) / 4294967296;
}

/** Uniform integer in [lo, hi] inclusive, unbiased (rejection sampling). */
export function nextInt(st: RngState, lo: number, hi: number): number {
  const span = hi - lo + 1;
  if (span <= 0 || span > 4294967296) throw new Error(`bad range ${lo}..${hi}`);
  const limit = Math.floor(4294967296 / span) * span;
  let x: number;
  do x = nextU32(st); while (x >= limit);
  return lo + (x % span);
}

/** Standard normal via the Marsaglia polar method (uses only detLn and sqrt). */
export function nextNormal(st: RngState): number {
  if (st.spare !== null) {
    const v = st.spare;
    st.spare = null;
    return v;
  }
  let u: number, v: number, s: number;
  do {
    u = nextFloat(st) * 2 - 1;
    v = nextFloat(st) * 2 - 1;
    s = u * u + v * v;
  } while (s >= 1 || s === 0);
  const m = Math.sqrt((-2 * detLn(s)) / s);
  st.spare = v * m;
  return u * m;
}

export function cloneRng(st: RngState): RngState {
  return { s: [...st.s] as RngState["s"], spare: st.spare };
}
