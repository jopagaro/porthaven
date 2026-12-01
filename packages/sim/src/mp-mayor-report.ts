/**
 * Tables for the politics audit (mp-mayor-*). Reads one or more JSON files written by
 * dist/mp-mayor.mjs and prints Markdown.
 *
 *   node --experimental-strip-types packages/sim/src/mp-mayor-report.ts r-rivals.json r-pol.json > tables.md
 */
import { readFileSync } from "node:fs";

declare const process: { argv: string[]; stdout: { write(s: string): void } };

type Num = Record<string, number>;
interface Seat {
  label: string;
  bankrupt: boolean;
  bankruptQ: number | null;
  worth: number;
  firstQ: Record<string, number | null>;
  maxN30: number;
  qWith4: number;
  streak1: number;
  spend: Num;
  acts: Num;
  hookActs: number;
  bonus: Num;
  lost: { money: number; bonus: number; spendF: number; n: number };
  routes: Num;
  scandalUp: Num;
  maxScandal: number;
  thresholds: Num;
  investigated: number;
  investigationsSponsored: number;
  cleared: number;
  audits: number;
  auditFines: number;
  minRep: number;
  maxRep: number;
  rows: number[][];
}
interface O {
  seed: number;
  quarters: number;
  turns: number;
  ending: string;
  winner: number | null;
  winnerWasRichest: boolean | null;
  error: string | null;
  seats: Seat[];
  moodQ: number[];
  mayorTraits: string[][];
  mood: Num;
  moodNeg: Num;
  ev: Num;
  motions: Record<string, [number, number, number, number]>;
  elections: { held: number; incumbentsLost: number; councillors: number };
  hypo: Array<[number, number[], number]>;
}
interface R {
  job: { rules: string; seats: number; group: string; labels: string[]; seed: number };
  o: O;
}

const out: string[] = [];
const p = (s = "") => out.push(s);
const pct = (x: number) => `${(100 * x).toFixed(0)}%`;
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : "–");
const f0 = (x: number) => (Number.isFinite(x) ? x.toFixed(0) : "–");
const med = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)]!;
};
const q = (xs: number[], f: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(f * (s.length - 1)))]!;
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const addTo = (o: Num, src: Num, w = 1) => {
  for (const [k, v] of Object.entries(src)) o[k] = (o[k] ?? 0) + v * w;
};
const table = (head: string[], rows: Array<Array<string | number>>) => {
  p(`| ${head.join(" | ")} |`);
  p(`|${head.map((_, i) => (i === 0 ? "---" : "---:")).join("|")}|`);
  for (const r of rows) p(`| ${r.join(" | ")} |`);
  p();
};

const files = process.argv.slice(2);
const all: R[] = [];
for (const f of files) all.push(...(JSON.parse(readFileSync(f, "utf8")) as { results: R[] }).results);
const ok = all.filter((r) => !r.o.error && r.o.seats?.length);
p(`Games: ${all.length} (errors ${all.length - ok.length}).`);
p();

const groupKey = (r: R) => `${r.job.group}·${r.job.rules}`;
const groups = new Map<string, R[]>();
for (const r of ok) (groups.get(groupKey(r)) ?? groups.set(groupKey(r), []).get(groupKey(r))!).push(r);
const keys = [...groups.keys()].sort();
const cls = (label: string) => (label.startsWith("politician") ? "politician" : label);

// ---- 1. Endings and pacing.
p("### Endings and pacing");
table(
  ["Cell", "Games", "Mayor", "Monopolist", "Last solvent", "Unfinished (cap)", "Turns p50 / p90", "Quarters p50", "Mayor: quarter p50", "Mayor won by the richest"],
  keys.map((k) => {
    const xs = groups.get(k)!;
    const n = xs.length;
    const c = (e: string) => xs.filter((r) => r.o.ending === e).length / n;
    const may = xs.filter((r) => r.o.ending === "mayor");
    return [k, n, pct(c("mayor")), pct(c("monopolist")), pct(c("lastSolvent")), pct(c("unfinished")), `${f0(med(xs.map((r) => r.o.turns)))} / ${f0(q(xs.map((r) => r.o.turns), 0.9))}`, f0(med(xs.map((r) => r.o.quarters))), may.length ? f0(med(may.map((r) => r.o.quarters))) : "–", may.length ? `${may.filter((r) => r.o.winnerWasRichest).length} of ${may.length}` : "–"];
  }),
);

// Mayor winners by label.
p("Mayor wins by the winner's label:");
p();
for (const k of keys) {
  const may = groups.get(k)!.filter((r) => r.o.ending === "mayor" && r.o.winner !== null);
  if (!may.length) continue;
  const by: Num = {};
  for (const r of may) by[cls(r.o.seats[r.o.winner!]!.label)] = (by[cls(r.o.seats[r.o.winner!]!.label)] ?? 0) + 1;
  p(`- ${k}: ${Object.entries(by).sort((a, b) => b[1] - a[1]).map(([l, n]) => `${l} ${n}`).join(", ")}`);
}
p();

// Win share by label.
p("Win share by label (any ending, including the richest seat at the cap):");
p();
for (const k of keys) {
  const xs = groups.get(k)!;
  const by: Record<string, [number, number]> = {};
  for (const r of xs) r.o.seats.forEach((s, i) => {
    const l = cls(s.label);
    const b = (by[l] ??= [0, 0]);
    b[0] += 1;
    if (r.o.winner === i) b[1] += 1;
  });
  p(`- ${k}: ${Object.entries(by).map(([l, [n, w]]) => `${l} ${pct(w / n)}`).join(", ")}`);
}
p();

// ---- 2. Council reach.
p("### Councillors at +30: how often and when (seat-games)");
const reachRows: Array<Array<string | number>> = [];
for (const k of keys) {
  const xs = groups.get(k)!;
  const byLab: Record<string, Seat[]> = {};
  for (const r of xs) for (const s of r.o.seats) (byLab[cls(s.label)] ??= []).push(s);
  for (const [l, ss] of Object.entries(byLab).sort()) {
    const cell = [4, 5, 6, 7].map((kk) => {
      const hit = ss.filter((s) => s.firstQ[String(kk)] !== null);
      return `${pct(hit.length / ss.length)} (Q${f0(med(hit.map((s) => s.firstQ[String(kk)]!)))})`;
    });
    reachRows.push([k, l, ss.length, ...cell, f1(mean(ss.map((s) => s.maxN30))), f1(mean(ss.map((s) => s.qWith4)))]);
  }
}
table(["Cell", "Label", "Seat-games", "≥4 (first Q p50)", "≥5", "≥6", "≥7", "Max at +30, mean", "Quarter-ends with ≥4, mean"], reachRows);

p("Games in which any seat reached k councillors at +30:");
p();
table(
  ["Cell", "≥4", "≥5", "≥6", "≥7", "≥7 at 2 quarter-ends (streak)"],
  keys.map((k) => {
    const xs = groups.get(k)!;
    const any = (kk: number) => xs.filter((r) => r.o.seats.some((s) => s.firstQ[String(kk)] !== null)).length / xs.length;
    return [k, pct(any(4)), pct(any(5)), pct(any(6)), pct(any(7)), pct(xs.filter((r) => r.o.seats.some((s) => s.streak1 >= 2)).length / xs.length)];
  }),
);

// ---- 3. Disposition over time and its terms.
p("### Disposition by quarter (mean over active seats): mean of 13 / mean of the best 7 / councillors at +30");
const QS = [2, 4, 6, 8, 12, 16, 20, 24, 28];
table(
  ["Cell", "Label", ...QS.map((x) => `Q${x}`)],
  keys.flatMap((k) => {
    const xs = groups.get(k)!;
    const labs = new Set<string>();
    for (const r of xs) for (const s of r.o.seats) labs.add(cls(s.label));
    const pick = [...labs].filter((l) => !k.startsWith("rivals") || true).sort();
    return pick.map((l) => [
      k,
      l,
      ...QS.map((Q) => {
        const rows = xs.flatMap((r) => r.o.seats.filter((s) => cls(s.label) === l).map((s) => s.rows.find((row) => row[0] === Q)).filter((x): x is number[] => !!x));
        return rows.length >= 5 ? `${f1(mean(rows.map((r) => r[5]!)))} / ${f1(mean(rows.map((r) => r[6]!)))} / ${f1(mean(rows.map((r) => r[1]!)))}` : "–";
      }),
    ]);
  }),
);

p("### Terms of disposition, per councillor (mean over all seat-quarter-ends; sum over 13 ÷ 13)");
const TERM = ["ward", "lobby", "donations", "reputation", "one-off bonus", "scandal", "investigation / celebrated"];
const termRows: Array<Array<string | number>> = [];
const blocRows: Array<Array<string | number>> = [];
for (const k of keys) {
  const xs = groups.get(k)!;
  const byLab: Record<string, number[][]> = {};
  for (const r of xs) for (const s of r.o.seats) (byLab[cls(s.label)] ??= []).push(...s.rows);
  for (const [l, rows] of Object.entries(byLab).sort()) {
    termRows.push([k, l, rows.length, ...TERM.map((_, i) => f1(mean(rows.map((r) => r[7 + i]! / 13))))]);
    blocRows.push([k, l, ...["ward", "lobby + donations", "bonus", "rep + scandal + other"].map((_, i) => f1(mean(rows.map((r) => r[14 + i]!)))), f1(mean(rows.map((r) => r[6]!)))]);
  }
}
table(["Cell", "Label", "Seat-quarters", ...TERM], termRows);
p("The same for each seat's best 7 councillors (the Mayor bloc):");
p();
table(["Cell", "Label", "Ward", "Lobby + donations", "One-off bonus", "Rep + scandal + other", "Bloc mean"], blocRows);

// ---- 4. One-off bonus points by source (gross, per seat-game).
p("### One-off disposition points by source (gross points summed over councillors, per seat-game)");
const SRC = ["antagSponsor", "antagFor", "antagAgainst", "censure", "topDonor", "scandalStory", "pardon", "favour", "antagModule"];
table(
  ["Cell", "Label", ...SRC],
  keys.flatMap((k) => {
    const xs = groups.get(k)!;
    const byLab: Record<string, Seat[]> = {};
    for (const r of xs) for (const s of r.o.seats) (byLab[cls(s.label)] ??= []).push(s);
    return Object.entries(byLab).sort().map(([l, ss]) => [k, l, ...SRC.map((src) => f0(mean(ss.map((s) => s.bonus[src] ?? 0))))]);
  }),
);

// ---- 5. Spending and actions.
p("### Political spending and actions (per seat-game)");
const CH = ["lobbied", "donated", "bribed", "campaignSpent", "mayorBacked", "filing"];
table(
  ["Cell", "Label", ...CH.map((c) => `${c} ƒ`), "Councillor-quarters at +30", "Lobby+donations ƒ per councillor-quarter at +30 (money route)"],
  keys.flatMap((k) => {
    const xs = groups.get(k)!;
    const byLab: Record<string, Seat[]> = {};
    for (const r of xs) for (const s of r.o.seats) (byLab[cls(s.label)] ??= []).push(s);
    return Object.entries(byLab).sort().map(([l, ss]) => {
      const cq = ss.reduce((a, s) => a + s.rows.reduce((b, r) => b + r[1]!, 0), 0);
      const money = ss.reduce((a, s) => a + (s.routes.money ?? 0), 0);
      const spent = ss.reduce((a, s) => a + (s.spend.lobbied ?? 0) + (s.spend.donated ?? 0), 0);
      return [k, l, ...CH.map((c) => f0(mean(ss.map((s) => s.spend[c] ?? 0)))), f1(cq / ss.length), money > 0 ? f0(spent / money) : "–"];
    });
  }),
);
const acts: Num = {};
for (const r of ok) for (const s of r.o.seats) addTo(acts, s.acts);
p(`Politics actions taken over all ${ok.length} games: ${Object.entries(acts).sort((a, b) => b[1] - a[1]).map(([a, n]) => `${a} ${n}`).join(", ")}.`);
p();
const ACT_ALL = ["politics/table", "politics/stance", "politics/lobby", "politics/donate", "politics/bribe", "politics/campaign", "politics/backMayor", "politics/editorial", "politics/setUpkeep", "politics/tenderBid", "politics/requestPardon", "banking/payPoliceChief", "banking/hireBodyguards", "events/concedeStrike", "events/hireStrikebreakers"];
p(`Never used: ${ACT_ALL.filter((a) => !acts[a]).join(", ") || "none"}.`);
p();

// ---- 6. Routes to +30.
p("### What carries a councillor to +30 (councillor-quarters at ≥ +30, by the largest positive term)");
table(
  ["Cell", "Label", "Councillor-quarters", "Ward share", "Money", "Bonus", "Reputation", "Ward term alone ≥ 30", "Money alone ≥ 30"],
  keys.flatMap((k) => {
    const xs = groups.get(k)!;
    const byLab: Record<string, Num> = {};
    for (const r of xs) for (const s of r.o.seats) addTo((byLab[cls(s.label)] ??= {}), s.routes);
    return Object.entries(byLab).sort().map(([l, rt]) => {
      const n = (rt.ward ?? 0) + (rt.money ?? 0) + (rt.bonus ?? 0) + (rt.rep ?? 0);
      return [k, l, n, ...["ward", "money", "bonus", "rep", "wardAlone", "moneyAlone"].map((x) => (n ? pct((rt[x] ?? 0) / n) : "–"))];
    });
  }),
);

// ---- 7. Mood.
p("### Public mood at quarter-ends (p10 / p50 / p90)");
table(
  ["Cell", ...QS.map((x) => `Q${x}`), "Ever < 35", "Ever < 20", "Ever > 75"],
  keys.map((k) => {
    const xs = groups.get(k)!;
    return [
      k,
      ...QS.map((Q) => {
        const v = xs.map((r) => r.o.moodQ[Q - 1]).filter((x): x is number => x !== undefined);
        return v.length >= 5 ? `${f0(q(v, 0.1))} / ${f0(med(v))} / ${f0(q(v, 0.9))}` : "–";
      }),
      pct(xs.filter((r) => r.o.moodQ.some((m) => m < 35)).length / xs.length),
      pct(xs.filter((r) => r.o.moodQ.some((m) => m < 20)).length / xs.length),
      pct(xs.filter((r) => r.o.moodQ.some((m) => m > 75)).length / xs.length),
    ];
  }),
);
p("Mood points moved per game by cause (net):");
p();
const causes = new Set<string>();
for (const r of ok) for (const c of Object.keys(r.o.mood)) causes.add(c);
const CA = [...causes].sort();
table(["Cell", ...CA], keys.map((k) => { const xs = groups.get(k)!; return [k, ...CA.map((c) => f1(mean(xs.map((r) => r.o.mood[c] ?? 0))))]; }));

// ---- 8. Events.
p("### City events per game (mean)");
const evk = new Set<string>();
for (const r of ok) for (const c of Object.keys(r.o.ev)) evk.add(c);
const EV = [...evk].filter((x) => x !== "writeOffF").sort();
for (const k of keys) {
  const xs = groups.get(k)!;
  p(`- ${k}: ${EV.map((e) => `${e} ${f1(mean(xs.map((r) => r.o.ev[e] ?? 0)))}`).filter((s) => !s.endsWith(" 0.0")).join(", ")}`);
}
p();
p(`Event keys never seen in any game: ${["strike", "disaster:riot", "riotPolitics", "outage", "hmRung4", "councillorExposed", "censured", "pardon", "vetoed", "indicted", "compulsoryPurchase", "franchiseRevoked", "editorial", "bribeReported", "strikeEnded:strikebreakers", "strikeEnded:conceded"].filter((e) => !evk.has(e)).join(", ") || "none"}.`);
p();

// ---- 9. Motions.
p("### Motions heard and passed (per game; by a seat / by an event)");
const mk = new Set<string>();
for (const r of ok) for (const c of Object.keys(r.o.motions)) mk.add(c);
const MK = [...mk].sort();
table(
  ["Cell", ...MK],
  keys.map((k) => {
    const xs = groups.get(k)!;
    return [k, ...MK.map((m) => {
      const t = [0, 1, 2, 3].map((i) => xs.reduce((a, r) => a + (r.o.motions[m]?.[i] ?? 0), 0) / xs.length);
      return `${f1(t[0]!)}→${f1(t[1]!)} / ${f1(t[2]!)}→${f1(t[3]!)}`;
    })];
  }),
);
const MOT_ALL = ["zoningVariance", "landTax", "rateCase", "inflationAward", "rateCut", "rateFreeze", "windfallLevy", "franchiseExtension", "municipalisation", "infrastructure", "rentControl", "compulsoryPurchase", "franchiseRenewal", "franchiseRevocation", "investigation1", "investigation2", "policeBudget", "capitalGains", "censure", "liquorLicense", "publicHoliday"];
p(`Motion kinds never heard: ${MOT_ALL.filter((m) => !mk.has(m)).join(", ") || "none"}.`);
p();

// ---- 10. Scandal, reputation, investigations.
p("### Scandal, reputation and investigations (per seat-game)");
table(
  ["Cell", "Label", "Max scandal p50 / p90", "Crossed 25", "Crossed 50", "Investigated", "Sponsored an investigation", "Audits", "Min rep p10", "Max rep p50", "Scandal added by cause"],
  keys.flatMap((k) => {
    const xs = groups.get(k)!;
    const byLab: Record<string, Seat[]> = {};
    for (const r of xs) for (const s of r.o.seats) (byLab[cls(s.label)] ??= []).push(s);
    return Object.entries(byLab).sort().map(([l, ss]) => {
      const up: Num = {};
      for (const s of ss) addTo(up, s.scandalUp, 1 / ss.length);
      return [k, l, `${f0(med(ss.map((s) => s.maxScandal)))} / ${f0(q(ss.map((s) => s.maxScandal), 0.9))}`, pct(ss.filter((s) => s.thresholds["25"]).length / ss.length), pct(ss.filter((s) => s.thresholds["50"]).length / ss.length), f1(mean(ss.map((s) => s.investigated))), f1(mean(ss.map((s) => s.investigationsSponsored))), f1(mean(ss.map((s) => s.audits))), f0(q(ss.map((s) => s.minRep), 0.1)), f0(med(ss.map((s) => s.maxRep))), Object.entries(up).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([c, v]) => `${c} ${f1(v)}`).join(", ")];
    });
  }),
);

// ---- 11. Elections and lost influence.
p("### Annual elections: turnover and influence lost");
table(
  ["Cell", "Councillor races", "Incumbents lost", "Seat: influence lost per seat-game (money points / bonus points / ƒ books)"],
  keys.map((k) => {
    const xs = groups.get(k)!;
    const races = xs.reduce((a, r) => a + r.o.elections.councillors, 0);
    const lost = xs.reduce((a, r) => a + r.o.elections.incumbentsLost, 0);
    const ss = xs.flatMap((r) => r.o.seats);
    return [k, races, pct(lost / Math.max(1, races)), `${f1(mean(ss.map((s) => s.lost.money)))} / ${f1(mean(ss.map((s) => s.lost.bonus)))} / ƒ${f0(mean(ss.map((s) => s.lost.spendF)))}`];
  }),
);
p("Politician only (influence lost per seat-game):");
p();
for (const k of keys) {
  const ss = groups.get(k)!.flatMap((r) => r.o.seats.filter((s) => cls(s.label) === "politician"));
  if (ss.length) p(`- ${k}: money points ${f1(mean(ss.map((s) => s.lost.money)))}, bonus ${f1(mean(ss.map((s) => s.lost.bonus)))}, books ƒ${f0(mean(ss.map((s) => s.lost.spendF)))}`);
}
p();

// ---- 12. NPC Mayor.
p("### The NPC Mayor's traits at quarter-ends (share of quarter-ends)");
const tr: Num = {};
let tq = 0;
for (const r of ok) for (const t of r.o.mayorTraits) {
  tq++;
  for (const x of t) tr[x] = (tr[x] ?? 0) + 1;
  if (!t.length) tr["none"] = (tr["none"] ?? 0) + 1;
}
p(Object.entries(tr).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t} ${pct(n / tq)}`).join(", "));
p();

// ---- 13. The proposed election (MAYORALTY §2), evaluated on today's dispositions.
p("### Proposed election rule evaluated on these games' dispositions (no AI campaigns for it)");
p("Each councillor votes for the player it favours most if that disposition is ≥ +10 (reputation ≥ 20), else for the NPC. Elections at Q4, Q8, Q12 …");
p();
table(
  ["Cell", "Some seat ≥ 7 votes at an election (first Q p50)", "… by the then-richest", "Plurality guard from Q12 decides (first Q p50)", "… by the then-richest", "Top seat's votes at Q12 p50", "NPC votes at Q12 p50"],
  keys.map((k) => {
    const xs = groups.get(k)!;
    let h7 = 0;
    let h7r = 0;
    let hp = 0;
    let hpr = 0;
    const q7: number[] = [];
    const qp: number[] = [];
    const top12: number[] = [];
    const npc12: number[] = [];
    for (const r of xs) {
      const worthAt = (Q: number) => r.o.seats.map((s) => s.rows.find((row) => row[0] === Q)?.[20] ?? -Infinity);
      let d7 = false;
      let dp = false;
      for (const [Q, votes, npc] of r.o.hypo) {
        if (Q % 4 !== 0) continue;
        const mx = Math.max(...votes);
        const who = votes.indexOf(mx);
        const w = worthAt(Q);
        const rich = w.indexOf(Math.max(...w));
        if (Q === 12) (top12.push(mx), npc12.push(npc));
        if (!d7 && mx >= 7) {
          d7 = true;
          h7++;
          q7.push(Q);
          if (rich === who) h7r++;
        }
        if (!dp && Q >= 12 && mx > npc && votes.filter((v) => v === mx).length === 1) {
          dp = true;
          hp++;
          qp.push(Q);
          if (rich === who) hpr++;
        }
      }
    }
    return [k, `${pct(h7 / xs.length)} (Q${f0(med(q7))})`, h7 ? pct(h7r / h7) : "–", `${pct(hp / xs.length)} (Q${f0(med(qp))})`, hp ? pct(hpr / hp) : "–", f0(med(top12)), f0(med(npc12))];
  }),
);

process.stdout.write(out.join("\n") + "\n");
