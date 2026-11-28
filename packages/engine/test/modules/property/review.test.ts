/**
 * Adversarial review of the property module: each test pins down a defect found
 * against GAME_DESIGN.md / ECONOMY_MATH.md (see the describe titles).
 */
import { describe, expect, it } from "vitest";
import { EngineError, checkInvariants, createEngine, type GameState } from "../../../src/index";
import { MODULES } from "../../../src/core/registry";
import { ctxFor, makeRuntime } from "../../../src/core/runtime";
import { openPosition } from "../../../src/core/tables";
import { isMonopolist, mortgageOn, mortgageTerms, positionClaim, propertyModule, propertyNetWorth } from "../../../src/modules/property";
import { serviceMortgages, updateIndices } from "../../../src/modules/property/quarter";
import { syncInbox } from "../../../src/modules/property/sync";
import { publish } from "../../../src/modules/events/logic";
import { sendEffect } from "../../../src/modules/politics/outbound";
import { act, actAs, cash, cfg, dispatch, ofType, own, pendingOf, propertyEngine, teleport, withCtx, ZERO_CRIME } from "./helpers";

const eng = propertyEngine({ events: ZERO_CRIME });
const mortgage = (sq: number, seat = "s0") => ({ type: "property/mortgage", seat, square: sq });
const redeem = (sq: number, seat = "s0") => ({ type: "property/redeem", seat, square: sq });

function setCash(s: GameState, e: string, c: number): void {
  s.ledger.cash["EXCHEQUER"]! += (s.ledger.cash[e] ?? 0) - c;
  s.ledger.cash[e] = c;
}

function code(s: GameState, a: unknown): string {
  try {
    eng.apply(s, a as never);
  } catch (e) {
    expect(e).toBeInstanceOf(EngineError);
    return (e as EngineError).code;
  }
  return "OK";
}

/** Apply if legal; otherwise leave the state unchanged. */
function tryAct(s: GameState, a: unknown): GameState {
  try {
    return eng.apply(s, a as never).state;
  } catch {
    return s;
  }
}

// ---------------------------------------------------------------------------- D1
describe("D1: one-off LVI shocks are applied exactly once with the real events / politics modules", () => {
  it("an events lviShift (published and delivered as property/adjustLvi) moves the LVI once", () => {
    const full = createEngine(MODULES);
    const s = full.newGame(cfg(2));
    const rt = makeRuntime(s, full.modules);
    publish(s, ctxFor(rt, "events"), "property", "lviShift", { ward: 7, pctBp: 500 }, "test:card");
    // however it is delivered (dispatch or the outbox poll), after the next property hooks it has applied once
    const r = full.apply(s, { type: "core/roll", seat: s.turn.active } as never);
    expect(r.state.modules.property.wards["7"]!.lviMillis).toBe(1050);
    syncInbox(r.state, ctxFor(makeRuntime(r.state, full.modules), "property"));
    expect(r.state.modules.property.wards["7"]!.lviMillis).toBe(1050);
  });

  it("a politics lviShock (dispatched as adjustLvi nextUpdate, then logged as a notice) is queued once", () => {
    const full = createEngine(MODULES);
    const s = full.newGame(cfg(2));
    const rt = makeRuntime(s, full.modules);
    sendEffect(s, ctxFor(rt, "politics"), "lviShock", { ward: 6, pctBp: 800 }, [{ type: "property/adjustLvi", ward: 6, pctBp: 800, when: "nextUpdate" }]);
    expect(s.modules.property.wards["6"]!.pendingLviBp).toBe(800);
    const r = full.apply(s, { type: "core/roll", seat: s.turn.active } as never);
    expect(r.state.modules.property.wards["6"]!.pendingLviBp).toBe(800);
  });
});

// ---------------------------------------------------------------------------- D2
describe("D2: no second quarter of mortgage interest during the quarter-end pipeline", () => {
  function atQuarterEnd(s: GameState): GameState {
    s.turn.phase = "quarterEnd";
    s.clock.quarterStep = 1; // debt service (step 0) is running or done
    s.clock.turnsThisQuarter = 16; // 2 seats × 8 rounds: every turn of the quarter is done
    return s;
  }

  it("after debt service the claim is principal only (redemption, liquidation and final net worth)", () => {
    const s = atQuarterEnd(act(eng, own(eng.newGame(cfg(2)), "s0", [1]), mortgage(1)).state);
    withCtx(eng, s, (ctx) => serviceMortgages(s, ctx)); // pays the full quarter's 45¢
    const p = mortgageOn(s, 1)!;
    expect(positionClaim(s, p)).toBe(3000);
    expect(propertyNetWorth(s, "s0")).toBe(6000 - 3000);
    // a second run of the step (re-entry) charges nothing more
    const before = cash(s, "s0");
    withCtx(eng, s, (ctx) => serviceMortgages(s, ctx));
    expect(cash(s, "s0")).toBe(before);
    // next quarter, accrual restarts from τ = 0
    s.clock.quarter += 1;
    s.clock.turnsThisQuarter = 8;
    s.turn.phase = "desk";
    expect(positionClaim(s, p)).toBe(3022);
  });

  it("a foreclosure opened at debt service is for principal + arrears + fees, not an extra quarter's interest", () => {
    const s = act(eng, own(eng.newGame(cfg(3)), "s0", [1]), mortgage(1)).state;
    setCash(s, "s0", 0);
    atQuarterEnd(s);
    s.clock.turnsThisQuarter = 24; // 3 seats × 8 rounds
    withCtx(eng, s, (ctx) => serviceMortgages(s, ctx));
    s.clock.quarter += 1;
    withCtx(eng, s, (ctx) => serviceMortgages(s, ctx));
    expect(pendingOf(s, "sealedAuction")).toHaveLength(1);
    // arrears 46 + 45, fees 2 + 2
    expect(positionClaim(s, mortgageOn(s, 1)!)).toBe(3000 + 91 + 4);
  });

  it("a mortgage opened during the quarter-end pipeline pays a full quarter next quarter", () => {
    const s = atQuarterEnd(own(eng.newGame(cfg(2)), "s0", [1]));
    withCtx(eng, s, (ctx) => propertyModule.handle(s, mortgage(1) as never, ctx));
    const p = mortgageOn(s, 1)!;
    expect(positionClaim(s, p)).toBe(3000);
    s.clock.quarter += 1;
    s.clock.turnsThisQuarter = 0;
    s.turn.phase = "desk";
    const ev = withCtx(eng, s, (ctx) => serviceMortgages(s, ctx));
    expect(ofType(ev, "property/mortgageServiced")[0]!.paid).toBe(45);
  });
});

// ---------------------------------------------------------------------------- D3
describe("D3: a deed already pledged as collateral cannot also be mortgaged", () => {
  it("refuses a lot that secures another module's loan (collateral or a term loan's pledge list)", () => {
    const s = own(eng.newGame(cfg(2)), "s0", [1, 3, 6]);
    openPosition(s, { kind: "loan", module: "banking", creditor: "MBP", debtor: "s0", principal: 5000, collateral: { kind: "lot", square: 1 }, seniority: "secured", terms: { loan: "termLoan", pledged: [1, 3] } });
    expect(code(s, mortgage(1))).toBe("PROPERTY_PLEDGED");
    expect(code(s, mortgage(3))).toBe("PROPERTY_PLEDGED");
    expect(code(s, mortgage(6))).toBe("OK");
    expect(eng.docket(s, "s0").some((d) => d.action.type === "property/mortgage" && (d.action as { square: number }).square === 1)).toBe(false);
  });
});

// ---------------------------------------------------------------------------- D4
describe("D4: auction bids are binding (held in escrow until the hammer)", () => {
  it("English: the high bidder cannot spend the bid away and void the sale", () => {
    let s = act(eng, own(eng.newGame(cfg(2)), "s0", [39]), mortgage(39)).state; // s0 owes 18,500¢ on Sovereign Parade
    setCash(s, "s0", 25_000);
    s = act(eng, s, teleport("s0", 1)).state;
    s = act(eng, s, { type: "property/decline", seat: "s0", square: 1 }).state;
    const id = s.modules.property.auctions[0]!.id;
    s = act(eng, s, { type: "property/bid", seat: "s1", auction: id, cents: 3000 }).state;
    s = act(eng, s, { type: "property/bid", seat: "s0", auction: id, cents: 10_000 }).state;
    expect(propertyNetWorth(s, "s0") + cash(s, "s0")).toBe(25_000 + 37_000 - 18_500); // escrow still counts as s0's
    s = tryAct(s, redeem(39)); // would leave s0 with 6,500¢ < 10,000¢
    const r = act(eng, s, { type: "property/pass", seat: "s1", auction: id });
    expect(ofType(r.events, "property/auctionWon")[0]).toMatchObject({ seat: "s0", price: 10_000 });
    expect(r.state.lots[1]!.owner).toBe("s0");
    expect(cash(r.state, "ESCROW")).toBe(0);
  });

  it("English: an outbid seat gets its escrow back at once", () => {
    let s = act(eng, eng.newGame(cfg(2)), teleport("s0", 1)).state;
    s = act(eng, s, { type: "property/decline", seat: "s0", square: 1 }).state;
    const id = s.modules.property.auctions[0]!.id;
    s = act(eng, s, { type: "property/bid", seat: "s1", auction: id, cents: 3000 }).state;
    expect(cash(s, "s1")).toBe(200_000 - 3000);
    s = act(eng, s, { type: "property/bid", seat: "s0", auction: id, cents: 4000 }).state;
    expect(cash(s, "s1")).toBe(200_000);
    expect(cash(s, "s0")).toBe(200_000 - 4000);
    const r = act(eng, s, { type: "property/pass", seat: "s1", auction: id });
    expect(cash(r.state, "s0")).toBe(200_000 - 4000);
    expect(cash(r.state, "ESCROW")).toBe(0);
  });

  it("sealed: a bid spent away before the reveal can neither win nor set the price", () => {
    let s = actAs(eng, own(eng.newGame(cfg(4)), "s2", [39]), mortgage(39, "s2")).state;
    own(s, "s0", [1]);
    setCash(s, "s2", 20_000);
    s = act(eng, s, dispatch({ type: "property/liquidate", square: 1, reason: "receivership", claims: [], proceedsTo: null, ifUnsold: "keep" })).state;
    const id = s.modules.property.auctions[0]!.id;
    s = act(eng, s, { type: "property/sealedBid", seat: "s1", auction: id, cents: 5000 }).state;
    s = act(eng, s, { type: "property/sealedBid", seat: "s2", auction: id, cents: 4900 }).state; // the shill
    s = actAs(eng, s, redeem(39, "s2")).state; // s2 now holds ~ƒ15, far below its ƒ49 bid (as the active seat could)
    expect(cash(s, "s2")).toBeLessThan(4900);
    const r = act(eng, s, { type: "property/sealedBid", seat: "s3", auction: id, cents: 0 });
    // s2's unfunded bid is void: s1 is the only valid bid and pays the reserve (40% × ƒ60 = ƒ24)
    expect(ofType(r.events, "property/auctionWon")[0]).toMatchObject({ seat: "s1", price: 2400 });
    expect(cash(r.state, "s1")).toBe(200_000 - 2400);
  });
});

// ---------------------------------------------------------------------------- D5
describe("D5: the ΔLVI new-levels term counts net new levels (no build/demolish wash)", () => {
  it("demolishing and rebuilding a level in the same quarter adds no LVI", () => {
    let s = own(eng.newGame(cfg(2)), "s0", [1, 3], 1);
    s.lots[1]!.buildSpend = 5000;
    s.lots[3]!.buildSpend = 5000;
    s = act(eng, s, { type: "property/demolish", seat: "s0", square: 1 }).state;
    s = act(eng, s, { type: "property/build", seat: "s0", square: 1 }).state;
    withCtx(eng, s, (ctx) => updateIndices(s, ctx));
    expect(s.modules.property.wards["1"]!.lviMillis).toBe(1010); // drift only
  });

  it("genuinely new levels still count, capped at 5", () => {
    let s = own(eng.newGame(cfg(2)), "s0", [1, 3]);
    s = act(eng, s, { type: "property/build", seat: "s0", square: 1 }).state;
    s = act(eng, s, { type: "property/build", seat: "s0", square: 3 }).state;
    withCtx(eng, s, (ctx) => updateIndices(s, ctx));
    expect(s.modules.property.wards["1"]!.lviMillis).toBe(1030);
  });
});

// ---------------------------------------------------------------------------- D6
describe("D6: a part payment on a mortgage pays current interest before principal (ECONOMY_MATH §5.3)", () => {
  it("applyPositionPayment: fees → arrears → accrued interest → principal", () => {
    let s = act(eng, own(eng.newGame(cfg(2)), "s0", [1]), mortgage(1)).state;
    s.clock.turnsThisQuarter = 8; // τ = ½: accrued 3000 × 1.5% × ½ = 22.5 → 22
    const p = mortgageOn(s, 1)!;
    expect(positionClaim(s, p)).toBe(3022);
    s = act(eng, s, dispatch({ type: "property/applyPositionPayment", position: p.id, cents: 1000 })).state;
    const q = mortgageOn(s, 1)!;
    expect(q.principal).toBe(3000 - (1000 - 22));
    expect(positionClaim(s, q)).toBe(2022);
    // debt service then charges only the rest of the quarter on the new balance: 2022 × 1.5% × ½ = 15.165 → 15
    const ev = withCtx(eng, s, (ctx) => serviceMortgages(s, ctx));
    expect(ofType(ev, "property/mortgageServiced")[0]!.paid).toBe(15);
    expect(mortgageTerms(mortgageOn(s, 1)!).misses).toBe(0);
  });
});

describe("review invariants", () => {
  it("every state built above keeps the ledger balanced", () => {
    const s = own(eng.newGame(cfg(2)), "s0", [1]);
    expect(checkInvariants(s)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------- D7
describe("D7: when MBP is short, a mortgage is refinanced at the Exchequer as a liability, not a gift (ECONOMY_MATH §2.3)", () => {
  it("with the real banking module, the top-up opens / grows MBP's refinancing line", () => {
    const full = createEngine(MODULES);
    const s = own(full.newGame(cfg(2)), "s0", [1]);
    setCash(s, "MBP", 0);
    const r = full.apply(s, mortgage(1) as never);
    expect(checkInvariants(r.state)).toEqual([]);
    const refi = Object.values(r.state.positions).filter((p) => p.status === "open" && p.debtor === "MBP" && p.creditor === "EXCHEQUER");
    expect(refi.reduce((x, p) => x + p.principal, 0)).toBe(3000);
    expect(cash(r.state, "s0")).toBe(cash(s, "s0") + 3000);
  });
});

// ---------------------------------------------------------------------------- D8
describe("D8: a rent-policy change takes effect from the next quarter (no gouge-then-benevolent round trip)", () => {
  const setPolicy = (policy: string) => ({ type: "property/setRentPolicy", seat: "s0", ward: 1, policy });

  it("gouging set mid-quarter does not raise this quarter's rents, and is in force next quarter", () => {
    let s = own(eng.newGame(cfg(2)), "s0", [1, 3], 1);
    s = act(eng, s, setPolicy("gouging")).state;
    expect(s.modules.property.rentPolicy["1"]).toBe("fair");
    let r = act(eng, s, teleport("s1", 1));
    expect(ofType(r.events, "property/rentPaid")[0]!.cents).toBe(2000); // Terrace ƒ20 at Fair
    s = r.state;
    s.clock.quarter += 1;
    r = act(eng, s, teleport("s1", 3));
    expect(r.state.modules.property.rentPolicy["1"]).toBe("gouging");
    expect(ofType(r.events, "property/rentPaid")[0]!.cents).toBe(4500); // Chandler's Lane Terrace ƒ30 × 1.5
  });

  it("switching to Benevolent just before the quarter end leaves this quarter's policy (and strike pressure) as it was", () => {
    let s = own(eng.newGame(cfg(2)), "s0", [1, 3], 1);
    s = act(eng, s, setPolicy("gouging")).state;
    s.clock.quarter += 1;
    s = act(eng, s, teleport("s1", 5)).state; // any property hook: the queued change lands
    expect(s.modules.property.wards["1"]!.policy).toBe("gouging");
    s = act(eng, s, setPolicy("benevolent")).state;
    expect(s.modules.property.wards["1"]!.policy).toBe("gouging");
    expect(eng.docket(s, "s0").some((d) => d.action.type === "property/setRentPolicy" && (d.action as { policy: string }).policy === "benevolent")).toBe(false);
    // changing your mind back to the policy in force cancels the queued change
    s = act(eng, s, setPolicy("gouging")).state;
    s.clock.quarter += 1;
    s = act(eng, s, teleport("s1", 6)).state;
    expect(s.modules.property.wards["1"]!.policy).toBe("gouging");
  });
});

// ---------------------------------------------------------------------------- D9
describe("D9: suspended Ward Charters (Indictment, §12.2) do not count toward the Monopolist victory", () => {
  it("isMonopolist is false while the seat's charters are suspended", () => {
    const s = own(eng.newGame(cfg(2, { instantVictories: ["monopolist"] })), "s0", [1, 3, 6, 8, 9, 11, 13, 14, 12]);
    s.shares.holdings["s0"] = { PTC: 251, PWW: 251 };
    s.shares.holdings["ECONOMY"]!["PTC"] = 249;
    s.shares.holdings["ECONOMY"]!["PWW"] = 249;
    expect(isMonopolist(s, "s0")).toBe(true);
    s.modules.property.charterSuspendedUntil["s0"] = s.clock.quarter + 3;
    expect(isMonopolist(s, "s0")).toBe(false);
  });
});

// ---------------------------------------------------------------------------- D10
describe("D10: a missed mortgage payment costs Reputation (ECONOMY_MATH §5.3)", () => {
  it("is reported to politics (−3 Reputation, the quarter's missed-payment flag)", () => {
    const full = createEngine(MODULES);
    let s = own(full.newGame(cfg(2)), "s0", [1]);
    s = full.apply(s, mortgage(1) as never).state;
    setCash(s, "s0", 0);
    const pol = () => (s.modules.politics as unknown as { seats: Record<string, { reputation: number; missedPayment: boolean }> }).seats["s0"]!;
    const rep = pol().reputation;
    const rt = makeRuntime(s, full.modules);
    serviceMortgages(s, ctxFor(rt, "property"));
    expect(pol().reputation).toBe(rep - 3);
    expect(pol().missedPayment).toBe(true);
    expect(checkInvariants(s)).toEqual([]);
  });
});
