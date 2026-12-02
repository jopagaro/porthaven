/**
 * The deal sheet under rules edition 3 (found by the off-screen deal-sheet run, playthrough/deals.js):
 *   - the gift tax the sheet shows is the engine's whole-deal tax (edition 3 taxes the whole deal, not each share line),
 *     and it is what the engine charges when the deal is signed;
 *   - bonds and loan notes can be laid across (edition 3's "selling on" at the Notary: transfer_bonds, transfer_note).
 */
import { describe, expect, it } from "vitest";
import { engine, makeConfig, type Action, type GameState, type SeatId } from "@lien/engine";
import { wholeDealTax } from "@lien/engine/src/modules/contracts/edition3";
import { blankSheet, preview, sheetFrom, toDraft } from "../src/screens/deals/draft";
import { holdingsOf } from "../src/screens/deals/model";
import type { SeatView } from "../src/source/types";

function game(seed = 11): GameState {
  return engine.newGame({ ...makeConfig({ seatCount: 2, seed }), rulesVersion: 3 });
}
function view(st: GameState, seat: SeatId = "s0"): SeatView {
  return { seat, state: st, docket: engine.fullDocket(st, seat), version: 0, waitingOn: [], answers: [], post: null } as unknown as SeatView;
}

describe("the deal sheet's gift tax (edition 3)", () => {
  it("shows the whole-deal tax on a lopsided deal, paid by the favoured party, and the engine charges that at signing", () => {
    let st = game();
    const sh = blankSheet("s0" as SeatId, "s1" as SeatId);
    sh.give.push({ k: "cash", cents: 40000 });
    const P = preview(view(st), sh);
    expect(P.issue).toBeNull();
    expect(P.giftTax).toEqual([{ row: "deal", cents: 20000, payer: "s1" }]);
    expect(wholeDealTax(st, P.draft)).toEqual({ s1: 20000 });

    st = engine.apply(st, { type: "contracts/propose", seat: "s0", draft: P.draft } as Action).state;
    const id = Object.keys(st.modules.contracts.contracts).pop()!;
    const r = engine.apply(st, { type: "contracts/sign", seat: "s1", contract: id } as Action);
    const tax = r.events.filter((e) => e.type === "contracts/giftTax");
    expect(tax.map((e) => [(e as { payer: string }).payer, (e as { cents: number }).cents])).toEqual([["s1", 20000]]);
  });

  it("shows no gift tax on a fair deal", () => {
    const st = game();
    const sh = blankSheet("s0" as SeatId, "s1" as SeatId);
    sh.give.push({ k: "cash", cents: 10000 });
    sh.get.push({ k: "cash", cents: 9000 });
    expect(preview(view(st), sh).giftTax).toEqual([]);
  });
});

describe("bonds and loan notes on the deal sheet (edition 3)", () => {
  it("lists a loan note the seat holds as creditor, and none of the Bank's", () => {
    const st = game();
    (st.positions as Record<string, unknown>).P9 = { id: "P9", module: "banking", status: "open", creditor: "s0", debtor: "s1", principal: 30000, terms: {} };
    (st.positions as Record<string, unknown>).P10 = { id: "P10", module: "banking", status: "open", creditor: "MBP", debtor: "s0", principal: 30000, terms: {} };
    // (a hand-made position: the view is read without the Docket, which would quote the made-up loan)
    const bare = (seat: SeatId) => ({ ...view(game(), seat), state: st }) as unknown as SeatView;
    const notes = holdingsOf(bare("s0" as SeatId), "s0" as SeatId).notes;
    expect(notes.map((n) => [n.position, n.debtor])).toEqual([["P9", "s1"]]);
    expect(holdingsOf(bare("s1" as SeatId), "s1" as SeatId).notes).toEqual([]);
  });

  it("puts bonds and a note on the table as the engine's transfer clauses, and reads them back from an offer", () => {
    const sh = blankSheet("s0" as SeatId, "s1" as SeatId);
    sh.give.push({ k: "bonds", bond: "B1", units: 3, price: 9500 });
    sh.give.push({ k: "note", position: "P9", price: 25000 });
    sh.get.push({ k: "cash", cents: 50000 });
    const d = toDraft(sh).draft;
    expect(d.clauses.map((c) => c.action)).toEqual([
      { kind: "transfer_bonds", from: "s0", to: "s1", bond: "B1", units: 3, priceCents: 9500 },
      { kind: "transfer_note", from: "s0", to: "s1", position: "P9", priceCents: 25000 },
      { kind: "pay", from: "s1", to: "s0", cents: 50000 },
    ]);
    const back = sheetFrom({ id: "CT1", draft: d, proposer: "s1", status: "offered" } as never, "s0" as SeatId);
    expect(back.give).toEqual(sh.give);
    expect(back.get).toEqual(sh.get);
    expect(back.terms).toEqual([]);
  });
});
