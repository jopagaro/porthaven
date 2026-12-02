/**
 * The Market chapter's pages under rules edition 3, drawn as markup (no browser: the pages are strings into two stub
 * page sections): the Boardroom (pp. 25–26) with the register, the Chair's desk, the lever and the Tender / Hold card;
 * the order slip's commission and the price it was written at; the Full Exchange off (no Short key, the margin page's
 * note); the bonds board's units. Every control is a Docket line or the engine's own action with the player's figure.
 */
import { describe, expect, it } from "vitest";
import { MODULES, createEngine, deepClone, fullDocket, makeConfig, type Action, type DocketItem, type GameState, type SeatId } from "@lien/engine";
import { createMarketChapter, type MarketPage } from "../src/screens/market/chapter";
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
function act(s: GameState, a: Record<string, unknown>): GameState {
  const seat = a.seat as SeatId;
  const c = deepClone(s);
  const was = c.turn.active;
  c.turn.active = seat;
  const r = E.apply(c, a as unknown as Action);
  if (r.state.turn.active === seat) r.state.turn.active = was;
  return r.state;
}

// a page section and a document, as far as the chapter touches them while drawing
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
  const view = { seat, state: s, docket: fullDocket(s, seat), version: 1, waitingOn: [], answers: [], pending: [], status: "playing" } as unknown as SeatView;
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

describe("the Boardroom (pp. 25–26)", () => {
  it("is in the chapter between the order slip and the bonds board", () => {
    const draw = chapter(start(), "s0");
    const sum = draw("market");
    expect(sum.R).toContain('data-mk-go="boardroom"');
    const o = draw("order");
    expect(o.R).toContain('data-mk-go="boardroom"');
    const b = draw("bonds");
    expect(b.L).toContain('data-mk-go="boardroom"');
  });

  it("lists the companies with their chairs, and states the register's rule as a fact", () => {
    const { L, R } = chapter(start(), "s0")("boardroom");
    expect(L).toContain("The Boardroom");
    expect(L).toContain("<b>100</b> shares");
    expect(L).toContain("<b>51</b> chair it");
    expect(L).toContain("<b>25</b> make a block");
    expect((L.match(/data-mk-co=/g) ?? []).length).toBe(8);
    expect(R).toContain("51 chair it · 25 a block");
    expect(R).toMatch(/lever/);
    // facts only: nobody is told what to do
    for (const w of [/should/i, /recommend/i, /best/i, /likely/i, /probab/i]) expect(L + R).not.toMatch(w);
  });

  it("the Chair's desk: the dividend keys, the loan in ƒ10 steps pre-filled with the room, the lever with its terms", () => {
    let s = start();
    s = act(s, { type: "bourse/buy", seat: "s0", ticker: "PGZ", qty: 51 });
    const { R } = chapter(s, "s0")("boardroom", { page: "boardroom", ticker: "PGZ" });
    expect(R).toContain("You chair it");
    expect(R).toContain("mk-payout");
    expect(R).toContain("Dividend, of the quarter's earnings");
    expect(R).toContain("Pull the lever");
    expect(R).toContain("Print a story");
    const dk = fullDocket(s, "s0").find((d) => d.action.type === "bourse/chairLoan");
    if (dk) {
      const room = (dk.action as unknown as { cents: number }).cents;
      expect(R).toContain("The Chair's loan");
      expect(R).toContain('data-mk-amt="mkLoanAmt"');
      expect(R).toContain(`Up to ƒ${(room / 100).toLocaleString("en-GB", { maximumFractionDigits: 0 })}`);
    }
    // a rival's view of the same company: who chairs it, and the lever's printed terms, with no controls
    const other = chapter(s, "s1")("boardroom", { page: "boardroom", ticker: "PGZ" }).R;
    expect(other).toContain("P0 chairs it");
    expect(other).not.toContain("Pull the lever");
    expect(other).toContain("+5 with one at-large councillor of the chair&#39;s choosing");
  });

  it("an offer brings the Tender / Hold card, with the offer's facts", () => {
    let s = start();
    s = act(s, { type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 5 });
    const d = deepClone(s);
    d.turn.active = "s1";
    const bid = fullDocket(d, "s1").find((x) => x.action.type === "bourse/tenderOffer" && (x.action as unknown as { ticker: string }).ticker === "PTC")!;
    s = act(s, bid.action as unknown as Record<string, unknown>);
    const { L, R } = chapter(s, "s0")("boardroom", { page: "boardroom", ticker: "PTC" });
    expect(L).toContain("Offers in play");
    expect(R).toContain("Tender or hold · PTC");
    expect(R).toContain("Tender 5");
    expect(R).toContain('data-mk-hold="');
    expect(R).toContain("closes at the end of");
  });
});

describe("the order slip and the Full Exchange (edition 3)", () => {
  it("prints the 1% commission and the price the slip was written at", () => {
    const { L, R } = chapter(start(), "s0")("order", { page: "order", ticker: "PTC", side: "buy", qty: 3 });
    expect(L).toContain("Commission at 1% of the order");
    expect(R).toContain("Price on the slip");
    expect(L).toContain('id="mkSideShort"');
  });

  it("with the Full Exchange off: no Short key, and the margin pages say why there are no lines", () => {
    const draw = chapter(start({ fullExchange: false }), "s0");
    const o = draw("order", { page: "order", ticker: "PTC", side: "buy", qty: 3 });
    expect(o.L).not.toContain('id="mkSideShort"');
    expect(o.L).not.toContain('id="mkSideCover"');
    expect(draw("market").R).not.toContain('data-mk-go="margin"');
    const m = draw("margin");
    expect(m.L).toContain("played only with the Full Exchange");
  });

  it("the bonds board orders city bonds in ƒ100 units, one to start", () => {
    const s = start();
    const draw = chapter(s, "s0");
    const city = Object.values(s.bonds.issues).find((b) => b.issuer === "EXCHEQUER" && b.status === "active");
    if (!city) return;
    const { R } = draw("bonds", { page: "bonds", bond: city.id });
    if (!fullDocket(s, "s0").some((d) => d.action.type === "bourse/buyBond" && (d.action as unknown as { bond: string }).bond === city.id)) return;
    expect(R).toContain('data-mk-units="mkBondBuy"');
    expect(R).toContain(`Buy 1 ${city.id} bond`);
    expect(R).toContain("1 × ƒ100 face");
  });
});
