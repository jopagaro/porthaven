# The multiplayer play-through

A whole LAN table played through the real client: one room server (`packages/server`, run from source) serving a
client build, and one off-screen, muted WKWebView (`../playwk.swift`) per person, each driven by `../bot.js` through
real clicks and key presses on the real controls. macOS only.

```
npm run build -w @lien/client                                   # or any build: MP_CLIENT=<dir>
node packages/client/playthrough/multi/run.mjs packages/client/playthrough/multi/scenarios/four-people.json
node packages/client/playthrough/multi/run.mjs packages/client/playthrough/multi/scenarios/two-and-two.json [outDir]
node packages/client/playthrough/multi/run.mjs packages/client/playthrough/multi/scenarios/edition3.json [outDir]
```

`edition3` is four people at a rules-edition-3 table: friends lobby, telephone, ask the table and bid, make a gift, buy
a chair and pull its lever, answer crisis cards; the host saves and loads, then loads a late game whose end (a Mayor
elected, or the last solvent magnate) must reach every window; one friend's window is killed and relaunched. Pick a port
WebKit will load from (not 4190, 6000, ...: run.mjs refuses those).

Output goes to `multi/.runs/<scenario>/` (or `outDir`): one folder per person (`log.<run>.txt`, screenshots,
downloads such as the host's save), `server.log`, `saves/` (the server's autosaves) and `summary.json`.
`MP_PORT` and `MP_CLIENT` override the scenario's port and client folder.

## Who does what

- **The host** (the first person) starts at `index.html` with `fake-tauri.js` standing in for the Mac app's bridge:
  `host_start` / `host_status` / `host_stop` answer from the running server's `/status.json`, so the real lobby code
  runs against the real server. It goes title → Play with Friends → Host on this Mac → the Charter Office (name, three
  stamps, Begin) → the lobby, sets the AI rivals and their difficulty with the lobby's own stepper and keys, waits until
  everyone is seated, and presses Begin.
- **The friends** open the room's `/join/<CODE>` link, type a name, Ring the table and take a chair. They use
  `127.0.0.1`: a WKWebView in a helper binary is subject to macOS's Local Network privacy, which cannot be granted off
  screen (`"lan": true` in a scenario uses the machine's LAN address instead; that needs the permission).
- In the game each window runs the ordinary bot (rolls, buys, auctions, the Book, the Terminal, the Post, the
  council...) plus the scenario's **tasks** (`seat.js`).
- **The privacy probe** (`privacy.js`, at document start) wraps the page's WebSocket and checks every frame the seat
  receives, and the rival chips on the page, for what that seat must not see of another: a Harbourmaster loan, sealed
  bid amounts before the reveal, Market Tips, handshake contracts and unsigned offers it is not party to, another
  seat's exact cash (the server sends it as the floor of its band), a private action named in an event's cause.
  Every finding is a `PRIVACY <kind>` line.

Under rules edition 3 the probe also checks the sectors' cash and the money supply's sector balances (hidden while the
game is on), the hidden phase (`macro.phase`, `ageInPhase`, `tradeFactorMilli`, the history's phases and the cycle
events), gifts on contracts the seat cannot see, councillors' bonus toward other seats, the telephone (`race.dark`: only
the seat's own calls, never the exposure roll; `politics/darkCall` and a `politics/dark` cause), the rate of another
seat's bid at the table, another seat's quarter flows, other seats' rows of election scores, the Day Book between two
others, and an unpaid landing fee between two others.

`node multi/privacy-selftest.mjs` is the probe's own check: frames shaped as the server sent them before the privacy
fixes (exact cash, a Harbourmaster loan, Tips, a handshake, a sealed bid, a private action) must each be flagged.

**Native clicks.** A file chooser opens only for a trusted user gesture, which a scripted click is not. The page can
ask the harness for a real one: `webkit.messageHandlers.ctl.postMessage({native: [x, y]})` makes `playwk` send a
native mouse down/up to the web view at those page coordinates (the host's Load uses it; `playwk` answers the chooser
with the newest `.json` it downloaded).

## Scenario

```jsonc
{ "name": "four-people", "port": 4226, "ai": 0, "difficulty": "Broker",
  "takeoverMs": 20000,            // the server's --takeover (the AI holds an away chair after this long)
  "clocks": { "turn": 30000 },    // optional: room clocks sent with the host's create (the lobby has no control for them)
  "timeoutSec": 7200,
  "bot": { ...bot.js config for everyone... },
  "people": [ { "name": "Ada", "cfg": { ...this person's bot config, "answers": {...}, "tasks": [...] } }, ... ] }
```

`answers` scripts the answer to offers by proposer, one per new offer: `{"s0": ["later", "decline"]}`
(`sign` | `counter` | `decline` | `later`). Tasks run at the start of the person's own turn (`turn`: their n-th
turn, `q`: from that quarter, `after`: once another task is done, `needDeeds`: `"me"` or the counterparty holds a
deed, `needOfferFrom`: that seat has an open offer to me), one a turn. A task the engine greys for a passing reason
(in the Debtors' Gaol this turn, nothing on the agenda yet) is tried again on later turns, up to four times:

| `do` | |
|---|---|
| `deal` | the deal sheet from the rival's chip: buy one of their deeds for `cash` (or sell one of mine) |
| `slip` | the offer slip: their chip shows their open offer first, "Your own offer" leads to the slip; buy/sell a deed for `cash` |
| `loan` | the deal sheet: + Loan (they lend `principal` at `rate`% over `term` quarters), something of mine pledged as security |
| `handshake` | the deal sheet as a handshake: they hand me `cash` now, + Later payment of `repay` from me at a quarter's close |
| `perform` | the Post: the "Due from you" letter, Perform (retried each turn until the payment falls due) |
| `stance` | Book V: a stance on a motion, then a motion tabled |
| `borrow` | Book II: borrow or repay through the hold-to-stamp sheet |
| `kill` | the window is SIGKILLed (no goodbye on the socket) and relaunched `downMs` later at `play.html?join=CODE`, with the storage a browser keeps (`ll.room`) |
| `seatBack` | sit still until the turn clock hands the chair to the AI, then "Take my seat back" |
| `save` | the host: the pause board's Save (the room's game as a file, downloaded into the host's folder) |
| `load` | the host: the room plate → Load a save… (the file chooser answers with the newest download) |
| `lobby` | rules edition 3: City Hall → the Council → a councillor → Lobby (or Donate), a Docket line that commits at once |
| `phone` | the telephone from City Hall's Scandal page: a call (`tool`: police, strike, arson) placed with the red hold key; the receipt read |
| `ask` | Book II, "Ask the table": the sum stepped up `steps` times, a term (`quarters`), the hold-to-stamp sheet |
| `bid` | Book II, "Ask the table": a sealed rate on `to`'s request, stepped down `down` times |
| `gift` | the deal sheet: my `cash` to `to` for nothing; the preview must state the gift tax |
| `crisis` | a crisis card: the Post's letter (or a marker's street card), its first live answer; retried each turn up to `maxTries` |
| `chair` | Book III's order slip: `ticker` shares bought until I hold `shares` (51 chairs a company) |
| `lever` | Book III, the Boardroom: the chair's lever, pulled |
| `endgame` | the host: run.mjs puts the scenario's endgame save (`"endgame": {"before": 8}`: a fresh game for this many people, played by the AI to its end by `endgame.ts`, cut 8 actions short) in the host's folder, then Load: the last moves play out at the table |

`retry`-style tasks (most edition-3 ones) are tried again on later turns while their reason may pass (`maxTries`, default 4).
Every window also watches, and logs once: election night on screen (`#czRoom` captioned "election night"), each Mayor
election's record, the end of the game and its end screen, the settlement of a request it asked or bid on, and a gift.

The bot options added for tables: `answers`, `auctionWaitProb` (let the room's "going, going, gone" clock finish an
English auction instead of bidding or passing), `offTurnMarket` (off-turn trades alternate between the Terminal and
Book III's order slip), `startWaitMs` (the lobby can take minutes), and the hooks `turn` / `idle` / `start`.

## Reading a run

`summary.json` has, per person, every console error, `PRIVACY`, `FAIL`, `STUCK`/`STALL`, `INEFFECTIVE`, `REFUSED` and
`GLITCH` line, the passes of the scripted checks (seated, the table, each task, the relaunch), and the bot's own
summary; and for the server its takeovers, saves and errors.
