/**
 * Defensive, read-only views of data owned by other modules (macro, property,
 * banking, events, politics). The bourse never writes another module's state.
 *
 * Other modules were written in parallel, so every reader accepts several
 * plausible field names and falls back to the documented starting values
 * (Expansion, base 4%, phase age 3+, LVI 1.000, rating BBB, Reputation 50).
 */
import { DEV_LEVELS, WARDS, square } from "../../core/board";
import type { EntityId, GameState, SeatId } from "../../core/types";
import { PHASES, PHASE_PARAMS, RATINGS, type Phase, type Rating } from "./params";

type Obj = Record<string, unknown>;

function asObj(v: unknown): Obj | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** First finite number found at any of the dotted paths. */
export function pickNumber(root: unknown, paths: readonly string[]): number | null {
  for (const p of paths) {
    let cur: unknown = root;
    for (const k of p.split(".")) {
      const o = asObj(cur);
      if (!o) {
        cur = undefined;
        break;
      }
      cur = o[k];
    }
    const n = num(cur);
    if (n !== null) return n;
  }
  return null;
}

function pickString(root: unknown, paths: readonly string[]): string | null {
  for (const p of paths) {
    let cur: unknown = root;
    for (const k of p.split(".")) {
      const o = asObj(cur);
      if (!o) {
        cur = undefined;
        break;
      }
      cur = o[k];
    }
    if (typeof cur === "string") return cur;
  }
  return null;
}

function mod(state: Readonly<GameState>, name: string): unknown {
  return (state.modules as unknown as Obj)[name];
}

// ------------------------------------------------------------------ Macro

export interface MacroView {
  phase: Phase;
  /** 1, 2 or 3 (= 3+). */
  phaseAge: number;
  baseBp: number;
  spreadMult: number;
  tradeFactor: number;
  /** A ready-made risk-free curve from the macro module (bp, index n-1 → n quarters), if it publishes one. */
  curveBp: number[] | null;
}

function normPhase(v: unknown): Phase | null {
  if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v < PHASES.length) return PHASES[v]!;
  if (typeof v !== "string") return null;
  const s = v.toLowerCase();
  return (PHASES as readonly string[]).includes(s) ? (s as Phase) : null;
}

export function macroView(state: Readonly<GameState>): MacroView {
  const m = mod(state, "macro");
  const o = asObj(m) ?? {};
  const phase = normPhase(o.phase) ?? normPhase(asObj(o.cycle)?.phase) ?? "expansion";
  let baseBp = pickNumber(m, ["baseRateBp", "baseBp", "baseRate", "rateBp", "cycle.baseRateBp", "base"]);
  if (baseBp !== null && baseBp > 0 && baseBp < 1) baseBp = baseBp * 10000; // a fraction
  const age = pickNumber(m, ["phaseAge", "ageInPhase", "age", "quartersInPhase", "cycle.phaseAge"]);
  const spread = pickNumber(m, ["creditSpreadMult", "spreadMult", "creditSpreadMultMilli"]);
  const trade = pickNumber(m, ["tradeFactor", "tradeFactorMilli"]);
  let curveBp: number[] | null = null;
  for (const k of ["riskFreeCurveBp", "yieldCurveBp", "curveBp", "riskFreeCurve", "yieldCurve", "curve"]) {
    const c = o[k];
    if (Array.isArray(c) && c.length >= 16 && c.every((x) => typeof x === "number" && Number.isFinite(x) && x > -1000 && x < 5000)) {
      curveBp = c as number[];
      break;
    }
  }
  return {
    phase,
    phaseAge: age === null ? 3 : Math.max(1, Math.min(3, Math.round(age))),
    baseBp: baseBp === null ? 400 : Math.max(0, Math.min(2000, Math.round(baseBp))),
    spreadMult: spread === null ? PHASE_PARAMS[phase].spreadMult : spread > 50 ? spread / 1000 : spread,
    tradeFactor: trade === null ? PHASE_PARAMS[phase].tradeFactor : trade > 50 ? trade / 1000 : trade,
    curveBp,
  };
}

// ------------------------------------------------------------------ Property (LVI, assessed value, B)

/** LVI of a ward (1..8) as a real number (1.000 at start). */
export function wardLvi(state: Readonly<GameState>, ward: number): number {
  const p = mod(state, "property");
  const o = asObj(p) ?? {};
  for (const k of ["lviMilli", "lvi", "LVI", "wardLvi"]) {
    const t = o[k];
    let v: number | null = null;
    // Arrays are 0-based (length 8) or 1-based (length 9, index 0 unused).
    if (Array.isArray(t)) v = num(t[t.length >= 9 ? ward : ward - 1]);
    const ot = asObj(t);
    if (ot) v = num(ot[String(ward)]) ?? num(asObj(ot[String(ward)])?.lvi) ?? v;
    if (v !== null) return v > 50 ? v / 1000 : v;
  }
  const wards = o.wards;
  const w = Array.isArray(wards) ? wards[ward - 1] : asObj(wards)?.[String(ward)];
  const v = pickNumber(w, ["lviMilli", "lvi", "LVI"]);
  if (v !== null) return v > 50 ? v / 1000 : v;
  return 1;
}

/** Assessed value of a lot = (list + buildSpend) × LVI (ECONOMY_MATH §10.3), cents (real). */
export function assessedValue(state: Readonly<GameState>, sq: number): number {
  const s = square(sq);
  if (s.kind !== "street" && s.kind !== "tram" && s.kind !== "utility") return 0;
  const lot = state.lots[sq]!;
  const lvi = s.kind === "street" ? wardLvi(state, s.ward) : 1;
  return (s.price + lot.buildSpend) * lvi;
}

/** City-wide weighted building count B (Terrace 1, Tenement 2, Block 4, Tower 6). */
export function buildingCount(state: Readonly<GameState>): number {
  let b = 0;
  for (const l of state.lots) b += DEV_LEVELS[l.level]?.usageWeight ?? 0;
  return b;
}

export function totalBuildSpend(state: Readonly<GameState>): number {
  let s = 0;
  for (const l of state.lots) s += l.buildSpend;
  return s;
}

/** Streets of a ward. */
export function wardStreets(ward: number): number[] {
  return [...(WARDS[ward - 1]?.streets ?? [])];
}

/** Recorded rent collected on a square over recent quarters, if the property module publishes it. */
export function recordedRent(state: Readonly<GameState>, sq: number): number[] | null {
  const o = asObj(mod(state, "property")) ?? {};
  for (const k of ["rentHistory", "rentByQuarter", "rentCollected"]) {
    const t = asObj(o[k]);
    const v = t?.[String(sq)];
    if (Array.isArray(v) && v.every((x) => typeof x === "number")) return v as number[];
    if (typeof v === "number") return [v];
  }
  return null;
}

// ------------------------------------------------------------------ Banking (ratings, defaults)

function normRating(v: unknown): Rating | null {
  if (typeof v !== "string") return null;
  const s = v.toUpperCase();
  return (RATINGS as readonly string[]).includes(s) ? (s as Rating) : null;
}

export function ratingOf(state: Readonly<GameState>, entity: EntityId): Rating {
  const o = asObj(mod(state, "banking")) ?? {};
  for (const k of ["ratings", "rating", "credit", "creditRatings"]) {
    const t = asObj(o[k]);
    if (!t) continue;
    const r = normRating(t[entity]) ?? normRating(asObj(t[entity])?.rating) ?? normRating(asObj(t[entity])?.grade);
    if (r) return r;
  }
  const seat = state.seats.find((s) => s.id === entity);
  if (seat) return seat.background === "oldMoney" ? "AA" : "BBB";
  return entity === "EXCHEQUER" ? "AAA" : "A"; // listed companies start investment grade
}

/** True if the banking module records a default for the entity within the last `quarters` quarters. */
export function recentDefault(state: Readonly<GameState>, entity: EntityId, quarters: number): boolean {
  const o = asObj(mod(state, "banking")) ?? {};
  const q = pickNumber(o, [`lastDefaultQuarter.${entity}`, `defaults.${entity}.lastQuarter`, `defaults.${entity}`]);
  if (q !== null && state.clock.quarter - q < quarters) return true;
  for (const p of Object.values(state.positions)) {
    if (p.debtor !== entity || p.status !== "defaulted") continue;
    const dq = num(p.terms.defaultedQuarter);
    if (dq !== null && state.clock.quarter - dq < quarters) return true;
  }
  return false;
}

// ------------------------------------------------------------------ Reputation / personality

export function reputationOf(state: Readonly<GameState>, seat: SeatId): number {
  for (const m of ["events", "politics", "contracts", "banking"]) {
    const v = pickNumber(mod(state, m), [`reputation.${seat}`, `seats.${seat}.reputation`, `rep.${seat}`]);
    if (v !== null) return v;
  }
  const s = state.seats.find((x) => x.id === seat);
  return s?.background === "harbourRat" ? 40 : 50;
}

export function personalityOf(state: Readonly<GameState>, seat: SeatId): string {
  const i = Number(seat.slice(1));
  return state.config.seats[i]?.personality ?? seat;
}

/** Public-works spending recorded in the quarter's ledger flows (any reason mentioning public works). */
export function publicWorksFlows(state: Readonly<GameState>): number {
  let s = 0;
  for (const [reason, c] of Object.entries(state.ledger.quarterFlows)) if (/public.?works/i.test(reason)) s += c;
  return s;
}

/** Whether the politics module has the Capital Gains Bill or a rate freeze; unused for now beyond reads. */
export function politicsFlag(state: Readonly<GameState>, key: string): boolean {
  const o = asObj(mod(state, "politics")) ?? {};
  return o[key] === true;
}

export { pickString };
