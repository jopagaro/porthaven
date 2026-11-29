/**
 * The pause board (docs/ui/pause-end.html: title.html's tenant directory, hung over the city), its Settings sheet
 * and the leave card. Esc with nothing open, or the HUD's menu key, opens it.
 *
 *   I   Resume            back to the table
 *   II  Save the Ledger   writes the Continue slot and offers the save as a file
 *   III Settings          sound (kit v2's one mute and the four faders), animations (off / on), calm motion, the
 *                         rivals' pace
 *   IV  Main Menu         the leave card, then Quit (the game is saved on the way out)
 *
 * In a LAN game (a room): Save is the host's alone (the room's game as a file; guests do not see it), and the leave
 * card says what leaving a room does (the chair stays this window's; see multiplayer/entry.ts leaveRoom).
 *
 * Settings are per machine: the volumes and motion are title.html's own "ll.prefs" record (so the title and the game
 * agree), the mute is kit v2's "ll-muted", the rivals' pace and the animations are the game's play settings
 * (ctx.setSetting; "ll.play").
 */
import { exportSave } from "../../game/saves";
import type { ScreenContext } from "../../game/screens";
import type { SeatView } from "../../source/types";
import { instantMotion } from "../../game/motion";
import { roman } from "./edition";

/* eslint-disable @typescript-eslint/no-explicit-any */
const W = () => window as any;
const K = () => W().Kit;
const LLx = () => W().LL;
const later = (fn: () => void, ms: number) => setTimeout(fn, ms);
const calm = () => !!(K()?.reduced || document.documentElement.classList.contains("ll-rm") || instantMotion());
const sfx = (n: string, ...a: unknown[]) => {
  try {
    K()?.sfx?.[n]?.(...a);
  } catch {
    /* sound is a nicety */
  }
};

// ------------------------------------------------------------------ the shared preferences (title.html's "ll.prefs")
export interface Prefs {
  master: number;
  music: number;
  amb: number;
  sfx: number;
  motion: "full" | "reduced";
}
const PREFS_KEY = "ll.prefs";
const DEFAULTS: Prefs = { master: 80, music: 35, amb: 65, sfx: 80, motion: "full" };
export function readPrefs(): Prefs & Record<string, unknown> {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    const o = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    return { ...DEFAULTS, ...o, motion: o.motion === "reduced" ? "reduced" : "full" } as Prefs & Record<string, unknown>;
  } catch {
    return { ...DEFAULTS };
  }
}
function writePrefs(p: Prefs & Record<string, unknown>): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* a convenience */
  }
}
/** Apply the volumes and the motion to every sound bank and family (kit v2's one calm switch). */
export function applyPrefs(p: Prefs): void {
  const k = K();
  try {
    k?.audio?.setVolume?.(p.master / 100);
    W().PorthavenAudio?.setVolumes?.({ master: p.master / 100, music: p.music / 100, ambience: p.amb / 100, sfx: p.sfx / 100 });
  } catch {
    /* sound is a nicety */
  }
  if (p.motion === "reduced") LLx()?.setCalm?.(true);
  else if (LLx()?._calmForced) LLx()?.setCalm?.(null);
}

const PLAQUES = [
  { id: "resume", n: "Resume", sub: "Back to the table · Esc", d: "Back to the table, where you left it." },
  { id: "save", n: "Save the Ledger", sub: "The Continue slot, and a file", d: "File the ledger in the Continue slot now, and take a copy as a file. The game also saves itself whenever it comes back to you." },
  { id: "settings", n: "Settings", sub: "Sound, motion, the rivals' pace", d: "Sound, motion, and how your rivals' turns play out on the board." },
  { id: "almanac", n: "The Almanac", sub: "The rules, chapter by chapter", d: "The Porthaven Almanac: every rule of the game in thirteen chapters and a glossary." },
  { id: "menu", n: "Main Menu", sub: "Back to the Customs House", d: "Leave the table for the main menu. The game is saved on the way out, and Continue brings you straight back." },
] as const;
type Plaque = { id: (typeof PLAQUES)[number]["id"]; n: string; sub: string; d: string };

/** The pause board's plaques for this game: solo, a room's host, or a room's guest (no Save). */
export function plaquesFor(room: boolean, host: boolean): Plaque[] {
  if (!room) return [...PLAQUES];
  return PLAQUES.flatMap((m): Plaque[] => {
    if (m.id === "save")
      return host ? [{ ...m, sub: "The table's game, as a file", d: "Take a copy of the table's game as a file on this Mac. The table also saves itself at every quarter end." }] : [];
    if (m.id === "menu")
      return [
        {
          ...m,
          d: host
            ? "Leave the table for the main menu. The table stays open on this Mac while the app runs; the AI plays your chair while you are away, and Play with Friends › Rejoin takes it back."
            : "Leave the table for the main menu. Your chair stays yours: the AI plays it while you are away, and Play with Friends › Rejoin takes it back.",
        },
      ];
    return [m];
  });
}

const ANIM_NOTE = {
  off: "Nothing moves: the dice, the token, the Book's pages, the cards and the figures change at once. The press room, the street scenes and the harbour keep theirs.",
  on: "The desk animates: the dice tumble, tokens walk the Ring, pages turn, cards slide in and the figures roll.",
};

const PACE_NOTE = {
  normal: "Rivals' turns play out on the board at full length. Space skips to your turn.",
  fast: "Rivals' turns play out on the board at about a third of the time. Space skips to your turn.",
};

export class PauseMenu {
  readonly board: HTMLElement;
  readonly sheet: HTMLElement;
  readonly leave: HTMLElement;
  private pf = -1;
  private lastSave: string | null = null;
  private faders: Record<string, { set(v: number): void }> = {};
  private prefs = readPrefs();
  private readonly room: boolean;
  private readonly plaques: Plaque[];

  constructor(
    private ctx: ScreenContext,
    host: HTMLElement,
  ) {
    this.room = ctx.source.kind === "room";
    this.plaques = plaquesFor(this.room, !!(ctx.source as { isHost?: boolean }).isHost);
    this.board = document.createElement("section");
    this.board.className = "qz-pause";
    this.board.id = "qzPause";
    this.board.setAttribute("aria-labelledby", "qzPauseTitle");
    this.board.setAttribute("data-ll-panel", "");
    this.board.hidden = true;
    this.board.innerHTML = `<div class="board-body"><div class="board-inner">
        <div class="board-head"><div class="eb" id="qzPauseDate"></div><h2 id="qzPauseTitle">Paused</h2><div class="orn" aria-hidden="true"><i></i><b>✦</b><i></i></div></div>
        <div class="plaques" id="qzPlaques" role="menu" aria-label="Pause menu">${this.plaques.map(
          (m, i) => `<button class="plaque" type="button" role="menuitem" id="qzPl-${m.id}" data-i="${i}" aria-describedby="qzDescText">
          <i class="screw s1"></i><i class="screw s2"></i><i class="screw s3"></i><i class="screw s4"></i>
          <span class="num">${roman(i + 1)}</span><span class="lbl"><b>${m.n}</b><small id="qzPl-${m.id}-sub">${m.sub}</small></span><span class="arr" aria-hidden="true">▸</span></button>`,
        ).join("")}</div>
        <div class="board-foot" aria-hidden="true"><span><span class="ll-keycap">↑ ↓</span>Choose</span><span><span class="ll-keycap">⏎</span>Select</span><span><span class="ll-keycap">Esc</span>Resume</span><span><span class="ll-keycap">M</span>Mute</span></div>
      </div></div>
      <div class="qz-desc" id="qzDesc" aria-live="polite"><span id="qzDescText"></span></div>`;
    host.appendChild(this.board);

    this.sheet = document.createElement("section");
    this.sheet.className = "qz-sheet ll-paper";
    this.sheet.id = "qzSettings";
    this.sheet.setAttribute("aria-labelledby", "qzSetTitle");
    this.sheet.setAttribute("data-ll-panel", "");
    this.sheet.hidden = true;
    this.sheet.innerHTML = `<div class="ll-clip" aria-hidden="true"></div>
      <header class="sh-head"><div><div class="ll-eyebrow">The Harbour Office · kept for every game</div><h2 class="ll-d2" id="qzSetTitle">Settings</h2></div>
        <div class="ll-fileno">REF. SET-1<br><span class="ll-small" id="qzSetSaved">Changes apply at once</span></div></header>
      <div class="sh-body">
        <div class="set-col">
          <div class="set-h"><h3>Sound</h3><span>M mutes at any time</span></div>
          <div class="ll-console" role="group" aria-label="Volume faders"><div class="fader" id="qzVolMaster"></div><div class="fader" id="qzVolMusic"></div><div class="fader" id="qzVolHarbour"></div><div class="fader" id="qzVolEffects"></div></div>
          <div class="mute-row"><span id="qzSetMute"></span><p id="qzMuteNote"></p></div>
        </div>
        <div class="set-col">
          <div class="set-h"><h3>Display</h3><span>how the desk moves</span></div>
          <div class="set-row"><span class="ll-label" id="qzLblAnim">Animations</span>
            <div class="ll-regkeys" role="radiogroup" aria-labelledby="qzLblAnim" id="qzSetAnim">
              <button type="button" role="radio" aria-checked="true" data-value="off">Off</button>
              <button type="button" role="radio" aria-checked="false" data-value="on">On</button>
            </div>
            <p class="d" id="qzAnimNote"></p></div>
          <div class="set-row"><span class="ll-label" id="qzLblMotion">Motion</span>
            <div class="ll-regkeys" role="radiogroup" aria-labelledby="qzLblMotion" id="qzSetMotion">
              <button type="button" role="radio" aria-checked="true" data-value="full">Full motion</button>
              <button type="button" role="radio" aria-checked="false" data-value="reduced">Reduced</button>
            </div>
            <p class="d" id="qzMotionNote"></p></div>
        </div>
        <div class="set-col">
          <div class="set-h"><h3>Play</h3><span>the pace of the table</span></div>
          <div class="set-row"><span class="ll-label" id="qzLblPace">Rivals' turns</span>
            <div class="ll-regkeys" role="radiogroup" aria-labelledby="qzLblPace" id="qzSetPace">
              <button type="button" role="radio" aria-checked="true" data-value="normal">Normal</button>
              <button type="button" role="radio" aria-checked="false" data-value="fast">Fast</button>
            </div>
            <p class="d" id="qzPaceNote"></p></div>
        </div>
      </div>
      <footer class="sh-foot">
        <button class="ll-sec ll-sec--s" type="button" id="qzSetDefaults" data-tag="Restore defaults" data-tag-d="Every setting on this sheet back to how it came."><span class="ll-sec__t">Restore defaults</span></button>
        <div class="right"><button class="ll-btn" type="button" id="qzSetDone">Done <span class="ll-keycap">Esc</span></button></div>
      </footer>`;
    host.appendChild(this.sheet);

    this.leave = document.createElement("section");
    this.leave.className = "qz-leave ll-paper";
    this.leave.id = "qzLeave";
    this.leave.setAttribute("role", "alertdialog");
    this.leave.setAttribute("aria-labelledby", "qzLeaveTitle");
    this.leave.setAttribute("data-ll-panel", "");
    this.leave.hidden = true;
    this.leave.innerHTML = `<div class="ll-clip" aria-hidden="true"></div>
      <div class="ll-eyebrow">The Customs House · main menu</div>
      <h2 class="ll-d2" id="qzLeaveTitle">Leave the table?</h2>
      <p class="ll-body" id="qzLeaveBody"></p>
      <div class="btns">
        <button class="ll-sec ll-sec--m" type="button" id="qzLeaveStay"><span class="ll-sec__t">Stay at the table</span><span class="ll-keycap">Esc</span></button>
        <button class="ll-btn" type="button" id="qzLeaveGo">To the main menu</button>
      </div>`;
    host.appendChild(this.leave);

    this.wire();
  }

  private q<T extends HTMLElement = HTMLElement>(sel: string): T {
    return (this.board.querySelector<T>(sel) ?? this.sheet.querySelector<T>(sel) ?? this.leave.querySelector<T>(sel))!;
  }

  get isOpen(): boolean {
    return !!this.ctx.desk?.isOpen(this.board);
  }

  private wire(): void {
    const L = LLx();
    const plaques = [...this.board.querySelectorAll<HTMLElement>(".plaque")];
    const plaquesEl = this.q("#qzPlaques");
    plaques.forEach((p, i) => {
      p.addEventListener("mouseenter", () => this.focusPlaque(i, false));
      p.addEventListener("focus", () => this.focusPlaque(i, false));
      const go = () => void this.choose(this.plaques[i]!.id);
      if (L?.press) L.press(p, { sound: "clunk", onDown: () => this.pf !== i && this.focusPlaque(i, false), onCommit: go });
      else p.addEventListener("click", go);
    });
    plaquesEl.addEventListener("keydown", (e) => {
      const dir = ({ ArrowDown: 1, ArrowUp: -1 } as Record<string, number>)[e.key];
      if (!dir) return;
      e.preventDefault();
      this.focusPlaque(((this.pf < 0 ? 0 : this.pf) + dir + this.plaques.length) % this.plaques.length);
    });

    // settings: the mute knob (kit v2's one mute), the faders, the registers
    const mute = this.q("#qzSetMute");
    if (L?.buttons?.tpl?.key)
      mute.outerHTML = L.buttons.tpl.key({ id: "qzSetMute", size: "m", knob: 1, glyph: "mute", label: "Sound", tag: "Sound", body: "Mutes every sound at once.", key: "M", attrs: 'data-ll="mute"' });
    const FADERS: Array<[string, keyof Prefs, string, string]> = [
      ["qzVolMaster", "master", "Master", "Master volume"],
      ["qzVolMusic", "music", "Music", "Music volume"],
      ["qzVolHarbour", "amb", "Harbour", "Harbour ambience volume"],
      ["qzVolEffects", "sfx", "Effects", "Effects volume"],
    ];
    const ticks = [0, 25, 50, 75, 100].map((v) => ({ v, major: v % 50 === 0 }));
    for (const [id, key, name, label] of FADERS) {
      try {
        this.faders[id] = L.num.fader(this.q("#" + id), {
          label,
          name,
          min: 0,
          max: 100,
          step: 1,
          value: Number(this.prefs[key]),
          ticks,
          valueText: (v: number) => `${v} percent`,
          onInput: (v: number) => {
            (this.prefs as unknown as Record<string, unknown>)[key] = v;
            this.savePrefs();
          },
        });
      } catch {
        /* without the number-inputs family the fader stays empty */
      }
    }
    L?.hydrate?.(this.sheet);
    L?.buttons?.init?.(this.sheet);
    this.sheet.addEventListener("ll-change", (e) => {
      const t = e.target as HTMLElement;
      const value = (e as CustomEvent<{ value: string }>).detail?.value;
      if (t.closest("#qzSetAnim")) this.ctx.setSetting("animations", value === "on" ? "on" : "off");
      else if (t.closest("#qzSetMotion")) this.prefs.motion = value === "reduced" ? "reduced" : "full";
      else if (t.closest("#qzSetPace")) this.ctx.setSetting("pace", value === "fast" ? "fast" : "normal");
      else return;
      this.savePrefs();
    });
    const done = () => this.ctx.desk?.close(this.sheet, { reason: "commit" });
    if (L?.press) L.press(this.q("#qzSetDone"), { sound: "click", onCommit: done });
    else this.q("#qzSetDone").addEventListener("click", done);
    this.q("#qzSetDefaults").addEventListener("ll-commit", () => {
      this.prefs = { ...this.prefs, ...DEFAULTS };
      this.ctx.setSetting("pace", "normal");
      this.ctx.setSetting("animations", "off");
      this.savePrefs();
      sfx("paper");
    });
    document.addEventListener("ll-mute", () => this.syncSettings());

    // the leave card
    this.q("#qzLeaveStay").addEventListener("ll-commit", () => this.ctx.desk?.close(this.leave, { reason: "commit" }));
    const go = () => {
      sfx("whoosh");
      void this.ctx.quit();
    };
    if (L?.press) L.press(this.q("#qzLeaveGo"), { sound: "clunk", onCommit: go });
    else this.q("#qzLeaveGo").addEventListener("click", go);
  }

  private savePrefs(): void {
    writePrefs(this.prefs);
    applyPrefs(this.prefs);
    this.syncSettings();
    const s = this.q("#qzSetSaved");
    s.textContent = "Saved for every game";
    clearTimeout((s as unknown as { _t?: number })._t);
    (s as unknown as { _t?: number })._t = later(() => (s.textContent = "Changes apply at once"), 2200) as unknown as number;
  }

  private syncSettings(): void {
    const tg = K()?.tg;
    for (const [id, key] of [
      ["qzVolMaster", "master"],
      ["qzVolMusic", "music"],
      ["qzVolHarbour", "amb"],
      ["qzVolEffects", "sfx"],
    ] as const)
      this.faders[id]?.set(Number(this.prefs[key]));
    try {
      tg?.set?.(this.q("#qzSetAnim"), this.ctx.settings.animations);
      tg?.set?.(this.q("#qzSetMotion"), this.prefs.motion);
      tg?.set?.(this.q("#qzSetPace"), this.ctx.settings.pace);
    } catch {
      /* the registers keep their own state */
    }
    this.q("#qzPaceNote").textContent = PACE_NOTE[this.ctx.settings.pace];
    this.q("#qzAnimNote").textContent = ANIM_NOTE[this.ctx.settings.animations];
    this.q("#qzMotionNote").textContent =
      (this.prefs.motion === "reduced"
        ? "Fades instead of glides, spins and flying banknotes. The sounds and the numbers stay."
        : "Reduced swaps glides, spins and flying banknotes for quick fades. The sounds and the numbers stay.") +
      (this.ctx.settings.animations === "on" ? "" : " It applies while animations are on.");
    const muted = !!LLx()?.audio?.muted;
    this.q("#qzMuteNote").textContent = muted ? "Sound is off. Press M, or the knob, to bring it back." : "Sound is on. Every click, stamp and till bell is made fresh, never a recording.";
  }

  private focusPlaque(i: number, move = true): void {
    const plaques = [...this.board.querySelectorAll<HTMLElement>(".plaque")];
    if (this.pf === i && plaques[i]!.classList.contains("focus")) {
      if (move) plaques[i]!.focus({ preventScroll: true });
      return;
    }
    this.pf = i;
    this.q("#qzPlaques").classList.add("has-focus");
    plaques.forEach((p, k) => p.classList.toggle("focus", k === i));
    if (move) plaques[i]!.focus({ preventScroll: true });
    const desc = this.q("#qzDesc");
    const m = this.plaques[i]!;
    if (m.id !== "save") {
      desc.querySelectorAll(".ll-imp").forEach((s) => s.remove());
      desc.classList.remove("has-stamp");
    }
    const text = m.id === "save" && this.lastSave ? `Filed at ${this.lastSave}. File again to replace it.` : m.d;
    const t = this.q("#qzDescText");
    if (K()?.type) void K().type(t, text, { speed: 16, sound: false });
    else t.textContent = text;
  }

  private dateLine(v: SeatView | null): string {
    const c = (v?.state as unknown as { clock?: { quarterOfYear: number; year: number; round: number; roundsPerQuarter: number } } | undefined)?.clock;
    return c ? `Q${c.quarterOfYear} · Year ${c.year} · ${c.round > c.roundsPerQuarter ? "At the close" : `Round ${c.round} of ${c.roundsPerQuarter}`}` : "";
  }

  open(focusId: Plaque["id"] = "resume"): void {
    const d = this.ctx.desk;
    if (!d) return;
    if (d.isOpen(this.board)) return;
    this.q("#qzPauseDate").textContent = this.dateLine(this.ctx.view());
    this.board.hidden = false;
    d.open(this.board, { kind: "board", focus: false as unknown as null, label: "Pause menu" });
    this.pf = -1;
    const i = Math.max(0, this.plaques.findIndex((m) => m.id === focusId));
    later(() => this.focusPlaque(i), calm() ? 0 : 140);
  }

  close(): void {
    const d = this.ctx.desk;
    if (!d) return;
    for (const el of [this.leave, this.sheet, this.board]) if (d.isOpen(el)) d.close(el, { reason: "code" });
  }

  private async choose(id: Plaque["id"]): Promise<void> {
    const d = this.ctx.desk;
    if (!d) return;
    if (id === "resume") d.close(this.board, { reason: "commit" });
    else if (id === "save") await this.save();
    else if (id === "almanac") {
      d.close(this.board, { reason: "commit" });
      this.ctx.open("almanac", {});
    } else if (id === "settings") {
      this.syncSettings();
      this.sheet.hidden = false;
      d.open(this.sheet, { kind: "doc", parent: this.board, label: "Settings" });
      sfx("paper");
    } else {
      this.q("#qzLeaveBody").innerHTML = this.room
        ? `${this.plaques.find((m) => m.id === "menu")!.d.replace(/^Leave the table for the main menu\. /, "")}`
        : `Nothing is lost. The ledger is saved as you leave${this.lastSave ? ` (it was last filed at ${this.lastSave})` : ""}, and <i>Continue</i> on the main menu brings you back to ${this.dateLine(this.ctx.view()) || "this game"}.`;
      this.leave.hidden = false;
      d.open(this.leave, { kind: "doc", parent: this.board, focus: this.q("#qzLeaveStay"), label: "Leave the table" });
    }
  }

  private async save(): Promise<void> {
    const desc = this.q("#qzDesc");
    const t = this.q("#qzDescText");
    try {
      if (!this.room) await this.ctx.saveGame();
      const file = await this.ctx.source.save();
      try {
        exportSave(file);
      } catch {
        /* the Continue slot is written; the file copy is a convenience */
      }
      const hhmm = new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
      this.lastSave = hhmm;
      desc.querySelectorAll(".ll-imp").forEach((s) => s.remove());
      desc.classList.add("has-stamp");
      const text = `Filed at ${hhmm}: ${this.dateLine(this.ctx.view())}. A copy is offered as a file.`;
      if (K()?.type) void K().type(t, text, { speed: 14, sound: false });
      else t.textContent = text;
      this.q("#qzPl-save-sub").textContent = `Filed at ${hhmm}`;
      const c = (this.ctx.view()?.state as unknown as { clock?: { quarterOfYear: number; year: number } } | undefined)?.clock;
      later(() => {
        try {
          LLx()?.stamps?.impress?.(desc, "filed", { bottom: c ? `Q${c.quarterOfYear} · YEAR ${c.year}` : "", width: 136, at: { x: desc.clientWidth - 84, y: desc.clientHeight / 2 }, tilt: -4, ghost: false, sound: true });
        } catch {
          /* the stamp is a flourish */
        }
      }, calm() ? 0 : 260);
    } catch (e) {
      t.textContent = `The ledger could not be filed: ${e instanceof Error ? e.message : String(e)}.`;
    }
  }
}
