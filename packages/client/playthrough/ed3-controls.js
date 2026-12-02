/* Edition-3 controls, clicked off screen (a HOOK for bot.js; see README.md "Edition-3 controls").
 *
 * The page must run its engine in process (pre.js sets window.Worker = undefined), so the driver can reach the game's
 * LocalCore (window.__game.source.worker.host.core) and set up, in place, the conditions each control needs: the clock
 * moved on to Q7 with one round a quarter, chairs, a Ward Charter, a strike, a rival's public scandal, a council
 * motion, a rival's request before the table, councillors' favour. A view-only batch (markRead) puts the change on
 * screen. Everything after that is a real pointer click (or a held stamp) on the control, and each check reads the
 * engine's state through the view: the control did what its label said, or it was greyed with the engine's reason.
 *
 *   Q7  City Hall: No Confidence greyed (before Q8); a challenger named (1–2 traits); lobby ×4 to the ƒ200 cap, then
 *       greyed; a campaign gift (ƒ100), the other side greyed; an Infrastructure Bill tabled.
 *       The Boardroom: free fares, settle the strike, lock out, defer upkeep, underwrite, the Gazette's slant; a lever
 *       pulled twice greyed; a bid for control. The order slip: Short, then Cover. City bonds in ƒ100 units.
 *       Money: Ask the table, a bid on a rival's request. The telephone: the Chief, H. Crisis cards: the Post's letter,
 *       Adopt the council's motion. A deal: the gift tax line.
 *  Q8  The ballot: you stand; Endorse, the Crown Club; No Confidence greyed (a fourth quarter); Back for Mayor to the
 *       cap; the Mission. Then election night (the bot clicks through it).
 *  Q9  No Confidence tabled; the Gazette's story. Then its vote and the snap election, and the end pages.
 *
 * Results: lines "E3 PASS|FAIL <control> | <action> | <detail>", and "E3 RESULTS [...]" (JSON) when done.
 * Run: ed3-run.sh <name> [timeoutSec] [url] (the build served as in README.md). Screenshots are taken asynchronously
 * by the harness and may trail the step they are named after on a busy machine; the checks read the DOM and the view.
 */
(function () {
  const W = window;
  const RES = [];
  let A = null;
  const T0 = performance.now();
  const rec = (control, type, ok, detail) => {
    RES.push({ control, type, ok: !!ok, detail: String(detail || "").slice(0, 300) });
    A.log("E3", ok ? "PASS" : "FAIL", control, "|", type, "|", String(detail || "").slice(0, 300));
  };
  const host = () => W.__game.source.worker.host;
  const core = () => host().core;
  let pushN = 0;
  const push = () => host().handle({ t: "markRead", id: 900000 + pushN++, upTo: 0 });
  const V = () => A.sv().state;
  const P = () => V().modules.politics;
  const me = "s0";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function mut(fn) {
    fn(core().state);
    push();
    await sleep(900);
  }
  // textContent, not innerText: innerText follows CSS text-transform (small capitals print as capitals)
  const txt = (el) => (el ? (el.textContent || "").replace(/\s+/g, " ").trim() : "");
  const why = (el) => (el && el.getAttribute("data-tag-why")) || "";
  const off = (el) => !!el && el.getAttribute("aria-disabled") === "true";
  const previews = () => A.vis(".ll-preview, .tp-why, .bkm-sheet .ll-preview, .mk-why").map(txt).filter(Boolean).join(" / ");
  async function waitFor(pred, ms = 6000) {
    return A.until(() => { try { return pred(V()); } catch (e) { return false; } }, ms, 80);
  }
  /** Click a control and wait for the state to say it worked. */
  async function clickCheck(el, control, type, pred, detail = "", ms = 6000) {
    if (!el) return rec(control, type, false, "control not on screen " + detail);
    if (off(el)) return rec(control, type, false, "greyed: " + why(el) + " " + detail);
    A.click(el, control);
    const ok = await waitFor(pred, ms);
    rec(control, type, ok, ok ? detail || "state changed" : "no state change after click; preview: " + previews());
    await sleep(600);
    return !!ok;
  }
  /** A control that must be greyed with a reason matching `re`; pressing it shows the reason in place. */
  async function refusedCheck(el, control, type, re) {
    if (!el) return rec(control + " (refusal)", type, false, "control not on screen");
    const w = why(el);
    if (!off(el)) return rec(control + " (refusal)", type, false, "expected greyed, is live");
    A.click(el, control + " greyed");
    await sleep(500);
    const shown = previews();
    const ok = re.test(w) && (re.test(shown) || !shown);
    rec(control + " (refusal)", type, ok, `why="${w}" shown="${shown.slice(0, 160)}"`);
  }

  // ------------------------------------------------------------------ Book navigation
  const bookOpen = () => { const b = A.$("#llBook"); return !!(b && A.visible(b)); };
  async function closeAll() {
    for (let i = 0; i < 6; i++) {
      if (streetOpen()) { await leaveStreet(); continue; }
      const tp = A.first("#tpClose"); if (tp) { A.click(tp, "hang up"); await sleep(400); continue; }
      if (A.first("#dlSheet")) { const c = A.first("#dlCancel"); if (c) { A.click(c, "deal cancel"); await sleep(500); continue; } }
      if (bookOpen() || A.first(".bkm-sheet") || A.first(".hc-sheet") || A.first("#dlPost") || A.first("#tpSheet")) { await A.press("Escape"); await sleep(450); continue; }
      break;
    }
  }
  async function bookAt(ch) {
    if (await A.bookAt(ch)) return true;
    await closeAll();
    await sleep(1200);
    return A.bookAt(ch); // a loaded machine can be slow to open the Book: once more
  }
  async function hall(page) {
    await closeAll();
    if (!(await bookAt("hall"))) return false;
    for (let i = 0; i < 3 && !A.first("#ix-" + page); i++) { const b = A.vis('[data-h-go="hall"]')[0]; if (!b) break; A.click(b, "hall back"); await sleep(900); }
    if (page === "hall") return true;
    const ix = await A.until(() => A.first("#ix-" + page), 3000);
    if (!ix) { A.log("E3 no index link", page); return false; }
    A.click(ix, page);
    await sleep(1100);
    return true;
  }
  async function market(page) {
    await closeAll();
    if (!(await bookAt("market"))) return false;
    const id = { order: "#mkIxOrder", boardroom: "#mkIxBoard", bonds: "#mkIxBonds", margin: "#mkIxMargin" }[page];
    for (let i = 0; i < 3 && !A.first(id); i++) { const b = A.vis('#llBook [data-mk-go="market"]')[0]; if (!b) break; A.click(b, "market back"); await sleep(900); }
    const ix = await A.until(() => A.first(id), 3000);
    if (!ix) { A.log("E3 no market index link", page); return false; }
    A.click(ix, page);
    await sleep(1100);
    return true;
  }
  async function money(page) {
    await closeAll();
    if (!(await bookAt("money"))) return false;
    if (page === "money") return true;
    for (let i = 0; i < 3 && !A.first(`[data-mgo="${page}"]`); i++) { const b = A.first("#bkmBack"); if (!b) break; A.click(b, "money back"); await sleep(900); }
    const ix = await A.until(() => A.first(`#llBook [data-mgo="${page}"]`), 3000);
    if (!ix) { A.log("E3 no money index link", page); return false; }
    A.click(ix, page);
    await sleep(1100);
    return true;
  }

  // ------------------------------------------------------------------ state set-up (in place)
  const WARDS = { 1: [1, 3], 2: [6, 8, 9], 3: [11, 13, 14], 4: [16, 18, 19], 5: [21, 23], 6: [26, 27, 29], 7: [31, 32, 34], 8: [37, 39] };
  function giveShares(st, seat, t, qty) {
    const H = st.shares.holdings;
    H[seat] = H[seat] || {};
    let need = qty - (H[seat][t] || 0);
    for (const from of ["ECONOMY", ...Object.keys(H)]) {
      if (need <= 0) break;
      if (from === seat || !H[from] || !H[from][t]) continue;
      const n = Math.min(need, H[from][t]);
      H[from][t] -= n;
      if (!H[from][t]) delete H[from][t];
      H[seat][t] = (H[seat][t] || 0) + n;
      need -= n;
    }
  }
  function giveCash(st, seat, cents) { st.ledger.cash[seat] += cents; st.ledger.cash.EXCHEQUER -= cents; }
  function giveWard(st, seat, w, level = 0) { for (const sq of WARDS[w]) { st.lots[sq].owner = seat; st.lots[sq].mortgaged = false; if (level) st.lots[sq].level = level; } }
  function favour(st, seat, ids, pts) { for (const c of st.modules.politics.councillors) if (ids.includes(c.id)) c.bonus[seat] = (c.bonus[seat] || 0) + pts * 1000; }
  const absRound = (st) => (st.clock.roundsBefore || 0) + st.clock.round;

  async function setupQ7() {
    await mut((st) => {
      giveCash(st, me, 2000000);
      for (const t of ["PGZ", "CHR", "PTC", "FSI", "HSL", "MBP", "PWW"]) giveShares(st, me, t, 60);
      const p = st.modules.politics;
      p.seats[me].reputation = 60;
      p.seats.s1.scandal = 30;
      giveWard(st, me, 4);
      giveWard(st, me, 1);
      giveWard(st, "s1", 6);
      st.lots[26].level = 1;
      const r = absRound(st);
      // Foundry Quarter's strike for FSI's chair to settle; the Docks' for the crisis card
      st.modules.events.strikes.push({ ward: 4, startedRound: r, untilRound: r + 40, untilTurn: null, cause: "test", strikebreakersTried: false });
      st.modules.events.strikes.push({ ward: 1, startedRound: r, untilRound: r + 40, untilTurn: null, cause: "test", strikebreakersTried: false });
      p.motionSeq += 1;
      p.agenda.push({ id: "M" + p.motionSeq, spec: { kind: "rentControl", ward: 3 }, sponsor: null, bidCents: 0, tabledQuarter: st.clock.quarter, tabledTurn: st.turn.turnNumber, seq: p.motionSeq, stances: {}, bribes: [], editorial: 0, editorialBy: null, auto: "strike" });
      const bk = st.modules.banking;
      (bk.tableRequests = bk.tableRequests || []).push({ id: "TRE3", seat: "s1", cents: 50000, quarters: 4, pledge: [], madeTurn: st.turn.turnNumber, bids: [] });
      for (const u of Object.values(p.utilities)) if (!u.built) A.log("E3 utility not built", u.id);
    });
    A.log("E3 setup Q7 cash", V().ledger.cash[me], "PGZ", V().shares.holdings[me].PGZ);
  }

  // ------------------------------------------------------------------ City Hall
  async function q7Hall() {
    // the Mayoralty spread: No Confidence greyed before Q8; name a challenger in Ward IV
    if (await hall("hall-mayor")) {
      A.shot("q7_mayor");
      await refusedCheck(A.first("#actNoConf"), "No Confidence key (Q7)", "politics/table noConfidence", /before quarter 8/);
      const nom = A.first("#actNominate4");
      if (!nom) rec("Name a challenger · Ward IV", "politics/nominate", false, "no key on the spread for the charter holder");
      else if (off(nom)) rec("Name a challenger · Ward IV", "politics/nominate", false, "greyed: " + why(nom));
      else {
        A.click(nom, "nominate");
        const sh = await A.until(() => A.first(".hc-sheet--nominee"), 3000);
        if (!sh) rec("Name a challenger · Ward IV", "politics/nominate", false, "sheet did not open");
        else {
          await sleep(500);
          const name = () => A.first("[data-h-name]", sh);
          // the sheet opens with the challenger's present traits: clear them, as a player choosing afresh would
          for (let i = 0; i < 3; i++) { const on = A.vis('[data-h-trait][aria-checked="true"]', sh)[0]; if (!on) break; A.click(on, "untick trait"); await sleep(350); }
          const okEmpty = off(name());
          for (const t of ["reformer", "populist"]) { const k = A.first(`[data-h-trait="${t}"]`, sh); if (k) { A.click(k, "trait " + t); await sleep(350); } }
          const third = A.first('[data-h-trait="machine"]', sh);
          const okThird = off(third) && /Two traits/.test(why(third));
          rec("Nominee sheet trait limits", "politics/nominate", okEmpty && okThird, `Name greyed with none chosen: ${okEmpty}; third trait greyed: ${okThird} (${why(third)})`);
          A.shot("q7_nominee");
          const cid = (P().councillors.find((c) => c.ward === 4 && !c.vacant) || {}).id;
          await clickCheck(name(), "Name a challenger · Ward IV", "politics/nominate", (s) => { const n = s.modules.politics.race.nominees[cid]; return n && n.seat === me && n.traits.join() === "reformer,populist"; });
          await sleep(500);
          const gone = !A.first(".hc-sheet--nominee");
          const again = A.first("#actNominate4");
          rec("Nominee key after naming", "politics/nominate", gone && off(again) && /already named/.test(why(again)), `sheet closed ${gone}; key: ${why(again)}`);
        }
      }
    }
    // the council: lobby to the cap, a campaign gift, the other side refused
    const cs = P().councillors.filter((c) => !c.vacant && c.ward !== null);
    const c1 = cs[0], c2 = cs[1];
    if (await hall("hall-council")) {
      const row = A.first("#cr-" + c1.id);
      if (row) { A.click(row, "councillor"); await sleep(900); }
      const spent = () => { const r = V().modules.politics.race; return r.spendQuarter === V().clock.quarter ? r.spend[`${c1.id}|${me}`] || 0 : 0; };
      for (let i = 1; i <= 4; i++) await clickCheck(A.$("#llBook #actLobby"), `Lobby ƒ50 (${i} of 4)`, "politics/lobby", () => spent() === i * 5000, `spent ${i * 50} with ${c1.name}`);
      A.shot("q7_lobby_cap");
      await refusedCheck(A.$("#llBook #actLobby"), "Lobby at the ƒ200 cap", "politics/lobby", /ƒ200 a quarter to each councillor/);
      await refusedCheck(A.$("#llBook #actDonate"), "Donate at the ƒ200 cap", "politics/donate", /ƒ200 a quarter to each councillor/);
      const row2 = A.first("#cr-" + c2.id);
      if (row2) { A.click(row2, "councillor 2"); await sleep(900); }
      await clickCheck(A.$("#llBook #actDonate"), "Donate ƒ50", "politics/donate", (s) => (s.modules.politics.councillors.find((c) => c.id === c2.id).donations[me] || 0) > 0);
      const camp = (side) => A.$$("#llBook .cf-more button, #llBook .cf-acts button").find((b) => (side === "incumbent" ? /^Campaign for the seat/ : /^Campaign for (?!the seat)/).test(txt(b)));
      const inc = camp("incumbent");
      await clickCheck(inc, "Campaign for the seat ƒ100", "politics/campaign", (s) => ((s.modules.politics.campaign[c2.id] || {}).incumbent || {})[me] === 10000, `${c2.name}`);
      const ch = camp("challenger");
      if (ch) await refusedCheck(ch, "Campaign for the challenger (other side)", "politics/campaign", /one side only/);
      else rec("Campaign for the challenger (other side)", "politics/campaign", false, "no challenger key on the councillor's file");
    }
    // table an Infrastructure Bill (for the bank's underwriting)
    if (await hall("hall")) {
      const tb = A.first('#llBook [data-h-act="table"]');
      if (tb && !off(tb)) {
        A.click(tb, "table a motion");
        const sh = await A.until(() => A.first(".hc-sheet"), 3000);
        if (sh) {
          await sleep(500);
          const ln = A.vis(".hc-sheet [data-h-line]").find((b) => /Infrastructure Bill/.test(txt(b.closest(".hs-row") || b)) && !off(b));
          if (ln) ln.scrollIntoView({ block: "nearest" });
          await clickCheck(ln, "Table an Infrastructure Bill", "politics/table", (s) => s.modules.politics.agenda.some((m) => m.spec.kind === "infrastructure" && m.sponsor === me));
        } else rec("Table an Infrastructure Bill", "politics/table", false, "sheet did not open");
      } else rec("Table an Infrastructure Bill", "politics/table", false, "Table key missing or greyed: " + why(tb));
    }
  }

  // ------------------------------------------------------------------ the Boardroom
  async function company(t) {
    const r = A.first(`#llBook [data-mk-co="${t}"]`);
    if (!r) return false;
    A.click(r, "company " + t);
    await sleep(900);
    return true;
  }
  const leverLi = (name) => { const li = A.$$("#mkLever .mk-lever__k").find((x) => (x.querySelector("b") || {}).textContent === name); if (li) li.scrollIntoView({ block: "nearest" }); return li; };
  async function pull(t, name, lever, pickRe, pred) {
    if (!(await company(t))) return rec(`${t} ${name}`, "politics/lever " + lever, false, "company row missing");
    let li = leverLi(name);
    if (!li) return rec(`${t} ${name}`, "politics/lever " + lever, false, "lever not on the card: " + txt(A.first("#mkLever")).slice(0, 200));
    const sel = li.querySelector("select[data-mk-pick]");
    if (sel && pickRe) {
      const o = [...sel.options].find((x) => pickRe.test(x.textContent));
      if (o && sel.value !== o.value) { A.typeInto(sel, o.value); await sleep(700); li = leverLi(name); }
    }
    const btn = li && li.querySelector("button[data-mk-line]");
    const ok = await clickCheck(btn, `${t} ${name}`, "politics/lever " + lever, (s) => {
      const L = s.modules.politics.race.levers || {};
      return L.used && L.used[t] === s.clock.quarter && pred(s);
    }, txt(li && li.querySelector(".mk-pick1, select option:checked")));
    return ok;
  }
  async function q7Boardroom() {
    if (!(await market("boardroom"))) return rec("Boardroom", "-", false, "did not open");
    A.shot("q7_boardroom");
    const mood0 = P().mood;
    await pull("PTC", "Free fares", "freeFares", null, (s) => s.modules.politics.race.levers.freeFares === s.clock.quarter);
    A.shot("q7_ptc_pulled");
    // pulled once: the card says so, the key is greyed with the engine's reason
    const li = leverLi("Free fares");
    const b2 = li && li.querySelector("button[data-mk-line]");
    if (b2) await refusedCheck(b2, "PTC lever a second time", "politics/lever", /already used this quarter/);
    else rec("PTC lever a second time (refusal)", "politics/lever", !!A.first("#mkLever") && /Used this quarter/.test(txt(A.first("#mkLever"))), "no key; card: " + txt(A.first("#mkLever")).slice(0, 120));
    await pull("FSI", "Settle the tenants' strike", "settleStrike", null, (s) => !s.modules.events.strikes.some((x) => x.ward === 4));
    await pull("HSL", "Lock out the men", "lockOut", null, () => true);
    await pull("PWW", "Defer upkeep in a ward", "deferUpkeep", /Old Market/, (s) => { const d = s.modules.politics.race.levers.deferred; return d && Object.values(d).some((x) => x.ward === 3 && x.seat === me); });
    await pull("MBP", "Underwrite an Infrastructure Bill", "underwrite", null, (s) => Object.values(s.modules.politics.race.levers.underwrite || {}).includes(me));
    await pull("PGZ", "Slant a motion", "slant", /backs/, (s) => s.modules.politics.agenda.some((m) => m.editorial === 1 && m.editorialBy === me));
    A.log("E3 mood", mood0, "→", P().mood);
    // the Chair's desk (PTC): the dividend key, the company's loan in ƒ10 steps and its repayment
    if (await company("PTC")) {
      const pay0 = V().modules.bourse.companies.PTC.payoutBp;
      const pk = A.$$("#mkBoardPapers .mk-payout [data-mk-line]").find((k) => !off(k));
      if (pk) pk.scrollIntoView({ block: "nearest" });
      const want = pk ? Number(txt(pk).replace("%", "")) * 100 : -1;
      await clickCheck(pk, "Dividend key (PTC)", "bourse/setPayout", (s) => s.modules.bourse.companies.PTC.payoutBp === want, `${pay0 / 100}% → ${txt(pk)}`);
      const loanBtn = () => A.$$("#mkBoardPapers .mk-chairloan button[data-mk-line]").find((b) => /^Borrow/.test(txt(b)));
      const owed = (s) => Object.values(s.positions).filter((p) => p.module === "bourse" && p.debtor === me && p.creditor === "PTC" && p.status !== "closed").reduce((a, p) => a + p.principal, 0);
      const lb = loanBtn();
      if (!lb) rec("The Chair's loan (PTC)", "bourse/chairLoan", false, "no Borrow key: " + txt(A.$$("#mkBoardPapers .bm-sec").find((s) => /Chair's loan/.test(txt(s)))).slice(0, 160));
      else {
        lb.scrollIntoView({ block: "nearest" });
        const label = txt(lb);
        await clickCheck(lb, "The Chair's loan (PTC)", "bourse/chairLoan", (s) => owed(s) > 0, label);
        const rp = A.$$("#mkBoardPapers .mk-chairloan button[data-mk-line]").find((b) => /^Repay/.test(txt(b)));
        if (rp) rp.scrollIntoView({ block: "nearest" });
        const o0 = owed(V());
        await clickCheck(rp, "Repay the Chair's loan (PTC)", "bourse/repayChairLoan", (s) => owed(s) < o0, txt(rp));
      }
    }
    // a bid for control of a company the player does not chair
    if (await company("GLC")) {
      const bid = A.$$("#mkBoardPapers .bm-sec").filter((s) => /A bid for control/.test(txt(s))).map((s) => s.querySelector("button[data-mk-line]"))[0];
      await clickCheck(bid, "A bid for control (GLC)", "bourse/tenderOffer", (s) => Object.values(s.modules.bourse.offers || {}).some((o) => o.bidder === me && o.ticker === "GLC"));
      A.shot("q7_tender_offer");
    }
  }

  // ------------------------------------------------------------------ the order slip: Short, then Cover; bonds
  async function q7Slip() {
    if (!(await market("order"))) return rec("Order slip", "-", false, "did not open");
    const tk = A.first("#mkTk-PTC");
    if (tk) { A.click(tk, "PTC"); await sleep(500); }
    const sh = A.first("#mkSideShort");
    if (!sh) return rec("Short key", "bourse/short", false, "no Short key on the slip");
    if (off(sh)) return rec("Short key", "bourse/short", false, "greyed: " + why(sh));
    A.click(sh, "short"); await sleep(600);
    const q = A.first("#mkQty"); if (q) { A.typeInto(q, 5); await sleep(500); }
    A.shot("q7_short_slip");
    const shortQty = (s) => Object.values(s.positions).filter((p) => p.module === "bourse" && p.kind === "short" && p.status === "open" && p.debtor === me && p.terms.ticker === "PTC").reduce((a, p) => a + Number(p.terms.qty), 0);
    await clickCheck(A.first("#mkSign"), "Short PTC on the slip", "bourse/short", (s) => shortQty(s) === 5);
    await sleep(800);
    const cv = A.first("#mkSideCover");
    if (cv && !off(cv)) { A.click(cv, "cover"); await sleep(600); }
    A.shot("q7_cover_slip");
    await clickCheck(A.first("#mkSign"), "Cover PTC on the slip", "bourse/cover", (s) => shortQty(s) === 0);
    // city bonds in ƒ100 units
    if (await market("bonds")) {
      const cityRow = A.vis("#mkBondBoard tr[data-mk-bond]").find((r) => /Exchequer|City|Porthaven/i.test(txt(r)));
      if (cityRow) { A.click(cityRow, "city bond"); await sleep(700); }
      A.shot("q7_bonds");
      const buy = A.vis("#mkBondLines button[data-mk-line]").find((b) => /buy/i.test(txt(b)) && !off(b));
      const held = (s) => Object.entries(s.bonds.holdings[me] || {}).reduce((a, [, n]) => a + n, 0);
      const h0 = held(V());
      if (!cityRow) rec("City bonds in ƒ100 units", "bourse/buyBond", false, "no city bond on the board: " + txt(A.first("#mkBondBoard")).slice(0, 200));
      else {
        await clickCheck(buy, "Buy city bonds (ƒ100 units)", "bourse/buyBond", (s) => held(s) > h0, txt(A.first("#mkBondLines")).slice(0, 120));
        const sell = A.vis("#mkBondLines button[data-mk-line]").find((b) => /sell/i.test(txt(b)) && !off(b));
        const terms = txt(A.first("#mkBondLines"));
        await clickCheck(sell, "Sell city bonds back (2% under value)", "bourse/sellBond", (s) => held(s) === h0, terms.slice(0, 160));
        rec("City bond sale terms printed", "bourse/sellBond", /2% under their value/.test(terms), terms.slice(0, 160));
      }
    }
  }

  // ------------------------------------------------------------------ Money: Ask the table, a bid
  async function stamp(control, type, pred) {
    const st = await A.until(() => A.first("#bkmShStamp"), 3000);
    if (!st) return rec(control, type, false, "sheet did not open");
    await sleep(900);
    // the desk puts the focus in the sheet as it opens (a press before that is cut short by the blur), as bot.js waits
    await A.until(() => { const sh = st.closest(".bkm-sheet"); return sh && sh.contains(document.activeElement); }, 3000);
    await sleep(250);
    const live = await A.until(() => st.isConnected && st.getAttribute("aria-disabled") !== "true" && !st.classList.contains("is-cooling"), 3500);
    if (!live) return rec(control, type, false, "stamp greyed: " + txt(A.first("#bkmShPv")));
    await A.hold(st, control);
    let ok = await waitFor(pred, 5000);
    // on a loaded machine the desk's focus can land in the sheet mid-press and cut the hold short: hold once more
    const again = A.first("#bkmShStamp");
    if (!ok && again && !off(again)) { A.log("E3 hold again", control); await sleep(800); await A.hold(again, control + " (again)"); ok = await waitFor(pred, 5000); }
    rec(control, type, ok, ok ? txt(A.first("#bkmShPv")).slice(0, 140) : "no change: " + txt(A.first("#bkmShPv")));
  }
  async function q7Money() {
    if (!(await money("loans"))) return rec("Money · Loans", "-", false, "did not open");
    A.shot("q7_loans");
    const tbl = A.first("#bkmTable");
    if (!tbl) return rec("Ask the table", "banking/askTable", false, "no table block on the Loans page");
    const ask = A.first('#bkmTable [data-msheet="ask"]');
    if (!ask || off(ask)) rec("Ask the table", "banking/askTable", false, "key missing/greyed: " + why(ask));
    else {
      A.click(ask, "ask the table");
      await stamp("Ask the table (stamp)", "banking/askTable", (s) => (s.modules.banking.tableRequests || []).some((r) => r.seat === me));
      await A.press("Escape"); await sleep(500);
    }
    const bid = A.first('#bkmTable [data-msheet="bid"]');
    if (!bid || off(bid)) rec("Bid on a rival's request", "banking/bidLoan", false, "key missing/greyed: " + why(bid));
    else {
      A.click(bid, "bid");
      await stamp("Bid on a rival's request (stamp)", "banking/bidLoan", (s) => (s.modules.banking.tableRequests || []).some((r) => r.id === "TRE3" && r.bids.some((b) => b.seat === me)));
      await A.press("Escape"); await sleep(500);
    }
    A.shot("q7_table_after");
    const w = A.vis('#bkmTable button').find((b) => /Withdraw/.test(txt(b)));
    if (w) { A.click(w, "withdraw"); await stamp("Withdraw the request (stamp)", "banking/withdrawRequest", (s) => !(s.modules.banking.tableRequests || []).some((r) => r.seat === me)); await A.press("Escape"); await sleep(400); }
    else rec("Withdraw the request", "banking/withdrawRequest", false, "no Withdraw key");
  }

  // ------------------------------------------------------------------ the telephone
  async function phoneCall(opener, tool, control, pickRe) {
    if (!opener) return rec(control, "politics/dark " + tool, false, "no telephone key");
    A.click(opener, "telephone");
    const sh = await A.until(() => A.first("#tpSheet .tp-sheet"), 3000);
    if (!sh) return rec(control, "politics/dark " + tool, false, "sheet did not open");
    await sleep(600);
    const row = A.first(`[data-tp-tool="${tool}"]`);
    if (row && row.getAttribute("aria-checked") !== "true") { A.click(row, "call " + tool); await sleep(500); }
    const sel = A.first(`select[data-tp-pick="${tool}"]`);
    if (sel && pickRe) { const o = [...sel.options].find((x) => pickRe.test(x.textContent)); if (o) { A.typeInto(sel, o.value); await sleep(500); } }
    A.shot("phone_" + tool);
    const r = A.first(`[data-tp-tool="${tool}"]`);
    if (r && r.classList.contains("is-off")) return rec(control, "politics/dark " + tool, false, "greyed: " + txt(r.querySelector(".tp-why")));
    const hk = A.first("#tpHold");
    if (!hk) return rec(control, "politics/dark " + tool, false, "no hold key");
    const c0 = V().ledger.cash[me];
    // the desk puts the focus in the sheet as it opens: a press before that is cut short by the blur
    await A.until(() => { const s = A.$("#tpSheet"); return s && s.contains(document.activeElement); }, 3000);
    await sleep(400);
    await A.hold(A.first("#tpHold") || hk, "place the call");
    let ok = await waitFor((s) => s.ledger.cash[me] < c0, 5000);
    const hk2 = A.first("#tpHold");
    if (!ok && hk2 && !off(hk2)) { A.log("E3 hold again", control); await sleep(800); await A.hold(hk2, "place the call (again)"); ok = await waitFor((s) => s.ledger.cash[me] < c0, 5000); }
    await sleep(600);
    const receipt = txt(A.first(".tp-receipt"));
    rec(control, "politics/dark " + tool, ok && !!receipt, `paid ${(c0 - V().ledger.cash[me]) / 100}; receipt: ${receipt.slice(0, 140)}`);
    A.shot("phone_" + tool + "_receipt");
    const done = A.first("#tpDone") || A.first("#tpClose"); if (done) { A.click(done, "hang up"); await sleep(500); }
  }
  async function q7Phone() {
    if (await hall("hall-scandal")) await phoneCall(A.first("#hcPhone"), "police", "The Chief (from the Scandal page)");
    if (await money("harbour")) {
      const b = A.first("#bkmPhone") || A.vis('#llBook [data-telephone]')[0];
      await phoneCall(b, "arson", "H. (from the Money chapter)", /Tannery|26|University|Heights|Gate|/);
    }
    // the Chief again this quarter: the call is greyed on the sheet with the engine's reason
    if (await hall("hall-scandal")) {
      const ph = A.first("#hcPhone");
      if (ph) {
        A.click(ph, "telephone again");
        await A.until(() => A.first("#tpSheet .tp-sheet"), 3000);
        await sleep(600);
        const row = A.first('[data-tp-tool="police"]');
        if (row && row.getAttribute("aria-checked") !== "true") { A.click(row, "the Chief"); await sleep(500); }
        const r2 = A.first('[data-tp-tool="police"]');
        const w = txt(r2 && r2.querySelector(".tp-why"));
        const hk = A.first("#tpHold");
        rec("The Chief a second time (refusal)", "politics/dark police", !!r2 && r2.classList.contains("is-off") && /once a quarter|this quarter/i.test(w) && off(hk), `why="${w}" hold greyed ${off(hk)}`);
      } else rec("The Chief a second time (refusal)", "politics/dark police", false, "no telephone key");
    }
    await closeAll();
  }

  // ------------------------------------------------------------------ crisis cards and the council's motion
  const streetOpen = () => { const s = A.$("#street"); return !!(s && s.getAttribute("aria-hidden") === "false" && A.visible(s)); };
  async function leaveStreet() { const b = A.first("#stBack"); if (b) A.click(b, "back to city"); else await A.press("Escape"); await A.until(() => !streetOpen(), 4000); await sleep(400); }
  /** On the player's own turn a crisis with a place on the board is a marker; its street card carries the answers. */
  async function q7Markers() {
    await closeAll();
    const marks = A.$$("#evLayer > *").filter(A.visible);
    A.log("E3 markers", marks.length);
    let found = false;
    for (let i = 0; i < marks.length && i < 8; i++) {
      const m = A.$$("#evLayer > *").filter(A.visible)[i];
      if (!m) break;
      A.click(m, "marker " + i);
      if (!(await A.until(streetOpen, 4000))) { A.log("E3 marker did not open", i); continue; }
      await sleep(1200);
      const st = txt(A.$("#street"));
      const keys = A.$$('#street [id^="sta-"]').filter(A.visible);
      A.log("E3 marker", i, st.slice(0, 220), "| keys", keys.map((k) => k.id + ":" + txt(k)).join(", "));
      const concede = keys.find((k) => /Concede/i.test(txt(k)));
      if (concede && /strike/i.test(st)) {
        found = true;
        A.shot("q7_crisis_card");
        const terms = txt(concede.closest(".cx-row"));
        const liveTestStrikes = V().modules.events.strikes.filter((x) => x.cause === "test" && x.untilRound > absRound(V())).length;
        const wards0 = JSON.stringify(V().modules.property.wards);
        await clickCheck(concede, "Crisis card · Concede (strike)", "crisis answer", (s) => s.modules.events.strikes.filter((x) => x.cause === "test" && x.untilRound > absRound(s)).length < liveTestStrikes || JSON.stringify(s.modules.property.wards) !== wards0, terms);
      }
      const adopt = keys.find((k) => /Adopt/i.test(txt(k)));
      if (adopt) { found = true; await clickCheck(adopt, "Crisis card · Adopt the council's motion", "politics/adopt", (s) => s.modules.politics.agenda.some((x) => x.auto && x.sponsor === me), txt(adopt.closest(".cx-row"))); }
      await leaveStreet();
    }
    if (!found) rec("Crisis card on the board", "-", false, "no marker carried a crisis card with answers");
  }
  async function q7Crisis() {
    await q7Markers();
    // the council's motion with no crisis card left (Rent Control for a ward whose strike is over): its own card
    if (await hall("hall")) {
      const m = V().modules.politics.agenda.find((x) => x.auto && x.sponsor === null);
      const k = m && A.first("#adopt-" + m.id);
      if (k) k.scrollIntoView({ block: "nearest" });
      if (!m) rec("Adopt on the motion card", "politics/adopt", false, "no council motion left to adopt");
      else await clickCheck(k, "Adopt on the motion card (City Hall)", "politics/adopt", (s) => s.modules.politics.agenda.some((x) => x.id === m.id && x.sponsor === me), m.id);
    }
    await closeAll();
    await A.press("p");
    let post = await A.until(() => A.first("#dlPost"), 4000);
    if (!post) { await closeAll(); await A.press("p"); post = await A.until(() => A.first("#dlPost"), 5000); }
    if (!post) return rec("Crisis cards in the Post", "-", false, "the Post did not open");
    await sleep(700);
    A.shot("q7_post");
    const envs = A.vis("#dlPost .dl-env");
    A.log("E3 post envelopes", envs.map((e) => txt(e).slice(0, 60)).join(" || "));
    const env = envs.find((e) => /strike|Rent Control|council|motion|Foundry|Needs/i.test(txt(e)));
    if (!env) {
      if (!V().modules.politics.agenda.some((x) => x.auto && x.sponsor === null)) rec("Crisis letter in the Post", "-", true, "nothing left to answer: the board's cards were answered");
      else rec("Adopt the council's motion", "politics/adopt", false, "the council's motion is neither on a marker nor in the Post");
      return closeAll();
    }
    A.click(env, "crisis letter"); await sleep(900);
    A.shot("q7_crisis_letter");
    const rows = A.vis("#dlPost .cx-row");
    A.log("E3 crisis rows", rows.map((r) => txt(r).slice(0, 90)).join(" || "));
    const adopt = A.vis("#dlPost .cx-row button, #dlPost button").find((b) => /Adopt/.test(txt(b)));
    if (adopt) await clickCheck(adopt, "Adopt the council's motion", "politics/adopt", (s) => s.modules.politics.agenda.some((m) => m.auto && m.sponsor === me));
    else {
      // the motion's letter may be its own envelope
      const env2 = A.vis("#dlPost .dl-env").find((e) => /Rent Control|Old Market|automatic/i.test(txt(e)) && e !== env);
      if (env2) { A.click(env2, "motion letter"); await sleep(900); const ad = A.vis("#dlPost button").find((b) => /Adopt/.test(txt(b))); await clickCheck(ad, "Adopt the council's motion", "politics/adopt", (s) => s.modules.politics.agenda.some((m) => m.auto && m.sponsor === me)); }
      else rec("Adopt the council's motion", "politics/adopt", false, "no Adopt key in the Post");
    }
    await closeAll();
  }

  // ------------------------------------------------------------------ the gift tax on a deal
  async function q7Gift() {
    await closeAll();
    const chip = A.vis("#rivals .chip")[0];
    if (!chip) return rec("Gift tax on a deal", "contracts/propose", false, "no rival chip");
    A.click(chip, "rival chip");
    const dl = await A.until(() => A.first("#dlSheet"), 3000);
    if (!dl) return rec("Gift tax on a deal", "contracts/propose", false, "deal sheet did not open");
    await sleep(600);
    const sh = A.$$('.dl-item[data-add="give"][data-kind="shares"]', dl).find((x) => x.dataset.ticker === "CHR") || A.$$('.dl-item[data-add="give"][data-kind="shares"]', dl)[0];
    if (sh) { sh.scrollIntoView({ block: "nearest" }); A.click(sh, "my shares"); await sleep(600); }
    const pr = A.$$('[data-price^="give"]', dl)[0]; if (pr) { A.typeInto(pr, 1); await sleep(400); }
    const qt = A.$$('[data-qty^="give"]', dl)[0]; if (qt) { A.typeInto(qt, 5); await sleep(700); }
    A.shot("q7_gift_deal");
    const t = txt(dl);
    rec("Gift tax shown on a deal (5 shares at ƒ1)", "contracts/propose", /gift tax/i.test(t), (t.match(/[^.]*gift tax[^.]*/i) || [`no gift tax line (shares chip ${!!sh}, price ${!!pr}); ` + t.slice(0, 200)])[0]);
    await closeAll();
  }

  // ------------------------------------------------------------------ Q8: the ballot
  async function q8() {
    await mut((st) => { st.modules.politics.seats[me].reputation = 60; });
    if (await hall("hall-mayor")) {
      A.shot("q8_mayor");
      const ballot = txt(A.first(".mb-list"));
      rec("The ballot lists you standing (Q8)", "-", /You[^]*Reputation \d+/.test(ballot) && !/You[^·]*not on the ballot/.test(ballot), ballot.slice(0, 200));
      await refusedCheck(A.first("#actNoConf"), "No Confidence key (Q8)", "politics/table noConfidence", /fourth quarter/);
      // the Gazette endorses the player to one at-large councillor: a key per councillor in the picker (the ballot
      // page scrolls; a key below its fold is scrolled to by the click, as a player would)
      const ek = A.$$("#llBook #actEndorse .mb-club__keys button")[0];
      await clickCheck(ek, "Endorse (the Gazette)", "politics/lever endorse", (s) => { const e = s.modules.politics.race.endorse; return e && e.seat === me && e.quarter === s.clock.quarter && !!e.councillor; }, txt(ek));
      const club = A.$$("#llBook .mb-club__keys button").filter((b) => !b.closest("#actEndorse"))[0];
      await clickCheck(club, "Host the Crown Club", "politics/lever crownClub", (s) => { const c = s.modules.politics.race.club; return c && c.seat === me && c.quarter === s.clock.quarter; }, txt(club));
      A.shot("q8_mayor_after");
    }
    const c3 = P().councillors.filter((c) => !c.vacant)[4];
    if (await hall("hall-council")) {
      const row = A.first("#cr-" + c3.id); if (row) { A.click(row, "councillor"); await sleep(900); }
      const backKey = () => A.$$("#llBook .cf-more button").find((b) => /^Back for Mayor/.test(txt(b)));
      await clickCheck(backKey(), "Back for Mayor ƒ100 (1 of 2)", "politics/backMayor", (s) => (s.modules.politics.race.spend[`${c3.id}|${me}`] || 0) === 10000);
      await clickCheck(backKey(), "Back for Mayor ƒ100 (2 of 2)", "politics/backMayor", (s) => (s.modules.politics.race.spend[`${c3.id}|${me}`] || 0) === 20000);
      await refusedCheck(backKey(), "Back for Mayor at the ƒ200 cap", "politics/backMayor", /ƒ200 a quarter/);
    }
    // a rival's bid for CHR: the Tender / Hold card in the Boardroom
    await mut((st) => {
      const ref = st.modules.bourse.companies.CHR.listingPriceCents || 2800;
      const price = Math.ceil(ref * 1.6);
      const esc = price * 51;
      st.ledger.cash.s1 += esc; st.ledger.cash.EXCHEQUER -= esc;
      st.ledger.cash.s1 -= esc; st.ledger.cash.ESCROW += esc;
      st.modules.bourse.offers.OE3 = { id: "OE3", bidder: "s1", ticker: "CHR", priceCents: price, qty: 51, escrowCents: esc, openedQuarter: st.clock.quarter, closesQuarter: st.clock.quarter, tenders: {}, injunctionUsed: false, whiteKnightInvited: false, refAtOfferCents: ref };
    });
    if (await market("boardroom") && (await company("CHR"))) {
      const card = A.$("#mkOffer-OE3");
      if (!card) rec("Tender / Hold card", "bourse/tender", false, "no card for a rival's offer");
      else {
        card.scrollIntoView({ block: "nearest" });
        A.shot("q8_tender_card");
        const hb = A.$$("#mkOffer-OE3 [data-mk-hold]")[0];
        if (hb) { A.click(hb, "hold"); await sleep(600); rec("Hold (Tender / Hold card)", "-", /You hold: your/.test(txt(A.$("#mkOffer-OE3"))), txt(A.$("#mkOffer-OE3 .mk-tender__st"))); }
        const tb = A.$$("#mkOffer-OE3 button[data-mk-line]").find((b) => /^Tender/.test(txt(b)));
        await clickCheck(tb, "Tender (Tender / Hold card)", "bourse/tender", (s) => (s.modules.bourse.offers.OE3.tenders[me] || 0) > 0, txt(tb));
        const wb = A.$$("#mkOffer-OE3 button[data-mk-line]").find((b) => /withdraw/i.test(txt(b)));
        await clickCheck(wb, "Hold: withdraw the tender", "bourse/withdrawTender", (s) => !s.modules.bourse.offers.OE3.tenders[me], txt(wb));
      }
    }
    // the squeeze-out on the Terminal, after the Q7 bid for GLC succeeded and the bidder came to 90%
    const last = V().modules.bourse.lastOfferPrice.GLC;
    A.log("E3 GLC last offer", JSON.stringify(last), "held", V().shares.holdings[me].GLC);
    if (V().modules.bourse.offers && !(last && last.bidder === me)) {
      // the public's tendering decides the bid; when it fell short, the squeeze-out's terms are set up in place: the
      // bidder's last offer price (the engine's record of a successful bid) at the Q7 close
      await mut((st) => { st.modules.bourse.lastOfferPrice.GLC = { bidder: me, priceCents: 2200, quarter: st.clock.quarter - 1 }; });
      A.log("E3 GLC bid fell short at the close: squeeze-out terms set up in place");
    }
    const last2 = V().modules.bourse.lastOfferPrice.GLC;
    if (last2 && last2.bidder === me) {
      await mut((st) => giveShares(st, me, "GLC", 92));
      await closeAll();
      await A.press("t");
      const term = await A.until(() => { const t = A.$("#mkTerm"); return t && A.visible(t) ? t : null; }, 5000);
      if (!term) rec("Squeeze-out (Terminal)", "bourse/squeezeOut", false, "the Terminal did not open");
      else {
        await sleep(800);
        const go = A.$$('#mkTerm [data-go="ORD"]').filter(A.visible)[0];
        if (go) { A.click(go, "ORD"); await sleep(800); }
        else { const inp = A.$("#mkTerm input"); if (inp) { A.typeInto(inp, "ORD"); inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await sleep(800); } }
        const row = A.$$("#mkTerm .rowb").find((b) => /SQUEEZE OUT/.test(txt(b)));
        A.log("E3 ORD", txt(A.$("#mkTerm .mk-ord")).slice(0, 300));
        if (row) row.scrollIntoView({ block: "nearest" });
        await clickCheck(row, "Squeeze-out (Terminal ORD)", "bourse/squeezeOut", (s) => (s.shares.holdings[me].GLC || 0) === 100, txt(row));
        const lv = A.first("#mkLeave"); if (lv) A.click(lv, "leave terminal");
        await sleep(600);
      }
    } else rec("Squeeze-out (Terminal)", "bourse/squeezeOut", false, "no bid record for GLC: " + JSON.stringify(last2));
    // the Mission, from the telephone (a rival's chartered ward)
    if (await hall("hall-scandal")) await phoneCall(A.first("#hcPhone"), "strike", "The Mission (from the Scandal page)", /University/);
    await closeAll();
  }

  // ------------------------------------------------------------------ Q9: No Confidence, the story
  async function q9() {
    await mut((st) => {
      const cs = st.modules.politics.councillors.filter((c) => !c.vacant && st.modules.politics.mayor !== c.id);
      favour(st, me, cs.slice(0, 9).map((c) => c.id), 60);
      st.modules.politics.seats[me].reputation = 70;
      st.modules.politics.seats.s1.scandal = 35;
    });
    if (await hall("hall-mayor")) {
      A.shot("q9_mayor");
      await clickCheck(A.first("#actNoConf"), "Table a Motion of No Confidence", "politics/table noConfidence", (s) => s.modules.politics.agenda.some((m) => m.spec.kind === "noConfidence" && m.sponsor === me));
      A.shot("q9_nc_tabled");
    }
    if (await market("boardroom")) await pull("PGZ", "Print a story", "story", /Ashgrove/, (s) => (s.modules.politics.race.levers.story || {}).s1 === s.clock.quarter);
    await closeAll();
    await offTurnSlip();
  }

  // ------------------------------------------------------------------ election night and the end, watched
  const seenPhase = new Set();
  function watchQuarter() {
    let lastCz = "";
    setInterval(() => {
      const cz = A.$("#czRoom");
      if (cz && A.visible(cz)) {
        const k = txt(A.$("#cz-phaseV")) + " | " + txt(A.$("#cz-opTitle")) + " | " + txt(A.$("#cz-elBody")).slice(0, 200);
        const ret = A.$("#cz-wire.is-return");
        if (ret && A.visible(ret) && !seenPhase.has("cz:The return")) { seenPhase.add("cz:The return"); A.log("E3 CHAMBER The return |", txt(ret).slice(0, 200)); A.shot("chamber_The_return"); }
        if (k !== lastCz) { lastCz = k; A.log("E3 CHAMBER", k); const ph = txt(A.$("#cz-phaseV")); if (/wards|ballot|vote|return/i.test(ph) && !seenPhase.has("cz:" + ph)) { seenPhase.add("cz:" + ph); A.shot("chamber_" + ph.replace(/\W+/g, "_")); } }
      }
      const q = A.$("#quarter");
      if (!q || !A.visible(q)) return;
      const t = txt(q);
      for (const [k, re] of [["wards", /The wards/i], ["ballot", /The ballot/i], ["vote", /The vote/i], ["return", /The return/i], ["elected", /ELECTED|Mayor of Porthaven/i], ["route", /Elected \d+.\d+ at the close|after a Motion of No Confidence|by acclamation/i], ["final", /Play again|A new table|Back to the title/i]]) {
        if (re.test(t) && !seenPhase.has(k)) { seenPhase.add(k); A.log("E3 QUARTER SCREEN", k, t.slice(0, 260)); A.shot("night_" + k); }
      }
    }, 100);
  }

  function report() {
    A.log("E3 RESULTS", JSON.stringify(RES));
    A.log("E3 TALLY pass", RES.filter((r) => r.ok).length, "fail", RES.filter((r) => !r.ok).length, "screens", [...seenPhase].join(","));
  }

  const done = new Set();
  /** Off the player's turn (a rival at his desk): the order slip refuses with the engine's reason (own-turn trading). */
  async function offTurnSlip() {
    // a rival's desk is brief (the rivals run ahead in process), so the turn is handed to Baron Ashgrove in place for
    // the check, and handed back after it; the rivals are not pumped by a view-only batch, so nothing moves meanwhile
    if (done.has("offturn")) return;
    done.add("offturn");
    await mut((st) => { st.turn.active = "s1"; });
    if (!(await market("order"))) return rec("Order slip off-turn", "bourse/buy", false, "the slip did not open off-turn");
    const tk = A.first("#mkTk-PTC"); if (tk) { A.click(tk, "PTC"); await sleep(500); }
    const b = A.first("#mkSideBuy"); if (b && b.getAttribute("aria-checked") !== "true") { A.click(b, "buy"); await sleep(400); }
    const sg = A.first("#mkSign");
    const why_ = why(sg) + " " + txt(A.first("#mkSignSub")) + " " + previews();
    const stillOff = V().turn.active !== me;
    rec("Order slip off-turn (own-turn trading)", "bourse/buy", stillOff && off(sg) && /your turn/i.test(why_), `active ${V().turn.active}; sign greyed ${off(sg)}; ${why_.slice(0, 160)}`);
    A.shot("q9_offturn_slip");
    await closeAll();
    await mut((st) => { st.turn.active = me; });
  }
  W.__BOTHOOK = {
    async start(api) {
      A = api;
      if (!host() || !host().core) { A.log("E3 FATAL the engine is not in process"); return "stop"; }
      await mut((st) => {
        Object.assign(st.clock, { quarter: 7, quarterOfYear: 3, year: 2, roundsBefore: 24, round: 1, roundsPerQuarter: 1, turnsThisQuarter: 0 });
        st.modules.politics.race.snapshot.quarter = 7;
      });
      // one round a quarter until the test is done (the engine resets it at each close)
      setInterval(() => { const s = core().state; if (s && s.clock.roundsPerQuarter > 1 && s.clock.quarter <= 10) s.clock.roundsPerQuarter = 1; }, 40);
      watchQuarter();
      W.__e3 = { RES, report };
      setInterval(() => { if (V().status === "over" && !done.has("over")) { done.add("over"); A.log("E3 GAME OVER", JSON.stringify(V().result)); setTimeout(report, 200); } }, 500);
    },
    async turn(api, n) {
      A = api;
      const q = V().clock.quarter;
      A.log("E3 TURN", n, "Q", q, "phase", V().turn.phase);
      try {
        if (q === 7 && !done.has(7)) {
          done.add(7);
          await setupQ7();
          await q7Hall();
          await q7Boardroom();
          await q7Slip();
          await q7Money();
          await q7Phone();
          await q7Crisis();
          await q7Gift();
          await closeAll();
          report();
        } else if (q === 8 && !done.has(8)) {
          done.add(8);
          await q8();
          report();
        } else if (q === 9 && !done.has(9)) {
          done.add(9);
          await q9();
          report();
        } else if (q >= 11) {
          report();
          setTimeout(() => W.webkit.messageHandlers.ctl.postMessage({ done: true, code: 0 }), 1000);
          return "stop";
        }
      } catch (e) {
        A.log("E3 CRASH", e && e.stack);
        rec("driver", "-", false, "crash " + (e && e.message));
      }
      await closeAll();
    },
  };
})();
