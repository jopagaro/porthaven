/* =====================================================================
   LIEN & LEDGER · UI KIT · kit.js
   One global: window.Kit. No dependencies. Load after kit.css, at the end
   of <body> (or with defer). It auto-runs: scales the stage, generates the
   paper grain, injects the shared SVG patterns, hydrates components, wires
   tooltips/show-working, the keyboard grammar and the sound bank.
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
  if (t && t.x != null && t.y != null && !(t instanceof Element)) return {x: t.x, y: t.y};
  const r0 = st.getBoundingClientRect(), k = r0.width / 1920 || 1;
  if (t && t.clientX != null) return {x: (t.clientX - r0.left) / k, y: (t.clientY - r0.top) / k};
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
  let c; try { c = new AC(); } catch (e) { return; }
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
let tagEl = null, tagFor = null, tagT = 0;
function tagBuild(t) {
  const work = t.getAttribute("data-work");
  // each line is "label   value" (two or more spaces between); a line starting with "=" is the total
  const lines = work ? work.split("\n").filter(l => l.trim()).map(l => { const t = l.trim(), tot = /^=/.test(t), parts = t.replace(/^=\s*/, "").split(/\s{2,}/);
    const lab = parts.length > 1 ? parts.slice(0, -1).join(" ") : parts[0], val = parts.length > 1 ? parts[parts.length - 1] : "";
    return `<span class="r${tot ? " tot" : ""}${/^\s/.test(l) ? " sub" : ""}"><span>${tot ? "= " : ""}${esc(lab)}</span><span>${esc(val)}</span></span>`; }).join("") : "";
  return `<span class="ll-tag__k">${esc(t.getAttribute("data-tip") || "")}</span>`
    + (t.hasAttribute("data-tip-v") ? `<span class="ll-tag__v">${esc(t.getAttribute("data-tip-v"))}</span>` : "")
    + (t.hasAttribute("data-tip-d") ? `<span class="ll-tag__d">${esc(t.getAttribute("data-tip-d"))}</span>` : "")
    + (work ? `<span class="ll-tag__work">${lines}</span><span class="ll-tag__hint">Hold <span class="ll-kbd">Alt</span> to show working</span>` : "");
}
Kit.showTag = (t) => {
  if (!Kit.stage) return;
  if (!tagEl) { tagEl = document.createElement("div"); tagEl.className = "ll-tag"; tagEl.setAttribute("role", "tooltip"); tagEl.id = "ll-tag"; Kit.stage.appendChild(tagEl); }
  tagFor = t; tagEl.innerHTML = tagBuild(t); tagEl.classList.remove("is-on");
  t.setAttribute("aria-describedby", "ll-tag");
  const r = Kit.toStage(t), tw = tagEl.offsetWidth, th = tagEl.offsetHeight;
  let x = r.left + Math.min(r.w, 60) - 26, y = r.top + r.h + 12;
  if (y + th > 1080 - 24) y = r.top - th - 12;
  x = clamp(x, 24, 1920 - 24 - tw); y = clamp(y, 24, 1080 - 24 - th);
  tagEl.style.left = x + "px"; tagEl.style.top = y + "px";
  void tagEl.offsetWidth; tagEl.classList.add("is-on");
};
Kit.hideTag = () => { clearTimeout(tagT); if (tagFor) tagFor.removeAttribute("aria-describedby"); tagFor = null; if (tagEl) tagEl.classList.remove("is-on"); };
document.addEventListener("pointerover", e => {
  const t = e.target.closest && e.target.closest("[data-tip]");
  if (t === tagFor) return; clearTimeout(tagT);
  if (!t) { Kit.hideTag(); return; }
  tagT = later(() => Kit.showTag(t), document.documentElement.classList.contains("ll-alt") ? 0 : 300);
});
document.addEventListener("pointerdown", () => Kit.hideTag(), true);
document.addEventListener("focusin", e => { const t = e.target.closest && e.target.closest("[data-tip]"); if (t && e.target.matches(":focus-visible")) Kit.showTag(t); else Kit.hideTag(); });
let hoverTip = null;
document.addEventListener("pointerover", e => { hoverTip = e.target.closest ? e.target.closest("[data-tip]") : null; }, true);
const setAlt = on => {
  const was = document.documentElement.classList.contains("ll-alt"); if (was === on) return;
  document.documentElement.classList.toggle("ll-alt", on);
  // re-place the open tag (it grows with the working) or open one for the hovered number at once
  if (tagFor) Kit.showTag(tagFor); else if (on && hoverTip) { clearTimeout(tagT); Kit.showTag(hoverTip); }
};
addEventListener("keydown", e => { if (e.key === "Alt") { e.preventDefault(); setAlt(true); } });
addEventListener("keyup", e => { if (e.key === "Alt") { e.preventDefault(); setAlt(false); } });
addEventListener("blur", () => setAlt(false));

/* ---------------------------------------------------------------------
   8. KEYBOARD GRAMMAR (GAME_UX §4.3)
   Esc / right-click: close the top document. Alt: show working. Space: the
   primary action. M: mute. Kit.key(k, fn) for screen keys (B, P, T, 1/2/3…).
   --------------------------------------------------------------------- */
const layers = [];
/* Kit.open(el, {onClose, dim, focus}) pushes a closable layer. Kit.close() pops it. */
Kit.open = (el, o = {}) => {
  layers.push({el, o, prev: document.activeElement, hidden: el.hasAttribute("hidden")});
  el.removeAttribute("hidden"); void el.offsetWidth; el.classList.add("is-open");
  if (o.dim) { o.dim.classList.add("is-on"); }
  const f = o.focus === false ? null : (o.focus || el.querySelector("[autofocus], .ll-btn, button, [tabindex='0'], input"));
  if (f) f.focus({preventScroll: true});
  sfx.slide(); return el;
};
Kit.close = (el) => {
  const i = el ? layers.findIndex(l => l.el === el) : layers.length - 1; if (i < 0) return false;
  const [L] = layers.splice(i, 1);
  if (L.o.onClose && L.o.onClose(L.el) === false) { layers.splice(i, 0, L); return false; }
  L.el.classList.remove("is-open"); if (L.o.dim) L.o.dim.classList.remove("is-on");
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
    if (tagFor) { Kit.hideTag(); e.preventDefault(); return; }
    if (typing) { e.target.blur(); }
    if (layers.length) { e.preventDefault(); Kit.close(); return; }
    document.dispatchEvent(new CustomEvent("ll-escape")); return;
  }
  if (!typing && key === "m" && !e.altKey) { e.preventDefault(); AU.start(); AU.toggleMute(); return; }
  if (!typing && key === "space" && Kit._primary && !(e.target.closest && e.target.closest("button, [role='button'], a, [role='switch'], [role='radio'], [role='tab']") && e.target !== Kit._primary)) {
    e.preventDefault(); if (!e.repeat && !Kit._primary.disabled && Kit._primary.getAttribute("aria-disabled") !== "true") { Kit._primary.classList.add("is-active"); later(() => Kit._primary.classList.remove("is-active"), 140); Kit._primary.click(); } return;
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
  // segmented + paper radios
  $$(".ll-seg[role='radiogroup']", root).forEach(g => { if (g._h) return; g._h = 1; radioGroup(g, "button", () => sfx.click()); });
  $$("[role='radiogroup'].ll-radios", root).forEach(g => { if (g._h) return; g._h = 1; radioGroup(g, ".ll-check", () => sfx.click()); });
  $$(".ll-check[role='checkbox']", root).forEach(c => { if (c._h) return; c._h = 1; if (!c.querySelector(".box")) c.insertAdjacentHTML("afterbegin", `<span class="box" aria-hidden="true"></span>`);
    c.addEventListener("click", () => { if (c.getAttribute("aria-disabled") === "true") { sfx.denied(); return; } c.setAttribute("aria-checked", String(c.getAttribute("aria-checked") !== "true")); sfx.tick(1.4); c.dispatchEvent(new CustomEvent("ll-change", {bubbles: true, detail: {checked: c.getAttribute("aria-checked") === "true"}})); }); });
  $$(".ll-check[role='radio']", root).forEach(c => { if (!c.querySelector(".box")) c.insertAdjacentHTML("afterbegin", `<span class="box" aria-hidden="true"></span>`); });
  // levers
  $$(".ll-lever", root).forEach(l => { if (l._h) return; l._h = 1; l.setAttribute("role", "switch"); l.type = "button";
    let plate = l.querySelector(".ll-lever__plate"); if (!plate) { plate = document.createElement("span"); plate.className = "ll-lever__plate"; l.prepend(plate); }
    if (!plate.querySelector("svg")) plate.innerHTML = Kit.leverSVG() + `<span class="ll-padlock">${Kit.padlockSVG()}</span>`;
    const st = l.querySelector(".ll-lever__state");
    const paint = () => { if (st) st.textContent = l.getAttribute("aria-checked") === "true" ? (l.dataset.on || "On") : (l.dataset.off || "Off"); };
    paint();
    l.addEventListener("click", () => { if (l.getAttribute("aria-disabled") === "true") { sfx.denied(); const p = l.querySelector(".ll-padlock"); return; }
      l.setAttribute("aria-checked", String(l.getAttribute("aria-checked") !== "true")); paint(); sfx.lever();
      l.dispatchEvent(new CustomEvent("ll-change", {bubbles: true, detail: {checked: l.getAttribute("aria-checked") === "true"}})); }); });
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
  // faders: paint the fill, mirror the value into a readout [data-for=id]
  $$(".ll-range", root).forEach(r => { if (r._h) return; r._h = 1;
    const paint = () => { const p = (r.value - (r.min || 0)) / ((r.max || 100) - (r.min || 0)) * 100; r.style.setProperty("--v", p + "%");
      $$(`[data-for="${r.id}"]`).forEach(o => o.textContent = r.value); };
    paint(); r.addEventListener("input", () => { paint(); if (+r.value % 10 === 0) sfx.dial(); }); r.addEventListener("change", () => sfx.click()); });
  // odometers declared in markup
  $$(".ll-odo[data-value]", root).forEach(o => { if (o._h) return; o._h = 1; Kit.odometer(o, +o.dataset.value, {decimals: +(o.dataset.decimals || 0), prefix: o.dataset.prefix}); });
  // stamps that ask for a random tilt
  $$(".ll-stamp[data-tilt='random']", root).forEach(s => { s.style.setProperty("--tilt", Kit.tilt() + "deg"); s.removeAttribute("data-tilt"); });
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
  // generic brass feedback: a click on press, a clunk on commit
  $$(".ll-btn, .ll-door, .ll-knob:not(.ll-mute), button.ll-plate, .ll-seg > button", root).forEach(b => { if (b._hs) return; b._hs = 1;
    b.addEventListener("pointerenter", () => { if (!b.disabled && b.getAttribute("aria-disabled") !== "true") sfx.click(.6); });
    b.addEventListener("click", () => { if (b.disabled || b.getAttribute("aria-disabled") === "true") { sfx.denied(); return; } if (!b.dataset.sound) sfx.clunk(); else if (b.dataset.sound !== "none" && sfx[b.dataset.sound]) sfx[b.dataset.sound](); }); });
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
