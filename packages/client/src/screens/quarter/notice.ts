/**
 * Bankruptcy, as the Receiver's notices: a short pinned notice when a rival goes under (it plays on the board and
 * goes), and a letter when the player does (it waits for them: watch the table play on, the main menu, or a new
 * game). Facts only: who, when, what the engine wrote off and what the Receiver paid each creditor.
 */
import { florins } from "../../game/money";
import type { PanelDesk } from "../../game/kit";
import { portraits } from "./end";

/* eslint-disable @typescript-eslint/no-explicit-any */
const W = () => window as any;
const K = () => W().Kit;
const LLx = () => W().LL;
const h = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const sfx = (n: string, ...a: unknown[]) => {
  try {
    K()?.sfx?.[n]?.(...a);
  } catch {
    /* sound is a nicety */
  }
};

export interface BankruptFacts {
  name: string;
  ink: string;
  portrait: string;
  date: string;
  writtenOff: number | null;
  /** The Receiver's payments, in the order of the waterfall. */
  paid: Array<{ claim: string; label?: string; claimCents: number; paid: number }>;
  /** Rules edition 3 or later: the game ends on a Mayor or on the last solvent magnate, and nothing else. */
  mayoralty?: boolean;
}

const CLAIM: Record<string, string> = { secured: "Secured creditors", tax: "Tax arrears", judgment: "Court judgments", unsecured: "Unsecured creditors", subordinated: "Subordinated claims" };
const claimName = (c: string) => CLAIM[c] ?? c.charAt(0).toUpperCase() + c.slice(1).replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();

export class Notices {
  private pin: HTMLElement;
  readonly letter: HTMLElement;
  private pinT: ReturnType<typeof setTimeout> | undefined;
  private resolve: ((choice: "watch" | "menu" | "again") => void) | null = null;

  constructor(
    host: HTMLElement,
    private desk: () => PanelDesk | null,
  ) {
    this.pin = document.createElement("aside");
    this.pin.className = "qz-pin ll-paper";
    this.pin.setAttribute("role", "status");
    this.pin.setAttribute("aria-live", "polite");
    host.appendChild(this.pin);
    this.letter = document.createElement("section");
    this.letter.className = "qz-bust ll-paper";
    this.letter.id = "qzBust";
    this.letter.setAttribute("aria-labelledby", "qzBustTitle");
    this.letter.setAttribute("data-ll-panel", "");
    this.letter.hidden = true;
    host.appendChild(this.letter);
  }

  /** A rival goes to the Receiver: a notice pinned over the board for `ms`. */
  async rival(f: BankruptFacts, wait: (ms: number) => Promise<void>, instant: boolean): Promise<void> {
    clearTimeout(this.pinT);
    this.pin.innerHTML = `<span class="ll-clip" aria-hidden="true"></span>
      <div class="pin-row"><span class="por" data-por="${h(f.portrait)}"></span><div>
        <span class="ll-eyebrow">Notice from the Receiver · ${h(f.date)}</span>
        <h3>${h(f.name)} <span class="qz-inkflag" style="--c:${h(f.ink)}"></span> is bankrupt</h3>
        <p>${f.writtenOff ? `${florins(f.writtenOff)} of debt written off. ` : ""}The estate’s deeds go to auction; the seat leaves the table.</p></div></div>
      <span class="pin-imp"></span>`;
    portraits(this.pin);
    try {
      LLx()?.stamps?.impress?.(this.pin.querySelector(".pin-imp"), "bankrupt", { static: true, width: 150, tilt: -8, ghost: false, slam: true, label: "Bankrupt" });
    } catch {
      /* the stamp is a flourish */
    }
    this.pin.classList.add("is-on");
    if (instant) {
      // the player is skipping to their turn: the notice still goes up, but it holds nothing up
      this.pinT = setTimeout(() => this.pin.classList.remove("is-on"), 3600);
      return;
    }
    sfx("paper");
    await wait(2800);
    this.pin.classList.remove("is-on");
    await wait(250);
  }

  /** The player goes to the Receiver: a letter that waits for their choice. */
  mine(f: BankruptFacts): Promise<"watch" | "menu" | "again"> {
    const rows = f.paid.length
      ? `<ul class="ll-leaders bust-led">${f.paid
          .map((p) => `<li><span>${h(p.label ?? claimName(p.claim))}<small>claimed ${florins(p.claimCents, { pence: "always" })}</small></span><span class="ll-dots"></span><span>${florins(p.paid, { pence: "always" })} paid</span></li>`)
          .join("")}</ul>`
      : "";
    this.letter.innerHTML = `<span class="ll-clip" aria-hidden="true"></span>
      <div class="ll-eyebrow">The Office of the Receiver · ${h(f.date)}</div>
      <h2 class="ll-d2" id="qzBustTitle">In the Matter of ${h(f.name)}</h2>
      <p class="ll-body">Your estate is in the Receiver’s hands and you leave the table. ${f.writtenOff ? `<b>${florins(f.writtenOff, { pence: "always" })}</b> of debt was written off.` : ""}</p>
      ${rows}
      <p class="ll-body bust-note">${f.mayoralty ? "The rivals play on until one is elected Mayor of Porthaven, or one magnate is left solvent." : "The rivals play on until one magnate is left, or an instant victory ends the game."}</p>
      <span class="bust-imp"></span>
      <div class="btns">
        <button class="ll-sec ll-sec--m" type="button" id="qzBustMenu"><span class="ll-sec__t">Main menu</span></button>
        <button class="ll-sec ll-sec--m" type="button" id="qzBustAgain"><span class="ll-sec__t">New game</span></button>
        <button class="ll-btn" type="button" id="qzBustWatch" data-ll-autofocus>Watch the table <span class="ll-keycap">⏎</span></button>
      </div>`;
    const L = LLx();
    L?.buttons?.init?.(this.letter);
    try {
      L?.stamps?.impress?.(this.letter.querySelector(".bust-imp"), "bankrupt", { static: true, width: 190, tilt: -7, ghost: false, slam: true, label: "Bankrupt" });
    } catch {
      /* the stamp is a flourish */
    }
    const done = new Promise<"watch" | "menu" | "again">((res) => (this.resolve = res));
    const pick = (c: "watch" | "menu" | "again") => () => {
      const r = this.resolve;
      this.resolve = null;
      const d = this.desk();
      if (d?.isOpen(this.letter)) d.close(this.letter, { reason: "commit" });
      r?.(c);
    };
    this.letter.querySelector("#qzBustMenu")!.addEventListener("ll-commit", pick("menu"));
    this.letter.querySelector("#qzBustAgain")!.addEventListener("ll-commit", pick("again"));
    const watch = this.letter.querySelector<HTMLElement>("#qzBustWatch")!;
    if (L?.press) L.press(watch, { sound: "click", onCommit: pick("watch") });
    else watch.addEventListener("click", pick("watch"));
    this.letter.hidden = false;
    this.desk()?.open(this.letter, {
      kind: "letter",
      label: "Bankrupt",
      onClose: (reason: string) => {
        if (reason === "commit" || reason === "code") return true;
        // Esc, the veil or a right-click: the same as Watch the table
        const r = this.resolve;
        this.resolve = null;
        r?.("watch");
        return true;
      },
    });
    sfx("thud", 0.4);
    return done;
  }

  /** A load or a new game supersedes an open letter. */
  abort(): void {
    const r = this.resolve;
    this.resolve = null;
    const d = this.desk();
    if (d?.isOpen(this.letter)) d.close(this.letter, { reason: "code", sound: false });
    this.pin.classList.remove("is-on");
    r?.("watch");
  }
}
