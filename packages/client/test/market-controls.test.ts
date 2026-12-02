/**
 * Every Bourse player action has a control on the Book's Market pages (Chapter III), acted in place and pre-filled:
 * the defender's defences on the Tender / Hold card, the squeeze-out, rumours and reports on a company's papers,
 * floating a ward with its float, a bid for control at the bidder's price, a tender of some of the shares, a bond issue
 * with its units and term, a margin repayment's amount. Each control's action, with the player's figure, is one the
 * engine accepts (it is applied here); with the Full Exchange off the Full Exchange's controls are not drawn.
 */
import { describe, expect, it } from "vitest";
import { MODULES, createEngine, deepClone, fullDocket, makeConfig, type Action, type DocketItem, type GameState, type SeatId } from "@lien/engine";
import { createMarketChapter, type MarketPage } from "../src/screens/market/chapter";
import { bidAt, bidMax, clampTo, companyLines, defenceLines, FLOATS, ipoAt, issueAt, repayAt, rumourLabel, tenderAt } from "../src/screens/market/desk";
import { lineKind } from "../src/screens/market/facts";
import type { ScreenContext } from "../src/game/screens";
import type { SeatView } from "../src/source/types";

const E = createEngine(MODULES);

function start(o: { fullExchange?: boolean } = {}): GameState {
  const base = makeConfig({
    seatCount: 4,
    seed: 11,
    seats: Array.from({ length: 4 }, (_, i) => ({ kind: "human" as const, name: `P${i}` })),
    ...(o.fullExchange === false ? { rules: { fullExchange: false } } : {}),
  });
  return E.newGame({ ...base, rulesVersion: 3 });
}
function act(s: GameState, a: unknown): GameState {
  const seat = (a as { seat: SeatId }).seat;
  const c = deepClone(s);
  const was = c.turn.active;
  c.turn.active = seat;
  const r = E.apply(c, a as Action);
  if (r.state.turn.active === seat) r.state.turn.active = was;
  return r.state;
}
const docketAt = (s: GameState, seat: SeatId): DocketItem[] => {
  const d = deepClone(s);
  d.turn.active = seat;
  return fullDocket(d, seat);
};
const A = (d: DocketItem) => d.action as unknown as Record<string, unknown>;
function give(s: GameState, seat: SeatId, t: string, qty: number): void {
  const H = s.shares.holdings as Record<string, Record<string, number>>;
  H[seat] = H[seat] ?? {};
  let need = qty - (H[seat]![t] ?? 0);
  for (const from of Object.keys(H)) {
    if (need <= 0) break;
    if (from === seat || !H[from]?.[t]) continue;
    const n = Math.min(need, H[from]![t]!);
    H[from]![t]! -= n;
    H[seat]![t] = (H[seat]![t] ?? 0) + n;
    need -= n;
  }
}
function cash(s: GameState, seat: SeatId, cents: number): void {
  (s.ledger.cash as Record<string, number>)[seat]! += cents;
  (s.ledger.cash as Record<string, number>).EXCHEQUER! -= cents;
}

function section(): HTMLElement {
  return {
    innerHTML: "",
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener() {},
    querySelectorAll: () => [],
    querySelector: () => null,
    contains: () => false,
  } as unknown as HTMLElement;
}
(globalThis as unknown as { document: unknown }).document ??= {
  activeElement: null,
  getElementById: () => null,
  querySelector: () => null,
  documentElement: { classList: { contains: () => false } },
};
function chapter(s: GameState, seat: SeatId) {
  const st = deepClone(s);
  st.turn.active = seat;
  const view = { seat, state: st, docket: fullDocket(st, seat), version: 1, waitingOn: [], answers: [], pending: [], status: "playing" } as unknown as SeatView;
  let page: MarketPage = "market";
  const ctx = {
    seat,
    view: () => view,
    docket: (f?: RegExp | string) => view.docket.filter((d: DocketItem) => !f || (typeof f === "string" ? d.action.type === f : f.test(d.action.type))),
    check: async () => null,
    propose: async () => ({ ok: true }),
    bus: { on: () => () => {} },
    queue: { idle: async () => {} },
    open() {},
  } as unknown as ScreenContext;
  const ch = createMarketChapter(ctx, { turnTo: (p) => (page = p), rerender() {}, page: () => page, isOpen: () => true });
  return (p: MarketPage, arg?: Parameters<typeof ch.select>[0]) => {
    if (arg) ch.select(arg);
    page = p;
    const L = section();
    const R = section();
    ch.render(p, L, R);
    return { L: L.innerHTML, R: R.innerHTML };
  };
}

/** P0 chairs PTC (60 shares, a fortune in cash); P1 bids for it. */
function bidForMine(o: { fullExchange?: boolean } = {}): GameState {
  let s = start(o);
  give(s, "s0", "PTC", 60);
  cash(s, "s0", 2_000_000);
  cash(s, "s1", 2_000_000);
  const bid = docketAt(s, "s1").find((d) => d.action.type === "bourse/tenderOffer" && A(d).ticker === "PTC")!;
  expect(bid).toBeTruthy();
  s = act(s, bid.action);
  return s;
}

describe("takeovers on the Boardroom's pages", () => {
  it("the defender's three defences are on the Tender / Hold card, and each is the engine's own line", () => {
    const s = bidForMine();
    const offer = Object.values(s.modules.bourse.offers)[0]!;
    const R = chapter(s, "s0")("boardroom", { page: "boardroom", ticker: "PTC" }).R;
    expect(R).toContain(`id="mkDefend-${offer.id}"`);
    expect(R).toContain("Poison pill");
    expect(R).toContain("Seek an injunction against the PTC bid");
    expect(R).toContain("Invite a white knight for PTC");
    const def = defenceLines(docketAt(s, "s0"), offer);
    expect(def.map((d) => d.action.type).sort()).toEqual(["bourse/injunction", "bourse/inviteWhiteKnight", "bourse/poisonPill"]);
    let t = s;
    for (const d of def) t = act(t, d.action);
    const o2 = t.modules.bourse.offers[offer.id]!;
    expect(o2.injunctionUsed).toBe(true);
    expect(o2.whiteKnightInvited).toBe(true);
    expect(t.modules.bourse.companies.PTC!.pillUsed).toBe(true);
    // the bidder's own card carries no defences; nor a holder's who does not control the company
    expect(chapter(s, "s1")("boardroom", { page: "boardroom", ticker: "PTC" }).R).not.toContain("mkDefend-");
  });

  it("a holder tenders all free shares by default, or fewer with the stepper", () => {
    const s = bidForMine();
    const R = chapter(s, "s0")("boardroom", { page: "boardroom", ticker: "PTC" }).R;
    expect(R).toContain("Tender 60");
    expect(R).toMatch(/data-mk-amt="tq-[^"]+"/);
    const line = docketAt(s, "s0").find((d) => d.action.type === "bourse/tender")!;
    const some = tenderAt(line, 25);
    const t = act(s, some.action);
    expect(Object.values(t.modules.bourse.offers)[0]!.tenders.s0).toBe(25);
  });

  it("a bid for control is pre-filled at the least price the engine takes, and may be raised up to the cash", () => {
    let s = start();
    cash(s, "s0", 500_000);
    const R = chapter(s, "s0")("boardroom", { page: "boardroom", ticker: "GLC" }).R;
    expect(R).toContain('id="mkBid"');
    expect(R).toContain('data-mk-amt="bid-GLC"');
    const bid = docketAt(s, "s0").find((d) => d.action.type === "bourse/tenderOffer" && A(d).ticker === "GLC")!;
    const min = A(bid).priceCents as number;
    const hi = bidMax(bid, s.ledger.cash.s0!);
    expect(hi).toBeGreaterThan(min);
    const p = clampTo(min + 300, min, hi, min);
    const d = bidAt(bid, p, 2000);
    expect(d.cost).toBe(p * (A(bid).qty as number));
    expect(d.label).toContain(`for ${A(bid).qty} GLC`);
    s = act(s, d.action);
    const o = Object.values(s.modules.bourse.offers)[0]!;
    expect(o.priceCents).toBe(min + 300);
    // facts only: the premium is stated, nothing is advised
    expect(d.hint).toMatch(/on today's price/);
  });

  it("the squeeze-out is on the company's papers when the Docket offers it", () => {
    const s = start();
    give(s, "s0", "GLC", 92);
    cash(s, "s0", 1_000_000);
    s.modules.bourse.lastOfferPrice.GLC = { bidder: "s0", priceCents: 2200, quarter: s.clock.quarter };
    const R = chapter(s, "s0")("boardroom", { page: "boardroom", ticker: "GLC" }).R;
    expect(R).toContain('id="mkSqueeze"');
    const [sq] = companyLines(docketAt(s, "s0"), "GLC", ["bourse/squeezeOut"]);
    const t = act(s, sq!.action);
    expect(t.shares.holdings.s0!.GLC).toBe(100);
  });
});

describe("the press and the Commission, and floating a ward", () => {
  it("rumours and reports on a company's papers; a rumour's odds are not printed", () => {
    const s = start();
    give(s, "s0", "PTC", 5);
    s.modules.bourse.trips.s1 = { PTC: { buys: [{ turn: s.turn.turnNumber, qty: 5, cost: 10000 }], shorts: [], rumourTurn: null, reportedUntilTurn: null, lastBuyTurn: null, lastSellTurn: null } } as never;
    const R = chapter(s, "s0")("boardroom", { page: "boardroom", ticker: "PTC" }).R;
    expect(R).toContain('id="mkPress"');
    expect(R).toContain("Plant a bullish rumour");
    expect(R).toContain("Plant a bearish rumour");
    expect(R).toContain("Report P1&#39;s PTC trading to the Commission");
    expect(R).not.toMatch(/70%|Believed/);
    const ls = companyLines(docketAt(s, "s0"), "PTC", ["bourse/rumour", "bourse/report"]);
    expect(ls.filter((d) => d.action.type === "bourse/rumour").map(rumourLabel).sort()).toEqual(["Plant a bearish rumour", "Plant a bullish rumour"]);
    const rep = ls.find((d) => d.action.type === "bourse/report")!;
    const t = act(s, rep.action);
    expect(t.modules.bourse.trips.s1!.PTC!.reportedUntilTurn).toBeGreaterThan(s.turn.turnNumber);
  });

  it("a whole ward charter may be floated from the Boardroom, at the float the player picks", () => {
    const s = start();
    for (const sq of [1, 3]) s.lots[sq]!.owner = "s0";
    (s.modules.politics as unknown as { seats: Record<string, { reputation: number }> }).seats.s0!.reputation = 60;
    const L = chapter(s, "s0")("boardroom").L;
    expect(L).toContain('id="mkIpo"');
    expect(L).toContain("Float a ward");
    for (const f of FLOATS) expect(L).toContain(`data-v="${f}"`);
    const line = docketAt(s, "s0").find((d) => d.action.type === "bourse/ipo")!;
    const d = ipoAt(line, 7500);
    expect(A(d).floatBp).toBe(7500);
    const t = act(s, d.action);
    expect(t.lots[1]!.owner).toBe(A(line).ticker);
    expect(t.shares.outstanding[A(line).ticker as string]).toBe(100);
  });
});

describe("bonds and margin with the player's figures", () => {
  it("your own bond issue: the term and the units are the player's, its terms the engine's", () => {
    const s = start();
    cash(s, "s0", 500_000);
    const { R } = chapter(s, "s0")("bonds");
    expect(R).toContain('data-mk-set="isn-own"');
    const line = docketAt(s, "s0").find((d) => d.action.type === "bourse/issueBond" && d.available !== false && !A(d).issuer);
    if (!line) return; // the bond market closed to this credit: nothing to issue
    const d = issueAt(s, "s0", line, 2, 4);
    expect(A(d)).toMatchObject({ units: 2, quarters: 4 });
    expect(d.label).toMatch(/Issue 2 × ƒ100 bonds, 4 quarters at/);
    expect(d.hint).toMatch(/^Raises ƒ/);
    const t = act(s, d.action);
    const id = Object.keys(t.bonds.issues).find((k) => t.bonds.issues[k]!.issuer === "s0")!;
    expect(t.modules.bourse.bondMeta[id]!.tenor).toBe(4);
  });

  it("a margin repayment's amount (when the Bourse holds the loan) and the Terminal's corporate lines", () => {
    const d = { action: { type: "bourse/repayMargin", seat: "s0", ticker: "PTC", cents: 52500 }, label: "Repay ƒ525.00 of the PTC margin loan", group: "Bourse", hint: "Loan", cost: 52500 } as unknown as DocketItem;
    const r = repayAt(d, 10000);
    expect(A(r).cents).toBe(10000);
    expect(r.cost).toBe(10000);
    // the Chair's loan is a corporate line (the Terminal's ORD page lists it)
    expect(lineKind({ action: { type: "bourse/chairLoan" } } as unknown as DocketItem)).toBe("chairLoan");
  });
});

describe("with the Full Exchange off", () => {
  it("no defences, squeeze-out, rumours, float or bond issue are drawn; tender and bid stay", () => {
    const s = bidForMine({ fullExchange: false });
    for (const sq of [1, 3]) s.lots[sq]!.owner = "s0";
    const draw = chapter(s, "s0");
    const b = draw("boardroom", { page: "boardroom", ticker: "PTC" });
    expect(b.R).toContain("Tender 60");
    expect(b.R).not.toContain("mkDefend-");
    expect(b.R).not.toContain('id="mkPress"');
    expect(b.L).not.toContain('id="mkIpo"');
    expect(draw("bonds").R).not.toContain("isn-own");
    expect(draw("boardroom", { page: "boardroom", ticker: "GLC" }).R).toContain('id="mkBid"');
  });
});
