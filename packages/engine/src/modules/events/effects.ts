/**
 * Effects of every Gazette (§17.1) and Ministry Memo (§17.2) card.
 * Effects owned by this module (conditions, crime, strikes, disasters, money the
 * Ministry pays or charges, deeds it requisitions, the public-works tender) are
 * applied here. Effects owned by other modules (stock prices, earnings, base
 * rate, LVI, mood, reputation, scandal, motions, audits, lawsuits) are published
 * to the effect outbox for their owners (see Effect in state.ts).
 */
import { SQUARE_COURT, square } from "../../core/board";
import type { ModuleContext } from "../../core/module";
import { setLotOwner } from "../../core/tables";
import type { GameState, SeatId } from "../../core/types";
import { roundHalfEven } from "../../math/money";
import { nextInt } from "../../math/rng";
import { cardData } from "./cards";
import {
  BASE_RATE_CARD_BP,
  CENSUS_LVI_BP,
  CLERICAL_ERROR,
  CLERICAL_QUARTERS,
  COMMENDATION_REPUTATION,
  COMMENDATION_SCANDAL,
  CYCLE_ADVISORY_BP,
  EXPOSE_SCANDAL,
  HOUSING_SUBSIDY_PER_LEVEL,
  LUXURY_SURCHARGE_PER_TOWER,
  REQUISITION_BP,
} from "./constants";
import { charterOwner, encumberedSquares, towersOwnedBy, upkeepSkippedLastQuarter } from "./external";
import { present, tryDispatch } from "./bridge";
import {
  activeSeatIds,
  addCondition,
  addModifier,
  adjustCrime,
  chance,
  discardCard,
  drawFrom,
  ev,
  headline,
  moodShift,
  netWorthOf,
  openClericalDebt,
  priceShock,
  publish,
  startStrike,
  triggerDisaster,
} from "./logic";
import { absRound, effectiveRentPolicy } from "./queries";

type Fx = (st: GameState, ctx: ModuleContext, seat: SeatId, src: string) => void;

const lvi = (st: GameState, ctx: ModuleContext, ward: number, pctBp: number, src: string) =>
  publish(st, ctx, "property", "lviShift", { ward, pctBp }, src);

const audit = (st: GameState, ctx: ModuleContext, seat: SeatId, src: string) => {
  addCondition(st, ctx, seat, "audited", src);
  publish(st, ctx, "contracts", "audit", { seat }, src);
};

// ------------------------------------------------------------------ Gazette (§17.1)

export const GAZETTE_EFFECTS: Record<number, Fx> = {
  1: (st, ctx) => triggerDisaster(st, ctx, "harbourFire", "gazette:1"),
  2: (st, ctx, _seat, src) => {
    const now = absRound(st);
    addModifier(st, ctx, { kind: "noTramFees", wards: [], value: 0, policy: null, untilRound: now + 1, untilTurn: null, untilQuarter: null, source: src });
    priceShock(st, ctx, "PTC", -1000, src);
  },
  3: (st, ctx, _seat, src) => {
    lvi(st, ctx, 7, 500, src);
    lvi(st, ctx, 8, 500, src);
    moodShift(st, ctx, 5, src);
  },
  4: (st, ctx, _seat, src) => {
    if (upkeepSkippedLastQuarter(st, "waterworks")) {
      publish(st, ctx, "politics", "forceOutage", { utility: "waterworks", ward: 3 }, src);
      if (!ev(st).outageWards.includes(3)) ev(st).outageWards.push(3);
      const holder = st.lots[12]?.owner ?? null;
      publish(st, ctx, "contracts", "courtClaim", { plaintiff: "EXCHEQUER", defendant: holder ?? "PWW", cause: "typhoid", square: 12 }, src);
    } else {
      priceShock(st, ctx, "PWW", 500, src, { reason: "cleanWater" });
    }
  },
  5: (st, ctx, _seat, src) => {
    publish(st, ctx, "bourse", "earningsSurprise", { ticker: "FSI", pctBp: 4000, reportQuarter: st.clock.quarter + 1 }, src);
  },
  6: (st, ctx, _seat, src) => {
    publish(st, ctx, "politics", "exposeCouncillor", { trait: "corrupt", byElectionQuarter: st.clock.quarter + 1, bribersScandal: EXPOSE_SCANDAL }, src);
  },
  7: (st, ctx, _seat, src) => {
    priceShock(st, ctx, "MBP", -2000, src);
    addModifier(st, ctx, { kind: "marginMaintenance", wards: [], value: 4000, policy: null, untilRound: null, untilTurn: st.turn.turnNumber, untilQuarter: null, source: src });
    // bourse/maintenance keeps the override through turnNumber + turns: 0 = this turn only.
    publish(st, ctx, "bourse", "maintenance", { bp: 4000, turns: 0 }, src);
  },
  8: (st, ctx, _seat, src) => {
    priceShock(st, ctx, "GLC", 1500, src);
    for (let w = 1; w <= 8; w++) {
      if (charterOwner(st, w) !== null && effectiveRentPolicy(st, w) === "gouging") startStrike(st, ctx, w, nextInt(ctx.rng("events"), 1, 2), "coldSnap");
    }
  },
  9: (st, ctx, _seat, src) => {
    addModifier(st, ctx, { kind: "volatilityMult", wards: [], value: 2000, policy: null, untilRound: null, untilTurn: null, untilQuarter: st.clock.quarter + 1, source: src });
    publish(st, ctx, "bourse", "sigma", { multMilli: 2000, quarters: 1 }, src);
    publish(st, ctx, "bourse", "allPriceShock", { pctBp: 500 }, src);
  },
  10: (st, ctx, _seat, src) => lvi(st, ctx, 6, 800, src),
  11: (st, ctx, _seat, src) => {
    publish(st, ctx, "bourse", "wageBill", { ticker: "HSL", deltaCents: 10000, permanent: true }, src);
    addModifier(st, ctx, { kind: "rentPolicyCap", wards: [1], value: 0, policy: "firm", untilRound: null, untilTurn: null, untilQuarter: null, source: src });
    publish(st, ctx, "property", "rentPolicyCap", { ward: 1, cap: "firm" }, src);
  },
  12: (st, ctx, _seat, src) => publish(st, ctx, "politics", "tableMotion", { motion: { kind: "infrastructure", project: "airshipMast", ward: null } }, src),
  13: (st, ctx, _seat, src) => {
    let best: SeatId | null = null;
    let bestNw = -Infinity;
    for (const s of activeSeatIds(st)) {
      const nw = netWorthOf(st, ctx, s);
      if (nw > bestNw) {
        best = s;
        bestNw = nw;
      }
    }
    if (best) audit(st, ctx, best, src);
  },
  14: (st) => adjustCrime(st, 4, 2),
};

// ------------------------------------------------------------------ Ministry Memo (§17.2)

export const MEMO_EFFECTS: Record<number, Fx> = {
  1: (st, ctx, _seat, src) => publish(st, ctx, "macro", "baseRateShift", { deltaBp: BASE_RATE_CARD_BP, immediate: true, outsideCap: true }, src),
  2: (st, ctx, _seat, src) => publish(st, ctx, "macro", "baseRateShift", { deltaBp: -BASE_RATE_CARD_BP, immediate: true, outsideCap: true }, src),
  3: (st, ctx, seat, src) => audit(st, ctx, seat, src),
  4: (st, ctx, seat) => {
    const n = st.lots.filter((l) => l.owner === seat && (l.level === 1 || l.level === 2)).length;
    ctx.transfer("EXCHEQUER", seat, n * HOUSING_SUBSIDY_PER_LEVEL, "events:housingSubsidy");
  },
  5: (st, ctx, seat) => {
    ctx.transfer(seat, "EXCHEQUER", towersOwnedBy(st, seat) * LUXURY_SURCHARGE_PER_TOWER, "events:luxurySurcharge", { allowNegative: true });
  },
  6: (st, ctx, seat, src) => {
    priceShock(st, ctx, "FSI", 500, src);
    const seats = activeSeatIds(st);
    if (ev(st).tender || seats.length === 0) return;
    const pendingId = ctx.addPending({ kind: "tender", seats, data: { drawer: seat } });
    ev(st).tender = { pendingId, drawer: seat, bids: {}, openedTurn: st.turn.turnNumber, seats: [...seats] };
    ctx.emit({ type: "events/tenderOpened", drawer: seat, seats });
  },
  7: (st, ctx, _seat, src) => publish(st, ctx, "politics", "tableMotion", { motion: { kind: "capitalGains" } }, src),
  8: (st, ctx, _seat, src) => {
    for (let w = 1; w <= 8; w++) lvi(st, ctx, w, chance(ctx, 5000) ? CENSUS_LVI_BP : -CENSUS_LVI_BP, src);
    publish(st, ctx, "property", "recalcLandTax", {}, src);
  },
  9: (st, ctx, seat, src) => {
    // politics/commend applies Reputation +5 and scandal −10 (and its own Celebrated mirror).
    publish(st, ctx, "politics", "commend", { seat, reputation: COMMENDATION_REPUTATION, scandal: COMMENDATION_SCANDAL }, src);
    addCondition(st, ctx, seat, "celebrated", src);
  },
  10: (st, ctx, seat) => {
    // A seat in the Debtors' Gaol is served in its cell: the token stays put (§8.2).
    if (ev(st).seats[seat]?.gaol) {
      headline(st, "A Chancery summons is served in the Debtors' Gaol.");
      return;
    }
    ctx.moveTo(seat, SQUARE_COURT, { collectStipend: true, land: true });
  },
  11: (st, ctx, _seat, src) => {
    priceShock(st, ctx, "HSL", -1000, src);
    priceShock(st, ctx, "FSI", 500, src);
  },
  12: (st, ctx, seat, src) => {
    const sq = requisitionTarget(st, seat);
    if (sq === null) {
      headline(st, "The Ministry finds nothing of yours worth requisitioning.");
      return;
    }
    const cents = roundHalfEven(((square(sq) as { price: number }).price * REQUISITION_BP) / 10000);
    // Property owns deed transfers when present (charter bookkeeping); otherwise move the deed directly.
    const viaProperty =
      present(st, "property") && tryDispatch(ctx, { type: "property/compulsoryPurchase", square: sq, basis: "list", pctBp: REQUISITION_BP }) === null;
    if (!viaProperty) {
      ctx.transfer("EXCHEQUER", seat, cents, "events:requisition", { ref: String(sq) });
      setLotOwner(st, sq, null);
    }
    ctx.emit({ type: "events/requisitioned", seat, square: sq, cents });
    publish(st, ctx, "contracts", "appealRight", { seat, square: sq, paid: cents, claim: "exact" }, src, seat);
  },
  13: (st, ctx, seat) => {
    ctx.transfer("EXCHEQUER", seat, CLERICAL_ERROR, "events:clericalError");
    openClericalDebt(st, seat, CLERICAL_ERROR, CLERICAL_QUARTERS);
  },
  14: (st, ctx, seat, src) => {
    const up = chance(ctx, 5000);
    const deltaBp = up ? CYCLE_ADVISORY_BP : -CYCLE_ADVISORY_BP;
    publish(st, ctx, "macro", "cycleAdvanceChance", { deltaBp, quarter: st.clock.quarter }, src, seat);
    ev(st).seats[seat]?.notes.push(`Q${st.clock.quarter}: the phase is ${up ? "more" : "less"} likely to advance this quarter (${up ? "+" : "−"}15%).`);
  },
};

/** Memo 12: the seat's cheapest undeveloped, unmortgaged, unencumbered deed (ties: lowest square). */
export function requisitionTarget(st: GameState, seat: SeatId): number | null {
  const enc = encumberedSquares(st);
  let best: number | null = null;
  let bestPrice = Infinity;
  for (const l of st.lots) {
    if (l.owner !== seat || l.level !== 0 || l.underConstruction || l.mortgaged || enc.has(l.square)) continue;
    const s = square(l.square);
    if (s.kind !== "street" && s.kind !== "tram" && s.kind !== "utility") continue;
    if (s.price < bestPrice) {
      best = l.square;
      bestPrice = s.price;
    }
  }
  return best;
}

/** Draw and resolve the top Gazette or Memo card. */
export function drawAndResolve(st: GameState, ctx: ModuleContext, seat: SeatId, deck: "gazette" | "memo"): number {
  const n = drawFrom(st, ctx, deck);
  const c = cardData(deck, n);
  ctx.emit({ type: "events/cardDrawn", seat, deck, card: n, title: c.title, text: c.text });
  headline(st, deck === "gazette" ? c.title : `Ministry Memo: ${c.title}`);
  // Discard first: a card that moves the token may draw again on landing.
  discardCard(st, deck, n);
  (deck === "gazette" ? GAZETTE_EFFECTS : MEMO_EFFECTS)[n]!(st, ctx, seat, `${deck}:${n}`);
  return n;
}

