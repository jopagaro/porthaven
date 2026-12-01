/**
 * Tables for the M1 multiplayer study from mp-sim JSON files.
 *
 *   node --experimental-strip-types packages/sim/src/mp-sim-report.ts a.json b.json ... > out.md
 */
import { readFileSync } from "node:fs";

interface Seat {
  label: string; bankrupt: boolean; bankruptTurn: number | null; worth: number; mix: number[]; maxKeys: number; maxControl: number; chairsMax: number;
  trades: number; tradeCost: number; tradeVolume: number; peakWorth: number; tenders: number; tendersWon: number; levyPaid: number; dividends: number;
  rentIn: number; rentOut: number; lent: number; received: number; borrowedTable: number; blockBuys: number; bondBuys: number; bondSells: number; signedDeed: number; signedOther: number; proposed: number;
}
interface O {
  seed: number; startPhase: string; quarters: number; turns: number; ending: string; winner: number | null; winnerWasRichest: boolean | null; richestAtQ8: number | null; error: string | null;
  seats: Seat[]; cos: Array<{ t: string; years: number; trLog: number; priceLog: number; sdQ: number; divYield: number }>; basketTR: number; bondIndex: number; maxPayment: number; knockouts: number; bankruptcies: number;
  writeOffResidual: number; clawed: number; money0: number; moneyEnd: number; levyTotal: number; chairCreditPeak: number; forfeited: number; notesOutstanding: number;
  loans: { requests: number; won: number; principal: number; rateSum: number; pledged: number; noBid: number; byLender: Record<string, [number, number]> };
  tenders: Array<[number, number]>;
}
interface R { job: { rules: string; seats: number; group: string; labels: string[]; mode: string }; o: O }

const files = process.argv.slice(2);
const all: R[] = [];
for (const f of files) all.push(...(JSON.parse(readFileSync(f, "utf8")) as { results: R[] }).results);
const ok = all.filter((r) => !r.o.error);

const RULE_ORDER = ["V0", "Cr", "C0", "M1", "M1-A", "M1-B", "M1-C", "M1-L30", "M1-A30"];
const by = <T,>(xs: T[], k: (x: T) => string): Map<string, T[]> => {
  const m = new Map<string, T[]>();
  for (const x of xs) (m.get(k(x)) ?? m.set(k(x), []).get(k(x))!).push(x);
  return m;
};
const q = (xs: number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))]!;
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : NaN);
const pc = (x: number, d = 0) => (Number.isFinite(x) ? `${(100 * x).toFixed(d)}%` : "–");
const f0 = (x: number) => (Number.isFinite(x) ? Math.round(x).toLocaleString("en-GB") : "–");
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : "–");
const f2 = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : "–");
const rulesIn = (rs: R[]) => RULE_ORDER.filter((r) => rs.some((x) => x.job.rules === r));
const out: string[] = [];
const P = (s = "") => out.push(s);
const table = (head: string[], rows: string[][]) => {
  P(`| ${head.join(" | ")} |`);
  P(`|${head.map((_, i) => (i === 0 ? "---" : "---:")).join("|")}|`);
  for (const r of rows) P(`| ${r.join(" | ")} |`);
  P();
};

P(`Games: ${all.length} (errors ${all.length - ok.length}). Files: ${files.join(", ")}`);
P();
const groups = [...by(ok, (r) => r.job.group).keys()].sort();

for (const g of groups) {
  const rs = ok.filter((r) => r.job.group === g);
  const rules = rulesIn(rs);
  const n = rs[0]!.job.seats;
  P(`## ${g} (${n} seats)`);
  P();
  // Pacing and endings.
  const rows: string[][] = [];
  for (const rule of rules) {
    const x = rs.filter((r) => r.job.rules === rule);
    const t = x.map((r) => r.o.turns);
    const end = (e: string) => x.filter((r) => r.o.ending === e).length / x.length;
    const waits: number[] = [];
    for (const r of x) for (const s of r.o.seats) if (s.bankrupt && s.bankruptTurn !== null) waits.push(r.o.turns - s.bankruptTurn);
    rows.push([rule, String(x.length), f0(q(t, 0.5)), f0(q(t, 0.9)), pc(x.filter((r) => r.o.turns <= 215).length / x.length), pc(end("bell")), pc(end("halfTable")), pc(end("keys")), pc(end("mayor")), pc(end("monopolist")), pc(end("lastSolvent")), pc(end("unfinished")), f0(q(waits, 0.5))]);
  }
  P("**Pacing and endings**");
  P();
  table(["Rules", "Games", "Turns p50", "p90", "≤215 turns", "Bell Q12", "Half-table", "Keys", "Mayor", "Monopolist", "Last solvent", "Unfinished", "Bankrupt waits p50"], rows);

  // Money and knockouts.
  const rows2: string[][] = [];
  for (const rule of rules) {
    const x = rs.filter((r) => r.job.rules === rule);
    const mp = x.map((r) => r.o.maxPayment / 2000);
    const bk = x.reduce((a, r) => a + r.o.bankruptcies, 0);
    const growth = x.map((r) => Math.pow(Math.max(1e-6, r.o.moneyEnd) / Math.max(1, r.o.money0), 4 / Math.max(1, r.o.quarters)) - 1);
    rows2.push([rule, f2(q(mp, 0.5)), f2(q(mp, 0.9)), f2(Math.max(...mp)), pc(x.filter((r) => r.o.knockouts > 0).length / x.length), f2(bk / x.length), f0(x.reduce((a, r) => a + r.o.writeOffResidual, 0) / Math.max(1, bk)), f0(x.reduce((a, r) => a + r.o.clawed, 0) / Math.max(1, bk)), pc(q(growth, 0.5), 1), f0(mean(x.map((r) => r.o.levyTotal))), f0(mean(x.map((r) => r.o.seats.reduce((a, s) => a + s.dividends, 0))))]);
  }
  P("**Knockouts and money** (payments × starting cash ƒ2,000; write-offs per bankruptcy; money = seats' + companies' cash)");
  P();
  table(["Rules", "Largest payment p50", "p90", "max", "Games with a ≥ƒ1k knockout", "Bankruptcies/game", "Exchequer write-off ƒ/bk", "Clawed back ƒ/bk", "Money growth/yr p50", "Levy ƒ/game", "Dividends to seats ƒ/game"], rows2);

  // Stocks.
  const rows3: string[][] = [];
  for (const rule of rules) {
    const x = rs.filter((r) => r.job.rules === rule);
    const cos = x.flatMap((r) => r.o.cos.filter((c) => c.years >= 1));
    const tr = cos.map((c) => Math.exp(c.trLog / c.years) - 1);
    const pr = cos.map((c) => Math.exp(c.priceLog / c.years) - 1);
    const sd = cos.map((c) => c.sdQ * 2);
    const bas = x.map((r) => r.o.basketTR);
    const yrs = x.map((r) => Math.max(0.25, r.o.quarters / 4));
    const basY = x.map((r, i) => Math.pow(r.o.basketTR, 1 / yrs[i]!) - 1);
    rows3.push([rule, pc(q(tr, 0.5), 1), pc(q(pr, 0.5), 1), pc(mean(cos.map((c) => c.divYield)), 1), pc(cos.filter((c) => c.trLog < 0).length / cos.length), pc(q(sd, 0.5)), f2(q(bas, 0.5)), f2(q(bas, 0.1)), pc(q(basY, 0.5), 1), pc(x.filter((r) => r.o.basketTR > r.o.bondIndex).length / x.length), f2(q(x.map((r) => r.o.bondIndex), 0.5))]);
  }
  P("**Stocks** (company total return a year incl. dividends; σ = annualised s.d. of quarterly log total returns; basket = equal-weight, whole game)");
  P();
  table(["Rules", "Company TR/yr p50", "Price/yr p50", "Div yield/yr", "Company-games TR<0", "σ/yr p50", "Basket ×, p50", "p10", "Basket/yr p50", "Basket beats rolled bonds", "Bond index p50"], rows3);

  // By start phase (M1 family).
  const m1r = rules.filter((r) => r.startsWith("M1"));
  if (m1r.length) {
    const rowsP: string[][] = [];
    for (const rule of m1r) {
      const x = rs.filter((r) => r.job.rules === rule);
      for (const ph of ["recovery", "expansion", "boom", "contraction"]) {
        const y = x.filter((r) => r.o.startPhase === ph);
        if (!y.length) continue;
        const cos = y.flatMap((r) => r.o.cos.filter((c) => c.years >= 1));
        const tr = cos.map((c) => Math.exp(c.trLog / c.years) - 1);
        rowsP.push([rule, ph, String(y.length), pc(q(tr, 0.5), 1), f2(q(y.map((r) => r.o.basketTR), 0.5)), pc(y.filter((r) => r.o.basketTR > r.o.bondIndex).length / y.length)]);
      }
    }
    P("**Stocks by opening phase**");
    P();
    table(["Rules", "Start", "Games", "Company TR/yr p50", "Basket × p50", "Beats bonds"], rowsP);
  }

  // Credit, bonds, deals, control.
  const rows4: string[][] = [];
  for (const rule of rules) {
    const x = rs.filter((r) => r.job.rules === rule);
    const req = x.reduce((a, r) => a + r.o.loans.requests, 0);
    const won = x.reduce((a, r) => a + r.o.loans.won, 0);
    const prin = x.reduce((a, r) => a + r.o.loans.principal, 0) / 100;
    const rate = x.reduce((a, r) => a + r.o.loans.rateSum, 0) / Math.max(1, x.reduce((a, r) => a + r.o.loans.principal, 0));
    const pled = x.reduce((a, r) => a + r.o.loans.pledged, 0);
    const lent = x.reduce((a, r) => a + r.o.seats.reduce((b, s) => b + s.lent, 0), 0);
    const rec = x.reduce((a, r) => a + r.o.seats.reduce((b, s) => b + s.received, 0), 0);
    const outst = x.reduce((a, r) => a + r.o.notesOutstanding + r.o.forfeited, 0);
    const bonds = x.reduce((a, r) => a + r.o.seats.reduce((b, s) => b + s.bondBuys, 0), 0);
    const bondSeats = x.reduce((a, r) => a + r.o.seats.filter((s) => s.bondBuys > 0).length, 0) / x.reduce((a, r) => a + r.o.seats.length, 0);
    rows4.push([rule, f1(req / x.length), pc(won / Math.max(1, req)), f0(prin / x.length), f2(rate / 100) + "%", pc(pled / Math.max(1, won)), lent > 0 ? f2((rec + outst) / lent) : "–", f1(bonds / x.length), pc(bondSeats)]);
  }
  P("**Credit and bonds** (table loans = R11 auction notes; lender return = (payments received + notes outstanding at the end + forfeited pledges at assessed value) ÷ lent, all contract loans)");
  P();
  table(["Rules", "Loan requests/game", "Won by a seat", "Table principal ƒ/game", "Mean rate (yr)", "Pledged", "Lender return ×", "City-bond units bought/game", "Seats buying bonds"], rows4);

  const rows5: string[][] = [];
  for (const rule of rules) {
    const x = rs.filter((r) => r.job.rules === rule);
    const tend = x.flatMap((r) => r.o.tenders);
    const deeds = x.reduce((a, r) => a + r.o.seats.reduce((b, s) => b + s.signedDeed, 0), 0);
    const other = x.reduce((a, r) => a + r.o.seats.reduce((b, s) => b + s.signedOther, 0), 0);
    const blocks = x.reduce((a, r) => a + r.o.seats.reduce((b, s) => b + s.blockBuys, 0), 0);
    const k4 = x.filter((r) => r.o.seats.some((s) => s.maxKeys >= 4)).length;
    const k6 = x.filter((r) => r.o.seats.some((s) => s.maxKeys >= 6)).length;
    const ch = x.filter((r) => r.o.seats.some((s) => s.chairsMax >= 1)).length;
    const tc = x.flatMap((r) => r.o.seats.filter((s) => s.tradeVolume > 0).map((s) => s.tradeCost / s.tradeVolume));
    const tcp = x.flatMap((r) => r.o.seats.filter((s) => s.trades > 0).map((s) => s.tradeCost / Math.max(2000, s.peakWorth)));
    rows5.push([rule, f2(deeds / x.length), f2(other / x.length), f2(tend.length / x.length), pc(tend.filter((t) => t[1]).length / Math.max(1, tend.length)), f2(q(tend.map((t) => t[0]), 0.5)), pc(ch / x.length), pc(k4 / x.length), pc(k6 / x.length), f2(blocks / x.length), f0(q(x.map((r) => r.o.chairCreditPeak), 0.5)), pc(q(tc, 0.5), 1), pc(q(tcp, 0.5), 1)]);
  }
  P("**Deals, takeovers and Keys** (deed deals = signed Notary contracts transferring a deed; Keys counted for every rule set as charters + 2 × unblocked chairs)");
  P();
  table(["Rules", "Deed deals/game", "Other contracts/game", "Tenders/game", "Tender success", "Tender price ÷ market p50", "Games with a chair", "A seat ≥4 Keys", "A seat ≥6 Keys", "Block buys/game", "Chair credit peak ƒ p50", "Trade cost ÷ volume p50", "Trade cost ÷ peak worth p50"], rows5);

  // Winners' make-up.
  const rows6: string[][] = [];
  for (const rule of rules) {
    const x = rs.filter((r) => r.job.rules === rule && r.o.winner !== null);
    const sum = [0, 0, 0, 0, 0, 0];
    let nW = 0;
    for (const r of x) {
      const s = r.o.seats[r.o.winner!]!;
      if (!s || !s.mix) continue;
      const gross = s.mix[0]! + s.mix[1]! + s.mix[2]! + s.mix[3]! + s.mix[4]!;
      if (gross <= 0) continue;
      for (let i = 0; i < 6; i++) sum[i]! += s.mix[i]! / gross;
      nW += 1;
    }
    const rich = x.filter((r) => r.o.richestAtQ8 !== null);
    const instant = x.filter((r) => r.o.ending === "keys" || r.o.ending === "mayor" || r.o.ending === "monopolist");
    rows6.push([rule, String(nW), pc(sum[0]! / nW), pc(sum[1]! / nW), pc(sum[2]! / nW), pc(sum[3]! / nW), pc(sum[4]! / nW), pc(sum[5]! / nW), f0(q(x.map((r) => r.o.seats[r.o.winner!]?.worth ?? NaN).filter(Number.isFinite), 0.5)), pc(rich.filter((r) => r.o.richestAtQ8 === r.o.winner).length / Math.max(1, rich.length)), instant.length ? pc(instant.filter((r) => r.o.winnerWasRichest).length / instant.length) : "–"]);
  }
  P("**Winners' net worth at the end** (share of gross assets; debt as a share of gross)");
  P();
  table(["Rules", "Winners", "Cash", "Land", "Shares", "City bonds", "Notes", "Debt", "Winner worth ƒ p50", "Richest at Q8 wins", "Instant win by the richest"], rows6);

  // Per label.
  const labels = [...new Set(rs.flatMap((r) => r.job.labels))].sort();
  const rows7: string[][] = [];
  for (const lab of labels) {
    const row = [lab];
    for (const rule of rules) {
      const x = rs.filter((r) => r.job.rules === rule);
      let sg = 0;
      let w = 0;
      let bk = 0;
      for (const r of x)
        r.job.labels.forEach((l, i) => {
          if (l !== lab) return;
          sg += 1;
          if (r.o.winner === i) w += 1;
          if (r.o.seats[i]?.bankrupt) bk += 1;
        });
      row.push(sg ? `${f2((w / sg) * n)} (${pc(w / sg)}, bk ${pc(bk / sg)})` : "–");
    }
    rows7.push(row);
  }
  P("**Win index by player** (win rate × seats; 1.00 = a fair share; win rate and bankruptcy rate in brackets)");
  P();
  table(["Player", ...rules], rows7);

  // Instant-win makers.
  const rows8: string[][] = [];
  for (const rule of rules) {
    const x = rs.filter((r) => r.job.rules === rule);
    const cnt: Record<string, Record<string, number>> = {};
    for (const r of x) {
      if (r.o.winner === null) continue;
      const lab = r.job.labels[r.o.winner]!;
      ((cnt[r.o.ending] ??= {})[lab] = (cnt[r.o.ending]![lab] ?? 0) + 1);
    }
    rows8.push([rule, ...["bell", "halfTable", "keys", "mayor", "monopolist", "lastSolvent"].map((e) => Object.entries(cnt[e] ?? {}).sort((a, b) => b[1] - a[1]).map(([l, c]) => `${l} ${c}`).join(", ") || "–")]);
  }
  P("**Who wins each way**");
  P();
  table(["Rules", "Bell", "Half-table", "Keys", "Mayor", "Monopolist", "Last solvent"], rows8);

  // Lenders.
  const rows9: string[][] = [];
  for (const rule of rules.filter((r) => r.startsWith("M1"))) {
    const x = rs.filter((r) => r.job.rules === rule);
    const bl: Record<string, [number, number]> = {};
    for (const r of x) for (const [l, v] of Object.entries(r.o.loans.byLender)) ((bl[l] ??= [0, 0])[0] += v[0]), (bl[l]![1] += v[1]);
    rows9.push([rule, Object.entries(bl).sort((a, b) => b[1][1] - a[1][1]).map(([l, v]) => `${l} ${v[0]} (ƒ${f0(v[1] / 100)})`).join(", ")]);
  }
  if (rows9.length) {
    P("**Who lends at the table** (notes won, principal)");
    P();
    table(["Rules", "Lenders"], rows9);
  }
}
process.stdout.write(out.join("\n") + "\n");
