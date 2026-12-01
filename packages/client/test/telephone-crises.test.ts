/**
 * Rules edition 3 on the board and in the Post (docs/MAYORALTY.md §5.2–5.3): the telephone sheet and the crisis
 * cards, read from a real edition-3 engine view. Facts and terms only: the fixed rule chances print (35%, 25%, 15%,
 * the strikebreakers' 50%); a pass-odds figure never does; the exposure roll is never shown.
 */
import { describe, expect, it } from "vitest";
import { engine, makeConfig, WARDS, type Action, type GameState, type SeatId } from "@lien/engine";
import type { SeatView } from "../src/source/types";
import { callingAbout, hasTelephone, myCalls, phoneSheet, receiptLines } from "../src/screens/board/telephone-model";
import { answerOf, cardForEvent, crisisViews, postCards, termSentences } from "../src/screens/board/crises";
import { parsePhoneAttr, phoneAttr } from "../src/screens/board/telephone";
import { letterLine, letterRowsHTML, streetCrisis } from "../src/screens/board/crisis-card";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

function newGame(rulesVersion = 3, seed = 11): GameState {
  return engine.newGame({ ...makeConfig({ seatCount: 4, seed }), rulesVersion });
}

/** Play (rolling, declining offers) until `seat` is at its desk. */
function toDesk(s: GameState, seat: SeatId): GameState {
  for (let i = 0; i < 4000 && s.status === "playing"; i++) {
    if (s.turn.active === seat && s.turn.phase === "desk" && s.pending.length === 0) return s;
    let a: Action | null = null;
    if (s.pending.length > 0) {
      const p = s.pending[0]!;
      const cands = p.seats.flatMap((x) => engine.legalActions(s, x).filter((y) => y.type.startsWith(`${p.module}/`)));
      a = cands.find((x) => /decline|pass|refuse|skip/i.test(x.type)) ?? cands[0] ?? null;
    } else {
      const legal = engine.legalActions(s, s.turn.active);
      a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn") ?? null;
    }
    if (!a) throw new Error(`stuck in ${s.turn.phase}`);
    s = engine.apply(s, a).state;
  }
  throw new Error("never reached the desk");
}

/** Give `seat` every street of `ward` (its Ward Charter), with `level` built on each. */
function charter(s: GameState, seat: SeatId, ward: number, level = 0): GameState {
  const d = clone(s);
  for (const sq of WARDS[ward - 1]!.streets) {
    d.lots[sq]!.owner = seat;
    d.lots[sq]!.level = level as 0;
    d.lots[sq]!.buildSpend = level * WARDS[ward - 1]!.buildCost;
  }
  return d;
}

function viewOf(s: GameState, seat: SeatId): SeatView {
  return { seat, state: s, docket: engine.fullDocket(s, seat), answers: [], waitingOn: [s.turn.active], waitingFor: "turn", version: 1, post: { items: [], unread: 0 } } as unknown as SeatView;
}

const PCT = /(\d+)%/g;
/** A card as it prints: its words, its keys and their terms (not the raw Docket lines it was read from). */
const printed = (c: { answers: Array<{ key: string; terms: string[] }> }) => JSON.stringify({ ...c, answers: c.answers.map((a) => [a.key, a.terms]) });
/** Every percentage on the page is one of the fixed rule chances. */
function onlyFixedChances(text: string) {
  for (const m of text.matchAll(PCT)) expect(["15", "25", "35", "50", "30"]).toContain(m[1]);
  expect(text).not.toMatch(/odds|likely|probab|best|recommend/i);
}

describe("the telephone sheet (edition 3)", () => {
  const base = () => {
    let s = toDesk(newGame(), "s0");
    s = charter(s, "s1", 3, 1); // Old Market: a rival's charter, a Terrace on each street
    s = charter(s, "s0", 1, 0);
    return s;
  };

  it("opens on H. from a rival's built lot, pre-filled, with its terms, its cost and its fixed chance", () => {
    const v = viewOf(base(), "s0");
    expect(hasTelephone(v)).toBe(true);
    const sheet = phoneSheet(v, { square: 11 });
    expect(sheet.selected).toBe("arson");
    const h = sheet.calls.find((c) => c.tool === "arson")!;
    expect(h.ask).toBe("Ask for H.");
    expect(h.number).toBe("PH-0013");
    expect(h.target).toBe(11);
    expect(h.cost).toBe(20_000);
    expect(h.line).not.toBeNull();
    expect(h.reason).toBeNull();
    expect(h.terms.join(" ")).toMatch(/^Burn one level off .*Insurance pays the owner if his policy was in force before this quarter\.$/);
    expect(h.chance).toBe("Chance it comes out: 35%.");
    expect(h.consequence).toMatch(/^If it comes out: the Gazette names you at this quarter’s close, your scandal rises \(\+20\) and the Council opens an Investigation; if its second vote upholds it, the Gaol for 2 turns\.$/);
    expect(callingAbout(v, h)).toMatch(/, Old Market \(.* · Terrace\)$/);
    // the three calls, always: H., the Mission, the Chief
    expect(sheet.calls.map((c) => c.tool)).toEqual(["arson", "strike", "police"]);
    expect(sheet.calls.find((c) => c.tool === "strike")!.target).toBe(3); // the lot's ward, pre-filled
    expect(sheet.calls.find((c) => c.tool === "strike")!.chance).toBe("Chance it comes out: 25%.");
    expect(sheet.calls.find((c) => c.tool === "police")!.chance).toBe("Chance it comes out: 15%.");
    onlyFixedChances(JSON.stringify(sheet.calls.map((c) => [c.terms, c.chance, c.consequence, c.reason])));
  });

  it("opens on the Mission from a ward, on the Chief from the Scandal page, and greys a call with the engine's reason", () => {
    const v = viewOf(base(), "s0");
    expect(phoneSheet(v, { ward: 3 }).selected).toBe("strike");
    expect(phoneSheet(v, {}).selected).toBe("police");
    expect(phoneSheet(v, { tool: "police" }).selected).toBe("police");
    // your own lot: no Docket line, and the engine's reason
    const own = phoneSheet(v, { square: 1, tool: "arson" }).calls.find((c) => c.tool === "arson")!;
    expect(own.line).toBeNull();
    expect(own.reason).toBe("The lot is your own.");
    // your own ward: the Mission is refused in the engine's words
    const mine = phoneSheet(v, { ward: 1 }).calls.find((c) => c.tool === "strike")!;
    expect(mine.reason).toBe("The ward is under your own charter.");
  });

  it("places the call through its Docket line; the receipt states what was paid and where it is recorded, never the roll", () => {
    const s = base();
    const v = viewOf(s, "s0");
    const h = phoneSheet(v, { square: 11 }).calls[0]!;
    const r = engine.apply(s, h.line!.action);
    expect(r.state.ledger.cash.s0).toBe(s.ledger.cash.s0! - 20_000);
    const lines = receiptLines(v, h);
    expect(lines).toContain("Paid ƒ200, on your Day Book only.");
    expect(lines[0]).toMatch(/^Ask for H\. · PH-0013: a fire at /);
    expect(lines.join(" ")).not.toMatch(/expos|comes out|chance/i);
    // after the call, the same call is greyed with the engine's reason
    const after = phoneSheet(viewOf(r.state, "s0"), { square: 11 }).calls[0]!;
    expect(after.reason).toMatch(/one fire a quarter|already called/);
  });

  it("'Your calls': the player's own calls, from his acts, his Post or what the page saw; printed only from the public record", () => {
    const s = base();
    const line = viewOf(s, "s0").docket.find((d) => d.action.type === "politics/dark" && (d.action as unknown as { tool: string }).tool === "police")!;
    const after = engine.apply(s, line.action).state;
    const rows = myCalls(viewOf(after, "s0"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ who: "the Chief", what: "The police chief paid", cents: 15_000, printed: null });
    // a rival never sees it
    expect(myCalls(viewOf(after, "s1"))).toEqual([]);
    // a view with the secret acts stripped (a room): only what the page saw
    const stripped = clone(after);
    delete (stripped.modules.politics.race as { dark?: unknown }).dark;
    expect(myCalls(viewOf(stripped, "s0"))).toEqual([]);
    expect(myCalls(viewOf(stripped, "s0"), [{ tool: "police", target: null, quarter: after.clock.quarter, cents: 15_000 }])).toHaveLength(1);
    // the exposure roll is never read: an exposed call shows unprinted until the Gazette prints it
    const exposed = clone(after);
    exposed.modules.politics.race!.dark!.acts.at(-1)!.exposed = true;
    expect(myCalls(viewOf(exposed, "s0"))[0]!.printed).toBeNull();
    exposed.modules.politics.race!.exposed = [{ seat: "s0", tool: "police", target: null, quarter: after.clock.quarter, motion: null }];
    expect(myCalls(viewOf(exposed, "s0"))[0]!.printed).toMatch(/^Printed by the Gazette at the close of Q\d · Year \d$/);
  });

  it("the data-telephone attribute round-trips its context", () => {
    expect(parsePhoneAttr(phoneAttr({ tool: "arson", square: 12 }))).toEqual({ tool: "arson", square: 12 });
    expect(parsePhoneAttr(phoneAttr({ ward: 3 }))).toEqual({ ward: 3 });
    expect(parsePhoneAttr("tool=police")).toEqual({ tool: "police" });
    expect(parsePhoneAttr("tool=bomb;square=x")).toEqual({});
  });

  it("is not in an edition-2 game", () => {
    const v = viewOf(toDesk(newGame(2), "s0"), "s0");
    expect(hasTelephone(v)).toBe(false);
    expect(myCalls(v)).toEqual([]);
    expect(crisisViews(v)).toEqual([]);
  });
});

describe("crisis cards (edition 3)", () => {
  /** s0 holds Old Market's charter, built; its tenants are on strike. */
  const struck = () => {
    let s = toDesk(newGame(3, 41), "s0");
    s = charter(s, "s0", 3, 1);
    const rpq = s.clock.roundsPerQuarter;
    const start = (s.clock.quarter - 1) * rpq + 1;
    s.modules.events.strikes.push({ ward: 3, startedRound: start, untilRound: start + rpq + 1, untilTurn: null, cause: "tenants", strikebreakersTried: false } as never);
    return s;
  };

  it("a strike: at most three answers, each key beside its exact terms; the deadline; 'Let it run'", () => {
    const v = viewOf(struck(), "s0");
    const card = crisisViews(v).find((c) => c.kind === "strike")!;
    expect(card.title).toBe("Tenants’ strike in Old Market");
    expect(card.eyebrow).toBe("Ward III · Old Market");
    expect(card.answers.length).toBeGreaterThan(0);
    expect(card.answers.length).toBeLessThanOrEqual(3);
    const concede = card.answers.find((a) => a.line.action.type === "events/concedeStrike")!;
    expect(concede.key).toBe("Concede");
    expect(concede.terms).toEqual(["Rent policy Benevolent for 4 quarters.", "Strike ends.", "Reputation +2."]);
    const breakers = card.answers.find((a) => a.line.action.type === "events/hireStrikebreakers")!;
    expect(breakers.key).toBe("Hire strikebreakers · ƒ150");
    expect(breakers.terms).toEqual(["Chance the strike ends: 50%.", "Scandal +5, mood −3."]);
    expect(card.deadline).toMatch(/^Before the Council sits at the close of Q\d · Year \d$/);
    expect(card.close).toBe("Let it run");
    onlyFixedChances(printed(card));
    // it sits on the strike's marker in its ward
    expect(cardForEvent([card], { type: "strike", sq: 13, ward: 2 })?.id).toBe(card.id);
    expect(cardForEvent([card], { type: "strike", sq: 6, ward: 1 })).toBeNull();
    // a rival with nothing in the ward has no card
    expect(crisisViews(viewOf(struck(), "s2")).some((c) => c.kind === "strike")).toBe(false);
  });

  it("the street card's rows carry the keys sta-0…; a letter's rows draw the Post's own keys", () => {
    const v = viewOf(struck(), "s0");
    const card = crisisViews(v).find((c) => c.kind === "strike")!;
    const sc = streetCrisis(card);
    expect(sc.close).toBe("Let it run");
    expect(sc.lines.map((l) => l.label)).toEqual(card.answers.map((a) => a.key));
    expect(sc.lines.every((l) => l.cost === undefined)).toBe(true);
    expect(sc.html).toContain('id="sta-0"');
    expect(sc.html).toContain("Chance the strike ends: 50%.");
    const html = letterRowsHTML(card, (a, n) => `<button data-n="${n}">${a.key}</button>`);
    expect(html).toContain("<button data-n=\"0\">");
    expect(html).toContain("Rent policy Benevolent for 4 quarters.");
  });

  it("the council's automatic motion: 'Adopt · ƒ50' with its terms (the fee is in the key)", () => {
    let s = struck();
    s = clone(s);
    s.modules.politics.agenda.push({ id: "mX", spec: { kind: "rentControl", ward: 3 } as never, sponsor: null, bidCents: 0, tabledQuarter: s.clock.quarter, tabledTurn: -1, seq: 999, stances: {}, bribes: [], editorial: 0, editorialBy: null, auto: "strike" } as never);
    const v = viewOf(s, "s1");
    const line = v.docket.find((d) => d.action.type === "politics/adopt")!;
    const a = answerOf(v, line);
    expect(a.key).toBe("Adopt · ƒ50");
    expect(a.terms).toEqual(["You become its sponsor.", "If it carries, Populist councillors +5 toward you."]);
    // the card names the motion; with it tabled the strike card has no deadline, and closes with "Let it run"
    const card = crisisViews(viewOf(s, "s0")).find((c) => c.kind === "strike")!;
    expect(card.answers.some((x) => x.key === "Adopt · ƒ50")).toBe(true);
    expect(card.close).toBe("Let it run");
  });

  it("the Post files every card off the player's turn, and on it only the cards the board cannot show", () => {
    const s = struck();
    const mine = viewOf(s, "s0");
    const card = crisisViews(mine).find((c) => c.kind === "strike")!;
    expect(postCards(mine, new Set()).map((c) => c.id)).toContain(card.id);
    expect(postCards(mine, new Set([card.id])).map((c) => c.id)).not.toContain(card.id);
    // off-turn: in the Post even while the board shows it
    const later = clone(s);
    later.turn.active = "s1";
    expect(postCards(viewOf(later, "s0"), new Set([card.id])).map((c) => c.id)).toContain(card.id);
  });

  it("an Investigation offers the Chief as a telephone key (it opens the sheet, it does not send)", () => {
    let s = toDesk(newGame(3, 8), "s0");
    s = clone(s);
    s.modules.politics.agenda.push({ id: "mI", spec: { kind: "investigation", target: "s0", stage: 1 } as never, sponsor: "s1", bidCents: 5000, tabledQuarter: s.clock.quarter, tabledTurn: 1, seq: 998, stances: {}, bribes: [], editorial: 0, editorialBy: null } as never);
    const v = viewOf(s, "s0");
    const card = crisisViews(v).find((c) => c.kind === "investigation")!;
    expect(card.title).toBe("An Investigation into your affairs");
    const phone = card.answers.find((a) => a.phone)!;
    expect(phone.phone).toEqual({ tool: "police", target: null });
    expect(phone.key).toBe("Ask for the Chief · ƒ150");
    expect(phone.terms).toContain("Chance it comes out: 15%.");
    expect(letterRowsHTML(card, () => "<b>x</b>")).toContain('data-telephone="tool=police"');
    onlyFixedChances(printed(card));
  });

  it("a Motion of No Confidence and a naming in the Gazette open cards from public facts", () => {
    let s = toDesk(newGame(3, 8), "s0");
    s = clone(s);
    s.modules.politics.agenda.push({ id: "mN", spec: { kind: "noConfidence" } as never, sponsor: "s1", bidCents: 15000, tabledQuarter: s.clock.quarter, tabledTurn: 1, seq: 997, stances: {}, bribes: [], editorial: 0, editorialBy: null } as never);
    s.modules.politics.race!.exposed = [{ seat: "s0", tool: "strike", target: 3, quarter: s.clock.quarter, motion: "mI" }];
    const cards = crisisViews(viewOf(s, "s0"));
    const nc = cards.find((c) => c.kind === "noConfidence")!;
    expect(nc.title).toMatch(/^Motion of No Confidence in /);
    expect(nc.facts.join(" ")).toMatch(/7 votes of 13 to win/);
    expect(nc.answers.length).toBeLessThanOrEqual(3);
    expect(nc.answers.every((a) => a.line.action.type === "politics/stance")).toBe(true);
    expect(nc.close).toBe("Let it run");
    onlyFixedChances(printed(nc));
    // a letter registers each answer with its terms for a hint, never the Docket's pass-odds figure
    for (const a of nc.answers) expect(letterLine(a).hint ?? "").not.toMatch(/odds|%/);
    const named = cards.find((c) => c.kind === "exposure")!;
    expect(named.title).toBe("Named in the Gazette");
    expect(named.facts[0]).toMatch(/^The Gazette named you for stirring the tenants of Old Market \(Q\d · Year \d\): scandal \+10, and an Investigation\.$/);
    // A printing that tabled no Investigation (one had just closed) says only what happened.
    s.modules.politics.race!.exposed = [{ seat: "s0", tool: "strike", target: 3, quarter: s.clock.quarter, motion: null }];
    const bare = crisisViews(viewOf(s, "s0")).find((c) => c.kind === "exposure")!;
    expect(bare.facts[0]).toMatch(/^The Gazette named you for stirring the tenants of Old Market \(Q\d · Year \d\): scandal \+10\.$/);
  });

  it("term sentences drop a pass-odds forecast and keep a fixed rule chance", () => {
    expect(termSentences("Pass odds now 41%; your pull with each councillor adds stance × disposition / 20")).toEqual([]);
    expect(termSentences("50% chance the strike ends; scandal +5, mood −3")).toEqual(["Chance the strike ends: 50%.", "Scandal +5, mood −3."]);
  });
});
