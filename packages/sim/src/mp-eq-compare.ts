/**
 * Paired comparison of equities variants (mp-eq-cli dumps): only (seats, block) pairs that
 * every listed variant played are used.
 *   node --experimental-strip-types packages/sim/src/mp-eq-compare.ts a.json,b.json --variants E0,EB,...
 */
import { readFileSync } from "node:fs";

declare const process: { argv: string[]; stdout: { write(s: string): void } };
type CoQ = { p: number; f: number; d: number; e: number; eps4: number; pe: number; cash: number; n: number; muni: 0 | 1; held: number };
type MacroQ = { q: number; phase: string; baseBp: number; rf4: number; turns: number; active: number };
type G = { seats: number; labels: string[]; winner: string | null; error: string | null; unfinished: boolean; turns: number; list: Record<string, number>; macro: MacroQ[]; co: Record<string, CoQ[]>; seatQ: Array<Array<[number, number, number] | null>>; trades: Record<string, number>; bankruptQ: Record<string, number> };
type R = { variant: string; seats: number; block: number; rotation: number; g: G | null };

const files = (process.argv[2] ?? "").split(",");
const vi = process.argv.indexOf("--variants");
const vlist = process.argv[vi + 1]!.split(",");
const all: R[] = [];
for (const f of files) all.push(...(JSON.parse(readFileSync(f, "utf8")) as { results: R[] }).results);
const ok = all.filter((r) => r.g && !r.g.error && vlist.includes(r.variant));
const F = ["PTC", "PWW", "GLC", "FSI", "HSL", "MBP", "PGZ", "CHR"];
const CYC = ["PTC", "FSI", "HSL", "MBP", "PGZ", "CHR"];
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const sd = (a: number[]) => {
  const m = mean(a);
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / Math.max(1, a.length - 1));
};
const qt = (a: number[], p: number) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.round((s.length - 1) * p)]! : NaN;
};
const pct = (x: number, d = 0) => (Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : "—");
const f2 = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : "—");

function tr(g: G, t: string): { p: number[]; tr: number[]; d: number[] } {
  const c = g.co[t]!;
  const p = [g.list[t]!], T = [1], d = [0];
  for (const x of c) {
    T.push(T[T.length - 1]! * ((x.p + x.d) / p[p.length - 1]!));
    p.push(x.p);
    d.push(x.d);
  }
  return { p, tr: T, d };
}
const out: string[] = [];
for (const seats of [...new Set(ok.map((r) => r.seats))].sort()) {
  const keys = (v: string) => new Set(ok.filter((r) => r.variant === v && r.seats === seats).map((r) => `${r.block}`));
  const common = vlist.map(keys).reduce((a, b) => new Set([...a].filter((x) => b.has(x))));
  out.push(`### ${seats} seats — ${common.size} paired seed blocks (${common.size * 7} games per variant)`);
  out.push("");
  out.push("| Variant | Q p50 (p90) | turns p50 | EW 4q TR mean / median | 4q TR sd | P(4q beats bonds) | 4q TR entered in boom / contraction / bust | ann. σ cyclicals / utilities | div yield / yr | basket TR at turn 200: median [p10–p90], P(<1) | entry Q8, hold 4: median | cyc. P/E p10–p90 | seat eq ÷ gross | wins: Ashgrove / Corran / Marchetti / Vell |");
  out.push("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const v of vlist) {
    const gs = ok.filter((r) => r.variant === v && r.seats === seats && common.has(`${r.block}`)).map((r) => r.g!);
    const Q = gs.map((g) => g.macro.length), T = gs.map((g) => g.turns);
    const four: Array<[number, number, string]> = [];
    const qc: number[] = [], qu: number[] = [], dy: number[] = [], pes: number[] = [];
    const at200: number[] = [], e8: number[] = [];
    for (const g of gs) {
      const S = Object.fromEntries(F.map((t) => [t, tr(g, t)]));
      const L = g.macro.length;
      for (let k = 1; k + 4 <= L; k++) {
        const m = mean(F.map((t) => S[t]!.tr[k + 4]! / S[t]!.tr[k]!));
        let b = 1;
        for (let i = k; i < k + 4; i++) b *= 1 + g.macro[i - 1]!.rf4 / 40000;
        four.push([m, b, g.macro[k - 1]!.phase]);
      }
      for (const t of F) {
        const s = S[t]!;
        for (let i = 1; i < s.p.length; i++) {
          if (g.co[t]![i - 1]!.muni) break;
          const r = Math.log((s.p[i]! + s.d[i]!) / s.p[i - 1]!);
          (CYC.includes(t) ? qc : qu).push(r);
          dy.push(s.d[i]! / s.p[i - 1]!);
          if (CYC.includes(t)) pes.push(g.co[t]![i - 1]!.pe);
        }
      }
      let h = g.macro.findIndex((m) => m.turns >= 200) + 1;
      if (h <= 0) h = L;
      if (h >= 4) at200.push(mean(F.map((t) => S[t]!.tr[h]!)));
      if (L >= 12) e8.push(mean(F.map((t) => S[t]!.tr[12]! / S[t]!.tr[8]!)));
    }
    const ph = (p: string) => f2(mean(four.filter((x) => x[2] === p).map((x) => x[0])));
    const eqs: number[] = [];
    for (const g of gs) for (const row of g.seatQ) for (const x of row) if (x && x[0] + x[2] > 0) eqs.push(x[1] / (x[0] + x[2]));
    const wins = (l: string) => gs.filter((g) => g.winner === l).length;
    out.push(
      `| ${v} | ${qt(Q, 0.5)} (${qt(Q, 0.9)}) | ${qt(T, 0.5)} | ${f2(mean(four.map((x) => x[0])))} / ${f2(qt(four.map((x) => x[0]), 0.5))} | ${f2(sd(four.map((x) => x[0])))} | ${pct(four.filter((x) => x[0] > x[1]).length / four.length)} | ${ph("boom")} / ${ph("contraction")} / ${ph("bust")} | ${pct(2 * sd(qc))} / ${pct(2 * sd(qu))} | ${pct(4 * mean(dy), 1)} | ${f2(qt(at200, 0.5))} [${f2(qt(at200, 0.1))}–${f2(qt(at200, 0.9))}], ${pct(at200.filter((x) => x < 1).length / at200.length)} | ${f2(qt(e8, 0.5))} | ${qt(pes, 0.1).toFixed(1)}–${qt(pes, 0.9).toFixed(1)} | ${pct(mean(eqs))} | ${wins("ashgrove")} / ${wins("corran")} / ${wins("marchetti")} / ${wins("vell")} |`,
    );
  }
  out.push("");
}
process.stdout.write(out.join("\n") + "\n");
