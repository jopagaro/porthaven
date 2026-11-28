/**
 * Book Chapter II, Money: its facts read from a real LocalSource game, and its pages drawn from them. Checks that
 * every figure is the view's (or the engine's reader of it), every button is a Docket line, and nothing on the pages
 * forecasts, suggests or explains a rule (the designer's facts-only rule).
 */
import { describe, expect, it } from "vitest";
import type { DocketItem, GameState, SeatId } from "@lien/engine";
import { owedNow } from "@lien/engine/src/modules/banking/common";
import { nextInstalment } from "@lien/engine/src/modules/banking/loans";
import { positionClaim } from "@lien/engine/src/modules/property/calc";
import { readMoney, quarterLabel } from "../src/screens/book-money/facts";
import { MONEY_PAGES, moneyPageHTML, type MoneyPageCtx } from "../src/screens/book-money/pages";
import { borrowLines, hmBorrowLines, mortgageLines, repayLines } from "../src/screens/book-money/lines";
import type { SeatView } from "../src/source/types";
import { botAction, localSource, soloSpec } from "./helpers";

const stateOf = (v: SeatView) => v.state as unknown as GameState;

/** Play as a buyer until the seat holds two deeds and the game waits on it with nothing pending. */
async function setUp(seed = "13579") {
  const { source } = localSource();
  let view = await source.start(soloSpec(seed));
  const me = view.seat as SeatId;
  for (let g = 0; g < 200; g++) {
    const st = stateOf(view);
    if (st.lots.filter((l) => l.owner === me).length >= 2 && view.waitingOn.includes(me) && !view.answers.length) break;
    let a = botAction(view);
    if (view.answers.length) a = view.answers.find((x) => x.type === "property/buy") ?? a;
    if (a) await source.propose(a);
    else await new Promise((r) => setTimeout(r, 5));
    view = source.view!;
  }
  return { source, me, view: () => source.view! };
}
const first = (ls: DocketItem[]) => ls.find((d) => d.available !== false) ?? null;
const FORBIDDEN = /probably|likely|forecast|expected|you'?ll|you will|suggest|best next|should|would read|recommend|no squeeze|needs you|odds|chance to pass|unlock|locked|coming later|not built|yield/i;

const escH = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** The page's own words: the engine's Docket text (labels, hints, reasons) is the engine's, not the page's. */
function ownWords(html: string, docket: DocketItem[]): string {
  let s = html;
  for (const d of docket) for (const t of [d.label, d.hint, d.reason]) if (t) s = s.split(escH(t)).join("");
  return s;
}

function pagesOf(view: SeatView): { html: string; lines: DocketItem[] } {
  const f = readMoney(view)!;
  const lines: DocketItem[] = [];
  let html = "";
  for (const id of MONEY_PAGES)
    for (const side of ["L", "R"] as const) {
      const P: MoneyPageCtx = { f, docket: view.docket, lines: [], selLoan: null, selDeed: null, hmOpen: false };
      html += moneyPageHTML(id, side, P);
      lines.push(...P.lines);
    }
  return { html: ownWords(html, view.docket), lines };
}

describe("Book II · Money", () => {
  it("starts with cash and nothing owed, and its pages state only facts", async () => {
    const { source, view } = await setUp();
    const v = view();
    const f = readMoney(v)!;
    const st = stateOf(v);
    expect(f.cash).toBe(st.ledger.cash[f.me]);
    expect(f.owed).toBe(0);
    expect(f.debts).toBe(0);
    expect(f.loans).toEqual([]);
    expect(f.hm.loan).toBeNull();
    expect(f.deeds.length).toBeGreaterThanOrEqual(2);
    expect(f.contracted).toEqual([]);
    const { html, lines } = pagesOf(v);
    expect(html).not.toMatch(FORBIDDEN);
    // every button on the pages is a Docket line, as the engine wrote it
    for (const l of lines) expect(v.docket).toContain(l);
    expect(html).toContain("ƒ");
    source.close();
  });

  it("reads loans, mortgages and the Harbourmaster from the engine, and lists only contracted payments", async () => {
    const { source, me, view } = await setUp();
    const v0 = view();
    const sq = stateOf(v0).lots.find((l) => l.owner === me)!.square;
    const ml = first(mortgageLines(v0.docket, sq))!;
    expect(ml.action.type).toBe("property/mortgage");
    expect((await source.propose(ml.action)).ok).toBe(true);
    const bl = first(borrowLines(source.view!.docket))!;
    expect((await source.propose(bl.action)).ok).toBe(true);
    const hl = first(hmBorrowLines(source.view!.docket))!;
    expect((await source.propose(hl.action)).ok).toBe(true);

    const v = view();
    const st = stateOf(v);
    const f = readMoney(v)!;
    // the term loan: the engine's position, its owedNow and nextInstalment
    expect(f.loans.length).toBe(1);
    const loan = f.loans[0]!;
    const p = st.positions[loan.id]!;
    expect(loan.kind).toBe("termLoan");
    expect(loan.principal).toBe(p.principal);
    expect(loan.owed).toBe(owedNow(st, p));
    expect(loan.next?.cents).toBe(nextInstalment(st, p));
    expect(loan.principal).toBe((bl.action as { cents: number }).cents);
    // its schedule as contracted: the payments repay the balance
    const sched = loan.schedule;
    expect(sched.length).toBe((bl.action as { quarters: number }).quarters);
    expect(sched.reduce((a, r) => a + r.principal, 0)).toBe(loan.principal);
    expect(sched[sched.length - 1]!.balance).toBe(0);
    // the mortgage: the property desk's position and its claim
    const d = f.deeds.find((x) => x.sq === sq)!;
    expect(d.mortgaged).toBe(true);
    const mp = Object.values(st.positions).find((x) => x.kind === "mortgage" && x.collateral?.kind === "lot" && x.collateral.square === sq)!;
    expect(d.claim).toBe(positionClaim(st, mp));
    // the Harbourmaster's loan, his rate and due quarter
    expect(f.hm.loan).not.toBeNull();
    expect(f.hm.loan!.principal).toBe((hl.action as { cents: number }).cents);
    expect(f.hm.loan!.dueQuarter).toBe(st.clock.quarter + 1);
    // the totals add up from the parts
    expect(f.owed).toBe(loan.owed + d.claim + f.hm.loan!.owed);
    expect(f.debts).toBe(3);
    // payments contracted: the instalment, the mortgage interest, the Harbourmaster's date; nothing else
    expect(f.contracted.map((c) => c.what)).toEqual(expect.arrayContaining([expect.stringMatching(/Term loan/), expect.stringMatching(/Mortgage/), "The Harbourmaster"]));
    expect(f.contracted.length).toBe(3);
    // the repay line for each loan is on the Docket, and the pages show it
    expect(repayLines(v.docket, loan.id).length).toBeGreaterThan(0);
    const { html, lines } = pagesOf(v);
    expect(html).not.toMatch(FORBIDDEN);
    for (const l of lines) expect(v.docket).toContain(l);
    expect(lines.some((l) => l.action.type === "banking/repay")).toBe(true);
    expect(lines.some((l) => l.action.type === "property/redeem")).toBe(true);
    expect(lines.some((l) => l.action.type === "banking/hmBorrow")).toBe(true);
    expect(html).toContain(quarterLabel(st.clock.quarter + 1));
    // the bank's duplicate mortgage lines (greyed: "arranged at the property desk") never reach the pages
    expect(lines.some((l) => l.action.type === "banking/mortgage")).toBe(false);
    source.close();
  });

  it("follows the loan through a quarter's close: an instalment paid, the file updated", async () => {
    const { source, me, view } = await setUp("24680");
    const bl = first(borrowLines(view().docket))!;
    expect((await source.propose(bl.action)).ok).toBe(true);
    const q0 = stateOf(view()).clock.quarter;
    for (let g = 0; g < 600 && stateOf(view()).clock.quarter === q0 + 0 && stateOf(view()).status === "playing"; g++) {
      const a = botAction(view());
      if (a) await source.propose(a);
      else await new Promise((r) => setTimeout(r, 5));
    }
    for (let g = 0; g < 600 && (!view().waitingOn.includes(me) || view().answers.length); g++) {
      const a = botAction(view());
      if (a) await source.propose(a);
      else await new Promise((r) => setTimeout(r, 5));
    }
    const v = view();
    const st = stateOf(v);
    expect(st.clock.quarter).toBeGreaterThan(q0);
    const f = readMoney(v)!;
    const loan = f.loans.find((l) => l.kind === "termLoan");
    if (loan) {
      // the stub quarter has closed: the next row is a level instalment, its quarter this one
      expect(loan.stub).toBe(false);
      expect(loan.schedule[0]!.quarter).toBe(st.clock.quarter);
      expect(loan.next!.quarter).toBe(st.clock.quarter);
    }
    expect(f.credit.interestDueHistory.length).toBeGreaterThan(0);
    expect(f.credit.lastQuarterEndRating).not.toBeNull();
    const { html } = pagesOf(v);
    expect(html).not.toMatch(FORBIDDEN);
    source.close();
  });
});
