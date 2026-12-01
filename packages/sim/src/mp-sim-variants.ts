/**
 * Rule sets for the M1 multiplayer study (mp-sim-*). Sim-only: everything works through the
 * bundle-time patches (rescale → credit → paths → mp-sim) reading `globalThis.__LL`, the mutable
 * LISTED_COMPANIES table (restored by rescale's applyVariant before every game), the macro start
 * setters, and harness rules in mp-sim-game.ts (the Bell, Keys, the loan auction).
 */
import { LISTED_COMPANIES } from "@lien/engine";
import { peCyclical } from "../../engine/src/modules/bourse/company";
import { applyVariant, type Variant } from "./rescale-variants";

export interface SimVariant extends Variant {
  /** Copied into __LL by the paths-patched applyVariant. */
  dp?: Record<string, unknown>;
  /** Closing Bell at the end of Q12, or at the quarter-end when ⌈n/2⌉ seats are bankrupt. */
  bell?: boolean;
  /** M1 package: Keys of the City (instead of the Monopolist), the loan auction, AI stand-in hooks, the deleted mechanics vetoed. */
  m1?: boolean;
  /** Random opening phase (Recovery, Expansion, Boom, Contraction), announced. */
  randomStart?: boolean;
}

const C2 = { spreadMult: 2, mortgageSpreadBp: 500, bondWaterfall: true };
const EQ = { peFloorYield: 0.0625, peMaxYield: 1 / 7, cashInFair: true, halfSpread: 0, etaZero: true };
const M1_DP = {
  ...EQ,
  ...C2,
  printedCap: true,
  wardLevyBp: 2000,
  depthCents: 1_000_000,
  noCommission: true,
  aiOrderCapCents: 50_000,
  tenderOnMarket: true,
  tenderHook: true,
  hmRank: 2,
  smuggle: [50, 150],
  misses: 2,
  noPrint: true,
  chairCredit: true,
  councilMargin: 10,
  councilSeats: 6,
  infoParity: true,
  bellQ: 12,
  loanAuction: true,
};

const m1 = (id: string, text: string, coScale: number, dp: Record<string, unknown> = {}): SimVariant => ({
  id,
  text,
  coScale,
  shareMult: 0.2,
  rescale: true,
  bell: true,
  m1: true,
  randomStart: true,
  dp: { ...M1_DP, ...dp },
});

export const SIM_RULES: Record<string, SimVariant> = {
  V0: { id: "V0", text: "Today's rules, played out (Mayor + Monopolist on, last solvent seat wins)." },
  Cr: { id: "Cr", text: "The earlier combination: S2 companies ÷10 + S3 (rivals' equity cap 35%) + R1a rent ≤ 1× assessed + rescale, played out.", coScale: 0.1, equityCapBp: 3500, rentCapAssessed: 1, rescale: true },
  C0: { id: "C0", text: "Control: W15 companies (×0.07, 500 shares) + R1a + rescale + Closing Bell Q12 / half-table; Mayor and Monopolist as today.", coScale: 0.07, rentCapAssessed: 1, rescale: true, bell: true, dp: { bellQ: 12 } },
  M1: m1("M1", "M1: 100-share companies at 1.5 wards (×0.07, ƒ14–28), levy 20%, all 16 rules.", 0.07),
  "M1-A": m1("M1-A", "M1 with companies at 1.0 ward (×0.047, ƒ9.40–18.80).", 0.047),
  "M1-B": m1("M1-B", "M1 with companies at 2 wards (×0.10, ƒ20–40).", 0.1),
  "M1-C": m1("M1-C", "M1 with the ward levy at 10%.", 0.07, { wardLevyBp: 1000 }),
  // §7 fallback probes (land still too strong): a heavier levy, alone and with 1-ward companies.
  "M1-L30": m1("M1-L30", "M1 with the ward levy at 30% (§7 fallback step 1).", 0.07, { wardLevyBp: 3000 }),
  "M1-A30": m1("M1-A30", "M1-A (1.0 ward) with the ward levy at 30%.", 0.047, { wardLevyBp: 3000 }),
};

const START_PHASES = ["recovery", "expansion", "boom", "contraction"] as const;
const START_BASE: Record<string, number> = { recovery: 200, expansion: 400, boom: 500, contraction: 700 };
const CYCLICAL = new Set(["PTC", "FSI", "HSL", "MBP", "PGZ", "CHR"]);

type ParamsHook = { get(): Record<string, number>; set(o: Record<string, number>): void };

function hash(n: number): number {
  let x = (n ^ 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

/** The start phase a game opens in under `randomStart` (from the seed, so paired across variants). */
export function startPhaseOf(seed: number): string {
  return START_PHASES[hash(seed) % 4]!;
}

/** Set every global and table for `v` and this game's seed. Returns the start phase. */
export function applySim(v: SimVariant, seed: number): string {
  applyVariant(v);
  const g = globalThis as { __LL?: Record<string, unknown>; __LLparams?: ParamsHook; __LLmacroParams?: { set(p: string, b: number): void }; __LLmacroReset?: () => void };
  const ll = (g.__LL ??= {});
  if (v.m1) {
    ll.m1 = true;
    ll.reserveCents = Math.round(100000 * (v.coScale ?? 1));
    g.__LLparams?.set({ OPENING_BELL_CAP: 0 });
  }
  if (v.bell) ll.bell = true;
  const phase = v.randomStart ? startPhaseOf(seed) : "expansion";
  const base = START_BASE[phase]!;
  if (!g.__LLmacroParams || !g.__LLmacroReset) throw new Error("macro setters missing: run the mp-sim bundle");
  g.__LLmacroParams.set(phase, base);
  g.__LLmacroReset();
  if (v.randomStart && phase !== "expansion") {
    const k = peCyclical(base, phase as never) / peCyclical(400, "expansion" as never);
    for (const c of LISTED_COMPANIES) {
      if (!CYCLICAL.has(c.ticker)) continue;
      const w = c as { listingPrice: number };
      w.listingPrice = Math.max(1, Math.round(w.listingPrice * k));
    }
  }
  return phase;
}
