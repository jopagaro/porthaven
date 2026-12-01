/**
 * Sim-only source patches for the economy-rescale study (reports/rescale-2026-11-30.md).
 *
 * The engine and @lien/ai sources are NOT edited. The rescale CLI is bundled with
 * esbuild, and this plugin rewrites a few lines of the bundled copy so that they read
 * a per-game variant from `globalThis.__LL` (set by rescale-variants.ts before each
 * game). With `globalThis.__LL` unset every patched line behaves exactly as the
 * original, so the V0 baseline in the same bundle is the stock rules.
 *
 * Each patch must match exactly once, or the build fails (so a refactor upstream
 * cannot silently turn a variant into the baseline).
 */
import { readFileSync } from "node:fs";

interface Patch {
  /** Path suffix of the source file (posix separators). */
  file: string;
  find: string | RegExp;
  replace: string;
  /** Expected number of matches (default 1). */
  count?: number;
}

const LL = "((globalThis as any).__LL ?? {})";

export const PATCHES: Patch[] = [
  // I1: stipend per 8 seats (ƒ300 stock).
  {
    file: "engine/src/core/config.ts",
    find: "const tens = Math.floor((300 * seats + 40) / 80);",
    replace: `const tens = Math.floor(((${LL}.stipendPer8 ?? 300) * seats + 40) / 80);`,
  },
  // S1 / S2: per-share and company-scale constants become settable (see __LLparams below).
  ...["MIN_FAIR_CENTS: Cents", "DIVIDEND_CASH_BUFFER: Cents", "COMPANY_STARTING_CASH: Cents", "COMPANY_RESERVE: Cents", "OPENING_BELL_CAP: Cents", "IPO_SHARES", "POISON_PILL_SHARES", "INSIDER_QTY"].map(
    (decl): Patch => ({ file: "engine/src/modules/bourse/params.ts", find: `export const ${decl} =`, replace: `export let ${decl} =` }),
  ),
  // S2: company P&L at a tenth of the scale (H, F, k, v·revenue and every linked revenue term).
  // Interest on company loans is not scaled: those loans arise from the (scaled) company's own shortfalls.
  {
    file: "engine/src/modules/bourse/company.ts",
    find: "return { revenueCash, revenueNoncash, costs, interest, ebt: revenue - costs - interest };",
    replace: `{ const __s = ${LL}.coScale ?? 1; return { revenueCash: revenueCash * __s, revenueNoncash: revenueNoncash * __s, costs: costs * __s, interest, ebt: (revenue - costs) * __s - interest }; }`,
  },
  {
    file: "engine/src/modules/bourse/company.ts",
    find: "  return { revenue, costs };",
    replace: `  { const __s = ${LL}.coScale ?? 1; return { revenue: revenue * __s, costs: costs * __s }; }`,
  },
  // S1: the Docket's standard buy lots follow the split (5 and 25 shares → 50 and 250).
  {
    file: "engine/src/modules/bourse/docket.ts",
    find: "for (const n of [5, 25]) {",
    replace: `for (const n of [5, 25].map((x) => x * (${LL}.shareMult ?? 1))) {`,
  },
  // S1: the AI's per-order share cap (60) and its per-share impact penalty follow the split.
  {
    file: "ai/src/planner.ts",
    find: "const qty = Math.max(1, Math.min(60, Math.floor(budget / (unit * 1.05))));",
    replace: `const qty = Math.max(1, Math.min(60 * (${LL}.shareMult ?? 1), Math.floor(budget / (unit * 1.05))));`,
  },
  {
    file: "ai/src/planner.ts",
    find: "(r - roundTrip - 0.0004 * qty)",
    replace: `(r - roundTrip - (0.0004 * qty) / (${LL}.shareMult ?? 1))`,
  },
  // R1 / R2: street rent. R2 replaces the six market multipliers by their product clamped to
  // [lo, hi]; R1 caps the result at k × the lot's assessed value (whole florins, min ƒ1).
  {
    file: "engine/src/modules/property/calc.ts",
    find: "  const millis = [cycle, lvi, policy, crime, rentControl, flag, mortgage, ...effects];\n  const cents = toFlorins([s.baseRent, devMult, ...millis], millisDen(millis.length));",
    replace: [
      `  const __ll = ${LL};`,
      "  let millis = [cycle, lvi, policy, crime, rentControl, flag, mortgage, ...effects];",
      "  if (__ll.mktClamp) {",
      "    const mk = [cycle, lvi, policy, crime, rentControl, flag];",
      "    if (!mk.some((x) => x === 0)) {",
      "      const prod = mk.reduce((a, x) => a * (x / 1000), 1);",
      "      millis = [Math.round(Math.min(__ll.mktClamp[1], Math.max(__ll.mktClamp[0], prod)) * 1000), mortgage, ...effects];",
      "    }",
      "  }",
      "  let cents = toFlorins([s.baseRent, devMult, ...millis], millisDen(millis.length));",
      "  if (__ll.rentCapAssessed && cents > 0) cents = Math.min(cents, Math.max(100, Math.floor((assessedValue(state, sq) * __ll.rentCapAssessed) / 100) * 100));",
    ].join("\n"),
  },
  // The AI's rent estimate applies the same clamp / cap, so it does not value Towers at uncapped rents.
  {
    file: "ai/src/view.ts",
    find: "    let r = printedRent(sq, level, chartered) * lviOf(state, sq) * rentMult;",
    replace: [
      "    let r = printedRent(sq, level, chartered) * lviOf(state, sq) * rentMult;",
      `    { const __ll = ${LL};`,
      "      if (__ll.mktClamp) r = printedRent(sq, level, chartered) * Math.min(__ll.mktClamp[1], Math.max(__ll.mktClamp[0], lviOf(state, sq) * rentMult));",
      "      if (__ll.rentCapAssessed) { const st = s as { price: number; buildCost: number }; r = Math.min(r, (st.price + level * st.buildCost) * lviOf(state, sq) * __ll.rentCapAssessed); } }",
    ].join("\n"),
  },
];

/** Appended to params.ts: a setter for the constants made `let` above. */
const PARAMS_TAIL = `
;(globalThis as any).__LLparams = {
  get: () => ({ MIN_FAIR_CENTS, DIVIDEND_CASH_BUFFER, COMPANY_STARTING_CASH, COMPANY_RESERVE, OPENING_BELL_CAP, IPO_SHARES, POISON_PILL_SHARES, INSIDER_QTY }),
  set: (o: Record<string, number>) => {
    if (o.MIN_FAIR_CENTS !== undefined) MIN_FAIR_CENTS = o.MIN_FAIR_CENTS;
    if (o.DIVIDEND_CASH_BUFFER !== undefined) DIVIDEND_CASH_BUFFER = o.DIVIDEND_CASH_BUFFER;
    if (o.COMPANY_STARTING_CASH !== undefined) COMPANY_STARTING_CASH = o.COMPANY_STARTING_CASH;
    if (o.COMPANY_RESERVE !== undefined) COMPANY_RESERVE = o.COMPANY_RESERVE;
    if (o.OPENING_BELL_CAP !== undefined) OPENING_BELL_CAP = o.OPENING_BELL_CAP;
    if (o.IPO_SHARES !== undefined) IPO_SHARES = o.IPO_SHARES;
    if (o.POISON_PILL_SHARES !== undefined) POISON_PILL_SHARES = o.POISON_PILL_SHARES;
    if (o.INSIDER_QTY !== undefined) INSIDER_QTY = o.INSIDER_QTY;
  },
};
`;

function countOf(src: string, find: string | RegExp): number {
  if (typeof find === "string") return src.split(find).length - 1;
  return (src.match(new RegExp(find.source, find.flags.includes("g") ? find.flags : find.flags + "g")) ?? []).length;
}

/** Apply every patch for `path`; throws when a patch does not match the expected number of times. */
export function patchSource(path: string, src: string): string | null {
  const p = path.replace(/\\/g, "/");
  const mine = PATCHES.filter((x) => p.endsWith(x.file));
  const isParams = p.endsWith("engine/src/modules/bourse/params.ts");
  if (!mine.length && !isParams) return null;
  let out = src;
  for (const x of mine) {
    const n = countOf(out, x.find);
    if (n !== (x.count ?? 1)) throw new Error(`rescale patch: expected ${x.count ?? 1} match(es) in ${x.file}, found ${n}: ${String(x.find).slice(0, 80)}`);
    out = typeof x.find === "string" ? out.split(x.find).join(x.replace) : out.replace(x.find, x.replace);
  }
  if (isParams) out += PARAMS_TAIL;
  return out;
}

/** The esbuild plugin (typed loosely so this file does not need esbuild's types at typecheck time). */
export const rescalePlugin = {
  name: "lien-rescale-patches",
  setup(build: { onLoad(opts: { filter: RegExp }, cb: (args: { path: string }) => { contents: string; loader: "ts" } | undefined): void }) {
    build.onLoad({ filter: /packages[\\/](engine|ai)[\\/]src[\\/].*\.ts$/ }, (args) => {
      const src = readFileSync(args.path, "utf8");
      const out = patchSource(args.path, src);
      return out === null ? undefined : { contents: out, loader: "ts" };
    });
  },
};

/** Files every patch targets (the build checks each was loaded). */
export const PATCHED_FILES = [...new Set([...PATCHES.map((p) => p.file), "engine/src/modules/bourse/params.ts"])];
