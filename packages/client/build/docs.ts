/**
 * The bridge between the mock-ups in docs/ and the client build.
 *
 * 1. The title page. index.html is docs/title.html, byte for byte, except the hand-off:
 *    - title.html's one HANDOFF line (where Begin, Host, Join and Rejoin go, and whether this copy can host) is
 *      replaced: Begin goes to play.html (#new or #continue) instead of the mock-up's ingame.html; a hosted table's
 *      Begin to play.html#host (the lobby: host_start, the code, the LAN addresses); Join with a Code to
 *      play.html?join=CODE; Rejoin to play.html#room. Only the Mac app (Tauri) offers Host.
 *    - one head script, before anything is drawn: an address carrying ?join=CODE (the room server's /join/CODE
 *      redirect lands on /index.html?join=CODE) goes straight on to play.html's join flow.
 *    Vite never processes it (no CSS or script rewriting), so the approved intro stays pixel-identical. Served by
 *    the dev and preview servers, written to dist/index.html by the build.
 *
 * 2. The shared libraries the pages load as classic scripts: kit v2 (docs/ui/*.css,
 *    *.js), the portraits and cards (docs/art), the audio (docs/audio), the street
 *    renderer (docs/street) and the Almanac text (docs/content). They are copied into
 *    a generated public folder (.docs-public/, so the build ships them at the same
 *    relative paths the mock-ups use: ui/kit-v2.css, art/portraits.js, ...), and in
 *    dev they are served live from docs/.
 *
 * Mock-up HTML pages are not copied (the Mac app keeps them under www/ref/).
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import type { Plugin } from "vite";

const ASSET_DIRS = ["ui", "art", "audio", "street", "content"] as const;
/** Mock-up pages (and specimen sheets) stay in docs/. */
const skip = (file: string) => extname(file) === ".html";

/** title.html's hand-off line (the mock-up's: everything goes to ingame.html, and hosting is shown). */
export const HANDOFF_FROM = 'const HANDOFF={canHost:()=>true,go(to){location.href="ingame.html";}};';
/** The client's: the game's pages, and hosting only inside the Mac app. */
export const HANDOFF_TO =
  "const HANDOFF={canHost:()=>!!(window.__TAURI__&&window.__TAURI__.core&&typeof window.__TAURI__.core.invoke===\"function\")," +
  'go(to){location.href=to==="host"?"play.html#host":to==="rejoin"?"play.html#room":to&&to.join?"play.html?join="+encodeURIComponent(to.join):to==="continue"?"play.html#continue":"play.html#new";}};';
/** Inserted right after <head>: a ?join=CODE address goes on to play.html before the title draws anything. */
export const JOIN_REDIRECT = '<script>if(/[?&]join=[A-Za-z]{4}(&|$)/.test(location.search))location.replace("play.html"+location.search);</script>';

/** docs/title.html with the hand-off change. Throws if the mock-up no longer has the lines it patches. */
export function titleHtml(docs: string): string {
  return patchTitle(readFileSync(join(docs, "title.html"), "utf8"));
}

export function patchTitle(src: string): string {
  const n = src.split(HANDOFF_FROM).length - 1;
  if (n !== 1) throw new Error(`docs/title.html: expected one ${HANDOFF_FROM} (the hand-off), found ${n}`);
  const h = src.split("<head>").length - 1;
  if (h !== 1) throw new Error(`docs/title.html: expected one <head>, found ${h}`);
  return src.replace(HANDOFF_FROM, () => HANDOFF_TO).replace("<head>", () => `<head>\n${JOIN_REDIRECT}`);
}

/** Copy the shared libraries into `out` (cleared first). */
export function copyDocsAssets(docs: string, out: string): string[] {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const copied: string[] = [];
  for (const dir of ASSET_DIRS) {
    const from = join(docs, dir);
    if (!existsSync(from)) continue;
    cpSync(from, join(out, dir), {
      recursive: true,
      filter: (p) => {
        if (statSync(p).isDirectory()) return true;
        if (skip(p)) return false;
        copied.push(relative(docs, p).split(sep).join("/"));
        return true;
      },
    });
  }
  // cpSync leaves folders that held only pages; drop the empty ones.
  const prune = (d: string): boolean => {
    let empty = true;
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      if (statSync(p).isDirectory() ? !prune(p) : true) empty = false;
    }
    if (empty) rmSync(d, { recursive: true, force: true });
    return !empty;
  };
  for (const dir of ASSET_DIRS) if (existsSync(join(out, dir))) prune(join(out, dir));
  return copied;
}

const TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

export function docsBridge(opts: { docs: string; publicOut: string }): Plugin {
  const { docs } = opts;
  const serveTitle = (url: string | undefined) => {
    const path = (url ?? "/").split(/[?#]/)[0];
    return path === "/" || path === "/index.html";
  };
  return {
    name: "lien-docs-bridge",
    config() {
      // Before Vite reads publicDir.
      copyDocsAssets(docs, opts.publicOut);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (serveTitle(req.url)) {
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(titleHtml(docs));
          return;
        }
        // Live from docs/ in dev, so edits to the mock-ups' libraries show at once.
        const path = decodeURIComponent((req.url ?? "").split(/[?#]/)[0] ?? "");
        const m = /^\/(ui|art|audio|street|content)\/(.+)$/.exec(path);
        if (m && !path.includes("..") && !skip(path)) {
          const file = join(docs, m[1]!, m[2]!);
          if (existsSync(file) && statSync(file).isFile()) {
            res.setHeader("Content-Type", TYPES[extname(file)] ?? "application/octet-stream");
            res.setHeader("Cache-Control", "no-store");
            res.end(readFileSync(file));
            return;
          }
        }
        next();
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "index.html", source: titleHtml(docs) });
    },
  };
}
