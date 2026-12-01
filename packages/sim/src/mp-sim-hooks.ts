/**
 * AI stand-in players for the M1 study (mp-sim-*): nine archetypes plus the seven standard
 * rivals, all at `master` (no buffs: difficulty only sets belief noise, temperature, lapses and
 * horizon), with sim-only hooks that add the moves M1 asks a skilled human to make and the stock
 * planner never makes. Hooks read only what a player at the table could see: holdings (the share
 * register is public), prices, published earnings, dispositions, charters, Keys counts and their
 * own books.
 *
 * Under rule sets without M1 the old m5 hooks are used (the `keys` archetype plays m5's tycoon
 * programme towards the Monopolist; the `financier` lends through the planner's Notary offers).
 */
import { RIVALS, buildView, type Brain, type Personality, type RivalId } from "../../ai/src/index";
import { charterHolder, disposition, polR, refPriceCents, type Action, type Engine, type GameState, type SeatId } from "../../ai/src/engine";
import { stockView } from "../../ai/src/valuation";
import { controlledCount, moneyInfluence } from "../../engine/src/modules/politics/council";
import { activeOffer, minOfferPrice } from "../../engine/src/modules/bourse/corporate";
import { archetypePersonality, hooksFor as m5Hooks, type HookCtx as M5Ctx } from "./mp-strat-archetypes";
import type { Decision, SeatMemo } from "../../ai/src/index";
import type { SimVariant } from "./mp-sim-variants";

export const SIM_ARCHETYPES = ["land", "landLev", "holder", "trader", "lender", "politician", "balanced", "keys", "financier"] as const;
export type SimArchetype = (typeof SIM_ARCHETYPES)[number] | "dev40" | "c0" | "c20" | "c40" | "c60" | RivalId;
/** Equity-appetite magnates: the standard magnate (L* 40, diversified) with an equity cap of 0 / 20 / 40 / 60% of net worth. */
export const APPETITE = ["c0", "c20", "c40", "c60"] as const;
export const RIVAL_LABELS: readonly RivalId[] = ["ashgrove", "vell", "corran", "brask", "hollis", "sol", "marchetti"];

export const SIM_TEXT: Record<string, string> = {
  land: "Land developer (L* 20, no shares or bonds).",
  landLev: "Leveraged land developer (L* 70, no shares or bonds).",
  holder: "Buy-and-hold investor (L* 40, up to 70% in shares below fair value, never sells voluntarily).",
  trader: "Momentum trader (L* 40, up to 70% in rising shares).",
  lender: "Lender (L* 20, city bonds; under M1 it bids in the loan auction at the normal hurdle, otherwise it offers Notary loans at MBP + 1.5%).",
  politician: "Politician (L* 40; a Mayor campaign once free cash covers it; under M1 it targets 6 councillors with a 10-point lead and blocks rivals' councils).",
  balanced: "Balanced magnate (the stock standard magnate, L* 40, shares up to 30%).",
  keys: "Company-control player (L* 40). Under M1: accumulates the three cheapest companies to 30 shares and tenders for 76 at 1.2× market (Keys of the City). Otherwise m5's tycoon (Monopolist route).",
  financier: "Financier (L* 20 builder, city bonds; under M1 it bids in every loan auction at a hurdle 0.5 point a quarter lower; otherwise Notary loans at MBP + 1%).",
  dev40: "Control: the balanced magnate with no shares (L* 40).",
};

const LLx = (): Record<string, any> => ((globalThis as { __LL?: Record<string, any> }).__LL ?? {});

export function simPersonality(id: SimArchetype, v: SimVariant): Personality {
  const m1 = !!v.m1;
  if ((RIVAL_LABELS as readonly string[]).includes(id)) {
    const p = RIVALS[id as RivalId];
    const q: Personality = v.equityCapBp !== undefined ? { ...p, equityCapBp: Math.min(p.equityCapBp, v.equityCapBp) } : p;
    return m1 ? { ...q, lender: "none" } : q;
  }
  if ((APPETITE as readonly string[]).includes(id)) {
    const cap = Number(id.slice(1)) * 100;
    const p = archetypePersonality("balanced");
    return { ...p, name: `Magnate c${cap / 100}`, stocks: cap === 0 ? "none" : "diversified", equityCapBp: cap };
  }
  switch (id) {
    case "keys":
      return { ...archetypePersonality("tycoon"), name: "Company-control player" };
    case "financier": {
      const p = archetypePersonality("lender");
      return { ...p, name: "Financier", lender: m1 ? "none" : "fair", lenderPremiumBp: 100 };
    }
    case "lender": {
      const p = archetypePersonality("lender");
      return m1 ? { ...p, lender: "none" } : p;
    }
    default:
      return archetypePersonality(id as never);
  }
}

// ------------------------------------------------------------------ Keys of the City (R16)

export interface KeysView {
  keys: number;
  charters: number;
  chairs: string[];
  blocked: string[];
}

const KEY_BLOCK_FRAC = 0.25;

export function tickersOf(state: Readonly<GameState>): string[] {
  const cos = (state.modules.bourse?.companies ?? {}) as Record<string, { municipalised?: boolean }>;
  return Object.keys(cos).filter((t) => !cos[t]!.municipalised).sort();
}
export function held(state: Readonly<GameState>, seat: string, t: string): number {
  return (state.shares.holdings[seat as SeatId] ?? {})[t] ?? 0;
}
export function outOf(state: Readonly<GameState>, t: string): number {
  return state.shares.outstanding[t] ?? 0;
}

export function keysOf(state: Readonly<GameState>, seat: SeatId): KeysView {
  let charters = 0;
  for (let w = 1; w <= 8; w++) if (charterHolder(state, w as never) === seat) charters += 1;
  const chairs: string[] = [];
  const blocked: string[] = [];
  for (const t of tickersOf(state)) {
    const out = outOf(state, t);
    if (out <= 0 || held(state, seat, t) * 2 <= out) continue;
    const blk = state.seats.some((s) => s.id !== seat && s.status === "active" && held(state, s.id, t) >= Math.ceil(KEY_BLOCK_FRAC * out));
    (blk ? blocked : chairs).push(t);
  }
  return { keys: charters + 2 * chairs.length, charters, chairs, blocked };
}

/** R10 + §6.4 tenderDecision: an AI holder's answer to a tender offer (shares it tenders). */
export function m1Tender(state: Readonly<GameState>, seat: SeatId, o: { bidder: SeatId; ticker: string; priceCents: number }, free: number): number {
  const t = o.ticker;
  const out = outOf(state, t);
  const ref = refPriceCents(state, t);
  const k = keysOf(state, o.bidder);
  const already = k.chairs.includes(t) || k.blocked.includes(t);
  const after = k.keys + (already ? 0 : 2);
  if (held(state, seat, t) >= 0.2 * out && after >= 4) return 0;
  if (o.priceCents >= 1.15 * ref && after < 5) return free;
  return 0;
}

// ------------------------------------------------------------------ Hooks

export interface SimMem {
  campaign?: boolean;
  targets?: string[];
  targetsQ?: number;
  blocks?: string[];
  cbTurn?: number;
  hookActions?: number;
  tenders?: number;
  blockBuys?: number;
  payoutSet?: string[];
}
export interface SimCtx {
  phase: "pre" | "post";
  engine: Engine;
  state: Readonly<GameState>;
  seat: SeatId;
  brain: Brain;
  memo: SeatMemo;
  mem: SimMem;
}
export interface SimHooks {
  move?: (c: SimCtx) => Action | null;
  veto?: (d: Decision, c: { state: Readonly<GameState>; seat: SeatId; mem: SimMem }) => boolean;
}

const TARGET_D = 34;
const CHUNK = 2500;

function topUp(Lc: number, Dc: number, need: number, factor: number): { dL: number; dD: number } {
  let L = Lc / 100;
  let D = Dc / 100;
  const m = () => factor * (3 * Math.sqrt(L / 10) + 2 * Math.sqrt(D / 10));
  let dL = 0;
  let dD = 0;
  for (let i = 0; i < 800 && m() < need; i++) {
    const gL = 3 * (Math.sqrt((L + 25) / 10) - Math.sqrt(L / 10));
    const gD = 2 * (Math.sqrt((D + 25) / 10) - Math.sqrt(D / 10));
    if (gL >= gD) (L += 25), (dL += CHUNK);
    else (D += 25), (dD += CHUNK);
  }
  return m() >= need ? { dL, dD } : { dL: Infinity, dD: Infinity };
}

/** m5's Mayor campaign, parametrised: `seatsNeeded` councillors, each at max(+34, best rival + margin + 2). */
function politicianMove(c: SimCtx): Action | null {
  const { engine, state, seat, brain, mem } = c;
  const ll = LLx();
  const need = ll.councilSeats ?? 7;
  const margin = ll.councilMargin ?? 0;
  const pol = polR(state);
  const v = buildView(engine, state, seat, brain);
  const rivals = state.seats.filter((s) => s.id !== seat && s.status === "active").map((s) => s.id);
  const rows = pol.councillors
    .filter((x) => !x.vacant)
    .map((x) => {
      const d = disposition(state, x as never, seat);
      const target = margin > 0 ? Math.max(TARGET_D, Math.max(-100, ...rivals.map((r) => disposition(state, x as never, r))) + margin + 2) : TARGET_D;
      const L = x.lobby[seat] ?? 0;
      const D = x.donations[seat] ?? 0;
      const m = moneyInfluence(state, x as never, seat);
      const raw = 3 * Math.sqrt(L / 1000) + 2 * Math.sqrt(D / 1000);
      const factor = raw > 0.5 ? m / raw : 1;
      const others = d - m;
      if (d >= target) return { id: x.id, dL: 0, dD: 0, cost: 0 };
      if (others + 50 < target) return { id: x.id, dL: Infinity, dD: Infinity, cost: Infinity };
      const t = topUp(L, D, target - others, factor);
      return { id: x.id, dL: t.dL, dD: t.dD, cost: t.dL + t.dD };
    })
    .sort((a, b) => a.cost - b.cost || (a.id < b.id ? -1 : 1));
  const top = rows.slice(0, need);
  const total = top.reduce((a, r) => a + r.cost, 0);
  const spendable = v.cash - Math.max(5000, v.buffer * 0.5);
  if (!mem.campaign && c.phase === "pre") return null;
  if (!mem.campaign) {
    if (!Number.isFinite(total) || total > spendable) return null;
    mem.campaign = true;
  } else if (!Number.isFinite(total) || total > 3 * Math.max(0, v.cash) + 20000) {
    mem.campaign = false;
    return null;
  }
  const r = top.find((x) => x.cost > 0);
  if (!r) return null;
  const amt = r.dL > 0 ? r.dL : r.dD;
  if (amt > spendable || amt <= 0) return null;
  return r.dL > 0 ? ({ type: "politics/lobby", seat, councillor: r.id, cents: amt } as Action) : ({ type: "politics/donate", seat, councillor: r.id, cents: amt } as Action);
}

/** §6.4 councilBlocker: when a rival is one councillor short of Mayor, lobby the cheapest swing councillor. */
function councilBlocker(c: SimCtx): Action | null {
  const { engine, state, seat, brain, mem } = c;
  const ll = LLx();
  if (!ll.councilMargin) return null;
  if (mem.cbTurn === state.turn.turnNumber) return null;
  const need = ll.councilSeats ?? 7;
  const rivals = state.seats.filter((s) => s.id !== seat && s.status === "active").map((s) => s.id);
  const threat = rivals.find((r) => controlledCount(state as never, r, 30) >= need - 1);
  if (!threat) return null;
  const v = buildView(engine, state, seat, brain);
  if (v.cash - 5000 < Math.max(20000, v.buffer)) return null;
  let best: { id: string; gap: number } | null = null;
  for (const x of polR(state).councillors) {
    if (x.vacant) continue;
    const dr = disposition(state, x as never, threat);
    const dm = disposition(state, x as never, seat);
    if (dr < 30 || rivals.some((o) => o !== threat && disposition(state, x as never, o) > dr - (ll.councilMargin as number)) || dm > dr - (ll.councilMargin as number)) continue;
    const gap = dr - (ll.councilMargin as number) - dm;
    if (!best || gap < best.gap) best = { id: x.id, gap };
  }
  if (!best || best.gap > 25) return null;
  mem.cbTurn = state.turn.turnNumber;
  return { type: "politics/lobby", seat, councillor: best.id, cents: 5000 } as Action;
}

/** §6.4 blocker: buy up to 25 shares of a rival's counting chair when it shows ≥ 4 Keys (≤ ƒ500 a turn). */
function blocker(c: SimCtx): Action | null {
  const { engine, state, seat, brain, mem } = c;
  const cash = state.ledger.cash[seat] ?? 0;
  if (cash < 30000) return null;
  for (const s of state.seats) {
    if (s.id === seat || s.status !== "active") continue;
    const k = keysOf(state, s.id);
    if (k.keys < 4 || !k.chairs.length) continue;
    const cands = k.chairs.map((t) => ({ t, ref: refPriceCents(state, t), need: Math.ceil(KEY_BLOCK_FRAC * outOf(state, t)) - held(state, seat, t) })).filter((x) => x.need > 0).sort((a, b) => a.ref * a.need - b.ref * b.need);
    const x = cands[0];
    if (!x) continue;
    const v = buildView(engine, state, seat, brain);
    const reserve = Math.max(20000, v.buffer);
    const qty = Math.min(x.need, Math.floor(Math.min(50000, cash - reserve) / (x.ref * 1.03)));
    if (qty < 1) return null;
    (mem.blocks ??= []).includes(x.t) || mem.blocks.push(x.t);
    mem.blockBuys = (mem.blockBuys ?? 0) + 1;
    return { type: "bourse/buy", seat, ticker: x.t, qty } as Action;
  }
  return null;
}

/** The `keys` archetype under M1: the Trust route (three chairs), tenders for 76 shares at 1.2× market. */
function keysMove(c: SimCtx): Action | null {
  const { engine, state, seat, brain, mem } = c;
  if (c.phase === "pre") return null;
  const q = state.clock.quarter;
  const ll = LLx();
  if (q < 2) return null;
  const ts = tickersOf(state);
  if (!mem.targets || mem.targetsQ !== q) {
    const k = keysOf(state, seat);
    const mine = new Set([...k.chairs, ...k.blocked]);
    // Wards it pays rent into or owns in: prefer the company that serves them (the levy).
    const wardTicker = ["HSL", "GLC", "PGZ", "FSI", "PWW", "PTC", "MBP", "CHR"];
    const myWards = new Set<number>();
    for (const l of state.lots) if (l.owner === seat) {
      const w = (BOARDW[l.square] ?? 0) as number;
      if (w) myWards.add(w);
    }
    const ranked = ts
      .map((t) => ({ t, cost: Math.ceil(0.51 * outOf(state, t)) * refPriceCents(state, t) * ([...myWards].some((w) => wardTicker[w - 1] === t) ? 0.85 : 1) * (mine.has(t) ? 0 : 1) }))
      .sort((a, b) => a.cost - b.cost || (a.t < b.t ? -1 : 1));
    mem.targets = ranked.slice(0, 3).map((x) => x.t);
    mem.targetsQ = q;
  }
  const v = buildView(engine, state, seat, brain);
  const reserve = Math.max(5000, v.buffer * 0.5);
  const canClose = !ll.bellQ || q < ll.bellQ;
  for (const t of mem.targets) {
    const out = outOf(state, t);
    const h = held(state, seat, t);
    if (h * 2 > out) {
      continue;
    }
    const offer = activeOffer(state as never, t);
    if (offer && offer.bidder === seat) continue;
    const ref = refPriceCents(state, t);
    let price = Math.ceil(Math.max(minOfferPrice(state as never, t), 1.2 * ref));
    if (offer) price = Math.max(price, Math.ceil(offer.priceCents * 1.05 + 1));
    const need76 = Math.ceil(0.76 * out) - h;
    const need51 = Math.floor(out / 2) + 1 - h;
    if (canClose && need76 > 0 && price * need76 <= v.cash - reserve) {
      mem.tenders = (mem.tenders ?? 0) + 1;
      return { type: "bourse/tenderOffer", seat, ticker: t, priceCents: price, qty: need76 } as Action;
    }
    if (canClose && q >= 4 && need51 > 0 && price * need51 <= v.cash - reserve) {
      mem.tenders = (mem.tenders ?? 0) + 1;
      return { type: "bourse/tenderOffer", seat, ticker: t, priceCents: price, qty: need51 } as Action;
    }
    const cap30 = Math.ceil(0.3 * out) - h;
    if (cap30 > 0 && v.freeCash > 20000) {
      const sv = stockView(state, v, t);
      if (sv && sv.ref <= sv.fair) {
        const qty = Math.min(cap30, Math.floor(Math.min(50000, 0.5 * v.freeCash) / (ref * 1.03)));
        if (qty >= 1) return { type: "bourse/buy", seat, ticker: t, qty } as Action;
      }
    }
  }
  return null;
}

// Square → ward id (filled lazily from the board).
import { BOARD } from "../../ai/src/engine";
const BOARDW: Array<number | undefined> = BOARD.map((s) => ((s as { kind: string; ward?: number }).kind === "street" ? (s as { ward: number }).ward : undefined));

const BANNED_M1 = new Set(["bourse/short", "bourse/cover", "banking/marginBorrow", "bourse/poisonPill", "bourse/injunction", "bourse/whiteKnight", "bourse/inviteWhiteKnight", "bourse/squeezeOut", "bourse/issueBond", "bourse/ipo", "bourse/openingBell"]);

/** The M1 deletions as a veto (margin, shorts, defences, seat and corporate bonds, IPO, opening bell, off-turn trading). */
export function m1Banned(a: Action, state: Readonly<GameState>, seat: SeatId): boolean {
  if (BANNED_M1.has(a.type)) return true;
  if (a.type === "bourse/buy" && ((a as { borrow?: number }).borrow ?? 0) > 0) return true;
  if ((a.type === "bourse/buy" || a.type === "bourse/sell") && state.turn.active !== seat) return true;
  return false;
}

function adapt(h: ReturnType<typeof m5Hooks>): SimHooks {
  return {
    ...(h.move ? { move: (c: SimCtx) => h.move!(c as unknown as M5Ctx) } : {}),
    ...(h.veto ? { veto: (d: Decision) => h.veto!(d) } : {}),
  };
}

export function simHooks(id: SimArchetype, v: SimVariant): SimHooks {
  const m1 = !!v.m1;
  if (!m1) {
    if (id === "keys") return adapt(m5Hooks("tycoon"));
    if ((RIVAL_LABELS as readonly string[]).includes(id) || id === "financier" || (APPETITE as readonly string[]).includes(id)) return {};
    return adapt(m5Hooks(id as never));
  }
  const holderVeto = id === "holder";
  const pol = id === "politician";
  const cb = id === "politician" || id === "land" || id === "landLev" || id === "balanced" || id === "dev40";
  const keys = id === "keys";
  return {
    move: (c) => {
      const b = blocker(c);
      if (b) return b;
      if (cb) {
        const x = councilBlocker(c);
        if (x) return x;
      }
      if (pol) return politicianMove(c);
      if (keys) return keysMove(c);
      return null;
    },
    veto: (d, c) => {
      if (m1Banned(d.action, c.state, c.seat)) return true;
      if (holderVeto && d.kind === "invest" && d.action.type === "bourse/sell") return true;
      if (d.action.type === "bourse/sell") {
        const t = (d.action as { ticker: string }).ticker;
        if ((c.mem.blocks ?? []).includes(t) && c.state.seats.some((s) => s.id !== c.seat && s.status === "active" && held(c.state, s.id, t) * 2 > outOf(c.state, t))) return true;
        // A chair (or a keys player's target) is not sold off by the planner's churn.
        if (id === "keys" && (c.mem.targets ?? []).includes(t) && d.kind === "invest") return true;
      }
      return false;
    },
  };
}
