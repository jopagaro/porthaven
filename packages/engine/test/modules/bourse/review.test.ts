/**
 * Adversarial review of the bourse module: each block pins a defect found against
 * GAME_DESIGN.md / ECONOMY_MATH.md (or a missing golden example) so it stays fixed.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { WARDS, type Action, type GameEvent, type GameState } from "../../../src/index";
import { fairValueCents, refPriceCents } from "../../../src/modules/bourse";
import { pnlFairValueCents, pnlInputs } from "../../../src/modules/bourse/company";
import { ipoEligibility } from "../../../src/modules/bourse/corporate";
import { tripBook } from "../../../src/modules/bourse/ops";
import { PX } from "../../../src/modules/bourse/params";
import { bEngine, apply, bourse, cash, co, endTurn, expectClean, giveCash, setRef, shares, start, tweak } from "./helpers";

type Journal = Extract<GameEvent, { type: "core/journal" }>;

function run(s: GameState, a: Action): { state: GameState; events: GameEvent[] } {
  const r = bEngine.apply(s, a);
  return { state: r.state, events: r.events };
}

function postedTotal(events: GameEvent[], reason: string): number {
  let v = 0;
  for (const e of events) if (e.type === "core/journal" && (e as Journal).entry.reason === reason) for (const p of (e as Journal).entry.postings) v += p.cents;
  return v;
}

/** End turns (collecting events) until `n` turns have passed. */
function turns(s: GameState, n: number): { state: GameState; events: GameEvent[] } {
  const events: GameEvent[] = [];
  let done = 0;
  let g = 0;
  while (done < n && g++ < 400) {
    const legal = bEngine.legalActions(s, s.turn.active);
    const a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn")!;
    const r = bEngine.apply(s, a);
    events.push(...r.events);
    if (a.type === "core/endTurn") done++;
    s = r.state;
  }
  return { state: s, events };
}

function toQuarterEnd(s: GameState): { state: GameState; events: GameEvent[] } {
  const events: GameEvent[] = [];
  const q = s.clock.quarter;
  let g = 0;
  while (s.clock.quarter === q && g++ < 400) {
    const legal = bEngine.legalActions(s, s.turn.active);
    const a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn")!;
    const r = bEngine.apply(s, a);
    events.push(...r.events);
    s = r.state;
  }
  return { state: s, events };
}

const ownWard = (s: GameState, seat: string, ward: number) =>
  tweak(s, (d) => {
    for (const sq of WARDS[ward - 1]!.streets) d.lots[sq]!.owner = seat;
  });

// ---------------------------------------------------------------------------------------------

describe("GAME_DESIGN §3.2 / §5.5: nothing is locked, every instrument is open from the first turn", () => {
  it("short selling works in quarter 1", () => {
    const s = apply(giveCash(start(501), "s0", 1_000_000), { type: "bourse/short", seat: "s0", ticker: "HSL", qty: 10 } as Action);
    expect(Object.values(s.positions).some((p) => p.kind === "short" && p.status === "open")).toBe(true);
    expectClean(s);
  });

  it("tender offers work in quarter 1", () => {
    let s = giveCash(start(502), "s0", 10_000_000);
    const price = Math.ceil(refPriceCents(s, "HSL") * 1.2);
    s = apply(s, { type: "bourse/tenderOffer", seat: "s0", ticker: "HSL", priceCents: price, qty: 251 } as Action);
    expect(Object.values(bourse(s).offers)).toHaveLength(1);
    expectClean(s);
  });

  it("player bonds and IPOs carry no quarter gate", () => {
    let s = start(503);
    s = apply(s, { type: "bourse/issueBond", seat: "s0", units: 2, quarters: 8 } as Action);
    expect(Object.values(s.bonds.issues).some((b) => b.issuer === "s0")).toBe(true);
    const chk = ipoEligibility(ownWard(start(504), "s0", 1), "s0", 1);
    expect(chk).toEqual({ ok: true, reason: "" });
    expectClean(s);
  });
});

describe("opening bell cannot buy below the market", () => {
  it("a later seat pays at least the current mid once the market has moved above the listing price", () => {
    let s = setRef(start(510), "PTC", 6000); // the market has risen 20% since the listing (ticks, earlier trades)
    const c0 = cash(s, "s2");
    const nw0 = bEngine.netWorth(s, "s2");
    s = apply(s, { type: "bourse/openingBell", seat: "s2", ticker: "PTC", qty: 8 } as Action);
    expect(c0 - cash(s, "s2")).toBeGreaterThanOrEqual(8 * 6000);
    // Never a free gain in net worth (liquidation basis).
    expect(bEngine.netWorth(s, "s2")).toBeLessThan(nw0);
    expectClean(s);
  });
});

describe("carry accrues pro rata (ECONOMY_MATH §3 τ): no free intra-quarter margin or shorts", () => {
  it("a short opened and covered inside a quarter pays the 1.5% fee for the time it was open", () => {
    let s = giveCash(start(520), "s0", 2_000_000);
    s = apply(s, { type: "bourse/short", seat: "s0", ticker: "MBP", qty: 20 } as Action);
    s = turns(s, 8).state; // τ = 8/16
    const ref = co(s, "MBP").refE4 / PX;
    const r = run(s, { type: "bourse/cover", seat: "s0", ticker: "MBP", qty: 20 } as Action);
    const fee = postedTotal(r.events, "bourse:shortFee");
    expect(fee).toBeGreaterThan(0);
    expect(Math.abs(fee - 0.015 * ref * 20 * 0.5)).toBeLessThanOrEqual(0.015 * ref * 20 * 0.5 * 0.25 + 1);
    expectClean(r.state);
  });

  it("a short opened on the last turn of the quarter pays only that last sixteenth at quarter end", () => {
    let s = giveCash(start(521), "s0", 2_000_000);
    s = turns(s, 15).state; // τ = 15/16, s3's turn
    expect(s.clock.turnsThisQuarter).toBe(15);
    s = apply(s, { type: "bourse/short", seat: "s0", ticker: "MBP", qty: 20 } as Action);
    const ref = co(s, "MBP").refE4 / PX;
    const r = toQuarterEnd(s);
    const fee = postedTotal(r.events, "bourse:shortFee");
    expect(fee).toBeGreaterThan(0);
    expect(fee).toBeLessThan(0.015 * ref * 20 * 0.2);
    expectClean(r.state);
  });

  it("a margin loan repaid mid-quarter pays (base + 3%)/4 for the time it was out", () => {
    let s = giveCash(start(522), "s0", 0);
    s = apply(s, { type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 20, borrow: 40_000 } as Action);
    s = turns(s, 8).state;
    s = giveCash(s, "s0", 100_000);
    const r = run(s, { type: "bourse/repayMargin", seat: "s0", ticker: "PTC", cents: 40_000 } as Action);
    const interest = postedTotal(r.events, "bourse:marginInterest");
    const want = (40_000 * (400 + 300)) / 40000 * 0.5; // ƒ3.50
    expect(Math.abs(interest - want)).toBeLessThanOrEqual(1);
    expectClean(r.state);
  });

  it("a loan held the whole quarter still pays exactly one quarter's interest", () => {
    let s = giveCash(start(523), "s0", 0);
    s = apply(s, { type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 20, borrow: 40_000 } as Action);
    const r = toQuarterEnd(s);
    expect(postedTotal(r.events, "bourse:marginInterest")).toBe(700); // 40,000 × 7% / 4
    expectClean(r.state);
  });
});

describe("poison pill dilutes instead of printing value", () => {
  it("P_ref scales by N/(N+100): the company's value is unchanged and the bidder is diluted", () => {
    let s = tweak(giveCash(start(530), "s0", 10_000_000), (d) => {
      d.shares.holdings.ECONOMY!.FSI! -= 150;
      d.shares.holdings.s1 = { FSI: 150 };
    });
    const price = Math.ceil(fairValueCents(s, "FSI") * 1.3);
    s = apply(s, { type: "bourse/tenderOffer", seat: "s0", ticker: "FSI", priceCents: price, qty: 251 } as Action);
    s = endTurn(s);
    const ref0 = co(s, "FSI").refE4 / PX;
    const nw0 = bEngine.netWorth(s, "s1");
    s = apply(s, { type: "bourse/poisonPill", seat: "s1", ticker: "FSI" } as Action);
    const ref1 = co(s, "FSI").refE4 / PX;
    expect(ref1 * 600).toBeCloseTo(ref0 * 500, 0);
    // The defender's 150 → 180 shares are worth what 150 were (no bidder stake to take value from yet).
    expect(Math.abs(bEngine.netWorth(s, "s1") - nw0)).toBeLessThan(0.02 * nw0);
    expectClean(s);
  });
});

describe("squeeze-out is part of the tender offer, not a perpetual option", () => {
  it("a stale offer price cannot be used years later", () => {
    let s = tweak(giveCash(start(540), "s0", 10_000_000), (d) => {
      d.shares.holdings.ECONOMY!.CHR! -= 460;
      d.shares.holdings.s0 = { CHR: 460 };
      d.clock.quarter = 9;
      (d.modules.bourse as { lastOfferPrice: Record<string, unknown> }).lastOfferPrice.CHR = { bidder: "s0", priceCents: 4000, quarter: 2 };
    });
    expect(() => apply(s, { type: "bourse/squeezeOut", seat: "s0", ticker: "CHR" } as Action)).toThrow(/lapsed/);
    s = tweak(s, (d) => {
      (d.modules.bourse as { lastOfferPrice: Record<string, { quarter: number }> }).lastOfferPrice.CHR!.quarter = 8;
    });
    s = apply(s, { type: "bourse/squeezeOut", seat: "s0", ticker: "CHR" } as Action);
    expect(shares(s, "s0", "CHR")).toBe(500);
    expectClean(s);
  });
});

describe("insider trading (GAME_DESIGN §5.3): more than 50 shares within the turn, however split", () => {
  function withTip(seed: number): GameState {
    return tweak(giveCash(start(seed), "s0", 5_000_000), (d) => {
      (d.modules.bourse as { tips: Record<string, unknown[]> }).tips.s0 = [
        { id: "TIPx", card: 1, text: "", ticker: "PTC", direction: 1, genuine: true, source: "bourse", drawnTurn: d.turn.turnNumber, drawnQuarter: d.clock.quarter, revealsShort: null },
      ];
    });
  }

  it("two 30-share orders on a genuine tip are checked like one 60-share order", () => {
    let hits = 0;
    let small = 0;
    for (let seed = 0; seed < 80; seed++) {
      let s = withTip(600 + seed);
      s = apply(s, { type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 30 } as Action);
      const one = bourse(s).inquiries.length;
      if (one) small++;
      s = apply(s, { type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 30 } as Action);
      if (bourse(s).inquiries.length > one) hits++;
      expectClean(s);
    }
    expect(small).toBe(0); // 30 shares alone is under the threshold
    expect(hits).toBeGreaterThan(1); // 10% of 80
    expect(hits).toBeLessThan(20);
  });
});

describe("Bourse Commission (§8.12): q is the size of the round trip, not of each closing slice", () => {
  it("dumping a 100-share pump one share at a time faces the 100-share inquiry odds (45%)", () => {
    let inquiries = 0;
    for (let seed = 0; seed < 40; seed++) {
      let s = tweak(start(700 + seed), (d) => {
        d.shares.holdings.ECONOMY!.PGZ! -= 100;
        d.shares.holdings.s0 = { PGZ: 100 };
      });
      s = tweak(s, (d) => {
        tripBook(d, "s0", "PGZ").buys.push({ turn: d.turn.turnNumber, qty: 100, cost: 100_000 });
      });
      s = apply(s, { type: "bourse/sell", seat: "s0", ticker: "PGZ", qty: 1 } as Action);
      if (bourse(s).inquiries.length) inquiries++;
      expectClean(s);
    }
    expect(inquiries).toBeGreaterThan(8);
  });
});

describe("margin forced liquidation (§13.5): the ratio is back to ≥ 50% or the position is closed", () => {
  it("holds for any call price", () => {
    fc.assert(
      fc.property(fc.integer({ min: 2700, max: 3500 }), (px) => {
        let s = tweak(start(800), (d) => {
          const c = (d.modules.bourse as { companies: Record<string, { refE4: number; tempE9: number }> }).companies.PTC!;
          c.refE4 = px * PX;
          c.tempE9 = 0;
          d.shares.holdings.ECONOMY!.PTC! -= 40;
          d.shares.holdings.s0 = { PTC: 40 };
          d.positions.P900 = {
            id: "P900",
            kind: "margin",
            module: "bourse",
            creditor: "MBP",
            debtor: "s0",
            principal: 100_000,
            collateral: { kind: "shares", ticker: "PTC", qty: 40 },
            seniority: "secured",
            status: "open",
            openedQuarter: 1,
            terms: { ticker: "PTC", spreadBp: 300 },
          };
          (d.modules.bourse as { marginCalls: Record<string, number> }).marginCalls.P900 = d.turn.turnNumber - 1;
        });
        const r = turns(s, 1);
        const ev = r.events.find((e) => e.type === "bourse/forcedLiquidation") as Extract<GameEvent, { type: "bourse/forcedLiquidation" }> | undefined;
        expect(ev).toBeDefined();
        expect(ev!.ratioAfterBp).toBeGreaterThanOrEqual(5000);
        expectClean(r.state);
      }),
      { numRuns: 15 },
    );
  });
});

describe("missing golden examples (ECONOMY_MATH §8.2 calibration table)", () => {
  const lvi = (docks: number) => (d: GameState) => {
    (d.modules as unknown as Record<string, unknown>).property = { lviMilli: [docks, 1000, 1000, 1000, 1000, 1000, 1000, 1000] };
  };

  it("HSL: mid ƒ64.38 (B 40, Docks LVI 1.10) and late ƒ85.29 (B 100, LVI 1.20)", () => {
    const mid = tweak(start(), lvi(1100));
    const late = tweak(start(), lvi(1200));
    expect(Math.abs(pnlFairValueCents(mid, "HSL", { ...pnlInputs(mid), B: 40 }) / 6438 - 1)).toBeLessThan(0.001);
    expect(Math.abs(pnlFairValueCents(late, "HSL", { ...pnlInputs(late), B: 100 }) / 8529 - 1)).toBeLessThan(0.001);
  });

  it("PGZ: mid ƒ63.59 (B 40, 1 scandal story, 2 big movers) and late ƒ95.05 (B 100, 2 stories, 2 movers)", () => {
    const set = (stories: number) => (d: GameState) => {
      const k = (d.modules.bourse as { counters: { scandalStories: number; bigMovers: number } }).counters;
      k.scandalStories = stories;
      k.bigMovers = 2;
    };
    const mid = tweak(start(), set(1));
    const late = tweak(start(), set(2));
    expect(Math.abs(pnlFairValueCents(mid, "PGZ", { ...pnlInputs(mid), B: 40 }) / 6359 - 1)).toBeLessThan(0.001);
    expect(Math.abs(pnlFairValueCents(late, "PGZ", { ...pnlInputs(late), B: 100 }) / 9505 - 1)).toBeLessThan(0.001);
  });

  it("FSI starts at ƒ45 and the start column holds for every cyclical", () => {
    const s = start();
    for (const [t, want] of [["PTC", 5000], ["FSI", 4500], ["HSL", 5000], ["MBP", 7000], ["PGZ", 4000], ["CHR", 8000]] as const)
      expect(Math.abs(fairValueCents(s, t) / want - 1)).toBeLessThan(1e-4);
  });
});
