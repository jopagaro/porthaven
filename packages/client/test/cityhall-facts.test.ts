/**
 * Book V (City Hall) and the council chamber, against a real solo game (LocalSource, worker host in-process):
 * the player tables a motion from the Docket, takes stances, lobbies, and plays to the quarter's sitting. The chapter's
 * facts, pages and the chamber's sitting are built from the views and events, and say nothing the engine did not.
 */
import { describe, expect, it } from "vitest";
import type { Action, DocketItem, SeatId } from "@lien/engine";
import { localSource, soloSpec } from "./helpers";
import type { Batch, SeatView } from "../src/source/types";
import { factHint, readHall, rollCall, stanceLines, tableLines } from "../src/screens/cityhall/facts";
import { HALL_PAGES, hallHTML, type HallCtx } from "../src/screens/cityhall/pages";
import { matchFilter } from "../src/screens/cityhall/sheet";
import { sittingFrom } from "../src/screens/cityhall/council";

const FORBIDDEN = /odds|likely|chance|forecast|probab|best next|swing|in your favour|against you|expected/i;

function pick(view: SeatView, plan: { tabled: boolean; stanced: Set<string>; lobbied: boolean }): Action | null {
  const seat = view.seat as SeatId;
  if (!view.waitingOn.includes(seat)) return null;
  if (view.answers.length) return view.answers.find((a) => /decline|pass/.test(a.type)) ?? view.answers[0]!;
  const ok = (d: DocketItem) => d.available !== false;
  const table = tableLines(view.docket).filter(ok);
  if (!plan.tabled && table.length) {
    plan.tabled = true;
    return (table.find((d) => /Public Holiday/.test(d.label)) ?? table[0]!).action;
  }
  const st = view.docket.filter((d) => d.action.type === "politics/stance" && ok(d) && !plan.stanced.has((d.action as unknown as { motion: string }).motion));
  if (st.length) {
    plan.stanced.add((st[0]!.action as unknown as { motion: string }).motion);
    return st[0]!.action;
  }
  const lobby = view.docket.find((d) => d.action.type === "politics/lobby" && ok(d));
  if (!plan.lobbied && lobby) {
    plan.lobbied = true;
    return lobby.action;
  }
  const line = (t: string) => view.docket.find((d) => d.action.type === t && ok(d));
  return (line("core/roll") ?? line("core/endTurn"))?.action ?? null;
}

describe("City Hall: chapter facts and the chamber's sitting from a real game", () => {
  it("reads the agenda, councillors and utilities, renders every page without forecasts, and plays the real votes", async () => {
    const { source } = localSource();
    const batches: Batch[] = [];
    source.subscribe((b) => batches.push(b));
    let view = await source.start(soloSpec("13579"));
    const me = view.seat as SeatId;
    const plan = { tabled: false, stanced: new Set<string>(), lobbied: false };
    let tabledSeen: SeatView | null = null;
    for (let guard = 0; guard < 3000; guard++) {
      view = source.view!;
      const st = view.state as unknown as { clock: { quarter: number }; status: string; modules: { politics: { agenda: Array<{ sponsor: string | null }> } } };
      if (st.status !== "playing" || st.clock.quarter > 2) break;
      if (!tabledSeen && st.modules.politics.agenda.some((m) => m.sponsor === me)) tabledSeen = view;
      const a = pick(view, plan);
      if (!a) {
        await new Promise((r) => setTimeout(r, 5));
        continue;
      }
      const r = await source.propose(a);
      expect(r.ok, r.ok ? "" : `${a.type}: ${(r as { message: string }).message}`).toBe(true);
    }
    source.close();
    expect(plan.tabled).toBe(true);
    expect(tabledSeen).not.toBeNull();

    // the chapter's facts, while the motion is on the order paper
    const f = readHall(tabledSeen!)!;
    expect(f).not.toBeNull();
    expect(f.councillors).toHaveLength(13);
    expect(rollCall(f.councillors).at(-1)!.mayor || !f.mayor).toBe(true);
    expect(f.utilities.map((u) => u.id)).toEqual(["waterworks", "gasLight", "telephone", "power"]);
    const mine = f.agenda.find((m) => m.sponsor === me)!;
    expect(mine).toBeDefined();
    expect(mine.title.length).toBeGreaterThan(3);
    expect(f.rivals).toHaveLength(3);
    // rivals' scandal below 25 stays sealed in the view
    for (const r of f.rivals) if (r.standing.scandal !== null) expect(r.standing.scandal).toBeGreaterThanOrEqual(25);
    // the stance keys are the Docket's lines; the stance in force has none
    const sl = stanceLines(tabledSeen!.docket, mine.id);
    expect(sl.size).toBe(2);

    // every page renders, with ƒ on amounts and no forecast or advice
    for (const page of HALL_PAGES)
      for (const side of ["L", "R"] as const) {
        const P: HallCtx = { f, docket: tabledSeen!.docket, lines: [], sel: { c: null, u: null, r: null, g: 0 }, log: [] };
        P.sel.c = f.councillors[0]!.id;
        P.sel.u = "waterworks";
        P.sel.r = f.rivals[0]!.id;
        const html = hallHTML(page, side, P);
        expect(html.replace(/<[^>]+>/g, " "), `${page} ${side}`).not.toMatch(FORBIDDEN);
        expect(html).not.toMatch(/\$\d|NaN|undefined/);
        for (const d of P.lines) expect(d.action.type.startsWith("politics/")).toBe(true);
      }

    // the tabling sheet's filters
    const tl = tableLines(tabledSeen!.docket);
    expect(tl.every((d) => matchFilter((d.action as unknown as { motion: never }).motion, "all"))).toBe(true);
    expect(factHint("Pass odds now 41%; your pull with each councillor adds stance × disposition / 20")).toBe("");
    expect(factHint("+1 vote point per ƒ50 (×2, Corrupt); scandal +15, 30% chance he reports you")).toBe("scandal +15");
    expect(factHint("Filing fee ƒ1,000; heard at the next sitting")).toBe("Filing fee ƒ1,000; heard at the next sitting");

    // the sitting: the batch with the council's votes
    const k = batches.findIndex((b) => b.events.some((e) => e.type === "politics/vote"));
    expect(k).toBeGreaterThan(0);
    const b = batches[k]!;
    const s = sittingFrom(b.events, batches[k - 1]!.view, b.view, me)!;
    expect(s).not.toBeNull();
    const votes = b.events.filter((e) => e.type === "politics/vote") as unknown as Array<{ result: { id: string; yes: number; no: number; votes: Record<string, string> } }>;
    expect(s.motions.map((m) => m.id)).toEqual(votes.map((v) => v.result.id));
    for (const [i, m] of s.motions.entries()) {
      const r = votes[i]!.result;
      expect(m.yes).toBe(r.yes);
      expect(m.no).toBe(r.no);
      expect(m.votes).toEqual(r.votes);
      expect(Object.values(m.votes).filter((v) => v === "yes").length).toBe(r.yes);
    }
    const ours = s.motions.find((m) => m.sponsor === me);
    expect(ours?.partyTo).toBe(true);
    expect(s.councillors).toHaveLength(13);
    for (const m of s.motions) for (const line of m.minutes) expect(line).not.toMatch(FORBIDDEN);

    // after the sitting, the record reaches the chapter (results, councillors' votes)
    const after = readHall(b.view)!;
    expect(after.results.length).toBeGreaterThanOrEqual(votes.length);
    expect(after.councillors.some((c) => c.record.length > 0)).toBe(true);
  });
});
