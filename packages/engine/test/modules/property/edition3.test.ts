/**
 * Rules edition 3 on the land (docs/MULTIPLAYER_ECONOMY.md §2 rules 1–4, §4 holes 2 and 8): the
 * printed rent ceiling, the ward levy to the ward's company, no printed money (the landlord
 * collects only what the tenant can pay; the rest is an unpaid claim), no demolition on a pledged
 * deed, and the quarter clock and lap pay that follow the solvent seats. Editions 1–2 are untouched.
 */
import { describe, expect, it } from "vitest";
import {
  MODULES,
  QUARTER_STEPS,
  checkInvariants,
  createEngine,
  deepClone,
  isEngineError,
  makeConfig,
  roundsPerQuarter,
  stipendCents,
  type Action,
  type GameEvent,
  type GameState,
  type SeatId,
  formatFlorins,
} from "../../../src/index";
import { ctxFor, makeRuntime } from "../../../src/core/runtime";
import { drive, landOn, payStipend } from "../../../src/core/turn";
import { setLotLevel, setLotOwner, addLotBuildSpend } from "../../../src/core/tables";
import { UNPAID_RENT, WARD_LEVY_BP, deedRentLine, propertyModule, rentCeilingCents, streetRent, streetSquare, wardLevyOf } from "../../../src/modules/property";
import { quarterPnl } from "../../../src/modules/bourse";
import { enterReceivership, settleAuction } from "../../../src/modules/banking/insolvency";
import { applyAs } from "../../helpers/turn";

const E = createEngine(MODULES);

function start(v: number, seats = 4, seed = 5): GameState {
  const base = makeConfig({ seatCount: seats, seed, seats: Array.from({ length: seats }, (_, i) => ({ kind: "human" as const, name: `P${i}` })) });
  return E.newGame({ ...base, rulesVersion: v });
}
function edit(s: GameState, f: (d: GameState) => void): GameState {
  const d = deepClone(s);
  f(d);
  return d;
}
/** Move cash between an account and the Exchequer (keeps Σ cash = 0). */
function setCash(d: GameState, seat: string, cents: number): void {
  const was = d.ledger.cash[seat] ?? 0;
  d.ledger.cash[seat] = cents;
  d.ledger.cash.EXCHEQUER = (d.ledger.cash.EXCHEQUER ?? 0) + was - cents;
}
function own(d: GameState, seat: SeatId, sq: number, level = 0): void {
  setLotOwner(d, sq, seat);
  if (level > 0) {
    setLotLevel(d, sq, level as never);
    addLotBuildSpend(d, sq, level * (streetSquare(sq)?.buildCost ?? 0));
  }
}
/** Land `seat` on `sq` through the real hooks. */
function land(s: GameState, seat: SeatId, sq: number): { state: GameState; events: GameEvent[] } {
  const d = deepClone(s);
  const rt = makeRuntime(d, E.modules);
  landOn(rt, seat, sq);
  expect(checkInvariants(rt.state)).toEqual([]);
  return { state: rt.state, events: rt.events };
}
function hook(s: GameState, f: (rt: ReturnType<typeof makeRuntime>) => void): { state: GameState; events: GameEvent[] } {
  const d = deepClone(s);
  const rt = makeRuntime(d, E.modules);
  f(rt);
  expect(checkInvariants(rt.state)).toEqual([]);
  return { state: rt.state, events: rt.events };
}
const cash = (s: GameState, e: string) => s.ledger.cash[e] ?? 0;
const ofType = <T extends GameEvent["type"]>(ev: GameEvent[], t: T) => ev.filter((e) => e.type === t) as Array<Extract<GameEvent, { type: T }>>;
function code(f: () => unknown): string {
  try {
    f();
  } catch (e) {
    if (isEngineError(e)) return e.code;
    throw e;
  }
  return "OK";
}

/** s1 owns a Tower on Crown Heights (square 39); s2 is the tenant with `tenantCash`. */
function towerGame(v: number, tenantCash: number): GameState {
  return edit(start(v), (d) => {
    own(d, "s1", 37, 4);
    own(d, "s1", 39, 4);
    setCash(d, "s2", tenantCash);
  });
}

describe("editions 1–2 are untouched", () => {
  it("rent is uncapped, carries no levy, and is paid in full into negative cash", () => {
    const s = towerGame(2, 10_000);
    const rent = streetRent(s, 39).cents;
    expect(rent).toBeGreaterThan(rentCeilingCents(s, 39));
    expect(wardLevyOf(s, 39, rent)).toBeNull();
    const r = land(s, "s2", 39);
    expect(cash(r.state, "s1")).toBe(cash(s, "s1") + rent);
    expect(cash(r.state, "s2")).toBe(10_000 - rent);
    expect(Object.values(r.state.positions).some((p) => p.kind === UNPAID_RENT)).toBe(false);
  });

  it("the clock keeps the dealt seat count when a seat goes bankrupt", () => {
    const s = edit(start(2), (d) => {
      d.seats[3]!.status = "bankrupt";
      d.turn.phase = "quarterEnd";
      d.clock.quarterStep = QUARTER_STEPS.length;
    });
    const r = hook(s, (rt) => {
      drive(rt);
      payStipend(rt, "s0", false);
    });
    expect(r.state.clock.roundsPerQuarter).toBe(roundsPerQuarter(4));
    expect(ofType(r.events, "core/stipendPaid")[0]!.cents).toBe(stipendCents(4));
  });
});

describe("rule 1: the rent ceiling is the deed's printed value at its level", () => {
  it("a landing costs at most the street price plus its buildings, and says so", () => {
    const s = towerGame(3, 500_000);
    const q = streetRent(s, 39);
    expect(rentCeilingCents(s, 39)).toBe(streetSquare(39)!.price + 4 * streetSquare(39)!.buildCost);
    expect(q.cents).toBe(rentCeilingCents(s, 39));
    expect(q.factors.ceilingCents).toBe(rentCeilingCents(s, 39));
    const line = deedRentLine(s, 39)!;
    const levy = Math.floor((q.cents * WARD_LEVY_BP) / 10000);
    expect(line).toMatchObject({ rentCents: q.cents, ceilingCents: q.cents, atCeiling: true, levyCents: levy, levyTicker: "CHR" });
    expect(line.text).toBe(`Rent ${formatFlorins(q.cents)} (the deed's value at its level), of it ${formatFlorins(levy)} to CHR`);
    expect(deedRentLine(towerGame(2, 500_000), 39)).toBeNull();
  });

  it("a rent below the ceiling is unchanged", () => {
    const s = edit(start(3), (d) => own(d, "s1", 1));
    expect(streetRent(s, 1).factors.ceilingCents).toBe(streetSquare(1)!.price);
    expect(streetRent(s, 1).cents).toBeLessThan(rentCeilingCents(s, 1));
    const line = deedRentLine(s, 1)!;
    expect(line.atCeiling).toBe(false);
    expect(line.text).toBe(line.levyCents > 0 ? `Rent ${formatFlorins(line.rentCents)}, of it ${formatFlorins(line.levyCents)} to HSL` : `Rent ${formatFlorins(line.rentCents)}`);
  });
});

describe("rule 2: a fifth of street rent goes to the ward's company", () => {
  it("the levy leaves the tenant for the economy and is counted in the company's revenue", () => {
    const s = towerGame(3, 500_000);
    const rent = streetRent(s, 39).cents;
    const levy = wardLevyOf(s, 39, rent)!;
    expect(levy).toEqual({ ticker: "CHR", cents: Math.floor((rent * WARD_LEVY_BP) / 10000) });
    const before = quarterPnl(s, "CHR");
    const r = land(s, "s2", 39);
    expect(cash(r.state, "s1")).toBe(cash(s, "s1") + rent - levy.cents);
    expect(cash(r.state, "s2")).toBe(500_000 - rent);
    expect(cash(r.state, "ECONOMY")).toBe(cash(s, "ECONOMY") + levy.cents);
    const paid = ofType(r.events, "property/rentPaid")[0]!;
    expect(paid).toMatchObject({ cents: rent, levyCents: levy.cents, levyTo: "CHR" });
    expect(r.state.modules.bourse.counters.levy?.CHR).toBe(levy.cents);
    const after = quarterPnl(r.state, "CHR");
    expect(after.revenueCash - before.revenueCash).toBeCloseTo(levy.cents, 6);
    expect(after.ebt - before.ebt).toBeCloseTo(levy.cents, 6);
  });

  it("tram and utility fees carry no levy, and each ward has its own company", () => {
    const s = towerGame(3, 500_000);
    expect(wardLevyOf(s, 5, 10_000)).toBeNull(); // a tram line
    expect([1, 6, 11, 16, 21, 26, 31, 37].map((sq) => wardLevyOf(s, sq, 10_000)!.ticker)).toEqual(["HSL", "GLC", "PGZ", "FSI", "PWW", "PTC", "MBP", "CHR"]);
  });
});

describe("rule 3: no printed money", () => {
  it("the landlord collects only what the tenant can pay; the rest waits in escrow as an unpaid claim", () => {
    const s = towerGame(3, 10_000);
    const rent = streetRent(s, 39).cents;
    const r = land(s, "s2", 39);
    const levy = wardLevyOf(s, 39, 10_000)!.cents;
    expect(cash(r.state, "s1")).toBe(cash(s, "s1") + 10_000 - levy);
    expect(cash(r.state, "s2")).toBe(-(rent - 10_000));
    expect(cash(r.state, "ESCROW")).toBe(cash(s, "ESCROW") + rent - 10_000);
    const p = Object.values(r.state.positions).find((x) => x.kind === UNPAID_RENT)!;
    expect(p).toMatchObject({ creditor: "s1", debtor: "s2", principal: rent - 10_000, seniority: "unsecured", status: "open" });
    expect(ofType(r.events, "property/rentPaid")[0]).toMatchObject({ unpaidCents: rent - 10_000, unpaidPosition: p.id });
    // Net worth: the tenant owes the claim once (its cash already shows it); the landlord holds it.
    expect(E.netWorth(r.state, "s2") - E.netWorth(s, "s2")).toBe(-rent);
  });

  it("once the tenant raises the money, the landlord is paid (less the levy)", () => {
    const s = towerGame(3, 10_000);
    const rent = streetRent(s, 39).cents;
    const unpaid = rent - 10_000;
    let st = land(s, "s2", 39).state;
    // still short: nothing moves
    let r = hook(st, (rt) => propertyModule.onCloseOfBusiness!(rt.state, "s2", "shortfall", ctxFor(rt, "property")));
    expect(ofType(r.events, "property/unpaidRentSettled")).toHaveLength(0);
    st = edit(r.state, (d) => setCash(d, "s2", (d.ledger.cash.s2 ?? 0) + unpaid + 5_000));
    const landlord = cash(st, "s1");
    r = hook(st, (rt) => propertyModule.onCloseOfBusiness!(rt.state, "s2", "shortfall", ctxFor(rt, "property")));
    const levy = wardLevyOf(st, 39, unpaid)!.cents;
    expect(ofType(r.events, "property/unpaidRentSettled")[0]).toMatchObject({ payer: "s2", owner: "s1", cents: unpaid, levyCents: levy });
    expect(cash(r.state, "s1")).toBe(landlord + unpaid - levy);
    expect(cash(r.state, "s2")).toBe(5_000);
    expect(cash(r.state, "ESCROW")).toBe(cash(s, "ESCROW"));
    expect(Object.values(r.state.positions).find((x) => x.kind === UNPAID_RENT)!.status).toBe("closed");
  });

  it("in bankruptcy the claim ranks with the unsecured creditors and the Exchequer writes nothing off for it", () => {
    const s = towerGame(3, 10_000);
    const st = land(s, "s2", 39).state;
    const landlord = cash(st, "s1");
    const r = hook(st, (rt) => {
      const ctx = ctxFor(rt, "banking");
      enterReceivership(ctx, "s2");
      const b = rt.state.modules.banking;
      const id = b.receiverships.s2?.auction;
      if (id) settleAuction(ctx, b.auctions[id]!);
    });
    const bankrupt = ofType(r.events, "banking/bankrupt")[0]!;
    expect(bankrupt.writtenOff).toBe(0);
    expect(cash(r.state, "s1")).toBe(landlord); // s2 had nothing left to distribute
    expect(cash(r.state, "ESCROW")).toBe(cash(s, "ESCROW"));
    expect(Object.values(r.state.positions).find((x) => x.kind === UNPAID_RENT)!.status).toBe("defaulted");
    expect(r.state.seats[2]!.status).toBe("bankrupt");
  });
});

describe("hole 2: a pledged deed's buildings cannot be demolished", () => {
  function pledged(v: number): GameState {
    const s = edit(start(v), (d) => {
      own(d, "s0", 37, 2);
      own(d, "s0", 39, 2);
    });
    return applyAs(E, s, { type: "banking/takeLoan", seat: "s0", cents: 20_000, quarters: 8, pledge: [39] } as Action).state;
  }
  it("edition 3 refuses; edition 2 allows", () => {
    expect(code(() => applyAs(E, pledged(3), { type: "property/demolish", seat: "s0", square: 39 } as Action))).toBe("PROPERTY_PLEDGED");
    expect(code(() => applyAs(E, pledged(2), { type: "property/demolish", seat: "s0", square: 39 } as Action))).toBe("OK");
    // the unpledged street of the ward is still free to demolish
    expect(code(() => applyAs(E, pledged(3), { type: "property/demolish", seat: "s0", square: 37 } as Action))).toBe("OK");
  });
});

describe("rule 4: the quarter clock and lap pay follow the solvent seats", () => {
  it("with one of four seats bankrupt the next quarter has rounds and lap pay for three", () => {
    const s = edit(start(3), (d) => {
      d.seats[3]!.status = "bankrupt";
      d.turn.phase = "quarterEnd";
      d.clock.quarterStep = QUARTER_STEPS.length;
    });
    const r = hook(s, (rt) => {
      drive(rt);
      payStipend(rt, "s0", false);
    });
    expect(r.state.clock.quarter).toBe(2);
    expect(r.state.clock.roundsPerQuarter).toBe(roundsPerQuarter(3));
    expect(ofType(r.events, "core/stipendPaid")[0]!.cents).toBe(stipendCents(3));
  });

  it("a full table keeps 16 turns a quarter and the full lap pay", () => {
    const s = start(3);
    expect(s.clock.roundsPerQuarter * 4).toBe(16);
    const r = hook(s, (rt) => payStipend(rt, "s0", false));
    expect(ofType(r.events, "core/stipendPaid")[0]!.cents).toBe(stipendCents(4));
  });
});
