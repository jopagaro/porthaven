/* The privacy probe (document start, every page): it watches every frame this window's WebSocket receives from the
   room server, and the page itself, and reports (PRIVACY <kind> <detail>) anything this seat must not see of another:
   a Harbourmaster loan, sealed bid amounts before the reveal, Market Tips, handshake contracts and unsigned offers it
   is not a party to, another seat's exact cash (while the game is on), and private actions named in an event's cause.
   window.__privacy holds the counts. window.__MPCFG.clocks (a harness option) adds clocks to the host's create. */
(function () {
  const C = window.__MPCFG || {};
  const post = (m) => { try { window.webkit.messageHandlers.ctl.postMessage({ log: m }); } catch (e) {} };
  const seen = new Set();
  let me = null;
  const P = (window.__privacy = { me: () => me, violations: [], frames: 0, views: 0, events: 0, checks: {} });
  const tick = (k) => (P.checks[k] = (P.checks[k] || 0) + 1);
  function viol(kind, detail) {
    const d = String(detail);
    const k = kind + "|" + d.slice(0, 90);
    if (seen.has(k)) return;
    seen.add(k);
    P.violations.push({ kind, detail: d.slice(0, 300) });
    post(`PRIVACY ${kind} (seat ${me}) ${d.slice(0, 300)}`);
  }
  const isSeat = (x) => typeof x === "string" && /^s[0-7]$/.test(x);
  const other = (x) => isSeat(x) && me !== null && x !== me;
  const SEAT_PRIVATE = /^(banking\/(hmLoan|hmRollover|hmRung|hmReported|hmPaidInKind|smuggling|statement)|bourse\/tip|events\/tipReceived|politics\/darkCall)$/;
  const PRIVATE_ACTION = /^(banking\/hm(Borrow|SetRollover|PayInKind|Report)|politics\/(bribe|dark)|banking\/(smuggle|payPoliceChief))/;
  /** The ledger's sector accounts (edition 3 hides them while the game is on): anything not a seat or a listed company. */
  const SECTOR = /^(EXCHEQUER|ECONOMY|HARBOURMASTER|ESCROW|BANK|MBP_BANK|[A-Z_]+)$/;
  const e3 = (st) => !!st && st.config && (st.config.rulesVersion === undefined || st.config.rulesVersion >= 3);

  /** A redacted cash figure: another seat's cash comes down to the floor of its band (see packages/server redact.ts). */
  const banded = (c) => c === -100 || c === 0 || c === 50000 || (c >= 100000 && c % 100000 === 0);

  function checkState(st, where) {
    if (!st || typeof st !== "object") return;
    tick("state");
    const on = st.status !== "over";
    // exact cash
    const cash = (st.ledger && st.ledger.cash) || {};
    if (on) for (const [k, v] of Object.entries(cash)) if (other(k) && typeof v === "number") { tick("cash"); if (!banded(v)) viol("exact-cash", `${where}: ledger.cash.${k} = ${v}`); }
    // the Harbourmaster's loans
    for (const p of Object.values(st.positions || {})) {
      const t = (p && p.terms) || {};
      if (p.module === "banking" && t.loan === "harbourmaster" && t.discovered !== true) { tick("hm"); if (other(p.debtor) || (p.debtor !== me && p.creditor !== me && isSeat(p.debtor))) viol("hm-loan", `${where}: position ${p.id} debtor ${p.debtor}`); }
    }
    const M = st.modules || {};
    // ---- rules edition 3 (MULTIPLAYER_ECONOMY §5, MAYORALTY §2.8, §6)
    if (on) {
      const companies = (M.bourse && M.bourse.companies) || {};
      for (const [k, v] of Object.entries(cash)) if (!isSeat(k) && !(k in companies) && SECTOR.test(k) && tick("sector") && v !== null) { viol("sector-cash", `${where}: ledger.cash.${k} = ${v}`); }
      for (const r of (M.macro && M.macro.moneySupply) || []) if (tick("moneySupply")) for (const k of ["exchequerCents", "economyCents", "harbourmasterCents"]) if (r && r[k] !== null && r[k] !== undefined) viol("money-supply", `${where}: macro.moneySupply Q${r.quarter}.${k} = ${r[k]}`);
    }
    if (M.macro) {
      tick("phase");
      for (const k of ["phase", "ageInPhase", "tradeFactorMilli"]) if (M.macro[k] !== null && M.macro[k] !== undefined) viol("hidden-phase", `${where}: macro.${k} = ${M.macro[k]}`);
      for (const h of M.macro.history || []) if (h && h.phase) viol("hidden-phase", `${where}: macro.history Q${h.quarter}.phase = ${h.phase}`);
    }
    const contractsSeen = (M.contracts && M.contracts.contracts) || {};
    for (const g of (M.contracts && M.contracts.gifts) || []) { tick("gifts"); if (me && g.from !== me && g.to !== me && !contractsSeen[g.contract]) viol("gift", `${where}: gift ${g.from}->${g.to} on ${g.contract}, a contract this seat cannot see`); }
    const P0 = M.politics || {};
    for (const c of P0.councillors || []) if (c && c.bonus && typeof c.bonus === "object") for (const k of Object.keys(c.bonus)) { tick("bonus"); if (other(k)) viol("council-bonus", `${where}: councillor ${c.id}.bonus.${k}`); }
    const dark = P0.race && P0.race.dark;
    if (dark) {
      tick("dark");
      for (const a of dark.acts || []) { if (other(a.seat)) viol("dark-call", `${where}: race.dark call ${a.tool} by ${a.seat}`); if ("exposed" in a) viol("dark-call", `${where}: race.dark exposure roll of call ${a.id}`); }
      for (const k of Object.keys(dark.used || {})) if (me && !k.startsWith(me + "|")) viol("dark-call", `${where}: race.dark.used ${k}`);
      for (const k of Object.keys(dark.shields || {})) if (other(k)) viol("dark-call", `${where}: race.dark.shields.${k}`);
    }
    for (const r of (M.banking && M.banking.tableRequests) || []) for (const b of r.bids || []) { tick("tableBid"); if (b.seat !== me && b.rateBp !== null && b.rateBp !== undefined) viol("table-bid", `${where}: ${r.id} bid of ${b.seat} at ${b.rateBp}`); }
    for (const [k, h] of Object.entries((M.banking && M.banking.hm && M.banking.hm.seats) || {})) if (other(k) && h && (h.favours || h.policeQuarter)) viol("hm-loan", `${where}: banking.hm.seats.${k} favours ${h.favours} police ${h.policeQuarter}`);
    if (e3(st) && on) for (const [k, f] of Object.entries((st.ledger && st.ledger.entityFlows) || {})) if (other(k) && f && Object.keys(f).length) viol("flows", `${where}: ledger.entityFlows.${k} (${Object.keys(f).join(",")})`);
    if (e3(st)) for (const p of Object.values(st.positions || {})) if (p && p.module === "property" && p.kind === "unpaidRent" && me && p.debtor !== me && p.creditor !== me) viol("unpaid-claim", `${where}: unpaid fee ${p.id} ${p.debtor}->${p.creditor}`);
    P.e3 = e3(st);
    // Market Tips
    for (const [k, list] of Object.entries((M.bourse && M.bourse.tips) || {})) if (other(k) && Array.isArray(list) && list.length) viol("tips", `${where}: bourse.tips.${k} (${list.length})`);
    for (const [k, s] of Object.entries((M.events && M.events.seats) || {})) if (other(k) && s && ((s.tips && s.tips.length) || (s.notes && s.notes.length))) viol("tips", `${where}: events.seats.${k}.tips/notes`);
    // handshake contracts and unsigned offers you are not party to
    for (const c of Object.values((M.contracts && M.contracts.contracts) || {})) {
      tick("contracts");
      const parties = (c.draft && c.draft.parties) || [];
      if (me && !parties.includes(me) && c.proposer !== me) {
        const priv = c.visibility === "private" || (c.draft && c.draft.registered === false) || /offered|rejected|withdrawn/.test(c.status);
        if (priv) viol("contract", `${where}: ${c.id} ${c.status} ${c.draft && c.draft.registered ? "registered" : "handshake"} parties ${parties.join(",")}`);
      }
    }
    for (const f of (M.contracts && M.contracts.handshakeFlows) || []) if (me && f.payer !== me && f.payee !== me) viol("contract", `${where}: handshakeFlow ${f.payer}->${f.payee}`);
    // sealed bids before the reveal
    const bidsOf = (b, path) => { if (b && typeof b === "object" && !Array.isArray(b)) for (const k of Object.keys(b)) if (other(k)) viol("sealed-bid", `${where}: ${path}.${k}`); };
    for (const p of st.pending || []) { if (p.data && p.data.bids) { tick("sealed"); bidsOf(p.data.bids, `pending.${p.id}(${p.kind}).bids`); } if (p.data && p.data.aiLimits) viol("sealed-bid", `${where}: pending.${p.id}.aiLimits`); }
    const pa = M.property && M.property.auctions;
    for (const a of pa ? (Array.isArray(pa) ? pa : Object.values(pa)) : []) if (a && a.kind === "sealed") bidsOf(a.bids, `property.auctions.${a.id}.bids`);
    for (const [id, a] of Object.entries((M.banking && M.banking.auctions) || {})) bidsOf(a && a.bids, `banking.auctions.${id}.bids`);
    if (M.events && M.events.tender) bidsOf(M.events.tender.bids, "events.tender.bids");
    for (const t of (M.politics && M.politics.tenders) || []) for (const b of t.bids || []) if (other(b.seat)) viol("sealed-bid", `${where}: politics.tenders bid of ${b.seat}`);
  }

  function checkEvent(ev, where) {
    if (!ev || typeof ev !== "object") return;
    P.events++;
    const t = String(ev.type || "");
    if (SEAT_PRIVATE.test(t) && other(ev.seat)) viol("private-event", `${where}: ${t} of ${ev.seat}`);
    if (/\/(sealedBid|tenderBid)(Placed)?$/.test(t) && other(ev.seat) && ("cents" in ev || "feeCents" in ev || "bids" in ev)) viol("sealed-bid", `${where}: ${t} of ${ev.seat} cents ${ev.cents}`);
    if (t === "contracts/proposed" && me && !(ev.parties || []).includes(me) && ev.proposer !== me) viol("contract", `${where}: ${t} ${ev.contract} parties ${(ev.parties || []).join(",")}`);
    if ((t === "core/pendingAdded" || t === "core/pendingUpdated") && ev.pending && ev.pending.data && ev.pending.data.bids) for (const k of Object.keys(ev.pending.data.bids)) if (other(k)) viol("sealed-bid", `${where}: ${t} ${ev.pending.kind} bids.${k}`);
    if (t === "core/journal" && ev.entry) {
      const ps = ev.entry.postings || [];
      const hm = ps.some((p) => p.from === "HARBOURMASTER" || p.to === "HARBOURMASTER");
      const mine = ps.some((p) => p.from === me || p.to === me);
      if (hm && !mine && ev.entry.reason !== "banking:harbourmasterDebtSale" && ps.some((p) => isSeat(p.from) || isSeat(p.to))) viol("hm-loan", `${where}: journal ${ev.entry.reason}`);
    }
    if ("balance" in ev && other(ev.seat)) viol("exact-cash", `${where}: ${t} balance of ${ev.seat}`);
    if (/^macro\/(cycleTicked|phaseChanged|surpriseScheduled)$/.test(t)) viol("hidden-phase", `${where}: ${t}`);
    if (t === "politics/mayorElection") {
      const keys = Object.keys(ev.scores || {});
      (P.elections = P.elections || []).push({ q: ev.election && ev.election.quarter, kind: ev.election && ev.election.kind, rows: keys });
      tick("election");
      for (const k of keys) if (other(k)) viol("election-scores", `${where}: Q${ev.election && ev.election.quarter} scores row of ${k}`);
    }
    if (t === "property/rentPaid" && "unpaidCents" in ev && me && ev.payer !== me && ev.owner !== me) viol("unpaid-claim", `${where}: rentPaid unpaid ${ev.payer}->${ev.owner}`);
    if (t === "core/journal" && ev.entry && P.e3) {
      const seats = new Set();
      for (const p of ev.entry.postings || []) { if (isSeat(p.from)) seats.add(p.from); if (isSeat(p.to)) seats.add(p.to); }
      if (me && seats.size && !seats.has(me)) viol("day-book", `${where}: journal ${ev.entry.reason} between ${[...seats].join(",")}`);
    }
  }

  function onFrame(m) {
    P.frames++;
    if (!m || typeof m !== "object") return;
    if (m.t === "seat" && m.seat) me = m.seat;
    if (m.t === "view" && m.view) { P.views++; if (m.view.seat) me = m.view.seat; checkState(m.view.state, `view v${m.view.version}`); P.lastView = m.view.version;
      for (const d of m.view.docket || []) for (const s of [d.reason, d.hint, d.label]) if (typeof s === "string" && /\bhas ƒ\d/.test(s)) viol("exact-cash", `docket ${d.action && d.action.type}: ${s}`); }
    if (m.t === "events") {
      for (const e of m.events || []) checkEvent(e, `events #${m.from}`);
      if (m.cause && other(m.cause.seat) && PRIVATE_ACTION.test(m.cause.type || "")) viol("private-action", `events #${m.from}: cause ${m.cause.type} by ${m.cause.seat}`);
    }
    if (m.t === "reject" && typeof m.message === "string" && /\bhas ƒ\d/.test(m.message)) viol("exact-cash", `reject: ${m.message}`);
  }

  // the page: what the screen shows of another seat (names of the private things, and exact figures on rival chips)
  function scanDom() {
    try {
      const v = window.__game && window.__game.source && window.__game.source.view;
      if (!v || !me) return;
      tick("dom");
      const st = v.state;
      if (st.status === "over") return;
      for (const chip of document.querySelectorAll("#rivals .chip")) {
        const band = chip.querySelector(".band");
        const t = band ? band.textContent : "";
        if (/ƒ\d[\d,]*\.\d\d/.test(t)) viol("exact-cash", `rival chip ${chip.id}: ${t}`);
      }
      const text = (document.getElementById("stage") || document.body).innerText || "";
      const m = text.match(/[^\n]{0,60}\bhas ƒ\d[\d,.]*[^\n]{0,30}/);
      if (m) viol("exact-cash", `page text: ${m[0]}`);
    } catch (e) {}
  }
  setInterval(scanDom, 3000);

  const W = window.WebSocket;
  if (!W || W.__probed) return;
  function PW(url, protocols) {
    const ws = protocols !== undefined ? new W(url, protocols) : new W(url);
    ws.addEventListener("message", (e) => { try { onFrame(JSON.parse(e.data)); } catch (err) {} });
    const send = ws.send.bind(ws);
    ws.send = (d) => {
      if (C.clocks && C.role === "host" && typeof d === "string" && d.indexOf('"t":"create"') >= 0) {
        try { const o = JSON.parse(d); o.settings = Object.assign({}, o.settings, { clocks: C.clocks }); d = JSON.stringify(o); post("[probe] create with clocks " + JSON.stringify(C.clocks)); } catch (e) {}
      }
      return send(d);
    };
    return ws;
  }
  PW.prototype = W.prototype;
  for (const k of ["CONNECTING", "OPEN", "CLOSING", "CLOSED"]) PW[k] = W[k];
  PW.__probed = true;
  window.WebSocket = PW;
})();
