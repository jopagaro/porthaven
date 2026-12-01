/**
 * Rules edition 3 on the client's Market, Money and setup facts (docs/MULTIPLAYER_ECONOMY.md §2 rules 6–14, the Full
 * Exchange setting; docs/MAYORALTY.md §2.7 levers): the Boardroom's register (100 shares, 51 chair, 25 a block), the
 * Chair's desk (dividend, the company's loan), the levers' lines, takeover offers for the Tender / Hold card, the price
 * on the slip and its refusal when the price has moved, "Ask the table" (requests, sealed bids, instalments), the deed's
 * rent line, and the Full Exchange from the charter to the engine's config. Every figure is the engine's own reader.
 */
import { describe, expect, it } from "vitest";
import { MODULES, createEngine, deepClone, fullDocket, isEngineError, makeConfig, type Action, type DocketItem, type GameState, type SeatId } from "@lien/engine";
import { setLotOwner } from "@lien/engine/src/core/tables";
import { midPriceCents } from "@lien/engine/src/modules/bourse/market";
import { LEVER_OF } from "@lien/engine/src/modules/politics/levers";
import { annuityPaymentExact } from "@lien/engine/src/finance/finance";
import { leverLines, offerFacts, readBoardroom, slantMotions } from "../src/screens/market/boardroom";
import { PRICE_MOVED, readMarket, shownPriceOf, templateLine } from "../src/screens/market/facts";
import { instalmentOf, readMoney } from "../src/screens/book-money/facts";
import { ceilingAt, readFacts, rentLineOf } from "../src/screens/book/model";
import { configFromCharter } from "../src/game/charter";
import { termsLines } from "../src/screens/multiplayer/model";
import type { SeatView } from "../src/source/types";
import { SOLO } from "./helpers";

const E = createEngine(MODULES);

function start(o: { fullExchange?: boolean; rulesVersion?: number } = {}): GameState {
  const base = makeConfig({
    seatCount: 4,
    seed: 11,
    seats: Array.from({ length: 4 }, (_, i) => ({ kind: "human" as const, name: `P${i}` })),
    ...(o.fullExchange === false ? { rules: { fullExchange: false } } : {}),
  });
  return E.newGame({ ...base, rulesVersion: o.rulesVersion ?? 3 });
}

/** Apply `action` with its seat on turn for this one action (as the engine's own tests do). */
function act(s: GameState, a: Record<string, unknown>): GameState {
  const seat = a.seat as SeatId;
  const c = deepClone(s);
  const was = c.turn.active;
  c.turn.active = seat;
  const r = E.apply(c, a as unknown as Action);
  if (r.state.turn.active === seat) r.state.turn.active = was;
  return r.state;
}
function codeOf(f: () => unknown): string {
  try {
    f();
  } catch (e) {
    if (isEngineError(e)) return e.code;
    throw e;
  }
  return "OK";
}

/** A seat's view as the client reads it (the state and the seat's Docket). */
function viewOf(s: GameState, seat: SeatId): SeatView {
  return { seat, state: s, docket: fullDocket(s, seat), version: 0, waitingOn: [], answers: [], pending: [], status: "playing" } as unknown as SeatView;
}

describe("the Boardroom's register (edition 3)", () => {
  it("every company has 100 shares; 51 chair it and 25 make a block; each has its lever", () => {
    const s = start();
    const b = readBoardroom(s, "s0")!;
    expect(b.e3).toBe(true);
    expect(b.fullExchange).toBe(true);
    expect(b.companies.length).toBe(8);
    for (const c of b.companies) {
      expect(c.outstanding).toBe(100);
      expect(c.chairAt).toBe(51);
      expect(c.blockAt).toBe(25);
      expect(c.chair).toBeNull();
      expect(c.levers).toEqual([...(LEVER_OF[c.ticker] ?? [])]);
      expect(c.leverUsed).toBe(false);
    }
  });

  it("before edition 3 there are no levers and no Chair's loan", () => {
    const b = readBoardroom(start({ rulesVersion: 2 }), "s0")!;
    expect(b.e3).toBe(false);
    expect(b.companies.every((c) => c.levers.length === 0 && c.room === null && c.loan === null)).toBe(true);
  });

  it("51 shares make the seat its Chair: the dividend keys, the lever's lines and the company's loan", () => {
    let s = start();
    s = act(s, { type: "bourse/buy", seat: "s0", ticker: "PGZ", qty: 51 });
    const b = readBoardroom(s, "s0")!;
    const pgz = b.companies.find((c) => c.ticker === "PGZ")!;
    expect(pgz.isChair).toBe(true);
    expect(pgz.chair).toMatchObject({ seat: "s0", who: "You", qty: 51 });
    expect(readBoardroom(s, "s1")!.companies.find((c) => c.ticker === "PGZ")!.chair).toMatchObject({ seat: "s0", who: "P0" });
    const v = viewOf(s, "s0");
    // the dividend: the Chair's setPayout lines (the one in force is not offered)
    const pay = v.docket.filter((d) => d.action.type === "bourse/setPayout" && (d.action as unknown as { ticker: string }).ticker === "PGZ");
    expect(pay.length).toBe(2);
    // the lever: the chair's own lines plus a slant line per agenda motion and direction
    const ls = leverLines(v.docket, s, "s0", "PGZ", true);
    const own = v.docket.filter((d) => d.action.type === "politics/lever" && (d.action as unknown as { ticker: string }).ticker === "PGZ");
    expect(own.length).toBeGreaterThan(0);
    expect(ls.length).toBe(own.length + 2 * slantMotions(s).length);
    expect(leverLines(viewOf(s, "s1").docket, s, "s1", "PGZ", false)).toEqual([]);
    // the Chair's loan: the room is the engine's; borrowing ƒ10 locks shares and is owed back
    expect(pgz.room).not.toBeNull();
    if (pgz.room!.room >= 1000) {
      const s2 = act(s, { type: "bourse/chairLoan", seat: "s0", ticker: "PGZ", cents: 1000 });
      const c2 = readBoardroom(s2, "s0")!.companies.find((c) => c.ticker === "PGZ")!;
      expect(c2.loan).toMatchObject({ principal: 1000 });
      expect(c2.securing).toBeGreaterThan(0);
      expect(s2.ledger.cash.s0).toBe(s.ledger.cash.s0! + 1000);
    } else expect(pgz.room!.reason.length).toBeGreaterThan(0);
  });

  it("a takeover offer is on every holder's Tender / Hold card with its facts", () => {
    let s = start();
    s = act(s, { type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 5 });
    const s1Desk = deepClone(s);
    s1Desk.turn.active = "s1";
    const bid = fullDocket(s1Desk, "s1").find((d) => d.action.type === "bourse/tenderOffer" && (d.action as unknown as { ticker: string }).ticker === "PTC");
    expect(bid).toBeTruthy();
    s = act(s, bid!.action as unknown as Record<string, unknown>);
    const offers = offerFacts(s, "s0");
    expect(offers.length).toBe(1);
    const o = offers[0]!;
    expect(o).toMatchObject({ ticker: "PTC", bidder: "s1", bidderName: "P1", mine: false, yourTender: 0, yourFree: 5 });
    expect(o.priceCents).toBe((bid!.action as unknown as { priceCents: number }).priceCents);
    expect(o.refAtOfferCents).not.toBeNull();
    expect(offerFacts(s, "s1")[0]!.mine).toBe(true);
    // Tender: the Docket's line for all five free shares; after it, the withdrawal (Hold)
    const tender = fullDocket(s, "s0").find((d) => d.action.type === "bourse/tender")!;
    expect((tender.action as unknown as { qty: number }).qty).toBe(5);
    s = act(s, tender.action as unknown as Record<string, unknown>);
    expect(offerFacts(s, "s0")[0]!.yourTender).toBe(5);
    expect(fullDocket(s, "s0").some((d) => d.action.type === "bourse/withdrawTender")).toBe(true);
  });
});

describe("the order slip (edition 3)", () => {
  it("each order line carries the price it was written at; a moved price is refused with the engine's code", () => {
    const s = start();
    const f = readMarket(viewOf(s, "s0"))!;
    expect(f.e3).toBe(true);
    expect(f.commissionBp).toBe(100);
    expect(f.quotes.every((q) => q.outstanding === 100)).toBe(true);
    const tpl = templateLine(viewOf(s, "s0").docket, "PTC", 1)!;
    expect(shownPriceOf(tpl)).toBe(midPriceCents(s, "PTC"));
    // the slip sends the line with the player's quantity: taken at the shown price, refused at another
    expect(codeOf(() => act(s, { ...(tpl.action as object), qty: 3 } as Record<string, unknown>))).toBe("OK");
    expect(codeOf(() => act(s, { ...(tpl.action as object), qty: 3, priceCents: shownPriceOf(tpl)! + 1 } as Record<string, unknown>))).toBe(PRICE_MOVED);
  });

  it("before edition 3 the lines carry no price", () => {
    const s = start({ rulesVersion: 2 });
    const tpl = templateLine(viewOf(s, "s0").docket, "PTC", 1)!;
    expect(shownPriceOf(tpl)).toBeNull();
    expect(readMarket(viewOf(s, "s0"))!.e3).toBe(false);
  });
});

describe("the Full Exchange setting", () => {
  it("off: the Market reads it, and no short, margin or opening-bell line is on the Docket", () => {
    const on = start();
    const off = start({ fullExchange: false });
    expect(readMarket(viewOf(off, "s0"))!.fullExchange).toBe(false);
    expect(readBoardroom(off, "s0")!.fullExchange).toBe(false);
    const types = (s: GameState) => new Set(fullDocket(s, "s0").map((d: DocketItem) => d.action.type + ((d.action as unknown as { borrow?: number }).borrow ? ":margin" : "")));
    expect([...types(on)].some((t) => t === "bourse/short")).toBe(true);
    for (const t of ["bourse/short", "bourse/openingBell", "bourse/buy:margin", "bourse/rumour", "banking/marginBorrow"]) expect(types(off).has(t)).toBe(false);
  });

  it("the charter passes it to the engine's config only when it is off (a game with it on keeps its config)", () => {
    expect(configFromCharter({ ...SOLO }).config.rules.fullExchange).toBeUndefined();
    expect(configFromCharter({ ...SOLO, rules: { ...SOLO.rules, fullExchange: true } }).config.rules.fullExchange).toBeUndefined();
    const off = configFromCharter({ ...SOLO, rules: { ...SOLO.rules, fullExchange: false } });
    expect(off.config.rules.fullExchange).toBe(false);
    expect(off.settings.rules?.fullExchange).toBe(false);
  });

  it("the lobby's terms say so when the host has set it", () => {
    const t = Object.fromEntries(termsLines({ seatCount: 4, rules: { harbourmaster: true, fullExchange: false } }));
    expect(t["House rules"]).toBe("Harbourmaster on · Full Exchange off");
    const t2 = Object.fromEntries(termsLines({ seatCount: 4, rules: { harbourmaster: true } }));
    expect(t2["House rules"]).toBe("Harbourmaster on");
  });
});

describe("Ask the table (edition 3)", () => {
  it("a request is the asker's own line and every other seat's to bid on, with the engine's floor and ceiling", () => {
    let s = start();
    s = act(s, { type: "banking/askTable", seat: "s1", cents: 50_000, quarters: 4, pledge: [] });
    const asker = readMoney(viewOf(s, "s1"))!.table;
    expect(asker.open).toBe(true);
    expect(asker.requests).toHaveLength(1);
    expect(asker.requests[0]).toMatchObject({ seat: "s1", who: "You", mine: true, cents: 50_000, quarters: 4, pledge: [], bids: 0, myBidBp: null });
    const me = readMoney(viewOf(s, "s0"))!.table;
    const r = me.requests[0]!;
    expect(r).toMatchObject({ who: "P1", mine: false });
    expect(r.floorBp).toBeLessThanOrEqual(r.ceilingBp);
    expect(r.ceilingBp).toBeLessThanOrEqual(me.usuryCapBp);
    // the bid sheet's template: the Docket's bid line for this request
    const bid = fullDocket(s, "s0").find((d) => d.action.type === "banking/bidLoan" && (d.action as unknown as { request: string }).request === r.id);
    expect(bid).toBeTruthy();
    // a bid at the floor: only the bidder sees his own rate; the asker sees one sealed bid
    s = act(s, { type: "banking/bidLoan", seat: "s0", request: r.id, rateBp: r.floorBp });
    expect(readMoney(viewOf(s, "s0"))!.table.requests[0]!.myBidBp).toBe(r.floorBp);
    expect(readMoney(viewOf(s, "s1"))!.table.requests[0]).toMatchObject({ bids: 1, myBidBp: null });
    expect(readMoney(viewOf(s, "s2"))!.table.requests[0]!.myBidBp).toBeNull();
    // the sheet's instalment line is the engine's annuity
    expect(instalmentOf(50_000, 1000, 4)).toBe(Math.round(annuityPaymentExact(50_000, 1000, 4)));
  });

  it("the pledgeable deeds are the seat's free ones", () => {
    const s = deepClone(start());
    setLotOwner(s, 37, "s0");
    setLotOwner(s, 39, "s0");
    const t = readMoney(viewOf(s, "s0"))!.table;
    expect(t.pledgeable.map((d) => d.sq)).toEqual([37, 39]);
    expect(t.pledgeable.every((d) => d.assessed > 0)).toBe(true);
    // a deed already securing a loan is not offered
    s.lots[37]!.mortgaged = true;
    expect(readMoney(viewOf(s, "s0"))!.table.pledgeable.map((d) => d.sq)).toEqual([39]);
  });

  it("there is no table before edition 3", () => {
    expect(readMoney(viewOf(start({ rulesVersion: 2 }), "s0"))!.table.open).toBe(false);
  });
});

describe("the deed card (edition 3)", () => {
  it("prints the rent held at the deed's value and the ward levy in it", () => {
    const s = deepClone(start());
    setLotOwner(s, 39, "s0");
    s.lots[39]!.level = 4;
    const line = rentLineOf(s, 39)!;
    expect(line).not.toBeNull();
    expect(line.levyTicker).toBe("CHR");
    expect(line.levyCents).toBeGreaterThan(0);
    expect(line.text).toMatch(/of it ƒ[\d,]+ to CHR$/);
    const deed = readFacts(viewOf(s, "s0"))!.deeds.find((d) => d.sq === 39)!;
    expect(deed.rentLine?.text).toBe(line.text);
    // a ladder row above the deed's value at its level is capped at that value
    const capped = deed.ladder.filter((r) => r.capped !== undefined);
    expect(capped.length).toBeGreaterThan(0);
    for (const r of capped) {
      const lv = r.key === "lot" || r.key === "charter" ? 0 : Number(r.key.slice(1));
      expect(r.capped).toBe(ceilingAt(s, 39, lv));
      expect(r.cents).toBeGreaterThan(r.capped!);
    }
  });

  it("before edition 3 the ladder is as printed, with no rent line", () => {
    const s = deepClone(start({ rulesVersion: 2 }));
    setLotOwner(s, 39, "s0");
    const deed = readFacts(viewOf(s, "s0"))!.deeds.find((d) => d.sq === 39)!;
    expect(deed.rentLine).toBeNull();
    expect(deed.ladder.every((r) => r.capped === undefined)).toBe(true);
  });
});
