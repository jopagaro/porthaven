/**
 * Adversarial review of the events module: each test pins a defect found against
 * GAME_DESIGN §3.5/§8/§11/§17 and ECONOMY_MATH, and stays as a regression test.
 */
import { describe, expect, it } from "vitest";
import { MODULES, checkInvariants, roundHalfEven, deepClone, engine, setLotLevel, setLotMortgaged, setLotOwner, type GameEvent, type GameState } from "../../../src/index";
import { ctxFor, makeRuntime } from "../../../src/core/runtime";
import { companyOf, bourseOf } from "../../../src/modules/bourse/market";
import { estimateNetWorth, eventsModule } from "../../../src/modules/events";
import { drawAndResolve } from "../../../src/modules/events/effects";
import { buyPolicy, drawTip, expectedQuarterRent, fireClaim, startStrike } from "../../../src/modules/events/logic";
import { isWardOnStrike, restrictions, tramFeesSuspended } from "../../../src/modules/events/queries";
import * as propertyCalc from "../../../src/modules/property/calc";
import { E, cash, ev, game, internal, land, nextTurnOf, own, setup, stack } from "./helpers";

const ofType = <T extends GameEvent["type"]>(evs: GameEvent[], t: T) => evs.filter((e) => e.type === t) as Extract<GameEvent, { type: T }>[];

/** A fresh game in the full registry plus a runtime / events context on a draft of it. */
function registry(seed = 5) {
  const d = deepClone(engine.newGame({ seed, seatCount: 4 }));
  const rt = makeRuntime(d, MODULES);
  return { d, rt, ctx: ctxFor(rt, "events") };
}
const lvi = (d: GameState, w: number) => (d.modules.property as unknown as { wards: Record<string, { lviMillis: number }> }).wards[String(w)]!.lviMillis;

describe("review: cross-module delivery", () => {
  it("Royal Visit raises Embassy and Crown LVI by 5% exactly once (not once by the bridge and again by property's inbox)", () => {
    const { d, ctx } = registry();
    const k = d.modules.events.decks.gazette;
    k.draw = [3, ...k.draw.filter((x) => x !== 3)];
    drawAndResolve(d, ctx, "s0", "gazette");
    // Property applies its inbox at its next hook; run one so the shift lands.
    const r = engine.apply(d, engine.legalActions(d, d.turn.active).find((a) => a.type === "core/roll")!);
    expect(lvi(r.state, 7)).toBe(1050);
    expect(lvi(r.state, 8)).toBe(1050);
    expect(lvi(r.state, 6)).toBe(1000);
  });

  it("Census Reassessment moves every ward by exactly ±5%", () => {
    const { d, ctx } = registry(9);
    const k = d.modules.events.decks.memo;
    k.draw = [8, ...k.draw.filter((x) => x !== 8)];
    drawAndResolve(d, ctx, "s0", "memo");
    const r = engine.apply(d, engine.legalActions(d, d.turn.active).find((a) => a.type === "core/roll")!);
    for (let w = 1; w <= 8; w++) expect([950, 1050]).toContain(lvi(r.state, w));
  });

  it("Run on the Merchant Bank: the Bourse's 40% maintenance lasts this turn only", () => {
    const { d, ctx } = registry();
    const k = d.modules.events.decks.gazette;
    k.draw = [7, ...k.draw.filter((x) => x !== 7)];
    drawAndResolve(d, ctx, "s0", "gazette");
    const b = bourseOf(d);
    expect(b.maintenanceOverrideBp).toBe(4000);
    expect(b.maintenanceUntilTurn).toBe(d.turn.turnNumber);
  });
});

describe("review: Market Tips stay secret (a tip's truth must not be readable before it lands)", () => {
  it("the public tipReceived event carries no 'truthful' flag, and a true tip emits no effect event when drawn", () => {
    let s = game(8);
    let trueSeen = 0;
    for (let i = 0; i < 40; i++) {
      const r = land(s, "s0", 20);
      const [t] = ofType(r.events, "events/tipReceived");
      expect(t).toBeDefined();
      expect("truthful" in t!.tip).toBe(false);
      expect(ofType(r.events, "events/effect").filter((e) => e.effect.source.startsWith("tip:"))).toEqual([]);
      if (ev(r.state).seats.s0!.tips.at(-1)!.truthful) trueSeen++;
      s = r.state;
    }
    expect(trueSeen).toBeGreaterThan(0);
  });

  it("a true earnings tip reaches the Bourse at the quarter end, before earnings are reported (same timing, no early leak)", () => {
    for (let seed = 1; seed < 60; seed++) {
      const { d, rt, ctx } = registry(seed);
      const k = d.modules.events.decks.tip;
      k.draw = [4, ...k.draw.filter((x) => x !== 4)]; // FSI +30%
      const tip = drawTip(d, ctx, "s0", "bourse");
      if (!tip.truthful) continue;
      expect(companyOf(d, "FSI")!.surpriseBp).toBe(0);
      const fx = d.modules.events.effects.find((e) => e.source === `tip:${tip.id}`)!;
      expect(fx.delivered).toBe(false);
      eventsModule.onQuarterEnd!(d, "debtService", ctxFor(rt, "events"));
      expect(companyOf(d, "FSI")!.surpriseBp).toBe(3000);
      expect(fx.delivered).toBe(true);
      expect(rt.events.some((e) => e.type === "events/effect" && (e as { effect: { source: string } }).effect.source === `tip:${tip.id}`)).toBe(true);
      expect(checkInvariants(d)).toEqual([]);
      return;
    }
    throw new Error("no true tip drawn");
  });
});

describe("review: insurance loopholes", () => {
  it("Rent Guarantee cannot be bought for a ward already on strike (no cover for a known loss)", () => {
    let s = setup(game(), (d) => {
      own(d, "s0", 1);
      own(d, "s0", 3);
    });
    s = internal(s, { type: "events/startStrike", ward: 1, rounds: 2, cause: "test" }).state;
    expect(isWardOnStrike(s, 1)).toBe(true);
    expect(() => E.apply(s, { type: "events/buyInsurance", seat: "s0", policy: "rentGuarantee", target: 1 })).toThrow(/strike/i);
    expect(E.docket(s, "s0").some((i) => i.action.type === "events/buyInsurance" && (i.action as { policy: string }).policy === "rentGuarantee" && (i.action as { target: number }).target === 1)).toBe(false);
  });

  it("an existing Rent Guarantee still renews through a strike", () => {
    let s = setup(game(), (d) => {
      own(d, "s0", 1);
      own(d, "s0", 3);
    });
    s = E.apply(s, { type: "events/buyInsurance", seat: "s0", policy: "rentGuarantee", target: 1 }).state;
    s = internal(s, { type: "events/startStrike", ward: 1, rounds: 2, cause: "test" }).state;
    const id = ev(s).policies[0]!.id;
    const { state } = (() => {
      const d = deepClone(s);
      const rt = makeRuntime(d, E.modules);
      eventsModule.onQuarterEnd!(d, "gazette", ctxFor(rt, "events"));
      return { state: d };
    })();
    expect(ev(state).policies.map((p) => p.id)).toContain(id);
  });

  it("Fire & Casualty pays only for the levels that were insured when the premium was set", () => {
    const s = setup(game(), (d) => own(d, "s0", 39, 1));
    const d = deepClone(s);
    const rt = makeRuntime(d, E.modules);
    const ctx = ctxFor(rt, "events");
    const p = buyPolicy(d, ctx, "s0", "fire", 39);
    expect(p.premium).toBe(220); // ƒ200 × 1% × 1.1
    setLotLevel(d, 39, 4); // built up after paying a one-level premium
    const before = cash(d, "s0");
    const paid = fireClaim(d, ctx, "s0", 39, 4, "explosion", false);
    expect(paid).toBe(16000); // 80% × one insured level of ƒ200, not four
    expect(cash(d, "s0") - before).toBe(16000);
    expect(checkInvariants(d)).toEqual([]);
  });

  it("renewal re-rates the policy and then covers the new levels", () => {
    const s = setup(game(), (d) => own(d, "s0", 39, 1));
    const d = deepClone(s);
    const rt = makeRuntime(d, E.modules);
    const ctx = ctxFor(rt, "events");
    buyPolicy(d, ctx, "s0", "fire", 39);
    setLotLevel(d, 39, 4);
    eventsModule.onQuarterEnd!(d, "gazette", ctx);
    expect(ev(d).policies[0]!.premium).toBe(880);
    expect(fireClaim(d, ctx, "s0", 39, 4, "explosion", false)).toBe(64000);
  });
});

describe("review: strike duration", () => {
  it("a strike that starts mid-round (Cold Snap) lasts a full round: every seat's next turn", () => {
    let s = game(3);
    s = setup(s, (d) => {
      own(d, "s1", 1);
      own(d, "s1", 3);
      Object.values(d.modules.events.seats).forEach((x) => (x!.assessorPreference = "flat"));
    });
    s = nextTurnOf(s, "s3"); // the last seat of round 1
    expect(s.clock.round).toBe(1);
    s = internal(s, { type: "events/startStrike", ward: 1, rounds: 1, cause: "coldSnap" }).state;
    for (const seat of ["s0", "s1", "s2"] as const) {
      s = nextTurnOf(s, seat);
      expect(isWardOnStrike(s, 1), `still on strike at ${seat}'s turn`).toBe(true);
    }
    s = nextTurnOf(s, "s3");
    expect(isWardOnStrike(s, 1)).toBe(false);
  });

  it("a strike rolled at the quarter end still lasts exactly 1d2 rounds of the next quarter", () => {
    const s = game(4);
    const d = deepClone(s);
    d.turn.phase = "quarterEnd";
    d.clock.round = d.clock.roundsPerQuarter + 1;
    const rt = makeRuntime(d, E.modules);
    startStrike(d, ctxFor(rt, "events"), 2, 1, "tenants");
    expect(isWardOnStrike(d, 2)).toBe(true);
    const next = deepClone(d);
    next.clock.quarter += 1;
    next.clock.round = 1;
    next.turn.phase = "desk";
    next.turn.turnNumber += 4;
    expect(isWardOnStrike(next, 2)).toBe(true);
    next.clock.round = 2;
    next.turn.turnNumber += 4;
    expect(isWardOnStrike(next, 2)).toBe(false);
  });
});

describe("review: conditions", () => {
  it("Injured: telephone only, so no Harbourmaster loan either (§8.1); In Hiding: payments only, no stock orders", () => {
    const inj = internal(game(), { type: "events/addCondition", seat: "s1", condition: "injured" }).state;
    expect(restrictions(inj, "s1").canBorrowHarbourmaster).toBe(false);
    expect(restrictions(inj, "s1").canTradeStocks).toBe(true);
    const hid = internal(game(), { type: "events/addCondition", seat: "s1", condition: "inHiding" }).state;
    expect(restrictions(hid, "s1").canTradeStocks).toBe(false);
    expect(restrictions(hid, "s1").canMakePayments).toBe(true);
    // The Gaol still allows the Harbourmaster (§8.2).
    const g = internal(game(), { type: "events/sendToGaol", seat: "s1", offence: "card" }).state;
    expect(restrictions(g, "s1").canBorrowHarbourmaster).toBe(true);
  });
});

describe("review: rent estimates follow the mortgage rule", () => {
  it("a mortgaged street earns half rent under the modern rule and none under the classic rule", () => {
    const base = setup(game(), (d) => own(d, "s0", 39, 2));
    const full = expectedQuarterRent(base, 39);
    expect(full).toBeGreaterThan(0);
    const modern = setup(base, (d) => setLotMortgaged(d, 39, true));
    expect(expectedQuarterRent(modern, 39)).toBeCloseTo(full / 2, 9);
    const classic = setup(modern, (d) => (d.config.rules.mortgageRule = "classic"));
    expect(expectedQuarterRent(classic, 39)).toBe(0);
    void setLotOwner;
  });
});

describe("review: Rent Guarantee actually pays during strikes in a full game", () => {
  it("a rival landing on a struck, insured street pays the owner 50% of the rent waived (no module else reports it)", () => {
    const { d, rt, ctx } = registry(12);
    for (const sq of [37, 39]) {
      setLotOwner(d, sq, "s1");
      setLotLevel(d, sq, 2);
    }
    buyPolicy(d, ctx, "s1", "rentGuarantee", 8);
    startStrike(d, ctx, 8, 2, "test");
    // What property would charge without the strike:
    const { streetRent } = propertyCalc;
    const view = { ...d, modules: { ...d.modules, events: { ...d.modules.events, strikes: [] } } } as GameState;
    const rent = streetRent(view, 39).cents;
    expect(rent).toBeGreaterThan(0);
    expect(streetRent(d, 39).cents).toBe(0);
    const before = cash(d, "s1");
    const payerBefore = cash(d, "s0");
    ctx.moveTo("s0", 39, { collectStipend: false, land: true });
    expect(cash(d, "s0")).toBe(payerBefore); // the striking tenants pay nothing
    expect(cash(d, "s1") - before).toBe(roundHalfEven(rent / 2));
    expect(checkInvariants(d)).toEqual([]);
  });

  it("no payout without the policy, or when the owner lands on their own street", () => {
    const { d, ctx } = registry(12);
    for (const sq of [37, 39]) {
      setLotOwner(d, sq, "s1");
      setLotLevel(d, sq, 2);
    }
    startStrike(d, ctx, 8, 2, "test");
    const before = cash(d, "s1");
    ctx.moveTo("s0", 39, { collectStipend: false, land: true });
    expect(cash(d, "s1")).toBe(before);
    buyPolicy(d, ctx, "s1", "rentGuarantee", 8);
    const b2 = cash(d, "s1");
    ctx.moveTo("s1", 37, { collectStipend: false, land: true });
    expect(cash(d, "s1")).toBe(b2);
  });
});

describe("review: Harbourmaster arson is not insurable after the fact", () => {
  it("a Fire policy bought this quarter does not pay for arson; one from an earlier quarter does", () => {
    const s = setup(game(), (d) => own(d, "s0", 39, 3));
    const d = deepClone(s);
    const rt = makeRuntime(d, E.modules);
    const ctx = ctxFor(rt, "events");
    buyPolicy(d, ctx, "s0", "fire", 39);
    expect(fireClaim(d, ctx, "s0", 39, 2, "arson", false)).toBe(0);
    expect(fireClaim(d, ctx, "s0", 39, 1, "fire", false)).toBe(16000); // ordinary fire is covered at once
    d.clock.quarter += 1;
    expect(fireClaim(d, ctx, "s0", 39, 2, "arson", false)).toBe(32000);
    expect(fireClaim(d, ctx, "s0", 39, 2, "arson", true)).toBe(0); // complaining voids it (§7.2)
  });
});

describe("review: disaster rounds started during play", () => {
  it("a tram derailment dispatched mid-round suspends tram fees for a full round of turns", () => {
    let s = setup(game(6), (d) => Object.values(d.modules.events.seats).forEach((x) => (x!.assessorPreference = "flat")));
    s = nextTurnOf(s, "s3");
    s = internal(s, { type: "events/triggerDisaster", kind: "tramDerailment" }).state;
    expect(tramFeesSuspended(s)).toBe(true);
    s = nextTurnOf(s, "s0");
    expect(tramFeesSuspended(s)).toBe(true);
  });
});

describe("review: Ministry Requisition with the real property module", () => {
  it("pays exactly 110% of list once and returns the deed to the city", () => {
    const { d, ctx } = registry(21);
    setLotOwner(d, 1, "s0"); // Wharf Row, ƒ60
    setLotOwner(d, 39, "s0");
    const before = cash(d, "s0");
    const ex = cash(d, "EXCHEQUER");
    const k = d.modules.events.decks.memo;
    k.draw = [12, ...k.draw.filter((x) => x !== 12)];
    drawAndResolve(d, ctx, "s0", "memo");
    expect(cash(d, "s0") - before).toBe(6600);
    expect(ex - cash(d, "EXCHEQUER")).toBe(6600);
    expect(d.lots[1]!.owner).toBeNull();
    expect(d.lots[39]!.owner).toBe("s0");
    expect(checkInvariants(d)).toEqual([]);
  });
});

describe("review: the Assessor's net-worth estimate (used while core has no ctx.netWorth)", () => {
  it("values deeds at assessed value (list + build spend) × LVI and shares at the Bourse's reference price", () => {
    const { d } = registry(3);
    setLotOwner(d, 1, "s0"); // Wharf Row ƒ60, Docks
    const pw = (d.modules.property as unknown as { wards: Record<string, { lviMillis: number }> }).wards;
    pw["1"]!.lviMillis = 1100;
    const pgz = companyOf(d, "PGZ")!;
    d.shares.holdings.ECONOMY!.PGZ! -= 10;
    d.shares.holdings.s0 = { ...(d.shares.holdings.s0 ?? {}), PGZ: 10 };
    pgz.refE4 = 2 * pgz.listingPriceCents * 10000;
    expect(checkInvariants(d)).toEqual([]);
    expect(estimateNetWorth(d, "s0")).toBe(cash(d, "s0") + 6600 + 10 * 2 * pgz.listingPriceCents);
  });
});

describe("review: a card never walks a prisoner out of the Gaol", () => {
  it("Summons to Chancery drawn for a gaoled seat leaves the token in its cell (fuzz counterexample)", () => {
    let s = internal(game(), { type: "events/sendToGaol", seat: "s1", offence: "card" }).state;
    s = setup(s, (d) => stack(d, "memo", 10));
    const r = internal(s, { type: "events/drawCard", seat: "s1", deck: "memo" });
    expect(r.state.seats.find((x) => x.id === "s1")!.position).toBe(10);
    expect(ev(r.state).seats.s1!.gaol).not.toBeNull();
    expect(cash(r.state, "s1")).toBe(cash(s, "s1"));
  });
});
