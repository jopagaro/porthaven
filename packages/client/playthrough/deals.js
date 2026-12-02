/* Scenario: the deal sheet end to end (HOOK=deals.js). On given own turns it opens the deal sheet from a rival's chip,
   from the Book (Chapter IV, "Propose a deal") and from a letter in the Post (Counter…), presses every control on it and
   checks each one did what its label says, then sends a deal carrying holdings both ways and the clauses (a later
   payment, a rent share, a rent waiver, a loan with a pledge, a restriction, a vote). Between turns it follows every
   contract the player is party to and logs each clause as it runs. Every failure is a "[deals] FAIL" line. */
(function () {
  const ctl = (m) => { try { window.webkit.messageHandlers.ctl.postMessage(m); } catch (e) {} };
  const say = (...a) => ctl({ log: "[deals] " + a.join(" ") });
  const R = { pass: 0, fail: 0, sent: 0, signed: 0, fired: {}, fails: [] };
  const pass = (w) => { R.pass++; say("PASS", w); };
  const fail = (w) => { R.fail++; R.fails.push(w); say("FAIL", w); };
  const chk = (ok, w) => (ok ? pass(w) : fail(w));
  window.__deals = R;
  let A = null;
  const dl = () => document.querySelector("#dlSheet");
  const sheetOpen = () => { const d = dl(); return !!(d && !d.hidden && A.visible(d)); };
  const pv = () => ((document.querySelector("#dlPv") || {}).textContent || "").replace(/\s+/g, " ").trim();
  const sendKey = () => document.querySelector("#dlSend");
  const sendWhy = () => { const s = sendKey(); return s ? (s.getAttribute("aria-disabled") === "true" ? "greyed: " + (s.dataset.tagWhy || "") : "live") : "missing"; };
  const items = (side, kind) => A.vis(`#dlSheet .dl-item[data-add="${side}"]${kind ? `[data-kind="${kind}"]` : ""}`).filter((x) => !x.classList.contains("is-in") && !x.classList.contains("is-off"));
  const chips = (side) => A.vis(`#dlSheet .dl-tray[data-side="${side}"] .dl-chip`);
  const terms = () => A.vis("#dlSheet .dl-term");
  const bad = (t) => /NaN|undefined|\[object|Infinity|null/.test(t);
  const me = () => A.me;
  const st = () => A.sv().state;
  const contracts = () => ((st().modules || {}).contracts || {}).contracts || {};

  /** Why a press did not land: what is on top at the control, the sheet's state, the focus. */
  function diag(el) {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const top = document.elementFromPoint(x, y);
    const d = dl();
    const chain = [];
    for (let e = d; e && e !== document.documentElement; e = e.parentElement) { const s = getComputedStyle(e); if (s.display === "none" || s.visibility === "hidden" || parseFloat(s.opacity) < 0.05) chain.push(A.desc(e) + ":" + s.display + "/" + s.visibility + "/" + s.opacity); }
    return `el=${A.desc(el)} conn=${el.isConnected} at ${x | 0},${y | 0} top=${A.desc(top)} topIn=${!!(top && el.contains(top))} sheet hidden=${d && d.hidden} cls=${d && d.className} hiddenChain=${chain.join(",") || "-"} active=${A.desc(document.activeElement)} panels=${[...document.querySelectorAll("[data-ll-panel]")].filter(A.visible).map(A.desc).join(",")} cards=${A.vis(".mo-panel").length}`;
  }
  async function pressItem(el, what) {
    const n0 = chips(el.dataset.add).length, p0 = A.vis("#dlSheet .dl-sec__p").length;
    const pre = diag(el);
    A.click(el, what);
    await A.sleep(350);
    const ok = chips(el.dataset.add).length > n0 || A.vis("#dlSheet .dl-sec__p").length > p0;
    chk(ok, `${what}: pressing it puts it on the table`);
    if (!ok) say("  before:", pre, "\n  after:", diag(el));
    return ok;
  }
  async function setSel(sel, value, what) {
    sel.value = String(value);
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    await A.sleep(250);
    const now = document.querySelector(`#dlSheet select[data-term="${sel.dataset.term}"][data-f="${sel.dataset.f}"]`) || (sel.id ? document.getElementById(sel.id) : null);
    chk(!!now && String(now.value) === String(value), `${what}: select ${sel.dataset.f || sel.id} = ${value} (shows ${now && now.value})`);
  }
  async function typeTerm(inp, value, what) {
    A.typeInto(inp, value);
    await A.sleep(250);
    const t = pv();
    chk(!bad(t), `${what}: preview after typing ${inp.dataset.f}=${value} reads "${t.slice(0, 140)}"`);
  }
  async function addTerm(k) {
    const b = A.first(`#dlSheet [data-addterm="${k}"]`);
    if (!b) { const any = document.querySelector(`#dlSheet [data-addterm="${k}"]`); fail(`no "+ ${k}" key on the sheet`); if (any) say("  why:", diag(any)); return null; }
    const n0 = document.querySelectorAll("#dlSheet .dl-term").length;
    A.click(b, "add " + k);
    await A.sleep(400);
    const all = document.querySelectorAll("#dlSheet .dl-term").length;
    // added, and in sight: the new row lies within the clause list's visible box
    const lastRow = [...document.querySelectorAll("#dlSheet .dl-term")].pop();
    const Lb = document.querySelector("#dlSheet .dl-terms__list");
    const inSight = !!lastRow && !!Lb && lastRow.getBoundingClientRect().top >= Lb.getBoundingClientRect().top - 2 && lastRow.getBoundingClientRect().bottom <= Lb.getBoundingClientRect().bottom + 2;
    const ok = all === n0 + 1 && inSight;
    chk(ok, `"${b.textContent.trim()}" adds a clause row in sight (${n0} -> ${all} in the list, in sight ${inSight})`);
    if (!ok) { const last = [...document.querySelectorAll("#dlSheet .dl-term")].pop(); const L = document.querySelector("#dlSheet .dl-terms__list"); const r = last && last.getBoundingClientRect(), lr = L && L.getBoundingClientRect(); say(`  row at ${r && (r.top | 0)}..${r && (r.bottom | 0)}, list ${lr && (lr.top | 0)}..${lr && (lr.bottom | 0)} scrollTop ${L && L.scrollTop}/${L && L.scrollHeight - L.clientHeight}, viewport ${innerHeight}`); A.shot("deals_term_unseen"); }
    return all === n0 + 1 ? lastRow : null;
  }

  /** Every control on the sheet, then clear it. */
  async function probe(tag) {
    say(`--- probe (${tag}): ${pv().slice(0, 160)} | send ${sendWhy()}`);
    chk(/Put something on the table/i.test(pv()) || chips("give").length + chips("get").length + terms().length > 0, `${tag}: an empty sheet says what to do`);
    // counterparties
    const cps = A.vis("#dlSheet .dl-cp");
    if (cps.length > 1) {
      const other = cps.find((c) => c.getAttribute("aria-checked") !== "true");
      const was = cps.find((c) => c.getAttribute("aria-checked") === "true");
      A.click(other, "counterparty"); await A.sleep(400);
      chk(A.first(`#dlSheet .dl-cp[data-cp="${other.dataset.cp}"][aria-checked="true"]`), `${tag}: switching the counterparty to ${other.dataset.cp}`);
      if (was) { A.click(A.first(`#dlSheet .dl-cp[data-cp="${was.dataset.cp}"]`), "counterparty back"); await A.sleep(400); }
    }
    // cash, both ways
    const gc = items("give", "cash")[0];
    if (gc && (await pressItem(gc, `${tag}: my cash`))) {
      const amt = A.first('#dlSheet [data-amt^="give"]');
      A.typeInto(amt, 123); await A.sleep(250);
      chk(/ƒ123(\.00)?\b/.test(pv()), `${tag}: typing ƒ123 shows in the preview ("${pv().slice(0, 90)}")`);
      const plus = A.first('#dlSheet [data-step^="give"][data-step$=":10"]');
      if (plus) { A.click(plus, "cash +"); await A.sleep(300); chk(A.first('#dlSheet [data-amt^="give"]').value === "133", `${tag}: the + step adds ƒ10 (${A.first('#dlSheet [data-amt^="give"]').value})`); }
      const minus = A.first('#dlSheet [data-step^="give"][data-step$=":-10"]');
      if (minus) { A.click(minus, "cash -"); await A.sleep(300); chk(A.first('#dlSheet [data-amt^="give"]').value === "123", `${tag}: the − step takes ƒ10 off`); }
    }
    const tc = items("get", "cash")[0];
    if (tc) await pressItem(tc, `${tag}: their cash`);
    // deeds, both ways
    // (each holding is found afresh before it is pressed: every press redraws the sheet)
    const md = items("give", "deed")[0];
    if (md) await pressItem(md, `${tag}: my deed ${md.dataset.sq}`); else say(`${tag}: I hold no free deed`);
    const td = items("get", "deed")[0];
    if (td) await pressItem(td, `${tag}: their deed ${td.dataset.sq}`); else say(`${tag}: they hold no free deed`);
    // shares, both ways
    const ms = items("give", "shares")[0];
    if (ms) {
      await pressItem(ms, `${tag}: my ${ms.dataset.ticker} shares`);
      const q = A.first('#dlSheet [data-qty^="give"]'); if (q) { A.typeInto(q, 2); await A.sleep(250); chk(!bad(pv()), `${tag}: share quantity typed`); }
      const p = A.first('#dlSheet [data-price^="give"]'); if (p) { A.typeInto(p, 0); await A.sleep(250); say(`${tag}: shares given at ƒ0: ${pv().slice(0, 260)}`); }
    } else say(`${tag}: I hold no free shares`);
    const ts = items("get", "shares")[0];
    if (ts) await pressItem(ts, `${tag}: their ${ts.dataset.ticker} shares`); else say(`${tag}: they hold no free shares`);
    // bonds (security only on the sheet)
    const mb = items("give", "bonds")[0];
    if (mb) await pressItem(mb, `${tag}: my bonds ${mb.dataset.bond}`); else say(`${tag}: I hold no bonds`);
    const tb = items("get", "bonds")[0];
    if (tb) await pressItem(tb, `${tag}: their bonds ${tb.dataset.bond}`); else say(`${tag}: they hold no bonds`);
    // loan notes (edition 3: sold on at the Notary)
    const mn = items("give", "note")[0];
    if (mn) await pressItem(mn, `${tag}: my note ${mn.dataset.pos}`); else say(`${tag}: I hold no loan note`);
    // a pledge key
    const pl = A.vis("#dlSheet .dl-pf--theirs .dl-pledge")[0] || A.vis("#dlSheet .dl-pledge")[0];
    if (pl) {
      const p0 = A.vis("#dlSheet .dl-sec__p").length;
      A.click(pl, "pledge"); await A.sleep(350);
      chk(A.vis("#dlSheet .dl-sec__p").length === p0 + 1, `${tag}: "Pledge" puts a security line on the sheet`);
    }
    say(`${tag}: holdings laid: give ${chips("give").length}, get ${chips("get").length}; ${pv().slice(0, 300)} | send ${sendWhy()}`);
    // every clause, each select moved, each blank typed
    for (const k of ["pay", "rent_share", "rent_waiver", "loan", "restrict", "vote_with"]) {
      const row = await addTerm(k);
      if (!row) continue;
      const i = document.querySelectorAll("#dlSheet .dl-term").length - 1;
      for (const f of A.vis(`#dlSheet select[data-term="${i}"]`).map((x) => x.dataset.f)) {
        const sel = A.first(`#dlSheet select[data-term="${i}"][data-f="${f}"]`);
        if (!sel) continue;
        const opts = [...sel.options].filter((o) => !o.disabled).map((o) => o.value);
        const alt = opts.find((o) => o !== sel.value);
        if (alt !== undefined) await setSel(sel, alt, `${tag} ${k}`);
      }
      for (const f of A.vis(`#dlSheet input[data-term="${i}"]`).map((x) => x.dataset.f)) {
        const inp = A.first(`#dlSheet input[data-term="${i}"][data-f="${f}"]`);
        if (inp) await typeTerm(inp, f === "term" ? 4 : f === "bp" ? 20 : f === "rateBp" ? 6 : 75, `${tag} ${k}`);
      }
      say(`${tag} ${k}: ${pv().slice(0, 240)} | send ${sendWhy()}`);
    }
    // the registered / handshake keys, and the lapse
    const hand = A.first('#dlReg [data-value="hand"]');
    if (hand) {
      A.click(hand, "handshake"); await A.sleep(300);
      chk(/handshake|must be registered|only in registered/i.test(pv()) || /handshake|registered/i.test(sendWhy()), `${tag}: "Handshake" changes the terms ("${pv().slice(0, 100)}" | ${sendWhy().slice(0, 100)})`);
      A.click(A.first('#dlReg [data-value="reg"]'), "registered"); await A.sleep(300);
      chk(A.first('#dlReg [data-value="reg"][aria-checked="true"]'), `${tag}: "Registered" is back on`);
    }
    const ex = A.first("#dlExpiry");
    if (ex && ex.options.length > 2) await setSel(ex, ex.options[2].value, `${tag} lapse`);
    // strike every clause and chip (the × keys)
    let guard = 30;
    while (guard-- > 0) {
      const x = A.vis("#dlSheet [data-rm]")[0];
      if (!x) break;
      const n0 = document.querySelectorAll("#dlSheet [data-rm]").length;
      const pre = diag(x);
      A.click(x, "strike " + x.dataset.rm); await A.sleep(250);
      if (document.querySelectorAll("#dlSheet [data-rm]").length >= n0) { fail(`${tag}: the × on ${x.dataset.rm} did not take it off`); say("  before:", pre); A.shot("deals_x_failed"); break; }
    }
    chk(!document.querySelectorAll("#dlSheet [data-rm]").length && /Put something on the table/i.test(pv()), `${tag}: every × clears its line ("${pv().slice(0, 80)}")`);
  }

  /** A deal a rival may like: holdings both ways and the given clauses, sent. Returns true when the engine took it. */
  async function compose(tag, plan) {
    const td = items("get", "deed").sort((a, b) => Number(a.dataset.sq) - Number(b.dataset.sq))[0];
    if (plan.deed && td) await pressItem(td, `${tag}: their deed ${td.dataset.sq}`);
    const md = items("give", "deed")[0];
    if (plan.myDeed && md) await pressItem(md, `${tag}: my deed ${md.dataset.sq}`);
    if (plan.cash) {
      const gc = items("give", "cash")[0];
      if (gc && (await pressItem(gc, `${tag}: my cash`))) { A.typeInto(A.first('#dlSheet [data-amt^="give"]'), plan.cash); await A.sleep(250); }
    }
    if (plan.shares) { const ms = items("give", "shares")[0]; if (ms) { await pressItem(ms, `${tag}: my shares`); const q = A.first('#dlSheet [data-qty^="give"]'); if (q) { A.typeInto(q, 1); await A.sleep(200); } } }
    for (const k of plan.terms || []) {
      const row = await addTerm(k);
      if (!row) continue;
      const i = document.querySelectorAll("#dlSheet .dl-term").length - 1;
      const S = (f) => A.first(`#dlSheet select[data-term="${i}"][data-f="${f}"]`);
      const I = (f) => A.first(`#dlSheet input[data-term="${i}"][data-f="${f}"]`);
      if (k === "pay") { const s = S("from"); if (s) await setSel(s, me(), `${tag} pay`); const c = I("cents"); if (c) await typeTerm(c, 25, `${tag} pay`); }
      if (k === "loan") {
        const l = S("lender"); if (l && l.value !== me()) await setSel(l, me(), `${tag} loan`);
        const p = I("principal"); if (p) await typeTerm(p, 150, `${tag} loan`);
        if (plan.rate !== undefined) { const r = I("rateBp"); if (r) await typeTerm(r, plan.rate, `${tag} loan`); }
        // the borrower pledges a deed of theirs as security
        const pl = A.vis("#dlSheet .dl-pf--theirs .dl-pledge")[0];
        if (pl && plan.pledge !== false) { A.click(pl, "their pledge"); await A.sleep(350); chk(A.vis("#dlSheet .dl-sec__p").length > 0, `${tag}: the borrower's pledge is on the sheet`); }
      }
      if (k === "restrict") { const p = S("party"); if (p && p.value !== me()) await setSel(p, me(), `${tag} restrict`); }
      if (k === "vote_with") { const p = S("party"); if (p && p.value !== me()) await setSel(p, me(), `${tag} vote`); }
      if (k === "rent_share" || k === "rent_waiver") { const o = S("owner"); if (o && o.value !== me() && A.vis('#dlSheet .dl-pf--mine .dl-item[data-kind="deed"]').length) await setSel(o, me(), `${tag} ${k}`); }
    }
    const P = pv();
    say(`${tag}: the sheet: ${P.slice(0, 400)} | send ${sendWhy()}`);
    chk(!bad(P), `${tag}: the preview reads cleanly`);
    if (plan.expectGiftTax !== undefined) chk(/Gift tax/i.test(P) === plan.expectGiftTax, `${tag}: gift tax ${plan.expectGiftTax ? "shown" : "not shown"} on a ${plan.expectGiftTax ? "lopsided" : "fair"} deal`);
    const s = sendKey();
    if (!s || s.getAttribute("aria-disabled") === "true") {
      say(`${tag}: Send is greyed: ${s && s.dataset.tagWhy}`);
      // a greyed key still answers a press with its reason in place (no send)
      if (s) { const v0 = A.sv().version; A.click(s, "greyed send"); await A.sleep(600); chk(A.sv().version === v0, `${tag}: a greyed Send sends nothing`); }
      A.click(A.first("#dlCancel"), "cancel"); await A.sleep(500);
      return false;
    }
    const v0 = A.sv().version;
    const ids0 = new Set(Object.keys(contracts()));
    A.click(s, "send by tube");
    const ok = await A.until(() => A.sv().version !== v0 || (A.first("#dlErr") || {}).textContent, 6000);
    const err = (A.first("#dlErr") || {}).textContent || "";
    if (err && sheetOpen()) { fail(`${tag}: Send was refused in place: ${err}`); A.click(A.first("#dlCancel"), "cancel"); await A.sleep(500); return false; }
    const id = Object.keys(contracts()).find((k) => !ids0.has(k));
    chk(!!ok && !!id, `${tag}: sent (${id || "no contract"})`);
    await A.sleep(1200);
    chk(!sheetOpen(), `${tag}: the sheet puts itself away after SENT`);
    if (id) { R.sent++; watch.add(id); say(`${tag}: sent ${id}: ${JSON.stringify(contracts()[id].draft.clauses.map((c) => c.action.kind + (c.trigger.kind !== "immediately" ? "@" + c.trigger.kind : "")))}`); }
    return !!id;
  }

  // ------------------------------------------------------------------ following the contracts
  const watch = new Set();
  const seen = {};
  function follow() {
    const cs = contracts();
    for (const [id, c] of Object.entries(cs)) {
      if (!(c.draft.parties || []).includes(me())) continue;
      const key = c.status + "|" + JSON.stringify(Object.values(c.clauseState || {}).map((x) => [x.status, x.fired]));
      if (seen[id] === key) continue;
      const was = seen[id];
      seen[id] = key;
      if (!was && c.status === "offered" && c.proposer === me()) continue;
      const fired = Object.entries(c.clauseState || {}).map(([k, x]) => { const cl = c.draft.clauses.find((y) => y.id === k); return `${k}:${cl ? cl.action.kind : "?"}=${x.status}/${x.fired}`; }).join(" ");
      const gb = c.giftBook ? ` giftTax ${JSON.stringify(c.giftBook.taxPaid)}` : "";
      say(`CONTRACT ${id} "${c.draft.title}" ${c.status} Q${st().clock.quarter} fee ${c.registrationFeeCents} ${fired}${gb}`);
      if ((c.status === "active" || c.status === "completed") && (!was || /^(offered)/.test(was))) R.signed++;
      for (const [k, x] of Object.entries(c.clauseState || {})) { const cl = c.draft.clauses.find((y) => y.id === k); if (cl && x.fired > 0) R.fired[cl.action.kind] = Math.max(R.fired[cl.action.kind] || 0, x.fired); }
    }
  }

  // ------------------------------------------------------------------ the entries
  async function fromChip(tag, plan) {
    const chip = A.vis("#rivals .chip").filter((c) => !/bankrupt/i.test(c.textContent))[0];
    if (!chip) { say(`${tag}: no rival chip`); return; }
    A.click(chip, "rival chip");
    const got = await A.until(() => (sheetOpen() ? "sheet" : A.first("#moSign") || A.first("#moLater") ? "card" : null), 4000);
    if (got === "card") { say(`${tag}: the rival's own offer came first (the card)`); return; }
    chk(got === "sheet", `${tag}: the rival's chip opens the deal sheet`);
    if (got !== "sheet") return;
    await A.sleep(600);
    A.shot("deals_" + tag);
    if (plan.probe) await probe(tag);
    if (plan.send) await compose(tag, plan.send); else { A.click(A.first("#dlCancel"), "cancel"); await A.sleep(500); }
  }
  async function fromBook(tag, plan) {
    if (!(await A.bookAt("deals"))) { fail(`${tag}: the Book has no deals tab`); return; }
    const pr = await A.until(() => A.first("#dlIxCompose"), 3000);
    chk(!!pr, `${tag}: Chapter IV offers "Propose a deal"`);
    if (!pr) return A.closeBook();
    A.click(pr, "Propose a deal");
    chk(!!(await A.until(sheetOpen, 4000)), `${tag}: "Propose a deal" opens the deal sheet over the Book`);
    if (!sheetOpen()) return A.closeBook();
    await A.sleep(600);
    A.shot("deals_" + tag);
    if (plan.probe) await probe(tag);
    if (plan.send) await compose(tag, plan.send); else { A.click(A.first("#dlCancel"), "cancel"); await A.sleep(500); }
    await A.closeBook();
  }
  async function fromPost(tag, plan) {
    await A.press("p");
    if (!(await A.until(() => A.first("#dlPost"), 4000))) { fail(`${tag}: P did not open the Post`); return; }
    await A.sleep(600);
    const env = A.vis('#dlPost .dl-env[data-env^="c:"]').find((e) => { const c = contracts()[e.dataset.env.slice(2)]; return c && c.status === "offered" && c.proposer !== me(); });
    if (!env) { say(`${tag}: no offer waiting in the Post`); for (let i = 0; i < 3 && A.first("#dlPost"); i++) { await A.press("Escape"); await A.sleep(400); } return "none"; }
    A.click(env, "offer letter"); await A.sleep(900);
    const ctr = A.first("#dlCounter");
    chk(!!ctr, `${tag}: the offer letter offers "Counter…"`);
    if (ctr) {
      A.click(ctr, "Counter…");
      chk(!!(await A.until(sheetOpen, 4000)), `${tag}: "Counter…" opens the deal sheet with the offer's terms`);
      if (sheetOpen()) {
        await A.sleep(600);
        A.shot("deals_" + tag);
        say(`${tag}: countering: give ${chips("give").length}, get ${chips("get").length}, clauses ${terms().length}; ${pv().slice(0, 260)}`);
        if (plan.send) await compose(tag, plan.send);
      }
    }
    for (let i = 0; i < 4 && (A.first("#dlPost") || sheetOpen()); i++) { await A.press("Escape"); await A.sleep(400); }
  }

  const plans = {
    3: () => fromChip("chip-probe", { probe: true }),
    4: () => fromBook("book-probe", { probe: true }),
    5: () => fromChip("chip-deal", { send: { deed: true, cash: 0, terms: ["pay", "vote_with"], expectGiftTax: undefined } }),
    6: () => fromBook("book-loan", { send: { cash: 50, terms: ["loan", "restrict"] } }),
    7: () => fromChip("chip-gift", { send: { cash: 400, terms: [], expectGiftTax: true } }),
    8: () => fromBook("book-rent", { send: { myDeed: false, deed: true, cash: 0, terms: ["rent_share", "rent_waiver"] } }),
    9: () => fromPost("post-counter", { send: { cash: 30, terms: ["pay"] } }),
    10: () => fromChip("chip-shares", { send: { shares: true, cash: 0, terms: [], expectGiftTax: true } }),
    11: () => fromChip("chip-sweet", { send: { cash: 150, terms: ["pay", "rent_share", "rent_waiver", "loan", "restrict", "vote_with"] } }),
    12: () => fromChip("chip-all", { send: { deed: true, cash: 0, terms: ["pay", "rent_share", "loan", "restrict", "vote_with"] } }),
    // what the rivals' planner signs (it refuses restrictions, votes, waivers and lending): later payments, a rent share
    // of a deed of mine, and a cheap loan to them
    13: () => fromBook("book-accept", { send: { cash: 60, terms: ["pay", "rent_share"] } }),
    15: () => fromChip("chip-accept", { send: { cash: 40, rate: 1, pledge: false, terms: ["pay", "loan"] } }),
    17: () => fromChip("chip-accept2", { send: { cash: 80, terms: ["rent_share", "pay"] } }),
    19: () => fromBook("book-accept2", { send: { cash: 30, rate: 1, pledge: false, terms: ["loan"] } }),
    14: () => fromPost("post-counter2", { send: { cash: 20, terms: [] } }),
    16: () => fromBook("book-deal", { send: { deed: true, cash: 0, terms: ["pay"] } }),
  };

  window.__BOTHOOK = {
    async start(api) { A = api; say("deal sheet scenario: turns", Object.keys(plans).join(",")); },
    async turn(api, n) {
      A = api;
      follow();
      const p = plans[n];
      if (!p) return;
      try { await p(); } catch (e) { fail(`turn ${n}: ${e && e.stack}`); }
      follow();
      say("RESULT", JSON.stringify(R));
    },
    async idle(api) { A = api; follow(); },
  };
})();
