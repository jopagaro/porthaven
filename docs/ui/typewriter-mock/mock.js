(function () {
  if (window.top !== window) return;
  const DIR = "/private/tmp/claude-501/-Users-johnpaulroche-coding-projects-monopoly/4cff17d3-95a5-4875-9eb2-2a511760b806/scratchpad/mock";
  const ctl = (m) => { try { window.webkit.messageHandlers.ctl.postMessage(m); } catch (e) {} };
  const log = (s) => ctl({ log: "[mock] " + s });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const until = async (fn, ms) => { const t = performance.now(); while (performance.now() - t < ms) { try { const v = fn(); if (v) return v; } catch (e) {} await sleep(80); } return null; };
  function press(el) {
    el.scrollIntoView({ block: "nearest" });
    const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const t = document.elementFromPoint(x, y) || el;
    const o = { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", button: 0, isPrimary: true };
    t.dispatchEvent(new PointerEvent("pointerdown", o)); t.dispatchEvent(new MouseEvent("mousedown", o));
    t.dispatchEvent(new PointerEvent("pointerup", o)); t.dispatchEvent(new MouseEvent("mouseup", o)); t.dispatchEvent(new MouseEvent("click", o));
  }
  const shot = (n) => ctl({ shot: `${DIR}/${n}.png` });

  const CSS = `
  .nt-tw{margin:0 0 14px;border:1px solid rgba(60,40,20,.28);background:linear-gradient(#f7f1e1,#efe5cd);box-shadow:inset 0 1px 0 #fffaf0,0 1px 2px rgba(40,25,10,.12);padding:10px 14px 12px;position:relative}
  .nt-tw__k{display:flex;justify-content:space-between;align-items:baseline;font:600 12px/1 "IM Fell English SC",serif;letter-spacing:.22em;text-transform:uppercase;color:#5a4530;margin-bottom:8px}
  .nt-tw__k small{font:italic 13px/1 "Libre Caslon Text",serif;letter-spacing:0;text-transform:none;color:#7a6650}
  .nt-tw__row{display:flex;gap:12px;align-items:stretch}
  .nt-tw__paper{flex:1;min-height:52px;background:#fffdf6;border:1px solid rgba(60,40,20,.22);border-bottom:2px solid rgba(60,40,20,.35);padding:9px 12px;font:17px/1.45 "Special Elite",monospace;color:#2a1d12;background-image:repeating-linear-gradient(transparent 0 23.5px,rgba(90,120,160,.12) 23.5px 24.5px)}
  .nt-tw__paper.is-dim{color:#6d5f50}
  .nt-tw__paper i.caret{display:inline-block;width:9px;height:18px;background:#2a1d12;vertical-align:-3px;margin-left:1px}
  .nt-tw__paper .ph{color:#a2927e;font-style:normal}
  .nt-tw__btns{display:flex;flex-direction:column;gap:6px;justify-content:center}
  .nt-tw__btns .ll-btn{min-width:150px;white-space:nowrap}
  .nt-tw{flex-shrink:0;margin:0}
  .nt-tw .nt-notes{margin:10px 0 0;padding:8px 12px;font-size:14.5px;line-height:1.4}
  .nt-tw .nt-notes h4{margin-bottom:4px}
  .nt-notes.is-two ul{column-count:2;column-gap:28px}
  .nt-notes.is-two li{break-inside:avoid}
  #dlSheet.nt-drafted .dl-trays{min-height:0}
  #dlSheet.nt-drafted .dl-tray{padding:8px 12px 8px}
  #dlSheet.nt-drafted .dl-tray__hint{min-height:34px;padding:4px 10px;font-size:16px}
  .nt-tw .nt-foot{margin-top:2px}
  .nt-notes.is-two ul{column-fill:balance}
  #dlSheet.nt-drafted .dl-tray{max-height:150px}
  .nt-tw.is-compact{padding:8px 14px}
  .nt-tw.is-compact .nt-tw__k{margin-bottom:6px}
  .nt-tw.is-compact .nt-tw__row{align-items:center}
  .nt-tw.is-compact .nt-tw__paper{min-height:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:6px 12px;background-image:none;position:relative;padding-right:120px}
  .nt-tw.is-compact .nt-tw__btns{flex-direction:row}
  .nt-tw.is-compact .nt-tw__btns .ll-btn{min-width:0;padding-left:16px;padding-right:16px}
  .nt-tw__paper .nt-stamp{right:8px;top:50%;margin-top:-12px}
  .nt-notes.is-after{margin:12px 0 4px}
  .nt-stamp{position:absolute;right:190px;top:6px;transform:rotate(-6deg);border:2px solid #7a2a1e;color:#7a2a1e;font:700 13px/1 "Special Elite",monospace;letter-spacing:.18em;padding:4px 8px;opacity:.85;background:rgba(255,250,240,.4)}
  .nt-notes{margin:0 0 14px;border-left:3px solid #2f3e5c;background:rgba(47,62,92,.06);padding:10px 14px;font:15px/1.45 "Libre Caslon Text",serif;color:#2a1d12}
  .nt-notes h4{margin:0 0 6px;font:600 12px/1 "IM Fell English SC",serif;letter-spacing:.2em;text-transform:uppercase;color:#2f3e5c}
  .nt-notes ul{margin:0;padding:0;list-style:none}
  .nt-notes li{margin:3px 0;padding-left:18px;position:relative}
  .nt-notes li:before{content:"·";position:absolute;left:6px;font-weight:700}
  .nt-notes li b{font-weight:700}
  .nt-notes.is-ask{border-left-color:#8a5a12;background:rgba(160,110,30,.08)}
  .nt-notes.is-ask h4{color:#8a5a12}
  .nt-notes.is-counsel{border-left-color:#3d5a3a;background:rgba(61,90,58,.07)}
  .nt-notes.is-counsel h4{color:#3d5a3a}
  .nt-notes .nt-foot{margin-top:6px;font:italic 13px/1.3 "Libre Caslon Text",serif;color:#6d5f50}
  `;

  function typewriter(text, { caret = false, dim = false, stamp = null, primary = "Draft it", secondary = null, ph = false, compact = false } = {}) {
    const paper = ph
      ? `<span class="ph">Type the deal in your own words: what you give, what you ask, and any terms…</span>`
      : `${text}${caret ? '<i class="caret"></i>' : ""}`;
    return `<div class="nt-tw${compact ? " is-compact" : ""}" id="ntTw">
      <div class="nt-tw__k"><span>The typewriter · type the deal</span><small>The Notary drafts it onto this sheet. Nothing is sent until you press Send by tube.</small></div>
      <div class="nt-tw__row">
        <div class="nt-tw__paper${dim ? " is-dim" : ""}">${paper}${stamp ? `<span class="nt-stamp">${stamp}</span>` : ""}</div>
        <div class="nt-tw__btns">
          <button class="ll-btn" type="button">${primary}</button>
          ${secondary ? `<button class="ll-btn ll-btn--secondary" type="button">${secondary}</button>` : ""}
        </div>
      </div>
    </div>`;
  }
  function notes(kind, title, items, foot) {
    return `<div class="nt-notes ${kind}" id="ntNotes"><h4>${title}</h4><ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>${foot ? `<div class="nt-foot">${foot}</div>` : ""}</div>`;
  }
  let CUR = "";
  let AFTER = false;
  let GEN = 0;
  function ensure() {
    const mid = $("#dlSheet .dl-mid");
    if (!mid || !CUR) return;
    if (mid.getAttribute("data-nt") === String(GEN) && $("#ntTw", mid)) return;
    $$("#ntTw, #ntNotes", mid).forEach((e) => e.parentNode.removeChild(e));
    mid.insertAdjacentHTML("afterbegin", CUR);
    const n = $("#ntNotes", mid);
    const tw = $("#ntTw", mid);
    if (n && tw) tw.appendChild(n);
    const sh = $("#dlSheet");
    if (sh) sh.classList.toggle("nt-drafted", AFTER);
    mid.setAttribute("data-nt", String(GEN));
  }
  new MutationObserver(() => ensure()).observe(document.documentElement, { childList: true, subtree: true });
  function put(_mid, html) { CUR = html; GEN++; ensure(); }

  window.addEventListener("load", async () => {
    const st = document.createElement("style"); st.textContent = CSS; document.head.appendChild(st);
    const chip = await until(() => $$("#rivals .chip").find((c) => c.getBoundingClientRect().width > 2), 60000);
    if (!chip) { log("no chip"); ctl({ done: true, code: 1 }); return; }
    await sleep(1500);
    press(chip);
    const dl = await until(() => $("#dlSheet"), 5000);
    if (!dl) { log("no sheet"); ctl({ done: true, code: 2 }); return; }
    await sleep(900);
    const mid = $(".dl-mid", dl);
    await document.fonts.ready;

    // 0. As the sheet opens: the typewriter is empty, above the trays.
    put(mid, typewriter("", { ph: true }));
    await sleep(1000); shot("mock_0_open"); await sleep(4000);

    // 1. Typing.
    const words = "Lend the Baron ƒ500 at 8% a year, paid back over 4 quarters, and he gives me first refusal on his next deed.";
    put(mid, typewriter(words, { caret: true }));
    await sleep(1000); shot("mock_1_typing"); await sleep(4000);

    // 2. A question back: the Notary will not fill in a price.
    put(mid, typewriter("Sell the Baron my lot on Wharf Row for whatever's fair.", { dim: true, primary: "Draft it", secondary: "Clear" }) +
      notes("is-ask", "The Notary needs to know", [
        "<b>Which deed?</b> You hold no deed on Wharf Row.",
        "<b>At what price?</b> Name a sum in florins; the Notary does not set prices.",
      ], "Nothing has been put on the sheet."));
    await sleep(1000); shot("mock_2_question"); await sleep(4000);

    // 3. Drafted: the real sheet is filled (the Loan clause, through its own control), with the Notary's notes.
    const loan = $$("#dlSheet button").find((b) => /Loan/i.test(b.textContent));
    if (loan) { press(loan); await sleep(900); }
    AFTER = true;
    put(mid, typewriter(words, { dim: true, stamp: "DRAFTED", primary: "Read it over", secondary: "Type again", compact: true }) +
      notes("is-after", "What the Notary put on the sheet", [
        "<b>Clause I, a loan:</b> you lend Baron Ashgrove ƒ500 at 8% a year over 4 quarters.",
        "<b>Assumed:</b> equal quarterly instalments, the first at the close of Q2 · Year 1.",
        "<b>Not drafted:</b> “first refusal on his next deed”. The Bureau has no such clause.",
      ], "Change anything on the sheet as usual before you send it."));
    await sleep(500); shot("mock_3_drafted"); await sleep(4000);

    // 4. Read it over: counsel's facts about the terms, no verdict.
    put(mid, typewriter(words, { dim: true, stamp: "DRAFTED", primary: "Read it over", secondary: "Type again", compact: true }) +
      notes("is-counsel is-after is-two", "Read over · the terms as written", [
        "<b>On signing,</b> ƒ500 moves from your cash to Baron Ashgrove's.",
        "<b>Back to you:</b> 4 payments of ƒ131.31, one at each quarter's close, ƒ525.24 in all.",
        "<b>Security:</b> nothing is pledged. If he is bankrupt, the unpaid balance is a claim on his receiver with his other debts.",
        "<b>Registered:</b> the Bureau enforces it; the fee is ƒ15, paid by you when it takes effect.",
        "<b>Gift tax:</b> none at signing.",
      ], "Facts about the terms only. It does not say whether the deal is a good one."));
    await sleep(500); shot("mock_4_readover"); await sleep(4000);
    ctl({ done: true, code: 0 });
  });
})();
