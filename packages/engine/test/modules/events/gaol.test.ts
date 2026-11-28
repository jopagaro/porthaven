import { describe, expect, it } from "vitest";
import { applyAs } from "../../helpers/turn";
import { deepClone, rollDice, type GameEvent } from "../../../src/index";
import { gaolRecord, hasCondition, isInGaol, isInInfirmary, restrictions } from "../../../src/modules/events/queries";
import { E, cash, ev, game, give, internal, nextTurnOf, setup, type GameState, type SeatId } from "./helpers";

const ofType = <T extends GameEvent["type"]>(evs: GameEvent[], t: T) => evs.filter((e) => e.type === t) as Extract<GameEvent, { type: T }>[];

/** First seed (4 seats) whose next n dice pairs satisfy `want`. */
function seedWhere(want: (rolls: ReturnType<typeof rollDice>[]) => boolean, n: number, from = 1): number {
  for (let seed = from; seed < from + 200_000; seed++) {
    const s = deepClone(game(seed));
    const rolls = Array.from({ length: n }, () => rollDice(s));
    if (want(rolls)) return seed;
  }
  throw new Error("no seed");
}

function roll(s: GameState, seat: SeatId = s.turn.active) {
  return E.apply(s, { type: "core/roll", seat });
}

function gaol(s: GameState, seat: SeatId, offence: "card" | "contempt" | "smuggling" | "indictment" | "irregularAccounting" = "card") {
  return internal(s, { type: "events/sendToGaol", seat, offence }).state;
}

describe("Debtors' Gaol (§8.2) — entry", () => {
  it("three doubles in a row: straight to the Gaol, no stipend, no further roll", () => {
    const seed = seedWhere((r) => r.every((x) => x.doubles), 3);
    let s = game(seed);
    s = setup(s, (d) => (d.modules.events.seats.s0!.assessorPreference = "flat"));
    const c0 = cash(s, "s0");
    s = roll(s).state;
    s = roll(s).state;
    const r = roll(s);
    expect(ofType(r.events, "core/threeDoubles")).toHaveLength(1);
    expect(ofType(r.events, "events/gaolEntered")[0]).toMatchObject({ seat: "s0", offence: "irregularAccounting", bail: 10000, maxTurns: 3 });
    expect(r.state.seats[0]!.position).toBe(10);
    expect(isInGaol(r.state, "s0")).toBe(true);
    expect(r.state.turn.mayRollAgain).toBe(false);
    expect(E.legalActions(r.state, "s0").map((a) => a.type)).toContain("core/endTurn");
    expect(ofType(r.events, "core/stipendPaid")).toHaveLength(0);
    expect(ev(r.state).inGaol.s0).toBe(true);
    expect(ev(r.state).conditions.s0).toContain("inGaol");
    void c0;
  });

  it("other offences: bail ƒ100, or ƒ200 for contempt and smuggling; indictment serves 2 turns", () => {
    expect(gaolRecord(gaol(game(), "s1", "card"), "s1")).toMatchObject({ bail: 10000, maxTurns: 3 });
    expect(gaolRecord(gaol(game(), "s1", "contempt"), "s1")).toMatchObject({ bail: 20000 });
    expect(gaolRecord(gaol(game(), "s1", "smuggling"), "s1")).toMatchObject({ bail: 20000 });
    expect(gaolRecord(gaol(game(), "s1", "indictment"), "s1")).toMatchObject({ bail: 10000, maxTurns: 2 });
  });

  it("being sent to the Gaol on your own turn forfeits any remaining roll", () => {
    const s = gaol(game(), "s0");
    expect(s.turn.rolled).toBe(true);
    expect(E.legalActions(s, "s0").map((a) => a.type)).toEqual(expect.arrayContaining(["core/endTurn"]));
    expect(E.legalActions(s, "s0").map((a) => a.type)).not.toContain("core/roll");
  });
});

describe("Debtors' Gaol — inside", () => {
  it("restricts development, lobbying, tabling, bank borrowing and auction bids; allows stocks (+1%), payments, accepting contracts, Harbourmaster", () => {
    const s = gaol(game(), "s1");
    const r = restrictions(s, "s1");
    expect(r).toMatchObject({
      canDevelop: false,
      canSellBuildings: false,
      canLobby: false,
      canTableMotions: false,
      councilInfluenceFrozen: true,
      canBorrowBank: false,
      canBidAtAuction: false,
      canDraftContracts: false,
      canAcceptContracts: true,
      canTradeStocks: true,
      stockCommissionExtraBp: 100,
      canMakePayments: true,
      canBorrowHarbourmaster: true,
      collectsRent: true,
    });
  });

  it("rolling doubles walks out and moves, with no extra roll", () => {
    // s1 will be gaoled; find a seed where s0's first roll is not doubles and s1's is doubles.
    const seed = seedWhere((r) => !r[0]!.doubles && r[1]!.doubles, 2);
    let s = gaol(game(seed), "s1");
    s = setup(s, (d) => Object.values(d.modules.events.seats).forEach((x) => (x!.assessorPreference = "flat")));
    s = roll(s, "s0").state;
    s = E.apply(s, { type: "core/endTurn", seat: "s0" }).state;
    while (s.pending.length) s = E.apply(s, E.docket(s, s.pending[0]!.seats[0]!)[0]!.action).state;
    expect(s.turn.active).toBe("s1");
    const r = roll(s, "s1");
    expect(ofType(r.events, "events/gaolReleased")[0]).toMatchObject({ reason: "doubles", bailPaid: 0 });
    expect(isInGaol(r.state, "s1")).toBe(false);
    const moved = ofType(r.events, "core/moved")[0]!;
    expect(moved.from).toBe(10);
    expect(r.state.turn.mayRollAgain).toBe(false);
  });

  it("failed doubles keep the token in its cell; each turn is one attempt", () => {
    const seed = seedWhere((r) => !r[0]!.doubles, 1);
    const s = setup(gaol(game(seed), "s0"), (d) => {
      d.turn.rolled = false;
      d.turn.mayRollAgain = false;
      d.turn.phase = "desk";
      d.modules.events.seats.s0!.gaol!.enteredTurn = 0;
    });
    const r = roll(s, "s0");
    expect(ofType(r.events, "core/rollHeld")).toHaveLength(1);
    expect(r.state.seats[0]!.position).toBe(10);
    expect(gaolRecord(r.state, "s0")!.attempts).toBe(1);
    expect(E.legalActions(r.state, "s0").map((a) => a.type)).toContain("core/endTurn");
    const end = E.apply(r.state, { type: "core/endTurn", seat: "s0" }).state;
    expect(gaolRecord(end, "s0")!.turnsServed).toBe(1);
  });

  it("doubles on the first attempt free the seat at once", () => {
    const seed = seedWhere((r) => r[0]!.doubles, 1);
    const s = setup(gaol(game(seed), "s0"), (d) => {
      d.turn.rolled = false;
      d.turn.phase = "desk";
      d.modules.events.seats.s0!.gaol!.enteredTurn = 0;
      d.modules.events.seats.s0!.assessorPreference = "flat";
    });
    const r = roll(s, "s0");
    expect(isInGaol(r.state, "s0")).toBe(false);
    expect(r.state.seats[0]!.position).not.toBe(10);
    expect(r.state.turn.mayRollAgain).toBe(false);
  });

  it("serving time exactly: turnsServed ticks at the seat's close of business and releases at 3 with bail", () => {
    let s = gaol(game(4), "s1");
    s = setup(s, (d) => (d.modules.events.seats.s1!.gaol!.turnsServed = 2));
    const c = cash(s, "s1");
    // Close s0's turn, then s1's turn: make s1 forfeit its roll so only time can free it.
    s = E.apply(roll(s, "s0").state, { type: "core/endTurn", seat: "s0" }).state;
    while (s.pending.length) s = E.apply(s, E.docket(s, s.pending[0]!.seats[0]!)[0]!.action).state;
    expect(s.turn.active).toBe("s1");
    s = setup(s, (d) => {
      d.turn.rolled = true;
      d.turn.phase = "resolve";
    });
    const r = E.apply(s, { type: "core/endTurn", seat: "s1" });
    expect(ofType(r.events, "events/gaolReleased")[0]).toMatchObject({ seat: "s1", reason: "served", bailPaid: 10000 });
    expect(cash(r.state, "s1")).toBe(c - 10000);
  });

  it("pay bail: before rolling, on your turn, with the cash", () => {
    let s = gaol(game(), "s0");
    // Gaoled on its own turn: s0 has already 'rolled'; bail must wait for the next turn.
    expect(() => E.apply(s, { type: "events/payBail", seat: "s0" })).toThrow(/before rolling/);
    s = E.apply(s, { type: "core/endTurn", seat: "s0" }).state;
    expect(() => E.apply(s, { type: "events/payBail", seat: "s0" })).toThrow(/your turn/);
    s = nextTurnOf(s, "s0");
    expect(isInGaol(s, "s0")).toBe(true);
    const c = cash(s, "s0");
    const r = E.apply(s, { type: "events/payBail", seat: "s0" });
    expect(cash(r.state, "s0")).toBe(c - 10000);
    expect(isInGaol(r.state, "s0")).toBe(false);
    expect(E.legalActions(r.state, "s0").map((a) => a.type)).toContain("core/roll");
    const broke = setup(s, (d) => give(d, "s0", -cash(d, "s0") + 50));
    expect(() => E.apply(broke, { type: "events/payBail", seat: "s0" })).toThrow(/INSUFFICIENT_FUNDS/);
  });

  it("lawyer appeal: fee by tier, success odds 30/45/60/75%, once per turn; Barrister half fee +20%", () => {
    let s = gaol(game(12), "s0");
    s = E.apply(s, { type: "core/endTurn", seat: "s0" }).state;
    s = nextTurnOf(s, "s0");
    expect(isInGaol(s, "s0")).toBe(true);
    const lines = E.docket(s, "s0").filter((l) => l.action.type === "events/lawyerAppeal");
    expect(lines.map((l) => l.cost)).toEqual([5000, 20000, 50000, 120000]);
    expect(lines.map((l) => l.hint)).toEqual(["30% chance of release", "45% chance of release", "60% chance of release", "75% chance of release"]);
    const c = cash(s, "s0");
    const r = E.apply(s, { type: "events/lawyerAppeal", seat: "s0", tier: 1 });
    expect(cash(r.state, "s0")).toBe(c - 20000);
    const heard = ofType(r.events, "events/appealHeard")[0]!;
    expect(heard.chanceBp).toBe(4500);
    expect(isInGaol(r.state, "s0")).toBe(!heard.success);
    if (!heard.success) expect(() => E.apply(r.state, { type: "events/lawyerAppeal", seat: "s0", tier: 0 })).toThrow(/One appeal per turn/);

    const b = setup(game(12, 4, { seats: [{ kind: "human", name: "B", background: "barrister" }] }), () => {});
    let bs = gaol(b, "s0");
    bs = E.apply(bs, { type: "core/endTurn", seat: "s0" }).state;
    bs = nextTurnOf(bs, "s0");
    expect(isInGaol(bs, "s0")).toBe(true);
    const bl = E.docket(bs, "s0").filter((l) => l.action.type === "events/lawyerAppeal");
    expect(bl.map((l) => l.cost)).toEqual([2500, 10000, 25000, 60000]);
    expect(bl[3]!.hint).toBe("95% chance of release");
  });

  it("Mayor's pardon (dispatched by politics): once per year per seat", () => {
    let s = gaol(game(), "s2");
    s = internal(s, { type: "events/pardon", seat: "s2" }).state;
    expect(isInGaol(s, "s2")).toBe(false);
    s = gaol(s, "s2");
    expect(() => internal(s, { type: "events/pardon", seat: "s2" })).toThrow(/one pardon per year/);
  });
});

describe("Conditions (§8.1)", () => {
  it("Injured skips the next roll and clears at that turn's close of business", () => {
    let s = internal(game(), { type: "events/addCondition", seat: "s1", condition: "injured" }).state;
    expect(restrictions(s, "s1")).toMatchObject({ mayRoll: false, telephoneOnly: true, canDevelop: false });
    s = setup(s, (d) => Object.values(d.modules.events.seats).forEach((x) => (x!.assessorPreference = "flat")));
    s = E.apply(E.apply(s, { type: "core/roll", seat: "s0" }).state, { type: "core/endTurn", seat: "s0" }).state;
    while (s.turn.active === "s0" && s.pending.length) s = E.apply(s, E.docket(s, s.pending[0]!.seats[0]!)[0]!.action).state;
    while (s.turn.active === "s0") {
      const a = E.legalActions(s, "s0").find((x) => x.type === "core/roll") ?? E.legalActions(s, "s0").find((x) => x.type === "core/endTurn")!;
      s = E.apply(s, a).state;
    }
    expect(s.turn.active).toBe("s1");
    expect(s.turn.rolled).toBe(true);
    expect(E.legalActions(s, "s1").map((a) => a.type)).not.toContain("core/roll");
    expect(hasCondition(s, "s1", "injured")).toBe(true);
    const r = E.apply(s, { type: "core/endTurn", seat: "s1" });
    expect(hasCondition(r.state, "s1", "injured")).toBe(false);
  });

  it("a turn condition applied during the seat's own turn does not tick at that turn's close", () => {
    let s = internal(game(), { type: "events/addCondition", seat: "s0", condition: "brokenFingers" }).state;
    s = E.apply(E.apply(s, { type: "core/roll", seat: "s0" }).state, { type: "core/endTurn", seat: "s0" }).state;
    expect(hasCondition(s, "s0", "brokenFingers")).toBe(true);
    expect(restrictions(s, "s0")).toMatchObject({ canDraftContracts: false, canSignContracts: false, canTableMotions: false, mayRoll: true });
  });

  it("In Hiding: two skipped rolls, no rent collected", () => {
    let s = internal(game(), { type: "events/addCondition", seat: "s2", condition: "inHiding" }).state;
    expect(restrictions(s, "s2")).toMatchObject({ collectsRent: false, mayRoll: false, canBorrowHarbourmaster: false });
    s = setup(s, (d) => Object.values(d.modules.events.seats).forEach((x) => (x!.assessorPreference = "flat")));
    let skipped = 0;
    for (let i = 0; i < 40 && hasCondition(s, "s2", "inHiding"); i++) {
      const r = E.apply(s, E.legalActions(s, s.turn.active).find((x) => x.type === "core/roll") ?? E.legalActions(s, s.turn.active).find((x) => x.type === "core/endTurn")!);
      skipped += ofType(r.events, "events/rollSkipped").filter((e) => e.seat === "s2").length;
      s = r.state;
    }
    expect(skipped).toBe(2);
    expect(hasCondition(s, "s2", "inHiding")).toBe(false);
  });

  it("quarter conditions: Persona Non Grata lasts 8 quarters; one applied at a quarter end lasts a full quarter", () => {
    let s = internal(game(), { type: "events/addCondition", seat: "s0", condition: "personaNonGrata" }).state;
    expect(restrictions(s, "s0").canBorrowHarbourmaster).toBe(false);
    const c = ev(s).seats.s0!.conditions[0]!;
    expect(c).toMatchObject({ unit: "quarters", remaining: 8 });
    s = setup(s, (d) => {
      d.modules.events.seats.s0!.conditions[0]!.remaining = 1;
      d.modules.events.seats.s0!.conditions[0]!.freshAtQuarterEnd = true;
    });
    s = setup(s, (d) => Object.values(d.modules.events.seats).forEach((x) => (x!.assessorPreference = "flat")));
    const q1 = s.clock.quarter;
    while (s.clock.quarter === q1) s = E.apply(s, E.legalActions(s, s.turn.active).find((x) => x.type === "core/roll") ?? E.legalActions(s, s.turn.active).find((x) => x.type === "core/endTurn")!).state;
    expect(hasCondition(s, "s0", "personaNonGrata")).toBe(true);
  });

  it("open conditions stay until removed; receivership allows only rescue offers", () => {
    let s = internal(game(), { type: "events/addCondition", seat: "s3", condition: "inReceivership" }).state;
    expect(restrictions(s, "s3").onlyRescueOffers).toBe(true);
    expect(E.docket(s, "s3").filter((l) => l.action.type === "events/buyInsurance")).toHaveLength(0);
    s = internal(s, { type: "events/removeCondition", seat: "s3", condition: "inReceivership" }).state;
    expect(restrictions(s, "s3").onlyRescueOffers).toBe(false);
  });

  it("under investigation: −10 disposition, no registered contracts; Celebrated +5 and ×2 reputation gains", () => {
    let s = internal(game(), { type: "events/addCondition", seat: "s1", condition: "underInvestigation" }).state;
    expect(restrictions(s, "s1")).toMatchObject({ canRegisterContracts: false, dispositionDelta: -10 });
    s = internal(s, { type: "events/addCondition", seat: "s1", condition: "celebrated" }).state;
    expect(restrictions(s, "s1")).toMatchObject({ dispositionDelta: -5, reputationGainMillis: 2000 });
  });
});

describe("St. Brigid's Infirmary (§8.3)", () => {
  it("admits as Injured with a ƒ50 bill (waived by Mutual Aid), takes flowers, discharges after one turn", () => {
    let s = internal(game(), { type: "events/sendToInfirmary", seat: "s1", cause: "riot" }).state;
    expect(isInInfirmary(s, "s1")).toBe(true);
    expect(hasCondition(s, "s1", "injured")).toBe(true);
    expect(cash(s, "s1")).toBe(200000 - 5000);
    const c2 = cash(s, "s2");
    s = applyAs(E, s, { type: "events/sendFlowers", seat: "s2", to: "s1" }).state;
    expect(cash(s, "s2")).toBe(c2 - 1000);
    expect(ev(s).effects.some((e) => e.kind === "reputation" && e.data.seat === "s2" && e.data.delta === 1)).toBe(true);
    expect(() => applyAs(E, s, { type: "events/sendFlowers", seat: "s2", to: "s1" })).toThrow(/already sent/);
    expect(() => applyAs(E, s, { type: "events/sendFlowers", seat: "s1", to: "s1" })).toThrow();
    s = setup(s, (d) => Object.values(d.modules.events.seats).forEach((x) => (x!.assessorPreference = "flat")));
    s = nextTurnOf(s, "s2");
    expect(isInInfirmary(s, "s1")).toBe(false);

    let m = applyAs(E, game(), { type: "events/buyInsurance", seat: "s1", policy: "mutualAid", target: null }).state;
    const before = cash(m, "s1");
    m = internal(m, { type: "events/sendToInfirmary", seat: "s1", cause: "tramDerailment" }).state;
    expect(cash(m, "s1")).toBe(before);
  });
});
