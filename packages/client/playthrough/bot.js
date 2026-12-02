/* The play-through bot: plays play.html through the UI only (pointer clicks on the real controls, real key presses).
   It reads the view only to decide like a player would (its cash, what the card offers) and to detect when the UI
   fails to offer a control while the game waits on the player. window.__BOTCFG configures it (prepended per run). */
(function () {
  const CFG = Object.assign({ name: "run", maxQ: 40, tick: 110, stuckMs: 9000, skip: true, pace: null, shots: "/tmp", bookEvery: 3, offerEvery: 9, markerEvery: 11, moneyEvery: 4, marketEvery: 5, hallEvery: 6, termEvery: 7, postEvery: 8, offTurnEvery: 6, counterProb: 0.5, pauseAtQ: 3, buyReserve: 250, bidUpTo: 0.85, maxShots: 40, deadline: 0, startWaitMs: 40000, answers: null, auctionWaitProb: 0, idleEvery: 2500 }, window.__BOTCFG || {});
  const ctl = (m) => { try { window.webkit.messageHandlers.ctl.postMessage(m); } catch (e) {} };
  const T0 = performance.now();
  const ts = () => ((performance.now() - T0) / 1000).toFixed(1);
  const log = (...a) => ctl({ log: `[bot ${ts()}] ` + a.join(" ") });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const S = { actions: {}, refusals: [], stuck: [], glitches: [], ineffective: [], quarters: 0, turns: 0, built: 0, bought: 0, mortgaged: 0, redeemed: 0, rescues: 0, offers: 0, m2: { borrow: 0, repay: 0, buy: 0, sell: 0, offersSent: 0, counters: 0, stances: 0, motions: 0, termTrades: 0, offTurnTrades: 0, postOpened: 0 }, auctionsWon: 0, errors: 0, rescued: 0, end: null, shots: 0, notices: [], mp: { countdownWaits: 0, answers: [], offTurnMarket: 0, idle: 0 } };
  window.__bot = { S, summary: () => JSON.stringify(Object.assign({}, S, { glitches: S.glitches.slice(0, 40) })) };
  const count = (k) => (S.actions[k] = (S.actions[k] || 0) + 1);
  let shotN = 0;
  const shot = (tag) => { if (S.shots >= CFG.maxShots) return; S.shots++; const p = `${CFG.shots}/${CFG.name}_${String(++shotN).padStart(3, "0")}_${tag}.png`; ctl({ shot: p }); };
  const glitchSeen = new Set();
  function glitch(kind, detail, snap = true) {
    const k = kind + "|" + String(detail).slice(0, 120);
    if (glitchSeen.has(k)) return;
    glitchSeen.add(k);
    S.glitches.push({ t: ts(), q: curQ(), kind, detail: String(detail).slice(0, 300) });
    log("GLITCH", kind, String(detail).slice(0, 300));
    if (snap) shot("glitch_" + kind);
  }

  // ------------------------------------------------------------------ DOM helpers
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const desc = (el) => (!el ? "null" : el.id ? "#" + el.id : el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : ""));
  function visible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    if (r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) return false;
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.display === "none" || s.visibility === "hidden" || parseFloat(s.opacity) < 0.05) return false;
    }
    return true;
  }
  const enabled = (el) => el && el.getAttribute("aria-disabled") !== "true" && !el.disabled;
  const vis = (sel, root) => $$(sel, root).filter(visible);
  const first = (sel, root) => vis(sel, root)[0] || null;
  function center(el) {
    const k = (el.classList.contains("ll-act") && el.querySelector(".ll-act__key")) || el;
    const r = k.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }
  const occluded = new Map();
  /** A mouse click as the browser delivers one, on whatever is topmost at the control's centre. */
  function click(el, why) {
    // a control the screen has since redrawn is gone: a player cannot press it (its centre would be 0,0, the scrim)
    if (!el || !el.isConnected) { log("CLICK skipped: the control was redrawn before the press", why, desc(el)); return false; }
    // a control in a scrolling list (a sheet, the deal sheet, the Post, a Book page) is scrolled to, as a player would
    try { if (el.closest(".hc-sheet, .bkm-sheet, #llBook, #dlSheet, #dlPost, .ll-moment")) el.scrollIntoView({ block: "nearest" }); } catch (e) {}
    const [x, y] = center(el);
    let t = document.elementFromPoint(x, y);
    // a hang tag left up by the last press goes when the pointer moves on, as a player's pointer would
    if (t && t.closest && t.closest(".ll-hangtag") && !el.closest(".ll-hangtag")) { try { window.LL.tag.hide(); } catch (e) {} t = document.elementFromPoint(x, y); }
    if (!t || !(t === el || el.contains(t))) {
      const n = (occluded.get(el) || 0) + 1;
      occluded.set(el, n);
      // the first click goes to whatever is on top, as a player's would; only report it when that did not work
      if (n >= 2) glitch("occluded", `${why}: ${desc(el)} is under ${desc(t)} at ${x | 0},${y | 0} (pressed ${n} times)`);
      if (n < 3) t = t || el; else t = el; // after a few tries press it directly so the run can go on
      if (n < 3 && t !== el && !el.contains(t)) { /* the player's click lands on the top element */ }
    }
    const o = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, screenX: x, screenY: y, button: 0, buttons: 1, pointerId: 1, pointerType: "mouse", isPrimary: true, view: window, detail: 1 };
    t.dispatchEvent(new PointerEvent("pointerover", o));
    t.dispatchEvent(new PointerEvent("pointerdown", o));
    t.dispatchEvent(new MouseEvent("mousedown", o));
    o.buttons = 0;
    t.dispatchEvent(new PointerEvent("pointerup", o));
    t.dispatchEvent(new MouseEvent("mouseup", o));
    t.dispatchEvent(new MouseEvent("click", o));
    count("click:" + (el.id || desc(el)));
    return true;
  }
  function keyEv(type, k, target) {
    const code = k === " " ? "Space" : k.length === 1 ? "Key" + k.toUpperCase() : k;
    (target || document.activeElement || document.body).dispatchEvent(new KeyboardEvent(type, { key: k, code, bubbles: true, cancelable: true, composed: true }));
  }
  async function press(k, hold = 90, target) {
    keyEv("keydown", k, target);
    await sleep(hold);
    keyEv("keyup", k, target);
    count("key:" + (k === " " ? "Space" : k));
  }
  /** A press held down (the kit's hold-to-stamp): pointer down on the control, held, then released. */
  async function hold(el, why, ms = 1150) {
    const [x, y] = center(el);
    const o = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, buttons: 1, pointerId: 1, pointerType: "mouse", isPrimary: true, view: window };
    el.dispatchEvent(new PointerEvent("pointerover", o));
    const evs = [];
    const note = (e) => evs.push(e.type + "@" + ((performance.now() - T0) / 1000).toFixed(2) + (e.type === "blur" ? ">" + desc(e.relatedTarget || document.activeElement) : ""));
    const kinds = ["blur", "lostpointercapture", "pointercancel", "pointerleave"];
    kinds.forEach((k) => el.addEventListener(k, note));
    el.dispatchEvent(new PointerEvent("pointerdown", o));
    // held until the face is inked (the kit's --p reaches 1) or the hold ends by itself; frames can be sparse off screen
    const t0 = performance.now();
    const inked = () => parseFloat(el.style.getPropertyValue("--p") || "0") >= 1;
    await sleep(Math.min(ms, 900));
    // a page short of frames (a busy machine) is slow to take the press up: wait for the hold to start, then to ink
    await until(() => !el.isConnected || el.classList.contains("is-holding") || inked(), 3000, 30);
    while (performance.now() - t0 < 9000 && el.isConnected && el.classList.contains("is-holding") && !inked()) await sleep(60);
    o.buttons = 0;
    el.dispatchEvent(new PointerEvent("pointerup", o));
    kinds.forEach((k) => el.removeEventListener(k, note));
    if (evs.length) log("HOLD interrupted", why, evs.join(" "), "active:", desc(document.activeElement));
    count("hold:" + (el.id || desc(el)));
  }
  /** Typing a value into a field, as a player's keystrokes would leave it. */
  function typeInto(el, value) {
    el.focus();
    el.value = String(value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  /** A moment card the player can see on top (one that came over the open document), not one left beneath it. */
  function cardOnTop() {
    return vis(".mo-panel .ll-moment").some((c) => { const r = c.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(60, r.height / 2)); return !!t && c.contains(t); });
  }
  async function until(fn, ms, step = 60) {
    const t = performance.now();
    while (performance.now() - t < ms) {
      try { const v = fn(); if (v) return v; } catch (e) {}
      await sleep(step);
    }
    return null;
  }

  // ------------------------------------------------------------------ game helpers
  let g = null, me = null;
  const sv = () => g && g.source.view;
  const av = () => g && g.view;
  const st = (v) => v && v.state;
  const curQ = () => { const v = sv(); return v ? v.state.clock.quarter : 0; };
  const cash = (v = av()) => (v && me ? v.state.ledger.cash[me] ?? 0 : 0);
  const mine = (v = sv()) => !!(v && me && v.waitingOn.includes(me));
  const fl = (c) => "ƒ" + (c / 100).toFixed(2);
  const myTurn = (v = av()) => v && v.state.turn.active === me;
  const settled = () => g.queue.length === 0 && !g.queue.busy;

  // ------------------------------------------------------------------ what the player sees and can press
  const momentsRoot = () => $("#moments");
  const quarterRoot = () => $("#quarter");
  const bookOpen = () => { const b = $("#llBook"); return !!(b && visible(b)); };
  const streetOpen = () => { const s = $("#street"); return !!(s && s.getAttribute("aria-hidden") === "false" && visible(s)); };

  /** The control to press now, or null. Returns {el, why, after?} */
  function choose() {
    const v = av();
    // the action key is filing a press (End Turn during a slow quarter end): wait for its answer
    // (the council chamber and the quarter's Gazette come up over a key still filing the End Turn that closed the quarter:
    // their own keys are pressed meanwhile, as a player would)
    const busyKey = document.querySelector('#act[aria-busy="true"]');
    if (busyKey && !first("#czRoom") && !first("#qzRoom")) return { wait: "key-busy" };
    // 1. the quarter screen: the Gazette, bankruptcy, the end
    const q = quarterRoot();
    const endNext = first("#qzEndNext", q);
    if (endNext) return { el: endNext, why: "end-next", end: true };
    const bust = first("#qzBustWatch", q);
    if (bust && enabled(bust)) return { el: bust, why: "bust-watch" };
    const pressRoom = first("#qzPress", q);
    // the press room skipped, the edition spinning in (the Continue key comes once it has landed): wait for it
    if (pressRoom && !first("#qzCont", q) && $("#qzGz.is-shown", q)) return { wait: "gazette-reading" };
    if (pressRoom && !first("#qzCont", q)) return Math.random() < 0.3 ? { el: pressRoom, why: "press-room-skip" } : { wait: "press-room" };
    const cont = first("#qzCont", q);
    if (cont) return enabled(cont) ? { el: cont, why: "gazette-continue" } : { wait: "gazette-reading" };
    // the quarter's Gazette has the screen (it holds the game until it is read): nothing else is pressed meanwhile
    if (first("#qzRoom", q) && g.queue.holding) return { wait: "gazette-reading" };
    const leave = first("#qzLeaveStay", q);
    if (leave) return { el: leave, why: "leave-stay" };
    const setDone = first("#qzSetDone", q);
    if (setDone) return { el: setDone, why: "settings-done" };
    const resume = first("#qzPl-resume", q);
    if (resume) return { el: resume, why: "pause-resume" };
    // 2. moment cards
    const m = momentsRoot();
    // a card left beneath a document the player opened after it: put the document away first, as a player would
    if (m && vis(".mo-panel", m).length && !cardOnTop()) {
      const lv = first("#mkLeave"); if (lv) return { el: lv, why: "terminal-leave-to-card" };
      if (bookOpen() || first("#dlPost") || first("#dlSheet")) return { key: "Escape", why: "doc-away-to-card" };
    }
    if (m) {
      const back = first("#moBack", m);
      if (back) return { el: back, why: "card-turn" };
      const buy = first("#moBuy", m), auc = first("#moAuc", m);
      if (buy || auc) {
        const cost = buyCost(v);
        if (buy && enabled(buy) && cash(v) - cost >= CFG.buyReserve) return { el: buy, why: "deed-buy", kind: "buy" };
        if (auc && enabled(auc)) return { el: auc, why: "deed-auction" };
        if (buy && enabled(buy)) return { el: buy, why: "deed-buy-forced", kind: "buy" };
        return { wait: "deed-no-enabled-key" };
      }
      const bidKey = first("#moBidKey", m), pass = first("#moPass", m);
      if (bidKey && !first("#moSeal", m)) {
        const b = lowestBid(v);
        const sq = auctionSquare(v);
        // sometimes a player just lets the room's clock run ("going, going, gone"): the server passes them at 0:00
        const ak = auctionKey(v);
        if (ak && !auctionDecided.has(ak)) { auctionDecided.set(ak, Math.random() < CFG.auctionWaitProb); if (auctionDecided.get(ak)) { S.mp.countdownWaits++; log("AUCTION waiting for the clock", ak); } }
        if (ak && auctionDecided.get(ak)) return { wait: "auction-countdown" };
        const price = sq != null ? listPrice(v, sq) : 0;
        if (b != null && enabled(bidKey) && b <= price * CFG.bidUpTo && cash(v) - b > CFG.buyReserve) return { el: bidKey, why: "auction-bid" };
        if (pass && enabled(pass)) return { el: pass, why: "auction-drop" };
        if (enabled(bidKey) && b != null && cash(v) - b > 0) return { el: bidKey, why: "auction-bid-forced" };
        return { wait: "auction-waiting-room" };
      }
      const seal = first("#moSeal", m);
      if (seal) {
        // receiver's sales: pass
        if (pass && enabled(pass)) return { el: pass, why: "sale-pass" };
        const chips = vis(".mo-chip[data-i]", m);
        const sel = chips.find((c) => c.getAttribute("aria-checked") === "true");
        if (chips.length && !sel) {
          // the first chip a player can afford comfortably, else the last chip (often "No bid")
          const pick = chips.find((c) => /no bid/i.test(c.textContent)) || chips[0];
          const afford = chips.find((c) => { const n = parseFlorins(c.textContent); return n > 0 && cash(v) - n > CFG.buyReserve * 2; });
          return { el: Math.random() < 0.5 && afford ? afford : pick, why: "sealed-pick" };
        }
        if (enabled(seal)) return { el: seal, why: "sealed-seal" };
        return { wait: "sealed-disabled" };
      }
      const go = first("#moGo", m);
      if (go) {
        const rows = vis(".mo-line", m);
        const sel = rows.find((r) => r.getAttribute("aria-checked") === "true" && enabled(r));
        if (!sel) { const r = rows.find(enabled); if (r) return { el: r, why: "choice-pick" }; }
        if (enabled(go)) return { el: go, why: "choice-go" };
        return { wait: "choice-disabled" };
      }
      const take = first("#moTake", m);
      if (take) {
        const rows = vis(".mo-line", m);
        const sel = rows.find((r) => r.getAttribute("aria-checked") === "true" && enabled(r));
        if (!sel) {
          const r = rows.find(enabled);
          if (r) return { el: r, why: "rescue-pick" };
          const close = first("#moLater", m);
          if (close) return { el: close, why: "rescue-close-nothing-left" };
        }
        if (enabled(take)) return { el: take, why: "rescue-take", kind: "rescue" };
        return { wait: "rescue-disabled" };
      }
      const gtake = first("#moGlTake", m);
      if (gtake) {
        // the Gaol card: a random way out (roll for doubles, bail, an appeal)
        const rows = vis(".mo-line", m);
        const sel = rows.find((r) => r.getAttribute("aria-checked") === "true" && enabled(r));
        if (!sel) {
          const ok = rows.filter(enabled);
          const r = ok[Math.floor(Math.random() * ok.length)];
          if (r) { S.gaol = S.gaol || { shown: 0, picks: {} }; S.gaol.shown++; const t = (r.textContent || "").trim().slice(0, 24); S.gaol.picks[t] = (S.gaol.picks[t] || 0) + 1; return { el: r, why: "gaol-pick" }; }
          const close = first("#moGlLater", m);
          if (close) return { el: close, why: "gaol-close" };
        }
        if (enabled(gtake)) return { el: gtake, why: "gaol-take" };
        return { wait: "gaol-disabled" };
      }
      const sign = first("#moSign", m), rej = first("#moRej", m);
      if (sign || rej) {
        const ctr = first("#moCounter", m);
        // a scripted answer for offers from a given seat (CFG.answers: {s0: ["sign", ...]}, one per new offer)
        const pol = offerPolicy(m);
        if (pol === "sign" && sign && enabled(sign)) return { el: sign, why: "offer-sign", kind: "sign" };
        if (pol === "counter" && ctr && enabled(ctr)) return { el: ctr, why: "offer-counter", kind: "counter" };
        if (pol === "decline" && rej && enabled(rej)) return { el: rej, why: "offer-decline" };
        if (pol === "later" || pol === "own") { const later = first("#moLater", m); if (later) return { el: later, why: pol === "own" ? "offer-own" : "offer-later" }; }
        const key = ($("#moT", m) || {}).textContent || "";
        if (ctr && enabled(ctr) && !countered.has(key) && Math.random() < CFG.counterProb) { countered.add(key); return { el: ctr, why: "offer-counter", kind: "counter" }; }
        if (rej && enabled(rej)) return { el: rej, why: "offer-decline" };
        const later = first("#moLater", m);
        if (later) return { el: later, why: "offer-later" };
      }
      const send = first("#moSend", m);
      if (send) {
        if (enabled(send) && Math.random() < 0.7) return { el: send, why: "slip-send", kind: "offer" };
        const cancel = first("#moCancel", m);
        if (cancel) return { el: cancel, why: "slip-cancel" };
      }
      const ok = first("#moOk", m);
      if (ok) return enabled(ok) ? { el: ok, why: "note-ok" } : { wait: "note-disabled" };
      const other = vis(".ll-act", m).filter(enabled);
      if (other.length) return { el: other[0], why: "moment-other:" + (other[0].id || other[0].textContent.trim().slice(0, 20)) };
    }
    // 2a. the M2 panels: the deal sheet (send what is on it, or cancel), the Terminal, the Post, the sheets over the Book
    const dl = $("#dlSheet");
    if (dl && visible(dl)) {
      const send = first("#dlSend", dl);
      if (send && enabled(send) && !dl.classList.contains("is-sending")) return { el: send, why: "deal-send", kind: "dealSend" };
      if (dl.classList.contains("is-sending")) return { wait: "deal-sending" };
      const c = first("#dlCancel", dl);
      if (c) return { el: c, why: "deal-cancel" };
    }
    // the telephone (opened from a crisis card's answer): hang up
    const tp = first("#tpDone") || first("#tpClose");
    if (tp) return { el: tp, why: "telephone-hang-up" };
    const term = $("#mkTerm");
    if (term && visible(term)) { const lv = first("#mkLeave", term); if (lv) return { el: lv, why: "terminal-leave" }; }
    const hs = first(".hc-sheet");
    if (hs) { const c = first("[data-h-close]", hs); if (c) return { el: c, why: "table-sheet-close" }; }
    if (first(".bkm-sheet") || first("#dlPost")) return { key: "Escape", why: "sheet-or-post-close" };
    // 2b. any other screen's panel with a live key (the M2 screens: the council chamber, the Book's other chapters...)
    for (const p of $$("[data-ll-panel]").filter(visible)) {
      if (p.closest("#hud") || p.closest("#board") || p.id === "llBook" || p.closest("#llBook")) continue;
      const k = vis(".ll-act, .ll-sec, .ll-btn", p).filter(enabled).filter((b) => b.id !== "act");
      const pref = k.find((b) => /continue|next|noted|back to|done|resume|return|close/i.test(b.textContent)) || k.find((b) => !/skip/i.test(b.textContent)) || k[0];
      if (pref) return { el: pref, why: "panel:" + (p.id || desc(p)) + ":" + (pref.id || pref.textContent.trim().split(/\s+/).join(" ").slice(0, 24)) };
    }
    // 3. the Book (left open by a routine that failed)
    if (bookOpen()) return { key: "Escape", why: "book-close-left-open" };
    if (streetOpen()) { const b = first("#stBack"); if (b) return { el: b, why: "street-back-left-open" }; }
    // 4. the board's action key
    const act = $("#act");
    if (act && visible(act) && act.style.display !== "none") {
      const ph = act.dataset.phase;
      if ((ph === "roll" || ph === "end") && enabled(act)) {
        const lab = (act.textContent || "").trim();
        if (!lab) glitch("blank-key", `action key phase ${ph} has no label`);
        return { el: act, why: ph === "roll" ? "roll" : "end-turn", phase: ph };
      }
    }
    return null;
  }

  const parseFlorins = (s) => { const m = String(s).replace(/[,\s]/g, "").match(/ƒ?(-?\d+(?:\.\d+)?)/); return m ? Math.round(parseFloat(m[1]) * 100) : 0; };
  function buyCost(v) { const l = (v.docket || []).find((d) => d.action.type === "property/buy"); return l ? l.cost || 0 : 0; }
  function lowestBid(v) { const bids = (v.answers || []).filter((a) => a.type === "property/bid").map((a) => a.cents).filter((c) => typeof c === "number"); return bids.length ? Math.min(...bids) : null; }
  const auctionDecided = new Map();
  function auctionKey(v) { const p = (v.state.pending || []).find((p) => p.kind === "englishAuction" && p.seats.includes(me)); return p ? p.id : null; }
  const offerAnswers = new Map();
  /** The scripted answer to the offer card on screen (its contract's proposer → CFG.answers[proposer], in order). */
  function offerPolicy(m) {
    if (!CFG.answers) return null;
    const panel = first(".mo-panel", m);
    const key = panel && panel.dataset.key;
    if (!key || !/^offer:/.test(key)) return null;
    const id = key.slice(6);
    if (offerAnswers.has(id)) return offerAnswers.get(id);
    const c = (((sv().state.modules || {}).contracts || {}).contracts || {})[id];
    const list = c && CFG.answers[c.proposer];
    if (!list) return null;
    const used = [...offerAnswers.values()].filter((x) => x && typeof x === "object" && x.from === c.proposer).length;
    const ans = Array.isArray(list) ? list[Math.min(used, list.length - 1)] : list;
    offerAnswers.set(id, ans);
    offerAnswers.set("#" + id, { from: c.proposer });
    log("OFFER", id, "from", c.proposer, "answer:", ans);
    S.mp.answers.push(`${id}:${c.proposer}:${ans}`);
    return ans;
  }
  function auctionSquare(v) { const p = (v.state.pending || []).find((p) => p.kind === "englishAuction" && p.seats.includes(me)); return p ? p.data.square : null; }
  function listPrice(v, sq) { const l = (v.docket || []).find((d) => d.action.square === sq && d.cost); return l ? l.cost : 20000; }

  // ------------------------------------------------------------------ checks run while playing
  let lastScan = 0;
  function scan() {
    const now = performance.now();
    if (now - lastScan < 2500) return;
    lastScan = now;
    const stage = $("#stage");
    if (!stage) return;
    // nonsense text anywhere on the visible stage
    const text = stage.innerText || "";
    const bad = text.match(/[^\n]{0,40}(NaN|undefined|\[object Object\]|Infinity|ƒ-?null)[^\n]{0,40}/);
    if (bad) glitch("bad-text", bad[0].trim());
    // open panels inside the stage
    const sr = stage.getBoundingClientRect();
    for (const p of $$("[data-ll-panel], .ll-moment, .qz-doc").filter(visible)) {
      const r = p.getBoundingClientRect();
      if (r.left < sr.left - 4 || r.top < sr.top - 4 || r.right > sr.right + 4 || r.bottom > sr.bottom + 4) glitch("panel-off-stage", `${desc(p)} at ${r.left | 0},${r.top | 0} ${r.width | 0}x${r.height | 0}`);
    }
    // two decision cards at once
    const cards = vis(".ll-moment", momentsRoot() || document);
    if (cards.length > 1) glitch("two-moment-cards", cards.map(desc).join(", "));
    // overflowing text in visible cards
    for (const el of vis(".ll-moment .ll-act__label, .ll-moment__band b, .mo-line b", momentsRoot() || document)) {
      if (el.scrollWidth > el.clientWidth + 3 && getComputedStyle(el).overflow !== "visible") glitch("text-clipped", `${desc(el)} "${el.textContent.trim().slice(0, 60)}"`, false);
    }
  }

  // ------------------------------------------------------------------ routines a player does at the start of a turn
  async function waitVersion(v0, ms = 6000) { return until(() => sv() && sv().version !== v0, ms); }

  async function bookRoutine() {
    const v = av();
    const c = cash(v);
    log("BOOK open (cash", fl(c) + ")");
    if (Math.random() < 0.5) await press("b"); else { const d = $("#doorBook"); if (d) click(d, "book door"); }
    if (!(await until(bookOpen, 4000))) { glitch("book-did-not-open", "B / Book door"); return; }
    await sleep(500);
    shotOnce("book_summary");
    // Construction
    const ix = await until(() => first("#ixBuild"), 3000);
    if (ix) { click(ix, "Construction"); await sleep(900); } else glitch("book-no-construction-link", "summary index");
    let built = false;
    const lines = vis('#llBook [id^="ln-property_build-"]').filter(enabled);
    if (lines.length && c > 30000) {
      const el = lines[Math.floor(Math.random() * lines.length)];
      const v0 = sv().version;
      log("BUILD", el.id, el.textContent.trim());
      click(el, "build");
      if (await waitVersion(v0)) { S.built++; built = true; await sleep(700); shotOnce("book_built"); }
      else glitch("build-no-effect", el.id);
    }
    // Deeds: redeem when rich, mortgage when poor
    if (!built && (c > 150000 || c < 60000) && !vis(".mo-panel").length) {
      await press("Escape"); await sleep(300);
      if (!bookOpen()) { await press("b"); await until(bookOpen, 3000); await sleep(400); }
      const ixd = await until(() => first("#ixDeeds"), 3000);
      if (ixd) { click(ixd, "Deeds"); await sleep(900); }
      const deeds = vis('#llBook [data-act="sel"]').map((d) => d.id).filter(Boolean);
      const want = c > 150000 ? "property_redeem" : "property_mortgage";
      for (const id of deeds.slice(0, 12)) {
        // each row is found afresh: selecting one redraws the page
        const d = first("#" + CSS.escape(id));
        if (!d) continue;
        click(d, "deed row"); await sleep(250);
        const ln = vis(`#llBook [id^="ln-${want}-"]`).find(enabled);
        if (ln) {
          const v0 = sv().version;
          log(want.toUpperCase(), ln.id, ln.textContent.trim());
          click(ln, want);
          if (await waitVersion(v0)) { if (want === "property_redeem") S.redeemed++; else S.mortgaged++; await sleep(700); shotOnce("book_" + want); }
          else glitch(want + "-no-effect", ln.id);
          break;
        }
      }
    }
    // close it: B, Esc or ×
    for (let i = 0; i < 4 && bookOpen(); i++) {
      if (cardOnTop()) { log("BOOK left open: a card came up over it"); shotOnce("card_over_book"); return; }
      await press(i % 2 ? "Escape" : "b"); await sleep(500);
    }
    if (bookOpen() && !vis(".mo-panel").length) glitch("book-did-not-close", "B and Esc");
  }

  // ------------------------------------------------------------------ M2: the whole Book, the Terminal, deals and the Post
  const countered = new Set();
  /** Open the Book (B or its door) at a chapter tab. */
  async function bookAt(ch) {
    if (!bookOpen()) {
      if (Math.random() < 0.5) await press("b"); else { const d = $("#doorBook"); if (d) click(d, "book door"); }
      if (!(await until(bookOpen, 4000))) { if (g.queue.holding || vis(".mo-panel").length) log("BOOK interrupted (the quarter's end or a card)"); else glitch("book-did-not-open", "B / Book door"); return false; }
      await sleep(450);
    }
    if (ch !== "estate") {
      const tab = await until(() => first("#bktab-" + ch), 2000);
      if (!tab) { if (g.queue.holding || vis(".mo-panel").length) log("BOOK interrupted (the quarter's end or a card)"); else glitch("book-no-tab", ch); return false; }
      click(tab, "tab " + ch);
      await sleep(900);
    }
    return true;
  }
  async function closeBook() {
    await sleep(600); // a screenshot asked for just before is taken of the page as it stands
    for (let i = 0; i < 6 && (bookOpen() || first(".bkm-sheet") || first(".hc-sheet")); i++) {
      // a card that came meanwhile (an offer, another player's auction, the land sale) is answered first, as a player
      // would: the loop's choose() takes it, then closes the Book
      if (cardOnTop()) { log("BOOK left open: a card came up over it"); shotOnce("card_over_book"); return; }
      await press(i % 3 === 2 ? "b" : "Escape"); await sleep(450);
    }
    if (bookOpen() && !vis(".mo-panel").length) glitch("book-did-not-close", "Esc / B");
  }
  /** A hold-to-stamp sheet over the Book (Money): hold the stamp, then read the result from the view. */
  async function stampSheet(what) {
    const st = await until(() => first("#bkmShStamp"), 3000);
    if (!st) { glitch("sheet-no-stamp", what); return false; }
    // a player reads the sheet before stamping (and the desk moves the focus into it as it opens); the stamp also
    // cools for a moment after the sheet opens or changes (kit v2): wait until it can be held
    await sleep(900);
    await until(() => { const sh = st.closest(".bkm-sheet"); return sh && sh.contains(document.activeElement); }, 3000); // the desk has put the focus in the sheet
    await sleep(200);
    const live = await until(() => st.isConnected && st.getAttribute("aria-disabled") !== "true" && !st.classList.contains("is-cooling"), 3500);
    if (!live) { log("SHEET greyed", what, st.getAttribute("data-tip-d") || ""); return false; }
    await sleep(200);
    const v0 = sv().version;
    await hold(st, what);
    const diagS = () => { const now = $("#bkmShStamp"); let mode = "?"; try { mode = window.LLStamps.mode(); } catch (e) {} return `same=${now === st} conn=${st.isConnected} cls=${st.className} p=${st.style.getPropertyValue("--p")} dis=${st.getAttribute("aria-disabled")} mode=${mode} pv=${(($("#bkmShPv") || {}).textContent || "").slice(0, 120)}`; };
    log("STAMP held", what, diagS());
    if (await waitVersion(v0, 5000)) { await sleep(700); shotOnce("sheet_" + what); return true; }
    glitch(what + "-no-effect", "hold-to-stamp did not reach the engine: " + diagS());
    return false;
  }

  async function moneyRoutine() {
    const c = cash();
    log("MONEY (cash", fl(c) + ")");
    if (!(await bookAt("money"))) return;
    shotOnce("book_money");
    const ix = await until(() => first('[data-mgo="loans"]'), 2500);
    if (!ix) { glitch("money-no-loans-link", "summary index"); return closeBook(); }
    click(ix, "Loans"); await sleep(900);
    shotOnce("book_loans");
    const repay = vis('#llBook [data-msheet="repay"]').filter(enabled);
    const borrow = vis('#llBook [data-msheet="borrow"]').filter(enabled);
    if (repay.length && c > 90000) {
      click(repay[0], "repay"); log("REPAY sheet");
      if (await stampSheet("repay")) S.m2.repay++;
    } else if (borrow.length && (c < 150000 || S.m2.borrow === 0)) {
      click(borrow[0], "borrow"); log("BORROW sheet");
      if (await stampSheet("borrow")) S.m2.borrow++;
    } else log("MONEY nothing to do (repay", repay.length, "borrow", borrow.length + ")");
    await closeBook();
  }

  async function marketRoutine(offTurn = false) {
    const c = cash();
    log("MARKET", offTurn ? "(off-turn)" : "", "(cash", fl(c) + ")");
    if (!(await bookAt("market"))) return;
    shotOnce("book_market");
    const ix = await until(() => first("#mkIxOrder"), 2500);
    if (!ix) { if (g.queue.holding || vis(".mo-panel").length) log("MARKET interrupted (the quarter's end or a card)"); else glitch("market-no-order-link", "summary index"); return closeBook(); }
    click(ix, "Order slip"); await sleep(900);
    const sell = first("#mkSideSell");
    let side = "buy";
    if (sell && enabled(sell) && (Math.random() < 0.45 || c < 40000)) { click(sell, "sell side"); side = "sell"; await sleep(400); }
    else {
      if (c < 40000) { log("MARKET too poor to buy"); return closeBook(); }
      const tks = vis("#mkTks .bm-tk");
      if (tks.length) { click(tks[Math.floor(Math.random() * tks.length)], "ticker"); await sleep(400); }
      const b = first("#mkSideBuy"); if (b && b.getAttribute("aria-checked") !== "true") { click(b, "buy side"); await sleep(300); }
    }
    const q = first("#mkQty");
    if (q) { typeInto(q, 2 + Math.floor(Math.random() * 5)); await sleep(500); }
    shotOnce("market_slip_" + side);
    const sign = first("#mkSign");
    if (sign && enabled(sign)) {
      const v0 = sv().version;
      click(sign, "sign the slip"); log("MARKET", side.toUpperCase(), (first("#mkTks [aria-checked=true]") || {}).id || "", q && q.value);
      if (await waitVersion(v0, 5000)) { side === "buy" ? S.m2.buy++ : S.m2.sell++; if (offTurn) S.mp.offTurnMarket++; await sleep(800); shotOnce(offTurn ? "market_offturn_filled" : "market_filled"); }
      else if (g.queue.holding || vis(".mo-panel").length) log("MARKET interrupted (the quarter's end or a card)"); else glitch("market-sign-no-effect", side);
    } else log("MARKET slip greyed:", sign && sign.dataset.tagWhy);
    await closeBook();
  }

  async function hallRoutine() {
    log("CITY HALL");
    if (!(await bookAt("hall"))) return;
    shotOnce("book_hall");
    const keys = vis('#llBook [data-h-stance] .ll-regkey[data-h-line]').filter((k) => enabled(k) && k.getAttribute("aria-checked") !== "true");
    if (keys.length) {
      const k = keys[Math.floor(Math.random() * keys.length)];
      const v0 = sv().version;
      click(k, "stance"); log("STANCE", k.id);
      if (await waitVersion(v0, 4000)) { S.m2.stances++; await sleep(700); shotOnce("hall_stance"); } else glitch("stance-no-effect", k.id);
    }
    const tb = first('#llBook [data-h-act="table"]');
    if (tb && enabled(tb) && cash() > 50000 && (Math.random() < 0.6 || S.m2.motions === 0)) {
      click(tb, "table a motion");
      const sh = await until(() => first(".hc-sheet"), 3000);
      if (!sh) glitch("table-sheet-did-not-open", "Table a motion");
      else {
        await sleep(500);
        shotOnce("hall_table_sheet");
        const lines = vis(".hc-sheet [data-h-line]").filter(enabled);
        if (lines.length) {
          const ln = lines[Math.floor(Math.random() * lines.length)];
          ln.scrollIntoView({ block: "nearest" }); // the list scrolls, as a player would scroll it
          await sleep(300);
          const v0 = sv().version;
          click(ln, "table"); log("TABLE", (ln.closest(".hs-row") || ln).textContent.trim().replace(/\s+/g, " ").slice(0, 60));
          if (await waitVersion(v0, 4000)) { S.m2.motions++; await sleep(800); shotOnce("hall_tabled"); } else glitch("table-no-effect", "");
        } else log("TABLE nothing offered");
      }
    }
    await closeBook();
  }

  /** The Terminal: T, a small order on the ticket, send (a held stamp when it is a big one), Leave. */
  async function terminalRoutine(offTurn = false) {
    log("TERMINAL", offTurn ? "(off-turn)" : "", "cash", fl(cash()));
    await press("t");
    const term = await until(() => { const t = $("#mkTerm"); return t && visible(t) && first("#mkTkSend") ? t : null; }, 5000);
    if (!term) { if (g.queue.holding || vis(".mo-panel").length || first("#qzRoom")) log("TERMINAL interrupted (the quarter's end or a card)"); else glitch("terminal-did-not-open", "T"); return; }
    await sleep(700);
    shotOnce(offTurn ? "terminal_offturn" : "terminal");
    const sellK = first("#mkTkSell");
    if (sellK && enabled(sellK) && Math.random() < 0.4) click(sellK, "ticket sell"); else { const b = first("#mkTkBuy"); if (b) click(b, "ticket buy"); }
    await sleep(300);
    { const s0 = first("#mkTkSend"); const b = first("#mkTkBuy"); if (s0 && !enabled(s0) && b) { click(b, "ticket buy"); await sleep(300); } }
    const q = first("#mkTkQty"); if (q) { typeInto(q, cash() > 150000 ? 1 + Math.floor(Math.random() * 4) : 1); await sleep(400); }
    { const s1 = first("#mkTkSend"), q1 = first("#mkTkQty"); if (s1 && !enabled(s1) && q1) { typeInto(q1, 1); await sleep(400); } }
    const send = first("#mkTkSend");
    if (send && enabled(send) && cash() > 20000) {
      const v0 = sv().version;
      if (send.classList.contains("ll-stamper") || /hold/i.test(send.textContent)) await hold(send, "terminal send"); else click(send, "terminal send");
      if (await waitVersion(v0, 5000)) { S.m2.termTrades++; if (offTurn) S.m2.offTurnTrades++; await sleep(900); shotOnce(offTurn ? "terminal_offturn_filled" : "terminal_filled"); }
      else log("TERMINAL send had no effect", ($("#mkMsg") || {}).textContent || "");
    } else log("TERMINAL ticket greyed:", send && (send.dataset.tagWhy || send.textContent.trim()));
    await sleep(600);
    if (cardOnTop()) { log("TERMINAL left open: a card came up over it"); shotOnce("card_over_terminal"); return; }
    const lv = first("#mkLeave"); if (lv) click(lv, "leave terminal"); else await press("Escape");
    if (!(await until(() => !visible($("#mkTerm")), 4000))) { if (g.queue.holding || first("#qzRoom") || vis(".mo-panel").length) log("TERMINAL left open: the quarter's end or a card came"); else glitch("terminal-did-not-close", "Leave"); }
  }

  /** The Post: P, open a letter, Esc. */
  async function postRoutine() {
    log("POST");
    await press("p");
    const post = await until(() => first("#dlPost"), 4000);
    if (!post) { glitch("post-did-not-open", "P"); return; }
    S.m2.postOpened++;
    await sleep(600);
    shotOnce("post");
    // edition 3: a crisis card filed in the Post ("Needs an answer") is answered on its letter, or let run
    const cxEnv = vis('#dlPost .dl-env[data-env^="x:"]')[0];
    if (cxEnv && Math.random() < 0.7) {
      click(cxEnv, "crisis letter"); await sleep(900); shotOnce("post_crisis");
      S.m2.crisisLetters = (S.m2.crisisLetters || 0) + 1;
      const all = vis("#dlPost [data-dl-line]");
      log("CRISIS letter", cxEnv.dataset.env, "keys:", all.map((k) => `${k.textContent.trim().slice(0, 30)}${enabled(k) ? "" : ` (greyed: ${(k.dataset.tagWhy || "").slice(0, 60)})`}`).join(" | ") || "none");
      const keys = all.filter(enabled).filter((k) => !k.hasAttribute("data-telephone"));
      const k = keys.length && Math.random() < 0.6 ? keys[Math.floor(Math.random() * keys.length)] : null;
      if (k) {
        const v0 = sv().version;
        click(k, "crisis answer"); log("CRISIS answer", k.textContent.trim().slice(0, 40));
        if (await waitVersion(v0, 5000)) { S.m2.crisisAnswers = (S.m2.crisisAnswers || 0) + 1; await sleep(900); shotOnce("post_crisis_answered"); }
        else glitch("crisis-answer-no-effect", k.textContent.trim().slice(0, 60) + " " + (($("#dlPost .dl-err") || {}).textContent || ""));
      } else {
        const lr = first("#dlLetRun");
        if (lr) { click(lr, "let it run / close"); log("CRISIS", lr.textContent.trim()); await sleep(600); }
      }
    }
    const envs = vis("#dlPost .dl-env");
    const env = !cxEnv && (vis("#dlPost .dl-env.pm-offer")[0] || (Math.random() < 0.5 ? envs[Math.floor(Math.random() * envs.length)] : envs[0]));
    if (env) {
      click(env, "letter"); await sleep(900); shotOnce("post_letter"); await sleep(600);
      // a letter's own keys (a stance on a motion, a Motion of No Confidence, a settlement, a claim): sometimes answer in place
      const keys = vis("#dlPost [data-dl-line]").filter(enabled);
      if (keys.length && Math.random() < 0.4) {
        const k = keys[Math.floor(Math.random() * keys.length)];
        const v0 = sv().version;
        click(k, "letter key"); log("LETTER key", env.dataset.env, k.textContent.trim().slice(0, 40));
        if (await waitVersion(v0, 5000)) { S.m2.letterKeys = (S.m2.letterKeys || 0) + 1; await sleep(900); shotOnce("post_letter_answered"); }
        else if (!first("#dlSheet") && !vis(".mo-panel").length) glitch("letter-key-no-effect", env.dataset.env + " " + k.textContent.trim().slice(0, 60) + " " + (($("#dlPost .dl-err") || {}).textContent || ""));
      }
      // an offer waiting on you: counter it from the letter (the deal sheet opens over it; the loop sends it)
      const ctr = first("#dlCounter");
      if (ctr && enabled(ctr) && Math.random() < CFG.counterProb) {
        click(ctr, "counter from the Post"); log("COUNTER from the Post");
        if (await until(() => first("#dlSheet"), 3000)) { S.m2.counters++; shotOnce("post_counter_sheet"); return; }
        glitch("counter-sheet-did-not-open", "Post");
      }
    }
    for (let i = 0; i < 3 && first("#dlPost") && !vis(".mo-panel").length; i++) { await press("Escape"); await sleep(500); }
    if (first("#dlPost") && !vis(".mo-panel").length) glitch("post-did-not-close", "Esc");
  }

  /** A deal from a rival's chip: the deal sheet, a deed of theirs for cash (or one of yours for theirs), sent by tube. */
  async function offerRoutine() {
    const chips = vis("#rivals .chip").filter((c) => !/bankrupt/i.test(c.textContent));
    if (!chips.length) return;
    const chip = chips[Math.floor(Math.random() * chips.length)];
    log("OFFER via", chip.id);
    click(chip, "rival chip");
    const got = await until(() => first("#dlSheet") || first("#moSign"), 3000);
    if (!got) { glitch("deal-sheet-did-not-open", chip.id); return; }
    if (got.id === "moSign") return; // their own offer came first: the loop answers it
    await sleep(600);
    const dl = $("#dlSheet");
    const theirs = vis('.dl-item[data-add="get"][data-kind="deed"]', dl).filter((x) => !x.classList.contains("is-off") && !x.classList.contains("is-in"));
    const mine = vis('.dl-item[data-add="give"][data-kind="deed"]', dl).filter((x) => !x.classList.contains("is-off") && !x.classList.contains("is-in"));
    if (theirs.length) {
      click(theirs[Math.floor(Math.random() * theirs.length)], "their deed"); await sleep(400);
      const cashIt = first('.dl-item[data-add="give"][data-kind="cash"]', dl); if (cashIt) { click(cashIt, "my cash"); await sleep(400); }
      const amt = first('[data-amt^="give"]', dl); if (amt) { typeInto(amt, Math.max(50, Math.min(Math.floor(cash() / 100 / 3), 400))); await sleep(400); }
    } else if (mine.length) {
      click(mine[0], "my deed"); await sleep(400);
      const cashIt = first('.dl-item[data-add="get"][data-kind="cash"]', dl); if (cashIt) { click(cashIt, "their cash"); await sleep(400); }
    }
    shotOnce("deal_sheet");
    const send = first("#dlSend", dl);
    if (send && enabled(send)) {
      const v0 = sv().version;
      click(send, "send by tube");
      if (await waitVersion(v0, 5000)) { S.m2.offersSent++; S.offers++; await sleep(900); shotOnce("deal_sent"); }
      else glitch("deal-send-no-effect", ($("#dlErr", dl) || {}).textContent || "");
    } else log("DEAL sheet greyed:", ($("#dlPv", dl) || {}).textContent);
    if (visible($("#dlSheet"))) { const c = first("#dlCancel"); if (c) click(c, "deal cancel"); await sleep(500); }
  }

  async function markerRoutine() {
    const marks = vis("#evLayer > *");
    if (!marks.length) return;
    log("MARKER", desc(marks[0]));
    click(marks[0], "event marker");
    if (!(await until(streetOpen, 4000))) { glitch("street-did-not-open", desc(marks[0])); return; }
    await sleep(1200);
    shotOnce("street");
    // the street card's own keys (a crisis card's answers, or the marker's Docket lines): sometimes press one in place
    const keys = vis('#stCard .ll-act[id^="sta-"]').filter((k) => /^sta-\d+$/.test(k.id) && enabled(k));
    if (keys.length && Math.random() < 0.5) {
      const k = keys[Math.floor(Math.random() * keys.length)];
      const cx = !!$("#stCard.has-cx");
      const v0 = sv().version;
      click(k, "street key"); log("STREET key", cx ? "(crisis)" : "", k.textContent.trim().slice(0, 50));
      if (await until(() => sv().version !== v0 || first("#tpClose"), 5000)) { S.m2.streetKeys = (S.m2.streetKeys || 0) + 1; await sleep(900); shotOnce(cx ? "street_crisis_answered" : "street_key"); }
      else glitch("street-key-no-effect", `${k.id} ${k.textContent.trim().slice(0, 50)} pv=${(($("#stPv") || {}).textContent || "").slice(0, 80)}`);
      if (!streetOpen()) return;
    }
    const b = first("#stBack");
    if (Math.random() < 0.5 && b) click(b, "back to city"); else await press("Escape");
    if (!(await until(() => !streetOpen(), 4000))) glitch("street-did-not-close", "Back / Esc");
  }

  async function pauseRoutine() {
    log("PAUSE");
    if (Math.random() < 0.5) await press("Escape"); else { const mb = first("#menuBtn"); if (mb) click(mb, "menu"); }
    const res = await until(() => first("#qzPl-resume"), 3000);
    if (!res) { glitch("pause-did-not-open", "Esc / menu"); return; }
    await sleep(500);
    shotOnce("pause");
    const save = first("#qzPl-save");
    if (save) { click(save, "save"); await sleep(1200); shotOnce("pause_saved"); }
    const set = first("#qzPl-settings");
    if (set) {
      click(set, "settings"); await sleep(800);
      shotOnce("settings");
      const done = first("#qzSetDone"); if (done) { click(done, "settings done"); await sleep(600); }
    }
    const r = first("#qzPl-resume");
    if (r) click(r, "resume"); else await press("Escape");
    await sleep(600);
    if (first("#qzPl-resume")) { await press("Escape"); await sleep(500); }
    if (first("#qzPl-resume")) glitch("pause-did-not-close", "Resume / Esc");
  }
  const once = new Set();
  const shotOnce = (tag) => { if (once.has(tag)) return; once.add(tag); shot(tag); };

  // ------------------------------------------------------------------ the loop
  let lastIdle = 0, offTurnN = 0;
  let lastQ = 0, lastTurn = -1, myTurns = 0, pausedOnce = false, lastOffTurn = -1, offTurnNow = false;
  const m2Last = {};
  const M2R = [
    { k: "money", every: "moneyEvery", fn: () => moneyRoutine() },
    { k: "market", every: "marketEvery", fn: () => marketRoutine() },
    { k: "hall", every: "hallEvery", fn: () => hallRoutine() },
    { k: "term", every: "termEvery", fn: () => terminalRoutine(false) },
    { k: "post", every: "postEvery", fn: () => postRoutine() },
  ];
  let spaced = false;
  let need = null; // when the game started needing a control and none was found
  let needKey = "";
  let lastPick = { k: "", n: 0, v: -1 };
  let lastVersion = -1, lastVersionAt = performance.now();

  async function main() {
    const ok = await until(() => window.__game && document.documentElement.dataset.game === "ready" && window.__game.view, CFG.startWaitMs, 100);
    if (!ok) { log("FATAL game did not start", document.documentElement.dataset.game); S.errors++; ctl({ done: true, code: 4 }); return; }
    g = window.__game;
    me = g.queue.seat || g.source.seat;
    const v0 = av();
    log("START", CFG.name, "seats", v0.state.seats.map((s) => `${s.id}:${s.name}(${s.kind})`).join(" "), "cash", fl(cash(v0)), "Q", v0.state.clock.quarter);
    g.bus.on("refused", (r) => { S.refusals.push({ t: ts(), q: curQ(), type: r.action.type, code: r.code, msg: r.message, offTurn: offTurnNow }); log("REFUSED", offTurnNow ? "(off-turn)" : "", r.action.type, r.code, r.message); });
    g.bus.on("notice", (n) => { S.notices.push(n.text); log("NOTICE", n.kind || "", n.text); });
    if (CFG.pace && g.settings.pace !== CFG.pace) g.setSetting("pace", CFG.pace);
    shot("start");
    // every card that comes and goes (which decision or letter, from data-key), for the log
    try {
      const mo = momentsRoot();
      if (mo) new MutationObserver((ms) => { for (const m of ms) { m.addedNodes.forEach((n) => n.dataset && n.dataset.key && log("CARD +", n.dataset.key)); m.removedNodes.forEach((n) => n.dataset && n.dataset.key && log("CARD -", n.dataset.key)); } }).observe(mo, { childList: true });
    } catch (e) {}
    const H = window.__BOTHOOK || {};
    const api = { g, me, S, CFG, log, sleep, until, click, press, hold, typeInto, first, vis, visible, enabled, desc, $, $$, shot, shotOnce, glitch, sv, av, cash, fl, mine, myTurn, settled, waitVersion, choose, bookAt, closeBook, stampSheet,
      routines: { offer: offerRoutine, terminal: terminalRoutine, market: marketRoutine, hall: hallRoutine, money: moneyRoutine, post: postRoutine, pause: pauseRoutine, book: bookRoutine } };
    window.__bot.api = api;
    if (H.start && (await H.start(api)) === "stop") return;
    while (true) {
      await sleep(CFG.tick);
      if (CFG.deadline && performance.now() - T0 > CFG.deadline * 1000) { log("DEADLINE reached at Q" + curQ()); S.end = { how: "deadline", q: curQ() }; break; }
      const s = sv();
      if (!s) continue;
      if (s.version !== lastVersion) { lastVersion = s.version; lastVersionAt = performance.now(); }
      const q = s.state.clock.quarter;
      if (q !== lastQ) {
        if (lastQ) S.quarters++;
        lastQ = q;
        const st0 = s.state;
        const alive = st0.seats.filter((x) => x.status === "active").length;
        log(`QUARTER ${q} (Y${st0.clock.year} Q${st0.clock.quarterOfYear}) cash ${fl(cash(s))} alive ${alive} version ${s.version}`);
        if (q <= 2 || q % 8 === 0) shot("q" + q);
      }
      if (q > CFG.maxQ && s.state.status === "playing") { log("CAP reached Q" + q); S.end = { how: "cap", q }; break; }
      scan();
      const over = s.state.status === "over" && g.queue.length === 0 && !g.queue.busy; // the end shows once the queue has played out
      let pick = choose();
      if (pick && pick.end) {
        // the end screens: step through to the honours, then stop
        const res = s.state.result || {};
        await sleep(1500);
        shot("end_" + (S.end ? "next" : "gazette"));
        const lab = (pick.el.textContent || "").trim();
        if (/play again|a new table|back to the title/i.test(lab)) {
          S.end = Object.assign(S.end || {}, { how: "gameOver", q, winner: res.winner, reason: res.reason, netWorth: res.netWorth });
          log("GAME OVER", JSON.stringify({ q, winner: res.winner, reason: res.reason }));
          break;
        }
        S.end = S.end || {};
        click(pick.el, "end next");
        await sleep(1500);
        continue;
      }
      if (over && !pick) {
        if (!need) need = performance.now();
        if (performance.now() - need > 25000) { glitch("end-screen-missing", "the game is over and no end screen control showed"); S.end = { how: "gameOver-no-screen", q, result: s.state.result }; break; }
        continue;
      }
      const waiting = mine(s) || g.queue.holding;
      if (!pick || pick.wait) {
        // rivals' turns: Space skips
        const watchThis = CFG.watchProb && ((s.state.turn.turnNumber * 2654435761) % 1000) / 1000 < CFG.watchProb;
        // off-turn: the Bourse is open on other players' turns (the engine is in a rival's desk phase right now)
        const tn = s.state.turn.turnNumber;
        if (CFG.offTurnEvery && !mine(s) && !g.queue.holding && s.state.status === "playing" && s.state.turn.active !== me && /^(desk|resolve)$/.test(s.state.turn.phase) && tn !== lastOffTurn && tn % CFG.offTurnEvery === 0 && !$$("[data-ll-panel]").some((p) => visible(p) && !p.closest("#hud") && !p.closest("#board"))) {
          lastOffTurn = tn; offTurnNow = true;
          // off-turn: the Terminal, or Book III's order slip, in turn
          try { if (CFG.offTurnMarket && offTurnN++ % 2 === 1) await marketRoutine(true); else await terminalRoutine(true); } finally { offTurnNow = false; }
          continue;
        }
        if (H.idle && !g.queue.holding && performance.now() - lastIdle > CFG.idleEvery) { lastIdle = performance.now(); if ((await H.idle(api, s)) === "stop") return; }
        if (!mine(s) && !g.queue.holding && CFG.skip && !watchThis && (g.queue.busy || g.queue.length) && (av() && av().state.status === "playing")) { await press(" ", 40); continue; }
        if (waiting && settled() || g.queue.holding) {
          // what the game waits on (a new decision restarts the count: one auction ending as the next one opens)
          const nk = (s.state.pending || []).map((p) => p.id).join(",") + "|" + s.waitingFor + "|" + s.state.turn.turnNumber;
          if (!need || nk !== needKey) { need = performance.now(); needKey = nk; }
          const benign = pick && /press-room|gazette-reading|auction-waiting-room|auction-countdown/.test(pick.wait || "");
          const waited = (performance.now() - need) / (benign ? 4 : 1);
          if (g.queue.holding && waited > CFG.stuckMs / 2 && !spaced) { spaced = true; log("HOLDING with no control: pressing Space", diag(pick)); await press(" ", 90); continue; }
          if (waited > CFG.stuckMs) {
            const d = diag(pick);
            S.stuck.push({ t: ts(), q, d });
            log("STUCK", d);
            shot("stuck");
            await recover();
            need = null; spaced = false;
          }
        } else { need = null; spaced = false; }
        // a long silence with nothing to do
        if (performance.now() - lastVersionAt > 90000 && s.state.status === "playing") { log("STALL no new version for 90s", diag(pick)); shot("stall"); S.stuck.push({ t: ts(), q, d: "stall " + diag(pick) }); lastVersionAt = performance.now(); await recover(); }
        continue;
      }
      need = null;
      // routines at the start of my own turn, before rolling
      if (pick.phase === "roll" && settled() && myTurn() && s.state.turn.turnNumber !== lastTurn) {
        lastTurn = s.state.turn.turnNumber;
        myTurns++; S.turns++;
        if (H.turn && (await H.turn(api, myTurns)) === "stop") return;
        if (vis(".mo-panel").length) { /* a card came up meanwhile: answer it first */ } else {
        if (!pausedOnce && q >= CFG.pauseAtQ) { pausedOnce = true; await pauseRoutine(); continue; }
        if (myTurns % CFG.bookEvery === 0) { await bookRoutine(); continue; }
        if (myTurns % CFG.offerEvery === 0) { await offerRoutine(); continue; }
        if (myTurns % CFG.markerEvery === 0) { await markerRoutine(); continue; }
        // the M2 routines: at most one a turn, each once its interval (in own turns) has passed since it last ran
        const due = M2R.filter((r) => CFG[r.every] && myTurns - (m2Last[r.k] ?? 0) >= CFG[r.every]).sort((a, b) => (m2Last[a.k] ?? 0) - (m2Last[b.k] ?? 0))[0];
        if (due) { m2Last[due.k] = myTurns; await due.fn(); continue; }
        }
      }
      if (pick.key) { await press(pick.key); await sleep(300); continue; }
      // the same control pressed again and again with nothing happening
      const k = pick.why + "|" + (pick.el.id || desc(pick.el));
      if (lastPick.k === k && lastPick.v === s.version) lastPick.n++;
      else lastPick = { k, n: 1, v: s.version };
      if (lastPick.n > 8) {
        const d = `pressing ${k} ${lastPick.n} times changed nothing; ${diag(pick)}`;
        S.ineffective.push({ t: ts(), q, d });
        try { const sv0 = localStorage.getItem("ll.continue"); if (sv0) { const a0 = document.createElement("a"); a0.href = URL.createObjectURL(new Blob([sv0], { type: "application/json" })); a0.download = "ineffective-" + s.version + ".json"; document.body.appendChild(a0); a0.click(); a0.remove(); } } catch (e) {}
        log("INEFFECTIVE", d);
        shot("ineffective");
        await recover();
        lastPick.n = 0;
        continue;
      }
      if (pick.kind === "buy") S.bought++;
      if (pick.kind === "counter") S.m2.counters++;
      if (pick.kind === "dealSend") S.m2.offersSent++;
      if (pick.kind === "rescue") S.rescues++;
      if (pick.phase === "roll" && Math.random() < 0.5) {
        // hold Space to rattle the cup, release to roll
        await press(" ", 350);
      } else click(pick.el, pick.why);
      if (CFG.verbose) log("ACT", pick.why, pick.el.id || "", (pick.el.textContent || "").trim().split(/\s+/).join(" ").slice(0, 40));
      count(pick.why);
      await sleep(pick.phase ? 250 : 350);
    }
    finish();
  }

  function diag(pick) {
    const v = sv(), a = av();
    const pend = (v.state.pending || []).map((p) => `${p.kind}[${p.seats.join(",")}]`).join(" ");
    const act = $("#act");
    const panels = $$("[data-ll-panel], .ll-moment").filter(visible).map(desc).join(",");
    const tp = g.desk && g.desk.top && g.desk.top();
    const actEl = $("#act"); let bk = "-"; try { bk = JSON.stringify(window.__boardKey && window.__boardKey()); if (window.__board && window.__board.streetOpen) bk += " streetState=" + JSON.stringify(window.__board.streetState()); } catch (e) {}
    const keyAttrs = actEl ? `cls=${actEl.className} busy=${actEl.getAttribute("aria-busy")} guard=${actEl.dataset.guard} dis=${actEl.getAttribute("aria-disabled")} board=${bk}` : "-";
    return `${keyAttrs} top=${tp ? (tp.el.id || tp.el.className) + "/" + tp.state + "/" + tp.kind + "/vis:" + visible(tp.el) : "-"} waitingOn=${v.waitingOn.join(",")} for=${v.waitingFor} phase=${v.state.turn.phase} active=${v.state.turn.active} pending=${pend || "-"} answers=${(v.answers || []).map((x) => x.type).join(",") || "-"} docket-live=${(v.docket || []).filter((d) => d.available !== false).map((d) => d.action.type).slice(0, 8).join(",")} q.len=${g.queue.length} busy=${g.queue.busy} holding=${g.queue.holding} appliedV=${a && a.version} srcV=${v.version} key=${act ? act.dataset.phase + "/" + act.style.display + "/" + (act.textContent || "").trim().slice(0, 30) : "-"} panels=${panels || "-"} pick=${pick ? JSON.stringify({ why: pick.why, wait: pick.wait }) : "none"}`;
  }

  /** Unstick the game the way the harness can (counted as a failure): Esc, then a direct answer. */
  async function recover() {
    S.rescued++;
    if (g.desk && g.desk.top && g.desk.top()) { await press("Escape"); await sleep(400); } // (Esc with nothing open is the pause menu)
    const v = sv();
    if (!mine(v)) return;
    const a = (v.answers || [])[0] || ((v.docket || []).find((d) => d.available !== false && /core\/(roll|endTurn)/.test(d.action.type)) || {}).action;
    if (a) { log("RECOVER proposing", a.type); const r = await g.propose(a); log("RECOVER result", JSON.stringify(r)); }
  }

  function finish() {
    log("SUMMARY", window.__bot.summary());
    shot("final");
    setTimeout(() => ctl({ done: true, code: 0 }), 1500);
  }

  if (/play\.html$/.test(location.pathname)) main().catch((e) => { log("BOT CRASH", e && e.stack); S.errors++; ctl({ done: true, code: 5 }); });
  else if (window.__BOTPAGE) window.__BOTPAGE({ log, ctl, sleep, until, click, press, visible, first, vis, shot });
})();
