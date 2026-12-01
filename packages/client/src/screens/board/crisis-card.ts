/**
 * A crisis card on paper (rules edition 3, docs/MAYORALTY.md §5.3): its facts, its deadline, its answers (each key
 * beside its exact terms) and its closing key. Two places print it: the board's street card (when the crisis sits on
 * the marker's ward or lot) and the Post's letter (off the player's turn, or when it has no place on the board).
 *
 * A telephone answer never sends anything here: its key carries `data-telephone`, which opens the telephone sheet in
 * place, pre-selected (telephone.ts).
 */
import { BOARD, mayoralty, type DocketItem, type GameState } from "@lien/engine";
import { wardCharterHolder } from "@lien/engine/src/modules/politics";
import type { SeatView } from "../../source/types";
import type { CrisisAnswer, CrisisView } from "./crises";
import { phoneAttr } from "./telephone";
import { hasTelephone, sentence, sqName, wardName, type PhoneArg } from "./telephone-model";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** A telephone answer's context for the sheet. */
export function phoneArgOf(a: CrisisAnswer): PhoneArg | null {
  if (!a.phone) return null;
  const { tool, target } = a.phone;
  return tool === "arson" ? { tool, square: target } : tool === "strike" ? { tool, ward: target } : { tool };
}

/** The card's facts and its deadline, as the street card's fact lines (html). */
export function crisisFacts(c: CrisisView): string[] {
  const out = c.facts.map((f) => esc(f));
  if (c.deadline) out.push(`<span class="cx-due">${esc(sentence(c.deadline))}${c.atDeadline ? ` ${esc(c.atDeadline)}` : ""}</span>`);
  else if (c.atDeadline) out.push(`<span class="cx-due">${esc(c.atDeadline)}</span>`);
  return out;
}

/** What an answer's terms say on paper: its terms, or (greyed) the engine's reason. */
export const termsOf = (a: CrisisAnswer) => (a.line.available === false && !a.phone ? sentence(a.line.reason ?? "Not open to you now") : a.terms.join(" "));

/** A Docket line as the street card wires it: the key's words for its label, the terms for its preview. */
export type StreetLine = DocketItem & { phone?: PhoneArg | null };

/**
 * The street card as a crisis card: the answers' rows (keys sta-0…, which the city wires as it wires any Docket line,
 * a telephone line opening the telephone instead of sending), and the closing key's word.
 */
export function streetCrisis(c: CrisisView): { close: string; html: string; lines: StreetLine[] } {
  const lines: StreetLine[] = c.answers.map((a) => {
    const d: StreetLine = { action: a.line.action, label: a.key, group: a.line.group, hint: a.terms.join(" "), phone: phoneArgOf(a) };
    if (a.line.available === false) {
      d.available = false;
      d.reason = sentence(a.line.reason ?? "Not open to you now");
    }
    return d;
  });
  const rows = c.answers
    .map((a, n) => {
      const off = a.line.available === false && !a.phone;
      return `<div class="cx-row"><button type="button" class="ll-act${n ? " ll-act--sec" : ""} ll-act--sm" id="sta-${n}" data-tag="${esc(a.line.label)}" data-tag-d="${esc(termsOf(a))}"><span class="ll-act__label">${esc(a.key)}</span></button><p class="cx-terms${off ? " is-off" : ""}">${esc(termsOf(a))}</p></div>`;
    })
    .join("");
  return { close: c.close, html: rows ? `<div class="cx-rows">${rows}</div>` : "", lines };
}

/** An answer's Docket line as a letter registers it: the key carries the cost, and its hint is the terms (a Docket
 *  hint may carry a pass-odds figure, which is never printed). */
export function letterLine(a: CrisisAnswer): DocketItem {
  const { cost: _cost, hint: _hint, ...rest } = a.line;
  void _cost;
  void _hint;
  return { ...rest, hint: a.terms.join(" ") };
}

/** The answers' rows for a letter: `btn` draws a Docket key (the Post's own registry); a telephone key opens the sheet. */
export function letterRowsHTML(c: CrisisView, btn: (a: CrisisAnswer, n: number) => string): string {
  if (!c.answers.length) return "";
  return `<div class="cx-rows">${c.answers
    .map((a, n) => {
      const key = a.phone
        ? `<button class="ll-btn ll-btn--sm${n ? " ll-btn--secondary" : ""}" type="button" data-telephone="${esc(phoneAttr(phoneArgOf(a) ?? {}))}" data-tip="${esc(a.line.label)}" data-tip-d="${esc(a.terms.join(" "))}">${esc(a.key)}</button>`
        : btn(a, n);
      return `<div class="cx-row">${key}<p class="cx-terms${a.line.available === false && !a.phone ? " is-off" : ""}">${esc(termsOf(a))}</p></div>`;
    })
    .join("")}</div>`;
}

/**
 * The street card's telephone key, for a marker on a rival's built lot (H., on that lot) or in a ward under a rival's
 * Ward Charter (the Mission, on that ward). Null without the telephone in this game, or with nothing to call about.
 */
export function phoneFor(v: SeatView, ev: { sq: number; ward: number }): { label: string; tag: string; d: string; arg: PhoneArg } | null {
  const st = v.state as unknown as GameState;
  if (!mayoralty(st.config) || !hasTelephone(v)) return null;
  const lot = st.lots[ev.sq];
  const rival = (id: string | null | undefined) => !!id && id !== v.seat && st.seats.some((s) => s.id === id && s.status === "active");
  if (BOARD[ev.sq]?.kind === "street" && lot && rival(lot.owner) && lot.level > 0 && st.config.rules.harbourmaster)
    return { label: "The telephone", tag: `The telephone, about ${sqName(ev.sq)}`, d: "H., the Mission and the Chief. Off the books.", arg: { square: ev.sq } };
  const ward = ev.ward + 1;
  let holder: string | null = null;
  try {
    holder = wardCharterHolder(st, ward as never);
  } catch {
    holder = null;
  }
  if (rival(holder)) return { label: "The telephone", tag: `The telephone, about ${wardName(ward)}`, d: "H., the Mission and the Chief. Off the books.", arg: { ward } };
  return null;
}
