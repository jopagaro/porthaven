/**
 * The clerk's desk: a plain debug panel that plays the game straight from the view
 * (every button is a Docket line or an answer; greyed lines show the engine's reason).
 * It is plumbing, not a screen: it shows while no "board" screen is registered, or
 * with ?debug in the address. It lets the game be played and checked before the real
 * screens exist.
 */
import type { Action, DocketItem, GameEvent, SeatId } from "@lien/engine";
import { stateOf, type Batch, type SeatView } from "../source/types";
import type { Game } from "./game";
import { florins } from "./money";
import { exportSave, importSave } from "./saves";

const CSS = `
#ll-debug{position:absolute;inset:24px;display:grid;grid-template-columns:560px 1fr 520px;gap:20px;font:17px/1.35 "Libre Caslon Text",Georgia,serif;color:#2a2418;z-index:50}
#ll-debug section{background:#efe6cf;border:1px solid #b08d3c;border-radius:4px;padding:14px 16px;overflow:auto;box-shadow:0 6px 18px rgba(0,0,0,.35)}
#ll-debug h2{font:20px "IM Fell English SC",Georgia,serif;letter-spacing:.06em;margin:0 0 8px;border-bottom:1px solid #b08d3c88;padding-bottom:4px}
#ll-debug .row{display:flex;justify-content:space-between;gap:10px;padding:2px 0;border-bottom:1px dotted #b08d3c55}
#ll-debug .me{font-weight:700}
#ll-debug button{font:16px "Special Elite","Courier New",monospace;text-align:left;width:100%;margin:3px 0;padding:6px 9px;background:#2b2a26;color:#efe6cf;border:1px solid #b08d3c;border-bottom-width:3px;border-radius:3px;cursor:pointer}
#ll-debug button[disabled]{background:#cfc5ab;color:#6b6250;border-color:#9c8a62;cursor:not-allowed}
#ll-debug button .c{float:right;opacity:.85}
#ll-debug .why{display:block;font:13px "Libre Caslon Text",Georgia,serif;font-style:italic;color:#d9ccb0;margin-top:2px}#ll-debug button[disabled] .why{color:#7a3c2a}
#ll-debug .grp{font:13px "Special Elite",monospace;letter-spacing:.12em;text-transform:uppercase;color:#7a5a12;margin:10px 0 2px}
#ll-debug .log{font:14px/1.35 "Special Elite","Courier New",monospace;white-space:pre-wrap}
#ll-debug .log .ai{color:#5a4a7a}#ll-debug .log .pl{color:#1e6b3a}
#ll-debug .bar{display:flex;gap:8px;flex-wrap:wrap}#ll-debug .bar button{width:auto}
#ll-debug .err{color:#a3271f}
#ll-debug .say{font-size:19px;margin:6px 0 10px}
`;

export function mountDebugDesk(game: Game, stage: HTMLElement): void {
  const style = document.createElement("style");
  style.textContent = CSS;
  document.head.appendChild(style);
  const root = document.createElement("div");
  root.id = "ll-debug";
  root.innerHTML = `<section id="dbgState"></section><section id="dbgDocket"></section><section><h2>The wire</h2><div class="bar" id="dbgBar"></div><div class="log" id="dbgLog"></div></section>`;
  stage.appendChild(root);
  const $ = (id: string) => root.querySelector<HTMLElement>(`#${id}`)!;
  const log: string[] = [];
  let notice = "";

  const bar = $("dbgBar");
  const btn = (label: string, fn: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.onclick = fn;
    bar.appendChild(b);
    return b;
  };
  const paceBtn = btn("", () => game.setSetting("pace", game.settings.pace === "fast" ? "normal" : "fast"));
  const paceLabel = () => (paceBtn.textContent = `Rivals: ${game.settings.pace}`);
  paceLabel();
  btn("Skip (Space)", () => game.queue.skipToMyTurn());
  btn("Save", () => void game.saveGame().then(() => say("Saved to the Continue slot.")));
  btn("Export", () => void game.source.save().then(exportSave));
  btn("Import", () =>
    void importSave()
      .then((s) => game.source.load(s))
      .then(() => say("Loaded."))
      .catch((e: unknown) => say(`Import failed: ${e instanceof Error ? e.message : String(e)}`, true)),
  );
  btn("Quit", () => void game.quit());

  function say(t: string, err = false) {
    notice = err ? `<span class="err">${esc(t)}</span>` : esc(t);
    if (game.view) renderState(game.view);
  }

  game.bus.on("pace", ({ skipping }) => {
    paceLabel();
    paceBtn.textContent += skipping ? " · skipping" : "";
  });
  game.bus.on("refused", ({ code, message }) => say(`Refused (${code}): ${message}`, true));
  game.bus.on("notice", ({ text, kind }) => say(text, kind === "error"));
  game.bus.on("saved", ({ auto, save }) => {
    if (!auto) say(`Saved: ${save.actions.length} actions, quarter ${save.quarter}.`);
  });
  game.bus.on("batch", ({ batch }) => addLog(batch));
  game.bus.on("view", ({ view }) => {
    renderState(view);
    renderDocket(view);
  });

  function addLog(b: Batch) {
    const who = b.cause.seat ? nameOf(b.view, b.cause.seat) : "—";
    const cls = b.cause.by === "ai" ? "ai" : b.cause.by === "player" ? "pl" : "";
    const lines = b.events.filter((e) => e.type !== "core/journal").map(describe);
    log.unshift(`<span class="${cls}">#${b.seq} ${esc(who)} · ${esc(b.cause.type)}</span>\n  ${lines.map(esc).join("\n  ")}`);
    log.length = Math.min(log.length, 60);
    $("dbgLog").innerHTML = log.join("\n");
  }

  function renderState(view: SeatView) {
    const st = stateOf(view);
    const me = view.seat;
    const wait = view.waitingFor === "none" ? "the game is over" : `waiting on ${view.waitingOn.map((s) => nameOf(view, s)).join(", ")} (${view.waitingFor})`;
    const seats = st.seats
      .map((s) => {
        const cash = st.ledger?.cash?.[s.id];
        return `<div class="row ${s.id === me ? "me" : ""}"><span>${esc(s.name)}${s.id === st.turn.active ? " ◂" : ""}</span><span>${typeof cash === "number" ? florins(cash) : "—"} · sq ${s.position} · ${s.status}</span></div>`;
      })
      .join("");
    const result = st.result ? `<p class="say"><b>Game over.</b> ${esc(st.result.reason)}${st.result.winner ? ` Winner: ${esc(nameOf(view, st.result.winner))}.` : ""}</p>` : "";
    $("dbgState").innerHTML = `<h2>Porthaven · the clerk's desk</h2>
      <div class="say">Q${st.clock.quarterOfYear} · Year ${st.clock.year} · round ${st.clock.round} · turn ${st.turn.turnNumber} · ${esc(st.turn.phase)}<br>${esc(wait)}</div>
      ${result}<p class="say">${notice}</p>
      <div class="grp">Magnates</div>${seats}
      <div class="grp">Pending</div>${st.pending.map((p) => `<div class="row"><span>${esc(p.module)}/${esc(p.kind)}</span><span>${p.seats.map((s) => esc(nameOf(view, s))).join(", ")}</span></div>`).join("") || "<i>none</i>"}
      <div class="grp">Post</div><div>${view.post ? `${view.post.unread} unread of ${view.post.items.length}` : "—"}</div>`;
  }

  function renderDocket(view: SeatView) {
    const host = $("dbgDocket");
    host.innerHTML = `<h2>Your Docket</h2>`;
    const add = (label: string, action: Action, item?: DocketItem) => {
      const b = document.createElement("button");
      b.type = "button";
      const cost = item?.cost ? ` <span class="c">${florins(item.cost)}</span>` : "";
      b.innerHTML = `${esc(label)}${cost}${item?.available === false && item.reason ? `<span class="why">${esc(item.reason)}</span>` : item?.hint ? `<span class="why">${esc(item.hint)}</span>` : ""}`;
      if (item?.available === false) b.disabled = true;
      b.onclick = () => {
        b.disabled = true;
        void game.propose(action).then((r) => {
          if (!r.ok) b.disabled = false;
        });
      };
      host.appendChild(b);
    };
    if (view.answers.length) {
      host.insertAdjacentHTML("beforeend", `<div class="grp">Answer</div>`);
      for (const a of view.answers.slice(0, 24)) add(answerLabel(a), a, view.docket.find((d) => JSON.stringify(d.action) === JSON.stringify(a)));
    }
    const groups = new Map<string, DocketItem[]>();
    for (const d of view.docket) {
      if (view.answers.some((a) => JSON.stringify(a) === JSON.stringify(d.action))) continue;
      const g = groups.get(d.group) ?? [];
      g.push(d);
      groups.set(d.group, g);
    }
    for (const [g, items] of groups) {
      host.insertAdjacentHTML("beforeend", `<div class="grp">${esc(g)}</div>`);
      for (const d of items.slice(0, 40)) add(d.label, d.action, d);
    }
    if (!view.docket.length && !view.answers.length) host.insertAdjacentHTML("beforeend", `<i>Nothing for you to do: the rivals are at their desks.</i>`);
  }
}

function nameOf(view: SeatView, seat: SeatId): string {
  return stateOf(view).seats.find((s) => s.id === seat)?.name ?? seat;
}

function answerLabel(a: Action): string {
  const c = (a as { cents?: unknown }).cents;
  return `${a.type}${typeof c === "number" ? ` ${florins(c)}` : ""}`;
}

function describe(e: GameEvent): string {
  const o = e as unknown as Record<string, unknown>;
  const bits = Object.entries(o)
    .filter(([k, v]) => k !== "type" && (typeof v === "number" || typeof v === "string" || typeof v === "boolean"))
    .slice(0, 5)
    .map(([k, v]) => `${k}=${typeof v === "number" && /cents/i.test(k) ? florins(v) : String(v)}`);
  return `${e.type}${bits.length ? " " + bits.join(" ") : ""}`;
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}
