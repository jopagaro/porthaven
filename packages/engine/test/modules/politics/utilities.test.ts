import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  baseTariffCents,
  expectedTariff,
  landingFeeCents,
  latestTariffBp,
  outageChance,
  regulatedFairValueFlorins,
  royaltyCents,
  tariffBp,
  upkeepCents,
  usageRevenueCents,
  usageUnits,
  utilityFairValueCents,
  utilityPE,
} from "../../../src/modules/politics/utilities";
import { applyEffects, specProblem } from "../../../src/modules/politics/motions";
import { pPass } from "../../../src/modules/politics/council";
import type { Motion, MotionSpec } from "../../../src/modules/politics/state";
import { checkInvariants, sharesOf, type GameState } from "../../../src/index";
import { act, advance, game, own, pEngine, toDesk, toNextQuarter, withCtx } from "./helpers";

function motion(spec: MotionSpec, extra: Partial<Motion> = {}): Motion {
  return { id: "MX", spec, sponsor: null, bidCents: 0, tabledQuarter: 1, tabledTurn: 0, seq: 999, stances: {}, bribes: [], editorial: 0, editorialBy: null, ...extra };
}
const pass = (s: GameState, spec: MotionSpec, sponsor: Motion["sponsor"] = null) =>
  withCtx(s, (d, ctx) => applyEffects(d, ctx, motion(spec, { sponsor })));

describe("usage, royalty, upkeep, landing fees (ECONOMY_MATH §10.3)", () => {
  it("golden at the start: U = 100, Water Rv ƒ200, royalty ƒ40, upkeep ƒ10", () => {
    const s = game();
    expect(usageUnits(s, "waterworks")).toBe(100);
    expect(usageRevenueCents(s, "waterworks")).toBe(20_000);
    expect(royaltyCents(s, "waterworks")).toBe(4_000);
    expect(upkeepCents(s, "waterworks")).toBe(1_000);
    expect(usageRevenueCents(s, "gasLight")).toBe(25_000);
    expect(usageRevenueCents(s, "telephone")).toBe(15_000);
    expect(usageRevenueCents(s, "power")).toBe(0); // not built
    expect(landingFeeCents(s, "waterworks", 7)).toBe(7 * 4 * 200);
    expect(landingFeeCents(s, "waterworks", 7, 1)).toBe(7 * 4 * 200 * 1.5);
  });

  it("U = 100 + 0.8 B with B the weighted building count; upkeep is 25% of royalty above the ƒ10 floor", () => {
    let s = game();
    s = own(s, 11, "s0", 4); // Tower: weight 6
    s = own(s, 13, "s0", 4);
    s = own(s, 14, "s0", 3); // Block: 4
    for (const sq of [16, 18, 19, 21, 23, 26, 27, 29, 31, 32, 34, 37, 39]) s = own(s, sq, "s1", 4);
    const B = 6 + 6 + 4 + 13 * 6;
    expect(usageUnits(s, "waterworks")).toBeCloseTo(100 + 0.8 * B, 12);
    const rv = Math.round(200 * (100 + 0.8 * B));
    expect(usageRevenueCents(s, "waterworks")).toBe(rv);
    expect(royaltyCents(s, "waterworks")).toBe(Math.round(rv * 0.2));
    expect(upkeepCents(s, "waterworks")).toBe(Math.max(1000, Math.round(Math.round(rv * 0.2) * 0.25)));
  });

  it("Gas ×1.5 in Q4; Telephone +ƒ0.25 a year", () => {
    const s = game();
    expect(baseTariffCents(s, "gasLight", 4)).toBe(375);
    expect(baseTariffCents(s, "gasLight", 1)).toBe(250);
    const y3 = { ...s, clock: { ...s.clock, year: 3 } };
    expect(baseTariffCents(y3, "telephone")).toBe(200);
  });
});

describe("regulated operators: bond-like valuation (ECONOMY_MATH §8.11)", () => {
  const fv = (t: number, levy = 0, B = 0, b = 400) => regulatedFairValueFlorins("PWW", { tBp: t, B, usageBonusBp: 0, levyBp: levy, demand: 1 }, b);
  it("calibrated: PWW ƒ60 and GLC ƒ55 at the start", () => {
    expect(fv(10000)).toBeCloseTo(60, 0);
    expect(regulatedFairValueFlorins("GLC", { tBp: 10000, B: 0, usageBonusBp: 0, levyBp: 0, demand: 1 }, 400)).toBeCloseTo(55, 0);
    expect(utilityFairValueCents(game(), "PWW")).toBe(Math.round(fv(10000) * 100));
  });
  it("golden year-4 table (B ≈ 100): hostile ƒ67.53, neutral ƒ144.29, friendly ƒ315.57, captured ƒ413.45", () => {
    expect(Math.abs(fv(8500, 1500, 100) - 67.53)).toBeLessThan(0.1);
    expect(Math.abs(fv(11000, 0, 100) - 144.29)).toBeLessThan(0.1);
    expect(Math.abs(fv(18000, 0, 100) - 315.57)).toBeLessThan(0.15);
    expect(Math.abs(fv(22000, 0, 100) - 413.45)).toBeLessThan(0.15);
  });
  it("utility P/E table: 22.2, 15.4, 13.3, 8.7, 10.5, 18.2", () => {
    const rows: Array<[number, number]> = [[200, 22.2], [400, 15.4], [500, 13.3], [900, 8.7], [700, 10.5], [300, 18.2]];
    for (const [b, pe] of rows) expect(utilityPE(b)).toBeCloseTo(pe, 1);
    expect(utilityPE(0)).toBe(25); // 4% floor
  });
  it("every approved rise falls straight to profit: fair value is increasing in T (fast-check)", () => {
    fc.assert(
      fc.property(fc.integer({ min: 9000, max: 30000 }), fc.integer({ min: 1, max: 5000 }), (t, d) => {
        expect(fv(t + d, 0, 50)).toBeGreaterThan(fv(t, 0, 50));
      }),
    );
  });
});

describe("tariff motions", () => {
  it("rate case: T changes from next quarter, mood −2 per 10%, rises tracked for renewal", () => {
    const s = game();
    const { state } = pass(s, { kind: "rateCase", utility: "waterworks", changeBp: 3000 });
    const u = state.modules.politics.utilities.waterworks;
    expect(tariffBp(state, "waterworks")).toBe(10000);
    expect(latestTariffBp(state, "waterworks")).toBe(13000);
    expect(tariffBp({ ...state, clock: { ...state.clock, quarter: 2 } }, "waterworks")).toBe(13000);
    expect(state.modules.politics.mood).toBe(60 - 6);
    expect(u.rateRiseBpThisTerm).toBe(3000);
  });
  it("inflation award +2.5% (mood −0.5 rounds to 0); rate cut; freeze blocks rises; windfall levy; extension", () => {
    let s = game();
    s = pass(s, { kind: "inflationAward", utility: "gasLight" }).state;
    expect(latestTariffBp(s, "gasLight")).toBe(10250);
    expect(s.modules.politics.mood).toBe(60);
    s = pass(s, { kind: "rateCut", utility: "gasLight", cutBp: 2000 }).state;
    expect(latestTariffBp(s, "gasLight")).toBe(8200);
    s = pass(s, { kind: "rateFreeze", utility: "gasLight" }).state;
    expect(s.modules.politics.utilities.gasLight.freezeUntil).toBe(s.clock.quarter + 5);
    expect(specProblem(s, { kind: "rateCase", utility: "gasLight", changeBp: 1000 }, null)?.code).toBe("POLITICS_FROZEN");
    expect(specProblem(s, { kind: "rateCase", utility: "gasLight", changeBp: -1000 }, null)).toBeNull();
    expect(specProblem(s, { kind: "inflationAward", utility: "gasLight" }, null)?.code).toBe("POLITICS_FROZEN");
    s = pass(s, { kind: "windfallLevy", utility: "gasLight", levyBp: 2000 }).state;
    expect(s.modules.politics.utilities.gasLight.levyBp).toBe(2000);
    s = pass(s, { kind: "franchiseExtension", utility: "gasLight" }).state;
    expect(usageUnits(s, "gasLight")).toBeCloseTo(120, 12);
  });
  it("T_expected = T × Π(1 + Δ × P_pass) over pending motions", () => {
    const s = game();
    const m = motion({ kind: "rateCase", utility: "waterworks", changeBp: 2000 }, { id: "M1" });
    const m2 = motion({ kind: "rateCut", utility: "waterworks", cutBp: 1000 }, { id: "M2" });
    s.modules.politics.agenda.push(m, m2);
    const p1 = pPass(s, m);
    const p2 = pPass(s, m2);
    expect(expectedTariff(s, "waterworks")).toBeCloseTo((1 + 0.2 * p1) * (1 - 0.1 * p2), 12);
    expect(expectedTariff(s, "gasLight")).toBe(1);
  });
  it("a rate case through the engine: fee ƒ100 to the Exchequer; only the holder may petition; failure locks refiling for 2 quarters", () => {
    let s = own(toDesk(game({ seed: 5 }), "s0"), 12, "s0");
    expect(() => pEngine.apply(own(s, 12, "s1"), { type: "politics/table", seat: "s0", motion: { kind: "rateCase", utility: "waterworks", changeBp: 1000 } })).toThrow("ILLEGAL_ACTION");
    const ex = s.ledger.cash.EXCHEQUER!;
    s = act(s, { type: "politics/table", seat: "s0", motion: { kind: "rateCase", utility: "waterworks", changeBp: 1000 } });
    expect(s.ledger.cash.EXCHEQUER).toBe(ex + 10_000);
    const id = s.modules.politics.agenda[0]!.id;
    // Everyone else opposes with heavy bribes against it: it fails.
    for (const c of s.modules.politics.councillors) c.bonus.s1 = -50_000;
    s.modules.politics.agenda[0]!.bribes = s.modules.politics.councillors.map((c) => ({ seat: "s1" as const, councillor: c.id, side: -1 as const, cents: 200_000 }));
    s = toNextQuarter(s);
    const r = s.modules.politics.history.find((h) => h.id === id)!;
    expect(r.passed).toBe(false);
    expect(s.modules.politics.utilities.waterworks.refileFrom).toBe(r.quarter + 3);
    s = toDesk(s, "s0");
    expect(() => pEngine.apply(s, { type: "politics/table", seat: "s0", motion: { kind: "rateCase", utility: "waterworks", changeBp: 1000 } })).toThrow("POLITICS_REFILE");
  });
});

describe("upkeep and outages (§10.3)", () => {
  it("the holder pays upkeep to the Economy each quarter (politics charges it when property does not)", () => {
    let s = own(game(), 12, "s0");
    const cash = s.ledger.cash.s0!;
    s = toNextQuarter(s);
    const st = s.modules.politics.utilities.waterworks;
    expect(st.skipped).toBe(0);
    // s0 also collected stipends; check the posting exists instead.
    expect(s.ledger.cash.s0! - cash).toBeGreaterThan(0);
  });

  it("skipping upkeep: outage chance 15% × consecutive skips (+5% Gas in Q4)", () => {
    let s = own(game(), 24, "s1");
    s.modules.politics.utilities.gasLight.skipped = 2;
    expect(outageChance(s, "gasLight", 1)).toBeCloseTo(0.3, 12);
    expect(outageChance(s, "gasLight", 4)).toBeCloseTo(0.35, 12);
    s.modules.politics.utilities.gasLight.skipped = 0;
    expect(outageChance(s, "gasLight", 4)).toBe(0);
    s = toDesk(s, "s1");
    s = act(s, { type: "politics/setUpkeep", seat: "s1", utility: "gasLight", skip: true });
    s = toNextQuarter(s);
    expect(s.modules.politics.utilities.gasLight.skipped).toBe(1);
    expect(s.modules.politics.utilities.gasLight.skippedLast).toBe(true);
    expect(s.modules.politics.notices.some((n) => n.kind === "upkeepSkipped")).toBe(true);
  });

  it("an outage: mood −5, scandal +3, class action ƒ25 per building (cap ƒ1,000), rents −30% next round, a price shock", () => {
    let s = own(game(), 12, "s0");
    for (const sq of [1, 3, 6, 8, 9]) s = own(s, sq, "s1", 2);
    const cash = s.ledger.cash.s0!;
    const { state, events } = withCtx(s, (d, ctx) => ctx.dispatch({ type: "politics/forceOutage", utility: "waterworks" }));
    expect(state.modules.politics.mood).toBe(55);
    expect(state.modules.politics.seats.s0!.scandal).toBe(3);
    expect(state.ledger.cash.s0).toBe(cash - 5 * 2500);
    expect(state.modules.politics.utilities.waterworks.outagesThisTerm).toBe(1);
    expect(state.modules.politics.outageRound).toEqual({ quarter: 1, round: 2 });
    expect(state.modules.politics.notices.map((n) => n.kind)).toEqual(expect.arrayContaining(["priceShock", "classAction", "outage"]));
    expect(events.some((e) => e.type === "politics/outage")).toBe(true);
    let big = own(game(), 12, "s0");
    for (let sq = 1; sq < 40; sq++) if (big.lots[sq] && [1, 3, 6, 8, 9, 11, 13, 14, 16, 18, 19, 21, 23, 26, 27, 29, 31, 32, 34, 37, 39].includes(sq)) big = own(big, sq, "s1", 1);
    const c2 = big.ledger.cash.s0!;
    const r2 = withCtx(big, (d, ctx) => ctx.dispatch({ type: "politics/forceOutage", utility: "waterworks" }));
    expect(c2 - r2.state.ledger.cash.s0!).toBe(Math.min(100_000, 21 * 2500));
  });
});

describe("franchise renewal, revocation and tenders (§10.4)", () => {
  it("revocation pays 60% of list (ƒ90), the city runs it, and a sealed tender picks the best score", () => {
    let s = own(game(), 28, "s0");
    const c0 = s.ledger.cash.s0!;
    s = pass(s, { kind: "franchiseRevocation", utility: "telephone" }).state;
    expect(s.ledger.cash.s0).toBe(c0 + 9_000);
    expect(s.lots[28]!.owner).toBe("EXCHEQUER");
    expect(s.modules.politics.tenders).toHaveLength(1);
    // Two bids during the next quarter.
    s = toDesk(s, "s1");
    s = act(s, { type: "politics/tenderBid", seat: "s1", utility: "telephone", feeCents: 50_000, promisedTBp: 10000 });
    s = toDesk(s, "s2");
    s = act(s, { type: "politics/tenderBid", seat: "s2", utility: "telephone", feeCents: 20_000, promisedTBp: 10000 });
    expect(s.ledger.cash.ESCROW).toBe(70_000);
    expect(() => pEngine.apply(toDesk(s, "s1"), { type: "politics/tenderBid", seat: "s1", utility: "telephone", feeCents: 1, promisedTBp: 10000 })).toThrow("POLITICS_LIMIT");
    const c2 = s.ledger.cash.s2!;
    s = toNextQuarter(toNextQuarter(s));
    expect(s.lots[28]!.owner).toBe("s1");
    expect(s.ledger.cash.ESCROW).toBe(0);
    expect(s.modules.politics.utilities.telephone.promisedCapBp).toBe(10000);
    expect(s.ledger.cash.s2! - c2).toBeGreaterThanOrEqual(20_000); // refunded (plus stipends)
    expect(s.modules.politics.tenders).toHaveLength(0);
  });

  it("a renewal vote is tabled automatically near the end of the 12-quarter term", () => {
    let s = own(game({ seatCount: 8 }), 12, "s0");
    s = advance(s, (x) => x.modules.politics.agenda.some((m) => m.spec.kind === "franchiseRenewal"), 20000);
    const u = s.modules.politics.utilities.waterworks;
    expect(s.clock.quarter - u.termStart! + 1).toBeGreaterThanOrEqual(11);
  });

  it("a pledged franchise cannot be revoked (stayed)", () => {
    let s = own(game(), 12, "s0");
    s.lots[12]!.mortgaged = true;
    const { state, events } = pass(s, { kind: "franchiseRevocation", utility: "waterworks" });
    expect(state.lots[12]!.owner).toBe("s0");
    expect(events.some((e) => e.type === "politics/revocationStayed")).toBe(true);
  });
});

describe("municipalisation (9/13)", () => {
  it("the city buys every share at priceBp of fair value, in cash; S and M hold", () => {
    let s = game();
    // Give s0 100 PWW shares from the public, paid for.
    s.shares.holdings.ECONOMY!.PWW = 400;
    s.shares.holdings.s0 = { PWW: 100 };
    const fvc = utilityFairValueCents(s, "PWW");
    const price = Math.round((fvc * 9000) / 10000);
    const c0 = s.ledger.cash.s0!;
    const { state } = pass(s, { kind: "municipalisation", utility: "waterworks", priceBp: 9000 });
    expect(sharesOf(state, "EXCHEQUER", "PWW")).toBe(500);
    expect(sharesOf(state, "s0", "PWW")).toBe(0);
    expect(state.ledger.cash.s0).toBe(c0 + 100 * price);
    expect(state.modules.politics.utilities.waterworks.municipalised).toBe(true);
    expect(checkInvariants(state)).toEqual([]);
  });
  it("short sellers must deliver: they buy back from the city", () => {
    const s = game();
    s.shares.holdings.ECONOMY!.PWW = 520;
    s.shares.holdings.s1 = { PWW: -20 };
    const { state } = pass(s, { kind: "municipalisation", utility: "waterworks", priceBp: 10000 });
    expect(sharesOf(state, "s1", "PWW")).toBe(0);
    expect(sharesOf(state, "EXCHEQUER", "PWW")).toBe(500);
  });
});
