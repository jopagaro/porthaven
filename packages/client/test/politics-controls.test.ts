/**
 * Politics controls that the off-screen click run of every politics player action found missing or out of reach:
 *   - an Investigation of a rival and the Compulsory Purchase of his streets are tabled from his dossier (the sheet opens
 *     on the motions naming him), and a Censure from the councillor's file; before, only the summary's sheet of every
 *     motion offered them;
 *   - the councillor's file scrolls under its head, so a key a motion (the telephone) or a long voting record no longer
 *     pushes Lobby, Back for Mayor or the Censure off the page;
 *   - the ballot page's keys (No Confidence, the challengers, the Gazette's endorsement and the Crown Club pickers) sit in
 *     a scrolling block, so the Crown Club's keys are not pushed off the page below the endorsement picker.
 */
import { describe, expect, it } from "vitest";
import { engine, makeConfig, type GameState, type SeatId } from "@lien/engine";
import { readHall, tableLines } from "../src/screens/cityhall/facts";
import { hallHTML, type HallCtx } from "../src/screens/cityhall/pages";
import { matchFilter, rivalFilter } from "../src/screens/cityhall/sheet";
import { readMayoralty } from "../src/screens/cityhall/mayoralty";
import type { SeatView } from "../src/source/types";
import type { MotionSpec } from "@lien/engine/src/modules/politics/state";

function game(seed = 7): GameState {
  return engine.newGame({ ...makeConfig({ seatCount: 4, seed }), rulesVersion: 3 });
}
function view(st: GameState, seat: SeatId = "s0"): SeatView {
  return { seat, state: st, docket: engine.fullDocket(st, seat), version: 0, waitingOn: [], answers: [], post: null } as unknown as SeatView;
}
function ctxOf(v: SeatView, sel: Partial<HallCtx["sel"]> = {}): HallCtx {
  const f = readHall(v)!;
  return { f, docket: v.docket, lines: [], sel: { c: f.councillors[0]!.id, u: "waterworks", r: f.rivals[0]!.id, g: 0, ...sel }, log: [], m: readMayoralty(v, f) };
}
const filterOf = (html: string, id: string): string | null => {
  const m = html.match(new RegExp(`id="${id}"[^>]*data-h-filter="([^"]*)"`));
  return m ? m[1]! : null;
};
const specs = (st: GameState, filter: string) => tableLines(engine.fullDocket(st, "s0"), (s) => matchFilter(s, filter)).map((d) => (d.action as unknown as { motion: MotionSpec }).motion);

describe("The tabling sheet's filters", () => {
  it("matches an Investigation by target, a Compulsory Purchase by square, a Censure by councillor, and alternatives", () => {
    expect(matchFilter({ kind: "investigation", target: "s1", stage: 1 }, "target:s1")).toBe(true);
    expect(matchFilter({ kind: "investigation", target: "s2", stage: 1 }, "target:s1")).toBe(false);
    expect(matchFilter({ kind: "compulsoryPurchase", square: 6 }, "square:6")).toBe(true);
    expect(matchFilter({ kind: "zoningVariance", ward: 6 } as never, "square:6")).toBe(false);
    expect(matchFilter({ kind: "censure", councillor: "c4" }, "councillor:c4")).toBe(true);
    expect(matchFilter({ kind: "censure", councillor: "c4" }, "councillor:c5")).toBe(false);
    const f = rivalFilter("s1", [6, 8]);
    expect(f).toBe("target:s1|square:6|square:8");
    expect(matchFilter({ kind: "compulsoryPurchase", square: 8 }, f)).toBe(true);
    expect(matchFilter({ kind: "compulsoryPurchase", square: 9 }, f)).toBe(false);
    expect(matchFilter({ kind: "publicHoliday" }, f)).toBe(false);
    // the older filters are unchanged
    expect(matchFilter({ kind: "rateCut", utility: "gasLight", cutBp: 1000 }, "gasLight")).toBe(true);
    expect(matchFilter({ kind: "zoningVariance", ward: 3 }, "ward:3")).toBe(true);
  });
});

describe("The rival's dossier: the motions naming him, in place", () => {
  it("keys a sheet of his Investigation and the Compulsory Purchase of each of his streets, and the engine takes one", () => {
    let st = game();
    for (const sq of [6, 8, 9]) st.lots[sq]!.owner = "s1";
    const P = ctxOf(view(st), { r: "s1" });
    const html = hallHTML("hall-rivals", "R", P);
    expect(html).toMatch(/id="actTableR"[^>]*data-h-act="table"/);
    expect(html).toMatch(/>Table a motion on [^<]+<\/button>/);
    // one row of keys at the foot of the dossier: Make an offer, then the motions naming him
    expect(html.match(/class="rd-acts"/g)).toHaveLength(1);
    expect(html.indexOf('id="actOffer"')).toBeLessThan(html.indexOf('id="actTableR"'));
    const filter = filterOf(html, "actTableR")!;
    expect(filter).toBe("target:s1|square:6|square:8|square:9");
    const got = specs(st, filter);
    expect(got.map((s) => s.kind).sort()).toEqual(["compulsoryPurchase", "compulsoryPurchase", "compulsoryPurchase", "investigation"]);
    expect(got.every((s) => (s.kind === "investigation" ? s.target === "s1" : [6, 8, 9].includes((s as { square: number }).square)))).toBe(true);
    st.modules.politics.seats.s0!.reputation = 60;
    const line = tableLines(engine.fullDocket(st, "s0"), (s) => matchFilter(s, filter)).find((d) => (d.action as unknown as { motion: MotionSpec }).motion.kind === "investigation")!;
    expect(line.available).not.toBe(false);
    st = engine.apply(st, line.action).state;
    expect(st.modules.politics.agenda.some((m) => m.spec.kind === "investigation" && m.sponsor === "s0")).toBe(true);
  });
  it("a rival with no street still has his Investigation", () => {
    const st = game();
    const html = hallHTML("hall-rivals", "R", ctxOf(view(st), { r: "s2" }));
    expect(specs(st, filterOf(html, "actTableR")!).map((s) => s.kind)).toEqual(["investigation"]);
  });
});

describe("The councillor's file: a Censure, in place", () => {
  it("keys the Censure when the Docket offers one (disposition below −10), and not otherwise", () => {
    let st = game();
    const c = st.modules.politics.councillors.find((x) => !x.vacant && x.ward === 2)!;
    expect(hallHTML("hall-council", "R", ctxOf(view(st), { c: c.id }))).not.toContain('id="actTableC"');
    c.bonus.s0 = -40000;
    const html = hallHTML("hall-council", "R", ctxOf(view(st), { c: c.id }));
    expect(html).toMatch(/id="actTableC"[^>]*>Table a Censure<\/button>/);
    const filter = filterOf(html, "actTableC")!;
    expect(filter).toBe(`councillor:${c.id}`);
    const lines = tableLines(engine.fullDocket(st, "s0"), (s) => matchFilter(s, filter));
    expect(lines).toHaveLength(1);
    // Lobby and Donate sit above the scrolling block (always in sight); the other keys head the block, before the
    // voting record, and before the preview line: none falls off the page or below a long record
    const sc = html.indexOf('id="cfScroll"');
    expect(sc).toBeGreaterThan(-1);
    expect(html.indexOf('id="actLobby"')).toBeGreaterThan(-1);
    expect(html.indexOf('id="actLobby"')).toBeLessThan(sc);
    expect(html.indexOf('id="actTableC"')).toBeLessThan(html.indexOf("Recorded votes"));
    expect(html.indexOf('id="actTableC"')).toBeLessThan(html.indexOf('id="pvCf"'));
    st.modules.politics.seats.s0!.reputation = 60;
    st = engine.apply(st, lines[0]!.action).state;
    expect(st.modules.politics.agenda.some((m) => m.spec.kind === "censure" && m.sponsor === "s0")).toBe(true);
  });
});

describe("The ballot page's keys stay on the page", () => {
  it("puts the endorsement and the Crown Club pickers inside the page's scrolling block, before the preview line", () => {
    const st = game();
    for (const t of ["PGZ", "CHR"]) {
      const out = st.shares.outstanding[t]!;
      const H = st.shares.holdings;
      for (const k of Object.keys(H)) if (H[k]![t]) delete H[k]![t];
      (H.s0 ??= {})[t] = out;
    }
    const html = hallHTML("hall-mayor", "R", ctxOf(view(st)));
    const scroll = html.indexOf('id="mbScroll"');
    expect(scroll).toBeGreaterThan(-1);
    const endorse = html.indexOf('id="actEndorse"');
    const club = html.indexOf("Host the Crown Club");
    const pv = html.indexOf('id="pvMayor"');
    expect(endorse).toBeGreaterThan(scroll);
    expect(club).toBeGreaterThan(endorse);
    // the scrolling block closes before the preview line
    expect(html.slice(club, pv)).toContain("</div>\n    </div>");
  });
});
