/**
 * Rules edition 3 on the Bourse (docs/MULTIPLAYER_ECONOMY.md §2, M1 rules 5–10): the random opening
 * phase, town-sized 100-share companies, the 7–16 multiple with company cash, own-turn trading with
 * linear impact and no spread or trade crowd, the price on the slip, the Full Exchange setting,
 * tenders priced on the market at the offer, and no Monopolist. Editions 1–2 are untouched.
 */
import { describe, expect, it } from "vitest";
import {
  MODULES,
  createEngine,
  isEngineError,
  makeConfig,
  type Action,
  type ConfigInput,
  type GameConfig,
  type GameState,
} from "../../../src/index";
import { fairValueCents, midPriceCents, peCyclical, quarterPnl, refPriceCents } from "../../../src/modules/bourse";
import { openingListingCents } from "../../../src/modules/bourse";
import { netCashPerShare } from "../../../src/modules/bourse/company";
import { closeOffer } from "../../../src/modules/bourse/corporate";
import { stockPrices } from "../../../src/modules/bourse/quarter";
import { commissionSits } from "../../../src/modules/bourse/ops";
import { E3_DEPTH_CENTS, FULL_EXCHANGE_OFF } from "../../../src/modules/bourse/edition3";
import { OPENING_PHASES, openingPoint, marketExpectedPath, START_POINT, startPointOf } from "../../../src/modules/macro";
import { isMonopolist, propertyModule } from "../../../src/modules/property";
import { ctxFor, makeRuntime } from "../../../src/core/runtime";
import { bEngine, apply, applyOnTurn, bourse, cash, co, expectClean, giveCash, onFloor, shares, start, tweak } from "./helpers";

/** A 4-seat game of human seats under `rulesVersion` (3 unless given). */
function cfg3(seed: number, rules: ConfigInput["rules"] = {}, rulesVersion = 3, seats = 4, extra: Partial<GameConfig> = {}): GameConfig {
  const base = makeConfig({ seatCount: seats, seed, rules, seats: Array.from({ length: seats }, (_, i) => ({ kind: "human" as const, name: `P${i}` })) });
  return { ...base, ...extra, rulesVersion };
}
function start3(seed = 7, rules: ConfigInput["rules"] = {}, engine = bEngine): GameState {
  return engine.newGame(cfg3(seed, rules));
}
/** A seed whose game opens in `phase` (edition 3). */
function seedFor(phase: string): number {
  for (let s = 1; s < 500; s++) if (openingPoint({ seed: s, rulesVersion: 3 }).phase === phase) return s;
  throw new Error(`no seed opens in ${phase}`);
}
function code(f: () => unknown): string {
  try {
    f();
  } catch (e) {
    if (isEngineError(e)) return e.code;
    throw e;
  }
  return "OK";
}

const PRINTED: Record<string, number> = { PTC: 1750, PWW: 2100, GLC: 1925, FSI: 1575, HSL: 1750, MBP: 2450, PGZ: 1400, CHR: 2800 };

// ---------------------------------------------------------------------------- editions

describe("editions 1–2 are untouched", () => {
  it("a rulesVersion 2 game lists 500-share companies at today's prices and opens in Expansion at 4%", () => {
    const s = bEngine.newGame(cfg3(7, {}, 2));
    for (const t of Object.keys(PRINTED)) expect(s.shares.outstanding[t]).toBe(500);
    expect(co(s, "PTC").listingPriceCents).toBe(5000);
    expect(cash(s, "PTC")).toBe(200_000);
    expect(s.modules.macro.phase).toBe("expansion");
    expect(s.modules.macro.baseBp).toBe(400);
    expect((s.modules.macro as { opening?: unknown }).opening).toBeUndefined();
    // the Full Exchange setting means nothing before edition 3
    const off = bEngine.newGame(cfg3(7, { fullExchange: false }, 2));
    expect(code(() => applyOnTurn(off, { type: "bourse/short", seat: "s1", ticker: "PTC", qty: 5 } as Action))).toBe("OK");
    // and shares still trade off-turn
    expect(code(() => apply(off, { type: "bourse/buy", seat: "s1", ticker: "PTC", qty: 5 } as Action))).toBe("OK");
  });

  it("the same seed replays identically under edition 2 and differently under edition 3", () => {
    const a = bEngine.newGame(cfg3(11, {}, 2));
    const b = bEngine.newGame(cfg3(11, {}, 2));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(start3(11).shares.outstanding.PTC).toBe(100);
  });
});

// ---------------------------------------------------------------------------- rule 5: the opening phase

describe("rule 5: the cycle opens in a random, announced phase", () => {
  it("draws Recovery, Expansion, Boom or Contraction from the seed (never Overheating or Bust), at the phase's target rate", () => {
    const seen: Record<string, number> = {};
    for (let seed = 1; seed <= 400; seed++) {
      const o = openingPoint({ seed, rulesVersion: 3 });
      seen[o.phase] = (seen[o.phase] ?? 0) + 1;
      expect(o.ageInPhase).toBe(1);
      expect(o.baseBp).toBe({ recovery: 200, expansion: 400, boom: 500, contraction: 700 }[o.phase as "boom"]);
    }
    expect(Object.keys(seen).sort()).toEqual([...OPENING_PHASES].sort());
    for (const p of OPENING_PHASES) expect(seen[p]!).toBeGreaterThan(60);
    expect(openingPoint({ seed: 5, rulesVersion: 2 })).toEqual({ phase: "expansion", ageInPhase: 1, baseBp: 400 });
  });

  it("is written to the macro state, the history and the opening minutes, and announced at the start", () => {
    const seed = seedFor("boom");
    const r = bEngine.start(cfg3(seed));
    const m = r.state.modules.macro;
    expect(m.phase).toBe("boom");
    expect(m.baseBp).toBe(500);
    expect(m.opening).toEqual({ phase: "boom", baseBp: 500 });
    expect(m.history[0]).toMatchObject({ quarter: 1, phase: "boom", baseBp: 500, cause: "start" });
    expect(m.minutes).toMatch(/opening statement: the economy stands in Boom\. Bank Rate set at 5\.00%/);
    const ev = r.events.find((e) => e.type === "macro/openingPhase") as { phase: string; baseBp: number } | undefined;
    expect(ev).toMatchObject({ phase: "boom", baseBp: 500 });
    // the market's belief starts from the announced point, not from Expansion
    expect(startPointOf(m)).toEqual({ phase: "boom", ageInPhase: 1, baseBp: 500 });
    expect(startPointOf(bEngine.newGame(cfg3(seed, {}, 2)).modules.macro)).toEqual(START_POINT);
    expect(marketExpectedPath(m)[0]).not.toBeCloseTo(marketExpectedPath(bEngine.newGame(cfg3(seed, {}, 2)).modules.macro)[0]!, 6);
  });

  it("prices the cyclical listings for the opening phase (× P/E ÷ 12); utilities list as printed", () => {
    for (const phase of OPENING_PHASES) {
      const s = start3(seedFor(phase));
      const o = openingPoint(s.config);
      const k = peCyclical(o.baseBp, o.phase, true) / 12;
      for (const [t, px] of Object.entries(PRINTED)) {
        const want = t === "PWW" || t === "GLC" ? px : px * k;
        expect(Math.abs(co(s, t).listingPriceCents - want)).toBeLessThanOrEqual(0.5 + 1e-9);
        expect(openingListingCents(s.config, t, px)).toBe(co(s, t).listingPriceCents);
      }
    }
    // at Expansion the listings are the §2 table exactly (ƒ14–28)
    const ex = start3(seedFor("expansion"));
    for (const [t, px] of Object.entries(PRINTED)) expect(co(ex, t).listingPriceCents).toBe(px);
  });
});

// ---------------------------------------------------------------------------- rule 6: company size

describe("rule 6: eight companies of 100 shares at 1.5 wards (× 0.07)", () => {
  it("100 shares each, paid-in capital ƒ140", () => {
    const s = start3(seedFor("expansion"));
    for (const t of Object.keys(PRINTED)) {
      expect(s.shares.outstanding[t]).toBe(100);
      expect(shares(s, "ECONOMY", t)).toBe(100);
      expect(cash(s, t)).toBe(14_000);
    }
    expectClean(s);
  });

  it("every P&L line but interest is 0.07 of today's company in the same economy", () => {
    const seed = seedFor("expansion");
    const s2 = bEngine.newGame(cfg3(seed, {}, 2));
    const s3 = start3(seed);
    for (const t of Object.keys(PRINTED)) {
      const a = quarterPnl(s2, t);
      const b = quarterPnl(s3, t);
      expect(b.revenueCash).toBeCloseTo(a.revenueCash * 0.07, 6);
      expect(b.costs).toBeCloseTo(a.costs * 0.07, 6);
      expect(b.ebt + b.interest).toBeCloseTo((a.ebt + a.interest) * 0.07, 6);
    }
  });

  it("51 shares chair a company: the Chair sets the dividend", () => {
    let s = start3(seedFor("expansion"));
    s = tweak(s, (d) => {
      d.shares.holdings.s0 = { CHR: 51 };
      d.shares.holdings.ECONOMY!.CHR = 49;
    });
    s = applyOnTurn(s, { type: "bourse/setPayout", seat: "s0", ticker: "CHR", payoutBp: 10000 } as Action);
    expect(co(s, "CHR").payoutBp).toBe(10000);
    const t = tweak(s, (d) => {
      d.shares.holdings.s0 = { CHR: 50 };
      d.shares.holdings.ECONOMY!.CHR = 50;
    });
    expect(code(() => applyOnTurn(t, { type: "bourse/setPayout", seat: "s0", ticker: "CHR", payoutBp: 0 } as Action))).toBe("ILLEGAL_ACTION");
  });
});

// ---------------------------------------------------------------------------- rule 7: fair value

describe("rule 7: fair value = earnings × a 7–16 multiple + the share of company cash", () => {
  it("the cyclical multiple is held in 7–16 (edition 2 keeps its 3% floor)", () => {
    for (const ph of ["recovery", "expansion", "boom", "overheating", "contraction", "bust"] as const)
      for (let b = 0; b <= 2000; b += 100) {
        const pe = peCyclical(b, ph, true);
        expect(pe).toBeGreaterThanOrEqual(7 - 1e-9);
        expect(pe).toBeLessThanOrEqual(16 + 1e-9);
      }
    expect(peCyclical(900, "overheating", true)).toBeCloseTo(16, 9);
    expect(peCyclical(300, "bust", true)).toBeCloseTo(7, 9);
    expect(peCyclical(900, "overheating")).toBeCloseTo(20, 9);
  });

  it("spare cash (above the ƒ70 reserve, less company loans) counts per share", () => {
    const s = start3(seedFor("expansion"));
    // at the start: (ƒ140 − ƒ70) / 100 shares = ƒ0.70 a share
    expect(netCashPerShare(s, "PTC")).toBeCloseTo(70, 9);
    const f0 = fairValueCents(s, "PTC");
    const rich = tweak(s, (d) => {
      d.ledger.cash.PTC! += 100_000;
      d.ledger.cash.ECONOMY! -= 100_000;
    });
    expect(fairValueCents(rich, "PTC") - f0).toBeCloseTo(1000, 6); // ƒ1,000 / 100 shares
    // the earnings are calibrated net of that cash, so fair value opens at the listing price (review 3 #16)
    expect(f0).toBeCloseTo(PRINTED.PTC!, 0);
  });

  it("the price closes a quarter of the gap to fair value at the quarter-end", () => {
    const s = tweak(start3(seedFor("expansion")), (d) => {
      d.ledger.cash.PWW! += 500_000; // ƒ50 a share of spare cash: fair value well above the price
      d.ledger.cash.ECONOMY! -= 500_000;
    });
    const before = co(s, "PWW").refE4 / 10_000;
    const fair = fairValueCents(s, "PWW");
    expect(fair).toBeGreaterThan(before * 2);
    const rt = makeRuntime(s, bEngine.modules);
    stockPrices(s, ctxFor(rt, "bourse"));
    expect(co(s, "PWW").refE4 / 10_000).toBeCloseTo(before * Math.pow(fair / before, 0.25), 2);
  });
});

// ---------------------------------------------------------------------------- rule 8: trading

describe("rule 8: own-turn trading, 1% a side, ƒ100 moves 1%, no spread, no trade crowd", () => {
  it("linear impact with exact averages, no spread, 1% commission", () => {
    const s = start3(seedFor("expansion"));
    const mid = 2450; // MBP
    const r = bEngine.apply(s, { type: "bourse/buy", seat: s.turn.active, ticker: "MBP", qty: 10 } as Action);
    const ev = r.events.find((e) => e.type === "bourse/trade") as { avgPriceCents: number; notional: number; commission: number };
    const I = (10 * mid) / E3_DEPTH_CENTS; // ƒ245 → 2.45%
    const avg = (mid * (Math.exp(I) - 1)) / I;
    expect(ev.notional).toBe(Math.round(avg * 10));
    expect(ev.commission).toBe(Math.round(ev.notional * 0.01));
    // a quarter of the push stays in P_ref; the rest is temporary
    expect(refPriceCents(r.state, "MBP")).toBe(Math.round(mid * Math.exp(0.25 * I)));
    expect(midPriceCents(r.state, "MBP")).toBe(Math.round(mid * Math.exp(I)));
    // no trade crowd
    expect(co(r.state, "MBP").crowdE9).toBe(0);
  });

  it("nothing is charged on the Bourse square", () => {
    const s = onFloor(start3(seedFor("expansion")));
    const r = bEngine.apply(s, { type: "bourse/buy", seat: s.turn.active, ticker: "PGZ", qty: 5 } as Action);
    const ev = r.events.find((e) => e.type === "bourse/trade") as { commission: number };
    expect(ev.commission).toBe(0);
  });

  it("shares trade on your own turn only; tendering into a bid still happens off-turn", () => {
    const s = start3(seedFor("expansion"));
    const other = s.seats.find((x) => x.id !== s.turn.active)!.id;
    for (const type of ["bourse/buy", "bourse/sell", "bourse/short", "bourse/cover"])
      expect(code(() => bEngine.apply(s, { type, seat: other, ticker: "PTC", qty: 1 } as Action))).toBe("NOT_YOUR_TURN");
    // the Docket greys the lines with the reason
    const d = bEngine.fullDocket(s, other).filter((x) => x.action.type === "bourse/buy");
    expect(d.length).toBeGreaterThan(0);
    expect(d.every((x) => x.available === false && /your turn/i.test(x.reason ?? ""))).toBe(true);
    expect(code(() => bEngine.apply(s, { type: "bourse/buy", seat: s.turn.active, ticker: "PTC", qty: 1 } as Action))).toBe("OK");
  });

  it("an order carries the price it was shown and is refused, with the new price, if it moved", () => {
    let s = start3(seedFor("expansion"));
    const seat = s.turn.active;
    const px = midPriceCents(s, "HSL");
    s = bEngine.apply(s, { type: "bourse/buy", seat, ticker: "HSL", qty: 2, priceCents: px } as Action).state;
    expect(shares(s, seat, "HSL")).toBe(2);
    // the same slip again: the price has moved with the first order
    let msg = "";
    try {
      bEngine.apply(s, { type: "bourse/buy", seat, ticker: "HSL", qty: 2, priceCents: px } as Action);
    } catch (e) {
      if (!isEngineError(e)) throw e;
      expect(e.code).toBe("BOURSE_PRICE_MOVED");
      msg = e.message;
    }
    const now = midPriceCents(s, "HSL");
    expect(msg).toContain(`ƒ${(now / 100).toFixed(2)} a share now`);
    // the Docket's lines carry the current price, so they apply
    const line = bEngine.docket(s, seat).find((x) => x.action.type === "bourse/sell" && x.available !== false)!;
    expect((line.action as { priceCents?: number }).priceCents).toBe(now);
    expect(code(() => bEngine.apply(s, line.action))).toBe("OK");
  });

  it("the standard lots are 1 and 5 shares", () => {
    const s = start3(seedFor("expansion"));
    const lots = new Set(bEngine.docket(s, s.turn.active).filter((x) => x.action.type === "bourse/buy" && !(x.action as { borrow?: number }).borrow).map((x) => (x.action as { qty: number }).qty));
    expect([...lots].sort()).toEqual([1, 5]);
  });
});

// ---------------------------------------------------------------------------- the Full Exchange setting

describe("the Full Exchange setting (on by default)", () => {
  it("default on: shorts, margin, the opening bell, rumours, the Commission and seat bonds are in play", () => {
    const s = giveCash(start3(seedFor("expansion")), "s0", 1_000_000);
    expect(commissionSits(s)).toBe(true);
    expect(code(() => applyOnTurn(s, { type: "bourse/short", seat: "s0", ticker: "PTC", qty: 2 } as Action))).toBe("OK");
    expect(code(() => applyOnTurn(s, { type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 4, borrow: 2000 } as Action))).toBe("OK");
    expect(code(() => applyOnTurn(s, { type: "bourse/rumour", seat: "s0", ticker: "PGZ", direction: 1 } as Action))).toBe("OK");
    expect(code(() => applyOnTurn(s, { type: "bourse/openingBell", seat: "s0", ticker: "PGZ", qty: 2 } as Action))).toBe("OK");
  });

  it("off: each is refused with a plain reason, and the Docket does not offer them", () => {
    const s = giveCash(start3(seedFor("expansion"), { fullExchange: false }), "s0", 1_000_000);
    expect(commissionSits(s)).toBe(false);
    const refused: Action[] = [
      { type: "bourse/short", seat: "s0", ticker: "PTC", qty: 2 },
      { type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 4, borrow: 2000 },
      { type: "bourse/openingBell", seat: "s0", ticker: "PGZ", qty: 2 },
      { type: "bourse/rumour", seat: "s0", ticker: "PGZ", direction: 1 },
      { type: "bourse/report", seat: "s0", target: "s1", ticker: "PTC" },
      { type: "bourse/issueBond", seat: "s0", units: 1, quarters: 8 },
      { type: "bourse/issueBond", seat: "s0", units: 1, quarters: 8, issuer: "PTC" },
      { type: "bourse/ipo", seat: "s0", ward: 1, ticker: "DOC", floatBp: 4900 },
      { type: "bourse/poisonPill", seat: "s0", ticker: "PTC" },
      { type: "bourse/injunction", seat: "s0", offer: "TO-1" },
      { type: "bourse/inviteWhiteKnight", seat: "s0", offer: "TO-1" },
      { type: "bourse/squeezeOut", seat: "s0", ticker: "PTC" },
    ] as Action[];
    for (const a of refused) {
      let msg = "";
      try {
        applyOnTurn(s, a);
      } catch (e) {
        if (!isEngineError(e)) throw e;
        expect(e.code, a.type).toBe(FULL_EXCHANGE_OFF);
        msg = e.message;
      }
      expect(msg, a.type).toMatch(/Full Exchange/);
    }
    // plain buying and selling, takeover bids and tenders stay
    expect(code(() => applyOnTurn(s, { type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 4 } as Action))).toBe("OK");
    const turned = tweak(s, (d) => {
      d.turn.active = "s0";
    });
    const docket = bEngine.docket(turned, "s0").map((x) => x.action.type);
    for (const t of ["bourse/short", "bourse/openingBell", "bourse/rumour", "bourse/report", "bourse/issueBond", "bourse/ipo"]) expect(docket).not.toContain(t);
    expect(docket).toContain("bourse/tenderOffer");
  });
});

// ---------------------------------------------------------------------------- rule 10: takeovers

describe("rule 10: takeovers priced on the market at the offer", () => {
  it("the offer records the market price; the public tenders in step with the premium over it", () => {
    let s = giveCash(start3(seedFor("expansion")), "s0", 1_000_000);
    const ref = refPriceCents(s, "PGZ");
    const price = Math.ceil(ref * 1.12);
    expect(code(() => applyOnTurn(s, { type: "bourse/tenderOffer", seat: "s0", ticker: "PGZ", priceCents: Math.ceil(ref * 1.09), qty: 51 } as Action))).toBe("BOURSE_OFFER_TOO_LOW");
    s = applyOnTurn(s, { type: "bourse/tenderOffer", seat: "s0", ticker: "PGZ", priceCents: price, qty: 100 } as Action);
    const o = Object.values(bourse(s).offers)[0]!;
    expect(o.refAtOfferCents).toBe(ref);
    // the fair value moves far from the market before the close: the public still reads the market at the offer
    s = tweak(s, (d) => {
      bourse(d).companies.PGZ!.earningsHist = [1, 1, 1, 1];
    });
    const rt = makeRuntime(s, bEngine.modules);
    closeOffer(s, ctxFor(rt, "bourse"), bourse(s).offers[o.id]!);
    // ≈ 0.6 of the public's shares at a 12% premium (on the tiny fair value it would have been all 100)
    const frac = Math.min(1, (price / ref - 1) / 0.2);
    expect(shares(s, "s0", "PGZ")).toBe(Math.floor(100 * frac));
    expect(shares(s, "s0", "PGZ")).toBeLessThan(70);
    expectClean(s);
  });

  it("a counter-bid must top the standing offer by 5%", () => {
    let s = giveCash(giveCash(start3(seedFor("expansion")), "s0", 1_000_000), "s1", 1_000_000);
    const ref = refPriceCents(s, "PGZ");
    const p0 = Math.ceil(ref * 1.1);
    s = applyOnTurn(s, { type: "bourse/tenderOffer", seat: "s0", ticker: "PGZ", priceCents: p0, qty: 51 } as Action);
    expect(code(() => applyOnTurn(s, { type: "bourse/tenderOffer", seat: "s1", ticker: "PGZ", priceCents: Math.ceil(p0 * 1.04), qty: 51 } as Action))).toBe("BOURSE_OFFER_TOO_LOW");
    expect(code(() => applyOnTurn(s, { type: "bourse/tenderOffer", seat: "s1", ticker: "PGZ", priceCents: Math.ceil(p0 * 1.05), qty: 51 } as Action))).toBe("OK");
  });

  it("every holder may tender or hold, off-turn", () => {
    let s = giveCash(start3(seedFor("expansion")), "s0", 1_000_000);
    s = tweak(s, (d) => {
      d.shares.holdings.s2 = { PGZ: 10 };
      d.shares.holdings.ECONOMY!.PGZ = 90;
    });
    s = applyOnTurn(s, { type: "bourse/tenderOffer", seat: "s0", ticker: "PGZ", priceCents: Math.ceil(refPriceCents(s, "PGZ") * 1.1), qty: 51 } as Action);
    const id = Object.keys(bourse(s).offers)[0]!;
    const off = tweak(s, (d) => {
      d.turn.active = "s1";
      d.turn.phase = "desk";
    });
    const lines = bEngine.docket(off, "s2").filter((x) => x.action.type === "bourse/tender");
    expect(lines.length).toBe(1);
    const t = bEngine.apply(off, { type: "bourse/tender", seat: "s2", offer: id, qty: 10 } as Action).state;
    expect(bourse(t).offers[id]!.tenders.s2).toBe(10);
    const h = bEngine.apply(t, { type: "bourse/withdrawTender", seat: "s2", offer: id } as Action).state;
    expect(bourse(h).offers[id]!.tenders.s2).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------- the Monopolist

describe("edition 3 has no Monopolist victory", () => {
  it("a seat that meets the Monopolist's terms does not win", () => {
    const eng = createEngine(MODULES);
    const mk = (v: number) => {
      const s = eng.newGame(cfg3(7, {}, v, 2, { instantVictories: ["monopolist"] }));
      for (const sq of [1, 3, 6, 8, 9, 11, 13, 14, 12]) s.lots[sq]!.owner = "s0";
      const n = s.shares.outstanding.PTC!;
      const half = Math.floor(n / 2) + 1;
      s.shares.holdings.s0 = { PTC: half, PWW: half };
      s.shares.holdings.ECONOMY!.PTC = n - half;
      s.shares.holdings.ECONOMY!.PWW = n - half;
      return s;
    };
    const two = mk(2);
    const three = mk(3);
    expect(isMonopolist(two, "s0")).toBe(true);
    expect(isMonopolist(three, "s0")).toBe(true);
    expect(propertyModule.victoryCheck!(two)).not.toBeNull();
    expect(propertyModule.victoryCheck!(three)).toBeNull();
  });
});

// ---------------------------------------------------------------------------- start() is unchanged

describe("the bourse tests' own games", () => {
  it("start() pins edition 2 (the tests written before edition 3); a config with no edition is the current one, 3", () => {
    expect(start().shares.outstanding.PTC).toBe(500);
    expect(bEngine.newGame({ seatCount: 4, seed: 7 }).shares.outstanding.PTC).toBe(100);
  });
});
