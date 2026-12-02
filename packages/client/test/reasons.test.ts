import { describe, expect, it } from "vitest";
import { namedReason, plainReason } from "../src/source/types";

describe("a refusal in the player's words", () => {
  const seats = [{ id: "s0", name: "Ada" }, { id: "s2", name: "Clara" }];
  it("names people instead of seat ids, the reader as you", () => {
    expect(namedReason(plainReason("[INSUFFICIENT_FUNDS] s2 cannot pay ƒ541.71"), "s2", seats)).toBe("You cannot pay ƒ541.71");
    expect(namedReason("s2 cannot pay ƒ541.71", "s0", seats)).toBe("Clara cannot pay ƒ541.71");
    expect(namedReason("the offer from s0 has lapsed", "s2", seats)).toBe("The offer from Ada has lapsed");
  });
  it("leaves other words alone", () => {
    expect(namedReason("s9 or s12 or bonds", "s0", seats)).toBe("S9 or s12 or bonds");
  });
});

describe("a refusal addressed to its reader", () => {
  it("agrees the verb with you", () => {
    expect(namedReason("s1 has no offer to buy square 24", "s1", [{ id: "s1", name: "Basil" }])).toBe("You have no offer to buy square 24");
    expect(namedReason("s1 has no offer to buy square 24", "s0", [{ id: "s1", name: "Basil" }])).toBe("Basil has no offer to buy square 24");
  });
});

describe("youAgree", () => {
  it("agrees the verb once a seat id reads you", async () => {
    const { youAgree } = await import("../src/source/types");
    expect(youAgree("Not yet: you is in the Debtors' Gaol and may accept, but not draft, contracts.")).toBe("Not yet: you are in the Debtors' Gaol and may accept, but not draft, contracts.");
    expect(youAgree("You lacks ƒ12")).toBe("You lack ƒ12");
    expect(youAgree("Basil is away")).toBe("Basil is away");
  });
});

describe("youAgree, a second verb", () => {
  it("agrees both verbs of the sentence", async () => {
    const { namedReason } = await import("../src/source/types");
    expect(namedReason("s0 is on jury duty and has no desk phase this turn", "s0", [{ id: "s0", name: "Ada" }])).toBe("You are on jury duty and have no desk phase this turn");
    expect(namedReason("s0 is on jury duty and has no desk phase this turn", "s1", [{ id: "s0", name: "Ada" }])).toBe("Ada is on jury duty and has no desk phase this turn");
  });
});

describe("a refusal with the reader's possessive", () => {
  const seats = [{ id: "s0", name: "Ada" }, { id: "s1", name: "Baron Ashgrove" }];
  it("reads yours, not you's, standing alone; your before a noun", () => {
    expect(namedReason("this action is only on your own turn (it is s1's turn, not s0's)", "s0", seats)).toBe("This action is only on your own turn (it is Baron Ashgrove's turn, not yours)");
    expect(namedReason("it is s0's turn, not s1's", "s0", seats)).toBe("It is your turn, not Baron Ashgrove's");
    expect(namedReason("s0’s offer and s1's", "s0", seats)).toBe("Your offer and Baron Ashgrove's");
    expect(namedReason("the deed is s0's and the bank's", "s0", seats)).toBe("The deed is yours and the bank's");
    expect(namedReason("it is s1's turn, not s0's", "s1", seats)).toBe("It is your turn, not Ada's");
  });
});
