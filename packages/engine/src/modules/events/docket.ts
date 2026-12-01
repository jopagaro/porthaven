/**
 * Gates (one function per rule, returning the reason an action is unavailable or
 * null) and the Docket lines for the events module. handle() validates with the
 * same gates, so every line listed as available applies without error.
 */
import { WARDS, square } from "../../core/board";
import type { DocketItem } from "../../core/module";
import { greyByTurn } from "../../core/turnRules";
import { ANSWER_ACTIONS } from "./actions";
import type { GameState, SeatId } from "../../core/types";
import { formatFlorins, roundHalfEven, type Cents } from "../../math/money";
import type { EventsPlayerAction, LawyerTierId } from "./actions";
import {
  ASSESSOR_FLAT,
  ASSESSOR_NET_WORTH_BP,
  BARRISTER_APPEAL_BONUS_BP,
  BARRISTER_FEE_BP,
  FLOWERS_COST,
  LAWYER_TIERS,
  STRIKEBREAKERS_COST,
  TENDER_PAYMENT,
  TENDER_QUARTERS,
} from "./constants";
import { charterOwner } from "./external";
import { estimateNetWorth, insurableReason, premiumFor } from "./logic";
import { effectiveRentPolicy, findPolicy, gaolRecord, hasCondition, isWardOnStrike, restrictions, seatEvents } from "./queries";
import { mayoralty } from "../../core/edition";
import { RENT_POLICIES } from "./constants";
import type { PolicyKind } from "./state";

type R = Readonly<GameState>;
export type Gate = string | null;

const cash = (st: R, seat: SeatId): Cents => st.ledger.cash[seat] ?? 0;
const short = (st: R, seat: SeatId, need: Cents): Gate =>
  cash(st, seat) < need ? `Needs ${formatFlorins(need)}, you have ${formatFlorins(cash(st, seat))}` : null;

function basic(st: R, seat: SeatId): Gate {
  if (st.status !== "playing") return "The game is over";
  const s = st.seats.find((x) => x.id === seat);
  if (!s) return `No seat ${seat}`;
  if (s.status !== "active") return "You are bankrupt";
  return null;
}

function receivership(st: R, seat: SeatId): Gate {
  return hasCondition(st, seat, "inReceivership") ? "In Receivership: you may only accept rescue offers" : null;
}

function beforeRolling(st: R, seat: SeatId): Gate {
  const t = st.turn;
  if (t.active !== seat) return "Only on your own turn";
  if (t.phase !== "desk" || t.rolled) return "Only before rolling";
  return null;
}

// ------------------------------------------------------------------ Gates

export function assessorPending(st: R, seat: SeatId) {
  return st.pending.find((p) => p.module === "events" && p.kind === "assessor" && p.seats.includes(seat)) ?? null;
}

export function gateAssessorChoice(st: R, seat: SeatId, choice: unknown): Gate {
  if (choice !== "flat" && choice !== "percent") return "Choose 'flat' or 'percent'";
  return basic(st, seat) ?? (assessorPending(st, seat) ? null : "The Assessor is not waiting on you");
}

export function gateAssessorPreference(st: R, seat: SeatId, preference: unknown): Gate {
  if (preference !== "ask" && preference !== "flat" && preference !== "percent") return "Choose 'ask', 'flat' or 'percent'";
  const b = basic(st, seat);
  if (b) return b;
  return seatEvents(st, seat)?.assessorPreference === preference ? "That is already your standing instruction" : null;
}

export function gateBail(st: R, seat: SeatId): Gate {
  const g = gaolRecord(st, seat);
  return basic(st, seat) ?? (g ? null : "You are not in the Gaol") ?? receivership(st, seat) ?? beforeRolling(st, seat) ?? short(st, seat, g!.bail);
}

export function lawyerFee(st: R, seat: SeatId, tier: LawyerTierId): Cents {
  const t = LAWYER_TIERS[tier]!;
  const barrister = st.seats.find((s) => s.id === seat)?.background === "barrister";
  return barrister ? roundHalfEven((t.fee * BARRISTER_FEE_BP) / 10000) : t.fee;
}

export function appealChanceBp(st: R, seat: SeatId, tier: LawyerTierId): number {
  const t = LAWYER_TIERS[tier]!;
  const barrister = st.seats.find((s) => s.id === seat)?.background === "barrister";
  return Math.min(10000, t.appealBp + (barrister ? BARRISTER_APPEAL_BONUS_BP : 0));
}

export function gateAppeal(st: R, seat: SeatId, tier: unknown): Gate {
  if (tier !== 0 && tier !== 1 && tier !== 2 && tier !== 3) return "Counsel tier must be 0..3";
  const g = gaolRecord(st, seat);
  return (
    basic(st, seat) ??
    (g ? null : "You are not in the Gaol") ??
    receivership(st, seat) ??
    beforeRolling(st, seat) ??
    (g!.lastAppealTurn === st.turn.turnNumber ? "One appeal per turn" : null) ??
    short(st, seat, lawyerFee(st, seat, tier))
  );
}

const POLICY_KINDS: readonly PolicyKind[] = ["fire", "rentGuarantee", "mutualAid", "directorsOfficers"];

export function gateBuyInsurance(st: R, seat: SeatId, kind: unknown, target: unknown): Gate {
  if (!(POLICY_KINDS as readonly unknown[]).includes(kind)) return "Unknown policy";
  if (target !== null && (typeof target !== "number" || !Number.isInteger(target))) return "Bad policy target";
  const k = kind as PolicyKind;
  const t = target as number | null;
  return (
    basic(st, seat) ??
    receivership(st, seat) ??
    insurableReason(st, seat, k, t) ??
    (findPolicy(st, seat, k, t) ? "Already insured" : null) ??
    // No cover for a loss already under way: a ward on strike cannot take out Rent Guarantee.
    (k === "rentGuarantee" && t !== null && isWardOnStrike(st, t) ? `${WARDS[t - 1]!.name} is on strike: no new Rent Guarantee until it ends` : null) ??
    short(st, seat, premiumFor(st, seat, k, t))
  );
}

export function gateCancelInsurance(st: R, seat: SeatId, policyId: unknown): Gate {
  const b = basic(st, seat);
  if (b) return b;
  const p = (st.modules.events.policies ?? []).find((x) => x.id === policyId);
  return p && p.seat === seat ? null : "No such policy of yours";
}

function validWard(ward: unknown): ward is number {
  return typeof ward === "number" && Number.isInteger(ward) && ward >= 1 && ward <= 8;
}

function strikeOwnerGate(st: R, seat: SeatId, ward: unknown): Gate {
  if (!validWard(ward)) return "Bad ward";
  if (!isWardOnStrike(st, ward)) return `${WARDS[ward - 1]!.name} is not on strike`;
  if (charterOwner(st, ward) !== seat) return `You do not hold the ${WARDS[ward - 1]!.name} charter`;
  return null;
}

export function gateConcede(st: R, seat: SeatId, ward: unknown): Gate {
  return (
    basic(st, seat) ??
    receivership(st, seat) ??
    (restrictions(st, seat).telephoneOnly ? "Only payments by telephone while Injured or In Hiding" : null) ??
    strikeOwnerGate(st, seat, ward)
  );
}

export function gateStrikebreakers(st: R, seat: SeatId, ward: unknown): Gate {
  const g = basic(st, seat) ?? receivership(st, seat) ?? strikeOwnerGate(st, seat, ward);
  if (g) return g;
  const s = st.modules.events.strikes.find((x) => x.ward === ward);
  if (s?.strikebreakersTried) return "Strikebreakers were already tried on this strike";
  return short(st, seat, STRIKEBREAKERS_COST);
}

export function gateTenderBid(st: R, seat: SeatId, cents: unknown): Gate {
  const b = basic(st, seat);
  if (b) return b;
  const t = st.modules.events.tender;
  if (!t) return "No public works tender is open";
  const p = st.pending.find((x) => x.id === t.pendingId);
  if (t.bids[seat] !== undefined) return "You have already sealed your bid";
  if (!p || !(t.seats ?? p.seats).includes(seat)) return "You are not invited to this tender";
  if (typeof cents !== "number" || !Number.isSafeInteger(cents) || cents < 0) return "A bid is a whole number of florins, ƒ0 to pass";
  if (cents % 100 !== 0) return "Bids are in whole florins";
  if (cents > 0 && hasCondition(st, seat, "inReceivership")) return "In Receivership: you may only pass";
  return cents > 0 ? short(st, seat, cents) : null;
}

export function gateFlowers(st: R, seat: SeatId, to: unknown): Gate {
  const b = basic(st, seat) ?? receivership(st, seat);
  if (b) return b;
  if (typeof to !== "string" || !st.seats.some((s) => s.id === to)) return "No such seat";
  if (to === seat) return "You cannot send yourself flowers";
  const inf = seatEvents(st, to as SeatId)?.infirmary;
  if (!inf) return "They are not in the Infirmary";
  if (inf.flowersFrom.includes(seat)) return "You have already sent flowers";
  return short(st, seat, FLOWERS_COST);
}

export function gateFor(st: R, a: EventsPlayerAction): Gate {
  switch (a.type) {
    case "events/assessorChoice":
      return gateAssessorChoice(st, a.seat, a.choice);
    case "events/setAssessorPreference":
      return gateAssessorPreference(st, a.seat, a.preference);
    case "events/payBail":
      return gateBail(st, a.seat);
    case "events/lawyerAppeal":
      return gateAppeal(st, a.seat, a.tier);
    case "events/buyInsurance":
      return gateBuyInsurance(st, a.seat, a.policy, a.target);
    case "events/cancelInsurance":
      return gateCancelInsurance(st, a.seat, a.policyId);
    case "events/concedeStrike":
      return gateConcede(st, a.seat, a.ward);
    case "events/hireStrikebreakers":
      return gateStrikebreakers(st, a.seat, a.ward);
    case "events/tenderBid":
      return gateTenderBid(st, a.seat, a.cents);
    case "events/sendFlowers":
      return gateFlowers(st, a.seat, a.to);
  }
}

// ------------------------------------------------------------------ Docket

/** A Docket line with availability: unavailable lines carry the reason (INTERFACE §7). */
export interface EventsDocketLine extends DocketItem {
  available: boolean;
  reason: string | null;
}

const POLICY_LABEL: Record<PolicyKind, string> = {
  fire: "Fire & Casualty",
  rentGuarantee: "Rent Guarantee",
  mutualAid: "Mutual Aid",
  directorsOfficers: "Directors & Officers",
};

/** Every events action that exists for this seat now, available or not. */
export function eventsDocket(st: R, seat: SeatId): EventsDocketLine[] {
  return greyByTurn(EVENTS_TURN, st, rawEventsDocket(st, seat));
}

const EVENTS_TURN = { name: "events", answerActions: ANSWER_ACTIONS };

function rawEventsDocket(st: R, seat: SeatId): EventsDocketLine[] {
  const out: EventsDocketLine[] = [];
  const add = (action: EventsPlayerAction, label: string, group: string, effect: string, cost: Cents | null) => {
    const reason = gateFor(st, action);
    const line: EventsDocketLine = { action, label, group, hint: reason ?? effect, available: reason === null, reason };
    if (cost !== null) line.cost = cost;
    out.push(line);
  };
  if (!st.seats.some((s) => s.id === seat)) return out;
  const ev = st.modules.events;

  // The Assessor's demand (pending decision).
  if (assessorPending(st, seat)) {
    const est = roundHalfEven((Math.max(0, estimateNetWorth(st, seat)) * ASSESSOR_NET_WORTH_BP) / 10000);
    add({ type: "events/assessorChoice", seat, choice: "flat" }, "Assessor: pay the flat ƒ150", "Money", "Income tax, flat", ASSESSOR_FLAT);
    add(
      { type: "events/assessorChoice", seat, choice: "percent" },
      "Assessor: pay 8% of net worth",
      "Money",
      `About ${formatFlorins(est)}; +25% penalty if an audit finds hidden handshake money`,
      est,
    );
  }

  // The public works tender (sealed bids).
  if (ev?.tender && st.pending.some((p) => p.id === ev.tender!.pendingId && p.seats.includes(seat)) && ev.tender.bids[seat] === undefined) {
    add({ type: "events/tenderBid", seat, cents: 0 }, "Tender: pass", "Money", "Seal no bid", 0);
    const face = TENDER_PAYMENT * TENDER_QUARTERS;
    for (let c = 10000; c <= face; c += 10000)
      add({ type: "events/tenderBid", seat, cents: c }, `Tender: bid ${formatFlorins(c)}`, "Money", `Receive ƒ150/qtr for 4 quarters (ƒ600) if you win`, c);
  }

  // The Gaol.
  const g = gaolRecord(st, seat);
  if (g) {
    add({ type: "events/payBail", seat }, "Pay bail", "Law", "Released from the Debtors' Gaol now", g.bail);
    for (const t of LAWYER_TIERS) {
      const tier = t.tier as LawyerTierId;
      add(
        { type: "events/lawyerAppeal", seat, tier },
        `Appeal through a ${t.name}`,
        "Law",
        `${appealChanceBp(st, seat, tier) / 100}% chance of release`,
        lawyerFee(st, seat, tier),
      );
    }
  }

  // Insurance.
  for (const kind of ["mutualAid", "directorsOfficers"] as const) {
    const held = findPolicy(st, seat, kind);
    if (!held)
      add(
        { type: "events/buyInsurance", seat, policy: kind, target: null },
        `Insure: ${POLICY_LABEL[kind]}`,
        "Money",
        kind === "mutualAid" ? "Infirmary bills waived; per quarter" : "Halves fines from audits and investigations; per quarter",
        premiumFor(st, seat, kind, null),
      );
  }
  for (const l of st.lots) {
    if (l.owner !== seat || square(l.square).kind !== "street") continue;
    if (findPolicy(st, seat, "fire", l.square)) continue;
    add(
      { type: "events/buyInsurance", seat, policy: "fire", target: l.square },
      `Insure ${square(l.square).name}: Fire & Casualty`,
      "Money",
      "Pays 80% of rebuild cost after fire, riot or flood; per quarter",
      premiumFor(st, seat, "fire", l.square),
    );
  }
  for (const w of WARDS) {
    if (!w.streets.some((sq) => st.lots[sq]?.owner === seat) || findPolicy(st, seat, "rentGuarantee", w.id) || isWardOnStrike(st, w.id)) continue;
    add(
      { type: "events/buyInsurance", seat, policy: "rentGuarantee", target: w.id },
      `Insure ${w.name}: Rent Guarantee`,
      "Money",
      "Pays 50% of rent lost to strikes and break-ins; per quarter",
      premiumFor(st, seat, "rentGuarantee", w.id),
    );
  }
  for (const p of ev?.policies ?? []) {
    if (p.seat !== seat) continue;
    const where = p.square !== null ? ` on ${square(p.square).name}` : p.ward !== null ? ` in ${WARDS[p.ward - 1]!.name}` : "";
    add({ type: "events/cancelInsurance", seat, policyId: p.id }, `Cancel ${POLICY_LABEL[p.kind]}${where}`, "Money", "No refund of this quarter's premium", null);
  }

  // Strikes in wards you hold.
  for (const s of ev?.strikes ?? []) {
    if (charterOwner(st, s.ward) !== seat) continue;
    const name = WARDS[s.ward - 1]!.name;
    // Edition 3: conceding steps the rent policy down one, for 4 quarters.
    const down = RENT_POLICIES[Math.max(0, RENT_POLICIES.indexOf(effectiveRentPolicy(st, s.ward)) - 1)]!;
    const concedeHint = mayoralty(st.config) ? `Rent policy ${down[0]!.toUpperCase()}${down.slice(1)} for 4 quarters; strike ends; Reputation +2` : "Fair rent for 4 quarters; strike ends; Reputation +2";
    add({ type: "events/concedeStrike", seat, ward: s.ward }, `Concede to the ${name} tenants`, "Property", concedeHint, null);
    add(
      { type: "events/hireStrikebreakers", seat, ward: s.ward },
      `Hire strikebreakers in ${name}`,
      "Property",
      "50% chance the strike ends; scandal +5, mood −3",
      STRIKEBREAKERS_COST,
    );
  }

  // Flowers for the Infirmary.
  for (const s of st.seats) {
    if (s.id === seat || !seatEvents(st, s.id)?.infirmary) continue;
    add({ type: "events/sendFlowers", seat, to: s.id }, `Send flowers to ${s.name}`, "Politics", "Reputation +1", FLOWERS_COST);
  }

  // Standing instruction for the Assessor.
  const pref = seatEvents(st, seat)?.assessorPreference ?? "ask";
  for (const p of ["ask", "flat", "percent"] as const) {
    if (p === pref) continue;
    add(
      { type: "events/setAssessorPreference", seat, preference: p },
      p === "ask" ? "Assessor: ask me each time" : `Assessor: always pay ${p === "flat" ? "the flat ƒ150" : "8% of net worth"}`,
      "Money",
      "Standing instruction to your clerk",
      null,
    );
  }
  return out;
}

/** Docket items for core's legalActions: only the available lines. */
export function availableEventsActions(st: R, seat: SeatId): DocketItem[] {
  return eventsDocket(st, seat)
    .filter((l) => l.available)
    .map(({ available: _a, reason: _r, ...item }) => item);
}
