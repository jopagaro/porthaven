import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { auditBase, auditFine } from "../../../src/modules/politics/reputation";
import { disposition } from "../../../src/modules/politics/council";
import { aiAcceptanceMult, isNotorious, isPillar, reputationOf, reputationSpreadBp, scandalOf, scandalVisible, underInvestigation } from "../../../src/modules/politics";
import { listedCompanies, LISTED_COMPANIES, makeConfig, type GameState, type SeatId } from "../../../src/index";
import { act, game, pEngine, toDesk, toNextQuarter, withCtx } from "./helpers";
import { game3 } from "./mayoralty-helpers";

const dispatch = (s: GameState, a: Record<string, unknown>) => withCtx(s, (d, ctx) => ctx.dispatch(a as never));

describe("reputation (§12.1)", () => {
  it("starts at 50 (Harbour Rat 40); scandal 0", () => {
    const s = game({ seats: [{ kind: "human", name: "R", background: "harbourRat" }] });
    expect(reputationOf(s, "s0")).toBe(40);
    expect(reputationOf(s, "s1")).toBe(50);
    expect(scandalOf(s, "s1")).toBe(0);
  });
  it("is clamped to 0..100; Celebrated doubles gains; thresholds and effects", () => {
    let s = dispatch(game(), { type: "politics/adjustReputation", seat: "s0", delta: 80, reason: "t" }).state;
    expect(reputationOf(s, "s0")).toBe(100);
    s = dispatch(s, { type: "politics/adjustReputation", seat: "s0", delta: -200, reason: "t" }).state;
    expect(reputationOf(s, "s0")).toBe(0);
    expect(isNotorious(s, "s0")).toBe(true);
    s = dispatch(s, { type: "politics/commend", seat: "s0" }).state; // +5, scandal −10, Celebrated
    expect(reputationOf(s, "s0")).toBe(5);
    s = dispatch(s, { type: "politics/adjustReputation", seat: "s0", delta: 3, reason: "t" }).state;
    expect(reputationOf(s, "s0")).toBe(11);
    expect(aiAcceptanceMult(s, "s0")).toBeCloseTo(0.61, 12);
    s = dispatch(s, { type: "politics/adjustReputation", seat: "s1", delta: 36, reason: "t" }).state;
    expect(isPillar(s, "s1")).toBe(true);
    expect(reputationSpreadBp(s, "s1")).toBe(-50);
    expect(reputationSpreadBp(s, "s0")).toBe(100);
    expect(reputationSpreadBp(s, "s2")).toBe(0);
  });
  it("+1 per quarter with no missed payments; a missed payment is −3 and no +1", () => {
    let s = dispatch(game(), { type: "politics/reportMissedPayment", seat: "s1" }).state;
    expect(reputationOf(s, "s1")).toBe(47);
    s = toNextQuarter(s);
    expect(reputationOf(s, "s0")).toBe(51);
    expect(reputationOf(s, "s1")).toBe(47);
    s = toNextQuarter(s);
    expect(reputationOf(s, "s1")).toBe(48);
  });
  it("(Rep − 50)/10 feeds every disposition", () => {
    const s = game();
    const c = s.modules.politics.councillors[10]!;
    const d0 = disposition(s, c, "s2");
    const s2 = dispatch(s, { type: "politics/adjustReputation", seat: "s2", delta: 20, reason: "t" }).state;
    expect(disposition(s2, s2.modules.politics.councillors[10]!, "s2")).toBeCloseTo(d0 + 2, 9);
  });
});

describe("scandal (§12.2)", () => {
  it("Scandal-Prone adds 50% to every increase", () => {
    const s = game({ seats: [{ kind: "human", name: "S", vices: ["scandalProne"] }] });
    expect(scandalOf(dispatch(s, { type: "politics/adjustScandal", seat: "s0", delta: 10, reason: "t" }).state, "s0")).toBe(15);
    expect(scandalOf(dispatch(s, { type: "politics/adjustScandal", seat: "s1", delta: 10, reason: "t" }).state, "s1")).toBe(10);
  });
  it("25: Gazette story — visible, Reputation −5, Reformers −10", () => {
    const s = game({ seed: 3 });
    const reformers = s.modules.politics.councillors.filter((c) => c.traits.includes("reformer"));
    const { state, events } = dispatch(s, { type: "politics/adjustScandal", seat: "s0", delta: 25, reason: "t" });
    expect(scandalVisible(state, "s0")).toBe(true);
    expect(reputationOf(state, "s0")).toBe(45);
    for (const c of reformers) expect(state.modules.politics.councillors.find((x) => x.id === c.id)!.bonus.s0).toBe(-10_000);
    expect(events.some((e) => e.type === "politics/scandalThreshold" && e.threshold === 25)).toBe(true);
    expect(state.modules.politics.notices.some((n) => n.kind === "scandalStory")).toBe(true);
  });
  it("50: an Investigation is tabled automatically", () => {
    const s = dispatch(game(), { type: "politics/adjustScandal", seat: "s2", delta: 55, reason: "t" }).state;
    expect(s.modules.politics.agenda.map((m) => m.spec)).toEqual([{ kind: "investigation", target: "s2", stage: 1 }]);
    expect(s.modules.politics.agenda[0]!.sponsor).toBeNull();
  });
  it("75: audit — fine max(25% hidden flows, 10% net worth); margin and shorts suspended 2 quarters", () => {
    let s = dispatch(game(), { type: "politics/reportHiddenFlows", seat: "s1", cents: 1_000_000 }).state;
    expect(auditFine(s, "s1")).toBe(250_000); // 25% × ƒ10,000 > 10% × ƒ2,000
    const c0 = s.ledger.cash.s1!;
    const { state, events } = dispatch(s, { type: "politics/adjustScandal", seat: "s1", delta: 80, reason: "t" });
    expect(state.ledger.cash.s1).toBe(c0 - 250_000); // obligation: may go negative
    expect(state.modules.politics.seats.s1!.hiddenFlows).toBe(0);
    expect(state.modules.politics.seats.s1!.marginSuspendedUntil).toBe(3);
    expect(events.some((e) => e.type === "politics/audited")).toBe(true);
    expect(auditFine(game(), "s3", undefined, true)).toBe(20_000); // the Scandal-75 floor: 10% of ƒ2,000
    expect(auditFine(game(), "s3")).toBe(0); // any other audit of clean books
  });
  it("75: the Assessor's audit fines clean books 10% of net worth", () => {
    const s = game();
    const c0 = s.ledger.cash.s2!;
    const { state } = dispatch(s, { type: "politics/adjustScandal", seat: "s2", delta: 80, reason: "t" });
    expect(state.ledger.cash.s2).toBe(c0 - 20_000);
  });
  it("a save from rules edition 1 keeps the old floor on every audit, so it replays to its hash", () => {
    const s = game();
    (s.config as { rulesVersion?: number }).rulesVersion = 1;
    const c0 = s.ledger.cash.s2!;
    const { state } = dispatch(s, { type: "politics/audit", seat: "s2", reason: "court of chancery" });
    expect(state.ledger.cash.s2).toBe(c0 - 20_000);
  });
  it("other audits (Court square, Memo card, investigation) fine hidden flows only: clean books cost nothing", () => {
    const s = game();
    const c0 = s.ledger.cash.s2!;
    const clean = dispatch(s, { type: "politics/audit", seat: "s2", reason: "court of chancery" });
    expect(clean.state.ledger.cash.s2).toBe(c0);
    expect(clean.events.some((e) => e.type === "politics/audited" && e.fineCents === 0)).toBe(true);
    const hid = dispatch(s, { type: "politics/reportHiddenFlows", seat: "s2", cents: 40_000 }).state;
    const dirty = dispatch(hid, { type: "politics/audit", seat: "s2", reason: "memo card" });
    expect(dirty.state.ledger.cash.s2).toBe(c0 - 10_000); // 25% of ƒ400
  });
  it("100: indictment — boards, charters (4 quarters), Gaol 2 turns; scandal resets to 60", () => {
    const { state, events } = dispatch(game(), { type: "politics/adjustScandal", seat: "s3", delta: 100, reason: "t" });
    const sp = state.modules.politics.seats.s3!;
    expect(sp.scandal).toBe(60);
    expect(sp.boardBanUntil).toBe(5);
    expect(sp.chartersSuspendedUntil).toBe(5);
    expect(state.modules.politics.notices.find((n) => n.kind === "gaol")!.data).toEqual({ seat: "s3", turns: 2, reason: "indictment" });
    expect(events.filter((e) => e.type === "politics/scandalThreshold").map((e) => (e as { threshold: number }).threshold)).toEqual([25, 50, 75, 100]);
  });
  it("decays −2 a quarter (−3 under a Reformer Mayor)", () => {
    let s = dispatch(game({ seed: 2 }), { type: "politics/adjustScandal", seat: "s0", delta: 10, reason: "t" }).state;
    const mayor = s.modules.politics.councillors.find((c) => c.id === s.modules.politics.mayor)!;
    const reformer = mayor.traits.includes("reformer");
    s = toNextQuarter(s);
    // A new Mayor is not elected until Q4, so the decay rule is the starting Mayor's.
    expect(scandalOf(s, "s0")).toBe(reformer ? 7 : 8);
  });
  it("meters stay in range under any sequence of adjustments (fast-check)", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.constantFrom<SeatId>("s0", "s1", "s2", "s3"), fc.integer({ min: -60, max: 60 }), fc.boolean()), { maxLength: 25 }), (ops) => {
        let s = game();
        for (const [seat, delta, isRep] of ops)
          s = dispatch(s, { type: isRep ? "politics/adjustReputation" : "politics/adjustScandal", seat, delta, reason: "fc" }).state;
        for (const seat of ["s0", "s1", "s2", "s3"] as SeatId[]) {
          expect(reputationOf(s, seat)).toBeGreaterThanOrEqual(0);
          expect(reputationOf(s, seat)).toBeLessThanOrEqual(100);
          expect(scandalOf(s, seat)).toBeGreaterThanOrEqual(0);
          expect(scandalOf(s, seat)).toBeLessThanOrEqual(100);
        }
      }),
      { numRuns: 40 },
    );
  });
});

describe("bribery (§9.8)", () => {
  it("+1 vote point per ƒ50 (×2 Corrupt); scandal +5, or +15 for a Reformer, who may report it", () => {
    let s = toDesk(game({ seed: 17 }), "s0");
    s = act(s, { type: "politics/table", seat: "s0", motion: { kind: "publicHoliday" } });
    const id = s.modules.politics.agenda[0]!.id;
    const cs = s.modules.politics.councillors;
    const nonReformer = cs.find((c) => !c.traits.includes("reformer"))!;
    const s1 = act(s, { type: "politics/bribe", seat: "s0", councillor: nonReformer.id, motion: id, side: 1, cents: 10_000 });
    expect(scandalOf(s1, "s0")).toBe(5);
    expect(s1.modules.politics.agenda[0]!.bribes).toEqual([{ seat: "s0", councillor: nonReformer.id, side: 1, cents: 10_000 }]);
    expect(s1.modules.politics.bribeLog).toHaveLength(1);
    const reformer = cs.find((c) => c.traits.includes("reformer"));
    if (reformer) {
      const s2 = act(s, { type: "politics/bribe", seat: "s0", councillor: reformer.id, motion: id, side: 1, cents: 10_000 });
      const reported = s2.modules.politics.agenda[0]!.bribes.length === 0;
      expect(scandalOf(s2, "s0")).toBe(reported ? 25 : 15);
    }
  });
  it("Gazette exposes a councillor: resignation, by-election next sitting, bribers +10 scandal", () => {
    let s = toDesk(game({ seed: 17 }), "s0");
    s = act(s, { type: "politics/table", seat: "s0", motion: { kind: "publicHoliday" } });
    const id = s.modules.politics.agenda[0]!.id;
    const target = s.modules.politics.councillors.find((c) => !c.traits.includes("reformer"))!;
    s = act(s, { type: "politics/bribe", seat: "s0", councillor: target.id, motion: id, side: 1, cents: 5_000 });
    s = dispatch(s, { type: "politics/exposeCouncillor", councillor: target.id }).state;
    expect(scandalOf(s, "s0")).toBe(15);
    expect(s.modules.politics.councillors.find((c) => c.id === target.id)!.vacant).toBe(true);
    s = toNextQuarter(s);
    const c = s.modules.politics.councillors.find((x) => x.id === target.id)!;
    expect(c.vacant).toBe(false);
    expect(c.name).not.toBe(target.name);
  });
});

describe("Under Investigation, pardons, flags", () => {
  it("Under Investigation: −10 disposition from every councillor", () => {
    const s = game();
    const c = s.modules.politics.councillors[9]!;
    const d0 = disposition(s, c, "s1");
    s.modules.politics.seats.s1!.investigatedUntil = 3;
    expect(underInvestigation(s, "s1")).toBe(true);
    expect(disposition(s, c, "s1")).toBeCloseTo(d0 - 10, 9);
  });
  it("Mayor's pardon: needs the Mayor at +30 (+20 for a Pillar), once a year; costs 20 influence and scandal +5", () => {
    let s = game();
    const mayorId = s.modules.politics.mayor!;
    expect(() => dispatch(s, { type: "politics/chargePardon", seat: "s0" })).toThrow("POLITICS_NO_PARDON");
    s.modules.politics.councillors.find((c) => c.id === mayorId)!.bonus.s0 = 35_000;
    s = dispatch(s, { type: "politics/chargePardon", seat: "s0" }).state;
    expect(scandalOf(s, "s0")).toBe(5);
    expect(s.modules.politics.councillors.find((c) => c.id === mayorId)!.bonus.s0).toBe(15_000);
    s.modules.politics.councillors.find((c) => c.id === mayorId)!.bonus.s0 = 60_000;
    expect(() => dispatch(s, { type: "politics/chargePardon", seat: "s0" })).toThrow("one pardon per year");
  });
  it("requestPardon is only offered in the Gaol (events state)", () => {
    const s = toDesk(game(), "s0");
    expect(() => withCtx(s, () => undefined)).not.toThrow();
    expect(() => act(s, { type: "politics/requestPardon", seat: "s0" })).toThrow("POLITICS_NOT_IN_GAOL");
  });
});

describe("the audit base values shares at the edition's own listings (review #14)", () => {
  it("edition 3: 100-share town companies at their listing price; edition 2 unchanged", () => {
    const s3 = game3({ seed: 3 });
    const s2 = pEngine.newGame(makeConfig({ seatCount: 4, seed: 3, rulesVersion: 2 }));
    for (const s of [s3, s2]) {
      const base = auditBase(s, "s1");
      s.shares.holdings.s1 = { ...(s.shares.holdings.s1 ?? {}), PTC: (s.shares.holdings.s1?.PTC ?? 0) + 10 };
      const ptc = listedCompanies(s.config).find((c) => c.ticker === "PTC")!;
      expect(auditBase(s, "s1") - base).toBe(10 * ptc.listingPrice);
    }
    expect(listedCompanies(s3.config).find((c) => c.ticker === "PTC")!.listingPrice).not.toBe(LISTED_COMPANIES.find((c) => c.ticker === "PTC")!.listingPrice);
    expect(listedCompanies(s2.config)).toBe(LISTED_COMPANIES);
  });
});
