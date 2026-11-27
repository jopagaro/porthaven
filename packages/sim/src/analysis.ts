/**
 * Aggregation for the tournaments: per-policy statistics, the §14.1 verdict
 * rule, the win-rate heatmap and the §14 calibration targets.
 */
import type { JobResult } from "./run";

/**
 * Wins count only games that reached a rule ending (last solvent magnate or an
 * instant victory). There is no time limit, so a game the harness stopped at its
 * quarter cap ("unfinished") has no winner; net worth at the cap is never a win.
 */
export interface PolicyStats {
  label: string;
  /** Seat-games played. */
  n: number;
  wins: number;
  winRate: number;
  /** winRate × seats: 1.0 is a fair share. */
  winIndex: number;
  /** 95% half-width of the win rate (normal approximation). */
  winCi: number;
  meanNw: number;
  medianNw: number;
  sdNw: number;
  bankruptRate: number;
  meanBankruptQuarter: number | null;
  meanLeverage: number;
  peakLeverage: number;
  /** Share of this policy's wins where the winner's rent received was in the top decile for its seat count. */
  luckyWinShare: number;
  equityShareOfWins: number;
  hmLoansPerGame: number;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
const sd = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) * (x - m))));
};

export function policyStats(results: JobResult[], labels: readonly string[]): PolicyStats[] {
  const ok = results.filter((r) => !r.outcome.error);
  if (!ok.length) return [];
  const seatsN = ok[0]!.job.seats;
  const rents = ok.flatMap((r) => r.outcome.seats.map((s) => s.rentReceived)).sort((a, b) => a - b);
  const p90 = rents[Math.floor(rents.length * 0.9)] ?? Infinity;
  return labels.map((label) => {
    const rows = ok.flatMap((r) => r.outcome.seats.filter((s) => s.label === label).map((s) => ({ s, r })));
    const n = rows.length;
    const winRows = rows.filter(({ s, r }) => r.outcome.winner === s.seat);
    const wins = winRows.length;
    const nws = rows.map(({ s }) => s.finalNetWorth / 100);
    const bk = rows.filter(({ s }) => s.bankrupt);
    const bq = bk.map(({ s }) => s.bankruptQuarter ?? 0).filter((q) => q > 0);
    const wr = n ? wins / n : 0;
    return {
      label,
      n,
      wins,
      winRate: wr,
      winIndex: wr * seatsN,
      winCi: n ? 1.96 * Math.sqrt((wr * (1 - wr)) / n) : 0,
      meanNw: mean(nws),
      medianNw: median(nws),
      sdNw: sd(nws),
      bankruptRate: n ? bk.length / n : 0,
      meanBankruptQuarter: bq.length ? mean(bq) : null,
      meanLeverage: mean(rows.map(({ s }) => s.meanLeverage)),
      peakLeverage: mean(rows.map(({ s }) => s.peakLeverage)),
      luckyWinShare: wins ? winRows.filter(({ s }) => s.rentReceived >= p90).length / wins : 0,
      equityShareOfWins: mean(winRows.map(({ s }) => s.equityShare)),
      hmLoansPerGame: mean(rows.map(({ s }) => s.harbourmasterLoans)),
    };
  });
}

export interface Verdict {
  monotone: boolean;
  maxVsBestModerate: number;
  bestModerate: string;
  maxNoWorseBankruptcy: boolean;
  debtAlwaysRight: boolean;
  interiorOptimum: string | null;
  maxHighestVariance: boolean;
  cycleBeatsFixed: boolean;
}

/** ECONOMY_MATH §14.1 item 4. `fixed` are the fixed-L* labels in increasing order, ending with the max policy. */
export function verdict(stats: PolicyStats[], fixed: readonly string[], cycle: string): Verdict {
  const by = new Map(stats.map((s) => [s.label, s]));
  const wr = fixed.map((l) => by.get(l)?.winRate ?? 0);
  const monotone = wr.every((x, i) => i === 0 || x >= wr[i - 1]!);
  const max = by.get(fixed[fixed.length - 1]!)!;
  const moderate = fixed.slice(1, -2).map((l) => by.get(l)!).filter(Boolean);
  const best = [...moderate].sort((a, b) => b.winRate - a.winRate)[0]!;
  const ratio = best.winRate > 0 ? max.winRate / best.winRate : max.winRate > 0 ? Infinity : 1;
  const noWorse = max.bankruptRate <= best.bankruptRate;
  const fixedStats = fixed.map((l) => by.get(l)!).filter(Boolean);
  const top = [...fixedStats].sort((a, b) => b.winRate - a.winRate)[0]!;
  const interior = top.label !== fixed[0] && top.label !== fixed[fixed.length - 1] ? top.label : null;
  const maxVar = fixedStats.every((s) => s.sdNw <= max.sdNw);
  const cyc = by.get(cycle);
  return {
    monotone,
    maxVsBestModerate: ratio,
    bestModerate: best.label,
    maxNoWorseBankruptcy: noWorse,
    debtAlwaysRight: monotone && ratio >= 1.2 && noWorse,
    interiorOptimum: interior,
    maxHighestVariance: maxVar,
    cycleBeatsFixed: !!cyc && fixedStats.every((s) => cyc.winRate > s.winRate),
  };
}

export interface Calibration {
  games: number;
  errors: number;
  meanQuarters: number;
  /** Stopped by the harness's quarter cap with two or more seats solvent (no winner). */
  unfinished: number;
  lastSolvent: number;
  /** Ended by an enabled instant victory (mayor / monopolist). */
  instantVictory: number;
  bankruptcyQuarterMedian: number | null;
  bankruptSeatShare: number;
  winnerOver30Leverage: number;
  winnerEquityShare: number;
  moneyGrowthBp: number | null;
  meanActions: number;
  meanMs: number;
  refusalsPerGame: number;
}

export function calibration(results: JobResult[]): Calibration {
  const ok = results.filter((r) => !r.outcome.error);
  const bq = ok.flatMap((r) => r.outcome.seats.filter((s) => s.bankrupt && s.bankruptQuarter).map((s) => s.bankruptQuarter!));
  const winners = ok.map((r) => r.outcome.seats.find((s) => s.seat === r.outcome.winner)).filter((s): s is NonNullable<typeof s> => !!s);
  const mg = ok.map((r) => r.outcome.moneyGrowthBpPerYear).filter((x): x is number => x !== null);
  return {
    games: results.length,
    errors: results.length - ok.length,
    meanQuarters: mean(ok.map((r) => r.outcome.quarters)),
    unfinished: ok.filter((r) => r.outcome.unfinished).length,
    lastSolvent: ok.filter((r) => r.outcome.reason === "last solvent magnate").length,
    instantVictory: ok.filter((r) => !r.outcome.unfinished && r.outcome.winner !== null && r.outcome.reason !== "last solvent magnate").length,
    bankruptcyQuarterMedian: bq.length ? median(bq) : null,
    bankruptSeatShare: ok.length ? mean(ok.map((r) => r.outcome.seats.filter((s) => s.bankrupt).length / r.outcome.seats.length)) : 0,
    winnerOver30Leverage: winners.length ? winners.filter((w) => w.peakLeverage > 0.3).length / winners.length : 0,
    winnerEquityShare: mean(winners.map((w) => w.equityShare)),
    moneyGrowthBp: mg.length ? mean(mg) : null,
    meanActions: mean(ok.map((r) => r.outcome.actions)),
    meanMs: mean(ok.map((r) => r.outcome.ms)),
    refusalsPerGame: mean(ok.map((r) => r.outcome.refusals)),
  };
}

/** Win rate (× seats) by policy and by the true phase at the end of the first year. */
export function phaseHeatmap(results: JobResult[], labels: readonly string[]): { phases: string[]; rows: Record<string, Record<string, { idx: number; n: number }>> } {
  const ok = results.filter((r) => !r.outcome.error);
  const phaseOf = (r: JobResult) => r.outcome.phases[3] ?? r.outcome.phases[r.outcome.phases.length - 1] ?? "?";
  const phases = [...new Set(ok.map(phaseOf))].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  const rows: Record<string, Record<string, { idx: number; n: number }>> = {};
  for (const l of labels) {
    rows[l] = {};
    for (const ph of phases) {
      const games = ok.filter((r) => phaseOf(r) === ph);
      const seats = games.flatMap((r) => r.outcome.seats.filter((s) => s.label === l).map((s) => ({ s, r })));
      const wins = seats.filter(({ s, r }) => r.outcome.winner === s.seat).length;
      const N = games[0]?.job.seats ?? 1;
      rows[l]![ph] = { idx: seats.length ? (wins / seats.length) * N : 0, n: seats.length };
    }
  }
  return { phases, rows };
}
const ORDER = ["recovery", "expansion", "boom", "overheating", "contraction", "bust"];
