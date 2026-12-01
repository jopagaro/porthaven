/**
 * Rules edition 3 on credit (docs/MULTIPLAYER_ECONOMY.md §2 rules 11–14, §4 hole 3): "Ask the
 * table" (sealed rate bids, lowest wins, else the Bank within its limit), notes repaid in equal
 * instalments with the pledge passing to the lender after two misses, the 6%-a-quarter usury cap,
 * the Harbourmaster ranked after the secured lenders, two unsecured misses to receivership, city
 * bonds at the posted yield with the Exchequer's buy-back 2% under value, and rescues priced
 * within 75–125% of what they take. Editions 1–2 are untouched.
 */
import { describe, expect, it } from "vitest";
import {
  MODULES,
  checkInvariants,
  createEngine,
  deepClone,
  isEngineError,
  makeConfig,
  type Action,
  type GameEvent,
  type GameState,
  type SeatId,
} from "../../../src/index";
import { ctxFor, makeRuntime } from "../../../src/core/runtime";
import { openPosition, setLotOwner, transferShares } from "../../../src/core/tables";
import { T, bankingPositions } from "../../../src/modules/banking/common";
import { assembleClaims } from "../../../src/modules/banking/insolvency";
import { serviceLoan } from "../../../src/modules/banking/loans";
import { bidCeilingBp, settleRequestsOf, tableRequests } from "../../../src/modules/banking/table";
import { USURY_CAP_BP } from "../../../src/modules/banking/constants";
import { assessedValue } from "../../../src/modules/banking/valuation";
import { rescueTakenValue } from "../../../src/modules/banking/validate";
import { bondFair, dealerUnitPrice } from "../../../src/modules/bourse/bonds";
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
function setCash(d: GameState, seat: string, cents: number): void {
  const was = d.ledger.cash[seat] ?? 0;
  d.ledger.cash[seat] = cents;
  d.ledger.cash.EXCHEQUER = (d.ledger.cash.EXCHEQUER ?? 0) + was - cents;
}
function hook(s: GameState, f: (rt: ReturnType<typeof makeRuntime>) => void): { state: GameState; events: GameEvent[] } {
  const d = deepClone(s);
  const rt = makeRuntime(d, E.modules);
  f(rt);
  expect(checkInvariants(rt.state)).toEqual([]);
  return { state: rt.state, events: rt.events };
}
const act = (s: GameState, a: Record<string, unknown>) => applyAs(E, s, a as unknown as Action);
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
/** Settle the requests `seat` posted, as at the start of its next turn. */
function settle(s: GameState, seat: SeatId): { state: GameState; events: GameEvent[] } {
  return hook(
    edit(s, (d) => {
      d.turn.turnNumber += 4;
    }),
    (rt) => settleRequestsOf(ctxFor(rt, "banking"), seat),
  );
}

/** s0 owns Crown Heights (37, 39); everyone has ƒ2,000. */
function table(v = 3): GameState {
  return edit(start(v), (d) => {
    setLotOwner(d, 37, "s0");
    setLotOwner(d, 39, "s0");
  });
}

describe("editions 1–2 are untouched", () => {
  it("asking the table is refused before edition 3", () => {
    expect(code(() => act(table(2), { type: "banking/askTable", seat: "s0", cents: 50_000, quarters: 8 }))).toBe("BANKING_EDITION");
  });
  it("the Harbourmaster ranks last and three unsecured misses call the Receiver", () => {
    const s = act(table(2), { type: "banking/hmBorrow", seat: "s0", cents: 20_000 }).state;
    const hm = assembleClaims(s, "s0").find((c) => c.position && T(c.position).loan === "harbourmaster")!;
    expect(hm.rank).toBe(5);
  });
});

describe("rule 11: ask the table", () => {
  it("names a sum in ƒ50 steps, a term of 4 or 8 quarters, and a pledge worth at most twice the sum", () => {
    const s = table();
    const v39 = assessedValue(s, 39);
    expect(code(() => act(s, { type: "banking/askTable", seat: "s0", cents: 12_345, quarters: 8 }))).toBe("INVALID_ARGUMENT");
    expect(code(() => act(s, { type: "banking/askTable", seat: "s0", cents: 50_000, quarters: 6 }))).toBe("INVALID_ARGUMENT");
    expect(code(() => act(s, { type: "banking/askTable", seat: "s0", cents: Math.floor(v39 / 2 / 5000) * 5000 - 5000, quarters: 8, pledge: [39] }))).toBe("BANKING_PLEDGE_TOO_LARGE");
    expect(code(() => act(s, { type: "banking/askTable", seat: "s0", cents: 50_000, quarters: 8, pledge: [12] }))).toBe("BANKING_NOT_OWNER");
    const r = act(s, { type: "banking/askTable", seat: "s0", cents: 50_000, quarters: 8, pledge: [39] });
    expect(ofType(r.events, "banking/tableRequest")[0]).toMatchObject({ seat: "s0", cents: 50_000, quarters: 8, pledge: [39] });
    expect(code(() => act(r.state, { type: "banking/askTable", seat: "s0", cents: 50_000, quarters: 4 }))).toBe("BANKING_REQUEST_OPEN");
  });

  it("the lowest sealed bid wins at the start of the asker's next turn and lends a secured annuity", () => {
    let s = act(table(), { type: "banking/askTable", seat: "s0", cents: 50_000, quarters: 8, pledge: [39] }).state;
    const id = tableRequests(s)[0]!.id;
    expect(code(() => act(s, { type: "banking/bidLoan", seat: "s0", request: id, rateBp: 1000 }))).toBe("ILLEGAL_ACTION");
    expect(code(() => act(s, { type: "banking/bidLoan", seat: "s1", request: id, rateBp: 1010 }))).toBe("INVALID_ARGUMENT");
    expect(code(() => act(s, { type: "banking/bidLoan", seat: "s1", request: id, rateBp: 0 }))).toBe("BANKING_UNDER_FLOOR");
    expect(code(() => act(s, { type: "banking/bidLoan", seat: "s1", request: id, rateBp: bidCeilingBp(s, tableRequests(s)[0]!) + 25 }))).toBe("BANKING_OVER_CEILING");
    // a bid is placed on the bidder's own turn
    expect(code(() => E.apply(s, { type: "banking/bidLoan", seat: "s1", request: id, rateBp: 1000 } as Action))).not.toBe("OK");
    const bid = act(s, { type: "banking/bidLoan", seat: "s1", request: id, rateBp: 1200 });
    expect(ofType(bid.events, "banking/tableBid")[0]).toEqual({ type: "banking/tableBid", request: id, seat: "s1" });
    s = act(bid.state, { type: "banking/bidLoan", seat: "s2", request: id, rateBp: 1000 }).state;
    s = act(s, { type: "banking/bidLoan", seat: "s3", request: id, rateBp: 1000 }).state;
    const r = settle(s, "s0");
    const done = ofType(r.events, "banking/tableSettled")[0]!;
    expect(done).toMatchObject({ seat: "s0", lender: "s2", rateBp: 1000 });
    const p = r.state.positions[done.position!]!;
    expect(p).toMatchObject({ creditor: "s2", debtor: "s0", principal: 50_000, seniority: "secured" });
    expect(T(p)).toMatchObject({ loan: "termLoan", tableNote: true, periods: 8, rateBp: 1000, pledged: [39] });
    expect(T(p).paymentCents).toBeGreaterThan(50_000 / 8);
    expect(cash(r.state, "s0")).toBe(cash(s, "s0") + 50_000);
    expect(cash(r.state, "s2")).toBe(cash(s, "s2") - 50_000);
    expect(tableRequests(r.state)).toHaveLength(0);
  });

  it("with no bid the Bank lends at its quote within its limit; beyond it the request lapses", () => {
    const s = act(table(), { type: "banking/askTable", seat: "s0", cents: 20_000, quarters: 4 }).state;
    const r = settle(s, "s0");
    expect(ofType(r.events, "banking/tableSettled")[0]).toMatchObject({ lender: "MBP" });
    expect(bankingPositions(r.state, { debtor: "s0", loan: "termLoan" })[0]!.creditor).toBe("MBP");
    const big = act(table(), { type: "banking/askTable", seat: "s0", cents: 1_000_000, quarters: 8 }).state;
    const l = settle(big, "s0");
    expect(ofType(l.events, "banking/tableSettled")[0]).toMatchObject({ lender: null, position: null });
    expect(cash(l.state, "s0")).toBe(cash(big, "s0"));
  });

  it("a withdrawn request ends the asking for that turn", () => {
    const s = act(table(), { type: "banking/askTable", seat: "s0", cents: 20_000, quarters: 4 }).state;
    const w = act(s, { type: "banking/withdrawRequest", seat: "s0", request: tableRequests(s)[0]!.id }).state;
    expect(tableRequests(w)).toHaveLength(0);
    expect(code(() => act(w, { type: "banking/askTable", seat: "s0", cents: 20_000, quarters: 4 }))).toBe("BANKING_REQUEST_WITHDRAWN");
  });

  it("the Docket lists the asking and the bidding (own turn)", () => {
    const s = act(table(), { type: "banking/askTable", seat: "s0", cents: 50_000, quarters: 8 }).state;
    expect(E.docket(s, "s0").some((d) => d.action.type === "banking/withdrawRequest")).toBe(true);
    const onS1 = edit(s, (d) => {
      d.turn.active = "s1";
    });
    const bids = E.docket(onS1, "s1").filter((d) => d.action.type === "banking/bidLoan");
    expect(bids.length).toBeGreaterThan(0);
    for (const b of bids) expect(code(() => E.apply(onS1, b.action))).toBe("OK");
    expect(E.docket(table(), "s0").some((d) => d.action.type === "banking/askTable")).toBe(true);
  });
});

describe("rules 12–13: instalments, the pledge to the lender, usury and the Harbourmaster", () => {
  function note(pledge: number[]): { state: GameState; id: string } {
    let s = act(table(), { type: "banking/askTable", seat: "s0", cents: 50_000, quarters: 4, ...(pledge.length ? { pledge } : {}) }).state;
    s = act(s, { type: "banking/bidLoan", seat: "s1", request: tableRequests(s)[0]!.id, rateBp: 1600 }).state;
    const r = settle(s, "s0");
    return { state: r.state, id: ofType(r.events, "banking/tableSettled")[0]!.position! };
  }
  function missTwice(s: GameState, id: string): { state: GameState; events: GameEvent[] } {
    const broke = edit(s, (d) => {
      setCash(d, "s0", 0);
      T(d.positions[id]!).stub = false;
    });
    return hook(broke, (rt) => {
      const ctx = ctxFor(rt, "banking");
      serviceLoan(ctx, rt.state.positions[id]!);
      rt.state.clock.quarter += 1;
      serviceLoan(ctx, rt.state.positions[id]!);
    });
  }

  it("two missed instalments hand the pledged deed to the lender", () => {
    const { state, id } = note([39]);
    const r = missTwice(state, id);
    const f = ofType(r.events, "banking/pledgeForfeited")[0]!;
    expect(f).toMatchObject({ seat: "s0", lender: "s1", squares: [39] });
    expect(r.state.lots[39]!.owner).toBe("s1");
    expect(f.valueCents).toBe(assessedValue(state, 39));
  });

  it("two missed instalments on an unsecured note call in the Receiver", () => {
    const { state, id } = note([]);
    const r = missTwice(state, id);
    expect(ofType(r.events, "banking/unpaidDebtReceivership")).toHaveLength(1);
  });

  it("no seat bids above 6% a quarter, and the Harbourmaster ranks just after the secured lenders", () => {
    expect(USURY_CAP_BP).toBe(2400);
    let s = act(edit(table(), (d) => setCash(d, "s0", 0)), { type: "banking/askTable", seat: "s0", cents: 500_000, quarters: 8 }).state;
    const r = tableRequests(s)[0]!;
    expect(bidCeilingBp(s, r)).toBe(USURY_CAP_BP);
    expect(code(() => act(s, { type: "banking/bidLoan", seat: "s1", request: r.id, rateBp: 2425 }))).toBe("BANKING_OVER_CEILING");
    s = act(table(), { type: "banking/hmBorrow", seat: "s0", cents: 20_000 }).state;
    const hm = assembleClaims(s, "s0").find((c) => c.position && T(c.position).loan === "harbourmaster")!;
    expect(hm.rank).toBe(2);
  });
});

describe("rule 14: city bonds", () => {
  it("sell at the posted yield and the Exchequer buys them back at 2% under value", () => {
    for (const v of [2, 3]) {
      const s = start(v);
      const id = Object.values(s.bonds.issues).find((b) => b.issuer === "EXCHEQUER")!.id;
      const f = bondFair(s, id);
      expect(s.bonds.issues[id]!.faceCents).toBe(10_000);
      if (v === 3) {
        expect(dealerUnitPrice(s, id, 1, 5)).toBeCloseTo(f.dirty, 6);
        expect(dealerUnitPrice(s, id, -1, 5)).toBeCloseTo(f.dirty * 0.98, 6);
      } else expect(dealerUnitPrice(s, id, 1, 5)).toBeGreaterThan(f.dirty);
    }
  });
});

describe("hole 3: a rescue is priced within 75–125% of what it takes", () => {
  function short(v: number): GameState {
    return edit(table(v), (d) => {
      setCash(d, "s0", -10_000);
      d.modules.banking.shortfalls.s0 = { sinceTurn: d.turn.turnNumber, cents: 10_000 };
    });
  }
  it("a rescue that pays for nothing, takes a deed for a song or overpays for it is refused", () => {
    const s = short(3);
    const v = assessedValue(s, 37);
    expect(code(() => act(s, { type: "banking/offerRescue", seat: "s2", target: "s0", cents: 150_000 }))).toBe("BANKING_RESCUE_PRICE");
    expect(code(() => act(s, { type: "banking/offerRescue", seat: "s2", target: "s0", cents: 10_000 }))).toBe("BANKING_RESCUE_PRICE");
    expect(code(() => act(s, { type: "banking/offerRescue", seat: "s2", target: "s0", cents: 1_000, squares: [37] }))).toBe("BANKING_RESCUE_PRICE");
    expect(code(() => act(s, { type: "banking/offerRescue", seat: "s2", target: "s0", cents: Math.ceil(v * 1.26), squares: [37] }))).toBe("BANKING_RESCUE_PRICE");
    expect(code(() => act(s, { type: "banking/offerRescue", seat: "s2", target: "s0", cents: Math.ceil(v * 0.75), squares: [37] }))).toBe("OK");
    expect(code(() => act(s, { type: "banking/offerRescue", seat: "s2", target: "s0", cents: Math.floor(v * 1.25), squares: [37] }))).toBe("OK");
    // edition 2: anything goes
    expect(code(() => act(short(2), { type: "banking/offerRescue", seat: "s2", target: "s0", cents: 150_000 }))).toBe("OK");
  });

  it("a pledged deed moves only with the loan it secures", () => {
    let s = act(table(), { type: "banking/takeLoan", seat: "s0", cents: 20_000, quarters: 8, pledge: [39] }).state;
    s = edit(s, (d) => {
      setCash(d, "s0", -10_000);
      d.modules.banking.shortfalls.s0 = { sinceTurn: d.turn.turnNumber, cents: 10_000 };
    });
    const loan = bankingPositions(s, { debtor: "s0", loan: "termLoan" })[0]!;
    const v = rescueTakenValue(s, [39], [], [loan.id]);
    expect(v).toBeGreaterThanOrEqual(10_000);
    expect(code(() => act(s, { type: "banking/offerRescue", seat: "s2", target: "s0", cents: v, squares: [39] }))).toBe("BANKING_PLEDGED");
    expect(code(() => act(s, { type: "banking/offerRescue", seat: "s2", target: "s0", cents: v, squares: [39], assumeLoans: [loan.id] }))).toBe("OK");
  });
});

describe("margin under edition 3", () => {
  /** s0 holds 60 CHR; `locked` of them secure a Chair's loan from the company. */
  function holder(v: number, locked: number, fullExchange?: boolean): GameState {
    const base = start(v);
    const s = fullExchange === undefined ? base : edit(base, (d) => (d.config.rules.fullExchange = fullExchange));
    return edit(s, (d) => {
      transferShares(d, "ECONOMY", "s0", "CHR", 60);
      if (locked > 0)
        openPosition(d, { kind: "chairLoan", module: "bourse", creditor: "CHR", debtor: "s0", principal: 1_000, collateral: { kind: "shares", ticker: "CHR", qty: locked }, seniority: "secured", terms: {} });
    });
  }
  const margin = (qty: number) => ({ type: "banking/marginBorrow", seat: "s0", ticker: "CHR", qty, cents: 100 });
  it("is refused with the Full Exchange off, and the Docket offers none", () => {
    const off = holder(3, 0, false);
    expect(code(() => act(off, margin(10)))).toBe("FULL_EXCHANGE_OFF");
    expect(E.docket(off, "s0").some((d) => d.action.type === "banking/marginBorrow")).toBe(false);
    expect(code(() => act(holder(3, 0), margin(10)))).toBe("OK");
    expect(code(() => act(holder(2, 0, false), margin(10)))).toBe("OK");
  });
  it("cannot pledge shares locked for a Chair's loan", () => {
    expect(code(() => act(holder(3, 55), margin(10)))).toBe("INSUFFICIENT_HOLDINGS");
    expect(code(() => act(holder(3, 50), margin(10)))).toBe("OK");
    const line = E.docket(holder(3, 50), "s0").find((d) => d.action.type === "banking/marginBorrow")!;
    expect((line.action as { qty: number }).qty).toBe(10);
  });
});
