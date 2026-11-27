import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { createRng } from "../../../src/math/rng";
import { BIAS } from "../../../src/modules/politics/constants";
import {
  biasRow,
  castVotes,
  decide,
  disposition,
  pPass,
  traitBias,
  wardValueShare,
} from "../../../src/modules/politics/council";
import type { Motion, MotionSpec } from "../../../src/modules/politics/state";
import type { GameState, SeatId } from "../../../src/index";
import { act, fund, game, own, pEngine, setTraits, toDesk, toNextQuarter } from "./helpers";

function motion(spec: MotionSpec, extra: Partial<Motion> = {}): Motion {
  return { id: "MX", spec, sponsor: null, bidCents: 0, tabledQuarter: 1, tabledTurn: 0, seq: 999, stances: {}, bribes: [], editorial: 0, editorialBy: null, ...extra };
}
const C = (s: GameState, id: string) => s.modules.politics.councillors.find((c) => c.id === id)!;

describe("composition (§9.1)", () => {
  it("13 councillors: 8 ward (wards 1..8) + 5 at-large, 1–2 traits, unique names, a Mayor", () => {
    const s = game();
    const cs = s.modules.politics.councillors;
    expect(cs).toHaveLength(13);
    expect(cs.slice(0, 8).map((c) => c.ward)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(cs.slice(8).every((c) => c.ward === null)).toBe(true);
    for (const c of cs) {
      expect(c.traits.length).toBeGreaterThanOrEqual(1);
      expect(c.traits.length).toBeLessThanOrEqual(2);
      expect(new Set(c.traits).size).toBe(c.traits.length);
    }
    expect(new Set(cs.map((c) => c.name)).size).toBe(13);
    expect(cs.some((c) => c.id === s.modules.politics.mayor)).toBe(true);
    expect(s.modules.politics.mood).toBe(60);
    expect(s.modules.politics.landTaxBp).toBe(100);
  });

  it("is deterministic by seed", () => {
    expect(game({ seed: 11 }).modules.politics).toEqual(game({ seed: 11 }).modules.politics);
    expect(game({ seed: 11 }).modules.politics.councillors).not.toEqual(game({ seed: 12 }).modules.politics.councillors);
  });

  it("Party Man starts with one councillor at +30", () => {
    const s = game({ seats: [{ kind: "human", name: "P", background: "partyMan" }] });
    const bonuses = s.modules.politics.councillors.map((c) => c.bonus.s0 ?? 0);
    expect(bonuses.filter((b) => b === 30_000)).toHaveLength(1);
    expect(Math.max(...s.modules.politics.councillors.map((c) => disposition(s, c, "s0")))).toBeCloseTo(30, 9);
  });
});

describe("disposition (§9.2)", () => {
  // Ward 1 = Wharf Row (1, ƒ60) + Chandler's Lane (3, premium ƒ80).
  function setup(traits: string[], background: string | null = null): GameState {
    let s = game({ seats: [{ kind: "human", name: "P", background: background as never }] });
    s = own(s, 1, "s0");
    s = setTraits(s, "c1", traits);
    const c = s.modules.politics.councillors[0]!;
    c.lobby.s0 = 9_000; // ƒ90 → 3√9 = 9
    c.donations.s0 = 4_000; // ƒ40 → 2√4 = 4
    s.modules.politics.seats.s0!.reputation = 70; // +2
    s.modules.politics.seats.s0!.scandal = 10; // −2 (Reformer −4)
    return s;
  }
  it("golden: 40×share + 3√(L/10) + 2√(D/10) + (rep−50)/10 − scandal/5", () => {
    const s = setup(["machine"]);
    expect(wardValueShare(s, "s0", 1)).toBeCloseTo(60 / 140, 12);
    expect(disposition(s, C(s, "c1"), "s0")).toBeCloseTo((40 * 60) / 140 + 9 + 4 + 2 - 2, 9);
    // At-large councillors ignore land.
    s.modules.politics.councillors[8]!.lobby.s0 = 9_000;
    expect(disposition(s, C(s, "c9"), "s0")).toBeCloseTo(9 + 2 - 2, 9);
  });
  it("Reformers double the scandal penalty", () => {
    const s = setup(["reformer"]);
    expect(disposition(s, C(s, "c1"), "s0")).toBeCloseTo((40 * 60) / 140 + 9 + 4 + 2 - 4, 9);
  });
  it("Old Money: −10% influence on lobbying and donations; Union Man: +10 with Populists", () => {
    const om = setup(["machine"], "oldMoney");
    expect(disposition(om, C(om, "c1"), "s0")).toBeCloseTo((40 * 60) / 140 + 13 * 0.9 + 2 - 2, 9);
    const um = setup(["populist"], "unionMan");
    expect(disposition(um, C(um, "c1"), "s0")).toBeCloseTo((40 * 60) / 140 + 13 + 2 - 2 + 10, 9);
  });
  it("is clamped to [−50, +50]", () => {
    const s = setup(["machine"]);
    C(s, "c1").bonus.s0 = 500_000;
    expect(disposition(s, C(s, "c1"), "s0")).toBe(50);
    C(s, "c1").bonus.s0 = -500_000;
    expect(disposition(s, C(s, "c1"), "s0")).toBe(-50);
  });
  it("decays 10% toward 0 each quarter (√ terms via spend ×0.81, one-offs ×0.9)", () => {
    let s = game();
    s.modules.politics.councillors[8]!.lobby.s1 = 100_000; // 3√100 = 30
    s.modules.politics.councillors[8]!.bonus.s1 = 20_000;
    const before = 3 * Math.sqrt(1000 / 10);
    s = toNextQuarter(s);
    const c = C(s, "c9");
    expect(c.lobby.s1).toBe(81_000);
    expect(3 * Math.sqrt(c.lobby.s1! / 100 / 10)).toBeCloseTo(before * 0.9, 9);
    expect(c.bonus.s1).toBe(18_000);
  });
});

describe("the vote formula (§9.3)", () => {
  it("trait-bias table is GAME_DESIGN §9.3 verbatim", () => {
    const t = (r: keyof typeof BIAS) => [BIAS[r].reformer, BIAS[r].machine, BIAS[r].populist, BIAS[r].developer, BIAS[r].corrupt];
    expect(t("zoningVariance")).toEqual([-1, 0, -1, 4, 1]);
    expect(t("landTaxUp")).toEqual([2, 1, 3, -3, -1]);
    expect(t("landTaxDown")).toEqual([-1, 0, -3, 3, 1]);
    expect(t("rateRise")).toEqual([-2, 0, -4, -1, 0]);
    expect(t("infrastructure")).toEqual([2, 3, 2, 3, 2]);
    expect(t("rentControl")).toEqual([1, -1, 5, -5, -1]);
    expect(t("compulsoryPurchase")).toEqual([1, 2, 1, 2, 0]);
    expect(t("franchiseRevocation")).toEqual([2, -1, 3, 0, 0]);
    expect(t("investigation")).toEqual([4, -2, 2, -1, -4]);
    expect(t("policeUp")).toEqual([1, 2, 0, 1, 3]);
    expect(t("censure")).toEqual([2, 0, 1, 0, -1]);
  });

  it("bias rows: land tax direction, rate rise vs cut; traits add up", () => {
    const s = game();
    expect(biasRow(s, { kind: "landTax", rateBp: 150 })).toBe("landTaxUp");
    expect(biasRow(s, { kind: "landTax", rateBp: 75 })).toBe("landTaxDown");
    expect(biasRow(s, { kind: "rateCase", utility: "waterworks", changeBp: 1000 })).toBe("rateRise");
    expect(biasRow(s, { kind: "rateCase", utility: "waterworks", changeBp: -1000 })).toBe("rateCut");
    expect(biasRow(s, { kind: "inflationAward", utility: "waterworks" })).toBe("rateRise");
    const s2 = setTraits(s, "c1", ["developer", "corrupt"]);
    expect(traitBias(s2, C(s2, "c1"), { kind: "zoningVariance", ward: 1 })).toBe(5);
  });

  it("decide(): quorum of 7 votes cast, simple majority, Mayor's casting vote, veto and 9-vote override, 9/13 municipalisation", () => {
    const s = game();
    const m = motion({ kind: "publicHoliday" });
    expect(decide(s, m, 4, 2, 0, 0, true).passed).toBe(false); // 6 cast < quorum
    expect(decide(s, m, 4, 3, 0, 0, true).passed).toBe(true);
    expect(decide(s, m, 4, 4, 1, 2, true).passed).toBe(true); // tie, Mayor for
    expect(decide(s, m, 4, 4, -1, -2, true).passed).toBe(false); // tie, Mayor against
    expect(decide(s, m, 4, 4, 0, 0, true).passed).toBe(false); // tie, Mayor neutral
    const v = decide(s, m, 8, 5, -1, -4, true);
    expect(v).toMatchObject({ passed: false, vetoed: true });
    expect(decide(s, m, 8, 5, -1, -4, false).passed).toBe(true); // veto already used this year
    expect(decide(s, m, 9, 4, -1, -4, true)).toMatchObject({ passed: true, vetoed: false }); // override
    const mun = motion({ kind: "municipalisation", utility: "waterworks", priceBp: 9000 });
    expect(decide(s, mun, 8, 0, 1, 5, true).passed).toBe(false);
    expect(decide(s, mun, 9, 4, -1, -5, true).passed).toBe(true);
  });

  it("castVotes is deterministic for a given RNG state and records every councillor", () => {
    const s = game();
    const m = motion({ kind: "infrastructure", project: "sewerWorks", ward: null });
    const a = castVotes(s, m, createRng(5, "x"));
    const b = castVotes(s, m, createRng(5, "x"));
    expect(a).toEqual(b);
    expect(Object.keys(a.votes)).toHaveLength(13);
    expect(a.yes + a.no + a.abstain).toBe(13);
  });

  it("P_pass matches a Monte Carlo of the actual vote (noise integrated out)", () => {
    let s = game({ seed: 21 });
    const sp = s.modules.politics.seats;
    sp.s1!.scandal = 20;
    const m = motion(
      { kind: "rentControl", ward: 3 },
      { sponsor: "s1", stances: { s2: -1 }, bribes: [{ seat: "s2", councillor: "c3", side: -1, cents: 15_000 }] },
    );
    s = { ...s };
    const p = pPass(s, m);
    let pass = 0;
    const N = 6000;
    const rng = createRng(99, "mc");
    for (let i = 0; i < N; i++) if (castVotes(s, m, rng).decision.passed) pass++;
    expect(Math.abs(pass / N - p)).toBeLessThan(0.025);
  });

  it("P_pass is 1 for an unopposed inflation award, and drops when a seat opposes", () => {
    const s = game();
    const m = motion({ kind: "inflationAward", utility: "waterworks" });
    expect(pPass(s, m)).toBe(1);
    expect(castVotes(s, m, createRng(1, "y")).decision.passed).toBe(true);
    m.stances.s0 = -1;
    expect(pPass(s, m)).toBeLessThan(1);
  });

  it("P_pass is monotone in bribes for the motion (fast-check)", () => {
    const s = game({ seed: 4 });
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 12 }), fc.integer({ min: 0, max: 40_000 }), fc.integer({ min: 0, max: 40_000 }), (ci, a, b) => {
        const id = `c${ci + 1}`;
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        const mk = (cents: number) => motion({ kind: "zoningVariance", ward: 2 }, { bribes: cents ? [{ seat: "s0", councillor: id, side: 1, cents }] : [] });
        expect(pPass(s, mk(hi))).toBeGreaterThanOrEqual(pPass(s, mk(lo)) - 1e-12);
      }),
      { numRuns: 60 },
    );
  });

  it("P_pass is a probability, and lobbying a supporter's councillors raises it", () => {
    const s = game({ seed: 8 });
    const m = motion({ kind: "zoningVariance", ward: 2 }, { sponsor: "s0" });
    const p0 = pPass(s, m);
    expect(p0).toBeGreaterThanOrEqual(0);
    expect(p0).toBeLessThanOrEqual(1);
    for (const c of s.modules.politics.councillors) c.lobby.s0 = 300_000; // +30 each
    expect(pPass(s, m)).toBeGreaterThan(p0);
  });
});

describe("lobbying, donations, stances through the engine", () => {
  it("lobby and donate pay the Economy, are logged and raise disposition", () => {
    let s = toDesk(game(), "s0");
    const cash = s.ledger.cash.s0!;
    const eco = s.ledger.cash.ECONOMY!;
    const d0 = disposition(s, C(s, "c9"), "s0");
    s = act(s, { type: "politics/lobby", seat: "s0", councillor: "c9", cents: 10_000 });
    s = act(s, { type: "politics/donate", seat: "s0", councillor: "c9", cents: 10_000 });
    expect(s.ledger.cash.s0).toBe(cash - 20_000);
    expect(s.ledger.cash.ECONOMY).toBe(eco + 20_000);
    expect(disposition(s, C(s, "c9"), "s0")).toBeCloseTo(d0 + 3 * Math.sqrt(10) + 2 * Math.sqrt(10), 9);
  });

  it("rejects bad actions with typed errors and leaves the state untouched", () => {
    const s = toDesk(game(), "s0");
    const bad = (a: unknown, code: string) => expect(() => pEngine.apply(s, a as never)).toThrow(code);
    bad({ type: "politics/lobby", seat: "s1", councillor: "c1", cents: 100 }, "NOT_YOUR_TURN");
    bad({ type: "politics/lobby", seat: "s0", councillor: "c99", cents: 100 }, "INVALID_ARGUMENT");
    bad({ type: "politics/lobby", seat: "s0", councillor: "c1", cents: -5 }, "INVALID_ARGUMENT");
    bad({ type: "politics/lobby", seat: "s0", councillor: "c1", cents: 10 ** 9 }, "INSUFFICIENT_FUNDS");
    bad({ type: "politics/stance", seat: "s0", motion: "M77", stance: 1 }, "INVALID_ARGUMENT");
    bad({ type: "politics/adjustMood", delta: 5, reason: "x" }, "ILLEGAL_ACTION"); // internal-only
  });

  it("frozen influence (Gaol) blocks lobbying, donating, stances and tabling", () => {
    const s0 = toDesk(game(), "s0");
    const s = { ...s0, modules: { ...s0.modules, politics: { ...s0.modules.politics, seats: { ...s0.modules.politics.seats, s0: { ...s0.modules.politics.seats.s0!, frozen: true } } } } };
    expect(() => pEngine.apply(s, { type: "politics/lobby", seat: "s0", councillor: "c1", cents: 100 })).toThrow("POLITICS_FROZEN");
    expect(() => pEngine.apply(s, { type: "politics/table", seat: "s0", motion: { kind: "publicHoliday" } })).toThrow("POLITICS_FROZEN");
  });

  it("bribes need the bribery rule", () => {
    let s = toDesk(game({ rules: { bribery: false } }), "s0");
    s = act(s, { type: "politics/table", seat: "s0", motion: { kind: "publicHoliday" } });
    const id = s.modules.politics.agenda[0]!.id;
    expect(() => pEngine.apply(s, { type: "politics/bribe", seat: "s0", councillor: "c1", motion: id, side: 1, cents: 5000 })).toThrow("ILLEGAL_ACTION");
  });

  it("a funded, heavily bribed motion passes at the sitting and pays out its effect", () => {
    let s = fund(toDesk(game({ seed: 13 }), "s0"), "s0", 5_000_000);
    s = act(s, { type: "politics/table", seat: "s0", motion: { kind: "capitalGains" } });
    const id = s.modules.politics.agenda[0]!.id;
    for (const c of s.modules.politics.councillors)
      s = act(s, { type: "politics/bribe", seat: "s0" as SeatId, councillor: c.id, motion: id, side: 1, cents: 100_000 });
    expect(pPass(s, s.modules.politics.agenda.find((m) => m.id === id)!)).toBeGreaterThan(0.99);
    s = toNextQuarter(s);
    const r = s.modules.politics.history.find((h) => h.id === id)!;
    expect(r.passed).toBe(true);
    expect(s.modules.politics.capitalGainsTax).toBe(true);
    expect(s.modules.politics.seats.s0!.motionsPassed).toBe(1);
  });
});
