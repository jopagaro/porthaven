/**
 * Chapter IV's Court of Chancery sheet: "File a suit", a paper sheet clipped over the Book page it was opened from
 * (the same action sheet as Chapter II's, book-money/sheet.ts). The player names the defendant, the grounds (a breach
 * the Docket offers a suit for, or a general claim with no contract), the claim and the counsel briefed; the sheet is
 * pre-filled from the Docket's line when it is opened from one (the breach, its claim, a clerk), and the engine judges
 * the written suit (a dry run) before the stamp is armed: a refused suit greys the stamp with the engine's reason.
 *
 * Facts and terms only: the filing and counsel fees (the engine's filingCost) and the Docket's own words on the claim.
 */
import type { DocketItem, SeatId } from "@lien/engine";
import { COUNSEL, COUNSEL_TIERS, type CounselTier } from "@lien/engine/src/modules/contracts/judge";
import type { ScreenContext } from "../../game/screens";
import { ActionSheet, type SheetSpec } from "../book-money/sheet";
import { esc, fl, stateOf, tableOf } from "./model";
import { CLAIM_STEP, GENERAL_CLAIM_START, groundsKey, suitLine, suitLines, type SuitDraft } from "./suits";

export type { SuitDraft } from "./suits";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface SuitSheet {
  /** Open the sheet, pre-filled from a Docket suit line (or a defendant), else the first rival with a general claim. */
  open(line?: DocketItem | null, o?: { defendant?: SeatId | null }): boolean;
  refresh(): void;
  close(): boolean;
  readonly isOpen: boolean;
  readonly draft: SuitDraft;
  readonly sheet: ActionSheet;
}

export function createSuitSheet(ctx: ScreenContext, bookEl: HTMLElement): SuitSheet {
  const draft: SuitDraft = { defendant: null, grounds: null, claimCents: GENERAL_CLAIM_START, counsel: "clerk" };
  let generalClaim = GENERAL_CLAIM_START;
  const cashOf = () => {
    const v = ctx.view();
    return v && v.seat ? stateOf(v).ledger.cash[v.seat] ?? 0 : 0;
  };
  const sheet = new ActionSheet({
    mount: bookEl.parentElement ?? ctx.stage,
    parent: bookEl,
    desk: ctx.desk as never,
    propose: (a) => ctx.propose(a),
    check: (a) => ctx.check(a),
    idle: () => ctx.queue.idle(),
    cash: cashOf,
    id: "dlSuitSheet",
  });

  const li = (k: string, v: string) => `<li><span>${esc(k)}</span><span class="ll-dots"></span><span>${v}</span></li>`;
  const row = (label: string, html: string) => `<div class="bkm-formrow"><span class="bkm-field__label">${esc(label)}</span>${html}</div>`;
  const keys = (field: string, label: string, opts: Array<[string, string]>, cur: string) =>
    `<div class="ll-regkeys bkm-seg${opts.length > 4 ? " is-many" : ""}" role="radiogroup" aria-label="${esc(label)}">${opts
      .map(([v, t]) => `<button class="ll-regkey" type="button" role="radio" data-mfield="${field}" data-v="${esc(v)}" aria-checked="${v === cur}">${esc(t)}</button>`)
      .join("")}</div>`;

  function current(): DocketItem | null {
    const v = ctx.view();
    if (!v || !v.seat) return null;
    const T = tableOf(v);
    return suitLine(stateOf(v), v.seat, draft, ctx.docket(), (s) => T.name(s));
  }

  const spec: SheetSpec = {
    id: "fileSuit",
    eyebrow: "The Court of Chancery",
    title: "File a suit",
    ref: "WRIT",
    facts: () => {
      const v = ctx.view();
      if (!v) return "";
      const T = tableOf(v);
      const l = current();
      return (
        li("Cash in hand", `<span data-shcash>${esc(fl(cashOf()))}</span>`) +
        li("Defendant", esc(draft.defendant ? T.name(draft.defendant) : "none")) +
        li("Filing and counsel", esc(fl(l?.cost ?? 0))) +
        li("The claim", esc(T.words((l?.hint ?? "").split(":")[0] ?? "")))
      );
    },
    fields: () => {
      const v = ctx.view();
      if (!v) return "";
      const T = tableOf(v);
      const rivals = T.others();
      const grounds: Array<[string, string]> = [["", "A general claim"], ...suitLines(ctx.docket(), draft.defendant).map((d) => {
        const a = d.action as Any;
        return [groundsKey(a), `Breach of ${a.contract}${a.clause ? `/${a.clause}` : ""}`] as [string, string];
      })];
      const step = (dir: -1 | 1) =>
        `<button class="ll-ibtn ll-ibtn--s" type="button" data-mfield="claim" data-v="${dir}" aria-label="The claim ${dir < 0 ? "down" : "up"}"${dir < 0 && draft.claimCents - CLAIM_STEP < CLAIM_STEP ? ' aria-disabled="true"' : ""}>${dir < 0 ? "−" : "+"}</button>`;
      return (
        row("Against", rivals.length ? keys("def", "Against", rivals.map((p) => [p.id, p.name]), draft.defendant ?? "") : `<span class="bkm-note">No one else is at the table.</span>`) +
        row("Grounds", keys("grounds", "Grounds", grounds, draft.grounds ?? "")) +
        row("Claim", `<span class="bkm-fstep">${step(-1)}<span class="ll-num ll-num--md" id="dlSuitClaim">${esc(fl(draft.claimCents))}</span>${step(1)}</span>`) +
        row("Counsel", keys("counsel", "Counsel", COUNSEL_TIERS.map((t) => [t, COUNSEL[t].name] as [string, string]), draft.counsel))
      );
    },
    onField: (el) => {
      const val = el.dataset.v ?? "";
      switch (el.dataset.mfield) {
        case "def":
          if (draft.defendant === val) return false;
          draft.defendant = val as SeatId;
          draft.grounds = null;
          draft.claimCents = generalClaim;
          return true;
        case "grounds": {
          if ((draft.grounds ?? "") === val) return false;
          if (!draft.grounds) generalClaim = draft.claimCents;
          draft.grounds = val || null;
          const b = val ? suitLines(ctx.docket(), draft.defendant).find((d) => groundsKey(d.action as Any) === val) : null;
          draft.claimCents = b ? Number((b.action as Any).claimCents) : generalClaim;
          return true;
        }
        case "claim":
          draft.claimCents = Math.max(CLAIM_STEP, draft.claimCents + Number(val) * CLAIM_STEP);
          if (!draft.grounds) generalClaim = draft.claimCents;
          return true;
        case "counsel":
          if (draft.counsel === val) return false;
          draft.counsel = val as CounselTier;
          return true;
      }
      return false;
    },
    check: true,
    lines: () => {
      const l = current();
      return l ? [l] : [];
    },
    start: null,
    stamp: (d) => ({ kind: "filed", verb: "FILE", amount: d.available === false ? "" : fl(Number((d.action as Any).claimCents)) }),
    caption: "The court's seal",
    doneText: (d) => {
      const v = ctx.view();
      const who = v ? tableOf(v).name((d.action as Any).defendant) : String((d.action as Any).defendant);
      return `Filed: ${who} is summoned on a claim of ${fl(Number((d.action as Any).claimCents))}`;
    },
  };

  return {
    open(line, o = {}) {
      const v = ctx.view();
      if (!v || !v.seat) return false;
      const T = tableOf(v);
      const a = line ? (line.action as Any) : null;
      draft.defendant = (a?.defendant as SeatId | undefined) ?? o.defendant ?? (draft.defendant && T.others().some((p) => p.id === draft.defendant) ? draft.defendant : T.others()[0]?.id ?? null);
      draft.grounds = a && a.contract ? groundsKey(a) : null;
      draft.claimCents = a ? Number(a.claimCents) || GENERAL_CLAIM_START : generalClaim;
      draft.counsel = (a?.counsel as CounselTier | undefined) ?? "clerk";
      sheet.open(spec);
      return true;
    },
    refresh: () => sheet.refresh(),
    close() {
      if (!sheet.isOpen) return false;
      sheet.close("code");
      return true;
    },
    get isOpen() {
      return sheet.isOpen;
    },
    draft,
    sheet,
  };
}
