// Builds the Mac app's www/: the client's build output (packages/client/dist: the
// title page as index.html, the game as play.html, the shared libraries), plus the
// mock-up pages under www/ref/ for reference, with their file launcher as
// www/ref/index.html and a small "back" control on each page.
//
//   node scripts/prepare-www.mjs            builds @lien/client first
//   LL_SKIP_CLIENT_BUILD=1 node ...         uses the existing packages/client/dist
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, copyFileSync, cpSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const repo = join(root, "..", "..");
const docs = join(repo, "docs");
const client = join(repo, "packages", "client");
const dist = join(client, "dist");
const www = join(root, "www");
const ref = join(www, "ref");

// 1. The game: the client build.
if (!process.env.LL_SKIP_CLIENT_BUILD) {
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const r = spawnSync(npm, ["run", "build", "-w", "@lien/client"], { cwd: repo, stdio: "inherit" });
  if (r.status !== 0) {
    console.error("the client build failed");
    process.exit(r.status ?? 1);
  }
}
if (!existsSync(join(dist, "index.html")) || !existsSync(join(dist, "play.html"))) {
  console.error(`no client build at ${dist} (run: npm run build -w @lien/client)`);
  process.exit(1);
}
rmSync(www, { recursive: true, force: true });
mkdirSync(www, { recursive: true });
cpSync(dist, www, { recursive: true, filter: (p) => !p.endsWith(".map") });

// 2. The mock-ups, for reference: www/ref/.
const PAGES = [
  { file: "title.html", title: "Title & Main Menu (mock-up)" },
  { file: "ingame.html", title: "In Game" },
  { file: "porthaven-map.html", title: "The City" },
  { file: "desk-ux.html", title: "The Magnate's Desk" },
  { file: "art-direction.html", title: "Art Direction" },
  { file: "ui/dice.html", title: "Dice & Movement" },
  { file: "ui/moments.html", title: "Moment Cards" },
  { file: "ui/book-estate.html", title: "Book I · Estate" },
  { file: "ui/book-money.html", title: "Book II · Money" },
  { file: "ui/book-market.html", title: "Book III · Market" },
  { file: "ui/book-deals.html", title: "Book IV · Deals" },
  { file: "ui/book-cityhall.html", title: "Book V · City Hall" },
  { file: "ui/post-deals.html", title: "Post & Deals" },
  { file: "ui/gazette.html", title: "The Gazette" },
  { file: "ui/terminal.html", title: "The Terminal" },
  { file: "ui/council.html", title: "Council Chamber" },
  { file: "ui/pause-end.html", title: "Pause & End of Game" },
  { file: "ui/kit-v2.html", title: "UI Kit" },
  { file: "street/index.html", title: "Street View" },
];

mkdirSync(ref, { recursive: true });
// Shared assets the pages load (kit v2, portraits, cards, audio, street renderer, Almanac text).
for (const dir of ["ui", "art", "audio", "street", "content"]) {
  const src = join(docs, dir);
  if (existsSync(src)) cpSync(src, join(ref, dir), { recursive: true });
}

// Artifact pages are written without <html>/<head>; give them a proper document shell.
const shell = (body) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"></head><body>${body}</body></html>`;

// Each reference page links back to the reference launcher (⌘[) and on to the game.
const backControl = (up) => `
<a id="ll-back" href="${up}index.html" title="Back to the reference pages (⌘[)" style="position:fixed;left:12px;bottom:12px;z-index:2147483647;font:13px 'Special Elite','Courier New',monospace;letter-spacing:.08em;text-transform:uppercase;color:#efe6cf;background:#2b2a26;border:1px solid #b08d3c;border-bottom-width:3px;padding:6px 10px;border-radius:3px;text-decoration:none;opacity:.82">← Reference</a>
<script>addEventListener("keydown",e=>{if(e.metaKey&&e.key==="["){e.preventDefault();location.href="${up}index.html";}});</script>`;

const available = [];
for (const p of PAGES) {
  const src = join(docs, p.file);
  if (!existsSync(src)) continue;
  const html = readFileSync(src, "utf8");
  const extra = backControl(p.file.includes("/") ? "../" : "");
  const doc = /<html[\s>]/i.test(html) ? html.replace(/<\/body>/i, `${extra}</body>`) : shell(html + extra);
  writeFileSync(join(ref, p.file), doc);
  available.push({ file: p.file, title: p.title });
}
copyFileSync(join(here, "launcher.html"), join(ref, "index.html"));
writeFileSync(join(ref, "pages.json"), JSON.stringify(available));
console.log(`www ready: the game (index.html, play.html) + ${available.length} reference pages under ref/`);
