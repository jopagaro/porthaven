/**
 * Rules edition 3 (docs/MAYORALTY.md §2.7 as changed by §4.3): the chairs' levers. One lever per
 * company per quarter, the chair (more than half the shares) only, on his own turn, public.
 */
import { describe, expect, it } from "vitest";
import { makeConfig, type GameState } from "../../../src/index";
import { electionScores, leverEarnings, politicsDocket, wardOutageFactorBp } from "../../../src/modules/politics";
import { councillorViews } from "../../../src/modules/politics/council";
import { rollDeferredUpkeep, underwritePassed } from "../../../src/modules/politics/levers";
import { quarterPnl } from "../../../src/modules/bourse/company";
import { act, advance, fund, pEngine, toDesk, withCtx } from "./helpers";
import { game3, problem } from "./mayoralty-helpers";
import { bonusOf, charter, fullAdvance, fullEngine, fullGame, makeChair } from "./edition3-politics-helpers";

function at(s: GameState, quarter: number): GameState {
  return advance(s, (x) => x.clock.quarter >= quarter && x.turn.phase === "desk" && x.turn.active === "s1");
}

describe("the chairs' levers: who, when, how often", () => {
  it("is not an action under edition 2", () => {
    let s = makeChair(pEngine.newGame(makeConfig({ seatCount: 4, seed: 7, rulesVersion: 2 })), "s1", "PTC");
    s = toDesk(s, "s1");
    expect(problem(s, { type: "politics/lever", seat: "s1", ticker: "PTC", lever: "freeFares" })).toMatch(/unknown politics action politics\/lever/);
  });

  it("only the chair, on his own turn, once a quarter per company; public", () => {
    let s = toDesk(game3(), "s1");
    expect(problem(s, { type: "politics/lever", seat: "s1", ticker: "PTC", lever: "freeFares" })).toMatch(/only the chair of PTC/);
    s = makeChair(s, "s1", "PTC");
    expect(problem(s, { type: "politics/lever", seat: "s2", ticker: "PTC", lever: "freeFares" })).toMatch(/turn/);
    expect(problem(s, { type: "politics/lever", seat: "s1", ticker: "PTC", lever: "lockOut" })).toMatch(/has no lever/);
    const mood = s.modules.politics.mood;
    const r = pEngine.apply(s, { type: "politics/lever", seat: "s1", ticker: "PTC", lever: "freeFares" });
    s = r.state;
    expect(s.modules.politics.mood).toBe(mood + 2);
    expect(r.events.some((e) => e.type === "politics/leverPulled")).toBe(true);
    // Populists +5 toward the chair, nobody else.
    const b = bonusOf(s, "s1");
    for (const c of s.modules.politics.councillors) expect(b[c.id]).toBe(c.traits.includes("populist") ? 5 : 0);
    expect(problem(s, { type: "politics/lever", seat: "s1", ticker: "PTC", lever: "freeFares" })).toMatch(/already used this quarter/);
    expect(leverEarnings(s, "PTC").noFares).toBe(true);
    expect(s.modules.politics.race!.levers!.log.at(-1)).toMatchObject({ ticker: "PTC", lever: "freeFares", seat: "s1" });
  });

  it("the Gazette's lever and its editorial share one use a quarter", () => {
    let s = toDesk(game3({ seed: 9 }), "s1");
    s = makeChair(s, "s1", "PGZ");
    s = fund(s, "s1", 20_000);
    s = act(s, { type: "politics/table", seat: "s1", motion: { kind: "landTax", rateBp: 125 } });
    const m = s.modules.politics.agenda.at(-1)!.id;
    s = act(s, { type: "politics/editorial", seat: "s1", motion: m, slant: 1 });
    s.modules.politics.seats.s2!.scandal = 30;
    expect(problem(s, { type: "politics/lever", seat: "s1", ticker: "PGZ", lever: "story", target: "s2" })).toMatch(/already used this quarter/);
  });
});

describe("PGZ: endorse, story", () => {
  it("endorses only himself, in an election quarter, if he held the chair when the quarter began", () => {
    let s = makeChair(game3({ seed: 5 }), "s1", "PGZ");
    s = toDesk(s, "s1");
    expect(problem(s, { type: "politics/lever", seat: "s1", ticker: "PGZ", lever: "endorse" })).toMatch(/no election of a Mayor/);
    s = at(s, 4);
    expect(s.clock.quarterOfYear).toBe(4);
    // Q4 is the council's own election: no player stands, so none may be endorsed.
    expect(problem(s, { type: "politics/lever", seat: "s1", ticker: "PGZ", lever: "endorse" })).toMatch(/not standing/);
    s = at(s, 8);
    expect(s.clock.quarterOfYear).toBe(4);
    expect(s.modules.politics.race!.snapshot!.pgzChair).toBe("s1");
    // A chair who bought in during the quarter may not.
    s.modules.politics.race!.snapshot!.pgzChair = "s2";
    expect(problem(s, { type: "politics/lever", seat: "s1", ticker: "PGZ", lever: "endorse" })).toMatch(/held the Gazette when the quarter began/);
    s.modules.politics.race!.snapshot!.pgzChair = "s1";
    // The endorsement names one at-large councillor: a ward councillor, or none, is refused.
    const ward = s.modules.politics.councillors.find((c) => c.ward !== null)!;
    expect(problem(s, { type: "politics/lever", seat: "s1", ticker: "PGZ", lever: "endorse", councillor: ward.id })).toMatch(/at-large/);
    expect(problem(s, { type: "politics/lever", seat: "s1", ticker: "PGZ", lever: "endorse" })).toMatch(/at-large/);
    const lines = politicsDocket(s, "s1").filter((d) => (d.action as { lever?: string }).lever === "endorse");
    expect(lines.length).toBe(s.modules.politics.councillors.filter((c) => !c.vacant && c.ward === null).length);
    const pick = s.modules.politics.councillors.find((c) => c.ward === null && !c.vacant)!;
    s = act(s, { type: "politics/lever", seat: "s1", ticker: "PGZ", lever: "endorse", councillor: pick.id });
    expect(s.modules.politics.race!.endorse).toEqual({ seat: "s1", quarter: 8, councillor: pick.id });
    for (const l of electionScores(s, "s1")) expect(l.endorsement).toBe(l.councillor === pick.id ? 5 : 0);
  });

  it("prints a story on a rival whose scandal is public: Reputation −5, once per rival per 4 quarters", () => {
    let s = makeChair(toDesk(game3({ seed: 6 }), "s1"), "s1", "PGZ");
    s.modules.politics.seats.s2!.scandal = 20;
    expect(problem(s, { type: "politics/lever", seat: "s1", ticker: "PGZ", lever: "story", target: "s2" })).toMatch(/not public/);
    expect(politicsDocket(s, "s1").some((d) => (d.action as { lever?: string }).lever === "story")).toBe(false);
    s.modules.politics.seats.s2!.scandal = 25;
    const rep = s.modules.politics.seats.s2!.reputation;
    s = act(s, { type: "politics/lever", seat: "s1", ticker: "PGZ", lever: "story", target: "s2" });
    expect(s.modules.politics.seats.s2!.reputation).toBe(rep - 5);
    s = at(s, s.clock.quarter + 1);
    s.modules.politics.seats.s2!.scandal = 40;
    expect(problem(s, { type: "politics/lever", seat: "s1", ticker: "PGZ", lever: "story", target: "s2" })).toMatch(/every 4 quarters/);
  });
});

describe("PWW / GLC: deferred upkeep", () => {
  it("30% chance of an outage in the ward at the quarter-end: mood −5, the ward's rent −30% a round, the chair's Reputation −3", () => {
    let outages = 0;
    const n = 40;
    for (let seed = 1; seed <= n; seed++) {
      let s = makeChair(toDesk(game3({ seed }), "s1"), "s1", "GLC");
      s = act(s, { type: "politics/lever", seat: "s1", ticker: "GLC", lever: "deferUpkeep", ward: 3 });
      const mood = s.modules.politics.mood;
      const rep = s.modules.politics.seats.s1!.reputation;
      const { state, events } = withCtx(s, (d, ctx) => rollDeferredUpkeep(d, ctx));
      const roll = events.find((e) => e.type === "politics/wardOutage") as unknown as { outage: boolean };
      expect(roll).toBeDefined();
      if (roll.outage) {
        outages++;
        expect(state.modules.politics.mood).toBe(mood - 5);
        expect(state.modules.politics.seats.s1!.reputation).toBe(rep - 3);
        const wo = state.modules.politics.race!.levers!.wardOutage!;
        expect(wo.ward).toBe(3);
        const next = { ...state, clock: { ...state.clock, quarter: wo.quarter, round: wo.round } };
        expect(wardOutageFactorBp(next, 3)).toBe(7000);
        expect(wardOutageFactorBp(next, 4)).toBe(10000);
      } else {
        expect(state.modules.politics.mood).toBe(mood);
        expect(state.modules.politics.race!.levers!.wardOutage).toBeNull();
      }
      expect(state.modules.politics.race!.levers!.deferred.gasLight).toBeUndefined();
    }
    expect(outages).toBeGreaterThan(3);
    expect(outages).toBeLessThan(25);
  });

  it("the operating company's chair may petition a rate case (edition 3 only)", () => {
    let s = makeChair(toDesk(game3(), "s1"), "s1", "PWW");
    s = fund(s, "s1", 20_000);
    const rc = { type: "politics/table" as const, seat: "s1" as const, motion: { kind: "rateCase" as const, utility: "waterworks" as const, changeBp: 1000 } };
    expect(problem(s, rc)).toBeNull();
    let s2 = makeChair(toDesk(pEngine.newGame(makeConfig({ seatCount: 4, seed: 7, rulesVersion: 2 })), "s1"), "s1", "PWW");
    s2 = fund(s2, "s1", 20_000);
    expect(problem(s2, rc)).toMatch(/only the franchise holder/);
  });
});

describe("FSI / HSL: lock out, settle", () => {
  it("lock-out: 50% the men strike (the company earns nothing that quarter); mood −3; Developers +3", () => {
    let struck = 0;
    for (let seed = 1; seed <= 30; seed++) {
      let s = makeChair(toDesk(game3({ seed }), "s1"), "s1", "FSI");
      const mood = s.modules.politics.mood;
      s = act(s, { type: "politics/lever", seat: "s1", ticker: "FSI", lever: "lockOut" });
      expect(s.modules.politics.mood).toBe(mood - 3);
      const b = bonusOf(s, "s1");
      for (const c of s.modules.politics.councillors) expect(b[c.id]).toBe(c.traits.includes("developer") ? 3 : 0);
      const rec = s.modules.politics.race!.levers!.log.at(-1)!;
      expect(rec.outcome === "struck").toBe(leverEarnings(s, "FSI").struck);
      if (rec.outcome === "struck") struck++;
    }
    expect(struck).toBeGreaterThan(5);
    expect(struck).toBeLessThan(25);
  });

  it("settle the tenants' strike in the company's ward for ƒ100 of its cash: ends now; mood +3; Reputation +2; Populists +5", () => {
    let s = fullGame({ seed: 12 });
    s = fullAdvance(s, (x) => x.turn.active === "s1" && x.turn.phase === "desk");
    s = makeChair(s, "s1", "FSI");
    expect(problem2(s, { type: "politics/lever", seat: "s1", ticker: "FSI", lever: "settleStrike" })).toMatch(/no tenants' strike in Foundry Quarter/);
    const abs = (s.clock.quarter - 1) * s.clock.roundsPerQuarter + s.clock.round;
    s.modules.events.strikes.push({ ward: 4, startedRound: abs, untilRound: abs + 6, untilTurn: null, cause: "tenants", strikebreakersTried: false });
    const cash = s.ledger.cash.FSI!;
    const mood = s.modules.politics.mood;
    const rep = s.modules.politics.seats.s1!.reputation;
    s = fullEngine.apply(s, { type: "politics/lever", seat: "s1", ticker: "FSI", lever: "settleStrike" }).state;
    expect(s.modules.events.strikes.some((x) => x.ward === 4)).toBe(false);
    expect(s.ledger.cash.FSI).toBe(cash - 10_000);
    expect(s.modules.politics.mood).toBe(Math.min(100, mood + 3));
    expect(s.modules.politics.seats.s1!.reputation).toBe(rep + 2);
    const b = bonusOf(s, "s1");
    for (const c of s.modules.politics.councillors) if (c.traits.includes("populist")) expect(b[c.id]).toBeGreaterThanOrEqual(5);
  });

  it("free fares: mood +2 and Populists +5 toward the chair, once a quarter", () => {
    let s = makeChair(toDesk(game3({ seed: 6 }), "s1"), "s1", "PTC");
    s.modules.politics.mood = 50;
    const before = bonusOf(s, "s1");
    const r = pEngine.apply(s, { type: "politics/lever", seat: "s1", ticker: "PTC", lever: "freeFares" });
    s = r.state;
    expect(s.modules.politics.mood).toBe(52);
    const b = bonusOf(s, "s1");
    for (const c of s.modules.politics.councillors) expect(b[c.id]! - before[c.id]!).toBe(c.traits.includes("populist") ? 5 : 0);
    expect(s.modules.politics.race!.levers!.freeFares).toBe(s.clock.quarter);
    expect(leverEarnings(s, "PTC").noFares).toBe(true);
    expect(r.events.some((e) => e.type === "politics/leverPulled")).toBe(true);
    expect(problem(s, { type: "politics/lever", seat: "s1", ticker: "PTC", lever: "freeFares" })).toMatch(/already used this quarter/);
  });

  it("company earnings: free fares take PTC's fares; a struck company earns nothing", () => {
    let s = fullGame({ seed: 13 });
    s = fullAdvance(s, (x) => x.turn.active === "s1" && x.turn.phase === "desk");
    const before = quarterPnl(s, "PTC");
    expect(before.revenueCash).toBeGreaterThan(0);
    s = makeChair(s, "s1", "PTC");
    s = fullEngine.apply(s, { type: "politics/lever", seat: "s1", ticker: "PTC", lever: "freeFares" }).state;
    expect(quarterPnl(s, "PTC").revenueCash).toBeLessThan(before.revenueCash);
    s.modules.politics.race!.levers!.struck.HSL = s.clock.quarter;
    const h = quarterPnl(s, "HSL");
    expect(h.revenueCash).toBe(0);
    expect(h.costs).toBe(0);
    expect(h.ebt).toBe(-h.interest);
  });
});

function problem2(s: GameState, a: Parameters<typeof fullEngine.apply>[1]): string | null {
  try {
    fullEngine.apply(s, a);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

describe("MBP: underwriting", () => {
  it("+2 from Machine and Developer councillors on the bill; if it passes, 2% of the spend and Machine +5", () => {
    let s = makeChair(toDesk(game3({ seed: 4 }), "s1"), "s1", "MBP");
    s = fund(s, "s1", 20_000);
    s = act(s, { type: "politics/table", seat: "s1", motion: { kind: "infrastructure", project: "grandLibrary", ward: null } });
    const m = s.modules.politics.agenda.at(-1)!;
    const mu0 = councillorViews(s, m).map((v) => v.mu);
    s = act(s, { type: "politics/lever", seat: "s1", ticker: "MBP", lever: "underwrite", motion: m.id });
    const views = councillorViews(s, s.modules.politics.agenda.at(-1)!);
    s.modules.politics.councillors.forEach((c, i) => {
      const lift = c.traits.includes("machine") || c.traits.includes("developer") ? 2 : 0;
      if (!c.vacant && views[i]!.forced === null) expect(views[i]!.mu - mu0[i]!).toBeCloseTo(lift, 9);
    });
    const { state, events } = withCtx(s, (d, ctx) => underwritePassed(d, ctx, d.modules.politics.agenda.at(-1)!));
    const fee = events.find((e) => e.type === "politics/underwritingFee") as unknown as { cents: number };
    expect(fee.cents).toBe(4000); // 2% of ƒ2,000
    expect(state.ledger.cash.EXCHEQUER).toBe(s.ledger.cash.EXCHEQUER! - 4000);
    const next = { ...state, clock: { ...state.clock, quarter: state.clock.quarter + 1 } };
    expect(leverEarnings(next, "MBP").feeCents).toBe(4000);
    const b = bonusOf(state, "s1");
    for (const c of state.modules.politics.councillors) if (c.traits.includes("machine")) expect(b[c.id]).toBe(5);
  });
});

describe("CHR: the Crown Club", () => {
  it("one at-large councillor +7 toward the chair at this quarter's election", () => {
    let s = makeChair(toDesk(game3({ seed: 3 }), "s1"), "s1", "CHR");
    const ward = s.modules.politics.councillors.find((c) => c.ward !== null)!;
    expect(problem(s, { type: "politics/lever", seat: "s1", ticker: "CHR", lever: "crownClub", councillor: ward.id })).toMatch(/at-large/);
    const atLarge = s.modules.politics.councillors.find((c) => c.ward === null)!;
    s = act(s, { type: "politics/lever", seat: "s1", ticker: "CHR", lever: "crownClub", councillor: atLarge.id });
    for (const l of electionScores(s, "s1")) expect(l.club).toBe(l.councillor === atLarge.id ? 7 : 0);
  });

  it("the Docket lists a chair's levers with their terms, and nobody else's", () => {
    const s = makeChair(toDesk(game3({ seed: 3 }), "s1"), "s1", "PTC");
    const lines = politicsDocket(s, "s1").filter((d) => d.action.type === "politics/lever");
    expect(lines.map((d) => d.label)).toEqual(["Free fares on the trams this quarter"]);
    expect(lines[0]!.hint).toBe("PTC takes no fares this quarter; mood +2; Populist councillors +5 toward you");
    expect(politicsDocket(s, "s2").some((d) => d.action.type === "politics/lever")).toBe(false);
    void charter;
  });
});
