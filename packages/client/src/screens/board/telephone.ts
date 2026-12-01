/**
 * The telephone (rules edition 3, docs/MAYORALTY.md §5.2): an onion-skin sheet over whatever the player is looking at.
 *
 * Registered as the "telephone" screen: ctx.open("telephone", {tool?, square?, ward?, opener?}). Any element with a
 * `data-telephone` attribute opens it in place, pre-filled from that attribute (phoneAttr below): a rival's street
 * card, a ward, the Scandal page, an Investigation card, the Harbourmaster's page. Nothing routes elsewhere.
 *
 * Three calls, each one of the engine's Docket lines (politics/dark): Ask for H., the Mission, the Chief. Each shows
 * its term sentences, its cost and its fixed rule chance of coming out; the footer states what happens if it does.
 * The call is placed with the red hold key (the deal sheets' hold-to-stamp, in red ink); the sheet then turns over
 * to the receipt. A greyed call keeps the engine's reason. The exposure roll is never in the view, so never here.
 */
import { florins } from "../../game/money";
import { registerScreen, type ScreenContext } from "../../game/screens";
import type { SeatView } from "../../source/types";
import { CLOSE, holdHTML } from "../deals/art";
import { $, hydrate, LL, sfx } from "../deals/kitx";
import "../deals/deals.css";
import "./politics.css";
import { callingAbout, phoneSheet, receiptLines, TOOLS, type CallRecord, type DarkTool, type PhoneArg, type PhoneCall } from "./telephone-model";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const fl = (c: number) => florins(c);

/** The calls this page saw the player make (its own politics/darkCall events), for "Your calls". */
export const seenCalls: CallRecord[] = [];

/** A `data-telephone` value: "tool=arson;square=12", "ward=3", "tool=police", or "" (the sheet picks). */
export function phoneAttr(arg: Omit<PhoneArg, "opener">): string {
  const p: string[] = [];
  if (arg.tool) p.push(`tool=${arg.tool}`);
  if (typeof arg.square === "number") p.push(`square=${arg.square}`);
  if (typeof arg.ward === "number") p.push(`ward=${arg.ward}`);
  return p.join(";");
}
export function parsePhoneAttr(s: string | null | undefined): PhoneArg {
  const out: PhoneArg = {};
  for (const kv of String(s ?? "").split(";")) {
    const [k, v] = kv.split("=");
    if (k === "tool" && (v === "arson" || v === "strike" || v === "police")) out.tool = v;
    else if (k === "square" && v !== undefined && /^\d+$/.test(v)) out.square = Number(v);
    else if (k === "ward" && v !== undefined && /^\d+$/.test(v)) out.ward = Number(v);
  }
  return out;
}

export function createTelephone(ctx: ScreenContext) {
  const el = document.createElement("section");
  el.className = "tp-root";
  el.id = "tpSheet";
  el.setAttribute("data-ll-panel", "");
  el.setAttribute("aria-labelledby", "tpT");
  el.hidden = true;
  ctx.mount.appendChild(el);

  let isOpen = false;
  let arg: PhoneArg = {};
  let selected: DarkTool = "police";
  let picks: Partial<Record<DarkTool, number | null>> = {};
  let receipt: { call: PhoneCall; lines: string[] } | null = null;
  let busy = false;
  let note = "";
  let later: ReturnType<typeof setTimeout> | undefined;

  const view = () => ctx.view();

  function sheet(v: SeatView) {
    const s = phoneSheet(v, arg, picks);
    return { calls: s.calls, call: s.calls.find((c) => c.tool === selected) ?? s.calls[0]! };
  }

  function callHTML(c: PhoneCall): string {
    const sel = c.tool === selected;
    const off = !!c.reason;
    const pick =
      c.targets.length > 1 && sel
        ? `<label class="tp-pick"><span class="sr">${c.tool === "arson" ? "The lot" : "The ward"}</span><select class="dl-sel" data-tp-pick="${c.tool}">${c.targets
            .map((t) => `<option value="${t.value}"${t.value === c.target ? " selected" : ""}>${esc(t.label)}${t.available ? "" : " (not open)"}</option>`)
            .join("")}</select></label>`
        : "";
    return `<div class="tp-call${sel ? " is-sel" : ""}${off ? " is-off" : ""}" role="radio" tabindex="${sel ? 0 : -1}" aria-checked="${sel}" data-tp-tool="${c.tool}">
      <span class="tp-dot" aria-hidden="true"></span>
      <div class="tp-main"><div class="tp-row"><b>${esc(c.ask)} · <span class="tp-num">${esc(c.number)}</span></b><span class="tp-cost">${esc(fl(c.cost))}</span></div>
        ${pick}<p class="tp-terms">${c.terms.map(esc).join(" ")} <span class="tp-chance">${esc(c.chance)}</span></p>
        ${off ? `<p class="tp-why">${esc(c.reason)}</p>` : ""}</div></div>`;
  }

  function render() {
    const v = view();
    if (!v) return;
    const close = `<button class="ll-ibtn ll-ibtn--s ll-ibtn--knob tp-close" type="button" id="tpClose" aria-label="Hang up" data-tag="Hang up" data-tag-key="Esc">${CLOSE}</button>`;
    if (receipt) {
      el.innerHTML = `<article class="tp-sheet ll-paper ll-paper--onion is-receipt" data-surface="paper">${close}
        <header class="tp-hd"><h2 class="ll-d2" id="tpT">The telephone</h2><span class="tp-off">off the books</span></header>
        <p class="tp-op">Porthaven Central. Your call is through.</p>
        <ul class="tp-receipt">${receipt.lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>
        <div class="tp-ft"><span></span><button class="ll-btn ll-btn--sm ll-btn--secondary" type="button" id="tpDone">Hang up</button></div></article>`;
      hydrate(el);
      return;
    }
    const { calls, call } = sheet(v);
    const off = call.reason ?? (call.line ? null : "Not open to you now.");
    el.innerHTML = `<article class="tp-sheet ll-paper ll-paper--onion" data-surface="paper">${close}
      <header class="tp-hd"><h2 class="ll-d2" id="tpT">The telephone</h2><span class="tp-off">off the books</span></header>
      <p class="tp-op"><span aria-hidden="true">☎</span> Porthaven Central. Number, please.</p>
      <p class="tp-about">Calling about: <b>${esc(callingAbout(v, call))}</b></p>
      <div class="tp-calls" role="radiogroup" aria-label="The call">${calls.map(callHTML).join("")}</div>
      <div class="tp-ft"><p class="tp-cons">${esc(call.consequence)}</p>${holdHTML("tpHold", "PLACED", "red", "Hold to place the call", off)}</div>
      <p class="dl-err tp-err" role="alert">${esc(note)}</p></article>`;
    hydrate(el);
    wireHold();
  }

  function wireHold() {
    const b = $<HTMLElement>("#tpHold", el);
    if (!b) return;
    const done = () => {
      if (b.getAttribute("aria-disabled") === "true") return;
      b.classList.add("is-strike");
      void place();
    };
    const S = LL()?.stamps;
    if (S?.hold) {
      let fired = false;
      S.hold(b, { onComplete: () => !fired && ((fired = true), done()) });
      return;
    }
    // without the kit's hold engine: a plain hold (a timer only while the key is down)
    let t: ReturnType<typeof setTimeout> | undefined;
    const up = () => {
      clearTimeout(t);
      b.classList.remove("is-holding");
    };
    b.addEventListener("pointerdown", () => {
      if (b.getAttribute("aria-disabled") === "true") return;
      b.classList.add("is-holding");
      t = setTimeout(() => {
        b.classList.remove("is-holding");
        done();
      }, 900);
    });
    b.addEventListener("pointerup", up);
    b.addEventListener("pointerleave", up);
    b.addEventListener("pointercancel", up);
  }

  async function place() {
    const v = view();
    if (!v || busy) return;
    const { call } = sheet(v);
    if (!call.line || call.reason) return;
    busy = true;
    note = "";
    let r;
    try {
      r = await ctx.propose(call.line.action);
    } catch (e) {
      r = { ok: false as const, code: "ERROR", message: e instanceof Error ? e.message : String(e) };
    }
    busy = false;
    if (!r.ok) {
      note = r.message;
      sfx("denied");
      render();
      return;
    }
    receipt = { call, lines: receiptLines(v, call) };
    sfx("paper");
    render();
    $<HTMLElement>("#tpDone", el)?.focus({ preventScroll: true });
  }

  function select(tool: DarkTool) {
    if (tool === selected || receipt) return;
    selected = tool;
    note = "";
    sfx("tick", 1.1);
    render();
    $<HTMLElement>(`[data-tp-tool="${tool}"]`, el)?.focus({ preventScroll: true });
  }

  el.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("select,option,.dl-hold")) return;
    if (t.closest("#tpClose") || t.closest("#tpDone")) return close();
    const row = t.closest<HTMLElement>("[data-tp-tool]");
    if (row) select(row.dataset.tpTool as DarkTool);
  });
  el.addEventListener("ll-commit", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("#tpClose") || t.closest("#tpDone")) close();
  });
  el.addEventListener("change", (e) => {
    const s = (e.target as HTMLElement).closest<HTMLSelectElement>("[data-tp-pick]");
    if (!s) return;
    picks = { ...picks, [s.dataset.tpPick as DarkTool]: Number(s.value) };
    note = "";
    render();
    $<HTMLElement>(`[data-tp-pick="${s.dataset.tpPick}"]`, el)?.focus({ preventScroll: true });
  });
  el.addEventListener("keydown", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-tp-tool]");
    if (!row || receipt) return;
    const i = TOOLS.indexOf(row.dataset.tpTool as DarkTool);
    if (e.key === "ArrowDown" || e.key === "ArrowRight") select(TOOLS[(i + 1) % TOOLS.length]!);
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft") select(TOOLS[(i + TOOLS.length - 1) % TOOLS.length]!);
    else return;
    e.preventDefault();
  });

  function open(a?: unknown) {
    const v = view();
    if (!v) return;
    const o = (a ?? {}) as PhoneArg;
    arg = { ...(o.tool ? { tool: o.tool } : {}), ...(typeof o.square === "number" ? { square: o.square } : {}), ...(typeof o.ward === "number" ? { ward: o.ward } : {}) };
    selected = phoneSheet(v, arg).selected;
    picks = {};
    receipt = null;
    note = "";
    render();
    if (!isOpen) {
      isOpen = true;
      el.hidden = false;
      const top = ctx.desk?.top() as { el?: HTMLElement } | null | undefined;
      ctx.desk?.open(el, {
        kind: "doc",
        opener: o.opener ?? null,
        ...(top?.el && top.el !== el ? { parent: top.el } : {}),
        onClose: () => {
          isOpen = false;
          receipt = null;
          el.hidden = true;
        },
      });
      sfx("paper");
    }
    setTimeout(() => $<HTMLElement>(`[data-tp-tool="${selected}"]`, el)?.focus({ preventScroll: true }), 0);
  }
  function close() {
    if (isOpen) ctx.desk?.close(el, { reason: "x" });
  }

  // any [data-telephone] key opens the sheet where it is, pre-filled
  const opener = (e: Event) => {
    const t = (e.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-telephone]");
    if (!t || t.getAttribute("aria-disabled") === "true") return;
    e.preventDefault();
    e.stopPropagation();
    if (isOpen && !receipt) return;
    open({ ...parsePhoneAttr(t.dataset.telephone), opener: t });
  };
  document.addEventListener("ll-commit", opener, true);
  document.addEventListener("click", opener, true);

  // the player's own calls, as they are made (the view may not keep them: they are secret from everyone else)
  ctx.animators.on("politics/darkCall", (ev) => {
    const e = ev as unknown as { seat: string; tool: DarkTool; target: number | null; cents: number };
    const v = view();
    if (!v || e.seat !== ctx.seat) return;
    const q = (v.state as unknown as { clock: { quarter: number } }).clock.quarter;
    if (!seenCalls.some((c) => c.quarter === q && c.tool === e.tool)) seenCalls.push({ tool: e.tool, target: e.target, quarter: q, cents: e.cents });
  });
  ctx.bus.on("batch", ({ batch }) => {
    if (batch.reset) seenCalls.length = 0;
  });

  return {
    onView() {
      if (!isOpen || busy) return;
      clearTimeout(later);
      // never redraw under a held key
      if (el.querySelector(".is-holding, .is-armed, .is-strike")) {
        later = setTimeout(() => isOpen && !busy && render(), 250);
        return;
      }
      render();
    },
    open,
    close,
    isOpen: () => isOpen,
    debug: () => {
      const v = view();
      return v ? { selected, receipt: receipt?.lines ?? null, calls: sheet(v).calls.map((c) => ({ tool: c.tool, target: c.target, reason: c.reason, line: !!c.line })) } : null;
    },
  };
}

registerScreen({
  id: "telephone",
  title: "The telephone (the dark tools)",
  order: 470,
  init(ctx) {
    if (!ctx.desk) return {};
    try {
      const t = createTelephone(ctx);
      (window as unknown as { __telephone?: unknown }).__telephone = t;
      return t;
    } catch (e) {
      console.error("[telephone] failed to start", e);
      return {};
    }
  },
});
