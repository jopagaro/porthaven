/**
 * Sim-only source patches for the merged multiplayer design M1 (mp-sim-*), applied at bundle
 * time on top of rescale-patches.ts → mp-credit-patches.ts → mp-paths-patches.ts. The engine and
 * AI sources on disk are NOT edited. Every patched line reads `globalThis.__LL`; with a field
 * unset it behaves exactly as the stock line, so V0 in the same bundle is the stock rules.
 *
 * New `__LL` fields (all optional):
 *   cashInFair, reserveCents  fair value adds the company's net cash per share (engine and AI)
 *   printedCap                street rent per landing ≤ printed value (price + level × build cost)
 *   depthCents                linear impact: I = order florins ÷ depth (exact exponential averages)
 *   noCommission              no Commission inquiry, no insider rule
 *   aiOrderCapCents           the AI's per-order cap in florins (instead of 60 shares)
 *   tenderOnMarket            the public tenders by the premium over the market price at the offer
 *   tenderHook                AI holders answer tenders through globalThis.__M1tender
 *   hmRank                    the Harbourmaster's rank in the receiver's waterfall (stock 5)
 *   smuggle                   [min, max] florins for a smuggling run (stock 150 / 400)
 *   misses                    unsecured misses before receivership (stock 3)
 *   noPrint                   a bankrupt's negative cash is first clawed back from recent rent receivers
 *   chairCredit               MBP term capacity + the Chair's credit line (globalThis.__M1chair)
 *   councilMargin             a councillor counts only with this lead over every other active seat
 *   councilSeats              councillors needed for Mayor (stock 7)
 *   infoParity                the AI sees rivals' cash only to the ƒ500 band below it
 *   bellQ                     the AI's planning horizon stops at the Closing Bell quarter
 * Always on (no rule change): globalThis.__M1rent(state, payer, payee, cents, kind) is called at the
 * rent site so the harness can record payments.
 */
import { readFileSync } from "node:fs";

const LL = "((globalThis as any).__LL ?? {})";

interface Patch {
  file: string;
  find: string;
  replace: string;
  count?: number;
}

export const M1_PATCHES: Patch[] = [
  // ---- R7: net cash in fair value (engine) — mp-eq's formula, reading __LL.
  {
    file: "engine/src/modules/bourse/company.ts",
    find: "  return Math.max(MIN_FAIR_CENTS, 4 * eps * peOf(state, c));",
    replace: [
      `  { const __e = ${LL}; let __nc = 0;`,
      "    if (__e.cashInFair && c.model !== \"ipo\") {",
      "      let __loan = 0; for (const __p of positionsOf(state as GameState, ticker, \"debtor\", { module: \"bourse\", kind: \"companyLoan\" })) __loan += __p.principal;",
      "      __nc = Math.max(0, (state.ledger.cash[ticker] ?? 0) - (__e.reserveCents ?? 0) - __loan) / Math.max(1, outstanding(state, ticker)); }",
      "    return Math.max(MIN_FAIR_CENTS, 4 * eps * peOf(state, c) + __nc); }",
    ].join("\n"),
  },
  // ---- R7: the same term in the AI's fair value.
  {
    file: "ai/src/valuation.ts",
    find: "  const fair = Math.max(100, 4 * eps * pe);",
    replace: [
      `  const __e = ${LL};`,
      "  const __nc = __e.cashInFair ? Math.max(0, (((state as any).ledger.cash[ticker] ?? 0) as number) - (__e.reserveCents ?? 0)) / Math.max(1, (((state as any).shares.outstanding[ticker] ?? 1) as number)) : 0;",
      "  const fair = Math.max(100, 4 * eps * pe + __nc);",
    ].join("\n"),
  },
  // ---- R1: printed rent ceiling (engine), after rescale's R1a line.
  {
    file: "engine/src/modules/property/calc.ts",
    find: "  if (__ll.rentCapAssessed && cents > 0) cents = Math.min(cents, Math.max(100, Math.floor((assessedValue(state, sq) * __ll.rentCapAssessed) / 100) * 100));",
    replace: [
      "  if (__ll.rentCapAssessed && cents > 0) cents = Math.min(cents, Math.max(100, Math.floor((assessedValue(state, sq) * __ll.rentCapAssessed) / 100) * 100));",
      "  if (__ll.printedCap && cents > 0) cents = Math.min(cents, Math.max(100, s.price + lot.level * s.buildCost));",
    ].join("\n"),
  },
  // ---- R1: the AI's rent estimate (before the levy cut that mp-paths inserted).
  {
    file: "ai/src/view.ts",
    find: "      if (__ll.wardLevyBp) r *= 1 - __ll.wardLevyBp / 10000;",
    replace: [
      "      if (__ll.printedCap) { const __st = s as { price: number; buildCost: number }; r = Math.min(r, __st.price + level * __st.buildCost); }",
      "      if (__ll.wardLevyBp) r *= 1 - __ll.wardLevyBp / 10000;",
    ].join("\n"),
  },
  // ---- R8: florin depth for price impact.
  {
    file: "engine/src/finance/finance.ts",
    find: [
      "  const I = logImpact(q, x.float) * sign;",
      "  // Buys walk up e^{a√x}; sells walk down e^{−a√x}.",
      "  const avgMult = sign > 0 ? averageImpactMultiplier(q, x.float) : averageImpactMultiplierDown(q, x.float);",
    ].join("\n"),
    replace: [
      `  const __D = ${LL}.depthCents as number | undefined;`,
      "  const I = __D ? ((q * x.midCents) / __D) * sign : logImpact(q, x.float) * sign;",
      "  const __a = Math.abs(I);",
      "  const avgMult = __D",
      "    ? (__a < 1e-9 ? 1 : sign > 0 ? (detExp(__a) - 1) / __a : (1 - detExp(-__a)) / __a)",
      "    : sign > 0 ? averageImpactMultiplier(q, x.float) : averageImpactMultiplierDown(q, x.float);",
    ].join("\n"),
  },
  // ---- R8: no Commission inquiry, no insider rule.
  {
    file: "engine/src/modules/bourse/ops.ts",
    find: "  const p = inquiryChance(state, seat, ticker, Math.max(m.qty, episode), t);",
    replace: `  const p = ${LL}.noCommission ? 0 : inquiryChance(state, seat, ticker, Math.max(m.qty, episode), t);`,
  },
  {
    file: "engine/src/modules/bourse/ops.ts",
    find: "export function checkInsider(state: GameState, ctx: ModuleContext, seat: SeatId, ticker: Ticker, qty: number): void {",
    replace: `export function checkInsider(state: GameState, ctx: ModuleContext, seat: SeatId, ticker: Ticker, qty: number): void {\n  if (${LL}.noCommission) return;`,
  },
  // ---- R8: the AI's order cap in florins, and its impact penalty from depth.
  {
    file: "ai/src/planner.ts",
    find: `const qty = Math.max(1, Math.min(60 * (${LL}.shareMult ?? 1), Math.floor(budget / (unit * 1.05))));`,
    replace: `const qty = Math.max(1, Math.min(${LL}.aiOrderCapCents ? Math.max(1, Math.floor(${LL}.aiOrderCapCents / unit)) : 60 * (${LL}.shareMult ?? 1), Math.floor(budget / (unit * 1.05))));`,
  },
  {
    file: "ai/src/planner.ts",
    find: `(r - roundTrip - (0.0004 * qty) / (${LL}.shareMult ?? 1))`,
    replace: `(r - roundTrip - (${LL}.depthCents ? (0.5 * qty * unit) / ${LL}.depthCents : (0.0004 * qty) / (${LL}.shareMult ?? 1)))`,
  },
  // ---- R10: tenders priced on the market at the offer; AI holders answer through a hook.
  {
    file: "engine/src/modules/bourse/corporate.ts",
    find: "    closesQuarter: state.clock.quarter + 1,\n    tenders: {},",
    replace: "    closesQuarter: state.clock.quarter + 1,\n    refAtOffer: Math.round((((bourseOf(state).companies as any)[ticker]?.refE4 ?? 0) as number) / 1e4),\n    tenders: {},",
  },
  {
    file: "engine/src/modules/bourse/corporate.ts",
    find: "    else if (s.kind === \"ai\" && o.priceCents >= fair * aiReservation(state, s.id)) q = free;",
    replace: [
      "    else if (s.kind === \"ai\") {",
      `      const __h = (globalThis as any).__M1tender; if (${LL}.tenderHook && __h) q = Math.max(0, Math.min(free, __h(state, s.id, o, free) as number));`,
      "      else if (o.priceCents >= fair * aiReservation(state, s.id)) q = free;",
      "    }",
    ].join("\n"),
  },
  {
    file: "engine/src/modules/bourse/corporate.ts",
    find: "  const pubFrac = Math.max(0, Math.min(1, (o.priceCents / fair - 1) / 0.2));",
    replace: `  const __ref = ${LL}.tenderOnMarket && (o as any).refAtOffer > 0 ? ((o as any).refAtOffer as number) : fair;\n  const pubFrac = Math.max(0, Math.min(1, (o.priceCents / __ref - 1) / 0.2));`,
  },
  // ---- R13: the Harbourmaster senior; smuggling ƒ50–150; two unsecured misses.
  {
    file: "engine/src/modules/banking/insolvency.ts",
    find: "      const rank = t.loan === \"harbourmaster\" ? 5 : collateral.length > 0 ? 1 : RANK_OF[p.seniority];",
    replace: `      const rank = t.loan === "harbourmaster" ? (${LL}.hmRank ?? 5) : collateral.length > 0 ? 1 : RANK_OF[p.seniority];`,
  },
  {
    file: "engine/src/modules/banking/harbourmaster.ts",
    find: "nextInt(rng, HM_SMUGGLE_PAY_MIN, HM_SMUGGLE_PAY_MAX)",
    replace: `nextInt(rng, ${LL}.smuggle?.[0] ?? HM_SMUGGLE_PAY_MIN, ${LL}.smuggle?.[1] ?? HM_SMUGGLE_PAY_MAX)`,
  },
  {
    file: "engine/src/modules/banking/loans.ts",
    find: "t.missedConsecutive >= UNSECURED_RECEIVERSHIP_MISSES && isSeat(p.debtor)",
    replace: `t.missedConsecutive >= (${LL}.misses ?? UNSECURED_RECEIVERSHIP_MISSES) && isSeat(p.debtor)`,
  },
  // ---- R3: no printed money — claw back from recent rent receivers before the Exchequer covers.
  {
    file: "engine/src/modules/banking/insolvency.ts",
    find: "    ctx.transfer(\"EXCHEQUER\", seat, -cash, \"banking:writeOff\");\n    writtenOff += -cash;",
    replace: [
      `    const __cf = (globalThis as any).__M1claw; const __got = ${LL}.noPrint && __cf ? Math.max(0, Math.min(-cash, __cf(state, ctx, seat, -cash) as number)) : 0;`,
      "    if (-cash - __got > 0) ctx.transfer(\"EXCHEQUER\", seat, -cash - __got, \"banking:writeOff\");",
      "    (globalThis as any).__M1writeOff?.(-cash - __got, __got);",
      "    writtenOff += -cash;",
    ].join("\n"),
  },
  // The harness records every rent / fee payment (all variants; no rule change).
  {
    file: "engine/src/modules/property/index.ts",
    find: "    ctx.transfer(seat, owner, quote.cents - __levy, reason, { allowNegative: true, ref: String(sq) });",
    replace: "    ctx.transfer(seat, owner, quote.cents - __levy, reason, { allowNegative: true, ref: String(sq) });\n    (globalThis as any).__M1rent?.(state, seat, owner, quote.cents, kind, __levy);",
  },
  // ---- R9 proxy: the Chair's credit line added to MBP term capacity.
  {
    file: "engine/src/modules/banking/credit.ts",
    find: "  const gross = roundHalfEven((base * TERM_CAPACITY_BP * factorPct) / (10000 * 100));",
    replace: `  const gross = roundHalfEven((base * TERM_CAPACITY_BP * factorPct) / (10000 * 100)) + (${LL}.chairCredit && isSeat(entity) && (globalThis as any).__M1chair ? ((globalThis as any).__M1chair(state, entity) as number) : 0);`,
  },
  // ---- R15: a contested Mayor (lead over every rival; seats needed).
  {
    file: "engine/src/modules/politics/council.ts",
    find: "  for (const c of polR(state).councillors) if (!c.vacant && disposition(state, c, seat) >= threshold) n++;",
    replace: [
      `  const __m = (${LL}.councilMargin ?? 0) as number;`,
      "  for (const c of polR(state).councillors) {",
      "    if (c.vacant) continue;",
      "    const d = disposition(state, c, seat);",
      "    if (d < threshold) continue;",
      "    if (__m > 0 && state.seats.some((o) => o.id !== seat && o.status === \"active\" && disposition(state, c, o.id) > d - __m)) continue;",
      "    n++;",
      "  }",
    ].join("\n"),
  },
  {
    file: "engine/src/modules/politics/index.ts",
    find: "controlledCount(state, s.id, CONTROL_DISPOSITION) >= CONTROL_SEATS ? sp.controlStreak + 1 : 0;",
    replace: `controlledCount(state, s.id, CONTROL_DISPOSITION) >= (${LL}.councilSeats ?? CONTROL_SEATS) ? sp.controlStreak + 1 : 0;`,
  },
  // ---- R5: random opening phase (set per game through the setters below).
  { file: "engine/src/modules/macro/params.ts", find: "export const START_PHASE: MacroPhase = \"expansion\";", replace: "export let START_PHASE: MacroPhase = \"expansion\";" },
  { file: "engine/src/modules/macro/params.ts", find: "export const START_BASE_BP: Bp = 400;", replace: "export let START_BASE_BP: Bp = 400;" },
  { file: "engine/src/modules/macro/index.ts", find: "export const START_POINT: CyclePoint = {", replace: "export let START_POINT: CyclePoint = {" },
  // ---- Prerequisites: AI information parity, and the AI knows when the Bell rings.
  {
    file: "ai/src/view.ts",
    find: "  for (const s of active) netWorthBySeat[s.id] = engine.netWorth(g, s.id);",
    replace: [
      `  for (const s of active) { let __nw = engine.netWorth(g, s.id); if (${LL}.infoParity && s.id !== seat) { const __c = (state.ledger.cash[s.id] ?? 0) as number; __nw += Math.floor(Math.max(0, __c) / 50000) * 50000 - __c; } netWorthBySeat[s.id] = __nw; }`,
    ].join("\n"),
  },
  {
    file: "ai/src/view.ts",
    find: "  const horizon = Math.max(1, brain.difficulty.horizonQuarters);",
    replace: `  const horizon = Math.max(1, Math.min(brain.difficulty.horizonQuarters, ((${LL}.bellQ ?? Infinity) as number) - state.clock.quarter + 1));`,
  },
];

const TAILS: Record<string, string> = {
  "engine/src/modules/macro/params.ts": `\n;(globalThis as any).__LLmacroParams = { set(p: MacroPhase, b: number) { START_PHASE = p; START_BASE_BP = b; } };\n`,
  "engine/src/modules/macro/index.ts": `\n;(globalThis as any).__LLmacroReset = () => { START_POINT = { phase: START_PHASE, ageInPhase: START_AGE, baseBp: START_BASE_BP }; };\n`,
};

function countOf(src: string, find: string): number {
  return src.split(find).length - 1;
}

type PatchFn = (path: string, src: string) => string | null;

/** Chain: `inner` (rescale → credit → paths) first, then the M1 patches and tails. */
export function makeM1Patch(inner: PatchFn): PatchFn {
  return (path, src) => {
    const p = path.replace(/\\/g, "/");
    let out = inner(path, src);
    const mine = M1_PATCHES.filter((x) => p.endsWith(x.file));
    const tail = Object.entries(TAILS).find(([f]) => p.endsWith(f));
    if (!mine.length && !tail) return out;
    out ??= src;
    for (const x of mine) {
      const n = countOf(out, x.find);
      if (n !== (x.count ?? 1)) throw new Error(`mp-sim patch: expected ${x.count ?? 1} match(es) in ${x.file}, found ${n}: ${x.find.slice(0, 100)}`);
      out = out.split(x.find).join(x.replace);
    }
    if (tail) out += tail[1];
    return out;
  };
}

export const M1_FILES = [...new Set([...M1_PATCHES.map((x) => x.file), ...Object.keys(TAILS)])];

export function m1Plugin(inner: PatchFn) {
  const f = makeM1Patch(inner);
  return {
    name: "lien-mp-sim-patches",
    setup(build: { onLoad(opts: { filter: RegExp }, cb: (args: { path: string }) => { contents: string; loader: "ts" } | undefined): void }) {
      build.onLoad({ filter: /packages[\\/](engine|ai|sim)[\\/]src[\\/].*\.ts$/ }, (args) => {
        const src = readFileSync(args.path, "utf8");
        const out = f(args.path, src);
        return out === null ? undefined : { contents: out, loader: "ts" };
      });
    },
  };
}
