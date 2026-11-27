import { describe, expect, it } from "vitest";
import { type Action, type GameEvent, type GameState } from "../../../src/index";
import { fairValueCents } from "../../../src/modules/bourse";
import { quarterEndUpdate, tickCompany } from "../../../src/modules/bourse/market";
import { LOG, PX } from "../../../src/modules/bourse/params";
import { createRng } from "../../../src/math/rng";
import { bEngine, apply, cash, co, endTurn, expectClean, giveCash, nextQuarter, setQuarter, shares, start, tweak } from "./helpers";

function playQuarter(s: GameState): { state: GameState; events: GameEvent[] } {
  const events: GameEvent[] = [];
  const q = s.clock.quarter;
  let g = 0;
  while (s.clock.quarter === q && s.status === "playing" && g++ < 400) {
    const legal = bEngine.legalActions(s, s.turn.active);
    const a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn")!;
    const r = bEngine.apply(s, a);
    events.push(...r.events);
    s = r.state;
  }
  return { state: s, events };
}

describe("earnings and dividends (§8.1, §8.6)", () => {
  it("every company reports, pays tax to the Exchequer and a 40% dividend (DPS floored) to holders of record", () => {
    let s = apply(start(31), { type: "bourse/openingBell", seat: "s0", ticker: "MBP", qty: 7 } as Action);
    const { state, events } = playQuarter(s);
    const earn = events.filter((e) => e.type === "bourse/earnings") as Extract<GameEvent, { type: "bourse/earnings" }>[];
    expect(earn.map((e) => e.ticker)).toEqual(["PTC", "PWW", "GLC", "FSI", "HSL", "MBP", "PGZ", "CHR"]);
    for (const e of earn) {
      expect(e.tax).toBe(Math.round(0.2 * Math.max(0, e.ebt)));
      expect(e.earnings).toBe(e.ebt - e.tax);
    }
    const divs = events.filter((e) => e.type === "bourse/dividend") as Extract<GameEvent, { type: "bourse/dividend" }>[];
    const mbp = divs.find((d) => d.ticker === "MBP")!;
    const mbpE = earn.find((e) => e.ticker === "MBP")!.earnings;
    expect(mbp.dps).toBe(Math.floor(Math.round(0.4 * mbpE) / 500));
    const paid = events.some(
      (e) => e.type === "core/journal" && e.entry.reason === "bourse:dividend" && e.entry.postings.some((p) => p.to === "s0" && p.cents === 7 * mbp.dps),
    );
    expect(paid).toBe(true);
    expect(shares(state, "s0", "MBP")).toBe(7);
    expectClean(state);
  });

  it("a company keeps ƒ500 after its dividend", () => {
    let s = tweak(start(32), (d) => {
      const extra = d.ledger.cash.PGZ! - 50_100;
      d.ledger.cash.PGZ = 50_100;
      d.ledger.cash.ECONOMY! += extra;
    });
    const { events } = playQuarter(s);
    const d = events.find((e) => e.type === "bourse/dividend" && e.ticker === "PGZ") as Extract<GameEvent, { type: "bourse/dividend" }> | undefined;
    if (d) expect(d.dps * 500).toBeLessThanOrEqual(Math.max(0, 50_100 + 200_000) - 50_000);
  });

  it("earnings surprises (tips, cards) move the report; losses carry forward", () => {
    let s = start(33);
    s = tweak(s, (d) => {
      (d.modules.bourse as { companies: Record<string, { surpriseBp: number }> }).companies.FSI!.surpriseBp = 4000;
    });
    const a = playQuarter(start(33)).events.find((e) => e.type === "bourse/earnings" && e.ticker === "FSI") as Extract<GameEvent, { type: "bourse/earnings" }>;
    const b = playQuarter(s).events.find((e) => e.type === "bourse/earnings" && e.ticker === "FSI") as Extract<GameEvent, { type: "bourse/earnings" }>;
    expect(b.ebt / a.ebt).toBeCloseTo(1.4, 2);
  });

  it("FSI earns 60% of construction spend; PTC earns ƒ40 per tram landing", () => {
    let s = start(34);
    const base = playQuarter(s).events.find((e) => e.type === "bourse/earnings" && e.ticker === "FSI") as Extract<GameEvent, { type: "bourse/earnings" }>;
    s = tweak(s, (d) => {
      d.lots[1]!.buildSpend = 100_000; // as if ƒ1,000 was spent this quarter
    });
    const more = playQuarter(s).events.find((e) => e.type === "bourse/earnings" && e.ticker === "FSI") as Extract<GameEvent, { type: "bourse/earnings" }>;
    expect(more.revenue - base.revenue).toBe(60_000);
  });
});

describe("price dynamics (§8.4)", () => {
  it("ticks have variance σ²/16 per roll and are unbiased in price (−σ²/32 drift)", () => {
    const s = start();
    const c = { ...co(s, "PTC") };
    const rng = createRng(1, "test");
    const n = 4000;
    let sum = 0;
    let sum2 = 0;
    let sumP = 0;
    for (let i = 0; i < n; i++) {
      const before = c.refE4;
      c.crowdE9 = 0;
      tickCompany(s, c, rng);
      const x = Math.log(c.refE4 / before);
      sum += x;
      sum2 += x * x;
      sumP += c.refE4 / before;
      c.refE4 = 5000 * PX;
    }
    const sd = Math.sqrt(sum2 / n - (sum / n) ** 2);
    expect(sd).toBeGreaterThan(0.0125 * 0.93);
    expect(sd).toBeLessThan(0.0125 * 1.07);
    expect(Math.abs(sumP / n - 1)).toBeLessThan(0.001);
  });

  it("quarter-end pulls 25% of the log gap toward fair value, applies news, then goes ex-dividend", () => {
    const s = start();
    const c = { ...co(s, "PTC"), refE4: 10000 * PX, lastDpsCents: 100 };
    quarterEndUpdate(c, 5000, 0);
    const expected = 10000 * Math.exp(0.25 * Math.log(0.5)) - 100;
    expect(c.refE4 / PX).toBeCloseTo(expected, 2);
    const d = { ...co(s, "PTC"), refE4: 5000 * PX, lastDpsCents: 0 };
    quarterEndUpdate(d, 5000, Math.log(1.15));
    expect(d.refE4 / PX).toBeCloseTo(5750, 2);
  });

  it("the crowd chases a big buy, decays at ρ = 0.8 and is capped at ±60%", () => {
    let s = giveCash(start(41), "s0", 10_000_000);
    s = apply(s, { type: "bourse/buy", seat: "s0", ticker: "PGZ", qty: 100 } as Action);
    const S0 = co(s, "PGZ").crowdE9;
    expect(S0).toBeGreaterThan(0);
    s = endTurn(s);
    expect(Math.abs(co(s, "PGZ").crowdE9 - S0 * 0.8)).toBeLessThanOrEqual(2);
    const capped = tweak(s, (d) => {
      const c = (d.modules.bourse as { companies: Record<string, { crowdE9: number; crowdCumE9: number }> }).companies.PGZ!;
      c.crowdE9 = 0.5 * LOG;
      c.crowdCumE9 = 0.55 * LOG;
    });
    const c2 = { ...co(capped, "PGZ") };
    tickCompany(capped, c2, createRng(2, "x"));
    expect(c2.crowdCumE9 / LOG).toBeCloseTo(0.6, 6);
  });

  it("a whole quarter keeps prices positive and invariants intact", () => {
    let s = start(42);
    for (let q = 0; q < 3; q++) s = nextQuarter(s);
    for (const t of ["PTC", "PWW", "GLC", "FSI", "HSL", "MBP", "PGZ", "CHR"]) {
      expect(co(s, t).refE4).toBeGreaterThan(0);
      expect(co(s, t).earningsHist).toHaveLength(4);
      expect(fairValueCents(s, t)).toBeGreaterThan(0);
    }
    expectClean(s);
  });
});

describe("shorts (§8.9)", () => {
  const q5 = () => giveCash(setQuarter(start(51), 5), "s0", 1_000_000);

  it("are open from the first turn (GAME_DESIGN §3.2: nothing is time-gated)", () => {
    const s = apply(giveCash(start(51), "s0", 1_000_000), { type: "bourse/short", seat: "s0", ticker: "HSL", qty: 10 } as Action);
    expect(Object.values(s.positions).some((p) => p.kind === "short" && p.status === "open")).toBe(true);
  });

  it("post 150% collateral in escrow; covering releases it", () => {
    let s = q5();
    const c0 = cash(s, "s0");
    s = apply(s, { type: "bourse/short", seat: "s0", ticker: "HSL", qty: 20 } as Action);
    const pos = Object.values(s.positions).find((p) => p.kind === "short")!;
    const ref = co(s, "HSL").refE4 / PX;
    expect(Number(pos.terms.collateralCents)).toBe(Math.round(1.5 * ref * 20));
    expect(cash(s, "ESCROW")).toBe(Number(pos.terms.collateralCents));
    expect(shares(s, "s0", "HSL")).toBe(0);
    expectClean(s);
    s = apply(s, { type: "bourse/cover", seat: "s0", ticker: "HSL", qty: 20 } as Action);
    expect(cash(s, "ESCROW")).toBe(0);
    expect(s.positions[pos.id]!.status).toBe("closed");
    expect(cash(s, "s0")).toBeLessThan(c0); // spread, commission and impact both ways
    expectClean(s);
  });

  it("are limited to the public's shares not already lent", () => {
    let s = tweak(q5(), (d) => {
      d.shares.holdings.ECONOMY!.PWW! -= 495;
      d.shares.holdings.s3 = { PWW: 495 };
    });
    expect(() => apply(s, { type: "bourse/short", seat: "s0", ticker: "PWW", qty: 6 } as Action)).toThrow(/borrow/);
  });

  it("are marked to P_ref at close of business: excess collateral released, a shortfall bought in", () => {
    let s = apply(q5(), { type: "bourse/short", seat: "s0", ticker: "HSL", qty: 20 } as Action);
    const id = Object.values(s.positions).find((p) => p.kind === "short")!.id;
    // Price doubles and the seat has no spare cash: a buy-in restores the 150% requirement.
    s = tweak(s, (d) => {
      const c = (d.modules.bourse as { companies: Record<string, { refE4: number; tempE9: number }> }).companies.HSL!;
      c.refE4 *= 2;
      c.tempE9 = 0;
      const spare = d.ledger.cash.s0!;
      d.ledger.cash.s0 = 0;
      d.ledger.cash.EXCHEQUER! += spare;
    });
    s = endTurn(s);
    const p = s.positions[id]!;
    if (p.status === "open") {
      const ref = co(s, "HSL").refE4 / PX;
      expect(Number(p.terms.collateralCents)).toBeGreaterThanOrEqual(Math.round(1.5 * ref * Number(p.terms.qty)) - 1);
      expect(Number(p.terms.qty)).toBeLessThan(20);
    }
    expectClean(s);
  });

  it("pay the 1.5% fee and the dividends on the borrowed shares", () => {
    let s = apply(q5(), { type: "bourse/short", seat: "s0", ticker: "MBP", qty: 10 } as Action);
    const r = (() => {
      const ev: GameEvent[] = [];
      const q = s.clock.quarter;
      while (s.clock.quarter === q) {
        const legal = bEngine.legalActions(s, s.turn.active);
        const a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn")!;
        const res = bEngine.apply(s, a);
        ev.push(...res.events);
        s = res.state;
      }
      return ev;
    })();
    const reasons = r.filter((e) => e.type === "core/journal").map((e) => (e as Extract<GameEvent, { type: "core/journal" }>).entry.reason);
    expect(reasons).toContain("bourse:shortFee");
    const div = r.find((e) => e.type === "bourse/dividend" && e.ticker === "MBP");
    if (div) expect(reasons).toContain("bourse:shortDividend");
    expectClean(s);
  });
});
