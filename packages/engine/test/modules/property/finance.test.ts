import { describe, expect, it } from "vitest";
import { EngineError, type GameState, type Position } from "../../../src/index";
import { mortgageOn, mortgageTerms, positionClaim, propertyNetWorth } from "../../../src/modules/property";
import { chargeLandTax, runUtilities, serviceMortgages, updateIndices } from "../../../src/modules/property/quarter";
import { act, actAs, cash, cfg, dispatch, ofType, own, pendingOf, propertyEngine, teleport, withCtx, ZERO_CRIME, type Loose } from "./helpers";

const eng = propertyEngine({ events: ZERO_CRIME });
const mortgage = (sq: number, seat = "s0") => ({ type: "property/mortgage", seat, square: sq });
const redeem = (sq: number, seat = "s0") => ({ type: "property/redeem", seat, square: sq });

function code(s: GameState, a: unknown): string {
  try {
    eng.apply(s, a as never);
  } catch (e) {
    expect(e).toBeInstanceOf(EngineError);
    return (e as EngineError).code;
  }
  return "OK";
}

function setCash(s: GameState, e: string, c: number): void {
  s.ledger.cash["EXCHEQUER"]! += (s.ledger.cash[e] ?? 0) - c;
  s.ledger.cash[e] = c;
}

describe("mortgages (§6.1, ECONOMY_MATH §5.1)", () => {
  it("lend 50% of list from MBP, secured on the deed", () => {
    const s0 = own(eng.newGame(cfg(2)), "s0", [1]);
    const r = act(eng, s0, mortgage(1));
    const s = r.state;
    expect(cash(s, "s0")).toBe(203_000);
    expect(s.lots[1]!.mortgaged).toBe(true);
    const p = mortgageOn(s, 1)!;
    expect(p).toMatchObject({ kind: "mortgage", module: "property", creditor: "MBP", debtor: "s0", principal: 3000, seniority: "secured", collateral: { kind: "lot", square: 1 } });
    expect(ofType(r.events, "property/mortgaged")[0]).toMatchObject({ principal: 3000 });
    // net worth: the deed at assessed value, the mortgage as a liability; MBP holds the claim
    expect(propertyNetWorth(s, "s0")).toBe(6000 - 3000);
    expect(propertyNetWorth(s, "MBP")).toBe(3000);
    expect(code(s, mortgage(1))).toBe("PROPERTY_MORTGAGED");
  });

  it("not with buildings on the deed, and a mortgaged street blocks the ward's development", () => {
    const s = own(eng.newGame(cfg(2)), "s0", [1, 3], 1);
    expect(code(s, mortgage(1))).toBe("PROPERTY_HAS_BUILDINGS");
    s.lots[1]!.level = 0;
    s.lots[3]!.level = 0;
    const m = act(eng, s, mortgage(1)).state;
    expect(code(m, { type: "property/build", seat: "s0", square: 3 })).toBe("PROPERTY_MORTGAGED");
  });

  it("interest is base + 2% p.a., charged at debt service; τ-accrual for a mid-quarter start", () => {
    let s = act(eng, own(eng.newGame(cfg(2)), "s0", [1, 39]), mortgage(1)).state;
    s = act(eng, s, mortgage(39)).state; // ƒ185
    const ev = withCtx(eng, s, (ctx) => serviceMortgages(s, ctx));
    const paid = ofType(ev, "property/mortgageServiced").map((e) => e.paid);
    expect(paid).toEqual([45, 278]); // 3000 × 1.5% = 45; 18500 × 1.5% = 277.5 → 278 (half-even)
    (s.modules.macro as unknown as Loose)["baseRateBp"] = 500;
    const p = mortgageOn(s, 1)!;
    mortgageTerms(p).accrualStartPpm = 500_000;
    s.clock.quarter += 1; // debt service runs once per quarter
    const ev2 = withCtx(eng, s, (ctx) => serviceMortgages(s, ctx));
    expect(ofType(ev2, "property/mortgageServiced")[0]!.paid).toBe(26); // 3000 × 1.75% × ½ = 26.25
  });

  it("redemption pays principal + accrued (bal × i × τ)", () => {
    let s = act(eng, own(eng.newGame(cfg(2)), "s0", [1]), mortgage(1)).state;
    s.clock.turnsThisQuarter = 8; // 2 seats × 8 rounds: τ = ½
    const p = mortgageOn(s, 1)!;
    expect(positionClaim(s, p)).toBe(3022); // 3000 + 22.5 → 22
    const r = act(eng, s, redeem(1));
    expect(cash(r.state, "s0")).toBe(203_000 - 3022);
    expect(r.state.lots[1]!.mortgaged).toBe(false);
    expect(r.state.positions[p.id]!.status).toBe("closed");
    expect(code(r.state, redeem(1))).toBe("PROPERTY_NOT_MORTGAGED");
  });

  it("classic rule: no rent while mortgaged; modern: half", () => {
    const classic = propertyEngine({ events: ZERO_CRIME });
    let s = classic.newGame(cfg(2, { mortgageRule: "classic" }));
    own(s, "s1", [1]);
    s = actAs(classic, s, mortgage(1, "s1")).state;
    const r = act(classic, s, teleport("s0", 1));
    expect(ofType(r.events, "property/rentWaived")).toHaveLength(1);
    let m = actAs(eng, own(eng.newGame(cfg(2)), "s1", [1]), mortgage(1, "s1")).state;
    m = act(eng, m, teleport("s0", 1)).state;
    expect(cash(m, "s0")).toBe(200_000 - 200);
  });

  it("missed payments: arrears at +2%, a 5% late fee, foreclosure after two misses", () => {
    let s = act(eng, own(eng.newGame(cfg(3)), "s0", [1]), mortgage(1)).state;
    setCash(s, "s0", 0);
    const ev = withCtx(eng, s, (ctx) => serviceMortgages(s, ctx));
    expect(ofType(ev, "property/mortgageServiced")[0]).toMatchObject({ due: 45, paid: 0, missed: true, misses: 1 });
    const t = mortgageTerms(mortgageOn(s, 1)!);
    expect(t).toMatchObject({ arrears: 45, fees: 2, misses: 1 });
    s.clock.quarter += 1;
    const ev2 = withCtx(eng, s, (ctx) => serviceMortgages(s, ctx));
    // arrears 45 accrue at 8% p.a. (0.90 → 1) → 46; due = 2 + 46 + 45
    expect(ofType(ev2, "property/mortgageServiced")[0]).toMatchObject({ due: 93, paid: 0, misses: 2 });
    expect(ofType(ev2, "property/foreclosure")).toHaveLength(1);
    expect(pendingOf(s, "sealedAuction")[0]!.seats).toEqual(["s1", "s2"]);
    expect(s.modules.property.wards["1"]!.foreclosuresThisQuarter).toBe(1);
  });

  it("a partial payment clears fees first, then arrears; a full payment resets the miss count", () => {
    const s = act(eng, own(eng.newGame(cfg(2)), "s0", [1]), mortgage(1)).state;
    setCash(s, "s0", 0);
    withCtx(eng, s, (ctx) => serviceMortgages(s, ctx));
    setCash(s, "s0", 50);
    s.clock.quarter += 1;
    withCtx(eng, s, (ctx) => serviceMortgages(s, ctx));
    // due 93, paid 50: fees 2, then 48 of arrears 46 + 2 of the current 45
    expect(mortgageTerms(mortgageOn(s, 1)!)).toMatchObject({ fees: 2, arrears: 43, misses: 2 });
  });
});

describe("liquidation: sealed-bid second-price (§3.4, ECONOMY_MATH §12.2)", () => {
  const liq = (sq: number, extra: Loose = {}) =>
    dispatch({ type: "property/liquidate", square: sq, reason: "receivership", claims: [], proceedsTo: null, ifUnsold: "keep", ...extra });

  function opened(s: GameState) {
    const a = s.modules.property.auctions[0]!;
    if (a.kind !== "sealed") throw new Error("expected sealed");
    return a;
  }

  it("reserve 40% of assessed; the winner pays the second-highest bid", () => {
    let s = act(eng, own(eng.newGame(cfg(3)), "s0", [1]), liq(1)).state;
    const a = opened(s);
    expect(a.reserve).toBe(2400);
    expect(a.awaiting).toEqual(["s1", "s2"]);
    expect(code(s, { type: "property/sealedBid", seat: "s1", auction: a.id, cents: 2300 })).toBe("PROPERTY_BID_TOO_LOW");
    expect(code(s, { type: "property/sealedBid", seat: "s0", auction: a.id, cents: 5000 })).toBe("PROPERTY_NOT_BIDDING");
    const r1 = act(eng, s, { type: "property/sealedBid", seat: "s1", auction: a.id, cents: 5000 });
    expect(JSON.stringify(r1.events)).not.toContain("5000"); // sealed
    s = r1.state;
    expect(code(s, { type: "property/sealedBid", seat: "s1", auction: a.id, cents: 6000 })).toBe("PROPERTY_NOT_BIDDING");
    const r = act(eng, s, { type: "property/sealedBid", seat: "s2", auction: a.id, cents: 3000 });
    s = r.state;
    expect(ofType(r.events, "property/auctionWon")[0]).toMatchObject({ seat: "s1", price: 3000, bids: { s1: 5000, s2: 3000 } });
    expect(s.lots[1]!.owner).toBe("s1");
    expect(cash(s, "s1")).toBe(197_000);
    expect(cash(s, "s0")).toBe(203_000);
    expect(s.pending).toHaveLength(0);
  });

  it("a lone bid pays the reserve; ties go to the earlier seat", () => {
    let s = act(eng, own(eng.newGame(cfg(3)), "s0", [1]), liq(1)).state;
    let id = opened(s).id;
    s = act(eng, s, { type: "property/sealedBid", seat: "s1", auction: id, cents: 0 }).state;
    s = act(eng, s, { type: "property/sealedBid", seat: "s2", auction: id, cents: 4000 }).state;
    expect(s.lots[1]!.owner).toBe("s2");
    expect(cash(s, "s2")).toBe(200_000 - 2400);
    s = act(eng, s, liq(1)).state;
    id = opened(s).id;
    s = act(eng, s, { type: "property/sealedBid", seat: "s0", auction: id, cents: 5000 }).state;
    const r = act(eng, s, { type: "property/sealedBid", seat: "s1", auction: id, cents: 5000 });
    expect(ofType(r.events, "property/auctionWon")[0]).toMatchObject({ seat: "s0", price: 5000 });
  });

  it("pays the property mortgage first, then the caller's claims, then the seller", () => {
    let s = act(eng, own(eng.newGame(cfg(3)), "s0", [1]), mortgage(1)).state;
    s = act(eng, s, liq(1, { claims: [{ to: "s2", cents: 1000, ref: "J1" }] })).state;
    const id = opened(s).id;
    s = act(eng, s, { type: "property/sealedBid", seat: "s1", auction: id, cents: 6000 }).state;
    const r = act(eng, s, { type: "property/sealedBid", seat: "s2", auction: id, cents: 4500 });
    const settled = ofType(r.events, "property/liquidationSettled")[0]!;
    expect(settled.price).toBe(4500);
    expect(settled.distribution).toEqual([
      { to: "MBP", cents: 3000, ref: expect.any(String) },
      { to: "s2", cents: 1000, ref: "J1" },
      { to: "s0", cents: 500, ref: null },
    ]);
    expect(settled.mortgageDeficiency).toBe(0);
    expect(r.state.lots[1]).toMatchObject({ owner: "s1", mortgaged: false });
    expect(mortgageOn(r.state, 1)).toBeNull();
  });

  it("a shortfall leaves an unsecured deficiency; unsold foreclosures pass to the lender at a credit bid", () => {
    let s = act(eng, own(eng.newGame(cfg(2)), "s0", [1]), mortgage(1)).state;
    s = act(eng, s, liq(1)).state;
    const r = act(eng, s, { type: "property/sealedBid", seat: "s1", auction: opened(s).id, cents: 2500 });
    // the only bid pays the reserve (ƒ24) against a ƒ30 mortgage
    expect(ofType(r.events, "property/liquidationSettled")[0]!.mortgageDeficiency).toBe(600);
    const def = Object.values(r.state.positions).find((p: Position) => p.kind === "mortgage" && p.status === "open")!;
    expect(def).toMatchObject({ principal: 600, collateral: null, seniority: "unsecured", debtor: "s0" });
    expect(propertyNetWorth(r.state, "s0")).toBe(-600);

    let f = act(eng, own(eng.newGame(cfg(2)), "s0", [1]), mortgage(1)).state;
    f = act(eng, f, liq(1, { reason: "foreclosure", ifUnsold: "creditor" })).state;
    const u = act(eng, f, { type: "property/sealedBid", seat: "s1", auction: opened(f).id, cents: 0 });
    expect(ofType(u.events, "property/auctionUnsold")).toHaveLength(1);
    expect(u.state.lots[1]).toMatchObject({ owner: "MBP", mortgaged: false });
    expect(ofType(u.events, "property/liquidationSettled")[0]!.mortgageDeficiency).toBe(600); // 3000 − reserve 2400
    expect(u.state.modules.property.wards["1"]!.foreclosureQuarters).toEqual([1]);
  });

  it("unsold to the city: the deed and its buildings return", () => {
    let s = own(eng.newGame(cfg(2)), "s0", [1, 3], 2);
    s.lots[1]!.buildSpend = 10_000;
    s = act(eng, s, liq(1, { ifUnsold: "city" })).state;
    s = act(eng, s, { type: "property/sealedBid", seat: "s1", auction: opened(s).id, cents: 0 }).state;
    expect(s.lots[1]).toMatchObject({ owner: null, level: 0, buildSpend: 0 });
  });

  it("AI seats bid their valuation at once", () => {
    const s = act(eng, own(eng.newGame(cfg(3, { ai: [1, 2] })), "s0", [1]), liq(1));
    expect(s.state.pending).toHaveLength(0);
    expect(ofType(s.events, "property/auctionWon")[0]).toMatchObject({ seat: "s1", price: 6000 });
  });
});

describe("land tax, utilities and city indices (§3.6 steps 2, 3, 6)", () => {
  it("land tax: paid from cash, the rest becomes tax arrears (a 'tax' claim)", () => {
    const s = own(eng.newGame(cfg(2)), "s0", [1, 3]);
    withCtx(eng, s, (ctx) => chargeLandTax(s, ctx));
    expect(cash(s, "s0")).toBe(200_000 - 140);
    setCash(s, "s0", 100);
    const ev = withCtx(eng, s, (ctx) => chargeLandTax(s, ctx));
    expect(ofType(ev, "property/landTax")[0]).toMatchObject({ charged: 140, paid: 100, arrears: 40 });
    const arr = Object.values(s.positions).find((p) => p.kind === "landTaxArrears")!;
    expect(arr).toMatchObject({ creditor: "EXCHEQUER", debtor: "s0", principal: 40, seniority: "tax" });
    expect(propertyNetWorth(s, "s0")).toBe(14_000 - 40);
    setCash(s, "s0", 1000);
    const r = act(eng, s, { type: "property/payArrears", seat: "s0" });
    expect(cash(r.state, "s0")).toBe(960);
    expect(r.state.positions[arr.id]!.status).toBe("closed");
  });

  it("utilities: the holder's royalty comes from the Economy", () => {
    const s = own(eng.newGame(cfg(2)), "s0", [12, 24]);
    const eco = cash(s, "ECONOMY");
    const ev = withCtx(eng, s, (ctx) => runUtilities(s, ctx));
    expect(ofType(ev, "property/utilityRoyalty").map((e) => e.royalty)).toEqual([4000, 5000]);
    expect(cash(s, "s0")).toBe(209_000);
    expect(cash(s, "ECONOMY")).toBe(eco - 9000);
    // the city running a franchise (politics tender) earns nothing here
    s.lots[12]!.owner = "EXCHEQUER";
    expect(ofType(withCtx(eng, s, (ctx) => runUtilities(s, ctx)), "property/utilityRoyalty")).toHaveLength(1);
  });

  it("ΔLVI = drift + 1%/new level (≤5) − 3%/foreclosure − 0.3%/crime − 4% if Blighted + one-offs", () => {
    const crimeEng = propertyEngine({});
    const s = crimeEng.newGame(cfg(2));
    const w = (n: number) => s.modules.property.wards[String(n)]!;
    w(2).newLevelsThisQuarter = 7;
    w(3).foreclosuresThisQuarter = 1;
    w(4).pendingLviBp = 500;
    const ev = withCtx(crimeEng, s, (ctx) => updateIndices(s, ctx));
    const d = ofType(ev, "property/wardIndices").map((e) => [e.deltaBp, e.lviMillis]);
    expect(d[0]).toEqual([100 - 180, 992]); // Docks, crime 6
    expect(d[1]).toEqual([100 + 500 - 150, 1045]); // Tannery, crime 5, 7 levels capped at 5
    expect(d[2]).toEqual([100 - 300 - 120, 968]); // Old Market, crime 4, a foreclosure
    expect(d[3]).toEqual([100 + 500 - 150, 1045]); // Foundry, crime 5: +5% bill effect
    expect(w(2).newLevelsThisQuarter).toBe(0);
    expect(w(4).pendingLviBp).toBe(0);
  });

  it("Blighted below 0.70 (or 2 foreclosures in 4 quarters), Gentrified above 1.50; clamps 0.40–2.50", () => {
    const s = eng.newGame(cfg(2));
    const w = (n: number) => s.modules.property.wards[String(n)]!;
    w(1).lviMillis = 705; // expansion +1% → 712: not yet
    w(2).foreclosureQuarters = [1, 1];
    w(3).lviMillis = 692; // → 698.92 → 699 < 700
    w(8).lviMillis = 1490; // → 1504.9 → 1505 > 1500
    w(5).lviMillis = 2490;
    w(5).pendingLviBp = 5000;
    w(6).lviMillis = 410;
    w(6).pendingLviBp = -5000;
    const ev = withCtx(eng, s, (ctx) => updateIndices(s, ctx));
    expect(w(1)).toMatchObject({ lviMillis: 712, blighted: false });
    expect(w(2).blighted).toBe(true);
    expect(w(3)).toMatchObject({ lviMillis: 699, blighted: true });
    expect(w(8)).toMatchObject({ lviMillis: 1505, gentrified: true });
    expect(w(5).lviMillis).toBe(2500);
    expect(w(6).lviMillis).toBe(400);
    expect(ofType(ev, "property/wardFlag").map((e) => [e.ward, e.flag])).toEqual([[2, "blighted"], [3, "blighted"], [5, "gentrified"], [6, "blighted"], [8, "gentrified"]]);
    // a Blighted ward loses a further 4%
    withCtx(eng, s, (ctx) => updateIndices(s, ctx));
    expect(w(3).lastDeltaBp).toBe(100 - 400);
    // the foreclosure window is 4 quarters
    s.clock.quarter = 5;
    withCtx(eng, s, (ctx) => updateIndices(s, ctx));
    expect(w(2).blighted).toBe(false);
  });

  it("consumes events' lviShift effects at once and politics' lviShock notices at the next update, exactly once", () => {
    const e2 = propertyEngine({
      events: { ...ZERO_CRIME, effects: [{ seq: 1, target: "property", kind: "lviShift", data: { ward: 7, pctBp: 500 }, source: "gazette:3", quarter: 1, turn: 1, privateTo: null }] },
      politics: { notices: [{ seq: 4, quarter: 1, turn: 1, kind: "lviShock", data: { ward: 6, pctBp: 800 } }] },
    });
    let s = e2.newGame(cfg(2));
    s = act(e2, s, teleport("s0", 2)).state;
    expect(s.modules.property.wards["7"]!.lviMillis).toBe(1050);
    expect(s.modules.property.wards["6"]!.pendingLviBp).toBe(800);
    s = act(e2, s, teleport("s0", 7)).state;
    expect(s.modules.property.wards["7"]!.lviMillis).toBe(1050);
    expect(s.modules.property.wards["6"]!.pendingLviBp).toBe(800);
    expect(s.modules.property.lvi["7"]).toBe(1050);
  });
});
