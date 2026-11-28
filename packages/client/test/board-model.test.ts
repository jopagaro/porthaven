/**
 * The board's model (src/screens/board/model.ts) states what the view states: owners, levels, mortgages,
 * construction, positions, cash, grades, the clock, the Post count and quotes. No rule is computed there.
 */
import { describe, expect, it } from "vitest";
import { BOARD, type GameState } from "@lien/engine";
import { buildModel, linesFor } from "../src/screens/board/model";
import { botAction, localSource, soloSpec } from "./helpers";

describe("the board's model", () => {
  it("mirrors the view after a few rounds of play", async () => {
    const { source } = localSource();
    await source.start(soloSpec("24680"));
    for (let i = 0, done = 0; i < 3000 && done < 30; i++) {
      const v = source.view!;
      if ((v.state as unknown as GameState).status !== "playing") break;
      const buy = v.answers.find((a) => a.type === "property/buy");
      const a = buy ?? botAction(v);
      if (!a) {
        await new Promise((r) => setTimeout(r, 5));
        continue;
      }
      if ((await source.propose(a)).ok) done++;
    }
    const v = source.view!;
    const st = v.state as unknown as GameState;
    const m = buildModel(v, [], new Set());
    source.close();

    expect(m.seats.map((s) => s.id)).toEqual(st.seats.map((s) => s.id));
    expect(m.me).toBe(0);
    st.seats.forEach((s, k) => {
      expect(m.seats[k]!.pos).toBe(s.position);
      expect(m.seats[k]!.cash).toBe(st.ledger.cash[s.id]);
      expect(m.seats[k]!.ink).toBe(s.ink);
    });
    expect(m.seats[1]!.portrait).toBeTruthy();
    for (const l of st.lots) {
      const ml = m.lots[l.square]!;
      expect(ml.lv).toBe(l.level);
      expect(ml.mort).toBe(l.mortgaged);
      expect(ml.build).toBe(l.underConstruction);
      expect(ml.own).toBe(l.owner === null ? -1 : st.seats.findIndex((s) => s.id === l.owner));
    }
    expect(st.lots.some((l) => l.owner !== null)).toBe(true);
    expect(m.quarterOfYear).toBe(st.clock.quarterOfYear);
    expect(m.round).toBe(st.clock.round);
    expect(m.baseBp).toBe(st.modules.macro.baseBp);
    expect(m.unread).toBe(v.post?.unread ?? 0);
    expect(m.quotes.length).toBe(st.modules.bourse.order.length);
    for (const q of m.quotes) expect(q.px).toBeGreaterThan(0);
    // street-card lines are the engine's own Docket lines, never made up
    for (const e of m.events) for (const d of linesFor(e, v.docket)) expect(v.docket).toContain(d);
    expect(BOARD.length).toBe(40);
  });
});
