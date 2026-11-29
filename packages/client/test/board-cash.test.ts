/**
 * The HUD's money while a batch plays (src/screens/board/cash.ts and its wiring in board/index.ts).
 *
 * At the family table the rival chips read the wrong band while a batch played: the view carries a rival's cash as the
 * floor of its band (packages/server redact.ts cashBandFloor), and the board added each event's exact amount to that
 * floor. A rival with ƒ450 (floor ƒ0) paying ƒ300 rent read "in debt"; one with ƒ1,950 (floor ƒ1,000) taking ƒ100 read
 * "ƒ1–2k" when they had passed ƒ2,000. Only the player's own cash may move with the events; the chips follow the view.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { GameEvent } from "@lien/engine";
import { cashBandFloor } from "@lien/server/browser";
import { journalDelta } from "../src/screens/board/cash";

const journal = (reason: string, postings: Array<[string, string, number]>) =>
  ({ type: "core/journal", entry: { reason, postings: postings.map(([from, to, cents]) => ({ from, to, cents })) } }) as unknown as GameEvent;

describe("the HUD's money", () => {
  it("a journal entry moves only the player's own cash", () => {
    expect(journalDelta(journal("property:purchase", [["s1", "EXCHEQUER", 20000]]), "s1")).toBe(-20000);
    expect(journalDelta(journal("property:purchase", [["s1", "EXCHEQUER", 20000]]), "s0")).toBe(0);
    expect(journalDelta(journal("contracts:pay", [["s2", "s1", 5000], ["s1", "s3", 1250]]), "s1")).toBe(3750);
    expect(journalDelta(journal("contracts:pay", [["s2", "s1", 5000]]), null)).toBe(0);
    expect(journalDelta({ type: "core/diceRolled" } as unknown as GameEvent, "s1")).toBe(0);
  });

  it("the stipend, rent and fares are left to their own animations (not counted twice)", () => {
    for (const reason of ["core:stipend", "property:rent", "property:tramFee", "property:utilityFee"])
      expect(journalDelta(journal(reason, [["EXCHEQUER", "s0", 20000]]), "s0")).toBe(0);
  });

  it("a band floor plus an exact amount is not the rival's band (why the chips wait for the view)", () => {
    const band = (c: number) => (c < 0 ? "in debt" : c < 50_000 ? "under ƒ500" : c < 100_000 ? "ƒ0.5–1k" : `ƒ${Math.floor(c / 100_000)}–${Math.floor(c / 100_000) + 1}k`);
    // ƒ450 pays ƒ300: floor 0 - 300 reads "in debt"; the truth is under ƒ500
    expect(band(cashBandFloor(45_000) - 30_000)).toBe("in debt");
    expect(band(cashBandFloor(45_000 - 30_000))).toBe("under ƒ500");
    // ƒ1,950 takes ƒ100: floor 1,000 + 100 reads ƒ1–2k; the truth is ƒ2–3k
    expect(band(cashBandFloor(195_000) + 10_000)).toBe("ƒ1–2k");
    expect(band(cashBandFloor(195_000 + 10_000))).toBe("ƒ2–3k");
  });

  it("the board moves no rival's cash from an event: adjustCash only for the player, moneyIn/moneyOut only for the player", () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../src/screens/board/index.ts"), "utf8");
    const adjust = [...src.matchAll(/city\.adjustCash\(([^,]+),/g)].map((m) => m[1]!.trim());
    expect(adjust.length).toBeGreaterThan(0);
    for (const who of adjust) expect(who).toBe("me()");
    // each moneyIn / moneyOut sits in a branch for the player's own seat (isMe(...)) or in moneyInMine
    const lines = src.split("\n");
    lines.forEach((l, i) => {
      if (!/city\??\.money(In|Out)\(/.test(l)) return;
      const context = lines.slice(Math.max(0, i - 8), i + 1).join("\n");
      expect(context).toMatch(/isMe\(ev\.(seat|payer|owner)\)|function moneyInMine/);
    });
  });
});
