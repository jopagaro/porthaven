/**
 * The tabling sheet: a paper laid over the Book (ACT IN PLACE). It lists the Docket's `politics/table` lines, grouped,
 * pre-filtered from where it was opened (a utility's file shows that utility's motions; a ward or a kind narrows it),
 * each with the engine's filing fee and, when greyed, the engine's reason. Tabling proposes the line; the sheet closes
 * and the page comes back with the new motion on the order paper.
 */
import type { DocketItem } from "@lien/engine";
import type { MotionSpec } from "@lien/engine/src/modules/politics/state";
import { florins } from "../../game/money";
import type { PanelDesk } from "../../game/kit";
import { factHint, GROUP_ORDER, MOTION_GROUP, tableLines } from "./facts";
import { esc } from "./pages";

/** "all", a utility id ("gasLight"), "ward:3", or "kind:zoningVariance". */
export type TableFilter = string;

export function matchFilter(spec: MotionSpec, filter: TableFilter): boolean {
  if (!filter || filter === "all") return true;
  if (filter.startsWith("ward:")) return (spec as { ward?: number | null }).ward === Number(filter.slice(5));
  if (filter.startsWith("kind:")) return spec.kind === filter.slice(5);
  return (spec as { utility?: string }).utility === filter;
}

const FILTER_NAME = (f: TableFilter, lines: DocketItem[]): string => {
  if (!f || f === "all") return "Every motion the Docket offers you";
  if (f.startsWith("kind:zoningVariance")) return "Zoning variances";
  const one = lines[0] ? (lines[0].action as unknown as { motion: MotionSpec }).motion : null;
  if (f.startsWith("ward:")) return `Motions for this ward`;
  if (one && "utility" in one) return "Motions on this franchise";
  return "Motions";
};

export interface SheetHost {
  desk: PanelDesk | null;
  /** Where the sheet's element lives (inside the stage). */
  mount: HTMLElement;
  /** The panel the sheet is a child of (the Book), so opening it does not file the Book away. */
  parent: HTMLElement | null;
  opener: HTMLElement | null;
  docket(): DocketItem[];
  /** Propose the line; resolves with the engine's refusal message, or null when it was accepted. */
  act(line: DocketItem): Promise<string | null>;
  hydrate(root: HTMLElement): void;
  sfx(name: string, ...a: unknown[]): void;
}

export class TableSheet {
  private el: HTMLElement | null = null;
  private lines: DocketItem[] = [];
  private busy = false;
  constructor(private host: SheetHost) {}

  get isOpen(): boolean {
    return !!this.el && !!this.host.desk?.isOpen(this.el);
  }

  open(filter: TableFilter): void {
    this.close();
    let lines = tableLines(this.host.docket(), (s) => matchFilter(s, filter));
    if (!lines.length) lines = tableLines(this.host.docket());
    this.lines = lines;
    const el = document.createElement("div");
    el.className = "hc-sheet";
    el.setAttribute("data-ll-panel", "");
    el.setAttribute("aria-label", "Table a motion");
    el.innerHTML = this.html(filter);
    this.host.mount.appendChild(el);
    this.host.hydrate(el);
    this.el = el;
    el.addEventListener("ll-commit", (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>("[data-h-line]");
      if (t && el.contains(t)) void this.commit(Number(t.dataset.hLine), t);
      if ((e.target as HTMLElement).closest("[data-h-close]")) this.close("x");
    });
    el.addEventListener("ll-refuse", (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>("[data-h-line]");
      const d = t ? this.lines[Number(t.dataset.hLine)] : null;
      if (d) this.say(`${d.label.replace(/^Table: /, "")}: ${d.reason ?? "not available now"}.`, true);
    });
    const hover = (t: EventTarget | null) => {
      const b = (t as HTMLElement | null)?.closest?.<HTMLElement>("[data-h-line]");
      const d = b ? this.lines[Number(b.dataset.hLine)] : null;
      if (!d) return;
      if (d.available === false) this.say(`${d.label.replace(/^Table: /, "")}: ${d.reason ?? "not available now"}.`, true);
      else this.say(`${d.label.replace(/^Table: /, "")}: ${typeof d.cost === "number" ? `−${florins(d.cost)} now` : ""}${factHint(d.hint) ? `. ${factHint(d.hint)}` : ""}.`);
    };
    el.addEventListener("pointerover", (e) => hover(e.target));
    el.addEventListener("focusin", (e) => hover(e.target));
    if (this.host.desk) {
      this.host.desk.open(el, {
        kind: "doc",
        ...(this.host.parent ? { parent: this.host.parent } : {}),
        opener: this.host.opener,
        label: "Table a motion",
        focus: (el.querySelector("[data-h-line]:not([aria-disabled='true'])") as HTMLElement | null) ?? (el.querySelector("[data-h-close]") as HTMLElement | null),
        onClose: () => true,
      });
    } else el.dataset.state = "open";
  }

  close(reason = "code"): void {
    const el = this.el;
    if (!el) return;
    this.el = null;
    if (this.host.desk?.isOpen(el)) this.host.desk.close(el, { reason });
    setTimeout(() => el.remove(), 500);
  }

  private say(html: string, refused = false): void {
    const pv = this.el?.querySelector<HTMLElement>(".ll-preview");
    if (!pv) return;
    pv.className = "ll-preview" + (refused ? " is-refused" : "");
    pv.textContent = html;
  }

  private async commit(k: number, btn: HTMLElement): Promise<void> {
    const d = this.lines[k];
    if (!d || this.busy) return;
    if (d.available === false) {
      this.say(`${d.label.replace(/^Table: /, "")}: ${d.reason ?? "not available now"}.`, true);
      return;
    }
    this.busy = true;
    btn.classList.add("is-busy");
    const why = await this.host.act(d);
    this.busy = false;
    btn.classList.remove("is-busy");
    if (why) {
      this.host.sfx("denied");
      this.say(`${d.label.replace(/^Table: /, "")}: ${why}`, true);
      return;
    }
    this.close("commit");
  }

  private html(filter: TableFilter): string {
    const groups = new Map<string, Array<{ d: DocketItem; k: number }>>();
    this.lines.forEach((d, k) => {
      const spec = (d.action as unknown as { motion: MotionSpec }).motion;
      const g = MOTION_GROUP[spec.kind] ?? "Other";
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g)!.push({ d, k });
    });
    const order = [...GROUP_ORDER, ...[...groups.keys()].filter((g) => !GROUP_ORDER.includes(g))];
    const body = order
      .filter((g) => groups.has(g))
      .map(
        (g) => `<div class="hs-grp"><div class="hs-grp__k">${esc(g)}</div>${groups
          .get(g)!
          .map(({ d, k }) => {
            const off = d.available === false;
            const name = d.label.replace(/^Table: /, "");
            return `<div class="hs-row${off ? " is-off" : ""}"><span class="hs-row__t">${esc(name)}</span><span class="hs-row__fee">${typeof d.cost === "number" ? esc(florins(d.cost)) : ""}</span>
              <button class="ll-btn ll-btn--sm" type="button" data-h-line="${k}" data-sound="none" data-tip="${esc(d.label)}"${off ? ` aria-disabled="true" data-tag-why="${esc(d.reason ?? "Not available now")}"` : ` data-tip-d="${esc(factHint(d.hint))}"`}>Table</button></div>`;
          })
          .join("")}</div>`,
      )
      .join("");
    return `<div class="ll-doc ll-paper" data-surface="paper"><div class="ll-doc__sheet">
      <div class="ll-doc__head"><span class="ll-doc__kind">Order paper · a new motion</span><span class="ll-doc__no">Clerk of the Council</span></div>
      <h3 class="hs-h">Table a motion</h3>
      <p class="hs-sub">${esc(FILTER_NAME(filter, this.lines))}. The filing fee is paid when it is tabled; it is heard at the next sitting.</p>
      <div class="hs-list">${body || `<p class="note">The Docket offers no motion here.</p>`}</div>
      <div class="ll-preview" aria-live="polite"></div>
      <div class="hs-ft"><button class="ll-btn ll-btn--sm ll-btn--secondary" type="button" data-h-close data-sound="click">Close</button></div>
    </div></div>`;
  }
}
