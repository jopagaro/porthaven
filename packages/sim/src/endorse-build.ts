/**
 * Build the endorsement-parity harness: endorse-cli.ts bundled with the real engine and AI, plus
 * bundle-time rewrites of engine/src/modules/politics/mayoralty.ts and levers.ts (the engine
 * source is never edited). The output goes to the folder given as the first argument (never to
 * packages/sim/dist).
 *
 *   - the ed3 measurement tap: each Mayor election event carries how many ballots the Gazette's
 *     endorsement and the Crown Club decided (the vote with that lever's term removed differs);
 *   - rule options, read at run time from globalThis.__ENDV (absent: the shipped rules):
 *       enK    the endorsement reaches only enK at-large councillors, picked when it is pulled
 *       enPts  the endorsement's points (default ENDORSEMENT_POINTS)
 *       clK    the Crown Club reaches clK at-large councillors: the AI's own pick plus clK − 1 more
 *       clPts  the Club's points (default CLUB_POINTS)
 *       e5     the endorsement counts only with at-large councillors who do not already prefer
 *              another player (that player's score at the bar and strictly above the endorsee's)
 *   - the pick ("the chair's choice", __endPick): the AI's own Crown Club rule, applied to every
 *     sitting at-large councillor but the council's candidate: a councillor the points would turn
 *     into a vote for the chair first, then one already voting for him, then the nearest miss.
 * Fails if any rewrite misses.
 *
 * The engine and the AI are bundled from a snapshot of a git commit (default HEAD) written to
 * <outDir>/snap, not from the working tree: other work may be editing packages/ai while a round
 * runs, and every option must play against the same AI. The commit is written to <outDir>/snap/COMMIT.
 *
 *   node --experimental-strip-types packages/sim/src/endorse-build.ts <outDir> [commit]
 */
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = process.argv[2];
if (!outDir) throw new Error("usage: endorse-build.ts <outDir>");
const MAYORALTY = "engine/src/modules/politics/mayoralty.ts";
const LEVERS = "engine/src/modules/politics/levers.ts";

const HELPERS = `

// ---- endorse-build.ts: the rule options' helpers (harness only)
/** E5: does councillor c already prefer another player to the endorsee (endorsement left out)? */
export function __endPrefersOther(state: S, c: C, endorsee: SeatId): boolean {
  const bar = mayorVoteBar(polR(state).mood);
  const base = (s: SeatId) => {
    const frozen = c.ward !== null ? frozenWardShare(state, s, c.ward) : undefined;
    return disposition(state, c, s, frozen) + clubTerm(state, c, s);
  };
  const mine = base(endorsee);
  let other = -Infinity;
  for (const s of standingSeats(state)) if (s !== endorsee) other = Math.max(other, base(s));
  return other >= bar && other > mine + TIE_EPS;
}
/** The chair's pick of k at-large councillors for a lever worth pts (the AI's Crown Club rule). */
export function __endPick(state: S, seat: SeatId, pts: number, k: number, exclude: string[]): string[] {
  const p = polR(state);
  const bar = mayorVoteBar(p.mood);
  const standing = standingSeats(state);
  const npc = mayorOf(state)?.id ?? null;
  const rows: Array<{ id: string; gain: number }> = [];
  for (const c of p.councillors) {
    if (c.vacant || c.ward !== null || c.id === npc || exclude.includes(c.id)) continue;
    const mine = electionScore(state, c, seat);
    let rival = -Infinity;
    for (const s of standing) if (s !== seat) rival = Math.max(rival, electionScore(state, c, s));
    const voting = mine >= bar && mine > rival + TIE_EPS;
    const m = mine + pts;
    const flips = !voting && m >= bar && m > rival + TIE_EPS;
    rows.push({ id: c.id, gain: (flips ? 100 : 0) + Math.min(0, m - Math.max(bar, rival)) });
  }
  rows.sort((a, b) => b.gain - a.gain);
  return rows.slice(0, k).map((r) => r.id);
}
`;

const MAYORALTY_PATCHES: Array<[string, string]> = [
  // The endorsement term: points, reach (the picked councillors) and the E5 rule.
  [
    `return e && e.seat === seat && e.quarter === state.clock.quarter && c.ward === null ? ENDORSEMENT_POINTS : 0;`,
    `if (!(e && e.seat === seat && e.quarter === state.clock.quarter && c.ward === null)) return 0;
  const __V = (globalThis as any).__ENDV ?? {};
  const __cs = (e as any).councillors as string[] | undefined;
  if (__cs && !__cs.includes(c.id)) return 0;
  if (__V.e5 && __endPrefersOther(state, c, seat)) return 0;
  return __V.enPts ?? ENDORSEMENT_POINTS;`,
  ],
  // The Club term: points and reach.
  [
    `return k && k.seat === seat && k.councillor === c.id && k.quarter === state.clock.quarter ? CLUB_POINTS : 0;`,
    `if (!(k && k.seat === seat && k.quarter === state.clock.quarter)) return 0;
  const __cs = (k as any).councillors as string[] | undefined;
  return (__cs ? __cs.includes(c.id) : k.councillor === c.id) ? ((globalThis as any).__ENDV?.clPts ?? CLUB_POINTS) : 0;`,
  ],
  // The ed3 tap (ed3-build.ts), unchanged.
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
];

const LEVERS_PATCHES: Array<[string, string]> = [
  [`import { pgzChairAtQuarterStart, race, raceR, standingSeats } from "./mayoralty";`, `import { __endPick, pgzChairAtQuarterStart, race, raceR, standingSeats } from "./mayoralty";`],
  [
    `race(state).endorse = { seat, quarter: q };`,
    `{
        const __V = (globalThis as any).__ENDV ?? {};
        const __rec: any = { seat, quarter: q };
        if (__V.enK) __rec.councillors = __endPick(state, seat, __V.enPts ?? 5, __V.enK, []);
        race(state).endorse = __rec;
      }`,
  ],
  [
    `race(state).club = { councillor: a.councillor!, seat, quarter: q };`,
    `{
        const __V = (globalThis as any).__ENDV ?? {};
        const __rec: any = { councillor: a.councillor!, seat, quarter: q };
        if (__V.clK && __V.clK > 1) __rec.councillors = [a.councillor!, ...__endPick(state, seat, __V.clPts ?? 5, __V.clK - 1, [a.councillor!])];
        race(state).club = __rec;
      }`,
  ],
];

let applied = 0;
const plugin = {
  name: "endorse-patches",
  setup(b: { onLoad(o: { filter: RegExp }, cb: (a: { path: string }) => { contents: string; loader: "ts" } | undefined): void }) {
    b.onLoad({ filter: /(mayoralty|levers)\.ts$/ }, (a) => {
      const p = a.path.replace(/\\/g, "/");
      const list = p.endsWith(MAYORALTY) ? MAYORALTY_PATCHES : p.endsWith(LEVERS) ? LEVERS_PATCHES : null;
      if (!list) return undefined;
      let src = readFileSync(a.path, "utf8");
      for (const [from, to] of list) {
        const n = src.split(from).length - 1;
        if (n !== 1) throw new Error(`endorse patch: ${n} matches for ${JSON.stringify(from.slice(0, 60))} in ${p}`);
        src = src.replace(from, to);
        applied++;
      }
      if (p.endsWith(MAYORALTY)) src += HELPERS;
      return { contents: src, loader: "ts" };
    });
  },
};

// The snapshot: packages/ai, packages/engine and ed3-game.ts at the commit, this folder's endorse-cli.ts.
const repo = resolve(here, "..", "..", "..");
const commit = execFileSync("git", ["-C", repo, "rev-parse", process.argv[3] ?? "HEAD"], { encoding: "utf8" }).trim();
const snap = resolve(outDir, "snap");
if (!snap.endsWith("/snap")) throw new Error("bad snapshot path");
if (existsSync(snap)) rmSync(snap, { recursive: true });
mkdirSync(snap, { recursive: true });
const tar = execFileSync("git", ["-C", repo, "archive", commit, "packages/ai", "packages/engine", "packages/sim/src/ed3-game.ts", "tsconfig.base.json"], { maxBuffer: 1 << 30 });
execFileSync("tar", ["-x", "-C", snap], { input: tar });
copyFileSync(resolve(here, "endorse-cli.ts"), resolve(snap, "packages/sim/src/endorse-cli.ts"));
mkdirSync(resolve(snap, "node_modules/@lien"), { recursive: true });
symlinkSync("../../packages/engine", resolve(snap, "node_modules/@lien/engine"));
symlinkSync("../../packages/ai", resolve(snap, "node_modules/@lien/ai"));
writeFileSync(resolve(snap, "COMMIT"), commit + "\n");

const outfile = resolve(outDir, "endorse.mjs");
await build({
  entryPoints: [resolve(snap, "packages/sim/src/endorse-cli.ts")],
  nodePaths: [resolve(repo, "node_modules")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outfile,
  plugins: [plugin as never],
  logLevel: "warning",
});
const want = MAYORALTY_PATCHES.length + LEVERS_PATCHES.length;
if (applied !== want) throw new Error(`endorse build: ${applied} of ${want} patches applied`);
console.log(`[build] ${outfile} from commit ${commit.slice(0, 7)} with ${applied} rewrites of ${MAYORALTY} and ${LEVERS}`);
