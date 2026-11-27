/**
 * Adversarial review of the politics module: each test pins a defect found against
 * GAME_DESIGN §9, §10, §12 and ECONOMY_MATH §1.2, §8.11, §10.3 (loopholes, rounding,
 * missing rules).
 */
import { describe, expect, it } from "vitest";
import { roundHalfEven } from "../../../src/math/money";
import { applyEffects, specProblem, tableProblem } from "../../../src/modules/politics/motions";
import { campaignShift, incumbentShare, pPass } from "../../../src/modules/politics/council";
import { expectedTariff, latestTariffBp, regulatedEarningsFlorins, royaltyCents, upkeepCents } from "../../../src/modules/politics/utilities";
import type { Motion, MotionSpec } from "../../../src/modules/politics/state";
import { deepClone, type GameState } from "../../../src/index";
import { act, game, own, pEngine, toDesk, toNextQuarter, withCtx } from "./helpers";

function motion(spec: MotionSpec, extra: Partial<Motion> = {}): Motion {
  return { id: "MX", spec, sponsor: null, bidCents: 0, tabledQuarter: 1, tabledTurn: 0, seq: 999, stances: {}, bribes: [], editorial: 0, editorialBy: null, ...extra };
}
const pass = (s: GameState, spec: MotionSpec, sponsor: Motion["sponsor"] = null) =>
  withCtx(s, (d, ctx) => applyEffects(d, ctx, motion(spec, { sponsor })));
const dispatch = (s: GameState, a: Record<string, unknown>) => withCtx(s, (d, ctx) => ctx.dispatch(a as never));

describe("review: compulsory purchase (§9.6)", () => {
  it("the city keeps the lot for public works: it is not put back on the sale list (no buy-at-list round trip)", () => {
    let s = own(game(), 13, "s2", 2);
    s.lots[13]!.buildSpend = 20_000;
    s = pass(s, { kind: "compulsoryPurchase", square: 13 }).state;
    expect(s.lots[13]!.owner).toBe("EXCHEQUER");
    // A second motion on the same lot is moot: the city already holds it.
    expect(specProblem(s, { kind: "compulsoryPurchase", square: 13 }, "s0")?.code).toBe("POLITICS_MOOT");
  });

  it("an owner may not table the compulsory purchase of their own lot (a guaranteed sale at 110%)", () => {
    let s = own(game(), 13, "s0", 0);
    s = toDesk(s, "s0");
    expect(tableProblem(s, "s0", { kind: "compulsoryPurchase", square: 13 }, undefined)?.code).toBe("ILLEGAL_ACTION");
    expect(() => pEngine.apply(s, { type: "politics/table", seat: "s0", motion: { kind: "compulsoryPurchase", square: 13 } })).toThrow("ILLEGAL_ACTION");
    // A rival still may.
    expect(tableProblem(s, "s1", { kind: "compulsoryPurchase", square: 13 }, undefined)).toBeNull();
  });

  it("the price is rounded once, at posting (ECONOMY_MATH §1.2): 110% × (list + build) × LVI", () => {
    let s = own(game(), 13, "s2", 1);
    s.lots[13]!.buildSpend = 4; // list ƒ140 + 4¢
    s = deepClone(s);
    (s.modules as unknown as Record<string, unknown>).property = { lviMillis: [1000, 1000, 1025, 1000, 1000, 1000, 1000, 1000] };
    const c0 = s.ledger.cash.s2!;
    s = pass(s, { kind: "compulsoryPurchase", square: 13 }).state;
    // Exact: 14,004 × 1.025 × 1.1 = 15,789.51 → 15,790 (two roundings would give 15,789).
    expect(s.ledger.cash.s2! - c0).toBe(15_790);
  });
});

describe("review: franchise compensation and tenders (§10.4)", () => {
  it("a franchise won at tender for ƒ0 is not compensated at 60% of list when revoked (no money pump)", () => {
    let s = own(game(), 28, "s0");
    s = pass(s, { kind: "franchiseRevocation", utility: "telephone" }).state;
    s = toDesk(s, "s1");
    s = act(s, { type: "politics/tenderBid", seat: "s1", utility: "telephone", feeCents: 0, promisedTBp: 10000 });
    s = toNextQuarter(toNextQuarter(s));
    expect(s.lots[28]!.owner).toBe("s1");
    const c1 = s.ledger.cash.s1!;
    const ex = s.ledger.cash.EXCHEQUER!;
    s = pass(s, { kind: "franchiseRevocation", utility: "telephone" }).state;
    // Compensation is 60% of list, but never more than 60% of what the holder paid for the term.
    expect(s.ledger.cash.s1! - c1).toBe(0);
    expect(s.ledger.cash.EXCHEQUER).toBe(ex);
  });

  it("a franchise won at tender for ƒ100 is compensated at 60% of ƒ100", () => {
    let s = own(game(), 28, "s0");
    s = pass(s, { kind: "franchiseRevocation", utility: "telephone" }).state;
    s = toDesk(s, "s1");
    s = act(s, { type: "politics/tenderBid", seat: "s1", utility: "telephone", feeCents: 10_000, promisedTBp: 10000 });
    s = toNextQuarter(toNextQuarter(s));
    expect(s.lots[28]!.owner).toBe("s1");
    const c1 = s.ledger.cash.s1!;
    s = pass(s, { kind: "franchiseRevocation", utility: "telephone" }).state;
    expect(s.ledger.cash.s1! - c1).toBe(6_000);
  });

  it("a deed bought at list (or traded) is compensated at 60% of list (ƒ90)", () => {
    let s = own(game(), 12, "s3");
    const c3 = s.ledger.cash.s3!;
    s = pass(s, { kind: "franchiseRevocation", utility: "waterworks" }).state;
    expect(s.ledger.cash.s3! - c3).toBe(9_000);
  });
});

describe("review: the tariff cap promised at tender (§10.4)", () => {
  it("the winner cannot petition past its promised maximum tariff during the term", () => {
    let s = own(game(), 28, "s0");
    s = pass(s, { kind: "franchiseRevocation", utility: "telephone" }).state;
    s = toDesk(s, "s1");
    s = act(s, { type: "politics/tenderBid", seat: "s1", utility: "telephone", feeCents: 5_000, promisedTBp: 11000 });
    s = toNextQuarter(toNextQuarter(s));
    expect(s.modules.politics.utilities.telephone.promisedCapBp).toBe(11000);
    expect(specProblem(s, { kind: "rateCase", utility: "telephone", changeBp: 2000 }, "s1")?.code).toBe("POLITICS_CAP");
    expect(specProblem(s, { kind: "rateCase", utility: "telephone", changeBp: 1000 }, "s1")).toBeNull();
    // A renewal starts a new term: the promise lapses.
    const renewed = pass(s, { kind: "franchiseRenewal", utility: "telephone" }).state;
    expect(renewed.modules.politics.utilities.telephone.promisedCapBp).toBeNull();
    expect(specProblem(renewed, { kind: "rateCase", utility: "telephone", changeBp: 2000 }, "s1")).toBeNull();
  });
});

describe("review: golden — four routine inflation awards (§10.5 'neutral' ×1.10)", () => {
  it("T: 1.0000 → 1.0250 → 1.0506 → 1.0769 → 1.1038 (each rounded half-even to the bp)", () => {
    let s = game();
    const path: number[] = [];
    for (let y = 0; y < 4; y++) {
      s = pass(s, { kind: "inflationAward", utility: "waterworks" }).state;
      path.push(latestTariffBp(s, "waterworks"));
    }
    expect(path).toEqual([10250, 10506, 10769, 11038]);
  });
});

describe("review: franchise extensions (§10.5) cannot be stacked every quarter", () => {
  it("one franchise extension per utility per 12-quarter term", () => {
    let s = own(game(), 12, "s0");
    expect(specProblem(s, { kind: "franchiseExtension", utility: "waterworks" }, "s0")).toBeNull();
    s = pass(s, { kind: "franchiseExtension", utility: "waterworks" }, "s0").state;
    expect(s.modules.politics.utilities.waterworks.usageBonusBp).toBe(2000);
    expect(specProblem(s, { kind: "franchiseExtension", utility: "waterworks" }, "s0")?.code).toBe("POLITICS_MOOT");
    // Another utility is unaffected.
    expect(specProblem(s, { kind: "franchiseExtension", utility: "gasLight" }, null)).toBeNull();
    // After a full term it may be extended again.
    const later = deepClone(s);
    later.clock.quarter += 12;
    expect(specProblem(later, { kind: "franchiseExtension", utility: "waterworks" }, "s0")).toBeNull();
  });
});

describe("review: investigation second vote (§9.6, §12.2)", () => {
  it("audit + scandal +10 is one audit, even when the +10 crosses the 75 threshold (no double fine)", () => {
    const s0 = deepClone(game());
    s0.modules.politics.seats.s1!.scandal = 70;
    s0.modules.politics.seats.s1!.investigatedUntil = 3;
    const c1 = s0.ledger.cash.s1!;
    const { state, events } = pass(s0, { kind: "investigation", target: "s1", stage: 2 });
    expect(state.modules.politics.seats.s1!.scandal).toBe(80);
    expect(events.filter((e) => e.type === "politics/audited")).toHaveLength(1);
    expect(state.ledger.cash.s1).toBe(c1 - 20_000); // one 10%-of-net-worth fine
    // The 75 threshold's other effect still applies.
    expect(state.modules.politics.seats.s1!.marginSuspendedUntil).toBeGreaterThan(state.clock.quarter);
  });

  it("below the threshold the second vote still audits once", () => {
    const s0 = deepClone(game());
    s0.modules.politics.seats.s1!.investigatedUntil = 3;
    const { events } = pass(s0, { kind: "investigation", target: "s1", stage: 2 });
    expect(events.filter((e) => e.type === "politics/audited")).toHaveLength(1);
  });
});

describe("review: regulated operator earnings (ECONOMY_MATH §8.1, §8.11)", () => {
  it("tax and the windfall levy fall on profits only: a loss is not shrunk by a tax credit", () => {
    const x = { tBp: 3000, B: 0, usageBonusBp: 0, levyBp: 2500, demand: 1, winter: false };
    const pre = 0.3 * 13.81 * 100 - (150 + 0.45 * 13.81 * 100);
    expect(pre).toBeLessThan(0);
    expect(regulatedEarningsFlorins("PWW", x)).toBeCloseTo(pre, 9);
    // Profits are still taxed at 20% + levy.
    const y = { ...x, tBp: 10000 };
    expect(regulatedEarningsFlorins("PWW", y)).toBeCloseTo((13.81 * 100 - (150 + 0.45 * 13.81 * 100)) * (1 - 0.2 - 0.25), 9);
  });
});

describe("review: P_pass of a motion that will be dropped at the sitting", () => {
  it("a rate rise pending while rates are frozen has P_pass 0 and does not move T_expected", () => {
    const s = deepClone(own(game(), 12, "s0"));
    s.modules.politics.utilities.waterworks.freezeUntil = s.clock.quarter + 3;
    const m = motion({ kind: "rateCase", utility: "waterworks", changeBp: 3000 }, { sponsor: "s0" });
    s.modules.politics.agenda.push(m);
    expect(pPass(s, m)).toBe(0);
    expect(expectedTariff(s, "waterworks")).toBe(latestTariffBp(s, "waterworks") / 10000);
    // A cut is still possible under a freeze.
    const cut = motion({ kind: "rateCut", utility: "waterworks", cutBp: 1000 }, { id: "MY" });
    expect(pPass(s, cut)).toBeGreaterThan(0);
  });

  it("an inflation award under a freeze is dropped, so it is not 'certain' either", () => {
    const s = deepClone(own(game(), 12, "s0"));
    s.modules.politics.utilities.waterworks.freezeUntil = s.clock.quarter + 3;
    const m = motion({ kind: "inflationAward", utility: "waterworks" });
    expect(pPass(s, m)).toBe(0);
  });
});

describe("review: upkeep is 25% of the royalty the holder actually received (§10.3)", () => {
  it("uses the property ledger's royalty (e.g. a mortgaged franchise earns less) when property publishes it", () => {
    const s = deepClone(own(game(), 12, "s0"));
    s.modules.politics.utilities.waterworks.tBp = 30000; // royalty ƒ120 on politics' own formula
    expect(royaltyCents(s, "waterworks")).toBe(12_000);
    expect(upkeepCents(s, "waterworks")).toBe(3_000);
    (s.modules as unknown as Record<string, unknown>).property = {
      utilities: { waterworks: { lastRoyalty: 6_000 }, gasLight: { lastRoyalty: 0 }, telephone: { lastRoyalty: 0 }, power: { lastRoyalty: 0 } },
    };
    expect(upkeepCents(s, "waterworks")).toBe(roundHalfEven(6_000 * 0.25));
    expect(upkeepCents(s, "gasLight")).toBe(1_000); // ƒ10 floor
  });
});

describe("review: the ward landowner's backing (§9.7)", () => {
  it("a token 1¢ of backing is not worth ±10 points of vote share; ƒ100 or more is", () => {
    const s = game();
    const c = s.modules.politics.councillors[0]!; // ward 1 (The Docks)
    s.lots[1]!.owner = "s2";
    const base = incumbentShare(s, c);
    s.modules.politics.campaign[c.id]!.challenger.s2 = 1;
    expect(incumbentShare(s, c)).toBeCloseTo(base - campaignShift(1), 12);
    s.modules.politics.campaign[c.id]!.challenger.s2 = 10_000;
    expect(incumbentShare(s, c)).toBeCloseTo(base - campaignShift(10_000) - 10, 12);
  });
});

describe("review: golden examples not yet pinned", () => {
  it("scandal decays: a threshold crossed again after decay fires again (a fresh story)", () => {
    let s = dispatch(game(), { type: "politics/adjustScandal", seat: "s0", delta: 25, reason: "t" }).state;
    expect(s.modules.politics.seats.s0!.reputation).toBe(45);
    s = dispatch(s, { type: "politics/adjustScandal", seat: "s0", delta: -2, reason: "decay" }).state;
    s = dispatch(s, { type: "politics/adjustScandal", seat: "s0", delta: 2, reason: "t" }).state;
    expect(s.modules.politics.seats.s0!.reputation).toBe(40);
  });
});
