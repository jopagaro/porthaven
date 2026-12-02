/**
 * Hosting a LAN game from the Mac app: thin, typed wrappers over the app's Tauri
 * commands (packages/mac/src-tauri/src/host.rs; documented in packages/mac/README.md).
 *
 * In a plain browser there is no Tauri: `canHost()` is false and the other calls
 * reject. The browser can only join (PLAYABLE_PLAN §4).
 *
 *   if (canHost()) {
 *     const h = await hostStart({ port: 4560 });
 *     h.lanUrls[0]      // "http://192.168.1.20:4560/"  show this to friends
 *     h.localWsUrl      // "ws://127.0.0.1:4560/ws"     this window connects here
 *   }
 *
 * Opening a room is then ordinary protocol: connect to localWsUrl and send `create`
 * (the reply carries the 4-letter code and the host token). `code` / `hostToken`
 * here are only set when the server was started with `load` / `loadSave`.
 */

export interface HostSettings {
  /** First port to try (default 4560); the next free one is used if it is busy. 0 = any. */
  port?: number;
  /** false binds 127.0.0.1 only: nobody else can join. Default true. */
  lan?: boolean;
  /** Autosaves and host saves. Default: ~/Library/Application Support/dev.porthaven.lienandledger/saves */
  saveDir?: string;
  /** Open a room from a save file at start-up. */
  load?: string;
  /** Open a room from save JSON the page already holds. */
  loadSave?: unknown;
  aiDelayMs?: number;
  takeoverMs?: number;
  idleMs?: number;
  /** The client build the server offers browsers (LIEN_CLIENT_DIR). Default: the app's bundled www/. */
  clientDir?: string;
}

export interface HostStatus {
  running: boolean;
  starting: boolean;
  port: number | null;
  pid: number | null;
  lan: boolean;
  code: string | null;
  hostToken: string | null;
  /** What friends open in a browser, best first: http://<lan ip>:<port>/ */
  lanUrls: string[];
  /** ws://<lan ip>:<port>/ws for the same addresses. */
  wsUrls: string[];
  localUrl: string | null;
  localWsUrl: string | null;
  addresses: { iface: string; address: string }[];
  saveDir: string | null;
  /** The client build passed to the server, and whether the server says it serves it. */
  clientDir: string | null;
  servingClient: boolean;
  /** The server's LIEN_SERVER_READY payload. */
  ready: unknown;
  exitCode: number | null;
  error: string | null;
  /** The server's last lines of output (host_status only). */
  log: string[];
}

export interface HostExited {
  code: number | null;
  log: string[];
}

interface TauriGlobal {
  core: { invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> };
  event: { listen<T>(event: string, cb: (e: { payload: T }) => void): Promise<() => void> };
}

function tauri(): TauriGlobal | null {
  const t = (globalThis as { __TAURI__?: TauriGlobal }).__TAURI__;
  return t && t.core && typeof t.core.invoke === "function" ? t : null;
}

/** True inside the Mac app (which can run the room server). */
export function canHost(): boolean {
  return tauri() !== null;
}

function need(): TauriGlobal {
  const t = tauri();
  if (!t) throw new Error("hosting needs the Mac app");
  return t;
}

/** Start the room server, or return the one already running. Rejects with a message. */
export async function hostStart(settings: HostSettings = {}): Promise<HostStatus> {
  return need().core.invoke<HostStatus>("host_start", { settings });
}

/** Stop the room server (it saves its rooms first). */
export async function hostStop(): Promise<HostStatus> {
  return need().core.invoke<HostStatus>("host_stop");
}

/** Where things stand; the LAN addresses are re-read each call (Wi-Fi can change). */
export async function hostStatus(): Promise<HostStatus> {
  return need().core.invoke<HostStatus>("host_status");
}

/** Where the solo typewriter's Notary listens: http://127.0.0.1:<port>/, with this bearer token. */
export interface NotaryEndpoint {
  port: number;
  token: string;
}

/**
 * Start the Notary-only sidecar for a solo game (or get the one running): packages/mac/src-tauri/src/notary.rs. The
 * OpenAI key never comes here: the sidecar reads it from the Keychain itself. Rejects outside the Mac app.
 */
export async function notaryStart(): Promise<NotaryEndpoint> {
  return need().core.invoke<NotaryEndpoint>("notary_start");
}

/** Called if the server stops on its own (crash). Returns an unsubscribe function. */
export async function onHostExited(cb: (e: HostExited) => void): Promise<() => void> {
  return need().event.listen<HostExited>("lien-host-exited", (e) => cb(e.payload));
}
