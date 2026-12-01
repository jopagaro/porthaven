/**
 * Selling a rival the last street of a ward (the deal that completes its Ward Charter). The
 * seller's cost (planner deedLoss) counts the rent it will pay on that ward once the buyer
 * holds the charter and builds on it, so a cheap sale to a rival who will out-earn it is
 * refused, a price that covers the exposure is accepted, and the buyer's own offer
 * (deedDeals) is priced to cover it.
 */
import { describe, expect, it } from "vitest";
import { MODULES, createEngine, makeConfig, type GameState, type SeatId } from "@lien/engine";
import { assessedValue, type ContractDraft } from "../src/engine";
import { DIFFICULTIES, RIVALS, decide, draftValue, newMemo, type Brain, type RivalId } from "../src/index";
import { makeCtx } from "../src/planner";
import { buildOptionValue, charterRentGain } from "../src/valuation";

const engine = createEngine(MODULES);
const FOUNDRY = 4; // Foundry Quarter: streets 16, 18, 19; zoned to Block (3)
const LAST = 19;
const IDS: RivalId[] = ["ashgrove", "corran", "sol", "marchetti"];

/** The buyer (the seat to act) holds 16 and 18 of Foundry Quarter; the seller holds 19. */
function table(seller: RivalId = "corran"): { state: GameState; buyer: SeatId; sellerSeat: SeatId; brains: Record<string, Brain> } {
  const ids = (["ashgrove", seller, ...IDS.filter((x) => x !== "ashgrove" && x !== seller)] as RivalId[]).slice(0, 4);
  const state = engine.newGame(makeConfig({ seed: 7, seatCount: 4, rulesVersion: 2, seats: ids.map((id) => ({ kind: "ai" as const, name: RIVALS[id].name, personality: RIVALS[id].configPersonality })) }));
  const brains: Record<string, Brain> = {};
  state.seats.forEach((s, i) => (brains[s.id] = { personality: RIVALS[ids[i]!], difficulty: DIFFICULTIES.normal }));
  // Baron Ashgrove (s0, the seat to act) holds 16 and 18; the seller (s1) holds 19.
  const buyer = state.seats[0]!.id;
  const sellerSeat = state.seats[1]!.id;
  expect(state.turn.active).toBe(buyer);
  state.lots[16]!.owner = buyer;
  state.lots[18]!.owner = buyer;
  state.lots[LAST]!.owner = sellerSeat;
  // The buyer is the richer seat and has the cash to build at once.
  state.ledger.cash[buyer] = (state.ledger.cash[buyer] ?? 0) + 300_000;
  return { state, buyer, sellerSeat, brains };
}

/** The smallest price (whole ƒ10s) at which `seat` would sign the sale of 19 to `buyer`. */
function reserve(state: GameState, seat: SeatId, brain: Brain, buyer: SeatId): number {
  const ctx = makeCtx(engine, state, seat, brain, newMemo(0));
  let lo = 0;
  let hi = 10_000_000;
  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2000) * 1000;
    if (draftValue(ctx, sale(buyer, seat, mid), buyer) > 0) hi = mid;
    else lo = mid;
  }
  return hi;
}

function sale(buyer: SeatId, seller: SeatId, cents: number): ContractDraft {
  return {
    title: "Sale",
    parties: [buyer, seller],
    clauses: [
      { id: "deed", trigger: { kind: "immediately" }, action: { kind: "transfer_deed", from: seller, to: buyer, square: LAST }, penalty: null, repeat: false, governing: null },
      { id: "pay", trigger: { kind: "immediately" }, action: { kind: "pay", from: buyer, to: seller, cents }, penalty: null, repeat: false, governing: null },
    ],
    collateral: [],
    registered: true,
    expiryQuarter: 99,
    governing: "exact",
  };
}

describe("selling the last street of a ward", () => {
  it("the seller refuses the old customary price: it does not cover the rent it will pay", () => {
    const { state, buyer, sellerSeat, brains } = table();
    const ctx = makeCtx(engine, state, sellerSeat, brains[sellerSeat]!, newMemo(0));
    const v = ctx.view;
    const assessed = assessedValue(state, LAST);
    // Baron Ashgrove's old offer (assessed × (1.5 + 0.3 × 1.8)), which the old costing accepted:
    // it beat 1.3 × assessed plus the leader-blocking term (blockLeader 0.3 × the build option × 1.5).
    const cheap = Math.ceil((assessed * 2.04) / 1000) * 1000;
    const oldLoss = assessed * 1.3 + 0.3 * buildOptionValue(FOUNDRY, v.horizon) * 1.5;
    expect(cheap).toBeGreaterThan(oldLoss);
    // The seller's own exposure: the developed ward's rent at one rival's landing rate.
    const exposure = charterRentGain(state, v, FOUNDRY, buyer, (state.ledger.cash[buyer]! - cheap) * 0.7) * (v.landingRate / (v.n - 1));
    expect(exposure).toBeGreaterThan(cheap - oldLoss);
    expect(draftValue(ctx, sale(buyer, sellerSeat, cheap), buyer)).toBeLessThan(0);
  });

  it("the seller accepts a price that covers that exposure", () => {
    const { state, buyer, sellerSeat, brains } = table();
    const ctx = makeCtx(engine, state, sellerSeat, brains[sellerSeat]!, newMemo(0));
    const v = ctx.view;
    const assessed = assessedValue(state, LAST);
    const exposure = charterRentGain(state, v, FOUNDRY, buyer, state.ledger.cash[buyer]! * 0.7) * (v.landingRate / (v.n - 1));
    const fair = Math.ceil((assessed * 1.3 + exposure + 0.3 * buildOptionValue(FOUNDRY, v.horizon) * 1.5) * 1.1);
    expect(draftValue(ctx, sale(buyer, sellerSeat, fair), buyer)).toBeGreaterThan(0);
  });

  it("the buyer's charter offer is priced so the seller signs it", () => {
    for (const seller of ["corran", "sol", "marchetti"] as RivalId[]) {
      const { state, buyer, sellerSeat, brains } = table(seller);
      const d = decide(engine, state, buyer, brains[buyer]!, newMemo(state.turn.turnNumber))!;
      const offer = d.considered.find((c) => c.action.type === "contracts/propose" && c.reason.includes("Foundry Quarter"));
      expect(offer, `an offer to ${seller}`).toBeDefined();
      const draft = (offer!.action as { draft: ContractDraft }).draft;
      const price = draft.clauses.find((c: ContractDraft["clauses"][number]) => c.action.kind === "pay")!.action as { cents: number };
      expect(price.cents).toBeGreaterThan(Math.ceil((assessedValue(state, LAST) * 2.04) / 1000) * 1000);
      const sctx = makeCtx(engine, state, sellerSeat, brains[sellerSeat]!, newMemo(0));
      expect(draftValue(sctx, draft, buyer), `${seller} signs`).toBeGreaterThan(0);
    }
  });

  it("a seat holding the whole ward wants far more for one of its streets than for a lone street", () => {
    // Before, breaking one's own charter cost only the build option, so two rivals who each
    // held one street of The Docks could sell each other the ward back and forth.
    const { state, buyer, sellerSeat, brains } = table();
    const lone = reserve(state, sellerSeat, brains[sellerSeat]!, state.seats[2]!.id);
    state.lots[16]!.owner = sellerSeat;
    state.lots[18]!.owner = sellerSeat;
    const whole = reserve(state, sellerSeat, brains[sellerSeat]!, buyer);
    expect(whole).toBeGreaterThan(lone * 2);
  });

  it("Baron Ashgrove sells a charter street, but only at a premium over what a rival would take", () => {
    const { state, buyer, sellerSeat, brains } = table();
    // Swap the roles: "Lucky" Corran holds 16 and 18, the Baron holds 19.
    state.lots[16]!.owner = sellerSeat;
    state.lots[18]!.owner = sellerSeat;
    state.lots[LAST]!.owner = buyer;
    const baron = brains[buyer]!;
    const plain: Brain = { ...baron, personality: { ...baron.personality, deedPremium: 1 } };
    const fair = reserve(state, buyer, plain, sellerSeat);
    const asked = reserve(state, buyer, baron, sellerSeat);
    expect(Number.isFinite(asked) && asked < 10_000_000).toBe(true);
    // deedPremium 2 doubles his costing at any given price (less than double the price itself,
    // since the dearer the deal, the less the buyer has left to build with).
    expect(asked).toBeGreaterThan(fair * 1.5);
  });
});
