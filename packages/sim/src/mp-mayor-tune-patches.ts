/**
 * Bundle-time patches for the Mayoralty tuning pass (e-recommendation.md), applied after the
 * whole c-sim chain: rescale → mp-credit → mp-paths → mp-sim → the audit's taps → mp-mayor-rpatches.
 * Engine sites and two sim sources (mp-mayor-rules.ts, mp-mayor-hooks.ts) are rewritten in the
 * bundle only; no file on disk is edited. Every anchor must match exactly once. Every new line
 * is behind an `__LL` flag (or reads `politics.mt`, which only flagged code writes), so with the
 * flags unset the bundle plays exactly as dist/mp-mayor.mjs.
 *
 * Flags (all new):
 *   donorFloor (cents), donorOneSide, donorBonus      — fix 1, the top-donor bonus
 *   antagDeclared                                       — fix 2, antagonism only for declared stances
 *   qSnap, wardSnap                                     — fix 3b, ward shares as at the quarter's start
 *   tieScore                                            — fix 5, plurality ties by total election score
 *   endorseSelf, endorseHeld (+ the stock lvEndorse)    — fix 7
 *   guardRegularOnly, ncNoSlant, bribeScale (cents)     — fix 8
 *   ncCentre, ncMayorFree                               — No Confidence thresholds
 *   standGaol, repSnap                                  — fix 9
 *   arsonPerVictim                                      — fix 10 (first half)
 *   spendCap (cents)                                    — fix 11
 */
import { readFileSync } from "node:fs";

interface Patch {
  file: string;
  find: string;
  replace: string;
}

const G = "(globalThis as any)";
const L = "((globalThis as any).__LL ?? {})";

export const TUNE_PATCHES: Patch[] = [
  // ---- fix 1: the top-donor bonus (floor, one side per race, size)
  {
    file: "engine/src/modules/politics/council.ts",
    find: "  let bestV = 0;\n  for (const s of order) {",
    replace: `  let bestV = ((${L}.donorFloor ?? 1) as number) - 1;\n  for (const s of order) {`,
  },
  {
    file: "engine/src/modules/politics/index.ts",
    find: "    if (donor) { c.bonus[donor] = (c.bonus[donor] ?? 0) + TOP_DONOR_BONUS * 1000;",
    replace: `    if (donor) { c.bonus[donor] = (c.bonus[donor] ?? 0) + ((${L}.donorBonus ?? TOP_DONOR_BONUS) as number) * 1000;`,
  },
  {
    file: "engine/src/modules/politics/validate.ts",
    find: '      if (a.side !== "incumbent" && a.side !== "challenger") return bad("INVALID_ARGUMENT", "side must be incumbent or challenger");',
    replace: `      if (a.side !== "incumbent" && a.side !== "challenger") return bad("INVALID_ARGUMENT", "side must be incumbent or challenger");\n      if (${L}.donorOneSide && ((((p.campaign as any)[a.councillor] ?? {})[a.side === "incumbent" ? "challenger" : "incumbent"] ?? {})[seat] ?? 0) > 0) return bad("POLITICS_LIMIT", "one side per council race");`,
  },
  // ---- fix 2: antagonism only for declared stances; the affected party is exempt
  {
    file: "engine/src/modules/politics/motions.ts",
    find: "      const st = stanceOf(state, m, s.id);\n      if (st === 0) continue;",
    replace: `      const st = stanceOf(state, m, s.id);\n      if (st === 0) continue;\n      if (${G}.__MT && ${G}.__MT.antagExempt(state, m, s.id)) continue;`,
  },
  // ---- fix 3b: ward shares as at the start of a quarter that ends in a Mayor vote
  {
    file: "engine/src/modules/politics/council.ts",
    find: "  if (c.ward !== null) d += 40 * wardValueShare(state, seat, c.ward);",
    replace: `  if (c.ward !== null) { const __ws = ${G}.__MT ? ${G}.__MT.wardShare(state, seat, c.ward) : undefined; d += 40 * (__ws ?? wardValueShare(state, seat, c.ward)); }`,
  },
  {
    file: "engine/src/core/turn.ts",
    find: '  emit(rt, { type: "core/quarterStarted", quarter: c.quarter, year: c.year, quarterOfYear: c.quarterOfYear });',
    replace: `  if (${L}.qSnap && ${G}.__MT) ${G}.__MT.quarterStart(st);\n  emit(rt, { type: "core/quarterStarted", quarter: c.quarter, year: c.year, quarterOfYear: c.quarterOfYear });`,
  },
  // ---- fix 11: the money cap per councillor per seat per quarter
  {
    file: "engine/src/modules/politics/validate.ts",
    find: '    case "politics/lobby":\n    case "politics/donate":\n    case "politics/backMayor":\n      if (!councillor(a.councillor)) return bad("INVALID_ARGUMENT", "no such councillor");',
    replace: `    case "politics/lobby":\n    case "politics/donate":\n    case "politics/backMayor":\n      if (!councillor(a.councillor)) return bad("INVALID_ARGUMENT", "no such councillor");\n      if (${L}.spendCap && ${G}.__MT && ${G}.__MT.capRoom(state, a.councillor, seat) < a.cents) return bad("POLITICS_LIMIT", "over the quarter's limit for this councillor");`,
  },
  {
    file: "engine/src/modules/politics/index.ts",
    find: "      c.lobby[seat] = (c.lobby[seat] ?? 0) + a.cents;",
    replace: `      c.lobby[seat] = (c.lobby[seat] ?? 0) + a.cents;\n      ${G}.__MT?.spent(state, c.id, seat, a.cents);`,
  },
  {
    file: "engine/src/modules/politics/index.ts",
    find: '      ctx.emit({ type: "politics/donated", seat, councillor: c.id, cents: a.cents });',
    replace: `      ${G}.__MT?.spent(state, c.id, seat, a.cents);\n      ctx.emit({ type: "politics/donated", seat, councillor: c.id, cents: a.cents });`,
  },
  {
    file: "engine/src/modules/politics/index.ts",
    find: "      c.backing += a.cents;",
    replace: `      c.backing += a.cents;\n      ${G}.__MT?.spent(state, c.id, seat, a.cents);`,
  },
  // ---- fix 8: bribe scandal scales with the bribe; the Gazette may not slant No Confidence
  {
    file: "engine/src/modules/politics/index.ts",
    find: '      addScandal(state, ctx, seat, reformer ? BRIBE_SCANDAL_REFORMER : BRIBE_SCANDAL, "bribe");',
    replace: `      addScandal(state, ctx, seat, (reformer ? BRIBE_SCANDAL_REFORMER : BRIBE_SCANDAL) * (${L}.bribeScale ? Math.max(1, Math.ceil(a.cents / ${L}.bribeScale)) : 1), "bribe");`,
  },
  {
    file: "engine/src/modules/politics/validate.ts",
    find: '      if (!p.agenda.some((m) => m.id === a.motion)) return bad("INVALID_ARGUMENT", "no such pending motion");\n      if (a.slant !== 1 && a.slant !== -1)',
    replace: `      if (!p.agenda.some((m) => m.id === a.motion)) return bad("INVALID_ARGUMENT", "no such pending motion");\n      if (${L}.ncNoSlant && (p.agenda.find((m) => m.id === a.motion)!.spec as any).kind === "noConfidence") return bad("ILLEGAL_ACTION", "the Gazette may not slant a No Confidence motion");\n      if (a.slant !== 1 && a.slant !== -1)`,
  },
  // ---- No Confidence: the Mayor votes his own leaning instead of a forced No (anchors are mp-mayor-rpatches output)
  {
    file: "engine/src/modules/politics/council.ts",
    find: '  if ((m.spec as any).kind === "noConfidence") return -1;',
    replace: `  if ((m.spec as any).kind === "noConfidence" && !${L}.ncMayorFree) return -1;`,
  },
  {
    file: "engine/src/modules/politics/council.ts",
    find: '    if ((m.spec as any).kind === "noConfidence" && mayor && c.id === mayor.id) forced = "no";',
    replace: `    if ((m.spec as any).kind === "noConfidence" && mayor && c.id === mayor.id && !${L}.ncMayorFree) forced = "no";`,
  },
  // ---- sim rules source (mp-mayor-rules.ts), bundle only
  {
    // No Confidence mood term centred where the city sits (default 50 = the spec's "sym").
    file: "sim/src/mp-mayor-rules.ts",
    find: "  return (50 - m) / 10 - (m > 75 ? 1 : 0);",
    replace: "  return (((LL().ncCentre ?? 50) as number) - m) / 10 - (m > 75 ? 1 : 0);",
  },
  {
    // fix 8: the guard applies at regular (Q4) elections only; snap and vacancy elections need the full seats.
    file: "sim/src/mp-mayor-rules.ts",
    find: '  return typeof g === "number" && state.clock.quarter >= g;',
    replace: '  return typeof g === "number" && state.clock.quarter >= g && !(LL().guardRegularOnly && state.clock.quarterOfYear !== 4);',
  },
  {
    // fix 9: the Gaol does not bar standing; Reputation read at the quarter's start.
    file: "sim/src/mp-mayor-rules.ts",
    find: "  if (sp.reputation < 20) return false;\n  if (inGaol(state, seat)) return false;",
    replace: `  if ((((${G}.__MT ? ${G}.__MT.repAt(state, seat) : undefined) ?? sp.reputation) as number) < 20) return false;\n  if (inGaol(state, seat) && !LL().standGaol) return false;`,
  },
  {
    // fix 5: total election score per candidate, over all 13 councillors (for the tie-break).
    file: "sim/src/mp-mayor-rules.ts",
    find: "  for (const c of p.councillors) {\n    if (c.vacant) continue;\n    if (npcId && c.id === npcId && LL().elecSelf !== false) {",
    replace: "  const __sum: Record<string, number> = {};\n  for (const c of p.councillors) {\n    if (c.vacant) continue;\n    if (LL().tieScore) for (const s of cands) __sum[s] = (__sum[s] ?? 0) + score(c, s) + ((globalThis as any).__MT ? (globalThis as any).__MT.wardAdj(state, c, s) : 0);\n    if (npcId && c.id === npcId && LL().elecSelf !== false) {",
  },
  {
    file: "sim/src/mp-mayor-rules.ts",
    find: "  return { votes, npc, voteOf, endorseDecisive, clubDecisive };",
    replace: "  return { votes, npc, voteOf, endorseDecisive, clubDecisive, sum: __sum } as Tally;",
  },
  {
    file: "sim/src/mp-mayor-rules.ts",
    find: "    if (ll.pluralityAbstain) {\n      if (!tie && bv >= (ll.pluralityMin ?? 3)) return { seat: best as SeatId, byGuard: true };",
    replace: [
      "    if (ll.pluralityAbstain) {",
      "      const __s = (t as any).sum as Record<string, number> | undefined;",
      "      if (tie && ll.tieScore && __s && bv >= (ll.pluralityMin ?? 3)) {",
      "        const top = Object.keys(t.votes).filter((s) => t.votes[s] === bv).sort((a, b) => (__s[b] ?? 0) - (__s[a] ?? 0) || (a < b ? -1 : 1));",
      "        if (top.length >= 2 && (__s[top[0]!] ?? 0) - (__s[top[1]!] ?? 0) > 0.01) return { seat: top[0] as SeatId, byGuard: true };",
      "      }",
      "      if (!tie && bv >= (ll.pluralityMin ?? 3)) return { seat: best as SeatId, byGuard: true };",
    ].join("\n"),
  },
  {
    // fix 7: the endorsement is for the chair himself, who held the Gazette at the quarter's start.
    file: "sim/src/mp-mayor-rules.ts",
    find: '      if (!standing(state, args.seat)) return bad("INVALID_ARGUMENT", "that candidate is not standing");\n      return null;\n    case "PGZ:story":',
    replace: `      if (!standing(state, args.seat)) return bad("INVALID_ARGUMENT", "that candidate is not standing");\n      if (ll.endorseSelf && args.seat !== seat) return bad("INVALID_ARGUMENT", "the chair may endorse only himself");\n      if (ll.endorseHeld && !(${G}.__MT && ${G}.__MT.heldChair(state, seat, "PGZ"))) return bad("POLITICS_LIMIT", "the chair must have held the Gazette at the start of the quarter");\n      return null;\n    case "PGZ:story":`,
  },
  {
    // fix 10: one hired arson per victim per quarter, from all hirers together.
    file: "sim/src/mp-mayor-rules.ts",
    find: '    if (lot.level < 1 || (lot as { underConstruction?: boolean }).underConstruction) return bad("POLITICS_MOOT", "nothing built to burn");',
    replace: `    if (lot.level < 1 || (lot as { underConstruction?: boolean }).underConstruction) return bad("POLITICS_MOOT", "nothing built to burn");\n    if (ll.arsonPerVictim && mx && mx.dark.some((d) => d.tool === "arson" && d.q === state.clock.quarter && d.target !== null && state.lots[d.target]?.owner === lot.owner)) return bad("POLITICS_LIMIT", "one fire per victim a quarter");`,
  },
  {
    // Mayor vote only: the ward term weighted by elecWardW (engine tally and every AI projection).
    file: "sim/src/mp-mayor-rules.ts",
    find: "      const v = score(c, s);\n      sc[s] = v;",
    replace: `      const v = score(c, s) + (${G}.__MT ? ${G}.__MT.wardAdj(state, c, s) : 0);\n      sc[s] = v;`,
  },
  {
    file: "sim/src/mp-mayor-hooks.ts",
    find: "  return visD(st, c, s, viewer) + electionExtra(st, s);\n}",
    replace: `  return visD(st, c, s, viewer) + electionExtra(st, s) + (${G}.__MT ? ${G}.__MT.wardAdj(st, c, s) : 0);\n}`,
  },
  // ---- sim AI source (mp-mayor-hooks.ts), bundle only: the closers plan within the money cap.
  {
    file: "sim/src/mp-mayor-hooks.ts",
    find: "  const t = topUp(c.lobby[seat] ?? 0, c.donations[seat] ?? 0, m0 + (target - d) + 0.05);\n  if (!t) return { cost: Infinity, dL: 0, dD: 0 };",
    replace: `  const t = topUp(c.lobby[seat] ?? 0, c.donations[seat] ?? 0, m0 + (target - d) + 0.05);\n  if (!t) return { cost: Infinity, dL: 0, dD: 0 };\n  if (LL().spendCap && ${G}.__MT && (t.dL + t.dD) * 100 > ${G}.__MT.capRoom(st, c.id, seat)) return { cost: Infinity, dL: 0, dD: 0 };`,
  },
];

export const TUNE_FILES = [...new Set(TUNE_PATCHES.map((x) => x.file))];

type PatchFn = (path: string, src: string) => string | null;

function countOf(src: string, find: string): number {
  return src.split(find).length - 1;
}

export function makeTunePatch(inner: PatchFn): PatchFn {
  return (path, src) => {
    const p = path.replace(/\\/g, "/");
    let out = inner(path, src);
    const mine = TUNE_PATCHES.filter((x) => p.endsWith(x.file));
    if (!mine.length) return out;
    out ??= src;
    for (const x of mine) {
      const n = countOf(out, x.find);
      if (n !== 1) throw new Error(`mp-mayor tune patch: expected 1 match in ${x.file}, found ${n}: ${x.find.slice(0, 120)}`);
      out = out.split(x.find).join(x.replace);
    }
    return out;
  };
}

export function tunePlugin(inner: PatchFn) {
  const f = makeTunePatch(inner);
  return {
    name: "lien-mp-mayor-tune",
    setup(build: { onLoad(opts: { filter: RegExp }, cb: (args: { path: string }) => { contents: string; loader: "ts" } | undefined): void }) {
      build.onLoad({ filter: /packages[\\/](engine|ai|sim)[\\/]src[\\/].*\.ts$/ }, (args) => {
        const s = readFileSync(args.path, "utf8");
        const out = f(args.path, s);
        return out === null ? undefined : { contents: out, loader: "ts" };
      });
    },
  };
}
