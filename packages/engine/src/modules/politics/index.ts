/**
 * Politics: the City Council (GAME_DESIGN §9), utilities politics (§10.2–10.5,
 * ECONOMY_MATH §8.11/§10.3) and reputation & scandal (§12).
 *
 * Other modules read politics through the query functions exported at the bottom
 * (tariffBp, landTaxRateBp, zoningCap, rentControlFactorBp, reputationOf, pPass, ...)
 * and act on it through the internal actions in POLITICS_INTERNAL_ACTIONS.
 */
import { isGrievingPublic as eventsGrievingPublic } from "../events/queries";
import { WARDS, type UtilityId, type WardId } from "../../core/board";
import { defineModule, type ModuleContext, type RngFactory } from "../../core/module";
import { setLotLevel, addLotBuildSpend } from "../../core/tables";
import type { DevLevel, EntityId, GameConfig, GameState, SeatId } from "../../core/types";
import { SEAT_IDS } from "../../core/types";
import { roundHalfEven } from "../../math/money";
import { nextFloat, nextInt, nextNormal } from "../../math/rng";
import { POLITICS_INTERNAL_ACTIONS, type PoliticsAction, type PoliticsInternalAction, type PoliticsPlayerAction } from "./actions";
import { readBlighted, readPhase } from "./bridge";
import {
  AT_LARGE_SEATS,
  BRIBE_SCANDAL,
  BRIBE_SCANDAL_REFORMER,
  CELEBRATED_QUARTERS,
  COMMEND_REPUTATION,
  COMMEND_SCANDAL,
  CONTROL_DISPOSITION,
  CONTROL_QUARTERS,
  CONTROL_SEATS,
  DECAY_BONUS_DEN,
  DECAY_BONUS_NUM,
  DECAY_SPEND_DEN,
  DECAY_SPEND_NUM,
  ELECTION_NOISE_SD,
  EXPOSE_SCANDAL,
  FRANCHISE_TERM_QUARTERS,
  GRIEVING_QUARTERS,
  MOOD_BOOM,
  MOOD_GRIEVING,
  MOOD_RIOT_BELOW,
  MUSIC_HALL_RENT_BP,
  OUTAGE_RENT_FACTOR_BP,
  PARDON_INFLUENCE_COST,
  PARDON_SCANDAL,
  PARTY_MAN_BONUS,
  PILLAR_ABOVE,
  POLITICS_STREAM,
  REFORMER_REPORT_CHANCE,
  RENT_CONTROL_FACTOR_BP,
  REPORTED_BRIBE_SCANDAL,
  REPUTATION_MISSED_PAYMENT,
  REPUTATION_QUARTER_CLEAN,
  SCANDAL_DECAY,
  SCANDAL_DECAY_REFORMER_MAYOR,
  TOP_DONOR_BONUS,
  TOP_DONOR_MIN,
  BRIBE_SCANDAL_STEP,
  NOMINEE_BONUS,
  WARD_SEATS,
  NOTORIOUS_BELOW,
  SCANDAL_VISIBLE,
} from "./constants";
import {
  controlledCount,
  hasTrait,
  incumbentShare,
  mayorOf,
  newChallenger,
  newCouncillor,
  pPass,
  randomName,
  randomTraits,
  tallyMayor,
  topDonor,
} from "./council";
import { availableActions, politicsDocket } from "./docket";
import { capitalGainsRate, filingFee, holdSitting, landTaxRate, replaceCouncillor, specProblem, zoningCapOf } from "./motions";
import { addReputation, addScandal, audit } from "./reputation";
import type { Councillor, InfrastructureProject, MotionSpec, PoliticsState } from "./state";
import {
  closeTenders,
  expectedTariff,
  isMunicipalised,
  materialiseTariffs,
  moodChange,
  outage,
  runUtilitiesStep,
  syncHolders,
  tariffBp,
  windfallLevyBp,
} from "./utilities";
import { addMotion, defaultSeatPolitics, emptyPoliticsState, isSeat, pol, polR, seatPol, seatPolR, startingReputation, untilAfter, UTILITY_IDS } from "./util";
import { notice, present, safeDispatch } from "./outbound";
import { settle } from "./sync";
import { pardonProblem, playerActionProblem } from "./validate";
import { mayoralty } from "../../core/edition";
import { checkAcclamation, councilElections, mayorVoteBar, nominate, playerMayor, race, recordSpend, takeQuarterSnapshot } from "./mayoralty";
import { pullLever, pruneUnderwriting, rollDeferredUpkeep } from "./levers";
import { burnPendingFires, callDark, gazetteExposures, harbourmasterPayoff } from "./dark";
import { adopt, collectLevies, crisisMotions, moodStep, reportLoss, strikeRanItsCourse, tableRelief } from "./crises";

// ------------------------------------------------------------------ Init

function initState(config: GameConfig, rng: RngFactory): PoliticsState {
  const r = rng(POLITICS_STREAM);
  const councillors: Councillor[] = [];
  const taken: string[] = [];
  for (let i = 0; i < WARD_SEATS + AT_LARGE_SEATS; i++) {
    const name = randomName(r, taken);
    taken.push(name);
    const ward = i < WARD_SEATS ? ((i + 1) as WardId) : null;
    councillors.push(newCouncillor(`c${i + 1}`, ward, name, randomTraits(r)));
  }
  const challengers: PoliticsState["challengers"] = {};
  const campaign: PoliticsState["campaign"] = {};
  for (const c of councillors) {
    const ch = newChallenger(r, taken);
    taken.push(ch.name);
    challengers[c.id] = ch;
    campaign[c.id] = { incumbent: {}, challenger: {} };
  }
  const seats: PoliticsState["seats"] = {};
  config.seats.forEach((s, i) => {
    seats[SEAT_IDS[i]!] = defaultSeatPolitics(startingReputation(s.background));
  });
  return { ...emptyPoliticsState(), councillors, challengers, campaign, seats };
}

function electMayor(state: GameState, ctx: ModuleContext): void {
  const p = pol(state);
  const t = tallyMayor(state);
  p.mayor = t.winner;
  for (const c of p.councillors) c.backing = 0;
  if (t.winner) ctx.emit({ type: "politics/mayorElected", councillor: t.winner, votes: t.votes[t.winner] ?? 0 });
}

function onGameStart(state: GameState, ctx: ModuleContext): void {
  const p = pol(state);
  const r = ctx.rng(POLITICS_STREAM);
  for (const s of state.seats) {
    seatPol(state, s.id);
    if (s.background === "partyMan") {
      const c = p.councillors[nextInt(r, 0, p.councillors.length - 1)]!;
      c.bonus[s.id] = (c.bonus[s.id] ?? 0) + PARTY_MAN_BONUS * 1000;
    }
  }
  electMayor(state, ctx);
  if (mayoralty(state.config)) takeQuarterSnapshot(state);
  settle(state, ctx);
}

// ------------------------------------------------------------------ Player actions

function handlePlayer(state: GameState, a: PoliticsPlayerAction, ctx: ModuleContext): void {
  const problem = playerActionProblem(state, a);
  if (problem) ctx.fail(problem.code, problem.msg);
  const p = pol(state);
  const seat = a.seat;
  switch (a.type) {
    case "politics/table": {
      const fee = a.bidCents ?? filingFee(a.motion);
      ctx.transfer(seat, "EXCHEQUER", fee, "politics:filingFee");
      seatPol(state, seat).lastTabledQuarter = state.clock.quarter;
      addMotion(state, ctx, a.motion, seat, fee);
      return;
    }
    case "politics/stance": {
      const m = p.agenda.find((x) => x.id === a.motion)!;
      m.stances[seat] = a.stance;
      ctx.emit({ type: "politics/stanceDeclared", motion: m.id, seat, stance: a.stance });
      // A declared stance is the seat's vote on that item for vote_with clauses (GAME_DESIGN §13).
      safeDispatch(ctx, { type: "contracts/voteCast", party: seat, item: m.id, vote: a.stance > 0 ? "yes" : a.stance < 0 ? "no" : "abstain" });
      return;
    }
    case "politics/lobby": {
      const c = p.councillors.find((x) => x.id === a.councillor)!;
      ctx.transfer(seat, "ECONOMY", a.cents, "politics:lobbying", { ref: c.id });
      c.lobby[seat] = (c.lobby[seat] ?? 0) + a.cents;
      if (mayoralty(state.config)) recordSpend(state, c.id, seat, a.cents);
      ctx.emit({ type: "politics/lobbied", seat, councillor: c.id, cents: a.cents });
      return;
    }
    case "politics/donate": {
      const c = p.councillors.find((x) => x.id === a.councillor)!;
      ctx.transfer(seat, "ECONOMY", a.cents, "politics:donation", { ref: c.id });
      c.donations[seat] = (c.donations[seat] ?? 0) + a.cents;
      if (mayoralty(state.config)) recordSpend(state, c.id, seat, a.cents);
      ctx.emit({ type: "politics/donated", seat, councillor: c.id, cents: a.cents });
      return;
    }
    case "politics/backMayor": {
      const c = p.councillors.find((x) => x.id === a.councillor)!;
      ctx.transfer(seat, "ECONOMY", a.cents, "politics:mayoralBacking", { ref: c.id });
      c.backing += a.cents;
      c.donations[seat] = (c.donations[seat] ?? 0) + a.cents;
      if (mayoralty(state.config)) recordSpend(state, c.id, seat, a.cents);
      ctx.emit({ type: "politics/mayorBacked", seat, councillor: c.id, cents: a.cents });
      return;
    }
    case "politics/bribe": {
      const c = p.councillors.find((x) => x.id === a.councillor)!;
      const m = p.agenda.find((x) => x.id === a.motion)!;
      ctx.transfer(seat, "ECONOMY", a.cents, "politics:bribe", { ref: c.id });
      p.bribeLog.push({ seat, councillor: c.id, cents: a.cents, quarter: state.clock.quarter });
      const reformer = hasTrait(c, "reformer");
      const reported = reformer && nextFloat(ctx.rng(POLITICS_STREAM)) < REFORMER_REPORT_CHANCE;
      if (!reported) m.bribes.push({ seat, councillor: c.id, side: a.side, cents: a.cents });
      ctx.emit({ type: "politics/bribed", seat, councillor: c.id, motion: m.id, cents: a.cents, reported });
      // Edition 3 (§2.6): +5 (+15 to a Reformer) for each ƒ250 or part of it.
      const units = mayoralty(state.config) ? Math.max(1, Math.ceil(a.cents / BRIBE_SCANDAL_STEP)) : 1;
      addScandal(state, ctx, seat, (reformer ? BRIBE_SCANDAL_REFORMER : BRIBE_SCANDAL) * units, "bribe");
      if (reported) addScandal(state, ctx, seat, REPORTED_BRIBE_SCANDAL, "bribe reported to the Gazette");
      return;
    }
    case "politics/campaign": {
      const book = (p.campaign[a.councillor] ??= { incumbent: {}, challenger: {} });
      ctx.transfer(seat, "ECONOMY", a.cents, "politics:campaign", { ref: a.councillor });
      const side = book[a.side];
      side[seat] = (side[seat] ?? 0) + a.cents;
      ctx.emit({ type: "politics/campaignSpent", seat, councillor: a.councillor, side: a.side, cents: a.cents });
      return;
    }
    case "politics/editorial": {
      const m = p.agenda.find((x) => x.id === a.motion)!;
      m.editorial = a.slant;
      m.editorialBy = seat;
      p.editorialQuarter = state.clock.quarter;
      ctx.emit({ type: "politics/editorial", seat, motion: m.id, slant: a.slant });
      return;
    }
    case "politics/setUpkeep":
      p.utilities[a.utility].skipUpkeep = a.skip;
      return;
    case "politics/requestPardon":
      chargePardon(state, ctx, seat);
      ctx.dispatch({ type: "events/pardon", seat } as unknown as import("../../core/types").Action);
      return;
    case "politics/nominate":
      nominate(state, ctx, seat, a.ward, a.traits);
      return;
    case "politics/lever":
      pullLever(state, ctx, seat, a);
      return;
    case "politics/dark":
      callDark(state, ctx, seat, a.tool, a.tool === "police" ? null : (a.target as number));
      return;
    case "politics/adopt":
      adopt(state, ctx, seat, a.motion);
      return;
    case "politics/tenderBid": {
      const t = p.tenders.find((x) => x.utility === a.utility)!;
      ctx.transfer(seat, "ESCROW", a.feeCents, "politics:tenderDeposit", { ref: a.utility });
      t.bids.push({ seat, feeCents: a.feeCents, promisedTBp: a.promisedTBp, seq: t.bids.length + 1 });
      ctx.emit({ type: "politics/tenderBid", utility: a.utility, seat });
      return;
    }
  }
}

// ------------------------------------------------------------------ Internal actions (other modules' API)

function chargePardon(state: GameState, ctx: ModuleContext, seat: SeatId): void {
  const why = pardonProblem(state, seat);
  if (why) ctx.fail("POLITICS_NO_PARDON", why);
  const p = pol(state);
  const mayor = p.councillors.find((c) => c.id === p.mayor)!;
  mayor.bonus[seat] = (mayor.bonus[seat] ?? 0) - PARDON_INFLUENCE_COST * 1000;
  seatPol(state, seat).pardonYear = state.clock.year;
  addScandal(state, ctx, seat, PARDON_SCANDAL, "Mayor's pardon");
  ctx.emit({ type: "politics/pardonCharged", seat });
}

/** Event-motion aliases used by the events module's cards. */
function eventMotionSpec(a: Extract<PoliticsInternalAction, { type: "politics/tableEventMotion" }>): MotionSpec | null {
  if (a.motion && typeof a.motion === "object") return a.motion;
  switch (a.motion) {
    case "capitalGainsBill":
    case "capitalGains":
      return { kind: "capitalGains" };
    case "infrastructureBill":
    case "infrastructure": {
      const project = (a.project ?? "airshipMast") as InfrastructureProject;
      const ward = typeof a.ward === "number" ? (a.ward as WardId) : null;
      return { kind: "infrastructure", project, ward };
    }
    case "publicHoliday":
      return { kind: "publicHoliday" };
    case "investigation":
      return a.target ? { kind: "investigation", target: a.target, stage: 1 } : null;
    default:
      return null;
  }
}

function needSeat(state: GameState, ctx: ModuleContext, seat: unknown): SeatId {
  if (!isSeat(seat) || !state.seats.some((s) => s.id === seat)) ctx.fail("INVALID_ARGUMENT", `no seat ${String(seat)}`);
  return seat as SeatId;
}

function handleInternal(state: GameState, a: PoliticsInternalAction, ctx: ModuleContext): void {
  const p = pol(state);
  switch (a.type) {
    case "politics/adjustReputation":
      addReputation(state, ctx, needSeat(state, ctx, a.seat), a.delta, a.reason);
      return;
    case "politics/adjustScandal":
      addScandal(state, ctx, needSeat(state, ctx, a.seat), a.delta, a.reason);
      return;
    case "politics/adjustMood":
      moodChange(state, ctx, a.delta, a.reason);
      return;
    case "politics/favour":
    case "politics/antagonise": {
      const seat = needSeat(state, ctx, a.seat);
      const c = p.councillors.find((x) => x.id === a.councillor);
      if (!c) ctx.fail("INVALID_ARGUMENT", `no councillor ${a.councillor}`);
      const n = a.count ?? 1;
      if (!Number.isInteger(n) || n < 1) ctx.fail("INVALID_ARGUMENT", "count must be a positive integer");
      c.bonus[seat] = (c.bonus[seat] ?? 0) + (a.type === "politics/favour" ? 5000 : -10000) * n;
      return;
    }
    case "politics/reportMissedPayment": {
      const seat = needSeat(state, ctx, a.seat);
      seatPol(state, seat).missedPayment = true;
      addReputation(state, ctx, seat, REPUTATION_MISSED_PAYMENT, "missed payment");
      return;
    }
    case "politics/reportHiddenFlows": {
      const seat = needSeat(state, ctx, a.seat);
      if (!Number.isSafeInteger(a.cents) || a.cents < 0) ctx.fail("INVALID_ARGUMENT", "cents must be ≥ 0");
      seatPol(state, seat).hiddenFlows += a.cents;
      return;
    }
    case "politics/setFlag": {
      const sp = seatPol(state, needSeat(state, ctx, a.seat));
      if (a.flag === "frozen") sp.frozen = !!a.on;
      else if (a.flag === "noTabling") sp.noTabling = !!a.on;
      else ctx.fail("INVALID_ARGUMENT", "unknown flag");
      return;
    }
    case "politics/tableEventMotion": {
      const spec = eventMotionSpec(a);
      if (!spec) ctx.fail("INVALID_ARGUMENT", `unknown event motion ${String(a.motion)}`);
      const problem = specProblem(state, spec, null);
      if (problem) ctx.fail(problem.code, problem.msg);
      addMotion(state, ctx, spec, null, 0);
      return;
    }
    case "politics/exposeCouncillor": {
      let c = a.councillor ? p.councillors.find((x) => x.id === a.councillor && !x.vacant) : undefined;
      if (!a.councillor) {
        const corrupt = p.councillors.filter((x) => !x.vacant && x.traits.includes("corrupt"));
        if (corrupt.length > 0) c = corrupt[nextInt(ctx.rng(POLITICS_STREAM), 0, corrupt.length - 1)];
      }
      if (!c) return;
      c.vacant = true;
      if (p.mayor === c.id) p.mayor = null;
      ctx.emit({ type: "politics/councillorResigned", councillor: c.id });
      const bribers = new Set(p.bribeLog.filter((b) => b.councillor === c!.id).map((b) => b.seat));
      for (const s of state.seats) if (bribers.has(s.id)) addScandal(state, ctx, s.id, EXPOSE_SCANDAL, "Gazette exposes councillor");
      return;
    }
    case "politics/commend": {
      const seat = needSeat(state, ctx, a.seat);
      addReputation(state, ctx, seat, COMMEND_REPUTATION, "civic commendation");
      addScandal(state, ctx, seat, COMMEND_SCANDAL, "civic commendation");
      const sp = seatPol(state, seat);
      sp.celebratedUntil = Math.max(sp.celebratedUntil, untilAfter(state, CELEBRATED_QUARTERS));
      return;
    }
    case "politics/chargePardon":
      chargePardon(state, ctx, needSeat(state, ctx, a.seat));
      return;
    case "politics/forceOutage": {
      if (!UTILITY_IDS.includes(a.utility) || !p.utilities[a.utility].built) ctx.fail("INVALID_ARGUMENT", "no such utility");
      outage(state, ctx, a.utility);
      return;
    }
    case "politics/audit":
      audit(state, ctx, needSeat(state, ctx, a.seat), a.reason);
      return;
    // Edition 3 (the Mayoralty): reports from the events and banking modules. Ignored before it.
    case "politics/strikeRan":
      if (mayoralty(state.config)) strikeRanItsCourse(state, ctx, a.ward);
      return;
    case "politics/reportLoss":
      if (mayoralty(state.config) && isSeat(a.owner) && state.seats.some((s) => s.id === a.owner))
        reportLoss(state, { square: a.square, owner: a.owner, levels: a.levels, cause: a.cause, insured: a.insured });
      return;
    case "politics/policePayoffMade":
      if (mayoralty(state.config)) harbourmasterPayoff(state, ctx, needSeat(state, ctx, a.seat), a.cents);
      return;
  }
}

// ------------------------------------------------------------------ Quarter steps

function cityIndicesStep(state: GameState, ctx: ModuleContext): void {
  const p = pol(state);
  // Edition 3 (§4.1): rent policies, then the boom term, Hard Times and the pull back to 60 as one
  // line (moodStep: the terms are read from the published credit spread, never the hidden phase).
  if (mayoralty(state.config)) moodStep(state, ctx);
  else if (readPhase(state) === "boom") moodChange(state, ctx, MOOD_BOOM, "boom");
  // The events module rolls riots itself (§11.6) when it is running.
  if (p.mood < MOOD_RIOT_BELOW && !present(state, "events")) riot(state, ctx);
}

function riot(state: GameState, ctx: ModuleContext): void {
  const p = pol(state);
  const r = ctx.rng(POLITICS_STREAM);
  p.riotQuarter = state.clock.quarter;
  const blighted = WARDS.filter((w) => readBlighted(state, w.id));
  let damaged = 0;
  let ward: number | null = null;
  if (blighted.length > 0) {
    const w = blighted[nextInt(r, 0, blighted.length - 1)]!;
    ward = w.id;
    const n = nextInt(r, 1, 3);
    const built = w.streets.filter((sq) => state.lots[sq]!.level > 0);
    for (let k = 0; k < n && built.length > 0; k++) {
      const sq = built.splice(nextInt(r, 0, built.length - 1), 1)[0]!;
      const lot = state.lots[sq]!;
      setLotLevel(state, sq, (lot.level - 1) as DevLevel);
      const cut = Math.min(lot.buildSpend, w.buildCost);
      if (cut > 0) addLotBuildSpend(state, sq, -cut);
      damaged++;
      if (mayoralty(state.config) && isSeat(lot.owner)) reportLoss(state, { square: sq, owner: lot.owner, levels: 1, cause: "riot", insured: false });
    }
  }
  notice(state, ctx, "riot", { ward }, true);
  ctx.emit({ type: "politics/riot", ward, buildingsDamaged: damaged });
  p.grievingUntil = Math.max(p.grievingUntil, untilAfter(state, GRIEVING_QUARTERS));
  // Edition 3 (§4.1): a riot no longer feeds itself, so it does not lower mood.
  if (!mayoralty(state.config)) moodChange(state, ctx, MOOD_GRIEVING, "Grieving Public");
}

/**
 * The council races at a fourth quarter-end. Returns the bonuses paid in this step (millipoints by
 * `${councillor}|${seat}`): under edition 3 they do not decay in the step they are paid.
 */
function elections(state: GameState, ctx: ModuleContext): Record<string, number> {
  const p = pol(state);
  const r = ctx.rng(POLITICS_STREAM);
  const order = state.seats.map((s) => s.id);
  const ed3 = mayoralty(state.config);
  const nominees = ed3 ? race(state).nominees : {};
  const fresh: Record<string, number> = {};
  const pay = (c: Councillor, seat: SeatId, millis: number) => {
    c.bonus[seat] = (c.bonus[seat] ?? 0) + millis;
    if (ed3) fresh[`${c.id}|${seat}`] = (fresh[`${c.id}|${seat}`] ?? 0) + millis;
  };
  for (const c0 of [...p.councillors]) {
    if (c0.vacant) continue;
    const z = nextNormal(r);
    const share = incumbentShare(state, c0) + ELECTION_NOISE_SD * z;
    const won = share >= 50;
    const book = p.campaign[c0.id] ?? { incumbent: {}, challenger: {} };
    // Edition 3 (§2.6): the top-donor bonus goes only to a gift of ƒ100 or more.
    const donor = topDonor(won ? book.incumbent : book.challenger, order, ed3 ? TOP_DONOR_MIN : 1);
    let name = c0.name;
    let nominator: SeatId | null = null;
    if (!won) {
      const ch = p.challengers[c0.id] ?? newChallenger(r, p.councillors.map((c) => c.name));
      const named = nominees[c0.id];
      const traits = named ? named.traits : ch.traits;
      if (named && state.seats.some((s) => s.id === named.seat && s.status === "active")) nominator = named.seat;
      const wasMayor = p.mayor === c0.id;
      name = replaceCouncillor(state, ctx, c0.id, "election", ch.name, traits);
      if (wasMayor) p.mayor = null;
    } else {
      p.challengers[c0.id] = newChallenger(r, p.councillors.map((c) => c.name));
      p.campaign[c0.id] = { incumbent: {}, challenger: {} };
    }
    const c = p.councillors.find((x) => x.id === c0.id)!;
    if (donor) pay(c, donor, TOP_DONOR_BONUS * 1000);
    ctx.emit({ type: "politics/electionResult", councillor: c0.id, incumbentWon: won, incumbentShareBp: Math.round(share * 100), newCouncillor: name });
    if (nominator) {
      pay(c, nominator, NOMINEE_BONUS * 1000);
      ctx.emit({ type: "politics/nomineeElected", seat: nominator, councillor: c.id });
    }
  }
  return fresh;
}

/** Quarterly decay. `fresh` (edition 3): bonuses paid in this step, which start to decay next quarter. */
function decayInfluence(state: GameState, fresh?: Readonly<Record<string, number>>): void {
  for (const c of pol(state).councillors) {
    for (const book of [c.lobby, c.donations]) {
      for (const k of Object.keys(book) as SeatId[]) {
        const v = roundHalfEven(((book[k] ?? 0) * DECAY_SPEND_NUM) / DECAY_SPEND_DEN);
        if (v === 0) delete book[k];
        else book[k] = v;
      }
    }
    for (const k of Object.keys(c.bonus) as SeatId[]) {
      const f = fresh?.[`${c.id}|${k}`] ?? 0;
      const v = f === 0 ? roundHalfEven(((c.bonus[k] ?? 0) * DECAY_BONUS_NUM) / DECAY_BONUS_DEN) : roundHalfEven((((c.bonus[k] ?? 0) - f) * DECAY_BONUS_NUM) / DECAY_BONUS_DEN) + f;
      if (v === 0) delete c.bonus[k];
      else c.bonus[k] = v;
    }
  }
}

function councilStep(state: GameState, ctx: ModuleContext): void {
  const p = pol(state);
  const q = state.clock.quarter;
  materialiseTariffs(state);
  syncHolders(state);

  // By-elections for vacant seats (resignations).
  for (const c of p.councillors) if (c.vacant) replaceCouncillor(state, ctx, c.id, "byElection");
  closeTenders(state, ctx);

  const ed3 = mayoralty(state.config);
  if (ed3) {
    const r = race(state);
    if (r.playerMayor && !state.seats.some((s) => s.id === r.playerMayor && s.status === "active")) r.playerMayor = null;
    // §4.2: the Relief levies due at this quarter-end.
    collectLevies(state, ctx);
  }

  holdSitting(state, ctx);
  if (ed3) {
    pruneUnderwriting(state);
    // §4.2: crises past their deadline put the council's answer on the next agenda.
    crisisMotions(state, ctx, (spec) => specProblem(state, spec, null));
  }

  let fresh: Record<string, number> | undefined;
  if (ed3)
    councilElections(
      state,
      ctx,
      () => {
        fresh = elections(state, ctx);
      },
      () => electMayor(state, ctx),
    );
  else if (state.clock.quarterOfYear === 4) {
    elections(state, ctx);
    electMayor(state, ctx);
  } else if (mayorOf(state) === null) electMayor(state, ctx);

  // Reputation +1 for a clean quarter; scandal decays.
  const reformerMayor = mayorOf(state)?.traits.includes("reformer") ?? false;
  for (const s of state.seats) {
    if (s.status !== "active") continue;
    const sp = seatPol(state, s.id);
    if (!sp.missedPayment) addReputation(state, ctx, s.id, REPUTATION_QUARTER_CLEAN, "a quarter with no missed payments");
    sp.missedPayment = false;
    addScandal(state, ctx, s.id, -(reformerMayor ? SCANDAL_DECAY_REFORMER_MAYOR : SCANDAL_DECAY), "scandal fades");
  }
  decayInfluence(state, fresh);

  // Automatic motions for the next sitting.
  syncHolders(state);
  for (const id of UTILITY_IDS) {
    const u = p.utilities[id];
    if (!u.built) continue;
    const pending = (kind: string) => p.agenda.some((m) => m.spec.kind === kind && "utility" in m.spec && m.spec.utility === id);
    if (u.termStart !== null && q - u.termStart + 1 >= FRANCHISE_TERM_QUARTERS - 1 && !pending("franchiseRenewal") && !p.tenders.some((t) => t.utility === id))
      addMotion(state, ctx, { kind: "franchiseRenewal", utility: id }, null, 0);
    if (state.clock.quarterOfYear === 3 && !pending("inflationAward") && !u.municipalised)
      addMotion(state, ctx, { kind: "inflationAward", utility: id }, null, 0);
  }

  // Mayor of Porthaven victory streaks.
  for (const s of state.seats) {
    const sp = seatPol(state, s.id);
    sp.controlStreak = s.status === "active" && controlledCount(state, s.id, CONTROL_DISPOSITION) >= CONTROL_SEATS ? sp.controlStreak + 1 : 0;
  }
  if (ed3) checkAcclamation(state, ctx);
}

// ------------------------------------------------------------------ The module

export const politicsModule = defineModule({
  name: "politics",
  initState,
  onGameStart,
  internalActions: POLITICS_INTERNAL_ACTIONS,
  handle(state, action, ctx) {
    const a = action as PoliticsAction;
    syncHolders(state);
    if ((POLITICS_INTERNAL_ACTIONS as readonly string[]).includes(a.type)) handleInternal(state, a as PoliticsInternalAction, ctx);
    else handlePlayer(state, a as PoliticsPlayerAction, ctx);
    settle(state, ctx);
  },
  onTurnStart(state, _seat, ctx) {
    settle(state, ctx);
  },
  onTurnEnd(state, seat, ctx) {
    // Edition 3 (§2.8): a hired fire burns at its victim's close of business.
    if (mayoralty(state.config)) burnPendingFires(state, ctx, seat);
    settle(state, ctx);
  },
  onQuarterStart(state) {
    // Edition 3: what this quarter's Mayor vote reads "as at the start of the quarter".
    if (mayoralty(state.config)) takeQuarterSnapshot(state);
  },
  onQuarterEnd(state, step, ctx) {
    switch (step) {
      case "utilities":
        settle(state, ctx);
        runUtilitiesStep(state, ctx);
        // Edition 3 (§4.3): a chair's deferred upkeep rolls for an outage in its ward.
        if (mayoralty(state.config)) rollDeferredUpkeep(state, ctx);
        break;
      case "cityIndices":
        cityIndicesStep(state, ctx);
        break;
      case "council":
        settle(state, ctx);
        councilStep(state, ctx);
        break;
      case "strikesDisasters":
        // Edition 3: hired fires whose victim has not closed his books since burn now.
        if (mayoralty(state.config)) burnPendingFires(state, ctx, null);
        break;
      case "gazette":
        // Edition 3: the Gazette names exposed callers; this quarter's disasters table the Relief Bill.
        if (mayoralty(state.config)) {
          gazetteExposures(state, ctx);
          tableRelief(state, ctx);
        }
        break;
      default:
        break;
    }
    settle(state, ctx);
  },
  netWorthContribution(state, entity) {
    // Tender deposits held in escrow belong to the bidder until the tender closes.
    let v = 0;
    for (const t of state.modules.politics.tenders)
      for (const b of t.bids) {
        if (b.seat === entity) v += b.feeCents;
        if (entity === "ESCROW") v -= b.feeCents;
      }
    return v;
  },
  availableActions,
  docketLines: (state, seat) => politicsDocket(state, seat),
  victoryCheck(state) {
    // Edition 3: becoming Mayor always wins (elected, or acclaimed at the council step).
    if (mayoralty(state.config)) return playerMayor(state);
    if (!state.config.instantVictories.includes("mayor")) return null;
    let best: SeatId | null = null;
    let bestN = -1;
    for (const s of state.seats) {
      if (s.status !== "active") continue;
      const sp = seatPolR(state, s.id);
      if (sp.controlStreak < CONTROL_QUARTERS) continue;
      const n = controlledCount(state, s.id, CONTROL_DISPOSITION);
      if (n > bestN) (best = s.id), (bestN = n);
    }
    return best ? { winner: best, reason: `Mayor of Porthaven: ${bestN} councillors at +${CONTROL_DISPOSITION} for ${CONTROL_QUARTERS} quarters` } : null;
  },
});

// ------------------------------------------------------------------ Public query API (for other modules, AI and UI)

type R = Readonly<GameState>;

/** Political tariff multiplier T in force for a utility, bp (10000 = 1.00). */
export { tariffBp, windfallLevyBp, expectedTariff, isMunicipalised, pPass, politicsDocket, pardonProblem as pardonEligibility };
export { inGaol } from "./validate";
export { present } from "./outbound";
export {
  usageUnits,
  usageRevenueCents,
  royaltyCents,
  upkeepCents,
  landingFeeCents,
  tariffCents,
  baseTariffCents,
  weightedBuildings,
  outageChance,
  utilityFairValueCents,
  regulatedEarningsFlorins,
  regulatedFairValueFlorins,
  utilityPE,
  rateFrozen,
  latestTariffBp,
  payingHolder,
} from "./utilities";
export { disposition, councillorViews, mayorOf, campaignShift, incumbentShare, pPassBp, castVotes, decide } from "./council";
export { agendaOrder, specProblem, tableProblem, filingFee } from "./motions";
export { auditFine, auditBase, CURRENT_RULES_VERSION } from "./reputation";
export { franchiseHolder, UTILITY_IDS } from "./util";
export { describeMotion } from "./docket";
export { POLITICS_INTERNAL_ACTIONS } from "./actions";
export type { PoliticsAction, PoliticsEvent, PoliticsInternalAction, PoliticsPlayerAction } from "./actions";
export type * from "./state";
export { POLITICS_STREAM } from "./constants";
export {
  mayorBallot,
  mayorVoteBar,
  electionScore,
  electionScores,
  nextMayorElection,
  noConfidenceTableProblem,
  nominateProblem,
  playerMayor,
  spendRoom,
  standingSeats,
  tallyMayorElection,
  wardCharterHolder,
  pgzChairAtQuarterStart,
  reputationAtQuarterStart,
  frozenWardShare,
  raceR as mayoraltyRace,
} from "./mayoralty";
export type { BallotLine, ElectionScoreLine, MayorTally, NextMayorElection } from "./mayoralty";
export { chairOf, chairedLevers, electionQuarter, leverEarnings, leverProblem, LEVER_OF, leverUsed, wardOutageFactorBp, leversR as leversState } from "./levers";
export type { LeverArgs, LeverEarnings } from "./levers";
export { DARK_TOOLS, darkProblem, darkUsed, exposuresOf, stirredBp } from "./dark";
export { adoptProblem, CITY_TEMPER, crisisCards, hardTimes, hardTimesTerm, landValues, moodPull, strikesNow, temperTerm, crisesR as crisesState } from "./crises";
export type { CrisisCard, CrisisDeadline } from "./crises";

/** Edition 3: the Mayor vote's bar at today's mood. */
export function mayorVoteBarToday(state: R): number {
  return mayorVoteBar(polR(state).mood);
}

/** Edition 3: why `seat` may not table a Motion of No Confidence now (the Docket's reason), or null. */
export function noConfidenceProblem(state: R, seat: SeatId): { code: string; msg: string } | null {
  return playerActionProblem(state, { type: "politics/table", seat, motion: { kind: "noConfidence" } });
}

/** Land tax rate per quarter, bp (council rate + Police Budget surcharge). */
export function landTaxRateBp(state: R): number {
  return landTaxRate(state);
}
/** Capital gains tax on realised stock gains, bp (1500 once the bill passes, else 0). */
export function capitalGainsTaxBp(state: R): number {
  return capitalGainsRate(state);
}
/** Highest development level allowed in a ward without a further variance. */
export function zoningCap(state: R, ward: WardId): number {
  return zoningCapOf(state, ward);
}
export function rentControlActive(state: R, ward: WardId): boolean {
  const p = polR(state);
  const q = state.clock.quarter;
  return p.rentControlFrom[ward - 1]! <= q && q < p.rentControlUntil[ward - 1]!;
}
/** rentControlFactor in the rent formula, bp (8000 under rent control, else 10000). Rent policy is capped at Fair. */
export function rentControlFactorBp(state: R, ward: WardId): number {
  return rentControlActive(state, ward) ? RENT_CONTROL_FACTOR_BP : 10000;
}
/** Rent factor for the current round from outages (−30%) and the Public Holiday (no rent), bp. */
export function roundRentFactorBp(state: R): number {
  const p = polR(state);
  const at = (x: { quarter: number; round: number } | null) => x !== null && x.quarter === state.clock.quarter && x.round === state.clock.round;
  if (at(p.publicHoliday)) return 0;
  if (at(p.outageRound)) return OUTAGE_RENT_FACTOR_BP;
  return 10000;
}
export function liquorLicensed(state: R, ward: WardId): boolean {
  return polR(state).liquorLicense[ward - 1] ?? false;
}
/** Music Hall rent multiplier, bp. */
export const MUSIC_HALL_RENT_MULT_BP = MUSIC_HALL_RENT_BP;
/** Tram-fee multiplier from Tram Extensions, bp (10000 + 2500 each). */
export function tramFeeMultBp(state: R): number {
  return 10000 + polR(state).tramFeeBonusBp;
}
/** Earnings multiplier from bills for a ticker, bp (Harbour Expansion: HSL 12000). */
export function earningsMultBp(state: R, ticker: string): number {
  return 10000 + (polR(state).earningsBonusBp[ticker] ?? 0);
}
/** Public-works spend in a quarter, cents (FSI's linked revenue). */
export function publicWorksSpendCents(state: R, quarter = state.clock.quarter): number {
  return polR(state).publicWorks[String(quarter)] ?? 0;
}
/** City-wide crime change per quarter from the Police Budget (−1, 0, +1). */
export function policeCrimeDelta(state: R): number {
  const l = polR(state).policeLevel;
  return l === 0 ? 0 : -l;
}
export function mood(state: R): number {
  return polR(state).mood;
}
export function grievingPublic(state: R): boolean {
  return state.clock.quarter < polR(state).grievingUntil || eventsGrievingPublic(state);
}
/** Did this utility have an outage this quarter (strike chance +25% in every ward)? */
export function outageThisQuarter(state: R, id?: UtilityId): boolean {
  const ids = id ? [id] : UTILITY_IDS;
  return ids.some((u) => polR(state).utilities[u].lastOutageQuarter === state.clock.quarter);
}
/** Was upkeep skipped at the last utilities step (Typhoid Scare, Gas Main Explosion)? */
export function upkeepSkippedLast(state: R, id: UtilityId): boolean {
  return polR(state).utilities[id].skippedLast;
}

export function reputationOf(state: R, seat: SeatId): number {
  return seatPolR(state, seat).reputation;
}
export function scandalOf(state: R, seat: SeatId): number {
  return seatPolR(state, seat).scandal;
}
/** Scandal is public once it reaches 25. */
export function scandalVisible(state: R, seat: SeatId): boolean {
  return seatPolR(state, seat).scandal >= SCANDAL_VISIBLE;
}
/** Notorious (< 20): 100% collateral on registered contracts; cannot table motions. */
export function isNotorious(state: R, seat: SeatId): boolean {
  return seatPolR(state, seat).reputation < NOTORIOUS_BELOW;
}
/** Pillar of the Community (> 85): contract registration fee waived; pardon threshold lower. */
export function isPillar(state: R, seat: SeatId): boolean {
  return seatPolR(state, seat).reputation > PILLAR_ABOVE;
}
/** AI acceptance multiplier 0.5 + Rep/100. */
export function aiAcceptanceMult(state: R, seat: SeatId): number {
  return 0.5 + reputationOf(state, seat) / 100;
}
/** Loan spread adjustment from reputation, bp: −50 at 80+, +100 at 30 or less. */
export function reputationSpreadBp(state: R, seat: SeatId): number {
  const r = reputationOf(state, seat);
  return r >= 80 ? -50 : r <= 30 ? 100 : 0;
}
export function underInvestigation(state: R, seat: SeatId): boolean {
  return state.clock.quarter < seatPolR(state, seat).investigatedUntil;
}
export function isAudited(state: R, seat: SeatId): boolean {
  return state.clock.quarter < seatPolR(state, seat).auditedUntil;
}
export function marginSuspended(state: R, seat: SeatId): boolean {
  return state.clock.quarter < seatPolR(state, seat).marginSuspendedUntil;
}
export function boardBanned(state: R, seat: SeatId): boolean {
  return state.clock.quarter < seatPolR(state, seat).boardBanUntil;
}
/** Indicted: Ward Charters suspended (no development, base rent only). */
export function chartersSuspended(state: R, seat: SeatId): boolean {
  return state.clock.quarter < seatPolR(state, seat).chartersSuspendedUntil;
}
export function isCelebrated(state: R, seat: SeatId): boolean {
  return state.clock.quarter < seatPolR(state, seat).celebratedUntil;
}
/** Notices with seq > afterSeq (consumers keep the last seq they handled in their own state). */
export function noticesSince(state: R, afterSeq: number) {
  return polR(state).notices.filter((n) => n.seq > afterSeq);
}
/** Councillors at disposition ≥ +30 toward a seat (Mayor of Porthaven victory). */
export function councilControl(state: R, seat: SeatId): number {
  return controlledCount(state, seat, CONTROL_DISPOSITION);
}
export function isEntityCityRun(holder: EntityId | null): boolean {
  return holder === "EXCHEQUER";
}
/** P_pass of a pending motion by id (null if it is not on the agenda). */
export function pPassById(state: R, motionId: string): number | null {
  const m = polR(state).agenda.find((x) => x.id === motionId);
  return m ? pPass(state, m) : null;
}
