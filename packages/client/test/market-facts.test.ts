/**
 * The Market's facts (src/screens/market/facts.ts): what the view states, and the order slip's quote, which must be the
 * engine's own price for the quantity (the very figure the Docket line costs and the fill posts).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SQUARE_BOURSE, fullDocket, startGame, type DocketItem, type GameState } from "@lien/engine";
import { linesFor, qtyOf, readMarket, sellableOf, slipQuote, templateLine } from "../src/screens/market/facts";
import type { SeatView } from "../src/source/types";
import { collect, localSource, soloSpec } from "./helpers";

const st = (v: SeatView) => v.state as unknown as GameState;

describe("the Market's facts", () => {
  it("reads a fresh game: eight quotes, the seat's cash, nothing held", async () => {
    const { source } = localSource();
    await source.start(soloSpec("24680"));
    const v = source.view!;
    const f = readMarket(v)!;
    source.close();
    expect(f.quotes.length).toBe(st(v).modules.bourse.order.length);
    expect(f.cash).toBe(st(v).ledger.cash[v.seat!]);
    expect(f.quotes.every((q) => q.held === 0 && q.mid > 0 && q.outstanding > 0)).toBe(true);
    expect(f.sharesAtQuote).toBe(0);
    expect(f.margin).toEqual([]);
    expect(f.shorts).toEqual([]);
    expect(f.floor).toBe(false);
  });

  it("prices the slip exactly as the engine's Docket line does", async () => {
    const { source } = localSource();
    await source.start(soloSpec("24680"));
    const v = source.view!;
    let checked = 0;
    for (const d of v.docket.filter((x) => x.action.type === "bourse/buy" && !(x.action as { borrow?: number }).borrow && x.available !== false)) {
      const a = d.action as unknown as { ticker: string; qty: number };
      const q = slipQuote(st(v), v.seat!, a.ticker, 1, a.qty)!;
      expect(-q.cash).toBe(d.cost);
      checked++;
    }
    source.close();
    expect(checked).toBeGreaterThan(0);
  });

  it("sends a slip (the Docket line with the player's quantity) and the fill matches the quote", async () => {
    const { source } = localSource();
    await source.start(soloSpec("24680"));
    const batches = collect(source);
    const v = source.view!;
    const seat = v.seat!;
    const tpl = templateLine(v.docket, "PTC", 1)!;
    expect(tpl).toBeTruthy();
    const qty = 7; // not a quantity the Docket offers: the slip sets it
    expect(linesFor(v.docket, "PTC", "buy").map(qtyOf)).not.toContain(qty);
    const q = slipQuote(st(v), seat, "PTC", 1, qty)!;
    const r = await source.propose({ ...(tpl.action as object), qty } as DocketItem["action"]);
    expect(r.ok).toBe(true);
    const v2 = source.view!;
    const trade = batches.flatMap((b) => b.events).find((e) => e.type === "bourse/trade") as unknown as { qty: number; notional: number; commission: number };
    expect(trade.qty).toBe(qty);
    expect(trade.notional).toBe(q.notional);
    expect(trade.commission).toBe(q.commission);
    const f2 = readMarket(v2)!;
    expect(f2.quotes.find((x) => x.ticker === "PTC")!.held).toBe(qty);
    expect(f2.cash).toBe(st(v).ledger.cash[seat]! + q.cash);
    expect(f2.quotes.find((x) => x.ticker === "PTC")!.paid).toBe(q.notional + q.commission);
    // selling: the most the Docket offers in one line is what you hold
    expect(sellableOf(v2.docket, "PTC")).toBe(qty);
    // the Merchant Bank's margin line against the shares now held is a "margin" line of the ticker
    const bankMargin = linesFor(v2.docket, "PTC", "margin").filter((d) => d.action.type === "banking/marginBorrow");
    if (v2.docket.some((d) => d.action.type === "banking/marginBorrow")) expect(bankMargin.length).toBeGreaterThan(0);
    // a refusal carries the engine's reason
    const bad = await source.propose({ ...(tpl.action as object), qty: 100000 } as DocketItem["action"]);
    expect(bad.ok).toBe(false);
    source.close();
  });

  it("reports the floor privilege as the engine does: no commission on the Bourse square", async () => {
    const { source } = localSource();
    await source.start(soloSpec("24680"));
    const v = source.view!;
    source.close();
    const s = structuredClone(st(v)) as GameState;
    const me = s.seats.find((x) => x.id === v.seat)!;
    me.position = SQUARE_BOURSE;
    s.turn.active = me.id;
    s.turn.rolled = true;
    s.turn.phase = "resolve";
    const fv = { ...v, state: s as unknown as SeatView["state"] };
    expect(readMarket(fv)!.floor).toBe(true);
    const q = slipQuote(s, me.id, "PTC", 1, 10)!;
    expect(q.floor).toBe(true);
    expect(q.commission).toBe(0);
  });

  it("keeps the slip live on another player's turn (the engine's off-turn lines)", () => {
    // edition 2: share orders go through off-turn (edition 3 keeps them to the seat's own turn)
    const s = structuredClone(startGame({ ...soloSpec("24680").config, rulesVersion: 2 }).state) as GameState;
    s.turn.active = s.seats[1]!.id;
    const docket = fullDocket(s, s.seats[0]!.id);
    const buy = templateLine(docket, "PTC", 1);
    expect(buy?.available).not.toBe(false);
    const own = docket.filter((d) => d.action.type === "bourse/issueBond" || d.action.type === "bourse/rumour");
    expect(own.every((d) => d.available === false)).toBe(true);
  });

  it("states facts only: no forecasts, odds, yields or fair values on the Market's pages", () => {
    const dir = join(__dirname, "../src/screens/market");
    for (const file of ["chapter.ts", "terminal.ts"]) {
      const src = readFileSync(join(dir, file), "utf8")
        .split("\n")
        .filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)) // comments may name what was left out
        .join("\n");
      for (const banned of [/probably/i, /likely/i, /fair value/i, /\bP\/E\b/, /\bodds\b/i, /to pass/i, /expected/i, /forecast/i, /coming later/i, /not built/i, /\bunlock/i, /\blocked\b/i]) expect(src, `${file} ${banned}`).not.toMatch(banned);
    }
  });
});
