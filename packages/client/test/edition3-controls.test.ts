/**
 * Edition-3 controls that the off-screen click run (playthrough/ed3-controls.js) found broken or missing, checked on the
 * screen model and applied through the engine:
 *   - the council's own motion in answer to a crisis carries an Adopt key on its City Hall card (the crisis card that
 *     also offers it lasts only while the crisis does: a strike's Rent Control is heard after the strike has ended);
 *   - the nominee sheet's trait keys are checkboxes the kit's registry does not press for (they answer their own click);
 *   - the calendar rules: players first stand at the Q8 election, and no No Confidence before quarter 8.
 */
import { describe, expect, it } from "vitest";
import { engine, makeConfig, type Action, type GameState, type SeatId } from "@lien/engine";
import { readHall } from "../src/screens/cityhall/facts";
import { hallHTML, type HallCtx } from "../src/screens/cityhall/pages";
import { endorseLine, nomineeHTML, noConfidenceLine, readMayoralty } from "../src/screens/cityhall/mayoralty";
import type { SeatView } from "../src/source/types";

function game(seed = 7): GameState {
  return engine.newGame({ ...makeConfig({ seatCount: 4, seed }), rulesVersion: 3 });
}
function view(st: GameState, seat: SeatId = "s0"): SeatView {
  return { seat, state: st, docket: engine.fullDocket(st, seat), version: 0, waitingOn: [], answers: [], post: null } as unknown as SeatView;
}
function ctxOf(v: SeatView): HallCtx {
  const f = readHall(v)!;
  return { f, docket: v.docket, lines: [], sel: { c: f.councillors[0]!.id, u: "waterworks", r: f.rivals[0]!.id, g: 0 }, log: [], m: readMayoralty(v, f) };
}
/** The council's Rent Control for a ward, tabled in answer to a strike that has since ended (no strike on the books). */
function councilMotion(st: GameState, ward = 3): string {
  const p = st.modules.politics;
  p.motionSeq += 1;
  const id = `M${p.motionSeq}`;
  p.agenda.push({ id, spec: { kind: "rentControl", ward }, sponsor: null, bidCents: 0, tabledQuarter: st.clock.quarter, tabledTurn: 0, seq: p.motionSeq, stances: {}, bribes: [], editorial: 0, editorialBy: null, auto: "strike" } as never);
  return id;
}
function moveClock(st: GameState, quarter: number): void {
  Object.assign(st.clock, { quarter, quarterOfYear: ((quarter - 1) % 4) + 1, year: Math.floor((quarter - 1) / 4) + 1 });
  const race = st.modules.politics.race!;
  race.snapshot = { ...race.snapshot!, quarter };
}

describe("Adopt: the council's motion on its own City Hall card (edition 3)", () => {
  it("offers Adopt · ƒ50 on the card with no crisis card left; the engine takes it; then the key is gone", () => {
    let st = game();
    const id = councilMotion(st);
    expect(st.modules.events.strikes).toEqual([]);
    const P = ctxOf(view(st));
    const html = hallHTML("hall", "L", P);
    expect(html).toContain(`id="adopt-${id}"`);
    expect(html).toMatch(new RegExp(`id="adopt-${id}"[^>]*>Adopt · ƒ50`));
    const k = Number(html.match(new RegExp(`id="adopt-${id}" data-h-line="(\\d+)"`))![1]);
    const line = P.lines[k]!;
    expect(line.action).toEqual({ type: "politics/adopt", seat: "s0", motion: id });
    expect(line.available).not.toBe(false);
    const cash0 = st.ledger.cash.s0!;
    st = engine.apply(st, line.action).state;
    expect(st.modules.politics.agenda.find((m) => m.id === id)!.sponsor).toBe("s0");
    expect(cash0 - st.ledger.cash.s0!).toBe(5000);
    const after = hallHTML("hall", "L", ctxOf(view(st)));
    expect(after).not.toContain(`id="adopt-${id}"`);
    expect(after.replace(/<[^>]+>/g, "")).toMatch(/tabled by You · paid ƒ50/);
  });

  it("off the player's turn the key is there, greyed with the engine's reason; an ordinary motion has none", () => {
    const st = game();
    const id = councilMotion(st);
    const P = ctxOf(view(st, "s1"));
    const html = hallHTML("hall", "L", P);
    expect(html).toMatch(new RegExp(`id="adopt-${id}"[^>]*aria-disabled="true"`));
    expect(html).toMatch(/data-tag-why="[^"]*turn/i);
    const st2 = game();
    st2.modules.politics.agenda.push({ id: "Mx", spec: { kind: "publicHoliday" }, sponsor: "s1", bidCents: 5000, tabledQuarter: 1, tabledTurn: 0, seq: 99, stances: {}, bribes: [], editorial: 0, editorialBy: null } as never);
    expect(hallHTML("hall", "L", ctxOf(view(st2)))).not.toContain('id="adopt-Mx"');
  });
});

describe("the nominee sheet's trait keys (edition 3)", () => {
  it("are checkboxes inside the registry: the sheet must answer their click itself (the Book's press skips .ll-regkeys *)", () => {
    const st = game();
    const html = nomineeHTML(st, 1, ["populist"], null, null, "the close of Q8 · Year 2");
    const keys = html.match(/<button class="ll-regkey"[^>]*data-h-trait="[a-z]+"[^>]*>/g) ?? [];
    expect(keys).toHaveLength(5);
    for (const k of keys) expect(k).toContain('role="checkbox"');
    // inside an .ll-regkeys group: kit v2 presses only its radios, and binding.js's OWN selector leaves the rest alone
    expect(html).toMatch(/class="ll-regkeys hn-traits" role="group"/);
  });
});

describe("the calendar rules (edition 3)", () => {
  it("no player stands, and the Gazette cannot endorse, before the Q8 election", () => {
    const st = game();
    for (const t of ["PGZ"]) (st.shares.holdings.s0 ??= {})[t] = 51;
    st.shares.holdings.ECONOMY!.PGZ = (st.shares.holdings.ECONOMY!.PGZ ?? 0) - 51;
    moveClock(st, 4);
    st.modules.politics.race!.snapshot!.pgzChair = "s0";
    const v = view(st);
    const m = ctxOf(v).m!;
    expect(m.ballot.every((b) => !b.standing && b.reasons.some((r) => /Q8/.test(r)))).toBe(true);
    const en = endorseLine(v.docket)!;
    expect(en.available).toBe(false);
    expect(en.reason).toMatch(/not standing/);
    moveClock(st, 8);
    const v8 = view(st);
    expect(ctxOf(v8).m!.ballot.find((b) => b.seat.id === "s0")!.standing).toBe(true);
    expect(endorseLine(v8.docket)!.available).not.toBe(false);
  });

  it("No Confidence: greyed before quarter 8 and in a fourth quarter, each with the engine's reason", () => {
    const st = game();
    moveClock(st, 7);
    expect(noConfidenceLine(view(st).docket)!.reason).toMatch(/before quarter 8/);
    moveClock(st, 8);
    expect(noConfidenceLine(view(st).docket)!.reason).toMatch(/fourth quarter/);
    moveClock(st, 9);
    expect(noConfidenceLine(view(st).docket)!.reason).toMatch(/3 councillors at \+20/);
    for (const c of st.modules.politics.councillors.slice(0, 3)) c.bonus.s0 = 25_000;
    const nc = noConfidenceLine(view(st).docket)!;
    expect(nc.available).not.toBe(false);
    const after = engine.apply(st, nc.action as Action).state;
    expect(after.modules.politics.agenda.some((m) => m.spec.kind === "noConfidence" && m.sponsor === "s0")).toBe(true);
  });
});
