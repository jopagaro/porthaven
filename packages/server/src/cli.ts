/**
 * The command line: `lien-server [--port 8787] [--host 0.0.0.0] [--save-dir ./saves] [--load save.json] ...`
 *
 * Prints the LAN address players should use, then one machine-readable line
 *   LIEN_SERVER_READY {"port":8787,"urls":{...}}
 * that a parent process (the Tauri sidecar) can wait for.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createLienServer } from "./server";
import { lanAddresses } from "./lan";
import { findClientDist } from "./static";
import type { SaveFile } from "./protocol";
import { runNotaryOnly } from "./notary-http";

interface Args {
  port: number;
  host: string;
  saveDir: string | null;
  load: string | null;
  aiDelayMs: number | undefined;
  takeoverMs: number | undefined;
  idleMs: number | undefined;
  noAi: boolean;
  quiet: boolean;
  /** The built client to serve; "auto" looks next to the server; null serves none. */
  client: string | "auto" | null;
}

function parseArgs(argv: string[]): Args {
  const env = process.env;
  const a: Args = {
    port: Number(env.LIEN_PORT ?? env.PORT ?? 8787),
    host: env.LIEN_HOST ?? "0.0.0.0",
    saveDir: env.LIEN_SAVE_DIR ?? null,
    load: null,
    aiDelayMs: env.LIEN_AI_DELAY_MS ? Number(env.LIEN_AI_DELAY_MS) : undefined,
    takeoverMs: env.LIEN_TAKEOVER_MS ? Number(env.LIEN_TAKEOVER_MS) : undefined,
    idleMs: env.LIEN_IDLE_MS ? Number(env.LIEN_IDLE_MS) : undefined,
    noAi: false,
    quiet: false,
    // LIEN_WWW_DIR is what the Mac app's host passes (its bundled www/, the same build).
    client: env.LIEN_CLIENT_DIR || env.LIEN_WWW_DIR || "auto",
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]!;
    const v = () => {
      const x = argv[++i];
      if (x === undefined) throw new Error(`${k} needs a value`);
      return x;
    };
    switch (k) {
      case "--port":
      case "-p":
        a.port = Number(v());
        break;
      case "--host":
        a.host = v();
        break;
      case "--save-dir":
        a.saveDir = v();
        break;
      case "--load":
        a.load = v();
        break;
      case "--ai-delay":
        a.aiDelayMs = Number(v());
        break;
      case "--takeover":
        a.takeoverMs = Number(v());
        break;
      case "--idle":
        a.idleMs = Number(v());
        break;
      case "--no-ai-package":
        a.noAi = true;
        break;
      case "--client":
        a.client = v();
        break;
      case "--no-client":
        a.client = null;
        break;
      case "--quiet":
        a.quiet = true;
        break;
      case "--help":
      case "-h":
        console.log(`Lien & Ledger room server

  --port <n>        port (default 8787; 0 = any free port)       env LIEN_PORT
  --host <addr>     interface to bind (default 0.0.0.0 = LAN)    env LIEN_HOST
  --save-dir <dir>  write autosaves and host saves here          env LIEN_SAVE_DIR
  --load <file>     open a room from a save file at start-up
  --ai-delay <ms>   pause between AI moves (default 300)         env LIEN_AI_DELAY_MS
  --takeover <ms>   AI takes a disconnected seat after (120000)  env LIEN_TAKEOVER_MS
  --idle <ms>       AI moves for a player idle this long (off)   env LIEN_IDLE_MS
  --client <dir>    serve this client build (default: packages/client/dist if found)  env LIEN_CLIENT_DIR / LIEN_WWW_DIR
  --no-client       serve only the status page at /
  --no-ai-package   always use the random-legal fallback AI
  --quiet           only print the ready line and errors
  --notary-only     run only the Notary for a solo game: 127.0.0.1, a random port
                    unless --port, a bearer token (LIEN_NOTARY_TOKEN or made at start);
                    prints LIEN_NOTARY_READY {"port":...}`);
        process.exit(0);
        break;
      default:
        throw new Error(`unknown option ${k} (try --help)`);
    }
  }
  if (!Number.isInteger(a.port) || a.port < 0 || a.port > 65535) throw new Error(`bad port ${a.port}`);
  return a;
}

/** Parse `argv` (without node and the script), start the server, and run until a signal. */
export async function runCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  // The solo typewriter: the Notary alone, on loopback, behind a token (notary-http.ts).
  if (argv.includes("--notary-only")) return runNotaryOnly(argv);
  const args = parseArgs(argv);
  const log = args.quiet ? () => {} : (m: string) => console.log(m);
  const clientDir = args.client === "auto" ? findClientDist() : args.client;
  const server = await createLienServer({
    port: args.port,
    host: args.host,
    saveDir: args.saveDir,
    clientDir,
    ...(args.noAi ? { ai: null } : {}),
    ...(args.aiDelayMs !== undefined ? { aiDelayMs: args.aiDelayMs } : {}),
    ...(args.takeoverMs !== undefined ? { takeoverMs: args.takeoverMs } : {}),
    ...(args.idleMs !== undefined ? { idleMs: args.idleMs } : {}),
    log,
  });
  const { port, urls } = await server.listen();

  log("");
  log("  Lien & Ledger room server");
  log(`  AI: ${server.ai?.name ?? "random-legal fallback"}`);
  log("");
  if (urls.game.length) {
    log("  Friends on this Wi-Fi open the game in a browser:");
    for (const u of urls.game) log(`    ${u}`);
    log(`  (a room's own link: ${urls.join[0] ?? urls.game[0] + "join/"}<CODE>)`);
  } else {
    log("  No client build to serve (build it: npm run build -w @lien/client, or pass --client <dir>).");
  }
  log("  Players on this network connect to:");
  for (const u of urls.ws) log(`    ${u}`);
  log("  Status page:");
  for (const u of urls.http) log(`    ${u}${urls.game.length ? "status" : ""}`);
  log("");

  let loaded: { room: string; hostToken: string } | null = null;
  if (args.load) {
    const save = JSON.parse(readFileSync(args.load, "utf8")) as SaveFile;
    const room = server.loadRoom(save);
    loaded = { room: room.code, hostToken: room.hostToken };
    log(`  Loaded ${args.load} into room ${room.code} (Q${save.quarter}, turn ${save.turn}).`);
    log(`  Host token: ${room.hostToken}`);
    log("");
  }
  // The one line a parent process parses (always printed, even with --quiet).
  console.log(`LIEN_SERVER_READY ${JSON.stringify({ port, urls, lan: lanAddresses(), clientDir: server.clientDir, ...(loaded ? { loaded } : {}) })}`);

  let closing = false;
  const shutdown = async (sig: string) => {
    if (closing) return;
    closing = true;
    log(`\n  ${sig}: closing rooms...`);
    if (args.saveDir) {
      for (const r of server.rooms.values()) {
        if (!r.started) continue;
        try {
          mkdirSync(args.saveDir, { recursive: true });
          const save = r.save();
          const p = join(args.saveDir, `${r.code}-q${save.quarter}-t${save.turn}-shutdown.json`);
          writeFileSync(p, JSON.stringify(save));
          log(`  saved ${p}`);
        } catch (e) {
          console.error(`  could not save ${r.code}: ${String(e)}`);
        }
      }
    }
    await server.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  // A sidecar's parent closing our stdin means the app quit: shut down with it.
  if (process.env.LIEN_EXIT_ON_STDIN_CLOSE === "1") {
    process.stdin.resume();
    process.stdin.on("end", () => void shutdown("stdin closed"));
  }
}
