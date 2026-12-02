/**
 * A copy of ed3-build.ts that bundles ed3-ai4-cli.ts (extra round-robin seeds) and writes the bundle
 * to a file of one's own (the first argument, else $ED3_OUT), so a tuning run never overwrites the
 * shared dist/ed3.mjs. The rewrites are the same:
 *
 *   node --experimental-strip-types packages/sim/src/ed3-ai4-build.ts /path/ed3-ai4.mjs
 *
 * Build dist/ed3.mjs: ed3-cli.ts bundled with the real engine and AI, plus bundle-time rewrites of
 * engine/src/modules/politics/mayoralty.ts (the engine source is never edited):
 *   - a measurement tap: each Mayor election event carries how many ballots the Gazette's
 *     endorsement and the Crown Club decided (the vote with that term removed differs);
 *   - the marathon variants, read at run time from globalThis.__ED3V (absent: the shipped rules):
 *       v1  no Motion of No Confidence before Q5;
 *       v2  No Confidence needs 4 councillors at +20 (not 3);
 *       v4  no player stands at the Q4 election (players first stand at Q8);
 *       ncFrom  no Motion of No Confidence before this quarter (v1 is ncFrom 5);
 *   - probes for the report's "smallest constant change" section (ht: Hard Times by phase; pullDiv:
 *     the divisor of mood's pull back to 60; endorse / club: the lever points), also run-time only.
 * Fails if any rewrite misses.
 *
 *   node --experimental-strip-types packages/sim/src/ed3-build.ts
 */
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(process.argv[2] ?? process.env.ED3_OUT ?? resolve(here, "..", "dist", "ed3-ai4.mjs"));
const FILE = "engine/src/modules/politics/mayoralty.ts";
const CRISES = "engine/src/modules/politics/crises.ts";

const PATCHES: Array<[string, string]> = [
  [
    `if (n < NO_CONFIDENCE_SEATS)`,
    `const __V = (globalThis as any).__ED3V ?? {};
  const __from = __V.ncFrom ?? (__V.v1 ? 5 : 0);
  if (state.clock.quarter < __from) return bad("POLITICS_LIMIT", \`no Motion of No Confidence before quarter \${__from}\`);
  if (n < (__V.v2 ? 4 : NO_CONFIDENCE_SEATS))`,
  ],
  [
    `reasons.push("under indictment");`,
    `reasons.push("under indictment");
      if ((globalThis as any).__ED3V?.v4 && q === 4) reasons.push("the first election is the council's own");`,
  ],
  [
    `const t = tallyMayorElection(state, kind, npc);`,
    `const t = tallyMayorElection(state, kind, npc);
  const __lv = { en: 0, cl: 0, enW: 0, clW: 0 };
  for (const c of p.councillors) {
    if (c.vacant || c.id === npc) continue;
    const vote = t.ballot[c.id];
    for (const which of ["en", "cl"] as const) {
      let best: SeatId | null = null;
      let bs = -Infinity;
      let second = -Infinity;
      for (const s of t.candidates) {
        const v = electionScore(state, c, s) - (which === "en" ? endorsementTerm(state, c, s) : clubTerm(state, c, s));
        if (v > bs) {
          second = bs;
          bs = v;
          best = s;
        } else if (v > second) second = v;
      }
      const alt = best !== null && bs >= t.bar && bs - second > TIE_EPS ? best : "council";
      if (alt !== vote) {
        __lv[which]++;
        if (vote === t.winner) __lv[which === "en" ? "enW" : "clW"]++;
      }
    }
  }`,
  ],
  [`ballot: { ...rec.ballot } }, scores });`, `ballot: { ...rec.ballot } }, scores, leverDecided: __lv } as any);`],
  // Probes for the "smallest constant change" section: endorsement and Crown Club points.
  [`? ENDORSEMENT_POINTS : 0`, `? ((globalThis as any).__ED3V?.endorse ?? ENDORSEMENT_POINTS) : 0`],
  [`? CLUB_POINTS : 0`, `? ((globalThis as any).__ED3V?.club ?? CLUB_POINTS) : 0`],
];
/** Probes on the mood rules: Hard Times by phase, and the divisor of the pull back to 60. */
const CRISES_PATCHES: Array<[string, string]> = [
  [`return HARD_TIMES[phase] ?? 0;`, `const __h = (globalThis as any).__ED3V?.ht;
  return (__h ? __h[phase] : HARD_TIMES[phase]) ?? 0;`],
  [`Math.round(Math.abs(d) / MOOD_PULL_DIVISOR)`, `Math.round(Math.abs(d) / ((globalThis as any).__ED3V?.pullDiv ?? MOOD_PULL_DIVISOR))`],
];

let applied = 0;
const plugin = {
  name: "ed3-patches",
  setup(b: { onLoad(o: { filter: RegExp }, cb: (a: { path: string }) => { contents: string; loader: "ts" } | undefined): void }) {
    b.onLoad({ filter: /(mayoralty|crises)\.ts$/ }, (a) => {
      const p = a.path.replace(/\\/g, "/");
      const list = p.endsWith(FILE) ? PATCHES : p.endsWith(CRISES) ? CRISES_PATCHES : null;
      if (!list) return undefined;
      let src = readFileSync(a.path, "utf8");
      for (const [from, to] of list) {
        const n = src.split(from).length - 1;
        if (n !== 1) throw new Error(`ed3 patch: ${n} matches for ${JSON.stringify(from.slice(0, 60))}`);
        src = src.replace(from, to);
        applied++;
      }
      return { contents: src, loader: "ts" };
    });
  },
};

await build({
  entryPoints: [resolve(here, "ed3-ai4-cli.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outfile: OUT,
  plugins: [plugin as never],
  logLevel: "warning",
});
const want = PATCHES.length + CRISES_PATCHES.length;
if (applied !== want) throw new Error(`ed3 build: ${applied} of ${want} patches applied`);
console.log(`[build] ${OUT} with ${applied} rewrites of ${FILE} and ${CRISES}`);
