# @lien/mac: the Mac app

A Tauri v2 shell around the web client (`www/`, built by `scripts/prepare-www.mjs` from
`packages/client`). It also **hosts LAN games**: it runs the room server
(`packages/server`) as a sidecar process, and friends on the same Wi-Fi join from a
plain browser at the address it shows.

```sh
npm run build -w @lien/mac     # sidecar → www → Lien and Ledger.app
npm run dev -w @lien/mac       # the same, with tauri dev (sidecar for this Mac's architecture only)
npm run sidecar -w @lien/mac   # just the sidecar binaries
```

The app ends up at `src-tauri/target/release/bundle/macos/Lien and Ledger.app`. It holds
the following:

| Path in the bundle | What it is |
|---|---|
| `Contents/MacOS/lien-and-ledger` | the app (about 10 MB) |
| `Contents/MacOS/lien-server` | the room server: a Node single executable (about 105 MB) |
| `Contents/Resources/www/` | the client build again, as files. The server offers it to friends' browsers. |
| `Contents/Resources/licenses/node-LICENSE.txt` | the licence of the Node runtime inside `lien-server` |

## The sidecar (`scripts/sidecar.mjs`)

`src-tauri/binaries/lien-server-<target triple>` is one file per architecture.
Tauri's `bundle.externalBin: ["binaries/lien-server"]` ships the one that matches the
build as `Contents/MacOS/lien-server`:

- `lien-server-aarch64-apple-darwin`, about 105 MB
- `lien-server-x86_64-apple-darwin`, about 109 MB

Each file is a [Node single executable application](https://nodejs.org/api/single-executable-applications.html):

- It starts from the official nodejs.org `node` binary for that architecture, with its local symbols stripped (`strip -x`). Stripping saves about 37 MB.
- It has `packages/server/dist/lien-server.cjs` injected, which is the server plus the engine, the AI and `ws` in one file.
- It runs with no Node installed and no `node_modules`.
- It is signed ad hoc.

`npm run build` runs the script every time, but it only rebuilds when the server
bundle's hash has changed (see the `.lien-server-*.stamp` files). Set `LL_SKIP_SIDECAR=1`
to skip the script entirely.

**Downloads.** These happen only on the first run, or after a Node version bump. They are
cached in `packages/mac/.cache/node/`, which git ignores, as do the binaries.

- `https://nodejs.org/dist/v26.13.1/node-v26.13.1-darwin-arm64.tar.xz`, sha256 `af6202f5370a3a5209e85dc543758dfd9f44c8726626a236730cd603a67a8559`
- `https://nodejs.org/dist/v26.13.1/node-v26.13.1-darwin-x64.tar.xz`, sha256 `2693310b2820f9350d29524f21344e1c623875bab773457d55b2aceb9670716f`
- `https://nodejs.org/dist/v26.13.1/SHASUMS256.txt`

A tarball is used only when its SHA-256 matches both the published `SHASUMS256.txt` and
the value pinned in the script. The GPG signature on `SHASUMS256.txt` is not checked.

**Why the official binary.** v26.13.1 is the Node 26 "Lithium" LTS. Homebrew's `node`
has no SEA fuse, so it cannot become a single executable. The official arm64 Node runs
`node --build-sea`, which builds the blob and injects it into each target's binary. Both
targets use the same Node version, so the blob format matches. On an Apple-silicon Mac,
the script smoke-tests the x64 binary under Rosetta when Rosetta is installed.

## Hosting from the page: the JS API

The window has `app.withGlobalTauri` turned on, so these calls work from any page in
the app without a dependency:

```js
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

const h = await invoke("host_start", { settings: { port: 4560 } }); // -> HostStatus (rejects with a message string)
await invoke("host_status");                                        // -> HostStatus (also re-reads the LAN addresses)
await invoke("host_stop");                                          // -> HostStatus (the server saves its rooms, then exits)
const unlisten = await listen("lien-host-exited", (e) => e.payload); // {code, log}: it stopped on its own
```

`packages/client/src/source/machost.ts` wraps the same calls with types:
`canHost()`, `hostStart(settings)`, `hostStop()`, `hostStatus()` and `onHostExited(cb)`.
In a browser, `canHost()` is false, because a browser can only join.

### `settings` (every field is optional)

| Field | Default | |
|---|---|---|
| `port` | 4560 | the first port to try. If it is busy, the next free one is used, and after 20 the OS picks one. `0` lets the OS pick at once. |
| `lan` | `true` | `false` binds to 127.0.0.1, so nobody else can join |
| `saveDir` | `~/Library/Application Support/dev.porthaven.lienandledger/saves` | autosaves, host saves and the save made at shutdown |
| `load` | | the path of a save file to open as a room at start-up |
| `loadSave` | | the same, from save JSON the page already holds (it is written to `saveDir` first) |
| `aiDelayMs`, `takeoverMs`, `idleMs` | the server's own | see the `packages/server` README |
| `clientDir` | `Contents/Resources/www` | the client build the server offers browsers (passed as `LIEN_CLIENT_DIR`) |

### `HostStatus`

```ts
{
  running: boolean; starting: boolean;
  port: number | null; pid: number | null;
  lan: boolean;                 // bound to every interface, so friends can join
  lanUrls: string[];            // what friends open: "http://192.168.1.20:4560/", best first
  wsUrls: string[];             // "ws://192.168.1.20:4560/ws"
  localUrl: string | null;      // "http://127.0.0.1:4560/"
  localWsUrl: string | null;    // "ws://127.0.0.1:4560/ws": this window connects here
  addresses: { iface: string; address: string }[];  // en0 192.168.1.20 ...
  code: string | null; hostToken: string | null;    // only for a room opened by load / loadSave
  saveDir: string | null;
  clientDir: string | null; servingClient: boolean; // false: lanUrls show only the server's status page
  ready: object | null;         // the server's LIEN_SERVER_READY payload as sent (urls.game, urls.join, lan...)
  exitCode: number | null; error: string | null;    // after it stopped or failed
  log: string[];                // the last 300 lines it printed (host_status only)
}
```

`host_start` starts the server, or returns the one already running. A second call
does not start a second server. To change the settings, call `host_stop` first.

### What the lobby does with it

1. `hostStart()`. Show `lanUrls[0]` big. If there are several, show the others smaller,
   because a Mac on both Ethernet and Wi-Fi has two addresses.
2. Connect this window to `localWsUrl` and send `create` (`packages/server` protocol). The
   `created` reply carries the 4-letter code and the host token. A friend's direct link
   is `lanUrls[0] + "join/" + code`, when the server serves the client.
3. Poll `host_status` every few seconds while the lobby is open, because the Wi-Fi
   address can change. Listen for `lien-host-exited` and offer to restart.
4. When the host leaves the lobby or the game, call `host_stop`. It is also stopped
   automatically when the app quits.

### Lifecycle

- **How it is started.** The server runs with `LIEN_EXIT_ON_STDIN_CLOSE=1`. Its stdin is a pipe that only the app holds.
- **How it stops.** `host_stop` and quitting the app (`RunEvent::Exit`) close that pipe. The server then saves every started room to `saveDir` (`<CODE>-q<n>-t<n>-shutdown.json`) and exits. If it has not exited after 4 s, it is killed.
- **If the app crashes or is force-quitted,** the pipe closes all the same, so the server never outlives the app.
- **If the server dies on its own,** the app notices, reports it in `host_status` (`running: false`, `error`, `exitCode`, `log`) and emits `lien-host-exited`.
- **Where the binary is found.** The server is found next to the app's executable: `Contents/MacOS/lien-server` in the bundle, or `target/<profile>/lien-server` under `tauri dev`. Set `LIEN_SIDECAR=/path/to/binary` to override it.

## The solo typewriter: the Notary-only sidecar

A solo game has no room server (its engine runs in the page), so the deal sheet's typewriter
asks the same `lien-server` binary run in Notary-only mode (`src-tauri/src/notary.rs`,
`packages/server/src/notary-http.ts`):

```js
const { port, token } = await invoke("notary_start"); // lazily, on the first Draft it; reused after
await fetch(`http://127.0.0.1:${port}/notary/draft`, {
  method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
  body: JSON.stringify({ requestId, text, counterparties, state: view.state, seat: view.seat }),
});
await invoke("notary_stop");                           // also done when the app quits
```

- It runs `lien-server --notary-only --quiet` with `LIEN_EXIT_ON_STDIN_CLOSE=1`, so it never
  outlives the app, and `LIEN_NOTARY_TOKEN`: 32 random bytes made by the app for each start.
  The token is passed in the environment, never printed. The service binds `127.0.0.1` only,
  checks the Host header, and refuses any request without the token.
- It answers `POST /notary/draft`, `POST /notary/review` and `GET /notary/status` with the
  room's own `notary/*` messages, under the room's limits (one request in flight, 40 drafts
  and 40 reviews per seat per game, 1,200 characters of words).
- The OpenAI key stays in the login Keychain (service `lien-ledger-openai`). The sidecar reads
  it there when a call is about to be made. No command reads it, returns it or logs it.
- In a plain browser (no Tauri) a solo game has no Notary: the strip says so.

### Permissions

`src-tauri/capabilities/default.json` grants the window `core:default`, which includes
event listening. `host_*` and `notary_*` are the app's own commands, so they need no
permission entry.

There is deliberately **no shell permission**. Rust spawns the sidecar, so no script in
the page can start processes.

## What macOS will ask

- **The firewall prompt, on the host Mac.** It appears if the firewall is on (System Settings › Network › Firewall). The first time a game is hosted, macOS asks "Do you want the application "lien-server" to accept incoming network connections?" Choose **Allow**. If you choose Deny, friends see a timeout and the host sees nothing wrong.
  - The app is signed ad hoc, so the firewall remembers the exact binary. A rebuilt app can ask again.
  - To change your answer later: System Settings › Network › Firewall › Options, find `lien-server` and set it to "Allow incoming connections".
  - With "Block all incoming connections" turned on, nobody can join.
- **No prompt for Local Network on the host.** The host only accepts connections, so macOS's Local Network privacy prompt does not apply to it.
- **On friends' devices.** A friend's browser may ask for local-network access the first time it opens a LAN address. On macOS 15 and later, Chrome and Edge are subject to the Local Network privacy setting. They should allow it. This was not tested on every browser.

## Verifying from another device

1. Host a game in the app (or, for a quick check, run the sidecar yourself:
   `src-tauri/binaries/lien-server-aarch64-apple-darwin --port 4560`). Note the
   `lanUrls[0]` address, for example `http://192.168.1.20:4560/`.
2. On a phone or laptop **on the same Wi-Fi**, open `http://192.168.1.20:4560/healthz` and check that it reads `ok`.
3. Open `http://192.168.1.20:4560/status` (or `/status.json`) to see the rooms and seats. `/` is the game itself when the server serves the client (`servingClient: true`).
4. From another Mac's terminal you can also run `nc -vz 192.168.1.20 4560` or `curl http://192.168.1.20:4560/healthz`.

If the page times out:

- **Firewall:** the firewall prompt was missed or denied. See above.
- **Different networks:** the devices are on different networks, such as a guest network, or a router with "client isolation" or "AP isolation" turned on.
- **VPN:** the host is on a VPN that captures LAN traffic.
- **Wrong address:** the address shown belongs to another interface. Try the other `lanUrls`.

Opening the address on the host Mac itself does not test the firewall, because local
connections are always allowed.

## Tests

```sh
cd src-tauri && cargo test                          # port picking, settings parsing, LAN ranking
LIEN_TEST_PORT=4194 cargo test                      # + the real sidecar: start, serve, stop, crash
```

The second command needs `src-tauri/binaries/lien-server-<this Mac's triple>` (run
`npm run sidecar`) and a free port. It goes through `Host` exactly as the commands do:

- the server starts and answers `/healthz` on every LAN URL;
- it serves `www/` as the game;
- a second start returns the same server;
- `host_stop` exits it cleanly (exit code 0, with the save made at shutdown);
- killing it from outside is reported.

## Not done yet

- **Distribution signing.** Developer ID signing and notarisation are not set up; the app is signed ad hoc. For a hardened-runtime build, `lien-server` will need the `com.apple.security.cs.allow-jit` entitlement (V8), and Tauri signs `externalBin` with the app's identity.
- **Universal builds.** The x64 sidecar is built, but no universal app is built yet. That would need `tauri build --target universal-apple-darwin` and the x86_64 Rust toolchain.
