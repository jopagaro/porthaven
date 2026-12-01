/**
 * Final adversarial audit: each test pins a defect found by the audit probes
 * (net-worth pumps, a risk-free loop, a prototype-key loophole, an ownership
 * hand-off that missed the property module). All run on the real 7-module engine.
 */
import { describe, expect, it } from "vitest";
import { checkInvariants, deepClone, makeConfig, openPosition, post, setLotOwner, type Action, type GameEvent, type GameState, type SeatId } from "../../src/index";
import { realEngine as E } from "../integration/sim";

function fresh(seats = 2, seed = 3): GameState {
  return E.newGame(makeConfig({ seed, seatCount: seats, rulesVersion: 2 }));
}
function give(s: GameState, seat: SeatId, cents: number): void {
  post(s, { from: "EXCHEQUER", to: seat, cents }, "test:give");
}
function apply(s: GameState, a: unknown): { state: GameState; events: GameEvent[] } {
  const r = E.apply(s, a as Action);
  expect(checkInvariants(r.state)).toEqual([]);
  return r;
}
const nw = (s: GameState, seat: SeatId) => E.netWorth(s, seat);
/** A passive move: answer the oldest pending decision from any seat it waits on, else roll / end the turn. */
function passive(s: GameState): Action {
  if (s.pending.length) {
    const p = s.pending[0]!;
    for (const seat of p.seats) {
      const own = E.legalActions(s, seat).filter((x) => x.type.startsWith(`${p.module}/`));
      const k = p.kind.toLowerCase();
      const a = own.find((x) => JSON.stringify(x).includes(p.id) || x.type.toLowerCase().includes(k)) ?? own[0];
      if (a) return a;
    }
  }
  const legal = E.legalActions(s, s.turn.active);
  return legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn") ?? legal[0]!;
}
const totalNw = (s: GameState) => s.seats.reduce((x, z) => x + E.netWorth(s, z.id), 0);

function loanDraft(rateBp: number, schedule: "annuity" | "bullet" | "interest_only", term = 15) {
  return {
    title: "Audit loan",
    parties: ["s0", "s1"],
    collateral: [],
    registered: true,
    expiryQuarter: 16,
    governing: "exact",
    clauses: [
      {
        id: "L",
        trigger: { kind: "immediately" },
        action: { kind: "loan", lender: "s0", borrower: "s1", principalCents: 100_000, rateBp, termQuarters: term, schedule, collateral: [] },
        penalty: null,
        repeat: false,
        governing: null,
      },
    ],
  };
}

function signAll(s: GameState, draft: unknown): { state: GameState; id: string } {
  const r = apply(s, { type: "contracts/propose", seat: "s0", draft });
  const id = (r.events.find((e) => e.type === "contracts/proposed") as { contract: string }).contract;
  return { state: apply(r.state, { type: "contracts/sign", seat: "s1", contract: id }).state, id };
}

describe("audit: contract loans cannot pump net worth (ECONOMY_MATH §11)", () => {
  for (const [rate, sched] of [
    [800, "annuity"],
    [40_000, "annuity"],
    [40_000, "bullet"],
    [40_000, "interest_only"],
  ] as const) {
    it(`a ${rate / 100}% ${sched} loan between seats never raises the lender's or the table's net worth`, () => {
      const s = fresh();
      give(s, "s0", 500_000);
      const before = { l: nw(s, "s0"), b: nw(s, "s1"), t: totalNw(s) };
      const { state } = signAll(s, loanDraft(rate, sched));
      // The borrower may prepay at par at any time, so the receivable is worth at most the payoff.
      expect(nw(state, "s0") - before.l).toBeLessThanOrEqual(0);
      expect(totalNw(state) - before.t).toBeLessThanOrEqual(0);
    });
  }
});

describe("audit: clause ids cannot be prototype keys", () => {
  for (const id of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
    it(`a clause id of ${id} is refused`, () => {
      const s = fresh();
      give(s, "s0", 500_000);
      const draft = {
        title: "t",
        parties: ["s0", "s1"],
        collateral: [],
        registered: true,
        expiryQuarter: 16,
        governing: "exact",
        clauses: [{ id, trigger: { kind: "at_quarter", n: 3 }, action: { kind: "pay", from: "s0", to: "s1", cents: 1000 }, penalty: null, repeat: false, governing: null }],
      };
      expect(() => E.apply(s, { type: "contracts/propose", seat: "s0", draft } as unknown as Action)).toThrow(/clauses\[0\]\.id/);
    });
  }
});

describe("audit: the Harbourmaster report is one shot (GAME_DESIGN §7.3)", () => {
  it("after a failed report, repaying and re-borrowing does not buy another report", () => {
    let found = false;
    for (let seed = 1; seed <= 40 && !found; seed++) {
      let s = fresh(2, seed);
      const borrow = E.legalActions(s, "s0").filter((a) => a.type === "banking/hmBorrow")[0];
      if (!borrow) continue;
      s = apply(s, borrow).state;
      const r = apply(s, { type: "banking/hmReport", seat: "s0" });
      const ev = r.events.find((e) => e.type === "banking/hmReported") as { success: boolean };
      if (ev.success) continue;
      found = true;
      s = r.state;
      const repay = E.legalActions(s, "s0").find((a) => a.type === "banking/repay")!;
      s = apply(s, repay).state;
      const again = E.legalActions(s, "s0").find((a) => a.type === "banking/hmBorrow");
      if (again) s = apply(s, again).state;
      expect(E.legalActions(s, "s0").some((a) => a.type === "banking/hmReport")).toBe(false);
      expect(() => E.apply(s, { type: "banking/hmReport", seat: "s0" } as Action)).toThrow();
    }
    expect(found).toBe(true);
  });
});

describe("audit: a large holder's own buy does not raise its net worth (ECONOMY_MATH §8.7, §13.9)", () => {
  for (const held of [150, 300, 400]) {
    it(`holding ${held} of 500 PTC, buying 5 at a time never raises net worth`, () => {
      const s = fresh(4, 5);
      s.shares.holdings["ECONOMY"]!["PTC"]! -= held;
      (s.shares.holdings["s0"] ??= {})["PTC"] = held;
      give(s, "s0", 5_000_000);
      let t = s;
      const nw0 = nw(t, "s0");
      for (let k = 0; k < 6; k++) {
        t = apply(t, { type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 5 }).state;
        expect(nw(t, "s0")).toBeLessThanOrEqual(nw0);
      }
    });
  }

  it("the self-impact exclusion does not touch other holders' valuation", () => {
    const s = fresh(4, 5);
    s.shares.holdings["ECONOMY"]!["PTC"]! -= 300;
    (s.shares.holdings["s1"] ??= {})["PTC"] = 300;
    give(s, "s0", 5_000_000);
    const nw1 = nw(s, "s1");
    const t = apply(s, { type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 25 }).state;
    expect(nw(t, "s1")).toBeGreaterThan(nw1);
  });

  it("the exclusion lapses after the quarter ends", () => {
    const s = fresh(4, 5);
    s.shares.holdings["ECONOMY"]!["PTC"]! -= 300;
    (s.shares.holdings["s0"] ??= {})["PTC"] = 300;
    give(s, "s0", 5_000_000);
    let t = apply(s, { type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 25 }).state;
    const book = (t.modules.bourse as unknown as { trips: Record<string, Record<string, { selfPermQuarter?: number }>> }).trips.s0!.PTC!;
    expect(book.selfPermQuarter).toBe(t.clock.quarter);
    const q = t.clock.quarter;
    for (let i = 0; i < 3000 && t.clock.quarter === q; i++) t = E.apply(t, passive(t)).state;
    expect(t.clock.quarter).toBe(q + 1);
    // Next quarter: the seat's own holding is valued at the plain P_ref again.
    const u = deepClone(t);
    (u.modules.bourse as unknown as { trips: Record<string, unknown> }).trips = {};
    expect(nw(t, "s0")).toBe(nw(u, "s0"));
  });
});

describe("audit: a white-knight rescue carries property mortgages with the deed (GAME_DESIGN §15.2)", () => {
  it("the rescuer takes the deed and its property mortgage", () => {
    let s = fresh(3, 7);
    setLotOwner(s, 37, "s0");
    setLotOwner(s, 39, "s0");
    s = apply(s, { type: "property/mortgage", seat: "s0", square: 39 }).state;
    const m = Object.values(s.positions).find((p) => p.module === "property" && p.kind === "mortgage" && p.status === "open")!;
    expect(m.debtor).toBe("s0");
    s = apply(s, { type: "core/roll", seat: "s0" }).state;
    for (let i = 0; i < 10 && s.turn.active === "s0" && s.turn.mayRollAgain; i++) s = apply(s, { type: "core/roll", seat: "s0" }).state;
    // answer anything the landing asked
    for (let i = 0; i < 20 && s.pending.length; i++) s = apply(s, passive(s)).state;
    if (s.turn.active !== "s0") return; // the roll ended the turn (Gaol): nothing to test on this seed
    post(s, { from: "s0", to: "EXCHEQUER", cents: s.ledger.cash.s0! + 30_000 }, "test:take", { allowNegative: true });
    s = apply(s, { type: "core/endTurn", seat: "s0" }).state;
    const offer = { type: "banking/offerRescue", seat: "s1", target: "s0", cents: 60_000, squares: [37, 39] };
    give(s, "s1", 200_000);
    s = apply(s, offer).state;
    const id = (s.modules.banking as unknown as { rescueOffers: Array<{ id: string }> }).rescueOffers.at(-1)!.id;
    s = apply(s, { type: "banking/acceptRescue", seat: "s0", offer: id }).state;
    expect(s.lots[39]!.owner).toBe("s1");
    expect(s.positions[m.id]!.debtor).toBe("s1");
  });
});

describe("audit: a pending decision names only seats that can still answer it", () => {
  const ANSWERS: Record<string, string[]> = {
    buyOrDecline: ["property/buy", "property/decline"],
    englishAuction: ["property/bid", "property/pass"],
    sealedAuction: ["property/sealedBid"],
    tender: ["events/tenderBid"],
    assessor: ["events/assessorChoice"],
    foreclosure: ["banking/sealedBid"],
    receivership: ["banking/sealedBid"],
    hmDebtSale: ["banking/sealedBid"],
  };
  it("over random play (8 seeded 4-seat games, 4 quarters each)", () => {
    const unknownKinds = new Set<string>();
    let checked = 0;
    for (let seed = 101; seed <= 108; seed++) {
      let s = E.newGame(makeConfig({ seed, seatCount: 4, rulesVersion: 2 }));
      let r = (seed * 2654435761) >>> 0;
      const rnd = () => ((r = (Math.imul(r ^ (r >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0) / 4294967296);
      for (let i = 0; i < 4000 && s.status === "playing" && s.clock.quarter <= 4; i++) {
        for (const p of s.pending) {
          const types = ANSWERS[p.kind];
          if (!types) {
            unknownKinds.add(p.kind);
            continue;
          }
          for (const seat of p.seats) {
            checked++;
            const ok = E.legalActions(s, seat).some((a) => types.includes(a.type));
            if (!ok) throw new Error(`seed ${seed}: ${p.kind} ${p.id} names ${seat}, who has no answer`);
          }
        }
        // Answer a random seat's decision with a random answer, else roll / end turn.
        let a: Action | undefined;
        if (s.pending.length) {
          const p = s.pending[0]!;
          const types = ANSWERS[p.kind] ?? [];
          const opts = p.seats.flatMap((seat) => E.legalActions(s, seat).filter((x) => types.includes(x.type) || (!types.length && x.type.startsWith(`${p.module}/`))));
          a = opts[Math.floor(rnd() * opts.length)];
        }
        a ??= passive(s);
        s = E.apply(s, a).state;
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect([...unknownKinds]).toEqual([]);
  });
});

describe("audit: condition restrictions bind the Bourse, contracts and the council (GAME_DESIGN §8.1, §15.1)", () => {
  function withCondition(kind: "inReceivership" | "inHiding", seat: SeatId = "s0"): GameState {
    const s = fresh(3, 9);
    give(s, seat, 500_000);
    const ev = s.modules.events as unknown as { seats: Record<string, { conditions: unknown[] }>; conditions: Record<string, string[]> };
    ev.seats[seat]!.conditions.push({ id: "TEST", kind, unit: "open", remaining: 0, appliedTurn: 1, appliedQuarter: 1, freshAtQuarterEnd: false, source: "audit" });
    (ev.conditions[seat] ??= []).push(kind);
    return s;
  }
  const gift = {
    title: "gift",
    parties: ["s0", "s1"],
    collateral: [],
    registered: false,
    expiryQuarter: null,
    governing: "exact",
    clauses: [{ id: "G", trigger: { kind: "immediately" }, action: { kind: "pay", from: "s0", to: "s1", cents: 1000 }, penalty: null, repeat: false, governing: null }],
  };

  for (const kind of ["inReceivership", "inHiding"] as const) {
    it(`${kind}: no share or bond orders, no shorts, no rumours (and none listed)`, () => {
      const s = withCondition(kind);
      for (const a of [
        { type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 5 },
        { type: "bourse/short", seat: "s0", ticker: "PTC", qty: 5 },
        { type: "bourse/rumour", seat: "s0", ticker: "PTC", direction: 1 },
      ])
        expect(() => E.apply(s, a as Action)).toThrow(/Receivership|Hiding/);
      expect(E.legalActions(s, "s0").filter((a) => a.type.startsWith("bourse/") && a.type !== "bourse/repayMargin")).toEqual([]);
    });

    it(`${kind}: cannot draft or sign contracts`, () => {
      const s = withCondition(kind);
      expect(() => E.apply(s, { type: "contracts/propose", seat: "s0", draft: gift } as unknown as Action)).toThrow(/cannot draft/);
      const t = withCondition(kind, "s1");
      const r = E.apply(t, { type: "contracts/propose", seat: "s0", draft: gift } as unknown as Action);
      const id = (r.events.find((e) => e.type === "contracts/proposed") as { contract: string }).contract;
      expect(() => E.apply(r.state, { type: "contracts/sign", seat: "s1", contract: id } as Action)).toThrow(/cannot sign/);
      expect(E.legalActions(r.state, "s1").some((a) => a.type === "contracts/sign")).toBe(false);
    });

    it(`${kind}: no lobbying or tabling`, () => {
      const s = withCondition(kind);
      expect(() => E.apply(s, { type: "politics/lobby", seat: "s0", councillor: "c1", cents: 5000 } as Action)).toThrow();
      expect(E.legalActions(s, "s0").some((a) => a.type === "politics/lobby" || a.type === "politics/table")).toBe(false);
    });
  }

  it("a free seat still trades, signs and lobbies", () => {
    const s = fresh(3, 9);
    give(s, "s0", 500_000);
    expect(() => E.apply(s, { type: "bourse/buy", seat: "s0", ticker: "PTC", qty: 5 } as Action)).not.toThrow();
    expect(() => E.apply(s, { type: "politics/lobby", seat: "s0", councillor: "c1", cents: 5000 } as Action)).not.toThrow();
    expect(() => E.apply(s, { type: "contracts/propose", seat: "s0", draft: gift } as unknown as Action)).not.toThrow();
  });
});

describe("audit: what a bankrupt seat owes is worth nothing to its creditors (ECONOMY_MATH §11)", () => {
  it("a judgment against a bankrupt seat adds nothing to the creditor's net worth", () => {
    const s = fresh(3, 9);
    const base = nw(s, "s0");
    openPosition(s, { kind: "judgment", module: "contracts", creditor: "s0", debtor: "s1", principal: 250_000 });
    expect(nw(s, "s0") - base).toBe(250_000);
    s.seats[1]!.status = "bankrupt";
    expect(nw(s, "s0")).toBe(base);
  });
});

describe("audit: a level under scaffolding counts at cost (ECONOMY_MATH §13.9)", () => {
  it("building on a high-LVI ward does not raise net worth until the level is finished", () => {
    let s = fresh(2, 3);
    give(s, "s0", 1_000_000);
    for (const sq of [16, 18, 19]) setLotOwner(s, sq, "s0");
    (s.modules.property as unknown as { wards: Record<string, { lviMillis: number }> }).wards["4"]!.lviMillis = 1400;
    const before = nw(s, "s0");
    const r = E.apply(s, { type: "property/build", seat: "s0", square: 16 } as Action);
    expect(checkInvariants(r.state)).toEqual([]);
    s = r.state;
    expect(nw(s, "s0")).toBeLessThanOrEqual(before);
    // Once finished (the owner's next turn), the level is assessed like any other: (list + spend) × LVI.
    for (let i = 0; i < 400 && !(s.turn.active === "s0" && s.turn.turnNumber > r.state.turn.turnNumber); i++) s = E.apply(s, passive(s)).state;
    expect((s.modules.property as unknown as { construction: unknown[] }).construction).toEqual([]);
  });
});
