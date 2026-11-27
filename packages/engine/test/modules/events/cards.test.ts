import { describe, expect, it } from "vitest";
import { GAZETTE_CARDS, MEMO_CARDS, TIP_CARDS } from "../../../src/modules/events";
import {
  absRound,
  crimeOf,
  effectsFor,
  hasCondition,
  marginMaintenanceBp,
  rentPolicyAllowed,
  rentPolicyCap,
  tramFeesSuspended,
  volatilityMultMillis,
  isWardOnStrike,
} from "../../../src/modules/events/queries";
import { stipendCents, type GameEvent } from "../../../src/index";
import { E, cash, ev, game, give, internal, land, nextTurnOf, own, quarterEnded, setup, stack, type GameState } from "./helpers";

const ofType = <T extends GameEvent["type"]>(evs: GameEvent[], t: T) => evs.filter((e) => e.type === t) as Extract<GameEvent, { type: T }>[];

function drawGazette(s: GameState, n: number, seat: "s0" | "s1" = "s0") {
  const d = setup(s, (x) => stack(x, "gazette", n));
  return land(d, seat, 2);
}
function drawMemo(s: GameState, n: number, seat: "s0" | "s1" = "s0") {
  const d = setup(s, (x) => stack(x, "memo", n));
  return land(d, seat, 7);
}
const effects = (s: GameState) => ev(s).effects;

describe("decks", () => {
  it("hold every card of §17 exactly once, shuffled from the cards stream", () => {
    const s = game(11);
    expect(GAZETTE_CARDS).toHaveLength(14);
    expect(MEMO_CARDS).toHaveLength(14);
    expect(TIP_CARDS).toHaveLength(12);
    for (const [deck, n] of [["gazette", 14], ["memo", 14], ["tip", 12]] as const) {
      expect([...ev(s).decks[deck].draw].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
    }
    expect(game(11).modules.events.decks).toEqual(s.modules.events.decks);
    const orders = new Set([1, 2, 3, 4, 5].map((seed) => game(seed).modules.events.decks.gazette.draw.join(",")));
    expect(orders.size).toBeGreaterThan(1);
  });

  it("deck shuffles never touch the dice stream", () => {
    const s = game(5);
    const fresh = E.newGame({ seed: 5, seatCount: 4 });
    expect(s.rng.dice).toEqual(fresh.rng.dice);
    let d = s;
    for (let i = 0; i < 20; i++) d = land(d, "s0", 2).state;
    expect(d.rng.dice).toEqual(s.rng.dice);
  });

  it("reshuffles the discard pile when the draw pile runs out", () => {
    let s = game(3);
    // Avoid cards that need answers (none in the Gazette) — draw the whole deck and then some.
    for (let i = 0; i < 14; i++) s = land(s, "s1", 17).state;
    expect(ev(s).decks.gazette.draw).toHaveLength(0);
    expect(ev(s).decks.gazette.discard).toHaveLength(14);
    const r = land(s, "s1", 17);
    expect(ofType(r.events, "events/deckShuffled")).toHaveLength(1);
    expect(ev(r.state).decks.gazette.draw.length + ev(r.state).decks.gazette.discard.length).toBe(14);
  });

  it("every Gazette and Memo card resolves with invariants intact", () => {
    for (let n = 1; n <= 14; n++) {
      const base = setup(game(100 + n), (d) => {
        own(d, "s1", 1, 3);
        own(d, "s1", 3, 3);
        own(d, "s0", 21, 2);
        own(d, "s0", 23, 1);
        own(d, "s0", 6, 0);
      });
      const g = drawGazette(base, n);
      expect(ofType(g.events, "events/cardDrawn")[0]).toMatchObject({ deck: "gazette", card: n });
      const m = drawMemo(base, n);
      expect(ofType(m.events, "events/cardDrawn")[0]).toMatchObject({ deck: "memo", card: n });
    }
  });
});

describe("Gazette (§17.1)", () => {
  it("1 Harbour Fire: Docks & Canal buildings may burn, HSL −15%, a seat goes to the Infirmary", () => {
    const s = setup(game(21), (d) => {
      for (const sq of [1, 3, 21, 23]) own(d, "s1", sq, 4);
    });
    const r = drawGazette(s, 1);
    expect(ofType(r.events, "events/disaster")[0]).toMatchObject({ kind: "harbourFire", wards: [1, 5] });
    expect(effects(r.state).some((e) => e.kind === "priceShock" && e.data.ticker === "HSL" && e.data.pctBp === -1500)).toBe(true);
    expect(Object.values(ev(r.state).seats).filter((x) => x!.infirmary).length).toBe(1);
    for (const d of ofType(r.events, "events/buildingDamaged")) expect(d.to).toBe(d.from - 1);
  });

  it("2 Tramway walk-out: no tram fees this round only; PTC −10%", () => {
    const r = drawGazette(game(), 2);
    expect(tramFeesSuspended(r.state)).toBe(true);
    expect(effects(r.state).some((e) => e.data.ticker === "PTC" && e.data.pctBp === -1000)).toBe(true);
    const later = { ...r.state, clock: { ...r.state.clock, round: r.state.clock.round + 1 } };
    expect(tramFeesSuspended(later)).toBe(false);
  });

  it("3 Royal Visit: LVI +5% in wards 7 and 8, mood +5", () => {
    const s = drawGazette(game(), 3).state;
    const lvi = effects(s).filter((e) => e.kind === "lviShift");
    expect(lvi.map((e) => [e.data.ward, e.data.pctBp])).toEqual([
      [7, 500],
      [8, 500],
    ]);
    expect(effects(s).some((e) => e.kind === "mood" && e.data.delta === 5)).toBe(true);
  });

  it("4 Typhoid: PWW +5% unless Waterworks upkeep was skipped last quarter (then outage + suit)", () => {
    const clean = drawGazette(game(), 4).state;
    expect(effects(clean).some((e) => e.data.ticker === "PWW" && e.data.pctBp === 500)).toBe(true);
    let s = internal(game(), { type: "events/reportUpkeepSkipped", utility: "waterworks" }).state;
    s = setup(s, (d) => own(d, "s2", 12));
    const dirty = drawGazette(s, 4).state;
    expect(effects(dirty).some((e) => e.kind === "forceOutage" && e.data.utility === "waterworks")).toBe(true);
    expect(effects(dirty).some((e) => e.kind === "courtClaim" && e.data.defendant === "s2")).toBe(true);
    expect(ev(dirty).outageWards).toContain(3);
  });

  it("5 Naval contract: FSI earnings +40% next quarter", () => {
    const s = drawGazette(game(), 5).state;
    expect(effects(s).find((e) => e.kind === "earningsSurprise")?.data).toMatchObject({ ticker: "FSI", pctBp: 4000, reportQuarter: 2 });
  });

  it("6 Exposé: politics is asked to unseat a random Corrupt councillor", () => {
    expect(effects(drawGazette(game(), 6).state).some((e) => e.target === "politics" && e.kind === "exposeCouncillor")).toBe(true);
  });

  it("7 Run on MBP: MBP −20%, margin maintenance 40% this turn only", () => {
    const r = drawGazette(game(), 7);
    expect(marginMaintenanceBp(r.state)).toBe(4000);
    expect(effects(r.state).some((e) => e.data.ticker === "MBP" && e.data.pctBp === -2000)).toBe(true);
    expect(marginMaintenanceBp({ ...r.state, turn: { ...r.state.turn, turnNumber: r.state.turn.turnNumber + 1 } })).toBeNull();
  });

  it("8 Cold Snap: GLC +15%; every chartered Gouging ward strikes at once", () => {
    let s = setup(game(), (d) => {
      own(d, "s1", 1);
      own(d, "s1", 3);
      own(d, "s2", 37);
      own(d, "s2", 39);
    });
    s = internal(s, { type: "events/setInputs", inputs: { rentPolicy: { "1": "gouging", "8": "fair" } } }).state;
    const r = drawGazette(s, 8);
    expect(isWardOnStrike(r.state, 1)).toBe(true);
    expect(isWardOnStrike(r.state, 8)).toBe(false);
    expect(effects(r.state).some((e) => e.data.ticker === "GLC" && e.data.pctBp === 1500)).toBe(true);
  });

  it("9 Speculative mania: σ ×2 this quarter, all stocks +5%", () => {
    const s = drawGazette(game(), 9).state;
    expect(volatilityMultMillis(s)).toBe(2000);
    expect(volatilityMultMillis({ ...s, clock: { ...s.clock, quarter: 2 } })).toBe(1000);
    expect(effects(s).some((e) => e.kind === "allPriceShock" && e.data.pctBp === 500)).toBe(true);
  });

  it("10 Endowment: University Heights LVI +8%", () => {
    expect(effects(drawGazette(game(), 10).state).find((e) => e.kind === "lviShift")?.data).toMatchObject({ ward: 6, pctBp: 800 });
  });

  it("11 Dockers unionise: HSL wage bill +ƒ100 for good; Docks capped at Firm", () => {
    const s = drawGazette(game(), 11).state;
    expect(rentPolicyCap(s, 1)).toBe("firm");
    expect(rentPolicyAllowed(s, 1, "gouging")).toBe(false);
    expect(rentPolicyAllowed(s, 1, "firm")).toBe(true);
    expect(rentPolicyCap(s, 2)).toBeNull();
    expect(effects(s).find((e) => e.kind === "wageBill")?.data).toMatchObject({ ticker: "HSL", deltaCents: 10000, permanent: true });
  });

  it("12 Airship Mast: the Infrastructure Bill is tabled", () => {
    expect(effects(drawGazette(game(), 12).state).find((e) => e.kind === "tableMotion")?.data.motion).toEqual({ kind: "infrastructure", project: "airshipMast", ward: null });
  });

  it("13 Treasurer missing: the richest seat is Audited", () => {
    const s = setup(game(), (d) => give(d, "s3", 500_000));
    const r = drawGazette(s, 13).state;
    expect(hasCondition(r, "s3", "audited")).toBe(true);
    expect(hasCondition(r, "s0", "audited")).toBe(false);
  });

  it("14 Crime wave: Foundry crime +2 (5 → 7)", () => {
    expect(crimeOf(drawGazette(game(), 14).state, 4)).toBe(7);
  });
});

describe("Ministry Memo (§17.2)", () => {
  it("1/2 base rate ±1 point now, outside the cap", () => {
    expect(effects(drawMemo(game(), 1).state).find((e) => e.target === "macro")?.data).toMatchObject({ deltaBp: 100, immediate: true });
    expect(effects(drawMemo(game(), 2).state).find((e) => e.target === "macro")?.data).toMatchObject({ deltaBp: -100 });
  });

  it("3 Notice of Audit: Audited for one quarter", () => {
    const s = drawMemo(game(), 3).state;
    expect(hasCondition(s, "s0", "audited")).toBe(true);
    expect(effects(s).some((e) => e.kind === "audit" && e.data.seat === "s0")).toBe(true);
    expect(hasCondition(quarterEnded(s), "s0", "audited")).toBe(false);
  });

  it("4 Housing subsidy: ƒ25 per Terrace and Tenement", () => {
    const s = setup(game(), (d) => {
      own(d, "s0", 1, 1);
      own(d, "s0", 3, 1);
      own(d, "s0", 6, 2);
      own(d, "s0", 8, 3);
      own(d, "s0", 9, 4);
    });
    expect(cash(drawMemo(s, 4).state, "s0") - cash(s, "s0")).toBe(7500);
  });

  it("5 Luxury surcharge: ƒ50 per Tower, even into the red", () => {
    const s = setup(game(), (d) => {
      own(d, "s0", 37, 4);
      own(d, "s0", 39, 4);
      give(d, "s0", -cash(d, "s0") + 1000);
    });
    expect(cash(drawMemo(s, 5).state, "s0")).toBe(1000 - 10000);
  });

  it("6 Public Works Tender: sealed bids, winner pays now, ƒ150 a quarter for 4 quarters, FSI +5%", () => {
    let s = drawMemo(game(), 6).state;
    expect(effects(s).some((e) => e.data.ticker === "FSI" && e.data.pctBp === 500)).toBe(true);
    expect(s.pending.map((p) => p.kind)).toEqual(["tender"]);
    expect(() => E.apply(s, { type: "core/endTurn", seat: "s0" })).toThrow(/PENDING_DECISION|WRONG_PHASE/);
    const before = cash(s, "s2");
    s = E.apply(s, { type: "events/tenderBid", seat: "s0", cents: 20000 }).state;
    expect(() => E.apply(s, { type: "events/tenderBid", seat: "s0", cents: 30000 })).toThrow(/already/);
    s = E.apply(s, { type: "events/tenderBid", seat: "s1", cents: 0 }).state;
    s = E.apply(s, { type: "events/tenderBid", seat: "s2", cents: 30000 }).state;
    s = E.apply(s, { type: "events/tenderBid", seat: "s3", cents: 30000 }).state;
    expect(s.pending).toHaveLength(0);
    expect(cash(s, "s2")).toBe(before - 30000); // tie at ƒ300: s2 comes before s3 in order from the drawer s0
    const pos = Object.values(s.positions).find((p) => p.kind === "publicWorksContract")!;
    expect(pos).toMatchObject({ creditor: "s2", debtor: "EXCHEQUER", principal: 60000 });
    expect(E.netWorth(s, "s2") - cash(s, "s2")).toBeGreaterThan(0);
    expect(E.netWorth(s, "s2") - cash(s, "s2") + (E.netWorth(s, "EXCHEQUER") - cash(s, "EXCHEQUER"))).toBe(0);
    for (let q = 0; q < 4; q++) s = quarterEnded(s);
    expect(Object.values(s.positions).some((p) => p.kind === "publicWorksContract")).toBe(false);
    const paid = ev(s).editions.map((e) => e.flows["events:tenderPayment"] ?? 0);
    expect(paid).toEqual([15000, 15000, 15000, 15000]);
  });

  it("6 tender: no bids → no contract", () => {
    let s = drawMemo(game(), 6).state;
    for (const seat of ["s0", "s1", "s2", "s3"] as const) s = E.apply(s, { type: "events/tenderBid", seat, cents: 0 }).state;
    expect(s.pending).toHaveLength(0);
    expect(Object.values(s.positions)).toHaveLength(0);
  });

  it("7 Capital Gains Bill tabled", () => {
    expect(effects(drawMemo(game(), 7).state).find((e) => e.kind === "tableMotion")?.data.motion).toEqual({ kind: "capitalGains" });
  });

  it("8 Census: every ward's LVI ±5%, land tax recalculated", () => {
    const s = drawMemo(game(), 8).state;
    const l = effects(s).filter((e) => e.kind === "lviShift");
    expect(l.map((e) => e.data.ward)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    for (const e of l) expect([500, -500]).toContain(e.data.pctBp);
    expect(effects(s).some((e) => e.kind === "recalcLandTax")).toBe(true);
  });

  it("9 Commendation: Celebrated for 2 quarters; Reputation +5, scandal −10 requested", () => {
    let s = drawMemo(game(), 9).state;
    expect(hasCondition(s, "s0", "celebrated")).toBe(true);
    expect(effects(s).find((e) => e.kind === "commend")?.data).toMatchObject({ seat: "s0", reputation: 5, scandal: -10 });
    s = quarterEnded(s);
    expect(hasCondition(s, "s0", "celebrated")).toBe(true);
    s = quarterEnded(s);
    expect(hasCondition(s, "s0", "celebrated")).toBe(false);
  });

  it("10 Summons: advance to the Court, collecting the stipend when passing the Customs House", () => {
    const fromSeven = drawMemo(game(), 10);
    expect(fromSeven.state.seats[0]!.position).toBe(30);
    expect(cash(fromSeven.state, "s0")).toBe(200000);
    const s = setup(game(), (d) => stack(d, "memo", 10));
    const r = land(s, "s0", 36);
    expect(r.state.seats[0]!.position).toBe(30);
    expect(cash(r.state, "s0")).toBe(200000 + stipendCents(4));
  });

  it("11 Import tariff: HSL −10%, FSI +5%", () => {
    const e = effects(drawMemo(game(), 11).state).filter((x) => x.kind === "priceShock");
    expect(e.map((x) => [x.data.ticker, x.data.pctBp])).toEqual([
      ["HSL", -1000],
      ["FSI", 500],
    ]);
  });

  it("12 Requisition: cheapest undeveloped, unmortgaged deed at 110% of list", () => {
    const s = setup(game(), (d) => {
      own(d, "s0", 1, 1); // developed
      own(d, "s0", 3); // ƒ80 premium street, undeveloped
      own(d, "s0", 6); // ƒ100
      own(d, "s0", 5); // tram ƒ200
      d.lots[3]!.mortgaged = true;
    });
    const r = drawMemo(s, 12);
    expect(ofType(r.events, "events/requisitioned")[0]).toMatchObject({ square: 6, cents: 11000 });
    expect(r.state.lots[6]!.owner).toBeNull();
    expect(cash(r.state, "s0") - cash(s, "s0")).toBe(11000);
    expect(effectsFor(r.state, "contracts").some((e) => e.kind === "appealRight")).toBe(true);
    const none = drawMemo(setup(game(), (d) => own(d, "s0", 1, 2)), 12);
    expect(ofType(none.events, "events/requisitioned")).toHaveLength(0);
  });

  it("13 Clerical error: ƒ100 now, repaid to the Ministry 4 quarters later", () => {
    let s = drawMemo(game(), 13).state;
    expect(cash(s, "s0")).toBe(210000);
    const pos = Object.values(s.positions).find((p) => p.kind === "clericalRepayment")!;
    expect(pos).toMatchObject({ debtor: "s0", creditor: "EXCHEQUER", principal: 10000, terms: { dueQuarter: 4 } });
    expect(E.netWorth(s, "s0")).toBeLessThan(cash(s, "s0"));
    for (let q = 0; q < 3; q++) s = quarterEnded(s);
    expect(Object.values(s.positions)).toHaveLength(1);
    const flowsBefore = s.ledger.quarterFlows["events:clericalRepayment"] ?? 0;
    expect(flowsBefore).toBe(0);
    s = quarterEnded(s);
    expect(Object.values(s.positions)).toHaveLength(0);
    expect(ev(s).editions.at(-1)!.flows["events:clericalRepayment"]).toBe(10000);
  });

  it("14 Cycle Advisory: ±15% for one quarter, known only to the drawer", () => {
    const s = drawMemo(game(), 14).state;
    const e = effects(s).find((x) => x.kind === "cycleAdvanceChance")!;
    expect([1500, -1500]).toContain(e.data.deltaBp);
    expect(e.privateTo).toBe("s0");
    expect(ev(s).seats.s0!.notes).toHaveLength(1);
  });
});

describe("round bookkeeping", () => {
  it("absRound counts rounds across quarters", () => {
    const s = game();
    expect(absRound(s)).toBe(1);
    const t = nextTurnOf(s, "s0");
    expect(absRound(t)).toBe(2);
  });
});
