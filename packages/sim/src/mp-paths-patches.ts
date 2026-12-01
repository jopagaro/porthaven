/**
 * Sim-only source patches for the "five ways to win" design study (mp-paths-*).
 *
 * Same mechanism as rescale-patches.ts, whose patches are applied first: the bundled copies
 * of the engine, the AI and rescale-variants.ts are rewritten at bundle time so that they read
 * extra per-game fields from `globalThis.__LL` (set by applyVariant). With a field unset every
 * patched line behaves exactly as the original. No source file on disk is edited.
 *
 * Fields (all optional):
 *   peMult        multiplies every P/E (cyclical and utility); 0.25 = "a quarter is a year on the Exchange"
 *   peFloorYield  cyclical earnings-yield floor (max P/E = 1/floor); stock 0.03
 *   peMaxYield    cyclical earnings-yield cap (min P/E = 1/cap); stock none
 *   pnlMult       multiplies the company P&L on top of coScale (listing prices follow coScale only)
 *   payoutBp      default payout ratio of every listed company; stock 4000
 *   halfSpread    the jobber's half-spread; stock 0.01
 *   etaZero       no crowd from trades (η = 0); rumours and news keep theirs
 *   wardLevyBp    the ward levy: this share of every street rent goes to the company that serves the
 *                 ward (Docks HSL, Tannery Hill GLC, Old Market PGZ, Foundry Quarter FSI, Canal District
 *                 PWW, University Heights PTC, Embassy Row MBP, Crown Heights CHR) and is added to that
 *                 company's quarterly revenue; the AI's rent estimate is cut by the same share
 *   bookPerSeat   the Bank's book: MBP term loans to all seats together ≤ bookPerSeat × solvent seats
 *                 × the phase factor (recovery 0.8, expansion 1, boom 1.25, overheating 1,
 *                 contraction 0.6, bust 0.4), in cents
 */
import { readFileSync } from "node:fs";

const LL = "((globalThis as any).__LL ?? {})";

interface Patch {
  file: string;
  find: string;
  replace: string;
  count?: number;
}

export const PATHS_PATCHES: Patch[] = [
  // applyVariant copies a variant's `dp` object into __LL.
  {
    file: "sim/src/rescale-variants.ts",
    find: "    ...(x.stipendPer8 ? { stipendPer8: x.stipendPer8 } : {}),",
    replace: "    ...(x.stipendPer8 ? { stipendPer8: x.stipendPer8 } : {}),\n    ...(((x as any).dp ?? {}) as Record<string, unknown>),",
  },
  // P/E: cyclical band and multiplier.
  {
    file: "engine/src/modules/bourse/company.ts",
    find: "  return 1 / Math.max(PE_FLOOR_YIELD, baseBp / 10000 + p.erpBp / 10000 - growthOf(phase));",
    replace: `  { const __l = ${LL}; return (__l.peMult ?? 1) / Math.min(__l.peMaxYield ?? Infinity, Math.max(__l.peFloorYield ?? PE_FLOOR_YIELD, baseBp / 10000 + p.erpBp / 10000 - growthOf(phase))); }`,
  },
  {
    file: "engine/src/modules/bourse/company.ts",
    find: "  return 1 / Math.max(PE_UTIL_FLOOR_YIELD, baseBp / 10000 + UTIL_ERP - UTIL_G);",
    replace: `  return (${LL}.peMult ?? 1) / Math.max(PE_UTIL_FLOOR_YIELD, baseBp / 10000 + UTIL_ERP - UTIL_G);`,
  },
  // P&L multiplier on top of the rescale coScale (both P&L return sites were rewritten by rescale-patches).
  {
    file: "engine/src/modules/bourse/company.ts",
    find: `const __s = ${LL}.coScale ?? 1;`,
    replace: `const __s = (${LL}.coScale ?? 1) * (${LL}.pnlMult ?? 1);`,
    count: 2,
  },
  // Default payout.
  {
    file: "engine/src/modules/bourse/corporate.ts",
    find: "    payoutBp: DEFAULT_PAYOUT_BP,",
    replace: `    payoutBp: (${LL}.payoutBp ?? DEFAULT_PAYOUT_BP),`,
  },
  // Jobber half-spread.
  {
    file: "engine/src/modules/bourse/market.ts",
    find: "    halfSpread: o.onFloor ? 0 : HALF_SPREAD,",
    replace: `    halfSpread: o.onFloor ? 0 : (${LL}.halfSpread ?? HALF_SPREAD),`,
  },
  // The Bank's book: a table-wide ceiling on MBP term lending to seats.
  {
    file: "engine/src/modules/banking/credit.ts",
    find: "  return { rating, factorPct, securedOnly, base, existing, capacity: Math.max(0, gross - existing) };",
    replace: [
      `  { const __l = ${LL}; let __cap = Math.max(0, gross - existing);`,
      "    if (__l.bookPerSeat) {",
      "      let __tot = 0; for (const __p of bankingPositions(state, { creditor: \"MBP\", loan: [\"termLoan\"] })) if (isSeat(__p.debtor)) __tot += __p.principal;",
      "      const __m = ((state as any).modules?.macro ?? {}) as any; const __ph = String(__m.phase ?? __m.cycle?.phase ?? \"expansion\").toLowerCase();",
      "      const __f = ({ recovery: 0.8, expansion: 1, boom: 1.25, overheating: 1, contraction: 0.6, bust: 0.4 } as Record<string, number>)[__ph] ?? 1;",
      "      const __n = state.seats.filter((x) => x.status === \"active\").length;",
      "      __cap = Math.min(__cap, Math.max(0, Math.round(__l.bookPerSeat * __n * __f) - __tot)); }",
      "    return { rating, factorPct, securedOnly, base, existing, capacity: __cap }; }",
    ].join("\n"),
  },
  // The ward levy: split the rent payment and count the levy for the ward's company.
  {
    file: "engine/src/modules/property/index.ts",
    find: "  ctx.transfer(seat, owner, quote.cents, reason, { allowNegative: true, ref: String(sq) });",
    replace: [
      `  { const __lv = ${LL}.wardLevyBp ?? 0; const __w = WARDS.find((x) => x.streets.includes(sq));`,
      "    const __levy = kind === \"rent\" && __lv > 0 && __w ? Math.floor((quote.cents * __lv) / 10000) : 0;",
      "    ctx.transfer(seat, owner, quote.cents - __levy, reason, { allowNegative: true, ref: String(sq) });",
      "    if (__levy > 0) {",
      "      ctx.transfer(seat, \"ECONOMY\", __levy, \"property:rent\", { allowNegative: true, ref: String(sq) });",
      "      const __t = [\"HSL\", \"GLC\", \"PGZ\", \"FSI\", \"PWW\", \"PTC\", \"MBP\", \"CHR\"][__w!.id - 1]!;",
      "      const __k = ((state.modules as any).bourse?.counters ?? null) as Record<string, number> | null;",
      "      if (__k) __k[\"levy_\" + __t] = (__k[\"levy_\" + __t] ?? 0) + __levy; } }",
    ].join("\n"),
  },
  {
    file: "engine/src/modules/bourse/company.ts",
    find: "  return prm.model === \"utility\" ? utilityPnl(state, c, prm, x) : cyclicalPnl(state, c, prm, x);",
    replace: [
      "  const __r = prm.model === \"utility\" ? utilityPnl(state, c, prm, x) : cyclicalPnl(state, c, prm, x);",
      "  const __lv = ((bourseOf(state).counters as any)[\"levy_\" + ticker] ?? 0) as number;",
      "  return __lv > 0 ? { ...__r, revenueCash: __r.revenueCash + __lv, ebt: __r.ebt + __lv } : __r;",
    ].join("\n"),
  },
  {
    file: "engine/src/modules/bourse/quarter.ts",
    find: "  b.counters.tramLandings = 0;",
    replace: "  b.counters.tramLandings = 0;\n  for (const __k of Object.keys(b.counters)) if (__k.startsWith(\"levy_\")) (b.counters as any)[__k] = 0;",
  },
  {
    file: "ai/src/view.ts",
    find: "      if (__ll.rentCapAssessed) {",
    replace: "      if (__ll.wardLevyBp) r *= 1 - __ll.wardLevyBp / 10000;\n      if (__ll.rentCapAssessed) {",
  },
  // No crowd from trades.
  {
    file: "engine/src/modules/bourse/market.ts",
    find: "  const mu = detLn(ETA_MEAN) - (ETA_DISPERSION * ETA_DISPERSION) / 2;",
    replace: `  if (${LL}.etaZero) return 0;\n  const mu = detLn(ETA_MEAN) - (ETA_DISPERSION * ETA_DISPERSION) / 2;`,
  },
];

function countOf(src: string, find: string): number {
  return src.split(find).length - 1;
}

type PatchFn = (path: string, src: string) => string | null;

export function makePathsPatch(rescale: PatchFn): PatchFn {
  return (path, src) => {
    const p = path.replace(/\\/g, "/");
    let out = rescale(path, src);
    const mine = PATHS_PATCHES.filter((x) => p.endsWith(x.file));
    if (!mine.length) return out;
    out ??= src;
    for (const x of mine) {
      const n = countOf(out, x.find);
      if (n !== (x.count ?? 1)) throw new Error(`mp-paths patch: expected ${x.count ?? 1} match(es) in ${x.file}, found ${n}: ${x.find.slice(0, 80)}`);
      out = out.split(x.find).join(x.replace);
    }
    return out;
  };
}

export function pathsPlugin(rescale: PatchFn) {
  const f = makePathsPatch(rescale);
  return {
    name: "lien-mp-paths-patches",
    setup(build: { onLoad(opts: { filter: RegExp }, cb: (args: { path: string }) => { contents: string; loader: "ts" } | undefined): void }) {
      build.onLoad({ filter: /packages[\\/](engine|ai|sim)[\\/]src[\\/].*\.ts$/ }, (args) => {
        const src = readFileSync(args.path, "utf8");
        const out = f(args.path, src);
        return out === null ? undefined : { contents: out, loader: "ts" };
      });
    },
  };
}
