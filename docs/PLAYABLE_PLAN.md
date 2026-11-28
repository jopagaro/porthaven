# PLAYABLE_PLAN — from mock-ups to a game you can play

> Status: proposal for approval (2026-11-27). Nothing here is built yet.

## 0. Where we are
**Built and tested (but not connected to any screen):**
- **The engine** (`packages/engine`): every rule in GAME_DESIGN, deterministic, 811 tests.
- **The AI rivals** (`packages/ai`): seven personalities, four difficulties.
- **The LAN server** (`packages/server`): rooms with a 4-letter code, AI filling empty
  seats, reconnects, saves, and each player sees only what they're allowed to see.

**Built as mock-ups (approved look, sample data):**
- `title.html`: the intro, menu, Charter Office, Almanac and settings.
- `ingame.html`: the city board, HUD, Route Ribbon, doors, and events that zoom into
  the street view.
- `ui/*.html`: dice, moment cards, the five Book chapters, Post and deals, the
  Gazette, the Terminal, the council chamber, and pause and end of game.
- Shared art libraries: kit v2, portraits, cards, audio, the street renderer.

**What's missing:** the wire between them. Every screen shows numbers someone typed
in; nothing asks the engine what's true or sends it what you clicked.

## 1. The approach: one client, two sources
Build **one client app** (`packages/client`) that both the browser and the Mac app
load. It gets its truth from a **GameSource**. There are two kinds, and the screens
can't tell them apart:

| Source | Where the engine runs | Used for |
|---|---|---|
| **Local** | in a Web Worker inside the page, with the AI rivals in the same worker | solo games, and hot-seat on one computer |
| **Room** | on the LAN server (`packages/server`); the client talks to it over a WebSocket | games with friends |

```
            ┌────────────── client (browser or Mac app) ──────────────┐
 clicks ──▶ │ screens ──propose(action)──▶ GameSource ──▶ engine/server│
            │ screens ◀──view + events──── GameSource ◀───────────────┘
            └─────────────────────────────────────────────────────────┘
```

Both sources hand the screens the same three things, which already exist in
`packages/server/src/view.ts`:
1. **The view:** the state this player may see, their Docket (every action with its
   cost, preview line, and the reason it's greyed out), their Post, and who the game
   is waiting on.
2. **Events:** what just happened, in order (dice thrown, token moved, rent paid,
   deed won, council vote...).
3. **propose(action):** the only way a screen changes anything. The engine says yes
   (new events) or no (a plain-words reason, shown in the hang tag).

### Rules the client follows
- **The client never computes a rule.**
  - Every button is a Docket line. If the engine greys it out, the button shows the
    engine's reason.
  - Every preview ("Mortgage Wharf Row → +ƒ30 now...") comes from the engine.
  - This is how the screens can't drift from the rulebook.
- **Events drive every animation.** One animation queue plays them in order:
  - the dice roll, then the token walking the Ring
  - the money odometer, the stamp landing
  - the event marker appearing over the ward
  - the Gazette at quarter end

  Rivals' turns play from the same queue at a speed you choose, or skip.
- **The art code is reused, not rewritten.** The isometric city, street renderer,
  portraits, cards, audio and kit v2 move from the mock-up pages into modules
  unchanged. The mock-up pages stay as the visual reference. The approved intro in
  `title.html` stays pixel-identical.

## 2. What each screen reads and sends

| Screen | Reads from the view | Sends |
|---|---|---|
| City board + Route Ribbon | lots (owner, level, mortgaged, under construction), seat positions, active events | — (clicks open the deed card) |
| HUD plates and rival chips | your cash, rating and date; rivals' cash *bands* (redacted) | — |
| The big action key | the core Docket line (roll / end turn / answer) | `core/roll`, `core/endTurn` |
| Moment cards | pending decisions: buy or decline, the rent invoice, the rescue sheet, English and sealed auctions, card draws | `property/buy`, `decline`, `bid`, `pass`, `sealedBid`... |
| Book I, Estate | your deeds, build, mortgage and insure lines | `property/build`, `mortgage`, `redeem`... |
| Book II, Money | loans, credit file, Harbourmaster | `banking/*` |
| Book III, Market / Terminal | quotes, your holdings, order lines | `bourse/*` |
| Book IV, Deals / Post | contracts, offers, court cases, post items | `contracts/*` |
| Book V, City Hall / Council | the agenda, stances, councillors, utilities | `politics/*` |
| Street view | the ward's lots and the event playing out | the event's own actions (negotiate, pay for repairs) |
| Gazette | the quarter's events | — |
| End of game | the result (winner, final accounts) | — |

## 3. Milestones
Each milestone ends with something you can play, then a review together before the
next one starts.

### M1: Solo, the core loop *(the first playable build)*
- **Title → Charter Office → in-game**, with a real engine and three AI rivals.
- **Roll, walk the Ring, buy, auction and pay rent**, with the deed, invoice and
  auction moment cards.
- **Build, mortgage and redeem** from Book I (Estate).
- **Rivals' turns** play out on the board, skippable.
- **The quarter end** shows the Gazette edition and the land sale.
- **Bankruptcy and the end-of-game screen.**
- **Saves:** save and continue a solo game. The save file is the config plus the
  action log, the same format as the LAN server's.
- **Ships in both** the browser and the Mac app.

### M2: Solo, the whole Book
- **Book II (Money):** loans, the credit file, the Harbourmaster.
- **Book III (Market) and the Terminal:** trading, bonds, margin.
- **Book IV (Deals):** deed-for-cash and share-for-cash trades with the AI. No
  Notary yet.
- **Book V (City Hall) and the Council chamber:** stances, lobbying, tabling motions
  (including zoning variances).
- **Post:** letters, notices, summons.
- **Events on the map** click through to the street view with the real event.

### M3: Friends on the LAN
- **The Mac app hosts.** It starts the room server, shows the 4-letter code, and
  friends on the same Wi-Fi join from a browser or their own Mac app.
- **The Friends screen** in title.html becomes the real lobby: claim seats, AI fills
  the rest, then the host starts.
- **Reconnects** hand your seat to the AI while you're away and give it back when you
  return.
- **Autosave** every quarter, and the host can save or load.
- **Deals between friends** are proposed from a rival chip, then accepted, countered
  or declined in Post.

### M4: The Notary, the court and the full polish pass
- **The Notary:** an LLM that drafts contracts from plain words, which the engine
  then validates and enforces.
- **Courts and lawsuits** on screen.
- **The full juice and sound pass.**
- **Almanac links:** every greyed-out reason links to its Almanac page.

### Later: remote play
- A hosted relay, so friends don't need to be on the same Wi-Fi.

## 4. Technical notes
- **Build:** Vite + TypeScript for `packages/client`. The Mac app's `www/` becomes
  the client's build output instead of copied mock-up pages.
- **Workers:**
  - The engine and AI are pure TypeScript with no DOM, so they run in a Web Worker
    unchanged.
  - The worker keeps the UI at 60 fps while the AI thinks.
- **Hidden information:** in solo the engine is local, so a determined player could
  peek; that's acceptable for solo. In LAN games the server redacts everything, as
  it does today.
- **The Mac app's server:**
  - The Tauri app runs `packages/server` as a sidecar process.
  - That needs a packaged Node binary (Node's single-executable apps), as noted when
    the server was built.
  - The browser version can't host; it can only join.
- **Testing:**
  - The engine and server tests stay as they are.
  - New client tests drive the real screens headlessly with a bot proposing actions,
    the same snapshot tool used for the mock-ups, and check that a full game plays
    through the UI.

## 5. Decisions (settled 2026-11-27)
The designer agreed with every recommendation below. The Notary will use their OpenAI
API key (M4), entered in the app's settings and kept in the host Mac's Keychain;
Apple's on-device model was ruled out. For item 5:
- An unsold Harbourmaster debt becomes a note capped at what was owed + 15%, payable
  as a lump sum (GAME_DESIGN §7.2).
- An unsecured debt unpaid at three quarter-ends in a row forces receivership (§15.1).

Both rules are now in the engine. A further rule from the designer applies to every
screen: **facts and offer terms only, never forecasts, advice or rankings.** How the
systems work is explained in the Almanac.

### The questions as they were put
1. **How friends join (M3):** from a plain browser on the same Wi-Fi (they open the
   address the host's Mac app shows), or must everyone install the Mac app? *My
   recommendation: browser, so nobody installs anything.*
2. **Rivals' turns:** watch them in full by default, or fast-forward by default with a
   key to watch? *My recommendation: watch, with Space to skip, and a setting for
   fast.*
3. **Desk actions on other players' turns:** rolling and ending a turn are your-turn
   only. In multiplayer, should you be able to trade on the Bourse or propose deals
   while a friend is rolling? *My recommendation: yes for the Bourse and deals;
   building stays on your own turn.* I'll audit each module's own rule in M3 to match
   whatever you choose.
4. **The Notary's AI (M4):** it needs an LLM API key. Should the host enter one, with
   template contracts when there's no key? *My recommendation: yes.*
5. **Two engine rules still waiting on you:**
   - What happens when nobody buys a fleeing player's Harbourmaster debt. My
     suggestion: he keeps it as a 15% registered note.
   - Whether an unpaid unsecured debt should eventually force receivership.
