/**
 * Contracts wired into the modules that own the acts (GAME_DESIGN §13) with
 * the real registry: property reports rent and building and honours
 * registered restrictions and contract pledges; the Bourse keeps pledged
 * shares off the market and honours no_sell; politics reports stances for
 * vote_with clauses.
 */
import { describe, expect, it } from "vitest";
import {
  EngineError,
  WARDS,
  deepClone,
  rollDice,
  setLotOwner,
  transferShares,
  type Action,
  type GameEvent,
  type GameState,
  type SeatId,
} from "../../src/index";
import type { Clause, ContractDraft } from "../../src/modules/contracts/dsl";
import { realEngine as E } from "./sim";

const draft = (parties: SeatId[], clauses: Clause[], over: Partial<ContractDraft> = {}): ContractDraft => ({
  title: "Integration",
  parties,
  clauses,
  collateral: [],
  registered: true,
  expiryQuarter: 8,
  governing: "exact",
  ...over,
});
const clause = (id: string, action: Clause["action"]): Clause => ({ id, trigger: { kind: "immediately" }, action, penalty: null, repeat: false, governing: null });

function sign(s: GameState, d: ContractDraft): GameState {
  let r = E.apply(s, { type: "contracts/propose", seat: d.parties[0]!, draft: d } as Action);
  const id = (r.events.find((e) => e.type === "contracts/proposed") as Extract<GameEvent, { type: "contracts/proposed" }>).contract;
  for (const p of d.parties.slice(1)) r = E.apply(r.state, { type: "contracts/sign", seat: p, contract: id } as Action);
  expect(r.state.modules.contracts.contracts[id]!.status).toBe("active");
  return r.state;
}

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    return e instanceof EngineError ? e.code : String(e);
  }
  return "none";
}

const fresh = () => E.newGame({ seatCount: 3, seed: 77, rulesVersion: 2, seats: [{ kind: "human" }, { kind: "human" }, { kind: "human" }] });

describe("contracts ↔ property / bourse / politics", () => {
  it("rent on a deed under a registered rent share is split by the contracts module when property collects it", () => {
    let s = fresh();
    const sq = 39;
    setLotOwner(s, sq, "s1");
    s = sign(s, draft(["s1", "s2"], [clause("sh", { kind: "rent_share", owner: "s1", beneficiary: "s2", square: sq, bp: 2500 })]));
    // Put s0 exactly one roll short of the deed.
    const peek = rollDice(deepClone(s));
    const d = deepClone(s);
    d.seats[0]!.position = (sq - peek.total + 40) % 40;
    const before = { s1: d.ledger.cash.s1!, s2: d.ledger.cash.s2! };
    const r = E.apply(d, { type: "core/roll", seat: "s0" });
    const rent = r.events.find((e) => e.type === "property/rentPaid") as Extract<GameEvent, { type: "property/rentPaid" }>;
    expect(rent?.square).toBe(sq);
    const share = Math.floor((rent.cents * 2500) / 10000);
    expect(r.events.some((e) => e.type === "contracts/rentRedirected")).toBe(true);
    expect(r.state.ledger.cash.s2! - before.s2).toBeGreaterThanOrEqual(share - 1);
    expect(r.state.ledger.cash.s1! - before.s1).toBe(rent.cents - (r.state.ledger.cash.s2! - before.s2));
  });

  it("a declared council stance is reported to contracts for vote_with clauses", () => {
    let s = fresh();
    s = sign(s, draft(["s1", "s0"], [clause("v", { kind: "vote_with", party: "s1", other: "s0", items: "all" })]));
    // Find a stance the Docket offers both seats on the same motion, and declare opposite stances.
    const stance = (seat: SeatId) => E.legalActions(s, seat).find((a) => a.type === "politics/stance") as { motion: string } | undefined;
    if (!stance("s0")) {
      const table = E.legalActions(s, "s0").find((a) => a.type === "politics/table");
      expect(table).toBeDefined();
      s = E.apply(s, table!).state;
    }
    const m = stance("s0");
    expect(m).toBeDefined();
    s = E.apply(s, { type: "politics/stance", seat: "s0", motion: m!.motion, stance: 1 } as Action).state;
    // s0 is the "other" side of s1's vote_with clause: its vote is now on record for that item.
    const c = Object.values(s.modules.contracts.contracts).find((x) => x.draft.clauses.some((cl) => cl.id === "v"))!;
    expect(c.clauseState["v"]!.votes[m!.motion]).toMatchObject({ other: "yes", party: null });
  });

  it("a registered no_build clause blocks building; the Docket says why", () => {
    let s = fresh();
    const ward = WARDS[0]!;
    for (const x of ward.streets) setLotOwner(s, x, "s0");
    const build = { type: "property/build", seat: "s0", square: ward.streets[0]! } as Action;
    expect(E.legalActions(s, "s0").some((a) => JSON.stringify(a) === JSON.stringify(build))).toBe(true);
    s = sign(s, draft(["s0", "s1"], [clause("r", { kind: "restrict", party: "s0", beneficiary: "s1", what: "no_build", target: { kind: "ward", ward: ward.id } })]));
    expect(E.legalActions(s, "s0").some((a) => JSON.stringify(a) === JSON.stringify(build))).toBe(false);
    expect(code(() => E.apply(s, build))).toBe("PROPERTY_CONTRACT_RESTRICTED");
    const line = E.fullDocket(s, "s0").find((l) => JSON.stringify(l.action) === JSON.stringify(build));
    expect(line?.available).toBe(false);
    expect(line?.reason).toMatch(/contract/);
  });

  it("shares pledged as contract collateral cannot be sold on the Bourse; no_sell blocks the rest", () => {
    let s = fresh();
    transferShares(s, "ECONOMY", "s0", "PTC", 30);
    const loan = clause("l", { kind: "loan", lender: "s1", borrower: "s0", principalCents: 10_000, rateBp: 800, termQuarters: 4, schedule: "annuity", collateral: [0] });
    s = sign(s, draft(["s0", "s1"], [loan], { collateral: [{ party: "s0", asset: { kind: "shares", ticker: "PTC", qty: 20 } }] }));
    expect(code(() => E.apply(s, { type: "bourse/sell", seat: "s0", ticker: "PTC", qty: 11 } as Action))).toBe("INSUFFICIENT_HOLDINGS");
    expect(() => E.apply(s, { type: "bourse/sell", seat: "s0", ticker: "PTC", qty: 10 } as Action)).not.toThrow();
    for (const a of E.legalActions(s, "s0")) if (a.type === "bourse/sell") expect((a as { qty: number }).qty).toBeLessThanOrEqual(10);
    s = sign(s, draft(["s0", "s2"], [clause("r", { kind: "restrict", party: "s0", beneficiary: "s2", what: "no_sell", target: { kind: "ticker", ticker: "PTC" } })]));
    expect(code(() => E.apply(s, { type: "bourse/sell", seat: "s0", ticker: "PTC", qty: 5 } as Action))).toBe("BOURSE_CONTRACT_RESTRICTED");
    expect(E.legalActions(s, "s0").some((a) => a.type === "bourse/sell" && (a as { ticker: string }).ticker === "PTC")).toBe(false);
  });

  it("a deed pledged under a contract cannot also be mortgaged", () => {
    let s = fresh();
    setLotOwner(s, 39, "s0");
    const loan = clause("l", { kind: "loan", lender: "s1", borrower: "s0", principalCents: 10_000, rateBp: 800, termQuarters: 4, schedule: "annuity", collateral: [0] });
    s = sign(s, draft(["s0", "s1"], [loan], { collateral: [{ party: "s0", asset: { kind: "deed", square: 39 } }] }));
    expect(code(() => E.apply(s, { type: "property/mortgage", seat: "s0", square: 39 } as Action))).toBe("PROPERTY_PLEDGED");
  });

  it("an unregistered handshake no_bid is not blocking, but bidding is reported and breaches it", () => {
    let s = fresh();
    s = sign(s, draft(["s1", "s0"], [clause("r", { kind: "restrict", party: "s1", beneficiary: "s0", what: "no_bid", target: { kind: "any" } })], { registered: false }));
    // s0 lands on an unowned deed and declines: an English auction opens; s1 (human) bids.
    let d = deepClone(s);
    const peek = rollDice(deepClone(d));
    d.seats[0]!.position = (39 - peek.total + 40) % 40;
    d = E.apply(d, { type: "core/roll", seat: "s0" }).state;
    d = E.apply(d, { type: "property/decline", seat: "s0", square: 39 } as Action).state;
    const auction = d.modules.property.auctions[0]!;
    const r = E.apply(d, { type: "property/bid", seat: "s1", auction: auction.id, cents: (auction as { openingBid: number }).openingBid } as Action);
    const breach = r.events.find((e) => e.type === "contracts/breach") as Extract<GameEvent, { type: "contracts/breach" }> | undefined;
    expect(breach).toBeDefined();
    expect(breach!.breach).toMatchObject({ party: "s1" });
  });
});
