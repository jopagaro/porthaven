/**
 * Statistics and tables for the economy-rescale study (rescale-cli.ts).
 */
import { LEVERAGE_POLICY_IDS } from "../../ai/src/index";
import { policyStats, verdict } from "./analysis";
import type { GameOutcome } from "./game";
import type { RescaleExtra } from "./rescale-game";
import type { Variant } from "./rescale-variants";
import type { Job } from "./schedule";
import { lengthStats, pctl, type LengthStats } from "./untimed";
import type { JobResult } from "./run";

export type RJob = Job & { variant: Variant };
export interface RResult {
  job: RJob;
  outcome: GameOutcome & { x: RescaleExtra };
}

/** Starting cash (ƒ2,000), the unit of the "one payment" measures. */
export const START_CENTS = 200_000;

export interface VariantStats {
  len: LengthStats;
  /** Largest single rent per game ÷ starting cash: p50, p90, max. */
  maxRentX: Array<number | null>;
  /** Share of games whose largest rent was ≥ 1× starting cash. */
  gamesWithBig: number;
  /** Bankruptcies, and the share whose seat paid a single rent ≥ 1× starting cash in that quarter or the one before. */
  busts: number;
  bigBustShare: number;
  /** Mean equity ÷ gross assets over solvent seat-quarter-ends. */
  eqShare: number;
  /** Mean equity share in year 1, 2 and 3. */
  eqYears: Array<number | null>;
  /** Mean winner's equity share at the end (finished games). */
  winnerEq: number | null;
  /** Median winner's final net worth, runner-up's last quarter-end net worth (ƒ), and the median ratio. */
  winnerNw: number | null;
  runnerUpNw: number | null;
  nwRatio: number | null;
  /** Mean stock purchases per seat per game (ƒ). */
  stockBuysPerSeat: number;
  meanListPrice: number;
  /** Mean P_ref ÷ listing price at the end of year 1, 2, 3, 5. */
  priceYears: Array<number | null>;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export function variantStats(rs: RResult[]): VariantStats {
  const ok = rs.filter((r) => !r.outcome.error && r.outcome.x);
  const len = lengthStats(rs as unknown as JobResult[]);
  const mr = ok.map((r) => r.outcome.x.maxRent / START_CENTS);
  const busts = ok.flatMap((r) => r.outcome.x.busts);
  const eqN = ok.reduce((a, r) => a + r.outcome.x.eqShareN, 0);
  const eqS = ok.reduce((a, r) => a + r.outcome.x.eqShareSum, 0);
  const eqYears = [0, 1, 2].map((y) => {
    let s = 0, n = 0;
    for (const r of ok) {
      const e = r.outcome.x.eqByYear[y];
      if (e) {
        s += e[0];
        n += e[1];
      }
    }
    return n ? s / n : null;
  });
  const fin = ok.filter((r) => !r.outcome.unfinished && r.outcome.winner);
  const weq = fin.map((r) => r.outcome.x.winnerEqShare).filter((x): x is number => x !== null);
  const wnw = fin.map((r) => r.outcome.x.winnerNw).filter((x): x is number => x !== null);
  const rnw = fin.map((r) => r.outcome.x.runnerUpNw).filter((x): x is number => x !== null);
  const ratio = fin.filter((r) => (r.outcome.x.runnerUpNw ?? 0) > 0 && r.outcome.x.winnerNw !== null).map((r) => r.outcome.x.winnerNw! / r.outcome.x.runnerUpNw!);
  const seatsN = ok[0]?.job.seats ?? 1;
  return {
    len,
    maxRentX: [pctl(mr, 50), pctl(mr, 90), mr.length ? Math.max(...mr) : null],
    gamesWithBig: ok.length ? ok.filter((r) => r.outcome.x.maxRent >= START_CENTS).length / ok.length : 0,
    busts: busts.length,
    bigBustShare: busts.length ? busts.filter((b) => b.maxRecentRent >= START_CENTS).length / busts.length : 0,
    eqShare: eqN ? eqS / eqN : 0,
    eqYears,
    winnerEq: weq.length ? mean(weq) : null,
    winnerNw: wnw.length ? pctl(wnw, 50)! / 100 : null,
    runnerUpNw: rnw.length ? pctl(rnw, 50)! / 100 : null,
    nwRatio: ratio.length ? pctl(ratio, 50) : null,
    stockBuysPerSeat: ok.length ? mean(ok.map((r) => r.outcome.x.stockBuys)) / 100 / seatsN : 0,
    meanListPrice: ok.length ? mean(ok.map((r) => r.outcome.x.meanListPrice)) / 100 : 0,
    priceYears: [0, 1, 2, 4].map((y) => {
      const xs = ok.map((r) => r.outcome.x.priceRatio?.[y]).filter((v): v is number => typeof v === "number");
      return xs.length ? mean(xs) : null;
    }),
  };
}

const f1 = (x: number | null) => (x === null ? "–" : Number.isInteger(x) ? String(x) : x.toFixed(1));
const f2 = (x: number | null) => (x === null ? "–" : x.toFixed(2));
const pc = (x: number | null) => (x === null ? "–" : `${(x * 100).toFixed(0)}%`);
const fl = (x: number | null) => (x === null ? "–" : `ƒ${Math.round(x).toLocaleString("en-GB")}`);

export interface RescaleReportInput {
  date: string;
  cap: number;
  wallSeconds: number;
  workers: number;
  results: RResult[];
}

/** Group key → results, in first-seen variant order. */
function groups(results: RResult[], tag: string): Map<number, Map<string, RResult[]>> {
  const out = new Map<number, Map<string, RResult[]>>();
  for (const r of results.filter((x) => x.job.tag === tag)) {
    const m = out.get(r.job.seats) ?? new Map<string, RResult[]>();
    out.set(r.job.seats, m);
    m.set(r.job.variant.id, [...(m.get(r.job.variant.id) ?? []), r]);
  }
  return out;
}

export function mainTable(byVariant: Map<string, RResult[]>, cap: number): string {
  const rows = [
    `| Variant | Games | Median Q (p90) | Median turns (p90) | Unfinished at Q${cap} | Stalled | Max rent ÷ start cash p50 / p90 / max | Games with a rent ≥ 1× | Busts after a rent ≥ 1× | Equity ÷ gross assets (all seat-quarters) | Winner's equity share at end | Winner NW / runner-up NW (median) | Money growth / yr | Stock buys / seat-game | Mean list price |`,
    "|---|---:|---|---|---:|---:|---|---:|---:|---:|---:|---|---:|---:|---:|",
  ];
  for (const [id, rs] of byVariant) {
    const s = variantStats(rs);
    const L = s.len;
    rows.push(
      `| ${id} | ${L.games - L.errors}${L.errors ? ` (+${L.errors} err)` : ""} | ${f1(L.q[2] ?? null)} (${f1(L.q[4] ?? null)}) | ${f1(L.t[1] ?? null)} (${f1(L.t[2] ?? null)}) | ${pc(L.unfinished / Math.max(1, L.games - L.errors))} | ${pc(L.stallShare)} | ${s.maxRentX.map(f2).join(" / ")} | ${pc(s.gamesWithBig)} | ${pc(s.bigBustShare)} of ${s.busts} | ${pc(s.eqShare)} | ${pc(s.winnerEq)} | ${fl(s.winnerNw)} / ${fl(s.runnerUpNw)} (×${f1(s.nwRatio)}) | ${L.moneyGrowthBp === null ? "–" : `${(L.moneyGrowthBp / 100).toFixed(1)}%`} (${L.moneyMultiple === null ? "–" : `${L.moneyMultiple.toFixed(1)}×`}) | ${fl(s.stockBuysPerSeat)} | ${s.meanListPrice.toFixed(2)} |`,
    );
  }
  return rows.join("\n");
}

export function buildRescaleReport(input: RescaleReportInput): string {
  const out: string[] = [];
  out.push(`# Economy rescale — raw tables (${input.date})`);
  out.push("");
  out.push(`${input.results.length} games in ${(input.wallSeconds / 60).toFixed(1)} minutes on ${input.workers} worker threads; cap Q${input.cap}.`);
  out.push("");
  const variants = new Map<string, Variant>();
  for (const r of input.results) variants.set(r.job.variant.id, r.job.variant);
  out.push("Variants:");
  out.push("");
  for (const [id, v] of variants) out.push(`- \`${id}\`: ${v.text}`);
  out.push("");
  for (const [n, m] of [...groups(input.results, "main").entries()].sort((a, b) => (a[0] === 4 ? -1 : b[0] === 4 ? 1 : a[0] - b[0]))) {
    out.push(`## ${n} seats (seven rivals rotated, ${input.results.find((r) => r.job.tag === "main" && r.job.seats === n)?.job.difficulty})`);
    out.push("");
    out.push(mainTable(m, input.cap));
    out.push("");
    out.push(`Equity share by year (1 / 2 / 3), k-th bankruptcy quarter:`);
    out.push("");
    out.push("| Variant | Equity share y1 / y2 / y3 | Share price ÷ listing, end of y1 / y2 / y3 / y5 | Bankruptcy quarters (median 1st / 2nd / 3rd…) |");
    out.push("|---|---|---|---|");
    for (const [id, rs] of m) {
      const s = variantStats(rs);
      out.push(`| ${id} | ${s.eqYears.map(pc).join(" / ")} | ${s.priceYears.map(f2).join(" / ")} | ${s.len.kthBankruptcy.map(f1).join(" / ")} |`);
    }
    out.push("");
  }
  const lev = groups(input.results, "leverage");
  for (const [n, m] of lev) {
    out.push(`## Leverage test, ${n} seats (seven L-policies at master)`);
    out.push("");
    const labels = LEVERAGE_POLICY_IDS;
    const ids = [...m.keys()];
    out.push(`| Policy | ${ids.map((i) => `${i}: win index`).join(" | ")} | ${ids.map((i) => `${i}: bankrupt`).join(" | ")} |`);
    out.push(`|---|${ids.map(() => "---:").join("|")}|${ids.map(() => "---:").join("|")}|`);
    const st = ids.map((i) => policyStats(m.get(i)! as unknown as JobResult[], labels));
    for (const l of labels)
      out.push(`| ${l} | ${st.map((s) => { const x = s.find((y) => y.label === l)!; return `${x.winIndex.toFixed(2)} ± ${(x.winCi * n).toFixed(2)}`; }).join(" | ")} | ${st.map((s) => pc(s.find((y) => y.label === l)!.bankruptRate)).join(" | ")} |`);
    out.push("");
    ids.forEach((id, k) => {
      const s = st[k]!;
      const v = verdict(s, ["L0", "L20", "L40", "L60", "L80", "Lmax"], "cycle");
      const best = [...s].filter((x) => x.label.startsWith("L")).sort((a, b) => b.winRate - a.winRate)[0]!.label;
      const worst = [...s].filter((x) => x.label.startsWith("L")).sort((a, b) => a.winRate - b.winRate)[0]!.label;
      const L = lengthStats(m.get(id)! as unknown as JobResult[]);
      out.push(`- **${id}** (${m.get(id)!.length} games, ${pc(L.finished / Math.max(1, L.games))} finished): monotone in L*: ${v.monotone ? "yes" : "no"}; Lmax ÷ best moderate (${v.bestModerate}): ${Number.isFinite(v.maxVsBestModerate) ? v.maxVsBestModerate.toFixed(2) : "∞"}×; debt "always right": ${v.debtAlwaysRight ? "YES" : "no"}; best ${best}, worst ${worst}.`);
    });
    out.push("");
  }
  const errs = input.results.filter((r) => r.outcome.error);
  if (errs.length) {
    out.push("## Errors");
    out.push("");
    for (const e of errs.slice(0, 20)) out.push(`- seed ${e.job.seed} ${e.job.variant.id} ${e.job.seats} seats [${e.job.labels.join(",")}]: ${e.outcome.error}`);
    out.push("");
  }
  return out.join("\n");
}
