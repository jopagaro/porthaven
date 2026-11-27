import { describe, expect, it } from "vitest";
import {
  aiBidLimit,
  assessedValue,
  divHalfEven,
  landTaxDue,
  landTaxRateBp,
  mulDivHalfEven,
  personalityMult,
  streetRent,
  tramLandingFee,
  utilityLandingFee,
  utilityQuarter,
  usageX10,
  zoningCap,
} from "../../../src/modules/property";
import { cfg, own, propertyEngine, take, act, ZERO_CRIME, type Loose } from "./helpers";
import type { GameState } from "../../../src/index";

const florins = (c: number) => c / 100;

function fresh(d: Parameters<typeof propertyEngine>[0] = { events: ZERO_CRIME }, n = 2, ai: number[] = []) {
  const eng = propertyEngine(d);
  return { eng, s: eng.newGame(cfg(n, { ai })) };
}

const ws = (s: GameState, w: number) => s.modules.property.wards[String(w)]!;
const mod = (s: GameState, name: "politics" | "events" | "macro") => s.modules[name] as unknown as Loose;

describe("exact integer helpers", () => {
  it("divHalfEven rounds ties to even", () => {
    expect(divHalfEven(5n, 2n)).toBe(2n);
    expect(divHalfEven(7n, 2n)).toBe(4n);
    expect(divHalfEven(-5n, 2n)).toBe(-2n);
    expect(divHalfEven(26n, 10n)).toBe(3n);
    expect(mulDivHalfEven([1953125], 1000)).toBe(1953);
  });
});

describe("printed rent (GAME_DESIGN §2.2 deed card, every modifier 1.0)", () => {
  it("Wharf Row: ƒ4 / ƒ8 charter / ƒ20 / ƒ60 / ƒ180 / ƒ320", () => {
    const { s } = fresh();
    own(s, "s0", [1]);
    expect(florins(streetRent(s, 1).cents)).toBe(4);
    own(s, "s0", [3]);
    expect(florins(streetRent(s, 1).cents)).toBe(8);
    const want = [8, 20, 60, 180, 320];
    for (let lvl = 1; lvl <= 4; lvl++) {
      s.lots[1]!.level = lvl as 1;
      expect(florins(streetRent(s, 1).cents)).toBe(want[lvl]);
    }
  });

  it("Crown Terrace (ECONOMY_MATH §10.2): ƒ70 charter lot, ƒ525 Tenement, ƒ1,575 Block, ƒ2,800 Tower", () => {
    const { s } = fresh();
    own(s, "s0", [37, 39]);
    expect(florins(streetRent(s, 37).cents)).toBe(70);
    for (const [lvl, r] of [[2, 525], [3, 1575], [4, 2800]] as const) {
      s.lots[37]!.level = lvl;
      expect(florins(streetRent(s, 37).cents)).toBe(r);
    }
    // the premium street: ƒ37 base
    expect(florins(streetRent(s, 39).cents)).toBe(74);
  });
});

describe("rent modifiers (ECONOMY_MATH §10.1)", () => {
  it("crime: the Docks start at crime 6, so a Terrace pays 20 × 0.88 = 17.6 → ƒ18", () => {
    const { s } = fresh({});
    own(s, "s0", [1, 3], 1);
    expect(florins(streetRent(s, 1).cents)).toBe(18);
  });

  it("cycle × policy × crime: Crown Terrace Tenement in a Boom, Firm policy, crime 1 → 525 × 1.2 × 1.2 × 0.98 = 740.88 → ƒ741", () => {
    const { s } = fresh({ macro: { phase: "boom" }, events: ZERO_CRIME });
    own(s, "s0", [37, 39], 2);
    ws(s, 8).policy = "firm";
    ws(s, 8).policySetBy = "s0";
    (mod(s, "events")["crime"] as number[])[7] = 1;
    expect(florins(streetRent(s, 37).cents)).toBe(741);
  });

  it("a policy set by a previous charter holder does not apply", () => {
    const { s } = fresh();
    own(s, "s0", [37, 39], 2);
    ws(s, 8).policy = "gouging";
    ws(s, 8).policySetBy = "s1";
    expect(florins(streetRent(s, 37).cents)).toBe(525);
  });

  it("Blighted ×0.85 and Gentrified ×1.10 with LVI", () => {
    const { s } = fresh();
    own(s, "s0", [1, 3], 2);
    ws(s, 1).blighted = true;
    expect(florins(streetRent(s, 1).cents)).toBe(51);
    ws(s, 1).blighted = false;
    ws(s, 1).gentrified = true;
    ws(s, 1).lviMillis = 1600;
    s.lots[1]!.level = 3;
    expect(florins(streetRent(s, 1).cents)).toBe(317); // 180 × 1.6 × 1.1 = 316.8
  });

  it("rounds half-even to whole florins: 4 × 1.125 = 4.5 → ƒ4, 4 × 1.375 = 5.5 → ƒ6", () => {
    const { s } = fresh();
    own(s, "s0", [1]);
    ws(s, 1).lviMillis = 1125;
    expect(streetRent(s, 1).cents).toBe(400);
    ws(s, 1).lviMillis = 1375;
    expect(streetRent(s, 1).cents).toBe(600);
  });

  it("has a ƒ1 minimum", () => {
    const { s } = fresh({ macro: { phase: "bust" }, events: { crime: [10, 0, 0, 0, 0, 0, 0, 0] } });
    own(s, "s0", [1]);
    ws(s, 1).lviMillis = 400;
    expect(streetRent(s, 1).cents).toBe(100); // 4 × 0.4 × 0.8 × 0.7 = 0.896
  });

  it("Rent Control ×0.80 and caps the policy at Fair", () => {
    const { s } = fresh({ events: ZERO_CRIME, politics: { rentControlFrom: [1, 0, 0, 0, 0, 0, 0, 0], rentControlUntil: [9, 0, 0, 0, 0, 0, 0, 0] } });
    own(s, "s0", [1, 3], 1);
    ws(s, 1).policy = "gouging";
    ws(s, 1).policySetBy = "s0";
    expect(florins(streetRent(s, 1).cents)).toBe(16);
    s.clock.quarter = 9;
    expect(florins(streetRent(s, 1).cents)).toBe(30); // control over: Gouging ×1.5
  });

  it("mortgaged deeds: modern rule half rent, classic none", () => {
    const modern = fresh();
    own(modern.s, "s0", [1]);
    modern.s.lots[1]!.mortgaged = true;
    expect(streetRent(modern.s, 1).cents).toBe(200);
    const eng = propertyEngine({ events: ZERO_CRIME });
    const classic = eng.newGame(cfg(2, { mortgageRule: "classic" }));
    own(classic, "s0", [1]);
    classic.lots[1]!.mortgaged = true;
    expect(streetRent(classic, 1).cents).toBe(0);
    expect(streetRent(classic, 1).waived).toMatch(/classic/);
  });

  it("events strikes stop rent; politics Public Holiday stops rent; an outage round is −30%", () => {
    const strike = fresh({ events: { ...ZERO_CRIME, strikes: [{ ward: 1, startedRound: 0, untilRound: 99, cause: "test", strikebreakersTried: false }] } });
    own(strike.s, "s0", [1, 3], 1);
    expect(streetRent(strike.s, 1).cents).toBe(0);
    expect(streetRent(strike.s, 11).cents).toBe(0); // unowned
    const hol = fresh({ events: ZERO_CRIME, politics: { publicHoliday: { quarter: 1, round: 1 } } });
    own(hol.s, "s0", [1, 3], 1);
    expect(streetRent(hol.s, 1).cents).toBe(0);
    const out = fresh({ events: ZERO_CRIME, politics: { outageRound: { quarter: 1, round: 1 } } });
    own(out.s, "s0", [1, 3], 1);
    expect(florins(streetRent(out.s, 1).cents)).toBe(14);
  });

  it("charters suspended (Indictment): base rent only", () => {
    const { s } = fresh();
    own(s, "s0", [1, 3], 3);
    s.modules.property.charterSuspendedUntil["s0"] = 1;
    expect(florins(streetRent(s, 1).cents)).toBe(4);
  });
});

describe("tram and utility fees (§2.2, ECONOMY_MATH §10.3)", () => {
  it("trams: ƒ25 / ƒ50 / ƒ100 / ƒ200 for 1–4 lines", () => {
    const { s } = fresh();
    const lines = [5, 15, 25, 35];
    lines.forEach((sq, i) => {
      own(s, "s0", [sq]);
      expect(florins(tramLandingFee(s, 5).cents)).toBe([25, 50, 100, 200][i]);
    });
  });

  it("trams: Tram Extension bonus +25%, a walk-out stops fees, modern mortgage halves", () => {
    const { s } = fresh({ events: ZERO_CRIME, politics: { tramFeeBonusBp: 2500 } });
    own(s, "s0", [5]);
    expect(tramLandingFee(s, 5).cents).toBe(3100); // 31.25 → 31
    (mod(s, "politics"))["tramFeeBonusBp"] = 0;
    own(s, "s0", [15]);
    s.lots[15]!.mortgaged = true;
    expect(florins(tramLandingFee(s, 15).cents)).toBe(25);
    mod(s, "events")["modifiers"] = [{ id: "m", kind: "noTramFees", wards: [], value: 0, policy: null, untilRound: null, untilTurn: null, untilQuarter: null, source: "t" }];
    expect(tramLandingFee(s, 5).cents).toBe(0);
  });

  it("utilities: dice × 4 × tariff × T", () => {
    const { s } = fresh();
    own(s, "s0", [12, 24, 28]);
    expect(florins(utilityLandingFee(s, 12, 7).cents)).toBe(56);
    expect(florins(utilityLandingFee(s, 12, 12).cents)).toBe(96);
    expect(florins(utilityLandingFee(s, 24, 7).cents)).toBe(70);
    s.clock.quarterOfYear = 4;
    expect(florins(utilityLandingFee(s, 24, 7).cents)).toBe(105); // Gas ×1.5 in winter
    expect(florins(utilityLandingFee(s, 28, 7).cents)).toBe(42);
    s.clock.year = 2;
    expect(florins(utilityLandingFee(s, 28, 7).cents)).toBe(49); // Telephone +ƒ0.25 a year
    mod(s, "politics")["utilities"] = { waterworks: { tBp: 13000 } };
    expect(florins(utilityLandingFee(s, 12, 7).cents)).toBe(73); // 72.8
  });

  it("royalty = 20% of tariff × T × (100 + 0.8 B)", () => {
    const { s } = fresh();
    expect(usageX10(s)).toBe(1000);
    expect(utilityQuarter(s, "waterworks")).toEqual({ usageX10: 1000, revenue: 20000, royalty: 4000 });
    s.lots[1]!.level = 1;
    s.lots[3]!.level = 1;
    expect(utilityQuarter(s, "waterworks")).toEqual({ usageX10: 1016, revenue: 20320, royalty: 4064 });
    mod(s, "politics")["utilities"] = { waterworks: { tBp: 10000, usageBonusBp: 2000 } };
    expect(utilityQuarter(s, "waterworks").usageX10).toBe(1219); // 101.6 × 1.2 = 121.92
    s.lots[1]!.level = 0;
    s.lots[3]!.level = 0;
    expect(utilityQuarter(s, "waterworks").royalty).toBe(4800);
  });
});

describe("assessed value and land tax (ECONOMY_MATH §10.3)", () => {
  it("assessed = (list + build spend) × LVI", () => {
    const { s } = fresh();
    own(s, "s0", [1]);
    s.lots[1]!.buildSpend = 10000;
    ws(s, 1).lviMillis = 1100;
    expect(assessedValue(s, 1)).toBe(17600);
    expect(assessedValue(s, 5)).toBe(20000); // trams have no ward LVI
  });

  it("land tax is 1% per quarter by default; politics' rate plus the police surcharge", () => {
    const { s } = fresh();
    own(s, "s0", [1]);
    s.lots[1]!.buildSpend = 10000;
    ws(s, 1).lviMillis = 1100;
    expect(landTaxRateBp(s)).toBe(100);
    expect(landTaxDue(s, "s0")).toBe(176);
    mod(s, "politics")["landTaxBp"] = 150;
    mod(s, "politics")["policeLevel"] = 1;
    expect(landTaxRateBp(s)).toBe(160);
    expect(landTaxDue(s, "s0")).toBe(282); // 281.6
  });

  it("is rounded once over all the owner's deeds", () => {
    const { s } = fresh();
    own(s, "s0", [1, 3]);
    ws(s, 1).lviMillis = 1005;
    // per lot: 60.3 + 80.4 → 140.7 → 141 (per-lot rounding would give 60 + 80 = 140)
    expect(landTaxDue(s, "s0")).toBe(141);
  });

  it("zoning caps from §2.3 plus politics' variances", () => {
    const { s } = fresh();
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((w) => zoningCap(s, w))).toEqual([2, 2, 3, 3, 3, 2, 2, 2]);
    mod(s, "politics")["zoningVariances"] = [2, 0, 1, 0, 0, 0, 0, 5];
    expect([1, 3, 8].map((w) => zoningCap(s, w))).toEqual([4, 4, 4]);
  });
});

describe("AI valuation (§3.4)", () => {
  it("V = list × LVI × 1.6 (completes) × 1.3 (blocks) × personality × min(1, cash / 3·list), capped at 60% of cash", () => {
    const { eng, s } = fresh({ events: ZERO_CRIME }, 3, [1, 2]);
    expect(aiBidLimit(s, "s1", { kind: "lot", square: 1 })).toBe(6000);
    own(s, "s1", [3]);
    expect(aiBidLimit(s, "s1", { kind: "lot", square: 1 })).toBe(9600);
    expect(aiBidLimit(s, "s2", { kind: "lot", square: 1 })).toBe(7800);
    ws(s, 1).lviMillis = 1500;
    expect(aiBidLimit(s, "s1", { kind: "lot", square: 1 })).toBe(14400);
    ws(s, 1).lviMillis = 1000;
    s.lots[3]!.owner = null;
    const poor = act(eng, s, take("s2", 190_000)).state; // ƒ100 left
    expect(aiBidLimit(poor, "s2", { kind: "lot", square: 1 })).toBe(3300); // 60 × 100/180 = 33.3 → ƒ33
    poor.config.seats[2]!.personality = "Baron Ashgrove";
    expect(aiBidLimit(poor, "s2", { kind: "lot", square: 1 })).toBe(4300); // 43.3
    poor.ledger.cash["s2"] = 5000; // ƒ50: capped at 60% of cash
    expect(aiBidLimit(poor, "s2", { kind: "lot", square: 1 })).toBe(2100); // min(60×50/180×1.3=21.67, 30)
  });

  it("personality multipliers", () => {
    expect(personalityMult(null, false)).toBe(1);
    expect(personalityMult("Baron Ashgrove", false)).toBe(1.3);
    expect(personalityMult("hollis-trust", false)).toBe(0.8);
    expect(personalityMult("Widow Marchetti", true)).toBeCloseTo(1.4);
    expect(personalityMult("unknown", true)).toBe(1);
  });
});
