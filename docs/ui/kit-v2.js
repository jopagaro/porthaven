/* =====================================================================
   LIEN & LEDGER · UI KIT v2 · kit-v2.js
   Load at the end of <body>, after kit-v2.css. Replaces kit.js (do not load both). No dependencies.
   One entry point: window.LL (core + LL.<family>). The family globals stay as aliases:
     LL.actions   = window.PA         primary actions
     LL.buttons   = window.LL2        secondary & icon buttons, doors, chips, links
     LL.nav       = window.LLNav      tabs & navigation
     LL.toggles   = window.Kit.tg     toggles & levers
     LL.num       = window.LLNum      sliders, steppers & amounts
     LL.text      = window.TX         text inputs & selectors
     LL.cards     = window.LLCards    cards & documents
     LL.stamps    = window.LLStamps   stamps & confirmations
     LL.feedback  = window.LLFeedback tooltips, badges & notifications
     LL.board     = window.LLBoard    dice, tokens & board selection
     LL.ledger    = window.LLLedger   lists & ledger tables
     LL.panels    = window.LLPanels   panels, modals & transitions
   One AudioContext, one mute (LL.audio.setMuted / M), one calm switch (LL.setCalm / html.ll-rm),
   one tag (LL.tag = the hang tag), one keyboard-focus voice, one sound facade (LL.play / LL.sfx).
   Contents: C0 LL core · C1 Kit v1 core · C2 glyph sprite · F1–F12 families · C9 bindings
   ===================================================================== */
/* =====================================================================
   C0. LL CORE: one namespace, one audio graph, one calm switch, one focus voice
   window.LL is the v2 entry point. window.Kit (v1 core, below) stays as the
   foundation: data, stage, grain, engraved art, the v1 sound bank and FX.
   ===================================================================== */
(() => {
"use strict";
const LL = window.LL = window.LL || {};
LL.version = "2.0.0";
const root = document.documentElement;

/* ---- C0.1 one AudioContext for every family (browsers cap contexts; one graph, one clock) ---- */
const A = LL.audio = LL.audio || {};
A.ctx = null;
A.context = () => {
  if (A.ctx) { if (A.ctx.state === "suspended") A.ctx.resume(); return A.ctx; }
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) throw new Error("no Web Audio");
  A.ctx = new AC();
  /* muted, the one context rests (suspended: nothing is computed); every family's resume() waits for the mute to lift */
  const resume = A.ctx.resume.bind(A.ctx);
  A._resume = resume;
  A.ctx.resume = () => (A.muted ? Promise.resolve() : resume());
  if (A.muted) A._rest();
  return A.ctx;
};
A._restT = 0;
A._rest = () => {
  const c = A.ctx; if (!c) return;
  clearTimeout(A._restT); A._restT = 0;
  if (A.muted) A._restT = setTimeout(() => { A._restT = 0; if (A.muted && c.state === "running") c.suspend().catch(() => {}); }, 400);
  else if (c.state === "suspended") A._resume().catch(() => {});
};
/* every family registers its own setMuted here (see C9); LL.audio.setMuted(m) mutes them all at once */
A._members = []; A._busy = false;
try { A.muted = localStorage.getItem("ll-muted") === "1"; } catch (e) { A.muted = false; }
A.adopt = (name, obj, key = "setMuted") => {
  if (!obj || typeof obj[key] !== "function" || obj[key]._llWrapped) return;
  const orig = obj[key]; A._members.push({name, obj, orig});
  const w = m => A.setMuted(m); w._llWrapped = true; obj[key] = w;
};
A.setMuted = m => {
  m = !!m; if (A._busy) return; A._busy = true; A.muted = m;
  try { localStorage.setItem("ll-muted", m ? "1" : "0"); } catch (e) {}
  A._members.forEach(x => { try { x.orig.call(x.obj, m); } catch (e) {} });
  document.querySelectorAll('.ll-mute,[data-ll="mute"]').forEach(b => { b.setAttribute("aria-pressed", String(m)); });
  A._rest();
  A._busy = false;
};
A.toggle = () => A.setMuted(!A.muted);

/* ---- C0.2 calm motion: html.ll-rm is the single marker every family's CSS reads ---- */
const mq = matchMedia("(prefers-reduced-motion: reduce)");
LL.calm = () => root.classList.contains("ll-rm");
LL._calmForced = null;
LL.setCalm = on => {
  if (on == null) { LL._calmForced = null; on = mq.matches; } else { on = !!on; LL._calmForced = on; }
  const K = window.Kit; if (K) { K._forceRM = on; K.reduced = on; }
  const F = window.LLFeedback; if (F) { F._forced = on; F.reduced = on; }
  const N = window.LLNav; if (N) { N._calm = on; N.reduced = on; }
  const T = window.TX; if (T) T.calm = on;
  root.dataset.motion = on ? "calm" : "full"; root.dataset.motionUser = "1";
  root.classList.toggle("ll-rm", on);
  document.dispatchEvent(new CustomEvent("ll-calm", {detail: {calm: on}}));
  return on;
};
(mq.addEventListener ? mq.addEventListener("change", () => { if (LL._calmForced == null) setTimeout(() => LL.setCalm(null), 0); }) : 0);
if (mq.matches) root.classList.add("ll-rm");

/* ---- C0.3 keyboard focus: one tick(.5) per Tab move, and .is-focus wherever :focus-visible is unreliable ---- */
let kb = false, quietUntil = 0;
LL.quietFocus = (ms = 120) => { quietUntil = performance.now() + ms; };
addEventListener("keydown", e => {
  if (e.key === "Tab" || e.key === "F6") kb = "tab";
  else if (/^(Arrow|Home$|End$|Page)/.test(e.key)) kb = "nav";
}, true);
addEventListener("pointerdown", () => { kb = false; }, true);
document.addEventListener("focusin", e => {
  const t = e.target; if (!kb || !t || !t.classList) return;
  const how = kb; kb = false;
  if (!t.classList.contains("is-focus")) { t.classList.add("is-focus"); t.dataset.llKb = "1"; }
  if (how === "tab" && performance.now() > quietUntil) LL.play("tick", .5);
});
document.addEventListener("focusout", e => { const t = e.target; if (t && t.dataset && t.dataset.llKb) { t.classList.remove("is-focus"); delete t.dataset.llKb; } });

/* ---- C0.4 the desk answers: a click on bare wood or blotter knocks at −24 dB (§3.4). Opt in with [data-ll-wood]. ---- */
document.addEventListener("pointerdown", e => {
  if (e.button) return; const t = e.target; if (!t || !t.closest) return;
  if (t.hasAttribute && t.hasAttribute("data-ll-wood")) LL.play("knock");
});

/* ---- C0.5 one sound facade: LL.play(name, …args) finds the voice in the merged bank ---- */
const banks = () => [window.Kit && Kit.sfx, window.LLFeedback && LLFeedback.sfx, window.LLStamps && LLStamps.sfx, window.LLCards && LLCards.sfx,
  window.LLPanels && LLPanels.sfx, window.LLNav && LLNav.sfx, window.LL2 && LL2.sfx, window.PA && PA.sfx, window.LLBoard && LLBoard.sfx,
  window.LLNum && LLNum.sfx, window.TX && TX.sfx, window.LLLedger && LLLedger.sfx].filter(Boolean);
LL.play = (name, ...args) => { for (const b of banks()) if (typeof b[name] === "function") { try { return b[name](...args); } catch (e) { return; } } };
LL.sfx = new Proxy({}, {get: (_, n) => n === "room" ? (fn => (window.LLFeedback ? LLFeedback.sfx.room(fn) : fn())) : (...a) => LL.play(n, ...a)});

/* ---- C0.6 one tag: the hang tag (feedback family) answers every family's tag call ---- */
const FT = () => window.LLFeedback && LLFeedback.tag;
LL.tag = {
  show(el, now) { const T = FT(); if (!T || !el) return null; return T.show(el, {warm: now !== false}); },
  hide() { const T = FT(); if (T) T.hide(); },
  pin(el, o) { const T = FT(); return T ? T.pin(el, o) : null; },
  current() { const T = FT(); return T && T.cur && !T.cur.dead ? T.cur.trigger : null; },
  refresh() { const T = FT(), c = LL.tag.current(); if (T && c) { T.hide(); T.show(c, {warm: true}); } }
};
/* the {show, hide, current, refresh} shape PA.tag and LL2.tag used; hover dwell is handled globally by the hang tag */
LL.tagAdaptor = () => ({show: (el, now) => { if (now) LL.tag.show(el, true); }, hide: grace => { if (!grace) LL.tag.hide(); },
  current: () => LL.tag.current(), refresh: () => LL.tag.refresh()});
})();

/* =====================================================================
   C1. KIT v1 CORE (window.Kit): data, reduced motion, stage, grain + patterns, engraved art,
   the v1 sound bank, FX (notes, odometer, float, shake, cash, type), keyboard grammar, hydrate, boot.
   Retired here: the v1 tag (→ LL.tag), segmented/checks/levers/faders hydration (→ families), hover clicks.
   ===================================================================== */
(() => {
"use strict";
const Kit = window.Kit = window.Kit || {};
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const later = (fn, ms) => setTimeout(fn, ms);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
Kit.$ = $; Kit.$$ = $$; Kit.esc = esc;

/* ---------------------------------------------------------------------
   0. DATA (shared names, inks, wards, board)
   --------------------------------------------------------------------- */
Kit.INKS = [
  {id:"red",    n:"Stamp Red",      c:"#a3271f", pat:"stripes"},
  {id:"blue",   n:"Carbon Blue",    c:"#2a3f6b", pat:"dots"},
  {id:"green",  n:"Bottle Green",   c:"#2f4f3a", pat:"cross-hatch"},
  {id:"brass",  n:"Brass",          c:"#c09a3c", pat:"chevrons"},
  {id:"claret", n:"Claret",         c:"#7a3c4a", pat:"diamonds"},
  {id:"teal",   n:"Canal Teal",     c:"#3c6b6b", pat:"waves"},
  {id:"violet", n:"Heights Violet", c:"#5a4a7a", pat:"checks"},
  {id:"black",  n:"Lamp Black",     c:"#2b2a26", pat:"solid"}];
Kit.ink = id => Kit.INKS.find(k => k.id === id) || Kit.INKS[0];
Kit.WARDS = [
  {n:"The Docks",c:"#5d6b74",price:60,base:4,build:50},{n:"Tannery Hill",c:"#8a5a3c",price:100,base:6,build:50},
  {n:"Old Market",c:"#6b7a3c",price:140,base:10,build:100},{n:"Foundry Quarter",c:"#4a4a52",price:180,base:14,build:100},
  {n:"Canal District",c:"#3c6b6b",price:220,base:18,build:150},{n:"University Heights",c:"#5a4a7a",price:260,base:22,build:150},
  {n:"Embassy Row",c:"#7a3c4a",price:300,base:26,build:200},{n:"Crown Heights",c:"#9a7a2c",price:350,base:35,build:200}];
Kit.LEVELS = ["Lot","Terrace","Tenement","Block","Tower"];
Kit.ROMAN = ["I","II","III","IV","V","VI","VII","VIII","IX","X","XI","XII"];
/* the 40 squares; kind drives the ribbon icon */
Kit.SQUARES = [
 "Customs House|corner:anchor","Wharf Row|0","Gazette|gazette","Chandler's Lane|0","Assessor's Office|tax","Harbour Tramway|tram","Tanner's Yard|1","Ministry Memo|memo","Hide Street|1","Lime Kiln Road|1",
 "Debtors' Gaol|corner:gaol","Corn Exchange|2","Waterworks|water","Fishmonger's Row|2","Guildhall Lane|2","Market Tramway|tram","Bellows Street|3","Gazette|gazette","Anvil Row|3","Smelter's Way|3",
 "The Bourse|corner:column","Lock Street|4","Ministry Memo|memo","Barge Walk|4","Gas & Light Co.|gas","Canal Tramway|tram","Scholar's Gate|5","Observatory Rise|5","Telephone Exchange|phone","Lyceum Crescent|5",
 "Court of Chancery|corner:gavel","Consulate Square|6","Legation Walk|6","Gazette|gazette","Ambassador's Mile|6","Heights Tramway|tram","Ministry Memo|memo","Crown Terrace|7","Luxury Levy|levy","Sovereign Parade|7"
].map((s, i) => { const [name, k] = s.split("|"); const ward = /^\d$/.test(k) ? +k : -1;
  return {i, name, ward, corner: k.startsWith("corner"), icon: ward >= 0 ? null : k.replace("corner:", "")}; });
Kit.RATINGS = ["AAA","AA","A","BBB","BB","B","CCC","D"];

/* money: ƒ1,126 · ƒ262.62 · −ƒ320 (a true minus sign) */
Kit.formatF = (n, opts = {}) => {
  const dec = opts.decimals != null ? opts.decimals : (Math.round(n * 100) % 100 !== 0 ? 2 : 0);
  const s = Math.abs(n).toLocaleString("en-GB", {minimumFractionDigits: dec, maximumFractionDigits: dec});
  const sign = n < 0 ? "−" : (opts.sign && n > 0 ? "+" : "");
  return sign + "ƒ" + s;
};
/* engraved numeral markup: <span class="ll-num"><span class="cur">ƒ</span>1,126</span> */
Kit.numHTML = (n, opts = {}) => {
  const s = Kit.formatF(n, opts); const m = s.match(/^([+−]?)ƒ([\d,]+)(?:\.(\d+))?$/);
  if (!m) return esc(s);
  return `${m[1] ? `<span class="sgn">${m[1]}</span>` : ""}<span class="cur">ƒ</span>${m[2]}${m[3] ? `<span class="dec">.${m[3]}</span>` : ""}`;
};

/* ---------------------------------------------------------------------
   1. REDUCED MOTION
   --------------------------------------------------------------------- */
const mq = matchMedia("(prefers-reduced-motion: reduce)");
Kit.reduced = mq.matches;
const applyRM = () => { Kit.reduced = mq.matches || Kit._forceRM === true; document.documentElement.classList.toggle("ll-rm", Kit.reduced); };
Kit.setReducedMotion = on => { Kit._forceRM = !!on; applyRM(); };
(mq.addEventListener ? mq.addEventListener("change", applyRM) : mq.addListener(applyRM));
applyRM();

/* ---------------------------------------------------------------------
   2. THE STAGE (1920×1080, scaled uniformly, letterboxed, never scrolls)
   --------------------------------------------------------------------- */
Kit.W = 1920; Kit.H = 1080;
Kit.fit = () => {
  const st = Kit.stage; if (!st) return;
  const W = innerWidth, H = innerHeight, s = Math.min(W / 1920, H / 1080);
  Kit.scale = s;
  st.style.transform = `translate(${Math.round((W - 1920 * s) / 2)}px,${Math.round((H - 1080 * s) / 2)}px) scale(${s})`;
};
/* element | event | {x,y} (stage px) → {x,y} in stage px */
Kit.toStage = (t) => {
  const st = Kit.stage; if (!st) return {x: 0, y: 0};
  const r0 = st.getBoundingClientRect(), k = r0.width / 1920 || 1;
  /* an event or touch first: a PointerEvent / MouseEvent also has .x/.y, but those are viewport px, not stage px */
  if (t && t.clientX != null) return {x: (t.clientX - r0.left) / k, y: (t.clientY - r0.top) / k};
  if (t && t.x != null && t.y != null && !(t instanceof Element)) return {x: t.x, y: t.y};
  if (t instanceof Element) { const r = t.getBoundingClientRect(); return {x: (r.left + r.width / 2 - r0.left) / k, y: (r.top + r.height / 2 - r0.top) / k, w: r.width / k, h: r.height / k, left: (r.left - r0.left) / k, top: (r.top - r0.top) / k}; }
  return {x: 960, y: 540};
};
Kit.fxLayer = () => {
  let fx = Kit.stage && Kit.stage.querySelector(":scope > .ll-layer--fx");
  if (!fx && Kit.stage) { fx = document.createElement("div"); fx.className = "ll-layer ll-layer--fx"; fx.setAttribute("aria-hidden", "true"); Kit.stage.appendChild(fx); }
  return fx;
};

/* ---------------------------------------------------------------------
   3. MATERIALS: paper grain + shared SVG patterns
   --------------------------------------------------------------------- */
function makeGrain() {
  if (getComputedStyle(document.documentElement).getPropertyValue("--grain").trim().startsWith("url")) return;
  try {
    const c = document.createElement("canvas"); c.width = c.height = 220; const g = c.getContext("2d");
    const im = g.createImageData(220, 220), d = im.data; let seed = 41937;
    const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < d.length; i += 4) { const v = r(); const fib = r() < .012 ? 1 : 0; d[i] = 110; d[i+1] = 86; d[i+2] = 50; d[i+3] = Math.floor(v * v * 20) + fib * 38; }
    g.putImageData(im, 0, 0); document.documentElement.style.setProperty("--grain", `url(${c.toDataURL()})`);
  } catch (e) { /* canvas blocked: paper stays plain */ }
}
function injectDefs() {
  if (document.getElementById("hd")) return;   // a page that copied title.html's defs already has them
  const d = document.createElement("div");
  d.innerHTML = `<svg class="ll-sr" aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0"><defs>
  <pattern id="hz" width="4" height="2.4" patternUnits="userSpaceOnUse"><rect width="4" height=".75" fill="#3a2a1e" opacity=".55"/></pattern>
  <pattern id="hx" width="2.6" height="2.6" patternUnits="userSpaceOnUse" patternTransform="rotate(40)"><rect width=".9" height="2.6" fill="#2a1f16"/></pattern>
  <pattern id="hxl" width="3.2" height="3.2" patternUnits="userSpaceOnUse" patternTransform="rotate(40)"><rect width=".6" height="3.2" fill="#2a1f16" opacity=".75"/></pattern>
  <pattern id="hd" width="2.2" height="2.2" patternUnits="userSpaceOnUse" patternTransform="rotate(-35)"><rect width="1.25" height="2.2" fill="#22180f"/></pattern>
  <pattern id="hc" width="2.6" height="2.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width=".8" height="2.6" fill="#22180f"/><rect width="2.6" height=".8" fill="#22180f"/></pattern>
  <pattern id="veil" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width=".45" height="3" fill="#1a130d"/><rect width="3" height=".45" fill="#1a130d"/></pattern>
  <radialGradient id="brassKnob" cx=".38" cy=".32" r=".8"><stop offset="0" stop-color="#fbe6a2"/><stop offset=".35" stop-color="#d4ae57"/><stop offset=".75" stop-color="#9c7a2c"/><stop offset="1" stop-color="#5e4416"/></radialGradient>
  <linearGradient id="brassRod" x1="0" x2="1"><stop offset="0" stop-color="#7d5e20"/><stop offset=".4" stop-color="#f0d892"/><stop offset="1" stop-color="#8d6c27"/></linearGradient>
  <linearGradient id="brassPlate" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f0d892"/><stop offset=".15" stop-color="#d2ad58"/><stop offset=".45" stop-color="#a88330"/><stop offset=".7" stop-color="#c9a24e"/><stop offset="1" stop-color="#7d5e20"/></linearGradient>
  <radialGradient id="bake" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#4a4540"/><stop offset=".6" stop-color="#1d1a17"/><stop offset="1" stop-color="#0a0908"/></radialGradient>
  </defs></svg>`;
  document.body.insertBefore(d.firstChild, document.body.firstChild);
}

/* ---------------------------------------------------------------------
   4. ENGRAVED ART (portraits, ink bottles, lever, padlock, icons)
   --------------------------------------------------------------------- */
let porN = 0;
function portrait(p={}){
  const n=++porN,ink="#2a1f16",pap="#f1e8d0";const F=!!p.f;
  let s=`<svg viewBox="0 0 100 124" aria-hidden="true"><defs><clipPath id="llpc${n}"><ellipse cx="50" cy="62" rx="46" ry="58"/></clipPath></defs>
  <ellipse cx="50" cy="62" rx="46" ry="58" fill="${pap}"/><g clip-path="url(#llpc${n})"><rect x="0" y="0" width="100" height="124" fill="url(#hz)" opacity="${p.dark?.95:.7}"/>`;
  // coat / dress
  if(F){s+=`<path d="M4 124 C6 101 24 90 41 87 Q50 95 59 87 C76 90 94 101 96 124Z" fill="url(#hd)" stroke="${ink}" stroke-width=".8"/>
    <path d="M40 87 Q50 99 60 87 L58 92 Q50 103 42 92Z" fill="${pap}" stroke="${ink}" stroke-width=".5"/>`;
    if(p.acc==="pearls"||p.pearls){for(let i=0;i<9;i++){const a=Math.PI*(.15+.7*i/8);s+=`<circle cx="${(50-Math.cos(a)*9).toFixed(1)}" cy="${(90+Math.sin(a)*6).toFixed(1)}" r="1.25" fill="${pap}" stroke="${ink}" stroke-width=".45"/>`;}}
    if(p.brooch)s+=`<circle cx="50" cy="104" r="3" fill="${pap}" stroke="${ink}" stroke-width=".7"/>`;}
  else{s+=`<path d="M2 124 C4 100 22 89 42 85 L50 97 L58 85 C78 89 96 100 98 124Z" fill="url(#hd)" stroke="${ink}" stroke-width=".8"/>
    <path d="M42 85 L50 97 L58 85 L55.5 124 L44.5 124Z" fill="${pap}" stroke="${ink}" stroke-width=".6"/>
    <path d="M44 86 L50 92 L56 86 L50 89Z" fill="${pap}" stroke="${ink}" stroke-width=".6"/>
    ${p.tie==="bow"?`<path d="M44 91 L50 94 L56 91 L56 97 L50 94 L44 97Z" fill="${ink}"/>`:`<path d="M48.3 92.5 L51.7 92.5 L53 106 L50 110 L47 106Z" fill="${ink}"/>`}
    <path d="M42 85 L46 112 M58 85 L54 112" stroke="${ink}" stroke-width=".7"/>`;
    if(p.rosette)s+=`<circle cx="33" cy="104" r="4.5" fill="${pap}" stroke="${ink}" stroke-width=".7"/><circle cx="33" cy="104" r="2" fill="url(#hc)"/><path d="M31 108 l-2 8 M35 108 l2 8" stroke="${ink}" stroke-width="1.2"/>`;
    if(p.chain)s+=`<path d="M38 112 Q44 118 52 114" fill="none" stroke="${ink}" stroke-width=".6" stroke-dasharray="1 .8"/>`;}
  // neck and head
  s+=`<path d="M43 68 L43 87 Q50 92 57 87 L57 68Z" fill="${pap}" stroke="${ink}" stroke-width=".6"/><path d="M52 70 L57 70 L57 87 Q54 89 52 89Z" fill="url(#hxl)"/>
  <ellipse cx="34.6" cy="55" rx="2.4" ry="4.2" fill="${pap}" stroke="${ink}" stroke-width=".6"/><ellipse cx="65.4" cy="55" rx="2.4" ry="4.2" fill="${pap}" stroke="${ink}" stroke-width=".6"/>
  <ellipse cx="50" cy="54" rx="15.5" ry="19.5" fill="${pap}" stroke="${ink}" stroke-width=".9"/>
  <path d="M51 34.6 A15.5 19.5 0 0 1 51 73.4 Q60 54 51 34.6Z" fill="url(#hxl)"/>
  <path d="M41 49 q3.5 -2 7 -.3 M52 48.7 q3.5 -1.7 7 .3" stroke="${ink}" stroke-width="${F?.8:1.2}" fill="none"/>
  <ellipse cx="44.6" cy="52.6" rx="1.5" ry=".95" fill="${ink}"/><ellipse cx="55.4" cy="52.6" rx="1.5" ry=".95" fill="${ink}"/>
  <path d="M50.5 53 q-1.2 6.5 -3 8.4 q2 1.4 4.4 .4" stroke="${ink}" stroke-width=".75" fill="none"/>
  <path d="M45.5 ${p.smile?65:65.6} q4.5 ${p.smile?2.4:1.2} 9 0" stroke="${ink}" stroke-width=".9" fill="none"/>`;
  if(F)s+=`<path d="M46.5 65.4 q3.5 1.8 7 0" stroke="${ink}" stroke-width="1.3" fill="none" opacity=".55"/>`;
  // hair
  const hair=p.hair||(F?"bun":"parted");
  if(hair==="parted")s+=`<path d="M34.6 52 C32.5 36 41 30.5 50 30.5 C60 30.5 68 36 65.6 52 C64 42 59 37.5 52 37.4 C47 37.6 42 40 39 45 C37 46 35.8 49 34.6 52Z" fill="url(#hd)" stroke="${ink}" stroke-width=".6"/>`;
  if(hair==="slick")s+=`<path d="M34.6 51 C33 35 42 30 50 30 C59 30 67.5 35 65.6 51 C64 41 58 36 50 36 C42 36 36.5 41 34.6 51Z" fill="${ink}"/><path d="M40 35 Q50 32 60 35" stroke="${pap}" stroke-width=".5" fill="none" opacity=".7"/>`;
  if(hair==="bald")s+=`<path d="M34.8 53 q-1.2 -8 2.5 -11.5 M65.2 53 q1.2 -8 -2.5 -11.5" stroke="${ink}" stroke-width="2.2" fill="none"/><path d="M44 38 q4 -2 8 -1" stroke="${ink}" stroke-width=".5" fill="none" opacity=".6"/>`;
  if(hair==="bun")s+=`<circle cx="50" cy="28" r="7.5" fill="url(#hd)" stroke="${ink}" stroke-width=".6"/><path d="M34 58 C30 36 40 29.5 50 29.5 C60 29.5 70 36 66 58 C64.5 46 61 40.5 50 40 C46 40 42 43 40 46 C37 48 35 52 34 58Z" fill="url(#hd)" stroke="${ink}" stroke-width=".6"/>`;
  if(hair==="curls")s+=`<path d="M33 62 C27 38 39 28.5 50 28.5 C61 28.5 73 38 67 62 C66 47 62 40 50 39.5 C42 40 37 46 33 62Z" fill="url(#hd)" stroke="${ink}" stroke-width=".6"/>${[0,1,2,3].map(i=>`<circle cx="${32.5+i*.4}" cy="${44+i*5.5}" r="3" fill="url(#hd)"/><circle cx="${67.5-i*.4}" cy="${44+i*5.5}" r="3" fill="url(#hd)"/>`).join("")}`;
  if(hair==="grey")s+=`<path d="M34.6 52 C32.5 36 41 30.5 50 30.5 C60 30.5 68 36 65.6 52 C64 42 59 37.5 52 37.4 C47 37.6 42 40 39 45 C37 46 35.8 49 34.6 52Z" fill="url(#hxl)" stroke="${ink}" stroke-width=".6"/>`;
  // facial hair
  const B=p.beard||"";
  const mous=`<path d="M43.5 62 q3.3 -2.4 6.5 -.6 q3.2 -1.8 6.5 .6 q-3.3 2.8 -6.5 .8 q-3.2 2 -6.5 -.8Z" fill="${ink}"/>`;
  if(B==="moustache")s+=mous;
  if(B==="waxed")s+=`<path d="M41 60 q3 2.5 9 .4 q6 2.1 9 -.4 q-2 4 -9 2.6 q-7 1.4 -9 -2.6Z" fill="${ink}"/>`;
  if(B==="mutton")s+=`<path d="M35 49 L38.2 49 Q40 61 46.5 65 Q40 69 36 62Z" fill="url(#hd)" stroke="${ink}" stroke-width=".5"/><path d="M65 49 L61.8 49 Q60 61 53.5 65 Q60 69 64 62Z" fill="url(#hd)" stroke="${ink}" stroke-width=".5"/>${mous}`;
  if(B==="full")s+=`<path d="M35 52 Q35.5 72 50 78 Q64.5 72 65 52 Q62.5 63.5 56 66 Q50 68 44 66 Q37.5 63.5 35 52Z" fill="url(#hd)" stroke="${ink}" stroke-width=".5"/>${mous}`;
  if(B==="goatee")s+=`<path d="M46.8 67.4 Q50 76 53.2 67.4 Q50 69.2 46.8 67.4Z" fill="${ink}"/><path d="M44.5 62.4 q5.5 -2 11 0" stroke="${ink}" stroke-width="1.1" fill="none"/>`;
  if(B==="stubble")s+=`<path d="M36 58 Q37 71 50 74 Q63 71 64 58 Q60 68 50 69 Q40 68 36 58Z" fill="url(#hxl)" opacity=".55"/>`;
  // hats
  const H=p.hat||"";
  if(H==="top")s+=`<path d="M37 37.5 L38.6 11 L61.4 11 L63 37.5Z" fill="url(#hd)" stroke="${ink}" stroke-width=".7"/><rect x="37.4" y="31" width="25.2" height="4.4" fill="${ink}"/><ellipse cx="50" cy="38" rx="22.5" ry="3.6" fill="${ink}"/><path d="M41 14 L40.6 30" stroke="${pap}" stroke-width=".6" opacity=".7"/>`;
  if(H==="bowler")s+=`<path d="M35.5 39 C35.5 21 64.5 21 64.5 39Z" fill="url(#hd)" stroke="${ink}" stroke-width=".7"/><rect x="35.6" y="34.5" width="28.8" height="3.6" fill="${ink}"/><path d="M30 39.5 Q50 35 70 39.5 Q50 43.5 30 39.5Z" fill="${ink}"/><path d="M42 26 q3 -2.4 7 -2.8" stroke="${pap}" stroke-width=".6" fill="none" opacity=".7"/>`;
  if(H==="cap")s+=`<path d="M33 43 C32 30 62 27 67.5 37 L75 40.5 Q62 47 33 45Z" fill="url(#hc)" stroke="${ink}" stroke-width=".7"/><path d="M50 30 L50 34" stroke="${ink}" stroke-width=".6"/>`;
  if(H==="peaked")s+=`<path d="M34.5 41 C34 27 66 27 65.5 41Z" fill="url(#hd)" stroke="${ink}" stroke-width=".7"/><rect x="34.5" y="37" width="31" height="4" fill="${pap}" stroke="${ink}" stroke-width=".5"/><path d="M33.5 41 Q50 47 66.5 41 L66 43.5 Q50 50 34 43.5Z" fill="${ink}"/><circle cx="50" cy="34" r="2.2" fill="${pap}" stroke="${ink}" stroke-width=".5"/>`;
  if(H==="boater")s+=`<path d="M35 37 L36.5 28.5 L63.5 28.5 L65 37Z" fill="${pap}" stroke="${ink}" stroke-width=".7"/><path d="M36 30.5 H64 M35.7 32.5 H64.3" stroke="${ink}" stroke-width=".35"/><rect x="35.3" y="33.4" width="29.4" height="3.4" fill="${ink}"/><ellipse cx="50" cy="37.6" rx="24" ry="3.4" fill="${pap}" stroke="${ink}" stroke-width=".7"/>`;
  if(H==="wig")s+=`<path d="M33.5 56 C30 33 70 33 66.5 56 C65 44 60 38.5 50 38.5 C40 38.5 35 44 33.5 56Z" fill="${pap}" stroke="${ink}" stroke-width=".6"/>${[0,1,2,3,4].map(i=>`<ellipse cx="${32.8}" cy="${42+i*5}" rx="3.6" ry="2.6" fill="${pap}" stroke="${ink}" stroke-width=".55"/><ellipse cx="${67.2}" cy="${42+i*5}" rx="3.6" ry="2.6" fill="${pap}" stroke="${ink}" stroke-width=".55"/>`).join("")}<path d="M38 40 Q50 35 62 40" stroke="${ink}" stroke-width=".4" fill="none"/>`;
  if(H==="cloche")s+=`<path d="M32.5 52 C29 26 71 26 67.5 52 Q66 46 62 44 Q50 41 38 44 Q34 46 32.5 52Z" fill="url(#hd)" stroke="${ink}" stroke-width=".7"/><path d="M34 45 Q50 39 66 45" stroke="${pap}" stroke-width="2" fill="none"/><circle cx="62" cy="42" r="2.4" fill="${pap}" stroke="${ink}" stroke-width=".5"/>`;
  if(H==="veil")s+=`<path d="M38.5 35 L40.5 25 L59.5 25 L61.5 35Z" fill="${ink}"/><path d="M60 26 q8 -6 10 -14" stroke="${ink}" stroke-width=".8" fill="none"/><path d="M33 35 L67 35 L66 62 Q50 68 34 62Z" fill="url(#veil)" opacity=".75"/>`;
  // accessories
  const A=p.acc||"";
  if(A==="monocle")s+=`<circle cx="55.4" cy="52.6" r="3.8" fill="none" stroke="${ink}" stroke-width="1"/><path d="M59 54 Q63 70 60 86" fill="none" stroke="${ink}" stroke-width=".45"/>`;
  if(A==="specs")s+=`<circle cx="44.6" cy="52.6" r="3.6" fill="none" stroke="${ink}" stroke-width=".9"/><circle cx="55.4" cy="52.6" r="3.6" fill="none" stroke="${ink}" stroke-width=".9"/><path d="M48.2 52 q1.8 -1.2 3.6 0 M41 52 L35.5 51 M59 52 L64.5 51" stroke="${ink}" stroke-width=".8" fill="none"/>`;
  if(A==="cigar")s+=`<path d="M54 66.5 L67 69 L66.6 71.4 L53.6 68.6Z" fill="${ink}"/><rect x="65.6" y="68.8" width="2" height="2.6" fill="${pap}" stroke="${ink}" stroke-width=".3" transform="rotate(11 66.6 70)"/><path d="M68 67 q3 -4 0 -8 q-3 -4 1 -9" fill="none" stroke="${ink}" stroke-width=".45" opacity=".7"/>`;
  if(A==="pipe")s+=`<path d="M53 67 Q59 70 63 69" fill="none" stroke="${ink}" stroke-width="1.6"/><path d="M61.5 64 L67 64 L66.4 71.5 Q64 73 62 71.5Z" fill="url(#hd)" stroke="${ink}" stroke-width=".6"/><path d="M64 62 q2 -4 -1 -7 q-2 -3 1 -6" fill="none" stroke="${ink}" stroke-width=".45" opacity=".7"/>`;
  if(A==="holder")s+=`<path d="M53.5 67 L73 61" stroke="${ink}" stroke-width="1.1"/><path d="M73 61 q3 -5 0 -10 q-2 -4 1 -8" fill="none" stroke="${ink}" stroke-width=".45" opacity=".7"/>`;
  s+=`</g><ellipse cx="50" cy="62" rx="46" ry="58" fill="none" stroke="${ink}" stroke-width="1.4"/><ellipse cx="50" cy="62" rx="48.5" ry="60.5" fill="none" stroke="${ink}" stroke-width=".5"/></svg>`;
  return s;
}
Kit.portrait = portrait;
Kit.PORTRAITS = {
  you:      {hair:"parted", tie:"bow", chain:1, smile:1},
  vell:     {f:1, hair:"bun", acc:"specs", brooch:1},
  ashgrove: {hat:"top", beard:"mutton", acc:"monocle", dark:1},
  corran:   {hat:"bowler", acc:"cigar", beard:"stubble", smile:1},
  brask:    {hair:"bald", beard:"waxed", rosette:1},
  hollis:   {hat:"top", acc:"specs", beard:"full", chain:1},
  sol:      {hair:"slick", beard:"goatee", tie:"bow"},
  marchetti:{f:1, hat:"veil", pearls:1}};

let bottleN = 0;
Kit.inkBottle = (c, pat) => {
  const n = ++bottleN;
  const pt = {stripes:`<path d="M0 0 L12 12 M-3 9 L3 15 M9 -3 L15 3" stroke="${c}" stroke-width="2"/>`, dots:`<circle cx="3" cy="3" r="1.6" fill="${c}"/><circle cx="9" cy="9" r="1.6" fill="${c}"/>`,
    "cross-hatch":`<path d="M0 0 L12 12 M12 0 L0 12" stroke="${c}" stroke-width="1.2"/>`, chevrons:`<path d="M0 8 L6 3 L12 8" fill="none" stroke="${c}" stroke-width="1.6"/>`,
    diamonds:`<path d="M6 1 L11 6 L6 11 L1 6Z" fill="${c}"/>`, waves:`<path d="M0 6 Q3 2 6 6 T12 6" fill="none" stroke="${c}" stroke-width="1.5"/>`,
    checks:`<rect width="6" height="6" fill="${c}"/><rect x="6" y="6" width="6" height="6" fill="${c}"/>`, solid:`<rect width="12" height="12" fill="${c}"/>`}[pat] || "";
  return `<svg viewBox="0 0 66 92" aria-hidden="true"><defs><pattern id="llip${n}" width="12" height="12" patternUnits="userSpaceOnUse">${pt}</pattern>
  <linearGradient id="llig${n}" x1="0" x2="1"><stop offset="0" stop-color="#000" stop-opacity=".35"/><stop offset=".3" stop-color="#fff" stop-opacity=".22"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".45"/></linearGradient></defs>
  <rect x="24" y="4" width="18" height="12" rx="2" fill="#8a6440" stroke="#3a2412" stroke-width="1"/><path d="M25 7 H41 M25 10 H41" stroke="#5e4022" stroke-width=".6"/>
  <path d="M25 16 H41 V24 C54 27 60 35 60 47 V80 C60 86 56 89 50 89 H16 C10 89 6 86 6 80 V47 C6 35 12 27 25 24Z" fill="${c}" stroke="#16110c" stroke-width="1.4"/>
  <path d="M25 16 H41 V24 C54 27 60 35 60 47 V80 C60 86 56 89 50 89 H16 C10 89 6 86 6 80 V47 C6 35 12 27 25 24Z" fill="url(#llig${n})"/>
  <path d="M13 38 C14 33 18 30 22 29" stroke="#fff" stroke-opacity=".55" stroke-width="2.2" fill="none" stroke-linecap="round"/>
  <rect x="13" y="50" width="40" height="28" fill="#f1e8d0" stroke="#2a1f16" stroke-width=".8"/><rect x="16" y="53" width="34" height="22" fill="url(#llip${n})"/><rect x="16" y="53" width="34" height="22" fill="none" stroke="#2a1f16" stroke-width=".5"/></svg>`;
};
Kit.leverSVG = () => `<svg viewBox="0 0 120 130" aria-hidden="true">
  <text class="on-l" x="14" y="28">ON</text><text class="off-l" x="10" y="112">OFF</text>
  <rect x="40" y="6" width="40" height="118" rx="9" fill="url(#brassPlate)" stroke="#3d2b0e" stroke-width="1.2"/>
  <rect x="41.5" y="7.5" width="37" height="115" rx="8" fill="none" stroke="#fff3c4" stroke-opacity=".45"/>
  <circle cx="48" cy="14" r="2.4" fill="#7d5e20"/><circle cx="72" cy="116" r="2.4" fill="#7d5e20"/>
  <rect x="54" y="16" width="12" height="98" rx="6" fill="#0b0806"/><rect x="54" y="16" width="12" height="98" rx="6" fill="none" stroke="#5e4416"/>
  <g class="arm"><path d="M60 65 L60 22" stroke="#2a1c0a" stroke-width="10" stroke-linecap="round"/><path d="M60 65 L60 22" stroke="#c9a24e" stroke-width="7" stroke-linecap="round"/><path d="M58.4 62 L58.4 24" stroke="#f6e2a0" stroke-width="1.6" stroke-linecap="round"/>
  <circle cx="60" cy="18" r="12" fill="url(#bake)" stroke="#000" stroke-width=".8"/><ellipse cx="56" cy="13.5" rx="4.4" ry="2.8" fill="#fff" opacity=".3"/></g>
  <circle cx="60" cy="65" r="11" fill="url(#brassKnob)" stroke="#3d2b0e" stroke-width="1.2"/><circle cx="60" cy="65" r="3.5" fill="#3d2b0e"/></svg>`;
Kit.padlockSVG = () => `<svg viewBox="0 0 56 72" aria-hidden="true">
  <path d="M14 34 V22 A14 14 0 0 1 42 22 V34" fill="none" stroke="#3d2b0e" stroke-width="9" stroke-linecap="round"/>
  <path d="M14 34 V22 A14 14 0 0 1 42 22 V34" fill="none" stroke="url(#brassRod)" stroke-width="6" stroke-linecap="round"/>
  <path d="M16.5 30 V22 A11.5 11.5 0 0 1 25 11" fill="none" stroke="#fff3c4" stroke-opacity=".5" stroke-width="1.2" stroke-linecap="round"/>
  <rect x="5" y="32" width="46" height="36" rx="5" fill="url(#brassPlate)" stroke="#3d2b0e" stroke-width="1.4"/>
  <rect x="7.5" y="34.5" width="41" height="31" rx="3.5" fill="none" stroke="#fff3c4" stroke-opacity=".45"/>
  <path d="M5 44 H51 M5 56 H51" stroke="#7d5e20" stroke-opacity=".45" stroke-width=".8"/>
  <circle cx="28" cy="47" r="4.6" fill="#1a120b"/><path d="M26 49 L25 59 H31 L30 49Z" fill="#1a120b"/>
  <circle cx="11" cy="38" r="1.5" fill="#7d5e20"/><circle cx="45" cy="38" r="1.5" fill="#7d5e20"/><circle cx="11" cy="62" r="1.5" fill="#7d5e20"/><circle cx="45" cy="62" r="1.5" fill="#7d5e20"/></svg>`;
/* the cycle barometer: Kit.barometerSVG(phase 0–5) · Recovery, Expansion, Boom, Overheating, Contraction, Bust */
Kit.PHASES = ["Recovery","Expansion","Boom","Overheating","Contraction","Bust"];
Kit.barometerSVG = (phase = 1) => {
  const cx = 50, cy = 50, R = 40, col = ["#6b7a3c","#2f6b3f","#b08d3c","#c0612a","#8a5a3c","#a3271f"];
  const pt = (a, r) => [cx + Math.cos(a) * r, cy + Math.sin(a) * r].map(v => v.toFixed(2)).join(" ");
  let s = `<svg viewBox="0 0 100 58" aria-hidden="true" class="ll-baro"><path d="M${pt(Math.PI,46)} A46 46 0 0 1 ${pt(0,46)} Z" fill="#f3eedf" stroke="#3d2b0e" stroke-width="1.2"/>`;
  for (let i = 0; i < 6; i++) { const a0 = Math.PI + i * Math.PI / 6 + .03, a1 = Math.PI + (i + 1) * Math.PI / 6 - .03;
    s += `<path d="M${pt(a0,R)} A${R} ${R} 0 0 1 ${pt(a1,R)}" fill="none" stroke="${col[i]}" stroke-width="${i === phase ? 8 : 5}" opacity="${i === phase ? 1 : .55}"/>`; }
  for (let i = 0; i <= 12; i++) { const a = Math.PI + i * Math.PI / 12; s += `<path d="M${pt(a,31)} L${pt(a,i%2?33:35)}" stroke="#2a1f16" stroke-width=".8"/>`; }
  const na = Math.PI + (phase + .5) * Math.PI / 6;
  s += `<path d="M${pt(na + Math.PI, 6)} L${pt(na, 36)}" stroke="#1a120b" stroke-width="2.2" stroke-linecap="round"/><circle cx="${cx}" cy="${cy}" r="5" fill="url(#brassKnob)" stroke="#3d2b0e" stroke-width=".8"/></svg>`;
  return s;
};
/* engraved line icons (24×24, currentColor) */
const IC = {
  book:`<path d="M4 4.5 C7 3.5 10 4 12 6 C14 4 17 3.5 20 4.5 V19 C17 18 14 18.5 12 20 C10 18.5 7 18 4 19Z"/><path d="M12 6 V20"/><path d="M6.5 8 C8 7.6 9.5 7.8 10.5 8.6 M6.5 11 C8 10.6 9.5 10.8 10.5 11.6 M13.5 8.6 C14.5 7.8 16 7.6 17.5 8"/>`,
  post:`<rect x="3" y="6" width="18" height="13" rx="1"/><path d="M3.5 6.5 L12 13 L20.5 6.5"/><circle cx="12" cy="15.5" r="2.4" fill="currentColor" stroke="none"/>`,
  bourse:`<path d="M3 20 H21"/><path d="M4 16 L9 11 L13 14 L20 6"/><path d="M15.5 6 H20 V10.5"/>`,
  menu:`<path d="M5 7 H19 M5 12 H19 M5 17 H19"/>`,
  close:`<path d="M6 6 L18 18 M18 6 L6 18"/>`,
  gazette:`<rect x="4" y="4" width="16" height="16"/><path d="M7 8 H17" stroke-width="2.2"/><path d="M7 12 H11 M7 15 H11 M7 18 H11 M13 12 H17 V18 H13Z"/>`,
  tram:`<rect x="5" y="7" width="14" height="10" rx="2"/><path d="M5 12 H19 M9 7 V12 M15 7 V12 M12 3 V7 M9 3 H15"/><circle cx="8.5" cy="19" r="1.3"/><circle cx="15.5" cy="19" r="1.3"/>`,
  memo:`<rect x="4" y="6" width="16" height="12"/><path d="M4 6 L12 12 L20 6"/><circle cx="12" cy="15" r="2.2" fill="currentColor" stroke="none"/>`,
  tax:`<path d="M12 4 V20 M7 20 H17 M5 8 H19"/><path d="M5 8 L3 13 H7Z M19 8 L17 13 H21Z"/>`,
  levy:`<path d="M6 9 L12 4 L18 9 V20 H6Z"/><path d="M10 13 C10 11 14 11 14 13 C14 15 10 15 10 17 C10 19 14 19 14 17 M12 10 V20"/>`,
  water:`<path d="M12 3 C16 9 18 12 18 15 A6 6 0 0 1 6 15 C6 12 8 9 12 3Z"/><path d="M9 15 A3 3 0 0 0 12 18"/>`,
  gas:`<path d="M12 3 C15 7 17 10 17 14 A5 5 0 0 1 7 14 C7 11 9 9 10 7 C10.5 9 11.5 10 12 10 C12.5 8 12.5 6 12 3Z"/><path d="M8 21 H16"/>`,
  phone:`<path d="M9 4 H15 L16 8 H8Z"/><path d="M12 8 V11"/><path d="M6 20 C6 14 8 11 12 11 C16 11 18 14 18 20Z"/><circle cx="12" cy="16" r="2"/>`,
  anchor:`<circle cx="12" cy="5" r="2"/><path d="M12 7 V20 M8 10 H16"/><path d="M4 13 C4 18 8 20 12 20 C16 20 20 18 20 13"/><path d="M4 13 L2.5 15 M20 13 L21.5 15"/>`,
  gaol:`<rect x="4" y="4" width="16" height="16"/><path d="M8 4 V20 M12 4 V20 M16 4 V20"/>`,
  column:`<path d="M3 8 L12 3 L21 8 Z M4 20 H20 M5 18 H19 M6 9 V17 M10 9 V17 M14 9 V17 M18 9 V17"/>`,
  gavel:`<path d="M5 9 L11 3 L15 7 L9 13Z"/><path d="M12 10 L20 18"/><path d="M3 21 H12"/>`,
  dice:`<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="8.5" cy="8.5" r="1.3" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/>`,
  speaker:`<path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" stroke="none"/><g class="ll-waves"><path d="M16 9.5c1 1.4 1 3.6 0 5"/><path d="M18.6 7c2.2 2.8 2.2 7.2 0 10"/></g><g class="ll-cross" stroke="#a3271f" stroke-width="2.4"><path d="M16 9l5 6M21 9l-5 6"/></g>`};
Kit.icon = (name, cls = "") => `<svg viewBox="0 0 24 24" class="${cls}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${IC[name] || ""}</svg>`;

/* ---------------------------------------------------------------------
   5. SOUND BANK (Web Audio, synthesised; starts on first input; M mutes)
   --------------------------------------------------------------------- */
const AU = Kit.audio = {c: null, muted: false, volume: .8};
try { AU.muted = localStorage.getItem("ll-muted") === "1"; } catch (e) {}
AU.start = () => {
  if (AU.c) { if (AU.c.state === "suspended") AU.c.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
  let c; try { c = LL.audio.context(); } catch (e) { return; }
  AU.c = c; AU.master = c.createGain(); AU.master.gain.value = AU.muted ? 0 : AU.volume; AU.master.connect(c.destination);
  AU.comp = c.createDynamicsCompressor(); AU.comp.threshold.value = -14; AU.comp.ratio.value = 3; AU.comp.connect(AU.master);
  AU.sfx = c.createGain(); AU.sfx.gain.value = 1; AU.sfx.connect(AU.comp);
  const len = c.sampleRate * 2, b = c.createBuffer(1, len, c.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1; AU.noise = b;
};
AU.setMuted = (m) => {
  AU.muted = !!m; try { localStorage.setItem("ll-muted", AU.muted ? "1" : "0"); } catch (e) {}
  if (AU.c) AU.master.gain.setTargetAtTime(AU.muted ? 0 : AU.volume, AU.c.currentTime, .05);
  $$(".ll-mute").forEach(b => { b.setAttribute("aria-pressed", String(AU.muted)); b.setAttribute("aria-label", AU.muted ? "Unmute sound" : "Mute sound"); });
  document.dispatchEvent(new CustomEvent("ll-mute", {detail: {muted: AU.muted}}));
};
AU.toggleMute = () => { AU.setMuted(!AU.muted); if (!AU.muted) later(() => sfx.click(), 30); };
AU.setVolume = (v) => { AU.volume = clamp(v, 0, 1); if (AU.c && !AU.muted) AU.master.gain.setTargetAtTime(AU.volume, AU.c.currentTime, .05); };
const ok = () => AU.c && !AU.muted;
const rnd = (a, b) => a + Math.random() * (b - a);
function env(g, t, a, peak, d) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(.0001, t + a + d); }
function nz(t, dur, type, freq, q, peak, dest) {
  const c = AU.c, s = c.createBufferSource(); s.buffer = AU.noise; s.playbackRate.value = .85 + Math.random() * .3;
  const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; const g = c.createGain(); env(g, t, .002, peak, dur);
  s.connect(f).connect(g).connect(dest || AU.sfx); s.start(t, Math.random() * 1.5); s.stop(t + dur + .06); return f;
}
function tn(t, type, f0, f1, dur, peak, dest, a = .003) {
  const c = AU.c, o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = c.createGain(); env(g, t, a, peak, dur); o.connect(g).connect(dest || AU.sfx); o.start(t); o.stop(t + a + dur + .06); return o;
}
let lastClick = 0;
const sfx = Kit.sfx = {
  /* rubber stamp thunk */
  stamp(){ if(!ok())return; const t=AU.c.currentTime+.005, p=rnd(.92,1.08); tn(t,"sine",150*p,40,.24,.95); nz(t,.08,"lowpass",900*p,.7,.75); nz(t+.003,.03,"bandpass",2600*p,1.4,.28); nz(t+.06,.05,"highpass",3000,.7,.06); },
  /* light brass click (hover, select) */
  click(v=1){ if(!ok())return; const now=performance.now(); if(now-lastClick<35)return; lastClick=now; const t=AU.c.currentTime+.003; nz(t,.016,"bandpass",3600+Math.random()*900,2.2,.2*v); tn(t,"triangle",2300+Math.random()*400,0,.035,.04*v); },
  /* heavy brass clunk (commit) */
  clunk(){ if(!ok())return; const t=AU.c.currentTime+.003, p=rnd(.94,1.06); tn(t,"sine",200*p,62,.16,.62); nz(t,.06,"lowpass",1300,.8,.45); tn(t+.012,"triangle",880*p,0,.2,.05); tn(t+.012,"sine",1330*p,0,.14,.03); },
  /* typewriter keystroke */
  tick(v=1){ if(!ok())return; const t=AU.c.currentTime+.002; nz(t,.011,"bandpass",2500+Math.random()*1600,3,.14*v); tn(t,"square",170+Math.random()*60,0,.01,.016*v); },
  typewriter(n=1){ if(!ok())return; const t0=AU.c.currentTime+.003; for(let i=0;i<n;i++){ const t=t0+i*rnd(.06,.11); nz(t,.014,"bandpass",rnd(2200,3600),2.5,.3); nz(t+.004,.03,"lowpass",600,.8,.22); tn(t,"square",rnd(140,200),0,.012,.03); } },
  /* carriage-return bell */
  ding(){ if(!ok())return; const t=AU.c.currentTime+.004; [[1,.9],[2.4,.4],[3.9,.2]].forEach(([m,d],i)=>tn(t,"sine",2640*m,0,d,.07/(i+1))); },
  /* paper slide / rustle */
  slide(){ if(!ok())return; const c=AU.c,t=c.currentTime+.003,f=nz(t,.26,"bandpass",600,.9,.12); f.frequency.setValueAtTime(500,t); f.frequency.exponentialRampToValueAtTime(2200,t+.24); },
  paper(){ if(!ok())return; const t0=AU.c.currentTime+.004, n=5+Math.floor(Math.random()*3); for(let i=0;i<n;i++){ const t=t0+i*rnd(.025,.055); nz(t,rnd(.03,.07),"bandpass",rnd(2200,5200),rnd(.6,1.4),rnd(.07,.16)); } nz(t0,.3,"highpass",3200,.5,.04); },
  /* cash out: notes counted off a stack */
  flutter(){ if(!ok())return; const t0=AU.c.currentTime+.004; for(let i=0;i<8;i++){ const t=t0+i*.042; nz(t,.03,"bandpass",rnd(2600,3800),1.6,.13-i*.008); } },
  /* coins on the counter */
  coins(n=4){ if(!ok())return; const t0=AU.c.currentTime+.004; for(let i=0;i<n;i++){ const t=t0+i*rnd(.045,.09), f=rnd(2600,4300); tn(t,"sine",f,0,rnd(.14,.24),.06); tn(t,"sine",f*2.76,0,.09,.025); nz(t,.012,"highpass",6000,.7,.08); } },
  /* till / desk bell */
  bell(v=.1){ if(!ok())return; const t=AU.c.currentTime+.005; [[1,1.8],[2.76,.9],[5.4,.4]].forEach(([m,d],i)=>tn(t,"sine",1180*m,0,d,v/(i+1))); },
  /* dice: rattle in the cup, then bounces on the felt */
  dice(){ if(!ok())return; const t0=AU.c.currentTime+.004; for(let k=0;k<7;k++) nz(t0+k*.05+Math.random()*.02,.03,"bandpass",rnd(1800,3200),6,.3);
    let t=t0+.42, gap=.16; for(let b=0;b<4;b++){ tn(t,"triangle",rnd(700,1000),0,.05,.18-b*.03); nz(t,.03,"bandpass",rnd(1800,2600),3,.3-b*.05); t+=gap; gap*=.62; } },
  rattle(){ if(!ok())return; const t0=AU.c.currentTime+.004; for(let k=0;k<6;k++) nz(t0+k*.05+Math.random()*.02,.03,"bandpass",rnd(1800,3200),6,.26); },
  /* council gavel: two wooden knocks */
  gavel(){ if(!ok())return; const t0=AU.c.currentTime+.005; [0,.24].forEach((dt,i)=>{ const t=t0+dt; tn(t,"sine",190-i*20,85,.14,.85); tn(t,"triangle",520-i*40,0,.09,.12); nz(t,.05,"lowpass",1500,.8,.55); nz(t,.015,"bandpass",3000,2,.2); }); },
  /* printing press: the Gazette rolls */
  press(){ if(!ok())return; const t=AU.c.currentTime+.01; for(let i=0;i<6;i++){ tn(t+i*.13,"sine",95,48,.11,.34); nz(t+i*.13,.07,"lowpass",700,.7,.24); nz(t+i*.13+.05,.05,"bandpass",1800,1,.05); } },
  /* lever throw, dial detent */
  lever(){ if(!ok())return; const t=AU.c.currentTime+.003; nz(t,.014,"bandpass",3000,2,.22); nz(t+.07,.02,"bandpass",2200,2,.28); tn(t+.07,"sine",240,90,.09,.32); },
  dial(){ if(!ok())return; const t=AU.c.currentTime+.002; nz(t,.012,"bandpass",4200,3,.18); tn(t,"sine",1800,0,.02,.04); },
  /* a locked thing: dull rattle */
  denied(){ if(!ok())return; const t=AU.c.currentTime+.003; [0,.07,.13].forEach(d=>{ nz(t+d,.02,"bandpass",1400,3,.22); tn(t+d,"square",110,0,.03,.04); }); },
  whoosh(){ if(!ok())return; const c=AU.c,t=c.currentTime+.005,f=nz(t,.7,"bandpass",300,.8,.16); f.frequency.setValueAtTime(260,t); f.frequency.exponentialRampToValueAtTime(2600,t+.65); },
  /* the big rent hit: a heavy thud and a low minor brass sting */
  thud(){ if(!ok())return; const t=AU.c.currentTime+.004; tn(t,"sine",95,38,.38,1); nz(t,.12,"lowpass",420,.7,.8); },
  sting(){ if(!ok())return; const c=AU.c,t=c.currentTime+.06; const lp=c.createBiquadFilter(); lp.type="lowpass"; lp.frequency.setValueAtTime(1400,t); lp.frequency.exponentialRampToValueAtTime(380,t+.9); lp.connect(AU.sfx);
    [[110,0],[130.81,.0],[164.81,.05]].forEach(([f,d])=>{ [-6,6].forEach(ct=>{ const o=c.createOscillator(); o.type="sawtooth"; o.frequency.value=f; o.detune.value=ct; const g=c.createGain(); g.gain.setValueAtTime(0,t+d); g.gain.linearRampToValueAtTime(.05,t+d+.04); g.gain.exponentialRampToValueAtTime(.0001,t+d+1); o.connect(g).connect(lp); o.start(t+d); o.stop(t+d+1.05); }); }); }
};
/* first input starts audio (autoplay policy) */
const firstInput = () => { AU.start(); removeEventListener("pointerdown", firstInput, true); removeEventListener("keydown", firstInput, true); };
addEventListener("pointerdown", firstInput, true); addEventListener("keydown", firstInput, true);

/* ---------------------------------------------------------------------
   6. FX: stamp, banknotes, odometer, floating number, shake, typewriter
   --------------------------------------------------------------------- */
/* a random stamp tilt: never level, mostly counter-clockwise */
Kit.tilt = () => { const t = -14 + Math.random() * 20; return Math.abs(t) < 2.5 ? -6 : +t.toFixed(1); };
/* Kit.stamp(target, {text, sub, color:'red'|'green'|'blue'|'black', size:'sm'|'lg'|'round', at:{x,y}, tilt, sound}) → element
   target: the element to stamp ON (made position:relative if static). at: px inside target (default centre). */
Kit.stamp = (target, o = {}) => {
  if (typeof o === "string") o = {text: o};
  target = target || Kit.stage;
  if (getComputedStyle(target).position === "static") target.style.position = "relative";
  const el = document.createElement("div");
  el.className = `ll-stamp ll-stamped${o.color ? " ll-stamp--" + o.color : ""}${o.size ? " ll-stamp--" + o.size : ""}`;
  el.setAttribute("role", "img"); el.setAttribute("aria-label", (o.text || "Approved") + (o.sub ? ", " + o.sub : ""));
  el.innerHTML = `<b>${esc(o.text || "APPROVED")}</b>${o.sub ? `<small>${esc(o.sub)}</small>` : ""}`;
  el.style.setProperty("--tilt", (o.tilt != null ? o.tilt : Kit.tilt()) + "deg");
  const at = o.at || {x: target.clientWidth / 2, y: target.clientHeight / 2};
  el.style.left = at.x + "px"; el.style.top = at.y + "px"; el.style.translate = "-50% -50%";
  target.appendChild(el); void el.offsetWidth; el.classList.add("is-slam");
  if (o.sound !== false) sfx.stamp();
  return el;
};
/* banknotes fly from → to (elements, events or stage points). Resolves when the last arrives. */
Kit.flyNotes = (from, to, o = {}) => new Promise(res => {
  const n = clamp(o.count || 4, 1, 12), fx = Kit.fxLayer();
  if (Kit.reduced || !fx) { res(); return; }
  const a = Kit.toStage(from), b = Kit.toStage(to); let done = 0;
  for (let k = 0; k < n; k++) {
    const el = document.createElement("div"); el.className = "ll-note"; el.dataset.d = o.denom || "100"; fx.appendChild(el);
    const mx = (a.x + b.x) / 2 + (Math.random() - .5) * 180, my = Math.min(a.y, b.y) - 120 - Math.random() * 90;
    const r0 = (Math.random() - .5) * 40, r1 = (Math.random() - .5) * 30;
    const an = el.animate([
      {transform:`translate(${a.x-42}px,${a.y-21}px) rotate(${r0}deg) scale(.6)`, opacity:0},
      {offset:.15, opacity:1},
      {transform:`translate(${mx-42}px,${my-21}px) rotate(${(r0+r1)/2+180}deg) scale(1)`, opacity:1},
      {transform:`translate(${b.x-42}px,${b.y-21}px) rotate(${r1+360}deg) scale(.5)`, opacity:.15}],
      {duration:560 + k*40, delay:k*55, easing:"cubic-bezier(.3,.6,.3,1)", fill:"both"});
    an.onfinish = () => { el.remove(); if (++done === n) res(); };
  }
});
/* odometer: Kit.odometer(el, value, {prefix:'ƒ', decimals:0}) rolls the wheels to value */
const odoStr = (v, o) => (v < 0 ? "−" : "") + (o.prefix != null ? o.prefix : "ƒ") + Math.abs(v).toLocaleString("en-GB", {minimumFractionDigits: o.decimals || 0, maximumFractionDigits: o.decimals || 0});
const odoShape = s => s.replace(/\d/g, "0");
function odoBuild(el, str) {
  el.innerHTML = [...str].map(ch => /\d/.test(ch) ? `<span class="w"><span style="transform:translateY(-${+ch}em)">${"0123456789".split("").map(d => `<i>${d}</i>`).join("")}</span></span>` : `<span class="s">${esc(ch)}</span>`).join("")
    + `<span class="ll-sr">${esc(str)}</span>`;
  el.querySelectorAll(".w").forEach(w => w.setAttribute("aria-hidden", "true"));
}
Kit.odometer = (el, value, o = {}) => {
  el.classList.add("ll-odo");
  const old = el._odo != null ? el._odo : (el.dataset.value != null ? +el.dataset.value : value);
  const oStr = odoStr(old, o), nStr = odoStr(value, o);
  if (!el.querySelector(".w") || odoShape(el._odoS || "") !== odoShape(nStr)) {
    // shape changed (e.g. 999 → 1,000): rebuild at the old value padded into the new shape, then roll
    const padded = odoShape(oStr) === odoShape(nStr) ? oStr : nStr.replace(/\d/g, "0");
    odoBuild(el, Kit.reduced ? nStr : padded);
  }
  el._odo = value; el._odoS = nStr; el.dataset.value = value;
  const wheels = el.querySelectorAll(".w > span"), digits = nStr.replace(/\D/g, "");
  const roll = () => wheels.forEach((w, i) => { w.style.transform = `translateY(-${+digits[i]}em)`; });
  if (Kit.reduced) roll(); else requestAnimationFrame(() => requestAnimationFrame(roll));
  const sr = el.querySelector(".ll-sr"); if (sr) sr.textContent = nStr;
  if (value !== old) { el.classList.remove("is-up", "is-down"); void el.offsetWidth; el.classList.add(value > old ? "is-up" : "is-down"); }
  return el;
};
/* a floating ± number: Kit.floatNum(at, delta|text, {onPaper, plus}) */
Kit.floatNum = (at, v, o = {}) => {
  const fx = Kit.fxLayer(); if (!fx) return null;
  const p = Kit.toStage(at), plus = o.plus != null ? o.plus : (typeof v === "number" ? v >= 0 : !/^[−-]/.test(v));
  const el = document.createElement("div");
  el.className = `ll-float ${plus ? "plus" : "minus"}${o.onPaper ? " on-paper" : ""}`;
  el.textContent = typeof v === "number" ? Kit.formatF(v, {sign: true}) : v;
  el.style.left = p.x + "px"; el.style.top = (p.y - 24) + "px";
  fx.appendChild(el); later(() => el.remove(), 1400); return el;
};
/* screen shake (120ms-ish, scaled to the amount). Uses the `translate` property so it composes with the stage scale. */
Kit.shake = (amount = 6, el = Kit.stage) => {
  if (Kit.reduced || !el || !el.animate) return;
  const a = clamp(amount, 2, 16);
  el.animate([{translate:"0 0"},{translate:`${-a}px ${a*.35}px`},{translate:`${a*.85}px ${-a*.5}px`},{translate:`${-a*.5}px ${a*.3}px`},{translate:`${a*.25}px 0`},{translate:"0 0"}], {duration:220, easing:"linear"});
};
/* Kit.cash(odoEl, newValue, {from, plate, decimals}) — the full money moment: notes fly, wheels roll, a ± floats, sound plays.
   from: where the money comes from / goes to (element or point). plate: element to flash red on a loss. */
Kit.cash = async (odoEl, value, o = {}) => {
  const old = odoEl._odo != null ? odoEl._odo : (+odoEl.dataset.value || 0), delta = value - old;
  if (!delta) return;
  const src = o.from || {x: 960, y: 540}, n = clamp(Math.round(Math.log10(Math.abs(delta) / 100 + 1) * 3), 1, 9);
  if (delta > 0) {
    sfx.paper();
    await Kit.flyNotes(src, odoEl, {count: n});
    Kit.odometer(odoEl, value, o); Kit.floatNum(odoEl, delta, {onPaper: o.onPaper}); sfx.coins(); later(() => sfx.bell(.06), 120);
  } else {
    Kit.odometer(odoEl, value, o); Kit.floatNum(odoEl, delta, {onPaper: o.onPaper}); sfx.flutter();
    const plate = o.plate || odoEl.closest(".ll-plate"); if (plate) { plate.classList.remove("is-flash"); void plate.offsetWidth; plate.classList.add("is-flash"); }
    if (old > 0 && -delta > old * .25) { Kit.shake(clamp(-delta / old * 14, 4, 14)); sfx.thud(); later(() => sfx.sting(), 80); }
    await Kit.flyNotes(odoEl, src, {count: n});
  }
};
/* typewriter: Kit.type(el, text, {speed, sound, caret}) → Promise */
Kit.type = (el, text, o = {}) => new Promise(res => {
  clearInterval(el._ty); const speed = o.speed || 24, caret = o.caret !== false;
  if (Kit.reduced) { el.textContent = text; res(); return; }
  let i = 0; el.textContent = "";
  const span = document.createElement("span"), car = document.createElement("span"); car.className = "ll-caret";
  el.appendChild(span); if (caret) el.appendChild(car);
  el._ty = setInterval(() => {
    i++; span.textContent = text.slice(0, i);
    if (o.sound !== false && i % 2 === 0 && text[i - 1] !== " ") sfx.tick(.7);
    if (i >= text.length) { clearInterval(el._ty); if (!o.keepCaret) later(() => car.remove(), 900); res(); }
  }, speed);
});

/* ---------------------------------------------------------------------
   7. TOOLTIP TAGS + SHOW WORKING
   Markup: data-tip="Cash in hand" [data-tip-v="ƒ1,126"] [data-tip-d="…"] [data-work="line\nline\n= total"]
   Hover 300ms or focus → tag. Hold Alt → working (every [data-work] gets a dashed outline).
   --------------------------------------------------------------------- */
/* kit v2: the v1 tag is retired. Kit.showTag / Kit.hideTag are shims onto the hang tag (LL.tag, feedback family);
   hover, focus, the warm window, Esc and the Alt working all live there. */
Kit.showTag = t => window.LL && LL.tag.show(t, true);
Kit.hideTag = () => window.LL && LL.tag.hide();

/* ---------------------------------------------------------------------
   8. KEYBOARD GRAMMAR (GAME_UX §4.3)
   Esc / right-click: close the top document. Alt: show working. Space: the
   primary action. M: mute. Kit.key(k, fn) for screen keys (B, P, T, 1/2/3…).
   --------------------------------------------------------------------- */
const layers = [];
/* Kit.open(el, {onClose, dim, focus}) pushes a closable layer. Kit.close() pops it.
   dim: the .ll-dim element (or true for the stage's own .ll-dim). One dim serves many documents: it stays on
   while ANY open layer asked for it, so closing the top document never drops the dim under the one beneath. */
const dimOf = d => { if (!d) return null; if (d instanceof Element) return d; if (d !== true || !Kit.stage) return null;
  let el = Kit.stage.querySelector(":scope > .ll-dim"); if (!el) { el = document.createElement("div"); el.className = "ll-dim"; el.setAttribute("aria-hidden", "true"); Kit.stage.appendChild(el); } return el; };
const syncDim = (extra) => { const on = new Set(layers.map(l => l.dim).filter(Boolean)); if (extra && !on.has(extra)) extra.classList.remove("is-on"); on.forEach(d => d.classList.add("is-on")); };
Kit.open = (el, o = {}) => {
  layers.push({el, o, prev: document.activeElement, hidden: el.hasAttribute("hidden"), dim: dimOf(o.dim)});
  el.removeAttribute("hidden"); void el.offsetWidth; el.classList.add("is-open");
  syncDim();
  const f = o.focus === false ? null : (o.focus || el.querySelector("[autofocus], .ll-btn, button, [tabindex='0'], input"));
  if (f) f.focus({preventScroll: true});
  sfx.slide(); return el;
};
Kit.close = (el) => {
  const i = el ? layers.findIndex(l => l.el === el) : layers.length - 1; if (i < 0) return false;
  const [L] = layers.splice(i, 1);
  if (L.o.onClose && L.o.onClose(L.el) === false) { layers.splice(i, 0, L); return false; }
  L.el.classList.remove("is-open"); syncDim(L.dim);
  if (L.el.contains(document.activeElement)) document.activeElement.blur();
  if (L.prev && L.prev !== document.body && L.prev.focus) L.prev.focus({preventScroll: true});
  if (L.hidden) later(() => { if (!L.el.classList.contains("is-open")) L.el.setAttribute("hidden", ""); }, 320);
  sfx.slide(); return true;
};
Kit.layers = layers;
const keymap = new Map();
const normKey = k => (k === " " ? "space" : k.length === 1 ? k.toLowerCase() : k.toLowerCase());
const isTyping = t => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !/^(range|checkbox|radio|button)$/.test(t.type || ""));
/* Kit.key("b", fn, {inInputs:false}) → unregister function */
Kit.key = (k, fn, o = {}) => { const key = normKey(k); if (!keymap.has(key)) keymap.set(key, []); const entry = {fn, o}; keymap.get(key).push(entry);
  return () => { const a = keymap.get(key); const i = a.indexOf(entry); if (i >= 0) a.splice(i, 1); }; };
/* Kit.primary(btn): Space presses this button (the single primary action) */
Kit.primary = btn => { Kit._primary = btn; return btn; };
addEventListener("keydown", e => {
  if (e.metaKey || e.ctrlKey) return;
  const key = normKey(e.key), typing = isTyping(e.target);
  if (key === "escape") {
        if (typing) { e.target.blur(); }
    if (layers.length) { e.preventDefault(); Kit.close(); return; }
    document.dispatchEvent(new CustomEvent("ll-escape")); return;
  }
  if (!typing && key === "m" && !e.altKey) { e.preventDefault(); AU.start(); AU.toggleMute(); return; }
  if (!typing && key === "space" && Kit._primary && !(e.target.closest && e.target.closest("button, [role='button'], a, [role='switch'], [role='radio'], [role='tab']") && e.target !== Kit._primary)) {
    e.preventDefault(); if (!e.repeat && !Kit._primary.disabled && Kit._primary.getAttribute("aria-disabled") !== "true") { const pk = Kit._primary; pk.classList.add("is-active"); later(() => pk.classList.remove("is-active"), 140); pk.click(); } return;
  }
  const list = keymap.get(key); if (!list || !list.length) return;
  const entry = list[list.length - 1]; if (typing && !entry.o.inInputs) return;
  e.preventDefault(); entry.fn(e);
});
/* right-click = back (close the top document), anywhere on the stage except text fields */
document.addEventListener("contextmenu", e => {
  if (isTyping(e.target)) return;
  if (Kit.stage && Kit.stage.contains(e.target)) { e.preventDefault(); if (layers.length) Kit.close(); else document.dispatchEvent(new CustomEvent("ll-back")); }
});

/* ---------------------------------------------------------------------
   9. HYDRATE (draw the brass into empty component shells, wire behaviour)
   --------------------------------------------------------------------- */
function radioGroup(group, sel, onPick) {
  const items = () => $$(sel, group).filter(b => b.getAttribute("aria-disabled") !== "true");
  const pick = (b, focus) => { $$(sel, group).forEach(x => { const on = x === b; x.setAttribute("aria-checked", String(on)); x.tabIndex = on ? 0 : -1; }); if (focus) b.focus({preventScroll: true});
    onPick && onPick(b); group.dispatchEvent(new CustomEvent("ll-change", {bubbles: true, detail: {value: b.dataset.value || b.dataset.ink || b.id, el: b}})); };
  $$(sel, group).forEach(b => {
    b.tabIndex = b.getAttribute("aria-checked") === "true" ? 0 : -1;
    b.addEventListener("click", () => { if (b.getAttribute("aria-disabled") === "true") { sfx.denied(); return; } pick(b); });
  });
  if (!$$(sel, group).some(b => b.tabIndex === 0) && items()[0]) items()[0].tabIndex = 0;
  group.addEventListener("keydown", e => {
    const dir = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[e.key]; if (!dir) return;
    const a = items(), i = a.indexOf(document.activeElement); if (i < 0) return; e.preventDefault();
    pick(a[(i + dir + a.length) % a.length], true);
  });
}
Kit.hydrate = (root = document) => {
  // ink bottles
  $$(".ll-bottle", root).forEach(b => { if (b._h) return; b._h = 1; const k = Kit.ink(b.dataset.ink); if (!b.querySelector("svg")) b.insertAdjacentHTML("afterbegin", Kit.inkBottle(k.c, k.pat));
    if (!b.hasAttribute("aria-label")) b.setAttribute("aria-label", `${k.n}, ${k.pat}`); if (!b.title) b.title = k.n; b.setAttribute("role", "radio"); b.type = "button"; });
  $$(".ll-bottles", root).forEach(g => { if (g._h) return; g._h = 1; g.setAttribute("role", "radiogroup"); radioGroup(g, ".ll-bottle", () => sfx.click()); });
  /* kit v2: segmented controls, paper checks and house levers are the toggles family (Kit.tg.hydrate) */
  // padlocks + lock overlays
  $$(".ll-padlock", root).forEach(p => { if (!p.querySelector("svg") && p.tagName !== "svg") p.innerHTML = Kit.padlockSVG(); });
  $$(".ll-lock", root).forEach(k => { if (k._h) return; k._h = 1; if (!k.querySelector("svg")) k.insertAdjacentHTML("afterbegin", Kit.padlockSVG());
    if (k.dataset.opens && !k.querySelector(".ll-lock__tag")) k.insertAdjacentHTML("beforeend", `<span class="ll-lock__tag">Opens ${esc(k.dataset.opens)}</span>`);
    const host = k.closest(".ll-locked"); if (host && !host._h) { host._h = 1; host.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); sfx.denied(); k.classList.remove("is-shake"); void k.offsetWidth; k.classList.add("is-shake"); }, true); } });
  // portraits, icons
  $$("[data-portrait]", root).forEach(p => { if (p._h) return; p._h = 1; p.innerHTML = Kit.portrait(Kit.PORTRAITS[p.dataset.portrait] || {}); });
  $$("[data-baro]", root).forEach(p => { p.innerHTML = Kit.barometerSVG(+p.dataset.baro); p.setAttribute("role", "img"); p.setAttribute("aria-label", "Economy: " + Kit.PHASES[+p.dataset.baro]); });
  $$("[data-icon]", root).forEach(p => { if (p._h) return; p._h = 1; p.insertAdjacentHTML("afterbegin", Kit.icon(p.dataset.icon)); });
  // mute knobs
  $$(".ll-mute", root).forEach(b => { if (b._h) return; b._h = 1; if (!b.querySelector("svg")) b.innerHTML = Kit.icon("speaker"); b.type = "button";
    b.setAttribute("aria-pressed", String(AU.muted)); b.setAttribute("aria-label", AU.muted ? "Unmute sound" : "Mute sound"); if (!b.title) b.title = "Mute (M)";
    b.addEventListener("click", () => { AU.start(); AU.toggleMute(); }); });
  /* kit v2: faders are the number-inputs family (LLNum.slot / LLNum.fader) */
  // odometers declared in markup
  $$(".ll-odo[data-value]", root).forEach(o => { if (o._h) return; o._h = 1; Kit.odometer(o, +o.dataset.value, {decimals: +(o.dataset.decimals || 0), prefix: o.dataset.prefix}); });
  // book tabs (role=tablist)
  $$(".ll-book__tabs", root).forEach(g => { if (g._h) return; g._h = 1; g.setAttribute("role", "tablist"); g.setAttribute("aria-orientation", "vertical");
    const tabs = () => $$(".ll-book__tab", g);
    const sel = (t, focus) => { tabs().forEach(x => { const on = x === t; x.setAttribute("aria-selected", String(on)); x.tabIndex = on ? 0 : -1; }); if (focus) t.focus({preventScroll: true});
      g.dispatchEvent(new CustomEvent("ll-chapter", {bubbles: true, detail: {chapter: t.dataset.chapter, el: t}})); };
    tabs().forEach(t => { t.setAttribute("role", "tab"); t.type = "button"; t.tabIndex = t.getAttribute("aria-selected") === "true" ? 0 : -1;
      t.addEventListener("click", () => { if (t.getAttribute("aria-disabled") === "true") { sfx.denied(); const p = t.querySelector(".ll-padlock"); if (p) { p.animate && p.animate([{transform:"rotate(0)"},{transform:"rotate(-10deg)"},{transform:"rotate(8deg)"},{transform:"rotate(0)"}], {duration: 380}); } return; }
        if (t.getAttribute("aria-selected") === "true") return; sfx.paper(); sel(t); }); });
    g.addEventListener("keydown", e => { const d = {ArrowDown: 1, ArrowUp: -1}[e.key]; if (!d) return; e.preventDefault(); const a = tabs(), i = a.indexOf(document.activeElement); if (i < 0) return;
      let j = i; do { j = (j + d + a.length) % a.length; } while (a[j].getAttribute("aria-disabled") === "true" && j !== i); sfx.paper(); sel(a[j], true); }); });
  /* kit v2: hover is silent (§3.3). Every pressable sounds on press-down through its own family, or LL.press(el, {sound}). */
};
/* Kit.renderRibbon(el, {owners:{sq:ink}, levels:{sq:n}, mortgaged:[sq], tokens:{sq:[ink…]}, you:'red', here:sq}) — the 40-tile Route Ribbon */
Kit.renderRibbon = (el, s = {}) => {
  const owners = s.owners || {}, levels = s.levels || {}, mort = new Set(s.mortgaged || []), tok = s.tokens || {};
  el.classList.add("ll-ribbon"); el.setAttribute("role", "list"); el.setAttribute("aria-label", "Route Ribbon: the 40 squares of the Ring");
  el.innerHTML = Kit.SQUARES.map(q => {
    const own = owners[q.i], lv = levels[q.i] || 0, isLot = q.ward >= 0;
    const label = `${q.i}. ${q.name}${isLot ? `, ${Kit.WARDS[q.ward].n}` : ""}${own ? `, owned by ${own === s.you ? "you" : Kit.ink(own).n}` : isLot ? ", unowned" : ""}${isLot && own ? `, ${Kit.LEVELS[lv]}` : ""}${mort.has(q.i) ? ", mortgaged" : ""}${tok[q.i] ? `, tokens: ${tok[q.i].map(t => t === s.you ? "you" : Kit.ink(t).n).join(", ")}` : ""}`;
    return `<button type="button" role="listitem" class="ll-tile${q.corner ? " is-corner" : ""}${!isLot && !q.corner ? " is-special" : ""}${mort.has(q.i) ? " is-mortgaged" : ""}${tok[q.i] && tok[q.i].includes(s.you) ? " is-here" : ""}"
      ${isLot ? `data-ward="${q.ward}"` : ""} ${own ? `data-ink="${own}"` : ""} data-sq="${q.i}" id="sq-${q.i}" aria-label="${esc(label)}" data-tip="${esc(q.name)}" data-tip-d="${esc(isLot ? `${Kit.WARDS[q.ward].n} · ${own ? (own === s.you ? "Yours" : Kit.ink(own).n) + " · " + Kit.LEVELS[lv] : "Unowned · ƒ" + (Kit.WARDS[q.ward].price)}${mort.has(q.i) ? " · Mortgaged" : ""}` : "Square " + q.i)}">
      <b class="ll-tile__no">${q.i}</b>
      ${isLot ? `<span class="ll-tile__flag"></span><span class="ll-tile__pips">${[1,2,3,4].map(k => `<i class="${k <= lv ? "on" : ""}"></i>`).join("")}</span>` : `<span class="ll-tile__icon">${Kit.icon(q.icon)}</span>`}
      ${tok[q.i] ? `<span class="ll-tile__tokens">${tok[q.i].map(t => `<i data-ink="${t}" class="${t === s.you ? "is-you" : ""}"></i>`).join("")}</span>` : ""}
    </button>`; }).join("");
  return el;
};

/* ---------------------------------------------------------------------
   10. BOOT
   --------------------------------------------------------------------- */
function boot() {
  Kit.stage = Kit.stage || $(".ll-stage");
  makeGrain(); injectDefs(); Kit.fit();
  addEventListener("resize", Kit.fit);
  [document.scrollingElement, $(".ll-frame"), Kit.stage].forEach(n => n && n.addEventListener("scroll", () => { n.scrollTop = 0; n.scrollLeft = 0; }, {passive: true}));
  Kit.hydrate(document);
  document.dispatchEvent(new CustomEvent("ll-ready"));
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();

/* =====================================================================
   C2. ENGRAVED GLYPH SPRITE (#g-*: 24-unit grid, 2.2 stroke; used by LL2.tpl, .ll-ibtn, .ll-arrowplate, .ll-link)
   ===================================================================== */
(() => { const put = () => { if (document.getElementById("g-arrow")) return; const d = document.createElement("div"); d.innerHTML = "<svg id=\"ll-glyphs\" width=\"0\" height=\"0\" style=\"position:absolute\" aria-hidden=\"true\" focusable=\"false\"><defs><symbol id=\"g-menu\" viewBox=\"0 0 24 24\"><path d=\"M5 7h14M5 12h14M5 17h14\"/></symbol><symbol id=\"g-close\" viewBox=\"0 0 24 24\"><path d=\"M6.6 6.6l10.8 10.8M17.4 6.6L6.6 17.4\"/></symbol><symbol id=\"g-plus\" viewBox=\"0 0 24 24\"><path d=\"M12 5.5v13M5.5 12h13\"/></symbol><symbol id=\"g-minus\" viewBox=\"0 0 24 24\"><path d=\"M5.5 12h13\"/></symbol><symbol id=\"g-whole\" viewBox=\"0 0 24 24\"><path d=\"M12 3.4L20.6 12 12 20.6 3.4 12z\"/><path d=\"M12 8.4L15.6 12 12 15.6 8.4 12z\" fill=\"currentColor\" stroke=\"none\" opacity=\".55\"/></symbol><symbol id=\"g-find\" viewBox=\"0 0 24 24\"><circle cx=\"12\" cy=\"12\" r=\"6.2\"/><path d=\"M12 2.6v3.6M12 17.8v3.6M2.6 12h3.6M17.8 12h3.6\"/><circle cx=\"12\" cy=\"12\" r=\"2.3\" fill=\"currentColor\" stroke=\"none\"/></symbol><symbol id=\"g-info\" viewBox=\"0 0 24 24\"><circle cx=\"12\" cy=\"12\" r=\"8.6\"/><path d=\"M12 10.8v5.8\"/><circle cx=\"12\" cy=\"7.6\" r=\"1.35\" fill=\"currentColor\" stroke=\"none\"/></symbol><symbol id=\"g-back\" viewBox=\"0 0 24 24\"><path d=\"M19 12H6M11 6.5L5.5 12l5.5 5.5\"/></symbol><symbol id=\"g-arrow\" viewBox=\"0 0 24 24\"><path d=\"M5.5 12h12M13 7.5l4.5 4.5-4.5 4.5\"/></symbol><symbol id=\"g-warn\" viewBox=\"0 0 24 24\"><path d=\"M12 4.2L20.8 19.4H3.2z\"/><path d=\"M12 10v4.2\"/><circle cx=\"12\" cy=\"16.8\" r=\"1.2\" fill=\"currentColor\" stroke=\"none\"/></symbol><symbol id=\"g-gavel\" viewBox=\"0 0 24 24\"><path d=\"M5.2 9.6l5.4-5.4 4.6 4.6-5.4 5.4z\"/><path d=\"M12.9 11.5L20 18.6\"/><path d=\"M3.5 20.5h9\"/></symbol><symbol id=\"g-quill\" viewBox=\"0 0 24 24\"><path d=\"M19.5 4C12 5 7.8 10 6.2 17.5L5 20.5\"/><path d=\"M7 15.5c3.6.2 7.2-2.2 9.4-6.2\"/><path d=\"M9.6 11.6c2.2-.2 4.4-1.4 6-3.6\"/></symbol><symbol id=\"g-coins\" viewBox=\"0 0 24 24\"><ellipse cx=\"12\" cy=\"7\" rx=\"6.5\" ry=\"2.6\"/><path d=\"M5.5 7v4.4c0 1.4 2.9 2.6 6.5 2.6s6.5-1.2 6.5-2.6V7\"/><path d=\"M5.5 11.4v4.4c0 1.4 2.9 2.6 6.5 2.6s6.5-1.2 6.5-2.6v-4.4\"/></symbol><symbol id=\"g-tube\" viewBox=\"0 0 24 24\"><rect x=\"3.5\" y=\"8.3\" width=\"17\" height=\"7.4\" rx=\"3.7\"/><path d=\"M8.2 8.3v7.4M15.8 8.3v7.4\"/></symbol><symbol id=\"g-chev\" viewBox=\"0 0 24 24\"><path d=\"M9 5.5l6.5 6.5L9 18.5\"/></symbol><symbol id=\"g-swap\" viewBox=\"0 0 24 24\"><path d=\"M5 8.5h13M14.5 5L18 8.5 14.5 12M19 15.5H6M9.5 12L6 15.5 9.5 19\"/></symbol><symbol id=\"g-house\" viewBox=\"0 0 96 96\"><g fill=\"none\" stroke=\"#2b2a26\" stroke-width=\"1.4\" stroke-linejoin=\"round\"><path d=\"M16 84V40l12-10 12 10v44M40 84V30l14-14 14 14v54M68 84V46l10-8 10 8v38\"/><path d=\"M8 84h84\"/><path d=\"M22 48h12M22 58h12M22 68h12M46 36h16M46 46h16M46 56h16M46 66h16M74 54h8M74 64h8\"/><path d=\"M50 84V74h8v10\"/><path d=\"M4 90h88\" stroke-dasharray=\"2 3\"/></g></symbol></defs></svg>"; document.body.prepend(d.firstChild); };
  if (document.body) put(); else document.addEventListener("DOMContentLoaded", put); })();

/* =====================================================================
   F1. TOOLTIPS, BADGES & NOTIFICATIONS · window.LLFeedback (LL.feedback) · from components/feedback.html
   ===================================================================== */
(() => {
"use strict";
const FB = window.LLFeedback = window.LLFeedback || {};
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const later = (fn, ms) => setTimeout(fn, ms);
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const rnd = (a, b) => a + Math.random() * (b - a);
const now = () => performance.now();
const fmtF = (n, sign) => (n < 0 ? "−" : sign && n > 0 ? "+" : "") + "ƒ" + Math.abs(Math.round(n)).toLocaleString("en-GB");
FB.formatF = fmtF;

/* ---------- motion preference (§2.7) ---------- */
const mq = matchMedia("(prefers-reduced-motion: reduce)");
FB._forced = null;
const applyRM = () => { FB.reduced = FB._forced != null ? FB._forced : mq.matches; document.documentElement.classList.toggle("ll-rm", FB.reduced); };
FB.setReduced = on => { FB._forced = on == null ? null : !!on; applyRM(); };
(mq.addEventListener ? mq.addEventListener("change", applyRM) : mq.addListener(applyRM)); applyRM();

/* ---------- stage geometry ---------- */
FB.init = (o = {}) => {
  FB.stage = o.stage || (window.Kit && window.Kit.stage) || $("[data-ll-stage]") || $(".ll-stage") || document.body;
  FB.fx = o.fx || $("#fx", FB.stage) || FB.stage.querySelector(":scope > .ll-layer--fx");
  if (!FB.fx) { FB.fx = document.createElement("div"); FB.fx.className = "ll-layer ll-layer--fx"; FB.fx.style.cssText = "position:absolute;inset:0;z-index:60;pointer-events:none"; FB.stage.appendChild(FB.fx); }
};
const k = () => { const r = FB.stage.getBoundingClientRect(); return {r, s: r.width / (FB.stage.offsetWidth || 1920) || 1}; };
/* element | event | {x,y} → stage px {x,y,(left,top,w,h,right,bottom)} */
FB.toStage = t => {
  const {r, s} = k();
  /* an event or touch first: a PointerEvent / MouseEvent also has .x/.y, but those are viewport px, not stage px */
  if (t && t.clientX != null) return {x: (t.clientX - r.left) / s, y: (t.clientY - r.top) / s};
  if (t && t.x != null && t.y != null && !(t instanceof Element)) return t;
  if (t instanceof Element) { const b = t.getBoundingClientRect(); const left = (b.left - r.left) / s, top = (b.top - r.top) / s, w = b.width / s, h = b.height / s;
    return {x: left + w / 2, y: top + h / 2, left, top, w, h, right: left + w, bottom: top + h}; }
  return {x: 960, y: 540};
};
const SW = () => FB.stage.offsetWidth || 1920, SH = () => FB.stage.offsetHeight || 1080;

/* =====================================================================
   SOUND (§3): synthesized, starts on first input, throttled, next-room bus
   ===================================================================== */
const AU = FB.audio = {c: null, muted: false, vol: .8};
try { AU.muted = localStorage.getItem("ll-muted") === "1"; } catch (e) {}
AU.start = () => {
  if (AU.c) { if (AU.c.state === "suspended") AU.c.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
  let c; try { c = LL.audio.context(); } catch (e) { return; }
  AU.c = c; AU.master = c.createGain(); AU.master.gain.value = AU.muted ? 0 : AU.vol; AU.master.connect(c.destination);
  AU.comp = c.createDynamicsCompressor(); AU.comp.threshold.value = -16; AU.comp.ratio.value = 3; AU.comp.connect(AU.master);
  AU.dry = c.createGain(); AU.dry.connect(AU.comp);
  /* next room (§3.6): lowpass 1.5 kHz, −9 dB, +30 ms, 40 ms room at 15% wet */
  AU.room = c.createBiquadFilter(); AU.room.type = "lowpass"; AU.room.frequency.value = 1500;
  const rg = c.createGain(); rg.gain.value = .355; AU.room.connect(rg); rg.connect(AU.comp);
  const dl = c.createDelay(.2); dl.delayTime.value = .04; const wet = c.createGain(); wet.gain.value = .15; const fb = c.createGain(); fb.gain.value = .3;
  rg.connect(dl); dl.connect(wet); wet.connect(AU.comp); dl.connect(fb); fb.connect(dl);
  const len = c.sampleRate * 2, b = c.createBuffer(1, len, c.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1; AU.noise = b;
};
AU.setMuted = m => { AU.muted = !!m; try { localStorage.setItem("ll-muted", AU.muted ? "1" : "0"); } catch (e) {}
  if (AU.c) AU.master.gain.setTargetAtTime(AU.muted ? 0 : AU.vol, AU.c.currentTime, .04);
  document.dispatchEvent(new CustomEvent("ll-mute", {detail: {muted: AU.muted}})); };
const first = () => AU.start();
addEventListener("pointerdown", first, true); addEventListener("keydown", first, true);
let dest = null, offs = 0, gainK = 1, pitchK = 1;
const ok = () => AU.c && !AU.muted;
function env(g, t, a, peak, d) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(.0001, t + a + d); }
function nz(t, dur, type, freq, q, peak) {
  const c = AU.c, s = c.createBufferSource(); s.buffer = AU.noise; s.loopStart = Math.random(); s.loop = true;
  const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq * pitchK; f.Q.value = q;
  const g = c.createGain(); env(g, t + offs, .002, peak * gainK, dur);
  s.connect(f); f.connect(g); g.connect(dest || AU.dry); s.start(t + offs, Math.random()); s.stop(t + offs + dur + .05); return f;
}
function tn(t, type, f0, f1, dur, peak, a = .003) {
  const c = AU.c, o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0 * pitchK, t + offs);
  if (f1) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1 * pitchK), t + offs + dur);
  const g = c.createGain(); env(g, t + offs, a, peak * gainK, dur); o.connect(g); g.connect(dest || AU.dry); o.start(t + offs); o.stop(t + offs + a + dur + .05); return o;
}
/* §3.7: a voice never repeats inside 35 ms; at most 3 voices start in any 100 ms */
const lastV = {}, starts = [], QUIET = {tick: 1, wheel: 1, whisper: 1, wax: 1};
function voice(name, fn, minGap = 35) {
  return (...args) => {
    if (!ok()) return; const t0 = now();
    if (lastV[name] && t0 - lastV[name] < minGap) return;
    while (starts.length && t0 - starts[0].t > 100) starts.shift();
    if (starts.length >= 3) {                       /* drop the quietest first */
      if (QUIET[name]) return;
      const qi = starts.findIndex(s => s.q); if (qi < 0) return; starts.splice(qi, 1);
    }
    lastV[name] = t0; starts.push({t: t0, q: !!QUIET[name]});
    pitchK = rnd(.96, 1.04); gainK = Math.pow(10, rnd(-1.5, 1.5) / 20);
    try { fn(AU.c.currentTime + .004, ...args); } finally { pitchK = 1; gainK = 1; }
  };
}
const sfx = FB.sfx = {
  tick: voice("tick", (t, v = 1) => { nz(t, .011, "bandpass", 2500 + Math.random() * 1600, 3, .14 * v); tn(t, "square", 170, 0, .01, .016 * v); }),
  wheel: voice("wheel", (t, v = 1) => { nz(t, .008, "bandpass", 4200, 3, .09 * v); tn(t, "sine", 1900, 0, .015, .025 * v); }, 40),
  paper: voice("paper", (t, v = 1) => { const n = 5 + Math.floor(Math.random() * 3); for (let i = 0; i < n; i++) nz(t + i * rnd(.025, .05), rnd(.03, .07), "bandpass", rnd(2200, 5200), rnd(.6, 1.4), rnd(.07, .15) * v); nz(t, .3, "highpass", 3200, .5, .04 * v); }),
  whisper: voice("whisper", t => { for (let i = 0; i < 3; i++) nz(t + i * .04, .06, "bandpass", rnd(3000, 5000), .8, .016); }),
  slide: voice("slide", (t, v = 1) => { const f = nz(t, .26, "bandpass", 600, .9, .12 * v); f.frequency.setValueAtTime(500, t + offs); f.frequency.exponentialRampToValueAtTime(2200, t + offs + .24); }),
  slideOut: voice("slideOut", (t, v = 1) => { const f = nz(t, .24, "bandpass", 1800, .9, .1 * v); f.frequency.setValueAtTime(2000, t + offs); f.frequency.exponentialRampToValueAtTime(480, t + offs + .22); }),
  flutter: voice("flutter", t => { for (let i = 0; i < 8; i++) nz(t + i * .042, .03, "bandpass", rnd(2600, 3800), 1.6, .13 - i * .008); }),
  coins: voice("coins", (t, n = 4) => { for (let i = 0; i < n; i++) { const tt = t + i * rnd(.045, .09), f = rnd(2600, 4300); tn(tt, "sine", f, 0, rnd(.14, .24), .055); tn(tt, "sine", f * 2.76, 0, .09, .022); nz(tt, .012, "highpass", 6000, .7, .07); } }),
  bell: voice("bell", (t, v = .1) => { [[1, 1.8], [2.76, .9], [5.4, .4]].forEach(([m, d], i) => tn(t, "sine", 1180 * m, 0, d, v / (i + 1))); }, 60),
  thud: voice("thud", t => { tn(t, "sine", 95, 38, .38, 1); nz(t, .12, "lowpass", 420, .7, .8); }),
  sting: voice("sting", t => { const c = AU.c, lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.setValueAtTime(1400, t + .06); lp.frequency.exponentialRampToValueAtTime(380, t + .96); lp.connect(dest || AU.dry);
    [[146.8, .2], [155.6, .14], [220, .1]].forEach(([f, p]) => { const o = c.createOscillator(); o.type = "sawtooth"; o.frequency.value = f; const g = c.createGain(); env(g, t + .06, .04, p * .5, 1); o.connect(g); g.connect(lp); o.start(t + .06); o.stop(t + 1.2); }); }),
  denied: voice("denied", t => { [0, .07, .13].forEach(d => { nz(t + d, .02, "bandpass", 1400, 3, .2); tn(t + d, "square", 110, 0, .03, .035); }); }),
  stamp: voice("stamp", (t, v = 1) => { tn(t, "sine", 150, 40, .24, .95 * v); nz(t, .08, "lowpass", 900, .7, .75 * v); nz(t + .003, .03, "bandpass", 2600, 1.4, .28 * v); }),
  chock: voice("chock", t => { nz(t, .008, "bandpass", 2500, 5, .5); tn(t, "sine", 140, 90, .04, .5); }),
  /* §3.5 tube: air rising 300→2000 Hz over 350 ms, a 150 Hz thunk, two 3 kHz ticks 70 ms apart */
  tube: voice("tube", t => { const f = nz(t, .38, "bandpass", 300, 1.2, .22); f.frequency.setValueAtTime(300, t + offs); f.frequency.exponentialRampToValueAtTime(2000, t + offs + .35);
    tn(t + .36, "sine", 150, 70, .07, .7); nz(t + .36, .04, "lowpass", 700, .7, .45); tn(t + .46, "sine", 3000, 0, .012, .08); tn(t + .53, "sine", 3000, 0, .012, .07); }),
  thunk: voice("thunk", t => { tn(t, "sine", 150, 70, .07, .55); nz(t, .04, "lowpass", 700, .7, .35); }),
  /* the in-tray alarm: an inharmonic brass bell, struck twice at 2 Hz (+2 dB alert class) */
  alarm: voice("alarm", t => { [0, .5].forEach(d => { nz(t + d, .006, "highpass", 3000, .7, .3);
    [[1, 1.6, .2], [2.0, 1.1, .1], [2.76, .9, .09], [4.07, .5, .05], [5.4, .3, .03]].forEach(([m, dur, p]) => tn(t + d, "sine", 840 * m, 0, dur, p * 1.25)); }); }, 400),
  flagUp: voice("flagUp", t => { nz(t, .01, "bandpass", 3000, 2, .18); tn(t + .02, "sine", 420, 260, .05, .12); }),
  wax: voice("wax", t => { nz(t, .025, "lowpass", 400, .7, .2); }),
};
/* play fn's voices through the next-room filter (an opponent acted) */
sfx.room = fn => { if (!ok()) return; const d0 = dest, o0 = offs; dest = AU.room; offs = .03; try { fn(); } finally { dest = d0; offs = o0; } };

/* =====================================================================
   1. HANG TAGS + SHOW WORKING (§9.6)
   ===================================================================== */
FB.terms = FB.terms || {};
const WARN_SVG = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2 L19 18 H1 Z" fill="none" stroke="#8e1f17" stroke-width="1.8" stroke-linejoin="round"/><path d="M10 8 V12.5" stroke="#8e1f17" stroke-width="2" stroke-linecap="round"/><circle cx="10" cy="15.2" r="1.2" fill="#8e1f17"/></svg>`;
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const ALT = isMac ? "⌥" : "Alt";
const numOf = s => { const m = String(s).replace(/,/g, "").match(/[−-]?\d+(\.\d+)?/); return m ? parseFloat(m[0].replace("−", "-")) : NaN; };
function baHTML(spec) {
  return `<dl class="ll-hangtag__ba">` + spec.split(";").filter(Boolean).map(r => { const [l, a, b] = r.split("|");
    const na = numOf(a), nb = numOf(b); const cls = isNaN(na) || isNaN(nb) ? (a === b ? "eq" : "dn") : nb > na ? "up" : nb < na ? "dn" : "eq";
    const gl = cls === "up" ? " ▲" : cls === "dn" ? " ▼" : " —";
    return `<div style="display:contents"><dt>${esc(l)}</dt><dd>${esc(a)}<i>→</i><span class="${cls}">${esc(b)}${gl}</span></dd></div>`; }).join("") + `</dl>`;
}
function workHTML(spec) {
  const rows = spec.split(/\n|\\n/).filter(l => l.trim()).map(l => {
    let cls = ""; if (l[0] === "=") { cls = " tot"; l = l.slice(1); } else if (l[0] === ">") { cls = " sub"; l = l.slice(1); }
    const [lab, val = "", term] = l.split("|");
    const labH = term ? `<span class="ll-hangtag__term" data-tag-term="${esc(term)}">${esc(lab)}</span>` : esc(lab);
    return `<div class="ll-hangtag__row${cls}"><span class="lab">${cls === " tot" ? "= " : ""}${labH}</span><span class="dots"></span><span class="val">${esc(val)}</span></div>`; }).join("");
  return `<div class="ll-hangtag__work"><div class="ll-hangtag__wh"><span>Working</span><span>ƒ</span></div>${rows}</div>`;
}
function srcOf(t) {
  if (t._tagSrc) return t._tagSrc;
  const g = a => t.getAttribute(a);
  const workEl = t.hasAttribute("data-tag-work") && g("data-tag-work") !== "1" ? t : t.querySelector("[data-tag-work]:not([data-tag-work='1'])");
  /* v1 and sibling aliases: data-tip / -v / -d / -k, data-tag-title / data-tag-body (read only when kit v1 is not handling them) */
  /* kit v2: one tag for every family. Canonical: data-tag (title) -v -d -ba -key -why -work. Read too: v1 data-tip*, the buttons family's
     data-tag-title + data-tag (body), the actions family's data-tag-body / data-ba / data-why, and data-reason / data-lock-reason / data-key. */
  const strip = s => s == null ? null : String(s).replace(/<[^>]+>/g, "").trim() || null, dis = t.getAttribute("aria-disabled") === "true" || t.classList.contains("is-seated");
  const sec = t.hasAttribute("data-tag-title"), pipe = g("data-tag-ba") || (/\|/.test(g("data-ba") || "") ? g("data-ba") : null);
  const why = g("data-tag-why") || (dis ? (g("data-why") || g("data-reason") || g("data-lock-reason") || g("data-tip-why") || g("data-tag-why-default")) : null);
  let title = sec ? g("data-tag-title") : (g("data-tag") || g("data-tip"));
  if (!title && (why || g("data-ba"))) title = g("aria-label");
  return {t: strip(title), v: strip(g("data-tag-v") || g("data-tip-v") || (!pipe && !dis ? g("data-ba") : null) || (!dis ? g("data-preview") : null)),
    d: strip(g("data-tag-d") || g("data-tag-body") || (sec ? g("data-tag") : null) || g("data-tip-d")), ba: pipe,
    key: strip(g("data-tag-key") || g("data-tip-k") || g("data-key")), keyname: g("data-tag-keyname"),
    why: strip(why), work: workEl ? workEl.getAttribute("data-tag-work") : null};
}
function tagHTML(s) {
  let h = `<div class="ll-hangtag__card"><span class="ll-hangtag__eye" aria-hidden="true"></span>`;
  if (s.t) h += `<span class="ll-hangtag__t">${esc(s.t)}</span>`;
  if (s.v) h += `<span class="ll-hangtag__v">${esc(s.v)}</span>`;
  if (s.d) h += `<span class="ll-hangtag__d">${esc(s.d)}</span>`;
  if (s.ba) h += baHTML(s.ba);
  if (s.why) h += `<p class="ll-hangtag__why">${WARN_SVG}<span>${esc(s.why)}</span></p>`;
  if (s.key || s.work) h += `<div class="ll-hangtag__foot">${s.key ? `<span class="ll-keycap">${esc(s.key)}</span><span>${esc(s.keyname || "")}</span>` : ""}<span class="sep"></span>${s.work ? `<button type="button" class="ll-hangtag__wk" tabindex="-1" aria-label="Show working"><span class="kc" aria-hidden="true">${ALT}</span><span class="o">Working</span><span class="c">Fold</span><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1 3 L5 7.5 L9 3 Z" fill="currentColor"/></svg></button>` : ""}</div>`;
  if (s.work) h += workHTML(s.work);
  return h + `</div>`;
}
let uid = 0;
class Tag {
  constructor(trigger, o = {}) {
    this.trigger = trigger; this.level = o.level || 1; this.parent = o.parent || null; this.pinned = !!o.pinned; this.force = o.place || null; this.child = null;
    const el = this.el = document.createElement("div");
    el.className = "ll-hangtag" + (this.pinned ? " is-pinned" : ""); el.setAttribute("role", "tooltip"); el.id = "ll-hangtag-" + (++uid); el.dataset.level = this.level;
    el.innerHTML = tagHTML(o.src || srcOf(trigger));
    if (o.working || (!this.pinned && document.documentElement.classList.contains("ll-alt"))) el.classList.add("is-working");
    if (o.warm) el.classList.add("is-warm");
    this.str = document.createElementNS("http://www.w3.org/2000/svg", "svg"); this.str.setAttribute("class", "ll-tagstring"); this.str.setAttribute("aria-hidden", "true");
    this.str.setAttribute("viewBox", `0 0 ${SW()} ${SH()}`); this.str.style.width = SW() + "px"; this.str.style.height = SH() + "px";
    this.str.innerHTML = `<path class="s"/><path class="h"/><circle r="2.6"/>`;
    FB.fx.appendChild(this.str); FB.fx.appendChild(el);
    if (!this.pinned && this.level === 1) trigger.setAttribute("aria-describedby", el.id);
    const wk = el.querySelector(".ll-hangtag__wk");
    if (wk) {
      /* L3: seat and sound on press-down; commit on release inside; Esc or leaving cancels */
      const up = () => wk.classList.remove("is-down");
      wk.addEventListener("pointerdown", e => { if (e.button) return; wk.classList.add("is-down"); sfx.tick(.7); });
      wk.addEventListener("pointerleave", up); wk.addEventListener("pointercancel", up);
      wk.addEventListener("click", e => { e.stopPropagation(); up(); this.el.classList.toggle("is-working"); this.keepWorking = this.el.classList.contains("is-working");
        wk.setAttribute("aria-label", this.keepWorking ? "Fold working" : "Show working"); sfx.whisper(); this.place(); });
    }
    this.place(); void el.offsetWidth; el.classList.add("is-on"); this.str.classList.add("is-on");
  }
  place() {
    const el = this.el, T = FB.toStage(this.trigger), w = el.offsetWidth, h = el.offsetHeight, W = SW(), H = SH(), m = 24;
    let opts;
    if (this.level === 2 && this.parent) {
      const P = FB.toStage(this.parent.el);
      opts = [["below-right", P.right - 10, T.y - 32], ["below-left", P.left - w + 10, T.y - 32]];
    } else {
      const ax = T.x;
      opts = [["above-right", ax + 22, T.top - 16 - h], ["above-left", ax - 22 - w, T.top - 16 - h], ["below-right", ax + 22, T.bottom + 16], ["below-left", ax - 22 - w, T.bottom + 16]];
    }
    if (this.force) { const f = opts.find(o => o[0] === this.force); if (f) opts = [f, ...opts.filter(o => o !== f)]; }
    const prim = $$("[data-ll-primary]").filter(p => p.offsetParent && p !== this.trigger && !p.contains(this.trigger)).map(p => FB.toStage(p));
    const hit = (x, y) => prim.some(p => x < p.right + 8 && x + w > p.left - 8 && y < p.bottom + 8 && y + h > p.top - 8);
    const fits = (x, y) => x >= m && x + w <= W - m && y >= m && y + h <= H - m;
    let pick = opts.find(([, x, y]) => fits(x, y) && !hit(x, y)) || opts.find(([, x, y]) => fits(x, y)) || opts[0];
    let [place, x, y] = pick; x = clamp(x, m, W - m - w); y = clamp(y, m, H - m - h);
    el.dataset.place = place; el.style.left = x + "px"; el.style.top = y + "px";
    /* string: from the eyelet, out through the narrow end, sagging to the trigger's edge */
    const left = place.endsWith("left"), below = place.startsWith("below");
    const ex = left ? x + w - 24 : x + 24, ey = below ? y + 32 : y + h - 32;
    let ax, ay;
    if (this.level === 2) { const r = FB.toStage(this.trigger), P = FB.toStage(this.parent.el); ax = left ? P.left + 3 : P.right - 3; ay = r.y; }
    else { ax = clamp(ex + (left ? 40 : -40), T.left + 10, T.right - 10); ay = below ? T.bottom + 1 : T.top - 1; }
    const dx = left ? 34 : -34, sag = Math.max(10, Math.abs(ay - ey) * .25);
    const d = `M${ex.toFixed(1)} ${ey.toFixed(1)} C${(ex + dx).toFixed(1)} ${(ey + sag).toFixed(1)} ${ax.toFixed(1)} ${(ay + (below ? 26 : -26)).toFixed(1)} ${ax.toFixed(1)} ${ay.toFixed(1)}`;
    this.str.querySelector(".s").setAttribute("d", d); this.str.querySelector(".h").setAttribute("d", d);
    const c = this.str.querySelector("circle"); c.setAttribute("cx", ax); c.setAttribute("cy", ay);
    if (this.child) this.child.place();
  }
  remove(instant) {
    if (this.child) { this.child.remove(true); this.child = null; }
    const el = this.el, s = this.str; this.dead = true;
    if (this.level === 1 && this.trigger.getAttribute("aria-describedby") === el.id) this.trigger.removeAttribute("aria-describedby");
    if (this.parent) { const tm = this.trigger; tm.classList.remove("is-open"); }
    el.remove(); s.remove(); /* closes in 0 ms (§9.6) */
  }
}
const TG = FB.tag = {cur: null, warmUntil: 0, openT: 0, hideT: 0, childT: 0, childHideT: 0, pins: [], log: null};
const logT = msg => { if (TG.log) TG.log(msg); };
TG.show = (t, o = {}) => {
  clearTimeout(TG.openT); clearTimeout(TG.hideT);
  if (TG.cur && TG.cur.trigger === t && !TG.cur.dead) return TG.cur;
  { const s0 = srcOf(t); if (!(s0.t || s0.v || s0.d || s0.why || s0.ba || s0.work)) { if (TG.cur) TG.hide("nothing to say"); return null; } }
  const warm = o.warm != null ? o.warm : now() < TG.warmUntil;
  if (TG.cur) TG.cur.remove(true);
  TG.cur = new Tag(t, {warm, working: o.working}); logT(o.why || (warm ? "warm window: opened instantly, no swing" : "opened"));
  return TG.cur;
};
TG.hide = (why) => { clearTimeout(TG.openT); clearTimeout(TG.hideT); if (!TG.cur) return; TG.cur.remove(); TG.cur = null; TG.warmUntil = now() + 400; logT(why || "closed · warm for 400 ms"); };
TG.pin = (t, o = {}) => { const p = new Tag(t, Object.assign({pinned: true}, o)); TG.pins.push(p); return p; };
TG.unpinAll = () => { TG.pins.forEach(p => p.remove(true)); TG.pins = []; };
TG.replace = () => { TG.pins.forEach(p => p.place()); if (TG.cur) TG.cur.place(); };
FB.aliasV1 = true; /* kit v2: Kit.showTag is a shim onto this tag */
const TRIG = () => "[data-tag]" + (FB.aliasV1 ? ",[data-tag-title],[data-tip],[data-why],[data-reason],[data-lock-reason],[data-ba]" : "");
const trigOf = el => el && el.closest ? el.closest(TRIG()) : null;
const inTag = el => el && el.closest ? el.closest(".ll-hangtag") : null;
document.addEventListener("pointerover", e => {
  if (e.pointerType === "touch") return;
  const tg = inTag(e.target);
  if (tg) { clearTimeout(TG.hideT); clearTimeout(TG.childHideT);
    const term = e.target.closest(".ll-hangtag__term");
    if (term && TG.cur && tg === TG.cur.el) { clearTimeout(TG.childT); if (!(TG.cur.child && TG.cur.child.trigger === term)) TG.childT = later(() => openTerm(term), now() < TG.warmUntil ? 0 : 300); }
    return; }
  const t = trigOf(e.target);
  if (!t) { if (TG.cur) { clearTimeout(TG.hideT); TG.hideT = later(() => TG.hide("closed after 400 ms grace · warm for 400 ms"), 400); } clearTimeout(TG.openT); return; }
  if (TG.cur && TG.cur.trigger === t) { clearTimeout(TG.hideT); return; }
  clearTimeout(TG.openT);
  const alt = document.documentElement.classList.contains("ll-alt"), warm = now() < TG.warmUntil || (TG.cur && !TG.cur.dead);
  if (warm || alt) TG.show(t, {warm: true, why: alt ? `${ALT} held: opened at once` : "warm window: opened instantly, no swing"});
  else { logT("dwell… 300 ms"); TG.openT = later(() => TG.show(t, {warm: false, why: "opened after 300 ms dwell"}), 300); }
});
function openTerm(term) {
  if (!TG.cur || TG.cur.dead) return; const key = term.getAttribute("data-tag-term"), def = FB.terms[key]; if (!def) return;
  if (TG.cur.child) TG.cur.child.remove(true);
  term.classList.add("is-open");
  TG.cur.child = new Tag(term, {level: 2, parent: TG.cur, src: {t: def.t, v: def.v, d: def.d, work: def.work}, working: !!def.work, warm: false});
  sfx.whisper(); logT("nested term: level 2 (the last level)");
}
document.addEventListener("pointerout", e => {
  const tg = inTag(e.target);
  if (tg && TG.cur && TG.cur.child && tg === TG.cur.el && e.target.closest(".ll-hangtag__term")) {
    clearTimeout(TG.childT); const to = inTag(e.relatedTarget);
    if (to !== TG.cur.child.el) { clearTimeout(TG.childHideT); TG.childHideT = later(() => { if (TG.cur && TG.cur.child) { TG.cur.child.remove(true); TG.cur.child = null; } }, 400); }
  }
  if (tg && TG.cur && TG.cur.child && tg === TG.cur.child.el) {
    const to = e.relatedTarget; if (!to || !to.closest || !to.closest(".ll-hangtag__term")) { clearTimeout(TG.childHideT); TG.childHideT = later(() => { if (TG.cur && TG.cur.child) { TG.cur.child.remove(true); TG.cur.child = null; } }, 400); }
  }
});
document.addEventListener("pointerdown", e => { if (inTag(e.target)) return; if (TG.cur) TG.hide("closed: pointer pressed"); }, true);
document.addEventListener("focusin", e => { const t = trigOf(e.target); if (t && e.target.matches(":focus-visible")) TG.show(t, {warm: true, why: "keyboard focus: opened in 0 ms"}); else if (TG.cur && !inTag(e.target)) TG.hide(); });
document.addEventListener("focusout", e => { if (TG.cur && TG.cur.trigger === trigOf(e.target)) { const to = e.relatedTarget; if (!to || !trigOf(to) || trigOf(to) !== TG.cur.trigger) TG.hide("closed: focus left"); } });
/* long-press on touch opens the tag (§6.3) */
let lp = 0; document.addEventListener("pointerdown", e => { if (e.pointerType !== "touch") return; const t = trigOf(e.target); if (!t) return; clearTimeout(lp); lp = later(() => TG.show(t, {warm: true, why: "long-press"}), 500); }, true);
document.addEventListener("pointerup", () => clearTimeout(lp), true); document.addEventListener("pointercancel", () => clearTimeout(lp), true);
/* ⌥ show working */
let hovT = null; document.addEventListener("pointerover", e => { hovT = trigOf(e.target); }, true);
FB.alt = on => {
  const r = document.documentElement, was = r.classList.contains("ll-alt"); if (was === on) return; r.classList.toggle("ll-alt", on);
  if (TG.cur) { if (!TG.cur.keepWorking) TG.cur.el.classList.toggle("is-working", on); TG.cur.place(); if (on && TG.cur.el.querySelector(".ll-hangtag__work")) sfx.whisper(); }
  else if (on && hovT && (hovT.hasAttribute("data-tag-work") || hovT.querySelector("[data-tag-work]"))) { TG.show(hovT, {warm: true, working: true, why: `${ALT} held: working unfolded`}); sfx.whisper(); }
};
addEventListener("keydown", e => { if (e.key === "Alt") { e.preventDefault(); FB.alt(true); }
  if (e.key === "Escape" && TG.cur) { e.preventDefault(); e.stopImmediatePropagation(); TG.hide("Esc: closed, focus stays put"); } }, true);
addEventListener("keyup", e => { if (e.key === "Alt") { e.preventDefault(); FB.alt(false); } });
addEventListener("blur", () => FB.alt(false));

/* =====================================================================
   2. SEALS, ROUNDELS, FLAGS, WATCH, DOWNGRADE (§9.7)
   ===================================================================== */
const restart = (el, cls) => { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };
FB.seal = (el, n) => {
  if (!el) return; const old = +(el.dataset.n || 0); n = Math.max(0, n | 0);
  if (n === 0) { if (old > 0) { el.classList.remove("is-pop", "is-new"); restart(el, "is-gone"); later(() => { if (+el.dataset.n === 0) { el.textContent = ""; el.classList.remove("is-gone"); } }, 170); } el.dataset.n = 0; return; }
  el.classList.remove("is-gone"); el.dataset.n = n; if (!el.classList.contains("ll-wax--dot")) el.textContent = n > 99 ? "99+" : n;
  if (old === 0) restart(el, "is-new"); else if (n > old) restart(el, "is-pop");
};
FB.roundelHTML = (o = {}) => {
  const word = o.word || "NEW", ring = o.ring || "PORTHAVEN · RECEIVED · ", id = "rp" + (++uid);
  const rep = (ring + " ").repeat(Math.ceil(60 / ring.length)).slice(0, 52);
  return `<span class="ll-roundel ll-roundel--${o.ink || "red"}${o.size === "sm" ? " ll-roundel--sm" : ""}" role="img" aria-label="${esc(word)}" style="--tilt:${o.tilt != null ? o.tilt : (-4 + Math.random() * 7).toFixed(1)}deg">
    <svg viewBox="0 0 100 100" aria-hidden="true"><defs><path id="${id}" d="M50 50 m-36 0 a36 36 0 1 1 72 0 a36 36 0 1 1 -72 0"/>
    <filter id="${id}f"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="${uid % 9}"/><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -.75 1.3"/><feComposite in="SourceGraphic" operator="in"/></filter></defs>
    <g filter="url(#${id}f)"><circle cx="50" cy="50" r="47" fill="none" stroke="currentColor" stroke-width="4"/><circle cx="50" cy="50" r="41.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    <path d="M20 39 H80 M20 63 H80" stroke="currentColor" stroke-width="1.6"/><circle cx="50" cy="50" r="30.5" fill="none" stroke="currentColor" stroke-width=".8" stroke-dasharray="1.5 2.2"/>
    ${o.size === "sm" ? "" : `<text class="ring"><textPath href="#${id}" startOffset="0">${esc(rep)}</textPath></text>`}
    <text class="w" x="50" y="${o.size === "sm" ? 58.5 : 57.5}" text-anchor="middle" stroke="currentColor" stroke-width=".5" ${word.length > 5 ? 'textLength="54" lengthAdjust="spacingAndGlyphs"' : ""} style="font-size:${word.length > 5 ? 15 : word.length > 3 ? 18 : 21}px">${esc(word)}</text></g></svg></span>`;
};
FB.roundel = (target, o = {}) => { const w = document.createElement("span"); w.innerHTML = FB.roundelHTML(o); const r = w.firstElementChild;
  if (o.at) { r.style.position = "absolute"; r.style.left = o.at.x + "px"; r.style.top = o.at.y + "px"; r.style.translate = "-50% -50%"; }
  target.appendChild(r); restart(r, "is-land"); if (o.sound !== false) sfx.stamp(.45); return r; };
FB.flag = (anchor, amount) => {
  const p = FB.toStage(anchor), el = document.createElement("div");
  el.className = "ll-flag" + (amount < 0 ? " is-out" : "");
  el.innerHTML = `<div class="ll-flag__plate"><div class="ll-flag__face"><small>${amount < 0 ? "PAID OUT" : "RECEIVED"}</small>${esc(fmtF(Math.abs(amount)))}</div></div><div class="ll-flag__rod"></div>`;
  el.style.left = p.x + "px"; el.style.top = (p.top + 4) + "px"; FB.fx.appendChild(el); sfx.flagUp();
  if (FB.reduced) { el.animate([{opacity: 0}, {opacity: 1, offset: .1}, {opacity: 1, offset: .9}, {opacity: 0}], {duration: 1500}).onfinish = () => el.remove(); return el; }
  el.animate([{transform: "translate(-50%,-100%) translateY(24px)", clipPath: "inset(0 0 100% 0)"}, {transform: "translate(-50%,-100%) translateY(0)", clipPath: "inset(0 0 0 0)", offset: .12, easing: "cubic-bezier(.34,1.32,.64,1)"},
    {transform: "translate(-50%,-100%) translateY(0)", clipPath: "inset(0 0 0 0)", offset: .88}, {transform: "translate(-50%,-100%) translateY(24px)", clipPath: "inset(0 0 100% 0)"}], {duration: 1560, easing: "linear"}).onfinish = () => el.remove();
  return el;
};
FB.watch = (seal, dir) => {
  let w = seal.querySelector(".ll-watch"); if (!dir) { if (w) w.remove(); seal.removeAttribute("data-watch"); return; }
  if (!w) { w = document.createElement("span"); w.className = "ll-watch"; seal.appendChild(w); }
  w.classList.toggle("is-pos", dir === "pos"); w.innerHTML = `Watch <b>${dir === "pos" ? "▲" : "▼"}</b>`; seal.dataset.watch = dir; restart(w, "is-in");
};
FB.downgrade = (seal, plate, from, to, o = {}) => {
  FB.watch(seal, null);
  const at = FB.toStage(seal), pr = FB.toStage(plate), st = document.createElement("div");
  st.className = "ll-dgstamp"; st.style.setProperty("--tilt", (-6 + Math.random() * 4).toFixed(1) + "deg");
  st.innerHTML = `<b>DOWNGRADED</b><small>${esc(from)} → ${esc(to)}</small>`;
  st.style.left = (at.x - pr.left - 140) + "px"; st.style.top = Math.max(22, at.y - pr.top - 34) + "px";  /* over the name line, never over the cash figure (L6) */
  const host = plate.querySelector(".face") || plate; host.appendChild(st); restart(st, "is-slam");
  sfx.stamp(); later(() => { sfx.thud(); later(() => sfx.sting(), 80); }, 130);
  later(() => { if (o.onSeal) o.onSeal(); restart(seal, "is-down"); }, 130);
  FB.delta({x: at.x, y: at.y + 70}, `${from} → ${to}`, {plus: false, text: true});
  FB.shake(plate, "large", {hud: o.hud});
  FB.ledger({d: o.date || "Q1 · R2", x: `Credit rating ${from} → ${to}`, a: "", cls: "dn"});
  return st;
};

/* =====================================================================
   3. PNEUMATIC TUBE (§9.9 a)
   ===================================================================== */
FB.receiverSVG = () => `<svg viewBox="0 0 112 132" aria-hidden="true">
  <defs><linearGradient id="rxp" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#6e5226"/><stop offset=".3" stop-color="#e8cd83"/><stop offset=".55" stop-color="#b08d3c"/><stop offset="1" stop-color="#5c4316"/></linearGradient>
  <linearGradient id="rxh" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e8cd83"/><stop offset=".5" stop-color="#a5802f"/><stop offset="1" stop-color="#5c4316"/></linearGradient>
  <linearGradient id="rxb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8d7a4e"/><stop offset=".5" stop-color="#6e5a30"/><stop offset="1" stop-color="#3d2b0e"/></linearGradient></defs>
  <!-- pipe from under the desk, elbow, bell mouth -->
  <path d="M20 132 V46 Q20 22 44 22 H62" fill="none" stroke="#2a1c08" stroke-width="22" stroke-linecap="butt"/>
  <path d="M20 132 V46 Q20 22 44 22 H62" fill="none" stroke="url(#rxp)" stroke-width="19"/>
  <path d="M14 132 V46 Q14 16 44 16 H62" fill="none" stroke="rgba(255,245,210,.35)" stroke-width="1.5"/>
  <rect x="8" y="94" width="24" height="7" rx="1.5" fill="url(#rxh)" stroke="#2a1c08"/><rect x="8" y="58" width="24" height="7" rx="1.5" fill="url(#rxh)" stroke="#2a1c08"/>
  <path d="M60 9 L74 5 V39 L60 35 Z" fill="url(#rxh)" stroke="#2a1c08" stroke-width="1.2"/>
  <ellipse cx="74" cy="22" rx="4" ry="17" fill="#1a120b" stroke="#2a1c08"/>
  <!-- the catch cradle: a bronze bracket with two brass rails -->
  <path d="M52 132 L58 106 M100 132 L94 106" stroke="#2a1c08" stroke-width="7" stroke-linecap="round"/><path d="M52 132 L58 106 M100 132 L94 106" stroke="url(#rxb)" stroke-width="4.5" stroke-linecap="round"/>
  <path d="M38 80 Q76 120 112 80 L108 80 Q76 110 42 80 Z" fill="#1a120b"/>
  <path d="M40 80 Q76 116 110 80" fill="none" stroke="#2a1c08" stroke-width="9" stroke-linecap="round"/>
  <path d="M40 80 Q76 116 110 80" fill="none" stroke="url(#rxh)" stroke-width="6.5" stroke-linecap="round"/>
  <path d="M46 84 Q76 108 104 84" fill="none" stroke="rgba(255,245,210,.55)" stroke-width="1.2"/>
  <path d="M50 92 Q76 112 100 92" fill="none" stroke="rgba(42,28,8,.5)" stroke-width="1" stroke-dasharray="3 3"/>
  <circle cx="40" cy="80" r="3.5" fill="#c9a24c" stroke="#2a1c08"/><circle cx="110" cy="80" r="3.5" fill="#c9a24c" stroke="#2a1c08"/>
  <circle class="ll-tuberx__lamp" cx="20" cy="78" r="4.5" fill="#ffb347" opacity="0" style="filter:drop-shadow(0 0 4px #ffb347)"/></svg>`;
FB.capsuleSVG = (ink = "#2a3f6b") => `<svg viewBox="0 0 92 30" aria-hidden="true">
  <defs><linearGradient id="cpl${++uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7a3a28"/><stop offset=".35" stop-color="#4a2117"/><stop offset="1" stop-color="#26100a"/></linearGradient>
  <linearGradient id="cpb${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4dd98"/><stop offset=".4" stop-color="#c9a24e"/><stop offset="1" stop-color="#6e5226"/></linearGradient></defs>
  <rect x="10" y="3" width="72" height="24" rx="3" fill="url(#cpl${uid})" stroke="#1a0c06"/>
  <rect x="38" y="3" width="16" height="24" fill="#6a5a48" stroke="#1a0c06" stroke-width=".8"/><path d="M38 7 H54 M38 23 H54" stroke="#8a7a62" stroke-width=".8" stroke-dasharray="2 1.5"/>
  <rect x="58" y="9" width="18" height="12" rx="1" fill="#efe6cf" stroke="#1a0c06" stroke-width=".6"/><circle cx="64" cy="15" r="3.2" fill="${ink}"/><path d="M69 13 H74 M69 16 H73" stroke="#5a5446" stroke-width=".8"/>
  <path d="M2 6 Q0 15 2 24 H11 V6 Z" fill="url(#cpb${uid})" stroke="#2a1c08"/><path d="M90 6 Q92 15 90 24 H81 V6 Z" fill="url(#cpb${uid})" stroke="#2a1c08"/>
  <path d="M5 8 V22 M8 7 V23 M84 7 V23 M87 8 V22" stroke="rgba(42,28,8,.55)" stroke-width=".8"/>
  <path d="M12 6 H80" stroke="rgba(255,200,170,.28)" stroke-width="1.2"/></svg>`;
FB.mountReceiver = rx => { if (!rx.querySelector("svg")) rx.innerHTML = FB.receiverSVG(); return rx; };
FB.tube = (rx, door, o = {}) => new Promise(res => {
  FB.mountReceiver(rx);
  const R = FB.toStage(rx), D = FB.toStage(door), cap = document.createElement("div"); cap.className = "ll-capsule"; cap.innerHTML = FB.capsuleSVG(o.ink);
  FB.fx.appendChild(cap);
  /* receiver geometry, in stage px: mouth at (R.left+74, R.top+22), cradle centre (R.left+77, R.top+86) */
  const sx = R.w / 112, mouth = {x: R.left + 74 * sx, y: R.top + 22 * sx}, cradle = {x: R.left + 76 * sx, y: R.top + 84 * sx}, slot = {x: D.x, y: D.top + D.h * .45};
  const lamp = rx.querySelector(".ll-tuberx__lamp"); if (lamp) { lamp.style.opacity = 1; later(() => lamp.style.opacity = 0, 900); }
  const T = (p, r = 0, s = 1) => `translate(${(p.x - 46).toFixed(1)}px,${(p.y - 15).toFixed(1)}px) rotate(${r}deg) scale(${s})`;
  sfx.tube();
  const arrive = () => { FB.seal(o.seal || door.querySelector(".ll-wax"), +((o.seal || door.querySelector(".ll-wax") || {dataset: {}}).dataset.n || 0) + 1); if (o.onArrive) o.onArrive(); };
  if (FB.reduced) {
    cap.style.transform = T(cradle); cap.animate([{opacity: 0}, {opacity: 1}], {duration: 150, fill: "both"});
    later(() => { arrive(); later(() => cap.animate([{opacity: 1}, {opacity: 0}], {duration: 150, fill: "both"}).onfinish = () => { cap.remove(); res(); }, 900); }, 380);
    return;
  }
  const a = cap.animate([
    {transform: T(mouth, -8, .3), opacity: 0},
    {transform: T({x: mouth.x + 18, y: mouth.y - 4}, 4, .9), opacity: 1, offset: .32, easing: "cubic-bezier(.2,.8,.4,1)"},
    {transform: T({x: cradle.x + 4, y: cradle.y - 26}, 10), offset: .55, easing: "cubic-bezier(.55,0,1,.45)"},
    {transform: T(cradle, 3), offset: .74, easing: "cubic-bezier(.2,.8,.2,1)"},
    {transform: T({x: cradle.x, y: cradle.y - 7}, -2), offset: .86, easing: "cubic-bezier(.55,0,1,.45)"},
    {transform: T(cradle, 0)}], {duration: 620, fill: "forwards"});
  later(() => sfx.thunk(), 450);
  a.onfinish = () => { arrive();
    later(() => { const b = cap.animate([{transform: T(cradle, 0)}, {transform: T({x: cradle.x + 6, y: cradle.y - 14}, -6), offset: .3}, {transform: T(slot, 0, .35), opacity: .2}],
      {duration: 380, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards"}); sfx.slideOut(.6); b.onfinish = () => { cap.remove(); res(); }; }, 1100); };
});
/* the single ready rim (L2): use only when a decision in Post blocks play */
FB.ready = (el, on) => { let r = el.querySelector(":scope > .ll-readyrim"); if (on && !r) { r = document.createElement("i"); r.className = "ll-readyrim"; r.setAttribute("aria-hidden", "true"); el.appendChild(r); } if (!on && r) r.remove(); };

/* =====================================================================
   4. TOAST SLIPS (§9.12)
   ===================================================================== */
const GLYPH = {
  info: `<svg viewBox="0 0 26 26"><circle cx="13" cy="13" r="11" fill="none" stroke="#2a3f6b" stroke-width="1.8"/><circle cx="13" cy="8" r="1.6" fill="#2a3f6b"/><path d="M13 12 V19 M10.5 19 H15.5" stroke="#2a3f6b" stroke-width="2" stroke-linecap="round"/></svg>`,
  gain: `<svg viewBox="0 0 26 26"><path d="M13 4 L23 21 H3 Z" fill="#2f6b3f"/><path d="M13 9 L18.5 18.5 H7.5 Z" fill="none" stroke="#f3eedf" stroke-width="1" opacity=".6"/></svg>`,
  owe: `<svg viewBox="0 0 26 26"><path d="M13 22 L23 5 H3 Z" fill="#a3271f"/><path d="M13 17 L18.5 7.5 H7.5 Z" fill="none" stroke="#f3eedf" stroke-width="1" opacity=".6"/></svg>`,
  warn: `<svg viewBox="0 0 26 26"><path d="M13 3 L24 22 H2 Z" fill="none" stroke="#a3271f" stroke-width="2" stroke-linejoin="round"/><path d="M13 10 V15.5" stroke="#a3271f" stroke-width="2.4" stroke-linecap="round"/><circle cx="13" cy="18.6" r="1.4" fill="#a3271f"/></svg>`};
function torn() { const pts = ["0 0", "100% 0"]; let x = 100; const bot = []; while (x > 0) { bot.push(`${x.toFixed(1)}% calc(100% - ${(Math.random() * 5).toFixed(1)}px)`); x -= 2 + Math.random() * 3; } bot.push("0 calc(100% - 2px)"); return `polygon(${pts.concat(bot).join(",")})`; }
FB.slip = (o = {}, host) => {
  host = host || $$(".ll-slips").find(h => h.offsetParent) || $(".ll-slips"); if (!host) return null;
  const sev = o.sev || "info", el = document.createElement("div");
  el.className = `ll-slip ll-slip--${sev}`; el.setAttribute("role", sev === "warn" ? "alert" : "status");
  if (o.ink) el.setAttribute("data-ink", o.ink);
  const g = sev === "opp" ? `<span class="ink"></span>` : GLYPH[sev] || GLYPH.info;
  el.innerHTML = `<div class="ll-slip__paper"><span class="ll-slip__g" aria-hidden="true">${g}</span><span class="ll-slip__t">${o.html || esc(o.text || "")}${o.pencil ? `<span class="ll-slip__pencil">${esc(o.pencil)}</span>` : ""}<span class="ll-slip__m">${esc(o.meta || "Entered in the ledger")}</span></span><i class="ll-slip__timer" aria-hidden="true"></i></div>`;
  el.firstElementChild.style.clipPath = torn();
  /* FLIP: the stack shifts down smoothly as the new slip pushes in at the top */
  const kids = $$(":scope > .ll-slip:not(.is-leave)", host), before = kids.map(k => k.getBoundingClientRect().top);
  host.prepend(el);
  if (!FB.reduced) { const {s} = k(); kids.forEach((kd, i) => { const dy = (before[i] - kd.getBoundingClientRect().top) / s; if (dy) kd.animate([{transform: `translateY(${dy}px)`}, {transform: "none"}], {duration: 300, easing: "cubic-bezier(0,0,.2,1)"}); }); }
  restart(el, "is-enter");
  const live = $$(":scope > .ll-slip:not(.is-leave)", host); if (live.length > 3) fold(live[live.length - 1]);
  const words = (el.textContent || "").trim().split(/\s+/).length, ms = 4000 + 60 * words;
  const bar = el.querySelector(".ll-slip__timer");
  const anim = bar.animate([{transform: "scaleX(1)"}, {transform: "scaleX(0)"}], {duration: ms, fill: "forwards"}); el._anim = anim;
  anim.onfinish = () => fold(el);
  el.addEventListener("pointerenter", () => { anim.pause(); el.classList.add("is-held"); });
  el.addEventListener("pointerleave", () => { anim.play(); el.classList.remove("is-held"); });
  const play = () => sev === "opp" ? sfx.room(() => sfx.slide(.5)) : sfx.slide(.5);
  play();
  FB.ledger({d: o.date || "Q1 · R2", x: o.ledger || el.querySelector(".ll-slip__t").firstChild.textContent || o.text, a: o.amount != null ? fmtF(o.amount, true) : "", cls: o.amount > 0 ? "up" : o.amount < 0 ? "dn" : ""});
  return el;
};
function fold(el) { if (el.classList.contains("is-leave")) return; if (el._anim) el._anim.cancel(); el.classList.add("is-leave"); later(() => el.remove(), 240); }
FB.slips = {clear: host => $$(".ll-slip", host || document).forEach(fold)};

/* =====================================================================
   5. WARNINGS: gauge, alarm bell, warn line, rim flash, shake
   ===================================================================== */
FB.gaugeSVG = (o = {}) => { const thr = o.threshold || 25, A = v => (-120 + v / 100 * 240) * Math.PI / 180, P = (v, r) => [100 + Math.sin(A(v)) * r, 100 - Math.cos(A(v)) * r];
  const arc = (v0, v1, r) => { const [x0, y0] = P(v0, r), [x1, y1] = P(v1, r); return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 ${v1 - v0 > 75 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`; };
  /* bronze bezel (§4.6: a static instrument, so matte, no specular), a recessed paper dial, the hatched MARGIN band with its word
     enamelled into the bezel above it, engraved ticks, a blued-steel needle on a brass boss, and a domed glass over all */
  let ticks = ""; for (let v = 0; v <= 100; v += 2.5) { const maj = v % 25 === 0, mid = v % 5 === 0; const [a, b] = P(v, 76), [c, d] = P(v, maj ? 63 : mid ? 69 : 72.5);
    ticks += `<path d="M${a.toFixed(1)} ${b.toFixed(1)} L${c.toFixed(1)} ${d.toFixed(1)}" stroke="#2b2a26" stroke-width="${maj ? 2.2 : mid ? 1.1 : .6}" stroke-linecap="${maj ? "butt" : "round"}"/>`; }
  let nums = ""; [0, 25, 50, 75, 100].forEach(v => { const [x, y] = P(v, 49); nums += `<text x="${x.toFixed(1)}" y="${(y + 5.5).toFixed(1)}" text-anchor="middle" font-family="Special Elite" font-size="16" fill="${v < thr ? "#8e1f17" : "#2b2a26"}">${v}</text>`; });
  const scr = (x, y) => `<g transform="translate(${x} ${y})"><circle r="4.6" fill="url(#gs${uid})" stroke="#2a1c08" stroke-width=".6"/><path d="M-3.4 0 H3.4" stroke="#2a1c08" stroke-width="1.1"/></g>`;
  ++uid;
  return `<svg viewBox="0 0 200 200" aria-hidden="true"><defs>
    <pattern id="gh${uid}" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="#e6c3b5"/><path d="M0 0 V5" stroke="#a3271f" stroke-width="2.4"/></pattern>
    <radialGradient id="gf${uid}" cx=".42" cy=".34" r=".7"><stop offset="0" stop-color="#fbf6e6"/><stop offset=".72" stop-color="#efe6cf"/><stop offset=".93" stop-color="#ddd0ad"/><stop offset="1" stop-color="#b9a675"/></radialGradient>
    <linearGradient id="gb${uid}" x1=".15" y1="0" x2=".85" y2="1"><stop offset="0" stop-color="#a08a58"/><stop offset=".35" stop-color="#7a6436"/><stop offset=".7" stop-color="#5a4521"/><stop offset="1" stop-color="#33240c"/></linearGradient>
    <linearGradient id="gi${uid}" x1=".85" y1="1" x2=".15" y2="0"><stop offset="0" stop-color="#a08a58"/><stop offset=".55" stop-color="#5e4a24"/><stop offset="1" stop-color="#2e2009"/></linearGradient>
    <radialGradient id="gs${uid}" cx=".4" cy=".35"><stop offset="0" stop-color="#9c8a62"/><stop offset=".75" stop-color="#4a3a1a"/></radialGradient>
    <radialGradient id="gn${uid}" cx=".36" cy=".3"><stop offset="0" stop-color="#f6e7b4"/><stop offset=".45" stop-color="#c9a24c"/><stop offset="1" stop-color="#6e5020"/></radialGradient>
    <linearGradient id="gg${uid}" x1="0" y1="0" x2=".6" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".3"/><stop offset=".45" stop-color="#fff" stop-opacity=".04"/><stop offset=".46" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <filter id="gd${uid}" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="1.6"/></filter></defs>
    <circle cx="100" cy="102" r="99" fill="#000" opacity=".45" filter="url(#gd${uid})"/>
    <circle cx="100" cy="100" r="99" fill="url(#gb${uid})" stroke="#140d05" stroke-width="1.5"/>
    <circle cx="100" cy="100" r="93.5" fill="none" stroke="rgba(255,236,190,.22)" stroke-width=".8"/>
    <circle cx="100" cy="100" r="86" fill="url(#gi${uid})"/>
    <path d="${arc(-2, thr + 2.5, 92.5)}" fill="none" stroke="#7c2219" stroke-width="12.5" stroke-linecap="butt"/>
    <path id="gt${uid}" d="${arc(-2, thr + 2.5, 92.5)}" fill="none"/>
    <text font-family="Special Elite" font-size="16" letter-spacing="2" fill="#f4e6cc" dominant-baseline="central"><textPath href="#gt${uid}" startOffset="50%" text-anchor="middle">MARGIN</textPath></text>
    ${scr(100, 7.5)}${scr(100, 192.5)}${scr(192.5, 100)}
    <circle cx="100" cy="100" r="83.5" fill="url(#gf${uid})"/>
    <circle cx="100" cy="100" r="83.5" fill="none" stroke="rgba(60,40,10,.45)" stroke-width="3" filter="url(#gd${uid})"/>
    <circle cx="100" cy="100" r="58" fill="none" stroke="rgba(43,42,38,.18)" stroke-width=".6"/>
    <g class="ll-gauge__band"><path d="${arc(0, thr, 72.5)}" fill="none" stroke="url(#gh${uid})" stroke-width="9"/><path d="${arc(0, thr, 76.5)}" fill="none" stroke="#8e1f17" stroke-width="1"/></g>
    <path d="${arc(0, 100, 76.5)}" fill="none" stroke="#2b2a26" stroke-width=".8"/>
    ${ticks}${nums}
    <text x="100" y="160" text-anchor="middle" font-family="Special Elite" font-size="16" letter-spacing="1.6" fill="#4a463d">EQUITY %</text>
    <circle class="ll-gauge__lamp" cx="100" cy="136" r="5.5" fill="#d0402f" stroke="#5e0f0a" stroke-width="1" style="filter:drop-shadow(0 0 5px #ff5a3c)"/>
    <g class="ll-gauge__needle"><path d="M101.6 101 L100 30 L98.4 101 L97 118 Q100 121 103 118 Z" fill="#000" opacity=".22" transform="translate(1.6 2.4)"/>
      <path d="M101.6 101 L100 30 L98.4 101 L97 118 Q100 121 103 118 Z" fill="#121a24"/><path d="M100 31 L100.5 99" stroke="rgba(150,180,225,.28)" stroke-width=".5"/>
      <circle cx="100" cy="100" r="9.5" fill="url(#gn${uid})" stroke="#2a1c08" stroke-width="1.2"/><circle cx="100" cy="100" r="3" fill="#3d2b0e"/><circle cx="99" cy="99" r="1.1" fill="#f6e7b4" opacity=".8"/></g>
    <circle cx="100" cy="100" r="83.5" fill="url(#gg${uid})" pointer-events="none"/>
    <path d="M38 72 A66 66 0 0 1 112 35" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="2.2" stroke-linecap="round" opacity=".55"/></svg>`; };
FB.gauge = (el, pct, o = {}) => { if (!el.querySelector("svg")) el.innerHTML = FB.gaugeSVG(o); el.dataset.threshold = o.threshold || el.dataset.threshold || 25;
  const n = el.querySelector(".ll-gauge__needle"), was = el.classList.contains("is-danger"), thr = +el.dataset.threshold;
  n.style.transform = `rotate(${(-120 + clamp(pct, 0, 100) / 100 * 240).toFixed(1)}deg)`; const d = pct < thr; el.classList.toggle("is-danger", d);
  el.setAttribute("aria-label", `Margin equity ${Math.round(pct)} percent, call at ${thr}`); return d && !was; };
FB.alarmSVG = () => `<svg viewBox="0 0 96 96" aria-hidden="true"><defs><radialGradient id="ad${++uid}" cx=".38" cy=".3"><stop offset="0" stop-color="#fae7a8"/><stop offset=".45" stop-color="#c9a24c"/><stop offset="1" stop-color="#5c4316"/></radialGradient>
  <linearGradient id="aw${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5a3f2a"/><stop offset="1" stop-color="#2a1d13"/></linearGradient></defs>
  <ellipse cx="48" cy="93" rx="40" ry="3.2" fill="#000" opacity=".35"/>
  <path d="M8 92 L12 80 H84 L88 92 Z" fill="url(#aw${uid})" stroke="#120c07" stroke-width="1"/><path d="M13 81 H83" stroke="rgba(255,220,170,.22)"/>
  <rect x="26" y="76.5" width="44" height="5" rx="1.2" fill="#b08d3c" stroke="#2a1c08" stroke-width=".8"/><path d="M27 77.4 H69" stroke="#f6e7b4" stroke-width=".7" opacity=".8"/>
  <g fill="#8d6a26" stroke="#2a1c08" stroke-width=".5"><circle cx="30.5" cy="79" r="1.7"/><circle cx="65.5" cy="79" r="1.7"/></g><path d="M29.2 79 H31.8 M64.2 79 H66.8" stroke="#2a1c08" stroke-width=".6"/>
  <path d="M48 30 V77" stroke="#3d2b0e" stroke-width="5"/><path d="M48 30 V77" stroke="#b08d3c" stroke-width="2.6"/><path d="M47.3 31 V76" stroke="#f6e7b4" stroke-width=".7" opacity=".7"/>
  <rect x="44" y="60" width="8" height="4" rx="1" fill="#c9a24c" stroke="#2a1c08" stroke-width=".7"/>
  <g class="ll-alarm__dome"><path d="M14 58 Q14 18 48 14 Q82 18 82 58 Z" fill="url(#ad${uid})" stroke="#2a1c08" stroke-width="1.5"/><path d="M14 58 H82" stroke="#2a1c08" stroke-width="3"/>
  <path d="M24 46 Q26 26 44 22" fill="none" stroke="rgba(255,250,225,.75)" stroke-width="3" stroke-linecap="round"/><circle cx="48" cy="13" r="4" fill="#c9a24c" stroke="#2a1c08"/></g>
  <g class="ll-alarm__striker"><path d="M78 74 L66 52" stroke="#2a1c08" stroke-width="4" stroke-linecap="round"/><path d="M78 74 L66 52" stroke="#c9a24c" stroke-width="2" stroke-linecap="round"/><circle cx="65" cy="50" r="4.5" fill="#8a2a1f" stroke="#2a1c08"/></g></svg>`;
FB.mountAlarm = el => { if (!el.querySelector("svg")) el.innerHTML = FB.alarmSVG(); return el; };
FB.alarm = (bell, o = {}) => { FB.mountAlarm(bell); sfx.alarm(); const dome = bell.querySelector(".ll-alarm__dome"), st = bell.querySelector(".ll-alarm__striker");
  if (o.flash) FB.rimflash(o.flash);
  if (FB.reduced) { if (!o.flash) FB.rimflash(bell); return; }
  [0, 500].forEach(d => later(() => { st.animate([{transform: "rotate(0)"}, {transform: "rotate(-16deg)", offset: .25}, {transform: "rotate(4deg)", offset: .45}, {transform: "rotate(0)"}], {duration: 360, easing: "cubic-bezier(.2,.8,.2,1)"});
    dome.animate([{transform: "rotate(0)"}, {transform: "rotate(2.5deg)", offset: .2}, {transform: "rotate(-1.8deg)", offset: .45}, {transform: "rotate(.8deg)", offset: .7}, {transform: "rotate(0)"}], {duration: 420}); }, d)); };
FB.rimflash = el => { if (getComputedStyle(el).position === "static") el.style.position = "relative"; const f = document.createElement("i"); f.className = "ll-rimflash--fb"; f.setAttribute("aria-hidden", "true"); el.appendChild(f); later(() => f.remove(), 1050); };
FB.warnline = el => { const p = el.querySelector("svg.u path"); if (p) { const L = 620; el.style.setProperty("--len", L); } restart(el, "is-in"); };
/* §2.5: shake the thing that was hit; reduced motion → 2-pulse red rim flash */
FB.shake = (el, tier = "small", o = {}) => {
  if (!el) return;
  if (FB.reduced) { FB.rimflash(el); return; }
  const T = {small: {a: 5, b: 0, r: 0, d: 300}, medium: {a: 4, b: 2, r: 0, d: 300}, large: {a: 8, b: 1.5, r: 1, d: 500}}[tier] || {a: 5, b: 0, r: 0, d: 300};
  const kf = [], n = 7; for (let i = 0; i <= n; i++) { const f = i === n ? 0 : Math.pow(1 - i / n, 1.6), s = i % 2 ? -1 : 1;
    kf.push({translate: `${(T.a * f * s).toFixed(2)}px ${(T.b * f * (i % 3 === 1 ? -1 : 1)).toFixed(2)}px`, rotate: `${(T.r * f * s).toFixed(2)}deg`}); }
  el.animate(kf, {duration: T.d, easing: "linear"});
  if (tier === "large" && o.hud) o.hud.animate([{translate: "0 0"}, {translate: "2px -1px"}, {translate: "-2px 1px"}, {translate: "1px 0"}, {translate: "0 0"}], {duration: 260});
  if (tier === "small") sfx.denied();
};

/* =====================================================================
   6. MONEY IN MOTION (§2.6, GAME_UX §5)
   ===================================================================== */
function hypo(R, r, d, rot, steps = 540) { const q = (R - r) / r; let s = ""; const turns = 10; for (let i = 0; i <= steps; i++) { const t = i / steps * Math.PI * 2 * turns;
  const x = (R - r) * Math.cos(t) + d * Math.cos(q * t), y = (R - r) * Math.sin(t) - d * Math.sin(q * t); const c = Math.cos(rot), sn = Math.sin(rot);
  s += (i ? "L" : "M") + (x * c - y * sn).toFixed(3) + " " + (x * sn + y * c).toFixed(3); } return s; }
FB.rosette = (cx, cy, rad, color, layers = 3) => { let g = `<g transform="translate(${cx} ${cy}) scale(${rad / 1.6})" fill="none" stroke="${color}" stroke-width="${(.5 * 1.6 / rad).toFixed(3)}">`;
  for (let i = 0; i < layers; i++) g += `<path d="${hypo(1, .3, .62 + i * .1, i * .21)}" opacity="${.9 - i * .18}"/>`; return g + "</g>"; };
const NOTE = {10: {p: "#e9dcbf", i: "#6b4a2b", w: "TIEN"}, 100: {p: "#dfe5cc", i: "#2f6b3f", w: "HONDERD"}, 1000: {p: "#dcdde6", i: "#2a3f6b", w: "DUIZEND"}};
const noteCache = {};
FB.banknoteSVG = (denom = 100) => { if (noteCache[denom]) return noteCache[denom]; const N = NOTE[denom] || NOTE[100], id = "bn" + denom;
  const lab = String(denom);   /* period notes print the bare figure: "1000", never "1.000" */
  const s = `<svg viewBox="0 0 192 96" aria-hidden="true"><defs><pattern id="${id}l" width="3" height="3" patternUnits="userSpaceOnUse"><path d="M0 3 L3 0" stroke="${N.i}" stroke-width=".35" opacity=".35"/></pattern>
    <clipPath id="${id}o"><ellipse cx="142" cy="48" rx="26" ry="30"/></clipPath></defs>
    <rect x="0" y="0" width="192" height="96" rx="3" fill="${N.p}"/><rect x="0" y="0" width="192" height="96" fill="url(#${id}l)"/>
    <rect x="4" y="4" width="184" height="88" rx="2" fill="none" stroke="${N.i}" stroke-width="1.6"/><rect x="7.5" y="7.5" width="177" height="81" fill="none" stroke="${N.i}" stroke-width=".5"/>
    ${FB.rosette(46, 48, 30, N.i)}
    <circle cx="46" cy="48" r="13" fill="${N.p}" stroke="${N.i}" stroke-width=".8"/><text x="46" y="${denom >= 1000 ? 52.5 : 54}" text-anchor="middle" font-size="${denom >= 1000 ? 9.6 : 15}" fill="${N.i}">${lab}</text>
    <ellipse cx="142" cy="48" rx="26" ry="30" fill="${N.p}" stroke="${N.i}" stroke-width="1.1"/>
    <g clip-path="url(#${id}o)" stroke="${N.i}" fill="none" stroke-width=".7"><path d="M116 62 Q142 58 168 62 M116 66 Q142 62 168 66 M116 70 Q142 66 168 70" opacity=".7"/>
      ${Array.from({length: 15}, (_, k) => `M116 ${(20 + k * 2.4).toFixed(1)} H168`).join(" ").replace(/^/, '<path stroke-width=".35" opacity=".45" d="') + '"/>'}
      <path d="M124 58 Q142 61.5 160 58 L155.5 64.5 Q142 66.5 128.5 64.5 Z" fill="${N.i}" opacity=".9"/><path d="M142 58.5 V23.5" stroke-width="1"/>
      <path d="M143.2 25.5 Q157.5 40 143.2 55.5 Z" fill="${N.p}" stroke-width=".8"/><path d="M144.5 31 Q150.5 40 144.5 50 M146 35.5 Q149 40 146 45" stroke-width=".4"/>
      <path d="M140.8 28 L129 55.5 H140.8 Z" fill="${N.p}" stroke-width=".8"/><path d="M138.5 36 L133 52" stroke-width=".4"/><path d="M142 23.5 l8 2 l-8 2" fill="${N.i}" stroke-width=".4"/></g>
    <text x="96" y="16" text-anchor="middle" font-size="8" letter-spacing="1.1" fill="${N.i}">BANK VAN PORTHAVEN</text>
    <text x="96" y="85" text-anchor="middle" font-size="7.5" letter-spacing="${denom >= 1000 ? .8 : 1.6}" fill="${N.i}">${N.w} GULDEN</text>
    <path d="M76 26 H116 M76 72 H116" stroke="${N.i}" stroke-width=".5" stroke-dasharray="1 1"/>
    <text x="13" y="87" font-size="${denom >= 1000 ? 9.5 : 11}" fill="${N.i}">ƒ${lab}</text><text x="179" y="87" text-anchor="end" font-size="${denom >= 1000 ? 9.5 : 11}" fill="${N.i}">ƒ${lab}</text>
    <text x="96" y="52" text-anchor="middle" font-size="26" fill="${N.i}" opacity=".9">ƒ</text>
    <text x="96" y="68" text-anchor="middle" font-family="Special Elite" font-size="6.5" letter-spacing=".4" fill="#a3271f" opacity=".92">A ${String(denom * 7 + 104729).slice(-6)}</text></svg>`;
  return noteCache[denom] = s; };
FB.notes = (from, to, o = {}) => new Promise(res => {
  const amt = Math.abs(o.amount || 100), n = o.count || clamp(Math.round(Math.log10(amt / 40 + 1) * 3.2), 1, 9), denom = o.denom || (amt >= 3000 ? 1000 : amt >= 150 ? 100 : 10);
  if (FB.reduced) { res(); return; }
  const a = FB.toStage(from), b = FB.toStage(to); let done = 0;
  for (let i = 0; i < n; i++) {
    const el = document.createElement("div"); el.className = "ll-banknote"; el.innerHTML = FB.banknoteSVG(denom); FB.fx.appendChild(el);
    const mx = (a.x + b.x) / 2 + rnd(-120, 120), my = Math.min(a.y, b.y) - rnd(70, 170), r0 = rnd(-30, 30), r1 = rnd(-20, 20), dl = Math.min(i * 40, 300);
    const tr = (x, y, r, s, sx = 1) => `translate(${(x - 48).toFixed(1)}px,${(y - 24).toFixed(1)}px) rotate(${r.toFixed(1)}deg) scale(${(s * sx).toFixed(3)},${s.toFixed(3)})`;
    const an = el.animate([
      {transform: tr(a.x, a.y, r0, .5), opacity: 0},
      {transform: tr((a.x * 3 + mx) / 4, (a.y * 3 + my) / 4, r0 + 40, .85, .35), opacity: 1, offset: .2},
      {transform: tr(mx, my, (r0 + r1) / 2 + 120, 1, -.6), offset: .5},
      {transform: tr((mx + b.x * 2) / 3, (my + b.y * 2) / 3, r1 + 220, .8, .9), offset: .78},
      {transform: tr(b.x, b.y, r1 + 360, .4), opacity: .1}], {duration: 520 + i * 18, delay: dl, easing: "cubic-bezier(.35,.1,.3,1)", fill: "both"});
    an.onfinish = () => { el.remove(); if (o.tick) sfx.paper(.4); if (++done === n) res(); };
  }
});
FB.delta = (at, v, o = {}) => {
  const p = FB.toStage(at), plus = o.plus != null ? o.plus : typeof v === "number" ? v >= 0 : !/^[−-]/.test(v);
  const el = document.createElement("div"); el.className = `ll-delta ${plus ? "up" : "dn"}${o.onPaper ? " on-paper" : ""}${o.text ? " is-text" : ""}`;
  el.innerHTML = `${esc(typeof v === "number" ? fmtF(v, true) : v)}<i>${plus ? "▲" : "▼"}</i>`; el.setAttribute("role", "img");
  el.style.left = (p.x + (o.dx || 0)) + "px"; el.style.top = (p.y - 6 + (o.dy || 0)) + "px"; FB.fx.appendChild(el);
  const kf = FB.reduced ? [{opacity: 0}, {opacity: 1, offset: .08}, {opacity: 1, offset: .82}, {opacity: 0}]
    : o.dir === "down"   /* a till slip printing out of the cash window, below a top-of-screen plate */
    ? [{transform: "translate(-50%,-50%) translateY(-30px)", clipPath: "inset(0 0 100% 0)", opacity: 1}, {transform: "translate(-50%,-50%) translateY(0)", clipPath: "inset(0 0 0 0)", opacity: 1, offset: .14, easing: "cubic-bezier(.34,1.32,.64,1)"},
       {transform: "translate(-50%,-50%) translateY(16px)", clipPath: "inset(0 0 0 0)", opacity: 1, offset: .8}, {transform: "translate(-50%,-50%) translateY(26px)", clipPath: "inset(0 0 0 0)", opacity: 0}]
    : [{transform: "translate(-50%,-50%) translateY(6px) scale(.8)", opacity: 0}, {transform: "translate(-50%,-50%) translateY(-14px) scale(1.06)", opacity: 1, offset: .1, easing: "cubic-bezier(.34,1.32,.64,1)"},
       {transform: "translate(-50%,-50%) translateY(-22px) scale(1)", opacity: 1, offset: .2}, {transform: "translate(-50%,-50%) translateY(-48px)", opacity: 1, offset: .78}, {transform: "translate(-50%,-50%) translateY(-62px)", opacity: 0}];
  el.animate(kf, {duration: 1900, easing: "linear", fill: "both"}).onfinish = () => el.remove();
  return el;
};
/* till wheels: 300–600 ms however big the change, ticks throttled to 25/s */
const wStr = (v, o = {}) => (v < 0 ? "−" : "") + (o.prefix != null ? o.prefix : "ƒ") + Math.abs(Math.round(v)).toLocaleString("en-GB");
const shape = s => s.replace(/\d/g, "0");
function wBuild(el, s) { el.innerHTML = [...s].map(ch => /\d/.test(ch) ? `<span class="w" aria-hidden="true"><span style="transform:translateY(-${ch}em)">${"0123456789".split("").map(d => `<i>${d}</i>`).join("")}</span></span>` : `<span class="s" aria-hidden="true">${esc(ch)}</span>`).join("") + `<span class="sr" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">${esc(s)}</span>`; }
FB.roll = (el, value, o = {}) => {
  const old = el._v != null ? el._v : +(el.dataset.value || 0), oS = wStr(old, o), nS = wStr(value, o);
  if (!el.querySelector(".w") || shape(el._s || oS) !== shape(nS)) wBuild(el, shape(oS) === shape(nS) ? oS : nS.replace(/\d/g, "0"));
  el._v = value; el._s = nS; el.dataset.value = value; if (!o._run) el._t = value;
  const ch = Math.abs(value - old), dur = FB.reduced ? 0 : Math.round(clamp(300 + Math.log10(ch + 1) * 75, 300, 600));
  const ws = el.querySelectorAll(".w > span"), dg = nS.replace(/\D/g, "");
  ws.forEach(w => w.style.transitionDuration = dur + "ms");
  requestAnimationFrame(() => requestAnimationFrame(() => ws.forEach((w, i) => w.style.transform = `translateY(-${dg[i]}em)`)));
  const sr = el.querySelector(".sr"); if (sr) sr.textContent = nS;
  if (dur && ch) { const n = Math.min(Math.floor(dur / 40), 14); for (let i = 0; i < n; i++) later(() => sfx.wheel(.8), i * 40); }
  return new Promise(r => later(r, dur + 20));
};
/* the full money moment; calls within 250 ms are merged into one roll, one sound, one summed delta */
const pend = new WeakMap();
FB.cash = (wheels, delta, o = {}) => new Promise(res => {
  let p = pend.get(wheels);
  if (p) { p.sum += delta; p.res.push(res); p.n++; return; }
  p = {sum: delta, res: [res], o, n: 1}; pend.set(wheels, p);
  later(() => { pend.delete(wheels); run(wheels, p.sum, p.o, p.n).then(() => p.res.forEach(r => r())); }, o.merge === false ? 0 : 250);
});
/* deltas float beside the figure they changed, never over it (L6) */
const beside = (el, plate) => { const r = FB.toStage(el); if (plate) { const p = FB.toStage(plate); return {x: clamp(r.x, 120, SW() - 120), y: p.bottom + 34}; } return {x: Math.min(r.right + 96, SW() - 120), y: r.y}; };
async function run(wheels, d, o, merged) {
  if (!d) return; const old = wheels._t != null ? wheels._t : wheels._v != null ? wheels._v : +(wheels.dataset.value || 0); wheels._t = old + d; const ro = Object.assign({}, o, {_run: 1});
  const plate = o.plate || wheels.closest(".mk-plate, .ll-plate"), mark = o.mark || (plate && plate.querySelector(".ll-cashmark"));
  const label = (o.label || (d > 0 ? "Received" : "Paid")) + (merged > 1 ? ` (${merged} payments)` : "");
  if (d > 0) {
    sfx.paper(); await FB.notes(o.from || {x: 960, y: 540}, wheels, {amount: d});
    sfx.coins(Math.min(6, 2 + merged)); FB.delta(beside(wheels, plate), d, {dir: plate ? "down" : "up"}); if (mark) restart(mark, "is-up"); mark && mark.classList.remove("is-dn");
    await FB.roll(wheels, wheels._t, ro); sfx.bell(.06);
  } else {
    const share = old > 0 ? -d / old : 1;
    sfx.flutter(); FB.delta(beside(wheels, plate), d, {dir: plate ? "down" : "up"}); if (mark) { mark.classList.remove("is-up"); restart(mark, "is-dn"); }
    const r = FB.roll(wheels, wheels._t, ro);
    if (share > .5) { FB.shake(o.card || plate, "large", {hud: o.hud}); sfx.thud(); later(() => sfx.sting(), 80); if (plate) FB.rimflash(plate); }
    else if (share > .25) { FB.shake(o.card || plate, "medium"); sfx.thud(); }
    await Promise.all([r, FB.notes(wheels, o.to || {x: 960, y: 540}, {amount: -d})]);
  }
  if (o.flag) FB.flag(wheels, d);
  FB.ledger({d: o.date || "Q1 · R2", x: label, a: fmtF(d, true), cls: d > 0 ? "up" : "dn"});
}
/* ledger hook: every slip and every money moment is written somewhere permanent (L9) */
const ledgerFns = []; FB.onLedger = fn => ledgerFns.push(fn); FB.ledger = e => ledgerFns.forEach(f => { try { f(e); } catch (x) {} });

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => FB.init()); else FB.init();
})();

/* =====================================================================
   F2. PRIMARY ACTIONS · window.PA (LL.actions) · from components/primary-actions.html
   ===================================================================== */
(function(){
"use strict";
const PA = window.PA = window.PA || {};
const doc = document, root = doc.documentElement;
const $ = (s, r = doc) => r.querySelector(s), $$ = (s, r = doc) => Array.from(r.querySelectorAll(s));
const later = (f, ms) => setTimeout(f, ms);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rnd = (a, b) => a + Math.random() * (b - a);
const fire = (el, n, d) => el.dispatchEvent(new CustomEvent(n, {bubbles: true, detail: d || {}}));
PA.fmt = n => (n < 0 ? "−" : "") + "ƒ" + Math.abs(Math.round(n)).toLocaleString("en-GB");

/* ---------- motion preference (§2.7) ---------- */
const mq = matchMedia("(prefers-reduced-motion: reduce)");
if (!root.dataset.motion) root.dataset.motion = mq.matches ? "calm" : "full";
mq.addEventListener && mq.addEventListener("change", e => { if (!root.dataset.motionUser) root.dataset.motion = e.matches ? "calm" : "full"; });
const calm = PA.calm = () => root.dataset.motion === "calm";
PA.setMotion = m => { root.dataset.motionUser = "1"; root.dataset.motion = m; };

/* ---------- generated textures: guilloche rosette, felt nap, paper grain ---------- */
const uri = s => `url("data:image/svg+xml,${encodeURIComponent(s)}")`;
function rosette() {
  const S = 400, c = S / 2; let d = "";
  /* hypotrochoid, R = 1, r = 0.27–0.33, d = 0.6–0.9, phase-offset layers (§4.4) */
  [[1, .3, .86, 0, 1], [1, .3, .78, 12, 1], [1, .3, .7, 24, 1], [1, .3, .62, 6, .64], [1, .3, .9, 18, .64]].forEach(([R, r, dd, rot, sc]) => {
    const k = (R - r) / r, max = (R - r) + .9, s = (c - 3) / max * sc, a0 = rot * Math.PI / 180, N = 720, T = Math.PI * 6;
    for (let i = 0; i <= N; i++) { const t = T * i / N, x = (R - r) * Math.cos(t) + dd * Math.cos(k * t), y = (R - r) * Math.sin(t) - dd * Math.sin(k * t);
      const X = c + s * (x * Math.cos(a0) - y * Math.sin(a0)), Y = c + s * (x * Math.sin(a0) + y * Math.cos(a0)); d += (i ? "L" : "M") + X.toFixed(1) + " " + Y.toFixed(1); }
  });
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" width="${S}" height="${S}"><path d="${d}" fill="none" stroke="#2a1c0a" stroke-width=".55"/></svg>`);
}
function band() {
  let d = ""; for (let L = 0; L < 3; L++) { d += "M0 5"; for (let x = 0; x <= 240; x += 2) d += "L" + x + " " + (5 + 3.6 * Math.sin(x / 240 * Math.PI * 12 + L * 2.1)).toFixed(2); }
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 10" width="240" height="10"><path d="${d}" fill="none" stroke="#6b4a2b" stroke-width=".6"/></svg>`);
}
const noise = (col, a, f) => uri(`<svg xmlns="http://www.w3.org/2000/svg" width="220" height="220"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency="${f}" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 ${col[0]} 0 0 0 0 ${col[1]} 0 0 0 0 ${col[2]} 0 0 0 ${a} 0"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>`);
root.style.setProperty("--pa-guil", rosette());
root.style.setProperty("--pa-band", band());
root.style.setProperty("--pa-felt", noise([0, 0, 0], .3, .95));
root.style.setProperty("--pa-grain", noise([.42, .29, .17], .16, .8));

/* ---------- sound (§3): synthesized, starts on first input, throttled, next-room bus ---------- */
const AU = PA.audio = {c: null, muted: false, vol: .8};
try { AU.muted = localStorage.getItem("ll-muted") === "1"; } catch (e) {}
AU.start = () => {
  if (AU.c) { if (AU.c.state === "suspended") AU.c.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
  let c; try { c = LL.audio.context(); } catch (e) { return; }
  AU.c = c; AU.master = c.createGain(); AU.master.gain.value = AU.muted ? 0 : AU.vol; AU.master.connect(c.destination);
  AU.comp = c.createDynamicsCompressor(); AU.comp.threshold.value = -16; AU.comp.ratio.value = 3; AU.comp.connect(AU.master);
  AU.sfx = c.createGain(); AU.sfx.connect(AU.comp);
  const len = c.sampleRate * 2, b = c.createBuffer(1, len, c.sampleRate), dd = b.getChannelData(0);
  for (let i = 0; i < len; i++) dd[i] = Math.random() * 2 - 1; AU.noise = b;
  /* next-room filter (§3.6): lowpass 1.5 kHz, −9 dB, 30 ms later, 40 ms room at 15% wet */
  AU.room = c.createDelay(.1); AU.room.delayTime.value = .03; const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 1500;
  const g = c.createGain(); g.gain.value = .355; AU.room.connect(lp).connect(g).connect(AU.comp);
  const cv = c.createConvolver(), ir = c.createBuffer(2, Math.floor(c.sampleRate * .04), c.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const x = ir.getChannelData(ch); for (let i = 0; i < x.length; i++) x[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / x.length, 2); }
  cv.buffer = ir; const wet = c.createGain(); wet.gain.value = .15 * .355; lp.connect(cv).connect(wet).connect(AU.comp);
};
AU.setMuted = m => { AU.muted = !!m; try { localStorage.setItem("ll-muted", AU.muted ? "1" : "0"); } catch (e) {} if (AU.c) AU.master.gain.setTargetAtTime(AU.muted ? 0 : AU.vol, AU.c.currentTime, .05); fire(doc, "ll-mute", {muted: AU.muted}); };
const ok = () => AU.c && !AU.muted;
let OUT = null;
const T = () => AU.c.currentTime + .003, P = () => rnd(.96, 1.04), G = () => Math.pow(10, rnd(-1.5, 1.5) / 20);
function env(g, t, a, peak, d) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(.0001, t + a + d); }
function nz(t, dur, type, freq, q, peak) { const c = AU.c, s = c.createBufferSource(); s.buffer = AU.noise; s.playbackRate.value = .85 + Math.random() * .3;
  const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; const g = c.createGain(); env(g, t, .002, peak, dur);
  s.connect(f).connect(g).connect(OUT || AU.sfx); s.start(t, Math.random() * 1.5); s.stop(t + dur + .06); return f; }
function tn(t, type, f0, f1, dur, peak, a = .003) { const c = AU.c, o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = c.createGain(); env(g, t, a, peak, dur); o.connect(g).connect(OUT || AU.sfx); o.start(t); o.stop(t + a + dur + .06); return o; }
const V = {
  /* primary brass key: bandpassed 2.5 kHz noise 8 ms + 140→90 Hz body (§3.5) */
  chock() { const t = T(), p = P(), g = G(); nz(t, .008, "bandpass", 2500 * p, 5, .55 * g); tn(t, "sine", 140 * p, 90 * p, .05, .6 * g); nz(t + .002, .035, "lowpass", 650 * p, .7, .28 * g); tn(t + .006, "triangle", 1180 * p, 0, .04, .035 * g); },
  clunk() { const t = T(), p = P(); tn(t, "sine", 200 * p, 62, .16, .62); nz(t, .06, "lowpass", 1300, .8, .45); tn(t + .012, "triangle", 880 * p, 0, .2, .05); tn(t + .012, "sine", 1330 * p, 0, .14, .03); },
  click(v = 1) { const t = T(); nz(t, .016, "bandpass", 3600 + Math.random() * 900, 2.2, .2 * v); tn(t, "triangle", 2300 + Math.random() * 400, 0, .035, .04 * v); },
  tick(v = 1) { const t = T(); nz(t, .011, "bandpass", 2500 + Math.random() * 1600, 3, .14 * v); tn(t, "square", 170 + Math.random() * 60, 0, .01, .016 * v); },
  bell(v = .1) { const t = T() + .002, p = P(); [[1, 1.8], [2.76, .9], [5.4, .4]].forEach(([m, d], i) => tn(t, "sine", 1180 * m * p, 0, d, v / (i + 1))); },
  rattle() { const t0 = T(); for (let k = 0; k < 6; k++) nz(t0 + k * .05 + Math.random() * .02, .03, "bandpass", rnd(1800, 3200), 6, .22); },
  clack(v = 1) { const t = T(); tn(t, "triangle", rnd(700, 1000), 0, .05, .18 * v); nz(t, .03, "bandpass", rnd(1800, 2600), 3, .3 * v); },
  dice() { const t0 = T(); let t = t0, gap = .16; for (let b = 0; b < 4; b++) { tn(t, "triangle", rnd(700, 1000), 0, .05, .18 - b * .03); nz(t, .03, "bandpass", rnd(1800, 2600), 3, .3 - b * .05); t += gap; gap *= .62; } },
  lever() { const t = T(); nz(t, .014, "bandpass", 3000, 2, .22); nz(t + .07, .02, "bandpass", 2200, 2, .28); tn(t + .07, "sine", 240, 90, .09, .32); },
  denied() { const t = T(); [0, .07, .13].forEach(d => { nz(t + d, .02, "bandpass", 1400, 3, .2); tn(t + d, "square", 110, 0, .03, .035); }); },
  stamp() { const t = T(), p = rnd(.92, 1.08); tn(t, "sine", 150 * p, 40, .24, .95); nz(t, .08, "lowpass", 900 * p, .7, .75); nz(t + .003, .03, "bandpass", 2600 * p, 1.4, .28); },
  kiss() { nz(T(), .025, "lowpass", 400, .7, .22); },
  seat() { const t = T(); tn(t, "sine", 300, 0, .015, .2); nz(t, .01, "lowpass", 900, .7, .2); },
  knock() { const t = T(); tn(t, "triangle", 180, 0, .05, .07); nz(t, .02, "lowpass", 600, .7, .06); },
  paper() { const t0 = T(), n = 5 + Math.floor(Math.random() * 3); for (let i = 0; i < n; i++) nz(t0 + i * rnd(.025, .055), rnd(.03, .07), "bandpass", rnd(2200, 5200), rnd(.6, 1.4), rnd(.07, .16)); },
  slide() { const t = T(), f = nz(t, .26, "bandpass", 600, .9, .12); f.frequency.setValueAtTime(500, t); f.frequency.exponentialRampToValueAtTime(2200, t + .24); },
  flutter() { const t0 = T(); for (let i = 0; i < 8; i++) nz(t0 + i * .042, .03, "bandpass", rnd(2600, 3800), 1.6, .13 - i * .008); },
  coins(n = 4) { const t0 = T(); for (let i = 0; i < n; i++) { const t = t0 + i * rnd(.045, .09), f = rnd(2600, 4300); tn(t, "sine", f, 0, rnd(.14, .24), .06); tn(t, "sine", f * 2.76, 0, .09, .025); nz(t, .012, "highpass", 6000, .7, .08); } },
  thud() { const t = T(); tn(t, "sine", 95, 38, .38, 1); nz(t, .12, "lowpass", 420, .7, .8); },
  sting() { const c = AU.c, t = c.currentTime + .06, lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.setValueAtTime(1400, t); lp.frequency.exponentialRampToValueAtTime(380, t + .9); lp.connect(OUT || AU.sfx);
    [[110, 0], [130.81, 0], [164.81, .05]].forEach(([f, d]) => [-6, 6].forEach(ct => { const o = c.createOscillator(); o.type = "sawtooth"; o.frequency.value = f; o.detune.value = ct; const g = c.createGain();
      g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(.05, t + d + .04); g.gain.exponentialRampToValueAtTime(.0001, t + d + 1); o.connect(g).connect(lp); o.start(t + d); o.stop(t + d + 1.05); })); },
  press() { const t = T() + .01; for (let i = 0; i < 6; i++) { tn(t + i * .13, "sine", 95, 48, .11, .34); nz(t + i * .13, .07, "lowpass", 700, .7, .24); nz(t + i * .13 + .05, .05, "bandpass", 1800, 1, .05); } }
};
/* throttles (§3.7): one voice not faster than 35 ms; at most 3 starts per 100 ms */
const last = {}; let recent = [];
const sfx = PA.sfx = {};
Object.keys(V).forEach(k => { sfx[k] = (...a) => { if (!ok()) return; const now = performance.now(); if (now - (last[k] || 0) < 35) return;
  recent = recent.filter(x => now - x < 100); if (recent.length >= 3) return; recent.push(now); last[k] = now; try { V[k](...a); } catch (e) {} }; });
sfx.opp = (name, ...a) => { if (!ok()) return; const prev = OUT; OUT = AU.room; sfx[name] && sfx[name](...a); OUT = prev; };
sfx.cash = (gain) => { if (gain) { sfx.paper(); later(() => sfx.coins(), 90); later(() => sfx.bell(.06), 260); } else sfx.flutter(); };
const first = () => { AU.start(); removeEventListener("pointerdown", first, true); removeEventListener("keydown", first, true); };
addEventListener("pointerdown", first, true); addEventListener("keydown", first, true);

/* ---------- icons (engraved: --engrave strokes with a lit lower edge) ---------- */
const IC = PA.icons = {
  cup: `<svg viewBox="0 0 60 66" class="ll-act__cup"><path d="M8 14 L14 60 Q30 66 46 60 L52 14 Z" fill="url(#pa-lthr)"/><path d="M11 30 Q30 35 49 30 M12 44 Q30 49 48 44" stroke="#d8b862" stroke-width="1" fill="none" stroke-dasharray="2 2" opacity=".8"/><path d="M20 22 l4 4 l-4 4 l-4 -4z M40 22 l4 4 l-4 4 l-4 -4z M30 36 l4 4 l-4 4 l-4 -4z" fill="#d8b862" opacity=".55"/><ellipse cx="30" cy="14" rx="22" ry="7" fill="#6e4224" stroke="#2a160a" stroke-width="1.4"/><ellipse cx="30" cy="14" rx="18" ry="5" fill="url(#pa-cupmouth)"/><path d="M10 15 Q30 22 50 15" stroke="#d8b862" stroke-width=".9" fill="none" stroke-dasharray="2 1.6"/></svg>`,
  drawer: `<svg viewBox="0 0 64 64" fill="none" stroke="#2a1c0a" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"><path d="M22 11 h20 v8 h-20z" fill="rgba(244,241,232,.55)"/><path d="M27.5 15 h9" stroke-width="1.6"/><path d="M10 19 H54 L58 34 H6 Z" fill="rgba(42,28,10,.10)"/><g stroke-width="1.6" fill="rgba(42,28,10,.18)"><circle cx="15" cy="27" r="2.3"/><circle cx="23.5" cy="27" r="2.3"/><circle cx="32" cy="27" r="2.3"/><circle cx="40.5" cy="27" r="2.3"/><circle cx="49" cy="27" r="2.3"/></g><rect x="6" y="34" width="52" height="11" rx="1.2" fill="rgba(42,28,10,.14)"/><g class="ll-act__drawer"><rect x="3" y="45" width="58" height="13" rx="1.5" fill="rgba(255,238,185,.28)"/><path d="M25 51.5 H39" stroke-width="3.2"/></g></svg>`,
  gazette: `<svg viewBox="0 0 64 64" fill="none" stroke="#2a1c0a" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="M10 12 L46 8 L54 14 L54 54 L18 58 L10 52 Z" fill="#efe6cf"/><path d="M46 8 L46 50 L54 54" stroke-width="1.6" fill="rgba(42,28,10,.12)"/><path d="M15 17 L41 14" stroke-width="3.4"/><path d="M15 23 L41 20.5" stroke-width="1"/><g stroke-width="1.2"><path d="M15 28 L27 27 M15 32 L27 31 M15 36 L27 35 M15 40 L27 39 M15 44 L27 43 M15 48 L27 47"/><path d="M30 26.6 L41 25.6 M30 30.6 L41 29.6"/></g><rect x="30" y="33" width="11" height="12" transform="skewY(-5)" fill="rgba(42,28,10,.2)" stroke-width="1.2"/></svg>`,
  deed: `<svg viewBox="0 0 26 26" fill="none" stroke="#2a1c0a" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="M5 3.5h11l4.5 4.5v14.5H5z" fill="rgba(244,241,232,.5)"/><path d="M16 3.5V8h4.5"/><path d="M8 11h9M8 14.5h6.5"/><circle cx="16.5" cy="19" r="2.8" fill="#a3271f" stroke="#5e140e" stroke-width="1"/></svg>`,
  note: `<svg viewBox="0 0 26 26" fill="none" stroke="#2a1c0a" stroke-width="1.7" stroke-linejoin="round"><rect x="2" y="6.5" width="22" height="13" rx="1.4" fill="rgba(47,107,63,.22)"/><circle cx="13" cy="13" r="3.4"/><path d="M5.3 9.5v7M20.7 9.5v7" stroke-linecap="round"/></svg>`,
  raise: `<svg viewBox="0 0 26 26" fill="none" stroke="#2a1c0a" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><ellipse cx="10" cy="19.5" rx="6.5" ry="2.4" fill="rgba(244,241,232,.4)"/><path d="M3.5 19.5v-3.2c0 1.3 2.9 2.4 6.5 2.4s6.5-1.1 6.5-2.4v3.2"/><ellipse cx="10" cy="13.2" rx="6.5" ry="2.4" fill="rgba(244,241,232,.4)"/><path d="M20.5 15V4M16.6 7.8 20.5 4l3.9 3.8"/></svg>`,
  /* keycap legends, drawn so they never fall back to a system font (§8.1 don't) */
  ret: `<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M13 3v5.6a1.4 1.4 0 0 1-1.4 1.4H3.6"/><path d="M6.6 6.9 3.4 10l3.2 3.1"/></svg>`,
  down: `<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.5v10.5"/><path d="M4.2 9.4 8 13.2l3.8-3.8"/></svg>`
};
const SCREWS = `<i class="ll-act__screw s1" aria-hidden="true"></i><i class="ll-act__screw s2" aria-hidden="true"></i><i class="ll-act__screw s3" aria-hidden="true"></i><i class="ll-act__screw s4" aria-hidden="true"></i>`;
PA.screws = SCREWS;

/* ---------- build: socket + wall + key layers around the author's content ---------- */
const ST = new WeakMap(); const st = el => { let s = ST.get(el); if (!s) ST.set(el, s = {}); return s; };
function prepKc(kc) { if (kc.querySelector(".ll-keycap__t")) return; const t = doc.createElement("span"); t.className = "ll-keycap__t"; while (kc.firstChild) t.appendChild(kc.firstChild); kc.appendChild(t);
  kc.insertAdjacentHTML("beforeend", `<span class="ll-act__dots" aria-hidden="true"><i></i><i></i><i></i></span>`); kc.setAttribute("aria-hidden", "true"); }
PA.build = function (el) {
  if (el._pa) return el; el._pa = 1;
  const big = el.classList.contains("ll-act--xl") || el.classList.contains("ll-act--lg") || el.classList.contains("ll-act--door");
  const body = doc.createElement("span"); body.className = "ll-act__body";
  while (el.firstChild) body.appendChild(el.firstChild);
  el.insertAdjacentHTML("afterbegin", `<span class="ll-act__shade" aria-hidden="true"></span><span class="ll-act__well" aria-hidden="true"></span><span class="ll-act__wall" aria-hidden="true"></span>`);
  const key = doc.createElement("span"); key.className = "ll-act__key";
  key.innerHTML = `<span class="ll-act__glow" aria-hidden="true"></span><span class="ll-act__face" aria-hidden="true"><i class="ll-act__hi"></i><i class="ll-act__dn"></i><i class="ll-act__polish"></i><i class="ll-act__reed"></i><i class="ll-act__guil"></i><i class="ll-act__sweep"></i></span><span class="ll-act__hair" aria-hidden="true"></span>${big ? SCREWS : ""}`;
  key.appendChild(body); el.appendChild(key);
  $$(".ll-keycap", body).forEach(prepKc);
  if (!$(".ll-keycap", body)) { body.insertAdjacentHTML("beforeend", `<kbd class="ll-keycap ll-keycap--slot"></kbd>`); prepKc($(".ll-keycap", body)); }
  if (el.tagName === "BUTTON" && !el.getAttribute("type")) el.type = "button";
  wire(el); return el;
};
PA.enhance = (r = doc) => { $$(".ll-act", r).forEach(PA.build); return r; };

/* ---------- the press cycle (§2.3, L3) ---------- */
let navT = 0; addEventListener("keydown", e => { if (/^(Tab|Arrow|Home|End|PageUp|PageDown)/.test(e.key)) navT = performance.now(); }, true);
const isOff = el => el.getAttribute("aria-disabled") === "true";
const isQuiet = el => el.getAttribute("aria-busy") === "true" || el.dataset.guard === "1" || el.classList.contains("is-seated");
function inside(el, e) { const r = $(".ll-act__key", el).getBoundingClientRect(), m = 8; return e.clientX >= r.left - m && e.clientX <= r.right + m && e.clientY >= r.top - m && e.clientY <= r.bottom + m; }
function down(el, src) {
  const s = st(el); s.armed = true; s.src = src; s.t0 = performance.now(); clearTimeout(s.upT);
  el.classList.remove("is-up", "is-off"); el.classList.add("is-down");
  const snd = el.dataset.sound || (el.classList.contains("ll-act--sec") ? "click" : el.classList.contains("ll-act--door") ? "clunk" : "chock");
  if (snd !== "none" && sfx[snd]) sfx[snd]();
  fire(el, "ll-press", {src});
}
function up(el, commit, hold = 0) {
  const s = st(el); if (!s.armed) return; s.armed = false;
  const rel = () => { el.classList.remove("is-down", "is-off"); el.classList.add("is-up"); s.upT = later(() => { el.classList.remove("is-up"); if (el.dataset.freeze) el.classList.add(...el.dataset.freeze.split(" ")); }, 240); };
  hold ? later(rel, hold) : rel();
  if (commit) { s.last = performance.now(); if (el.dataset.money) later(() => sfx.bell(.08), Math.max(0, 90 - (performance.now() - s.t0))); fire(el, "ll-commit", {src: s.src}); }
  else fire(el, "ll-cancel", {src: s.src});
}
PA.press = el => { if (!el || st(el).armed) return false; if (isOff(el)) { PA.refuse(el); return false; } if (isQuiet(el)) return false; down(el, "key"); return true; };
PA.release = (el, commit = true) => up(el, commit);
PA.refuse = el => {
  sfx.denied(); const k = $(".ll-act__key", el);
  if (calm()) { el.classList.remove("is-alarm"); void el.offsetWidth; el.classList.add("is-alarm"); later(() => el.classList.remove("is-alarm"), 1000); }
  else k.animate([{translate: "0 0"}, {translate: "-5px 0"}, {translate: "4px 0"}, {translate: "-3px 0"}, {translate: "2px 0"}, {translate: "-1px 0"}, {translate: "0 0"}], {duration: 300, easing: "ease-out"});
  Tag.show(el, true); fire(el, "ll-refused");
};
PA.guard = (el, ms = 350) => { el.dataset.guard = "1"; clearTimeout(st(el).gT); st(el).gT = later(() => { delete el.dataset.guard; }, ms); };
function wire(el) {
  const s = st(el);
  el.addEventListener("pointerdown", e => {
    if (e.button !== 0 || s.armed || s.dragging) return;
    if (isOff(el)) { PA.refuse(el); return; } if (isQuiet(el)) return;
    try { el.setPointerCapture(e.pointerId); } catch (x) {} s.pid = e.pointerId; down(el, "pointer");
  });
  el.addEventListener("pointermove", e => { if (!s.armed || s.src !== "pointer" || e.pointerId !== s.pid) return; const i = inside(el, e); el.classList.toggle("is-off", !i); el.classList.toggle("is-down", i); });
  el.addEventListener("pointerup", e => { if (s.armed && s.src === "pointer" && e.pointerId === s.pid) up(el, inside(el, e)); });
  el.addEventListener("pointercancel", () => { if (s.armed && s.src === "pointer") up(el, false); });
  el.addEventListener("keydown", e => {
    const k = e.key, lever = k === "ArrowDown" && el.classList.contains("ll-act--lever");
    if (k === " " || k === "Enter" || lever) { e.preventDefault(); e.stopPropagation(); if (e.repeat || s.armed) return;
      if (isOff(el)) { PA.refuse(el); return; } if (isQuiet(el)) return;
      down(el, k === "Enter" ? "enter" : "key"); s.keyName = k; if (k === "Enter") up(el, true, 90); }
    else if (k === "Escape" && s.armed) { e.preventDefault(); e.stopPropagation(); up(el, false); }
  });
  el.addEventListener("keyup", e => { if (s.armed && s.src === "key" && e.key === s.keyName) { e.preventDefault(); up(el, true); } });
  el.addEventListener("blur", () => { if (s.armed && s.src === "key") up(el, false); Tag.hide(); });
  /* focus that the player moved (Tab, arrows) ticks and opens the tag. Focus the game moved (a card arriving,
     the turn passing back) is silent and tagless: the document already shows its before → after. */
  el.addEventListener("focus", () => { if (el.matches(":focus-visible") && performance.now() - navT < 700) { Tag.show(el, true); } /* kit v2: the core plays the focus tick */ });
  el.addEventListener("click", e => { e.preventDefault();
    /* assistive tech "click" with no pointer or key: run the full cycle once */
    if (e.detail === 0 && !s.armed && performance.now() - (s.last || 0) > 400 && performance.now() - (s.t0 || 0) > 400) { if (isOff(el)) { PA.refuse(el); return; } if (isQuiet(el)) return; down(el, "at"); up(el, true, 90); } });
}

/* ---------- state helpers ---------- */
PA.ready = (el, on = true) => { if (on) { const sc = el.closest("[data-focal]") || doc; $$(".ll-act.is-ready", sc).forEach(x => { if (x !== el && (x.closest("[data-focal]") || doc) === sc) x.classList.remove("is-ready"); }); } el.classList.toggle("is-ready", !!on); };
PA.disable = (el, why) => { el.setAttribute("aria-disabled", "true"); if (why) el.dataset.why = why; el.classList.remove("is-ready"); };
PA.enable = el => { el.removeAttribute("aria-disabled"); delete el.dataset.why; };
/* fit: a label that would cross the hairline steps its size down 1 px at a time (never scale(): it blurs the engraving) */
PA.fit = function (el) {
  const lab = $(".ll-act__label", el), body = $(".ll-act__body", el), key = $(".ll-act__key", el); if (!lab || !body || !key) return;
  lab.style.fontSize = ""; const cs = getComputedStyle(key), room = key.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  let fs = parseFloat(getComputedStyle(lab).fontSize), n = 0; const floor = Math.max(16, Math.round(fs * .8)); /* never below the face's legibility floor: shorten the verb instead */
  while (body.scrollWidth > room + .5 && fs > floor && n++ < 16) { fs -= 1; lab.style.fontSize = fs + "px"; }
};
PA.busy = function (el, {verb} = {}) {
  el.setAttribute("aria-busy", "true"); el.classList.remove("is-ready"); const s = st(el), lab = $(".ll-act__label", el), tm = [];
  const w0 = el.style.width, fixed = el.classList.contains("ll-act--xl"); if (!fixed) el.style.width = el.offsetWidth + "px"; /* the plate never changes size while it waits */
  tm.push(later(() => { el.classList.add("is-dots"); PA.fit(el); }, 300));
  if (verb && lab) tm.push(later(() => { s.prev = lab.textContent; lab.textContent = verb; PA.fit(el); }, 1000));
  tm.push(later(() => fire(el, "ll-busy-long"), 10000));
  return function done() { tm.forEach(clearTimeout); if (!fixed) el.style.width = w0; el.removeAttribute("aria-busy"); el.classList.remove("is-dots"); if (s.prev != null && lab) { lab.textContent = s.prev; s.prev = null; } if (lab) lab.style.fontSize = ""; };
};

/* ---------- the primary action (§10.1) ---------- */
const PH = PA.PHASES = {
  roll:    {icon: "cup", label: "Roll", key: "Space", ready: true, aria: "Roll the dice (Space)", tag: "Roll the dice", body: "Press and hold to rattle the cup; let go to throw."},
  throw:   {icon: "cup", label: "Roll", key: "Space", busy: true, aria: "Throwing the dice"},
  moving:  {icon: "cup", label: "Moving", sub: "Token walking", seated: true, aria: "Your token is walking", tag: "Moving", body: "Your token is walking."},
  end:     {icon: "drawer", label: "End Turn", key: "Space", aria: "End your turn (Space)", tag: "End your turn", body: "Closes the till and inks every pencil change."},
  gazette: {icon: "gazette", eyebrow: "Read the", label: "Gazette", key: "Space", ready: true, aria: "Read the Gazette (Space)", tag: "The quarter has closed", body: "The Gazette has the quarter's news and your returns."},
  waiting: {icon: "lamp", label: "Waiting", sub: "Vell is rolling", bronze: true, disabled: "Not your turn: Vell is rolling. Your desk stays open: the Book, the Bourse and Post all work.", aria: "Waiting: Vell is rolling"},
  lost:    {icon: "lamp", label: "Waiting", sub: "Line lost · 2:00", bronze: true, lost: true, disabled: "Vell lost the line. Their seat is held for 2:00, then a clerk sits in.", aria: "Waiting: Vell lost the line"}
};
function iconHTML(d) {
  if (d.icon === "lamp") return `<span class="ll-act__icon ll-act__icon--lamp"><span class="ll-pa-lamp${d.lost ? " is-lost" : ""}" style="--ink:${d.lost ? "#ffb347" : (d.ink || "#2a3f6b")}"></span></span>`;
  return `<span class="ll-act__icon ll-act__icon--${d.icon}">${IC[d.icon]}</span>`;
}
function leverHTML() { return `<span class="ll-lever" aria-hidden="true"><span class="ll-lever__bracket"></span><span class="ll-lever__catch"></span><span class="ll-lever__arm"><span class="ll-lever__knob"></span></span><span class="ll-lever__boss"></span></span>`; }
function leverTo(el, deg, ms = 0, ease = "linear", frames) {
  const arm = $(".ll-lever__arm", el); if (!arm) return; const s = st(el), from = s.lev || 0; s.lev = deg;
  if (s.levAnim) s.levAnim.cancel();
  arm.style.transform = `rotate(${deg}deg)`;
  if (calm() || !ms) return;
  s.levAnim = arm.animate(frames || [{transform: `rotate(${from}deg)`}, {transform: `rotate(${deg}deg)`}], {duration: ms, easing: ease});
}
PA.lever = leverTo;
PA.primary = function (el, phase, o = {}) {
  PA.build(el); const s = st(el), d = Object.assign({}, PH[phase], o), prev = s.phase; s.phase = phase; s.opts = Object.assign(s.opts || {}, o);
  if (!$(".ll-lever", el)) { el.insertAdjacentHTML("beforeend", leverHTML()); wireLever(el); }
  el.dataset.phase = phase;
  const body = $(".ll-act__body", el);
  const kc = d.key ? `<kbd class="ll-keycap">${d.key}</kbd>` : "";
  const html = `${iconHTML(d)}<span class="ll-act__word">${d.eyebrow ? `<span class="ll-act__eyerow"><span class="ll-act__eyebrow">${d.eyebrow}</span>${kc}</span><span class="ll-act__label">${d.label}</span>` : `<span class="ll-act__label">${d.label}</span>${kc}`}${d.sub ? `<span class="ll-act__sub">${d.sub}</span>` : ""}</span>`;
  const meaning = prev && (PH[prev] || {}).label !== d.label;
  const swap = () => { body.getAnimations().forEach(a => a.cancel()); body.innerHTML = html; $$(".ll-keycap", body).forEach(prepKc); if (!$(".ll-keycap", body)) { body.insertAdjacentHTML("beforeend", `<kbd class="ll-keycap ll-keycap--slot"></kbd>`); prepKc($(".ll-keycap", body)); } PA.fit(el); if (Tag.current() === el) Tag.refresh(); };
  /* the swap runs on a timer, not on the fade's onfinish, so a throttled or hidden page can never strand a stale label */
  clearTimeout(s.swapT);
  if (meaning && !calm() && !o.instant) { body.animate([{opacity: 1}, {opacity: 0}], {duration: 90, easing: "ease-in", fill: "forwards"});
    s.swapT = later(() => { swap(); body.animate([{opacity: 0, transform: "translateY(5px)"}, {opacity: 1, transform: "none"}], {duration: 200, easing: "cubic-bezier(0,0,.2,1)"}); }, 90); }
  else swap();
  el.classList.toggle("ll-act--bronze", !!d.bronze);
  el.classList.toggle("is-seated", !!d.seated);
  el.classList.remove("is-dots", "is-shaking");
  if (d.busy) el.setAttribute("aria-busy", "true"); else el.removeAttribute("aria-busy");
  if (d.disabled || o.why) PA.disable(el, o.why || d.disabled); else PA.enable(el);
  if (d.disabled && d.who) el.dataset.why = d.disabled;
  el.setAttribute("aria-label", d.aria || d.label);
  el.dataset.tag = d.tag || d.label; if (d.body) el.dataset.tagBody = d.body; else delete el.dataset.tagBody;
  if (d.seated) el.dataset.why = d.body || "";
  PA.ready(el, !!d.ready && o.ready !== false && !d.disabled);
  if (meaning) PA.guard(el, 350);
  if (Tag.current() === el) Tag.refresh(); /* an open tag never describes the phase that just ended */
  if (!s.wired) { s.wired = 1; wirePrimary(el); }
  return el;
};
function rattleStop(el) { const s = st(el); clearInterval(s.rat); clearTimeout(s.auto); el.classList.remove("is-shaking"); }
function wirePrimary(el) {
  const s = st(el);
  el.addEventListener("ll-press", () => {
    if (s.phase === "roll") { el.classList.add("is-shaking"); sfx.rattle(); clearInterval(s.rat); s.rat = setInterval(() => sfx.rattle(), 290);
      leverTo(el, 22, 150, "cubic-bezier(.2,.8,.2,1)", [{transform: `rotate(0deg)`}, {transform: "rotate(-4deg)", offset: .2}, {transform: "rotate(22deg)"}]);
      clearTimeout(s.auto); s.auto = later(() => { if (s.armed) up(el, true); }, 1500); }
    else if (s.phase === "end") leverTo(el, 22, 140, "cubic-bezier(.2,.8,.2,1)", [{transform: `rotate(0deg)`}, {transform: "rotate(-4deg)", offset: .2}, {transform: "rotate(22deg)"}]);
  });
  el.addEventListener("ll-cancel", () => { rattleStop(el); leverTo(el, 0, 220, "cubic-bezier(.34,1.32,.64,1)"); });
  el.addEventListener("ll-commit", () => {
    const ph = s.phase; rattleStop(el); leverTo(el, 0, 240, "cubic-bezier(.34,1.32,.64,1)");
    if (ph === "roll") { const o = s.opts || {}; const ab = o.dice ? o.dice() : [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
      PA.primary(el, "throw"); sfx.dice && later(() => {}, 0);
      (o.tray ? PA.throwDice(o.tray, ab[0], ab[1]) : new Promise(r => { sfx.dice(); later(r, 500); })).then(() => { if (o.onRoll) o.onRoll(ab[0], ab[1]); else later(() => s.phase === "throw" && PA.primary(el, "roll", {ready: !!(s.opts || {}).ready}), 300); }); }
    else if (ph === "end") { sfx.lever(); later(() => sfx.bell(.06), 120); el.classList.add("is-paid"); later(() => el.classList.remove("is-paid"), 380); }
    else if (ph === "gazette") { later(() => sfx.press(), 80); }
  });
}
/* the pull-lever gesture: drag the knob; past the catch it throws on release (§6.3: 5 px threshold) */
function wireLever(el) {
  if (!el.classList.contains("ll-act--lever")) return;
  const knob = $(".ll-lever__knob", el), s = st(el); const MAX = 58, CATCH = MAX * .75;
  knob.addEventListener("pointerdown", e => {
    if (e.button !== 0) return; e.stopPropagation(); e.preventDefault();
    if (isOff(el)) { PA.refuse(el); return; } if (isQuiet(el) || s.armed) return;
    try { knob.setPointerCapture(e.pointerId); } catch (x) {} s.dragging = {y0: e.clientY, x0: e.clientX, moved: false, caught: false, pid: e.pointerId}; el.classList.add("is-dragging");
  });
  knob.addEventListener("pointermove", e => {
    const g = s.dragging; if (!g || e.pointerId !== g.pid) return;
    const sc = el.getBoundingClientRect().width / el.offsetWidth || 1, dy = (e.clientY - g.y0) / sc, dx = (e.clientX - g.x0) / sc;
    if (!g.moved && Math.hypot(dx, dy) < 5) return;
    if (!g.moved) { g.moved = true; sfx.kiss(); el.classList.add("is-shaking"); sfx.rattle(); clearInterval(s.rat); s.rat = setInterval(() => sfx.rattle(), 290); }
    const deg = clamp(dy * .62, -4, MAX); leverTo(el, deg);
    if (!g.caught && deg >= CATCH) { g.caught = true; sfx.click(1.3); el.classList.add("is-down"); } else if (g.caught && deg < CATCH - 6) { g.caught = false; sfx.tick(.6); el.classList.remove("is-down"); }
  });
  const end = (e, cancel) => {
    const g = s.dragging; if (!g) return; s.dragging = null; el.classList.remove("is-dragging");
    if (!g.moved && !cancel) { down(el, "pointer"); up(el, true, 90); return; }
    if (g.caught && !cancel) { sfx.chock(); s.armed = true; s.src = "lever"; s.t0 = performance.now(); up(el, true); }
    else { el.classList.remove("is-down"); rattleStop(el); leverTo(el, 0, 260, "cubic-bezier(.34,1.32,.64,1)"); sfx.tick(.4); }
  };
  knob.addEventListener("pointerup", e => end(e, false)); knob.addEventListener("pointercancel", e => end(e, true));
}

/* ---------- online roll clock (§10.1): invisible until the last 30 s ---------- */
PA.clock = function (el, {seconds = 90, show = 30, startAt, onExpire} = {}) {
  const key = $(".ll-act__key", el); let svg = $(".ll-act__clock", el);
  if (!svg) { svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("class", "ll-act__clock"); svg.setAttribute("aria-hidden", "true");
    svg.innerHTML = `<path class="trk" pathLength="100"/><path class="arc" pathLength="100" stroke-dasharray="100 100"/>`; el.appendChild(svg); }
  const W = key.offsetWidth + 16, H = key.offsetHeight + 16, r = parseFloat(getComputedStyle(key).borderRadius) + 7;
  svg.setAttribute("width", W); svg.setAttribute("height", H); svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  /* a rounded-rect path that starts at twelve o'clock and runs clockwise, so the arc drains like a clock face */
  const x0 = 2, y0 = 2, w = W - 4, h = H - 4, ring = `M${x0 + w / 2} ${y0}H${x0 + w - r}A${r} ${r} 0 0 1 ${x0 + w} ${y0 + r}V${y0 + h - r}A${r} ${r} 0 0 1 ${x0 + w - r} ${y0 + h}H${x0 + r}A${r} ${r} 0 0 1 ${x0} ${y0 + h - r}V${y0 + r}A${r} ${r} 0 0 1 ${x0 + r} ${y0}Z`;
  $$("path", svg).forEach(x => x.setAttribute("d", ring));
  const arc = $(".arc", svg), end = performance.now() + (startAt != null ? startAt : seconds) * 1000; let raf, lastS = null, stopped = false;
  const loop = () => { if (stopped) return; const rem = (end - performance.now()) / 1000;
    if (rem <= show) { el.classList.add("is-clock"); arc.setAttribute("stroke-dasharray", `${clamp(rem / show, 0, 1) * 100} 100`); }
    el.classList.toggle("is-hurry", rem <= 5 && rem > 0);
    if (rem <= 5 && rem > 0) { const sec = Math.ceil(rem); if (sec !== lastS) { lastS = sec; sfx.tick(.9); } }
    if (rem <= 0) { el.classList.remove("is-clock", "is-hurry"); stopped = true; onExpire && onExpire(); return; }
    raf = requestAnimationFrame(loop); };
  loop();
  return {stop() { stopped = true; cancelAnimationFrame(raf); el.classList.remove("is-clock", "is-hurry"); }, get remaining() { return Math.max(0, (end - performance.now()) / 1000); }};
};

/* ---------- dice (§10.4) ---------- */
const PIPS = {1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8]};
const face = (die, n) => $$("i", die).forEach((p, i) => p.classList.toggle("on", PIPS[n].includes(i)));
PA.throwDice = function (tray, a, b) {
  return new Promise(res => {
    const felt = $(".ll-pa-tray__felt", tray); $$(".ll-pa-die,.ll-pa-die__sh", felt).forEach(x => x.remove());
    if (!$(".ll-act__screw", tray)) tray.insertAdjacentHTML("beforeend", SCREWS.replace(/ll-act__screw/g, "ll-act__screw"));
    tray.classList.add("is-on");
    const W = felt.clientWidth, H = felt.clientHeight, dur = calm() ? 0 : 860, vals = [a, b];
    const fin = [[W * .36 + rnd(-10, 10), H * .3 + rnd(-8, 8)], [W * .6 + rnd(-10, 10), H * .42 + rnd(-8, 8)]];
    vals.forEach((v, i) => {
      const sh = doc.createElement("span"); sh.className = "ll-pa-die__sh"; felt.appendChild(sh);
      const d = doc.createElement("span"); d.className = "ll-pa-die" + (i ? " red" : ""); d.innerHTML = "<i></i>".repeat(9); felt.appendChild(d); face(d, v);
      const [fx, fy] = fin[i], r1 = rnd(-12, 12);
      if (!dur) { d.style.transform = `translate(${fx}px,${fy}px) rotate(${r1}deg)`; sh.style.transform = `translate(${fx + 3}px,${fy + 5}px)`; return; }
      const sx = -40 + i * 14, sy = H * .78, r0 = rnd(380, 620) * (i ? -1 : 1), N = 26, fr = [], fs = [];
      const h = t => t < .3 ? 1 - Math.pow(t / .3, 2) : t < .6 ? .35 * 4 * ((t - .3) / .3) * (1 - (t - .3) / .3) : t < .78 ? .14 * 4 * ((t - .6) / .18) * (1 - (t - .6) / .18) : t < .92 ? .04 * 4 * ((t - .78) / .14) * (1 - (t - .78) / .14) : 0;
      for (let k = 0; k <= N; k++) { const t = k / N, e = 1 - Math.pow(1 - t, 2.2), z = h(t), x = sx + (fx - sx) * e, y = sy + (fy - sy) * e - z * 26, rot = r0 + (r1 - r0) * (1 - Math.pow(1 - t, 3)), sc = 1 + z * .42;
        fr.push({transform: `translate(${x}px,${y}px) rotate(${rot}deg) scale(${sc})`, offset: t}); fs.push({transform: `translate(${x + 3 + z * 16}px,${sy + (fy - sy) * e + 5 + z * 10}px) scale(${1 + z * .3})`, opacity: .9 - z * .5, offset: t}); }
      d.animate(fr, {duration: dur, easing: "linear", fill: "forwards"}); sh.animate(fs, {duration: dur, easing: "linear", fill: "forwards"});
      const flick = setInterval(() => face(d, 1 + Math.floor(Math.random() * 6)), 70); later(() => { clearInterval(flick); face(d, v); }, dur * .74);
    });
    if (dur) { [.3, .6, .78].forEach((o, i) => later(() => sfx.clack(1 - i * .25), dur * o)); later(() => sfx.clack(.4), dur * .92); }
    else { sfx.clack(); later(() => sfx.clack(.6), 70); }
    later(() => { if (a === b) sfx.bell(.1); res(); }, dur + 40);
  });
};
PA.hideTray = tray => tray.classList.remove("is-on");
PA.slip = function (host, a, b, {x = 0, y = 0} = {}) {
  const s = doc.createElement("div"); s.className = "ll-pa-slip"; s.style.left = x + "px"; s.style.top = y + "px";
  s.innerHTML = `${a} + ${b} =<b>${a + b}</b><span class="ll-pa-ink${a === b ? " ll-pa-ink--round" : ""}" style="--tilt:${a === b ? -12 : -9}deg">${a === b ? "Doubles" : "Rolled"}</span>`;
  host.appendChild(s); if (!calm()) s.animate([{opacity: 0, transform: "translateY(14px) rotate(-2deg)"}, {opacity: 1, transform: "rotate(-2deg)"}], {duration: 300, easing: "cubic-bezier(0,0,.2,1)"});
  const ink = $(".ll-pa-ink", s); if (!calm()) ink.animate([{transform: `rotate(-9deg) scale(1.6)`, opacity: 0}, {transform: "rotate(-9deg) scale(1)", opacity: .9}], {duration: 90, delay: 220, easing: "cubic-bezier(.55,0,1,.45)", fill: "backwards"});
  later(() => sfx.stamp(), calm() ? 0 : 220); return s;
};

/* ---------- success marks (§9.7, §9.4) ---------- */
const sheetOf = el => el.closest("[data-stage]") || el.closest(".sheet") || doc.body;
const scaleOf = host => host.getBoundingClientRect().width / host.offsetWidth || 1;
function rel(el, host) { const s = scaleOf(host), h = host.getBoundingClientRect(), r = el.getBoundingClientRect(); return {x: (r.left - h.left) / s, y: (r.top - h.top) / s, w: r.width / s, h: r.height / s}; }
PA.rel = rel;
PA.flag = function (target, delta) {
  const host = sheetOf(target), r = rel(target, host), f = doc.createElement("div"); f.className = "ll-pa-flag";
  f.style.left = (r.x + r.w / 2 - 75) + "px"; f.style.top = (r.y - 58 + 6) + "px";
  f.innerHTML = `<span class="ll-pa-flag__p"><span class="ll-pa-flag__card ${delta < 0 ? "out" : ""}">${delta < 0 ? "−" : "+"}${PA.fmt(Math.abs(delta))}</span><span class="ll-pa-flag__stem"></span></span>`;
  host.appendChild(f); const p = $(".ll-pa-flag__p", f);
  if (calm()) { p.style.transform = "translate(-50%,0)"; later(() => f.remove(), 1600); return f; }
  p.animate([{transform: "translate(-50%,100%)"}, {transform: "translate(-50%,0)"}], {duration: 200, easing: "cubic-bezier(.34,1.32,.64,1)", fill: "forwards"});
  later(() => { p.animate([{transform: "translate(-50%,0)"}, {transform: "translate(-50%,100%)"}], {duration: 220, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards"}).onfinish = () => f.remove(); }, 1400);
  return f;
};
PA.seal = function (docEl, {word = "PAID", sub = "", ring = "PORTHAVEN · BUREAU OF DEEDS · ", color = "#2f6b3f", x = 0, y = 0, size = 156, sound = true} = {}) {
  const s = doc.createElement("div"), tilt = (-4 + Math.random() * 7).toFixed(1), id = "sp" + Math.random().toString(36).slice(2, 7);
  s.className = "ll-pa-seal"; s.style.cssText = `left:${x}px; top:${y}px; width:${size}px; height:${size}px; --c:${color}; --tilt:${tilt}deg`;
  s.innerHTML = `<svg viewBox="0 0 160 160" aria-hidden="true"><defs><path id="${id}" d="M80 80 m-58 0 a58 58 0 1 1 116 0 a58 58 0 1 1 -116 0"/></defs><circle cx="80" cy="80" r="74" fill="none" stroke="currentColor" stroke-width="4"/><circle cx="80" cy="80" r="67" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="80" cy="80" r="44" fill="none" stroke="currentColor" stroke-width="1.6"/><text font-size="12.5" letter-spacing="2.4"><textPath href="#${id}">${ring}${ring}</textPath></text><text x="80" y="88" text-anchor="middle" font-size="27" letter-spacing="2">${word}</text><text x="80" y="108" text-anchor="middle" font-size="11" letter-spacing="1.5">${sub}</text></svg>`;
  docEl.appendChild(s); s.setAttribute("role", "img"); s.setAttribute("aria-label", word + " " + sub);
  if (!calm()) s.animate([{transform: `rotate(${tilt}deg) scale(1.55)`, opacity: 0}, {transform: `rotate(${tilt}deg) scale(1)`, opacity: .88, offset: .3}, {transform: `rotate(${tilt}deg) scale(1)`, opacity: .88}], {duration: 300, easing: "cubic-bezier(.55,0,1,.45)"});
  else s.animate([{opacity: 0}, {opacity: .88}], {duration: 80});
  if (sound) later(() => sfx.stamp(), calm() ? 0 : 90); return s;
};
PA.countTo = function (el, from, to, {fmt = PA.fmt} = {}) {
  const dur = calm() ? 0 : clamp(300 + Math.log10(Math.abs(to - from) + 1) * 70, 300, 600), t0 = performance.now(); let lastTick = 0, lastTxt = fmt(from);
  return new Promise(res => { let fin = false; const end = () => { if (fin) return; fin = true; el.textContent = fmt(to); res(); };
    const step = () => { if (fin) return; const t = dur ? clamp((performance.now() - t0) / dur, 0, 1) : 1, e = 1 - Math.pow(1 - t, 3), v = from + (to - from) * e, txt = fmt(v);
    if (txt !== lastTxt) { lastTxt = txt; el.textContent = txt; const n = performance.now(); if (n - lastTick > 40) { lastTick = n; sfx.tick(.3); } }
    if (t < 1) requestAnimationFrame(step); else end(); };
    later(end, dur + 120); /* frames can stall (a hidden or throttled window); the figure and the turn never do */
    step(); });
};
PA.floatNum = function (near, delta) {
  const host = sheetOf(near), r = rel(near, host), f = doc.createElement("div"); f.className = "floatnum " + (delta < 0 ? "out" : "in");
  f.textContent = (delta < 0 ? "−" : "+") + PA.fmt(Math.abs(delta)) + (delta < 0 ? " ▼" : " ▲"); f.style.left = (r.x + r.w + 18) + "px"; f.style.top = (r.y + r.h / 2 - 20) + "px"; host.appendChild(f);
  f.animate(calm() ? [{opacity: 1}, {opacity: 1, offset: .85}, {opacity: 0}] : [{transform: "translateY(0) scale(.8)", opacity: 0}, {transform: "translateY(-10px) scale(1.04)", opacity: 1, offset: .12}, {transform: "translateY(-46px)", opacity: 1, offset: .8}, {transform: "translateY(-60px)", opacity: 0}], {duration: 1700, easing: "ease-out", fill: "forwards"}).onfinish = () => f.remove();
};
PA.shake = function (el, tier = "large") {
  if (tier === "hud") { if (!calm()) el.animate([{translate: "0 0"}, {translate: "2px 0"}, {translate: "-2px 0"}, {translate: "1px 0"}, {translate: "0 0"}], {duration: 400, easing: "ease-out"}); return; }
  if (calm()) { el.animate([{boxShadow: "0 0 0 4px #a3271f"}, {boxShadow: "0 0 0 4px transparent", offset: .25}, {boxShadow: "0 0 0 4px #a3271f", offset: .5}, {boxShadow: "0 0 0 4px transparent"}], {duration: 1000, easing: "steps(1)"}); return; }
  const A = tier === "large" ? 8 : 4, R = tier === "large" ? 1 : 0, Y = tier === "large" ? 1 : 2, n = 7, fr = [];
  for (let i = 0; i <= n; i++) { const k = Math.pow(1 - i / n, 2), sg = i % 2 ? -1 : 1; fr.push({translate: `${(i === n ? 0 : sg * A * k).toFixed(1)}px ${(i === n ? 0 : -sg * Y * k).toFixed(1)}px`, rotate: `${(i === n ? 0 : sg * R * k).toFixed(2)}deg`}); }
  el.animate(fr, {duration: tier === "large" ? 500 : 300, easing: "ease-out"});
};

/* ---------- the manila tag: reason, preview, shortcut (minimal §9.6) ---------- */
/* kit v2: PA.tag is the shared hang tag (LL.tag); hover dwell, warm window and Esc are handled there */
const Tag = PA.tag = LL.tagAdaptor();
})();

/* =====================================================================
   F3. SECONDARY & ICON BUTTONS, DOORS, CHIPS, LINKS · window.LL2 (LL.buttons) · from components/secondary-buttons.html
   ===================================================================== */
(() => {
"use strict";
const LL2 = window.LL2 = window.LL2 || {};
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const now = () => performance.now();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rnd = (a, b) => a + Math.random() * (b - a);
const SVGNS = "http://www.w3.org/2000/svg";

/* ---------- reduced motion ---------- */
const root = document.documentElement, mq = matchMedia("(prefers-reduced-motion: reduce)");
const syncCalm = () => { if (!root.dataset.motion) root.classList.toggle("ll-rm", mq.matches); };
mq.addEventListener ? mq.addEventListener("change", syncCalm) : mq.addListener(syncCalm); syncCalm();
LL2.calm = () => root.classList.contains("ll-rm");
LL2.setCalm = (on) => { root.dataset.motion = on ? "calm" : "full"; root.classList.toggle("ll-rm", !!on); document.dispatchEvent(new CustomEvent("ll-calm", {detail: {calm: !!on}})); };

/* ---------- sound: synthesised, starts on the first input ---------- */
const A = LL2.audio = {c: null, muted: false, volume: .8};
try { A.muted = localStorage.getItem("ll-muted") === "1"; } catch (e) {}
let BUS = null, OFF = 0, starts = [];
const last = {};
function ir(c, dur) { const n = Math.floor(c.sampleRate * dur), b = c.createBuffer(2, n, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.4); } return b; }
A.start = () => {
  if (A.c) { if (A.c.state === "suspended") A.c.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
  let c; try { c = LL.audio.context(); } catch (e) { return; }
  A.c = c; A.master = c.createGain(); A.master.gain.value = A.muted ? 0 : A.volume; A.master.connect(c.destination);
  A.comp = c.createDynamicsCompressor(); A.comp.threshold.value = -14; A.comp.ratio.value = 3; A.comp.connect(A.master);
  A.dry = c.createGain(); A.dry.connect(A.comp);
  /* the next-room bus: lowpass 1.5 kHz, −9 dB, a 40 ms room at 15% wet (§3.6) */
  const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 1500;
  const att = c.createGain(); att.gain.value = .355; const conv = c.createConvolver(); conv.buffer = ir(c, .04);
  const wet = c.createGain(); wet.gain.value = .15; const dr = c.createGain(); dr.gain.value = .85;
  lp.connect(att); att.connect(dr).connect(A.comp); att.connect(conv).connect(wet).connect(A.comp); A.room = lp;
  const len = c.sampleRate * 2, b = c.createBuffer(1, len, c.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1; A.noise = b;
};
A.setMuted = (m) => {
  A.muted = !!m; try { localStorage.setItem("ll-muted", A.muted ? "1" : "0"); } catch (e) {}
  if (A.c) A.master.gain.setTargetAtTime(A.muted ? 0 : A.volume, A.c.currentTime, .04);
  $$('[data-ll="mute"]').forEach(b => { b.setAttribute("aria-pressed", String(A.muted)); b.setAttribute("aria-label", A.muted ? "Sound is off: turn it on" : "Sound is on: mute it"); });
  document.dispatchEvent(new CustomEvent("ll-mute", {detail: {muted: A.muted}}));
};
const ok = () => A.c && !A.muted && A.noise;
function env(g, t, a, peak, d) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(.0001, t + a + d); }
function nz(t, dur, type, freq, q, peak) { const c = A.c, s = c.createBufferSource(); s.buffer = A.noise; s.playbackRate.value = .85 + Math.random() * .3;
  const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; const g = c.createGain(); env(g, t, .002, peak, dur);
  s.connect(f).connect(g).connect(BUS || A.dry); s.start(t, Math.random() * 1.5); s.stop(t + dur + .06); return f; }
function tn(t, type, f0, f1, dur, peak, a = .003) { const c = A.c, o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t);
  if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur); const g = c.createGain(); env(g, t, a, peak, dur);
  o.connect(g).connect(BUS || A.dry); o.start(t); o.stop(t + a + dur + .06); return o; }
/* anti-fatigue variation (pitch ±4%, gain ±1.5 dB), a 35 ms repeat floor per voice, at most 3 starts per 100 ms (§3.7) */
function gate(name, gap = 35) { if (!ok()) return null; const n = now(); if (n - (last[name] || 0) < gap) return null;
  starts = starts.filter(x => n - x < 100); if (starts.length >= 3) return null; starts.push(n); last[name] = n;
  return {t: A.c.currentTime + .003 + OFF, p: rnd(.96, 1.04), v: rnd(.84, 1.19)}; }
const S = LL2.sfx = {
  click(vol = 1) { const k = gate("click"); if (!k) return; const {t, p, v} = k; nz(t, .016, "bandpass", (3600 + Math.random() * 900) * p, 2.2, .2 * vol * v); tn(t, "triangle", (2300 + Math.random() * 400) * p, 0, .035, .04 * vol * v); },
  tick(vol = 1) { const k = gate("tick"); if (!k) return; const {t, v} = k; nz(t, .011, "bandpass", 2500 + Math.random() * 1600, 3, .14 * vol * v); tn(t, "square", 170 + Math.random() * 60, 0, .01, .016 * vol * v); },
  clunk() { const k = gate("clunk"); if (!k) return; const {t, p, v} = k; tn(t, "sine", 200 * p, 62, .16, .62 * v); nz(t, .06, "lowpass", 1300, .8, .45 * v); tn(t + .012, "triangle", 880 * p, 0, .2, .05 * v); tn(t + .012, "sine", 1330 * p, 0, .14, .03 * v); },
  chock() { const k = gate("chock"); if (!k) return; const {t, p, v} = k; nz(t, .008, "bandpass", 2500 * p, 5, .5 * v); tn(t, "sine", 140 * p, 90, .04, .7 * v); nz(t, .03, "lowpass", 900, .7, .3 * v); },
  denied() { const k = gate("denied", 120); if (!k) return; const {t, v} = k; [0, .07, .13].forEach(d => { nz(t + d, .02, "bandpass", 1400, 3, .2 * v); tn(t + d, "square", 110, 0, .03, .035 * v); }); },
  paper(vol = 1) { const k = gate("paper"); if (!k) return; const {t, v} = k, n = 4 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) nz(t + i * rnd(.022, .05), rnd(.03, .06), "bandpass", rnd(2200, 5200), rnd(.6, 1.4), rnd(.06, .14) * vol * v); nz(t, .24, "highpass", 3200, .5, .035 * vol); },
  slide(vol = 1) { const k = gate("slide"); if (!k) return; const {t, v} = k, f = nz(t, .26, "bandpass", 600, .9, .12 * vol * v); f.frequency.setValueAtTime(500, t); f.frequency.exponentialRampToValueAtTime(2200, t + .24); },
  slideOut(vol = 1) { const k = gate("slideOut"); if (!k) return; const {t, v} = k, f = nz(t, .22, "bandpass", 2000, .9, .11 * vol * v); f.frequency.setValueAtTime(2200, t); f.frequency.exponentialRampToValueAtTime(480, t + .2); },
  drawer() { const k = gate("drawer"); if (!k) return; const {t, v} = k, c = A.c, s = c.createBufferSource(); s.buffer = A.noise;
    const f = c.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 800; const g = c.createGain(); env(g, t, .02, .34 * v, .2);
    const w = c.createGain(); w.gain.value = .6; const lfo = c.createOscillator(); lfo.frequency.value = 18; const lg = c.createGain(); lg.gain.value = .4;
    lfo.connect(lg).connect(w.gain); s.connect(f).connect(g).connect(w).connect(BUS || A.dry); s.start(t, Math.random()); s.stop(t + .3); lfo.start(t); lfo.stop(t + .3);
    tn(t + .22, "sine", 120, 70, .08, .42 * v); nz(t + .22, .03, "lowpass", 900, .8, .22 * v); },
  clip() { const k = gate("clip"); if (!k) return; const {t, p, v} = k; nz(t, .006, "highpass", 2200, .7, .35 * v); tn(t, "sine", 1100 * p, 0, .02, .07 * v); nz(t + .02, .006, "highpass", 3000, .7, .2 * v); },
  tube() { const k = gate("tube", 200); if (!k) return; const {t, v} = k, f = nz(t, .36, "bandpass", 300, 1.1, .2 * v); f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(2000, t + .35);
    tn(t + .36, "sine", 150, 80, .06, .55 * v); nz(t + .36, .04, "lowpass", 700, .8, .3 * v); [.46, .53].forEach(d => tn(t + d, "triangle", 3000, 0, .015, .05 * v)); },
  knock() { const k = gate("knock", 80); if (!k) return; const {t, v} = k; tn(t, "triangle", 180, 120, .05, .063 * v); nz(t, .02, "lowpass", 600, .8, .05 * v); },
  bell(vol = .08) { const k = gate("bell", 60); if (!k) return; const {t, p} = k; [[1, 1.8], [2.76, .9], [5.4, .4]].forEach(([m, d], i) => tn(t, "sine", 1180 * m * p, 0, d, vol / (i + 1))); },
  thud(vol = 1) { const k = gate("thud"); if (!k) return; const {t, v} = k; tn(t, "sine", 95, 38, .38, vol * v); nz(t, .12, "lowpass", 420, .7, .8 * vol * v); },
  lever() { const k = gate("lever"); if (!k) return; const {t, v} = k; nz(t, .014, "bandpass", 3000, 2, .22 * v); nz(t + .07, .02, "bandpass", 2200, 2, .28 * v); tn(t + .07, "sine", 240, 90, .09, .32 * v); },
  dial() { const k = gate("dial"); if (!k) return; const {t, v} = k; nz(t, .012, "bandpass", 4200, 3, .18 * v); tn(t, "sine", 1800, 0, .02, .04 * v); },
  rattle() { const k = gate("rattle", 90); if (!k) return; const {t} = k; for (let i = 0; i < 6; i++) nz(t + i * .05 + Math.random() * .02, .03, "bandpass", rnd(1800, 3200), 6, .24); },
  dice() { const k = gate("dice", 200); if (!k) return; let {t} = k; t += .02; let gap = .16; for (let b = 0; b < 4; b++) { tn(t, "triangle", rnd(700, 1000), 0, .05, .18 - b * .03); nz(t, .03, "bandpass", rnd(1800, 2600), 3, .3 - b * .05); t += gap; gap *= .62; } },
  room(fn) { if (!ok()) return; const pb = BUS, po = OFF; BUS = A.room; OFF = .03; try { typeof fn === "function" ? fn() : S[fn] && S[fn](); } finally { BUS = pb; OFF = po; } }
};
addEventListener("pointerdown", A.start, true); addEventListener("keydown", A.start, true);

/* ---------- the manila tag (§9.6) ---------- */
const TG = {el: null, str: null, owner: null, warmUntil: 0, timer: 0, hideT: 0, pinT: 0};
const stageOf = el => el.closest("[data-ll-stage]") || document.body;
const scaleOf = st => st === document.body ? 1 : (st.getBoundingClientRect().width / st.offsetWidth) || 1;
const isDis = el => el.getAttribute("aria-disabled") === "true";
function tagHTML(o) {
  const d = o.dataset; if (!d.tagTitle && !d.tag && !d.reason && !d.key && !d.preview) return "";
  let h = `<div class="ll-sb-tag__t">${d.tagTitle || o.getAttribute("aria-label") || ""}</div>`;
  if (d.tag) h += `<div class="ll-sb-tag__b">${d.tag}</div>`;
  if (d.preview && !isDis(o)) h += `<div class="ll-sb-tag__pv">${d.preview}</div>`;
  if (d.key) h += `<div class="ll-sb-tag__k">Shortcut ${d.key.split(" ").map(x => `<span class="ll-keycap">${x}</span>`).join("")}</div>`;
  if (isDis(o) && d.reason) h += `<div class="ll-sb-tag__r">${d.reason}</div>`;
  return h;
}
function place(o, st) {
  const K = scaleOf(st), sr = st === document.body ? {left: 0, top: 0} : st.getBoundingClientRect(), r = o.getBoundingClientRect();
  const x0 = (r.left - sr.left) / K, y0 = (r.top - sr.top) / K, w = r.width / K, h = r.height / K;
  const el = TG.el; el.style.left = "0px"; el.style.top = "0px"; const tw = el.offsetWidth, th = el.offsetHeight;
  const SW = st === document.body ? innerWidth : st.offsetWidth, SH = st === document.body ? innerHeight : st.offsetHeight;
  const gap = 20, above = y0 - gap - th >= 10 || y0 + h + gap + th > SH - 10;
  const ty = above ? y0 - gap - th : y0 + h + gap, tx = clamp(x0 + w / 2 - tw / 2, 12, SW - tw - 12);
  el.style.left = tx + "px"; el.style.top = ty + "px"; el.classList.toggle("is-below", !above);
  const ex = clamp(x0 + w / 2 - tx, 24, tw - 24), eye = el.querySelector(".ll-sb-tag__eye");
  eye.style.left = ex + "px"; eye.style.top = above ? "auto" : "8px"; eye.style.bottom = above ? "8px" : "auto";
  el.style.transformOrigin = `${ex}px ${above ? "100%" : "0"}`;
  const exs = tx + ex, eys = above ? ty + th - 14 : ty + 14, txs = x0 + w / 2, tys = above ? y0 - 2 : y0 + h + 2;
  const mx = (exs + txs) / 2 + 10, my = (eys + tys) / 2 + (above ? 7 : -7);
  TG.str.firstChild.setAttribute("d", `M${exs.toFixed(1)} ${eys.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${txs.toFixed(1)} ${tys.toFixed(1)}`);
  TG.str.lastChild.setAttribute("cx", txs.toFixed(1)); TG.str.lastChild.setAttribute("cy", tys.toFixed(1));
}
function tagShow(o, immediate, pinMs) { if (window.LLFeedback) { if (immediate || pinMs) LL.tag.show(o, true); return; } /* kit v2: the hang tag */
  clearTimeout(TG.timer); clearTimeout(TG.hideT);
  const html = tagHTML(o); if (!html) { if (TG.owner && TG.owner !== o) tagHide(true); return; }
  const go = () => {
    const st = stageOf(o);
    if (!TG.el) {
      TG.el = document.createElement("div"); TG.el.className = "ll-sb-tag"; TG.el.id = "ll-sb-tag"; TG.el.setAttribute("role", "tooltip");
      TG.el.innerHTML = '<div class="ll-sb-tag__card"></div>';
      TG.el.addEventListener("pointerenter", () => clearTimeout(TG.hideT)); TG.el.addEventListener("pointerleave", () => tagHide());
      TG.str = document.createElementNS(SVGNS, "svg"); TG.str.setAttribute("class", "ll-sb-tag-str"); TG.str.setAttribute("aria-hidden", "true");
      TG.str.innerHTML = '<path fill="none" stroke="#8a7650" stroke-width="1.6" stroke-linecap="round"/><circle r="2.6" fill="#6e5a30"/>';
    }
    if (TG.el.parentNode !== st) { st.appendChild(TG.str); st.appendChild(TG.el); }
    const warm = !!TG.owner || now() < TG.warmUntil;
    if (TG.owner && TG.owner !== o) TG.owner.removeAttribute("aria-describedby");
    TG.owner = o; o.setAttribute("aria-describedby", "ll-sb-tag");
    TG.el.firstChild.innerHTML = html + '<i class="ll-sb-tag__eye" aria-hidden="true"></i>';
    TG.el.style.display = "block"; TG.str.style.display = "block"; place(o, st);
    if (!warm && !LL2.calm() && TG.el.animate) TG.el.animate([{opacity: 0, transform: "rotate(-3deg)"}, {opacity: 1, transform: "rotate(0deg)"}], {duration: 160, easing: "cubic-bezier(.2,.8,.2,1)"});
    clearTimeout(TG.pinT); if (pinMs) TG.pinT = setTimeout(() => { if (TG.owner === o && !o.matches(":hover") && document.activeElement !== o) tagHide(true); }, pinMs);
  };
  if (immediate || TG.owner || now() < TG.warmUntil) go(); else TG.timer = setTimeout(go, 300);
}
function tagHide(at0) { if (window.LLFeedback) { if (at0) LL.tag.hide(); return; }
  clearTimeout(TG.timer);
  const f = () => { if (!TG.el || !TG.owner) return; TG.el.style.display = "none"; TG.str.style.display = "none"; TG.owner.removeAttribute("aria-describedby"); TG.owner = null; TG.warmUntil = now() + 400; };
  clearTimeout(TG.hideT); if (at0) f(); else TG.hideT = setTimeout(f, 400);
}
LL2.tag = {show: tagShow, hide: tagHide, refresh: () => { if (TG.owner) tagShow(TG.owner, true); }};
addEventListener("keydown", e => { if (e.key === "Escape" && TG.owner) { tagHide(true); e.stopImmediatePropagation(); e.preventDefault(); } }, true);
addEventListener("scroll", () => tagHide(true), true);

/* ---------- the press cycle (§2.3): seat on down, commit on up inside, cancel otherwise ---------- */
const SEL = ".ll-sec,.ll-ibtn,.ll-arrowplate,.ll-door,.ll-chip__slip,.ll-link";
const fam = el => el.classList.contains("ll-door") ? "door" : el.classList.contains("ll-sec") ? "sec" : el.classList.contains("ll-chip__slip") ? "slip" : el.classList.contains("ll-link") ? "link" : "key";
const DOWN = {door: () => S.clunk(), sec: () => S.click(), key: () => S.click(), slip: () => S.paper(.7), link: () => S.tick(.8)};
const OPEN = {book: () => { S.thud(.3); setTimeout(() => S.paper(), 40); }, post: () => S.drawer(), bourse: () => { S.clip(); setTimeout(() => S.paper(.8), 30); },
  doc: () => { S.clip(); setTimeout(() => S.paper(.8), 30); }, close: () => S.slideOut(.8), none: () => {}};
const blocked = el => el.dataset.guard === "1" || el.getAttribute("aria-busy") === "true";
const downSound = el => { const s = el.dataset.sound; if (s === "none") return; (s && S[s] ? S[s] : DOWN[fam(el)])(); };
function inside(el, e, slop = 4) { const r = el.getBoundingClientRect(); return e.clientX >= r.left - slop && e.clientX <= r.right + slop && e.clientY >= r.top - slop && e.clientY <= r.bottom + slop; }
function seat(el, on) { el.classList.toggle("is-down", on); if (on) { el.classList.remove("is-up"); clearTimeout(el._upT); } }
function release(el) { el.classList.remove("is-down"); el.classList.add("is-up"); clearTimeout(el._upT); el._upT = setTimeout(() => el.classList.remove("is-up"), 240); }
function commit(el, via) {
  el._llT = now();
  if (el.hasAttribute("data-toggle")) el.setAttribute("aria-pressed", String(el.getAttribute("aria-pressed") !== "true"));
  const o = el.dataset.opens; if (o && OPEN[o]) (el.getAttribute("aria-expanded") === "true" ? OPEN.close : OPEN[o])();
  if (el.dataset.ll === "mute") { A.setMuted(!A.muted); if (!A.muted) setTimeout(() => S.click(), 30); }
  if (TG.owner === el && !isDis(el)) tagHide(true);
  el.dispatchEvent(new CustomEvent("ll-commit", {bubbles: true, detail: {via}}));
}
function refuse(el) {
  S.denied(); el.dispatchEvent(new CustomEvent("ll-refuse", {bubbles: true}));
  if (el.animate) {
    if (LL2.calm()) el.animate([{filter: "drop-shadow(0 0 0 rgba(200,50,40,0))"}, {filter: "drop-shadow(0 0 6px rgba(200,50,40,1))", offset: .25}, {filter: "drop-shadow(0 0 0 rgba(200,50,40,0))", offset: .5}, {filter: "drop-shadow(0 0 6px rgba(200,50,40,1))", offset: .75}, {filter: "drop-shadow(0 0 0 rgba(200,50,40,0))"}], {duration: 1000});
    else el.animate([{translate: "0 0"}, {translate: "-5px 0"}, {translate: "4px 0"}, {translate: "-3px 0"}, {translate: "2px 0"}, {translate: "0 0"}], {duration: 300, easing: "ease-out"});
  }
  tagShow(el, true, 2400);
}
function press(el, via = "program") {
  if (isDis(el)) { refuse(el); return; } if (blocked(el)) return;
  seat(el, true); downSound(el); el.dispatchEvent(new CustomEvent("ll-press", {bubbles: true}));
  setTimeout(() => { release(el); commit(el, via); }, LL2.calm() ? 0 : 90);
}
function wire(el) {
  if (el._ll2) return; el._ll2 = 1;
  if (el.classList.contains("ll-door") && !el.querySelector(":scope > .ll-sheen")) el.insertAdjacentHTML("afterbegin", '<span class="ll-sheen" aria-hidden="true"></span>');
  let armed = false, keyArmed = false, lp = 0;
  el.addEventListener("pointerdown", e => {
    if (e.button !== 0) return; A.start();
    if (isDis(el)) { e.preventDefault(); refuse(el); return; } if (blocked(el)) return;
    armed = true; try { el.setPointerCapture(e.pointerId); } catch (_) {}
    seat(el, true); downSound(el); el.dispatchEvent(new CustomEvent("ll-press", {bubbles: true}));
    if (e.pointerType === "touch") { clearTimeout(lp); lp = setTimeout(() => tagShow(el, true, 2400), 500); }
  });
  el.addEventListener("pointermove", e => { if (armed) seat(el, inside(el, e)); });
  el.addEventListener("pointerup", e => { clearTimeout(lp); if (!armed) return; armed = false; const ins = inside(el, e); release(el); if (ins) commit(el, "pointer"); });
  const cancel = () => { clearTimeout(lp); if (!armed) return; armed = false; release(el); };
  el.addEventListener("pointercancel", cancel); el.addEventListener("lostpointercapture", () => { if (armed) cancel(); });
  el.addEventListener("keydown", e => {
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault(); e.stopPropagation(); if (e.repeat) return; A.start();
      if (isDis(el)) { refuse(el); return; } if (blocked(el)) return;
      seat(el, true); downSound(el); el.dispatchEvent(new CustomEvent("ll-press", {bubbles: true}));
      if (e.key === "Enter") setTimeout(() => { release(el); commit(el, "key"); }, LL2.calm() ? 0 : 70); else keyArmed = true;
    } else if (e.key === "Escape" && keyArmed) { keyArmed = false; release(el); e.stopPropagation(); }
  });
  el.addEventListener("keyup", e => { if (e.key === " " && keyArmed) { e.preventDefault(); keyArmed = false; release(el); commit(el, "key"); } });
  el.addEventListener("blur", () => { if (keyArmed) { keyArmed = false; release(el); } tagHide(true); });
  el.addEventListener("click", e => { e.preventDefault(); if (e.detail === 0 && !armed && !keyArmed && now() - (el._llT || 0) > 300) press(el); });
  el.addEventListener("pointerenter", e => { if (e.pointerType !== "touch") tagShow(el); });
  el.addEventListener("pointerleave", () => tagHide());
  el.addEventListener("focus", () => { if (el.matches(":focus-visible")) tagShow(el, true); });
}
/* keyboard focus moving plays a navigation tick; pointer hover stays silent (§3.3) */
/* kit v2: the keyboard-focus tick lives in the core (LL C0.3) */
addEventListener("blur", () => $$(".is-down").forEach(release));

/* ---------- component helpers ---------- */
LL2.press = press; LL2.refuse = refuse; LL2.wire = wire;
LL2.guard = (el, ms = 350) => { el.dataset.guard = "1"; clearTimeout(el._gT); el._gT = setTimeout(() => { delete el.dataset.guard; }, ms); };
LL2.busy = (el, {verb, onCancel, cancelAfter = 10000} = {}) => {
  const t = el.querySelector(".ll-sec__t"), orig = t ? t.textContent : null, T = [];
  el.setAttribute("aria-busy", "true"); el.classList.remove("is-down");
  if (!el.querySelector(":scope > .ll-busy")) el.insertAdjacentHTML("beforeend", '<span class="ll-busy" aria-hidden="true"><i></i><i></i><i></i></span>');
  T.push(setTimeout(() => el.classList.add("is-busy-dots"), 300));
  if (verb && t) T.push(setTimeout(() => { t.textContent = verb; }, 1000));
  let cb = null;
  const done = () => { T.forEach(clearTimeout); el.removeAttribute("aria-busy"); el.classList.remove("is-busy-dots"); if (t && orig != null) t.textContent = orig; if (cb) { cb.remove(); cb = null; } };
  if (onCancel) T.push(setTimeout(() => {
    cb = document.createElement("button"); cb.type = "button"; cb.className = "ll-sec ll-sec--s ll-busy-cancel"; cb.id = (el.id || "busy") + "-cancel";
    cb.innerHTML = '<span class="ll-sec__t">Cancel</span>'; el.insertAdjacentElement("afterend", cb); wire(cb);
    cb.addEventListener("ll-commit", () => { done(); onCancel(); el.focus({preventScroll: true}); }, {once: true});
    if (!LL2.calm() && cb.animate) cb.animate([{opacity: 0, transform: "translateX(-8px)"}, {opacity: 1, transform: "none"}], {duration: 220, easing: "cubic-bezier(0,0,.2,1)"});
  }, cancelAfter));
  return {done};
};
LL2.seal = (door, n) => {
  const s = door.querySelector(".ll-sb-seal"); if (!s) return; const old = +(s.dataset.n || 0); n = Math.max(0, n | 0); s.dataset.n = n;
  if (n > 0) s.textContent = n > 99 ? "99+" : String(n); s.classList.toggle("is-zero", n === 0);
  if (n > old && !LL2.calm()) { s.classList.remove("is-pop"); void s.offsetWidth; s.classList.add("is-pop"); }
  door.classList.toggle("has-mail", n > 0); door.classList.toggle("has-more", n > 1);
  const nm = door.dataset.name || "Post", key = door.dataset.key;
  door.setAttribute("aria-label", `${nm}: ${n > 0 ? n + " unread" : "all read"}${key ? " (" + key + ")" : ""}`);
  door.dataset.tagD = n > 0 ? `${n} letter${n > 1 ? "s" : ""} waiting in the drawer.` : "The drawer is empty. Letters arrive by tube.";
  if (TG.owner === door) tagShow(door, true);
};
LL2.floor = (door, on) => {
  door.classList.toggle("is-floor", !!on);
  door.dataset.tagD = on ? "<b>On the floor:</b> no commission, no spread, and a Market Tip waits on the counter." : "Trade from anywhere, at any time. Remote orders pay 1% commission + 1% half-spread; ƒ0 on the Bourse floor.";
  door.setAttribute("aria-label", `The Bourse${on ? ", you are on the floor: no commission" : ""} (${door.dataset.key || "T"})`);
  if (TG.owner === door) tagShow(door, true);
};
const fmtQ = q => q.text ? q.text : `${q.sym} ƒ${q.px.toFixed(2)} ${q.chg >= 0 ? "▲" : "▼"}${Math.abs(q.chg).toFixed(1)}%`;
LL2.tape = (door, items) => {
  const run = door.querySelector(".ll-door__run"); if (!run) return; door._tape = items; door._ti = 0;
  const loop = items.map(q => q.own ? `<b>${fmtQ(q)}</b>` : fmtQ(q)).join("\u2002·\u2002") + "\u2002·\u2002";
  if (LL2.calm()) { run.innerHTML = fmtQ(items[0]); return; }
  /* two copies side by side, scrolled by half: the tape is full from the first frame and never jumps */
  run.innerHTML = `<span style="padding-left:6px">${loop}</span><span>${loop}</span>`;
  requestAnimationFrame(() => run.style.setProperty("--tape-dur", (run.scrollWidth / 2 / 24).toFixed(1) + "s"));
};
setInterval(() => { if (!LL2.calm()) return; $$(".ll-door--bourse").forEach(d => { if (!d._tape) return; d._ti = (d._ti + 1) % d._tape.length; const r = d.querySelector(".ll-door__run"); const q = d._tape[d._ti]; r.innerHTML = q.own ? `<b>${fmtQ(q)}</b>` : fmtQ(q); }); }, 3000);
document.addEventListener("ll-calm", () => $$(".ll-door--bourse").forEach(d => d._tape && LL2.tape(d, d._tape)));
const setDis = (el, on, reason) => { if (!el) return; if (on) { el.setAttribute("aria-disabled", "true"); el.dataset.reason = reason; } else { el.removeAttribute("aria-disabled"); delete el.dataset.reason; } };
LL2.zoom = (g, z) => {
  const max = +(g.dataset.max || 4), f = x => (Math.round(x * 10) / 10).toString(); g._z = z;
  const txt = Math.abs(z - 1) < .01 ? "1:1" : z > 1 ? `${f(z)}:1` : `1:${f(1 / z)}`, win = g.querySelector(".ll-zoom__win");
  if (win) { win.textContent = txt; win.setAttribute("aria-label", "Map scale " + txt); }
  setDis(g.querySelector('[data-zoom="in"]'), z >= max - .01, "Closest view already: street level");
  setDis(g.querySelector('[data-zoom="out"]'), z <= 1.01, "Already showing the whole board");
  setDis(g.querySelector('[data-zoom="whole"]'), Math.abs(z - 1) < .01, "Already showing the whole board");
  if (TG.owner && g.contains(TG.owner)) tagShow(TG.owner, true);
};
LL2.chip = (chip, patch = {}) => {
  const slip = chip.querySelector(".ll-chip__slip");
  for (const [k, v] of Object.entries(patch)) {
    if (k === "cash") chip.querySelector(".ll-chip__band").textContent = v;
    else if (k === "status") chip.querySelector(".ll-chip__status").textContent = v;
    else if (k === "selected") slip.setAttribute("aria-pressed", String(!!v));
    else chip.classList.toggle("is-" + k, !!v);
  }
  const st = [["acting", "acting now"], ["thinking", "thinking"], ["offer", "offer waiting for you"], ["dropped", "reconnecting"], ["away", "away"], ["out", "out of the game"]].filter(([k]) => chip.classList.contains("is-" + k)).map(x => x[1]);
  slip.setAttribute("aria-label", `${chip.dataset.name}${st.length ? " (" + st.join(", ") + ")" : ""}: open the dossier`);
};

LL2.init = (r = document) => { $$(SEL, r).forEach(wire); if (r.matches && r.matches(SEL)) wire(r); $$('[data-ll="mute"]', r).forEach(b => b.setAttribute("aria-pressed", String(A.muted))); };
document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", () => LL2.init()) : LL2.init();
})();

/* =====================================================================
   F4. TABS & NAVIGATION · window.LLNav (LL.nav) · from components/tabs-nav.html
   ===================================================================== */
/* =====================================================================
   ▼▼▼ KIT v2 · FAMILY 6 · TABS & NAVIGATION · JS · BEGIN ▼▼▼
   window.LLNav — tablists, chapters, index tabs, folders, carriage, F-keys, crumbs, back/close,
   the document stack (Esc / right-click / Backspace / focus trap) and the page turn.
   On assembly, LLNav.sfx voices map onto Kit.sfx; the new voices are requested from the kit owner.
   ===================================================================== */
(() => {
"use strict";
const N = window.LLNav = window.LLNav || {};
const now = () => performance.now();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const isTyping = t => !!t && (t.isContentEditable || (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !/^(range|checkbox|radio|button)$/.test(t.type || "")));
N.hooks = N.hooks || {};        // refuse(el), mandatory(el), escape(e) → true if consumed, focusSound()

// @@ js-motion
const mq = matchMedia("(prefers-reduced-motion: reduce)");
const applyRM = () => { N.reduced = mq.matches || N._calm === true; document.documentElement.classList.toggle("ll-rm", N.reduced); };
N.setCalm = on => { N._calm = !!on; applyRM(); };
mq.addEventListener ? mq.addEventListener("change", applyRM) : mq.addListener(applyRM);
applyRM();
N.T = {press:60, hover:140, release:180, cancel:150, small:220, medium:300, large:420, exit:320, rm:150};
N.E = {out:"cubic-bezier(.2,.8,.2,1)", std:"cubic-bezier(.4,0,.2,1)", enter:"cubic-bezier(0,0,.2,1)", exit:"cubic-bezier(.4,0,1,1)", settle:"cubic-bezier(.34,1.32,.64,1)", back:"cubic-bezier(.3,1.45,.5,1)"};
N.guard = (el, ms = 350) => { el.dataset.guard = "1"; setTimeout(() => { delete el.dataset.guard; }, ms); };

// @@ js-sound
const A = N.audio = {c: null, muted: false};
try { A.muted = localStorage.getItem("ll-muted") === "1"; } catch (e) {}
A.start = () => {
  if (A.c) { if (A.c.state === "suspended") A.c.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
  try { A.c = LL.audio.context(); } catch (e) { return; }
  const c = A.c; A.master = c.createGain(); A.master.gain.value = A.muted ? 0 : .8; A.master.connect(c.destination);
  A.comp = c.createDynamicsCompressor(); A.comp.threshold.value = -14; A.comp.ratio.value = 3; A.comp.connect(A.master); A.out = A.comp;
  const len = c.sampleRate * 2, b = c.createBuffer(1, len, c.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1; A.noise = b;
};
A.setMuted = m => { A.muted = !!m; try { localStorage.setItem("ll-muted", A.muted ? "1" : "0"); } catch (e) {}
  if (A.c) A.master.gain.setTargetAtTime(A.muted ? 0 : .8, A.c.currentTime, .04);
  document.dispatchEvent(new CustomEvent("ll-mute", {detail: {muted: A.muted}})); };
const firstInput = () => { A.start(); removeEventListener("pointerdown", firstInput, true); removeEventListener("keydown", firstInput, true); };
addEventListener("pointerdown", firstInput, true); addEventListener("keydown", firstInput, true);
const last = {}; let recent = [];
const gate = name => {            // §3.7: no voice repeats under 35 ms; at most 3 sounds start per 100 ms
  if (!A.c || A.muted || !A.noise) return false;
  const t = now(); if (last[name] && t - last[name] < 35) return false;
  recent = recent.filter(x => t - x < 100); if (recent.length >= 3) return false;
  recent.push(t); last[name] = t; return true; };
const rnd = (a, b) => a + Math.random() * (b - a);
const P = () => 1 + (Math.random() - .5) * .08;              // pitch ±4%
const G = () => Math.pow(10, (Math.random() - .5) * 3 / 20);  // gain ±1.5 dB
function env(g, t, a, peak, d) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(Math.max(peak, .0002), t + a); g.gain.exponentialRampToValueAtTime(.0001, t + a + d); }
function nz(t, dur, type, freq, q, peak, a = .002) {
  const c = A.c, s = c.createBufferSource(); s.buffer = A.noise; s.playbackRate.value = .85 + Math.random() * .3;
  const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = c.createGain(); env(g, t, a, peak * G(), dur); s.connect(f).connect(g).connect(A.out);
  s.start(t, Math.random() * 1.5); s.stop(t + a + dur + .05); return f; }
function tn(t, type, f0, f1, dur, peak, a = .003) {
  const c = A.c, o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = c.createGain(); env(g, t, a, peak * G(), dur); o.connect(g).connect(A.out); o.start(t); o.stop(t + a + dur + .06); return o; }
const T0 = () => A.c.currentTime + .003;
const S = N.sfx = {
  /* navigation −18 dB */
  tick(v = 1){ if (!gate("tick")) return; const t = T0(); nz(t, .011, "bandpass", rnd(2500, 4100), 3, .14 * v); tn(t, "square", rnd(170, 230), 0, .01, .016 * v); },
  brassTick(){ if (!gate("brassTick")) return; const t = T0(); nz(t, .003, "highpass", 5200, .7, .2); tn(t, "sine", 3200 * P(), 0, .004, .06); tn(t, "triangle", 1900 * P(), 0, .012, .02); },
  /* commit −8 dB */
  click(v = 1){ if (!gate("click")) return; const t = T0(); nz(t, .016, "bandpass", rnd(3600, 4500), 2.2, .2 * v); tn(t, "triangle", rnd(2300, 2700), 0, .035, .04 * v); },
  clunk(){ if (!gate("clunk")) return; const t = T0(), p = P(); tn(t, "sine", 200 * p, 62, .16, .55); nz(t, .06, "lowpass", 1300, .8, .4); tn(t + .012, "triangle", 880 * p, 0, .2, .045); tn(t + .012, "sine", 1330 * p, 0, .14, .028); },
  paper(v = 1){ if (!gate("paper")) return; const t0 = T0(), n = 4 + Math.floor(Math.random() * 3); for (let i = 0; i < n; i++) { const t = t0 + i * rnd(.022, .05); nz(t, rnd(.03, .065), "bandpass", rnd(2200, 5200), rnd(.6, 1.4), rnd(.06, .14) * v); } nz(t0, .26, "highpass", 3200, .5, .035 * v); },
  slide(){ if (!gate("slide")) return; const t = T0(), f = nz(t, .26, "bandpass", 600, .9, .12, .02); f.frequency.setValueAtTime(500, t); f.frequency.exponentialRampToValueAtTime(2200, t + .24); },
  slideBack(){ if (!gate("slideBack")) return; const t = T0(), f = nz(t, .24, "bandpass", 1800, .9, .11, .01); f.frequency.setValueAtTime(2200, t); f.frequency.exponentialRampToValueAtTime(480, t + .22); },
  denied(){ if (!gate("denied")) return; const t = T0(); [0, .07, .13].forEach(d => { nz(t + d, .02, "bandpass", 1400, 3, .18); tn(t + d, "square", 110, 0, .03, .03); }); },
  dial(heavy){ if (!gate("dial")) return; const t = T0(); nz(t, .012, "bandpass", 4200, 3, heavy ? .24 : .16); tn(t, "sine", 1800 * P(), 0, .02, .035); if (heavy) tn(t, "sine", 420, 260, .03, .06); },
  clip(){ if (!gate("clip")) return; const t = T0(); nz(t, .006, "highpass", 2200, .7, .3); tn(t + .004, "sine", 1100 * P(), 0, .02, .05); },
  pencil(){ if (!gate("pencil")) return; const t = T0(); nz(t, .04, "bandpass", 3200, 1.2, .08); tn(t, "sine", 4000, 3000, .025, .01); },
  /* a leaf turning: a rising (forward) or falling (back) swish, then the soft flap as it lands */
  page(dir = 1){ if (!gate("page")) return; const t = T0(), f = nz(t, .24, "bandpass", 900, .9, .15, .05);
    f.frequency.setValueAtTime(dir > 0 ? 700 : 2600, t); f.frequency.exponentialRampToValueAtTime(dir > 0 ? 2800 : 800, t + .22);
    for (let i = 0; i < 3; i++) nz(t + .05 + i * .05, .03, "bandpass", rnd(2600, 4800), 1, .05);
    nz(t + .27, .05, "lowpass", 520, .7, .2); tn(t + .27, "sine", 130, 70, .05, .1); },
  riffle(n = 2){ if (!gate("riffle")) return; const t = T0(); for (let i = 0; i < n * 3; i++) nz(t + i * .028, .026, "bandpass", rnd(2400, 4400), 1.2, .09); },
  /* the carriage shoe: a short friction slide that ends on a detent */
  carriage(){ if (!gate("carriage")) return; const t = T0(); for (let i = 0; i < 7; i++) nz(t + i * .024, .03, "bandpass", rnd(800, 1500), 1.4, .05);
    nz(t + .19, .012, "bandpass", 4200, 3, .2); tn(t + .19, "sine", 1800 * P(), 0, .02, .045); tn(t + .19, "sine", 260, 150, .04, .1); },
  beep(){ if (!gate("beep")) return; const t = T0(); tn(t + .01, "sine", 1250 * P(), 0, .045, .028); },
  knock(){ if (!gate("knock")) return; const t = T0(); tn(t, "triangle", 180, 120, .05, .13); nz(t, .02, "lowpass", 600, .7, .1); },
  thud(v = 1){ if (!gate("thud")) return; const t = T0(); tn(t, "sine", 95, 38, .38, .9 * v); nz(t, .12, "lowpass", 420, .7, .7 * v); }
};

// @@ js-press
/* The press cycle (§2.3, §16): seat on pointerdown with its sound, commit on pointerup inside, cancel otherwise.
   Space commits on keyup, Return on keydown, key repeat ignored, Esc cancels a held press.
   aria-disabled="true" refuses: a small shake (none under reduced motion), denied(), and the reason hook. */
N.refuse = el => {
  S.denied();
  if (!N.reduced && el.animate) { try { el.animate([{transform:"translateX(0)"},{transform:"translateX(-5px)"},{transform:"translateX(4px)"},{transform:"translateX(-2px)"},{transform:"translateX(0)"}], {duration:300, easing:N.E.out, composite:"add"}); } catch (e) {} }
  N.hooks.refuse && N.hooks.refuse(el);
};
N.press = (el, o = {}) => {
  if (el._llPress) return el._llPress;
  let armed = false, lastUp = -1e9;
  const blocked = () => el.getAttribute("aria-disabled") === "true" || el.dataset.guard === "1";
  const down = via => { if (blocked()) { N.refuse(el); return false; }
    armed = true; el.classList.add("is-down"); o.down ? o.down(el, via) : S.click(); return true; };
  const up = (commit, via) => { lastUp = now(); if (!armed) return; armed = false; el.classList.remove("is-down");
    if (commit) o.onCommit && o.onCommit(el, via); else o.onCancel && o.onCancel(el); };
  el.addEventListener("pointerdown", e => { if (e.button !== 0) return; try { el.setPointerCapture(e.pointerId); } catch (_) {} down("pointer"); });
  el.addEventListener("pointerup", e => { const r = el.getBoundingClientRect();
    up(e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom, "pointer"); });
  el.addEventListener("pointercancel", () => up(false));
  el.addEventListener("keydown", e => {
    if (e.key === "Escape" && armed) { e.stopPropagation(); e.preventDefault(); up(false); return; }
    if (e.key !== " " && e.key !== "Enter") return;
    e.preventDefault(); if (e.repeat || e.metaKey || e.ctrlKey) return;
    if (e.key === "Enter") { if (down("key")) up(true, "key"); } else down("key"); });
  el.addEventListener("keyup", e => { if (e.key === " ") { e.preventDefault(); up(true, "key"); } });
  el.addEventListener("blur", () => { if (armed) up(false); });
  el.addEventListener("click", e => { e.preventDefault(); if (now() - lastUp < 600) return;   // a click from assistive tech
    if (blocked()) { N.refuse(el); return; } o.onCommit && o.onCommit(el, "at"); });
  return el._llPress = {down, up};
};

// @@ js-tablist
/* LLNav.tablist(root, {tabs, orientation, label, downSound, commitSound, onSelect, wrap, panels})
   Roving tabindex (one Tab stop), arrows move AND select (automatic activation), Home/End, wraps.
   A tab with aria-disabled stays focusable (it can explain itself) but is never selected.
   → {index, tabs(), select(i, via, {silent, quiet, focus})}. Fires "ll-tab" on root. */
N.tablist = (root, o = {}) => {
  const tabs = () => [...root.querySelectorAll(o.tabs || '[role="tab"]')];
  const vertical = o.orientation === "vertical";
  root.setAttribute("role", "tablist"); root.setAttribute("aria-orientation", vertical ? "vertical" : "horizontal");
  if (o.label && !root.hasAttribute("aria-label")) root.setAttribute("aria-label", o.label);
  let cur = Math.max(0, tabs().findIndex(t => t.getAttribute("aria-selected") === "true"));
  const isDis = t => t.getAttribute("aria-disabled") === "true";
  const sync = () => tabs().forEach((t, i) => {
    t.setAttribute("role", "tab"); if (t.tagName === "BUTTON") t.type = "button";
    t.setAttribute("aria-selected", String(i === cur)); t.tabIndex = i === cur ? 0 : -1;
    const pid = t.getAttribute("aria-controls"), p = pid && document.getElementById(pid);
    if (p && o.panels !== false) { p.hidden = i !== cur; p.setAttribute("role", "tabpanel"); if (t.id) p.setAttribute("aria-labelledby", t.id); }
  });
  const api = {
    get index() { return cur; }, tabs,
    select(i, via = "api", f = {}) {
      const a = tabs(); i = clamp(i, 0, a.length - 1); const t = a[i];
      if (f.focus) t.focus({preventScroll: true});
      if (isDis(t) || i === cur) return false;
      const prev = cur; cur = i; sync();
      if (!f.silent && o.commitSound) o.commitSound(t, via);
      if (!f.quiet) { o.onSelect && o.onSelect(t, i, {via, prev});
        root.dispatchEvent(new CustomEvent("ll-tab", {bubbles: true, detail: {index: i, tab: t, prev, via}})); }
      return true;
    },
    sync
  };
  tabs().forEach(t => N.press(t, {down: el => (o.downSound || (() => S.tick(.8)))(el), onCommit: (el, via) => api.select(tabs().indexOf(el), via)}));
  root.addEventListener("keydown", e => {
    const a = tabs(), i = a.indexOf(document.activeElement); if (i < 0 || e.metaKey || e.ctrlKey || e.altKey) return;
    const step = (vertical ? {ArrowDown: 1, ArrowUp: -1} : {ArrowRight: 1, ArrowLeft: -1})[e.key];
    let j = null;
    if (step) j = o.wrap === false ? clamp(i + step, 0, a.length - 1) : (i + step + a.length) % a.length;
    else if (e.key === "Home") j = 0; else if (e.key === "End") j = a.length - 1;
    if (j == null) return;
    e.preventDefault(); e.stopPropagation(); if (j === i) return;
    (o.downSound || (() => S.tick(.8)))(a[j]);
    // WebKit does not always match :focus-visible on focus moved by script after a key, so the ring is also set by class
    a.forEach(t => t.classList.remove("is-focus")); a[j].classList.add("is-focus");
    if (isDis(a[j])) { a[j].focus({preventScroll: true}); return; }
    api.select(j, "key", {focus: true});
  });
  root.addEventListener("focusout", e => { if (e.target.classList) e.target.classList.remove("is-focus"); });
  root.addEventListener("pointerdown", () => tabs().forEach(t => t.classList.remove("is-focus")), true);
  sync(); return api;
};

// @@ js-chapters
/* LLNav.chapters(root, {onSelect, turns}) — builds each .ll-chapter's parts from data-rn / data-sub / its text.
   With {turns:true} the select sound is left to the page turn. → tablist api + unread(i, n) */
N.chapters = (root, o = {}) => {
  root.classList.add("ll-chapters");
  root.querySelectorAll(".ll-chapter").forEach(t => N.decorateChapter(t));
  const api = N.tablist(root, {tabs: ".ll-chapter", label: o.label || "Chapters of the Book", downSound: () => S.brassTick(),
    commitSound: o.turns ? null : () => S.paper(.8), onSelect: o.onSelect});
  api.unread = (i, n) => { const t = api.tabs()[i]; if (!t) return; const seal = t.querySelector(".ll-chapter__seal"), was = +(t.dataset.unread || 0);
    t.dataset.unread = n; seal.hidden = !(n > 0); t.querySelector(".ll-chapter__srn").textContent = n > 0 ? `, ${n} unread` : "";
    if (n > was && !N.reduced) { seal.classList.remove("is-pop"); void seal.offsetWidth; seal.classList.add("is-pop"); } };
  return api;
};
/* builds one tab's parts from data-rn / data-sub / its text (chapters() calls it; static galleries can too) */
N.decorateChapter = t => {
  if (t.querySelector(".ll-chapter__body")) return;
  const name = t.dataset.name || t.textContent.trim(), sub = t.dataset.sub || "", rn = t.dataset.rn || "";
  t.innerHTML = `<span class="ll-chapter__root" aria-hidden="true"></span><span class="ll-chapter__body"><span class="ll-chapter__boss" aria-hidden="true">${esc(rn)}</span><span class="ll-chapter__txt"><span class="ll-chapter__name">${esc(name)}</span>${sub ? `<span class="ll-chapter__sub">${esc(sub)}</span>` : ""}</span></span><span class="ll-chapter__guard" aria-hidden="true"></span><span class="ll-chapter__rivets" aria-hidden="true"></span><span class="ll-chapter__seal" aria-hidden="true" hidden></span><span class="ll-sr ll-chapter__srn"></span>`;
};

// @@ js-vtabs
N.vtabs = (root, o = {}) => { root.classList.add("ll-vtabs");
  return N.tablist(root, {tabs: ".ll-vtab", orientation: "vertical", label: o.label, downSound: () => S.paper(.55), onSelect: o.onSelect, panels: o.panels}); };

// @@ js-folders
N.folders = (root, o = {}) => { root.classList.add("ll-folders");
  return N.tablist(root, {tabs: ".ll-folder", label: o.label, downSound: () => S.paper(.5), commitSound: () => S.pencil(), onSelect: o.onSelect, panels: o.panels}); };

// @@ js-carriage
/* LLNav.carriage(root, {label, onSelect}) — the shoe leans 6 px toward a hovered option, 10 px on press-down,
   and slides on commit (220 ms --e-settle) with the carriage sound. */
N.carriage = (root, o = {}) => {
  root.classList.add("ll-carriage");
  if (!root.querySelector(".ll-carriage__shoe")) { const s = document.createElement("span"); s.className = "ll-carriage__shoe"; s.setAttribute("aria-hidden", "true"); root.prepend(s); }
  const opts = [...root.querySelectorAll(".ll-carriage__opt")];
  root.style.setProperty("--n", opts.length);
  const lean = px => root.style.setProperty("--lean", (N.reduced ? 0 : px) + "px");
  const api = N.tablist(root, {tabs: ".ll-carriage__opt", label: o.label, downSound: () => S.click(.8), commitSound: () => S.carriage(),
    onSelect: (t, i, d) => { root.style.setProperty("--i", i); lean(0); o.onSelect && o.onSelect(t, i, d); }});
  root.style.setProperty("--i", api.index);
  const live = b => b.getAttribute("aria-selected") !== "true" && b.getAttribute("aria-disabled") !== "true";
  opts.forEach((b, i) => {
    b.addEventListener("pointerenter", () => { if (live(b)) lean(i > api.index ? 6 : -6); });
    b.addEventListener("pointerleave", () => { if (!b.classList.contains("is-down")) lean(0); });
    b.addEventListener("pointerdown", () => { if (live(b)) lean(i > api.index ? 10 : -10); else if (b.getAttribute("aria-selected") === "true") root.classList.add("is-down"); });
    b.addEventListener("pointerup", () => { root.classList.remove("is-down"); setTimeout(() => { if (!b.matches(":hover")) lean(0); }, 0); });
  });
  const _sel = api.select; api.select = (i, via, f = {}) => { const r = _sel(i, via, f); if (f.quiet) root.style.setProperty("--i", api.index); return r; };
  return api;
};

// @@ js-fkeys
/* LLNav.fkeys(root, {active, onSelect, onToggle}) — screen keys (F1…F5) are a tablist; toggle keys use aria-pressed.
   The real F-keys work while active() is true (default: focus inside root's [data-terminal] scope).
   F6 is never bound (it cycles regions, §6.2). Keys flash their pressed state for 90 ms. */
N.fkeys = (root, o = {}) => {
  root.classList.add("ll-fkeys");
  root.querySelectorAll(".ll-fkey").forEach(k => { if (k.querySelector(".ll-fkey__glass")) return;
    k.innerHTML = `<span class="ll-fkey__glass"><span class="ll-fkey__n">${esc(k.dataset.fkey || "")}</span><span class="ll-fkey__lg">${esc(k.dataset.lg || k.textContent.trim())}</span></span><span class="ll-fkey__lamp" aria-hidden="true"></span>`;
    k.setAttribute("aria-keyshortcuts", k.dataset.fkey || ""); });
  const group = root.querySelector(".ll-fkeys__tabs") || root;
  const api = N.tablist(group, {tabs: '.ll-fkey:not([aria-pressed])', label: o.label || "Terminal screens", downSound: () => S.click(.7), commitSound: () => S.beep(), onSelect: o.onSelect, panels: false});
  const toggles = [...root.querySelectorAll(".ll-fkey[aria-pressed]")];
  const flip = k => { const on = k.getAttribute("aria-pressed") !== "true"; k.setAttribute("aria-pressed", String(on)); S.beep(); o.onToggle && o.onToggle(k, on); };
  toggles.forEach(k => { k.type = "button"; N.press(k, {down: () => S.click(.7), onCommit: () => flip(k)}); });
  const scope = root.closest("[data-terminal]") || root;
  const active = o.active || (() => scope.contains(document.activeElement));
  addEventListener("keydown", e => {
    if (!/^F([1-9]|1[0-2])$/.test(e.key) || e.key === "F6" || e.metaKey || e.ctrlKey || e.altKey || !active()) return;
    const k = root.querySelector(`.ll-fkey[data-fkey="${e.key}"]`); if (!k) return;
    e.preventDefault(); if (e.repeat) return;
    k.classList.add("is-down"); S.click(.7); setTimeout(() => k.classList.remove("is-down"), 90);
    if (k.hasAttribute("aria-pressed")) flip(k); else api.select(api.tabs().indexOf(k), "fkey", {focus: true});
  });
  api.redraw = (screen) => { if (!screen) return; screen.classList.remove("ll-crt-redraw"); void screen.offsetWidth; screen.classList.add("ll-crt-redraw");
    if (N.reduced) return; const sw = document.createElement("i"); sw.className = "ll-crt-sweep"; sw.style.setProperty("--h", screen.clientHeight + "px"); screen.appendChild(sw); setTimeout(() => sw.remove(), 260); };
  return api;
};

// @@ js-crumbs
/* LLNav.crumbs(nav, {onGo(i), max, head}) → {set(trail)}; trail = [{label}, …], the last is the current page.
   More than `max` (4) levels: the middle folds into "⋯", which unfolds in place. */
N.crumbs = (nav, o = {}) => {
  nav.classList.add("ll-crumbs"); if (!nav.hasAttribute("aria-label")) nav.setAttribute("aria-label", "Where you are");
  const max = o.max || 4, base = nav.id || ("crumbs" + Math.random().toString(36).slice(2, 6)); let trail = [], open = false;
  const draw = () => {
    const n = trail.length, fold = !open && n > max;
    const items = fold ? [0, "more", ...Array.from({length: max - 2}, (_, k) => n - (max - 2) + k)] : trail.map((_, i) => i);
    nav.innerHTML = (o.head ? `<span class="ll-crumbs__head" aria-hidden="true">${esc(o.head)}</span>` : "") + "<ol>" + items.map(i => {
      if (i === "more") return `<li><button type="button" class="ll-crumb ll-crumb--more" id="${base}-more" aria-label="Show ${n - max + 1} more levels" data-tip="Show the full path">⋯</button></li>`;
      const c = trail[i]; if (i === n - 1) return `<li><span class="ll-crumb" aria-current="page" id="${base}-c${i}">${esc(c.label)}</span></li>`;
      return `<li><button type="button" class="ll-crumb" id="${base}-c${i}" data-i="${i}" data-tip="Turn back to ${esc(c.label)}">${esc(c.short || c.label)}</button></li>`;
    }).join("") + "</ol>";
    nav.querySelectorAll("button.ll-crumb").forEach(b => N.press(b, {down: () => S.tick(.7), onCommit: () => {
      if (b.classList.contains("ll-crumb--more")) { open = true; draw(); const f = nav.querySelector("button.ll-crumb[data-i='1']"); f && f.focus({preventScroll: true}); S.paper(.5); return; }
      o.onGo && o.onGo(+b.dataset.i); }}));
  };
  return {set(t) { trail = t.slice(); open = false; draw(); }, get trail() { return trail.slice(); }};
};

// @@ js-docs
/* LLNav.docs — the document stack. open(el, {opener, dim, filedTo, mandatory, back, rise, openSound, onClose, afterClose, depart})
   One document at a time: opening a second files the first. Esc and right-click close the top one; Backspace calls its back();
   a mandatory one refuses with a knock and flashes its printed line. Focus is trapped inside and returned to the opener.
   Leaving, it slides toward where it is filed (320 ms --e-exit); under reduced motion it fades in 150 ms. */
const stack = [];
const focusables = el => [...el.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])')]
  .filter(n => !n.disabled && n.tabIndex >= 0 && !n.closest("[hidden],[inert]") && n.getClientRects().length);
N.docs = {
  stack,
  top: () => stack[stack.length - 1] || null,
  open(el, o = {}) {
    if (stack.some(s => s.el === el)) return;
    if (stack.length && !o.stack) N.docs.close(null, {replaced: true, force: true});
    const L = {el, o, opener: o.opener || document.activeElement};
    stack.push(L); el.getAnimations && el.getAnimations().forEach(a => a.cancel());
    el.hidden = false; if (!el.hasAttribute("role")) el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
    if (o.dim) o.dim.classList.add("is-on");
    if (el.animate) el.animate(N.reduced ? [{opacity: 0}, {opacity: 1}] : [{opacity: 0, transform: `translateY(${o.rise == null ? 24 : o.rise}px)`}, {opacity: 1, transform: "none"}],
      {duration: N.reduced ? N.T.rm : N.T.large, easing: N.E.enter});
    if (o.openSound !== false) (o.openSound || (() => S.slide()))();
    const f = o.focus || el.querySelector("[autofocus]") || el.querySelector('[role="tab"][aria-selected="true"]') || focusables(el)[0];
    f && f.focus({preventScroll: true});
    return L;
  },
  close(el, c = {}) {
    const i = el ? stack.findIndex(s => s.el === el) : stack.length - 1; if (i < 0) return false;
    const L = stack[i];
    if (L.o.mandatory && !c.force) { S.knock(); N.hooks.mandatory && N.hooks.mandatory(L.el); return false; }
    if (L.o.onClose && L.o.onClose(L.el, c) === false) return false;
    stack.splice(i, 1);
    const d = L.el, tgt = L.o.filedTo;
    let kf = [{opacity: 1}, {opacity: 0}];
    if (!N.reduced && tgt && L.o.depart !== false) {
      const a = d.getBoundingClientRect(), b = tgt.getBoundingClientRect(), k = d.offsetWidth ? a.width / d.offsetWidth : 1;
      const dx = ((b.left + b.width / 2) - (a.left + a.width / 2)) / k, dy = ((b.top + b.height / 2) - (a.top + a.height / 2)) / k;
      kf = [{opacity: 1, transform: "none"}, {opacity: .9, offset: .35}, {opacity: 0, transform: `translate(${dx * .55}px,${dy * .55}px) scale(.55) rotate(${dx < 0 ? -2 : 2}deg)`}];
    } else if (L.o.depart === false) kf = [{opacity: 1}, {opacity: 1}];
    const an = d.animate ? d.animate(kf, {duration: N.reduced ? N.T.rm : N.T.exit, easing: N.E.exit, fill: "forwards"}) : null;
    const fin = () => { if (!stack.some(s => s.el === d)) d.hidden = true; an && an.cancel(); };
    an ? (an.onfinish = fin) : fin();
    if (L.o.dim && !stack.some(s => s.o.dim === L.o.dim)) L.o.dim.classList.remove("is-on");
    if (!c.quiet && !c.replaced) S.slideBack();
    if (!c.replaced && L.opener && document.contains(L.opener) && !L.opener.closest("[hidden]")) L.opener.focus({preventScroll: true});
    L.o.afterClose && L.o.afterClose(d, c);
    return true;
  }
};
addEventListener("keydown", e => {
  const T = N.docs.top();
  if (e.key === "Tab" || e.key === "F6") N._kb = true;
  if (!T) return;
  if (e.key === "Escape") { if (N.hooks.escape && N.hooks.escape(e) === true) return; e.preventDefault(); N.docs.close(); return; }
  if (e.key === "Backspace" && !isTyping(e.target) && !e.metaKey && !e.altKey) { if (T.o.back) { e.preventDefault(); T.o.back(); } return; }
  if (e.key === "Tab") { const f = focusables(T.el); if (!f.length) { e.preventDefault(); return; }
    const a = document.activeElement, first = f[0], lastF = f[f.length - 1];
    if (!T.el.contains(a)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && a === first) { e.preventDefault(); lastF.focus(); }
    else if (!e.shiftKey && a === lastF) { e.preventDefault(); first.focus(); } }
});
addEventListener("contextmenu", e => { const T = N.docs.top(); if (!T) return;
  if (!(e.target.closest && e.target.closest(N.stageSelector || ".ll-stage, #stage"))) return; e.preventDefault(); N.docs.close(); });
addEventListener("pointerdown", () => { N._kb = false; }, true);
/* keyboard focus also sets .is-focus, so the ring shows wherever :focus-visible is not matched (some WebKit builds, script focus) */
/* kit v2: .is-focus on keyboard focus and the focus tick live in the core (LL C0.3) */

// @@ js-turn
/* LLNav.turn(spread, {dir: 1 | -1, leaves: 1–3, apply}) → Promise. apply() renders the new pages at once (input is never
   blocked); the leaf carries pictures of the old and new pages. Each leaf 300 ms --e-std, 40 ms stagger, so ≤ 380 ms.
   A turn asked for mid-turn finishes the running one first. Reduced motion: a 150 ms cross-fade. */
N.turn = (spread, o = {}) => new Promise(res => {
  if (spread._turnEnd) spread._turnEnd();
  const dir = o.dir < 0 ? -1 : 1, n = clamp(o.leaves || 1, 1, 3);
  const L = spread.querySelector(".ll-spread__page--l"), R = spread.querySelector(".ll-spread__page--r");
  const W = R.offsetWidth, H = R.offsetHeight;
  const snap = page => { const c = page.cloneNode(true); c.removeAttribute("id"); c.querySelectorAll("[id]").forEach(x => x.removeAttribute("id"));
    c.setAttribute("aria-hidden", "true"); c.inert = true; c.classList.add("ll-leaf__img"); c.style.width = W + "px"; c.style.height = H + "px"; return c; };
  const blank = () => { const b = document.createElement("div"); b.className = "ll-spread__page ll-spread__blank ll-leaf__img"; b.style.width = W + "px"; b.style.height = H + "px"; return b; };
  const oldL = snap(L), oldR = snap(R);
  o.apply && o.apply();
  const made = [];
  const add = (cls, side) => { const g = document.createElement("div"); g.className = cls; g.style.left = side ? "50%" : "0"; spread.appendChild(g); made.push(g); return g; };
  const anims = [];
  const end = () => { spread._turnEnd = null; anims.forEach(a => { try { a.cancel(); } catch (e) {} }); made.forEach(m => m.remove()); res(); };
  spread._turnEnd = end;
  if (o.sound) S.page(dir);
  if (N.reduced || !spread.animate) {
    [oldL, oldR].forEach((img, side) => { const g = add("ll-spread__ghost", side); img.style.left = "0"; g.appendChild(img);
      anims.push(g.animate([{opacity: 1}, {opacity: 0}], {duration: N.T.rm, easing: "linear", fill: "forwards"})); });
    anims[0].onfinish = end; return;
  }
  const newL = snap(L), newR = snap(R);
  // the page the leaf will land on keeps showing its old picture until the leaf covers it
  const ghost = add("ll-spread__ghost", dir > 0 ? 0 : 1); const gImg = dir > 0 ? oldL : oldR; gImg.style.left = "0"; ghost.appendChild(gImg);
  const castLift = add("ll-spread__cast", dir > 0 ? 1 : 0), castLand = add("ll-spread__cast", dir > 0 ? 0 : 1);
  castLift.style.background = `linear-gradient(${dir > 0 ? 90 : 270}deg, rgba(30,18,8,.5), rgba(30,18,8,.12) 45%, rgba(30,18,8,0) 80%)`;
  castLand.style.background = `linear-gradient(${dir > 0 ? 270 : 90}deg, rgba(30,18,8,.42), rgba(30,18,8,0) 70%)`;
  const turns = add("ll-spread__turns", 0); turns.style.left = "0";
  const sgn = dir > 0 ? -1 : 1, origin = dir > 0 ? "0 50%" : "100% 50%", dur = N.T.medium, gap = 40;
  const face = (img, x, back) => { const f = document.createElement("div"); f.className = "ll-leaf__face" + (back ? " ll-leaf__face--b" : "");
    img.style.left = x + "px"; f.appendChild(img); const sh = document.createElement("i"); sh.className = "ll-leaf__shade";
    sh.style.background = back ? `linear-gradient(${dir > 0 ? 270 : 90}deg, rgba(40,25,10,.4), rgba(40,25,10,.05))` : `linear-gradient(${dir > 0 ? 90 : 270}deg, rgba(40,25,10,.05), rgba(40,25,10,.45))`;
    f.appendChild(sh); return {f, sh}; };
  const clone = img => img.cloneNode(true);
  for (let k = 0; k < n; k++) {
    const front = k === 0 ? (dir > 0 ? oldR : oldL) : blank(), backImg = k === n - 1 ? (dir > 0 ? newL : newR) : blank();
    // the leaf hinges on the spine; the outer half (B) hinges on the inner half's outer edge and is as wide as it
    const leaf = document.createElement("div"); leaf.className = "ll-leaf"; leaf.style.left = dir > 0 ? "50%" : "0"; leaf.style.transformOrigin = origin;
    const A1 = document.createElement("div"), B1 = document.createElement("div"); A1.className = B1.className = "ll-leaf__seg";
    A1.style.transformOrigin = B1.style.transformOrigin = origin; B1.style.width = "100%";
    if (dir > 0) { A1.style.left = "0"; B1.style.left = "100%"; } else { A1.style.left = "50%"; B1.style.left = "-100%"; }
    const h = W / 2;
    // forward: A front = [0,h], B front = [h,W]; A back = new left [h,W], B back = new left [0,h]
    // back:    A front = [h,W], B front = [0,h]; A back = new right [0,h], B back = new right [h,W]
    const fa = face(dir > 0 ? front : clone(front), dir > 0 ? 0 : -h, false), fb = face(dir > 0 ? clone(front) : front, dir > 0 ? -h : 0, false);
    const ba = face(clone(backImg), dir > 0 ? -h : 0, true), bb = face(backImg, dir > 0 ? 0 : -h, true);
    A1.append(fa.f, ba.f, B1); B1.append(fb.f, bb.f); leaf.appendChild(A1); turns.appendChild(leaf);
    const z = -k * .8, delay = k * gap, opt = {duration: dur, delay, easing: N.E.std, fill: "both"};
    anims.push(leaf.animate([{transform: `rotateY(0deg) translateZ(${z}px)`}, {transform: `rotateY(${sgn * 180}deg) translateZ(${z}px)`}], opt));
    anims.push(B1.animate([{transform: "rotateY(0deg)"}, {transform: `rotateY(${sgn * 30}deg)`, offset: .3}, {transform: `rotateY(${sgn * 12}deg)`, offset: .65}, {transform: "rotateY(0deg)"}], opt));
    [fa.sh, fb.sh].forEach(s => anims.push(s.animate([{opacity: 0}, {opacity: .9, offset: .5}, {opacity: .9}], opt)));
    [ba.sh, bb.sh].forEach(s => anims.push(s.animate([{opacity: .9}, {opacity: .9, offset: .5}, {opacity: 0}], opt)));
  }
  const total = {duration: dur + (n - 1) * gap, easing: "linear", fill: "both"};
  anims.push(castLift.animate([{opacity: 0}, {opacity: 1, offset: .25}, {opacity: .25, offset: .6}, {opacity: 0, offset: .82}, {opacity: 0}], total));
  const fin = castLand.animate([{opacity: 0}, {opacity: 0, offset: .5}, {opacity: .9, offset: .86}, {opacity: 0}], total); anims.push(fin);
  fin.onfinish = end;
});

// @@ js-booknav
/* LLNav.bookNav({spread, tabs, crumbs, back, render(ch, path), trail(ch, path) → [{label}], start})
   go(ch, path) turns forward or back (deeper or later = forward), riffles 2–3 leaves when jumping chapters;
   back() goes up one level, refused at a chapter's first page. Keeps the Back plate's reason and tag current. */
N.bookNav = o => {
  const st = {ch: (o.start && o.start.ch) || 0, path: ((o.start && o.start.path) || []).slice()};
  const chrome = () => {
    const tr = o.trail(st.ch, st.path); o.crumbs && o.crumbs.set(tr);
    if (o.back) { const can = st.path.length > 0; o.back.setAttribute("aria-disabled", String(!can));
      o.back.dataset.tip = can ? `Back to ${tr[tr.length - 2].label}` : "Back";
      o.back.dataset.reason = can ? "" : `This is the first page of ${tr[0].label}. Choose a chapter tab, or Esc to close.`;
      o.back.setAttribute("aria-label", can ? `Back to ${tr[tr.length - 2].label}` : "Back (you are on the chapter's first page)"); }
  };
  const draw = () => { o.render(st.ch, st.path); chrome(); };
  const api = {
    get state() { return {ch: st.ch, path: st.path.slice()}; },
    draw,
    go(ch, path = [], via) {
      if (ch === st.ch && path.join("/") === st.path.join("/")) return Promise.resolve(false);
      const dch = ch - st.ch, dir = dch ? Math.sign(dch) : (path.length >= st.path.length ? 1 : -1), leaves = dch ? Math.min(3, Math.abs(dch)) : 1;
      st.ch = ch; st.path = path.slice();
      if (o.tabs && o.tabs.index !== ch) o.tabs.select(ch, "nav", {silent: true, quiet: true});
      S.page(dir); if (leaves > 1) S.riffle(leaves - 1);
      return N.turn(o.spread, {dir, leaves, apply: draw});
    },
    back() { if (!st.path.length) { if (o.back) N.refuse(o.back); else S.denied(); return Promise.resolve(false); }
      return api.go(st.ch, st.path.slice(0, -1), "back"); }
  };
  draw(); return api;
};
})();
/* ▲▲▲ KIT v2 · FAMILY 6 · TABS & NAVIGATION · JS · END ▲▲▲ */

/* =====================================================================
   F5. TOGGLES & LEVERS · window.Kit.tg (LL.toggles) · from components/toggles.html
   ===================================================================== */
/* ==== KIT v2 · TOGGLES & LEVERS · JS · BEGIN ===================================
   API (window.Kit.tg):
     Kit.tg.hydrate(root?)              draw the parts into bare shells and wire behaviour (idempotent; runs on DOMContentLoaded)
     Kit.tg.get(el)                     switch / checkbox → true | false | "mixed";  group → data-value of the checked item
     Kit.tg.set(el, value, {user})      set without (default) or with sound + ll-change
     Kit.tg.lock(el|row, reason) / Kit.tg.unlock(el|row)   a preset holds the control, with its reason in words ("Held by the Clean City preset") (§0, §8.7)
     Kit.tg.refuse(el)                  denied + shake (or a 2-pulse rim under reduced motion) + the reason tag
     Kit.tg.press(el, {down, commit, cancel})   the §2.3 press cycle: seat on down, commit on up inside, cancel otherwise
     Kit.tg.sfx                         snap(off) · takeup() · seat() · chock() · pop() · detent(heavy) · pen()
   Events: every control dispatches `ll-change` (bubbles) with detail {value, el, user:true}.
   Markup (minimal shells; hydrate adds the parts):
     <button class="ll-tumbler" role="switch" aria-checked="true" aria-label="Sound" id="…"></button>
     <button class="ll-hlever" aria-checked="false" id="…" data-on="Loan shark open" data-off="Harbour closed"><span class="ll-hlever__name">The Harbourmaster</span></button>
     <button class="ll-ballot" role="checkbox|radio" aria-checked="false" id="…"><span class="ll-ballot__txt"><b>Label</b><small>Hint</small></span></button>
     <div class="ll-regkeys|ll-pushbank|ll-rotary|ll-ballots" role="radiogroup" aria-label="…"> <button role="radio" data-value="…" aria-checked="…">…</button> … </div>
     <div class="ll-setrow" data-default="true"><div class="ll-setrow__txt"><span class="ll-setrow__label">…</span><span class="ll-setrow__hint">…</span></div><div class="ll-setrow__ctl">CONTROL</div></div>
   ================================================================================ */
(() => {
"use strict";
const Kit = window.Kit = window.Kit || {};
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const RM = () => !!(Kit.reduced || document.documentElement.classList.contains("ll-rm") || matchMedia("(prefers-reduced-motion: reduce)").matches);
const isDis = el => el.getAttribute("aria-disabled") === "true";
const emit = (el, value, extra = {}) => el.dispatchEvent(new CustomEvent("ll-change", {bubbles: true, detail: Object.assign({value, el, user: true}, extra)}));

/* ---------- sound: new voices on the kit bus (§3.4, §3.5). Silent until the kit's first-input audio start. ---------- */
const au = () => { const a = Kit.audio; return a && a.c && a.noise && a.sfx && !a.muted ? a : null; };
const rnd = (a, b) => a + Math.random() * (b - a);
const pv = () => rnd(.96, 1.04);                               /* pitch ±4% */
const gv = () => Math.pow(10, rnd(-1.5, 1.5) / 20);            /* gain ±1.5 dB */
const lastT = {}; let burst = [];
const gate = (k, ms = 35) => { const n = performance.now(); if (n - (lastT[k] || 0) < ms) return false;
  burst = burst.filter(t => n - t < 100); if (burst.length >= 3) return false; burst.push(n); lastT[k] = n; return true; };   /* §3.7 */
function env(g, t, a, p, d) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(p, t + a); g.gain.exponentialRampToValueAtTime(.0001, t + a + d); }
function nz(A, t, d, type, f, q, p) { const c = A.c, s = c.createBufferSource(); s.buffer = A.noise; s.playbackRate.value = rnd(.9, 1.1);
  const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const g = c.createGain(); env(g, t, .001, p, d);
  s.connect(fl).connect(g).connect(A.sfx); s.start(t, Math.random() * 1.5); s.stop(t + d + .05); return fl; }
function tn(A, t, type, f0, f1, d, p, a = .002) { const c = A.c, o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t);
  if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + d); const g = c.createGain(); env(g, t, a, p, d); o.connect(g).connect(A.sfx); o.start(t); o.stop(t + a + d + .05); }
const sfx = {
  /* Bakelite over-centre snap: dry 4 ms crack + a 6 kHz tink 15 ms later. OFF pitched 6% lower. */
  snap(off) { const A = au(); if (!A || !gate("snap")) return; const t = A.c.currentTime + .002, p = pv() * (off ? .94 : 1), g = gv();
    nz(A, t, .004, "bandpass", 2900 * p, 1.1, .62 * g); nz(A, t, .014, "highpass", 1800 * p, .7, .16 * g);
    tn(A, t, "triangle", 430 * p, 170, .03, .14 * g); tn(A, t + .015, "sine", 6000 * p, 0, .02, .03 * g); },
  /* the spring taking up under the thumb (pointerdown on a switch): very quiet */
  takeup() { const A = au(); if (!A || !gate("takeup", 60)) return; const t = A.c.currentTime + .002; nz(A, t, .006, "bandpass", 3300 * pv(), 2, .05 * gv()); },
  /* a key seating home */
  seat() { const A = au(); if (!A || !gate("seat")) return; const t = A.c.currentTime + .002, g = gv(); tn(A, t, "sine", 300 * pv(), 0, .015, .26 * g); nz(A, t, .01, "lowpass", 900, .7, .26 * g); },
  /* primary brass key (register "chock") */
  chock() { const A = au(); if (!A || !gate("chock")) return; const t = A.c.currentTime + .002, g = gv(), p = pv(); nz(A, t, .008, "bandpass", 2500 * p, 5, .5 * g); tn(A, t, "sine", 140 * p, 90, .04, .5 * g); },
  /* an interlocked key springing back up */
  pop() { const A = au(); if (!A || !gate("pop")) return; const t = A.c.currentTime + .002, g = gv(); tn(A, t, "triangle", 720 * pv(), 1250, .026, .07 * g); nz(A, t, .006, "bandpass", 3400, 2, .11 * g); },
  /* rotary detent; heavy = the seat at rest */
  detent(heavy) { const A = au(); if (!A || !gate("detent", 40)) return; const t = A.c.currentTime + .002, p = pv(), g = gv();
    nz(A, t, .012, "bandpass", 4200 * p, 3, (heavy ? .24 : .15) * g); tn(A, t, "sine", (heavy ? 1300 : 1800) * p, 0, .02, (heavy ? .06 : .035) * g);
    if (heavy) tn(A, t, "sine", 210 * p, 110, .045, .2 * g); },
  pen() { Kit.sfx && Kit.sfx.tick && Kit.sfx.tick(1.4); },
  lever() { Kit.sfx && Kit.sfx.lever && Kit.sfx.lever(); },
  click(v) { Kit.sfx && Kit.sfx.click && Kit.sfx.click(v); },
  tick(v) { Kit.sfx && Kit.sfx.tick && Kit.sfx.tick(v); },
  denied() { Kit.sfx && Kit.sfx.denied && Kit.sfx.denied(); }
};

/* ---------- refusal (§2.3 refused, §2.5 small shake; reduced motion: a rim flash) ---------- */
function refuse(el, shakeEl) {
  sfx.denied(); const t = shakeEl || el;
  if (RM() || !t.animate) { t.classList.remove("ll-tg-refused"); void t.offsetWidth; t.classList.add("ll-tg-refused"); setTimeout(() => t.classList.remove("ll-tg-refused"), 1100); }
  else t.animate([{translate: "0 0"}, {translate: "-5px 0"}, {translate: "4px 0"}, {translate: "-3px 0"}, {translate: "1.5px 0"}, {translate: "0 0"}], {duration: 300, easing: "cubic-bezier(.2,.8,.2,1)"});
  const tipT = el.closest("[data-tip]"); if (tipT && Kit.showTag) Kit.showTag(tipT);
}

/* ---------- the press cycle (§2.3, §16): down = seat + sound; up inside = commit; anything else = cancel ---------- */
function press(el, o = {}) {
  let armed = false;
  const blocked = () => isDis(el) || (o.blocked && o.blocked());
  const dn = e => { if (blocked()) { (o.refuse || refuse)(el); return false; } armed = true; el.classList.remove("is-up"); el.classList.add("is-down"); o.down && o.down(e); return true; };
  const up = (commit, e) => { if (!armed) return; armed = false; el.classList.remove("is-down"); el.classList.add("is-up"); clearTimeout(el._upT);
    el._upT = setTimeout(() => el.classList.remove("is-up"), 260); if (commit) o.commit && o.commit(e); else o.cancel && o.cancel(e); };
  el.addEventListener("pointerdown", e => { if (e.button !== 0) return; if (dn(e)) { try { el.setPointerCapture(e.pointerId); } catch (_) {} } });
  el.addEventListener("pointerup", e => { if (!armed) return; const r = el.getBoundingClientRect();
    up(e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom, e); });
  el.addEventListener("pointercancel", () => up(false));
  el.addEventListener("keydown", e => {
    if (e.key === " " || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); if (e.repeat) return;
      if (e.key === " ") dn(e); else if (dn(e)) up(true, e); }
    else if (e.key === "Escape" && armed) { e.preventDefault(); e.stopPropagation(); up(false); }
  });
  el.addEventListener("keyup", e => { if (e.key === " ") { e.preventDefault(); up(true, e); } });
  el.addEventListener("blur", () => up(false));
  /* assistive tech and el.click() arrive as a click with detail 0 */
  el.addEventListener("click", e => { if (e.detail !== 0 || armed) return; if (blocked()) { (o.refuse || refuse)(el); return; } o.commit && o.commit(e); });
}

/* ---------- parts ---------- */
const ONOFF = `<span class="ll-onoff" aria-hidden="true"><span class="ll-onoff__glass"><span class="ll-onoff__drum"><i class="on">ON</i><i class="off">OFF</i></span></span></span>`;
/* a preset holds a rule: a small red wax seal (never a padlock; nothing in the city is locked) */
const SEAL = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8.9 0.9 Q9.8 1.3 10.8 1.4 Q11.8 1.5 12.3 2.3 Q12.9 3.1 13.8 3.6 Q14.6 4.2 14.4 5.3 Q14.3 6.3 15.0 7.2 Q15.7 8.0 15.2 8.9 Q14.7 9.8 14.6 10.8 Q14.5 11.7 13.6 12.2 Q12.7 12.7 12.3 13.7 Q11.9 14.8 10.8 14.6 Q9.7 14.4 8.9 15.0 Q8.0 15.6 7.1 15.1 Q6.2 14.7 5.2 14.6 Q4.3 14.5 3.7 13.7 Q3.1 12.9 2.2 12.4 Q1.4 11.8 1.6 10.7 Q1.7 9.7 1.0 8.8 Q0.3 8.0 0.8 7.1 Q1.3 6.2 1.4 5.2 Q1.5 4.3 2.4 3.8 Q3.3 3.3 3.7 2.3 Q4.1 1.2 5.2 1.4 Q6.3 1.6 7.1 1.0 Q8.0 0.4 8.9 0.9 Z" fill="currentColor"/><circle cx="8" cy="8" r="4.4" fill="none" stroke="rgba(255,236,214,.55)" stroke-width="1"/><path d="M8 5.6 L8.7 7.3 L10.4 7.4 L9.1 8.5 L9.5 10.2 L8 9.3 L6.5 10.2 L6.9 8.5 L5.6 7.4 L7.3 7.3 Z" fill="rgba(255,236,214,.7)"/></svg>`;
const RESET = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 9.5 A7.5 7.5 0 1 1 5 14.5"/><path d="M4.5 4.5 V9.8 H9.8"/></svg>`;
const BOX = `<span class="ll-ballot__box" aria-hidden="true"><svg viewBox="0 0 28 28"><rect class="ll-ballot__ground" x="2.2" y="2.2" width="23.6" height="23.6"/>
  <path class="ll-ballot__rule" d="M1 2.7 L27.1 2.2 M25.9 1 L25.6 27.2 M27 25.7 L1.1 26 M2.5 27.1 L2.8 1.1"/>
  <g class="ll-ballot__x"><circle class="ll-ballot__blot" cx="3.1" cy="4.1" r="1.75"/>
    <path class="s1" pathLength="1" d="M3.1 4.1 C9.4 9.2 16.2 17.4 27.9 27.6"/><path class="s1 h" pathLength="1" d="M4.1 3.5 C10.2 8.6 16.9 16.6 28.2 26.6"/>
    <path class="s2" pathLength="1" d="M26.6 1.3 C19.6 9.4 12 18.2 2.1 28.3"/><path class="s2 h" pathLength="1" d="M25.6 1.6 C18.8 9 11.4 17.4 1.6 27.4"/></g>
  <path class="ll-ballot__dash" pathLength="1" d="M7.6 15.2 C11.2 14.3 15.8 14.6 20.9 13.3"/></svg></span>`;
const RING = `<span class="ll-ballot__box" aria-hidden="true"><svg viewBox="0 0 28 28"><circle class="ll-ballot__ground" cx="14" cy="14" r="11.6"/>
  <path class="ll-ballot__rule" d="M14.6 2.3 C21.2 2.2 25.9 7.2 25.8 14 C25.7 20.9 20.8 25.9 13.9 25.8 C7.1 25.7 2.2 20.7 2.3 14 C2.4 7.6 7 2.6 13.2 2.2 L15.4 2.4"/>
  <path class="ll-ballot__dot" d="M14.6 7.1 C18.9 7 21.4 10.2 21 14.4 C20.6 18.6 17.4 21.2 13.4 20.9 C9.5 20.6 7 17.5 7.3 13.6 C7.6 9.9 10.4 7.2 14.6 7.1 Z M19.6 9.1 C20.5 8.4 21.4 8.6 21.2 9.4 C21 10 20.2 10.1 19.6 9.1 Z"/></svg></span>`;

function ensureDefs() {
  if (document.getElementById("ll-tg-defs")) return;
  const d = document.createElement("div"); d.id = "ll-tg-defs"; d.setAttribute("aria-hidden", "true"); d.style.cssText = "position:absolute;width:0;height:0;overflow:hidden";
  d.innerHTML = `<svg width="0" height="0"><filter id="ll-tg-ink" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="2" seed="7" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="1.7"/></filter></svg>`;
  (document.body || document.documentElement).appendChild(d);
}

/* ---------- switches: tumbler + house lever ---------- */
const isOn = el => el.getAttribute("aria-checked") === "true";
function paintLever(el) {
  const st = el.querySelector(".ll-hlever__state"); if (st) st.textContent = isOn(el) ? (el.dataset.on || "On") : (el.dataset.off || "Off");
  const why = el.querySelector(".ll-hlever__why"); if (why) why.textContent = el.dataset.lockReason || "";
}
function setSwitch(el, on, o = {}) {
  on = !!on; const was = isOn(el); el.setAttribute("aria-checked", String(on));
  if (el._tg === "lever") paintLever(el);
  if (!o.user || was === on) return;
  if (el._tg === "lever") { sfx.lever(); const k = el.querySelector(".ll-hlever__knob i");
    if (k && k.animate && !RM()) k.animate([{transform: "scale(1)"}, {transform: "scale(1.22)", offset: .45}, {transform: "scale(1)"}], {duration: 220, easing: "cubic-bezier(.4,0,.2,1)"}); }
  else sfx.snap(!on);
  emit(el, on, {checked: on});
}
function tumbler(el) {
  if (el._tg) return; el._tg = "tumbler";
  if (!el.querySelector(".ll-tumbler__rose")) el.insertAdjacentHTML("afterbegin",
    `<span class="ll-tumbler__rose" aria-hidden="true"><i class="ll-tumbler__screw l"></i><i class="ll-tumbler__screw r"></i><span class="ll-tumbler__dolly"><i class="ll-tumbler__shaft"></i></span><i class="ll-tumbler__boss"></i><span class="ll-tumbler__dolly"><i class="ll-tumbler__ball"></i></span></span>${ONOFF}`);
  if (el.tagName === "BUTTON") el.type = "button";
  if (el.classList.contains("is-static")) { el.removeAttribute("role"); el.setAttribute("aria-hidden", "true"); el.tabIndex = -1; return; }
  el.setAttribute("role", "switch"); el.tabIndex = 0; if (!el.hasAttribute("aria-checked")) el.setAttribute("aria-checked", "false");
  press(el, {down: () => sfx.takeup(), commit: () => setSwitch(el, !isOn(el), {user: true})});
}
function lever(el) {
  if (el._tg) return; el._tg = "lever";
  if (!el.querySelector(".ll-hlever__plate")) el.insertAdjacentHTML("afterbegin",
    `<span class="ll-hlever__plate" aria-hidden="true"><span class="ll-hlever__lbl on">ON</span><span class="ll-hlever__lbl off">OFF</span>
      <span class="ll-hlever__esc"><i class="ll-hlever__screw t"></i><i class="ll-hlever__screw b"></i><i class="ll-hlever__slot"></i>
      <span class="ll-hlever__arm"><i class="ll-hlever__shaft"></i><span class="ll-hlever__knob"><i></i></span></span><i class="ll-hlever__pivot"></i></span>${ONOFF}</span>`);
  if (!el.querySelector(".ll-hlever__note")) el.insertAdjacentHTML("beforeend",
    `<span class="ll-hlever__note"><span class="ll-hlever__state"></span><span class="ll-hlever__lock">${SEAL}<span class="ll-hlever__why"></span></span></span>`);
  if (el.tagName === "BUTTON") el.type = "button";
  el.setAttribute("role", "switch"); el.tabIndex = 0; if (!el.hasAttribute("aria-checked")) el.setAttribute("aria-checked", "false");
  const nm = el.querySelector(".ll-hlever__name"); if (nm && !el.hasAttribute("aria-label") && !el.hasAttribute("aria-labelledby")) { nm.id = nm.id || el.id + "-name"; el.setAttribute("aria-labelledby", nm.id); }
  const note = el.querySelector(".ll-hlever__note"); if (note) { note.id = note.id || el.id + "-note"; el.setAttribute("aria-describedby", note.id); }
  paintLever(el);
  press(el, {down: () => sfx.tick(.4), commit: () => setSwitch(el, !isOn(el), {user: true})});
}

/* ---------- ballots (paper checkboxes and radios) ---------- */
function syncParent(parent) {
  const kids = (parent.getAttribute("aria-controls") || "").split(/\s+/).map(id => document.getElementById(id)).filter(Boolean);
  if (!kids.length) return; const on = kids.filter(isOn).length;
  parent.setAttribute("aria-checked", on === 0 ? "false" : on === kids.length ? "true" : "mixed");
}
function ballot(el) {
  if (el._tg) return; el._tg = "ballot";
  const radio = el.getAttribute("role") === "radio";
  if (!el.querySelector(".ll-ballot__box")) el.insertAdjacentHTML("afterbegin", radio ? RING : BOX);
  /* a stable hand: each box leans its mark by −6°…+4°, derived from the id so it never changes between visits */
  const hsh = Array.from(el.id || el.textContent || "").reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7);
  el.querySelector(".ll-ballot__box").style.setProperty("--tilt", ((Math.abs(hsh) % 11) - 6) + "deg");
  if (!el.querySelector(".ll-ballot__why") && el.dataset.why) { const t = el.querySelector(".ll-ballot__txt"); if (t) t.insertAdjacentHTML("beforeend", `<span class="ll-ballot__why">${el.dataset.why}</span>`); }
  if (el.tagName === "BUTTON") el.type = "button"; if (!el.hasAttribute("aria-checked")) el.setAttribute("aria-checked", "false");
  if (radio) return; /* radios are wired by their group */
  el.tabIndex = 0;
  press(el, {commit: () => {
    const parentOf = document.querySelector(`[aria-controls~="${el.id}"]`);
    if (el.hasAttribute("aria-controls")) { const next = !isOn(el);
      (el.getAttribute("aria-controls") || "").split(/\s+/).forEach(id => { const k = document.getElementById(id); if (k && !isDis(k)) k.setAttribute("aria-checked", String(next)); });
      syncParent(el); }
    else el.setAttribute("aria-checked", String(!isOn(el)));
    if (parentOf) syncParent(parentOf);
    sfx.pen(); emit(el, isOn(el), {checked: el.getAttribute("aria-checked")});
  }});
}

/* ---------- radio groups: regkeys, pushbank, ballots, rotary ---------- */
const items = g => $$(":scope > [role='radio'], :scope > .ll-rotary__pos", g).filter(b => b.getAttribute("role") === "radio");
const rotGeo = g => g.classList.contains("ll-rotary--sm") ? {w: 340, h: 232, cx: 170, cy: 142, R: 112, t0: 52, t1: 66, arc: 74, span4: 150} : {w: 420, h: 290, cx: 210, cy: 168, R: 128, t0: 66, t1: 84, arc: 92, span4: 132};
function rotaryAngles(g) {
  const its = items(g), n = its.length, span = +(g.dataset.span || (n <= 2 ? 70 : n === 3 ? 100 : rotGeo(g).span4));
  return its.map((b, i) => n === 1 ? 0 : -span / 2 + span * i / (n - 1));
}
function select(g, b, o = {}) {
  const its = items(g), prev = its.find(isOn); if (o.focus) quietFocus();
  if (prev === b) { if (o.user && g._kind === "rotary") sfx.detent(true); return; }
  its.forEach(x => { const on = x === b; x.setAttribute("aria-checked", String(on)); x.tabIndex = on ? 0 : -1; });
  if (o.focus) b.focus({preventScroll: true});
  if (g._kind === "rotary") turnRotary(g, its.indexOf(b), o.user, prev ? its.indexOf(prev) : -1);
  if (!o.user) return;
  if (g._kind === "regkeys") { if (prev) setTimeout(() => sfx.pop(), 30); }
  else if (g._kind === "pushbank") { if (prev) setTimeout(() => sfx.pop(), 45); }
  else if (g._kind === "ballots") sfx.pen();
  emit(g, b.dataset.value || b.id, {item: b});
}
function turnRotary(g, i, user, from) {
  const a = rotaryAngles(g)[i] || 0; g.style.setProperty("--a", a + "deg");
  if (user && from >= 0) { const steps = Math.abs(i - from); for (let k = 0; k < steps; k++) setTimeout(() => sfx.detent(k === steps - 1), k * 45); }
}
function group(g, kind) {
  if (g._tg) return; g._tg = "group"; g._kind = kind; g.setAttribute("role", "radiogroup");
  const its = items(g);
  its.forEach(b => {
    if (b.tagName === "BUTTON") b.type = "button";
    if (kind === "regkeys") b.classList.add("ll-regkey");
    if (kind === "pushbank" && !b.classList.contains("ll-pushkey")) {
      b.classList.add("ll-pushkey"); const legend = b.innerHTML; b.innerHTML = `<span class="ll-pushkey__card">${legend}</span><span class="ll-pushkey__well" aria-hidden="true"><span class="ll-pushkey__top"><i class="ll-tg-sweep"></i></span></span><span class="ll-pushkey__tell" aria-hidden="true"></span>`; }
    if (kind === "ballots") ballot(b);
    if (!b.hasAttribute("aria-checked")) b.setAttribute("aria-checked", "false");
    press(b, {
      down: () => { if (isOn(b)) return; if (kind === "regkeys") sfx.click(); else if (kind === "pushbank") sfx.chock(); else if (kind === "rotary") sfx.tick(.5); },
      commit: () => select(g, b, {user: true, focus: kind !== "ballots" || document.activeElement === b}),
      blocked: () => isDis(g)
    });
  });
  const cur = its.find(isOn) || its.find(b => !isDis(b)); its.forEach(b => b.tabIndex = b === cur ? 0 : -1);
  g.addEventListener("keydown", e => {
    const d = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[e.key]; const ends = e.key === "Home" || e.key === "End";
    if (!d && !ends) return; const all = items(g), en = all.filter(b => !isDis(b)), i = en.indexOf(document.activeElement); if (i < 0) return;
    e.preventDefault(); e.stopPropagation(); if (isDis(g)) { refuse(g); return; }
    let n = ends ? (e.key === "Home" ? 0 : en.length - 1) : i + d;
    if (kind === "rotary") { if (n < 0 || n >= en.length) { sfx.denied(); return; } }   /* a rotary switch has end stops */
    else n = (n + en.length) % en.length;
    if (kind !== "ballots" || true) { const b = en[n]; if (kind === "regkeys") sfx.click(); else if (kind === "pushbank") sfx.chock(); select(g, b, {user: true, focus: true}); }
  });
  if (kind === "rotary") rotary(g);
}
function rotary(g) {
  const its = items(g); its.forEach(b => b.classList.add("ll-rotary__pos"));
  if (!g.querySelector(".ll-rotary__plate")) {
    const G = rotGeo(g), angs = rotaryAngles(g), cx = G.cx, cy = G.cy;
    const ticks = angs.map(a => { const r = Math.PI * a / 180, s = Math.sin(r), c = Math.cos(r);
      return `<path d="M${(cx + G.t0 * s).toFixed(1)} ${(cy - G.t0 * c).toFixed(1)} L${(cx + G.t1 * s).toFixed(1)} ${(cy - G.t1 * c).toFixed(1)}" stroke="#2a1c0a" stroke-width="3" stroke-linecap="round"/>
        <path d="M${(cx + G.t0 * s).toFixed(1)} ${(cy - G.t0 * c + 1).toFixed(1)} L${(cx + G.t1 * s).toFixed(1)} ${(cy - G.t1 * c + 1).toFixed(1)}" stroke="rgba(255,238,185,.55)" stroke-width="1" stroke-linecap="round"/>`; }).join("");
    const a0 = (angs[0] - 6) * Math.PI / 180, a1 = (angs[angs.length - 1] + 6) * Math.PI / 180, R = G.arc;
    const arc = `<path d="M${(cx + R * Math.sin(a0)).toFixed(1)} ${(cy - R * Math.cos(a0)).toFixed(1)} A${R} ${R} 0 0 1 ${(cx + R * Math.sin(a1)).toFixed(1)} ${(cy - R * Math.cos(a1)).toFixed(1)}" fill="none" stroke="#2a1c0a" stroke-width="1.4" opacity=".7"/>`;
    g.insertAdjacentHTML("afterbegin", `<span class="ll-rotary__plate" aria-hidden="true"><svg viewBox="0 0 ${G.w} ${G.h}">${arc}${ticks}</svg><i class="ll-rotary__screw l"></i><i class="ll-rotary__screw r"></i>
      ${g.dataset.title ? `<span class="ll-rotary__title">${g.dataset.title}</span>` : ""}</span>
      <span class="ll-rotary__knob" aria-hidden="true"><span class="ll-rotary__rot"></span><span class="ll-rotary__gloss"></span></span>`);
    angs.forEach((a, i) => { const r = Math.PI * a / 180, R2 = +(g.dataset.radius || G.R); its[i].style.setProperty("--x", (cx + R2 * Math.sin(r)).toFixed(1) + "px"); its[i].style.setProperty("--y", (cy - R2 * Math.cos(r) - 8).toFixed(1) + "px"); });
  }
  const cur = its.findIndex(isOn); g.style.setProperty("--a", (rotaryAngles(g)[Math.max(0, cur)] || 0) + "deg");
  const knob = g.querySelector(".ll-rotary__knob"); let drag = null;
  const nearest = (e) => { const r = knob.getBoundingClientRect(), x = e.clientX - (r.left + r.width / 2), y = e.clientY - (r.top + r.height / 2);
    const ang = Math.atan2(x, -y) * 180 / Math.PI, angs = rotaryAngles(g); let best = 0, bd = 1e9;
    angs.forEach((a, i) => { const d = Math.abs(a - ang); if (d < bd && !isDis(items(g)[i])) { bd = d; best = i; } }); return best; };
  knob.addEventListener("pointerdown", e => { if (e.button !== 0) return; if (isDis(g)) { refuse(g); return; }
    drag = {x: e.clientX, y: e.clientY, moved: false}; knob.classList.add("is-down"); try { knob.setPointerCapture(e.pointerId); } catch (_) {} sfx.tick(.5); });
  knob.addEventListener("pointermove", e => { if (!drag) return; if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;   /* §6.3: 5 px before a drag */
    drag.moved = true; g.classList.add("is-dragging"); const i = nearest(e), its2 = items(g); if (!isOn(its2[i])) select(g, its2[i], {user: true}); });
  const end = (commit) => { if (!drag) return; knob.classList.remove("is-down"); g.classList.remove("is-dragging");
    if (commit && !drag.moved) { const its2 = items(g), en = its2.filter(b => !isDis(b)); const i = en.findIndex(isOn); select(g, en[(i + 1) % en.length], {user: true}); }
    else if (drag.moved) sfx.seat(); drag = null; };
  knob.addEventListener("pointerup", () => end(true)); knob.addEventListener("pointercancel", () => end(false));
  knob.addEventListener("wheel", e => { if (isDis(g)) return; e.preventDefault(); const its2 = items(g).filter(b => !isDis(b)), i = its2.findIndex(isOn), n = i + (e.deltaY > 0 ? 1 : -1);
    if (n < 0 || n >= its2.length) return; select(g, its2[n], {user: true}); }, {passive: false});
}

/* ---------- keyboard focus speaks (§2.3 focus-visible: tick(.5) at nav volume) ----------
   Only for keyboard focus (:focus-visible), and never when the focus move is itself a selection that already made its sound. */
let quietUntil = 0; const quietFocus = () => { quietUntil = performance.now() + 120; if (window.LL && LL.quietFocus) LL.quietFocus(120); };
const FOCUSABLE = ".ll-tumbler, .ll-hlever, .ll-ballot, .ll-regkey, .ll-pushkey, .ll-rotary__pos, .ll-setrow__reset";
/* kit v2: the keyboard-focus tick lives in the core (LL C0.3); quietFocus() silences it */

/* ---------- settings rows ---------- */
const ctlOf = row => row.querySelector(".ll-tumbler, .ll-hlever, .ll-regkeys, .ll-pushbank, .ll-rotary, .ll-ballots, .ll-ballot[role='checkbox']");
function get(el) { if (!el) return null; if (el._tg === "group" || el.getAttribute("role") === "radiogroup") { const b = items(el).find(isOn); return b ? (b.dataset.value || b.id) : null; }
  const v = el.getAttribute("aria-checked"); return v === "mixed" ? "mixed" : v === "true"; }
function set(el, v, o = {}) {
  if (el._tg === "group") { const b = items(el).find(x => (x.dataset.value || x.id) === String(v)); if (b) select(el, b, {user: !!o.user}); }
  else if (el._tg === "tumbler" || el._tg === "lever") setSwitch(el, v === true || v === "true", {user: !!o.user});
  else { el.setAttribute("aria-checked", String(v)); if (o.user) { sfx.pen(); emit(el, v); } }
  const row = el.closest(".ll-setrow"); if (row) markRow(row);
}
function markRow(row) { const c = ctlOf(row); if (!c || !row.hasAttribute("data-default")) return; row.classList.toggle("is-changed", !row.classList.contains("is-locked") && String(get(c)) !== row.dataset.default); }
function setrow(row) {
  if (row._tg) return; row._tg = "row"; const c = ctlOf(row); if (!c) return;
  if (!row.querySelector(".ll-setrow__tick")) row.insertAdjacentHTML("afterbegin", `<span class="ll-setrow__tick" aria-hidden="true">✓</span>`);
  const txt = row.querySelector(".ll-setrow__txt");
  if (txt && !txt.querySelector(".ll-setrow__why")) txt.insertAdjacentHTML("beforeend", `<span class="ll-setrow__why">${SEAL}<span></span></span>`);
  if (!row.querySelector(".ll-setrow__lead")) txt.insertAdjacentHTML("afterend", `<span class="ll-setrow__lead" aria-hidden="true"></span>`);
  if (!row.querySelector(".ll-setrow__reset") && row.hasAttribute("data-default")) {
    const lbl = row.querySelector(".ll-setrow__label"); const def = row.dataset.default;
    row.insertAdjacentHTML("beforeend", `<button type="button" class="ll-setrow__reset" id="${(c.id || "row") + "-reset"}" aria-label="Restore the default for ${lbl ? lbl.textContent : "this setting"}" data-tip="Restore the default" data-tip-d="Back to: ${row.dataset.defaultLabel || def}">${RESET}</button>`);
    const rb = row.querySelector(".ll-setrow__reset");
    press(rb, {down: () => sfx.click(), commit: () => { set(c, def === "true" ? true : def === "false" ? false : def, {user: true}); markRow(row); quietFocus(); (c._tg === "group" ? items(c).find(isOn) : c).focus({preventScroll: true}); }});
  }
  const lab = row.querySelector(".ll-setrow__label"), hint = row.querySelector(".ll-setrow__hint");
  if (lab && (c._tg === "tumbler" || c._tg === "group")) { lab.id = lab.id || (c.id || "row") + "-lbl"; if (!c.hasAttribute("aria-label")) c.setAttribute("aria-labelledby", lab.id); }
  if (hint) { hint.id = hint.id || (c.id || "row") + "-hint"; c.setAttribute("aria-describedby", hint.id); }
  /* the whole row is the hit area for a switch (§8.7) */
  if (c._tg === "tumbler" || (c.classList.contains("ll-ballot") && c.getAttribute("role") === "checkbox")) {
    row.classList.add("is-rowclick");
    row.addEventListener("click", e => { if (e.target.closest("button, [role='radio'], [role='switch'], [role='checkbox'], a, input")) return;
      if (isDis(c)) { refuse(c); return; } quietFocus(); c.focus({preventScroll: true});
      if (c._tg === "tumbler") setSwitch(c, !isOn(c), {user: true}); else c.click(); });
  } else row.addEventListener("click", e => { if (e.target.closest("button, a, input")) return; const f = c._tg === "group" ? (items(c).find(isOn) || items(c)[0]) : c; f && f.focus({preventScroll: true}); });
  row.addEventListener("ll-change", () => markRow(row));
  if (row.dataset.locked) lock(row, row.dataset.locked);
  markRow(row);
}
function lock(t, reason) {
  const row = t.classList.contains("ll-setrow") ? t : t.closest(".ll-setrow"), c = row ? ctlOf(row) : t;
  const targets = c._tg === "group" ? [c, ...items(c)] : [c];
  targets.forEach(x => { x.setAttribute("aria-disabled", "true"); x.setAttribute("data-tip", "Held"); x.setAttribute("data-tip-d", reason); });
  if (c._tg === "lever") { c.dataset.lockReason = reason; paintLever(c); }
  if (row) { row.classList.add("is-locked"); const w = row.querySelector(".ll-setrow__why > span"); if (w) w.textContent = reason; markRow(row); }
}
function unlock(t) {
  const row = t.classList.contains("ll-setrow") ? t : t.closest(".ll-setrow"), c = row ? ctlOf(row) : t;
  const targets = c._tg === "group" ? [c, ...items(c)] : [c];
  targets.forEach(x => { x.removeAttribute("aria-disabled"); x.removeAttribute("data-tip"); x.removeAttribute("data-tip-d"); });
  if (c._tg === "lever") { delete c.dataset.lockReason; paintLever(c); }
  if (row) { row.classList.remove("is-locked"); markRow(row); }
}

function hydrate(root = document) {
  ensureDefs();
  $$(".ll-tumbler", root).forEach(tumbler);
  $$(".ll-hlever", root).forEach(lever);
  $$(".ll-ballot[role='checkbox']", root).forEach(ballot);
  $$(".ll-regkeys", root).forEach(g => group(g, "regkeys"));
  $$(".ll-pushbank", root).forEach(g => group(g, "pushbank"));
  $$(".ll-ballots[role='radiogroup']", root).forEach(g => group(g, "ballots"));
  $$(".ll-rotary", root).forEach(g => group(g, "rotary"));
  $$("[aria-controls].ll-ballot", root).forEach(syncParent);
  $$(".ll-setrow", root).forEach(setrow);
  $$(".ll-hlever[data-lock-reason]", root).forEach(l => lock(l, l.dataset.lockReason));
}
Kit.tg = {hydrate, get, set, lock, unlock, refuse, press, sfx};
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => hydrate()); else hydrate();
})();
/* ==== KIT v2 · TOGGLES & LEVERS · JS · END ===================================== */

/* =====================================================================
   F6. SLIDERS, STEPPERS & AMOUNTS · window.LLNum (LL.num) · from components/number-inputs.html
   ===================================================================== */
/* =====================================================================================
   BEGIN KIT v2 · NUMBER INPUTS (JS) — window.LLNum
   No dependencies. Every factory takes a host element (with a stable id) and an options
   object, writes its own markup, and returns a small controller:
       { el, get value, set(v,{silent}), setMax(m), disable(reason|false), ... }
   Events bubble from the host: "ll-input" (live), "ll-change" (settled / committed),
   "ll-refused" (a press on a disabled control or a push past a limit).
   Sound: LLNum.sfx (Web Audio, starts on the first pointerdown/keydown, §3.1.7).
   ===================================================================================== */
(() => {
"use strict";
const N = window.LLNum = window.LLNum || {};
const root = document.documentElement;
const clamp = N.clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const later = (fn, ms) => setTimeout(fn, ms);

/* ---------- calm motion: prefers-reduced-motion OR <html data-motion="calm"> (§2.7) ---------- */
const mq = matchMedia("(prefers-reduced-motion: reduce)");
const applyCalm = () => root.classList.toggle("ll-rm", mq.matches || root.dataset.motion === "calm");
N.setCalm = on => { root.dataset.motion = on ? "calm" : "full"; applyCalm(); };
if (mq.addEventListener) mq.addEventListener("change", applyCalm);
applyCalm();
Object.defineProperty(N, "calm", {get: () => root.classList.contains("ll-rm")});

/* ---------- money: ƒ1,575 · a true minus (U+2212) · full figures (§12.3) ---------- */
N.fmt = (v, o = {}) => {
  const dp = o.dp == null ? 0 : o.dp;
  const s = Math.abs(v).toLocaleString("en-GB", {minimumFractionDigits: dp, maximumFractionDigits: dp});
  return (v < 0 || (o.neg && v !== 0) ? "−" : (o.sign && v > 0 ? "+" : "")) + (o.prefix == null ? "ƒ" : o.prefix) + s;
};
/* wrap money and figures in .ll-fig so Fell's old-style digits never read as letters ("ƒ5oo") */
N.figs = s => esc(s).replace(/[−+]?ƒ?\d[\d,.]*%?/g, m => `<span class="ll-fig">${m}</span>`);
N.parse = s => { const d = String(s).replace(/[^\d]/g, ""); return d ? +d.slice(0, 9) : 0; };

/* ---------- modifier state (held ⇧ / ⌥ change a stepper's stride, §8.10) ---------- */
N.mods = {shift: false, alt: false};
const modSync = e => { N.mods.shift = e.shiftKey; N.mods.alt = e.altKey; };
addEventListener("keydown", modSync, true); addEventListener("keyup", modSync, true);
addEventListener("pointerdown", modSync, true); addEventListener("blur", () => { N.mods.shift = N.mods.alt = false; });

/* =====================================================================================
   SOUND (§3): synthesized, material-true, throttled. Own voices + the next-room bus.
   ===================================================================================== */
const AU = N.audio = {c: null, muted: false, last: {}, recent: [], vol: {master: .85, sfx: 1}};
function audioStart() {
  if (AU.c) { if (AU.c.state === "suspended") AU.c.resume(); return; }
  const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
  const c = AU.c = LL.audio.context();
  const comp = c.createDynamicsCompressor(); comp.threshold.value = -18; comp.knee.value = 8; comp.ratio.value = 4; comp.connect(c.destination);
  AU.master = c.createGain(); AU.master.gain.value = AU.muted ? 0 : AU.vol.master; AU.master.connect(comp);
  AU.dry = c.createGain(); AU.dry.gain.value = AU.vol.sfx; AU.dry.connect(AU.master);
  /* §3.6 next-room filter: lowpass 1.5 kHz, −9 dB, +30 ms, 40 ms room at 15 % wet */
  const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 1500;
  const g = c.createGain(); g.gain.value = .355;
  const dl = c.createDelay(.2); dl.delayTime.value = .03;
  const rv = c.createDelay(.2); rv.delayTime.value = .04; const fb = c.createGain(); fb.gain.value = .32; const wet = c.createGain(); wet.gain.value = .15;
  lp.connect(g).connect(dl); dl.connect(AU.dry); dl.connect(rv); rv.connect(fb).connect(rv); rv.connect(wet).connect(AU.dry);
  AU.room = lp;
  const len = c.sampleRate, b = c.createBuffer(1, len, c.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  AU.noise = b;
}
addEventListener("pointerdown", audioStart, true); addEventListener("keydown", audioStart, true);
N.setVolume = (kind, v) => { AU.vol[kind] = v; if (!AU.c) return; const t = AU.c.currentTime;
  if (kind === "master") AU.master.gain.setTargetAtTime(AU.muted ? 0 : v, t, .03); if (kind === "sfx") AU.dry.gain.setTargetAtTime(v, t, .03); };
N.setMuted = m => { AU.muted = m; if (AU.c) AU.master.gain.setTargetAtTime(m ? 0 : AU.vol.master, AU.c.currentTime, .03); };

let bus = null;
const out = () => bus || AU.dry;
const rnd = (a, b) => a + Math.random() * (b - a);
/* §3.7: one voice no faster than every 35 ms; at most 3 starts per 100 ms */
function ok(name, gap = 35) {
  if (!AU.c || AU.muted) return false;
  const now = performance.now();
  if (now - (AU.last[name] || 0) < gap) return false;
  AU.recent = AU.recent.filter(x => now - x < 100);
  if (AU.recent.length >= 3) return false;
  AU.last[name] = now; AU.recent.push(now); return true;
}
const vary = () => ({p: rnd(.96, 1.04), g: Math.pow(10, rnd(-1.5, 1.5) / 20)});  /* §3.1.2 */
function env(g, t, a, peak, d) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(.0001, t + a + d); }
function nz(t, dur, type, f, q, peak) {
  const c = AU.c, s = c.createBufferSource(); s.buffer = AU.noise; s.playbackRate.value = rnd(.85, 1.15);
  const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const g = c.createGain(); env(g, t, .002, peak, dur);
  s.connect(fl).connect(g).connect(out()); s.start(t, Math.random() * .8); s.stop(t + dur + .06); return fl;
}
function tn(t, type, f0, f1, dur, peak, a = .003) {
  const c = AU.c, o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = c.createGain(); env(g, t, a, peak, dur); o.connect(g).connect(out()); o.start(t); o.stop(t + a + dur + .06); return o;
}
const T = () => AU.c.currentTime + .003;
const sfx = N.sfx = {
  /* brass detent (slider, stepper, dial step); every 5th is heavier (§3.4) */
  dial(heavy) { if (!ok("dial", 40)) return; const t = T(), {p, g} = vary();
    nz(t, .012, "bandpass", (heavy ? 3300 : 4300) * p, 3, (heavy ? .26 : .17) * g); tn(t, "sine", (heavy ? 1250 : 1850) * p, 0, .022, (heavy ? .07 : .04) * g);
    if (heavy) tn(t, "sine", 330 * p, 0, .035, .08 * g); },
  /* §3.5 seat: the thumb settling into its detent on release */
  seat() { if (!ok("seat")) return; const t = T(), {p, g} = vary(); tn(t, "sine", 300 * p, 0, .015, .22 * g); nz(t, .01, "lowpass", 900, .7, .28 * g); },
  /* §3.5 chock: the primary brass key */
  chock() { if (!ok("chock")) return; const t = T(), {p, g} = vary(); nz(t, .008, "bandpass", 2500 * p, 5, .5 * g); tn(t, "sine", 140 * p, 90 * p, .04, .5 * g); tn(t + .004, "triangle", 900 * p, 0, .08, .03 * g); },
  clunk() { if (!ok("clunk")) return; const t = T(), {p, g} = vary(); tn(t, "sine", 200 * p, 62, .16, .55 * g); nz(t, .06, "lowpass", 1300, .8, .4 * g); tn(t + .012, "triangle", 880 * p, 0, .2, .045 * g); },
  click(v = 1) { if (!ok("click")) return; const t = T(), {p, g} = vary(); nz(t, .016, "bandpass", 3800 * p, 2.2, .2 * v * g); tn(t, "triangle", 2400 * p, 0, .035, .04 * v * g); },
  tick(v = 1) { if (!ok("tick")) return; const t = T(), {p, g} = vary(); nz(t, .011, "bandpass", 2900 * p, 3, .14 * v * g); tn(t, "square", 190 * p, 0, .01, .016 * v * g); },
  /* typewriter key while typing a figure (Space duller, Backspace swept down) */
  key(kind) { if (!ok("key", 25)) return; const t = T(), {p, g} = vary();
    if (kind === "back") { const f = nz(t, .03, "bandpass", 3000, 2, .22 * g); f.frequency.exponentialRampToValueAtTime(1400, t + .03); return; }
    nz(t, .014, "bandpass", (kind === "space" ? 1800 : rnd(2300, 3500)) * p, 2.5, .26 * g); nz(t + .004, .028, "lowpass", 600, .8, .2 * g); tn(t, "square", rnd(150, 200), 0, .012, .025 * g); },
  bell(v = .08) { if (!ok("bell", 60)) return; const t = T() + .002; [[1, 1.6], [2.76, .8], [5.4, .35]].forEach(([m, d], i) => tn(t, "sine", 1180 * m, 0, d, v / (i + 1))); },
  /* §3.1.6 "never harsh": a dull wooden rattle, quieter with v < 1 */
  denied(v = 1) { if (!ok("denied", 120)) return; const t = T(); [0, .07, .13].forEach(d => { nz(t + d, .02, "bandpass", 1300, 3, .2 * v); tn(t + d, "square", 110, 0, .03, .035 * v); }); },
  paper() { if (!ok("paper")) return; const t0 = T(); for (let i = 0; i < 5; i++) { const t = t0 + i * rnd(.025, .05); nz(t, rnd(.03, .06), "bandpass", rnd(2200, 5000), rnd(.6, 1.4), rnd(.06, .13)); } },
  flutter() { if (!ok("flutter")) return; const t0 = T(); for (let i = 0; i < 8; i++) nz(t0 + i * .042, .03, "bandpass", rnd(2600, 3800), 1.6, .13 - i * .008); },
  coins(n = 4) { if (!ok("coins")) return; const t0 = T(); for (let i = 0; i < n; i++) { const t = t0 + i * rnd(.045, .09), f = rnd(2600, 4300); tn(t, "sine", f, 0, rnd(.14, .24), .055); tn(t, "sine", f * 2.76, 0, .09, .022); } },
  stamp(v = 1) { if (!ok("stamp")) return; const t = T(), {p, g} = vary(); tn(t, "sine", 150 * p, 40, .24, .9 * v * g); nz(t, .08, "lowpass", 900 * p, .7, .7 * v * g); nz(t + .003, .03, "bandpass", 2600 * p, 1.4, .26 * v * g); },
  /* auction gavel: n knocks (§3.4: "one knock, then two") */
  gavel(n = 1) { if (!ok("gavel", 150)) return; const t0 = T(); for (let i = 0; i < n; i++) { const t = t0 + i * .24; tn(t, "sine", 190 - i * 20, 85, .14, .8); tn(t, "triangle", 520 - i * 40, 0, .09, .11); nz(t, .05, "lowpass", 1500, .8, .5); } },
  /* the going clock's last seconds: a soft tick */
  soft() { if (!ok("soft", 200)) return; const t = T(); tn(t, "sine", 2100, 0, .03, .05); }
};
/* play a voice through the next-room filter: an opponent's action (§3.6) */
sfx.remote = fn => { if (!AU.room) { fn(); return; } const prev = bus; bus = AU.room; try { fn(); } finally { bus = prev; } };

/* =====================================================================================
   PRESS CYCLE (§2.3, §16): seat on pointerdown + sound on DOWN; commit on pointerup only
   if still inside; cancel otherwise. Space commits on keyup, Return on keydown.
   o.onCommit()  o.sound()  o.keepFocus (don't steal focus from a field)
   o.repeat: {onStep(dir), delay:400}  → step on DOWN, auto-repeat 8/s accelerating to 20/s
   ===================================================================================== */
N.pressable = (el, o = {}) => {
  if (el._llPress) return el._llPress;
  let armed = false, keyArmed = false, rep = 0, repN = 0, repeated = false;
  const blocked = () => el.getAttribute("aria-disabled") === "true" || el.dataset.guard === "1";
  const refuse = () => { sfx.denied(.8); N.shake(el, 5); el.dispatchEvent(new CustomEvent("ll-refused", {bubbles: true})); };
  const stopRep = () => { clearTimeout(rep); rep = 0; };
  const tickRep = () => {
    if (!armed || blocked()) { stopRep(); return; }
    repeated = true; o.repeat.onStep(); repN++;
    const rate = Math.min(20, 8 + repN * .9);              /* 8/s → 20/s */
    rep = later(tickRep, 1000 / rate);
  };
  const down = () => {
    if (blocked()) { if (el.dataset.guard !== "1") refuse(); return false; }
    armed = true; repeated = false; repN = 0; el.classList.remove("is-up"); el.classList.add("is-down");
    (o.sound || sfx.clunk)();
    if (o.repeat) { o.repeat.onStep(); rep = later(tickRep, o.repeat.delay || 400); }
    return true;
  };
  const up = commit => {
    if (!armed) return; armed = false; stopRep();
    el.classList.remove("is-down"); el.classList.add("is-up"); later(() => el.classList.remove("is-up"), 200);
    if (commit && !o.repeat && o.onCommit) o.onCommit();
  };
  const inside = e => { const r = el.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; };
  el.addEventListener("pointerdown", e => {
    if (e.button !== 0) return;
    if (o.keepFocus) e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch (_) {}
    down();
  });
  el.addEventListener("pointerup", e => up(inside(e)));
  el.addEventListener("pointercancel", () => up(false));
  el.addEventListener("lostpointercapture", () => { if (armed && !keyArmed) up(false); });
  el.addEventListener("keydown", e => {
    if (e.key === "Escape" && armed) { e.preventDefault(); keyArmed = false; up(false); return; }
    if (e.key !== " " && e.key !== "Enter") return;
    e.preventDefault(); e.stopPropagation(); if (e.repeat) return;
    if (!down()) return;
    if (e.key === "Enter") later(() => up(true), 70); else keyArmed = true;
  });
  el.addEventListener("keyup", e => { if (e.key === " " && keyArmed) { e.preventDefault(); keyArmed = false; up(true); } });
  /* assistive tech fires a bare click (detail 0) with no pointer or key events */
  el.addEventListener("click", e => { e.preventDefault(); if (e.detail === 0 && !armed && !keyArmed && e.isTrusted && !e._ll) { if (blocked()) refuse(); else if (o.onCommit) o.onCommit(); } });
  return (el._llPress = {refuse});
};
/* §5.3.6 meaning-change guard */
N.guard = (el, ms = 350) => { el.dataset.guard = "1"; later(() => { delete el.dataset.guard; }, ms); };
/* §2.5 small shake on the control itself; Calm → a 2-pulse red rim flash at 2 Hz */
N.shake = (el, amp = 5, dur = 300) => {
  if (!el.animate) return;
  if (N.calm) { el.animate([{outline: "3px solid rgba(163,39,31,0)"}, {outline: "3px solid rgba(163,39,31,.95)"}, {outline: "3px solid rgba(163,39,31,0)"}, {outline: "3px solid rgba(163,39,31,.95)"}, {outline: "3px solid rgba(163,39,31,0)"}], {duration: 1000}); return; }
  el.animate([{translate: "0 0"}, {translate: `${-amp}px 0`}, {translate: `${amp * .8}px 0`}, {translate: `${-amp * .5}px 0`}, {translate: `${amp * .25}px 0`}, {translate: "0 0"}], {duration: dur, easing: "ease-out"});
};
/* disabled with a reason (L7): stays focusable, explains itself through data-tip-d */
N.disable = (el, reason) => {
  if (reason) { el.setAttribute("aria-disabled", "true"); el.dataset.tipD = reason; }
  else { el.removeAttribute("aria-disabled"); delete el.dataset.tipD; }
};
N.flash = el => { if (!el) return; el.classList.remove("is-flash"); void el.offsetWidth; el.classList.add("is-flash"); };
const emit = (el, type, detail) => el.dispatchEvent(new CustomEvent(type, {bubbles: true, detail}));

/* =====================================================================================
   NUMBER DRUM: LLNum.drum(el, value, {digits, prefix, sep})
   ===================================================================================== */
N.drum = (el, value, o = {}) => {
  const digits = o.digits || 4, prefix = o.prefix || "";
  const v = Math.max(0, Math.round(value));
  let s = String(v).padStart(digits, "0");
  if (o.sep) s = s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const shape = prefix + s.replace(/\d/g, "0");
  if (el._shape !== shape) {
    el.classList.add("ll-drum"); el._shape = shape;
    el.innerHTML = (prefix ? `<span class="ll-drum__s">${esc(prefix)}</span>` : "") + [...s].map(ch => /\d/.test(ch)
      ? `<span class="ll-drum__w" aria-hidden="true"><span>${"0123456789".split("").map(d => `<i>${d}</i>`).join("")}</span></span>`
      : `<span class="ll-drum__s" aria-hidden="true">${esc(ch)}</span>`).join("") + `<span class="ll-sr"></span>`;
  }
  const ws = el.querySelectorAll(".ll-drum__w"), ds = s.replace(/\D/g, "");
  const firstSig = ds.search(/[1-9]/), lead = firstSig < 0 ? ds.length - 1 : firstSig;
  ws.forEach((w, i) => { w.firstElementChild.style.setProperty("--d", ds[i]); w.classList.toggle("is-lead", i < lead && o.dimLead !== false); });
  const sr = el.querySelector(".ll-sr"); if (sr) sr.textContent = (o.label || "") + (o.money ? N.fmt(v) : String(v));
  return el;
};

/* =====================================================================================
   SLIDER CORE → LLNum.slot (horizontal setting lever) and LLNum.fader (vertical fader)
   o: {label, min, max, step, value, big, format(v), valueText(v), soundEvery, heavyEvery,
       floor, floorReason, ticks:[{v,label,major}], danger:{from,label}, onInput, onChange}
   ===================================================================================== */
function slider(host, o, vert) {
  const C = vert ? "ll-vfader" : "ll-slot", id = host.id || ("ll" + Math.random().toString(36).slice(2, 8));
  const S = {min: o.min ?? 0, max: o.max ?? 100, step: o.step ?? 1, value: o.value ?? 0, lo: null};
  const fmt = o.format || (v => String(v)), vtext = o.valueText || fmt;
  const soundEvery = o.soundEvery || S.step, heavyEvery = o.heavyEvery || 5;
  host.classList.add(C);
  host.innerHTML = vert
    ? `<output class="${C}__read" id="${id}-read" aria-hidden="true"></output>
       <div class="${C}__plate" id="${id}-plate" role="slider" tabindex="0" aria-orientation="vertical" aria-label="${esc(o.label)}">
         <i class="${C}__groove"></i><i class="${C}__fill"></i><span class="${C}__ticks"></span><i class="${C}__cap"></i></div>
       <span class="${C}__name" aria-hidden="true">${esc(o.name || o.label)}</span>`
    : `<div class="${C}__head"><span class="${C}__name" id="${id}-name">${esc(o.name || o.label)}</span><output class="${C}__read" id="${id}-read" aria-hidden="true"></output></div>
       <div class="${C}__plate" id="${id}-plate" role="slider" tabindex="0" aria-orientation="horizontal" aria-labelledby="${id}-name">
         <i class="${C}__groove"></i>${o.danger ? `<i class="${C}__danger"></i>` : ""}<i class="${C}__fill"></i><i class="${C}__thumb"></i></div>
       <div class="${C}__scale" aria-hidden="true"></div>`;
  const plate = host.querySelector(`.${C}__plate`), read = host.querySelector(`.${C}__read`), groove = host.querySelector(`.${C}__groove`);
  const thumb = host.querySelector(vert ? `.${C}__cap` : `.${C}__thumb`);
  plate.setAttribute("aria-valuemin", S.min); plate.setAttribute("aria-valuemax", S.max);
  const P = v => (v - S.min) / (S.max - S.min);
  /* scale: ticks + engraved numerals (horizontal), tick ladder (vertical) */
  const ticks = o.ticks || [];
  if (vert) {
    const box = host.querySelector(`.${C}__ticks`); const H = () => parseFloat(getComputedStyle(host).getPropertyValue("--h")) || 300;
    const pad = 22; let html = "";
    ticks.forEach(t => { const y = `calc(${pad}px + ${(1 - P(t.v)).toFixed(4)} * (var(--h) - ${pad * 2}px))`;
      html += `<i class="${C}__tick l${t.major ? " is-major" : ""}" style="top:${y}"></i><i class="${C}__tick r${t.major ? " is-major" : ""}" style="top:${y}"></i>`; });
    if (o.floor != null) html += `<i class="${C}__stop" style="top:calc(${pad}px + ${(1 - P(o.floor)).toFixed(4)} * (var(--h) - ${pad * 2}px))"></i>`;
    box.innerHTML = html; void H;
  } else {
    const sc = host.querySelector(`.${C}__scale`); let html = "";
    ticks.forEach(t => { const x = `calc(var(--pad) - 6px + ${P(t.v).toFixed(4)} * (var(--w) - var(--pad) * 2))`;
      const edge = P(t.v) < .02 ? " is-edge-l" : P(t.v) > .98 ? " is-edge-r" : "";
      html += `<i class="${C}__tick${t.major ? " is-major" : ""}" style="left:${x}"></i>`;
      if (t.label) html += `<span class="${C}__num${t.danger ? " is-danger" : ""}${edge}" style="left:${x}">${esc(t.label)}</span>`; });
    sc.innerHTML = html;
    if (o.danger) host.style.setProperty("--dz", P(o.danger.from).toFixed(4));
  }
  if (o.floor != null) S.lo = o.floor;
  const lo = () => S.lo == null ? S.min : S.lo;
  const snap = v => { const s = Math.round((v - S.min) / S.step) * S.step + S.min; return +clamp(+s.toFixed(6), S.min, S.max).toFixed(6); };
  function paint() {
    host.style.setProperty("--p", P(S.value).toFixed(5));
    read.textContent = fmt(S.value);
    plate.setAttribute("aria-valuenow", S.value); plate.setAttribute("aria-valuetext", vtext(S.value));
    if (o.danger) host.classList.toggle("is-danger", S.value >= o.danger.from);
  }
  let limitT = 0;
  function atLimit() {
    host.classList.add("is-limit"); clearTimeout(limitT); limitT = later(() => host.classList.remove("is-limit"), 500);
    sfx.denied(.45); emit(host, "ll-refused", {value: S.value});
  }
  /* set: snaps, clamps, plays the detent, fires ll-input. Returns true if the value moved. */
  function set(v, opt = {}) {
    let n = snap(v);
    if (n < lo()) n = lo();
    if (n === S.value) { paint(); return false; }
    const before = S.value; S.value = n; paint();
    if (!opt.silent) {
      const bi = Math.floor((before - S.min) / soundEvery + 1e-6), ni = Math.floor((n - S.min) / soundEvery + 1e-6);
      if (bi !== ni || opt.src === "key") sfx.dial(Math.round((n - S.min) / soundEvery) % heavyEvery === 0);
      if (o.onInput) o.onInput(n, opt.src); emit(host, "ll-input", {value: n, src: opt.src});
    }
    return true;
  }
  /* pointer: grab anywhere; grabbing the thumb keeps its offset so it never jumps */
  let drag = null;
  const frac = e => { const r = groove.getBoundingClientRect(); return vert ? 1 - (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width; };
  plate.addEventListener("pointerdown", e => {
    if (e.button !== 0) return;
    if (host.getAttribute("aria-disabled") === "true") { sfx.denied(.8); N.shake(thumb, 4); emit(host, "ll-refused", {}); return; }
    e.preventDefault(); plate.focus({preventScroll: true});
    const tr = thumb.getBoundingClientRect(), onThumb = e.clientX >= tr.left - 4 && e.clientX <= tr.right + 4 && e.clientY >= tr.top - 4 && e.clientY <= tr.bottom + 4;
    drag = {off: onThumb ? frac(e) - P(S.value) : 0, start: S.value};
    try { plate.setPointerCapture(e.pointerId); } catch (_) {}
    host.classList.add("is-drag"); sfx.click(.6);
    if (!onThumb) set(S.min + frac(e) * (S.max - S.min), {src: "drag"});
  });
  plate.addEventListener("pointermove", e => { if (!drag) return; const p = clamp(frac(e) - drag.off, -.05, 1.05), raw = S.min + p * (S.max - S.min);
    set(S.min + clamp(p, 0, 1) * (S.max - S.min), {src: "drag"});
    const pushLo = raw < lo() - S.step * .5 && S.value === lo(), pushHi = p > 1 && S.value === S.max;
    if (pushLo || pushHi) { if (!drag.pushed) { drag.pushed = 1; atLimit(); if (pushLo && S.lo != null) emit(host, "ll-floor", {reason: o.floorReason}); } } else drag.pushed = 0; });
  const end = () => { if (!drag) return; const moved = drag.start !== S.value; drag = null; host.classList.remove("is-drag"); sfx.seat();
    if (moved) { if (o.onChange) o.onChange(S.value); emit(host, "ll-change", {value: S.value}); } };
  plate.addEventListener("pointerup", end); plate.addEventListener("pointercancel", end); plate.addEventListener("lostpointercapture", end);
  /* keyboard (§8.9): ←/→ ±1 step, ⇧ ±10, Home/End, PgUp/PgDn ±10 % */
  let chT = 0;
  plate.addEventListener("keydown", e => {
    const k = e.key, st = S.step * (e.shiftKey ? 10 : 1), span = S.max - S.min; let v = S.value;
    if (k === "ArrowRight" || k === "ArrowUp") v += st; else if (k === "ArrowLeft" || k === "ArrowDown") v -= st;
    else if (k === "PageUp") v += Math.max(S.step, span * .1); else if (k === "PageDown") v -= Math.max(S.step, span * .1);
    else if (k === "Home") v = S.min; else if (k === "End") v = S.max; else return;
    e.preventDefault(); e.stopPropagation();
    if (host.getAttribute("aria-disabled") === "true") { sfx.denied(.8); emit(host, "ll-refused", {}); return; }
    if (!set(v, {src: "key"})) { atLimit(); if (S.lo != null && v < S.lo) emit(host, "ll-floor", {reason: o.floorReason}); return; }
    clearTimeout(chT); chT = later(() => { if (o.onChange) o.onChange(S.value); emit(host, "ll-change", {value: S.value}); }, 250);
  });
  plate.addEventListener("keyup", e => { if (/Arrow|Page|Home|End/.test(e.key)) sfx.seat(); });
  paint();
  return {
    el: host, plate, get value() { return S.value; },
    set: (v, opt = {}) => { set(v, {silent: true, ...opt}); return S.value; },
    setRange(min, max) { S.min = min; S.max = max; plate.setAttribute("aria-valuemin", min); plate.setAttribute("aria-valuemax", max); set(S.value, {silent: true}); paint(); },
    disable(reason) { N.disable(host, reason); plate.dataset.tipD = reason || ""; if (!reason) delete plate.dataset.tipD; },
    paint
  };
}
N.slot = (host, o = {}) => slider(host, o, false);
N.fader = (host, o = {}) => slider(host, {soundEvery: 10, heavyEvery: 5, ...o}, true);

/* =====================================================================================
   AMOUNT (§8.10 + §5.3): − key · typed paper window · + key · quick chips · limit line
   o: {label, min, max, value, step:10, big:100, fine:1, chips:[{label, value:(ctl)=>n, title}],
       limitText(max), onInput(v), onCommit(v), compact}
   Keys in the field: ↑/↓ ±step · ⇧ ±big · ⌥ ±fine · PgUp/PgDn ±big · Home min · End max
                      Return commit · Esc revert. Typing clamps live; past the max it stops there.
   ===================================================================================== */
const SVG_MINUS = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 10 H17"/></svg>`;
const SVG_PLUS = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 10 H17 M10 3 V17"/></svg>`;
N.amount = (host, o = {}) => {
  const id = host.id || ("ll" + Math.random().toString(36).slice(2, 8));
  const A = {min: o.min ?? 0, max: o.max ?? 1e9, step: o.step ?? 10, big: o.big ?? 100, fine: o.fine ?? 1, value: o.value ?? 0};
  A.committed = A.value;
  const limitText = o.limitText || (m => `max ${N.fmt(m)}`);
  host.classList.add("ll-amount"); if (o.compact) host.classList.add("ll-amount--compact");
  const chips = o.chips || [];
  host.innerHTML = `<div class="ll-amount__row">
      <button type="button" class="ll-nkey" id="${id}-minus" tabindex="-1" aria-label="${esc(o.label)}: less">${SVG_MINUS}</button>
      <label class="ll-amount__bezel" for="${id}-in"><span class="ll-amount__f" aria-hidden="true">ƒ</span><input class="ll-amount__in" id="${id}-in" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" role="spinbutton" aria-label="${esc(o.label)}" aria-describedby="${id}-lim"></label>
      <button type="button" class="ll-nkey" id="${id}-plus" tabindex="-1" aria-label="${esc(o.label)}: more">${SVG_PLUS}</button>
    </div>
    ${chips.length ? `<div class="ll-amount__chips">${chips.map((c, i) => `<button type="button" class="ll-bkey ll-bkey--fig" id="${id}-chip-${i}"${c.title ? ` data-tip="${esc(c.title)}"` : ""}>${esc(c.label)}</button>`).join("")}</div>` : ""}
    <div class="ll-amount__limit" id="${id}-lim"></div>`;
  const inp = host.querySelector(".ll-amount__in"), minus = host.querySelector(`#${id}-minus`), plus = host.querySelector(`#${id}-plus`), lim = host.querySelector(".ll-amount__limit");
  const chipEls = chips.map((c, i) => host.querySelector(`#${id}-chip-${i}`));
  inp.setAttribute("aria-valuemin", A.min);
  const disabled = () => host.getAttribute("aria-disabled") === "true";
  function paint(keepField) {
    if (!keepField) inp.value = A.value.toLocaleString("en-GB");
    inp.setAttribute("aria-valuenow", A.value); inp.setAttribute("aria-valuemax", A.max); inp.setAttribute("aria-valuetext", N.fmt(A.value));
    lim.textContent = limitText(A.max, A.value, A.min);
    N.disable(minus, A.value <= A.min ? `Already at ${N.fmt(A.min)}` : false);
    N.disable(plus, A.value >= A.max ? limitText(A.max) : false);
    chipEls.forEach((el, i) => { const cv = clamp(Math.round(chips[i].value(ctl)), A.min, A.max); el.classList.toggle("is-latched", cv === A.value && A.value > 0); el.dataset.tipV = N.fmt(cv); });
  }
  function limitHit() { host.classList.add("is-limit"); later(() => host.classList.remove("is-limit"), 700); N.flash(lim); sfx.denied(.45); emit(host, "ll-refused", {value: A.value, max: A.max}); }
  function set(v, src, opt = {}) {
    if (disabled()) return false;
    let n = Math.round(v); const over = n > A.max || n < A.min; n = clamp(n, A.min, A.max);
    if (over && (src || opt.flash)) limitHit();
    if (n === A.value) { paint(opt.keepField); return false; }
    A.value = n; paint(opt.keepField);
    if (src && !opt.quiet) sfx.dial(n % (A.step * 5) === 0);
    if (o.onInput) o.onInput(n, src); emit(host, "ll-input", {value: n, src});
    return true;
  }
  const commit = () => { A.committed = A.value; if (o.onCommit) o.onCommit(A.value); emit(host, "ll-change", {value: A.value}); };
  const stride = () => N.mods.alt ? A.fine : N.mods.shift ? A.big : A.step;
  const stepBy = (dir, src) => { const s = stride(); const base = s > 1 && dir > 0 ? Math.floor(A.value / s) * s : s > 1 ? Math.ceil(A.value / s) * s : A.value;
    const target = base === A.value ? A.value + dir * s : (dir > 0 ? base + s : base - s);
    if (!set(target, src) && ((dir > 0 && A.value >= A.max) || (dir < 0 && A.value <= A.min))) limitHit(); };
  /* − / + : step on press, auto-repeat while held; focus stays in the field */
  [[minus, -1], [plus, 1]].forEach(([b, d]) => N.pressable(b, {keepFocus: true, sound: () => {}, repeat: {delay: 400, onStep: () => stepBy(d, "key")}}));
  [minus, plus].forEach(b => b.addEventListener("ll-refused", e => { e.stopPropagation(); N.flash(lim); }));
  /* chips */
  chipEls.forEach((el, i) => N.pressable(el, {sound: () => sfx.click(), onCommit: () => { set(chips[i].value(ctl), "chip", {quiet: true}); commit(); }}));
  /* typing: digits only, live clamp, thousands commas as you go, caret kept at the end */
  inp.addEventListener("beforeinput", e => {
    if (disabled()) { e.preventDefault(); return; }
    if (e.inputType === "insertText" && e.data && /\D/.test(e.data.replace(/,/g, ""))) { e.preventDefault(); sfx.denied(.35); return; }
    sfx.key(e.inputType.startsWith("delete") ? "back" : "type");
  });
  inp.addEventListener("input", () => {
    const raw = N.parse(inp.value);
    if (raw > A.max) { set(A.max, "type"); inp.value = A.max.toLocaleString("en-GB"); limitHit(); }
    else { set(raw, "type", {keepField: true, quiet: true}); inp.value = inp.value.replace(/[^\d]/g, "") === "" ? "" : raw.toLocaleString("en-GB"); }
    const L = inp.value.length; try { inp.setSelectionRange(L, L); } catch (_) {}
  });
  inp.addEventListener("keydown", e => {
    const k = e.key;
    if (k === "ArrowUp" || k === "ArrowDown") { e.preventDefault(); if (e.repeat && N.calm) return; stepBy(k === "ArrowUp" ? 1 : -1, "key"); return; }
    if (k === "PageUp" || k === "PageDown") { e.preventDefault(); set(A.value + (k === "PageUp" ? A.big : -A.big), "key"); return; }
    if (k === "Home") { e.preventDefault(); set(A.min, "key"); return; }
    if (k === "End") { e.preventDefault(); set(A.max, "key"); return; }
    if (k === "Enter") { e.preventDefault(); if (e.repeat) return; paint(); commit(); sfx.seat(); return; }
    if (k === "Escape") { if (A.value !== A.committed) { e.preventDefault(); e.stopPropagation(); set(A.committed, null); paint(); sfx.tick(.6); } return; }
  });
  inp.addEventListener("focus", () => later(() => { try { inp.select(); } catch (_) {} }, 0));
  inp.addEventListener("blur", () => { paint(); if (A.value !== A.committed) commit(); });
  const ctl = {
    el: host, input: inp, get value() { return A.value; }, get max() { return A.max; },
    set: (v, opt = {}) => { set(v, opt.src || null, opt); if (opt.commit) commit(); return A.value; },
    setMax(m) { A.max = Math.max(A.min, Math.round(m)); if (A.value > A.max) { A.value = A.max; if (o.onInput) o.onInput(A.value, "max"); } paint(); },
    setMin(m) { A.min = Math.min(A.max, Math.round(m)); inp.setAttribute("aria-valuemin", A.min); if (A.value < A.min) { A.value = A.min; A.committed = Math.max(A.committed, A.min); if (o.onInput) o.onInput(A.value, "min"); } paint(); },
    get min() { return A.min; },
    disable(reason) { N.disable(host, reason); inp.readOnly = !!reason; [minus, plus].forEach(b => N.disable(b, reason || false)); chipEls.forEach(b => N.disable(b, reason || false)); if (!reason) paint(); },
    commit, paint, flashLimit: limitHit
  };
  paint();
  return ctl;
};

/* =====================================================================================
   QUANTITY DIAL: knurled brass dial (15° a detent, clockwise = more) + number drum + chips.
   o: {label, unit, min, max, value, degPerStep:15, big:10, chips:[{label,value:(ctl)=>n}],
       limitText(max), digits, onInput, onCommit}
   Turn by dragging round the centre, the wheel or trackpad, or ↑/→ ±1 · ⇧ ±10 · PgUp/PgDn ±10 % ·
   Home/End. Type digits (or click the drum) to enter a figure; Return commits, Esc reverts.
   ===================================================================================== */
N.dial = (host, o = {}) => {
  const id = host.id || ("ll" + Math.random().toString(36).slice(2, 8));
  const D = {min: o.min ?? 0, max: o.max ?? 9999, value: o.value ?? 0, deg: o.degPerStep || 15, big: o.big || 10, res: 0};
  D.committed = D.value;
  const limitText = o.limitText || (m => `max ${m.toLocaleString("en-GB")}`);
  const chips = o.chips || [];
  /* engraved graduations: one per detent on the turning dial; an arc legend on the fixed bezel */
  let gr = ""; const per = Math.round(360 / D.deg);
  for (let i = 0; i < per; i++) { const a = i * D.deg * Math.PI / 180, maj = i % 5 === 0, r1 = 50 - 7.4, r2 = r1 - (maj ? 7 : 4);
    gr += `<line x1="${(50 + Math.sin(a) * r1).toFixed(2)}" y1="${(50 - Math.cos(a) * r1).toFixed(2)}" x2="${(50 + Math.sin(a) * r2).toFixed(2)}" y2="${(50 - Math.cos(a) * r2).toFixed(2)}" stroke="#2a1c0a" stroke-width="${maj ? 1.1 : .6}" stroke-opacity="${maj ? .85 : .6}"/>`; }
  const crank = `<circle cx="50" cy="22.5" r="7.6" fill="url(#${id}-bk)" stroke="#2a0d08" stroke-width=".7"/><circle cx="48" cy="20.4" r="2.4" fill="rgba(255,220,210,.45)"/>`;
  host.classList.add("ll-qdial");
  host.innerHTML = `<div class="ll-qdial__dial" id="${id}-dial" role="slider" tabindex="0" aria-label="${esc(o.label)}" aria-valuemin="${D.min}">
      <div class="ll-qdial__bezel"><svg viewBox="0 0 232 232" aria-hidden="true"><defs><path id="${id}-arcL" d="M 19.5 116 A 96.5 96.5 0 0 1 116 19.5"/><path id="${id}-arcR" d="M 116 19.5 A 96.5 96.5 0 0 1 212.5 116"/></defs>
        <text><textPath href="#${id}-arcL" startOffset="52%" text-anchor="middle">− FEWER</textPath></text><text><textPath href="#${id}-arcR" startOffset="48%" text-anchor="middle">MORE +</textPath></text></svg></div>
      <div class="ll-qdial__knob"><div class="ll-qdial__rot"><svg viewBox="0 0 100 100" aria-hidden="true"><defs><radialGradient id="${id}-bk" cx=".38" cy=".32" r=".7"><stop offset="0" stop-color="#c24a3a"/><stop offset=".55" stop-color="#8a2a1f"/><stop offset="1" stop-color="#3a0f0a"/></radialGradient></defs>${gr}${crank}</svg></div>
        <i class="ll-qdial__spec"></i><i class="ll-qdial__boss"></i></div>
      <i class="ll-qdial__index"></i></div>
    <div class="ll-qdial__side">
      <div class="ll-qdial__counter" id="${id}-counter"><span class="ll-drum ll-drum--window" id="${id}-drum"></span><input class="ll-qdial__type" id="${id}-type" type="text" inputmode="numeric" autocomplete="off" tabindex="-1" aria-label="${esc(o.label)}: type a figure"></div>
      <span class="ll-qdial__unit">${esc(o.unit || "")}</span>
      ${chips.length ? `<div class="ll-amount__chips">${chips.map((c, i) => `<button type="button" class="ll-bkey ll-bkey--fig" id="${id}-chip-${i}">${esc(c.label)}</button>`).join("")}</div>` : ""}
      <span class="ll-qdial__limit" id="${id}-lim"></span>
    </div>`;
  const dial = host.querySelector(".ll-qdial__dial"), rot = host.querySelector(".ll-qdial__rot"), drum = host.querySelector(`#${id}-drum`);
  const typ = host.querySelector(`#${id}-type`), lim = host.querySelector(`#${id}-lim`), counter = host.querySelector(`#${id}-counter`);
  const chipEls = chips.map((c, i) => host.querySelector(`#${id}-chip-${i}`));
  dial.setAttribute("aria-describedby", `${id}-lim`);
  const disabled = () => host.getAttribute("aria-disabled") === "true";
  function paint() {
    rot.style.transform = `rotate(${((D.value - D.min) * D.deg + D.res).toFixed(2)}deg)`;
    N.drum(drum, D.value, {digits: o.digits || 4, label: (o.unit ? o.unit + ": " : "")});
    dial.setAttribute("aria-valuenow", D.value); dial.setAttribute("aria-valuemax", D.max); dial.setAttribute("aria-valuetext", `${D.value.toLocaleString("en-GB")} ${o.unit || ""}`.trim());
    lim.textContent = limitText(D.max, D.value);
    chipEls.forEach((el, i) => el.classList.toggle("is-latched", clamp(Math.round(chips[i].value(ctl)), D.min, D.max) === D.value && D.value > 0));
  }
  let limT = 0;
  function limitHit() { host.classList.add("is-limit"); clearTimeout(limT); limT = later(() => host.classList.remove("is-limit"), 500); N.flash(lim); sfx.denied(.45); emit(host, "ll-refused", {value: D.value}); }
  function set(v, src, opt = {}) {
    let n = Math.round(v); const over = n > D.max || n < D.min; n = clamp(n, D.min, D.max);
    if (over && src) limitHit();
    if (n === D.value) { paint(); return false; }
    D.value = n; paint();
    if (src && !opt.quiet) sfx.dial(n % 5 === 0);
    if (o.onInput) o.onInput(n, src); emit(host, "ll-input", {value: n, src});
    return true;
  }
  const commit = () => { if (D.value === D.committed) return; D.committed = D.value; if (o.onCommit) o.onCommit(D.value); emit(host, "ll-change", {value: D.value}); };
  /* drag round the centre: each 15° of travel is one detent; the dial follows the hand, then seats */
  let drag = null;
  const ang = e => { const r = dial.getBoundingClientRect(); return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180 / Math.PI; };
  dial.addEventListener("pointerdown", e => {
    if (e.button !== 0) return;
    if (disabled()) { sfx.denied(.8); N.shake(dial, 4); return; }
    e.preventDefault(); dial.focus({preventScroll: true});
    try { dial.setPointerCapture(e.pointerId); } catch (_) {}
    drag = {a: ang(e), acc: 0, pushed: 0}; host.classList.add("is-drag"); host.classList.remove("is-snap"); sfx.click(.6);
  });
  dial.addEventListener("pointermove", e => {
    if (!drag) return; const a = ang(e); let d = a - drag.a; if (d > 180) d -= 360; if (d < -180) d += 360; drag.a = a; drag.acc += d;
    while (drag.acc >= D.deg) { if (D.value >= D.max) { drag.acc = Math.min(drag.acc, D.deg * .35); if (!drag.pushed) { drag.pushed = 1; limitHit(); } break; } drag.acc -= D.deg; set(D.value + 1, "drag"); drag.pushed = 0; }
    while (drag.acc <= -D.deg) { if (D.value <= D.min) { drag.acc = Math.max(drag.acc, -D.deg * .35); if (!drag.pushed) { drag.pushed = 1; limitHit(); } break; } drag.acc += D.deg; set(D.value - 1, "drag"); drag.pushed = 0; }
    D.res = drag.acc; paint();
  });
  const end = () => { if (!drag) return; drag = null; D.res = 0; host.classList.remove("is-drag"); host.classList.add("is-snap"); paint(); sfx.seat(); commit(); later(() => host.classList.remove("is-snap"), 220); };
  dial.addEventListener("pointerup", end); dial.addEventListener("pointercancel", end); dial.addEventListener("lostpointercapture", end);
  /* wheel / trackpad: one detent per ~40 px of scroll */
  let wAcc = 0, wT = 0;
  dial.addEventListener("wheel", e => { if (disabled()) return; e.preventDefault(); wAcc += (Math.abs(e.deltaY) > Math.abs(e.deltaX) ? -e.deltaY : e.deltaX) * (e.deltaMode === 1 ? 16 : 1);
    while (Math.abs(wAcc) >= 40) { const d = Math.sign(wAcc); wAcc -= d * 40; if (!set(D.value + d * (e.shiftKey ? D.big : 1), "wheel")) { limitHit(); wAcc = 0; break; } }
    clearTimeout(wT); wT = later(() => { sfx.seat(); commit(); }, 260); }, {passive: false});
  /* keyboard */
  dial.addEventListener("keydown", e => {
    const k = e.key, st = e.shiftKey ? D.big : 1, span = D.max - D.min; let v = D.value;
    if (/^\d$/.test(k)) { e.preventDefault(); openType(k); return; }
    if (k === "ArrowUp" || k === "ArrowRight") v += st; else if (k === "ArrowDown" || k === "ArrowLeft") v -= st;
    else if (k === "PageUp") v += Math.max(1, Math.round(span * .1)); else if (k === "PageDown") v -= Math.max(1, Math.round(span * .1));
    else if (k === "Home") v = D.min; else if (k === "End") v = D.max;
    else if (k === "Enter") { e.preventDefault(); commit(); sfx.seat(); return; }
    else if (k === "Escape") { if (D.value !== D.committed) { e.preventDefault(); e.stopPropagation(); set(D.committed, null); sfx.tick(.6); } return; }
    else return;
    e.preventDefault(); e.stopPropagation(); if (disabled()) { sfx.denied(.8); return; }
    if (!set(v, "key")) limitHit();
  });
  dial.addEventListener("keyup", e => { if (/Arrow|Page|Home|End/.test(e.key)) { sfx.seat(); commit(); } });
  /* typed entry: the drum becomes a paper field in place */
  function openType(first) {
    if (disabled()) return;
    host.classList.add("is-typing"); typ.tabIndex = 0; typ.value = first != null ? first : String(D.value); typ.focus({preventScroll: true});
    if (first == null) typ.select(); else sfx.key();
  }
  function closeType(apply) {
    if (!host.classList.contains("is-typing")) return;
    host.classList.remove("is-typing"); typ.tabIndex = -1;
    if (apply) { const n = N.parse(typ.value); set(n, "type", {quiet: true}); if (n > D.max) limitHit(); commit(); sfx.seat(); }
  }
  counter.addEventListener("pointerdown", e => { if (e.target === typ) return; e.preventDefault(); openType(); });
  typ.addEventListener("beforeinput", e => { if (e.inputType === "insertText" && e.data && /\D/.test(e.data)) { e.preventDefault(); sfx.denied(.35); return; } sfx.key(e.inputType.startsWith("delete") ? "back" : "type"); });
  typ.addEventListener("input", () => { const n = N.parse(typ.value); if (n > D.max) { typ.value = String(D.max); limitHit(); } });
  typ.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); closeType(true); dial.focus({preventScroll: true}); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeType(false); dial.focus({preventScroll: true}); } });
  typ.addEventListener("blur", () => closeType(true));
  chipEls.forEach((el, i) => N.pressable(el, {sound: () => sfx.click(), onCommit: () => { set(chips[i].value(ctl), "chip", {quiet: true}); commit(); }}));
  const ctl = {
    el: host, dial, get value() { return D.value; }, get max() { return D.max; },
    set: (v, opt = {}) => { set(v, opt.src || null, opt); if (opt.commit) commit(); return D.value; },
    setMax(m) { D.max = Math.max(D.min, Math.round(m)); if (D.value > D.max) { D.value = D.max; if (o.onInput) o.onInput(D.value, "max"); } paint(); },
    disable(reason) { N.disable(host, reason); dial.dataset.tipD = reason || ""; if (!reason) delete dial.dataset.tipD; chipEls.forEach(b => N.disable(b, reason || false)); },
    commit, paint
  };
  paint();
  return ctl;
};

/* =====================================================================================
   FORECAST LINE (L8): LLNum.forecast(el, [{k, text, tone:'gain'|'owe'|'soft', glyph:true}])
   A changed segment gets a manila underlay for 900 ms so the eye finds what moved.
   ===================================================================================== */
N.forecast = (el, segs) => {
  el.classList.add("ll-forecast");
  if (!el.hasAttribute("aria-live")) el.setAttribute("aria-live", "polite");
  const prev = el._fc || {};
  const nowMap = {};
  el.innerHTML = segs.map((s, i) => {
    const k = s.k || i; nowMap[k] = s.text;
    const g = s.glyph === false ? "" : s.tone === "gain" ? "<b aria-hidden=\"true\">▲</b>" : s.tone === "owe" ? "<b aria-hidden=\"true\">▼</b>" : "";
    const changed = prev[k] != null && prev[k] !== s.text;
    return (i ? `<span class="ll-forecast__dot" aria-hidden="true">·</span>` : "") + `<span class="ll-forecast__seg${s.tone ? " is-" + s.tone : ""}${changed ? " is-new" : ""}" data-k="${esc(k)}">${g}${esc(s.text)}</span>`;
  }).join("");
  el._fc = nowMap;
  requestAnimationFrame(() => requestAnimationFrame(() => el.querySelectorAll(".is-new").forEach(n => n.classList.remove("is-new"))));
  /* a separator never dangles at the end of a wrapped line */
  el.querySelectorAll(".ll-forecast__dot").forEach(d => { const a = d.previousElementSibling, b = d.nextElementSibling;
    d.style.visibility = a && b && Math.abs(a.offsetTop - b.offsetTop) < 4 ? "" : "hidden"; });
  return el;
};
/* BEFORE → AFTER (§5.3.4): LLNum.ba(el, [{k:'Cash', from:'ƒ1,240', to:'ƒ1,740', dir:'up'|'dn'|'', cross:'reason'}]) */
N.ba = (el, rows) => {
  el.classList.add("ll-ba"); el.style.setProperty("--n", rows.length);
  el.innerHTML = rows.map(r => `<div class="ll-ba__c${r.cross ? " is-cross" : ""}"><span class="ll-ba__k">${esc(r.k)}</span>
    <span class="ll-ba__v"><span>${esc(r.from)}</span><span><i>→</i> <span class="${r.dir || ""}">${esc(r.to)}${r.dir === "up" ? " ▲" : r.dir === "dn" ? " ▼" : ""}</span></span></span>${r.cross ? `<span class="ll-ba__note">⚠ ${esc(r.cross)}</span>` : ""}</div>`).join("");
  return el;
};

/* =====================================================================================
   GOING CLOCK (§11.4): 10 s brass bezel that drains and resets on every bid.
   LLNum.going(el, {seconds:10, onGoing(n), onGone()}) → {start(), reset(), stop(), left}
   ===================================================================================== */
N.going = (el, o = {}) => {
  const secs = o.seconds || 10, C = 2 * Math.PI * 52;
  el.classList.add("ll-going");
  el.innerHTML = `<svg viewBox="0 0 132 132" aria-hidden="true"><circle class="ll-going__track" cx="66" cy="66" r="52"/><circle class="ll-going__arc" cx="66" cy="66" r="52" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="0"/>${Array.from({length: secs}, (_, i) => { const a = i / secs * 2 * Math.PI, r0 = i % 5 ? 41 : 38; return `<line class="ll-going__tick${i % 5 ? "" : " is-major"}" x1="${(66 + r0 * Math.cos(a)).toFixed(1)}" y1="${(66 + r0 * Math.sin(a)).toFixed(1)}" x2="${(66 + 46 * Math.cos(a)).toFixed(1)}" y2="${(66 + 46 * Math.sin(a)).toFixed(1)}"/>`; }).join("")}</svg>
    <div class="ll-going__boss" aria-hidden="true"><span class="ll-going__s">${secs}</span><span class="ll-going__u">SEC</span><svg viewBox="0 0 24 24"><path d="M5 9 L11 3 L15 7 L9 13Z"/><path d="M12 10 L20 18"/><path d="M3 21 H12"/></svg></div>`;
  const arc = el.querySelector(".ll-going__arc"), sEl = el.querySelector(".ll-going__s");
  let t0 = 0, raf = 0, stage = 0, run = false, lastS = -1;
  const knock = () => { el.classList.remove("is-knock"); void el.offsetWidth; el.classList.add("is-knock"); };
  const frame = () => {
    if (!run) return;
    const left = Math.max(0, secs - (performance.now() - t0) / 1000);
    arc.style.strokeDashoffset = (C * (1 - left / secs)).toFixed(1);
    const s = Math.ceil(left); if (s !== lastS) { lastS = s; sEl.textContent = left > 0 ? s : ""; if (left > 0 && left <= 5) sfx.soft(); }
    if (stage === 0 && left <= 3) { stage = 1; el.classList.add("is-going"); sfx.gavel(1); knock(); o.onGoing && o.onGoing(1); }
    if (stage === 1 && left <= 1) { stage = 2; sfx.gavel(1); knock(); o.onGoing && o.onGoing(2); }
    if (left <= 0) { run = false; el.classList.remove("is-going"); el.classList.add("is-gone"); sfx.gavel(2); knock(); o.onGone && o.onGone(); return; }
    raf = requestAnimationFrame(frame);
  };
  const api = {
    start() { cancelAnimationFrame(raf); t0 = performance.now(); stage = 0; lastS = -1; run = true; el.classList.remove("is-going", "is-gone"); raf = requestAnimationFrame(frame); },
    reset() { if (!run) return; t0 = performance.now(); stage = 0; el.classList.remove("is-going"); o.onGoing && o.onGoing(0); },
    stop() { run = false; cancelAnimationFrame(raf); },
    /* back to a full dial, idle */
    clear() { run = false; cancelAnimationFrame(raf); stage = 0; lastS = -1; arc.style.strokeDashoffset = 0; sEl.textContent = secs; el.classList.remove("is-going", "is-gone", "is-knock"); },
    get left() { return run ? Math.max(0, secs - (performance.now() - t0) / 1000) : 0; },
    get running() { return run; }
  };
  return api;
};
/* a bidder paddle rises 8 px when its bidder bids (§11.4) */
N.raise = el => { el.classList.add("is-raised"); clearTimeout(el._rt); el._rt = later(() => el.classList.remove("is-raised"), 900); };
})();
/* =====================================================================================
   END KIT v2 · NUMBER INPUTS (JS)
   ===================================================================================== */

/* =====================================================================
   F7. TEXT INPUTS & SELECTORS · window.TX (LL.text) · from components/text-inputs.html
   ===================================================================== */
/* ==========================================================================================
   BEGIN TX KIT v2 · JS · "Text inputs & selectors"
   window.TX — no dependencies. Uses window.Kit.sfx for any voice Kit already has.
   API
     TX.field(el, {validate, allow, onSubmit, submitSound})   → {value, focus(), setError(m), clear(), submit(), validate()}
     TX.code(el, {onRing(code) → Promise<{ok, msg}>})         → {value, set(v), ring(), state(s, msg)}
     TX.codeShow(el)                                          → wires the COPY key on a .tx-codeshow
     TX.notary(el, {cash, drafts, draftsMax, onDraft(text) → Promise<{plain, clauses[], counsel?}>})
     TX.rotary(el, {onChange(value, label)})                  → {value, set(v), open(), close()}
     TX.cat(el, {groups, value, placeholder, onChange})       → {value, set(v), open(), close()}
     TX.search(el, {entries, onSelect(e), onOpen(e)})         → {query, set(q)}
     TX.pressable(el, {onCommit, downSound})                  the §16 press cycle for any brass key
     TX.typeOut(el, text, {speed}) → Promise                  typewriter print-out (instant when calm)
     TX.hydrate(root)                                         wires every [data-tx] inside root
     TX.voice                                                 every message string, in one place
     TX.sfx                                                   the family's voices (§3.4/§3.5)
     TX.setCalm(bool)                                         force reduced motion (Settings → Motion: Calm)
   ========================================================================================== */
(function () {
"use strict";
const TX = window.TX = window.TX || {};
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const later = (fn, ms) => setTimeout(fn, ms);
const uid = (() => { let n = 0; return p => `${p}-${++n}`; })();
TX.$ = $; TX.$$ = $$; TX.esc = esc;

/* ---- reduced motion ---------------------------------------------------------------------- */
const mq = matchMedia("(prefers-reduced-motion: reduce)");
TX.calm = false;
const applyRM = () => document.documentElement.classList.toggle("ll-rm", mq.matches || TX.calm);
TX.setCalm = on => { TX.calm = !!on; applyRM(); };
TX.reduced = () => document.documentElement.classList.contains("ll-rm");
if (mq.addEventListener) mq.addEventListener("change", applyRM); applyRM();

/* ---- the voice: every string a player can read, in one place (§12) ------------------------
   Rule: the period lives in the SUBJECT (the Clerk, the Exchange, the Notary). The instruction
   is plain modern English: what is wrong, then how to fix it. No "invalid", no "error", no blame. */
TX.voice = {
  nameEmpty:   "The Clerk needs a name to write on your deeds.",
  nameShort:   "Two letters at least. The Clerk can't file a single initial.",
  nameChars:   "Letters, spaces, hyphens and apostrophes only: the engraver has no other punches.",
  nameTaken:   n => `“${n}” already sits at this table. Add an initial to tell you apart.`,
  nameLimit:   n => `${n} letters fit on a deed.`,
  codeChars:   "Codes use letters and the digits 2–9. A typed 0 reads as O, a 1 as I.",
  codeShort:   n => `A table code has six characters. You have typed ${n}.`,
  codeRinging: "Ringing the exchange…",
  codeNone:    c => `No table answers to ${c}. Check the code with your host.`,
  codeFull:    c => `Table ${c} is full: all 8 seats are taken. Ask the host to open a new table.`,
  codeBegun:   c => `The game at table ${c} has already begun. Ask the host for a new code.`,
  codeDropped: "The line dropped before the table answered. Ring again.",
  codeOk:      (host, n) => `Connected to ${host}'s table · ${n} of 8 seats taken. Choose your ink to sit down.`,
  codeSeated:  "You already sit at a table. Leave it before you join another.",
  copied:      "✓ copied",
  copyByHand:  "The code is selected. Copy it by hand: ⌘C (Ctrl+C on Windows).",
  notaryEmpty: "Write the deal in your own words first: who gives what, and for how long.",
  notaryShort: "Say a little more: who gives what to whom.",
  notaryOver:  (amt, cash) => `You hold ${cash}. The Notary can't promise ${amt} you don't have; spread it over quarters instead.`,
  notaryNoEnd: "No end date given. The Notary has set 4 quarters; change it if you mean longer.",
  notaryBusy:  "The Notary is drafting…",
  ribbonOut:   "The ribbon is spent until next quarter. The clause forms below draft the same contract.",
  ribbonLeft:  (n, m) => `${n} of ${m} drafts left this quarter`,
  searchNone:  q => `No entry under “${q}”.`,
  searchMean:  s => `Did you mean ${s}?`,
  searchCount: (n, q) => n === 1 ? `1 entry under “${q}”` : `${n} entries under “${q}”`,
  catNone:     q => `No card filed under “${q}”.`,
  catClear:    "Esc clears the search.",
  presetLock:  p => `Set by the ${p} preset.`
};

/* ---- sound (§3): synthesized, starts on first input, throttled ----------------------------- */
const AU = TX.audio = {c: null, out: null, muted: false, noise: null, last: {}, recent: []};
AU.start = () => {
  if (AU.c) { if (AU.c.state === "suspended") AU.c.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
  const c = AU.c = LL.audio.context(), comp = c.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 4;
  AU.out = c.createGain(); AU.out.gain.value = .8; AU.out.connect(comp).connect(c.destination);
  const len = c.sampleRate, b = c.createBuffer(1, len, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1; AU.noise = b;
};
addEventListener("pointerdown", AU.start, true); addEventListener("keydown", AU.start, true);
/* §2.3 focus-visible: a Tab move lands with tick(.5) at nav volume. Pointer focus stays silent (hover is silent too). */
let tabbed = false;
/* kit v2: the keyboard-focus tick lives in the core (LL C0.3) */
const rnd = (a, b) => a + Math.random() * (b - a);
const gate = name => { // ≥35 ms per voice, ≤3 starts per 100 ms (§3.7)
  if (!AU.c || AU.muted || !AU.noise) return false; const now = performance.now();
  if (now - (AU.last[name] || 0) < 35) return false; AU.recent = AU.recent.filter(t => now - t < 100);
  if (AU.recent.length >= 3) return false; AU.recent.push(now); AU.last[name] = now; return true; };
function env(g, t, a, peak, d) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(.0001, t + a + d); }
function nz(t, dur, type, freq, q, peak, dest) { const c = AU.c, s = c.createBufferSource(); s.buffer = AU.noise; s.playbackRate.value = rnd(.85, 1.15);
  const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; const g = c.createGain(); env(g, t, .002, peak, dur);
  s.connect(f).connect(g).connect(dest || AU.out); s.start(t, Math.random() * .5); s.stop(t + dur + .08); return f; }
function tn(t, type, f0, f1, dur, peak, dest, a = .003) { const c = AU.c, o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = c.createGain(); env(g, t, a, peak, dur); o.connect(g).connect(dest || AU.out); o.start(t); o.stop(t + a + dur + .06); return o; }
const now = () => AU.c.currentTime + .003;
const vary = () => rnd(.84, 1.19); // ±1.5 dB
const own = {
  tick(v = 1){ const t = now(); nz(t, .011, "bandpass", rnd(2500, 4100), 3, .14 * v * vary()); tn(t, "square", rnd(170, 230), 0, .01, .016 * v); },
  key(v = 1){ const t = now(), g = .5 * v * vary(); nz(t, .014, "bandpass", rnd(2200, 3600), 2.5, .3 * g); nz(t + .004, .03, "lowpass", 600, .8, .22 * g); tn(t, "square", rnd(140, 200), 0, .012, .03 * g); },
  keySpace(v = 1){ const t = now(), g = .5 * v; nz(t, .03, "lowpass", 900, .7, .3 * g); tn(t, "square", rnd(110, 130), 0, .016, .03 * g); },
  keyBack(v = 1){ const t = now(), f = nz(t, .05, "bandpass", 3000, 3, .2 * v); f.frequency.setValueAtTime(3000, t); f.frequency.exponentialRampToValueAtTime(1100, t + .045); },
  ratchet(n = 6){ const t0 = now(); for (let i = 0; i < n; i++) { const t = t0 + i * .045; nz(t, .008, "bandpass", 3200, 4, .16 * (1 - i * .08)); tn(t, "triangle", 900, 0, .012, .02); } },
  ding(){ const t = now(); [[1, .9], [2.4, .4], [3.9, .2]].forEach(([m, d], i) => tn(t, "sine", 2640 * m, 0, d, .07 / (i + 1))); },
  dial(heavy = false){ const t = now(); nz(t, heavy ? .02 : .012, "bandpass", heavy ? 3000 : 4200, 3, heavy ? .26 : .18); tn(t, "sine", heavy ? 1200 : 1800, 0, .02, .04); },
  flutter(){ const t0 = now(); for (let i = 0; i < 8; i++) nz(t0 + i * .042, .03, "bandpass", rnd(2600, 3800), 1.6, .13 - i * .008); },
  stamp(v = 1){ const t = now(), p = rnd(.92, 1.08); tn(t, "sine", 150 * p, 40, .24, .95 * v); nz(t, .08, "lowpass", 900 * p, .7, .75 * v); nz(t + .003, .03, "bandpass", 2600 * p, 1.4, .28 * v); },
  click(v = 1){ const t = now(); nz(t, .016, "bandpass", rnd(3600, 4500), 2.2, .2 * v); tn(t, "triangle", rnd(2300, 2700), 0, .035, .04 * v); },
  clunk(){ const t = now(), p = rnd(.94, 1.06); tn(t, "sine", 200 * p, 62, .16, .62); nz(t, .06, "lowpass", 1300, .8, .45); tn(t + .012, "triangle", 880 * p, 0, .2, .05); },
  chock(){ const t = now(), p = rnd(.96, 1.04); nz(t, .008, "bandpass", 2500 * p, 5, .5); tn(t, "sine", 140 * p, 90, .04, .7); nz(t, .03, "lowpass", 700, .7, .25); },
  denied(v = 1){ const t = now(); [0, .07, .13].forEach(d => { nz(t + d, .02, "bandpass", 1400, 3, .22 * v); tn(t + d, "square", 110, 0, .03, .04 * v); }); },
  paper(v = 1){ const t0 = now(), n = 4 + Math.floor(Math.random() * 3); for (let i = 0; i < n; i++) nz(t0 + i * rnd(.022, .05), rnd(.03, .06), "bandpass", rnd(2200, 5200), rnd(.6, 1.4), rnd(.07, .14) * v); },
  riffle(){ const t = now(); nz(t, .022, "bandpass", rnd(3000, 5000), 1.2, .08 * vary()); },
  slide(v = 1){ const t = now(), f = nz(t, .26, "bandpass", 600, .9, .12 * v); f.frequency.setValueAtTime(500, t); f.frequency.exponentialRampToValueAtTime(2200, t + .24); },
  slideBack(v = 1){ const t = now(), f = nz(t, .22, "bandpass", 2000, .9, .1 * v); f.frequency.setValueAtTime(2000, t); f.frequency.exponentialRampToValueAtTime(450, t + .2); },
  drawer(){ const c = AU.c, t = now(), f = nz(t, .2, "lowpass", 800, .7, .3), lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 18; lg.gain.value = 180; lfo.connect(lg).connect(f.frequency); lfo.start(t); lfo.stop(t + .25); tn(t + .2, "sine", 120, 80, .08, .4); nz(t + .2, .03, "lowpass", 500, .7, .25); },
  pencil(){ const t = now(); nz(t, .04, "bandpass", rnd(2000, 5000), 1.5, .1); tn(t, "sine", 4000, 3000, .02, .015); },
  seat(){ const t = now(); tn(t, "sine", 300, 0, .015, .2); nz(t, .01, "lowpass", 900, .7, .15); },
  clip(){ const t = now(); nz(t, .006, "highpass", 2200, .7, .3); tn(t + .002, "sine", 1100, 0, .02, .08); },
  plug(){ const t = now(); tn(t, "triangle", 1600, 0, .015, .12); nz(t + .01, .03, "bandpass", 2200, 1, .14); nz(t + .09, .006, "bandpass", 3000, 4, .18); },
  whisper(){ const t = now(); nz(t, .12, "bandpass", 4200, .8, .02); }
};
const SHARED = ["tick", "ding", "dial", "flutter", "stamp", "click", "clunk", "denied", "paper", "slide"];
TX.sfx = {};
Object.keys(own).forEach(k => { TX.sfx[k] = (...a) => {
  const K = window.Kit && window.Kit.sfx; if (K && SHARED.includes(k) && K[k] && k !== "dial") { if (!AU.muted) K[k](...a); return; }
  if (!gate(k)) return; try { own[k](...a); } catch (e) {} }; });
TX.mute = on => { AU.muted = !!on; };

/* ---- motion helpers ------------------------------------------------------------------------ */
TX.shake = (el, small = true) => { if (!el || !el.animate) return;
  if (TX.reduced()) { el.animate([{boxShadow: "0 0 0 3px rgba(163,39,31,.9)"}, {boxShadow: "0 0 0 3px rgba(163,39,31,0)"}], {duration: 500, iterations: 2}); return; }
  const a = small ? 3 : 5; el.animate([{transform: "translateX(0)"}, {transform: `translateX(${-a}px)`}, {transform: `translateX(${a}px)`}, {transform: `translateX(${-a}px)`}, {transform: `translateX(${a * .6}px)`}, {transform: "translateX(0)"}], {duration: small ? 180 : 300, easing: "ease-out"}); };
TX.say = (el, msg, kind = "error") => { if (!el) return; [...el.classList].forEach(c => { if (c.startsWith("tx-msg--") || c === "is-in") el.classList.remove(c); });
  el.classList.add("tx-msg", `tx-msg--${kind}`); el.innerHTML = msg; if (msg) { void el.offsetWidth; el.classList.add("is-in"); } };
TX.typeOut = (el, text, o = {}) => new Promise(res => { clearInterval(el._ty);
  if (TX.reduced() || o.instant) { el.textContent = text; res(); return; }
  let i = 0; el.textContent = ""; const speed = o.speed || 18;
  el._ty = setInterval(() => { i += o.step || 1; el.textContent = text.slice(0, i); if (o.sound !== false && i % 3 === 0 && text[i - 1] !== " ") TX.sfx.key(.6);
    if (i >= text.length) { clearInterval(el._ty); if (o.sound !== false) TX.sfx.ratchet(2); res(); } }, speed); });

/* ---- the press cycle (§2.3, §16) ----------------------------------------------------------- */
TX.pressable = (el, o = {}) => { if (el._press) return el._press; el._press = 1;
  let armed = false;
  const blocked = () => el.getAttribute("aria-disabled") === "true" || el.getAttribute("aria-busy") === "true" || el.dataset.guard === "1";
  const down = () => { if (blocked()) { if (el.getAttribute("aria-busy") === "true") return; TX.sfx.denied(); TX.shake(el, false); o.onRefuse && o.onRefuse(); return; }
    armed = true; el.classList.remove("is-up"); el.classList.add("is-down"); (o.downSound || (() => TX.sfx.clunk()))(); };
  const up = commit => { if (!armed) return; armed = false; el.classList.remove("is-down"); el.classList.add("is-up"); later(() => el.classList.remove("is-up"), 200); if (commit && o.onCommit) o.onCommit(); };
  el.addEventListener("pointerdown", e => { if (e.button !== 0) return; try { el.setPointerCapture(e.pointerId); } catch (_) {} down(); });
  el.addEventListener("pointerup", e => { const r = el.getBoundingClientRect(); up(e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom); });
  el.addEventListener("pointercancel", () => up(false));
  el.addEventListener("keydown", e => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); e.stopPropagation(); down(); if (e.key === "Enter") up(true); } else if (e.key === "Escape" && armed) { up(false); } });
  el.addEventListener("keyup", e => { if (e.key === " ") up(true); });
  el.addEventListener("click", e => e.preventDefault());
  return 1; };
TX.relayout = () => document.dispatchEvent(new Event("tx-relayout"));
TX.guard = (el, ms = 350) => { el.dataset.guard = "1"; later(() => { delete el.dataset.guard; }, ms); };

/* ---- the typed layer: jittered glyphs + red underscore caret over a transparent native field */
const hash = (i, c) => { let h = Math.imul(i + 1, 2654435761) ^ Math.imul(c.charCodeAt(0) + 7, 40503); h ^= h >>> 13; h = Math.imul(h, 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
function typeLayer(input, typeEl, o = {}) {
  const ml = !!o.multiline, run = document.createElement("span"), caret = document.createElement("i"), mk = document.createElement("span");
  run.className = "tx-type__run"; caret.className = "tx-caret"; mk.className = "tx-mk";
  typeEl.textContent = ""; typeEl.append(run); run.append(caret);
  let prev = input.value, nodes = [];
  const render = (fresh = false) => {
    const v = input.value; let pre = 0; while (pre < prev.length && pre < v.length && prev[pre] === v[pre]) pre++;
    const added = v.length - prev.length; let h = "";
    for (let i = 0; i < v.length; i++) { const ch = v[i];
      if (ch === "\n") { h += `<span class="nl">\n</span>`; continue; }
      const r = hash(i, ch), r2 = hash(i + 97, ch), nw = fresh && added > 0 && added < 4 && i >= pre && i < pre + added;
      h += `<span${nw ? ' class="is-new"' : ""} style="opacity:${(.84 + r * .16).toFixed(2)};top:${((r2 - .5) * .7).toFixed(2)}px">${esc(ch)}</span>`; }
    if (ml && v.endsWith("\n")) h += "​";
    run.innerHTML = h; nodes = Array.from(run.children); run.append(caret); prev = v; place(); };
  const place = () => {
    const focused = document.activeElement === input || o.forceCaret != null, s = o.forceCaret != null ? o.forceCaret : input.selectionStart, e = o.forceCaret != null ? s : input.selectionEnd;
    const sx = ml ? 0 : input.scrollLeft, sy = ml ? input.scrollTop : 0; run.style.transform = `translate(${-sx}px,${-sy}px)`;
    run.insertBefore(mk, nodes[s] || caret);
    let x = mk.offsetLeft, y = mk.offsetTop;
    if (ml) { const lh = parseFloat(getComputedStyle(input).lineHeight) || 36, fs = parseFloat(getComputedStyle(input).fontSize) || 22, line = Math.floor((y + mk.offsetHeight / 2) / lh);
      caret.style.top = `${line * lh + lh / 2 + fs * .40 - 4}px`; }
    caret.style.left = x + "px"; mk.remove();
    const on = focused && s === e && !input.readOnly; if (on) { caret.classList.remove("is-on"); void caret.offsetWidth; caret.classList.add("is-on"); } else caret.classList.remove("is-on");
    if (o.onMove) o.onMove(x - sx + caret.offsetWidth / 2, on);
  };
  const width = () => { if (!nodes.length) return 0; const l = nodes[nodes.length - 1]; return l.offsetLeft + l.offsetWidth; };
  ["input"].forEach(ev => input.addEventListener(ev, () => render(true)));
  ["keyup", "click", "focus", "blur", "select", "scroll"].forEach(ev => input.addEventListener(ev, () => requestAnimationFrame(place)));
  input.addEventListener("keydown", () => requestAnimationFrame(place));
  document.addEventListener("selectionchange", () => { if (document.activeElement === input) place(); });
  /* re-measure when the field is first shown or resized (a hidden field measures as zero) */
  if (window.ResizeObserver) new ResizeObserver(() => place()).observe(input); document.addEventListener("tx-relayout", () => place());
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => place());
  render(false);
  return {render, place, width, run, caret};
}
TX._typeLayer = typeLayer;

/* ---- 1. TYPEWRITER FIELD ------------------------------------------------------------------- */
TX.rules = {
  name: (v, o = {}) => { const t = v.trim(); if (!t) return TX.voice.nameEmpty; if (t.replace(/[^\p{L}]/gu, "").length < 2) return TX.voice.nameShort;
    if (o.taken && o.taken.some(n => n.toLowerCase() === t.toLowerCase())) return TX.voice.nameTaken(t); return ""; },
  nameAllow: /^[\p{L}\p{M} '’.\-]$/u
};
TX.field = (root, o = {}) => {
  if (root._tx) return root._tx;
  const input = $(".tx-input", root), typeEl = $(".tx-type", root), holder = $(".tx-holder", root), blank = $(".tx-blank", root), count = $(".tx-field__count", root), msg = $(".tx-msg", root), hint = $(".tx-field__hint", root), scale = $(".tx-scale", root);
  const max = input.maxLength > 0 ? input.maxLength : 0, hintText = hint ? hint.innerHTML : "";
  if (!input.id) input.id = uid("txf"); if (msg && !msg.id) msg.id = input.id + "-msg"; if (hint && !hint.id) hint.id = input.id + "-hint";
  input.setAttribute("aria-describedby", [hint && hint.id, msg && msg.id].filter(Boolean).join(" "));
  input.setAttribute("autocomplete", "off"); input.setAttribute("spellcheck", "false");
  const ptr = scale && (scale.querySelector("i") || scale.appendChild(document.createElement("i"))); if (scale && !scale.querySelector("b")) { const b = document.createElement("b"); b.style.right = "0"; scale.append(b); }
  const L = typeLayer(input, typeEl, {forceCaret: o.forceCaret, onMove: (x, on) => { if (ptr) ptr.style.transform = `translateX(${Math.max(0, x - parseFloat(getComputedStyle(input).paddingLeft))}px)`; }});
  const disabled = () => root.classList.contains("is-disabled");
  if (disabled()) { input.readOnly = true; input.setAttribute("aria-disabled", "true"); }
  const near = () => max && input.value.length >= max - (max < 12 ? 2 : 4);
  const upCount = () => { if (count) count.textContent = max ? `${input.value.length} of ${max}` : ""; root.classList.toggle("is-near", !!near()); };
  const flashHint = (text) => { if (!hint) return; hint.innerHTML = text; hint.style.color = "var(--ink)"; clearTimeout(hint._t); hint._t = later(() => { hint.innerHTML = hintText; hint.style.color = ""; }, 2600); };
  const validate = () => (o.validate ? o.validate(input.value) : "") || "";
  const setError = m => { root.classList.add("is-invalid"); input.setAttribute("aria-invalid", "true"); TX.say(msg, m, "error");
    const w = L.width(), bw = blank.clientWidth; root.style.setProperty("--tx-err-w", (w ? Math.min(w + 10, bw - 24) : Math.round(bw * .45)) + "px"); };
  const clear = () => { root.classList.remove("is-invalid"); input.removeAttribute("aria-invalid"); if (msg && msg.classList.contains("tx-msg--error")) TX.say(msg, "", "error"); };
  let touched = false;
  holder.addEventListener("pointerdown", e => { if (e.target !== input) { e.preventDefault(); input.focus(); const v = input.value.length; input.setSelectionRange(v, v); } });
  input.addEventListener("beforeinput", e => {
    if (disabled()) { e.preventDefault(); return; }
    if (o.allow && e.data && [...e.data].some(ch => !o.allow.test(ch))) { e.preventDefault(); TX.sfx.denied(.5); if (o.allowMsg) flashHint(o.allowMsg); }
  });
  input.addEventListener("keydown", e => {
    if (disabled()) { if (e.key.length === 1 || e.key === "Backspace") { TX.sfx.denied(.5); TX.shake(holder); } return; }
    if (e.metaKey || e.ctrlKey) return;
    if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) submit(); return; }
    if (e.key === "Escape" && o.onEscape) { o.onEscape(e); return; }
    if (e.key.length === 1) {
      if (max && input.value.length >= max && input.selectionStart === input.selectionEnd) { TX.sfx.denied(.45); if (count) { count.classList.remove("is-flash"); void count.offsetWidth; count.classList.add("is-flash"); } flashHint(TX.voice.nameLimit(max)); return; }
      if (o.allow && !o.allow.test(e.key)) return; // beforeinput refuses it with the reason
      e.key === " " ? TX.sfx.keySpace() : TX.sfx.key();
    } else if ((e.key === "Backspace" && (input.selectionStart > 0 || input.selectionEnd > 0)) || (e.key === "Delete" && input.selectionStart < input.value.length)) TX.sfx.keyBack();
  });
  input.addEventListener("input", () => { touched = true; upCount(); if (root.classList.contains("is-invalid") && !validate()) clear(); if (o.onInput) o.onInput(input.value); });
  input.addEventListener("blur", () => { if (touched && input.value.trim() && validate()) setError(validate()); });
  const submit = () => { const m = validate(); if (m) { setError(m); TX.sfx.denied(.7); TX.shake(holder); return false; }
    clear(); if (o.submitSound !== "none") { TX.sfx.ding(); later(() => TX.sfx.ratchet(6), 60); } if (o.onSubmit) o.onSubmit(input.value); return true; };
  upCount();
  const api = root._tx = {input, focus: () => input.focus(), setError, clear, submit, validate, render: () => { L.render(); upCount(); },
    get value() { return input.value; }, set value(v) { input.value = v; L.render(); upCount(); }};
  return api;
};

/* ---- 2. TABLE CODE ------------------------------------------------------------------------- */
TX.code = (root, o = {}) => {
  if (root._tx) return root._tx;
  const strip = $(".tx-code__strip", root), input = $(".tx-code__input", root), lamp = $(".tx-lamp", root), btn = $(".tx-code__ring", root), msg = $(".tx-msg", root);
  const N = 6; if (!msg.id) msg.id = (input.id || uid("txc")) + "-msg";
  input.setAttribute("aria-describedby", msg.id); input.maxLength = N; ["autocomplete", "spellcheck", "autocorrect"].forEach(a => input.setAttribute(a, "off")); input.setAttribute("autocapitalize", "characters");
  const cells = []; const r1 = document.createElement("i"); r1.className = "tx-rivet"; strip.prepend(r1);
  for (let i = 0; i < N; i++) { if (i === 3) { const s = document.createElement("span"); s.className = "tx-code__sep"; s.setAttribute("aria-hidden", "true"); strip.insertBefore(s, input); }
    const c = document.createElement("span"); c.className = "tx-code__cell"; c.style.setProperty("--i", i); c.setAttribute("aria-hidden", "true"); c.innerHTML = `<b></b><i class="tx-caret"></i>`; strip.insertBefore(c, input); cells.push(c); }
  const r2 = document.createElement("i"); r2.className = "tx-rivet"; strip.insertBefore(r2, input);
  const strike = document.createElement("span"); strike.className = "tx-code__strike"; strip.append(strike);
  let prev = "", state = "idle";
  const norm = ch => { ch = ch.toUpperCase(); if (ch === "0") ch = "O"; if (ch === "1") ch = "I"; return ch; };
  const ALPH = /^[A-Z2-9]$/; // what a code may hold: letters and 2–9 (a typed 0 or 1 reads as O or I)
  const isDis = () => root.classList.contains("is-disabled");
  const render = (fresh = false) => {
    const v = input.value, pos = Math.min(input.selectionStart == null ? v.length : input.selectionStart, N - 1), focused = document.activeElement === input || o.forceFocus;
    cells.forEach((c, i) => { const b = c.firstChild, ch = v[i] || ""; if (b.textContent !== ch) { b.textContent = ch; b.classList.toggle("is-new", fresh && !!ch); const r = hash(i, ch || " "); b.style.opacity = (.86 + r * .14).toFixed(2); b.style.top = (9 + (hash(i + 31, ch || " ") - .5) * .8).toFixed(2) + "px"; }
      const at = focused && i === pos && !(v.length === N && input.selectionStart === N); c.classList.toggle("is-at", at || (o.forceFocus && i === v.length));
      const car = c.lastChild; if ((at && !v[i]) || (o.forceFocus && i === v.length)) { car.classList.remove("is-on"); void car.offsetWidth; car.classList.add("is-on"); } else car.classList.remove("is-on"); });
    if (btn) btn.classList.toggle("is-ready", v.length === N && state === "idle");
    prev = v; };
  const setState = (s, m) => { state = s; root.classList.toggle("is-ringing", s === "ringing"); root.classList.toggle("is-refused", s === "refused"); root.classList.toggle("is-connected", s === "connected");
    lamp && (lamp.dataset.lamp = {ringing: "amber", connected: "green", refused: "red"}[s] || ""); lamp && lamp.classList.toggle("is-blink", s === "ringing");
    if (btn) { btn.setAttribute("aria-busy", s === "ringing" ? "true" : "false"); }
    if (m != null) TX.say(msg, m, {ringing: "busy", connected: "ok", refused: "error", idle: "hint"}[s] || "hint");
    input.setAttribute("aria-invalid", s === "refused" ? "true" : "false"); render(); };
  const edit = (v, pos) => { input.value = v.slice(0, N); input.setSelectionRange(pos, pos); if (state === "refused" || state === "connected") setState("idle", ""); else if (msg.classList.contains("tx-msg--error")) TX.say(msg, "", "hint"); render(true); };
  input.addEventListener("keydown", e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return; const v = input.value, s = input.selectionStart, en = input.selectionEnd;
    if (isDis() || state === "ringing") { if (e.key.length === 1 || e.key === "Backspace") { e.preventDefault(); TX.sfx.denied(.5); TX.shake(strip); } return; }
    if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) ring(); return; }
    if (e.key.length === 1) { e.preventDefault(); if (e.key === " " || e.key === "-" || e.key === "·") return;
      const ch = norm(e.key); if (!ALPH.test(ch)) { TX.sfx.denied(.45); TX.say(msg, TX.voice.codeChars, "hint"); return; }
      if (s >= N) { TX.sfx.denied(.45); TX.shake(strip); return; }
      TX.sfx.key(); const base = en > s ? v.slice(0, s) + v.slice(en) : v; edit(base.slice(0, s) + ch + base.slice(s + 1), s + 1); return; }
    if (e.key === "Backspace") { e.preventDefault(); if (en > s) { TX.sfx.keyBack(); edit(v.slice(0, s) + v.slice(en), s); } else if (s > 0) { TX.sfx.keyBack(); edit(v.slice(0, s - 1) + v.slice(s), s - 1); } return; }
    if (e.key === "Delete") { e.preventDefault(); if (s < v.length) { TX.sfx.keyBack(); edit(v.slice(0, s) + v.slice(s + 1), s); } return; }
    requestAnimationFrame(() => render());
  });
  input.addEventListener("paste", e => { e.preventDefault(); if (isDis() || state === "ringing") return; const t = (e.clipboardData || window.clipboardData).getData("text") || "";
    const v = [...t].map(norm).filter(ch => ALPH.test(ch)).join("").slice(0, N); if (!v) { TX.sfx.denied(.5); TX.say(msg, TX.voice.codeChars, "hint"); return; }
    TX.sfx.ratchet(Math.min(6, v.length)); edit(v, v.length); if (v.length === N) later(ring, 320); });
  input.addEventListener("input", () => { const v = [...input.value].map(norm).filter(ch => ALPH.test(ch)).join("").slice(0, N); if (v !== input.value) input.value = v; render(true); });
  ["focus", "blur", "keyup", "select"].forEach(ev => input.addEventListener(ev, () => requestAnimationFrame(() => render())));
  input.addEventListener("click", e => { const x = e.clientX; let k = cells.findIndex(c => { const r = c.getBoundingClientRect(); return x < r.right; }); if (k < 0) k = N; k = Math.min(k, input.value.length); input.setSelectionRange(k, k); render(); });
  const ring = () => {
    if (isDis()) { TX.sfx.denied(); TX.shake(strip); return; }
    if (state === "ringing") return; const v = input.value;
    if (v.length < N) { setState("idle"); TX.say(msg, TX.voice.codeShort(v.length), "error"); input.setAttribute("aria-invalid", "true"); TX.sfx.denied(.7); TX.shake(strip); input.focus(); return; }
    TX.sfx.ding(); later(() => TX.sfx.ratchet(6), 60); setState("ringing", "");
    const t1 = later(() => { if (state === "ringing") TX.say(msg, `<span class="tx-dots" aria-hidden="true"><i></i><i></i><i></i></span> ${TX.voice.codeRinging}`, "busy"); }, 300);
    Promise.resolve(o.onRing ? o.onRing(v) : {ok: false, msg: TX.voice.codeNone(v)}).then(r => { clearTimeout(t1);
      if (r && r.ok) { setState("connected", r.msg); TX.sfx.plug(); later(() => TX.sfx.tick(1), 120); }
      else { setState("refused", (r && r.msg) || TX.voice.codeNone(v)); TX.sfx.denied(); TX.shake(strip, false); } });
  };
  if (btn) TX.pressable(btn, {onCommit: ring, downSound: () => TX.sfx.chock()});
  if (isDis()) { input.readOnly = true; input.setAttribute("aria-disabled", "true"); }
  render();
  return root._tx = {input, ring, state: setState, set: v => { input.value = v; render(); }, render, get value() { return input.value; }};
};
TX.codeShow = root => { if (root._tx) return root._tx; const face = $(".tx-codeshow__face", root), btn = $(".tx-codeshow__copy", root), note = $(".tx-codeshow__note", root), msg = $(".tx-msg", root) || (root.nextElementSibling && root.nextElementSibling.matches(".tx-msg") ? root.nextElementSibling : null);
  const code = (face.dataset.code || face.textContent).replace(/[^A-Z0-9]/gi, "");
  const done = ok => { if (ok) { note.textContent = TX.voice.copied; note.classList.add("is-on"); TX.sfx.pencil(); clearTimeout(note._t); note._t = later(() => note.classList.remove("is-on"), 2000); }
    else { const r = document.createRange(); r.selectNodeContents(face); const s = getSelection(); s.removeAllRanges(); s.addRange(r); TX.say(msg, TX.voice.copyByHand, "hint"); } };
  TX.pressable(btn, {downSound: () => TX.sfx.click(), onCommit: () => { try { navigator.clipboard.writeText(code).then(() => done(true), () => done(false)); } catch (e) { done(false); } }});
  return root._tx = {code}; };

/* ---- 3. THE NOTARY'S TYPEWRITER ------------------------------------------------------------ */
TX.notary = (root, o = {}) => {
  if (root._tx) return root._tx;
  const ta = $(".tx-notary__ta", root), hold = $(".tx-notary__hold", root), typeEl = $(".tx-type", root), send = $(".tx-notary__send", root), msg = $(".tx-notary__msg", root), count = $(".tx-notary__count", root), rib = $(".tx-ribbon", root), out = $(".tx-notary__out", root);
  const max = ta.maxLength > 0 ? ta.maxLength : 400; let drafts = o.drafts != null ? o.drafts : 6; const dmax = o.draftsMax || 6;
  if (!msg.id) msg.id = uid("txn-msg"); ta.setAttribute("aria-describedby", msg.id); ta.setAttribute("spellcheck", "false");
  const L = typeLayer(ta, typeEl, {multiline: true, forceCaret: o.forceCaret});
  const upCount = () => { count.textContent = `${ta.value.length} of ${max} letters`; count.style.color = ta.value.length > max - 30 ? "var(--red)" : ""; };
  const upRibbon = () => { if (!rib) return; const f = drafts / dmax; $$(".tx-ribbon__spool", rib).forEach((s, i) => { s.style.setProperty("--sp-r", (i === 0 ? 4 + 9 * f : 4 + 9 * (1 - f)).toFixed(1) + "px"); });
    $(".tx-ribbon__t", rib).innerHTML = drafts ? `<b>${drafts}</b> of ${dmax} drafts left` : `<b>Ribbon spent</b> until next quarter`; rib.title = TX.voice.ribbonLeft(drafts, dmax);
    send.setAttribute("aria-disabled", drafts ? "false" : "true"); if (!drafts) send.dataset.reason = TX.voice.ribbonOut; };
  const clear = () => { root.classList.remove("is-invalid"); ta.removeAttribute("aria-invalid"); };
  ta.addEventListener("keydown", e => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); if (!e.repeat) { send.classList.add("is-down"); TX.sfx.chock(); later(() => { send.classList.remove("is-down"); draft(); }, 90); } return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Enter") { TX.sfx.ratchet(2); return; }
    if (e.key.length === 1) { if (ta.value.length >= max && ta.selectionStart === ta.selectionEnd) { TX.sfx.denied(.45); count.classList.remove("is-flash"); void count.offsetWidth; count.classList.add("is-flash"); return; } e.key === " " ? TX.sfx.keySpace() : TX.sfx.key(); }
    else if (e.key === "Backspace" && ta.selectionStart > 0) TX.sfx.keyBack(); });
  ta.addEventListener("input", () => { upCount(); if (root.classList.contains("is-invalid") && ta.value.trim().length >= 12) { clear(); TX.say(msg, "", "error"); } });
  hold.addEventListener("pointerdown", e => { if (e.target !== ta) { e.preventDefault(); ta.focus(); } });
  const fail = m => { root.classList.add("is-invalid"); ta.setAttribute("aria-invalid", "true"); TX.say(msg, m, "error"); TX.sfx.denied(.7); TX.shake(hold); ta.focus(); };
  let busy = false;
  const draft = () => {
    if (busy) return; if (!drafts) { TX.say(msg, TX.voice.ribbonOut, "warn"); TX.sfx.denied(); TX.shake(send, false); return; }
    const t = ta.value.trim(); if (!t) return fail(TX.voice.notaryEmpty); if (t.length < 12) return fail(TX.voice.notaryShort);
    clear(); busy = true; send.setAttribute("aria-busy", "true"); const lab = $(".lab", send), was = lab.textContent, kc = $(".tx-kc", send), kcWas = kc ? kc.innerHTML : "";
    TX.say(msg, "", "busy");
    const t1 = later(() => { if (kc) kc.innerHTML = `<span class="tx-dots"><i></i><i></i><i></i></span>`; }, 300);
    const t2 = later(() => { lab.textContent = "Drafting"; TX.say(msg, TX.voice.notaryBusy, "busy"); }, 1000);
    Promise.resolve(o.onDraft ? o.onDraft(t) : null).then(async r => { clearTimeout(t1); clearTimeout(t2); busy = false; send.setAttribute("aria-busy", "false"); lab.textContent = was; if (kc) kc.innerHTML = kcWas;
      if (!r) { TX.say(msg, "", "busy"); return; }
      if (r.error) { fail(r.error); return; }
      drafts = Math.max(0, drafts - 1); upRibbon(); TX.say(msg, r.counsel ? r.counsel : "", r.counsel ? "warn" : "ok");
      if (out) { out.hidden = false; out.classList.remove("is-in"); void out.offsetWidth; out.classList.add("is-in"); TX.sfx.slide(.7);
        $(".tx-draft__no", out).textContent = r.no || "NOT-" + String(1000 + Math.floor(Math.random() * 8999));
        const plain = $(".tx-draft__plain span", out), list = $(".tx-draft__clauses", out); plain.textContent = r.plain; list.innerHTML = "";
        for (let i = 0; i < r.clauses.length; i++) { const li = document.createElement("li"); li.dataset.n = `§${i + 1}`; list.append(li); await TX.typeOut(li, r.clauses[i], {speed: 12, step: 2}); } } });
  };
  TX.pressable(send, {onCommit: draft, downSound: () => TX.sfx.chock(), onRefuse: () => TX.say(msg, send.dataset.reason || TX.voice.ribbonOut, "warn")});
  upCount(); upRibbon();
  return root._tx = {draft, setDrafts: n => { drafts = n; upRibbon(); }, get value() { return ta.value; }, set value(v) { ta.value = v; L.render(); upCount(); }};
};

/* ---- 4. ROTARY SELECTOR -------------------------------------------------------------------- */
TX.rotary = (root, o = {}) => {
  if (root._tx) return root._tx;
  const plate = $(".tx-rotary__plate", root), rack = $(".tx-rack", root), opts = $$('[role="option"]', rack), note = $(".tx-rotary__note", root);
  const ITEM = 40; let index = Math.max(0, opts.findIndex(x => x.getAttribute("aria-selected") === "true")), active = index, turns = index, isOpen = false, typed = "", typedT = 0;
  if (!rack.id) rack.id = uid("txr-list"); plate.setAttribute("aria-controls", rack.id); plate.setAttribute("aria-expanded", "false"); plate.setAttribute("aria-haspopup", "listbox");
  opts.forEach((x, i) => { if (!x.id) x.id = rack.id + "-" + i; x.classList.add("tx-ticket"); x.style.setProperty("--i", i); x.style.setProperty("--tc", `var(--tx-tier-${(i % 5) + 1})`);
    if (!$(".no", x)) x.insertAdjacentHTML("beforeend", `<span class="no">No. ${String(i + 1).padStart(2, "0")}</span>`); });
  rack.insertAdjacentHTML("afterbegin", `<span class="tx-rack__rail" style="left:5px" aria-hidden="true"></span><span class="tx-rack__rail" style="right:5px" aria-hidden="true"></span>`);
  const label = x => (x.dataset.label || x.firstChild.textContent).trim();
  plate.innerHTML = `<i class="tx-screw" style="--a:${Math.round(rnd(-40, 40))}deg"></i><i class="tx-screw" style="--a:${Math.round(rnd(-40, 40))}deg"></i>
    <span class="tx-rotary__win" aria-hidden="true"><span class="tx-rotary__drum"><span class="tx-rotary__strip">${opts.map(x => `<span>${esc(label(x))}</span>`).join("")}</span></span></span>
    <span class="tx-knob" aria-hidden="true"><span class="tx-knob__turn"></span></span><span class="tx-sr tx-rotary__val"></span>`;
  const strip = $(".tx-rotary__strip", plate), turn = $(".tx-knob__turn", plate), val = $(".tx-rotary__val", plate);
  const enabled = i => opts[i] && opts[i].getAttribute("aria-disabled") !== "true";
  const isDis = () => root.classList.contains("is-disabled");
  if (isDis()) plate.setAttribute("aria-disabled", "true");
  const paint = () => { strip.style.transform = `translateY(${4 - index * ITEM}px)`; turn.style.transform = `rotate(${turns * 22.5}deg)`; val.textContent = label(opts[index]);
    opts.forEach((x, i) => { x.setAttribute("aria-selected", i === index ? "true" : "false"); const t = $(".tick", x); if (i === index && !t) x.insertAdjacentHTML("beforeend", `<span class="tick" aria-hidden="true">✓</span>`); if (i !== index && t) t.remove(); }); };
  const paintActive = () => { opts.forEach((x, i) => x.classList.toggle("is-active", i === active)); plate.setAttribute("aria-activedescendant", isOpen ? opts[active].id : "");
    const x = opts[active]; if (isOpen && x) { const top = x.offsetTop, bot = top + x.offsetHeight; if (top < rack.scrollTop + 8) rack.scrollTop = top - 8; else if (bot > rack.scrollTop + rack.clientHeight - 8) rack.scrollTop = bot - rack.clientHeight + 8; } };
  const step = (from, d) => { let i = from; for (let k = 0; k < opts.length; k++) { i = (i + d + opts.length) % opts.length; if (enabled(i)) return i; } return from; };
  const setIndex = (i, sound = true) => { if (i === index) return; const wrap = Math.abs(i - index) > 1 && ((i === 0 && index === opts.length - 1) || (index === 0 && i === opts.length - 1));
    turns += (wrap ? (i === 0 ? 1 : -1) : i - index); index = i; paint(); if (sound) { wrap ? TX.sfx.flutter() : TX.sfx.dial(); }
    if (o.onChange) o.onChange(opts[i].dataset.value, label(opts[i])); root.dispatchEvent(new CustomEvent("tx-change", {detail: {value: opts[i].dataset.value}})); };
  const place = () => { rack.classList.remove("is-up"); const st = root.closest(".tx-stage, .ll-stage"); if (!st) return;
    const sr = st.getBoundingClientRect(), r = plate.getBoundingClientRect(), k = sr.height / 1080, need = Math.min(opts.length, 7) * 52 + 30;
    if ((r.bottom - sr.top) / k + need > 1080 - 24 && (r.top - sr.top) / k > need) rack.classList.add("is-up"); };
  const open = () => { if (isOpen || isDis()) return; isOpen = true; active = index; place(); root.classList.add("is-open"); rack.classList.add("is-open"); plate.setAttribute("aria-expanded", "true"); TX.sfx.paper(.7); paintActive(); };
  const close = (choose) => { if (!isOpen) return; isOpen = false; root.classList.remove("is-open"); rack.classList.remove("is-open"); plate.setAttribute("aria-expanded", "false");
    if (choose) { TX.sfx.stamp(.6); setIndex(active, false); if (choose === "same") {} } else TX.sfx.tick(.4); paintActive(); };
  const refuse = () => { TX.sfx.denied(); TX.shake(plate, false); };
  plate.addEventListener("keydown", e => {
    if (e.metaKey || e.ctrlKey) return; if (isDis()) { if ([" ", "Enter", "ArrowUp", "ArrowDown"].includes(e.key)) { e.preventDefault(); refuse(); } return; }
    const k = e.key;
    if (!isOpen) {
      if (k === "ArrowDown" || k === "ArrowUp") { e.preventDefault(); if (e.altKey) { open(); return; } setIndex(step(index, k === "ArrowDown" ? 1 : -1)); return; }
      if (k === "Home" || k === "End") { e.preventDefault(); let i = k === "Home" ? -1 : opts.length; i = step(i, k === "Home" ? 1 : -1); setIndex(i); return; }
      if (k === " " || k === "Enter") { e.preventDefault(); if (e.repeat) return; root.classList.add("is-down"); TX.sfx.click(); later(() => root.classList.remove("is-down"), 120); open(); return; }
    } else {
      if (k === "ArrowDown" || k === "ArrowUp") { e.preventDefault(); active = step(active, k === "ArrowDown" ? 1 : -1); TX.sfx.dial(); paintActive(); return; }
      if (k === "Home" || k === "End") { e.preventDefault(); active = step(k === "Home" ? -1 : opts.length, k === "Home" ? 1 : -1); TX.sfx.dial(); paintActive(); return; }
      if (k === "Enter" || k === " ") { e.preventDefault(); if (!e.repeat) close(true); return; }
      if (k === "Escape") { e.preventDefault(); e.stopPropagation(); close(false); return; }
      if (k === "Tab") { close(false); return; }
    }
    if (k.length === 1 && /\S/.test(k)) { clearTimeout(typedT); typed += k.toLowerCase(); typedT = later(() => typed = "", 700);
      const from = isOpen ? active : index, n = opts.length; for (let j = 1; j <= n; j++) { const i = (from + (typed.length > 1 ? j - 1 : j)) % n; if (enabled(i) && label(opts[i]).toLowerCase().startsWith(typed)) { if (isOpen) { active = i; TX.sfx.dial(); paintActive(); } else setIndex(i); break; } } }
  });
  let downIn = false;
  plate.addEventListener("pointerdown", e => { if (e.button !== 0) return; if (isDis()) { refuse(); return; } downIn = true; root.classList.add("is-down"); TX.sfx.click(); });
  plate.addEventListener("pointerup", () => { if (!downIn) return; downIn = false; root.classList.remove("is-down"); isOpen ? close(false) : open(); });
  plate.addEventListener("pointerleave", () => { if (downIn) { downIn = false; root.classList.remove("is-down"); } });
  let wheelT = 0; plate.addEventListener("wheel", e => { if (document.activeElement !== plate || isOpen || isDis()) return; e.preventDefault(); const t = performance.now(); if (t - wheelT < 70) return; wheelT = t; setIndex(step(index, e.deltaY > 0 ? 1 : -1)); }, {passive: false});
  opts.forEach((x, i) => { x.addEventListener("pointerenter", () => { if (enabled(i) && isOpen) { active = i; paintActive(); } });
    x.addEventListener("click", e => { e.stopPropagation(); if (!enabled(i)) { TX.sfx.denied(.6); TX.shake(x); return; } active = i; close(true); plate.focus(); }); });
  document.addEventListener("pointerdown", e => { if (isOpen && !root.contains(e.target)) close(false); }, true);
  plate.addEventListener("blur", () => later(() => { if (isOpen && !root.contains(document.activeElement)) close(false); }, 0));
  paint(); paintActive();
  return root._tx = {open, close, set: v => { const i = opts.findIndex(x => x.dataset.value === String(v)); if (i >= 0) setIndex(i, false); }, get value() { return opts[index].dataset.value; }};
};

/* ---- 5. CARD CATALOGUE --------------------------------------------------------------------- */
const HATCH = ["repeating-linear-gradient(0deg,rgba(244,241,232,.8) 0 1px,transparent 1px 4px)", "repeating-linear-gradient(90deg,rgba(244,241,232,.8) 0 1px,transparent 1px 4px)", "repeating-linear-gradient(45deg,rgba(244,241,232,.8) 0 1px,transparent 1px 4px)",
  "repeating-linear-gradient(45deg,rgba(244,241,232,.8) 0 1px,transparent 1px 4px),repeating-linear-gradient(-45deg,rgba(244,241,232,.8) 0 1px,transparent 1px 4px)", "radial-gradient(circle,rgba(244,241,232,.9) 0 .8px,transparent 1.2px) 0 0/3px 3px",
  "radial-gradient(circle,rgba(244,241,232,.9) 0 1.2px,transparent 1.6px) 0 0/5px 5px", "radial-gradient(circle at 50% 0,transparent 2px,rgba(244,241,232,.8) 2px 3px,transparent 3.4px) 0 0/6px 4px", "rgba(244,241,232,.85)"];
TX.hatch = HATCH;
TX.cat = (root, o = {}) => {
  if (root._tx) return root._tx;
  const groups = o.groups || [], items = []; groups.forEach((g, gi) => g.items.forEach(it => items.push(Object.assign({g: gi}, it))));
  const id = root.id || uid("txcat"), lab = $(".tx-label", root); if (lab && !lab.id) lab.id = id + "-lab";
  const front = document.createElement("div"); front.className = "tx-cat__front";
  front.innerHTML = `<div class="tx-field"><div class="tx-holder"><div class="tx-blank"><input class="tx-input" id="${id}-in" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}-well" ${lab ? `aria-labelledby="${lab.id}"` : ""} placeholder="${esc(o.placeholder || "Type to search the drawer")}"><div class="tx-type" aria-hidden="true"></div><span class="tx-cat__chev" aria-hidden="true"></span></div></div></div>
    <button type="button" class="tx-pull" tabindex="-1" aria-label="Open the drawer"><i></i><i></i></button>`;
  const drawer = document.createElement("div"); drawer.className = "tx-cat__drawer";
  drawer.innerHTML = `<ul class="tx-cat__well" id="${id}-well" role="listbox" ${lab ? `aria-labelledby="${lab.id}"` : ""}></ul><span class="tx-cat__rod" aria-hidden="true"></span>`;
  const note = $(".tx-rotary__note, .tx-cat__note", root);
  root.insertBefore(front, note || null); root.insertBefore(drawer, note || null);
  const input = $(".tx-input", front), well = $(".tx-cat__well", drawer), pull = $(".tx-pull", front), field = $(".tx-field", front);
  const L = typeLayer(input, $(".tx-type", front));
  let sel = Math.max(-1, items.findIndex(it => it.value === o.value)), active = sel, isOpen = false, query = "", vis = [];
  const isDis = () => root.classList.contains("is-disabled");
  if (isDis()) { input.readOnly = true; input.setAttribute("aria-disabled", "true"); field.classList.add("is-disabled"); }
  const showLabel = () => { input.value = sel >= 0 ? items[sel].label : ""; L.render(); };
  const mark = (s, q) => { if (!q) return esc(s); const i = s.toLowerCase().indexOf(q); return i < 0 ? esc(s) : esc(s.slice(0, i)) + "<mark>" + esc(s.slice(i, i + q.length)) + "</mark>" + esc(s.slice(i + q.length)); };
  const build = () => { const q = query.trim().toLowerCase(); let h = "", tab = 0; vis = [];
    groups.forEach((g, gi) => { const its = items.map((it, i) => [it, i]).filter(([it]) => it.g === gi && (!q || (it.label + " " + (it.detail || "") + " " + g.label).toLowerCase().includes(q)));
      if (!its.length) return;
      h += `<li class="tx-guide" role="presentation" style="--ward:${g.ink || "#5d6b74"}; --hatch:${HATCH[(g.hatch != null ? g.hatch : gi) % 8]}; --tab-x:${18 + (tab++ % 4) * 96}px"><span><em>${esc(g.numeral || "")}</em>${esc(g.label)}</span></li>`;
      its.forEach(([it, i]) => { vis.push(i); h += `<li class="tx-icard" role="option" id="${id}-o${i}" data-i="${i}" aria-selected="${i === sel}"${it.disabled ? ` aria-disabled="true"` : ""}>
        <div class="tx-icard__t"><b>${mark(it.label, q)}</b>${it.price != null ? `<span class="p">ƒ${Number(it.price).toLocaleString("en-GB")}</span>` : ""}</div>
        <div class="tx-icard__d">${esc(it.disabled ? it.reason || "" : it.detail || "")}</div></li>`; }); });
    if (!vis.length) h = `<li class="tx-cat__empty" role="presentation"><b>${esc(TX.voice.catNone(query.trim()))}</b>${esc(TX.voice.catClear)}</li>`;
    well.innerHTML = h; $$(".tx-icard", well).forEach(c => { c.addEventListener("pointerenter", () => { const i = +c.dataset.i; if (!items[i].disabled) { active = i; paintActive(false); } });
      c.addEventListener("click", () => { const i = +c.dataset.i; if (items[i].disabled) { TX.sfx.denied(.6); TX.shake(c); return; } active = i; choose(); }); });
    if (!vis.includes(active) || (items[active] && items[active].disabled)) active = vis.find(i => !items[i].disabled) ?? -1; paintActive(true); };
  const paintActive = (scroll) => { $$(".tx-icard", well).forEach(c => c.classList.toggle("is-active", +c.dataset.i === active)); input.setAttribute("aria-activedescendant", isOpen && active >= 0 ? `${id}-o${active}` : "");
    if (scroll && isOpen && active >= 0) { const c = $(`#${id}-o${active}`, well); if (c) { const top = c.offsetTop - 30, bot = c.offsetTop + 60; if (top < well.scrollTop) well.scrollTop = top; else if (bot > well.scrollTop + well.clientHeight) well.scrollTop = bot - well.clientHeight; } } };
  const move = d => { const en = vis.filter(i => !items[i].disabled); if (!en.length) return; let k = en.indexOf(active); k = k < 0 ? 0 : Math.max(0, Math.min(en.length - 1, k + d)); if (en[k] !== active) { active = en[k]; TX.sfx.riffle(); } paintActive(true); };
  const place = () => { drawer.classList.remove("is-up"); const st = root.closest(".tx-stage, .ll-stage"); if (!st) return; const sr = st.getBoundingClientRect(), r = front.getBoundingClientRect(), k = sr.height / 1080;
    if ((r.bottom - sr.top) / k + 540 > 1080 - 16 && (r.top - sr.top) / k > 540) drawer.classList.add("is-up"); };
  const open = () => { if (isOpen || isDis()) return; isOpen = true; query = ""; place(); build(); root.classList.add("is-open"); input.setAttribute("aria-expanded", "true"); TX.sfx.drawer(); input.select(); };
  const close = () => { if (!isOpen) return; isOpen = false; root.classList.remove("is-open"); input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); showLabel(); TX.sfx.slideBack(.6); };
  const choose = () => { if (active < 0) return; sel = active; TX.sfx.stamp(.6); isOpen = true; close(); if (o.onChange) o.onChange(items[sel].value, items[sel]); };
  input.addEventListener("keydown", e => {
    if (isDis()) { if (e.key.length === 1 || /Arrow|Enter/.test(e.key)) { e.preventDefault(); TX.sfx.denied(); TX.shake(field.firstElementChild); } return; }
    const k = e.key;
    if (k === "ArrowDown" || k === "ArrowUp") { e.preventDefault(); if (!isOpen) { open(); return; } move(k === "ArrowDown" ? 1 : -1); return; }
    if (k === "PageDown" || k === "PageUp") { e.preventDefault(); if (isOpen) move(k === "PageDown" ? 5 : -5); return; }
    if (k === "Enter") { e.preventDefault(); if (e.repeat) return; if (isOpen) choose(); else open(); return; }
    if (k === "Escape") { if (!isOpen) return; e.preventDefault(); e.stopPropagation(); if (query) { query = ""; input.value = ""; L.render(); build(); TX.sfx.keyBack(); } else close(); return; }
    if (k === "Tab") { close(); return; }
    if (e.metaKey || e.ctrlKey) return;
    if (k.length === 1) { if (!isOpen) open(); k === " " ? TX.sfx.keySpace() : TX.sfx.key(); } else if (k === "Backspace") TX.sfx.keyBack(); });
  input.addEventListener("input", () => { if (!isOpen) open(); query = input.value; build(); });
  front.addEventListener("pointerdown", e => { if (isDis()) { TX.sfx.denied(); TX.shake(front); e.preventDefault(); return; } if (e.target.closest(".tx-pull")) return;
    if (!isOpen) { e.preventDefault(); input.focus(); open(); } });
  pull.addEventListener("pointerdown", e => { e.preventDefault(); if (isDis()) return; pull.classList.add("is-down"); TX.sfx.click(); });
  pull.addEventListener("pointerup", () => { if (!pull.classList.contains("is-down")) return; pull.classList.remove("is-down"); input.focus(); isOpen ? close() : open(); });
  pull.addEventListener("pointerleave", () => pull.classList.remove("is-down"));
  document.addEventListener("pointerdown", e => { if (isOpen && !o.forceOpen && !root.contains(e.target)) close(); }, true);
  input.addEventListener("blur", () => later(() => { if (isOpen && !o.forceOpen && !root.contains(document.activeElement)) close(); }, 0));
  showLabel();
  if (o.forceOpen) { isOpen = true; query = o.query || ""; input.value = query; L.render(); build(); root.classList.add("is-open"); input.setAttribute("aria-expanded", "true"); }
  return root._tx = {open, close, set: v => { sel = items.findIndex(it => it.value === v); showLabel(); }, get value() { return sel >= 0 ? items[sel].value : null; }};
};

/* ---- 6. ALMANAC LOOK-UP -------------------------------------------------------------------- */
const lev = (a, b) => { const m = a.length, n = b.length; if (Math.abs(m - n) > 2) return 9; let p = Array.from({length: n + 1}, (_, j) => j);
  for (let i = 1; i <= m; i++) { const c = [i]; for (let j = 1; j <= n; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[n]; };
TX.search = (root, o = {}) => {
  if (root._tx) return root._tx;
  const fieldEl = $(".tx-field", root), input = $(".tx-input", root), list = $(".tx-results", root), meta = $(".tx-search__meta", root), clearB = $(".tx-search__clear", root), rec = $(".tx-recent", root), emptyEl = $(".tx-search__empty", root);
  const entries = o.entries || [], chapters = o.chapters || [...new Set(entries.map(e => e.ch))], id = root.id || uid("txs");
  if (!list.id) list.id = id + "-res"; list.setAttribute("role", "listbox"); if (o.label) list.setAttribute("aria-label", o.label);
  input.setAttribute("role", "combobox"); input.setAttribute("aria-autocomplete", "list"); input.setAttribute("aria-controls", list.id); input.setAttribute("aria-expanded", "false");
  const F = TX.field(fieldEl, {submitSound: "none", onSubmit: () => openActive(), onEscape: e => { if (input.value) { e.preventDefault(); e.stopPropagation(); set(""); TX.sfx.keyBack(); } }});
  const vocab = [...new Set(entries.flatMap(e => (e.title + " " + (e.keys || "")).toLowerCase().match(/[a-z’']{4,}/g) || []))];
  let recents = []; try { recents = JSON.parse(localStorage.getItem("tx-recent") || "[]"); } catch (e) {} if (!recents.length && o.recent) recents = o.recent.slice();
  let hits = [], active = -1, t = 0;
  const mk = (s, q) => { if (!q) return esc(s); const re = new RegExp("(" + q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "ig"); return esc(s).replace(re, "<mark>$1</mark>"); };
  const snip = (s, q) => { const i = s.toLowerCase().indexOf(q); if (i < 0) return s.length > 110 ? s.slice(0, 108) + "…" : s; const a = Math.max(0, i - 40); return (a ? "…" : "") + s.slice(a, a + 110) + (a + 110 < s.length ? "…" : ""); };
  const run = () => { const q = input.value.trim().toLowerCase(); clearB && (clearB.hidden = !input.value); active = -1; input.removeAttribute("aria-activedescendant");
    if (!q) { hits = (o.featured || []).map(k => entries.find(e => e.id === k)).filter(Boolean); paint(""); return; }
    const stem = q.replace(/(ies|es|s|ing|ed)$/, "");
    hits = entries.map(e => { const tl = e.title.toLowerCase(), tx = (e.text + " " + (e.keys || "")).toLowerCase(); let s = 0;
      if (tl === q) s = 100; else if (tl.startsWith(q)) s = 80; else if (tl.includes(q)) s = 60; else if (stem.length > 2 && tl.includes(stem)) s = 50; else if ((e.keys || "").toLowerCase().includes(q)) s = 40; else if (tx.includes(q)) s = 20; else if (stem.length > 2 && tx.includes(stem)) s = 15;
      return [s, e]; }).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).map(([, e]) => e);
    paint(q); if (hits.length) active = -1; };
  const paint = q => { let h = "", n = 0;
    if (q && !hits.length) { const best = vocab.map(w => [lev(q, w), w]).sort((a, b) => a[0] - b[0])[0];
      list.innerHTML = ""; list.hidden = true; input.setAttribute("aria-expanded", "false");
      if (emptyEl) { emptyEl.hidden = false; $("p", emptyEl).innerHTML = esc(TX.voice.searchNone(input.value.trim())) + (best && best[0] <= 2 ? ` <button type="button" class="tx-link" data-q="${esc(best[1])}">${esc(TX.voice.searchMean(best[1]))}</button>` : " Try a shorter word.");
        const b = $(".tx-link", emptyEl); if (b) b.addEventListener("click", () => { set(b.dataset.q); input.focus(); TX.sfx.pencil(); }); }
      meta.innerHTML = `<span>${esc(TX.voice.searchCount(0, input.value.trim()))}</span>`; return; }
    if (emptyEl) emptyEl.hidden = true; list.hidden = false;
    chapters.forEach((c, ci) => { const hs = hits.filter(e => e.ch === c); if (!hs.length) return;
      h += `<li class="tx-results__group" role="presentation"><i>${["I", "II", "III", "IV", "V"][ci] || ""}</i>${esc(c)}</li>`;
      hs.forEach(e => { const k = hits.indexOf(e); n++; h += `<li class="tx-hit" role="option" id="${id}-h${k}" data-k="${k}" aria-selected="false"><div><div class="tx-hit__t">${mk(e.title, q)}</div><div class="tx-hit__s">${mk(snip(e.text, q), q)}</div></div>
        <span class="tx-arrow" data-act="open" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M5 2.5 L10.5 8 L5 13.5"/></svg></span></li>`; }); });
    list.innerHTML = h; input.setAttribute("aria-expanded", hits.length ? "true" : "false");
    meta.innerHTML = q ? `<span><b>${esc(TX.voice.searchCount(hits.length, input.value.trim()))}</b></span><span>↓ to browse · Return opens</span>` : `<span>Most consulted</span><span>/ to look up</span>`;
    $$(".tx-hit", list).forEach(r => { r.addEventListener("pointerdown", e => { if (e.target.closest(".tx-arrow")) r.classList.add("is-down"); });
      r.addEventListener("pointerup", () => r.classList.remove("is-down")); r.addEventListener("pointerleave", () => r.classList.remove("is-down"));
      r.addEventListener("click", e => { active = +r.dataset.k; paintActive(); if (e.target.closest(".tx-arrow")) openActive(); else { TX.sfx.pencil(); if (o.onSelect) o.onSelect(hits[active]); } }); });
  };
  const paintActive = () => { $$(".tx-hit", list).forEach(r => { const on = +r.dataset.k === active; r.classList.toggle("is-active", on); r.setAttribute("aria-selected", on ? "true" : "false"); });
    input.setAttribute("aria-activedescendant", active >= 0 ? `${id}-h${active}` : ""); const r = active >= 0 && $(`#${id}-h${active}`, list);
    if (r) { const top = r.offsetTop - 44, bot = r.offsetTop + r.offsetHeight; if (top < list.scrollTop) list.scrollTop = top; else if (bot > list.scrollTop + list.clientHeight) list.scrollTop = bot - list.clientHeight; } };
  const openActive = () => { if (t) { clearTimeout(t); t = 0; run(); } if (active < 0 && hits.length) active = 0; if (active < 0) { TX.sfx.denied(.5); return; } paintActive(); const e = hits[active]; TX.sfx.clip(); later(() => TX.sfx.paper(.6), 40);
    const q = input.value.trim(); if (q) { recents = [q, ...recents.filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 5); try { localStorage.setItem("tx-recent", JSON.stringify(recents)); } catch (er) {} paintRecent(); }
    if (o.onOpen) o.onOpen(e); };
  const paintRecent = () => { if (!rec) return; rec.innerHTML = recents.length ? `<span>Recent look-ups:</span>` + recents.map(r => `<button type="button" data-q="${esc(r)}">${esc(r)}</button>`).join("") : "";
    $$("button", rec).forEach(b => b.addEventListener("click", () => { set(b.dataset.q); input.focus(); TX.sfx.pencil(); })); };
  input.addEventListener("input", () => { clearTimeout(t); t = later(() => { t = 0; run(); if (input.value.trim() && hits.length) TX.sfx.whisper(); }, 90); });
  input.addEventListener("keydown", e => { if (t && /^(Arrow|Enter|Home|End)/.test(e.key)) { clearTimeout(t); t = 0; run(); } /* never act on a stale list */
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (!hits.length) return; active = e.key === "ArrowDown" ? Math.min(hits.length - 1, active + 1) : Math.max(-1, active - 1); TX.sfx.pencil(); paintActive(); if (active >= 0 && o.onSelect) o.onSelect(hits[active]); }
    if (e.key === "Home" && active >= 0) { e.preventDefault(); active = 0; paintActive(); } if (e.key === "End" && active >= 0) { e.preventDefault(); active = hits.length - 1; paintActive(); } });
  if (clearB) { clearB.addEventListener("pointerdown", e => { e.preventDefault(); clearB.classList.add("is-down"); TX.sfx.click(); }); clearB.addEventListener("pointerup", () => clearB.classList.remove("is-down"));
    clearB.addEventListener("click", () => { set(""); input.focus(); }); }
  const set = q => { input.value = q; F.render(); run(); };
  paintRecent(); run();
  return root._tx = {set, focus: () => input.focus(), get query() { return input.value; }};
};

/* ---- hydrate ------------------------------------------------------------------------------- */
TX.hydrate = (root = document) => {
  $$('[data-tx="field"]', root).forEach(el => TX.field(el, el.dataset.rule === "name" ? {validate: v => TX.rules.name(v), allow: TX.rules.nameAllow, allowMsg: TX.voice.nameChars} : {}));
  $$('[data-tx="code"]', root).forEach(el => TX.code(el));
  $$('[data-tx="codeshow"]', root).forEach(el => TX.codeShow(el));
  $$('[data-tx="rotary"]', root).forEach(el => TX.rotary(el));
  $$("[data-tx-btn]", root).forEach(el => TX.pressable(el, {downSound: el.classList.contains("tx-btn--secondary") ? () => TX.sfx.click() : () => TX.sfx.chock()}));
};
})();
/* =============================== END TX KIT v2 · JS ======================================= */

/* =====================================================================
   F8. CARDS & DOCUMENTS · window.LLCards (LL.cards) · from components/cards.html
   ===================================================================== */
(() => {
"use strict";
const C = window.LLCards = window.LLCards || {};
const K = () => window.Kit || null;
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const later = (fn, ms) => setTimeout(fn, ms), wait = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const rnd = (a, b) => a + Math.random() * (b - a);
const reduced = C.reduced = () => (K() && K().reduced != null) ? K().reduced : matchMedia("(prefers-reduced-motion: reduce)").matches;
const scale = () => (K() && K().scale) || 1;
C.$ = $; C.$$ = $$; C.esc = esc;
/* an animation's end, guaranteed: if the page is hidden or throttled, finish it after its own duration (+250 ms) */
const ended = (an) => { if (!an) return Promise.resolve(); const t = an.effect && an.effect.getComputedTiming ? an.effect.getComputedTiming().endTime : 600;
  return Promise.race([an.finished.catch(() => {}), wait((isFinite(t) ? t : 600) + 250).then(() => { try { an.finish(); } catch (_) {} })]); };
const still = () => reduced() || document.hidden;

/* ------------------------------------------------------------------
   1. SOUND. Kit voices pass through; the family adds its own (§3.4–3.5).
   ------------------------------------------------------------------ */
const lastT = {};
function au() { const k = K(); const a = k && k.audio; return a && a.c && !a.muted && a.noise ? a : null; }
function nz(a, d, t, dur, type, f, q, peak, att = .002) {
  const c = a.c, s = c.createBufferSource(); s.buffer = a.noise;
  const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
  const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + att); g.gain.exponentialRampToValueAtTime(.0001, t + att + dur);
  s.connect(fl).connect(g).connect(d); s.start(t, Math.random() * 1.5); s.stop(t + att + dur + .05); return fl;
}
function tn(a, d, t, type, f0, f1, dur, peak, att = .003) {
  const c = a.c, o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + att); g.gain.exponentialRampToValueAtTime(.0001, t + att + dur);
  o.connect(g).connect(d); o.start(t); o.stop(t + att + dur + .05); return o;
}
const VOICES = {
  chock(a, d, t){ nz(a, d, t, .008, "bandpass", 2500, 5, .55); tn(a, d, t, "sine", 140, 90, .04, .6); nz(a, d, t, .03, "lowpass", 900, .7, .25); },
  seat(a, d, t){ tn(a, d, t, "sine", 300, 0, .015, .22); nz(a, d, t, .01, "lowpass", 900, .7, .22); },
  pencil(a, d, t){ const f = nz(a, d, t, .04, "bandpass", 4000, 1.2, .13); f.frequency.setValueAtTime(4000, t); f.frequency.exponentialRampToValueAtTime(3000, t + .04); },
  clip(a, d, t){ nz(a, d, t, .006, "highpass", 2200, .7, .32); tn(a, d, t + .004, "sine", 1100, 0, .02, .08); },
  kiss(a, d, t){ nz(a, d, t, .025, "lowpass", 400, .7, .3, .008); },
  knock(a, d, t){ tn(a, d, t, "triangle", 180, 0, .05, .06); nz(a, d, t, .02, "lowpass", 600, .7, .05); },
  drawer(a, d, t){ const c = a.c, g = c.createGain(); g.gain.value = .5; const lfo = c.createOscillator(); lfo.frequency.value = 18; const lg = c.createGain(); lg.gain.value = .4;
    lfo.connect(lg).connect(g.gain); g.connect(d); lfo.start(t); lfo.stop(t + .25); nz(a, g, t, .2, "lowpass", 800, .7, .22, .03); tn(a, d, t + .2, "sine", 120, 70, .06, .3); nz(a, d, t + .2, .03, "lowpass", 500, .7, .2); },
  flip(a, d, t){ const f = nz(a, d, t, .2, "bandpass", 800, .8, .08, .04); f.frequency.setValueAtTime(700, t); f.frequency.exponentialRampToValueAtTime(3400, t + .2);
    nz(a, d, t + .33, .03, "highpass", 2400, .7, .2); tn(a, d, t + .33, "sine", 160, 70, .05, .22); nz(a, d, t + .33, .05, "bandpass", rnd(2200, 3400), 1, .08); },
  crack(a, d, t){ for (let i = 0; i < 5; i++) nz(a, d, t + i * rnd(.006, .018), .012, "bandpass", rnd(1200, 3400), 2.4, .24 - i * .035); tn(a, d, t, "sine", 230, 90, .05, .18); },
  unfold(a, d, t){ for (let i = 0; i < 2; i++) { const tt = t + i * .23; const f = nz(a, d, tt, .12, "bandpass", 1600, .8, .07, .03); f.frequency.exponentialRampToValueAtTime(3800, tt + .12); nz(a, d, tt + .12, .018, "highpass", 3000, .7, .13); tn(a, d, tt + .12, "sine", 190, 90, .03, .08); } },
  file(a, d, t){ const f = nz(a, d, t, .24, "bandpass", 2200, .9, .1); f.frequency.setValueAtTime(2200, t); f.frequency.exponentialRampToValueAtTime(480, t + .22); }
};
/* LLCards.play(name, ...args): family voice, else Kit.sfx, else the §3.4 fallback. Throttled to 35 ms per voice. */
const FALLBACK = {chock: "clunk", seat: "click", pencil: "tick", clip: "click", drawer: "slide", knock: null, kiss: null, flip: "paper", crack: "tick", unfold: "paper", file: "slide"};
C.play = (name, ...args) => {
  const now = performance.now(); if (lastT[name] && now - lastT[name] < 35) return; lastT[name] = now;
  const a = au();
  if (VOICES[name]) { if (!a) return; const g = a.c.createGain(); g.gain.value = (args[0] != null ? args[0] : 1) * rnd(.84, 1); g.connect(a.sfx); VOICES[name](a, g, a.c.currentTime + .003); return; }
  const k = K(); const fn = k && k.sfx && (k.sfx[name] || (FALLBACK[name] && k.sfx[FALLBACK[name]])); if (fn) fn(...args);
};
C.sfx = new Proxy({}, {get: (_, n) => (...a) => C.play(n, ...a)});

/* ------------------------------------------------------------------
   2. PRESS (§2.3, §16): seat on DOWN with sound, commit on UP inside, cancel otherwise.
      o: {onCommit, sound:'chock'|'clunk'|'click'|null, bell:bool, target:el (gets is-down), enter:true}
   ------------------------------------------------------------------ */
C.press = (el, o = {}) => {
  if (!el || el._llp) return el; el._llp = o; el._hs = 1; /* opt out of kit hover click (§3.3) */
  const tgt = o.target || el; let armed = false;
  const blocked = () => el.getAttribute("aria-disabled") === "true" || el.disabled || el.dataset.guard === "1" || (tgt !== el && tgt.getAttribute("aria-disabled") === "true");
  const down = () => {
    if (el.dataset.guard === "1") return false;
    if (blocked()) { C.play("denied"); C.shake(tgt, "small"); const k = K(); if (k && k.showTag && el.hasAttribute("data-tip")) k.showTag(el); o.onRefuse && o.onRefuse(el); return false; }
    armed = true; clearTimeout(tgt._upT); tgt.classList.remove("is-up"); tgt.classList.add("is-down");
    if (o.sound !== null) C.play(o.sound || "clunk"); o.onDown && o.onDown(el); return true;
  };
  const up = commit => {
    if (!armed) return; armed = false; tgt.classList.remove("is-down"); tgt.classList.add("is-up"); tgt._upT = later(() => tgt.classList.remove("is-up"), 220);
    if (commit) { if (o.bell) later(() => C.play("bell", .08), 90); o.onCommit && o.onCommit(el); } else o.onCancel && o.onCancel(el);
  };
  el.addEventListener("pointerdown", e => { if (e.button !== 0) return; if (down()) { try { el.setPointerCapture(e.pointerId); } catch (_) {} } });
  el.addEventListener("pointerup", e => { const r = el.getBoundingClientRect(); up(e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom); });
  el.addEventListener("pointercancel", () => up(false));
  el.addEventListener("keydown", e => {
    const k = e.key;
    if (k === " " || (k === "Enter" && o.enter !== false)) { e.preventDefault(); e.stopPropagation(); if (e.repeat) return; if (down() && k === "Enter") up(true); }
    else if (k === "Escape" && armed) { e.preventDefault(); e.stopPropagation(); up(false); }
  });
  el.addEventListener("keyup", e => { if (e.key === " ") { e.preventDefault(); if (armed) up(true); } });
  el.addEventListener("click", e => { e.preventDefault(); if (e.detail === 0 && !armed && !e._ll) { /* assistive tech or element.click() */ if (!blocked()) { o.onCommit && o.onCommit(el); } } });
  return el;
};
/* the meaning-change guard (§5.3.6) */
C.guard = (el, ms = 350) => { el.dataset.guard = "1"; later(() => { delete el.dataset.guard; }, ms); };
/* busy (§8.1): seated at once, three amber dots after 300 ms, the verb after 1 s */
C.busy = (btn, verb) => {
  btn.setAttribute("aria-busy", "true"); const keep = btn.innerHTML; btn._busyKeep = keep;
  const t1 = later(() => { const k = btn.querySelector(".ll-keycap"); if (k) k.outerHTML = `<span class="ll-busy-dots" aria-hidden="true"><i></i><i></i><i></i></span>`; }, 300);
  const t2 = verb ? later(() => { btn.firstChild && (btn.firstChild.nodeType === 3) && (btn.firstChild.textContent = verb + " "); }, 1000) : 0;
  return () => { clearTimeout(t1); clearTimeout(t2); btn.removeAttribute("aria-busy"); btn.innerHTML = btn._busyKeep; };
};

/* ------------------------------------------------------------------
   3. GROUPS of paper (deeds, envelopes, slips): one Tab stop, roving focus.
      o: {item:'.ll-deed', hit:'.ll-deed__hit', multi:true, onSelect(it,on), onOpen(it), orientation:'both'}
   ------------------------------------------------------------------ */
C.group = (root, o = {}) => {
  const isel = o.item || ".ll-deed", hsel = o.hit || ".ll-deed__hit";
  const items = () => $$(isel, root).filter(x => !x.hidden && !x.classList.contains("is-filing"));
  const hit = it => it.querySelector(hsel) || it;
  const rove = it => items().forEach(x => { hit(x).tabIndex = x === it ? 0 : -1; const p = x.querySelector(".ll-cd-arrowplate"); if (p) p.tabIndex = -1; });
  const select = (it, on) => {
    if (it.classList.contains("is-muted")) { C.play("denied"); C.shake(it, "small"); return; }
    on = on != null ? on : !it.classList.contains("is-selected");
    if (!o.multi && on) items().forEach(x => { if (x !== it) { x.classList.remove("is-selected"); hit(x).setAttribute("aria-pressed", "false"); } });
    it.classList.toggle("is-selected", on); hit(it).setAttribute("aria-pressed", String(on));
    C.play(on ? "paper" : "pencil"); o.onSelect && o.onSelect(it, on);
  };
  const wire = it => {
    if (it._llg) return; it._llg = 1; const h = hit(it);
    if (o.multi !== null) h.setAttribute("aria-pressed", String(it.classList.contains("is-selected")));
    C.press(h, {target: it, sound: null, enter: false, onCommit: () => { rove(it); o.select === false ? (o.onOpen && o.onOpen(it)) : select(it); }});
    h.addEventListener("focus", () => rove(it));
    const p = it.querySelector(".ll-cd-arrowplate"); if (p) C.press(p, {sound: "click", onCommit: () => o.onOpen && o.onOpen(it)});
  };
  items().forEach(wire); rove(items().find(x => x.classList.contains("is-selected")) || items()[0]);
  root.addEventListener("keydown", e => {
    const list = items(), i = list.findIndex(x => x.contains(document.activeElement)); if (i < 0) return;
    const fw = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[e.key];
    let j = null;
    if (fw) j = Math.max(0, Math.min(list.length - 1, i + fw));
    if (e.key === "Home") j = 0; if (e.key === "End") j = list.length - 1;
    if (j != null) { e.preventDefault(); if (j !== i) { rove(list[j]); hit(list[j]).focus({preventScroll: false}); C.play("tick", .5); } return; }
    if (e.key === "Enter" && !e.repeat) { e.preventDefault(); const it = list[i], p = it.querySelector(".ll-cd-arrowplate");
      if (p) { p.classList.add("is-down"); C.play("click"); later(() => p.classList.remove("is-down"), 120); } o.onOpen && o.onOpen(it); }
  });
  return {items, select, wire, rove, refresh(){ items().forEach(wire); if (!items().some(x => hit(x).tabIndex === 0) && items()[0]) rove(items()[0]); }};
};

/* ------------------------------------------------------------------
   4. FLIP (Gazette, Market Tip, a deed turned over). Lifts, turns, lands.
   ------------------------------------------------------------------ */
C.flip = (el, to) => {
  const inner = el.querySelector(":scope > .ll-flip__in"); const cur = el.dataset.face || "front";
  to = to || (cur === "back" ? "front" : "back"); if (to === cur || el._flipping) return Promise.resolve(to);
  el._flipping = true; el.classList.add("is-flipping"); C.play("flip");
  const faces = {front: el.querySelector(".ll-flip__front"), back: el.querySelector(".ll-flip__back")};
  const done = () => { el.dataset.face = to; el._flipping = false; el.classList.remove("is-flipping"); faces[cur] && faces[cur].setAttribute("inert", ""); faces[to] && faces[to].removeAttribute("inert");
    el.setAttribute("aria-label", el.dataset[to + "Label"] || el.getAttribute("aria-label") || ""); el.dispatchEvent(new CustomEvent("ll-flipped", {bubbles: true, detail: {face: to}})); return to; };
  if (still() || !inner.animate) {
    return inner.animate ? ended(inner.animate([{opacity: 1}, {opacity: 0}], {duration: 70})).then(() => { done(); return ended(inner.animate([{opacity: 0}, {opacity: 1}], {duration: 80})); }).then(() => to) : Promise.resolve(done());
  }
  const D = 380, H = D / 2, P = "perspective(1800px) ", out = faces[cur], inn = faces[to];
  if (inn) inn.inert = false;
  const sh = el.querySelector(":scope > .ll-flip__shadow");
  sh && sh.animate([{transform: "translateY(14px) scale(1)", opacity: 1}, {transform: "translateY(36px) scale(.84)", opacity: .5}, {transform: "translateY(14px) scale(1)", opacity: 1}], {duration: D, easing: "cubic-bezier(.4,0,.2,1)"});
  const shade = f => f && f.querySelector(":scope > .ll-flip__shade");
  const a = out.animate([{transform: P + "translateY(0) rotateY(0deg) scale(1)"}, {transform: P + "translateY(-26px) rotateY(90deg) scale(1.04)"}], {duration: H, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards"});
  const b = inn.animate([{transform: P + "translateY(-26px) rotateY(-90deg) scale(1.04)", opacity: 0}, {opacity: 1, offset: .04}, {transform: P + "translateY(0) rotateY(0deg) scale(1)", opacity: 1}], {duration: H, delay: H, easing: "cubic-bezier(0,0,.2,1)", fill: "backwards"});
  const s1 = shade(out) && shade(out).animate([{opacity: 0}, {opacity: .9}], {duration: H, fill: "forwards"});
  const s2 = shade(inn) && shade(inn).animate([{opacity: .9}, {opacity: 0}], {duration: H, delay: H, fill: "backwards"});
  return Promise.all([ended(a), ended(b)]).then(() => { done(); [a, b, s1, s2].forEach(x => x && x.cancel());
    inner.animate([{rotate: ".6deg"}, {rotate: "0deg"}], {duration: 200, easing: "cubic-bezier(.34,1.32,.64,1)"}); return to; });
};

/* ------------------------------------------------------------------
   5. DOCUMENTS: arrive, leave, one at a time, focus trapped and returned.
      arrive(el,{from:'right'|'wicket'|'post'|'clip'|{x,y}})   leave(el,{to:element})
   ------------------------------------------------------------------ */
const ARRIVE = {
  right:  [{transform: "translate(150px,26px) rotate(3deg)", opacity: 0}, {transform: "none", opacity: 1}],
  wicket: [{transform: "translateY(120px)", opacity: 0, clipPath: "inset(0 0 100% 0)"}, {transform: "none", opacity: 1, clipPath: "inset(0 0 0 0)"}],
  clip:   [{transform: "translateY(-40px) rotate(-1deg)", opacity: 0}, {transform: "none", opacity: 1}]
};
C.arrive = (el, o = {}) => {
  const from = o.from || "right"; el.hidden = false;
  if (still() || !el.animate) return el.animate ? ended(el.animate([{opacity: 0}, {opacity: 1}], {duration: 150})) : Promise.resolve();
  let kf = ARRIVE[from];
  if (!kf && from && (from.nodeType || from.x != null)) { const d = delta(el, from); kf = [{transform: `translate(${d.x}px,${d.y}px) scale(.3) rotate(-8deg)`, opacity: 0}, {transform: "none", opacity: 1}]; }
  const an = el.animate(kf || ARRIVE.right, {duration: 420, easing: "cubic-bezier(0,0,.2,1)", composite: "add"});
  const sheet = el.querySelector(".ll-doc__sheet, .ll-dossier__folder") || el;
  const e = ended(an); e.then(() => sheet.animate([{rotate: ".6deg"}, {rotate: "0deg"}], {duration: 200, delay: 60, easing: "cubic-bezier(.34,1.32,.64,1)", fill: "backwards"}));
  return e;
};
function delta(el, to) {
  const r = el.getBoundingClientRect(), s = scale();
  const t = to.getBoundingClientRect ? to.getBoundingClientRect() : {left: to.x, top: to.y, width: 0, height: 0};
  return {x: ((t.left + t.width / 2) - (r.left + r.width / 2)) / s, y: ((t.top + t.height / 2) - (r.top + r.height / 2)) / s};
}
C.leave = (el, o = {}) => {
  if (still() || !el.animate) return (el.animate ? ended(el.animate([{opacity: 1}, {opacity: 0}], {duration: 120, fill: "forwards"})) : Promise.resolve()).then(() => { el.hidden = true; el.getAnimations && el.getAnimations().forEach(a => a.cancel()); });
  const d = o.to ? delta(el, o.to) : {x: -60, y: 90};
  return ended(el.animate([{transform: "none", opacity: 1}, {transform: `translate(${d.x}px,${d.y}px) scale(.28) rotate(-6deg)`, opacity: 0}], {duration: 320, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards", composite: "add"}))
    .then(() => { el.hidden = true; el.getAnimations().forEach(a => a.cancel()); });
};
const stack = [];
C.openDoc = async (el, o = {}) => {
  const top = stack[stack.length - 1]; if (top && top.el !== el) await C.closeDoc(top.el, {quiet: true});
  stack.push({el, o, prev: o.opener || document.activeElement});
  el.setAttribute("role", el.getAttribute("role") || "dialog"); el.setAttribute("aria-modal", "true");
  el.hidden = false; o.dim && o.dim.classList.add("on", "is-on");
  const snd = o.sound || {right: "slide", wicket: "slide", clip: "clip", post: "unfold"}[typeof o.from === "string" ? o.from : "right"] || "slide";
  C.play(snd); if (o.from === "wicket" || o.from === "right" || !o.from) later(() => C.play("bell", .05), 120);
  if (!el._trap) { el._trap = 1; el.addEventListener("keydown", e => { if (e.key !== "Tab") return; const f = $$("button:not([disabled]):not([inert] *), [href], [tabindex]:not([tabindex='-1']):not([inert] *)", el).filter(n => n.offsetParent !== null && !n.closest("[inert]")); if (!f.length) return;
      const i = f.indexOf(document.activeElement); if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); } });
    const x = el.querySelector(":scope > .ll-x"); if (x) C.press(x, {sound: "click", onCommit: () => C.closeDoc(el)}); }
  const arr = o.unfold ? C.unfold(el) : C.arrive(el, {from: o.from});
  const doFocus = () => { if (C.topDoc() !== el) return; const f = o.focus || el.querySelector("[autofocus]") || el.querySelector(".ll-mcard__actions .ll-btn:not([aria-disabled='true'])") || el.querySelector(".ll-btn:not([inert] *), .ll-x, button:not([inert] *)");
    f && f.focus({preventScroll: true}); if (f && f.classList.contains("ll-btn")) C.guard(f, 350); };
  if (o.unfold) { el.tabIndex = -1; el.focus({preventScroll: true}); arr.then(doFocus); } else doFocus();
  return arr;
};
C.closeDoc = async (el, o = {}) => {
  const i = stack.findIndex(s => s.el === el); if (i < 0) return false;
  const [L] = stack.splice(i, 1);
  if (!o.force && L.o.onClose && L.o.onClose(el) === false) { stack.splice(i, 0, L); return false; }
  if (!o.quiet) C.play("file");
  L.o.dim && L.o.dim.classList.remove("on", "is-on");
  if (L.prev && L.prev.focus && document.contains(L.prev)) L.prev.focus({preventScroll: true});
  await C.leave(el, {to: o.to || L.o.fileTo});
  L.o.afterClose && L.o.afterClose(el);
  return true;
};
C.topDoc = () => (stack[stack.length - 1] || {}).el || null;
function escClose() {
  const t = stack[stack.length - 1]; if (!t) return false;
  if (t.el.classList.contains("is-mandatory")) { C.play("denied"); const m = t.el.querySelector(".ll-mcard__must"); C.shake(m || t.el, "small"); return true; }
  C.closeDoc(t.el); return true;
}
document.addEventListener("ll-escape", escClose); document.addEventListener("ll-back", escClose);
if (!K()) addEventListener("keydown", e => { if (e.key === "Escape") escClose(); });
/* a click while a document is still arriving or unfolding skips the motion; the click is swallowed (§2.1) */
document.addEventListener("pointerdown", e => { const d = e.target.closest && e.target.closest(".ll-doc"); if (!d || !d.getAnimations) return;
  const run = d.getAnimations({subtree: true}).filter(a => { if (a.playState !== "running" || !a.effect) return false; const t = a.effect.getComputedTiming(); return t.endTime !== Infinity && t.duration >= 300; });
  if (run.length) { run.forEach(a => a.finish()); e.stopPropagation(); e.preventDefault(); } }, true);

/* ------------------------------------------------------------------
   6. UNFOLD: a document folded in thirds opens on the counter (memos, letters).
   ------------------------------------------------------------------ */
C.unfold = (el) => {
  el.hidden = false; const sheet = el.querySelector(".ll-doc__sheet"); if (!sheet) return Promise.resolve();
  C.play("unfold");
  const w = sheet.offsetWidth, h = sheet.offsetHeight, t3 = h / 3;
  if (still() || !el.animate || !h) return el.animate ? ended(el.animate([{opacity: 0}, {opacity: 1}], {duration: 150})) : Promise.resolve();
  const ov = document.createElement("div"); ov.className = "ll-unfold"; ov.setAttribute("aria-hidden", "true");
  const mk = k => { const p = document.createElement("div"); p.className = "ll-unfold__p"; p.style.top = (k * t3) + "px"; p.style.height = Math.ceil(t3 + .5) + "px";
    const f = document.createElement("div"); f.className = "ll-unfold__f"; const cl = sheet.cloneNode(true); cl.removeAttribute("id"); $$("[id]", cl).forEach(n => n.removeAttribute("id"));
    cl.style.cssText = `position:absolute; left:0; top:${-k * t3}px; width:${w}px; height:${h}px; margin:0`; cl.setAttribute("inert", ""); f.appendChild(cl);
    const b = document.createElement("div"); b.className = "ll-unfold__b"; p.append(f, b); ov.appendChild(p); return p; };
  const p0 = mk(0), p1 = mk(1), p2 = mk(2);
  p0.style.transformOrigin = "50% 100%"; p2.style.transformOrigin = "50% 0%";
  p0.style.zIndex = 3; p2.style.zIndex = 2; p1.style.zIndex = 1;
  sheet.style.visibility = "hidden"; el.appendChild(ov); el.classList.add("is-unfolding");
  const ease = "cubic-bezier(.4,0,.2,1)", P = "perspective(1400px) ", X = 88 / 178;
  const swap = (p, delay) => { const f = p.firstChild, bk = p.lastChild;
    f.animate([{opacity: 0}, {opacity: 0, offset: X}, {opacity: 1, offset: X + .001}, {opacity: 1}], {duration: 260, delay, easing: ease, fill: "backwards"});
    bk.animate([{opacity: 1}, {opacity: 1, offset: X}, {opacity: 0, offset: X + .001}, {opacity: 0}], {duration: 260, delay, easing: ease, fill: "backwards"}); };
  const lift = el.animate([{transform: "translateY(60px) scale(.96)", opacity: 0}, {transform: "none", opacity: 1, offset: .25}, {transform: "none", opacity: 1}], {duration: 520, easing: "cubic-bezier(0,0,.2,1)", composite: "add"});
  const a = p0.animate([{transform: P + "rotateX(-178deg)"}, {transform: P + "rotateX(0deg)"}], {duration: 260, delay: 90, easing: ease, fill: "backwards"}); swap(p0, 90);
  const b = p2.animate([{transform: P + "rotateX(178deg)"}, {transform: P + "rotateX(0deg)"}], {duration: 260, delay: 260, easing: ease, fill: "backwards"}); swap(p2, 260);
  const fin = () => { sheet.style.visibility = ""; ov.remove(); el.classList.remove("is-unfolding"); };
  return Promise.all([ended(a), ended(b), ended(lift)]).then(fin, fin);
};

/* ------------------------------------------------------------------
   7. IMPRESSIONS: inked rubber on paper. Shape + word carry the meaning (§7.4).
      impress(target,{text,sub,shape:'round'|'rect'|'hex'|'oval',color,at:{x,y} (% or px),tilt,size,strike,hitstop,sound})
   ------------------------------------------------------------------ */
const INK = {green: "#2f6b3f", red: "#a3271f", blue: "#2a3f6b", violet: "#5a3f7a", black: "#1f1d1a"};
let impN = 0;
function ensureDefs() {
  if (document.getElementById("ll-ink")) return;
  const d = document.createElement("div");
  d.innerHTML = `<svg aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0;overflow:hidden"><defs>
  <filter id="ll-ink" x="-6%" y="-6%" width="112%" height="112%" color-interpolation-filters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency="1.15" numOctaves="2" seed="7" result="t"/>
    <feDisplacementMap in="SourceGraphic" in2="t" scale="1.8" xChannelSelector="R" yChannelSelector="G" result="d"/>
    <feTurbulence type="fractalNoise" baseFrequency=".085" numOctaves="2" seed="13" result="b"/>
    <feColorMatrix in="b" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2.2 1.9" result="m"/>
    <feComposite in="d" in2="m" operator="in"/>
  </filter></defs></svg>`;
  document.body.appendChild(d.firstChild);
}
C.impressSVG = (o = {}) => {
  const c = INK[o.color] || o.color || INK.red, text = esc(o.text || "PAID"), sub = esc(o.sub || ""), shape = o.shape || "round", n = ++impN;
  const g = `fill="none" stroke="${c}"`, ft = `font-family="Special Elite, 'Courier New', monospace" fill="${c}"`;
  if (shape === "round") { const s = o.size || 150, fs = text.length > 6 ? 21 : text.length > 4 ? 25 : 30;
    return `<svg viewBox="0 0 150 150" width="${s}" height="${s}" aria-hidden="true"><defs><path id="llarc${n}" d="M 22 75 A 53 53 0 1 1 128 75"/><path id="llarb${n}" d="M 18 75 A 57 57 0 0 0 132 75"/></defs><g filter="url(#ll-ink)">
      <circle cx="75" cy="75" r="70" ${g} stroke-width="5"/><circle cx="75" cy="75" r="63" ${g} stroke-width="1.6"/><path d="M38 64 H112 M38 90 H112" ${g} stroke-width="1.6"/>
      <text ${ft} font-size="13" letter-spacing="2.6"><textPath href="#llarc${n}" startOffset="50%" text-anchor="middle">${sub}</textPath></text>
      <text ${ft} font-size="12" letter-spacing="3"><textPath href="#llarb${n}" startOffset="50%" text-anchor="middle">${esc(o.sub2 || "★ PORTHAVEN ★")}</textPath></text>
      <text x="75" y="${75 + fs * .36}" ${ft} font-size="${fs}" text-anchor="middle" letter-spacing="2">${text}</text></g></svg>`; }
  if (shape === "oval") { const s = o.size || 230;
    return `<svg viewBox="0 0 230 130" width="${s}" height="${s * 130 / 230}" aria-hidden="true"><defs><path id="llarc${n}" d="M 30 70 A 85 46 0 0 1 200 70"/></defs><g filter="url(#ll-ink)">
      <ellipse cx="115" cy="65" rx="110" ry="60" ${g} stroke-width="5"/><ellipse cx="115" cy="65" rx="101" ry="52" ${g} stroke-width="1.6"/>
      <text ${ft} font-size="13" letter-spacing="3"><textPath href="#llarc${n}" startOffset="50%" text-anchor="middle">${sub}</textPath></text>
      <text x="115" y="${o.sub ? 86 : 78}" ${ft} font-size="${text.length > 8 ? 27 : 34}" text-anchor="middle" letter-spacing="3">${text}</text></g></svg>`; }
  if (shape === "hex") { const s = o.size || 190;
    return `<svg viewBox="0 0 190 110" width="${s}" height="${s * 110 / 190}" aria-hidden="true"><g filter="url(#ll-ink)">
      <path d="M30 5 H160 L185 55 L160 105 H30 L5 55 Z M30 5 l6 10 M160 5 l-6 10 M30 105 l6 -10 M160 105 l-6 -10" ${g} stroke-width="5" stroke-linejoin="round"/><path d="M36 14 H154 L175 55 L154 96 H36 L15 55 Z" ${g} stroke-width="1.5"/>
      <text x="95" y="${o.sub ? 62 : 70}" ${ft} font-size="40" text-anchor="middle" letter-spacing="7">${text}</text>${sub ? `<text x="95" y="86" ${ft} font-size="13" text-anchor="middle" letter-spacing="3">${sub}</text>` : ""}</g></svg>`; }
  /* rect, with an optional diagonal strike bar (DENIED, VOID) */
  const w = Math.max(170, Math.round(44 + (o.text || "").length * 29.8)), h = o.sub ? 96 : 80, rw = o.size || w;
  return `<svg viewBox="0 0 ${w} ${h}" width="${rw}" height="${Math.round(rw * h / w)}" aria-hidden="true"><g filter="url(#ll-ink)">
    <rect x="3" y="3" width="${w - 6}" height="${h - 6}" rx="4" ${g} stroke-width="5"/><rect x="10" y="10" width="${w - 20}" height="${h - 20}" rx="2" ${g} stroke-width="1.5"/>
    <text x="${w / 2}" y="${o.sub ? 52 : 54}" ${ft} font-size="38" text-anchor="middle" letter-spacing="7">${text}</text>${sub ? `<path d="M22 64 H${w - 22}" ${g} stroke-width="1.5"/><text x="${w / 2}" y="82" ${ft} font-size="13" text-anchor="middle" letter-spacing="3">${sub}</text>` : ""}
    ${o.strike ? `<path d="M14 ${h - 12} L${w - 14} 12" ${g} stroke-width="6" stroke-linecap="round"/>` : ""}</g></svg>`;
};
C.impress = (target, o = {}) => {
  ensureDefs(); if (getComputedStyle(target).position === "static") target.style.position = "relative";
  const el = document.createElement("div"); el.className = "ll-impress"; el.setAttribute("role", "img"); el.setAttribute("aria-label", (o.text || "Paid") + (o.sub ? ", " + o.sub : ""));
  el.innerHTML = C.impressSVG(o);
  const tilt = o.tilt != null ? o.tilt : (K() && K().tilt ? Math.max(-4, Math.min(6, K().tilt() * .45)) : rnd(-4, 6));
  el.style.setProperty("--tilt", tilt + "deg"); el.style.setProperty("--ink-o", String(o.opacity || rnd(.78, .92).toFixed(2)));
  const at = o.at || {x: "50%", y: "50%"}; el.style.setProperty("--x", typeof at.x === "number" ? at.x + "px" : at.x); el.style.setProperty("--y", typeof at.y === "number" ? at.y + "px" : at.y);
  target.appendChild(el);
  if (o.slam !== false) { void el.offsetWidth; el.classList.add("is-slam"); if (o.hitstop) el.classList.add("is-hitstop"); if (o.sound !== false) later(() => C.play("stamp"), o.hitstop ? 90 : 60); }
  return el;
};

/* ------------------------------------------------------------------
   8. SHAKE the thing that was hit (§2.5). Reduced motion: a 2-pulse red rim flash.
   ------------------------------------------------------------------ */
C.shake = (el, tier = "small", o = {}) => {
  if (!el) return;
  if (reduced() || !el.animate) { if (tier !== "small") { el.classList.remove("is-rimflash"); void el.offsetWidth; el.classList.add("is-rimflash"); later(() => el.classList.remove("is-rimflash"), 1050); } return; }
  const T = {small: {a: 5, b: 0, r: 0, d: 300}, medium: {a: 4, b: 2, r: 0, d: 300}, large: {a: 8, b: 3, r: 1, d: 500}}[tier] || {a: 5, b: 0, r: 0, d: 300};
  const k = [0, 1, -.8, .55, -.35, .18, 0].map((m, i) => ({translate: `${T.a * m}px ${T.b * (i % 2 ? -m : m)}px`, rotate: `${T.r * m}deg`}));
  el.animate(k, {duration: T.d, easing: "cubic-bezier(.2,.8,.2,1)", composite: "add"});
  if (tier === "large" && o.hud) o.hud.animate([0, 1, -.7, .4, 0].map(m => ({translate: `${2 * m}px ${m}px`})), {duration: 320});
};

/* ------------------------------------------------------------------
   9. GUILLOCHE: banknote borders woven along the edge, plus hypotrochoid rosettes.
      <svg class="ll-guil" data-guil="sepia|blue|green|red|violet|ward" data-inset="9" data-band="7" data-rosettes></svg>
   ------------------------------------------------------------------ */
const GC = {sepia: "rgba(107,74,43,.62)", blue: "rgba(42,63,107,.6)", green: "rgba(47,107,63,.6)", red: "rgba(163,39,31,.55)", violet: "rgba(90,63,122,.6)", ink: "rgba(31,29,26,.62)"};
C.rosettePath = (cx, cy, rad, o = {}) => {
  const R = 1, r = o.r || .3, d = o.d || .75, rot = o.rot || 0, k = (R - r) / r, turns = o.turns || 3, N = o.n || 900, m = rad / (R - r + d);
  let p = ""; for (let i = 0; i <= N; i++) { const t = i / N * Math.PI * 2 * turns; const x = (R - r) * Math.cos(t) + d * Math.cos(k * t), y = (R - r) * Math.sin(t) - d * Math.sin(k * t);
    const xr = x * Math.cos(rot) - y * Math.sin(rot), yr = x * Math.sin(rot) + y * Math.cos(rot); p += (i ? "L" : "M") + (cx + xr * m).toFixed(2) + " " + (cy + yr * m).toFixed(2); }
  return p;
};
C.rosetteSVG = (o = {}) => {
  const s = o.size || 200, c = GC[o.color] || o.color || GC.sepia, L = o.layers || 3;
  let paths = ""; for (let i = 0; i < L; i++) paths += `<path d="${C.rosettePath(s / 2, s / 2, s / 2 - 2 - i * s * .035, {r: o.r || .3, d: (o.d || .75) - i * .06, rot: i * Math.PI / (10 * L)})}" stroke="${c}" stroke-width="${o.stroke || .6}" fill="none"/>`;
  return `<svg viewBox="0 0 ${s} ${s}" aria-hidden="true">${paths}</svg>`;
};
function rrPoint(s, W, H, i, rr) {
  /* point + inward normal at arc length s along a rounded rectangle inset by i */
  const w = W - 2 * i - 2 * rr, h = H - 2 * i - 2 * rr, q = Math.PI * rr / 2, segs = [w, q, h, q, w, q, h, q];
  const P = segs.reduce((a, b) => a + b, 0); s = ((s % P) + P) % P; let k = 0; while (s > segs[k]) { s -= segs[k]; k++; }
  const x0 = i + rr, y0 = i + rr, x1 = W - i - rr, y1 = H - i - rr;
  switch (k) {
    case 0: return {x: x0 + s, y: i, nx: 0, ny: 1};
    case 2: return {x: W - i, y: y0 + s, nx: -1, ny: 0};
    case 4: return {x: x1 - s, y: H - i, nx: 0, ny: -1};
    case 6: return {x: i, y: y1 - s, nx: 1, ny: 0};
    default: { const a = s / rr, base = {1: -Math.PI / 2, 3: 0, 5: Math.PI / 2, 7: Math.PI}[k], cx = {1: x1, 3: x1, 5: x0, 7: x0}[k], cy = {1: y0, 3: y1, 5: y1, 7: y0}[k];
      const t = base + a; return {x: cx + rr * Math.cos(t), y: cy + rr * Math.sin(t), nx: -Math.cos(t), ny: -Math.sin(t)}; }
  }
}
C.guilloche = (svg) => {
  const host = svg.parentElement; if (!host) return;
  const W = host.offsetWidth, H = host.offsetHeight; if (!W || !H) return;
  if (svg._gw === W && svg._gh === H) return; svg._gw = W; svg._gh = H;
  const key = svg.dataset.guil || "sepia", c = key === "ward" ? (getComputedStyle(host).getPropertyValue("--ward").trim() || GC.sepia) : (GC[key] || key);
  const ins = +(svg.dataset.inset || 9), band = +(svg.dataset.band || 7), mid = ins + band / 2, rr = band, strands = +(svg.dataset.strands || 4);
  const per = 2 * (W - 2 * mid - 2 * rr) + 2 * (H - 2 * mid - 2 * rr) + 2 * Math.PI * rr;
  const lam = per / Math.max(8, Math.round(per / (+(svg.dataset.wave || 13)))), amp = band / 2 - .4, step = 1.6;
  let out = "";
  for (let k = 0; k < strands; k++) { let p = ""; const ph = k * Math.PI * 2 / strands;
    for (let s = 0; s <= per + .1; s += step) { const q = rrPoint(s, W, H, mid, rr), o = amp * Math.sin(2 * Math.PI * s / lam + ph); p += (s ? "L" : "M") + (q.x + q.nx * o).toFixed(1) + " " + (q.y + q.ny * o).toFixed(1); }
    out += `<path d="${p}Z" stroke="${c}" stroke-width=".55"/>`; }
  const edge = (i2, sw) => { let p = ""; for (let s = 0; s <= per + .1; s += 4) { const q = rrPoint(s, W, H, i2, rr); p += (s ? "L" : "M") + q.x.toFixed(1) + " " + q.y.toFixed(1); } return `<path d="${p}Z" stroke="${c}" stroke-width="${sw}"/>`; };
  out += edge(ins - 1, .9) + edge(ins + band + 1, .9);
  if (svg.hasAttribute("data-rosettes")) { const rs = Math.min(band * 2.4, mid + band * .35), bg = getComputedStyle(host).backgroundColor;
    [[mid, mid], [W - mid, mid], [W - mid, H - mid], [mid, H - mid]].forEach(([x, y]) => { out += `<circle cx="${x}" cy="${y}" r="${rs + 1}" fill="${bg}" stroke="none"/>`;
      for (let L = 0; L < 2; L++) out += `<path d="${C.rosettePath(x, y, rs - L * 2.2, {r: .3, d: .78 - L * .1, rot: L * .2, n: 500})}" stroke="${c}" stroke-width=".55"/>`; }); }
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.setAttribute("aria-hidden", "true"); svg.innerHTML = out;
};
const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(es => es.forEach(e => $$(":scope > .ll-guil", e.target).forEach(C.guilloche))) : null;

/* ------------------------------------------------------------------
   10. SMALL HELPERS: seals, pencil ticks, roundels
   ------------------------------------------------------------------ */
C.breakSeal = (env) => { const w = env.querySelector(".ll-cd-wax"); if (!w || w.classList.contains("is-broken")) return; w.classList.add("is-broken"); C.play("crack"); };
C.pencilTick = (el) => { el.classList.remove("is-changed"); void el.offsetWidth; el.classList.add("is-changed"); C.play("pencil"); };
C.roundel = (target, text = "NEW", o = {}) => { const r = document.createElement("span"); r.className = "ll-cd-roundel is-land"; r.textContent = text; r.setAttribute("aria-hidden", "true");
  if (o.color) r.style.setProperty("--rc", INK[o.color] || o.color); r.style.setProperty("--tilt", (o.tilt != null ? o.tilt : rnd(-16, -6)) + "deg"); target.appendChild(r); return r; };

/* ------------------------------------------------------------------
   11. TEMPLATES (markup builders; every control gets a stable id from o.id)
   ------------------------------------------------------------------ */
const F = n => (n < 0 ? "−" : "") + "ƒ" + Math.abs(n).toLocaleString("en-GB");
const BASE = [4, 6, 10, 14, 18, 22, 26, 35], PRICE = [60, 100, 140, 180, 220, 260, 300, 350], BUILD = [50, 50, 100, 100, 150, 150, 200, 200], MULT = [1, 5, 15, 45, 80], TIER = [1, 1, 2, 2, 3, 3, 4, 5];
const LEVELS = ["Lot", "Terrace", "Tenement", "Block", "Tower"], ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];
const WNAME = ["The Docks", "Tannery Hill", "Old Market", "Foundry Quarter", "Canal District", "University Heights", "Embassy Row", "Crown Heights"];
const SQN = {1: "Wharf Row", 3: "Chandler's Lane", 6: "Tanner's Yard", 8: "Hide Street", 9: "Lime Kiln Road", 11: "Corn Exchange", 13: "Fishmonger's Row", 14: "Guildhall Lane", 16: "Bellows Street", 18: "Anvil Row", 19: "Smelter's Way",
  21: "Lock Street", 23: "Barge Walk", 26: "Scholar's Gate", 27: "Observatory Rise", 29: "Lyceum Crescent", 31: "Consulate Square", 32: "Legation Walk", 34: "Ambassador's Mile", 37: "Crown Terrace", 39: "Sovereign Parade"};
const WARDOF = {1: 0, 3: 0, 6: 1, 8: 1, 9: 1, 11: 2, 13: 2, 14: 2, 16: 3, 18: 3, 19: 3, 21: 4, 23: 4, 26: 5, 27: 5, 29: 5, 31: 6, 32: 6, 34: 6, 37: 7, 39: 7};
const lot = sq => { const w = WARDOF[sq]; return {sq, w, name: SQN[sq], ward: WNAME[w], roman: ROMAN[w], price: PRICE[w], build: BUILD[w], mort: PRICE[w] / 2, tier: TIER[w], rents: MULT.map(m => BASE[w] * m)}; };
C.lot = lot; C.F = F;
const SVG = {
  arrow: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10 H14.5 M10 5 L15 10 L10 15" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="square" stroke-linejoin="miter"/></svg>`,
  close: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5 L17.5 17.5 M17.5 6.5 L6.5 17.5" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/></svg>`,
  tick: `<svg class="ll-tick" viewBox="0 0 48 48" aria-hidden="true"><path d="M7 27 C10 29 13 33 16 39 C21 25 29 14 42 6"/></svg>`,
  chg: `<svg class="ll-deed__chg" viewBox="0 0 30 30" aria-hidden="true"><path d="M5 17 C8 19 10 22 12 26 C15 17 20 10 27 4"/></svg>`,
  warn: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.5 L18.5 17.5 H1.5 Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M10 8 V12.4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="10" cy="14.8" r="1.1" fill="currentColor"/></svg>`
};
C.svg = SVG;
const keycap = k => `<kbd class="ll-keycap">${esc(k)}</kbd>`;
C.tpl = {};
/* small deed. o: {sq, id, owner:{ink,name,mono}, level, mortgaged, muted:'reason', selected, changed, state:'hover'|'focus'|'down', tilt, serial} */
C.tpl.deed = (o) => {
  const L = lot(o.sq), id = o.id || "deed-" + o.sq, lv = o.level || 0;
  const cls = ["ll-deed", o.selected && "is-selected", o.mortgaged && "is-mortgaged", o.muted && "is-muted", o.changed && "is-changed", o.state && "is-" + o.state].filter(Boolean).join(" ");
  const label = `${L.name}, ${L.ward}, ward ${L.roman}. Price ${F(L.price)}. Rent ${F(L.rents[lv])} at ${LEVELS[lv]}.${o.owner ? " Owned by " + o.owner.name + "." : ""}${o.mortgaged ? " Mortgaged." : ""}${o.muted ? " Unavailable: " + o.muted + "." : ""}`;
  return `<div class="${cls}" data-ward="${L.w}" data-sq="${L.sq}" id="${id}" style="--tilt:${o.tilt || 0}deg">
    <div class="ll-deed__sheet ll-stock ll-stock--card"><svg class="ll-guil" data-guil="sepia" data-inset="7" data-band="6" data-rosettes></svg>
      <div class="ll-deed__top"><span>TITLE DEED</span><span class="ll-serial">Nº ${String(o.serial || L.sq * 97 + 1031).padStart(4, "0")}</span></div>
      <div class="ll-deed__band ll-hatch"><small><span class="ll-numeral">${L.roman}</span> ${esc(L.ward)}</small><b>${esc(L.name)}</b></div>
      <div class="ll-deed__price" data-tier="${L.tier}"><span>Price</span><b>${F(L.price)}</b></div>
      <table class="ll-deed__ladder" aria-hidden="true"><tbody>${L.rents.map((r, k) => `<tr class="${k === lv ? "is-now" : ""}"><td><span class="ll-pips">${[1, 2, 3, 4].map(p => `<i class="${p <= k ? "on" : ""}"></i>`).join("")}</span>${LEVELS[k]}</td><td>${F(r)}</td></tr>`).join("")}</tbody></table>
      <div class="ll-deed__foot"><span>Build ${F(L.build)}</span><span>Mtg ${F(L.mort)}</span></div>
    </div>
    <span class="ll-bloom" aria-hidden="true"></span>
    <span class="ll-deed__clip" aria-hidden="true"><span class="ll-deed__mort">MORTGAGED</span></span>
    ${o.muted ? `<span class="ll-pencil-note" aria-hidden="true">${esc(o.muted)}</span>` : ""}
    <button class="ll-deed__hit" type="button" id="${id}-hit" aria-label="${esc(label)}" ${o.muted ? 'aria-disabled="true"' : ""}></button>
    <button class="ll-cd-arrowplate${o.state === "focus" && o.plateFocus ? " is-focus" : ""}" type="button" tabindex="-1" id="${id}-open" aria-label="Open the deed for ${esc(L.name)}" data-tip="Open the deed" data-tip-d="${esc(L.name)} · Return">${SVG.arrow}</button>
    ${SVG.tick}${SVG.chg}
  </div>`;
};
/* the before → after strip. rows: [{k:'Cash', was:'ƒ1,200', now:'ƒ980', dir:'down'|'up'|'', flag}] warn:'text' */
C.tpl.ba = (rows, warn) => `<dl class="ll-cd-ba" style="--n:${rows.length}">${rows.map(r => `<div class="${r.dir ? "is-" + r.dir : ""}${r.flag ? " is-flag" : ""}"><dt>${esc(r.k)}</dt><dd><span class="was">${esc(r.was)}</span><span class="now${/[a-z]/.test(r.now) ? " is-words" : ""}">${esc(r.now)}${r.dir ? `<i aria-label="${r.dir === "down" ? "down" : "up"}">${r.dir === "down" ? "▼" : "▲"}</i>` : ""}</span></dd></div>`).join("")}${warn ? `<div class="ll-cd-ba__warn" role="note">${SVG.warn}<span>${esc(warn)}</span></div>` : ""}</dl>`;
/* deed for sale moment, with the chain of title on the reverse. o: {sq, id, cash} */
C.tpl.deedMoment = (o) => {
  const L = lot(o.sq), id = o.id || "mdeed", cash = o.cash != null ? o.cash : 1200, own = !!o.owned;
  const front = `<div class="ll-doc__sheet ll-stock ll-stock--bond"><svg class="ll-guil" data-guil="sepia" data-inset="11" data-band="8" data-rosettes></svg>
      <div class="ll-doc__head"><span class="ll-doc__kind">Title deed · ${own ? "yours" : "for sale"}</span><span class="ll-doc__no">FILE Nº ${L.sq}-0412</span></div>
      <div class="ll-mcard__band ll-hatch"><small>Ward ${L.roman} · ${esc(L.ward)}</small><b id="${id}-title">${esc(L.name)}</b>
        <svg class="ll-mcard__micro" viewBox="0 0 400 6" preserveAspectRatio="none" aria-hidden="true"><text x="0" y="5" font-family="Special Elite" font-size="5.2" fill="#f8f1de" textLength="400" lengthAdjust="spacing">LIEN·EN·LEDGER·PORTHAVEN·LIEN·EN·LEDGER·PORTHAVEN·LIEN·EN·LEDGER·PORTHAVEN·LIEN·EN·LEDGER·PORTHAVEN·LIEN·EN·LEDGER·</text></svg></div>
      <p class="ll-mcard__verdict">${own ? `You own ${esc(L.name)}. It earns <b>${F(L.rents[o.level || 0])}</b> a visit.` : `Nobody owns ${esc(L.name)}. It can be yours for <b>${F(L.price)}</b>.`}</p>
      <ul class="ll-lines">
        <li><span>Rent as a bare lot</span><i></i><b>${F(L.rents[0])}</b></li>
        <li><span>Rent as a Tower</span><i></i><b>${F(L.rents[4])}</b></li>
        <li><span>Each level costs</span><i></i><b>${F(L.build)}</b></li>
        <li><span>Mortgage value</span><i></i><b>${F(L.mort)}</b></li></ul>
      ${own ? C.tpl.ba([{k: "Cash", was: F(cash), now: F(cash + L.mort), dir: "up"}, {k: "Net worth", was: F(cash + L.price), now: F(Math.round(cash + L.price - L.mort * .1)), dir: "down"}, {k: "Rent", was: F(L.rents[o.level || 0]), now: "ƒ0", dir: "down"}, {k: "Rating", was: "A", now: "A", dir: ""}])
        : C.tpl.ba([{k: "Cash", was: F(cash), now: F(cash - L.price), dir: "down"}, {k: "Net worth", was: F(cash), now: F(cash), dir: ""}, {k: "Ward " + L.roman, was: "0 of 3", now: "1 of 3", dir: "up"}, {k: "Rating", was: "A", now: "A", dir: ""}])}
      <div class="ll-mcard__actions${own ? " is-tight" : ""}">${own ? `
        <button class="ll-btn ll-btn--lg" type="button" id="${id}-buy" data-tip="Mortgage ${esc(L.name)}" data-tip-d="Cash ${F(cash)} → ${F(cash + L.mort)} · no rent while mortgaged">MORTGAGE · ${F(L.mort)}</button>
        <button class="ll-btn ll-btn--secondary ll-btn--lg" type="button" id="${id}-auction" data-tip="Build a level · ${F(L.build)}" data-tip-d="Needs the whole ward">BUILD</button>` : `
        <button class="ll-btn ll-btn--lg" type="button" id="${id}-buy" data-tip="Buy ${esc(L.name)}" data-tip-d="Cash ${F(cash)} → ${F(cash - L.price)} · Return">BUY · ${F(L.price)} ${keycap("⏎")}</button>
        <button class="ll-btn ll-btn--secondary ll-btn--lg" type="button" id="${id}-auction" data-tip="Send to auction" data-tip-d="Everyone bids, you too. Opening bid ${F(L.price / 2)}.">AUCTION</button>`}</div>
      <div class="ll-mcard__foot"><span>${own ? "Esc files it back in the tray" : "Esc leaves it unbought · the bank auctions it"}</span><button class="ll-btn ll-btn--secondary ll-btn--sm" type="button" id="${id}-turn">TURN OVER ${keycap("F")}</button></div>
    </div>`;
  const back = `<div class="ll-doc__sheet ll-stock ll-stock--bond ll-stock--feint" style="height:100%"><svg class="ll-guil" data-guil="blue" data-inset="11" data-band="8" data-rosettes></svg>
      <div class="ll-doc__head"><span class="ll-doc__kind">Chain of title</span><span class="ll-doc__no">REGISTRY · ${esc(L.name.toUpperCase())}</span></div>
      <p class="ll-mcard__verdict" style="margin-top:22px">Every hand this deed has passed through, entered by the Registry.</p>
      <ul class="ll-chain">
        <li><small>1902</small><span>Granted by the Crown to the Harbour Trust</span><b>${F(L.price / 4)}</b></li>
        <li><small>1911</small><span>Sold to Ashgrove &amp; Sons</span><b>${F(L.price / 2)}</b></li>
        <li><small>1924</small><span>Seized for debt · Court of Chancery</span><b>LIEN</b></li>
        <li><small>1929</small><span>Returned to the bank</span><b>—</b></li>
        <li class="is-graphite"><small>1931</small><span>Your name, if you buy it</span><b style="color:var(--graphite)">${F(L.price)}</b></li></ul>
      <div class="ll-mcard__foot" style="margin-top:22px"><span>Liens on this lot: none outstanding</span><button class="ll-btn ll-btn--secondary ll-btn--sm" type="button" id="${id}-turnback">TURN BACK ${keycap("F")}</button></div>
    </div>`;
  return `<section class="ll-doc ll-mcard" data-ward="${L.w}" id="${id}" aria-labelledby="${id}-title" style="--doc-tilt:-.4deg">
    <div class="ll-flip" data-face="front" id="${id}-flip" style="--fw:560px; --fh:var(--mh,auto); width:560px; height:auto">
      <div class="ll-flip__in" style="position:relative">
        <div class="ll-flip__face ll-flip__front" style="position:relative">${front}<span class="ll-flip__shade"></span></div>
        <div class="ll-flip__face ll-flip__back" inert>${back}<span class="ll-flip__shade"></span></div>
      </div></div>
    <button class="ll-x" type="button" id="${id}-close" aria-label="Close the deed" data-tip="Close" data-tip-d="Esc or right-click">${SVG.close}</button>
  </section>`;
};
/* invoice. o: {id, amount, to, toShort, lot, cash, mandatory} */
C.tpl.invoice = (o) => {
  const id = o.id || "minv", a = o.amount, cash = o.cash, left = cash - a, short = left < 0, L = lot(o.sq || 37), big = a > cash / 2;
  return `<section class="ll-doc ll-mcard ll-mcard--invoice${o.mandatory !== false ? " is-mandatory" : ""}" id="${id}" aria-labelledby="${id}-title" style="--doc-tilt:.35deg">
    <div class="ll-doc__sheet ll-stock ll-stock--bond"><svg class="ll-guil" data-guil="red" data-inset="11" data-band="8"></svg>
      <div class="ll-counterfoil" aria-hidden="true"><span>COUNTERFOIL · Nº 4471 · <b>${F(a)}</b> · ${esc(L.name.toUpperCase())}</span></div>
      <div class="ll-doc__head" style="padding-right:0"><span class="ll-doc__kind">Invoice · rent due</span><span class="ll-doc__no">Nº 4471</span></div>
      <div class="ll-mcard__band ll-hatch" style="--ward:var(--red); --hatch:repeating-linear-gradient(135deg, rgba(255,255,255,.1) 0 1px, transparent 1px 5px)"><small>Payable on demand</small><b id="${id}-title">${F(a)}</b></div>
      <p class="ll-mcard__verdict">You owe <b class="ll-owe">${F(a)}</b> rent to ${esc(o.to)}.</p>
      <ul class="ll-lines"><li><span>For</span><i></i><b>${esc(L.name)} · ${LEVELS[o.level || 4]}</b></li><li><span>Landlord</span><i></i><b>${esc(o.to)}</b></li><li><span>Due</span><i></i><b>now</b></li></ul>
      ${C.tpl.ba([{k: "Cash", was: F(cash), now: F(left), dir: "down", flag: short}, {k: "Net", was: F(o.net || cash + 1400), now: F((o.net || cash + 1400) - a), dir: "down"}, {k: "Rating", was: "A", now: big ? "BBB" : "A", dir: big ? "down" : "", flag: big}],
        short ? `Short ${F(-left)}. Raise funds first: mortgage, sell or borrow.` : big ? `Rating falls A → BBB. Leaves ${F(left)} for rent next lap.` : "")}
      <div class="ll-mcard__actions">
        <button class="ll-btn ll-btn--lg" type="button" id="${id}-pay" ${short ? `aria-disabled="true" data-tip="Short ${F(-left)}" data-tip-d="Cover the shortfall with Raise funds first"` : `data-tip="Pay ${esc(o.toShort || o.to)}" data-tip-d="Cash ${F(cash)} → ${F(left)} · Return"`}>PAY ${F(a)}</button>
        <button class="ll-btn ll-btn--secondary ll-btn--lg" type="button" id="${id}-raise" data-tip="Raise funds" data-tip-d="The three best ways out, ranked">RAISE FUNDS</button></div>
      <div class="ll-mcard__must" id="${id}-must">This must be settled to continue</div>
    </div>
    <button class="ll-x" type="button" id="${id}-close" aria-label="Close">${SVG.close}</button>
  </section>`;
};
/* the Gazette card: face down (back) and face up (front). o: {id, face:'back'|'front', head, deck, body, effect, amount} */
C.tpl.gazette = (o = {}) => {
  const id = o.id || "gz", amt = o.amount != null ? o.amount : 50, cash = o.cash != null ? o.cash : 1200;
  return `<div class="ll-flip ll-gz" data-face="${o.face || "back"}" id="${id}" style="--fw:440px; --fh:720px" data-back-label="A Gazette card, face down. Turn it over." data-front-label="Gazette: ${esc(o.head || "Canal strike ends")}">
    <div class="ll-flip__shadow" aria-hidden="true"></div>
    <div class="ll-flip__in">
      <div class="ll-flip__face ll-flip__front ll-gz__front ll-stock ll-stock--news" ${o.face === "front" ? "" : "inert"} role="group" aria-labelledby="${id}-head">
        <div class="ll-gz__flag"><span>The Porthaven Gazette</span><small>EXTRA</small></div>
        <div class="ll-gz__date"><span>Tuesday 14 March 1931</span><span>One cent · Nº 17</span></div>
        <h3 class="ll-gz__head" id="${id}-head">${esc(o.head || "Canal Strike Ends at Dawn")}</h3>
        <p class="ll-gz__deck">${esc(o.deck || "Barges move again; lock fees paid back to the wharf owners")}</p>
        <svg class="ll-gz__cut" viewBox="0 0 380 112" aria-hidden="true"><g fill="none" stroke="#1f1d1a" stroke-width="1.1">
          <path d="M0 96 H380"/>${Array.from({length: 18}, (_, i) => `<path d="M${i * 22} ${100 + (i % 2)} q11 -4 22 0" stroke-width=".7"/>`).join("")}
          <path d="M40 96 V44 H96 V96 M48 44 V30 H88 V44 M56 30 V22 H80 V30"/>${[0, 1, 2, 3].map(i => `<path d="M48 ${54 + i * 10} H88" stroke-width=".6"/>`).join("")}
          <path d="M150 96 L170 70 H262 L282 96 Z"/><path d="M196 70 V18 M196 22 L246 36 L196 50"/><path d="M200 24 L238 36 L200 46" stroke-width=".5"/>
          <path d="M300 96 V58 H356 V96 M300 58 L328 40 L356 58"/>${[0, 1, 2].map(i => `<rect x="${308 + i * 16}" y="68" width="8" height="12" stroke-width=".7"/>`).join("")}
          <path d="M120 20 q6 -5 12 0 q6 -5 12 0 M330 16 q5 -4 10 0 q5 -4 10 0" stroke-width=".8"/></g></svg>
        <p class="ll-gz__body">${esc(o.body || "The bargemen of the Canal District returned to work this morning after nine days ashore. The Harbour Trust has agreed to refund the lock fees charged during the stoppage.")}</p>
        <div class="ll-effect"><small>What it means for you</small><p>${esc(o.effect || "Every owner on the Canal is refunded. You hold one lot there:")} <b class="ll-gain">+${F(amt)}</b></p></div>
        <button class="ll-btn ll-btn--lg" type="button" id="${id}-collect" data-tip="Collect" data-tip-d="Cash ${F(cash)} → ${F(cash + amt)}">COLLECT ${F(amt)} ${keycap("⏎")}</button>
        <span class="ll-flip__shade"></span>
      </div>
      <div class="ll-flip__face ll-flip__back ll-gz__back ll-stock ll-stock--news" ${o.face === "front" ? "inert" : ""}>
        <svg class="ll-guil" data-guil="ink" data-inset="12" data-band="10" data-rosettes data-strands="5"></svg>
        <div class="ll-gz__mast"><small>PORTHAVEN · EST. 1867</small>The Porthaven<br>Gazette</div>
        <div class="ll-gz__rosette">${C.rosetteSVG({size: 250, color: "ink", layers: 4, r: .3, d: .78, stroke: .55})}<b><span>EXTRA</span></b></div>
        <div class="ll-gz__hint">TURN IT OVER ${keycap("Space")}</div>
        <button class="ll-flip__hit" type="button" id="${id}-turn" aria-label="A Gazette card, face down. Turn it over."></button>
        <span class="ll-flip__shade"></span>
      </div>
    </div></div>`;
};
/* the Ministry memo. o: {id, amount} */
C.tpl.memo = (o = {}) => {
  const id = o.id || "memo", a = o.amount || 100, cash = o.cash != null ? o.cash : 1200;
  return `<section class="ll-doc ll-memo ll-mcard is-mandatory" id="${id}" aria-labelledby="${id}-title">
    <div class="ll-doc__sheet ll-stock ll-stock--onion"><span class="ll-memo__holes" aria-hidden="true"></span>
      <div class="ll-doc__head" style="padding-right:0"><span class="ll-doc__kind">Carbon copy</span><span class="ll-doc__no">MW/31/0288</span></div>
      <div class="ll-memo__dept" id="${id}-title">Ministry of Works<small>MEMORANDUM</small></div>
      <table class="ll-memo__route"><tbody><tr><th>TO</th><td>Owners of Terraces, Ward I</td></tr><tr><th>FROM</th><td>Office of Streets &amp; Sewers</td></tr><tr><th>RE</th><td>Kerb and gutter levy, Q1 1931</td></tr><tr><th>DATE</th><td>14.III.31</td></tr></tbody></table>
      <p class="ll-memo__body">The kerbs of the Docks are to be relaid. Each Terrace you hold is levied <b>ƒ50</b>. You hold two. The sum of <b>${F(a)}</b> is due upon receipt.</p>
      ${C.tpl.ba([{k: "Cash", was: F(cash), now: F(cash - a), dir: "down"}, {k: "Net worth", was: F(cash + 1400), now: F(cash + 1400 - a), dir: "down"}, {k: "Rating", was: "A", now: "A", dir: ""}])}
      <div class="ll-mcard__actions"><button class="ll-btn ll-btn--lg" type="button" id="${id}-pay" data-tip="Pay the levy" data-tip-d="Cash ${F(cash)} → ${F(cash - a)}">PAY THE LEVY · ${F(a)} ${keycap("⏎")}</button></div>
      <div class="ll-mcard__must">This must be settled to continue</div>
    </div>
    <button class="ll-x" type="button" id="${id}-close" aria-label="Close">${SVG.close}</button>
  </section>`;
};
/* envelope row. o: {id, from, mono, ink, subject, date, unread, reply, state, tilt} */
C.tpl.env = (o) => {
  const id = o.id || "env", cls = ["ll-env", !o.unread && "is-read", o.state && "is-" + o.state].filter(Boolean).join(" ");
  return `<div class="${cls}" id="${id}" role="listitem" ${o.ink ? `data-ink="${o.ink}"` : ""} style="--tilt:${o.tilt || 0}deg">
    <div class="ll-env__sheet ll-stock ll-stock--env${o.unread ? "" : " ll-stock--read"}"></div>
    <span class="ll-cd-wax${o.unread ? "" : " is-broken"}" aria-hidden="true"><span class="ll-cd-wax__h"><b>${esc(o.mono)}</b></span><span class="ll-cd-wax__h"><b>${esc(o.mono)}</b></span></span>
    <span class="ll-env__tx"><b>${esc(o.from)}</b><small>${esc(o.subject)}</small></span>
    <svg class="ll-env__pm" viewBox="0 0 70 70" aria-hidden="true"><g fill="none" stroke="#3b3a40" stroke-width="1.3"><circle cx="35" cy="35" r="26"/><circle cx="35" cy="35" r="19" stroke-width=".8"/><path d="M-2 20 q8 -5 16 0 t16 0 M-2 50 q8 -5 16 0 t16 0" stroke-width="1"/></g>
      <text x="35" y="33" text-anchor="middle" font-family="Special Elite" font-size="9" fill="#3b3a40">${esc(o.date || "14 III")}</text><text x="35" y="44" text-anchor="middle" font-family="Special Elite" font-size="7" fill="#3b3a40">1931</text></svg>
    <button class="ll-env__hit" type="button" id="${id}-open" aria-label="${o.unread ? "Unread. " : ""}Letter from ${esc(o.from)}: ${esc(o.subject)}${o.reply ? ". Reply needed" : ""}"></button>
    ${o.unread ? `<span class="ll-cd-roundel" aria-hidden="true" style="--tilt:-12deg">NEW</span>` : ""}
    ${o.reply ? `<span class="ll-pencil-note ll-pencil-note--red" aria-hidden="true">reply by Friday</span>` : ""}
    <button class="ll-cd-arrowplate" type="button" tabindex="-1" id="${id}-file" aria-label="File the letter from ${esc(o.from)}" data-tip="File it" data-tip-d="Into the Book's ledger · A">${SVG.arrow}</button>
  </div>`;
};
/* letter. o: {id, from, firm, mono, ink, ref, body:[p], sig, sigName, offer} */
C.tpl.letter = (o) => {
  const id = o.id || "letter";
  return `<section class="ll-doc ll-letter" id="${id}" aria-labelledby="${id}-title" ${o.ink ? `data-ink="${o.ink}"` : ""} hidden>
    <div class="ll-doc__sheet ll-stock ll-stock--bond"><svg class="ll-guil" data-guil="sepia" data-inset="11" data-band="5" data-strands="3"></svg>
      <div class="ll-letter__lh"><span class="ll-mono" ${o.ink ? `data-ink="${o.ink}"` : ""}><b>${esc(o.mono)}</b></span><div><b id="${id}-title">${esc(o.firm)}</b><small>${esc(o.addr || "Wharf Row · Porthaven")}</small></div></div>
      <div class="ll-letter__meta"><span>Your ref. ${esc(o.ref || "—")}</span><span>${esc(o.date || "14th March 1931")}</span></div>
      <div class="ll-letter__body">${(o.body || []).map(p => `<p>${p}</p>`).join("")}</div>
      <p class="ll-letter__sig">${esc(o.sig)}<small>${esc(o.sigName)}</small></p>
      <div class="ll-letter__foot">${o.offer ? `<button class="ll-btn" type="button" id="${id}-reply" data-tip="Reply" data-tip-d="Opens the Notary with these terms">REPLY ${keycap("R")}</button>` : ""}
        <button class="ll-btn ll-btn--secondary" type="button" id="${id}-file" data-tip="File it" data-tip-d="Into the Book's ledger">FILE IT ${keycap("A")}</button>
        <span class="ll-mcard__foot"><span>${keycap("[")} ${keycap("]")} next letter</span></span></div>
    </div>
    <button class="ll-x" type="button" id="${id}-close" aria-label="Close the letter" data-tip="Close" data-tip-d="Esc · back to the Post">${SVG.close}</button>
  </section>`;
};
/* dossier slip on the rail. o: {id, name, ink, mono, portrait, cash, grade, state:'acting'|'thinking'|'offer'|'away'|'lost'|'out'|'hover'|'focus'|'selected'} */
C.tpl.slip = (o) => {
  const id = o.id || "slip", st = o.state || "", lamp = st === "acting" ? "is-on" : st === "lost" ? "is-on is-blink" : st === "away" ? "is-dim" : st === "out" ? "" : "is-green";
  const por = o.portrait && K() && K().portrait ? `<span class="ll-cd-slip__por">${K().portrait(K().PORTRAITS[o.portrait] || {})}</span>` : `<span class="ll-mono ll-mono--sm" data-ink="${o.ink}"><b>${esc(o.mono)}</b></span>`;
  const sub = st === "thinking" ? `<span class="ll-dots" aria-hidden="true"><i></i><i></i><i></i></span> in the Book` : st === "lost" ? `Reconnecting…` : st === "away" ? esc(o.cash) : st === "acting" ? `rolling…` : esc(o.cash);
  const cls = ["ll-cd-slip", st && "is-" + (st === "selected" ? "selected" : st)].filter(Boolean).join(" ");
  return `<div class="${cls}" id="${id}" data-ink="${o.ink}">
    <div class="ll-cd-slip__sheet ll-stock ll-stock--onion">${por}<span class="ll-cd-slip__tx"><b>${esc(o.name)}${st === "away" ? `<span class="ll-pencil ll-cd-slip__away">away</span>` : ""}${st === "lost" ? `<span class="ll-dolleye is-down" aria-hidden="true"></span>` : ""}</b><small${st === "lost" || st === "thinking" ? ` class="is-words"` : ""}><span class="ll-lamp ${lamp}" aria-hidden="true"></span>${sub}</small></span><span class="ll-rating" data-grade="${o.grade || "A"}" style="zoom:.78">${o.grade || "A"}</span></div>
    <svg class="ll-cd-slip__strike" viewBox="0 0 340 84" preserveAspectRatio="none" aria-hidden="true"><path d="M20 70 L320 14" stroke="#1f1d1a" stroke-width="5" stroke-linecap="round" opacity=".75"/><text x="170" y="56" text-anchor="middle" font-family="Special Elite" font-size="30" letter-spacing="8" fill="#1f1d1a" opacity=".7" transform="rotate(-9 170 48)">VOID</text></svg>
    <button class="ll-cd-slip__hit" type="button" id="${id}-hit" aria-pressed="${st === "selected"}" aria-label="${esc(o.name)}${st === "acting" ? ", acting now" : ""}${st === "lost" ? ", reconnecting" : ""}${st === "out" ? ", bankrupt" : ""}. Cash ${esc(o.cash)}. Open the dossier."></button>
    ${st === "offer" ? `<span class="ll-cd-roundel" style="--tilt:12deg" aria-hidden="true">NEW</span>` : ""}
    ${st === "out" ? "" : `<button class="ll-cd-arrowplate" type="button" tabindex="-1" id="${id}-deal" aria-label="Propose a deal to ${esc(o.name)}" data-tip="Propose a deal" data-tip-d="Opens the Notary">${SVG.arrow}</button>`}
  </div>`;
};
/* dossier folder. o: {id, mode:'solo'|'table', name, ink, mono, portrait, token, cash, grade, deeds:[sq], record:[[when,what]], background, temper} */
C.tpl.dossier = (o) => {
  const id = o.id || "dossier", solo = o.mode === "solo", inkN = (K() && K().ink ? K().ink(o.ink).n : o.ink);
  const photo = solo && K() && K().portrait ? `<div class="ll-photo"><div>${K().portrait(K().PORTRAITS[o.portrait] || {})}</div><svg class="ll-photo__clip" viewBox="0 0 22 58" aria-hidden="true"><path d="M7 6 V46 a4 4 0 0 0 8 0 V10 a7 7 0 0 0 -14 0 V44" fill="none" stroke="#7a5c22" stroke-width="3.2" stroke-linecap="round"/><path d="M7 6 V46 a4 4 0 0 0 8 0 V10 a7 7 0 0 0 -14 0 V44" fill="none" stroke="#f0d892" stroke-width="1.2" stroke-linecap="round"/></svg></div>` : `<span class="ll-mono" data-ink="${o.ink}"><b>${esc(o.mono)}</b></span>`;
  return `<section class="ll-doc ll-dossier" id="${id}" data-ink="${o.ink}" aria-labelledby="${id}-title">
    <div class="ll-dossier__tab ll-stock ll-stock--manila">DOSSIER · ${esc(o.name.toUpperCase())}</div>
    <div class="ll-dossier__folder ll-stock ll-stock--manila">
      <div class="ll-dossier__card ll-stock ll-stock--card ll-stock--feint">
        <div class="ll-dossier__who">${photo}<div><h3 class="ll-dossier__name" id="${id}-title">${esc(o.name)}<small>${solo ? "A Clerk of the Exchange · AI" : "At your table · " + esc(o.seat || "seat 3")}</small></h3>
          <ul class="ll-facts" style="margin-top:12px"><li><span>Ink</span><b><i class="ll-swatch" data-ink="${o.ink}" style="display:inline-block"></i>${esc(inkN)}</b></li><li><span>Token</span><b>${esc(o.token)}</b></li></ul></div></div>
        <ul class="ll-facts">
          <li><span>Cash</span><b>${esc(o.cash)} <small style="color:var(--ink-soft); font-size:16px">a range</small></b></li>
          <li><span>Rating</span><b>${esc(o.grade)} · borrows at 5.25%</b></li>
          ${solo ? `<li><span>Background</span><b>${esc(o.background)}</b></li><li><span>Temper</span><b>${esc(o.temper)}</b></li>` : ""}
          <li><span>Deeds</span><b class="ll-dossier__deeds">${(o.deeds || []).length ? o.deeds.map(sq => { const L = lot(sq); return `<span class="ll-cd-chip" data-ward="${L.w}">${esc(L.name)}</span>`; }).join("") : `<span style="color:var(--ink-soft)">none yet</span>`}</b></li>
        </ul>
        ${(o.record || []).length ? `<ul class="ll-chain" style="margin-top:8px">${o.record.map(r => `<li style="grid-template-columns:80px 1fr; min-height:40px; font-size:18px"><small>${esc(r[0])}</small><span>${esc(r[1])}</span></li>`).join("")}</ul>` : ""}
      </div>
      <div class="ll-dossier__acts"><button class="ll-btn" type="button" id="${id}-deal" data-tip="Propose a deal" data-tip-d="Opens the Notary with ${esc(o.name)}">PROPOSE A DEAL</button><span class="ll-mcard__foot" style="margin:0">${solo ? "Solo: portraits and pasts are fiction." : "At a table: ink, monogram, token, name."}</span></div>
    </div>
    <button class="ll-x" type="button" id="${id}-close" aria-label="Close the dossier" style="top:8px; right:8px">${SVG.close}</button>
  </section>`;
};

/* ------------------------------------------------------------------
   12. HYDRATE: guilloche, flips, documents. Call after inserting markup.
   ------------------------------------------------------------------ */
C.hydrate = (root = document) => {
  ensureDefs();
  $$(".ll-guil", root).forEach(s => { C.guilloche(s); if (ro && s.parentElement && !s.parentElement._llro) { s.parentElement._llro = 1; ro.observe(s.parentElement); } });
  $$(".ll-flip", root).forEach(f => { if (f._llf) return; f._llf = 1; const h = f.querySelector(".ll-flip__hit"); if (h) C.press(h, {sound: null, target: f, onCommit: () => C.flip(f).then(face => { const b = f.querySelector(".ll-flip__" + face + " .ll-btn"); b && (b.focus({preventScroll: true}), C.guard(b)); })}); });
  $$(".ll-btn, .ll-door, .ll-knob", root).forEach(b => { b._hs = 1; });
  return root;
};
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => C.hydrate()); else C.hydrate();
})();

/* =====================================================================
   F9. STAMPS & CONFIRMATIONS · window.LLStamps (LL.stamps) · from components/stamps.html
   ===================================================================== */
/* LLStamps — stamps & confirmations for Lien & Ledger (UI_INTERACTION §5, §9.4).
   -------------------------------------------------------------------------------------------
   IMPRESSIONS
     LLStamps.KINDS                              paid approved accepted filled granted notice signed filed denied void bankrupt lien
     LLStamps.impressionSVG(kind, o)  → string   o: {word, top, bottom, amount, rough:true}
     LLStamps.impress(host, kind, o)  → <span.ll-imp>
                                                 o: {at:{x,y}, width, tilt, word, top, bottom, amount, color, opacity, ghost, slam, sound, label}
     LLStamps.tilt()                  → −4…+3 deg, never level (§2.4)
   HOLD ENGINE (pointer, Space/Return, two-press mode)
     LLStamps.hold(el, {ms, onStart, onProgress(p), onCancel(p), onArm, onDisarm, onComplete, onRefuse}) → {reset, state, disarm}
     LLStamps.mode() / LLStamps.setMode("hold"|"two")   Settings → Hold to stamp: On / Off (persists; try/catch storage)
     LLStamps.HOLD_MS = 800, LLStamps.ARM_MS = 5000, LLStamps.GAP_MS = 300 (min gap between the two presses)
   THE STAMP
     LLStamps.stamper(button, o) → ctl   o: {kind, verb, amount, word, target, impWidth, impAmount, danger, tier:"decision"|"catastrophe",
                                              onStrike(imp, ctl), onCancel(p)}   (also read from data-kind data-verb data-amount data-target)
       ctl.disable(reason) ctl.enable() ctl.cool(ms, reason) ctl.reset() ctl.strike() ctl.relabel()
   SIGNATURE
     LLStamps.sigline(el, {name, role, date}) → sig   sig.progress(p) sig.sign({quiet}) sig.clear(reason) sig.reset() sig.signed
     LLStamps.pen(button, {sigline, verb, onSign, onCancel}) → ctl (same methods as the stamper)
   DESTRUCTIVE
     LLStamps.destructive(card, {safe, stamp})  focuses the safe option, keeps the destructive one away from the primary spot
     LLStamps.shake(el, "small"|"medium"|"large")  shake the thing that was hit; under reduced motion a 2-pulse rim flash
   UNDO (PENCIL)
     LLStamps.chit({host, what, preview, onUndo, onRedo, ms}) → chit   chit.undone() chit.redone() chit.reject(reason) chit.close()
     LLStamps.ledger(listEl) → {add(text, amount, o) → li, erase(li), ink(), strike(li, reason), pencilled()}
   SOUND (synthesised, start after first input via Kit.audio)
     LLStamps.sfx.kiss() pencil() erase() seat() chock() knock() scratch() → stop()   spring() → {set(p), stop(drain)}
     LLStamps.play(name, ...args) → this family's voice, else Kit.sfx[name]
     LLStamps.room(fn, delay=30) / playRoom(name)   the next-room filter for opponent actions (§3.6); works on kit voices too
   A11Y
     LLStamps.say(text)   one shared polite announcer outside every control (live regions inside a <button> are not read)
   EVENTS
     "ll-hold" {p, state} bubbles from any held control · "ll-strike" {kind, impression} · "ll-hold-mode" on document
*/
(function () {
"use strict";
const LL = window.LLStamps = window.LLStamps || {};
const K = () => window.Kit || null;
const calm = LL.calm = () => !!(K() && K().reduced) || (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const rnd = (a, b) => a + Math.random() * (b - a);
const later = (fn, ms) => setTimeout(fn, ms);
LL.HOLD_MS = 800; LL.ARM_MS = 5000; LL.GAP_MS = 300;
LL.MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
LL.glyph = { undo: LL.MAC ? "⌘Z" : "Ctrl+Z", redo: LL.MAC ? "⇧⌘Z" : "Ctrl+Y" };

/* ---------- mode: hold (default) or two presses (Settings → Hold to stamp: Off) ---------- */
let mode = "hold";
try { mode = localStorage.getItem("ll-hold-mode") === "two" ? "two" : "hold"; } catch (e) {}
LL.mode = () => mode;
LL.setMode = m => {
  mode = m === "two" ? "two" : "hold";
  try { localStorage.setItem("ll-hold-mode", mode); } catch (e) {}
  document.querySelectorAll(".ll-stamper, .ll-pen").forEach(el => { if (el._ll) { el._ll.engine.disarm(true); el._ll.relabel(); } });
  document.dispatchEvent(new CustomEvent("ll-hold-mode", {detail: {mode}}));
};

/* ---------- sound: kit voices + the new ones from §3.5 ---------- */
/* LL.play resolves this family's own voices first (chock, knock, kiss, seat, pencil, erase), then Kit.sfx. */
const OWN = new Set(["chock", "knock", "kiss", "seat", "pencil", "erase"]);
LL.play = (name, ...a) => { if (OWN.has(name) && LL.sfx[name]) { LL.sfx[name](...a); return; } const k = K(); if (k && k.sfx && k.sfx[name]) k.sfx[name](...a); };
const au = () => { const k = K(), A = k && k.audio; return A && A.c && !A.muted && A.noise ? A : null; };
/* the next-room filter (§3.6): an opponent's action is the same voice, lowpassed at 1.5 kHz, −9 dB,
   30 ms later, with a 40 ms room at 15% wet. It works for kit voices too: while the voice is being
   scheduled, Kit.audio.sfx points at the room bus (every voice connects synchronously). */
let roomBus = null;
function room(A) {
  if (roomBus && roomBus.c === A.c) return roomBus.in;
  const c = A.c, inp = c.createGain(), lp = c.createBiquadFilter(), dry = c.createGain(), dl = c.createDelay(.2), fb = c.createGain(), wet = c.createGain(), dl2 = c.createDelay(.2);
  inp.gain.value = .355; lp.type = "lowpass"; lp.frequency.value = 1500; lp.Q.value = .5;
  dry.gain.value = .85; wet.gain.value = .15; dl.delayTime.value = .04; dl2.delayTime.value = .027; fb.gain.value = .32;
  inp.connect(lp); lp.connect(dry).connect(A.sfx); lp.connect(dl); dl.connect(fb).connect(dl); dl.connect(dl2).connect(wet).connect(A.sfx); dl.connect(wet);
  roomBus = {c, in: inp}; return inp;
}
LL.room = (fn, delay = 30) => {
  const go = () => { const A = au(); if (!A) { return; } const real = A.sfx; A.sfx = room(A); try { return fn(); } finally { A.sfx = real; } };
  if (!delay) return go();
  let stop = null, dead = false; later(() => { if (!dead) stop = go(); }, delay);
  return () => { dead = true; if (typeof stop === "function") stop(); };
};
LL.playRoom = (name, ...a) => LL.room(() => LL.play(name, ...a));
function nz(A, t, dur, type, freq, q, peak, att = .002) {
  const c = A.c, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  s.buffer = A.noise; f.type = type; f.frequency.value = freq; f.Q.value = q;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + att); g.gain.exponentialRampToValueAtTime(.0001, t + att + dur);
  s.connect(f).connect(g).connect(A.sfx); s.start(t, Math.random() * 1.5); s.stop(t + att + dur + .05); return {f, g, s};
}
function tn(A, t, type, f0, f1, dur, peak) {
  const c = A.c, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t);
  if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + .003); g.gain.exponentialRampToValueAtTime(.0001, t + .003 + dur);
  o.connect(g).connect(A.sfx); o.start(t); o.stop(t + dur + .05);
}
LL.sfx = {
  /* kiss: the rubber meets the ink pad (hold starts) */
  kiss() { const A = au(); if (!A) return; const t = A.c.currentTime + .003; nz(A, t, .03, "lowpass", 380, .7, .32, .012); tn(A, t, "sine", 92, 60, .05, .1); },
  /* pencil: a graphite stroke (pencil line written / redo) */
  pencil() { const A = au(); if (!A) return; const t = A.c.currentTime + .003, n = nz(A, t, .045, "bandpass", 4000, 1.2, .14);
    n.f.frequency.setValueAtTime(4000, t); n.f.frequency.exponentialRampToValueAtTime(3000, t + .045); nz(A, t + .05, .03, "bandpass", 3300, 1.4, .07); },
  /* erase: three rubs of an india-rubber (undo) */
  erase() { const A = au(); if (!A) return; const t0 = A.c.currentTime + .003; for (let i = 0; i < 3; i++) nz(A, t0 + i * .075, .06, "bandpass", rnd(1400, 1900), .9, .11 - i * .02, .012); },
  /* seat: a brass part settling (release after a strike) */
  seat() { const A = au(); if (!A) return; const t = A.c.currentTime + .002; tn(A, t, "sine", 300, 0, .015, .08); nz(A, t, .01, "lowpass", 900, .7, .12); },
  /* chock: the primary brass key bottoming out (BUY, PAY, RAISE) — §3.5 */
  chock() { const A = au(); if (!A) return; const t = A.c.currentTime + .002, p = rnd(.96, 1.04); nz(A, t, .008, "bandpass", 2500 * p, 5, .5, .001); tn(A, t, "sine", 140 * p, 90, .04, .5); nz(A, t, .03, "lowpass", 700, .7, .18, .001); },
  /* knock: a click on empty wood answers, quietly (−24 dB) — §3.4 */
  knock() { const A = au(); if (!A) return; const now = performance.now(); if (now - (LL._kn || 0) < 120) return; LL._kn = now;
    const t = A.c.currentTime + .002, p = rnd(.94, 1.06); tn(A, t, "triangle", 180 * p, 120, .05, .07); nz(A, t, .02, "lowpass", 600, .7, .06, .001); },
  /* spring: the stamp's return spring loading while it is held. Quiet (−24 dB), rises with p,
     so the hold can be heard as well as seen (§L6). Returns {set(p), stop(drain)}. */
  spring() {
    const A = au(); if (!A) return {set() {}, stop() {}};
    const c = A.c, t = c.currentTime + .004, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), o = c.createOscillator(), og = c.createGain();
    s.buffer = A.noise; s.loop = true; s.playbackRate.value = .5; f.type = "bandpass"; f.frequency.value = 520; f.Q.value = 6;
    o.type = "triangle"; o.frequency.value = 62; og.gain.value = 0;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.022, t + .06);
    s.connect(f).connect(g).connect(A.sfx); o.connect(og).connect(A.sfx); s.start(t, Math.random()); o.start(t);
    let done = false;
    return {
      set(p) { if (done) return; const n = c.currentTime; f.frequency.setTargetAtTime(520 + p * 900, n, .03); g.gain.setTargetAtTime(.022 + p * .03, n, .04);
        o.frequency.setTargetAtTime(62 + p * 46, n, .04); og.gain.setTargetAtTime(p * .018, n, .05); },
      stop(drain) { if (done) return; done = true; const n = c.currentTime, r = drain ? .06 : .015;
        if (drain) f.frequency.setTargetAtTime(380, n, .05);
        g.gain.cancelScheduledValues(n); g.gain.setTargetAtTime(0, n, r); og.gain.cancelScheduledValues(n); og.gain.setTargetAtTime(0, n, r);
        s.stop(n + r * 6 + .05); o.stop(n + r * 6 + .05); }
    };
  },
  /* scratch: a steel nib on laid paper, looping while held. Returns stop(). */
  scratch(v = 1) {
    const A = au(); if (!A) return () => {};
    const c = A.c, t = c.currentTime + .005, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), lfo = c.createOscillator(), lg = c.createGain();
    s.buffer = A.noise; s.loop = true; f.type = "bandpass"; f.frequency.value = 3600; f.Q.value = 1.3;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.05 * v, t + .03);
    lfo.type = "triangle"; lfo.frequency.value = 9.5; lg.gain.value = .035 * v; lfo.connect(lg).connect(g.gain);
    s.connect(f).connect(g).connect(A.sfx); s.start(t, Math.random()); lfo.start(t);
    const wob = setInterval(() => { try { f.frequency.setTargetAtTime(rnd(2900, 4600), c.currentTime, .03); lfo.frequency.setTargetAtTime(rnd(7, 13), c.currentTime, .05); } catch (e) {} }, 90);
    let done = false;
    return () => { if (done) return; done = true; clearInterval(wob); const n = c.currentTime; g.gain.cancelScheduledValues(n); g.gain.setTargetAtTime(0, n, .02); s.stop(n + .12); lfo.stop(n + .12); };
  }
};

/* ---------- the impression ---------- */
LL.INKS = {green: "#2f6b3f", red: "#a3271f", blue: "#2a3f6b", violet: "#5a3f7a", black: "#1f1d1a"};
LL.KINDS = {
  paid:     {shape: "round", word: "PAID",     top: "BANK OF PORTHAVEN",    bottom: "Q·I · YEAR 1",    color: "green",  use: "Rent, invoices, loans repaid"},
  approved: {shape: "round", word: "APPROVED", top: "CREDIT BUREAU",        bottom: "Q·I · YEAR 1",    color: "green",  use: "Loans and credit granted"},
  accepted: {shape: "round", word: "ACCEPTED", top: "OFFICE OF THE NOTARY", bottom: "PORTHAVEN",       color: "green",  use: "A deal you accept"},
  filled:   {shape: "round", word: "FILLED",   top: "PORTHAVEN BOURSE",     bottom: "ORDER EXECUTED",  color: "blue",   use: "A Bourse order executed"},
  granted:  {shape: "oval",  word: "GRANTED",  top: "CHARTER OFFICE",       bottom: "PORTHAVEN",       color: "red",    use: "Charters, licences, permits"},
  notice:   {shape: "oval",  word: "BY ORDER", top: "COUNCIL OF PORTHAVEN", bottom: "PUBLIC NOTICE",   color: "violet", use: "Council and Court notices"},
  signed:   {shape: "box",   word: "SIGNED",   top: "NOTARY · PORTHAVEN",   bottom: "Q·I · YEAR 1",    color: "blue",   use: "Contracts executed"},
  filed:    {shape: "box",   word: "FILED",    top: "REGISTRY OF DEEDS",    bottom: "Q·I · YEAR 1",    color: "blue",   use: "Deeds registered, letters filed"},
  denied:   {shape: "bar",   word: "DENIED",   top: "CREDIT BUREAU",        bottom: "",                color: "red",    use: "Applications refused"},
  void:     {shape: "bar",   word: "VOID",     top: "CANCELLED",            bottom: "",                color: "black",  use: "Declined offers, struck forms"},
  bankrupt: {shape: "bar",   word: "BANKRUPT", top: "INSOLVENCY COURT",     bottom: "",                color: "black",  use: "A player leaves the table"},
  lien:     {shape: "hex",   word: "LIEN",     top: "REGISTRY OF CHARGES",  bottom: "No. 4471",        color: "red",    use: "A charge on a deed"}
};
LL.SIZE = {round: 196, oval: 270, box: 258, bar: 270, hex: 258};
const SEEDS = 6; let uid = 0;
function injectDefs() {
  if (document.getElementById("ll-ink-0") || !document.body) return;
  let f = "";
  for (let i = 0; i < SEEDS; i++) f += `<filter id="ll-ink-${i}" x="-6%" y="-6%" width="112%" height="112%" color-interpolation-filters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency=".045" numOctaves="2" seed="${3 + i * 7}" result="n1"/>
    <feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="1" seed="${11 + i * 5}" result="n2"/>
    <feDisplacementMap in="SourceGraphic" in2="n2" scale="2.4" xChannelSelector="R" yChannelSelector="G" result="d"/>
    <feColorMatrix in="n1" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -1.5 0 0 0 1.62" result="a1"/>
    <feColorMatrix in="n2" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -3.4 0 0 0 2.9" result="a2"/>
    <feComposite in="a1" in2="a2" operator="arithmetic" k1="1" result="m"/>
    <feComposite in="d" in2="m" operator="in"/></filter>`;
  const d = document.createElement("div");
  d.innerHTML = `<svg aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0;overflow:hidden"><defs>${f}</defs></svg>`;
  document.body.appendChild(d.firstChild);
}
LL.init = injectDefs;
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", injectDefs); else injectDefs();

const EM = .62; /* Special Elite average advance, in em */
function T(x, y, size, s, o = {}) {
  const ls = o.ls != null ? o.ls : 1.5, est = String(s).length * (size * EM + ls);
  const fit = o.max && est > o.max ? ` textLength="${o.max}" lengthAdjust="spacingAndGlyphs"` : "";
  return `<text x="${x}" y="${y}" font-size="${size}" letter-spacing="${ls}" text-anchor="middle" stroke="none"${fit}>${esc(s)}</text>`;
}
function arcText(id, size, s, arc) {
  const n = Math.max(1, String(s).length), ls = Math.max(.5, Math.min(4, (arc * .86 - n * size * EM) / n));
  return `<text font-size="${size}" letter-spacing="${ls.toFixed(2)}" stroke="none"><textPath href="#${id}" startOffset="50%" text-anchor="middle">${esc(s)}</textPath></text>`;
}
const wordSize = (w, a, b, c) => w.length <= 4 ? a : w.length <= 6 ? b : c;
LL.impressionSVG = (kind, o = {}) => {
  const k = LL.KINDS[kind] || LL.KINDS.approved, id = "llimp" + (++uid);
  const word = o.word || k.word, top = o.top != null ? o.top : k.top, bot = o.bottom != null ? o.bottom : k.bottom, amt = o.amount || "";
  const flt = o.rough === false ? "" : ` filter="url(#ll-ink-${uid % SEEDS})"`;
  /* uneven pressure: a hand never presses a stamp flat, so one side prints heavier and the far edge
     starves a little (a random direction per strike, 55–70% at the light edge). */
  let pdef = "", pm = "";
  if (o.rough !== false) {
    const a = Math.random() * Math.PI * 2, cx = Math.cos(a) / 2, cy = Math.sin(a) / 2, lo = rnd(.55, .7).toFixed(2);
    pdef = `<linearGradient id="${id}pg" x1="${(.5 - cx).toFixed(3)}" y1="${(.5 - cy).toFixed(3)}" x2="${(.5 + cx).toFixed(3)}" y2="${(.5 + cy).toFixed(3)}">
      <stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#fff" stop-opacity=".94"/><stop offset="1" stop-color="#fff" stop-opacity="${lo}"/></linearGradient>
      <mask id="${id}pm" maskContentUnits="objectBoundingBox"><rect width="1" height="1" fill="url(#${id}pg)"/></mask>`;
    pm = ` mask="url(#${id}pm)"`;
  }
  const G = (inner, vb, halo, defs = "") => `<svg viewBox="${vb}" aria-hidden="true" focusable="false"><defs>${defs}${pdef}</defs><g${pm}><g class="ll-imp__g" fill="currentColor" stroke="currentColor"${flt}>${inner}</g>${o.rough === false ? "" : halo}</g></svg>`;
  if (k.shape === "round") {
    const ws = wordSize(word, 46, 36, 28);
    return G(`<circle cx="110" cy="110" r="104" fill="none" stroke-width="7"/><circle cx="110" cy="110" r="95" fill="none" stroke-width="2"/><circle cx="110" cy="110" r="70" fill="none" stroke-width="2.5"/>
      ${arcText(id + "t", 16, top, 245)}${bot ? arcText(id + "b", 15, bot, 264) : ""}
      <path d="M24 110 l6 -5 l6 5 l-6 5Z M184 110 l6 -5 l6 5 l-6 5Z" stroke="none"/>
      <path d="M50 ${amt ? 80 : 82} H170 M50 ${amt ? 134 : 138} H170" fill="none" stroke-width="2"/>
      ${T(110, 110 + ws * .36 - (amt ? 4 : 0), ws, word, {max: 132, ls: 2})}${amt ? T(110, 156, 16, amt, {max: 96, ls: 1}) : ""}`,
      "0 0 220 220", `<circle cx="110" cy="110" r="109" fill="none" stroke="currentColor" stroke-width="1" opacity=".16"/>`,
      `<path id="${id}t" d="M30 110 A80 80 0 0 1 190 110"/><path id="${id}b" d="M26 110 A84 84 0 0 0 194 110"/>`);
  }
  if (k.shape === "oval") {
    const ws = wordSize(word, 44, 38, 34);
    return G(`<ellipse cx="150" cy="95" rx="144" ry="88" fill="none" stroke-width="7"/><ellipse cx="150" cy="95" rx="135" ry="79" fill="none" stroke-width="2"/><ellipse cx="150" cy="95" rx="106" ry="52" fill="none" stroke-width="2"/>
      ${arcText(id + "t", 15, top, 300)}${bot ? arcText(id + "b", 14, bot, 330) : ""}
      ${T(150, 95 + ws * .36, ws, word, {max: 184, ls: 2})}${amt ? T(150, 132, 15, amt, {ls: 1}) : ""}`,
      "0 0 300 190", `<ellipse cx="150" cy="95" rx="149" ry="93" fill="none" stroke="currentColor" stroke-width="1" opacity=".16"/>`,
      `<path id="${id}t" d="M30 95 A120 66 0 0 1 270 95"/><path id="${id}b" d="M20 95 A130 74 0 0 0 280 95"/>`);
  }
  if (k.shape === "box") {
    const ws = wordSize(word, 50, 46, 38);
    return G(`<rect x="4" y="4" width="282" height="132" rx="12" fill="none" stroke-width="5"/><rect x="12" y="12" width="266" height="116" rx="7" fill="none" stroke-width="1.6"/>
      <circle cx="22" cy="22" r="2.6" stroke="none"/><circle cx="268" cy="22" r="2.6" stroke="none"/><circle cx="22" cy="118" r="2.6" stroke="none"/><circle cx="268" cy="118" r="2.6" stroke="none"/>
      ${T(145, 37, 15, top, {max: 220, ls: 2})}<path d="M34 47 H256 M34 103 H256" fill="none" stroke-width="1.6"/>
      ${T(145, 75 + ws * .36, ws, word, {max: 214, ls: 3})}${T(145, 122, 14, amt || bot, {max: 220, ls: 2})}`,
      "0 0 290 140", `<rect x="0.5" y="0.5" width="289" height="139" rx="15" fill="none" stroke="currentColor" stroke-width="1" opacity=".16"/>`);
  }
  if (k.shape === "bar") {
    const ws = wordSize(word, 60, 52, 44);
    const wordEl = T(150, 72 + ws * .36 + 8, ws, word, {max: 252, ls: 2});
    return G(`<rect x="4" y="4" width="292" height="132" rx="4" fill="none" stroke-width="7"/><rect x="13" y="13" width="274" height="114" rx="2" fill="none" stroke-width="2"/>
      ${T(150, 38, 15, top, {max: 230, ls: 3})}${wordEl}
      <line x1="22" y1="122" x2="278" y2="24" stroke-width="9" mask="url(#${id}m)"/>`,
      "0 0 300 140", `<rect x="0.5" y="0.5" width="299" height="139" rx="6" fill="none" stroke="currentColor" stroke-width="1" opacity=".16"/>`,
      `<mask id="${id}m" maskUnits="userSpaceOnUse" x="0" y="0" width="300" height="140"><rect width="300" height="140" fill="#fff"/>
        <g fill="#000" stroke="#000" stroke-width="14" stroke-linejoin="round">${wordEl.replace('stroke="none"', "")}${T(150, 38, 15, top, {max: 230, ls: 3}).replace('stroke="none"', "")}</g></mask>`);
  }
  /* hex: LIEN */
  return G(`<path d="M6 75 L42 6 H134 L145 14 L156 6 H248 L284 75 L248 144 H156 L145 136 L134 144 H42 Z" fill="none" stroke-width="6" stroke-linejoin="round"/>
    <path d="M20 75 L50 17 H240 L270 75 L240 133 H50 Z" fill="none" stroke-width="2" stroke-linejoin="round"/>
    ${T(145, 41, 14, top, {max: 196, ls: 2})}${T(145, 75 + 21 + 6, 60, word, {max: 200, ls: 4})}${T(145, 124, 14, amt || bot, {max: 180, ls: 2})}`,
    "0 0 290 150", `<path d="M1 75 L39 1 H251 L289 75 L251 149 H39 Z" fill="none" stroke="currentColor" stroke-width="1" opacity=".16"/>`);
};

/* one shared polite announcer, outside every control: a live region inside a <button> (or a role=img
   signature) is presentational in the accessibility tree and may never be read. */
LL.say = (txt) => {
  let r = document.getElementById("ll-stamps-live");
  if (!r) { r = document.createElement("span"); r.id = "ll-stamps-live"; r.className = "ll-sr"; r.setAttribute("role", "status"); r.setAttribute("aria-live", "polite");
    r.style.cssText = "position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0"; document.body.appendChild(r); }
  r.textContent = ""; later(() => { r.textContent = txt; }, 30);
};
LL.tilt = () => { let t = -4 + Math.random() * 7; if (Math.abs(t) < .8) t = t < 0 ? -1.6 : 1.4; return +t.toFixed(1); };

LL.impress = (host, kind, o = {}) => {
  injectDefs();
  const k = LL.KINDS[kind] || LL.KINDS.approved;
  if (getComputedStyle(host).position === "static") host.style.position = "relative";
  const el = document.createElement("span"), tilt = o.tilt != null ? o.tilt : LL.tilt();
  el.className = `ll-imp ll-imp--${k.shape} ll-imp--${kind}${o.static ? " ll-imp--static" : ""}`;
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", o.label || `${(o.word || k.word)} stamp${o.amount ? ", " + o.amount : ""}${k.top ? ", " + k.top.toLowerCase() : ""}`);
  el.style.setProperty("--tilt", tilt + "deg");
  el.style.setProperty("--ic", LL.INKS[o.color || k.color]);
  el.style.setProperty("--ink-o", (o.opacity || rnd(.78, .93)).toFixed(2));
  el.style.width = (o.width || LL.SIZE[k.shape]) + "px";
  el.innerHTML = LL.impressionSVG(kind, o);
  if (o.ghost != null ? o.ghost : Math.random() < .22) {   /* a faint double strike: the rubber bounced */
    const g = document.createElement("span"); g.className = "ll-imp__ghost"; g.innerHTML = LL.impressionSVG(kind, o); el.appendChild(g);
  }
  if (!o.static) { const at = o.at || {x: "50%", y: "50%"}, px = v => typeof v === "number" ? v + "px" : v; el.style.left = px(at.x); el.style.top = px(at.y); }
  el.dataset.tilt = tilt; el.dataset.kind = kind;
  host.appendChild(el);
  if (o.slam !== false) { void el.offsetWidth; el.classList.add("is-slam"); }
  if (o.sound) LL.play("stamp");
  return el;
};

/* ---------- shake the thing that was hit (§2.5) ---------- */
LL.shake = (el, tier = "small") => {
  if (!el) return;
  if (calm() || !el.animate) {   /* 2 pulses at 2 Hz, timer-driven so html.ll-rm cannot collapse it */
    let n = 0; const step = () => { el.classList.toggle("ll-st-rimflash", n % 2 === 0); if (++n < 4) later(step, 250); else el.classList.remove("ll-st-rimflash"); };
    if (tier !== "small") step(); return;
  }
  const S = {small: {a: 5, y: 0, r: 0, d: 300}, medium: {a: 4, y: 2, r: 0, d: 300}, large: {a: 8, y: 2, r: 1, d: 500}}[tier] || {a: 5, y: 0, r: 0, d: 300};
  const seq = [0, -1, .8, -.55, .35, -.15, 0];
  el.animate(seq.map(f => ({translate: `${(S.a * f).toFixed(2)}px ${(-S.y * f).toFixed(2)}px`, rotate: `${(S.r * f).toFixed(2)}deg`})), {duration: S.d, easing: "cubic-bezier(.2,.8,.2,1)"});
};
/* the meaning-change guard (§5.3.6) */
LL.guard = (el, ms = 350) => { el.dataset.guard = "1"; later(() => { delete el.dataset.guard; }, ms); };

/* ---------- the hold engine ---------- */
LL.hold = (el, h = {}) => {
  let st = "idle", t0 = 0, raf = 0, aRaf = 0, p = 0, armedAt = 0;
  const ms = () => h.ms || LL.HOLD_MS;
  const blocked = () => el.getAttribute("aria-disabled") === "true" || el.dataset.guard === "1";
  const setP = v => { p = Math.max(0, Math.min(1, v)); el.style.setProperty("--p", p.toFixed(3)); h.onProgress && h.onProgress(p, st);
    el.dispatchEvent(new CustomEvent("ll-hold", {bubbles: true, detail: {p, state: st}})); };
  const refuse = () => { if (el.dataset.guard === "1") return; LL.play("denied"); LL.shake(el, "small");
    const k = K(); if (k && k.showTag && el.hasAttribute("data-tip")) k.showTag(el); h.onRefuse && h.onRefuse(); };
  const loop = now => { setP((now - t0) / ms()); if (p >= 1) { complete(); return; } raf = requestAnimationFrame(loop); };
  function down() {
    if (st === "strike") return;
    if (blocked()) { refuse(); return; }
    if (LL.mode() === "two") {
      if (st === "armed") { if (performance.now() - armedAt >= LL.GAP_MS) complete(); return; }
      arm(); return;
    }
    if (st === "holding") return;
    cancelAnimationFrame(raf); st = "holding";
    el.classList.remove("is-draining"); el.classList.add("is-holding");
    t0 = performance.now() - p * ms();            /* interrupt a drain, never restart (§L4) */
    LL.sfx.kiss(); h.onStart && h.onStart();
    raf = requestAnimationFrame(loop);
  }
  function up() {
    if (st !== "holding") return;
    cancelAnimationFrame(raf); st = "idle"; el.classList.remove("is-holding");
    if (p >= 1) return;
    el.classList.add("is-draining"); LL.play("tick", .4); h.onCancel && h.onCancel(p);
    const p0 = p, d0 = performance.now();
    const drain = now => { if (st !== "idle") return; const k = Math.min(1, (now - d0) / 200); setP(p0 * (1 - k));
      if (k < 1) raf = requestAnimationFrame(drain); else el.classList.remove("is-draining"); };
    raf = requestAnimationFrame(drain);
  }
  function arm() {
    st = "armed"; armedAt = performance.now(); el.classList.add("is-armed"); setP(1); LL.sfx.kiss(); h.onArm && h.onArm();
    const end = armedAt + LL.ARM_MS;
    const tick = now => { if (st !== "armed") return; const r = Math.max(0, (end - now) / LL.ARM_MS); el.style.setProperty("--arm", r.toFixed(3)); h.onArmTick && h.onArmTick(r);
      if (r <= 0) { disarm(); return; } aRaf = requestAnimationFrame(tick); };
    aRaf = requestAnimationFrame(tick);
  }
  function disarm(quiet) {
    if (st !== "armed") return; cancelAnimationFrame(aRaf); st = "idle"; el.classList.remove("is-armed");
    el.style.setProperty("--arm", "0"); setP(0); if (!quiet) LL.play("tick", .4); h.onDisarm && h.onDisarm();
  }
  function complete() { cancelAnimationFrame(raf); cancelAnimationFrame(aRaf); st = "strike"; el.classList.remove("is-holding", "is-armed", "is-draining"); el.style.setProperty("--arm", "0"); setP(1); h.onComplete && h.onComplete(); }
  el.addEventListener("pointerdown", e => { if (e.button !== 0) return; e.preventDefault(); el.focus({preventScroll: true}); try { el.setPointerCapture(e.pointerId); } catch (_) {} down(); });
  el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up); el.addEventListener("lostpointercapture", up);
  el.addEventListener("pointermove", e => { if (st !== "holding") return; const r = el.getBoundingClientRect(), m = 8;
    if (e.clientX < r.left - m || e.clientX > r.right + m || e.clientY < r.top - m || e.clientY > r.bottom + m) up(); });
  el.addEventListener("keydown", e => { if (e.key !== " " && e.key !== "Enter") return; e.preventDefault(); e.stopPropagation(); if (e.repeat) return; down(); });
  el.addEventListener("keyup", e => { if (e.key !== " " && e.key !== "Enter") return; e.preventDefault(); up(); });
  el.addEventListener("blur", () => { up(); });
  el.addEventListener("click", e => e.preventDefault());
  el.addEventListener("contextmenu", e => e.preventDefault());
  return {
    state: () => st, disarm,
    reset() { cancelAnimationFrame(raf); cancelAnimationFrame(aRaf); st = "idle"; el.classList.remove("is-holding", "is-armed", "is-draining", "is-strike", "is-return"); el.style.setProperty("--arm", "0"); setP(0); },
    spend() { st = "strike"; }
  };
};

/* ---------- the stamp ---------- */
const ICON = {
  arrow: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v13M6.5 12 12 17.5 17.5 12"/><path d="M5 21h14"/></svg>`,
  danger: `<svg viewBox="0 0 24 24" fill="none" stroke="#8a2a1f" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"><path d="M12 3.5 21.5 20h-19Z"/><path d="M12 10v4.5M12 17.4v.2"/></svg>`,
  nib: `<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="M16 2.5 22.5 12 18.6 26.5 16 29.5 13.4 26.5 9.5 12Z"/><path d="M16 16.5V29"/><circle cx="16" cy="14.5" r="2"/><path d="M9.5 12h13"/></svg>`,
  pencil: `<svg viewBox="0 0 34 34" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="M5 29 7.2 21.6 23.6 5.2a2.6 2.6 0 0 1 3.7 0l1.5 1.5a2.6 2.6 0 0 1 0 3.7L12.4 26.8Z"/><path d="M7.2 21.6 12.4 26.8M20.8 8 26 13.2"/><path d="M5 29l2.6-.8" stroke-width="3"/></svg>`,
  warn: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"><path d="M12 3.5 21.5 20h-19Z"/><path d="M12 10v4.5M12 17.4v.2"/></svg>`
};
LL.ICON = ICON;

LL.stamper = (el, o = {}) => {
  injectDefs();
  const d = el.dataset;
  o = Object.assign({kind: d.kind || "approved", verb: d.verb || "STAMP", amount: d.amount || "", word: d.word, target: d.target, danger: el.classList.contains("ll-stamper--danger") || d.danger === "true"}, o);
  const k = LL.KINDS[o.kind] || LL.KINDS.approved;
  el.classList.add("ll-stamper"); if (o.danger) el.classList.add("ll-stamper--danger");
  if (el.tagName === "BUTTON") el.type = "button";
  el.style.setProperty("--ic", LL.INKS[o.color || k.color]);
  const svgOpts = {word: o.word, amount: o.impAmount, rough: false};
  el.innerHTML = `<span class="ll-stamper__shadow" aria-hidden="true"></span>
    <span class="ll-stamper__rig" aria-hidden="true">
      <svg class="ll-stamper__ring" viewBox="0 0 112 112"><circle class="g" cx="56" cy="56" r="49"/><circle class="p" cx="56" cy="56" r="49" pathLength="100"/><circle class="a" cx="56" cy="56" r="49" pathLength="100"/></svg>
      <span class="ll-stamper__knob"><span class="ll-stamper__mark">${o.danger ? ICON.danger : ICON.arrow}</span></span>
      <span class="ll-stamper__neck"></span><span class="ll-stamper__collar"></span>
      <span class="ll-stamper__body"><span class="ll-stamper__screw"></span><span class="ll-stamper__screw"></span>
        <span class="ll-stamper__window"><span class="ll-stamper__face">${LL.impressionSVG(o.kind, svgOpts)}</span><span class="ll-stamper__ink">${LL.impressionSVG(o.kind, svgOpts)}</span><span class="ll-stamper__glass"></span></span></span>
      <span class="ll-stamper__die"></span>
    </span>
    <span class="ll-stamper__label"><span class="ll-stamper__verb"></span><span class="ll-keycap ll-stamper__key" aria-hidden="true">Space</span></span>
    <span class="ll-stamper__note" aria-hidden="true">Hold until the face is inked</span>
`;
  const $ = s => el.querySelector(s);
  const ringP = $(".ll-stamper__ring .p"), ringA = $(".ll-stamper__ring .a"), verbEl = $(".ll-stamper__verb"), keyEl = $(".ll-stamper__key"), live = {set textContent(v) { LL.say(v); }};
  const box = () => { const t = typeof o.target === "string" ? document.querySelector(o.target) : o.target; return t ? (t.classList.contains("ll-target") ? t : t.querySelector(".ll-target")) : null; };
  const what = `${o.verb}${o.amount ? " " + o.amount : ""}`;
  const ctl = {el, o, spent: false, reason: ""};
  let noteT = 0, coolT = 0, spr = {set() {}, stop() {}};
  ctl.relabel = (state) => {
    const s = state || (ctl.spent ? "spent" : el.classList.contains("is-armed") ? "armed" : "idle");
    let t = LL.mode() === "two" ? `Press twice to ${what}` : `Hold to ${what}`;
    if (s === "armed") t = `Press again to ${what}`;
    if (s === "spent") t = `✓ ${(o.word || k.word)} · stamped`;
    verbEl.textContent = t; keyEl.hidden = s === "spent";
    keyEl.textContent = LL.mode() === "two" ? "Space ×2" : "Space";
    el.setAttribute("aria-label", s === "spent" ? `${o.word || k.word}: stamped. The ink is permanent.` : `${t}. Irreversible.${ctl.reason ? " " + ctl.reason : ""}`);
  };
  const setArc = (p, a) => { ringP.style.strokeDashoffset = String(100 - p * 100); ringA.style.strokeDashoffset = String(100 - a * 100);
    ringP.style.opacity = p > .004 ? "1" : "0"; ringA.style.opacity = a > .004 ? "1" : "0"; };   /* a round cap on a zero-length dash would leave a stray dot at 12 o'clock */
  el.addEventListener("pointerenter", () => { const b = box(); if (b && !ctl.spent) b.classList.add("is-hot"); });
  el.addEventListener("pointerleave", () => { const b = box(); if (b && !el.classList.contains("is-holding")) b.classList.remove("is-hot", "is-aim"); });
  el.addEventListener("focus", () => { const b = box(); if (b && !ctl.spent && el.matches(":focus-visible")) b.classList.add("is-hot"); });
  el.addEventListener("blur", () => { const b = box(); if (b) b.classList.remove("is-hot", "is-aim"); });
  const engine = ctl.engine = LL.hold(el, {
    onStart() { clearTimeout(noteT); el.classList.remove("is-noted"); const b = box(); if (b) b.classList.add("is-hot", "is-aim"); live.textContent = "Stamping…"; spr.stop(); spr = LL.sfx.spring(); },
    onProgress(p, st) { setArc(p, +getComputedStyle(el).getPropertyValue("--arm") || 0); if (st === "holding") spr.set(p); },
    onCancel() { spr.stop(true); const b = box(); if (b) b.classList.remove("is-aim"); el.classList.add("is-noted"); clearTimeout(noteT); noteT = later(() => el.classList.remove("is-noted"), 1800); live.textContent = "Released early. Nothing was stamped."; o.onCancel && o.onCancel(); },
    onArm() { ctl.relabel("armed"); live.textContent = `Raised. Press again within 5 seconds to ${what}.`; const b = box(); if (b) b.classList.add("is-hot", "is-aim"); },
    onArmTick(r) { setArc(1, r); },
    onDisarm() { ctl.relabel("idle"); setArc(0, 0); const b = box(); if (b) b.classList.remove("is-aim"); },
    onRefuse() { o.onRefuse && o.onRefuse(); },
    onComplete() { spr.stop(); ctl.strike(); }
  });
  ctl.strike = () => {
    engine.spend(); setArc(1, 0);
    const c = calm(), b = box(); el.classList.add("is-strike"); el.setAttribute("aria-busy", "true");
    later(() => {
      let imp = null;
      if (b) {
        b.classList.remove("is-aim"); b.classList.add("is-struck");
        const w = o.impWidth || Math.min(LL.SIZE[k.shape], (b.offsetWidth || LL.SIZE[k.shape]) * .96);
        imp = LL.impress(b, o.kind, {word: o.word, amount: o.impAmount, width: w, at: {x: `calc(50% + ${rnd(-6, 6).toFixed(1)}px)`, y: `calc(50% + ${rnd(-4, 4).toFixed(1)}px)`}});
        const doc = b.closest("[data-doc]") || b.parentElement;
        if (o.tier === "catastrophe") LL.shake(doc, "large");
        else if (doc && doc.animate && !c) doc.animate([{translate: "0 0"}, {translate: "0 1.5px"}, {translate: "0 0"}], {duration: 160, easing: "ease-out"});
      }
      LL.play("stamp");
      if (o.tier === "catastrophe") { LL.play("thud"); later(() => LL.play("sting"), 80); }
      live.textContent = `${o.word || k.word}. Stamped.`;
      el.dispatchEvent(new CustomEvent("ll-strike", {bubbles: true, detail: {kind: o.kind, impression: imp}}));
      o.onStrike && o.onStrike(imp, ctl);
    }, c ? 0 : 90);
    later(() => { el.classList.remove("is-strike"); el.classList.add("is-return"); }, c ? 0 : 130);   /* 40 ms hitstop */
    later(() => { el.classList.remove("is-return"); el.removeAttribute("aria-busy"); LL.sfx.seat(); ctl.spend(); }, c ? 60 : 330);
  };
  ctl.spend = () => { ctl.spent = true; el.classList.add("is-spent"); el.setAttribute("aria-disabled", "true");
    el.setAttribute("data-tip", "Stamped"); el.setAttribute("data-tip-d", "The ink is permanent. A stamped decision cannot be taken back."); el.style.setProperty("--p", "1"); ctl.relabel("spent"); };
  ctl.disable = (reason) => { ctl.reason = reason || ""; el.setAttribute("aria-disabled", "true"); el.classList.remove("is-cooling");
    if (reason) { el.setAttribute("data-tip", "Not yet"); el.setAttribute("data-tip-d", reason); } engine.disarm(true); ctl.relabel(); };
  ctl.enable = () => { if (ctl.spent) return; ctl.reason = ""; clearTimeout(coolT); el.removeAttribute("aria-disabled"); el.classList.remove("is-cooling");
    if (o.tip) { el.setAttribute("data-tip", o.tip); el.setAttribute("data-tip-d", o.tipD || ""); } else { el.removeAttribute("data-tip"); el.removeAttribute("data-tip-d"); } setArc(0, 0); ctl.relabel(); };
  ctl.cool = (ms = 1000, reason = "Changes just made: wait") => {
    ctl.disable(reason); el.classList.add("is-cooling"); const t0 = performance.now();
    const f = now => { if (!el.classList.contains("is-cooling")) return; const r = Math.max(0, Math.min(1, 1 - (now - t0) / ms)); setArc(0, r); if (r > 0) requestAnimationFrame(f); };
    requestAnimationFrame(f); clearTimeout(coolT); coolT = later(() => ctl.enable(), ms);
  };
  ctl.reset = () => {
    ctl.spent = false; el.classList.remove("is-spent", "is-strike", "is-return", "is-noted", "is-cooling"); el.removeAttribute("aria-busy");
    engine.reset(); ctl.enable(); const b = box();
    if (b) { b.classList.remove("is-struck", "is-hot", "is-aim"); b.querySelectorAll(".ll-imp").forEach(n => n.remove()); }
  };
  if (o.tip) { el.setAttribute("data-tip", o.tip); if (o.tipD) el.setAttribute("data-tip-d", o.tipD); }
  ctl.relabel(); setArc(0, 0);
  el._ll = ctl; el._hs = 1;   /* opt out of kit's generic brass sound */
  return ctl;
};

/* ---------- the signature ---------- */
LL.sigline = (el, o = {}) => {
  const name = o.name || el.dataset.name || "Signed", id = "llsig" + (++uid);
  el.classList.add("ll-sigline");
  el.innerHTML = `<svg class="ll-sigline__svg" viewBox="0 0 420 96" aria-hidden="true" focusable="false">
      <defs><clipPath id="${id}c"><rect class="r" x="0" y="0" width="0" height="120"/></clipPath></defs>
      <text class="ll-sigline__ghost" x="16" y="64">${esc(name)}</text>
      <g class="ll-sigline__ink"><g clip-path="url(#${id}c)"><text class="ll-sigline__name" x="16" y="64">${esc(name)}</text></g>
        <path class="ll-sigline__fl" pathLength="100" d="M24 78 C110 92 220 70 300 78 S382 70 404 58"/></g>
      <path class="ll-sigline__strike" pathLength="100" d="M6 56 C120 44 300 62 414 46"/>
      <g class="ll-sigline__nibg"><path d="M0 0 L5 -16 L9 -16 L4 1 Z" fill="#2a1c0a"/><path d="M5 -16 L9 -16 L17 -44 L13 -45 Z" fill="#6b4a2b"/><circle cx="2" cy="-1" r="1.3" fill="var(--sig)"/></g>
    </svg>
    <span class="ll-sigline__rule"></span>
    <span class="ll-sigline__cap"><span>${esc(o.role || el.dataset.role || "Signature")}</span><b>${esc(o.date || el.dataset.date || "")}</b></span>
    <span class="ll-sigline__why"></span>
`;
  const rect = el.querySelector(".r"), txt = el.querySelector(".ll-sigline__name"), fl = el.querySelector(".ll-sigline__fl"), nib = el.querySelector(".ll-sigline__nibg"),
    why = el.querySelector(".ll-sigline__why"), live = {set textContent(v) { LL.say(v); }};
  let tw = Math.max(120, name.length * 23);
  const measure = () => { try { const w = txt.getComputedTextLength(); if (w > 20) tw = w + 8; } catch (e) {} };
  measure(); if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);
  const sig = {el, name, signed: false};
  sig.progress = (p) => {
    if (p < .05) measure();
    const a = Math.min(1, p / .86), w = p >= 1 ? 420 : a * tw;
    rect.setAttribute("width", String(w));
    fl.style.strokeDashoffset = String(100 - Math.max(0, (p - .8) / .2) * 100);
    const x = 16 + (p < .86 ? w : 24 + 380 * Math.max(0, (p - .8) / .2)), y = p < .86 ? 60 + Math.sin(p * 46) * 12 : 76 - 18 * Math.max(0, (p - .86) / .14);
    nib.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
  };
  sig.write = () => { el.classList.add("is-writing"); el.classList.remove("is-cleared", "is-voided", "is-clearing", "is-pencilled"); };
  sig.abandon = () => { el.classList.remove("is-writing"); const p0 = +rect.getAttribute("width") / tw, t0 = performance.now();
    const f = now => { const k = Math.min(1, (now - t0) / 200); sig.progress(p0 * .86 * (1 - k)); if (k < 1) requestAnimationFrame(f); }; requestAnimationFrame(f); };
  sig.pencil = (on) => el.classList.toggle("is-pencilled", !!on);
  sig.sign = (opt = {}) => { measure(); sig.progress(1); sig.signed = true; el.classList.remove("is-writing", "is-pencilled", "is-cleared", "is-clearing", "is-voided"); el.classList.add("is-signed");
    el.setAttribute("aria-label", `Signed by ${name}`); el.setAttribute("role", "img"); if (!opt.quiet) live.textContent = `Signed by ${name}.`; };
  sig.clear = (reason = "Terms changed: sign again") => {
    if (!sig.signed && !el.classList.contains("is-writing")) { why.textContent = reason; el.classList.add("is-cleared"); return; }
    sig.signed = false; why.textContent = reason; el.classList.remove("is-signed", "is-writing"); el.classList.add("is-voided", "is-clearing", "is-cleared");
    el.setAttribute("aria-label", `Signature cleared. ${reason}`); live.textContent = `Signature cleared. ${reason}`;
    later(() => { if (!sig.signed) { el.classList.remove("is-voided", "is-clearing"); sig.progress(0); } }, 1100);
  };
  sig.reset = () => { sig.signed = false; el.classList.remove("is-signed", "is-writing", "is-cleared", "is-voided", "is-clearing", "is-pencilled"); el.setAttribute("aria-label", `Unsigned: ${name}`); sig.progress(0); };
  sig.reset(); el._sig = sig; return sig;
};

LL.pen = (el, o = {}) => {
  const sig = o.sigline; el.classList.add("ll-pen"); if (el.tagName === "BUTTON") el.type = "button";
  el.innerHTML = `<span class="ll-pen__nib" aria-hidden="true">${ICON.nib}</span><span class="ll-pen__txt"><span class="ll-pen__verb"></span><span class="ll-pen__slot" aria-hidden="true"><span class="ll-pen__fill"></span></span></span><span class="ll-keycap ll-pen__key" aria-hidden="true">Space</span>
    <span class="ll-pen__note" aria-hidden="true">Hold until the flourish</span>`;
  const verbEl = el.querySelector(".ll-pen__verb"), keyEl = el.querySelector(".ll-pen__key"), live = {set textContent(v) { LL.say(v); }};
  const ctl = {el, o, spent: false, reason: ""}; let stop = () => {}, coolT = 0, noteT = 0;
  const verb = o.verb || "SIGN";
  ctl.relabel = (s) => { s = s || (ctl.spent ? "spent" : el.classList.contains("is-armed") ? "armed" : "idle");
    verbEl.textContent = s === "spent" ? "SIGNED" : s === "armed" ? `AGAIN TO ${verb}` : LL.mode() === "two" ? `PRESS TWICE · ${verb}` : `HOLD TO ${verb}`;
    keyEl.textContent = LL.mode() === "two" ? "Space ×2" : "Space"; keyEl.hidden = s === "spent";
    el.setAttribute("aria-label", s === "spent" ? "Signed" : `${verbEl.textContent.toLowerCase()}. Irreversible.${ctl.reason ? " " + ctl.reason : ""}`); };
  const engine = ctl.engine = LL.hold(el, {
    onStart() { clearTimeout(noteT); el.classList.remove("is-noted"); sig && sig.write(); stop = LL.sfx.scratch(); live.textContent = "Signing…"; },
    onProgress(p) { if (sig && !el.classList.contains("is-armed") && !ctl.spent) sig.progress(p); },
    onCancel() { stop(); sig && sig.abandon(); el.classList.add("is-noted"); clearTimeout(noteT); noteT = later(() => el.classList.remove("is-noted"), 1800);
      live.textContent = "Lifted early. Nothing was signed."; o.onCancel && o.onCancel(); },
    onArm() { ctl.relabel("armed"); sig && (sig.progress(0), sig.pencil(true)); LL.sfx.pencil(); },
    onDisarm() { ctl.relabel("idle"); sig && sig.pencil(false); },
    onRefuse() { o.onRefuse && o.onRefuse(); },
    onComplete() {
      stop(); engine.spend();
      const finish = () => { sig && sig.sign(); LL.sfx.seat(); live.textContent = "Signed."; ctl.spent = true; el.classList.add("is-spent"); el.setAttribute("aria-disabled", "true"); ctl.relabel("spent");
        el.dispatchEvent(new CustomEvent("ll-strike", {bubbles: true, detail: {kind: "signature"}})); o.onSign && o.onSign(ctl); };
      if (LL.mode() === "two" && sig && !calm()) {   /* the second press writes the signature quickly */
        sig.pencil(false); sig.write(); const s2 = LL.sfx.scratch(); const t0 = performance.now();
        const f = now => { const k = Math.min(1, (now - t0) / 420); sig.progress(k); if (k < 1) requestAnimationFrame(f); else { s2(); finish(); } }; requestAnimationFrame(f);
      } else finish();
    }
  });
  ctl.disable = (reason) => { ctl.reason = reason || ""; el.setAttribute("aria-disabled", "true"); if (reason) { el.setAttribute("data-tip", "Not yet"); el.setAttribute("data-tip-d", reason); } engine.disarm(true); ctl.relabel(); };
  ctl.enable = () => { if (ctl.spent) return; ctl.reason = ""; clearTimeout(coolT); el.removeAttribute("aria-disabled"); el.classList.remove("is-cooling"); el.removeAttribute("data-tip"); el.removeAttribute("data-tip-d"); ctl.relabel(); };
  ctl.cool = (ms = 1000, reason = "Terms just changed: read them again") => {
    ctl.disable(reason); el.classList.add("is-cooling"); const t0 = performance.now();
    const f = now => { if (!el.classList.contains("is-cooling")) return; const r = Math.max(0, Math.min(1, 1 - (now - t0) / ms)); el.style.setProperty("--arm", r.toFixed(3)); if (r > 0) requestAnimationFrame(f); };
    requestAnimationFrame(f); clearTimeout(coolT); coolT = later(() => { el.style.setProperty("--arm", "0"); ctl.enable(); }, ms);
  };
  ctl.reset = () => { ctl.spent = false; el.classList.remove("is-spent", "is-cooling"); engine.reset(); ctl.enable(); };
  ctl.relabel(); el._ll = ctl; el._hs = 1; return ctl;
};

/* ---------- destructive choices (§5.2) ---------- */
LL.destructive = (card, o = {}) => {
  const safe = typeof o.safe === "string" ? card.querySelector(o.safe) : o.safe;
  if (safe) { safe.setAttribute("data-autofocus", ""); requestAnimationFrame(() => safe.focus({preventScroll: true})); }
  return {safe};
};

/* ---------- undo chit (§5.1) ---------- */
LL.chit = (o = {}) => {
  const host = o.host || (K() && K().stage) || document.body;
  let box = host.querySelector(":scope > .ll-chits");
  if (!box) { box = document.createElement("div"); box.className = "ll-chits"; box.setAttribute("role", "status"); box.setAttribute("aria-live", "polite"); host.appendChild(box); }
  box.querySelectorAll(".ll-chit:not(.is-out)").forEach(c => c._chit && c._chit.close());
  const el = document.createElement("div"); el.className = "ll-chit"; el.id = o.id || "ll-chit-" + (++uid);
  el.innerHTML = `<div class="ll-chit__paper"><span class="ll-chit__pencil" aria-hidden="true">${ICON.pencil}</span>
      <span class="ll-chit__body"><span class="ll-chit__what"></span><span class="ll-chit__pre"></span></span>
      <button type="button" class="ll-btn ll-btn--secondary ll-chit__btn"><span class="ll-chit__verb">Undo</span><span class="ll-keycap"></span></button>
      <span class="ll-chit__timer" aria-hidden="true"><i></i></span></div>`;
  box.appendChild(el);
  const what = el.querySelector(".ll-chit__what"), pre = el.querySelector(".ll-chit__pre"), btn = el.querySelector(".ll-chit__btn"),
    verb = el.querySelector(".ll-chit__verb"), cap = el.querySelector(".ll-keycap"), bar = el.querySelector(".ll-chit__timer i");
  btn._hs = 1; btn.id = el.id + "-btn";
  const ms = o.ms || 6000; let left = ms, last = performance.now(), raf = 0, paused = false, closed = false, phase = "pencil";
  const chit = {el};
  const paint = () => {
    if (phase === "pencil") { what.innerHTML = `<b>Pencil</b> ${esc(o.what)}`; verb.textContent = "Undo"; cap.textContent = LL.glyph.undo; btn.hidden = false; }
    if (phase === "undone") { what.innerHTML = `<b>Rubbed out</b> ${esc(o.what)}`; verb.textContent = "Redo"; cap.textContent = LL.glyph.redo; btn.hidden = !o.onRedo; }
    pre.innerHTML = phase === "undone" ? (o.previewUndone || "") : (o.preview || "");
    btn.setAttribute("aria-label", `${verb.textContent}: ${o.what} (${cap.textContent})`);
  };
  const tick = now => { if (closed) return; if (!paused) left -= Math.min(100, now - last); last = now;   /* clamp: a hidden window must not eat the 6 s */ el.style.setProperty("--left", Math.max(0, left / ms).toFixed(3)); bar.style.transform = `scaleX(${Math.max(0, left / ms)})`;
    if (left <= 0) { chit.close(); return; } raf = requestAnimationFrame(tick); };
  const restart = () => { left = ms; last = performance.now(); cancelAnimationFrame(raf); raf = requestAnimationFrame(tick); };
  el.addEventListener("pointerenter", () => { paused = true; }); el.addEventListener("pointerleave", () => { paused = el.contains(document.activeElement); });
  el.addEventListener("focusin", () => { paused = true; }); el.addEventListener("focusout", () => { paused = el.matches(":hover"); });
  btn.addEventListener("pointerdown", e => { if (e.button === 0) { btn.classList.add("is-down"); LL.play("click"); } });
  ["pointerup", "pointerleave", "pointercancel"].forEach(t => btn.addEventListener(t, () => btn.classList.remove("is-down")));
  btn.addEventListener("keydown", e => { if ((e.key === " " || e.key === "Enter") && !e.repeat) LL.play("click"); });
  btn.addEventListener("click", () => { if (phase === "pencil") { o.onUndo && o.onUndo(); } else if (phase === "undone") { o.onRedo && o.onRedo(); } });
  chit.undone = () => { if (closed) return; phase = "undone"; el.classList.add("is-undone"); paint(); restart(); };
  chit.redone = () => { if (closed) return; phase = "pencil"; el.classList.remove("is-undone"); paint(); restart(); };
  chit.reject = (reason) => { if (closed) return; phase = "rejected"; el.classList.add("is-rejected"); what.innerHTML = `<s>${esc(o.what)}</s> · refused`; pre.textContent = reason || ""; btn.hidden = true; restart(); };
  chit.close = () => { if (closed) return; closed = true; cancelAnimationFrame(raf); el.classList.add("is-out"); later(() => el.remove(), 240); o.onClose && o.onClose(); };
  chit.isOpen = () => !closed; chit.phase = () => phase;
  paint(); LL.play("slide"); restart(); el._chit = chit; return chit;
};

/* ---------- pencil ledger ---------- */
LL.ledger = (list) => {
  const api = {};
  api.add = (text, amount, o = {}) => {
    const li = document.createElement("li"); li.className = "ll-st-pencil is-new" + (o.tone ? " ll-st-pencil--" + o.tone : ""); if (o.id) li.id = o.id;
    li.innerHTML = `<span class="ll-st-pencil__mk" aria-hidden="true">✎</span><span class="ll-st-pencil__d">${esc(o.date || "Q1 · R2")}</span><span class="ll-st-pencil__t">${esc(text)}</span><span class="ll-st-pencil__a">${esc(amount || "")}</span><span class="ll-st-pencil__why"></span>`;
    li.setAttribute("aria-label", `Pencil: ${text} ${amount || ""}`);
    list.appendChild(li); LL.sfx.pencil(); later(() => li.classList.remove("is-new"), 400); return li;
  };
  api.erase = (li) => { if (!li) return; li.classList.add("is-erasing"); LL.sfx.erase(); later(() => li.remove(), 300); };
  api.pencilled = () => [...list.querySelectorAll(".ll-st-pencil:not(.is-ink):not(.is-erasing):not(.is-struck)")];
  api.ink = () => { const rows = api.pencilled(), step = rows.length > 1 ? Math.min(40, 300 / (rows.length - 1)) : 0;
    rows.forEach((li, i) => later(() => { li.classList.add("is-ink"); li.setAttribute("aria-label", li.getAttribute("aria-label").replace(/^Pencil: /, "")); if (i % 2 === 0) LL.play("tick", .5); }, i * step)); return rows.length; };
  api.strike = (li, reason) => { if (!li) return; li.classList.add("is-struck"); li.querySelector(".ll-st-pencil__why").textContent = reason || ""; LL.play("denied"); };
  return api;
};

if (window.Kit) window.Kit.stamps = LL;
})();

/* =====================================================================
   F10. DICE, TOKENS & BOARD SELECTION · window.LLBoard (LL.board) · from components/board-selection.html
   ===================================================================== */
(() => {
"use strict";
const LB = window.LLBoard = window.LLBoard || {};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t, rnd = (a, b) => a + Math.random() * (b - a);
const mqRM = matchMedia("(prefers-reduced-motion: reduce)");
LB.reduced = () => mqRM.matches || document.documentElement.classList.contains("ll-rm");
const now = () => performance.now();

/* ---------------- 1. board data (kit order) ---------------- */
LB.WARDS = [
  {n:"The Docks",c:"#5d6b74",price:60},{n:"Tannery Hill",c:"#8a5a3c",price:100},{n:"Old Market",c:"#6b7a3c",price:140},{n:"Foundry Quarter",c:"#4a4a52",price:180},
  {n:"Canal District",c:"#3c6b6b",price:220},{n:"University Heights",c:"#5a4a7a",price:260},{n:"Embassy Row",c:"#7a3c4a",price:300},{n:"Crown Heights",c:"#9a7a2c",price:350}];
LB.LEVELS = ["Lot","Terrace","Tenement","Block","Tower"];
LB.ROMAN = ["I","II","III","IV","V","VI","VII","VIII"];
LB.SQUARES = [
 "Customs House|corner:anchor","Wharf Row|0","Gazette|gazette","Chandler's Lane|0","Assessor's Office|tax","Harbour Tramway|tram","Tanner's Yard|1","Ministry Memo|memo","Hide Street|1","Lime Kiln Road|1",
 "Debtors' Gaol|corner:gaol","Corn Exchange|2","Waterworks|water","Fishmonger's Row|2","Guildhall Lane|2","Market Tramway|tram","Bellows Street|3","Gazette|gazette","Anvil Row|3","Smelter's Way|3",
 "The Bourse|corner:column","Lock Street|4","Ministry Memo|memo","Barge Walk|4","Gas & Light Co.|gas","Canal Tramway|tram","Scholar's Gate|5","Observatory Rise|5","Telephone Exchange|phone","Lyceum Crescent|5",
 "Court of Chancery|corner:gavel","Consulate Square|6","Legation Walk|6","Gazette|gazette","Ambassador's Mile|6","Heights Tramway|tram","Ministry Memo|memo","Crown Terrace|7","Luxury Levy|levy","Sovereign Parade|7"
].map((s, i) => { const [name, k] = s.split("|"); const ward = /^\d$/.test(k) ? +k : -1;
  return {i, name, ward, corner: k.startsWith("corner"), kind: ward >= 0 ? "lot" : k.replace("corner:", "")}; });
LB.INKS = {
  red:{n:"Stamp Red",c:"#a3271f",tok:"ship"}, blue:{n:"Carbon Blue",c:"#2a3f6b",tok:"quill"}, green:{n:"Bottle Green",c:"#2f4f3a",tok:"key"},
  brass:{n:"Brass",c:"#c09a3c",tok:"crown"}, claret:{n:"Claret",c:"#7a3c4a",tok:"bell"}, teal:{n:"Canal Teal",c:"#3c6b6b",tok:"anchor"},
  violet:{n:"Heights Violet",c:"#5a4a7a",tok:"lamp"}, black:{n:"Lamp Black",c:"#2b2a26",tok:"gull"}};
LB.ownable = i => LB.SQUARES[i].ward >= 0 || ["tram","water","gas","phone"].includes(LB.SQUARES[i].kind);
LB.priceOf = i => { const q = LB.SQUARES[i]; if (q.ward >= 0) return LB.WARDS[q.ward].price + (i % 5) * 4; return q.kind === "tram" ? 200 : 150; };
LB.fl = n => (n < 0 ? "−" : "") + "ƒ" + Math.abs(Math.round(n)).toLocaleString("en-GB");

/* ---------------- 2. sound: synthesised, material-true, throttled (§3) ---------------- */
const AU = LB.audio = {c:null, muted:false};
let DEST = null, startsWin = [];
const lastV = {};
AU.start = () => {
  if (AU.c) { if (AU.c.state === "suspended") AU.c.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
  let c; try { c = LL.audio.context(); } catch (e) { return; }
  AU.c = c; AU.master = c.createGain(); AU.master.gain.value = AU.muted ? 0 : .8;
  AU.comp = c.createDynamicsCompressor(); AU.comp.threshold.value = -20; AU.comp.ratio.value = 4;
  AU.master.connect(AU.comp).connect(c.destination);
  AU.sfx = c.createGain(); AU.sfx.connect(AU.master);
  /* the next-room bus: lowpass 1.5 kHz, −9 dB, 30 ms late, 40 ms room at 15% wet */
  AU.room = c.createBiquadFilter(); AU.room.type = "lowpass"; AU.room.frequency.value = 1500;
  const dl = c.createDelay(.2); dl.delayTime.value = .03; const rg = c.createGain(); rg.gain.value = .355;
  const cv = c.createConvolver(), len = Math.floor(c.sampleRate * .04), ir = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.2); }
  cv.buffer = ir; const wet = c.createGain(); wet.gain.value = .15;
  AU.room.connect(dl).connect(rg).connect(AU.master); rg.connect(cv); cv.connect(wet).connect(AU.master);
  const nl = c.sampleRate * 2, b = c.createBuffer(1, nl, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < nl; i++) d[i] = Math.random() * 2 - 1; AU.noise = b;
};
AU.setMuted = m => { AU.muted = !!m; if (AU.master) AU.master.gain.setTargetAtTime(AU.muted ? 0 : .8, AU.c.currentTime, .02); };
const ok = (name, gap = 35) => {
  if (!AU.c || AU.muted) return false; const t = now();
  if (name && t - (lastV[name] || 0) < gap) return false;
  startsWin = startsWin.filter(x => t - x < 100); if (startsWin.length >= 3 && name !== "stamp" && name !== "bell") return false;
  startsWin.push(t); if (name) lastV[name] = t; return true; };
const out = () => DEST || AU.sfx;
function env(g, t, a, peak, d) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(.0001, t + a + d); }
function nz(t, dur, type, freq, q, peak, a = .002) { const c = AU.c, s = c.createBufferSource(); s.buffer = AU.noise; s.playbackRate.value = rnd(.85, 1.15);
  const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; const g = c.createGain(); env(g, t, a, peak, dur);
  s.connect(f).connect(g).connect(out()); s.start(t, Math.random() * 1.5); s.stop(t + a + dur + .05); return f; }
function tn(t, type, f0, f1, dur, peak, a = .003) { const c = AU.c, o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = c.createGain(); env(g, t, a, peak, dur); o.connect(g).connect(out()); o.start(t); o.stop(t + a + dur + .06); return o; }
const V = () => rnd(.84, 1.19), P = () => rnd(.96, 1.04);   /* ±1.5 dB, ±4% on every hit */
const T0 = (d = .003) => AU.c.currentTime + d;
const sfx = LB.sfx = {
  click(v = 1){ if(!ok("click"))return; const t=T0(), g=V()*v; nz(t,.016,"bandpass",3600*P(),2.2,.2*g); tn(t,"triangle",2400*P(),0,.035,.04*g); },
  tick(v = 1){ if(!ok("tick",30))return; const t=T0(.002), g=V()*v; nz(t,.011,"bandpass",rnd(2500,4100),3,.14*g); tn(t,"square",rnd(170,230),0,.01,.016*g); },
  paper(v = 1){ if(!ok("paper",60))return; const t0=T0(.004), n=4+Math.floor(Math.random()*3); for(let i=0;i<n;i++){ const t=t0+i*rnd(.02,.045); nz(t,rnd(.03,.06),"bandpass",rnd(2200,5200),rnd(.6,1.4),rnd(.06,.13)*v); } },
  dial(v = 1){ if(!ok("dial",40))return; const t=T0(.002); nz(t,.012,"bandpass",4200*P(),3,.18*v*V()); tn(t,"sine",1800*P(),0,.02,.04*v); },
  clunk(){ if(!ok("clunk"))return; const t=T0(), p=P(); tn(t,"sine",200*p,62,.16,.62*V()); nz(t,.06,"lowpass",1300,.8,.45); tn(t+.012,"triangle",880*p,0,.2,.05); tn(t+.012,"sine",1330*p,0,.14,.03); },
  chock(){ if(!ok("chock"))return; const t=T0(), p=P(); nz(t,.008,"bandpass",2500*p,5,.5*V()); tn(t,"sine",140*p,90,.04,.55); tn(t+.004,"triangle",620*p,0,.05,.05); },
  seat(){ if(!ok("seat"))return; const t=T0(); tn(t,"sine",300*P(),0,.015,.2); nz(t,.01,"lowpass",900,.7,.25); },
  /* ivory dice knocking inside a leather cup: muffled, irregular */
  rattle(v = 1){ if(!ok("rattle",45))return; const t0=T0(.002), n=2+Math.floor(Math.random()*3); for(let k=0;k<n;k++){ const t=t0+k*rnd(.018,.05); nz(t,.022,"bandpass",rnd(1300,2400),4,.2*v*V()); tn(t,"sine",rnd(180,260),0,.03,.05*v); } },
  /* one die landing on green felt: soft thump, a little ivory click on top; i = impact 0..1 */
  clack(i = 1){ if(!ok(null))return; const t=T0(.001), p=P(); tn(t,"sine",rnd(150,190)*p,70,.07,.35*i); nz(t,.03,"lowpass",1700,.8,.3*i); nz(t,.008,"bandpass",rnd(2600,3400),3,.12*i); },
  bell(v = .1){ if(!ok("bell",80))return; const t=T0(.005), p=P(); [[1,1.8],[2.76,.9],[5.4,.4]].forEach(([m,d],i)=>tn(t,"sine",1180*m*p,0,d,v/(i+1))); },
  stamp(v = 1){ if(!ok("stamp",60))return; const t=T0(.005), p=rnd(.92,1.08); tn(t,"sine",150*p,40,.24,.95*v); nz(t,.08,"lowpass",900*p,.7,.75*v); nz(t+.003,.03,"bandpass",2600*p,1.4,.28*v); },
  kiss(){ if(!ok("kiss"))return; const t=T0(); nz(t,.025,"lowpass",400,.7,.3,.008); },
  lever(){ if(!ok("lever"))return; const t=T0(); nz(t,.014,"bandpass",3000,2,.22); nz(t+.07,.02,"bandpass",2200,2,.28); tn(t+.07,"sine",240*P(),90,.09,.32); },
  denied(){ if(!ok("denied",120))return; const t=T0(); [0,.07,.13].forEach(d=>{ nz(t+d,.02,"bandpass",1400,3,.16); tn(t+d,"square",110,0,.03,.03); }); },
  slide(v = 1, down = false){ if(!ok("slide",60))return; const t=T0(.003), f=nz(t,.24,"bandpass",600,.9,.11*v); f.frequency.setValueAtTime(down?2000:500,t); f.frequency.exponentialRampToValueAtTime(down?450:2100,t+.22); },
  pencil(){ if(!ok("pencil",50))return; const t=T0(); const f=nz(t,.04,"bandpass",3500,2,.09); f.frequency.setValueAtTime(4000,t); f.frequency.exponentialRampToValueAtTime(3000,t+.04); },
  knock(){ if(!ok("knock",80))return; const t=T0(); tn(t,"triangle",180,0,.05,.06); nz(t,.02,"lowpass",600,.7,.06); },
  /* the camera gliding: a soft air sweep, quiet (navigation class, −18 dB) */
  fly(){ if(!ok("fly",200))return; const t=T0(.004), f=nz(t,.38,"bandpass",420,.7,.05,.06); f.frequency.setValueAtTime(380,t); f.frequency.exponentialRampToValueAtTime(1300,t+.36); },
  coins(n = 3){ if(!ok("coins",80))return; const t0=T0(.004); for(let i=0;i<n;i++){ const t=t0+i*rnd(.045,.09), f=rnd(2600,4300); tn(t,"sine",f,0,rnd(.14,.24),.05); tn(t,"sine",f*2.76,0,.09,.02); } },
  room(fn){ const prev = DEST; DEST = AU.room || null; try { fn(); } finally { DEST = prev; } }
};
const first = () => { AU.start(); removeEventListener("pointerdown", first, true); removeEventListener("keydown", first, true); };
addEventListener("pointerdown", first, true); addEventListener("keydown", first, true);

/* ---------------- 3. the press cycle for brass (§2.3, §16) ---------------- */
LB.press = (el, {onCommit, down = () => sfx.clunk()} = {}) => {
  let armed = false;
  const blocked = () => el.getAttribute("aria-disabled") === "true" || el.dataset.guard === "1";
  const refuse = () => { sfx.denied(); el.classList.remove("ll-refuse"); void el.offsetWidth; el.classList.add("ll-refuse"); el.dispatchEvent(new CustomEvent("ll-refused", {bubbles:true})); };
  const dn = () => { if (blocked()) { refuse(); return; } armed = true; el.classList.remove("is-up"); el.classList.add("is-down"); down(); };
  const up = commit => { if (!armed) return; armed = false; el.classList.remove("is-down"); el.classList.add("is-up"); setTimeout(() => el.classList.remove("is-up"), 200); if (commit) onCommit && onCommit(); };
  el.addEventListener("pointerdown", e => { if (e.button !== 0) return; try { el.setPointerCapture(e.pointerId); } catch (_) {} dn(); });
  el.addEventListener("pointerup", e => { const r = el.getBoundingClientRect(); up(e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom); });
  el.addEventListener("pointercancel", () => up(false));
  el.addEventListener("keydown", e => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); e.stopPropagation(); dn(); if (e.key === "Enter") up(true); } else if (e.key === "Escape" && armed) { up(false); } });
  el.addEventListener("keyup", e => { if (e.key === " ") { e.preventDefault(); up(true); } });
  el.addEventListener("click", e => e.preventDefault());
  el.addEventListener("ll-refuse", refuse);
};
LB.guard = (el, ms = 350) => { el.dataset.guard = "1"; setTimeout(() => { delete el.dataset.guard; }, ms); };

/* ---------------- 4. textures: paper grain, felt nap, patchy ink ---------------- */
LB.textures = () => {
  const R = document.documentElement.style;
  const mk = (w, h, fn) => { try { const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d"); const im = g.createImageData(w, h); fn(im.data, w, h); g.putImageData(im, 0, 0); return `url(${c.toDataURL()})`; } catch (e) { return "none"; } };
  let seed = 41937; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  if (!getComputedStyle(document.documentElement).getPropertyValue("--grain").trim().startsWith("url"))
    R.setProperty("--grain", mk(220, 220, d => { for (let i = 0; i < d.length; i += 4) { const v = r(), fib = r() < .012 ? 1 : 0; d[i] = 110; d[i+1] = 86; d[i+2] = 50; d[i+3] = Math.floor(v * v * 20) + fib * 38; } }));
  R.setProperty("--ll-felt", mk(160, 160, (d, w) => { for (let i = 0; i < d.length; i += 4) { const p = i / 4, x = p % w, y = (p / w) | 0; const v = r(); const streak = Math.sin((x * .7 + y * .2)) * .5 + .5;
    const light = v > .5; d[i] = light ? 180 : 0; d[i+1] = light ? 230 : 10; d[i+2] = light ? 190 : 5; d[i+3] = Math.floor((light ? v - .5 : .5 - v) * 34 + streak * 6); } }));
  R.setProperty("--ll-ink-mask", mk(120, 60, (d, w) => { for (let i = 0; i < d.length; i += 4) { const p = i / 4, x = p % w, y = (p / w) | 0; const n = Math.sin(x * .37 + Math.sin(y * .5) * 2) * Math.cos(y * .41 + x * .05) * .5 + .5;
    d[i] = d[i+1] = d[i+2] = 0; d[i+3] = r() < .06 ? 70 : Math.floor(175 + n * 80); } }));
};

/* ---------------- 5. dice (§10.4) ---------------- */
const PIPS = {1:[5],2:[3,7],3:[3,5,7],4:[1,3,7,9],5:[1,3,5,7,9],6:[1,3,4,6,7,9]};
const FACE_AT = {1:"translateZ(H)",6:"rotateY(180deg) translateZ(H)",3:"rotateY(90deg) translateZ(H)",4:"rotateY(-90deg) translateZ(H)",5:"rotateX(90deg) translateZ(H)",2:"rotateX(-90deg) translateZ(H)"};
const ORIENT = {1:[0,0],6:[0,180],3:[0,-90],4:[0,90],5:[-90,0],2:[90,0]};
const VIEW = "rotateX(-16deg) rotateY(14deg)";
LB.dice = {
  make(v = 1, {red = false, size = 60, cls = ""} = {}) {
    const el = document.createElement("div"); el.className = `ll-die${red ? " ll-die--red" : ""}${cls ? " " + cls : ""}`; el.style.setProperty("--d", size + "px");
    const H = size / 2 + "px"; let h = "";
    ["rotateX(90deg)","rotateY(90deg)",""].forEach(t => { h += `<span class="ll-die__c" style="transform:${t}"></span>`; });
    for (let f = 1; f <= 6; f++) h += `<span class="ll-die__f" data-v="${f}" style="transform:${FACE_AT[f].replace("H", H)}">${PIPS[f].map(p => `<i style="grid-area:${Math.ceil(p/3)}/${(p-1)%3+1}"></i>`).join("")}</span>`;
    el.innerHTML = h; el.dataset.v = v; LB.dice.show(el, v); el.setAttribute("aria-hidden", "true"); return el; },
  rot(v, rz = 0, extra = [0,0]) { const [rx, ry] = ORIENT[v]; return `rotateZ(${rz}deg) ${VIEW} rotateX(${rx + extra[0]}deg) rotateY(${ry + extra[1]}deg)`; },
  show(el, v, {rz = 0, x = null, y = null} = {}) { el.dataset.v = v;
    /* a static die is drawn flat (CSS shows only the face that is up), so it turns in the plane only and never depends on a 3D context */
    if (el.classList.contains("is-static")) { el.style.transform = (x == null ? "" : `translate(${x}px,${y}px) `) + `rotate(${rz}deg)`; return; }
    const tr = x == null ? "" : `translate3d(${x}px,${y}px,0) `; el.style.transform = tr + LB.dice.rot(v, rz); },
  /* throw two dice into a felt: they leave the cup at 30°, bounce 3 times (gaps ×0.6), spin and settle ≤ 900 ms */
  throw(felt, vals, {from = "right", size = 60, onLand, rival = false} = {}) {
    return new Promise(res => {
      felt.querySelectorAll(".ll-die,.ll-die__shadow").forEach(n => n.remove());
      const W = felt.clientWidth, H = felt.clientHeight, D = size;
      const ends = [[W * .36 - D * .7, H * .5 - D / 2 + rnd(-14, 14)], [W * .36 + D * .75, H * .5 - D / 2 + rnd(-18, 22)]];
      const dice = vals.map((v, k) => { const el = LB.dice.make(v, {red: k === 1, size: D}), sh = document.createElement("div"); sh.className = "ll-die__shadow"; sh.style.setProperty("--d", D + "px");
        felt.appendChild(sh); felt.appendChild(el);
        return {el, sh, v, x0: from === "right" ? W + 20 + k * 24 : -D - 20, y0: H * .72 - k * 22, x1: ends[k][0], y1: ends[k][1], rz1: rnd(-16, 16), rz0: rnd(-260, 260),
          ex: [360 * (2 + k) + rnd(-60, 60), 360 * (1 + k) + rnd(-80, 80)], hit: 0}; });
      const fire = (fn, ...a) => rival ? sfx.room(() => fn(...a)) : fn(...a);
      if (LB.reduced()) { dice.forEach(d => { LB.dice.show(d.el, d.v, {rz: d.rz1, x: d.x1, y: d.y1}); d.sh.style.transform = `translate(${d.x1 + 6}px,${d.y1 + D * .4}px) scale(1.05,.42)`; d.sh.style.opacity = .55; });
        fire(sfx.clack, 1); setTimeout(() => fire(sfx.clack, .8), 70); setTimeout(res, 160); onLand && onLand(); return; }
      const T = 860, s0 = .78 / (1 + .6 + .36), segs = [s0, s0 * .6, s0 * .36], hts = [52, 20, 7], z0 = 40;
      const easeOut = t => 1 - Math.pow(1 - t, 3), t0 = now();
      const zAt = u => { let a = 0; for (let i = 0; i < 3; i++) { const b = a + segs[i]; if (u < b) { const q = (u - a) / segs[i]; return {z: (i === 0 ? z0 * (1 - q) : 0) + 4 * hts[i] * q * (1 - q), seg: i}; } a = b; } return {z: 0, seg: 3}; };
      const step = () => { const u = clamp((now() - t0) / T, 0, 1), e = easeOut(u);
        dice.forEach((d, k) => { const uu = clamp(u * (1 + k * .04) - k * .02, 0, 1), ee = easeOut(uu), {z, seg} = zAt(uu);
          if (seg > d.hit) { d.hit = seg; fire(sfx.clack, [1, .7, .42][seg - 1] || .3); }
          const x = lerp(d.x0, d.x1, Math.min(1, ee * 1.02)), y = lerp(d.y0, d.y1, ee) - z * .55, spin = 1 - easeOut(Math.min(1, uu * 1.05));
          d.el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,${(z * .4).toFixed(1)}px) ` + LB.dice.rot(d.v, lerp(d.rz1, d.rz0, spin * spin), [d.ex[0] * spin, d.ex[1] * spin]);
          d.sh.style.transform = `translate(${(x + 6 + z * .5).toFixed(1)}px,${(lerp(d.y0, d.y1, ee) + D * .4).toFixed(1)}px) scale(${(1.05 + z / 70).toFixed(3)},${((1.05 + z / 70) * .42).toFixed(3)})`;
          d.sh.style.opacity = clamp(.6 - z / 110, .12, .6); });
        if (u < 1) requestAnimationFrame(step); else { dice.forEach(d => LB.dice.show(d.el, d.v, {rz: d.rz1, x: d.x1, y: d.y1})); onLand && onLand(); setTimeout(res, 60); } };
      requestAnimationFrame(step); });
  }
};

/* ---------------- 6. the cup ---------------- */
let cupN = 0;
LB.cup = {
  svg() { const n = ++cupN; return `<svg viewBox="0 0 60 66" aria-hidden="true">
    <defs><linearGradient id="llcL${n}" x1="0" x2="1"><stop offset="0" stop-color="#2c140c"/><stop offset=".22" stop-color="#6e3523"/><stop offset=".42" stop-color="#8a4a30"/><stop offset=".62" stop-color="#5e2b1e"/><stop offset="1" stop-color="#26100a"/></linearGradient>
      <linearGradient id="llcB${n}" x1="0" x2="1"><stop offset="0" stop-color="#7a5c22"/><stop offset=".3" stop-color="#f0d892"/><stop offset=".55" stop-color="#b38c38"/><stop offset="1" stop-color="#5e4416"/></linearGradient>
      <radialGradient id="llcM${n}" cx=".5" cy=".55" r=".6"><stop offset="0" stop-color="#0d0704"/><stop offset="1" stop-color="#3a1d10"/></radialGradient></defs>
    <path d="M11 13 L15.5 60 Q30 65 44.5 60 L49 13 Z" fill="url(#llcL${n})"/>
    <path d="M13 22 Q30 26 47 22 M14 49 Q30 53.5 46 49" fill="none" stroke="#d9b866" stroke-width=".8" opacity=".55"/>
    <path d="M13.4 24 Q30 28 46.6 24 M14.2 47 Q30 51.5 45.8 47" fill="none" stroke="#1a0b06" stroke-width=".7" opacity=".6"/>
    <path d="M22 16 L24.5 60.8" stroke="#1a0b06" stroke-width="1" opacity=".45"/><path d="M22.8 18 l1.6 .3 M23.2 23 l1.6 .3 M23.6 28 l1.6 .3 M24 33 l1.6 .3 M24.4 38 l1.6 .3 M24.8 43 l1.6 .3 M25.2 48 l1.6 .3 M25.6 53 l1.6 .3" stroke="#e7c98c" stroke-width=".8" opacity=".6"/>
    <path d="M17 18 Q19 40 21 59" stroke="rgba(255,220,180,.22)" stroke-width="2.4" fill="none"/>
    <path d="M15.6 58.5 Q30 63.5 44.4 58.5 L44.5 60 Q30 65 15.5 60Z" fill="#1a0b06" opacity=".6"/>
    <ellipse cx="30" cy="13" rx="20" ry="6" fill="url(#llcB${n})"/><ellipse cx="30" cy="13" rx="17.2" ry="4.6" fill="url(#llcM${n})"/>
    <path d="M10 13 Q30 21 50 13 L50 15.4 Q30 23.4 10 15.4Z" fill="url(#llcB${n})"/><path d="M10.5 14.6 Q30 22.2 49.5 14.6" fill="none" stroke="rgba(255,246,206,.7)" stroke-width=".6"/>
    <g class="ll-cup__dice"><rect x="20" y="8.6" width="8.4" height="5" rx="1.4" fill="#efe4c8" transform="rotate(-14 24 11)"/><rect x="30.5" y="8" width="8" height="5.4" rx="1.4" fill="#e4d6b2" transform="rotate(10 34 11)"/>
      <circle cx="23.6" cy="10.9" r=".9" fill="#1a120b"/><circle cx="33" cy="10.4" r=".8" fill="#7a1d17"/><circle cx="35.6" cy="11.6" r=".8" fill="#7a1d17"/></g></svg>`; },
  /* hold: the cup rattles while held, growing up to 1.5 s; returns stop() */
  hold(el, {rival = false} = {}) {
    if (!el) return () => {};
    el.classList.remove("is-tip", "is-empty"); let on = true; const t0 = now(); let nextS = 0;
    const loop = () => { if (!on) return; const t = now() - t0, amp = LB.reduced() ? 0 : lerp(4, 10, clamp(t / 1500, 0, 1));
      const a = Math.sin(t / 23) * amp + Math.sin(t / 9.7) * amp * .35, dx = Math.sin(t / 17) * amp * .25, dy = -Math.abs(Math.sin(t / 31)) * amp * .3;
      el.style.transition = "none"; el.style.transform = `translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px) rotate(${a.toFixed(2)}deg)`;
      if (t >= nextS) { const v = lerp(.5, 1, clamp(t / 1500, 0, 1)); rival ? sfx.room(() => sfx.rattle(v)) : sfx.rattle(v); nextS = t + rnd(90, 150); }
      requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    return () => { on = false; el.style.transition = ""; el.style.transform = ""; }; },
  tip(el) { if (!el) return; el.style.transform = ""; el.classList.add("is-tip"); setTimeout(() => el.classList.add("is-empty"), 90); setTimeout(() => el.classList.remove("is-tip"), 260); },
  reset(el) { if (el) el.classList.remove("is-tip", "is-empty"); }
};

/* ---------------- 7. the roll slip and the spike ---------------- */
let serial = 140;
LB.slip = {
  face(v, red = false) { const pos = {1:[[15,15]],2:[[9,9],[21,21]],3:[[9,9],[15,15],[21,21]],4:[[9,9],[21,9],[9,21],[21,21]],5:[[9,9],[21,9],[15,15],[9,21],[21,21]],6:[[9,8],[21,8],[9,15],[21,15],[9,22],[21,22]]}[v];
    return `<svg viewBox="0 0 30 30" aria-hidden="true"><rect x="1.5" y="1.5" width="27" height="27" rx="5" fill="#fbf6e6" stroke="#2b2a26" stroke-width="1.6"/>${pos.map(([x,y]) => `<circle cx="${x}" cy="${y}" r="${v === 1 ? 3.6 : 2.7}" fill="${red ? "#a3271f" : "#2b2a26"}"/>`).join("")}</svg>`; },
  make({a, b, turn = 1, who = "You", ink = "red", rival = false, serial: sn} = {}) {
    const el = document.createElement("div"), dbl = a === b, n = sn || ++serial;
    el.className = `ll-bs-slip${dbl ? " ll-bs-slip--doubles" : ""}${rival ? " ll-bs-slip--rival" : ""}`; el.dataset.ink = ink;
    el.style.setProperty("--r", (rnd(-3.5, 1.5)).toFixed(1) + "deg"); el.style.setProperty("--sr", (rnd(-7, -2)).toFixed(1) + "deg");
    el.style.setProperty("--slip-stripe", LB.INKS[ink] ? LB.INKS[ink].c : "transparent");
    el.setAttribute("role", "img"); el.setAttribute("aria-label", `${who === "You" ? "Your" : who + "'s"} roll, turn ${turn}: ${a} and ${b}, ${a + b}${dbl ? ", doubles: roll again" : ""}`);
    el.innerHTML = `<div class="ll-bs-slip__paper"><div class="ll-bs-slip__stub"><b>№ ${String(n).padStart(4, "0")}</b></div><div class="ll-bs-slip__main"><span class="ll-bs-slip__k">Turn ${turn} · ${who === "You" ? "your roll" : who + " rolls"}</span>
      <span class="ll-bs-slip__dice">${LB.slip.face(a)}<span>+</span>${LB.slip.face(b, true)}</span><span class="ll-bs-slip__stamp">Rolled <b>${a + b}</b></span></div></div>${dbl ? `<span class="ll-bs-slip__seal" aria-hidden="true">${LB.slip.seal()}</span>` : ""}`;
    return el; },
  /* the round DOUBLES seal: double rim, a star band, the word across the middle, ROLL AGAIN on the lower arc */
  seal() { const n = ++serial; return `<svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="47" fill="rgba(247,242,226,.42)" stroke="currentColor" stroke-width="4"/>
    <circle cx="50" cy="50" r="40.5" fill="none" stroke="currentColor" stroke-width="1.6"/><defs><path id="llsa${n}" d="M17 50 A33 33 0 0 0 83 50"/><path id="llst${n}" d="M19.5 46 A30.5 30.5 0 0 1 80.5 46"/></defs>
    <path d="M14 42.5 H86 M14 57.5 H86" stroke="currentColor" stroke-width="1.4"/><path d="M10.5 50 l3 -2.2 v4.4z M89.5 50 l-3 -2.2 v4.4z" fill="currentColor"/>
    <text class="big" x="50" y="55.8" text-anchor="middle" textLength="70" lengthAdjust="spacingAndGlyphs">DOUBLES</text>
    <text font-size="11.5" letter-spacing="1.6"><textPath href="#llsa${n}" startOffset="50%" text-anchor="middle">roll again</textPath></text>
    <text font-size="9" letter-spacing="2.2"><textPath href="#llst${n}" startOffset="50%" text-anchor="middle">★ × 2 ★</textPath></text></svg>`; },
  /* impale a slip on the spike: newest on top, older ones lower on the pin; keeps five */
  spike(spikeEl, slip) {
    const host = spikeEl.querySelector(".ll-spike__slips"); if (!host) return;
    const from = slip.getBoundingClientRect(); host.appendChild(slip); slip.classList.remove("is-arrive");
    const list = [...host.children]; while (list.length > 5) list.shift().remove();
    [...host.children].forEach((s, i, arr) => { const k = arr.length - 1 - i; s.style.zIndex = 10 + i; s.style.transition = "transform 320ms var(--e-std)";
      s.style.transform = `translate(-50%, ${-i * 26 - 6}px) rotate(${(s.dataset.tilt = s.dataset.tilt || rnd(-14, 14).toFixed(1))}deg) scale(.5)`; });
    if (!LB.reduced() && from.width) { const to = slip.getBoundingClientRect(); const dx = from.left + from.width / 2 - (to.left + to.width / 2), dy = from.top + from.height / 2 - (to.top + to.height / 2);
      const k = parseFloat(getComputedStyle(document.getElementById("stage") || document.body).transform.split(",")[0].replace("matrix(", "")) || 1;
      slip.animate([{translate: `${dx / k}px ${dy / k}px`, scale: 1.6}, {translate: "0 0", scale: 1}], {duration: 320, easing: "cubic-bezier(.4,0,1,1)"}); }
    sfx.paper(.8); }
};

/* ---------------- 8. tokens (§10.5): eight silhouettes, one source for vector and pixel art ---------------- */
const SH = {
  ship:"M4.5 19.5 H27.5 L23.8 25.5 H8.2Z M15.1 4 H16.9 V19.5 H15.1Z M17.8 6.2 Q25 11 23.6 18 H17.8Z M14.2 8 Q8.6 12.4 9.4 18 H14.2Z M16.9 4 L21.8 5.3 L16.9 6.6Z",
  quill:"M24.5 3 C15 5.5 10.5 13 10 21.5 L12 22 C13.5 15 17.5 9 24.5 3Z M24.5 3 C26.5 10 21 17.5 12.4 21.6 C15 15.5 18.5 9.2 24.5 3Z M10 21.5 L8.4 26.5 L12 22Z",
  key:"M16 2.5 A6 6 0 1 1 15.99 2.5Z M16 5.6 A2.9 2.9 0 1 0 16.01 5.6Z M14.7 13.6 H17.3 V25.5 H14.7Z M17.3 18.5 H22 V21 H17.3Z M17.3 22.6 H21 V25 H17.3Z",
  crown:"M6.5 20 L5 8.5 L11 14 L16 5 L21 14 L27 8.5 L25.5 20Z M6.5 21.2 H25.5 V25 H6.5Z",
  bell:"M16 3 C17.3 3 18 3.8 18 5 V6.6 C22.6 7.8 23.6 12 23.6 16.4 L26.4 21 H5.6 L8.4 16.4 C8.4 12 9.4 7.8 14 6.6 V5 C14 3.8 14.7 3 16 3Z M13.4 22 H18.6 A2.6 2.6 0 0 1 13.4 22Z",
  anchor:"M16 2.6 A2.9 2.9 0 1 1 15.99 2.6Z M16 4.4 A1.1 1.1 0 1 0 16.01 4.4Z M14.9 8.2 H17.1 V22 Q22 21.4 23.4 16.6 L21.2 16.6 L25 12.6 L26.6 17.8 L25 17 Q23.4 24.6 16 25.4 Q8.6 24.6 7 17 L5.4 17.8 L7 12.6 L10.8 16.6 L8.6 16.6 Q10 21.4 14.9 22Z M11.2 9.4 H20.8 V11.6 H11.2Z",
  lamp:"M11.5 9.5 H20.5 L22.5 12.5 V21 L20.5 23.5 H11.5 L9.5 21 V12.5Z M10.8 9 L16 4 L21.2 9Z M14.6 2 H17.4 V4.2 H14.6Z M12 24 H20 V26 H12Z",
  gull:"M2.5 12.5 Q9 6.5 14.6 13.2 L16 15 L17.4 13.2 Q23 6.5 29.5 12.5 Q23 10.6 18.6 16.4 L16 20 L13.4 16.4 Q9 10.6 2.5 12.5Z"
};
LB.token = {
  KINDS: Object.keys(SH),
  shape: k => SH[k],
  defs() { if (document.getElementById("ll-tok-defs")) return; const d = document.createElement("div");
    const pat = {red:`<path d="M-2 2 L2 -2 M0 6 L6 0 M4 8 L8 4" stroke="#f1e8d0" stroke-width="1.3"/>`, blue:`<circle cx="2" cy="2" r="1.1" fill="#f1e8d0"/><circle cx="6" cy="6" r="1.1" fill="#f1e8d0"/>`,
      green:`<path d="M0 0 L8 8 M8 0 L0 8" stroke="#f1e8d0" stroke-width=".9"/>`, brass:`<path d="M0 6 L4 2 L8 6" stroke="#2a1c0a" stroke-width="1.2" fill="none"/>`,
      claret:`<path d="M4 0 L8 4 L4 8 L0 4Z" fill="#f1e8d0" opacity=".7"/>`, teal:`<path d="M0 5 Q2 3 4 5 T8 5" stroke="#f1e8d0" stroke-width="1" fill="none"/>`,
      violet:`<rect width="4" height="4" fill="#f1e8d0" opacity=".6"/><rect x="4" y="4" width="4" height="4" fill="#f1e8d0" opacity=".6"/>`, black:``};
    d.innerHTML = `<svg id="ll-tok-defs" width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${Object.entries(LB.INKS).map(([id, k]) =>
      `<pattern id="llp-${id}" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="${k.c}"/>${pat[id]}</pattern>`).join("")}
      <linearGradient id="llp-sheen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".38"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".22"/></linearGradient></defs></svg>`;
    document.body.appendChild(d.firstChild); },
  /* the standing piece (vector): base in the pattern, silhouette in ink with an ivory and a dark edge */
  svg(ink, {disc = false, you = false} = {}) { LB.token.defs(); const k = LB.INKS[ink] || LB.INKS.black, s = SH[k.tok];
    if (disc) return `<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14.5" fill="${you ? "#e8cd83" : "#1a1816"}"/><circle cx="16" cy="16" r="12.6" fill="url(#llp-${ink})"/><circle cx="16" cy="16" r="9.6" fill="${k.c}"/>
      <g transform="translate(16 16.4) scale(.6) translate(-16 -15)"><path d="${s}" fill="#f6eedb" fill-rule="evenodd"/></g><circle cx="16" cy="16" r="12.6" fill="url(#llp-sheen)" opacity=".7"/>${you ? `<circle cx="16" cy="16" r="14.5" fill="none" stroke="#7a5c22" stroke-width="1"/>` : ""}</svg>`;
    return `<svg viewBox="0 0 32 32" aria-hidden="true"><ellipse cx="16" cy="28.4" rx="10.5" ry="3.4" fill="#1a1816"/><ellipse cx="16" cy="27.8" rx="9.4" ry="2.7" fill="url(#llp-${ink})"/>
      <path d="${s}" fill="none" stroke="#1a1816" stroke-width="4.4" stroke-linejoin="round" fill-rule="evenodd"/><path d="${s}" fill="none" stroke="#f1e8d0" stroke-width="2.2" stroke-linejoin="round" fill-rule="evenodd"/>
      <path d="${s}" fill="${k.c}" fill-rule="evenodd"/><path d="${s}" fill="url(#llp-sheen)" fill-rule="evenodd"/></svg>`; },
  /* the pixel piece: the same silhouette rasterised to 14 px, outlined, lit from the upper left */
  _sp: {},
  sprite(ink) { if (LB.token._sp[ink]) return LB.token._sp[ink]; const k = LB.INKS[ink] || LB.INKS.black;
    const S = 15, c = document.createElement("canvas"); c.width = S; c.height = S; const g = c.getContext("2d");
    g.save(); g.scale(S / 32, S / 32); g.fill(new Path2D(SH[k.tok]), "evenodd"); g.restore();
    const a = g.getImageData(0, 0, S, S).data, on = (x, y) => x >= 0 && y >= 0 && x < S && y < S && a[(y * S + x) * 4 + 3] > 100;
    const W = S + 2, Ht = S + 6, o = document.createElement("canvas"); o.width = W; o.height = Ht; const q = o.getContext("2d");
    const hex = (h, f) => { const n = parseInt(h.slice(1), 16); let r = n >> 16, gg = n >> 8 & 255, b = n & 255; return `rgb(${clamp(r * f, 0, 255) | 0},${clamp(gg * f, 0, 255) | 0},${clamp(b * f, 0, 255) | 0})`; };
    const lo = hex(k.c, .66), mid = k.c, hi = hex(k.c, 1.45);
    // base: a 9 x 3 pixel puck in the pattern
    for (let x = 3; x < W - 3; x++) for (let y = Ht - 4; y < Ht - 1; y++) { const edge = (y === Ht - 4 && (x < 5 || x > W - 6)) || (y === Ht - 2 && (x < 4 || x > W - 5));
      q.fillStyle = (y === Ht - 2) ? "#1a1816" : ((x + y) % 3 === 0 ? "#f1e8d0" : mid); if (!edge) q.fillRect(x, y, 1, 1); }
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { if (!on(x, y)) { if (on(x - 1, y) || on(x + 1, y) || on(x, y - 1) || on(x, y + 1)) { q.fillStyle = "#1d1c18"; q.fillRect(x + 1, y + 1, 1, 1); } continue; }
      q.fillStyle = (!on(x - 1, y) || !on(x, y - 1)) ? hi : (!on(x + 1, y) || !on(x, y + 1) || x > S * .62) ? lo : mid; q.fillRect(x + 1, y + 1, 1, 1); }
    // outline the outer rim of the outline too where it touches nothing (keeps it crisp on any ground)
    LB.token._sp[ink] = o; return o; }
};

/* ---------------- 9. glyphs for special squares (engraved line art, 24 px) ---------------- */
const GL = {
  anchor:`<path d="M12 4 V19 M7 8 H17 M5 14 Q6 20 12 20 Q18 20 19 14" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="4" r="2" fill="none" stroke="currentColor" stroke-width="1.6"/>`,
  gazette:`<rect x="4" y="5" width="16" height="14" rx="1" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M7 9 H17 M7 12 H17 M7 15 H13" stroke="currentColor" stroke-width="1.4"/>`,
  tax:`<path d="M12 4 V19 M6 19 H18 M5 8 H19" stroke="currentColor" stroke-width="1.8" fill="none"/><path d="M5 8 L3 13 H8Z M19 8 L16 13 H21Z" fill="currentColor"/>`,
  tram:`<rect x="5" y="6" width="14" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5 11 H19 M9 17 L7 20 M15 17 L17 20 M12 6 L12 3 M9 3 H15" stroke="currentColor" stroke-width="1.6"/>`,
  memo:`<rect x="4" y="6" width="16" height="12" rx="1" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M4 7 L12 13 L20 7" fill="none" stroke="currentColor" stroke-width="1.6"/>`,
  gaol:`<rect x="4" y="4" width="16" height="16" rx="1" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 4 V20 M12 4 V20 M16 4 V20" stroke="currentColor" stroke-width="1.6"/>`,
  water:`<path d="M12 3 Q18 11 18 14 A6 6 0 0 1 6 14 Q6 11 12 3Z" fill="none" stroke="currentColor" stroke-width="1.8"/>`,
  column:`<path d="M3 9 L12 4 L21 9Z" fill="currentColor"/><path d="M6 10 V18 M10 10 V18 M14 10 V18 M18 10 V18 M3 20 H21" stroke="currentColor" stroke-width="1.8"/>`,
  gas:`<path d="M12 3 Q17 9 16 14 Q15 19 12 20 Q8 19 8 14 Q8 11 11 9 Q10 13 12 14 Q14 10 12 3Z" fill="none" stroke="currentColor" stroke-width="1.7"/>`,
  phone:`<path d="M7 4 Q4 7 6 11 Q9 17 15 19 Q18 20 20 17 L17 14 L14 16 Q10 14 8 10 L10 7Z" fill="none" stroke="currentColor" stroke-width="1.7"/>`,
  gavel:`<path d="M5 19 H15 M14 4 L20 10 M11 7 L17 13 M12.5 8.5 L5 16" stroke="currentColor" stroke-width="2" fill="none"/>`,
  levy:`<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M14 7 Q11 6 10.5 9 L9.5 17 Q9 19 7.5 18 M8 12 H14" stroke="currentColor" stroke-width="1.5" fill="none"/>`,
  strike:`<path d="M12 3 V21" stroke="currentColor" stroke-width="2.4"/><rect x="5" y="4" width="14" height="8" fill="currentColor"/>`,
  crane:`<path d="M6 21 V5 H20 M6 5 L10 9 M16 5 V12" stroke="currentColor" stroke-width="2.2" fill="none"/>`
};
LB.glyph = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${GL[k] || ""}</svg>`;

/* ---------------- 10. the Route Ribbon ---------------- */
LB.ribbon = {
  build(host, opt = {}) {
    const S = LB.SQUARES, st = {owners: opt.owners || {}, levels: opt.levels || {}, extra: {}, toks: opt.tokens || [], you: opt.you || "red", sel: -1, focus: 0, hl: -1, prev: null};
    const wrap = document.createElement("div"); wrap.className = "ll-ribbon"; wrap.style.setProperty("--you-c", LB.INKS[st.you].c);
    wrap.innerHTML = `<i class="ll-mscrew" style="left:-2px"></i><i class="ll-mscrew" style="right:-2px"></i><div class="ll-ribbon__face"><div class="ll-ribbon__rail"></div>
      <svg class="ll-ribbon__ink" aria-hidden="true"></svg><div class="ll-ribbon__toks"></div><div class="ll-ribbon__row" role="listbox" aria-label="${opt.label || "Route Ribbon: the forty squares in order"}" aria-orientation="horizontal"></div></div>`;
    const row = wrap.querySelector(".ll-ribbon__row"), ink = wrap.querySelector(".ll-ribbon__ink"), toks = wrap.querySelector(".ll-ribbon__toks");
    row.innerHTML = S.map(q => { const lot = q.ward >= 0;
      return `<button type="button" role="option" class="ll-tile${q.corner ? " is-corner" : ""}${!lot && !q.corner ? " is-special" : ""}" ${lot ? `data-ward="${q.ward}"` : ""} data-sq="${q.i}" id="${opt.idp || "rt"}-${q.i}" tabindex="-1" aria-selected="false">
        <span class="ll-tile__sel"></span><span class="ll-tile__here"></span><span class="ll-tile__t">${lot || q.corner ? `<span class="ll-tile__band"></span>` : `<span class="ll-tile__band"></span>`}<span class="ll-tile__no">${q.i}</span>
        ${lot ? `<span class="ll-tile__flag"></span><span class="ll-tile__pips"><i></i><i></i><i></i><i></i></span>` : `<span class="ll-tile__glyph">${LB.glyph(q.kind)}</span>`}
        <span class="ll-tile__m" aria-hidden="true">M</span></span><span class="ll-tile__notch"></span><span class="ll-tile__mark"></span><span class="ll-tile__chip" aria-hidden="true"><i>FLOOR</i></span>
        <svg class="ll-tile__ring" viewBox="0 0 34 26" aria-hidden="true"><path d="M7 5 C14 0 29 2 31 11 C33 20 19 25 9 22 C1 19 1 9 9 4.5 L12 3"/></svg></button>`; }).join("");
    host.appendChild(wrap);
    const tiles = [...row.children]; tiles[0].tabIndex = 0;
    const api = {el: wrap, row, tiles, state: st};
    const cx = i => tiles[i].offsetLeft + tiles[i].offsetWidth / 2;
    const label = i => { const q = S[i], o = st.owners[i], e = st.extra[i] || {}, lv = st.levels[i] || 0; let s = `${i}, ${q.name}`;
      if (q.ward >= 0) s += `, ${LB.WARDS[q.ward].n}`; if (LB.ownable(i)) s += o ? `, owned by ${o === st.you ? "you" : LB.INKS[o].n}` : ", unowned";
      if (o && q.ward >= 0) s += `, ${LB.LEVELS[lv]}`; if (e.mortgaged) s += ", mortgaged"; if (e.building) s += ", under construction"; if (e.event) s += `, event: ${e.event}`;
      if (e.floor) s += ", the Bourse floor: no commission"; if (e.landed) s += ", landed this turn";
      const here = st.toks.filter(t => t.sq === i).map(t => t.ink === st.you ? "you" : LB.INKS[t.ink].n); if (here.length) s += `, here: ${here.join(", ")}`; return s; };
    api.label = label;
    api.set = (i, o = {}) => { const t = tiles[i]; if ("ink" in o) { if (o.ink) { st.owners[i] = o.ink; t.dataset.ink = o.ink; } else { delete st.owners[i]; delete t.dataset.ink; } }
      if ("level" in o) st.levels[i] = o.level; const e = st.extra[i] = Object.assign(st.extra[i] || {}, o);
      t.classList.toggle("is-mortgaged", !!e.mortgaged); t.classList.toggle("is-building", !!e.building); t.classList.toggle("is-event", !!e.event); t.classList.toggle("is-floor", !!e.floor); t.classList.toggle("is-landed", !!e.landed);
      const m = t.querySelector(".ll-tile__mark"); if (e.event) m.innerHTML = LB.glyph(e.event === "building" ? "crane" : "strike").replace("<svg", `<svg style="color:#fff6ea"`);
      const lv = st.levels[i] || 0; t.querySelectorAll(".ll-tile__pips i").forEach((p, k) => { p.classList.toggle("on", k < lv); p.classList.toggle("next", !!e.building && k === lv); });
      t.setAttribute("aria-label", label(i)); };
    for (let i = 0; i < 40; i++) api.set(i, {ink: st.owners[i] || null});
    api.tile = i => tiles[i];
    api.hl = i => { if (st.hl >= 0) tiles[st.hl].classList.remove("is-hl"); st.hl = i; if (i >= 0) tiles[i].classList.add("is-hl"); };
    api.select = (i, quiet) => { tiles.forEach(t => { t.classList.remove("is-selected"); t.setAttribute("aria-selected", "false"); }); st.sel = i;
      if (i >= 0) { tiles[i].classList.add("is-selected"); tiles[i].setAttribute("aria-selected", "true"); if (!quiet) sfx.paper(.7); } };
    api.focus = (i, move = true) => { st.focus = (i + 40) % 40; tiles.forEach((t, k) => t.tabIndex = k === st.focus ? 0 : -1); if (move) tiles[st.focus].focus({preventScroll: true}); };
    /* tokens on the rail; tokens sharing a square fan out by 6 px each */
    const tokEls = {};
    api.tokens = list => { st.toks = list; const at = {}; list.forEach(t => (at[t.sq] = at[t.sq] || []).push(t));
      list.forEach(t => { let el = tokEls[t.ink]; if (!el) { el = tokEls[t.ink] = document.createElement("span"); el.className = "ll-rtok"; toks.appendChild(el); }
        el.innerHTML = LB.token.svg(t.ink, {disc: true, you: t.ink === st.you}); el.style.zIndex = t.ink === st.you ? 3 : 2;
        const grp = at[t.sq], j = grp.indexOf(t), off = (j - (grp.length - 1) / 2) * 6; if (!el.classList.contains("is-walking")) el.style.transform = `translate(${(cx(t.sq) + off).toFixed(1)}px,0)`;
        el.dataset.sq = t.sq; });
      Object.keys(tokEls).forEach(k => { if (!list.find(t => t.ink === k)) { tokEls[k].remove(); delete tokEls[k]; } });
      tiles.forEach((t, i) => { t.classList.toggle("is-here", !!list.find(x => x.sq === i && x.ink === st.you)); t.setAttribute("aria-label", label(i)); }); };
    /* the pencil path: one hop arc per square, drawn in, with the stipend note when it passes the Customs House */
    api.preview = (from, n, {ink: pin = st.you, animate = true} = {}) => {
      api.clearPreview(); st.prev = {from, n}; if (!n) return; const W = row.offsetWidth, top = 30, peak = 16; let d = "", d2 = "", passes = false;
      const ox = row.offsetLeft;
      for (let s = 1; s <= n; s++) { const a = (from + s - 1) % 40, b = (from + s) % 40; if (b === 0 && s < n + 1) passes = true;
        const xa = ox + cx(a), xb = ox + cx(b);
        if (b === 0) { d += `M${xa} ${top} Q${xa + 30} ${top - peak} ${ox + W + 8} ${top - 4} `; d += `M${ox - 8} ${top - 4} Q${xb - 30} ${top - peak} ${xb} ${top} `; }
        else d += `M${xa} ${top} Q${(xa + xb) / 2} ${top - peak} ${xb} ${top} `;
        if (s < n) tiles[b].classList.add("is-path"); }
      const dest = (from + n) % 40, xd = ox + cx(dest);
      ink.innerHTML = `<path class="ll-ink__p" d="${d}" style="--ink-c:${LB.INKS[pin].c}"/><path class="ll-ink__head" d="M${xd - 5} ${top - 7} L${xd + 1.5} ${top + 1} L${xd + 4} ${top - 9}Z"/>
        <text x="${xd}" y="${top - 18}" text-anchor="middle">+${n}</text>${passes && dest !== 0 ? `<text x="${ox + cx(0)}" y="${top - 16}" text-anchor="middle" style="fill:#2f6b3f">stipend +ƒ150 ▲</text>` : ""}`;
      tiles[dest].classList.add("is-dest");
      const p = ink.querySelector(".ll-ink__p"), L = p.getTotalLength ? p.getTotalLength() : 0;
      if (animate && !LB.reduced() && L) { p.style.strokeDasharray = `5 4`; p.animate([{clipPath: "inset(0 100% 0 0)"}, {clipPath: "inset(0 0 0 0)"}], {duration: 300, easing: "cubic-bezier(0,0,.2,1)"}); }
      else p.style.strokeDasharray = "5 4";
      sfx.pencil(); };
    api.clearPreview = () => { ink.innerHTML = ""; st.prev = null; tiles.forEach(t => t.classList.remove("is-path", "is-dest")); };
    /* walk a token along the rail: 140 ms a square, a small hop each */
    api.walk = (inkId, from, n, {step = 140} = {}) => new Promise(res => { const el = tokEls[inkId]; if (!el || !n) { res(); return; }
      el.classList.add("is-walking"); let s = 0;
      const hop = () => { const a = (from + s) % 40, b = (from + s + 1) % 40, xa = cx(a), xb = b === 0 ? cx(39) + 40 : cx(b), t0 = now();
        const fr = () => { const u = clamp((now() - t0) / step, 0, 1); const x = lerp(xa, xb, u), y = -Math.sin(Math.PI * u) * 7;
          el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`; if (u < 1 && !LB.reduced()) requestAnimationFrame(fr); else { s++; tiles[b].classList.remove("is-path");
            if (s < n) { if (b === 0) el.style.transform = `translate(${cx(0)}px,0)`; hop(); } else { el.classList.remove("is-walking"); res(); } } };
        requestAnimationFrame(fr); };
      hop(); });
    /* roving keyboard: one Tab stop; ← → move, Home / End, Return or Space selects, a second Return opens */
    row.addEventListener("keydown", e => { const ai = tiles.indexOf(document.activeElement); if (ai >= 0) st.focus = ai; const i = st.focus; let j = null;
      if (e.key === "ArrowRight") j = i + 1; else if (e.key === "ArrowLeft") j = i - 1; else if (e.key === "Home") j = 0; else if (e.key === "End") j = 39;
      else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (e.repeat) return; tiles[i].classList.add("is-down"); setTimeout(() => tiles[i].classList.remove("is-down"), 120);
        if (st.sel === i && e.key === "Enter") opt.onOpen && opt.onOpen(i); else { api.select(i); opt.onSelect && opt.onSelect(i, "key"); } return; }
      if (j !== null) { e.preventDefault(); api.focus(j); sfx.tick(.5); } });
    tiles.forEach((t, i) => {
      t.addEventListener("pointerenter", () => { api.hl(i); opt.onHover && opt.onHover(i, "ribbon"); });
      t.addEventListener("pointerleave", () => { if (st.hl === i) api.hl(-1); opt.onHover && opt.onHover(-1, "ribbon"); });
      t.addEventListener("focus", () => { st.focus = i; tiles.forEach((u, k) => u.tabIndex = k === i ? 0 : -1); opt.onHover && opt.onHover(i, "focus"); });
      t.addEventListener("blur", () => { opt.onHover && opt.onHover(-1, "focus"); });
      t.addEventListener("pointerdown", e => { if (e.button !== 0) return; t.classList.add("is-down"); });
      t.addEventListener("pointerup", () => t.classList.remove("is-down")); t.addEventListener("pointerleave", () => t.classList.remove("is-down"));
      t.addEventListener("click", () => { st.focus = i; tiles.forEach((u, k) => u.tabIndex = k === i ? 0 : -1); if (st.sel === i) { opt.onOpen && opt.onOpen(i); return; } api.select(i); opt.onSelect && opt.onSelect(i, "click"); }); });
    api.relayout = () => { api.tokens(st.toks); if (st.prev) api.preview(st.prev.from, st.prev.n, {animate: false}); };
    api.tokens(st.toks);
    return api; }
};

/* ---------------- 11. the city: pixel world + a vector board layer (INGAME_UI §1, §10.3) ---------------- */
/* projection: one lot = 2 x 2 units; a unit is 16 x 8 px (iso 2:1); z goes up in px */
const HW = 8, HH = 4;
function shade(hex, f) { const n = parseInt(hex.slice(1), 16); const r = n >> 16, g = n >> 8 & 255, b = n & 255;
  const m = v => clamp(Math.round(f >= 1 ? v + (255 - v) * (f - 1) : v * f), 0, 255); return "#" + ((1 << 24) | (m(r) << 16) | (m(g) << 8) | m(b)).toString(16).slice(1); }
function mix(a, b, t) { const A = parseInt(a.slice(1), 16), B = parseInt(b.slice(1), 16); const ch = s => Math.round(lerp(A >> s & 255, B >> s & 255, t));
  return "#" + ((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1); }
/* crisp convex polygon fill in world pixels (no anti-aliasing: pixel art stays pixel art) */
function poly(g, pts, col) { g.fillStyle = col; let y0 = Infinity, y1 = -Infinity; pts.forEach(p => { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); });
  for (let y = Math.floor(y0); y < Math.ceil(y1); y++) { const yy = y + .5; let xl = Infinity, xr = -Infinity;
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; if ((a[1] <= yy && b[1] > yy) || (b[1] <= yy && a[1] > yy)) { const x = a[0] + (yy - a[1]) / (b[1] - a[1]) * (b[0] - a[0]); xl = Math.min(xl, x); xr = Math.max(xr, x); } }
    if (xr > xl) { const L = Math.round(xl), R = Math.round(xr); if (R > L) g.fillRect(L, y, R - L, 1); } } }
function srand(s) { return () => (s = (s * 16807) % 2147483647) / 2147483647; }

LB.city = { create(host, opt = {}) {
  const layout = opt.layout || "board";
  const PAL = {pave:"#bdb39a", pave2:"#b2a88f", road:"#7f7667", road2:"#7a7163", curb:"#d8ceb2", grass:"#9aa774", grass2:"#93a06c", water:"#3f6f7a", water2:"#4a7c86", quay:"#a89d86", back:"#bdb7a4", stone:"#d8ceb2"};
  const BLD = [{w:"#9aa3a6",r:"#5f676b"},{w:"#a86e4c",r:"#6b4530"},{w:"#c9b27a",r:"#8a6a3c"},{w:"#7b5446",r:"#3f3a38"},{w:"#9fb6ad",r:"#4f6b66"},{w:"#b3a6c0",r:"#5e5370"},{w:"#e4d6bd",r:"#8c5a4a"},{w:"#e0c98f",r:"#9a7a2c"}];
  const lots = [];   // {sq, a0,b0,a1,b1, tok:[x,y,z], kind, corner}
  let W0, H0, OX, OY, bounds;
  if (layout === "board") {
    for (let k = 0; k < 40; k++) { let a0, b0;
      if (k === 0) [a0, b0] = [20, 20]; else if (k < 10) [a0, b0] = [20 - 2 * k, 20]; else if (k === 10) [a0, b0] = [0, 20]; else if (k < 20) [a0, b0] = [0, 20 - 2 * (k - 10)];
      else if (k === 20) [a0, b0] = [0, 0]; else if (k < 30) [a0, b0] = [2 * (k - 20), 0]; else if (k === 30) [a0, b0] = [20, 0]; else [a0, b0] = [20, 2 * (k - 30)];
      let tok; if (k === 0) tok = [20.55, 20.55, 3]; else if (k < 10) tok = [a0 + 1, 19.5, 0]; else if (k === 10) tok = [1.45, 20.55, 3]; else if (k < 20) tok = [2.5, b0 + 1, 0];
      else if (k === 20) tok = [1.45, 1.45, 3]; else if (k < 30) tok = [a0 + 1, 2.5, 0]; else if (k === 30) tok = [20.55, 1.45, 3]; else tok = [19.5, b0 + 1, 0];
      lots.push({sq: k, a0, b0, a1: a0 + 2, b1: b0 + 2, tok, q: LB.SQUARES[k]}); }
    W0 = 560; H0 = 360; OX = 280; OY = 122; bounds = {g0: -6, g1: 28};
  } else {   /* the gallery: lots on pavement in screen-horizontal rows (opt.lots = [{sq, row, col}]) */
    (opt.lots || []).forEach((L, n) => { const st2 = opt.step || 5, rs = opt.rowStep || 11, gx = 2 + L.col * st2 + L.row * rs, gy = 30 - L.col * st2 + L.row * rs; lots.push({sq: L.sq, a0: gx, b0: gy, a1: gx + 2, b1: gy + 2, tok: [gx + 2.7, gy + 2.7, 0], q: LB.SQUARES[L.sq], gi: n}); });
    W0 = 720; H0 = 320; OX = 240; OY = -16; bounds = {g0: -8, g1: 52};
  }
  const P = (gx, gy, z = 0) => [(gx - gy) * HW + OX, (gx + gy) * HH + OY - z];
  const lotOf = {}; lots.forEach(L => lotOf[L.sq] = L);
  const st = {own: {}, lv: {}, ex: {}, toks: opt.tokens || [], you: opt.you || "red", hover: -1, focus: -1, sel: -1, selT: 0, prev: null, prevT: 0, walk: null, forced: opt.forced || {}};
  Object.assign(st.own, opt.owners || {}); Object.assign(st.lv, opt.levels || {});
  /* the canvas */
  const cv = document.createElement("canvas"); cv.setAttribute("aria-hidden", "true"); host.appendChild(cv); const g = cv.getContext("2d");
  const world = document.createElement("canvas"); world.width = W0; world.height = H0; const w = world.getContext("2d");
  let vw = host.clientWidth || 800, vh = host.clientHeight || 500, K = 1;
  const cam = {x: W0 / 2, y: H0 / 2, z: 2}, FIT = {x: 0, y: 0, z: 2}; let tw = null, follow = null, raf = 0, alive = true;

  /* ---- world painting ---- */
  function box(x0, y0, x1, y1, z0, h, top, left, right) {
    poly(w, [P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z0 + h), P(x0, y1, z0 + h)], left);
    poly(w, [P(x1, y0, z0), P(x1, y1, z0), P(x1, y1, z0 + h), P(x1, y0, z0 + h)], right);
    if (top) poly(w, [P(x0, y0, z0 + h), P(x1, y0, z0 + h), P(x1, y1, z0 + h), P(x0, y1, z0 + h)], top); }
  function px(x, y, ww, hh, c) { w.fillStyle = c; w.fillRect(Math.round(x), Math.round(y), ww, hh); }
  function windows(x0, y0, x1, y1, z0, h, col, lit, rng, dx = .5, dz = 6) {
    for (let u = x0 + .3; u < x1 - .15; u += dx) for (let z = z0 + 3; z < z0 + h - 3; z += dz) { const [a, b] = P(u, y1, z); px(a, b - 2, 1, 2, rng() < .12 ? lit : col); px(a + 1, b - 2, 1, 1, rng() < .12 ? lit : col); }
    for (let v = y0 + .3; v < y1 - .15; v += dx) for (let z = z0 + 3; z < z0 + h - 3; z += dz) { const [a, b] = P(x1, v, z); px(a - 1, b - 2, 1, 2, col); px(a - 2, b - 2, 1, 1, shade(col, .8)); } }
  function pitched(x0, y0, x1, y1, z, r, col) { const ym = (y0 + y1) / 2;
    poly(w, [P(x0, y0, z), P(x1, y0, z), P(x1, ym, z + r), P(x0, ym, z + r)], shade(col, .8));
    poly(w, [P(x0, y1, z), P(x1, y1, z), P(x1, ym, z + r), P(x0, ym, z + r)], col);
    poly(w, [P(x1, y0, z), P(x1, y1, z), P(x1, ym, z + r)], shade(col, .62));
    const [a, b] = P(x0, ym, z + r), [c2, d2] = P(x1, ym, z + r); w.fillStyle = shade(col, 1.25); for (let t = 0; t <= 1; t += .02) w.fillRect(Math.round(lerp(a, c2, t)), Math.round(lerp(b, d2, t)), 1, 1); }
  function tree(x, y, rng) { const [a, b] = P(x, y); const c = rng() < .5 ? "#5f7a45" : "#6d8650"; px(a, b - 5, 1, 5, "#5a4030");
    w.fillStyle = shade(c, .8); w.fillRect(a - 3, b - 11, 7, 6); w.fillStyle = c; w.fillRect(a - 2, b - 13, 5, 7); w.fillStyle = shade(c, 1.2); w.fillRect(a - 2, b - 13, 2, 2); }
  function ground(gx, gy, col, col2) { poly(w, [P(gx, gy), P(gx + 1, gy), P(gx + 1, gy + 1), P(gx, gy + 1)], ((gx + gy) & 1) ? col : (col2 || col)); }
  function lotBuilding(L) { const {a0, b0, a1, b1, q} = L, sq = q.i, lv = st.lv[sq] || 0, ex = st.ex[sq] || {}, rng = srand(sq * 97 + 13);
    const ink = q.ward >= 0 ? LB.WARDS[q.ward].c : "#8d7a4e";
    /* the plinth: same stone for every lot, edged in the ward's ink */
    box(a0 + .12, b0 + .12, a1 - .12, b1 - .12, 0, 3, PAL.stone, mix(ink, "#f6ecd2", .35), shade(ink, .82));
    const [ta, tb] = P(a0 + .12, b1 - .12, 3), [tc, td] = P(a1 - .12, b1 - .12, 3); w.fillStyle = "rgba(255,250,235,.55)"; for (let t = 0; t <= 1; t += .03) w.fillRect(Math.round(lerp(ta, tc, t)), Math.round(lerp(tb, td, t)), 1, 1);
    const z = 3, c = BLD[q.ward >= 0 ? q.ward : 0];
    if (q.corner || q.ward < 0) { specialBuilding(L, z, rng); return; }
    if (ex.mortgaged) { /* boarded: the building stays, dimmed */ }
    if (lv === 0) { for (let i = 0; i < 6; i++) { const [a, b] = P(a0 + .4 + rng() * 1.2, b0 + .4 + rng() * 1.2, z); px(a, b, 2, 1, rng() < .5 ? "#7f8f56" : "#93a466"); }
      if (!st.own[sq]) { const [a, b] = P(a0 + 1.2, b0 + 1.2, z); px(a, b - 7, 1, 7, "#5a4030"); px(a - 3, b - 10, 7, 4, "#f4ecd6"); px(a - 3, b - 7, 7, 1, "#b9ad8c"); px(a - 2, b - 9, 5, 1, "#a3271f"); } }
    const fx = (x0, x1) => [a0 + x0, b0 + x0, a0 + x1, b0 + x1];
    if (ex.building) { const [x0, y0, x1, y1] = fx(.35, 1.65), h = 6 + lv * 7;
      if (lv > 0) drawLevel(L, lv, z, c, rng);
      for (let u = 0; u <= 1; u += .5) { const [a, b] = P(lerp(x0, x1, u), y1, z), [aa, bb] = P(x1, lerp(y0, y1, u), z); px(a, b - h - 8, 1, h + 8, "#8a6a3c"); px(aa, bb - h - 8, 1, h + 8, "#7a5a30"); }
      for (let zz = z + 4; zz < z + h + 8; zz += 5) { const [a, b] = P(x0, y1, zz), [c2, d2] = P(x1, y1, zz), [e, f] = P(x1, y0, zz); w.fillStyle = "#a07c46"; for (let t = 0; t <= 1; t += .04) { w.fillRect(Math.round(lerp(a, c2, t)), Math.round(lerp(b, d2, t)), 1, 1); w.fillRect(Math.round(lerp(c2, e, t)), Math.round(lerp(d2, f, t)), 1, 1); } }
      return; }
    if (lv > 0) drawLevel(L, lv, z, c, rng); }
  function drawLevel(L, lv, z, c, rng) { const {a0, b0} = L, ex = st.ex[L.sq] || {}; const dim = ex.mortgaged ? .82 : 1; const wl = shade(c.w, 1.06 * dim), wr = shade(c.w, .78 * dim), win = "#36404a", lit = "#f2d27a";
    if (lv === 1) { box(a0 + .3, b0 + .35, a0 + 1.7, b0 + 1.65, z, 9, null, wl, wr); windows(a0 + .3, b0 + .35, a0 + 1.7, b0 + 1.65, z, 9, win, lit, rng, .45, 5); pitched(a0 + .3, b0 + .35, a0 + 1.7, b0 + 1.65, z + 9, 5, c.r);
      const [a, b] = P(a0 + 1.4, b0 + .7, z + 13); px(a, b - 4, 2, 4, "#6b4a3a"); }
    if (lv === 2) { box(a0 + .3, b0 + .3, a0 + 1.7, b0 + 1.7, z, 18, shade(c.r, 1.1), wl, wr); windows(a0 + .3, b0 + .3, a0 + 1.7, b0 + 1.7, z, 18, win, lit, rng);
      box(a0 + .3, b0 + .3, a0 + 1.7, b0 + 1.7, z + 18, 1, shade(c.r, .9), shade(c.r, 1.1), shade(c.r, .7)); const [a, b] = P(a0 + 1.3, b0 + .6, z + 19); px(a, b - 4, 2, 4, "#5a4a42"); }
    if (lv === 3) { box(a0 + .2, b0 + .2, a0 + 1.8, b0 + 1.8, z, 26, shade(c.r, 1.05), wl, wr); windows(a0 + .2, b0 + .2, a0 + 1.8, b0 + 1.8, z, 26, win, lit, rng, .4, 5);
      box(a0 + .2, b0 + .2, a0 + 1.8, b0 + 1.8, z + 22, 1, null, shade(c.w, 1.25), shade(c.w, .95)); box(a0 + .6, b0 + .6, a0 + 1.2, b0 + 1.2, z + 26, 3, shade(c.r, .9), shade(c.r, 1.1), shade(c.r, .7)); }
    if (lv === 4) { box(a0 + .42, b0 + .42, a0 + 1.58, b0 + 1.58, z, 38, null, wl, wr); windows(a0 + .42, b0 + .42, a0 + 1.58, b0 + 1.58, z, 38, win, lit, rng, .38, 5);
      box(a0 + .55, b0 + .55, a0 + 1.45, b0 + 1.45, z + 38, 6, null, shade(c.w, 1.15), shade(c.w, .85)); box(a0 + .7, b0 + .7, a0 + 1.3, b0 + 1.3, z + 44, 4, shade(c.r, 1.1), shade(c.w, 1.2), shade(c.w, .9));
      const [a, b] = P(a0 + 1, b0 + 1, z + 48); px(a, b - 6, 1, 6, "#3d2b0e"); px(a, b - 7, 1, 1, "#e8cd83"); } }
  function specialBuilding(L, z, rng) { const {a0, b0, q} = L, k = q.kind;
    const stone = "#d9cfb4", stoneR = "#b3a68a";
    if (q.corner) { /* plaza paving on the plinth, the landmark at the outer corner */
      for (let i = 0; i < 18; i++) { const [a, b] = P(a0 + .3 + rng() * 1.4, b0 + .3 + rng() * 1.4, z); px(a, b, 2, 1, "rgba(120,100,70,.22)"); }
      const o = {0:[1, 1], 10:[0, 1], 20:[0, 0], 30:[1, 0]}[q.i], x0 = a0 + .15 + o[0] * .85, y0 = b0 + .15 + o[1] * .85, x1 = x0 + 1, y1 = y0 + 1;
      if (q.i === 0) { box(x0, y0, x1, y1, z, 16, null, "#e6dcc4", "#bfb294"); windows(x0, y0, x1, y1, z, 16, "#56606a", "#f2d27a", rng, .33, 6);
        box(x0 + .25, y0 + .25, x1 - .25, y1 - .25, z + 16, 4, "#5f8f8a", "#6f9f98", "#4f7f78"); box(x0 + .38, y0 + .38, x1 - .38, y1 - .38, z + 20, 4, "#79a9a2", "#6f9f98", "#4f7f78");
        const [a, b] = P(x0 + .5, y0 + .5, z + 24); px(a, b - 5, 1, 5, "#3d2b0e"); px(a + 1, b - 5, 3, 2, "#a3271f"); }
      if (q.i === 10) { box(x0, y0, x1, y1, z, 14, "#8f8a80", "#9c968a", "#7b766c"); for (let u = .2; u < 1; u += .2) { const [a, b] = P(x0 + u, y1, z + 8); px(a, b - 3, 1, 4, "#2b2a26"); }
        box(x0 - .02, y0 - .02, x1 + .02, y1 + .02, z + 14, 2, "#7b766c", "#8f8a80", "#6b665c"); }
      if (q.i === 20) { box(x0, y0, x1, y1, z, 3, "#e4dac2", "#d8ceb2", "#b9ad8c"); box(x0 + .1, y0 + .1, x1 - .1, y1 - .1, z + 3, 13, null, "#f0e8d2", "#c9bfa4");
        for (let u = .12; u < .9; u += .19) { const [a, b] = P(x0 + .1 + u, y1 - .1, z + 4); px(a, b - 12, 1, 12, "#fffaf0"); px(a + 1, b - 12, 1, 12, "#b9ad8c"); const [c2, d2] = P(x1 - .1, y0 + .1 + u, z + 4); px(c2 - 1, d2 - 12, 1, 12, "#e4dac2"); px(c2, d2 - 12, 1, 12, "#9a8f78"); }
        pitched(x0 + .05, y0 + .05, x1 - .05, y1 - .05, z + 16, 5, "#c8bea4"); }
      if (q.i === 30) { box(x0, y0, x1, y1, z, 16, "#c4b89c", "#d6cbb0", "#ac9f84"); windows(x0, y0, x1, y1, z, 16, "#56606a", "#f2d27a", rng, .33, 6);
        box(x0 + .3, y0 + .3, x1 - .3, y1 - .3, z + 16, 12, "#c4b89c", "#d6cbb0", "#ac9f84"); const [a, b] = P(x1 - .3, y1 - .5, z + 23); px(a - 3, b - 3, 3, 3, "#f4ecd6"); px(a - 2, b - 2, 1, 1, "#2b2a26");
        pitched(x0 + .3, y0 + .3, x1 - .3, y1 - .3, z + 28, 4, "#5f676b"); }
      return; }
    const x0 = a0 + .45, y0 = b0 + .45, x1 = a0 + 1.55, y1 = b0 + 1.55;
    if (k === "gazette") { box(x0 + .1, y0 + .1, x1 - .1, y1 - .1, z, 8, null, "#3f6b4a", "#2f5238"); for (let u = 0; u < 1; u += .12) { const [a, b] = P(x0 + u, y1, z + 9); px(a, b - 2, 1, 2, ((u * 8) | 0) % 2 ? "#f4ecd6" : "#a3271f"); }
      pitched(x0, y0, x1, y1, z + 8, 4, "#2f5238"); }
    else if (k === "memo") { box(x0, y0, x1, y1, z, 11, null, "#d6cbb0", "#ac9f84"); windows(x0, y0, x1, y1, z, 11, "#56606a", "#f2d27a", rng); pitched(x0, y0, x1, y1, z + 11, 4, "#5e5370");
      const [a, b] = P(x1 + .2, y1 + .1, z); px(a - 1, b - 6, 3, 6, "#a3271f"); px(a - 1, b - 7, 3, 1, "#c8402f"); }
    else if (k === "tax") { box(x0, y0, x1, y1, z, 13, "#bfb294", "#ddd2b6", "#b3a68a"); for (let u = .15; u < 1; u += .25) { const [a, b] = P(x0 + u, y1, z + 2); px(a, b - 9, 1, 9, "#fffaf0"); } }
    else if (k === "tram") { box(a0 + .4, b0 + .7, a0 + 1.6, b0 + 1.3, z, 7, null, "#e6d29a", "#b39a5e"); const [a, b] = P(a0 + .4, b0 + 1.3, z + 3); w.fillStyle = "#a3271f"; for (let t = 0; t < 1; t += .04) { const [c2, d2] = P(a0 + .4 + 1.2 * t, b0 + 1.3, z + 3); w.fillRect(Math.round(c2), Math.round(d2), 1, 1); }
      box(a0 + .4, b0 + .7, a0 + 1.6, b0 + 1.3, z + 7, 1, "#5a4a42", "#6b5a50", "#4a3a32"); windows(a0 + .4, b0 + .7, a0 + 1.6, b0 + 1.3, z, 7, "#36404a", "#f2d27a", rng, .3, 10);
      const [pa, pb] = P(a0 + .4, b0 + .7, z + 8); px(pa, pb - 6, 1, 6, "#3d2b0e"); }
    else if (k === "water") { box(x0 + .1, y0 + .1, x1 - .1, y1 - .1, z, 20, null, "#9aa3a6", "#6f777b"); box(x0 - .05, y0 - .05, x1 + .05, y1 + .05, z + 20, 7, "#4f7f86", "#6f9fa6", "#3f6f76"); }
    else if (k === "gas") { box(x0 - .1, y0 - .1, x1 + .1, y1 + .1, z, 16, "#7a8288", "#8f979c", "#6a7277"); for (let u = 0; u <= 1.2; u += .3) { const [a, b] = P(x0 - .1 + u, y1 + .1, z); px(a, b - 18, 1, 18, "#4a4a52"); } }
    else if (k === "phone") { box(x0, y0, x1, y1, z, 15, "#b3a6c0", "#c6bad2", "#8f83a0"); windows(x0, y0, x1, y1, z, 15, "#36404a", "#f2d27a", rng); const [a, b] = P(x0 + .55, y0 + .55, z + 15); px(a, b - 14, 1, 14, "#2b2a26"); px(a - 3, b - 12, 7, 1, "#2b2a26"); px(a - 2, b - 8, 5, 1, "#2b2a26"); }
    else if (k === "levy") { box(x0, y0, x1, y1, z, 10, null, "#e0c98f", "#b39a5e"); pitched(x0, y0, x1, y1, z + 10, 4, "#7a3c4a"); const [a, b] = P(x0 + .4, y1, z + 6); px(a, b - 2, 4, 2, "#e8cd83"); } }
  function paintWorld() {
    w.clearRect(0, 0, W0, H0); w.fillStyle = layout === "board" ? PAL.water : PAL.road2; w.fillRect(0, 0, W0, H0);
    const rng = srand(7), objs = [];
    for (let gy = bounds.g0; gy < bounds.g1; gy++) for (let gx = bounds.g0; gx < bounds.g1; gx++) {
      if (layout === "gallery") { ground(gx, gy, PAL.road, PAL.road2); continue; }
      const inRing = gx >= 0 && gy >= 0 && gx < 22 && gy < 22, lotRing = inRing && (gx < 2 || gy < 2 || gx >= 20 || gy >= 20);
      const road = gx >= 2 && gy >= 2 && gx < 20 && gy < 20 && (gx === 2 || gy === 2 || gx === 19 || gy === 19);
      if (lotRing) ground(gx, gy, PAL.pave, PAL.pave2);
      else if (road) { ground(gx, gy, PAL.road, PAL.road2); }
      else if (inRing) { const plaza = gx >= 9 && gy >= 9 && gx < 13 && gy < 13, ave = gx === 10 || gx === 11 || gy === 10 || gy === 11;
        if (plaza) ground(gx, gy, "#cfc5aa", "#c7bda2"); else if (ave) ground(gx, gy, PAL.road, PAL.road2); else ground(gx, gy, PAL.grass, PAL.grass2); }
      else if (gx >= 24 || gy >= 24 || gx + gy >= 46) { /* water */ }
      else if (gx >= 22 || gy >= 22) ground(gx, gy, PAL.quay, shade(PAL.quay, .95));
      else ground(gx, gy, PAL.back, shade(PAL.back, .96)); }
    if (layout === "board") {
      /* the Ring: a raised boulevard with curbs, so the route reads */
      [[2, 2, 20, 3], [2, 19, 20, 20], [2, 2, 3, 20], [19, 2, 20, 20]].forEach(([x0, y0, x1, y1]) => { const [a, b] = P(x0, y0), [c2, d2] = P(x1, y0), [e, f] = P(x0, y1);
        w.fillStyle = "rgba(255,250,230,.35)"; for (let t = 0; t <= 1; t += .005) { w.fillRect(Math.round(lerp(a, c2, t)), Math.round(lerp(b, d2, t)), 1, 1); w.fillRect(Math.round(lerp(a, e, t)), Math.round(lerp(b, f, t)), 1, 1); } });
      /* interior: muted filler, a plaza with a fountain */
      for (let by = 3; by < 19; by += 2) for (let bx = 3; bx < 19; bx += 2) { if ((bx >= 9 && bx < 13) && (by >= 9 && by < 13)) continue; if (bx === 9 || by === 9 || bx === 11 || by === 11) continue;
        const r = rng(); objs.push({d: bx + by + 2, f: () => { if (r < .42) { tree(bx + .6, by + .7, rng); tree(bx + 1.4, by + 1.3, rng); if (r < .2) tree(bx + 1.4, by + .5, rng); } else { const h = 4 + Math.floor(rng() * 6), c = ["#d6cfbf", "#dbd1bc", "#d0cbc0", "#d8cdb8"][Math.floor(rng() * 4)];
          box(bx + .3, by + .3, bx + 1.7, by + 1.7, 0, h, null, shade(c, 1.02), shade(c, .86)); pitched(bx + .3, by + .3, bx + 1.7, by + 1.7, h, 3, "#b9ab98"); } }}); }
      objs.push({d: 22, f: () => { box(10.5, 10.5, 11.5, 11.5, 0, 2, "#7aa3a8", "#c9bfa4", "#a99f84"); const [a, b] = P(11, 11, 2); px(a, b - 6, 1, 6, "#d8ceb2"); px(a - 1, b - 7, 3, 1, "#e8f2f0"); }});
      /* back of town: muted, quieter (70% saturation) */
      for (let by = -6; by < 22; by += 2) for (let bx = -6; bx < 22; bx += 2) { if (bx >= 0 && by >= 0) continue; const r = rng();
        objs.push({d: bx + by + 2, f: () => { if (r < .4) tree(bx + 1, by + 1, rng); else { const h = 4 + Math.floor(rng() * 8), c = ["#cdc8ba","#d3c9b6","#c8c4ba"][Math.floor(rng() * 3)];
          box(bx + .25, by + .25, bx + 1.75, by + 1.75, 0, h, shade(c, .9), shade(c, 1.02), shade(c, .86)); if (rng() < .7) pitched(bx + .25, by + .25, bx + 1.75, by + 1.75, h, 3, "#b4a690"); } }}); }
      /* the quay: bollards; a lighthouse on the mole */
      for (let x = 0; x < 22; x += 3) objs.push({d: x + 24, f: () => { const [a, b] = P(x + .5, 23.6); px(a, b - 3, 2, 3, "#3e3e3a"); }});
      for (let y = 0; y < 22; y += 3) objs.push({d: y + 24, f: () => { const [a, b] = P(23.6, y + .5); px(a, b - 3, 2, 3, "#3e3e3a"); }});
      objs.push({d: 54, f: () => { box(26, 26, 27, 27, 0, 3, "#a89d86", "#b9ad8c", "#8f8470"); box(26.25, 26.25, 26.75, 26.75, 3, 22, null, "#f4ecd6", "#c9bfa4"); for (let z = 6; z < 24; z += 6) { const [a, b] = P(26.25, 26.75, z); w.fillStyle = "#a3271f"; w.fillRect(a, b - 2, 9, 2); }
        box(26.2, 26.2, 26.8, 26.8, 25, 3, "#2b2a26", "#f2d27a", "#d9b866"); }});
    }
    lots.forEach(L => objs.push({d: L.a0 + L.b0 + 2, f: () => lotBuilding(L)}));
    objs.sort((a, b) => a.d - b.d).forEach(o => o.f());
  }
  /* water shimmer + a boat (drawn live, in world px) */
  const shim = []; { const r = srand(99); for (let i = 0; i < 160; i++) { const gx = r() * 34 - 6, gy = r() * 34 - 6; if (gx >= 24 || gy >= 24 || gx + gy >= 46) shim.push([gx, gy, r() * 6]); } }

  /* ---- camera ---- */
  const S = (gx, gy, z = 0) => { const [x, y] = P(gx, gy, z); return [(x - cam.x) * cam.z + vw / 2, (y - cam.y) * cam.z + vh / 2]; };
  const fromS = (sx, sy) => [(sx - vw / 2) / cam.z + cam.x, (sy - vh / 2) / cam.z + cam.y];
  function fit() { let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    lots.forEach(L => [P(L.a0, L.b0, 50), P(L.a1, L.b0), P(L.a0, L.b1), P(L.a1, L.b1)].forEach(([x, y]) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }));
    const m = opt.margin || 40, ins = Object.assign({t: m, b: m, l: m, r: m}, opt.inset || {});
    FIT.z = Math.min((vw - ins.l - ins.r) / (x1 - x0), (vh - ins.t - ins.b) / (y1 - y0));
    const rcx = (ins.l + vw - ins.r) / 2, rcy = (ins.t + vh - ins.b) / 2; FIT.x = (x0 + x1) / 2 - (rcx - vw / 2) / FIT.z; FIT.y = (y0 + y1) / 2 - (rcy - vh / 2) / FIT.z; }
  const Z_MAX = () => FIT.z * 4;
  function clampCam() { cam.z = clamp(cam.z, FIT.z * .999, Z_MAX()); const hx = W0 / 2 - vw / 2 / cam.z, hy = H0 / 2 - vh / 2 / cam.z;
    cam.x = clamp(cam.x, W0 / 2 - Math.max(0, hx) - 40, W0 / 2 + Math.max(0, hx) + 40); cam.y = clamp(cam.y, H0 / 2 - Math.max(0, hy) - 40, H0 / 2 + Math.max(0, hy) + 40); }
  const bez = (x1, y1, x2, y2) => t => { let u = t; for (let i = 0; i < 6; i++) { const x = 3 * (1 - u) * (1 - u) * u * x1 + 3 * (1 - u) * u * u * x2 + u * u * u - t; const dx = 3 * (1 - u) * (1 - u) * x1 + 6 * (1 - u) * u * (x2 - x1) + 3 * u * u * (1 - x2); if (Math.abs(dx) < 1e-5) break; u -= x / dx; } u = clamp(u, 0, 1); return 3 * (1 - u) * (1 - u) * u * y1 + 3 * (1 - u) * u * u * y2 + u * u * u; };
  const eStd = bez(.4, 0, .2, 1);
  function camTo(x, y, z, ms = 420) { follow = null; if (LB.reduced() || ms <= 0) { cam.x = x; cam.y = y; cam.z = z; clampCam(); tw = null; changed(); return; }
    tw = {x0: cam.x, y0: cam.y, z0: cam.z, x, y, z, t0: now(), ms}; if (ms >= 300) sfx.fly(); }
  const changed = () => opt.onCamera && opt.onCamera(api);

  /* ---- picking ---- */
  function hull(L) { const lv = st.lv[L.sq] || 0, h = L.q.corner ? 30 : L.q.ward < 0 ? 22 : [6, 16, 24, 32, 50][lv] + ((st.ex[L.sq] || {}).building ? 10 : 0);
    const a0 = L.a0 + .12, b0 = L.b0 + .12, a1 = L.a1 - .12, b1 = L.b1 - .12;
    return [P(a0, b1, 3 + h), P(a0, b0, 3 + h), P(a1, b0, 3 + h), P(a1, b0, 0), P(a1, b1, 0), P(a0, b1, 0)]; }
  function inPoly(x, y, pts) { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; }
  function pick(sx, sy) { const [wx, wy] = fromS(sx, sy);
    for (const L of [...lots].sort((a, b) => (b.a0 + b.b0) - (a.a0 + a.b0))) if (inPoly(wx, wy, hull(L))) return L.sq;
    let best = -1, bd = 1e9; lots.forEach(L => { const [x, y] = S(L.tok[0], L.tok[1], L.tok[2]); const d = (x - sx) ** 2 + (y - sy) ** 2; if (d < bd) { bd = d; best = L.sq; } }); return bd < 18 * 18 ? best : -1; }

  /* ---- the board layer (vector, display px) ---- */
  const patCache = {};
  function patFor(ink) { if (patCache[ink]) return patCache[ink]; const c = document.createElement("canvas"); c.width = c.height = 8; const q = c.getContext("2d"); q.fillStyle = LB.INKS[ink].c; q.fillRect(0, 0, 8, 8);
    q.strokeStyle = ink === "brass" ? "rgba(42,28,10,.55)" : "rgba(241,232,208,.6)"; q.fillStyle = q.strokeStyle; q.lineWidth = 1.2;
    if (ink === "red") { q.beginPath(); q.moveTo(-2, 2); q.lineTo(2, -2); q.moveTo(0, 6); q.lineTo(6, 0); q.moveTo(4, 8); q.lineTo(8, 4); q.stroke(); }
    else if (ink === "blue") { q.beginPath(); q.arc(2, 2, 1.1, 0, 7); q.arc(6, 6, 1.1, 0, 7); q.fill(); }
    else if (ink === "green") { q.beginPath(); q.moveTo(0, 0); q.lineTo(8, 8); q.moveTo(8, 0); q.lineTo(0, 8); q.stroke(); }
    else if (ink === "brass") { q.beginPath(); q.moveTo(0, 6); q.lineTo(4, 2); q.lineTo(8, 6); q.stroke(); }
    else if (ink !== "black") { q.fillRect(0, 0, 3, 3); q.fillRect(4, 4, 3, 3); }
    return patCache[ink] = g.createPattern(c, "repeat"); }
  function topPts(L, z = 3, ins = .12) { const a0 = L.a0 + ins, b0 = L.b0 + ins, a1 = L.a1 - ins, b1 = L.b1 - ins; return [S(a0, b0, z), S(a1, b0, z), S(a1, b1, z), S(a0, b1, z)]; }
  function path(pts) { g.beginPath(); g.moveTo(...pts[0]); pts.slice(1).forEach(p => g.lineTo(...p)); g.closePath(); }
  function plinthOutline(L) { const T = topPts(L), B = [S(L.a0 + .12, L.b1 - .12, 0), S(L.a1 - .12, L.b1 - .12, 0), S(L.a1 - .12, L.b0 + .12, 0)];
    g.beginPath(); g.moveTo(...T[0]); T.slice(1).forEach(p => g.lineTo(...p)); g.closePath(); g.moveTo(...T[3]); g.lineTo(...B[0]); g.lineTo(...B[1]); g.lineTo(...B[2]); g.lineTo(...T[1]); g.moveTo(...T[2]); g.lineTo(...B[1]); }
  function glowLot(L, a = 1) { g.save(); g.globalAlpha = a; g.lineJoin = "round"; path(topPts(L)); g.fillStyle = "rgba(255,226,150,.2)"; g.fill();
    plinthOutline(L); g.shadowColor = "rgba(255,200,96,.95)"; g.shadowBlur = 16; g.lineWidth = 3; g.strokeStyle = "rgba(255,222,140,.9)"; g.stroke(); g.shadowBlur = 0; g.lineWidth = 1.3; g.strokeStyle = "#fff4cc"; g.stroke(); g.restore(); }
  function ringLot(L, col, wd = 2, dash = null, a = 1) { g.save(); g.globalAlpha = a; g.lineJoin = "round"; const T = topPts(L, 3, -.08);
    path(T); g.lineWidth = wd + 3; g.strokeStyle = "rgba(251,246,230,.95)"; if (dash) g.setLineDash(dash); g.stroke(); path(T); g.lineWidth = wd; g.strokeStyle = col; g.stroke(); g.restore(); }
  function flag(X, Y, s, ink, t) { const h = 22 * s, fw = 16 * s, fh = 10 * s, wv = LB.reduced() ? 0 : Math.sin(t / 520 + X * .013) * 1.3 * s; g.save();
    g.fillStyle = "rgba(20,14,8,.35)"; g.beginPath(); g.ellipse(X + s, Y + s, 3.2 * s, 1.6 * s, 0, 0, 7); g.fill();
    g.strokeStyle = "#231a14"; g.lineWidth = 2.2 * s; g.lineCap = "round"; g.beginPath(); g.moveTo(X, Y); g.lineTo(X, Y - h); g.stroke();
    g.translate(X, Y - h + s); g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(fw * .5, -1.6 * s + wv, fw, wv * .6); g.lineTo(fw * .72, fh * .5 + wv * .7); g.lineTo(fw, fh + wv); g.quadraticCurveTo(fw * .5, fh - 1.2 * s + wv * .6, 0, fh); g.closePath();
    g.fillStyle = LB.INKS[ink].c; g.fill(); g.save(); g.clip(); g.fillStyle = patFor(ink); g.globalAlpha = .9; g.fillRect(0, -4 * s, fw, fh + 8 * s); g.restore(); g.lineWidth = 1.1 * s; g.strokeStyle = "rgba(18,12,6,.9)"; g.stroke();
    g.setTransform(K, 0, 0, K, 0, 0); g.fillStyle = "#e2c375"; g.strokeStyle = "#3d2b0e"; g.lineWidth = .8 * s; g.beginPath(); g.arc(X, Y - h - 1.2 * s, 2.1 * s, 0, 7); g.fill(); g.stroke(); g.restore(); }
  function pips(X, Y, s, lv, next) { const r = 2.6 * s, sp = 7.2 * s, wd = sp * 4 + 2 * s, h = r * 2 + 4 * s; g.save();
    g.fillStyle = "rgba(28,20,12,.85)"; g.beginPath(); g.roundRect(X - wd / 2, Y - h / 2, wd, h, h / 2); g.fill(); g.lineWidth = .8 * s; g.strokeStyle = "rgba(232,205,131,.6)"; g.stroke();
    for (let k = 0; k < 4; k++) { const cx = X - sp * 1.5 + k * sp; g.beginPath(); g.arc(cx, Y, r, 0, 7); if (k < lv) { g.fillStyle = "#f0d27e"; g.fill(); } else { g.lineWidth = 1 * s; g.strokeStyle = "rgba(240,220,170,.55)"; if (next && k === lv) g.setLineDash([1.6 * s, 1.4 * s]); g.stroke(); g.setLineDash([]); } } g.restore(); }
  function disc(X, Y, rx, n, hi) { const ry = rx * .72; g.save(); g.fillStyle = "rgba(24,16,8,.38)"; g.beginPath(); g.ellipse(X, Y + rx * .2, rx * 1.04, ry * 1.02, 0, 0, 7); g.fill();
    const gr = g.createLinearGradient(0, Y - ry, 0, Y + ry); if (hi) { gr.addColorStop(0, "#fff0b8"); gr.addColorStop(.5, "#e2bc62"); gr.addColorStop(1, "#a5802f"); } else { gr.addColorStop(0, "#e2c985"); gr.addColorStop(.5, "#b89443"); gr.addColorStop(1, "#7f6127"); }
    g.fillStyle = gr; g.beginPath(); g.ellipse(X, Y, rx, ry, 0, 0, 7); g.fill(); g.lineWidth = Math.max(1, rx * .1); g.strokeStyle = "#33240c"; g.stroke();
    g.fillStyle = "#24180a"; g.font = `${(rx * 1.1).toFixed(1)}px "IM Fell English SC", Georgia, serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(String(n), X, Y + rx * .07); g.restore(); }
  function marker(kind, X, Y, s, t) { const b = LB.reduced() ? 0 : Math.round(Math.sin(t / 318) * 2); const u = Math.max(2, Math.round(s * 1.5)); g.save(); g.translate(Math.round(X), Math.round(Y + b));
    const R = (x, y, ww, hh, c) => { g.fillStyle = c; g.fillRect(x * u, y * u, ww * u, hh * u); };
    if (kind === "strike") { R(0, -14, 1, 14, "#4b3a2a"); R(-4, -16, 9, 6, "#1d1c18"); R(-3, -15, 7, 4, "#f4ecd6"); R(-2, -14, 5, 1, "#a3271f"); R(-2, -12, 3, 1, "#2b2a26"); }
    else { R(-1, -16, 1, 16, "#c09a3c"); R(-1, -16, 10, 1, "#c09a3c"); R(7, -15, 1, 6, "#3d2b0e"); R(6, -9, 3, 2, "#5a4030"); R(-3, -1, 5, 1, "#3d2b0e"); R(0, -16, 1, 1, "#f0d892"); }
    g.restore(); }
  function hatch(L) { const T = topPts(L); g.save(); path(T); g.clip(); g.fillStyle = "rgba(163,39,31,.16)"; g.fill(); g.strokeStyle = "rgba(163,39,31,.75)"; g.lineWidth = 2;
    const [x0, y0] = T[0], [x2, y2] = T[2]; for (let d = -120; d < 120; d += 8) { g.beginPath(); g.moveTo(x0 - 60 + d, y2 + 30); g.lineTo(x0 + 60 + d, y0 - 60); g.stroke(); } g.restore(); }
  function mSeal(X, Y, s) { g.save(); g.translate(X, Y); g.rotate(-.2); g.fillStyle = "rgba(251,246,230,.92)"; g.strokeStyle = "#a3271f"; g.lineWidth = 1.6 * s; g.beginPath(); g.roundRect(-6 * s, -7 * s, 12 * s, 13 * s, 2 * s); g.fill(); g.stroke();
    g.fillStyle = "#a3271f"; g.font = `${(12 * s).toFixed(1)}px "Special Elite", monospace`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("M", 0, .5 * s); g.restore(); }

  function tokPos(k, t) { const tk = st.toks[k]; if (st.walk && st.walk.k === k) return st.walk.pos(t); const L = lotOf[tk.sq]; return L ? [...L.tok, 0] : [0, 0, 0, 0]; }
  function drawTokens(t) { const at = {}; st.toks.forEach((tk, k) => { if (st.walk && st.walk.k === k) return; (at[tk.sq] = at[tk.sq] || []).push(k); });
    const order = st.toks.map((tk, k) => k).sort((a, b) => { const pa = tokPos(a, t), pb = tokPos(b, t); return (pa[0] + pa[1]) - (pb[0] + pb[1]); });
    const sc = Math.max(1, Math.round(cam.z * .95));
    order.forEach(k => { const tk = st.toks[k], [x, y, z, hop] = tokPos(k, t); let [sx, sy] = S(x, y, z); const grp = at[tk.sq]; if (grp && grp.length > 1) sx += (grp.indexOf(k) - (grp.length - 1) / 2) * Math.max(6, sc * 3);
      const sp = LB.token.sprite(tk.ink), wd = sp.width * sc, ht = sp.height * sc, squash = st.walk && st.walk.k === k && st.walk.squash(t) ? sc * 2 : 0;
      if (tk.selected) { g.save(); g.strokeStyle = "#fbf6e6"; g.lineWidth = 4; g.beginPath(); g.ellipse(sx, sy, wd * .55, wd * .22, 0, 0, 7); g.stroke(); g.strokeStyle = "#2a3f6b"; g.lineWidth = 2; g.stroke(); g.restore(); }
      if (tk.hover) { g.save(); g.shadowColor = "rgba(255,214,120,.95)"; g.shadowBlur = 10; }
      g.imageSmoothingEnabled = false; g.drawImage(sp, Math.round(sx - wd / 2), Math.round(sy - ht + sc * 2 - (hop || 0) * cam.z + squash), wd, ht - squash);
      if (tk.hover) g.restore();
      if (tk.ink === st.you && !st.walk) { const b = LB.reduced() ? 0 : Math.round(Math.sin(t / 318) * 1.5) * sc * .5, cy = sy - ht - 6 * sc / 2 + b; g.fillStyle = "#e8cd83"; g.strokeStyle = "#3d2b0e"; g.lineWidth = 1.2;
        g.beginPath(); g.moveTo(sx - 4 * sc * .7, cy - 4 * sc * .7); g.lineTo(sx + 4 * sc * .7, cy - 4 * sc * .7); g.lineTo(sx, cy + 1.5 * sc); g.closePath(); g.fill(); g.stroke(); }
      if (tk.acting) { g.save(); g.fillStyle = LB.INKS[tk.ink].c; g.shadowColor = LB.INKS[tk.ink].c; g.shadowBlur = 8; g.beginPath(); g.arc(sx + wd * .5, sy - ht, 3.5, 0, 7); g.fill(); g.restore(); } }); }
  function drawPreview(t) { const pv = st.prev; if (!pv) return; const p = LB.reduced() ? 1 : clamp((t - st.prevT) / 300, 0, 1), col = LB.INKS[pv.ink].c;
    g.save(); g.lineCap = "round"; let passes = false;
    for (let s = 1; s <= pv.n; s++) { if (s / pv.n > p + .001 && p < 1) break; const a = lotOf[(pv.from + s - 1) % 40], b = lotOf[(pv.from + s) % 40]; if ((pv.from + s) % 40 === 0) passes = true;
      if (!a || !b) continue; if (st.walk && s <= st.walk.done) continue; const [x0, y0] = S(a.tok[0], a.tok[1], a.tok[2]), [x1, y1] = S(b.tok[0], b.tok[1], b.tok[2]), mx = (x0 + x1) / 2, my = (y0 + y1) / 2 - 10 - cam.z * 3;
      g.setLineDash([5, 5]); g.lineWidth = 5; g.strokeStyle = "rgba(20,14,8,.55)"; g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(mx, my, x1, y1); g.stroke();
      g.lineWidth = 2.6; g.strokeStyle = "#fbf6e6"; g.stroke(); g.setLineDash([]);
      if (s < pv.n) { g.fillStyle = col; g.strokeStyle = "#fbf6e6"; g.lineWidth = 1.5; g.beginPath(); g.ellipse(x1, y1, 3.4, 2.4, 0, 0, 7); g.fill(); g.stroke(); } }
    if (p >= 1) { const D = lotOf[(pv.from + pv.n) % 40]; if (D) { ringLot(D, col, 2.5, [7, 5]); const [x, y] = S(D.tok[0], D.tok[1], D.tok[2]);
        g.font = `22px "IM Fell English SC", Georgia, serif`; g.textAlign = "center"; g.textBaseline = "middle"; const txt = "+" + pv.n, tw2 = g.measureText(txt).width + 18;
        g.fillStyle = "rgba(20,14,8,.4)"; g.beginPath(); g.roundRect(x - tw2 / 2 + 2, y - 54, tw2, 28, 3); g.fill(); g.fillStyle = "#fbf6e6"; g.beginPath(); g.roundRect(x - tw2 / 2, y - 56, tw2, 28, 3); g.fill();
        g.strokeStyle = col; g.lineWidth = 2; g.stroke(); g.fillStyle = col; g.fillText(txt, x, y - 41); g.beginPath(); g.moveTo(x - 6, y - 28); g.lineTo(x + 6, y - 28); g.lineTo(x, y - 20); g.closePath(); g.fill(); }
      if (passes && (pv.from + pv.n) % 40 !== 0) { const C = lotOf[0]; const [x, y] = S(C.tok[0], C.tok[1], C.tok[2]); g.font = `16px "Special Elite", monospace`; g.textAlign = "center"; const s2 = "stipend +ƒ150 ▲", tw3 = g.measureText(s2).width + 16;
        g.fillStyle = "#fbf6e6"; g.beginPath(); g.roundRect(x - tw3 / 2, y + 14, tw3, 24, 2); g.fill(); g.strokeStyle = "#2f6b3f"; g.lineWidth = 1.5; g.stroke(); g.fillStyle = "#2f6b3f"; g.textBaseline = "middle"; g.fillText(s2, x, y + 26.5); } }
    g.restore(); }
  function render(t) { if (!alive) return;
    if (tw) { const u = clamp((t - tw.t0) / tw.ms, 0, 1), e = eStd(u); cam.x = lerp(tw.x0, tw.x, e); cam.y = lerp(tw.y0, tw.y, e); cam.z = tw.z0 * Math.pow(tw.z / tw.z0, e); if (u >= 1) { tw = null; clampCam(); } changed(); }
    if (follow != null && st.walk && st.walk.k === follow) { const [x, y, z] = tokPos(follow, t), [px2, py2] = P(x, y, z); cam.x = lerp(cam.x, px2, .12); cam.y = lerp(cam.y, py2, .12); changed(); }
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = layout === "board" ? PAL.water : PAL.road2; g.fillRect(0, 0, cv.width, cv.height); g.imageSmoothingEnabled = false;
    const zz = cam.z * K; g.setTransform(zz, 0, 0, zz, Math.round((vw / 2 - cam.x * cam.z) * K), Math.round((vh / 2 - cam.y * cam.z) * K)); g.drawImage(world, 0, 0);
    if (layout === "board" && !LB.reduced()) { g.fillStyle = "rgba(220,240,240,.5)"; shim.forEach(([gx, gy, ph]) => { const a = Math.sin(t / 700 + ph) ; if (a < .4) return; const [x, y] = P(gx, gy); g.fillRect(Math.round(x + Math.sin(t / 1300 + ph) * 2), Math.round(y), 3, 1); }); }
    g.setTransform(K, 0, 0, K, 0, 0); g.imageSmoothingEnabled = true;
    const s = clamp(cam.z / 2.2, .7, 1.6);
    lots.forEach(L => { const i = L.sq, e = st.ex[i] || {}, f = st.forced[i] || {};
      if (e.mortgaged) hatch(L);
      const own = st.own[i]; const T = topPts(L);
      if (own && LB.ownable(i)) { const [lx, ly] = S(L.a0 + .45, L.b1 - .45, 3); flag(lx, ly, s, own, t); if (L.q.ward >= 0) { const [rx, ry] = S(L.a1 - .5, L.b0 + .5, 3); pips(rx, ry, s * .9, st.lv[i] || 0, e.building); } }
      if (e.mortgaged) { const [mx, my] = S(L.a1 - .35, L.b1 - .35, 3); mSeal(mx, my, s); }
      if (e.event || e.building) { const hh = [8, 18, 26, 34, 52][st.lv[i] || 0] + (e.building ? 6 : 0); const [ex2, ey2] = S(L.a0 + 1, L.b0 + 1, hh + 2); marker(e.event === "strike" ? "strike" : "crane", ex2, ey2, s, t); } });
    lots.forEach(L => { const i = L.sq, f = st.forced[i] || {};
      if (i === st.hover || f.hover) glowLot(L, 1);
      if (i === st.focus || f.focus) { glowLot(L, .8); ringLot(L, "#2a3f6b", 2.5); }
      if (i === st.sel || f.sel) { const el = t - (f.sel ? 1e9 : st.selT), a = LB.reduced() || el > 1600 ? 1 : .55 + .45 * Math.cos(el / 1600 * Math.PI * 4); ringLot(L, "#2a3f6b", 3.4, null, a); }
      if (f.dest) ringLot(L, LB.INKS[f.dest].c, 2.5, [7, 5]); });
    lots.forEach(L => { const [x, y] = S(L.tok[0], L.tok[1], L.tok[2]); if (layout === "board" || opt.discs) disc(x, y, clamp(7 * cam.z / 1.6, 8, 15), L.sq, L.sq === st.hover || L.sq === st.focus); });
    drawPreview(t); drawTokens(t);
    if (opt.after) opt.after(g, api, t); }
  function loop(t) { if (!alive) return; raf = requestAnimationFrame(loop); if (host.offsetParent === null) return; render(t); }

  const api = {cv, cam, FIT, st, lots, host, S, P,
    resize(k) { const nw = host.clientWidth, nh = host.clientHeight; if (!nw || !nh) return; vw = nw; vh = nh; K = (k || 1) * (devicePixelRatio || 1); cv.width = Math.round(vw * K); cv.height = Math.round(vh * K); cv.style.width = vw + "px"; cv.style.height = vh + "px";
      const wasFit = Math.abs(cam.z - FIT.z) < .01; fit(); if (wasFit || !api._init) { cam.x = FIT.x; cam.y = FIT.y; cam.z = FIT.z; api._init = true; } clampCam(); changed(); },
    render, repaint: paintWorld,
    hover(i, src) { if (st.hover === i) return; st.hover = i; host.classList.toggle("over", i >= 0); opt.onHover && opt.onHover(i, src || "city"); },
    focus(i) { st.focus = i; },
    select(i, {fly = true, quiet = false} = {}) { st.sel = i; st.selT = now(); if (i >= 0 && fly) api.flyTo(i); if (!quiet && i >= 0) sfx.paper(.7); opt.onSelect && opt.onSelect(i, api); },
    flyTo(i, z) { const L = lotOf[i]; if (!L) return; const [x, y] = P(L.a0 + 1, L.b0 + 1, 14); camTo(x, y, z || Math.max(cam.z, FIT.z * 2), 420); },
    home(ms = 420) { camTo(FIT.x, FIT.y, FIT.z, ms); },
    zoom(f, ms = 300) { camTo(cam.x, cam.y, clamp(cam.z * f, FIT.z, Z_MAX()), ms); },
    isHome() { return Math.abs(cam.z - FIT.z) < .02 && Math.abs(cam.x - FIT.x) < 3 && Math.abs(cam.y - FIT.y) < 3 && !tw; },
    zoomLevel() { return cam.z / FIT.z; }, maxed() { return cam.z >= Z_MAX() - .01; }, fitted() { return cam.z <= FIT.z + .01; },
    findToken(k) { const [x, y, z] = tokPos(k, now()), [px2, py2] = P(x, y, z); camTo(px2, py2 - 10, Math.max(cam.z, FIT.z * 2.2), 420); },
    follow(k) { follow = k; tw = null; }, following: () => follow,
    set(i, o = {}) { if ("ink" in o) { if (o.ink) st.own[i] = o.ink; else delete st.own[i]; } if ("level" in o) st.lv[i] = o.level; st.ex[i] = Object.assign(st.ex[i] || {}, o); paintWorld(); },
    tokens(list) { st.toks = list; },
    preview(from, n, ink = st.you) { st.prev = n ? {from, n, ink} : null; st.prevT = now(); },
    clearPreview() { st.prev = null; },
    walk(k, from, n, {step = 140} = {}) { return new Promise(res => { if (!n) { res(); return; } const t0 = now(), seq = []; for (let s = 0; s <= n; s++) seq.push(lotOf[(from + s) % 40]);
      st.walk = {k, done: 0, pos(t) { const el = (t - t0) / step, i = Math.min(n - 1, Math.floor(el)), f = clamp(el - i, 0, 1); this.done = Math.min(n, Math.floor(el)); const A = seq[i].tok, B = seq[i + 1].tok;
          return [lerp(A[0], B[0], f), lerp(A[1], B[1], f), lerp(A[2], B[2], f), Math.sin(Math.PI * f) * 5]; }, squash(t) { const el = (t - t0) / step, f = el - Math.floor(el); return f < .14 && el > .5; }};
      let last = -1; const tick = () => { const el = (now() - t0) / step, i = Math.floor(el); if (i !== last && i > 0 && i <= n) { last = i; } if (el >= n) { st.walk = null; res(); return; } requestAnimationFrame(tick); };
      if (LB.reduced()) { st.walk = null; setTimeout(res, 60); return; } requestAnimationFrame(tick); }); },
    screenOf(i, z = 14) { const L = lotOf[i]; if (!L) return null; const [x, y] = S(L.a0 + 1, L.b0 + 1, z); return {x, y, vw, vh}; },
    pick, destroy() { alive = false; cancelAnimationFrame(raf); cv.remove(); }
  };
  /* ---- input: drag 5 px to pan, wheel / pinch to zoom, hover, click to select and fly ---- */
  let drag = null; const ptOf = e => { const r = host.getBoundingClientRect(); return [(e.clientX - r.left) * vw / r.width, (e.clientY - r.top) * vh / r.height]; };
  host.addEventListener("pointerdown", e => { if (e.button !== 0 || e.target !== cv) return; const [x, y] = ptOf(e); drag = {x, y, cx: cam.x, cy: cam.y, moved: false, id: e.pointerId}; });
  host.addEventListener("pointermove", e => { const [x, y] = ptOf(e);
    if (drag) { const dx = x - drag.x, dy = y - drag.y; if (!drag.moved && dx * dx + dy * dy > 25 && opt.pan !== false) { drag.moved = true; host.classList.add("drag"); try { host.setPointerCapture(drag.id); } catch (_) {} tw = null; follow = null; api.hover(-1); opt.onLetGo && opt.onLetGo(); }
      if (drag.moved) { cam.x = drag.cx - dx / cam.z; cam.y = drag.cy - dy / cam.z; clampCam(); changed(); } return; }
    if (e.target === cv) api.hover(pick(x, y), "city"); });
  host.addEventListener("pointerup", e => { if (!drag) return; const d = drag; drag = null; host.classList.remove("drag"); if (!d.moved && e.target === cv) { const [x, y] = ptOf(e); const i = pick(x, y); if (i >= 0) api.select(i, {fly: opt.fly !== false}); else sfx.knock(); } });
  host.addEventListener("pointerleave", () => { if (!drag) api.hover(-1); });
  host.addEventListener("wheel", e => { if (opt.zoom === false) return; e.preventDefault(); const [sx, sy] = ptOf(e); const [wx, wy] = fromS(sx, sy); tw = null; follow = null;
    const f = Math.exp(-clamp(e.deltaY, -120, 120) * (e.ctrlKey ? .01 : .0022)); cam.z = clamp(cam.z * f, FIT.z, Z_MAX()); cam.x = wx - (sx - vw / 2) / cam.z; cam.y = wy - (sy - vh / 2) / cam.z; clampCam(); changed(); }, {passive: false});
  paintWorld(); api.resize(1); raf = requestAnimationFrame(loop);
  return api; } };
})();

/* =====================================================================
   F11. LISTS & LEDGER TABLES · window.LLLedger (LL.ledger) · from components/lists-tables.html
   ===================================================================== */
(() => {
"use strict";
const L = window.LLLedger = window.LLLedger || {};
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const K = () => window.Kit || null;
const RMQ = matchMedia("(prefers-reduced-motion: reduce)");
const reduced = () => RMQ.matches || !!(K() && K().reduced);
const later = (f, ms) => setTimeout(f, ms);
let seq = 0;
L.$ = $; L.$$ = $$; L.esc = esc; L.reduced = reduced;

/* ---------------------------------------------------------------------
   1. SOUND. New voices for this family (§3.5 recipes); everything else falls back to Kit.sfx.
      Throttles (§3.7): no voice repeats under 35 ms; at most 3 voices start in any 100 ms.
   --------------------------------------------------------------------- */
const AUD = () => { const A = K() && K().audio; return A && A.c && !A.muted && A.noise && A.sfx ? A : null; };
const lastAt = {}; let burst = [];
function gate(name, gap = 35) {
  const now = performance.now(); if (now - (lastAt[name] || 0) < gap) return false;
  burst = burst.filter(t => now - t < 100); if (burst.length >= 3) return false;
  burst.push(now); lastAt[name] = now; return true;
}
const rnd = (a, b) => a + Math.random() * (b - a), vary = () => rnd(.96, 1.04), gainVar = () => rnd(.84, 1.19);
function nz(A, t, dur, type, f, q, peak) {
  const c = A.c, s = c.createBufferSource(); s.buffer = A.noise;
  const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.setValueAtTime(f, t); fl.Q.value = q;
  const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak * gainVar(), t + Math.min(.004, dur / 4)); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
  s.connect(fl); fl.connect(g); g.connect(A.sfx); s.start(t, Math.random() * 1.4, dur + .05); return fl;
}
function tn(A, t, type, f0, f1, dur, peak) {
  const c = A.c, o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + .003); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
  o.connect(g); g.connect(A.sfx); o.start(t); o.stop(t + dur + .05);
}
const voice = (name, gap, fn) => (...a) => { const A = AUD(); if (!A || !gate(name, gap)) return; fn(A, A.c.currentTime + .003, ...a); };
L.sfx = {
  /* red pencil on paper: a short scratch with a 4 → 3 kHz blip */
  pencil: voice("pencil", 35, (A, t) => { const p = vary(); nz(A, t, .04, "bandpass", 3400 * p, 1.1, .16); tn(A, t, "sine", 4000 * p, 3000 * p, .03, .02); nz(A, t + .028, .03, "bandpass", 2500 * p, 1.4, .07); }),
  /* a light brass seat on release */
  seat: voice("seat", 35, (A, t) => { tn(A, t, "sine", 300 * vary(), 0, .015, .1); nz(A, t, .012, "lowpass", 900, .7, .12); }),
  /* the line-finder sliding on paper: about −34 dB */
  friction: voice("friction", 70, (A, t) => { const f = nz(A, t, .07, "bandpass", 1300, .6, .028); f.frequency.exponentialRampToValueAtTime(1800, t + .06); }),
  /* rows resettling after a sort */
  riffle: voice("riffle", 120, (A, t, n = 6) => { for (let i = 0; i < n; i++) nz(A, t + i * rnd(.018, .03), rnd(.022, .036), "bandpass", rnd(2400, 5200), rnd(.8, 1.4), .1 - i * .01); }),
  /* the carbon unfolding / folding back */
  unfold: voice("unfold", 60, (A, t) => { const f = nz(A, t, .2, "bandpass", 900, .8, .08); f.frequency.exponentialRampToValueAtTime(2800, t + .18); nz(A, t + .16, .02, "bandpass", 3400, 2, .06); }),
  fold: voice("fold", 60, (A, t) => { const f = nz(A, t, .16, "bandpass", 2600, .8, .07); f.frequency.exponentialRampToValueAtTime(900, t + .14); }),
  /* a graphite line drawn through */
  strike: voice("strike", 80, (A, t) => { const f = nz(A, t, .26, "bandpass", 3800, 2, .085); f.frequency.exponentialRampToValueAtTime(2300, t + .24); }),
  /* phosphor: a soft beep (Terminal keys), a relay tick (cursor) */
  beep: voice("beep", 35, (A, t, up = 1) => { tn(A, t, "sine", 1240 * (up ? 1 : .94), 0, .045, .028); }),
  relay: voice("relay", 35, (A, t) => { nz(A, t, .008, "highpass", 3000, .7, .07); tn(A, t, "sine", 3000, 0, .01, .015); })
};
/* L.play(name, …args): this family's voice, else the kit's (tick, click, paper, dial, denied, bell…) */
L.play = (name, ...a) => { if (L.sfx[name]) return L.sfx[name](...a); const k = K(); if (k && k.sfx && k.sfx[name]) k.sfx[name](...a); };

/* ---------------------------------------------------------------------
   2. FIGURES (§7.4, §12.3). One formatter for every amount on paper or glass.
   LLLedger.fmt(n, {dec, sign, cur}) → text   ("−ƒ320", "+ƒ230", "ƒ1,248.00")
   LLLedger.amt(n, {kind:'bal'|'delta'|'plain'|'num', dec, cur, suf, cls, nil}) → HTML
     bal   : a balance. Negative = (ƒ320) ▼ in red ink. Positive keeps invisible ( ) ▼ slots so columns align.
     delta : a change. +ƒ230 ▲ in gain green, −ƒ320 ▼ in red ink.
     plain : −ƒ320 with a true minus, no glyph (prose, tags).
     num   : a count (shares), boxed digits, no currency.
   --------------------------------------------------------------------- */
const MINUS = "−";
const grp = (n, dec) => Math.abs(n).toLocaleString("en-GB", {minimumFractionDigits: dec, maximumFractionDigits: dec});
L.fmt = (n, o = {}) => { const dec = o.dec || 0, z = Math.abs(n) < Math.pow(10, -dec) / 2;
  return (n < 0 && !z ? MINUS : (o.sign && n > 0 ? "+" : "")) + (o.cur === false ? "" : (o.cur || "ƒ")) + grp(n, dec) + (o.suf || ""); };
const box = s => s.replace(/\d/g, d => `<i>${d}</i>`).replace(/,/g, `<span class="k">,</span>`);
L.amt = (n, o = {}) => {
  if (n == null || n === "" || Number.isNaN(+n)) return "";
  n = +n; const kind = o.kind || "bal", dec = o.dec || 0, cur = kind === "num" ? "" : (o.cur != null ? o.cur : "ƒ"), suf = o.suf || "";
  const z = Math.abs(n) < Math.pow(10, -dec) / 2, neg = n < 0 && !z, gain = kind === "delta" && n > 0 && !z;
  const parens = kind === "bal", slot = kind === "bal" || kind === "delta";
  const text = (neg ? "minus " : gain ? "plus " : "") + cur + grp(n, dec) + suf;
  if (z && o.nil !== false && kind !== "num") {
    return `<span class="ll-amt is-nil${o.cls ? " " + o.cls : ""}"><span class="ll-sr">nil</span><span class="ll-amt__v" aria-hidden="true"><span class="dash">—</span>${dec ? `<span class="dec is-ph">.${box("0".repeat(dec))}</span>` : ""}${parens ? `<span class="o is-ph">)</span>` : ""}${slot ? `<span class="g is-ph">▲</span>` : ""}</span></span>`;
  }
  const [ip, dp] = grp(n, dec).split(".");
  const sign = kind === "delta" ? (neg ? MINUS : gain ? "+" : "") : (neg && !parens ? MINUS : "");
  return `<span class="ll-amt ${neg ? "is-neg" : gain ? "is-gain" : "is-pos"}${o.cls ? " " + o.cls : ""}"><span class="ll-sr">${esc(text)}</span><span class="ll-amt__v" aria-hidden="true">`
    + (parens ? `<span class="o${neg ? "" : " is-ph"}">(</span>` : "") + (sign ? `<span class="s">${sign}</span>` : "") + (cur ? `<span class="cur">${esc(cur)}</span>` : "")
    + box(ip) + (dp != null ? `<span class="dec">.${box(dp)}</span>` : "") + (suf ? `<span class="suf">${esc(suf)}</span>` : "")
    + (parens ? `<span class="o${neg ? "" : " is-ph"}">)</span>` : "") + (slot ? `<span class="g${neg || gain ? "" : " is-ph"}">${neg ? "▼" : "▲"}</span>` : "") + `</span></span>`;
};

/* ---------------------------------------------------------------------
   3. PRESS (§2.3, §16): seat on pointerdown with the press sound, commit on pointerup inside, cancel otherwise.
      aria-disabled → refused: a decaying 5 px shake (none under Calm), denied(), and the reason tag.
   --------------------------------------------------------------------- */
const refuse = (el) => {
  L.play("denied");
  if (!reduced() && el.animate) el.animate([{transform:"translateX(0)"},{transform:"translateX(-5px)"},{transform:"translateX(4px)"},{transform:"translateX(-2px)"},{transform:"translateX(0)"}], {duration:300, easing:"ease-out"});
  const k = K(); if (k && k.showTag && el.hasAttribute("data-tip")) k.showTag(el);
};
L.refuse = refuse;
L.press = (el, o = {}) => {
  if (!el || el._llp) return el; el._llp = 1; el._hs = 1;          // _hs: opt out of the kit's hover click (§3.3)
  let armed = false;
  const blocked = () => el.getAttribute("aria-disabled") === "true" || el.dataset.guard === "1";
  const sound = () => typeof o.sound === "function" ? o.sound() : o.sound === false ? 0 : L.play(o.sound || "click");
  const down = () => { if (blocked()) { refuse(el); return false; } armed = true; el.classList.remove("is-up"); el.classList.add("is-down"); sound(); return true; };
  const up = commit => { if (!armed) return; armed = false; el.classList.remove("is-down"); el.classList.add("is-up"); later(() => el.classList.remove("is-up"), 220);
    if (commit && o.onCommit) o.onCommit(el); };
  el.addEventListener("pointerdown", e => { if (e.button !== 0) return; e.stopPropagation(); if (down()) { try { el.setPointerCapture(e.pointerId); } catch (_) {} } });
  el.addEventListener("pointerup", e => { const r = el.getBoundingClientRect(); up(e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom); });
  el.addEventListener("pointercancel", () => up(false));
  el.addEventListener("lostpointercapture", () => { if (armed) up(false); });
  el.addEventListener("keydown", e => { if (e.key !== " " && e.key !== "Enter") return; e.preventDefault(); e.stopPropagation(); if (e.repeat) return; if (down() && e.key === "Enter") up(true); });
  el.addEventListener("keyup", e => { if (e.key === " ") { e.preventDefault(); up(true); } });
  el.addEventListener("click", e => e.preventDefault());
  el._llpress = () => { if (down()) later(() => up(true), 90); };   // programmatic press (Return on a row)
  return el;
};
/* the meaning-change guard (§5.3): ignore input for 350 ms while a label changes */
L.guard = (el, ms = 350) => { el.dataset.guard = "1"; later(() => { delete el.dataset.guard; }, ms); };

/* ---------------------------------------------------------------------
   4. FLIP: rows move by transform only (L4). Measures in stage px so it is right at any window size.
   --------------------------------------------------------------------- */
const scaleOf = el => { const r = el.getBoundingClientRect(); return el.offsetHeight ? r.height / el.offsetHeight : 1; };
function flip(els, mutate, o = {}) {
  if (reduced()) { mutate(); return; }
  const tops = new Map(els.map(e => [e, e.getBoundingClientRect().top]));
  mutate();
  const k = els[0] ? scaleOf(els[0]) || 1 : 1, moving = [];
  els.forEach(e => { if (!e.isConnected || e.hidden) return; const dy = (tops.get(e) - e.getBoundingClientRect().top) / k; if (Math.abs(dy) > .5) moving.push([e, dy]); });
  const n = moving.length, step = n > 1 ? Math.min(40, 300 / (n - 1)) : 0;
  moving.forEach(([e, dy], i) => e.animate([{transform:`translateY(${dy}px)`}, {transform:"none"}],
    {duration:o.dur || 300, easing:o.ease || "cubic-bezier(.4,0,.2,1)", delay:o.stagger ? Math.round(i * step) : 0, fill:"backwards"}));
}
L.flip = flip;

/* ---------------------------------------------------------------------
   5. SMALL DRAWINGS
   --------------------------------------------------------------------- */
const SVG = {
  tick:`<svg class="ll-lmark" viewBox="0 0 34 30" aria-hidden="true"><path d="M3 17 C6 18.5 8.5 21 10.5 25.5 C14 15 20.5 7.5 31 2.5"/></svg>`,
  change:`<svg class="ll-ltick" viewBox="0 0 16 12" aria-hidden="true"><path d="M2 7 L6 10.5 L14 1.5"/><path d="M1.5 9.5 L4 11.5" opacity=".6"/></svg>`,
  fold:`<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M4 2 L10.5 7 L4 12Z" fill="currentColor"/></svg>`,
  go:`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12 H18"/><path d="M13 6.5 L18.5 12 L13 17.5"/></svg>`,
  sort:`<svg viewBox="0 0 14 20" aria-hidden="true"><path class="up" d="M7 1.5 L12.5 8 H1.5Z"/><path class="dn" d="M7 18.5 L12.5 12 H1.5Z"/></svg>`
};
L.SVG = SVG;

/* ---------------------------------------------------------------------
   6. EMPTY STATE (§9.10). LLLedger.empty({art, kicker, title, text, note, action:{label, key, tip, onCommit}}) → element
      Vignettes: LLLedger.ART.estate | market | debts | deals | post | schedule (engraved line art, currentColor).
   --------------------------------------------------------------------- */
const hatch = (x0, y0, x1, y1, n, ang = 0) => { let d = ""; for (let i = 0; i <= n; i++) { const t = i / n; d += `M${(x0 + (x1 - x0) * t).toFixed(1)} ${y0} l${ang} ${y1 - y0} `; } return d; };
L.ART = {
  /* a key board with empty hooks */
  estate:`<svg viewBox="0 0 120 120" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
    <path d="M18 22 H102 V96 H18Z"/><path d="M23 27 H97 V91 H23Z" stroke-width=".8"/><path d="${hatch(24, 28, 96, 90, 24, -6)}" stroke-width=".45" opacity=".55"/>
    <path d="M42 22 L60 8 L78 22"/><circle cx="60" cy="8" r="2.6"/>
    ${[38, 60, 82].map(x => `<path d="M${x} 44 v6 a4 4 0 1 0 8 0" /><circle cx="${x}" cy="42" r="2" fill="currentColor"/>`).join("")}
    ${[38, 60, 82].map(x => `<path d="M${x} 70 v6 a4 4 0 1 0 8 0" /><circle cx="${x}" cy="68" r="2" fill="currentColor"/>`).join("")}
    <path d="M30 104 H90" stroke-width=".9"/><path d="M40 109 H80" stroke-width=".7"/></svg>`,
  /* a share certificate with nothing filled in */
  market:`<svg viewBox="0 0 120 120" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 26 H108 V94 H12Z"/><path d="M17 31 H103 V89 H17Z" stroke-width=".7"/>
    <path d="M12 26 q6 6 0 12 M108 26 q-6 6 0 12 M12 94 q6 -6 0 -12 M108 94 q-6 -6 0 -12" stroke-width=".9"/>
    <circle cx="36" cy="60" r="13"/>${Array.from({length: 12}, (_, i) => { const a = i * Math.PI / 6; return `<path d="M${(36 + Math.cos(a) * 5).toFixed(1)} ${(60 + Math.sin(a) * 5).toFixed(1)} L${(36 + Math.cos(a) * 11).toFixed(1)} ${(60 + Math.sin(a) * 11).toFixed(1)}" stroke-width=".6"/>`; }).join("")}
    <path d="M58 44 H94" stroke-width="2.2"/><path d="M58 56 H94 M58 64 H90 M58 72 H84" stroke-width=".8" stroke-dasharray="2 3"/>
    <path d="M30 94 l-4 16 l10 -6 l10 6 l-4 -16" stroke-width="1.2"/></svg>`,
  /* a balance with its pans level */
  debts:`<svg viewBox="0 0 120 120" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
    <path d="M60 18 V98"/><circle cx="60" cy="16" r="3"/><path d="M22 32 H98"/><path d="M46 98 H74 L80 106 H40Z"/>
    <path d="M28 32 L16 62 M28 32 L40 62 M92 32 L80 62 M92 32 L104 62" stroke-width=".9"/>
    <path d="M12 62 H44 Q28 76 12 62Z"/><path d="M76 62 H108 Q92 76 76 62Z"/>
    <path d="${hatch(16, 64, 40, 70, 8, 2)}" stroke-width=".45" opacity=".6"/><path d="${hatch(80, 64, 104, 70, 8, 2)}" stroke-width=".45" opacity=".6"/>
    <path d="M54 40 H66 V46 H54Z" stroke-width=".9"/></svg>`,
  /* two pens crossed over a blank contract */
  deals:`<svg viewBox="0 0 120 120" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
    <path d="M28 14 H86 L96 24 V106 H28Z"/><path d="M86 14 V24 H96" stroke-width="1"/>
    <path d="M38 34 H84 M38 42 H84 M38 50 H76" stroke-width=".8" stroke-dasharray="2 3"/><path d="M38 86 H58 M68 86 H88" stroke-width=".9"/>
    <path d="M14 104 L64 62 l5 -1 l-1 5 L18 108Z" stroke-width="1.2"/><path d="M106 104 L56 62 l-5 -1 l1 5 L102 108Z" stroke-width="1.2"/></svg>`,
  /* an empty letter rack */
  post:`<svg viewBox="0 0 120 120" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
    <path d="M14 40 H106 V98 H14Z"/><path d="M14 58 H106 M14 78 H106" stroke-width=".9"/><path d="M44 40 V98 M76 40 V98" stroke-width=".9"/>
    <path d="${hatch(16, 42, 104, 96, 30, -5)}" stroke-width=".4" opacity=".5"/>
    <path d="M38 22 H82 V34 H38Z" stroke-width="1.1"/><path d="M38 22 L60 30 L82 22" stroke-width=".9"/></svg>`,
  /* a diary leaf */
  schedule:`<svg viewBox="0 0 120 120" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
    <path d="M20 24 H100 V104 H20Z"/><path d="M20 40 H100" stroke-width="1.1"/>${[34, 50, 66, 82].map(x => `<path d="M${x} 16 V30"/>`).join("")}
    ${[52, 64, 76, 88].map(y => `<path d="M28 ${y} H92" stroke-width=".7" stroke-dasharray="2 3"/>`).join("")}</svg>`
};
L.empty = (o = {}) => {
  const el = document.createElement("div"); el.className = "ll-empty";
  el.innerHTML = `<div class="ll-empty__art" aria-hidden="true">${L.ART[o.art] || L.ART.estate}</div>`
    + (o.kicker ? `<div class="ll-empty__k">${esc(o.kicker)}</div>` : "")
    + `<h4 class="ll-empty__t">${esc(o.title || "Nothing here yet")}</h4>`
    + `<p class="ll-empty__p">${o.html || esc(o.text || "")}</p>`
    + (o.action ? `<div class="ll-empty__act on-paper"><button class="ll-btn ll-btn--sm${o.action.secondary ? " ll-btn--secondary" : ""}" type="button"${o.action.id ? ` id="${esc(o.action.id)}"` : ""}${o.action.tip ? ` data-tip="${esc(o.action.label)}" data-tip-d="${esc(o.action.tip)}"` : ""}>${esc(o.action.label)}${o.action.key ? ` <kbd class="ll-keycap">${esc(o.action.key)}</kbd>` : ""}</button></div>` : "")
    + (o.note ? `<span class="ll-empty__note" aria-hidden="true">${esc(o.note)}</span>` : "");
  const b = el.querySelector(".ll-btn"); if (b) L.press(b, {sound: "clunk", onCommit: () => o.action.onCommit && o.action.onCommit(b)});
  return el;
};

/* ---------------------------------------------------------------------
   7. THE LEDGER. LLLedger.ledger(el, spec) → controller
   spec = {
     id, label,                                   // label: the accessible name ("Shares you hold")
     columns:[{key, label, type:'text'|'code'|'date'|'money'|'num'|'custom', w:'1fr'|'140px', align:'l'|'r'|'c',
               dec, kind, sort:true, sortBy:row=>value, sub:row=>text, render:row=>html, tip:row=>text, cls}],
     rows:[{id, c:{key:value}, label, detail:html|row=>html, state:{pencil, struck:'reason', muted:'reason', mortgaged, changed, paid, next, note},
            go:{label, tip, disabled:'reason'}}],
     go:{label:'Open', icon},                     // adds the brass arrow column; rows can override with row.go
     select:'single'|'multi'|'none', expandOnSelect:false, selected:[ids], open:[ids],
     sort:{key, dir:'asc'|'desc'}, totals:[{label, c:{key:value}, kind:'total'|'sub'}], brought:{label, c},
     empty:{art, title, text, action}, height:px (scroll well), minRows:n (ruled empty lines), compact:false, sheet:true,
     onSelect(ids, ctl), onActivate(row, ctl), onSort(key, dir), onExpand(id, open)
   }
   Keyboard (one Tab stop, roving): ↑ ↓ lines (↑ from the first line goes up to the heads) · Home End · PageUp PageDown
     Space select · Return press the line's arrow plate · → unfold the carbon · ← fold it.  In the heads: ← → move, Space/Return sort, ↓ back.
   Events on el: ll-select {ids}, ll-activate {id}, ll-sort {key, dir}, ll-expand {id, open}
   --------------------------------------------------------------------- */
const NUMERIC = t => t === "money" || t === "num" || t === "pct";
const colW = c => c.w || (c.type === "money" ? "160px" : c.type === "num" ? "100px" : c.type === "code" ? "96px" : c.type === "date" ? "130px" : "minmax(0,1fr)");
const colAlign = c => c.align || (NUMERIC(c.type) ? "r" : "l");
const sortVal = (c, r) => c.sortBy ? c.sortBy(r) : r.c[c.key];

L.ledger = (el, spec) => {
  const id = spec.id || el.id || ("ll-lg" + (++seq));
  if (!el.id) el.id = id;
  const cols = spec.columns, hasGo = !!spec.go, selMode = spec.select || "single";
  const st = {rows: (spec.rows || []).slice(), sort: spec.sort ? {...spec.sort} : null, sel: new Set(spec.selected || []), open: new Set(spec.open || []), focus: null, hover: null, totals: spec.totals || []};
  const order0 = new Map(st.rows.map((r, i) => [r.id, i]));
  const tmpl = `${cols.map(colW).join(" ")}${hasGo ? " var(--go-w,60px)" : ""}`;
  el.classList.add("ll-ledger"); if (spec.sheet !== false) el.classList.add("ll-ledger--sheet"); if (spec.compact) el.classList.add("ll-ledger--compact");
  el.style.setProperty("--cols", tmpl); if (spec.height) el.style.setProperty("--well-h", spec.height + "px"); if (spec.minRows) el.style.setProperty("--min-rows", spec.minRows);
  el.setAttribute("role", spec.rows && spec.rows.some(r => r.detail) ? "treegrid" : "grid");
  el.setAttribute("aria-label", spec.label || "Ledger"); if (selMode === "multi") el.setAttribute("aria-multiselectable", "true");

  /* ---- markup ---- */
  const cellHTML = (c, r) => {
    const v = r.c[c.key], a = colAlign(c);
    let inner;
    if (c.render) inner = c.render(r);
    else if (c.type === "money") inner = L.amt(v, {kind: c.kind || "bal", dec: c.dec || 0});
    else if (c.type === "num") inner = L.amt(v, {kind: "num"});
    else if (c.type === "pct") inner = L.amt(v, {kind: c.kind || "plain", dec: c.dec != null ? c.dec : 2, cur: "", suf: "%"});
    else if (c.type === "code") inner = `<span class="ll-lcode">${esc(v)}</span>`;
    else if (c.type === "date") inner = `<span class="ll-ldate">${esc(v)}</span>`;
    else inner = `<span class="ll-ltx">${esc(v)}</span>`;
    const sub = c.sub ? c.sub(r) : "";
    const why = c.why && r.state ? (r.state.struck || r.state.muted || "") : "";
    if (sub || why) inner = `<span class="ll-lstack">${inner}${sub ? `<span class="ll-lsub">${esc(sub)}</span>` : ""}${why ? `<span class="ll-lwhy">${esc(why)}</span>` : ""}</span>`;
    if (c.after) inner += c.after(r);
    const tip = c.tip ? c.tip(r) : (c.type === "text" || !c.type) && c.trunc !== false ? String(v == null ? "" : v) : "";
    return `<div class="ll-lcell ll-lcell--${a}${c.type === "money" ? " ll-lcell--money" : ""}${c.cls ? " " + c.cls : ""}" role="gridcell"${tip && (c.tip || String(v).length > 22) ? ` data-tip="${esc(tip)}"${c.tipD ? ` data-tip-d="${esc(c.tipD(r))}"` : ""}` : ""}${c.work ? ` data-tip="${esc(c.label)}" data-tip-v="${esc(c.workV ? c.workV(r) : "")}" data-work="${esc(c.work(r))}"` : ""}>${inner}</div>`;
  };
  const goHTML = r => {
    const g = Object.assign({}, spec.go || {}, r.go || {}), dis = g.disabled;
    return `<div class="ll-lcell ll-lcell--go" role="gridcell"><button class="ll-lgo" type="button" tabindex="-1" id="${id}-go-${esc(r.id)}" aria-label="${esc((g.label || "Open") + ": " + (r.label || r.id))}"${dis ? ` aria-disabled="true"` : ""} data-tip="${esc(g.label || "Open")}" data-tip-d="${esc(dis || g.tip || "Return")}"><span class="ll-lgo__p">${g.icon || SVG.go}</span></button></div>`;
  };
  const stateCls = r => { const s = r.state || {}; return `${s.pencil ? " is-pencil" : ""}${s.struck ? " is-struck" : ""}${s.muted ? " is-muted" : ""}${s.mortgaged ? " is-mortgaged" : ""}${s.changed ? " is-changed" : ""}${s.paid ? " is-paid" : ""}${s.next ? " is-next" : ""}${s.cls ? " " + s.cls : ""}`; };
  const rowHTML = r => {
    const s = r.state || {}, sel = st.sel.has(r.id), open = !!r.detail && st.open.has(r.id);
    return `<div class="ll-lrow${stateCls(r)}" role="row" id="${id}-r-${esc(r.id)}" data-id="${esc(r.id)}" tabindex="-1" aria-selected="${sel}"${r.detail ? ` aria-expanded="${open}" aria-level="1"` : ""}${r.label ? ` aria-label="${esc(r.label)}"` : ""}>`
      + `<div class="ll-lcell ll-lcell--m" role="gridcell">${SVG.tick}${SVG.change}${r.detail ? `<span class="ll-lfold" aria-hidden="true">${SVG.fold}</span>` : ""}${s.pencil ? `<span class="ll-lpen" aria-hidden="true">pencil</span>` : ""}${s.next ? `<span class="ll-lnext" aria-hidden="true">next →</span>` : ""}</div>`
      + cols.map(c => cellHTML(c, r)).join("") + (hasGo ? goHTML(r) : "") + `<span class="ll-lstrike" aria-hidden="true"></span></div>`
      + (r.detail ? `<div class="ll-lrow ll-lrow--detail" role="row" id="${id}-d-${esc(r.id)}" data-for="${esc(r.id)}"${open ? "" : " hidden"}><div role="gridcell" aria-colspan="${cols.length + 1 + (hasGo ? 1 : 0)}"><div class="ll-lcarbon">${typeof r.detail === "function" ? r.detail(r) : r.detail}</div></div></div>` : "");
  };
  /* totals: the label cell spans every empty column up to the first figure, so long labels never spill */
  const totHTML = t => { const at = t.at != null ? t.at : 0, has = i => t.c && t.c[cols[i].key] != null; let span = 1; while (at + span < cols.length && !has(at + span)) span++;
    return `<div class="ll-lrow ll-lrow--${t.kind || "total"}" role="row">`
    + `<div class="ll-lcell ll-lcell--m" role="gridcell"></div>` + cols.map((c, i) => {
      const v = t.c ? t.c[c.key] : undefined;
      if (i > at && i < at + span) return "";
      if (v == null) return i === at ? `<div class="ll-lcell ll-lcell--${t.align || (t.kind === "brought" ? "l" : "r")}" role="gridcell"${span > 1 ? ` style="grid-column:span ${span}"` : ""}><span class="ll-ltot">${esc(t.label || "Total")}</span></div>` : `<div class="ll-lcell" role="gridcell"></div>`;
      return `<div class="ll-lcell ll-lcell--${colAlign(c)}${c.type === "money" ? " ll-lcell--money" : ""}" role="gridcell"${t.work && t.work[c.key] ? ` data-tip="${esc(t.label || "Total")}: ${esc(c.label)}" data-work="${esc(t.work[c.key])}"` : ""}>${c.type === "money" ? L.amt(v, {kind: c.kind || "bal", dec: c.dec || 0}) : c.type === "num" ? L.amt(v, {kind: "num"}) : esc(v)}</div>`;
    }).join("") + (hasGo ? `<div class="ll-lcell" role="gridcell"></div>` : "") + `</div>`; };
  const headHTML = () => `<div class="ll-lrow ll-lrow--head" role="row"><div class="ll-lcell ll-lcell--m ll-lhd" role="columnheader"><span class="ll-sr">Marks</span></div>`
    + cols.map(c => { const srt = c.sort !== false && st.rows.length > 1, a = colAlign(c), as = st.sort && st.sort.key === c.key ? (st.sort.dir === "asc" ? "ascending" : "descending") : "none";
      const lab = `<span class="ll-lhd__t">${esc(c.label)}</span>`;
      return `<div class="ll-lcell ll-lcell--${a} ll-lhd${c.type === "money" ? " ll-lhd--rule" : ""}${c.type === "money" && (c.kind || "bal") !== "plain" ? " ll-lhd--slot" : ""}" role="columnheader"${srt ? ` aria-sort="${as}"` : ""} data-k="${esc(c.key)}">`
        + (srt ? `<button class="ll-lsort" type="button" tabindex="-1" id="${id}-h-${esc(c.key)}" data-k="${esc(c.key)}" data-tip="${esc(c.label)}" data-tip-d="${esc(c.sortTip || (NUMERIC(c.type) ? "Sort: largest first, press again for smallest" : "Sort: A to Z, press again for Z to A"))}">${a === "r" ? `<span class="ll-lsort__ord" aria-hidden="true"></span><span class="ll-lsort__key">${SVG.sort}</span>${lab}` : `${lab}<span class="ll-lsort__key">${SVG.sort}</span><span class="ll-lsort__ord" aria-hidden="true"></span>`}</button>` : lab)
        + `</div>`; }).join("") + (hasGo ? `<div class="ll-lcell ll-lhd" role="columnheader"><span class="ll-sr">${esc((spec.go && spec.go.label) || "Open")}</span></div>` : "") + `</div>`;

  el.innerHTML = (spec.title ? `<div class="ll-ledger__cap"><span class="t">${esc(spec.title)}</span>${spec.folio ? `<span class="f">${esc(spec.folio)}</span>` : ""}</div>` : "") + `<div class="ll-ledger__well"><div class="ll-ledger__head" role="rowgroup"></div><div class="ll-ledger__body" role="rowgroup"></div><div class="ll-ledger__foot" role="rowgroup"></div></div>`
    + `<span class="ll-ledger__fade is-top" aria-hidden="true"></span><span class="ll-ledger__fade is-bot" aria-hidden="true"></span><span class="ll-sr" aria-live="polite" id="${id}-live"></span>`;
  const well = el.querySelector(".ll-ledger__well"), head = el.querySelector(".ll-ledger__head"), body = el.querySelector(".ll-ledger__body"), foot = el.querySelector(".ll-ledger__foot"), live = el.querySelector(".ll-sr[aria-live]");
  const finder = document.createElement("span"); finder.className = "ll-finder"; finder.setAttribute("aria-hidden", "true");
  const say = t => { live.textContent = ""; later(() => { live.textContent = t; }, 30); };

  const rowEls = () => $$(":scope > .ll-lrow:not(.ll-lrow--detail):not(.ll-lrow--brought)", body);
  const rowEl = rid => body.querySelector(`:scope > .ll-lrow[data-id="${CSS.escape(String(rid))}"]`);
  const detEl = rid => body.querySelector(`:scope > .ll-lrow--detail[data-for="${CSS.escape(String(rid))}"]`);
  const rowOf = rid => st.rows.find(r => String(r.id) === String(rid));
  const headBtns = () => $$(".ll-lsort", head);
  const ordered = () => {
    if (!st.sort) return st.rows.slice().sort((a, b) => (order0.get(a.id) ?? 1e9) - (order0.get(b.id) ?? 1e9));
    const c = cols.find(x => x.key === st.sort.key); if (!c) return st.rows.slice();
    const m = st.sort.dir === "asc" ? 1 : -1;
    return st.rows.map((r, i) => [r, i]).sort(([a, i], [b, j]) => { const x = sortVal(c, a), y = sortVal(c, b);
      const d = (typeof x === "number" && typeof y === "number") ? x - y : String(x ?? "").localeCompare(String(y ?? ""), "en-GB", {numeric: true, sensitivity: "base"});
      return d ? d * m : i - j; }).map(([r]) => r);
  };
  const fifths = () => rowEls().forEach((r, i) => r.classList.toggle("is-5", (i + 1) % 5 === 0));

  function renderHead() { head.innerHTML = spec.head === false ? "" : headHTML(); headBtns().forEach(b => L.press(b, {sound: "click", onCommit: () => sortBy(b.dataset.k)})); }
  function renderFoot() { foot.innerHTML = st.rows.length ? st.totals.map(totHTML).join("") : ""; measure(); }
  function renderBody() {
    if (!st.rows.length) {
      body.innerHTML = ""; const wrap = document.createElement("div"); wrap.setAttribute("role", "row"); const cell = document.createElement("div"); cell.setAttribute("role", "gridcell");
      cell.appendChild(L.empty(spec.empty || {})); wrap.appendChild(cell); body.appendChild(wrap); el.classList.add("is-empty"); measure(); return;
    }
    el.classList.remove("is-empty");
    body.innerHTML = (spec.brought ? totHTML(Object.assign({kind: "brought"}, spec.brought)) : "") + ordered().map(rowHTML).join("");
    body.appendChild(finder);
    rowEls().forEach(wireRow);
    fifths(); roving(); measure();
  }
  function wireRow(r) {
    const go = r.querySelector(".ll-lgo");
    if (go) L.press(go, {sound: "click", onCommit: () => activate(r.dataset.id, true)});
    const f = r.querySelector(".ll-lfold");
    if (f) f.addEventListener("pointerdown", e => { e.stopPropagation(); e.preventDefault(); }), f.addEventListener("click", e => { e.stopPropagation(); expand(r.dataset.id); focusRow(r, false); });
  }
  /* roving tabindex: exactly one Tab stop */
  function roving(target) {
    const rows = rowEls(), hb = headBtns();
    [...rows, ...hb].forEach(x => x.tabIndex = -1);
    const t = target || (st.focus && rowEl(st.focus)) || rows[0] || hb[0];
    if (t) t.tabIndex = 0;
  }
  function focusRow(r, sound = true) {
    if (!r) return; st.focus = r.dataset.id; st.hover = null; roving(r); r.focus({preventScroll: true});   // the keyboard takes the line-finder
    r.scrollIntoView({block: "nearest", inline: "nearest"}); placeFinder(r); if (sound) L.play("tick", .5);
  }
  function focusHead(b, sound = true) { if (!b) return; roving(b); b.focus({preventScroll: true}); hideFinder(); if (sound) L.play("tick", .5); }

  /* ---- the line-finder ---- */
  function placeFinder(r) {
    if (!r || !r.isConnected) return; const was = finder.classList.contains("is-on");
    const y = r.offsetTop + r.offsetHeight - 6;
    if (!was) { finder.classList.add("is-snap"); finder.style.setProperty("--fy", y + "px"); void finder.offsetWidth; finder.classList.remove("is-snap"); finder.classList.add("is-on"); }
    else { if (st.hoverY !== y && spec.finderSound) L.play("friction"); finder.style.setProperty("--fy", y + "px"); }   // hover is silent (§3.3); spec.finderSound opts in to §9.8's −34 dB friction
    st.hoverY = y;
  }
  function hideFinder() { finder.classList.remove("is-on"); st.hoverY = null; }
  body.addEventListener("pointerover", e => { const r = e.target.closest(".ll-lrow"); if (!r || r.parentNode !== body || r.classList.contains("ll-lrow--detail") || r.classList.contains("ll-lrow--brought")) return; st.hover = r.dataset.id; placeFinder(r); });
  body.addEventListener("pointerleave", () => { st.hover = null; const f = document.activeElement; if (f && f.parentNode === body && f.matches(":focus-visible")) placeFinder(f); else hideFinder(); });
  el.addEventListener("focusout", e => { if (!el.contains(e.relatedTarget) && !st.hover) hideFinder(); });

  /* ---- selection ---- */
  function select(rid, o = {}) {
    const r = rowEl(rid), row = rowOf(rid); if (!r || !row || selMode === "none") return;
    if (row.state && row.state.struck) { L.play("denied"); return; }
    const was = st.sel.has(row.id);
    const on = o.on != null ? o.on : (selMode === "multi" ? !was : true);
    if (selMode !== "multi") st.sel.forEach(x => { if (x !== row.id) { st.sel.delete(x); const o2 = rowEl(x); if (o2) o2.setAttribute("aria-selected", "false"); } });
    on ? st.sel.add(row.id) : st.sel.delete(row.id);
    if (on !== was) {
      r.classList.add("is-ticking"); r.setAttribute("aria-selected", String(on)); later(() => r.classList.remove("is-ticking"), 240);
      if (!o.silent) L.play(on ? "pencil" : "tick", on ? undefined : .6);
      say(`${on ? "Selected" : "Cleared"} ${row.label || row.id}.`);
    }
    if (spec.expandOnSelect && selMode !== "multi") {
      st.rows.forEach(x => { if (x.detail && x.id !== row.id && st.open.has(x.id)) expand(x.id, false, {silent: true}); });
      if (row.detail && on) { if (was && o.user) expand(row.id); else expand(row.id, true, {silent: o.silent && !o.user}); }
    }
    const ids = [...st.sel]; if (spec.onSelect) spec.onSelect(ids, ctl); el.dispatchEvent(new CustomEvent("ll-select", {bubbles: true, detail: {ids}}));
  }
  /* ---- expand: the carbon unfolds; the lines below slide by FLIP ---- */
  function expand(rid, open, o = {}) {
    const r = rowEl(rid), d = detEl(rid), row = rowOf(rid); if (!r || !d || !row) return;
    const isOpen = st.open.has(row.id); if (open == null) open = !isOpen; if (open === isOpen) return;
    const below = () => { const all = $$(":scope > .ll-lrow", body); return all.slice(all.indexOf(d) + 1); };
    const carbon = d.querySelector(".ll-lcarbon");
    if (open) {
      st.open.add(row.id); r.setAttribute("aria-expanded", "true");
      flip(below(), () => { d.hidden = false; });
      carbon.classList.remove("is-out"); void carbon.offsetWidth; carbon.classList.add("is-in");
      if (!o.silent) L.play("unfold");
      d.scrollIntoView && later(() => { if (!d.hidden) { const wr = well.getBoundingClientRect(), dr = d.getBoundingClientRect(); if (dr.bottom > wr.bottom) d.scrollIntoView({block: "nearest"}); } }, reduced() ? 0 : 320);
    } else {
      st.open.delete(row.id); r.setAttribute("aria-expanded", "false"); if (!o.silent) L.play("fold");
      const fin = () => { flip(below(), () => { d.hidden = true; }); carbon.classList.remove("is-out"); };
      if (reduced()) fin(); else { carbon.classList.remove("is-in"); void carbon.offsetWidth; carbon.classList.add("is-out"); later(fin, 200); }
    }
    later(() => { if (st.hover) placeFinder(rowEl(st.hover)); else if (document.activeElement === r) placeFinder(r); }, reduced() ? 0 : 330);
    if (spec.onExpand) spec.onExpand(row.id, open); el.dispatchEvent(new CustomEvent("ll-expand", {bubbles: true, detail: {id: row.id, open}}));
  }
  /* ---- activate: press the line's brass arrow plate ---- */
  function activate(rid, fromPlate) {
    const r = rowEl(rid), row = rowOf(rid); if (!r || !row) return;
    const go = r.querySelector(".ll-lgo");
    if (!fromPlate) { if (!go) { select(rid); return; } go._llpress(); return; }
    if (spec.onActivate) spec.onActivate(row, ctl); el.dispatchEvent(new CustomEvent("ll-activate", {bubbles: true, detail: {id: row.id}}));
  }
  /* ---- sort ---- */
  function sortBy(key, dir) {
    const c = cols.find(x => x.key === key); if (!c || c.sort === false) return;
    if (!dir) dir = st.sort && st.sort.key === key ? (st.sort.dir === "asc" ? "desc" : "asc") : (NUMERIC(c.type) ? "desc" : "asc");
    st.sort = {key, dir};
    const els = $$(":scope > .ll-lrow", body);
    flip(els, () => { ordered().forEach(r => { const a = rowEl(r.id), d = detEl(r.id); if (a) body.insertBefore(a, finder); if (d) body.insertBefore(d, finder); }); }, {stagger: true});
    $$(".ll-lhd[data-k]", head).forEach(h => { if (h.hasAttribute("aria-sort")) h.setAttribute("aria-sort", h.dataset.k === key ? (dir === "asc" ? "ascending" : "descending") : "none"); });
    $$(".ll-lsort__ord", head).forEach(o => { o.textContent = ""; });
    fifths(); hideFinder(); if (st.hover) later(() => placeFinder(rowEl(st.hover)), 320);
    L.play("riffle", Math.min(8, els.length));
    const words = NUMERIC(c.type) ? (dir === "desc" ? "highest first" : "lowest first") : (dir === "asc" ? "A to Z" : "Z to A");
    say(`Sorted by ${c.label}, ${words}.`);
    if (spec.onSort) spec.onSort(key, dir); el.dispatchEvent(new CustomEvent("ll-sort", {bubbles: true, detail: {key, dir}}));
  }

  /* ---- pointer on rows: paper seats on press, selects on release inside ---- */
  let downRow = null;
  body.addEventListener("pointerdown", e => {
    if (e.button !== 0) return; const r = e.target.closest(".ll-lrow"); if (!r || r.parentNode !== body || !r.dataset.id) return;
    if (e.target.closest(".ll-lgo,.ll-lfold")) return;
    downRow = r; r.classList.add("is-down");
    if (selMode !== "none") { const row = rowOf(r.dataset.id); if (row && !(row.state && row.state.struck)) { if (!st.sel.has(row.id)) L.play("pencil"); else if (selMode === "multi") L.play("tick", .6); } }
  });
  const release = (e, ok) => { if (!downRow) return; const r = downRow; downRow = null; r.classList.remove("is-down");
    if (!ok) return; const rr = r.getBoundingClientRect(); if (e.clientY < rr.top || e.clientY > rr.bottom) return;
    st.focus = r.dataset.id; roving(r); r.focus({preventScroll: true});
    if (selMode === "none") { const row = rowOf(r.dataset.id); if (row && row.detail) expand(row.id); return; }
    select(r.dataset.id, {silent: true, user: true}); };
  const onUp = e => { if (!el.isConnected) { removeEventListener("pointerup", onUp, true); removeEventListener("pointercancel", onCancel, true); return; } release(e, true); };
  const onCancel = e => release(e, false);
  addEventListener("pointerup", onUp, true); addEventListener("pointercancel", onCancel, true);

  /* ---- keyboard ---- */
  el.addEventListener("keydown", e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target, rows = rowEls();
    if (t.classList && t.classList.contains("ll-lsort")) {
      const hb = headBtns(), i = hb.indexOf(t);
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); focusHead(hb[(i + (e.key === "ArrowRight" ? 1 : -1) + hb.length) % hb.length]); }
      else if (e.key === "ArrowDown") { e.preventDefault(); focusRow((st.focus && rowEl(st.focus)) || rows[0]); }
      else if (e.key === "Home") { e.preventDefault(); focusHead(hb[0]); } else if (e.key === "End") { e.preventDefault(); focusHead(hb[hb.length - 1]); }
      return;
    }
    if (!(t.classList && t.classList.contains("ll-lrow")) || t.parentNode !== body) return;
    const i = rows.indexOf(t), row = rowOf(t.dataset.id);
    const go = j => { e.preventDefault(); focusRow(rows[Math.max(0, Math.min(rows.length - 1, j))]); };
    switch (e.key) {
      case "ArrowDown": go(i + 1); break;
      case "ArrowUp": if (i === 0 && headBtns().length) { e.preventDefault(); const hb = headBtns(); focusHead(hb.find(b => st.sort && b.dataset.k === st.sort.key) || hb[0]); } else go(i - 1); break;
      case "Home": go(0); break; case "End": go(rows.length - 1); break;
      case "PageDown": go(i + 8); break; case "PageUp": go(i - 8); break;
      case " ": e.preventDefault(); if (!e.repeat) { t.classList.add("is-down"); later(() => t.classList.remove("is-down"), 90); if (selMode === "none") { if (row.detail) expand(row.id); } else select(row.id, {user: true}); } break;
      case "Enter": e.preventDefault(); if (!e.repeat) activate(row.id); break;
      case "ArrowRight": if (row && row.detail) { e.preventDefault(); if (!st.open.has(row.id)) expand(row.id, true); } break;
      case "ArrowLeft": if (row && row.detail) { e.preventDefault(); if (st.open.has(row.id)) expand(row.id, false); } break;
    }
  });
  el.addEventListener("focusin", e => { const t = e.target; if (t.parentNode === body && t.classList.contains("ll-lrow")) { st.focus = t.dataset.id; if (t.matches(":focus-visible")) placeFinder(t); } });

  /* ---- scroll well: edge fades, stuck head/foot ---- */
  function edges() { const a = well.scrollTop > 2, b = well.scrollTop + well.clientHeight < well.scrollHeight - 2; el.classList.toggle("has-above", a); el.classList.toggle("has-below", b); }
  function measure() {
    el.style.setProperty("--head-h", head.offsetHeight + "px"); el.style.setProperty("--fade-top", (well.offsetTop + head.offsetHeight) + "px"); el.style.setProperty("--foot-h", foot.offsetHeight + "px");
    if (spec.minRows) { const need = spec.minRows * (parseFloat(getComputedStyle(el).getPropertyValue("--lrow-h")) || 44), have = body.scrollHeight; el.style.setProperty("--tail", Math.max(0, need - have + 12) + "px"); }
    edges();
  }
  well.addEventListener("scroll", () => { edges(); if (st.hover) placeFinder(rowEl(st.hover)); }, {passive: true});
  if (window.ResizeObserver) new ResizeObserver(() => measure()).observe(el);

  /* ---- the controller ---- */
  const patchRow = (rid, fn, o = {}) => {
    const row = rowOf(rid); if (!row) return; fn(row);
    const old = rowEl(rid), oldD = detEl(rid); if (!old) return;
    const t = document.createElement("div"); t.innerHTML = rowHTML(row); const nr = t.firstElementChild, nd = t.querySelector(".ll-lrow--detail");
    const hadFocus = document.activeElement === old;
    old.replaceWith(nr); if (oldD && nd) { const c = nd.querySelector(".ll-lcarbon"); oldD.replaceWith(nd); } else if (nd) nr.after(nd); else if (oldD) oldD.remove();
    wireRow(nr); fifths(); roving(hadFocus ? nr : undefined); if (hadFocus) nr.focus({preventScroll: true});
    if (o.bloom && !reduced()) { nr.classList.add("is-bloom"); later(() => nr.classList.remove("is-bloom"), 1600); }
    if (o.strike) { nr.classList.remove("is-struck"); nr.classList.add("is-striking"); void nr.offsetWidth; nr.classList.add("is-struck"); later(() => nr.classList.remove("is-striking"), 400); }
    if (st.hover === String(rid)) placeFinder(nr);
    measure(); return nr;
  };
  const ctl = {
    el, id, get rows() { return st.rows; }, selected: () => [...st.sel], opened: () => [...st.open],
    select: (rid, o) => select(rid, o), clear: () => { [...st.sel].forEach(x => select(x, {on: false, silent: true})); },
    expand: (rid, open) => expand(rid, open), sort: (k, d) => sortBy(k, d), activate: rid => activate(rid),
    focus: rid => focusRow(rid != null ? rowEl(rid) : rowEls()[0], false),
    /* changed since your last turn: a graphite tick in the margin + a 1.5 s ink bloom */
    mark: (rid, on = true) => patchRow(rid, r => { r.state = Object.assign({}, r.state, {changed: on}); }, {bloom: on}),
    unmarkAll: () => st.rows.forEach(r => { if (r.state && r.state.changed) patchRow(r.id, x => { x.state = Object.assign({}, x.state, {changed: false}); }); }),
    pencil: (rid, on = true) => patchRow(rid, r => { r.state = Object.assign({}, r.state, {pencil: on}); }),
    ink: rid => { L.play("pencil"); return patchRow(rid, r => { r.state = Object.assign({}, r.state, {pencil: false}); }, {bloom: true}); },
    strike: (rid, reason) => { st.sel.delete(rowOf(rid) && rowOf(rid).id); L.play("strike"); return patchRow(rid, r => { r.state = Object.assign({}, r.state, {struck: reason || "Struck", pencil: false}); }, {strike: true}); },
    set: (rid, patch, o = {}) => patchRow(rid, r => { if (patch.c) Object.assign(r.c, patch.c); if (patch.state) r.state = Object.assign({}, r.state, patch.state); if (patch.go) r.go = Object.assign({}, r.go, patch.go); if (patch.label) r.label = patch.label; if (patch.detail) r.detail = patch.detail; }, {bloom: o.bloom}),
    add: (row, o = {}) => { st.rows.push(row); order0.set(row.id, order0.size); if (st.rows.length === 1 || o.rebuild) { renderHead(); renderBody(); renderFoot(); } else { const t = document.createElement("div"); t.innerHTML = rowHTML(row); const nodes = [...t.children]; nodes.forEach(n => body.insertBefore(n, finder)); wireRow(nodes[0]); if (st.sort) sortBy(st.sort.key, st.sort.dir); fifths(); roving(); measure(); if (o.bloom && !reduced()) { nodes[0].classList.add("is-bloom"); later(() => nodes[0].classList.remove("is-bloom"), 1600); } } if (st.rows.length === 2) renderHead(); },
    remove: rid => { st.rows = st.rows.filter(r => String(r.id) !== String(rid)); st.sel.delete(rid); st.open.delete(rid); const a = rowEl(rid), d = detEl(rid); if (a) a.remove(); if (d) d.remove(); if (!st.rows.length) { renderHead(); renderBody(); renderFoot(); } else { fifths(); roving(); measure(); } },
    setRows: rows => { st.rows = rows.slice(); order0.clear(); st.rows.forEach((r, i) => order0.set(r.id, i)); st.sel = new Set([...st.sel].filter(x => rowOf(x))); st.open = new Set([...st.open].filter(x => rowOf(x))); renderHead(); renderBody(); renderFoot(); },
    setTotals: t => { st.totals = t || []; renderFoot(); },
    setEmpty: e => { spec.empty = e; if (!st.rows.length) renderBody(); },
    measure
  };
  renderHead(); renderBody(); renderFoot();
  if (st.sort) { $$(".ll-lhd[data-k]", head).forEach(h => { if (h.hasAttribute("aria-sort")) h.setAttribute("aria-sort", h.dataset.k === st.sort.key ? (st.sort.dir === "asc" ? "ascending" : "descending") : "none"); }); }
  el._ll = ctl; return ctl;
};

/* ---------------------------------------------------------------------
   8. PHOSPHOR · THE QUOTE BOARD. LLLedger.quotes(el, spec) → controller
   spec = {id, label, rows:[{sym, name, last, prev, held, halt, hist:[…]}], floor:false, clock:'11:42', title,
           onOrder(row, ctl), empty:{title, text}}
   The glass is one Tab stop (role=grid + aria-activedescendant). ↑ ↓ Home End move the cursor (inverse video),
   Return orders, H toggles "holdings only". Pointer: hover underlines a line, a click places the cursor (inspection only).
   To act, the brass-ringed keys below the glass (§8.13).
   controller: tick(sym, price), setFloor(bool), cursor(sym), say(text), rows
   --------------------------------------------------------------------- */
const sparkSVG = (h, prev) => { if (!h || h.length < 2) return ""; const lo0 = Math.min(...h, prev), hi = Math.max(...h, prev), W = 126, H = 22;
  const k = Math.max(hi - lo0, Math.abs(prev) * .02) || 1, lo = (lo0 + hi) / 2 - k / 2;   // a flat day stays flat: never stretch noise to full height
  const pts = h.map((v, i) => `${(i / (h.length - 1) * W).toFixed(1)},${(H - 2 - (v - lo) / k * (H - 4)).toFixed(1)}`).join(" "), yb = (H - 2 - (prev - lo) / k * (H - 4)).toFixed(1);
  return `<svg class="ll-qspark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><polyline class="base" points="0,${yb} ${W},${yb}"/><polyline points="${pts}"/></svg>`; };
const px2 = v => (+v).toFixed(2);
const chg = (last, prev) => { const d = last - prev, p = prev ? d / prev * 100 : 0; return {d, p, up: d > 0.0001, dn: d < -0.0001}; };
const crtKey = (o) => `<button class="ll-tkey" type="button" id="${esc(o.id)}"${o.pressed != null ? ` aria-pressed="${o.pressed}"` : ""}${o.disabled ? ` aria-disabled="true"` : ""} data-tip="${esc(o.tip || o.label)}"${o.tipD ? ` data-tip-d="${esc(o.tipD)}"` : ""} aria-label="${esc(o.aria || o.label)}"><span class="ll-tkey__l">${o.label}</span>${o.key ? `<kbd class="ll-keycap">${esc(o.key)}</kbd>` : ""}</button>`;
L.tkey = crtKey;
L.quotes = (el, spec) => {
  const id = spec.id || el.id || ("ll-q" + (++seq)); if (!el.id) el.id = id;
  /* a day's trading drawn from the open to the last price (seeded by the symbol, so it is stable), unless spec gives hist */
  const walk = (sym, a, b) => { let h = 7; for (const ch of String(sym)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const rn = () => (h = (h * 1103515245 + 12345) >>> 0) / 4294967296, n = 18, amp = Math.max(Math.abs(b - a), a * .01) * .45;
    const w = [0]; for (let i = 1; i < n; i++) w.push(w[i - 1] + (rn() - .5) * amp);          // a random walk…
    return w.map((v, i) => { const t = i / (n - 1); return +(a + (b - a) * t + v - w[n - 1] * t).toFixed(2); }); };   // …pinned to open and last (a Brownian bridge)
  const st = {rows: spec.rows.map(r => Object.assign({}, r, {hist: r.hist ? r.hist.slice() : walk(r.sym, r.prev, r.last)})), cur: 0, floor: !!spec.floor, heldOnly: !!spec.heldOnly, hover: null};
  el.classList.add("ll-crt");
  el.innerHTML = `<div class="ll-crt__glass ll-quotes" role="grid" tabindex="0" aria-label="${esc(spec.label || "Quotes")}" aria-describedby="${id}-st">
      <div class="ll-qtop"><span>${esc(spec.title || "PORTHAVEN BOURSE · QUOTES")}</span><span class="w"></span></div>
      <div class="ll-qhd" role="row" aria-hidden="true"><span></span><span>SYM</span><span style="text-align:left">COMPANY</span><span>LAST</span><span>CHG</span><span>%</span><span style="text-align:center">TODAY</span><span>HELD</span></div>
      <div class="ll-qrows" role="rowgroup"></div>
      <div class="ll-qst" id="${id}-st"><span class="say" aria-live="polite"></span><span class="hint">▲▼ MOVE · ⏎ ORDER</span></div></div>
    <div class="ll-tkeys">${crtKey({id: id + "-up", label: "▲", aria: "Cursor up", tip: "Cursor up", tipD: "↑"})}${crtKey({id: id + "-dn", label: "▼", aria: "Cursor down", tip: "Cursor down", tipD: "↓"})}${crtKey({id: id + "-ord", label: "ORDER", key: "⏎", tip: "Order", tipD: "Fill an order slip for the line under the cursor. Return."})}${crtKey({id: id + "-held", label: "HELD", key: "H", pressed: !!spec.heldOnly, tip: "Holdings only", tipD: "Show only the shares you hold. H."})}</div>`;
  const glass = el.querySelector(".ll-quotes"), rowsEl = el.querySelector(".ll-qrows"), sayEl = el.querySelector(".ll-qst .say"), wEl = el.querySelector(".ll-qtop .w");
  const vis = () => st.rows.filter(r => !st.heldOnly || r.held);
  const lineHTML = (r, i) => { const c = chg(r.last, r.prev);
    return `<div class="ll-q${r.held ? " is-held" : ""}${r.halt ? " is-halt" : ""}" role="row" id="${id}-q-${esc(r.sym)}" data-sym="${esc(r.sym)}" aria-selected="false" aria-label="${esc(`${r.name}, ${r.sym}, last ${px2(r.last)}, ${c.up ? "up" : c.dn ? "down" : "unchanged"} ${Math.abs(c.d).toFixed(2)}${r.held ? `, you hold ${r.held}` : ""}${r.halt ? ", trading halted" : ""}`)}">`
      + `<span class="mk" role="gridcell"></span><span role="gridcell">${esc(r.sym)}</span><span class="nm" role="gridcell">${esc(r.name.toUpperCase())}</span>`
      + `<span class="px" role="gridcell">${r.halt ? "HALT" : px2(r.last)}</span><span class="ch" role="gridcell">${c.up ? "▲" : c.dn ? "▼" : "="}${c.dn ? "(" + Math.abs(c.d).toFixed(2) + ")" : Math.abs(c.d).toFixed(2)}</span>`
      + `<span class="pc" role="gridcell">${c.dn ? MINUS : c.up ? "+" : ""}${Math.abs(c.p).toFixed(1)}</span><span role="gridcell">${sparkSVG(r.hist, r.prev)}</span><span role="gridcell">${r.held ? r.held : "·"}</span></div>`; };
  function where() { wEl.innerHTML = st.floor ? `<span class="floor">ON THE FLOOR · NIL COMMISSION · NIL SPREAD</span>` : `<span class="remote">REMOTE · 1% COMMISSION + 1% HALF-SPREAD</span>`; }
  function render() {
    const v = vis();
    if (!v.length) { rowsEl.innerHTML = `<div class="ll-qempty" role="row"><span role="gridcell"><span class="big">${esc((spec.empty && spec.empty.title) || "NO POSITIONS")}</span>${esc((spec.empty && spec.empty.text) || "You hold no shares yet. Move the cursor to any company to quote it.")} <span class="cur" aria-hidden="true"></span></span></div>`; glass.removeAttribute("aria-activedescendant"); return; }
    st.cur = Math.max(0, Math.min(v.length - 1, st.cur));
    rowsEl.innerHTML = v.map(lineHTML).join(""); paintCur(false);
  }
  function paintCur(sound) {
    const v = vis(), lines = $$(".ll-q", rowsEl); lines.forEach((l, i) => { const on = i === st.cur; l.classList.toggle("is-cur", on); l.setAttribute("aria-selected", String(on)); });
    const cur = lines[st.cur]; if (cur) { glass.setAttribute("aria-activedescendant", cur.id); if (sound) L.play("relay"); const r = v[st.cur];
      const n = r.last, rem = n * 1.02; say(r.halt ? `${r.sym} · TRADING HALTED BY THE EXCHANGE` : st.floor ? `${r.sym} · 1 SHARE ƒ${px2(n)} · FLOOR, NO COSTS` : `${r.sym} · 1 SHARE ƒ${px2(n)} · REMOTE ƒ${px2(rem)} · FLOOR ƒ${px2(n)}`); }
  }
  function say(t) { sayEl.textContent = t; }
  function move(d) { const v = vis(); if (!v.length) { L.play("denied"); return; } st.cur = (st.cur + d + v.length) % v.length; paintCur(true); }
  function order() { const v = vis(), r = v[st.cur]; if (!r) { L.play("denied"); return; }
    if (r.halt) { L.play("denied"); say(`${r.sym} IS HALTED · NO ORDERS UNTIL THE BELL`); return; }
    L.play("beep", 1); if (spec.onOrder) spec.onOrder(r, ctl); }
  glass.addEventListener("keydown", e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (k === "ArrowDown" || k === "ArrowUp") { e.preventDefault(); move(k === "ArrowDown" ? 1 : -1); pressFx(k === "ArrowDown" ? "-dn" : "-up"); }
    else if (k === "Home" || k === "End") { e.preventDefault(); st.cur = k === "Home" ? 0 : vis().length - 1; paintCur(true); }
    else if (k === "Enter") { e.preventDefault(); if (!e.repeat) { pressFx("-ord"); order(); } }
    else if (k === "h" || k === "H") { e.preventDefault(); if (!e.repeat) { pressFx("-held"); toggleHeld(); } }
  });
  const pressFx = suf => { const b = $("#" + CSS.escape(id + suf)); if (!b) return; b.classList.add("is-down"); later(() => { b.classList.remove("is-down"); b.classList.add("is-up"); later(() => b.classList.remove("is-up"), 200); }, 90); };
  rowsEl.addEventListener("pointerover", e => { const l = e.target.closest(".ll-q"); $$(".ll-q.is-hover", rowsEl).forEach(x => x !== l && x.classList.remove("is-hover")); if (l) l.classList.add("is-hover"); });
  rowsEl.addEventListener("pointerleave", () => $$(".ll-q.is-hover", rowsEl).forEach(x => x.classList.remove("is-hover")));
  rowsEl.addEventListener("click", e => { const l = e.target.closest(".ll-q"); if (!l) return; const i = $$(".ll-q", rowsEl).indexOf(l); if (i >= 0 && i !== st.cur) { st.cur = i; paintCur(true); } glass.focus({preventScroll: true}); });
  function toggleHeld() { const cur = vis()[st.cur]; st.heldOnly = !st.heldOnly; const v = vis(); st.cur = Math.max(0, cur ? v.indexOf(cur) : 0); if (st.cur < 0) st.cur = 0;
    $("#" + CSS.escape(id + "-held")).setAttribute("aria-pressed", String(st.heldOnly)); L.play("beep", st.heldOnly ? 1 : 0); render(); }
  L.press($("#" + CSS.escape(id + "-up")), {sound: () => L.play("beep", 1), onCommit: () => move(-1)});
  L.press($("#" + CSS.escape(id + "-dn")), {sound: () => L.play("beep", 0), onCommit: () => move(1)});
  L.press($("#" + CSS.escape(id + "-ord")), {sound: () => L.play("click"), onCommit: () => order()});
  L.press($("#" + CSS.escape(id + "-held")), {sound: () => L.play("click"), onCommit: () => toggleHeld()});
  const ctl = {
    el, id, get rows() { return st.rows; },
    tick(sym, price) { const r = st.rows.find(x => x.sym === sym); if (!r || r.halt) return; r.last = Math.max(.1, +price); r.hist.push(r.last); if (r.hist.length > 28) r.hist.shift();
      const l = rowsEl.querySelector(`.ll-q[data-sym="${CSS.escape(sym)}"]`); if (!l) return;
      const t = document.createElement("div"); t.innerHTML = lineHTML(r); const n = t.firstElementChild; const wasCur = l.classList.contains("is-cur"), wasHover = l.classList.contains("is-hover");
      if (wasCur) { n.classList.add("is-cur"); n.setAttribute("aria-selected", "true"); } if (wasHover) n.classList.add("is-hover"); l.replaceWith(n);
      if (!reduced()) [".px", ".ch", ".pc"].forEach(s => { const c = n.querySelector(s); if (c) c.classList.add("is-flare"); });
      if (wasCur) paintCur(false); },
    setFloor(on) { st.floor = !!on; where(); paintCur(false); },
    cursor(sym) { const i = vis().findIndex(r => r.sym === sym); if (i >= 0) { st.cur = i; paintCur(false); } },
    say, render
  };
  where(); render(); el._ll = ctl; return ctl;
};

/* ---------------------------------------------------------------------
   9. PHOSPHOR · THE ORDER BOOK. LLLedger.depth(el, spec) → controller
   spec = {id, sym, name, mid, step:.10, levels:6, mine:{side:'bid'|'ask', px, qty}, floor:false, size:[…]}
   Bids are drawn in solid blocks █, asks in shaded blocks ▒ (shape, not colour). Your own resting order is marked
   in amber ◄ YOU (attention). Each level carries a manila tag with the cost to take it, remote and on the floor,
   with the working (hold Alt). Keyboard: one Tab stop, ↑ ↓ move a level cursor, Return pins its tag.
   controller: step() (one market tick), setFloor(bool), print(text)
   --------------------------------------------------------------------- */
L.depth = (el, spec) => {
  const id = spec.id || el.id || ("ll-d" + (++seq)); if (!el.id) el.id = id;
  const n = spec.levels || 6, stp = spec.step || .1;
  const st = {mid: spec.mid, floor: !!spec.floor, cur: n, asks: [], bids: [], tape: spec.tape ? spec.tape.slice() : [], mine: spec.mine || null};
  const rq = () => Math.round(rnd(1, 14)) * 10;
  for (let i = 0; i < n; i++) { st.asks.push(rq()); st.bids.push(rq()); }
  el.classList.add("ll-crt");
  el.innerHTML = `<div class="ll-crt__glass ll-depth" role="grid" tabindex="0" aria-label="Order book, ${esc(spec.name || spec.sym)}">
    <div class="ll-dhd"><span>${esc(spec.sym)} · ${esc((spec.name || "").toUpperCase())}</span><span class="w"></span></div>
    <div class="ll-drows" role="rowgroup"></div><div class="ll-dtape" aria-label="Last trades"></div></div>`;
  const glass = el.querySelector(".ll-depth"), rowsEl = el.querySelector(".ll-drows"), tapeEl = el.querySelector(".ll-dtape"), wEl = el.querySelector(".ll-dhd .w");
  const bar = (q, ch) => { const u = q / 10; return ch.repeat(Math.floor(u)) + (u % 1 >= .5 ? (ch === "█" ? "▌" : "░") : ""); };
  const levelPx = (side, i) => side === "ask" ? st.mid + stp * (n - i) - stp / 2 : st.mid - stp * (i + 1) + stp / 2;
  const tipFor = (side, p, q) => {
    const notional = p * q, half = notional * .01, comm = notional * .01;
    const verb = side === "ask" ? "Buy" : "Sell", sign = side === "ask" ? 1 : -1, remote = notional + sign * (half + comm);
    return {tip: `${verb} ${q} at ƒ${px2(p)}`, v: st.floor ? `ƒ${grp(notional, 2)} on the floor` : `ƒ${grp(remote, 2)} remote`,
      d: st.floor ? `On the Bourse floor: no commission, no spread. Remote it would be ƒ${grp(remote, 2)}.` : `On the Bourse floor you would ${side === "ask" ? "pay" : "receive"} ƒ${grp(notional, 2)} (${side === "ask" ? "save" : "keep"} ƒ${grp(half + comm, 2)}).`,
      w: `Notional  ${q} × ƒ${px2(p)}  ƒ${grp(notional, 2)}\nHalf-spread  1%  ${st.floor ? "ƒ0.00" : "ƒ" + grp(half, 2)}\nCommission  1%  ${st.floor ? "ƒ0.00" : "ƒ" + grp(comm, 2)}\n= ${side === "ask" ? "You pay" : "You receive"}  ${st.floor ? "ƒ" + grp(notional, 2) : "ƒ" + grp(remote, 2)}`};
  };
  const lvl = (side, i, q) => { const p = levelPx(side, i), mine = st.mine && st.mine.side === side && Math.abs(st.mine.px - p) < stp / 3, t = tipFor(side, p, q);
    return `<div class="ll-d is-${side}${mine ? " is-mine" : ""}" role="row" id="${id}-${side}-${i}" data-tip="${esc(t.tip)}" data-tip-v="${esc(t.v)}" data-tip-d="${esc(t.d)}" data-work="${esc(t.w)}" aria-label="${esc(`${side === "ask" ? "Offer" : "Bid"} ${q} at ${px2(p)}${mine ? ", your order" : ""}`)}">`
      + `<span class="side" role="gridcell">${side === "ask" ? "ASK" : "BID"}</span><span role="gridcell">${px2(p)}</span><span role="gridcell">${q}</span><span class="bar" role="gridcell" aria-hidden="true">${bar(q, side === "ask" ? "▒" : "█")}</span><span class="mine" role="gridcell">${mine ? "◄ YOU " + st.mine.qty : ""}</span></div>`; };
  function render(flare) {
    const prev = $$(".ll-d", rowsEl).map(d => d.textContent);
    rowsEl.innerHTML = st.asks.map((q, i) => lvl("ask", i, q)).join("") + `<div class="ll-dmid" role="row"><span role="gridcell">MID ${px2(st.mid)}</span><span role="gridcell">SPREAD ${px2(stp)}</span></div>` + st.bids.map((q, i) => lvl("bid", i, q)).join("");
    const all = $$(".ll-d", rowsEl); all.forEach((d, i) => { if (flare && prev[i] !== d.textContent && !reduced()) d.querySelector(".bar").classList.add("is-flare"); });
    paint(); wEl.innerHTML = st.floor ? `<span style="color:var(--phos-ink); background:var(--phos); padding:0 6px; text-shadow:none">FLOOR</span>` : `<span style="color:var(--amber)">REMOTE +2%</span>`;
  }
  function paint() { const all = $$(".ll-d", rowsEl); all.forEach((d, i) => d.classList.toggle("is-cur", i === st.cur && document.activeElement === glass)); const c = all[st.cur]; if (c) glass.setAttribute("aria-activedescendant", c.id); }
  function tape() { tapeEl.innerHTML = st.tape.slice(0, 3).map(t => `<div>${esc(t)}</div>`).join(""); if (!reduced() && tapeEl.firstElementChild) tapeEl.firstElementChild.classList.add("is-flare"); }
  glass.addEventListener("keydown", e => {
    const all = $$(".ll-d", rowsEl), k = e.key; if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (k === "ArrowDown" || k === "ArrowUp") { e.preventDefault(); st.cur = Math.max(0, Math.min(all.length - 1, st.cur + (k === "ArrowDown" ? 1 : -1))); paint(); L.play("relay"); const c = all[st.cur]; if (c && window.Kit && Kit.showTag) Kit.showTag(c); }
    else if (k === "Enter") { e.preventDefault(); const c = all[st.cur]; if (c && window.Kit && Kit.showTag) { Kit.showTag(c); L.play("beep", 1); } }
  });
  glass.addEventListener("focus", () => { paint(); const c = $$(".ll-d", rowsEl)[st.cur]; if (c && glass.matches(":focus-visible") && window.Kit && Kit.showTag) Kit.showTag(c); });
  glass.addEventListener("blur", () => paint());
  rowsEl.addEventListener("pointerover", e => { const l = e.target.closest(".ll-d"); $$(".ll-d.is-hover", rowsEl).forEach(x => x !== l && x.classList.remove("is-hover")); if (l) l.classList.add("is-hover"); });
  rowsEl.addEventListener("pointerleave", () => $$(".ll-d.is-hover", rowsEl).forEach(x => x.classList.remove("is-hover")));
  const ctl = {
    el, id,
    step() {
      const i = Math.floor(Math.random() * n), side = Math.random() < .5 ? "asks" : "bids"; st[side][i] = Math.max(10, Math.min(160, st[side][i] + (Math.random() < .5 ? -10 : 10) * Math.ceil(Math.random() * 3)));
      if (Math.random() < .3) { const up = Math.random() < .5, q = Math.round(rnd(1, 6)) * 10, p = up ? levelPx("ask", n - 1) : levelPx("bid", 0); st.mid = Math.max(stp * 4, st.mid + (up ? stp : -stp) * (Math.random() < .5 ? 1 : 0));
        const d = new Date(), hh = String(9 + (d.getMinutes() % 6)).padStart(2, "0"); st.tape.unshift(`${hh}:${String(d.getSeconds()).padStart(2, "0")}  ${spec.sym}  ${q} @ ${px2(p)}  ${up ? "▲" : "▼"}`); tape(); }
      render(true);
    },
    setFloor(on) { st.floor = !!on; render(false); },
    print(t) { st.tape.unshift(t); tape(); }
  };
  render(false); tape(); el._ll = ctl; return ctl;
};
})();

/* =====================================================================
   F12. PANELS, MODALS & TRANSITIONS · window.LLPanels (LL.panels) · from components/panels-modals.html
   ===================================================================== */
/* LLPanels: one stack of panels per screen root.
   const desk = LLPanels.mount(rootEl)            // rootEl holds the world, the HUD, the panels and one .ll-scrim
   desk.open(el, {kind, opener, parent, from, fileTo, mandatory, modal, trap, focus, returnTo, onClose, instant})
   desk.close(el?, {reason, fileTo})              // reason: esc | right | veil | x | commit | filed | code
   desk.top() · desk.stack · desk.isOpen(el) · desk.on(fn) · desk.escape() · desk.refuse(entry)
   LLPanels.turn(spread, {dir, render}) · LLPanels.shake(el, tier, {hud}) · LLPanels.wait(host, {...})
   LLPanels.type(el, text, {cps, ding}) · LLPanels.tube(capsule, {onLand}) · LLPanels.pop(el) · LLPanels.sfx.* */
(function () {
"use strict";
const K = () => window.Kit || null;
const LL = window.LLPanels = window.LLPanels || {};
LL.timeScale = 1;
/* [enter, exit] in ms. Exits run 25% shorter than enters (§2.2). The Gazette keeps its approved 950 ms. */
LL.DUR = {book:[420,320], drawer:[300,225], tool:[300,225], wicket:[480,320], letter:[300,225], clip:[300,225], board:[560,260], gazette:[950,320], doc:[300,225]};
const isReduced = () => { const k = K(); return !!((k && k.reduced) || document.documentElement.classList.contains("ll-rm") || matchMedia("(prefers-reduced-motion: reduce)").matches); };
LL.reduced = isReduced;
const T = ms => ms * LL.timeScale;
const FOCUSABLE = 'button:not([disabled]),[href],input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"]),[contenteditable="true"]';
const visible = el => !!(el && el.isConnected && el.getClientRects().length && getComputedStyle(el).visibility !== "hidden" && !el.closest("[inert]"));
const focusables = root => [...root.querySelectorAll(FOCUSABLE)].filter(visible);
LL.focusables = focusables;

/* ---------------- sound (§3.4, §3.5): new voices, synthesised on Kit.audio ---------------- */
const au = () => { const k = K(); if (!k || !k.audio || !k.audio.c || k.audio.muted) return null; return {c: k.audio.c, out: k.audio.sfx, noise: k.audio.noise}; };
const rr = (a, b) => a + Math.random() * (b - a);
function nz(a, t, dur, type, f, q, peak) {
  const s = a.c.createBufferSource(); s.buffer = a.noise; s.playbackRate.value = .85 + Math.random() * .3;
  const fl = a.c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
  const g = a.c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + .003); g.gain.exponentialRampToValueAtTime(.0001, t + .003 + dur);
  s.connect(fl).connect(g).connect(a.out); s.start(t, Math.random() * 1.5); s.stop(t + dur + .08); return {f: fl, g};
}
function tn(a, t, type, f0, f1, dur, peak, att = .003) {
  const o = a.c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = a.c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + att); g.gain.exponentialRampToValueAtTime(.0001, t + att + dur);
  o.connect(g).connect(a.out); o.start(t); o.stop(t + att + dur + .08); return o;
}
const lastT = {};
const voice = (name, fn) => (...args) => { const a = au(); if (!a) return; const n = performance.now(); if (lastT[name] && n - lastT[name] < 35) return; lastT[name] = n; fn(a, a.c.currentTime + .004, rr(.96, 1.04), ...args); };
const kit = (n, ...x) => { const k = K(); if (k && k.sfx && k.sfx[n]) k.sfx[n](...x); };
LL.sfx = {
  /* drawer: lowpassed friction with an 18 Hz wobble, then the stop knock */
  drawer: voice("drawer", (a, t, p, open = true) => { const d = open ? .2 : .15, n = nz(a, t, d, "lowpass", 800 * p, .7, .24);
    const l = a.c.createOscillator(), lg = a.c.createGain(); l.frequency.value = 18; lg.gain.value = .1; l.connect(lg).connect(n.g.gain); l.start(t); l.stop(t + d + .05);
    tn(a, t + d, "sine", 120 * p, 70, .07, open ? .34 : .44); nz(a, t + d, .03, "lowpass", 520, .8, .26); }),
  /* tube: air through a sweeping bandpass, a thunk, two latch ticks */
  tube: voice("tube", (a, t, p) => { const n = nz(a, t, .36, "bandpass", 300, 1.1, .16); n.f.frequency.setValueAtTime(300, t); n.f.frequency.exponentialRampToValueAtTime(2000 * p, t + .35);
    tn(a, t + .38, "sine", 150 * p, 70, .07, .45); nz(a, t + .38, .04, "lowpass", 700, .8, .3); tn(a, t + .48, "sine", 3000, 0, .02, .05); tn(a, t + .55, "sine", 3000, 0, .02, .04); }),
  /* steel clip: a bright snap and a 1.1 kHz ring */
  clip: voice("clip", (a, t, p) => { nz(a, t, .006, "highpass", 2200, .7, .32); tn(a, t + .004, "sine", 1100 * p, 0, .02, .08); }),
  /* desk knock (the empty click, the drawer stop, the board settling) */
  knock: voice("knock", (a, t, p, v = 1) => { tn(a, t, "triangle", 180 * p, 120, .05, .16 * v); nz(a, t, .02, "lowpass", 600, .8, .12 * v); }),
  /* chains of the pause board: four small rings, then the board meets its hooks */
  chain: voice("chain", (a, t, p) => { [0, .05, .11, .16].forEach((d, i) => { tn(a, t + d, "sine", rr(3200, 4200) * p, 0, .05, .035 / (i + 1)); nz(a, t + d, .008, "highpass", 5000, .7, .05); });
    tn(a, t + .17, "triangle", 160 * p, 100, .06, .2); nz(a, t + .17, .03, "lowpass", 600, .8, .18); }),
  /* soft thud: the Book on the desk (30%) */
  thud: voice("thud", (a, t, p, v = .3) => { tn(a, t, "sine", 95 * p, 38, .32, v); nz(a, t, .1, "lowpass", 420, .7, v * .8); }),
  /* a slide that falls: a document filing away */
  fall: voice("fall", (a, t, p) => { const n = nz(a, t, .22, "bandpass", 2000, .9, .1); n.f.frequency.setValueAtTime(2000 * p, t); n.f.frequency.exponentialRampToValueAtTime(420, t + .2); }),
  tick3: voice("tick3", (a, t, p) => { tn(a, t, "square", 2400 * p, 0, .003, .02); }),
  /* kiss: the stamp (or a held danger plaque) meets the ink pad. Lowpassed noise under 400 Hz, soft 12 ms attack (§3.5) */
  kiss: voice("kiss", (a, t, p) => { const s = a.c.createBufferSource(); s.buffer = a.noise; const f = a.c.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 380 * p; f.Q.value = .6;
    const g = a.c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.3, t + .012); g.gain.exponentialRampToValueAtTime(.0001, t + .04);
    s.connect(f).connect(g).connect(a.out); s.start(t, Math.random()); s.stop(t + .08); }),
  whisper: voice("whisper", (a, t) => { nz(a, t, .25, "highpass", 3600, .5, .012); })
};
LL.sfx.bookOpen = () => { LL.sfx.thud(.3); kit("paper"); };
LL.sfx.bookClose = () => { kit("paper"); setTimeout(() => LL.sfx.thud(.2), T(250)); };
LL.sfx.page = () => { kit("paper"); LL.sfx.tick3(); };
LL.sfx.wicket = () => { kit("slide"); setTimeout(() => kit("bell", .05), T(420)); };
LL.sfx.denied = () => kit("denied");
const SOUND_IN = {book: () => LL.sfx.bookOpen(), drawer: () => LL.sfx.drawer(true), tool: () => LL.sfx.drawer(true), wicket: () => LL.sfx.wicket(), letter: () => kit("paper"),
  clip: () => { LL.sfx.clip(); kit("paper"); }, board: () => { LL.sfx.chain(); setTimeout(() => LL.sfx.knock(.7), T(170)); }, gazette: () => { kit("whoosh"); setTimeout(() => kit("press"), T(380)); }, doc: () => kit("slide")};
const SOUND_OUT = {book: () => LL.sfx.bookClose(), drawer: () => LL.sfx.drawer(false), tool: () => LL.sfx.drawer(false), board: () => LL.sfx.chain()};

/* ---------------- the stack ---------------- */
const TIER_Z = {moment: 40, tool: 50, doc: 60, board: 70};
class Desk {
  constructor(root, o = {}) {
    this.root = root; this.o = o; this.stack = []; this.subs = [];
    root.classList.add("ll-root"); root.setAttribute("data-ll-root", "");
    this.scrim = root.querySelector(":scope > .ll-scrim");
    if (!this.scrim) { this.scrim = document.createElement("div"); this.scrim.className = "ll-scrim"; root.appendChild(this.scrim); }
    this.scrim.setAttribute("aria-hidden", "true"); this.scrim.dataset.depth = "0";
    this.scrim.addEventListener("pointerdown", e => { if (e.button !== 0) return; e.preventDefault(); const t = this.topModal(); if (t) this.close(t.el, {reason: "veil"}); });
    LL.desks.push(this); if (!LL.active) LL.active = this;
  }
  on(fn) { this.subs.push(fn); return () => { this.subs = this.subs.filter(f => f !== fn); }; }
  emit(type, d = {}) { const ev = Object.assign({type, at: performance.now(), desk: this}, d); this.subs.forEach(f => { try { f(ev); } catch (err) { console.error(err); } });
    this.root.dispatchEvent(new CustomEvent("ll-panel", {detail: ev})); }
  entry(el) { return this.stack.find(e => e.el === el) || null; }
  isOpen(el) { const e = this.entry(el); return !!e && e.state !== "closing"; }
  live() { return this.stack.filter(e => e.state !== "closing"); }
  top() { const l = this.live(); return l[l.length - 1] || null; }
  topModal() { const l = this.live(); for (let i = l.length - 1; i >= 0; i--) if (l[i].modal) return l[i]; return null; }
  topTrap() { const l = this.live(); for (let i = l.length - 1; i >= 0; i--) if (l[i].trap) return l[i]; return null; }
  k() { const r = this.root.getBoundingClientRect(); return (r.width / (this.root.offsetWidth || r.width)) || 1; }
  /* centre and size of an element (or DOMRect) in root px, whatever the stage scale */
  box(t) { const k = this.k(), R = this.root.getBoundingClientRect(), r = t.getBoundingClientRect ? t.getBoundingClientRect() : t;
    return {x: (r.left + r.width / 2 - R.left) / k, y: (r.top + r.height / 2 - R.top) / k, w: r.width / k, h: r.height / k}; }
  setFrom(el, from) { const a = this.box(el), b = this.box(from);
    el.style.setProperty("--from-x", (b.x - a.x).toFixed(1) + "px"); el.style.setProperty("--from-y", (b.y - a.y).toFixed(1) + "px");
    el.style.setProperty("--from-sx", Math.max(.08, b.w / a.w).toFixed(3)); el.style.setProperty("--from-sy", Math.max(.06, b.h / a.h).toFixed(3)); }
  setTo(e, to) { const el = e.el;
    if (!to || !to.isConnected && !(to instanceof DOMRect)) { ["--to-x", "--to-y", "--to-s", "--to-r"].forEach(p => el.style.removeProperty(p)); return; }
    const a = this.box(el), b = this.box(to), s = e.kind === "letter" ? Math.max(.08, b.w / a.w) : Math.max(.1, Math.min(.42, (b.w / a.w) * 1.6));
    el.style.setProperty("--to-x", (b.x - a.x).toFixed(1) + "px"); el.style.setProperty("--to-y", (b.y - a.y).toFixed(1) + "px");
    el.style.setProperty("--to-s", s.toFixed(3)); el.style.setProperty("--to-r", (e.kind === "letter" ? 0 : (b.x > a.x ? 4 : -4)) + "deg"); }

  open(el, o = {}) {
    let e = this.entry(el);
    if (e && e.state !== "closing") { this.focusInto(e); return e; }
    if (e) { clearTimeout(e.timer); this.stack.splice(this.stack.indexOf(e), 1); }      /* reopened while closing: interrupt, never queue */
    const kind = o.kind || el.dataset.arrive || "doc"; el.dataset.arrive = kind;
    const tier = o.tier || ({wicket: "moment", board: "board", tool: "tool"}[kind] || "doc");
    let parent = o.parent ? this.entry(o.parent) : null;
    const board = this.live().find(x => x.tier === "board");
    if (!parent && board && tier === "doc") parent = board;                             /* Settings from the pause board is its child */
    let opener = o.opener || (document.activeElement && document.activeElement !== document.body ? document.activeElement : null);
    const filing = this.live().filter(x => !x.parent && (tier === "doc" && !parent ? (x.tier === "doc" || x.tier === "tool") : tier === "tool" && x.tier === "tool"));
    const inFiled = filing.find(x => opener && x.el.contains(opener));
    if (inFiled) opener = inFiled.opener;                                               /* opened from inside a document that is being filed: inherit its opener */
    filing.forEach(x => this.close(x.el, {reason: "filed"}));                           /* one document at a time: the second files the first (§9.9) */
    e = {el, o, kind, tier, parent, opener, state: "opening", label: o.label || el.getAttribute("aria-label") || el.id || kind,
      modal: o.modal != null ? o.modal : !(tier === "tool" || tier === "moment"), trap: o.trap != null ? o.trap : tier !== "tool", mandatory: !!o.mandatory};
    this.stack.push(e);
    el.hidden = false;
    if (!el.hasAttribute("role")) el.setAttribute("role", "dialog");
    if (e.modal || e.trap) el.setAttribute("aria-modal", "true"); else el.removeAttribute("aria-modal");
    el.toggleAttribute("data-mandatory", e.mandatory);
    const din = (LL.DUR[kind] || LL.DUR.doc)[0];
    if (o.from) this.setFrom(el, o.from);
    el.dataset.state = "closed"; void el.offsetWidth; el.dataset.state = o.instant ? "open" : "opening";
    if (o.instant) e.state = "open";
    this.layout();
    if (!o.instant && o.sound !== false && SOUND_IN[kind]) SOUND_IN[kind]();
    requestAnimationFrame(() => this.focusInto(e));
    if (!o.instant) e.timer = setTimeout(() => { if (e.state === "opening") { e.state = "open"; el.dataset.state = "open"; this.emit("opened", {entry: e}); } }, T(isReduced() ? 150 : din));
    this.emit("open", {entry: e, opener, filed: filing.map(x => x.label)});
    return e;
  }

  close(el, o = {}) {
    const e = el ? this.entry(el) : this.top(); if (!e || e.state === "closing") return false;
    const reason = o.reason || "code";
    if (e.mandatory && /^(esc|veil|right|x)$/.test(reason)) { this.refuse(e); return false; }
    if (e.o.onClose && e.o.onClose(reason, e) === false) return false;
    this.live().filter(c => c.parent === e).forEach(c => this.close(c.el, {reason: "parent"}));
    clearTimeout(e.timer); e.state = "closing";
    const kind = e.kind, dout = (LL.DUR[kind] || LL.DUR.doc)[1];
    const to = o.fileTo !== undefined ? o.fileTo : e.o.fileTo !== undefined ? e.o.fileTo : (kind === "letter" ? e.o.from : /^(book|wicket|doc|gazette)$/.test(kind) ? e.opener : null);
    el.removeAttribute("data-under"); this.setTo(e, to);
    el.style.setProperty("--dur-out", dout + "ms");
    const hadFocus = el.contains(document.activeElement);
    el.dataset.state = "closing";
    this.layout();
    if (!/^(filed|parent)$/.test(reason) || hadFocus && reason === "parent") this.restore(e, reason);
    if (o.sound !== false && reason !== "parent") (SOUND_OUT[kind] || LL.sfx.fall)();
    e.timer = setTimeout(() => { const i = this.stack.indexOf(e); if (i >= 0) this.stack.splice(i, 1); el.dataset.state = "closed"; el.removeAttribute("aria-modal"); this.emit("closed", {entry: e, reason}); }, T(isReduced() ? 120 : dout));
    this.emit("close", {entry: e, reason, to: to && to.id ? to.id : null});
    return true;
  }

  /* z-order, the scrim, the step-back of what lies beneath, inert, and the moment quiet */
  layout() {
    const live = this.live();
    live.forEach((e, i) => { e._z = e.parent && e.parent._z != null ? e.parent._z + 2 : TIER_Z[e.tier] + i; e.el.style.zIndex = e._z; });
    const topM = [...live].reverse().find(e => e.modal) || null;
    const depth = Math.min(2, live.filter(e => e.modal).length);
    this.scrim.dataset.depth = String(depth);
    if (topM) { this.scrim.style.zIndex = topM._z - 1; const c = this.box(topM.el), W = this.root.offsetWidth || 1920, H = this.root.offsetHeight || 1080;
      this.scrim.style.setProperty("--lamp-x", (c.x / W * 100).toFixed(1) + "%"); this.scrim.style.setProperty("--lamp-y", (c.y / H * 100).toFixed(1) + "%"); }
    live.forEach(e => e.el.toggleAttribute("data-under", !!topM && e !== topM && e._z < topM._z));
    [...this.root.children].forEach(c => {
      const should = !!topM && c !== this.scrim && !c.hasAttribute("data-ll-keep") && !c.contains(topM.el) && !live.some(e => e._z > topM._z && c.contains(e.el));
      if (should && !c.inert) { c.inert = true; c.setAttribute("data-ll-inerted", ""); }
      else if (!should && c.hasAttribute("data-ll-inerted")) { c.inert = false; c.removeAttribute("data-ll-inerted"); }
    });
    this.root.classList.toggle("ll-is-veiled", !!topM);
    this.root.classList.toggle("ll-has-moment", live.some(e => e.tier === "moment"));
    this.emit("layout", {depth, top: topM});
  }

  usable(t) { return !!t && t.isConnected && visible(t) && !t.closest('[data-state="closing"],[data-state="closed"]') && !t.disabled; }
  defaultFocus(e) { const el = e.el, w = e.o.focus; if (w === false) return null;
    const pick = typeof w === "string" ? el.querySelector(w) : w instanceof Element ? w : el.querySelector("[data-ll-autofocus]") || (e.mandatory && el.querySelector("[data-ll-safe]")) || focusables(el)[0];
    return pick && visible(pick) ? pick : focusables(el)[0] || null; }
  focusInto(e) { if (e.state === "closing" || e.o.focus === false) return; const f = this.defaultFocus(e);
    if (f) f.focus({preventScroll: true}); else { if (!e.el.hasAttribute("tabindex")) e.el.tabIndex = -1; e.el.focus({preventScroll: true}); } }
  /* focus returns to the control that opened it; if a trapping layer is still on top it goes there; if the opener is gone, a fallback */
  restore(e, reason) {
    let target = e.o.returnTo || e.opener, why = "opener";
    const top = this.topTrap();
    if (top && target && !top.el.contains(target)) { target = this.defaultFocus(top); why = "layer beneath"; }
    if (!this.usable(target)) { target = (top && this.defaultFocus(top)) || (this.o.fallback && this.o.fallback()) || null; why = "fallback"; }
    if (target) target.focus({preventScroll: true}); else if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    this.emit("focus", {entry: e, to: target, why, reason});
  }
  refuse(e) { const card = e.el.querySelector("[data-ll-shake]") || e.el; LL.shake(card, "small");
    const m = e.el.querySelector(".ll-must"); if (m) { m.classList.remove("is-flash"); void m.offsetWidth; m.classList.add("is-flash"); clearTimeout(m._t); m._t = setTimeout(() => m.classList.remove("is-flash"), 900); }
    kit("denied"); this.emit("refuse", {entry: e}); }
  escape() { const t = this.top(); if (!t) { this.emit("pause"); return; } this.close(t.el, {reason: "esc"}); }
  closeAll(reason = "code") { [...this.live()].reverse().forEach(e => { if (!e.parent) { e.mandatory = false; this.close(e.el, {reason, sound: false}); } }); }
}
LL.desks = LL.desks || [];
LL.mount = (root, o) => new Desk(root, o);
LL.activate = d => { LL.active = d; return d; };

/* ---------------- keyboard and pointer (§6.2): Esc, right-click, Tab trap, ⌘. ---------------- */
addEventListener("keydown", e => {
  const d = LL.active; if (!d || !visible(d.root)) return;
  if (e.key === "Escape") {
    if (document.querySelector(".ll-hangtag.is-on:not(.is-pinned)")) return;   /* the hang tag closes first */
    e.preventDefault(); e.stopImmediatePropagation(); d.escape(); return;
  }
  if (e.key === "Tab") {
    const t = d.topTrap(); if (!t) return;
    const f = focusables(t.el); e.preventDefault(); if (!f.length) return;
    const i = f.indexOf(document.activeElement), j = i < 0 ? (e.shiftKey ? f.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + f.length) % f.length;
    f[j].focus(); return; /* the core ticks on the focus move */
  }
  if ((e.metaKey || e.ctrlKey) && e.key === ".") { e.preventDefault(); d.emit("pause"); }
}, true);
addEventListener("contextmenu", e => {
  const d = LL.active; if (!d || !d.root.contains(e.target)) return;
  if (e.target.closest && e.target.closest("input,textarea,[contenteditable='true']")) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const t = d.top(); if (t) d.close(t.el, {reason: "right"}); else d.emit("back");
}, true);

/* ---------------- effects ---------------- */
/* LLPanels.shake(el, 'small'|'medium'|'large', {hud}) · calm: a 2-pulse red rim instead (§2.5) */
LL.shake = (el, tier = "small", o = {}) => {
  if (!el) return;
  if (isReduced()) { const f = document.createElement("i"); f.className = "ll-flashrim"; f.setAttribute("aria-hidden", "true");
    if (getComputedStyle(el).position === "static") el.style.position = "relative"; el.appendChild(f); setTimeout(() => f.remove(), 1100); return; }
  const c = "ll-shake--" + tier; el.classList.remove(c); void el.offsetWidth; el.classList.add(c); clearTimeout(el._sh); el._sh = setTimeout(() => el.classList.remove(c), T(tier === "large" ? 520 : 320));
  if (tier === "large" && o.hud) { const h = o.hud; h.classList.remove("ll-shake--hud"); void h.offsetWidth; h.classList.add("ll-shake--hud"); setTimeout(() => h.classList.remove("ll-shake--hud"), T(520)); }
};
/* LLPanels.turn(spread, {dir:1|-1, render, left, right}) → Promise. render() writes the new pages; the leaf carries copies. */
LL.turn = (spread, o = {}) => new Promise(res => {
  const L = spread.querySelector(o.left || ".ll-pageL"), R = spread.querySelector(o.right || ".ll-pageR"), dir = o.dir < 0 ? -1 : 1;
  if (spread._curl) spread._curl();
  if (isReduced() || !L || !R) { o.render(); [L, R].forEach(p => { if (!p) return; p.classList.remove("ll-xfade"); void p.offsetWidth; p.classList.add("ll-xfade"); }); LL.sfx.page(); res(); return; }
  const cl = n => { const c = n.cloneNode(true); c.removeAttribute("id"); c.querySelectorAll("[id]").forEach(x => x.removeAttribute("id")); c.setAttribute("aria-hidden", "true"); c.inert = true;
    Object.assign(c.style, {position: "absolute", left: "0", top: "0", width: "100%", height: "100%", margin: "0"}); return c; };
  const oldL = cl(L), oldR = cl(R);
  o.render();
  const newL = cl(L), newR = cl(R);
  const place = (cls, p) => { const d = document.createElement("div"); d.className = cls; d.setAttribute("aria-hidden", "true");
    Object.assign(d.style, {left: p.offsetLeft + "px", top: p.offsetTop + "px", width: p.offsetWidth + "px", height: p.offsetHeight + "px"}); return d; };
  const fromP = dir > 0 ? R : L, toP = dir > 0 ? L : R;
  const hold = place("ll-curl-hold", toP); hold.appendChild(dir > 0 ? oldL : oldR);
  const shade = place("ll-curl-shade " + (dir > 0 ? "is-r" : "is-l"), fromP);
  const leaf = place("ll-curl " + (dir > 0 ? "ll-curl--fwd" : "ll-curl--back"), fromP);
  const f = document.createElement("div"); f.className = "ll-curl__face"; f.appendChild(dir > 0 ? oldR : oldL);
  const b = document.createElement("div"); b.className = "ll-curl__face ll-curl__face--b"; b.appendChild(dir > 0 ? newL : newR);
  leaf.append(f, b); spread.append(hold, shade, leaf); LL.sfx.page();
  let t = 0; const done = () => { clearTimeout(t); hold.remove(); shade.remove(); leaf.remove(); spread._curl = null; res(); };
  t = setTimeout(done, T(310)); spread._curl = done;
});
/* LLPanels.wait(host, {words, task, onCancel, cancelLabel, onDone}) → {progress(p), done(ok)} · the §9.11 ladder */
LL.wait = (host, o = {}) => {
  const t0 = performance.now(), lbl = host.querySelector("[data-ll-label]"), orig = lbl ? lbl.textContent : null; let cb = null, st = "";
  if (host._wait) host._wait.done(false);
  host.setAttribute("aria-busy", "true");
  const set = s => { st = s; host.dataset.wait = s; };
  const timers = [setTimeout(() => set("dots"), 300), setTimeout(() => { set("words"); if (lbl && o.words) lbl.textContent = o.words; }, 1000),
    setTimeout(() => { set("cancel"); if (!o.onCancel) return; cb = document.createElement("button"); cb.type = "button"; cb.className = "ll-btn ll-btn--secondary ll-btn--sm ll-wait__cancel"; cb.id = (host.id || "wait") + "-cancel";
      cb.textContent = o.cancelLabel || "Cancel"; cb._hs = 1; cb.addEventListener("click", () => { ctl.done(false); o.onCancel(); }); host.insertAdjacentElement("afterend", cb); }, 10000)];
  const ctl = host._wait = {
    progress(p) { host.style.setProperty("--ll-p", Math.max(0, Math.min(1, p))); },
    done(ok = true) { timers.forEach(clearTimeout); host.removeAttribute("aria-busy"); delete host.dataset.wait; if (lbl && orig != null) lbl.textContent = orig; if (cb) cb.remove(); host._wait = null; if (o.onDone) o.onDone(ok, performance.now() - t0); },
    get state() { return st; }};
  if (o.task && o.task.then) o.task.then(() => ctl.done(true), () => ctl.done(false));
  return ctl;
};
/* LLPanels.type(el, text, {cps, ding}) → Promise · a typed status line ("Setting type…") */
LL.type = (el, text, o = {}) => new Promise(res => {
  clearTimeout(el._tt); el.classList.add("ll-typeline"); el.classList.remove("is-done");
  const end = () => { if (o.ding) kit("ding"); if (o.caret === false) el.classList.add("is-done"); res(); };
  if (isReduced() || o.instant) { el.textContent = text; end(); return; }
  let i = 0; el.textContent = ""; const cps = o.cps || 22;
  const step = () => { if (i >= text.length) { end(); return; } const ch = text[i++]; el.textContent = text.slice(0, i); if (ch !== " ") kit("typewriter", 1);
    el._tt = setTimeout(step, (1000 / cps) * (ch === " " ? 1.5 : /[.…,]/.test(ch) ? 2.6 : rr(.7, 1.3))); };
  step();
});
/* LLPanels.tube(capsule, {onLand}) · LLPanels.pop(el) */
LL.tube = (cap, o = {}) => { cap.classList.remove("is-drop"); void cap.offsetWidth; cap.classList.add("is-drop"); LL.sfx.tube();
  setTimeout(() => o.onLand && o.onLand(), isReduced() ? 120 : T(640)); setTimeout(() => cap.classList.remove("is-drop"), isReduced() ? 620 : T(920)); };
LL.pop = el => { el.classList.remove("ll-pop--pm"); void el.offsetWidth; el.classList.add("ll-pop--pm"); };
if (window.Kit) window.Kit.panels = LL;
})();

/* =====================================================================
   C9. BINDINGS: tie the twelve families to the one core
   ===================================================================== */
(() => {
"use strict";
const LL = window.LL, Kit = window.Kit, A = LL.audio;
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));

/* ---- C9.1 family registry: LL.<family> is the documented name; the old globals stay as aliases ---- */
Object.assign(LL, {
  actions: window.PA, buttons: window.LL2, nav: window.LLNav, toggles: Kit.tg, num: window.LLNum, text: window.TX,
  cards: window.LLCards, stamps: window.LLStamps, feedback: window.LLFeedback, board: window.LLBoard, ledger: window.LLLedger, panels: window.LLPanels});

/* ---- C9.2 one mute: every family's setMuted now mutes all of them, and the v1 M key / .ll-mute knob too ---- */
A.adopt("kit", Kit.audio); A.adopt("actions", LL.actions && LL.actions.audio); A.adopt("buttons", LL.buttons && LL.buttons.audio);
A.adopt("nav", LL.nav && LL.nav.audio); A.adopt("feedback", LL.feedback && LL.feedback.audio); A.adopt("board", LL.board && LL.board.audio);
A.adopt("num", LL.num); if (LL.text) A.adopt("text", LL.text, "mute");
A.setMuted(A.muted);

/* ---- C9.3 one calm switch: every family's own setter routes to LL.setCalm ---- */
if (LL.actions) LL.actions.setMotion = m => LL.setCalm(m === "calm");
[LL.buttons, LL.nav, LL.num, LL.text].forEach(f => { if (f) f.setCalm = on => LL.setCalm(on); });
if (LL.feedback) LL.feedback.setReduced = on => LL.setCalm(on == null ? null : on);
Kit.setReducedMotion = on => LL.setCalm(on);
if (document.documentElement.classList.contains("ll-rm") || matchMedia("(prefers-reduced-motion: reduce)").matches) LL.setCalm(null);

/* ---- C9.4 one sound bank: Kit.sfx gains every family voice it lacked (chock, seat, kiss, knock, clack, pencil, …) ---- */
const donors = [LL.feedback, LL.stamps, LL.cards, LL.panels, LL.nav, LL.buttons, LL.actions, LL.board, LL.num, LL.text, LL.ledger].map(f => f && f.sfx).filter(Boolean);
donors.forEach(b => Object.keys(b).forEach(k => { if (typeof b[k] === "function" && !Kit.sfx[k] && k !== "room") Kit.sfx[k] = b[k]; }));
Kit.sfx.room = fn => LL.sfx.room(fn);

/* ---- C9.5 canonical helpers (one name each; the family originals remain for their own controls) ---- */
LL.press = (el, o) => LL.cards.press(el, o);                  /* §2.3 press cycle for any pressable you build */
LL.guard = (el, ms) => LL.buttons.guard(el, ms);              /* 350 ms meaning-change guard */
LL.busy = (el, o) => LL.buttons.busy(el, o);                  /* dots at 300 ms, verb at 1 s, Cancel at 10 s */
LL.shake = (el, tier, o) => LL.feedback.shake(el, tier, o);   /* small | medium | large, {hud}; calm → rim flash */
LL.impress = (host, kind, o) => LL.stamps.impress(host, kind, o);
LL.fmt = (n, o) => Kit.formatF(n, o);
LL.hydrate = (r = document) => {
  Kit.hydrate(r); LL.buttons && LL.buttons.init(r); LL.actions && LL.actions.enhance(r); LL.toggles && LL.toggles.hydrate(r);
  LL.cards && LL.cards.hydrate(r); LL.text && LL.text.hydrate && LL.text.hydrate(r); return r; };

/* ---- C9.6 v1 shims for the components kit v2 retired ---- */
Kit.showTag = t => LL.tag.show(t, true);
Kit.hideTag = () => LL.tag.hide();
/* v1 .ll-stamp → the stamps family's impression (canonical kinds) or the cards family's free-text impression */
Kit.stamp = (target, o = {}) => {
  const kinds = LL.stamps && LL.stamps.KINDS ? Object.keys(LL.stamps.KINDS) : [], word = String(o.text || "PAID").toLowerCase();
  if (kinds.includes(word)) return LL.stamps.impress(target, word, {at: o.at, tilt: o.tilt, sound: o.sound});
  return LL.cards.impress(target, {text: o.text, sub: o.sub, color: o.color, shape: o.size === "round" ? "round" : "rect", at: o.at, tilt: o.tilt});
};
/* v1 Kit.renderRibbon → the board family's ribbon */
Kit.renderRibbon = (el, s = {}) => { const r = LL.board.ribbon.build(el, {owners: s.owners, levels: s.levels, tokens: s.tokens, you: s.you});
  (s.mortgaged || []).forEach(i => r.set(i, {mortgaged: true})); return r; };

/* ---- C9.7 markup builders for the secondary family (the markup the specimen ships) ---- */
const G = (n, cls = "") => `<svg class="ll-glyph ${cls}" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-${n}"/></svg>`;
const MUTE_G = `<svg class="ll-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.4h3.7L12.2 5.6v12.8L7.7 14.6H4z" fill="currentColor" stroke="none"/><g class="g-on"><path d="M15.4 9.3c1.1 1.6 1.1 3.8 0 5.4"/><path d="M18.1 6.9c2.3 3 2.3 7.2 0 10.2"/></g><g class="g-off" stroke="#8a2a1f"><path d="M15.4 9.4l5 5.2M20.4 9.4l-5 5.2"/></g></svg>`;
const TA = o => [o.tag && `data-tag="${esc(o.tag)}"`, o.body && `data-tag-d="${esc(o.body)}"`, o.key && `data-tag-key="${esc(o.key)}"`, o.reason && `data-tag-why="${esc(o.reason)}" data-reason="${esc(o.reason)}"`].filter(Boolean).join(" ");
const PICT = {
  book: `<svg class="ll-door__pict" viewBox="0 0 30 30" aria-hidden="true"><path d="M4 6Q10 4 15 7Q20 4 26 6V24Q20 22 15 25Q10 22 4 24Z" fill="#5b2a1d" stroke="#2a1c0a" stroke-width="1.6" stroke-linejoin="round"/><path d="M15 7V25" stroke="#2a1c0a" stroke-width="1.4"/><path d="M7 10Q10 9 12.5 10.5M7 14Q10 13 12.5 14.5M7 18Q10 17 12.5 18.5M17.5 10.5Q20 9 23 10M17.5 14.5Q20 13 23 14" stroke="#e8cd83" stroke-width="1" fill="none"/></svg>`,
  post: `<svg class="ll-door__pict" viewBox="0 0 30 30" aria-hidden="true"><rect x="3.5" y="7" width="23" height="16" rx="1.5" fill="#f1e8d0" stroke="#2a1c0a" stroke-width="1.6"/><path d="M4 8L15 17L26 8" fill="none" stroke="#2a1c0a" stroke-width="1.6" stroke-linejoin="round"/><path d="M4 22L12 15M26 22L18 15" stroke="#2a1c0a" stroke-width="1.2"/><circle cx="15" cy="17" r="2.6" fill="#a3271f" stroke="#5a120c" stroke-width=".8"/></svg>`,
  bourse: `<svg class="ll-door__pict" viewBox="0 0 30 30" aria-hidden="true"><path d="M3 11L15 4L27 11Z" fill="#e8dfc8" stroke="#2a1c0a" stroke-width="1.5" stroke-linejoin="round"/><circle cx="15" cy="8.3" r="1.4" fill="#2a1c0a"/><path d="M4 12H26" stroke="#2a1c0a" stroke-width="1.4"/><path d="M6.5 13V21.5M10.8 13V21.5M15 13V21.5M19.2 13V21.5M23.5 13V21.5" stroke="#2a1c0a" stroke-width="2.1"/><path d="M4 23H26M3 26H27" stroke="#2a1c0a" stroke-width="1.6"/></svg>`};
const WIN = {book: "", post: '<span class="ll-door__flap"></span><span class="ll-door__env e1"></span><span class="ll-door__env e2"></span>', bourse: '<span class="ll-door__tape"><span class="ll-door__run"></span></span>'};
const DTAG = {book: ["The Book", "Your ledger, estate, market and charters. Every chapter is open from turn one.", "B"],
  post: ["Post", "The drawer is empty. Letters arrive by tube.", "P"],
  bourse: ["The Bourse", "Trade from anywhere, at any time. Remote orders pay 1% commission + 1% half-spread; ƒ0 on the Bourse floor.", "T"]};
if (LL.buttons) LL.buttons.tpl = {
  glyph: G, muteGlyph: MUTE_G, attrs: TA,
  sec: o => `<button type="button" class="ll-sec ll-sec--${o.size || "m"}${o.danger ? " ll-sec--danger" : ""}${o.cls ? " " + o.cls : ""}" id="${o.id}" ${TA(o)} ${o.attrs || ""}>${o.danger ? G("warn", "ll-sec__i") : ""}${o.icon ? G(o.icon, "ll-sec__i") : ""}<span class="ll-sec__t">${o.label}</span>${o.key ? `<span class="ll-keycap">${o.key}</span>` : ""}</button>`,
  key: o => `<button type="button" class="ll-ibtn ll-ibtn--${o.size || "m"}${o.knob ? " ll-ibtn--knob" : ""}${o.cls ? " " + o.cls : ""}" id="${o.id}" aria-label="${esc(o.label)}" ${TA(o)} ${o.attrs || ""}>${o.glyph === "mute" ? MUTE_G : G(o.glyph)}</button>`,
  plate: o => `<button type="button" class="ll-arrowplate${o.cls ? " " + o.cls : ""}" id="${o.id}" aria-label="${esc(o.label)}" ${TA(o)} ${o.attrs || ""}>${G(o.glyph || "arrow")}</button>`,
  door: o => { const [nm, body, key] = DTAG[o.kind]; const name = o.kind === "book" ? "Book" : o.kind === "post" ? "Post" : "Bourse";
    return `<button type="button" class="ll-door ll-door--${o.kind}${o.cls ? " " + o.cls : ""}" id="${o.id}" data-name="${nm}" data-opens="${o.kind}" aria-expanded="false" aria-label="${nm} (${key})" ${TA({tag: nm, body: o.body || body, key})} ${o.attrs || ""}>
    <span class="ll-door__win" aria-hidden="true">${WIN[o.kind]}</span>${PICT[o.kind]}<span class="ll-door__lbl">${name}<span class="ll-keycap">${key}</span></span>
    ${o.kind === "post" ? '<span class="ll-sb-seal is-zero" data-n="0" aria-hidden="true">0</span>' : ""}${o.kind === "bourse" ? '<span class="ll-door__floor" aria-hidden="true">Floor</span>' : ""}</button>`; }
};

/* ---- C9.8 boot order: anything the families wired before the core existed gets the v2 behaviour now ---- */
document.dispatchEvent(new CustomEvent("ll-ready", {detail: {version: LL.version}}));
})();
