/**
 * A contract on paper, shared by the Post's letters and Chapter IV's pages: what changes hands on signing (side by
 * side), the other clauses, the security, the registered / handshake fact, each party's next obligation, and the
 * Docket lines that act on it as buttons (greyed lines keep the engine's reason in the hang tag).
 */
import { BOARD, type DocketItem } from "@lien/engine";
import type { ClauseAction } from "@lien/engine/src/modules/contracts/dsl";
import type { ContractRecord } from "@lien/engine/src/modules/contracts/state";
import type { SeatView } from "../../source/types";
import { SWAP, swatch, wardAttr } from "./art";
import {
  actionText,
  clauseRows,
  esc,
  fl,
  levelName,
  nextObligations,
  pledgeRows,
  quarterName,
  sqName,
  standingFact,
  stateOf,
  triggerText,
  type Table,
} from "./model";

/** Collects the Docket lines a render put on buttons; a button's data-dl-line is its index. */
export class Lines {
  readonly list: DocketItem[] = [];
  constructor(private readonly T: Table) {}
  /** A Docket line as a document button. */
  btn(d: DocketItem, label?: string, cls = ""): string {
    const k = this.list.push(d) - 1;
    const off = d.available === false;
    const text = label ?? this.T.words(d.label);
    const cost = typeof d.cost === "number" && d.cost > 0 ? ` · ${fl(d.cost)}` : "";
    const why = off ? this.T.words(d.reason ?? "Not available now") : "";
    const tip = off ? `aria-disabled="true" data-tip="${esc(this.T.words(d.label))}" data-tag-why="${esc(why)}"` : `data-tip="${esc(this.T.words(d.label))}" data-tip-d="${esc(this.T.words(d.hint ?? ""))}"`;
    return `<button class="ll-btn ll-btn--sm${cls}" type="button" data-dl-line="${k}" data-sound="none" ${tip}>${esc(text)}${esc(cost)}</button>`;
  }
  at(k: number): DocketItem | undefined {
    return this.list[k];
  }
}

/** The plain verb for a contract line (the button's word); the full engine label stays in the hang tag. */
export function verbOf(d: DocketItem): string {
  switch (d.action.type) {
    case "contracts/sign":
      return "Sign";
    case "contracts/reject":
      return "Decline";
    case "contracts/withdraw":
      return "Withdraw";
    case "contracts/perform":
      return "Perform";
    case "contracts/repayLoan":
      return "Repay in full";
    case "contracts/exercise":
      return "Exercise";
    case "contracts/goToPapers":
      return "Go to the papers";
    case "contracts/fileSuit":
      return "Sue";
    case "contracts/answerSettlement":
      return (d.action as { accept?: boolean }).accept ? "Accept settlement" : "Refuse settlement";
    case "contracts/offerSettlement":
      return "Offer to settle";
    case "contracts/withdrawSuit":
      return "Withdraw the suit";
    case "contracts/hireCounsel":
      return "Brief counsel";
    case "contracts/appeal":
      return "Appeal";
    case "contracts/counterSue":
      return "Counter-sue";
    default:
      return d.label;
  }
}

/** One thing changing hands, as a ruled line: what it is, and its printed or stated figure. */
export function exchangeLine(a: ClauseAction, v: SeatView): string {
  const st = stateOf(v);
  if (a.kind === "pay") return `<div class="dl-line"><span class="dl-coin">ƒ</span><span class="t">Cash</span><span class="v">${fl(a.cents)}</span></div>`;
  if (a.kind === "transfer_deed") {
    const b = BOARD[a.square] as { price?: number; kind: string } | undefined;
    const lot = st.lots[a.square];
    const sub = b?.kind === "street" ? `${levelName(lot?.level ?? 0)}${lot?.mortgaged ? " · mortgaged" : ""}` : b?.kind === "tram" ? "Tram line" : "Utility";
    return `<div class="dl-line" ${wardAttr(a.square)}>${swatch(a.square)}<span class="t">${esc(sqName(a.square))}<small>${esc(sub)} · list ${fl(b?.price ?? 0)}</small></span><span class="v"></span></div>`;
  }
  if (a.kind === "transfer_shares")
    return `<div class="dl-line"><span class="dl-share">${esc(a.ticker)}</span><span class="t">${a.qty} ${esc(a.ticker)} shares${a.priceCents ? `<small>paid for at ${fl(a.priceCents)} a share</small>` : ""}</span><span class="v">${a.priceCents ? fl(a.priceCents * a.qty) : ""}</span></div>`;
  return "";
}

const NOW = new Set(["pay", "transfer_deed", "transfer_shares"]);

/** What changes hands on signing, side by side (you give / you get), and the rest of the clauses as a numbered list. */
export function termsHTML(c: { draft: ContractRecord["draft"] } & Partial<ContractRecord>, v: SeatView, T: Table): string {
  const me = T.me;
  const give: string[] = [];
  const get: string[] = [];
  const rest: number[] = [];
  c.draft.clauses.forEach((cl, i) => {
    const a = cl.action;
    if (cl.trigger.kind === "immediately" && NOW.has(a.kind) && !cl.penalty) {
      const from = (a as { from: string }).from;
      (from === me ? give : get).push(exchangeLine(a, v));
    } else rest.push(i);
  });
  const rows = (c as ContractRecord).clauseState ? clauseRows(c as ContractRecord, T) : null;
  const col = (k: string, list: string[]) => `<div class="dl-xterms__col"><div class="dl-xterms__k">${k}</div>${list.join("") || `<span class="dl-xterms__none">Nothing</span>`}</div>`;
  const xch = give.length || get.length ? `<div class="dl-xterms">${col("You give, on signing", give)}<div class="dl-xterms__x">${SWAP}</div>${col("You get, on signing", get)}</div>` : "";
  const other = rest.length
    ? `<ol class="dl-clauses">${rest
        .map((i) => {
          const cl = c.draft.clauses[i]!;
          const r = rows?.[i];
          const when = r?.when ?? "";
          const st = r?.status ?? "";
          const pen = r?.penalty ?? "";
          return `<li><span><span class="when">${esc(when || triggerText(cl.trigger, T))}</span>${actionText(cl.action, T)}.${pen ? `<small>${esc(pen)}</small>` : ""}</span><span class="st${st === "broken" ? " is-broken" : st === "done" ? " is-done" : ""}">${esc(st)}</span></li>`;
        })
        .join("")}</ol>`
    : "";
  const pledges = pledgeRows(c as ContractRecord, T);
  const sec = pledges.length ? `<p class="dl-fact"><b>Security:</b> ${pledges.join("; ")}.</p>` : "";
  return xch + other + sec;
}


/** The registered / handshake fact, and the expiry. */
export function factHTML(c: ContractRecord | { draft: ContractRecord["draft"] }): string {
  const exp = c.draft.expiryQuarter !== null ? ` The contract ends at the close of ${quarterName(c.draft.expiryQuarter)}.` : "";
  return `<p class="dl-fact${c.draft.registered ? "" : " is-hand"}">${esc(standingFact(c as ContractRecord))}${esc(exp)}</p>`;
}

/** Each party's next obligation, with a Perform button on the player's own when it is due. */
export function obligationsHTML(v: SeatView, c: ContractRecord, docket: DocketItem[], L: Lines, T: Table): string {
  const rows = nextObligations(v, c, docket)
    .map((o) => {
      const btn = o.line ? L.btn(o.line, "Perform") : "";
      return `<li><span>${esc(T.who(o.party))}</span><span>${o.text}${o.when ? `<small class="${o.due ? "is-due" : ""}">${esc(o.when)}</small>` : ""}</span><span>${btn}</span></li>`;
    })
    .join("");
  return `<ul class="dl-obl" aria-label="Next obligations">${rows}</ul>`;
}

/** The rest of a contract's Docket lines (repay, exercise, the papers, a suit), as buttons. */
export function otherLinesHTML(lines: DocketItem[], L: Lines, skip: string[] = []): string {
  const rest = lines.filter((d) => !skip.includes(d.action.type));
  return rest.length ? `<div class="dl-lines">${rest.map((d) => L.btn(d, verbOf(d), " ll-btn--secondary")).join("")}</div>` : "";
}
