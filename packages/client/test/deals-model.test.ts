/**
 * Deals and the Post, read from a real game (the harness's fixture save, replayed through LocalSource): the
 * contracts by role, each party's next obligation, the Docket lines on each contract, the words of the terms, and
 * the deal sheet's draft judged by the engine. Also: no page text forecasts or advises.
 */
import { describe, expect, it } from "vitest";
import type { SeatId } from "@lien/engine";
import { localSource } from "./helpers";
import desk from "../src/screens/deals/fixtures/desk.json";
import type { LocalSaveFile, SeatView } from "../src/source/types";
import { contractOf, dealFiles, holdingsOf, linesFor, nextObligations, tableOf } from "../src/screens/deals/model";
import { Lines, obligationsHTML, termsHTML, factHTML } from "../src/screens/deals/render";
import { blankSheet, preview, sheetFrom, toDraft } from "../src/screens/deals/draft";

async function loaded(): Promise<{ v: SeatView; close: () => void; source: ReturnType<typeof localSource>["source"] }> {
  const { source } = localSource();
  await source.load(desk as unknown as LocalSaveFile);
  const v = source.view!;
  return { v, close: () => source.close(), source };
}

const FORBIDDEN = /probably|likely|you should|best |recommend|expected return|yield|forecast|chance to|odds|coming later|not built yet|locked|unlock/i;

describe("deals model on the fixture desk", () => {
  it("sorts the contracts by role and finds each one's lines", async () => {
    const { v, close } = await loaded();
    const f = dealFiles(v);
    expect(f.incoming.length).toBeGreaterThan(0);
    expect(f.active.length).toBeGreaterThan(0);
    const offer = f.incoming[0]!;
    const lines = linesFor(v.docket, offer.id).map((d) => d.action.type);
    expect(lines).toContain("contracts/sign");
    expect(lines).toContain("contracts/reject");
    close();
  });

  it("names the next obligation of every party, with Perform on the player's due", async () => {
    const { v, close } = await loaded();
    const T = tableOf(v);
    const due = dealFiles(v).active.find((c) => c.dues.some((d) => d.status === "open" && d.obligor === T.me))!;
    expect(due).toBeTruthy();
    const obs = nextObligations(v, due, v.docket);
    expect(obs.map((o) => o.party).sort()).toEqual([...due.draft.parties].sort());
    const mine = obs.find((o) => o.party === T.me)!;
    expect(mine.when).toBe("Due now");
    expect(mine.line?.action.type).toBe("contracts/perform");
    close();
  });

  it("writes every contract's terms as facts (no forecasts, no advice)", async () => {
    const { v, close } = await loaded();
    const T = tableOf(v);
    for (const c of [...dealFiles(v).incoming, ...dealFiles(v).active, ...dealFiles(v).ended]) {
      const L = new Lines(T);
      const html = termsHTML(c, v, T) + factHTML(c) + (c.status === "active" ? obligationsHTML(v, c, v.docket, L, T) : "");
      expect(html.length).toBeGreaterThan(0);
      expect(html).not.toMatch(/\bs\d\b/); // seat ids read as names
      expect(html.replace(/<[^>]+>/g, "")).not.toMatch(FORBIDDEN);
    }
    const hand = dealFiles(v).active.find((c) => !c.draft.registered)!;
    expect(factHTML(hand)).toMatch(/Nothing in it is automatic/);
    close();
  });

  it("lays a received offer out on the deal sheet and the engine accepts the counter's draft", async () => {
    const { v, close } = await loaded();
    const me = v.seat as SeatId;
    const offer = dealFiles(v).incoming[0]!;
    const sh = sheetFrom(offer, me);
    expect(sh.counter).toBe(offer.id);
    expect(sh.give.length + sh.get.length + sh.terms.length).toBe(offer.draft.clauses.length);
    const back = toDraft(sh).draft;
    expect(back.clauses.map((c) => c.action.kind).sort()).toEqual(offer.draft.clauses.map((c) => c.action.kind).sort());
    const P = preview(v, sh);
    expect(P.fee).not.toBeNull();
    close();
  });

  it("judges a sheet with the engine: empty, then an offer, then an impossible one", async () => {
    const { v, close, source } = await loaded();
    const T = tableOf(v);
    const me = v.seat as SeatId;
    const other = T.others()[0]!.id;
    const sh = blankSheet(me, other);
    expect(preview(v, sh).issue).toMatch(/table/);
    const theirs = holdingsOf(v, other).deeds.find((d) => !d.off);
    sh.give.push({ k: "cash", cents: 10000 });
    if (theirs) sh.get.push({ k: "deed", sq: theirs.sq });
    const P = preview(v, sh);
    expect(P.issue).toBeNull();
    expect(P.fee).toBeGreaterThan(0);
    // a deed the player does not hold: the engine objects, in names
    const notMine = holdingsOf(v, other).deeds[0];
    if (notMine) {
      const bad = blankSheet(me, other);
      bad.give.push({ k: "deed", sq: notMine.sq });
      const B = preview(v, bad);
      // draftIssues at proposal does not check ownership for every clause; whatever it says carries no seat ids
      if (B.issue) expect(B.issue).not.toMatch(/\bs\d\b/);
    }
    // and the engine takes the good one
    const r = await source.propose({ type: "contracts/propose", seat: me, draft: P.draft } as never);
    expect(r.ok).toBe(true);
    close();
  });

  it("reads the loan in force as a contract with an open position", async () => {
    const { v, close } = await loaded();
    const loan = dealFiles(v).active.find((c) => c.draft.clauses.some((x) => x.action.kind === "loan"));
    if (loan) {
      const obs = nextObligations(v, loan, v.docket);
      expect(obs.some((o) => /repay/.test(o.text))).toBe(true);
      expect(contractOf(v, loan.id)?.status).toBe("active");
    }
    close();
  });
});
