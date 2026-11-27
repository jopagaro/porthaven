# INGAME_UI — the in-game screen, redesigned for calm and clarity

> Supersedes the in-game layout in INTERFACE.md and GAME_UX §4 where they disagree.
> The title flow (`title.html`) is approved and unchanged.

## 0. What went wrong
The desk prototype showed **everything at once**:
- 11 binders
- 6 gauges
- an in-tray
- a stamp drawer
- three modes
- a busy map

That's every feature on screen, and it overwhelms. And the beautiful city didn't read as a **board**: you couldn't see the 40 squares, who owns what, or where everyone is.

**The new principle: show the game, hide the machinery.** At any moment the screen
shows:
1. the board
2. who's where
3. your money
4. the one thing to do next

Everything else lives one click away, organised so you can always find it.

---

## 1. The city *is* the board: making it legible
The pixel city stays exactly as beautiful, but it gets a **board layer** that organises it:

1. **Board emphasis.** At the default zoom, the ordinary city (everything that isn't a
   board square) is rendered quietly:
   - 70% saturation and a slightly lifted, misty tone, like a painting's background
   - fewer pedestrians, and no labels

   The **40 board squares and the Ring road are fully vivid.** The eye goes to the
   board first. Zoom in and the whole city comes back to full colour.
2. **Plots, not just buildings.** Each board square sits on a clean stone **plinth**,
   the same shape for every lot, edged in its ward's ink. The owner's colour shows
   as a flag on the plinth, and the development level as small brass pips (●●●○). It
   reads like a game piece standing in the city.
3. **The Ring is the route.** The Ring road is drawn as a clear, slightly raised
   boulevard band with numbered brass discs at each square. The direction of travel
   is shown subtly.
4. **The default camera always shows the whole board.** At the default zoom all 40
   squares are on screen at once, as a board game requires. Zooming in is for
   enjoying the city, not for playing.
5. **The Route Ribbon** (a new HUD element) is a slim strip along the bottom showing
   all 40 squares in order as small tiles:
   - each tile shows ward ink, owner colour and level pips
   - every player's token appears on it

   It's the board "at a glance", like a race track overview. Hovering a tile
   highlights that lot in the city and vice versa, and clicking flies the camera
   there. So you can read the whole board even while the camera follows a token.

## 2. The calm HUD (what's on screen by default)
```
┌───────────────────────────────────────────────────────────────────────────┐
│ [You · ƒ1,126 · A]                              [Q3 · Y1 · Turn 2/4]  [☰] │  ← two small plates, top corners
│                                                                           │
│                        THE CITY (the board)                               │
│                                                                           │
│ [rival chips: Vell ƒ… · Ashgrove ƒ… · Corran ƒ…]                          │  ← left edge, compact
│                                                                           │
│        ┌─ prompt: "Your turn. Roll the dice." ─┐   [ 🎲 ROLL ]            │  ← one action, bottom centre-right
│ ═══════ Route Ribbon: 40 tiles, tokens on it ═══════════════════════════  │
│ [📕 Book]                                              [✉ 2]   [⌨ Bourse] │  ← three doors, bottom corners
└───────────────────────────────────────────────────────────────────────────┘
```
- **Top-left plate:** your name, ink, cash (odometer) and rating. Click it to open
  the Book on Money.
- **Top-right plate:** the date and turn, plus a small cycle barometer. The menu sits
  at ☰.
- **Rival chips:** one compact chip per rival with a portrait, ink, cash band
  (shown as a range, so nothing is hidden-information leaked) and rating. Click one
  for their dossier, or to start a deal.
- **The action:** one big brass button plus the plain-words prompt (GAME_UX §4.2).
- **Three doors, and only three:**
  1. **The Book** (key B): everything you own and owe.
  2. **Post** (key P, with an unread count): offers, notices, summons. It only
     glows when something needs you.
  3. **The Bourse** (key T): markets. It unlocks in Q3 on Guided games.

That's the whole default screen: two plates, the rival chips, one action, the
ribbon and three doors.

## 3. The Book: every function, organised into five chapters
**One** book replaces eleven binders. It opens over the dimmed, still-living city, as a
large leather-bound ledger with five tabbed chapters. Each chapter has a **summary
page first** (big numbers, plain sentences, one or two suggested actions), with detail
pages behind it. Summary first, detail on request, always.

| Chapter | Summary page shows | Detail pages | Unlocks |
|---|---|---|---|
| **I. Estate** | your board holdings as mini plinths; rent you could collect; "best next build" | Deeds (build / mortgage / redeem / sell), Construction queue, Insurance | start |
| **II. Money** | cash; **"Next quarter: you owe ƒ267, you'll probably collect ƒ180"** (the cash-flow forecast as one sentence + a bar); credit grade with what it unlocks | Loans and schedules, Credit file, Mortgages, the Harbourmaster (hidden until rated B or below, or when asked) | start (loans from Q2) |
| **III. Market** | your shares and bonds, today's movers, one-line market mood | Order slip, Company files, Bonds, Margin/short; a **"Open the Terminal"** button for power users | Q3 |
| **IV. Deals** | open offers to and from you, active contracts with the next obligation | Draft a contract (the Notary), Contract archive, Disputes and court | Year 2 (simple trades from start) |
| **V. City Hall** | the next council sitting, motions that affect you, your influence by ward | Council, Utilities and rate cases, Scandal and reputation, Rivals' dossiers, the Gazette archive | Year 2 |

**Rules for every chapter:**
- At most **three big numbers** on a summary page.
- Every number can show its working (hover or Alt).
- Every action has a **preview line** before you commit: "Mortgage Wharf Row → +ƒ30 now, −ƒ0.75 per quarter, no rent while mortgaged."
- Locked chapters show a padlock with the quarter they open (Guided games). "Full charter" games open everything.

## 4. Moments: the only interruptions
The game interrupts only for decisions it can't continue without. Each is a **single
card over the city**, with the relevant lot highlighted behind it:

| Moment | Card |
|---|---|
| Landed on an unowned lot | the deed card: price, rent ladder, "you'd own 2 of 3 in this ward". **BUY / AUCTION** |
| Rent due | the invoice. **PAY**, or **RAISE FUNDS** if you can't cover it |
| Can't pay | **one** rescue sheet: the 3 best ways out ranked with plain consequences, then "more options…" |
| Auction | a compact auction-room card: current bid, bidders' paddles, a bid button and timer |
| Gazette / Memo card | the card flips over, its effect is shown, then it dismisses |
| Council vote you're party to | the chamber scene, short |
| Quarter end | the Gazette edition: a 30-second read |

## 5. Rivals and multiplayer on the screen
- During other players' turns the camera follows them (skippable). You can open your
  Book at any time. The ribbon and their chip show their move.
- **Deals with friends:** click a friend's chip → "Propose a deal".
  1. The Notary sheet opens with both portfolios side by side, and you drag items
     across. Simple trades (deed for cash, shares for cash) need no legal text at all.
  2. The friend gets it in Post. They can **accept / counter / decline**, with one
     click each.

## 6. Visual polish rules (to perfect each section)
- **One focal point per screen.** If two things glow, one is wrong.
- **Generous spacing:** a 24 px minimum gutter between UI objects, and the city
  breathes between the HUD plates.
- **Fewer, larger elements.** HUD text is at least 16 px at 1080p, and the big
  numbers in the Book are 44–64 px engraved numerals.
- **Consistent plate design:** every HUD plate is the same engraved brass-and-paper
  construction, with the same corner radius, shadow and border. The variation goes
  into content, not chrome.
- **Animation hierarchy:** the city moves slowly and always, the UI moves only when
  you or the game does something, and money always moves visibly.

## 7. Character backgrounds: why, and how they work with friends
**Why they exist:**
1. **Identity and replayability.** Each game you're a different kind of magnate (the
   banker, the barrister, the union man), so the same board plays differently. It's
   the same reason strategy games give leaders unique abilities.
2. **Your "min–max" request.** Players who love optimising get a build to plan.

**How they stay fair with friends:**
- **Equal budgets:** everyone gets the same 10 points. A background plus perks minus
  vices must fit inside it, so no build is "more" than another, only *different*.
- **Every perk has counter-play,** and everything is public:
  - Backgrounds, perks and vices are shown on each player's chip and dossier, so
    friends can plan against them. *(The Barrister is good in court, so don't sue
    them; out-bid them instead.)*
  - Only the optional *secret objectives* are hidden.
- **Balanced by simulation:** each background must have a win rate within ±3
  percentage points of average across 10,000 simulated games. Any that's too strong
  gets a cost increase.
- **Setup modes:**

  | Mode | How it works |
  |---|---|
  | **Classic** | No backgrounds; everyone starts identical. Recommended for a first game with friends. |
  | **Open Draft** | Players pick in turn order. Each background can be taken once, and the last picker gets +1 point as compensation. |
  | **Dealt** | Each player is dealt 3 background cards and keeps 1. |
  | **Handicap** | Newer players get extra points, an easy way to even out a mixed-skill table. |

---

## 8. How we perfect it, section by section
Each section gets its own mock, review and approval loop. The order:

1. **The calm in-game screen:**
   - the city with its board layer, plinths and the default whole-board camera
   - the two plates, the rival chips, the action and the ribbon
   - the three doors
2. **Dice and movement:** the roll, the token walk, the camera follow, the ribbon sync.
3. **Moment cards:** deed, invoice, rescue sheet, Gazette card, auction.
4. **The Book:** each chapter's summary page, then detail pages, one chapter at a
   time.
5. **Post and deals with friends** (including the Notary).
6. **Market and the Terminal.**
7. **City Hall:** the council chamber and rate cases.
8. **Quarter end:** the Gazette edition.
9. The full juice and sound pass.
