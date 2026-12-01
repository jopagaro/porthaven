/**
 * One headless game of the M1 multiplayer study (mp-sim-*): AI stand-ins at `master` in every
 * seat, the variant's harness rules (the Closing Bell and half-table rule, Keys of the City, the
 * R3 claw-back, the R9 Chair-credit proxy, the R11 loan auction, tender answers) and the census
 * the report needs. The sim reads hidden state only for measurement.
 */
import { makeConfig, type Engine, type GameState, type SeatId } from "@lien/engine";
import { seatDebts, type Brain } from "../../ai/src/index";
import { assessedValue, refPriceCents } from "../../ai/src/engine";
import { councilControl } from "../../engine/src/modules/politics/index";
import { bondAssets } from "../../engine/src/modules/bourse/bonds";
import { createSimDriver, newLoanStats, type LoanStats } from "./mp-sim-driver";
import { keysOf, m1Tender, held, outOf, tickersOf, type SimHooks } from "./mp-sim-hooks";
import type { SimVariant } from "./mp-sim-variants";

export const BELL_QUARTER = 12;

/** [cash, deeds, equity, bonds, notes, debt] in florins at the end (or at bankruptcy: zeros). */
export type Mix = [number, number, number, number, number, number];

export interface SimSeat {
  label: string;
  bankrupt: boolean;
  bankruptQ: number | null;
  bankruptTurn: number | null;
  /** Bell worth at the end (florins); 0 when bankrupt. */
  worth: number;
  mix: Mix;
  maxKeys: number;
  maxControl: number;
  chairsMax: number;
  trades: number;
  tradeCost: number;
  tradeVolume: number;
  peakWorth: number;
  tenders: number;
  tendersWon: number;
  levyPaid: number;
  dividends: number;
  rentIn: number;
  rentOut: number;
  lent: number;
  received: number;
  borrowedTable: number;
  hookActions: number;
  blockBuys: number;
  bondBuys: number;
  bondSells: number;
  signedDeed: number;
  signedOther: number;
  proposed: number;
}

export interface SimCo {
  t: string;
  years: number;
  trLog: number;
  priceLog: number;
  sdQ: number;
  divYield: number;
}

export interface SimOutcome {
  seed: number;
  startPhase: string;
  quarters: number;
  turns: number;
  reason: string;
  ending: "bell" | "halfTable" | "keys" | "mayor" | "monopolist" | "lastSolvent" | "unfinished" | "error";
  winner: number | null;
  winnerWasRichest: boolean | null;
  richestAtQ8: number | null;
  error: string | null;
  seats: SimSeat[];
  cos: SimCo[];
  basketTR: number;
  bondIndex: number;
  maxPayment: number;
  knockouts: number;
  bankruptcies: number;
  writeOffResidual: number;
  clawed: number;
  money0: number;
  moneyEnd: number;
  loans: LoanStats;
  tenders: Array<[number, number]>; // [price ÷ ref at offer, success 0/1]
  levyTotal: number;
  chairCreditPeak: number;
  forfeited: number;
  notesOutstanding: number;
  qnw: Array<[number, number, Array<number | null>]>;
  ms: number;
}

type FlowBook = Record<string, Record<string, { in: number; out: number }>>;
const acc = (): FlowBook => ((globalThis as { __MPF?: FlowBook }).__MPF ??= {});

function flow(state: GameState, ent: string, reason: string, dir: "in" | "out"): number {
  const a = acc()[ent]?.[reason]?.[dir] ?? 0;
  const b = ((state.ledger.entityFlows?.[ent as SeatId] ?? {}) as Record<string, { in: number; out: number }>)[reason]?.[dir] ?? 0;
  return a + b;
}

function equityOf(state: GameState, seat: SeatId): number {
  let e = 0;
  for (const t of tickersOf(state)) {
    const h = held(state, seat, t);
    if (h > 0) e += h * refPriceCents(state, t);
  }
  return e;
}

/** R4 valuation: cash + deeds at assessed value + shares at P_ref + city bonds + notes held − debts (cents). */
export function bellMix(state: GameState, seat: SeatId): Mix {
  const cash = state.ledger.cash[seat] ?? 0;
  let deeds = 0;
  for (const l of state.lots) if (l.owner === seat) deeds += assessedValue(state, l.square);
  const eq = equityOf(state, seat);
  let bonds = 0;
  try {
    bonds = bondAssets(state, seat);
  } catch {
    bonds = 0;
  }
  let notes = 0;
  for (const p of Object.values(state.positions)) if (p.creditor === seat && p.status === "open" && p.module === "contracts") notes += p.principal;
  const debt = seatDebts(state, seat, state.modules.macro?.baseBp ?? 400).reduce((a, d) => a + d.owed, 0);
  return [cash, deeds, eq, bonds, notes, debt];
}
const worthOf = (m: Mix) => m[0] + m[1] + m[2] + m[3] + m[4] - m[5];

export interface SimSpec {
  seed: number;
  seats: Array<{ label: string; brain: Brain; hooks: SimHooks }>;
  maxQuarters: number;
  engine: Engine;
  variant: SimVariant;
  startPhase: string;
}

export function playSimGame(spec: SimSpec): SimOutcome {
  const t0 = Date.now();
  const eng = spec.engine;
  const v = spec.variant;
  const ll = ((globalThis as { __LL?: Record<string, any> }).__LL ?? {}) as Record<string, any>;
  (globalThis as { __MPF?: FlowBook }).__MPF = {};
  const instant: Array<"mayor" | "monopolist"> = v.m1 ? ["mayor"] : ["mayor", "monopolist"];
  const cfg = makeConfig({
    seed: spec.seed,
    seatCount: spec.seats.length,
    instantVictories: instant,
    seats: spec.seats.map((s) => ({ kind: "ai" as const, name: s.brain.personality.name, personality: s.brain.personality.configPersonality })),
  });
  let state = eng.newGame(cfg);
  const ids = state.seats.map((s) => s.id);
  const idx = (s: string) => ids.indexOf(s as SeatId);
  const brains: Partial<Record<SeatId, Brain>> = {};
  const hooks: Partial<Record<SeatId, SimHooks>> = {};
  const labels: Partial<Record<SeatId, string>> = {};
  spec.seats.forEach((s, i) => {
    brains[ids[i]!] = s.brain;
    hooks[ids[i]!] = s.hooks;
    labels[ids[i]!] = s.label;
  });
  const loans = newLoanStats();
  const driver = createSimDriver(eng, brains, hooks, labels, loans);
  const seats: SimSeat[] = spec.seats.map((s) => ({
    label: s.label, bankrupt: false, bankruptQ: null, bankruptTurn: null, worth: 0, mix: [0, 0, 0, 0, 0, 0], maxKeys: 0, maxControl: 0, chairsMax: 0,
    trades: 0, tradeCost: 0, tradeVolume: 0, peakWorth: 0, tenders: 0, tendersWon: 0, levyPaid: 0, dividends: 0, rentIn: 0, rentOut: 0, lent: 0, received: 0, borrowedTable: 0,
    hookActions: 0, blockBuys: 0, bondBuys: 0, bondSells: 0, signedDeed: 0, signedOther: 0, proposed: 0,
  }));

  // ---- Harness globals for this game.
  let maxPayment = 0;
  let levyTotal = 0;
  const lastPay: Record<string, { cents: number; turn: number }> = {};
  const rentBook: Record<number, Record<string, Record<string, number>>> = {};
  let writeOffResidual = 0;
  let clawed = 0;
  const g = globalThis as Record<string, unknown>;
  g.__M1rent = (st: GameState, payer: string, payee: string, cents: number, _kind: string, levy: number) => {
    if (cents > maxPayment) maxPayment = cents;
    lastPay[payer] = { cents, turn: st.turn.turnNumber };
    const q = st.clock.quarter;
    const b = ((rentBook[q] ??= {})[payer] ??= {});
    b[payee] = (b[payee] ?? 0) + cents - (levy ?? 0);
    const k = idx(payer);
    if (k >= 0) {
      seats[k]!.levyPaid += (levy ?? 0) / 100;
      seats[k]!.rentOut += cents / 100;
    }
    const j = idx(payee);
    if (j >= 0) seats[j]!.rentIn += (cents - (levy ?? 0)) / 100;
    levyTotal += (levy ?? 0) / 100;
  };
  g.__M1claw = (st: GameState, ctx: { transfer(from: string, to: string, cents: number, reason: string, o?: unknown): void }, seat: string, owed: number) => {
    const q = st.clock.quarter;
    const by: Record<string, number> = {};
    for (const qq of [q, q - 1]) for (const [p, c] of Object.entries(rentBook[qq]?.[seat] ?? {})) by[p] = (by[p] ?? 0) + c;
    const total = Object.values(by).reduce((a, x) => a + x, 0);
    if (total <= 0) return 0;
    let got = 0;
    for (const p of Object.keys(by).sort()) {
      const s = st.seats.find((x) => x.id === p);
      if (!s || s.status !== "active" || p === seat) continue;
      const want = Math.floor((owed * by[p]!) / total);
      const x = Math.max(0, Math.min(want, st.ledger.cash[p as SeatId] ?? 0));
      if (x > 0) {
        ctx.transfer(p, seat, x, "banking:writeOff");
        got += x;
      }
    }
    return got;
  };
  g.__M1writeOff = (residual: number, c: number) => {
    writeOffResidual += residual / 100;
    clawed += c / 100;
  };
  let chairCreditPeak = 0;
  g.__M1chair = (st: GameState, seat: string) => {
    let c = 0;
    for (const t of tickersOf(st)) {
      const out = outOf(st, t);
      const h = held(st, seat, t);
      if (h * 2 <= out) continue;
      const spare = (st.ledger.cash[t] ?? 0) - (ll.reserveCents ?? 0);
      if (spare <= 0) continue;
      c += Math.min(spare, h * refPriceCents(st, t));
    }
    const out = Math.max(0, Math.floor(c / 1000) * 1000);
    if (out / 100 > chairCreditPeak) chairCreditPeak = out / 100;
    return out;
  };
  g.__M1tender = (st: GameState, seat: SeatId, o: { bidder: SeatId; ticker: string; priceCents: number }, free: number) => m1Tender(st, seat, o, free);

  const moneyOf = (st: GameState) => {
    let m = 0;
    for (const s of st.seats) m += Math.max(0, st.ledger.cash[s.id] ?? 0);
    for (const t of Object.keys(st.modules.bourse?.companies ?? {})) m += st.ledger.cash[t] ?? 0;
    return m / 100;
  };
  const money0 = moneyOf(state);

  // Company total-return census.
  const list: Record<string, number> = {};
  const lastRef: Record<string, number> = {};
  const trIdx: Record<string, number> = {};
  const qrets: Record<string, number[]> = {};
  const divSum: Record<string, number> = {};
  const dpsQ: Record<string, number> = {};
  for (const t of tickersOf(state)) {
    list[t] = refPriceCents(state, t);
    lastRef[t] = list[t]!;
    trIdx[t] = 1;
    qrets[t] = [];
    divSum[t] = 0;
  }
  let bondIndex = 1;
  const offerInfo: Record<string, { k: number; ratio: number }> = {};
  const tenders: Array<[number, number]> = [];
  const keyStreak: number[] = ids.map(() => 0);
  const qnw: Array<[number, number, Array<number | null>]> = [];
  let richestAtQ8: number | null = null;
  const auctionLoans: Array<{ lender: SeatId; square: number | null }> = [];
  let turns = 0;
  let actions = 0;
  let error: string | null = null;
  let ending: SimOutcome["ending"] | null = null;
  let winner: number | null = null;
  let winnerWasRichest: boolean | null = null;
  let knockouts = 0;
  let bankruptcies = 0;

  const activeIdx = (st: GameState) => ids.map((_, k) => k).filter((k) => st.seats[k]!.status === "active");
  const richest = (st: GameState): number | null => {
    let best: number | null = null;
    let bw = -Infinity;
    let bc = -Infinity;
    for (const k of activeIdx(st)) {
      const m = bellMix(st, ids[k]!);
      const w = worthOf(m);
      if (w > bw || (w === bw && m[0] > bc)) (bw = w), (bc = m[0]), (best = k);
    }
    return best;
  };

  try {
    while (state.status === "playing" && actions < 3_000_000 && state.clock.quarter <= spec.maxQuarters) {
      const before = state;
      const r = driver.step(state);
      if (!r) {
        error = `no actor (phase ${state.turn.phase})`;
        break;
      }
      actions += 1;
      const si = idx(r.seat);
      const a = r.action;
      if (r.auction) {
        const L = idx(r.auction.lender);
        if (L >= 0) seats[L]!.lent += r.auction.principal / 100;
        if (si >= 0) seats[si]!.borrowedTable += r.auction.principal / 100;
        const c = (r.state.modules.contracts as { contracts?: Record<string, { draft: { collateral: Array<{ asset: { kind: string; square?: number } }> } }> } | undefined)?.contracts?.[(a as { contract: string }).contract];
        const sq = c?.draft.collateral[0]?.asset.square ?? null;
        auctionLoans.push({ lender: r.auction.lender, square: r.auction.pledged ? sq : null });
      } else if (si >= 0 && a.type === "contracts/propose") seats[si]!.proposed += 1;
      else if (si >= 0 && a.type === "contracts/sign") {
        const id = (a as { contract: string }).contract;
        const c = (before.modules.contracts as { contracts?: Record<string, { draft: { clauses: Array<{ action: { kind: string } }> } }> } | undefined)?.contracts?.[id];
        const kinds = c ? c.draft.clauses.map((x) => x.action.kind) : [];
        if (kinds.includes("transfer_deed")) seats[si]!.signedDeed += 1;
        else seats[si]!.signedOther += 1;
      }
      if ((a.type === "bourse/buy" || a.type === "bourse/sell") && si >= 0) {
        const x = a as { ticker: string; qty: number };
        const ref = refPriceCents(before, x.ticker);
        const d = (r.state.ledger.cash[r.seat] ?? 0) - (before.ledger.cash[r.seat] ?? 0);
        const fair = x.qty * ref * (a.type === "bourse/buy" ? -1 : 1);
        seats[si]!.trades += 1;
        seats[si]!.tradeVolume += (x.qty * ref) / 100;
        seats[si]!.tradeCost += Math.max(0, fair - d) / 100;
      }
      if (si >= 0 && a.type === "bourse/buyBond") seats[si]!.bondBuys += (a as { units: number }).units;
      if (si >= 0 && a.type === "bourse/sellBond") seats[si]!.bondSells += (a as { units: number }).units;
      for (const e of r.events) {
        if (e.type === "core/turnStarted") turns += 1;
        else if (e.type === "core/seatBankrupt") {
          const k = idx(e.seat);
          if (k >= 0) {
            seats[k]!.bankrupt = true;
            seats[k]!.bankruptQ = r.state.clock.quarter;
            seats[k]!.bankruptTurn = turns;
            bankruptcies += 1;
            const lp = lastPay[e.seat];
            if (lp && lp.cents >= 100000 && r.state.turn.turnNumber - lp.turn <= 1) knockouts += 1;
          }
        } else if (e.type === "bourse/tenderOffer") {
          const ev = e as unknown as { offer: string; bidder: string; ticker: string; priceCents: number };
          const k = idx(ev.bidder);
          offerInfo[ev.offer] = { k, ratio: ev.priceCents / Math.max(1, refPriceCents(before, ev.ticker)) };
          if (k >= 0) seats[k]!.tenders += 1;
        } else if (e.type === "bourse/offerClosed") {
          const ev = e as unknown as { offer: string; success: boolean };
          const o = offerInfo[ev.offer];
          if (o) {
            tenders.push([o.ratio, ev.success ? 1 : 0]);
            if (ev.success && o.k >= 0) seats[o.k]!.tendersWon += 1;
          }
        } else if (e.type === "bourse/dividend") {
          const ev = e as unknown as { ticker: string; dps: number };
          dpsQ[ev.ticker] = (dpsQ[ev.ticker] ?? 0) + ev.dps;
        } else if (e.type === "core/quarterEnded") {
          const s = r.state;
          const q = (e as unknown as { quarter: number }).quarter;
          for (const t of Object.keys(list)) {
            if (!s.modules.bourse?.companies?.[t] || (s.modules.bourse.companies[t] as { municipalised?: boolean }).municipalised) continue;
            const p = refPriceCents(s, t);
            const d = dpsQ[t] ?? 0;
            const ret = (p + d) / Math.max(1e-6, lastRef[t]!);
            trIdx[t] = trIdx[t]! * ret;
            qrets[t]!.push(Math.log(Math.max(1e-9, ret)));
            divSum[t] = divSum[t]! + d / Math.max(1e-6, lastRef[t]!);
            lastRef[t] = p;
            dpsQ[t] = 0;
          }
          bondIndex *= 1 + (s.modules.macro?.baseBp ?? 400) / 40000;
          const nwRow = ids.map((id, k) => (s.seats[k]!.status === "active" ? Math.round(worthOf(bellMix(s, id)) / 100) : null));
          qnw.push([q, turns, nwRow]);
          if (q === 8) richestAtQ8 = richest(s);
          for (const k of activeIdx(s)) {
            const id = ids[k]!;
            const st = seats[k]!;
            st.peakWorth = Math.max(st.peakWorth, nwRow[k] ?? 0);
            try {
              st.maxControl = Math.max(st.maxControl, councilControl(s, id));
            } catch {
              /* */
            }
            const kv = keysOf(s, id);
            st.maxKeys = Math.max(st.maxKeys, kv.keys);
            st.chairsMax = Math.max(st.chairsMax, kv.chairs.length + kv.blocked.length);
            keyStreak[k] = v.m1 && kv.keys >= 6 ? keyStreak[k]! + 1 : 0;
          }
          if (s.status !== "playing") break;
          // Instant win: Keys of the City (M1) at two quarter-ends running.
          if (v.m1) {
            const ks = activeIdx(s).filter((k) => keyStreak[k]! >= 2);
            if (ks.length) {
              ks.sort((x, y) => keysOf(s, ids[y]!).keys - keysOf(s, ids[x]!).keys || worthOf(bellMix(s, ids[y]!)) - worthOf(bellMix(s, ids[x]!)));
              winner = ks[0]!;
              winnerWasRichest = richest(s) === winner;
              ending = "keys";
              break;
            }
          }
          if (v.bell) {
            const n = ids.length;
            const bk = n - activeIdx(s).length;
            const half = bk >= Math.ceil(n / 2);
            if (half || q >= BELL_QUARTER) {
              winner = richest(s);
              ending = half && q < BELL_QUARTER ? "halfTable" : "bell";
              winnerWasRichest = true;
              break;
            }
          }
        }
      }
      state = r.state;
      if (ending) break;
    }
    if (!ending && state.status === "playing" && !error && state.clock.quarter <= spec.maxQuarters) error = `action cap reached at Q${state.clock.quarter}`;
  } catch (e) {
    error = e instanceof Error ? e.message.slice(0, 300) : String(e);
  }
  const res = state.result;
  if (!ending) {
    if (error) ending = "error";
    else if (state.status === "playing") ending = "unfinished";
    else {
      const why = String(res?.reason ?? "");
      ending = /Mayor/i.test(why) ? "mayor" : /Monopolist/i.test(why) ? "monopolist" : "lastSolvent";
      winner = res?.winner ? idx(res.winner) : null;
      if (ending === "mayor" || ending === "monopolist") {
        // Was the instant winner the richest seat at that moment?
        winnerWasRichest = richest(state) === winner;
      }
    }
  }
  if (ending === "unfinished") winner = richest(state);
  // Seat totals.
  for (let k = 0; k < ids.length; k++) {
    const id = ids[k]!;
    const st = seats[k]!;
    if (!st.bankrupt && state.seats[k]!.status === "active") {
      const m = bellMix(state, id);
      st.mix = m.map((x) => Math.round(x / 100)) as Mix;
      st.worth = Math.round(worthOf(m) / 100);
    }
    st.dividends = flow(state, id, "bourse:dividend", "in") / 100;
    st.received = (flow(state, id, "contracts:loanPayment", "in") + flow(state, id, "contracts:loanPayoff", "in")) / 100;
    st.hookActions = driver.mems[id]?.hookActions ?? 0;
    st.blockBuys = driver.mems[id]?.blockBuys ?? 0;
  }
  let forfeited = 0;
  for (const l of auctionLoans) if (l.square !== null && state.lots[l.square]?.owner === l.lender) forfeited += assessedValue(state, l.square) / 100;
  let notesOutstanding = 0;
  for (const p of Object.values(state.positions)) if (p.kind === "contract_loan" && p.status === "open" && ids.includes(p.creditor as SeatId)) notesOutstanding += p.principal / 100;
  const years = Math.max(0.25, state.clock.quarter / 4);
  const cos: SimCo[] = Object.keys(list).map((t) => {
    const xs = qrets[t]!;
    const mu = xs.reduce((a, x) => a + x, 0) / Math.max(1, xs.length);
    const sd = Math.sqrt(xs.reduce((a, x) => a + (x - mu) ** 2, 0) / Math.max(1, xs.length - 1));
    return { t, years: xs.length / 4, trLog: Math.log(Math.max(1e-9, trIdx[t]!)), priceLog: Math.log(Math.max(1e-6, lastRef[t]!) / list[t]!), sdQ: sd, divYield: divSum[t]! / Math.max(0.25, xs.length / 4) };
  });
  const basketTR = Object.keys(list).reduce((a, t) => a + trIdx[t]!, 0) / Object.keys(list).length;
  return {
    seed: spec.seed,
    startPhase: spec.startPhase,
    quarters: state.clock.quarter,
    turns,
    reason: String(res?.reason ?? ending),
    ending,
    winner,
    winnerWasRichest,
    richestAtQ8,
    error,
    seats,
    cos,
    basketTR,
    bondIndex,
    maxPayment: maxPayment / 100,
    knockouts,
    bankruptcies,
    writeOffResidual,
    clawed,
    money0,
    moneyEnd: moneyOf(state),
    loans,
    tenders,
    levyTotal,
    chairCreditPeak,
    forfeited,
    notesOutstanding,
    qnw,
    ms: Date.now() - t0 + 0 * years,
  };
}
