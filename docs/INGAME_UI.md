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
  3. **The Bourse** (key T): markets. Open from turn one. Trading from here pays
     commission; landing on the Bourse square gives the floor privilege (no
     commission or spread, plus a Market Tip).

That's the whole default screen: two plates, the rival chips, one action, the
ribbon and three doors.

## 3. The Book: every function, organised into five chapters
> **Superseded in part (2026-11-27), by the designer's rule: facts and offer terms
> only.** Pages show balances, holdings, debts, payments already contracted and the
> terms of offers. They never show forecasts ("you'll probably collect"), advice
> ("no squeeze this quarter"), "best next build", ranked rescue options or rating
> sensitivity. How systems work belongs in the Almanac, linked from the term. Where
> this section's examples contradict that rule, the rule wins.
**One** book replaces eleven binders. It opens over the dimmed, still-living city, as a
large leather-bound ledger with five tabbed chapters. Each chapter has a **summary
page first** (big numbers, plain sentences, one or two suggested actions), with detail
pages behind it. Summary first, detail on request, always.

| Chapter | Summary page shows | Detail pages | |
|---|---|---|---|
| **I. Estate** | your board holdings as mini plinths; rent you could collect; "best next build" | Deeds (build / mortgage / redeem / sell), Construction queue, Insurance | |
| **II. Money** | cash; **"Next quarter: you owe ƒ267, you'll probably collect ƒ180"** (the cash-flow forecast as one sentence + a bar); credit grade with what it unlocks | Loans and schedules, Credit file, Mortgages, the Harbourmaster (hidden until rated B or below, or when asked) | |
| **III. Market** | your shares and bonds, today's movers, one-line market mood | Order slip, Company files, Bonds, Margin/short; a **"Open the Terminal"** button for power users | |
| **IV. Deals** | open offers to and from you, active contracts with the next obligation | Draft a contract (the Notary), Contract archive, Disputes and court | |
| **V. City Hall** | the next council sitting, motions that affect you, your influence by ward | Council, Utilities and rate cases, Scandal and reputation, Rivals' dossiers, the Gazette archive | |

**Rules for every chapter:**
- At most **three big numbers** on a summary page.
- Every number can show its working (hover or Alt).
- Every action has a **preview line** before you commit: "Mortgage Wharf Row → +ƒ30 now, −ƒ0.75 per quarter, no rent while mortgaged."
- **Nothing is ever locked.** All five chapters are open from turn one. Early in a game they're simply quiet: you start with ƒ2,000 and nothing else, so most pages say "Nothing here yet" with one suggestion.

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

### 4.1 Events live on the map, and you can click into them
Every city event appears **where it happens**, as a small animated marker over the
ward:

| Event | Marker |
|---|---|
| Tenant strike | a picket sign |
| Fire or arson | smoke and flame |
| Utility outage | a dark bulb |
| Blight | boarded windows |
| Construction | a crane |
| Riot | a crowd |
| Typhoid scare | a red cross |
| Harbourmaster visit | a raincoat silhouette |

It also gets a one-line entry in the Gazette ticker.

**Clicking an event marker (or the event's line in Post or the Gazette) zooms into
that ward's 2D side-on street view**, the hand-drawn street from
`art-direction.html` Exhibit I and `porthaven-map.html`'s street mode, **with the
event playing out**:
- the picket line marching
- the building burning until the brigade arrives
- the windows dark during an outage
- the scaffolding and hoist working

A paper caption card explains what's happening and how it affects you ("Tenants'
strike in Tannery Hill: no rent from your 2 lots here for 1 round"), with any
relevant action (e.g. *Negotiate with the union*, *Pay for repairs*). **← Back to the
city** (or Esc, or zooming out) returns you to the board.

The street view shares the city's state: season, time of day, owners, levels and
active events.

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

## 7. Character backgrounds: solo only
Backgrounds, perks and vices exist **only in single-player games** against AI, where
they add variety, and they double as the AI rivals' personalities. **In multiplayer
everyone is identical:** ƒ2,000 cash, nothing else, no background. That keeps games
between friends purely about play. The Charter Office hides Form I's background
section when friends are seated.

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
