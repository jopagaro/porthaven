// Copies the playable/prototype pages from docs/ into www/ for the Mac app,
// adds the launcher as index.html, and injects a small "back to launcher" control.
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const docs = join(root, "..", "..", "docs");
const www = join(root, "www");

rmSync(www, { recursive: true, force: true });
mkdirSync(www, { recursive: true });

const PAGES = [
  { file: "title.html", title: "Title & Main Menu", entry: true },
  { file: "ingame.html", title: "In Game" },
  { file: "porthaven-map.html", title: "The City" },
  { file: "desk-ux.html", title: "The Magnate's Desk" },
  { file: "art-direction.html", title: "Art Direction" },
];

// Artifact pages are written without <html>/<head>; give them a proper document shell.
const shell = (body) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"></head><body>${body}</body></html>`;

const backControl = `
<a id="ll-back" href="index.html" title="Back to the main menu (⌘[)" style="position:fixed;left:12px;bottom:12px;z-index:2147483647;font:13px 'Special Elite','Courier New',monospace;letter-spacing:.08em;text-transform:uppercase;color:#efe6cf;background:#2b2a26;border:1px solid #b08d3c;border-bottom-width:3px;padding:6px 10px;border-radius:3px;text-decoration:none;opacity:.82">← Main menu</a>
<script>addEventListener("keydown",e=>{if(e.metaKey&&e.key==="["){e.preventDefault();location.href="index.html";}});</script>`;

const available = [];
for (const p of PAGES) {
  const src = join(docs, p.file);
  if (!existsSync(src)) continue;
  const html = readFileSync(src, "utf8");
  const extra = p.entry ? "" : backControl;
  const doc = /<html[\s>]/i.test(html) ? html.replace(/<\/body>/i, `${extra}</body>`) : shell(html + extra);
  writeFileSync(join(www, p.file), doc);
  available.push(p.file);
}

// The game boots into the title screen when it exists; the file launcher is the fallback.
if (available.includes("title.html")) {
  copyFileSync(join(www, "title.html"), join(www, "index.html"));
  copyFileSync(join(here, "launcher.html"), join(www, "files.html"));
} else {
  copyFileSync(join(here, "launcher.html"), join(www, "index.html"));
}
writeFileSync(join(www, "pages.json"), JSON.stringify(available));
console.log(`www ready: ${available.join(", ")}`);
