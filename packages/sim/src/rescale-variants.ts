/**
 * Economy-rescale variants (sim-only; reports/rescale-2026-11-30.md). Engine defaults are
 * untouched: the variants work through the bundle-time patches in rescale-patches.ts
 * (which read `globalThis.__LL`), in-place edits of two mutable tables (LISTED_COMPANIES,
 * DEV_LEVELS) that `applyVariant` restores before every game, the AI personality, and the
 * `rescale` endgame option of pressure.ts.
 *
 * Only meaningful inside the bundle built by rescale-build.ts (dist/rescale.mjs); under
 * vite-node the patches are absent and every variant except the ladder / equity cap /
 * rescale parts silently falls back to stock rules.
 */
import { DEV_LEVELS, LISTED_COMPANIES, MODULES, createEngine, type Engine } from "@lien/engine";
import { RIVALS, type Personality, type RivalId } from "../../ai/src/index";
import { pressureEngine } from "./pressure";

export interface Variant {
  id: string;
  text: string;
  /** S1: shares per company × m, listing prices ÷ m, per-share constants × m. */
  shareMult?: number;
  /** S2: company P&L, starting cash, reserves, dividend buffer and listing prices × s; the opening bell × s. */
  coScale?: number;
  /** S3: every rival's equity cap (bp of net worth) is at most this. */
  equityCapBp?: number;
  /** R1: street rent per landing ≤ k × the lot's assessed value. */
  rentCapAssessed?: number;
  /** R2: cycle × LVI × policy × crime × rent control × blight/gentrified clamped to [lo, hi]. */
  mktClamp?: [number, number];
  /** R3: development ladder rent multipliers (L0..L4). */
  ladder?: [number, number, number, number, number];
  /** I1: stipend = ƒ(stipendPer8) × seats / 8 (stock 300). */
  stipendPer8?: number;
  /** Rounds per quarter and stipend follow the solvent seats (pressure.ts `rescale`). */
  rescale?: boolean;
}

const v = (id: string, text: string, o: Omit<Variant, "id" | "text"> = {}): Variant => ({ id, text, ...o });

export const VARIANTS: Variant[] = [
  v("V0", "Baseline (stock rules)."),
  v("S1", "10-for-1 split: 5,000 shares a company at a tenth of the price; per-share constants ×10 (IPO size, poison pill, insider threshold, Docket lots, AI order cap); fundamentals, ƒ amounts and the ƒ500 opening bell unchanged.", { shareMult: 10 }),
  v("S2", "Town-sized companies: company P&L (H, F, k, linked revenue), starting cash, reserve and dividend buffer ÷10; 500 shares, so listing prices and market caps are a tenth; opening bell ƒ50 a seat.", { coScale: 0.1 }),
  v("S3", "AI equity cap: every rival keeps stocks ≤ 35% of net worth (Corran 80% → 35%, Marchetti 50% → 35%; the others are already lower).", { equityCapBp: 3500 }),
  v("R1a", "Street rent per landing capped at 1× the lot's assessed value.", { rentCapAssessed: 1 }),
  v("R1b", "Street rent per landing capped at 1.5× assessed value.", { rentCapAssessed: 1.5 }),
  v("R1c", "Street rent per landing capped at 2× assessed value.", { rentCapAssessed: 2 }),
  v("R2", "Market multipliers (cycle × LVI × policy × crime × rent control × blight/gentrified) clamped to [0.6, 1.5].", { mktClamp: [0.6, 1.5] }),
  v("R3a", "Flatter ladder 1/5/14/30/45.", { ladder: [1, 5, 14, 30, 45] }),
  v("R3b", "Flatter ladder 1/4/10/20/30.", { ladder: [1, 4, 10, 20, 30] }),
  v("I1", "Stipend ƒ400 × seats / 8 (ƒ200 at 4 seats).", { stipendPer8: 400 }),
];

/** Combinations are added after the single-lever pass (rescale-cli.ts --combos). */
export function combo(id: string, parts: string[], extra: Partial<Variant> = {}): Variant {
  const ps = parts.map((p) => {
    const x = VARIANTS.find((y) => y.id === p);
    if (!x) throw new Error(`unknown variant ${p}`);
    return x;
  });
  const merged: Variant = { id, text: `${parts.join(" + ")}${extra.rescale ? " + rescale" : ""}` };
  for (const p of ps) Object.assign(merged, { ...p, id, text: merged.text });
  return { ...merged, ...extra, id, text: merged.text };
}

export const RESCALE: Partial<Variant> = { rescale: true };

const baseCompanies = LISTED_COMPANIES.map((c) => ({ shares: c.shares, listingPrice: c.listingPrice }));
const baseLadder = DEV_LEVELS.map((d) => d.rentMult);
let baseParams: Record<string, number> | null = null;

type ParamsHook = { get(): Record<string, number>; set(o: Record<string, number>): void };
const paramsHook = (): ParamsHook | null => ((globalThis as { __LLparams?: ParamsHook }).__LLparams ?? null);

/** True when running inside the patched bundle. */
export function patched(): boolean {
  return paramsHook() !== null;
}

/** Set the globals and tables for `x` (restoring the stock values first). */
export function applyVariant(x: Variant): void {
  const m = x.shareMult ?? 1;
  const s = x.coScale ?? 1;
  (globalThis as { __LL?: unknown }).__LL = {
    ...(x.shareMult ? { shareMult: m } : {}),
    ...(x.coScale ? { coScale: s } : {}),
    ...(x.rentCapAssessed ? { rentCapAssessed: x.rentCapAssessed } : {}),
    ...(x.mktClamp ? { mktClamp: x.mktClamp } : {}),
    ...(x.stipendPer8 ? { stipendPer8: x.stipendPer8 } : {}),
  };
  LISTED_COMPANIES.forEach((c, i) => {
    const b = baseCompanies[i]!;
    const w = c as { shares: number; listingPrice: number };
    w.shares = b.shares * m;
    w.listingPrice = Math.round((b.listingPrice * s) / m);
  });
  DEV_LEVELS.forEach((d, i) => ((d as { rentMult: number }).rentMult = x.ladder ? x.ladder[i]! : baseLadder[i]!));
  const h = paramsHook();
  if (h) {
    baseParams ??= h.get();
    const b = baseParams;
    h.set({
      MIN_FAIR_CENTS: Math.max(1, Math.round((b.MIN_FAIR_CENTS! * s) / m)),
      DIVIDEND_CASH_BUFFER: Math.round(b.DIVIDEND_CASH_BUFFER! * s),
      COMPANY_STARTING_CASH: Math.round(b.COMPANY_STARTING_CASH! * s),
      COMPANY_RESERVE: Math.round(b.COMPANY_RESERVE! * s),
      OPENING_BELL_CAP: Math.round(b.OPENING_BELL_CAP! * s),
      IPO_SHARES: b.IPO_SHARES! * m,
      POISON_PILL_SHARES: b.POISON_PILL_SHARES! * m,
      INSIDER_QTY: b.INSIDER_QTY! * m,
    });
  }
}

const stock = createEngine(MODULES);
export function engineFor(x: Variant): Engine {
  return x.rescale ? pressureEngine("rescale") : stock;
}

/** A rival's personality under `x` (S3 lowers the equity cap). */
export function rivalPersonality(id: RivalId, x: Variant): Personality {
  const p = RIVALS[id];
  if (x.equityCapBp === undefined) return p;
  return { ...p, equityCapBp: Math.min(p.equityCapBp, x.equityCapBp) };
}
