/**
 * Legality checks for property desk actions, shared by handle() (which throws) and
 * the Docket (which shows the reason when an action is unavailable).
 */
import type { Cents } from "../../math/money";
import { MAX_LEVEL, square as boardSquare, ward as boardWard, type WardId } from "../../core/board";
import { seatIndex } from "../../core/config";
import type { GameState, SeatId } from "../../core/types";
import { mayoralty } from "../../core/edition";
import {
  arrearsOf,
  bankingLive,
  charterHolder,
  chartersSuspended,
  constructionAt,
  effectiveLevel,
  inAuction,
  isRentControlled,
  lotPledged,
  mortgageOn,
  ownable,
  policyAllowed,
  positionClaim,
  pstate,
  seatMay,
  streetSquare,
  wardState,
  zoningCap,
} from "./calc";
import { SELF_MADE_DISCOUNT_BP } from "./constants";
import { contractBlocks, contractPledge, payable } from "./ops";
import { mortgagesAllowed } from "../banking/credit";
import type { RentPolicy } from "./state";

export interface Refusal {
  code: string;
  msg: string;
}
export type Check = Refusal | null;

const no = (code: string, msg: string): Refusal => ({ code, msg });

function playing(state: GameState): Check {
  return state.status === "playing" ? null : no("GAME_OVER", "the game is over");
}

/** Build cost for the seat's next level on `sq` (Self-Made: one build per quarter at −25%). */
export function buildCostFor(state: GameState, seat: SeatId, sq: number): Cents {
  const s = streetSquare(sq);
  if (!s) return 0;
  const bg = state.seats[seatIndex(seat)]?.background ?? null;
  const used = pstate(state).selfMadeDiscountQuarter[seat];
  if (bg === "selfMade" && used !== state.clock.quarter) return Math.floor((s.buildCost * (10000 - SELF_MADE_DISCOUNT_BP)) / 10000);
  return s.buildCost;
}

export function checkBuild(state: GameState, seat: SeatId, sq: number): Check {
  const p = playing(state);
  if (p) return p;
  const s = streetSquare(sq);
  if (!s) return no("PROPERTY_NOT_A_STREET", `${boardSquare(sq).name} cannot be developed`);
  const lot = state.lots[sq]!;
  if (lot.owner !== seat) return no("PROPERTY_NOT_OWNER", `you do not own ${s.name}`);
  if (inAuction(state, sq)) return no("PROPERTY_IN_AUCTION", `${s.name} is being auctioned`);
  if (!seatMay(state, seat, "canDevelop")) return no("PROPERTY_RESTRICTED", "your condition prevents building (Gaol, Injured, In Hiding or receivership)");
  const ward = boardWard(s.ward);
  if (charterHolder(state, s.ward) !== seat) return no("PROPERTY_NO_CHARTER", `you need every street of ${ward.name} (a Ward Charter) to build`);
  if (chartersSuspended(state, seat)) return no("PROPERTY_CHARTER_SUSPENDED", "your Ward Charters are suspended");
  if (contractBlocks(state, seat, "build", sq)) return no("PROPERTY_CONTRACT_RESTRICTED", `a registered contract or court injunction forbids building on ${s.name}`);
  if (ward.streets.some((x) => state.lots[x]!.mortgaged)) return no("PROPERTY_MORTGAGED", `a street in ${ward.name} is mortgaged`);
  if (constructionAt(state, sq)) return no("PROPERTY_UNDER_CONSTRUCTION", `${s.name} is already under construction`);
  const lvl = effectiveLevel(state, sq);
  if (lvl >= MAX_LEVEL) return no("PROPERTY_MAX_LEVEL", `${s.name} is already a Tower`);
  const cap = zoningCap(state, s.ward);
  if (lvl + 1 > cap)
    return no("PROPERTY_ZONING", lvl + 1 === 4 ? "a Tower needs a Zoning Variance from the council" : `${ward.name} is zoned to level ${cap}; a variance is needed`);
  const minOther = Math.min(...ward.streets.filter((x) => x !== sq).map((x) => effectiveLevel(state, x)));
  if (lvl > minOther) return no("PROPERTY_UNEVEN", "even building: develop the other streets of the ward first");
  const cost = buildCostFor(state, seat, sq);
  if (payable(state, seat) < cost) return no("INSUFFICIENT_FUNDS", `building costs ƒ${cost / 100}`);
  return null;
}

export function checkDemolish(state: GameState, seat: SeatId, sq: number): Check {
  const p = playing(state);
  if (p) return p;
  const s = streetSquare(sq);
  if (!s) return no("PROPERTY_NOT_A_STREET", `${boardSquare(sq).name} has no buildings`);
  const lot = state.lots[sq]!;
  if (lot.owner !== seat) return no("PROPERTY_NOT_OWNER", `you do not own ${s.name}`);
  if (inAuction(state, sq)) return no("PROPERTY_IN_AUCTION", `${s.name} is being auctioned`);
  if (constructionAt(state, sq)) return no("PROPERTY_UNDER_CONSTRUCTION", `${s.name} is under construction`);
  if (lot.level === 0) return no("PROPERTY_NO_BUILDINGS", `${s.name} has no buildings`);
  if (!seatMay(state, seat, "canSellBuildings")) return no("PROPERTY_RESTRICTED", "your condition prevents selling buildings");
  // Edition 3 (MULTIPLAYER_ECONOMY §4 hole 2): the buildings on a pledged deed are the lender's security.
  if (mayoralty(state.config)) {
    if (pledgedToLoan(state, sq)) return no("PROPERTY_PLEDGED", `${s.name} is pledged as security for a loan: its buildings stay until the loan is repaid`);
    const pledge = contractPledge(state, sq);
    if (pledge) return no("PROPERTY_PLEDGED", `${s.name}'s buildings stay: ${pledge}`);
  }
  const maxOther = Math.max(...boardWard(s.ward).streets.filter((x) => x !== sq).map((x) => effectiveLevel(state, x)));
  if (lot.level < maxOther) return no("PROPERTY_UNEVEN", "even building: demolish the taller streets of the ward first");
  return null;
}

/** The lot secures an open loan other than its own deed mortgage (a term loan's pledge, a note, a contract loan). */
function pledgedToLoan(state: GameState, sq: number): boolean {
  for (const id of Object.keys(state.positions)) {
    const p = state.positions[id]!;
    if (p.status !== "open" || p.kind === "mortgage") continue;
    if (p.collateral?.kind === "lot" && p.collateral.square === sq) return true;
    const pl = (p.terms as Record<string, unknown>)["pledged"];
    if (Array.isArray(pl) && pl.includes(sq)) return true;
  }
  return false;
}

export function checkMortgage(state: GameState, seat: SeatId, sq: number): Check {
  const p = playing(state);
  if (p) return p;
  const s = ownable(sq);
  if (!s) return no("PROPERTY_NOT_OWNABLE", `${boardSquare(sq).name} cannot be mortgaged`);
  const lot = state.lots[sq]!;
  if (lot.owner !== seat) return no("PROPERTY_NOT_OWNER", `you do not own ${s.name}`);
  if (lot.mortgaged) return no("PROPERTY_MORTGAGED", `${s.name} is already mortgaged`);
  if (inAuction(state, sq)) return no("PROPERTY_IN_AUCTION", `${s.name} is being auctioned`);
  if (lot.level > 0 || constructionAt(state, sq)) return no("PROPERTY_HAS_BUILDINGS", "sell the buildings before mortgaging the deed");
  if (lotPledged(state, sq)) return no("PROPERTY_PLEDGED", `${s.name} is already pledged as security for a loan`);
  const pledge = contractPledge(state, sq);
  if (pledge) return no("PROPERTY_PLEDGED", `${s.name} cannot be mortgaged: ${pledge}`);
  if (!seatMay(state, seat, "canBorrowBank")) return no("PROPERTY_RESTRICTED", "your condition prevents borrowing from the bank");
  if (bankingLive(state) && !mortgagesAllowed(state, seat)) return no("PROPERTY_RATING", "Rated D: MBP writes no mortgages");
  return null;
}

export function checkRedeem(state: GameState, seat: SeatId, sq: number): Check {
  const p = playing(state);
  if (p) return p;
  const s = ownable(sq);
  if (!s) return no("PROPERTY_NOT_OWNABLE", `${boardSquare(sq).name} is not a deed`);
  const m = mortgageOn(state, sq);
  if (!m) return no("PROPERTY_NOT_MORTGAGED", `${s.name} is not mortgaged`);
  if (m.debtor !== seat && state.lots[sq]!.owner !== seat) return no("PROPERTY_NOT_OWNER", `you neither owe nor own ${s.name}`);
  if (inAuction(state, sq)) return no("PROPERTY_IN_AUCTION", `${s.name} is being auctioned`);
  const claim = positionClaim(state, m);
  if (payable(state, seat) < claim) return no("INSUFFICIENT_FUNDS", `redemption costs ƒ${(claim / 100).toFixed(2)}`);
  return null;
}

export function checkSetPolicy(state: GameState, seat: SeatId, w: number, policy: RentPolicy): Check {
  const p = playing(state);
  if (p) return p;
  if (!Number.isInteger(w) || w < 1 || w > 8) return no("INVALID_ARGUMENT", `no ward ${w}`);
  const name = boardWard(w as WardId).name;
  if (charterHolder(state, w) !== seat) return no("PROPERTY_NO_CHARTER", `you do not hold the ${name} charter`);
  if (chartersSuspended(state, seat)) return no("PROPERTY_CHARTER_SUSPENDED", "your Ward Charters are suspended");
  if (!(["benevolent", "fair", "firm", "gouging"] as string[]).includes(policy)) return no("INVALID_ARGUMENT", `unknown policy ${String(policy)}`);
  if (!policyAllowed(state, w, policy))
    return no("PROPERTY_POLICY_RESTRICTED", isRentControlled(state, w) ? `${name} is under Rent Control (policy capped at Fair)` : `${name}'s rent policy is locked or capped`);
  const ws = wardState(state, w);
  const target = ws.nextPolicy ? ws.nextPolicy.policy : ws.policySetBy === seat ? ws.policy : null;
  if (target === policy) return no("PROPERTY_NO_CHANGE", ws.nextPolicy ? `${policy} is already set for next quarter` : `the policy is already ${policy}`);
  return null;
}

export function checkPayArrears(state: GameState, seat: SeatId): Check {
  const p = playing(state);
  if (p) return p;
  if (!arrearsOf(state, seat)) return no("PROPERTY_NO_ARREARS", "you owe no land tax arrears");
  if (payable(state, seat) <= 0) return no("INSUFFICIENT_FUNDS", "you have no cash");
  return null;
}
