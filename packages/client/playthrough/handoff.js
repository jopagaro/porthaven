/* Scenario: title → Charter Office → game; quit mid-game; Continue; export; import. Phases live in sessionStorage. */
(function () {
  const ss = { get: (k) => sessionStorage.getItem("ho." + k), set: (k, v) => sessionStorage.setItem("ho." + k, typeof v === "string" ? v : JSON.stringify(v)) };
  const ctl = (m) => { try { window.webkit.messageHandlers.ctl.postMessage(m); } catch (e) {} };
  const say = (...a) => ctl({ log: "[handoff] " + a.join(" ") });
  const fail = (what) => { say("FAIL", what); ss.set("fails", (Number(ss.get("fails") || 0) + 1) + ""); };
  const pass = (what) => say("PASS", what);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ------------------------------------------------------------------ the title page (index.html)
  window.__BOTPAGE = async (B) => {
    const phase = ss.get("phase") || "new";
    say("title page, phase", phase);
    await sleep(2500);
    B.shot("title_" + phase);
    // any key leaves the intro for the menu
    await B.press("Enter");
    const menu = await B.until(() => B.first("#pl-new"), 20000);
    if (!menu) { fail("menu did not appear"); ctl({ done: true, code: 6 }); return; }
    await sleep(1200);
    B.shot("menu_" + phase);
    if (phase === "new") {
      B.click(B.first("#pl-new"), "New Game");
      const name = await B.until(() => B.first("#nameInput"), 20000);
      if (!name) { fail("charter form I did not appear"); ctl({ done: true, code: 6 }); return; }
      await sleep(800);
      name.focus(); name.value = "Hand Off"; name.dispatchEvent(new Event("input", { bubbles: true }));
      await sleep(300);
      B.shot("charter_I");
      B.click(B.first("#stampBtn0"), "stamp I");
      if (!(await B.until(() => B.first("#stampBtn1"), 20000))) { fail("form II did not appear"); ctl({ done: true, code: 6 }); return; }
      await sleep(900);
      B.shot("charter_II");
      B.click(B.first("#stampBtn1"), "stamp II");
      const seed = await B.until(() => B.first("#seedInput"), 20000);
      if (!seed) { fail("form III did not appear"); ctl({ done: true, code: 6 }); return; }
      await sleep(900);
      seed.focus(); seed.value = "4242"; seed.dispatchEvent(new Event("input", { bubbles: true }));
      await sleep(300);
      B.shot("charter_III");
      B.click(B.first("#stampBtn2"), "stamp III");
      const begin = await B.until(() => { const b = B.first("#beginBtn"); return b && !b.disabled && b; }, 20000);
      if (!begin) { fail("Gazette Begin did not enable"); ctl({ done: true, code: 6 }); return; }
      const terms = window.__title.charterTerms();
      ss.set("terms", terms);
      ss.set("ch", { name: window.__title.CH.name, seed: window.__title.CH.seed, bg: window.__title.CH.bg, rules: window.__title.CH.rules });
      say("terms", JSON.stringify(terms));
      B.shot("gazette_new");
      ss.set("phase", "play1");
      B.click(begin, "Begin");
      return;
    }
    if (phase === "continue") {
      const c = B.first("#pl-continue");
      if (!c || c.getAttribute("aria-disabled") === "true") { fail("Continue plaque disabled after quitting mid-game"); ctl({ done: true, code: 6 }); return; }
      say("Continue plaque:", c.textContent.replace(/\s+/g, " ").trim());
      B.click(c, "Continue");
      const begin = await B.until(() => { const b = B.first("#beginBtn"); return b && !b.disabled && b; }, 20000);
      if (!begin) { fail("Continue Gazette Begin did not enable"); ctl({ done: true, code: 6 }); return; }
      B.shot("gazette_continue");
      ss.set("phase", "play2");
      B.click(begin, "Begin (continue)");
      return;
    }
    say("unexpected title phase", phase);
    ctl({ done: true, code: 6 });
  };

  // ------------------------------------------------------------------ the game page
  window.__BOTHOOK = {
    async start(A) {
      const phase = ss.get("phase");
      const v = A.sv(), st = v.state;
      say("game page, phase", phase, "hash was", location.hash || "(cleared)", "version", v.version, "Q", st.clock.quarter);
      if (phase === "play1") {
        const terms = JSON.parse(ss.get("terms")), ch = JSON.parse(ss.get("ch"));
        const me = st.seats.find((s) => s.id === A.me);
        const chk = (ok, what) => (ok ? pass(what) : fail(what));
        chk(st.seats.length === terms.seats, `seats ${st.seats.length} = charter ${terms.seats}`);
        chk(me && me.name === "Hand Off", `player name "${me && me.name}"`);
        chk(st.seats.slice(1).every((s, i) => s.kind === "ai" && s.name.replace(/[“”"]/g, "") === terms.chairs[i].rival.replace(/[“”"]/g, "")), `rivals ${st.seats.slice(1).map((s) => s.name).join(", ")} = ${terms.chairs.map((c) => c.rival).join(", ")}`);
        const bgMap = { old: "oldMoney", self: "selfMade", banker: "exBanker", union: "unionMan", barrister: "barrister", spec: "speculator", party: "partyMan", rat: "harbourRat" };
        chk(me && me.background === bgMap[terms.bg], `background ${me && me.background} = ${terms.bg}`);
        const cfg = st.config || {};
        say("state.config keys", Object.keys(cfg).join(","), "rules", JSON.stringify(st.rules || cfg.rules || {}).slice(0, 300));
        const iv = cfg.instantVictories || (st.rules && st.rules.instantVictories);
        if (iv) chk(JSON.stringify([...iv].sort()) === JSON.stringify(["mayor", "monopolist"].filter((k) => terms.victory[k]).sort()), `instant victories ${JSON.stringify(iv)}`);
        const mr = (cfg.rules && cfg.rules.mortgageRule) || (st.rules && st.rules.mortgageRule);
        if (mr) chk(mr === terms.mortgageRule, `mortgage rule ${mr} = ${terms.mortgageRule}`);
        chk(A.cash() === 200000 + (me && me.background === "oldMoney" ? 100000 : 0), `opening cash ${A.fl(A.cash())}`);
        await A.sleep(1500);
        const cont = JSON.parse(localStorage.getItem("ll.continue") || "null");
        const sd = cont && cont.config && cont.config.seed;
        if (sd != null) chk(String(sd) === String(ch.seed), `survey seed in the save ${sd} = charter ${ch.seed}`); else say("no Continue slot yet to read the seed from");
        A.shot("handoff_game_start");
      }
      if (phase === "play2") {
        const want = JSON.parse(ss.get("quitAt") || "null");
        if (want && v.version === want.version && st.clock.quarter === want.q) pass(`Continue resumed at version ${v.version}, Q${st.clock.quarter}, turn ${st.turn.turnNumber}`);
        else fail(`Continue resumed at version ${v.version} Q${st.clock.quarter}, quit at ${JSON.stringify(want)}`);
        const names = st.seats.map((s) => s.name).join(",");
        if (want && names === want.names) pass("same seats after Continue"); else fail("seats differ after Continue: " + names);
        A.shot("continued");
      }
      if (phase === "import") {
        // ?debug page: Continue slot loaded; now Import the exported file through the debug desk
        const before = v.version;
        const exp = JSON.parse(ss.get("exported") || "null");
        const btn = [...document.querySelectorAll("#dbgBar button")].find((b) => b.textContent === "Import");
        if (!btn) { fail("no Import control on the page (debug desk)"); ctl({ done: true, code: 0 }); return "stop"; }
        say("version before import", before, "exported version", exp && exp.version);
        // a click from the app itself (a user gesture), so WebKit opens the file chooser for the hidden file input
        btn.id = "dbgImport";
        ctl({ eval: "document.getElementById('dbgImport').click()" });
        const ok = await A.until(() => A.sv().version === (exp && exp.version) && A.g.queue.length === 0, 15000);
        if (ok) pass(`import loaded version ${A.sv().version}`); else fail(`import did not load (version ${A.sv().version})`);
        A.shot("imported");
        ctl({ done: true, code: 0 });
        return "stop";
      }
    },
    async turn(A, n) {
      const phase = ss.get("phase");
      if (phase === "play1" && n >= 4) {
        // quit through the pause menu: Main Menu → leave card → title
        const v = A.sv();
        ss.set("quitAt", { version: v.version, q: v.state.clock.quarter, names: v.state.seats.map((s) => s.name).join(",") });
        say("quitting at version", v.version);
        await A.press("Escape");
        const m = await A.until(() => A.first("#qzPl-menu"), 4000);
        if (!m) { fail("pause did not open"); return; }
        await A.sleep(600);
        A.click(m, "Main Menu");
        const go = await A.until(() => A.first("#qzLeaveGo"), 4000);
        if (!go) { fail("leave card did not open"); return; }
        A.shot("leave_card");
        ss.set("phase", "continue");
        A.click(go, "To the main menu");
        // the page unloads when the title has taken over; on a busy machine that can take a while
        await A.sleep(30000);
        fail("did not leave the game page");
        return "stop";
      }
      if (phase === "play2" && n >= 2) {
        // Save from the pause menu: Continue slot + file
        await A.press("Escape");
        const s = await A.until(() => A.first("#qzPl-save"), 4000);
        if (!s) { fail("pause did not open (save)"); return; }
        await A.sleep(600);
        const v = A.sv();
        A.click(s, "Save the Ledger");
        await A.sleep(2500);
        ss.set("exported", { version: v.version });
        const cont = JSON.parse(localStorage.getItem("ll.continue") || "null");
        if (cont && cont.actions.length === v.version) pass(`Continue slot holds ${cont.actions.length} actions`); else fail(`Continue slot holds ${cont && cont.actions.length}, view version ${v.version}`);
        A.shot("saved");
        const r = A.first("#qzPl-resume"); if (r) A.click(r, "resume");
        await A.sleep(800);
        // play two more turns so the Continue slot moves past the exported file, then import the file
        ss.set("phase", "play3");
        return;
      }
      if (phase === "play3" && n >= 4) {
        ss.set("phase", "import");
        say("going to ?debug for import");
        location.href = "play.html?debug#continue";
        await A.sleep(5000);
        return "stop";
      }
    },
  };
})();
