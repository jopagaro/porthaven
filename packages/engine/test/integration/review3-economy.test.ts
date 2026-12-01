/**
 * Edition 3 economy fixes from the third review (docs/MULTIPLAYER_ECONOMY.md §2, §4):
 *   #3  a Chair's loan is settled by the receivership and never charged to a bankrupt seat
 *   #4  absolute rounds count the rounds actually played when roundsPerQuarter changes
 *   #5  the gift tax values what is performed, when it is performed (refunded as the gap closes)
 *   #9  a pledged term loan / table note is assumed only with its deeds
 *   #15 the Harbourmaster is paid in a class of his own before tax
 *   #16 listings open at fair value
 *   gaps: rent shares are valued in the gift test; receiver-paid unpaid rent pays the ward levy
 *   stress: MBP issues its own bonds without paying itself a fee; a game whose last seats fail
 *           together has a winner
 * Editions 1–2 are untouched.
 */
import { describe, expect, it } from "vitest";
import {
  MODULES,
  QUARTER_STEPS,
  checkInvariants,
  createEngine,
  deepClone,
  makeConfig,
  roundsPerQuarter,
  type Action,
  type GameEvent,
  type GameState,
  type SeatId,
} from "../../src/index";
import { ctxFor, makeRuntime } from "../../src/core/runtime";
import { drive, finishGame, landOn, markBankrupt } from "../../src/core/turn";
import { setLotLevel, setLotOwner, addLotBuildSpend } from "../../src/core/tables";
import { absRound } from "../../src/modules/events/queries";
import { chairLoanOf, fairValueCents } from "../../src/modules/bourse";
import { chairLoanService } from "../../src/modules/bourse/chair";
import { issueTerms } from "../../src/modules/bourse/bonds";
import { enterReceivership, settleAuction } from "../../src/modules/banking/insolvency";
import { bankingRefusal } from "../../src/modules/banking";
import { settleRequestsOf, tableRequests } from "../../src/modules/banking/table";
import { assessedValue } from "../../src/modules/banking/valuation";
import { fireQuarterTriggers } from "../../src/modules/contracts/exec";
import { UNPAID_RENT, streetRent, streetSquare, wardLevyOf } from "../../src/modules/property";
import { applyAs } from "../helpers/turn";
import { clause, draft } from "../modules/contracts/helpers";
import type { ContractDraft } from "../../src/modules/contracts/dsl";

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
function hook(s: GameState, f: (rt: ReturnType<typeof makeRuntime>) => void): { state: GameState; events: GameEvent[] } {
  const d = deepClone(s);
  const rt = makeRuntime(d, E.modules);
  f(rt);
  expect(checkInvariants(rt.state)).toEqual([]);
  return { state: rt.state, events: rt.events };
}
/** Move cash between an account and the Exchequer (keeps Σ cash = 0). */
function setCash(d: GameState, who: string, cents: number): void {
  const was = d.ledger.cash[who] ?? 0;
  d.ledger.cash[who] = cents;
  d.ledger.cash.EXCHEQUER = (d.ledger.cash.EXCHEQUER ?? 0) + was - cents;
}
const cash = (s: GameState, e: string) => s.ledger.cash[e] ?? 0;
const ofType = <T extends GameEvent["type"]>(ev: GameEvent[], t: T) => ev.filter((e) => e.type === t) as Array<Extract<GameEvent, { type: T }>>;
function signAll(s: GameState, d: ContractDraft): { state: GameState; events: GameEvent[]; id: string } {
  let r = E.apply(s, { type: "contracts/propose", seat: d.parties[0]!, draft: d } as Action);
  const id = ofType(r.events, "contracts/proposed")[0]!.contract;
  const events = [...r.events];
  for (const p of d.parties.slice(1)) {
    r = E.apply(r.state, { type: "contracts/sign", seat: p, contract: id } as Action);
    events.push(...r.events);
  }
  expect(checkInvariants(r.state)).toEqual([]);
  return { state: r.state, events, id };
}
/** Run the contracts quarter triggers as at quarter `q`'s end. */
function quarterTriggers(s: GameState, q: number): { state: GameState; events: GameEvent[] } {
  return hook(
    edit(s, (d) => {
      d.clock.quarter = q;
    }),
    (rt) => fireQuarterTriggers(ctxFor(rt, "contracts")),
  );
}
const taxNet = (ev: GameEvent[], seat: SeatId) =>
  ofType(ev, "contracts/giftTax").filter((e) => e.payer === seat).reduce((a, e) => a + e.cents, 0) -
  ofType(ev, "contracts/giftTaxRefunded").filter((e) => e.payer === seat).reduce((a, e) => a + e.cents, 0);
const giftsOf = (s: GameState) => ((s.modules.contracts as unknown as { gifts?: Array<{ contract: string; from: string; to: string; cents: number }> }).gifts ?? []);

// ---------------------------------------------------------------------------------------- #4

describe("#4 absolute rounds survive a change of roundsPerQuarter (edition 3)", () => {
  const closeQuarter = (v: number) =>
    hook(
      edit(start(v), (d) => {
        d.seats[3]!.status = "bankrupt";
        d.turn.phase = "quarterEnd";
        d.clock.round = d.clock.roundsPerQuarter + 1;
        d.clock.quarterStep = QUARTER_STEPS.length;
      }),
      (rt) => drive(rt),
    ).state;

  it("edition 3 counts the rounds played: the next quarter's first round follows the last one", () => {
    const s0 = start(3);
    const rpq4 = s0.clock.roundsPerQuarter;
    const atEnd = edit(s0, (d) => {
      d.turn.phase = "quarterEnd";
      d.clock.round = rpq4 + 1;
    });
    const s = closeQuarter(3);
    expect(s.clock.roundsPerQuarter).toBe(roundsPerQuarter(3));
    expect(s.clock.roundsPerQuarter).not.toBe(rpq4);
    expect(s.clock.roundsBefore).toBe(rpq4);
    expect(absRound(s)).toBe(rpq4 + 1);
    // the quarter-end (round rpq+1 of Q1) and the next round 1 are the same absolute round
    expect(absRound(atEnd)).toBe(absRound(s));
    // a strike started at Q1's end for one round is still on, not instantly over
    const later = edit(s, (d) => {
      d.clock.round = 2;
    });
    expect(absRound(later)).toBe(rpq4 + 2);
  });

  it("editions 1–2 keep (quarter − 1) × roundsPerQuarter + round and never set roundsBefore", () => {
    const s = closeQuarter(2);
    expect(s.clock.roundsBefore).toBeUndefined();
    expect(absRound(s)).toBe((s.clock.quarter - 1) * s.clock.roundsPerQuarter + s.clock.round);
  });
});

// ---------------------------------------------------------------------------------------- #5

describe("#5 the gift tax values what is performed, when it is performed (edition 3)", () => {
  const withDeed = (v: number) => edit(start(v), (d) => setLotOwner(d, 39, "s0"));

  it("a return payment that never runs does not hide a gift: the deed is taxed at signing", () => {
    const s = withDeed(3);
    const v = assessedValue(s, 39);
    const dodge = draft(["s0", "s1"], [
      clause("d", { kind: "transfer_deed", from: "s0", to: "s1", square: 39 }),
      clause("p", { kind: "pay", from: "s1", to: "s0", cents: v }, { trigger: { kind: "at_quarter", n: 40 } }),
    ]);
    const r = signAll(s, dodge);
    expect(taxNet(r.events, "s1")).toBe(Math.round(v / 2));
    expect(giftsOf(r.state).filter((g) => g.from === "s0" && g.to === "s1").reduce((a, g) => a + g.cents, 0)).toBe(v - Math.round(v / 2));
  });

  it("future payments are not taxed at signing; each is taxed when it runs", () => {
    const s = start(3);
    const annuity = draft(["s0", "s1"], [clause("q", { kind: "pay", from: "s0", to: "s1", cents: 10_000 }, { trigger: { kind: "every_quarter", from: 2, to: 5 } })], {
      expiryQuarter: 6,
    });
    const r = signAll(s, annuity);
    expect(ofType(r.events, "contracts/giftTax")).toHaveLength(0);
    expect(giftsOf(r.state)).toHaveLength(0);
    const q2 = quarterTriggers(r.state, 2);
    expect(ofType(q2.events, "contracts/giftTax")).toEqual([expect.objectContaining({ payer: "s1", cents: 5_000, clause: "q" })]);
    const q3 = quarterTriggers(q2.state, 3);
    expect(taxNet(q3.events, "s1")).toBe(5_000);
  });

  it("an instalment sale is taxed at signing and refunded as the instalments are paid", () => {
    const s = withDeed(3);
    const v = assessedValue(s, 39);
    const half = Math.round(v / 2);
    const sale = draft(["s0", "s1"], [
      clause("d", { kind: "transfer_deed", from: "s0", to: "s1", square: 39 }),
      clause("p1", { kind: "pay", from: "s1", to: "s0", cents: half }, { trigger: { kind: "at_quarter", n: 2 } }),
      clause("p2", { kind: "pay", from: "s1", to: "s0", cents: v - half }, { trigger: { kind: "at_quarter", n: 3 } }),
    ]);
    const ex0 = cash(s, "EXCHEQUER");
    const r = signAll(s, sale);
    expect(taxNet(r.events, "s1")).toBe(Math.round(v / 2));
    const q2 = quarterTriggers(r.state, 2);
    const q3 = quarterTriggers(q2.state, 3);
    expect(ofType(q3.events, "contracts/giftTaxRefunded").length).toBeGreaterThan(0);
    expect(taxNet([...r.events, ...q2.events, ...q3.events], "s1")).toBe(0);
    // only the registration fee stays with the Exchequer; the gift record is gone
    const fee = ofType(r.events, "contracts/activated")[0]!.feeCents;
    expect(cash(q3.state, "EXCHEQUER") - ex0).toBe(fee);
    expect(giftsOf(q3.state).filter((g) => g.from === "s0")).toHaveLength(0);
  });

  it("a handshake is taxed when it is performed, not when it is signed", () => {
    const s = start(3);
    const r = signAll(s, draft(["s0", "s1"], [clause("p", { kind: "pay", from: "s0", to: "s1", cents: 20_000 })], { registered: false }));
    expect(ofType(r.events, "contracts/giftTax")).toHaveLength(0);
    const c = Object.values(r.state.modules.contracts.contracts).find((x) => x.id === r.id)!;
    const due = c.dues[0]!;
    const p = applyAs(E, r.state, { type: "contracts/perform", seat: "s0", contract: r.id, due: due.id } as Action);
    expect(ofType(p.events, "contracts/giftTax")).toEqual([expect.objectContaining({ payer: "s1", cents: 10_000 })]);
  });

  it("editions 1–2: no book, no whole-deal tax", () => {
    const s = withDeed(2);
    const r = signAll(s, draft(["s0", "s1"], [clause("d", { kind: "transfer_deed", from: "s0", to: "s1", square: 39 })]));
    expect(ofType(r.events, "contracts/giftTax")).toHaveLength(0);
    expect(Object.values(r.state.modules.contracts.contracts)[0]!.giftBook).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------- rent share

describe("design gap: a rent share is valued in the gift test as its rent is passed on (edition 3)", () => {
  it("each rent passed on for nothing is taxed half to the beneficiary", () => {
    const s = edit(start(3), (d) => {
      setLotOwner(d, 37, "s0");
      setLotOwner(d, 39, "s0");
    });
    const r = signAll(s, draft(["s0", "s1"], [clause("r", { kind: "rent_share", owner: "s0", beneficiary: "s1", square: 39, bp: 5000 })], { expiryQuarter: 6 }));
    expect(ofType(r.events, "contracts/giftTax")).toHaveLength(0);
    const rent = streetRent(r.state, 39).cents;
    const landed = hook(r.state, (rt) => landOn(rt, "s2", 39));
    const passed = ofType(landed.events, "contracts/rentRedirected")[0]!.cents;
    expect(passed).toBeGreaterThan(0);
    expect(passed).toBeLessThanOrEqual(rent);
    expect(taxNet(landed.events, "s1")).toBe(Math.round(passed / 2));
  });
});

// ---------------------------------------------------------------------------------------- #3

describe("#3 a Chair's loan is settled by the receivership (edition 3)", () => {
  /** s0 chairs CHR with 60 shares, CHR holds ƒ1,000; s0 borrows ƒ400. */
  function borrowed(): GameState {
    let s = edit(start(3), (d) => {
      const n = d.shares.outstanding.CHR!;
      const mine = Math.floor(n * 0.6);
      d.shares.holdings.s0 = { ...(d.shares.holdings.s0 ?? {}), CHR: mine };
      const others = Object.keys(d.shares.holdings).filter((h) => h !== "s0");
      for (const h of others) if (d.shares.holdings[h]!.CHR) delete d.shares.holdings[h]!.CHR;
      d.shares.holdings.ECONOMY = { ...(d.shares.holdings.ECONOMY ?? {}), CHR: n - mine };
      const top = 100_000 - (d.ledger.cash.CHR ?? 0);
      d.ledger.cash.CHR = 100_000;
      d.ledger.cash.ECONOMY = (d.ledger.cash.ECONOMY ?? 0) - top;
    });
    s = applyAs(E, s, { type: "bourse/chairLoan", seat: "s0", ticker: "CHR", cents: 40_000 } as Action).state;
    expect(chairLoanOf(s, "s0", "CHR")!.principal).toBe(40_000);
    // the shares are nearly worthless: the pledge covers little of the loan
    return edit(s, (d) => {
      (d.modules.bourse.companies.CHR as { refE4: number }).refE4 = 10 * 10_000;
    });
  }

  it("the receiver's payment closes the loan and the rest is written off; no interest follows", () => {
    const s = borrowed();
    const r = hook(s, (rt) => {
      const ctx = ctxFor(rt, "banking");
      enterReceivership(ctx, "s0");
      const id = rt.state.modules.banking.receiverships.s0?.auction;
      if (id) settleAuction(ctx, rt.state.modules.banking.auctions[id]!);
    });
    const settled = ofType(r.events, "bourse/chairLoanSettled");
    expect(settled).toHaveLength(1);
    expect(chairLoanOf(r.state, "s0", "CHR")).toBeNull();
    expect(Object.values(r.state.positions).some((p) => p.kind === "chairLoan" && p.status === "open")).toBe(false);
    // the quarter-end charges nothing more
    const k0 = cash(r.state, "CHR");
    const q = hook(r.state, (rt) => chairLoanService(rt.state, ctxFor(rt, "bourse")));
    expect(cash(q.state, "CHR")).toBe(k0);
    expect(ofType(q.events, "bourse/chairLoanCalled")).toHaveLength(0);
  });

  it("a loan still open on a bankrupt seat is written off, never charged", () => {
    const s = edit(borrowed(), (d) => {
      d.seats[0]!.status = "bankrupt";
    });
    const s0 = cash(s, "s0");
    const q = hook(s, (rt) => chairLoanService(rt.state, ctxFor(rt, "bourse")));
    expect(cash(q.state, "s0")).toBe(s0);
    expect(ofType(q.events, "bourse/chairLoanSettled")).toEqual([expect.objectContaining({ seat: "s0", ticker: "CHR", paid: 0, writtenOff: 40_000 })]);
    expect(chairLoanOf(q.state, "s0", "CHR")).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------- #9

describe("#9 a pledged term loan or table note is assumed only with its deeds (edition 3)", () => {
  function noted(v: number): { s: GameState; note: string } {
    let s = edit(start(v), (d) => {
      setLotOwner(d, 37, "s0");
      setLotOwner(d, 39, "s0");
    });
    s = applyAs(E, s, { type: "banking/askTable", seat: "s0", cents: 50_000, quarters: 8, pledge: [39, 37] } as Action).state;
    s = applyAs(E, s, { type: "banking/bidLoan", seat: "s1", request: tableRequests(s)[0]!.id, rateBp: 1200 } as Action).state;
    const r = hook(
      edit(s, (x) => (x.turn.turnNumber += 4)),
      (rt) => settleRequestsOf(ctxFor(rt, "banking"), "s0"),
    );
    s = edit(r.state, (d) => {
      setCash(d, "s0", -100);
      d.modules.banking.shortfalls.s0 = { sinceTurn: d.turn.turnNumber, cents: 100 };
    });
    const note = Object.values(s.positions).find((p) => p.creditor === "s1" && p.debtor === "s0")!.id;
    return { s, note };
  }
  const offer = (s: GameState, extra: Record<string, unknown>) =>
    bankingRefusal(s, { type: "banking/offerRescue", seat: "s2", target: "s0", cents: 100, ...extra } as never);

  it("refused without every pledged deed the target still owns; allowed with them", () => {
    const { s, note } = noted(3);
    expect(offer(s, { assumeLoans: [note] })?.code).toBe("BANKING_PLEDGED");
    expect(offer(s, { assumeLoans: [note], squares: [39] })?.code).toBe("BANKING_PLEDGED");
    expect(offer(s, { assumeLoans: [note], squares: [39, 37] })?.code).not.toBe("BANKING_PLEDGED");
  });
});

// --------------------------------------------------------------------------------------- #15

describe("#15 the Harbourmaster is paid before tax arrears (edition 3)", () => {
  it("with too little for both, the Harbourmaster's class is paid first", () => {
    const s = edit(start(3), (d) => {
      setLotOwner(d, 39, "s0");
      setCash(d, "s0", 0);
    });
    let st = applyAs(E, s, { type: "banking/hmBorrow", seat: "s0", cents: 10_000 } as Action).state;
    st = edit(st, (d) => {
      setCash(d, "s0", 0);
      // a tax claim of ƒ500 alongside
      const id = "TAXTEST";
      d.positions[id] = {
        id,
        kind: "taxArrears",
        module: "events",
        creditor: "EXCHEQUER",
        debtor: "s0",
        principal: 50_000,
        collateral: null,
        seniority: "tax",
        terms: {},
        status: "open",
        openedQuarter: d.clock.quarter,
        openedTurn: d.turn.turnNumber,
      } as never;
    });
    const r = hook(st, (rt) => {
      const ctx = ctxFor(rt, "banking");
      enterReceivership(ctx, "s0");
      const id = rt.state.modules.banking.receiverships.s0?.auction;
      if (id) settleAuction(ctx, rt.state.modules.banking.auctions[id]!);
    });
    const dist = ofType(r.events, "banking/distribution").filter((e) => e.rank === 2);
    const hm = dist.find((e) => e.claim !== "TAXTEST")!;
    const tax = dist.find((e) => e.claim === "TAXTEST")!;
    expect(dist.indexOf(hm)).toBeLessThan(dist.indexOf(tax));
    expect(hm.paid).toBe(hm.claimCents);
  });
});

// --------------------------------------------------------------------------------------- #16

describe("#16 a listing opens at its fair value (edition 3)", () => {
  it("fair value at the start equals the listing price, net cash included", () => {
    const s = start(3);
    for (const t of ["PTC", "CHR", "GLC"]) {
      const c = s.modules.bourse.companies[t] as { listingPriceCents: number };
      expect(fairValueCents(s, t)).toBeCloseTo(c.listingPriceCents, 0);
    }
  });
});

// ------------------------------------------------------------------------------- ward levy gap

describe("design gap: unpaid rent the receiver pays still owes the ward levy (edition 3)", () => {
  it("the landlord gets what the receiver paid less the levy; the levy goes to the economy", () => {
    const s = edit(start(3), (d) => {
      for (const sq of [37, 39]) {
        setLotOwner(d, sq, "s1");
        setLotLevel(d, sq, 4 as never);
        addLotBuildSpend(d, sq, 4 * (streetSquare(sq)?.buildCost ?? 0));
      }
      setCash(d, "s2", 10_000);
      setLotOwner(d, 1, "s2"); // something for the receiver to sell
    });
    const st = hook(s, (rt) => landOn(rt, "s2", 39)).state;
    const pos = Object.values(st.positions).find((p) => p.kind === UNPAID_RENT)!;
    const landlord = cash(st, "s1");
    const econ = cash(st, "ECONOMY");
    const r = hook(st, (rt) => {
      const ctx = ctxFor(rt, "banking");
      enterReceivership(ctx, "s2");
      const id = rt.state.modules.banking.receiverships.s2?.auction;
      if (id) settleAuction(ctx, rt.state.modules.banking.auctions[id]!);
    });
    const paid = ofType(r.events, "banking/distribution").find((e) => e.claim === pos.id)!.paid;
    expect(paid).toBeGreaterThan(0);
    const levy = wardLevyOf(st, 39, paid)!.cents;
    expect(levy).toBeGreaterThan(0);
    expect(cash(r.state, "s1") - landlord).toBe(paid - levy);
    expect(cash(r.state, "ECONOMY") - econ).toBeGreaterThanOrEqual(levy);
  });
});

// ------------------------------------------------------------------------------- stress items

describe("stress: MBP's own bond issue", () => {
  it("MBP pays no underwriting fee to itself", () => {
    for (const v of [2, 3]) expect(issueTerms(start(v), "MBP", 8, 10).fee).toBe(0);
    expect(issueTerms(start(3), "CHR", 8, 10).fee).toBeGreaterThan(0);
  });
});

describe("stress: the last seats failing together (edition 3)", () => {
  function allFail(v: number, shortfalls: Record<string, number>): GameState {
    return hook(start(v), (rt) => {
      rt.state.seats[0]!.status = "bankrupt";
      rt.state.seats[1]!.status = "bankrupt";
      for (const [seat, sf] of Object.entries(shortfalls)) markBankrupt(rt, seat as SeatId, sf);
      finishGame(rt);
    }).state;
  }
  it("the seat with the smallest shortfall wins; ties go to the earlier seat", () => {
    expect(allFail(3, { s2: 50_000, s3: 30_000 }).result).toMatchObject({ winner: "s3", reason: "the last magnates failed together; the smallest shortfall wins" });
    expect(allFail(3, { s3: 30_000, s2: 30_000 }).result!.winner).toBe("s2");
  });
  it("editions 1–2 keep 'no solvent magnate left'", () => {
    expect(allFail(2, { s2: 50_000, s3: 30_000 }).result).toMatchObject({ winner: null, reason: "no solvent magnate left" });
  });
});
