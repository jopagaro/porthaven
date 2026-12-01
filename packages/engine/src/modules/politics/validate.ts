/**
 * Pure validation of politics player actions. handle() and the Docket share it, so the
 * Docket only lists actions that apply without error.
 */
import type { GameState, SeatId } from "../../core/types";
import type { PoliticsPlayerAction } from "./actions";
import { councillorById, disposition, mayorOf } from "./council";
import { PARDON_DISPOSITION, PARDON_DISPOSITION_PILLAR, PGZ_TICKER, PILLAR_ABOVE } from "./constants";
import { tableProblem, type Problem } from "./motions";
import { isUtilityId, payingHolder, propertyUpkeep } from "./utilities";
import { polR, seatPolR } from "./util";
import { restrictions as eventsRestrictions } from "../events/queries";
import { mayoralty } from "../../core/edition";
import { nominateProblem, spendCapProblem } from "./mayoralty";
import { leverProblem, leverUsed } from "./levers";
import { darkProblem } from "./dark";
import { adoptProblem } from "./crises";

type S = Readonly<GameState>;
const bad = (code: string, msg: string): Problem => ({ code, msg });

/** In the Debtors' Gaol, per the events module (events.seats[seat].gaol). */
export function inGaol(state: S, seat: SeatId): boolean {
  const e = (state.modules as unknown as Record<string, Record<string, unknown> | undefined>)["events"];
  const rec = (e?.["seats"] as Record<string, Record<string, unknown> | undefined> | undefined)?.[seat];
  return !!rec && rec["gaol"] !== null && rec["gaol"] !== undefined && rec["gaol"] !== false;
}

/** Why the Mayor would refuse a pardon now, or null (§8.2: disposition ≥ +30, or +20 for a Pillar; once a year). */
export function pardonProblem(state: S, seat: SeatId): string | null {
  const mayor = mayorOf(state);
  if (!mayor) return "there is no Mayor";
  const sp = seatPolR(state, seat);
  if (sp.pardonYear === state.clock.year) return "one pardon per year";
  const need = sp.reputation > PILLAR_ABOVE ? PARDON_DISPOSITION_PILLAR : PARDON_DISPOSITION;
  if (disposition(state, mayor, seat) < need) return `the Mayor's disposition toward you must be ${need} or more`;
  return null;
}

export function deskProblem(state: S, seat: SeatId): Problem | null {
  if (state.status !== "playing") return bad("GAME_OVER", "the game is over");
  if (state.turn.active !== seat) return bad("NOT_YOUR_TURN", `it is ${state.turn.active}'s turn`);
  if (state.turn.phase !== "desk" && state.turn.phase !== "resolve" && state.turn.phase !== "morningPost") return bad("WRONG_PHASE", `not at the desk (${state.turn.phase})`);
  return null;
}

function money(cents: unknown): cents is number {
  return typeof cents === "number" && Number.isSafeInteger(cents) && cents > 0;
}

function canPay(state: S, seat: SeatId, cents: number): Problem | null {
  if (!money(cents)) return bad("INVALID_ARGUMENT", "amount must be a positive whole number of cents");
  if ((state.ledger.cash[seat] ?? 0) < cents) return bad("INSUFFICIENT_FUNDS", "not enough cash");
  return null;
}

function influenceProblem(state: S, seat: SeatId): Problem | null {
  return seatPolR(state, seat).frozen ? bad("POLITICS_FROZEN", "your council influence is frozen (Gaol)") : null;
}

export function controlsPgz(state: S, seat: SeatId): boolean {
  const out = state.shares.outstanding[PGZ_TICKER] ?? 0;
  const held = state.shares.holdings[seat]?.[PGZ_TICKER] ?? 0;
  return out > 0 && held * 2 > out;
}

/**
 * Conditions (GAME_DESIGN §8.1, §15.1; events' restriction table): In Receivership the seat may
 * only accept rescue offers; In Hiding / Injured it works by telephone (payments only); Broken
 * Fingers stops it tabling. The Gaol is handled by `influenceProblem` (frozen influence).
 */
function conditionProblem(state: S, a: PoliticsPlayerAction): Problem | null {
  if (a.type === "politics/setUpkeep" || a.type === "politics/requestPardon") return null;
  const r = eventsRestrictions(state, a.seat);
  if (r.onlyRescueOffers) return bad("POLITICS_RESTRICTED", "In Receivership: you may only accept rescue offers");
  const table = a.type === "politics/table" || a.type === "politics/editorial" || a.type === "politics/lever" || a.type === "politics/adopt";
  if (table ? !r.canTableMotions && !r.councilInfluenceFrozen : a.type === "politics/tenderBid" ? !r.canBidAtAuction && !r.councilInfluenceFrozen : !r.canLobby && !r.councilInfluenceFrozen)
    return bad("POLITICS_RESTRICTED", r.telephoneOnly ? "By telephone you can only make payments" : "a condition bars this (Broken Fingers)");
  return null;
}

export function playerActionProblem(state: S, a: PoliticsPlayerAction): Problem | null {
  const seat = a.seat;
  const desk = deskProblem(state, seat);
  if (desk) return desk;
  const cond = conditionProblem(state, a);
  if (cond) return cond;
  const p = polR(state);
  const ed3 = mayoralty(state.config);
  const councillor = (id: unknown) => {
    const c = typeof id === "string" ? councillorById(state, id) : null;
    return c && !c.vacant ? c : null;
  };
  switch (a.type) {
    case "politics/table":
      return tableProblem(state, seat, a.motion, a.bidCents);
    case "politics/stance": {
      if (!p.agenda.some((m) => m.id === a.motion)) return bad("INVALID_ARGUMENT", "no such pending motion");
      if (a.stance !== 1 && a.stance !== -1 && a.stance !== 0) return bad("INVALID_ARGUMENT", "stance must be −1, 0 or +1");
      return influenceProblem(state, seat);
    }
    case "politics/lobby":
    case "politics/donate":
    case "politics/backMayor": {
      const c = councillor(a.councillor);
      if (!c) return bad("INVALID_ARGUMENT", "no such councillor");
      const p0 = influenceProblem(state, seat) ?? canPay(state, seat, a.cents);
      if (p0) return p0;
      // Edition 3 (§2.6): at most ƒ200 to each councillor a quarter, all three together.
      return ed3 ? spendCapProblem(state, c.id, c.name, seat, a.cents) : null;
    }
    case "politics/bribe": {
      if (!state.config.rules.bribery) return bad("ILLEGAL_ACTION", "bribery is off in this game");
      if (!councillor(a.councillor)) return bad("INVALID_ARGUMENT", "no such councillor");
      if (!p.agenda.some((m) => m.id === a.motion)) return bad("INVALID_ARGUMENT", "no such pending motion");
      if (a.side !== 1 && a.side !== -1) return bad("INVALID_ARGUMENT", "side must be +1 or −1");
      return influenceProblem(state, seat) ?? canPay(state, seat, a.cents);
    }
    case "politics/campaign":
      if (!councillor(a.councillor)) return bad("INVALID_ARGUMENT", "no such councillor");
      if (a.side !== "incumbent" && a.side !== "challenger") return bad("INVALID_ARGUMENT", "side must be incumbent or challenger");
      // Edition 3 (§2.6): one side of a council race only.
      if (ed3 && ((p.campaign[a.councillor]?.[a.side === "incumbent" ? "challenger" : "incumbent"]?.[seat] ?? 0) > 0))
        return bad("POLITICS_LIMIT", "you have given to the other side of this race: one side only");
      return influenceProblem(state, seat) ?? canPay(state, seat, a.cents);
    case "politics/editorial": {
      if (!controlsPgz(state, seat)) return bad("POLITICS_NOT_PGZ", "only the controller of the Gazette (PGZ) writes editorials");
      if (p.editorialQuarter === state.clock.quarter) return bad("POLITICS_LIMIT", "one editorial per quarter");
      // Edition 3 (§2.7): the Gazette's lever and its editorial share the one use a quarter.
      if (ed3 && leverUsed(state, PGZ_TICKER)) return bad("POLITICS_LIMIT", "the Gazette's lever is already used this quarter");
      if (!p.agenda.some((m) => m.id === a.motion)) return bad("INVALID_ARGUMENT", "no such pending motion");
      if (p.agenda.find((m) => m.id === a.motion)!.spec.kind === "noConfidence") return bad("ILLEGAL_ACTION", "the Gazette may not slant a Motion of No Confidence");
      if (a.slant !== 1 && a.slant !== -1) return bad("INVALID_ARGUMENT", "slant must be ±1");
      return null;
    }
    case "politics/setUpkeep":
      if (!isUtilityId(a.utility)) return bad("INVALID_ARGUMENT", "bad utility");
      if (payingHolder(state, a.utility) !== seat) return bad("ILLEGAL_ACTION", "you do not hold this franchise");
      if (propertyUpkeep(state, a.utility)) return bad("POLITICS_PROPERTY_UPKEEP", "upkeep is set on the property ledger (property/setUpkeep)");
      if (typeof a.skip !== "boolean") return bad("INVALID_ARGUMENT", "skip must be boolean");
      if (p.utilities[a.utility].skipUpkeep === a.skip) return bad("POLITICS_MOOT", "no change");
      return null;
    case "politics/tenderBid": {
      if (!isUtilityId(a.utility)) return bad("INVALID_ARGUMENT", "bad utility");
      const t = p.tenders.find((x) => x.utility === a.utility);
      if (!t) return bad("POLITICS_NO_TENDER", "no open tender for this franchise");
      if (t.bids.some((b) => b.seat === seat)) return bad("POLITICS_LIMIT", "one sealed bid per seat");
      if (!Number.isInteger(a.promisedTBp) || a.promisedTBp < 1000 || a.promisedTBp > 30000) return bad("INVALID_ARGUMENT", "promised tariff must be ×0.10–×3.00");
      if (!Number.isSafeInteger(a.feeCents) || a.feeCents < 0) return bad("INVALID_ARGUMENT", "fee must be a whole number of cents ≥ 0");
      if ((state.ledger.cash[seat] ?? 0) < a.feeCents) return bad("INSUFFICIENT_FUNDS", "not enough cash for the fee");
      return null;
    }
    case "politics/nominate":
      if (!ed3) return bad("UNKNOWN_ACTION", "unknown politics action politics/nominate");
      return nominateProblem(state, seat, a.ward, a.traits) ?? influenceProblem(state, seat);
    case "politics/lever":
      if (!ed3) return bad("UNKNOWN_ACTION", "unknown politics action politics/lever");
      return influenceProblem(state, seat) ?? leverProblem(state, seat, a);
    case "politics/dark":
      if (!ed3) return bad("UNKNOWN_ACTION", "unknown politics action politics/dark");
      if (inGaol(state, seat)) return bad("POLITICS_FROZEN", "no calls from the Gaol");
      return influenceProblem(state, seat) ?? darkProblem(state, seat, a.tool, a.target);
    case "politics/adopt":
      if (!ed3) return bad("UNKNOWN_ACTION", "unknown politics action politics/adopt");
      return adoptProblem(state, seat, a.motion);
    case "politics/requestPardon": {
      if (!inGaol(state, seat)) return bad("POLITICS_NOT_IN_GAOL", "you are not in the Gaol");
      const why = pardonProblem(state, seat);
      return why ? bad("POLITICS_NO_PARDON", why) : null;
    }
    default:
      return bad("UNKNOWN_ACTION", `unknown politics action ${(a as { type: string }).type}`);
  }
}
