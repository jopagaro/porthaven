/**
 * The property section of the Docket. `explainPropertyActions` lists every candidate
 * action with its cost/effect line and, when unavailable, the reason; the module's
 * availableActions keeps only the available ones (the Docket must only list actions
 * that apply without error).
 */
import { formatFlorins, type Cents } from "../../math/money";
import { BOARD, ward as boardWard, type WardId } from "../../core/board";
import type { DocketItem } from "../../core/module";
import { greyByTurn } from "../../core/turnRules";
import { PROPERTY_ANSWER_ACTIONS } from "./actions";
import type { Action, GameState, SeatId } from "../../core/types";
import { arrearsOf, assessedValue, charterHolder, mortgageOn, mortgageRateBp, ownable, positionClaim, pstate, streetSquare, wardState } from "./calc";
import { RENT_POLICIES, RENT_POLICY_MILLIS } from "./constants";
import { englishNextMin, sealedMinimum } from "./auctions";
import { payable } from "./ops";
import { buildCostFor, checkBuild, checkDemolish, checkMortgage, checkPayArrears, checkRedeem, checkSetPolicy, type Check } from "./rules";
import { DEV_LEVELS, DEMOLITION_REFUND_BP } from "../../core/board";

export interface PropertyDocketLine {
  action: Action;
  label: string;
  group: string;
  /** Up-front cash cost to the seat (omitted for actions that pay the seat). */
  cost: Cents | null;
  /** One-line cost/effect description. */
  effect: string;
  available: boolean;
  /** Why the action is unavailable (null when available). */
  reason: string | null;
}

const f = (c: Cents) => formatFlorins(c);

function line(action: Action, label: string, group: string, cost: Cents | null, effect: string, check: Check): PropertyDocketLine {
  return { action, label, group, cost, effect, available: check === null, reason: check ? check.msg : null };
}

/** Every property action relevant to the seat right now, available or not. */
export function explainPropertyActions(state: GameState, seat: SeatId): PropertyDocketLine[] {
  return greyByTurn({ name: "property", answerActions: PROPERTY_ANSWER_ACTIONS }, state, rawPropertyLines(state, seat));
}

function rawPropertyLines(state: GameState, seat: SeatId): PropertyDocketLine[] {
  const out: PropertyDocketLine[] = [];
  if (state.status !== "playing") return out;
  const cash = payable(state, seat);
  const p = pstate(state);

  // ---- Decisions waiting on this seat
  const solvent = state.seats.some((s) => s.id === seat && s.status === "active");
  for (const pend of state.pending) {
    if (!solvent || pend.module !== "property" || !pend.seats.includes(seat)) continue;
    if (pend.kind === "buyOrDecline") {
      const sq = pend.data["square"] as number;
      const price = pend.data["price"] as Cents;
      const name = BOARD[sq]!.name;
      out.push(
        line({ type: "property/buy", seat, square: sq }, `Buy ${name} for ${f(price)}`, "Purchase", price, `Deed to you; assessed ${f(assessedValue(state, sq))}`,
          cash >= price ? null : { code: "INSUFFICIENT_FUNDS", msg: `you have ${f(cash)}` }),
      );
      out.push(line({ type: "property/decline", seat, square: sq }, `Decline — auction ${name}`, "Purchase", null, `English auction opens at ${f(Math.floor(price / 2))}`, null));
    } else if (pend.kind === "englishAuction") {
      const a = p.auctions.find((x) => x.id === pend.data["auction"]);
      if (!a || a.kind !== "english") continue;
      const need = englishNextMin(a);
      const name = BOARD[a.subject.square]!.name;
      const steps = [need, need + 5000, need + 10000];
      steps.forEach((amt, i) => {
        if (i > 0 && amt > cash) return;
        out.push(
          line({ type: "property/bid", seat, auction: a.id, cents: amt }, `Bid ${f(amt)} for ${name}`, "Auction", amt,
            a.highBid === null ? "Opening bid" : `High bid ${f(a.highBid)} (${a.leader})`,
            cash >= amt ? null : { code: "INSUFFICIENT_FUNDS", msg: `you have ${f(cash)}` }),
        );
      });
      out.push(line({ type: "property/pass", seat, auction: a.id }, `Drop out of the ${name} auction`, "Auction", null, "Passing is final", null));
    } else if (pend.kind === "sealedAuction") {
      const a = p.auctions.find((x) => x.id === pend.data["auction"]);
      if (!a || a.kind !== "sealed") continue;
      const name = BOARD[a.subject.square]!.name;
      const min = sealedMinimum(a);
      out.push(
        line({ type: "property/sealedBid", seat, auction: a.id, cents: min }, `Sealed bid ${f(min)} (reserve) for ${name}`, "Auction", min, "Second-price: the winner pays the next-highest bid",
          cash >= min ? null : { code: "INSUFFICIENT_FUNDS", msg: `you have ${f(cash)}` }),
      );
      const assessed = Math.floor(assessedValue(state, a.subject.square) / 100) * 100;
      if (assessed > min && assessed <= cash)
        out.push(line({ type: "property/sealedBid", seat, auction: a.id, cents: assessed }, `Sealed bid ${f(assessed)} (assessed value) for ${name}`, "Auction", assessed, "Second-price: the winner pays the next-highest bid", null));
      out.push(line({ type: "property/sealedBid", seat, auction: a.id, cents: 0 }, `No bid for ${name}`, "Auction", null, "Abstain", null));
    }
  }

  // ---- Desk: development, mortgages
  for (const lot of state.lots) {
    const sq = lot.square;
    const s = ownable(sq);
    if (!s) continue;
    const owned = lot.owner === seat;
    const st = streetSquare(sq);
    if (owned && st) {
      const nextLevel = Math.min(4, lot.level + 1);
      const cost = buildCostFor(state, seat, sq);
      const chk = checkBuild(state, seat, sq);
      // Only show building on streets in a chartered ward (otherwise the list is just noise).
      if (charterHolder(state, st.ward) === seat)
        out.push(line({ type: "property/build", seat, square: sq }, `Build a ${DEV_LEVELS[nextLevel]!.name} on ${s.name}`, "Development", cost, `Ready next turn; rent ×${DEV_LEVELS[nextLevel]!.rentMult}`, chk));
      if (lot.level > 0) {
        const refund = Math.floor((st.buildCost * DEMOLITION_REFUND_BP) / 10000);
        out.push(line({ type: "property/demolish", seat, square: sq }, `Demolish a level on ${s.name}`, "Development", null, `Receive ${f(refund)} (50% of build cost)`, checkDemolish(state, seat, sq)));
      }
    }
    if (owned && !lot.mortgaged)
      out.push(line({ type: "property/mortgage", seat, square: sq }, `Mortgage ${s.name}`, "Mortgages", null,
        `Receive ${f(s.mortgageValue)} at ${(mortgageRateBp(state, seat) / 100).toFixed(2)}% p.a. floating; ${state.config.rules.mortgageRule === "classic" ? "no rent" : "half rent"} while mortgaged`,
        checkMortgage(state, seat, sq)));
    const m = mortgageOn(state, sq);
    if (m && (m.debtor === seat || owned)) {
      const claim = positionClaim(state, m);
      out.push(line({ type: "property/redeem", seat, square: sq }, `Redeem ${s.name}`, "Mortgages", claim, `Pay principal + accrued ${f(claim)}`, checkRedeem(state, seat, sq)));
    }
  }

  // ---- Rent policy for chartered wards
  for (let w = 1; w <= 8; w++) {
    if (charterHolder(state, w) !== seat) continue;
    const name = boardWard(w as WardId).name;
    const cur = wardState(state, w);
    const target = cur.nextPolicy ? cur.nextPolicy.policy : cur.policySetBy === seat ? cur.policy : null;
    for (const pol of RENT_POLICIES) {
      if (target === pol) continue;
      out.push(line({ type: "property/setRentPolicy", seat, ward: w, policy: pol }, `Set ${name} rent policy to ${pol}`, "Tenants", null, `Rents ×${(RENT_POLICY_MILLIS[pol] / 1000).toFixed(2)} from next quarter`, checkSetPolicy(state, seat, w, pol)));
    }
  }

  // ---- Land tax arrears
  const arr = arrearsOf(state, seat);
  if (arr) out.push(line({ type: "property/payArrears", seat }, `Pay land tax arrears (${f(arr.principal)})`, "Taxes", Math.min(arr.principal, cash), "A senior claim in insolvency", checkPayArrears(state, seat)));
  return out;
}

export function propertyDocket(state: GameState, seat: SeatId): DocketItem[] {
  return explainPropertyActions(state, seat)
    .filter((l) => l.available)
    .map((l) => {
      const item: DocketItem = { action: l.action, label: l.label, group: l.group, hint: l.effect };
      if (l.cost !== null) item.cost = l.cost;
      return item;
    });
}
