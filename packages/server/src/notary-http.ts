/**
 * The Notary-only service: the typewriter for solo games on the Mac (`lien-server --notary-only`).
 *
 * A solo game has no room server: its engine runs in the page. The Mac app starts the bundled sidecar in this mode
 * when the deal sheet first asks for the Notary (the `notary_start` command, packages/mac/src-tauri/src/notary.rs), and
 * the page talks to it over loopback:
 *
 *   GET  /notary/status   → { t: "notary/status", mode, model }          (never the key)
 *   POST /notary/draft    { requestId, text, counterparties, state, seat } → notary/drafted | notary/refused
 *   POST /notary/review   { requestId, draft, originalText, state, seat }  → notary/opinion | notary/refused
 *
 * The answers are the room's own `notary/*` messages (protocol.ts). The guards:
 *   - it binds 127.0.0.1 only (there is no option to bind anything else);
 *   - every request needs `Authorization: Bearer <token>`, a random token made at start (or LIEN_NOTARY_TOKEN, which the
 *     Mac app sets so the token never passes through stdout), compared in constant time;
 *   - the Host header must name the loopback address and this port (no DNS rebinding);
 *   - a body is at most 4 MB of JSON; the same per-seat limits as a room (NotaryDesk): one request in flight per seat,
 *     NOTARY_LIMITS drafts and reviews per seat per game, 1,200 characters of words.
 *
 * `state` is the solo game's state as the human's seat sees it (the page's own view, redacted for that seat), and
 * `seat` the human's seat. The desk reads it and changes nothing. A solo game is keyed by its config (the seat's view
 * carries no seed), so the per-game counts follow the game.
 */
import { randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { GameState, SeatId } from "@lien/engine";
import type { Notary } from "@lien/notary";
import { NotaryDesk, type NotaryLimits } from "./notary";

export const NOTARY_READY = "LIEN_NOTARY_READY";
/** The loopback address the service binds; nothing else. */
export const NOTARY_HOST = "127.0.0.1";
const MAX_BODY = 4 * 1024 * 1024;
const SEAT = /^s[0-7]$/;

export interface NotaryHttpOptions {
  /** 0 (default): any free port. */
  port?: number;
  /** The bearer token. Default: 32 random bytes, base64url. At least 24 characters. */
  token?: string;
  notary?: Notary | null;
  limits?: Partial<NotaryLimits>;
  log?: (msg: string) => void;
}

export interface NotaryHttp {
  readonly http: Server;
  readonly desk: NotaryDesk;
  readonly token: string;
  listen(): Promise<{ port: number; host: string }>;
  close(): Promise<void>;
}

export function newNotaryToken(): string {
  return randomBytes(32).toString("base64url");
}

/** A solo game's key for the per-game counts: a hash of its config as the seat sees it. */
export function soloGameKey(state: { config?: unknown }): string {
  return "solo:" + createHash("sha256").update(JSON.stringify(state.config ?? null)).digest("hex").slice(0, 24);
}

function sameToken(given: string, token: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createNotaryHttp(opts: NotaryHttpOptions = {}): NotaryHttp {
  const token = opts.token ?? newNotaryToken();
  if (token.length < 24) throw new Error("the Notary token must be at least 24 characters");
  const log = opts.log ?? (() => {});
  const desk = new NotaryDesk(opts.notary, opts.limits ?? {});
  let port = opts.port ?? 0;

  const cors = (res: ServerResponse) => {
    // The Mac app's page (tauri://localhost) is another origin. The token is what lets a request in, not the origin.
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "authorization, content-type");
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    res.setHeader("access-control-max-age", "600");
    res.setHeader("cache-control", "no-store");
  };
  const json = (res: ServerResponse, code: number, body: unknown) => {
    cors(res);
    res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(body));
  };

  function readBody(req: IncomingMessage): Promise<unknown> {
    return new Promise((resolve, reject) => {
      let size = 0;
      const parts: Buffer[] = [];
      req.on("data", (c: Buffer) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(new Error("too large"));
          req.destroy();
          return;
        }
        parts.push(c);
      });
      req.on("end", () => {
        try {
          resolve(JSON.parse(Buffer.concat(parts).toString("utf8")));
        } catch {
          reject(new Error("not JSON"));
        }
      });
      req.on("error", reject);
    });
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? "/").split("?")[0]!;
    const hostOk = req.headers.host === `${NOTARY_HOST}:${port}` || req.headers.host === `localhost:${port}`;
    if (!hostOk) return json(res, 403, { error: "FORBIDDEN" });
    if (req.method === "OPTIONS") {
      cors(res);
      res.writeHead(204).end();
      return;
    }
    const auth = req.headers.authorization ?? "";
    const m = /^Bearer (.+)$/.exec(auth);
    if (!m || !sameToken(m[1]!, token)) return json(res, 401, { error: "UNAUTHORISED" });

    if (path === "/notary/status") {
      if (req.method !== "GET") return json(res, 405, { error: "METHOD" });
      return json(res, 200, await desk.status(null));
    }
    if (path !== "/notary/draft" && path !== "/notary/review") return json(res, 404, { error: "NOT_FOUND" });
    if (req.method !== "POST") return json(res, 405, { error: "METHOD" });
    const kind = path === "/notary/draft" ? "draft" : "review";
    let body: Record<string, unknown>;
    try {
      const b = await readBody(req);
      if (!b || typeof b !== "object" || Array.isArray(b)) throw new Error("not an object");
      body = b as Record<string, unknown>;
    } catch {
      return json(res, 400, { t: "notary/refused", requestId: "", kind, code: "BAD_REQUEST", message: "The request could not be read." });
    }
    const requestId = typeof body["requestId"] === "string" ? body["requestId"].slice(0, 64) : "";
    const state = body["state"] as GameState | undefined;
    const seat = body["seat"];
    const seated = !!state && typeof state === "object" && Array.isArray((state as { seats?: unknown }).seats) && (state as GameState).seats.some((s) => s && s.id === seat);
    if (typeof seat !== "string" || !SEAT.test(seat) || !seated)
      return json(res, 400, { t: "notary/refused", requestId, kind, code: "BAD_REQUEST", message: "The request carries no game with that seat." });
    const who = { game: soloGameKey(state!), seat: seat as SeatId, state: state! };
    const answer =
      kind === "draft"
        ? await desk.draft(who, { requestId: body["requestId"], text: body["text"], counterparties: body["counterparties"] })
        : await desk.review(who, { requestId: body["requestId"], draft: body["draft"], originalText: body["originalText"] });
    log(`notary ${kind} for ${seat}: ${answer.t === "notary/refused" ? `refused (${answer.code})` : answer.t === "notary/drafted" ? answer.outcome : answer.status}`);
    const code = answer.t !== "notary/refused" ? 200 : answer.code === "BUSY" || answer.code === "LIMIT" ? 429 : answer.code === "TOO_LONG" ? 413 : 400;
    return json(res, code, answer);
  }

  const http = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) json(res, 500, { error: "SERVER_ERROR" });
      else res.end();
    });
  });

  return {
    http,
    desk,
    token,
    listen() {
      return new Promise((resolve, reject) => {
        http.once("error", reject);
        http.listen(opts.port ?? 0, NOTARY_HOST, () => {
          const a = http.address();
          port = typeof a === "object" && a ? a.port : port;
          resolve({ port, host: NOTARY_HOST });
        });
      });
    },
    close() {
      return new Promise((resolve) => {
        http.closeAllConnections?.();
        http.close(() => resolve());
      });
    },
  };
}

/**
 * `lien-server --notary-only [--port <n>] [--quiet]`: run the Notary-only service until a signal (or, with
 * LIEN_EXIT_ON_STDIN_CLOSE=1, until the parent closes stdin). Prints one line a parent parses:
 *   LIEN_NOTARY_READY {"port":51234}
 * with `"token"` added only when the token was made here (LIEN_NOTARY_TOKEN not set).
 */
export async function runNotaryOnly(argv: string[]): Promise<void> {
  let port = 0;
  let quiet = false;
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]!;
    if (k === "--notary-only") continue;
    if (k === "--quiet") quiet = true;
    else if (k === "--port" || k === "-p") port = Number(argv[++i]);
    else throw new Error(`unknown option ${k} for --notary-only (it takes --port and --quiet)`);
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`bad port ${port}`);
  const given = process.env.LIEN_NOTARY_TOKEN?.trim() || null;
  const svc = createNotaryHttp({ port, ...(given ? { token: given } : {}), log: quiet ? () => {} : (m) => console.log(m) });
  const { port: bound } = await svc.listen();
  console.log(`${NOTARY_READY} ${JSON.stringify({ port: bound, host: NOTARY_HOST, ...(given ? {} : { token: svc.token }) })}`);
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await svc.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
  if (process.env.LIEN_EXIT_ON_STDIN_CLOSE === "1") {
    process.stdin.resume();
    process.stdin.on("end", () => void shutdown());
  }
}
