/**
 * Tables for the Mayoralty study. Reads JSON files written by dist/mp-mayor.mjs (mp-mayor-run.ts)
 * and prints Markdown: endings, lengths, the acceptance rows A1–A13 per rule set, win indices,
 * levers, dark tools, exposures, mood.
 *
 *   node --experimental-strip-types packages/sim/src/mp-mayor-tables.ts r1.json r2.json … > tables.md
 */
import { readFileSync } from "node:fs";

declare const process: { argv: string[]; stdout: { write(s: string): void } };

type Num = Record<string, number>;
interface Seat {
  label: string;
  bankrupt: boolean;
  bankruptQ: number | null;
  worth: number;
  nw: number;
  maxN30: number;
  levers: Num;
  dark: Num;
  exposed: Num;
  hook: Num;
  maxScandal: number;
  investigated: number;
  convicted: number;
  cleared: number;
  gaolDark: number;
  ncTabled: number;
  ncPassed: number;
  bribes: number;
  chairsQ: Num;
}
interface O {
  seed: number;
  quarters: number;
  turns: number;
  ending: string;
  winner: number | null;
  winnerWasRichest: boolean | null;
  winnerWasRichestBell: boolean | null;
  richestAtQ8: number | null;
  error: string | null;
  seats: Seat[];
  elections: Array<[number, string, number[], number, number, number, number, number, number, number, number, number]>;
  nc: Array<[number, number, number, number, number, number, number, number]>;
  leverLog: Array<[number, number, string, Num]>;
  darkLog: Array<[number, number, string, number, Num]>;
  moodQ: number[];
  ev: Num;
}
interface R {
  job: { rules: string; seats: number; group: string; labels: string[]; seed: number; mode: string };
  o: O;
}

const out: string[] = [];
const p = (s = "") => out.push(s);
const pct = (x: number) => (Number.isFinite(x) ? `${(100 * x).toFixed(0)}%` : "–");
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : "–");
const f2 = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : "–");
const f0 = (x: number) => (Number.isFinite(x) ? x.toFixed(0) : "–");
const quant = (xs: number[], f: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(f * (s.length - 1)))]!;
};
const med = (xs: number[]) => quant(xs, 0.5);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const add = (o: Num, k: string, v = 1) => void (o[k] = (o[k] ?? 0) + v);
const MAYOR = new Set(["regular", "snap", "vacancy", "acclaim"]);
const ENDS = ["regular", "snap", "vacancy", "acclaim", "monopolist", "lastSolvent", "unfinished", "error"];

const files = process.argv.slice(2).filter((x) => !x.startsWith("--"));
const all: R[] = [];
for (const f of files) {
  const d = JSON.parse(readFileSync(f, "utf8")) as { results: R[] };
  for (const r of d.results) if (r.o && r.o.seats && r.o.seats.length) all.push(r);
}
const kindOf = (r: R) => (r.job.group.startsWith("h2h") ? r.job.group : r.job.group.replace(/\d+$/, "") + r.job.seats);
const rulesList = [...new Set(all.map((r) => r.job.rules))];
const groups = [...new Set(all.map(kindOf))].sort();

p(`Games read: ${all.length} (errors ${all.filter((r) => r.o.error).length}). Files: ${files.map((f) => f.split("/").pop()).join(", ")}.`);
p();

// ------------------------------------------------------------------ endings and lengths
p("## Endings and length by rule set and line-up (measured)");
p();
p("| Rules | Line-up | n | Mayor | regular | snap | vacancy | acclaim | monop. | last solvent | unfinished | turns med | p90 | < 120 | Mayor win Q med | richest takes Mayor | richest (Bell) | richest@Q8 wins |");
p("|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|");
for (const g of groups)
  for (const ru of rulesList) {
    const rs = all.filter((r) => kindOf(r) === g && r.job.rules === ru && !r.o.error);
    if (!rs.length) continue;
    const n = rs.length;
    const e: Num = {};
    for (const r of rs) add(e, r.o.ending);
    const may = rs.filter((r) => MAYOR.has(r.o.ending));
    const rich = may.filter((r) => r.o.winnerWasRichest).length / Math.max(1, may.length);
    const richB = may.filter((r) => r.o.winnerWasRichestBell).length / Math.max(1, may.length);
    const q8 = rs.filter((r) => r.o.winner !== null && r.o.winner >= 0 && r.o.richestAtQ8 !== null);
    const q8w = q8.filter((r) => r.o.winner === r.o.richestAtQ8).length / Math.max(1, q8.length);
    const turns = rs.map((r) => r.o.turns);
    p(
      `| ${ru} | ${g} | ${n} | ${pct(may.length / n)} | ${pct((e.regular ?? 0) / n)} | ${pct((e.snap ?? 0) / n)} | ${pct((e.vacancy ?? 0) / n)} | ${pct((e.acclaim ?? 0) / n)} | ${pct((e.monopolist ?? 0) / n)} | ${pct((e.lastSolvent ?? 0) / n)} | ${pct((e.unfinished ?? 0) / n)} | ${f0(med(turns))} | ${f0(quant(turns, 0.9))} | ${pct(rs.filter((r) => r.o.ending !== "unfinished" && r.o.turns < 120).length / n)} | ${f0(med(may.map((r) => r.o.quarters)))} | ${may.length ? pct(rich) : "–"} | ${may.length ? pct(richB) : "–"} | ${q8.length ? pct(q8w) : "–"} |`,
    );
  }
p();

// ------------------------------------------------------------------ who wins
p("## Who wins, by line-up (win index = win share × seats; measured)");
p();
for (const g of groups) {
  const labels = [...new Set(all.filter((r) => kindOf(r) === g).flatMap((r) => r.job.labels))].sort();
  p(`**${g}**`);
  p();
  p(`| Rules | ${labels.join(" | ")} | decided |`);
  p(`|---|${labels.map(() => "--:").join("|")}|--:|`);
  for (const ru of rulesList) {
    const rs = all.filter((r) => kindOf(r) === g && r.job.rules === ru && !r.o.error);
    if (!rs.length) continue;
    const games: Num = {};
    const wins: Num = {};
    const mw: Num = {};
    let decided = 0;
    for (const r of rs) {
      for (const l of r.job.labels) add(games, l);
      if (r.o.winner !== null && r.o.winner >= 0) {
        decided++;
        add(wins, r.job.labels[r.o.winner]!);
        if (MAYOR.has(r.o.ending)) add(mw, r.job.labels[r.o.winner]!);
      }
    }
    const n = rs[0]!.job.labels.length;
    // index over decided games: share of seat-games won × seats
    const idx = (l: string) => ((wins[l] ?? 0) / Math.max(1, ((games[l] ?? 0) * decided) / rs.length)) * 1;
    p(`| ${ru} | ${labels.map((l) => `${f2(((wins[l] ?? 0) / Math.max(1, games[l] ?? 0)) * n * (rs.length / Math.max(1, decided)))} (${mw[l] ?? 0}M)`).join(" | ")} | ${decided}/${rs.length} |`);
    void idx;
  }
  p();
}
p("Cells: win index over decided games (1.00 = a fair share); (kM) = k of the wins were Mayor wins.");
p();

// ------------------------------------------------------------------ elections, No Confidence
p("## Elections and No Confidence (measured)");
p();
p("| Rules | Line-up | elections/game | won by a player | by plurality guard | NPC votes med | best player votes med | bar med | NC tabled/game | NC passed | snap won | P_pass med |");
p("|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|");
for (const g of groups)
  for (const ru of rulesList) {
    const rs = all.filter((r) => kindOf(r) === g && r.job.rules === ru && !r.o.error);
    if (!rs.length) continue;
    const el = rs.flatMap((r) => r.o.elections);
    if (!el.length) continue;
    const nc = rs.flatMap((r) => r.o.nc);
    const snapWon = rs.filter((r) => r.o.ending === "snap").length;
    p(
      `| ${ru} | ${g} | ${f1(el.length / rs.length)} | ${pct(el.filter((e) => e[7] >= 0).length / el.length)} | ${pct(el.filter((e) => e[6]).length / el.length)} | ${f0(med(el.map((e) => e[3])))} | ${f0(med(el.map((e) => Math.max(...e[2]))))} | ${f0(med(el.map((e) => e[4])))} | ${f2(nc.length / rs.length)} | ${nc.length ? pct(nc.filter((x) => x[5]).length / nc.length) : "–"} | ${snapWon} | ${nc.length ? f0(med(nc.map((x) => x[6] / 100))) + "%" : "–"} |`,
    );
  }
p();

// ------------------------------------------------------------------ city: mood, strikes, riots, arson
p("## The city per game (measured)");
p();
p("| Rules | Line-up | mood med (all q-ends) | min mood med | q-ends < 35 | q-ends < 20 | games with a riot | strikes | outages | ward outages | arsons (all) | arsons hired | HM rung 4 | investigations opened | convictions |");
p("|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|");
for (const g of groups)
  for (const ru of rulesList) {
    const rs = all.filter((r) => kindOf(r) === g && r.job.rules === ru && !r.o.error);
    if (!rs.length) continue;
    const moods = rs.flatMap((r) => r.o.moodQ);
    const per = (k: string) => f2(mean(rs.map((r) => r.o.ev[k] ?? 0)));
    p(
      `| ${ru} | ${g} | ${f0(med(moods))} | ${f0(med(rs.map((r) => Math.min(100, ...r.o.moodQ))))} | ${pct(moods.filter((m) => m < 35).length / Math.max(1, moods.length))} | ${pct(moods.filter((m) => m < 20).length / Math.max(1, moods.length))} | ${pct(rs.filter((r) => (r.o.ev.riot ?? 0) > 0).length / rs.length)} | ${per("strike")} | ${per("outage")} | ${per("wardOutage")} | ${per("arsonAll")} | ${per("arsonDark")} | ${per("hmRung4")} | ${per("investigationOpened")} | ${per("investigationConvicted")} |`,
    );
  }
p();

// ------------------------------------------------------------------ levers
const LEVERS = ["PGZ:slant", "PGZ:endorse", "PGZ:story", "PWW:skimp", "GLC:skimp", "PTC:fares", "FSI:lockout", "HSL:lockout", "FSI:settle", "HSL:settle", "MBP:underwrite", "CHR:club"];
p("## Levers (measured)");
p();
p("Uses per 100 games; rate = uses per chair-quarter of that company (all holders, then market/boss holders only); user won = share of games won by a seat that used it at least once.");
p();
for (const ru of rulesList) {
  const rs = all.filter((r) => r.job.rules === ru && !r.o.error);
  if (!rs.some((r) => r.o.leverLog.length)) continue;
  p(`**${ru}** (${rs.length} games)`);
  p();
  p("| Lever | uses /100 games | games with a use | rate per chair-qtr | rate (market/boss chair-qtrs) | user won | effect |");
  p("|---|--:|--:|--:|--:|--:|---|");
  for (const L of LEVERS) {
    const t = L.split(":")[0]!;
    let uses = 0;
    let usesMB = 0;
    let games = 0;
    let cq = 0;
    let cqMB = 0;
    let userGames = 0;
    let userWon = 0;
    const eff: Num = {};
    for (const r of rs) {
      const lg = r.o.leverLog.filter((x) => x[2] === L);
      uses += lg.length;
      if (lg.length) games++;
      for (const x of lg) {
        if (["market", "boss", "market2"].includes(r.job.labels[x[1]] ?? "")) usesMB++;
        for (const [k, v] of Object.entries(x[3] ?? {})) if (typeof v === "number") add(eff, k, v);
      }
      r.o.seats.forEach((s, k) => {
        const c = s.chairsQ[t] ?? 0;
        cq += c;
        if (["market", "boss", "market2"].includes(s.label)) cqMB += c;
        if ((s.levers[L] ?? 0) > 0) {
          userGames++;
          if (r.o.winner === k) userWon++;
        }
      });
    }
    const effS = Object.entries(eff).map(([k, v]) => `${k} ${f2(v / Math.max(1, uses))}`).join(", ");
    p(`| ${L} | ${f1((100 * uses) / rs.length)} | ${pct(games / rs.length)} | ${cq ? pct(uses / cq) : "–"} | ${cqMB ? pct(usesMB / cqMB) : "–"} | ${userGames ? pct(userWon / userGames) : "–"} | ${effS} |`);
  }
  const el = rs.flatMap((r) => r.o.elections);
  const won = el.filter((e) => e[7] >= 0);
  p();
  p(`Votes decided by a lever: endorsement ${el.reduce((a, e) => a + e[9], 0)}, Crown Club ${el.reduce((a, e) => a + e[10], 0)} (of ${el.length} elections; ${won.filter((e) => e[9] + e[10] > 0).length} player wins had at least one lever-decided vote).`);
  p();
}

// ------------------------------------------------------------------ dark tools
p("## Dark tools (measured)");
p();
p("| Rules | Tool | uses /100 games | games with a use | exposure measured | stated | effect | user won |");
p("|---|---|--:|--:|--:|--:|---|--:|");
const STATED: Num = { strike: 0.25, arson: 0.35, police: 0.15 };
for (const ru of rulesList) {
  const rs = all.filter((r) => r.job.rules === ru && !r.o.error);
  if (!rs.some((r) => r.o.darkLog.length)) continue;
  for (const tool of ["strike", "arson", "police"]) {
    let uses = 0;
    let exp = 0;
    let games = 0;
    let userGames = 0;
    let userWon = 0;
    const eff: Num = {};
    for (const r of rs) {
      const lg = r.o.darkLog.filter((x) => x[2] === tool);
      uses += lg.length;
      exp += lg.filter((x) => x[3]).length;
      if (lg.length) games++;
      for (const x of lg) for (const [k, v] of Object.entries(x[4] ?? {})) add(eff, k, v);
      r.o.seats.forEach((s, k) => {
        if ((s.dark[tool] ?? 0) > 0) {
          userGames++;
          if (r.o.winner === k) userWon++;
        }
      });
    }
    if (!uses) continue;
    let e = Object.entries(eff).map(([k, v]) => `${k} ${f2(v / uses)}`).join(", ");
    if (tool === "strike") {
      const st = rs.reduce((a, r) => a + (r.o.ev.strikeStirred ?? 0), 0);
      const sw = rs.reduce((a, r) => a + (r.o.ev.stirredWard ?? 0), 0);
      e = `strike in the stirred ward ${pct(st / Math.max(1, sw))} of ${sw}`;
    }
    if (tool === "police") e += `; shields used ${rs.reduce((a, r) => a + (r.o.ev.shieldUsed ?? 0), 0)}`;
    if (tool === "arson") e += `; Gaol after conviction ${rs.reduce((a, r) => a + (r.o.ev.gaolArson ?? 0), 0)}`;
    p(`| ${ru} | ${tool} | ${f1((100 * uses) / rs.length)} | ${pct(games / rs.length)} | ${pct(exp / uses)} (${exp}/${uses}) | ${pct(STATED[tool]!)} | ${e} | ${userGames ? pct(userWon / userGames) : "–"} |`);
  }
}
p();

// ------------------------------------------------------------------ hook activity
p("## Stand-in activity per seat-game (measured)");
p();
const HK = ["close", "block", "tableNC", "oppose", "nominate", "campaign", "bribe", "chairBuy", "tender", "ncEligible", "ncNoPlan", "ncLowP"];
p(`| Rules | Label | n | ${HK.join(" | ")} | max councillors at +30 (mean) |`);
p(`|---|---|--:|${HK.map(() => "--:").join("|")}|--:|`);
for (const ru of rulesList) {
  const rs = all.filter((r) => r.job.rules === ru && !r.o.error);
  const by: Record<string, Seat[]> = {};
  for (const r of rs) for (const s of r.o.seats) (by[s.label] ??= []).push(s);
  for (const [l, ss] of Object.entries(by).sort()) p(`| ${ru} | ${l} | ${ss.length} | ${HK.map((k) => f2(mean(ss.map((s) => s.hook[k] ?? 0)))).join(" | ")} | ${f1(mean(ss.map((s) => s.maxN30)))} |`);
}
p();

// ------------------------------------------------------------------ acceptance
p("## Acceptance rows A1–A13 (measured; pooled over the files read)");
p();
const ok = (b: boolean | null) => (b === null ? "n/a" : b ? "PASS" : "FAIL");
p("| Rules | A1 len 4 | A2 len 6 | A3 < 120 | A4 unfinished | A5 Mayor / last solvent | A6 snap share | A7 richest | A8 Q8 richest | A9 balance rr4 | A10 boss–land | A11 levers | A12 dark | A13 mood |");
p("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
for (const ru of rulesList) {
  const rs = all.filter((r) => r.job.rules === ru && !r.o.error && !r.job.group.startsWith("h2h"));
  const r4 = rs.filter((r) => r.job.seats === 4);
  const r6 = rs.filter((r) => r.job.seats === 6);
  const t4 = r4.map((r) => r.o.turns);
  const t6 = r6.map((r) => r.o.turns);
  const a1 = r4.length ? `${ok(med(t4) >= 170 && med(t4) <= 230 && quant(t4, 0.9) <= 260)} ${f0(med(t4))}/${f0(quant(t4, 0.9))}` : "n/a";
  const a2 = r6.length ? `${ok(med(t6) <= 240 && quant(t6, 0.9) <= 300)} ${f0(med(t6))}/${f0(quant(t6, 0.9))}` : "n/a";
  const early = rs.filter((r) => r.o.ending !== "unfinished" && r.o.turns < 120).length / Math.max(1, rs.length);
  const unf = rs.filter((r) => r.o.ending === "unfinished").length / Math.max(1, rs.length);
  const may = rs.filter((r) => MAYOR.has(r.o.ending));
  const ls = rs.filter((r) => r.o.ending === "lastSolvent").length / Math.max(1, rs.length);
  const mf = may.length / Math.max(1, rs.length);
  const snap = may.filter((r) => r.o.ending === "snap").length / Math.max(1, may.length);
  const rich = may.filter((r) => r.o.winnerWasRichest).length / Math.max(1, may.length);
  const q8 = rs.filter((r) => r.o.winner !== null && r.o.winner >= 0 && r.o.richestAtQ8 !== null);
  const q8w = q8.filter((r) => r.o.winner === r.o.richestAtQ8).length / Math.max(1, q8.length);
  // A9 on rr4
  const rr = all.filter((r) => r.job.rules === ru && !r.o.error && r.job.group === "rr4");
  let a9 = "n/a";
  if (rr.length) {
    const games: Num = {};
    const wins: Num = {};
    let dec = 0;
    for (const r of rr) {
      for (const l of r.job.labels) add(games, l);
      if (r.o.winner !== null && r.o.winner >= 0) {
        dec++;
        add(wins, r.job.labels[r.o.winner]!);
      }
    }
    const idx = Object.keys(games).map((l) => ((wins[l] ?? 0) / games[l]!) * 4 * (rr.length / Math.max(1, dec)));
    const inBand = idx.filter((x) => x >= 0.7 && x <= 1.4).length;
    a9 = `${ok(inBand >= 4 && Math.max(...idx) <= 1.8)} ${inBand}/7 in band, top ${f2(Math.max(...idx))}`;
  }
  const hb = all.filter((r) => r.job.rules === ru && !r.o.error && r.job.group === "h2h:boss:land");
  let a10 = "n/a";
  if (hb.length) {
    let bw = 0;
    let dec = 0;
    for (const r of hb) if (r.o.winner !== null && r.o.winner >= 0) (dec++, r.job.labels[r.o.winner] === "boss" && bw++);
    a10 = `${ok(bw / Math.max(1, dec) >= 0.4 && bw / Math.max(1, dec) <= 0.6)} ${pct(bw / Math.max(1, dec))}`;
  }
  // A11: each lever used in ≥ 10% of market/boss chair-quarters for its company.
  const allR = all.filter((r) => r.job.rules === ru && !r.o.error);
  let a11 = "n/a";
  if (allR.some((r) => r.o.leverLog.length)) {
    const miss: string[] = [];
    for (const L of LEVERS) {
      const t = L.split(":")[0]!;
      let u = 0;
      let cq = 0;
      for (const r of allR) {
        u += r.o.leverLog.filter((x) => x[2] === L && ["market", "boss", "market2"].includes(r.job.labels[x[1]] ?? "")).length;
        r.o.seats.forEach((s) => ["market", "boss", "market2"].includes(s.label) && (cq += s.chairsQ[t] ?? 0));
      }
      if (cq > 0 && u / cq < 0.1) miss.push(L);
      if (cq === 0) miss.push(`${L}(no chair)`);
    }
    const el = allR.flatMap((r) => r.o.elections);
    const en = el.reduce((a, e) => a + e[9], 0);
    const cl = el.reduce((a, e) => a + e[10], 0);
    const share = Math.max(en, cl) / Math.max(1, en + cl);
    a11 = `${ok(miss.length === 0 && (en + cl === 0 || share <= 0.5))} ${miss.length ? "low: " + miss.join(", ") : "all ≥ 10%"}; top lever ${pct(share)} of ${en + cl} lever votes`;
  }
  let a12 = "n/a";
  if (allR.some((r) => r.o.darkLog.length)) {
    const bad: string[] = [];
    for (const tool of ["strike", "arson", "police"]) {
      const g = allR.filter((r) => r.o.darkLog.some((x) => x[2] === tool)).length / allR.length;
      const lg = allR.flatMap((r) => r.o.darkLog.filter((x) => x[2] === tool));
      const e = lg.filter((x) => x[3]).length / Math.max(1, lg.length);
      if (g < 0.05) bad.push(`${tool} in ${pct(g)} of games`);
      if (Math.abs(e - STATED[tool]!) > 0.05) bad.push(`${tool} exposure ${pct(e)}`);
    }
    a12 = `${ok(bad.length === 0)} ${bad.join("; ") || "all used ≥ 5%, exposure within ±5"}`;
  }
  const moods = rs.flatMap((r) => r.o.moodQ);
  const riot = rs.filter((r) => (r.o.ev.riot ?? 0) > 0).length / Math.max(1, rs.length);
  const below20 = moods.filter((m) => m < 20).length / Math.max(1, moods.length);
  p(
    `| ${ru} | ${a1} | ${a2} | ${ok(early <= 0.1)} ${pct(early)} | ${ok(unf <= 0.02)} ${pct(unf)} | ${ok(mf >= 0.55 && mf <= 0.85 && ls >= 0.15 && ls <= 0.45)} ${pct(mf)} / ${pct(ls)} | ${may.length ? `${ok(snap >= 0.15)} ${pct(snap)}` : "n/a"} | ${may.length ? `${ok(rich <= 0.6)} ${pct(rich)}` : "n/a"} | ${q8.length ? `${ok(q8w <= 0.7)} ${pct(q8w)}` : "n/a"} | ${a9} | ${a10} | ${a11} | ${a12} | ${ok(riot <= 0.25 && below20 <= 0.05)} riot ${pct(riot)}, <20 ${pct(below20)} |`,
  );
}
p();
p("A1–A8 and A13 pool the rivals and round-robin files (no head-to-heads); A9 uses rr4 only; A10 the boss–land head-to-head.");
process.stdout.write(out.join("\n") + "\n");
