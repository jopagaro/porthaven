/**
 * Money-supply probe CLI: where does the money come from?
 *
 *   npx vite-node src/moneyprobe.ts [seeds=1..12] [seats=4] [maxQuarters=16] [leverage|rivals]
 *
 * Prints, per ledger reason, the cents created (sector → holder) and destroyed
 * (holder → sector), net, and the share of the total net creation, plus the
 * per-game growth of M. Rows are pooled over every seed.
 */
import { LEVERAGE_POLICY_IDS, RIVAL_IDS } from "../../ai/src/index";
import { cagr, mergeFlows, phaseGrowth, probeMoney, type MoneyProbeResult, type ReasonFlow } from "./money";

function parseSeeds(s: string): number[] {
  if (s.includes("..")) {
    const [a, b] = s.split("..").map(Number);
    return Array.from({ length: b! - a! + 1 }, (_, i) => a! + i);
  }
  return s.split(",").map(Number);
}

const seeds = parseSeeds(process.argv[2] ?? "1..12");
const seats = Number(process.argv[3] ?? 4);
const maxQuarters = Number(process.argv[4] ?? 16);
const pool: readonly string[] = process.argv[5] === "rivals" ? RIVAL_IDS : LEVERAGE_POLICY_IDS;

const results: MoneyProbeResult[] = [];
for (const seed of seeds) {
  const policies = Array.from({ length: seats }, (_, i) => pool[(seed + i) % pool.length]!);
  const r = probeMoney({ seed, policies, maxQuarters });
  results.push(r);
  const g = cagr(r);
  console.log(
    `seed ${seed} Q${r.quarters} M ${(r.supply[0]! / 100).toFixed(0)} → ${(r.supply[r.quarters]! / 100).toFixed(0)} (seats ${(r.seatSupply[0]! / 100).toFixed(0)} → ${(r.seatSupply[r.quarters]! / 100).toFixed(0)})  ` +
      `linear ${r.growthBpPerYear === null ? "–" : (r.growthBpPerYear / 100).toFixed(1)}%/yr  cagr ${g === null ? "–" : (g * 100).toFixed(1)}%/yr` +
      (r.error ? `  ERROR ${r.error}` : ""),
  );
}

function table(flows: Record<string, ReasonFlow>, label: string, games: number): void {
  const rows = Object.entries(flows).map(([k, f]) => ({ k, ...f, net: f.created - f.destroyed }));
  const totalNet = rows.filter((r) => r.k !== "(starting cash)").reduce((a, r) => a + r.net, 0);
  rows.sort((a, b) => b.net - a.net);
  console.log(`\n## ${label} (ƒ per game, mean over ${games} games)`);
  console.log("| reason | created | destroyed | net | share of net creation |");
  console.log("|---|---:|---:|---:|---:|");
  for (const r of rows) {
    if (r.created === 0 && r.destroyed === 0) continue;
    const share = r.k === "(starting cash)" ? "" : `${((r.net / totalNet) * 100).toFixed(1)}%`;
    console.log(`| ${r.k} | ${(r.created / 100 / games).toFixed(0)} | ${(r.destroyed / 100 / games).toFixed(0)} | ${(r.net / 100 / games).toFixed(0)} | ${share} |`);
  }
  console.log(`| **total net creation (excl. starting cash)** | | | **${(totalNet / 100 / games).toFixed(0)}** | |`);
}

table(mergeFlows(results), `All reasons, ${seats} seats, ≤ Q${maxQuarters}`, results.length);
const phases: Record<string, Record<string, ReasonFlow>> = {};
for (const r of results)
  for (const [ph, m] of Object.entries(r.byPhase)) for (const [k, f] of Object.entries(m)) {
    const x = ((phases[ph] ??= {})[k] ??= { created: 0, destroyed: 0 });
    x.created += f.created;
    x.destroyed += f.destroyed;
  }
const pct = (x: number | null) => (x === null ? "–" : `${(x * 100).toFixed(1)}%`);
console.log("\n| phase | net creation ƒ/game | M growth / yr | seat cash growth / yr |");
console.log("|---|---:|---:|---:|");
for (const [ph, m] of Object.entries(phases)) {
  const net = Object.values(m).reduce((a, f) => a + f.created - f.destroyed, 0);
  console.log(`| ${ph} | ${(net / 100 / results.length).toFixed(0)} | ${pct(phaseGrowth(results, ph))} | ${pct(phaseGrowth(results, ph, "seatSupply"))} |`);
}
const gs = results.map((r) => cagr(r)).filter((x): x is number => x !== null);
const lin = results.map((r) => r.growthBpPerYear).filter((x): x is number => x !== null);
console.log(`\nmean CAGR ${((gs.reduce((a, b) => a + b, 0) / gs.length) * 100).toFixed(1)}%/yr; mean linear (old sim metric) ${(lin.reduce((a, b) => a + b, 0) / lin.length / 100).toFixed(1)}%/yr`);
