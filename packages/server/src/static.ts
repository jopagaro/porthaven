/**
 * Serving the built client (packages/client/dist) from the room server's own HTTP
 * port, so a friend on the same Wi-Fi opens http://<host>:<port>/ in a plain browser
 * and gets the game, with the WebSocket at ws://<host>:<port>/ws on the same origin.
 *
 * Plain files only: no directory listings, nothing outside the root (no `..`, no
 * dot-files, symlinks resolved and checked), GET and HEAD, byte ranges for audio and
 * video (Safari asks for them), and a short cache for everything except HTML.
 */
import { createReadStream, existsSync, realpathSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".wasm": "application/wasm",
};

export function contentType(path: string): string {
  return TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";
}

export interface StaticRoot {
  /** Absolute, symlink-resolved root directory. */
  dir: string;
  /** Serve `pathname` (already URL-decoded by the caller is NOT assumed: pass the raw pathname). True if handled. */
  serve(req: IncomingMessage, res: ServerResponse, pathname: string): boolean;
}

/** A static root, or null if `dir` has no index.html. */
export function staticRoot(dir: string): StaticRoot | null {
  let root: string;
  try {
    root = realpathSync(resolve(dir));
  } catch {
    return null;
  }
  if (!existsSync(join(root, "index.html"))) return null;
  return {
    dir: root,
    serve(req, res, pathname) {
      let rel: string;
      try {
        rel = decodeURIComponent(pathname);
      } catch {
        return false;
      }
      if (rel.includes("\0")) return false;
      const parts = rel.split("/").filter((p) => p.length > 0);
      if (parts.some((p) => p === ".." || p.startsWith("."))) return false;
      let file = join(root, ...parts);
      let st;
      try {
        st = statSync(file);
        if (st.isDirectory()) {
          file = join(file, "index.html");
          st = statSync(file);
        }
        if (!st.isFile()) return false;
        const real = realpathSync(file);
        if (real !== root && !real.startsWith(root + sep)) return false;
      } catch {
        return false;
      }
      sendFile(req, res, file, st.size, st.mtime);
      return true;
    },
  };
}

function sendFile(req: IncomingMessage, res: ServerResponse, file: string, size: number, mtime: Date): void {
  const type = contentType(file);
  const isHtml = type.startsWith("text/html");
  const headers: Record<string, string | number> = {
    "content-type": type,
    "accept-ranges": "bytes",
    "last-modified": mtime.toUTCString(),
    "cache-control": isHtml ? "no-cache" : "public, max-age=300",
    "x-content-type-options": "nosniff",
  };
  const range = req.headers.range;
  let start = 0;
  let end = size - 1;
  let status = 200;
  if (typeof range === "string" && size > 0) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m && (m[1] !== "" || m[2] !== "")) {
      if (m[1] === "") {
        start = Math.max(0, size - Number(m[2]));
      } else {
        start = Number(m[1]);
        if (m[2] !== "") end = Math.min(size - 1, Number(m[2]));
      }
      if (start > end || start >= size) {
        res.writeHead(416, { "content-range": `bytes */${size}` }).end();
        return;
      }
      status = 206;
      headers["content-range"] = `bytes ${start}-${end}/${size}`;
    }
  }
  headers["content-length"] = size === 0 ? 0 : end - start + 1;
  res.writeHead(status, headers);
  if (req.method === "HEAD" || size === 0) {
    res.end();
    return;
  }
  const stream = createReadStream(file, { start, end });
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}

/**
 * Where the built client probably is, for the CLI's default: next to the bundle or the
 * sources (packages/server/{dist,src} → packages/client/dist), or under the working
 * directory. Null if none has an index.html.
 */
export function findClientDist(extra: string[] = []): string | null {
  const here = (() => {
    try {
      return dirname(fileURLToPath(import.meta.url));
    } catch {
      return null;
    }
  })();
  const candidates = [
    ...extra,
    ...(here ? [join(here, "..", "..", "client", "dist"), join(here, "..", "www"), join(here, "www")] : []),
    join(process.cwd(), "packages", "client", "dist"),
    join(process.cwd(), "..", "client", "dist"),
  ];
  for (const c of candidates) if (existsSync(join(c, "index.html"))) return resolve(c);
  return null;
}
