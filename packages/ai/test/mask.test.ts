/**
 * The AI's own view (mask.ts) hides what the LAN server never sends that seat (server/src/redact.ts):
 * another seat's councillor bonus points, its undiscovered Harbourmaster loan, a handshake it is not
 * party to (with its positions, flows and gifts) and, under edition 3, an unpaid fee between two
 * others. The two are held to the same answer here, and a rival's secret moves no AI reading.
 */
import { describe, expect, it } from "vitest";
import { MODULES, createEngine, deepClone, makeConfig, type GameState, type SeatId } from "@lien/engine";
import { redactState } from "../../server/src/redact";
import { raceView, seatState } from "../src/index";

const engine = createEngine(MODULES);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

function newGame(rulesVersion: number): GameState {
  return engine.newGame({ ...makeConfig({ seed: 7, seatCount: 3 }), rulesVersion });
}

const pos = (id: string, module: string, kind: string, debtor: string, creditor: string, terms: Record<string, unknown>) => ({
  id, kind, module, creditor, debtor, principal: 25_000, collateral: null, seniority: "unsecured", status: "open", openedQuarter: 1, terms,
});

/** A sitting councillor who votes for a player (not vacant, not the council's candidate). */
const firstVoter = (s: Any) => s.modules.politics.councillors.find((c: Any) => !c.vacant && c.id !== s.modules.politics.mayor);

/** A table with one of every secret the server keeps from a rival. */
function secrets(rulesVersion = 3): GameState {
  // A real Harbourmaster loan for s1 (own-turn), and a copy of it, discovered by an audit, for s2.
  const g = newGame(rulesVersion);
  const borrowed = engine.apply({ ...g, turn: { ...g.turn, active: "s1" } }, { type: "banking/hmBorrow", seat: "s1", cents: 25_000 }).state;
  const s = deepClone({ ...borrowed, turn: g.turn }) as Any;
  const hmId = Object.keys(s.positions).find((id) => s.positions[id].terms.loan === "harbourmaster")!;
  s.positions.PHM = { ...s.positions[hmId], id: "PHM" };
  delete s.positions[hmId];
  s.positions.PHX = { ...s.positions.PHM, id: "PHX", debtor: "s2", terms: { ...s.positions.PHM.terms, discovered: true } };
  s.positions.PUR = pos("PUR", "property", "unpaidRent", "s2", "s1", {});
  s.positions.P9 = pos("P9", "contracts", "loan", "s1", "s0", { contract: "C1" });
  s.positions.P10 = pos("P10", "contracts", "loan", "s2", "s0", { contract: "C2" });
  const ct = s.modules.contracts;
  ct.contracts.C1 = { id: "C1", proposer: "s0", status: "active", visibility: "private", draft: { title: "a quiet word", parties: ["s0", "s1"], clauses: [], collateral: [], registered: false, expiryQuarter: null, governing: "handshake" }, escrow: [] };
  ct.contracts.C2 = { id: "C2", proposer: "s0", status: "active", visibility: "public", draft: { title: "registered", parties: ["s0", "s2"], clauses: [], collateral: [], registered: true, expiryQuarter: null, governing: "registered" }, escrow: [] };
  ct.handshakeFlows = [{ contract: "C1", payer: "s1", payee: "s0", cents: 500, quarter: 1, audited: false }];
  ct.gifts = [
    { contract: "C1", from: "s0", to: "s1", cents: 9_000, quarter: 1, reversed: false },
    { contract: "C2", from: "s0", to: "s2", cents: 4_000, quarter: 1, reversed: false },
  ];
  ct.scandal = { s0: 1, s1: 2 };
  const c0 = firstVoter(s);
  c0.bonus = { s0: 5_000, s1: 7_000, s2: 3_000 };
  s.modules.politics.inbound.contractsScandal = { s1: 4 };
  return s as GameState;
}

/** The parts of a view this test compares between the AI's mask and the server's redaction. */
function secretsSeen(v: Any) {
  return {
    positions: Object.keys(v.positions).sort(),
    contracts: Object.keys(v.modules.contracts.contracts).sort(),
    handshakeFlows: v.modules.contracts.handshakeFlows,
    gifts: v.modules.contracts.gifts,
    contractScandal: v.modules.contracts.scandal,
    bonus: v.modules.politics.councillors.map((c: Any) => c.bonus),
    contractsScandal: v.modules.politics.inbound.contractsScandal,
  };
}

describe("the AI's view mirrors the server's redaction", () => {
  for (const rules of [2, 3]) {
    it(`edition ${rules}: each seat's mask hides exactly what the server hides`, () => {
      const s = secrets(rules);
      for (const seat of ["s0", "s1", "s2"] as SeatId[]) {
        const ai = seatState(s, seat);
        const lan = redactState(s, seat).state;
        expect(secretsSeen(ai), `${seat}`).toEqual(secretsSeen(lan));
      }
    });
  }

  it("a rival cannot see another seat's HM loan, handshake, its gift, an unpaid fee between others, or others' bonus points", () => {
    const s = secrets();
    const v = seatState(s, "s0") as Any;
    // s0 is party to C1 (the handshake) and its loan P9, and to C2; not to s1's Harbourmaster loan nor s2's unpaid fee.
    expect(v.positions.PHM).toBeUndefined();
    expect(v.positions.PUR).toBeUndefined();
    expect(v.positions.P9).toBeTruthy();
    expect(v.positions.PHX).toBeTruthy(); // discovered by an audit: public
    const at = (x: Any) => x.modules.politics.councillors.find((c: Any) => c.id === firstVoter(s).id);
    expect(at(v).bonus).toEqual({ s0: 5_000 });
    const r = seatState(s, "s2") as Any;
    expect(r.positions.PHM).toBeUndefined();
    expect(r.positions.P9).toBeUndefined();
    expect(r.positions.PUR).toBeTruthy(); // its own unpaid fee
    expect(r.modules.contracts.contracts.C1).toBeUndefined();
    expect(r.modules.contracts.handshakeFlows).toEqual([]);
    expect(r.modules.contracts.gifts.map((g: Any) => g.contract)).toEqual(["C2"]);
    expect(r.modules.contracts.scandal).toEqual({});
    expect(at(r).bonus).toEqual({ s2: 3_000 });
    expect(r.modules.politics.inbound.contractsScandal).toEqual({});
    // The original is untouched.
    expect(at(s).bonus).toEqual({ s0: 5_000, s1: 7_000, s2: 3_000 });
    expect(s.positions.PHM).toBeTruthy();
  });

  it("a rival's secret moves none of the AI's readings of him", () => {
    const base = deepClone(newGame(3));
    const sec = secrets();
    // Net worth of s1, as s2 reads it: his undiscovered loan is not in it.
    const noLoan = deepClone(sec);
    delete (noLoan.positions as Any).PHM;
    const nwNoLoan = engine.netWorth(seatState(noLoan, "s2") as GameState, "s1");
    expect(engine.netWorth(seatState(sec, "s2") as GameState, "s1")).toBe(nwNoLoan);
    expect(engine.netWorth(sec, "s1")).toBeLessThan(engine.netWorth(noLoan, "s1")); // the true figure does count it
    // The election score s2 reads for s1 with the first councillor: s1's bonus points there are not in it.
    const id = firstVoter(base).id;
    const read = (vs: GameState) => {
      const rv = raceView(vs, "s2");
      return rv.score("s1", rv.voters.find((c) => c.id === id)!);
    };
    expect(read(seatState(sec, "s2") as GameState)).toBeCloseTo(read(seatState(base, "s2") as GameState), 12);
    expect(read(sec) - read(base)).toBeCloseTo(7, 9); // unmasked, his ƒ70 of bonus would show
  });
});
