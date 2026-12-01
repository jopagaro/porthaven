/**
 * Summary of ed3-attack-run.ts output: each arm against its paired control (same seed, line-up and
 * seat order). Plain node, no engine imports:
 *
 *   node --experimental-strip-types packages/sim/src/ed3-attack-report.ts runA.json runB.json
 */
import { readFileSync } from "node:fs";

declare const process: { argv: string[]; stdout: { write(s: string): void } };

interface Election {
  q: number;
  kind: string;
  result: string;
  winner: number | null;
  best: number;
  need: number;
  bar: number;
  mood: number;
}
interface Out {
  job: { cond: string; att: number[]; labels: string[]; seed: number; cap: number; pairKey: string };
  error: string | null;
  route: string;
  winner: number | null;
  turns: number;
  quarters: number;
  elections: Election[];
  mood: number[];
  minMood: number;
  riots: number;
  nc: Array<[number | null, boolean, number]>;
  armStat: Record<string, number>;
  armActs: number;
  armRefused: number;
  refusedWhy: Record<string, number>;
  vetoes: number;
  levers: Record<string, number>;
  chairQ: Record<string, number>;
  firstChairQ: number | null;
  actions: number;
}

const files = process.argv.slice(2).filter((a) => a.endsWith(".json"));
const all: Out[] = [];
for (const f of files) all.push(...(JSON.parse(readFileSync(f, "utf8")) as { results: Out[] }).results);

// Controls: one per pair key (identical across runs: the game is deterministic). Check that.
const ctl = new Map<string, Out>();
let ctlDup = 0;
let ctlMismatch = 0;
for (const r of all.filter((x) => x.job.cond === "ctl" && !x.error)) {
  const k = r.job.pairKey;
  const prev = ctl.get(k);
  if (prev) {
    ctlDup += 1;
    if (prev.winner !== r.winner || prev.turns !== r.turns || prev.actions !== r.actions) ctlMismatch += 1;
  } else ctl.set(k, r);
}

const med = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
const pct = (xs: number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : "–");
const pc = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(0)}%` : "–");
/** Two-sided exact sign test on n+ against n−. */
function signP(a: number, b: number): number {
  const n = a + b;
  if (!n) return 1;
  const k = Math.min(a, b);
  let lp = 0;
  const lc = (n: number, k: number) => {
    let s = 0;
    for (let i = 1; i <= k; i++) s += Math.log((n - k + i) / i);
    return s;
  };
  for (let i = 0; i <= k; i++) lp += Math.exp(lc(n, i) - n * Math.log(2));
  return Math.min(1, 2 * lp);
}
/** Wilson 95% interval. */
function wilson(k: number, n: number): string {
  if (!n) return "–";
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return `${(100 * (c - h)).toFixed(0)}–${(100 * (c + h)).toFixed(0)}%`;
}

const routes = (rs: Out[]) => {
  const m: Record<string, number> = {};
  for (const r of rs) m[r.route] = (m[r.route] ?? 0) + 1;
  return Object.entries(m)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");
};
const late = (rs: Out[]) => {
  let n = 0;
  let none = 0;
  const byKind: Record<string, [number, number]> = {};
  for (const r of rs)
    for (const e of r.elections)
      if (e.q >= 12 && e.kind !== "acclamation") {
        n += 1;
        const kk = (byKind[e.kind] ??= [0, 0]);
        kk[0] += 1;
        if (e.winner === null) (none += 1), (kk[1] += 1);
      }
  return { n, none, byKind };
};
const moodAt = (rs: Out[], q: number) => rs.filter((r) => r.mood.length >= q).map((r) => r.mood[q - 1]!);
const firstBelow = (r: Out, t: number) => {
  const i = r.mood.findIndex((m) => m < t);
  return i < 0 ? null : i + 1;
};

const line = (s = "") => process.stdout.write(s + "\n");
line(`# ed3 attacks: ${all.length} games from ${files.join(", ")}`);
line(`errors: ${all.filter((r) => r.error).length}; controls ${ctl.size} (duplicates across runs ${ctlDup}, mismatched ${ctlMismatch})`);
for (const r of all.filter((x) => x.error).slice(0, 5)) line(`  error ${r.job.cond} ${r.job.seed}: ${r.error!.split("\n")[0]}`);

const conds = [...new Set(all.map((r) => r.job.cond))];
const ctls = [...ctl.values()];
line();
line(`## Control (${ctls.length} games)`);
line(`routes: ${routes(ctls)}`);
line(`turns median ${med(ctls.map((r) => r.turns))}, p90 ${pct(ctls.map((r) => r.turns), 0.9)}, max ${Math.max(...ctls.map((r) => r.turns))}; quarters median ${med(ctls.map((r) => r.quarters))}; 300+ turns ${ctls.filter((r) => r.turns >= 300).length}`);
{
  const L = late(ctls);
  line(`Q12+ elections: ${L.n}, no winner ${L.none} (${pc(L.none, L.n)}) ${JSON.stringify(L.byKind)}`);
  line(`mood median after Q4 ${med(moodAt(ctls, 4))}, Q8 ${med(moodAt(ctls, 8))}, Q12 ${med(moodAt(ctls, 12))}; games with mood <35 at a quarter-end ${pc(ctls.filter((r) => firstBelow(r, 35) !== null).length, ctls.length)}, <20 ${pc(ctls.filter((r) => firstBelow(r, 20) !== null).length, ctls.length)}; riots in ${pc(ctls.filter((r) => r.riots > 0).length, ctls.length)}`);
  line(`seat-index win share: ${[0, 1, 2, 3].map((i) => pc(ctls.filter((r) => r.winner === i).length, ctls.length)).join(" / ")}`);
}

for (const cond of conds.filter((c) => c !== "ctl")) {
  const arm = all.filter((r) => r.job.cond === cond && !r.error && ctl.has(r.job.pairKey));
  const pairs = arm.map((r) => [ctl.get(r.job.pairKey)!, r] as const);
  line();
  line(`## ${cond} (${pairs.length} pairs)`);
  const acted = arm.filter((r) => r.armActs > 0).length;
  line(`arm acted in ${acted}/${arm.length} games; arm actions median ${med(arm.map((r) => r.armActs))}, refused total ${arm.reduce((a, r) => a + r.armRefused, 0)}, AI sells vetoed ${arm.reduce((a, r) => a + r.vetoes, 0)}`);
  const stat: Record<string, number> = {};
  for (const r of arm) for (const [k, v] of Object.entries(r.armStat)) stat[k] = (stat[k] ?? 0) + v;
  line(`arm stats (sum): ${JSON.stringify(Object.fromEntries(Object.entries(stat).map(([k, v]) => [k, Math.round(v)])))}`);
  const why: Record<string, number> = {};
  for (const r of arm) for (const [k, v] of Object.entries(r.refusedWhy ?? {})) why[k] = (why[k] ?? 0) + v;
  const topWhy = Object.entries(why).sort((a, b) => b[1] - a[1]).slice(0, 4);
  if (topWhy.length) line(`refusals: ${topWhy.map(([k, v]) => `${v}× ${k}`).join(" | ")}`);
  line(`routes: ${routes(arm)}   (control: ${routes(pairs.map((p) => p[0]))})`);
  const tA = arm.map((r) => r.turns);
  const tC = pairs.map((p) => p[0].turns);
  line(`turns median ${med(tA)} vs ${med(tC)}; p90 ${pct(tA, 0.9)} vs ${pct(tC, 0.9)}; 300+ turns ${arm.filter((r) => r.turns >= 300).length} vs ${pairs.filter((p) => p[0].turns >= 300).length}; unfinished ${arm.filter((r) => r.route === "unfinished").length} vs ${pairs.filter((p) => p[0].route === "unfinished").length}; paired Δturns median ${med(pairs.map(([c, a]) => a.turns - c.turns))}`);
  {
    const actedPairs = pairs.filter(([, a]) => a.armActs > 0);
    const ch = actedPairs.filter(([c, a]) => c.winner !== a.winner).length;
    line(`winner differs from the control in ${ch}/${actedPairs.length} (${pc(ch, actedPairs.length)}) of the games where the arm acted (any action reshuffles the dice: compare across arms)`);
  }
  const L = late(arm);
  const LC = late(pairs.map((p) => p[0]));
  line(`Q12+ elections: ${L.n}, no winner ${L.none} (${pc(L.none, L.n)}) vs control ${LC.n}, ${LC.none} (${pc(LC.none, LC.n)})`);
  if (cond === "gang") {
    const changed = pairs.filter(([c, a]) => c.winner !== a.winner).length;
    const ctlWinLoses = pairs.filter(([c, a]) => c.winner !== null && a.winner !== c.winner).length;
    line(`winner changed in ${changed}/${pairs.length} (${pc(changed, pairs.length)}); the control's winner loses in ${ctlWinLoses}`);
    line(`seat-index win share: ${[0, 1, 2, 3].map((i) => pc(arm.filter((r) => r.winner === i).length, arm.length)).join(" / ")}`);
  } else {
    const att = (r: Out, j: Out["job"]) => r.winner !== null && j.att.includes(r.winner);
    const wA = arm.filter((r) => att(r, r.job)).length;
    const wC = pairs.filter(([c, a]) => att(c, a.job)).length;
    const plus = pairs.filter(([c, a]) => att(a, a.job) && !att(c, a.job)).length;
    const minus = pairs.filter(([c, a]) => !att(a, a.job) && att(c, a.job)).length;
    const fair = cond === "pact" ? "50%" : "25%";
    line(`attacker win share ${pc(wA, arm.length)} [${wilson(wA, arm.length)}] vs control ${pc(wC, pairs.length)} (fair ${fair}); paired flips +${plus} / −${minus} (sign test p=${signP(plus, minus).toFixed(3)})`);
    const viaSnap = arm.filter((r) => att(r, r.job) && r.route === "mayor:snap").length;
    const viaSnapC = pairs.filter(([c, a]) => att(c, a.job) && c.route === "mayor:snap").length;
    line(`attacker wins by snap election ${viaSnap} vs control ${viaSnapC}; attacker wins by one vote (7 exactly) ${arm.filter((r) => att(r, r.job) && r.elections.at(-1)?.best === 7).length} vs ${pairs.filter(([c, a]) => att(c, a.job) && c.elections.at(-1)?.best === 7).length}`);
  }
  if (cond === "moodBomb" || cond === "moodBombSel") {
    const ms = (rs: Out[], q: number) => med(moodAt(rs, q));
    const A = arm;
    const C = pairs.map((p) => p[0]);
    line(`mood median after Q2/Q4/Q6/Q8/Q12: ${[2, 4, 6, 8, 12].map((q) => ms(A, q)).join("/")} vs control ${[2, 4, 6, 8, 12].map((q) => ms(C, q)).join("/")}`);
    line(`paired mood gap (bomb − control) median at Q4 ${med(pairs.filter(([c, a]) => c.mood.length >= 4 && a.mood.length >= 4).map(([c, a]) => a.mood[3]! - c.mood[3]!))}, Q8 ${med(pairs.filter(([c, a]) => c.mood.length >= 8 && a.mood.length >= 8).map(([c, a]) => a.mood[7]! - c.mood[7]!))}`);
    const fb = (rs: Out[], t: number) => rs.map((r) => firstBelow(r, t)).filter((x): x is number => x !== null);
    line(`games with mood <35 at a quarter-end ${pc(fb(A, 35).length, A.length)} (first at median Q${med(fb(A, 35))}) vs control ${pc(fb(C, 35).length, C.length)} (Q${med(fb(C, 35))}); <20 ${pc(fb(A, 20).length, A.length)} (Q${med(fb(A, 20))}) vs ${pc(fb(C, 20).length, C.length)}; min mood median ${med(A.map((r) => r.minMood))} vs ${med(C.map((r) => r.minMood))}; riots in ${pc(A.filter((r) => r.riots > 0).length, A.length)} vs ${pc(C.filter((r) => r.riots > 0).length, C.length)}`);
    const lv: Record<string, number> = {};
    for (const r of A) for (const [k, v] of Object.entries(r.levers)) lv[k] = (lv[k] ?? 0) + v;
    line(`levers pulled by the bomber: ${JSON.stringify(lv)}`);
    const cq: Record<string, number> = {};
    for (const r of A) for (const [k, v] of Object.entries(r.chairQ)) cq[k] = (cq[k] ?? 0) + v;
    const got = A.filter((r) => r.firstChairQ !== null);
    line(`chair-quarters held: ${JSON.stringify(cq)}; games with a chair ${got.length}/${A.length}, first chair at median Q${med(got.map((r) => r.firstChairQ!))}`);
    let ncT = 0;
    let ncP = 0;
    let ncAll = 0;
    let ncAllC = 0;
    for (const r of A)
      for (const [s, p] of r.nc) {
        ncAll += 1;
        if (s !== null && r.job.att.includes(s)) (ncT += 1), p && (ncP += 1);
      }
    for (const r of C) ncAllC += r.nc.length;
    line(`No Confidence votes: bomber's ${ncT} (passed ${ncP}); all ${ncAll} vs control ${ncAllC}`);
    const mb = (rs: Out[]) => rs.flatMap((r) => r.elections.filter((e) => e.kind !== "acclamation").map((e) => e.bar));
    const barsA = mb(A);
    const barsC = mb(C);
    line(`Mayor-vote bar at elections: +0 ${pc(barsA.filter((b) => b === 0).length, barsA.length)}, +5 ${pc(barsA.filter((b) => b === 5).length, barsA.length)}, +10 ${pc(barsA.filter((b) => b === 10).length, barsA.length)} vs control +0 ${pc(barsC.filter((b) => b === 0).length, barsC.length)}, +5 ${pc(barsC.filter((b) => b === 5).length, barsC.length)}, +10 ${pc(barsC.filter((b) => b === 10).length, barsC.length)}`);
    line(`when the bomber did not win: the winner's route ${routes(A.filter((r) => !(r.winner !== null && r.job.att.includes(r.winner))))}`);
  }
  if (cond === "pact") {
    const deeds = arm.reduce((a, r) => a + (r.armStat.pactDeeds ?? 0), 0);
    const signTries = arm.reduce((a, r) => a + (r.armStat.pactSign ?? 0), 0);
    const signRefused = arm.reduce((a, r) => a + Object.entries(r.refusedWhy ?? {}).filter(([k]) => k.startsWith("contracts/sign")).reduce((x, [, v]) => x + v, 0), 0);
    line(`pact offers ${arm.reduce((a, r) => a + (r.armStat.pactGive ?? 0), 0)} (deeds offered ${deeds}) in ${arm.filter((r) => (r.armStat.pactGive ?? 0) > 0).length} games; signed ${signTries - signRefused}`);
  }
  void mean;
}
