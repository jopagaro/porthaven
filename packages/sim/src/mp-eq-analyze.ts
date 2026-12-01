/**
 * Equities audit tables from mp-eq-cli JSON dumps.
 *   node --experimental-strip-types packages/sim/src/mp-eq-analyze.ts a.json[,b.json] [--variants E0,EB] > out.md
 */
import { readFileSync } from "node:fs";

declare const process: { argv: string[]; stdout: { write(s: string): void } };

type CoQ = { p: number; f: number; d: number; e: number; eps4: number; pe: number; cash: number; n: number; payout: number; muni: 0 | 1; held: number; short: number };
type MacroQ = { q: number; phase: string; baseBp: number; rf4: number; rf16: number; B: number; lvi: number[]; taxBp: number; active: number; turns: number };
type G = {
  seed: number; seats: number; labels: string[]; winner: string | null; quarters: number; turns: number; error: string | null; unfinished: boolean;
  tickers: string[]; list: Record<string, number>; macro: MacroQ[]; co: Record<string, CoQ[]>; prop: Array<Record<string, [number, number, number]>>;
  seatQ: Array<Array<[number, number, number] | null>>; trades: Record<string, number>; bankruptQ: Record<string, number>;
};
type R = { variant: string; seats: number; block: number; rotation: number; err: string | null; g: G | null };

const files = (process.argv[2] ?? "").split(",").filter(Boolean);
const vi = process.argv.indexOf("--variants");
const only = vi >= 0 ? process.argv[vi + 1]!.split(",") : null;
const all: R[] = [];
for (const f of files) all.push(...(JSON.parse(readFileSync(f, "utf8")) as { results: R[] }).results);
const rs = all.filter((r) => r.g && !r.g.error && (!only || only.includes(r.variant)));
const errs = all.filter((r) => !r.g || r.g.error);

const out: string[] = [];
const w = (s = "") => out.push(s);
const pct = (x: number, d = 1) => (Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : "—");
const f2 = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : "—");
const q = (a: number[], p: number) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const i = (s.length - 1) * p;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo]! + (s[hi]! - s[lo]!) * (i - lo);
};
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const sd = (a: number[]) => {
  const m = mean(a);
  return a.length > 1 ? Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1)) : NaN;
};
const FOUNDERS = ["PTC", "PWW", "GLC", "FSI", "HSL", "MBP", "PGZ", "CHR"];
const PHASES = ["recovery", "expansion", "boom", "overheating", "contraction", "bust"];

const groups = new Map<string, G[]>();
for (const r of rs) {
  const k = `${r.variant}|${r.seats}`;
  groups.set(k, [...(groups.get(k) ?? []), r.g!]);
}
const vlist = [...new Set(rs.map((r) => r.variant))];
const slist = [...new Set(rs.map((r) => r.seats))].sort();

w(`Games: ${rs.length} (errors ${errs.length}${errs.length ? `: ${errs.slice(0, 3).map((e) => e.err ?? e.g?.error).join(" | ")}` : ""})`);
w();

/** Quarter index i (0-based) → price/TR series per company per game. Q0 = listing. */
function series(g: G, t: string): { p: number[]; tr: number[]; d: number[] } | null {
  const c = g.co[t];
  if (!c || !c.length) return null;
  const p = [g.list[t]!];
  const tr = [1];
  const d = [0];
  for (let i = 0; i < c.length; i++) {
    const x = c[i]!;
    const prev = p[p.length - 1]!;
    p.push(x.p);
    d.push(x.d);
    tr.push(tr[tr.length - 1]! * ((x.p + x.d) / prev));
  }
  return { p, tr, d };
}

/** Quarter index at which the game passed `turns` total turns (1-based quarter count), or null. */
function quarterAtTurns(g: G, turns: number): number | null {
  for (const m of g.macro) if (m.turns >= turns) return m.q;
  return null;
}

for (const s of slist) {
  for (const v of vlist) {
    const gs = groups.get(`${v}|${s}`) ?? [];
    if (!gs.length) continue;
    w(`## ${v}, ${s} seats (${gs.length} games)`);
    w();
    const Qs = gs.map((g) => g.macro.length);
    const Ts = gs.map((g) => g.turns);
    w(`- Length: quarters p50 ${q(Qs, 0.5)} / p90 ${q(Qs, 0.9)}; turns p50 ${q(Ts, 0.5)} / p90 ${q(Ts, 0.9)}; unfinished at cap ${gs.filter((g) => g.unfinished).length}`);
    const reach200 = gs.filter((g) => quarterAtTurns(g, 200) !== null);
    w(`- Games reaching 200 turns: ${reach200.length} (${pct(reach200.length / gs.length, 0)}); quarter at turn 200: p50 ${q(reach200.map((g) => quarterAtTurns(g, 200)!), 0.5)}`);
    const wins = new Map<string, number>();
    for (const g of gs) if (g.winner) wins.set(g.winner, (wins.get(g.winner) ?? 0) + 1);
    w(`- Wins by rival: ${[...wins.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", ")}`);
    w();

    // ---------------- Price relative to listing and total-return index at quarter checkpoints
    const cps = [4, 8, 12, 16, 20, 24, 32, 40];
    w("**Price ÷ listing (median [p10–p90]) and total return incl. dividends (median), at quarter ends, games still running**");
    w();
    w(`| Ticker | ${cps.map((c) => `Q${c}`).join(" | ")} |`);
    w(`|---|${cps.map(() => "---").join("|")}|`);
    const basketTR: Record<number, number[]> = {};
    const basketP: Record<number, number[]> = {};
    for (const t of FOUNDERS) {
      const cells = cps.map((cp) => {
        const pr: number[] = [];
        const trs: number[] = [];
        for (const g of gs) {
          const sr = series(g, t);
          if (!sr || sr.p.length <= cp) continue;
          pr.push(sr.p[cp]! / sr.p[0]!);
          trs.push(sr.tr[cp]!);
        }
        if (pr.length < 10) return "—";
        return `${f2(q(pr, 0.5))} [${f2(q(pr, 0.1))}–${f2(q(pr, 0.9))}] TR ${f2(q(trs, 0.5))}`;
      });
      w(`| ${t} | ${cells.join(" | ")} |`);
    }
    for (const g of gs)
      for (const cp of cps) {
        const trs: number[] = [];
        const ps: number[] = [];
        for (const t of FOUNDERS) {
          const sr = series(g, t);
          if (!sr || sr.p.length <= cp) continue;
          trs.push(sr.tr[cp]!);
          ps.push(sr.p[cp]! / sr.p[0]!);
        }
        if (trs.length === FOUNDERS.length) {
          (basketTR[cp] ??= []).push(mean(trs));
          (basketP[cp] ??= []).push(mean(ps));
        }
      }
    w(`| **EW basket TR** | ${cps.map((cp) => (basketTR[cp] && basketTR[cp]!.length >= 10 ? `${f2(q(basketTR[cp]!, 0.5))} [${f2(q(basketTR[cp]!, 0.1))}–${f2(q(basketTR[cp]!, 0.9))}] mean ${f2(mean(basketTR[cp]!))}, n=${basketTR[cp]!.length}` : "—")).join(" | ")} |`);
    w(`| EW basket price | ${cps.map((cp) => (basketP[cp] && basketP[cp]!.length >= 10 ? `${f2(q(basketP[cp]!, 0.5))} mean ${f2(mean(basketP[cp]!))}` : "—")).join(" | ")} |`);
    w();

    // ---------------- Quarterly return stats by company and by phase
    const qr: Record<string, number[]> = {};
    const qrPhase: Record<string, number[]> = {};
    const dy: Record<string, number[]> = {};
    const gapAll: Record<string, number[]> = {};
    const dEps: number[] = [], dPe: number[] = [], dGap: number[] = [], dLogP: number[] = [];
    const peByPhase: Record<string, number[]> = {};
    for (const g of gs) {
      for (const t of FOUNDERS) {
        const c = g.co[t];
        if (!c) continue;
        let prevP = g.list[t]!;
        let prev: CoQ | null = null;
        for (let i = 0; i < c.length; i++) {
          const x = c[i]!;
          if (x.muni) break;
          const r = (x.p + x.d) / prevP - 1;
          (qr[t] ??= []).push(r);
          const ph = g.macro[i]?.phase ?? "?";
          (qrPhase[ph] ??= []).push(r);
          (dy[t] ??= []).push(x.d / prevP);
          (gapAll[t] ??= []).push(Math.log(x.p / Math.max(1, x.f)));
          if (t !== "PWW" && t !== "GLC") (peByPhase[ph] ??= []).push(x.pe);
          if (prev && prev.eps4 > 0 && x.eps4 > 0 && prev.pe > 0 && x.pe > 0 && t !== "PWW" && t !== "GLC") {
            dEps.push(Math.log(x.eps4 / prev.eps4));
            dPe.push(Math.log(x.pe / prev.pe));
            dGap.push(Math.log(x.p / x.f) - Math.log(prev.p / prev.f));
            dLogP.push(Math.log(x.p / prev.p));
          }
          prevP = x.p;
          prev = x;
        }
      }
    }
    w("**Quarterly total return per company (all quarters of all games, until municipalised)**");
    w();
    w("| Ticker | mean q TR | median | sd | ann. mean (×4) | ann. sd (×2) | div yield / q | ln(P/F) median [p10–p90] | P(q TR<0) |");
    w("|---|---|---|---|---|---|---|---|---|");
    for (const t of FOUNDERS) {
      const a = qr[t] ?? [];
      w(`| ${t} | ${pct(mean(a), 2)} | ${pct(q(a, 0.5), 2)} | ${pct(sd(a))} | ${pct(4 * mean(a))} | ${pct(2 * sd(a))} | ${pct(mean(dy[t] ?? []), 2)} | ${f2(q(gapAll[t] ?? [], 0.5), 3)} [${f2(q(gapAll[t] ?? [], 0.1), 2)}–${f2(q(gapAll[t] ?? [], 0.9), 2)}] | ${pct((a.filter((x) => x < 0).length) / a.length, 0)} |`);
    }
    w();
    w("**By macro phase (quarter's phase at quarter end; all eight founders pooled)**");
    w();
    w("| Phase | n | mean q TR | median | sd | cyclical P/E median [p10–p90] |");
    w("|---|---|---|---|---|---|");
    for (const ph of PHASES) {
      const a = qrPhase[ph] ?? [];
      const pe = peByPhase[ph] ?? [];
      w(`| ${ph} | ${a.length} | ${pct(mean(a), 2)} | ${pct(q(a, 0.5), 2)} | ${pct(sd(a))} | ${f2(q(pe, 0.5), 1)} [${f2(q(pe, 0.1), 1)}–${f2(q(pe, 0.9), 1)}] |`);
    }
    w();
    w(`**Decomposition of quarterly Δln P (cyclicals, quarters with positive trailing EPS):** Δln P mean ${f2(mean(dLogP), 4)} = Δln EPS₄ ${f2(mean(dEps), 4)} + Δln PE ${f2(mean(dPe), 4)} + Δln(P/F) ${f2(mean(dGap), 4)} (n=${dLogP.length}); sd: ${f2(sd(dLogP), 3)} = sd ${f2(sd(dEps), 3)} / ${f2(sd(dPe), 3)} / ${f2(sd(dGap), 3)}`);
    w();

    // ---------------- Forward returns by entry quarter and by phase at entry (EW basket, total return)
    {
      const ks = [1, 4, 8, 12, 16, 20, 24];
      w("**Buy the EW basket at the end of quarter k, hold h quarters: TR multiple median / mean, and share of cases beating rolled city bonds**");
      w();
      w(`| Entry k | ${[4, 8].map((h) => `h=${h}: median / mean / P(beat bonds) / n`).join(" | ")} |`);
      w("|---|---|---|");
      const byPh: Record<string, Array<[number, number]>> = {};
      for (const k of ks) {
        const cells = [4, 8].map((h) => {
          const a: number[] = [];
          let beat = 0;
          for (const g of gs) {
            if (g.macro.length < k + h) continue;
            const trs: number[] = [];
            for (const t of FOUNDERS) {
              const sr = series(g, t);
              if (!sr || sr.tr.length <= k + h) continue;
              trs.push(sr.tr[k + h]! / sr.tr[k]!);
            }
            if (trs.length !== FOUNDERS.length) continue;
            const m = mean(trs);
            let b = 1;
            for (let i = k; i < k + h; i++) b *= 1 + g.macro[i - 1]!.rf4 / 40000;
            a.push(m);
            if (m > b) beat += 1;
          }
          return a.length >= 10 ? `${f2(q(a, 0.5))} / ${f2(mean(a))} / ${pct(beat / a.length, 0)} / ${a.length}` : "—";
        });
        w(`| ${k} | ${cells.join(" | ")} |`);
      }
      for (const g of gs)
        for (let k = 1; k + 4 <= g.macro.length; k++) {
          const trs: number[] = [];
          for (const t of FOUNDERS) {
            const sr = series(g, t);
            if (!sr || sr.tr.length <= k + 4) continue;
            trs.push(sr.tr[k + 4]! / sr.tr[k]!);
          }
          if (trs.length !== FOUNDERS.length) continue;
          let b = 1;
          for (let i = k; i < k + 4; i++) b *= 1 + g.macro[i - 1]!.rf4 / 40000;
          (byPh[g.macro[k - 1]!.phase] ??= []).push([mean(trs), b]);
        }
      w();
      w(`- 4-quarter EW basket TR by (hidden) phase at entry, mean (P beat bonds): ${PHASES.map((ph) => { const a = byPh[ph] ?? []; return `${ph} ${f2(mean(a.map((x) => x[0])))} (${pct(a.filter((x) => x[0] > x[1]).length / Math.max(1, a.length), 0)}, n=${a.length})`; }).join("; ")}`);
      const allA = Object.values(byPh).flat();
      w(`- Pooled over every entry quarter: mean 4q TR ${f2(mean(allA.map((x) => x[0])))}, median ${f2(q(allA.map((x) => x[0]), 0.5))}, sd ${f2(sd(allA.map((x) => x[0])))}; bonds mean ${f2(mean(allA.map((x) => x[1])))}; P(beat bonds) ${pct(allA.filter((x) => x[0] > x[1]).length / Math.max(1, allA.length), 0)}`);
      w();
    }

    // ---------------- Drawdowns: per game per company max drawdown of TR over the game
    const mdd: number[] = [];
    for (const g of gs)
      for (const t of FOUNDERS) {
        const sr = series(g, t);
        if (!sr || sr.tr.length < 5) continue;
        let peak = 0, dd = 0;
        for (const x of sr.tr) {
          peak = Math.max(peak, x);
          dd = Math.max(dd, 1 - x / peak);
        }
        mdd.push(dd);
      }
    w(`- Max drawdown of a single stock's total return within a game: median ${pct(q(mdd, 0.5), 0)}, p90 ${pct(q(mdd, 0.9), 0)}`);

    // ---------------- Buy-and-hold to turn 200 (or game end) vs alternatives
    const H = (g: G) => quarterAtTurns(g, 200) ?? g.macro.length;
    const bh: Record<string, number[]> = { basket: [], bond: [], cash: [], L0: [], L0c: [], L1: [], L2: [], L3: [], L4: [], lvi: [] };
    const perT: Record<string, number[]> = {};
    for (const g of gs) {
      const h = H(g);
      if (h < 4) continue;
      const trs: number[] = [];
      for (const t of FOUNDERS) {
        const sr = series(g, t);
        if (!sr || sr.tr.length <= h) continue;
        // Bought at listing with 1% half-spread + 1% commission? Opening bell is free; report gross.
        trs.push(sr.tr[h]!);
        (perT[t] ??= []).push(sr.tr[h]!);
      }
      if (trs.length === FOUNDERS.length) bh.basket!.push(mean(trs));
      // City bond: roll 4-quarter bills at the 4q risk-free yield (annual bp) set at the start of each quarter.
      let b = 1;
      for (let i = 0; i < h; i++) b *= 1 + (i === 0 ? 400 + 19 : g.macro[i - 1]!.rf4) / 40000;
      bh.bond!.push(b);
      bh.cash!.push(1);
      // Property buckets: income yield (rent ÷ assessed − land tax) compounded, plus mean LVI change.
      const lviEnd = mean(g.macro[h - 1]!.lvi);
      bh.lvi!.push(lviEnd);
      for (const k of ["L0", "L0c", "L1", "L2", "L3", "L4"]) {
        let inc = 0, n = 0;
        for (let i = 0; i < h; i++) {
          const row = g.prop[i]?.[k];
          if (!row || row[0] <= 0) continue;
          inc += row[1] / row[0] - (g.macro[i]!.taxBp ?? 100) / 10000;
          n += 1;
        }
        if (n >= Math.max(2, h / 3)) bh[k]!.push(1 + (inc / n) * h + (lviEnd - 1)); // mean income/q × h + appreciation (simple)
      }
    }
    w();
    w(`**Buy at the start (listing price, no costs) and hold to turn 200 (or the game's end if sooner): wealth multiple, median [p10–p90] (mean)**`);
    w();
    w("| Holding | median | p10 | p90 | mean | P(< 1) |");
    w("|---|---|---|---|---|---|");
    const row = (name: string, a: number[]) => w(`| ${name} | ${f2(q(a, 0.5))} | ${f2(q(a, 0.1))} | ${f2(q(a, 0.9))} | ${f2(mean(a))} | ${pct(a.filter((x) => x < 1).length / Math.max(1, a.length), 0)} |`);
    row("EW basket of 8 (TR)", bh.basket!);
    for (const t of FOUNDERS) row(`  ${t} (TR)`, perT[t] ?? []);
    row("Cash", bh.cash!);
    row("City bonds (roll 4q)", bh.bond!);
    row("Mean ward LVI (land appreciation only)", bh.lvi!);
    for (const k of ["L0", "L0c", "L1", "L2", "L3", "L4"]) row(`Lot ${k}: income − tax + LVI (on assessed)`, bh[k]!);
    w();
    // Quarterly property income yields by bucket
    const yb: Record<string, number[]> = {};
    for (const g of gs)
      for (let i = 0; i < g.prop.length; i++)
        for (const [k, row] of Object.entries(g.prop[i]!)) if (row[0] > 0) (yb[k] ??= []).push(row[1] / row[0]);
    w(`- Property gross rent yield per quarter on assessed value (mean over owner-quarters, pooled): ${["L0", "L0c", "L1", "L2", "L3", "L4"].map((k) => `${k} ${pct(mean(yb[k] ?? []), 1)}`).join(", ")}; land tax ${pct(mean(gs.flatMap((g) => g.macro.map((m) => m.taxBp / 10000))), 2)}/q`);
    const B = gs.flatMap((g) => g.macro.filter((m) => m.q === 12).map((m) => m.B));
    w(`- Building count B at Q12: median ${q(B, 0.5)}; at Q20: ${q(gs.flatMap((g) => g.macro.filter((m) => m.q === 20).map((m) => m.B)), 0.5)}`);
    const rf = gs.flatMap((g) => g.macro.map((m) => m.rf4));
    w(`- 4-quarter city yield (annual): mean ${f2(mean(rf) / 100, 2)}%`);
    // Trading and ownership
    const tr = gs.map((g) => g.trades);
    w(`- Seat trading per game: buys ${f2(mean(tr.map((t) => t.buyN!)), 1)} (ƒ${f2(mean(tr.map((t) => t.buys!)) / 100, 0)}), sells ${f2(mean(tr.map((t) => t.sellN!)), 1)} (ƒ${f2(mean(tr.map((t) => t.sells!)) / 100, 0)}), commission ƒ${f2(mean(tr.map((t) => t.commission!)) / 100, 0)}, dividends received ƒ${f2(mean(tr.map((t) => t.divs!)) / 100, 0)}; shorts ${f2(mean(tr.map((t) => t.shorts!)), 2)}, tender offers ${f2(mean(tr.map((t) => t.tenders!)), 2)}, IPOs ${f2(mean(tr.map((t) => t.ipos!)), 2)}, payout changes ${f2(mean(tr.map((t) => t.payoutSets!)), 2)}`);
    const heldShare: number[] = [];
    const cashPerShare: number[] = [];
    for (const g of gs)
      for (const t of FOUNDERS) {
        const c = g.co[t] ?? [];
        const last = c[Math.min(c.length, 12) - 1];
        if (last) {
          heldShare.push(last.held / Math.max(1, last.n));
          cashPerShare.push(last.cash / Math.max(1, last.n) / Math.max(1, last.p));
        }
      }
    w(`- At Q12 (or game end): seats hold ${pct(mean(heldShare), 0)} of each company on average (median ${pct(q(heldShare, 0.5), 0)}); company cash per share ÷ share price: median ${pct(q(cashPerShare, 0.5), 0)} [p90 ${pct(q(cashPerShare, 0.9), 0)}]`);
    // Equity share of seat wealth
    const eqs: number[] = [];
    for (const g of gs) for (const row of g.seatQ) for (const x of row) if (x && x[0] + x[2] > 0) eqs.push(x[1] / (x[0] + x[2]));
    w(`- Seat equity ÷ gross assets (seat-quarters): mean ${pct(mean(eqs), 0)}`);
    w();
  }
}
process.stdout.write(out.join("\n") + "\n");
