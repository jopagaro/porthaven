import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { EngineError, STREET_SQUARES, checkInvariants, stateHash, type Action, type DevLevel, type GameState, type SeatId } from "../../../src/index";
import { eventsDocket } from "../../../src/modules/events";
import type { EventsAction } from "../../../src/modules/events/actions";
import { CONDITION_KINDS } from "../../../src/modules/events/state";
import { E, ev, own, setup } from "./helpers";

const DECK_N = { gazette: 14, memo: 14, tip: 12 } as const;

function checkEvents(s: GameState): void {
  expect(checkInvariants(s)).toEqual([]);
  const e = ev(s);
  for (const c of e.crime) {
    expect(Number.isInteger(c)).toBe(true);
    expect(c).toBeGreaterThanOrEqual(0);
    expect(c).toBeLessThanOrEqual(10);
  }
  for (const seat of s.seats) {
    const r = e.seats[seat.id]!;
    expect(e.conditions[seat.id]).toEqual(r.conditions.map((c) => c.kind));
    expect(e.inGaol[seat.id]).toBe(r.gaol !== null);
    expect(r.conditions.some((c) => c.kind === "inGaol")).toBe(r.gaol !== null);
    if (r.gaol) expect(seat.position).toBe(10);
    if (r.infirmary) expect(r.conditions.some((c) => c.kind === "injured")).toBe(true);
    expect(new Set(r.conditions.map((c) => c.kind)).size).toBe(r.conditions.length);
    for (const c of r.conditions) if (c.unit !== "open") expect(c.remaining).toBeGreaterThan(0);
  }
  for (const [deck, n] of Object.entries(DECK_N)) {
    const d = e.decks[deck as keyof typeof DECK_N];
    expect([...d.draw, ...d.discard].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
  }
  for (let i = 1; i < e.effects.length; i++) expect(e.effects[i]!.seq).toBeGreaterThan(e.effects[i - 1]!.seq);
  for (const book of Object.values(s.shares.holdings)) for (const q of Object.values(book)) expect(q).toBeGreaterThanOrEqual(0);
  for (const book of Object.values(s.bonds.holdings)) for (const q of Object.values(book)) expect(q).toBeGreaterThanOrEqual(0);
  // Net worth contributions of events positions cancel across the two sides.
  let sum = 0;
  for (const id of [...s.seats.map((x) => x.id), "EXCHEQUER"]) {
    const nwEvents = E.netWorth(s, id) - (s.ledger.cash[id] ?? 0);
    sum += nwEvents;
  }
  expect(sum).toBe(0);
}

/** Internal actions a test driver may send (some will be refused; refusals must leave state untouched). */
function internalFor(seat: SeatId, k: number, w: number): EventsAction {
  const kinds = ["harbourFire", "greatFlood", "gasExplosion", "tramDerailment", "influenza", "riot"] as const;
  const offences = ["card", "contempt", "smuggling", "indictment", "auditFraud"] as const;
  switch (k % 11) {
    case 0:
      return { type: "events/triggerDisaster", kind: kinds[w % kinds.length]! };
    case 1:
      return { type: "events/addCondition", seat, condition: CONDITION_KINDS[w % CONDITION_KINDS.length]! };
    case 2:
      return { type: "events/sendToGaol", seat, offence: offences[w % offences.length]! };
    case 3:
      return { type: "events/startStrike", ward: (w % 8) + 1, rounds: (w % 2) + 1, cause: "fuzz" };
    case 4:
      return { type: "events/adjustCrime", ward: w % 3 === 0 ? null : (w % 8) + 1, delta: (w % 7) - 3 };
    case 5:
      return { type: "events/drawCard", seat, deck: (["gazette", "memo", "tip"] as const)[w % 3]! };
    case 6:
      return { type: "events/sendToInfirmary", seat, cause: "fuzz" };
    case 7:
      return { type: "events/removeCondition", seat, condition: CONDITION_KINDS[w % CONDITION_KINDS.length]! };
    case 8:
      return { type: "events/reportOutage", ward: (w % 8) + 1 };
    case 9:
      return { type: "events/pardon", seat };
    default:
      return { type: "events/setInputs", inputs: { mood: w % 100, cyclePhase: (["boom", "bust", "expansion", "overheating"] as const)[w % 4]!, rentPolicy: { [String((w % 8) + 1)]: "gouging" } } };
  }
}

function randomStep(s: GameState, pick: number, k: number, w: number, log: Action[]): GameState {
  const seats = s.seats.filter((x) => x.status === "active").map((x) => x.id);
  // One step in five sends an internal action.
  if (k % 5 === 0) {
    const a = { type: "macro/dispatch", inner: internalFor(seats[w % seats.length]!, k, w) } as unknown as Action;
    try {
      const r = E.apply(s, a);
      log.push(a);
      return r.state;
    } catch (e) {
      expect(e).toBeInstanceOf(EngineError);
      return s;
    }
  }
  // Answer pending decisions first; otherwise any seat's legal action, mostly the active seat's.
  const pendingSeats = s.pending.flatMap((p) => p.seats);
  const seat = pendingSeats.length ? pendingSeats[pick % pendingSeats.length]! : k % 3 === 0 ? seats[pick % seats.length]! : s.turn.active;
  const legal = E.legalActions(s, seat);
  if (legal.length === 0) {
    const active = E.legalActions(s, s.turn.active);
    if (active.length === 0) throw new Error(`no legal action anywhere (phase ${s.turn.phase}, pending ${s.pending.length})`);
    const a = active[pick % active.length]!;
    log.push(a);
    return E.apply(s, a).state;
  }
  const a = legal[pick % legal.length]!;
  log.push(a);
  return E.apply(s, a).state; // must not throw: the Docket only lists applicable actions
}

const scenario = fc.record({
  seed: fc.integer({ min: 0, max: 0xffffffff }),
  seats: fc.integer({ min: 2, max: 8 }),
  deeds: fc.array(fc.record({ sq: fc.constantFrom(...STREET_SQUARES), owner: fc.integer({ min: 0, max: 7 }), level: fc.integer({ min: 0, max: 4 }) }), {
    maxLength: 22,
  }),
  steps: fc.array(fc.tuple(fc.nat(1000), fc.nat(1000), fc.nat(1000)), { minLength: 20, maxLength: 160 }),
});

function build(seed: number, seats: number, deeds: { sq: number; owner: number; level: number }[]): GameState {
  return setup(E.newGame({ seed, seatCount: seats }), (d) => {
    for (const x of deeds) own(d, `s${x.owner % seats}` as SeatId, x.sq, x.level as DevLevel);
  });
}

describe("events fuzz (fast-check)", () => {
  it("random legal and internal actions keep M/S/B and every events invariant", () => {
    fc.assert(
      fc.property(scenario, ({ seed, seats, deeds, steps }) => {
        let s = build(seed, seats, deeds);
        const log: Action[] = [];
        for (const [pick, k, w] of steps) {
          if (s.status !== "playing") break;
          s = randomStep(s, pick, k, w, log);
          checkEvents(s);
        }
      }),
      { numRuns: 40 },
    );
  });

  it("the full Docket is consistent: available lines apply, unavailable ones carry a reason", () => {
    fc.assert(
      fc.property(scenario, ({ seed, seats, deeds, steps }) => {
        let s = build(seed, seats, deeds);
        const log: Action[] = [];
        for (const [pick, k, w] of steps.slice(0, 60)) {
          if (s.status !== "playing") break;
          s = randomStep(s, pick, k, w, log);
        }
        for (const seat of s.seats.map((x) => x.id)) {
          for (const line of eventsDocket(s, seat)) {
            expect(line.label.length).toBeGreaterThan(0);
            expect(["Property", "Money", "Market", "Politics", "Law", "Turn"]).toContain(line.group);
            if (line.available) {
              expect(line.reason).toBeNull();
              expect(() => E.apply(s, line.action)).not.toThrow();
            } else {
              expect(typeof line.reason).toBe("string");
              expect(() => E.apply(s, line.action)).toThrow(EngineError);
            }
          }
        }
      }),
      { numRuns: 25 },
    );
  });

  it("replay: the same seed and actions give an identical state (and hash)", () => {
    fc.assert(
      fc.property(scenario, ({ seed, seats, deeds, steps }) => {
        const start = build(seed, seats, deeds);
        let s = start;
        const log: Action[] = [];
        for (const [pick, k, w] of steps) {
          if (s.status !== "playing") break;
          s = randomStep(s, pick, k, w, log);
        }
        let again = start;
        for (const a of log) again = E.apply(again, a).state;
        expect(again).toEqual(s);
        expect(stateHash(again)).toBe(stateHash(s));
        expect(JSON.parse(JSON.stringify(s))).toEqual(s);
      }),
      { numRuns: 20 },
    );
  });

  it("a long random game exercises every subsystem", () => {
    // Coverage is unioned over a few seeds so it does not hinge on one trajectory.
    const seen = new Set<string>();
    for (const gameSeed of [2024, 2025, 2026]) longGame(gameSeed, seen);
    for (const t of [
      "events/cardDrawn",
      "events/tipReceived",
      "events/gaolEntered",
      "events/gaolReleased",
      "events/conditionAdded",
      "events/conditionRemoved",
      "events/infirmaryAdmitted",
      "events/strikeStarted",
      "events/disaster",
      "events/buildingDamaged",
      "events/taxCharged",
      "events/insurance",
      "events/crimeUpdated",
      "events/gazetteEdition",
      "events/effect",
    ])
      expect(seen, t).toContain(t);
  });

  function longGame(gameSeed: number, seen: Set<string>): void {
    let s = build(gameSeed, 5, [
      { sq: 1, owner: 0, level: 3 },
      { sq: 3, owner: 0, level: 3 },
      { sq: 21, owner: 1, level: 4 },
      { sq: 23, owner: 1, level: 4 },
      { sq: 37, owner: 2, level: 4 },
      { sq: 39, owner: 2, level: 4 },
      { sq: 6, owner: 3, level: 2 },
      { sq: 8, owner: 3, level: 2 },
      { sq: 9, owner: 3, level: 2 },
    ]);
    const log: Action[] = [];
    let x = 12345 + gameSeed;
    const rnd = () => (x = (Math.imul(x, 1103515245) + 12345) >>> 0) % 1000;
    for (let i = 0; i < 4000 && s.status === "playing"; i++) {
      const before = s;
      s = randomStep(s, rnd(), rnd(), rnd(), log);
      if (s !== before) {
        const r = E.apply(before, log[log.length - 1]!);
        for (const e of r.events) seen.add(e.type);
      }
    }
    checkEvents(s);
    expect(s.clock.quarter).toBeGreaterThan(3);
  }

  it("refused actions never mutate the input state", () => {
    const s = build(3, 4, [{ sq: 1, owner: 0, level: 2 }]);
    const frozen = JSON.stringify(s);
    for (const a of [
      { type: "events/payBail", seat: "s0" },
      { type: "events/lawyerAppeal", seat: "s1", tier: 2 },
      { type: "events/tenderBid", seat: "s0", cents: 100 },
      { type: "events/concedeStrike", seat: "s0", ward: 1 },
      { type: "events/buyInsurance", seat: "s1", policy: "fire", target: 1 },
      { type: "events/buyInsurance", seat: "s0", policy: "fire", target: 4 },
      { type: "events/sendFlowers", seat: "s0", to: "s1" },
      { type: "events/assessorChoice", seat: "s0", choice: "flat" },
      { type: "events/drawCard", seat: "s0", deck: "gazette" },
    ] as Action[]) {
      expect(() => E.apply(s, a)).toThrow(EngineError);
      expect(JSON.stringify(s)).toBe(frozen);
    }
  });
});
