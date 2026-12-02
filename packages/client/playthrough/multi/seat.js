/* One person at a LAN table, for ../bot.js (prepended to it): the host's title → Play with Friends → Host on this Mac →
   Charter Office flow, the lobby (host: the AI rivals and their difficulty, then Begin once everyone is seated;
   a friend: name, Ring, take a chair), then the scripted moments of the scenario (CFG.tasks) on top of the bot's own
   play. Everything is done by real clicks and keys on the real controls; the view is read only to decide.
   CFG: role "host"|"join", player (the name typed), people (how many sit), ai, difficulty, tasks: [{do, turn?, q?, ...}]. */
(function () {
  const CFG = window.__BOTCFG || {};
  const ss = { get: (k) => sessionStorage.getItem("mp." + k), set: (k, v) => sessionStorage.setItem("mp." + k, typeof v === "string" ? v : JSON.stringify(v)) };
  const ctl = (m) => { try { window.webkit.messageHandlers.ctl.postMessage(m); } catch (e) {} };
  const say = (...a) => ctl({ log: "[seat " + CFG.name + "] " + a.join(" ") });
  const fail = (w) => say("FAIL", w);
  const pass = (w) => say("PASS", w);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let shotN = 0;
  const shot = (tag) => ctl({ shot: `${CFG.shots}/${CFG.name}_r${CFG.run || 0}_mp${String(++shotN).padStart(2, "0")}_${tag}.png` });
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  function visible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const s = getComputedStyle(e); if (s.display === "none" || s.visibility === "hidden") return false; }
    return true;
  }
  const first = (s, r) => $$(s, r).find(visible) || null;
  async function until(fn, ms, step = 100) { const t = performance.now(); while (performance.now() - t < ms) { try { const v = fn(); if (v) return v; } catch (e) {} await sleep(step); } return null; }
  function click(el, why) {
    const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
    let t = document.elementFromPoint(x, y);
    if (!t || !(t === el || el.contains(t))) { say("GLITCH occluded:", why, "is under", t && (t.id || t.className)); t = el; }
    const o = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, buttons: 1, pointerId: 1, pointerType: "mouse", isPrimary: true, view: window, detail: 1 };
    t.dispatchEvent(new PointerEvent("pointerdown", o)); t.dispatchEvent(new MouseEvent("mousedown", o)); o.buttons = 0;
    t.dispatchEvent(new PointerEvent("pointerup", o)); t.dispatchEvent(new MouseEvent("mouseup", o)); t.dispatchEvent(new MouseEvent("click", o));
    say("click", why);
  }
  async function press(k, target) { const o = { key: k, code: k, bubbles: true, cancelable: true }; (target || document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", o)); await sleep(80); (target || document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keyup", o)); }
  function type(input, text) { input.focus(); input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); }
  const die = (code, why) => { fail(why); ctl({ done: true, code }); };
  const DIFF = { Clerk: "easy", Broker: "normal", Magnate: "hard", Tycoon: "master", easy: "easy", normal: "normal", hard: "hard", master: "master" };

  // ------------------------------------------------------------------ the title (the host, on the Mac app)
  if (CFG.role === "host") window.__BOTPAGE = async () => {
    if (ss.get("titled")) { say("title page again: stop"); return; }
    await sleep(2500);
    shot("title");
    await press("Enter");
    const fr = await until(() => first("#pl-friends"), 8000);
    if (!fr) return die(6, "menu did not appear");
    await sleep(1200);
    click(fr, "Play with Friends");
    const host = await until(() => first("#pl-host"), 8000);
    if (!host) return die(6, "no Host plaque (Tauri seen: " + !!window.__TAURI__ + ")");
    await sleep(1500);
    say("Friends plaques:", $$("#fplaques .plaque b").map((b) => b.textContent).join(" | "));
    click(host, "Host on this Mac");
    await until(() => first("#hostGo"), 4000);
    await sleep(800);
    click(first("#hostGo"), "To the Charter Office");
    const name = await until(() => first("#nameInput"), 8000);
    if (!name) return die(6, "charter form I did not appear");
    await sleep(800);
    type(name, CFG.player);
    await sleep(300);
    click(first("#stampBtn0"), "stamp I");
    if (!(await until(() => first("#stampBtn1"), 6000))) return die(6, "form II did not appear");
    await sleep(900);
    shot("charter_II");
    click(first("#stampBtn1"), "stamp II");
    if (!(await until(() => first("#stampBtn2"), 6000))) return die(6, "form III did not appear");
    await sleep(900);
    shot("charter_III");
    click(first("#stampBtn2"), "stamp III");
    const begin = await until(() => { const b = first("#beginBtn"); return b && !b.disabled && b; }, 8000);
    if (!begin) return die(6, "Gazette Begin did not enable");
    say("charter terms", JSON.stringify(window.__title && window.__title.charterTerms ? window.__title.charterTerms() : null));
    ss.set("titled", "1");
    shot("gazette");
    click(begin, "Begin");
  };

  // ------------------------------------------------------------------ the lobby (play.html)
  async function lobby() {
    const room = await until(() => first(".mp-lobby") || (document.documentElement.dataset.game === "ready" && "ready"), 30000);
    if (room === "ready") { say("no lobby: straight into the game (resume)", location.href); return; }
    if (!room) return die(7, "no lobby on " + location.href);
    say("lobby at", location.href);
    if (CFG.role === "host") {
      const ok = await until(() => first('.mp-lobby [data-f="begin"]'), 20000);
      if (!ok) return die(7, "host lobby never showed Begin: " + ($(".mp-lobby") || {}).innerText);
      await sleep(1200);
      const code = ($(".tx-codeshow__face") || {}).dataset?.code;
      say("CODE", code, "link", ($('[data-f="link"]') || {}).textContent);
      ctl({ log: "ROOMCODE " + code });
      const n = () => Number(($('[data-f="rivalsN"]') || {}).textContent);
      say("AI rivals at open:", n(), "line:", ($(".mp-effect") || {}).textContent);
      for (let i = 0; i < 10 && n() !== CFG.ai; i++) {
        const k = first(`[data-rivals="${n() < CFG.ai ? 1 : -1}"]`);
        if (!k) break;
        const was = n();
        click(k, "AI rivals " + (n() < CFG.ai ? "+1" : "-1"));
        await until(() => n() !== was, 4000);
        await sleep(400);
      }
      n() === CFG.ai ? pass(`host set ${CFG.ai} AI rivals`) : fail(`AI rivals at ${n()}, wanted ${CFG.ai}`);
      if (CFG.ai > 0) {
        const d = first(`[data-diff="${DIFF[CFG.difficulty] || "normal"}"]`);
        if (d && d.getAttribute("aria-checked") !== "true") { click(d, "difficulty " + CFG.difficulty); await sleep(800); }
        const on = first("[data-diff][aria-checked=true]");
        on && on.dataset.diff === (DIFF[CFG.difficulty] || "normal") ? pass("difficulty " + on.textContent) : fail("difficulty not set: " + (on && on.dataset.diff));
      }
      shot("host_lobby_open");
      const want = CFG.people || 4;
      let seated = 0;
      for (let i = 0; i < 900; i++) {
        try { const j = await (await fetch(`/api/rooms/${code}`, { cache: "no-store" })).json(); seated = j.seats.filter((s) => s.claimed).length; } catch (e) {}
        if (seated >= want) break;
        await sleep(1000);
      }
      if (seated < want) return die(7, `only ${seated} seated`);
      await sleep(2000);
      say("seated", seated, "begin line:", ($(".mp-effect") || {}).textContent);
      shot("host_lobby_full");
      const b = first('.mp-lobby [data-f="begin"]');
      if (!b || b.getAttribute("aria-disabled") === "true") return die(7, "Begin greyed: " + ($(".mp-effect") || {}).textContent);
      try { ctl({ log: "LLROOM " + localStorage.getItem("ll.room") }); } catch (e) {}
      click(b, "Begin the game");
      return;
    }
    const nm = await until(() => first("#mpName") || first("[data-claim]"), 20000);
    if (!nm) return die(7, "join form never appeared: " + ($(".mp-lobby") || {}).innerText);
    if (nm.id === "mpName") {
      const codeIn = $("#mpCode");
      say("join form: code prefilled", codeIn && codeIn.value);
      await sleep(900);
      type(nm, CFG.player);
      await sleep(400);
      click(first('[data-f="ring"]'), "Ring the table");
    }
    const take = await until(() => first(".mp-lobby [data-claim]"), 15000);
    if (!take) return die(7, "no chair to take: " + ($(".mp-lobby") || {}).innerText);
    await sleep(900);
    click(take, "Take this chair");
    const seated = await until(() => { const e = first(".mp-lobby .mp-effect"); return e && /Seated in Chair/.test(e.textContent) && e; }, 10000);
    seated ? pass("seated: " + seated.textContent) : fail("not seated");
    await sleep(800);
    shot("lobby_seated");
    try { ctl({ log: "LLROOM " + localStorage.getItem("ll.room") }); } catch (e) {}
  }
  if (/play\.html$/.test(location.pathname) && !ss.get("ingame")) lobby().catch((e) => die(8, "lobby crash " + (e && e.stack)));

  // ------------------------------------------------------------------ in game: the scenario's moments
  const done = new Set(JSON.parse(ss.get("done") || "[]"));
  const markDone = (id) => { done.add(id); ss.set("done", JSON.stringify([...done])); ctl({ log: "MPDONE " + JSON.stringify([...done]) }); };
  const tasks = (CFG.tasks || []).map((t, i) => Object.assign({ id: t.id || `${t.do}#${i}` }, t));
  const results = [];
  const tries = (id) => { const n = Number(ss.get("try." + id) || 0) + 1; ss.set("try." + id, String(n)); return n; };
  const note = (id, ok, detail) => { results.push({ id, ok, detail }); (ok ? pass : fail)(`${id}: ${detail}`); };

  const st = (A) => A.sv().state;
  const seatName = (A, s) => (st(A).seats.find((x) => x.id === s) || {}).name || s;
  const contracts = (A) => ((st(A).modules.contracts || {}).contracts) || {};
  const chipOf = (A, s) => A.first("#chip" + Number(String(s).slice(1)));
  const deedsOf = (A, s) => st(A).lots.filter((l) => l.owner === s).map((l) => l.square);

  /** Open the deal sheet with a seat from its chip (their open offer to me comes first: "Your own offer" → the slip). */
  async function openSheet(A, to, viaSlip = false) {
    const chip = chipOf(A, to);
    if (!chip) { say("no chip for", to); return null; }
    A.click(chip, "chip " + seatName(A, to));
    const got = await A.until(() => A.first("#dlSheet") || A.first("#moSend") || A.first("#moSign") || A.first("#moLater"), 4000);
    if (!got) { A.glitch("deal-sheet-did-not-open", to); return null; }
    if (got.id === "moSign" || got.id === "moLater") {
      // their offer to me is shown first: "Your own offer" leads on to the offer slip
      const own = A.first("#moLater");
      if (!own || !/own offer/i.test(own.textContent)) { say("their card shows, no 'Your own offer':", own && own.textContent); return null; }
      await A.sleep(500);
      A.click(own, "Your own offer");
      if (!(await A.until(() => A.first("#moSend"), 3000))) { A.glitch("offer-slip-did-not-open", to); return null; }
    }
    if (A.first("#moSend")) {
      if (viaSlip) return "slip";
      const more = A.first("#moMore");
      if (!more) return null;
      A.click(more, "More terms…");
      if (!(await A.until(() => A.first("#dlSheet"), 3000))) { A.glitch("deal-sheet-did-not-open", "More terms"); return null; }
    }
    if (viaSlip) return "sheet"; // the chip went straight to the deal sheet
    await A.sleep(700);
    return "sheet";
  }

  const dl = () => document.getElementById("dlSheet");
  const item = (A, side, kind, pick) => { const xs = A.vis(`.dl-item[data-add="${side}"][data-kind="${kind}"]`, dl()).filter((x) => !x.classList.contains("is-off") && !x.classList.contains("is-in")); return pick ? pick(xs) : xs[0]; };
  async function setField(A, el, value, why) { if (!el) { say("no field for", why); return false; } A.typeInto(el, value); await A.sleep(450); return true; }
  const termField = (A, f) => { const xs = A.vis(`[data-term][data-f="${f}"]`, dl()); return xs[xs.length - 1] || null; };

  async function sendSheet(A, id) {
    const send = A.first("#dlSend", dl());
    const pv = (A.$("#dlPv", dl()) || {}).textContent || "";
    A.shotOnce("sheet_" + id);
    if (!send || !A.enabled(send)) {
      const why = "Send greyed: " + pv.replace(/\s+/g, " ").slice(0, 200);
      const c = A.first("#dlCancel"); if (c) A.click(c, "cancel");
      // the engine's reason may pass (in the Debtors' Gaol this turn, no cash yet): try again on a later turn
      if (tries(id) < 4) { say("RETRY", id, why); return "again"; }
      note(id, false, why); return false;
    }
    const v0 = A.sv().version, n0 = Object.keys(contracts(A)).length;
    A.click(send, "send by tube");
    const ok = await A.until(() => A.sv().version !== v0 && Object.keys(contracts(A)).length >= n0, 6000);
    await A.sleep(900);
    const err = (A.$("#dlErr") || {}).textContent || "";
    if (A.visible(dl())) { const c = A.first("#dlCancel") || A.first("#dlClose"); if (c) A.click(c, "close sheet"); await A.sleep(400); }
    note(id, !!ok && !err, ok ? "sent: " + pv.replace(/\s+/g, " ").slice(0, 160) : "no effect " + err);
    return !!ok;
  }

  const T = {
    /** Buy one of their deeds for cash (or sell them one of mine), through the deal sheet. */
    async deal(A, t) {
      if (!(await openSheet(A, t.to))) return note(t.id, false, "no sheet");
      const theirs = item(A, "get", "deed"), mine = item(A, "give", "deed");
      if (theirs && t.side !== "sell") {
        A.click(theirs, "their deed"); await A.sleep(400);
        A.click(item(A, "give", "cash") || theirs, "my cash"); await A.sleep(400);
        await setField(A, A.first('[data-amt^="give"]', dl()), t.cash ?? 150, "cash");
      } else if (mine) {
        A.click(mine, "my deed"); await A.sleep(400);
        A.click(item(A, "get", "cash") || mine, "their cash"); await A.sleep(400);
        await setField(A, A.first('[data-amt^="get"]', dl()), t.cash ?? 120, "cash");
      } else {
        // nobody holds a deed yet: cash for a share of the rent later is not possible; ask a small sum for nothing
        A.click(item(A, "get", "cash"), "their cash"); await A.sleep(400);
        await setField(A, A.first('[data-amt^="get"]', dl()), 20, "cash");
      }
      return (await sendSheet(A, t.id)) === "again" ? "again" : undefined;
    },
    /** The offer slip (reached from their chip while their own offer to me is open: "Your own offer"). */
    async slip(A, t) {
      const how = await openSheet(A, t.to, true);
      if (how !== "slip") { note(t.id, false, "the slip did not open (" + how + ")"); const c = A.first("#dlCancel"); if (c) A.click(c, "cancel"); return; }
      await A.sleep(600);
      const sell = A.first('.mo-chip[data-mode="sell"]'), buy = A.first('.mo-chip[data-mode="buy"]');
      if (deedsOf(A, t.to).length && buy) { A.click(buy, "Buy their deed"); } else if (sell) A.click(sell, "Sell them one of yours");
      await A.sleep(500);
      const d = A.first(".mo-deed"); if (d) { A.click(d, "the deed"); await A.sleep(300); }
      const pr = A.first("#moPrice"); if (pr) { A.typeInto(pr, t.cash ?? 140); await A.sleep(500); }
      A.shotOnce("slip_" + t.id);
      const send = A.first("#moSend");
      if (!send || !A.enabled(send)) { note(t.id, false, "slip Send greyed: " + (send && (send.dataset.tagWhy || send.getAttribute("data-tip-d"))) + " " + ((A.$(".mo-err") || {}).textContent || "")); const c = A.first("#moCancel"); if (c) A.click(c, "cancel"); return; }
      const v0 = A.sv().version;
      A.click(send, "Send (slip)");
      const ok = await A.waitVersion(v0, 6000);
      note(t.id, !!ok, ok ? "slip sent" : "slip send had no effect " + ((A.$(".mo-err") || {}).textContent || ""));
      await A.sleep(800);
    },
    /** A player loan: they lend me cash, repaid over quarters, one of my deeds pledged as security. */
    async loan(A, t) {
      if (!(await openSheet(A, t.to))) return note(t.id, false, "no sheet");
      const add = A.first('[data-addterm="loan"]', dl());
      if (!add) return note(t.id, false, "no + Loan");
      A.click(add, "+ Loan"); await A.sleep(600);
      await setField(A, termField(A, "lender"), t.to, "lender");
      await setField(A, termField(A, "principal"), t.principal ?? 300, "principal");
      await setField(A, termField(A, "rateBp"), t.rate ?? 8, "rate");
      await setField(A, termField(A, "term"), t.term ?? 4, "term");
      const me = A.me;
      // the Pledge tab shows on a holding the pointer is over (or that has the focus): bring one of mine forward
      const mineItem = A.vis(`.dl-pf--mine .dl-item[data-kind="deed"], .dl-pf--mine .dl-item[data-kind="shares"]`, dl()).find((x) => !x.classList.contains("is-off") && !x.classList.contains("is-in") && x.querySelector(".dl-pledge"));
      // (the sheet redraws whenever the table moves on, so the holding is looked up again after the focus)
      const key = mineItem && (mineItem.dataset.sq ? `[data-sq="${mineItem.dataset.sq}"]` : `[data-ticker="${mineItem.dataset.ticker}"]`);
      let pl = null;
      for (let i = 0; i < 4 && key && !pl; i++) {
        const it = A.$(`.dl-pf--mine .dl-item${key}`, dl());
        if (!it) break;
        it.focus(); await A.sleep(150);
        const again = A.$(`.dl-pf--mine .dl-item${key}`, dl());
        pl = again && again.contains(document.activeElement) ? again.querySelector(".dl-pledge") : null;
      }
      if (pl) say("the Pledge tab shows:", getComputedStyle(pl).opacity);
      if (pl) { A.click(pl, "Pledge " + (pl.closest(".dl-item") || {}).textContent.replace(/\s+/g, " ").trim().slice(0, 40)); await A.sleep(500); } else say("FAIL nothing of mine to pledge");
      const sec = (A.$(".dl-sec", dl()) || {}).textContent || "";
      say(sec ? "security on the sheet: " + sec.replace(/\s+/g, " ").trim() : "no security on the sheet");
      return (await sendSheet(A, t.id)) === "again" ? "again" : undefined;
    },
    /** A handshake: they hand me cash now, I pay them back later (each payment made by its payer, on their own turn). */
    async handshake(A, t) {
      if (!(await openSheet(A, t.to))) return note(t.id, false, "no sheet");
      A.click(item(A, "get", "cash"), "their cash"); await A.sleep(400);
      await setField(A, A.first('[data-amt^="get"]', dl()), t.cash ?? 100, "cash");
      const add = A.first('[data-addterm="pay"]', dl());
      if (!add) return note(t.id, false, "no + Later payment");
      A.click(add, "+ Later payment"); await A.sleep(600);
      await setField(A, termField(A, "from"), A.me, "who pays");
      await setField(A, termField(A, "cents"), t.repay ?? 110, "amount");
      const q = termField(A, "n");
      if (q) { const opts = [...q.options].map((o) => o.value); await setField(A, q, opts[Math.min(t.after ?? 0, opts.length - 1)], "quarter"); }
      const hand = A.first('#dlReg [data-value="hand"]', dl());
      if (hand) { A.click(hand, "Handshake"); await A.sleep(500); }
      return (await sendSheet(A, t.id)) === "again" ? "again" : undefined;
    },
    /** The Post: an obligation due from me (a handshake's payment), performed by its payer. */
    async perform(A, t) {
      const due = () => Object.values(contracts(A)).some((c) => c.status === "active" && (c.dues || []).some((d) => d.status === "open" && d.obligor === A.me));
      const live = (A.sv().docket || []).filter((d) => d.action.type === "contracts/perform" && d.available !== false);
      if (!live.length) { if (!t.quiet) say("perform: nothing due yet (open dues:", due(), ")"); return "again"; }
      await A.press("p");
      const post = await A.until(() => A.first("#dlPost"), 4000);
      if (!post) return note(t.id, false, "the Post did not open");
      await A.sleep(700);
      const env = A.vis("#dlPost .dl-env").find((e) => /Due from you/i.test(e.textContent));
      if (!env) { A.shotOnce("post_no_due"); note(t.id, false, "no 'Due from you' letter although the Docket offers " + live.map((d) => d.label).join("; ")); await A.press("Escape"); return; }
      A.click(env, "Due from you"); await A.sleep(900);
      const btn = A.vis("[data-dl-line]").find((b) => /Perform/i.test(b.textContent) && A.enabled(b));
      A.shotOnce("post_due");
      if (!btn) { note(t.id, false, "no live Perform on the letter"); await A.press("Escape"); return; }
      const v0 = A.sv().version;
      A.click(btn, "Perform");
      const ok = await A.waitVersion(v0, 5000);
      await A.sleep(900);
      A.shotOnce("post_performed");
      note(t.id, !!ok, ok ? "performed: " + live[0].label : "Perform had no effect");
      for (let i = 0; i < 5 && (A.first("#dlPost") || A.first("#dlReader")); i++) { await A.press("Escape"); await A.sleep(400); }
    },
    async stance(A, t) {
      const n0 = A.S.m2.stances, m0 = A.S.m2.motions;
      await A.routines.hall();
      const ok = A.S.m2.stances > n0 || A.S.m2.motions > m0;
      if (!ok && tries(t.id) < 4) { say("RETRY", t.id, "nothing to stand on or table this turn"); return "again"; }
      note(t.id, ok, `stances ${A.S.m2.stances} motions ${A.S.m2.motions}`);
    },
    async borrow(A, t) { const n0 = A.S.m2.borrow; await A.routines.money(); note(t.id, A.S.m2.borrow > n0 || A.S.m2.repay > 0, `borrow ${A.S.m2.borrow} repay ${A.S.m2.repay}`); },
    /** The browser dies: the harness SIGKILLs this window and relaunches it later with the storage it had. */
    async kill(A, t) {
      say("about to be killed at version", A.sv().version, "turn", st(A).turn.turnNumber);
      A.shot("before_kill");
      markDone(t.id);
      await A.sleep(1500);
      ctl({ log: "KILLME " + (t.downMs || 40000) + " " + A.sv().version });
      await new Promise(() => {});
    },
    /** Sit still until the turn clock hands the chair to the AI, then "Take my seat back". */
    async seatBack(A, t) {
      say("sitting still: the turn clock should hand the chair to the AI");
      const letter = await A.until(() => A.first('.mp-letter:not([hidden]) [data-mp="back"]'), t.waitMs || 90000, 200);
      if (!letter) return note(t.id, false, "no seat-back letter");
      await A.sleep(900);
      A.shot("seat_back_letter");
      const src = A.g.source;
      A.click(letter, "Take my seat back");
      const mine = await A.until(() => { const s = src.lobby && src.lobby.seats.find((x) => x.seat === src.seat); return s && s.controller === "player" && !s.idle && s; }, 8000);
      note(t.id, !!mine, mine ? "the chair is mine again" : "seat still " + JSON.stringify(src.lobby && src.lobby.seats.find((x) => x.seat === src.seat)));
    },
    /** The host saves from the pause board (the room's game as a file). */
    async save(A, t) {
      await A.press("Escape");
      let sv = await A.until(() => A.first("#qzPl-save"), 3000);
      if (!sv && !A.first("#qzPl-resume")) { const mb = A.first("#menuBtn"); if (mb) { A.click(mb, "the menu key"); sv = await A.until(() => A.first("#qzPl-save"), 3000); } }
      if (!sv) { A.shot("no_save"); note(t.id, false, "no Save on the pause board: plaques " + A.vis("#qzPlaques .plaque b").map((b) => b.textContent).join(" | ") + "; open panels " + A.vis("[data-ll-panel]").map((p) => p.id || p.className).join(",")); if (A.first("#qzPl-resume")) await A.press("Escape"); return "again"; }
      await A.sleep(600);
      const before = ss.get("dl") || "";
      A.click(sv, "Save");
      const filed = await A.until(() => /Filed/i.test((A.$("#qzPl-save-sub") || {}).textContent || ""), 6000);
      await A.sleep(800);
      A.shot("pause_saved");
      ss.set("savedAt", JSON.stringify({ version: A.sv().version, turn: st(A).turn.turnNumber, q: st(A).clock.quarter }));
      try { localStorage.setItem("mp.savedAt", ss.get("savedAt")); } catch (e) {}
      note(t.id, !!filed, filed ? "saved at version " + A.sv().version + " " + ((A.$("#qzPl-save-sub") || {}).textContent || "") : "Save showed nothing");
      const r = A.first("#qzPl-resume"); if (r) A.click(r, "resume"); await A.sleep(700);
      if (A.first("#qzPl-resume")) await A.press("Escape");
      void before;
    },
    /** The host loads the save back from the room sheet (the file chooser answers with the newest download). */
    async load(A, t) {
      const plate = A.first(".mp-switch");
      if (!plate) return note(t.id, false, "no room plate");
      A.click(plate, "the room plate");
      const ld = await A.until(() => A.first('[data-mp="load"]'), 4000);
      if (!ld) return note(t.id, false, "no Load on the room sheet");
      await A.sleep(700);
      const saved = JSON.parse(ss.get("savedAt") || localStorage.getItem("mp.savedAt") || "null");
      const v0 = A.sv().version, e0 = A.sv().epoch;
      const msg0 = (A.$('[data-mp="msg"]') || {}).textContent || ""; // (a "Loaded" left from an earlier load is not this one's)
      // a file chooser opens only for a real press (a trusted user gesture): the harness clicks natively here
      const r = ld.getBoundingClientRect();
      ctl({ native: [r.left + r.width / 2, r.top + r.height / 2] });
      say("native click: Load a save…");
      const ok = await A.until(() => A.sv().epoch !== e0 || (() => { const m = (A.$('[data-mp="msg"]') || {}).textContent || ""; return m !== msg0 && /Loaded/.test(m); })(), 30000);
      await A.sleep(1500);
      const msg = (A.$('[data-mp="msg"]') || {}).textContent || "";
      A.shot("room_loaded");
      note(t.id, !!ok && (t.endgame || !saved || (A.sv().version >= saved.version && A.sv().version <= saved.version + 3)), `${t.endgame ? "endgame: Q" + st(A).clock.quarter + " " : ""}version ${v0} → ${A.sv().version} (saved ${saved && saved.version}) epoch ${e0} → ${A.sv().epoch}: ${msg}`);
      ctl({ log: "LOADED " + A.sv().version });
      const c = A.first('[data-mp="close"]'); if (c) A.click(c, "close the room sheet"); await A.sleep(500);
      if (A.first(".mp-sheet:not([hidden])")) await A.press("Escape");
    },
    async marker(A) { say("version", A.sv().version); },

    // ---------------------------------------------------------------- rules edition 3 (the Mayoralty, the town economy)
    /** City Hall: the council page, a councillor, Lobby (or Donate): a Docket line that commits at once. */
    async lobby(A, t) {
      if (!(await A.bookAt("hall"))) return retry(t, "the Book did not open at City Hall");
      const ix = await A.until(() => A.first("#ix-hall-council"), 3000);
      if (!ix) { await A.closeBook(); return retry(t, "no Council page in the City Hall index"); }
      A.click(ix, "Council"); await A.sleep(900);
      const rows = A.vis("#clList .cr").filter((r) => !/Vacant/.test(r.textContent));
      let done = false, why = "";
      for (const r of rows.slice(0, 13)) {
        A.click(r, "councillor " + r.id); await A.sleep(600);
        const k = [A.first("#actLobby"), A.first("#actDonate")].filter(Boolean);
        const live = k.find((b) => A.enabled(b));
        if (!live) { why = k.map((b) => b.id + ": " + (b.dataset.tagWhy || "")).join("; ") || "no Lobby/Donate key"; continue; }
        A.shotOnce("hall_councillor_" + t.id);
        const v0 = A.sv().version;
        A.click(live, live.id);
        const ok = await A.waitVersion(v0, 6000);
        await A.sleep(700);
        const pv = ((A.$(".ll-preview", live.closest(".pg") || document) || {}).textContent || "").replace(/\s+/g, " ").slice(0, 160);
        note(t.id, !!ok, ok ? `${live.id} with ${r.id}: ${pv}` : `${live.id} had no effect: ${pv}`);
        done = true;
        break;
      }
      await A.closeBook();
      if (!done) return retry(t, "nobody to lobby: " + why);
    },
    /** The telephone, from City Hall's Scandal page (or Book II's Harbourmaster page): a call placed with the red hold key. */
    async phone(A, t) {
      let opener = null;
      if (await A.bookAt("hall")) {
        const ix = await A.until(() => A.first("#ix-hall-scandal"), 3000);
        if (ix) { A.click(ix, "Scandal and reputation"); await A.sleep(900); opener = A.first("#hcPhone"); }
      }
      if (!opener) { await A.closeBook(); return retry(t, "no telephone key on the Scandal page (no politics/dark line on the Docket)"); }
      A.click(opener, "The telephone…");
      const sh = await A.until(() => A.first("#tpSheet .tp-sheet"), 4000);
      if (!sh) { A.glitch("telephone-did-not-open", "#hcPhone"); await A.closeBook(); return note(t.id, false, "the telephone sheet did not open"); }
      await A.sleep(800);
      A.shotOnce("phone_" + t.id);
      const calls = A.vis("#tpSheet [data-tp-tool]");
      const want = t.tool ? calls.filter((c) => c.dataset.tpTool === t.tool) : calls;
      let held = false, why = "";
      for (const c of [...want.filter((x) => !x.classList.contains("is-off")), ...want.filter((x) => x.classList.contains("is-off"))]) {
        A.click(c, "call " + c.dataset.tpTool); await A.sleep(600);
        const k = A.first("#tpHold");
        if (!k || !A.enabled(k)) { why += `${c.dataset.tpTool}: ${((A.$("#tpSheet .tp-why") || {}).textContent || (k && k.dataset.tagWhy) || "greyed").trim()}; `; continue; }
        const v0 = A.sv().version;
        await A.hold(k, "place the call");
        const ok = await A.waitVersion(v0, 6000);
        await A.sleep(900);
        const rc = A.vis("#tpSheet .tp-receipt li").map((l) => l.textContent.trim()).join(" | ");
        A.shotOnce("phone_receipt_" + t.id);
        note(t.id, !!ok && !!rc, ok ? `${c.dataset.tpTool} placed: ${rc.slice(0, 200)}` : `the hold had no effect: ${((A.$("#tpSheet .tp-err") || {}).textContent || "").trim()}`);
        held = true;
        break;
      }
      const done = A.first("#tpDone") || A.first("#tpClose");
      if (done) { A.click(done, "hang up"); await A.sleep(500); }
      await A.closeBook();
      if (!held) return retry(t, "every call greyed: " + why);
    },
    /** Book II, "Ask the table": a sum (stepped up from the bank's minimum), a term, sealed bids from the others. */
    async ask(A, t) {
      if (!(await loansPage(A))) return retry(t, "the Book did not open at Money · Loans");
      const k = await A.until(() => A.first('#bkmTable [data-msheet="ask"]'), 3000);
      if (!k || !A.enabled(k)) { const why = k ? k.dataset.tagWhy || k.getAttribute("data-tip-d") : "no Ask the table… key"; await A.closeBook(); return retry(t, why); }
      A.click(k, "Ask the table…");
      if (!(await A.until(() => A.first("#bkmShStamp"), 3000))) { await A.closeBook(); return note(t.id, false, "the Ask sheet did not open"); }
      await A.sleep(600);
      for (let i = 0; i < (t.steps ?? 2); i++) { const up = A.first('[data-mfield="sum"][data-v="1"]'); if (up && A.enabled(up)) { A.click(up, "sum +"); await A.sleep(350); } }
      const term = A.first(`[data-mfield="term"][data-v="${t.quarters ?? 4}"]`); if (term) { A.click(term, "term"); await A.sleep(300); }
      A.shotOnce("ask_sheet");
      const ok = await A.stampSheet("ask");
      const mine = (st(A).modules.banking.tableRequests || []).find((r) => r.seat === A.me);
      await A.closeBook();
      note(t.id, ok && !!mine, mine ? `posted ${A.fl(mine.cents)} over ${mine.quarters} quarters (${mine.id})` : "no request of mine in the view");
      if (mine) ss.set("asked", JSON.stringify({ id: mine.id, turn: st(A).turn.turnNumber }));
    },
    /** Book II, "Ask the table": a sealed rate on another seat's request. */
    async bid(A, t) {
      const req = (st(A).modules.banking.tableRequests || []).find((r) => r.seat === t.to);
      if (!req) return retry(t, "no request from " + t.to);
      if (!(await loansPage(A))) return retry(t, "the Book did not open at Money · Loans");
      const k = await A.until(() => A.vis('#bkmTable [data-msheet="bid"]').find((b) => b.dataset.req === req.id), 3000);
      if (!k || !A.enabled(k)) { const why = k ? k.dataset.tagWhy : "no Bid… key on " + req.id; await A.closeBook(); return retry(t, why); }
      A.click(k, "Bid…");
      if (!(await A.until(() => A.first("#bkmShStamp"), 3000))) { await A.closeBook(); return note(t.id, false, "the bid sheet did not open"); }
      await A.sleep(600);
      for (let i = 0; i < (t.down ?? 2); i++) { const dn = A.first('[data-mfield="rate"][data-v="-1"]'); if (dn && A.enabled(dn)) { A.click(dn, "rate −"); await A.sleep(350); } }
      A.shotOnce("bid_sheet");
      const ok = await A.stampSheet("bid");
      const r2 = (st(A).modules.banking.tableRequests || []).find((r) => r.id === req.id);
      const myBid = r2 && r2.bids.find((b) => b.seat === A.me);
      await A.closeBook();
      note(t.id, ok && !!myBid, myBid ? `sealed ${myBid.rateBp / 100}% on ${req.id} (${r2.bids.length} bid(s) in my view)` : "no bid of mine in the view");
      if (myBid) ss.set("bidOn", JSON.stringify({ id: req.id, from: t.to }));
    },
    /** A deal that gives cash for nothing (a gift): the deal sheet must state the tax the favoured party pays. */
    async gift(A, t) {
      if (!(await openSheet(A, t.to))) return note(t.id, false, "no sheet");
      A.click(item(A, "give", "cash"), "my cash"); await A.sleep(400);
      await setField(A, A.first('[data-amt^="give"]', dl()), t.cash ?? 300, "cash");
      if (t.deedBack) { const theirs = item(A, "get", "deed"); if (theirs) { A.click(theirs, "their deed"); await A.sleep(400); } }
      await A.sleep(600);
      const pv = ((A.$("#dlPv", dl()) || {}).textContent || "").replace(/\s+/g, " ");
      say("gift preview:", pv.slice(0, 400));
      if (!/gift tax/i.test(pv)) say("FAIL", t.id + ": the deal sheet's preview does not state the edition-3 gift tax on a one-sided deal:", pv.slice(0, 200));
      ss.set("giftTo", t.to);
      return (await sendSheet(A, t.id)) === "again" ? "again" : undefined;
    },
    /** A crisis card: from the Post's "Needs your answer" (or the street card of an event marker), an answer key pressed. */
    async crisis(A, t) {
      const n = tries(t.id + ".c");
      await A.press("p");
      const post = await A.until(() => A.first("#dlPost"), 4000);
      if (post) {
        await A.sleep(700);
        const env = A.vis("#dlPost .dl-env").find((e) => /^x:/.test(e.dataset.env || ""));
        if (env) {
          A.click(env, "crisis letter " + env.dataset.env); await A.sleep(1000);
          A.shotOnce("crisis_letter");
          const keys = A.vis("[data-dl-line]").filter((b) => A.enabled(b) && b.closest(".cx-rows"));
          const phone = A.vis(".cx-rows [data-telephone]")[0];
          say("crisis letter", env.dataset.env, "keys:", A.vis(".cx-rows button").map((b) => b.textContent.trim() + (A.enabled(b) ? "" : "(greyed: " + (b.dataset.tagWhy || "") + ")")).join(" | "));
          if (keys.length) {
            const v0 = A.sv().version;
            A.click(keys[0], "crisis answer " + keys[0].textContent.trim());
            const ok = await A.waitVersion(v0, 6000);
            await A.sleep(900);
            A.shotOnce("crisis_answered");
            note(t.id, !!ok, `${env.dataset.env}: ${keys[0].textContent.trim()} ${ok ? "answered" : "had no effect"}`);
            for (let i = 0; i < 4 && (A.first("#dlPost") || A.first("#dlReader")); i++) { await A.press("Escape"); await A.sleep(400); }
            return;
          }
          if (phone) {
            A.click(phone, "crisis answer by telephone");
            const sh = await A.until(() => A.first("#tpSheet .tp-sheet"), 4000);
            note(t.id, !!sh, sh ? "the telephone opened in place from the crisis letter" : "the telephone did not open from the crisis letter");
            const c = A.first("#tpClose"); if (c) A.click(c, "hang up"); await A.sleep(400);
            for (let i = 0; i < 4 && (A.first("#dlPost") || A.first("#dlReader")); i++) { await A.press("Escape"); await A.sleep(400); }
            return;
          }
        }
        for (let i = 0; i < 4 && (A.first("#dlPost") || A.first("#dlReader")); i++) { await A.press("Escape"); await A.sleep(400); }
      }
      // the street card of a marker on the board (a crisis on my own turn sits on its ward or lot)
      for (const m of A.vis("#evLayer > *").slice(0, 6)) {
        A.click(m, "event marker");
        if (!(await A.until(() => A.first("#stBack"), 4000))) continue;
        await A.sleep(1200);
        const keys = A.vis('[id^="sta-"]').filter((b) => A.enabled(b) && b.closest(".cx-rows"));
        if (keys.length) {
          A.shotOnce("crisis_street");
          const v0 = A.sv().version;
          A.click(keys[0], "crisis answer (street card) " + keys[0].textContent.trim());
          const ok = await A.until(() => A.sv().version !== v0 || A.first("#tpSheet .tp-sheet"), 6000);
          await A.sleep(900);
          const viaPhone = !!A.first("#tpSheet .tp-sheet");
          note(t.id, !!ok, `street card: ${keys[0].textContent.trim()} ${viaPhone ? "opened the telephone in place" : ok ? "answered" : "had no effect"}`);
          if (viaPhone) { const c = A.first("#tpClose"); if (c) A.click(c, "hang up"); await A.sleep(400); }
          const b = A.first("#stBack"); if (b) A.click(b, "back to city"); await A.sleep(600);
          return;
        }
        const b = A.first("#stBack"); if (b) A.click(b, "back to city"); else await A.press("Escape");
        await A.sleep(700);
      }
      if (n < (t.maxTries ?? 30)) { say("RETRY", t.id, "no crisis card to answer this turn"); return "again"; }
      note(t.id, false, "no crisis card came my way in " + n + " turns");
    },
    /** Buy a company's shares on Book III's order slip until I chair it (51 of 100). */
    async chair(A, t) {
      const tk = t.ticker || "PGZ";
      const held = () => ((st(A).shares.holdings[A.me] || {})[tk] || 0);
      const need = (t.shares ?? 51) - held();
      if (need <= 0) return note(t.id, true, `I hold ${held()} ${tk}`);
      if (!(await A.bookAt("market"))) return retry(t, "the Book did not open at the Market");
      const ix = await A.until(() => A.first("#mkIxOrder"), 2500);
      if (!ix) { await A.closeBook(); return retry(t, "no order slip in the index"); }
      A.click(ix, "Order slip"); await A.sleep(900);
      const tkb = A.first("#mkTk-" + tk); if (tkb) { A.click(tkb, "ticker " + tk); await A.sleep(400); }
      const b = A.first("#mkSideBuy"); if (b && b.getAttribute("aria-checked") !== "true") { A.click(b, "buy side"); await A.sleep(300); }
      let qty = Math.min(need, t.lot ?? need);
      const q = A.first("#mkQty");
      for (let i = 0; i < 6 && q; i++) {
        A.typeInto(q, qty); await A.sleep(500);
        const sign = A.first("#mkSign");
        if (sign && A.enabled(sign)) break;
        qty = Math.max(1, Math.floor(qty * 0.7));
      }
      const sign = A.first("#mkSign");
      A.shotOnce("chair_slip");
      if (!sign || !A.enabled(sign)) { const why = sign && (sign.dataset.tagWhy || ""); await A.closeBook(); return retry(t, "slip greyed: " + why); }
      const v0 = A.sv().version, h0 = held();
      A.click(sign, `sign: buy ${qty} ${tk}`);
      await A.waitVersion(v0, 6000);
      await A.sleep(800);
      await A.closeBook();
      say(`bought ${held() - h0} ${tk}, hold ${held()}`);
      if (held() < (t.shares ?? 51)) { if (tries(t.id + ".buys") < 8) return "again"; return note(t.id, false, `only ${held()} ${tk} after 8 orders`); }
      note(t.id, true, `I hold ${held()} of ${tk}`);
    },
    /** Book III, the Boardroom: the chair's lever, pulled on my own turn. */
    async lever(A, t) {
      const tk = t.ticker || "PGZ";
      if (!(await A.bookAt("market"))) return retry(t, "the Book did not open at the Market");
      const ix = await A.until(() => A.first("#mkIxBoard"), 2500);
      if (!ix) { await A.closeBook(); return retry(t, "no Boardroom in the index"); }
      A.click(ix, "The Boardroom"); await A.sleep(900);
      const row = A.first(`[data-mk-co="${tk}"]`);
      if (row) { A.click(row, "company " + tk); await A.sleep(800); }
      const card = A.$("#mkLever");
      A.shotOnce("boardroom_" + tk);
      if (!card) { await A.closeBook(); return retry(t, "no lever card for " + tk); }
      // the lever card stands at the foot of p. 26: scrolled to, as a player would
      card.scrollIntoView({ block: "center" }); await A.sleep(500);
      const keys = A.vis("#mkLever [data-mk-line]");
      const live = keys.find((k) => A.enabled(k));
      if (!live) {
        const why = [...card.querySelectorAll(".mk-lever__k")].map((k) => ((k.querySelector("b") || {}).textContent || "") + ": " + ((k.querySelector(".mk-hint") || {}).textContent || "")).join("; ").slice(0, 300);
        // the Chair's desk is live every turn: the dividend (a registry key per payout), which the lever's quarter need not wait for
        const div = A.vis('[role=radio][data-mk-line]').filter((k) => !k.closest("#mkLever") && A.enabled(k) && k.getAttribute("aria-checked") !== "true");
        if (t.orDividend && div.length && tries(t.id + ".div") === 1) {
          const v0 = A.sv().version;
          A.click(div[div.length - 1], "dividend " + div[div.length - 1].textContent.trim());
          const ok = await A.waitVersion(v0, 6000);
          await A.sleep(700);
          A.shotOnce("boardroom_dividend");
          say((ok ? "PASS" : "FAIL") + " " + t.id + ": the Chair's dividend set to " + div[div.length - 1].textContent.trim() + (ok ? "" : " had no effect"));
        }
        await A.closeBook();
        return retry(t, "no live lever: " + why);
      }
      const v0 = A.sv().version;
      A.click(live, "Pull the lever");
      const ok = await A.waitVersion(v0, 6000);
      await A.sleep(900);
      A.shotOnce("lever_pulled");
      const last = ((A.$("#mkLeverLast") || {}).textContent || "").trim();
      await A.closeBook();
      note(t.id, !!ok, ok ? "pulled: " + last : "the lever had no effect");
    },
    /** The host loads a late save of another game (the end in a few moves): the end must reach every window. */
    async endgame(A, t) {
      ctl({ log: "PUTSAVE endgame" });
      await A.sleep(4000);
      return T.load(A, Object.assign({}, t, { endgame: true }));
    },
  };
  /** Book II at its Loans page (pp. 13–14), where "Ask the table" stands under the bank's terms. */
  async function loansPage(A) {
    if (!(await A.bookAt("money"))) return false;
    const ix = await A.until(() => A.first('[data-mgo="loans"]'), 2500);
    if (!ix) { await A.closeBook(); return false; }
    A.click(ix, "Loans"); await A.sleep(900);
    return true;
  }
  function retry(t, why) {
    if (tries(t.id) < (t.maxTries ?? 4)) { say("RETRY", t.id, why); return "again"; }
    note(t.id, false, why);
  }

  function due(A, t, turn) {
    if (done.has(t.id)) return false;
    if (t.turn != null && turn < t.turn) return false;
    if (t.q != null && st(A).clock.quarter < t.q) return false;
    if (t.after && !done.has(t.after)) return false;
    if (t.needDeeds && deedsOf(A, t.needDeeds === "me" ? A.me : t.to).length === 0) return false;
    if (t.needOfferFrom && !Object.values(contracts(A)).some((c) => c.status === "offered" && c.proposer === t.needOfferFrom && (c.draft.parties || []).includes(A.me))) return false;
    return true;
  }
  async function runTasks(A, turn, when) {
    for (const t of tasks) {
      if ((t.when || "turn") !== when || !due(A, t, turn)) continue;
      if (A.vis(".mo-panel").length && when === "turn") return; // a card came up: the bot answers it first
      say("TASK", t.id, "at turn", turn, "Q", st(A).clock.quarter);
      let r;
      try { r = await T[t.do](A, t); } catch (e) { note(t.id, false, "crash " + (e && e.stack)); }
      if (r !== "again") markDone(t.id);
      A.S.mp.tasks = results;
      return true; // one task a turn
    }
    return false;
  }

  /** What every window must see for itself (edition 3): election night, the Mayor elections' records, the end of the
   *  game and its end screen, the settlement of a request at the table, a gift. Logged once each. */
  function watch(A) {
    const seen = new Set(JSON.parse(ss.get("seen") || "[]"));
    const once = (k, f) => { if (seen.has(k)) return; seen.add(k); ss.set("seen", JSON.stringify([...seen])); try { f(); } catch (e) { say("watch crash", k, e && e.message); } };
    let overAt = 0;
    setInterval(() => {
      try {
        const v = A.sv(); if (!v) return;
        const s = v.state, q = s.clock.quarter;
        const cz = A.first("#czRoom");
        const cap = ((A.$("#cz-cutCaption .k") || {}).textContent || "");
        const czText = cz ? (cz.innerText || "") : "";
        if (cz && (/election night/i.test(cap) || /\bthe ballot\b|\bthe return\b|\bthe wards\b/i.test(czText))) once("night:" + q, () => { say("PASS election night on screen at Q" + q + ":", (cap.trim() || czText.replace(/\s+/g, " ").match(/.{0,40}(ballot|return|wards).{0,60}/i)?.[0] || "").trim()); A.shot("election_night_q" + q); });
        const race = s.modules.politics && s.modules.politics.race;
        for (const e of (race && race.elections) || []) once(`elect:${e.quarter}:${e.kind}`, () => say(`ELECTION Q${e.quarter} ${e.kind}: ${e.result}${e.winner ? " " + e.winner : ""} votes ${JSON.stringify(e.votes)} council ${e.councilVotes} of ${e.need} (Q${q} view v${v.version})`));
        if (s.status === "over") {
          if (!overAt) overAt = performance.now();
          once("over", () => say(`PASS game over seen at Q${q}: winner ${s.result && s.result.winner} (${s.result && s.result.reason})`));
          if (performance.now() - overAt > 2500) once("endscreen", () => {
            const end = A.first("#qzEnd") || A.first("#qzEndNext") || A.first("#qzRoom");
            (end ? pass : fail)("the end screen" + (end ? " shows (" + (end.id || "") + "): " + (end.innerText || "").replace(/\s+/g, " ").slice(0, 160) : " is missing 2.5 s after the game ended"));
            A.shot("end_screen");
          });
        }
        const asked = JSON.parse(ss.get("asked") || "null");
        if (asked && !(s.modules.banking.tableRequests || []).some((r) => r.id === asked.id)) once("settled:" + asked.id, () => {
          const owed = Object.values(s.positions || {}).filter((p) => p.debtor === A.me && p.module === "banking").map((p) => `${p.kind}/${p.creditor} ${A.fl(p.principal || p.terms && p.terms.principalCents || 0)}`);
          say(`PASS my request ${asked.id} settled at turn ${s.turn.turnNumber}: I owe ${owed.join(", ") || "nothing on a note"}`);
        });
        const bidOn = JSON.parse(ss.get("bidOn") || "null");
        if (bidOn && !(s.modules.banking.tableRequests || []).some((r) => r.id === bidOn.id)) once("bidSettled:" + bidOn.id, () => {
          const lent = Object.values(s.positions || {}).filter((p) => p.creditor === A.me && p.debtor === bidOn.from).map((p) => `${p.module}/${p.kind}`);
          say(`PASS the request ${bidOn.id} I bid on was settled: ${lent.length ? "I lend (" + lent.join(", ") + ")" : "another lender or the bank took it"}`);
        });
        for (const g of (s.modules.contracts && s.modules.contracts.gifts) || []) if (g.from === A.me || g.to === A.me) once("gift:" + g.contract + ":" + g.from + ">" + g.to, () => say(`GIFT on record: ${g.from} → ${g.to} ${A.fl(g.cents)} (${g.contract}, Q${g.quarter})`));
      } catch (e) {}
    }, 700);
  }

  window.__BOTHOOK = {
    async start(A) {
      watch(A);
      ss.set("ingame", "1");
      const v = A.sv(), s = v.state;
      say("IN GAME as", A.me, "run", CFG.run || 0, "seats", s.seats.map((x) => `${x.id}:${x.name}(${x.kind})`).join(" "), "version", v.version);
      const humans = s.seats.filter((x) => x.kind === "human").length;
      humans === CFG.people ? pass(`${humans} people and ${s.seats.length - humans} AI at the table`) : fail(`${humans} people at the table, wanted ${CFG.people}`);
      const killedAt = (() => { try { return localStorage.getItem("mp.killedAt") || null; } catch (e) { return null; } })();
      if ((CFG.run || 0) > 0 && killedAt) {
        const src = A.g.source;
        const seat = src.lobby && src.lobby.seats.find((x) => x.seat === src.seat);
        pass(`relaunched: back in my chair ${src.seat} (controller ${seat && seat.controller}); the game moved on from version ${killedAt} to ${v.version} while I was away`);
        if (!(v.version > Number(killedAt))) fail("nothing happened while I was away (the AI did not hold the chair?)");
        A.shot("relaunched");
      }
      A.S.mp.tasks = results;
      A.shot("board_start");
    },
    async turn(A, n) {
      say("my turn", n, "Q", st(A).clock.quarter, "turn", st(A).turn.turnNumber, "cash", A.fl(A.cash()), "version", A.sv().version);
      try { const P = window.__privacy; if (P && n % 5 === 0) say("PRIVSTATS frames", P.frames, "views", P.views, "events", P.events, "checks", JSON.stringify(P.checks), "violations", P.violations.length); } catch (e) {}
      await runTasks(A, n, "turn");
      if (CFG.stopAfter && n >= CFG.stopAfter) { say("DONE after", n, "turns"); ctl({ done: true, code: 0 }); return "stop"; }
    },
    async idle(A) {
      // off my turn, nothing on screen: the scripted off-turn moments (an order on the Bourse while another rolls)
      if (A.mine() || A.first(".mo-panel") || A.first("#dlSheet") || A.first("#dlPost")) return;
      if (st(A).turn.active === A.me) return;
      await runTasks(A, 0, "idle");
    },
  };
})();
