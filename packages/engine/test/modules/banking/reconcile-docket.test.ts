/**
 * Banking reconciles before every banking action: a mortgaged (or pledged) deed that
 * changed hands makes its loan due from the seller first. The Docket must not offer a
 * payment that this would leave unfunded (found by the smoke harness, seed 7079).
 */
import { describe, expect, it } from "vitest";
import { bankingDocket, bankingPositions, owedNow } from "../../../src/modules/banking";
import { act, bankOnly, fresh, own, setCash } from "./helpers";

describe("the Docket after a mortgaged deed changed hands", () => {
  it("greys payments the due-on-sale would leave unfunded, and every line it keeps applies", () => {
    let s = fresh();
    own(s, "s0", [39]);
    s = act(bankOnly, s, { type: "banking/mortgage", seat: "s0", square: 39 }).state;
    const [m] = bankingPositions(s, { debtor: "s0", loan: "mortgage" });
    const owed = owedNow(s, m!);
    s.lots[39]!.owner = "s1"; // another module moved the deed
    setCash(s, "s0", owed + 500); // after the due-on-sale only ƒ5 is left
    const lines = bankingDocket(s, "s0");
    // Redeeming the (already sold) deed's mortgage would be refused after the due-on-sale.
    const redeem = lines.filter((l) => l.action.type === "banking/redeem");
    expect(redeem).toHaveLength(1);
    expect(redeem[0]!.available).toBe(false);
    expect(redeem[0]!.reason).toMatch(/falls due first/);
    for (const l of lines) if ((l.cost ?? 0) > 500) expect(l.available, l.label).toBe(false);
    for (const l of lines) if (l.available) expect(() => bankOnly.apply(s, l.action), JSON.stringify(l.action)).not.toThrow();
  });
});
