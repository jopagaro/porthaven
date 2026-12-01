/**
 * Multiplayer audit 4 runner: deals, takeovers, control and win paths at `master`,
 * with Mayor and Monopolist switched on. Must run from the patched bundle
 * (mp-deals-build.ts → dist/mp-deals.mjs) so the company-size variants apply.
 *
 *   node packages/sim/dist/mp-deals.mjs --variants V0,S2,W15 --modes none,raid0 --blocks 4:15,6:5 --workers 3 --minutes 20 --json out.json
 *   node packages/sim/dist/mp-deals.mjs --from-json a.json,b.json --out report.md
 *
 * Variants (sim-only; rescale-variants.ts machinery):
 *   V0   stock rules
 *   S2   companies ÷10 (mean cap ƒ2.8k ≈ 1.5 wards built to Tower)
 *   W15  companies ×0.07 (mean cap ƒ2.0k ≈ 1.5 wards built to the zoning cap)
 *   Cr   S2 + S3 + R1a + rescale (the rescale report's recommendation)
 *   W15r W15 + S3 + R1a + rescale
 * Modes (scripted behaviours on top of the AI, see mp-deals-game.ts):
 *   none   stock AI only
 *   raid0  seat 0 raids (≤ 50% of net worth, up to 2 companies) and sets 100% payouts
 *   raid0d as raid0, and every other seat defends with the poison pill
 *   all    every seat raids, extracts and defends
 */
import { availableParallelism } from "node:os";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { DIFFICULTIES, RIVAL_IDS, type RivalId } from "../../ai/src/index";
import { VARIANTS, applyVariant, engineFor, patched, rivalPersonality, type Variant } from "./rescale-variants";
import { HYPO, playDealsGame, type DealsOutcome, type Scripts } from "./mp-deals-game";
import { crnSchedule, interleaveWeighted } from "./schedule";

declare const process: { argv: string[]; exit(code: number): never; stdout: { write(s: string): void } };

function arg(name: string, dflt: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : dflt;
}

const byId = (id: string) => VARIANTS.find((v) => v.id === id)!;
export const MP_VARIANTS: Record<string, Variant> = {
  V0: byId("V0"),
  S2: byId("S2"),
  W15: { id: "W15", text: "Companies ×0.07: mean cap ≈ ƒ2.0k ≈ 1.5 wards built to the zoning cap", coScale: 0.07 },
  Cr: { ...byId("S2"), ...byId("S3"), ...byId("R1a"), rescale: true, id: "Cr", text: "S2 + S3 + R1a + rescale" },
  W15r: { ...byId("S3"), ...byId("R1a"), coScale: 0.07, rescale: true, id: "W15r", text: "W15 + S3 + R1a + rescale" },
};

export type Mode = "none" | "raid0" | "raid0d" | "all" | "mayor0";
const RAID: Scripts = { raid: true, extract: true, raidFrac: 0.5, raidTarget: 2, raidPremium: 1.25 };
function scriptsFor(mode: Mode, i: number): Scripts | undefined {
  if (mode === "raid0") return i === 0 ? RAID : undefined;
  if (mode === "raid0d") return i === 0 ? RAID : { defend: true };
  if (mode === "all") return { ...RAID, defend: true };
  if (mode === "mayor0") return i === 0 ? { mayor: true, mayorFrac: 0.5 } : undefined;
  return undefined;
}

interface Job {
  id: number;
  variant: string;
  mode: Mode;
  seats: number;
  seed: number;
  block: number;
  rotation: number;
  labels: string[];
  cap: number;
}
interface Res {
  job: Job;
  o: DealsOutcome;
  ms: number;
}

function runJob(job: Job): Res {
  const t0 = Date.now();
  const v = MP_VARIANTS[job.variant]!;
  applyVariant(v);
  const difficulty = DIFFICULTIES.master;
  const seats = job.labels.map((label, i) => {
    const scripts = scriptsFor(job.mode, i);
    return { label, brain: { personality: rivalPersonality(label as RivalId, v), difficulty }, ...(scripts ? { scripts } : {}) };
  });
  try {
    const o = playDealsGame({ seed: job.seed, seats, maxQuarters: job.cap, engine: engineFor(v), victories: ["mayor", "monopolist"] });
    return { job, o, ms: Date.now() - t0 };
  } catch (e) {
    return { job, o: { error: String(e).slice(0, 200), kind: "error" } as DealsOutcome, ms: Date.now() - t0 };
  }
}

// ------------------------------------------------------------------ report

const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "–");
const med = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)]!;
};
const q90 = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(0.9 * (s.length - 1)))]!;
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : "–");
const f2 = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : "–");

export function report(results: Res[]): string {
  const groups = new Map<string, Res[]>();
  for (const r of results) {
    const k = `${r.job.seats}|${r.job.variant}|${r.job.mode}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const keys = [...groups.keys()].sort();
  const L: string[] = [];
  L.push(`Games: ${results.length}; errors: ${results.filter((r) => r.o.kind === "error").length}`);
  L.push("");
  L.push("### Endings and length");
  L.push("");
  L.push("| Seats | Variant | Mode | Games | Last standing | Mayor | Monopolist | Unfinished (cap) | Median Q (p90) | Median turns (p90) | Richest at half-table = winner | Richest at Q20 = winner |");
  L.push("|---|---|---|---:|---:|---:|---:|---:|---|---|---:|---:|");
  for (const k of keys) {
    const g = groups.get(k)!;
    const [s, v, m] = k.split("|");
    const ok = g.filter((r) => r.o.kind !== "error");
    const fin = ok.filter((r) => r.o.kind !== "unfinished");
    const c = (kind: string) => ok.filter((r) => r.o.kind === kind).length;
    const half = fin.filter((r) => r.o.halfTableLeader !== null && r.o.winnerIdx !== null);
    const q20 = fin.filter((r) => r.o.richestAtQ20 !== null && r.o.winnerIdx !== null);
    L.push(
      `| ${s} | ${v} | ${m} | ${ok.length} | ${pct(c("last"), ok.length)} | ${pct(c("mayor"), ok.length)} | ${pct(c("monopolist"), ok.length)} | ${pct(c("unfinished"), ok.length)} | ${med(fin.map((r) => r.o.quarters))} (${q90(fin.map((r) => r.o.quarters))}) | ${med(fin.map((r) => r.o.turns))} (${q90(fin.map((r) => r.o.turns))}) | ${pct(half.filter((r) => r.o.halfTableLeader === r.o.winnerIdx).length, half.length)} of ${half.length} | ${pct(q20.filter((r) => r.o.richestAtQ20 === r.o.winnerIdx).length, q20.length)} of ${q20.length} |`,
    );
  }
  L.push("");
  L.push("### Deals between players (per game)");
  L.push("");
  L.push("| Seats | Variant | Mode | Proposed: deed sale / swap / loan / other | Signed (executed): deed sale / swap / loan | Rejected | Lapsed | Games with ≥1 signed deed deal |");
  L.push("|---|---|---|---|---|---:|---:|---:|");
  for (const k of keys) {
    const g = groups.get(k)!.filter((r) => r.o.kind !== "error");
    const [s, v, m] = k.split("|");
    const pm = (kk: string) => f2(mean(g.map((r) => r.o.proposed[kk] ?? 0)));
    const sm = (kk: string) => f2(mean(g.map((r) => r.o.signed[kk] ?? 0)));
    const other = f2(mean(g.map((r) => Object.entries(r.o.proposed).filter(([x]) => !["deedSale", "swap", "loan"].includes(x)).reduce((a, [, y]) => a + y, 0))));
    const anyDeed = g.filter((r) => (r.o.signed.deedSale ?? 0) + (r.o.signed.swap ?? 0) > 0).length;
    L.push(`| ${s} | ${v} | ${m} | ${pm("deedSale")} / ${pm("swap")} / ${pm("loan")} / ${other} | ${sm("deedSale")} / ${sm("swap")} / ${sm("loan")} | ${f2(mean(g.map((r) => r.o.rejected)))} | ${f2(mean(g.map((r) => r.o.lapsed)))} | ${pct(anyDeed, g.length)} |`);
  }
  L.push("");
  L.push("### Control, takeovers and the Monopolist conditions");
  L.push("");
  L.push("| Seats | Variant | Mode | Tender offers / game (success) | Pills / game | Games where a seat ever held > 50% | First control Q (median) | Max stake ever (median %) | Seat-quarters: ≥ 3 charters / a utility / ≥1 majority / ≥2 majorities | Best Monopolist score 5+ / 6 (of 6) | Max charters (median) |");
  L.push("|---|---|---|---|---:|---:|---:|---:|---|---|---:|");
  for (const k of keys) {
    const g = groups.get(k)!.filter((r) => r.o.kind !== "error");
    const [s, v, m] = k.split("|");
    const sq = g.reduce((a, r) => a + r.o.seatQtrs, 0);
    const ch3 = g.reduce((a, r) => a + r.o.seatQtrs3Charters, 0);
    const ut = g.reduce((a, r) => a + r.o.seatQtrsUtility, 0);
    const m1 = g.reduce((a, r) => a + r.o.seatQtrsMaj1, 0);
    const m2 = g.reduce((a, r) => a + r.o.seatQtrsMaj2, 0);
    const ctl = g.filter((r) => r.o.firstControlQ !== null);
    L.push(
      `| ${s} | ${v} | ${m} | ${f2(mean(g.map((r) => r.o.tenderOffers)))} (${f2(mean(g.map((r) => r.o.tenderSuccess)))}) | ${f2(mean(g.map((r) => r.o.pills)))} | ${pct(ctl.length, g.length)} | ${ctl.length ? med(ctl.map((r) => r.o.firstControlQ!)) : "–"} | ${f1(med(g.map((r) => r.o.maxStakeBp / 100)))} | ${pct(ch3, sq)} / ${pct(ut, sq)} / ${pct(m1, sq)} / ${pct(m2, sq)} | ${pct(g.filter((r) => r.o.bestMonoScore >= 5).length, g.length)} / ${pct(g.filter((r) => r.o.bestMonoScore >= 6).length, g.length)} | ${med(g.map((r) => r.o.maxCharters))} |`,
    );
  }
  L.push("");
  L.push("### Council (Mayor) and returns");
  L.push("");
  L.push("| Seats | Variant | Mode | Max councillors at +30 (median / p90) | Games with someone ≥ 7 | Dividend yield per seat-quarter (on P_ref equity) | Rent yield per seat-quarter (on assessed land) | Price ÷ listing at Q4 / Q8 / Q12 / Q16 / Q20 | Company cash ÷ market cap at end |");
  L.push("|---|---|---|---|---:|---:|---:|---|---:|");
  for (const k of keys) {
    const g = groups.get(k)!.filter((r) => r.o.kind !== "error");
    const [s, v, m] = k.split("|");
    const eq = g.reduce((a, r) => a + r.o.eqSum, 0);
    const land = g.reduce((a, r) => a + r.o.landSum, 0);
    const div = g.reduce((a, r) => a + r.o.divToSeats, 0);
    const rent = g.reduce((a, r) => a + r.o.rentToSeats, 0);
    const pr = (q: number) => f2(mean(g.filter((r) => r.o.priceRatio.length >= q).map((r) => r.o.priceRatio[q - 1]!)));
    L.push(
      `| ${s} | ${v} | ${m} | ${med(g.map((r) => r.o.maxCouncil))} / ${q90(g.map((r) => r.o.maxCouncil))} | ${pct(g.filter((r) => r.o.maxCouncil >= 7).length, g.length)} | ${eq ? ((100 * div) / eq).toFixed(2) : "–"}% | ${land ? ((100 * rent) / land).toFixed(1) : "–"}% | ${pr(4)} / ${pr(8)} / ${pr(12)} / ${pr(16)} / ${pr(20)} | ${f2(mean(g.map((r) => r.o.coCashRatio)))} |`,
    );
  }
  // Hypothetical win conditions (post hoc; the engine's rules are unchanged).
  if (results.some((r) => r.o.hypo)) {
    L.push("");
    L.push("### Hypothetical win conditions (first quarter-end any seat met it)");
    L.push("");
    L.push("Cell: share of games where it happened / median turns at that point (p90) / share where that seat went on to win / share where it was the richest seat at the time.");
    L.push("");
    L.push(`| Seats | Variant | Mode | ${HYPO.join(" | ")} |`);
    L.push(`|---|---|---|${HYPO.map(() => "---").join("|")}|`);
    for (const k of keys) {
      const g = groups.get(k)!.filter((r) => r.o.kind !== "error" && r.o.hypo);
      const [s, v, m] = k.split("|");
      const cells = HYPO.map((h) => {
        const hits = g.filter((r) => r.o.hypo[h]);
        if (!hits.length) return "0%";
        const won = hits.filter((r) => r.o.winnerIdx !== null);
        return `${pct(hits.length, g.length)} / ${med(hits.map((r) => r.o.hypo[h]!.turns))} (${q90(hits.map((r) => r.o.hypo[h]!.turns))}) / ${pct(won.filter((r) => r.o.winnerIdx === r.o.hypo[h]!.seat).length, won.length)} / ${pct(hits.filter((r) => r.o.hypo[h]!.leader).length, hits.length)}`;
      });
      L.push(`| ${s} | ${v} | ${m} | ${cells.join(" | ")} |`);
    }
  }
  // Raider payoff: seat 0 under raid modes vs the same seed/rotation with mode none.
  const base = new Map<string, Res>();
  for (const r of results) if (r.job.mode === "none") base.set(`${r.job.seats}|${r.job.variant}|${r.job.seed}|${r.job.rotation}`, r);
  const rows: string[] = [];
  for (const k of keys) {
    const [s, v, m] = k.split("|");
    if (m !== "raid0" && m !== "raid0d" && m !== "mayor0") continue;
    const g = groups.get(k)!.filter((r) => r.o.kind !== "error");
    let n = 0, wR = 0, wB = 0, bR = 0, bB = 0, ctlDiv = 0, div = 0;
    for (const r of g) {
      const b = base.get(`${r.job.seats}|${r.job.variant}|${r.job.seed}|${r.job.rotation}`);
      if (!b || b.o.kind === "error") continue;
      n += 1;
      if (r.o.winnerIdx === 0) wR += 1;
      if (b.o.winnerIdx === 0) wB += 1;
      if (r.o.bankrupt[0]) bR += 1;
      if (b.o.bankrupt[0]) bB += 1;
      ctlDiv += r.o.divWhileCtl[0] ?? 0;
      div += r.o.divBySeat[0] ?? 0;
    }
    const tb = g.reduce((a, r) => a + (r.o.tenderBySeat[0] ?? 0), 0);
    const lob = g.reduce((a, r) => a + (r.o.lobbyBySeat?.[0] ?? 0), 0);
    const myr = g.filter((r) => r.o.kind === "mayor" && r.o.winnerIdx === 0);
    rows.push(`| ${s} | ${v} | ${m} | ${n} | ${pct(wR, n)} vs ${pct(wB, n)} | ${pct(bR, n)} vs ${pct(bB, n)} | ${f2(tb / Math.max(1, g.length))} | ƒ${Math.round(ctlDiv / 100 / Math.max(1, g.length))} of ƒ${Math.round(div / 100 / Math.max(1, g.length))} | ƒ${Math.round(lob / 100 / Math.max(1, g.length))}; Mayor wins ${myr.length} (median turn ${med(myr.map((r) => r.o.turns))}) |`);
  }
  if (rows.length) {
    L.push("");
    L.push("### The raider's payoff (seat 0, paired with the same seed and seating without scripts)");
    L.push("");
    L.push("| Seats | Variant | Mode | Pairs | Seat 0 wins: scripted vs stock AI | Seat 0 bankrupt: scripted vs stock | Bids by seat 0 / game | Seat 0 dividends while controlling / all dividends, per game | Seat 0 lobbying per game; Mayor wins by seat 0 |");
    L.push("|---|---|---|---:|---|---|---:|---|---|");
    L.push(...rows);
  }
  // Win share by rival (mode none), to see which personalities win.
  L.push("");
  L.push("### Wins by personality (mode none)");
  L.push("");
  const vs = [...new Set(results.map((r) => `${r.job.seats}|${r.job.variant}`))].sort();
  L.push(`| Seats | Variant | ${RIVAL_IDS.join(" | ")} |`);
  L.push(`|---|---|${RIVAL_IDS.map(() => "---:").join("|")}|`);
  for (const sv of vs) {
    const g = results.filter((r) => `${r.job.seats}|${r.job.variant}` === sv && r.job.mode === "none" && r.o.kind !== "error");
    if (!g.length) continue;
    const cnt = RIVAL_IDS.map((id) => g.filter((r) => r.o.winnerIdx !== null && r.job.labels[r.o.winnerIdx] === id).length);
    const seatsN = Number(sv.split("|")[0]);
    L.push(`| ${sv.split("|").join(" | ")} | ${cnt.map((c) => pct(c, (g.length * seatsN) / RIVAL_IDS.length)).join(" | ")} |`);
  }
  L.push("");
  L.push("(Wins by personality: wins ÷ games that personality played; 100% = always wins, fair share = 1/seats.)");
  L.push("");
  L.push("Scripted-action refusals (engine said no): " + JSON.stringify(results.reduce((a, r) => { for (const [k, v] of Object.entries(r.o.scriptedFails ?? {})) a[k] = (a[k] ?? 0) + v; return a; }, {} as Record<string, number>)));
  return L.join("\n");
}

async function main(): Promise<void> {
  const fromJson = arg("from-json", "");
  if (fromJson) {
    const results: Res[] = [];
    for (const f of fromJson.split(",").filter(Boolean)) results.push(...(JSON.parse(readFileSync(resolve(f), "utf8")) as { results: Res[] }).results);
    const md = report(results);
    writeFileSync(resolve(arg("out", "mp-deals.md")), md);
    process.stdout.write(md + "\n");
    return;
  }
  if (!patched()) throw new Error("run the patched bundle (mp-deals-build.ts → dist/mp-deals.mjs)");
  const workers = Math.min(3, Number(arg("workers", String(Math.max(1, availableParallelism() - 1)))));
  const minutes = Number(arg("minutes", "20"));
  const cap = Number(arg("cap", "120"));
  const seedBase = Number(arg("seed", "20261201"));
  const variants = arg("variants", "V0").split(",");
  const modes = arg("modes", "none").split(",") as Mode[];
  const blocks = arg("blocks", "4:10").split(",").map((p) => p.split(":").map(Number) as [number, number]);
  const lists: Job[][] = [];
  let id = 0;
  for (const [n, b] of blocks)
    for (const v of variants)
      for (const m of modes) {
        const l = crnSchedule({ experiment: "rivals", policies: RIVAL_IDS, seats: n, blocks: b, seedBase: seedBase + n * 100_019, difficulty: "master", startId: id }).map(
          (j) => ({ id: j.id, variant: v, mode: m, seats: n, seed: j.seed, block: j.block, rotation: j.rotation, labels: j.labels, cap }) as Job,
        );
        id += l.length;
        lists.push(l);
      }
  const jobs = interleaveWeighted(lists as never) as unknown as Job[];
  const t0 = Date.now();
  const deadline = t0 + minutes * 60_000;
  const results: Res[] = [];
  let next = 0;
  let lastLog = 0;
  await new Promise<void>((done) => {
    let live = 0;
    const self = fileURLToPath(import.meta.url);
    const dispatch = (w: Worker) => {
      if (next < jobs.length && Date.now() <= deadline) {
        w.postMessage(jobs[next++]!);
        return;
      }
      void w.terminate();
      live -= 1;
      if (live === 0) done();
    };
    for (let i = 0; i < Math.min(workers, jobs.length); i++) {
      const w = new Worker(self, { workerData: { worker: true } });
      live += 1;
      w.on("message", (r: Res) => {
        results.push(r);
        const now = Date.now();
        if (now - lastLog > 30000) {
          lastLog = now;
          process.stdout.write(`[mp] ${results.length}/${jobs.length} ${((now - t0) / 1000).toFixed(0)}s\n`);
        }
        dispatch(w);
      });
      w.on("error", (e) => {
        process.stdout.write(`[mp] worker error ${String(e)}\n`);
        live -= 1;
        if (live === 0) done();
      });
      dispatch(w);
    }
  });
  // Keep complete blocks only so groups stay paired.
  const byBlock = new Map<string, Res[]>();
  for (const r of results) {
    const k = `${r.job.seats}|${r.job.variant}|${r.job.mode}|${r.job.block}`;
    byBlock.set(k, [...(byBlock.get(k) ?? []), r]);
  }
  const kept = [...byBlock.values()].filter((b) => new Set(b.map((x) => x.job.rotation)).size === RIVAL_IDS.length).flat();
  process.stdout.write(`[mp] kept ${kept.length} of ${results.length}; dispatched ${next}/${jobs.length}; ${((Date.now() - t0) / 60000).toFixed(1)} min\n`);
  const json = arg("json", "");
  if (json) writeFileSync(resolve(json), JSON.stringify({ results: kept }));
  const out = arg("out", "");
  const md = report(kept);
  if (out) writeFileSync(resolve(out), md);
  process.stdout.write(md + "\n");
}

if (isMainThread) {
  main().catch((e) => {
    process.stdout.write(`[mp] failed: ${e instanceof Error ? e.stack : String(e)}\n`);
    process.exit(1);
  });
} else {
  parentPort!.on("message", (job: Job) => parentPort!.postMessage(runJob(job)));
}
