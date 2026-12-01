/**
 * The events module: the Gazette, Ministry Memo and Market Tip decks (§17), the
 * Conditions system (§8.1), the Debtors' Gaol (§8.2), the Infirmary (§8.3), crime
 * and police (§11.4), insurance (§11.5), tenant strikes (§11.2), disasters and
 * riots (§11.6, §9.7), and the Assessor's Office and Luxury Levy squares (§3.5).
 *
 * Other modules: read rules through ./queries (pure helpers), drive this module
 * through the internal actions in ./actions (INTERNAL_ACTIONS), and consume the
 * effect outbox with effectsFor(state, '<you>', lastSeq).
 */
import { GAZETTE_SQUARES, MEMO_SQUARES, SQUARE_ASSESSOR, SQUARE_BOURSE, SQUARE_LUXURY_LEVY } from "../../core/board";
import { seatIdOf } from "../../core/config";
import { defineModule, type ModuleContext } from "../../core/module";
import type { EntityId, GameState, SeatId } from "../../core/types";
import { createRng } from "../../math/rng";
import { ANSWER_ACTIONS, INTERNAL_ACTIONS, PLAYER_ACTIONS, type EventsAction, type EventsPlayerAction } from "./actions";
import { closePosition, removePosition } from "../../core/tables";
import { CRIME_START, FLOWERS_COST, FLOWERS_REPUTATION, CONCEDE_QUARTERS, CONCEDE_REPUTATION, STRIKEBREAKERS_COST, STRIKEBREAKERS_MOOD, STRIKEBREAKERS_SCANDAL, STRIKEBREAKERS_SUCCESS_BP, TENDER_PAYMENT, TENDER_QUARTERS } from "./constants";
import { appealChanceBp, availableEventsActions, eventsDocket, gateFor, lawyerFee } from "./docket";
import { drawAndResolve } from "./effects";
import {
  addCondition,
  addModifier,
  adjustCrime,
  assessorTax,
  buyPolicy,
  chance,
  dropPolicy,
  endStrike,
  ev,
  fireClaim,
  freshDeck,
  drawTip,
  luxuryLevy,
  moodShift,
  newSeatEvents,
  openTenderContract,
  positionValue,
  printGazette,
  pruneTimed,
  publish,
  rec,
  releaseFromGaol,
  removeCondition,
  renewPolicies,
  rentGuaranteeClaim,
  reputationShift,
  rollBreakIns,
  rollDisasters,
  rollStrikes,
  scandalShift,
  sendToGaol,
  sendToInfirmary,
  servicePositions,
  syncMirrors,
  deliverDue,
  startStrike,
  strikeLandingClaim,
  tickQuarterConditions,
  tickTurnConditions,
  triggerDisaster,
  updateCrime,
} from "./logic";
import { effectiveRentPolicy, restrictions } from "./queries";
import { mayoralty } from "../../core/edition";
import { RENT_POLICIES } from "./constants";
import { damageBuilding, endPastTenantStrikes } from "./logic";
import type { EventsState } from "./state";

export * from "./queries";
export { INTERNAL_ACTIONS } from "./actions";
export type * from "./actions";
export type * from "./state";
export { GAZETTE_CARDS, MEMO_CARDS, TIP_CARDS } from "./cards";
export { eventsDocket, type EventsDocketLine } from "./docket";
export { estimateNetWorth, burdenMillis, strikeChanceBp, disasterChanceBp, firePremium, rentGuaranteePremium, tipTruthBp } from "./logic";

function initState(config: GameState["config"], rng: (s: string) => ReturnType<typeof createRng>): EventsState {
  const cards = rng("cards");
  const seats: EventsState["seats"] = {};
  const conditions: EventsState["conditions"] = {};
  const inGaol: EventsState["inGaol"] = {};
  config.seats.forEach((_, i) => {
    const id = seatIdOf(i);
    seats[id] = newSeatEvents();
    conditions[id] = [];
    inGaol[id] = false;
  });
  return {
    decks: { gazette: freshDeck(cards, "gazette"), memo: freshDeck(cards, "memo"), tip: freshDeck(cards, "tip") },
    seats,
    conditions,
    inGaol,
    crime: [...CRIME_START],
    towersAtLastUpdate: [0, 0, 0, 0, 0, 0, 0, 0],
    strikes: [],
    modifiers: [],
    cityConditions: [],
    outageWards: [],
    upkeepSkipped: {},
    policies: [],
    effects: [],
    effectSeq: 0,
    tender: null,
    inputs: {
      cyclePhase: null,
      mood: null,
      blightedWards: null,
      gentrifiedWards: null,
      rentPolicy: null,
      harbourmasterWards: null,
      policeBudgetCrimeDelta: null,
      baseRateBp: null,
    },
    headlines: [],
    editions: [],
    lastDisaster: null,
  };
}

function isPlayerAction(a: EventsAction): a is EventsPlayerAction {
  return !(INTERNAL_ACTIONS as readonly string[]).includes(a.type);
}

function settleTender(st: GameState, ctx: ModuleContext): void {
  const t = ev(st).tender;
  if (!t) return;
  const p = st.pending.find((x) => x.id === t.pendingId);
  // Seats that went bankrupt while the tender was open no longer bid.
  const seats = (t.seats ?? (p ? p.seats : [])).filter((s) => st.seats.some((x) => x.id === s && x.status === "active"));
  const waiting = seats.filter((s) => t.bids[s] === undefined);
  if (waiting.length > 0) {
    // Keep the decision naming only the seats still to bid (who the table is waiting on).
    if (t.seats && p && (p.seats.length !== waiting.length || p.seats.some((s, i) => s !== waiting[i]))) ctx.updatePending(p.id, { seats: waiting });
    return;
  }
  // Highest bid wins; ties go to the first seat in turn order starting with the drawer.
  const n = st.seats.length;
  const start = st.seats.findIndex((s) => s.id === t.drawer);
  const order = Array.from({ length: n }, (_, k) => st.seats[(start + k) % n]!.id).filter((s) => seats.includes(s));
  const ranked = order
    .map((s, i) => ({ s, bid: t.bids[s] ?? 0, i }))
    .filter((x) => x.bid > 0)
    .sort((a, b) => b.bid - a.bid || a.i - b.i);
  let winner: SeatId | null = null;
  let paid = 0;
  for (const r of ranked) {
    // Cash may have moved since the bid was sealed; a winner who cannot pay forfeits.
    if ((st.ledger.cash[r.s] ?? 0) < r.bid) continue;
    ctx.transfer(r.s, "EXCHEQUER", r.bid, "events:tender");
    openTenderContract(st, r.s, TENDER_PAYMENT, TENDER_QUARTERS);
    winner = r.s;
    paid = r.bid;
    break;
  }
  ev(st).tender = null;
  if (p) ctx.resolvePending(p.id);
  ctx.emit({ type: "events/tenderAwarded", winner, cents: paid });
}

function handlePlayer(st: GameState, a: EventsPlayerAction, ctx: ModuleContext): void {
  const reason = gateFor(st, a);
  if (reason !== null) {
    const code =
      a.type === "events/tenderBid" || a.type === "events/assessorChoice"
        ? reason.startsWith("Needs")
          ? "INSUFFICIENT_FUNDS"
          : "ILLEGAL_ACTION"
        : reason.startsWith("Needs")
          ? "INSUFFICIENT_FUNDS"
          : reason.startsWith("Only")
            ? "WRONG_PHASE"
            : "ILLEGAL_ACTION";
    ctx.fail(code, reason);
  }
  const seat = a.seat;
  switch (a.type) {
    case "events/assessorChoice": {
      const p = ctx.myPending().find((x) => x.kind === "assessor" && x.seats.includes(seat))!;
      ctx.resolvePending(p.id);
      assessorTax(st, ctx, seat, a.choice);
      return;
    }
    case "events/setAssessorPreference":
      rec(st, seat).assessorPreference = a.preference;
      return;
    case "events/payBail": {
      const g = rec(st, seat).gaol!;
      releaseFromGaol(st, ctx, seat, "bail", g.bail, false);
      return;
    }
    case "events/lawyerAppeal": {
      const g = rec(st, seat).gaol!;
      const fee = lawyerFee(st, seat, a.tier);
      const chanceBp = appealChanceBp(st, seat, a.tier);
      ctx.transfer(seat, "ECONOMY", fee, "events:lawyer");
      g.lastAppealTurn = st.turn.turnNumber;
      const success = chance(ctx, chanceBp);
      ctx.emit({ type: "events/appealHeard", seat, tier: a.tier, fee, chanceBp, success });
      if (success) releaseFromGaol(st, ctx, seat, "appeal", 0, false);
      return;
    }
    case "events/buyInsurance":
      buyPolicy(st, ctx, seat, a.policy, a.target);
      return;
    case "events/cancelInsurance":
      dropPolicy(st, ctx, a.policyId, "cancelled");
      return;
    case "events/concedeStrike": {
      // Edition 3 (docs/MAYORALTY.md §6 row 5): conceding steps the rent policy down one (Fair → Benevolent), not to Fair.
      const was = effectiveRentPolicy(st, a.ward);
      const policy = mayoralty(st.config) ? RENT_POLICIES[Math.max(0, RENT_POLICIES.indexOf(was) - 1)]! : "fair";
      endStrike(st, ctx, a.ward, "conceded");
      addModifier(st, ctx, {
        kind: "rentPolicyLock",
        wards: [a.ward],
        value: 0,
        policy,
        untilRound: null,
        untilTurn: null,
        untilQuarter: st.clock.quarter + CONCEDE_QUARTERS + 1,
        source: `concede:${a.ward}`,
      });
      publish(st, ctx, "property", "setRentPolicy", { ward: a.ward, policy, quarters: CONCEDE_QUARTERS }, `concede:${a.ward}`);
      reputationShift(st, ctx, seat, CONCEDE_REPUTATION, `concede:${a.ward}`);
      return;
    }
    case "events/hireStrikebreakers": {
      ctx.transfer(seat, "ECONOMY", STRIKEBREAKERS_COST, "events:strikebreakers", { ref: String(a.ward) });
      const s = ev(st).strikes.find((x) => x.ward === a.ward)!;
      s.strikebreakersTried = true;
      scandalShift(st, ctx, seat, STRIKEBREAKERS_SCANDAL, `strikebreakers:${a.ward}`);
      moodShift(st, ctx, STRIKEBREAKERS_MOOD, `strikebreakers:${a.ward}`);
      if (chance(ctx, STRIKEBREAKERS_SUCCESS_BP)) endStrike(st, ctx, a.ward, "broken");
      return;
    }
    case "events/tenderBid":
      ev(st).tender!.bids[seat] = a.cents;
      settleTender(st, ctx);
      return;
    case "events/sendFlowers": {
      ctx.transfer(seat, "ECONOMY", FLOWERS_COST, "events:flowers", { ref: a.to });
      rec(st, a.to).infirmary!.flowersFrom.push(seat);
      reputationShift(st, ctx, seat, FLOWERS_REPUTATION, `flowers:${a.to}`);
      ctx.emit({ type: "events/flowersSent", from: seat, to: a.to });
      return;
    }
  }
}

function requireSeat(st: GameState, ctx: ModuleContext, seat: unknown): SeatId {
  if (typeof seat !== "string" || !st.seats.some((s) => s.id === seat)) ctx.fail("INVALID_ARGUMENT", `no seat ${String(seat)}`);
  return seat as SeatId;
}

function requireWard(ctx: ModuleContext, ward: unknown): number {
  if (typeof ward !== "number" || !Number.isInteger(ward) || ward < 1 || ward > 8) ctx.fail("INVALID_ARGUMENT", `bad ward ${String(ward)}`);
  return ward as number;
}

function handleInternal(st: GameState, a: Exclude<EventsAction, EventsPlayerAction>, ctx: ModuleContext): void {
  switch (a.type) {
    case "events/drawCard": {
      const seat = requireSeat(st, ctx, a.seat);
      if (a.deck === "tip") drawTip(st, ctx, seat, a.source ?? "card");
      else if (a.deck === "gazette" || a.deck === "memo") drawAndResolve(st, ctx, seat, a.deck);
      else ctx.fail("INVALID_ARGUMENT", `unknown deck ${String(a.deck)}`);
      return;
    }
    case "events/addCondition": {
      const seat = requireSeat(st, ctx, a.seat);
      if (a.condition === "inGaol") return sendToGaol(st, ctx, seat, "other");
      if (a.duration !== undefined && (!Number.isInteger(a.duration) || a.duration < 1)) ctx.fail("INVALID_ARGUMENT", "duration must be a positive integer");
      addCondition(st, ctx, seat, a.condition, a.source ?? "external", a.duration ?? null);
      return;
    }
    case "events/removeCondition": {
      const seat = requireSeat(st, ctx, a.seat);
      if (a.condition === "inGaol") return releaseFromGaol(st, ctx, seat, a.reason ?? "released", 0, false);
      removeCondition(st, ctx, seat, a.condition, a.reason ?? "resolved");
      return;
    }
    case "events/sendToGaol":
      return sendToGaol(st, ctx, requireSeat(st, ctx, a.seat), a.offence);
    case "events/release":
      return releaseFromGaol(st, ctx, requireSeat(st, ctx, a.seat), a.reason, 0, false);
    case "events/pardon": {
      const seat = requireSeat(st, ctx, a.seat);
      const r = rec(st, seat);
      if (!r.gaol) ctx.fail("ILLEGAL_ACTION", `${seat} is not in the Gaol`);
      if (r.lastPardonYear === st.clock.year) ctx.fail("ILLEGAL_ACTION", "one pardon per year per seat");
      // Politics checks the Mayor's disposition and charges influence and scandal (politics/chargePardon).
      r.lastPardonYear = st.clock.year;
      releaseFromGaol(st, ctx, seat, "pardon", 0, false);
      return;
    }
    case "events/sendToInfirmary":
      return sendToInfirmary(st, ctx, requireSeat(st, ctx, a.seat), a.cause);
    case "events/insuranceClaim": {
      const seat = requireSeat(st, ctx, a.seat);
      if (!Number.isInteger(a.levelsLost) || a.levelsLost < 0) ctx.fail("INVALID_ARGUMENT", "levelsLost must be a non-negative integer");
      fireClaim(st, ctx, seat, a.square, a.levelsLost, a.cause, a.complained ?? false);
      return;
    }
    case "events/rentLost": {
      const seat = requireSeat(st, ctx, a.seat);
      const ward = requireWard(ctx, a.ward);
      if (!Number.isSafeInteger(a.cents) || a.cents < 0) ctx.fail("INVALID_ARGUMENT", "cents must be non-negative integer cents");
      rentGuaranteeClaim(st, ctx, seat, ward, a.cents, a.cause);
      return;
    }
    case "events/reportOutage": {
      const wards = a.ward === null ? [1, 2, 3, 4, 5, 6, 7, 8] : [requireWard(ctx, a.ward)];
      for (const w of wards) if (!ev(st).outageWards.includes(w)) ev(st).outageWards.push(w);
      ev(st).outageWards.sort((x, y) => x - y);
      return;
    }
    case "events/reportUpkeepSkipped":
      ev(st).upkeepSkipped[a.utility] = st.clock.quarter;
      return;
    case "events/adjustCrime": {
      if (!Number.isInteger(a.delta)) ctx.fail("INVALID_ARGUMENT", "delta must be an integer");
      const wards = a.ward === null ? [1, 2, 3, 4, 5, 6, 7, 8] : [requireWard(ctx, a.ward)];
      for (const w of wards) adjustCrime(st, w, a.delta);
      return;
    }
    case "events/setInputs": {
      const inp = ev(st).inputs;
      for (const k of Object.keys(a.inputs) as (keyof typeof inp)[]) {
        const v = a.inputs[k];
        if (v !== undefined) (inp as unknown as Record<string, unknown>)[k] = v === null ? null : JSON.parse(JSON.stringify(v));
      }
      return;
    }
    case "events/policePayoff":
      rec(st, requireSeat(st, ctx, a.seat)).policePayoffThroughQuarter = a.throughQuarter;
      return;
    case "events/triggerDisaster":
      return triggerDisaster(st, ctx, a.kind, "dispatch");
    case "events/startStrike": {
      const ward = requireWard(ctx, a.ward);
      if (!Number.isInteger(a.rounds) || a.rounds < 1) ctx.fail("INVALID_ARGUMENT", "rounds must be a positive integer");
      startStrike(st, ctx, ward, a.rounds, a.cause);
      return;
    }
    case "events/endStrike":
      endStrike(st, ctx, requireWard(ctx, a.ward), a.reason);
      return;
    case "events/damageBuilding": {
      if (!Number.isInteger(a.square) || a.square < 0 || a.square > 39) ctx.fail("INVALID_ARGUMENT", "bad square");
      if (!Number.isInteger(a.levels) || a.levels < 1) ctx.fail("INVALID_ARGUMENT", "levels must be a positive integer");
      damageBuilding(st, ctx, a.square, a.levels, a.cause);
      return;
    }
    case "events/settleClaim": {
      const p = st.positions[a.position];
      if (!p || p.module !== "events") ctx.fail("INVALID_ARGUMENT", `no events position ${a.position}`);
      if (p.status !== "open") return;
      const paid = Math.max(0, Math.min(p.principal, Math.floor(a.paidCents)));
      p.principal -= paid;
      if (p.principal === 0) {
        closePosition(st, p.id, "closed");
        removePosition(st, p.id);
      }
      return;
    }
  }
}

export const eventsModule = defineModule({
  name: "events",
  internalActions: INTERNAL_ACTIONS,
  answerActions: ANSWER_ACTIONS,
  initState: (config, rng) => initState(config, rng),

  handle(state, action, ctx) {
    const type = (action as { type: string }).type;
    if (!(PLAYER_ACTIONS as readonly string[]).includes(type) && !(INTERNAL_ACTIONS as readonly string[]).includes(type))
      ctx.fail("UNKNOWN_ACTION", `events does not handle ${type}`);
    if (isPlayerAction(action)) handlePlayer(state, action, ctx);
    else handleInternal(state, action, ctx);
    settleTender(state, ctx);
    syncMirrors(state, ctx);
  },

  onTurnStart(state, seat, ctx) {
    pruneTimed(state, ctx);
    deliverDue(state, ctx);
    const r = restrictions(state, seat);
    if (!r.mayRoll) {
      const reason = rec(state, seat).conditions.find((c) => c.kind === "injured" || c.kind === "inHiding")!.kind;
      ctx.forfeitRoll(seat);
      ctx.emit({ type: "events/rollSkipped", seat, reason });
    }
    syncMirrors(state, ctx);
  },

  interceptRoll(state, roll, ctx) {
    const r = rec(state, roll.seat);
    if (r.gaol) {
      r.gaol.attempts += 1;
      ctx.emit({ type: "events/gaolAttempt", seat: roll.seat, attempt: r.gaol.attempts, doubles: roll.doubles });
      if (roll.doubles) {
        releaseFromGaol(state, ctx, roll.seat, "doubles", 0, false);
        syncMirrors(state, ctx);
        return { move: true, extraRoll: false };
      }
      return { move: false };
    }
    // A condition picked up after the morning post (e.g. at the desk) still stops the token.
    if (!restrictions(state, roll.seat).mayRoll) return { move: false };
    return undefined;
  },

  onThreeDoubles(state, seat, ctx) {
    sendToGaol(state, ctx, seat, "irregularAccounting");
    syncMirrors(state, ctx);
  },

  onLand(state, seat, sq, ctx) {
    if (GAZETTE_SQUARES.includes(sq)) drawAndResolve(state, ctx, seat, "gazette");
    else if (MEMO_SQUARES.includes(sq)) drawAndResolve(state, ctx, seat, "memo");
    else if (sq === SQUARE_BOURSE) drawTip(state, ctx, seat, "bourse");
    else if (sq === SQUARE_ASSESSOR) {
      const pref = rec(state, seat).assessorPreference;
      if (pref === "ask") ctx.addPending({ kind: "assessor", seats: [seat], data: { square: SQUARE_ASSESSOR } });
      else assessorTax(state, ctx, seat, pref);
    } else if (sq === SQUARE_LUXURY_LEVY) luxuryLevy(state, ctx, seat);
    else strikeLandingClaim(state, ctx, seat, sq);
    syncMirrors(state, ctx);
  },

  onCloseOfBusiness(state, seat, step, ctx) {
    if (step !== "conditions") return;
    tickTurnConditions(state, ctx, seat);
    syncMirrors(state, ctx);
  },

  onTurnEnd(state, _seat, ctx) {
    pruneTimed(state, ctx);
  },

  onQuarterEnd(state, step, ctx) {
    switch (step) {
      case "debtService":
        // Secret effects held through the quarter (true Market Tips) land first,
        // before earnings (step 4) and the Exchequer (step 8) read them.
        deliverDue(state, ctx, true);
        servicePositions(state, ctx);
        break;
      case "cityIndices":
        updateCrime(state, ctx);
        break;
      case "strikesDisasters":
        // Edition 3: last quarter-end's tenants' strikes have run their course.
        if (mayoralty(state.config)) endPastTenantStrikes(state, ctx);
        rollStrikes(state, ctx);
        rollBreakIns(state, ctx);
        rollDisasters(state, ctx);
        break;
      case "gazette":
        tickQuarterConditions(state, ctx);
        renewPolicies(state, ctx);
        pruneTimed(state, ctx);
        printGazette(state, ctx);
        break;
      default:
        return;
    }
    syncMirrors(state, ctx);
  },

  netWorthContribution(state, entity: EntityId) {
    let v = 0;
    for (const id of Object.keys(state.positions)) {
      const p = state.positions[id]!;
      if (p.module !== "events" || p.status !== "open") continue;
      if (p.creditor === entity) v += positionValue(state, p);
      if (p.debtor === entity) v -= positionValue(state, p);
    }
    return v;
  },

  availableActions(state, seat) {
    return availableEventsActions(state, seat);
  },

  docketLines(state, seat) {
    return eventsDocket(state, seat);
  },
});
