/**
 * One headless game of the strategy tournament (audit 5): archetype brains at `master`
 * in every seat (all "ai" seats, so the engine's §3.4 auction bidder and tender rules treat
 * them alike), instant victories on, with the per-seat measurements the report needs:
 * the make-up of net worth at every year end, income and cost flows from the ledger,
 * council control, controlling stakes, tender offers, trading costs, and each company's
 * price and total-return path. The sim reads hidden state only for analysis.
 */
import { createEngine, makeConfig, type Engine, type EngineModule, type GameState, type ModuleName, type QuarterStep, type SeatId } from "@lien/engine";
import { pressureModules } from "./pressure";
import { seatDebts, type Brain } from "../../ai/src/index";
import { assessedValue, charterHolder } from "../../ai/src/engine";
import { councilControl } from "../../engine/src/modules/politics/index";
import { controllerOf } from "../../engine/src/modules/bourse/index";
import { bondAssets } from "../../engine/src/modules/bourse/bonds";
import { UTILITY_IDS, franchiseHolder } from "../../engine/src/modules/politics/util";
import { createHookDriver } from "./mp-strat-driver";
import type { Hooks } from "./mp-strat-archetypes";

/** [quarter, netWorth, cash, deeds, equity, bonds, receivables, debt] in florins (rounded). */
export type Comp = [number, number, number, number, number, number, number, number];

export interface StratSeat {
  label: string;
  bankrupt: boolean;
  bankruptQ: number | null;
  finalNw: number;
  /** Year-end make-up while solvent (and one at the end of the game). */
  comp: Comp[];
  /** Ledger flows in florins (in − out where both apply) by category, at the end. */
  flows: Record<string, number>;
  /** Peak councillors at ≥ +30 toward the seat at any quarter end. */
  maxControl: number;
  /** Quarters ending with ≥ 7 councillors at +30. */
  controlQ: number;
  /** Controlling stakes (>50%) at the end and the most at any quarter end. */
  stakesEnd: number;
  stakesMax: number;
  chartersMax: number;
  utilitiesMax: number;
  tenders: number;
  tendersWon: number;
  trades: number;
  /** Spread + commission + impact paid on Bourse trades (vs P_ref), florins. */
  tradeCost: number;
  turns: number;
  hookActions: number;
  /** Contracts this seat proposed, and contracts it signed (as counterparty), by kind: deed sale/swap, loan, other. */
  proposed?: number;
  signedDeed?: number;
  signedLoan?: number;
  signedOther?: number;
}

export interface StratOutcome {
  seed: number;
  quarters: number;
  turns: number;
  reason: string;
  winner: number | null;
  /** Seat with the highest net worth when the cap stopped the game. */
  leaderAtCap: number | null;
  unfinished: boolean;
  error: string | null;
  seats: StratSeat[];
  /** Per company: ln(P_ref end / list) and ln(total-return index end) and years. */
  coRet: Array<{ t: string; years: number; priceLog: number; trLog: number; divYield: number }>;
  /** Mean (over companies) price ÷ list and total-return index at each year end. */
  coPath: Array<[number, number]>;
  /** Every quarter end: [quarter, turns so far, net worth of each seat in florins (null once bankrupt)]. */
  qnw?: Array<[number, number, Array<number | null>]>;
  ms: number;
}

const FLOW_GROUPS: Record<string, string[]> = {
  rentIn: ["property:rent", "property:tramFee", "property:utilityFee"],
  royalty: ["property:utilityRoyalty"],
  stipend: ["core:stipend"],
  dividends: ["bourse:dividend"],
  coupons: ["bourse:coupon", "bourse:bondRedemption"],
  noteLoans: ["contracts:loanPayment", "contracts:loanPayoff"],
  landTax: ["property:landTax"],
  interest: ["banking:debtService", "property:mortgageInterest", "bourse:marginInterest"],
  politics: ["politics:lobbying", "politics:donation", "politics:tableMotion", "politics:filingFee", "politics:campaign", "politics:mayoralBacking"],
  commission: ["bourse:commissionPenalty", "bourse:capitalGainsTax"],
  build: ["property:build"],
  purchase: ["property:purchase", "property:auction"],
  harbourmaster: ["banking:harbourmasterLoan", "banking:harbourmasterRepayment", "banking:smuggling"],
};

type FlowBook = Record<string, Record<string, { in: number; out: number }>>;
/** Flows of finished quarters (the ledger's entityFlows reset at every quarter end). */
const acc = (): FlowBook => ((globalThis as { __MPF?: FlowBook }).__MPF ??= {});
function addFlows(into: FlowBook, from: FlowBook): void {
  for (const [ent, rs] of Object.entries(from)) {
    const b = (into[ent] ??= {});
    for (const [r, x] of Object.entries(rs)) {
      const y = (b[r] ??= { in: 0, out: 0 });
      y.in += x.in;
      y.out += x.out;
    }
  }
}

const engines = new Map<string, Engine>();
/** The stock (or rescale) engine with a gazette-step tap that banks the quarter's flows before the reset. */
export function stratEngine(rescale: boolean): Engine {
  const k = rescale ? "rescale" : "none";
  let e = engines.get(k);
  if (!e) {
    const mods = [...pressureModules(k)];
    const last = mods[mods.length - 1]! as EngineModule<ModuleName>;
    const orig = last.onQuarterEnd;
    mods[mods.length - 1] = {
      ...last,
      onQuarterEnd(state: GameState, step: QuarterStep, ctx: never) {
        orig?.call(last, state, step, ctx);
        if (step === "gazette") addFlows(acc(), state.ledger.entityFlows as FlowBook);
      },
    } as never;
    e = createEngine(mods as never);
    engines.set(k, e);
  }
  return e;
}

function flowsOf(state: GameState, seat: SeatId): Record<string, number> {
  const f: Record<string, { in: number; out: number }> = {};
  addFlows({ x: f } as FlowBook, { x: acc()[seat] ?? {} });
  addFlows({ x: f } as FlowBook, { x: (state.ledger.entityFlows?.[seat] ?? {}) as Record<string, { in: number; out: number }> });
  const out: Record<string, number> = {};
  for (const [g, reasons] of Object.entries(FLOW_GROUPS)) {
    let v = 0;
    for (const r of reasons) {
      const x = f[r];
      if (!x) continue;
      v += x.in - x.out;
    }
    out[g] = Math.round(v / 100);
  }
  // Rent paid to others (out only).
  let paid = 0;
  for (const r of FLOW_GROUPS.rentIn!) paid += f[r]?.out ?? 0;
  out["rentOut"] = Math.round(-paid / 100);
  let rin = 0;
  for (const r of FLOW_GROUPS.rentIn!) rin += f[r]?.in ?? 0;
  out["rentIn"] = Math.round(rin / 100);
  return out;
}

function equityOf(state: GameState, seat: SeatId): number {
  let e = 0;
  const book = state.shares.holdings[seat] ?? {};
  for (const t of Object.keys(book)) {
    const c = state.modules.bourse?.companies?.[t];
    if (c && (book[t] ?? 0) > 0) e += (book[t] ?? 0) * (c.refE4 / 1e4);
  }
  return e;
}

function compOf(eng: Engine, state: GameState, seat: SeatId, quarter: number = state.clock.quarter): Comp {
  const nw = eng.netWorth(state, seat);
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
  let recv = 0;
  for (const p of Object.values(state.positions)) if (p.creditor === seat && p.status === "open" && p.module === "contracts") recv += p.principal;
  const debt = seatDebts(state, seat, state.modules.macro?.baseBp ?? 400).reduce((a, d) => a + d.owed, 0);
  const f = (x: number) => Math.round(x / 100);
  return [quarter, f(nw), f(cash), f(deeds), f(eq), f(bonds), f(recv), f(debt)];
}

export interface StratSpec {
  seed: number;
  seats: Array<{ label: string; brain: Brain; hooks: Hooks }>;
  maxQuarters: number;
  engine: Engine;
  instant: boolean;
}

export function playStratGame(spec: StratSpec): StratOutcome {
  const t0 = Date.now();
  const eng = spec.engine;
  (globalThis as { __MPF?: FlowBook }).__MPF = {};
  const cfg = makeConfig({
    seed: spec.seed,
    seatCount: spec.seats.length,
    ...(spec.instant ? { instantVictories: ["mayor", "monopolist"] as Array<"mayor" | "monopolist"> } : {}),
    seats: spec.seats.map((s) => ({ kind: "ai" as const, name: s.brain.personality.name, personality: s.brain.personality.configPersonality })),
  });
  let state = eng.newGame(cfg);
  const brains: Partial<Record<SeatId, Brain>> = {};
  const hooks: Partial<Record<SeatId, Hooks>> = {};
  spec.seats.forEach((s, i) => {
    brains[`s${i}` as SeatId] = s.brain;
    hooks[`s${i}` as SeatId] = s.hooks;
  });
  const driver = createHookDriver(eng, brains, hooks);
  const ids = state.seats.map((s) => s.id);
  const seats: StratSeat[] = spec.seats.map((s) => ({ label: s.label, bankrupt: false, bankruptQ: null, finalNw: 0, comp: [], flows: {}, maxControl: 0, controlQ: 0, stakesEnd: 0, stakesMax: 0, chartersMax: 0, utilitiesMax: 0, tenders: 0, tendersWon: 0, trades: 0, tradeCost: 0, turns: 0, hookActions: 0 }));
  const idx = (s: string) => ids.indexOf(s as SeatId);
  const offerBidder: Record<string, number> = {};
  const cos = () => (state.modules.bourse?.companies ?? {}) as Record<string, { refE4: number; listingPriceCents: number; municipalised?: boolean }>;
  const list: Record<string, number> = {};
  const lastRef: Record<string, number> = {};
  const trIdx: Record<string, number> = {};
  const divSum: Record<string, number> = {};
  const dpsQ: Record<string, number> = {};
  for (const [t, c] of Object.entries(cos())) {
    list[t] = c.refE4 / 1e4;
    lastRef[t] = c.refE4 / 1e4;
    trIdx[t] = 1;
    divSum[t] = 0;
  }
  const coPath: Array<[number, number]> = [];
  const qnw: Array<[number, number, Array<number | null>]> = [];
  let turns = 0;
  let actions = 0;
  let error: string | null = null;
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
      if (si >= 0 && r.action.type === "contracts/propose") seats[si]!.proposed = (seats[si]!.proposed ?? 0) + 1;
      if (si >= 0 && r.action.type === "contracts/sign") {
        const id = (r.action as { contract: string }).contract;
        const c = (before.modules.contracts as { contracts?: Record<string, { draft: { clauses: Array<{ action: { kind: string } }> } }> } | undefined)?.contracts?.[id];
        const kinds = c ? c.draft.clauses.map((x) => x.action.kind) : [];
        const st = seats[si]!;
        if (kinds.includes("transfer_deed")) st.signedDeed = (st.signedDeed ?? 0) + 1;
        else if (kinds.includes("loan")) st.signedLoan = (st.signedLoan ?? 0) + 1;
        else st.signedOther = (st.signedOther ?? 0) + 1;
      }
      if (r.action.type === "bourse/buy" || r.action.type === "bourse/sell") {
        const a = r.action as { ticker: string; qty: number };
        const c = before.modules.bourse?.companies?.[a.ticker];
        if (c && si >= 0) {
          const ref = c.refE4 / 1e4;
          const d = (r.state.ledger.cash[r.seat] ?? 0) - (before.ledger.cash[r.seat] ?? 0);
          const fair = a.qty * ref * (r.action.type === "bourse/buy" ? -1 : 1);
          seats[si]!.trades += 1;
          seats[si]!.tradeCost += Math.max(0, fair - d) / 100;
        }
      }
      const dbg = (globalThis as { __MPDBG?: Record<string, number> }).__MPDBG;
      if (dbg) for (const e of r.events) if (/bourse|quarter/.test(e.type)) dbg[e.type] = (dbg[e.type] ?? 0) + 1;
      for (const e of r.events) {
        if (e.type === "core/turnStarted") {
          turns += 1;
          const k = idx(e.seat);
          if (k >= 0) seats[k]!.turns += 1;
        } else if (e.type === "core/seatBankrupt") {
          const k = idx(e.seat);
          if (k >= 0) {
            seats[k]!.bankrupt = true;
            seats[k]!.bankruptQ = r.state.clock.quarter;
            seats[k]!.flows = flowsOf(r.state, e.seat);
          }
        } else if (e.type === "bourse/tenderOffer") {
          const ev = e as unknown as { offer: string; bidder: string };
          const k = idx(ev.bidder);
          offerBidder[ev.offer] = k;
          if (k >= 0) seats[k]!.tenders += 1;
        } else if (e.type === "bourse/offerClosed") {
          const ev = e as unknown as { offer: string; success: boolean };
          const k = offerBidder[ev.offer];
          if (k !== undefined && k >= 0 && ev.success) seats[k]!.tendersWon += 1;
        } else if (e.type === "bourse/dividend") {
          const ev = e as unknown as { ticker: string; dps: number };
          dpsQ[ev.ticker] = (dpsQ[ev.ticker] ?? 0) + ev.dps; // cents, as P_ref below
        } else if (e.type === "core/quarterEnded") {
          const s = r.state;
          const q = e.quarter;
          // Company total-return index: (P + dividend) / P_prev.
          for (const [t, c] of Object.entries(s.modules.bourse?.companies ?? {})) {
            if (list[t] === undefined) continue;
            const p = (c as { refE4: number }).refE4 / 1e4;
            const d = dpsQ[t] ?? 0;
            trIdx[t] = trIdx[t]! * ((p + d) / Math.max(1e-6, lastRef[t]!));
            divSum[t] = divSum[t]! + d / Math.max(1e-6, lastRef[t]!);
            lastRef[t] = p;
            dpsQ[t] = 0;
          }
          if (q % 4 === 0) {
            const ts = Object.keys(list);
            coPath.push([ts.reduce((a, t) => a + lastRef[t]! / list[t]!, 0) / ts.length, ts.reduce((a, t) => a + trIdx[t]!, 0) / ts.length]);
          }
          qnw.push([q, turns, ids.map((id, k) => (s.seats[k]!.status === "active" ? Math.round(eng.netWorth(s, id) / 100) : null))]);
          for (let k = 0; k < ids.length; k++) {
            const id = ids[k]!;
            if (s.seats[k]!.status !== "active") continue;
            const st = seats[k]!;
            let ctl = 0;
            try {
              ctl = councilControl(s, id);
            } catch {
              ctl = 0;
            }
            st.maxControl = Math.max(st.maxControl, ctl);
            if (ctl >= 7) st.controlQ += 1;
            let stakes = 0;
            for (const t of Object.keys(s.modules.bourse?.companies ?? {})) if (controllerOf(s, t) === id) stakes += 1;
            st.stakesMax = Math.max(st.stakesMax, stakes);
            let ch = 0;
            for (let w = 1; w <= 8; w++) if (charterHolder(s, w) === id) ch += 1;
            st.chartersMax = Math.max(st.chartersMax, ch);
            let ut = 0;
            for (const u of UTILITY_IDS) {
              try {
                if (franchiseHolder(s, u) === id) ut += 1;
              } catch {
                /* */
              }
            }
            st.utilitiesMax = Math.max(st.utilitiesMax, ut);
            if (q % 4 === 0) st.comp.push(compOf(eng, s, id, q));
          }
        }
      }
      state = r.state;
    }
    if (state.status === "playing" && !error && state.clock.quarter <= spec.maxQuarters) error = `action cap reached at Q${state.clock.quarter}`;
  } catch (e) {
    error = e instanceof Error ? e.message.slice(0, 300) : String(e);
  }
  const res = state.result;
  const unfinished = !error && state.status === "playing";
  for (let k = 0; k < ids.length; k++) {
    const id = ids[k]!;
    const st = seats[k]!;
    st.finalNw = Math.round((res?.netWorth?.[id] ?? eng.netWorth(state, id)) / 100);
    if (!st.bankrupt) {
      st.flows = flowsOf(state, id);
      st.comp.push(compOf(eng, state, id));
      let stakes = 0;
      for (const t of Object.keys(state.modules.bourse?.companies ?? {})) if (controllerOf(state, t) === id) stakes += 1;
      st.stakesEnd = stakes;
    }
    st.hookActions = driver.mems[id]?.hookActions ?? 0;
  }
  let leaderAtCap: number | null = null;
  if (unfinished) {
    let best = -Infinity;
    for (let k = 0; k < ids.length; k++) if (!seats[k]!.bankrupt && seats[k]!.finalNw > best) (best = seats[k]!.finalNw), (leaderAtCap = k);
  }
  const years = state.clock.quarter / 4;
  const coRet = Object.keys(list).map((t) => ({ t, years, priceLog: Math.log(Math.max(1e-6, lastRef[t]!) / list[t]!), trLog: Math.log(Math.max(1e-9, trIdx[t]!)), divYield: divSum[t]! / Math.max(0.25, years) }));
  return {
    seed: spec.seed,
    quarters: state.clock.quarter,
    turns,
    reason: res?.reason ?? (error ? "error" : "unfinished"),
    winner: res?.winner ? idx(res.winner) : null,
    leaderAtCap,
    unfinished,
    error,
    seats,
    coRet,
    coPath,
    qnw,
    ms: Date.now() - t0,
  };
}
