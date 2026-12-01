/**
 * On other players' turns (GAME_DESIGN §3.7): which actions a seat may take when it
 * is not the active seat, and while a decision is pending. The rule lives in
 * src/core/turnRules.ts; modules declare offTurnActions / answerActions.
 */
import { describe, expect, it } from "vitest";
import {
  MODULES,
  checkInvariants,
  createEngine,
  deepClone,
  isEngineError,
  makeConfig,
  ONLY_ON_YOUR_TURN,
  turnRuleOf,
  type Action,
  type GameState,
  type SeatId,
  type TurnRule,
} from "../../src/index";
import { onTurnOf } from "../helpers/turn";

const engine = createEngine(MODULES);

/** The audit table: every player action and its timing class. */
const RULES: Record<string, TurnRule> = {
  "core/roll": "own",
  "core/endTurn": "own",
  // property
  "property/buy": "answer",
  "property/decline": "answer",
  "property/bid": "answer",
  "property/pass": "answer",
  "property/sealedBid": "answer",
  "property/build": "own",
  "property/demolish": "own",
  "property/mortgage": "own",
  "property/redeem": "own",
  "property/setRentPolicy": "own",
  "property/payArrears": "own",
  // banking
  "banking/takeLoan": "own",
  "banking/mortgage": "own",
  "banking/redeem": "own",
  "banking/repay": "own",
  "banking/marginBorrow": "offTurn",
  "banking/marginSell": "offTurn",
  "banking/hmBorrow": "own",
  "banking/hmSetRollover": "own",
  "banking/hmPayInKind": "own",
  "banking/hmReport": "own",
  "banking/hireBodyguards": "own",
  "banking/payPoliceChief": "own",
  "banking/smuggle": "own",
  "banking/refuseFavour": "own",
  "banking/sealedBid": "answer",
  "banking/offerRescue": "answer",
  "banking/acceptRescue": "answer",
  "banking/withdrawRescue": "answer",
  // bourse
  "bourse/buy": "offTurn",
  "bourse/sell": "offTurn",
  "bourse/openingBell": "offTurn",
  "bourse/repayMargin": "offTurn",
  "bourse/short": "offTurn",
  "bourse/cover": "offTurn",
  "bourse/buyBond": "offTurn",
  "bourse/sellBond": "offTurn",
  "bourse/tender": "offTurn",
  "bourse/withdrawTender": "offTurn",
  "bourse/rumour": "own",
  "bourse/report": "own",
  "bourse/issueBond": "own",
  "bourse/ipo": "own",
  "bourse/tenderOffer": "own",
  "bourse/squeezeOut": "own",
  "bourse/setPayout": "own",
  "bourse/poisonPill": "own",
  "bourse/injunction": "own",
  "bourse/inviteWhiteKnight": "own",
  // contracts
  "contracts/propose": "offTurn",
  "contracts/sign": "offTurn",
  "contracts/reject": "offTurn",
  "contracts/withdraw": "offTurn",
  "contracts/answerSettlement": "offTurn",
  "contracts/perform": "own",
  "contracts/repayLoan": "own",
  "contracts/exercise": "own",
  "contracts/goToPapers": "own",
  "contracts/fileSuit": "own",
  "contracts/hireCounsel": "own",
  "contracts/offerSettlement": "own",
  "contracts/withdrawSuit": "own",
  "contracts/appeal": "own",
  "contracts/counterSue": "own",
  // politics
  "politics/table": "own",
  "politics/stance": "own",
  "politics/lobby": "own",
  "politics/donate": "own",
  "politics/bribe": "own",
  "politics/campaign": "own",
  "politics/backMayor": "own",
  "politics/editorial": "own",
  "politics/setUpkeep": "own",
  "politics/tenderBid": "own",
  "politics/requestPardon": "own",
  // events
  "events/assessorChoice": "answer",
  "events/tenderBid": "answer",
  "events/setAssessorPreference": "own",
  "events/payBail": "own",
  "events/lawyerAppeal": "own",
  "events/buyInsurance": "own",
  "events/cancelInsurance": "own",
  "events/concedeStrike": "own",
  "events/hireStrikebreakers": "own",
  "events/sendFlowers": "own",
};

/** A plausible instance of each player action for `seat` (fields need not make it legal). */
function sample(type: string, seat: SeatId): Action {
  const other: SeatId = seat === "s1" ? "s2" : "s1";
  const by: Record<string, Record<string, unknown>> = {
    "property/buy": { square: 39 },
    "property/decline": { square: 39 },
    "property/bid": { auction: "AU1", cents: 1000 },
    "property/pass": { auction: "AU1" },
    "property/sealedBid": { auction: "AU1", cents: 0 },
    "property/build": { square: 1 },
    "property/demolish": { square: 1 },
    "property/mortgage": { square: 1 },
    "property/redeem": { square: 1 },
    "property/setRentPolicy": { ward: 1, policy: "firm" },
    "banking/takeLoan": { cents: 10_000, quarters: 8 },
    "banking/mortgage": { square: 1 },
    "banking/redeem": { square: 1 },
    "banking/repay": { position: "P1", cents: 100 },
    "banking/marginBorrow": { ticker: "PTC", qty: 1, cents: 100 },
    "banking/marginSell": { position: "P1", qty: 1 },
    "banking/hmBorrow": { cents: 10_000 },
    "banking/hmSetRollover": { auto: true },
    "banking/hmPayInKind": { asset: { kind: "shares", ticker: "PTC", qty: 1 } },
    "banking/sealedBid": { auction: "D1", bids: {} },
    "banking/offerRescue": { target: other, cents: 100 },
    "banking/acceptRescue": { offer: "R1" },
    "banking/withdrawRescue": { offer: "R1" },
    "bourse/buy": { ticker: "PTC", qty: 1 },
    "bourse/sell": { ticker: "PTC", qty: 1 },
    "bourse/openingBell": { ticker: "PTC", qty: 1 },
    "bourse/repayMargin": { ticker: "PTC", cents: 100 },
    "bourse/short": { ticker: "PTC", qty: 1 },
    "bourse/cover": { ticker: "PTC", qty: 1 },
    "bourse/buyBond": { bond: "B1", units: 1 },
    "bourse/sellBond": { bond: "B1", units: 1 },
    "bourse/tender": { offer: "TO1", qty: 1 },
    "bourse/withdrawTender": { offer: "TO1" },
    "bourse/rumour": { ticker: "PTC", direction: 1 },
    "bourse/report": { target: other, ticker: "PTC" },
    "bourse/issueBond": { units: 1, quarters: 8 },
    "bourse/ipo": { ward: 1, ticker: "DOC", floatBp: 4900 },
    "bourse/tenderOffer": { ticker: "PTC", priceCents: 10_000, qty: 1 },
    "bourse/squeezeOut": { ticker: "PTC" },
    "bourse/setPayout": { ticker: "PTC", payoutBp: 0 },
    "bourse/poisonPill": { ticker: "PTC" },
    "bourse/injunction": { offer: "TO1" },
    "bourse/inviteWhiteKnight": { offer: "TO1" },
    "contracts/propose": { draft: { title: "x", parties: [seat, other], clauses: [], collateral: [], registered: false, expiryQuarter: null, governing: "exact" } },
    "contracts/sign": { contract: "CT1" },
    "contracts/reject": { contract: "CT1" },
    "contracts/withdraw": { contract: "CT1" },
    "contracts/answerSettlement": { case: "CASE1", offer: "CASE1-o1", accept: false },
    "contracts/perform": { contract: "CT1", due: "d1" },
    "contracts/repayLoan": { contract: "CT1", clause: "L" },
    "contracts/exercise": { contract: "CT1", clause: "O" },
    "contracts/goToPapers": { contract: "CT1", breach: "b1" },
    "contracts/fileSuit": { defendant: other, contract: null, clause: null, claimCents: 1000, counsel: "clerk" },
    "contracts/hireCounsel": { case: "CASE1", tier: "solicitor" },
    "contracts/offerSettlement": { case: "CASE1", cents: 100 },
    "contracts/withdrawSuit": { case: "CASE1" },
    "contracts/appeal": { case: "CASE1", counsel: "clerk" },
    "contracts/counterSue": { case: "CASE1", claimCents: 1000, counsel: "clerk" },
    "politics/table": { motion: { kind: "landTax", rateBp: 100 } },
    "politics/stance": { motion: "M1", stance: 1 },
    "politics/lobby": { councillor: "C1", cents: 100 },
    "politics/donate": { councillor: "C1", cents: 100 },
    "politics/bribe": { councillor: "C1", motion: "M1", side: 1, cents: 100 },
    "politics/campaign": { councillor: "C1", side: "incumbent", cents: 100 },
    "politics/backMayor": { councillor: "C1", cents: 100 },
    "politics/editorial": { motion: "M1", slant: 1 },
    "politics/setUpkeep": { utility: "gas", skip: true },
    "politics/tenderBid": { utility: "gas", feeCents: 0, promisedTBp: 10000 },
    "events/assessorChoice": { choice: "flat" },
    "events/tenderBid": { cents: 0 },
    "events/setAssessorPreference": { preference: "flat" },
    "events/lawyerAppeal": { tier: 0 },
    "events/buyInsurance": { policy: "fire", target: 1 },
    "events/cancelInsurance": { policyId: "IP1" },
    "events/concedeStrike": { ward: 1 },
    "events/hireStrikebreakers": { ward: 1 },
    "events/sendFlowers": { to: other },
  };
  return { type, seat, ...(by[type] ?? {}) } as unknown as Action;
}

function codeOf(fn: () => unknown): string {
  try {
    fn();
    return "OK";
  } catch (e) {
    if (!isEngineError(e)) throw e;
    return e.code;
  }
}

function errOf(fn: () => unknown): string {
  try {
    fn();
    return "";
  } catch (e) {
    if (!isEngineError(e)) throw e;
    return e.message;
  }
}

function humans(n = 4, seed = 11): GameState {
  return engine.newGame(makeConfig({ seed, seatCount: n, rulesVersion: 2, seats: Array.from({ length: n }, (_, i) => ({ kind: "human" as const, name: `P${i}` })) }));
}

/** A seeded 4-human game in which s0's first roll lands on an unowned deed (a buy-or-decline is pending). */
function offeredGame(): GameState {
  for (let seed = 1; seed < 200; seed++) {
    const s = engine.apply(humans(4, seed), { type: "core/roll", seat: "s0" }).state;
    if (s.pending.length === 1 && s.pending[0]!.kind === "buyOrDecline" && !s.turn.mayRollAgain) return s;
  }
  throw new Error("no seed lands s0 on a deed");
}

describe("the audit table (GAME_DESIGN §3.7)", () => {
  it("classifies every player action: own-turn, off-turn or answer", () => {
    for (const [type, rule] of Object.entries(RULES)) expect(turnRuleOf(MODULES, type), type).toBe(rule);
    // Modules declare only player actions they handle.
    for (const m of MODULES) {
      for (const t of [...(m.offTurnActions ?? []), ...(m.answerActions ?? [])]) {
        expect(t.startsWith(`${m.name}/`), t).toBe(true);
        expect(RULES[t], `${t} is missing from the audit table`).toBeDefined();
        expect(m.internalActions?.includes(t) ?? false, `${t} is internal`).toBe(false);
      }
    }
  });
});

describe("own-turn actions", () => {
  it("are refused from every other seat with 'Only on your turn', before any other check", () => {
    const s = humans();
    for (const [type, rule] of Object.entries(RULES)) {
      if (rule !== "own" || type.startsWith("core/")) continue;
      for (const seat of ["s1", "s2", "s3"] as SeatId[]) {
        const msg = errOf(() => engine.apply(s, sample(type, seat)));
        expect(msg, `${type} from ${seat}`).toMatch(/^\[NOT_YOUR_TURN\] Only on your turn/);
      }
    }
  });

  it("reach the module's own rules on the seat's turn", () => {
    const s = humans();
    for (const [type, rule] of Object.entries(RULES)) {
      if (rule !== "own" || type.startsWith("core/")) continue;
      const code = codeOf(() => engine.apply(onTurnOf(s, "s1"), sample(type, "s1")));
      expect(code, type).not.toBe("NOT_YOUR_TURN");
    }
  });

  it("are greyed in another seat's Docket and never offered to it", () => {
    let s = humans();
    // Give s1 something to do: a complete ward (build, mortgage, rent policy lines) and a Harbourmaster line.
    s = deepClone(s);
    s.lots[1]!.owner = "s1";
    s.lots[3]!.owner = "s1";
    for (const seat of ["s1", "s2"] as SeatId[]) {
      const lines = engine.fullDocket(s, seat);
      const own = lines.filter((l) => turnRuleOf(MODULES, l.action.type) === "own");
      expect(own.length, seat).toBeGreaterThan(0);
      for (const l of own) {
        expect(l.available, `${l.action.type} for ${seat}`).toBe(false);
        expect(l.reason).toBe(ONLY_ON_YOUR_TURN);
      }
      for (const a of engine.legalActions(s, seat)) expect(turnRuleOf(MODULES, a.type), a.type).not.toBe("own");
      // ... and every line it may take applies.
      for (const l of lines) if (l.available !== false) expect(codeOf(() => engine.apply(s, l.action)), JSON.stringify(l.action)).toBe("OK");
    }
    // The same build line is available to s1 on its own turn.
    const mine = engine.fullDocket(onTurnOf(s, "s1"), "s1").filter((l) => l.action.type === "property/build");
    expect(mine.some((l) => l.available !== false)).toBe(true);
  });
});

describe("off-turn actions: the Bourse and the Notary's desk", () => {
  it("pass the turn rule from any seat at the desk", () => {
    const s = humans();
    for (const [type, rule] of Object.entries(RULES)) {
      if (rule === "own") continue;
      for (const seat of ["s1", "s2", "s3"] as SeatId[]) expect(codeOf(() => engine.apply(s, sample(type, seat))), `${type} from ${seat}`).not.toBe("NOT_YOUR_TURN");
    }
  });

  it("trades and deals go through on another seat's turn", () => {
    let s = humans();
    s = engine.apply(s, { type: "bourse/buy", seat: "s1", ticker: "PTC", qty: 5 }).state;
    expect(s.shares.holdings.s1?.PTC).toBe(5);
    s = engine.apply(s, { type: "bourse/sell", seat: "s1", ticker: "PTC", qty: 2 }).state;
    expect(s.shares.holdings.s1?.PTC).toBe(3);
    // s1 offers s2 its shares for cash; s2 signs; neither is the active seat.
    const draft = {
      title: "Three PTC",
      parties: ["s1", "s2"],
      registered: true,
      expiryQuarter: null,
      governing: "exact",
      collateral: [],
      clauses: [{ id: "c1", trigger: { kind: "immediately" }, action: { kind: "transfer_shares", from: "s1", to: "s2", ticker: "PTC", qty: 3, priceCents: 9000 }, penalty: null, repeat: false, governing: null }],
    };
    let r = engine.apply(s, { type: "contracts/propose", seat: "s1", draft } as unknown as Action);
    const id = (r.events.find((e) => e.type === "contracts/proposed") as { contract: string }).contract;
    r = engine.apply(r.state, { type: "contracts/sign", seat: "s2", contract: id });
    expect(r.events.some((e) => e.type === "contracts/activated")).toBe(true);
    expect(r.state.shares.holdings.s2?.PTC).toBe(3);
    expect(r.state.turn.active).toBe("s0");
    // A counter-offer: s3 declines a fresh offer, then proposes its own; the proposer withdraws another.
    const d2 = { ...draft, parties: ["s2", "s3"], clauses: [{ ...draft.clauses[0]!, action: { kind: "pay", from: "s3", to: "s2", cents: 100 } }] };
    let t = engine.apply(r.state, { type: "contracts/propose", seat: "s2", draft: d2 } as unknown as Action);
    const id2 = (t.events.find((e) => e.type === "contracts/proposed") as { contract: string }).contract;
    t = engine.apply(t.state, { type: "contracts/reject", seat: "s3", contract: id2 });
    expect(t.state.modules.contracts.contracts[id2]!.status).toBe("rejected");
    t = engine.apply(t.state, { type: "contracts/propose", seat: "s3", draft: { ...d2, clauses: [{ ...d2.clauses[0]!, action: { kind: "pay", from: "s3", to: "s2", cents: 50 } }] } } as unknown as Action);
    const id3 = (t.events.find((e) => e.type === "contracts/proposed") as { contract: string }).contract;
    t = engine.apply(t.state, { type: "contracts/withdraw", seat: "s3", contract: id3 });
    expect(t.state.modules.contracts.contracts[id3]!.status).toBe("withdrawn");
    expect(checkInvariants(t.state)).toEqual([]);
  });

  it("still go through while the active seat decides on a deed, without touching that decision", () => {
    const s = offeredGame();
    const p = s.pending[0]!;
    const r = engine.apply(s, { type: "bourse/buy", seat: "s2", ticker: "HSL", qty: 3 });
    expect(r.state.shares.holdings.s2?.HSL).toBe(3);
    expect(r.state.pending).toEqual([p]);
    expect(codeOf(() => engine.apply(r.state, { type: "core/roll", seat: "s0" }))).toBe("PENDING_DECISION");
    // Own-turn actions stay refused, and only the named seat answers.
    expect(codeOf(() => engine.apply(r.state, { type: "banking/takeLoan", seat: "s2", cents: 10_000, quarters: 8 }))).toBe("NOT_YOUR_TURN");
    expect(codeOf(() => engine.apply(r.state, { type: "property/buy", seat: "s2", square: p.data["square"] as number }))).not.toBe("OK");
    expect(codeOf(() => engine.apply(r.state, { type: "property/buy", seat: "s0", square: p.data["square"] as number }))).toBe("OK");
  });

  it("cannot spend an English high bid held in escrow", () => {
    let s = offeredGame();
    const sq = s.pending[0]!.data["square"] as number;
    s = engine.apply(s, { type: "property/decline", seat: "s0", square: sq }).state;
    const auction = s.modules.property.auctions[0]!;
    expect(auction.kind).toBe("english");
    const before = s.ledger.cash.s1!;
    const bid = (auction as { openingBid: number }).openingBid;
    s = engine.apply(s, { type: "property/bid", seat: "s1", auction: auction.id, cents: bid }).state;
    // The bid waits on the others, in escrow: s1's spendable cash is what is left.
    expect(s.ledger.cash.s1).toBe(before - bid);
    expect(s.ledger.cash.ESCROW).toBe(bid);
    // Off-turn, s1 cannot buy with the escrowed florins: an order for more than its free cash is refused.
    const huge = Math.ceil((before - bid) / 1000) + 1;
    expect(codeOf(() => engine.apply(s, { type: "bourse/buy", seat: "s1", ticker: "PTC", qty: huge }))).not.toBe("OK");
    // Everyone else passes: s1 pays the bid exactly once.
    for (const seat of ["s0", "s2", "s3"] as SeatId[]) {
      const a = s.modules.property.auctions[0];
      if (a && (a as { bidders: SeatId[] }).bidders.includes(seat)) s = engine.apply(s, { type: "property/pass", seat, auction: auction.id }).state;
    }
    expect(s.lots[sq]!.owner).toBe("s1");
    expect(s.ledger.cash.s1).toBe(before - bid);
    expect(s.ledger.cash.ESCROW).toBe(0);
    expect(checkInvariants(s)).toEqual([]);
  });
});

describe("between desks", () => {
  for (const phase of ["closeOfBusiness", "quarterEnd", "morningPost"] as const) {
    it(`orders and deals from other seats wait while the table is in ${phase}; answers do not`, () => {
      const s = deepClone(humans());
      s.turn.phase = phase;
      for (const [type, rule] of Object.entries(RULES)) {
        if (rule === "own") continue;
        const msg = errOf(() => engine.apply(s, sample(type, "s1")));
        if (rule === "offTurn") expect(msg, type).toMatch(/^\[WRONG_PHASE\] orders and deals from other seats wait for the next desk/);
        else expect(msg, type).not.toMatch(/wait for the next desk/);
      }
      const lines = engine.fullDocket(s, "s1").filter((l) => turnRuleOf(MODULES, l.action.type) === "offTurn");
      for (const l of lines) {
        expect(l.available).toBe(false);
        expect(l.reason).toMatch(/^Wait for the next desk/);
      }
    });
  }
});

describe("a deed under the hammer", () => {
  it("cannot be dealt away by contract while it is auctioned", () => {
    const s = deepClone(humans());
    s.lots[39]!.owner = "s1";
    const draft = {
      title: "Sell Admiralty",
      parties: ["s1", "s2"],
      registered: true,
      expiryQuarter: null,
      governing: "exact",
      collateral: [],
      clauses: [{ id: "c1", trigger: { kind: "immediately" }, action: { kind: "transfer_deed", from: "s1", to: "s2", square: 39 }, penalty: null, repeat: false, governing: null }],
    };
    const propose = { type: "contracts/propose", seat: "s1", draft } as unknown as Action;
    expect(codeOf(() => engine.apply(s, propose))).toBe("OK");
    // An offer made before the hammer cannot be signed while a sealed liquidation auction
    // (a foreclosure, the Receiver) has the deed up.
    const offered = engine.apply(s, propose);
    const id = (offered.events.find((e) => e.type === "contracts/proposed") as { contract: string }).contract;
    const b = deepClone(offered.state);
    b.modules.property.auctions.push({ id: "AU9", kind: "sealed", subject: { kind: "lot", square: 39 } } as never);
    expect(errOf(() => engine.apply(b, { type: "contracts/sign", seat: "s2", contract: id }))).toMatch(/being auctioned/);
    // A banking foreclosure / receiver's sale item counts too.
    const c = deepClone(offered.state);
    c.modules.banking.auctions["D9"] = { id: "D9", purpose: "receivership", seat: "s1", position: null, items: [{ id: "lot:39", kind: "lot", square: 39, reserve: 100 }], bids: {}, sealed: [], bidders: [] } as never;
    expect(errOf(() => engine.apply(c, { type: "contracts/sign", seat: "s2", contract: id }))).toMatch(/being auctioned/);
    expect(codeOf(() => engine.apply(offered.state, { type: "contracts/sign", seat: "s2", contract: id }))).toBe("OK");
  });
});
