/**
 * Mutation helpers for the events module. Every function takes the draft state
 * and the module context; money moves only through ctx.transfer / ctx.post.
 */
import { BOARD, WARDS, printedRent, square } from "../../core/board";
import type { ModuleContext } from "../../core/module";
import { moneySupply } from "../../core/ledger";
import { getLot, openPosition, removePosition, setLotLevel, addLotBuildSpend, closePosition } from "../../core/tables";
import type { DevLevel, EntityId, GameState, JsonObject, ModuleName, Position, SeatId } from "../../core/types";
import { detPowInt } from "../../math/det";
import { roundHalfEven, type Cents } from "../../math/money";
import { nextInt, type RngState } from "../../math/rng";
import { DECK_SIZE, TIP_CARDS, tipData } from "./cards";
import {
  ASSESSOR_AUDIT_PENALTY_BP,
  ASSESSOR_FLAT,
  ASSESSOR_NET_WORTH_BP,
  BAIL,
  BAIL_SERIOUS,
  BREAK_IN_BP_PER_POINT,
  CRIME_MAX,
  CRIME_MIN,
  CRIME_START,
  CYCLE_RENT_MULT,
  DIRECTORS_OFFICERS_PREMIUM,
  DISASTER_BASE_BP,
  DISASTER_PER_BLIGHTED_WARD_BP,
  DURATION,
  EDITIONS_KEPT,
  EFFECTS_KEPT_QUARTERS,
  FIRE_PAYOUT_BP,
  FIRE_PREMIUM_BP,
  FLOOD_LOSS_BP,
  FLOOD_RENT_MULT_BP,
  FLOOD_WARDS,
  GAOL_MAX_TURNS,
  GAOL_SQUARE,
  GRIEVING_PUBLIC_MOOD,
  GRIEVING_PUBLIC_QUARTERS,
  HARBOUR_FIRE_HSL_BP,
  HARBOUR_FIRE_LOSS_BP,
  HARBOUR_FIRE_WARDS,
  INDICTMENT_TURNS,
  INFIRMARY_BILL,
  INFLUENZA_BILL,
  INFLUENZA_MOOD,
  LUXURY_LEVY_FLAT,
  LUXURY_LEVY_PER_TOWER,
  MIN_PREMIUM,
  MODERN_MORTGAGE_RENT_FACTOR,
  MUTUAL_AID_PREMIUM,
  POLICE_PAYOFF_BREAK_IN_BP,
  POLICE_CRIME_FLOOR,
  RENT_GUARANTEE_PAYOUT_BP,
  RENT_GUARANTEE_PREMIUM_BP,
  RENT_POLICY_MULT,
  RIOT_MOOD_THRESHOLD,
  STRIKE_BURDEN_THRESHOLD,
  STRIKE_MOOD,
  STRIKE_OUTAGE_BP,
  STRIKE_SLOPE_BP_PER_MILLI,
  TIP_PGZ_CONTROL_BONUS_BP,
  TIP_RAID_CRASH_BP,
  TIP_TRUE_BP,
  TIP_TRUE_HARBOURMASTER_BP,
  TIP_TRUE_SPECULATOR_BP,
  WAGE_INDEX,
} from "./constants";
import type { DisasterKind, LossCause } from "./actions";
import {
  anySeatShort,
  baseRateBp,
  blightedWards,
  charterOwner,
  controls,
  cyclePhase,
  gentrifiedWards,
  harbourmasterWards,
  listedTickers,
  policeBudgetCrimeDelta,
  publicMood,
  shareRefCents,
  stirredStrikeBp,
  towersInWard,
  towersOwnedBy,
  undeclaredFlows,
  upkeepSkippedLastQuarter,
  wardLviMillis,
} from "./external";
import { deliver, present, tryDispatch } from "./bridge";
import { absRound, collectsRent as collectsRentQ, effectiveRentPolicy, findPolicy, isWardOnStrike, modifierActive, strikeActive, wardsOnStrike } from "./queries";
import { inAuction, streetRent } from "../property/calc";
import { mayoralty } from "../../core/edition";
import type {
  Condition,
  ConditionKind,
  DeckName,
  Effect,
  EventsState,
  GaolOffence,
  InsurancePolicy,
  Modifier,
  PolicyKind,
  SeatEvents,
  TipCard,
  TipSource,
} from "./state";

// ------------------------------------------------------------------ Basics

export function ev(st: GameState): EventsState {
  return st.modules.events;
}

export function newSeatEvents(): SeatEvents {
  return {
    conditions: [],
    gaol: null,
    infirmary: null,
    tips: [],
    notes: [],
    lastPardonYear: null,
    policePayoffThroughQuarter: null,
    assessorPreference: "ask",
  };
}

export function rec(st: GameState, seat: SeatId): SeatEvents {
  const e = ev(st);
  let r = e.seats[seat];
  if (!r) {
    r = newSeatEvents();
    e.seats[seat] = r;
  }
  return r;
}

export function isSeat(st: Readonly<GameState>, id: EntityId | null): id is SeatId {
  return id !== null && st.seats.some((s) => s.id === id);
}

export function activeSeatIds(st: Readonly<GameState>): SeatId[] {
  return st.seats.filter((s) => s.status === "active").map((s) => s.id);
}

function stream(ctx: ModuleContext): RngState {
  return ctx.rng("events");
}

/** True with probability bp / 10000 (events stream). Always draws exactly one number. */
export function chance(ctx: ModuleContext, bp: number): boolean {
  const r = nextInt(stream(ctx), 1, 10000);
  return r <= bp;
}

export function pick<T>(ctx: ModuleContext, xs: readonly T[]): T | null {
  if (xs.length === 0) return null;
  return xs[nextInt(stream(ctx), 0, xs.length - 1)]!;
}

export function headline(st: GameState, text: string): void {
  const h = ev(st).headlines;
  h.push(text);
  if (h.length > 60) h.splice(0, h.length - 60);
}

/**
 * Publish a one-shot request for another module (see Effect in state.ts). It is
 * recorded in the outbox and, when due, delivered to the owner's internal action
 * if that module is present (bridge.ts).
 */
export function publish(
  st: GameState,
  ctx: ModuleContext,
  target: ModuleName,
  kind: string,
  data: JsonObject,
  source: string,
  privateTo: SeatId | null = null,
  secret = false,
): Effect {
  const e = ev(st);
  e.effectSeq += 1;
  const at = target === "bourse" && kind === "priceShock" && typeof data.atQuarter === "number" ? data.atQuarter : null;
  const dueQuarter = at !== null && at > st.clock.quarter ? at : null;
  // A secret effect with no later due date is held until this quarter's end begins,
  // so nothing another module does with it (events, state) can reveal it in play.
  const dueAtQuarterEnd = secret && dueQuarter === null && st.turn.phase !== "quarterEnd" ? st.clock.quarter : null;
  const effect: Effect = {
    seq: e.effectSeq,
    target,
    kind,
    data,
    source,
    quarter: st.clock.quarter,
    turn: st.turn.turnNumber,
    privateTo,
    dueQuarter,
    dueAtQuarterEnd,
    secret,
    delivered: false,
    deliveryError: null,
  };
  e.effects.push(effect);
  const now = dueQuarter === null && dueAtQuarterEnd === null;
  if (now) deliver(ctx, effect);
  // A held secret effect is announced only when it is delivered (deliverDue).
  if (!secret || now) ctx.emit({ type: "events/effect", effect: { ...effect } });
  return effect;
}

/**
 * Deliver held effects whose time has come: at each turn start those due this
 * quarter (dueQuarter); at the start of the quarter-end pipeline also those held
 * for it (dueAtQuarterEnd). A secret effect is announced only now.
 */
export function deliverDue(st: GameState, ctx: ModuleContext, atQuarterEnd = false): void {
  const q = st.clock.quarter;
  for (const e of ev(st).effects) {
    if (e.delivered) continue;
    const due = (e.dueQuarter !== null && e.dueQuarter <= q) || (atQuarterEnd && e.dueAtQuarterEnd !== null && e.dueAtQuarterEnd <= q);
    if (!due) continue;
    e.dueQuarter = null;
    e.dueAtQuarterEnd = null;
    deliver(ctx, e);
    if (e.secret) ctx.emit({ type: "events/effect", effect: { ...e } });
  }
}

/** Keep the reader mirrors (conditions[seat], inGaol[seat]) in sync and tell politics about Gaol / Broken Fingers. */
export function syncMirrors(st: GameState, ctx: ModuleContext): void {
  const e = ev(st);
  for (const s of st.seats) {
    const r = rec(st, s.id);
    const kinds = r.conditions.map((c) => c.kind);
    const prev = e.conditions[s.id] ?? [];
    const gaol = r.gaol !== null;
    const wasGaol = e.inGaol[s.id] === true;
    const fingers = kinds.includes("brokenFingers");
    const hadFingers = prev.includes("brokenFingers");
    e.conditions[s.id] = kinds;
    e.inGaol[s.id] = gaol;
    if (gaol !== wasGaol) tryDispatch(ctx, { type: "politics/setFlag", seat: s.id, flag: "frozen", on: gaol });
    if (fingers !== hadFingers) tryDispatch(ctx, { type: "politics/setFlag", seat: s.id, flag: "noTabling", on: fingers });
  }
}

export const priceShock = (st: GameState, ctx: ModuleContext, ticker: string, pctBp: number, source: string, extra: JsonObject = {}) =>
  publish(st, ctx, "bourse", "priceShock", { ticker, pctBp, ...extra }, source);
export const moodShift = (st: GameState, ctx: ModuleContext, delta: number, source: string) =>
  publish(st, ctx, "politics", "mood", { delta }, source);
export const reputationShift = (st: GameState, ctx: ModuleContext, seat: SeatId, delta: number, source: string) =>
  publish(st, ctx, "politics", "reputation", { seat, delta }, source);
export const scandalShift = (st: GameState, ctx: ModuleContext, seat: SeatId, delta: number, source: string) =>
  publish(st, ctx, "politics", "scandal", { seat, delta }, source);

// ------------------------------------------------------------------ Net worth (needs every module)

type NetWorthFn = (entity: EntityId) => Cents;

/**
 * Full net worth via the core's `ctx.netWorth(entity)` (every registered
 * module's contribution, ECONOMY_MATH §11) when the property and bourse modules
 * are registered to price deeds and shares. Otherwise (isolated tests) an estimate
 * built from the shared tables: cash + deeds at assessed value ((list + build
 * spend) × LVI, ECONOMY_MATH §10.3/§11) + shares at the Bourse's reference price
 * P_ref + positions at principal (creditor +, debtor −).
 */
export function netWorthOf(st: GameState, ctx: ModuleContext, entity: EntityId): Cents {
  const c = ctx as unknown as { netWorth?: NetWorthFn; hasModule?: (n: string) => boolean };
  if (typeof c.netWorth === "function" && c.hasModule?.("property") && c.hasModule("bourse")) return c.netWorth(entity);
  return estimateNetWorth(st, entity);
}

export function estimateNetWorth(st: Readonly<GameState>, entity: EntityId): Cents {
  let nw = st.ledger.cash[entity] ?? 0;
  for (const l of st.lots) {
    if (l.owner !== entity) continue;
    const s = square(l.square);
    if (s.kind === "street") nw += roundHalfEven(((s.price + l.buildSpend) * wardLviMillis(st, s.ward)) / 1000);
    else if (s.kind === "tram" || s.kind === "utility") nw += s.price + l.buildSpend;
  }
  const book = st.shares.holdings[entity] ?? {};
  for (const t of Object.keys(book)) {
    const q = book[t] ?? 0;
    if (q > 0) nw += roundHalfEven(shareRefCents(st, t) * q);
  }
  for (const id of Object.keys(st.positions)) {
    const p = st.positions[id]!;
    if (p.status !== "open") continue;
    if (p.creditor === entity) nw += p.principal;
    if (p.debtor === entity) nw -= p.principal;
  }
  return nw;
}

// ------------------------------------------------------------------ Decks (§17)

export function shuffleInPlace(rng: RngState, xs: number[]): void {
  for (let i = xs.length - 1; i > 0; i--) {
    const j = nextInt(rng, 0, i);
    const t = xs[i]!;
    xs[i] = xs[j]!;
    xs[j] = t;
  }
}

export function freshDeck(rng: RngState, deck: DeckName) {
  const draw = Array.from({ length: DECK_SIZE[deck] }, (_, i) => i + 1);
  shuffleInPlace(rng, draw);
  return { draw, discard: [] as number[], shuffles: 1 };
}

/** Take the top card; reshuffles the discard pile (cards stream) when the draw pile is empty. */
export function drawFrom(st: GameState, ctx: ModuleContext, deck: DeckName): number {
  const d = ev(st).decks[deck];
  if (d.draw.length === 0) {
    d.draw = d.discard.length ? d.discard : Array.from({ length: DECK_SIZE[deck] }, (_, i) => i + 1);
    d.discard = [];
    shuffleInPlace(ctx.rng("cards"), d.draw);
    d.shuffles += 1;
    ctx.emit({ type: "events/deckShuffled", deck, cards: d.draw.length });
  }
  return d.draw.shift()!;
}

export function discardCard(st: GameState, deck: DeckName, n: number): void {
  ev(st).decks[deck].discard.push(n);
}

// ------------------------------------------------------------------ Conditions (§8.1)

export function addCondition(
  st: GameState,
  ctx: ModuleContext,
  seat: SeatId,
  kind: ConditionKind,
  source: string,
  duration: number | null = null,
): Condition {
  const r = rec(st, seat);
  const def = DURATION[kind];
  const n = duration ?? def.n;
  const existing = r.conditions.find((c) => c.kind === kind);
  if (existing) {
    if (existing.unit !== "open") existing.remaining = Math.max(existing.remaining, n);
    existing.appliedTurn = st.turn.turnNumber;
    existing.freshAtQuarterEnd = st.turn.phase === "quarterEnd";
    return existing;
  }
  const c: Condition = {
    id: ctx.nextId("EC"),
    kind,
    unit: def.unit,
    remaining: def.unit === "open" ? 0 : n,
    appliedTurn: st.turn.turnNumber,
    appliedQuarter: st.clock.quarter,
    freshAtQuarterEnd: st.turn.phase === "quarterEnd",
    source,
  };
  r.conditions.push(c);
  ctx.emit({ type: "events/conditionAdded", seat, condition: { ...c } });
  return c;
}

/** Remove a condition (and its side state: leaving the Infirmary when Injured ends). */
export function removeCondition(st: GameState, ctx: ModuleContext, seat: SeatId, kind: ConditionKind, reason: string): boolean {
  const r = rec(st, seat);
  const i = r.conditions.findIndex((c) => c.kind === kind);
  if (i < 0) return false;
  r.conditions.splice(i, 1);
  ctx.emit({ type: "events/conditionRemoved", seat, kind, reason });
  if (kind === "injured" && r.infirmary) {
    r.infirmary = null;
    ctx.emit({ type: "events/infirmaryDischarged", seat });
  }
  return true;
}

/** Close of business, 'conditions' step: turn-counted conditions and Gaol time tick down. */
export function tickTurnConditions(st: GameState, ctx: ModuleContext, seat: SeatId): void {
  const r = rec(st, seat);
  const now = st.turn.turnNumber;
  for (const c of [...r.conditions]) {
    if (c.unit !== "turns" || c.appliedTurn === now) continue;
    c.remaining -= 1;
    if (c.remaining <= 0) removeCondition(st, ctx, seat, c.kind, "expired");
  }
  const g = r.gaol;
  if (g && g.enteredTurn !== now) {
    g.turnsServed += 1;
    if (g.turnsServed >= g.maxTurns) releaseFromGaol(st, ctx, seat, "served", g.bail, true);
  }
}

/** Quarter end: quarter-counted conditions and city conditions tick down. */
export function tickQuarterConditions(st: GameState, ctx: ModuleContext): void {
  for (const s of st.seats) {
    const r = rec(st, s.id);
    for (const c of [...r.conditions]) {
      if (c.unit !== "quarters") continue;
      if (c.freshAtQuarterEnd) {
        c.freshAtQuarterEnd = false;
        continue;
      }
      c.remaining -= 1;
      if (c.remaining <= 0) removeCondition(st, ctx, s.id, c.kind, "expired");
    }
  }
  const e = ev(st);
  for (const c of [...e.cityConditions]) {
    if (c.freshAtQuarterEnd) {
      c.freshAtQuarterEnd = false;
      continue;
    }
    c.remaining -= 1;
    if (c.remaining <= 0) {
      e.cityConditions.splice(e.cityConditions.indexOf(c), 1);
      ctx.emit({ type: "events/cityCondition", kind: c.kind, active: false });
    }
  }
}

export function grievingPublic(st: GameState, ctx: ModuleContext, source: string, lowerMood = true): void {
  const e = ev(st);
  const c = e.cityConditions.find((x) => x.kind === "grievingPublic");
  if (c) {
    c.remaining = Math.max(c.remaining, GRIEVING_PUBLIC_QUARTERS);
    c.freshAtQuarterEnd = st.turn.phase === "quarterEnd";
    c.appliedQuarter = st.clock.quarter;
  } else {
    e.cityConditions.push({
      kind: "grievingPublic",
      remaining: GRIEVING_PUBLIC_QUARTERS,
      appliedQuarter: st.clock.quarter,
      freshAtQuarterEnd: st.turn.phase === "quarterEnd",
      source,
    });
    ctx.emit({ type: "events/cityCondition", kind: "grievingPublic", active: true });
  }
  if (lowerMood) moodShift(st, ctx, GRIEVING_PUBLIC_MOOD, source);
  headline(st, "A grieving public mourns the dead.");
}

// ------------------------------------------------------------------ Gaol (§8.2)

export function bailFor(offence: GaolOffence): Cents {
  return offence === "contempt" || offence === "smuggling" ? BAIL_SERIOUS : BAIL;
}

export function sendToGaol(st: GameState, ctx: ModuleContext, seat: SeatId, offence: GaolOffence): void {
  const r = rec(st, seat);
  if (r.gaol) return;
  const bail = bailFor(offence);
  const maxTurns = offence === "indictment" ? INDICTMENT_TURNS : GAOL_MAX_TURNS;
  ctx.moveTo(seat, GAOL_SQUARE, { collectStipend: false, land: false });
  r.gaol = {
    offence,
    bail,
    enteredTurn: st.turn.turnNumber,
    enteredQuarter: st.clock.quarter,
    turnsServed: 0,
    maxTurns,
    attempts: 0,
    lastAppealTurn: null,
  };
  addCondition(st, ctx, seat, "inGaol", offence);
  // A seat sent to the Gaol on its own turn gets no further roll (not even from doubles).
  if (st.turn.active === seat && st.status === "playing") ctx.forfeitRoll(seat);
  ctx.emit({ type: "events/gaolEntered", seat, offence, bail, maxTurns });
  headline(st, `${seatName(st, seat)} is taken to the Debtors' Gaol (${offence}).`);
}

/** Release; `bail` is charged (an obligation when serving time, else voluntary). */
export function releaseFromGaol(st: GameState, ctx: ModuleContext, seat: SeatId, reason: string, bail: Cents, obligation: boolean): void {
  const r = rec(st, seat);
  if (!r.gaol) return;
  if (bail > 0) ctx.transfer(seat, "EXCHEQUER", bail, "events:bail", { allowNegative: obligation, ref: String(GAOL_SQUARE) });
  r.gaol = null;
  const i = r.conditions.findIndex((c) => c.kind === "inGaol");
  if (i >= 0) {
    r.conditions.splice(i, 1);
    ctx.emit({ type: "events/conditionRemoved", seat, kind: "inGaol", reason });
  }
  ctx.emit({ type: "events/gaolReleased", seat, reason, bailPaid: bail });
}

export function seatName(st: Readonly<GameState>, seat: SeatId): string {
  return st.seats.find((s) => s.id === seat)?.name ?? seat;
}

// ------------------------------------------------------------------ Infirmary (§8.3)

export function sendToInfirmary(st: GameState, ctx: ModuleContext, seat: SeatId, cause: string): void {
  const r = rec(st, seat);
  if (r.infirmary) return;
  const insured = findPolicy(st, seat, "mutualAid") !== null;
  const bill = insured ? 0 : INFIRMARY_BILL;
  if (bill > 0) ctx.transfer(seat, "ECONOMY", bill, "events:infirmary", { allowNegative: true });
  r.infirmary = { cause, enteredTurn: st.turn.turnNumber, bill, flowersFrom: [] };
  addCondition(st, ctx, seat, "injured", `infirmary:${cause}`);
  ctx.emit({ type: "events/infirmaryAdmitted", seat, cause, bill });
  headline(st, `${seatName(st, seat)} is taken to St. Brigid's Infirmary.`);
}

// ------------------------------------------------------------------ Insurance (§11.5)

/** Building value of a street: development levels × the ward's build cost (the rebuild basis). */
export function buildingValue(st: Readonly<GameState>, sq: number): Cents {
  const s = square(sq);
  if (s.kind !== "street") return 0;
  return (st.lots[sq]?.level ?? 0) * s.buildCost;
}

function crimeAt(st: Readonly<GameState>, ward: number): number {
  return st.modules.events.crime[ward - 1] ?? CRIME_START[ward - 1] ?? 0;
}

/** Fire & Casualty premium: 1% of building value × (1 + crime/10). */
export function firePremium(st: Readonly<GameState>, sq: number): Cents {
  const s = square(sq);
  if (s.kind !== "street") return 0;
  const bv = buildingValue(st, sq);
  const raw = (bv * FIRE_PREMIUM_BP * (10 + crimeAt(st, s.ward))) / (10000 * 10);
  return Math.max(MIN_PREMIUM, roundHalfEven(raw));
}

/**
 * Expected rent per quarter from a street for its holder (the basis of the Rent
 * Guarantee premium and of a break-in's "one round's rent"): printed rent ×
 * crime factor × expected rival landings per quarter, 16/40 × (n − 1)/n
 * (ECONOMY_MATH §10.2).
 */
export function expectedQuarterRent(st: Readonly<GameState>, sq: number): number {
  const s = square(sq);
  const lot = st.lots[sq];
  if (s.kind !== "street" || !lot || lot.owner === null) return 0;
  const chartered = charterOwner(st, s.ward) === lot.owner;
  // A mortgaged deed earns no rent under the classic rule and half under the modern one.
  const mortgageFactor = !lot.mortgaged ? 1 : st.config.rules.mortgageRule === "classic" ? 0 : MODERN_MORTGAGE_RENT_FACTOR;
  const rent = printedRent(sq, lot.level as DevLevel, chartered) * mortgageFactor;
  const crimeFactor = 1 - crimeAt(st, s.ward) * 0.02;
  const n = Math.max(2, st.seats.filter((x) => x.status === "active").length);
  return (rent * crimeFactor * 16 * (n - 1)) / (40 * n);
}

export function wardRentEstimate(st: Readonly<GameState>, seat: SeatId, ward: number): number {
  const w = WARDS[ward - 1];
  if (!w) return 0;
  let t = 0;
  for (const sq of w.streets) if (st.lots[sq]?.owner === seat) t += expectedQuarterRent(st, sq);
  return t;
}

export function rentGuaranteePremium(st: Readonly<GameState>, seat: SeatId, ward: number): Cents {
  return Math.max(MIN_PREMIUM, roundHalfEven((wardRentEstimate(st, seat, ward) * RENT_GUARANTEE_PREMIUM_BP) / 10000));
}

export function premiumFor(st: Readonly<GameState>, seat: SeatId, kind: PolicyKind, target: number | null): Cents {
  switch (kind) {
    case "fire":
      return target === null ? 0 : firePremium(st, target);
    case "rentGuarantee":
      return target === null ? 0 : rentGuaranteePremium(st, seat, target);
    case "mutualAid":
      return MUTUAL_AID_PREMIUM;
    case "directorsOfficers":
      return DIRECTORS_OFFICERS_PREMIUM;
  }
}

/** Whether the seat still has something to insure under a policy (null = eligible, else the reason). */
export function insurableReason(st: Readonly<GameState>, seat: SeatId, kind: PolicyKind, target: number | null): string | null {
  if (kind === "fire") {
    if (target === null || !Number.isInteger(target) || target < 0 || target >= BOARD.length) return "Name a street to insure";
    const s = square(target);
    if (s.kind !== "street") return `${s.name} is not a street`;
    if (st.lots[target]?.owner !== seat) return `You do not hold ${s.name}`;
    if ((st.lots[target]?.level ?? 0) < 1) return `${s.name} has no building to insure`;
    return null;
  }
  if (kind === "rentGuarantee") {
    if (target === null || !Number.isInteger(target) || target < 1 || target > 8) return "Name a ward to insure";
    const w = WARDS[target - 1]!;
    if (!w.streets.some((sq) => st.lots[sq]?.owner === seat)) return `You hold no street in ${w.name}`;
    return null;
  }
  return target === null ? null : "This policy covers the seat, not a property";
}

export function buyPolicy(st: GameState, ctx: ModuleContext, seat: SeatId, kind: PolicyKind, target: number | null): InsurancePolicy {
  const premium = premiumFor(st, seat, kind, target);
  ctx.transfer(seat, "ECONOMY", premium, "events:premium");
  const policy: InsurancePolicy = {
    id: ctx.nextId("INS"),
    kind,
    seat,
    square: kind === "fire" ? target : null,
    ward: kind === "rentGuarantee" ? target : null,
    premium,
    insuredLevels: kind === "fire" && target !== null ? (st.lots[target]?.level ?? 0) : null,
    startedQuarter: st.clock.quarter,
    paidThroughQuarter: st.clock.quarter,
  };
  ev(st).policies.push(policy);
  ctx.emit({ type: "events/insurance", what: "bought", policy: { ...policy } });
  return policy;
}

export function dropPolicy(st: GameState, ctx: ModuleContext, policyId: string, what: "lapsed" | "cancelled"): void {
  const e = ev(st);
  const i = e.policies.findIndex((p) => p.id === policyId);
  if (i < 0) return;
  const [p] = e.policies.splice(i, 1);
  ctx.emit({ type: "events/insurance", what, policy: { ...p! } });
}

/** Quarter end: renew every policy for the next quarter, or let it lapse. */
export function renewPolicies(st: GameState, ctx: ModuleContext): void {
  for (const p of [...ev(st).policies]) {
    const seatActive = st.seats.find((s) => s.id === p.seat)?.status === "active";
    const target = p.kind === "fire" ? p.square : p.kind === "rentGuarantee" ? p.ward : null;
    if (!seatActive || insurableReason(st, p.seat, p.kind, target) !== null) {
      dropPolicy(st, ctx, p.id, "lapsed");
      continue;
    }
    const premium = premiumFor(st, p.seat, p.kind, target);
    if ((st.ledger.cash[p.seat] ?? 0) < premium) {
      dropPolicy(st, ctx, p.id, "lapsed");
      continue;
    }
    ctx.transfer(p.seat, "ECONOMY", premium, "events:premium", { ref: p.id });
    p.premium = premium;
    if (p.kind === "fire" && p.square !== null) p.insuredLevels = st.lots[p.square]?.level ?? 0;
    p.paidThroughQuarter = st.clock.quarter + 1;
    ctx.emit({ type: "events/insurance", what: "renewed", policy: { ...p } });
  }
}

/** Fire & Casualty claim: 80% of the rebuild cost of the lost levels. Returns cents paid. */
export function fireClaim(
  st: GameState,
  ctx: ModuleContext,
  seat: SeatId,
  sq: number,
  levelsLost: number,
  cause: LossCause,
  complained: boolean,
): Cents {
  if (levelsLost <= 0) return 0;
  const policy = findPolicy(st, seat, "fire", sq);
  if (!policy) return 0;
  if (cause === "arson" && complained) return 0; // criminal association exclusion (§7.2)
  // The ladder is visible rungs ahead, so arson is covered only by a policy already in
  // force before this quarter (no buying cover for a fire you can see coming).
  if (cause === "arson" && policy.startedQuarter >= st.clock.quarter) return 0;
  const s = square(sq);
  if (s.kind !== "street") return 0;
  // Cover is limited to the levels the premium was rated on (the sum insured).
  const covered = Math.min(levelsLost, policy.insuredLevels ?? levelsLost);
  if (covered <= 0) return 0;
  const cents = roundHalfEven((covered * s.buildCost * FIRE_PAYOUT_BP) / 10000);
  ctx.transfer("ECONOMY", seat, cents, "events:claim", { ref: policy.id });
  ctx.emit({ type: "events/insurancePaid", seat, policyId: policy.id, cents, cause });
  return cents;
}

/**
 * A rival landed on `sq` while its ward is On Strike: the tenants paid nothing, so a
 * Rent Guarantee holder claims half the rent property would otherwise have charged
 * (property's own rent formula with the strike masked out). Nothing else reports
 * strike losses to the insurer; if property ever dispatches 'events/rentLost' for
 * strikes itself, drop this hook. Returns cents paid.
 */
export function strikeLandingClaim(st: GameState, ctx: ModuleContext, lander: SeatId, sq: number): Cents {
  const s = square(sq);
  if (s.kind !== "street" || !isWardOnStrike(st, s.ward) || !present(st, "property")) return 0;
  const owner = st.lots[sq]?.owner ?? null;
  if (!isSeat(st, owner) || owner === lander) return 0;
  if (!activeSeatIds(st).includes(owner) || !activeSeatIds(st).includes(lander)) return 0;
  if (!findPolicy(st, owner, "rentGuarantee", s.ward) || !collectsRentQ(st, owner)) return 0;
  if (inAuction(st, sq)) return 0; // property charges no rent on a lot under the hammer
  const view = { ...st, modules: { ...st.modules, events: { ...ev(st), strikes: [] } } } as GameState;
  const lost = streetRent(view, sq).cents;
  return rentGuaranteeClaim(st, ctx, owner, s.ward, lost, "strike");
}

/** Rent Guarantee: 50% of rent lost to a strike or a break-in. Returns cents paid. */
export function rentGuaranteeClaim(st: GameState, ctx: ModuleContext, seat: SeatId, ward: number, lost: Cents, cause: string): Cents {
  if (lost <= 0) return 0;
  const policy = findPolicy(st, seat, "rentGuarantee", ward);
  if (!policy) return 0;
  const cents = roundHalfEven((lost * RENT_GUARANTEE_PAYOUT_BP) / 10000);
  ctx.transfer("ECONOMY", seat, cents, "events:claim", { ref: policy.id });
  ctx.emit({ type: "events/insurancePaid", seat, policyId: policy.id, cents, cause });
  return cents;
}

// ------------------------------------------------------------------ Buildings

/** Knock `levels` development levels off a street (min Lot); pays any fire claim. Returns levels lost. */
export function damageBuilding(
  st: GameState,
  ctx: ModuleContext,
  sq: number,
  levels: number,
  cause: LossCause,
  complained = false,
): number {
  const s = square(sq);
  if (s.kind !== "street") return 0;
  const lot = getLot(st, sq);
  const from = lot.level;
  if (from <= 0 || levels <= 0) return 0;
  // Property owns development (scaffolding, build spend): let it knock the levels off when it is present.
  const viaProperty = present(st, "property") && tryDispatch(ctx, { type: "property/destroyLevels", square: sq, levels: Math.min(levels, 4) }) === null;
  if (!viaProperty) {
    const to = Math.max(0, from - levels) as DevLevel;
    setLotLevel(st, sq, to);
    const spendCut = Math.min(lot.buildSpend, (from - to) * s.buildCost);
    if (spendCut > 0) addLotBuildSpend(st, sq, -spendCut);
  }
  const to = getLot(st, sq).level;
  const lost = Math.max(0, from - to);
  if (lost <= 0) return 0;
  const owner = lot.owner;
  let insured = false;
  if (isSeat(st, owner)) insured = fireClaim(st, ctx, owner, sq, lost, cause, complained) > 0;
  ctx.emit({ type: "events/buildingDamaged", square: sq, owner, from, to, cause, insured });
  // Edition 3 (docs/MAYORALTY.md §4.2): disasters and riots are on the record for the Relief Bill.
  if (mayoralty(st.config) && isSeat(st, owner) && cause !== "arson")
    tryDispatch(ctx, { type: "politics/reportLoss", square: sq, owner, levels: lost, cause, insured });
  return lost;
}

function developedStreets(st: Readonly<GameState>, wards: readonly number[]): number[] {
  const out: number[] = [];
  for (const w of wards) for (const sq of WARDS[w - 1]?.streets ?? []) if ((st.lots[sq]?.level ?? 0) >= 1) out.push(sq);
  return out;
}

// ------------------------------------------------------------------ Modifiers

/**
 * The bounds of an effect lasting `rounds` rounds. Started at a quarter end it runs
 * on absolute rounds (the next quarter's first rounds). Started during play, a
 * round is one turn per solvent seat beginning with the current turn, so it still
 * reaches every seat (the convention property uses for its own rent effects).
 */
export function roundsWindow(st: Readonly<GameState>, rounds: number): { untilRound: number | null; untilTurn: number | null } {
  const n = Math.max(1, rounds);
  if (st.turn.phase === "quarterEnd") return { untilRound: absRound(st) + n, untilTurn: null };
  return { untilRound: null, untilTurn: st.turn.turnNumber + n * Math.max(1, activeSeatIds(st).length) - 1 };
}

export function addModifier(st: GameState, ctx: ModuleContext, m: Omit<Modifier, "id">): Modifier {
  const full: Modifier = { id: ctx.nextId("EM"), ...m };
  ev(st).modifiers.push(full);
  return full;
}

/** Drop expired modifiers and strikes (emitting strikeEnded). */
export function pruneTimed(st: GameState, ctx: ModuleContext): void {
  const e = ev(st);
  e.modifiers = e.modifiers.filter((m) => modifierActive(st, m));
  for (const s of [...e.strikes]) {
    if (!strikeActive(st, s)) {
      e.strikes.splice(e.strikes.indexOf(s), 1);
      ctx.emit({ type: "events/strikeEnded", ward: s.ward, reason: "expired" });
      // Edition 3 (§4.1): a strike that runs to its end is blamed on the ward's charter holder.
      if (mayoralty(st.config)) tryDispatch(ctx, { type: "politics/strikeRan", ward: s.ward });
    }
  }
}

/**
 * Edition 3 (x-crises F3): a tenants' strike rolled at a quarter-end lasts through the next
 * quarter's sitting (so the council can answer it) and ends at the next quarter-end's step 10.
 */
export function endPastTenantStrikes(st: GameState, ctx: ModuleContext): void {
  const e = ev(st);
  const rpq = Math.max(1, st.clock.roundsPerQuarter);
  const now = absRound(st);
  for (const s of [...e.strikes]) {
    if (s.cause !== "tenants" || s.startedRound > now - rpq) continue;
    e.strikes.splice(e.strikes.indexOf(s), 1);
    ctx.emit({ type: "events/strikeEnded", ward: s.ward, reason: "expired" });
    tryDispatch(ctx, { type: "politics/strikeRan", ward: s.ward });
  }
}

// ------------------------------------------------------------------ Crime (§11.4)

export function adjustCrime(st: GameState, ward: number, delta: number): void {
  const c = ev(st).crime;
  const i = ward - 1;
  c[i] = Math.max(CRIME_MIN, Math.min(CRIME_MAX, (c[i] ?? 0) + Math.trunc(delta)));
}

/** Quarter step 6: crime moves by blight, bust, Harbourmaster rungs, Towers built, gentrification and the Police Budget. */
export function updateCrime(st: GameState, ctx: ModuleContext): void {
  const e = ev(st);
  const blighted = blightedWards(st);
  const gentrified = gentrifiedWards(st);
  const hm = harbourmasterWards(st);
  const bust = cyclePhase(st) === "bust" ? 1 : 0;
  const police = policeBudgetCrimeDelta(st);
  for (let w = 1; w <= 8; w++) {
    const towers = towersInWard(st, w);
    const built = Math.max(0, towers - (e.towersAtLastUpdate[w - 1] ?? 0));
    const rest = (blighted.includes(w) ? 1 : 0) + bust + (hm.includes(w) ? 1 : 0) - built - (gentrified.includes(w) ? 1 : 0);
    let d = rest + police;
    // Edition 3 (docs/MAYORALTY.md §6 row 3): the Police Budget cannot take a ward below crime 2.
    if (police < 0 && mayoralty(st.config)) {
      const c = e.crime[w - 1] ?? 0;
      const floor = Math.min(c + rest, POLICE_CRIME_FLOOR);
      if (c + d < floor) d = floor - c;
    }
    adjustCrime(st, w, d);
    e.towersAtLastUpdate[w - 1] = towers;
  }
  ctx.emit({ type: "events/crimeUpdated", crime: [...e.crime] });
}

/** Break-ins (crime × 2% per property per quarter, halved by a police payoff); lose one round's rent. */
export function rollBreakIns(st: GameState, ctx: ModuleContext): void {
  const rpq = Math.max(1, st.clock.roundsPerQuarter);
  for (const lot of st.lots) {
    const s = square(lot.square);
    if (s.kind !== "street" || !isSeat(st, lot.owner)) continue;
    const owner = lot.owner;
    if (st.seats.find((x) => x.id === owner)?.status !== "active") continue;
    let bp = crimeAt(st, s.ward) * BREAK_IN_BP_PER_POINT;
    const payoff = rec(st, owner).policePayoffThroughQuarter;
    if (payoff !== null && payoff >= st.clock.quarter) bp = roundHalfEven((bp * POLICE_PAYOFF_BREAK_IN_BP) / 10000);
    if (bp <= 0 || !chance(ctx, bp)) continue;
    const roundRent = roundHalfEven(expectedQuarterRent(st, lot.square) / rpq);
    const lost = Math.min(roundRent, Math.max(0, st.ledger.cash[owner] ?? 0));
    if (lost > 0) ctx.transfer(owner, "ECONOMY", lost, "events:breakIn", { ref: String(lot.square) });
    const reimbursed = rentGuaranteeClaim(st, ctx, owner, s.ward, lost, "breakIn");
    ctx.emit({ type: "events/breakIn", seat: owner, square: lot.square, lost, reimbursed });
  }
}

// ------------------------------------------------------------------ Strikes (§11.2)

/** Tenant burden of a ward, millis: rentPolicyMult × cycleRentMult / wageIndex. */
export function burdenMillis(st: Readonly<GameState>, ward: number): number {
  const phase = cyclePhase(st);
  return (RENT_POLICY_MULT[effectiveRentPolicy(st, ward)] * CYCLE_RENT_MULT[phase]) / WAGE_INDEX[phase];
}

/** strikeChance = max(0, burden − 1.1) × 60% + 25% if the ward had an outage this quarter; in bp. */
export function strikeChanceBp(st: Readonly<GameState>, ward: number): number {
  const base = roundHalfEven(Math.max(0, burdenMillis(st, ward) - STRIKE_BURDEN_THRESHOLD) * STRIKE_SLOPE_BP_PER_MILLI);
  const outage = st.modules.events.outageWards.includes(ward) ? STRIKE_OUTAGE_BP : 0;
  // Edition 3: a rival's stirring (politics' telephone) adds 40 points at this quarter-end.
  const stirred = mayoralty(st.config) ? stirredStrikeBp(st, ward) : 0;
  return Math.min(10000, base + outage + stirred);
}

export function wardNeverStrikes(st: Readonly<GameState>, ward: number): boolean {
  const owner = charterOwner(st, ward);
  return isSeat(st, owner) && st.seats.find((s) => s.id === owner)?.background === "unionMan";
}

export function startStrike(st: GameState, ctx: ModuleContext, ward: number, rounds: number, cause: string): boolean {
  if (ward < 1 || ward > 8 || isWardOnStrike(st, ward) || wardNeverStrikes(st, ward)) return false;
  const now = absRound(st);
  const n = Math.max(1, rounds);
  // Mid-quarter: count rounds as turns (one per solvent seat, starting with this one).
  const { untilTurn } = roundsWindow(st, n);
  ev(st).strikes.push({ ward, startedRound: now, untilRound: now + n, untilTurn, cause, strikebreakersTried: false });
  moodShift(st, ctx, STRIKE_MOOD, `strike:${ward}`);
  ctx.emit({ type: "events/strikeStarted", ward, rounds: Math.max(1, rounds), cause });
  headline(st, `Tenants of ${WARDS[ward - 1]!.name} go on strike.`);
  return true;
}

export function endStrike(st: GameState, ctx: ModuleContext, ward: number, reason: string): void {
  const e = ev(st);
  const before = e.strikes.length;
  e.strikes = e.strikes.filter((s) => s.ward !== ward);
  if (e.strikes.length !== before) ctx.emit({ type: "events/strikeEnded", ward, reason });
}

/** Quarter step 10: roll a tenant strike in every chartered ward. */
export function rollStrikes(st: GameState, ctx: ModuleContext): void {
  for (let w = 1; w <= 8; w++) {
    if (charterOwner(st, w) === null || isWardOnStrike(st, w) || wardNeverStrikes(st, w)) continue;
    const bp = strikeChanceBp(st, w);
    if (bp <= 0) continue;
    if (!chance(ctx, bp)) continue;
    const rounds = nextInt(stream(ctx), 1, 2);
    // Edition 3 (x-crises F3): open through the next quarter's sitting; ended at the next quarter-end.
    startStrike(st, ctx, w, mayoralty(st.config) ? Math.max(1, st.clock.roundsPerQuarter) + 1 : rounds, "tenants");
  }
}

// ------------------------------------------------------------------ Disasters (§11.6) and riots (§9.7)

export function disasterChanceBp(st: Readonly<GameState>): number {
  return Math.min(10000, DISASTER_BASE_BP + DISASTER_PER_BLIGHTED_WARD_BP * blightedWards(st).length);
}

export function gasUpkeepSkipped(st: Readonly<GameState>): boolean {
  return upkeepSkippedLastQuarter(st, "gasLight");
}

export function eligibleDisasters(st: Readonly<GameState>): DisasterKind[] {
  const out: DisasterKind[] = ["harbourFire", "greatFlood"];
  if (gasUpkeepSkipped(st)) out.push("gasExplosion");
  out.push("tramDerailment");
  if (st.clock.quarterOfYear === 4) out.push("influenza");
  return out;
}

export function rollDisasters(st: GameState, ctx: ModuleContext): void {
  if (chance(ctx, disasterChanceBp(st))) {
    const kind = pick(ctx, eligibleDisasters(st))!;
    triggerDisaster(st, ctx, kind, "quarter");
  }
  if (publicMood(st) < RIOT_MOOD_THRESHOLD) triggerDisaster(st, ctx, "riot", "mood");
}

function randomActiveSeat(st: GameState, ctx: ModuleContext): SeatId | null {
  return pick(ctx, activeSeatIds(st));
}

export function triggerDisaster(st: GameState, ctx: ModuleContext, kind: DisasterKind, source: string): void {
  const src = `disaster:${kind}`;
  ev(st).lastDisaster = { quarter: st.clock.quarter, kind };
  let wards: number[] = [];
  switch (kind) {
    case "harbourFire": {
      wards = [...HARBOUR_FIRE_WARDS];
      ctx.emit({ type: "events/disaster", kind, wards });
      headline(st, "Harbour fire! The Docks and the Canal burn.");
      for (const sq of developedStreets(st, wards)) if (chance(ctx, HARBOUR_FIRE_LOSS_BP)) damageBuilding(st, ctx, sq, 1, "fire");
      priceShock(st, ctx, "HSL", HARBOUR_FIRE_HSL_BP, src);
      const hurt = randomActiveSeat(st, ctx);
      if (hurt) sendToInfirmary(st, ctx, hurt, "harbourFire");
      break;
    }
    case "greatFlood": {
      wards = [...FLOOD_WARDS];
      ctx.emit({ type: "events/disaster", kind, wards });
      headline(st, "The Great Flood: the Canal bursts its banks.");
      // Edition 3 (docs/MAYORALTY.md §6 row 4): every lot may flood; Fire & Casualty pays 80% of the loss.
      const e3 = mayoralty(st.config);
      for (const sq of developedStreets(st, wards)) {
        const owner = st.lots[sq]!.owner;
        const insured = isSeat(st, owner) && findPolicy(st, owner, "fire", sq) !== null;
        if ((e3 || !insured) && chance(ctx, FLOOD_LOSS_BP)) damageBuilding(st, ctx, sq, 1, "flood");
      }
      addModifier(st, ctx, { kind: "rentMult", wards: [...wards], value: FLOOD_RENT_MULT_BP, policy: null, ...roundsWindow(st, 1), untilQuarter: null, source: src });
      break;
    }
    case "gasExplosion": {
      const wardsWithBuildings = [1, 2, 3, 4, 5, 6, 7, 8].filter((w) => developedStreets(st, [w]).length > 0);
      const w = pick(ctx, wardsWithBuildings);
      wards = w === null ? [] : [w];
      ctx.emit({ type: "events/disaster", kind, wards });
      headline(st, "Gas main explosion!");
      if (w !== null) {
        const sq = pick(ctx, developedStreets(st, [w]))!;
        const victim = st.lots[sq]!.owner;
        damageBuilding(st, ctx, sq, 4, "explosion");
        const holder = st.lots[24]?.owner ?? null;
        publish(st, ctx, "contracts", "courtClaim", { plaintiff: victim, defendant: holder ?? "GLC", cause: "gasExplosion", square: sq }, src);
      }
      grievingPublic(st, ctx, src);
      break;
    }
    case "tramDerailment": {
      ctx.emit({ type: "events/disaster", kind, wards });
      headline(st, "Tram derailment on the Heights line.");
      addModifier(st, ctx, { kind: "noTramFees", wards: [], value: 0, policy: null, ...roundsWindow(st, 1), untilQuarter: null, source: src });
      const hurt = randomActiveSeat(st, ctx);
      if (hurt) sendToInfirmary(st, ctx, hurt, "tramDerailment");
      priceShock(st, ctx, "PTC", -1000, src);
      break;
    }
    case "influenza": {
      ctx.emit({ type: "events/disaster", kind, wards });
      headline(st, "Influenza season: every household pays the doctor.");
      for (const seat of activeSeatIds(st)) ctx.transfer(seat, "ECONOMY", INFLUENZA_BILL, "events:doctor", { allowNegative: true });
      moodShift(st, ctx, INFLUENZA_MOOD, src);
      break;
    }
    case "riot": {
      const w = pick(ctx, blightedWards(st));
      wards = w === null ? [] : [w];
      ctx.emit({ type: "events/disaster", kind, wards });
      headline(st, "Riot in the streets!");
      if (w !== null) {
        const candidates = developedStreets(st, [w]);
        const n = Math.min(candidates.length, nextInt(stream(ctx), 1, 3));
        const pool = [...candidates];
        for (let i = 0; i < n; i++) {
          const j = nextInt(stream(ctx), 0, pool.length - 1);
          const [sq] = pool.splice(j, 1);
          damageBuilding(st, ctx, sq!, 1, "riot");
        }
      }
      // Edition 3 (§4.1): a riot no longer feeds itself: Grieving Public without its mood −5.
      grievingPublic(st, ctx, src, !mayoralty(st.config));
      const hurt = randomActiveSeat(st, ctx);
      if (hurt) sendToInfirmary(st, ctx, hurt, "riot");
      break;
    }
  }
  void source;
}

// ------------------------------------------------------------------ Taxes on the board (§3.5)

export function assessorTax(st: GameState, ctx: ModuleContext, seat: SeatId, choice: "flat" | "percent"): void {
  let tax: Cents;
  let penalty = 0;
  if (choice === "flat") tax = ASSESSOR_FLAT;
  else {
    const nw = netWorthOf(st, ctx, seat);
    tax = roundHalfEven((Math.max(0, nw) * ASSESSOR_NET_WORTH_BP) / 10000);
    if (undeclaredFlows(st, seat) > 0) penalty = roundHalfEven((tax * ASSESSOR_AUDIT_PENALTY_BP) / 10000);
  }
  ctx.transfer(seat, "EXCHEQUER", tax, "events:incomeTax", { allowNegative: true, ref: "4" });
  if (penalty > 0) ctx.transfer(seat, "EXCHEQUER", penalty, "events:auditPenalty", { allowNegative: true, ref: "4" });
  ctx.emit({ type: "events/taxCharged", seat, tax: "assessor", cents: tax, choice, penalty });
}

export function luxuryLevy(st: GameState, ctx: ModuleContext, seat: SeatId): void {
  const cents = LUXURY_LEVY_FLAT + LUXURY_LEVY_PER_TOWER * towersOwnedBy(st, seat);
  ctx.transfer(seat, "EXCHEQUER", cents, "events:luxuryLevy", { allowNegative: true, ref: "38" });
  ctx.emit({ type: "events/taxCharged", seat, tax: "luxuryLevy", cents, choice: null, penalty: 0 });
}

// ------------------------------------------------------------------ Market Tips (§17.3, §5.6)

export function tipTruthBp(st: Readonly<GameState>, seat: SeatId, source: TipSource): number {
  let bp = source === "harbourmaster" ? TIP_TRUE_HARBOURMASTER_BP : TIP_TRUE_BP;
  if (source !== "harbourmaster" && st.seats.find((s) => s.id === seat)?.background === "speculator") bp = TIP_TRUE_SPECULATOR_BP;
  if (controls(st, seat, "PGZ")) bp += TIP_PGZ_CONTROL_BONUS_BP;
  return Math.min(10000, bp);
}

export function drawTip(st: GameState, ctx: ModuleContext, seat: SeatId, source: TipSource): TipCard {
  const n = drawFrom(st, ctx, "tip");
  const data = tipData(n);
  const q = st.clock.quarter;
  const truthful = chance(ctx, tipTruthBp(st, seat, source));
  const tickers = listedTickers(st);
  const ticker = data.ticker ?? (data.kind === "rate" ? null : pick(ctx, tickers));
  const id = ctx.nextId("T");
  const src = `tip:${id}`;
  let direction: TipCard["direction"] = null;
  let magnitudeBp: number | null = data.magnitudeBp;
  let answer: boolean | null = null;
  let effectQuarter: number | null = q + 1;
  let text = data.text;
  switch (data.kind) {
    case "earnings":
      direction = (data.magnitudeBp ?? 0) >= 0 ? "up" : "down";
      if (truthful && ticker) publish(st, ctx, "bourse", "earningsSurprise", { ticker, pctBp: data.magnitudeBp ?? 0, reportQuarter: q + 1 }, src, seat, true);
      break;
    case "takeover":
      direction = "up";
      if (truthful && ticker) publish(st, ctx, "bourse", "priceShock", { ticker, pctBp: data.magnitudeBp ?? 0, atQuarter: q + 1, reason: "takeoverBid" }, src, seat, true);
      break;
    case "rate": {
      const up = chance(ctx, 5000);
      direction = up ? "up" : "down";
      magnitudeBp = up ? 100 : -100;
      if (truthful) publish(st, ctx, "macro", "baseRateShift", { deltaBp: magnitudeBp, atQuarter: q + 1, outsideCap: true }, src, seat, true);
      break;
    }
    case "short": {
      const actual = ticker ? anySeatShort(st, ticker) : false;
      answer = truthful ? actual : !actual;
      effectQuarter = null;
      text = answer ? text : text.replace("Someone at this table is short", "Nobody at this table is short");
      break;
    }
    case "dirtyMoney":
      direction = "up";
      if (truthful && ticker) {
        publish(st, ctx, "bourse", "priceShock", { ticker, pctBp: data.magnitudeBp ?? 0, atQuarter: q + 1, reason: "dirtyMoney" }, src, seat, true);
        if (chance(ctx, TIP_RAID_CRASH_BP))
          publish(st, ctx, "bourse", "priceShock", { ticker, pctBp: -2500, atQuarter: q + 2, reason: "policeRaid" }, src, seat, true);
      }
      break;
  }
  text = text.replace("{ticker}", ticker ?? "").replace("{direction}", direction === "up" ? "a rise" : "a cut");
  const tip: TipCard = { id, card: n, text, ticker, direction, magnitudeBp, truthful, answer, source, drawnQuarter: q, effectQuarter };
  const r = rec(st, seat);
  r.tips.push(tip);
  if (r.tips.length > TIP_CARDS.length) r.tips.splice(0, r.tips.length - TIP_CARDS.length);
  discardCard(st, "tip", n);
  // The public event never carries the truth (only the engine knows it).
  const { truthful: _hidden, ...shown } = tip;
  ctx.emit({ type: "events/tipReceived", seat, tip: shown });
  return tip;
}

// ------------------------------------------------------------------ Events-owned positions (tender, clerical error)

export const POS_TENDER = "publicWorksContract";
export const POS_CLERICAL = "clericalRepayment";

/** Present value of an events-owned position, discounted at the base rate (risk-free) per quarter. */
export function positionValue(st: Readonly<GameState>, p: Readonly<Position>): Cents {
  const i = baseRateBp(st) / 40000;
  const q = st.clock.quarter;
  if (p.kind === POS_TENDER) {
    const per = Number(p.terms.perQuarter ?? 0);
    const remaining = Number(p.terms.remaining ?? 0);
    const next = Number(p.terms.nextQuarter ?? q);
    let pv = 0;
    for (let k = 0; k < remaining; k++) pv += per / detPowInt(1 + i, Math.max(1, next + k - q + 1));
    return roundHalfEven(pv);
  }
  if (p.kind === POS_CLERICAL) {
    const due = Number(p.terms.dueQuarter ?? q);
    return roundHalfEven(p.principal / detPowInt(1 + i, Math.max(1, due - q + 1)));
  }
  return p.principal;
}

export function openTenderContract(st: GameState, winner: SeatId, perQuarter: Cents, quarters: number): string {
  return openPosition(st, {
    kind: POS_TENDER,
    module: "events",
    creditor: winner,
    debtor: "EXCHEQUER",
    principal: perQuarter * quarters,
    seniority: "unsecured",
    terms: { perQuarter, remaining: quarters, nextQuarter: st.clock.quarter },
  });
}

export function openClericalDebt(st: GameState, seat: SeatId, cents: Cents, quarters: number): string {
  return openPosition(st, {
    kind: POS_CLERICAL,
    module: "events",
    creditor: "EXCHEQUER",
    debtor: seat,
    principal: cents,
    seniority: "unsecured",
    // Repaid at the fourth quarter end counting the current one.
    terms: { dueQuarter: st.clock.quarter + quarters - 1 },
  });
}

function seatActive(st: Readonly<GameState>, id: EntityId): boolean {
  return st.seats.some((s) => s.id === id && s.status === "active");
}

/** Quarter step 1: pay public-works instalments and collect clerical repayments that fall due. */
export function servicePositions(st: GameState, ctx: ModuleContext): void {
  const q = st.clock.quarter;
  for (const id of Object.keys(st.positions)) {
    const p = st.positions[id]!;
    if (p.module !== "events" || p.status !== "open") continue;
    if (p.kind === POS_TENDER) {
      if (!seatActive(st, p.creditor)) {
        closePosition(st, id, "closed");
        removePosition(st, id);
        continue;
      }
      if (Number(p.terms.nextQuarter) > q) continue;
      const per = Number(p.terms.perQuarter);
      ctx.transfer("EXCHEQUER", p.creditor, per, "events:tenderPayment", { ref: id });
      const remaining = Number(p.terms.remaining) - 1;
      p.terms.remaining = remaining;
      p.terms.nextQuarter = q + 1;
      p.principal = Math.max(0, per * remaining);
      if (remaining <= 0) {
        closePosition(st, id, "closed");
        removePosition(st, id);
      }
    } else if (p.kind === POS_CLERICAL) {
      if (Number(p.terms.dueQuarter) > q) continue;
      if (!seatActive(st, p.debtor)) {
        closePosition(st, id, "defaulted");
        removePosition(st, id);
        continue;
      }
      ctx.transfer(p.debtor, "EXCHEQUER", p.principal, "events:clericalRepayment", { allowNegative: true, ref: id });
      closePosition(st, id, "closed");
      removePosition(st, id);
    }
  }
}

// ------------------------------------------------------------------ The quarterly Gazette (§3.6 step 11)

export function printGazette(st: GameState, ctx: ModuleContext): void {
  const e = ev(st);
  const c = st.clock;
  const edition = {
    quarter: c.quarter,
    year: c.year,
    quarterOfYear: c.quarterOfYear,
    headlines: [...e.headlines],
    flows: { ...st.ledger.quarterFlows },
    moneySupply: moneySupply(st),
    crime: [...e.crime],
    wardsOnStrike: wardsOnStrike(st),
  };
  e.editions.push(edition);
  if (e.editions.length > EDITIONS_KEPT) e.editions.splice(0, e.editions.length - EDITIONS_KEPT);
  e.headlines = [];
  e.outageWards = [];
  e.effects = e.effects.filter((x) => x.quarter > c.quarter - EFFECTS_KEPT_QUARTERS);
  ctx.emit({ type: "events/gazetteEdition", edition });
}
