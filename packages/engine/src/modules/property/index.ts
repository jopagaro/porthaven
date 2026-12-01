/**
 * Property module: deeds, buying and auctions, Ward Charters, development, mortgages,
 * rent, tram and utility fees, the Land Value Index, land tax, blight and
 * gentrification, and liquidation auctions. GAME_DESIGN §2–3, §11; ECONOMY_MATH §5, §10, §12.
 *
 * Public API for other modules: the internal actions in ./actions.ts (dispatch them),
 * the read-only calculators re-exported below, and `state.modules.property`.
 */
import type { Cents } from "../../math/money";
import { DEMOLITION_REFUND_BP, UTILITIES, UTILITY_PRICE, WARDS, square as boardSquare, type UtilityId } from "../../core/board";
import { LISTED_COMPANIES, seatIndex } from "../../core/config";
import { mayoralty } from "../../core/edition";
import { defineModule, type CloseOfBusinessStep, type ModuleContext, type QuarterStep, type VictoryResult } from "../../core/module";
import { addLotBuildSpend, closePosition, getPosition, openPosition, sharesOf, setLotUnderConstruction } from "../../core/tables";
import type { DevLevel, EntityId, GameConfig, GameState, Position, SeatId } from "../../core/types";
import { MONEY_CREATING_SECTORS } from "../../core/types";
import { PROPERTY_ANSWER_ACTIONS, type PropertyAction } from "./actions";
import { englishBid, englishPass, getAuction, openEnglish, openSealed, pruneBankruptBidders, sealedBid } from "./auctions";
import {
  arrearsOf,
  assessedValue,
  lviOf,
  chartersOf,
  chartersSuspended,
  collectsRent,
  constructionAt,
  effectiveLevel,
  inAuction,
  isSeatId,
  mulDivHalfEven,
  ownable,
  positionClaim,
  powerStationHolder,
  propertyPositions,
  pstate,
  streetRent,
  streetSquare,
  tramLandingFee,
  utilityHolder,
  utilityLandingFee,
  utilityOfSquare,
  wardLevyOf,
  wardState,
} from "./calc";
import { LVI_START } from "./constants";
import { explainPropertyActions, propertyDocket } from "./docket";
import { completeConstruction, dropLevels, moveDeed, newMortgage, payable, payOffMortgage, reducePosition, reportPerformed, reportRent, sellAllBuildings, setLvi, wardsOf } from "./ops";
import { onQuarterEnd as runQuarterStep } from "./quarter";
import { buildCostFor, checkBuild, checkDemolish, checkMortgage, checkPayArrears, checkRedeem, checkSetPolicy, type Check } from "./rules";
import type { PropertyState, UtilityLedger, WardState } from "./state";
import { syncInbox, syncMirrors } from "./sync";

export * from "./calc";
export * from "./constants";
export { explainPropertyActions, propertyDocket, type PropertyDocketLine } from "./docket";
export { englishNextMin, sealedMinimum, sealedOutcome } from "./auctions";
export { buildCostFor, checkBuild, checkDemolish, checkMortgage, checkPayArrears, checkRedeem, checkSetPolicy } from "./rules";
export { reconcile, syncMirrors } from "./sync";
export type * from "./state";
export type * from "./actions";

export const PROPERTY_INTERNAL_ACTIONS = [
  "property/adjustLvi",
  "property/addRentEffect",
  "property/clearRentEffects",
  "property/destroyLevels",
  "property/suspendCharters",
  "property/liquidate",
  "property/sellBuildings",
  "property/transferDeed",
  "property/applyPositionPayment",
] as const;

// ------------------------------------------------------------------ Initial state

export function initialPropertyState(_config?: GameConfig): PropertyState {
  const wards: Record<string, WardState> = {};
  for (const w of WARDS) {
    wards[String(w.id)] = {
      lviMillis: LVI_START,
      blighted: false,
      gentrified: false,
      policy: "fair",
      policySetBy: null,
      nextPolicy: null,
      newLevelsThisQuarter: 0,
      towersBuiltThisQuarter: 0,
      foreclosuresThisQuarter: 0,
      foreclosureQuarters: [],
      pendingLviBp: 0,
      lastDeltaBp: 0,
    };
  }
  const utilities = {} as Record<UtilityId, UtilityLedger>;
  for (const u of UTILITIES) utilities[u.id] = { id: u.id, lastRoyalty: 0, lastUsageX10: 0, lastRevenue: 0 };
  const p: PropertyState = {
    wards,
    utilities,
    construction: [],
    rentEffects: [],
    auctions: [],
    charterSuspendedUntil: {},
    selfMadeDiscountQuarter: {},
    eventsSeq: 0,
    politicsSeq: 0,
    lvi: {},
    blightedWards: [],
    gentrifiedWards: [],
    rentPolicy: {},
    assessed: {},
  };
  for (const w of WARDS) {
    p.lvi[String(w.id)] = LVI_START;
    p.rentPolicy[String(w.id)] = "fair";
  }
  return p;
}

// ------------------------------------------------------------------ Helpers

function enforce(ctx: ModuleContext, c: Check): void {
  if (c) ctx.fail(c.code, c.msg);
}

function seatActive(state: GameState, seat: SeatId): boolean {
  return state.seats[seatIndex(seat)]?.status === "active";
}

function assertWard(ctx: ModuleContext, w: unknown): number {
  if (typeof w !== "number" || !Number.isInteger(w) || w < 1 || w > 8) ctx.fail("INVALID_ARGUMENT", `no ward ${String(w)}`);
  return w as number;
}

function assertWardRef(ctx: ModuleContext, w: unknown): number | "all" {
  return w === "all" ? "all" : assertWard(ctx, w);
}

function assertInt(ctx: ModuleContext, v: unknown, what: string, lo: number, hi: number): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < lo || v > hi) ctx.fail("INVALID_ARGUMENT", `${what} must be an integer in ${lo}..${hi}, got ${String(v)}`);
  return v as number;
}

function assertOwnable(ctx: ModuleContext, sq: unknown): number {
  const n = assertInt(ctx, sq, "square", 0, 39);
  if (!ownable(n)) ctx.fail("PROPERTY_NOT_OWNABLE", `${boardSquare(n).name} is not a deed`);
  return n;
}

function findOffer(ctx: ModuleContext, seat: SeatId, sq: number) {
  return ctx.myPending().find((p) => p.kind === "buyOrDecline" && p.data["square"] === sq && p.seats.includes(seat)) ?? null;
}

/** Turns per round right now (for converting "N rounds" into a turn window). */
function turnsPerRound(state: GameState): number {
  return Math.max(1, state.seats.filter((s) => s.status === "active").length);
}

// ------------------------------------------------------------------ Landing (§3.3 step 4)

function landOnSquare(state: GameState, seat: SeatId, sq: number, ctx: ModuleContext): void {
  const s = ownable(sq);
  if (!s || !seatActive(state, seat) || inAuction(state, sq)) return;
  const lot = state.lots[sq]!;
  const owner = lot.owner;
  if (owner === null) {
    if (findOffer(ctx, seat, sq)) return;
    ctx.addPending({ kind: "buyOrDecline", seats: [seat], data: { square: sq, price: s.price } });
    ctx.emit({ type: "property/offered", seat, square: sq, price: s.price });
    return;
  }
  if (owner === seat) return;
  if ((MONEY_CREATING_SECTORS as readonly string[]).includes(owner) || owner === "ESCROW") return; // the city holds it (tender, public works)
  if (state.seats.some((x) => x.id === owner && x.status === "bankrupt")) {
    ctx.emit({ type: "property/rentWaived", payer: seat, owner, square: sq, why: "owner is bankrupt" });
    return;
  }
  if (!collectsRent(state, owner)) {
    ctx.emit({ type: "property/rentWaived", payer: seat, owner, square: sq, why: "the rent collector cannot find the owner (In Hiding)" });
    return;
  }
  const kind = s.kind === "street" ? "rent" : s.kind === "tram" ? "tram" : "utility";
  const quote =
    s.kind === "street" ? streetRent(state, sq) : s.kind === "tram" ? tramLandingFee(state, sq) : utilityLandingFee(state, sq, state.turn.lastRoll?.total ?? 7);
  if (quote.cents <= 0) {
    ctx.emit({ type: "property/rentWaived", payer: seat, owner, square: sq, why: quote.waived ?? "no rent" });
    return;
  }
  const reason = kind === "rent" ? "property:rent" : kind === "tram" ? "property:tramFee" : "property:utilityFee";
  if (mayoralty(state.config)) return collectLanding(state, ctx, seat, owner, sq, kind, quote.cents, reason);
  ctx.transfer(seat, owner, quote.cents, reason, { allowNegative: true, ref: String(sq) });
  ctx.emit({ type: "property/rentPaid", payer: seat, owner, square: sq, cents: quote.cents, kind });
  reportRent(ctx, sq, seat, owner, quote.cents);
}

/**
 * Edition 3 (MULTIPLAYER_ECONOMY §2 rules 2–3): the landlord collects only what the tenant can pay
 * now, less the ward levy on street rent. The rest is moved into ESCROW (the tenant goes below
 * zero and must raise it, as before) and recorded as an unpaid claim of the landlord: it is paid
 * out when the tenant's cash is back at zero or above, and otherwise ranks with the unsecured
 * creditors in the bankruptcy. The landlord never holds money the tenant did not have.
 */
function collectLanding(state: GameState, ctx: ModuleContext, seat: SeatId, owner: EntityId, sq: number, kind: "rent" | "tram" | "utility", fee: Cents, reason: string): void {
  const paid = Math.min(fee, Math.max(0, state.ledger.cash[seat] ?? 0));
  const unpaid = fee - paid;
  const levy = kind === "rent" ? wardLevyOf(state, sq, paid) : null;
  const levyCents = levy?.cents ?? 0;
  if (paid - levyCents > 0) ctx.transfer(seat, owner, paid - levyCents, reason, { ref: String(sq) });
  if (levy && levyCents > 0) payWardLevy(ctx, seat, sq, levy.ticker, levyCents);
  let position: string | null = null;
  if (unpaid > 0) {
    ctx.transfer(seat, "ESCROW", unpaid, "property:unpaidRent", { allowNegative: true, ref: String(sq) });
    position = openPosition(state, {
      kind: UNPAID_RENT,
      module: "property",
      creditor: owner,
      debtor: seat,
      principal: unpaid,
      collateral: null,
      seniority: "unsecured",
      terms: { square: sq, rentKind: kind, escrowCents: unpaid },
    });
  }
  ctx.emit({
    type: "property/rentPaid",
    payer: seat,
    owner,
    square: sq,
    cents: fee,
    kind,
    ...(levy && levyCents > 0 ? { levyCents, levyTo: levy.ticker } : {}),
    ...(position ? { unpaidCents: unpaid, unpaidPosition: position } : {}),
  });
  if (paid - levyCents > 0) reportRent(ctx, sq, seat, owner, paid - levyCents);
}

/** The levy leaves the tenant for the city's economy and is counted in the ward company's revenue. */
function payWardLevy(ctx: ModuleContext, from: EntityId, sq: number, ticker: string, cents: Cents): void {
  ctx.transfer(from, "ECONOMY", cents, "property:wardLevy", { ref: String(sq) });
  if (ctx.hasModule("bourse")) ctx.dispatch({ type: "bourse/wardLevy", ticker, cents });
}

/** Position kind of an edition-3 unpaid landing fee. */
export const UNPAID_RENT = "unpaidRent";

function escrowOf(p: Position): Cents {
  const e = (p.terms as Record<string, unknown>)["escrowCents"];
  return typeof e === "number" ? e : 0;
}

function inReceivershipNow(state: Readonly<GameState>, seat: EntityId): boolean {
  const b = (state.modules as unknown as Record<string, { receiverships?: Record<string, unknown> } | undefined>)["banking"];
  return !!b?.receiverships?.[seat];
}

/** Pay out every unpaid landing fee whose tenant is back at zero or above (not while a receiver holds the estate). */
function settleUnpaidRent(state: GameState, ctx: ModuleContext): void {
  for (const p of propertyPositions(state, UNPAID_RENT)) {
    const held = escrowOf(p);
    if (held <= 0 || (state.ledger.cash[p.debtor] ?? 0) < 0 || inReceivershipNow(state, p.debtor)) continue;
    const t = p.terms as Record<string, unknown>;
    const sq = Number(t["square"]);
    const levy = t["rentKind"] === "rent" && isSeatId(p.creditor) ? wardLevyOf(state, sq, held) : null;
    const levyCents = levy?.cents ?? 0;
    if (held - levyCents > 0) ctx.transfer("ESCROW", p.creditor, held - levyCents, "property:unpaidRentSettled", { ref: p.id });
    if (levy && levyCents > 0) payWardLevy(ctx, "ESCROW", sq, levy.ticker, levyCents);
    t["escrowCents"] = 0;
    p.principal = 0;
    closePosition(state, p.id);
    ctx.emit({ type: "property/unpaidRentSettled", position: p.id, payer: p.debtor, owner: p.creditor, square: sq, cents: held, levyCents });
    if (isSeatId(p.creditor) && held - levyCents > 0) reportRent(ctx, sq, p.debtor, p.creditor, held - levyCents);
  }
}

// ------------------------------------------------------------------ Turn hooks

function startTurn(state: GameState, seat: SeatId, ctx: ModuleContext): void {
  const p = pstate(state);
  p.rentEffects = p.rentEffects.filter((e) => e.untilTurn >= state.turn.turnNumber);
  const activeIds = state.seats.filter((x) => x.status === "active").map((x) => x.id as EntityId);
  for (const c of [...p.construction]) {
    if (c.startedTurn >= state.turn.turnNumber) continue;
    const owner = state.lots[c.square]!.owner;
    if (owner === seat || owner === null || !activeIds.includes(owner)) completeConstruction(state, ctx, c.square);
  }
}

// ------------------------------------------------------------------ Handle

function handleAction(state: GameState, action: PropertyAction, ctx: ModuleContext): void {
  const p = pstate(state);
  if (state.status !== "playing") ctx.fail("GAME_OVER", "the game is over");
  switch (action.type) {
    // ---------------------------------------------------------------- Buying
    case "property/buy": {
      const sq = assertOwnable(ctx, action.square);
      const offer = findOffer(ctx, action.seat, sq);
      if (!offer) ctx.fail("PROPERTY_NO_OFFER", `${action.seat} has no offer to buy square ${sq}`);
      const price = ownable(sq)!.price;
      if (payable(state, action.seat) < price) ctx.fail("INSUFFICIENT_FUNDS", `${boardSquare(sq).name} costs ${price}¢`);
      ctx.resolvePending(offer.id);
      ctx.transfer(action.seat, "EXCHEQUER", price, "property:purchase", { ref: String(sq) });
      moveDeed(state, ctx, sq, action.seat, price);
      ctx.emit({ type: "property/bought", seat: action.seat, square: sq, price });
      return;
    }
    case "property/decline": {
      const sq = assertOwnable(ctx, action.square);
      const offer = findOffer(ctx, action.seat, sq);
      if (!offer) ctx.fail("PROPERTY_NO_OFFER", `${action.seat} has no offer on square ${sq}`);
      ctx.resolvePending(offer.id);
      ctx.emit({ type: "property/declined", seat: action.seat, square: sq });
      openEnglish(state, ctx, { kind: "lot", square: sq }, action.seat);
      return;
    }
    case "property/bid": {
      const a = getAuction(state, action.auction);
      if (!a || a.kind !== "english") ctx.fail("PROPERTY_NO_AUCTION", `no English auction ${action.auction}`);
      const bidSq = a.subject.square;
      englishBid(state, ctx, a, action.seat, action.cents);
      reportPerformed(ctx, action.seat, "bid", bidSq);
      return;
    }
    case "property/pass": {
      const a = getAuction(state, action.auction);
      if (!a || a.kind !== "english") ctx.fail("PROPERTY_NO_AUCTION", `no English auction ${action.auction}`);
      englishPass(state, ctx, a, action.seat);
      return;
    }
    case "property/sealedBid": {
      const a = getAuction(state, action.auction);
      if (!a || a.kind !== "sealed") ctx.fail("PROPERTY_NO_AUCTION", `no sealed auction ${action.auction}`);
      const sealedSq = a.subject.square;
      sealedBid(state, ctx, a, action.seat, action.cents);
      if (action.cents > 0) reportPerformed(ctx, action.seat, "bid", sealedSq);
      return;
    }

    // ---------------------------------------------------------------- Development
    case "property/build": {
      const sq = assertOwnable(ctx, action.square);
      enforce(ctx, checkBuild(state, action.seat, sq));
      const s = streetSquare(sq)!;
      const cost = buildCostFor(state, action.seat, sq);
      if (cost < s.buildCost) p.selfMadeDiscountQuarter[action.seat] = state.clock.quarter;
      const target = (effectiveLevel(state, sq) + 1) as DevLevel;
      ctx.transfer(action.seat, "EXCHEQUER", cost, "property:build", { ref: String(sq) });
      addLotBuildSpend(state, sq, cost);
      setLotUnderConstruction(state, sq, true);
      p.construction.push({ square: sq, targetLevel: target, startedTurn: state.turn.turnNumber, cost });
      const ws = wardState(state, s.ward);
      ws.newLevelsThisQuarter += 1;
      if (target === 4) ws.towersBuiltThisQuarter += 1;
      ctx.emit({ type: "property/constructionStarted", owner: action.seat, square: sq, level: target, cost });
      reportPerformed(ctx, action.seat, "build", sq);
      return;
    }
    case "property/demolish": {
      const sq = assertOwnable(ctx, action.square);
      enforce(ctx, checkDemolish(state, action.seat, sq));
      const s = streetSquare(sq)!;
      const refund = Math.floor((s.buildCost * DEMOLITION_REFUND_BP) / 10000);
      const wasTower = state.lots[sq]!.level === 4;
      dropLevels(state, sq, 1);
      // ΔLVI counts net new levels: a level demolished this quarter cancels one built (no build/demolish wash).
      const wsD = wardState(state, s.ward);
      wsD.newLevelsThisQuarter -= 1;
      if (wasTower && wsD.towersBuiltThisQuarter > 0) wsD.towersBuiltThisQuarter -= 1;
      ctx.transfer("EXCHEQUER", action.seat, refund, "property:demolish", { ref: String(sq) });
      ctx.emit({ type: "property/demolished", owner: action.seat, square: sq, level: state.lots[sq]!.level, refund });
      return;
    }

    // ---------------------------------------------------------------- Mortgages
    case "property/mortgage": {
      const sq = assertOwnable(ctx, action.square);
      enforce(ctx, checkMortgage(state, action.seat, sq));
      const principal = ownable(sq)!.mortgageValue;
      const id = newMortgage(state, ctx, action.seat, sq, principal);
      ctx.emit({ type: "property/mortgaged", seat: action.seat, square: sq, principal, position: id });
      return;
    }
    case "property/redeem": {
      const sq = assertOwnable(ctx, action.square);
      enforce(ctx, checkRedeem(state, action.seat, sq));
      const paid = payOffMortgage(state, ctx, sq, action.seat, "property:redeem");
      ctx.emit({ type: "property/redeemed", seat: action.seat, square: sq, paid });
      return;
    }

    // ---------------------------------------------------------------- Tenants and utilities
    case "property/setRentPolicy": {
      const w = assertWard(ctx, action.ward);
      enforce(ctx, checkSetPolicy(state, action.seat, w, action.policy));
      const ws = wardState(state, w);
      if (ws.policy === action.policy && ws.policySetBy === action.seat) ws.nextPolicy = null; // back to the policy in force
      else ws.nextPolicy = { policy: action.policy, by: action.seat, fromQuarter: state.clock.quarter + 1 };
      ctx.emit({ type: "property/modifierChanged", what: `rentPolicyQueued:${action.policy}`, ward: w, value: state.clock.quarter + 1 });
      return;
    }
    case "property/payArrears": {
      enforce(ctx, checkPayArrears(state, action.seat));
      const pos = arrearsOf(state, action.seat)!;
      const amt = Math.min(pos.principal, payable(state, action.seat));
      ctx.transfer(action.seat, "EXCHEQUER", amt, "property:landTax", { ref: pos.id });
      reducePosition(state, pos, amt);
      ctx.emit({ type: "property/landTax", entity: action.seat, charged: 0, paid: amt, arrears: pos.status === "open" ? pos.principal : 0 });
      return;
    }

    // ---------------------------------------------------------------- INTERNAL: events
    case "property/adjustLvi": {
      const ref = assertWardRef(ctx, action.ward);
      const bp = assertInt(ctx, action.pctBp, "pctBp", -9999, 100_000);
      for (const w of wardsOf(ref)) {
        const ws = wardState(state, w);
        if (action.when === "nextUpdate") ws.pendingLviBp += bp;
        else setLvi(state, w, mulDivHalfEven([ws.lviMillis, 10000 + bp], 10000));
        ctx.emit({ type: "property/modifierChanged", what: action.when === "nextUpdate" ? "lviQueued" : "lvi", ward: w, value: action.when === "nextUpdate" ? ws.pendingLviBp : ws.lviMillis });
      }
      return;
    }
    case "property/addRentEffect": {
      if (!["all", "ward", "trams", "utilities"].includes(action.scope)) ctx.fail("INVALID_ARGUMENT", `bad scope ${String(action.scope)}`);
      const ward = action.scope === "ward" ? assertWard(ctx, action.ward) : null;
      const mult = assertInt(ctx, action.multMillis, "multMillis", 0, 100_000);
      const rounds = assertInt(ctx, action.rounds, "rounds", 1, 1000);
      // A round is one turn per solvent seat, starting with the current turn (or the next one, between quarters).
      const first = state.turn.phase === "quarterEnd" ? state.turn.turnNumber + 1 : state.turn.turnNumber;
      p.rentEffects.push({ id: ctx.nextId("RE"), scope: action.scope, ward, multMillis: mult, untilTurn: first + rounds * turnsPerRound(state) - 1, reason: String(action.reason) });
      ctx.emit({ type: "property/modifierChanged", what: `rentEffect:${action.scope}:${action.reason}`, ward, value: mult });
      return;
    }
    case "property/clearRentEffects": {
      p.rentEffects = p.rentEffects.filter((e) => !(e.reason === action.reason && (action.ward === null || e.ward === action.ward)));
      return;
    }
    case "property/destroyLevels": {
      const sq = assertOwnable(ctx, action.square);
      const n = assertInt(ctx, action.levels, "levels", 1, 5);
      if (!streetSquare(sq)) ctx.fail("PROPERTY_NOT_A_STREET", "only streets have buildings");
      let left = n;
      const c = constructionAt(state, sq);
      if (c) {
        const i = p.construction.indexOf(c);
        p.construction.splice(i, 1);
        setLotUnderConstruction(state, sq, false);
        addLotBuildSpend(state, sq, -Math.min(c.cost, state.lots[sq]!.buildSpend));
        left -= 1;
      }
      if (left > 0) dropLevels(state, sq, left);
      ctx.emit({ type: "property/levelsDestroyed", owner: state.lots[sq]!.owner, square: sq, level: state.lots[sq]!.level });
      return;
    }
    case "property/suspendCharters": {
      const q = assertInt(ctx, action.quarters, "quarters", 1, 1000);
      p.charterSuspendedUntil[action.seat] = state.clock.quarter + q - 1;
      ctx.emit({ type: "property/modifierChanged", what: `chartersSuspended:${action.seat}`, ward: null, value: p.charterSuspendedUntil[action.seat]! });
      return;
    }

    // ---------------------------------------------------------------- INTERNAL: banking / contracts
    case "property/liquidate": {
      const sq = assertOwnable(ctx, action.square);
      if (inAuction(state, sq)) ctx.fail("PROPERTY_IN_AUCTION", "that lot is already being auctioned");
      if (!["foreclosure", "receivership", "bankruptcy", "other"].includes(action.reason)) ctx.fail("INVALID_ARGUMENT", `bad reason ${String(action.reason)}`);
      if (!["keep", "city", "creditor"].includes(action.ifUnsold)) ctx.fail("INVALID_ARGUMENT", `bad ifUnsold ${String(action.ifUnsold)}`);
      const claims = (action.claims ?? []).map((c) => {
        if (!Number.isSafeInteger(c.cents) || c.cents < 0) ctx.fail("INVALID_ARGUMENT", "claim cents must be non-negative integers");
        if (state.ledger.cash[c.to] === undefined) ctx.fail("UNKNOWN_ACCOUNT", `no account ${c.to}`);
        return { to: c.to, cents: c.cents, ref: c.ref ?? null };
      });
      if (action.proceedsTo !== null && state.ledger.cash[action.proceedsTo] === undefined) ctx.fail("UNKNOWN_ACCOUNT", `no account ${action.proceedsTo}`);
      openSealed(state, ctx, { square: sq, reason: action.reason, claims, proceedsTo: action.proceedsTo, ifUnsold: action.ifUnsold });
      return;
    }
    case "property/sellBuildings": {
      const sq = assertOwnable(ctx, action.square);
      if (!streetSquare(sq)) ctx.fail("PROPERTY_NOT_A_STREET", "only streets have buildings");
      sellAllBuildings(state, ctx, sq, DEMOLITION_REFUND_BP);
      return;
    }
    case "property/transferDeed": {
      const sq = assertOwnable(ctx, action.square);
      if (inAuction(state, sq)) ctx.fail("PROPERTY_IN_AUCTION", "that lot is being auctioned");
      if (state.ledger.cash[action.to] === undefined) ctx.fail("UNKNOWN_ACCOUNT", `no account ${action.to}`);
      if (state.lots[sq]!.owner === action.to) ctx.fail("ILLEGAL_ACTION", "already the owner");
      moveDeed(state, ctx, sq, action.to, 0);
      return;
    }
    case "property/applyPositionPayment": {
      const pos = getPosition(state, action.position);
      if (pos.module !== "property" || pos.status !== "open") ctx.fail("ILLEGAL_ACTION", `${action.position} is not an open property position`);
      const c = assertInt(ctx, action.cents, "cents", 0, Number.MAX_SAFE_INTEGER);
      // Edition 3: unpaid street rent the receiver pays the landlord owes the ward levy, as if paid on landing.
      if (pos.kind === UNPAID_RENT && c > 0 && isSeatId(pos.creditor) && (pos.terms as Record<string, unknown>)["rentKind"] === "rent") {
        const sq = Number((pos.terms as Record<string, unknown>)["square"]);
        const levy = wardLevyOf(state, sq, Math.min(c, pos.principal));
        if (levy && levy.cents > 0) {
          ctx.transfer(pos.creditor, "ECONOMY", levy.cents, "property:wardLevy", { ref: String(sq), allowNegative: true });
          if (ctx.hasModule("bourse")) ctx.dispatch({ type: "bourse/wardLevy", ticker: levy.ticker, cents: levy.cents });
        }
      }
      reducePosition(state, pos, c);
      return;
    }
    default:
      ctx.fail("UNKNOWN_ACTION", `property does not handle ${(action as { type: string }).type}`);
  }
}

// ------------------------------------------------------------------ Net worth (ECONOMY_MATH §11)

export function propertyNetWorth(state: Readonly<GameState>, entity: EntityId): Cents {
  let nw = 0;
  for (const l of state.lots) if (l.owner === entity) nw += assessedValue(state, l.square);
  // A level still under scaffolding is not yet a building (GAME_DESIGN §2: construction takes
  // one turn): count its spend at cost, not marked up by the ward's LVI, so building on the
  // last turn cannot raise a score (ECONOMY_MATH §13.9; audit).
  for (const c of pstate(state).construction) {
    if (state.lots[c.square]?.owner !== entity) continue;
    const uplift = mulDivHalfEven([c.cost, lviOf(state, c.square)], 1000) - c.cost;
    if (uplift > 0) nw -= uplift;
  }
  if (powerStationHolder(state) === entity) nw += UTILITY_PRICE;
  // Auction bids held in escrow are still the bidder's money.
  for (const a of pstate(state).auctions) if (a.kind === "english" && a.escrow && a.escrow.seat === entity) nw += a.escrow.cents;
  for (const pos of propertyPositions(state)) {
    const claim = positionClaim(state, pos);
    if (pos.creditor === entity) nw += claim;
    // An unpaid landing fee still held in escrow is already out of the tenant's cash.
    if (pos.debtor === entity) nw -= pos.kind === UNPAID_RENT ? claim - escrowOf(pos) : claim;
  }
  return nw;
}

// ------------------------------------------------------------------ Monopolist victory (§16.2)

/** Hold 3 Ward Charters plus a utility, plus a majority stake in 2 listed companies. */
export function isMonopolist(state: Readonly<GameState>, seat: SeatId): boolean {
  if (chartersSuspended(state, seat)) return false; // Indictment: the charters are suspended
  if (chartersOf(state, seat).length < 3) return false;
  if (!UTILITIES.some((u) => utilityHolder(state, u.id) === seat)) return false;
  let majorities = 0;
  for (const c of LISTED_COMPANIES) {
    const out = state.shares.outstanding[c.ticker] ?? 0;
    if (out > 0 && sharesOf(state as GameState, seat, c.ticker) * 2 > out) majorities += 1;
  }
  return majorities >= 2;
}

function victoryCheck(state: Readonly<GameState>): VictoryResult | null {
  if (!state.config.instantVictories.includes("monopolist")) return null;
  // Edition 3 (the Mayoralty): there is no Monopolist victory, whatever the config lists.
  if (mayoralty(state.config)) return null;
  for (const s of state.seats) if (s.status === "active" && isMonopolist(state, s.id)) return { winner: s.id, reason: "Monopolist: three Ward Charters, a utility and two controlling stakes" };
  return null;
}

// ------------------------------------------------------------------ Hook wrappers: read the inboxes first, refresh the mirrors last

function handle(state: GameState, action: PropertyAction, ctx: ModuleContext): void {
  syncInbox(state, ctx);
  handleAction(state, action, ctx);
  syncMirrors(state);
}

function onLand(state: GameState, seat: SeatId, sq: number, ctx: ModuleContext): void {
  syncInbox(state, ctx);
  landOnSquare(state, seat, sq, ctx);
  syncMirrors(state);
}

function onTurnStart(state: GameState, seat: SeatId, ctx: ModuleContext): void {
  syncInbox(state, ctx);
  startTurn(state, seat, ctx);
  if (mayoralty(state.config)) settleUnpaidRent(state, ctx);
  syncMirrors(state);
}

function onCloseOfBusiness(state: GameState, _seat: SeatId, step: CloseOfBusinessStep, ctx: ModuleContext): void {
  if (step !== "shortfall" || !mayoralty(state.config)) return;
  settleUnpaidRent(state, ctx);
}

/** A bankrupt tenant's unpaid fees are lost (the receiver has paid what the estate could); a bankrupt landlord's pass to the city. */
function unpaidRentOnBankruptcy(state: GameState, seat: SeatId, ctx: ModuleContext): void {
  for (const p of propertyPositions(state, UNPAID_RENT)) {
    if (p.debtor === seat) {
      const held = escrowOf(p);
      if (held > 0) ctx.transfer("ESCROW", "EXCHEQUER", held, "property:unpaidRentRecall", { ref: p.id });
      (p.terms as Record<string, unknown>)["escrowCents"] = 0;
      closePosition(state, p.id, "defaulted");
    } else if (p.creditor === seat) p.creditor = "EXCHEQUER";
  }
}

function onQuarterEnd(state: GameState, step: QuarterStep, ctx: ModuleContext): void {
  syncInbox(state, ctx);
  runQuarterStep(state, step, ctx);
  syncMirrors(state);
}

function onGameStart(state: GameState): void {
  syncMirrors(state);
}

// ------------------------------------------------------------------ The module

export const propertyModule = defineModule({
  name: "property",
  initState: (config) => initialPropertyState(config),
  internalActions: PROPERTY_INTERNAL_ACTIONS,
  answerActions: PROPERTY_ANSWER_ACTIONS,
  handle,
  onGameStart,
  onLand,
  onTurnStart,
  onQuarterEnd,
  onCloseOfBusiness,
  onSeatBankrupt: (state, seat, ctx) => {
    if (mayoralty(state.config)) unpaidRentOnBankruptcy(state as GameState, seat, ctx);
    pruneBankruptBidders(state as GameState, ctx);
    syncMirrors(state as GameState);
  },
  netWorthContribution: propertyNetWorth,
  availableActions: (state, seat) => propertyDocket(state as GameState, seat),
  docketLines: (state, seat) =>
    explainPropertyActions(state as GameState, seat).map((l) => ({
      action: l.action,
      label: l.label,
      group: l.group,
      hint: l.effect,
      available: l.available,
      reason: l.reason,
      ...(l.cost !== null ? { cost: l.cost } : {}),
    })),
  victoryCheck,
});

/** Convenience for other modules: utility id of a board square. */
export { utilityOfSquare };
