/**
 * The typewriter strip on the deal sheet (docs/ui/typewriter-mock): the player types a deal in plain words, the Notary
 * drafts it onto the real sheet, and the player changes and sends it as usual. "Read it over" asks for facts about the
 * terms as written.
 *
 * Pure parts only (the composer wires them): the strip's state, its markup, and what each answer puts in the notes box.
 * Every line is a fact: what was drafted, what was assumed, what was not drafted and why, the engine's own words.
 * Nothing here advises, ranks or forecasts, and the Notary never sets a price.
 */
import type { SeatId } from "@lien/engine";
import type { ContractDraft } from "@lien/engine/src/modules/contracts/dsl";
import type { DraftAnswer, ReviewAnswer } from "./notary";
import { NOTARY_TEXT_MAX } from "./notary";
import { actionText, esc, penaltyText, pledgeRows, ROMAN, triggerText, type Table } from "./model";

export interface TwBox {
  /** after: what was put on the sheet; ask: the Notary's questions; counsel: the reading; fact: anything else. */
  kind: "after" | "ask" | "counsel" | "fact";
  title: string;
  /** HTML (already escaped). */
  items: string[];
  foot: string;
}

export interface TwState {
  /** The words on the paper (kept through Type again). */
  text: string;
  /** full: the paper and Draft it; compact: one line of the words, DRAFTED, Read it over and Type again. */
  mode: "full" | "compact";
  busy: null | "draft" | "review";
  box: TwBox | null;
  /** The words the sheet's draft came from (for Read it over). */
  drafted: string | null;
  /** Set when there is no Notary to ask here: the fact, shown at once; Draft it stays greyed. */
  off: string | null;
  /** The strip is not offered at all: no Notary here, or its key is missing or refused (the sheet is as it was). */
  hidden: boolean;
}

export function blankTw(off: string | null = null): TwState {
  return { text: "", mode: "full", busy: null, box: off ? factBox("The typewriter", [esc(off)], "The rest of the sheet works as before.") : null, drafted: null, off, hidden: false };
}

export const TW_LABEL = "The typewriter · type the deal";
export const TW_CAPTION = "The Notary drafts it onto this sheet. Nothing is sent until you press Send by tube.";
export const TW_PLACEHOLDER = "Type the deal in your own words: what you give, what you ask, and any terms…";
export const NOTHING_PUT = "Nothing has been put on the sheet.";
export const CHANGE_AS_USUAL = "Change anything on the sheet as usual before you send it.";
export const READ_OVER_TITLE = "Read over · the terms as written";
export const READ_OVER_FOOT = "Facts about the terms only. It does not say whether the deal is a good one.";

/**
 * Model-written lines that read as advice, a ranking or a forecast are not shown (the server filters counsel's findings
 * the same way; this also covers the drafter's notes). The same words as packages/notary's isAdvice.
 */
const ADVICE =
  /\b(you should|should (not )?sign|we recommend|i recommend|recommend(ed|s)?|advis(e|able|ed)|do not sign|don't sign|refuse to sign|decline (it|this|the)|walk away|good deal|bad deal|fair deal|unfair|a bargain|worth (it|signing|the risk)|(un)?favou?rable|likely to|will probably|probably|expect (the|prices|him|her|them)|safe to sign|too risky|risky)\b/i;
export const isAdviceLine = (s: string) => ADVICE.test(s);

const sentence = (s: string) => {
  const t = s.trim().replace(/^engine:\s*/i, "");
  if (!t) return t;
  const up = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.?!”"]$/.test(up) ? up : `${up}.`;
};
/** Model or engine words, seat ids read as names, escaped. */
const words = (T: Table, s: string) => esc(sentence(T.words(s)));
const facts = (T: Table, list: string[]) => list.filter((x) => x && x.trim() && !isAdviceLine(x)).map((x) => words(T, x));

function factBox(title: string, items: string[], foot = NOTHING_PUT): TwBox {
  return { kind: "fact", title, items, foot };
}

const KIND: Record<string, string> = {
  pay: "a payment",
  transfer_deed: "a deed",
  transfer_shares: "shares",
  transfer_note: "a note",
  transfer_bonds: "bonds",
  rent_share: "a rent share",
  rent_waiver: "a rent waiver",
  option: "an option",
  loan: "a loan",
  restrict: "a restriction",
  vote_with: "a vote",
  gentleman: "a handshake term",
};
/** Clauses that stand from signing: their trigger goes without saying. */
const STANDING = new Set(["loan", "rent_share", "rent_waiver", "restrict", "vote_with", "option", "gentleman"]);

/** Each clause of a draft in plain words ("Clause I, a loan: you lend Baron Ashgrove ƒ500 at 8% a year …"), then its security. */
export function clauseLines(d: ContractDraft, T: Table): string[] {
  const out = d.clauses.map((c, i) => {
    const what = actionText(c.action, T, false);
    const when = c.trigger.kind === "immediately" && STANDING.has(c.action.kind) ? "" : `${triggerText(c.trigger, T)}, `;
    const body = when ? `${esc(when)}${what.replace(/^You\b/, "you")}` : what.replace(/^You\b/, "you");
    const pen = penaltyText(c.penalty);
    return `<b>Clause ${ROMAN[i] ?? i + 1}, ${KIND[c.action.kind] ?? "a clause"}:</b> ${body}.${pen ? ` ${esc(pen)}` : ""}`;
  });
  const sec = pledgeRows({ draft: d }, T);
  if (sec.length) out.push(`<b>Security:</b> ${sec.join("; ")}.`);
  if (!d.registered) out.push(`<b>A handshake:</b> not registered at the Bureau; nothing in it is enforced.`);
  return out;
}

/** "Which deed? You hold no deed on Wharf Row." → the question in bold, the rest plain. */
function question(T: Table, q: string): string {
  const s = sentence(T.words(q));
  const k = s.indexOf("?");
  return k > 0 && k < s.length - 1 ? `<b>${esc(s.slice(0, k + 1))}</b>${esc(s.slice(k + 1))}` : esc(s);
}

export type DraftOutcome = { kind: "sheet"; draft: ContractDraft; box: TwBox } | { kind: "box"; box: TwBox };

/**
 * What an answer to Draft it does: a drafted contract goes on the sheet (with what was put there, assumed and not
 * drafted); anything else is a fact in the box, and nothing goes on the sheet.
 */
export function draftOutcome(a: DraftAnswer, T: Table, me: SeatId, where: string): DraftOutcome {
  if (a.t === "notary/off") return { kind: "box", box: factBox("The typewriter", [esc(a.message)]) };
  if (a.t === "notary/refused") return { kind: "box", box: factBox("The Notary did not take it", [esc(a.message)]) };
  const notDrafted = facts(T, a.unsupported).map((u) => `<b>Not drafted:</b> ${u}`);
  switch (a.outcome) {
    case "drafted": {
      const d = a.draft;
      if (!d) return { kind: "box", box: factBox("The Notary could not draft it", facts(T, a.problems)) };
      if (!d.parties.includes(me)) return { kind: "box", box: factBox("The Notary could not draft it", ["The draft does not name you as a party."]) };
      if (d.parties.length > 2)
        return { kind: "box", box: factBox("The Notary could not put it on this sheet", [`The draft names ${d.parties.length} parties; this sheet holds two: you and one other.`]) };
      const items = [...clauseLines(d, T), ...facts(T, a.assumptions).map((x) => `<b>Assumed:</b> ${x}`), ...notDrafted, ...facts(T, a.notes)];
      return { kind: "sheet", draft: d, box: { kind: "after", title: "What the Notary put on the sheet", items, foot: CHANGE_AS_USUAL } };
    }
    case "needs_clarification": {
      const qs = a.questions.filter((q) => q.trim() && !isAdviceLine(q)).map((q) => question(T, q));
      return { kind: "box", box: { kind: "ask", title: "The Notary needs to know", items: [...(qs.length ? qs : facts(T, a.problems)), ...notDrafted], foot: NOTHING_PUT } };
    }
    case "inexpressible":
      return { kind: "box", box: factBox("The Bureau has no clause for it", notDrafted.length ? notDrafted : facts(T, a.problems)) };
    case "rejected":
      return { kind: "box", box: factBox("The Notary could not draft it", facts(T, a.problems)) };
    case "not_configured":
      return { kind: "box", box: factBox("The typewriter", [esc(where)]) };
    case "failed":
    default: {
      const why = /\(([a-z_ ]+)\)/i.exec(a.problems[0] ?? "")?.[1];
      return { kind: "box", box: factBox("The typewriter", [esc(why ? `The Notary did not answer (${why.replace(/_/g, " ")}).` : "The Notary did not answer.")]) };
    }
  }
}

/** What an answer to Read it over puts in the box: the engine's notes first, then the findings. Never a verdict. */
export function opinionBox(a: ReviewAnswer, T: Table, clauseName: (clauseId: string) => string | null, where: string): TwBox {
  if (a.t === "notary/off") return factBox("Read over", [esc(a.message)], READ_OVER_FOOT);
  if (a.t === "notary/refused") return factBox("Read over", [esc(a.message)], READ_OVER_FOOT);
  if (a.status === "not_configured") return factBox("Read over", [esc(where)], READ_OVER_FOOT);
  if (a.status === "rejected") return factBox("Read over", facts(T, a.problems), READ_OVER_FOOT);
  const engine = facts(T, a.engine);
  if (a.status === "failed") {
    const why = /\(([a-z_ ]+)\)/i.exec(a.problems[0] ?? "")?.[1];
    return factBox("Read over", [...engine, esc(why ? `The Notary did not answer (${why.replace(/_/g, " ")}).` : "The Notary did not answer.")], READ_OVER_FOOT);
  }
  const found = a.findings
    .filter((f) => f.text && !isAdviceLine(f.text))
    .map((f) => {
      const name = f.clause ? clauseName(f.clause) : null;
      return `${name ? `<b>${esc(name)}:</b> ` : ""}${words(T, f.text)}`;
    });
  const items = [...engine, ...found];
  if (!items.length && a.summary && !isAdviceLine(a.summary)) items.push(words(T, a.summary));
  if (!items.length) items.push("Nothing to note in the terms as written.");
  return { kind: "counsel", title: READ_OVER_TITLE, items, foot: READ_OVER_FOOT };
}

// ------------------------------------------------------------------ markup

function boxHTML(b: TwBox): string {
  const two = b.kind === "counsel" && b.items.length >= 4 ? " is-two" : "";
  return `<div class="nt-notes is-${b.kind}${two}" id="ntNotes" role="status"><h4>${esc(b.title)}</h4><ul>${b.items.map((i) => `<li>${i}</li>`).join("")}</ul>${b.foot ? `<div class="nt-foot">${esc(b.foot)}</div>` : ""}</div>`;
}

function key(id: string, label: string, opts: { secondary?: boolean; why?: string | null } = {}): string {
  return `<button class="ll-btn${opts.secondary ? " ll-btn--secondary" : ""}" type="button" id="${id}" data-sound="none"${opts.why ? ` aria-disabled="true" data-tag-why="${esc(opts.why)}"` : ""}>${esc(label)}</button>`;
}

/** Why Draft it is greyed, or null. */
export function draftWhy(tw: TwState): string | null {
  if (tw.off) return tw.off;
  if (tw.busy === "draft") return "The Notary is drafting…";
  if (tw.busy) return "The Notary is reading it over…";
  if (!tw.text.trim()) return "Type the deal first.";
  return null;
}

/** The strip at the top of the sheet's middle column. */
export function stripHTML(tw: TwState): string {
  if (tw.hidden) return "";
  const head = `<div class="nt-tw__k"><span>${esc(TW_LABEL)}</span><small>${esc(TW_CAPTION)}</small></div>`;
  let row: string;
  if (tw.mode === "compact") {
    const line = tw.drafted ?? tw.text;
    row = `<div class="nt-tw__row"><div class="nt-tw__paper is-dim" title="${esc(line)}"><span class="nt-tw__line">${esc(line)}</span><span class="nt-stamp" aria-label="Drafted">DRAFTED</span></div>
      <div class="nt-tw__btns">${key("ntRead", "Read it over", { why: tw.busy === "review" ? "The Notary is reading it over…" : tw.off })}${key("ntAgain", "Type again", { secondary: true })}</div></div>`;
  } else {
    const dim = tw.busy === "draft" || (tw.box && tw.box.kind !== "after") ? " is-dim" : "";
    row = `<div class="nt-tw__row"><textarea class="nt-tw__paper${dim}" id="ntText" rows="2" maxlength="${NOTARY_TEXT_MAX}" spellcheck="false" placeholder="${esc(TW_PLACEHOLDER)}" aria-label="The deal, in your own words"${tw.off ? " disabled" : ""}>${esc(tw.text)}</textarea>
      <div class="nt-tw__btns">${key("ntDraft", "Draft it", { why: draftWhy(tw) })}${tw.box && !tw.off ? key("ntClear", "Clear", { secondary: true }) : ""}</div></div>`;
  }
  const status = tw.busy ? `<p class="nt-tw__busy" role="status">${tw.busy === "draft" ? "The Notary is drafting…" : "The Notary is reading it over…"}</p>` : "";
  return `<div class="nt-tw${tw.mode === "compact" ? " is-compact" : ""}" id="ntTw">${head}${row}${status}${tw.box && !tw.busy ? boxHTML(tw.box) : ""}</div>`;
}
