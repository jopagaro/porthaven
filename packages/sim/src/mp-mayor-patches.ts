/**
 * Sim-only instrumentation for the politics audit (mp-mayor-*), applied at bundle time on top of
 * the mp-sim chain (rescale → credit → paths → mp-sim). The engine sources on disk are NOT edited.
 *
 * These patches change no rule. Each one only calls an optional harness tap after a line that
 * moves a councillor's one-off "bonus" points, or before a councillor is replaced:
 *   globalThis.__MMb?.(source, seat, points, councillorId)   one-off disposition points by source
 *   globalThis.__MMrep?.(state, oldCouncillor, why)          a councillor about to be replaced
 * With no tap installed every patched line is the stock line. Each anchor must match exactly once.
 */
import { readFileSync } from "node:fs";

interface Patch {
  file: string;
  find: string;
  replace: string;
}

const G = "(globalThis as any)";

export const MAYOR_PATCHES: Patch[] = [
  // Antagonism at the sitting: −10 from every councillor who voted against a seat's stance.
  {
    file: "engine/src/modules/politics/motions.ts",
    find: "          c.bonus[s.id] = (c.bonus[s.id] ?? 0) - 10_000;",
    replace: `          c.bonus[s.id] = (c.bonus[s.id] ?? 0) - 10_000;\n          ${G}.__MMb?.(m.sponsor === s.id ? "antagSponsor" : st > 0 ? "antagFor" : "antagAgainst", s.id, -10, c.id, m.spec.kind);`,
  },
  // Censure: the sponsor takes −10 with the censured councillor.
  {
    file: "engine/src/modules/politics/motions.ts",
    find: "      if (m.sponsor) c.bonus[m.sponsor] = (c.bonus[m.sponsor] ?? 0) - 10_000;",
    replace: `      if (m.sponsor) { c.bonus[m.sponsor] = (c.bonus[m.sponsor] ?? 0) - 10_000; ${G}.__MMb?.("censure", m.sponsor, -10, c.id, "censure"); }`,
  },
  // A councillor about to be replaced (election defeat or by-election): investments in them are lost.
  {
    file: "engine/src/modules/politics/motions.ts",
    find: "  const old = p.councillors[i]!;",
    replace: `  const old = p.councillors[i]!;\n  ${G}.__MMrep?.(state, old, why);`,
  },
  // The winner's top campaign donor: +15.
  {
    file: "engine/src/modules/politics/index.ts",
    find: "    if (donor) c.bonus[donor] = (c.bonus[donor] ?? 0) + TOP_DONOR_BONUS * 1000;",
    replace: `    if (donor) { c.bonus[donor] = (c.bonus[donor] ?? 0) + TOP_DONOR_BONUS * 1000; ${G}.__MMb?.("topDonor", donor, TOP_DONOR_BONUS, c.id, "election"); }`,
  },
  // Favours (+5) and antagonism (−10) reported by other modules.
  {
    file: "engine/src/modules/politics/index.ts",
    find: '      c.bonus[seat] = (c.bonus[seat] ?? 0) + (a.type === "politics/favour" ? 5000 : -10000) * n;',
    replace: `      c.bonus[seat] = (c.bonus[seat] ?? 0) + (a.type === "politics/favour" ? 5000 : -10000) * n;\n      ${G}.__MMb?.(a.type === "politics/favour" ? "favour" : "antagModule", seat, (a.type === "politics/favour" ? 5 : -10) * n, c.id, "module");`,
  },
  // The Mayor's pardon costs −20 with the Mayor.
  {
    file: "engine/src/modules/politics/index.ts",
    find: "  mayor.bonus[seat] = (mayor.bonus[seat] ?? 0) - PARDON_INFLUENCE_COST * 1000;",
    replace: `  mayor.bonus[seat] = (mayor.bonus[seat] ?? 0) - PARDON_INFLUENCE_COST * 1000;\n  ${G}.__MMb?.("pardon", seat, -PARDON_INFLUENCE_COST, mayor.id, "pardon");`,
  },
  // Scandal 25 (the Gazette story): −10 with every Reformer.
  {
    file: "engine/src/modules/politics/reputation.ts",
    find: '        if (c.traits.includes("reformer")) c.bonus[seat] = (c.bonus[seat] ?? 0) + SCANDAL_STORY_REFORMER_DISPOSITION * 1000;',
    replace: `        if (c.traits.includes("reformer")) { c.bonus[seat] = (c.bonus[seat] ?? 0) + SCANDAL_STORY_REFORMER_DISPOSITION * 1000; ${G}.__MMb?.("scandalStory", seat, SCANDAL_STORY_REFORMER_DISPOSITION, c.id, "scandal25"); }`,
  },
];

export const MAYOR_FILES = [...new Set(MAYOR_PATCHES.map((x) => x.file))];

type PatchFn = (path: string, src: string) => string | null;

function countOf(src: string, find: string): number {
  return src.split(find).length - 1;
}

/** `m1` is the full mp-sim chain (rescale → credit → paths → mp-sim); these taps go last. */
export function makeMayorPatch(m1: PatchFn): PatchFn {
  return (path, src) => {
    const p = path.replace(/\\/g, "/");
    let out = m1(path, src);
    const mine = MAYOR_PATCHES.filter((x) => p.endsWith(x.file));
    if (!mine.length) return out;
    out ??= src;
    for (const x of mine) {
      const n = countOf(out, x.find);
      if (n !== 1) throw new Error(`mp-mayor patch: expected 1 match in ${x.file}, found ${n}: ${x.find.slice(0, 100)}`);
      out = out.split(x.find).join(x.replace);
    }
    return out;
  };
}

export function mayorPlugin(inner: PatchFn) {
  const f = makeMayorPatch(inner);
  return {
    name: "lien-mp-mayor-patches",
    setup(build: { onLoad(opts: { filter: RegExp }, cb: (args: { path: string }) => { contents: string; loader: "ts" } | undefined): void }) {
      build.onLoad({ filter: /packages[\\/](engine|ai|sim)[\\/]src[\\/].*\.ts$/ }, (args) => {
        const s = readFileSync(args.path, "utf8");
        const out = f(args.path, s);
        return out === null ? undefined : { contents: out, loader: "ts" };
      });
    },
  };
}
