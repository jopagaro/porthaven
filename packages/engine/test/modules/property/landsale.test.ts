/**
 * Government land sale (GAME_DESIGN §3.4): every quarter-end, each deed the city or the
 * bank holds goes to a sealed second-price auction among the solvent seats.
 */
import { describe, expect, it } from "vitest";
import type { GameState } from "../../../src/index";
import { governmentLandSale } from "../../../src/modules/property/quarter";
import { act, cash, cfg, ofType, own, propertyEngine, withCtx, ZERO_CRIME } from "./helpers";

const eng = propertyEngine({ events: ZERO_CRIME });

function sealed(s: GameState) {
  return s.modules.property.auctions.filter((a) => a.kind === "sealed");
}

describe("government land sale (§3.4)", () => {
  it("a bank-held deed is auctioned at assessed value; the winner pays the second price to the bank", () => {
    let s = own(eng.newGame(cfg(3)), "MBP", [1]);
    const ev = withCtx(eng, s, (ctx) => governmentLandSale(s, ctx));
    expect(ofType(ev, "property/landSaleOffered")).toEqual([{ type: "property/landSaleOffered", square: 1, holder: "MBP", reserve: 6000 }]);
    const [a] = sealed(s);
    expect(a).toMatchObject({ reason: "landSale", seller: "MBP", reserve: 6000, proceedsTo: "MBP", ifUnsold: "keep", awaiting: ["s0", "s1", "s2"] });
    const bank = cash(s, "MBP");
    s = act(eng, s, { type: "property/sealedBid", seat: "s0", auction: a!.id, cents: 9000 }).state;
    s = act(eng, s, { type: "property/sealedBid", seat: "s1", auction: a!.id, cents: 7000 }).state;
    const r = act(eng, s, { type: "property/sealedBid", seat: "s2", auction: a!.id, cents: 0 });
    s = r.state;
    expect(s.lots[1]!.owner).toBe("s0");
    expect(cash(s, "s0")).toBe(200_000 - 7000);
    expect(cash(s, "MBP")).toBe(bank + 7000);
    const j = r.events.find((e) => e.type === "core/journal" && e.entry.reason === "property:landSale");
    expect(j).toBeDefined();
  });

  it("a city-held deed carries a 110% reserve (no profit from being bought out and buying back)", () => {
    const s = own(eng.newGame(cfg(2)), "EXCHEQUER", [39]);
    withCtx(eng, s, (ctx) => governmentLandSale(s, ctx));
    // Crown Heights list ƒ370 (premium street) at LVI 1.00 → assessed ƒ370, reserve ƒ407.
    expect(sealed(s)[0]!.reserve).toBe(Math.round(s.lots[39]!.buildSpend + 37_000 * 1.1));
  });

  it("an unsold deed stays with its holder and is offered again next quarter", () => {
    let s = own(eng.newGame(cfg(2)), "MBP", [3]);
    withCtx(eng, s, (ctx) => governmentLandSale(s, ctx));
    const a = sealed(s)[0]!;
    s = act(eng, s, { type: "property/sealedBid", seat: "s0", auction: a.id, cents: 0 }).state;
    const r = act(eng, s, { type: "property/sealedBid", seat: "s1", auction: a.id, cents: 0 });
    s = r.state;
    expect(ofType(r.events, "property/auctionUnsold")).toHaveLength(1);
    expect(s.lots[3]!.owner).toBe("MBP");
    expect(sealed(s)).toHaveLength(0);
    withCtx(eng, s, (ctx) => governmentLandSale(s, ctx));
    expect(sealed(s)).toHaveLength(1);
  });

  it("utility squares, seat-held deeds and deeds already at auction are left alone", () => {
    const s = own(own(eng.newGame(cfg(2)), "EXCHEQUER", [12, 28]), "s0", [1]);
    withCtx(eng, s, (ctx) => governmentLandSale(s, ctx));
    expect(sealed(s)).toHaveLength(0);
    own(s, "MBP", [6]);
    withCtx(eng, s, (ctx) => governmentLandSale(s, ctx));
    withCtx(eng, s, (ctx) => governmentLandSale(s, ctx));
    expect(sealed(s)).toHaveLength(1);
  });
});
