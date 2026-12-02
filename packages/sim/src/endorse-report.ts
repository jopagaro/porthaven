/**
 * Tables for the endorsement-parity round. Reads the JSONL written by endorse.mjs (endorse-cli.ts)
 * and prints Markdown; a JSON summary goes to --json.
 *
 *   node --experimental-strip-types packages/sim/src/endorse-report.ts results.jsonl --json summary.json > tables.md
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { Ed3Result } from "./ed3-game";

const args = process.argv.slice(2);
const ji = args.indexOf("--json");
const jsonOut = ji >= 0 ? args[ji + 1]! : null;
const files = args.filter((a, i) => !a.startsWith("--") && (ji < 0 || i !== ji + 1));
const all: Ed3Result[] = [];
for (const f of files) for (const l of readFileSync(f, "utf8").split("\n")) if (l.trim()) all.push(JSON.parse(l) as Ed3Result);

const out: string[] = [];
const p = (s = "") => out.push(s);
const pct = (x: number) => (Number.isFinite(x) ? `${(100 * x).toFixed(1)}%` : "–");
const f0 = (x: number) => (Number.isFinite(x) ? x.toFixed(0) : "–");
const f2 = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : "–");
const quant = (a: number[], q: number) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))]!;
};
const med = (a: number[]) => quant(a, 0.5);
const MAYOR = new Set(["regular", "snap", "vacancy", "acclamation"]);
const isMayor = (r: Ed3Result) => MAYOR.has(r.ending.replace("?", ""));
const ORDER = ["SHIP", "E1", "E2", "E3", "E4", "E5", "E6", "E7", "E8", "E9", "E10", "E11"];
const good = all.filter((r) => !r.error);
const errs = all.filter((r) => r.error);
const variants = [...new Set(good.map((r) => r.job.variant))].filter((v) => !v.endsWith("R")).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
const sel = (v: string, seats?: number) => good.filter((r) => r.job.variant === v && (seats === undefined || r.job.labels.length === seats));

/** Lever-decided ballots for the endorsement and the Club, and the top lever's share. */
const decided = (rs: Ed3Result[]) => {
  let en = 0;
  let cl = 0;
  for (const r of rs) for (const e of r.elections) (en += e[5]), (cl += e[6]);
  return { en, cl, top: Math.max(en, cl) / Math.max(1, en + cl), topName: en >= cl ? "endorse" : "Club" };
};
/** Game-level bootstrap 95% interval of the endorsement's share (a fixed LCG, so it repeats). */
const bootEn = (rs: Ed3Result[]) => {
  const per = rs.map((r) => r.elections.reduce((a, e) => [a[0]! + e[5], a[1]! + e[6]], [0, 0]));
  let x = 12345;
  const rnd = () => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) / 2 ** 32);
  const sh: number[] = [];
  for (let b = 0; b < 1000; b++) {
    let en = 0;
    let cl = 0;
    for (let i = 0; i < per.length; i++) {
      const g = per[Math.floor(rnd() * per.length)]!;
      en += g[0]!;
      cl += g[1]!;
    }
    sh.push(en / Math.max(1, en + cl));
  }
  return [quant(sh, 0.025), quant(sh, 0.975)] as const;
};
/** Use rate in games where the chair was held (held at a quarter-end, or the lever was used). */
const useRate = (rs: Ed3Result[], L: string) => {
  const t = L.split(":")[0]!;
  let held = 0;
  let used = 0;
  let uses = 0;
  let cq = 0;
  for (const r of rs) {
    const u = r.leverLog.filter((x) => x[2] === L).length;
    const c = r.chairQ.reduce((a, s) => a + (s[t] ?? 0), 0);
    uses += u;
    cq += c;
    if (c > 0 || u > 0) {
      held++;
      if (u > 0) used++;
    }
  }
  return { held, used, rate: used / Math.max(1, held), perCQ: uses / Math.max(1, cq) };
};
/**
 * The PGZ chair-holder's win index: the seat that held the Gazette at the most quarter-ends, in
 * decided games (a player won) where some player held it. Index = wins / expected wins at a fair
 * share (1/n for the holder, (n−1)/n for the rest).
 */
const pgzIndex = (rs: Ed3Result[]) => {
  let hw = 0;
  let he = 0;
  let ow = 0;
  let oe = 0;
  let n = 0;
  for (const r of rs) {
    if (r.winner === null || r.winner < 0) continue;
    let h = -1;
    let hq = 0;
    r.chairQ.forEach((s, i) => {
      if ((s.PGZ ?? 0) > hq) (hq = s.PGZ!), (h = i);
    });
    if (h < 0) continue;
    const k = r.job.labels.length;
    n++;
    he += 1 / k;
    oe += (k - 1) / k;
    if (r.winner === h) hw++;
    else ow++;
  }
  return { games: n, holder: hw / Math.max(1e-9, he), others: ow / Math.max(1e-9, oe) };
};
/** Mayor wins whose winning election a lever carried (its ballots for the winner were pivotal to 7). */
const carried = (rs: Ed3Result[]) => {
  let en = 0;
  let cl = 0;
  let wins = 0;
  for (const r of rs) {
    if (!isMayor(r)) continue;
    const e = [...r.elections].reverse().find((x) => x[2] === "elected" && x[3] === r.winner);
    if (!e) continue;
    wins++;
    if (e[4] - e[7] < 7) en++;
    if (e[4] - e[8] < 7) cl++;
  }
  return { wins, en: en / Math.max(1, wins), cl: cl / Math.max(1, wins) };
};
const row = (rs: Ed3Result[]) => {
  const t = rs.map((r) => r.turns);
  const may = rs.filter(isMayor);
  const snap = may.filter((r) => r.ending.startsWith("snap")).length / Math.max(1, may.length);
  return {
    n: rs.length,
    d: decided(rs),
    en: useRate(rs, "PGZ:endorse"),
    cl: useRate(rs, "CHR:crownClub"),
    snap,
    med: med(t),
    p90: quant(t, 0.9),
    u120: rs.filter((r) => r.ending !== "unfinished" && r.turns < 120).length / Math.max(1, rs.length),
    mayor: may.length / Math.max(1, rs.length),
    ls: rs.filter((r) => r.ending === "lastSolvent").length / Math.max(1, rs.length),
    unf: rs.filter((r) => r.ending === "unfinished").length / Math.max(1, rs.length),
    pgz: pgzIndex(rs),
    car: carried(rs),
  };
};

const summary: Record<string, unknown> = {};
p(`# Endorsement parity: tables`);
p();
p(`Games read: ${all.length} (errors ${errs.length}). Shipped AI rivals at normal difficulty on the real engine, rules edition 3 as shipped, cap Q${Math.max(...all.map((r) => r.job.capQ ?? 60))}.`);
for (const e of errs.slice(0, 10)) p(`- error: ${e.job.variant} ${e.job.group} seed ${e.job.seed}: ${e.error}`);
p();
p(`## 1. Per option and seat count [measured; "carried" and the win index derived]`);
p();
p(`| Option | Seats | n | lever-decided ballots en / Club | top lever share | endorse used (games held) | Club used (games held) | snap share of Mayor wins | median / p90 turns | under 120 turns | Mayor / last solvent / unfinished | PGZ holder win index (others) | Mayor wins carried by endorse / Club |`);
p(`|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|---|---|`);
for (const v of variants) {
  const per: Record<string, unknown> = {};
  for (const seats of [4, 6, 0]) {
    const rs = seats ? sel(v, seats) : sel(v);
    if (!rs.length) continue;
    const x = row(rs);
    per[seats ? String(seats) : "pooled"] = x;
    const ci = seats ? "" : (() => {
      const [a, b] = bootEn(rs);
      return ` (en 95% CI ${pct(a)}–${pct(b)})`;
    })();
    p(
      `| ${v} | ${seats || "pooled"} | ${x.n} | ${x.d.en} / ${x.d.cl} | **${pct(x.d.top)}** ${x.d.topName}${ci} | ${pct(x.en.rate)} (${x.en.held}) | ${pct(x.cl.rate)} (${x.cl.held}) | ${pct(x.snap)} | ${f0(x.med)} / ${f0(x.p90)} | ${pct(x.u120)} | ${pct(x.mayor)} / ${pct(x.ls)} / ${pct(x.unf)} | ${f2(x.pgz.holder)} (${f2(x.pgz.others)}; ${x.pgz.games} games) | ${pct(x.car.en)} / ${pct(x.car.cl)} of ${x.car.wins} |`,
    );
  }
  summary[v] = per;
}
p();
p(`## 2. Paired against SHIP [measured]`);
p();
p(`| Option | Seats | pairs | same ending, winner and length | same winner | median paired turn change | Mayor wins SHIP → option |`);
p(`|---|--:|--:|--:|--:|--:|---|`);
for (const v of variants.filter((x) => x !== "SHIP"))
  for (const seats of [4, 6]) {
    const base = new Map(sel("SHIP", seats).map((r) => [r.job.seed, r]));
    const pairs = sel(v, seats)
      .map((r) => [base.get(r.job.seed), r] as const)
      .filter((x): x is readonly [Ed3Result, Ed3Result] => !!x[0]);
    if (!pairs.length) continue;
    const same = pairs.filter(([s, x]) => s.ending === x.ending && s.winner === x.winner && s.turns === x.turns).length;
    const sw = pairs.filter(([s, x]) => s.winner === x.winner).length;
    p(`| ${v} | ${seats} | ${pairs.length} | ${pct(same / pairs.length)} | ${pct(sw / pairs.length)} | ${f0(med(pairs.map(([s, x]) => x.turns - s.turns)))} | ${pairs.filter(([s]) => isMayor(s)).length} → ${pairs.filter(([, x]) => isMayor(x)).length} |`);
  }
p();
p(`## 3. Per pull [measured]`);
p();
p(`Ballots a lever decided per pull in an election quarter (the lever counts only at that quarter's election), and per 100 Mayor elections.`);
p();
p(`| Option | endorse pulls (election quarters) | ballots decided per endorse pull | Club pulls (election quarters) | ballots decided per Club pull | decided per 100 elections en / Club |`);
p(`|---|--:|--:|--:|--:|---|`);
for (const v of variants) {
  const rs = sel(v);
  let eu = 0;
  let cu = 0;
  let en = 0;
  let cl = 0;
  let el = 0;
  for (const r of rs) {
    const eq = new Set(r.elections.map((e) => e[0]));
    eu += r.leverLog.filter((x) => x[2] === "PGZ:endorse" && eq.has(x[0])).length;
    cu += r.leverLog.filter((x) => x[2] === "CHR:crownClub" && eq.has(x[0])).length;
    for (const e of r.elections) (en += e[5]), (cl += e[6]), el++;
  }
  p(`| ${v} | ${eu} | ${f2(en / Math.max(1, eu))} | ${cu} | ${f2(cl / Math.max(1, cu))} | ${f2((100 * en) / Math.max(1, el))} / ${f2((100 * cl) / Math.max(1, el))} |`);
}
p();
p(`## 4. Determinism [measured]`);
p();
for (const [rv, v] of [["SHIPR", "SHIP"], ["E1R", "E1"]] as const) {
  const rr = good.filter((r) => r.job.variant === rv);
  if (!rr.length) continue;
  const m = new Map(sel(v).map((r) => [`${r.job.group}|${r.job.seed}`, r]));
  const same = rr.filter((g) => {
    const x = m.get(`${g.job.group}|${g.job.seed}`);
    return x && x.turns === g.turns && x.actions === g.actions && x.ending === g.ending && x.winner === g.winner && JSON.stringify(x.elections) === JSON.stringify(g.elections);
  }).length;
  p(`- ${rv} (rerun of ${v}): ${same} of ${rr.length} games matched turns, actions, ending, winner and every election record.`);
  summary[`det_${rv}`] = [same, rr.length];
}
p();
process.stdout.write(out.join("\n") + "\n");
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(summary, null, 1));
