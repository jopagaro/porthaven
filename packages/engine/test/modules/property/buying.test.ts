import { describe, expect, it } from "vitest";
import { EngineError, type GameState } from "../../../src/index";
import { act, cash, cfg, ofType, own, pendingOf, propertyEngine, teleport, ZERO_CRIME } from "./helpers";

const eng = propertyEngine({ events: ZERO_CRIME });

function landOn(s: GameState, seat: "s0" | "s1" | "s2", sq: number) {
  return act(eng, s, teleport(seat, sq));
}

function expectFail(s: GameState, a: unknown, code: string) {
  const before = JSON.stringify(s);
  try {
    eng.apply(s, a as never);
    throw new Error("expected a failure");
  } catch (e) {
    expect(e).toBeInstanceOf(EngineError);
    expect((e as EngineError).code).toBe(code);
  }
  expect(JSON.stringify(s)).toBe(before);
}

describe("landing on an unowned deed (§3.4)", () => {
  it("offers it at list price and blocks the turn until answered", () => {
    const s0 = eng.newGame(cfg(2));
    const { state: s, events } = landOn(s0, "s0", 1);
    expect(pendingOf(s, "buyOrDecline")).toHaveLength(1);
    expect(ofType(events, "property/offered")[0]).toMatchObject({ seat: "s0", square: 1, price: 6000 });
    expect(eng.legalActions(s, "s0").some((a) => a.type === "core/roll")).toBe(false);
    const docket = eng.docket(s, "s0").map((d) => d.action.type);
    expect(docket).toEqual(expect.arrayContaining(["property/buy", "property/decline"]));
    expectFail(s, { type: "core/roll", seat: "s0" }, "PENDING_DECISION");
  });

  it("buying pays the Exchequer the list price and transfers the deed", () => {
    let s = landOn(eng.newGame(cfg(2)), "s0", 1).state;
    const exq = cash(s, "EXCHEQUER");
    const r = act(eng, s, { type: "property/buy", seat: "s0", square: 1 });
    s = r.state;
    expect(s.lots[1]!.owner).toBe("s0");
    expect(cash(s, "s0")).toBe(200_000 - 6000);
    expect(cash(s, "EXCHEQUER")).toBe(exq + 6000);
    expect(s.pending).toHaveLength(0);
    expect(ofType(r.events, "property/bought")).toHaveLength(1);
    // the second Docks street completes the charter
    s = landOn(s, "s0", 3).state;
    const r2 = act(eng, s, { type: "property/buy", seat: "s0", square: 3 });
    expect(cash(r2.state, "s0")).toBe(200_000 - 6000 - 8000); // premium street +ƒ20
    expect(ofType(r2.events, "property/charterChanged")[0]).toMatchObject({ ward: 1, from: null, to: "s0" });
  });

  it("rejects buying without an offer, or without the cash", () => {
    const s = eng.newGame(cfg(2));
    expectFail(s, { type: "property/buy", seat: "s0", square: 1 }, "PROPERTY_NO_OFFER");
    let p = landOn(s, "s0", 39).state;
    p.ledger.cash["s0"] = 1000;
    p.ledger.cash["EXCHEQUER"]! += 199_000;
    expectFail(p, { type: "property/buy", seat: "s0", square: 39 }, "INSUFFICIENT_FUNDS");
    expect(eng.docket(p, "s0").map((d) => d.action.type)).toEqual(["property/decline"]);
    p = act(eng, p, { type: "property/decline", seat: "s0", square: 39 }).state;
    expect(p.lots[39]!.owner).toBeNull();
  });

  it("no offer on your own deed or for a non-deed square; rent on a rival's", () => {
    let s = own(eng.newGame(cfg(2)), "s1", [1]);
    const r = landOn(s, "s0", 1);
    expect(r.state.pending).toHaveLength(0);
    expect(ofType(r.events, "property/rentPaid")[0]).toMatchObject({ payer: "s0", owner: "s1", cents: 400, kind: "rent" });
    expect(cash(r.state, "s1") - cash(r.state, "s0")).toBe(800);
    s = landOn(s, "s1", 1).state;
    expect(s.pending).toHaveLength(0);
    s = landOn(s, "s0", 2).state;
    expect(s.pending).toHaveLength(0);
  });

  it("rent is an obligation: a seat may go negative paying it", () => {
    const s = own(eng.newGame(cfg(2)), "s1", [37, 39], 4);
    s.ledger.cash["s0"] = 10_000;
    s.ledger.cash["EXCHEQUER"]! += 190_000;
    const r = landOn(s, "s0", 37);
    expect(cash(r.state, "s0")).toBe(10_000 - 280_000);
  });
});

describe("English auction after a decline (§3.4)", () => {
  it("opens at 50% of list, ƒ10 increments, human bidders until one is left", () => {
    let s = landOn(eng.newGame(cfg(2)), "s0", 1).state;
    let r = act(eng, s, { type: "property/decline", seat: "s0", square: 1 });
    s = r.state;
    const opened = ofType(r.events, "property/auctionOpened")[0]!;
    expect(opened).toMatchObject({ kind: "english", minimum: 3000, bidders: ["s0", "s1"] });
    const id = opened.auction;
    expect(pendingOf(s, "englishAuction")[0]!.seats).toEqual(["s0", "s1"]);
    expectFail(s, { type: "property/bid", seat: "s1", auction: id, cents: 2900 }, "PROPERTY_BID_TOO_LOW");
    expectFail(s, { type: "property/bid", seat: "s1", auction: id, cents: 3050 }, "INVALID_ARGUMENT");
    s = act(eng, s, { type: "property/bid", seat: "s1", auction: id, cents: 3000 }).state;
    expect(pendingOf(s, "englishAuction")[0]!.seats).toEqual(["s0"]);
    expectFail(s, { type: "property/pass", seat: "s1", auction: id }, "ILLEGAL_ACTION");
    expectFail(s, { type: "property/bid", seat: "s0", auction: id, cents: 3050 }, "INVALID_ARGUMENT");
    expectFail(s, { type: "property/bid", seat: "s0", auction: id, cents: 3000 }, "PROPERTY_BID_TOO_LOW");
    s = act(eng, s, { type: "property/bid", seat: "s0", auction: id, cents: 4000 }).state;
    r = act(eng, s, { type: "property/pass", seat: "s1", auction: id });
    s = r.state;
    expect(ofType(r.events, "property/auctionWon")[0]).toMatchObject({ seat: "s0", price: 4000 });
    expect(s.lots[1]!.owner).toBe("s0");
    expect(cash(s, "s0")).toBe(196_000);
    expect(s.pending).toHaveLength(0);
    expect(s.modules.property.auctions).toHaveLength(0);
  });

  it("no bids → unsold, the deed stays with the city", () => {
    let s = landOn(eng.newGame(cfg(2)), "s0", 1).state;
    s = act(eng, s, { type: "property/decline", seat: "s0", square: 1 }).state;
    const id = s.modules.property.auctions[0]!.id;
    s = act(eng, s, { type: "property/pass", seat: "s0", auction: id }).state;
    const r = act(eng, s, { type: "property/pass", seat: "s1", auction: id });
    expect(ofType(r.events, "property/auctionUnsold")).toHaveLength(1);
    expect(r.state.lots[1]!.owner).toBeNull();
    expect(cash(r.state, "s0")).toBe(200_000);
  });

  it("AI seats bid ƒ10 at a time up to their §3.4 limit; the human can outbid", () => {
    let s = landOn(eng.newGame(cfg(3, { ai: [1, 2] })), "s0", 1).state;
    const r = act(eng, s, { type: "property/decline", seat: "s0", square: 1 });
    s = r.state;
    const bids = ofType(r.events, "property/bidPlaced");
    expect(bids[0]).toMatchObject({ seat: "s1", cents: 3000, ai: true });
    expect(bids[1]).toMatchObject({ seat: "s2", cents: 4000, ai: true });
    expect(bids.map((b) => b.cents)).toEqual([3000, 4000, 5000, 6000]);
    const a = s.modules.property.auctions[0]!;
    expect(a.kind === "english" && a.leader).toBe("s2");
    expect(pendingOf(s, "englishAuction")[0]!.seats).toEqual(["s0"]);
    const top = eng.docket(s, "s0").find((d) => d.action.type === "property/bid")!;
    expect(top.cost).toBe(7000);
    const w = act(eng, s, { type: "property/bid", seat: "s0", auction: a.id, cents: 7000 });
    expect(ofType(w.events, "property/auctionWon")[0]).toMatchObject({ seat: "s0", price: 7000 });
    expect(cash(w.state, "s0")).toBe(200_000 - 7000);
  });

  it("an AI that would complete its charter bids up to 1.6 × list", () => {
    let s = own(eng.newGame(cfg(2, { ai: [1] })), "s1", [3]);
    s = landOn(s, "s0", 1).state;
    s = act(eng, s, { type: "property/decline", seat: "s0", square: 1 }).state;
    const a = s.modules.property.auctions[0]!;
    expect(a.kind === "english" && a.aiLimits["s1"]).toBe(9600);
    const id = a.id;
    const r = act(eng, s, { type: "property/bid", seat: "s0", auction: id, cents: 9600 });
    expect(r.state.lots[1]!.owner).toBe("s0"); // the AI's limit is 9600: it cannot raise to ƒ106
    expect(cash(r.state, "s0")).toBe(200_000 - 9600);
  });

  it("an all-AI auction resolves inside the decline action", () => {
    let s = landOn(eng.newGame(cfg(3, { ai: [0, 1, 2] })), "s0", 1).state;
    const r = act(eng, s, { type: "property/decline", seat: "s0", square: 1 });
    s = r.state;
    expect(s.pending).toHaveLength(0);
    const won = ofType(r.events, "property/auctionWon")[0]!;
    expect(won.price).toBe(6000);
    expect(s.lots[1]!.owner).toBe(won.seat);
  });

  it("the docket's auction items all apply", () => {
    let s = landOn(eng.newGame(cfg(3, { ai: [2] })), "s0", 6).state;
    s = act(eng, s, { type: "property/decline", seat: "s0", square: 6 }).state;
    for (const seat of ["s0", "s1"] as const) for (const d of eng.docket(s, seat)) eng.apply(s, d.action);
  });
});
