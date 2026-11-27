# GAME_UX — how Lien & Ledger looks, flows and feels

> The canonical spec for screens, layout, flow and game feel. Visual style comes
> from `art-direction.html`, and the screen frame from `INTERFACE.md`. This document
> decides *how it all behaves as a game*.

---

## 0. The diagnosis
Everything built so far is a **scrolling web document**: pages, sections, captions and
buttons in a column. Games don't work like that, and it's why the launcher and the
prototypes don't feel like a game. A game:

1. **is a stage, not a page.** A fixed composition that fills the window and never
   scrolls. Everything has a permanent place.
2. **always shows the world.** The city is alive behind everything. Menus and
   documents sit *on top of* it, never instead of it.
3. **asks for one thing at a time.** At any moment one action is the obvious next
   step. It glows, and everything else is quiet.
4. **answers every action.** Every click gets motion, sound and a visible
   consequence within 100 ms.
5. **is simple to look at, deep underneath.** Everything is available from turn one
   (it's a competitive game, so nothing is time-locked). Depth lives one layer down,
   organised so you find it when you want it. Nobody reads a manual first.

Every rule below follows from these five.

---

## 1. The stage
- **Logical resolution: 1920 × 1080 (16:9).** Every screen is composed on this
  canvas and **scaled uniformly** to fit the window.
  - Extra width or height shows the desk's wood surface, never blank space.
  - The minimum window is 1280 × 720, and nothing reflows.
- **The world layer** (the isometric city) renders at native resolution with
  integer pixel scaling, so pixels stay crisp. **The UI layer** renders crisp vector
  paper and brass. This is a deliberate contrast: pixel world, engraved interface.
- **No page scroll, ever.** Long content scrolls *inside* a document panel (a ledger
  page turns, a list scrolls inside its frame).
- **Safe area:** 48 px from every edge. No important text is outside it.
- **Target 60 fps.** UI transitions take 150–300 ms on eased curves. Nothing blocks
  input longer than 400 ms.

## 2. Materials: one visual language
Every element belongs to exactly **one** material, and the material tells the player
what the element *is*:

| Material | Meaning | Used for |
|---|---|---|
| **Wood** (walnut desk) | the frame; never interactive | screen border, letterbox, desk surface |
| **Paper** (cream, onionskin, card) | information you read | documents, deeds, cards, in-tray, the Gazette |
| **Brass** (engraved plates, levers, tabs) | **things you press** | buttons, mode tabs, the roll lever, binder clasps |
| **Ink stamps** (red/green/blue) | decisions and confirmations | APPROVED, PAID, LIEN, VOID, DENIED |
| **Phosphor** (green/amber CRT) | live market data | the Terminal, ticker, gauges |
| **Pixel world** | the city itself | the map, tokens, street views |

**Rule:** if it's brass, you can press it. If it's not brass, pressing it only
selects or inspects. That gives players one rule to learn for "what can I do".

**Colour semantics** (never used decoratively):
- red = you owe / danger
- green = money / gain
- carbon blue = signatures and contracts
- brass = interactive
- player inks = ownership only

**Type scale at 1080p:**

| Role | Face | Size |
|---|---|---|
| Display | IM Fell English SC | 64 / 44 / 32 |
| Document body | Libre Caslon | 20 |
| UI labels | Special Elite | 16 |
| Terminal | VT323 | 22 |
| Minimum anywhere | — | 14 |

---

## 3. Screen flow
```
Launch → [Studio ident 2s] → TITLE ──any key──▶ MAIN MENU
MAIN MENU
 ├─ Continue                → loading (Gazette) → IN-GAME
 ├─ New Game                → THE CHARTER OFFICE (3 forms) → loading → IN-GAME
 ├─ Play with Friends       → Host on this Mac (LAN) / Join (room code) → LOBBY → IN-GAME
 ├─ The Almanac             → rules, glossary, tutorial chapters
 ├─ Settings                → display, audio, controls, accessibility, gameplay
 └─ Leave Porthaven (quit)
IN-GAME
 ├─ CITY (default) ⇄ OFFICE ⇄ TERMINAL     (keys 1/2/3, brass tabs)
 ├─ Documents open over any mode (binders, cards, forms)
 ├─ Scenes: Council Chamber (vote), Court of Chancery (hearing), Auction Room
 ├─ Close of Quarter → Gazette edition → next quarter
 └─ Pause (Esc on empty focus): Resume / Save / Almanac / Settings / Main menu
END → Final Gazette ("THE NEW OWNER OF PORTHAVEN") → standings ledger → Main menu
```

### 3.1 Title screen (the first 10 seconds sell the game)
- **The scene:** Porthaven at dusk, seen from the harbour mouth. It's the live isometric
  city at a cinematic zoom, with the camera drifting slowly along the quay. Lights come on
  in windows, the lighthouse beam sweeps, a steamer leaves port, gulls wheel, and smoke
  rises from the Foundry. The season matches the real-world month.
- **The logo plate:** centred upper third. An engraved banknote-style title cartouche
  with guilloche rosettes, the title in engraved display caps, and a typewritten
  subtitle *"A game of property, paper and peril"*. It fades in, and the guilloche lines
  draw themselves in over about 1.2 s.
- **The prompt:** *"Press any key"* in typewriter type, near the bottom, breathing
  slowly (opacity 0.4 ↔ 1.0).
- **Sound:** harbour ambience (water, gulls, a distant tram bell) and a quiet
  accordion-and-brass waltz.
- **On a key press:** a stamp sound, the logo shrinks to the top-left, and the camera
  glides to the Customs House as the main menu slides in.

### 3.2 Main menu
- **The world stays on screen.** The camera holds on the Customs House façade, which is
  still animated.
- **The menu** is an engraved brass directory board on the right third, like a
  building's tenant board. Each entry is an engraved plaque.
  - **Hover or keyboard focus:** the plaque lifts 2 px, the brass catches light (a
    gradient sweep), there's a soft click, and a one-line description types out
    beneath the board.
  - **Select:** a heavier clunk, the board slides out, and the next screen slides in.
    The camera moves to a location that suits the choice:
    - New Game: the Bureau of Deeds
    - Friends: the Telephone Exchange
    - Almanac: the University library
- **Bottom-left corner:** the version and seed in small typewriter text.
- **Navigation:** fully keyboard- and controller-navigable (arrow keys, Enter, Esc).

### 3.3 New game: the Charter Office
Three forms on a clerk's desk. You fill one, stamp it, and it slides into an
out-tray before the next appears. The progress shows as three tabs: I · II · III.

1. **Form I, The Magnate:**
   - a name (typewriter field)
   - your ink colour (eight ink bottles)
   - a **background** (cards with engraved portraits)
   - **perks and vices** with a running 10-point budget, shown as a postage-stamp
     counter
2. **Form II, The Rivals:**
   - seat count (1–8), shown as a row of chairs
   - each AI rival as a dossier card with a portrait, a one-line personality and a
     difficulty dial
3. **Form III, The Charter:**
   - optional instant victories (Mayor, Monopolist); the game is otherwise played
     to the last magnate standing, with no time limit
   - rule toggles as switch levers: the Harbourmaster, bribery, the mortgage rule,
     the Clean City preset
   - the seed

**Stamp GRANTED** and a loading transition follows: a Gazette front page spins in.
*"NEW MAGNATE ARRIVES IN PORTHAVEN"*, with your name in the byline and the year's
economic outlook as the sub-headline. It also hides the load.

---

## 4. The in-game HUD (1920 × 1080 layout)
```
┌──────────────────────────────────────────────────────────────────────────────┐
│ TOP BAR 72px: [identity plate: name · ink · rating · net worth]  [CITY|OFFICE|TERMINAL]  [Q3·Y1 · turn 2/4 · base 4.50% · barometer] │
├────────────┬───────────────────────────────────────────────────────┬─────────┤
│ LEFT RAIL  │                                                       │ BINDER  │
│ 340px      │                 WORLD VIEWPORT                        │ SPINES  │
│ in-tray    │      (city / office desk / terminal)                  │ 96px    │
│ (≤5 cards) │      documents open over this area                    │ (expand │
│ gauges     │                                                       │ on hover)│
├────────────┴───────────────────────────────────────────────────────┴─────────┤
│ BOTTOM BAR 132px: [turn ticket: phase punches] [context prompt "Your move: roll"] [PRIMARY ACTION: dice cup + brass lever] │
└──────────────────────────────────────────────────────────────────────────────┘
```

### 4.1 Information hierarchy (three tiers)
| Tier | Visibility | Content |
|---|---|---|
| **1. Always** | top bar + gauges | cash, net worth, rating, date, whose turn, the primary action |
| **2. Glance** | the in-tray, gauge colours, map overlays | things that need you: offers, notices, warnings |
| **3. On demand** | binders, Terminal, Almanac | everything else |

Nothing in tier 3 ever appears without you asking for it. Tier-2 items flag
themselves with a red tab or a pulsing pin, never a modal pop-up, unless the game
cannot continue without your decision. The only cases are:
- a shortfall
- a purchase decision
- an auction
- a council vote you're party to

### 4.2 The single primary action
The bottom-right **primary action** is always the one obvious next step:

| Phase | Primary action |
|---|---|
| Desk | **ROLL** (pull the brass lever, or press Space) |
| After a roll | (the token moves; nothing to press) |
| On a deed card | **BUY** (stamp) or **AUCTION** |
| Rent due | **PAY** |
| Shortfall | **RAISE ƒ449** (opens the rescue options) |
| Close of business | **END TURN** |
| Quarter end | **READ THE GAZETTE** |

The context prompt beside it says, in plain words, what's happening and what's
expected. For example, *"Mrs. Vell is rolling…"* or *"You owe ƒ1,575 rent to Baron
Ashgrove."*

### 4.3 The interaction grammar (the same everywhere)
| Input | Meaning |
|---|---|
| Left click | use (brass) / select (anything else) |
| Right click, Esc | back / close the top document |
| Hover for 300 ms | a tooltip tag, plus **"show working"** (hold Alt) for any number |
| Drag | pan the map; drag a deed onto the mortgage tray, and so on |
| Scroll / pinch | zoom the map; scroll inside a document |
| Space | the primary action |
| 1 / 2 / 3 | City / Office / Terminal |
| B, D | open the last binder / the Docket |
| Tab | cycle through in-tray items |
| ⌘Z | undo the last desk action (solo, before rolling; free because the engine is action-sourced) |

**Confirmation:** reversible actions happen instantly with undo. **Irreversible
actions are always a stamp:** signing a contract, paying a judgment, declaring
bankruptcy.

---

## 5. Game feel: the feedback catalogue
Every event has **motion + sound + a number**. Players should feel money.

| Event | Motion | Sound | Number |
|---|---|---|---|
| Cash in | banknotes fly from the source to your cash gauge, and the gauge counter rolls up like an odometer | paper rustle, a till bell | `+ƒ230` floats up in green |
| Cash out | notes fly out of the gauge to the payee | a counting flutter | `−ƒ320` in red |
| Big rent hit (> 25% of cash) | the invoice slams onto the screen, with a 120 ms screen shake scaled to the amount | a heavy thud, a low brass sting | a red flash on the gauge |
| Buy a deed | the deed card flips, gets a GRANTED stamp, and flies into the Holdings spine | a stamp thunk | — |
| Build | scaffolding rises on the map, and next turn the building pops up with dust | hammering, then a reveal chime | rent change `ƒ60 → ƒ180` |
| Dice | the cup shakes (hold to shake longer), dice tumble across the felt, then a stamped slip | a rattle, bounces, a stamp | the total |
| Downgrade | a red rating stamp slams onto your identity plate | a stamp, a minor-key sting | `A → BBB` |
| Margin call | the gauge needle drops into red, and a bell rings in the in-tray | an alarm bell | the ratio |
| Council vote | a cut to the chamber, councillors raising cards one by one | a gavel | the tally |
| Quarter end | a press-room montage, then the Gazette spins in | a printing press | — |

**Juice budget:** effects are short (≤ 600 ms) and skippable by clicking. Reduced
motion swaps them for fades and keeps the sounds and numbers.

---

## 6. Pacing and flow
- **Turn state machine** (from the engine): Morning Post → Desk → Roll → Move →
  Resolve → Close of Business. Each phase has exactly one primary action (§4.2).
- **AI turns:**
  - the camera follows the AI's token with an AI-speed control (1×, 2×, 4×, Skip)
  - you can keep working at your desk during AI turns, and the city shows their
    moves in a picture-in-picture window when you're in Office or Terminal
- **Quarter end** is a ceremony, not a chore. The Gazette edition summarises it:
  - your income
  - who built what
  - market movers
  - council results
  - a cartoon
  - one hint about the cycle
- **Session length:** games run to the end, so they can span several sittings. **Autosave** happens at every
  turn, and the main menu's Continue resumes exactly.

## 7. Onboarding: progressive disclosure
- **The Clerk** (Mr. Pemberton, an elderly civil servant) is your mentor. He speaks in
  short typed memos pinned to the frame, never walls of text. Each memo shows once and
  then lives in the Almanac.
- **Nothing is locked.** Every system is open from turn one; everyone starts with
  ƒ2,000 cash and nothing else. Simplicity comes from the calm screen (INGAME_UI §2)
  and the summary-first Book, not from gates. The Clerk introduces each system the
  first time you go near it.
- **The first game** is scripted lightly: a guaranteed early purchase, a first rent
  payment, and a small loan offer from MBP. That teaches the loop in about 10 minutes.

## 8. Audio direction
- **Music:** small-ensemble interwar café and civic music (accordion, upright bass,
  muted brass, piano). Stems are layered by the economic cycle: Boom adds strings and
  brass, Bust thins to solo piano. Each screen has its own theme (title, desk, council,
  court).
- **Ambience** follows the camera: the harbour, the market crowd, the factory hum, the
  rain.
- **UI sounds** are all physical (paper, brass, stamps, typewriter, ticker, bell), each
  with 3–5 pitch-randomised variants.

## 9. Accessibility
- Player inks also carry **patterns** (stripe, dot, cross-hatch…), so ownership reads
  without colour.
- Text scale runs 100–150%. The 1080p layout reserves room for it in documents.
- Reduced motion. Rebindable keys. Every action is reachable by keyboard.
- Colour-blind-checked semantics: red and green are always paired with a sign (+/−) or
  an icon.

## 10. How we build it (production order)
1. **The UI kit:** one components page with every brass button, paper panel, tab, stamp,
   gauge, card, form field and tooltip, in every state. Everything after it is assembled
   from these pieces, so quality is consistent by construction.
2. **The stage scaffold:** the 1920 × 1080 scaler, the layer stack (world / HUD /
   documents / scenes / overlay), the input grammar, the transition system and the
   sound bus.
3. **Title → Main menu → Charter Office → loading,** against the live city.
4. **The in-game HUD** with real engine state (solo vs AI).
5. **Scenes:** auction room, council chamber, court.
6. **Juice pass** (§5), then an **onboarding pass** (§7).

Each step is reviewed in the Mac app before the next starts.
