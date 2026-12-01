/**
 * Extra sim-only source patches for the multiplayer credit audit (AUDIT 2), applied on top
 * of rescale-patches.ts in the mp-credit bundle. Engine and AI sources are NOT edited: the
 * bundled copy reads `globalThis.__LL` and behaves exactly as stock when the keys are unset.
 *
 *   __LL.spreadMult        rating spreads × k (MBP term loans and every bond issuer's yield)
 *   __LL.mortgageSpreadBp  mortgage margin over base (stock 200)
 *   __LL.marginSpreadBp    margin-loan margin over base, both margin desks (stock 300)
 *   __LL.bondWaterfall     defaulted bonds still rank as unsecured claims in the receiver's waterfall
 */
import { readFileSync } from "node:fs";

// Loaded by URL: node strips types from .ts files but needs the extension, which tsc rejects in a static import.
const { PATCHED_FILES: RESCALE_FILES, patchSource: rescalePatch } = (await import(new URL("./rescale-patches.ts", import.meta.url).href)) as typeof import("./rescale-patches");

const LL = "((globalThis as any).__LL ?? {})";

interface Patch {
  file: string;
  find: string;
  replace: string;
}

export const CREDIT_PATCHES: Patch[] = [
  {
    file: "engine/src/modules/banking/credit.ts",
    find: "roundHalfEven((base * creditSpreadMultMilli(state)) / 1000) + adjustmentsBp(state, entity)",
    replace: `roundHalfEven((base * (${LL}.spreadMult ?? 1) * creditSpreadMultMilli(state)) / 1000) + adjustmentsBp(state, entity)`,
  },
  {
    file: "engine/src/modules/banking/credit.ts",
    find: "return MARGIN_SPREAD_BP + adjustmentsBp(state, entity);",
    replace: `return (${LL}.marginSpreadBp ?? MARGIN_SPREAD_BP) + adjustmentsBp(state, entity);`,
  },
  {
    file: "engine/src/modules/banking/credit.ts",
    find: "return MORTGAGE_SPREAD_BP + (rating === \"CCC\" ? CCC_MORTGAGE_EXTRA_BP : 0) + adjustmentsBp(state, entity);",
    replace: `return (${LL}.mortgageSpreadBp ?? MORTGAGE_SPREAD_BP) + (rating === "CCC" ? CCC_MORTGAGE_EXTRA_BP : 0) + adjustmentsBp(state, entity);`,
  },
  {
    file: "engine/src/modules/property/calc.ts",
    find: "return baseRateBp(state) + MORTGAGE_SPREAD_BP + ccc;",
    replace: `return baseRateBp(state) + (${LL}.mortgageSpreadBp ?? MORTGAGE_SPREAD_BP) + ccc;`,
  },
  {
    file: "engine/src/modules/bourse/rates.ts",
    find: "return yrf + RATING_SPREAD_BP[r] * m.spreadMult + LIQUIDITY_PREMIUM_BP[kind];",
    replace: `return yrf + RATING_SPREAD_BP[r] * (${LL}.spreadMult ?? 1) * m.spreadMult + LIQUIDITY_PREMIUM_BP[kind];`,
  },
  {
    file: "engine/src/modules/bourse/trading.ts",
    find: "terms: { ticker, spreadBp: MARGIN_SPREAD_BP, accrualPpm: tauPpm(state) },",
    replace: `terms: { ticker, spreadBp: (${LL}.marginSpreadBp ?? MARGIN_SPREAD_BP), accrualPpm: tauPpm(state) },`,
  },
  {
    file: "engine/src/modules/banking/insolvency.ts",
    find: 'if (issue.issuer !== seat || issue.unitsOutstanding <= 0 || issue.status !== "active") continue;',
    replace: `if (issue.issuer !== seat || issue.unitsOutstanding <= 0 || (issue.status !== "active" && !(${LL}.bondWaterfall && issue.status === "defaulted"))) continue;`,
  },
  // The AI's own estimate of a mortgage's cost follows the variant.
  {
    file: "ai/src/view.ts",
    find: 'if (p.module === "property" && p.kind === "mortgage") return baseBp + 200;',
    replace: `if (p.module === "property" && p.kind === "mortgage") return baseBp + (${LL}.mortgageSpreadBp ?? 200);`,
  },
];

function count(src: string, s: string): number {
  return src.split(s).length - 1;
}

export function creditPatchSource(path: string, src: string): string | null {
  const p = path.replace(/\\/g, "/");
  let out = rescalePatch(path, src);
  const mine = CREDIT_PATCHES.filter((x) => p.endsWith(x.file));
  if (!mine.length) return out;
  let s = out ?? src;
  for (const x of mine) {
    const n = count(s, x.find);
    if (n !== 1) throw new Error(`mp-credit patch: expected 1 match in ${x.file}, found ${n}: ${x.find.slice(0, 80)}`);
    s = s.split(x.find).join(x.replace);
  }
  out = s;
  return out;
}

export const creditPlugin = {
  name: "lien-mp-credit-patches",
  setup(build: { onLoad(opts: { filter: RegExp }, cb: (args: { path: string }) => { contents: string; loader: "ts" } | undefined): void }) {
    build.onLoad({ filter: /packages[\\/](engine|ai)[\\/]src[\\/].*\.ts$/ }, (args) => {
      const src = readFileSync(args.path, "utf8");
      const out = creditPatchSource(args.path, src);
      return out === null ? undefined : { contents: out, loader: "ts" };
    });
  },
};

export const PATCHED_FILES = [...new Set([...RESCALE_FILES, ...CREDIT_PATCHES.map((p) => p.file)])];
