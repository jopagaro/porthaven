# @lien/server: the room server

`@lien/server` is the authoritative multiplayer server for Lien & Ledger (GAME_DESIGN §20.4). It is written in Node and TypeScript on the `ws` WebSocket library and runs the same engine package as the browser.

- **Clients only propose actions.** The server checks each one with the engine's `apply`, appends it to the room's action log, and sends every seat the events and the view it is allowed to see.
- **Rooms** have 4-letter codes, such as `QPLM`. The letters I and O are never used.
- **The table** is set by the host: how many AI rivals sit (`aiRivals`, 0 upwards) and how they play (`aiDifficulty`: Clerk, Broker, Magnate or Tycoon). People who claim a chair join beside them, so Begin deals the people seated plus exactly that many AI (2–8 chairs in all; a family table with no AI works). The AI chairs get distinct personalities, shuffled per room. Older clients' fixed `seatCount` rooms still work: there every unclaimed seat is played by the AI. The server uses `packages/ai` when it is present and falls back to a cautious random-legal player otherwise.
- **The desk phase is simultaneous.** Any seat may trade, borrow or lobby while another seat rolls. The server applies all actions one at a time, in the order they arrive.
- **Hidden information stays hidden.** A seat never sees another seat's exact cash (only its band), Harbourmaster debt, handshake contracts, Market Tips, sealed bids, bribes, scandal below 25, secret objectives or post, nor the type of another seat's private action. Nobody sees the macro cycle phase, the seed or the RNG streams.
- **Reconnecting** works with a seat token, and missed events are resent. The AI takes over a seat whose player has been away for 2 minutes, and the player can reclaim it.
- **Action log, save and load.** The host can save a game to JSON and load it back. The server also autosaves at every quarter end.
- **LAN.** At startup the server prints the LAN address. It serves the built client on the same port as the WebSocket, so friends open `http://<host-LAN-IP>:<port>/` in a plain browser; `/join/<CODE>` drops them into a room's join flow, and `/api/rooms/<CODE>` gives the lobby its seats and settings. A status page lives at `/status` (at `/` when there is no client build) and the same data as JSON at `/status.json`.
- **Clocks.** The English auction's 10-second "going, going, gone", a sealed-bid deadline and an optional gentle turn timer run on the server (see [Clocks](#clocks)).

## Running it

From the repo root:

```sh
npm install                                    # once
npm run dev -w @lien/server                    # vite-node, straight from the TypeScript
npm run dev -w @lien/server -- --port 9000 --save-dir ./saves

npm run build -w @lien/server                  # → packages/server/dist/lien-server.mjs (+ .cjs)
node packages/server/dist/lien-server.mjs      # plain Node 20+, no node_modules needed
```

On startup the server prints something like this:

```
  Lien & Ledger room server
  AI: @lien/ai (bundled) (createAiDriver, normal)

  Friends on this Wi-Fi open the game in a browser:
    http://192.168.1.218:8787/
    http://localhost:8787/
  (a room's own link: http://192.168.1.218:8787/join/<CODE>)
  Players on this network connect to:
    ws://192.168.1.218:8787/ws
    ws://localhost:8787/ws
  Status page:
    http://192.168.1.218:8787/status
    http://localhost:8787/status

LIEN_SERVER_READY {"port":8787,"urls":{"http":[…],"ws":[…],"game":[…],"join":[…]},"lan":[{"iface":"en0","address":"192.168.1.218"}],"clientDir":"…/packages/client/dist"}
```

`urls.game` (the browser links) and `urls.join` (prefixes for `<CODE>`) are empty when no client build is served; `lan` lists the machine's LAN addresses, best first.

Open the status page from any device on the same Wi-Fi to see the rooms, their seats and their progress. The page refreshes every 5 seconds. The last line, `LIEN_SERVER_READY {json}`, is always printed, even with `--quiet`, so that a parent process can wait for it.

| Flag | Env | Default | |
|---|---|---|---|
| `--port <n>` | `LIEN_PORT` | 8787 | `0` = any free port |
| `--host <addr>` | `LIEN_HOST` | `0.0.0.0` | `127.0.0.1` keeps it off the LAN |
| `--save-dir <dir>` | `LIEN_SAVE_DIR` | none | autosaves, host saves and shutdown saves |
| `--load <file>` | | | opens a room from a save; prints its code and host token |
| `--ai-delay <ms>` | `LIEN_AI_DELAY_MS` | 300 | pause between AI moves |
| `--takeover <ms>` | `LIEN_TAKEOVER_MS` | 120000 | the AI plays a disconnected seat after this long |
| `--idle <ms>` | `LIEN_IDLE_MS` | off | the "auto-clerk" makes one move for a connected player who has kept the game waiting this long |
| `--client <dir>` | `LIEN_CLIENT_DIR`, `LIEN_WWW_DIR` | `packages/client/dist` if found | the built client to serve (the Mac app passes its `www/`) |
| `--no-client` | | | serve only the status page at `/` |
| `--no-ai-package` | | | always use the fallback AI |
| `--quiet` | | | print only the ready line and errors |
| | `LIEN_EXIT_ON_STDIN_CLOSE=1` | | exit when stdin closes (for a sidecar) |

The first time the server runs, macOS asks whether `node` (or the app) may accept incoming network connections. Choose **Allow**, or other machines on the LAN cannot connect.

### Trying it with bots

```sh
npm run bot -w @lien/server -- --url ws://localhost:8787/ws --create 4        # opens a room, takes s0, starts
npm run bot -w @lien/server -- --url ws://192.168.1.218:8787/ws --room QPLM   # takes the first open seat
```

### Tests

```sh
cd packages/server && npx vitest run      # 55 tests, about 15 s
npx tsc --noEmit
```

| File | What it covers |
|---|---|
| `test/play.test.ts` | Three clients and one AI seat play two full quarters over real sockets. All clients converge on the server's state and see no seed or RNG. The log replays to the same state hash. |
| `test/reconnect.test.ts` | A quick reconnect keeps the seat with its player and resends missed events from `since+1`. After a longer absence the AI takes over, and the player reclaims the seat with the same token. Bad tokens and unknown rooms are refused. The room pauses when nobody is home. |
| `test/illegal.test.ts` | Refused actions: out of turn, impersonating another seat, wrong phase, unknown, internal-only, unaffordable, missing seat, stale turn, from a spectator, malformed frames and host-only requests. None of them changes the state hash. A resent action is applied only once. A `check` (dry run) answers with the engine's refusal or ok, only for your own seat's share orders, and changes nothing. |
| `test/desk.test.ts` | A roll and two other seats' share purchases fired together are all applied, in the order they arrived. |
| `test/privacy.test.ts` | Over the sockets, only the borrower sees a Harbourmaster loan: no position, no event, no letter for anyone else. Reading post. Each seat gets only its own Docket. |
| `test/redact.test.ts` | Unit tests for every redaction rule, including a loan that has been repaid and one that an audit has discovered. |
| `test/save.test.ts` | Autosave at quarter end, host save, a JSON round-trip, loading a save into a running room (players keep their seats) and into a new room, a tampered save being refused, and the status page. |
| `test/ai-package.test.ts` | `packages/ai` plays the empty seats. This test is skipped when the package is absent. |
| `test/lan.test.ts` | The target table: four bot clients (`botplay.ts`) take every seat and play to quarter 6+. One drops mid-game (the AI takes over), then resumes with its token and misses nothing; a "sleepy" bot never answers auctions, so the auction clock passes it. Converged views, no seed, exact replay, a save with the server's moves. |
| `test/clocks.test.ts` | Clock defaults and settings; the auction clock (starts, restarts on a bid, passes the silent human, visible in `clocks` and views), off when 0; the sealed deadline (an empty bid for the human who has not bid); the turn timer (off by default; idle takeover, `back`, and an action giving the seat back). |
| `test/table.test.ts` | The host-chosen table: four people and no AI; two people and three distinct AI rivals at Tycoon (the room's difficulty reaches the AI, survives a save and load); the host changing the count and difficulty in the lobby (broadcast, host only, people moving up a chair when one stands); a ninth chair, too many rivals and Begin below two chairs refused with reasons; an older fixed-chairs room converted by the host. |
| `test/wire.test.ts` | Three seats in `views: "each"`: exactly one `events` frame and one `view` per action per seat, and permessage-deflate negotiated, so the views cross the socket at a fraction of their JSON. |
| `test/http.test.ts` | Serving the client: files and types, byte ranges, HEAD, no traversal or dot-files, `/status`, `/join/<CODE>`, `/api/rooms[/<CODE>]`, the WebSocket on the same port, and the status page at `/` without a build. |

## Protocol

Every frame is one JSON text frame with a `t` field. The server offers permessage-deflate (`WS_DEFLATE` in `server.ts`: frames of 8 KB and more, level 1, no context kept): a mid-game view, the redacted state and the Docket, is about 80 KB of JSON and about 15 KB on the wire. `src/protocol.ts` has the full types, and `src/client.ts` is a reference client written in about 300 lines.

Client → server:

| `t` | Fields | |
|---|---|---|
| `create` | `name, settings?` | open a room (`settings`: `aiRivals` 0–8 and `aiDifficulty` `easy`/`normal`/`hard`/`master` (or Clerk/Broker/Magnate/Tycoon), or an older fixed `seatCount` 2–8; `instantVictories`, `rules`, `seed`, `clocks`). You become the host and get the host token. |
| `join` | `room, name` | enter as a spectator |
| `claim` | `seat, name?` | take an open seat, in the lobby or mid-game; get its **seat token**. In a host-chosen lobby any free chair id seats you beside the others (the `seat` answer says which); `TABLE_FULL` when eight chairs are set |
| `resume` | `room, token, since?` | reconnect to your seat; events after `since` are resent |
| `leave` | | give the seat back to the AI (the token stops working) |
| `start` | `hostToken` | deal the game: the people seated plus `aiRivals` AI (`TOO_FEW_CHAIRS` below two in all); in a fixed-chairs room unclaimed seats become AI magnates |
| `table` | `hostToken, aiRivals?, aiDifficulty?` | host only, before Begin: set the number of AI rivals and/or their difficulty; answered by a `lobby` broadcast, or `NOT_HOST`, `ALREADY_STARTED`, `BAD_SETTINGS`, `TABLE_FULL` |
| `action` | `action, seq?, turn?` | propose an engine `Action` (it must name your seat) |
| `check` | `id, action` | a dry run: would the engine take this action of your own seat now? Nothing is applied. Only the share orders (`bourse/buy`, `bourse/sell`: `CHECKABLE_ACTIONS`), whose refusal concerns only your own cash and holdings; answered with `checked` |
| `read` | `upTo` | mark your post read |
| `sync` | `since?` | resend events and a fresh view |
| `save` / `load` | `hostToken` (+ `save`) | host only |
| `prefs` | `views?: "each" \| "coalesced"` | `"each"`: a view right behind every action's events (one `events` + one `view` per action, as RoomSource asks). Default: one view per tick |
| `back` | | "I'm back": take the seat back after the turn timer handed it to the AI (any `action` does this too) |
| `ping` | `n?` | |

Server → client:

- `welcome`, `created`, `joined` and `seat` (your seat, its token, and `lastSeq`: the highest action `seq` the server has seen from the seat, so a reloaded page numbers its actions above it). In a host-chosen lobby `seat` also comes unasked, same token, when someone before you stands up and you move up a chair.
- `lobby`: the seats (in a host-chosen lobby the people first, then the AI rivals' chairs with their names and `personality`), with `claimed`, `connected`, `controller: "player" | "ai"`, `idle` (the turn timer handed the seat to the AI) and `bankrupt` (the seat is out of the game: `claim` refuses it with `SEAT_BANKRUPT`, naming the chair); the settings without the seed and with the clocks resolved; and `table`: `mode`, `humans`, `aiRivals`, `aiDifficulty`, `chairs`, `open` (how many more people can sit), `min`, `max`, `canBegin` and `beginRefusal`.
- `clocks {clocks: {now, items}}`: the running clocks changed (see [Clocks](#clocks)). Every view carries the same as `view.clocks`.
- `started`, `loaded` and `gameOver`.
- `events {from, seq, events, cause}`: the events of one action, already redacted for you (possibly none: every action still gets its frame). `cause` names the seat, the action type, who made it (`player`, `ai`, or `server` for a move a clock made) and its log index.
- `view {view}`: your whole view, sent after every batch of actions:
  - `state`: the redacted GameState;
  - `docket`: your full Docket, with greyed lines;
  - `answers`: the exact actions that answer a decision pending on you;
  - `waitingOn` and `waitingFor`: who the game is waiting on, and whether for an answer or a turn;
  - `post`: your in-tray, with read flags;
  - `version`: the log length;
  - `epoch`: increases when the host loads a save;
  - `eventSeq`.
- `ack {seq, logIndex}` or `reject {seq, code, message, version}`. Reject codes are the engine's own (`NOT_YOUR_TURN`, `WRONG_PHASE`, `INSUFFICIENT_FUNDS`, `PROPERTY_…`), plus `NOT_YOUR_SEAT`, `NOT_SEATED`, `NO_SEAT`, `STALE_TURN`, `NOT_STARTED`, `GAME_OVER` and `BAD_ACTION`.
- `checked {id, ok, code?, message?, version}`: the answer to `check`, the same code and words a proposal of that action would get (plus `NOT_CHECKABLE` for other action types).
- `error {code, message}`, for problems with a message rather than an action.

### HTTP

| Path | |
|---|---|
| `/` and every file | the built client (`--client`), when there is one; else the status page |
| `/join/<CODE>` | 302 to the client's join flow (`joinPath`, default `/index.html?join=<CODE>`) |
| `/api/rooms/<CODE>` | the lobby's data: `seats` (as in `lobby`), `open` seats, `settings` (no seed, clocks resolved), `started`/`over`/`quarter`/`turn`/`active`, `ws` (the URL the browser used first) and `join` links. 404 if no such room. CORS-open |
| `/api/rooms` | `{rooms: [...]}`, the same for every room |
| `/status`, `/status.json` | the status page and its JSON (now with `urls.game` and `urls.join`) |
| `/healthz` | `ok` |

Static files: GET and HEAD, byte ranges (Safari's audio asks for them), no directory listings, no dot-files, nothing outside the root (symlinks resolved and checked), `no-cache` for HTML and 5 minutes for the rest.

### Clocks

All three live in `RoomSettings.clocks` (ms; 0 switches one off) and never touch the engine: when one runs out, the server proposes the same action a player would, it goes through `apply`, and it is logged with `by: "server"`, so a save replays exactly.

| Clock | Default | Starts | Runs out |
|---|---|---|---|
| `auction` | 10 000 | when an English auction's decision appears; **restarts on every bid** (any `property/bidPlaced` in that auction) | every human still in the bidding (everyone but the leader) passes; the leader wins |
| `sealed` | 45 000 | when a sealed-bid decision appears (`sealedAuction`, `tender`, `foreclosure`, `receivership`, `hmDebtSale`); bids do not move it | each human who has not bid seals an empty bid (the engine's own "no bid" answer; the AI answers if there is none) |
| `turn` | 0 (off) | when the game starts waiting on a connected human (a turn or a decision no other clock times); restarts on each of their actions and each new wait | the AI plays the seat (`idle: true`, `controller: "ai"`) until the player's next `action` or `back` |

Clients see `{now, items: [{id, kind, pending, auction, seats, deadline, durationMs}]}`: `deadline` is the server's epoch ms, and `deadline - now` is the time left when it was sent. A room with nobody home pauses its clocks too; they restart when someone comes back. The existing `--idle` auto-clerk (one AI move after `idleMs`) is unchanged.

### The desk phase and ordering

The engine already lets any seat act at any time that the rules allow, such as buying shares during someone else's turn. The server only has to keep actions in order:

- **One queue per room.** Every action, from a person or the AI, waits behind the one in progress. Actions are applied strictly in arrival order, and each gets the next log index.
- **Stale turns.** An action carries the `turn` the client saw. A `core/roll` or `core/endTurn` meant for a turn that is already over is refused with `STALE_TURN`. A desk action from an older view is still applied if the engine accepts it in the current state, and refused if not.
- **Duplicates.** `seq` is the client's own counter, which increases with every action. If a client resends an action with an old `seq`, for example after a reconnect, the server acknowledges it with `duplicate: true` and does not apply it again.
- **Market orders.** Orders fill at once, in arrival order. GAME_DESIGN §3.3 calls for orders batched and filled at close of turn; that would be an engine change.

### Hidden information (`src/redact.ts`)

Each recipient gets `redactState(state, seat)` and `redactEvent(event, seat)`. A spectator (`seat = null`) sees only what is public.

| Hidden | Where |
|---|---|
| Harbourmaster debt, until an audit discovers it | the positions; `banking/hmLoan`, `hmRollover`, `hmRung`, `hmPaidInKind`, `smuggling` and `statement` events; any event naming such a position; journal entries between the Harbourmaster and another seat; that seat's `entityFlows` for those reasons; favours, rates after a refused favour, and smuggling offers |
| Handshake contracts and unsigned offers (non-parties) | the contract records, their positions, their events and journal entries, handshake flows and undeclared flows |
| Market Tips; whether a tip is genuine (hidden even from the holder) | `bourse.tips`, `events.seats.*.tips` and `notes`, the tip events, private card effects, undelivered secret effects, and `bourse.macroSurprise` |
| Sealed bids, until they are revealed; the AI's auction limits | property, banking, events-tender and politics-tender bids; `aiLimits`; pending data |
| Bribes (unless reported); scandal below 25 | the politics bribe log, the bribes on motions, and the scandal values and events |
| Secret objectives | any `objective(s)` or `secretObjective(s)` field under another seat. The engine has no objectives yet, so this rule is generic. |
| Post (in-tray) | it lives on the server (`src/post.ts`) and only its owner is sent it |
| Another seat's exact cash, while the game is on | `ledger.cash` (the floor of its band) |
| The type of another seat's private action (a Harbourmaster loan, a bribe), or of any action whose events were all hidden | the `events` frame's `cause` (`redactCause`: `type: "hidden"`, no seat) |
| From everyone: the macro phase, the seed and the RNG streams | `macro.phase`, `ageInPhase` and history phases, `config.seed = 0`, `rng = {}` |

`PrivacyBook` remembers private positions and contracts after they leave the state. Without it, the event for a repaid Harbourmaster loan would reveal that the loan existed.

**Known gaps:**

- Cash: another seat's balance is sent as the floor of its band (`cashBandFloor`: -ƒ1 for any debt, ƒ0, ƒ500, then the whole thousand below), so every band a screen draws from it is the true one; the exact figures return at game over for the final account. Public events (rent, purchases, auctions) still carry their amounts, so a client that summed every event since the start could rebuild a balance; no screen does.
- Position and contract ids are sequential, so a gap in the visible ids shows that something private exists.
- A new action type or event type is public until it gets a redaction rule. The default is pass-through.

### Reconnect and the AI

- **Claiming a seat** returns a seat token. Clients should keep it in local storage.
- **Resuming.** `resume {room, token, since}` reattaches the client to its seat, resends the events after `since` with redaction, and sends a fresh view.
- **Disconnecting.** When the last socket for a seat closes, a timer starts (`--takeover`, 2 minutes by default). When it fires, the seat's `controller` becomes `"ai"` and the AI plays the seat. A later `resume` with the same token hands the seat back.
- **An empty room pauses.** While no seated player is connected, the AI makes no moves, so an abandoned game does not play itself out.
- **Dropped connections.** Heartbeat pings, every 15 seconds, drop sockets that stop answering, for example when a laptop lid closes.
- **AI choices.** The AI chooses actions outside the engine, just as a person does. Every choice goes into the log, so a replay is exact whichever AI made it.
  - When `packages/ai` exists, the server uses its `createAiDriver` with `rivalBrain(<RIVAL_IDS[i]>, "normal")`, and gives AI seats those personality ids in the engine config. The package is loaded from the workspace, from the sibling source folder, or compiled into the bundle.
  - Whenever the AI package has no usable move, the fallback in `src/ai.ts` plays. It answers decisions cheaply, and otherwise rolls and ends the turn.

### Save files

```jsonc
{
  "format": "lien-ledger-save", "version": 1,
  "room": "QPLM", "savedAt": "2026-11-27T…",
  "config": { /* the full engine GameConfig, seed included */ },
  "settings": { … }, "seats": [{ "seat": "s0", "name": "Ada", "claimed": true }, …],
  "actions": [{ "i": 0, "action": { "type": "core/roll", "seat": "s0" }, "by": "player", "turn": 1, "quarter": 1 }, …],
  "stateHash": 123456789, "turn": 31, "quarter": 3
}
```

- **Loading** replays `config` and `actions` through the engine, then checks `stateHash`, an FNV-1a hash of the state JSON. A save made by an incompatible engine version is refused.
- **Rules editions.** New games carry `config.rulesVersion` (the engine's `CURRENT_RULES_VERSION`; `stampRules` in `save.ts`). A save that names no edition and does not match under the current rules is replayed under edition 1 (the audit rule before 2026-11-28); if that matches, the game goes on under edition 1 and its later saves say so (`test/rules-edition.test.ts`, with the family's save as its fixture).
- **Seats** stay with the players who hold them. Seats the save had claimed but nobody holds now are open to claim, and the AI plays them until someone does.
- **Autosaves** are written at every quarter end and at game over, as `<CODE>-q<Q>-t<T>-auto.json` in `--save-dir`.
- **Shutdown saves.** On SIGINT or SIGTERM the server writes a `-shutdown.json` save for every running room.

## Embedding in the Mac app (Tauri sidecar)

The plan is for one Mac to host the game while friends on the same Wi-Fi join from a browser (GAME_DESIGN §20.4). The Mac app ships the server as a **Tauri sidecar**: a separate executable bundled inside the `.app`, which the app starts and stops.

### 1. Build the executable

```sh
npm run build -w @lien/server      # dist/lien-server.cjs: engine + ai + ws in one file
node packages/server/scripts/sidecar.mjs \
  --node /path/to/official/node-v25.x-darwin-arm64/bin/node \
  --out packages/mac/src-tauri/binaries
# → packages/mac/src-tauri/binaries/lien-server-aarch64-apple-darwin
```

`sidecar.mjs` uses Node's single-executable support (`node --build-sea`, Node 25.5 or later). It injects the bundle into a copy of a Node binary and ad-hoc signs the result.

- **Use an official build.** `--node` must be an official nodejs.org binary. Homebrew's `node` lacks the SEA fuse, and the build fails with `sentinel … not found`.
- **Intel Macs.** Build once more with an x86_64 Node and `--target x86_64-apple-darwin`.
- **A universal app.** Tauri wants `lien-server-universal-apple-darwin`. Create it with `lipo -create -output …` from the two binaries.
- **Alternatives.** `bun build --compile dist/lien-server.mjs` or `pkg` also produce a working binary. The server needs nothing beyond Node's standard library and the bundle.

### 2. Declare it (`packages/mac/src-tauri`)

`tauri.conf.json`:

```json
"bundle": { "externalBin": ["binaries/lien-server"] }
```

`Cargo.toml`: add `tauri-plugin-shell = "2"`. `capabilities/default.json` must allow spawning the sidecar:

```json
{ "identifier": "default", "windows": ["main"],
  "permissions": ["core:default",
    { "identifier": "shell:allow-spawn", "allow": [{ "name": "binaries/lien-server", "sidecar": true }] }] }
```

### 3. Start it, wait for it, stop it

```rust
use tauri_plugin_shell::{ShellExt, process::CommandEvent};

tauri::Builder::default()
    .plugin(tauri_plugin_shell::init())
    .setup(|app| {
        let saves = app.path().app_data_dir()?.join("saves");
        let (mut rx, child) = app.shell().sidecar("lien-server")?
            .args(["--port", "0", "--save-dir", saves.to_str().unwrap(), "--quiet"])
            .env("LIEN_EXIT_ON_STDIN_CLOSE", "1")
            .spawn()?;
        app.manage(std::sync::Mutex::new(Some(child)));   // kill() it on exit
        let handle = app.handle().clone();
        tauri::async_runtime::spawn(async move {
            while let Some(ev) = rx.recv().await {
                if let CommandEvent::Stdout(line) = ev {
                    let line = String::from_utf8_lossy(&line);
                    if let Some(json) = line.strip_prefix("LIEN_SERVER_READY ") {
                        handle.emit("lien-server-ready", json.trim().to_string()).ok();
                    }
                }
            }
        });
        Ok(())
    })
```

- **Port.** `--port 0` picks a free port. The ready line reports the port and every LAN URL, and the web client listens for `lien-server-ready`. Its "Host a LAN game" screen shows the `ws://192.168.x.y:PORT/ws` address and the room code for friends to type into their browsers.
- **Shutdown.**
  - On `RunEvent::Exit`, call `child.kill()`.
  - If the app crashes instead, `LIEN_EXIT_ON_STDIN_CLOSE=1` makes the server exit when its stdin closes, so it never outlives the app.
  - SIGTERM makes the server write a shutdown save first.
- **Saves.** `--save-dir` points into the app's data folder, so autosaves survive restarts. "Resume a LAN game" can list them and pass `--load`, or send a `load` message from the host's client.
- **Solo play** needs no server: the browser runs the engine directly. The sidecar is only for hosting a LAN game.

### 4. macOS details

- **Firewall prompt.** The sidecar accepts incoming connections, so macOS shows its firewall prompt the first time. With App Sandbox enabled, the app also needs the entitlements `com.apple.security.network.server` and `com.apple.security.network.client`. The sidecar inherits the app's sandbox.
- **Signing.** Tauri signs and notarises the sidecar with the app when a signing identity is configured. The ad-hoc signature from `sidecar.mjs` is enough for local `tauri dev`.
- **Discovery.** For now, people type the printed address. Bonjour/mDNS advertising (`_lienledger._tcp`), so a browser can find hosts on its own, can come later without changing the protocol.

## Layout

```
src/
  protocol.ts   message, log and save types
  server.ts     HTTP (status page, /status.json) + WebSocket front door, room codes, heartbeat, saves on disk
  room.ts       one game: seats, tokens, the serial action queue, AI pump, takeover, save/load, broadcasting
  redact.ts     hidden information: redactState / redactEvent / PrivacyBook
  view.ts       a seat's view (redacted state + own Docket + answers + post)
  post.ts       the morning post (per-seat in-tray)
  ai.ts         who must act; the AI package adapter; the fallback AI
  lan.ts        LAN addresses and URLs
  clocks.ts     the room clocks' pure half (settings, which decisions they time, the timeout move)
  static.ts     serving the built client (files, ranges, the CLI's default client folder)
  client.ts     Node client + a simple autoplayer (tests, bots, reference)
  botplay.ts    bot players (plain, buyer, sleepy) for the CLI and the tests
  cli.ts        argument parsing and startup;  main.ts runs it;  bot.ts is a headless player (--style plain|buyer|sleepy)
scripts/build.mjs     esbuild bundles (ESM + CJS)
scripts/sidecar.mjs   Node single-executable for Tauri's externalBin
```

## Not done yet

- **Orders.** Batched market orders at close of turn (§3.3) belong to the engine. The server applies orders as they arrive. (The auction clock of §3.4 now runs on the server; see [Clocks](#clocks).)
- **The Notary (LLM).** The Notary will be called from here (§20.5), with its rulings stored in the log as `contracts/submitRuling`. Clients cannot send that action today because it carries no seat, so the server will submit it itself.
- **Persistence.** Rooms live in memory, with JSON saves on disk. SQLite comes later, for asynchronous games.
- **Security.** There are no accounts or TLS; the server is meant for a trusted LAN. Seat tokens are 144-bit random values. The host token is needed to start, save and load.
