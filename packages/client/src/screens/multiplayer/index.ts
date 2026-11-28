/**
 * The room in game (a LAN game over RoomSource; nothing at all in a solo game):
 *
 *   - the room plate (top centre): the table code and one switchboard lamp per chair
 *     (green: a person playing; amber: a person's chair held, away or idle; off: AI).
 *     It opens the room sheet: the join link, the chairs, and for the host only, Save
 *     and Load (the room's own save files; guests never see them).
 *   - the clocks: the server's English-auction "going" clock, sealed-bid deadlines and
 *     the turn timer (RoomSource.onClocks; time left from remainingMs), each with what
 *     happens at 0:00 as the server will do it.
 *   - the connection banner: "Reconnecting to the table…" while the socket is down.
 *   - the seat-back letter: when the AI is playing your chair (the turn timer handed it
 *     over), "Take my seat back" (RoomSource.back()). A window watching a game under
 *     way (no chair) gets the open chairs to take instead.
 *
 * Other screens: ctx.open("multiplayer") opens the room sheet; ctx.open("multiplayer",
 * "save") / "load" run the host's save / load (for the pause board in a room game).
 * The moments screen can show a clock on its own card: import { clockFor } from
 * "../multiplayer/clocks".
 */
import type { SeatId } from "@lien/engine";
import type { LobbyInfo, RoomClocks } from "@lien/server/browser";
import { exportSave, importSave } from "../../game/saves";
import { registerScreen, type ScreenContext } from "../../game/screens";
import { fetchRoomInfo, RoomSource } from "../../source/room";
import type { GameSource, SeatView } from "../../source/types";
import { publishClocks } from "./clocks";
import { bareLink, chairRows, clockRows, connectionBanner, esc, fmtClock, httpBaseFromWs, isLoopback, type ClockRow } from "./model";
import { sfx } from "./sound";
import "./multiplayer.css";

/** The source as a RoomSource, or null in a solo game. */
export function asRoom(source: GameSource | null | undefined): RoomSource | null {
  if (!source) return null;
  if (source instanceof RoomSource) return source;
  return source.kind === "room" ? (source as unknown as RoomSource) : null;
}

interface StateLike {
  seats?: Array<{ id: string; name: string; status?: string }>;
  pending?: Array<{ id: string; kind: string; data?: Record<string, unknown> }>;
  clock?: { quarter: number };
  turn?: { turnNumber: number };
}

const C = 2 * Math.PI * 52;

class RoomHud {
  private readonly ctx: ScreenContext;
  private readonly room: RoomSource;
  private readonly plate: HTMLButtonElement;
  private readonly clocksEl: HTMLElement;
  private readonly banner: HTMLElement;
  private readonly letter: HTMLElement;
  private readonly sheet: HTMLElement;
  private readonly offs: Array<() => void> = [];
  private view: SeatView | null = null;
  private clocks: RoomClocks = { now: 0, items: [] };
  private rows: ClockRow[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly hush: ReturnType<typeof setInterval>;
  private sheetOpen = false;
  private links: string[] = [];
  private busy = false;
  private lastSecond = new Map<string, number>();

  constructor(ctx: ScreenContext, room: RoomSource) {
    this.ctx = ctx;
    this.room = room;
    const m = ctx.mount;
    m.classList.add("mp-hud");

    this.plate = document.createElement("button");
    this.plate.type = "button";
    this.plate.className = "mp-switch";
    this.plate.addEventListener("click", () => this.open());
    this.clocksEl = div("mp-clocks");
    this.clocksEl.setAttribute("aria-live", "off");
    this.banner = div("mp-banner");
    this.banner.setAttribute("role", "status");
    this.letter = div("mp-letter");
    this.letter.hidden = true;
    this.sheet = document.createElement("section");
    this.sheet.className = "mp-sheet";
    this.sheet.setAttribute("data-ll-panel", "");
    this.sheet.setAttribute("aria-label", "The room");
    this.sheet.dataset.surface = "paper";
    this.sheet.hidden = true;
    // The room's column, left of centre (clear of the moment cards): the seat-back letter, then the clocks.
    const col = div("mp-col");
    col.append(this.letter, this.clocksEl);
    m.append(this.plate, col, this.banner, this.sheet);
    // While a holding moment has the screen (the Gazette at the quarter's end), the column steps aside.
    // So does it while a document (the Book, the Terminal, the Post...) veils the stage: it would lie across the
    // document, and a decision that comes meanwhile opens over the document with its own clock on the card.
    this.hush = setInterval(() => col.classList.toggle("is-hushed", ctx.queue.holding || ctx.stage.classList.contains("ll-is-veiled")), 300);

    this.offs.push(
      room.onLobby(() => this.renderLobby()),
      room.onClocks((c) => this.setClocks(c)),
      room.onConnection(() => this.renderBanner()),
      room.onError(() => this.renderBanner()),
    );
    this.view = ctx.view() ?? room.view;
    this.setClocks(room.clocks);
    this.renderLobby();
    this.renderBanner();
    void this.fetchLinks();
  }

  // ---------------------------------------------------------------- reading

  private st(): StateLike {
    return (this.view?.state ?? {}) as unknown as StateLike;
  }

  private nameOf = (seat: string): string => this.st().seats?.find((s) => s.id === seat)?.name ?? this.room.lobby?.seats.find((s) => s.seat === seat)?.name ?? seat;

  private rowsOf(l: LobbyInfo) {
    const seats = this.st().seats ?? [];
    return chairRows(l, {
      mySeat: this.room.seat,
      hostSeat: l.seats[0]?.claimed ? (l.seats[0].seat as SeatId) : null,
      bankrupt: new Set(seats.filter((s) => s.status === "bankrupt").map((s) => s.id)),
      names: new Map(seats.map((s) => [s.id, s.name])),
    });
  }

  onView(v: SeatView): void {
    this.view = v;
    if (v.clocks) this.setClocks(v.clocks);
    this.renderLobby();
  }

  // ---------------------------------------------------------------- the plate and the letter

  private renderLobby(): void {
    const l = this.room.lobby;
    const code = this.room.room ?? l?.room ?? "";
    const rows = l ? this.rowsOf(l) : [];
    // Rewritten only when it changes: views arrive every few hundred ms while the AI plays, and a control replaced
    // between a press and its release never gets the click.
    setHtml(this.plate, `<span class="mp-switch__code">ROOM <b>${esc(code)}</b></span><span class="mp-switch__lamps">${rows
      .map((r) => `<span class="tx-lamp" data-lamp="${r.lamp === "off" ? "" : r.lamp}" title="Chair ${r.chair}: ${esc(r.name)} · ${esc(r.status)}"></span>`)
      .join("")}</span>`);
    this.plate.setAttribute("aria-label", `Room ${code}: ${rows.map((r) => `Chair ${r.chair}, ${r.name}, ${r.status}`).join("; ")}. Open the room sheet.`);
    this.renderLetter(rows);
    if (this.sheetOpen) this.renderSheet();
  }

  private renderLetter(rows: ReturnType<typeof chairRows>): void {
    const l = this.room.lobby;
    const me = rows.find((r) => r.seat === this.room.seat);
    const over = this.view?.state.status === "over" || l?.over;
    let html = "";
    if (me && me.state === "held" && !over) {
      html = `<h3>The AI is playing your chair</h3>
        <p>Chair ${esc(me.chair)} was handed to the AI while the game waited on you. It plays until you take the chair back.</p>
        <div class="mp-row"><button class="tx-btn" type="button" data-mp="back"><span>Take my seat back</span><span class="tx-kc">⏎</span></button></div>`;
    } else if (!this.room.seat && l?.started && !over) {
      const open = rows.filter((r) => r.claimable);
      html = `<h3>You are watching</h3>
        <p>${open.length ? "Take an AI rival’s chair to play it from here." : "Every chair is taken."}</p>
        ${open.length ? `<div class="mp-row">${open.map((r) => `<button class="tx-btn tx-btn--sm" type="button" data-claim="${esc(r.seat)}">Chair ${esc(r.chair)} · ${esc(r.name)}</button>`).join("")}</div>` : ""}`;
    }
    const was = !this.letter.hidden;
    this.letter.hidden = !html;
    if (!html) return;
    if (!setHtml(this.letter, html)) return; // unchanged: keep the buttons (and their listeners) in place
    this.letter.querySelector<HTMLElement>('[data-mp="back"]')?.addEventListener("click", () => this.back());
    this.letter.querySelectorAll<HTMLElement>("[data-claim]").forEach((b) =>
      b.addEventListener("click", () => {
        void this.room
          .claim(b.dataset.claim as SeatId, this.room.name || undefined)
          .then(() => sfx("stamp"))
          .catch((e: unknown) => this.ctx.bus.emit("notice", { text: e instanceof Error ? e.message : String(e), kind: "error" }));
      }),
    );
    if (!was) sfx("paper-slide");
  }

  private back(): void {
    this.room.back();
    sfx("stamp");
  }

  // ---------------------------------------------------------------- clocks

  private setClocks(c: RoomClocks): void {
    this.clocks = c;
    publishClocks(this.room, c);
    this.rows = clockRows(c, { mySeat: this.room.seat, nameOf: this.nameOf, pending: this.st().pending ?? [] });
    this.clocksEl.innerHTML = this.rows
      .map(
        (r) => `<div class="mp-clock${r.mine ? " is-mine" : ""}" data-clock="${esc(r.id)}">
        <div class="ll-going"><svg viewBox="0 0 132 132" aria-hidden="true"><circle class="ll-going__track" cx="66" cy="66" r="52"/><circle class="ll-going__arc" cx="66" cy="66" r="52" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="0"/></svg>
          <div class="ll-going__boss"><span class="ll-going__s"></span><span class="ll-going__u">${r.kind === "auction" ? "SEC" : "LEFT"}</span></div></div>
        <div class="mp-clock__tx"><b>${esc(r.title)}</b><span>${esc(r.effect)}</span></div></div>`,
      )
      .join("");
    this.tick();
    // A clock is running on the player's own answer while the board is still playing
    // earlier moves: catch the board up (as Space does), so the decision is on screen
    // while there is time to make it.
    const q = this.ctx.queue;
    if (this.rows.some((r) => r.mine && r.kind !== "turn") && q.busy && !q.holding && !q.skipping) q.skipToMyTurn();
    if (this.rows.length && !this.timer) this.timer = setInterval(() => this.tick(), 200);
    if (!this.rows.length && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private tick(): void {
    for (const r of this.rows) {
      const el = this.clocksEl.querySelector<HTMLElement>(`[data-clock="${CSS.escape(r.id)}"]`);
      if (!el) continue;
      const left = this.room.remainingMs({ deadline: r.deadline } as never);
      // Run out more than a moment ago and still listed (the server had nothing to do at 0:00): put it away.
      el.hidden = this.room.remainingMs({ deadline: r.deadline } as never, Date.now() - 1500) === 0;
      const frac = r.durationMs > 0 ? Math.min(1, left / r.durationMs) : 0;
      el.querySelector<SVGCircleElement>(".ll-going__arc")!.style.strokeDashoffset = (C * (1 - frac)).toFixed(1);
      const s = el.querySelector(".ll-going__s")!;
      s.textContent = r.kind === "auction" ? String(Math.ceil(left / 1000)) : fmtClock(left);
      const going = el.querySelector(".ll-going")!;
      going.classList.toggle("is-going", left <= Math.min(3000, r.durationMs / 3));
      const sec = Math.ceil(left / 1000);
      if (r.mine && r.kind === "auction" && sec !== this.lastSecond.get(r.id) && sec > 0 && sec <= 3) sfx("tick", { volume: 0.6 });
      this.lastSecond.set(r.id, sec);
    }
  }

  // ---------------------------------------------------------------- connection

  private renderBanner(): void {
    const b = connectionBanner(this.room.connection, this.room.status === "closed" || this.room.status === "error");
    const lost = this.room.status === "error" && !this.room.seat;
    const msg = lost ? { title: "Your chair is no longer yours", line: "The room did not recognise this window’s seat token (the chair was given up, or the room closed)." } : b;
    this.banner.classList.toggle("is-on", !!msg);
    if (msg) this.banner.innerHTML = `<span class="tx-lamp is-blink" data-lamp="${this.room.connection === "reconnecting" ? "amber" : "red"}" aria-hidden="true"></span><div><b>${esc(msg.title)}</b><span>${esc(msg.line)}</span></div>`;
  }

  // ---------------------------------------------------------------- the room sheet

  private async fetchLinks(): Promise<void> {
    const code = this.room.room;
    if (!code) return;
    try {
      const info = await fetchRoomInfo(code, httpBaseFromWs(this.room.url));
      this.links = (info?.join ?? []).filter((u) => !isLoopback(u));
      if (this.sheetOpen) this.renderSheet();
    } catch {
      /* the code still works */
    }
  }

  private renderSheet(): void {
    const l = this.room.lobby;
    const code = this.room.room ?? "";
    const rows = l ? this.rowsOf(l) : [];
    const st = this.st();
    const host = this.room.isHost;
    const msg = this.sheet.querySelector<HTMLElement>('[data-mp="msg"]');
    const kept = msg ? { text: msg.textContent ?? "", cls: msg.className } : null;
    const changed = setHtml(this.sheet, `
      <header class="mp-sheet__hd"><div><div class="mp-eb">Telephone Exchange · the room</div><h2 class="mp-h">Room ${esc(code)}</h2></div><div class="mp-fileno">${st.clock ? `Q${((st.clock.quarter - 1) % 4) + 1} · YEAR ${Math.floor((st.clock.quarter - 1) / 4) + 1}` : ""}</div></header>
      ${this.links[0] ? `<div><p class="mp-say">Others on this Wi-Fi join at:</p><div class="mp-link"><span class="mp-link__url">${esc(bareLink(this.links[0]))}</span></div></div>` : ""}
      <ol class="mp-chairs">${rows
        .map(
          (r) => `<li class="mp-chair mp-chair--${r.state}"><span class="mp-chair__num">${r.chair}</span><span class="tx-lamp" data-lamp="${r.lamp === "off" ? "" : r.lamp}" aria-hidden="true"></span><span class="mp-chair__who"><b>${esc(r.name)}</b><small>${esc(r.status)}</small></span>${
            r.seat === this.room.seat && r.state === "held" ? `<button class="tx-btn tx-btn--sm" type="button" data-mp="back">Take my seat back</button>` : ""
          }</li>`,
        )
        .join("")}</ol>
      ${
        host
          ? `<div class="mp-sheet__host"><span class="tx-label">The host’s desk</span>
          <button class="tx-btn tx-btn--sm" type="button" data-mp="save"${this.busy ? ' aria-busy="true"' : ""}>Save the game</button>
          <button class="tx-btn tx-btn--sm tx-btn--secondary" type="button" data-mp="load"${this.busy ? ' aria-busy="true"' : ""}>Load a save…</button>
          <p class="tx-msg" data-mp="msg" aria-live="polite"></p></div>`
          : ""
      }
      <footer class="mp-ticket__ft"><span></span><button class="tx-btn tx-btn--secondary tx-btn--sm" type="button" data-mp="close">Close <span class="tx-kc">Esc</span></button></footer>`);
    if (!changed) return;
    const m2 = this.sheet.querySelector<HTMLElement>('[data-mp="msg"]');
    if (m2 && kept) {
      m2.textContent = kept.text;
      m2.className = kept.cls;
    }
    const on = (k: string, fn: () => void) => this.sheet.querySelector<HTMLElement>(`[data-mp="${k}"]`)?.addEventListener("click", fn);
    on("close", () => this.close());
    on("back", () => this.back());
    on("save", () => void this.save());
    on("load", () => void this.load());
  }

  private say(text: string, kind: "ok" | "error" | "busy" = "ok"): void {
    const m = this.sheet.querySelector<HTMLElement>('[data-mp="msg"]');
    if (m) {
      m.className = `tx-msg tx-msg--${kind}`;
      m.textContent = text;
    } else if (kind === "error") this.ctx.bus.emit("notice", { text, kind: "error" });
  }

  /** Host only: the room's save as a file. */
  async save(): Promise<void> {
    if (!this.room.isHost || this.busy) return;
    this.busy = true;
    this.say("Filing…", "busy");
    try {
      const save = await this.room.save();
      exportSave(save);
      sfx("stamp");
      this.say(`Saved: quarter ${save.quarter}, turn ${save.turn}, ${save.actions.length} actions.`);
    } catch (e) {
      this.say(e instanceof Error ? e.message : String(e), "error");
    } finally {
      this.busy = false;
    }
  }

  /** Host only: replace the room's game with a save file (every window gets the new game). */
  async load(): Promise<void> {
    if (!this.room.isHost || this.busy) return;
    let file;
    try {
      file = await importSave();
    } catch (e) {
      return this.say(e instanceof Error ? e.message : String(e), "error");
    }
    this.busy = true;
    this.say("Loading…", "busy");
    try {
      await this.room.load(file);
      sfx("stamp");
      this.say(`Loaded: quarter ${file.quarter}, turn ${file.turn}.`);
    } catch (e) {
      this.say(e instanceof Error ? e.message : String(e), "error");
    } finally {
      this.busy = false;
    }
  }

  open(arg?: unknown): void {
    if (arg === "save") return void this.save();
    if (arg === "load") return void this.load();
    if (this.sheetOpen) return this.close();
    this.renderSheet();
    this.sheetOpen = true;
    this.sheet.hidden = false;
    void this.fetchLinks();
    sfx("paper-slide");
    this.ctx.desk?.open(this.sheet, {
      kind: "doc",
      opener: this.plate,
      onClose: () => {
        this.sheetOpen = false;
      },
    });
    if (!this.ctx.desk) this.sheet.dataset.state = "open";
  }

  close(): void {
    if (!this.sheetOpen) return;
    if (this.ctx.desk?.isOpen(this.sheet)) this.ctx.desk.close(this.sheet, { reason: "code" });
    else this.sheet.dataset.state = "closed";
    this.sheetOpen = false;
  }

  get isSheetOpen(): boolean {
    return this.sheetOpen;
  }

  dispose(): void {
    for (const off of this.offs) off();
    if (this.timer) clearInterval(this.timer);
    clearInterval(this.hush);
    this.ctx.mount.replaceChildren();
  }
}

/** Set an element's markup only when it differs from what was last set (true when it was rewritten). */
function setHtml(el: HTMLElement, html: string): boolean {
  const box = el as HTMLElement & { _mpHtml?: string };
  if (box._mpHtml === html) return false;
  box._mpHtml = html;
  el.innerHTML = html;
  return true;
}

function div(cls: string): HTMLElement {
  const d = document.createElement("div");
  d.className = cls;
  return d;
}

registerScreen({
  id: "multiplayer",
  title: "The room (LAN plate, clocks, connection)",
  order: 900,
  init(ctx) {
    const room = asRoom(ctx.source);
    if (!room) return {}; // a solo game: nothing to show
    const hud = new RoomHud(ctx, room);
    // Enter takes the seat back while the letter offers it (and nothing else holds the keyboard).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "BUTTON")) return;
      const b = ctx.mount.querySelector<HTMLElement>('.mp-letter:not([hidden]) [data-mp="back"]');
      if (b) {
        e.preventDefault();
        b.click();
      }
    };
    addEventListener("keydown", onKey);
    return {
      onView: (v) => hud.onView(v),
      open: (arg) => hud.open(arg),
      close: () => hud.close(),
      isOpen: () => hud.isSheetOpen,
      dispose: () => {
        removeEventListener("keydown", onKey);
        hud.dispose();
      },
    };
  },
});
