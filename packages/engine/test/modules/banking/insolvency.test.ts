import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { openPosition, type GameState } from "../../../src/index";
import { allocateProRata, bankingPositions, currentRating, inShortfall, owedNow } from "../../../src/modules/banking";
import { act, actAs, bankOnly, fresh, giveShares, ofType, own, playUntil, setCash } from "./helpers";

describe("waterfall pro rata (ECONOMY_MATH §12.1)", () => {
  it("never negative, never above a claim, sums exactly (the proRata counterexample)", () => {
    expect(allocateProRata(3, [5, 5, 5, 5, 5])).toEqual([1, 1, 1, 0, 0]);
    expect(allocateProRata(100, [50, 30, 20])).toEqual([50, 30, 20]);
    expect(allocateProRata(10, [0, 0])).toEqual([0, 0]);
  });

  it("property: distributions ≤ claims, Σ = min(amount, Σ claims), all ≥ 0", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000_000 }), fc.array(fc.integer({ min: 0, max: 5_000_000 }), { minLength: 1, maxLength: 12 }), (amount, claims) => {
        const out = allocateProRata(amount, claims);
        const total = claims.reduce((a, b) => a + b, 0);
        expect(out.reduce((a, b) => a + b, 0)).toBe(Math.min(amount, total));
        out.forEach((x, i) => {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(claims[i]!);
        });
      }),
    );
  });
});

/** Put s0 in the red at the end of its turn. */
function broke(s: GameState, cents: number): GameState {
  setCash(s, "s0", -cents);
  return s;
}

describe("shortfall → grace → receivership (GAME_DESIGN §15.1)", () => {
  it("negative cash at close of business opens a shortfall; curing it in the grace desk phase ends it", () => {
    let s = fresh({ seats: 3 });
    own(s, "s0", [37, 39]); // visible assets for the Harbourmaster: list ƒ720 → he'll lend ƒ216
    s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    while (s.turn.mayRollAgain) s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    broke(s, 10_000);
    let r = act(bankOnly, s, { type: "core/endTurn", seat: "s0" });
    s = r.state;
    expect(ofType(r.events, "banking/shortfall")[0]!.cents).toBe(10_000);
    expect(inShortfall(s, "s0")).toBe(true);
    // grace: the Harbourmaster pays the same turn, even mid-shortfall
    s = playUntil(bankOnly, s, (x) => x.turn.active === "s0" && x.turn.phase === "desk").state;
    s = act(bankOnly, s, { type: "banking/hmBorrow", seat: "s0", cents: 20_000 }).state;
    r = playUntil(bankOnly, s, (x) => x.turn.active === "s1" && x.turn.phase === "desk");
    s = r.state;
    expect(inShortfall(s, "s0")).toBe(false);
    expect(ofType(r.events, "banking/shortfallCured").length).toBe(1);
  });

  it("still short after grace: receivership, liquidation by sealed bids, waterfall, solvent exit at CCC", () => {
    let s = fresh({ seats: 3 });
    own(s, "s0", [37, 39, 1]);
    s.lots[37]!.level = 2;
    s.lots[37]!.buildSpend = 40_000;
    s = act(bankOnly, s, { type: "banking/mortgage", seat: "s0", square: 39 }).state;
    const [mort] = bankingPositions(s, { debtor: "s0", loan: "mortgage" });
    s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    while (s.turn.mayRollAgain) s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    broke(s, 5_000);
    s = act(bankOnly, s, { type: "core/endTurn", seat: "s0" }).state;
    s = playUntil(bankOnly, s, (x) => x.turn.active === "s0" && x.turn.phase === "desk").state;
    s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    while (s.turn.mayRollAgain) s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    setCash(s, "s0", -5_000);
    let r = act(bankOnly, s, { type: "core/endTurn", seat: "s0" });
    s = r.state;
    expect(ofType(r.events, "banking/receivership").length).toBe(1);
    expect(currentRating(s, "s0")).toBe("D");
    expect(s.pending[0]!.kind).toBe("receivership");
    // only accepting a rescue is allowed in receivership
    expect(() => bankOnly.apply(s, { type: "banking/hmBorrow", seat: "s0", cents: 100 })).toThrow(/receivership/);
    const auction = s.pending[0]!.id;
    const items = s.modules.banking.auctions[auction]!.items.map((i) => i.id);
    expect(items).toEqual(["lot:37", "lot:39", "lot:1"]); // developed first, then by value
    setCash(s, "s1", 1_000_000);
    setCash(s, "s2", 1_000_000);
    r = act(bankOnly, s, { type: "banking/sealedBid", seat: "s1", auction, bids: { "lot:37": 80_000, "lot:39": 30_000 } });
    r = act(bankOnly, r.state, { type: "banking/sealedBid", seat: "s2", auction, bids: { "lot:37": 70_000 } });
    s = r.state;
    // second price: s1 wins Crown Terrace at s2's ƒ700; the estate is then covered, so 39 and 1 are kept
    const sold = ofType(r.events, "banking/lotSold");
    expect(sold.map((x) => [x.item, x.buyer, x.price])).toEqual([["lot:37", "s1", 70_000]]);
    expect(s.lots[37]!.owner).toBe("s1");
    expect(s.lots[39]!.owner).toBe("s0");
    expect(s.positions[mort!.id]!.status).toBe("closed"); // accelerated and repaid
    expect(s.lots[39]!.mortgaged).toBe(false);
    const mortPaid = ofType(r.events, "banking/distribution").filter((d) => d.claim === mort!.id).reduce((a, d) => a + d.paid, 0);
    expect(mortPaid).toBeGreaterThanOrEqual(18_500); // principal + accrued interest
    expect(s.ledger.cash.s0!).toBe(70_000 - 5_000 - mortPaid);
    expect(ofType(r.events, "banking/receivershipEnded")[0]!.solvent).toBe(true);
    expect(currentRating(s, "s0")).toBe("CCC");
    expect(s.seats[0]!.status).toBe("active");
  });

  it("debts not covered: bankrupt; seniority respected; Exchequer writes off the hole", () => {
    let s = fresh({ seats: 3 });
    own(s, "s0", [1]);
    s = act(bankOnly, s, { type: "banking/mortgage", seat: "s0", square: 1 }).state;
    // an unsecured claim and a tax claim from other modules
    openPosition(s, { kind: "contractLoan", module: "contracts", creditor: "s2", debtor: "s0", principal: 50_000, seniority: "unsecured" });
    openPosition(s, { kind: "landTaxArrears", module: "property", creditor: "EXCHEQUER", debtor: "s0", principal: 1_000, seniority: "tax" });
    s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    while (s.turn.mayRollAgain) s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    setCash(s, "s0", -100);
    s = act(bankOnly, s, { type: "core/endTurn", seat: "s0" }).state;
    s = playUntil(bankOnly, s, (x) => x.turn.active === "s0" && x.turn.phase === "desk").state;
    s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    while (s.turn.mayRollAgain) s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    setCash(s, "s0", -100);
    let r = act(bankOnly, s, { type: "core/endTurn", seat: "s0" });
    s = r.state;
    const auction = s.pending[0]!.id;
    setCash(s, "s1", 1_000_000);
    r = act(bankOnly, s, { type: "banking/sealedBid", seat: "s1", auction, bids: { "lot:1": 5_000 } });
    r = act(bankOnly, r.state, { type: "banking/sealedBid", seat: "s2", auction, bids: {} });
    s = r.state;
    const dist = ofType(r.events, "banking/distribution");
    // the mortgage (secured on lot 1) is paid first, from the lot's proceeds
    const secured = dist.find((d) => d.rank === 1)!;
    expect(secured.paid).toBe(Math.min(secured.claimCents, 2_400)); // reserve 40% of ƒ60 = ƒ24 (second price)
    // nothing is left for the junior classes
    expect(dist.filter((d) => d.rank > 1).every((d) => d.paid === 0)).toBe(true);
    expect(ofType(r.events, "banking/bankrupt").length).toBe(1);
    expect(s.seats[0]!.status).toBe("bankrupt");
    expect(s.ledger.cash.s0).toBe(0);
    expect(bankingPositions(s, { debtor: "s0" })).toEqual([]);
  });

  it("comeback rule: Clerk's Restart with ƒ500 and rating B instead of elimination", () => {
    let s = fresh({ seats: 2, comeback: true });
    s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    while (s.turn.mayRollAgain) s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    setCash(s, "s0", -100_000);
    s = act(bankOnly, s, { type: "core/endTurn", seat: "s0" }).state;
    s = playUntil(bankOnly, s, (x) => x.turn.active === "s0" && x.turn.phase === "desk").state;
    s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    while (s.turn.mayRollAgain) s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    setCash(s, "s0", -100_000);
    const r = act(bankOnly, s, { type: "core/endTurn", seat: "s0" });
    expect(ofType(r.events, "banking/clerksRestart").length).toBe(1);
    expect(r.state.seats[0]!.status).toBe("active");
    expect(r.state.ledger.cash.s0).toBe(50_000);
    expect(currentRating(r.state, "s0")).toBe("B");
  });
});

describe("white-knight rescue (GAME_DESIGN §15.2)", () => {
  it("covers the deficit for deeds; mortgages travel with the deed; shortfall ends", () => {
    let s = fresh({ seats: 3 });
    own(s, "s0", [37, 39]);
    giveShares(s, "s0", "CHR", 5);
    s = act(bankOnly, s, { type: "banking/mortgage", seat: "s0", square: 39 }).state;
    const [m] = bankingPositions(s, { debtor: "s0", loan: "mortgage" });
    s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    while (s.turn.mayRollAgain) s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    setCash(s, "s0", -30_000);
    s = act(bankOnly, s, { type: "core/endTurn", seat: "s0" }).state;
    expect(inShortfall(s, "s0")).toBe(true);
    expect(() => bankOnly.apply(s, { type: "banking/offerRescue", seat: "s1", target: "s0", cents: 10_000, squares: [37] })).not.toThrow();
    s = act(bankOnly, s, { type: "banking/offerRescue", seat: "s1", target: "s0", cents: 10_000, squares: [37] }).state;
    const short = s.modules.banking.rescueOffers[0]!.id;
    expect(() => bankOnly.apply(s, { type: "banking/acceptRescue", seat: "s0", offer: short })).toThrow(/does not cover/);
    s = act(bankOnly, s, { type: "banking/offerRescue", seat: "s2", target: "s0", cents: 30_000, squares: [37, 39], shares: [{ ticker: "CHR", qty: 5 }] }).state;
    const good = s.modules.banking.rescueOffers[1]!.id;
    const r = act(bankOnly, s, { type: "banking/acceptRescue", seat: "s0", offer: good });
    s = r.state;
    expect(ofType(r.events, "banking/rescued").length).toBe(1);
    expect(s.lots[37]!.owner).toBe("s2");
    expect(s.lots[39]!.owner).toBe("s2");
    expect(s.positions[m!.id]!.debtor).toBe("s2");
    expect(s.positions[m!.id]!.status).toBe("open");
    expect(s.shares.holdings.s2?.CHR).toBe(5);
    expect(inShortfall(s, "s0")).toBe(false);
    expect(s.ledger.cash.s0).toBe(0);
    expect(s.modules.banking.rescueOffers).toEqual([]);
    expect(s.modules.banking.notices.some((n) => n.seat === "s2" && n.kind === "reputation" && n.delta === 5)).toBe(true);
  });

  it("a sold mortgaged deed makes the mortgage due from the seller", () => {
    let s = fresh();
    own(s, "s0", [39]);
    s = act(bankOnly, s, { type: "banking/mortgage", seat: "s0", square: 39 }).state;
    const [m] = bankingPositions(s, { debtor: "s0", loan: "mortgage" });
    const owed = owedNow(s, m!);
    s.lots[39]!.owner = "s1"; // another module transfers the deed
    const cash = s.ledger.cash.s0!;
    s = actAs(bankOnly, s, { type: "banking/hireBodyguards", seat: "s1" }).state; // any banking hook reconciles
    expect(s.positions[m!.id]!.status).toBe("closed");
    expect(s.ledger.cash.s0! - cash).toBe(-owed);
  });
});

describe("a bidder that enters receivership never stalls another auction", () => {
  it("seals an empty bid for it, so the auction waits only on the others", async () => {
    const { makeRuntime, ctxFor } = await import("../../../src/core/runtime");
    const { enterReceivership } = await import("../../../src/modules/banking/insolvency");
    let s = fresh({ seats: 3 });
    own(s, "s0", [37, 39, 1]);
    s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    while (s.turn.mayRollAgain) s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    setCash(s, "s0", -5_000);
    s = act(bankOnly, s, { type: "core/endTurn", seat: "s0" }).state;
    s = playUntil(bankOnly, s, (x) => x.turn.active === "s0" && x.turn.phase === "desk").state;
    s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    while (s.turn.mayRollAgain) s = act(bankOnly, s, { type: "core/roll", seat: "s0" }).state;
    setCash(s, "s0", -5_000);
    s = act(bankOnly, s, { type: "core/endTurn", seat: "s0" }).state;
    const auction = s.pending[0]!.id;
    expect(s.pending[0]!.seats).toEqual(["s1", "s2"]);
    // s2 falls into receivership while s0's sale still waits on its bid
    const rt = makeRuntime(s, bankOnly.modules);
    enterReceivership(ctxFor(rt, "banking"), "s2");
    const a = s.modules.banking.auctions[auction]!;
    expect(a.sealed).toContain("s2");
    expect(s.pending.find((p) => p.id === auction)!.seats).toEqual(["s1"]);
    setCash(s, "s1", 1_000_000);
    const r = act(bankOnly, s, { type: "banking/sealedBid", seat: "s1", auction, bids: { "lot:1": 5_000 } });
    expect(r.state.modules.banking.auctions[auction]).toBeUndefined();
  });
});
