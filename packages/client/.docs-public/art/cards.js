/* =====================================================================
   LIEN & LEDGER · CARD ART · docs/art/cards.js
   Every Gazette, Ministry Memo and Market Tip card from GAME_DESIGN §17,
   drawn procedurally: an engraved SVG vignette per card, a period layout
   per deck (newspaper clipping / ministry form / whispered call-slip),
   and a distinct back per deck.

   API (window.PorthavenCards):
     ids                       all 40 card ids, in deck order
     decks                     { gazette:[ids], memo:[ids], tip:[ids] }
     cards                     { id: {id, deck, n, title, effect, note, ...} }
     get(id)                   the card's data object
     render(container, id, opts)      -> the card front element (appended)
     renderBack(container, deck)      -> a card back element ("gazette"|"memo"|"tip")
     renderFlip(container, id, opts)  -> a flippable card (back first)
     flip(flipEl, faceUp?)     turns a renderFlip card; returns the new state
     fit(root)                 re-runs text fitting; normally automatic (each card's
                               text box is watched for size changes and web-font loads)
     vignette(id)              the bare engraved SVG markup for a card

   opts: { ticker:"GLC" }      fills the [ticker] blank on tips 9, 11, 12
         { direction:"up"|"down" }  tip 10 (base rate) and memo 14 (cycle)
         { edition:"Q2 Y3" }   prints a date on Gazette / Memo
   Self-contained: no images, no network except Google Fonts (injected if
   the page has not already linked them).
   ===================================================================== */
(function () {
"use strict";

/* ---------------------------------------------------------------------
   0. CARD DATA (GAME_DESIGN §17; recent rule decisions applied)
   --------------------------------------------------------------------- */
const G = [
 ["gz-harbour-fire","HARBOUR FIRE AT PIER 7",
  "The Harbour Fire disaster strikes immediately.",
  "In the Docks and the Canal District each building has a 30% chance to lose a level. HSL −15%.",
  "Bonded warehouses ablaze on the east quay; brigades called from three wards as cargo burns into the night.",
  "The scene at Pier 7, from the Customs House steps."],
 ["gz-tram-strike","TRAMWAY WORKERS WALK OUT",
  "Tram squares charge nothing this round. PTC −10%.","",
  "Cars stand idle in the sheds as motormen down tools over the new timetable.",
  "Pickets at the Harbour Tramway depot."],
 ["gz-royal-visit","ROYAL VISIT ANNOUNCED",
  "Embassy Row & Crown Heights LVI +5%. Mood +5.","",
  "Bunting goes up along Ambassador's Mile as the Palace confirms a state visit to the Free City.",
  "The royal motor, as it is expected to appear."],
 ["gz-typhoid-scare","TYPHOID SCARE IN OLD MARKET",
  "If Waterworks upkeep was skipped last quarter: an outage, and the holder is sued. Otherwise PWW +5% (“praised for clean water”).","",
  "Physicians trace the cases to a public pump; the Waterworks' maintenance ledger is called for.",
  "The condemned pump, Fishmonger's Row."],
 ["gz-naval-contract","FOUNDRY WINS NAVAL CONTRACT",
  "FSI earnings +40% next quarter.","",
  "The Admiralty orders armour plate and gun forgings; the furnaces will burn day and night.",
  "A cruiser hull on the Foundry slipway."],
 ["gz-councillor-exposed","GAZETTE EXPOSES COUNCILLOR",
  "A random Corrupt councillor resigns, and a by-election follows next quarter. Anyone who bribed them: scandal +10.","",
  "Our camera catches a member of the Council leaving a harbour warehouse at midnight.",
  "The councillor, photographed by this newspaper."],
 ["gz-bank-run","RUN ON THE MERCHANT BANK",
  "MBP −20%. Margin maintenance rises to 40% this turn.","",
  "Depositors queue round the block from dawn; the Merchant Bank shutters its doors at noon.",
  "The queue in Guildhall Lane, ten o'clock."],
 ["gz-cold-snap","COLD SNAP GRIPS CITY",
  "GLC +15%. Every ward under a Gouging rent policy strikes at once.","",
  "The canals freeze solid and coal doubles by the hour; tenants refuse to pay for cold rooms.",
  "Barge Walk under ice."],
 ["gz-speculative-mania","SPECULATIVE MANIA",
  "Volatility (σ) doubles for one quarter. All stocks +5%.","",
  "Clerks, cabmen and widows crowd the Bourse gallery. Every share is a sure thing.",
  "The trading floor at the opening bell."],
 ["gz-university-endowment","UNIVERSITY RECEIVES ENDOWMENT",
  "University Heights LVI +8%.","",
  "A shipping heiress leaves her fortune to the Lyceum: a library, a telescope and a hall of residence.",
  "The Lyceum and the Observatory on the Rise."],
 ["gz-dockers-unionise","DOCKERS UNIONISE",
  "HSL wage bill +ƒ100 permanently. Docks rent policy is capped at Firm.","",
  "Five thousand men march behind one banner; the Shipping Line must now treat with the Union.",
  "The Union banner on Wharf Row."],
 ["gz-airship-mast","AIRSHIP MAST PROPOSED",
  "The Airship Mast Infrastructure Bill is tabled automatically.",
  "If the Council passes it: Crown Heights LVI +10%.",
  "A syndicate proposes a mooring mast above Crown Heights; the Council must now debate the Bill.",
  "An artist's projection of the Crown Heights mast."],
 ["gz-treasurer-missing","TREASURER MISSING, BOOKS “MISPLACED”",
  "The seat with the highest net worth is audited.",
  "Audited for 1 quarter: every handshake money flow is checked, and no new Harbourmaster loans.",
  "The City Treasurer has not been seen since Tuesday. The strongroom was found open.",
  "The Treasurer's strongroom, as found."],
 ["gz-foundry-crime-wave","CRIME WAVE IN THE FOUNDRY",
  "Foundry Quarter crime +2.","",
  "Cutpurses and coke thieves work the Foundry lanes after dark; the constabulary asks for more men.",
  "Night patrol on Anvil Row."]
];
const M = [
 ["mm-base-rate-raised","Exchequer Raises Base Rate","Office of the Exchequer","BY ORDER",
  "Base rate +1 percentage point now, outside the usual 0.5-point cap.",""],
 ["mm-base-rate-cut","Exchequer Cuts Base Rate","Office of the Exchequer","BY ORDER",
  "Base rate −1 percentage point now.",""],
 ["mm-notice-of-audit","Notice of Audit","Audit Office","AUDIT",
  "You are Audited.","For 1 quarter every handshake money flow is checked, and you cannot take new Harbourmaster loans."],
 ["mm-housing-subsidy","Housing Subsidy","Housing Board","PAID",
  "Collect ƒ25 per Terrace and Tenement you own.",""],
 ["mm-luxury-surcharge","Luxury Surcharge","Revenue Office","DUE",
  "Pay ƒ50 per Tower you own.",""],
 ["mm-public-works-tender","Public Works Tender","Board of Works","SEALED BIDS",
  "A sealed auction among all seats for a city contract. The winner pays their bid now and receives ƒ150 per quarter for 4 quarters. FSI +5%.",""],
 ["mm-capital-gains-bill","Capital Gains Bill Tabled","Clerk to the Council","TABLED",
  "The Capital Gains Bill is added to the next council agenda.",""],
 ["mm-census-reassessment","Census Reassessment","Bureau of Statistics","REASSESSED",
  "Every ward's LVI is randomly adjusted ±5%, and land tax is recalculated.",""],
 ["mm-civic-commendation","Commendation for Civic Service","Honours Office","COMMENDED",
  "Reputation +5, scandal −10, and the Celebrated condition.","Celebrated for 2 quarters: reputation gains ×2, councillor dispositions +5."],
 ["mm-summons-to-chancery","Summons to Chancery","Clerk of Chancery","SUMMONS",
  "Advance to the Court of Chancery. Collect the stipend if you pass the Customs House.",""],
 ["mm-import-tariff","Import Tariff Imposed","Customs & Excise","TARIFF",
  "HSL −10%, FSI +5%.",""],
 ["mm-ministry-requisition","Ministry Requisition","Bureau of Deeds","REQUISITIONED",
  "The Ministry compulsorily buys your cheapest undeveloped deed at 110% of list. You may appeal (an exact claim).",""],
 ["mm-clerical-error","Clerical Error in Your Favour","Accounts Department","PAID IN ERROR",
  "Collect ƒ100. A registered contract is created automatically: you repay ƒ100 to the Ministry in 4 quarters.",""],
 ["mm-cycle-advisory","Cycle Advisory","Office of the Exchequer","CONFIDENTIAL",
  "The current phase's chance of advancing moves ±15% for one quarter. Only you know which way.",""]
];
const TP = [
 ["tp-ptc-ridership","PTC","PTC ridership will beat forecast.","PTC earnings +25% next quarter.","a conductor on the No. 4"],
 ["tp-pww-pipe-audit","PWW","A pipe audit is coming at the Waterworks.","PWW earnings −20% next quarter.","a fitter at the pumping station"],
 ["tp-glc-directors-selling","GLC","GLC directors are quietly selling.","GLC earnings −15% next quarter.","the doorman at the Gas Co."],
 ["tp-fsi-big-order","FSI","FSI is about to land a big order.","FSI earnings +30% next quarter.","a clerk in the Foundry office"],
 ["tp-hsl-hull-losses","HSL","HSL has unreported hull losses.","HSL earnings −25% next quarter.","an underwriter, after two brandies"],
 ["tp-mbp-bad-loans","MBP","MBP is sitting on bad loans.","MBP earnings −20% next quarter.","a teller who wants out"],
 ["tp-pgz-circulation","PGZ","PGZ circulation is surging.","PGZ earnings +20% next quarter.","a newsboy on the Parade"],
 ["tp-chr-land-bank","CHR","CHR's land bank will be revalued upward.","CHR earnings +20% next quarter.","a surveyor's apprentice"],
 ["tp-takeover-bid","?","A takeover bid for {T} is being prepared.","{T} +15% when the bid is announced.","a solicitor's clerk"],
 ["tp-exchequer-surprise","EXQ","The Exchequer will surprise markets next quarter.","Base rate {D}1 point next quarter.","someone at the Exchequer"],
 ["tp-someone-short","?","Someone at this table is short {T}.","Reveals whether any seat holds a short position in {T}.","the shoeshine on the Bourse steps"],
 ["tp-harbourmaster-buying","?","The Harbourmaster is buying {T} with dirty money.","{T} +10%, then a 30% chance of a −25% crash when the police raid.","a friend on the night watch"]
];
const LIST = [], BY = {};
G.forEach((c, i) => LIST.push({ id:c[0], deck:"gazette", n:i+1, of:G.length, title:c[1], effect:c[2], note:c[3], flavour:c[4], caption:c[5] }));
M.forEach((c, i) => LIST.push({ id:c[0], deck:"memo", n:i+1, of:M.length, title:c[1], dept:c[2], stamp:c[3], effect:c[4], note:c[5] }));
TP.forEach((c, i) => LIST.push({ id:c[0], deck:"tip", n:i+1, of:TP.length, ticker:c[1], title:c[2], effect:c[3], source:c[4] }));
LIST.forEach(c => BY[c.id] = c);
const TICKERS = { PTC:"Porthaven Tramways", PWW:"Porthaven Waterworks", GLC:"Gas & Light Co.", FSI:"Foundry Steel & Iron",
  HSL:"Harbour Shipping Line", MBP:"Merchant Bank of Porthaven", PGZ:"The Porthaven Gazette", CHR:"Crown Heights Realty" };
const PRICE = { PTC:50, PWW:60, GLC:55, FSI:45, HSL:50, MBP:70, PGZ:40, CHR:80 };

/* ---------------------------------------------------------------------
   1. SMALL UTILITIES
   --------------------------------------------------------------------- */
const esc = s => String(s).replace(/[&<>"]/g, ch => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[ch]));
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function mulberry(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
let UID = 0;

/* ---------------------------------------------------------------------
   2. ENGRAVING TOOLKIT
   Vignettes are 240 × 130 user units. Every shape is inked in
   currentColor; "paper" is the card's own stock (class pp / ps), so the
   same art prints black on newsprint, green on onionskin, sepia on a slip.
   Tones are line patterns (t1 light … t5 dense cross-hatch).
   --------------------------------------------------------------------- */
const VW = 240, VH = 130;
let C = null;                                    // current drawing context {P, r}
const R = () => C.r();
const rr = (a, b) => a + (b - a) * C.r();
const ri = (a, b) => Math.floor(rr(a, b + 1));
const n = v => Math.round(v * 100) / 100;
const fl = t => `fill="url(#${C.P}${t})"`;
const PP = 'class="pp"', INK = 'fill="currentColor"', NF = 'fill="none"';
const sw = w => `stroke-width="${w}"`;
const pth = (d, a = "") => `<path d="${d}" ${a}/>`;
const rect = (x, y, w, h, a = "") => `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" ${a}/>`;
const circ = (x, y, r, a = "") => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" ${a}/>`;
const ell = (x, y, rx, ry, a = "") => `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(rx)}" ry="${n(ry)}" ${a}/>`;
const ln = (x1, y1, x2, y2, a = "") => `<path d="M${n(x1)} ${n(y1)}L${n(x2)} ${n(y2)}" ${a}/>`;
// a mirrored figure must not mirror its lettering: flip each <text> back about its own anchor
const unmirror = c => c.replace(/<text x="(-?[\d.]+)"([^>]*)>/g, (m, x, rest) => /transform=/.test(rest) ? m : `<text x="${n(-x)}"${rest} transform="scale(-1 1)">`);
const T = (x, y, s, c, mirror) => `<g transform="translate(${n(x)} ${n(y)}) scale(${n(mirror ? -s : s)} ${n(s)})">${mirror ? unmirror(c) : c}</g>`;
const rot = (x, y, a, c) => `<g transform="rotate(${n(a)} ${n(x)} ${n(y)})">${c}</g>`;
const txt = (x, y, s, size, a = "") => `<text x="${n(x)}" y="${n(y)}" font-size="${size}" class="vt" ${a}>${esc(s)}</text>`;
const txtP = (x, y, s, size, a = "") => `<text x="${n(x)}" y="${n(y)}" font-size="${size}" class="vt pf" ${a}>${esc(s)}</text>`;
const poly = (pts, a = "") => `<path d="M${pts.map(p => n(p[0]) + " " + n(p[1])).join("L")}Z" ${a}/>`;

function defs(seed) {
  const P = C.P;
  const L = (id, w, h, d, s, r) => `<pattern id="${P}${id}" width="${w}" height="${h}" patternUnits="userSpaceOnUse"${r ? ` patternTransform="rotate(${r})"` : ""}><rect class="pp" width="${w}" height="${h}" stroke="none"/><path d="${d}" stroke="currentColor" stroke-width="${s}" fill="none"/></pattern>`;
  return `<defs>
${L("t1", 6, 3, "M0 1.5H6", .38)}
${L("t2", 6, 2.1, "M0 1.05H6", .55)}
${L("h3", 6, 1.45, "M0 .72H6", .72)}
${L("t3", 2.1, 2.1, "M0 1.05H2.1", .6, 45)}
${L("d1", 2.6, 2.6, "M0 1.3H2.6", .42, -45)}
${L("t4", 2.2, 2.2, "M0 1.1H2.2M1.1 0V2.2", .5, 45)}
${L("t5", 1.6, 1.6, "M0 .8H1.6M.8 0V1.6", .68, 45)}
${L("v1", 2.4, 6, "M1.2 0V6", .45)}
${L("v2", 1.6, 6, "M.8 0V6", .6)}
<filter id="${P}ink" x="-3%" y="-3%" width="106%" height="106%"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="2" seed="${seed % 97}"/><feDisplacementMap in="SourceGraphic" scale=".75" xChannelSelector="R" yChannelSelector="G"/></filter>
<clipPath id="${P}frame"><rect width="${VW}" height="${VH}"/></clipPath>
</defs>`;
}

/* --- skies, water, ground ------------------------------------------- */
function sky(y1, o = {}) {
  // engraved sky: ruled lines, heavy at the zenith, thinning to bare paper toward the horizon
  let s = "", gap = o.gap || 2.3, top = o.top || 0, stop = o.dark ? y1 : top + (y1 - top) * (o.mid ? .85 : .62);
  for (let y = top + 1; y < stop; y += gap) {
    const t = (y - top) / Math.max(1, stop - top);
    const w = o.dark ? 1.05 - .5 * t : o.mid ? .62 - .46 * t : .48 - .4 * t;
    if (w < .1) break;
    s += ln(0, y, VW, y, sw(n(w)));
  }
  return s;
}
function stars(y1, k = 30) { let s = ""; for (let i = 0; i < k; i++) s += circ(rr(2, 238), rr(2, y1), rr(.35, .8), `${PP} stroke="none"`); return s; }
function moon(x, y, r) { return circ(x, y, r + 2.2, `class="pp" stroke="none" opacity=".35"`) + circ(x, y, r, `${PP} ${sw(.4)}`) + pth(`M${x - r * .2} ${y - r * .9}A${r} ${r} 0 0 1 ${x - r * .2} ${y + r * .9}A${r * .8} ${r * .9} 0 0 0 ${x - r * .2} ${y - r * .9}Z`, fl("d1") + " " + sw(.2)); }
function cloud(x, y, w, h) {
  let s = "", k = Math.max(3, Math.round(w / 11));
  for (let i = 0; i < k; i++) {
    const t = i / (k - 1), cx = x + t * w, cy = y - Math.sin(t * Math.PI) * h * .55 + rr(-1, 1), r = h * (.38 + Math.sin(t * Math.PI) * .38) * rr(.85, 1.1);
    s += circ(cx, cy, r, `${PP} ${sw(.42)}`);
  }
  s += rect(x - h * .3, y, w + h * .6, h * .32, `${PP} stroke="none"`);
  for (let i = 0; i < 4; i++) s += ln(x + i * 2, y + .8 + i * 1.1, x + w - i * 3, y + .8 + i * 1.1, sw(.3));
  return s;
}
function water(y0, y1, o = {}) {
  let s = rect(-2, y0, VW + 4, y1 - y0 + 2, o.dark ? fl("t2") + ' stroke="none"' : `${PP} stroke="none"`);
  for (let y = y0 + 1.3; y < y1 + 1; y += 1.55 + (y - y0) * .035) {
    const t = (y - y0) / Math.max(1, y1 - y0); let d = "", x = rr(-14, 0);
    while (x < VW) { const L = rr(6, o.calm ? 60 : 34); d += `M${n(x)} ${n(y)}h${n(L)}`; x += L + rr(1.5, o.calm ? 3 : 6); }
    s += pth(d, sw(n(.3 + t * (o.dark ? 1.0 : .62))));
  }
  (o.glow || []).forEach(g => {
    for (let y = y0 + 2; y < y1; y += 2.4) {
      const spread = g.w * (1 + (y - y0) / 40), k = ri(2, 4);
      for (let j = 0; j < k; j++) { const x = g.x + rr(-spread, spread) * .6, L = rr(2, 7); s += ln(x, y, x + L, y, `class="ps" ${sw(.9)}`); }
    }
  });
  return s;
}
function ground(y0, y1, o = {}) {
  let s = rect(-2, y0, VW + 4, y1 - y0 + 2, (o.tone ? fl(o.tone) : PP) + ' stroke="none"') + ln(0, y0, VW, y0, sw(.7));
  if (!o.tone && !o.cobbles) { let d = ""; for (let y = y0 + 3, k = 0; y < y1; y += 2.2 + k * .5, k++) { let x = rr(-10, 10); while (x < VW) { const L = rr(10, 50); d += `M${n(x)} ${n(y)}h${n(L)}`; x += L + rr(4, 14 - Math.min(10, k)); } } s += pth(d, sw(.3)); }
  if (o.cobbles) for (let y = y0 + 3; y < y1; y += 3 + (y - y0) * .06) {
    const h = 2 + (y - y0) * .05; let x = rr(-4, 0);
    while (x < VW) { const w = h * rr(1.3, 2); s += pth(`M${n(x)} ${n(y)}q${n(w / 2)} ${n(-h * .55)} ${n(w)} 0`, sw(.35)); x += w + .6; }
  }
  return s;
}
function rails(y, o = {}) { return ln(0, y, VW, y, sw(1)) + ln(0, y + 1.6, VW, y + 1.6, sw(.4)) + (o.sleepers ? Array.from({ length: 40 }, (_, i) => ln(i * 6.2, y + 1.6, i * 6.2 + 2, y + 3.2, sw(.5))).join("") : ""); }
function wire(y, sag = 2) { return pth(`M0 ${y}Q${VW / 2} ${y + sag} ${VW} ${y}`, NF + " " + sw(.4)) + pth(`M0 ${y + 2.4}Q${VW / 2} ${y + 2.4 + sag} ${VW} ${y + 2.4}`, NF + " " + sw(.3)); }

/* --- architecture ---------------------------------------------------- */
function gablePts(x, top, w, gh, g) {
  if (g === "pitch") return [[x, top], [x + w / 2, top - gh], [x + w, top]];
  if (g === "flat") return [[x, top], [x, top - 2], [x + w, top - 2], [x + w, top]];
  if (g === "bell") {
    const pts = [], k = 14;
    for (let i = 0; i <= k; i++) { const t = i / k, xx = x + t * w, prof = Math.sin(t * Math.PI); const yy = top - gh * (t < .2 || t > .8 ? prof * .55 : .55 + .45 * Math.pow(Math.sin((t - .2) / .6 * Math.PI), .6)); pts.push([xx, yy]); }
    return pts;
  }
  // stepped
  const st = 3, stepW = w / (2 * st + 1.6), stepH = gh / (st + .5), pts = [[x, top]];
  let cx = x, cy = top;
  for (let i = 0; i < st; i++) { cy -= stepH; pts.push([cx, cy]); cx += stepW; pts.push([cx, cy]); }
  cy -= stepH * .5; pts.push([cx, cy]); cx = x + w - (cx - x); pts.push([cx, cy]); cy += stepH * .5; pts.push([cx, cy]);
  for (let i = 0; i < st; i++) { cx += stepW; pts.push([cx, cy]); cy += stepH; pts.push([cx, cy]); }
  return pts;
}
function house(x, b, w, h, o = {}) {
  const g = o.gable || "step", top = b - h, gh = o.gh != null ? o.gh : (g === "flat" ? 0 : w * (g === "pitch" ? .55 : .75));
  const gp = gablePts(x, top, w, gh, g);
  let s = poly([[x, b], ...gp, [x + w, b]], (o.shade && o.shade !== "pp" ? fl(o.shade) : PP) + " " + sw(.6));
  if (!o.night && (!o.shade || o.shade === "pp")) s += rect(x + w - 2.2, top, 2.2, h, fl("t3") + ' stroke="none"');
  if (o.snow && g !== "flat") s += pth("M" + gp.map(p => n(p[0]) + " " + n(p[1] - .2)).join("L"), `class="ps" ${NF} ${sw(1.6)}`) + pth("M" + gp.map(p => n(p[0]) + " " + n(p[1] - .9)).join("L"), NF + " " + sw(.4));
  const fh = o.floor || 9, rows = Math.max(1, Math.floor((h - 7) / fh)), cols = Math.max(1, Math.round(w / 7.5)), cw = w / cols;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const wx = x + c * cw + cw * .28, wy = top + 3 + r * fh, ww = cw * .44, wh = fh * .56;
    if (r === rows - 1 && c === Math.floor(cols / 2) && o.door !== false) { s += rect(x + c * cw + cw * .22, b - fh * .82, cw * .56, fh * .82, INK); continue; }
    const lit = o.night ? R() < (o.lit || .45) : false;
    s += rect(wx, wy, ww, wh, (o.night ? (lit ? PP : INK) : INK) + " " + sw(.35));
    if (!o.night) s += pth(`M${n(wx + ww / 2)} ${n(wy + .5)}V${n(wy + wh - .3)}M${n(wx + .4)} ${n(wy + wh * .42)}H${n(wx + ww - .4)}`, `class="ps" ${sw(.35)}`);
  }
  if (gh > 6 && g !== "flat") s += g === "pitch" ? circ(x + w / 2, top - gh * .38, Math.min(2, w * .07), (o.night ? PP : INK) + " " + sw(.35)) : rect(x + w / 2 - 1.6, top - gh * .55, 3.2, gh * .35, INK + " " + sw(.35));
  if (o.chimney) s += rect(x + w * .7, top - gh * .7 - 6, 3, 8, fl("t4") + " " + sw(.4));
  if (o.icicles) { let d = ""; for (let xx = x + 1; xx < x + w - 1; xx += rr(1.5, 3)) d += `M${n(xx)} ${n(top)}l.6 ${n(rr(1.5, 4.5))}l.6 ${n(-rr(1.5, 4.5))}`; s += pth(d, PP + " " + sw(.3)); }
  return s;
}
function street(x0, x1, b, o = {}) {
  let s = "", x = x0;
  const gables = o.gables || ["step", "pitch", "bell", "step", "flat"];
  while (x < x1) {
    const w = rr(o.wmin || 15, o.wmax || 26), h = rr(o.hmin || 26, o.hmax || 46);
    s += house(x, b, w, h, { gable: gables[ri(0, gables.length - 1)], shade: o.shades ? o.shades[ri(0, o.shades.length - 1)] : ["pp", "pp", "t1", "d1"][ri(0, 3)], night: o.night, snow: o.snow, chimney: R() < .5, icicles: o.icicles, lit: o.lit });
    x += w - .3;
  }
  return s;
}
function classical(x, b, w, h, o = {}) {
  const cols = o.cols || 6, stepH = 4, ent = h * .14, ped = o.pediment === false ? 0 : w * .17, top = b - h;
  let s = "";
  for (let i = 0; i < 3; i++) s += rect(x - 4 + i * 1.6, b - (i + 1) * 1.33, w + 8 - i * 3.2, 1.33, PP + " " + sw(.45));
  s += rect(x, top + ent, w, h - ent - 4, fl(o.inner || "t5") + " " + sw(.5));
  const cwid = w / (cols * 2.1), gap = (w - cwid * cols) / (cols - 1 || 1);
  for (let i = 0; i < cols; i++) {
    const cx = x + i * (cwid + gap);
    s += rect(cx, top + ent + 1.4, cwid, h - ent - 5.4, fl("v1") + " " + sw(.45)) + ln(cx + cwid * .3, top + ent + 2, cx + cwid * .3, b - 5, `class="ps" ${sw(.6)}`);
    s += rect(cx - .8, top + ent, cwid + 1.6, 1.4, PP + " " + sw(.4)) + rect(cx - .8, b - 5.4, cwid + 1.6, 1.4, PP + " " + sw(.4));
  }
  (o.doors || []).forEach(d => { s += rect(d.x, b - 4 - d.h, d.w, d.h, (d.shut ? fl("t4") : INK) + " " + sw(.5)); if (d.notice) s += rect(d.x + d.w * .25, b - 4 - d.h * .7, d.w * .5, d.h * .3, PP + " " + sw(.3)) + ln(d.x + d.w * .32, b - 4 - d.h * .6, d.x + d.w * .68, b - 4 - d.h * .6, sw(.3)) + ln(d.x + d.w * .32, b - 4 - d.h * .5, d.x + d.w * .6, b - 4 - d.h * .5, sw(.3)); });
  s += rect(x - 2, top, w + 4, ent, PP + " " + sw(.6)) + ln(x - 2, top + ent * .3, x + w + 2, top + ent * .3, sw(.35));
  if (o.label) s += txt(x + w / 2, top + ent * .86, o.label, n(Math.min(ent * .55, 6.5)), 'letter-spacing=".6"');
  if (ped) s += poly([[x - 3, top], [x + w / 2, top - ped], [x + w + 3, top]], fl("t1") + " " + sw(.6)) + poly([[x + 4, top - 1.2], [x + w / 2, top - ped + 3], [x + w - 4, top - 1.2]], fl("t3") + " " + sw(.35));
  if (o.dome) { const dw = w * .42, dy = top - ped + 1; s += rect(x + w / 2 - dw * .55, dy - 6, dw * 1.1, 6, fl("v1") + " " + sw(.5)) + pth(`M${n(x + w / 2 - dw / 2)} ${n(dy - 6)}A${n(dw / 2)} ${n(dw * .48)} 0 0 1 ${n(x + w / 2 + dw / 2)} ${n(dy - 6)}Z`, fl("t1") + " " + sw(.6)) + pth(`M${n(x + w / 2 + dw * .1)} ${n(dy - 6)}A${n(dw * .4)} ${n(dw * .46)} 0 0 0 ${n(x + w / 2 - dw * .15)} ${n(dy - 6 - dw * .44)}`, NF + " " + sw(.35)) + rect(x + w / 2 - 1.5, dy - 6 - dw * .48 - 5, 3, 5, fl("v1") + " " + sw(.4)) + ln(x + w / 2, dy - 11 - dw * .48, x + w / 2, dy - 15 - dw * .48, sw(.6)); }
  return s;
}
function chimney(x, b, w, h, o = {}) {
  let s = poly([[x, b], [x + w * .08, b - h], [x + w * .92, b - h], [x + w, b]], fl(o.shade || "t3") + " " + sw(.5));
  for (let y = b - 6; y > b - h + 3; y -= 7) s += ln(x + 1, y, x + w - 1, y, sw(.3));
  s += rect(x - .6, b - h - 2.4, w + 1.2, 2.6, PP + " " + sw(.5));
  return s;
}
function smoke(x, y, o = {}) {
  // puffs are merged into one billow: a dark rim pass, then the fills on top hide every inner outline
  let k = o.k || 9, dx = o.dx != null ? o.dx : 4, dy = o.dy != null ? o.dy : -5, r = o.r || 3, cx = x, cy = y;
  const tones = o.tones || ["t4", "t3", "t4", "t5"];
  const pts = [];
  for (let i = 0; i < k; i++) { pts.push([cx + rr(-1, 1), cy + rr(-.6, .6), r]); cx += dx * rr(.7, 1.3); cy += dy * rr(.7, 1.2); r *= o.grow || 1.16; }
  // a few satellite puffs break the bead-on-a-string outline
  const extra = []; pts.forEach(([px, py, pr], i) => { if (i > 1 && R() < .7) extra.push([px + rr(-.6, .6) * pr, py - pr * rr(.35, .7), pr * rr(.5, .72), i]); });
  const all = pts.map((p, i) => [...p, i]).concat(extra).sort((a, b) => b[3] - a[3]);
  let rim = "", body = "", hi = "";
  all.forEach(([px, py, pr]) => { rim += circ(px, py, pr + .5, INK + ' stroke="none"'); });
  all.forEach(([px, py, pr, i]) => { body += circ(px, py, pr, fl(tones[Math.min(tones.length - 1, Math.floor(i / k * tones.length))]) + ' stroke="none"'); });
  pts.forEach(([px, py, pr], i) => { if (i % 2 === 0 && pr < 7.5) hi += pth(`M${n(px - pr * .72)} ${n(py - pr * .3)}A${n(pr)} ${n(pr)} 0 0 1 ${n(px + pr * .35)} ${n(py - pr * .86)}`, `class="ps" ${NF} ${sw(n(Math.min(.85, .45 + pr * .03)))}`); });
  return rim + body + hi;
}
function tonguePath(x, b, w, h, lean) {
  return `M${n(x - w / 2)} ${n(b)}C${n(x - w / 2)} ${n(b - h * .38)} ${n(x + lean * .2 - w * .46)} ${n(b - h * .52)} ${n(x + lean * .5 - w * .14)} ${n(b - h * .76)}Q${n(x + lean * .78 - w * .04)} ${n(b - h * .9)} ${n(x + lean)} ${n(b - h)}Q${n(x + lean * .58 + w * .1)} ${n(b - h * .78)} ${n(x + lean * .3 + w * .26)} ${n(b - h * .58)}C${n(x + w * .52)} ${n(b - h * .4)} ${n(x + w / 2)} ${n(b - h * .2)} ${n(x + w / 2)} ${n(b)}Z`;
}
function fire(x0, x1, b, hmin, hmax) {
  const F = [];
  for (let x = x0; x < x1; x += rr(3.4, 5.6)) { const k = (x - x0) / Math.max(1, x1 - x0), env = .45 + .55 * Math.sin(Math.PI * (.1 + .8 * k)); F.push([x, b, rr(6, 10.5), (hmin + (hmax - hmin) * rr(.55, 1)) * env, rr(-6, 6)]); }
  let s = "";
  F.forEach(t => { s += pth(tonguePath(...t), `${NF} ${sw(1.1)}`); });
  F.forEach(t => { s += pth(tonguePath(...t), `${PP} stroke="none"`); });
  // engraved flicker: a curling hairline up the middle of each tongue
  F.forEach(([x, , w, h, l]) => { s += pth(`M${n(x - w * .12)} ${n(b)}C${n(x - w * .2)} ${n(b - h * .3)} ${n(x + l * .2 + w * .12)} ${n(b - h * .42)} ${n(x + l * .45)} ${n(b - h * .7)}`, `${NF} ${sw(.35)}`); });
  for (let i = 0; i < Math.round((x1 - x0) / 5); i++) s += circ(rr(x0, x1) + rr(-4, 8), b - hmax * rr(.95, 1.6), rr(.3, .65), `${PP} stroke="none"`);
  return s;
}
function tree(x, b, r, o = {}) {
  let s = ln(x, b, x, b - r * 1.2, sw(1.2));
  for (let i = 0; i < 7; i++) { const a = i / 7 * Math.PI * 2, cx = x + Math.cos(a) * r * .55, cy = b - r * 1.6 + Math.sin(a) * r * .45; s += circ(cx, cy, r * rr(.45, .6), fl(i % 2 ? "t4" : "t3") + " " + sw(.4)); }
  s += circ(x - r * .15, b - r * 1.75, r * .55, fl("t1") + " " + sw(.4));
  return s;
}
function lamp(x, b, h, o = {}) {
  let s = ln(x, b, x, b - h, sw(1.1)) + rect(x - 2.2, b - .8, 4.4, .8, INK) + ln(x - 2.2, b - h + 1.5, x + 2.2, b - h + 1.5, sw(.5));
  const lx = x, ly = b - h - 3;
  if (o.lit) { for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2; s += ln(lx + Math.cos(a) * 4, ly + Math.sin(a) * 4, lx + Math.cos(a) * (o.rays || 14), ly + Math.sin(a) * (o.rays || 14), `class="ps" ${sw(.6)}`); } s += circ(lx, ly, 6, `class="pp" stroke="none" opacity=".55"`); }
  s += poly([[lx - 2.4, ly - 2.6], [lx + 2.4, ly - 2.6], [lx + 1.6, ly + 2.4], [lx - 1.6, ly + 2.4]], (o.lit ? PP : fl("t4")) + " " + sw(.5)) + poly([[lx - 3, ly - 2.6], [lx, ly - 5], [lx + 3, ly - 2.6]], INK);
  return s;
}

/* --- figures (local coords: feet at 0,0; ~20 units tall) ------------- */
function hat(k) {
  switch (k) {
    case "top": return rect(-1.7, -23.4, 3.4, 4.4, INK) + ln(-3, -19.1, 3, -19.1, sw(.9)) + ln(-1.7, -20.2, 1.7, -20.2, `class="ps" ${sw(.45)}`);
    case "bowler": return pth("M-2 -19.3Q-2.1 -22.8 0 -22.8Q2.1 -22.8 2 -19.3Z", INK) + ln(-3, -19.2, 3, -19.2, sw(.8));
    case "cap": return pth("M-2.1 -18.9Q-2.1 -21.3 .3 -21.3Q2.4 -21.3 2.3 -19.7L4.1 -19.1Z", INK);
    case "helmet": return pth("M-2.2 -18.8Q-2.3 -24.6 0 -25Q2.3 -24.6 2.2 -18.8Z", INK) + ln(-2.8, -18.8, 2.8, -18.8, sw(.7)) + circ(0, -21.3, .55, PP + ' stroke="none"');
    case "peak": return pth("M-2.2 -19Q-2.4 -21.8 0 -22Q2.4 -21.8 2.2 -19Z", INK) + pth("M1 -19.2L4 -18.6L1.6 -18.3Z", INK);
    case "mortar": return pth("M-2 -19Q-2 -21.2 0 -21.2Q2 -21.2 2 -19Z", INK) + pth("M-3.4 -21.2L0 -22.4L3.4 -21.2L0 -20Z", INK) + ln(3.2, -21.2, 3.6, -18.6, sw(.4));
    case "bonnet": return pth("M-2.5 -16.4Q-2.8 -21.8 0 -21.6Q2.6 -21.4 2.4 -17.4", INK);
    case "crown": return pth("M-2.1 -19L-2.5 -22.8L-1.2 -21.1L0 -23.4L1.2 -21.1L2.5 -22.8L2.1 -19Z", INK);
    case "hood": return pth("M-2.6 -14.8Q-3.2 -22.6 0 -22.6Q3 -22.6 2.6 -16.6L1.4 -16.4Q1.8 -20 0 -20Q-1.6 -20 -1.6 -17Z", INK);
    default: return "";
  }
}
function person(o = {}) {
  const coat = o.coat ? fl(o.coat === "t4" || o.coat === "t5" ? "t3" : o.coat) : INK, pose = o.pose || "stand";
  let s = "";
  if (o.skirt) s += pth("M-2.2 -14.6Q0 -15.6 2.2 -14.6L4.2 0L-4.2 0Z", coat + " " + sw(.4));
  else {
    const legs = { stand: "M-1.2 0L-1 -7M1.2 0L1 -7", walk: "M-2.6 0L-.6 -7M2.4 0L.6 -7", run: "M-5 -1.5L-2 -3.8L-.8 -7M4.6 0L2.2 -3.6L.8 -7" }[pose === "run" ? "run" : pose === "walk" ? "walk" : "stand"];
    s += pth(legs, NF + " " + sw(1.5));
    s += pth("M-2.4 -14.6Q0 -15.8 2.4 -14.6L3.3 -6L-3.3 -6Z", coat + " " + sw(.4));
  }
  const arms = {
    stand: "M-2.3 -14L-3.3 -7.5M2.3 -14L3.3 -7.5",
    walk: "M-2.3 -14L-4 -8.5M2.3 -14L3.6 -8",
    run: "M-2.3 -14L-5.4 -11.4M2.3 -14L5 -16.5",
    armup: "M-2.3 -14L-3.3 -7.5M2.2 -14L3.9 -22",
    sign: "M-2.2 -14L-2.4 -20.5M2.2 -14L2.4 -20.5",
    shield: "M-2.3 -14L-3.3 -7.5M2.2 -14L4.4 -17L1.2 -18.3",
    point: "M-2.3 -14L-3.3 -7.5M2.2 -14L8.6 -15.4",
    offer: "M-2.3 -14L-3.3 -7.5M2.2 -14L6.4 -11",
    hands: "M-2.3 -14L-4.2 -9.4M2.3 -14L4.2 -9.4",
    behind: "M-2.3 -14L-3.3 -9M2.3 -14L1.2 -8.8"
  }[pose] || "M-2.3 -14L-3.3 -7.5M2.3 -14L3.3 -7.5";
  s += pth(arms, NF + " " + sw(1.25));
  if (pose === "armup") s += circ(3.95, -22.6, .95, INK);
  if (pose === "sign") { const pw = Math.max(15, (o.sign || "").length * 2.75 + 3); s += ln(0, -12, 0, -30, sw(.7)) + rect(-pw / 2, -37, pw, 8, PP + " " + sw(.5)) + (o.sign ? txt(0, -31.4, o.sign, o.signSize || 4.4) : ""); }
  if (o.hold === "bag") s += pth("M2.6 -8.2h2.4l.6 3.2h-3.6Z", INK);
  if (o.hold === "bucket") s += pth("M2.4 -7.6h3l-.4 3.2h-2.2Z", fl("t3") + " " + sw(.35)) + pth("M2.6 -7.6Q3.9 -9.6 5.2 -7.6", NF + " " + sw(.3));
  if (o.hold === "case") s += rect(-5.6, -8.4, 3.8, 3, INK);
  if (o.hold === "truncheon") s += ln(5, -16.5, 8.4, -19.6, sw(1.1));
  if (o.hold === "paper") s += rect(3.2, -24.6, 3.4, 4.2, PP + " " + sw(.3));
  s += circ(0, -17.5, 1.95, PP + " " + sw(.45)) + pth("M.2 -19.4A1.95 1.95 0 0 1 .2 -15.6A1.1 1.95 0 0 0 .2 -19.4Z", fl("d1") + ' stroke="none"');
  if (o.beard) s += pth("M-1.4 -16.6Q0 -14.6 1.4 -16.6", INK);
  s += hat(o.hat);
  return s;
}
function bust(h, tone) {
  return pth("M-4.2 0Q-4.2 -5 0 -5.5Q4.2 -5 4.2 0Z", tone ? fl(tone) + " " + sw(.4) : INK) + circ(0, -7.4, 2.15, PP + " " + sw(.45)) + `<g transform="translate(0 11.6)">${hat(h)}</g>`;
}
function crowd(x0, x1, b, o = {}) {
  let s = ""; const rows = o.rows || 3, hats = o.hats || ["top", "bowler", "cap", "bowler", "", "bonnet"];
  for (let k = 0; k < rows; k++) {
    const sc = (o.s || 1) * (.62 + .2 * k), y = b - (rows - 1 - k) * 4.2 * (o.s || 1), step = 7.2 * sc;
    for (let x = x0 + rr(0, step); x < x1; x += step * rr(.82, 1.1)) {
      let c = bust(hats[ri(0, hats.length - 1)], R() < .45 ? (k === rows - 1 ? "t3" : "d1") : null);
      if (o.arms && R() < o.arms) c += pth(`M2.4 -4L${n(rr(3.5, 5.5))} -13.5`, NF + " " + sw(1.2)) + (o.flags ? rect(4.4, -18.5, 4, 2.8, (R() < .5 ? fl("t3") : PP) + " " + sw(.3)) + ln(4.4, -18.5, 4.4, -13.5, sw(.35)) : rect(3.4, -16.6, 3, 3.6, PP + " " + sw(.3)));
      s += T(x, y, sc, c, R() < .5);
    }
  }
  return s;
}

/* --- vehicles, vessels, machines (local coords) ---------------------- */
function tram(o = {}) {
  let s = "";
  const poleTo = o.pole != null ? o.pole : -62;
  s += ln(62, -35, 30, poleTo, sw(.8)) + circ(30, poleTo, 1, INK);
  s += rect(18, -37, 64, 3, fl("t1") + " " + sw(.5));
  s += pth("M2 -31Q50 -37 98 -31L98 -30L2 -30Z", fl("t3") + " " + sw(.5));
  s += pth("M3 -30H97V-18H3Z", PP + " " + sw(.6));
  for (let i = 0; i < 8; i++) { const wx = 9 + i * 10.4; s += rect(wx, -28.4, 8, 8.6, (o.full ? PP : fl("t4")) + " " + sw(.4)); if (o.full) s += T(wx + 4, -19.8, .52, bust(["cap", "bowler", "top", "", "bonnet"][ri(0, 4)])) + T(wx + 6.5, -19.8, .4, bust(""), true); }
  s += pth("M3 -18H97V-6Q97 -4.5 95 -4.5H5Q3 -4.5 3 -6Z", fl("t3") + " " + sw(.6));
  s += rect(3, -17.6, 94, 1.4, PP + " " + sw(.3)) + rect(40, -15, 20, 7, PP + " " + sw(.4)) + txt(50, -9.6, o.no || "No. 4", 4.4);
  s += pth("M0 -30Q-1.2 -18 0 -5H3V-30Z", fl("t4") + " " + sw(.4)) + pth("M100 -30Q101.2 -18 100 -5H97V-30Z", fl("t4") + " " + sw(.4));
  s += rect(44, -36.2, 12, 3, PP + " " + sw(.35)) + txt(50, -33.8, o.dest || "DEPOT", 2.6);
  s += rect(12, -6, 24, 3.6, INK) + rect(64, -6, 24, 3.6, INK);
  [17, 31, 69, 83].forEach(x => { s += circ(x, -3, 3.2, INK) + circ(x, -3, 1, PP + ' stroke="none"'); });
  s += circ(101, -11, 1.4, PP + " " + sw(.4)) + pth("M-2 -4H6M94 -4H102", sw(.9));
  if (o.hanger) s += T(-2, -1, .9, person({ hat: "cap", pose: "hands" })) + T(103, -1, .9, person({ hat: "bowler", pose: "hands" }), true);
  return s;
}
function steamer(o = {}) {
  let s = "";
  s += ln(18, -12, 18, -52, sw(.8)) + ln(100, -12, 100, -48, sw(.8)) + ln(18, -52, -4, -12, sw(.3)) + ln(18, -52, 100, -48, sw(.3)) + ln(100, -48, 122, -15, sw(.3));
  s += rect(36, -22, 50, 10, PP + " " + sw(.5));
  for (let i = 0; i < 9; i++) s += circ(40 + i * 5, -17, .9, INK);
  s += rect(70, -29, 18, 7, fl("t1") + " " + sw(.5)) + rect(72, -27.5, 14, 2.4, fl("t5") + " " + sw(.3));
  s += poly([[50, -22], [51, -42], [60, -42], [61, -22]], fl("t3") + " " + sw(.5)) + rect(50.6, -38, 9.8, 3, PP + " " + sw(.35));
  s += pth("M-2 -13H106L124 -17L114 2Q60 5 8 2Q0 -4 -2 -13Z", INK);
  s += pth("M3 -2.4Q60 1 112 -2", `class="ps" ${NF} ${sw(.8)}`);
  for (let i = 0; i < 12; i++) s += circ(12 + i * 8, -8, .8, PP + ' stroke="none"');
  if (o.smoke !== false) s += smoke(56, -45, { k: 7, dx: -6, dy: -3.4, r: 2.6, grow: 1.2 });
  return s;
}
function cruiser(o = {}) {
  let s = "";
  s += pth("M0 -6L6 -12H140L164 -16L152 0Q80 3 8 0Z", INK);
  s += rect(46, -20, 60, 8, fl("t3") + " " + sw(.5)) + rect(64, -28, 26, 8, fl("t1") + " " + sw(.5));
  s += poly([[70, -28], [71, -44], [77, -44], [78, -28]], fl("t4") + " " + sw(.5)) + poly([[82, -28], [83, -42], [89, -42], [90, -28]], fl("t4") + " " + sw(.5));
  s += ln(60, -28, 58, -62, sw(.9)) + ln(58, -62, 52, -28, sw(.5)) + ln(58, -62, 66, -28, sw(.5)) + rect(54, -58, 8, 3, INK);
  [[22, -12], [124, -12]].forEach(([x, y], i) => { s += pth(`M${x - 7} ${y}V${y - 5}Q${x} ${y - 9} ${x + 7} ${y - 5}V${y}Z`, fl("t4") + " " + sw(.5)) + rect(i ? x + 5 : x - 22, y - 6, 17, 1.4, INK); });
  for (let i = 0; i < 14; i++) s += circ(16 + i * 9, -6, .7, PP + ' stroke="none"');
  return s;
}
function crane(o = {}) {
  let s = "", h = o.h || 60, jib = o.jib || 48;
  s += pth(`M-8 0L-3.4 ${-h}M8 0L3.4 ${-h}`, NF + " " + sw(.9));
  let d = ""; for (let i = 0; i < 8; i++) { const y0 = -i * h / 8, y1 = -(i + 1) * h / 8, w0 = 8 - 4.6 * i / 8, w1 = 8 - 4.6 * (i + 1) / 8; d += `M${n(-w0)} ${n(y0)}L${n(w1)} ${n(y1)}M${n(w0)} ${n(y0)}L${n(-w1)} ${n(y1)}`; }
  s += pth(d, NF + " " + sw(.35));
  s += rect(-6, -h - 7, 12, 7, fl("t4") + " " + sw(.5));
  s += pth(`M2 ${-h - 4}L${jib} ${-h - 14}M2 ${-h}L${jib} ${-h - 12}`, NF + " " + sw(.7));
  let jd = ""; for (let i = 0; i < 9; i++) { const x0 = 2 + i * (jib - 2) / 9, x1 = 2 + (i + 1) * (jib - 2) / 9; jd += `M${n(x0)} ${n(-h - i * 12 / 9)}L${n(x1)} ${n(-h - 4 - (i + 1) * 10 / 9)}`; }
  s += pth(jd, NF + " " + sw(.3)) + pth(`M-4 ${-h - 7}L-14 ${-h - 2}V${-h + 4}H-8Z`, INK);
  s += ln(jib - 1, -h - 12, jib - 1, o.hook != null ? o.hook : -12, sw(.35)) + pth(`M${jib - 1} ${o.hook != null ? o.hook : -12}q1.6 0 1.6 1.6q0 1.6 -1.6 1.4`, NF + " " + sw(.6));
  return s;
}
function car(o = {}) {
  let s = "";
  s += pth("M4 -6Q4 -13 12 -13H34L40 -20H62Q68 -20 70 -13H86Q92 -13 92 -6Z", fl("t5") + " " + sw(.5));
  s += pth("M40 -20H62Q66 -20 67 -14H38Z", PP + " " + sw(.4)) + ln(52, -20, 52, -14, sw(.4));
  s += pth("M8 -6Q10 -13 20 -11Q28 -10 30 -4Z", fl("t3") + " " + sw(.4)) + pth("M66 -6Q70 -13 80 -11Q88 -10 90 -4Z", fl("t3") + " " + sw(.4));
  s += rect(86, -12, 6, 5, fl("v2") + " " + sw(.4)) + circ(93, -10, 1.4, PP + " " + sw(.4));
  [20, 78].forEach(x => { s += circ(x, -4, 5.2, INK) + circ(x, -4, 3.6, PP + " " + sw(.3)); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; s += ln(x, -4, x + Math.cos(a) * 3.6, -4 + Math.sin(a) * 3.6, sw(.3)); } });
  s += ln(92, -13, 94, -22, sw(.5)) + pth("M94 -22L100 -20.4L94 -19Z", INK);
  return s;
}
function coin(x, y, r, o = {}) {
  let s = circ(x, y, r, fl(o.tone || "t1") + " " + sw(.5)) + circ(x, y, r * .78, NF + " " + sw(.3));
  s += circ(x, y, r, `${NF} ${sw(.9)} stroke-dasharray=".4 .8"`);
  s += txt(x, y + r * .38, o.label || "ƒ", n(r * 1.05), 'font-style="italic"');
  return s;
}
function coinStack(x, b, k, r = 5) {
  let s = "";
  for (let i = 0; i < k; i++) { const y = b - i * 1.7; s += ell(x, y, r, r * .32, PP + " " + sw(.45)) + rect(x - r, y - 1.7, r * 2, 1.7, fl("v2") + ' stroke="none"') + ln(x - r, y - 1.7, x - r, y, sw(.45)) + ln(x + r, y - 1.7, x + r, y, sw(.45)); }
  s += ell(x, b - k * 1.7, r, r * .32, fl("t1") + " " + sw(.45)) + txt(x, b - k * 1.7 + 1.2, "ƒ", n(r * .8));
  return s;
}
function bag(o = {}) {
  return pth("M-6 0Q-9 -8 -3.4 -13L-4.4 -15.6Q0 -17 4.4 -15.6L3.4 -13Q9 -8 6 0Z", fl(o.tone || "t3") + " " + sw(.5)) + ln(-3.8, -13.4, 3.8, -13.4, sw(.9)) + txt(0, -3.4, o.label || "ƒ", 7, 'font-style="italic"');
}
function sheet(x, y, w, h, a, o = {}) {
  let s = rect(x, y, w, h, PP + " " + sw(.4));
  for (let yy = y + 2; yy < y + h - 1; yy += 1.8) s += ln(x + 1.4, yy, x + w - (R() < .3 ? 3 : 1.4), yy, sw(.25));
  if (o.seal) s += circ(x + w - 3, y + h - 3, 1.6, INK);
  return rot(x + w / 2, y + h / 2, a, s);
}
function arrow(x, y, len, up, o = {}) {
  const d = up ? -1 : 1, w = o.w || 5, hw = o.hw || 10, hl = o.hl || 9;
  const pts = [[x - w / 2, y], [x - w / 2, y + d * (len - hl)], [x - hw / 2, y + d * (len - hl)], [x, y + d * len], [x + hw / 2, y + d * (len - hl)], [x + w / 2, y + d * (len - hl)], [x + w / 2, y]];
  return poly(pts, fl(o.tone || "t5") + " " + sw(.6)) + ln(x - w / 2 + 1, y, x - w / 2 + 1, y + d * (len - hl), `class="ps" ${sw(.5)}`);
}
function ledger(x, y, w, h) {
  let s = pth(`M${x} ${y + 3}Q${x + w / 4} ${y} ${x + w / 2} ${y + 3}Q${x + w * .75} ${y} ${x + w} ${y + 3}V${y + h}Q${x + w * .75} ${y + h - 3} ${x + w / 2} ${y + h}Q${x + w / 4} ${y + h - 3} ${x} ${y + h}Z`, PP + " " + sw(.5));
  s += ln(x + w / 2, y + 3, x + w / 2, y + h, sw(.5));
  for (let i = 1; i < 9; i++) { const yy = y + 3 + i * (h - 4) / 9; s += ln(x + 2, yy, x + w / 2 - 2, yy, sw(.2)) + ln(x + w / 2 + 2, yy, x + w - 2, yy - .6, sw(.2)); }
  s += ln(x + w * .36, y + 3.5, x + w * .36, y + h - 1, sw(.3)) + ln(x + w * .86, y + 3.5, x + w * .86, y + h - 1, sw(.3));
  return s;
}

/* --- scene helpers used by several cards ----------------------------- */
function gear(cx, cy, r, k, tone = "t4") {
  const pts = []; for (let i = 0; i < k * 4; i++) { const a = (i + .5) / (k * 4) * Math.PI * 2, rad = i % 4 < 2 ? r : r - 2.2; pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]); }
  let s = poly(pts, fl(tone) + " " + sw(.5)) + circ(cx, cy, r * .66, PP + " " + sw(.45));
  for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2 + .3; s += ln(cx + Math.cos(a) * r * .2, cy + Math.sin(a) * r * .2, cx + Math.cos(a) * r * .64, cy + Math.sin(a) * r * .64, sw(n(Math.max(.7, r * .09)))); }
  return s + circ(cx, cy, r * .22, INK) + circ(cx, cy, r * .08, PP + ' stroke="none"');
}
function band(d, w) { return pth(d, `${NF} ${sw(n(w + 1))}`) + pth(d, `class="ps" ${NF} ${sw(n(w))}`); }

function bunting(x0, y0, x1, y1, sag, k) {
  let s = pth(`M${x0} ${y0}Q${(x0 + x1) / 2} ${(y0 + y1) / 2 + sag * 2} ${x1} ${y1}`, NF + " " + sw(.4));
  for (let i = 0; i < k; i++) {
    const t = (i + .5) / k, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2 + sag * 2;
    const px = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * cx + t * t * x1, py = (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * cy + t * t * y1;
    s += poly([[px - 2.4, py], [px + 2.4, py], [px, py + 5.5]], [fl("t5"), PP, fl("t3")][i % 3] + " " + sw(.35));
  }
  return s;
}
function awning(x, b, w, o = {}) {
  let s = ln(x + 1, b, x + 1, b - 22, sw(.8)) + ln(x + w - 1, b, x + w - 1, b - 22, sw(.8));
  s += rect(x - 1, b - 9, w + 2, 2, fl("t3") + " " + sw(.4));
  for (let i = 0; i < 5; i++) s += circ(x + 4 + i * (w - 8) / 4, b - 10.2, 1.4, (i % 2 ? fl("t4") : PP) + " " + sw(.35));
  const k = Math.round(w / 4); let st = "";
  for (let i = 0; i < k; i++) { const xx = x - 2 + i * (w + 4) / k, ww = (w + 4) / k; st += poly([[xx + ww * .3, b - 27], [xx + ww * 1.3, b - 27], [xx + ww, b - 20], [xx, b - 20]], (i % 2 ? fl("v2") : PP) + " " + sw(.35)); st += pth(`M${n(xx)} ${b - 20}q${n(ww / 2)} 2.4 ${n(ww)} 0`, PP + " " + sw(.35)); }
  return s + st;
}
function ribbon(cx, y, w, label, size = 5) {
  return poly([[cx - w / 2 - 10, y + 2], [cx - w / 2 + 2, y + 2], [cx - w / 2 + 2, y + 9], [cx - w / 2 - 10, y + 9], [cx - w / 2 - 6, y + 5.5]], fl("t3") + " " + sw(.4))
    + poly([[cx + w / 2 + 10, y + 2], [cx + w / 2 - 2, y + 2], [cx + w / 2 - 2, y + 9], [cx + w / 2 + 10, y + 9], [cx + w / 2 + 6, y + 5.5]], fl("t3") + " " + sw(.4))
    + pth(`M${cx - w / 2} ${y}Q${cx} ${y - 3} ${cx + w / 2} ${y}V${y + 8}Q${cx} ${y + 5} ${cx - w / 2} ${y + 8}Z`, PP + " " + sw(.5))
    + txt(cx, y + 5.6, label, size, 'letter-spacing=".5"');
}
function glory(cx, cy, k, r0, r1, a0 = 0, a1 = Math.PI * 2) {
  let d = ""; for (let i = 0; i < k; i++) { const a = a0 + (a1 - a0) * i / (k - 1 || 1); d += `M${n(cx + Math.cos(a) * r0)} ${n(cy + Math.sin(a) * r0)}L${n(cx + Math.cos(a) * r1)} ${n(cy + Math.sin(a) * r1)}`; }
  return pth(d, NF + " " + sw(.35));
}
function crate(x, y, w, h, label) {
  return rect(x, y, w, h, fl("t1") + " " + sw(.5)) + rect(x + 1.2, y + 1.2, w - 2.4, h - 2.4, NF + " " + sw(.3)) + ln(x + 1.2, y + 1.2, x + w - 1.2, y + h - 1.2, sw(.9)) + ln(x + 1.2, y + h - 1.2, x + w - 1.2, y + 1.2, sw(.9))
    + (label ? rect(x + w / 2 - label.length * 1.6 - 1, y + h / 2 - 3, label.length * 3.2 + 2, 5, PP + ' stroke="none"') + txt(x + w / 2, y + h / 2 + 1.4, label, 4) : "");
}
function brick(x, y, w, h, tone = "t4") {
  let s = rect(x, y, w, h, fl(tone) + ' stroke="none"'), d = "";
  for (let yy = y + 3, k = 0; yy < y + h; yy += 3, k++) { d += `M${x} ${n(yy)}H${x + w}`; for (let xx = x + (k % 2 ? 3 : 0); xx < x + w; xx += 6) d += `M${n(xx)} ${n(yy)}v-3`; }
  return s + pth(d, NF + " " + `class="ps" ${sw(.35)}`);
}
function pump(x, b) {
  let s = rect(x - 3.6, b - 3, 7.2, 3, fl("t4") + " " + sw(.4)) + rect(x - 2.8, b - 30, 5.6, 27, fl("v1") + " " + sw(.5)) + rect(x - 3.4, b - 32, 6.8, 2.4, PP + " " + sw(.4));
  s += pth(`M${x - 2.6} ${b - 32}Q${x} ${b - 38} ${x + 2.6} ${b - 32}`, fl("t4") + " " + sw(.4)) + circ(x, b - 38.4, 1.2, INK);
  s += pth(`M${x + 2.8} ${b - 20}h5l1 2.4h-2v1.2h-4`, fl("t4") + " " + sw(.4));
  s += pth(`M${x - 2.8} ${b - 26}Q${x - 10} ${b - 28} ${x - 14} ${b - 22}`, NF + " " + sw(1.1));
  return s;
}

/* ---------------------------------------------------------------------
   3. THE VIGNETTES
   --------------------------------------------------------------------- */
const ART = {};

/* ---- 3.1 Gazette ---------------------------------------------------- */
ART["gz-harbour-fire"] = () => {
  let s = sky(86, { dark: true }) + stars(36, 12);
  // the blaze lights the night: a glow behind the quay, and its reflection below
  for (let i = 0; i < 6; i++) s += ell(110, 66, 30 + i * 11, 18 + i * 6.5, `class="pp" stroke="none" opacity=".07"`);
  s += street(162, 246, 86, { hmin: 9, hmax: 20, wmin: 7, wmax: 13, shades: ["t5"], night: true, lit: .3 });
  s += T(204, 88, .6, crane({ h: 56, jib: 38, hook: -26 }));
  s += smoke(120, 46, { k: 8, dx: 10, dy: -4.2, r: 9, grow: 1.12, tones: ["t5", "t4", "t5", "t3"] });
  s += smoke(90, 50, { k: 7, dx: 8, dy: -5, r: 7, grow: 1.14, tones: ["t4", "t5"] });
  s += house(60, 88, 34, 24, { gable: "pitch", shade: "t5", night: true, lit: .9 }) + house(93, 88, 44, 30, { gable: "step", shade: "t4", night: true, lit: .95 }) + house(136, 88, 24, 20, { gable: "pitch", shade: "t5", night: true, lit: .8 });
  s += fire(60, 94, 68, 16, 34) + fire(94, 138, 60, 22, 46) + fire(138, 160, 70, 10, 22);
  s += water(91, 131, { dark: true, glow: [{ x: 108, w: 30 }] });
  s += rect(40, 88, 172, 3.6, fl("t4") + " " + sw(.5));
  for (let x = 44; x < 212; x += 9) s += rect(x, 91.6, 1.6, 8, INK);
  s += rect(103, 81.5, 17, 5.6, INK) + txtP(111.5, 85.8, "PIER 7", 3.6);
  s += T(8, 106, .4, steamer({ smoke: false }));
  s += pth("M44 92Q58 52 74 70", `class="ps" ${NF} ${sw(1.2)} stroke-dasharray="2 1.4"`) + pth("M40 92Q60 44 86 64", `class="ps" ${NF} ${sw(.8)} stroke-dasharray="1.6 1.6"`);
  return s;
};
ART["gz-tram-strike"] = () => {
  let s = sky(78) + cloud(26, 26, 40, 9) + cloud(150, 18, 52, 11);
  s += street(118, 246, 92, { hmin: 30, hmax: 50 });
  s += rect(0, 50, 120, 42, fl("t1") + " " + sw(.6)) + poly([[-3, 50], [58, 30], [123, 50]], fl("t3") + " " + sw(.6)) + rect(8, 42, 104, 7, PP + " " + sw(.5)) + txt(60, 47.4, "HARBOUR TRAMWAY DEPOT", 4.6, 'letter-spacing=".4"');
  for (let i = 0; i < 3; i++) { const x = 10 + i * 36; s += pth(`M${x} 92V68A14 14 0 0 1 ${x + 28} 68V92Z`, fl("t5") + " " + sw(.5)); }
  s += wire(14, 3);
  s += ground(92, 131, { cobbles: true }) + rails(112);
  s += T(70, 112, .95, tram({ pole: (16 - 112) / .95, dest: "DEPOT" }));
  const signs = [[22, "STRIKE!"], [48, ""], [90, "FAIR PAY"], [150, "8 HOURS"], [180, ""], [212, "STRIKE!"]];
  signs.forEach(([x, t], i) => { s += T(x, 128, 1.22, person({ hat: i % 2 ? "cap" : "peak", pose: t ? "sign" : "armup", sign: t, coat: i % 3 === 1 ? "t5" : null }), i > 3); });
  return s;
};
ART["gz-royal-visit"] = () => {
  let s = sky(64) + cloud(40, 20, 34, 8) + cloud(170, 14, 40, 9);
  s += street(-4, 246, 98, { hmin: 42, hmax: 64, wmin: 22, wmax: 30, gables: ["step", "bell", "pitch", "bell"] });
  s += bunting(-2, 26, 242, 22, 10, 26) + bunting(-2, 44, 242, 40, 7, 22);
  [[30, 58], [204, 54]].forEach(([x, y], i) => { const d = i ? 1 : -1; s += ln(x, y, x + d * 18, y - 16, sw(.7)) + poly([[x + d * 18, y - 16], [x + d * 18 + d * 14, y - 13], [x + d * 18 + d * 12, y - 6], [x + d * 13, y - 9]], fl("t3") + " " + sw(.4)) + T(x + d * 22, y - 10, .9, hat("crown").replace(/currentColor/g, "currentColor"), false); });
  s += ground(98, 131, { cobbles: true });
  s += T(130, 104, 1, person({ hat: "crown", pose: "armup", coat: "t5", beard: true })) + T(112, 104, .9, person({ hat: "bonnet", skirt: true, coat: "t4" })) + T(105, 107, .9, person({ hat: "peak" }));
  s += T(66, 109, 1, car());
  s += crowd(-4, 246, 131, { rows: 2, s: 1.25, arms: .4, flags: true });
  return s;
};
ART["gz-typhoid-scare"] = () => {
  let s = sky(58) + cloud(170, 18, 40, 9);
  s += classical(62, 92, 116, 40, { cols: 8, label: "OLD MARKET HALL" });
  s += street(-4, 62, 92, { hmin: 30, hmax: 44 }) + street(178, 246, 92, { hmin: 30, hmax: 44 });
  s += ground(92, 131, { cobbles: true });
  s += awning(8, 110, 36) + awning(196, 112, 38);
  s += ln(96, 120, 96, 108, sw(.8)) + ln(144, 120, 144, 108, sw(.8)) + pth("M96 109Q120 115 144 109", NF + " " + sw(.5));
  s += pump(120, 120);
  s += rect(113, 96, 14, 9.4, PP + " " + sw(.4)) + txt(120, 99.4, "CONDEMNED", 2.3) + ln(115, 101.4, 125, 101.4, sw(.25)) + ln(115, 103, 123, 103, sw(.25));
  s += T(158, 126, 1.3, person({ hat: "helmet", pose: "point", coat: "t5" }), true);
  s += T(72, 128, 1.35, person({ hat: "bonnet", skirt: true, hold: "bucket", coat: "t4" }), true);
  s += T(52, 127, 1.25, person({ hat: "bowler", pose: "shield" }), true);
  return s;
};
ART["gz-naval-contract"] = () => {
  let s = sky(90, { mid: true });
  s += smoke(14, 26, { k: 7, dx: 9, dy: -3, r: 4, tones: ["t5", "t4"] }) + smoke(34, 34, { k: 6, dx: 9, dy: -3, r: 3.4, tones: ["t4", "t5"] });
  s += chimney(10, 92, 8, 64) + chimney(30, 92, 7, 56);
  let saw = [[0, 92], [0, 70]]; for (let x = 0; x < 80; x += 16) saw.push([x + 12, 60], [x + 16, 70]); saw.push([80, 92]);
  s += poly(saw, fl("t4") + " " + sw(.5)); for (let x = 3; x < 78; x += 8) s += rect(x, 76, 4, 9, PP + " " + sw(.3));
  s += ln(86, 104, 86, 22, sw(1.2)) + ln(92, 104, 92, 22, sw(1.2)) + ln(226, 104, 226, 22, sw(1.2)) + ln(232, 104, 232, 22, sw(1.2));
  let lat = ""; for (let y = 26; y < 104; y += 8) lat += `M86 ${y}L92 ${y + 8}M92 ${y}L86 ${y + 8}M226 ${y}L232 ${y + 8}M232 ${y}L226 ${y + 8}`;
  s += pth(lat, NF + " " + sw(.35)) + rect(84, 18, 150, 6, fl("t4") + " " + sw(.6));
  let gl = ""; for (let x = 84; x < 234; x += 6) gl += `M${x} 18L${x + 6} 24`; s += pth(gl, NF + " " + sw(.3));
  s += rect(150, 24, 12, 4, INK) + ln(153, 28, 153, 44, sw(.4)) + ln(159, 28, 159, 44, sw(.4)) + pth("M146 44H166V50Q156 54 146 50Z", fl("t5") + " " + sw(.5)) + rect(164, 46, 14, 1.6, INK);
  s += water(104, 131, {}) + poly([[80, 104], [240, 104], [240, 98], [80, 102]], fl("t3") + " " + sw(.4));
  s += T(84, 98, .86, cruiser());
  let sc = ""; for (let x = 98; x < 214; x += 12) sc += `M${x} 98V66`; for (let y = 70; y < 98; y += 9) sc += `M96 ${y}H214`; s += pth(sc, NF + " " + sw(.3));
  return s;
};
ART["gz-councillor-exposed"] = () => {
  let s = sky(131, { dark: true });
  s += rect(116, 22, 128, 92, fl("t5") + " " + sw(.5));
  for (let i = 4; i > 0; i--) s += ell(166, 80, 28 + i * 9, 26 + i * 8, `class="pp" stroke="none" opacity="${.16 + (4 - i) * .07}"`);
  s += rect(204, 66, 22, 48, PP + " " + sw(.5)) + rect(206, 68, 18, 46, fl("t1") + " " + sw(.3)) + txt(215, 63, "BONDED", 3.6);
  s += `<g class="sil" opacity=".9">${T(186, 116, 2.25, person({ hat: "top", pose: "shield", hold: "case" }), true)}</g>`;
  s += glory(56, 30, 30, 5, 70) .replace('stroke-width=".35"', `class="ps" stroke-width=".7"`) + circ(56, 30, 7, PP + ' stroke="none"');
  s += ground(114, 131, { tone: "t4" });
  s += pth("M44 122L60 90M62 122L60 90M76 122L60 90", NF + " " + sw(.8)) + rect(52, 80, 16, 11, INK) + circ(68, 85.5, 3, fl("t4") + " " + sw(.5)) + rect(54, 82, 4, 2, PP + ' stroke="none"');
  s += T(38, 124, 1.5, person({ hat: "cap", pose: "armup", coat: "t4" })) + ln(44, 91, 50, 34, sw(.8)) + rect(46, 32, 12, 2, INK);
  s += T(156, 124, 2, person({ hat: "top", pose: "shield", coat: "t5", hold: "case" }), true);
  for (let i = 0; i < 6; i++) s += sheet(126 + i * 6 + rr(-2, 2), 112 + rr(-6, 6), 6, 3.4, rr(-40, 40));
  return s;
};
ART["gz-bank-run"] = () => {
  let s = sky(52) + cloud(30, 16, 34, 8);
  s += classical(18, 98, 120, 56, { cols: 6, label: "MERCHANT BANK OF PORTHAVEN", doors: [{ x: 75.5, w: 10, h: 26, shut: true, notice: true }] });
  s += street(140, 246, 98, { hmin: 42, hmax: 60 });
  s += ground(98, 131, {}) + ln(0, 103, 240, 103, sw(.4));
  s += T(94, 101, .78, person({ hat: "helmet", coat: "t5" }), true);
  const hats = ["bowler", "top", "cap", "bonnet", "bowler", "cap", "top", "bonnet"];
  for (let i = 0; i < 16; i++) { const t = i / 15, x = 104 + t * 128 - Math.sin(t * Math.PI) * 18, y = 102 + t * t * 26, s0 = .72 + t * .85; const h = hats[i % hats.length]; s += T(x, y, s0, person({ hat: h, skirt: h === "bonnet", coat: i % 3 ? null : "t5", hold: i % 4 === 1 ? "bag" : i % 5 === 2 ? "case" : null }), true); }
  return s;
};
ART["gz-cold-snap"] = () => {
  let s = sky(82, { mid: true });
  s += street(-4, 246, 82, { snow: true, icicles: true, hmin: 36, hmax: 58, wmin: 18, wmax: 26 });
  s += brick(0, 82, 240, 8, "t4") + ln(0, 82, 240, 82, sw(.6));
  s += rect(-2, 90, 244, 42, `${PP} stroke="none"`);
  for (let i = 0; i < 14; i++) { const y = rr(92, 130); s += ln(rr(-10, 200), y, rr(40, 250), y + rr(-.5, .5), sw(.25)); }
  s += pth("M30 96l12 6l6 -2l14 9l8 1M150 120l9 -6l10 1l8 -7", NF + " " + sw(.35));
  s += pth("M120 104H196L190 112H126Z", INK) + pth("M121 103.6H195", `class="ps" ${sw(1.5)}`) + rect(140, 98, 26, 6, fl("t3") + " " + sw(.4)) + ln(139, 97.6, 167, 97.6, `class="ps" ${sw(1.2)}`);
  s += T(62, 122, 1.25, person({ hat: "cap", pose: "run" })) + ln(52, 122, 72, 122.6, sw(.4));
  s += T(26, 118, 1.15, person({ hat: "bonnet", skirt: true, coat: "t5" }));
  s += rect(212, 10, 14, 92, PP + " " + sw(.6)) + rect(216.8, 14, 4.4, 80, PP + " " + sw(.35)) + rect(217.8, 74, 2.4, 22, INK) + circ(219, 99, 4.6, INK);
  for (let i = 0; i < 9; i++) s += ln(221.6, 18 + i * 8, 224.4, 18 + i * 8, sw(.4));
  s += txt(219, 108.5, "−18°", 5);
  for (let i = 0; i < 110; i++) { const x = rr(0, 210), y = rr(0, 128); s += circ(x, y, rr(.4, 1.05), PP + ` ${sw(.15)}`); }
  return s;
};
ART["gz-speculative-mania"] = () => {
  let s = rect(0, 0, VW, VH, fl("t1") + ' stroke="none"');
  s += rect(6, 0, 14, 131, fl("v1") + " " + sw(.5)) + rect(220, 0, 14, 131, fl("v1") + " " + sw(.5));
  s += rect(30, 12, 180, 50, INK) + rect(32, 14, 176, 46, `fill="none" class="ps" ${sw(.5)}`);
  const q = [["PTC", 61], ["PWW", 66], ["GLC", 59], ["FSI", 52], ["HSL", 57], ["MBP", 77], ["PGZ", 47], ["CHR", 92]];
  q.forEach(([t, v], i) => { const x = 38 + (i % 4) * 43, y = 28 + Math.floor(i / 4) * 18; s += txtP(x + 10, y, t, 7, 'text-anchor="middle"') + txtP(x + 28, y, v + "▲", 6); });
  s += circ(120, 7, 5, PP + " " + sw(.6)) + ln(120, 7, 120, 3.6, sw(.5)) + ln(120, 7, 122.4, 7, sw(.5));
  [25, 78, 121, 164, 215, 100, 142].forEach((x, i) => {
    let y = i > 4 ? rr(62, 66) : rr(-6, 4), d = `M${n(x)} ${n(y)}`; const end = rr(84, 118);
    for (; y < end; y += 8) { const amp = y < 62 ? 1.6 : 4.5; d += `q${n(rr(-amp, amp))} 4 ${n(rr(-amp, amp) * .4)} 8`; }
    s += band(d, 1.1);
  });
  s += crowd(-6, 246, 131, { rows: 4, s: 1.55, arms: .55, hats: ["top", "bowler", "bowler", "cap", "top"] });
  return s;
};
ART["gz-university-endowment"] = () => {
  let s = sky(84) + glory(101, 56, 46, 30, 150, Math.PI * 1.02, Math.PI * 1.98);
  s += pth("M140 98Q186 52 246 70V98Z", fl("t1") + " " + sw(.5));
  s += rect(188, 52, 22, 13, fl("v1") + " " + sw(.5)) + pth("M186 52A13 12 0 0 1 212 52Z", fl("t3") + " " + sw(.5)) + pth("M197 41L201 41L200.4 52L197.6 52Z", INK);
  s += tree(16, 98, 10) + tree(36, 100, 8) + tree(226, 70, 6);
  s += classical(56, 98, 90, 38, { cols: 6, label: "THE LYCEUM", dome: true });
  s += ground(98, 131, {}) + pth("M100 131L114 98M140 131L126 98", NF + " " + sw(.5));
  s += T(112, 127, 1.5, person({ hat: "mortar", coat: "t5" })) + T(130, 127, 1.45, person({ hat: "mortar", pose: "offer", hold: null }), true) + T(54, 124, 1.3, person({ hat: "bonnet", skirt: true, coat: "t4" }));
  s += ribbon(120, 6, 70, "ENDOWED MCMXXXI", 4.4);
  return s;
};
ART["gz-dockers-unionise"] = () => {
  let s = sky(84) + cloud(186, 16, 40, 9);
  s += T(18, 86, .66, crane({ h: 60, jib: 44, hook: -30 })) + T(222, 86, .56, crane({ h: 60, jib: 40, hook: -40 }), true) + T(130, 86, .6, steamer());
  s += ground(86, 131, { cobbles: true });
  s += ln(60, 104, 60, 22, sw(1.3)) + ln(180, 104, 180, 22, sw(1.3)) + circ(60, 21, 1.6, INK) + circ(180, 21, 1.6, INK);
  s += pth("M62 26Q90 22 120 26T178 26V68Q150 64 120 68T62 68Z", PP + " " + sw(.7)) + pth("M65 29Q92 25.4 120 29T175 29V65Q150 61.4 120 65T65 65Z", NF + " " + sw(.35));
  let fr = ""; for (let x = 63; x < 178; x += 1.6) fr += `M${n(x)} ${n(68 + Math.sin((x - 62) / 58 * Math.PI) * -2 + 0)}v2.2`; s += pth(fr, NF + " " + sw(.3));
  s += txt(120, 38.5, "DOCKERS' UNION", 8.6, 'letter-spacing=".6"');
  s += circ(120, 50, 7.4, fl("t1") + " " + sw(.6)) + pth("M115 45L125 55M125 45L115 55", NF + " " + sw(1.3)) + pth("M113.8 45.6q-1.6 -1.6 .4 -2.6M126.2 45.6q1.6 -1.6 -.4 -2.6", NF + " " + sw(.8));
  s += txt(120, 63.2, "UNITY IS STRENGTH", 4.2, 'letter-spacing=".8"');
  s += crowd(-6, 246, 131, { rows: 4, s: 1.5, arms: .22, hats: ["cap", "cap", "cap", "bowler", "cap", ""] });
  return s;
};
ART["gz-airship-mast"] = () => {
  let s = sky(104) + cloud(14, 60, 40, 9) + cloud(190, 70, 44, 9);
  s += pth("M-2 106Q120 62 242 98V131H-2Z", fl("d1") + " " + sw(.5));
  const hillY = x => { const t = (x + 2) / 244; return (1 - t) * (1 - t) * 106 + 2 * (1 - t) * t * 62 + t * t * 98; };
  s += pth("M-2 106Q120 62 242 98", NF + " " + sw(1));
  [[16, 18, 24, "bell"], [42, 22, 28, "step"], [98, 22, 22, "pitch"], [176, 22, 26, "bell"], [204, 20, 22, "step"]].forEach(([x, w, h, g]) => s += house(x, hillY(x + w / 2) + 3, w, h, { gable: g }));
  s += pth("M142 86L148 20M158 86L152 20", NF + " " + sw(.9));
  let ld = ""; for (let i = 0; i < 9; i++) { const y0 = 86 - i * 7.3, y1 = y0 - 7.3, xa = 142 + 6 * i / 9, xb = 158 - 6 * i / 9, xa1 = 142 + 6 * (i + 1) / 9, xb1 = 158 - 6 * (i + 1) / 9; ld += `M${n(xa)} ${n(y0)}L${n(xb1)} ${n(y1)}M${n(xb)} ${n(y0)}L${n(xa1)} ${n(y1)}`; }
  s += pth(ld, NF + " " + sw(.35)) + rect(144, 18, 12, 3, fl("t4") + " " + sw(.5)) + poly([[147, 18], [153, 18], [150, 11]], INK);
  s += rot(84, 36, -6, ell(84, 36, 56, 13, PP + " " + sw(.7)) + pth("M28 36A56 13 0 0 0 140 36Z", fl("t3") + ' stroke="none"') + ell(84, 36, 56, 13, NF + " " + sw(.7)) + ell(84, 36, 56, 6, NF + " " + sw(.3)) + [44, 60, 76, 92, 108, 124].map(x => { const hh = 13 * Math.sqrt(1 - Math.pow((x - 84) / 56, 2)); return pth(`M${x} ${n(36 - hh)}Q${x + 3} 36 ${x} ${n(36 + hh)}`, NF + " " + sw(.3)); }).join("") + poly([[34, 30], [22, 22], [26, 34]], fl("t4") + " " + sw(.4)) + poly([[34, 42], [22, 50], [26, 38]], fl("t4") + " " + sw(.4)) + rect(76, 48, 18, 4, INK) + ln(80, 48, 78, 46, sw(.4)) + ln(90, 48, 92, 46, sw(.4)));
  s += ln(139, 32, 148, 20, `${sw(.3)} stroke-dasharray="1 1"`);
  return s;
};
ART["gz-treasurer-missing"] = () => {
  let s = rect(0, 0, VW, VH, fl("t2") + ' stroke="none"');
  s += rect(0, 80, 240, 30, fl("t1") + " " + sw(.5)); for (let x = 4; x < 236; x += 30) s += rect(x, 84, 26, 22, NF + " " + sw(.35));
  s += rect(-2, 110, 244, 22, PP + " " + sw(.5)); let fb = ""; for (let i = -10; i <= 10; i++) fb += `M${120 + i * 6} 110L${120 + i * 22} 131`; s += pth(fb, NF + " " + sw(.3));
  s += rect(166, 12, 58, 66, fl("t4") + " " + sw(.6)) + rect(170, 16, 50, 58, fl("h3") + " " + sw(.4)) + Array.from({ length: 10 }, () => circ(rr(172, 218), rr(18, 72), rr(.4, .8), PP + ' stroke="none"')).join("");
  s += circ(208, 28, 5.4, PP + " " + sw(.4)) + pth("M170 16L150 22V70L170 74Z", fl("t1") + " " + sw(.5)) + ln(160, 19, 160, 72, sw(.35));
  s += pth("M222 14Q206 40 214 60T200 88", NF + " " + sw(.3)) + pth("M222 14Q214 42 222 62T206 90L216 92Q226 70 224 50Z", fl("t3") + " " + sw(.4));
  s += rect(18, 44, 56, 68, fl("t4") + " " + sw(.7)) + rect(24, 50, 44, 56, fl("t5") + " " + sw(.5)) + ln(24, 68, 68, 68, `class="ps" ${sw(.8)}`) + ln(24, 86, 68, 86, `class="ps" ${sw(.8)}`);
  s += sheet(30, 62, 10, 5, -6) + pth("M74 44L98 52V104L74 112Z", fl("t3") + " " + sw(.6)) + circ(86, 72, 6, PP + " " + sw(.5)) + circ(86, 72, 2, INK) + glory(86, 72, 16, 3.6, 5.6) + rect(84, 84, 4, 10, INK);
  s += rect(14, 110, 64, 3, INK);
  for (let i = 0; i < 9; i++) s += sheet(rr(92, 168), rr(112, 124), rr(8, 12), rr(5, 7), rr(-50, 50));
  s += pth("M140 122Q140 116 146 116Q152 116 152 122Z", INK) + ln(136, 122.4, 156, 122.4, sw(1));
  s += pth("M196 110L212 96M212 96L224 104M200 106l12 8", NF + " " + sw(1.2));
  return s;
};
ART["gz-foundry-crime-wave"] = () => {
  let s = sky(131, { dark: true }) + stars(40, 18) + moon(204, 20, 8);
  s += chimney(150, 54, 7, 36, { shade: "t5" }) + chimney(170, 54, 6, 30, { shade: "t5" }) + smoke(154, 16, { k: 5, dx: 8, dy: -2, r: 3, tones: ["t5"] });
  s += brick(0, 52, 240, 60, "t4") + rect(0, 50, 240, 3, INK);
  s += rect(18, 70, 18, 42, INK) + rect(196, 66, 14, 16, fl("t5") + " " + sw(.4));
  s += ell(112, 116, 50, 9, `class="pp" stroke="none" opacity=".55"`);
  s += lamp(112, 113, 44, { lit: true, rays: 18 });
  s += ground(112, 131, { tone: "t3" }) + ell(150, 124, 18, 2.6, PP + " " + sw(.3)) + ell(60, 128, 12, 1.8, PP + " " + sw(.3));
  s += ell(112, 117, 30, 4, `class="pp" stroke="none" opacity=".6"`);
  s += T(66, 124, 1.65, person({ pose: "run", hat: "cap", hold: "bag", coat: "t5" }), true);
  s += T(178, 126, 1.75, person({ pose: "run", hat: "helmet", hold: "truncheon" }), true);
  s += pth("M196 92l8 -3M197 97l9 -1M196 102l8 1", NF + ` class="ps" ${sw(.7)}`);
  return s;
};

/* ---- 3.2 Ministry Memo ---------------------------------------------- */
function exchequer(up) {
  let s = sky(80) + cloud(140, 16, 30, 7);
  s += classical(8, 114, 118, 64, { cols: 6, label: "THE EXCHEQUER" });
  s += ground(114, 131, {});
  const cx = 186, cy = 74, r = 40;
  s += circ(cx, cy, r + 4, fl("t4") + " " + sw(.7)) + circ(cx, cy, r, PP + " " + sw(.6)) + circ(cx, cy, r - 5, NF + " " + sw(.3));
  for (let i = 0; i <= 24; i++) { const a = Math.PI * (1.1 + .8 * i / 24), big = i % 4 === 0; s += ln(cx + Math.cos(a) * (r - 1), cy + Math.sin(a) * (r - 1), cx + Math.cos(a) * (r - (big ? 7 : 4)), cy + Math.sin(a) * (r - (big ? 7 : 4)), sw(big ? .7 : .35)); if (big) s += txt(cx + Math.cos(a) * (r - 12), cy + Math.sin(a) * (r - 12) + 1.6, (2 + i / 4) + "%", 4.4); }
  s += txt(cx, cy + 13, "BASE RATE", 5, 'letter-spacing=".6"') + txt(cx, cy + 20, "BY ORDER OF THE MINISTER", 2.6);
  const a0 = Math.PI * (up ? 1.62 : 1.66), a1 = Math.PI * (up ? 1.74 : 1.54);
  s += pth(`M${n(cx + Math.cos(a0) * (r - 15))} ${n(cy + Math.sin(a0) * (r - 15))}A${r - 15} ${r - 15} 0 0 ${up ? 1 : 0} ${n(cx + Math.cos(a1) * (r - 15))} ${n(cy + Math.sin(a1) * (r - 15))}`, NF + " " + sw(1.4));
  const ah = a1 + (up ? .12 : -.12); s += poly([[cx + Math.cos(a1) * (r - 11), cy + Math.sin(a1) * (r - 11)], [cx + Math.cos(a1) * (r - 19), cy + Math.sin(a1) * (r - 19)], [cx + Math.cos(ah) * (r - 15), cy + Math.sin(ah) * (r - 15)]], INK);
  s += pth(`M${n(cx + Math.cos(a0) * 3)} ${n(cy + Math.sin(a0) * 3)}L${n(cx + Math.cos(a0 + Math.PI / 2) * 1.6)} ${n(cy + Math.sin(a0 + Math.PI / 2) * 1.6)}L${n(cx + Math.cos(a1) * (r - 9))} ${n(cy + Math.sin(a1) * (r - 9))}L${n(cx + Math.cos(a0 - Math.PI / 2) * 1.6)} ${n(cy + Math.sin(a0 - Math.PI / 2) * 1.6)}Z`, INK) + circ(cx, cy, 2.8, fl("t4") + " " + sw(.5));
  s += rect(cx - 18, 116, 36, 11, PP + " " + sw(.6)) + txt(cx, 124.4, up ? "+1 POINT" : "−1 POINT", 6.6);
  return s;
}
ART["mm-base-rate-raised"] = () => exchequer(true);
ART["mm-base-rate-cut"] = () => exchequer(false);
ART["mm-notice-of-audit"] = () => {
  let s = rect(0, 0, VW, VH, fl("t1") + ' stroke="none"');
  for (let i = 0; i < 9; i++) s += pth(`M0 ${n(8 + i * 14 + rr(-2, 2))}Q120 ${n(4 + i * 14 + rr(-4, 4))} 240 ${n(10 + i * 14)}`, NF + " " + sw(.3));
  for (let i = 0; i < 4; i++) s += rect(10 + i * 2, 80 - i * 8, 50, 10, (i % 2 ? fl("t3") : PP) + " " + sw(.5)) + rect(18 + i * 2, 82 - i * 8, 14, 3, PP + " " + sw(.3));
  s += txt(37, 52, "ACCOUNTS", 4.4);
  s += ledger(54, 52, 128, 70);
  for (let i = 0; i < 8; i++) s += txt(126 + 28, 62 + i * 7, String(ri(100, 990)) + "·" + ri(10, 99), 3.6) + txt(86, 62 + i * 7, ["Rents", "Bonds", "Loan", "Wages", "Tram", "Tax", "Notes", "Sundry"][i], 3.4);
  s += `<clipPath id="${C.P}lens"><circle cx="160" cy="60" r="24"/></clipPath>`;
  s += circ(160, 60, 24, PP + ' stroke="none"');
  s += `<g clip-path="url(#${C.P}lens)">${T(160, 60, 1.8, ledger(-36, -20, 80, 40) + txt(10, -6, "ƒ4,1?0", 7) + txt(10, 4, "ƒ   ?", 7) + ln(-10, 9, 30, 9, sw(.6)))}</g>`;
  s += circ(160, 60, 24, NF + " " + sw(.6)) + circ(160, 60, 27, NF + " " + sw(5)) + circ(160, 60, 27, `class="ps" ${NF} ${sw(.6)}`);
  s += rot(178, 78, 42, rect(178, 74, 46, 8, fl("t5") + " " + sw(.6)) + rect(178, 75, 6, 6, fl("t4") + " " + sw(.4)));
  s += pth("M200 30Q206 20 214 22L220 26Q212 24 206 32Z", INK) + ln(214, 22, 228, 8, sw(.6));
  return s;
};
ART["mm-housing-subsidy"] = () => {
  let s = sky(62) + cloud(40, 18, 30, 7) + cloud(150, 12, 36, 8);
  for (let i = 0; i < 8; i++) s += house(i * 22, 100, 22, 26, { gable: "pitch", gh: 10, shade: "t1", chimney: true, floor: 10 });
  s += house(178, 100, 62, 60, { gable: "flat", shade: "t3", floor: 9 }) + txt(209, 46, "TENEMENT", 3.4);
  s += ground(100, 131, {});
  s += coin(56, 28, 7) + coin(90, 16, 6) + coin(124, 34, 7) + coin(150, 22, 5);
  s += coinStack(78, 124, 6) + coinStack(96, 126, 9) + coinStack(114, 124, 4) + coin(150, 112, 12, { label: "25" });
  return s;
};
ART["mm-luxury-surcharge"] = () => {
  let s = sky(110, { mid: true });
  s += pth("M120 4L60 0M120 4L190 0", NF + ` class="ps" ${sw(3)} opacity=".6"`);
  s += street(-4, 92, 112, { hmin: 18, hmax: 36 }) + street(148, 246, 112, { hmin: 18, hmax: 36 });
  s += rect(96, 40, 48, 72, fl("v1") + " " + sw(.6)) + rect(104, 26, 32, 14, fl("v1") + " " + sw(.6)) + rect(112, 14, 16, 12, fl("v2") + " " + sw(.6)) + ln(120, 14, 120, 3, sw(.9));
  for (let y = 46; y < 108; y += 6) s += rect(100, y, 40, 2.4, fl("t5") + ' stroke="none"');
  for (let y = 30; y < 38; y += 4) s += rect(108, y, 24, 2, fl("t5") + ' stroke="none"');
  s += rect(110, 98, 20, 14, INK) + rect(92, 38, 56, 2, INK) + rect(102, 24, 36, 2, INK);
  s += pth("M120 6Q150 6 164 22", NF + " " + sw(.4));
  s += rot(170, 34, 18, poly([[160, 24], [182, 24], [186, 30], [186, 46], [160, 46]], PP + " " + sw(.6)) + circ(181, 29, 1.4, NF + " " + sw(.4)) + txt(172, 37, "ƒ50", 7) + txt(172, 43, "LEVY", 3.4));
  s += ground(112, 131, {});
  return s;
};
ART["mm-public-works-tender"] = () => {
  let s = sky(62) + cloud(150, 14, 40, 8);
  s += street(-4, 246, 62, { hmin: 10, hmax: 20, wmin: 8, wmax: 14 });
  s += water(84, 131, {});
  s += rect(-2, 56, 244, 8, fl("t3") + " " + sw(.6));
  [[0, 80], [80, 160], [160, 240]].forEach(([a, b], i) => { s += pth(`M${a} 64H${b}V90H${b - 8}Q${(a + b) / 2} 58 ${a + 8} 90H${a}Z`, fl(i === 2 ? "t1" : "t4") + " " + sw(.6)); });
  let sc = ""; for (let x = 166; x < 240; x += 9) sc += `M${x} 56V22`; for (let y = 26; y < 56; y += 8) sc += `M164 ${y}H240`; for (let x = 166; x < 232; x += 9) sc += `M${x} 56L${x + 9} 48`;
  s += pth(sc, NF + " " + sw(.35)) + T(196, 56, .5, crane({ h: 56, jib: 40, hook: -24 }), true);
  s += rot(64, 106, -8, rect(18, 84, 92, 42, PP + " " + sw(.7)) + pth("M18 84L64 108L110 84", NF + " " + sw(.6)) + pth("M18 126L54 102M110 126L74 102", NF + " " + sw(.3)) + circ(64, 106, 8, INK) + circ(64, 106, 5.6, `class="ps" ${NF} ${sw(.5)}`) + txtP(64, 108.4, "BW", 5.4) + `<text x="24" y="122" font-size="4.6" class="vt" style="font-family:'Special Elite',monospace">TENDER · SEALED</text>`);
  return s;
};
ART["mm-capital-gains-bill"] = () => {
  // the Council chamber from the bar: benches rake back to the President's canopy, the Bill lies on the Table
  let s = rect(0, 0, VW, VH, fl("v1") + ' stroke="none"') + rect(-2, 50, 244, 3, fl("t4") + " " + sw(.4));
  for (let x = 6; x < 240; x += 22) s += rect(x, 6, 16, 40, NF + " " + sw(.35));
  // canopy and chair
  s += pth("M100 74V22L106 14L120 4L134 14L140 22V74Z", fl("t4") + " " + sw(.7)) + pth("M104 74V26L120 12L136 26V74Z", fl("t1") + " " + sw(.4)) + rect(110, 50, 20, 24, fl("t5") + " " + sw(.5)) + circ(120, 30, 6.5, PP + " " + sw(.5)) + ln(120, 30, 120, 26, sw(.5)) + ln(120, 30, 123, 30, sw(.5));
  s += T(120, 70, .9, bust("", "t5"));
  // three raked rows of benches each side, members seated along them
  for (let k = 2; k >= 0; k--) for (const side of [-1, 1]) {
    const bx = 120 + side * (26 + k * 10), by = 76 - k * 8, fx = 120 + side * (118 + k * 26), fy = 120 - k * 14;
    s += poly([[bx, by], [fx, fy], [fx, fy + 7], [bx, by + 3]], fl(k % 2 ? "t3" : "t4") + " " + sw(.5)) + ln(bx, by, fx, fy, `class="ps" ${sw(.6)}`);
    const hats = ["", "top", "", "bowler", ""];
    for (let i = 0, m = 7 + k; i < m; i++) { const t = (i + .5) / m, x = bx + (fx - bx) * t, y = by + (fy - by) * t; s += T(x, y, .55 + t * .9, bust(hats[(i + k) % hats.length], (i + k) % 3 ? null : "t3"), side > 0); }
  }
  // the Table, the mace and the Bill
  s += poly([[100, 80], [140, 80], [176, 131], [64, 131]], fl("t3") + " " + sw(.6)) + poly([[102, 82], [138, 82], [170, 128], [70, 128]], NF + " " + sw(.3));
  s += rot(120, 106, -4, rect(98, 98, 44, 18, PP + " " + sw(.6)) + txt(120, 105, "A BILL", 4.6) + txt(120, 109.4, "to levy a tax upon", 2.4) + txt(120, 113.6, "CAPITAL GAINS", 3.4));
  s += rot(120, 90, -8, ln(104, 90, 136, 90, sw(1.6)) + circ(138, 90, 2.6, fl("t4") + " " + sw(.5)) + pth("M136 87.6l2 -2.4l2 2.4", NF + " " + sw(.5)));
  s += rect(80, 116, 10, 7, fl("t5") + " " + sw(.4)) + rect(150, 116, 10, 7, fl("t5") + " " + sw(.4)) + ln(155, 116, 162, 104, sw(.5)) + pth("M162 104q3 -5 1 2z", PP + " " + sw(.3));
  return s;
};
ART["mm-census-reassessment"] = () => {
  let s = sky(84) + cloud(20, 20, 34, 8) + cloud(180, 12, 36, 8);
  s += street(-4, 246, 96, { hmin: 14, hmax: 38, wmin: 10, wmax: 18 });
  s += ground(96, 131, {}) + pth("M-2 110Q60 96 130 131H-2Z", fl("t3") + " " + sw(.5));
  for (let i = 0; i < 4; i++) s += pth(`M66 92L${120 + i * 30} ${60 - i * 6 + 20}`, NF + ` ${sw(.35)} stroke-dasharray="2 1.4"`);
  s += pth("M66 92L58 118M66 92L74 118M66 92L67 120", NF + " " + sw(.8)) + rect(60, 86, 12, 5, INK) + rect(63, 83, 10, 3, fl("t4") + " " + sw(.4)) + circ(66, 92, 1.6, PP + " " + sw(.4));
  s += T(46, 120, 1.5, person({ hat: "bowler", pose: "point", coat: "t5" }));
  for (let i = 0; i < 8; i++) s += rect(204, 64 + i * 6, 2.8, 6, (i % 2 ? PP : INK) + " " + sw(.3));
  s += pth("M74 120Q140 112 204 114", NF + " " + sw(.4) + ' stroke-dasharray=".8 1.2"');
  s += rect(158, 4, 76, 18, PP + " " + sw(.6)) + rect(160, 6, 72, 14, NF + " " + sw(.3)) + txt(196, 16.6, "LVI ± 5%", 8);
  return s;
};
ART["mm-civic-commendation"] = () => {
  let s = glory(120, 72, 72, 30, 140);
  for (let side of [-1, 1]) for (let i = 0; i < 13; i++) { const a = Math.PI / 2 + side * (.3 + i * .19), x = 120 + Math.cos(a) * 44, y = 72 + Math.sin(a) * 44 * .92; s += rot(x, y, a * 180 / Math.PI + (side > 0 ? 60 : -60) , ell(x, y, 5.4, 2.2, fl(i % 2 ? "t3" : "t1") + " " + sw(.4))); }
  s += rect(108, 0, 24, 36, PP + " " + sw(.5)); for (let i = 0; i < 6; i++) s += rect(108 + i * 4, 0, 2, 36, (i % 3 === 1 ? INK : fl("v2")) + ' stroke="none"');
  s += poly([[108, 36], [120, 42], [132, 36], [132, 30], [108, 30]], NF + " " + sw(.5)) + circ(120, 45, 3, NF + " " + sw(1));
  const star = []; for (let i = 0; i < 16; i++) { const a = -Math.PI / 2 + i * Math.PI / 8, r = i % 2 ? 15 : 26; star.push([120 + Math.cos(a) * r, 74 + Math.sin(a) * r]); }
  s += poly(star, fl("t1") + " " + sw(.7)) + glory(120, 74, 32, 15, 22).replace('stroke-width=".35"', 'stroke-width=".3"');
  s += circ(120, 74, 13, PP + " " + sw(.8)) + circ(120, 74, 11, NF + " " + sw(.3)) + txt(120, 73, "CIVIC", 5) + txt(120, 79.4, "MERIT", 5);
  return s;
};
ART["mm-summons-to-chancery"] = () => {
  let s = sky(98) + cloud(18, 40, 30, 7);
  s += classical(40, 116, 160, 44, { cols: 8, label: "COURT OF CHANCERY" });
  // Justice on her plinth at the apex: blindfold, raised scales, lowered sword
  const jx = 120, jy = 40, k = 1.45;
  s += rect(jx - 7, jy, 14, 4.6, PP + " " + sw(.5)) + rect(jx - 9, jy + 4, 18, 2, fl("t4") + " " + sw(.4));
  s += T(jx, jy, k, person({ skirt: true, coat: "t1", pose: "armup", hat: "" }));
  s += pth(`M${n(jx - 2.2 * k)} ${n(jy - 19.6 * k)}Q${n(jx)} ${n(jy - 21.4 * k)} ${n(jx + 2.2 * k)} ${n(jy - 19.6 * k)}`, NF + " " + sw(.6)) + ln(jx - 2.1 * k, jy - 17.9 * k, jx + 2.1 * k, jy - 17.9 * k, sw(1.1)) + ln(jx - 2.1 * k, jy - 17.9 * k, jx - 3.4 * k, jy - 16 * k, sw(.5));
  const hx = jx + 3.95 * k, hy = jy - 22.6 * k;
  s += ln(hx - 12, hy, hx + 12, hy, sw(.8)) + circ(hx, hy, .9, INK) + pth(`M${n(hx - 11)} ${n(hy)}L${n(hx - 14)} ${n(hy + 8)}M${n(hx - 11)} ${n(hy)}L${n(hx - 8)} ${n(hy + 8)}M${n(hx + 11)} ${n(hy)}L${n(hx + 8)} ${n(hy + 9)}M${n(hx + 11)} ${n(hy)}L${n(hx + 14)} ${n(hy + 9)}`, NF + " " + sw(.35)) + pth(`M${n(hx - 15)} ${n(hy + 8)}Q${n(hx - 11)} ${n(hy + 11.5)} ${n(hx - 7)} ${n(hy + 8)}Z`, fl("t3") + " " + sw(.4)) + pth(`M${n(hx + 7)} ${n(hy + 9)}Q${n(hx + 11)} ${n(hy + 12.5)} ${n(hx + 15)} ${n(hy + 9)}Z`, fl("t3") + " " + sw(.4));
  s += ln(jx - 4.8 * k, jy - 9 * k, jx - 6.2 * k, jy + .5, sw(1)) + ln(jx - 6.4 * k, jy - 9.4 * k, jx - 3.4 * k, jy - 9.4 * k, sw(.8));
  // broad steps, a lamp each side, and the bailiff arriving with the writ
  s += ground(116, 131, {});
  s += lamp(30, 118, 30) + lamp(210, 118, 30);
  s += T(186, 128, 1.55, person({ hat: "bowler", pose: "walk", hold: "paper", coat: "t5" }), true);
  s += T(58, 128, 1.4, person({ hat: "top", pose: "behind", hold: "case" }));
  return s;
};
ART["mm-import-tariff"] = () => {
  let s = sky(76) + cloud(30, 18, 36, 8);
  s += water(78, 98, { calm: true }) + T(104, 88, .82, steamer());
  s += ground(96, 131, {});
  s += crate(6, 96, 28, 22, "HSL") + crate(34, 104, 24, 22, "") + crate(10, 74, 22, 22, "IMPORT") + crate(4, 116, 30, 14, "") + crate(58, 112, 20, 18, "TEA");
  s += rect(150, 100, 5, 24, INK) + rect(147, 122, 11, 3, INK) + (() => { let b = ""; for (let i = 0; i < 9; i++) b += rect(155 + i * 9.4, 101, 9.4, 3.6, (i % 2 ? PP : INK) + " " + sw(.4)); return b; })() + rect(236, 100, 3, 24, INK);
  s += T(104, 126, 1.6, person({ hat: "peak", pose: "point", coat: "t5" }), true) + T(126, 124, 1.45, person({ hat: "cap", hold: "case" }));
  s += rect(70, 92, 16, 9, PP + " " + sw(.5)) + txt(78, 98.6, "DUTY", 4);
  return s;
};
ART["mm-ministry-requisition"] = () => {
  let s = sky(82) + cloud(170, 16, 40, 9);
  s += street(-4, 246, 86, { hmin: 10, hmax: 24, wmin: 10, wmax: 16 });
  s += ground(86, 131, {}); for (let i = -6; i <= 6; i++) s += ln(120 + i * 8, 86, 120 + i * 42, 131, sw(.3));
  s += tree(214, 104, 10);
  for (let x = 6; x < 236; x += 7) s += poly([[x, 112], [x, 100], [x + 1.6, 97.6], [x + 3.2, 100], [x + 3.2, 112]], PP + " " + sw(.4));
  s += rect(0, 102, 240, 1.8, PP + " " + sw(.35)) + rect(0, 108, 240, 1.8, PP + " " + sw(.35));
  s += rect(88, 74, 4, 50, INK) + rect(148, 74, 4, 50, INK);
  s += rect(72, 46, 96, 36, PP + " " + sw(.8)) + rect(75, 49, 90, 30, NF + " " + sw(.35)) + txt(120, 62, "REQUISITIONED", 8.2) + txt(120, 70, "BY ORDER OF THE MINISTRY", 3.8) + txt(120, 76, "Trespassers will be prosecuted", 3);
  s += ln(30, 124, 30, 88, sw(.8)) + poly([[30, 88], [42, 91], [30, 94]], fl("t3") + " " + sw(.4));
  return s;
};
ART["mm-clerical-error"] = () => {
  let s = rect(0, 0, VW, VH, fl("t1") + ' stroke="none"');
  for (let i = 0; i < 9; i++) s += pth(`M0 ${n(6 + i * 15)}Q120 ${n(2 + i * 15 + rr(-3, 3))} 240 ${n(8 + i * 15)}`, NF + " " + sw(.3));
  s += pth("M93 46V10Q93 2 101 3Q110 4 108 12Q106 16 102 13", NF + " " + sw(.6)) + pth("M93 46V10Q93 2 101 3Q110 4 108 12L115 12V46Z", PP + " " + sw(.6)) + pth("M108 12L115 12", NF + " " + sw(.4));
  ["0.00", "100.00 +", "0.00 −", "100.00 *"].forEach((t, i) => { s += `<text x="104" y="${20 + i * 6.4}" font-size="3.6" class="vt" style="font-family:'Special Elite',monospace">${t}</text>`; });
  s += ln(95, 40.5, 113, 40.5, sw(.3)) + rot(104, 30, -12, rect(96, 26.6, 17, 6, `${NF} stroke="#a3271f" stroke-width=".7"`));
  s += ell(104, 46, 22, 5, fl("t4") + " " + sw(.5)) + rect(82, 46, 44, 6, fl("v1") + " " + sw(.5));
  s += poly([[40, 120], [60, 54], [160, 54], [182, 120]], fl("t4") + " " + sw(.7)) + poly([[52, 112], [66, 62], [154, 62], [170, 112]], fl("t1") + " " + sw(.4));
  for (let c = 0; c < 9; c++) for (let r = 0; r < 5; r++) { const t = r / 4, x = 70 + c * 9.6 - (c - 4) * t * 1.6, y = 68 + r * 9.6; s += circ(x, y, 3 + t * .5, PP + " " + sw(.45)) + txt(x, y + 1.3, String((9 - r * 2 + c) % 10), 3.2); }
  s += ln(178, 84, 212, 70, sw(1.6)) + circ(214, 69, 4, fl("t4") + " " + sw(.5));
  s += pth("M196 104q8 -6 14 0q6 4 0 9q-6 5 -12 1q-6 -4 -2 -10Z", INK) + circ(214, 100, 1.6, INK) + circ(192, 116, 1.1, INK);
  return s;
};
ART["mm-cycle-advisory"] = (o = {}) => {
  let s = rect(0, 0, VW, VH, fl("t1") + ' stroke="none"');
  for (let x = 0; x < 240; x += 40) s += rect(x + 2, 4, 36, 122, NF + " " + sw(.3));
  const cx = 120, cy = 66, r = 56;
  s += circ(cx, cy, r + 4, fl("t4") + " " + sw(.7)) + circ(cx, cy, r, PP + " " + sw(.6)) + circ(cx, cy, r - 3, NF + " " + sw(.3)) + circ(cx, cy, r - 16, NF + " " + sw(.3));
  const P6 = ["RECOVERY", "EXPANSION", "BOOM", "OVERHEATING", "CONTRACTION", "BUST"];
  for (let i = 0; i <= 60; i++) { const a = Math.PI * (.75 + 1.5 * i / 60), big = i % 12 === 0 || i % 6 === 0; s += ln(cx + Math.cos(a) * (r - 3), cy + Math.sin(a) * (r - 3), cx + Math.cos(a) * (r - (big ? 9 : 6)), cy + Math.sin(a) * (r - (big ? 9 : 6)), sw(big ? .7 : .3)); }
  P6.forEach((p, i) => { const a = Math.PI * (.75 + 1.5 * (i + .5) / 6), x = cx + Math.cos(a) * (r - 17), y = cy + Math.sin(a) * (r - 17), deg = a * 180 / Math.PI + 90; s += `<text x="${n(x)}" y="${n(y)}" font-size="3.5" class="vt" transform="rotate(${n(deg > 180 ? deg - 360 : deg)} ${n(x)} ${n(y)})" dominant-baseline="middle">${p}</text>`; });
  const an = Math.PI * (.75 + 1.5 * 1.5 / 6);
  s += pth(`M${n(cx + Math.cos(an) * (r - 12))} ${n(cy + Math.sin(an) * (r - 12))}L${n(cx + Math.cos(an + 1.6) * 3)} ${n(cy + Math.sin(an + 1.6) * 3)}L${n(cx - Math.cos(an) * 12)} ${n(cy - Math.sin(an) * 12)}L${n(cx + Math.cos(an - 1.6) * 3)} ${n(cy + Math.sin(an - 1.6) * 3)}Z`, INK) + circ(cx, cy, 4, fl("t4") + " " + sw(.6));
  const dir = o.direction === "down" ? -1 : o.direction === "up" ? 1 : 0, ar = r - 33;
  const a0 = an - .55, a1 = an + .55;
  s += pth(`M${n(cx + Math.cos(a0) * ar)} ${n(cy + Math.sin(a0) * ar)}A${ar} ${ar} 0 0 1 ${n(cx + Math.cos(a1) * ar)} ${n(cy + Math.sin(a1) * ar)}`, NF + " " + sw(1));
  const head = (a, d) => poly([[cx + Math.cos(a) * (ar + 3), cy + Math.sin(a) * (ar + 3)], [cx + Math.cos(a) * (ar - 3), cy + Math.sin(a) * (ar - 3)], [cx + Math.cos(a + d * .16) * ar, cy + Math.sin(a + d * .16) * ar]], INK);
  if (dir >= 0) s += head(a1, 1); if (dir <= 0) s += head(a0, -1);
  s += txt(cx, cy + 22, dir > 0 ? "+15%" : dir < 0 ? "−15%" : "±15%", 7) + txt(cx, cy + 29, "CHANCE TO ADVANCE", 2.8);
  return s;
};

/* ---- 3.3 Market Tip (composed for an oval cameo) ------------------- */
ART["tp-ptc-ridership"] = () => {
  let s = sky(84) + cloud(150, 20, 40, 8);
  s += street(-4, 246, 92, { hmin: 30, hmax: 50 });
  s += wire(16, 3) + ground(92, 131, { cobbles: true }) + rails(112);
  s += T(68, 112, .98, tram({ full: true, hanger: true, pole: (18 - 112) / .98, dest: "CANAL", no: "No. 4" }));
  return s;
};
ART["tp-pww-pipe-audit"] = () => {
  let s = sky(76);
  s += classical(30, 92, 110, 44, { cols: 5, label: "WATERWORKS PUMPING STATION", pediment: true }) + chimney(160, 92, 10, 76);
  s += smoke(165, 12, { k: 5, dx: 8, dy: -2, r: 3, tones: ["t4"] });
  s += ground(92, 131, {});
  // the main, cast in sections, with a split that is plainly spraying
  s += rect(-2, 100, 244, 16, fl("t3") + " " + sw(.7)) + ln(-2, 103, 242, 103, `class="ps" ${sw(1.2)}`) + ln(-2, 113, 242, 113, sw(.8));
  [30, 90, 150, 210].forEach(x => s += rect(x, 98, 5, 20, fl("t4") + " " + sw(.5)) + circ(x + 2.5, 100.5, .7, PP + ' stroke="none"') + circ(x + 2.5, 115.5, .7, PP + ' stroke="none"'));
  s += pth("M112 100l3 3l2 -2l3 4l3 -3l2 3l3 -2l2 2", NF + " " + sw(.8)) + ell(120, 101, 9, 2, INK);
  for (let i = 0; i < 9; i++) { const dx = -36 + i * 9 + rr(-2, 2), h = 30 - Math.abs(dx) * .35 + rr(-3, 3); s += band(`M${n(120 + dx * .08)} 100Q${n(120 + dx * .5)} ${n(100 - h * 1.6)} ${n(120 + dx)} ${n(104 + Math.abs(dx) * .1)}`, Math.abs(dx) < 15 ? 1.4 : 1); }
  for (let i = 0; i < 26; i++) { const a = rr(Math.PI * 1.05, Math.PI * 1.95), r = rr(14, 42); s += circ(120 + Math.cos(a) * r, 100 + Math.sin(a) * r * .9, rr(.4, .9), PP + " " + sw(.25)); }
  s += ell(118, 124, 34, 3.4, PP + " " + sw(.45)) + pth("M96 124h10M124 125h14M110 122.6h8", NF + " " + sw(.3));
  s += T(184, 128, 1.6, person({ hat: "bowler", pose: "point", coat: "t5" }), true) + rect(186, 104, 6, 8, PP + " " + sw(.4)) + ln(187, 106.5, 191, 106.5, sw(.25)) + ln(187, 108.5, 190, 108.5, sw(.25));
  return s;
};
ART["tp-glc-directors-selling"] = () => {
  let s = sky(100, { mid: true });
  s += rect(56, 34, 128, 74, fl("v1") + " " + sw(.6)) + ell(120, 34, 64, 6, fl("t1") + " " + sw(.6));
  for (let x = 50; x <= 190; x += 28) s += ln(x, 108, x, 18, sw(1.1));
  s += ln(50, 18, 190, 18, sw(.9)) + ln(50, 48, 190, 48, sw(.6)) + ln(50, 78, 190, 78, sw(.6));
  let xb = ""; for (let x = 50; x < 190; x += 28) xb += `M${x} 18L${x + 28} 48M${x + 28} 18L${x} 48M${x} 48L${x + 28} 78M${x + 28} 48L${x} 78`; s += pth(xb, NF + " " + sw(.3));
  s += txt(120, 70, "GAS & LIGHT CO.", 6, 'letter-spacing=".8"');
  s += ground(106, 131, { tone: "t3" });
  s += T(102, 128, 1.9, person({ hat: "top", coat: "t5", pose: "offer" })) + rot(118, 105, -16, rect(114, 100, 9, 11, PP + " " + sw(.4)) + ln(116, 103, 121, 103, sw(.3)) + ln(116, 105, 121, 105, sw(.3)));
  s += T(138, 128, 1.9, person({ hat: "top", pose: "hands", beard: true }), true);
  s += pth("M112 92q4 -2 6 1M112 88q5 -3 8 1", NF + " " + sw(.4));
  return s;
};
ART["tp-fsi-big-order"] = () => {
  let s = rect(0, 0, VW, VH, fl("t5") + ' stroke="none"');
  s += ln(70, 0, 70, 22, sw(.8)) + ln(90, 0, 90, 18, sw(.8));
  s += rot(80, 34, 34, pth("M62 22H98L94 50Q80 56 66 50Z", fl("t4") + " " + sw(.8)) + rect(60, 20, 40, 3, INK) + ln(96, 30, 112, 30, sw(1.6)));
  s += ell(102, 46, 8, 4, `class="pp" stroke="none" opacity=".7"`);
  s += pth("M100 48Q104 70 108 96L114 96Q110 70 104 48Z", PP + " " + sw(.4));
  s += rect(80, 96, 64, 22, fl("t3") + " " + sw(.6)) + ell(111, 96, 16, 4, PP + " " + sw(.5)) + ell(111, 96, 10, 2, `class="pp" stroke="none"`);
  for (let i = 0; i < 26; i++) { const a = -Math.PI * rr(.05, .95), r0 = rr(6, 10), r1 = r0 + rr(4, 16); s += ln(111 + Math.cos(a) * r0, 94 + Math.sin(a) * r0 * .8, 111 + Math.cos(a) * r1, 94 + Math.sin(a) * r1 * .8, `class="ps" ${sw(.6)}`); }
  s += ground(118, 131, { tone: "t4" });
  s += `<g class="sil">${T(184, 124, 2.1, person({ hat: "cap", pose: "point" }), true)}</g>` + ln(166, 92, 132, 98, sw(1));
  return s;
};
ART["tp-hsl-hull-losses"] = () => {
  let s = sky(72, { dark: true });
  for (let i = 0; i < 40; i++) { const x = rr(0, 240), y = rr(0, 70); s += ln(x, y, x - 4, y + 9, `class="ps" ${sw(.35)}`); }
  s += rot(118, 84, -13, T(56, 84, .95, steamer({ smoke: true })) + pth("M118 79l5 -3l2 5l4 -2l-1 6l-6 2Z", PP + " " + sw(.4)));
  s += water(80, 131, { dark: true });
  for (let i = 0; i < 6; i++) { const x = i * 46 - 10, y = 84 + (i % 2) * 8; s += pth(`M${x} ${y + 10}Q${x + 14} ${y - 4} ${x + 26} ${y + 2}Q${x + 22} ${y + 6} ${x + 30} ${y + 4}Q${x + 38} ${y + 8} ${x + 52} ${y + 10}Z`, PP + " " + sw(.5)) + pth(`M${x + 8} ${y + 9}Q${x + 16} ${y + 2} ${x + 24} ${y + 4}`, NF + " " + sw(.3)); }
  return s;
};
ART["tp-mbp-bad-loans"] = () => {
  let s = rect(0, 0, VW, VH, fl("t4") + ' stroke="none"');
  s += rect(56, 14, 104, 104, fl("t5") + " " + sw(.7));
  for (let k = 0; k < 3; k++) s += rect(60, 40 + k * 26, 96, 2, PP + " " + sw(.3));
  for (let k = 0; k < 3; k++) for (let i = 0; i < 6; i++) s += sheet(64 + i * 14 + rr(-2, 2), 26 + k * 26 + rr(-1, 1), 12, 13, rr(-8, 8)) + txt(70 + i * 14, 34 + k * 26, "IOU", 3.4);
  s += pth("M56 14L82 36M56 14L70 40M56 14L86 24M64 21Q70 22 70 28M60 18Q76 22 76 30", NF + " " + sw(.25));
  s += ell(196, 66, 30, 52, fl("t3") + " " + sw(.8)) + ell(196, 66, 22, 42, fl("t1") + " " + sw(.5)) + circ(196, 66, 8, PP + " " + sw(.6));
  for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; s += circ(196 + Math.cos(a) * 26, 66 + Math.sin(a) * 47, 1.4, INK); }
  for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI * 2 + .4; s += ln(196, 66, 196 + Math.cos(a) * 14, 66 + Math.sin(a) * 26, sw(1.2)); }
  s += rect(160, 50, 8, 32, INK);
  return s;
};
ART["tp-pgz-circulation"] = () => {
  // the press hall at full tilt: reel, rotary press, folder and a newsboy already running with the Extra
  let s = rect(0, 0, VW, VH, fl("t1") + ' stroke="none"');
  [34, 86, 138, 190].forEach(x => { s += pth(`M${x} 66V16A13 11 0 0 1 ${x + 26} 16V66Z`, PP + " " + sw(.6)) + pth(`M${x + 13} 66V6M${x} 30H${x + 26}M${x} 48H${x + 26}`, NF + " " + sw(.45)); });
  s += rect(-2, 66, 244, 3, fl("t4") + " " + sw(.4));
  s += rect(-2, 108, 244, 24, fl("t2") + " " + sw(.5)); let fb = ""; for (let i = -8; i <= 8; i++) fb += `M${120 + i * 14} 108L${120 + i * 30} 131`; s += pth(fb, NF + " " + sw(.3));
  // paper reel on its stand
  s += pth("M32 108L44 86L56 108", NF + " " + sw(1.2)) + circ(44, 84, 19, PP + " " + sw(.7)); for (let r = 15; r > 5; r -= 2.6) s += circ(44, 84, r, NF + " " + sw(.25)); s += circ(44, 84, 4, INK);
  // the web of paper threading the cylinders
  s += band("M44 65L68 72L82 74L150 74Q160 74 162 84", 3);
  // the press: a cast side frame with six cylinder ends, a drive cog and oil cups
  s += pth("M66 110V54Q66 44 76 42H136Q146 44 146 54V110Z", fl("t4") + " " + sw(.7)) + pth("M70 108V56Q70 47 78 46H134Q142 47 142 56V108Z", NF + ` class="ps" ${sw(.5)}`);
  [[84, 60], [106, 60], [128, 60], [84, 89], [106, 89], [128, 89]].forEach(([x, y]) => { s += circ(x, y, 10.4, fl("t1") + " " + sw(.6)) + circ(x, y, 7, PP + " " + sw(.35)) + circ(x, y, 2.4, INK); });
  s += band("M70 74H146", 3);
  s += gear(60, 98, 13, 12, "t5") + rect(78, 36, 4, 6, INK) + rect(130, 36, 4, 6, INK);
  // folder and delivery table with the stacked run
  s += rect(150, 82, 22, 14, fl("t3") + " " + sw(.5)) + rect(146, 96, 46, 3, fl("t4") + " " + sw(.4)) + ln(150, 99, 150, 110, sw(1)) + ln(188, 99, 188, 110, sw(1));
  for (let k = 0; k < 6; k++) s += rect(172 + k * .4, 92 - k * 2, 16, 2, PP + " " + sw(.35));
  for (let i = 0; i < 6; i++) s += sheet(150 + i * 9 + rr(-3, 3), 30 + rr(-14, 16), 10, 8, rr(-35, 35));
  s += T(206, 126, 2, person({ hat: "cap", pose: "armup", coat: "t3" }));
  s += rot(214, 68, 10, rect(206, 60, 18, 14, PP + " " + sw(.5)) + txt(215, 66, "EXTRA", 4) + ln(208, 69, 222, 69, sw(.3)) + ln(208, 71, 222, 71, sw(.3)));
  return s;
};
ART["tp-chr-land-bank"] = () => {
  let s = sky(90) + cloud(20, 24, 30, 7);
  s += pth("M-2 100Q100 54 242 86V131H-2Z", fl("t1") + " " + sw(.5));
  s += house(82, 84, 40, 32, { gable: "bell", shade: "t1" }) + house(120, 80, 20, 40, { gable: "pitch", gh: 18, shade: "t3" }) + house(140, 84, 34, 28, { gable: "step", shade: "t1" });
  s += tree(60, 94, 8) + tree(190, 92, 8);
  s += arrow(214, 76, 60, true, { w: 9, hw: 20, hl: 16 });
  s += ln(40, 126, 40, 96, sw(.9)) + poly([[40, 96], [54, 100], [40, 104]], fl("t3") + " " + sw(.4));
  s += rot(120, 116, -4, rect(80, 106, 84, 22, PP + " " + sw(.6)) + (() => { let g = ""; for (let i = 1; i < 8; i++) g += ln(80 + i * 10.5, 106, 80 + i * 10.5, 128, sw(.25)); for (let j = 1; j < 3; j++) g += ln(80, 106 + j * 7.3, 164, 106 + j * 7.3, sw(.25)); return g; })() + rect(101, 113.3, 21, 7.3, fl("t3") + ' stroke="none"'));
  return s;
};
ART["tp-takeover-bid"] = () => {
  let s = rect(0, 0, VW, VH, fl("t1") + ' stroke="none"');
  s += rect(20, 10, 60, 70, fl("t3") + " " + sw(.6)) + rect(26, 16, 48, 58, fl("t5") + " " + sw(.4)) + rect(160, 10, 60, 70, fl("t3") + " " + sw(.6)) + rect(166, 16, 48, 58, fl("t5") + " " + sw(.4));
  s += rect(-2, 100, 244, 32, fl("t4") + " " + sw(.6)) + rect(-2, 100, 244, 3, PP + " " + sw(.4));
  s += T(101, 112, 2.1, person({ hat: "top", coat: "t5", pose: "point" })) + T(139, 112, 2.1, person({ hat: "top", pose: "point", beard: true }), true);
  s += circ(119.6, 79.6, 1.8, INK);
  s += poly([[78, 116], [164, 116], [170, 126], [72, 126]], PP + " " + sw(.5)) + ell(121, 121, 12, 3.4, NF + " " + sw(.4)) + txt(121, 122.4, "SHARES", 2.8);
  return s;
};
ART["tp-exchequer-surprise"] = (o = {}) => {
  let s = sky(90) + classical(40, 116, 160, 60, { cols: 8, label: "THE EXCHEQUER" }) + ground(116, 131, {});
  const up = o.direction !== "down";
  s += arrow(188, up ? 74 : 18, 56, up, { w: 9, hw: 20, hl: 16 });
  s += txt(58, 50, "?", 30, 'font-style="italic"');
  return s;
};
ART["tp-someone-short"] = () => {
  let s = rect(0, 0, VW, VH, fl("t2") + ' stroke="none"');
  s += pth("M-2 -2H70Q52 40 60 131H-2Z", fl("t5") + " " + sw(.6)) + pth("M242 -2H170Q188 40 180 131H242Z", fl("t5") + " " + sw(.6));
  for (let i = 0; i < 5; i++) s += pth(`M${10 + i * 12} -2Q${4 + i * 10} 60 ${8 + i * 11} 131`, NF + ` class="ps" ${sw(.4)}`) + pth(`M${230 - i * 12} -2Q${236 - i * 10} 60 ${232 - i * 11} 131`, NF + ` class="ps" ${sw(.4)}`);
  s += ground(118, 131, { tone: "t3" });
  s += T(120, 126, 4.6, person({ hat: "top", pose: "behind", coat: "t5" }));
  s += poly([[128, 88], [152, 80], [130, 91]], PP + " " + sw(.6)) + poly([[128, 89], [152, 96], [130, 92]], PP + " " + sw(.6)) + circ(124, 86, 3, NF + " " + sw(1.1)) + circ(124, 94, 3, NF + " " + sw(1.1)) + circ(129.2, 90, .8, INK);
  let d = "M104 86"; for (let y = 86; y < 120; y += 6) d += `q${n(rr(4, 9))} 4 ${n(rr(-2, 3))} 8`; s += pth(d, `${NF} ${sw(2.6)}`) + pth(d, `class="ps" ${NF} ${sw(1.8)}`);
  return s;
};
ART["tp-harbourmaster-buying"] = () => {
  let s = sky(84, { dark: true }) + stars(40, 14) + moon(46, 22, 7);
  s += street(150, 246, 84, { hmin: 14, hmax: 28, wmin: 10, wmax: 16, shades: ["t5"], night: true, lit: .25 });
  s += water(84, 131, { dark: true, glow: [{ x: 66, w: 10 }] });
  s += rect(40, 96, 160, 5, fl("t4") + " " + sw(.5)); for (let x = 44; x < 200; x += 10) s += rect(x, 101, 2, 14, INK);
  s += lamp(66, 96, 30, { lit: true, rays: 12 });
  s += T(104, 96, 1.8, person({ hat: "hood", pose: "offer", coat: "t5" })) + T(124, 85, 1, bag({ tone: "t1" }));
  s += T(146, 96, 1.8, person({ hat: "bowler", pose: "hands" }), true);
  for (let i = 0; i < 4; i++) s += pth(`M-4 ${n(70 + i * 6)}Q60 ${n(64 + i * 6)} 120 ${n(70 + i * 6)}T244 ${n(70 + i * 6)}`, NF + ` class="ps" ${sw(1.6)} opacity=".35"`);
  return s;
};

/* ---------------------------------------------------------------------
   4. VIGNETTE ASSEMBLY
   --------------------------------------------------------------------- */
function vignette(id, opts = {}) {
  const c = BY[id]; if (!c) return "";
  const seed = hash(id);
  C = { P: "pc" + (++UID) + "-", r: mulberry(seed) };
  const body = ART[id] ? ART[id](opts) : "";
  const out = `<svg class="pc-vig" viewBox="0 0 ${VW} ${VH}" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">${defs(seed)}<g clip-path="url(#${C.P}frame)"><g filter="url(#${C.P}ink)" fill="none" stroke="currentColor" stroke-width=".6" stroke-linejoin="round" stroke-linecap="round">${body}</g></g></svg>`;
  C = null;
  return out;
}

/* --- the Ministry crest and rubber stamps ---------------------------- */
function crest(cls = "") {
  let s = `<svg class="pc-crest ${cls}" viewBox="0 0 64 70" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round">`;
  for (const side of [-1, 1]) {
    s += `<path d="M${32 + side * 8} 62Q${32 + side * 28} 54 ${32 + side * 26} 18" stroke-width=".8"/>`;
    for (let i = 0; i < 8; i++) { const t = i / 8, x = 32 + side * (8 + 20 * Math.sin(t * 1.5)), y = 60 - t * 40; s += `<ellipse cx="${n(x + side * 2.2)}" cy="${n(y)}" rx="3.2" ry="1.3" transform="rotate(${n(side * (-50 + t * 30))} ${n(x + side * 2.2)} ${n(y)})" fill="currentColor" opacity=".85"/>`; }
  }
  s += `<path d="M21 10h22v6H21z" stroke-width=".9"/><path d="M21 10V6h4v4M29.5 10V5h5v5M39 10V6h4v4" stroke-width=".9"/><path d="M30 16v-3.4a2 2 0 0 1 4 0V16" stroke-width=".7"/>`;
  s += `<path d="M16 18H48V36Q48 52 32 60Q16 52 16 36Z" stroke-width="1.3" style="fill:var(--pc-paper)"/><path d="M19 21H45V36Q45 49.4 32 56.4Q19 49.4 19 36Z" stroke-width=".4"/>`;
  s += `<path d="M24 38V26h3v-2h2v2h6v-2h2v2h3v12" stroke-width=".9"/><path d="M29.4 38v-5a2.6 2.6 0 0 1 5.2 0v5" fill="currentColor"/><path d="M26 30h2M36 30h2" stroke-width=".8"/>`;
  for (let i = 0; i < 3; i++) s += `<path d="M${20.5 + i * 1.2} ${42 + i * 3.6}q2.9 -1.8 5.8 0t5.8 0t5.8 0t5.8 0" stroke-width=".8"/>`;
  s += `<path d="M24 62q8 4 16 0l3 4q-11 5 -22 0z" style="fill:var(--pc-paper)" stroke-width=".7"/></g></svg>`;
  return s;
}
function stamp(label, sub, rotDeg, seed, P) {
  // IM Fell SC capitals run about .78em wide; keep the word inside the 100-unit inner frame
  const fs = n(Math.min(15.5, Math.max(10.5, 90 / (label.length * .84)))), long = fs < 13;
  return `<svg class="pc-stamp" viewBox="0 0 130 54" style="--rot:${rotDeg}deg" aria-hidden="true" focusable="false">
<defs><filter id="${P}rough" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="3" seed="${seed % 89}" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -2.4 0 0 0 1.9" result="m"/><feComposite in="SourceGraphic" in2="m" operator="in"/></filter></defs>
<g filter="url(#${P}rough)" fill="none" stroke="currentColor"><rect x="3" y="3" width="124" height="48" rx="5" stroke-width="3"/><rect x="8" y="8" width="114" height="38" rx="2.5" stroke-width="1"/>
<text x="65" y="${n(29 + fs * .34)}" text-anchor="middle" font-size="${fs}" fill="currentColor" stroke="none" class="pc-stamp-t"${label.length * fs * .84 > 96 ? ' textLength="96" lengthAdjust="spacingAndGlyphs"' : ""}>${esc(label)}</text>
<text x="65" y="17" text-anchor="middle" font-size="5.2" fill="currentColor" stroke="none" class="pc-stamp-s">${esc(sub)}</text>
<path d="M22 39h86" stroke-width=".8"/></g></svg>`;
}

/* --- card backs ------------------------------------------------------ */
function backGazette(P, r) {
  let s = `<svg class="pc-backsvg" viewBox="0 0 250 350" aria-hidden="true" focusable="false"><defs><path id="${P}ringT" d="M56 192A69 69 0 0 1 194 192"/><path id="${P}ringB" d="M46 192A79 79 0 0 0 204 192"/></defs><g fill="none" stroke="currentColor">`;
  s += `<rect x="8" y="8" width="234" height="334" stroke-width="1.4"/><rect x="11.5" y="11.5" width="227" height="327" stroke-width=".4"/>`;
  s += `<text x="125" y="43" text-anchor="middle" font-size="22" class="pc-bl" fill="currentColor" stroke="none" textLength="200" lengthAdjust="spacingAndGlyphs">The Porthaven Gazette</text>`;
  s += `<text x="18" y="22" font-size="4.6" class="vt" text-anchor="start" fill="currentColor" stroke="none">EST. 1858</text><text x="232" y="22" font-size="4.6" class="vt" text-anchor="end" fill="currentColor" stroke="none">PUBLIC NEWS</text>`;
  s += `<path d="M16 50H234" stroke-width="1.6"/><path d="M16 53H234" stroke-width=".4"/>`;
  let bars = "";
  for (let c = 0; c < 5; c++) {
    const x0 = 17 + c * 43.6, w = 40;
    for (let y = 60; y < 330; y += 3.1) {
      const dx = x0 + w / 2 - 125, dy = y - 192; if (dx * dx + dy * dy < 96 * 96) continue;
      if (r() < .05) { bars += `M${n(x0 + 4)} ${n(y)}h${n(w - 8)}`; y += 1.4; continue; }
      const L = r() < .12 ? w * (.3 + r() * .5) : w; bars += `M${n(x0)} ${n(y)}h${n(L)}`;
    }
    if (c) s += `<path d="M${n(x0 - 1.8)} 58V332" stroke-width=".3"/>`;
  }
  s += `<path d="${bars}" stroke-width="1.15" opacity=".34"/>`;
  s += `<circle cx="125" cy="192" r="90" style="fill:var(--pc-paper)" stroke-width="1"/><circle cx="125" cy="192" r="85" fill="currentColor" stroke="none"/><circle cx="125" cy="192" r="60" style="fill:var(--pc-paper)" stroke="none"/><circle cx="125" cy="192" r="56" stroke-width=".6"/>`;
  s += `<text font-size="10.4" class="vt pf" letter-spacing="1.6"><textPath href="#${P}ringT" startOffset="50%" text-anchor="middle">THE PORTHAVEN GAZETTE</textPath></text><text font-size="8.4" class="vt pf" letter-spacing="1.8"><textPath href="#${P}ringB" startOffset="50%" text-anchor="middle">✦ ALL THE NEWS OF THE FREE CITY ✦</textPath></text>`;
  s += `<text x="125" y="218" text-anchor="middle" font-size="76" class="pc-bl" fill="currentColor" stroke="none">G</text>`;
  for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; s += `<path d="M${n(125 + Math.cos(a) * 52)} ${n(192 + Math.sin(a) * 52)}L${n(125 + Math.cos(a) * 55)} ${n(192 + Math.sin(a) * 55)}" stroke-width=".7"/>`; }
  s += `<rect x="58" y="302" width="134" height="18" fill="currentColor" stroke="none"/><text x="125" y="315" text-anchor="middle" font-size="10" class="vt pf" letter-spacing="3">EXTRA · EXTRA</text>`;
  return s + `</g></svg>`;
}
function backMemo(P) {
  let s = `<svg class="pc-backsvg" viewBox="0 0 250 350" aria-hidden="true" focusable="false"><defs><path id="${P}mt0" d="M22 15.4H228"/><path id="${P}mt1" d="M234.6 22V328"/><path id="${P}mt2" d="M228 334.6H22"/><path id="${P}mt3" d="M15.4 328V22"/></defs><g fill="none" stroke="currentColor">`;
  let w = "";
  for (let y = 20; y < 334; y += 3.4) { w += `M18 ${n(y)}`; for (let x = 18; x <= 232; x += 6) w += `L${x} ${n(y + Math.sin(x / 9 + y / 14) * 1.5)}`; }
  s += `<path d="${w}" stroke-width=".22" opacity=".55"/>`;
  s += `<rect x="9" y="9" width="232" height="332" stroke-width="2"/><rect x="18" y="18" width="214" height="314" stroke-width=".7"/>`;
  const fine = "MINISTRY OF THE FREE CITY OF PORTHAVEN ✦ OFFICIAL MEMORANDUM ✦ NOT NEGOTIABLE";
  const fineLong = fine + " ✦ OFFICIAL MEMORANDUM ✦ NOT NEGOTIABLE";
  [[0, 206, fine], [1, 306, fineLong], [2, 206, fine], [3, 306, fineLong]].forEach(([k, len, t]) => { s += `<text font-size="3.3" class="vt" text-anchor="start" fill="currentColor" stroke="none"><textPath href="#${P}mt${k}" textLength="${len}" lengthAdjust="spacing">${t}</textPath></text>`; });
  [[14, 14], [236, 14], [14, 336], [236, 336]].forEach(([x, y]) => { s += `<path d="M${x} ${y - 2.6}L${x + 2.6} ${y}L${x} ${y + 2.6}L${x - 2.6} ${y}Z" fill="currentColor" stroke="none"/>`; });
  const rose = (cx, cy, A, B, k, rotA, sw0) => { let d = ""; for (let i = 0; i <= 900; i++) { const t = i / 900 * Math.PI * 2; const x = cx + A * Math.cos(t + rotA) + B * Math.cos(k * t), y = cy + A * Math.sin(t + rotA) - B * Math.sin(k * t); d += (i ? "L" : "M") + n(x) + " " + n(y); } return `<path d="${d}" stroke-width="${sw0}"/>`; };
  let band = ""; for (let j = 0; j < 9; j++) { let d = ""; for (let i = 0; i <= 720; i++) { const t = i / 720 * Math.PI * 2, rr0 = 86 + 7 * Math.sin(26 * t + j * .7); d += (i ? "L" : "M") + n(125 + Math.cos(t) * rr0) + " " + n(175 + Math.sin(t) * rr0 * 1.18); } band += `<path d="${d}" stroke-width=".3"/>`; }
  s += band + rose(125, 175, 52, 26, 13, 0, .32) + rose(125, 175, 46, 30, 19, .1, .25);
  [[42, 42], [208, 42], [42, 308], [208, 308]].forEach(([x, y]) => { s += rose(x, y, 12, 8, 9, 0, .3) + `<circle cx="${x}" cy="${y}" r="4" fill="currentColor" stroke="none"/>`; });
  s += `<ellipse cx="125" cy="175" rx="44" ry="56" style="fill:var(--pc-paper)" stroke-width="1.4"/><ellipse cx="125" cy="175" rx="40" ry="52" stroke-width=".4"/>`;
  s += `</g><foreignObject x="97" y="128" width="56" height="62"><div xmlns="http://www.w3.org/1999/xhtml" class="pc-back-crest">${crest()}</div></foreignObject>`;
  s += `<text x="125" y="204" text-anchor="middle" font-size="10" class="vt" fill="currentColor" letter-spacing="1.4">MINISTRY</text><text x="125" y="215" text-anchor="middle" font-size="7" class="vt" fill="currentColor" letter-spacing="3">MEMO</text>`;
  s += `<rect x="70" y="294" width="110" height="14" style="fill:var(--pc-paper)" stroke="currentColor" stroke-width=".6"/><text x="125" y="304" text-anchor="middle" font-size="5.6" class="vt" fill="currentColor" letter-spacing="1.4" textLength="98" lengthAdjust="spacingAndGlyphs">OFFICIAL · PORTHAVEN</text>`;
  return s + `</svg>`;
}
function backTip(P, r) {
  let blob = ""; for (let i = 0; i <= 28; i++) { const a = i / 28 * Math.PI * 2, rad = 25 + (r() - .5) * 4.4 + (i % 7 === 0 ? 3 : 0); blob += (i ? "L" : "M") + n(125 + Math.cos(a) * rad) + " " + n(196 + Math.sin(a) * rad); }
  return `<svg class="pc-backsvg" viewBox="0 0 250 350" aria-hidden="true" focusable="false"><g stroke-linejoin="round">
<path d="M0 0L125 196L0 350Z" fill="#000" opacity=".045"/><path d="M250 0L125 196L250 350Z" fill="#000" opacity=".06"/>
<path d="M0 350L125 182L250 350Z" fill="#fff" opacity=".1"/><path d="M0 350L125 182L250 350" fill="none" stroke="#6b4a2b" stroke-width=".7" opacity=".6"/>
<path d="M0 0H250L125 202Z" fill="#000" opacity=".08" transform="translate(0 3)"/><path d="M0 0H250L125 200Z" fill="#dcc590"/><path d="M0 0H250L125 200Z" fill="url(#${P}flap)"/><path d="M0 0L125 200L250 0" fill="none" stroke="#6b4a2b" stroke-width=".8" opacity=".7"/>
<defs><linearGradient id="${P}flap" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".12"/><stop offset="1" stop-color="#6b4a2b" stop-opacity=".14"/></linearGradient><radialGradient id="${P}wax" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#b43a2c"/><stop offset=".6" stop-color="#8a2219"/><stop offset="1" stop-color="#5e140f"/></radialGradient></defs>
<path d="${blob}Z" fill="url(#${P}wax)"/><circle cx="125" cy="196" r="17" fill="none" stroke="#5a120d" stroke-width="1.4"/><circle cx="125" cy="196" r="14.5" fill="none" stroke="#c4574a" stroke-width=".5" opacity=".8"/>
<circle cx="125" cy="191" r="4.2" fill="#4a0e0a"/><path d="M122.6 193L121 205H129L127.4 193Z" fill="#4a0e0a"/><path d="M118 186a9 9 0 0 1 7 -4" stroke="#e7928a" stroke-width="1" fill="none" opacity=".6"/>
<text x="38" y="58" font-size="15" class="pc-pencil" transform="rotate(-8 38 58)">for your eyes only</text>
<g transform="rotate(-3 125 268)"><text x="125" y="268" text-anchor="middle" font-size="9.4" class="pc-typed">PRIVATE &amp; CONFIDENTIAL</text><text x="125" y="281" text-anchor="middle" font-size="6.4" class="pc-typed">BY HAND · THE BOURSE FLOOR</text></g>
<g transform="rotate(5 125 312)" class="pc-redstamp"><rect x="66" y="298" width="118" height="26" rx="2" fill="none" stroke="currentColor" stroke-width="2.2"/><text x="125" y="317" text-anchor="middle" font-size="14" class="vt" fill="currentColor" letter-spacing="1.5" textLength="100" lengthAdjust="spacingAndGlyphs">MARKET TIP</text></g>
</g></svg>`;
}

/* ---------------------------------------------------------------------
   5. CARD LAYOUTS
   --------------------------------------------------------------------- */
const pad2 = k => String(k).padStart(2, "0");
// keep a figure on the same line as the word before it ("PTC −10%", "LVI +8%", "Collect ƒ100")
const tie = html => html.replace(/ (?=[+−±–]?ƒ?\d)/g, "&nbsp;");
function cutEdge(r, jag) {
  // a scissor-cut or torn outline as a clip-path polygon
  const p = [];
  if (jag) { for (let x = 0; x <= 100; x += 2.5) p.push(`${n(x)}% ${n(.4 + r() * 1.5)}%`); p.push("100% 100%", "0% 100%"); return `polygon(${p.join(",")})`; }
  const j = () => n(r() * .9);
  return `polygon(${j()}% ${j()}%,${n(30 + r() * 10)}% ${j()}%,${n(64 + r() * 10)}% ${j()}%,${n(100 - r() * .9)}% ${j()}%,${n(100 - r() * .7)}% ${n(45 + r() * 10)}%,${n(100 - r() * .9)}% ${n(100 - r() * .8)}%,${n(55 + r() * 10)}% ${n(100 - r() * .6)}%,${j()}% ${n(100 - r() * .9)}%,${n(r() * .6)}% ${n(50 + r() * 8)}%)`;
}
function fill(str, opts) {
  const t = opts.ticker ? esc(opts.ticker) : `<span class="tp-blank" title="drawn at random">&#8202;?&#8202;</span>`;
  const d = opts.direction === "down" ? "−" : opts.direction === "up" ? "+" : "±";
  return esc(str).replace(/\{T\}/g, t).replace(/\{D\}/g, d);
}
function frontGazette(c, o) {
  const r = mulberry(hash(c.id) ^ 77), no = 4100 + (hash(c.id) % 800);
  const headCls = c.title.length > 26 ? " is-long" : c.title.length > 20 ? " is-mid" : "";
  return `<div class="pc-sheet" style="clip-path:${cutEdge(r)}">
<div class="gz-ears"><span>Vol. LXXIV · No. ${no.toLocaleString("en-GB")}</span><span>${esc(o.edition ? "Porthaven · " + o.edition : "Porthaven · Morning Edition")}</span><span>Two Cents</span></div>
<div class="gz-name">The Porthaven Gazette</div><div class="gz-rule"></div>
<h3 class="gz-head${headCls}">${esc(c.title)}</h3>
<p class="gz-deck">${esc(c.flavour)}</p>
<figure class="gz-fig">${vignette(c.id, o)}<figcaption class="gz-cap">${esc(c.caption)}</figcaption></figure>
<div class="gz-fx pc-fit" data-fit-max="1.7"><span class="gz-k">Stop Press</span><span class="gz-e">${tie(esc(c.effect))}</span>${c.note ? `<span class="gz-note">${tie(esc(c.note))}</span>` : ""}</div>
<div class="gz-foot"><span>Gazette · ${c.n} of ${c.of}</span><span>Public news · read to the table</span></div>
</div>`;
}
function frontMemo(c, o) {
  const r = mulberry(hash(c.id) ^ 131), P = "pcs" + (++UID) + "-";
  const initials = c.dept.split(/\s+/).filter(w => /^[A-Z]/.test(w)).map(w => w[0]).join("");
  const rotD = n(-11 + r() * 15);
  const body = c.id === "mm-cycle-advisory" && (o.direction === "up" || o.direction === "down") ? c.effect.replace("±15%", o.direction === "up" ? "+15%" : "−15%").replace(" Only you know which way.", " Only you know which way: " + (o.direction === "up" ? "higher." : "lower.")) : c.effect;
  return `<div class="pc-sheet">
<div class="mm-holes" aria-hidden="true"><i></i><i></i></div>
<div class="mm-no">No. M/${pad2(c.n)}</div>
<header class="mm-head">${crest()}<div><div class="mm-city">Free City of Porthaven</div><div class="mm-min">The Ministry</div><div class="mm-dept">${esc(c.dept)}</div></div></header>
<div class="mm-form">
<div class="mm-row"><span class="k">To</span><span class="v">The Proprietor</span><span class="k">Form</span><span class="v">${initials}-${c.n + 3}b</span></div>
<div class="mm-row"><span class="k">Dated</span><span class="v">${esc(o.edition || "Porthaven, this day")}</span></div>
<div class="mm-row mm-subj"><span class="k">Subject</span><span class="v">${esc(c.title)}</span></div>
</div>
<div class="mm-fig">${vignette(c.id, o)}</div>
<div class="mm-body pc-fit" data-fit-max="1.5"><span class="mm-pre">You are hereby notified:</span><span class="mm-e">${tie(esc(body))}</span>${c.note ? `<span class="mm-note">${tie(esc(c.note))}</span>` : ""}</div>
<footer class="mm-sign"><div><div class="mm-sig">${["J. Aldous Penrose", "for the Minister", "H. Quill, Clerk"][c.n % 3]}</div><div class="mm-cap">For the Minister · Memo ${c.n} of ${c.of}</div></div>${stamp(c.stamp, "THE MINISTRY · PORTHAVEN", rotD, hash(c.id), P)}</footer>
</div>`;
}
function frontTip(c, o) {
  const r = mulberry(hash(c.id) ^ 919);
  const tk = c.ticker === "?" ? (o.ticker || "") : c.ticker === "EXQ" ? "" : c.ticker;
  let tape = "";
  if (tk && PRICE[tk]) { let p = PRICE[tk]; for (let i = 0; i < 7; i++) { p += Math.round((r() - .45) * 4 * 4) / 4; tape += `${tk} ${Math.floor(p)}${["", "¼", "½", "¾"][Math.round((p % 1) * 4) % 4]}  ·  `; } }
  else if (c.ticker === "EXQ") tape = "BASE RATE 4.50  ·  EXQ MINUTES DUE  ·  BASE RATE 4.50  ·  BOND IDX 97¼  ·  ";
  else tape = "???  ·  ???  ·  ???  ·  ???  ·  ???  ·  ???  ·  ";
  const company = c.ticker === "EXQ" ? "The Exchequer" : TICKERS[tk] || "A listed company, drawn at random";
  let hand = fill(c.title, o);
  if (c.id === "tp-exchequer-surprise") hand += o.direction === "down" ? ` <u>A cut.</u>` : o.direction === "up" ? ` <u>A raise.</u>` : ` <u>Raise or cut?</u>`;
  return `<div class="pc-sheet" style="clip-path:${cutEdge(r, true)}">
<div class="tp-slip"><span>The Bourse of Porthaven</span><span>Call slip No. ${String(400 + c.n * 37).padStart(4, "0")}</span></div>
<div class="tp-tape" aria-hidden="true"><span>${esc(tape.repeat(2))}</span></div>
<div class="tp-oval">${vignette(c.id, o)}</div>
<div class="tp-co">${esc(company)}</div>
<div class="tp-text pc-fit" data-fit-max="1.7"><p class="tp-hand">“${hand}”</p><p class="tp-src">— ${esc(c.source)}</p>
<div class="tp-fx"><b>If true:</b> ${tie(fill(c.effect, o))}</div></div>
<div class="tp-foot"><span>Market Tip · ${c.n} of ${c.of}</span><span>Private · seven in ten are true</span></div>
</div>`;
}

/* ---------------------------------------------------------------------
   6. STYLES (injected once)
   --------------------------------------------------------------------- */
const NOISE = (op, f) => `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='220'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='${f}' numOctaves='3' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .32 0 0 0 0 .26 0 0 0 0 .16 0 0 0 ${op} 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`;
const CSS = `
.pc-card{position:relative;display:block;width:100%;aspect-ratio:5/7;container-type:inline-size;box-sizing:border-box;-webkit-user-select:none;user-select:none;color:var(--pc-ink);text-align:left;line-height:1.2;font-family:"Libre Caslon Text",Georgia,serif}
.pc-card *,.pc-card *::before,.pc-card *::after{box-sizing:border-box}
.pc-card .pp{fill:var(--pc-paper)}.pc-card .ps{stroke:var(--pc-paper)}
.pc-card text.vt{font-family:"IM Fell English SC","Iowan Old Style",Georgia,serif;fill:currentColor;stroke:none}
.pc-card text.vt:not([text-anchor]){text-anchor:middle}
.pc-card text.pf{fill:var(--pc-paper)}
.pc-card .sil *{fill:currentColor!important}
.pc-card .pc-bl{font-family:"UnifrakturMaguntia","IM Fell English SC",Georgia,serif}
.pc-card .pc-vig{display:block;width:100%;height:auto;aspect-ratio:240/130;color:var(--pc-art,currentColor)}
.pc-sheet{position:absolute;inset:0;overflow:hidden;display:flex;flex-direction:column}
.pc-fit{flex:1 1 auto;min-height:0;overflow:hidden}

/* Gazette: a newspaper clipping on newsprint */
.pc-gz{--pc-paper:#e8e1c9;--pc-ink:#23211d;filter:drop-shadow(0 .4cqw .2cqw rgba(0,0,0,.22)) drop-shadow(0 3cqw 4cqw rgba(0,0,0,.3))}
.pc-gz .pc-sheet{padding:4.2cqw 5cqw 3.4cqw;background:${NOISE(.16, .95)},radial-gradient(120% 90% at 85% 10%,rgba(160,120,40,.10),transparent 60%),radial-gradient(80% 60% at 10% 95%,rgba(150,110,40,.12),transparent 70%),linear-gradient(#ebe4cd,#e2d9bd)}
.gz-ears{display:flex;justify-content:space-between;gap:2cqw;font:2.35cqw/1 "IM Fell English SC",Georgia,serif;letter-spacing:.05em;padding-bottom:1cqw;border-bottom:.25cqw solid}
.gz-name{font:8.2cqw/1.08 "UnifrakturMaguntia","IM Fell English SC",Georgia,serif;text-align:center;margin:1cqw 0 .4cqw;white-space:nowrap}
.gz-rule{height:1.2cqw;border-top:.6cqw solid;border-bottom:.22cqw solid;margin-bottom:2cqw}
.gz-head{margin:0 0 1.3cqw;font:400 7.4cqw/.98 "IM Fell English SC",Georgia,serif;text-align:center;letter-spacing:.005em;text-wrap:balance}
.gz-head.is-mid{font-size:6.7cqw}.gz-head.is-long{font-size:6cqw}
.gz-deck{margin:0 2cqw 1.8cqw;font:italic 3.3cqw/1.24 "IM Fell English",Georgia,serif;text-align:center;color:#3a362d;text-wrap:balance;hyphens:auto}
.gz-fig{margin:0;padding:.7cqw;border:.3cqw solid;outline:.15cqw solid;outline-offset:.5cqw}
.gz-fig .pc-vig{--pc-art:#1e1c19}
.gz-cap{margin-top:.9cqw;font:italic 2.6cqw/1.2 "IM Fell English",Georgia,serif;text-align:center;color:#3a362d}
.gz-fx{margin-top:2.4cqw;padding-top:1.5cqw;border-top:.55cqw solid;font-size:calc(4.15cqw * var(--fit,1));line-height:1.28}
.gz-k{display:block;font:2.7cqw/1 "IM Fell English SC",Georgia,serif;letter-spacing:.16em;margin-bottom:1cqw}
.gz-e{display:block;text-wrap:pretty}
.gz-note{display:block;margin-top:.9cqw;font-size:.8em;font-style:italic;color:#433e34}
.gz-foot{display:flex;justify-content:space-between;margin-top:1.2cqw;padding-top:1cqw;border-top:.2cqw solid;font:2.3cqw/1 "IM Fell English SC",Georgia,serif;letter-spacing:.05em}

/* Ministry Memo: a typed government form on onionskin */
.pc-mm{--pc-paper:#f3eee0;--pc-ink:#2f4f3a;filter:drop-shadow(0 .4cqw .2cqw rgba(0,0,0,.2)) drop-shadow(0 3cqw 4cqw rgba(0,0,0,.28))}
.pc-mm .pc-sheet{padding:4cqw 5cqw 3cqw 9.5cqw;border-radius:.8cqw;color:#2b2a26;background:${NOISE(.12, .8)},linear-gradient(90deg,transparent 7.4cqw,rgba(163,39,31,.35) 7.4cqw,rgba(163,39,31,.35) 7.65cqw,transparent 7.65cqw),linear-gradient(#f5f1e4,#ece5d1)}
.mm-holes i{position:absolute;left:2.4cqw;width:3.2cqw;height:3.2cqw;border-radius:50%;background:radial-gradient(circle at 50% 40%,#140d08 55%,#3a2a1e 100%);box-shadow:inset 0 .3cqw .4cqw rgba(0,0,0,.6),0 .2cqw 0 rgba(255,255,255,.5)}
.mm-holes i:first-child{top:22%}.mm-holes i:last-child{top:72%}
.mm-no{position:absolute;top:3.2cqw;right:4.5cqw;font:3cqw/1 "Special Elite","Courier New",monospace;color:#2a3f6b}
.mm-head{display:grid;grid-template-columns:12.5cqw 1fr;gap:2.6cqw;align-items:center;padding-bottom:1.6cqw;margin-bottom:1.6cqw;border-bottom:.55cqw double var(--pc-ink);color:var(--pc-ink)}
.pc-crest{display:block;width:100%;height:auto;color:var(--pc-ink)}
.mm-city{font:2.4cqw/1 "IM Fell English SC",Georgia,serif;letter-spacing:.16em}
.mm-min{font:6.2cqw/1.02 "IM Fell English SC",Georgia,serif;margin:.6cqw 0 .3cqw}
.mm-dept{font:italic 3.2cqw/1 "IM Fell English",Georgia,serif}
.mm-form{display:grid;gap:.9cqw;margin-bottom:1.8cqw}
.mm-row{display:flex;align-items:baseline;gap:1.6cqw}
.mm-row .k{flex:none;font:2.4cqw/1 "IM Fell English SC",Georgia,serif;letter-spacing:.1em;color:var(--pc-ink)}
.mm-row .v{flex:1;min-width:0;font:3.2cqw/1.15 "Special Elite","Courier New",monospace;color:#22314f;border-bottom:.2cqw dotted rgba(47,79,58,.7);padding-bottom:.3cqw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mm-subj .v{font-size:4.2cqw;white-space:normal;text-transform:uppercase;letter-spacing:.02em;line-height:1.1}
.mm-fig{width:90%;margin:0 auto 2cqw;padding:.8cqw;border:.3cqw solid var(--pc-ink);outline:.15cqw solid var(--pc-ink);outline-offset:.6cqw;color:var(--pc-ink)}
.mm-fig .pc-vig{--pc-art:#2a4733}
.mm-body{font:calc(3.7cqw * var(--fit,1))/1.36 "Special Elite","Courier New",monospace;color:#1f1e1b;text-shadow:0 0 .1cqw rgba(30,30,30,.4)}
.mm-pre{display:block;font:italic .82em/1.2 "IM Fell English",Georgia,serif;color:var(--pc-ink);margin-bottom:.6cqw}
.mm-e{display:block;text-wrap:pretty}
.mm-note{display:block;margin-top:.8cqw;font-size:.8em;color:#22314f}
.mm-sign{position:relative;display:flex;align-items:flex-end;justify-content:space-between;min-height:17cqw;margin-top:1cqw;padding-top:1cqw;border-top:.2cqw solid var(--pc-ink)}
.mm-sig{font:6.4cqw/1 "Pinyon Script","Snell Roundhand",cursive;color:#1f2b4a;transform:rotate(-3deg);transform-origin:left bottom}
.mm-cap{font:2.3cqw/1.2 "IM Fell English SC",Georgia,serif;letter-spacing:.08em;color:var(--pc-ink);margin-top:.6cqw}
.pc-stamp{position:absolute;right:-1.5cqw;bottom:.8cqw;width:37cqw;height:auto;color:#a3271f;opacity:.86;mix-blend-mode:multiply;transform:rotate(var(--rot))}
.pc-stamp-t{font-family:"IM Fell English SC",Georgia,serif;letter-spacing:1px}.pc-stamp-s{font-family:"IM Fell English SC",Georgia,serif;letter-spacing:1.2px}

/* Market Tip: a pencilled note on a Bourse call-slip */
.pc-tp{--pc-paper:#f0e5c8;--pc-ink:#5b3b20;filter:drop-shadow(0 .4cqw .2cqw rgba(0,0,0,.2)) drop-shadow(0 3cqw 4cqw rgba(0,0,0,.3))}
.pc-tp .pc-sheet{padding:6cqw 6cqw 3.4cqw;color:#3b3328;background:${NOISE(.13, .85)},repeating-linear-gradient(180deg,transparent 0 6.1cqw,rgba(42,63,107,.16) 6.1cqw 6.3cqw),linear-gradient(#f3e9cf,#e9dcbb)}
.tp-slip{display:flex;justify-content:space-between;font:2.4cqw/1 "IM Fell English SC",Georgia,serif;letter-spacing:.1em;color:#6b4a2b;padding-bottom:1cqw;border-bottom:.25cqw solid #6b4a2b}
.tp-tape{position:relative;margin:2.4cqw -10cqw 0;height:6.6cqw;transform:rotate(-2.6deg);background:linear-gradient(#faf4df,#efe5c6);box-shadow:0 .3cqw .6cqw rgba(0,0,0,.18);border-top:.15cqw solid rgba(107,74,43,.35);border-bottom:.15cqw solid rgba(107,74,43,.35);overflow:hidden;white-space:nowrap;font:4.6cqw/6.6cqw "VT323",ui-monospace,monospace;color:#2b2420;letter-spacing:.04em}
.tp-tape span{display:inline-block;padding-left:9cqw}
.tp-tape::before,.tp-tape::after{content:"";position:absolute;top:-1cqw;width:9cqw;height:8.6cqw;background:rgba(236,228,200,.55);box-shadow:0 0 0 .15cqw rgba(255,255,255,.25) inset;transform:rotate(6deg)}
.tp-tape::before{left:12cqw}.tp-tape::after{right:12cqw;transform:rotate(-5deg)}
.tp-oval{position:relative;width:84%;margin:3.4cqw auto .9cqw;aspect-ratio:240/130;border-radius:50%;overflow:hidden;color:var(--pc-ink);box-shadow:0 0 0 .45cqw var(--pc-ink),0 0 0 1.2cqw var(--pc-paper),0 0 0 1.42cqw var(--pc-ink)}
.tp-oval .pc-vig{--pc-art:#5b3b20;height:100%}
.tp-co{text-align:center;font:2.6cqw/1.2 "IM Fell English SC",Georgia,serif;letter-spacing:.12em;color:#6b4a2b;margin-top:1.6cqw}
.tp-text{display:flex;flex-direction:column;margin-top:.6cqw}
.tp-hand{margin:0;font:calc(7.8cqw * var(--fit,1))/.98 "Reenie Beanie","Bradley Hand",cursive;color:#3f3d3a;text-align:center;transform:rotate(-1.4deg);text-wrap:balance}
.tp-hand u{text-decoration-thickness:.35cqw;text-underline-offset:.6cqw}
.tp-blank{display:inline-block;min-width:9cqw;border-bottom:.35cqw solid currentColor;text-align:center}
.tp-src{margin:.6cqw 0 0;font:calc(5.2cqw * var(--fit,1))/1 "Reenie Beanie","Bradley Hand",cursive;color:#55514a;text-align:right;text-wrap:balance}
.tp-fx{margin-top:auto;padding:1.3cqw 1.8cqw;border:.25cqw dashed rgba(91,59,32,.7);font:calc(3.25cqw * var(--fit,1))/1.32 "Special Elite","Courier New",monospace;color:#2b2a26;background:rgba(255,250,235,.35)}
.tp-fx b{font-weight:400;font-family:"IM Fell English SC",Georgia,serif;letter-spacing:.06em;color:#6b4a2b}
.tp-foot{display:flex;justify-content:space-between;margin-top:1.4cqw;padding-top:1cqw;border-top:.2cqw solid #6b4a2b;font:2.25cqw/1 "IM Fell English SC",Georgia,serif;letter-spacing:.06em;color:#6b4a2b}

/* Backs */
.pc-back .pc-sheet{border-radius:1cqw}
.pc-backsvg{position:absolute;inset:0;width:100%;height:100%;display:block}
.pc-back-gz{--pc-paper:#e8e1c9;--pc-ink:#1f1d1a;filter:drop-shadow(0 .4cqw .2cqw rgba(0,0,0,.22)) drop-shadow(0 3cqw 4cqw rgba(0,0,0,.3))}
.pc-back-gz .pc-sheet{background:${NOISE(.16, .95)},linear-gradient(#ebe4cd,#e0d7ba)}
.pc-back-mm{--pc-paper:#f1ecdd;--pc-ink:#2f4f3a;color:#2f4f3a;filter:drop-shadow(0 .4cqw .2cqw rgba(0,0,0,.22)) drop-shadow(0 3cqw 4cqw rgba(0,0,0,.3))}
.pc-back-mm .pc-sheet{background:${NOISE(.1, .8)},linear-gradient(#f3eee0,#e8e1cc)}
.pc-back-crest{width:100%;height:100%;--pc-paper:#f1ecdd}
.pc-back-tp{--pc-paper:#dcc590;--pc-ink:#6b4a2b;filter:drop-shadow(0 .4cqw .2cqw rgba(0,0,0,.22)) drop-shadow(0 3cqw 4cqw rgba(0,0,0,.3))}
.pc-back-tp .pc-sheet{background:${NOISE(.15, .7)},linear-gradient(160deg,#e2cd9c,#d3b97f)}
.pc-back-tp .pc-pencil{font-family:"Reenie Beanie","Bradley Hand",cursive;fill:#4a4844;opacity:.85}
.pc-back-tp .pc-typed{font-family:"Special Elite","Courier New",monospace;fill:#2b2a26}
.pc-back-tp .pc-redstamp{color:#a3271f;opacity:.82;mix-blend-mode:multiply}

/* Flip */
.pc-flip{position:relative;width:100%;aspect-ratio:5/7;perspective:1500px;container-type:inline-size;cursor:pointer;-webkit-tap-highlight-color:transparent}
.pc-flip-lift{position:absolute;inset:0;transform-style:preserve-3d}
.pc-flip-in{position:absolute;inset:0;transform-style:preserve-3d;transition:transform .78s cubic-bezier(.65,0,.35,1)}
.pc-face{position:absolute;inset:0;-webkit-backface-visibility:hidden;backface-visibility:hidden;transition:visibility 0s linear .39s}
.pc-face--front{transform:rotateY(180deg);visibility:hidden}
.pc-flip.is-up .pc-flip-in{transform:rotateY(180deg)}
.pc-flip.is-up .pc-face--front{visibility:visible}.pc-flip.is-up .pc-face--back{visibility:hidden}
.pc-flip.is-turning .pc-flip-lift{animation:pc-lift .78s cubic-bezier(.3,.7,.3,1)}
@keyframes pc-lift{0%{transform:none}45%{transform:translateZ(14cqw) translateY(-3cqw)}100%{transform:none}}
@media (prefers-reduced-motion:reduce){
 .pc-flip-in{transition:none}.pc-flip.is-turning .pc-flip-lift{animation:none}
 .pc-flip .pc-face{transition:opacity .25s linear,visibility 0s linear .12s}
 .pc-flip .pc-face--front{transform:none;opacity:0}
 .pc-flip.is-up .pc-flip-in{transform:none}
 .pc-flip.is-up .pc-face--front{opacity:1}.pc-flip.is-up .pc-face--back{opacity:0}
}
`;
let styled = false;
function ensureStyles() {
  if (styled || typeof document === "undefined") return; styled = true;
  if (!document.getElementById("pc-styles")) { const st = document.createElement("style"); st.id = "pc-styles"; st.textContent = CSS; document.head.appendChild(st); }
  const have = [...document.querySelectorAll('link[href*="fonts.googleapis.com"]')].map(l => l.href).join(" ");
  if (!/UnifrakturMaguntia/.test(have)) {
    const l = document.createElement("link"); l.rel = "stylesheet"; l.id = "pc-fonts";
    l.href = "https://fonts.googleapis.com/css2?family=IM+Fell+English+SC&family=IM+Fell+English:ital@0;1&family=Libre+Caslon+Text:ital,wght@0,400;0,700;1,400&family=Special+Elite&family=VT323&family=Pinyon+Script&family=Reenie+Beanie&family=UnifrakturMaguntia&display=swap";
    document.head.appendChild(l);
  }
  if (document.fonts) {
    let t = 0; const later = () => { clearTimeout(t); t = setTimeout(() => fit(document), 30); };
    if (document.fonts.ready) document.fonts.ready.then(later);
    if (document.fonts.addEventListener) document.fonts.addEventListener("loadingdone", later);
  }
}

/* ---------------------------------------------------------------------
   7. PUBLIC API
   --------------------------------------------------------------------- */
function fitOne(el) {
  const h = el.clientHeight; if (!h) return;
  // binary search for the largest size that fits; cheap enough to rerun on every resize or font swap
  const max = +(el.dataset.fitMax || 1.18), min = .6, set = f => el.style.setProperty("--fit", f.toFixed(3));
  set(max); if (el.scrollHeight <= h + 1) { el.dataset.fitW = el.clientWidth; return; }
  let lo = min, hi = max;
  for (let i = 0; i < 9; i++) { const mid = (lo + hi) / 2; set(mid); if (el.scrollHeight <= h + 1) lo = mid; else hi = mid; }
  set(lo); el.dataset.fitW = el.clientWidth;
}
function fit(root) {
  const scope = root && root.querySelectorAll ? root : document;
  const els = [...scope.querySelectorAll(".pc-fit")]; if (scope.classList && scope.classList.contains("pc-fit")) els.push(scope);
  els.forEach(fitOne);
}
// Refit automatically: when any card changes size (shown, resized, re-laid out) and whenever a web font arrives.
let RO = null;
function watch(el) {
  if (typeof ResizeObserver === "undefined") return;
  // fitting is deferred a frame so the observer never sees its own size changes (no "loop" warnings)
  if (!RO) RO = new ResizeObserver(list => { const due = list.map(e => e.target).filter(t => t.isConnected && t.clientWidth && String(t.clientWidth) !== t.dataset.fitW); if (due.length) requestAnimationFrame(() => due.forEach(fitOne)); });
  const els = el.classList && el.classList.contains("pc-fit") ? [el] : [...el.querySelectorAll(".pc-fit")];
  els.forEach(f => RO.observe(f));
}
function build(html) { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; }
function frontHTML(id, opts = {}) {
  const c = BY[id]; if (!c) throw new Error("PorthavenCards: unknown card id " + id);
  const inner = c.deck === "gazette" ? frontGazette(c, opts) : c.deck === "memo" ? frontMemo(c, opts) : frontTip(c, opts);
  const cls = { gazette: "pc-gz", memo: "pc-mm", tip: "pc-tp" }[c.deck];
  const label = c.deck === "gazette" ? "Gazette: " + c.title : c.deck === "memo" ? "Ministry Memo: " + c.title : "Market Tip: " + fill(c.title, opts).replace(/<[^>]+>/g, "");
  return `<article class="pc-card ${cls}" data-card="${c.id}" data-deck="${c.deck}" aria-label="${esc(label)}">${inner}</article>`;
}
function backHTML(deck) {
  const P = "pcb" + (++UID) + "-", r = mulberry(hash(deck));
  const name = { gazette: "Gazette", memo: "Ministry Memo", tip: "Market Tip" }[deck];
  if (!name) throw new Error("PorthavenCards: unknown deck " + deck);
  const svg = deck === "gazette" ? backGazette(P, r) : deck === "memo" ? backMemo(P) : backTip(P, r);
  const cls = { gazette: "pc-back-gz", memo: "pc-back-mm", tip: "pc-back-tp" }[deck];
  return `<div class="pc-card pc-back ${cls}" data-deck="${deck}" aria-label="${name} card, face down"><div class="pc-sheet">${svg}</div></div>`;
}
function place(container, el) { if (container) { container.appendChild(el); watch(el); requestAnimationFrame(() => fit(el)); } return el; }
const API = {
  ids: LIST.map(c => c.id),
  decks: { gazette: LIST.filter(c => c.deck === "gazette").map(c => c.id), memo: LIST.filter(c => c.deck === "memo").map(c => c.id), tip: LIST.filter(c => c.deck === "tip").map(c => c.id) },
  cards: BY,
  tickers: TICKERS,
  get: id => BY[id] || null,
  vignette: (id, opts) => vignette(id, opts || {}),
  html: (id, opts) => frontHTML(id, opts || {}),
  backHtml: deck => backHTML(deck),
  css: CSS,
  render(container, id, opts) { ensureStyles(); return place(container, build(frontHTML(id, opts || {}))); },
  renderBack(container, deck) { ensureStyles(); return place(container, build(backHTML(deck))); },
  renderFlip(container, id, opts) {
    ensureStyles(); const c = BY[id]; if (!c) throw new Error("PorthavenCards: unknown card id " + id);
    const el = build(`<div class="pc-flip" data-card="${c.id}" data-deck="${c.deck}"><div class="pc-flip-lift"><div class="pc-flip-in"><div class="pc-face pc-face--back">${backHTML(c.deck)}</div><div class="pc-face pc-face--front" aria-hidden="true">${frontHTML(id, opts || {})}</div></div></div></div>`);
    return place(container, el);
  },
  flip(el, up) {
    if (!el || !el.classList) return false;
    const next = up == null ? !el.classList.contains("is-up") : !!up;
    if (next === el.classList.contains("is-up")) return next;
    el.classList.remove("is-turning"); void el.offsetWidth; el.classList.add("is-turning");
    clearTimeout(el._pcT); el._pcT = setTimeout(() => el.classList.remove("is-turning"), 820);
    el.classList.toggle("is-up", next);
    const f = el.querySelector(".pc-face--front"), b = el.querySelector(".pc-face--back");
    if (f) f.setAttribute("aria-hidden", next ? "false" : "true"); if (b) b.setAttribute("aria-hidden", next ? "true" : "false");
    if (next) requestAnimationFrame(() => fit(el));
    return next;
  },
  fit
};
if (typeof window !== "undefined") window.PorthavenCards = API;
if (typeof module !== "undefined" && module.exports) module.exports = API;
})();
