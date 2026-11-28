# The play-through

A bot that plays `play.html` through the UI only, in an off-screen WKWebView (the Mac app's engine), and logs what a
player would run into. macOS only (`swiftc` builds the harness on first use into `.bin/`; runs go to `.runs/`).

```
npm run build -w @lien/client
python3 -m http.server 4186 -d packages/client/dist --bind 127.0.0.1 &
packages/client/playthrough/seeds.sh r1                 # three seeds in parallel (two 4-seat games, one 2-seat game)
HOOK=packages/client/playthrough/handoff.js IMPORT=LATEST \
  packages/client/playthrough/run.sh handoff '{"bookEvery":99,"offerEvery":99,"markerEvery":99,"pauseAtQ":99}' null 900 http://127.0.0.1:4186/index.html
```

- `playwk.swift`: the harness. It loads the URL, keeps timers and frames running off screen, prints console errors,
  uncaught errors and unhandled rejections as they happen, saves downloads (the save export) to the run folder, answers
  the file chooser (`IMPORT=<file>` or `LATEST`, the newest downloaded `.json`), and takes screenshots the bot asks for.
- `bot.js`: the player. It clicks the real controls with pointer events on whatever is topmost at the control's centre
  and presses real keys (Space to roll and to skip the rivals, B, Esc). It answers every moment card, builds, mortgages
  and redeems from the Book, makes offers from the rival chips, opens the pause menu (save, settings), clicks event
  markers, and steps through the Gazette, bankruptcy and the end screens. It reads the view only to decide as a player
  would and to notice when the game waits on the player and no control is offered (STUCK), when a control does nothing
  (INEFFECTIVE), a refusal (REFUSED), or a visual fault it can detect (GLITCH: a control under something else, a panel
  off the stage, NaN/undefined text, two decision cards at once). After a STUCK or INEFFECTIVE it unsticks the game by
  proposing directly (RECOVER), which counts as a failure.
- `handoff.js`: title → Charter Office → game (checks seats, name, rivals, background, rules, purse and seed), quit
  from the pause menu, Continue from the title, Save from the pause menu (Continue slot and file), import of the file.

Config (`window.__BOTCFG`, the run's second argument): `maxQ`, `skip` (Space through rivals' turns), `watchProb`,
`pace`, `bookEvery` / `offerEvery` / `markerEvery` (every n-th own turn), `pauseAtQ`, `buyReserve` (cents),
`bidUpTo`, `stuckMs`, `verbose` (log every action).

The M2 routines (at most one per own turn, each once its interval in own turns has passed): `moneyEvery` (Book II:
borrow on the loans page, or repay a loan, through the hold-to-stamp sheet), `marketEvery` (Book III: an order slip,
buy or sell, typed quantity), `hallEvery` (Book V: a stance on a motion, then table a motion from the sheet),
`termEvery` (T: the Terminal's order ticket, sent; held when it is a big order), `postEvery` (P: the Post, a letter).
`offerEvery` now sends a deal from a rival's chip through the deal sheet; `counterProb` is the chance an incoming
offer is countered (its "Counter…" opens the deal sheet with its terms; the loop sends it). `offTurnEvery`: on a rival's
turn whose number is a multiple of it, while the engine is at that rival's desk, the bot trades on the Terminal
(off-turn). The summary's `m2` counts each of these.

**Tables of people:** `multi/` plays a whole LAN game the same way: a room server, one off-screen window per person
(the host through the title and the lobby, the others by the room's `/join/<CODE>` link), scripted deals, a client
killed and relaunched, a host save and load, and a privacy probe on every window. See `multi/README.md`.
