/**
 * Tables for the multiplayer credit & bonds audit (AUDIT 2) from mp-credit JSON dumps.
 *
 *   node --experimental-strip-types packages/sim/src/mp-credit-report.ts table.json [probe.json ...] > tables.md
 *
 * Plain markdown to stdout; no engine imports (reads the dumps only).
 */
import { readFileSync } from "node:fs";
import type { MResult } from "./mp-credit-cli";
import type { CreditGame, CreditSeat } from "./mp-credit-game";

declare const process: { argv: string[]; stdout: { write(s: string): void } };

const out: string[] = [];
const P = (s = "") => out.push(s);
const f = (c: number) => `ƒ${Math.round(c / 100).toLocaleString("en-US")}`;
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
const pct1 = (x: number) => `${(x * 100).toFixed(1)}%`;
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
function q(a: number[], p: number): number {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))]!;
}
const fl = (s: CreditSeat, k: string, side: 0 | 1) => s.flows[k]?.[side] ?? 0;
/** Σ over flow keys starting with `prefix`. */
function sumFlows(s: CreditSeat, prefix: string, side: 0 | 1): number {
  let t = 0;
  for (const [k, v] of Object.entries(s.flows)) if (k === prefix || k.startsWith(prefix + "|")) t += v[side];
  return t;
}
function sumKey(s: CreditSeat, test: (k: string) => boolean, side: 0 | 1): number {
  let t = 0;
  for (const [k, v] of Object.entries(s.flows)) if (test(k)) t += v[side];
  return t;
}
const won = (g: CreditGame, s: CreditSeat) => g.winner === s.seat;
const ci = (p: number, n: number) => 1.96 * Math.sqrt(Math.max(p * (1 - p), 1e-9) / Math.max(1, n));

const results: MResult[] = [];
for (const file of process.argv.slice(2)) results.push(...(JSON.parse(readFileSync(file, "utf8")) as { results: MResult[] }).results);
const ok = results.filter((r) => !r.game.error);
const errs = results.filter((r) => r.game.error);
P(`Games: ${results.length} (${errs.length} with errors${errs.length ? ": " + [...new Set(errs.map((e) => e.game.error))].slice(0, 3).join(" | ") : ""}).`);
P();

// ------------------------------------------------------------------ Per seat-game channel usage
interface Use {
  term: number; mort: number; bankMort: number; margin: number; hm: number; bond: number; p2pIn: number;
  bondBuyCity: number; bondBuySeat: number; bondBuyCorp: number; p2pOut: number;
  interest: number;
}
function useOf(s: CreditSeat): Use {
  return {
    term: s.loans["termLoan"]?.[1] ?? 0,
    mort: fl(s, "property:mortgage", 0),
    bankMort: s.loans["mortgage"]?.[1] ?? 0,
    margin: (s.loans["marginLoan"]?.[1] ?? 0) + fl(s, "bourse:margin", 0),
    hm: s.loans["harbourmaster"]?.[1] ?? 0,
    bond: s.bondIssues[4],
    p2pIn: s.p2pBorrowed[1],
    bondBuyCity: s.bondBuys["city"]?.[1] ?? 0,
    bondBuySeat: s.bondBuys["seat"]?.[1] ?? 0,
    bondBuyCorp: s.bondBuys["corporate"]?.[1] ?? 0,
    p2pOut: s.p2pLent[1],
    interest: 0,
  };
}

function groups<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return new Map([...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
}

function tableSection(rs: MResult[], title: string): void {
  P(`## ${title}`);
  P();
  const byV = groups(rs, (r) => `${r.job.seats} seats | ${r.job.variantTok}`);
  // Length
  P("| Config | Games | Median Q (p90) | Median turns (p90) | Unfinished | Seat bond issues / game | Seat bonds bought by seats / game | City bonds bought / game | Notary loans proposed / signed per game | Bond defaults / game | Write-off / game |");
  P("|---|---:|---|---|---:|---:|---:|---:|---|---:|---:|");
  for (const [k, g] of byV) {
    const fin = g.filter((r) => !r.game.unfinished);
    const Q = fin.map((r) => r.game.quarters), T = fin.map((r) => r.game.turns);
    const issues = mean(g.map((r) => r.game.issues.filter((i) => i.kind === "seat").length));
    const seatBuys = mean(g.map((r) => r.game.seats.reduce((a, s) => a + (s.bondBuys["seat"]?.[0] ?? 0) / 10, 0)));
    const cityBuys = mean(g.map((r) => r.game.seats.reduce((a, s) => a + (s.bondBuys["city"]?.[0] ?? 0) / 10, 0)));
    const prop = mean(g.map((r) => r.game.p2p.length)), sig = mean(g.map((r) => r.game.p2p.filter((x) => x.signed).length));
    const defs = mean(g.map((r) => r.game.defaults.filter((d) => d.kind === "seat").length));
    const wo = mean(g.map((r) => r.game.writeOff));
    P(`| ${k} | ${g.length} | ${q(Q, 0.5)} (${q(Q, 0.9)}) | ${q(T, 0.5)} (${q(T, 0.9)}) | ${pct(g.filter((r) => r.game.unfinished).length / g.length)} | ${issues.toFixed(2)} | ${seatBuys.toFixed(2)} lots | ${cityBuys.toFixed(2)} lots | ${prop.toFixed(2)} / ${sig.toFixed(2)} | ${defs.toFixed(2)} | ${f(wo)} |`);
  }
  P();
  // Channel usage: share of seat-games using each channel, and mean ƒ among users.
  P("### Borrowing and lending by channel (share of seat-games that used it; mean ƒ per user)");
  P();
  const chans: Array<[string, keyof Use]> = [
    ["MBP term loan", "term"], ["Mortgage (deed)", "mort"], ["MBP mortgage", "bankMort"], ["Margin", "margin"], ["Harbourmaster", "hm"], ["Own bond issue", "bond"], ["Notary loan in", "p2pIn"],
    ["Notary loan out", "p2pOut"], ["Bought city bonds", "bondBuyCity"], ["Bought seat bonds", "bondBuySeat"], ["Bought corporate bonds", "bondBuyCorp"],
  ];
  P(`| Config | ${chans.map((c) => c[0]).join(" | ")} |`);
  P(`|---|${chans.map(() => "---:").join("|")}|`);
  for (const [k, g] of byV) {
    const seats = g.flatMap((r) => r.game.seats.map(useOf));
    const cells = chans.map(([, key]) => {
      const users = seats.filter((u) => (u[key] as number) > 0);
      return users.length ? `${pct(users.length / seats.length)}; ${f(mean(users.map((u) => u[key] as number)))}` : "0%";
    });
    P(`| ${k} | ${cells.join(" | ")} |`);
  }
  P();
  // Cost of credit actually paid per seat-game (gross flows).
  P("### Debt service paid and received, mean per seat-game (ƒ)");
  P();
  P("| Config | MBP term: borrowed / serviced | Deed mortgages: borrowed / interest / redeemed | Margin: borrowed / serviced+interest | Harbourmaster: borrowed / repaid+rollover | Own bonds: raised / coupons+redemptions | City-bond coupons+redemptions in | Seat-bond coupons in | Notary: lent / received |");
  P("|---|---|---|---|---|---|---|---|---|");
  for (const [k, g] of byV) {
    const S = g.flatMap((r) => r.game.seats);
    const m = (fn: (s: CreditSeat) => number) => f(mean(S.map(fn)));
    P(
      `| ${k} | ${m((s) => fl(s, "banking:termLoan|termLoan", 0))} / ${m((s) => fl(s, "banking:debtService|termLoan", 1) + fl(s, "banking:repayment|termLoan", 1))} | ${m((s) => fl(s, "property:mortgage", 0))} / ${m((s) => fl(s, "property:mortgageInterest", 1))} / ${m((s) => fl(s, "property:redeem", 1))} | ${m((s) => fl(s, "banking:marginLoan|marginLoan", 0) + fl(s, "bourse:margin", 0))} / ${m((s) => fl(s, "banking:debtService|marginLoan", 1) + fl(s, "banking:repayment|marginLoan", 1) + fl(s, "bourse:marginInterest", 1) + fl(s, "bourse:marginRepay", 1))} | ${m((s) => fl(s, "banking:harbourmasterLoan|harbourmaster", 0))} / ${m((s) => sumKey(s, (k) => k.startsWith("banking:repayment|harbourmaster") || k.startsWith("banking:harbourmasterRollover") || k.startsWith("banking:harbourmasterRepayment"), 1))} | ${m((s) => fl(s, "bourse:bondIssue|own", 0) - fl(s, "bourse:bondIssue|own", 1))} / ${m((s) => fl(s, "bourse:coupon|own", 1) + fl(s, "bourse:bondRedemption|own", 1) + fl(s, "bourse:bondAcceleration|own", 1))} | ${m((s) => fl(s, "bourse:coupon|city", 0) + fl(s, "bourse:bondRedemption|city", 0))} | ${m((s) => fl(s, "bourse:coupon|seat", 0) + fl(s, "bourse:bondRedemption|seat", 0))} | ${m((s) => fl(s, "contracts:loanAdvance", 1))} / ${m((s) => fl(s, "contracts:loanPayment", 0) + fl(s, "contracts:loanPayoff", 0))} |`,
    );
  }
  P();
  // Bond market detail.
  P("### The bond market");
  P();
  P("| Config | Seat issues (games with any) | Units / issue | Mean coupon | Seat-issued units bought by other seats | Seat bonds held by seats at default / by the public | Seat bond defaults per issuing seat | Issuer bankrupt after default | Defaulted claims / game | Bond claims paid by receiver | Seats' city-bond round trips (buy → sell before maturity) |");
  P("|---|---|---:|---:|---:|---|---:|---:|---:|---:|---:|");
  for (const [k, g] of byV) {
    const iss = g.flatMap((r) => r.game.issues.filter((i) => i.kind === "seat"));
    const units = iss.reduce((a, i) => a + i.units, 0);
    const cpn = units ? iss.reduce((a, i) => a + i.couponBp * i.units, 0) / units : NaN;
    const boughtBySeats = g.reduce((a, r) => a + r.game.seats.reduce((b, s) => b + (s.bondBuys["seat"]?.[0] ?? 0), 0), 0);
    const defs = g.flatMap((r) => r.game.defaults.filter((d) => d.kind === "seat").map((d) => ({ d, r })));
    const su = defs.reduce((a, x) => a + x.d.seatUnits, 0), pu = defs.reduce((a, x) => a + x.d.publicUnits, 0);
    const issuers = g.reduce((a, r) => a + r.game.seats.filter((s) => s.bondIssues[0] > 0).length, 0);
    const defaultedIssuers = g.flatMap((r) => r.game.seats.filter((s) => s.bondDefaults > 0));
    const bk = defaultedIssuers.filter((s) => s.bankrupt).length;
    const claims = mean(g.map((r) => r.game.defaults.filter((d) => d.kind === "seat").reduce((a, d) => a + d.claims, 0)));
    let wc = 0, wp = 0;
    for (const r of g) for (const [cls, v] of Object.entries(r.game.waterfall)) if (cls.startsWith("bond")) (wc += v[0]), (wp += v[1]);
    const cityRound = g.reduce((a, r) => a + r.game.seats.reduce((b, s) => b + (s.bondSells["city"]?.[0] ?? 0), 0), 0);
    const cityBuy = g.reduce((a, r) => a + r.game.seats.reduce((b, s) => b + (s.bondBuys["city"]?.[0] ?? 0), 0), 0);
    P(
      `| ${k} | ${iss.length} (${pct(g.filter((r) => r.game.issues.some((i) => i.kind === "seat")).length / g.length)}) | ${(units / Math.max(1, iss.length)).toFixed(1)} | ${(cpn / 100).toFixed(2)}% | ${pct1(boughtBySeats / Math.max(1, units))} | ${su} / ${pu} units | ${(defaultedIssuers.length / Math.max(1, issuers)).toFixed(2)} (${defaultedIssuers.length} of ${issuers}) | ${pct(bk / Math.max(1, defaultedIssuers.length))} | ${f(claims)} | ${wc ? `${f(wp)} of ${f(wc)}` : "no bond claims ranked"} | ${cityBuy ? pct(cityRound / cityBuy) : "–"} |`,
    );
  }
  P();
  // Why seats used each channel (AI decision kind; only dumps that recorded it).
  P("### Why the rivals used credit (AI decision behind each credit action, per game)");
  P();
  for (const [k, g] of byV) {
    const W: Record<string, number> = {};
    let n = 0;
    for (const r of g) if (r.game.why) { n += 1; for (const [x, c] of Object.entries(r.game.why)) W[x] = (W[x] ?? 0) + c; }
    if (!n) continue;
    P(`- **${k}:** ` + Object.entries(W).sort((a, b) => b[1] - a[1]).map(([x, c]) => `${x} ${(c / n).toFixed(2)}`).join("; "));
  }
  P();
  // Defaulted seat bonds whose issuer later went bankrupt: their claims are outside the waterfall (stock rules).
  P("### Seat bond defaults and what holders got");
  P();
  for (const [k, g] of byV) {
    let claimsBk = 0, nBk = 0, claimsAlive = 0, nAlive = 0, holdersEndDef = 0;
    for (const r of g) {
      for (const d of r.game.defaults.filter((x) => x.kind === "seat")) {
        const s = r.game.seats.find((x) => x.seat === d.issuer);
        if (s?.bankrupt) (claimsBk += d.claims), (nBk += 1);
        else (claimsAlive += d.claims), (nAlive += 1);
      }
      for (const s of r.game.seats) holdersEndDef += s.bondsEnd["seat:defaulted"] ?? 0;
    }
    P(`- **${k}:** ${nBk} defaults by seats that later went bankrupt (claims ${f(claimsBk)} in all, ${f(claimsBk / Math.max(1, g.length))} a game); ${nAlive} by seats that survived (claims ${f(claimsAlive)}). Defaulted seat-bond units still held by solvent seats at the end: ${holdersEndDef}.`);
  }
  P();
  // Waterfall by class.
  P("### Receiver's waterfall: recovery by claim class (all bankruptcies)");
  P();
  for (const [k, g] of byV) {
    const W: Record<string, [number, number, number]> = {};
    for (const r of g) for (const [cls, v] of Object.entries(r.game.waterfall)) {
      const w = (W[cls] ??= [0, 0, 0]);
      w[0] += v[0], w[1] += v[1], w[2] += v[2];
    }
    const busts = g.reduce((a, r) => a + r.game.seats.filter((s) => s.bankrupt).length, 0);
    P(`- **${k}** (${busts} bankruptcies; Exchequer write-off ${f(g.reduce((a, r) => a + r.game.writeOff, 0) / Math.max(1, busts))} per bankruptcy): ` + Object.entries(W).sort((a, b) => b[1][0] - a[1][0]).map(([c, v]) => `${c} ${f(v[0] / busts)}/bust, recovered ${pct(v[1] / Math.max(1, v[0]))}`).join("; "));
  }
  P();
  // Ratings.
  P("### Ratings at quarter ends (share of solvent seat-quarters)");
  P();
  const R = ["AAA", "AA", "A", "BBB", "BB", "B", "CCC", "D"];
  P(`| Config | ${R.join(" | ")} | Bond market open (≥BB) | Winner's mean grade rank | Losers' mean grade rank |`);
  P(`|---|${R.map(() => "---:").join("|")}|---:|---:|---:|`);
  for (const [k, g] of byV) {
    const tot: Record<string, number> = {};
    let n = 0;
    const wr: number[] = [], lr: number[] = [];
    for (const r of g)
      for (const s of r.game.seats) {
        let sr = 0, sn = 0;
        for (const [rt, c] of Object.entries(s.ratings)) (tot[rt] = (tot[rt] ?? 0) + c), (n += c), (sr += R.indexOf(rt) * c), (sn += c);
        if (sn) (won(r.game, s) ? wr : lr).push(sr / sn);
      }
    const open = (tot["AAA"] ?? 0) + (tot["AA"] ?? 0) + (tot["A"] ?? 0) + (tot["BBB"] ?? 0) + (tot["BB"] ?? 0);
    P(`| ${k} | ${R.map((x) => pct1((tot[x] ?? 0) / Math.max(1, n))).join(" | ")} | ${pct(open / Math.max(1, n))} | ${mean(wr).toFixed(2)} (${R[Math.round(mean(wr))]}) | ${mean(lr).toFixed(2)} (${R[Math.round(mean(lr))]}) |`);
  }
  P();
  // Credit & winning.
  P("### Credit use and winning (seat-games, all rivals pooled)");
  P();
  P("| Config | Behaviour | Seat-games | Win rate | Bankrupt | Mean leverage |");
  P("|---|---|---:|---:|---:|---:|");
  for (const [k, g] of byV) {
    const rows: Array<[string, (s: CreditSeat) => boolean]> = [
      ["all", () => true],
      ["issued own bonds", (s) => s.bondIssues[0] > 0],
      ["never issued bonds", (s) => s.bondIssues[0] === 0],
      ["defaulted on own bonds", (s) => s.bondDefaults > 0],
      ["used the Harbourmaster", (s) => (s.loans["harbourmaster"]?.[0] ?? 0) > 0],
      ["reached HM rung ≥ 2", (s) => s.hmMaxRung >= 2],
      ["used margin", (s) => (s.loans["marginLoan"]?.[0] ?? 0) > 0],
      ["margin call", (s) => s.marginCalls > 0],
      ["MBP term ≥ ƒ2,000", (s) => (s.loans["termLoan"]?.[1] ?? 0) >= 200_000],
      ["no MBP term loan", (s) => (s.loans["termLoan"]?.[1] ?? 0) === 0],
      ["missed an MBP payment", (s) => Object.values(s.missed).some((x) => x > 0)],
      ["bought city bonds", (s) => (s.bondBuys["city"]?.[0] ?? 0) > 0],
      ["bought seat bonds", (s) => (s.bondBuys["seat"]?.[0] ?? 0) > 0],
      ["lent on a Notary loan", (s) => s.p2pLent[0] > 0],
      ["borrowed on a Notary loan", (s) => s.p2pBorrowed[0] > 0],
    ];
    for (const [name, pred] of rows) {
      const xs = g.flatMap((r) => r.game.seats.filter(pred).map((s) => ({ s, w: won(r.game, s) })));
      if (!xs.length) continue;
      P(`| ${k} | ${name} | ${xs.length} | ${pct(xs.filter((x) => x.w).length / xs.length)} | ${pct(xs.filter((x) => x.s.bankrupt).length / xs.length)} | ${pct(mean(xs.map((x) => (x.s.levN ? x.s.levSum / x.s.levN : 0))))} |`);
    }
  }
  P();
  // By rival.
  P("### By rival (per seat-game)");
  P();
  P("| Config | Rival | Win | Bankrupt | MBP term ƒ | Deed mortgages ƒ | Margin ƒ | HM loans (n) | Own bonds ƒ (issues) | Bond defaults | City/seat bonds bought ƒ | Notary lent / borrowed ƒ | Mean leverage |");
  P("|---|---|---:|---:|---:|---:|---:|---:|---|---:|---|---|---:|");
  for (const [k, g] of byV) {
    const byR = groups(g.flatMap((r) => r.game.seats.map((s) => ({ s, w: won(r.game, s) }))), (x) => x.s.label);
    for (const [lab, xs] of byR) {
      const m = (fn: (s: CreditSeat) => number) => mean(xs.map((x) => fn(x.s)));
      P(
        `| ${k} | ${lab} | ${pct(xs.filter((x) => x.w).length / xs.length)} | ${pct(xs.filter((x) => x.s.bankrupt).length / xs.length)} | ${f(m((s) => s.loans["termLoan"]?.[1] ?? 0))} | ${f(m((s) => fl(s, "property:mortgage", 0)))} | ${f(m((s) => (s.loans["marginLoan"]?.[1] ?? 0) + fl(s, "bourse:margin", 0)))} | ${m((s) => s.loans["harbourmaster"]?.[0] ?? 0).toFixed(2)} | ${f(m((s) => s.bondIssues[4]))} (${m((s) => s.bondIssues[0]).toFixed(2)}) | ${m((s) => s.bondDefaults).toFixed(2)} | ${f(m((s) => s.bondBuys["city"]?.[1] ?? 0))} / ${f(m((s) => s.bondBuys["seat"]?.[1] ?? 0))} | ${f(m((s) => s.p2pLent[1]))} / ${f(m((s) => s.p2pBorrowed[1]))} | ${pct(m((s) => (s.levN ? s.levSum / s.levN : 0)))} |`,
      );
    }
  }
  P();
  // Notary loans.
  P("### Notary (player-to-player) loans");
  P();
  for (const [k, g] of byV) {
    const all = g.flatMap((r) => r.game.p2p);
    if (!all.length) {
      P(`- **${k}:** none proposed.`);
      continue;
    }
    const byP = groups(all, (x) => x.proposer);
    const lenders = g.flatMap((r) => r.game.seats.filter((s) => s.p2pLent[0] > 0));
    const lent = lenders.reduce((a, s) => a + fl(s, "contracts:loanAdvance", 1), 0);
    const back = lenders.reduce((a, s) => a + fl(s, "contracts:loanPayment", 0) + fl(s, "contracts:loanPayoff", 0) + sumKey(s, (x) => x.startsWith("banking:receiverDistribution") || x === "contracts:garnishment" || x === "contracts:settlement", 0), 0);
    const missed = lenders.reduce((a, s) => a + s.p2pMissedToMe, 0);
    P(
      `- **${k}:** ${all.length} proposed (${(all.length / g.length).toFixed(2)} a game), ${pct(all.filter((x) => x.signed).length / all.length)} signed; mean ${f(mean(all.map((x) => x.principal)))} at ${(mean(all.map((x) => x.rateBp)) / 100).toFixed(2)}% for ${mean(all.map((x) => x.term)).toFixed(1)} Q; ${pct(all.filter((x) => x.secured).length / all.length)} secured. By proposer: ${[...byP].map(([p, xs]) => `${p} ${xs.length} (${pct(xs.filter((x) => x.signed).length / xs.length)} signed)`).join(", ")}. Lenders advanced ${f(lent)} in all and received ${f(back)} back (${pct(back / Math.max(1, lent))}); ${missed} missed instalments.`,
    );
  }
  P();
}

function probeSection(rs: MResult[], title: string): void {
  P(`## ${title}`);
  P();
  const byV = groups(rs, (r) => r.job.variantTok);
  for (const [v, g] of byV) {
    P(`### Probe variant ${v} (${g.length} games)`);
    P();
    P("| Probe | Seat-games | Win rate ± 95% | Paired win diff vs base | Bankrupt | Median final NW (survivors) | Mean NW Q8 / Q12 / Q16 (alive) | City bonds bought ƒ | Seat bonds bought ƒ | Bond coupons+redemptions in ƒ | Notary proposed / lent ƒ / received ƒ | Own bond issues ƒ |");
    P("|---|---:|---|---:|---:|---:|---|---:|---:|---:|---|---:|");
    const key = (r: MResult) => `${r.job.seed}|${r.job.rotation}`;
    const probeSeat = (r: MResult) => r.game.seats.find((s) => s.label.startsWith("probe-"))!;
    const base = new Map(g.filter((r) => r.job.probe === "base").map((r) => [key(r), won(r.game, probeSeat(r)) ? 1 : 0]));
    for (const [kind, xs] of groups(g, (r) => r.job.probe ?? "?")) {
      const ss = xs.map((r) => ({ s: probeSeat(r), w: won(r.game, probeSeat(r)), r }));
      const n = ss.length, wr = ss.filter((x) => x.w).length / n;
      const diffs = xs.filter((r) => base.has(key(r))).map((r) => (won(r.game, probeSeat(r)) ? 1 : 0) - base.get(key(r))!);
      const dm = mean(diffs), dsd = Math.sqrt(mean(diffs.map((d) => (d - dm) ** 2)) / Math.max(1, diffs.length));
      const surv = ss.filter((x) => !x.s.bankrupt).map((x) => x.s.finalNw);
      const nwq = (k: string) => mean(ss.map((x) => x.s.nwAt[k]).filter((x): x is number => typeof x === "number"));
      const m = (fn: (s: CreditSeat) => number) => mean(ss.map((x) => fn(x.s)));
      P(
        `| ${kind} | ${n} | ${pct1(wr)} ± ${pct1(ci(wr, n))} | ${kind === "base" ? "–" : `${(dm * 100).toFixed(1)} pts ± ${(1.96 * dsd * 100).toFixed(1)}`} | ${pct(ss.filter((x) => x.s.bankrupt).length / n)} | ${f(q(surv, 0.5))} | ${f(nwq("8"))} / ${f(nwq("12"))} / ${f(nwq("16"))} | ${f(m((s) => s.bondBuys["city"]?.[1] ?? 0))} | ${f(m((s) => s.bondBuys["seat"]?.[1] ?? 0))} | ${f(m((s) => sumKey(s, (k) => (k.startsWith("bourse:coupon|") || k.startsWith("bourse:bondRedemption|")) && !k.endsWith("|own"), 0)))} | ${m((s) => s.p2pProposed[0]).toFixed(2)} / ${f(m((s) => s.p2pLent[1]))} / ${f(m((s) => fl(s, "contracts:loanPayment", 0) + fl(s, "contracts:loanPayoff", 0)))} | ${f(m((s) => s.bondIssues[4]))} |`,
      );
    }
    P();
  }
}

function leverageSection(rs: MResult[], title: string): void {
  P(`## ${title}`);
  P();
  const byV = groups(rs, (r) => `${r.job.seats} seats | ${r.job.variantTok}`);
  const pols = ["L0", "L20", "L40", "L60", "L80", "Lmax", "cycle"];
  P(`| Config | Games | Median Q | ${pols.join(" | ")} | MBP mean rate | Deed mortgages / seat-game | Own bonds / seat-game |`);
  P(`|---|---:|---:|${pols.map(() => "---").join("|")}|---:|---:|---:|`);
  for (const [k, g] of byV) {
    const n = g[0]!.job.seats;
    const cells = pols.map((p) => {
      const xs = g.flatMap((r) => r.game.seats.filter((s) => s.label === p).map((s) => ({ s, w: won(r.game, s) })));
      const wr = xs.filter((x) => x.w).length / Math.max(1, xs.length);
      return `${(wr * n).toFixed(2)} ± ${(ci(wr, xs.length) * n).toFixed(2)} (${pct(xs.filter((x) => x.s.bankrupt).length / Math.max(1, xs.length))} bk)`;
    });
    const S = g.flatMap((r) => r.game.seats);
    const tl = S.reduce((a, s) => a + (s.loans["termLoan"]?.[1] ?? 0), 0), tr = S.reduce((a, s) => a + (s.loans["termLoan"]?.[2] ?? 0), 0);
    P(`| ${k} | ${g.length} | ${q(g.map((r) => r.game.quarters), 0.5)} | ${cells.join(" | ")} | ${(tr / Math.max(1, tl) / 100).toFixed(2)}% | ${f(mean(S.map((s) => fl(s, "property:mortgage", 0))))} | ${f(mean(S.map((s) => s.bondIssues[4])))} |`);
  }
  P("Cells: win index (win rate × seats) ± 95%, bankrupt share.");
  P();
}

const tables = ok.filter((r) => r.job.exp === "table");
const probes = ok.filter((r) => r.job.exp === "probe");
const levs = ok.filter((r) => r.job.exp === "leverage");
if (tables.length) tableSection(tables, "Rival tables (seven rivals rotated, master)");
if (probes.length) probeSection(probes, "Lender probes (standard magnate L60 + a lending toggle, vs three rivals)");
if (levs.length) leverageSection(levs, "Leverage policies (seven identical magnates, master)");
process.stdout.write(out.join("\n") + "\n");
