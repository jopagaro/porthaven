// @ts-nocheck
/* The Book's binding: the leather, the chapter tabs, the spread, the page turn, the Back plate and the press cycle on
   document controls. Ported from the BOOK BINDING block the five docs/ui/book-*.html sheets share (window.BB), nearly
   verbatim. What changed: it builds inside the element it is given instead of the page's #book, it opens through the
   game's panel desk (ctx.desk) instead of mounting its own, its ids carry a bk prefix, and the sample data, the calm HUD
   and the other chapters' sample summaries are gone (the pages are the screen's, made from the engine's view). */
const LL = () => window.LL, K = () => window.Kit || {};
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
export const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const later = (fn, ms) => setTimeout(fn, ms);

/* ---------- the §2.3 press cycle on document controls: sound on press-down, commit (ll-commit) on release inside ---------- */
const OWN = ".ll-chapters *, .ll-regkeys *, .ll-pushbank *, .ll-ballots *, .ll-rotary *, .ll-ribbon *, .ll-sec, .ll-ibtn, .ll-door, .ll-chip__slip, .ll-arrowplate, .ll-link, .ll-hlever, .ll-tumbler, .ll-ballot, .ll-stamper, .bb-hold, .ll-chit__btn, [role=radio], [data-own-press]";
export function press(root) {
  $$("button, a.bb-go, [data-press]", root).forEach(el => {
    if (el._llp || el._ll2 || el.matches(OWN)) return;
    const s = el.dataset.press || el.dataset.sound;
    const snd = s === "none" ? null : s || (el.classList.contains("ll-btn") ? (el.classList.contains("ll-btn--secondary") ? "click" : "clunk") : el.classList.contains("ll-back") || el.classList.contains("ll-close") ? "click" : "paper");
    LL().press(el, {sound: snd, onCommit: () => el.dispatchEvent(new CustomEvent("ll-commit", {bubbles: true, detail: {via: "press"}})),
      onRefuse: () => el.dispatchEvent(new CustomEvent("ll-refuse", {bubbles: true}))});
  });
}
/* a static impression on a document: <span class="bb-imp" data-imp="MORTGAGED" data-imp-size="140" data-imp-tilt="-7" data-imp-color="red"> */
export function imp(h, slam) {
  h.querySelectorAll(".ll-impress").forEach(x => x.remove());
  return LL().cards.impress(h, {text: h.dataset.imp, sub: h.dataset.impSub, color: h.dataset.impColor || "red", shape: h.dataset.impShape || "rect", size: +h.dataset.impSize || undefined,
    tilt: h.dataset.impTilt != null ? +h.dataset.impTilt : -6, opacity: .86, slam: !!slam, sound: !!slam});
}
export function hydrate(root) { LL().hydrate(root); press(root); $$("[data-imp]", root).forEach(h => { if (!h.querySelector(".ll-impress")) imp(h); }); return root; }

/* ---------- the Back plate (a detail page's way up; Esc, right-click and ⌫ do the same) ---------- */
export const back = (id, label = "Back") => `<button class="ll-back" type="button" id="${id}" data-go="summary" aria-label="Back to the summary" data-tip="Back to the summary" data-tip-d="Esc, right-click or ⌫ does the same.">` +
  `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H6M11 6.5L5.5 12l5.5 5.5"/></svg>${esc(label)}<span class="ll-keycap ll-keycap--inset">⌫</span></button>`;

/* ---------- the Book: leather binding, chapter tabs on the top edge, the page turn ---------- */
const X = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke-linecap="round"><g stroke="rgba(255,238,185,.6)" stroke-width="2.6" transform="translate(0,1)"><path d="M6 6l12 12M18 6L6 18"/></g><g stroke="#2a1c0a" stroke-width="2.6"><path d="M6 6l12 12M18 6L6 18"/></g></svg>`;
/* o: {chapters: [{id, rn, name, sub}], chapter, desk, opener(), onTab(ch, d), onClose(reason) → false to stay, onClosed(reason)} */
export function makeBook(book, o) {
  book.className = "ll-book"; book.setAttribute("data-ll-panel", ""); book.setAttribute("role", "dialog"); book.setAttribute("aria-label", "The Book");
  book.hidden = true;
  book.innerHTML = `<span class="ll-cast" aria-hidden="true"></span><span class="ll-book__corner tl"></span><span class="ll-book__corner bl"></span>
    <div class="ll-chapters" id="bkChapters">${o.chapters.map(c => `<button class="ll-chapter" id="bktab-${c.id}" data-chapter="${c.id}" data-rn="${c.rn}" data-sub="${esc(c.sub)}" aria-controls="bkSpread"${c.id === o.chapter ? ' aria-selected="true"' : ""}>${esc(c.name)}</button>`).join("")}</div>
    <div class="ll-book__spread ll-spread" id="bkSpread" role="tabpanel" data-surface="paper" aria-labelledby="bktab-${o.chapter}">
      <section class="pg pg--l ll-spread__page ll-spread__page--l" id="bkPgL"></section>
      <section class="pg pg--r ll-spread__page ll-spread__page--r" id="bkPgR"></section></div>
    <span class="ll-book__ribbon" aria-hidden="true"></span>
    <button class="ll-close" type="button" id="bkClose" aria-label="Close the Book (Esc)" data-tip="Close the Book" data-tip-d="Esc or right-click. On a detail page, the first press goes back to the summary.">${X}</button>`;
  const spread = book.querySelector("#bkSpread");
  const ids = o.chapters.map(c => c.id);
  const tabs = LL().nav.chapters(book.querySelector("#bkChapters"), {turns: true, label: "Chapters of the Book", onSelect: (t, i, d) => { spread.hidden = false; spread.setAttribute("aria-labelledby", t.id); o.onTab && o.onTab(ids[i], d); }});
  /* every chapter tab controls the one spread, so the kit's tablist marks it hidden for each tab not selected (the CSS
     still shows it): the spread is always the shown panel */
  spread.hidden = false;
  const desk = o.desk;
  let lastClose = "";
  const api = {
    el: book, tabs, spread,
    pgL: book.querySelector("#bkPgL"), pgR: book.querySelector("#bkPgR"),
    isOpen: () => !!desk && desk.isOpen(book),
    open(p = {}) {
      if (!desk || desk.isOpen(book)) return;
      const ae = document.activeElement;
      desk.open(book, {kind: "book", label: "The Book", instant: p.instant, opener: p.opener || (ae && ae !== document.body && !book.contains(ae) ? ae : (o.opener && o.opener()) || null),
        focus: p.focus || `#bktab-${ids[tabs.index]}`, onClose: reason => { lastClose = reason; return o.onClose ? o.onClose(reason) : true; }});
    },
    close(reason = "code") { return !!desk && desk.close(book, {reason}); },
    select(ch) { const i = ids.indexOf(ch); if (i >= 0 && tabs.index !== i) tabs.select(i, "nav", {silent: true, quiet: true}); spread.hidden = false; spread.setAttribute("aria-labelledby", "bktab-" + ch); },
    get chapter() { return ids[tabs.index]; },
    sub(ch, text) { let t = book.querySelector("#bktab-" + ch + " .ll-chapter__sub");
      if (!t) { const tx = book.querySelector("#bktab-" + ch + " .ll-chapter__txt"); if (!tx) return; t = document.createElement("span"); t.className = "ll-chapter__sub"; tx.appendChild(t); }
      if (t.textContent !== text) t.textContent = text; },
    unread(ch, n) { tabs.unread(ids.indexOf(ch), n); },
    turn(dir, apply, p = {}) { return turn(spread, dir, apply, p); }
  };
  LL().press(book.querySelector("#bkClose"), {sound: "click", onCommit: () => api.close("x")});
  if (desk) desk.on(ev => { if (ev.type === "close" && ev.entry.el === book) o.onClosed && o.onClosed(lastClose); });
  return api;
}

/* ---------- the page turn (§9.9): 360 ms on --e-std, the leaf carries copies of the old and new pages.
   Not LLNav.turn: in WebKit (the Mac app) its leaf ignores backface-visibility inside preserve-3d and shows the
   old page mirrored for the second half; here the faces swap at the half-turn instead. It also always cleans up,
   even when the window is hidden and the animation never reports its end. Reduced motion: a 150 ms cross-fade.
   Animations off: none at all. ---------- */
export function turn(spread, dir, apply, p = {}) { return new Promise(res => {
  if (spread._bbEnd) spread._bbEnd();
  dir = dir < 0 ? -1 : 1;
  const L = spread.querySelector(".pg--l"), R = spread.querySelector(".pg--r"), W = R.offsetWidth, H = R.offsetHeight;
  const snap = page => { const c = page.cloneNode(true); c.removeAttribute("id"); c.querySelectorAll("[id]").forEach(x => x.removeAttribute("id"));
    c.setAttribute("aria-hidden", "true"); c.inert = true; c.classList.add("bb-leaf__img"); c.style.width = W + "px"; c.style.height = H + "px"; return c; };
  const oldL = snap(L), oldR = snap(R);
  apply && apply();
  if (p.sound !== false) { LL().sfx.paper(); if ((p.leaves || 1) > 1) later(() => LL().sfx.paper(.7), 90); later(() => LL().sfx.tick(.5), 180); }
  const made = [], anims = [];
  const add = (cls, side, kids) => { const d = document.createElement("div"); d.className = cls; d.style.left = side ? "50%" : "0"; d.setAttribute("aria-hidden", "true");
    (kids || []).forEach(k => d.appendChild(k)); spread.appendChild(d); made.push(d); return d; };
  let t = 0;
  const end = () => { clearTimeout(t); spread._bbEnd = null; anims.forEach(a => { try { a.cancel(); } catch (e) {} }); made.forEach(m => m.remove()); res(); };
  spread._bbEnd = end;
  /* animations off (html.ll-instant, src/game/motion.ts): the new pages are simply there, no turn and no cross-fade */
  if (document.documentElement.classList.contains("ll-instant")) p = Object.assign({}, p, {instant: true});
  if (p.instant || LL().calm() || !spread.animate) {
    if (!p.instant) [oldL, oldR].forEach((img, side) => anims.push(add("bb-ghost", side, [img]).animate([{opacity: 1}, {opacity: 0}], {duration: 150, fill: "forwards"})));
    t = later(end, p.instant ? 0 : 170); return;
  }
  const newL = snap(spread.querySelector(".pg--l") || L), newR = snap(spread.querySelector(".pg--r") || R), D = 360, ease = "cubic-bezier(.4,0,.2,1)", n = Math.max(1, Math.min(3, p.leaves || 1)), gap = 45;
  add("bb-ghost", dir > 0 ? 0 : 1, [dir > 0 ? oldL : oldR]);
  const under = add("bb-shade " + (dir > 0 ? "is-r" : "is-l"), dir > 0 ? 1 : 0);
  anims.push(under.animate([{opacity: 0}, {opacity: 1, offset: .55}, {opacity: 0}], {duration: D + (n - 1) * gap, fill: "forwards"}));
  const blank = side => { const b = document.createElement("div"); b.className = "pg pg--" + side + " bb-leaf__img"; b.style.width = W + "px"; b.style.height = H + "px"; return b; };
  for (let k = n - 1; k >= 0; k--) {
    const front = k === 0 ? (dir > 0 ? oldR : oldL) : blank(dir > 0 ? "r" : "l"), back = k === n - 1 ? (dir > 0 ? newL : newR) : blank(dir > 0 ? "l" : "r");
    const leaf = add("bb-leaf " + (dir > 0 ? "bb-leaf--fwd" : "bb-leaf--back"), dir > 0 ? 1 : 0);
    const fF = document.createElement("div"), fB = document.createElement("div"), sF = document.createElement("i"), sB = document.createElement("i");
    fF.className = "bb-leaf__face"; fB.className = "bb-leaf__face bb-leaf__face--b"; sF.className = sB.className = "bb-leaf__sh";
    fF.append(front, sF); fB.append(back, sB); leaf.append(fF, fB);
    const o = {duration: D, delay: k * gap, easing: ease, fill: "both"};
    anims.push(leaf.animate([{transform: "rotateY(0deg)"}, {transform: `rotateY(${dir > 0 ? -90 : 90}deg) translateZ(6px)`, offset: .5}, {transform: `rotateY(${dir > 0 ? -180 : 180}deg)`}], o));
    anims.push(fF.animate([{visibility: "visible"}, {visibility: "visible", offset: .5}, {visibility: "hidden", offset: .5001}, {visibility: "hidden"}], Object.assign({}, o, {easing: "linear"})));
    anims.push(fB.animate([{visibility: "hidden"}, {visibility: "hidden", offset: .5}, {visibility: "visible", offset: .5001}, {visibility: "visible"}], Object.assign({}, o, {easing: "linear"})));
    anims.push(sF.animate([{opacity: 0}, {opacity: .9, offset: .5}, {opacity: .9}], Object.assign({}, o, {easing: "ease-in"})));
    anims.push(sB.animate([{opacity: .9}, {opacity: .9, offset: .5}, {opacity: 0}], Object.assign({}, o, {easing: "ease-out"})));
  }
  const last = anims[1]; last.onfinish = end;
  t = later(end, D + (n - 1) * gap + 140);   /* a hidden window never reports the end */
}); }

/* ---------- pixel miniatures: paint every img[data-mini] in root from a sprite source ---------- */
const miniURL = new Map();
/* get(img) → {sprite, key} or null */
export function paintMinis(root, get) {
  const dpr = window.devicePixelRatio || 1, ks = K().scale || 1;
  root.querySelectorAll("img[data-mini]").forEach(im => {
    const r = get(im); if (!r || !r.sprite) return;
    const s = r.sprite, css = +im.dataset.s || 1.5, k = Math.max(1, Math.round(css * ks * dpr)), key = r.key + ":" + css + ":" + k;
    let m = miniURL.get(key);
    if (!m) {
      const img = s.img;
      /* crop the transparent margin so the plinth sits on the shelf line */
      if (!s.alpha) s.hit(0, 0);
      const a = s.alpha; let top = 0, bot = img.height;
      if (a) { const w = img.width; outer: for (let y = 0; y < img.height; y++) for (let x = 0; x < w; x += 2) if (a[(y * w + x) * 4 + 3] > 20) { top = y; break outer; }
        outer2: for (let y = img.height - 1; y > top; y--) for (let x = 0; x < w; x += 2) if (a[(y * w + x) * 4 + 3] > 20) { bot = y + 1; break outer2; } }
      const h = bot - top, cv = document.createElement("canvas");
      cv.width = img.width * k; cv.height = h * k;
      const g = cv.getContext("2d"); g.imageSmoothingEnabled = false; g.drawImage(img, 0, top, img.width, h, 0, 0, img.width * k, h * k);
      m = {url: cv.toDataURL("image/png"), w: img.width * css, h: h * css}; miniURL.set(key, m);
    }
    if (im.getAttribute("src") !== m.url) im.src = m.url;
    im.style.width = m.w + "px"; im.style.height = m.h + "px";
  });
}
export function clearMinis() { miniURL.clear(); }
