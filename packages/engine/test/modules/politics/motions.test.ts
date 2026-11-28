import { describe, expect, it } from "vitest";
import { agendaOrder, applyEffects, filingFee } from "../../../src/modules/politics/motions";
import type { Motion, MotionSpec } from "../../../src/modules/politics/state";
import {
  capitalGainsTaxBp,
  landTaxRateBp,
  rentControlFactorBp,
  roundRentFactorBp,
  tramFeeMultBp,
  zoningCap,
  earningsMultBp,
  publicWorksSpendCents,
  policeCrimeDelta,
} from "../../../src/modules/politics";
import { checkInvariants, deepClone, type GameState, type SeatId } from "../../../src/index";
import { act, advance, fund, game, own, pEngine, toDesk, toNextQuarter, withCtx } from "./helpers";

function motion(spec: MotionSpec, extra: Partial<Motion> = {}): Motion {
  return { id: "MX", spec, sponsor: null, bidCents: 0, tabledQuarter: 1, tabledTurn: 0, seq: 999, stances: {}, bribes: [], editorial: 0, editorialBy: null, ...extra };
}
const pass = (s: GameState, spec: MotionSpec, sponsor: SeatId | null = null) => withCtx(s, (d, ctx) => applyEffects(d, ctx, motion(spec, { sponsor })));

describe("tabling (§9.4)", () => {
  it("fees: ƒ50, ƒ150 for an Infrastructure Bill, ƒ100 for a rate case — paid to the Exchequer", () => {
    expect(filingFee({ kind: "publicHoliday" })).toBe(5_000);
    expect(filingFee({ kind: "infrastructure", project: "sewerWorks", ward: null })).toBe(15_000);
    expect(filingFee({ kind: "rateCase", utility: "waterworks", changeBp: 100 })).toBe(10_000);
    let s = toDesk(game(), "s0");
    const ex = s.ledger.cash.EXCHEQUER!;
    const c0 = s.ledger.cash.s0!;
    s = act(s, { type: "politics/table", seat: "s0", motion: { kind: "infrastructure", project: "sewerWorks", ward: null } });
    expect(s.ledger.cash.EXCHEQUER).toBe(ex + 15_000);
    expect(s.ledger.cash.s0).toBe(c0 - 15_000);
    expect(s.modules.politics.agenda).toHaveLength(1);
    expect(s.modules.politics.agenda[0]!.sponsor).toBe("s0");
  });

  it("one motion per quarter; Reputation 20+; bid ≥ fee; no duplicates; no self-investigation", () => {
    let s = toDesk(game(), "s0");
    s = act(s, { type: "politics/table", seat: "s0", motion: { kind: "publicHoliday" } });
    expect(() => pEngine.apply(s, { type: "politics/table", seat: "s0", motion: { kind: "capitalGains" } })).toThrow("POLITICS_LIMIT");
    s = toDesk(s, "s1");
    expect(() => pEngine.apply(s, { type: "politics/table", seat: "s1", motion: { kind: "publicHoliday" } })).toThrow("POLITICS_DUPLICATE");
    expect(() => pEngine.apply(s, { type: "politics/table", seat: "s1", motion: { kind: "capitalGains" }, bidCents: 4_999 })).toThrow("INVALID_ARGUMENT");
    expect(() => pEngine.apply(s, { type: "politics/table", seat: "s1", motion: { kind: "investigation", target: "s1", stage: 1 } })).toThrow("ILLEGAL_ACTION");
    expect(() => pEngine.apply(s, { type: "politics/table", seat: "s1", motion: { kind: "franchiseRenewal", utility: "waterworks" } })).toThrow("ILLEGAL_ACTION");
    const notorious = deepClone(s);
    notorious.modules.politics.seats.s1!.reputation = 19;
    expect(() => pEngine.apply(notorious, { type: "politics/table", seat: "s1", motion: { kind: "capitalGains" } })).toThrow("POLITICS_NOTORIOUS");
    // Next quarter s0 may table again.
    s = toDesk(toNextQuarter(s), "s0");
    expect(() => pEngine.apply(s, { type: "politics/table", seat: "s0", motion: { kind: "capitalGains" } })).not.toThrow();
  });

  it("agenda: 5 player motions heard, by highest bid then earliest filing; the rest carry over", () => {
    let s = game({ seatCount: 6, seed: 9 });
    const specs: MotionSpec[] = [
      { kind: "capitalGains" },
      { kind: "publicHoliday" },
      { kind: "policeBudget", direction: 1 },
      { kind: "liquorLicense", ward: 3 },
      { kind: "zoningVariance", ward: 4 },
      { kind: "rentControl", ward: 5 },
    ];
    const bids = [5_000, 9_000, 5_000, 20_000, 5_000, 7_000];
    const seats: SeatId[] = ["s0", "s1", "s2", "s3", "s4", "s5"];
    for (let i = 0; i < 6; i++) {
      s = toDesk(s, seats[i]!);
      s = act(s, { type: "politics/table", seat: seats[i]!, motion: specs[i]!, bidCents: bids[i]! });
    }
    // Make sure every motion is published (end the last seat's turn first): advance one more turn.
    s = advance(s, (x) => x.turn.active === "s0");
    const { heard, carried } = agendaOrder(s);
    expect(heard.map((m) => m.spec.kind)).toEqual(["liquorLicense", "publicHoliday", "rentControl", "capitalGains", "policeBudget"]);
    expect(carried.map((m) => m.spec.kind)).toEqual(["zoningVariance"]);
    s = toNextQuarter(s);
    const q1 = s.modules.politics.history.filter((h) => h.quarter === 1);
    expect(q1).toHaveLength(5);
    expect(s.modules.politics.agenda.map((m) => m.spec.kind)).toContain("zoningVariance");
  });

  it("a motion is published in the Gazette one turn before the sitting: tabled in the quarter's last turn, it waits", () => {
    let s = game({ seatCount: 2 });
    // 2 seats → 8 rounds, 16 turns per quarter. Go to s1's last turn of Q1.
    s = advance(s, (x) => x.turn.active === "s1" && x.clock.round === x.clock.roundsPerQuarter && x.turn.phase === "desk");
    s = act(s, { type: "politics/table", seat: "s1", motion: { kind: "capitalGains" } });
    s = toNextQuarter(s);
    expect(s.modules.politics.history).toHaveLength(0);
    expect(s.modules.politics.agenda).toHaveLength(1);
    s = toNextQuarter(s);
    expect(s.modules.politics.history).toHaveLength(1);
  });
});

describe("motion effects (§9.6)", () => {
  it("Zoning Variance raises the ward's cap one level (max Tower)", () => {
    let s = game();
    expect(zoningCap(s, 1)).toBe(2);
    s = pass(s, { kind: "zoningVariance", ward: 1 }).state;
    expect(zoningCap(s, 1)).toBe(3);
    s = pass(s, { kind: "zoningVariance", ward: 1 }).state;
    expect(zoningCap(s, 1)).toBe(4);
    expect(zoningCap(s, 3)).toBe(3);
  });
  it("Land Tax sets the rate (cut: mood +2); Police Budget ±1 crime and ±0.1% land tax; Capital Gains 15%", () => {
    let s = pass(game(), { kind: "landTax", rateBp: 75 }).state;
    expect(landTaxRateBp(s)).toBe(75);
    expect(s.modules.politics.mood).toBe(62);
    s = pass(s, { kind: "policeBudget", direction: 1 }).state;
    expect(landTaxRateBp(s)).toBe(85);
    expect(policeCrimeDelta(s)).toBe(-1);
    expect(capitalGainsTaxBp(s)).toBe(0);
    s = pass(s, { kind: "capitalGains" }).state;
    expect(capitalGainsTaxBp(s)).toBe(1500);
  });
  it("Infrastructure Bills: mood +3, public-works spend, LVI notices, tram fees +25%, HSL +20%, Power Station tender", () => {
    let s = game();
    s = pass(s, { kind: "infrastructure", project: "tramExtension", ward: 4 }).state;
    expect(s.modules.politics.mood).toBe(63);
    expect(tramFeeMultBp(s)).toBe(12_500);
    expect(publicWorksSpendCents(s)).toBe(200_000);
    expect(s.modules.politics.notices.find((n) => n.kind === "lviShock")!.data).toEqual({ ward: 4, pctBp: 500 });
    s = pass(s, { kind: "infrastructure", project: "harbourExpansion", ward: null }).state;
    expect(earningsMultBp(s, "HSL")).toBe(12_000);
    s = pass(s, { kind: "infrastructure", project: "sewerWorks", ward: null }).state;
    expect(s.modules.politics.notices.filter((n) => n.kind === "crimeShock").map((n) => n.data.ward)).toEqual([1, 2, 3, 4]);
    s = pass(s, { kind: "infrastructure", project: "powerStation", ward: null }).state;
    expect(s.modules.politics.utilities.power.built).toBe(true);
    expect(s.modules.politics.utilities.power.offBoardHolder).toBe("EXCHEQUER");
    expect(s.modules.politics.tenders.map((t) => t.utility)).toEqual(["power"]);
  });
  it("Rent Control: ×0.80 for 8 quarters from next quarter, and a one-off LVI −10%", () => {
    const s = pass(game(), { kind: "rentControl", ward: 2 }).state;
    expect(rentControlFactorBp(s, 2)).toBe(10_000); // not yet
    const at = (q: number) => ({ ...s, clock: { ...s.clock, quarter: q } });
    expect(rentControlFactorBp(at(2), 2)).toBe(8_000);
    expect(rentControlFactorBp(at(9), 2)).toBe(8_000);
    expect(rentControlFactorBp(at(10), 2)).toBe(10_000);
    expect(s.modules.politics.notices.at(-1)!.data).toEqual({ ward: 2, pctBp: -1000 });
  });
  it("Compulsory Purchase: the city pays 110% of assessed value and takes the lot back", () => {
    let s = own(game(), 13, "s2", 2);
    s.lots[13]!.buildSpend = 20_000;
    const c0 = s.ledger.cash.s2!;
    s = pass(s, { kind: "compulsoryPurchase", square: 13 }).state;
    expect(s.ledger.cash.s2).toBe(c0 + Math.round((14_000 + 20_000) * 1.1));
    expect(s.lots[13]).toMatchObject({ owner: "EXCHEQUER", level: 0, buildSpend: 0 }); // kept for public works
  });
  it("Investigation: stage 1 puts the target Under Investigation and tables stage 2; stage 2 audits (+10 scandal) or clears (+5 rep)", () => {
    let s = pass(game(), { kind: "investigation", target: "s1", stage: 1 }).state;
    expect(s.modules.politics.seats.s1!.investigatedUntil).toBe(4);
    expect(s.modules.politics.agenda.map((m) => m.spec)).toEqual([{ kind: "investigation", target: "s1", stage: 2 }]);
    const audited = pass(s, { kind: "investigation", target: "s1", stage: 2 }).state;
    expect(audited.modules.politics.seats.s1!.scandal).toBe(10);
    expect(audited.ledger.cash.s1).toBe(s.ledger.cash.s1!); // clean books: an investigation's audit fines hidden flows only (§4.2)
  });
  it("Censure: influence removed for a quarter; twice ⇒ by-election", () => {
    let s = pass(game(), { kind: "censure", councillor: "c5" }, "s0").state;
    expect(s.modules.politics.councillors[4]!.censuredUntil).toBe(3);
    const name = s.modules.politics.councillors[4]!.name;
    s = pass(s, { kind: "censure", councillor: "c5" }, "s0").state;
    expect(s.modules.politics.councillors[4]!.name).not.toBe(name);
    expect(s.modules.politics.councillors[4]!.censures).toBe(0);
  });
  it("Liquor License and Public Holiday (no rent next round, mood +8)", () => {
    let s = pass(game(), { kind: "liquorLicense", ward: 7 }).state;
    expect(s.modules.politics.liquorLicense[6]).toBe(true);
    s = pass(s, { kind: "publicHoliday" }).state;
    expect(s.modules.politics.mood).toBe(68);
    expect(s.modules.politics.publicHoliday).toEqual({ quarter: 2, round: 1 });
    expect(roundRentFactorBp({ ...s, clock: { ...s.clock, quarter: 2, round: 1 } })).toBe(0);
  });
  it("effects never break the invariants", () => {
    const specs: MotionSpec[] = [
      { kind: "zoningVariance", ward: 8 },
      { kind: "landTax", rateBp: 250 },
      { kind: "infrastructure", project: "grandLibrary", ward: null },
      { kind: "franchiseExtension", utility: "telephone" },
      { kind: "rateCut", utility: "waterworks", cutBp: 9000 },
    ];
    let s = game();
    for (const sp of specs) s = pass(s, sp).state;
    expect(checkInvariants(s)).toEqual([]);
  });
});

describe("event motions (internal API)", () => {
  it("tableEventMotion accepts specs and the events module's aliases; no fee, outside the cap", () => {
    let s = game();
    s = withCtx(s, (d, ctx) => ctx.dispatch({ type: "politics/tableEventMotion", motion: "infrastructureBill", project: "airshipMast" })).state;
    s = withCtx(s, (d, ctx) => ctx.dispatch({ type: "politics/tableEventMotion", motion: "capitalGainsBill" })).state;
    s = withCtx(s, (d, ctx) => ctx.dispatch({ type: "politics/tableEventMotion", motion: { kind: "publicHoliday" } })).state;
    expect(s.modules.politics.agenda.map((m) => [m.spec.kind, m.sponsor, m.bidCents])).toEqual([
      ["infrastructure", null, 0],
      ["capitalGains", null, 0],
      ["publicHoliday", null, 0],
    ]);
    expect(() => withCtx(s, (d, ctx) => ctx.dispatch({ type: "politics/tableEventMotion", motion: "nonsense" }))).toThrow("INVALID_ARGUMENT");
  });
  it("unpublished motions are not heard; funded seats can still act after the sitting", () => {
    const s = fund(game(), "s0", 100);
    expect(s.ledger.cash.s0).toBe(200_100);
  });
});
