/**
 * The order slip's short and cover tickets (shortTicket, coverTicket): the figures they show are what the engine then does.
 */
import { describe, expect, it } from "vitest";
import type { Action, GameState } from "../../../src/index";
import { coverTicket, shortTicket } from "../../../src/modules/bourse/trading";
import { shortCollateral, shortPos, shortQty } from "../../../src/modules/bourse/ops";
import { apply, cash, endTurn, giveCash, onFloor, start } from "./helpers";

const short = (s: GameState, qty: number) => apply(s, { type: "bourse/short", seat: "s0", ticker: "HSL", qty } as Action);
const cover = (s: GameState, qty: number) => apply(s, { type: "bourse/cover", seat: "s0", ticker: "HSL", qty } as Action);

function expectMatches(before: GameState, after: GameState, t: NonNullable<ReturnType<typeof shortTicket>>): void {
  expect(cash(after, "s0") - cash(before, "s0")).toBe(t.cash);
  const pos = shortPos(after, "s0", "HSL");
  expect(shortQty(pos)).toBe(t.leftQty);
  expect(shortCollateral(pos)).toBe(t.leftCollateral);
}

describe("short and cover tickets", () => {
  it("a new short: proceeds in, 150% collateral out, your cash after", () => {
    const s = giveCash(start(601), "s0", 1_000_000);
    const t = shortTicket(s, "s0", "HSL", 20)!;
    expect(t.fee).toBe(0);
    expect(t.collateral).toBeGreaterThan(t.notional);
    expect(t.cash).toBe(t.notional - t.commission - t.collateral);
    expectMatches(s, short(s, 20), t);
  });

  it("adding to a short after some turns: the fee to date is charged and the collateral topped up", () => {
    let s = short(giveCash(start(602), "s0", 1_000_000), 10);
    for (let i = 0; i < 4; i++) s = endTurn(s);
    const t = shortTicket(s, "s0", "HSL", 10)!;
    expect(t.fee).toBeGreaterThan(0);
    expectMatches(s, short(s, 10), t);
  });

  it("a part cover and a full cover after some turns", () => {
    let s = short(giveCash(start(603), "s0", 1_000_000), 40);
    for (let i = 0; i < 4; i++) s = endTurn(s);
    const part = coverTicket(s, "s0", "HSL", 15)!;
    expect(part.fee).toBeGreaterThan(0);
    expect(part.leftQty).toBe(25);
    const s2 = cover(s, 15);
    expectMatches(s, s2, part);
    const all = coverTicket(s2, "s0", "HSL", 25)!;
    expect(all.leftQty).toBe(0);
    expect(all.leftCollateral).toBe(0);
    expect(all.topUpAbove).toBeNull();
    expect(cash(cover(s2, 25), "s0") - cash(s2, "s0")).toBe(all.cash);
  });

  it("on the Bourse square: no commission", () => {
    const s = short(onFloor(giveCash(start(604), "s0", 1_000_000)), 10);
    const t = coverTicket(s, "s0", "HSL", 10)!;
    expect(t.floor).toBe(true);
    expect(t.commission).toBe(0);
    expect(cash(cover(s, 10), "s0") - cash(s, "s0")).toBe(t.cash);
  });

  it("the thresholds: top-up above collateral ÷ 150% of the shares; nothing to quote for more than you are short", () => {
    const s = short(giveCash(start(605), "s0", 1_000_000), 20);
    const t = coverTicket(s, "s0", "HSL", 5)!;
    expect(t.topUpAbove).toBeCloseTo(t.leftCollateral / (1.5 * 15), 6);
    expect(t.buyInAbove!).toBeGreaterThan(t.topUpAbove!);
    expect(coverTicket(s, "s0", "HSL", 21)).toBeNull();
    expect(coverTicket(s, "s1", "HSL", 1)).toBeNull();
  });
});
