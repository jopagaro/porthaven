/**
 * Equities audit (multiplayer, master rivals): one headless game with every AI seat,
 * recording the Bourse at every quarter end so stock returns can be decomposed and
 * compared with cash, city bonds and property.
 *
 * Sim-only. Reads engine state for measurement (including the hidden phase, which the
 * AI never sees). Does not change any rule.
 */
import { createAiDriver, type Brain } from "../../ai/src/index";
import { makeConfig, DEV_LEVELS, WARDS, BOARD, type Engine, type GameState, type SeatId } from "@lien/engine";
import { fairValueCents, trailingEps, peCyclical, peUtility, riskFreeYield } from "@lien/engine/src/modules/bourse/index";
import { buildingCount, wardLvi, assessedValue } from "@lien/engine/src/modules/bourse/readers";
import { landTaxRateBp, charterHolder } from "@lien/engine/src/modules/property/calc";

export interface CoQ {
  /** P_ref after the quarter-end update and ex-dividend, cents. */
  p: number;
  /** Fair value used at the quarter-end update, cents. */
  f: number;
  /** Dividend per share paid this quarter, cents. */
  d: number;
  /** This quarter's earnings E (company), cents; trailing 4q average EPS, cents. */
  e: number;
  eps4: number;
  pe: number;
  cash: number;
  n: number;
  payout: number;
  muni: 0 | 1;
  /** Shares held by seats (sum), and short interest (shares). */
  held: number;
  short: number;
}

export interface MacroQ {
  q: number;
  phase: string;
  baseBp: number;
  rf4: number;
  rf16: number;
  B: number;
  lvi: number[];
  taxBp: number;
  active: number;
  turns: number;
}

/** Property bucket per quarter: Σ assessed value (start of quarter), Σ street rent collected, count. */
export interface PropQ {
  /** key: "L0" (lot, no charter), "L0c" (chartered lot), "L1".."L4" */
  [k: string]: [number, number, number];
}

export interface SeatQ {
  nw: number;
  cash: number;
  equity: number;
  debt: number;
}

export interface EqGame {
  seed: number;
  seats: number;
  labels: string[];
  winner: string | null;
  quarters: number;
  turns: number;
  error: string | null;
  unfinished: boolean;
  tickers: string[];
  list: Record<string, number>;
  macro: MacroQ[];
  co: Record<string, CoQ[]>;
  prop: PropQ[];
  /** Per quarter: per seat [nw, equity, debt] for solvent seats (else null). */
  seatQ: Array<Array<[number, number, number] | null>>;
  /** Trade totals by seats: notional bought, notional sold, commission, count; dividends received by seats. */
  trades: { buyN: number; sellN: number; buys: number; sells: number; commission: number; slip: number; divs: number; floorN: number; shorts: number; tenders: number; ipos: number; payoutSets: number };
  /** Per seat label: equity share of gross assets averaged over quarters. */
  bankruptQ: Record<string, number>;
  ms: number;
}

function heldBySeats(state: GameState, t: string): number {
  let s = 0;
  for (const seat of state.seats) s += state.shares.holdings[seat.id]?.[t] ?? 0;
  return s;
}

function shortInterest(state: GameState, t: string): number {
  let s = 0;
  for (const p of Object.values(state.positions)) if (p.module === "bourse" && p.kind === "short" && p.status === "open" && p.terms.ticker === t) s += Number(p.terms.qty);
  return s;
}

export function playEqGame(spec: { seed: number; seats: Array<{ label: string; brain: Brain }>; maxQuarters: number; engine: Engine; debts?: (s: GameState, id: SeatId) => number }): EqGame {
  const t0 = Date.now();
  const eng = spec.engine;
  const cfg = makeConfig({ seed: spec.seed, seatCount: spec.seats.length, seats: spec.seats.map((s) => ({ kind: "ai" as const, name: s.brain.personality.name, personality: s.brain.personality.configPersonality })) });
  let state = eng.newGame(cfg);
  const brains: Partial<Record<SeatId, Brain>> = {};
  spec.seats.forEach((s, i) => (brains[`s${i}` as SeatId] = s.brain));
  const driver = createAiDriver(eng, brains);
  const bourse = () => state.modules.bourse as { order: string[]; companies: Record<string, any> };
  const tickers = [...bourse().order];
  const list: Record<string, number> = {};
  for (const t of tickers) list[t] = bourse().companies[t].refE4 / 1e4;
  const g: EqGame = {
    seed: spec.seed,
    seats: spec.seats.length,
    labels: spec.seats.map((s) => s.label),
    winner: null,
    quarters: 0,
    turns: 0,
    error: null,
    unfinished: false,
    tickers,
    list,
    macro: [],
    co: Object.fromEntries(tickers.map((t) => [t, [] as CoQ[]])),
    prop: [],
    seatQ: [],
    trades: { buyN: 0, sellN: 0, buys: 0, sells: 0, commission: 0, slip: 0, divs: 0, floorN: 0, shorts: 0, tenders: 0, ipos: 0, payoutSets: 0 },
    bankruptQ: {},
    ms: 0,
  };
  const streets: number[] = [];
  for (const w of WARDS) streets.push(...w.streets);
  // Start-of-quarter property snapshot: per street [bucket, assessed].
  const snap = (s: GameState): Array<[string, number] | null> =>
    streets.map((sq) => {
      const lot = s.lots[sq]!;
      if (!lot.owner || !String(lot.owner).startsWith("s")) return null;
      const ward = (BOARD[sq] as { ward: number }).ward;
      const lvl = lot.level;
      const key = lvl === 0 ? (charterHolder(s, ward) === lot.owner ? "L0c" : "L0") : `L${lvl}`;
      return [key, assessedValue(s, sq)];
    });
  let prev = snap(state);
  const rentBySq: Record<number, number> = {};
  const divQ: Record<string, number> = {};
  let turns = 0;
  let actions = 0;
  try {
    while (state.status === "playing" && actions < 2_000_000 && state.clock.quarter <= spec.maxQuarters) {
      const r = driver.step(state);
      if (!r) {
        g.error = `no actor (phase ${state.turn.phase})`;
        break;
      }
      actions += 1;
      for (const e of r.events as any[]) {
        switch (e.type) {
          case "core/turnStarted":
            turns += 1;
            break;
          case "property/rentPaid":
            if (e.kind === "rent" && e.owner !== e.payer) rentBySq[e.square] = (rentBySq[e.square] ?? 0) + e.cents;
            break;
          case "bourse/dividend":
            divQ[e.ticker] = e.dps;
            break;
          case "bourse/trade":
            if (String(e.seat).startsWith("s")) {
              if (e.onFloor) g.trades.floorN += 1;
              if (e.qty > 0) {
                g.trades.buyN += 1;
                g.trades.buys += e.notional;
              } else {
                g.trades.sellN += 1;
                g.trades.sells += e.notional;
              }
              g.trades.commission += e.commission;
              if (e.kind === "short") g.trades.shorts += 1;
            }
            break;
          case "bourse/tenderOffer":
            g.trades.tenders += 1;
            break;
          case "bourse/ipo":
            g.trades.ipos += 1;
            break;
          case "bourse/payoutSet":
            g.trades.payoutSets += 1;
            break;
          case "core/seatBankrupt":
            g.bankruptQ[e.seat] = r.state.clock.quarter;
            break;
          case "core/quarterEnded": {
            const s = r.state;
            const b = s.modules.bourse as { order: string[]; companies: Record<string, any> };
            const m = s.modules.macro as { phase: string; baseBp: number };
            const lvi = WARDS.map((_, i) => wardLvi(s, i + 1));
            const active = s.seats.filter((x) => x.status === "active");
            g.macro.push({ q: e.quarter, phase: m.phase, baseBp: m.baseBp, rf4: riskFreeYield(s, 4), rf16: riskFreeYield(s, 16), B: buildingCount(s), lvi, taxBp: landTaxRateBp(s), active: active.length, turns });
            for (const t of tickers) {
              const c = b.companies[t];
              if (!c) continue;
              const n = s.shares.outstanding[t] ?? 0;
              const eps4 = trailingEps(s, c);
              const base = m.baseBp;
              const pe = c.model === "utility" ? peUtility(base) : c.model === "ipo" ? 0 : peCyclical(base, m.phase as never);
              const hist = c.earningsHist as number[];
              let held = heldBySeats(s, t);
              g.co[t]!.push({
                p: c.refE4 / 1e4,
                f: fairValueCents(s, t),
                d: divQ[t] ?? 0,
                e: hist.length ? hist[hist.length - 1]! : 0,
                eps4,
                pe,
                cash: s.ledger.cash[t] ?? 0,
                n,
                payout: c.payoutBp,
                muni: c.municipalised ? 1 : 0,
                held,
                short: shortInterest(s, t),
              });
              if (divQ[t]) g.trades.divs += (divQ[t] ?? 0) * held;
              delete divQ[t];
            }
            // Property: rent collected this quarter on each street vs its start-of-quarter bucket.
            const pq: PropQ = {};
            prev.forEach((x, i) => {
              if (!x) return;
              const [k, av] = x;
              const sq = streets[i]!;
              const row = (pq[k] ??= [0, 0, 0]);
              row[0] += av;
              row[1] += rentBySq[sq] ?? 0;
              row[2] += 1;
            });
            g.prop.push(pq);
            for (const k of Object.keys(rentBySq)) delete rentBySq[Number(k)];
            prev = snap(s);
            g.seatQ.push(
              s.seats.map((x) => {
                if (x.status !== "active") return null;
                const nw = eng.netWorth(s, x.id);
                let eq = 0;
                for (const t of tickers) {
                  const c = b.companies[t];
                  const h = s.shares.holdings[x.id]?.[t] ?? 0;
                  if (c && h > 0) eq += (h * c.refE4) / 1e4;
                }
                const debt = spec.debts ? spec.debts(s, x.id) : 0;
                return [nw, eq, debt];
              }),
            );
            break;
          }
        }
      }
      state = r.state;
    }
    if (state.status === "playing" && !g.error && state.clock.quarter <= spec.maxQuarters) g.error = "action cap";
  } catch (e) {
    g.error = e instanceof Error ? e.message.slice(0, 300) : String(e);
  }
  g.unfinished = !g.error && state.status === "playing";
  const w = state.result?.winner ?? null;
  g.winner = w ? spec.seats[Number(String(w).slice(1))]!.label : null;
  g.quarters = state.clock.quarter;
  g.turns = turns;
  g.ms = Date.now() - t0;
  void DEV_LEVELS;
  return g;
}
