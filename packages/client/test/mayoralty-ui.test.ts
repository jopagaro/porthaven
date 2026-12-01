/**
 * City Hall's Mayoralty (rules edition 3): the spread pp. 53–54, the No Confidence card and its letter, the nominee
 * sheet, election night, the quarter's Gazette and the final account. Facts only: no forecast, no count of votes a
 * player "would" get, no rival's scores. Every game here is built with rulesVersion 3; edition 2 shows today's screens.
 */
import { describe, expect, it } from "vitest";
import { engine, makeConfig, WARDS, type Action, type GameEvent, type GameState, type SeatId } from "@lien/engine";
import { electionScores } from "@lien/engine/src/modules/politics/index";
import type { MayorElectionRecord, Motion } from "@lien/engine/src/modules/politics/state";
import { lettersWithState } from "@lien/server/browser";
import { readHall } from "../src/screens/cityhall/facts";
import { hallHTML, HALL_PAGES, HALL_FOLIO, type HallCtx } from "../src/screens/cityhall/pages";
import { clubLines, endorseLine, nomineeHTML, noConfidenceLine, readMayoralty, routeLine, winningElection } from "../src/screens/cityhall/mayoralty";
import { electionFrom, sittingFrom } from "../src/screens/cityhall/council";
import { buildEdition } from "../src/screens/quarter/edition";
import { standings } from "../src/screens/quarter/end";
import type { Batch, SeatView } from "../src/source/types";
import { botAction, localSource, soloSpec } from "./helpers";

const FORBIDDEN = /odds|likely|chance|forecast|probab|best|swing|in your favour|against you|expected|would get|most votes|at least 3|plurality/i;
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

function game(rulesVersion: number, seed = 7): GameState {
  return engine.newGame({ ...makeConfig({ seatCount: 4, seed }), rulesVersion });
}
function view(st: GameState, seat: SeatId = "s0"): SeatView {
  return { seat, state: st, docket: engine.fullDocket(st, seat), version: 0, waitingOn: [], answers: [], post: null } as unknown as SeatView;
}
function ctxOf(v: SeatView): HallCtx {
  const f = readHall(v)!;
  return { f, docket: v.docket, lines: [], sel: { c: f.councillors[0]!.id, u: "waterworks", r: f.rivals[0]!.id, g: 0 }, log: [], m: readMayoralty(v, f) };
}
const page = (v: SeatView, p: (typeof HALL_PAGES)[number], side: "L" | "R") => hallHTML(p, side, ctxOf(v));
function ncMotion(st: GameState, sponsor: SeatId): Motion {
  return { id: "mNC", spec: { kind: "noConfidence" }, sponsor, bidCents: 15_000, tabledQuarter: st.clock.quarter, tabledTurn: 0, seq: 1, stances: {}, bribes: [], editorial: 0, editorialBy: null } as unknown as Motion;
}

describe("the Mayoralty spread (pp. 53–54)", () => {
  it("states the chair, the player's own figures, the ballot and the terms; 7 of 13 always", () => {
    const st = game(3);
    const v = view(st);
    const P = ctxOf(v);
    const m = P.m!;
    expect(m).not.toBeNull();
    expect(HALL_FOLIO["hall-mayor"]).toEqual([53, 54]);
    expect(m.next.seatsToWin).toBe(7);
    expect(m.seats).toBe(13);
    expect(m.next.label).toBe("the close of Q4 · Year 1");
    // the player's own scores, the engine's figures, one per sitting councillor
    const own = electionScores(st, "s0");
    expect(m.figures).toHaveLength(own.length);
    for (const x of m.figures) expect(x.score).toBe(Math.round(own.find((l) => l.councillor === x.c.id)!.score));
    expect(m.ballot.map((b) => b.seat.id).sort()).toEqual(["s0", "s1", "s2", "s3"]);
    expect(m.ballot[0]!.seat.me).toBe(true);

    const L = page(v, "hall-mayor", "L");
    const R = page(v, "hall-mayor", "R");
    for (const h of [L, R]) {
      expect(text(h)).not.toMatch(FORBIDDEN);
      expect(h).not.toMatch(/NaN|undefined/);
    }
    expect(text(L)).toMatch(/Your figures with the thirteen/);
    expect(text(L)).toMatch(/At \+30 or more toward you\s+\d+ of 13/);
    expect(text(R)).toMatch(/Seats to win\s+7 of 13/);
    expect(text(R)).toMatch(/Bar at today’s mood \(\d+\)\s+\+?\d+/);
    expect(text(R)).toMatch(/The Council’s candidate/);
    // the No Confidence key is the Docket's line, greyed with the engine's reason in a first quarter
    const nc = noConfidenceLine(v.docket)!;
    expect(nc).not.toBeNull();
    expect(nc.available).toBe(false);
    expect(R).toContain("Table a Motion of No Confidence");
    expect(R).toContain(`data-tag-why="${nc.reason}"`);
    // no rival's figure: the only scores on the page are the player's
    expect((L.match(/<tr id="mf-/g) ?? []).length).toBe(m.figures.length);
    // the summary's index names the spread
    expect(text(page(v, "hall", "R"))).toMatch(/The Mayoralty/);
  });

  it("edition 2 keeps today's screens: no Mayoralty facts, no index line, the page falls back to the summary", () => {
    const st = game(2);
    const v = view(st);
    const P = ctxOf(v);
    expect(P.m).toBeNull();
    expect(page(v, "hall-mayor", "L").replace("hc--hall-mayor", "hc--hall")).toBe(page(v, "hall", "L"));
    expect(text(page(v, "hall", "R"))).not.toMatch(/Mayoralty/);
    expect(noConfidenceLine(v.docket)).toBeNull();
  });

  it("the No Confidence card states its terms, takes stances in place, and reaches the others' Post", () => {
    const st = game(3);
    st.modules.politics.agenda.push(ncMotion(st, "s1"));
    const v = view(st);
    const sum = page(v, "hall", "L");
    expect(text(sum)).toMatch(/Motion of No Confidence/);
    expect(text(sum)).toMatch(/Heard first at the sitting; a tie fails; the Gazette may not slant it/);
    expect(text(sum)).toMatch(/If it carries, the Council elects a Mayor at this quarter-end: 7 of 13 votes to win/);
    expect(sum).toMatch(/id="st-mNC-(no|yes|nil)"/);
    expect(text(sum)).not.toMatch(FORBIDDEN);
    const L = page(v, "hall-mayor", "L");
    expect(L).toContain('id="mo-mNC"');
    expect(text(L)).toMatch(/No Confidence\s+on the order paper, heard first at this sitting/);
    // the letter: every active seat but the sponsor
    const ev = { type: "politics/motionTabled", motion: "mNC", spec: { kind: "noConfidence" }, sponsor: "s1", bidCents: 15_000 } as unknown as GameEvent;
    expect(lettersWithState(ev, st).map((l) => l.seat).sort()).toEqual(["s0", "s2", "s3"]);
    expect(lettersWithState({ ...ev, spec: { kind: "publicHoliday" } } as unknown as GameEvent, st)).toEqual([]);
    // the keys on the letter are the stance lines for that motion
    const stances = v.docket.filter((d) => d.action.type === "politics/stance" && (d.action as unknown as { motion: string }).motion === "mNC");
    expect(stances.length).toBeGreaterThanOrEqual(2);
  });

  it("a Ward Charter holder names the challenger from the spread; once named, the key greys with the engine's reason", () => {
    let st = game(3);
    const w = WARDS[0]!;
    for (const sq of w.streets) st.lots[sq]!.owner = "s0";
    const v = view(st);
    const m = ctxOf(v).m!;
    expect(m.charters.map((c) => c.ward)).toEqual([1]);
    expect(m.charters[0]!.problem).toBeNull();
    const R = page(v, "hall-mayor", "R");
    expect(R).toContain('data-h-act="nominate" data-h-ward="1"');
    expect(text(R)).toMatch(/Name a challenger · Ward I/);
    // the sheet: two traits at most, the others greyed; "Name him" greyed until one is chosen
    const sheet = nomineeHTML(st, 1, ["populist", "machine"], ctxOf(v).f.councillors.find((c) => c.ward === 1)!, { name: "A. Challenger", traits: ["reformer"] }, "the close of Q4 · Year 1");
    expect((sheet.match(/aria-checked="true"/g) ?? []).length).toBe(2);
    expect((sheet.match(/data-tag-why="Two traits at most"/g) ?? []).length).toBe(3);
    expect(text(sheet)).not.toMatch(FORBIDDEN);
    expect(nomineeHTML(st, 1, [], null, null, "the close of Q4 · Year 1")).toContain('data-tag-why="Name one or two traits"');
    // the engine takes it, and the key greys
    const a = { type: "politics/nominate", seat: "s0", ward: 1, traits: ["populist"] } as unknown as Action;
    st = engine.apply(st, a).state;
    const after = readMayoralty(view(st), readHall(view(st))!)!;
    expect(after.charters[0]!.named).toEqual(["populist"]);
    expect(after.charters[0]!.problem).toMatch(/already named/);
  });

  it("the chairs' keys sit in place: Endorse on the player's own ballot line, the Crown Club picker", () => {
    const st = game(3);
    // the player chairs the Gazette (since the quarter began) and Crown Heights Realty
    const out = st.shares.outstanding;
    for (const t of ["PGZ", "CHR"]) {
      (st.shares.holdings.s0 ??= {})[t] = Math.floor(out[t]! / 2) + 1;
    }
    const race = st.modules.politics.race!;
    race.snapshot = { ...(race.snapshot ?? { reputation: {}, wardValue: [], wardTotal: [] }), quarter: st.clock.quarter, pgzChair: "s0" } as never;
    const v = view(st);
    const en = endorseLine(v.docket);
    expect(en).not.toBeNull();
    const R = page(v, "hall-mayor", "R");
    expect(R).toContain('id="actEndorse"');
    const cl = clubLines(v.docket);
    expect(cl.length).toBe(5);
    expect(text(R)).toMatch(/Host the Crown Club/);
    expect((R.match(/Cllr\. /g) ?? []).length).toBeGreaterThanOrEqual(5);
  });
});

describe("election night, the quarter's Gazette and the final account (a real edition-3 game)", () => {
  it("plays to the first fourth-quarter close and reads the wards, the ballot, the vote and the return", async () => {
    const { source } = localSource();
    const batches: Batch[] = [];
    source.subscribe((b) => batches.push(b));
    const spec = soloSpec("13579");
    spec.config.rulesVersion = 3;
    let v = await source.start(spec);
    const me = v.seat as SeatId;
    for (let guard = 0; guard < 4000; guard++) {
      if (batches.some((b) => b.events.some((e) => e.type === "politics/mayorElection"))) break;
      v = source.view!;
      if ((v.state as unknown as GameState).status !== "playing") break;
      const a = botAction(v);
      if (a) {
        const r = await source.propose(a);
        expect(r.ok, r.ok ? "" : (r as { message: string }).message).toBe(true);
      } else await new Promise((r) => setTimeout(r, 5));
    }
    source.close();
    const k = batches.findIndex((b) => b.events.some((e) => e.type === "politics/mayorElection"));
    expect(k).toBeGreaterThan(0);
    const b = batches[k]!;
    const before = batches[k - 1]!.view;
    const ev = b.events.find((e) => e.type === "politics/mayorElection") as unknown as { election: MayorElectionRecord };
    const night = electionFrom(b.events, before, b.view, me)!;
    expect(night).not.toBeNull();
    expect(night.kind).toBe("regular");
    expect(night.wards.length).toBe(b.events.filter((e) => e.type === "politics/electionResult").length);
    expect(night.wards.length).toBeGreaterThan(0);
    expect(night.seatsToWin).toBe(7);
    expect(night.ballot).toHaveLength(Object.keys(ev.election.ballot).length);
    expect(night.tally.reduce((a, t) => a + t.votes, 0) + night.councilVotes).toBe(night.ballot.length);
    expect(night.returnLine).toMatch(/votes of 13/);
    // never a score on election night
    expect(JSON.stringify(night)).not.toMatch(/score/i);
    for (const l of [night.returnLine, ...night.ballot.map((x) => x.label)]) expect(l).not.toMatch(FORBIDDEN);
    // the sitting carries election night (with or without motions)
    const s = sittingFrom(b.events, before, b.view, me)!;
    expect(s.election).toEqual(night);

    // the quarter's Gazette: the vote's line, the tally, the mood ledger in the engine's words
    const quarterEvents: GameEvent[] = [];
    for (let i = k; i >= 1; i--) {
      quarterEvents.unshift(...batches[i]!.events);
      if (batches[i]!.events.some((e) => e.type === "core/quarterStarted")) break;
    }
    const upTo = quarterEvents.findIndex((e) => e.type === "core/quarterEnded");
    const ed = buildEdition({ events: upTo >= 0 ? quarterEvents.slice(0, upTo + 1) : quarterEvents, after: b.view.state as unknown as GameState, me, cashBefore: null });
    expect(ed.city).toBeDefined();
    expect(ed.city!.election!.line).toMatch(/^Election of a Mayor: /);
    expect(ed.city!.election!.tally).toMatch(/^The vote: /);
    expect(ed.news[0]).toBe(ed.city!.election!.line);
    const moods = quarterEvents.filter((e) => e.type === "politics/moodChanged");
    expect(ed.city!.mood.length).toBe(moods.length);
    for (const t of [ed.headline, ed.deck, ...ed.news, ...ed.city!.mood.map((x) => x.label)]) expect(t).not.toMatch(FORBIDDEN);
    expect(JSON.stringify(ed)).not.toMatch(/most votes|at least 3/);

    // the final account under edition 3: the route on the deck, the finish column, no ranking by money
    const st = JSON.parse(JSON.stringify(b.view.state)) as GameState;
    const sitting = Object.keys(ev.election.ballot);
    const rec: MayorElectionRecord = { ...ev.election, result: "elected", winner: me, votes: { ...ev.election.votes, [me]: 7 }, councilVotes: sitting.length - 7 };
    st.modules.politics.race!.elections.push(rec);
    st.result = { winner: me, reason: "Mayor of Porthaven: elected 7–6 at the close of Q4, Year 1", netWorth: Object.fromEntries(st.seats.map((x, i) => [x.id, 100_000 * (i + 1)])) } as never;
    st.status = "over";
    expect(winningElection(st)).toEqual(rec);
    expect(routeLine(rec)).toBe(`Elected 7–${sitting.length - 7} at the close of Q4 · Year 1`);
    expect(routeLine({ ...rec, kind: "snap" })).toMatch(/after a Motion of No Confidence$/);
    expect(routeLine({ ...rec, kind: "acclamation" })).toMatch(/^By acclamation/);
    const rows = standings(st, me, []);
    expect(rows[0]!.seat).toBe(me);
    expect(rows[0]!.finish).toBe(`Mayor of Porthaven · elected 7–${sitting.length - 7}`);
    for (const r of rows.slice(1)) expect(r.finish).toMatch(/^(Solvent at the close|Bankrupt)/);
    for (const r of rows) expect(r.finish).not.toMatch(/Second|Third|Fourth|Monopolist|richest/);
  });
});
