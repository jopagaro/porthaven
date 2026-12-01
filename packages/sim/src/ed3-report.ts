/**
 * Tables for the edition-3 simulation round. Reads the JSONL written by dist/ed3.mjs and prints
 * Markdown (every figure is computed from the games read: [measured] counts and shares, [derived]
 * where a classification or ratio is inferred). A JSON summary goes to --json.
 *
 *   node --experimental-strip-types packages/sim/src/ed3-report.ts main.jsonl extra.jsonl --json summary.json > tables.md
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { Ed3Result } from "./ed3-game";

type Num = Record<string, number>;
const args = process.argv.slice(2);
const ji = args.indexOf("--json");
const jsonOut = ji >= 0 ? args[ji + 1]! : null;
const files = args.filter((a, i) => !a.startsWith("--") && (ji < 0 || i !== ji + 1));
const all: Ed3Result[] = [];
for (const f of files) for (const l of readFileSync(f, "utf8").split("\n")) if (l.trim()) all.push(JSON.parse(l) as Ed3Result);

const out: string[] = [];
const p = (s = "") => out.push(s);
const summary: Record<string, unknown> = {};
const pct = (x: number) => (Number.isFinite(x) ? `${(100 * x).toFixed(1)}%` : "–");
const f0 = (x: number) => (Number.isFinite(x) ? x.toFixed(0) : "–");
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : "–");
const f2 = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : "–");
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const quant = (a: number[], q: number) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))]!;
};
const med = (a: number[]) => quant(a, 0.5);
const add = (o: Num, k: string, n = 1) => (o[k] = (o[k] ?? 0) + n);
const share = (a: Ed3Result[], f: (r: Ed3Result) => boolean) => a.filter(f).length / Math.max(1, a.length);
const MAYOR = new Set(["regular", "snap", "vacancy", "acclamation"]);
const isMayor = (r: Ed3Result) => MAYOR.has(r.ending.replace("?", ""));
/** Riots: with the events module in play a riot comes as the events disaster "riot" (politics/riot only without it). */
const riots = (r: Ed3Result) => (r.ev.riot ?? 0) + (r.ev["disaster:riot"] ?? 0);
const fl = (c: number) => `ƒ${Math.round(c / 100).toLocaleString("en-GB")}`;

const ok = (b: boolean) => (b ? "PASS" : "FAIL");
const variants = [...new Set(all.map((r) => r.job.variant))].filter((v) => v !== "SHIPB").sort((a, b) => (a === "SHIP" ? -1 : b === "SHIP" ? 1 : a < b ? -1 : 1));
const good = all.filter((r) => !r.error);
const errs = all.filter((r) => r.error);
const rot = (v: string, seats?: number) => good.filter((r) => r.job.variant === v && r.job.group.startsWith("rot") && (seats === undefined || r.job.labels.length === seats));
const capQ = Math.max(...all.map((r) => r.job.capQ ?? 60));

p(`# Edition-3 simulation round: tables`);
p();
p(`Games read: ${all.length} (errors ${errs.length}) from ${files.length} file(s); cap Q${capQ}. Shipped AI rivals at normal difficulty on the real engine.`);
for (const e of errs.slice(0, 10)) p(`- error: ${e.job.variant} ${e.job.group} seed ${e.job.seed}: ${e.error}`);
p();

// ------------------------------------------------------------------ 1. endings and length
p(`## 1. Endings and length per variant [measured]`);
p();
p(`| Variant | Seats | n | over before Q5 | finished < 120 turns | median turns | p90 turns | median Q | Mayor | of which regular / snap / vacancy / acclam. | last solvent | unfinished at Q${capQ} | snap share of Mayor wins | NC tabled / passed per game | first NC vote (median Q) |`);
p(`|---|--:|--:|--:|--:|--:|--:|--:|--:|---|--:|--:|--:|---|--:|`);
const endT: Record<string, unknown> = {};
for (const v of variants)
  for (const seats of [4, 6]) {
    const rs = rot(v, seats);
    if (!rs.length) continue;
    const fin = rs.filter((r) => r.ending !== "unfinished");
    const early5 = share(rs, (r) => r.ending !== "unfinished" && r.quarter < 5);
    const e120 = share(rs, (r) => r.ending !== "unfinished" && r.turns < 120);
    const t = rs.map((r) => r.turns);
    const may = rs.filter(isMayor);
    const kinds: Num = {};
    for (const r of may) add(kinds, r.ending.replace("?", ""));
    const snapShare = (kinds.snap ?? 0) / Math.max(1, may.length);
    const ncT = mean(rs.map((r) => r.ncTabled.length));
    const ncP = mean(rs.map((r) => r.ncVotes.filter((x) => x[1]).length));
    const firstNc = rs.map((r) => (r.ncVotes.length ? r.ncVotes[0]![0] : NaN)).filter(Number.isFinite);
    endT[`${v}/${seats}`] = { n: rs.length, early5, e120, med: med(t), p90: quant(t, 0.9), mayor: may.length / rs.length, kinds, lastSolvent: share(rs, (r) => r.ending === "lastSolvent"), unfinished: share(rs, (r) => r.ending === "unfinished"), snapShare, finished: fin.length };
    p(
      `| ${v} | ${seats} | ${rs.length} | ${pct(early5)} | ${pct(e120)} | ${f0(med(t))} | ${f0(quant(t, 0.9))} | ${f0(med(rs.map((r) => r.quarter)))} | ${pct(may.length / rs.length)} | ${kinds.regular ?? 0} / ${kinds.snap ?? 0} / ${kinds.vacancy ?? 0} / ${kinds.acclamation ?? 0} | ${pct(share(rs, (r) => r.ending === "lastSolvent"))} | ${pct(share(rs, (r) => r.ending === "unfinished"))} | ${pct(snapShare)} | ${f2(ncT)} / ${f2(ncP)} | ${f0(med(firstNc))} |`,
    );
  }
summary.endings = endT;
p();
p(`Turn counts include unfinished games at the Q${capQ} cap. "Over before Q5": the game ended at a quarter-end of Q1–Q4.`);
p();

// Paired comparison against SHIP.
p(`### 1a. Paired seeds against SHIP [measured]`);
p();
p(`| Variant | Seats | pairs | SHIP early (<Q5) → variant early | early knockouts removed / added | same ending & winner | median turn change (paired) | early snap in SHIP (<Q5) still early |`);
p(`|---|--:|--:|---|---|--:|--:|--:|`);
for (const v of variants.filter((x) => x !== "SHIP"))
  for (const seats of [4, 6]) {
    const base = new Map(rot("SHIP", seats).map((r) => [`${r.job.group}|${r.job.seed}`, r]));
    const pairs = rot(v, seats)
      .map((r) => [base.get(`${r.job.group}|${r.job.seed}`), r] as const)
      .filter((x): x is readonly [Ed3Result, Ed3Result] => !!x[0]);
    if (!pairs.length) continue;
    const early = (r: Ed3Result) => r.ending !== "unfinished" && r.quarter < 5;
    const a = pairs.filter(([s]) => early(s)).length;
    const b = pairs.filter(([, x]) => early(x)).length;
    const removed = pairs.filter(([s, x]) => early(s) && !early(x)).length;
    const added = pairs.filter(([s, x]) => !early(s) && early(x)).length;
    const same = pairs.filter(([s, x]) => s.ending === x.ending && s.winner === x.winner && s.turns === x.turns).length;
    const dt = pairs.map(([s, x]) => x.turns - s.turns);
    const es = pairs.filter(([s]) => early(s) && s.ending.startsWith("snap"));
    p(`| ${v} | ${seats} | ${pairs.length} | ${a} → ${b} | ${removed} / ${added} | ${pct(same / pairs.length)} | ${f0(med(dt))} | ${es.filter(([, x]) => early(x)).length} of ${es.length} |`);
  }
p();

// No Confidence through the game.
p(`### 1c. No Confidence through the game [measured]`);
p();
p(`Per 100 games that reached the window (the game was still on at its first quarter).`);
p();
p(`| Variant | Seats | NC votes Q1–4 | passed | NC votes Q5–11 | passed | NC votes Q12+ | passed | snap wins Q1–4 / Q5–11 / Q12+ (per 100 games) |`);
p(`|---|--:|--:|--:|--:|--:|--:|--:|---|`);
for (const v of variants)
  for (const seats of [4, 6]) {
    const rs = rot(v, seats);
    if (!rs.length) continue;
    const win = (lo: number, hi: number) => {
      const g = rs.filter((r) => r.quarter >= lo);
      const votes = g.flatMap((r) => r.ncVotes.filter((x) => x[0] >= lo && x[0] <= hi));
      const snaps = rs.filter((r) => r.ending.startsWith("snap") && r.quarter >= lo && r.quarter <= hi).length;
      return [(100 * votes.length) / Math.max(1, g.length), (100 * votes.filter((x) => x[1]).length) / Math.max(1, g.length), (100 * snaps) / Math.max(1, rs.length)] as const;
    };
    const a = win(1, 4);
    const b = win(5, 11);
    const c = win(12, 999);
    p(`| ${v} | ${seats} | ${f0(a[0])} | ${f0(a[1])} | ${f0(b[0])} | ${f0(b[1])} | ${f0(c[0])} | ${f0(c[1])} | ${f1(a[2])} / ${f1(b[2])} / ${f1(c[2])} |`);
  }
p();

// Mood and riots per variant.
p(`### 1b. Mood and riots per variant [measured]`);
p();
p(`| Variant | Seats | games reaching Q12 | of those, a quarter-end < 35 (any time) | of those, < 35 by Q12 | riots: share of games | riots per game | median mood at Q12 | quarter-ends < 20 |`);
p(`|---|--:|--:|--:|--:|--:|--:|--:|--:|`);
for (const v of variants)
  for (const seats of [4, 6]) {
    const rs = rot(v, seats);
    if (!rs.length) continue;
    const q12 = rs.filter((r) => r.moodQ.length >= 12);
    const moods = rs.flatMap((r) => r.moodQ);
    p(
      `| ${v} | ${seats} | ${q12.length} | ${pct(share(q12, (r) => r.moodQ.some((m) => m < 35)))} | ${pct(share(q12, (r) => r.moodQ.slice(0, 12).some((m) => m < 35)))} | ${pct(share(rs, (r) => riots(r) > 0))} | ${f2(mean(rs.map(riots)))} | ${f0(med(q12.map((r) => r.moodQ[11]!)))} | ${pct(moods.filter((m) => m < 20).length / Math.max(1, moods.length))} |`,
    );
  }
p();

// ------------------------------------------------------------------ 2. Acceptance rows
p(`## 2. Acceptance rows A1–A13 per variant (rivals rotated, 4 and 6 seats pooled unless stated) [measured]`);
p();
p(`A1, A2, A4, A5 and A7 are reported only (the designer intends long games and accepts that the richest takes the office). A9 uses the round robin (rr4) and A10 the Brask–Ashgrove head-to-head, SHIP only.`);
p();
p(`| Variant | A1 len 4 (med/p90; report) | A2 len 6 (report) | A3 finished < 120 turns ≤ 10% | A4 unfinished (report) | A5 Mayor / last solvent (report) | A6 snap share ≥ 15% | A7 richest wins (report) | A8 Q8-richest wins ≤ 70% | A11 levers | A12 dark | A13 riots ≤ 25%, < 20 ≤ 5% |`);
p(`|---|---|---|---|---|---|---|---|---|---|---|---|`);
const STATED: Num = { strike: 0.25, arson: 0.35, police: 0.15 };
const LEVERS = ["PGZ:endorse", "PGZ:slant", "PGZ:story", "PWW:deferUpkeep", "GLC:deferUpkeep", "PTC:freeFares", "FSI:lockOut", "FSI:settleStrike", "HSL:lockOut", "HSL:settleStrike", "MBP:underwrite", "CHR:crownClub"];
const leverStats = (rs: Ed3Result[]) => {
  const rows: Array<{ L: string; uses: number; per100: number; chairQ: number; perCQ: number; gamesHeld: number; gamesUsed: number; share: number }> = [];
  for (const L of LEVERS) {
    const t = L.split(":")[0]!;
    let uses = 0;
    let cq = 0;
    let gh = 0;
    let gu = 0;
    for (const r of rs) {
      const u = r.leverLog.filter((x) => x[2] === L).length;
      uses += u;
      const c = r.chairQ.reduce((a, s) => a + (s[t] ?? 0), 0);
      cq += c;
      if (c > 0 || u > 0) {
        gh++;
        if (u > 0) gu++;
      }
    }
    rows.push({ L, uses, per100: (100 * uses) / Math.max(1, rs.length), chairQ: cq, perCQ: uses / Math.max(1, cq), gamesHeld: gh, gamesUsed: gu, share: gu / Math.max(1, gh) });
  }
  const el = rs.flatMap((r) => r.elections);
  const en = el.reduce((a, e) => a + e[5], 0);
  const cl = el.reduce((a, e) => a + e[6], 0);
  return { rows, en, cl, enW: el.reduce((a, e) => a + e[7], 0), clW: el.reduce((a, e) => a + e[8], 0), elections: el.length };
};
const darkStats = (rs: Ed3Result[]) =>
  ["strike", "arson", "police"].map((tool) => {
    const lg = rs.flatMap((r) => r.darkLog.filter((x) => x[2] === tool));
    return { tool, uses: lg.length, per100: (100 * lg.length) / Math.max(1, rs.length), games: share(rs, (r) => r.darkLog.some((x) => x[2] === tool)), exposed: lg.filter((x) => x[3]).length, rate: lg.filter((x) => x[3]).length / Math.max(1, lg.length) };
  });
const acc: Record<string, unknown> = {};
for (const v of variants) {
  const rs = rot(v);
  const r4 = rot(v, 4);
  const r6 = rot(v, 6);
  const t4 = r4.map((r) => r.turns);
  const t6 = r6.map((r) => r.turns);
  const early = share(rs, (r) => r.ending !== "unfinished" && r.turns < 120);
  const unf = share(rs, (r) => r.ending === "unfinished");
  const may = rs.filter(isMayor);
  const ls = share(rs, (r) => r.ending === "lastSolvent");
  const snap = may.filter((r) => r.ending.startsWith("snap")).length / Math.max(1, may.length);
  const rich = may.filter((r) => r.winnerRichest).length / Math.max(1, may.length);
  const q8 = rs.filter((r) => r.winner !== null && r.winner >= 0 && r.richestAtQ8 !== null);
  const q8w = q8.filter((r) => r.winner === r.richestAtQ8).length / Math.max(1, q8.length);
  const ls_ = leverStats(rs);
  const lowL = ls_.rows.filter((x) => x.gamesHeld > 0 && x.share < 0.05).map((x) => `${x.L} ${pct(x.share)}`);
  const topL = Math.max(ls_.en, ls_.cl) / Math.max(1, ls_.en + ls_.cl);
  const a11 = `${ok(lowL.length === 0 && topL <= 0.5)} top lever ${pct(topL)} of ${ls_.en + ls_.cl} lever-decided ballots${lowL.length ? "; under 5% of chair-games: " + lowL.join(", ") : ""}`;
  const ds = darkStats(rs);
  const badD = ds.flatMap((d) => [...(d.games < 0.05 ? [`${d.tool} in ${pct(d.games)} of games`] : []), ...(d.uses >= 20 && Math.abs(d.rate - STATED[d.tool]!) > 0.05 ? [`${d.tool} exposed ${pct(d.rate)}`] : [])]);
  const a12 = `${ok(badD.length === 0)} ${ds.map((d) => `${d.tool} ${pct(d.games)} of games, exposed ${pct(d.rate)} (${d.uses})`).join("; ")}`;
  const riot = share(rs, (r) => riots(r) > 0);
  const moods = rs.flatMap((r) => r.moodQ);
  const b20 = moods.filter((m) => m < 20).length / Math.max(1, moods.length);
  acc[v] = { a1: [med(t4), quant(t4, 0.9)], a2: [med(t6), quant(t6, 0.9)], a3: early, a4: unf, a5: [may.length / Math.max(1, rs.length), ls], a6: snap, a7: rich, a8: q8w, a11: { top: topL, low: lowL }, a12: ds, a13: [riot, b20] };
  p(
    `| ${v} | ${f0(med(t4))}/${f0(quant(t4, 0.9))} (was 170–230 / ≤260) | ${f0(med(t6))}/${f0(quant(t6, 0.9))} (was ≤240 / ≤300) | ${ok(early <= 0.1)} ${pct(early)} | ${pct(unf)} | ${pct(may.length / Math.max(1, rs.length))} / ${pct(ls)} | ${ok(snap >= 0.15)} ${pct(snap)} | ${pct(rich)} | ${ok(q8w <= 0.7)} ${pct(q8w)} (${q8.length}) | ${a11} | ${a12} | ${ok(riot <= 0.25 && b20 <= 0.05)} riot ${pct(riot)}, <20 ${pct(b20)} |`,
  );
}
summary.acceptance = acc;
p();

// A9 and A10 (SHIP only).
const rr = good.filter((r) => r.job.group === "rr4");
if (rr.length) {
  const games: Num = {};
  const wins: Num = {};
  let dec = 0;
  for (const r of rr) {
    for (const l of r.job.labels) add(games, l);
    if (r.winner !== null && r.winner >= 0) {
      dec++;
      add(wins, r.job.labels[r.winner]!);
    }
  }
  const idx = Object.keys(games)
    .sort()
    .map((l) => [l, ((wins[l] ?? 0) / games[l]!) * 4 * (rr.length / Math.max(1, dec))] as const);
  const inBand = idx.filter(([, x]) => x >= 0.7 && x <= 1.4).length;
  p(`**A9 balance (rr4, ${rr.length} games, ${dec} decided)** [measured]: ${ok(inBand >= 4 && Math.max(...idx.map((x) => x[1])) <= 1.8)} ${inBand}/7 in 0.7–1.4, top ${f2(Math.max(...idx.map((x) => x[1])))}. Win index (1.00 = fair share of decided games): ${idx.map(([l, x]) => `${l} ${f2(x)}`).join(", ")}.`);
  summary.a9 = Object.fromEntries(idx);
  p();
}
const hb = good.filter((r) => r.job.group === "h2h");
if (hb.length) {
  let bw = 0;
  let dec = 0;
  for (const r of hb) if (r.winner !== null && r.winner >= 0) (dec++, r.job.labels[r.winner] === "brask" && bw++);
  p(`**A10 boss–land (Brask ×2 v Ashgrove ×2, ${hb.length} games, ${dec} decided)** [measured]: ${ok(bw / Math.max(1, dec) >= 0.4 && bw / Math.max(1, dec) <= 0.6)} Brask seats won ${pct(bw / Math.max(1, dec))}.`);
  summary.a10 = bw / Math.max(1, dec);
  p();
}

// ------------------------------------------------------------------ 3. Mood and crises (SHIP)
for (const v of variants.filter((x) => x === "SHIP")) {
  p(`## 3. Mood and crises, ${v} [measured]`);
  p();
  p(`| Seats | games | strikes / game | strikes run to end, landlord blamed / game (SHIPB tap) | utility outages / game | deferred-upkeep outages / game | fires (harbour fire, gas explosion) / game | riots / game | crime waves / game | crisis cards per seat-game | cards by kind (per game) |`);
  p(`|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|`);
  for (const seats of [4, 6]) {
    const rs = rot(v, seats);
    if (!rs.length) continue;
    const pg = (k: string) => f2(mean(rs.map((r) => r.ev[k] ?? 0)));
    const fires = mean(rs.map((r) => (r.ev["disaster:harbourFire"] ?? 0) + (r.ev["disaster:gasExplosion"] ?? 0)));
    const ck: Num = {};
    for (const r of rs) for (const [k, n] of Object.entries(r.cardKinds)) add(ck, k, n);
    p(
      `| ${seats} | ${rs.length} | ${pg("strike")} | ${(() => { const b = good.filter((g) => g.job.variant === "SHIPB" && g.job.group.startsWith("rot") && g.job.labels.length === seats); return b.length ? f2(mean(b.map((g) => g.ev.strikeRan ?? 0))) : "not tapped"; })()} | ${pg("outage")} | ${pg("wardOutage")} | ${f2(fires)} | ${f2(mean(rs.map(riots)))} | ${pg("crimeWave")} | ${f2(mean(rs.flatMap((r) => r.cards)))} | ${Object.entries(ck)
        .sort()
        .map(([k, n]) => `${k} ${f2(n / rs.length)}`)
        .join(", ")} |`,
    );
  }
  p();
  p(`| Seats | automatic motions tabled / game (by kind) | adopted | passed | Relief Bills tabled / passed / refused per 100 games | Relief paid per 100 games |`);
  p(`|--:|---|---|---|---|--:|`);
  for (const seats of [4, 6]) {
    const rs = rot(v, seats);
    if (!rs.length) continue;
    const sum = (k: "autoTabled" | "autoAdopted" | "autoPassed") => {
      const o: Num = {};
      for (const r of rs) for (const [a, n] of Object.entries(r[k])) add(o, a, n);
      const tot = Object.values(o).reduce((a, b) => a + b, 0);
      return `${f2(tot / rs.length)} (${Object.entries(o)
        .sort()
        .map(([a, n]) => `${a} ${n}`)
        .join(", ")})`;
    };
    const rb = rs.reduce((a, r) => a + (r.autoTabled.reliefBill ?? 0), 0);
    p(`| ${seats} | ${sum("autoTabled")} | ${sum("autoAdopted")} | ${sum("autoPassed")} | ${f1((100 * rb) / rs.length)} / ${f1((100 * rs.reduce((a, r) => a + (r.ev.reliefPassed ?? 0), 0)) / rs.length)} / ${f1((100 * rs.reduce((a, r) => a + (r.ev.reliefRefused ?? 0), 0)) / rs.length)} | ${f1((100 * rs.reduce((a, r) => a + (r.ev.reliefPaid ?? 0), 0)) / rs.length)} |`);
  }
  p();
  // Mood by the hidden phase [derived].
  const byPhase: Record<string, number[]> = {};
  const qCount: Num = {};
  for (const r of rot(v)) r.phaseQ.forEach((ph, i) => (byPhase[ph] ??= []).push(r.moodQ[i]!) && add(qCount, ph));
  const qTot = Object.values(qCount).reduce((a, b) => a + b, 0);
  p(`Mood at quarter-ends by the (hidden) phase in force after the step [derived]: ${Object.entries(byPhase)
    .sort()
    .map(([ph, m]) => `${ph} median ${f0(med(m))} (${pct(m.length / qTot)} of quarter-ends)`)
    .join("; ")}.`);
  const qm: string[] = [];
  for (const q of [1, 2, 4, 8, 12, 16, 20, 24, 32, 40]) {
    const m = rot(v).filter((r) => r.moodQ.length >= q).map((r) => r.moodQ[q - 1]!);
    if (m.length) qm.push(`Q${q} ${f0(quant(m, 0.1))}/${f0(med(m))}/${f0(quant(m, 0.9))} (n ${m.length})`);
  }
  p();
  p(`Mood p10/median/p90 by quarter [measured]: ${qm.join("; ")}.`);
  p();
}

// ------------------------------------------------------------------ 4. Levers (SHIP)
for (const v of variants.filter((x) => x === "SHIP")) {
  const rs = rot(v);
  const ls_ = leverStats(rs);
  p(`## 4. The chairs' levers, ${v} (${rs.length} games) [measured]`);
  p();
  p(`| Lever | uses | per 100 games | chair-quarters held by a player | uses per chair-quarter | games chair held | games used | used in share of games where held (target ≥ 5%) |`);
  p(`|---|--:|--:|--:|--:|--:|--:|--:|`);
  for (const x of ls_.rows) p(`| ${x.L} | ${x.uses} | ${f1(x.per100)} | ${x.chairQ} | ${f2(x.perCQ)} | ${x.gamesHeld} | ${x.gamesUsed} | ${pct(x.share)} |`);
  p();
  p(`Ballots at Mayor elections decided by a lever (the vote with the lever's term removed differs) [measured]: endorsement ${ls_.en} (${ls_.enW} of them for the winner), Crown Club ${ls_.cl} (${ls_.clW} for the winner), over ${ls_.elections} elections. Top lever's share of lever-decided ballots: ${pct(Math.max(ls_.en, ls_.cl) / Math.max(1, ls_.en + ls_.cl))} (target ≤ 50%).`);
  const decidedWin = rs.filter((r) => r.elections.some((e) => e[2] === "elected" && e[4] - Math.max(e[7], e[8]) < 7 && (e[7] > 0 || e[8] > 0))).length;
  p();
  p(`Elections won where a lever supplied the 7th vote [derived]: ${decidedWin} of ${rs.filter((r) => r.elections.some((e) => e[2] === "elected")).length} won elections.`);
  p();
  summary.levers = ls_;
}

// ------------------------------------------------------------------ 5. Dark tools
p(`## 5. The telephone (dark tools) [measured]`);
p();
p(`| Variant | Tool | uses | per 100 games | share of games used | exposed | exposure rate | stated |`);
p(`|---|---|--:|--:|--:|--:|--:|--:|`);
for (const v of variants) {
  const rs = rot(v);
  for (const d of darkStats(rs)) p(`| ${v} | ${d.tool} | ${d.uses} | ${f1(d.per100)} | ${pct(d.games)} | ${d.exposed} | ${pct(d.rate)} | ${pct(STATED[d.tool]!)} |`);
}
p();
p(`| Variant | Investigations opened / game | Investigation votes passed / failed per game | upheld (audit) / cleared per game | indictments / game |`);
p(`|---|--:|--:|--:|--:|`);
for (const v of variants) {
  const rs = rot(v);
  const pg = (k: string) => f2(mean(rs.map((r) => r.ev[k] ?? 0)));
  p(`| ${v} | ${pg("investigation")} | ${pg("investigationVotePassed")} / ${pg("investigationVoteFailed")} | ${pg("invUpheld")} / ${pg("invCleared")} | ${pg("indicted")} |`);
}
p();

// ------------------------------------------------------------------ 6. Economy (SHIP)
for (const v of variants.filter((x) => x === "SHIP")) {
  p(`## 6. The economy, ${v} [measured]`);
  p();
  const rs = rot(v);
  const tick = [...new Set(rs.flatMap((r) => Object.keys(r.prices)))].sort();
  p(`| Ticker | median first price | median at Q4 | median at Q12 (games reaching it) | median at game end |`);
  p(`|---|--:|--:|--:|--:|`);
  for (const t of tick) {
    const a = rs.filter((r) => r.prices[t]).map((r) => r.prices[t]!);
    const q12 = rs.filter((r) => r.prices[t] && r.moodQ.length >= 12).map((r) => r.prices[t]![2]);
    p(`| ${t} | ${fl(med(a.map((x) => x[0])))} | ${fl(med(a.map((x) => x[1]).filter((x) => x > 0)))} | ${fl(med(q12))} | ${fl(med(a.map((x) => x[3])))} |`);
  }
  p();
  for (const seats of [4, 6]) {
    const r = rot(v, seats);
    if (!r.length) continue;
    const chairs = r.flatMap((g) => g.moodQ.map((_, i) => i)).length;
    const held = r.reduce((a, g) => a + g.chairQ.reduce((b, s) => b + Object.values(s).reduce((c, d) => c + d, 0), 0), 0);
    // Bankruptcy causes from the rerun with the refined tap (SHIPB: same seeds, same rules) when present.
    const rb = good.filter((g) => g.job.variant === "SHIPB" && g.job.group.startsWith("rot") && g.job.labels.length === seats);
    const bk: Num = {};
    for (const g of rb.length ? rb : r) for (const b of g.bankrupt) add(bk, b[2]);
    if (rb.length) {
      const m = new Map(r.map((g) => [`${g.job.group}|${g.job.seed}`, g]));
      const same = rb.filter((g) => {
        const x = m.get(`${g.job.group}|${g.job.seed}`);
        return x && x.turns === g.turns && x.ending === g.ending && x.winner === g.winner && x.actions === g.actions;
      }).length;
      p(`- Determinism check [measured]: the SHIP rerun matched turns, actions, ending and winner in ${same} of ${rb.length} games.`);
    }
    const la: Num = {};
    for (const g of r) for (const [k, n] of Object.entries(g.loanAuctions)) add(la, k, n);
    const growth = r.filter((g) => g.moneyQ.length >= 2).map((g) => (g.moneyQ[g.moneyQ.length - 1]! - g.moneyQ[0]!) / Math.max(1, g.moneyQ[0]!));
    const perQ = r.filter((g) => g.moneyQ.length >= 2).map((g) => (g.moneyQ[g.moneyQ.length - 1]! - g.moneyQ[0]!) / Math.max(1, g.moneyQ[0]!) / (g.moneyQ.length - 1));
    const lands = r.map((g) => g.maxLanding);
    p(`**${seats} seats (${r.length} games).**`);
    p(`- Lever chairs held by a player [measured]: ${f2(held / Math.max(1, chairs))} of 8 at the average quarter-end.`);
    p(`- Takeovers (successful tender offers) per game [measured]: ${f2(mean(r.map((g) => g.takeovers)))}; control changes per game ${f2(mean(r.map((g) => g.ev.control ?? 0)))}; squeeze-outs per game ${f2(mean(r.map((g) => g.ev.squeezeOut ?? 0)))}.`);
    p(`- Loan auctions per game [measured]: ${f2(mean(r.map((g) => Object.values(g.loanAuctions).reduce((a, b) => a + b, 0))))} (${Object.entries(la).map(([k, n]) => `${k} ${f2(n / r.length)}`).join(", ") || "none"}).`);
    p(`- Bankruptcies per game [measured] ${f2(mean(r.map((g) => g.bankrupt.length)))}; by cause [derived from the step's events]: ${Object.entries(bk).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", ") || "none"}.`);
    p(`- Money supply, first to last quarter-end [measured]: median change ${pct(med(growth))} (p10 ${pct(quant(growth, 0.1))}, p90 ${pct(quant(growth, 0.9))}); per quarter ${pct(med(perQ))}.`);
    p(`- Largest landing (rent) per game [measured]: median ${fl(med(lands))}, p90 ${fl(quant(lands, 0.9))}, max ${fl(Math.max(...lands))}.`);
    p(`- Engine refusals of AI actions per game [measured]: ${f1(mean(r.map((g) => g.refusals)))}.`);
    p();
  }
}

process.stdout.write(out.join("\n") + "\n");
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(summary, null, 1));
