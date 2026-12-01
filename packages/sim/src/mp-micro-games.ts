/**
 * mp-micro: what trading actually costs and does in AI-vs-AI multiplayer games (audit 3, 2026-11-30).
 *
 * 4 seats, every seat at `master`, the seven rivals rotated. Variants reuse the rescale study's machinery
 * (rescale-variants.ts; the bundle is built with rescale-patches.ts by mp-micro-build.ts). Records every
 * Bourse trade (size as % of float, cost vs the mid before it, commission, floor), every quarter-end
 * (P_ref vs fair value, the crowd's cumulative drift, quarterly total shareholder return), inquiries.
 *
 *   node dist/mp-micro-games.mjs <variantId> <seedFrom> <seedTo> <out.json>
 */
import { writeFileSync } from "node:fs";
import { DIFFICULTIES, RIVAL_IDS, createAiDriver, type Brain, type RivalId } from "../../ai/src/index";
import { makeConfig, type GameState, type SeatId } from "@lien/engine";
import { RESCALE, VARIANTS, applyVariant, combo, engineFor, rivalPersonality, type Variant } from "./rescale-variants";

declare const process: { argv: string[] };

const [vid = "V0", fromS = "1", toS = "10", outPath = "/dev/null"] = process.argv.slice(2);
function variantOf(id: string): Variant {
  if (id === "Cr") return combo("Cr", ["S2", "S3", "R1a"], RESCALE);
  const v = VARIANTS.find((x) => x.id === id);
  if (!v) throw new Error(`unknown variant ${id}`);
  return v;
}
const variant = variantOf(vid);

interface Agg {
  games: number;
  turns: number;
  quarters: number;
  trades: Record<string, number>;
  tradeQtyPctFloat: number[]; // per player trade (buy/sell/short/cover), |qty| / outstanding
  tradeNotional: number[]; // cents
  costVsMid: number; // Σ cents paid over (buy) / under (sell) the pre-trade mid, incl. commission
  commission: number;
  notional: number;
  floorTrades: number;
  playerTrades: number;
  openingBell: number;
  inquiries: number;
  inquiryFines: number;
  rumours: number;
  shortsOpened: number;
  marginCalls: number;
  forcedLiquidations: number;
  // quarter-end
  gap: number[]; // ln(P_ref / fair) after the update
  crowdCum: number[]; // |crowd cumulative| at quarter end
  tsr: number[]; // (ref_q + dps) / ref_{q-1} - 1 per company-quarter
  priceRatioByQ: Record<number, number[]>; // ref / listing by quarter
  fairRatioByQ: Record<number, number[]>; // fair / listing by quarter
  // seats
  seatTradeCostShare: number[]; // per seat-game: trading cost ÷ peak gross
  winnerStockTrades: number[];
  baseBp: number[];
}

const A: Agg = {
  games: 0, turns: 0, quarters: 0, trades: {}, tradeQtyPctFloat: [], tradeNotional: [], costVsMid: 0, commission: 0, notional: 0,
  floorTrades: 0, playerTrades: 0, openingBell: 0, inquiries: 0, inquiryFines: 0, rumours: 0, shortsOpened: 0, marginCalls: 0, forcedLiquidations: 0,
  gap: [], crowdCum: [], tsr: [], priceRatioByQ: {}, fairRatioByQ: {}, seatTradeCostShare: [], winnerStockTrades: [], baseBp: [],
};

type Co = { refE4: number; tempE9: number; crowdCumE9: number; listingPriceCents: number; lastDpsCents: number };
const cos = (s: GameState) => (s.modules.bourse as { companies: Record<string, Co> }).companies;
const midOf = (c: Co) => (c.refE4 / 1e4) * Math.exp(c.tempE9 / 1e9);

const from = Number(fromS), to = Number(toS);
for (let seed = from; seed <= to; seed++) {
  applyVariant(variant);
  const eng = engineFor(variant);
  const rot = seed % RIVAL_IDS.length;
  const ids = [0, 1, 2, 3].map((i) => RIVAL_IDS[(rot + i * 2) % RIVAL_IDS.length]!) as RivalId[];
  const brains: Partial<Record<SeatId, Brain>> = {};
  ids.forEach((r, i) => (brains[`s${i}` as SeatId] = { personality: rivalPersonality(r, variant), difficulty: DIFFICULTIES.master }));
  const cfg = makeConfig({ seed: 900_000 + seed, seatCount: 4, seats: ids.map((r) => ({ kind: "ai" as const, name: brains[`s${ids.indexOf(r)}` as SeatId]!.personality.name, personality: brains[`s${ids.indexOf(r)}` as SeatId]!.personality.configPersonality })) });
  let st = eng.newGame(cfg);
  const driver = createAiDriver(eng, brains);
  const seatCost: Record<string, number> = {};
  const seatPeak: Record<string, number> = {};
  const seatTrades: Record<string, number> = {};
  const lastRef: Record<string, number> = {};
  const pendingDps: Record<string, number> = {};
  for (const [t, c] of Object.entries(cos(st))) lastRef[t] = c.refE4 / 1e4;
  let n = 0;
  while (st.status === "playing" && n++ < 2_000_000 && st.clock.quarter <= 120) {
    const before = st;
    const r = driver.step(st);
    if (!r) break;
    for (const e of r.events as Array<Record<string, any>>) {
      if (e.type === "core/turnStarted") A.turns++;
      else if (e.type === "bourse/trade") {
        A.trades[e.kind] = (A.trades[e.kind] ?? 0) + 1;
        if (e.kind === "openingBell") {
          A.openingBell += e.notional;
          continue;
        }
        const c0 = cos(before)[e.ticker];
        const N = before.shares.outstanding[e.ticker] ?? 500;
        const q = Math.abs(e.qty);
        const mid = c0 ? midOf(c0) : e.avgPriceCents;
        const cost = (e.qty > 0 ? e.avgPriceCents - mid : mid - e.avgPriceCents) * q + e.commission;
        A.costVsMid += cost;
        A.commission += e.commission;
        A.notional += e.notional;
        if (e.kind === "buy" || e.kind === "sell" || e.kind === "short" || e.kind === "cover") {
          A.playerTrades++;
          A.tradeQtyPctFloat.push(q / N);
          A.tradeNotional.push(e.notional);
          if (e.onFloor) A.floorTrades++;
        }
        seatCost[e.seat] = (seatCost[e.seat] ?? 0) + cost;
        seatTrades[e.seat] = (seatTrades[e.seat] ?? 0) + 1;
      } else if (e.type === "bourse/inquiry") {
        A.inquiries++;
        A.inquiryFines += (e.profit ?? 0) + (e.fine ?? 0);
      } else if (e.type === "bourse/rumour") A.rumours++;
      else if (e.type === "bourse/shortOpened") A.shortsOpened++;
      else if (e.type === "bourse/marginCall") A.marginCalls++;
      else if (e.type === "bourse/forcedLiquidation") A.forcedLiquidations++;
      else if (e.type === "bourse/priceUpdate") {
        const c = cos(r.state)[e.ticker];
        if (!c) continue;
        const ref = e.refCents, fair = e.fairCents;
        if (ref > 0 && fair > 0) A.gap.push(Math.log(ref / fair));
        A.crowdCum.push(Math.abs(c.crowdCumE9 / 1e9));
        const q = r.state.clock.quarter;
        (A.priceRatioByQ[q] ??= []).push(ref / c.listingPriceCents);
        (A.fairRatioByQ[q] ??= []).push(fair / c.listingPriceCents);
      } else if (e.type === "core/quarterEnded") {
        A.quarters++;
        A.baseBp.push(Number((r.state.modules.macro as { baseBp?: number } | undefined)?.baseBp ?? 0));
        // TSR: price move + the dividend paid this quarter (DPS is removed from the price at step 5)
        for (const [t, c] of Object.entries(cos(r.state))) {
          const ref = c.refE4 / 1e4;
          const dps = pendingDps[t] ?? 0;
          pendingDps[t] = 0;
          if (lastRef[t]) A.tsr.push((ref + dps) / lastRef[t]! - 1);
          lastRef[t] = ref;
        }
        for (const s of r.state.seats) if (s.status === "active") seatPeak[s.id] = Math.max(seatPeak[s.id] ?? 0, eng.netWorth(r.state, s.id));
      }
    }
    st = r.state;
  }
  A.games++;
  for (const s of Object.keys(seatPeak)) if ((seatPeak[s] ?? 0) > 0) A.seatTradeCostShare.push((seatCost[s] ?? 0) / seatPeak[s]!);
  const w = (st.result as { winner?: SeatId } | null)?.winner;
  if (w) A.winnerStockTrades.push(seatTrades[w] ?? 0);
}
writeFileSync(outPath, JSON.stringify({ variant: vid, from, to, A }));
console.log(`done ${vid} ${from}-${to}: ${A.games} games, ${A.playerTrades} trades`);
