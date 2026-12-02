/**
 * THE TERMINAL: the Bourse Quotation Service, Model 7 (docs/ui/terminal.html, the approved look, made real).
 *
 * A bakelite phosphor set over the city. Live from the applied view: the status line (clock, base rate, your cash and
 * grade), the monitor (every listed company's mid and its move since the quarter opened), the page in the main tile
 * (F1–F8), the order ticket and the wire. Opens from the Bourse door / T (ctx.open("terminal", {opener, ticker})).
 *
 *   F1 WEI   Bourse monitor: all listed, mid, change since the quarter opened, your holding.
 *   F2 DES   A security: mid, P_ref, listing, the last four quarters' earnings, last dividend, payout, holders ≥ 10%.
 *   F3 GP    Its price graph: the mids this set has seen since it was switched on in this session, the quarter's opening.
 *   F4 BOND  The bonds board and every bond order (Docket lines).
 *   F5 PORT  Your shares, bonds, margin loans and shorts; what selling each holding now pays (the engine's quote).
 *   F6 NEWS  The wire: the Bourse's events as they happened in this session.
 *   F7 RIVL  The public record on each rival: grade, deeds, shares, bonds.
 *   F8 ORD   Every Bourse order the Docket offers you now, greyed ones with the engine's reason.
 *
 * THE CLIENT NEVER COMPUTES A RULE: the ticket sends its side's Docket line with the quantity typed; what it shows for
 * that quantity is the engine's quote(). FACTS ONLY: no market mood, fair value, P/E, yields, odds or what-ifs; the
 * mock-up's CRV, CRED, CAL and CNCL pages (forecasts, rating sensitivity, motion odds) are not here.
 */
import type { DocketItem, GameEvent, SeatId } from "@lien/engine";
import { BOARD } from "@lien/engine";
import type { ScreenContext } from "../../game/screens";
import type { ProposeResult, SeatView } from "../../source/types";
import {
  bondHint,
  couponText,
  lineKind,
  linesFor,
  quarterName,
  readMarket,
  sellableOf,
  slipQuote,
  stateOf,
  templateLine,
  tickerOf,
  type MarketFacts,
  type Quote,
} from "./facts";
import { civic, esc, F2, Kit, LL, P2, reduced, sentence, sfx } from "./ui";
import { instantMs } from "../../game/motion";

type Fn = "WEI" | "DES" | "GP" | "BOND" | "PORT" | "NEWS" | "RIVL" | "ORD" | "HELP";
const FN: Record<Fn, { f: string; d: string; sec?: boolean }> = {
  WEI: { f: "F1", d: "BOURSE MONITOR" },
  DES: { f: "F2", d: "SECURITY DESCRIPTION", sec: true },
  GP: { f: "F3", d: "PRICE GRAPH", sec: true },
  BOND: { f: "F4", d: "BONDS BOARD" },
  PORT: { f: "F5", d: "YOUR PORTFOLIO" },
  NEWS: { f: "F6", d: "BOURSE WIRE" },
  RIVL: { f: "F7", d: "RIVAL DOSSIERS" },
  ORD: { f: "F8", d: "ORDERS OFFERED" },
  HELP: { f: "", d: "COMMANDS AND KEYS" },
};
const FKEYS: Fn[] = ["WEI", "DES", "GP", "BOND", "PORT", "NEWS", "RIVL", "ORD"];
const FKEY_TAG: Record<string, string> = { WEI: "Bourse monitor", DES: "The security", GP: "Price graph", BOND: "Bonds board", PORT: "Your portfolio", NEWS: "The wire", RIVL: "Rival dossiers", ORD: "Orders offered" };

const C_P = "#7cff7a", C_A = "#ffb347", C_N = "#ff7a5f";
const arrow = (v: number) => (v > 0 ? "▲" : v < 0 ? "▼" : "=");
const cls = (v: number) => (v < 0 ? "dn" : "up");
const pc = (v: number, d = 2) => (v > 0 ? "+" : v < 0 ? "−" : "±") + Math.abs(v * 100).toFixed(d) + "%";

interface Sample {
  label: string;
  mid: number;
}
interface Wire {
  when: string;
  text: string;
  go: string | null;
}

const MARKUP = `
<div class="mk-dim" aria-hidden="true"></div>
<div class="mk-set">
  <div class="shell"></div>
  <span class="plate mk-badge-plate" aria-hidden="true"><b>BOURSE QUOTATION SERVICE</b><small>MODEL 7 · PORTHAVEN</small></span>
  <div class="trim"><div class="recess"><div class="crt is-off" id="mkCrt">
    <div class="crt__tube">
      <div class="scr" id="mkScr">
        <div class="st">
          <span class="st__l a">B·Q·S MODEL 7</span>
          <span class="st__m d" id="mkClock"></span>
          <span class="st__r"><span class="sw" id="mkInk" aria-hidden="true"></span><span>YOU</span><span class="d">CASH</span><span id="mkCash" data-tag="Cash in hand"></span><span class="st__grade" id="mkGrade" data-tag="Credit rating"></span></span>
        </div>
        <div class="cmd">
          <label class="cmd__p a" for="mkCmd">BQS7&gt;</label>
          <input id="mkCmd" type="text" autocomplete="off" spellcheck="false" aria-autocomplete="list" aria-controls="mkSug" placeholder="Type a function or a ticker, then GO">
          <span id="mkMsg" class="d" aria-live="polite"></span>
          <div id="mkSug" role="listbox" aria-label="Suggestions" hidden></div>
        </div>
        <div class="body">
          <section class="tile tile--main" aria-labelledby="mkHd">
            <div class="tile__hd" id="mkHd"></div>
            <nav class="mn" id="mkMn" aria-label="Page menu"></nav>
            <div class="bd" id="mkBd"></div>
          </section>
          <div class="col">
            <section class="tile" aria-label="Monitor">
              <div class="tile__hd"><span class="a">MONITOR</span><span class="d" id="mkMonHd">LAST · SINCE QUARTER OPENED</span></div>
              <div class="mon" id="mkMon"></div>
            </section>
            <section class="tile" aria-label="Order ticket" id="mkTicketTile">
              <div class="tile__hd"><span class="a">ORDER TICKET</span><span class="d" id="mkTkFloor"></span></div>
              <div class="tk" id="mkTk"></div>
            </section>
          </div>
        </div>
        <div class="ft">
          <button class="ft__w" id="mkWire" type="button"><span class="a">WIRE</span><span id="mkWireTx"></span></button>
          <span class="d">F1–F8 FUNCTIONS · GO RUNS · CANCEL CLEARS · BKSP BACK</span>
        </div>
      </div>
    </div>
    <div class="crt__bri"></div><div class="crt__scan"></div><div class="crt__vig"></div><div class="crt__glare"></div>
  </div></div></div>
  <div class="deck">
    <div class="deck__l">
      <div class="knob"><button class="dial" id="mkBright" type="button" data-own-press aria-label="Brightness, normal. Click or use the arrow keys." style="--rot:0deg"></button>BRIGHT</div>
      <div class="knob"><span id="mkMute"></span>SOUND</div>
    </div>
    <div class="keys" role="group" aria-label="Terminal keys">
      <button class="ll-fkey k-cancel" id="mkKCancel" type="button" aria-label="Cancel (Esc)" data-tag="Cancel" data-tag-d="Clears the command line, then the staged order. With nothing to clear, Esc switches the set off." data-tag-key="Esc"><span class="ll-fkey__glass"><span class="ll-fkey__n">ESC</span><span class="ll-fkey__lg">CANCEL</span></span><span class="ll-fkey__lamp" aria-hidden="true"></span></button>
      <span class="gap"></span>
      <div class="keys__fn" role="tablist" aria-label="Terminal screens" id="mkFnKeys">
        ${FKEYS.map((fn, i) => `<button class="ll-fkey" id="mkF${i + 1}" type="button" role="tab" aria-selected="false" data-fn="${fn}" aria-label="${FKEY_TAG[fn]} (${fn}, F${i + 1})" data-tag="${fn} · ${FKEY_TAG[fn]}" data-tag-key="F${i + 1}"><span class="ll-fkey__glass"><span class="ll-fkey__n">F${i + 1}</span><span class="ll-fkey__lg">${fn}</span></span><span class="ll-fkey__lamp" aria-hidden="true"></span></button>`).join("")}
        <span class="gap"></span>
        <button class="ll-fkey k-help" id="mkKHelp" type="button" role="tab" aria-selected="false" data-fn="HELP" aria-label="Commands and keys (HELP)" data-tag="HELP · Commands and keys" data-tag-key="?"><span class="ll-fkey__glass"><span class="ll-fkey__n">?</span><span class="ll-fkey__lg">HELP</span></span><span class="ll-fkey__lamp" aria-hidden="true"></span></button>
      </div>
      <button class="ll-fkey k-go" id="mkKGo" type="button" aria-label="Go (Enter)" data-tag="Go" data-tag-d="Runs the command line, or sends the staged order." data-tag-key="⏎"><span class="ll-fkey__glass"><span class="ll-fkey__n">⏎</span><span class="ll-fkey__lg">GO</span></span><span class="ll-fkey__lamp" aria-hidden="true"></span></button>
    </div>
    <div class="deck__r">
      <span class="led" aria-hidden="true"></span>
      <button class="ll-sec ll-sec--s" id="mkLeave" type="button" data-tag="Leave the Terminal" data-tag-d="Switches the set off and goes back to the city." data-tag-key="Esc"><span class="ll-sec__t">Leave</span><span class="ll-keycap">Esc</span></button>
    </div>
  </div>
</div>
<aside id="mkNote" class="ll-paper ll-paper--onion" hidden aria-live="polite"></aside>`;

export interface TerminalApi {
  open(arg?: unknown): void;
  close(reason?: string): void;
  isOpen(): boolean;
  onView(v: SeatView): void;
  /** For scripted checks. */
  debug: Record<string, unknown>;
}

export function createTerminal(ctx: ScreenContext): TerminalApi {
  const el = document.createElement("section");
  el.id = "mkTerm";
  el.className = "mk-term";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-label", "The Terminal: Bourse Quotation Service, Model 7");
  el.hidden = true;
  el.innerHTML = MARKUP;
  ctx.mount.appendChild(el);
  const qs = <T extends HTMLElement = HTMLElement>(s: string) => el.querySelector(s) as T;
  const qsa = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = el) => [...r.querySelectorAll(s)] as T[];
  const E = {
    crt: qs("#mkCrt"),
    cmd: qs<HTMLInputElement>("#mkCmd"),
    msg: qs("#mkMsg"),
    sug: qs("#mkSug"),
    hd: qs("#mkHd"),
    mn: qs("#mkMn"),
    bd: qs("#mkBd"),
    mon: qs("#mkMon"),
    tk: qs("#mkTk"),
    cash: qs("#mkCash"),
    grade: qs("#mkGrade"),
    clock: qs("#mkClock"),
    floor: qs("#mkTkFloor"),
    wire: qs("#mkWireTx"),
    note: qs("#mkNote"),
  };

  const S = { fn: "WEI" as Fn, t: "", back: [] as Array<[Fn, string]>, side: 1 as 1 | -1, qty: 10, armed: false, busy: false, on: false, bright: 0, rv: 0, newsT: null as string | null, done: "" };
  let f: MarketFacts | null = null;
  let lines: DocketItem[] = [];
  let opener: HTMLElement | null = null;
  let pageAfter: (() => void) | null = null;
  let lastMid: Record<string, number> = {};
  const hist = new Map<string, Sample[]>();
  const wire: Wire[] = [];
  const later = (fn: () => void, ms: number) => window.setTimeout(fn, ms);

  // ------------------------------------------------------------------ sounds: the kit's bank, three tube sounds, docs/audio's keys
  const AU = () => LL()?.audio ?? Kit()?.audio ?? null;
  const tube = {
    key() {
      if (!civic("type-key", { volume: 0.35 })) sfx("tick", 1.3);
    },
    on() {
      const A = AU();
      const c: AudioContext | undefined = A?.c;
      if (!c || A.muted || !A.sfx) return;
      const t = c.currentTime + 0.01;
      const b = c.createOscillator(), gb = c.createGain();
      b.type = "triangle";
      b.frequency.setValueAtTime(60, t);
      b.frequency.exponentialRampToValueAtTime(42, t + 0.25);
      gb.gain.setValueAtTime(0, t);
      gb.gain.linearRampToValueAtTime(0.28, t + 0.01);
      gb.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      b.connect(gb).connect(A.sfx);
      b.start(t);
      b.stop(t + 0.35);
    },
    off() {
      const A = AU();
      const c: AudioContext | undefined = A?.c;
      if (!c || A.muted || !A.sfx) return;
      const t = c.currentTime + 0.01;
      const o = c.createOscillator(), g = c.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(900, t);
      o.frequency.exponentialRampToValueAtTime(70, t + 0.35);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.06, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
      o.connect(g).connect(A.sfx);
      o.start(t);
      o.stop(t + 0.45);
    },
    page() {
      const A = AU();
      const c: AudioContext | undefined = A?.c;
      if (!c || A.muted || !A.sfx) return;
      const t = c.currentTime + 0.005;
      [0, 0.028, 0.056].forEach((d, i) => {
        const o = c.createOscillator(), g = c.createGain();
        o.type = "square";
        o.frequency.value = 2400 - i * 300;
        g.gain.setValueAtTime(0, t + d);
        g.gain.linearRampToValueAtTime(0.012, t + d + 0.002);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.025);
        o.connect(g).connect(A.sfx);
        o.start(t + d);
        o.stop(t + d + 0.04);
      });
    },
  };
  const keySnd = () => {
    if (!civic("type-key", { volume: 0.55 })) sfx("click", 0.8);
  };
  const say = (text: string, err = false) => {
    E.msg.textContent = text;
    E.msg.classList.toggle("is-err", err);
    E.msg.classList.toggle("d", !err);
  };
  const err = (m: string) => {
    sfx("denied");
    say(m, true);
  };

  // ------------------------------------------------------------------ the record this set keeps: mids seen, the wire
  function sample(v: SeatView): void {
    const m = readMarket(v);
    if (!m) return;
    const label = `Q${m.quarterOfYear} Y${m.year} R${m.round}`;
    for (const q of m.quotes) {
      const h = hist.get(q.ticker) ?? [];
      if (!h.length) h.push({ label: "LISTING", mid: q.listing }, { label: `Q${m.quarterOfYear} Y${m.year} OPEN`, mid: q.open });
      const lastS = h[h.length - 1]!;
      if (lastS.mid !== q.mid || lastS.label !== label) h.push({ label, mid: q.mid });
      if (h.length > 400) h.splice(2, h.length - 400);
      hist.set(q.ticker, h);
    }
  }
  const nm = (st: ReturnType<typeof stateOf>, id: unknown) => {
    if (id === ctx.seat) return "YOU";
    const s = st.seats.find((x) => x.id === id);
    if (s) return s.name.toUpperCase();
    if (id === "EXCHEQUER" || id === "CITY") return "THE CITY";
    const c = st.modules.bourse?.companies?.[String(id)];
    return (c ? c.name : String(id ?? "")).toUpperCase();
  };
  function onEvents(events: GameEvent[], v: SeatView | null): void {
    const st = v ? stateOf(v) : f?.st;
    if (!st) return;
    const when = `Q${st.clock.quarterOfYear}·R${st.clock.round}`;
    for (const raw of events) {
      const ev = raw as unknown as { type: string; [k: string]: unknown };
      if (!ev.type.startsWith("bourse/")) continue;
      const t = typeof ev.ticker === "string" ? ev.ticker : null;
      let text = "";
      switch (ev.type) {
        case "bourse/trade": {
          const q = Number(ev.qty);
          text = `${nm(st, ev.seat)} ${q > 0 ? "BOUGHT" : "SOLD"} ${Math.abs(q)} ${t} AT ${P2(Number(ev.avgPriceCents))}${ev.onFloor ? " ON THE FLOOR" : ""}`;
          break;
        }
        case "bourse/earnings":
          text = `${t} EARNINGS ${F2(Number(ev.earnings))} · EPS ${P2(Number(ev.eps))}`;
          break;
        case "bourse/dividend":
          text = `${t} PAYS ${F2(Number(ev.dps))} A SHARE`;
          break;
        case "bourse/priceUpdate":
          text = `${t} CLOSES THE QUARTER AT ${P2(Number(ev.refCents))} (${pc(Number(ev.changeBp) / 10000, 1)})`;
          break;
        case "bourse/ipo":
          text = `${t} LISTED BY ${nm(st, ev.seat)} AT ${P2(Number(ev.priceCents))}`;
          break;
        case "bourse/tenderOffer":
          text = `${nm(st, ev.bidder)} BIDS ${P2(Number(ev.priceCents))} FOR ${ev.qty} ${t}`;
          break;
        case "bourse/offerClosed":
          text = `${t} BID CLOSES: ${ev.success ? "CONTROL PASSES" : "FAILS"} (${ev.bought} BOUGHT)`;
          break;
        case "bourse/bondIssued":
          text = `${nm(st, ev.issuer)} ISSUES ${ev.units} BONDS AT ${couponText(Number(ev.couponBp))}, ${ev.quarters} QUARTERS`;
          break;
        case "bourse/bondDefault":
          text = `${nm(st, ev.issuer)} DEFAULTS ON ITS BONDS`;
          break;
        case "bourse/coupon":
          text = `COUPON PAID ON ${ev.bond}: ${F2(Number(ev.perUnit))} A UNIT`;
          break;
        case "bourse/bondMatured":
          text = `${ev.bond} MATURES AND REPAYS`;
          break;
        case "bourse/marginCall":
          text = ev.seat === ctx.seat ? `MARGIN CALL ON YOUR ${t} LOAN` : "";
          break;
        case "bourse/municipalised":
          text = `${t} BOUGHT OUT BY THE CITY AT ${P2(Number(ev.priceCents))}`;
          break;
        case "bourse/control":
          text = `${nm(st, ev.seat)} TAKES CONTROL OF ${t}`;
          break;
        default:
          text = "";
      }
      if (text) wire.unshift({ when, text, go: t });
    }
    if (wire.length > 120) wire.length = 120;
    if (wire[0]) E.wire.textContent = wire[0].text;
  }

  // ------------------------------------------------------------------ charts: phosphor lines on a recessive grid, with a crosshair
  function chart(host: HTMLElement | null, o: { n: number; series: Array<{ v: number[]; c: string; fill?: boolean; dot?: boolean }>; refs?: Array<{ v: number; c: string; l: string }>; left?: number; bottom?: number; yf: (v: number) => string; read: (i: number) => string; xt?: Array<{ i: number; l: string; line?: boolean }> }) {
    if (!host) return;
    host.innerHTML = `<canvas></canvas><canvas></canvas><div class="xr" hidden></div>`;
    const [cv, ov] = qsa<HTMLCanvasElement>("canvas", host) as [HTMLCanvasElement, HTMLCanvasElement];
    const xr = host.querySelector<HTMLElement>(".xr")!;
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    const k = (Kit()?.scale || 1) * Math.min(2, devicePixelRatio || 1);
    [cv, ov].forEach((c) => {
      c.width = Math.max(1, Math.round(w * k));
      c.height = Math.max(1, Math.round(h * k));
    });
    const g = cv.getContext("2d")!, og = ov.getContext("2d")!;
    g.setTransform(k, 0, 0, k, 0, 0);
    og.setTransform(k, 0, 0, k, 0, 0);
    const L = o.left ?? 76, R = 14, Tp = 12, B = o.bottom ?? 30, n = o.n;
    const all = o.series.flatMap((s) => s.v).concat((o.refs ?? []).map((r) => r.v));
    let lo = Math.min(...all), hi = Math.max(...all);
    const pad = (hi - lo) * 0.08 || 1;
    lo -= pad;
    hi += pad;
    const raw = (hi - lo) / 4, mag = Math.pow(10, Math.floor(Math.log10(raw))), fr = raw / mag, step = (fr < 1.5 ? 1 : fr < 3 ? 2 : fr < 7 ? 5 : 10) * mag;
    const X = (i: number) => L + (w - L - R) * (n > 1 ? i / (n - 1) : 0), Y = (v: number) => Tp + (h - Tp - B) * (1 - (v - lo) / (hi - lo));
    const font = '22px VT323, "VT323 Fallback", monospace';
    g.font = font;
    g.textBaseline = "middle";
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) {
      const y = Math.round(Y(v));
      g.strokeStyle = "rgba(124,255,122,.09)";
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(L, y + 0.5);
      g.lineTo(w - R, y + 0.5);
      g.stroke();
      g.fillStyle = "#3f9c48";
      g.textAlign = "right";
      g.fillText(o.yf(v), L - 12, y);
    }
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    (o.xt ?? []).forEach((t) => {
      const x = X(t.i);
      if (t.line) {
        g.strokeStyle = "rgba(124,255,122,.12)";
        g.setLineDash([2, 4]);
        g.beginPath();
        g.moveTo(x + 0.5, Tp);
        g.lineTo(x + 0.5, h - B);
        g.stroke();
        g.setLineDash([]);
      }
      g.fillStyle = "#3f9c48";
      g.fillText(t.l, Math.min(w - R - 40, Math.max(L + 40, x)), h - 6);
    });
    g.strokeStyle = "rgba(124,255,122,.32)";
    g.beginPath();
    g.moveTo(L + 0.5, Tp);
    g.lineTo(L + 0.5, h - B + 0.5);
    g.lineTo(w - R, h - B + 0.5);
    g.stroke();
    (o.refs ?? []).forEach((r) => {
      if (r.v < lo || r.v > hi) return;
      const y = Y(r.v);
      g.strokeStyle = r.c;
      g.lineWidth = 1.5;
      g.setLineDash([7, 6]);
      g.beginPath();
      g.moveTo(L, y);
      g.lineTo(w - R, y);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = r.c;
      g.font = font;
      g.textAlign = "left";
      g.fillText(r.l, L + 10, y - 7);
    });
    o.series.forEach((s) => {
      if (s.fill) {
        g.beginPath();
        s.v.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v))));
        g.lineTo(X(s.v.length - 1), h - B);
        g.lineTo(X(0), h - B);
        g.closePath();
        const gr = g.createLinearGradient(0, Tp, 0, h - B);
        gr.addColorStop(0, "rgba(124,255,122,.14)");
        gr.addColorStop(1, "rgba(124,255,122,0)");
        g.fillStyle = gr;
        g.fill();
      }
      g.beginPath();
      s.v.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v))));
      g.strokeStyle = s.c;
      g.lineWidth = 2;
      g.shadowColor = s.c;
      g.shadowBlur = 6;
      g.lineJoin = "round";
      g.stroke();
      g.shadowBlur = 0;
      if (s.dot) {
        const i = s.v.length - 1;
        g.fillStyle = s.c;
        g.beginPath();
        g.arc(X(i), Y(s.v[i]!), 4.5, 0, 7);
        g.fill();
      }
    });
    let cur = -1;
    const show = (i: number) => {
      cur = Math.max(0, Math.min(n - 1, i));
      og.clearRect(0, 0, w, h);
      const x = X(cur), s0 = o.series[0]!, y = Y(s0.v[cur]!);
      og.strokeStyle = "rgba(255,179,71,.75)";
      og.lineWidth = 1;
      og.setLineDash([4, 4]);
      og.beginPath();
      og.moveTo(x + 0.5, Tp);
      og.lineTo(x + 0.5, h - B);
      og.moveTo(L, y + 0.5);
      og.lineTo(w - R, y + 0.5);
      og.stroke();
      og.setLineDash([]);
      og.fillStyle = s0.c;
      og.beginPath();
      og.arc(x, y, 5, 0, 7);
      og.fill();
      og.fillStyle = "#ffb347";
      og.fillRect(0, y - 13, L - 4, 26);
      og.fillStyle = "#061008";
      og.font = font;
      og.textAlign = "right";
      og.textBaseline = "middle";
      og.fillText(o.yf(s0.v[cur]!), L - 10, y);
      xr.hidden = false;
      xr.textContent = o.read(cur);
      const xw = xr.offsetWidth;
      xr.style.left = (x + 16 + xw > w - R ? x - 16 - xw : x + 16) + "px";
      xr.style.top = Math.max(0, Math.min(h - B - 34, y - 46)) + "px";
      host.setAttribute("aria-valuetext", o.read(cur));
    };
    const hide = () => {
      og.clearRect(0, 0, w, h);
      xr.hidden = true;
      cur = -1;
    };
    host.onpointermove = (e) => {
      const K = Kit();
      const p = K?.toStage ? K.toStage(e) : { x: e.offsetX, y: 0 };
      const r = K?.toStage ? K.toStage(host) : { left: 0 };
      show(Math.round(((p.x - r.left - L) / (w - L - R)) * (n - 1)));
    };
    host.onpointerleave = () => {
      if (document.activeElement !== host) hide();
    };
    host.onfocus = () => show(cur < 0 ? n - 1 : cur);
    host.onblur = hide;
    host.onkeydown = (e) => {
      const st = e.shiftKey ? 4 : 1, at = cur < 0 ? n - 1 : cur;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        show(at - st);
        sfx("dial");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        show(at + st);
        sfx("dial");
      }
    };
    host.tabIndex = 0;
    host.setAttribute("role", "img");
  }

  // ------------------------------------------------------------------ the pages
  const quote = (t: string): Quote | undefined => f?.quotes.find((q) => q.ticker === t);
  const isT = (t: string) => !!quote(t);
  const menu = (items: Array<[string, string, boolean?]>) => items.map((it, i) => `<button class="mi" type="button" data-go="${esc(it[0])}"${it[2] ? ' aria-current="true"' : ""}><b>${i + 1})</b>${esc(it[1])}</button>`).join("");
  const secHd = (q: Quote) => `<span>${esc(q.ticker)} &lt;EQUITY&gt; ${S.fn}</span><span class="d">${esc(q.name.toUpperCase())}</span><span>${q.held ? `${q.held} SH HELD` : ""}</span>`;
  const fnHd = (code: string, title: string, right = "") => `<span>${code}</span><span class="d">${esc(title)}</span><span>${esc(right)}</span>`;
  const lineRow = (d: DocketItem) => {
    const k = lines.push(d) - 1;
    const off = d.available === false;
    // FACTS ONLY: a rumour line's hint states odds ("believed ~70%"), so it is left off; bond hints lose their yield
    const hint = lineKind(d) === "rumour" ? "" : lineKind(d) === "buyBond" || lineKind(d) === "sellBond" ? bondHint(d) : d.hint ?? "";
    return `<button class="rowb${off ? " is-off" : ""}" type="button" data-line="${k}"${off ? ` aria-disabled="true" data-tag="${esc(d.label)}" data-tag-why="${esc(sentence(d.reason ?? ""))}"` : ` data-tag="${esc(d.label)}" data-tag-d="${esc(hint)}"`}><span class="${off ? "d" : "a"}">${esc(d.label.toUpperCase())}</span><span class="r">${typeof d.cost === "number" && d.cost > 0 ? esc(F2(d.cost)) : ""}</span><span class="${off ? "dn" : "d"}">${esc((off ? d.reason ?? "" : hint).toUpperCase())}</span></button>`;
  };
  const spark = (t: string) => {
    const h = (hist.get(t) ?? []).slice(-16).map((s) => s.mid);
    if (h.length < 2) return `<svg viewBox="0 0 120 24" aria-hidden="true"></svg>`;
    const lo = Math.min(...h), hi = Math.max(...h), r = hi - lo || 1;
    const pts = h.map((x, i) => `${((i / (h.length - 1)) * 120).toFixed(1)},${(22 - ((x - lo) / r) * 20).toFixed(1)}`).join(" ");
    const up = h[h.length - 1]! >= h[0]!;
    return `<svg viewBox="0 0 120 24" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${up ? C_P : C_N}" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
  };

  type Page = { hd: string; mn: Array<[string, string, boolean?]>; bd: string; after?: () => void };
  const PAGES: Record<Fn, () => Page> = {
    WEI() {
      const m = f!;
      const up = m.quotes.filter((q) => q.chg > 0.0005).length, dn = m.quotes.filter((q) => q.chg < -0.0005).length;
      return {
        hd: fnHd("WEI", `BOURSE MONITOR · ALL ${m.quotes.length} LISTED`, `Q${m.quarterOfYear} · ROUND ${m.round}`),
        mn: [["DES", "DES SECURITY"], ["GP", "GP GRAPH"], ["ORD", "ORD ORDERS"]],
        bd: `<div class="figs">
          <div class="fig"><span class="lbl">RISING · FALLING</span><span class="big">${up} / ${dn}</span><small>SINCE Q${m.quarterOfYear} OPENED</small></div>
          <div class="fig"><span class="lbl">BASE RATE</span><span class="big">${(m.baseBp / 100).toFixed(2)}%</span><small>THE EXCHEQUER'S</small></div>
          <div class="fig"><span class="lbl">YOUR SHARES AT THE MID</span><span class="big">${esc(F2(m.sharesAtQuote))}</span><small>${m.quotes.filter((q) => q.held).length} COMPANIES</small></div></div>
          <div class="tb" style="grid-template-columns:64px minmax(0,1fr) 100px 100px 100px 90px">
            <span class="h">TKR</span><span class="h">COMPANY</span><span class="h r">LAST</span><span class="h r">CHG</span><span class="h r">%CHG</span><span class="h r">YOURS</span>
            ${m.quotes
              .map((q) => {
                const c = q.mid - q.open;
                return `<button class="rowb${q.ticker === S.t ? " is-sel" : ""}" type="button" data-t="${esc(q.ticker)}" aria-label="${esc(q.name)}, ${P2(q.mid)}"><span class="a">${esc(q.ticker)}</span><span>${esc(q.name.toUpperCase())}</span><span class="r">${P2(q.mid)}</span><span class="r ${cls(c)}">${arrow(c)}${P2(Math.abs(c))}</span><span class="r ${cls(c)}">${pc(q.chg)}</span><span class="r${q.held ? "" : " d"}">${q.held || "—"}</span></button>`;
              })
              .join("")}
          </div>`,
      };
    },
    DES() {
      const q = quote(S.t)!;
      const c = q.mid - q.open;
      const eps = q.outstanding ? q.earnings.map((e) => e / q.outstanding) : [];
      const h = hist.get(q.ticker) ?? [];
      return {
        hd: secHd(q),
        mn: [["GP", "GP GRAPH"], ["BUY", "BUY"], ["SELL", "SELL"], [`NEWS ${q.ticker}`, "NEWS"]],
        bd: `<div style="display:grid; grid-template-columns:minmax(0,1fr) 440px; gap:36px; height:100%">
          <div style="display:flex; flex-direction:column; min-height:0">
            <span class="lbl">MID · FLORINS A SHARE</span>
            <div style="display:flex; align-items:baseline; gap:26px; margin-top:4px"><span class="big" style="font-size:80px; line-height:72px">${P2(q.mid)}</span>
              <span class="mid ${cls(c)}" style="font-size:34px">${arrow(c)} ${P2(Math.abs(c))} &nbsp;${pc(q.chg)}</span></div>
            <span class="d" style="margin-top:6px">REFERENCE PRICE ${P2(q.ref)} · QUARTER OPENED ${P2(q.open)}</span>
            <div class="ch" id="mkDesCh" style="flex:1 1 auto; margin-top:18px; min-height:150px" aria-label="${esc(q.ticker)}: the mids this set has seen"></div>
            <span class="d" style="margin-top:6px">LISTED AT ${P2(q.listing)}: <span class="${cls(q.mid - q.listing)}">${pc(q.listing ? q.mid / q.listing - 1 : 0, 1)}</span> SINCE · ${h.length} READINGS</span>
          </div>
          <div>
            <dl class="kv" style="margin:0">
              <dt>EARNINGS, LAST 4 QTRS</dt><dd>${q.earnings.length ? q.earnings.map((e) => P2(e)).join(" · ") : "—"}</dd>
              <dt>EARNINGS / SH, LAST QTR</dt><dd>${eps.length ? P2(eps[eps.length - 1]!) : "—"}</dd>
              <dt>DIVIDEND / SH, LAST</dt><dd>${P2(q.lastDps)}</dd>
              <dt>PAYOUT</dt><dd>${(q.payoutBp / 100).toFixed(0)}% OF EARNINGS</dd>
              <dt>SHARES · WITH THE JOBBER</dt><dd>${q.outstanding} · ${q.jobber}</dd>
            </dl>
            <div class="sect"><span class="lbl">YOUR POSITION</span>${q.held ? `<div>${q.held} SH · ${q.outstanding ? ((q.held / q.outstanding) * 100).toFixed(1) : "0"}% · ${esc(F2(q.held * q.mid))} AT THE MID</div><div class="d">${q.paid !== null ? `PAID ${esc(F2(q.paid))}` : ""}</div>` : `<div class="d">NONE HELD</div>`}</div>
            <div class="sect"><span class="lbl">HOLDERS ≥ 10%</span>${q.holders.length ? q.holders.map((x) => `<div>${esc(x.who.toUpperCase())} · ${x.qty} SH · ${((x.qty / q.outstanding) * 100).toFixed(0)}%</div>`).join("") : `<div class="d">NONE ON THE REGISTER</div>`}</div>
            ${q.municipal ? `<div class="sect"><span class="dn">BOUGHT OUT BY THE CITY</span></div>` : ""}
          </div></div>`,
        after() {
          const v = h.map((s) => s.mid / 100);
          if (v.length < 2) return;
          chart(qs("#mkDesCh"), { n: v.length, left: 64, bottom: 26, series: [{ v, c: C_P, fill: true, dot: true }], refs: [{ v: q.open / 100, c: "rgba(255,179,71,.8)", l: "QTR OPEN" }], yf: (x) => x.toFixed(0), read: (i) => `${h[i]!.label}  ${(h[i]!.mid / 100).toFixed(2)}` });
        },
      };
    },
    GP() {
      const q = quote(S.t)!;
      const h = hist.get(q.ticker) ?? [];
      const v = h.map((s) => s.mid / 100);
      const hi = Math.max(...v), lo = Math.min(...v);
      return {
        hd: secHd(q),
        mn: [["DES", "DES"], ["BUY", "BUY"], ["SELL", "SELL"]],
        bd: `<div style="display:flex; flex-direction:column; height:100%">
          <div class="lg"><span class="up"><i></i>${esc(q.ticker)} MID ${P2(q.mid)}</span><span class="a"><i class="ds"></i>QUARTER OPENED ${P2(q.open)}</span><span class="d" style="margin-left:auto">HIGH ${hi.toFixed(2)} · LOW ${lo.toFixed(2)}</span></div>
          <div class="ch" id="mkGpCh" style="flex:1 1 auto; margin-top:14px" aria-label="${esc(q.ticker)} price graph. Use the arrow keys to move the crosshair."></div>
          <p class="d" style="margin:10px 0 0">THE LISTING, THE QUARTER'S OPENING, THEN EVERY MID THIS SET HAS READ SINCE IT WAS SWITCHED ON.</p></div>`,
        after() {
          if (v.length < 2) return;
          chart(qs("#mkGpCh"), { n: v.length, series: [{ v, c: C_P, fill: true, dot: true }], refs: [{ v: q.open / 100, c: "rgba(255,179,71,.85)", l: "QTR OPEN" }], yf: (x) => x.toFixed(2), read: (i) => `${h[i]!.label} · ${v[i]!.toFixed(2)}` });
        },
      };
    },
    BOND() {
      const m = f!;
      const docket = ctx.docket(/^bourse\/(buyBond|sellBond|issueBond)$/);
      return {
        hd: fnHd("BOND", "BONDS BOARD · FACE ƒ100 · COUPONS QUARTERLY", `${m.bonds.length} ISSUES`),
        mn: [["PORT", "PORT"], ["ORD", "ORD"]],
        bd: `<div class="tb" style="grid-template-columns:150px minmax(0,1fr) 90px 170px 90px 90px 80px">
            <span class="h">ISSUE</span><span class="h">ISSUER</span><span class="h r">COUPON</span><span class="h r">MATURES</span><span class="h r">ISSUED</span><span class="h r">DEALER</span><span class="h r">YOURS</span>
            ${m.bonds.map((b) => `<span class="a">${esc(b.id)}</span><span>${esc(b.issuerName.toUpperCase())}${b.status === "defaulted" ? ' <span class="dn">IN DEFAULT</span>' : ""}</span><span class="r">${couponText(b.couponBp)}</span><span class="r">${esc(quarterName(b.maturityQuarter).toUpperCase())}</span><span class="r">${b.outstanding}</span><span class="r">${b.dealer}</span><span class="r${b.held ? "" : " d"}">${b.held || "—"}</span>`).join("") || `<span class="d" style="grid-column:1/-1">NO BONDS ON THE BOARD.</span>`}
          </div>
          <div class="sect"><span class="lbl">ORDERS</span><div class="tb mk-lines" style="grid-template-columns:minmax(0,1.3fr) 130px minmax(0,1fr)">${docket.map(lineRow).join("") || `<span class="d" style="grid-column:1/-1">NO BOND ORDER IS OFFERED NOW.</span>`}</div></div>`,
      };
    },
    PORT() {
      const m = f!;
      const docket = ctx.docket(/^bourse\/sell$/);
      const rows = m.quotes.filter((q) => q.held > 0);
      const sellNow = (q: Quote) => {
        const n = sellableOf(docket, q.ticker);
        const fl = n ? slipQuote(m.st, m.seat, q.ticker, -1, n) : null;
        return fl ? `${P2(fl.cash)}${n < q.held ? ` (${n})` : ""}` : "—";
      };
      return {
        hd: fnHd("PORT", "YOUR PORTFOLIO", `CASH ${F2(m.cash)}`),
        mn: [["SELL", "SELL"], ["BOND", "BOND"], ["ORD", "ORD"]],
        bd: `<div class="figs">
          <div class="fig"><span class="lbl">SHARES AT THE MID</span><span class="big">${esc(F2(m.sharesAtQuote))}</span><small>${rows.reduce((s, q) => s + q.held, 0)} SHARES</small></div>
          <div class="fig"><span class="lbl">CASH IN HAND</span><span class="big">${esc(F2(m.cash))}</span><small>${m.margin.length ? `${m.margin.length} MARGIN LOAN${m.margin.length > 1 ? "S" : ""}` : "NO MARGIN LOAN"} · ${m.shorts.length ? `${m.shorts.length} SHORT${m.shorts.length > 1 ? "S" : ""}` : "NO SHORTS"}</small></div>
          <div class="fig"><span class="lbl">BONDS</span><span class="big">${m.bondUnits}</span><small>UNITS OF ƒ100 FACE</small></div></div>
          <div class="tb" style="grid-template-columns:90px 80px 140px 100px 140px minmax(0,1fr)">
            <span class="h">POSITION</span><span class="h r">QTY</span><span class="h r">PAID</span><span class="h r">LAST</span><span class="h r">AT THE MID</span><span class="h r">SELL NOW PAYS</span>
            ${rows.length ? rows.map((q) => `<button class="rowb" type="button" data-t="${esc(q.ticker)}"><span class="a">${esc(q.ticker)}</span><span class="r">${q.held}</span><span class="r">${q.paid !== null ? P2(q.paid) : "—"}</span><span class="r">${P2(q.mid)}</span><span class="r">${P2(q.held * q.mid)}</span><span class="r d">${sellNow(q)}</span></button>`).join("") : `<span class="d" style="grid-column:1/-1">NO SHARES HELD.</span>`}
            ${m.shorts.map((s) => `<span class="a">${esc(s.ticker)}</span><span class="r dn">−${s.qty}</span><span class="r d">SHORT</span><span class="r">${P2(quote(s.ticker)?.mid ?? 0)}</span><span class="r d">ESCROW ${P2(s.collateral)}</span><span></span>`).join("")}
            ${m.margin.map((x) => `<span class="a">${esc(x.ticker)}</span><span class="r">${x.pledged}</span><span class="r d">PLEDGED</span><span class="r">${x.rateBp !== null ? (x.rateBp / 100).toFixed(2) + "%" : ""}</span><span class="r dn">LOAN ${P2(x.principal)}</span><span class="${x.called ? "dn" : "d"}">${x.called ? "MARGIN CALL" : ""}</span>`).join("")}
          </div>
          <p class="d" style="margin:10px 0 0">"SELL NOW PAYS" IS THE JOBBER'S QUOTE FOR THE SHARES YOU ARE FREE TO SELL, AFTER YOUR OWN IMPACT AND COMMISSION.</p>
          ${m.bonds.filter((b) => b.held).length ? `<div class="sect"><span class="lbl">BONDS HELD</span>${m.bonds.filter((b) => b.held).map((b) => `<div>${esc(b.id)} · ${couponText(b.couponBp)} ${esc(b.issuerName.toUpperCase())} · ${b.held} UNITS · MATURES ${esc(quarterName(b.maturityQuarter).toUpperCase())}</div>`).join("")}</div>` : ""}`,
      };
    },
    NEWS() {
      const t = S.newsT;
      const list = wire.filter((w) => !t || w.go === t || w.text.includes(t));
      return {
        hd: fnHd("NEWS", t ? `BOURSE WIRE · ON ${t}` : "BOURSE WIRE · NEWEST FIRST", "TELEPRINTER 3"),
        mn: [["NEWSALL", "ALL STORIES", !t], ...(S.t ? ([[`NEWS ${S.t}`, S.t, t === S.t]] as Array<[string, string, boolean]>) : [])],
        bd: `<div class="tb" style="grid-template-columns:110px minmax(0,1fr) 90px; row-gap:6px">${
          list.map((w, i) => `<button class="rowb" type="button" data-news="${i}"${w.go ? ` data-t="${esc(w.go)}"` : ""}><span class="a">${esc(w.when)}</span><span style="white-space:normal">${esc(w.text)}</span><span class="r a">${w.go ? esc(w.go) + " ▸" : ""}</span></button>`).join("") ||
          `<span class="d" style="grid-column:1/-1">NOTHING ON THE WIRE SINCE THE SET WAS SWITCHED ON.</span>`
        }</div>`,
      };
    },
    RIVL() {
      const m = f!;
      const rivals = m.st.seats.filter((s) => s.id !== m.seat);
      if (!rivals.length) return { hd: fnHd("RIVL", "RIVAL DOSSIERS"), mn: [], bd: `<span class="d">NO RIVALS AT THE TABLE.</span>` };
      S.rv = Math.max(0, Math.min(rivals.length - 1, S.rv));
      const r = rivals[S.rv]!;
      const credit = (m.st.modules.banking as unknown as { credit?: Record<string, { rating?: string }> }).credit ?? {};
      const deeds = m.st.lots.filter((l) => l.owner === r.id);
      const shares = m.quotes.map((q) => [q.ticker, m.st.shares.holdings[r.id]?.[q.ticker] ?? 0, q.outstanding] as const).filter((x) => x[1] > 0);
      const bonds = Object.entries(m.st.bonds.holdings[r.id] ?? {}).filter(([, u]) => u > 0);
      const issued = m.bonds.filter((b) => b.issuer === r.id);
      return {
        hd: fnHd("RIVL", "RIVAL DOSSIERS · PUBLIC RECORD ONLY", `${S.rv + 1} OF ${rivals.length}`),
        mn: rivals.map((x, i) => [`RIVL ${i + 1}`, x.name.toUpperCase(), i === S.rv] as [string, string, boolean]),
        bd: `<div style="display:flex; align-items:center; gap:18px"><span class="swatch" style="background:${esc(r.ink)}"></span><span class="mid" style="font-size:40px">${esc(r.name.toUpperCase())}</span>${r.status === "bankrupt" ? '<span class="dn">BANKRUPT</span>' : ""}</div>
          <div class="figs" style="margin-top:22px">
            <div class="fig"><span class="lbl">RATING</span><span class="big">${esc(credit[r.id]?.rating ?? "—")}</span><small>AT THE LAST QUARTER END</small></div>
            <div class="fig"><span class="lbl">DEEDS</span><span class="big">${deeds.length}</span><small>ON THE BOARD</small></div>
            <div class="fig"><span class="lbl">SQUARE</span><span class="big">${r.position}</span><small>${esc((BOARD[r.position]?.name ?? "").toUpperCase())}</small></div></div>
          <div style="display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.2fr); gap:40px">
            <div class="sect" style="margin-top:0"><span class="lbl">DEEDS</span>${deeds.length ? deeds.slice(0, 12).map((l) => `<div>${esc((BOARD[l.square]?.name ?? String(l.square)).toUpperCase())}${l.mortgaged ? ' <span class="dn">MORTGAGED</span>' : ""}</div>`).join("") + (deeds.length > 12 ? `<div class="d">AND ${deeds.length - 12} MORE</div>` : "") : `<div class="d">NONE</div>`}</div>
            <div><div class="sect" style="margin-top:0"><span class="lbl">SHARES ON THE REGISTER</span>${shares.length ? shares.map(([t, n, out]) => `<div>${esc(t)} ${n} SH · ${out ? ((n / out) * 100).toFixed(0) : 0}%</div>`).join("") : `<div class="d">NONE</div>`}</div>
              <div class="sect"><span class="lbl">BONDS HELD · ISSUED</span><div>${bonds.length ? bonds.map(([id, u]) => `${esc(id)} ${u}`).join(" · ") : "NONE HELD"}</div><div class="d">${issued.length ? issued.map((b) => `${esc(b.id)} ${couponText(b.couponBp)} ×${b.outstanding}`).join(" · ") : "NONE ISSUED"}</div></div></div></div>`,
      };
    },
    ORD() {
      const docket = ctx.docket(/^(bourse\/|banking\/(marginBorrow|marginSell)$)/);
      const groups: Array<[string, (d: DocketItem) => boolean]> = [
        ["OPENING BELL", (d) => lineKind(d) === "bell"],
        ["SHARES", (d) => lineKind(d) === "buy" || lineKind(d) === "sell"],
        ["MARGIN", (d) => lineKind(d) === "margin" || lineKind(d) === "repay"],
        ["SHORTS", (d) => lineKind(d) === "short" || lineKind(d) === "cover"],
        ["BONDS", (d) => /Bond$/.test(lineKind(d))],
        ["CORPORATE", (d) => ["takeover", "payout", "chairLoan", "ipo", "rumour", "other"].includes(lineKind(d))],
      ];
      const sel = S.t;
      const body = groups
        .map(([name, test]) => {
          const ls = docket.filter(test).filter((d) => name !== "SHARES" || !sel || tickerOf(d) === sel);
          return ls.length ? `<div class="sect"><span class="lbl">${name}${name === "SHARES" && sel ? ` · ${esc(sel)}` : ""}</span><div class="tb mk-lines" style="grid-template-columns:minmax(0,1.3fr) 130px minmax(0,1fr)">${ls.map(lineRow).join("")}</div></div>` : "";
        })
        .join("");
      return {
        hd: fnHd("ORD", "ORDERS OFFERED TO YOU NOW", f!.myTurn ? "YOUR TURN" : "ANOTHER PLAYER'S TURN"),
        mn: [["DES", "DES"], ["PORT", "PORT"], ["BOND", "BOND"]],
        bd: `<div class="mk-ord">${body || `<span class="d">THE BOURSE OFFERS YOU NO ORDER NOW.</span>`}</div>`,
      };
    },
    HELP() {
      const rows: Array<[string, string, string]> = [
        ["<TKR> DES", "A SECURITY: PRICE, EARNINGS, HOLDERS", `${S.t} DES`],
        ["<TKR> GP", "ITS PRICE GRAPH, WITH A CROSSHAIR", `${S.t} GP`],
        ["WEI", "ALL LISTED AT A GLANCE", "WEI"],
        ["BOND", "THE BONDS BOARD AND BOND ORDERS", "BOND"],
        ["PORT", "YOUR SHARES, BONDS, LOANS AND SHORTS", "PORT"],
        ["NEWS", "THE BOURSE WIRE", "NEWS"],
        ["RIVL", "THE PUBLIC RECORD ON RIVALS", "RIVL"],
        ["ORD", "EVERY ORDER THE BOURSE OFFERS YOU", "ORD"],
        ["BUY 10 <TKR>", "STAGES AN ORDER ON THE TICKET", `BUY 10 ${S.t}`],
      ];
      return {
        hd: fnHd("HELP", "COMMANDS AND KEYS", "MODEL 7"),
        mn: [["DES", "DES"], ["WEI", "WEI"], ["PORT", "PORT"]],
        bd: `<div style="display:grid; grid-template-columns:minmax(0,1.5fr) minmax(0,1fr); gap:44px">
          <div class="tb" style="grid-template-columns:200px minmax(0,1fr); row-gap:2px">${rows.map(([a, b, go]) => `<button class="rowb" type="button" data-go="${esc(go)}"><span class="a">${esc(a)}</span><span>${b}</span></button>`).join("")}</div>
          <div><span class="lbl">KEYS</span>
            <dl class="kv" style="margin:6px 0 0; grid-template-columns:130px 1fr"><dt>F1–F8</dt><dd style="text-align:left">THE AMBER FUNCTIONS</dd><dt>GO · ENTER</dt><dd style="text-align:left">RUN THE COMMAND</dd><dt>CANCEL</dt><dd style="text-align:left">CLEAR IT · ESC LEAVES</dd><dt>BKSP</dt><dd style="text-align:left">BACK A PAGE</dd><dt>↑ ↓</dt><dd style="text-align:left">PICK A SECURITY</dd><dt>1–9</dt><dd style="text-align:left">A NUMBERED MENU ITEM</dd><dt>M · MUTE</dt><dd style="text-align:left">SOUND ON / OFF</dd></dl></div></div>`,
      };
    },
  };

  // ------------------------------------------------------------------ rendering
  function render(anim = true): void {
    f = readMarket(ctx.view());
    if (!f) return;
    if (!S.t || !isT(S.t)) S.t = f.quotes.find((q) => q.held)?.ticker ?? f.quotes[0]?.ticker ?? "";
    if (FN[S.fn].sec && !S.t) S.fn = "WEI";
    lines = [];
    const pg = PAGES[S.fn]();
    E.hd.innerHTML = pg.hd;
    E.mn.innerHTML = menu(pg.mn);
    E.mn.dataset.items = JSON.stringify(pg.mn.map((m) => m[0]));
    E.bd.innerHTML = pg.bd;
    E.bd.classList.remove("is-load");
    if (anim && !reduced()) {
      void E.bd.offsetWidth;
      E.bd.classList.add("is-load");
    }
    pageAfter = pg.after ?? null;
    if (pageAfter) {
      const run = pageAfter;
      requestAnimationFrame(() => pageAfter === run && run());
      later(() => pageAfter === run && run(), 80); // a hidden or throttled window may never run the frame
    }
    const fk = FN[S.fn].f;
    qsa(".ll-fkey[data-fn]").forEach((b) => {
      const on = (!!fk && b.id === "mkF" + fk.slice(1)) || (S.fn === "HELP" && b.id === "mkKHelp");
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
    });
    status();
    renderMon();
    renderTicket();
    try {
      LL()?.hydrate?.(E.bd);
    } catch {
      /* decorative */
    }
  }

  function status(): void {
    if (!f) return;
    E.clock.textContent = `Q${f.quarterOfYear} · YR ${f.year} · ROUND ${f.round} · ${f.myTurn ? "YOUR TURN" : "TURN: " + nm(f.st, f.st.turn.active)} · BASE ${(f.baseBp / 100).toFixed(2)}%`;
    const txt = F2(f.cash);
    if (E.cash.textContent !== txt) {
      const K = Kit();
      if (E.cash.textContent && K?.odometer && !reduced()) {
        try {
          K.odometer(E.cash, f.cash / 100, { decimals: 2 });
        } catch {
          E.cash.textContent = txt;
        }
      } else E.cash.textContent = txt;
    }
    E.cash.dataset.tagV = txt;
    E.grade.textContent = f.grade || "—";
    E.grade.dataset.tagV = f.grade || "—";
    const me = f.st.seats.find((s) => s.id === f!.seat);
    const ink = qs("#mkInk");
    if (me) ink.style.background = me.ink;
    E.floor.textContent = f.floor ? "ON THE FLOOR · NO SPREAD, NO COMMISSION" : "FROM YOUR DESK";
    E.floor.classList.toggle("a", f.floor);
  }

  function renderMon(): void {
    if (!f) return;
    E.mon.innerHTML = f.quotes
      .map(
        (q) =>
          `<button class="rowb${q.ticker === S.t ? " is-sel" : ""}" type="button" data-t="${esc(q.ticker)}" id="mkMon${esc(q.ticker)}" aria-label="${esc(q.name)} ${P2(q.mid)}, ${pc(q.chg)} this quarter"><span class="a">${esc(q.ticker)}</span><span class="r">${P2(q.mid)}</span><span class="r ${cls(q.chg)}">${pc(q.chg)}</span><span>${spark(q.ticker)}</span></button>`,
      )
      .join("");
  }

  /** The engine's dry run of the staged order (ctx.check): its refusal greys SEND before anything is sent. */
  const chk = { key: "", res: null as ProposeResult | null, asking: "" };
  function engineVerdict(action: DocketItem["action"]): string {
    const key = JSON.stringify(action) + "@" + (ctx.view()?.version ?? 0);
    if (chk.key === key) return chk.res && !chk.res.ok ? chk.res.message : "";
    if (chk.asking !== key) {
      chk.asking = key;
      void ctx.check(action).then((r) => {
        if (chk.asking !== key) return;
        chk.asking = "";
        chk.key = key;
        chk.res = r;
        // only a refusal changes what the ticket shows (until it comes, the ticket is as the Docket has it)
        if (r && !r.ok && S.on && !el.querySelector("#mkTkSend.is-holding, #mkTkSend.is-armed")) renderTicket();
      });
    }
    return "";
  }

  function ticketState() {
    const docket = ctx.docket(/^bourse\/(buy|sell)$/);
    const q = quote(S.t);
    const tpl = q ? templateLine(docket, q.ticker, S.side) : null;
    const max = S.side > 0 ? (q?.jobber ?? 0) : q ? sellableOf(docket, q.ticker) : 0;
    const okQty = Number.isInteger(S.qty) && S.qty >= 1 && (!max || S.qty <= max);
    const fill = q && tpl && okQty && f ? slipQuote(f.st, f.seat, q.ticker, S.side, S.qty) : null;
    let why = "";
    let refused = "";
    if (!tpl) why = S.side > 0 ? "NO BUY ORDER IS OFFERED NOW" : q?.held ? "YOUR SHARES ARE NOT FREE TO SELL" : `YOU HOLD NO ${S.t}`;
    else if (!okQty) why = max ? `QUANTITY 1 TO ${max}` : "SET A QUANTITY";
    // the Docket's own line greyed (not your turn, say): SEND greys at once, before any server check answers
    else if (tpl.available === false) {
      refused = tpl.reason ?? "Not available now";
      why = refused.toUpperCase();
    } else if (!S.busy) {
      refused = engineVerdict({ ...(tpl.action as object), qty: S.qty } as DocketItem["action"]);
      if (refused) why = refused.toUpperCase();
    }
    return { q, tpl, max, fill, why, refused };
  }
  const isBig = (st: ReturnType<typeof ticketState>) => !!st.fill && !!f && (st.fill.side < 0 ? st.fill.qty >= (st.q?.held ?? 0) : -st.fill.cash > f.cash * 0.5);

  function renderTicket(): void {
    if (!f) return;
    const st = ticketState();
    const { q, fill, why, max, refused } = st;
    const focusId = document.activeElement && E.tk.contains(document.activeElement) ? document.activeElement.id : null;
    const caret = focusId === "mkTkQty" ? (qs<HTMLInputElement>("#mkTkQty").selectionStart ?? null) : null;
    const big = !why && isBig(st);
    const greyNote = st.tpl && st.tpl.available === false ? `${st.tpl.label.toUpperCase()}: ${(st.tpl.reason ?? "").toUpperCase()}` : "";
    const sendTag = why
      ? `data-tag="Send" data-tag-why="${esc(refused ? sentence(refused) : sentence(why.toLowerCase()))}"`
      : `data-tag="${S.side > 0 ? "Buy" : "Sell"} ${S.qty} ${esc(S.t)}" data-tag-d="${big ? (S.side < 0 ? "Your whole holding: hold SEND to stamp it." : "More than half your cash: hold SEND to stamp it.") : "One press sends it to the jobber."}"`;
    E.tk.innerHTML = `
      <div class="tk__r"><div class="seg" role="radiogroup" aria-label="Side"><button type="button" role="radio" id="mkTkBuy" aria-checked="${S.side > 0}">BUY</button><button type="button" role="radio" id="mkTkSell" aria-checked="${S.side < 0}">SELL</button></div>
        <span><span class="a">${esc(S.t)}</span> <span class="d">${esc((q?.name ?? "").toUpperCase().slice(0, 22))}</span></span></div>
      <div class="tk__r"><label for="mkTkQty" class="d">QTY</label><span class="qty"><button type="button" id="mkTkMinus" aria-label="One fewer">−</button><input id="mkTkQty" inputmode="numeric" autocomplete="off" value="${S.qty || ""}" aria-invalid="${!!why && !refused}" aria-describedby="mkTkPv"><button type="button" id="mkTkPlus" aria-label="One more">+</button></span>
        <span class="${why && !refused ? "dn" : "d"}">${(!refused && why) || (S.side > 0 ? `JOBBER HOLDS ${max}` : `${max} FREE TO SELL`)}</span></div>
      <div class="tk__fig"><div><span class="lbl">FILL / SH</span><span class="mid${fill ? "" : " d"}">${fill ? P2(fill.avg) : "—"}</span></div>
        <div><span class="lbl">${S.side > 0 ? "YOU PAY" : "YOU RECEIVE"}</span><span class="mid ${fill ? (S.side > 0 ? "dn" : "up") : "d"}" id="mkTkCash" ${fill ? `data-tag="${S.side > 0 ? "You pay" : "You receive"}" data-tag-v="${esc(F2(Math.abs(fill.cash)))}" data-tag-d="Consideration ${esc(F2(fill.notional))}, commission ${esc(F2(fill.commission))}."` : ""}>${fill ? esc(F2(Math.abs(fill.cash))) : "—"}</span></div></div>
      <p class="tk__pv" id="mkTkPv">${S.done ? esc(S.done) : refused ? `<span class="dn">${esc(refused.toUpperCase())}</span>` : fill ? `CASH → <b>${esc(F2(f.cash + fill.cash))}</b> · ${esc(S.t)} ${P2(q?.mid ?? 0)} → <b>${P2(fill.newMid)}</b>${fill.floor ? " · FLOOR" : ` · COMM ${P2(fill.commission)}`}` : greyNote ? `<span class="dn">${esc(greyNote)}</span>` : ""}</p>
      <button type="button" id="mkTkSend" class="${S.armed && !why ? (big ? "is-hold" : "is-ready") : ""}" aria-disabled="${!!why}" ${sendTag}><span style="font-size:26px; opacity:1">${big ? "HOLD TO " : ""}SEND ${S.side > 0 ? "BUY" : "SELL"} ${S.qty || ""} ${esc(S.t)}</span><span>&lt;${big ? "HOLD" : "GO"}&gt;</span></button>`;
    qs("#mkKGo").classList.toggle("is-ready", S.armed && !why);
    wireTicket(big);
    if (focusId) {
      const fe = el.querySelector<HTMLInputElement>("#" + focusId);
      if (fe) {
        fe.focus({ preventScroll: true });
        if (caret !== null)
          try {
            fe.setSelectionRange(caret, caret);
          } catch {
            /* not a text field */
          }
      }
    }
    try {
      LL()?.hydrate?.(E.tk);
    } catch {
      /* decorative */
    }
  }

  function wireTicket(big: boolean): void {
    const L = LL();
    const press = (id: string, sound: string, fn: () => void) => {
      const b = qs(id);
      if (!b) return;
      if (L?.press) L.press(b, { sound, onCommit: fn });
      else b.addEventListener("click", fn);
    };
    press("#mkTkBuy", "click", () => {
      S.side = 1;
      S.armed = true;
      S.done = "";
      renderTicket();
    });
    press("#mkTkSell", "click", () => {
      S.side = -1;
      S.armed = true;
      S.done = "";
      const n = sellableOf(ctx.docket(/^bourse\/sell$/), S.t);
      if (n && S.qty > n) S.qty = n;
      renderTicket();
    });
    press("#mkTkMinus", "dial", () => {
      S.qty = Math.max(1, (S.qty || 1) - 1);
      S.armed = true;
      S.done = "";
      renderTicket();
    });
    press("#mkTkPlus", "dial", () => {
      S.qty = (S.qty || 0) + 1;
      S.armed = true;
      S.done = "";
      renderTicket();
    });
    const qi = qs<HTMLInputElement>("#mkTkQty");
    qi.oninput = () => {
      const v = qi.value.replace(/\D/g, "").slice(0, 4);
      if (v !== qi.value) qi.value = v;
      S.qty = v ? +v : 0;
      S.armed = true;
      S.done = "";
      tube.key();
      renderTicket();
    };
    qi.onkeydown = (e) => {
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        S.qty = Math.max(1, (S.qty || 0) + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1));
        S.armed = true;
        sfx("dial");
        renderTicket();
      } else if (e.key === "Enter") {
        e.preventDefault();
        S.armed = true;
        renderTicket();
        qs("#mkTkSend").focus();
        say(isBig(ticketState()) ? "CHECK THE FILL, THEN HOLD SEND TO STAMP IT." : "CHECK THE FILL, THEN GO TO SEND.");
      }
    };
    const b = qs("#mkTkSend");
    const refuse = () => {
      const st = ticketState();
      if (st.why) say(st.why + ". NOTHING WAS SENT.", true);
      try {
        L?.tag?.show?.(b, true);
      } catch {
        /* the tag is a nicety */
      }
    };
    if (big && L?.stamps?.hold) L.stamps.hold(b, { onComplete: () => void send(), onRefuse: refuse, onArm: () => say("PRESS SEND AGAIN WITHIN 5 SECONDS TO STAMP IT."), onCancel: () => say("LET GO EARLY. NOTHING WAS SENT.") });
    else if (L?.press) L.press(b, { sound: "clunk", onCommit: () => void send(), onRefuse: refuse });
    else b.addEventListener("click", () => void send());
  }

  // ------------------------------------------------------------------ sending: a Docket line, through the engine
  async function propose(d: DocketItem, action = d.action): Promise<boolean> {
    if (S.busy) return false;
    if (d.available === false && action === d.action) {
      err(`${d.label.toUpperCase()}: ${(d.reason ?? "NOT AVAILABLE NOW").toUpperCase()}`);
      return false;
    }
    S.busy = true;
    let r;
    try {
      r = await ctx.propose(action);
    } finally {
      S.busy = false;
    }
    if (!r.ok) {
      err(`REFUSED: ${r.message.toUpperCase()}. NOTHING WAS SENT.`);
      shake();
      return false;
    }
    await ctx.queue.idle();
    return true;
  }
  const shake = () => {
    E.tk.classList.remove("ll-shake-x");
    void E.tk.offsetWidth;
    E.tk.classList.add("ll-shake-x");
  };

  async function send(): Promise<void> {
    const st = ticketState();
    if (S.busy) return;
    if (st.why || !st.tpl) {
      sfx("denied");
      shake();
      say((st.why || "NO ORDER") + ". NOTHING WAS SENT.", true);
      return;
    }
    const btn = qs("#mkTkSend");
    btn.classList.remove("is-ready", "is-hold");
    btn.setAttribute("aria-busy", "true");
    (btn.firstElementChild as HTMLElement).textContent = "SENDING TO THE JOBBER…";
    sfx("typewriter", 5);
    const action = { ...(st.tpl.action as object), qty: S.qty } as DocketItem["action"];
    const ok = await propose({ ...st.tpl, available: true }, action);
    S.armed = false;
    if (!ok) {
      renderTicket();
      return;
    }
    render(false);
    const b2 = qs("#mkTkSend");
    b2.classList.add("is-done");
    if (S.done) (b2.firstElementChild as HTMLElement).textContent = S.done;
    later(() => {
      if (S.on && qs("#mkTkSend")?.classList.contains("is-done")) {
        S.done = "";
        renderTicket();
      }
    }, 3600);
  }

  /** The contract note: the engine's bourse/trade event, as the Merchant Bank's printer gives it. */
  let noteT = 0;
  function printNote(ev: { qty: number; ticker: string; avgPriceCents: number; notional: number; commission: number; onFloor: boolean; kind: string }): void {
    if (!S.on) return;
    const sl = E.note;
    const buy = ev.qty > 0;
    const q = quote(ev.ticker);
    clearTimeout(noteT);
    sl.hidden = false;
    sl.className = "ll-paper ll-paper--onion is-printing";
    const total = buy ? ev.notional + ev.commission : ev.notional - ev.commission;
    sl.innerHTML = `<h4>Merchant Bank of Porthaven</h4><div class="ll-fileno">Contract note · ${esc(f?.quarterLabel ?? "")}, round ${f?.round ?? ""}</div>
      <p>${buy ? "Bought" : "Sold"} <b>${Math.abs(ev.qty)} ${esc(ev.ticker)}</b>${q ? `, ${esc(q.name)},` : ""} ${buy ? "from" : "to"} the Bourse jobber at <b>${esc(F2(ev.avgPriceCents))}</b> a share${ev.onFloor ? ", on the floor" : ""}.</p>
      <ul class="ll-leaders"><li><span>Consideration</span><span class="ll-dots"></span><span>${esc(F2(ev.notional))}</span></li><li><span>Commission</span><span class="ll-dots"></span><span>${esc(F2(ev.commission))}</span></li>
      <li class="tot"><span>${buy ? "Debited" : "Credited"}</span><span class="ll-dots"></span><span>${esc(F2(total))}</span></li></ul>
      <div class="hint">Click to file it away.</div>`;
    if (!civic("ticker", { duration: 0.7, volume: 0.7 })) sfx("typewriter", 9);
    void sl.offsetWidth;
    sl.classList.remove("is-printing");
    sl.classList.add("is-out");
    later(() => {
      try {
        LL()?.stamps?.impress?.(sl, "filled", { word: buy ? "BOUGHT" : "SOLD", bottom: (f?.quarterLabel ?? "").toUpperCase(), width: 124, at: { x: sl.clientWidth - 96, y: sl.clientHeight - 66 }, ghost: false, sound: true });
      } catch {
        /* the stamp is a nicety */
      }
    }, instantMs(reduced() ? 50 : 760));
    noteT = later(fileNote, 7000);
  }
  function fileNote(): void {
    const sl = E.note;
    if (sl.hidden) return;
    clearTimeout(noteT);
    sl.classList.add("is-gone");
    sfx("slide");
    later(() => {
      sl.hidden = true;
      sl.className = "ll-paper ll-paper--onion";
    }, instantMs(450));
  }
  E.note.addEventListener("click", fileNote);

  // ------------------------------------------------------------------ the command line
  const norm = (v: string) => v.toUpperCase().replace(/<\s*EQUITY\s*>|<|>/g, " ").replace(/\bEQUITY\b/g, " ").replace(/\s+/g, " ").trim();
  function go(fn: Fn, opts: { t?: string; noBack?: boolean; say?: string } = {}): void {
    if (fn !== S.fn || opts.t) {
      if (!opts.noBack) S.back.push([S.fn, S.t]);
      if (S.back.length > 30) S.back.shift();
    }
    if (opts.t) S.t = opts.t;
    S.fn = fn;
    tube.page();
    render();
    say(opts.say || `${FN[fn].sec ? S.t + " <EQUITY> " : ""}${fn} · ${FN[fn].d}`);
  }
  function pickT(t: string, keepFn = false): void {
    if (!isT(t)) return;
    S.t = t;
    S.done = "";
    if (keepFn && FN[S.fn].sec) go(S.fn, { t });
    else go("DES", { t });
  }
  function stage(side: 1 | -1, qty: number, t: string): void {
    if (!isT(t)) return err("NO SUCH TICKER.");
    S.side = side;
    S.qty = Math.max(1, Math.floor(qty) || 1);
    S.armed = true;
    S.done = "";
    if (S.t !== t) {
      S.t = t;
      render();
    } else renderTicket();
    qs("#mkTkSend")?.focus({ preventScroll: true });
    sfx("clunk");
    const st = ticketState();
    say(st.why ? st.why : isBig(st) ? `ORDER STAGED: ${side > 0 ? "BUY" : "SELL"} ${S.qty} ${t}. HOLD SEND TO STAMP IT · CANCEL CLEARS.` : `ORDER STAGED: ${side > 0 ? "BUY" : "SELL"} ${S.qty} ${t}. GO SENDS IT · CANCEL CLEARS.`, !!st.why);
  }
  function back(): void {
    const b = S.back.pop();
    if (!b) return say("NO EARLIER PAGE.");
    S.fn = b[0];
    S.t = b[1];
    tube.page();
    render();
    say(`BACK TO ${b[0]}`);
  }
  function run(raw: string): void {
    const s = norm(raw);
    hideSug();
    if (!s) return say("TYPE A FUNCTION OR A TICKER FIRST. HELP LISTS THEM.");
    E.cmd.value = "";
    const tk = s.split(" ");
    const held = (t: string) => sellableOf(ctx.docket(/^bourse\/sell$/), t);
    if (/^\d$/.test(tk[0]!) && tk.length === 1) {
      const items = JSON.parse(E.mn.dataset.items || "[]") as string[];
      const it = items[+tk[0]! - 1];
      return it ? act(it) : err(`NO ITEM ${tk[0]} ON THIS PAGE.`);
    }
    if (tk[0] === "BUY" || tk[0] === "SELL") {
      const n = tk.find((x) => /^\d+$/.test(x));
      const t = tk.find(isT) || S.t;
      return stage(tk[0] === "BUY" ? 1 : -1, n ? +n : tk[0] === "SELL" ? held(t) || 1 : 10, t);
    }
    if (tk[0] === "MUTE" || tk[0] === "SOUND" || (tk[0] === "M" && tk.length === 1)) {
      try {
        LL()?.audio?.toggle?.();
      } catch {
        /* no audio */
      }
      return say(LL()?.audio?.muted ? "SOUND OFF. M AGAIN BRINGS IT BACK." : "SOUND ON.");
    }
    if (tk[0] === "BACK") return back();
    if (isT(tk[0]!)) {
      const t = tk[0]!, fn = tk[1];
      if (!fn) return pickT(t);
      if (fn === "BUY" || fn === "SELL") return stage(fn === "BUY" ? 1 : -1, +(tk[2] || (fn === "SELL" ? held(t) || 1 : 10)), t);
      if (fn in FN && FN[fn as Fn].sec) return go(fn as Fn, { t });
      if (fn === "NEWS") {
        S.newsT = t;
        return go("NEWS");
      }
      return err(`${fn} IS NOT A FUNCTION OF ${t}. TRY ${t} DES OR ${t} GP.`);
    }
    const alias: Record<string, Fn> = { MKT: "WEI", N: "NEWS", H: "HELP", "?": "HELP", MENU: "HELP", BONDS: "BOND", ORDERS: "ORD", RIVALS: "RIVL" };
    const fn = (alias[tk[0]!] ?? tk[0]) as Fn;
    if (fn in FN) {
      if (fn === "NEWS") S.newsT = tk[1] && isT(tk[1]) ? tk[1] : null;
      if (fn === "RIVL" && tk[1]) {
        const k = /^\d+$/.test(tk[1]) ? +tk[1] - 1 : (f?.st.seats.filter((x) => x.id !== f?.seat) ?? []).findIndex((r) => r.name.toUpperCase().includes(tk[1]!));
        if (k >= 0) S.rv = k;
      }
      if (FN[fn].sec && tk[1] && isT(tk[1])) return go(fn, { t: tk[1] });
      return go(fn);
    }
    const sg = suggest(s);
    if (sg.length) return run(sg[0]!.cmd);
    err(`UNKNOWN FUNCTION "${s.slice(0, 18)}". TYPE HELP.`);
  }
  function act(code: string): void {
    if (code === "BUY") return stage(1, S.side > 0 && S.qty ? S.qty : 10, S.t);
    if (code === "SELL") return stage(-1, sellableOf(ctx.docket(/^bourse\/sell$/), S.t) || 1, S.t);
    if (code === "NEWSALL") {
      S.newsT = null;
      return go("NEWS");
    }
    run(code);
  }

  /* autocomplete */
  let sugI = -1;
  let sugL: Array<{ cmd: string; l: string; d: string }> = [];
  function suggest(v: string) {
    const s = norm(v);
    if (!s || !f) return [];
    const parts = s.split(" ");
    const out: Array<{ cmd: string; l: string; d: string }> = [];
    if (parts.length === 1) {
      const p = parts[0]!;
      f.quotes.forEach((x) => {
        if (x.ticker.startsWith(p) || (p.length > 1 && x.name.toUpperCase().split(/\W+/).some((w) => w.length > 2 && w.startsWith(p)))) out.push({ cmd: `${x.ticker} DES`, l: `${x.ticker} <EQUITY>`, d: x.name.toUpperCase() });
      });
      (Object.keys(FN) as Fn[]).forEach((fn) => {
        if (fn.startsWith(p) || (p.length > 2 && FN[fn].d.split(" ").some((w) => w.startsWith(p)))) out.push({ cmd: fn, l: fn, d: FN[fn].d });
      });
      ["BUY", "SELL"].forEach((fn) => {
        if (fn.startsWith(p)) out.push({ cmd: `${fn} 10 ${S.t}`, l: `${fn} 10 ${S.t}`, d: "STAGE AN ORDER ON THE TICKET" });
      });
    } else if (isT(parts[0]!)) {
      const p = parts[parts.length - 1]!;
      ([["DES", "SECURITY DESCRIPTION"], ["GP", "PRICE GRAPH"], ["BUY", "STAGE A BUY"], ["SELL", "STAGE A SELL"], ["NEWS", "STORIES"]] as const).forEach(([fn, d]) => {
        if (parts.length === 2 && fn.startsWith(p)) out.push({ cmd: `${parts[0]} ${fn}`, l: `${parts[0]} <EQUITY> ${fn}`, d });
      });
    }
    return out.slice(0, 6);
  }
  function showSug(): void {
    sugL = suggest(E.cmd.value);
    sugI = -1;
    if (!sugL.length || /^\d$/.test(E.cmd.value.trim())) return hideSug();
    E.sug.innerHTML = sugL.map((s, i) => `<button type="button" role="option" id="mkSug${i}" aria-selected="false" data-i="${i}"><span class="a">${esc(s.l)}</span><span class="d">${esc(s.d)}</span></button>`).join("");
    E.sug.hidden = false;
    E.cmd.setAttribute("aria-expanded", "true");
  }
  function hideSug(): void {
    E.sug.hidden = true;
    sugL = [];
    sugI = -1;
    E.cmd.setAttribute("aria-expanded", "false");
    E.cmd.removeAttribute("aria-activedescendant");
  }
  function moveSug(d: number): boolean {
    if (!sugL.length) return false;
    sugI = ((sugI + d + sugL.length + 1) % (sugL.length + 1));
    if (sugI >= sugL.length) sugI = -1;
    qsa("button", E.sug).forEach((b, i) => b.setAttribute("aria-selected", String(i === sugI)));
    if (sugI >= 0) E.cmd.setAttribute("aria-activedescendant", "mkSug" + sugI);
    sfx("dial");
    return true;
  }
  E.sug.addEventListener("pointerdown", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!b) return;
    e.preventDefault();
    keySnd();
    run(sugL[+b.dataset.i!]!.cmd);
  });
  E.cmd.addEventListener("input", () => {
    tube.key();
    showSug();
  });
  E.cmd.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      flashKey(qs("#mkKGo"));
      run(sugI >= 0 ? sugL[sugI]!.cmd : E.cmd.value);
      return;
    }
    if (e.key === "Tab" && sugL.length) {
      e.preventDefault();
      E.cmd.value = sugL[Math.max(0, sugI)]!.cmd;
      showSug();
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const d = e.key === "ArrowDown" ? 1 : -1;
      if (moveSug(d) || !f) return;
      const ts = f.quotes.map((q) => q.ticker);
      const n = ts[(ts.indexOf(S.t) + d + ts.length) % ts.length]!;
      sfx("dial");
      if (FN[S.fn].sec) go(S.fn, { t: n, noBack: true });
      else {
        S.t = n;
        renderMon();
        renderTicket();
        if (S.fn === "WEI" || S.fn === "ORD") render(false);
        say(`${n} SELECTED · ⏎ OPENS IT`);
      }
      return;
    }
    if (e.key === "Backspace" && !E.cmd.value) {
      e.preventDefault();
      back();
    }
  });

  /* selections inside the glass: a tick on press-down, the page on release */
  const scr = qs("#mkScr");
  scr.addEventListener("pointerdown", (e) => {
    if (!(e as PointerEvent).button && (e.target as HTMLElement).closest("[data-go], [data-t], [data-news], [data-line], #mkWire")) sfx("tick", 0.9);
  });
  scr.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const ln = t.closest<HTMLElement>("[data-line]");
    if (ln) {
      const d = lines[Number(ln.dataset.line)];
      if (!d) return;
      void (async () => {
        if (await propose(d)) {
          render(false);
          say(`${d.label.toUpperCase()} · DONE`);
          sfx("bell", 0.06);
        } else render(false);
      })();
      return;
    }
    const g = t.closest<HTMLElement>("[data-go]");
    if (g) return act(g.dataset.go!);
    const n = t.closest<HTMLElement>("[data-news]");
    if (n) {
      const tk = n.dataset.t;
      if (tk) pickT(tk);
      return;
    }
    const r = t.closest<HTMLElement>("[data-t]");
    if (r) {
      if (S.fn === "PORT" || S.fn === "WEI") return pickT(r.dataset.t!);
      return pickT(r.dataset.t!, true);
    }
  });
  qs("#mkWire").addEventListener("click", () => {
    S.newsT = null;
    go("NEWS");
  });

  /* the keys on the deck */
  function flashKey(b: HTMLElement | null): void {
    if (!b) return;
    b.classList.add("is-down");
    later(() => b.classList.remove("is-down"), 90);
    keySnd();
  }
  const deckKey = (b: HTMLElement, fn: () => void) => {
    const L = LL();
    if (L?.nav?.press) L.nav.press(b, { down: () => keySnd(), onCommit: fn });
    else if (L?.press) L.press(b, { sound: null, onCommit: fn });
    else b.addEventListener("click", fn);
  };
  const fnKey = (b: HTMLElement) => () => {
    const fn = b.dataset.fn as Fn;
    if (fn === "NEWS") S.newsT = null;
    if (fn !== S.fn) go(fn);
  };
  qsa(".ll-fkey[data-fn]").forEach((b) => deckKey(b, fnKey(b)));
  qs("#mkFnKeys").addEventListener("keydown", (e) => {
    const a = qsa(".ll-fkey[data-fn]"), i = a.indexOf(document.activeElement as HTMLElement), d = ({ ArrowRight: 1, ArrowLeft: -1 } as Record<string, number>)[e.key];
    if (i < 0 || !d) return;
    e.preventDefault();
    a[(i + d + a.length) % a.length]!.focus();
  });
  function goKey(): void {
    if (E.cmd.value.trim()) return run(E.cmd.value);
    if (S.armed) {
      const st = ticketState();
      if (!st.why && isBig(st)) {
        qs("#mkTkSend").focus({ preventScroll: true });
        return say("THIS ONE IS STAMPED: HOLD SEND, OR HOLD SPACE ON IT.");
      }
      void send();
      return;
    }
    run("");
  }
  deckKey(qs("#mkKGo"), goKey);
  deckKey(qs("#mkKCancel"), () => {
    if (!cancel()) say("NOTHING TO CANCEL. ESC OR LEAVE SWITCHES THE SET OFF.");
    E.cmd.focus();
  });
  function cancel(): boolean {
    if (E.cmd.value) {
      E.cmd.value = "";
      hideSug();
      say("CLEARED.");
      return true;
    }
    if (S.armed) {
      S.armed = false;
      renderTicket();
      say("ORDER CLEARED. NOTHING WAS SENT.");
      return true;
    }
    return false;
  }
  /* the brightness dial: three detents */
  const BR: Array<[string, number]> = [["normal", 0], ["bright", 60], ["dim", -60]];
  const bright = qs("#mkBright");
  const setBright = (quiet = false) => {
    const [n, r] = BR[S.bright]!;
    E.crt.dataset.bright = n;
    bright.style.setProperty("--rot", r + "deg");
    bright.setAttribute("aria-label", `Brightness, ${n}. Click or use the arrow keys.`);
    if (!quiet) sfx("dial");
  };
  bright.addEventListener("click", () => {
    S.bright = (S.bright + 1) % 3;
    setBright();
  });
  bright.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      S.bright = S.bright === 2 ? 0 : 1;
      setBright();
    }
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      S.bright = S.bright === 1 ? 0 : 2;
      setBright();
    }
  });
  // the sound knob is the kit's own key (LL.buttons.tpl.key), when the kit has it
  try {
    const tpl = LL()?.buttons?.tpl?.key;
    if (tpl) qs("#mkMute").outerHTML = tpl({ id: "mkMute", size: "s", knob: 1, glyph: "mute", label: "Sound", tag: "Sound", body: "Mutes every sound on the set. M does the same.", key: "M", attrs: 'data-ll="mute"' });
    LL()?.buttons?.init?.(el);
  } catch {
    /* no sound knob */
  }
  qs("#mkLeave").addEventListener("click", () => close("x"));
  try {
    LL()?.press?.(qs("#mkLeave"), { sound: "click", onCommit: () => close("x") });
  } catch {
    /* plain click */
  }

  /* keys while the set is the top panel: F1–F8, a printable key goes to the command line, Enter on the body is GO */
  const isTop = () => {
    const t = ctx.desk?.top() as { el?: HTMLElement } | null | undefined;
    return S.on && (!ctx.desk || t?.el === el);
  };
  addEventListener(
    "keydown",
    (e) => {
      if (!isTop() || e.metaKey || e.ctrlKey || e.altKey) return;
      const m = /^F([1-8])$/.exec(e.key);
      if (m) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const b = qs("#mkF" + m[1]);
        flashKey(b);
        fnKey(b)();
        return;
      }
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      if (e.key === "?" ) {
        e.preventDefault();
        go("HELP");
        return;
      }
      if (e.key.length === 1 && /[A-LN-Za-ln-z0-9<>]/.test(e.key)) E.cmd.focus({ preventScroll: true });
      if (e.key === "Enter" && (t === document.body || t === el)) {
        e.preventDefault();
        flashKey(qs("#mkKGo"));
        goKey();
      }
      if ((e.key === "t" || e.key === "T") && t !== E.cmd) e.stopImmediatePropagation();
    },
    true,
  );

  // ------------------------------------------------------------------ switching the set on and off
  function powerOn(arg?: { opener?: HTMLElement | null; ticker?: string; fn?: string; side?: "buy" | "sell"; qty?: number }): void {
    if (S.on) return;
    if (!ctx.desk) return;
    const v = ctx.view();
    if (!v || !readMarket(v)) return;
    S.on = true;
    opener = arg?.opener ?? null;
    if (arg?.ticker) S.t = arg.ticker;
    if (arg?.fn && arg.fn in FN) S.fn = arg.fn as Fn;
    if (arg?.side) S.side = arg.side === "sell" ? -1 : 1;
    if (arg?.qty) S.qty = Math.max(1, Math.floor(arg.qty));
    sample(v);
    el.hidden = false;
    el.setAttribute("data-ll-panel", "");
    el.classList.remove("is-away");
    E.crt.classList.add("is-off");
    E.crt.classList.remove("is-on", "is-going");
    render(false);
    ctx.desk.open(el, {
      kind: "doc",
      opener,
      modal: true,
      focus: E.cmd,
      onClose: (() => {
        if (cancel()) {
          E.cmd.focus();
          return false;
        }
        powerOff();
        return true;
      }) as unknown as (reason: string) => void,
    });
    opener?.setAttribute("aria-expanded", "true");
    later(() => {
      E.crt.classList.remove("is-off", "is-going");
      void E.crt.offsetWidth;
      E.crt.classList.add("is-on");
      tube.on();
      pageAfter?.();
    }, reduced() ? 0 : 240);
    later(() => {
      E.cmd.focus({ preventScroll: true });
      const K = Kit();
      const hello = `CARRIER OK · PORTHAVEN BOURSE · ${f?.quotes.length ?? 0} LISTED · TYPE HELP FOR THE COMMANDS`;
      if (K?.type && !reduced())
        try {
          K.type(E.msg, hello, { speed: 14, sound: false, caret: false });
        } catch {
          say(hello);
        }
      else say(hello);
    }, instantMs(700));
  }
  function powerOff(): void {
    S.on = false;
    hideSug();
    fileNote();
    tube.off();
    E.crt.classList.remove("is-on");
    E.crt.classList.add("is-going");
    opener?.setAttribute("aria-expanded", "false");
    el.classList.add("is-away");
    later(() => {
      if (S.on) return;
      E.crt.classList.add("is-off");
      el.hidden = true;
    }, instantMs(reduced() ? 120 : 430));
  }
  function close(reason = "code"): void {
    if (!S.on) return;
    if (ctx.desk?.isOpen(el)) ctx.desk.close(el, { reason });
    else powerOff();
  }

  // the fill: the engine's event, played while the set is on (a contract note prints, the monitor row flashes)
  ctx.animators.on(
    (ev) => ev.type === "bourse/trade" && (ev as unknown as { seat?: SeatId }).seat === ctx.seat,
    async (ev, a) => {
      if (!S.on) return;
      const t = ev as unknown as { qty: number; ticker: string; avgPriceCents: number; notional: number; commission: number; onFloor: boolean; kind: string };
      S.done = `FILLED ${Math.abs(t.qty)} ${t.ticker} @ ${P2(t.avgPriceCents)}`;
      printNote(t);
      say(`${t.qty > 0 ? "BOUGHT" : "SOLD"} ${Math.abs(t.qty)} ${t.ticker} @ ${P2(t.avgPriceCents)} · CONTRACT NOTE PRINTED`);
      if (!a.instant) {
        if (t.qty > 0) sfx("flutter");
        else {
          sfx("coins");
          later(() => sfx("bell", 0.06), 120);
        }
        await a.wait(300);
      }
    },
  );
  ctx.bus.on("batch", ({ batch }) => {
    onEvents(batch.events, batch.view);
  });

  return {
    open(arg) {
      const a = (arg ?? {}) as { opener?: HTMLElement | null; ticker?: string; fn?: string; side?: "buy" | "sell"; qty?: number };
      if (S.on) {
        if (a.ticker && isT(a.ticker)) pickT(a.ticker, true);
        return;
      }
      powerOn(a);
    },
    close,
    isOpen: () => S.on,
    onView(v) {
      sample(v);
      if (!S.on) return;
      const m = readMarket(v);
      const moved = m ? m.quotes.filter((q) => lastMid[q.ticker] !== undefined && lastMid[q.ticker] !== q.mid).map((q) => q.ticker) : [];
      if (m) lastMid = Object.fromEntries(m.quotes.map((q) => [q.ticker, q.mid]));
      const typing = document.activeElement === E.cmd || el.querySelector("#mkTkQty") === document.activeElement;
      // a send key being held (a big order's stamp) is never redrawn under the player's finger
      const holding = !!el.querySelector("#mkTkSend.is-holding, #mkTkSend.is-armed");
      if (holding) {
        f = m;
        status();
        renderMon();
      } else if (typing) {
        f = m;
        status();
        renderMon();
        renderTicket();
      } else render(false);
      for (const t of moved) el.querySelector("#mkMon" + t)?.classList.add("flash");
    },
    debug: {
      S,
      run,
      send,
      lines: () => lines.map((l) => ({ label: l.label, available: l.available !== false, reason: l.reason ?? null, cost: l.cost ?? null })),
      ticket: () => {
        const st = ticketState();
        return { t: S.t, side: S.side, qty: S.qty, why: st.why, refused: st.refused, fill: st.fill, template: st.tpl ? { label: st.tpl.label, available: st.tpl.available !== false } : null };
      },
      wire: () => wire.slice(0, 10),
      linesFor: (t: string) => linesFor(ctx.docket(/^bourse\//), t, "buy").map((d) => d.label),
    },
  };
}
