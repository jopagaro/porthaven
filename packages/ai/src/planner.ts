/**
 * The decision model (GAME_DESIGN §16.4):
 *
 *   score(action) = Σ_k w_k(personality) × Δfeature_k
 *
 * Each candidate action (from the engine's Docket, or a sized variant of a
 * Docket line) gets florin-equivalent feature deltas: net worth over the
 * planning horizon, liquidity (cash below the buffer), charter progress,
 * council influence, rating, scandal, blocking the leader and risk. The seat
 * then takes, in order of precedence:
 *   1. its answer to a decision pending on it (financing it first if needed);
 *   2. emergencies (negative cash, margin calls, the Harbourmaster);
 *   3. the best optional desk action by softmax over scores (temperature and
 *      lapses from the difficulty);
 *   4. otherwise roll, or close the books.
 *
 * Financing follows the leverage rule (ECONOMY_MATH §14.1): borrow up to the
 * target L* (debt ÷ assets) whenever there is something worth building or
 * buying, and deleverage above it.
 */
import { pIn } from "./belief";
import {
  BOARD,
  WARDS,
  assessedValue,
  charterHolder,
  councillorViews,
  cs,
  detExp,
  nextFloat,
  polR,
  refPriceCents,
  termLoanQuote,
  disposition,
  mayoralty,
  quote,
  tableRequests,
  wholeDealTax,
  bidCeilingBp,
  bidFloorBp,
  bondFair,
  defaultedUnitValue,
  noteValue,
  normCdf,
  detLn,
  type Action,
  type ContractDraft,
  type DocketItem,
  type Engine,
  type GameState,
  type Motion,
  type MotionSpec,
  type PendingDecision,
  type RngState,
  type SeatId,
} from "./engine";
import { chance, decisionRng } from "./rng";
import type { Brain, Candidate, Decision, Personality, RivalId, SeatMemo, Weights } from "./types";
import { RIVALS } from "./personalities";
import { auctionLimit, buildOptionValue, charterRentGain, deedValue, equitySigma, incomePerQuarter, landlordShare, motionSelfImpact, motionValue, stockView, type StockView } from "./valuation";
import { buildView, lviOf, ratingRank, rentOf, wardProgress, type Debt, type SeatView } from "./view";
import { seatState } from "./mask";
import { politics3, passWith, pointValueCents, stanceCost } from "./politics3";
import { temperOf } from "./personalities";

/** Code-unit string order: unlike localeCompare it cannot vary with the host's locale or ICU build. */
function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export interface Ctx {
  engine: Engine;
  state: Readonly<GameState>;
  /** The table as this seat may see it (mask.ts): every political reading and every rival's books come from here. */
  vstate: Readonly<GameState>;
  seat: SeatId;
  brain: Brain;
  p: Personality;
  w: Weights;
  memo: SeatMemo;
  view: SeatView;
  docket: DocketItem[];
  rng: RngState;
  active: boolean;
}

/** Optional desk actions per turn before the seat moves on (a guard against dithering). */
export const MAX_DESK_ACTIONS = 24;
const MIN_SCORE = 100; // ƒ1

const ANSWERS = ["property/buy", "property/decline", "property/bid", "property/pass", "property/sealedBid", "banking/sealedBid", "events/assessorChoice", "events/tenderBid"];

export const actionKey = (a: Action): string => JSON.stringify(a);

export function newMemo(turn: number): SeatMemo {
  return { turn, deskActions: 0, pendingSide: 0, failed: [], done: [], borrowed: false, repaid: false };
}

function usable(ctx: Ctx, a: Action): boolean {
  const k = actionKey(a);
  return !ctx.memo.failed.includes(k);
}

function items(ctx: Ctx, type: string): DocketItem[] {
  return ctx.docket.filter((d) => d.action.type === type && usable(ctx, d.action));
}

const cand = (action: Action, score: number, kind: Candidate["kind"], reason: string): Candidate => ({ action, score, kind, reason });
const fl = (c: number) => `ƒ${Math.round(c / 100)}`;
const roundUp = (c: number, step: number) => Math.ceil(c / step) * step;
const roundDown = (c: number, step: number) => Math.floor(c / step) * step;

// ------------------------------------------------------------------ Leverage

/** The seat's target leverage L* now (0..1; Infinity-like 1 for "max"). */
export function targetLeverage(p: Personality, v: SeatView): number {
  const r = p.leverage;
  if (r.kind === "max") return 1;
  if (r.kind === "fixed") return r.targetBp / 10000;
  const PH = ["recovery", "expansion", "boom", "overheating", "contraction", "bust"] as const;
  let s = 0;
  PH.forEach((ph, i) => (s += v.belief[i]! * r.byPhaseBp[ph]));
  return s / 10000;
}

/** How much more the seat may borrow before passing L* (cents). */
export function borrowRoom(p: Personality, v: SeatView): number {
  if (p.leverage.kind === "max") return Number.MAX_SAFE_INTEGER;
  const L = targetLeverage(p, v);
  if (L <= 0) return 0;
  const room = (L * Math.max(0, v.assets) - v.debt) / (1 - Math.min(0.95, L));
  return Math.max(0, room);
}

function mbpRateBp(ctx: Ctx): number {
  try {
    const q = termLoanQuote(ctx.state, ctx.seat);
    if (q) return q.rateBp;
  } catch {
    /* banking absent */
  }
  return ctx.view.baseBp + 400;
}

// ------------------------------------------------------------------ Financing

interface Funding {
  action: Action;
  cents: number;
  rateBp: number;
  label: string;
}

/** Deeds the seat could mortgage without hurting a charter it builds on, cheapest rent first. */
function mortgageable(ctx: Ctx, exceptWard: number | null): DocketItem[] {
  const out = items(ctx, "property/mortgage").filter((d) => {
    const sq = (d.action as { square: number }).square;
    const s = BOARD[sq]!;
    if (s.kind === "street" && (s.ward === exceptWard || charterHolder(ctx.state, s.ward) === ctx.seat)) return false;
    return true;
  });
  return out.sort((a, b) => {
    const ra = incomePerQuarter(ctx.state, ctx.view, (a.action as { square: number }).square, ctx.seat);
    const rb = incomePerQuarter(ctx.state, ctx.view, (b.action as { square: number }).square, ctx.seat);
    return ra - rb || (a.action as { square: number }).square - (b.action as { square: number }).square;
  });
}

/**
 * The cheapest way to raise `need` cents (at least), within `room` for voluntary
 * borrowing. Emergency funding ignores the leverage target and may mortgage any
 * deed or (personality permitting) ring the Harbourmaster.
 */
function funding(ctx: Ctx, need: number, room: number, opts: { emergency: boolean; exceptWard?: number | null; want?: number }): Funding | null {
  const { p } = ctx;
  if (need <= 0) return null;
  const cap = opts.emergency ? Number.MAX_SAFE_INTEGER : room;
  if (cap < need) return null;
  const want = Math.max(need, Math.min(cap, opts.want ?? need));
  // 1. MBP term loan.
  const loans = items(ctx, "banking/takeLoan");
  if (loans.length) {
    const capacity = Math.max(...loans.map((d) => (d.action as { cents: number }).cents));
    if (capacity >= need) {
      const t = loans[0]!.action as Extract<Action, { type: "banking/takeLoan" }>;
      const cents = Math.min(capacity, roundUp(want, 1000));
      const a = { ...t, cents, quarters: p.leverage.kind === "max" ? 12 : 8 } as Action;
      if (usable(ctx, a)) return { action: a, cents, rateBp: mbpRateBp(ctx), label: `MBP loan ${fl(cents)}` };
    }
  }
  // 1b. Margin against held shares (the speculator's favourite).
  if (p.stocks === "momentum") {
    for (const d of items(ctx, "banking/marginBorrow")) {
      const c = (d.action as { cents: number }).cents;
      if (c >= need) return { action: d.action, cents: c, rateBp: ctx.view.baseBp + 300, label: `margin ${fl(c)}` };
    }
  }
  // 2. A bond issue (bullet; for the bolder targets).
  if (targetLeverage(p, ctx.view) >= 0.5 || opts.emergency) {
    for (const d of items(ctx, "bourse/issueBond")) {
      const a = d.action as Extract<Action, { type: "bourse/issueBond" }>;
      if (a.issuer) continue;
      const maxUnits = a.units;
      const units = Math.min(maxUnits, Math.ceil(want / 9800));
      if (units * 9800 < need) continue;
      const act = { ...a, units } as Action;
      if (usable(ctx, act)) return { action: act, cents: units * 9800, rateBp: ctx.view.baseBp + 400, label: `bond issue ${units} × ƒ100` };
    }
  }
  // 3. Mortgage a deed that no charter depends on.
  const m = mortgageable(ctx, opts.exceptWard ?? null);
  if (m.length) {
    const d = m[0]!;
    const sq = (d.action as { square: number }).square;
    const s = BOARD[sq] as { mortgageValue: number };
    if (s.mortgageValue >= need || opts.emergency) return { action: d.action, cents: s.mortgageValue, rateBp: ctx.view.baseBp + 200 + 400, label: `mortgage ${BOARD[sq]!.name}` };
  }
  if (!opts.emergency) {
    if (p.harbourmaster === "regular") {
      const hm = items(ctx, "banking/hmBorrow").map((d) => d.action as Extract<Action, { type: "banking/hmBorrow" }>).filter((a) => a.cents >= need);
      if (hm.length) return { action: hm[0]!, cents: hm[0]!.cents, rateBp: 10000, label: `Harbourmaster ${fl(hm[0]!.cents)}` };
    }
    return null;
  }
  // Emergency only: any deed, then the shark.
  const any = items(ctx, "property/mortgage");
  if (any.length && p.sellsDeeds !== false) {
    const d = any.sort((a, b) => incomePerQuarter(ctx.state, ctx.view, (a.action as { square: number }).square, ctx.seat) - incomePerQuarter(ctx.state, ctx.view, (b.action as { square: number }).square, ctx.seat))[0]!;
    return { action: d.action, cents: (BOARD[(d.action as { square: number }).square] as { mortgageValue: number }).mortgageValue, rateBp: ctx.view.baseBp + 200, label: "mortgage (emergency)" };
  } else if (any.length) {
    const d = any[0]!;
    return { action: d.action, cents: (BOARD[(d.action as { square: number }).square] as { mortgageValue: number }).mortgageValue, rateBp: ctx.view.baseBp + 200, label: "mortgage (emergency)" };
  }
  if (p.harbourmaster !== "never") {
    const hm = items(ctx, "banking/hmBorrow").map((d) => d.action as Extract<Action, { type: "banking/hmBorrow" }>);
    const fit = hm.find((a) => a.cents >= need) ?? hm[hm.length - 1];
    if (fit) return { action: fit, cents: fit.cents, rateBp: 10000, label: "Harbourmaster (emergency)" };
  }
  return null;
}

// ------------------------------------------------------------------ Treasury (emergencies, deleveraging)

function sharesHeld(ctx: Ctx): { ticker: string; qty: number }[] {
  const book = ctx.state.shares.holdings[ctx.seat] ?? {};
  return Object.keys(book)
    .sort()
    .filter((t) => (book[t] ?? 0) > 0)
    .map((t) => ({ ticker: t, qty: book[t]! }));
}

function sellFor(ctx: Ctx, need: number): Action | null {
  // Sell the holding the seat likes least, sized to cover the need.
  const sells = items(ctx, "bourse/sell");
  if (!sells.length) return null;
  const byTicker = new Map<string, number>();
  for (const d of sells) {
    const a = d.action as { ticker: string; qty: number };
    byTicker.set(a.ticker, Math.max(byTicker.get(a.ticker) ?? 0, a.qty));
  }
  const ranked = [...byTicker.entries()]
    .map(([t, max]) => ({ t, max, sv: stockView(ctx.state, ctx.view, t) }))
    .sort((a, b) => (a.sv?.gap ?? 0) - (b.sv?.gap ?? 0) || (a.t < b.t ? -1 : 1));
  const pick = ranked[0]!;
  const ref = Math.max(1, pick.sv?.ref ?? refPriceCents(ctx.state, pick.t));
  const qty = Math.min(pick.max, Math.max(1, Math.ceil((need * 1.08) / ref)));
  const a = { type: "bourse/sell", seat: ctx.seat, ticker: pick.t, qty } as Action;
  return usable(ctx, a) ? a : (sells.find((d) => (d.action as { ticker: string }).ticker === pick.t)?.action ?? null);
}

function emergencies(ctx: Ctx): Candidate[] {
  const out: Candidate[] = [];
  const { view: v, p } = ctx;
  for (const d of items(ctx, "banking/marginSell")) out.push(cand(d.action, 1e9, "emergency", "meet the margin call before the forced sale"));
  for (const d of items(ctx, "banking/acceptRescue")) out.push(cand(d.action, 1e9, "emergency", "accept a white-knight rescue"));
  if (!ctx.active) return out;
  if (v.cash < 0) {
    const need = -v.cash + 2000;
    const bonds = items(ctx, "bourse/sellBond");
    if (bonds.length) out.push(cand(bonds[0]!.action, 9e8, "emergency", `cash ${fl(v.cash)}: sell bonds`));
    const s = sellFor(ctx, need);
    if (s) out.push(cand(s, 8e8, "emergency", `cash ${fl(v.cash)}: sell shares`));
    const f = funding(ctx, need, 0, { emergency: true });
    if (f) out.push(cand(f.action, 7e8, "emergency", `cash ${fl(v.cash)}: ${f.label}`));
    for (const d of items(ctx, "contracts/exercise")) out.push(cand(d.action, 6e8, "emergency", "exercise an option for cash"));
    const demo = items(ctx, "property/demolish");
    if (demo.length && !f) out.push(cand(demo[0]!.action, 5e8, "emergency", `cash ${fl(v.cash)}: demolish for the refund`));
  }
  // The Harbourmaster: roll over rather than climb the ladder; pay him off when flush.
  for (const dbt of v.debts) {
    if (dbt.kind !== "harbourmaster" || !dbt.position) continue;
    const pos = dbt.position;
    const repay = items(ctx, "banking/repay").find((d) => (d.action as { position: string }).position === pos.id && (d.action as { cents: number }).cents >= dbt.owed);
    if (repay && v.cash - (repay.action as { cents: number }).cents >= (p.harbourmaster === "regular" ? v.buffer : 2000))
      out.push(cand(repay.action, 6e8, "emergency", "pay the Harbourmaster off"));
    const t = pos.terms as { autoRollover?: boolean; dueQuarter?: number | null; rung?: number };
    if (!t.autoRollover && v.cash < dbt.owed) {
      const roll = items(ctx, "banking/hmSetRollover").find((d) => (d.action as { auto: boolean }).auto);
      if (roll) out.push(cand(roll.action, 5e8, "emergency", "roll the shark loan over rather than face the ladder"));
    }
    if ((t.rung ?? 0) >= 2) {
      const bg = items(ctx, "banking/hireBodyguards")[0];
      if (bg && (bg.cost ?? 0) < v.cash) out.push(cand(bg.action, 4e8, "emergency", "bodyguards against the next visit"));
    }
  }
  return out;
}

function deleverage(ctx: Ctx): Candidate[] {
  const out: Candidate[] = [];
  const { view: v, p, w } = ctx;
  if (!ctx.active || ctx.memo.borrowed) return out;
  if (p.leverage.kind === "max") return out;
  const L = targetLeverage(p, v);
  const over = v.leverage - L;
  if (v.debt <= 0 || (over <= 0.05 && !(L === 0 && v.debt > 0))) return out;
  const spare = v.cash - v.buffer;
  if (spare <= 2000) return out;
  // Repay just enough to get back to L* (or everything at L* = 0).
  const needed = L === 0 ? v.debt : Math.max(0, (v.debt - L * v.assets) / (1 - Math.min(0.95, L)));
  const amt = Math.min(spare, needed);
  if (amt < 2000) return out;
  const ranked = [...v.debts].filter((d) => d.kind !== "bond").sort((a, b) => b.rateBp - a.rateBp || cmpStr(a.position?.id ?? "", b.position?.id ?? ""));
  for (const d of ranked) {
    const pos = d.position;
    if (!pos) continue;
    const saved = (Math.min(amt, d.owed) * d.rateBp) / 40000 * v.horizon;
    const score = w.netWorth * saved + w.rating * 2000 + 2000;
    if (pos.module === "property" && pos.kind === "mortgage") {
      const r = items(ctx, "property/redeem").find((x) => (x.action as { square: number }).square === (pos.collateral as { square: number } | null)?.square);
      if (r && (r.cost ?? d.owed) <= spare) {
        out.push(cand(r.action, score + 3000, "treasury", `leverage ${(v.leverage * 100).toFixed(0)}% > L* ${(L * 100).toFixed(0)}%: redeem a mortgage`));
        break;
      }
      continue;
    }
    if (pos.module === "contracts") {
      const r = items(ctx, "contracts/repayLoan").find((x) => (x.cost ?? Infinity) <= spare);
      if (r) {
        out.push(cand(r.action, score, "treasury", "repay a Notary loan"));
        break;
      }
      continue;
    }
    if (pos.module === "banking") {
      const cents = Math.floor(Math.min(amt, d.owed + 10_000));
      const full = items(ctx, "banking/repay").find((x) => (x.action as { position: string }).position === pos.id);
      if (!full) continue;
      const fullCents = (full.action as { cents: number }).cents;
      const a = { type: "banking/repay", seat: ctx.seat, position: pos.id, cents: Math.min(cents, fullCents) } as Action;
      out.push(cand(usable(ctx, a) ? a : full.action, score, "treasury", `leverage ${(v.leverage * 100).toFixed(0)}% > L* ${(L * 100).toFixed(0)}%: repay ${fl(Math.min(cents, fullCents))}`));
      break;
    }
    if (pos.module === "bourse" && pos.kind === "margin") {
      const r = items(ctx, "bourse/repayMargin")[0];
      if (r) {
        out.push(cand(r.action, score, "treasury", "repay margin"));
        break;
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ Investments

interface Invest {
  action: Action;
  cost: number;
  /** Score before liquidity and financing. */
  value: number;
  reason: string;
  ward: number | null;
}

function buildInvestments(ctx: Ctx): Invest[] {
  const out: Invest[] = [];
  const { state, view: v, w, p, seat } = ctx;
  for (const d of items(ctx, "property/build")) {
    const sq = (d.action as { square: number }).square;
    const s = BOARD[sq]!;
    if (s.kind !== "street") continue;
    const lot = state.lots[sq]!;
    const cost = d.cost ?? s.buildCost;
    const before = rentOf(state, sq, seat, v.rentMult, { level: lot.level, chartered: true });
    const after = rentOf(state, sq, seat, v.rentMult, { level: (lot.level + 1) as 1, chartered: true });
    const H = Math.max(0, v.horizon - 0.25);
    const lvi = lviOf(state, sq);
    const nw = (after - before) * v.landingRate * H * landlordShare(state, sq) + cost * (lvi - 1) - ((cost * lvi * v.landTaxBp) / 10000) * H;
    const value = p.buildAppetite * (w.netWorth * nw + w.charter * 0.05 * cost);
    out.push({ action: d.action, cost, value, reason: `build on ${s.name}: rent ${fl(before)} → ${fl(after)}`, ward: s.ward });
  }
  // Redeem a mortgage that blocks building in a chartered ward (not in a turn it borrowed).
  for (const d of ctx.memo.borrowed ? [] : items(ctx, "property/redeem")) {
    const sq = (d.action as { square: number }).square;
    const s = BOARD[sq]!;
    if (s.kind !== "street") continue;
    const mine = WARDS[s.ward - 1]!.streets.every((x) => state.lots[x]!.owner === seat);
    if (!mine) continue;
    const cost = d.cost ?? 0;
    const value = w.charter * 0.25 * WARDS[s.ward - 1]!.buildCost * Math.min(1, v.horizon / 4) + (incomePerQuarter(state, v, sq, seat) * v.horizon) / 2;
    out.push({ action: d.action, cost, value, reason: `redeem ${s.name} to build in the ward again`, ward: s.ward });
  }
  return out;
}

function stockInvestments(ctx: Ctx): { buys: Invest[]; sells: Candidate[] } {
  const buys: Invest[] = [];
  const sells: Candidate[] = [];
  const { state, view: v, w, p, seat } = ctx;
  if (!ctx.active) return { buys, sells };
  const ed3 = mayoralty(state.config);
  // Edition 3: shares held toward a chair (by temper) are kept, whatever the stock view says.
  const kept = ed3 ? new Set(temperOf(p).chairs.filter((t) => (state.shares.holdings[seat]?.[t] ?? 0) >= 20)) : new Set<string>();
  if (p.stocks === "none") return { buys, sells };
  const sigma = equitySigma(v);
  const H = v.horizon;
  let keptEquity = 0;
  for (const t of kept) keptEquity += (state.shares.holdings[seat]?.[t] ?? 0) * refPriceCents(state, t);
  const capLeft = (p.equityCapBp / 10000) * Math.max(0, v.netWorth) - (v.equity - keptEquity);
  const bust = pIn(v.belief, ["contraction", "bust"]);
  const er = (sv: StockView): number => {
    switch (p.stocks) {
      case "momentum":
        return 2 * sv.momentum + 0.01 * H;
      case "value":
        return 0.4 * sv.gap * (sv.gap > 0 ? 1 + bust : 1) + 0.01 * H;
      case "utility":
        return sv.utility ? 0.3 * sv.gap + 0.015 * H : 0.2 * sv.gap;
      default:
        return 0.35 * sv.gap + 0.01 * H;
    }
  };
  const threshold = p.stocks === "value" ? 0.1 : p.stocks === "momentum" ? 0.03 : 0.04;
  const views = new Map<string, StockView>();
  const view = (t: string) => {
    if (!views.has(t)) {
      const sv = stockView(state, v, t);
      if (sv) views.set(t, sv);
    }
    return views.get(t) ?? null;
  };
  // Opening bell: listing price, no impact or commission. Sized to the equity cap like any
  // other buy (the Docket line offers the whole ƒ500 allowance, which is 25% of a ƒ2,000
  // start: over the cap of a 20% personality).
  for (const d of items(ctx, "bourse/openingBell")) {
    const a = d.action as { ticker: string; qty: number };
    const sv = view(a.ticker);
    if (!sv) continue;
    if (p.stocks === "utility" && !sv.utility) continue;
    const unit = (d.cost ?? a.qty * sv.ref) / a.qty;
    const qty = Math.min(a.qty, Math.floor(Math.max(0, capLeft) / unit));
    if (qty <= 0) continue;
    const cost = qty * unit;
    const ret = Math.max(er(sv), 0.3 * Math.max(0, sv.ref / unit - 1)) + 0.005;
    if (ret <= threshold / 2) continue;
    const act = qty === a.qty ? d.action : ({ ...d.action, qty } as Action);
    if (!usable(ctx, act)) continue;
    buys.push({ action: act, cost, value: w.netWorth * cost * ret - w.risk * cost * sigma * 0.5, reason: `opening bell: ${qty} ${a.ticker}`, ward: null });
  }
  if (capLeft > 2000 && v.freeCash > 2000) {
    const seen = new Set<string>();
    for (const d of items(ctx, "bourse/buy")) {
      const a = d.action as { ticker: string; qty: number; borrow?: number };
      if (a.borrow || seen.has(a.ticker)) continue;
      seen.add(a.ticker);
      const sv = view(a.ticker);
      if (!sv) continue;
      if (p.stocks === "utility" && !sv.utility) continue;
      const r = er(sv);
      if (r < threshold) continue;
      const unit = (d.cost ?? sv.ref * a.qty) / a.qty;
      const budget = Math.min(capLeft, v.freeCash * 0.6);
      let qty = Math.max(1, Math.min(60, Math.floor(budget / (unit * 1.05))));
      let cost = qty * unit;
      let roundTrip = 2 * Math.max(0, unit / sv.ref - 1);
      if (ed3) {
        // 100-share companies with linear impact (ƒ order ÷ ƒ10,000) and a 1% commission: orders of
        // at most ƒ400, priced exactly, and the way out costs as much again. No more than the market holds.
        const float = (state.shares.holdings as Record<string, Record<string, number> | undefined>)["ECONOMY"]?.[a.ticker] ?? 0;
        qty = Math.min(qty, Math.floor(40000 / Math.max(1, sv.ref)), float);
        if (qty < 1) continue;
        cost = -quote(state, a.ticker, qty, { onFloor: false, absorb: true, seat }).cashDelta;
        roundTrip = 2 * Math.max(0, cost / (qty * sv.ref) - 1);
      }
      if (cost > v.cash) continue;
      const value = w.netWorth * cost * (r - roundTrip - 0.0004 * qty) - w.risk * cost * sigma * Math.sqrt(Math.min(H, 4)) * 0.5;
      if (value <= 0) continue;
      const act = { type: "bourse/buy", seat, ticker: a.ticker, qty } as Action;
      buys.push({ action: usable(ctx, act) ? act : d.action, cost, value, reason: `buy ${qty} ${a.ticker}: fair ${fl(sv.fair)} vs ${fl(sv.ref)}${p.stocks === "momentum" ? `, momentum ${(sv.momentum * 100).toFixed(1)}%` : ""}`, ward: null });
    }
  }
  // Sells: the view turned, or the book is over its cap.
  const over = v.equity - keptEquity - (p.equityCapBp / 10000) * Math.max(0, v.netWorth) * 1.25;
  const seen = new Set<string>();
  const sellLines = items(ctx, "bourse/sell");
  for (const d of sellLines) {
    const a = d.action as { ticker: string; qty: number };
    if (seen.has(a.ticker)) continue;
    seen.add(a.ticker);
    const sv = view(a.ticker);
    if (!sv || kept.has(a.ticker)) continue;
    // The most the Docket lets it sell (shares pledged or locked are not for sale).
    const held = Math.max(...sellLines.filter((x) => (x.action as { ticker: string }).ticker === a.ticker).map((x) => (x.action as { qty: number }).qty));
    const r = er(sv);
    const exit = p.stocks === "momentum" ? sv.momentum < -0.03 : r < -0.05;
    if (!exit && over <= 0) continue;
    const qty = exit ? held : Math.min(held, Math.max(1, Math.ceil(over / sv.ref)));
    const act = { type: "bourse/sell", seat, ticker: a.ticker, qty } as Action;
    const score = exit ? w.netWorth * qty * sv.ref * Math.max(0.01, -r) + 500 : w.risk * over * 0.05 + 500;
    sells.push(cand(usable(ctx, act) ? act : d.action, score, "invest", exit ? `sell ${a.ticker}: the view turned` : `trim ${a.ticker}: equity over cap`));
  }
  return { buys, sells };
}

function bondInvestments(ctx: Ctx): Invest[] {
  const { p, view: v, w } = ctx;
  if (!p.bonds || !ctx.active) return [];
  const out: Invest[] = [];
  for (const d of items(ctx, "bourse/buyBond")) {
    const cost = d.cost ?? 100000;
    if (cost > v.freeCash * 0.8) continue;
    const bond = ctx.state.bonds.issues[(d.action as { bond: string }).bond];
    if (!bond) continue;
    const coupon = bond.couponBp / 10000;
    const value = w.netWorth * cost * (coupon / 4) * v.horizon * 0.8 - w.risk * cost * 0.01;
    if (value > 0) out.push({ action: d.action, cost, value, reason: `buy ${bond.issuer} bonds at ${(bond.couponBp / 100).toFixed(2)}%`, ward: null });
  }
  return out;
}

/** Turn investments into candidates: fund from cash, dip into the buffer, or borrow per the leverage rule. */
function fundInvestments(ctx: Ctx, invs: Invest[]): Candidate[] {
  const out: Candidate[] = [];
  const { view: v, w, p } = ctx;
  const room = borrowRoom(p, v);
  const totalWant = invs.filter((i) => i.value > 0).reduce((a, i) => a + i.cost, 0);
  let financed = false;
  const sorted = [...invs].sort((a, b) => b.value - a.value);
  // ECONOMY_MATH §14.1: "it borrows up to L* whenever it can build". With a worthwhile build on
  // the table and leverage well under target, lever up to L* first (capacity permitting).
  const bestBuild = sorted.find((i) => i.action.type === "property/build" && i.value > MIN_SCORE);
  const L = targetLeverage(p, v);
  if (bestBuild && !ctx.memo.borrowed && !ctx.memo.repaid && v.leverage < L - 0.1 && room > 10000) {
    const f = funding(ctx, Math.min(room, 10000), room, { emergency: false, exceptWard: bestBuild.ward, want: room });
    if (f && f.action.type !== "banking/hmBorrow") {
      out.push(cand(f.action, bestBuild.value + 1, "finance", `lever up toward L* ${(L * 100).toFixed(0)}% (now ${(v.leverage * 100).toFixed(0)}%): ${f.label}`));
      financed = true;
    }
  }
  for (const inv of sorted) {
    if (inv.value <= MIN_SCORE) continue;
    const after = v.cash - inv.cost;
    if (after >= v.buffer) {
      out.push(cand(inv.action, inv.value, "invest", inv.reason));
      continue;
    }
    const dip = v.buffer - Math.max(after, 0);
    const fromCash = after >= 0 ? inv.value - w.liquidity * dip : -Infinity;
    // Borrow to fund it, if the leverage rule allows (once per decision: the next decision re-plans).
    if (!financed && !ctx.memo.repaid) {
      const need = inv.cost - Math.max(0, v.cash - v.buffer);
      const f = funding(ctx, need, room, { emergency: false, exceptWard: inv.ward, want: inv.action.type === "property/build" ? Math.max(need, room) : Math.max(need, totalWant - Math.max(0, v.cash - v.buffer)) });
      if (f) {
        const interest = ((f.cents * f.rateBp) / 40000) * v.horizon;
        const net = inv.value - w.netWorth * interest * (inv.cost / Math.max(inv.cost, f.cents)) - w.rating * 1000;
        if (net > MIN_SCORE && net > fromCash) {
          out.push(cand(f.action, net, "finance", `${f.label} to ${inv.reason}`));
          financed = true;
          continue;
        }
      }
    }
    if (fromCash > MIN_SCORE) out.push(cand(inv.action, fromCash, "invest", `${inv.reason} (dips into the buffer)`));
  }
  return out;
}

// ------------------------------------------------------------------ Pending decisions

function respondPending(ctx: Ctx, pend: PendingDecision): Candidate[] {
  const { state, seat, view: v, p, w } = ctx;
  const mine = ctx.docket.filter((d) => d.action.type.startsWith(`${pend.module}/`) && usable(ctx, d.action) && ANSWERS.includes(d.action.type));
  const out: Candidate[] = [];
  switch (pend.kind) {
    case "buyOrDecline": {
      const sq = pend.data["square"] as number;
      const price = pend.data["price"] as number;
      const dv = deedValue(state, v, seat, sq, price);
      const after = v.cash - price;
      const liq = after >= v.buffer ? 0 : w.liquidity * (v.buffer - Math.max(0, after)) * 0.5;
      const value = w.netWorth * dv.nw + w.charter * dv.charter + w.blockLeader * dv.block + 1000;
      const buy = mine.find((d) => d.action.type === "property/buy");
      const decline = mine.find((d) => d.action.type === "property/decline");
      if (buy && value - liq > 0) out.push(cand(buy.action, value - liq, "pending", `buy ${BOARD[sq]!.name} (${fl(price)})${dv.completes ? ": completes the charter" : ""}`));
      else if (!buy && value > 0 && ctx.active && ctx.memo.pendingSide < 2) {
        const need = price - Math.max(0, v.cash - v.buffer * 0.5);
        const f = funding(ctx, need, borrowRoom(p, v), { emergency: false, exceptWard: BOARD[sq]!.kind === "street" ? (BOARD[sq] as { ward: number }).ward : null });
        if (f) out.push(cand(f.action, value, "finance", `${f.label} to buy ${BOARD[sq]!.name}`));
      }
      if (decline) out.push(cand(decline.action, 1, "pending", "decline: let it go to auction"));
      break;
    }
    case "englishAuction": {
      const bids = mine.filter((d) => d.action.type === "property/bid").sort((a, b) => (a.action as { cents: number }).cents - (b.action as { cents: number }).cents);
      const sq = (pend.data["subject"] as { square: number } | undefined)?.square ?? -1;
      const limit = sq >= 0 ? auctionLimit(state, seat, sq, p, v.cash) : 0;
      const bid = bids[0];
      if (bid && (bid.action as { cents: number }).cents <= limit) out.push(cand(bid.action, 2, "pending", `bid ${fl((bid.action as { cents: number }).cents)} (limit ${fl(limit)})`));
      const pass = mine.find((d) => d.action.type === "property/pass");
      if (pass) out.push(cand(pass.action, 1, "pending", `pass (limit ${fl(limit)})`));
      break;
    }
    case "sealedAuction": {
      const sq = pend.data["square"] as number;
      const reserve = (pend.data["reserve"] as number) ?? 0;
      const limit = auctionLimit(state, seat, sq, p, v.cash);
      const auction = pend.data["auction"] as string;
      if (limit >= reserve && limit > 0) {
        const a = { type: "property/sealedBid", seat, auction, cents: limit } as Action;
        if (usable(ctx, a)) out.push(cand(a, 2, "pending", `sealed bid ${fl(limit)} (reserve ${fl(reserve)})`));
      }
      const none = mine.find((d) => d.action.type === "property/sealedBid" && (d.action as { cents: number }).cents === 0);
      if (none) out.push(cand(none.action, 1, "pending", "no bid"));
      break;
    }
    case "assessor": {
      const pct = 0.08 * Math.max(0, v.netWorth);
      const choice = pct < 15000 ? "percent" : "flat";
      const choices = mine.filter((d) => d.action.type === "events/assessorChoice");
      const a = choices.find((d) => (d.action as { choice?: string }).choice === choice) ?? choices[0];
      if (a) out.push(cand(a.action, 2, "pending", `Assessor: ${choice} (8% = ${fl(pct)})`));
      break;
    }
    case "tender": {
      const bids = mine.filter((d) => d.action.type === "events/tenderBid").sort((a, b) => (b.action as { cents: number }).cents - (a.action as { cents: number }).cents);
      const ok = bids.find((d) => (d.action as { cents: number }).cents <= Math.min(40000, v.freeCash) && (d.action as { cents: number }).cents > 0);
      const zero = bids.find((d) => (d.action as { cents: number }).cents === 0);
      if (ok) out.push(cand(ok.action, 2, "pending", "public-works tender"));
      if (zero) out.push(cand(zero.action, 1, "pending", "pass on the tender"));
      break;
    }
    case "foreclosure":
    case "receivership":
    case "hmDebtSale": {
      const auction = (state.modules.banking as { auctions?: Record<string, { items: Array<{ id: string; kind: string; square?: number; ticker?: string; qty?: number; reserve: number }> }> }).auctions?.[pend.id];
      const bids: Record<string, number> = {};
      let budget = Math.max(0, v.cash - v.buffer);
      if (auction && pend.kind !== "hmDebtSale") {
        for (const it of auction.items) {
          let limit = 0;
          if (it.kind === "lot" && it.square !== undefined) limit = auctionLimit(state, seat, it.square, p, budget);
          else if (it.kind === "shares" && it.ticker && p.stocks !== "none") limit = Math.floor((refPriceCents(state, it.ticker) * (it.qty ?? 0) * 0.85) / 100) * 100;
          if (limit >= Math.max(it.reserve, 100) && limit <= budget) {
            bids[it.id] = limit;
            budget -= limit;
          }
        }
      }
      if (Object.keys(bids).length) {
        const a = { type: "banking/sealedBid", seat, auction: pend.id, bids } as Action;
        if (usable(ctx, a)) out.push(cand(a, 2, "pending", `sealed bids on ${Object.keys(bids).length} lot(s)`));
      }
      const pass = mine.find((d) => d.action.type === "banking/sealedBid" && Object.keys((d.action as { bids: object }).bids).length === 0);
      if (pass) out.push(cand(pass.action, 1, "pending", "pass on the receiver's auction"));
      break;
    }
  }
  const answers = mine.filter((d) => !/set[A-Z]|Preference/.test(d.action.type));
  if (!out.some((c) => c.kind === "pending") && answers.length) {
    // An unfamiliar decision: take the most conservative-looking answer the Docket offers.
    const safe = answers.find((d) => /pass|decline|reject|withdraw|abstain|no bid/i.test(d.label)) ?? [...answers].sort((a, b) => (a.cost ?? 0) - (b.cost ?? 0))[0]!;
    out.push(cand(safe.action, 1, "pending", `answer ${pend.module}/${pend.kind}`));
  }
  return out;
}

// ------------------------------------------------------------------ Politics

function politics(ctx: Ctx): Candidate[] {
  const out: Candidate[] = [];
  const { state, vstate, view: v, w, p, seat } = ctx;
  const pol = vstate.modules.politics as { agenda?: Motion[] } | undefined;
  if (!pol?.agenda) return out;
  const ed3 = mayoralty(state.config);
  const blockW = w.blockLeader / Math.max(0.1, w.netWorth);
  // Stances, priced: a declared stance moves the odds, and costs −10 with every councillor who votes
  // the other way. Take a side only when the odds it buys are worth more than the favour it costs.
  const T = temperOf(p);
  // Edition 3: in a quarter that ends in a Mayor vote, resentment lands at the sitting just before
  // the vote reads its scores, so a point of favour is worth several times more.
  const ballotSoon = ed3 && (state.clock.quarterOfYear === 4 || pol.agenda.some((m) => m.spec.kind === "noConfidence"));
  const pointCents = ed3 ? pointValueCents(T, false) * (ballotSoon ? 5 : 1) : 300 + 500 * w.influence;
  const stanceItems = items(ctx, "politics/stance");
  for (const m of pol.agenda) {
    if (ed3 && m.spec.kind === "noConfidence") continue; // the political core decides these
    const val = motionValue(vstate, v, m.spec, blockW);
    const affected = ed3 && m.spec.kind === "investigation" && m.spec.target === seat;
    const cur = m.stances[seat] ?? (m.sponsor === seat ? 1 : 0);
    let best: Candidate | null = null;
    const p0 = passWith(vstate, m, seat, cur);
    const c0 = m.stances[seat] === undefined && !(m.sponsor === seat) ? 0 : stanceCost(vstate, m, seat, cur, pointCents, affected);
    for (const want of [1, -1, 0] as const) {
      if (want === cur) continue;
      const it = stanceItems.find((d) => (d.action as { motion: string; stance: number }).motion === m.id && (d.action as { stance: number }).stance === want);
      if (!it) continue;
      const gain = (passWith(vstate, m, seat, want) - p0) * val;
      const net = gain - (stanceCost(vstate, m, seat, want, pointCents, affected) - c0);
      if (net > 300 && (!best || net > best.score)) best = cand(it.action, net, "politics", `${want > 0 ? "support" : want < 0 ? "oppose" : "neutral on"} ${m.spec.kind}: odds worth ${fl(gain)}`);
    }
    if (best) out.push(best);
  }
  // Every magnate, whatever its politics, asks for a variance on a ward it holds outright
  // once the ward is built up to its zoning cap (the late-game route to Blocks and Towers).
  if (ctx.active) {
    let ask: Candidate | null = null;
    for (const d of items(ctx, "politics/table")) {
      const spec = (d.action as { motion: MotionSpec }).motion;
      if (spec.kind !== "zoningVariance" || charterHolder(state, spec.ward) !== seat) continue;
      const cost = d.cost ?? 10000;
      const score = 0.45 * motionSelfImpact(state, v, seat, spec) - cost;
      if (score > MIN_SCORE && v.freeCash > cost && (!ask || score > ask.score)) ask = cand(d.action, score, "politics", `table a zoning variance for ${WARDS[spec.ward - 1]!.name}`);
    }
    if (ask) out.push(ask);
  }
  if (!ctx.active) return out;
  // Edition 3: the political core (the office, the chairs, the telephone, crises), every temper.
  if (ed3) out.push(...politics3(ctx));
  if (p.politics === "none" || p.politics === "self") return out;
  // Lobby the swing councillors on motions that matter (editions 1–2; edition 3 spends through the core).
  const councillors = polR(vstate).councillors;
  if (!ed3 && v.freeCash > 10000) {
    const lobbies = items(ctx, "politics/lobby");
    for (const m of pol.agenda) {
      const val = motionValue(vstate, v, m.spec, blockW) + (m.sponsor === seat ? 5000 : 0);
      if (Math.abs(val) < 5000) continue;
      // The seat's own view: other seats' secret bribes are not in it.
      const views = councillorViews(vstate, m as never);
      const swing = views.filter((x) => !x.vacant && !x.forced && Math.abs(x.mu) < 3).sort((a, b) => Math.abs(a.mu) - Math.abs(b.mu) || cmpStr(a.id, b.id));
      for (const sv of swing) {
        const c = councillors.find((x) => x.id === sv.id);
        if (!c || (c.lobby[seat] ?? 0) >= p.lobbyCapCents) continue;
        const it = lobbies.find((d) => (d.action as { councillor: string }).councillor === sv.id);
        if (!it) continue;
        out.push(cand(it.action, w.influence * Math.abs(val) * 0.15 - (it.cost ?? 5000), "politics", `lobby ${c.name} on ${m.spec.kind}`));
        break;
      }
    }
    // Kingmaker: keep the at-large councillors warm, the friendliest who is not yet won first
    // (the money buys most where it carries a councillor to +30).
    if (p.politics === "kingmaker" && pol.agenda.length === 0) {
      const target = cultivateTarget(vstate, seat, p.lobbyCapCents);
      const it = target && lobbies.find((d) => (d.action as { councillor: string }).councillor === target.id);
      if (it) out.push(cand(it.action, w.influence * 6000 - (it.cost ?? 5000), "politics", `cultivate ${target!.name}`));
    }
  }
  // Table motions (one per quarter).
  const table = items(ctx, "politics/table");
  let best: Candidate | null = null;
  for (const d of table) {
    const spec = (d.action as { motion: MotionSpec }).motion;
    const fit =
      p.politics === "zoning" ? spec.kind === "zoningVariance" || spec.kind === "infrastructure" :
      p.politics === "utility" ? spec.kind === "rateCase" || spec.kind === "franchiseExtension" :
      p.politics === "kingmaker" ? ["rentControl", "compulsoryPurchase", "investigation", "windfallLevy", "rateCut", "zoningVariance", "landTax"].includes(spec.kind) : false;
    if (!fit) continue;
    // Edition 3: Investigations are the core's (into a rival close to the office).
    if (ed3 && spec.kind === "investigation") continue;
    if (p.politics === "utility" && spec.kind === "rateCase" && (spec.changeBp > 1000 && v.quarter % 4 !== 1)) continue;
    const val = motionValue(vstate, v, spec, p.politics === "kingmaker" ? blockW * 1.5 : blockW);
    let score = w.influence * 0.45 * val - (d.cost ?? 10000);
    if (ed3 && score > MIN_SCORE) {
      // Sponsoring declares for it: the favour that costs.
      const probe = { id: "probe", spec, sponsor: seat, bidCents: d.cost ?? 0, tabledQuarter: state.clock.quarter, tabledTurn: state.turn.turnNumber, seq: 0, stances: {}, bribes: [], editorial: 0, editorialBy: null } as unknown as Motion;
      score -= stanceCost(vstate, probe, seat, 1, pointCents, false);
    }
    if (score > MIN_SCORE && (!best || score > best.score)) best = cand(d.action, score, "politics", `table ${spec.kind}`);
  }
  if (best && v.freeCash > (ctx.docket.find((d) => d.action === best!.action)?.cost ?? 0)) out.push(best);
  if (p.politics === "utility") {
    for (const d of items(ctx, "politics/tenderBid")) if ((d.cost ?? 0) <= v.freeCash * 0.5) { out.push(cand(d.action, 3000, "politics", "tender for a franchise")); break; }
  }
  if (p.politics === "kingmaker") for (const d of items(ctx, "politics/requestPardon")) out.push(cand(d.action, 5000, "politics", "ask the Mayor for a pardon"));
  return out;
}

/**
 * The kingmaker's next councillor to cultivate (editions 1–2): the friendliest one not yet won
 * (disposition under +30) whose lobbying is under half the cap. It used to sort ascending and pour
 * money into the least friendly councillor first (docs/MAYORALTY.md §6, bug 8).
 */
export function cultivateTarget(vstate: Readonly<GameState>, seat: SeatId, lobbyCapCents: number): { id: string; name: string } | null {
  const rows = polR(vstate)
    .councillors.filter((c) => !c.vacant && (c.lobby[seat] ?? 0) < lobbyCapCents / 2)
    .map((c) => ({ c, d: disposition(vstate, c as never, seat) }))
    .filter((x) => x.d < 30)
    .sort((a, b) => b.d - a.d || cmpStr(a.c.id, b.c.id));
  return rows[0]?.c ?? null;
}

// ------------------------------------------------------------------ Contracts and court

/** Net value of a draft to `seat` (cents); -Infinity when it is out of character or its risk is unbounded. */
export function draftValue(ctx: Ctx, draft: ContractDraft, proposer: SeatId): number {
  return draftTerms(ctx, draft, proposer).val;
}

/** The chance a note or a loan is repaid in full, by the debtor's public rating (the rest is lost). */
const RATING_REPAY: Record<string, number> = { AAA: 0.995, AA: 0.99, A: 0.98, BBB: 0.96, BB: 0.92, B: 0.85, CCC: 0.7, D: 0.4 };
/** Expected yearly loss on lending, bp, by rating (the Ask-the-table premium, which is its price). */
const lossBpOf = (rating: string) => RATING_PREMIUM_BP[rating] ?? 500;
const ratingOf = (state: Readonly<GameState>, s: SeatId): string => (state.modules.banking?.credit?.[s]?.rating ?? "BBB") as string;

/**
 * The draft clause by clause, as this seat sees it (its own view only: public deeds, ratings, prices,
 * positions it may see). `val` is the net worth to it in cents (−Infinity: it will not sign at any
 * price, for a risk it cannot bound); `gross` is the size of the deal (the sum of the clauses'
 * values either way), which says how near a miss a negative offer is.
 */
export function draftTerms(ctx: Ctx, draft: ContractDraft, proposer: SeatId): { val: number; gross: number } {
  const { seat, view: v, p, state, vstate, w } = ctx;
  let val = 0;
  let gross = 0;
  const no = { val: -Infinity, gross: 0 };
  // How long a standing clause binds: to the contract's expiry, else (open-ended) half again the horizon.
  const quarters = draft.expiryQuarter !== null ? Math.max(1, draft.expiryQuarter - v.quarter + 1) : Math.ceil(v.horizon * 1.5);
  const span = Math.min(1, quarters / Math.max(1, v.horizon));
  const oneRival = v.landingRate > 0 ? 1 / Math.max(1, v.n - 1) : 0;
  for (const cl of draft.clauses) {
    const a = cl.action;
    let c = 0;
    switch (a.kind) {
      case "pay":
        if (a.to === seat) c += a.cents;
        if (a.from === seat) c -= a.cents;
        break;
      case "transfer_deed":
        if (a.from === seat) {
          if (!p.sellsDeeds) return no;
          c -= deedLoss(ctx, a.square, a.to, cashOf(vstate, a.to) + cashTo(draft, a.to));
        }
        if (a.to === seat) c += deedGain(ctx, a.square, v.cash + cashTo(draft, seat));
        break;
      case "transfer_shares": {
        const px = refPriceCents(state, a.ticker);
        if (a.from === seat) c += (a.priceCents - px) * a.qty;
        if (a.to === seat) c += (px - a.priceCents) * a.qty;
        break;
      }
      case "transfer_bonds": {
        // Bonds at their value: the issuer's curve price (a defaulted issue at its recovery).
        const unit = bondUnitValue(vstate, a.bond);
        if (unit === null) {
          if (a.to === seat) return no;
          break;
        }
        if (a.to === seat) c += (unit - a.priceCents) * a.units;
        if (a.from === seat) c += (a.priceCents - unit) * a.units;
        break;
      }
      case "transfer_note": {
        // A note at its expected recovery: what the debtor owes now, times the chance he pays it.
        const pos = vstate.positions[a.position];
        if (!pos) {
          if (a.to === seat) return no; // a note it cannot see is a note it cannot price
          break;
        }
        const rec = (pos.collateral ? 0.97 : RATING_REPAY[ratingOf(vstate, pos.debtor as SeatId)] ?? 0.9) * noteValue(vstate, a.position);
        if (a.to === seat) c += rec - a.priceCents;
        if (a.from === seat) c += a.priceCents - rec;
        break;
      }
      case "loan": {
        if (a.borrower === seat) {
          // A loan to me: worth it if I have a use for the money and the rate beats my bank.
          const myRate = mbpRateBp(ctx);
          const room = borrowRoom(p, v);
          if (room < a.principalCents && v.cash >= 0) return no;
          const spread = (myRate + 200 - a.rateBp) / 10000;
          c += a.principalCents * spread * Math.min(a.termQuarters, v.horizon) / 4 + (v.cash < v.buffer ? 3000 : 0);
          if (draft.collateral.some((x) => x.party === seat && x.asset.kind === "deed") && (!p.sellsDeeds || v.cash >= 0)) return no;
        } else if (a.lender === seat) {
          const lv = loanToMake(ctx, draft, a);
          if (lv === null) return no;
          c += lv;
        }
        break;
      }
      case "rent_share":
        if (a.owner === seat) c -= incomePerQuarter(state, v, a.square, seat) * (a.bp / 10000) * Math.min(quarters, v.horizon) * 1.2;
        if (a.beneficiary === seat) c += incomePerQuarter(state, v, a.square, a.owner) * (a.bp / 10000) * Math.min(quarters, v.horizon) * 0.8;
        break;
      case "rent_waiver":
        // The rent the beneficiary alone would pay on the square while the waiver stands.
        if (a.owner === seat) c -= incomePerQuarter(state, v, a.square, seat) * oneRival * Math.min(quarters, v.horizon) * 1.2;
        if (a.beneficiary === seat) c += incomePerQuarter(state, v, a.square, a.owner) * oneRival * Math.min(quarters, v.horizon) * 0.8;
        break;
      case "restrict":
        if (a.party === seat) c -= restrictCost(ctx, seat, a.what, a.target) * span * 1.2;
        if (a.beneficiary === seat) c += restrictCost(ctx, a.party, a.what, a.target) * span * 0.3;
        break;
      case "vote_with":
        if (a.party === seat) {
          // Its stances follow another seat's: each motion it would have voted its own way, and the
          // favour a stance it did not choose may cost. More when the other is the leader.
          const per = Math.max(10000, voteStake(ctx) * 0.5) + 5 * pointValueCents(temperOf(p), false);
          const items = Array.isArray(a.items) ? Math.min(a.items.length, quarters) : quarters;
          c -= per * items * (a.other === v.leader ? 1 + w.blockLeader : 1);
        }
        if (a.other === seat) c += 2 * pointValueCents(temperOf(p), false) * (Array.isArray(a.items) ? Math.min(a.items.length, quarters) : Math.min(quarters, v.horizon));
        break;
      case "option": {
        const ov = optionValue(ctx, a);
        if (a.holder === seat) c += 0.9 * ov - a.premiumCents;
        if (a.writer === seat) {
          // A call it cannot cover from its own shares has no ceiling; a put is bounded by the strike.
          const held = state.shares.holdings[seat]?.[a.ticker] ?? 0;
          if (a.right === "call" && held < a.qty) return no;
          if (a.right === "put" && a.strikeCents * a.qty > Math.max(0, v.netWorth) * 0.5) return no;
          c += a.premiumCents - 1.1 * ov;
        }
        break;
      }
      case "gentleman":
        // Free text, ambiguous, settled only in court: an obligation it cannot price.
        if (a.party === seat) return no;
        break;
    }
    val += c;
    gross += Math.abs(c);
  }
  // Edition 3: the whole deal is valued on both sides; a party favoured by more than 25% pays half the gap.
  if (mayoralty(state.config)) val -= wholeDealTax(state, draft)[seat] ?? 0;
  // An AI will not sign an unsecured contract with a seat rated below BB (GAME_DESIGN §6.3).
  const r = state.modules.banking?.credit?.[proposer]?.rating;
  if (r && ratingRank(r as never) > ratingRank("BB") && draft.collateral.length === 0) return no;
  return { val, gross };
}

/** A bond unit's value to a buyer: the curve price, or the recovery of a defaulted issue; null if it cannot be read. */
function bondUnitValue(state: Readonly<GameState>, bond: string): number | null {
  try {
    const b = state.bonds?.issues?.[bond];
    if (!b) return null;
    if (b.status === "active") return bondFair(state, bond).dirty;
    if (b.status === "defaulted") return defaultedUnitValue(state, bond).recovery;
    return null;
  } catch {
    return null;
  }
}

/** What an asset pledged to the draft is worth (cents), on the seat's view. */
function pledgeValue(ctx: Ctx, asset: ContractDraft["collateral"][number]["asset"]): number {
  const { vstate } = ctx;
  switch (asset.kind) {
    case "cash":
      return asset.cents;
    case "deed":
      return assessedValue(vstate, asset.square);
    case "shares":
      return refPriceCents(vstate, asset.ticker) * asset.qty * 0.8;
    case "bonds":
      return (bondUnitValue(vstate, asset.bond) ?? 0) * asset.units * 0.9;
  }
}

/**
 * A loan this seat would make: the interest above its hurdle (Bank Rate + the borrower's rating
 * premium + its own lending premium, less for good security), less the expected loss. Null when it
 * cannot spare the money, or the risk is unbounded (an unsecured handshake to a seat rated B or worse).
 */
function loanToMake(ctx: Ctx, draft: ContractDraft, a: Extract<ContractDraft["clauses"][number]["action"], { kind: "loan" }>): number | null {
  const { view: v, p, w, vstate } = ctx;
  if (a.principalCents > v.cash - v.buffer) return null;
  const rating = ratingOf(vstate, a.borrower);
  let pledged = 0;
  for (const i of a.collateral) {
    const x = draft.collateral[i];
    if (x && x.party === a.borrower) pledged += pledgeValue(ctx, x.asset);
  }
  const cover = a.principalCents > 0 ? pledged / a.principalCents : 0;
  if (!draft.registered && ratingRank(rating as never) >= ratingRank("B")) return null;
  const secured = cover >= 1.2 ? -150 : cover >= 0.8 ? -75 : 0;
  const hurdle = v.baseBp + lossBpOf(rating) + secured + p.lenderPremiumBp + Math.round(200 * w.risk);
  const lossBp = lossBpOf(rating) * (cover >= 1 ? 0.2 : cover >= 0.6 ? 0.6 : 1) * (draft.registered ? 1 : 2);
  const outstanding = a.schedule === "annuity" ? 0.55 : 1;
  const years = a.termQuarters / 4;
  return a.principalCents * outstanding * years * ((a.rateBp - hurdle) / 10000) - a.principalCents * outstanding * years * (lossBp / 10000) * 0.5;
}

/**
 * What a restriction costs `party` over the seat's horizon (cents), from the public board: no_build
 * forgoes the development of the wards it covers where `party` holds streets; no_sell ties up a
 * tenth of what it covers; no_bid gives up the chance at the unowned deeds (or shares) it covers.
 */
function restrictCost(ctx: Ctx, party: SeatId, what: "no_build" | "no_sell" | "no_bid", target: { kind: string; square?: number; ward?: number; ticker?: string }): number {
  const { state, view: v } = ctx;
  const inTarget = (sq: number): boolean => {
    const s = BOARD[sq]!;
    if (target.kind === "any") return true;
    if (target.kind === "square") return target.square === sq;
    if (target.kind === "ward") return s.kind === "street" && s.ward === target.ward;
    return false;
  };
  let cost = 0;
  if (target.kind === "ticker" && target.ticker) {
    const t = target.ticker;
    const px = refPriceCents(state, t);
    if (what === "no_sell") cost += 0.1 * px * (state.shares.holdings[party]?.[t] ?? 0);
    if (what === "no_bid") cost += 0.05 * px * (state.shares.outstanding[t] ?? 0);
    return Math.max(cost, 1000);
  }
  for (const wd of WARDS) {
    const streets = wd.streets.filter(inTarget);
    if (!streets.length) continue;
    const mine = streets.filter((sq) => state.lots[sq]!.owner === party).length;
    if (what === "no_build") cost += buildOptionValue(wd.id, v.horizon) * (mine / wd.streets.length);
    if (what === "no_sell") for (const sq of streets) if (state.lots[sq]!.owner === party) cost += 0.1 * assessedValue(state, sq);
    if (what === "no_bid") for (const sq of streets) if (state.lots[sq]!.owner === null) cost += 0.15 * assessedValue(state, sq);
  }
  return Math.max(cost, 1000);
}

/** What the motions before the council are worth to this seat, either way (cents). */
function voteStake(ctx: Ctx): number {
  const { vstate, view: v, w } = ctx;
  const agenda = (vstate.modules.politics as { agenda?: Motion[] } | undefined)?.agenda ?? [];
  let s = 0;
  for (const m of agenda) s += Math.abs(motionValue(vstate, v, m.spec, w.blockLeader / Math.max(0.1, w.netWorth)));
  return s;
}

/** An option's value to its holder (cents, all of `qty`): Black–Scholes at no interest, the seat's equity σ a quarter. */
function optionValue(ctx: Ctx, a: Extract<ContractDraft["clauses"][number]["action"], { kind: "option" }>): number {
  const S = refPriceCents(ctx.vstate, a.ticker);
  const K = a.strikeCents;
  const T = Math.max(0, a.expiryQuarter - ctx.view.quarter);
  const intrinsic = a.right === "call" ? Math.max(0, S - K) : Math.max(0, K - S);
  if (T <= 0 || S <= 0 || K <= 0) return intrinsic * a.qty;
  const sd = Math.max(0.02, equitySigma(ctx.view)) * Math.sqrt(T);
  const d1 = (detLn(S / K) + (sd * sd) / 2) / sd;
  const d2 = d1 - sd;
  const call = S * normCdf(d1) - K * normCdf(d2);
  const put = call - S + K;
  return Math.max(intrinsic, a.right === "call" ? call : put) * a.qty;
}

const cashOf = (state: Readonly<GameState>, seat: SeatId): number => state.ledger.cash[seat] ?? 0;

/** Net cash the draft's pay clauses move to `who`. */
function cashTo(draft: ContractDraft, who: SeatId): number {
  let c = 0;
  for (const cl of draft.clauses) {
    const a = cl.action;
    if (a.kind !== "pay") continue;
    if (a.to === who) c += a.cents;
    if (a.from === who) c -= a.cents;
  }
  return c;
}

/** Share of a new charter holder's cash it puts straight into buildings (the rest is its buffer). */
const BUILD_SPEND = 0.7;

/**
 * What receiving `sq` is worth to this seat: the deed, its income and charter progress
 * (deedValue) and, when it completes a ward, the rent the developed ward will collect from the
 * table (charterRentGain at the whole table's landing rate). `cashAfter` is this seat's cash
 * once the deal has settled (what it can build with).
 */
function deedGain(ctx: Ctx, sq: number, cashAfter: number): number {
  const { state, view: v, seat, w } = ctx;
  const assessed = assessedValue(state, sq);
  const dv = deedValue(state, v, seat, sq, assessed);
  let val = assessed + w.netWorth * dv.nw + w.charter * dv.charter;
  const s = BOARD[sq]!;
  if (dv.completes && s.kind === "street") val += w.netWorth * charterRentGain(state, v, s.ward, seat, cashAfter * BUILD_SPEND) * v.landingRate;
  return val;
}

/**
 * What handing `sq` to `to` costs this seat: the deed, its charter hopes and, when the deed is
 * the last street `to` needs for a ward, the gift of that charter: the rent this seat will pay
 * on the ward once `to` develops it (charterRentGain at one rival's landing rate; `toCash` is
 * `to`'s cash after the deal) plus the leader-blocking term on what `to` gains.
 */
function deedLoss(ctx: Ctx, sq: number, to: SeatId, toCash: number = cashOf(ctx.state, to)): number {
  const { state, view: v, seat, w } = ctx;
  const s = BOARD[sq]!;
  let loss = assessedValue(state, sq) * 1.3;
  if (s.kind === "street") {
    const mine = wardProgress(state, seat, s.ward);
    if (mine.mine > 1 && mine.others.size === 0) loss += buildOptionValue(s.ward, v.horizon) * (mine.mine / mine.total) * w.charter;
    if (mine.mine === mine.total) {
      // Breaking this seat's own charter: the doubled lot rent it collects now and the developed rent to come.
      const held = WARDS[s.ward - 1]!.streets.reduce((a, x) => a + rentOf(state, x, seat, v.rentMult, { level: 0, chartered: true }) * 0.5, 0);
      loss += w.netWorth * v.landingRate * (held * v.horizon + charterRentGain(state, v, s.ward, seat, v.cash * BUILD_SPEND));
    }
    const theirs = wardProgress(state, to, s.ward);
    if (theirs.mine + 1 === theirs.total) {
      const gain = charterRentGain(state, v, s.ward, to, toCash * BUILD_SPEND);
      loss += gain * (v.landingRate / Math.max(1, v.n - 1));
      // Leader-blocking: what `to` gains, weighted more for a richer rival.
      const richer = (v.netWorthBySeat[to] ?? 0) >= v.netWorth;
      loss += (w.blockLeader / Math.max(0.1, w.netWorth)) * buildOptionValue(s.ward, v.horizon) * (richer ? 1.5 : 0.8);
    }
  }
  return loss * (ctx.p.deedPremium ?? 1);
}

/**
 * The seller's reckoning of deedLoss, as this seat estimates it: the seller's own net worth and
 * its public personality's weights (a named rival's; the standard weights otherwise).
 */
function sellerLoss(ctx: Ctx, sq: number, seller: SeatId, buyerCash: number): number {
  const { state, view: v } = ctx;
  const pid = state.config.seats[state.seats.findIndex((x) => x.id === seller)]?.personality;
  const rival = pid ? RIVALS[pid as RivalId] : undefined;
  const p = rival ?? { ...ctx.p, deedPremium: 1, weights: { ...ctx.w, netWorth: 1, charter: 1, blockLeader: 0.3 } };
  const sv: SeatView = { ...v, seat: seller, netWorth: v.netWorthBySeat[seller] ?? 0, cash: cashOf(ctx.vstate, seller) };
  return deedLoss({ ...ctx, seat: seller, p, w: p.weights, view: sv }, sq, ctx.seat, buyerCash);
}

/**
 * Charter deals: buy the one street that stands between this seat and a Ward
 * Charter, or swap it for a street the other side needs. A registered contract
 * of two immediate clauses (pay + transfer_deed), so the Notary enforces it.
 */
function deedDeals(ctx: Ctx): Candidate[] {
  const out: Candidate[] = [];
  const { state, seat, view: v, w, p } = ctx;
  if (!ctx.active || !state.modules.contracts) return out;
  const st = cs(state);
  const recs = Object.values(st.contracts);
  if (recs.some((c) => c.proposer === seat && c.status === "offered")) return out;
  const tried = (sq: number) => recs.some((c) => c.proposer === seat && c.proposedQuarter >= v.quarter - 1 && c.draft.clauses.some((cl) => cl.action.kind === "transfer_deed" && cl.action.square === sq));
  for (const ward of WARDS) {
    const prog = wardProgress(state, seat, ward.id);
    if (prog.mine === 0 || prog.unowned > 0 || prog.mine + 1 !== prog.total) continue;
    const sq = ward.streets.find((x) => state.lots[x]!.owner !== seat)!;
    const lot = state.lots[sq]!;
    const seller = lot.owner as SeatId;
    if (!state.seats.some((x) => x.id === seller && x.status === "active")) continue;
    if (lot.mortgaged || lot.underConstruction || lot.level > 0 || tried(sq)) continue;
    // A Notorious party (Reputation under 20) needs 100% collateral on a registered contract: no plain sale.
    const repOf = (x: SeatId) => (ctx.vstate.modules.politics as { seats?: Record<string, { reputation: number }> } | undefined)?.seats?.[x]?.reputation ?? 50;
    if (repOf(seat) < 20 || repOf(seller) < 20) continue;
    const assessed = assessedValue(state, sq);
    // The customary premium on the assessed value; raised below to what the seller loses.
    const base = roundUp(assessed * (1.5 + 0.3 * w.charter), 1000);
    // A swap: a street of ours that completes one of the seller's wards.
    let give: number | null = null;
    for (const w2 of WARDS) {
      if (w2.id === ward.id) continue;
      const theirs = wardProgress(state, seller, w2.id);
      if (theirs.unowned > 0 || theirs.mine + 1 !== theirs.total) continue;
      const g = w2.streets.find((x) => state.lots[x]!.owner === seat);
      const gl = g !== undefined ? state.lots[g]! : null;
      if (g !== undefined && gl && !gl.mortgaged && !gl.underConstruction && gl.level === 0 && p.sellsDeeds) give = g;
    }
    let price = Math.max(base, roundUp(sellerLoss(ctx, sq, seller, v.cash - base) * 1.05, 1000));
    // Edition 3: a price beyond the ±25% band costs the seller half the gap at signing, so it must
    // clear his loss after that tax: p − (p − A)/2 ≥ need, i.e. p ≥ 2·need − A.
    if (mayoralty(state.config) && price * 3 > assessed * 4) price = roundUp(Math.max(price, 2 * price - assessed), 1000);
    if (give !== null) price = Math.max(0, roundUp(assessed - assessedValue(state, give), 1000));
    const worth = deedGain(ctx, sq, v.cash - price);
    const loss = give !== null ? deedLoss(ctx, give, seller, cashOf(ctx.vstate, seller) + price) : 0;
    const score = worth - price - loss - 1500;
    if (score <= MIN_SCORE) continue;
    if (price > v.cash - v.buffer * 0.5) {
      const f = funding(ctx, price - Math.max(0, v.cash - v.buffer * 0.5), borrowRoom(p, v), { emergency: false, exceptWard: ward.id });
      if (f && !ctx.memo.repaid) out.push(cand(f.action, score * 0.9, "finance", `${f.label} to buy ${BOARD[sq]!.name} for the charter`));
      continue;
    }
    const clauses: ContractDraft["clauses"] = [{ id: "deed", trigger: { kind: "immediately" }, action: { kind: "transfer_deed", from: seller, to: seat, square: sq }, penalty: null, repeat: false, governing: null }];
    if (price > 0) clauses.push({ id: "pay", trigger: { kind: "immediately" }, action: { kind: "pay", from: seat, to: seller, cents: price }, penalty: null, repeat: false, governing: null });
    if (give !== null) clauses.push({ id: "swap", trigger: { kind: "immediately" }, action: { kind: "transfer_deed", from: seat, to: seller, square: give }, penalty: null, repeat: false, governing: null });
    const draft: ContractDraft = { title: give !== null ? `Exchange of deeds: ${BOARD[sq]!.name} for ${BOARD[give]!.name}` : `Sale of ${BOARD[sq]!.name}`, parties: [seat, seller], clauses, collateral: [], registered: true, expiryQuarter: v.quarter + 1, governing: "exact" };
    const a = { type: "contracts/propose", seat, draft } as Action;
    if (usable(ctx, a)) out.push(cand(a, score, "contracts", `${give !== null ? "swap for" : `offer ${fl(price)} for`} ${BOARD[sq]!.name} (charter of ${ward.name})`));
  }
  return out;
}

function contracts(ctx: Ctx): Candidate[] {
  const out: Candidate[] = [];
  const { state, seat, view: v, p } = ctx;
  const st = state.modules.contracts ? cs(state) : null;
  if (!st) return out;
  for (const d of items(ctx, "contracts/sign")) {
    const c = st.contracts[(d.action as { contract: string }).contract];
    if (!c) continue;
    if (c.proposer === seat) continue;
    const { val, gross } = draftTerms(ctx, c.draft, c.proposer);
    if (val > 0) out.push(cand(d.action, val + 500, "contracts", `sign "${c.draft.title}"`));
    else {
      const rej = items(ctx, "contracts/reject").find((x) => (x.action as { contract: string }).contract === c.id);
      if (rej) out.push(cand(rej.action, 300, "contracts", `decline "${c.draft.title}"`));
      // A near miss: counter with the same terms and the cash that makes them worth signing
      // (a counter-offer is a decline plus a new proposal; it goes first, then the decline).
      const counter = Number.isFinite(val) ? counterOffer(ctx, c.draft, c.proposer, val, gross) : null;
      if (counter && rej) out.push(cand(counter.action, 400, "contracts", `counter "${c.draft.title}" asking ${fl(counter.cents)} more`));
    }
  }
  for (const d of items(ctx, "contracts/perform")) if ((d.cost ?? 0) <= Math.max(0, v.cash)) out.push(cand(d.action, 5000, "contracts", "honour a handshake"));
  for (const d of items(ctx, "contracts/goToPapers")) out.push(cand(d.action, 400, "contracts", "publish a broken handshake"));
  for (const d of items(ctx, "contracts/exercise")) out.push(cand(d.action, 2000, "contracts", "exercise an option in the money"));

  // Offer loans to other seats (the Hollis Trust; Dmitri Sol's "tricky" secured ones).
  if (p.lender !== "none" && ctx.active && v.freeCash > 40000) {
    const open = Object.values(st.contracts).some((c) => c.proposer === seat && c.status === "offered");
    if (!open) {
      const targets = state.seats
        .filter((s) => s.id !== seat && s.status === "active")
        .map((s) => ({ id: s.id, cash: ctx.vstate.ledger.cash[s.id] ?? 0, rating: (state.modules.banking?.credit?.[s.id]?.rating ?? "BBB") as string }))
        .filter((t) => t.cash < 40000 && (p.lender === "tricky" || ratingRank(t.rating as never) <= ratingRank("BB")))
        .sort((a, b) => a.cash - b.cash || cmpStr(a.id, b.id));
      const t = targets[0];
      if (t) {
        const principal = roundDown(Math.min(60000, v.freeCash * 0.4), 1000);
        let quote = 800;
        try {
          quote = termLoanQuote(state, t.id as SeatId)?.rateBp ?? 800;
        } catch {
          /* no banking */
        }
        const tricky = p.lender === "tricky";
        const deed = tricky ? state.lots.find((l) => l.owner === t.id && !l.mortgaged && BOARD[l.square]!.kind === "street") : undefined;
        if (principal >= 10000 && (!tricky || deed)) {
          const term = tricky ? 4 : 8;
          const rate = Math.max(200, quote + p.lenderPremiumBp);
          const draft: ContractDraft = {
            title: tricky ? "Bridging facility (secured)" : "Hollis Trust term loan",
            parties: [seat, t.id as SeatId],
            clauses: [
              {
                id: "loan",
                trigger: { kind: "immediately" },
                action: { kind: "loan", lender: seat, borrower: t.id as SeatId, principalCents: principal, rateBp: rate, termQuarters: term, schedule: tricky && !mayoralty(state.config) ? "bullet" : "annuity", collateral: tricky ? [0] : [] },
                penalty: tricky ? { kind: "forfeit", collateral: [0] } : null,
                repeat: false,
                governing: null,
              },
            ],
            collateral: tricky && deed ? [{ party: t.id as SeatId, asset: { kind: "deed", square: deed.square } }] : [],
            registered: true,
            expiryQuarter: v.quarter + term + 1,
            governing: "exact",
          };
          const a = { type: "contracts/propose", seat, draft } as Action;
          if (usable(ctx, a) && !ctx.memo.done.includes("propose")) {
            const exp = ((principal * rate) / 40000) * term * 0.7 - principal * 0.08;
            if (exp > 0) out.push(cand(a, exp, "contracts", `offer ${t.id} ${fl(principal)} at ${(rate / 100).toFixed(2)}%`));
          }
        }
      }
    }
  }
  return out;
}

/** Title prefix of a counter-offer; a counter is never countered again (no haggling loops). */
export const COUNTER_PREFIX = "Counter-offer: ";

/**
 * Counter a two-party offer that misses by a little (at most ƒ200, or 30% of the deal's size): the
 * same clauses with a payment from the proposer for the gap and a margin, in ƒ5 steps, checked to
 * be worth signing to this seat and within the proposer's means (its public cash band).
 */
function counterOffer(ctx: Ctx, draft: ContractDraft, proposer: SeatId, val: number, gross: number): { action: Action; cents: number } | null {
  const { seat, vstate } = ctx;
  if (draft.title.startsWith(COUNTER_PREFIX) || draft.parties.length !== 2 || !draft.parties.includes(proposer)) return null;
  if (ctx.memo.done.includes("propose") || !ctx.active) return null;
  const gap = -val;
  if (gap > Math.max(20000, 0.3 * gross)) return null;
  const means = Math.max(0, vstate.ledger.cash[proposer] ?? 0);
  let cents = roundUp(gap * 1.1 + 1000, 500);
  for (let i = 0; i < 4 && cents <= means; i++, cents = roundUp(cents * 1.25, 500)) {
    const pay: ContractDraft["clauses"][number] = { id: "counter-pay", trigger: { kind: "immediately" }, action: { kind: "pay", from: proposer, to: seat, cents }, penalty: null, repeat: false, governing: null };
    const next: ContractDraft = { ...draft, title: `${COUNTER_PREFIX}${draft.title}`.slice(0, 120), clauses: [...draft.clauses.filter((x) => x.id !== "counter-pay"), pay] };
    if (draftTerms(ctx, next, seat).val <= 0) continue;
    const action = { type: "contracts/propose", seat, draft: next } as Action;
    return usable(ctx, action) ? { action, cents } : null;
  }
  return null;
}

/**
 * Edition 3, "Ask the table": bid a sealed annual rate on another seat's request. The seat sees
 * only its own bid (mask.ts). It bids its hurdle (Bank Rate + a premium for the asker's rating,
 * less for a good pledge, plus its own lending premium), within the floor and the ceiling the
 * rules set, when it can spare the sum.
 */
const RATING_PREMIUM_BP: Record<string, number> = { AAA: 150, AA: 200, A: 250, BBB: 350, BB: 500, B: 700, CCC: 1000, D: 2000 };
function tableBids(ctx: Ctx): Candidate[] {
  const out: Candidate[] = [];
  const { state, vstate, seat, view: v, p, w } = ctx;
  if (!ctx.active || !mayoralty(state.config)) return out;
  const lends = p.lender !== "none" || targetLeverage(p, v) <= 0.3;
  if (!lends) return out;
  for (const r of tableRequests(vstate)) {
    if (r.seat === seat || r.bids.some((b) => b.seat === seat)) continue;
    if (v.cash - r.cents < v.buffer + 10000) continue;
    const rating = (state.modules.banking?.credit?.[r.seat]?.rating ?? "BBB") as string;
    let pledged = 0;
    for (const sq of r.pledge) pledged += assessedValue(state, sq);
    const secured = pledged >= 1.2 * r.cents ? -150 : pledged >= 0.8 * r.cents ? -75 : 0;
    const hurdle = v.baseBp + (RATING_PREMIUM_BP[rating] ?? 500) + secured + p.lenderPremiumBp + Math.round(200 * w.risk);
    const floor = bidFloorBp(state);
    const ceiling = bidCeilingBp(state, r);
    const rateBp = Math.ceil(Math.max(floor, hurdle) / 25) * 25;
    if (rateBp > ceiling) continue;
    const a = { type: "banking/bidLoan", seat, request: r.id, rateBp } as Action;
    if (!usable(ctx, a)) continue;
    // Interest over the term above what the cash would earn idle (nothing), less the risk it carries.
    const lossBp = (RATING_PREMIUM_BP[rating] ?? 500) * (pledged >= r.cents ? 0.3 : 1);
    const ev = ((r.cents * (rateBp - lossBp)) / 10000) * (r.quarters / 4) * 0.5;
    if (ev > MIN_SCORE) out.push(cand(a, w.netWorth * ev, "contracts", `bid ${(rateBp / 100).toFixed(2)}% to lend ${r.seat} ${fl(r.cents)} over ${r.quarters} quarters`));
  }
  return out;
}

function court(ctx: Ctx): Candidate[] {
  const out: Candidate[] = [];
  const { state, seat, view: v, p, w } = ctx;
  const st = state.modules.contracts ? cs(state) : null;
  if (!st) return out;
  for (const d of items(ctx, "contracts/fileSuit")) {
    const a = d.action as { claimCents: number; contract: string | null };
    const cost = d.cost ?? 20000;
    if (cost > v.freeCash) continue;
    const pWin = a.contract ? 0.8 : 0.45;
    const ev = pWin * a.claimCents - cost;
    const score = ev * (0.4 + p.litigation) + w.blockLeader * 0;
    if (score > MIN_SCORE) out.push(cand(d.action, score, "court", `sue for ${fl(a.claimCents)}`));
  }
  for (const k of Object.values(st.cases)) {
    if (k.status !== "open") continue;
    const side = k.plaintiff === seat ? "plaintiff" : k.defendant === seat ? "defendant" : null;
    if (!side) continue;
    for (const o of k.offers) {
      if (o.status !== "open" || o.from === seat) continue;
      const accept = side === "plaintiff" ? o.cents >= (0.6 - 0.2 * (1 - p.litigation)) * k.claimCents : o.cents <= 0.6 * k.claimCents;
      const it = items(ctx, "contracts/answerSettlement").find((d) => (d.action as { offer: string; accept: boolean }).offer === o.id && (d.action as { accept: boolean }).accept === accept);
      if (it) out.push(cand(it.action, 3000, "court", `${accept ? "accept" : "reject"} a settlement of ${fl(o.cents)}`));
    }
    if (side === "defendant" && !k.offers.some((o) => o.from === seat) && p.litigation < 0.8) {
      const it = items(ctx, "contracts/offerSettlement").find((d) => (d.action as { case: string }).case === k.id);
      if (it && (it.action as { cents: number }).cents <= v.freeCash) out.push(cand(it.action, 800, "court", "offer to settle"));
    }
    if (p.litigation >= 0.8 && ctx.active) {
      const hire = items(ctx, "contracts/hireCounsel").find((d) => (d.action as { case: string }).case === k.id);
      if (hire && (hire.cost ?? 0) < v.freeCash * 0.3 && (hire.cost ?? 0) < k.claimCents * 0.3) out.push(cand(hire.action, 1500, "court", "brief better counsel"));
      const cs2 = items(ctx, "contracts/counterSue").find((d) => (d.action as { case: string }).case === k.id);
      if (cs2 && (cs2.cost ?? 0) < v.freeCash * 0.3) out.push(cand(cs2.action, 1200, "court", "counter-sue"));
    }
  }
  // Dmitri Sol's nuisance suits against the leader (once a year).
  if (p.litigation >= 0.9 && ctx.active && v.leader && state.clock.quarterOfYear === 2 && v.freeCash > 50000 && !ctx.memo.done.includes("nuisance")) {
    const open = Object.values(st.cases).some((k) => k.plaintiff === seat && k.defendant === v.leader && k.status === "open");
    if (!open) {
      const a = { type: "contracts/fileSuit", seat, defendant: v.leader, contract: null, clause: null, claimCents: 10000, counsel: "clerk" } as Action;
      if (usable(ctx, a)) out.push(cand(a, 1500, "court", `sue the leader ${v.leader}`));
    }
  }
  return out;
}

// ------------------------------------------------------------------ Odds and ends

function misc(ctx: Ctx): Candidate[] {
  const out: Candidate[] = [];
  const { view: v, p } = ctx;
  if (!ctx.active) return out;
  for (const d of items(ctx, "events/payBail")) if ((d.cost ?? 0) <= v.freeCash * 0.6) out.push(cand(d.action, 4000, "misc", "pay bail"));
  const strikes = [...items(ctx, "events/concedeStrike"), ...items(ctx, "events/hireStrikebreakers")].sort((a, b) => (a.cost ?? 0) - (b.cost ?? 0));
  if (strikes[0] && (strikes[0].cost ?? 0) <= v.freeCash * 0.5) out.push(cand(strikes[0].action, 1500, "misc", "settle a strike"));
  if (p.harbourmaster === "regular") for (const d of items(ctx, "banking/smuggle")) out.push(cand(d.action, 3000, "misc", "run a crate for the Harbourmaster"));
  for (const d of items(ctx, "contracts/withdraw")) {
    void d; // own offers are left on the table; the other side answers on its turn
  }
  return out;
}

// ------------------------------------------------------------------ Choice

function coreAction(ctx: Ctx): Candidate | null {
  const roll = ctx.docket.find((d) => d.action.type === "core/roll");
  if (roll) return cand(roll.action, 0, "pending", "roll");
  const end = ctx.docket.find((d) => d.action.type === "core/endTurn");
  if (end) return cand(end.action, 0, "pending", "close the books");
  return null;
}

/** Softmax over scores with the difficulty's temperature (detExp, so choices replay identically on every JS engine). */
function pick(ctx: Ctx, cands: Candidate[]): Candidate {
  const sorted = [...cands].sort((a, b) => b.score - a.score || cmpStr(actionKey(a.action), actionKey(b.action)));
  const tau = ctx.brain.difficulty.temperature;
  if (tau <= 0 || sorted.length === 1) return sorted[0]!;
  const top = sorted[0]!.score;
  const scale = tau * Math.max(Math.abs(top), MIN_SCORE);
  const ws = sorted.map((c) => detExp((c.score - top) / scale));
  const tot = ws.reduce((a, b) => a + b, 0);
  let r = nextFloat(ctx.rng) * tot;
  for (let i = 0; i < sorted.length; i++) {
    r -= ws[i]!;
    if (r <= 0) return sorted[i]!;
  }
  return sorted[sorted.length - 1]!;
}

export function makeCtx(engine: Engine, state: Readonly<GameState>, seat: SeatId, brain: Brain, memo: SeatMemo): Ctx {
  const vstate = seatState(state, seat);
  return {
    engine,
    state,
    vstate,
    seat,
    brain,
    p: brain.personality,
    w: brain.personality.weights,
    memo,
    view: buildView(engine, state, seat, brain, vstate),
    docket: engine.docket(state as GameState, seat),
    rng: decisionRng(state, seat, memo),
    active: state.turn.active === seat && (state.turn.phase === "desk" || state.turn.phase === "resolve"),
  };
}

/**
 * Choose this seat's next action. Pure: the same (state, seat, brain, memo)
 * always gives the same decision. Returns null when the seat has nothing to do
 * (it is not its turn and nothing is pending on it).
 */
export function decide(engine: Engine, state: Readonly<GameState>, seat: SeatId, brain: Brain, memo: SeatMemo): Decision | null {
  const ctx = makeCtx(engine, state, seat, brain, memo);
  const pend = state.pending.find((x) => x.seats.includes(seat));
  const considered: Candidate[] = [];
  const done = (c: Candidate, kind?: Decision["kind"]): Decision => ({ action: c.action, kind: kind ?? c.kind, score: c.score, reason: c.reason, considered: considered.sort((a, b) => b.score - a.score) });

  const em = emergencies(ctx);
  considered.push(...em);
  if (pend) {
    const resp = respondPending(ctx, pend);
    considered.push(...resp);
    // Financing first (only once or twice per decision, and only on the seat's own turn).
    const fin = resp.filter((c) => c.kind === "finance" && ctx.memo.pendingSide < 2).sort((a, b) => b.score - a.score)[0];
    const emer = em.sort((a, b) => b.score - a.score)[0];
    if (emer && ctx.memo.pendingSide < 4) return done(emer);
    if (fin) return done(fin);
    const ans = resp.filter((c) => c.kind === "pending").sort((a, b) => b.score - a.score || cmpStr(actionKey(a.action), actionKey(b.action)))[0];
    if (ans) return done(ans);
    if (state.pending[0]?.id === pend.id) {
      // Nothing recognisable: any action of that module for this seat.
      const any = ctx.docket.find((d) => ANSWERS.includes(d.action.type) && usable(ctx, d.action));
      if (any) return done(cand(any.action, 0, "pending", `answer ${pend.kind}`), "fallback");
    }
  }
  if (state.pending.length > 0 && !pend) return null;
  if (!ctx.active && state.turn.active !== seat) return null;
  if (em.length) return done(em.sort((a, b) => b.score - a.score)[0]!);

  const core = coreAction(ctx);
  if (ctx.active && ctx.memo.deskActions < MAX_DESK_ACTIONS) {
    const opt: Candidate[] = [];
    opt.push(...deleverage(ctx));
    const { buys, sells } = stockInvestments(ctx);
    opt.push(...sells);
    opt.push(...fundInvestments(ctx, [...buildInvestments(ctx), ...buys, ...bondInvestments(ctx)]));
    opt.push(...politics(ctx));
    opt.push(...contracts(ctx));
    opt.push(...tableBids(ctx));
    opt.push(...deedDeals(ctx));
    opt.push(...court(ctx));
    opt.push(...misc(ctx));
    const viable = opt.filter((c) => c.score > MIN_SCORE && !ctx.memo.done.includes(actionKey(c.action)) && usable(ctx, c.action));
    considered.push(...opt);
    if (viable.length) {
      // A lapse of discipline: the seat simply moves on.
      if (core && chance(ctx.rng, ctx.brain.difficulty.lapseBp)) return done(core, "core");
      // Treasury (deleveraging) comes before new risk.
      const treasury = viable.filter((c) => c.kind === "treasury");
      return done(treasury.length ? pick(ctx, treasury) : pick(ctx, viable));
    }
  }
  if (core) return done(core, "core");
  return null;
}

export { respondPending as _respondPending };
export type { Debt };
