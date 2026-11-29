// @ts-nocheck
/* The council chamber in pixels (640×360, drawn at ×3), ported from docs/ui/council.html §2 nearly verbatim: the wall,
   the clock window, the engraved portraits, the benches, the Mayor's dais, the carpet, the gallery rail, the seated
   figures and their division cards. What changed: it draws into the canvas it is given, the seats come from the caller
   (the engine's councillors, placed in the mock-up's thirteen desk slots), and there is no sample sitting.

   createChamber(canvas, seats) → { seats, byId, draw(now), start(), stop() }
   seat: { id, x, row (0 back tier, 1 front tier, 2 the chair), mayor, look: {sex, hair, hc, skin, coat, cr, fh?, specs?, hat?},
           vote: null | "aye" | "nay" | "abs", raiseTo, gavel } */
const Kit = () => window.Kit || {};
export function createChamber(cv, seatList) {
const g = cv.getContext("2d");
const W = 640, H = 360;
const mk = () => { const c = document.createElement("canvas"); c.width = W; c.height = H; return c; };
const L0 = mk(), L1 = mk(), L2 = mk();
function hexToRgb(h){const n=parseInt(h.slice(1),16);return[n>>16,(n>>8)&255,n&255];}
function shade(hex,f){const[r,g2,b]=hexToRgb(hex);const c=v=>Math.max(0,Math.min(255,Math.round(v*f)));return"#"+((1<<24)|(c(r)<<16)|(c(g2)<<8)|c(b)).toString(16).slice(1);}
const P = (c, x, y, w, h, col) => { c.fillStyle = col; c.fillRect(Math.round(x), Math.round(y), w, h); };
const BAYER = [0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5].map(v => (v + .5) / 16);
function dither(c, x0, y0, x1, y1, fn, pal, mask) {
  const w = x1 - x0, h = y1 - y0, img = c.getImageData(x0, y0, w, h), d = img.data, cols = pal.map(hexToRgb);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const X = x0 + x, Y = y0 + y; if (mask && !mask(X, Y)) continue;
    let t = Math.max(0, Math.min(1, fn(X, Y))) * (cols.length - 1), i = Math.floor(t);
    if (t - i > BAYER[(Y & 3) * 4 + (X & 3)]) i++; i = Math.min(cols.length - 1, i);
    const o = (y * w + x) * 4, cc = cols[i]; d[o] = cc[0]; d[o + 1] = cc[1]; d[o + 2] = cc[2]; d[o + 3] = 255;
  }
  c.putImageData(img, x0, y0);
}
const R = (() => { let a = 7; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; })();

const WIN = {x: 320, y: 64, r: 44};
const WALL = ["#22180f","#2c2018","#3a2a1e","#4b3726","#5e4630","#73573b","#8a6a47","#a07e56","#b99566"];
const SKY = ["#1a2240","#25304e","#343e60","#4c4c70","#6e5a74","#946a70","#bb7c62","#d9955a","#eab06c"];
const DIAL = ["#b8742e","#cc8a3c","#dca456","#e8bc6e","#f1d18c","#f7e2aa","#fbefc8"];
const OAK = {lo:"#2e1f12", dk:"#45301c", md:"#5e4228", hi:"#7a5a3a", top:"#a07a4c", shine:"#c09a64"};
const LEATHER = {dk:"#1c3224", md:"#2c4a36", hi:"#3d6448", top:"#4f7a58"};
const BRASS = {dk:"#7a5c22", md:"#b08d3c", hi:"#e8cd83"};

const PRINT = ["#1c140e", "#4a3826", "#8c7552", "#d2bf95"];   /* an old print under varnish, dark to light */
function engravedInto(c, id, x0, y0, w, h) {
  const PP = window.PorthavenPortraits;
  if (!PP || !PP.ids.includes(id)) { dither(c, x0, y0, x0 + w, y0 + h, (X, Y) => .3 - Math.hypot(X - x0 - w / 2, Y - y0 - h / 2) / 60, PRINT); return; }
  const K4 = 8, big = document.createElement("canvas"); big.width = w * K4; big.height = h * K4;
  const gb = big.getContext("2d"); gb.fillStyle = "#e9dcbc"; gb.fillRect(0, 0, big.width, big.height);
  /* a bust: the head and shoulders fill the frame (portrait units 24…76 across), as a painted portrait would */
  const S = w * K4 * 100 / 52; gb.save(); gb.translate(-S * .24, -S * .2); PP.draw(gb, id, S, {ink: "#1a120b", paper: "#e9dcbc"}); gb.restore();
  /* halve step by step, so the engraved hatching averages into tone instead of aliasing into stripes */
  let src = big; for (let k = K4 / 2; k >= 1; k /= 2) { const nx = document.createElement("canvas"); nx.width = w * k; nx.height = h * k; const gn = nx.getContext("2d");
    gn.imageSmoothingEnabled = true; gn.imageSmoothingQuality = "high"; gn.drawImage(src, 0, 0, nx.width, nx.height); src = nx; }
  const gs = src.getContext("2d");
  const d = gs.getImageData(0, 0, w, h).data, lum = (X, Y) => { const o = ((Y - y0) * w + (X - x0)) * 4; return (d[o] * .3 + d[o + 1] * .59 + d[o + 2] * .11) / 255; };
  /* a touch of contrast, and the varnish darkens toward the frame */
  dither(c, x0, y0, x0 + w, y0 + h, (X, Y) => { const v = (lum(X, Y) - .5) * 1.25 + .5, e = Math.hypot((X - x0 - w / 2) / w, (Y - y0 - h * .42) / h); return v - Math.max(0, e - .3) * 1.4; }, PRINT);
}
function buildL0() {
  const c = L0.getContext("2d");
  // the wall: plaster lit from the clock window and the two sconces
  dither(c, 0, 0, W, 240, (x, y) => {
    const dw = Math.hypot(x - WIN.x, (y - WIN.y) * 1.25), s1 = Math.hypot(x - 209, y - 70), s2 = Math.hypot(x - 431, y - 70);
    return .2 + .62 * Math.exp(-dw * dw / (2 * 125 * 125)) + .22 * Math.exp(-s1 * s1 / 1500) + .22 * Math.exp(-s2 * s2 / 1500) - y / 900;
  }, WALL);
  // ceiling: coffered walnut, a cornice with dentils
  P(c, 0, 0, W, 13, "#1a120b");
  for (let x = 0; x < W; x += 32) { P(c, x + 2, 2, 28, 9, "#22180f"); P(c, x + 4, 4, 24, 5, "#2a1d13"); P(c, x + 4, 4, 24, 1, "#33251a"); }
  P(c, 0, 13, W, 2, OAK.md); for (let x = 0; x < W; x += 4) P(c, x, 15, 2, 2, "#9a7a52"); P(c, 0, 17, W, 1, "#2a1c10"); P(c, 0, 18, W, 1, "rgba(0,0,0,.35)");
  // pilasters
  [24, 114, 204, 426, 516, 606].forEach(x => {
    const near = Math.abs(x + 5 - WIN.x) < 130;
    const st = near ? "#9c8664" : "#7d6a4e", dk = shade(st, .78), hi = shade(st, 1.18);
    P(c, x, 22, 10, 78, st); P(c, x, 22, 1, 78, hi); P(c, x + 9, 22, 1, 78, dk);
    for (let k = 2; k < 9; k += 3) P(c, x + k, 27, 1, 68, dk);
    P(c, x - 2, 18, 14, 4, hi); P(c, x - 1, 22, 12, 2, st); P(c, x - 2, 96, 14, 4, st);
  });
  // side windows: dusk over the city
  [74, 566].forEach(cx => {
    const x0 = cx - 20, x1 = cx + 20, y0 = 40, y1 = 100;
    const inWin = (x, y) => x >= x0 && x < x1 && y >= y0 && y < y1 && (y >= 60 || Math.hypot(x + .5 - cx, y - 60) < 20);
    dither(c, x0 - 3, 37, x1 + 3, 103, () => 0, ["#2a1c10"], (x, y) => y >= 60 || Math.hypot(x + .5 - cx, y - 60) < 23);
    dither(c, x0, y0, x1, y1, (x, y) => (y - y0) / (y1 - y0) * 1.05, SKY, inWin);
    // the city beyond: roofs and a chimney or two, lamplit windows
    for (let x = x0; x < x1; x++) { const hh = 6 + Math.floor(Math.abs(Math.sin(x * .7 + cx)) * 6 + (x % 7 < 2 ? 4 : 0)); P(c, x, y1 - hh, 1, hh, "#1b1522"); }
    P(c, cx + 8, y1 - 20, 2, 8, "#1b1522");
    for (let k = 0; k < 7; k++) P(c, x0 + 2 + Math.floor(R() * 36), y1 - 3 - Math.floor(R() * 7), 1, 1, R() < .5 ? "#f2c46a" : "#d9955a");
    P(c, cx, y0 - 2, 1, y1 - y0 + 2, "#2a1c10"); P(c, x0, 72, 40, 1, "#2a1c10"); P(c, x0, 86, 40, 1, "#2a1c10");
    P(c, x0 - 4, y1, 48, 3, "#8f7b5c"); P(c, x0 - 4, y1, 48, 1, "#b8a078");
  });
  // two engraved portraits in gilt frames (docs/art/portraits.js): a past Mayor in the robe and chain, and the longest-serving alderman.
  // Each is engraved at four times the frame's size, then brought down to the chamber's pixels and dithered into a five-tone print.
  [[164, "mayor"], [476, "councillor-machine"]].forEach(([cx, id]) => {
    const x = cx - 18, y = 46;
    P(c, x, y, 36, 46, BRASS.dk); P(c, x + 1, y + 1, 34, 44, BRASS.md); P(c, x + 1, y + 1, 34, 1, BRASS.hi); P(c, x + 1, y + 1, 1, 44, BRASS.hi);
    P(c, x + 3, y + 3, 30, 40, "#16120e");
    engravedInto(c, id, x + 4, y + 4, 28, 38);
    P(c, cx - 6, y + 48, 12, 3, BRASS.md); P(c, cx - 6, y + 48, 12, 1, BRASS.hi);
  });
  // sconce brackets (the flames are live)
  [209, 431].forEach(x => { P(c, x - 1, 74, 3, 6, BRASS.dk); P(c, x - 3, 79, 7, 2, BRASS.md); P(c, x - 3, 64, 7, 1, BRASS.dk); });
  // the clock window: the tower's dial, seen from inside, backlit by the dusk
  const {x: wx, y: wy, r} = WIN;
  dither(c, wx - r - 9, wy - r - 9, wx + r + 9, wy + r + 9, (x, y) => {
    const d = Math.hypot(x + .5 - wx, y + .5 - wy); const a = Math.atan2(y - wy, x - wx);
    const block = (Math.floor((a + Math.PI) / (Math.PI / 12)) & 1) ? .62 : .82; return d < r + 3 ? .2 : d < r + 8 ? block : .0;
  }, ["#000000", "#5e4a34", "#8f7b5c", "#b8a078", "#cdb98e"], (x, y) => Math.hypot(x + .5 - wx, y + .5 - wy) < r + 8);
  dither(c, wx - r, wy - r, wx + r, wy + r, (x, y) => {
    const d = Math.hypot(x + .5 - wx, y + .5 - wy) / r; return 1 - d * d * .72 - Math.max(0, (wy - y) / r) * .12;
  }, DIAL, (x, y) => Math.hypot(x + .5 - wx, y + .5 - wy) < r);
  const ring = (rr, col) => { for (let a = 0; a < Math.PI * 2; a += .5 / rr) P(c, wx + Math.cos(a) * rr - .5, wy + Math.sin(a) * rr - .5, 1, 1, col); };
  ring(r - .5, "#3a2a1e"); ring(r - 1.5, "#4b3726"); ring(30, "#6b4a2b"); ring(9, "#6b4a2b");
  for (let k = 0; k < 12; k++) { const a = k * Math.PI / 6; for (let s = 10; s < r - 1; s++) P(c, wx + Math.cos(a) * s - .5, wy + Math.sin(a) * s - .5, 1, 1, "#7a5a3a"); }
  for (let k = 0; k < 60; k++) { const a = k * Math.PI / 30, big = k % 5 === 0, r0 = big ? 33 : 36;
    for (let s = r0; s < 40; s++) P(c, wx + Math.cos(a) * s - .5, wy + Math.sin(a) * s - .5, big && k % 15 === 0 ? 2 : 1, 1, big ? "#2a1c10" : "#6b4a2b"); }
  // the keystone, and the canopy behind the chair
  P(c, wx - 5, wy - r - 10, 10, 8, "#cdb98e"); P(c, wx - 4, wy - r - 9, 8, 1, "#e2d0a4"); P(c, wx - 5, wy - r - 3, 10, 1, "#8f7b5c");
  P(c, 282, 108, 76, 44, OAK.dk); P(c, 284, 110, 72, 40, OAK.md); P(c, 286, 112, 68, 36, OAK.dk); P(c, 282, 108, 76, 1, BRASS.md);
  // wainscot
  P(c, 0, 100, W, 140, OAK.dk); P(c, 0, 98, W, 3, OAK.hi); P(c, 0, 98, W, 1, OAK.top); P(c, 0, 101, W, 1, OAK.lo);
  for (let x = 4; x < W; x += 40) { P(c, x, 106, 34, 120, OAK.md); P(c, x + 2, 108, 30, 116, OAK.dk); P(c, x + 2, 108, 30, 1, OAK.lo); }
  // the Mayor's chair: oxblood leather, brass studs, a gilt crest against the dial
  P(c, 300, 104, 40, 48, "#2a1608"); P(c, 303, 108, 34, 44, "#6b2a22"); P(c, 305, 110, 30, 40, "#7e3428"); P(c, 305, 110, 2, 40, "#94402f");
  for (let y = 109; y < 150; y += 3) { P(c, 303, y, 1, 1, BRASS.hi); P(c, 336, y, 1, 1, BRASS.hi); }
  for (let x = 304; x < 337; x += 3) P(c, x, 107, 1, 1, BRASS.hi);
  P(c, 306, 98, 28, 6, BRASS.md); P(c, 306, 98, 28, 1, BRASS.hi); P(c, 306, 103, 28, 1, BRASS.dk);
  [[309, 94, 3], [318, 91, 4], [328, 94, 3]].forEach(([x, y, h]) => { P(c, x, y, 3, h + 1, BRASS.md); P(c, x, y, 3, 1, BRASS.hi); });
  P(c, 319, 99, 2, 3, "#a3271f");
  // the back benches: bottle-green leather, buttoned
  [[30, 196], [416, 196]].forEach(([x, w]) => {
    P(c, x, 104, w, 44, LEATHER.md); P(c, x, 102, w, 3, LEATHER.top); P(c, x, 105, w, 1, LEATHER.hi);
    for (let y = 110; y < 146; y += 7) for (let k = x + ((y / 7) & 1 ? 4 : 8); k < x + w - 2; k += 8) { P(c, k, y, 1, 1, LEATHER.dk); P(c, k - 2, y + 3, 1, 1, LEATHER.dk); }
    P(c, x - 3, 100, 4, 48, OAK.md); P(c, x + w - 1, 100, 4, 48, OAK.md); P(c, x - 3, 100, 4, 1, OAK.top); P(c, x + w - 1, 100, 4, 1, OAK.top);
  });
}
function desk(c, x, y, w, h) {
  P(c, x, y - 2, w, 3, OAK.top); P(c, x, y - 2, w, 1, OAK.shine); P(c, x, y + 1, w, 1, OAK.lo);
  P(c, x, y + 2, w, h - 2, OAK.md); P(c, x, y + h - 1, w, 1, OAK.lo);
  const n = Math.round(w / 34); const pw = (w - 6) / n;
  for (let i = 0; i < n; i++) { const px = Math.round(x + 3 + i * pw); P(c, px + 1, y + 5, Math.round(pw) - 3, h - 9, OAK.dk); P(c, px + 1, y + 5, Math.round(pw) - 3, 1, OAK.lo); P(c, px + 1, y + h - 5, Math.round(pw) - 3, 1, OAK.hi); }
  P(c, x, y + 2, 1, h - 2, OAK.hi); P(c, x + w - 1, y + 2, 1, h - 2, OAK.lo);
}
function buildL1() {
  const c = L1.getContext("2d");
  desk(c, 26, 146, 200, 22); desk(c, 414, 146, 200, 22);
  P(c, 22, 168, 208, 10, "#21170e"); P(c, 410, 168, 208, 10, "#21170e");
  // the front benches
  [[10, 202], [428, 202]].forEach(([x, w]) => {
    P(c, x, 172, w, 40, LEATHER.md); P(c, x, 170, w, 3, LEATHER.top); P(c, x, 173, w, 1, LEATHER.hi);
    for (let y = 178; y < 208; y += 7) for (let k = x + ((y / 7) & 1 ? 4 : 8); k < x + w - 2; k += 8) { P(c, k, y, 1, 1, LEATHER.dk); P(c, k - 2, y + 3, 1, 1, LEATHER.dk); }
    P(c, x - 3, 168, 4, 44, OAK.md); P(c, x + w - 1, 168, 4, 44, OAK.md);
  });
  // the Mayor's desk and the dais
  desk(c, 254, 146, 132, 26);
  P(c, 266, 141, 16, 4, "#efe6cf"); P(c, 268, 140, 14, 1, "#e4d7b6"); P(c, 292, 141, 4, 3, "#1a1410"); P(c, 293, 140, 2, 1, "#4a3a2a");
  P(c, 343, 142, 10, 3, "#3a2414"); P(c, 343, 142, 10, 1, "#5e3a20");          // the sounding block
  P(c, 234, 172, 172, 60, OAK.md); P(c, 234, 172, 172, 1, OAK.top); P(c, 234, 173, 172, 1, OAK.lo);
  [[238, 52], [294, 52], [350, 52]].forEach(([x, w]) => { P(c, x, 178, w, 48, OAK.dk); P(c, x, 178, w, 1, OAK.lo); P(c, x, 225, w, 1, OAK.hi); });
  // the arms of Porthaven: a ship on a blue field, a gilt shield
  const sx = 320, sy = 179;
  for (let y = 0; y < 26; y++) { const half = y < 16 ? 11 : Math.round(11 - (y - 16) * 1.1); P(c, sx - half - 1, sy + y, half * 2 + 2, 1, BRASS.md); if (half > 1) P(c, sx - half + 1, sy + y + (y ? 0 : 1), half * 2 - 2, 1, y < 13 ? "#2a3f6b" : "#24365c"); }
  P(c, sx - 12, sy - 1, 24, 2, BRASS.hi);
  P(c, sx - 7, sy + 15, 14, 3, "#5e3a20"); P(c, sx - 6, sy + 18, 12, 1, "#3a2414"); P(c, sx, sy + 3, 1, 12, "#e9e1cc");
  P(c, sx - 6, sy + 5, 5, 8, "#efe6cf"); P(c, sx + 2, sy + 6, 4, 7, "#efe6cf"); P(c, sx - 8, sy + 20, 16, 1, "#8aa0c4");
  // steps
  P(c, 226, 232, 188, 4, OAK.hi); P(c, 226, 232, 188, 1, OAK.top); P(c, 216, 236, 208, 4, OAK.md); P(c, 216, 236, 208, 1, OAK.hi);
}
function buildL2() {
  const c = L2.getContext("2d");
  desk(c, 6, 210, 210, 22); desk(c, 424, 210, 210, 22);
  P(c, 2, 232, 218, 8, "#21170e"); P(c, 420, 232, 218, 8, "#21170e");
  // the carpet: oxblood, a gilt border, pooled light below the window
  dither(c, 0, 240, W, H, (x, y) => .25 + .5 * Math.exp(-((x - 300) ** 2) / (2 * 120 * 120) - ((y - 262) ** 2) / (2 * 50 * 50)) - (y - 240) / 500,
    ["#1e0d0a", "#2c1410", "#3c1c16", "#4e251c", "#623022", "#7a3c2a"]);
  for (let y = 250; y < H; y += 12) for (let x = ((y / 12) & 1) * 12; x < W; x += 24) { P(c, x + 11, y, 2, 1, "rgba(201,165,74,.35)"); P(c, x + 10, y + 1, 4, 1, "rgba(201,165,74,.22)"); P(c, x + 11, y + 2, 2, 1, "rgba(201,165,74,.35)"); }
  P(c, 0, 240, W, 1, "#120806"); P(c, 0, 244, W, 2, "#7a5c22"); P(c, 0, 244, W, 1, "#9a7a2c");
  // the gallery rail (we are watching from the public gallery)
  P(c, 0, 344, W, 3, BRASS.md); P(c, 0, 344, W, 1, BRASS.hi); P(c, 0, 347, W, 1, BRASS.dk);
  P(c, 0, 348, W, 12, "#1a120b"); for (let x = 3; x < W; x += 10) { P(c, x, 348, 3, 12, "#2e2118"); P(c, x, 348, 1, 12, "#3a2a1e"); }
}

/* the figures: seated, from the front, each a little different */
const GLYPH = {A:["010","101","111","101","101"], Y:["101","101","010","010","010"], E:["111","100","110","100","111"], N:["1001","1101","1101","1011","1001"], O:["111","101","101","101","111"]};
function word(c, s, x, y, col) { let cx = x; for (const ch of s) { const gl = GLYPH[ch]; gl.forEach((row, j) => [...row].forEach((b, i) => { if (b === "1") P(c, cx + i, y + j, 1, 1, col); })); cx += gl[0].length + 1; } }
function figure(c, s, now) {
  const {x: cx, look: L} = s, hy = s.hy + (s.bob || 0), skin = L.skin, sd = shade(skin, .82), coat = L.coat, cd = shade(coat, .7), ch = shade(coat, 1.3), hair = L.hc;
  const Lx = cx - 4, deskY = s.deskY;
  // shoulders and coat
  if (s.mayor) {
    P(c, cx - 9, hy + 11, 18, deskY - hy - 10, coat); P(c, cx - 9, hy + 11, 1, deskY - hy - 10, ch); P(c, cx + 7, hy + 11, 2, deskY - hy - 10, cd);
    P(c, cx - 9, hy + 9, 18, 4, "#f4f0e6"); for (let k = 0; k < 5; k++) P(c, cx - 8 + k * 4, hy + 10 + (k & 1), 1, 1, "#1a1410");
    for (let k = -6; k <= 6; k++) { const yy = hy + 13 + Math.round((36 - k * k) / 6); if (k % 2 === 0) P(c, cx + k, yy, 1, 1, BRASS.hi); else P(c, cx + k, yy, 1, 1, BRASS.md); }
    P(c, cx - 1, hy + 19, 3, 3, BRASS.md); P(c, cx, hy + 20, 1, 1, "#a3271f");
  } else {
    P(c, cx - 6, hy + 10, 12, 1, coat); P(c, cx - 8, hy + 11, 16, deskY - hy - 10, coat);
    P(c, cx - 8, hy + 11, 1, deskY - hy - 10, ch); P(c, cx + 6, hy + 11, 2, deskY - hy - 10, cd);
    if (L.sex === "m") { P(c, cx - 2, hy + 10, 4, 8, "#efe8d6"); P(c, cx - 4, hy + 10, 2, 6, ch); P(c, cx + 2, hy + 10, 2, 6, ch); P(c, cx - 1, hy + 10, 2, 3, L.cr); P(c, cx - 1, hy + 15, 1, 1, cd); P(c, cx - 1, hy + 18, 1, 1, cd); }
    else { P(c, cx - 4, hy + 9, 8, 2, L.cr); P(c, cx - 3, hy + 11, 6, 1, shade(L.cr, .85)); P(c, cx - 1, hy + 11, 2, 2, BRASS.md); }
  }
  // the head
  P(c, Lx + 1, hy, 6, 1, skin); P(c, Lx, hy + 1, 8, 7, skin); P(c, Lx + 1, hy + 8, 6, 1, skin); P(c, Lx + 7, hy + 2, 1, 6, sd); P(c, Lx + 2, hy + 9, 4, 1, sd);
  const H2 = L.hair;
  if (H2 === "bald") { P(c, Lx, hy + 2, 1, 4, hair); P(c, Lx + 7, hy + 2, 1, 4, hair); P(c, Lx + 2, hy + 1, 2, 1, shade(skin, 1.12)); }
  else if (H2 === "slick") { P(c, Lx, hy - 1, 8, 2, hair); P(c, Lx + 1, hy - 2, 6, 1, hair); P(c, Lx, hy + 1, 3, 1, hair); P(c, Lx, hy + 2, 1, 3, hair); P(c, Lx + 7, hy + 1, 1, 3, hair); P(c, Lx + 4, hy - 1, 2, 1, shade(hair, 1.8)); }
  else if (H2 === "short") { P(c, Lx, hy - 1, 8, 3, hair); P(c, Lx + 1, hy - 2, 6, 1, hair); P(c, Lx, hy + 2, 1, 3, hair); P(c, Lx + 7, hy + 2, 1, 2, hair); P(c, Lx + 2, hy - 1, 3, 1, shade(hair, 1.25)); }
  else if (H2 === "bun") { P(c, Lx, hy - 1, 8, 3, hair); P(c, Lx + 2, hy - 4, 4, 3, hair); P(c, Lx + 3, hy - 4, 2, 1, shade(hair, 1.2)); P(c, Lx - 1, hy + 1, 2, 5, hair); P(c, Lx + 7, hy + 1, 2, 5, hair); P(c, Lx + 3, hy + 2, 2, 0, hair); }
  else if (H2 === "down") { P(c, Lx, hy - 1, 8, 3, hair); P(c, Lx - 1, hy + 1, 2, 9, hair); P(c, Lx + 7, hy + 1, 2, 9, hair); P(c, Lx + 1, hy - 2, 6, 1, hair); }
  else if (H2 === "cap") { P(c, Lx - 1, hy - 2, 10, 4, L.hat); P(c, Lx - 2, hy + 1, 2, 6, L.hat); P(c, Lx + 8, hy + 1, 2, 6, L.hat); P(c, Lx, hy + 2, 8, 1, hair); P(c, Lx - 1, hy - 2, 10, 1, shade(L.hat, .86)); }
  else if (H2 === "hat") { P(c, Lx - 1, hy + 1, 2, 6, hair); P(c, Lx + 7, hy + 1, 2, 6, hair); P(c, Lx - 3, hy - 1, 14, 2, L.hat); P(c, Lx, hy - 5, 8, 4, L.hat); P(c, Lx, hy - 2, 8, 1, "#a3271f"); P(c, Lx + 6, hy - 8, 2, 4, "#efe6cf"); P(c, Lx + 7, hy - 9, 2, 2, "#efe6cf"); }
  const blink = now < s.blinkUntil, eye = "#2a1c10";
  P(c, Lx + 2, hy + 4, 1, 1, blink ? sd : eye); P(c, Lx + 5, hy + 4, 1, 1, blink ? sd : eye);
  if (L.specs) { P(c, Lx + 1, hy + 3, 3, 1, "#c9cfd0"); P(c, Lx + 4, hy + 3, 3, 1, "#c9cfd0"); }
  const fh = L.fh, fc = shade(hair, .9);
  if (fh === "walrus") { P(c, Lx + 1, hy + 6, 6, 1, fc); P(c, Lx + 1, hy + 7, 1, 1, fc); P(c, Lx + 6, hy + 7, 1, 1, fc); }
  else if (fh === "pencil") { P(c, Lx + 2, hy + 6, 4, 1, fc); }
  else if (fh === "beard") { P(c, Lx + 2, hy + 6, 4, 1, fc); P(c, Lx, hy + 5, 1, 3, fc); P(c, Lx + 7, hy + 5, 1, 3, fc); P(c, Lx + 1, hy + 7, 6, 2, fc); P(c, Lx + 2, hy + 9, 4, 1, fc); }
  else if (fh === "chops") { P(c, Lx, hy + 3, 1, 5, fc); P(c, Lx + 7, hy + 3, 1, 5, fc); P(c, Lx + 1, hy + 6, 1, 2, fc); P(c, Lx + 6, hy + 6, 1, 2, fc); P(c, Lx + 3, hy + 6, 2, 1, "#9a5a4a"); }
  else P(c, Lx + 3, hy + 6, 2, 1, "#a8665a");
  // arms: on the desk, folded (abstains), or one raised with a division card
  const v = s.vote, up = s.raise || 0;
  const handL = () => { P(c, cx - 9, deskY - 4, 4, 3, cd); P(c, cx - 7, deskY - 2, 3, 2, skin); };
  if (s.gavel) {                                          // the Mayor raises the gavel (s.gavel: 1 up, 0 down)
    handL();
    if (s.gavel > .5) { P(c, cx + 8, hy + 4, 3, 9, coat); P(c, cx + 8, hy + 2, 3, 2, skin); P(c, cx + 9, hy - 3, 1, 5, "#5e3a20"); P(c, cx + 6, hy - 6, 7, 4, "#4a2c16"); P(c, cx + 6, hy - 6, 7, 1, "#6e4424"); }
    else { P(c, cx + 7, deskY - 6, 7, 3, coat); P(c, cx + 13, deskY - 5, 2, 2, skin); P(c, cx + 14, deskY - 9, 6, 4, "#4a2c16"); P(c, cx + 14, deskY - 9, 6, 1, "#6e4424"); }
  } else if (v === "abs" && up > 0) {
    P(c, cx - 7, hy + 17, 14, 3, cd); P(c, cx - 7, hy + 17, 14, 1, coat); P(c, cx - 8, hy + 17, 2, 2, skin); P(c, cx + 6, hy + 18, 2, 2, skin);
  } else if ((v === "aye" || v === "nay") && up > 0) {
    handL();
    const lift = Math.round((1 - up) * 10), ax = cx + 7;
    P(c, ax, hy + 3 + lift, 3, Math.max(2, 9 - lift), coat); P(c, ax, hy + 3 + lift, 1, Math.max(2, 9 - lift), ch);
    P(c, ax, hy + 1 + lift, 3, 2, skin); P(c, ax + 1, hy - 3 + lift, 1, 4, "#5a3a20");
    const col = v === "aye" ? "#3f7a4a" : "#a3271f", bx = ax - 6, by = hy - 13 + lift;
    P(c, bx - 1, by - 1, 17, 11, "#1a1410"); P(c, bx, by, 15, 9, col); P(c, bx, by, 15, 1, shade(col, 1.35)); P(c, bx, by + 8, 15, 1, shade(col, .75));
    word(c, v === "aye" ? "AYE" : "NO", v === "aye" ? bx + 2 : bx + 4, by + 2, "#f4ecd4");
  } else {
    handL(); P(c, cx + 5, deskY - 4, 4, 3, cd); P(c, cx + 4, deskY - 2, 3, 2, skin);
  }
}

const ROWY = [{hy: 116, deskY: 146}, {hy: 180, deskY: 210}, {hy: 118, deskY: 146}];
const seats = seatList.map(c => ({...c, ...ROWY[c.row], vote: null, raise: 0, blinkUntil: 0, nextBlink: performance.now() + 800 + Math.random() * 5000, bob: 0, gavel: 0}));
const seatById = Object.fromEntries(seats.map(s => [s.id, s]));
const motes = Array.from({length: 22}, () => ({x: 230 + Math.random() * 150, y: 110 + Math.random() * 150, v: .02 + Math.random() * .04, ph: Math.random() * 6}));
let clockMin = 18 * 60 + 41;
const T0 = performance.now();
function hand(c, ang, len, wdt, col) {      // seen from behind, so the hands run anticlockwise
  const a = -ang - Math.PI / 2;
  for (let s = -3; s < len; s += .5) { const x = WIN.x + Math.cos(a) * s, y = WIN.y + Math.sin(a) * s; P(c, x - wdt / 2, y - wdt / 2, wdt, wdt, col); }
}
function draw(now) {
  g.drawImage(L0, 0, 0);
  // the dial's hands, and the sconce flames
  const mins = clockMin + (Kit().reduced ? 0 : (now - T0) / 4000);
  hand(g, (mins % 720) / 720 * Math.PI * 2, 21, 2, "#2a1c10"); hand(g, (mins % 60) / 60 * Math.PI * 2, 32, 1, "#2a1c10");
  P(g, WIN.x - 1, WIN.y - 1, 3, 3, BRASS.md);
  [209, 431].forEach((x, i) => { const f = Kit().reduced ? 0 : Math.round(Math.sin(now / 90 + i * 2) + Math.sin(now / 37 + i)) ;
    P(g, x - 2, 65, 5, 8, "#f6dc9a"); P(g, x - 1, 66, 3, 6, "#fff1c4"); P(g, x, 67 + (f > 0 ? 1 : 0), 1, 3, "#e8902c"); P(g, x - 3, 64, 7, 1, BRASS.dk); });
  seats.filter(s => s.row !== 1).forEach(s => figure(g, s, now));
  g.drawImage(L1, 0, 0);
  seats.filter(s => s.row === 1).forEach(s => figure(g, s, now));
  g.drawImage(L2, 0, 0);
  // the evening light, falling from the dial onto the floor of the house
  g.save(); g.globalAlpha = .07; g.fillStyle = "#ffd690";
  [[300, 92, 316, 100, 300, 300, 258, 300], [322, 98, 336, 104, 346, 300, 312, 300]].forEach(p => { g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(p[2], p[3]); g.lineTo(p[4], p[5]); g.lineTo(p[6], p[7]); g.closePath(); g.fill(); });
  g.restore();
  if (!Kit().reduced) motes.forEach(m => { const t = now / 1000; const y = (m.y + t * m.v * 60) % 190 + 110, x = m.x + Math.sin(t * .6 + m.ph) * 6 - (y - 110) * .12;
    g.globalAlpha = .35 + .3 * Math.sin(t * 1.3 + m.ph); P(g, x, y, 1, 1, "#fff0c8"); g.globalAlpha = 1; });
}
let lastDraw = 0, lastTick = 0;
let raf = 0, tm = 0, running = false;
// The picture changes at 15 fps (2 fps in calm motion), so the page is only asked for a frame when a drawing is due:
// a timer waits out the gap, then one animation frame draws (a hidden page gets no frames, so the loop rests by itself).
const gap = () => (Kit().reduced ? 500 : 66);
function loop(now) {
  raf = 0;
  if (!running) return;
  // a hand goes up at the pace it did with a frame every 1/60 s (+.25 a frame), whatever the frame rate
  const step = .25 * Math.min(250, lastTick ? now - lastTick : 16.7) / (1000 / 60); lastTick = now;
  seats.forEach(s => { if (now > s.nextBlink) { s.blinkUntil = now + 130; s.nextBlink = now + 2400 + Math.random() * 5200; }
    if (s.raiseTo != null && s.raise !== s.raiseTo) { s.raise = Math.min(s.raiseTo, s.raise + step); } });
  if (now - lastDraw >= gap() - 4) { lastDraw = now; draw(now); }
  schedule();
}
function schedule() {
  if (!running || raf || tm) return;
  tm = setTimeout(() => { tm = 0; if (running) raf = requestAnimationFrame(loop); }, Math.max(0, gap() - 4 - (performance.now() - lastDraw)));
}
buildL0(); buildL1(); buildL2();
return {
  seats, byId: seatById,
  setClock(m) { clockMin = m; },
  draw: () => draw(performance.now()),
  start() { if (running) return; running = true; lastTick = 0; raf = requestAnimationFrame(loop); },
  stop() { running = false; cancelAnimationFrame(raf); clearTimeout(tm); raf = tm = 0; }
};
}
