/**
 * Controls for the Court and for loans between players (found by the slice-B off-screen run of every banking and
 * contracts action):
 *   - "File a suit" (Chapter IV's sheet) writes a general claim, with no contract, that the Docket never offers but the
 *     engine takes (the rivals file them; the Court square's summons waives the fee); counsel and the claim are chosen;
 *     opened from a breach's Docket line it is pre-filled with that line;
 *   - a case letter's settlement and counter-claim take a written sum (the Docket's figure is the default);
 *   - a rescue offered to the player is answered on its letter; a rescue offered to a rival short of cash takes a
 *     written sum (the Docket's one line covers the deficit for every deed, which the 75–125% band often refuses);
 *   - a loan between players (a contract loan) is repaid from its card on the Loans page, with the Docket's line.
 */
import { describe, expect, it } from "vitest";
import { engine, makeConfig, type Action, type DocketItem, type GameState, type SeatId } from "@lien/engine";
import { filingCost } from "@lien/engine/src/modules/contracts/court";
import { readMoney } from "../src/screens/book-money/facts";
import { contractRepayLine, moneyPageHTML, type MoneyPageCtx } from "../src/screens/book-money/pages";
import { SUM_FIELD, caseLineWithSum, rescueLetterLines, suitLine, suitLines, sumKey } from "../src/screens/deals/suits";
import type { SeatView } from "../src/source/types";

const S0 = "s0" as SeatId;
const S1 = "s1" as SeatId;
function game(seed = 21): GameState {
  return engine.newGame({ ...makeConfig({ seatCount: 2, seed }), rulesVersion: 3 });
}
function view(st: GameState, seat: SeatId = S0): SeatView {
  return { seat, state: st, docket: engine.fullDocket(st, seat), version: 0, waitingOn: [], answers: [], post: null } as unknown as SeatView;
}
/** A seat's action, as its own turn (the turn handed to it for the action). */
function as(st: GameState, seat: SeatId, a: Action): GameState {
  const prev = st.turn.active;
  st.turn.active = seat;
  const r = engine.apply(st, a);
  r.state.turn.active = prev;
  return r.state;
}
const cases = (st: GameState) => Object.values((st.modules as unknown as { contracts: { cases: Record<string, Record<string, unknown>> } }).contracts.cases);
const name = (s: SeatId) => (s === S1 ? "Baron" : String(s));

describe("File a suit (Chapter IV's sheet)", () => {
  it("writes a general claim the Docket does not offer, with the counsel and claim chosen; the engine files it as written", () => {
    let st = game();
    const docket = engine.fullDocket(st, S0);
    expect(docket.some((d) => d.action.type === "contracts/fileSuit")).toBe(false); // no breach: the Docket offers no suit
    const line = suitLine(st, S0, { defendant: S1, grounds: null, claimCents: 20_000, counsel: "solicitor" }, docket, name)!;
    expect(line.action).toEqual({ type: "contracts/fileSuit", seat: S0, defendant: S1, contract: null, clause: null, claimCents: 20_000, counsel: "solicitor" });
    expect(line.cost).toBe(filingCost(st, { plaintiff: S0, defendant: S1, contract: null, clause: null, claimCents: 20_000, counsel: "solicitor" }, "ambiguous"));
    expect(line.available).not.toBe(false);
    const cash0 = st.ledger.cash[S0]!;
    st = engine.apply(st, line.action).state;
    const k = cases(st).find((x) => x.plaintiff === S0)!;
    expect(k).toMatchObject({ defendant: S1, contract: null, claimCents: 20_000, status: "open" });
    expect((k.counsel as { plaintiff: string }).plaintiff).toBe("solicitor");
    expect(cash0 - st.ledger.cash[S0]!).toBe(line.cost);
  });

  it("is pre-filled from a breach's Docket line (its contract, clause, claim and kind), and keeps that line's greyed reason", () => {
    const st = game();
    const base: DocketItem = {
      action: { type: "contracts/fileSuit", seat: S0, defendant: S1, contract: "C7", clause: "c1", claimCents: 30_000, counsel: "clerk" } as unknown as Action,
      label: "Sue s1 for breach of C7/c1 (ƒ300)",
      group: "Court",
      hint: "exact claim: summary judgment at quarter end; places a lien",
      available: false,
      reason: "filing costs ƒ150",
    };
    expect(suitLines([base], S1)).toEqual([base]);
    expect(suitLines([base], "s2" as SeatId)).toEqual([]);
    const same = suitLine(st, S0, { defendant: S1, grounds: "C7/c1", claimCents: 30_000, counsel: "clerk" }, [base], name)!;
    expect(same.action).toEqual(base.action);
    expect(same.available).toBe(false);
    expect(same.reason).toBe("filing costs ƒ150");
    expect(same.hint).toBe(base.hint);
    const silk = suitLine(st, S0, { defendant: S1, grounds: "C7/c1", claimCents: 30_000, counsel: "silk" }, [base], name)!;
    expect((silk.action as unknown as { counsel: string }).counsel).toBe("silk");
    expect(silk.cost).toBe(filingCost(st, { plaintiff: S0, defendant: S1, contract: "C7", clause: "c1", claimCents: 30_000, counsel: "silk" }, "exact"));
    expect(silk.available).not.toBe(false); // a written suit is judged by the engine's dry run on the sheet
  });
});

describe("a case letter's written sums", () => {
  it("carries the written settlement into the action, and the engine records that sum", () => {
    let st = game();
    st = engine.apply(st, { type: "contracts/fileSuit", seat: S0, defendant: S1, contract: null, clause: null, claimCents: 20_000, counsel: "clerk" } as Action).state;
    const k = cases(st)[0]!;
    const d = engine.fullDocket(st, S0).find((x) => x.action.type === "contracts/offerSettlement")!;
    expect(SUM_FIELD[d.action.type]).toBe("cents");
    expect(caseLineWithSum(d, undefined, undefined)).toBe(d);
    const w = caseLineWithSum(d, 4_000, undefined);
    expect((w.action as unknown as { cents: number }).cents).toBe(4_000);
    expect(w.label).toBe(`Offer to settle ${k.id} for ƒ40`);
    expect(w.available).toBe(true);
    const refused = caseLineWithSum(d, 4_000, "you cannot pay ƒ40");
    expect(refused).toMatchObject({ available: false, reason: "you cannot pay ƒ40" });
    st = engine.apply(st, w.action).state;
    const offers = (cases(st)[0]!.offers as Array<{ from: string; cents: number; status: string }>).filter((o) => o.from === S0);
    expect(offers).toEqual([expect.objectContaining({ cents: 4_000, status: "open" })]);
  });

  it("carries a written counter-claim", () => {
    let st = game();
    st = as(st, S1, { type: "contracts/fileSuit", seat: S1, defendant: S0, contract: null, clause: null, claimCents: 20_000, counsel: "clerk" } as Action);
    const d = engine.fullDocket(st, S0).find((x) => x.action.type === "contracts/counterSue")!;
    expect(SUM_FIELD[d.action.type]).toBe("claimCents");
    const w = caseLineWithSum(d, 15_000, "");
    st = engine.apply(st, w.action).state;
    expect(cases(st).some((x) => x.counterOf && x.claimCents === 15_000 && x.plaintiff === S0)).toBe(true);
  });
});

describe("a rescue offered to you, on its letter", () => {
  it("lists the Docket's Accept line for that offer (and only that offer)", () => {
    const acc = (offer: string): DocketItem => ({ action: { type: "banking/acceptRescue", seat: S0, offer } as unknown as Action, label: `Accept s1's rescue`, group: "Rescue" });
    const other: DocketItem = { action: { type: "banking/takeLoan", seat: S0, cents: 1, quarters: 4 } as unknown as Action, label: "Borrow", group: "Loans" };
    const ls = rescueLetterLines([other, acc("R1"), acc("R2")], "R2");
    expect(ls.map(([d, w]) => [(d.action as unknown as { offer: string }).offer, w])).toEqual([["R2", "Accept the rescue"]]);
  });
});

describe("a rescue's written sum, on a rival's shortfall letter", () => {
  it("replaces the Docket's sum (one written sum per rescued seat), and the engine takes a sum inside its band", () => {
    let st = game();
    // s1 short of cash, holding three deeds: the Docket's line offers the deficit (ƒ50) for all of them
    for (const sq of [31, 32, 34]) st.lots[sq]!.owner = S1;
    const d0 = st.ledger.cash[S1]! + 5_000;
    st.ledger.cash[S1]! -= d0;
    st.ledger.cash.EXCHEQUER! += d0;
    (st.modules as unknown as { banking: { shortfalls: Record<string, unknown> } }).banking.shortfalls[S1] = { sinceTurn: st.turn.turnNumber, cents: 5_000 };
    const d = engine.fullDocket(st, S0).find((x) => x.action.type === "banking/offerRescue")!;
    expect(d).toBeTruthy();
    expect((d.action as unknown as { cents: number }).cents).toBe(5_000);
    expect(d.available).toBe(false); // ƒ50 for three deeds is under the band: the engine's reason greys it
    expect(SUM_FIELD[d.action.type]).toBe("cents");
    expect(sumKey(d)).toBe("banking/offerRescue:s1");
    // the band's figure, from the engine's own reason ("… ƒX for ƒY": Y is what it takes)
    const m = /for ƒ([\d.]+)/.exec(d.reason ?? "")!;
    const value = Math.round(Number(m[1]) * 100);
    const w = caseLineWithSum(d, value, "");
    expect(w.available).toBe(true);
    expect((w.action as unknown as { cents: number }).cents).toBe(value);
    st = engine.apply(st, w.action).state;
    const offers = (st.modules as unknown as { banking: { rescueOffers: Array<{ rescuer: string; target: string; cents: number }> } }).banking.rescueOffers;
    expect(offers).toEqual([expect.objectContaining({ rescuer: S0, target: S1, cents: value })]);
  });
});

describe("a loan between players on the Loans page", () => {
  it("has its Repay key there (the Docket's contracts/repayLoan line), and the engine closes the loan with it", () => {
    let st = game();
    const draft = {
      title: "A loan",
      parties: [S1, S0],
      clauses: [{ id: "c1", trigger: { kind: "immediately" }, action: { kind: "loan", lender: S1, borrower: S0, principalCents: 50_000, rateBp: 800, termQuarters: 4, schedule: "annuity", collateral: [] }, penalty: null, repeat: false, governing: null }],
      collateral: [],
      registered: true,
      expiryQuarter: null,
      governing: "exact",
    };
    st = as(st, S1, { type: "contracts/propose", seat: S1, draft } as unknown as Action);
    const id = Object.keys((st.modules as unknown as { contracts: { contracts: Record<string, unknown> } }).contracts.contracts).pop()!;
    st = engine.apply(st, { type: "contracts/sign", seat: S0, contract: id } as Action).state;
    const c = (st.modules as unknown as { contracts: { contracts: Record<string, { clauseState: Record<string, { position: string }> }> } }).contracts.contracts[id]!;
    const pos = c.clauseState.c1!.position;
    expect(st.positions[pos]!.status).toBe("open");

    const v = view(st);
    const f = readMoney(v)!;
    expect(f.loans.some((l) => l.id === pos)).toBe(true);
    const line = contractRepayLine({ f, docket: v.docket }, pos)!;
    expect(line.action).toEqual({ type: "contracts/repayLoan", seat: S0, contract: id, clause: "c1" });
    const P: MoneyPageCtx = { f, docket: v.docket, lines: [], selLoan: null, selDeed: null, hmOpen: false };
    const html = moneyPageHTML("loans", "L", P);
    const k = P.lines.findIndex((d) => d.action.type === "contracts/repayLoan");
    expect(k).toBeGreaterThanOrEqual(0);
    expect(html).toContain(`data-mline="${k}" data-msheet="one"`);
    expect(html).toContain(`data-pos="${pos}"`);
    st = engine.apply(st, line.action).state;
    expect(st.positions[pos]!.status).not.toBe("open");
  });
});
