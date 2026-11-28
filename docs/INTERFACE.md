# INTERFACE: the frame, the three modes and the documents

> The canonical screen model for Lien & Ledger. `GAME_UX.md` decides how the game
> *behaves and feels*; this file decides *what lives where*. The working prototype is
> `docs/desk-ux.html`. Visual language comes from `docs/art-direction.html`.

## 1. The model in one paragraph
The game is a **stage**: a fixed 1920 × 1080 composition, scaled uniformly to the
window and letterboxed in walnut. A **persistent frame** (top bar, left rail, binder
shelf, bottom bar) never moves. Inside it, one **world viewport** switches between three
**modes**: CITY (the living map), OFFICE (your desk and its paper) and TERMINAL (the
phosphor quotation machine). **Documents** (binders, deeds, letters, forms) open *over*
the current mode and never replace it. Nothing ever scrolls the page; long content
scrolls inside its own panel.

## 2. The frame (1080p layout)
```
┌ TOP BAR 72 ───────────────────────────────────────────────────────────────────────┐
│ identity plate · rating badge · net worth │ CITY · OFFICE · TERMINAL │ barometer · date · sound │
├ LEFT RAIL 340 ─┬──────────────── WORLD VIEWPORT ──────────────────┬ SPINES 96 ─────┤
│ IN-TRAY        │  CITY:     the map, lens bar, zoom, mini-map      │ Docket  (D)    │
│ (≤ 5 cards)    │  OFFICE:   the illustrated desk                   │ The Books      │
│                │  TERMINAL: the CRT in its bezel                   │ Holdings       │
│ INDICATOR      │  documents open over all three                    │ The Bourse     │
│ BOARD          │  landing cards slide onto the map                 │ Loans & Credit │
│ (gauges)       │  the city window (PiP) while rivals roll          │ Contracts …    │
├ BOTTOM BAR 132 ┴───────────────────────────────────────────────────┴────────────────┤
│ TURN TICKET (phase punches) │ CONTEXT PROMPT │ STAMP DRAWER │ PRIMARY ACTION (lever + dice cup) │
└────────────────────────────────────────────────────────────────────────────────────┘
```
| Region | Contents | Notes |
|---|---|---|
| Identity plate | seat ink, name, rating badge (score beneath, ▼ WATCH within 3 points of a downgrade), net worth (liquidation basis) | rating changes slam a stamp onto the badge |
| Mode tabs | brass tabs CITY · OFFICE · TERMINAL | keys 1 / 2 / 3 |
| Right of top bar | the Exchequer's barometer (cycle phase + base rate), the date `Q3 · Year 1 · Turn 2/4`, sound toggle | the date opens the Quarter Clock |
| In-tray | the five newest index cards: offers, notices, summons, statements, landing results, rating actions | coloured tab = kind; red NEW stamp until read; click opens the letter as a document |
| Indicator board | cash (odometer), this quarter's expected cash-flow, margin ratio vs the 30% call line, credit score vs the next grade's floor, reputation, scandal | phosphor; red/amber when it needs you; each gauge opens its binder |
| Binder spines | eleven cloth spines with brass clasps; expand on hover to show the full title | the open binder is pulled out of the shelf |
| Turn ticket | Morning Post → Desk → Roll → Resolve → Close of Business | the current phase is punched; past phases struck through |
| Context prompt | one plain sentence: what is happening and what's expected | AI-speed buttons (1× 2× 4× Skip) appear while rivals roll |
| Stamp drawer | APPROVE · REJECT · PAY · DEFER · SIGN | slides up only when the open paper needs a decision; usable stamps glow |
| Primary action | a brass lever with the one obvious next step, beside the leather dice cup | see §5 |

## 3. Materials (one rule per material)
- **Wood** is the frame. Never interactive.
- **Paper** is information. Clicking paper selects or opens it.
- **Brass** is the only thing you press: buttons, tabs, lever, clasps, lens toggles.
- **Ink stamps** are decisions. Every irreversible act lands as a stamp impression.
- **Phosphor** is live data: the gauges and the Terminal.
- **Colour:** red = owed / danger, green = money in, carbon blue = signatures,
  brass = pressable, player inks = ownership only.

## 4. The three modes
### 4.1 CITY (default while you roll)
- The engraved survey of Porthaven, alive: boats, the lighthouse beam, a tram on the
  ring, foundry smoke, every token. (The production view is the isometric city in
  `porthaven-map.html`; the prototype uses the plat as a stand-in.)
- Drag to pan, wheel to zoom, mini-map bottom-right, `+ − ME ALL` controls. Zooming in
  past ~2× reveals the street view (buildings per level, scaffolding, owner flags).
- **Lens bar** (data overlays): Ownership · Land value · Rent at risk · Development ·
  Utilities · Crime & blight · Council wards. Each lens has a paper legend.
- Hovering a square shows a paper tag (holder, level, rent to you, your odds); clicking
  opens its deed as a document.
- **Dice** are thrown from the cup onto the map; the token hops square by square;
  the landing card slides onto the map.
- Opening any binder in CITY lays the document over the right of the map; the map dims
  but keeps animating.

### 4.2 OFFICE
- With no document open: the illustrated top-down desk. Every object is a door:

| Object | Opens |
|---|---|
| Wall map | CITY mode |
| Desk calendar | Quarter Clock |
| Ledger | The Books (forecast) |
| Banknotes (band shows today's cash) | The Books (net worth) |
| Clipboard on the blotter | The Docket |
| Deed box | Holdings |
| Filing drawer | Atlas |
| Ticker under its dome | The Bourse |
| CRT | TERMINAL mode |
| Telephone | Rivals → telephone memorandum |
| Matchbook | Loans & Credit → the Harbourmaster |
| Inkwell | Loans & Credit → Merchant Bank application |
| Typewriter | Contracts (the Notary) |
| Gavel | Council |
| In-tray | the first unread letter |
| Dice cup | Roll |

- With a document open: the document fills the viewport as a large paper sheet with
  tabbed sub-sections along its top edge.

### 4.3 TERMINAL: Bourse Quotation Service, Model 7
A beige bakelite bezel with brand plate, knobs and carrier LED; a curved green-phosphor
screen with scanlines and glow. Keyboard-first.
- **Command line** (mnemonics): `PTC <EQUITY> DES`, `PTC GP`, `MKT`, `WEI`, `CRV`,
  `PORT`, `CRED`, `CAL`, `NEWS`, `RIVL`, `CNCL`, `HELP`, `BUY 10 PTC`, `SELL 5 FSI`.
- **Amber hard keys:** F1 MKT · F2 SEC · F3 CRV · F4 PORT · F5 NEWS · F6 RIVL ·
  F7 CNCL · F8 HELP. ↑ ↓ select a security, ⏎ loads it, Esc leaves.
- **Tiles:** the function pane (large, left) + market monitor, order ticket and Gazette
  wire (right).
  - **MKT:** last, change, % change, volume, bid/ask bar and sparkline for the 8 stocks.
  - **SEC:** price chart with axes, fair-value line and a hover crosshair; P/E, EPS 4Q,
    dividend, float, holders ≥ 10%; a political-risk meter for utilities (pending
    motions × pass odds).
  - **CRV:** city, A and B curves over 1–16 quarters, with the base rate and the cycle.
  - **PORT / CRED:** positions and P&L, margin ratio vs the call line, the quarter's
    cash-flow, the credit score breakdown with the downgrade threshold.
  - **NEWS / RIVL / CNCL / CAL:** the wire by turn, rival dossiers, the agenda with
    pass odds and tickers affected, the obligations calendar.
  - **Order ticket:** the same jobber maths as the Bourse order slip (§8.5).

## 5. The single primary action
The lever always names the one obvious next step, and it glows. Space presses it.

| State | Lever | Context prompt (example) |
|---|---|---|
| Morning post / desk | **ROLL** (hold Space to shake longer) | "Your desk is open. Do anything you like, then roll." |
| Dice out, token moving | … (inactive) | "The dice are out." |
| Unowned deed | **BUY ƒ280** · ⌫ declines to auction | "Lyceum Crescent is for sale at ƒ280…" |
| Auction | **BID +ƒ10** | "Auction for Lyceum Crescent…" |
| Rent you can pay | **PAY ƒ21** | "You owe ƒ21 rent to Mr. 'Lucky' Corran." |
| Rent you can't pay / shortfall | **RAISE ƒ449** (red), then **PAY ƒ1,575** | "You owe ƒ1,575 … Raise ƒ449, then pay." |
| Card (Gazette, memo…) | **FILE IT** | the headline |
| Close of business | **END TURN** (or **ROLL AGAIN** on doubles) | "The square is settled…" |
| Rivals rolling | **WAIT** (inactive) | "Mrs. Vell is rolling. Your desk stays open…" |
| After turn 4 | **READ THE GAZETTE** | "Close the quarter…" |

## 6. Binders (right shelf) and their documents
| Spine | Tabs | Purpose |
|---|---|---|
| **The Docket** (D) | one clipboard | everything you can do *now* (§7) |
| **The Books** | Cash-flow Forecast · Net Worth · Credit Rating | the money screens (§6.1) |
| **Holdings** | My Deeds · Work Order | deeds by ward: level ladder, rent now (× LVI), assessed value, land tax, mortgage; BUILD / MORTGAGE / REDEEM / SELL as a work order with before/after rent, cash and score |
| **The Bourse** | Quotations · Order Slip · Bond Board | quotes with sparklines, company card, the order slip with the exact impact/fill working, bonds priced off the expected-rate curve |
| **Loans & Credit** | Facilities · Apply · Margin · The Harbourmaster · Issue Bonds | statements on green-bar paper, MBP capacity (§5.4), the loan application with a live §5.2 schedule, margin with call price, the matchbook in red ink, the bond prospectus |
| **Contracts** | Typewriter · Register | plain English → typed instrument + the engine's JSON + counsel's pencil; registered instruments and rivals' Gazette notices |
| **Council** | Agenda · Councillors · Table a Motion | motions with pass odds, your stance, lobbying register, filing |
| **Court** | Cases · File a Suit | docket, counsel tiers, writ form (greyed with the reason when there's nothing to sue on) |
| **Rivals** | one file per rival · Telephone | public dossier; the telephone memorandum (give / want / cash, their likely answer) |
| **Atlas** | register | all 40 squares: holder, level, rent now, your odds, expected cost; a row shows it on the map |
| **Quarter Clock** | calendar | turns of the quarter with events, the close-of-quarter column, instalments ahead, the quarter-end procedure |

Letters from the in-tray and deeds clicked on the map open in the same document host.

### 6.1 The Books: how the finances meet the board
- **Cash-flow forecast (the key screen).** Two kinds of money, side by side:
  *certain* obligations (instalment split into interest and principal, mortgage
  interest, land tax, upkeep, the Harbourmaster) with due dates, against *expected*
  income (each rent × the exact odds that rivals land there, dividends, royalties, the
  stipend × the odds you pass the Customs House). A chart runs cash from now to the close
  of this and next quarter, with a dashed red line for "after one landing on the worst
  square" and a red shortfall band below ƒ0. The **rents at risk** table lists every
  rival square by your landing odds and expected cost, and flags any rent larger than
  the cash left after the bank is paid. This is what makes debt risk legible:
  instalments are certain, rents are lumpy.
- **Net worth** on the liquidation basis (§11): assets (cash, deeds at assessed value,
  shares at P_ref with impact and spread) against liabilities in red; off-books
  Harbourmaster debt shown separately.
- **Credit rating:** an engraved gauge, the five score components with bars, outlook,
  "what this grade gives you" vs "what the next downgrade shuts" (§6.3), what-ifs
  (repay, miss a payment, pay the worst rent, lose reputation, borrow off-book), and
  the full grade table.

## 7. The Docket: grouping rules
- Six groups, always in this order: **Property · Money · Market · Politics · Law · Turn.**
- One line per action: **name · cost (red) or proceeds (green) · effect in one line.**
- **Every action that exists is listed**, available or not. Unavailable actions are struck
  through and the effect column becomes the reason, in red pencil, e.g. "Requires BB,
  you are B", "Even building: Chandler's Lane must reach Terrace first", "Capacity used
  up: 40% × ƒ198 of unpledged deeds = ƒ79, and you already owe ƒ1,000".
- Reasons are computed from the same rules the engine enforces (one function per gate).
- Clicking any line opens the form that performs it, pre-filled; a struck line also
  explains itself in a slip. The spine shows a count of open actions.

## 8. Turn flow
```
MORNING POST ─▶ DESK ─(ROLL)─▶ ROLL ─▶ RESOLVE ─(stamp)─▶ CLOSE OF BUSINESS ─(END TURN)─▶ rivals ─▶ next turn
     │            │                       │                                   │
  in-tray      free actions          landing card                       contract triggers,
  arrives      (undo with ⌘Z)        or shortfall notice                shortfall check
```
- Rolling always moves to CITY. The cup shakes (hold Space to shake longer), two ivory
  dice tumble across the map, bounce and settle on the result, a typed slip
  `ROLL: 4 + 3 = 7` is stamped (DOUBLES gets a double-ruled stamp), then the token
  hops and the card slides in.
- Doubles: END TURN becomes ROLL AGAIN.
- After turn 4: READ THE GAZETTE closes the quarter (instalments, interest, land tax,
  dividends, the Council sits, ratings recalculated) and prints the quarterly edition.

## 9. The shortfall
1. A rent you can't pay slams onto the screen (shake scaled to the amount); the
   invoice is stamped INSUFFICIENT FUNDS and the **Notice of Shortfall** opens. It is
   the only modal that cannot be dismissed.
2. The notice shows rent due, creditor, cash assembled, the gap, and a meter.
3. **Raise it now** (same-turn money), ranked: options that cover the gap first, then by
   cost per ƒ100. Each shows the amount, its cost, its consequences and **the grade
   you'll hold once the rent is paid**:
   - margin loan against shares (call price shown)
   - a deferral contract offered to the creditor (pay part now, the rest + 5% next
     quarter, secured on shares in escrow; she must accept)
   - sell shares on the Bourse (quantity field, minimum to cover, impact and lost
     dividend)
   - mortgage each unmortgaged deed (lost rent, broken charters)
   - the Harbourmaster (red ink: 25%/quarter compounding, off your credit file)
4. **Buy time:** the Merchant Bank loan (greyed with the capacity reason; underwriting
   takes a turn), and **Declare a shortfall** (pay what you hold, arrears + a missed-
   payment mark, Grace phase next desk phase, then the Receiver).
5. Once the meter reaches the due line, the lever and the drawer's PAY stamp light;
   stamping PAY settles, files a receipt, and re-rates you on the spot if assets fell
   10% or more (with a rating-action letter in the in-tray).

## 10. Input grammar
| Input | Meaning |
|---|---|
| Left click | press brass / select paper |
| Right click, Esc | close the top document (never a pending decision) |
| Space | the primary action (hold to shake the dice) |
| ⏎ / ⌫ | APPROVE-PAY-SIGN / REJECT-DEFER from the stamp drawer |
| 1 / 2 / 3 (T) | City / Office / Terminal |
| D / B | the Docket / the last binder |
| Tab | cycle the in-tray cards |
| Alt (hold) | show the working of the number under the pointer |
| ⌘Z | undo the last desk action (before you roll) |
| Drag / wheel | pan / zoom the map |
| F1–F8 | Terminal hard keys |

## 11. Multiplayer: the simultaneous desk phase
- Only the active seat rolls. **The Bourse and the Notary's desk stay open to every seat**
  (GAME_DESIGN §3.7): while Mrs. Vell rolls you can trade shares and bonds and propose,
  sign or decline contracts. Everything else is greyed "Only on your turn" in the Docket.
- If you're in OFFICE or TERMINAL, a framed **city window** (picture-in-picture) appears
  bottom-left showing the live map and the moving token, captioned with whose turn it is.
  In CITY you simply watch the token move.
- The ticket shows the other seat's name; the lever reads WAIT; the context prompt says
  who is rolling; AI turns have a speed control (1×, 2×, 4×, Skip).
- Orders placed during another seat's turn fill at once, in the order the table receives
  them (GAME_DESIGN §3.7). Anything that needs a counterparty (telephone deals,
  deferrals) arrives as a card in their in-tray.

## 12. Juice (summary of GAME_UX §5 as built)
Banknotes fly between the source and the cash gauge, which rolls like an odometer;
`+ƒ` / `−ƒ` numbers float up; big rents shake the screen; stamps thunk with ink
texture and random tilt; a bought deed flies into the Holdings spine; rating changes
slam onto the badge; the ticket punches each phase. Sounds are synthesised placeholders
(stamp, paper, bell, dice, coins, typewriter) that start after the first click, with a
toggle. Reduced motion swaps motion for fades and keeps sounds and numbers.
