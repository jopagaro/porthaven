/**
 * The action sheet: every Chapter II action opens here, a paper sheet clipped over the Book page the player is
 * looking at, pre-filled from where it was opened. It lists the Docket lines that answer the action (amounts and terms
 * as register keys, when the Docket offers several), shows the selected line's engine preview (or its reason, greyed),
 * and commits with the hold-to-stamp (stamps = decisions). The result comes back in place: the sheet's facts re-read
 * the new view, the impression lands on it, the page beneath re-renders, and the sheet puts itself away a moment
 * later (as the deal sheet and City Hall's do), leaving the page's keys free. Nothing is computed here: every choice
 * is a Docket line, every figure is the engine's.
 */
import type { DocketItem } from "@lien/engine";
import type { ProposeResult } from "../../source/types";
import { calm, esc, hydrate, Kit, sfx, Stamps, stamper } from "./kitx";
import { lineKey } from "./lines";
import { previewHTML } from "./pages";

export interface SheetAxis {
  /** The label of the key row ("Amount", "Term"). */
  label: string;
  key: (d: DocketItem) => string;
  text: (d: DocketItem) => string;
}

export interface SheetSpec {
  id: string;
  eyebrow: string;
  title: string;
  ref?: string;
  /** Leader rows (HTML <li>s), re-read from the view on every render. */
  facts: () => string;
  /** The Docket lines this sheet chooses between (current view). */
  lines: () => DocketItem[];
  /** Key rows, when the Docket offers several lines (amount × term). Default: one row keyed by the line's label. */
  axes?: SheetAxis[];
  /** The line to start on (pre-filled from where the sheet was opened). */
  start?: DocketItem | null;
  /** The stamp: an LLStamps kind and the verb on its label. */
  stamp: (d: DocketItem) => { kind: string; verb: string; amount?: string; danger?: boolean };
  /** The target's caption before the strike. */
  caption?: string;
  /** What the sheet says when it is done (after the engine accepted the line). */
  doneText?: (d: DocketItem) => string;
  /**
   * Fields the player sets (a sum, a rate, a pledge), as HTML under the facts. Their controls carry data-mfield; a
   * press on one goes to onField, and when it returns true the sheet re-reads its lines (which read the fields).
   */
  fields?: () => string;
  onField?: (el: HTMLElement) => boolean;
  /** The lines are written from the fields, not taken from the Docket: the engine judges the selected one (a dry run) before the stamp is armed. */
  check?: boolean;
}

export interface SheetHost {
  /** Where the sheet's element lives (a child of the stage root, beside the Book). */
  mount: HTMLElement;
  /** The Book panel: the sheet opens as its child, so the Book is not filed away. */
  parent: HTMLElement;
  desk: {
    open(el: HTMLElement, o: Record<string, unknown>): unknown;
    close(el?: HTMLElement, o?: Record<string, unknown>): unknown;
    isOpen(el: HTMLElement): boolean;
  } | null;
  propose(action: DocketItem["action"]): Promise<ProposeResult>;
  /** A dry run of an action (null when the source cannot say). */
  check?(action: DocketItem["action"]): Promise<ProposeResult | null>;
  /** Resolves when the animation queue has played the batch (the view is the new one). */
  idle(): Promise<void>;
  cash(): number;
  /** The sheet element's id (default "bkmSheet"; a second sheet, such as Chapter IV's, takes its own). */
  id?: string;
}

type State = "choose" | "busy" | "done";

export class ActionSheet {
  readonly el: HTMLElement;
  private spec: SheetSpec | null = null;
  private sel: Record<string, string> = {};
  private selKey: string | null = null;
  private state: State = "choose";
  private ctl: { disable(r?: string): void; enable(): void; reset(): void } | null = null;
  private doneLine: DocketItem | null = null;
  private lastRefusal: string | null = null;
  /** The engine's dry run of a line written from the fields: its key, and its refusal ("" when it would be taken). */
  private verdict: { key: string; msg: string } | null = null;
  private asking = "";
  private readonly host: SheetHost;
  onClosed: (() => void) | null = null;

  constructor(host: SheetHost) {
    this.host = host;
    const el = document.createElement("section");
    el.className = "bkm-sheet ll-paper";
    el.id = host.id ?? "bkmSheet";
    el.setAttribute("data-ll-panel", "");
    el.setAttribute("data-surface", "paper");
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-labelledby", "bkmShTitle");
    el.hidden = true;
    host.mount.appendChild(el);
    this.el = el;
    el.addEventListener("ll-change", (e) => {
      const g = (e.target as HTMLElement).closest<HTMLElement>("[data-axis]");
      const d = (e as CustomEvent).detail as { value?: string; user?: boolean } | undefined;
      if (!g || !d || d.user === false || d.value == null) return;
      this.pick(g.dataset.axis!, String(d.value));
    });
    el.addEventListener("click", (e) => {
      // without kit v2 (or for a plain key press) the keys still choose
      const b = (e.target as HTMLElement).closest<HTMLElement>("[data-axis] [role=radio]");
      if (b && !(window as unknown as { LL?: unknown }).LL) this.pick(b.closest<HTMLElement>("[data-axis]")!.dataset.axis!, b.dataset.value ?? "");
    });
    el.addEventListener("click", (e) => {
      const f = (e.target as HTMLElement).closest<HTMLElement>("[data-mfield]");
      if (!f || !this.spec?.onField || this.state !== "choose") return;
      if (f.getAttribute("aria-disabled") === "true") return void sfx("denied");
      if (this.spec.onField(f)) {
        this.selKey = null;
        this.lastRefusal = null;
        sfx("tick", 0.6);
        this.render();
        el.querySelector<HTMLElement>(`[data-mfield="${f.dataset.mfield}"]${f.dataset.v !== undefined ? `[data-v="${f.dataset.v}"]` : ""}`)?.focus({ preventScroll: true });
      }
    });
    el.addEventListener("ll-commit", (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>("[data-msh]");
      if (!t) return;
      if (t.dataset.msh === "close") this.close("commit");
      if (t.dataset.msh === "commit") void this.commit();
    });
  }

  get isOpen(): boolean {
    return !!this.host.desk?.isOpen(this.el) || (!this.host.desk && !this.el.hidden);
  }
  get current(): SheetSpec | null {
    return this.spec;
  }

  open(spec: SheetSpec): void {
    clearTimeout(this.away);
    this.spec = spec;
    this.state = "choose";
    this.doneLine = null;
    this.lastRefusal = null;
    this.verdict = null;
    this.sel = {};
    this.selKey = spec.start ? lineKey(spec.start) : null;
    const lines = spec.lines();
    const start = (this.selKey && lines.find((l) => lineKey(l) === this.selKey)) || lines.find((l) => l.available !== false) || lines[0] || null;
    if (start) this.adopt(start);
    this.render();
    if (this.host.desk) {
      if (!this.host.desk.isOpen(this.el))
        this.host.desk.open(this.el, {
          kind: "doc",
          parent: this.host.parent,
          label: spec.title,
          focus: "[data-msh=commit]:not([aria-disabled=true]), [role=radio][aria-checked=true], [data-msh=close]",
          onClose: () => {
            setTimeout(() => this.onClosed?.(), 0);
            return true;
          },
        });
    } else this.el.hidden = false;
  }

  close(reason = "code"): void {
    if (this.host.desk) this.host.desk.close(this.el, { reason });
    else {
      this.el.hidden = true;
      this.onClosed?.();
    }
  }

  /** The view changed: re-read the lines and the facts (the selection follows its line when it is still offered). */
  refresh(): void {
    if (!this.spec || !this.isOpen || this.state === "busy") return;
    // a stamp being held (or raised, or striking) is never redrawn under the player's finger: other players' actions
    // bring new views at any moment in a room game; the sheet catches up once the stamp is let go
    const st = this.el.querySelector<HTMLElement>("#bkmShStamp");
    if (st && /\bis-(holding|armed|strike|return)\b/.test(st.className)) {
      clearTimeout(this.later);
      this.later = setTimeout(() => this.refresh(), 250);
      return;
    }
    this.render();
  }
  private later: ReturnType<typeof setTimeout> | undefined;

  // ------------------------------------------------------------------ selection

  private axes(): SheetAxis[] {
    return this.spec?.axes ?? [{ label: "", key: (d) => lineKey(d), text: (d) => d.label }];
  }

  private adopt(line: DocketItem): void {
    this.selKey = lineKey(line);
    for (const a of this.axes()) this.sel[a.label] = a.key(line);
  }

  private pick(axisLabel: string, value: string): void {
    if (this.state !== "choose") return;
    const axes = this.axes();
    const i = axes.findIndex((a) => a.label === axisLabel);
    if (i < 0) return;
    this.sel[axisLabel] = value;
    const lines = this.spec!.lines();
    // keep the earlier axes, take this value, and the first line that matches (prefer an available one)
    const match = (l: DocketItem) => axes.slice(0, i + 1).every((a) => a.key(l) === this.sel[a.label]);
    const exact = lines.filter((l) => axes.every((a) => a.key(l) === this.sel[a.label]));
    const pool = exact.length ? exact : lines.filter(match);
    const line = pool.find((l) => l.available !== false) ?? pool[0];
    if (line) this.adopt(line);
    this.lastRefusal = null;
    sfx("tick", 0.6);
    this.render();
  }

  private selected(lines: DocketItem[]): DocketItem | null {
    const byKey = this.selKey ? lines.find((l) => lineKey(l) === this.selKey) : undefined;
    if (byKey) return byKey;
    const axes = this.axes();
    const near = lines.filter((l) => axes.length > 1 && axes[0]!.key(l) === this.sel[axes[0]!.label]);
    const line = near.find((l) => l.available !== false) ?? lines.find((l) => l.available !== false) ?? lines[0] ?? null;
    if (line) this.adopt(line);
    return line;
  }

  // ------------------------------------------------------------------ rendering

  private render(): void {
    const spec = this.spec;
    if (!spec) return;
    const lines = spec.lines();
    let line = this.state === "done" ? this.doneLine : this.selected(lines);
    // a line written from the fields: the engine's dry run greys it with the engine's reason
    if (spec.check && line && this.state === "choose" && line.available !== false) {
      const key = lineKey(line);
      if (this.verdict?.key === key) {
        if (this.verdict.msg) line = { ...line, available: false, reason: this.verdict.msg };
      } else if (this.host.check && this.asking !== key) {
        this.asking = key;
        void this.host.check(line.action).then((r) => {
          if (this.asking !== key) return;
          this.asking = "";
          this.verdict = { key, msg: r && !r.ok ? r.message : "" };
          if (r && !r.ok && this.spec === spec && this.state === "choose") this.render();
        });
      }
    }
    const axes = this.axes();
    let keys = "";
    if (this.state === "choose" && lines.length > 1) {
      keys = axes
        .map((a, i) => {
          const pool = lines.filter((l) => axes.slice(0, i).every((b) => b.key(l) === this.sel[b.label]));
          const seen = new Map<string, DocketItem[]>();
          for (const l of pool) {
            const k = a.key(l);
            seen.set(k, [...(seen.get(k) ?? []), l]);
          }
          if (seen.size < 2 && axes.length > 1) return "";
          const btns = [...seen.entries()]
            .map(([k, ls]) => {
              const off = ls.every((l) => l.available === false);
              return `<button class="ll-regkey" type="button" role="radio" data-value="${esc(k)}" aria-checked="${this.sel[a.label] === k}"${off ? ` data-tag-why="${esc(ls[0]!.reason ?? "")}"` : ""}>${esc(a.text(ls[0]!))}</button>`;
            })
            .join("");
          return `<div class="bkm-formrow">${a.label ? `<span class="bkm-field__label">${esc(a.label)}</span>` : ""}<div class="ll-regkeys bkm-seg${seen.size > 4 ? " is-many" : ""}" role="radiogroup" data-axis="${esc(a.label)}" aria-label="${esc(a.label || "Choose")}">${btns}</div></div>`;
        })
        .join("");
    }
    const pv = this.lastRefusal
      ? { html: `<b>${esc(line?.label ?? "")}</b>. ${esc(this.lastRefusal)}`, refused: true }
      : this.state === "done" && line
        ? { html: `<b>${esc(spec.doneText ? spec.doneText(line) : line.label)}</b>.`, refused: false }
        : previewHTML(line);
    const st = line ? spec.stamp(line) : { kind: "approved", verb: "STAMP" };
    const off = !line || line.available === false;
    this.el.innerHTML = `<div class="ll-clip" aria-hidden="true"></div>
      <header class="sh-head"><div><div class="ll-eyebrow">${esc(spec.eyebrow)}</div><h2 id="bkmShTitle">${esc(spec.title)}</h2></div>
        <div class="ll-fileno">${esc(spec.ref ?? "")}</div></header>
      <div class="sh-body">
        <div class="sh-left">
          <ul class="ll-leaders bkm-facts">${spec.facts()}</ul>
          ${this.state === "choose" && spec.fields ? `<div class="bkm-fields">${spec.fields()}</div>` : ""}
          ${keys}
          <div class="ll-preview${pv.refused ? " is-refused" : ""}" id="bkmShPv" aria-live="polite">${pv.html}</div>
        </div>
        <div class="sh-right">
          <div class="ll-target bkm-target" id="bkmShTarget"><span class="ll-target__cap">${esc(this.state === "done" ? "" : spec.caption ?? "The stamp lands here")}</span></div>
          ${this.state === "done" ? "" : `<button class="bkm-stamp" type="button" id="bkmShStamp" data-msh="commit" data-own-press></button>`}
        </div>
      </div>
      <footer class="sh-foot"><span class="hint">${this.state === "done" ? "Filed in the Book." : off ? "" : "Hold the stamp until the face is inked."}</span>
        <div class="right"><button class="ll-sec ll-sec--m" type="button" data-msh="close"><span class="ll-sec__t">${this.state === "done" ? "Done" : "Cancel"}</span><span class="ll-keycap">Esc</span></button></div></footer>`;
    hydrate(this.el);
    if (this.state === "done") {
      // the decision's impression stays on the sheet (drawn again: the sheet's markup was re-read from the new view)
      const tg = this.el.querySelector<HTMLElement>("#bkmShTarget");
      if (tg && line) {
        tg.classList.add("is-struck");
        try {
          Stamps()?.impress?.(tg, st.kind, { amount: st.amount || undefined, sound: false, slam: false, ghost: false, rough: false, at: { x: "50%", y: "50%" } });
        } catch {
          /* the impression is a nicety */
        }
      }
      return;
    }
    const btn = this.el.querySelector<HTMLElement>("#bkmShStamp");
    if (!btn || !line) return;
    const ctl = stamper(btn, {
      kind: st.kind,
      verb: st.verb,
      amount: st.amount ?? "",
      danger: !!st.danger,
      target: "#bkmShTarget",
      onStrike: () => void this.commit(),
    });
    this.ctl = ctl;
    if (!ctl) {
      // no kit v2: a plain button
      btn.className = "ll-btn";
      btn.textContent = `${st.verb}${st.amount ? " " + st.amount : ""}`;
      if (off) btn.setAttribute("aria-disabled", "true");
      btn.addEventListener("click", () => void this.commit());
    } else if (off) ctl.disable(line.reason ?? "Not available now");
  }

  // ------------------------------------------------------------------ acting

  private async commit(): Promise<void> {
    if (!this.spec || this.state !== "choose") return;
    const line = this.selected(this.spec.lines());
    if (!line || line.available === false || (this.spec.check && this.verdict?.key === lineKey(line) && this.verdict.msg)) {
      sfx("denied");
      return;
    }
    this.state = "busy";
    const c0 = this.host.cash();
    let r: ProposeResult;
    try {
      r = await this.host.propose(line.action);
    } catch (e) {
      r = { ok: false, code: "ERROR", message: e instanceof Error ? e.message : String(e) } as ProposeResult;
    }
    if (!r.ok) {
      this.state = "choose";
      this.lastRefusal = (r as { message?: string }).message ?? "Refused";
      sfx("denied");
      this.render();
      return;
    }
    await this.host.idle();
    this.state = "done";
    this.doneLine = line;
    this.render();
    const d = this.host.cash() - c0;
    const cashEl = this.el.querySelector<HTMLElement>("[data-shcash]");
    if (d && cashEl) {
      try {
        Kit()?.floatNum?.(cashEl, d / 100, { onPaper: true });
        sfx(d > 0 ? "coins" : "flutter", 3);
      } catch {
        /* the float is a nicety */
      }
    }
    this.el.querySelector<HTMLElement>("[data-msh=close]")?.focus({ preventScroll: true });
    // like the deal sheet and City Hall's sheets, a sheet whose stamp the engine took puts itself away once the
    // impression has landed: the page beneath shows the result, and its keys are free again (Done or Esc does it sooner)
    const spec = this.spec;
    clearTimeout(this.away);
    this.away = setTimeout(() => {
      if (this.spec === spec && this.state === "done" && this.isOpen) this.close("commit");
    }, calm() ? 250 : 1100);
  }
  private away: ReturnType<typeof setTimeout> | undefined;
}
