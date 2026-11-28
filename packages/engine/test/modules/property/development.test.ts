import { onTurnOf } from "../../helpers/turn";
import { describe, expect, it } from "vitest";
import { EngineError, type GameState } from "../../../src/index";
import { explainPropertyActions, streetRent } from "../../../src/modules/property";
import { act, cash, cfg, dispatch, ofType, own, passTurns, propertyEngine, teleport, ZERO_CRIME } from "./helpers";

const eng = propertyEngine({ events: ZERO_CRIME });
const build = (sq: number, seat = "s0") => ({ type: "property/build", seat, square: sq });
const demolish = (sq: number, seat = "s0") => ({ type: "property/demolish", seat, square: sq });

function code(s: GameState, a: unknown): string {
  try {
    eng.apply(s, a as never);
  } catch (e) {
    expect(e).toBeInstanceOf(EngineError);
    return (e as EngineError).code;
  }
  return "OK";
}

describe("development ladder (§2.3)", () => {
  it("needs the Ward Charter, unmortgaged", () => {
    const s = own(eng.newGame(cfg(2)), "s0", [1]);
    expect(code(s, build(1))).toBe("PROPERTY_NO_CHARTER");
    own(s, "s0", [3]);
    s.lots[3]!.mortgaged = true;
    expect(code(s, build(1))).toBe("PROPERTY_MORTGAGED");
    s.lots[3]!.mortgaged = false;
    expect(code(s, build(1))).toBe("OK");
    expect(code(onTurnOf(s, "s1"), build(1, "s1"))).toBe("PROPERTY_NOT_OWNER");
    expect(code(s, build(5))).toBe("PROPERTY_NOT_A_STREET");
  });

  it("costs one build cost per level, takes a turn, and only then earns the new rent", () => {
    let s = own(eng.newGame(cfg(2)), "s0", [1, 3]);
    const r = act(eng, s, build(1));
    s = r.state;
    expect(cash(s, "s0")).toBe(200_000 - 5000);
    expect(s.lots[1]).toMatchObject({ level: 0, underConstruction: true, buildSpend: 5000 });
    expect(ofType(r.events, "property/constructionStarted")[0]).toMatchObject({ square: 1, level: 1, cost: 5000 });
    expect(s.modules.property.wards["1"]!.newLevelsThisQuarter).toBe(1);
    expect(code(s, build(1))).toBe("PROPERTY_UNDER_CONSTRUCTION");
    // rent while the scaffolding is up: still a chartered Lot (ƒ8)
    expect(streetRent(s, 1).cents).toBe(800);
    // s1's turn: still scaffolding; back to s0: the Terrace is up
    s = passTurns(eng, s, 1);
    expect(s.turn.active).toBe("s1");
    expect(s.lots[1]!.underConstruction).toBe(true);
    s = passTurns(eng, s, 1);
    expect(s.turn.active).toBe("s0");
    expect(s.lots[1]).toMatchObject({ level: 1, underConstruction: false });
    expect(streetRent(s, 1).cents).toBe(2000);
  });

  it("builds evenly across the ward (scaffolding counts)", () => {
    let s = own(eng.newGame(cfg(2)), "s0", [6, 8, 9]);
    s = act(eng, s, build(6)).state;
    expect(code(s, build(6))).toBe("PROPERTY_UNDER_CONSTRUCTION");
    s.modules.property.construction = [];
    s.lots[6]!.underConstruction = false;
    s.lots[6]!.level = 1;
    expect(code(s, build(6))).toBe("PROPERTY_UNEVEN");
    s = act(eng, s, build(8)).state;
    s = act(eng, s, build(9)).state;
    expect(code(s, build(6))).toBe("OK");
  });

  it("zoning caps: the Docks stop at Tenement until a variance; a Tower always needs one", () => {
    const s = own(eng.newGame(cfg(2)), "s0", [1, 3], 2);
    expect(code(s, build(1))).toBe("PROPERTY_ZONING");
    (s.modules.politics as unknown as Record<string, unknown>)["zoningVariances"] = [1, 0, 0, 0, 0, 0, 0, 0];
    expect(code(s, build(1))).toBe("OK");
    const m = own(eng.newGame(cfg(2)), "s0", [11, 13, 14], 3);
    expect(code(m, build(11))).toBe("PROPERTY_ZONING");
    const line = explainPropertyActions(m, "s0").find((l) => l.action.type === "property/build" && (l.action as { square: number }).square === 11)!;
    expect(line.available).toBe(false);
    expect(line.reason).toMatch(/Tower needs a Zoning Variance/);
    (m.modules.politics as unknown as Record<string, unknown>)["zoningVariances"] = [0, 0, 1, 0, 0, 0, 0, 0];
    const r = act(eng, m, build(11));
    expect(r.state.modules.property.wards["3"]!.towersBuiltThisQuarter).toBe(1);
  });

  it("no building past a Tower; cash is checked", () => {
    const s = own(eng.newGame(cfg(2)), "s0", [1, 3], 4);
    (s.modules.politics as unknown as Record<string, unknown>)["zoningVariances"] = [2, 0, 0, 0, 0, 0, 0, 0];
    expect(code(s, build(1))).toBe("PROPERTY_MAX_LEVEL");
    const p = own(eng.newGame(cfg(2)), "s0", [37, 39]);
    p.ledger.cash["s0"] = 19_999;
    p.ledger.cash["EXCHEQUER"]! += 200_000 - 19_999;
    expect(code(p, build(37))).toBe("INSUFFICIENT_FUNDS");
  });

  it("Self-Made: one build per quarter at 25% off", () => {
    let s = own(eng.newGame(cfg(2, { background: { 0: "selfMade" } })), "s0", [6, 8, 9]);
    s = act(eng, s, build(6)).state;
    expect(cash(s, "s0")).toBe(200_000 - 3750);
    s = act(eng, s, build(8)).state;
    expect(cash(s, "s0")).toBe(200_000 - 3750 - 5000);
    expect(s.lots[6]!.buildSpend).toBe(3750);
  });

  it("demolition refunds 50% of build cost per level and keeps building even", () => {
    let s = own(eng.newGame(cfg(2)), "s0", [1, 3], 2);
    s.lots[1]!.buildSpend = 10_000;
    s.lots[3]!.buildSpend = 10_000;
    s.lots[3]!.level = 1;
    s.lots[3]!.buildSpend = 5000;
    expect(code(s, demolish(3))).toBe("PROPERTY_UNEVEN");
    const r = act(eng, s, demolish(1));
    s = r.state;
    expect(cash(s, "s0")).toBe(200_000 + 2500);
    expect(s.lots[1]).toMatchObject({ level: 1, buildSpend: 5000 });
    expect(ofType(r.events, "property/demolished")[0]).toMatchObject({ refund: 2500, level: 1 });
    s = act(eng, s, demolish(1)).state;
    expect(s.lots[1]).toMatchObject({ level: 0, buildSpend: 0 });
    expect(code(s, demolish(1))).toBe("PROPERTY_NO_BUILDINGS");
  });

  it("disasters (destroyLevels) and the receiver (sellBuildings) are internal", () => {
    let s = own(eng.newGame(cfg(2)), "s0", [1, 3], 2);
    s.lots[1]!.buildSpend = 10_000;
    expect(code(s, { type: "property/destroyLevels", square: 1, levels: 1 })).toBe("ILLEGAL_ACTION");
    s = act(eng, s, dispatch({ type: "property/destroyLevels", square: 1, levels: 1 })).state;
    expect(s.lots[1]).toMatchObject({ level: 1, buildSpend: 5000 });
    s = act(eng, s, dispatch({ type: "property/sellBuildings", square: 3 })).state;
    expect(s.lots[3]!.level).toBe(0);
    expect(cash(s, "s0")).toBe(200_000 + 5000); // two levels × ƒ25
  });

  it("Indictment suspends charters: no building, base rent only", () => {
    let s = own(eng.newGame(cfg(2)), "s0", [1, 3], 1);
    s = act(eng, s, dispatch({ type: "property/suspendCharters", seat: "s0", quarters: 4 })).state;
    expect(code(s, build(1))).toBe("PROPERTY_CHARTER_SUSPENDED");
    expect(streetRent(s, 1).cents).toBe(400);
  });

  it("rent policy: only the charter holder, honouring Rent Control", () => {
    let s = own(eng.newGame(cfg(2)), "s0", [1, 3], 1);
    expect(code(onTurnOf(s, "s1"), { type: "property/setRentPolicy", seat: "s1", ward: 1, policy: "gouging" })).toBe("PROPERTY_NO_CHARTER");
    s = act(eng, s, { type: "property/setRentPolicy", seat: "s0", ward: 1, policy: "gouging" }).state;
    expect(s.modules.property.rentPolicy["1"]).toBe("fair"); // takes effect next quarter
    s.clock.quarter += 1;
    s = act(eng, s, teleport("s1", 5)).state;
    expect(s.modules.property.rentPolicy["1"]).toBe("gouging");
    expect(streetRent(s, 1).cents).toBe(3000);
    const r = act(eng, s, teleport("s1", 1));
    expect(cash(r.state, "s0") - cash(r.state, "s1")).toBe(6000);
    (s.modules.politics as unknown as Record<string, unknown>)["rentControlFrom"] = [2, 0, 0, 0, 0, 0, 0, 0];
    (s.modules.politics as unknown as Record<string, unknown>)["rentControlUntil"] = [9, 0, 0, 0, 0, 0, 0, 0];
    expect(code(s, { type: "property/setRentPolicy", seat: "s0", ward: 1, policy: "firm" })).toBe("PROPERTY_POLICY_RESTRICTED");
    expect(code(s, { type: "property/setRentPolicy", seat: "s0", ward: 1, policy: "benevolent" })).toBe("OK");
  });
});
