/**
 * Strategy tournament (audit 5, sim-only): eight archetype players built from the stock
 * @lien/ai planner at `master` difficulty (no buffs: difficulty only sets belief noise,
 * softmax temperature, lapses and horizon). Each archetype is a Personality plus, for
 * three of them, a small sim-only behaviour hook that adds moves the stock planner never
 * makes (a Mayor campaign, a takeover programme) or forbids moves (a buy-and-hold seat
 * never sells voluntarily). Hooks read only what a player at the table could see:
 * dispositions, prices, fair values from published earnings, its own books.
 *
 * Engine and AI defaults are untouched.
 */
import { buildView, standardPersonality, type Brain, type Personality } from "../../ai/src/index";
import { disposition, polR, refPriceCents, type Action, type Engine, type GameState, type SeatId } from "../../ai/src/engine";
import { moneyInfluence } from "../../engine/src/modules/politics/council";
import { controllerOf, fairValueCents, minOfferPrice, sharesToControl } from "../../engine/src/modules/bourse/index";
import { activeOffer } from "../../engine/src/modules/bourse/corporate";
import type { Decision, SeatMemo } from "../../ai/src/index";

export const ARCHETYPES = ["land", "landLev", "holder", "trader", "lender", "politician", "tycoon", "balanced"] as const;
/** Controls for the paired sleeve tests (not in the round-robin): identical magnates that differ in one lever. */
export const CONTROLS = ["dev40", "bal60", "hold60"] as const;
export type ArchetypeId = (typeof ARCHETYPES)[number] | (typeof CONTROLS)[number];

export const ARCHETYPE_TEXT: Record<ArchetypeId, string> = {
  land: "Land developer: buys and builds, no stocks or bonds, cautious borrowing (L* 20).",
  landLev: "Leveraged land developer: buys and builds on borrowed money (L* 70), no stocks or bonds.",
  holder: "Bourse investor, buy-and-hold: normal property play at L* 40, spare cash into shares below fair value up to 70% of net worth; never sells except to cover a deficit.",
  trader: "Bourse trader, momentum: normal property play at L* 40, up to 70% of net worth in rising stocks, dumps falling ones, margin allowed.",
  lender: "Bond and credit lender: normal property play at L* 20, spare cash into bonds, offers Notary loans at the borrower's MBP quote + 1.5%; no stocks.",
  politician: "Politician (Mayor path): property play at L* 40, tables motions, and once its free cash covers it runs a lobbying + donation campaign to hold 7 councillors at +30 (then funds the campaign before building).",
  tycoon: "Company-control / takeover player: property play at L* 40; with surplus cash it accumulates the two cheapest companies and launches tender offers at 1.21× fair value to pass 50%, then sets payout to 100% (the Monopolist route).",
  balanced: "Balanced: the stock 'standard magnate' (L* 40, diversified shares up to 30% of net worth).",
  dev40: "Control: the balanced magnate with no shares (L* 40).",
  bal60: "Control: the balanced magnate at L* 60 (shares up to 30%).",
  hold60: "Control: the buy-and-hold investor at L* 60.",
};

export function archetypePersonality(id: ArchetypeId): Personality {
  const base = (lev: number) => standardPersonality({ kind: "fixed", targetBp: lev }, id);
  switch (id) {
    case "land":
      return { ...base(2000), name: "Land developer", stocks: "none", equityCapBp: 0, buildAppetite: 1.2 };
    case "landLev":
      return { ...base(7000), name: "Leveraged developer", stocks: "none", equityCapBp: 0, buildAppetite: 1.2 };
    case "holder":
      return { ...base(4000), name: "Buy-and-hold investor", stocks: "diversified", equityCapBp: 7000, buildAppetite: 1 };
    case "trader":
      return { ...base(4000), name: "Momentum trader", stocks: "momentum", equityCapBp: 7000, buildAppetite: 1, weights: { ...base(4000).weights, risk: 0.1 } };
    case "lender":
      return { ...base(2000), name: "Lender", stocks: "none", equityCapBp: 0, bonds: true, lender: "fair", lenderPremiumBp: 150, buildAppetite: 1 };
    case "politician":
      return { ...base(4000), name: "Politician", stocks: "none", equityCapBp: 0, politics: "kingmaker", lobbyCapCents: 30000, buildAppetite: 1, weights: { ...base(4000).weights, influence: 1.2 } };
    case "tycoon":
      return { ...base(4000), name: "Tycoon", stocks: "diversified", equityCapBp: 6000, buildAppetite: 1 };
    case "balanced":
      return { ...base(4000), name: "Balanced magnate" };
    case "dev40":
      return { ...base(4000), name: "Developer (no shares)", stocks: "none", equityCapBp: 0 };
    case "bal60":
      return { ...base(6000), name: "Balanced magnate L60" };
    case "hold60":
      return { ...base(6000), name: "Buy-and-hold L60", stocks: "diversified", equityCapBp: 7000, buildAppetite: 1 };
  }
}

// ------------------------------------------------------------------ Hooks

/** Per-seat state a hook keeps across turns (lives in the driver, never in GameState). */
export interface HookMem {
  campaign?: boolean;
  campaignStartQ?: number;
  targets?: string[];
  payoutSet?: string[];
  tenders?: number;
  hookActions?: number;
}

export interface HookCtx {
  /** "pre": before the planner decides; "post": the planner has nothing left but to roll or close the books. */
  phase: "pre" | "post";
  engine: Engine;
  state: Readonly<GameState>;
  seat: SeatId;
  brain: Brain;
  memo: SeatMemo;
  mem: HookMem;
}

export interface Hooks {
  /** A move to make (own desk only), asked before the planner decides and again when it would only roll or close the books. */
  move?: (c: HookCtx) => Action | null;
  /** True to forbid the planner's choice (it is marked failed for the turn and the planner re-decides). */
  veto?: (d: Decision) => boolean;
}

/** Disposition a Mayor campaign aims for (control needs ≥ +30 at two quarter ends; spend decays 19%). */
const TARGET_D = 34;
const CHUNK = 2500; // ƒ25

/** Cheapest lobbying (L) + donation (D) top-up, in cents, that lifts the money term to `need`. */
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

function politicianPre(c: HookCtx): Action | null {
  const { engine, state, seat, brain, mem } = c;
  const pol = polR(state);
  const v = buildView(engine, state, seat, brain);
  const rows = pol.councillors
    .filter((x) => !x.vacant)
    .map((x) => {
      const d = disposition(state, x as never, seat);
      const L = x.lobby[seat] ?? 0;
      const D = x.donations[seat] ?? 0;
      const m = moneyInfluence(state, x as never, seat);
      const raw = 3 * Math.sqrt(L / 1000) + 2 * Math.sqrt(D / 1000);
      const factor = raw > 0.5 ? m / raw : 1;
      const others = d - m;
      if (d >= TARGET_D) return { id: x.id, d, dL: 0, dD: 0, cost: 0 };
      if (others + 50 < TARGET_D) return { id: x.id, d, dL: Infinity, dD: Infinity, cost: Infinity };
      const t = topUp(L, D, TARGET_D - others, factor);
      return { id: x.id, d, dL: t.dL, dD: t.dD, cost: t.dL + t.dD };
    })
    .sort((a, b) => a.cost - b.cost || (a.id < b.id ? -1 : 1));
  const top = rows.slice(0, 7);
  const total = top.reduce((a, r) => a + r.cost, 0);
  const spendable = v.cash - Math.max(5000, v.buffer * 0.5);
  if (!mem.campaign && c.phase === "pre") return null;
  if (!mem.campaign) {
    if (!Number.isFinite(total) || total > spendable) return null;
    mem.campaign = true;
    mem.campaignStartQ = state.clock.quarter;
  } else if (!Number.isFinite(total) || total > 3 * Math.max(0, v.cash) + 20000) {
    mem.campaign = false; // the campaign collapsed (scandal, a lost ward): save up again
    return null;
  }
  const r = top.find((x) => x.cost > 0);
  if (!r) return null;
  const amt = r.dL > 0 ? r.dL : r.dD;
  if (amt > spendable || amt <= 0) return null;
  return r.dL > 0
    ? ({ type: "politics/lobby", seat, councillor: r.id, cents: amt } as Action)
    : ({ type: "politics/donate", seat, councillor: r.id, cents: amt } as Action);
}

function tycoonPre(c: HookCtx): Action | null {
  const { engine, state, seat, brain, mem } = c;
  if (c.phase === "pre") return null; // surplus only: the property programme comes first
  const cos = (state.modules.bourse?.companies ?? {}) as Record<string, { municipalised?: boolean; payoutBp: number }>;
  const tickers = Object.keys(cos).filter((t) => !cos[t]!.municipalised).sort();
  if (!mem.targets) {
    // The two cheapest to control at the start: shares to pass 50% × fair value.
    mem.targets = tickers
      .map((t) => ({ t, cost: (Math.floor((state.shares.outstanding[t] ?? 0) / 2) + 1) * fairValueCents(state, t) }))
      .sort((a, b) => a.cost - b.cost || (a.t < b.t ? -1 : 1))
      .slice(0, 2)
      .map((x) => x.t);
  }
  const v = buildView(engine, state, seat, brain);
  for (const t of mem.targets) {
    if (!cos[t] || cos[t]!.municipalised) continue;
    if (controllerOf(state, t) === seat) {
      if (cos[t]!.payoutBp < 10000 && !(mem.payoutSet ?? []).includes(t)) {
        (mem.payoutSet ??= []).push(t);
        return { type: "bourse/setPayout", seat, ticker: t, payoutBp: 10000 } as Action;
      }
      continue;
    }
    const offer = activeOffer(state, t);
    if (offer && offer.bidder === seat) continue;
    const need = sharesToControl(state, seat, t);
    if (need <= 0) continue;
    const fair = fairValueCents(state, t);
    const ref = refPriceCents(state, t);
    let price = Math.ceil(Math.max(minOfferPrice(state, t), 1.21 * fair));
    if (offer) price = Math.max(price, Math.ceil(offer.priceCents * 1.05 + 1));
    const cost = price * need;
    if (cost <= v.cash - Math.max(5000, v.buffer * 0.5)) {
      mem.tenders = (mem.tenders ?? 0) + 1;
      return { type: "bourse/tenderOffer", seat, ticker: t, priceCents: price, qty: need } as Action;
    }
    // Accumulate on the open market while the price is near fair value (≤ 5% of the shares a turn).
    if (ref <= 1.15 * fair && v.freeCash > 2000) {
      const out = state.shares.outstanding[t] ?? 0;
      const qty = Math.min(Math.max(1, Math.floor(out * 0.05)), Math.floor((0.5 * v.freeCash) / (ref * 1.05)), need);
      if (qty >= 1) return { type: "bourse/buy", seat, ticker: t, qty } as Action;
    }
  }
  return null;
}

export function hooksFor(id: ArchetypeId): Hooks {
  switch (id) {
    case "politician":
      return { move: politicianPre };
    case "tycoon":
      return { move: tycoonPre };
    case "holder":
    case "hold60":
      return { veto: (d) => d.kind === "invest" && d.action.type === "bourse/sell" };
    default:
      return {};
  }
}
