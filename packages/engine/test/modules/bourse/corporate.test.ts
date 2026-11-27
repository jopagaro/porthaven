import { describe, expect, it } from "vitest";
import { isEngineError, WARDS, type Action, type GameState } from "../../../src/index";
import { fairValueCents, ipoValuation, minOfferPrice, refPriceCents, sharesToControl } from "../../../src/modules/bourse";
import { allocate, aiReservation } from "../../../src/modules/bourse/corporate";
import { inquiryChance, tripBook } from "../../../src/modules/bourse/ops";
import { drawTip } from "../../../src/modules/bourse/quarter";
import { TIP_DECK } from "../../../src/modules/bourse/params";
import { bEngine, apply, bourse, cash, co, endTurn, expectClean, giveCash, nextQuarter, setQuarter, shares, start, tweak } from "./helpers";
import { ctxFor, makeRuntime } from "../../../src/core/runtime";

const ownWard = (s: GameState, seat: string, ward: number) =>
  tweak(s, (d) => {
    for (const sq of WARDS[ward - 1]!.streets) d.lots[sq]!.owner = seat;
  });

describe("IPO your ward (§8.10, GAME_DESIGN §5.5)", () => {
  it("needs quarter 5 and the full charter", () => {
    expect(() => apply(start(), { type: "bourse/ipo", seat: "s0", ward: 1, ticker: "DOC", floatBp: 4900 } as Action)).toThrow(/quarter 5/);
    expect(() => apply(setQuarter(start(), 5), { type: "bourse/ipo", seat: "s0", ward: 1, ticker: "DOC", floatBp: 4900 } as Action)).toThrow(/charter/);
  });

  it("V = 0.8 × assessed + 8 × average rent; 500 shares at V/500; the company owns the deeds; fees to MBP", () => {
    let s = ownWard(setQuarter(start(81), 5), "s0", 1);
    const V = ipoValuation(s, 1);
    // Docks: Wharf Row ƒ60 + Chandler's Lane ƒ80, lots: rent ƒ4/ƒ6 chartered ×2 × 0.4 landings.
    expect(V).toBeCloseTo(0.8 * (6000 + 8000) + 8 * (0.4 * 800 + 0.4 * 1200), 6);
    const c0 = cash(s, "s0");
    const m0 = cash(s, "MBP");
    s = apply(s, { type: "bourse/ipo", seat: "s0", ward: 1, ticker: "DOC", floatBp: 4000 } as Action);
    expect(s.shares.outstanding.DOC).toBe(500);
    expect(s.lots[1]!.owner).toBe("DOC");
    expect(s.lots[3]!.owner).toBe("DOC");
    const sold = shares(s, "ECONOMY", "DOC");
    expect(sold + shares(s, "s0", "DOC")).toBe(500);
    expect(sold).toBeLessThanOrEqual(200);
    const price = co(s, "DOC").listingPriceCents;
    expect(price === Math.floor(V / 500) || price === Math.floor(Math.floor(V / 500) * 0.9)).toBe(true);
    const fee = 20_000 + Math.round(sold * price * 0.05);
    expect(cash(s, "MBP") - m0).toBe(fee);
    expect(cash(s, "s0") - c0).toBe(sold * price - fee);
    expect(bourse(s).order).toContain("DOC");
    expectClean(s);
    // The new company trades, reports and pays like any other.
    s = apply(s, { type: "bourse/buy", seat: "s1", ticker: "DOC", qty: 5 } as Action);
    s = nextQuarter(s);
    expect(co(s, "DOC").earningsHist).toHaveLength(4);
    expectClean(s);
  });

  it("rejects bad tickers and floats", () => {
    const s = ownWard(setQuarter(start(82), 5), "s0", 2);
    expect(() => apply(s, { type: "bourse/ipo", seat: "s0", ward: 2, ticker: "PTC", floatBp: 4000 } as Action)).toThrow(/taken/);
    expect(() => apply(s, { type: "bourse/ipo", seat: "s0", ward: 2, ticker: "tn", floatBp: 4000 } as Action)).toThrow(/three/);
    expect(() => apply(s, { type: "bourse/ipo", seat: "s0", ward: 2, ticker: "TAN", floatBp: 1000 } as Action)).toThrow(/float/);
  });
});

describe("tender offers (§8.10)", () => {
  const ready = () => giveCash(setQuarter(start(91), 5), "s0", 10_000_000);

  it("must be ≥ 10% above market and seek control", () => {
    const s = ready();
    const p = minOfferPrice(s, "HSL");
    expect(p).toBeGreaterThanOrEqual(Math.ceil(1.1 * refPriceCents(s, "HSL")) - 1);
    expect(() => apply(s, { type: "bourse/tenderOffer", seat: "s0", ticker: "HSL", priceCents: p - 100, qty: 251 } as Action)).toThrow(/10%/);
    expect(() => apply(s, { type: "bourse/tenderOffer", seat: "s0", ticker: "HSL", priceCents: p, qty: 100 } as Action)).toThrow(/50%/);
    expect(sharesToControl(s, "s0", "HSL")).toBe(251);
  });

  it("escrows the bid, closes after a quarter, buys pro rata from tenderers, refunds the rest", () => {
    let s = ready();
    const price = Math.ceil(fairValueCents(s, "HSL") * 1.25);
    s = apply(s, { type: "bourse/tenderOffer", seat: "s0", ticker: "HSL", priceCents: price, qty: 300 } as Action);
    expect(cash(s, "ESCROW")).toBe(price * 300);
    const offer = Object.values(bourse(s).offers)[0]!;
    expect(offer.closesQuarter).toBe(6);
    s = nextQuarter(s);
    expect(Object.keys(bourse(s).offers)).toHaveLength(1);
    s = nextQuarter(s);
    expect(Object.keys(bourse(s).offers)).toHaveLength(0);
    expect(cash(s, "ESCROW")).toBe(0);
    // The public tendered everything at a 25% premium over fair (reservations 1.0–1.2×).
    expect(shares(s, "s0", "HSL")).toBe(300);
    expect(bourse(s).lastOfferPrice.HSL).toEqual({ bidder: "s0", priceCents: price });
    expectClean(s);
  });

  it("lapses (refund) if the bidder would not pass 50%", () => {
    let s = ready();
    const price = minOfferPrice(s, "HSL");
    s = tweak(s, (d) => {
      // Fair value far above the bid: the public will not tender.
      (d.modules.bourse as { companies: Record<string, { earningsHist: number[] }> }).companies.HSL!.earningsHist = [500_000, 500_000, 500_000, 500_000];
    });
    const c0 = cash(s, "s0");
    s = apply(s, { type: "bourse/tenderOffer", seat: "s0", ticker: "HSL", priceCents: price, qty: 251 } as Action);
    s = nextQuarter(nextQuarter(s));
    expect(shares(s, "s0", "HSL")).toBe(0);
    expect(cash(s, "ESCROW")).toBe(0);
    expect(Math.abs(cash(s, "s0") - c0)).toBeLessThan(100_000); // only stipends moved
  });

  it("the defender can swallow a poison pill (once) and seek an injunction", () => {
    let s = tweak(ready(), (d) => {
      d.shares.holdings.ECONOMY!.FSI! -= 150;
      d.shares.holdings.s1 = { FSI: 150 };
    });
    const price = Math.ceil(fairValueCents(s, "FSI") * 1.3);
    s = apply(s, { type: "bourse/tenderOffer", seat: "s0", ticker: "FSI", priceCents: price, qty: 251 } as Action);
    s = endTurn(s); // s1's turn
    s = apply(s, { type: "bourse/poisonPill", seat: "s1", ticker: "FSI" } as Action);
    expect(s.shares.outstanding.FSI).toBe(600);
    expect(shares(s, "s1", "FSI")).toBe(150 + 30);
    expect(() => apply(s, { type: "bourse/poisonPill", seat: "s1", ticker: "FSI" } as Action)).toThrow(/already/);
    const offer = Object.values(bourse(s).offers)[0]!;
    s = apply(s, { type: "bourse/injunction", seat: "s1", offer: offer.id } as Action);
    expect(Object.values(bourse(s).offers)[0]!.closesQuarter).toBe(offer.closesQuarter + 1);
    expectClean(s);
  });

  it("a counter-bid must beat the standing offer by 5% and refunds the first bidder", () => {
    let s = giveCash(ready(), "s1", 10_000_000);
    const p = Math.ceil(fairValueCents(s, "PGZ") * 1.2);
    s = apply(s, { type: "bourse/tenderOffer", seat: "s0", ticker: "PGZ", priceCents: p, qty: 251 } as Action);
    s = endTurn(s);
    expect(() => apply(s, { type: "bourse/tenderOffer", seat: "s1", ticker: "PGZ", priceCents: p + 1, qty: 251 } as Action)).toThrow(/5%/);
    s = apply(s, { type: "bourse/tenderOffer", seat: "s1", ticker: "PGZ", priceCents: Math.ceil(p * 1.05), qty: 251 } as Action);
    const offers = Object.values(bourse(s).offers);
    expect(offers).toHaveLength(1);
    expect(offers[0]!.bidder).toBe("s1");
    expect(cash(s, "ESCROW")).toBe(Math.ceil(p * 1.05) * 251);
    expectClean(s);
  });

  it("squeeze-out at 90% buys the rest at the offer price", () => {
    let s = tweak(ready(), (d) => {
      d.shares.holdings.ECONOMY!.CHR! -= 460;
      d.shares.holdings.s0 = { CHR: 460 };
      (d.modules.bourse as { lastOfferPrice: Record<string, unknown> }).lastOfferPrice.CHR = { bidder: "s0", priceCents: 9000 };
    });
    s = apply(s, { type: "bourse/squeezeOut", seat: "s0", ticker: "CHR" } as Action);
    expect(shares(s, "s0", "CHR")).toBe(500);
    expectClean(s);
  });

  it("allocation is exact, never negative, never above a holder's tender", () => {
    expect(allocate(3, [5, 5, 5, 5, 5])).toEqual([1, 1, 1, 0, 0]);
    expect(allocate(10, [3, 3])).toEqual([3, 3]);
    const a = allocate(100, [33, 1, 200, 7]);
    expect(a.reduce((x, y) => x + y, 0)).toBe(100);
    a.forEach((x, i) => expect(x).toBeLessThanOrEqual([33, 1, 200, 7][i]!));
    expect(aiReservation(start(), "s3")).toBeGreaterThanOrEqual(1);
    expect(aiReservation(start(), "s3")).toBeLessThanOrEqual(1.2);
  });
});

describe("payout policy", () => {
  it("only a holder of more than 50% sets the payout; paying 0% with minorities costs Reputation", () => {
    let s = tweak(start(101), (d) => {
      d.shares.holdings.ECONOMY!.MBP! -= 300;
      d.shares.holdings.s0 = { MBP: 300 };
    });
    expect(() => apply(s, { type: "bourse/setPayout", seat: "s1", ticker: "MBP", payoutBp: 0 } as Action)).toThrow(/50%/);
    s = apply(s, { type: "bourse/setPayout", seat: "s0", ticker: "MBP", payoutBp: 0 } as Action);
    expect(co(s, "MBP").payoutBp).toBe(0);
    s = nextQuarter(s);
    expect(bourse(s).reputation.s0).toBe(-2);
  });
});

describe("rumours, reports and the Bourse Commission (§8.12)", () => {
  it("a rumour costs ƒ100 to the Gazette and scandal +3; believed rumours move the crowd", () => {
    let believed = 0;
    for (let seed = 0; seed < 60; seed++) {
      const s0 = start(seed);
      const s = apply(s0, { type: "bourse/rumour", seat: "s0", ticker: "PTC", direction: 1 } as Action);
      expect(cash(s0, "s0") - cash(s, "s0")).toBe(10_000);
      expect(bourse(s).scandal.s0).toBe(3);
      if (bourse(s).rumours[0]!.believed) {
        believed++;
        expect(co(s, "PTC").crowdE9).toBeGreaterThan(0);
      } else expect(co(s, "PTC").crowdE9).toBe(0);
    }
    expect(believed / 60).toBeGreaterThan(0.5);
    expect(believed / 60).toBeLessThan(0.9);
  });

  it("inquiry chance: min(60%, 5% + 2·q/N + 15% rumour + 10% PGZ control), doubled when reported", () => {
    let s = start();
    s = tweak(s, (d) => {
      const t = tripBook(d, "s0", "PTC");
      t.rumourTurn = d.turn.turnNumber;
    });
    const t = bourse(s).trips.s0!.PTC!;
    expect(inquiryChance(s, "s0", "PTC", 50, t)).toBeCloseTo(0.05 + 0.2 + 0.15, 12);
    expect(inquiryChance(s, "s0", "PTC", 400, t)).toBeCloseTo(0.6, 12);
    const r = { ...t, reportedUntilTurn: s.turn.turnNumber + 8, rumourTurn: null };
    expect(inquiryChance(s, "s0", "PTC", 50, r)).toBeCloseTo(2 * 0.25, 12);
  });

  it("a profitable round trip inside 8 rolls is sometimes investigated: profit disgorged + 50% fine", () => {
    let inquiries = 0;
    for (let seed = 0; seed < 40; seed++) {
      let s = giveCash(start(200 + seed), "s0", 5_000_000);
      s = apply(s, { type: "bourse/buy", seat: "s0", ticker: "PGZ", qty: 60 } as Action);
      // A large favourable move before selling.
      s = tweak(s, (d) => {
        (d.modules.bourse as { companies: Record<string, { refE4: number }> }).companies.PGZ!.refE4 *= 1.5;
      });
      s = endTurn(s);
      const before = cash(s, "EXCHEQUER");
      s = apply(s, { type: "bourse/sell", seat: "s0", ticker: "PGZ", qty: 60 } as Action);
      const inq = bourse(s).inquiries;
      if (inq.length) {
        inquiries++;
        expect(Math.abs(inq[0]!.fine - inq[0]!.profit * 0.5)).toBeLessThanOrEqual(0.5);
        expect(before - cash(s, "EXCHEQUER")).toBe(-(inq[0]!.profit + inq[0]!.fine));
        expect(bourse(s).scandal.s0).toBe(10);
      }
      expectClean(s);
    }
    // p = 5% + 2 × 60/500 = 29%
    expect(inquiries).toBeGreaterThan(3);
    expect(inquiries).toBeLessThan(25);
  });

  it("reporting costs ƒ50 and flags the target", () => {
    const s = apply(start(), { type: "bourse/report", seat: "s1", target: "s0", ticker: "PTC" } as Action);
    expect(bourse(s).trips.s0!.PTC!.reportedUntilTurn).toBe(s.turn.turnNumber + 8);
    expect(() => apply(s, { type: "bourse/report", seat: "s1", target: "s1", ticker: "PTC" } as Action)).toThrow();
  });
});

describe("Market Tips (GAME_DESIGN §5.6, §17.3)", () => {
  it("70% are genuine (Speculator 80%); genuine earnings tips surprise the next report", () => {
    let s = start(300);
    const rt = makeRuntime(s, bEngine.modules);
    const ctx = ctxFor(rt, "bourse");
    let genuine = 0;
    const N = 600;
    for (let i = 0; i < N; i++) if (drawTip(s, ctx, "s0", "bourse").genuine) genuine++;
    expect(genuine / N).toBeGreaterThan(0.65);
    expect(genuine / N).toBeLessThan(0.75);
    const tips = bourse(s).tips.s0!;
    for (const t of tips) {
      expect(TIP_DECK.some((c) => c.id === t.card)).toBe(true);
      expect(t.text.includes("{T}")).toBe(false);
    }
  });

  it("landing on the Bourse square draws one when no events module owns the deck", () => {
    let found = false;
    for (let seed = 0; seed < 300 && !found; seed++) {
      let s = start(seed);
      for (let k = 0; k < 12 && !found; k++) {
        s = endTurn(s);
        if (Object.values(bourse(s).tips).some((l) => (l?.length ?? 0) > 0)) found = true;
      }
    }
    expect(found).toBe(true);
  });
});

describe("internal actions for other modules", () => {
  function dispatch(s: GameState, a: Record<string, unknown>): GameState {
    const d = tweak(s, () => {});
    const rt = makeRuntime(d, bEngine.modules);
    ctxFor(rt, "events").dispatch(a as unknown as Action);
    return d;
  }

  it("players cannot send them", () => {
    try {
      apply(start(), { type: "bourse/shock", ticker: "PTC", bp: 1000, target: "price" } as unknown as Action);
      throw new Error("no");
    } catch (e) {
      expect(isEngineError(e) && e.code).toBe("ILLEGAL_ACTION");
    }
  });

  it("shock, sigma, maintenance, fixed cost, tariff, levy, municipalise", () => {
    let s = start();
    const p0 = co(s, "PTC").refE4;
    s = dispatch(s, { type: "bourse/shock", ticker: "PTC", bp: -1000, target: "price" });
    expect(co(s, "PTC").refE4 / p0).toBeCloseTo(0.9, 6);
    s = dispatch(s, { type: "bourse/shock", ticker: null, bp: 500, target: "quarterEnd" });
    expect(co(s, "CHR").pendingShockE9).toBeGreaterThan(0);
    s = dispatch(s, { type: "bourse/sigma", multMilli: 2000, quarters: 1 });
    expect(bourse(s).sigmaMultUntilQuarter).toBe(1);
    s = dispatch(s, { type: "bourse/maintenance", bp: 4000, turns: 0 });
    expect(bourse(s).maintenanceOverrideBp).toBe(4000);
    s = dispatch(s, { type: "bourse/fixedCost", ticker: "HSL", cents: 10_000 });
    expect(co(s, "HSL").fixedCostAdj).toBe(10_000);
    const f0 = fairValueCents(s, "PWW");
    s = dispatch(s, { type: "bourse/expectedTariff", ticker: "PWW", multMilli: 1300 });
    expect(fairValueCents(s, "PWW")).toBeGreaterThan(f0);
    s = dispatch(s, { type: "bourse/rateFreeze", ticker: "PWW", quarters: 4 });
    expect(() => dispatch(s, { type: "bourse/tariff", ticker: "PWW", multMilli: 1200 })).toThrow(/frozen/);
    s = dispatch(s, { type: "bourse/tariff", ticker: "PWW", multMilli: 900 });
    expect(co(s, "PWW").tariffMilli).toBe(900);
    s = apply(s, { type: "bourse/buy", seat: "s2", ticker: "GLC", qty: 10 } as Action);
    s = dispatch(s, { type: "bourse/municipalise", ticker: "GLC", fairBp: 9000 });
    expect(shares(s, "EXCHEQUER", "GLC")).toBe(500);
    expect(() => apply(s, { type: "bourse/buy", seat: "s2", ticker: "GLC", qty: 1 } as Action)).toThrow(/municipal/);
    expectClean(s);
  });
});
