/**
 * Analysis and report for the untimed rules (GAME_DESIGN §16.1: no time limit, last
 * magnate standing): game length, stalls, the leverage test without a final count,
 * instant victories and the sim-only endgame-pressure variants.
 */
import { LEVERAGE_POLICY_IDS, RIVALS, RIVAL_IDS, type RivalId } from "../../ai/src/index";
import { policyStats, verdict, type PolicyStats } from "./analysis";
import { PRESSURE_TEXT, type PressureId } from "./pressure";
import { TRADER_IDS } from "./run";
import type { JobResult } from "./run";

/** A stretch this long (quarters) with no bankruptcy while two or more seats are solvent is a stall. */
export const STALL_QUARTERS = 20;
/** Seconds per seat turn for the wall-clock estimate. */
export const SECONDS_PER_TURN = 20;
const PRESSURE_ORDER: PressureId[] = ["landTax", "stipendCut", "credit", "all", "rescale", "rescaleAll"];

export function pctl(xs: number[], p: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[i]!;
}
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** Longest run of quarters with no bankruptcy while the game was still contested. */
export function longestQuiet(r: JobResult): number {
  const o = r.outcome;
  const bq = o.seats.map((s) => s.bankruptQuarter).filter((q): q is number => q !== null).sort((a, b) => a - b);
  const end = o.unfinished || o.reason !== "last solvent magnate" ? o.quarters : bq[bq.length - 1] ?? o.quarters;
  let prev = 0;
  let best = 0;
  for (const q of bq) {
    best = Math.max(best, q - prev);
    prev = q;
  }
  return Math.max(best, end - prev);
}

export interface LengthStats {
  games: number;
  errors: number;
  finished: number;
  unfinished: number;
  instant: number;
  /** Quarters of finished games: p10, p25, p50, p75, p90, mean. */
  q: Array<number | null>;
  qMean: number;
  /** Turns of finished games: p10, p50, p90. */
  t: Array<number | null>;
  tMean: number;
  /** Median quarters treating unfinished games as ≥ cap (valid while < 50% are unfinished). */
  qMedianAll: number | null;
  stallShare: number;
  /** Median quarter of the k-th bankruptcy (k = 1..seats−1), over games that had one. */
  kthBankruptcy: Array<number | null>;
  finishedBy: Record<number, number>;
  /** Median seats still solvent at the cap, unfinished games. */
  survivorsAtCap: number | null;
  /** Median compounded money growth per year, bp. */
  moneyGrowthBp: number | null;
  /** Median M at the end ÷ M at the end of year 1. */
  moneyMultiple: number | null;
  meanMs: number;
}

export function lengthStats(results: JobResult[], checkpoints = [16, 40, 80, 120, 200]): LengthStats {
  const ok = results.filter((r) => !r.outcome.error);
  const fin = ok.filter((r) => !r.outcome.unfinished);
  const qs = fin.map((r) => r.outcome.quarters);
  const ts = fin.map((r) => r.outcome.turns);
  const seats = ok[0]?.job.seats ?? 0;
  const kth: Array<number | null> = [];
  for (let k = 1; k < seats; k++) {
    const xs = ok.map((r) => r.outcome.seats.map((s) => s.bankruptQuarter).filter((q): q is number => q !== null).sort((a, b) => a - b)[k - 1]).filter((q): q is number => q !== undefined);
    kth.push(xs.length >= ok.length / 2 ? pctl(xs, 50) : null);
  }
  const all = ok.map((r) => (r.outcome.unfinished ? Infinity : r.outcome.quarters));
  const med = pctl(all, 50);
  const finishedBy: Record<number, number> = {};
  for (const c of checkpoints) finishedBy[c] = ok.length ? fin.filter((r) => r.outcome.quarters <= c).length / ok.length : 0;
  const unf = ok.filter((r) => r.outcome.unfinished);
  const mg = ok.map((r) => r.outcome.moneyGrowthBpPerYear).filter((x): x is number => x !== null);
  const mm = ok
    .map((r) => {
      const s = r.outcome.snapshots;
      return s.length >= 2 && s[0]!.moneySupply > 0 ? s[s.length - 1]!.moneySupply / s[0]!.moneySupply : null;
    })
    .filter((x): x is number => x !== null);
  return {
    games: results.length,
    errors: results.length - ok.length,
    finished: fin.length,
    unfinished: unf.length,
    instant: fin.filter((r) => r.outcome.reason !== "last solvent magnate").length,
    q: [10, 25, 50, 75, 90].map((p) => pctl(qs, p)),
    qMean: mean(qs),
    t: [10, 50, 90].map((p) => pctl(ts, p)),
    tMean: mean(ts),
    qMedianAll: med === null || !Number.isFinite(med) ? null : med,
    stallShare: ok.length ? ok.filter((r) => longestQuiet(r) >= STALL_QUARTERS).length / ok.length : 0,
    kthBankruptcy: kth,
    finishedBy,
    survivorsAtCap: unf.length ? pctl(unf.map((r) => r.outcome.seats.filter((s) => !s.bankrupt).length), 50) : null,
    moneyGrowthBp: mg.length ? pctl(mg, 50) : null,
    moneyMultiple: mm.length ? pctl(mm, 50) : null,
    meanMs: mean(ok.map((r) => r.outcome.ms)),
  };
}

const f1 = (x: number | null) => (x === null ? "–" : Number.isInteger(x) ? String(x) : x.toFixed(1));
const pc = (x: number) => `${(x * 100).toFixed(0)}%`;
const pc1 = (x: number) => `${(x * 100).toFixed(1)}%`;
const hrs = (turns: number | null) => (turns === null ? "–" : `${((turns * SECONDS_PER_TURN) / 3600).toFixed(1)} h`);

function lengthTable(rows: Array<[string, LengthStats]>, cap: number): string {
  const out = [
    `| Config | Games | Finished | Unfinished at Q${cap} | Stalled (${STALL_QUARTERS}+ quiet Q) | Quarters p10 / p25 / **median** / p75 / p90 (finished) | Median incl. unfinished | Turns p10 / **median** / p90 (finished) | Median game at ${SECONDS_PER_TURN} s/turn | Done by Q16 / Q40 / Q80 |`,
    "|---|---:|---:|---:|---:|---|---:|---|---:|---|",
  ];
  for (const [k, s] of rows)
    out.push(
      `| ${k} | ${s.games - s.errors}${s.errors ? ` (+${s.errors} err)` : ""} | ${pc(s.finished / Math.max(1, s.games - s.errors))} | ${pc(s.unfinished / Math.max(1, s.games - s.errors))} | ${pc(s.stallShare)} | ${s.q.map((x, i) => (i === 2 ? `**${f1(x)}**` : f1(x))).join(" / ")} | ${s.qMedianAll === null ? `> ${cap}` : f1(s.qMedianAll)} | ${s.t.map((x, i) => (i === 1 ? `**${f1(x)}**` : f1(x))).join(" / ")} | ${hrs(s.t[1] ?? null)} | ${pc(s.finishedBy[16] ?? 0)} / ${pc(s.finishedBy[40] ?? 0)} / ${pc(s.finishedBy[80] ?? 0)} |`,
    );
  return out.join("\n");
}

function bankruptcyTable(rows: Array<[string, LengthStats]>): string {
  const maxK = Math.max(...rows.map(([, s]) => s.kthBankruptcy.length));
  const out = [`| Config | ${Array.from({ length: maxK }, (_, i) => `${i + 1}${["st", "nd", "rd"][i] ?? "th"}`).join(" | ")} | Seats solvent at the cap (median, unfinished) | Money growth / yr (median) | M end ÷ M year 1 | ms / game |`, `|---|${Array.from({ length: maxK }, () => "---:").join("|")}|---:|---:|---:|---:|`];
  for (const [k, s] of rows) out.push(`| ${k} | ${Array.from({ length: maxK }, (_, i) => f1(s.kthBankruptcy[i] ?? null)).join(" | ")} | ${f1(s.survivorsAtCap)} | ${s.moneyGrowthBp === null ? "–" : pc1(s.moneyGrowthBp / 10000)} | ${s.moneyMultiple === null ? "–" : `${s.moneyMultiple.toFixed(1)}×`} | ${Math.round(s.meanMs)} |`);
  return out.join("\n");
}

/** Wins by label among finished games: win rate and win index. */
function winsTable(groups: Array<[string, JobResult[]]>, labels: readonly string[], nameOf: (l: string) => string): string {
  const out = [`| Rival | ${groups.map(([k]) => k).join(" | ")} |`, `|---|${groups.map(() => "---:").join("|")}|`];
  const st = groups.map(([, rs]) => policyStats(rs, labels));
  for (const l of labels) out.push(`| ${nameOf(l)} | ${st.map((s) => { const x = s.find((y) => y.label === l); return x ? `${x.winIndex.toFixed(2)} (${pc(x.bankruptRate)} bk)` : "–"; }).join(" | ")} |`);
  return out.join("\n");
}

const rivalName = (l: string) => RIVALS[l as RivalId]?.name ?? l;

export interface UntimedInput {
  date: string;
  cap: number;
  wallSeconds: number;
  workers: number;
  notes: string[];
  length: Map<number, JobResult[]>;
  leverage: Map<number, JobResult[]>;
  victories: Map<number, JobResult[]>;
  pressure: Map<string, JobResult[]>;
}

function ivBreakdown(rs: JobResult[]): { mayor: number; monopolist: number; last: number; unfinished: number; ivQ: Array<number | null>; byRival: Record<string, number> } {
  const ok = rs.filter((r) => !r.outcome.error);
  const mayor = ok.filter((r) => /mayor/i.test(r.outcome.reason) && r.outcome.reason !== "last solvent magnate");
  const mono = ok.filter((r) => /monopolist/i.test(r.outcome.reason));
  const byRival: Record<string, number> = {};
  for (const r of [...mayor, ...mono]) if (r.outcome.winnerLabel) byRival[r.outcome.winnerLabel] = (byRival[r.outcome.winnerLabel] ?? 0) + 1;
  const ivQs = [...mayor, ...mono].map((r) => r.outcome.quarters);
  return {
    mayor: mayor.length / Math.max(1, ok.length),
    monopolist: mono.length / Math.max(1, ok.length),
    last: ok.filter((r) => r.outcome.reason === "last solvent magnate").length / Math.max(1, ok.length),
    unfinished: ok.filter((r) => r.outcome.unfinished).length / Math.max(1, ok.length),
    ivQ: [10, 50, 90].map((p) => pctl(ivQs, p)),
    byRival,
  };
}

export function buildUntimedReport(input: UntimedInput): string {
  const out: string[] = [];
  const cap = input.cap;
  const total = [input.length, input.leverage, input.victories].reduce((a, m) => a + [...m.values()].flat().length, 0) + [...input.pressure.values()].flat().length;
  out.push(`# Untimed rules — ${input.date}`);
  out.push("");
  out.push(`Generated by \`packages/sim\` (\`npm run sim:untimed -w @lien/sim\`): ${total} games in ${(input.wallSeconds / 60).toFixed(1)} minutes on ${input.workers} worker threads. Rules: no time limit, a game ends when one solvent magnate is left (or an enabled instant victory fires); everyone starts with ƒ2,000 and nothing else, every system open from turn one. The harness stops a game still running at **Q${cap}** (${cap / 4} in-game years) and counts it as *unfinished* (no winner). A game *stalls* when ${STALL_QUARTERS}+ quarters pass with no bankruptcy while two or more seats are solvent (the stretch to the cap counts for unfinished games). Wall-clock estimates use ${SECONDS_PER_TURN} s per seat turn (AI turns included).`);
  out.push("");
  for (const n of input.notes) out.push(`> ${n}`);
  if (input.notes.length) out.push("");
  out.push("<!-- ANALYST NOTES -->");
  out.push("");

  // ---- 1. Game length
  const lenRows: Array<[string, LengthStats]> = [...input.length.entries()].sort((a, b) => a[0] - b[0]).map(([n, rs]) => [`${n} seats`, lengthStats(rs)]);
  out.push("## 1. Game length (seven rivals, normal difficulty, no instant victories)");
  out.push("");
  out.push("Common random numbers: each seed is played once per rotation of the seven rivals through the seats.");
  out.push("");
  out.push(lengthTable(lenRows, cap));
  out.push("");
  out.push("Median quarter of the k-th bankruptcy (over games that had k bankruptcies; – when fewer than half did), and the money supply:");
  out.push("");
  out.push(bankruptcyTable(lenRows));
  out.push("");
  out.push("Win index of each rival among finished games (1.00 = fair share; bankruptcy rate in brackets; unfinished games count for no one):");
  out.push("");
  out.push(winsTable([...input.length.entries()].sort((a, b) => a[0] - b[0]).map(([n, rs]) => [`${n} seats`, rs]), RIVAL_IDS, rivalName));
  out.push("");

  // ---- 2. Leverage
  if (input.leverage.size) {
    const labels = [...LEVERAGE_POLICY_IDS, ...TRADER_IDS];
    out.push("## 2. Leverage test without a final count (ECONOMY_MATH §14.1)");
    out.push("");
    out.push("Standard magnates at `master` that differ only in the leverage rule (L0–L80 fixed targets, `Lmax`, the cycle-reader), plus two sim-only **pure Bourse traders** that never hold deeds: `traderD` (diversified stock picking, no debt, up to 95% of net worth in shares) and `traderM` (momentum on margin, leverage rule `max`). CRN rotations of all nine through the seats. A win now means *last solvent*; unfinished games have no winner.");
    out.push("");
    const keys = [...input.leverage.keys()].sort((a, b) => a - b);
    const st = keys.map((k) => [k, policyStats(input.leverage.get(k)!, labels)] as [number, PolicyStats[]]);
    out.push(`| Policy | ${keys.map((k) => `${k} seats: win index`).join(" | ")} | ${keys.map((k) => `${k} seats: bankrupt`).join(" | ")} | ${keys.map((k) => `${k} seats: bankrupt Q`).join(" | ")} |`);
    out.push(`|---|${keys.map(() => "---:").join("|")}|${keys.map(() => "---:").join("|")}|${keys.map(() => "---:").join("|")}|`);
    for (const l of labels)
      out.push(
        `| ${l} | ${st.map(([k, s]) => { const x = s.find((y) => y.label === l)!; return `${x.winIndex.toFixed(2)} ± ${(x.winCi * k).toFixed(2)}`; }).join(" | ")} | ${st.map(([, s]) => pc(s.find((y) => y.label === l)!.bankruptRate)).join(" | ")} | ${st.map(([, s]) => { const q = s.find((y) => y.label === l)!.meanBankruptQuarter; return q === null ? "–" : q.toFixed(1); }).join(" | ")} |`,
      );
    out.push("");
    for (const [k, s] of st) {
      const v = verdict(s, ["L0", "L20", "L40", "L60", "L80", "Lmax"], "cycle");
      const fin = input.leverage.get(k)!.filter((r) => !r.outcome.error && !r.outcome.unfinished).length;
      out.push(`- **${k} seats** (${input.leverage.get(k)!.length} games, ${pc(fin / Math.max(1, input.leverage.get(k)!.length))} finished): win rate monotone in L*: **${v.monotone ? "yes" : "no"}**; Lmax ÷ best moderate (${v.bestModerate}): **${Number.isFinite(v.maxVsBestModerate) ? v.maxVsBestModerate.toFixed(2) : "∞"}×**; Lmax bankruptcy no worse: **${v.maxNoWorseBankruptcy ? "yes" : "no"}** → debt "always right" by the §14.1 rule: **${v.debtAlwaysRight ? "YES" : "no"}**; best fixed policy: ${[...s].filter((x) => x.label.startsWith("L")).sort((a, b) => b.winRate - a.winRate)[0]!.label}.`);
    }
    out.push("");
    const lenL = keys.map((k) => [`${k} seats (leverage test)`, lengthStats(input.leverage.get(k)!)] as [string, LengthStats]);
    out.push(lengthTable(lenL, cap));
    out.push("");
  }

  // ---- 3. Instant victories
  if (input.victories.size) {
    out.push("## 3. Instant victories (Mayor and Monopolist on)");
    out.push("");
    out.push("Same seeds and rotations as section 1 (paired), with `instantVictories: [\"mayor\", \"monopolist\"]`.");
    out.push("");
    out.push(`| Seats | Games | Mayor | Monopolist | Last solvent | Unfinished at Q${cap} | Instant-victory quarter p10 / median / p90 | Median quarters (finished) vs untimed baseline | Who wins instantly |`);
    out.push("|---|---:|---:|---:|---:|---:|---|---|---|");
    for (const [n, rs] of [...input.victories.entries()].sort((a, b) => a[0] - b[0])) {
      const b = ivBreakdown(rs);
      const seeds = new Set(rs.map((r) => r.job.seed));
      const base = (input.length.get(n) ?? []).filter((r) => seeds.has(r.job.seed));
      const ls = lengthStats(rs);
      const lb = lengthStats(base);
      const who = Object.entries(b.byRival).sort((x, y) => y[1] - x[1]).map(([l, c]) => `${rivalName(l)} ${c}`).join(", ");
      out.push(`| ${n} | ${rs.length} | ${pc1(b.mayor)} | ${pc1(b.monopolist)} | ${pc1(b.last)} | ${pc1(b.unfinished)} | ${b.ivQ.map(f1).join(" / ")} | ${f1(ls.q[2] ?? null)} (unfinished ${pc(ls.unfinished / Math.max(1, ls.games))}) vs ${f1(lb.q[2] ?? null)} (unfinished ${pc(lb.unfinished / Math.max(1, lb.games))}) | ${who || "–"} |`);
    }
    out.push("");
  }

  // ---- 4. Pressure
  if (input.pressure.size) {
    out.push("## 4. Endgame pressure (sim-only toggles; engine defaults unchanged)");
    out.push("");
    for (const id of PRESSURE_ORDER.filter((x) => [...input.pressure.keys()].some((k) => k.endsWith(`|${x}`)))) out.push(`- \`${id}\`: ${PRESSURE_TEXT[id]}`);
    out.push("");
    out.push("Each option replays the first seeds of section 1 (same rotations); each `none (k seeds)` row is the paired baseline on exactly the seeds of the options listed under it.");
    out.push("");
    const rows: Array<[string, LengthStats]> = [];
    const winGroups: Array<[string, JobResult[]]> = [];
    const seatsKeys = [...new Set([...input.pressure.keys()].map((k) => Number(k.split("|")[0])))].sort((a, b) => a - b);
    for (const n of seatsKeys) {
      // One paired `none` row per distinct seed set (options cut by the time budget may hold fewer seeds).
      const opts = PRESSURE_ORDER.map((id) => [id, input.pressure.get(`${n}|${id}`)] as const).filter((x): x is readonly [PressureId, JobResult[]] => !!x[1]);
      const sets = new Map<string, PressureId[]>();
      for (const [id, rs] of opts) {
        const key = [...new Set(rs.map((r) => r.job.seed))].sort((a, b) => a - b).join(",");
        sets.set(key, [...(sets.get(key) ?? []), id]);
      }
      for (const [key, ids] of sets) {
        const seeds = new Set(key.split(",").map(Number));
        const base = (input.length.get(n) ?? []).filter((r) => seeds.has(r.job.seed));
        rows.push([`${n} seats, none (${seeds.size} seeds)`, lengthStats(base)]);
        winGroups.push([`${n}: none (${seeds.size})`, base]);
        for (const id of ids) {
          const rs = input.pressure.get(`${n}|${id}`)!;
          rows.push([`${n} seats, ${id}`, lengthStats(rs)]);
          winGroups.push([`${n}: ${id}`, rs]);
        }
      }
    }
    out.push(lengthTable(rows, cap));
    out.push("");
    out.push(bankruptcyTable(rows));
    out.push("");
    out.push("Rival win index under each option (finished games; bankruptcy rate in brackets):");
    out.push("");
    out.push(winsTable(winGroups, RIVAL_IDS, rivalName));
    out.push("");
  }

  const errs = [...input.length.values(), ...input.leverage.values(), ...input.victories.values(), ...input.pressure.values()].flat().filter((r) => r.outcome.error);
  if (errs.length) {
    out.push("## Errors");
    out.push("");
    for (const e of errs.slice(0, 20)) out.push(`- seed ${e.job.seed} ${e.job.tag ?? e.job.experiment} ${e.job.seats} seats [${e.job.labels.join(",")}]: ${e.outcome.error}`);
    out.push("");
  }
  return out.join("\n");
}
