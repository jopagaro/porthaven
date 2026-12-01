/**
 * Bundle-time engine patches for the Mayoralty rules (b-mayor-spec.md §11), applied after the
 * whole earlier chain: rescale → mp-credit → mp-paths → mp-sim → the audit's mp-mayor taps.
 * Every anchor must match exactly once. Each patched line calls `globalThis.__MY`
 * (mp-mayor-rules.ts) behind a `__LL` flag, or tests a field of `politics.mx` that only the
 * new actions create; with no flags and no new actions the engine plays the stock rules.
 * The engine and AI sources on disk are NOT edited.
 */
import { readFileSync } from "node:fs";

interface Patch {
  file: string;
  find: string;
  replace: string;
}

const G = "(globalThis as any)";
const L = "((globalThis as any).__LL ?? {})";
const MX = "((state.modules as any).politics?.mx)";

export const RULE_PATCHES: Patch[] = [
  // §2.4: the council step's elections (regular, snap, vacancy) with players on the ballot.
  {
    file: "engine/src/modules/politics/index.ts",
    find: "  if (state.clock.quarterOfYear === 4) {\n    elections(state, ctx);\n    electMayor(state, ctx);\n  } else if (mayorOf(state) === null) electMayor(state, ctx);",
    replace: `  if (${L}.mayorElect && ${G}.__MY) ${G}.__MY.councilElections(state, ctx, elections, electMayor);\n  else if (state.clock.quarterOfYear === 4) {\n    elections(state, ctx);\n    electMayor(state, ctx);\n  } else if (mayorOf(state) === null) electMayor(state, ctx);`,
  },
  // §2.3: a player elected Mayor wins first.
  {
    file: "engine/src/modules/politics/index.ts",
    find: '    if (!state.config.instantVictories.includes("mayor")) return null;',
    replace: `    { const __mx = (state.modules.politics as any).mx; if (${L}.mayorElect && __mx?.playerMayor && state.seats.some((s) => s.id === __mx.playerMayor && s.status === "active")) return { winner: __mx.playerMayor, reason: __mx.reason }; }\n    if (!state.config.instantVictories.includes("mayor")) return null;`,
  },
  // §1: the new player actions (lever, dark, nominate).
  {
    file: "engine/src/modules/politics/index.ts",
    find: '    case "politics/tenderBid": {\n      const t = p.tenders.find((x) => x.utility === a.utility)!;',
    replace: `    case "politics/lever" as any:\n    case "politics/dark" as any:\n    case "politics/nominate" as any:\n      ${G}.__MY.act(state, a, ctx);\n      return;\n    case "politics/tenderBid": {\n      const t = p.tenders.find((x) => x.utility === a.utility)!;`,
  },
  {
    file: "engine/src/modules/politics/validate.ts",
    find: "    default:\n      return bad(\"UNKNOWN_ACTION\", `unknown politics action ${(a as { type: string }).type}`);",
    replace: `    default:\n      if (${G}.__MY && ${G}.__MY.NEW_TYPES.includes((a as any).type)) return ${G}.__MY.problem(state, a);\n      return bad("UNKNOWN_ACTION", \`unknown politics action \${(a as { type: string }).type}\`);`,
  },
  // The Gazette prints once a quarter: an editorial and a PGZ lever share the use.
  {
    file: "engine/src/modules/politics/validate.ts",
    find: '      if (p.editorialQuarter === state.clock.quarter) return bad("POLITICS_LIMIT", "one editorial per quarter");',
    replace: '      if (p.editorialQuarter === state.clock.quarter || (p as any).mx?.leverQ?.PGZ === state.clock.quarter) return bad("POLITICS_LIMIT", "one editorial per quarter");',
  },
  // §3.2: the No Confidence trait row (inert for every other kind).
  {
    file: "engine/src/modules/politics/constants.ts",
    find: "  publicHoliday: row(0, 1, 4, -2, 1),",
    replace: "  publicHoliday: row(0, 1, 4, -2, 1),\n  noConfidence: row(1, -3, 2, 0, -1),",
  },
  // §3.2: the No Confidence mood term.
  {
    file: "engine/src/modules/politics/council.ts",
    find: "  t += m.editorial * EDITORIAL_MOOD_POINTS;",
    replace: `  if ((m.spec as any).kind === "noConfidence" && ${G}.__MY) t += ${G}.__MY.ncMoodTerm(state);\n  t += m.editorial * EDITORIAL_MOOD_POINTS;`,
  },
  // §3.2: the Mayor's stance is −1 (casting vote against), he votes No, and has no veto.
  {
    file: "engine/src/modules/politics/council.ts",
    find: "  return l > YES_THRESHOLD ? 1 : l < -YES_THRESHOLD ? -1 : 0;",
    replace: '  if ((m.spec as any).kind === "noConfidence") return -1;\n  return l > YES_THRESHOLD ? 1 : l < -YES_THRESHOLD ? -1 : 0;',
  },
  {
    file: "engine/src/modules/politics/council.ts",
    find: '    if (machineMayor && mayor && c.id !== mayor.id && hasTrait(c, "machine") && ms !== 0) forced = ms > 0 ? "yes" : "no";',
    replace: '    if (machineMayor && mayor && c.id !== mayor.id && hasTrait(c, "machine") && ms !== 0) forced = ms > 0 ? "yes" : "no";\n    if ((m.spec as any).kind === "noConfidence" && mayor && c.id === mayor.id) forced = "no";',
  },
  {
    file: "engine/src/modules/politics/council.ts",
    find: "  if (passed && vetoOk && leaning !== null && leaning < VETO_LEANING) {",
    replace: '  if (passed && vetoOk && (m.spec as any).kind !== "noConfidence" && leaning !== null && leaning < VETO_LEANING) {',
  },
  // §5.7: MBP underwriting, +2 μ from Machine and Developer councillors.
  {
    file: "engine/src/modules/politics/council.ts",
    find: "    mu += bribePoints(c, m);",
    replace: `    mu += bribePoints(c, m);\n    if (${G}.__MY) mu += ${G}.__MY.underwriteMu(state, c, m);`,
  },
  // §5.8: the Crown Club, +5 with one at-large councillor this quarter.
  {
    file: "engine/src/modules/politics/council.ts",
    find: "  if (q < sp.celebratedUntil) d += CELEBRATED_DISPOSITION;",
    replace: "  if (q < sp.celebratedUntil) d += CELEBRATED_DISPOSITION;\n  { const __cl = (polR(state) as any).mx?.club; if (__cl && __cl.q === q && __cl.c === c.id && __cl.s === seat) d += __cl.pts; }",
  },
  // §3.1: No Confidence validity, tabling test and fee.
  {
    file: "engine/src/modules/politics/motions.ts",
    find: '    case "publicHoliday":\n      return null;\n    default:',
    replace: `    case "publicHoliday":\n      return null;\n    case "noConfidence" as any:\n      return ${G}.__MY ? ${G}.__MY.ncSpecProblem(state, sponsor, atSitting) : bad("INVALID_ARGUMENT", "unknown motion kind noConfidence");\n    default:`,
  },
  {
    file: "engine/src/modules/politics/motions.ts",
    find: '  if (sp.lastTabledQuarter === state.clock.quarter) return bad("POLITICS_LIMIT", "one motion per quarter");',
    replace: `  if (sp.lastTabledQuarter === state.clock.quarter) return bad("POLITICS_LIMIT", "one motion per quarter");\n  if (spec && (spec as any).kind === "noConfidence" && ${G}.__MY) { const __x = ${G}.__MY.ncTableProblem(state, seat); if (__x) return __x; }`,
  },
  {
    file: "engine/src/modules/politics/motions.ts",
    find: '  if (spec.kind === "rateCase") return FILING_FEE_RATE_CASE;',
    replace: `  if (spec.kind === "rateCase") return FILING_FEE_RATE_CASE;\n  if ((spec as any).kind === "noConfidence") return (${L}.ncFeeCents ?? 15000) as number;`,
  },
  // §5.2–5.3: the operator's chair may petition a rate case.
  {
    file: "engine/src/modules/politics/motions.ts",
    find: '      if (sponsor !== null && franchiseHolder(state, u) !== sponsor) return bad("ILLEGAL_ACTION", "only the franchise holder may petition");',
    replace: `      if (sponsor !== null && franchiseHolder(state, u) !== sponsor && !(${L}.lvRateChair && ${G}.__MY?.chairOfOperator(state, u, sponsor))) return bad("ILLEGAL_ACTION", "only the franchise holder may petition");`,
  },
  // §3.3: a passed No Confidence calls a snap election after the sitting.
  {
    file: "engine/src/modules/politics/motions.ts",
    find: '    case "publicHoliday":\n      p.publicHoliday = { quarter: q + 1, round: 1 };\n      moodChange(state, ctx, MOOD_PUBLIC_HOLIDAY, "Public Holiday");\n      return;',
    replace: `    case "publicHoliday":\n      p.publicHoliday = { quarter: q + 1, round: 1 };\n      moodChange(state, ctx, MOOD_PUBLIC_HOLIDAY, "Public Holiday");\n      return;\n    case "noConfidence" as any:\n      ${G}.__MY?.ncPassed(state);\n      return;`,
  },
  // §6.3 police shield; §3.3 the lock after any No Confidence vote.
  {
    file: "engine/src/modules/politics/motions.ts",
    find: "    const prob = pPassBp(state, m);\n    const out = castVotes(state, m, ctx.rng(POLITICS_STREAM));",
    replace: `    if (${G}.__MY && ${L}.dark && ${G}.__MY.shield(state, ctx, m)) {\n      record(state, ctx, m, null, "dropped: the evidence went missing", 0);\n      continue;\n    }\n    const prob = pPassBp(state, m);\n    const out = castVotes(state, m, ctx.rng(POLITICS_STREAM));\n    if (${L}.noConf && ${G}.__MY) ${G}.__MY.afterVote(state, ctx, m, out, prob);`,
  },
  // §3.1: No Confidence is heard first among player motions, outside the 5-motion cap.
  {
    file: "engine/src/modules/politics/motions.ts",
    find: "  return {\n    heard: [...events, ...players.slice(0, AGENDA_PLAYER_CAP)],\n    carried: [...players.slice(AGENDA_PLAYER_CAP), ...unpublished],\n  };",
    replace:
      '  const __nc = players.filter((m) => (m.spec as any).kind === "noConfidence");\n  const __pl = players.filter((m) => (m.spec as any).kind !== "noConfidence");\n  return {\n    heard: [...events, ...__nc, ...__pl.slice(0, AGENDA_PLAYER_CAP)],\n    carried: [...__pl.slice(AGENDA_PLAYER_CAP), ...unpublished],\n  };',
  },
  // §5.7: MBP's 2% fee on a passed underwritten bill.
  {
    file: "engine/src/modules/politics/motions.ts",
    find: "      p.projects.push({ project: spec.project, ward: spec.ward, quarter: q });",
    replace: `      p.projects.push({ project: spec.project, ward: spec.ward, quarter: q });\n      if (${G}.__MY) ${G}.__MY.underwriteFee(state, ctx, m, info.spend);`,
  },
  // §6.2: an exposed arsonist convicted at stage 2 goes to the Gaol.
  {
    file: "engine/src/modules/politics/motions.ts",
    find: '        ctx.emit({ type: "politics/investigationClosed", seat: spec.target, cleared: false });',
    replace: `        ctx.emit({ type: "politics/investigationClosed", seat: spec.target, cleared: false });\n        if (${G}.__MY) ${G}.__MY.convicted(state, ctx, spec.target);`,
  },
  // The Docket's text for the new motion.
  {
    file: "engine/src/modules/politics/docket.ts",
    find: '    case "publicHoliday":\n      return "Public Holiday";',
    replace: '    case "publicHoliday":\n      return "Public Holiday";\n    case "noConfidence" as any:\n      return "Motion of No Confidence in the Mayor";',
  },
  // §3.5: a nominated challenger who wins starts at +15 toward his nominator.
  {
    file: "engine/src/modules/politics/index.ts",
    find: '      name = replaceCouncillor(state, ctx, c0.id, "election", ch.name, ch.traits);',
    replace: `      name = replaceCouncillor(state, ctx, c0.id, "election", ch.name, ch.traits);\n      if (${G}.__MY) ${G}.__MY.nomineeWon(state, ctx, c0.id);`,
  },
  // §6.0: the Gazette step reveals this quarter's dark acts.
  {
    file: "engine/src/modules/politics/index.ts",
    find: '      case "council":\n        settle(state, ctx);\n        councilStep(state, ctx);\n        break;',
    replace: `      case "council":\n        settle(state, ctx);\n        councilStep(state, ctx);\n        break;\n      case "gazette":\n        if (${G}.__MY && ${L}.dark) ${G}.__MY.gazette(state, ctx);\n        break;`,
  },
  // §5.2–5.3: the skimped ward's outage roll at step 3.
  {
    file: "engine/src/modules/politics/utilities.ts",
    find: "export function runUtilitiesStep(state: GameState, ctx: ModuleContext): void {\n  syncHolders(state);",
    replace: `export function runUtilitiesStep(state: GameState, ctx: ModuleContext): void {\n  syncHolders(state);\n  if (${G}.__MY && ${L}.lvSkimp) for (const __id of ["waterworks", "gasLight"]) ${G}.__MY.skimpRoll(state, ctx, __id);`,
  },
  // §5.2–5.3: the ward outage's round at −30% rent in that ward only.
  {
    file: "engine/src/modules/property/calc.ts",
    find: "    if (isOutageRound(state)) out.push(OUTAGE_RENT_MILLIS);",
    replace: `    if (isOutageRound(state)) out.push(OUTAGE_RENT_MILLIS);\n    else { const __wo = ${MX}?.wardOutage; if (__wo && __wo.ward === ward && __wo.quarter === state.clock.quarter && __wo.round === state.clock.round && state.turn.phase !== "quarterEnd") out.push(OUTAGE_RENT_MILLIS); }`,
  },
  // §6.1: a stirred ward's strike chance +40% at this quarter-end.
  {
    file: "engine/src/modules/events/logic.ts",
    find: "  const outage = st.modules.events.outageWards.includes(ward) ? STRIKE_OUTAGE_BP : 0;",
    replace: "  const outage = (st.modules.events.outageWards.includes(ward) ? STRIKE_OUTAGE_BP : 0) + ((st.modules as any).politics?.mx?.stir?.[ward] === st.clock.quarter ? 4000 : 0);",
  },
  // §6.3: under the dark-tools rules the Harbourmaster's payoff loses its certain +3 scandal.
  {
    file: "engine/src/modules/banking/harbourmaster.ts",
    find: '  scandalHit(ctx, seat, HM_POLICE_SCANDAL, "police payoff");',
    replace: `  if (!${L}.dark) scandalHit(ctx, seat, HM_POLICE_SCANDAL, "police payoff");`,
  },
  // §5.4: free fares, no fare income this quarter.
  {
    file: "engine/src/modules/bourse/company.ts",
    find: "      revenueCash = prm.H * (1 + x.B / 60) * demand + PTC_PER_TRAM_LANDING * k.tramLandings;",
    replace: `      revenueCash = (${MX}?.fares === state.clock.quarter ? 0 : 1) * (prm.H * (1 + x.B / 60) * demand + PTC_PER_TRAM_LANDING * k.tramLandings);`,
  },
  // §5.5–5.6: a struck (locked-out) company earns nothing this quarter (after scale and levy).
  {
    file: "engine/src/modules/bourse/company.ts",
    find: "  return __lv > 0 ? { ...__r, revenueCash: __r.revenueCash + __lv, ebt: __r.ebt + __lv } : __r;",
    replace: `  const __r2 = __lv > 0 ? { ...__r, revenueCash: __r.revenueCash + __lv, ebt: __r.ebt + __lv } : __r;\n  const __lo = ${MX}?.lockout?.[ticker];\n  return __lo === state.clock.quarter ? { ...__r2, revenueCash: 0, revenueNoncash: 0, costs: 0, ebt: -__r2.interest } : __r2;`,
  },
];

export const RULE_FILES = [...new Set(RULE_PATCHES.map((x) => x.file))];

type PatchFn = (path: string, src: string) => string | null;

function countOf(src: string, find: string): number {
  return src.split(find).length - 1;
}

export function makeRulesPatch(inner: PatchFn): PatchFn {
  return (path, src) => {
    const p = path.replace(/\\/g, "/");
    let out = inner(path, src);
    const mine = RULE_PATCHES.filter((x) => p.endsWith(x.file));
    if (!mine.length) return out;
    out ??= src;
    for (const x of mine) {
      const n = countOf(out, x.find);
      if (n !== 1) throw new Error(`mp-mayor rules patch: expected 1 match in ${x.file}, found ${n}: ${x.find.slice(0, 120)}`);
      out = out.split(x.find).join(x.replace);
    }
    return out;
  };
}

export function rulesPlugin(inner: PatchFn) {
  const f = makeRulesPatch(inner);
  return {
    name: "lien-mp-mayor-rules",
    setup(build: { onLoad(opts: { filter: RegExp }, cb: (args: { path: string }) => { contents: string; loader: "ts" } | undefined): void }) {
      build.onLoad({ filter: /packages[\\/](engine|ai|sim)[\\/]src[\\/].*\.ts$/ }, (args) => {
        const s = readFileSync(args.path, "utf8");
        const out = f(args.path, s);
        return out === null ? undefined : { contents: out, loader: "ts" };
      });
    },
  };
}
