import { describe, expect, it } from "vitest";
import { applyAs } from "../../helpers/turn";
import type { GameEvent } from "../../../src/index";
import { burdenMillis, disasterChanceBp, firePremium, rentGuaranteePremium, strikeChanceBp, tipTruthBp } from "../../../src/modules/events";
import { eligibleDisasters, rollBreakIns, rollStrikes, updateCrime } from "../../../src/modules/events/logic";
import {
  crimeOf,
  crimeRentMultBp,
  effectiveRentPolicy,
  eventRentMultBp,
  fineMultiplierBp,
  hasInsurance,
  isGrievingPublic,
  isWardOnStrike,
  rentPolicyLock,
  tipsOf,
  tramFeesSuspended,
} from "../../../src/modules/events/queries";
import { E, cash, ev, game, give, internal, land, own, quarterEnded, setup, withCtx, type GameState } from "./helpers";

const ofType = <T extends GameEvent["type"]>(evs: GameEvent[], t: T) => evs.filter((e) => e.type === t) as Extract<GameEvent, { type: T }>[];

describe("taxes on the board (§3.5)", () => {
  it("Assessor: pending choice; flat ƒ150", () => {
    const s = land(game(), "s0", 4).state;
    expect(s.pending.map((p) => p.kind)).toEqual(["assessor"]);
    const items = E.docket(s, "s0").filter((i) => i.action.type === "events/assessorChoice");
    expect(items.map((i) => i.cost)).toEqual([15000, 16000]);
    const r = E.apply(s, { type: "events/assessorChoice", seat: "s0", choice: "flat" });
    expect(cash(r.state, "s0")).toBe(200000 - 15000);
    expect(r.state.pending).toHaveLength(0);
    expect(() => E.apply(r.state, { type: "events/assessorChoice", seat: "s0", choice: "flat" })).toThrow(/not waiting/);
  });

  it("Assessor: 8% of net worth (ƒ2,000 → ƒ160); +25% penalty when hidden handshake money exists", () => {
    const s = land(game(), "s0", 4).state;
    expect(cash(E.apply(s, { type: "events/assessorChoice", seat: "s0", choice: "percent" }).state, "s0")).toBe(200000 - 16000);
    const hidden = setup(s, (d) => ((d.modules as unknown as Record<string, unknown>).contracts = { undeclaredFlows: { s0: 5000 } }));
    const r = E.apply(hidden, { type: "events/assessorChoice", seat: "s0", choice: "percent" });
    expect(ofType(r.events, "events/taxCharged")[0]).toMatchObject({ cents: 16000, penalty: 4000 });
    expect(cash(r.state, "s0")).toBe(200000 - 20000);
  });

  it("Assessor: deeds count toward net worth; a standing instruction skips the question", () => {
    const s = setup(game(), (d) => {
      own(d, "s0", 39, 2); // ƒ370 list
      d.lots[39]!.buildSpend = 40000;
      d.modules.events.seats.s0!.assessorPreference = "percent";
    });
    const r = land(s, "s0", 4);
    expect(r.state.pending).toHaveLength(0);
    // (2000 + 370 + 400) × 8% = 221.60
    expect(cash(r.state, "s0")).toBe(200000 - 22160);
  });

  it("Luxury Levy: ƒ100 + ƒ25 per Tower", () => {
    const s = setup(game(), (d) => {
      own(d, "s1", 37, 4);
      own(d, "s1", 39, 4);
      own(d, "s1", 34, 3);
    });
    const r = land(s, "s1", 38);
    expect(cash(r.state, "s1")).toBe(200000 - 15000);
    expect(r.state.ledger.quarterFlows["events:luxuryLevy"]).toBe(15000);
  });
});

describe("insurance (§11.5)", () => {
  it("premiums: Fire 1% of building value × (1 + crime/10); Rent Guarantee 3% of expected ward rent; flat seat policies", () => {
    const s = setup(game(), (d) => {
      own(d, "s0", 1, 2); // Wharf Row Tenement: 2 × ƒ50 = ƒ100 building, Docks crime 6
      own(d, "s0", 39, 4); // Sovereign Parade Tower: 4 × ƒ200, crime 1
    });
    expect(firePremium(s, 1)).toBe(160); // ƒ100 × 1% × 1.6
    expect(firePremium(s, 39)).toBe(880); // ƒ800 × 1% × 1.1
    // Wharf Row tenement rent ƒ60 × (1 − 0.12) × 16 × 3 / (40 × 4) = ƒ15.84 a quarter → 3% = 47.52¢ → ƒ1 minimum
    expect(rentGuaranteePremium(s, "s0", 1)).toBe(100);
    // Sovereign Parade tower ƒ37 × 80 = ƒ2,960 × 0.98 × 0.3 = ƒ870.24 → 3% = ƒ26.11
    expect(rentGuaranteePremium(s, "s0", 8)).toBe(2611);
    const lines = E.docket(s, "s0").filter((l) => l.action.type === "events/buyInsurance");
    expect(lines.find((l) => l.label.includes("Mutual Aid"))!.cost).toBe(2000);
    expect(lines.find((l) => l.label.includes("Directors"))!.cost).toBe(5000);
  });

  it("buying charges the first premium; renewal each quarter; lapses when unaffordable or uninsurable", () => {
    let s = setup(game(), (d) => own(d, "s0", 39, 4));
    s = E.apply(s, { type: "events/buyInsurance", seat: "s0", policy: "fire", target: 39 }).state;
    expect(cash(s, "s0")).toBe(200000 - 880);
    expect(() => E.apply(s, { type: "events/buyInsurance", seat: "s0", policy: "fire", target: 39 })).toThrow(/Already insured/);
    expect(() => applyAs(E, s, { type: "events/buyInsurance", seat: "s1", policy: "fire", target: 39 })).toThrow(/do not hold/);
    expect(() => E.apply(s, { type: "events/buyInsurance", seat: "s0", policy: "fire", target: 37 })).toThrow();
    s = E.apply(s, { type: "events/buyInsurance", seat: "s0", policy: "directorsOfficers", target: null }).state;
    expect(fineMultiplierBp(s, "s0")).toBe(5000);
    expect(fineMultiplierBp(s, "s1")).toBe(10000);
    s = setup(s, (d) => Object.values(d.modules.events.seats).forEach((x) => (x!.assessorPreference = "flat")));
    s = quarterEnded(s);
    expect(ev(s).policies.every((p) => p.paidThroughQuarter === 2)).toBe(true);
    // Lose the building: the fire policy lapses at the next renewal.
    s = setup(s, (d) => (d.lots[39]!.level = 0));
    s = quarterEnded(s);
    expect(hasInsurance(s, "s0", "fire", 39)).toBe(false);
    expect(hasInsurance(s, "s0", "directorsOfficers")).toBe(true);
    const id = ev(s).policies[0]!.id;
    s = E.apply(s, { type: "events/cancelInsurance", seat: "s0", policyId: id }).state;
    expect(ev(s).policies).toHaveLength(0);
  });

  it("claims: Fire pays 80% of rebuild cost; arson reported to police pays nothing", () => {
    let s = setup(game(), (d) => own(d, "s0", 39, 4));
    s = E.apply(s, { type: "events/buyInsurance", seat: "s0", policy: "fire", target: 39 }).state;
    // Arson needs a policy from an earlier quarter (no cover bought for a visible rung).
    s = setup(s, (d) => (d.modules.events.policies[0]!.startedQuarter -= 1));
    const c = cash(s, "s0");
    const quiet = internal(s, { type: "events/insuranceClaim", seat: "s0", square: 39, levelsLost: 2, cause: "arson", complained: false }).state;
    expect(cash(quiet, "s0") - c).toBe(32000); // 2 × ƒ200 × 80%
    const loud = internal(s, { type: "events/insuranceClaim", seat: "s0", square: 39, levelsLost: 2, cause: "arson", complained: true }).state;
    expect(cash(loud, "s0")).toBe(c);
  });

  it("Rent Guarantee pays half the rent lost to a strike", () => {
    let s = setup(game(), (d) => own(d, "s0", 1, 1));
    s = E.apply(s, { type: "events/buyInsurance", seat: "s0", policy: "rentGuarantee", target: 1 }).state;
    const c = cash(s, "s0");
    s = internal(s, { type: "events/rentLost", seat: "s0", ward: 1, cents: 3001, cause: "strike" }).state;
    expect(cash(s, "s0") - c).toBe(1500); // half-even of 1500.5
    const other = internal(s, { type: "events/rentLost", seat: "s0", ward: 2, cents: 3000, cause: "strike" }).state;
    expect(cash(other, "s0")).toBe(cash(s, "s0"));
  });
});

describe("crime (§11.4)", () => {
  it("starts at Docks 6, Tannery 5, Old Market 4, Foundry 5, Canal 4, University 2, Embassy 1, Crown 1; rent × (1 − 2% × crime)", () => {
    const s = game();
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((w) => crimeOf(s, w))).toEqual([6, 5, 4, 5, 4, 2, 1, 1]);
    expect(crimeRentMultBp(s, 1)).toBe(8800);
    expect(crimeRentMultBp(s, 8)).toBe(9800);
  });

  it("quarterly update: blight +1, bust +1, Harbourmaster rung +1, −1 per Tower built, gentrified −1, police ±1, clamped 0..10", () => {
    let s = internal(game(), {
      type: "events/setInputs",
      inputs: { blightedWards: [1, 2], gentrifiedWards: [7], harbourmasterWards: [1], cyclePhase: "bust", policeBudgetCrimeDelta: -1 },
    }).state;
    s = setup(s, (d) => {
      own(d, "s0", 6, 4);
      own(d, "s0", 8, 4);
      d.modules.events.crime[7] = 0;
    });
    const r = withCtx(s, (d, ctx) => updateCrime(d, ctx)).state;
    // Docks 6 +1 blight +1 bust +1 HM −1 police = 8; Tannery 5 +1 +1 −2 towers −1 = 4;
    // Old Market 4 +1 −1 = 4; Embassy 1 +1 −1 gentrified −1 = 0; Crown 0 +1 −1 = 0.
    expect(ev(r).crime).toEqual([8, 4, 4, 5, 4, 2, 0, 0]);
    // Towers already counted are not "built" again next quarter.
    const r2 = withCtx(r, (d, ctx) => updateCrime(d, ctx)).state;
    expect(ev(r2).crime[1]).toBe(5);
    const hot = internal(game(), { type: "events/adjustCrime", ward: 1, delta: 9 }).state;
    expect(crimeOf(hot, 1)).toBe(10);
  });

  it("break-ins: crime × 2% per street per quarter; one round's rent lost; Rent Guarantee pays half; police payoff halves the odds", () => {
    let s = setup(game(77), (d) => {
      for (const sq of [1, 3]) own(d, "s0", sq, 4);
      d.modules.events.crime = [10, 5, 4, 5, 4, 2, 1, 1];
    });
    let hits = 0;
    let trials = 0;
    for (let i = 0; i < 200; i++) {
      const r = withCtx(s, (d, ctx) => rollBreakIns(d, ctx));
      const b = (r.events as GameEvent[]).filter((e) => e.type === "events/breakIn") as Extract<GameEvent, { type: "events/breakIn" }>[];
      hits += b.length;
      trials += 2;
      for (const x of b) expect(x.lost).toBeGreaterThan(0);
      s = setup(s, (d) => (d.rng.events = r.state.rng.events!));
    }
    expect(hits / trials).toBeGreaterThan(0.12);
    expect(hits / trials).toBeLessThan(0.28);
    s = internal(s, { type: "events/policePayoff", seat: "s0", throughQuarter: 1 }).state;
    hits = 0;
    for (let i = 0; i < 200; i++) {
      const r = withCtx(s, (d, ctx) => rollBreakIns(d, ctx));
      hits += (r.events as GameEvent[]).filter((e) => e.type === "events/breakIn").length;
      s = setup(s, (d) => (d.rng.events = r.state.rng.events!));
    }
    expect(hits / 400).toBeLessThan(0.16);
  });
});

describe("tenant strikes (§11.2)", () => {
  const chartered = () =>
    setup(game(), (d) => {
      own(d, "s1", 1, 1);
      own(d, "s1", 3, 1);
    });

  it("burden and chance: Fair/Expansion 0; Gouging/Expansion 24%; Firm/Boom 12.55%; outage +25%", () => {
    let s = chartered();
    expect(burdenMillis(s, 1)).toBe(1000);
    expect(strikeChanceBp(s, 1)).toBe(0);
    s = internal(s, { type: "events/setInputs", inputs: { rentPolicy: { "1": "gouging" } } }).state;
    expect(strikeChanceBp(s, 1)).toBe(2400);
    s = internal(s, { type: "events/setInputs", inputs: { rentPolicy: { "1": "firm" }, cyclePhase: "boom" } }).state;
    expect(strikeChanceBp(s, 1)).toBe(1255);
    s = internal(s, { type: "events/reportOutage", ward: 1 }).state;
    expect(strikeChanceBp(s, 1)).toBe(3755);
    s = internal(s, { type: "events/setInputs", inputs: { rentPolicy: { "1": "benevolent" }, cyclePhase: "bust" } }).state;
    // 0.8 × 0.7 / 0.8 = 0.7 → 0, + outage
    expect(strikeChanceBp(s, 1)).toBe(2500);
  });

  it("a strike stops the ward's rent for 1d2 rounds (eventRentMultBp = 0), mood −3", () => {
    const s = internal(chartered(), { type: "events/startStrike", ward: 1, rounds: 2, cause: "test" }).state;
    expect(isWardOnStrike(s, 1)).toBe(true);
    expect(eventRentMultBp(s, 1)).toBe(0);
    expect(eventRentMultBp(s, 6)).toBe(10000);
    expect(ev(s).effects.some((e) => e.kind === "mood" && e.data.delta === -3)).toBe(true);
    // Started during play: 2 rounds = 2 × 4 seats' turns, counting the current one.
    const turn = (k: number) => ({ ...s, clock: { ...s.clock, round: s.clock.round + 2 }, turn: { ...s.turn, turnNumber: s.turn.turnNumber + k } });
    expect(isWardOnStrike(turn(7), 1)).toBe(true);
    expect(isWardOnStrike(turn(8), 1)).toBe(false);
  });

  it("only chartered wards roll; Union Man wards never strike", () => {
    let s = internal(chartered(), { type: "events/setInputs", inputs: { rentPolicy: { "1": "gouging", "2": "gouging" }, cyclePhase: "overheating" } }).state;
    s = setup(s, (d) => own(d, "s2", 6));
    let strikes = 0;
    for (let i = 0; i < 50; i++) {
      const r = withCtx(s, (d, ctx) => rollStrikes(d, ctx));
      strikes += (r.events as GameEvent[]).filter((e) => e.type === "events/strikeStarted").length;
      expect((r.events as GameEvent[]).some((e) => e.type === "events/strikeStarted" && e.ward === 2)).toBe(false);
      s = setup(s, (d) => (d.rng.events = r.state.rng.events!));
    }
    expect(strikes).toBeGreaterThan(10);
    const union = setup(
      E.newGame({ seed: 7, seatCount: 4, rulesVersion: 2, seats: [{ kind: "human", name: "U", background: "unionMan" }] }),
      (d) => {
        own(d, "s0", 1);
        own(d, "s0", 3);
      },
    );
    const u = internal(union, { type: "events/startStrike", ward: 1, rounds: 1, cause: "test" }).state;
    expect(isWardOnStrike(u, 1)).toBe(false);
  });

  it("concede: Fair for 4 quarters, strike ends, Reputation +2", () => {
    let s = internal(chartered(), { type: "events/startStrike", ward: 1, rounds: 2, cause: "test" }).state;
    expect(() => applyAs(E, s, { type: "events/concedeStrike", seat: "s2", ward: 1 })).toThrow(/charter/);
    s = internal(s, { type: "events/setInputs", inputs: { rentPolicy: { "1": "gouging" } } }).state;
    s = applyAs(E, s, { type: "events/concedeStrike", seat: "s1", ward: 1 }).state;
    expect(isWardOnStrike(s, 1)).toBe(false);
    expect(rentPolicyLock(s, 1)).toBe("fair");
    expect(effectiveRentPolicy(s, 1)).toBe("fair");
    expect(ev(s).effects.some((e) => e.kind === "reputation" && e.data.delta === 2)).toBe(true);
    expect(ev(s).effects.some((e) => e.kind === "setRentPolicy" && e.data.quarters === 4)).toBe(true);
    expect(rentPolicyLock({ ...s, clock: { ...s.clock, quarter: 5 } }, 1)).toBe("fair");
    expect(rentPolicyLock({ ...s, clock: { ...s.clock, quarter: 6 } }, 1)).toBeNull();
  });

  it("strikebreakers: ƒ150, 50% success, scandal +5, mood −3, once per strike", () => {
    let ended = 0;
    for (let seed = 1; seed <= 40; seed++) {
      let s = setup(game(seed), (d) => {
        own(d, "s1", 1);
        own(d, "s1", 3);
      });
      s = internal(s, { type: "events/startStrike", ward: 1, rounds: 2, cause: "test" }).state;
      const c = cash(s, "s1");
      s = applyAs(E, s, { type: "events/hireStrikebreakers", seat: "s1", ward: 1 }).state;
      expect(cash(s, "s1")).toBe(c - 15000);
      expect(ev(s).effects.some((e) => e.kind === "scandal" && e.data.delta === 5)).toBe(true);
      if (!isWardOnStrike(s, 1)) ended++;
      else expect(() => applyAs(E, s, { type: "events/hireStrikebreakers", seat: "s1", ward: 1 })).toThrow(/already tried/);
    }
    expect(ended).toBeGreaterThan(10);
    expect(ended).toBeLessThan(30);
  });
});

describe("disasters (§11.6) and riots (§9.7)", () => {
  it("chance 8% + 4% per Blighted ward; gas explosion only after skipped upkeep; influenza only in Q4", () => {
    let s = game();
    expect(disasterChanceBp(s)).toBe(800);
    s = internal(s, { type: "events/setInputs", inputs: { blightedWards: [1, 2, 3] } }).state;
    expect(disasterChanceBp(s)).toBe(2000);
    expect(eligibleDisasters(s)).toEqual(["harbourFire", "greatFlood", "tramDerailment"]);
    s = internal(s, { type: "events/reportUpkeepSkipped", utility: "gasLight" }).state;
    s = setup(s, (d) => (d.clock.quarterOfYear = 4));
    expect(eligibleDisasters(s)).toEqual(["harbourFire", "greatFlood", "gasExplosion", "tramDerailment", "influenza"]);
  });

  it("Great Flood: uninsured Docks/Canal buildings may lose a level, insured ones are spared; rents ×0.5 for a round", () => {
    let s = setup(game(5), (d) => {
      for (const sq of [1, 3, 21, 23]) own(d, "s0", sq, 3);
    });
    s = E.apply(s, { type: "events/buyInsurance", seat: "s0", policy: "fire", target: 21 }).state;
    const r = internal(s, { type: "events/triggerDisaster", kind: "greatFlood" });
    expect(r.state.lots[21]!.level).toBe(3);
    for (const d of ofType(r.events, "events/buildingDamaged")) expect(d.square).not.toBe(21);
    expect(eventRentMultBp(r.state, 1)).toBe(5000);
    expect(eventRentMultBp(r.state, 23)).toBe(5000);
    expect(eventRentMultBp(r.state, 6)).toBe(10000);
  });

  it("Harbour Fire pays insured buildings 80% of the rebuild cost of the lost level", () => {
    let paidSomething = false;
    for (let seed = 1; seed < 30 && !paidSomething; seed++) {
      let s = setup(game(seed), (d) => {
        for (const sq of [1, 3, 21, 23]) own(d, "s0", sq, 3);
      });
      for (const sq of [1, 3, 21, 23]) s = E.apply(s, { type: "events/buyInsurance", seat: "s0", policy: "fire", target: sq }).state;
      const c = cash(s, "s0");
      const r = internal(s, { type: "events/triggerDisaster", kind: "harbourFire" });
      const dmg = ofType(r.events, "events/buildingDamaged");
      const expected = dmg.reduce((a, d) => a + (d.square < 10 ? 5000 : 15000) * 0.8, 0);
      const bill = ofType(r.events, "events/infirmaryAdmitted").filter((x) => x.seat === "s0").reduce((a, x) => a + x.bill, 0);
      expect(cash(r.state, "s0") - c).toBe(expected - bill);
      paidSomething = dmg.length > 0;
    }
    expect(paidSomething).toBe(true);
  });

  it("Gas Main Explosion destroys one building, the holder is sued, Grieving Public for 2 quarters", () => {
    let s = setup(game(), (d) => {
      own(d, "s0", 31, 4);
      own(d, "s3", 24);
    });
    const r = internal(s, { type: "events/triggerDisaster", kind: "gasExplosion" });
    expect(r.state.lots[31]!.level).toBe(0);
    expect(isGrievingPublic(r.state)).toBe(true);
    expect(ev(r.state).effects.some((e) => e.kind === "courtClaim" && e.data.defendant === "s3")).toBe(true);
    expect(ev(r.state).effects.some((e) => e.kind === "mood" && e.data.delta === -5)).toBe(true);
    s = setup(r.state, (d) => Object.values(d.modules.events.seats).forEach((x) => (x!.assessorPreference = "flat")));
    s = quarterEnded(s);
    expect(isGrievingPublic(s)).toBe(true);
    s = quarterEnded(s);
    expect(isGrievingPublic(s)).toBe(false);
  });

  it("Tram Derailment: no tram fees for a round, a seat Injured, PTC −10%", () => {
    const r = internal(game(), { type: "events/triggerDisaster", kind: "tramDerailment" });
    expect(tramFeesSuspended(r.state)).toBe(true);
    expect(ofType(r.events, "events/infirmaryAdmitted")).toHaveLength(1);
    expect(ev(r.state).effects.some((e) => e.data.ticker === "PTC" && e.data.pctBp === -1000)).toBe(true);
  });

  it("Influenza: every seat pays a ƒ25 doctor's bill; mood −2", () => {
    const r = internal(game(), { type: "events/triggerDisaster", kind: "influenza" });
    for (const s of ["s0", "s1", "s2", "s3"] as const) expect(cash(r.state, s)).toBe(200000 - 2500);
  });

  it("Riot below mood 20: a Blighted ward loses a level from 1d3 buildings; Grieving Public", () => {
    let s = setup(game(), (d) => {
      for (const sq of [6, 8, 9]) own(d, "s1", sq, 2);
    });
    s = internal(s, { type: "events/setInputs", inputs: { mood: 15, blightedWards: [2] } }).state;
    const r = internal(s, { type: "events/triggerDisaster", kind: "riot" });
    const dmg = ofType(r.events, "events/buildingDamaged");
    expect(dmg.length).toBeGreaterThanOrEqual(1);
    expect(dmg.length).toBeLessThanOrEqual(3);
    for (const d of dmg) expect([6, 8, 9]).toContain(d.square);
    expect(isGrievingPublic(r.state)).toBe(true);
  });

  it("quarter pipeline: riots happen every quarter while mood < 20", () => {
    let s = internal(game(), { type: "events/setInputs", inputs: { mood: 10 } }).state;
    s = setup(s, (d) => Object.values(d.modules.events.seats).forEach((x) => (x!.assessorPreference = "flat")));
    s = quarterEnded(s);
    expect(ev(s).lastDisaster?.kind).toBe("riot");
    expect(ev(s).editions).toHaveLength(1);
  });
});

describe("Market Tips (§17.3)", () => {
  it("drawn privately on the Bourse square; ~70% true; Speculator 80%; Harbourmaster 60%; PGZ control +5%", () => {
    let s = game(31);
    expect(tipTruthBp(s, "s0", "bourse")).toBe(7000);
    expect(tipTruthBp(s, "s0", "harbourmaster")).toBe(6000);
    const spec = E.newGame({ seed: 1, seatCount: 4, rulesVersion: 2, seats: [{ kind: "human", name: "S", background: "speculator" }] });
    expect(tipTruthBp(spec, "s0", "bourse")).toBe(8000);
    const pgz = setup(game(), (d) => {
      d.shares.holdings.ECONOMY!.PGZ = 249;
      d.shares.holdings.s0 = { PGZ: 251 };
    });
    expect(tipTruthBp(pgz, "s0", "bourse")).toBe(7500);
    let truthful = 0;
    for (let i = 0; i < 300; i++) {
      s = land(s, "s1", 20).state;
    }
    const tips = tipsOf(s, "s1");
    expect(tips.length).toBe(12);
    // Count over the whole run through emitted state: re-run collecting events.
    let t = game(31);
    let n = 0;
    for (let i = 0; i < 300; i++) {
      const r = land(t, "s1", 20);
      for (const e of ofType(r.events, "events/tipReceived")) {
        n++;
        // The public event hides the truth; the engine's own record holds it.
        if (r.state.modules.events.seats.s1!.tips.find((x) => x.id === e.tip.id)!.truthful) truthful++;
      }
      t = r.state;
    }
    expect(n).toBe(300);
    expect(truthful / n).toBeGreaterThan(0.6);
    expect(truthful / n).toBeLessThan(0.8);
  });

  it("true tips publish their effect privately; tip 11 answers truthfully only when true", () => {
    let seen11 = 0;
    let t = game(8);
    for (let i = 0; i < 60; i++) {
      const r = land(t, "s0", 20);
      const shown = ofType(r.events, "events/tipReceived")[0]!.tip;
      const tip = r.state.modules.events.seats.s0!.tips.find((x) => x.id === shown.id)!;
      const fx = r.state.modules.events.effects.filter((e) => e.source === `tip:${tip.id}`);
      if (tip.card === 11) {
        seen11++;
        expect(fx).toHaveLength(0);
        expect(tip.answer).toBe(!tip.truthful); // nobody is short in this game
      } else if (tip.truthful) {
        expect(fx.length).toBeGreaterThanOrEqual(1);
        for (const e of fx) expect(e.privateTo).toBe("s0");
      } else expect(fx).toHaveLength(0);
      t = r.state;
    }
    expect(seen11).toBeGreaterThan(0);
  });
});

describe("net worth", () => {
  it("events positions are counted once, with opposite signs for the two sides", () => {
    let s = land(setup(game(), (d) => {
      d.modules.events.decks.memo.draw = [13, ...d.modules.events.decks.memo.draw.filter((x) => x !== 13)];
    }), "s0", 7).state;
    const nw = E.netWorth(s, "s0") - cash(s, "s0");
    const ex = E.netWorth(s, "EXCHEQUER") - cash(s, "EXCHEQUER");
    expect(nw).toBeLessThan(0);
    expect(nw).toBeGreaterThan(-10000);
    expect(nw + ex).toBe(0);
    void give;
  });
});
