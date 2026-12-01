/**
 * Tables for the strategy tournament (audit 5). Pure functions of the dumped results.
 */
import { ARCHETYPES as ROUND_ROBIN, ARCHETYPE_TEXT, CONTROLS } from "./mp-strat-archetypes";
const ARCHETYPES = [...ROUND_ROBIN, ...CONTROLS];
import type { SResult } from "./mp-strat-cli";
import type { Comp } from "./mp-strat-game";

const pc = (x: number) => `${(x * 100).toFixed(0)}%`;
const f0 = (x: number | null) => (x === null || !Number.isFinite(x) ? "–" : Math.round(x).toLocaleString("en-GB"));
const f1 = (x: number | null) => (x === null || !Number.isFinite(x) ? "–" : x.toFixed(1));
const f2 = (x: number | null) => (x === null || !Number.isFinite(x) ? "–" : x.toFixed(2));
export function pctl(xs: number[], p: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]!;
}
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

export function groups(rs: SResult[]): Map<string, SResult[]> {
  const m = new Map<string, SResult[]>();
  for (const r of rs) {
    const k = `${r.job.rules}|${r.job.seats}`;
    m.set(k, [...(m.get(k) ?? []), r]);
  }
  return new Map([...m.entries()].sort());
}

function lengthRow(k: string, rs: SResult[]): string {
  const ok = rs.filter((r) => !r.o.error);
  const fin = ok.filter((r) => !r.o.unfinished);
  const q = fin.map((r) => r.o.quarters);
  const t = fin.map((r) => r.o.turns);
  const inst = fin.filter((r) => r.o.reason !== "last solvent magnate");
  const mayor = fin.filter((r) => /Mayor/.test(r.o.reason)).length;
  const mono = fin.filter((r) => /Monopolist/.test(r.o.reason)).length;
  const by200 = ok.filter((r) => !r.o.unfinished && r.o.turns <= 200).length;
  const by300 = ok.filter((r) => !r.o.unfinished && r.o.turns <= 300).length;
  return `| ${k} | ${ok.length}${rs.length - ok.length ? ` (+${rs.length - ok.length} err)` : ""} | ${pc((ok.length - fin.length) / Math.max(1, ok.length))} | ${q.length ? `${f0(pctl(q, 10))} / **${f0(pctl(q, 50))}** / ${f0(pctl(q, 90))}` : "–"} | ${t.length ? `${f0(pctl(t, 10))} / **${f0(pctl(t, 50))}** / ${f0(pctl(t, 90))}` : "–"} | ${pc(by200 / Math.max(1, ok.length))} / ${pc(by300 / Math.max(1, ok.length))} | ${pc(mayor / Math.max(1, ok.length))} | ${pc(mono / Math.max(1, ok.length))} | ${pc(inst.length / Math.max(1, ok.length))} |`;
}

interface ArchStat {
  games: number;
  wins: number;
  expWins: number;
  leadsAtCap: number;
  bankrupt: number;
  bkQ: number[];
  firstOut: number;
  survNw: number[];
  winNw: number[];
}

function archStats(rs: SResult[]): Record<string, ArchStat> {
  const st: Record<string, ArchStat> = {};
  for (const a of ARCHETYPES) st[a] = { games: 0, wins: 0, expWins: 0, leadsAtCap: 0, bankrupt: 0, bkQ: [], firstOut: 0, survNw: [], winNw: [] };
  for (const r of rs) {
    if (r.o.error) continue;
    const n = r.o.seats.length;
    const firstQ = Math.min(...r.o.seats.map((s) => s.bankruptQ ?? Infinity));
    r.o.seats.forEach((s, i) => {
      const x = st[s.label]!;
      x.games += 1;
      if (!r.o.unfinished) x.expWins += 1 / n;
      if (r.o.winner === i) {
        x.wins += 1;
        x.winNw.push(s.finalNw);
      }
      if (r.o.leaderAtCap === i) x.leadsAtCap += 1;
      if (s.bankrupt) {
        x.bankrupt += 1;
        x.bkQ.push(s.bankruptQ ?? 0);
        if (s.bankruptQ === firstQ) x.firstOut += 1;
      } else x.survNw.push(s.finalNw);
    });
  }
  return st;
}

/** Wilson 95% interval half-width for a proportion (approximate). */
function ci(p: number, n: number): number {
  return n > 0 ? 1.96 * Math.sqrt((p * (1 - p)) / n) : NaN;
}

function archTable(rs: SResult[]): string {
  const st = archStats(rs);
  const out = [
    "| Archetype | Seats played | Wins | Win rate (± 95%) | Win index | Bankrupt | First out | Median bankrupt Q | Led at cap (unfinished) | Winner's median NW (ƒ) |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
  ];
  const rows = ARCHETYPES.map((a) => [a, st[a]!] as const).filter(([, x]) => x.games > 0).sort((x, y) => y[1].wins / Math.max(1, y[1].expWins) - x[1].wins / Math.max(1, x[1].expWins));
  for (const [a, x] of rows) {
    const wr = x.wins / Math.max(1, x.games);
    out.push(`| ${a} | ${x.games} | ${x.wins} | ${pc(wr)} ± ${pc(ci(wr, x.games))} | ${f2(x.wins / Math.max(1e-9, x.expWins))} | ${pc(x.bankrupt / Math.max(1, x.games))} | ${pc(x.firstOut / Math.max(1, x.games))} | ${f0(pctl(x.bkQ, 50))} | ${x.leadsAtCap} | ${f0(pctl(x.winNw, 50))} |`);
  }
  return out.join("\n");
}

/** Win reasons by archetype. */
function reasonTable(rs: SResult[]): string {
  const out = ["| Archetype | Last solvent | Mayor | Monopolist |", "|---|---:|---:|---:|"];
  for (const a of ARCHETYPES) {
    let ls = 0, my = 0, mo = 0;
    for (const r of rs) {
      if (r.o.winner === null || r.o.error) continue;
      if (r.o.seats[r.o.winner]!.label !== a) continue;
      if (/Mayor/.test(r.o.reason)) my++;
      else if (/Monopolist/.test(r.o.reason)) mo++;
      else ls++;
    }
    out.push(`| ${a} | ${ls} | ${my} | ${mo} |`);
  }
  return out.join("\n");
}

/** Mean share of gross assets (cash, deeds, equity, bonds+receivables) and median NW at year-ends 1..maxY. */
function compTable(rs: SResult[], years: number[]): string {
  const out = [`| Archetype | ${years.map((y) => `Y${y}: NW (ƒ, median) · cash/deeds/equity/bonds+loans/debt (% of gross)`).join(" | ")} |`, `|---|${years.map(() => "---").join("|")}|`];
  for (const a of ARCHETYPES) {
    const cells = years.map((y) => {
      const rows: Comp[] = [];
      for (const r of rs) for (const s of r.o.seats) if (s.label === a) {
        const c = s.comp.find((x) => x[0] === y * 4);
        if (c) rows.push(c);
      }
      if (rows.length < 5) return "–";
      const nw = pctl(rows.map((c) => c[1]), 50);
      const G = rows.reduce((a, c) => a + Math.max(0, c[2]) + c[3] + c[4] + c[5] + c[6], 0) || 1;
      const sh = (i: number) => rows.reduce((a, c) => a + (i === 5 ? c[5] + c[6] : i === 2 ? Math.max(0, c[2]) : (c[i] ?? 0)), 0) / G;
      return `${f0(nw)} · ${pc(sh(2))}/${pc(sh(3))}/${pc(sh(4))}/${pc(sh(5))}/${pc(sh(7))} (n=${rows.length})`;
    });
    out.push(`| ${a} | ${cells.join(" | ")} |`);
  }
  return out.join("\n");
}

/** Mean ledger flows per seat per year played (florins), by archetype. */
function flowTable(rs: SResult[]): string {
  const keys = ["rentIn", "rentOut", "stipend", "royalty", "dividends", "coupons", "noteLoans", "interest", "landTax", "politics", "commission", "build", "purchase"];
  const out = [`| Archetype | ${keys.join(" | ")} | trades / seat-yr | trade cost / seat-yr |`, `|---|${keys.map(() => "---:").join("|")}|---:|---:|`];
  for (const a of ARCHETYPES) {
    const acc: Record<string, number> = {};
    let yrs = 0, trades = 0, tc = 0;
    for (const r of rs) for (const s of r.o.seats) if (s.label === a) {
      const y = Math.max(0.25, (s.bankruptQ ?? r.o.quarters) / 4);
      yrs += y;
      trades += s.trades;
      tc += s.tradeCost;
      for (const k of keys) acc[k] = (acc[k] ?? 0) + (s.flows[k] ?? 0);
    }
    if (yrs === 0) continue;
    out.push(`| ${a} | ${keys.map((k) => f0((acc[k] ?? 0) / Math.max(1e-9, yrs))).join(" | ")} | ${f1(trades / Math.max(1e-9, yrs))} | ${f0(tc / Math.max(1e-9, yrs))} |`);
  }
  return out.join("\n");
}

function powerTable(rs: SResult[]): string {
  const out = ["| Archetype | Peak councillors at +30 (median / p90 / max) | Seat-games reaching 7 | Tender offers / seat-game | Offers won | Seat-games ever controlling ≥1 / ≥2 companies | Max charters (median) | Seat-games with ≥3 charters + utility |", "|---|---|---:|---:|---:|---|---:|---:|"];
  for (const a of ARCHETYPES) {
    const ss = rs.flatMap((r) => r.o.seats.filter((s) => s.label === a));
    if (!ss.length) continue;
    const mc = ss.map((s) => s.maxControl);
    out.push(`| ${a} | ${f0(pctl(mc, 50))} / ${f0(pctl(mc, 90))} / ${f0(Math.max(...mc))} | ${ss.filter((s) => s.maxControl >= 7).length} | ${f2(mean(ss.map((s) => s.tenders)))} | ${ss.reduce((x, s) => x + s.tendersWon, 0)} | ${ss.filter((s) => s.stakesMax >= 1).length} / ${ss.filter((s) => s.stakesMax >= 2).length} | ${f0(pctl(ss.map((s) => s.chartersMax), 50))} | ${ss.filter((s) => s.chartersMax >= 3 && s.utilitiesMax >= 1).length} |`);
  }
  return out.join("\n");
}

function stockTable(rs: SResult[]): string {
  const out = ["| Rules / seats | Company-games | Price ÷ list, annualised (p25 / median / p75) | Total return incl. dividends, annualised (p25 / median / p75) | Dividend yield / yr (median) | Share of company-games with TR < 0 | Mean price ÷ list at Y1 / Y3 / Y5 / Y8 | Mean TR index at Y1 / Y3 / Y5 / Y8 |", "|---|---:|---|---|---:|---:|---|---|"];
  for (const [k, g] of groups(rs)) {
    const xs = g.filter((r) => !r.o.error).flatMap((r) => r.o.coRet.filter((c) => c.years >= 1));
    const pa = xs.map((c) => Math.exp(c.priceLog / c.years) - 1);
    const ta = xs.map((c) => Math.exp(c.trLog / c.years) - 1);
    const paths = g.filter((r) => !r.o.error).map((r) => r.o.coPath);
    const at = (y: number, i: 0 | 1) => mean(paths.filter((p) => p.length >= y).map((p) => p[y - 1]![i]));
    out.push(`| ${k} | ${xs.length} | ${pa.length ? `${pc(pctl(pa, 25)!)} / **${pc(pctl(pa, 50)!)}** / ${pc(pctl(pa, 75)!)}` : "–"} | ${ta.length ? `${pc(pctl(ta, 25)!)} / **${pc(pctl(ta, 50)!)}** / ${pc(pctl(ta, 75)!)}` : "–"} | ${xs.length ? pc(pctl(xs.map((c) => c.divYield), 50)!) : "–"} | ${pc(ta.filter((x) => x < 0).length / Math.max(1, ta.length))} | ${[1, 3, 5, 8].map((y) => f2(at(y, 0))).join(" / ")} | ${[1, 3, 5, 8].map((y) => f2(at(y, 1))).join(" / ")} |`);
  }
  return out.join("\n");
}

/** Pairwise: win rate of row archetype in games where column archetype also sat. */
function pairTable(rs: SResult[]): string {
  const out = [`| Row wins when col present | ${ARCHETYPES.join(" | ")} |`, `|---|${ARCHETYPES.map(() => "---:").join("|")}|`];
  for (const a of ARCHETYPES) {
    const cells = ARCHETYPES.map((b) => {
      if (a === b) return "–";
      const g = rs.filter((r) => !r.o.error && !r.o.unfinished && r.o.seats.some((s) => s.label === a) && r.o.seats.some((s) => s.label === b));
      if (!g.length) return "–";
      const w = g.filter((r) => r.o.winner !== null && r.o.seats[r.o.winner]!.label === a).length;
      return pc(w / g.length);
    });
    out.push(`| ${a} | ${cells.join(" | ")} |`);
  }
  return out.join("\n");
}

export function buildStratReport(rs: SResult[], wall: number): string {
  const out: string[] = [];
  out.push(`# Strategy tournament (raw tables)`);
  out.push("");
  out.push(`${rs.length} games, ${(wall / 60).toFixed(1)} min of wall-clock. Errors: ${rs.filter((r) => r.o.error).length}.`);
  out.push("");
  for (const a of ARCHETYPES) out.push(`- **${a}**: ${ARCHETYPE_TEXT[a]}`);
  out.push("");
  out.push("## Length and endings");
  out.push("");
  out.push("| Rules \\| seats | Games | Unfinished at cap | Quarters p10 / **p50** / p90 (finished) | Turns p10 / **p50** / p90 (finished) | Finished within 200 / 300 turns | Mayor | Monopolist | Any instant |");
  out.push("|---|---:|---:|---|---|---:|---:|---:|---:|");
  for (const [k, g] of groups(rs)) out.push(lengthRow(k, g));
  out.push("");
  for (const [k, g] of groups(rs)) {
    out.push(`## ${k.replace("|", ", ")} seats`);
    out.push("");
    out.push(archTable(g));
    out.push("");
    out.push(reasonTable(g));
    out.push("");
    out.push("Net worth make-up by year end (survivors at that year end):");
    out.push("");
    out.push(compTable(g, [1, 2, 4, 6, 8]));
    out.push("");
    out.push("Ledger flows per seat-year (ƒ, + = received):");
    out.push("");
    out.push(flowTable(g));
    out.push("");
    out.push(powerTable(g));
    out.push("");
    out.push(pairTable(g));
    out.push("");
  }
  out.push("## Stock returns");
  out.push("");
  out.push(stockTable(rs));
  out.push("");
  const errs = rs.filter((r) => r.o.error);
  if (errs.length) {
    out.push("## Errors");
    for (const e of errs.slice(0, 15)) out.push(`- ${e.job.rules} ${e.job.seats}s seed ${e.job.seed} [${e.job.labels.join(",")}]: ${e.o.error}`);
  }
  return out.join("\n");
}
