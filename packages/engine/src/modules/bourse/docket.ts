/**
 * The bourse's Docket entries. `bourseDocket` lists available actions (each with a
 * label, a cost and an effect line) and a few unavailable ones with the reason;
 * `availableActions` keeps only the ones that apply without error.
 */
import { detExp } from "../../math/det";
import { roundHalfEven, formatFlorins, type Cents } from "../../math/money";
import { WARDS } from "../../core/board";
import type { DocketItem } from "../../core/module";
import { greyByTurn } from "../../core/turnRules";
import { BOURSE_OFF_TURN_ACTIONS } from "./actions";
import { bondsOf, sharesOf } from "../../core/tables";
import type { Action, GameState, SeatId, Ticker } from "../../core/types";
import { BOND_FACE, COMMISSION_WINDOW_TURNS, INITIAL_MARGIN, OPENING_BELL_CAP, PERMANENT_SHARE, REPORT_COST, RUMOUR_COST, RUMOUR_COST_PGZ, SHORT_COLLATERAL } from "./params";
import { bourseOf, mustCompany, quote, refCents, tradingRestriction } from "./market";
import { bankingLive, bankingPledged, contractsEncumbered, contractsForbidSale, politicsMarginBan } from "./integration";
import {
  absorbAllowed,
  carryDue,
  controllerOf,
  defenderOf,
  isMunicipal,
  lendable,
  marginPos,
  marketOpen,
  onFloor,
  ownDesk,
  pgzControlledBy,
  pledged,
  shortCollateral,
  shortPos,
  shortQty,
} from "./ops";
import { openingBellOpen, openingBellPrice } from "./trading";
import { activeOffer, bondIssueCheck, freeShares, ipoEligibility, minOfferPrice, sharesToControl, squeezeOutOpen } from "./corporate";
import { bondFair, dealerTotal } from "./bonds";
import { issueTerms } from "./bonds";
import { docketLots, e3, fullExchange, openingBellCap } from "./edition3";
import { E3_OWN_TURN_ORDERS } from "./trading";
import { chairLoanOf, chairLoanRoom, chairLocked } from "./chair";
import { midPriceCents } from "./market";

export interface BourseDocketItem extends DocketItem {
  available: boolean;
  /** Why the action is unavailable (when available is false). */
  reason?: string;
}

const f = (c: number) => formatFlorins(roundHalfEven(c), true);
const pct = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(2)}%`;

function cash(state: Readonly<GameState>, seat: SeatId): Cents {
  return state.ledger.cash[seat] ?? 0;
}

function item(action: Action, label: string, group: string, cost: Cents | undefined, hint: string): BourseDocketItem {
  const it: BourseDocketItem = { action, label, group, hint, available: true };
  if (cost !== undefined) it.cost = cost;
  return it;
}

function blocked(action: Action, label: string, group: string, reason: string): BourseDocketItem {
  return { action, label, group, hint: reason, available: false, reason };
}

const WARD_TICKERS = ["DOC", "TAN", "MKT", "FDY", "CNL", "UNI", "EMB", "CRH"];

export function bourseDocket(state: Readonly<GameState>, seat: SeatId): BourseDocketItem[] {
  return gatedBourseDocket(state, seat);
}

function rawBourseDocket(state: Readonly<GameState>, seat: SeatId): BourseDocketItem[] {
  const b = bourseOf(state);
  if (!b?.companies || !marketOpen(state)) return [];
  const seatState = state.seats.find((s) => s.id === seat);
  if (!seatState || seatState.status !== "active") return [];
  const out: BourseDocketItem[] = [];
  const floor = onFloor(state, seat);
  const myCash = cash(state, seat);
  const ed3 = e3(state);
  const fx = fullExchange(state);
  const bell = fx && openingBellOpen(state, seat);
  const bellCap = ed3 ? openingBellCap(state) : OPENING_BELL_CAP;
  // Edition 3: an order carries the price it was shown (refused if the price has moved).
  const shown = (t: Ticker): { priceCents?: Cents } => (ed3 ? { priceCents: midPriceCents(state, t) } : {});

  for (const t of b.order) {
    const c = b.companies[t]!;
    if (isMunicipal(state, t)) continue;
    const ref = refCents(c);
    // Opening bell: buy at the listing price, up to ƒ500.
    if (bell) {
      const left = bellCap - (b.openingBell[seat] ?? 0);
      const px = openingBellPrice(state, t);
      const n = Math.min(Math.floor(left / px), Math.floor(myCash / px), sharesOf(state as GameState, "ECONOMY", t));
      if (n > 0)
        out.push(
          item({ type: "bourse/openingBell", seat, ticker: t, qty: n }, `Opening bell: buy ${n} ${t} at ${f(px)}`, "Bourse", n * px, `Listing price (or the market, if higher), no impact or commission (${f(bellCap)} per seat before your first roll).`),
        );
    }
    // Buys.
    const lots = docketLots(state);
    for (const n of lots) {
      if (sharesOf(state as GameState, "ECONOMY", t) < n) continue;
      const fl = quote(state, t, n, { onFloor: floor, absorb: absorbAllowed(state, seat, t, n), seat });
      const cost = -fl.cashDelta;
      const a: Action = { type: "bourse/buy", seat, ticker: t, qty: n, ...shown(t) };
      const label = `Buy ${n} ${t} @ ${f(fl.avgPrice)}`;
      const hint = ed3
        ? `Impact ${pct(fl.logImpact)} (a quarter of it stays); ${floor ? "on the Bourse square: no commission" : `commission ${f(fl.commission)}`}.`
        : `Impact ${pct(fl.logImpact)} (25% permanent); ${floor ? "floor privilege: no spread or commission" : `spread 1% + commission ${f(fl.commission)}`}.`;
      if (cost <= myCash) out.push(item(a, label, "Bourse", cost, hint));
      else if (n === lots[0]) out.push(blocked(a, label, "Bourse", `needs ${f(cost)}`));
    }
    // Margin buy of 10 shares (2 in edition 3), borrowing up to half.
    const mq = ed3 ? 2 : 10;
    if (fx && !bankingLive(state) && !politicsMarginBan(state, seat) && sharesOf(state as GameState, "ECONOMY", t) >= mq) {
      const fl = quote(state, t, mq, { onFloor: floor, absorb: absorbAllowed(state, seat, t, mq), seat });
      const cost = -fl.cashDelta;
      const pos = marginPos(state, seat, t);
      const refAfter = ref * detExp(PERMANENT_SHARE * fl.logImpact);
      const limit = INITIAL_MARGIN * refAfter * (pledged(pos) + mq) - (pos?.principal ?? 0);
      const borrow = Math.floor(Math.min(cost / 2, limit * 0.999));
      if (borrow > 0 && cost - borrow <= myCash)
        out.push(
          item({ type: "bourse/buy", seat, ticker: t, qty: mq, borrow, ...shown(t) }, `Buy ${mq} ${t} on margin (borrow ${f(borrow)})`, "Bourse", cost - borrow, `Margin loan at base + 3%; called below 30% equity, force-sold back to 50%.`),
        );
    }
    // Sells.
    const held = sharesOf(state as GameState, seat, t);
    const sellable = contractsForbidSale(state, seat, t) ? 0 : held - bankingPledged(state, seat, t) - contractsEncumbered(state, seat, t) - chairLocked(state, seat, t);
    if (sellable > 0) {
      for (const n of sellable > 5 ? [5, sellable] : [sellable]) {
        const fl = quote(state, t, -n, { onFloor: floor, absorb: absorbAllowed(state, seat, t, -n), seat });
        out.push(item({ type: "bourse/sell", seat, ticker: t, qty: n, ...shown(t) }, `Sell ${n === held ? "all " : ""}${n} ${t} @ ${f(fl.avgPrice)}`, "Bourse", undefined, `Receive ${f(fl.cashDelta)} (impact ${pct(fl.logImpact)}).`));
      }
    }
    const mp = marginPos(state, seat, t);
    const mpCash = mp ? myCash - carryDue(state, mp) : 0;
    if (mp && mp.principal > 0 && mpCash > 0) {
      const amt = Math.min(mp.principal, mpCash);
      out.push(item({ type: "bourse/repayMargin", seat, ticker: t, cents: amt }, `Repay ${f(amt)} of the ${t} margin loan`, "Bourse", amt, `Loan ${f(mp.principal)} on ${pledged(mp)} pledged shares.`));
    }
    // Shorts.
    const sp = shortPos(state, seat, t);
    if (sp) {
      const n = shortQty(sp);
      const fl = quote(state, t, n, { onFloor: floor, absorb: absorbAllowed(state, seat, t, n), seat });
      const cost = -fl.cashDelta + carryDue(state, sp);
      if (cost <= myCash + shortCollateral(sp))
        out.push(item({ type: "bourse/cover", seat, ticker: t, qty: n, ...shown(t) }, `Cover the ${n}-share ${t} short`, "Bourse", Math.max(0, cost - shortCollateral(sp)), `Buy back at ${f(fl.avgPrice)}; collateral ${f(shortCollateral(sp))} is released.`));
    }
    if (fx) {
      const n = ed3 ? 2 : 10;
      const a: Action = { type: "bourse/short", seat, ticker: t, qty: n, ...shown(t) };
      const label = `Short ${n} ${t}`;
      if (politicsMarginBan(state, seat)) {
        if (t === b.order[0]) out.push(blocked(a, label, "Bourse", "short selling is suspended while your scandal is 75 or more"));
      } else if (lendable(state, t) >= n) {
        const fl = quote(state, t, -n, { onFloor: floor, absorb: absorbAllowed(state, seat, t, -n), seat });
        const refAfter = ref * detExp(PERMANENT_SHARE * fl.logImpact);
        const need = SHORT_COLLATERAL * refAfter * (shortQty(sp) + n) - shortCollateral(sp);
        const netCost = Math.max(0, need) - fl.cashDelta + (sp ? carryDue(state, sp) : 0);
        if (netCost + 100 <= myCash)
          out.push(item(a, label, "Bourse", Math.max(0, roundHalfEven(netCost)), `Borrowed from MBP; 150% collateral in escrow, fee 1.5% a quarter, you pay the dividends.`));
      }
    }
    // Rumours.
    const rc = pgzControlledBy(state, seat) ? RUMOUR_COST_PGZ : RUMOUR_COST;
    if (fx && myCash >= rc && (t === "PGZ" || held > 0 || sp))
      for (const d of [1, -1] as const)
        out.push(item({ type: "bourse/rumour", seat, ticker: t, direction: d }, `Plant a ${d > 0 ? "bullish" : "bearish"} rumour about ${t}`, "Bourse", rc, "Believed ~70% of the time (crowd drift ~8%); scandal +3; raises Commission odds."));
    // Reports (§8.12): a rival with an open round trip in this ticker inside the Commission window.
    if (fx && myCash >= REPORT_COST)
      for (const r of state.seats) {
        if (r.id === seat || r.status !== "active") continue;
        const tb = b.trips?.[r.id]?.[t];
        if (!tb) continue;
        const turn = state.turn.turnNumber;
        if (tb.reportedUntilTurn !== null && turn <= tb.reportedUntilTurn) continue;
        const recent = [...tb.buys, ...tb.shorts].some((l) => turn - l.turn <= COMMISSION_WINDOW_TURNS);
        if (!recent) continue;
        out.push(item({ type: "bourse/report", seat, target: r.id, ticker: t }, `Report ${r.name}'s ${t} trading to the Commission`, "Bourse", REPORT_COST, "Doubles their inquiry chance on a profitable close for 8 rolls."));
      }
    // Payout policy (controlling holder).
    if (controllerOf(state, t) === seat)
      for (const bp of [0, 4000, 10000])
        if (bp !== c.payoutBp)
          out.push(item({ type: "bourse/setPayout", seat, ticker: t, payoutBp: bp }, `Set ${t} payout to ${bp / 100}%`, "Bourse", undefined, bp === 0 ? "Paying nothing while others hold costs Reputation −2 a quarter." : "Dividends are paid at quarter-end."));
    // Edition 3: the Chair's loan, against the Chair's own shares (locked while it is open).
    if (ed3 && ownDesk(state, seat)) {
      const r = chairLoanRoom(state, seat, t);
      if (r.room > 0)
        out.push(item({ type: "bourse/chairLoan", seat, ticker: t, cents: r.room }, `Borrow ${f(r.room)} from ${t} as its Chair`, "Bourse", undefined, `Base rate + 1% a year, paid to ${t} each quarter-end; your ${r.shares} ${t} are locked until it is repaid; due in full at the first quarter-end you are not Chair.`));
      const owed = chairLoanOf(state, seat, t);
      if (owed && owed.principal > 0 && myCash > 0) {
        const amt = Math.min(owed.principal, myCash);
        out.push(item({ type: "bourse/repayChairLoan", seat, ticker: t, cents: amt }, `Repay ${f(amt)} of your loan from ${t}`, "Bourse", amt, `Owed ${f(owed.principal)}; ${chairLocked(state, seat, t)} ${t} locked.`));
      }
    }
    // Takeovers.
    if (ownDesk(state, seat)) {
      const need = sharesToControl(state, seat, t);
      if (need > 0) {
        const off = activeOffer(state, t);
        let price = minOfferPrice(state, t);
        if (off) price = Math.max(price, Math.ceil(off.priceCents * 1.05 - 1e-9));
        const escrow = price * need;
        const others = state.shares.outstanding[t]! - sharesOf(state as GameState, seat, t);
        if (need <= others && escrow <= myCash)
          out.push(
            item(
              { type: "bourse/tenderOffer", seat, ticker: t, priceCents: price, qty: need },
              `Bid ${f(price)} for ${need} ${t} (control)`,
              "Takeovers",
              escrow,
              ed3
                ? "Escrowed; closes at the next quarter-end; the public tenders in step with the premium over today's price (all of it at 20%); every holder may tender or hold."
                : "Escrowed; open one quarter; holders tender at ≥ their valuation.",
            ),
          );
      }
    }
  }

  // Offers in play: tender, or defend.
  for (const o of Object.values(b.offers)) {
    if (o.bidder !== seat) {
      const free = freeShares(state, seat, o.ticker);
      if (free > 0 && o.tenders[seat] !== free)
        out.push(item({ type: "bourse/tender", seat, offer: o.id, qty: free }, `Tender ${free} ${o.ticker} at ${f(o.priceCents)}`, "Takeovers", undefined, "Paid at the offer's close if the bidder passes 50%."));
      if (o.tenders[seat] !== undefined)
        out.push(item({ type: "bourse/withdrawTender", seat, offer: o.id }, `Withdraw your ${o.ticker} tender`, "Takeovers", undefined, "Tenders are irrevocable only once the offer closes."));
    }
    if (fx && ownDesk(state, seat) && defenderOf(state, o.ticker, o.bidder) === seat) {
      const c = mustCompany(state, o.ticker);
      if (!c.pillUsed)
        out.push(item({ type: "bourse/poisonPill", seat, ticker: o.ticker }, `Poison pill: issue ${ed3 ? 20 : 100} ${o.ticker} to holders`, "Takeovers", undefined, "Dilutes the bidder; once per company."));
      if (!o.injunctionUsed && myCash >= 10000)
        out.push(item({ type: "bourse/injunction", seat, offer: o.id }, `Seek an injunction against the ${o.ticker} bid`, "Takeovers", 10000, "Delays the offer one quarter."));
      if (!o.whiteKnightInvited)
        out.push(item({ type: "bourse/inviteWhiteKnight", seat, offer: o.id }, `Invite a white knight for ${o.ticker}`, "Takeovers", undefined, "Counter-bids must beat the offer by 5%."));
    }
  }
  for (const [t, last] of Object.entries(b.lastOfferPrice)) {
    if (!fx || last.bidder !== seat || !ownDesk(state, seat) || !b.companies[t] || b.companies[t]!.municipalised || !squeezeOutOpen(state, last)) continue;
    const n = state.shares.outstanding[t]!;
    const mine = sharesOf(state as GameState, seat, t);
    if (mine * 10000 >= 9000 * n && mine < n) {
      // Buy-ins of shorts are forced first; require enough cash with a margin for those.
      const cost = (n - mine) * last.priceCents;
      if (cost * 1.5 + 10000 <= myCash)
        out.push(item({ type: "bourse/squeezeOut", seat, ticker: t }, `Squeeze out the last ${n - mine} ${t}`, "Takeovers", cost, "Compulsory purchase at the offer price."));
    }
  }

  // IPO your ward.
  if (fx && ownDesk(state, seat)) {
    for (const w of WARDS) {
      const chk = ipoEligibility(state, seat, w.id);
      const ticker = WARD_TICKERS[w.id - 1]!;
      if (!chk.ok) continue;
      if (state.shares.outstanding[ticker] !== undefined || Object.prototype.hasOwnProperty.call(state.ledger.cash, ticker)) continue;
      if (myCash < 20000) continue;
      out.push(item({ type: "bourse/ipo", seat, ward: w.id, ticker, floatBp: 4900 }, `IPO ${w.name} as ${ticker} (float 49%)`, "Bourse", 20000, "V = 0.8 × assessed + 8 × average rent; ƒ200 filing + 5% underwriting to MBP."));
    }
  }

  // Bonds.
  for (const bond of Object.values(state.bonds.issues)) {
    if (bond.module !== "bourse" || bond.status === "matured") continue;
    const avail = bondsOf(state as GameState, "ECONOMY", bond.id);
    if (bond.status === "active" && avail >= 10 && bond.issuer !== seat) {
      const cost = dealerTotal(state, bond.id, 1, 10);
      const fair = bondFair(state, bond.id);
      if (cost <= myCash)
        out.push(item({ type: "bourse/buyBond", seat, bond: bond.id, units: 10 }, `Buy 10 ${bond.issuer} ${(bond.couponBp / 100).toFixed(2)}% bonds (Q${bond.maturityQuarter})`, "Bonds", cost, `Yield ${(fair.yieldBp / 100).toFixed(2)}%; clean ${f(fair.clean)} + accrued ${f(fair.accrued)} per ƒ100.`));
    }
    const mine = bondsOf(state as GameState, seat, bond.id);
    if (mine > 0) {
      const cashIn = dealerTotal(state, bond.id, -1, mine);
      out.push(item({ type: "bourse/sellBond", seat, bond: bond.id, units: mine }, `Sell ${mine} ${bond.id} bonds`, "Bonds", undefined, `Receive ${f(cashIn)} at the dealer's bid.`));
    }
  }
  if (fx && ownDesk(state, seat)) {
    const n = 8;
    const chk = bondIssueCheck(state, seat, seat, 1, n);
    const a: Action = { type: "bourse/issueBond", seat, units: 1, quarters: n };
    if (!chk.ok) out.push(blocked(a, "Issue 8-quarter bonds", "Bonds", chk.reason));
    else {
      const units = Math.min(20, Math.floor(chk.capFace / BOND_FACE));
      if (units > 0) {
        const t = issueTerms(state, seat, n, units);
        const fee = t.fee;
        if (fee <= myCash + t.gross)
          out.push(item({ type: "bourse/issueBond", seat, units, quarters: n }, `Issue ${units} × ƒ100 bonds, 8 quarters at ${(t.couponBp / 100).toFixed(2)}%`, "Bonds", undefined, `Raise ${f(t.proceeds)} after the 2% fee; coupons ${f(units * (BOND_FACE * t.couponBp) / 40000)} a quarter.`));
      }
    }
    for (const t of b.order as Ticker[]) {
      if (controllerOf(state, t) !== seat) continue;
      const chk2 = bondIssueCheck(state, seat, t, 1, n);
      if (!chk2.ok) continue;
      const units = Math.min(20, Math.floor(chk2.capFace / BOND_FACE));
      if (units > 0)
        out.push(item({ type: "bourse/issueBond", seat, units, quarters: n, issuer: t }, `Issue ${units} ${t} corporate bonds (8 quarters)`, "Bonds", undefined, "Proceeds go to the company."));
    }
  }
  return out;
}

export function availableBourseActions(state: Readonly<GameState>, seat: SeatId): DocketItem[] {
  return bourseDocket(state, seat)
    .filter((i) => i.available)
    .map(({ available: _a, reason: _r, ...rest }) => rest);
}

/** The Docket with the condition gate applied: everything but margin repayment is greyed out when the seat may not trade. */
export function gatedBourseDocket(state: Readonly<GameState>, seat: SeatId): BourseDocketItem[] {
  const items = greyByTurn(
    { name: "bourse", offTurnActions: BOURSE_OFF_TURN_ACTIONS, offTurnNarrowed: (st, type) => e3(st) && E3_OWN_TURN_ORDERS.includes(type) },
    state,
    rawBourseDocket(state, seat),
  );
  const why = tradingRestriction(state, seat);
  if (!why) return items;
  return items.map((i) => (i.action.type === "bourse/repayMargin" || i.action.type === "bourse/repayChairLoan" || !i.available ? i : { ...i, available: false, reason: why, hint: why }));
}
