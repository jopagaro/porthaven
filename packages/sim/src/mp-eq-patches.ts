/**
 * Sim-only source patches for the equities audit (mp-eq-*). Same mechanism as
 * rescale-patches.ts (whose patches are applied too, so S2 "town-sized companies" can be
 * combined): bundled engine copies read a per-game variant from `globalThis.__EQ`.
 * With `__EQ` unset every patched line behaves exactly as the original.
 */
import { readFileSync } from "node:fs";

const EQ = "((globalThis as any).__EQ ?? {})";

interface Patch {
  file: string;
  find: string;
  replace: string;
}

export const EQ_PATCHES: Patch[] = [
  // Default payout ratio for listed companies.
  {
    file: "engine/src/modules/bourse/corporate.ts",
    find: "    payoutBp: DEFAULT_PAYOUT_BP,",
    replace: `    payoutBp: (${EQ}.payoutBp ?? DEFAULT_PAYOUT_BP),`,
  },
  // P/E bounds for cyclical companies: floor yield (max P/E) and cap yield (min P/E).
  {
    file: "engine/src/modules/bourse/company.ts",
    find: "  return 1 / Math.max(PE_FLOOR_YIELD, baseBp / 10000 + p.erpBp / 10000 - growthOf(phase));",
    replace: `  { const __e = ${EQ}; const __b = __e.peTargetRate ? p.targetBp : baseBp; return 1 / Math.min(__e.peMaxYield ?? Infinity, Math.max(__e.peFloorYield ?? PE_FLOOR_YIELD, __b / 10000 + p.erpBp / 10000 - growthOf(phase))); }`,
  },
  // Fair value counts the company's net cash (cash above the reserve, less company loans) per share.
  {
    file: "engine/src/modules/bourse/company.ts",
    find: "  return Math.max(MIN_FAIR_CENTS, 4 * eps * peOf(state, c));",
    replace: [
      `  { const __e = ${EQ}; let __nc = 0;`,
      "    if (__e.cashInFair && c.model !== \"ipo\") {",
      "      let __loan = 0; for (const __p of positionsOf(state as GameState, ticker, \"debtor\", { module: \"bourse\", kind: \"companyLoan\" })) __loan += __p.principal;",
      "      __nc = Math.max(0, (state.ledger.cash[ticker] ?? 0) - (__e.reserveCents ?? 100000) - __loan) / Math.max(1, outstanding(state, ticker)); }",
      "    return Math.max(MIN_FAIR_CENTS, 4 * eps * peOf(state, c) + __nc); }",
    ].join("\n"),
  },
  // Trend growth of a founding company's operations: revenue, costs and EBT × (1+g)^(quarter−1).
  {
    file: "engine/src/modules/bourse/company.ts",
    find: "  return prm.model === \"utility\" ? utilityPnl(state, c, prm, x) : cyclicalPnl(state, c, prm, x);",
    replace: [
      "  const __r = prm.model === \"utility\" ? utilityPnl(state, c, prm, x) : cyclicalPnl(state, c, prm, x);",
      `  const __g = ${EQ}.growthQ ?? 0;`,
      "  if (!__g) return __r;",
      "  const __m = Math.pow(1 + __g, Math.max(0, state.clock.quarter - 1));",
      "  return { revenueCash: __r.revenueCash * __m, revenueNoncash: __r.revenueNoncash * __m, costs: __r.costs * __m, interest: __r.interest, ebt: (__r.ebt + __r.interest) * __m - __r.interest };",
    ].join("\n"),
  },
  // Common market factor in the per-roll noise: x = σ(√(1−ρ²)·ε_i + ρ·m) for non-utility companies.
  {
    file: "engine/src/modules/bourse/quarter.ts",
    find: "  const rng = ctx.rng(\"market\");\n  for (const t of b.order) {",
    replace: [
      "  const rng = ctx.rng(\"market\");",
      `  if (${EQ}.mktRho) { const __u1 = Math.max(1e-12, nextFloat(rng)); const __u2 = nextFloat(rng); (globalThis as any).__EQmkt = Math.sqrt(-2 * Math.log(__u1)) * Math.cos(2 * Math.PI * __u2); }`,
      "  for (const t of b.order) {",
    ].join("\n"),
  },
  {
    file: "engine/src/modules/bourse/market.ts",
    find: "  let x = sd * eps - (sd * sd) / 2;",
    replace: `  const __rho = c.model === "utility" ? 0 : (${EQ}.mktRho ?? 0); let x = sd * (Math.sqrt(1 - __rho * __rho) * eps + __rho * ((globalThis as any).__EQmkt ?? 0)) - (sd * sd) / 2;`,
  },
  // Speed of the quarter-end pull toward fair value.
  {
    file: "engine/src/modules/bourse/market.ts",
    find: "  const pull = KAPPA * detLn(Math.max(1, fairCents) / before);",
    replace: `  const pull = (${EQ}.kappa ?? KAPPA) * detLn(Math.max(1, fairCents) / before);`,
  },
];

function countOf(src: string, find: string): number {
  return src.split(find).length - 1;
}

type PatchFn = (path: string, src: string) => string | null;
let rescalePatch: PatchFn = () => null;
/** The build passes rescale-patches.ts's patchSource in (loaded by path, like rescale-build.ts). */
export function setRescalePatch(f: PatchFn): void {
  rescalePatch = f;
}

export function eqPatchSource(path: string, src: string): string | null {
  const p = path.replace(/\\/g, "/");
  let out = rescalePatch(path, src);
  const mine = EQ_PATCHES.filter((x) => p.endsWith(x.file));
  if (!mine.length) return out;
  out ??= src;
  for (const x of mine) {
    const n = countOf(out, x.find);
    if (n !== 1) throw new Error(`mp-eq patch: expected 1 match in ${x.file}, found ${n}: ${x.find.slice(0, 80)}`);
    out = out.split(x.find).join(x.replace);
  }
  return out;
}

export const eqPlugin = {
  name: "lien-mp-eq-patches",
  setup(build: { onLoad(opts: { filter: RegExp }, cb: (args: { path: string }) => { contents: string; loader: "ts" } | undefined): void }) {
    build.onLoad({ filter: /packages[\\/](engine|ai)[\\/]src[\\/].*\.ts$/ }, (args) => {
      const src = readFileSync(args.path, "utf8");
      const out = eqPatchSource(args.path, src);
      return out === null ? undefined : { contents: out, loader: "ts" };
    });
  },
};
