/**
 * The Telephone Exchange: the multiplayer lobby (docs/title.html's Friends screen and
 * the text-inputs specimen's "Play with Friends" scene, made real over RoomSource).
 *
 *   const lobby = mountLobby(stage, { mode: "host", name, settings, onBegin, onLeave });
 *   const lobby = mountLobby(stage, { mode: "join", code: "QPLM", onBegin, onLeave });
 *   const lobby = mountLobby(stage, { mode: "resume", code: "QPLM", onBegin, onLeave });
 *
 * host    the Mac app: host_start (machost.ts), open a room on the local server, take
 *         Chair I; the 4-letter code and the LAN links show big; friends sit down as they
 *         join; on the seating board the host sets how many AI rivals sit beside them
 *         (0 upwards) and how they play (Clerk, Broker, Magnate, Tycoon), and the chairs
 *         change live for everyone (joiners see the same line, read-only); the host
 *         presses Begin (the people seated + exactly that many AI rivals).
 *         Outside the Mac app, `server` (a ws:// URL) opens the room on that server.
 * join    a browser (or the app) rings a table by code (typed, or from /join/CODE),
 *         takes an open chair and waits for the host. A game already under way can be
 *         joined too: the open chairs are the AI rivals' (claim one to play it).
 * resume  back to a remembered chair after a reload (ll.room); falls back to join.
 *
 * `onBegin(source)` fires once the game has begun and this window holds a chair with
 * its first view: hand the source to the Game (see entry.ts). The lobby never computes
 * a rule: claims, Begin and the terms are the server's; a refusal shows its words.
 */
import { edition, type SeatId } from "@lien/engine";
import type { AiDifficulty, LobbyInfo, RoomSettings } from "@lien/server/browser";
import { canHost, hostStart, hostStatus, hostStop, onHostExited, type HostSettings, type HostStatus } from "../../source/machost";
import { fetchRoomInfo, forgetRoom, RoomError, RoomSource, roomWsUrl, savedRoom, type SocketFactory, type StorageLike } from "../../source/room";
import { stateOf } from "../../source/types";
import { bareLink, beginEffect, chairOf, chairRows, codeChars, DIFFICULTY_CHOICES, esc, httpBaseFromWs, isLoopback, joinLink, normaliseCode, openChair, tableControl, tableOf, takenLine, termsLines } from "./model";
import { sfx } from "./sound";
import "./multiplayer.css";

/** The Mac app's host commands (machost.ts); injectable for the harness and tests. */
export interface HostApi {
  canHost(): boolean;
  hostStart(settings?: HostSettings): Promise<HostStatus>;
  hostStop(): Promise<HostStatus>;
  hostStatus(): Promise<HostStatus>;
  onHostExited(cb: (e: { code: number | null; log: string[] }) => void): Promise<() => void>;
}
export const MAC_HOST: HostApi = { canHost, hostStart, hostStop, hostStatus, onHostExited };

export interface LobbyOptions {
  mode: "host" | "join" | "resume";
  /** The player's name at the table (default: title.html's ll.save name). */
  name?: string;
  /** join / resume: the room code (from ?join=CODE). */
  code?: string | null;
  /** The room server's WebSocket URL. Default: the server that served the page (join), the Mac host's local URL (host). */
  server?: string;
  /** host: the room's terms (from the Charter Office). */
  settings?: RoomSettings;
  /** host: passed to host_start. */
  hostSettings?: HostSettings;
  hostApi?: HostApi;
  socket?: SocketFactory;
  storage?: StorageLike | null;
  /** The game has begun and this window holds a chair (its first view is in). */
  onBegin(source: RoomSource): void;
  /** A room is open in this window (its code): e.g. rewrite the address so a reload rejoins. */
  onRoom?(code: string): void;
  /** The player left the lobby (Esc, Back). The source is already closed. */
  onLeave(): void;
}

export interface LobbyHandle {
  readonly el: HTMLElement;
  readonly source: RoomSource | null;
  /** Remove the lobby (after onBegin; the source stays open). */
  dispose(): void;
}

type Pane = "opening" | "code" | "room" | "error";

const PHONE = `<svg viewBox="0 0 24 24"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/></svg>`;
const COPY = `<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="13" rx="1"/><path d="M16 8V4H4v13h4"/></svg>`;

function storedName(): string {
  try {
    const raw = localStorage.getItem("ll.save");
    const n = raw ? (JSON.parse(raw) as { name?: unknown }).name : null;
    return typeof n === "string" ? n.trim().slice(0, 24) : "";
  } catch {
    return "";
  }
}

export function mountLobby(root: HTMLElement, opts: LobbyOptions): LobbyHandle {
  const api = opts.hostApi ?? MAC_HOST;
  const el = document.createElement("section");
  el.className = "mp-lobby";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-label", "Play with Friends");
  el.innerHTML = `
    <div class="mp-lobby__bg" aria-hidden="true"></div>
    <div class="mp-ticket" data-surface="paper">
      <header class="mp-ticket__hd">
        <div><div class="mp-eb">Telephone Exchange · Suite III</div><h2 class="mp-h">Play with Friends</h2></div>
        <div class="mp-fileno" data-f="fileno">EXCH. 3</div>
      </header>
      <div class="mp-ticket__body" data-f="body"></div>
      <dl class="mp-terms" data-f="terms" hidden></dl>
      <footer class="mp-ticket__ft"><button class="tx-btn tx-btn--secondary tx-btn--sm" type="button" data-f="leave">Back to the title <span class="tx-kc">Esc</span></button><span class="mp-ft-note" data-f="ftnote"></span></footer>
    </div>
    <div class="mp-table" data-f="table" hidden>
      <div class="mp-table__inner">
        <div class="mp-table__hd"><div class="mp-eb mp-eb--gilt">The Table</div><div class="mp-table__count" data-f="count"></div></div>
        <div class="mp-rivals tx-on-dark" data-f="rivals" hidden></div>
        <ol class="mp-chairs" data-f="chairs"></ol>
        <p class="tx-msg mp-table__msg" data-f="tmsg" aria-live="polite"></p>
        <div class="mp-table__ft" data-f="tfoot"></div>
      </div>
    </div>`;
  root.appendChild(el);
  const $ = <T extends HTMLElement = HTMLElement>(f: string) => el.querySelector<T>(`[data-f="${f}"]`)!;

  let source: RoomSource | null = null;
  let status: HostStatus | null = null;
  let links: string[] = [];
  let pane: Pane = "opening";
  let begun = false;
  let disposed = false;
  let busy = false;
  let name = (opts.name ?? storedName()).trim();
  let code: string | null = opts.code ? normaliseCode(opts.code) : null;
  let unExited: (() => void) | null = null;
  let poll: ReturnType<typeof setInterval> | null = null;
  const offs: Array<() => void> = [];
  const isHostMode = opts.mode === "host";

  // ---------------------------------------------------------------- panes

  function setPane(p: Pane, html: string) {
    pane = p;
    $("body").innerHTML = html;
    $("body").dataset.pane = p;
    window.LL?.hydrate?.($("body"));
  }

  function opening(line: string) {
    setPane("opening", `<div class="mp-opening"><span class="tx-lamp is-blink" data-lamp="amber" aria-hidden="true"></span><p class="mp-say">${esc(line)}</p></div>`);
  }

  function failure(title: string, line: string, retry: (() => void) | null) {
    setPane(
      "error",
      `<div class="mp-opening mp-opening--err"><span class="tx-lamp" data-lamp="red" aria-hidden="true"></span><div><h3 class="mp-h3">${esc(title)}</h3><p class="mp-say">${esc(line)}</p>
      ${retry ? `<div class="mp-row"><button class="tx-btn" type="button" data-f="retry">${PHONE}<span>Try again</span><span class="tx-kc">⏎</span></button></div>` : ""}</div></div>`,
    );
    $("table").hidden = true;
    $("terms").hidden = true;
    if (retry) {
      const b = $("retry");
      b.addEventListener("click", () => retry());
      b.focus();
    }
    sfx("deny");
  }

  /** The join form: name and the four-letter code. */
  function codeForm(msg = "") {
    setPane(
      "code",
      `<div class="mp-join">
        <h3 class="mp-h3">Ring a friend’s table</h3>
        <div class="tx-field tx-field--name" data-tx="field" data-rule="name">
          <label class="tx-label" for="mpName"><b>1.</b> Your name at the table</label>
          <div class="tx-holder"><div class="tx-blank"><input class="tx-input" id="mpName" type="text" maxlength="24" placeholder="Type your name" value="${esc(name)}"><div class="tx-type" aria-hidden="true"></div><div class="tx-scale" aria-hidden="true"></div></div></div>
          <div class="tx-field__foot"><span class="tx-field__hint">The others see this name.</span><span class="tx-field__count"></span></div>
          <p class="tx-msg" aria-live="polite"></p>
        </div>
        <div class="tx-code mp-code" data-f="code">
          <label class="tx-label" for="mpCode"><b>2.</b> Table code from your host</label>
          <div class="tx-code__row">
            <div class="tx-code__strip"><i class="tx-rivet"></i>${[0, 1, 2, 3].map((i) => `<span class="tx-code__cell" style="--i:${i}" aria-hidden="true"><b></b><i class="tx-caret"></i></span>`).join("")}<i class="tx-rivet"></i>
              <input class="tx-code__input" id="mpCode" type="text" maxlength="4" autocomplete="off" spellcheck="false" autocapitalize="characters" aria-label="Table code, four letters" value="${esc(code ?? "")}"></div>
            <span class="tx-lamp" data-f="lamp" aria-hidden="true"></span>
          </div>
          <div class="mp-row"><button class="tx-btn tx-btn--lg tx-code__ring" type="button" data-f="ring">${PHONE}<span class="lab">Ring the table</span><span class="tx-kc">⏎</span></button></div>
          <p class="tx-msg" data-f="cmsg" aria-live="polite">${esc(msg)}</p>
        </div>
      </div>`,
    );
    if (msg) $("cmsg").className = "tx-msg tx-msg--error";
    const input = $<HTMLInputElement>("code").querySelector<HTMLInputElement>("#mpCode")!;
    const nameIn = el.querySelector<HTMLInputElement>("#mpName")!;
    const paint = () => {
      const v = input.value;
      const cells = [...$("code").querySelectorAll<HTMLElement>(".tx-code__cell")];
      cells.forEach((c, i) => {
        c.querySelector("b")!.textContent = v[i] ?? "";
        c.classList.toggle("is-at", document.activeElement === input && i === Math.min(v.length, 3));
      });
      $("ring").classList.toggle("is-ready", v.length === 4);
    };
    input.addEventListener("input", () => {
      const v = codeChars(input.value);
      if (v !== input.value) input.value = v;
      if (v.length) sfx("type-key", { volume: 0.5 });
      $("code").classList.remove("is-refused");
      paint();
    });
    input.addEventListener("focus", paint);
    input.addEventListener("blur", paint);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void ring(nameIn.value, input.value);
      }
    });
    nameIn.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (codeChars(input.value).length === 4) void ring(nameIn.value, input.value);
        else input.focus();
      }
    });
    $("ring").addEventListener("click", () => void ring(nameIn.value, input.value));
    paint();
    (name ? input : nameIn).focus();
    $("table").hidden = true;
  }

  async function ring(nameValue: string, codeValue: string) {
    if (busy) return;
    const n = nameValue.trim();
    const c = normaliseCode(codeValue);
    const msg = $("cmsg");
    if (n.length < 2) {
      msg.className = "tx-msg tx-msg--error";
      msg.textContent = "Two letters at least for your name.";
      el.querySelector<HTMLInputElement>("#mpName")?.focus();
      sfx("deny");
      return;
    }
    if (!c) {
      msg.className = "tx-msg tx-msg--error";
      msg.textContent = "The Exchange needs all four letters of the code.";
      sfx("deny");
      return;
    }
    name = n;
    code = c;
    busy = true;
    $("code").classList.add("is-ringing");
    $("lamp").dataset.lamp = "amber";
    $("lamp").classList.add("is-blink");
    msg.className = "tx-msg tx-msg--busy";
    msg.textContent = `Ringing ${c}…`;
    sfx("telephone", { rings: 1 });
    try {
      await joinRoom(c);
    } catch (e) {
      busy = false;
      if (disposed) return;
      codeForm(joinError(e, c));
      $("code").classList.add("is-refused");
      $("lamp").dataset.lamp = "red";
      sfx("deny");
      return;
    }
    busy = false;
  }

  function joinError(e: unknown, c: string): string {
    if (e instanceof RoomError && e.code === "NO_SUCH_ROOM") return `No table answers at ${c}.`;
    if (e instanceof RoomError) return e.message;
    return e instanceof Error ? e.message : String(e);
  }

  /** The join form, pre-filled; rings at once when it has a code and a name. */
  function autoJoin(c: string | null) {
    if (c) code = c;
    codeForm();
    if (code && name.length >= 2) void ring(name, code);
  }

  // ---------------------------------------------------------------- the room pane

  function roomPane() {
    const s = source!;
    const c = s.room ?? "";
    const host = s.isHost;
    const main = links.filter((l) => !isLoopback(l));
    const first = main[0] ?? links[0] ?? null;
    const rest = main.slice(1);
    setPane(
      "room",
      `<div class="mp-room">
        <h3 class="mp-h3">${host ? "Your table is open" : s.lobby?.over ? "A finished game" : s.lobby?.started ? "A game under way" : "You are in the room"}</h3>
        ${
          first
            ? `<p class="mp-say">${host ? "Friends on this Wi-Fi open this address in a browser:" : "Others on this Wi-Fi join at:"}</p>
          <div class="mp-link"><span class="mp-link__url" data-f="link">${esc(bareLink(first))}</span><button class="tx-btn tx-btn--sm" type="button" data-f="copy" data-copy="${esc(first)}">${COPY}COPY</button><span class="tx-codeshow__note" data-f="copied" aria-live="polite"></span></div>
          ${rest.length ? `<p class="mp-also">Also on this Mac’s other networks: ${rest.map((r) => `<span>${esc(bareLink(r))}</span>`).join(" · ")}</p>` : ""}`
            : host && status && !status.servingClient
              ? `<p class="mp-say">This server offers no game pages to browsers; friends need a copy of the game that can join by code.</p>`
              : ""
        }
        <p class="mp-say">${first ? "Or they ring the table code:" : "The table code:"}</p>
        <div class="tx-codeshow mp-codeshow">
          <div class="tx-codeshow__slip"><i class="tx-screw tx-screw--matte"></i><i class="tx-screw tx-screw--matte"></i>
            <div class="tx-codeshow__face" data-code="${esc(c)}" aria-label="Table code: ${esc(c.split("").join(" "))}">${esc(c.slice(0, 2))}<i>·</i>${esc(c.slice(2))}</div></div>
        </div>
        ${host && status && !status.lan ? `<p class="tx-msg tx-msg--warn">This table is open on this Mac only (LAN off).</p>` : ""}
      </div>`,
    );
    $("fileno").textContent = `ROOM ${c}`;
    const copy = el.querySelector<HTMLElement>('[data-f="copy"]');
    copy?.addEventListener("click", () => {
      const url = copy.dataset.copy ?? "";
      const done = (ok: boolean) => {
        const note = $("copied");
        note.textContent = ok ? "Copied" : "Select it by hand";
        note.classList.add("is-on");
        setTimeout(() => note.classList.remove("is-on"), 2000);
        if (!ok) {
          const r = document.createRange();
          r.selectNodeContents($("link"));
          getSelection()?.removeAllRanges();
          getSelection()?.addRange(r);
        }
      };
      try {
        navigator.clipboard.writeText(url).then(
          () => done(true),
          () => done(false),
        );
      } catch {
        done(false);
      }
      sfx("brass-click");
    });
    $("table").hidden = false;
    renderTerms();
    renderTable();
  }

  function renderTerms() {
    const l = source?.lobby;
    const t = $("terms");
    if (!l) return void (t.hidden = true);
    t.hidden = false;
    // a game under way (or a loaded save) states the wins of its own rules edition; a room not yet dealt, the current one's
    const cfg = source?.view ? stateOf(source.view).config : null;
    t.innerHTML = termsLines(l.settings, l.table, cfg ? edition(cfg) : undefined)
      .map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`)
      .join("");
  }

  function renderTable() {
    const s = source;
    const l = s?.lobby;
    if (!s || !l || pane !== "room") return;
    const rows = chairRows(l, { mySeat: s.seat, hostSeat: hostSeatOf(l) });
    const free = openChair(l, s.seat);
    $("count").textContent = l.started ? (l.over ? "The game is over" : "Game under way") : takenLine(l);
    renderRivals(l, s.isHost);
    const items = rows.map(
      (r) => `<li class="mp-chair mp-chair--${r.state}" data-seat="${esc(r.seat)}">
          <span class="mp-chair__num">${r.chair}</span>
          <span class="tx-lamp" data-lamp="${r.lamp === "off" ? "" : r.lamp}" aria-hidden="true"></span>
          <span class="mp-chair__who"><b>${esc(r.name)}</b><small>${esc(r.status)}</small></span>
          ${r.claimable ? `<button class="tx-btn tx-btn--sm" type="button" data-claim="${esc(r.seat)}">Take this chair</button>` : ""}
        </li>`,
    );
    if (free)
      items.push(`<li class="mp-chair mp-chair--free" data-seat="">
          <span class="mp-chair__num">+</span>
          <span class="tx-lamp" data-lamp="" aria-hidden="true"></span>
          <span class="mp-chair__who"><b>Open chair</b><small>${esc(free.status)}</small></span>
          <button class="tx-btn tx-btn--sm" type="button" data-claim="${esc(free.seat)}">Take a chair</button>
        </li>`);
    const chairs = $("chairs");
    chairs.innerHTML = items.join("");
    chairs.classList.toggle("is-many", items.length > 6);
    chairs.querySelectorAll<HTMLElement>("[data-claim]").forEach((b) => b.addEventListener("click", () => void claim(b.dataset.claim as SeatId)));
    const foot = $("tfoot");
    if (s.isHost && !l.started) {
      const ready = tableOf(l).canBegin;
      foot.innerHTML = `<p class="mp-effect${ready ? "" : " is-refused"}">${esc(beginEffect(l))}</p><button class="tx-btn tx-btn--lg" type="button" data-f="begin"${busy ? ' aria-busy="true"' : ""}${ready ? "" : ' aria-disabled="true"'}><span>Begin the game</span><span class="tx-kc">⏎</span></button>`;
      $("begin").addEventListener("click", () => void begin());
    } else if (!l.started && s.seat) {
      foot.innerHTML = `<p class="mp-effect">Seated in Chair ${esc(rows.find((r) => r.seat === s.seat)?.chair ?? chairOf(Number(String(s.seat).slice(1))))}. The host begins the game.</p><button class="tx-btn tx-btn--secondary tx-btn--sm" type="button" data-f="stand">Give up the chair</button>`;
      $("stand").addEventListener("click", () => {
        s.leave();
        sfx("paper-slide");
        renderTable();
      });
    } else if (!s.seat) {
      const open = rows.some((r) => r.claimable) || !!free;
      const t = tableOf(l);
      const full = l.over
        ? "The game is over: there is no chair to take."
        : t.mode === "rivals" && !l.started ? `The table is full: ${t.chairs} chairs, ${t.humans} in person and ${t.aiRivals} AI ${t.aiRivals === 1 ? "rival" : "rivals"}.` : "Every chair is taken.";
      foot.innerHTML = `<p class="mp-effect">${open ? (l.started ? "Take an AI rival’s chair to play it from here." : "Take an open chair.") : esc(full)}</p>`;
    } else foot.innerHTML = "";
  }

  /**
   * The AI rivals line on the seating board: the host's stepper (0 up to as many as fit
   * beside the people seated) and difficulty keys before Begin; everyone else, and the
   * host once the game is under way, reads the same facts.
   */
  function renderRivals(l: LobbyInfo, isHost: boolean) {
    const box = $("rivals");
    const c = tableControl(l, isHost);
    const t = tableOf(l);
    if (l.started || (t.mode === "fixed" && !c.editable)) {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }
    box.hidden = false;
    box.classList.toggle("is-ro", !c.editable);
    if (!c.editable) {
      box.innerHTML = `<div class="mp-rivals__row"><span class="mp-rivals__lab">AI rivals</span><span class="mp-rivals__val" data-f="rivalsLine">${esc(c.line)}</span><span class="mp-rivals__note">Set by the host</span></div>`;
      return;
    }
    const dis = (on: boolean) => (on ? "" : ' aria-disabled="true"');
    box.innerHTML = `<div class="mp-rivals__row">
        <span class="mp-rivals__lab" id="mpRivalsLab">AI rivals</span>
        <div class="mp-step" role="group" aria-labelledby="mpRivalsLab">
          <button class="tx-btn tx-btn--sm tx-btn--secondary mp-step__key" type="button" data-rivals="-1" aria-label="One AI rival fewer"${dis(c.canLess)}>−</button>
          <output class="mp-step__n" data-f="rivalsN" aria-live="polite">${c.aiRivals}</output>
          <button class="tx-btn tx-btn--sm tx-btn--secondary mp-step__key" type="button" data-rivals="1" aria-label="One AI rival more"${dis(c.canMore)}>+</button>
        </div>
        <span class="mp-rivals__note">${esc(t.chairs)} of ${esc(t.max)} chairs</span>
      </div>
      <div class="mp-rivals__row">
        <span class="mp-rivals__lab" id="mpDiffLab">They play as</span>
        <div class="mp-diff" role="radiogroup" aria-labelledby="mpDiffLab">
          ${DIFFICULTY_CHOICES.map(
            (d) =>
              `<button class="tx-btn tx-btn--sm${d.id === c.difficulty ? " is-on" : " tx-btn--secondary"} mp-diff__key" type="button" role="radio" aria-checked="${d.id === c.difficulty}" data-diff="${d.id}">${esc(d.name)}</button>`,
          ).join("")}
        </div>
      </div>`;
    box.querySelectorAll<HTMLElement>("[data-rivals]").forEach((b) =>
      b.addEventListener("click", () => {
        if (b.getAttribute("aria-disabled") === "true") return sfx("deny");
        void setTable({ aiRivals: c.aiRivals + Number(b.dataset.rivals) });
      }),
    );
    box.querySelectorAll<HTMLElement>("[data-diff]").forEach((b) =>
      b.addEventListener("click", () => {
        if (b.dataset.diff === c.difficulty) return;
        void setTable({ aiDifficulty: b.dataset.diff as AiDifficulty });
      }),
    );
  }

  async function setTable(t: { aiRivals?: number; aiDifficulty?: AiDifficulty }) {
    const s = source;
    if (!s || busy || !s.isHost) return;
    busy = true;
    tableMsg("");
    const focus = (document.activeElement as HTMLElement | null)?.dataset;
    const again = focus?.rivals ? `[data-rivals="${focus.rivals}"]` : focus?.diff ? `[data-diff="${t.aiDifficulty ?? focus.diff}"]` : null;
    try {
      await s.setTable(t);
      sfx("brass-click");
    } catch (e) {
      tableMsg(e instanceof Error ? e.message : String(e));
      sfx("deny");
    } finally {
      busy = false;
    }
    renderTable();
    // Keep the keyboard where it was (the board re-renders).
    if (again) $("rivals").querySelector<HTMLElement>(again)?.focus();
  }

  /** The creator holds s0 (RoomSource.create + claim("s0")): the server does not say who hosts, so this is the lobby's own record. */
  function hostSeatOf(l: LobbyInfo): SeatId | null {
    return l.seats[0]?.claimed ? (l.seats[0].seat as SeatId) : null;
  }

  function tableMsg(text: string, kind: "error" | "ok" | "hint" = "error") {
    const m = $("tmsg");
    m.className = `tx-msg mp-table__msg tx-msg--${kind}`;
    m.textContent = text;
  }

  async function claim(seat: SeatId) {
    const s = source;
    if (!s || busy) return;
    busy = true;
    tableMsg("");
    try {
      await s.claim(seat, name || undefined);
      sfx("stamp");
    } catch (e) {
      tableMsg(e instanceof Error ? e.message : String(e));
      sfx("deny");
    } finally {
      busy = false;
    }
    renderTable();
    if (s.lobby?.started) void whenSeatedView(s);
  }

  async function begin() {
    const s = source;
    if (!s || busy || !s.isHost) return;
    const l = s.lobby;
    if (l && !tableOf(l).canBegin) {
      tableMsg(beginEffect(l));
      sfx("deny");
      return;
    }
    busy = true;
    renderTable();
    sfx("gavel");
    try {
      await s.start();
    } catch (e) {
      busy = false;
      tableMsg(e instanceof Error ? e.message : String(e));
      renderTable();
      return;
    }
    busy = false;
    void whenSeatedView(s);
  }

  /** The game has begun: wait for this chair's first view, then hand over. */
  async function whenSeatedView(s: RoomSource) {
    if (begun || !s.seat) return;
    const ok = () => !!s.view && s.view.seat === s.seat;
    if (!ok())
      await new Promise<void>((resolve) => {
        const off = s.subscribe(() => {
          if (ok()) {
            off();
            resolve();
          }
        });
      });
    if (begun || disposed) return;
    begun = true;
    stopPolling();
    sfx("chime");
    el.classList.add("is-begun");
    opts.onBegin(s);
  }

  // ---------------------------------------------------------------- the source

  function attach(s: RoomSource) {
    source = s;
    if (s.room) opts.onRoom?.(s.room);
    offs.push(
      s.onLobby((l) => {
        if (disposed) return;
        if (pane === "room") {
          renderTable();
          renderTerms();
        }
        if (l.started && s.seat) void whenSeatedView(s);
      }),
      s.onConnection((c) => {
        if (disposed || begun) return;
        $("ftnote").textContent = c === "online" ? "" : c === "reconnecting" ? "Reconnecting to the table…" : "Offline";
      }),
      s.onError((m) => {
        if (!disposed && !begun && pane === "room") tableMsg(m);
      }),
    );
  }

  async function refreshLinks() {
    const s = source;
    if (!s?.room) return;
    const base = status?.localUrl?.replace(/\/$/, "") ?? httpBaseFromWs(s.url);
    let fromServer: string[] = [];
    try {
      fromServer = (await fetchRoomInfo(s.room, base))?.join ?? [];
    } catch {
      /* the links are a convenience; the code still works */
    }
    const fromHost = (status?.lanUrls ?? []).map((u) => joinLink(u, s.room!));
    const next = [...new Set([...fromServer, ...fromHost])];
    if (next.join() !== links.join()) {
      links = next;
      if (pane === "room") roomPane();
    }
  }

  async function joinRoom(c: string) {
    const url = opts.server ?? roomWsUrl(location);
    const s = await RoomSource.join({ url, room: c, name, ...(opts.socket ? { socket: opts.socket } : {}), ...(opts.storage !== undefined ? { storage: opts.storage } : {}) });
    if (disposed) return s.close();
    attach(s);
    sfx("chime");
    roomPane();
    void refreshLinks();
    if (s.lobby?.started && s.seat) void whenSeatedView(s);
  }

  async function host() {
    opening("Opening a table on this Mac…");
    $("table").hidden = true;
    try {
      let url = opts.server ?? null;
      if (!url) {
        if (!api.canHost()) throw new Error("Hosting a table needs the Mac app. In a browser, ring a friend’s table by its code.");
        status = await api.hostStart(opts.hostSettings ?? {});
        if (!status.running || !status.localWsUrl) throw new Error(status.error ?? "the room server did not start");
        url = status.localWsUrl;
        if (!unExited)
          void api
            .onHostExited((e) => {
              if (disposed || begun) return;
              source?.close();
              source = null;
              failure("The table closed", `The room server stopped${e.code !== null ? ` (exit ${e.code})` : ""}.`, () => void host());
            })
            .then((off) => (unExited = off))
            .catch(() => {});
      }
      if (disposed) return;
      const n = name || "Host";
      const s = await RoomSource.create({ url, name: n, ...(opts.settings ? { settings: opts.settings } : {}), ...(opts.socket ? { socket: opts.socket } : {}), ...(opts.storage !== undefined ? { storage: opts.storage } : {}) });
      if (disposed) return s.close();
      await s.claim("s0", n);
      attach(s);
      sfx("telephone", { rings: 1 });
      roomPane();
      await refreshLinks();
      if (status) poll = setInterval(() => void pollHost(), 4000);
    } catch (e) {
      if (disposed) return;
      failure("No table could be opened", e instanceof Error ? e.message : String(e), () => void host());
    }
  }

  async function pollHost() {
    try {
      status = await api.hostStatus();
      await refreshLinks();
    } catch {
      /* the next poll tries again */
    }
  }

  function stopPolling() {
    if (poll) clearInterval(poll);
    poll = null;
  }

  async function resume() {
    const saved = savedRoom(opts.storage === undefined ? undefined : opts.storage);
    const c = code ?? saved?.room ?? null;
    if (!saved || !c || saved.room !== c || !saved.token) {
      return autoJoin(c);
    }
    opening(`Back to table ${c}…`);
    try {
      const s = await RoomSource.resume({ url: saved.url, room: c, ...(opts.socket ? { socket: opts.socket } : {}), ...(opts.storage !== undefined ? { storage: opts.storage } : {}) });
      if (disposed) return s.close();
      name = s.name || name;
      attach(s);
      roomPane();
      void refreshLinks();
      if (s.lobby?.started) void whenSeatedView(s);
    } catch (e) {
      if (disposed) return;
      if (e instanceof RoomError && (e.code === "BAD_TOKEN" || e.code === "NO_SUCH_ROOM")) {
        forgetRoom(opts.storage === undefined ? undefined : opts.storage);
        if (e.code === "NO_SUCH_ROOM") return codeForm(`The table at ${c} has closed.`);
        // The chair was given up: ring the table again as a newcomer.
        name = name || saved.name || "";
        return autoJoin(c);
      }
      failure("The table did not answer", e instanceof Error ? e.message : String(e), () => void resume());
    }
  }

  // ---------------------------------------------------------------- leaving

  async function leave() {
    if (begun) return;
    sfx("paper-slide");
    const s = source;
    source = null;
    if (s && !s.lobby?.started) {
      if (s.seat && !s.isHost) s.leave();
      forgetRoom(opts.storage === undefined ? undefined : opts.storage);
    }
    s?.close();
    if (isHostMode && status) await api.hostStop().catch(() => undefined);
    dispose();
    opts.onLeave();
  }

  function onKey(e: KeyboardEvent) {
    if (disposed || begun || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Escape") {
      e.preventDefault();
      const t = e.target as HTMLElement | null;
      if (t?.tagName === "INPUT") return void t.blur();
      void leave();
      return;
    }
    if (e.key === "Enter" && pane === "room") {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "BUTTON" || t.tagName === "INPUT")) return;
      if (source?.isHost && !source.lobby?.started) {
        e.preventDefault();
        void begin();
      }
    }
  }
  addEventListener("keydown", onKey);
  $("leave").addEventListener("click", () => void leave());

  function dispose() {
    if (disposed) return;
    disposed = true;
    stopPolling();
    removeEventListener("keydown", onKey);
    for (const off of offs) off();
    unExited?.();
    el.remove();
  }

  // ---------------------------------------------------------------- go
  if (opts.mode === "host") void host();
  else if (opts.mode === "resume") void resume();
  else autoJoin(code);

  return {
    el,
    get source() {
      return source;
    },
    dispose,
  };
}
