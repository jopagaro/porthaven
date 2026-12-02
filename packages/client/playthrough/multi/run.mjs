#!/usr/bin/env node
/* The multiplayer play-through: one room server (packages/server, from source) serving a client build, and one
   off-screen WKWebView (../playwk.swift) per person at the table, each driven by ../bot.js through real clicks and keys.
   The first person hosts: title → Play with Friends → Host on this Mac (fake-tauri.js stands in for the Mac app's
   host_start / host_status / host_stop) → the Charter Office → the lobby. The others join by the room's
   /join/<CODE> link on the machine's LAN address, as a friend's browser would.

     node run.mjs <scenario.json> [outDir]

   See README.md for the scenario format. Output: <outDir>/<seat name>/ (log.txt, screenshots, downloads),
   <outDir>/server.log, <outDir>/saves/, <outDir>/summary.json. */
import { spawn, execFileSync } from "node:child_process";
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PT = resolve(HERE, "..");
const REPO = resolve(PT, "..", "..", "..");
const scenFile = process.argv[2];
if (!scenFile) { console.error("usage: node run.mjs <scenario.json> [outDir]"); process.exit(2); }
const SC = JSON.parse(readFileSync(scenFile, "utf8"));
const OUT = resolve(process.argv[3] ?? join(HERE, ".runs", SC.name ?? "run"));
mkdirSync(OUT, { recursive: true });
const PORT = Number(process.env.MP_PORT) || SC.port || 4226;
// WebKit refuses to load from its blocked ports (4190 is ManageSieve, 6000 X11, ...): the page would never load.
if ([4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6697, 10080].includes(PORT)) { console.error(`port ${PORT} is one WebKit will not load from: pick another`); process.exit(2); }
const DIST = resolve(process.env.MP_CLIENT || SC.client || join(REPO, "packages", "client", "dist"));
const T0 = Date.now();
const ts = () => ((Date.now() - T0) / 1000).toFixed(1).padStart(7);
const say = (...a) => console.log(ts(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ the harness binary
const BIN = join(PT, ".bin", "playwk");
if (!existsSync(BIN)) { mkdirSync(dirname(BIN), { recursive: true }); execFileSync("swiftc", ["-O", join(PT, "playwk.swift"), "-o", BIN], { stdio: "inherit" }); }

// ------------------------------------------------------------------ the room server
const saves = join(OUT, "saves");
mkdirSync(saves, { recursive: true });
const srvLog = createWriteStream(join(OUT, "server.log"));
const srvArgs = [join(REPO, "node_modules", ".bin", "vite-node"), join(REPO, "packages", "server", "src", "main.ts"), "--", "--port", String(PORT), "--client", DIST, "--save-dir", saves, "--takeover", String(SC.takeoverMs ?? 120000)];
if (SC.aiDelayMs != null) srvArgs.push("--ai-delay", String(SC.aiDelayMs));
const server = spawn(process.execPath, srvArgs, { cwd: join(REPO, "packages", "server"), stdio: ["pipe", "pipe", "pipe"] });
let ready = null;
const serverLines = [];
const onSrv = (buf) => {
  for (const line of String(buf).split("\n")) {
    if (!line) continue;
    srvLog.write(`${ts()} ${line}\n`);
    serverLines.push(line);
    if (line.startsWith("LIEN_SERVER_READY ")) ready = JSON.parse(line.slice(18));
  }
};
server.stdout.on("data", onSrv);
server.stderr.on("data", onSrv);
for (let i = 0; i < 600 && !ready; i++) await sleep(100);
if (!ready) { say("FATAL the room server did not start"); server.kill(); process.exit(3); }
const lanIp = (ready.lan && ready.lan[0] && ready.lan[0].address) || "127.0.0.1";
const LOCAL = `http://127.0.0.1:${PORT}`;
// The friends' windows join on the LAN address only with SC.lan: true. A WKWebView in a helper binary is subject to
// macOS's Local Network privacy (it waits on a permission no one can give off screen), so by default they use loopback.
const LAN = `http://${SC.lan === true ? lanIp : "127.0.0.1"}:${PORT}`;
say("server ready on", LOCAL, "LAN", LAN, "client", DIST);

// ------------------------------------------------------------------ the people
const people = SC.people.map((p, i) => ({ ...p, i, role: i === 0 ? "host" : "join", dir: join(OUT, p.name), proc: null, runs: 0, room: null, exited: false, kills: 0, lines: 0 }));
const read = (f) => readFileSync(join(HERE, f), "utf8");
const botSrc = readFileSync(join(PT, "bot.js"), "utf8");

function botFile(p) {
  const cfg = Object.assign({ role: p.role, player: p.name, people: SC.people.length, ai: SC.ai ?? 0, difficulty: SC.difficulty ?? "normal", mp: true }, SC.bot ?? {}, p.cfg ?? {}, { name: p.name, shots: p.dir, run: p.runs });
  const f = join(p.dir, `bot.${p.runs}.js`);
  writeFileSync(f, `window.__BOTCFG = ${JSON.stringify(cfg)};\n` + read("seat.js") + "\n" + botSrc);
  return f;
}
function preFile(p) {
  // the document-start scripts: the privacy probe on the socket, the Mac app's bridge for the host, and (on a
  // relaunch) the storage a real browser would have kept: the chair this window holds (ll.room).
  let s = `window.__MPCFG = ${JSON.stringify({ name: p.name, role: p.role, run: p.runs, clocks: SC.clocks ?? null })};\n` + read("privacy.js");
  if (p.role === "host") s += "\n" + read("fake-tauri.js");
  if (p.room && p.runs > 0) s += `\n(function(){ try { if (!sessionStorage.getItem("mp.restored")) { localStorage.setItem("ll.room", ${JSON.stringify(p.room)}); localStorage.setItem("mp.killedAt", ${JSON.stringify(String(p.killedAt ?? ""))}); sessionStorage.setItem("mp.done", ${JSON.stringify(p.done ?? "[]")}); sessionStorage.setItem("mp.ingame", "1"); sessionStorage.setItem("mp.restored", "1"); } } catch (e) {} })();`;
  const f = join(p.dir, `pre.${p.runs}.js`);
  writeFileSync(f, s);
  return f;
}

let code = null;
function launch(p, url) {
  mkdirSync(p.dir, { recursive: true });
  const bot = botFile(p), pre = preFile(p);
  const log = createWriteStream(join(p.dir, `log.${p.runs}.txt`));
  say("launch", p.name, p.role, "run", p.runs, url);
  const env = { ...process.env, PRE_JS: pre, DL_DIR: p.dir };
  const args = [url, "1920", "1080", bot, String(SC.timeoutSec ?? 5400)];
  if (p.role === "host") args.push("LATEST"); // the room sheet's Load answers the file chooser with the newest save
  const proc = spawn(BIN, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  p.proc = proc;
  p.exited = false;
  let tail = "";
  const onLine = (line) => {
    log.write(line + "\n");
    p.lines++;
    const m = line.match(/LLROOM (\{.*\})/);
    if (m) p.room = m[1];
    if (/ROOMCODE ([A-Z]{4})/.test(line) && !code) code = line.match(/ROOMCODE ([A-Z]{4})/)[1];
    const d = line.match(/MPDONE (\[.*\])/);
    if (d) p.done = d[1];
    const k = line.match(/KILLME (\d+) (\d+)/);
    if (k) p.killedAt = k[2];
    if (/\bKILLME\b/.test(line) && !p.killing) kill(p, line);
    if (/\bPUTSAVE\b/.test(line)) putSave(p);
    if (/GLITCH|STUCK|INEFFECTIVE|REFUSED|PRIVACY|FAIL|CONSOLE (error|uncaught|unhandled)|BOT CRASH|FATAL|CRASH/.test(line)) console.log(ts(), `[${p.name}]`, line.slice(0, 400));
    else if (SC.echo && /\[(mp|seat)/.test(line)) console.log(ts(), `[${p.name}]`, line.slice(0, 300));
  };
  const onData = (b) => { tail += String(b); const parts = tail.split("\n"); tail = parts.pop(); parts.forEach(onLine); };
  proc.stdout.on("data", onData);
  proc.stderr.on("data", onData);
  proc.on("exit", (c, sig) => { if (tail) onLine(tail); log.write(`exit ${c} ${sig ?? ""}\n`); log.end(); p.exited = true; p.code = c; p.signal = sig; say("exit", p.name, "run", p.runs, c, sig ?? ""); });
  return proc;
}

/** The host's "endgame" task: the scenario's late save (SC.endgame, made by endgame.ts) is put in the host's download
 *  folder as its newest .json, so the room sheet's Load (its file chooser answers with the newest) picks it. */
let endgameFile = null, egProc = null;
if (SC.endgame) {
  // made now, in the background (a minute or two): a fresh game for this many people, played by the AI to its end
  const out = join(OUT, "endgame.json");
  const eg = spawn(process.execPath, [join(REPO, "node_modules", ".bin", "vite-node"), join(HERE, "endgame.ts"), "--", `fresh:${SC.people.length}`, out, String(SC.endgame.before ?? 8)], { cwd: join(REPO, "packages", "server"), stdio: ["ignore", "pipe", "pipe"] });
  egProc = eg;
  let egOut = "";
  eg.stdout.on("data", (b) => (egOut += b));
  eg.stderr.on("data", (b) => (egOut += b));
  eg.on("exit", (c) => { const m = egOut.match(/ENDGAME (\{.*\})/); if (c === 0 && m) { endgameFile = out; say("endgame save ready:", m[1].slice(0, 300)); } else say("FAIL the endgame save could not be made:", egOut.slice(-400)); });
}
function putSave(p) {
  const src = endgameFile;
  if (!src || !existsSync(src)) { say("FAIL PUTSAVE: the endgame save is not ready", src); return; }
  const to = join(p.dir, `endgame-${Date.now()}.json`);
  copyFileSync(src, to);
  say("PUTSAVE", src, "→", to);
}

/** A browser killed mid-game (the window closed, the laptop died): no goodbye on the socket. Relaunched later at the
 *  address it was on, with the storage a real browser keeps. */
async function kill(p, line) {
  p.killing = true;
  const down = Number((line.match(/KILLME (\d+)/) || [])[1] || SC.killDownMs || 30000);
  say("KILL", p.name, "for", down, "ms (SIGKILL; ll.room kept:", !!p.room, ")");
  p.kills++;
  p.proc.kill("SIGKILL");
  await sleep(down);
  p.runs++;
  p.killing = false;
  launch(p, `${p.role === "host" ? LOCAL : LAN}/play.html?join=${code}`);
}

const host = people[0];
launch(host, `${LOCAL}/index.html`);
// the code: the host's lobby shows it (and logs ROOMCODE); the server lists the room too
for (let i = 0; i < 1800 && !code; i++) {
  await sleep(200);
  if (i % 5 === 0) try { const j = await (await fetch(`${LOCAL}/api/rooms`)).json(); if (j.rooms && j.rooms[0]) code = j.rooms[0].room ?? j.rooms[0].code; } catch (e) {}
  if (host.exited) break;
}
if (!code) { say("FATAL no room code"); await shutdown(4); }
say("ROOM", code);
// one friend at a time, each seated before the next rings: the chairs (and so the seat ids the tasks and answers name)
// follow the scenario's order however slow the machine is
const seatedNow = async () => { try { const j = await (await fetch(`${LOCAL}/api/rooms/${code}`)).json(); return j.seats.filter((s) => s.claimed).length; } catch (e) { return -1; } };
for (const [k, p] of people.slice(1).entries()) {
  await sleep(SC.joinGapMs ?? 2500);
  launch(p, `${LAN}/join/${code}`);
  for (let i = 0; i < 240 && (await seatedNow()) < k + 2 && !p.exited; i++) await sleep(500);
}

// ------------------------------------------------------------------ until everyone is done
const deadline = T0 + (SC.timeoutSec ?? 5400) * 1000 + 60000;
while (Date.now() < deadline) {
  await sleep(1000);
  if (people.every((p) => p.exited && !p.killing)) break;
}
await shutdown(0);

async function shutdown(code0) {
  for (const p of people) if (p.proc && !p.exited) p.proc.kill("SIGTERM");
  if (egProc && egProc.exitCode === null) egProc.kill("SIGTERM");
  await sleep(1500);
  // the room's last state, from the server's own status
  let status = null;
  try { status = await (await fetch(`${LOCAL}/status.json`)).json(); } catch (e) {}
  server.kill("SIGTERM");
  await sleep(1500);
  const summary = { name: SC.name, room: code, seconds: Math.round((Date.now() - T0) / 1000), people: [], server: { takeovers: serverLines.filter((l) => /AI takes over/.test(l)), saves: readdirSync(saves), errors: serverLines.filter((l) => /error|Error|ERR/.test(l)).slice(0, 40), status } };
  for (const p of people) {
    const logs = (existsSync(p.dir) ? readdirSync(p.dir) : []).filter((f) => /^log\.\d+\.txt$/.test(f)).sort();
    const text = logs.map((f) => readFileSync(join(p.dir, f), "utf8")).join("\n");
    const sums = [...text.matchAll(/SUMMARY (\{.*\})$/gm)].map((m) => { try { return JSON.parse(m[1]); } catch (e) { return null; } }).filter(Boolean);
    const grab = (re) => [...new Set(text.split("\n").filter((l) => re.test(l)).map((l) => l.replace(/^\s*[\d.]+\s/, "").replace(/\[bot [\d.]+\]\s*/, "").slice(0, 300)))];
    summary.people.push({
      name: p.name, role: p.role, runs: p.runs + 1, kills: p.kills, exit: p.code,
      errors: grab(/CONSOLE (error|uncaught|unhandledrejection)|BOT CRASH|FATAL|CRASH web/),
      privacy: grab(/PRIVACY/),
      fails: grab(/\bFAIL\b/), passes: grab(/\bPASS\b/),
      table: grab(/ELECTION Q|election night|game over seen|GAME OVER|GIFT on record|settled|LOADED/),
      stuck: grab(/\bSTUCK\b|\bSTALL\b/), ineffective: grab(/INEFFECTIVE/), refused: grab(/REFUSED/), glitches: grab(/GLITCH/),
      bot: sums[sums.length - 1] ? { end: sums.at(-1).end, turns: sums.reduce((a, s) => a + (s.turns || 0), 0), quarters: sums.at(-1).quarters, m2: sums.at(-1).m2, mp: sums.at(-1).mp, bought: sums.at(-1).bought, built: sums.at(-1).built, auctionsWon: sums.at(-1).auctionsWon } : null,
    });
  }
  writeFileSync(join(OUT, "summary.json"), JSON.stringify(summary, null, 2));
  say("SUMMARY", join(OUT, "summary.json"));
  for (const p of summary.people) say(p.name, `errors ${p.errors.length} privacy ${p.privacy.length} fails ${p.fails.length} stuck ${p.stuck.length} ineffective ${p.ineffective.length} refused ${p.refused.length} glitches ${p.glitches.length}`, JSON.stringify(p.bot && p.bot.end));
  process.exit(code0);
}
