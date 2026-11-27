/**
 * Deep clone, canonical serialisation and state hashing for plain-JSON state.
 */
import { hashString } from "../math/rng";

/** Deep clone of plain JSON data (objects, arrays, primitives). Key order is preserved. */
export function deepClone<T>(v: T): T {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) {
    const out = new Array(v.length);
    for (let i = 0; i < v.length; i++) out[i] = deepClone(v[i]);
    return out as T;
  }
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v as object)) {
    const x = (v as Record<string, unknown>)[k];
    if (x !== undefined) out[k] = deepClone(x);
  }
  return out as T;
}

/** JSON with object keys sorted, so equal states serialise identically. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== "object") {
    if (typeof v === "number" && !Number.isFinite(v)) throw new Error(`non-finite number in state: ${v}`);
    return JSON.stringify(v) ?? "null";
  }
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(v as object)
    .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
}

/** Short deterministic fingerprint of a state (for replay checks and desync detection). */
export function stateHash(state: unknown): string {
  const s = canonicalJson(state);
  // Two independent FNV-1a passes for 64 bits of fingerprint.
  const a = hashString(s);
  const b = hashString(`${s.length}:${s}`);
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}
