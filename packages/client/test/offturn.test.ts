/**
 * Off-turn in the wired chapters: while another player has the desk, the lines the Book's Market chapter, the Terminal
 * and the deal sheet put on screen stay live (the engine's off-turn actions), and the rest grey with the engine's
 * "Only on your turn". The client never decides this: these are the Docket lines the screens render as they are.
 */
import { describe, expect, it } from "vitest";
import { apply, fullDocket, ONLY_ON_YOUR_TURN, startGame, type Action, type GameState } from "@lien/engine";
import { templateLine } from "../src/screens/market/facts";
import { borrowLines } from "../src/screens/book-money/lines";
import { soloSpec } from "./helpers";

/** Edition 2, where share orders go through off-turn (edition 3 keeps them to the seat's own turn). */
function atRivalsDesk(): GameState {
  const s = structuredClone(startGame({ ...soloSpec("24680").config, rulesVersion: 2 }).state) as GameState;
  s.turn.active = s.seats[1]!.id;
  s.turn.phase = "desk";
  return s;
}

describe("off-turn: what the chapters offer while another player has the desk", () => {
  it("keeps the Bourse live and greys own-turn lines with the engine's reason", () => {
    const s = atRivalsDesk();
    const me = s.seats[0]!.id;
    const docket = fullDocket(s, me);
    const buy = templateLine(docket, "PTC", 1);
    expect(buy?.available).not.toBe(false);
    const own = docket.filter((d) => /^(property\/build|politics\/(table|stance|lobby)|core\/roll)$/.test(d.action.type));
    expect(own.some((d) => d.action.type.startsWith("politics/"))).toBe(true);
    for (const d of own) {
      expect(d.available, d.action.type).toBe(false);
      if (!d.action.type.startsWith("core/")) expect(d.reason, d.action.type).toBe(ONLY_ON_YOUR_TURN);
    }
    for (const d of borrowLines(docket)) expect(d.available).toBe(false);
  });

  it("fills a Bourse order and records a deal offer sent during a rival's desk", () => {
    const s = atRivalsDesk();
    const me = s.seats[0]!.id;
    const buy = templateLine(fullDocket(s, me), "PTC", 1)!;
    const r1 = apply(s, buy.action as Action);
    expect(r1.events.some((e) => e.type === "bourse/trade")).toBe(true);
    const rival = s.seats[1]!.id;
    const draft = {
      title: "An offer",
      parties: [me, rival],
      clauses: [{ id: "pay", trigger: { kind: "immediately" }, action: { kind: "pay", from: me, to: rival, cents: 1000 }, penalty: null, repeat: false, governing: null }],
      collateral: [],
      registered: false,
      expiryQuarter: s.clock.quarter + 1,
      governing: "exact",
    };
    const r2 = apply(r1.state, { type: "contracts/propose", seat: me, draft } as unknown as Action);
    expect(r2.events.some((e) => e.type === "contracts/proposed")).toBe(true);
  });
});
