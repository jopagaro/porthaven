/**
 * Read-only bridges to other modules' state. Politics never writes another module's
 * state; these readers look for the published fields and fall back to the game-start
 * defaults when a module does not (yet) expose them, so politics works with any mix of
 * real modules and test doubles.
 */
import type { WardId } from "../../core/board";
import type { GameState } from "../../core/types";

type Loose = Record<string, unknown>;

function obj(v: unknown): Loose | null {
  return v && typeof v === "object" ? (v as Loose) : null;
}

/** Exchequer base rate, bp p.a. (macro.baseBp); 400 (Expansion start) if unavailable. */
export function readBaseRateBp(state: Readonly<GameState>): number {
  const m = obj(state.modules.macro);
  const b = m?.["baseBp"];
  return typeof b === "number" && Number.isFinite(b) ? b : 400;
}

/** Macro phase (hidden; engine use only); "expansion" if unavailable. */
export function readPhase(state: Readonly<GameState>): string {
  const m = obj(state.modules.macro);
  const p = m?.["phase"];
  return typeof p === "string" ? p : "expansion";
}

/**
 * The credit-spread multiplier of the phase in force, millis (macro.creditSpreadMultMilli): PUBLIC, as
 * every quoted yield and the corporate bond yield index carry it. null if the macro state does not publish it.
 */
export function readSpreadMultMilli(state: Readonly<GameState>): number | null {
  const v = obj(state.modules.macro)?.["creditSpreadMultMilli"];
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

function pickWard(container: unknown, ward: WardId): unknown {
  if (Array.isArray(container)) {
    if (container.length === 8) return container[ward - 1];
    if (container.length >= 9) return container[ward];
    return undefined;
  }
  const o = obj(container);
  if (!o) return undefined;
  return o[String(ward)] ?? o[`w${ward}`];
}

function asLviMillis(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return v > 20 ? Math.round(v) : Math.round(v * 1000);
  const o = obj(v);
  if (!o) return null;
  for (const k of ["lviMillis", "lvi", "LVI"]) {
    const r = asLviMillis(o[k]);
    if (r !== null) return r;
  }
  return null;
}

/** Ward LVI in millis (1000 = 1.00), from property state; 1000 if unavailable. */
export function readLviMillis(state: Readonly<GameState>, ward: WardId): number {
  const p = obj(state.modules.property);
  if (!p) return 1000;
  for (const k of ["lviMillis", "lvi", "LVI", "wards"]) {
    const r = asLviMillis(pickWard(p[k], ward));
    if (r !== null) return r;
  }
  return 1000;
}

/** Is the ward Blighted? property state if published, else LVI < 0.70. */
export function readBlighted(state: Readonly<GameState>, ward: WardId): boolean {
  const p = obj(state.modules.property);
  const w = obj(pickWard(p?.["wards"], ward));
  if (w && typeof w["blighted"] === "boolean") return w["blighted"] as boolean;
  const b = pickWard(p?.["blighted"], ward);
  if (typeof b === "boolean") return b;
  return readLviMillis(state, ward) < 700;
}
