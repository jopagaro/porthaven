import { describe, expect, it } from "vitest";
import { createEngine, EngineError, type GameState } from "../../../src/index";
import { isMonopolist, mortgageOn, propertyNetWorth, reconcile, streetRent, tramLandingFee } from "../../../src/modules/property";
import { act, cash, cfg, dispatch, ofType, own, propertyEngine, teleport, ZERO_CRIME } from "./helpers";

const eng = propertyEngine({ events: ZERO_CRIME });

describe("internal actions for other modules", () => {
  it("players cannot submit them", () => {
    const s = eng.newGame(cfg(2));
    for (const a of [
      { type: "property/liquidate", square: 1, reason: "other", claims: [], proceedsTo: null, ifUnsold: "keep" },
      { type: "property/transferDeed", square: 1, to: "s0" },
      { type: "property/adjustLvi", ward: 1, pctBp: 500, when: "now" },
    ]) {
      expect(() => eng.apply(s, a as never)).toThrow(EngineError);
    }
  });

  it("transferDeed moves a deed and reports charter changes", () => {
    let s = own(eng.newGame(cfg(2)), "s0", [1]);
    s.lots[3]!.owner = "s1";
    const r = act(eng, s, dispatch({ type: "property/transferDeed", square: 3, to: "s0" }));
    s = r.state;
    expect(s.lots[3]!.owner).toBe("s0");
    expect(ofType(r.events, "property/charterChanged")[0]).toMatchObject({ ward: 1, to: "s0" });
  });

  it("adjustLvi now or at the next update; 'all' wards", () => {
    let s = eng.newGame(cfg(2));
    s = act(eng, s, dispatch({ type: "property/adjustLvi", ward: "all", pctBp: -500, when: "now" })).state;
    expect(Object.values(s.modules.property.lvi)).toEqual([950, 950, 950, 950, 950, 950, 950, 950]);
    s = act(eng, s, dispatch({ type: "property/adjustLvi", ward: 3, pctBp: 1000, when: "nextUpdate" })).state;
    expect(s.modules.property.wards["3"]!.pendingLviBp).toBe(1000);
  });

  it("addRentEffect lasts the given number of rounds", () => {
    let s = own(eng.newGame(cfg(2)), "s1", [5]);
    s = act(eng, s, dispatch({ type: "property/addRentEffect", scope: "trams", ward: null, multMillis: 0, rounds: 1, reason: "derailment" })).state;
    expect(tramLandingFee(s, 5).cents).toBe(0);
    s.turn.turnNumber += 2; // one round of 2 seats later
    expect(tramLandingFee(s, 5).cents).toBe(2500);
    s.turn.turnNumber -= 2;
    s = act(eng, s, dispatch({ type: "property/clearRentEffects", reason: "derailment", ward: null })).state;
    expect(tramLandingFee(s, 5).cents).toBe(2500);
  });

  it("applyPositionPayment reduces a property claim (for the receiver's waterfall)", () => {
    let s = own(eng.newGame(cfg(2)), "s0", [1]);
    s = act(eng, s, { type: "property/mortgage", seat: "s0", square: 1 }).state;
    const id = mortgageOn(s, 1)!.id;
    s = act(eng, s, dispatch({ type: "property/applyPositionPayment", position: id, cents: 1000 })).state;
    expect(s.positions[id]!.principal).toBe(2000);
  });

  it("reconcile: a deed taken by the city (requisition, compulsory purchase) drops its mortgage security and buildings", () => {
    let s = own(eng.newGame(cfg(2)), "s0", [1]);
    s = act(eng, s, { type: "property/mortgage", seat: "s0", square: 1 }).state;
    const id = mortgageOn(s, 1)!.id;
    s.lots[1]!.owner = null;
    reconcile(s);
    expect(s.lots[1]!.mortgaged).toBe(false);
    expect(s.positions[id]).toMatchObject({ status: "open", collateral: null, seniority: "unsecured", principal: 3000 });
  });
});

describe("net worth and victory", () => {
  it("engine net worth = cash + deeds at assessed value − property liabilities", () => {
    let s = own(eng.newGame(cfg(2)), "s0", [37, 39], 0);
    s.lots[37]!.buildSpend = 20_000;
    s.modules.property.wards["8"]!.lviMillis = 1200;
    s = act(eng, s, { type: "property/mortgage", seat: "s0", square: 39 }).state;
    const deeds = Math.round((35_000 + 20_000) * 1.2) + 37_000 * 1.2;
    expect(propertyNetWorth(s, "s0")).toBe(deeds - 18_500);
    expect(eng.netWorth(s, "s0")).toBe(cash(s, "s0") + deeds - 18_500);
  });

  it("monopolist: 3 charters + a utility + majorities in 2 companies", () => {
    const e2 = createEngine(eng.modules);
    const s: GameState = own(e2.newGame(cfg(2, { instantVictories: ["monopolist"] })), "s0", [1, 3, 6, 8, 9, 11, 13, 14]);
    expect(isMonopolist(s, "s0")).toBe(false);
    own(s, "s0", [12]);
    s.shares.holdings["s0"] = { PTC: 251, PWW: 251 };
    s.shares.holdings["ECONOMY"]!["PTC"] = 249;
    s.shares.holdings["ECONOMY"]!["PWW"] = 249;
    expect(isMonopolist(s, "s0")).toBe(true);
    const v = eng.modules.find((m) => m.name === "property")!.victoryCheck!(s);
    expect(v).toMatchObject({ winner: "s0" });
    // Instant victories are levers the host turns on: off by default.
    const off = { ...s, config: { ...s.config, instantVictories: [] } };
    expect(eng.modules.find((m) => m.name === "property")!.victoryCheck!(off)).toBeNull();
  });
});

describe("other modules' rules honoured on landing", () => {
  it("no rent to the city (a franchise under tender); none to a bankrupt owner", () => {
    let s = eng.newGame(cfg(3));
    s.lots[12]!.owner = "EXCHEQUER";
    let r = act(eng, s, teleport("s0", 12));
    expect(r.state.pending).toHaveLength(0);
    expect(cash(r.state, "s0")).toBe(200_000);
    s = own(r.state, "s2", [1]);
    s.seats[2]!.status = "bankrupt";
    r = act(eng, s, teleport("s0", 1));
    expect(ofType(r.events, "property/rentWaived")[0]!.why).toMatch(/bankrupt/);
  });

  it("the utility landing fee uses the dice actually thrown", () => {
    let s = own(eng.newGame(cfg(2, { seed: 11 })), "s1", [12]);
    s.turn.lastRoll = { d1: 3, d2: 5, total: 8, doubles: false };
    const r = act(eng, s, teleport("s0", 12));
    expect(ofType(r.events, "property/rentPaid")[0]).toMatchObject({ cents: 8 * 4 * 200, kind: "utility" });
    void streetRent;
  });
});
