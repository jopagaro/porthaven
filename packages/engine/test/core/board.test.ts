import { describe, expect, it } from "vitest";
import {
  BOARD,
  DEV_LEVELS,
  OWNABLE_SQUARES,
  STREET_SQUARES,
  WARDS,
  printedRent,
  square,
  tramFee,
  type StreetSquare,
} from "../../src/index";

describe("board (GAME_DESIGN §2)", () => {
  it("has 40 squares in the canonical order", () => {
    expect(BOARD).toHaveLength(40);
    BOARD.forEach((s, i) => expect(s.index).toBe(i));
    expect(square(0).name).toBe("Customs House");
    expect(square(10).name).toBe("Debtors' Gaol");
    expect(square(20).name).toBe("The Bourse");
    expect(square(30).name).toBe("Court of Chancery");
    expect(square(39).name).toBe("Sovereign Parade");
  });

  it("names the tram stops Harbour/Market/Canal/Heights Tramway", () => {
    expect([5, 15, 25, 35].map((i) => square(i).name)).toEqual([
      "Harbour Tramway",
      "Market Tramway",
      "Canal Tramway",
      "Heights Tramway",
    ]);
  });

  it("counts: 4 corners, 21 streets, 4 trams, 3 utilities, 6 cards, 2 taxes", () => {
    const count = (k: string) => BOARD.filter((s) => s.kind === k).length;
    expect(count("corner")).toBe(4);
    expect(count("street")).toBe(21);
    expect(count("tram")).toBe(4);
    expect(count("utility")).toBe(3);
    expect(count("card")).toBe(6);
    expect(count("tax")).toBe(2);
    expect(STREET_SQUARES).toHaveLength(21);
    expect(OWNABLE_SQUARES).toHaveLength(28);
  });

  it("wards list their streets, and the last street of each ward is +ƒ20 / +ƒ2", () => {
    for (const w of WARDS) {
      w.streets.forEach((idx, k) => {
        const s = square(idx) as StreetSquare;
        expect(s.kind).toBe("street");
        expect(s.ward).toBe(w.id);
        const last = k === w.streets.length - 1;
        expect(s.premium).toBe(last);
        expect(s.price).toBe(w.price + (last ? 2000 : 0));
        expect(s.baseRent).toBe(w.baseRent + (last ? 200 : 0));
        expect(s.mortgageValue).toBe(s.price / 2);
        expect(s.buildCost).toBe(w.buildCost);
      });
    }
    expect(WARDS.map((w) => w.streets.length)).toEqual([2, 3, 3, 3, 2, 3, 3, 2]);
  });

  it("Wharf Row matches the worked deed card", () => {
    const s = square(1) as StreetSquare;
    expect(s.price).toBe(6000);
    expect(s.mortgageValue).toBe(3000);
    expect(printedRent(1, 0, false)).toBe(400);
    expect(printedRent(1, 0, true)).toBe(800);
    expect([1, 2, 3, 4].map((l) => printedRent(1, l as 1 | 2 | 3 | 4, true))).toEqual([2000, 6000, 18000, 32000]);
  });

  it("development multipliers and usage weights (§2.3)", () => {
    expect(DEV_LEVELS.map((d) => d.rentMult)).toEqual([1, 5, 15, 45, 80]);
    expect(DEV_LEVELS.map((d) => d.usageWeight)).toEqual([0, 1, 2, 4, 6]);
  });

  it("tram fees 25/50/100/200", () => {
    expect([1, 2, 3, 4].map(tramFee)).toEqual([2500, 5000, 10000, 20000]);
    expect(tramFee(0)).toBe(0);
  });
});
