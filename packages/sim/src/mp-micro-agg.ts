/** mp-micro: summarise the game runs (m3-games-*.json). npx vite-node src/mp-micro-agg.ts <dir> */
import { readFileSync, existsSync } from "node:fs";
declare const process: { argv: string[] };
const dir = process.argv[2]!;
const q = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))]! : NaN; };
const mean = (xs: number[]) => xs.reduce((a, x) => a + x, 0) / Math.max(1, xs.length);
const pc = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;
const f = (c: number) => `ƒ${(c / 100).toFixed(0)}`;
for (const v of ["V0", "S2", "Cr"]) {
  const p = `${dir}/m3-games-${v}.json`;
  if (!existsSync(p)) continue;
  const { A } = JSON.parse(readFileSync(p, "utf8"));
  console.log(`\n### ${v}: ${A.games} games, ${A.turns} turns (${(A.turns / A.games).toFixed(0)}/game), ${A.quarters} quarter-ends`);
  console.log(`- trades by kind: ${JSON.stringify(A.trades)}; player trades/game ${(A.playerTrades / A.games).toFixed(1)}; on the floor ${pc(A.floorTrades / Math.max(1, A.playerTrades))}`);
  console.log(`- order size, % of float: p50 ${pc(q(A.tradeQtyPctFloat, 0.5))}, p90 ${pc(q(A.tradeQtyPctFloat, 0.9))}, max ${pc(q(A.tradeQtyPctFloat, 0.999))}; notional p50 ${f(q(A.tradeNotional, 0.5))}, p90 ${f(q(A.tradeNotional, 0.9))}`);
  console.log(`- cost vs pre-trade mid (spread + impact + commission) ${pc(A.costVsMid / A.notional, 2)} of notional; commission alone ${pc(A.commission / A.notional, 2)}; opening bell ${f(A.openingBell / A.games)}/game`);
  console.log(`- per seat: trading cost ÷ peak net worth p50 ${pc(q(A.seatTradeCostShare, 0.5), 2)}, p90 ${pc(q(A.seatTradeCostShare, 0.9), 2)}`);
  console.log(`- inquiries ${A.inquiries} (${(A.inquiries / A.games).toFixed(2)}/game), rumours ${A.rumours}, shorts ${A.shortsOpened}, margin calls ${A.marginCalls}, forced sales ${A.forcedLiquidations}`);
  console.log(`- quarter-end ln(P_ref/fair): mean ${pc(mean(A.gap))}, p10 ${pc(q(A.gap, 0.1))}, p90 ${pc(q(A.gap, 0.9))}; |crowd cum| mean ${pc(mean(A.crowdCum))}, p90 ${pc(q(A.crowdCum, 0.9))}`);
  const tsr = A.tsr as number[];
  console.log(`- quarterly TSR per company (price + dividend): mean ${pc(mean(tsr), 2)}, median ${pc(q(tsr, 0.5), 2)}, sd ${pc(Math.sqrt(mean(tsr.map((x: number) => (x - mean(tsr)) ** 2))), 1)}; base rate mean ${(mean(A.baseBp) / 100).toFixed(2)}% a year (${(mean(A.baseBp) / 400).toFixed(2)}%/qtr)`);
  const qs = Object.keys(A.priceRatioByQ).map(Number).sort((a, b) => a - b).filter((x) => [1, 2, 4, 8, 12, 16, 20, 24].includes(x));
  console.log(`- P_ref / listing (mean) by quarter: ${qs.map((x) => `Q${x} ${mean(A.priceRatioByQ[x]).toFixed(2)} (fair ${mean(A.fairRatioByQ[x]).toFixed(2)}, n=${A.priceRatioByQ[x].length})`).join("; ")}`);
}
