/**
 * The typewriter on the deal sheet: a Notary draft laid out on the real sheet (sheetFromDraft, every clause kind), the
 * strip's states drawn from mocked Notary answers, the transport chosen for each kind of game, and no advice in any
 * of it. The Notary is never called: every answer here is made up in the shape the server sends.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SeatId } from "@lien/engine";
import type { Clause, ContractDraft } from "@lien/engine/src/modules/contracts/dsl";
import type { NotaryDraftedMsg, NotaryOpinionMsg } from "@lien/server/browser";
import { localSource } from "./helpers";
import desk from "../src/screens/deals/fixtures/desk.json";
import type { LocalSaveFile, SeatView } from "../src/source/types";
import { tableOf, type Table } from "../src/screens/deals/model";
import { preview, sheetFromDraft, toDraft } from "../src/screens/deals/draft";
import { NOT_SET_UP, notaryFor } from "../src/screens/deals/notary";
import { blankTw, CHANGE_AS_USUAL, draftOutcome, opinionBox, READ_OVER_FOOT, READ_OVER_TITLE, stripHTML, TW_CAPTION, TW_LABEL, type TwState } from "../src/screens/deals/typewriter";

const ME: SeatId = "s0";
const BARON: SeatId = "s1";

const cl = (id: string, action: Clause["action"], extra: Partial<Clause> = {}): Clause => ({ id, trigger: { kind: "immediately" }, action, penalty: null, repeat: false, governing: null, ...extra });
const contract = (clauses: Clause[], extra: Partial<ContractDraft> = {}): ContractDraft => ({
  title: "A deal",
  parties: [ME, BARON],
  clauses,
  collateral: [],
  registered: true,
  expiryQuarter: null,
  governing: "exact",
  ...extra,
});
/** A draft's clauses without their ids, in a stable order (toDraft numbers and orders them its own way). */
const shape = (d: ContractDraft) => d.clauses.map(({ id: _id, ...c }) => JSON.stringify(c)).sort();

const drafted = (d: ContractDraft | null, extra: Partial<NotaryDraftedMsg> = {}): NotaryDraftedMsg => ({
  t: "notary/drafted",
  requestId: "r",
  outcome: "drafted",
  draft: d,
  problems: [],
  assumptions: [],
  questions: [],
  unsupported: [],
  atSigning: [],
  engineReview: [],
  notes: [],
  source: "notary",
  ...extra,
});

describe("sheetFromDraft: a Notary draft on the real sheet", () => {
  it("puts what changes hands on signing in the trays, each on its giver's side", () => {
    const d = contract([
      cl("c1", { kind: "pay", from: ME, to: BARON, cents: 50_000 }),
      cl("c2", { kind: "transfer_deed", from: BARON, to: ME, square: 1 }),
      cl("c3", { kind: "transfer_shares", from: ME, to: BARON, ticker: "FSI", qty: 5, priceCents: 1_250 }),
      cl("c4", { kind: "pay", from: BARON, to: ME, cents: 2_000 }),
      cl("c5", { kind: "transfer_deed", from: ME, to: BARON, square: 3 }),
    ]);
    const sh = sheetFromDraft(d, ME);
    expect(sh.me).toBe(ME);
    expect(sh.other).toBe(BARON);
    expect(sh.give).toEqual([{ k: "cash", cents: 50_000 }, { k: "shares", ticker: "FSI", qty: 5, price: 1_250 }, { k: "deed", sq: 3 }]);
    expect(sh.get).toEqual([{ k: "deed", sq: 1 }, { k: "cash", cents: 2_000 }]);
    expect(sh.terms).toEqual([]);
    expect(shape(toDraft(sh).draft)).toEqual(shape(d));
  });

  it("reads the other party from the draft, from either side", () => {
    const d = contract([cl("c1", { kind: "pay", from: "s2", to: ME, cents: 10_000 })], { parties: ["s2", ME] });
    const sh = sheetFromDraft(d, ME);
    expect(sh.other).toBe("s2");
    expect(sh.get).toEqual([{ k: "cash", cents: 10_000 }]);
  });

  it("makes later payments, rent shares and waivers, restrictions and votes into the sheet's own terms", () => {
    const d = contract([
      cl("c1", { kind: "pay", from: BARON, to: ME, cents: 15_000 }, { trigger: { kind: "at_quarter", n: 6 } }),
      cl("c2", { kind: "pay", from: ME, to: BARON, cents: 5_000 }, { trigger: { kind: "every_quarter", from: 4, to: 7 } }),
      cl("c3", { kind: "rent_share", owner: ME, beneficiary: BARON, square: 21, bp: 5_000 }),
      cl("c4", { kind: "rent_waiver", owner: BARON, beneficiary: ME, square: 1 }),
      cl("c5", { kind: "restrict", party: BARON, beneficiary: ME, what: "no_build", target: { kind: "ward", ward: 2 } }),
      cl("c6", { kind: "restrict", party: BARON, beneficiary: ME, what: "no_sell", target: { kind: "square", square: 6 } }),
      cl("c7", { kind: "restrict", party: ME, beneficiary: BARON, what: "no_bid", target: { kind: "ticker", ticker: "FSI" } }),
      cl("c8", { kind: "vote_with", party: BARON, other: ME, items: "all" }),
    ]);
    const sh = sheetFromDraft(d, ME);
    expect(sh.give).toEqual([]);
    expect(sh.get).toEqual([]);
    expect(sh.terms.map((t) => t.k)).toEqual(["pay", "pay", "rent_share", "rent_waiver", "restrict", "restrict", "restrict", "vote_with"]);
    expect(sh.terms[0]).toEqual({ k: "pay", from: BARON, to: ME, cents: 15_000, when: "at", n: 6, to_n: 6 });
    expect(sh.terms[1]).toEqual({ k: "pay", from: ME, to: BARON, cents: 5_000, when: "every", n: 4, to_n: 7 });
    expect(sh.terms[4]).toMatchObject({ k: "restrict", on: "ward", ward: 2 });
    expect(sh.terms[5]).toMatchObject({ k: "restrict", on: "square", square: 6 });
    expect(sh.terms[6]).toMatchObject({ k: "restrict", on: "ticker", ticker: "FSI" });
    expect(shape(toDraft(sh).draft)).toEqual(shape(d));
  });

  it("makes a loan secured by the borrower's pledge a loan term with its security, and toDraft writes it back the same", () => {
    const d = contract(
      [cl("c1", { kind: "loan", lender: ME, borrower: BARON, principalCents: 50_000, rateBp: 800, termQuarters: 4, schedule: "annuity", collateral: [0] })],
      { collateral: [{ party: BARON, asset: { kind: "shares", ticker: "FSI", qty: 20 } }] },
    );
    const sh = sheetFromDraft(d, ME);
    expect(sh.terms).toEqual([{ k: "loan", lender: ME, borrower: BARON, principal: 50_000, rateBp: 800, term: 4, schedule: "annuity" }]);
    expect(sh.pledges).toEqual([{ party: BARON, asset: { kind: "shares", ticker: "FSI", qty: 20 } }]);
    const back = toDraft(sh).draft;
    expect(shape(back)).toEqual(shape(d));
    expect(back.collateral).toEqual(d.collateral);
  });

  it("keeps a payment whose forfeit is the payer's pledges as a tray item (the sheet writes the same forfeit)", () => {
    const d = contract([cl("c1", { kind: "pay", from: BARON, to: ME, cents: 30_000 }, { trigger: { kind: "at_quarter", n: 5 }, penalty: { kind: "forfeit", collateral: [0] } })], {
      collateral: [{ party: BARON, asset: { kind: "deed", square: 1 } }],
    });
    const sh = sheetFromDraft(d, ME);
    expect(sh.terms).toEqual([{ k: "pay", from: BARON, to: ME, cents: 30_000, when: "at", n: 5, to_n: 5 }]);
    expect(shape(toDraft(sh).draft)).toEqual(shape(d));
  });

  it("keeps any clause the sheet's controls cannot write exactly as drafted, unchanged", () => {
    const odd: Clause[] = [
      cl("c1", { kind: "option", holder: ME, writer: BARON, ticker: "FSI", qty: 10, strikeCents: 2_000, expiryQuarter: 8, right: "call", settlement: "physical", exercise: "european", premiumCents: 500 }),
      cl("c2", { kind: "gentleman", party: BARON, text: "keep the harbour lamps lit" } as Clause["action"]),
      cl("c3", { kind: "pay", from: BARON, to: ME, cents: 10_000 }, { penalty: { kind: "liquidated_damages", cents: 5_000 } }),
      cl("c4", { kind: "pay", from: BARON, to: ME, cents: 7_500 }, { trigger: { kind: "on_land", party: BARON, square: 1 }, repeat: true }),
      cl("c5", { kind: "vote_with", party: BARON, other: ME, items: "support" }),
      cl("c6", { kind: "restrict", party: BARON, beneficiary: ME, what: "no_build", target: { kind: "any" } }),
      cl("c7", { kind: "rent_share", owner: ME, beneficiary: BARON, square: 21, bp: 2_500 }, { governing: "ambiguous" }),
      // pledged by the payer, but with no forfeit written: the sheet would add one, so it stays as drafted
      cl("c8", { kind: "transfer_deed", from: BARON, to: ME, square: 1 }),
    ];
    const d = contract(odd, { collateral: [{ party: BARON, asset: { kind: "shares", ticker: "FSI", qty: 5 } }] });
    const sh = sheetFromDraft(d, ME);
    expect(sh.give).toEqual([]);
    expect(sh.get).toEqual([]);
    expect(sh.terms.every((t) => t.k === "raw")).toBe(true);
    expect(sh.terms).toHaveLength(odd.length);
    const back = toDraft(sh).draft;
    expect(shape(back)).toEqual(shape(d)); // nothing added: no forfeit on the deed, no rewrite of any clause
    // the sheet's copy is its own: editing the draft afterwards does not change it
    (d.clauses[0]!.action as { qty: number }).qty = 99;
    expect(JSON.stringify(sh.terms[0])).not.toContain('"qty":99');
  });

  it("keeps the contract's title, registration, expiry and governing", () => {
    const d = contract([cl("c1", { kind: "pay", from: ME, to: BARON, cents: 100 })], { title: "Sale of nothing", registered: false, expiryQuarter: 9, governing: "ambiguous" });
    const sh = sheetFromDraft(d, ME);
    expect(sh).toMatchObject({ title: "Sale of nothing", registered: false, expiry: 9, governing: "ambiguous", counter: null });
    expect(toDraft(sh).draft).toMatchObject({ title: "Sale of nothing", registered: false, expiryQuarter: 9, governing: "ambiguous" });
  });
});

describe("the strip, drawn from the Notary's answers", () => {
  let v: SeatView;
  let T: Table;
  let close: () => void;
  beforeAll(async () => {
    const { source } = localSource();
    await source.load(desk as unknown as LocalSaveFile);
    v = source.view!;
    T = tableOf(v);
    close = () => source.close();
  });
  afterAll(() => close());

  const FORBIDDEN = /probably|likely|you should|best |recommend|expected return|yield|forecast|chance to|odds|coming later|not built yet|locked|unlock|good deal|fair price|worth/i;
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/g, " ");
  const shown: string[] = [];
  const strip = (tw: TwState) => {
    const h = stripHTML(tw);
    shown.push(h);
    return h;
  };

  it("opens with the label, the caption, the paper and Draft it (greyed until there are words)", () => {
    const h = strip(blankTw());
    expect(h).toContain(TW_LABEL);
    expect(h).toContain(TW_CAPTION);
    expect(h).toMatch(/<textarea[^>]+id="ntText"[^>]+maxlength="1200"/);
    expect(h).toMatch(/id="ntDraft"[^>]*aria-disabled="true"[^>]*data-tag-why="Type the deal first\."/);
    const typed = strip({ ...blankTw(), text: "Lend the Baron ƒ500 at 8% a year over 4 quarters" });
    expect(typed).toMatch(/id="ntDraft" data-sound="none">Draft it</);
    expect(typed).toContain("Lend the Baron ƒ500 at 8% a year over 4 quarters</textarea>");
  });

  it("drafting: says so, greys Draft it, shows no box", () => {
    const h = strip({ ...blankTw(), text: "Lend the Baron ƒ500", busy: "draft", box: null });
    expect(h).toContain("The Notary is drafting…");
    expect(h).toMatch(/id="ntDraft"[^>]*aria-disabled="true"/);
    expect(h).not.toContain("ntNotes");
  });

  it("drafted: the sheet is filled, and the box lists each clause, the assumptions, what was not drafted, the audit", () => {
    const d = contract([cl("c1", { kind: "loan", lender: ME, borrower: BARON, principalCents: 50_000, rateBp: 800, termQuarters: 4, schedule: "annuity", collateral: [] })]);
    const out = draftOutcome(
      drafted(d, { assumptions: ["equal quarterly instalments, the first at the close of Q2 · Year 1"], unsupported: ["“first refusal on his next deed”: the Bureau has no such clause"], notes: ["You said ƒ600; the contract carries no sum of ƒ600."] }),
      T,
      ME,
      NOT_SET_UP,
    );
    expect(out.kind).toBe("sheet");
    if (out.kind !== "sheet") return;
    expect(out.draft).toEqual(d);
    expect(out.box.title).toBe("What the Notary put on the sheet");
    expect(out.box.items[0]).toMatch(/^<b>Clause I, a loan:<\/b> you lend Baron Ashgrove ƒ500 at 8% a year over 4 quarters/);
    expect(out.box.items[1]).toBe("<b>Assumed:</b> Equal quarterly instalments, the first at the close of Q2 · Year 1.");
    expect(out.box.items[2]).toMatch(/^<b>Not drafted:<\/b> “first refusal on his next deed”/);
    expect(out.box.items[3]).toBe("You said ƒ600; the contract carries no sum of ƒ600.");
    expect(out.box.foot).toBe(CHANGE_AS_USUAL);
    const h = strip({ ...blankTw(), text: "Lend the Baron ƒ500 …", drafted: "Lend the Baron ƒ500 …", mode: "compact", box: out.box });
    expect(h).toContain('class="nt-tw is-compact"');
    expect(h).toContain("DRAFTED");
    expect(h).toMatch(/id="ntRead" data-sound="none">Read it over</);
    expect(h).toMatch(/id="ntAgain"[^>]*>Type again</);
    expect(h).not.toContain("<textarea");
    // the sheet it makes is one the engine accepts as it stands
    const sh = sheetFromDraft(out.draft, ME);
    expect(preview(v, sh).issues).toEqual([]);
  });

  it("a question back: the questions, nothing on the sheet", () => {
    const out = draftOutcome(drafted(null, { outcome: "needs_clarification", questions: ["Which deed? You hold no deed on Wharf Row.", "At what price? Name a sum in florins; the Notary does not set prices."] }), T, ME, NOT_SET_UP);
    expect(out.kind).toBe("box");
    expect(out.box).toMatchObject({ kind: "ask", title: "The Notary needs to know", foot: "Nothing has been put on the sheet." });
    expect(out.box.items[0]).toBe("<b>Which deed?</b> You hold no deed on Wharf Row.");
    const h = strip({ ...blankTw(), text: "Sell the Baron my lot on Wharf Row", box: out.box });
    expect(h).toContain('class="nt-notes is-ask"');
    expect(h).toMatch(/id="ntClear"[^>]*>Clear</);
  });

  it("inexpressible, rejected, failed, not set up, refused, no answer: the facts in the box, nothing on the sheet", () => {
    const cases = [
      [drafted(null, { outcome: "inexpressible", unsupported: ["a share of the Baron's luck at dice"] }), /Not drafted:<\/b> A share of the Baron/],
      [drafted(null, { outcome: "rejected", problems: ["engine: s1 does not own square 1"] }), /Baron Ashgrove does not own square 1\./],
      [drafted(null, { outcome: "failed", problems: ["the Notary could not answer (timeout): no answer in 45 s"] }), /The Notary did not answer \(timeout\)\./],
      [drafted(null, { outcome: "not_configured", problems: ["Notary not configured: …"] }), /The Notary is not set up on this machine\./],
      [{ t: "notary/refused", requestId: "r", kind: "draft", code: "LIMIT", message: "The Notary has drafted 40 deals for you this game; that is the limit." }, /40 deals for you this game; that is the limit\./],
      [{ t: "notary/off", message: "The Notary did not answer." }, /The Notary did not answer\./],
      [drafted(contract([cl("c1", { kind: "pay", from: ME, to: BARON, cents: 100 })], { parties: [ME, BARON, "s2"] })), /names 3 parties; this sheet holds two/],
    ] as const;
    for (const [answer, words] of cases) {
      const out = draftOutcome(answer as never, T, ME, NOT_SET_UP);
      expect(out.kind).toBe("box");
      expect(out.box.kind).toBe("fact");
      expect(out.box.items.join(" ")).toMatch(words);
      expect(out.box.foot).toBe("Nothing has been put on the sheet.");
      strip({ ...blankTw(), text: "x", box: out.box });
    }
  });

  it("no Notary here (a browser solo game): the fact at once, Draft it greyed, the rest of the sheet as before", () => {
    const tw = blankTw(NOT_SET_UP);
    const h = strip(tw);
    expect(h).toContain("The Notary is not set up on this machine.");
    expect(h).toMatch(/<textarea[^>]+disabled/);
    expect(h).toMatch(/id="ntDraft"[^>]*aria-disabled="true"/);
  });

  it("Read it over: the engine's notes first, then the findings, under the facts-only footer", () => {
    const op: NotaryOpinionMsg = {
      t: "notary/opinion",
      requestId: "r",
      status: "opinion",
      summary: "A loan of ƒ500.",
      engine: ["s1 pledges nothing: the loan is unsecured"],
      findings: [
        { clause: "c1", code: "unsecured", text: "If he is bankrupt, the unpaid balance is a claim on his receiver with his other debts." },
        { clause: null, code: "other", text: "Gift tax: none at signing." },
        { clause: null, code: "other", text: "This is a good deal and you should sign it." },
      ],
      problems: [],
      source: "counsel",
    };
    const box = opinionBox(op, T, (id) => (id === "c1" ? "Term I (a loan)" : null), NOT_SET_UP);
    expect(box.title).toBe(READ_OVER_TITLE);
    expect(box.foot).toBe(READ_OVER_FOOT);
    expect(box.items[0]).toBe("Baron Ashgrove pledges nothing: the loan is unsecured.");
    expect(box.items[1]).toBe("<b>Term I (a loan):</b> If he is bankrupt, the unpaid balance is a claim on his receiver with his other debts.");
    expect(box.items).toHaveLength(3); // the advisory line is not shown
    const h = strip({ ...blankTw(), mode: "compact", drafted: "Lend", box });
    expect(h).toContain('class="nt-notes is-counsel"');
    expect(opinionBox({ ...op, status: "not_configured" }, T, () => null, NOT_SET_UP).items).toEqual(["The Notary is not set up on this machine."]);
  });

  it("drops a drafter's note that reads as advice", () => {
    const d = contract([cl("c1", { kind: "pay", from: ME, to: BARON, cents: 100 })]);
    const out = draftOutcome(drafted(d, { assumptions: ["A fair deal for both; you should sign it.", "Paid on signing."] }), T, ME, NOT_SET_UP);
    expect(out.box.items.join(" ")).not.toMatch(/fair deal|you should/);
    expect(out.box.items.join(" ")).toContain("Paid on signing.");
  });

  it("no advice, ranking, forecast or 'coming later' in anything the strip shows", () => {
    expect(shown.length).toBeGreaterThan(8);
    for (const h of shown) {
      expect(text(h)).not.toMatch(FORBIDDEN);
      expect(h).not.toMatch(/\bs[0-7]\b/); // seat ids read as names
    }
  });
});

describe("the Notary's transport", () => {
  it("a room game asks the room's server; a browser solo game has none; a page may supply its own", () => {
    const room = { kind: "room", notary: async () => null } as never;
    expect(notaryFor(room, () => null).kind).toBe("room");
    const solo = { kind: "local" } as never;
    expect(notaryFor(solo, () => null).kind).toBe("off"); // no Tauri here
    const g = globalThis as { __LL_NOTARY__?: unknown };
    g.__LL_NOTARY__ = { kind: "solo", where: NOT_SET_UP, draft: async () => ({ t: "notary/off", message: "x" }), review: async () => ({ t: "notary/off", message: "x" }) };
    expect(notaryFor(solo, () => null).kind).toBe("solo");
    delete g.__LL_NOTARY__;
  });

  it("the browser solo game's Notary answers in words, and the room's says when the server has no answer", async () => {
    const off = notaryFor({ kind: "local" } as never, () => null);
    expect(await off.draft("Pay the Baron ƒ5", ["s1"])).toEqual({ t: "notary/off", message: NOT_SET_UP });
    const room = notaryFor({ kind: "room", notary: async () => null } as never, () => null);
    expect(await room.draft("Pay the Baron ƒ5", ["s1"])).toEqual({ t: "notary/off", message: "The Notary did not answer." });
    const sent: unknown[] = [];
    const answering = notaryFor({ kind: "room", notary: async (req: { requestId: string }) => (sent.push(req), { ...drafted(null, { outcome: "not_configured" }), requestId: req.requestId }) } as never, () => null);
    const a = await answering.draft("Pay the Baron ƒ5", ["s1"]);
    expect(a).toMatchObject({ t: "notary/drafted", outcome: "not_configured" });
    expect(sent[0]).toMatchObject({ t: "notary/draft", text: "Pay the Baron ƒ5", counterparties: ["s1"] });
  });
});

describe("offered only when the Notary is ready", () => {
  it("a hidden strip draws nothing, so the sheet is as it was without the typewriter", () => {
    const tw = blankTw();
    expect(stripHTML(tw)).toContain(TW_LABEL);
    tw.hidden = true;
    expect(stripHTML(tw)).toBe("");
  });

  it("no Notary here (a plain browser game) is never ready", async () => {
    const src = { kind: "local" } as unknown as Parameters<typeof notaryFor>[0];
    const nc = notaryFor(src, () => null);
    expect(nc.kind).toBe("off");
    expect(await nc.ready()).toBe(false);
  });
});
