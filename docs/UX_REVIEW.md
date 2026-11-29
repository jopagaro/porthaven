# UX review: a first-time family at the table

A read-only review of the 3-person Wi-Fi beta, played again through the real client. No source file was
changed. The screenshots are under `docs/previews/ux-*.png`, each 1600 px wide.

## How this was played

| Run | Build | Table | What happened |
|---|---|---|---|
| **The family's save** (`MPVC-q3-t46.json`, copied) | The exact build the family used: the app bundle's `lien-server` sidecar (03:23, engine 9f12fb1) and its `www/` client (16:47) | JP, Thomas and Mary joined `/join/<CODE>` and took their chairs; Councillor Brask (AI) held chair IV | Played on from Q3, turn 46, through the Q3, Q4, Q5 and Q6 quarter ends to Q7 |
| **A fresh family game** | HEAD (c38a3ba), snapshot built into the scratchpad | Ada hosted through title, Charter Office and lobby; Ben and Cora joined by the link; 1 AI rival (The Hollis Trust, Broker) | Q1 to Q2, with one auction, deals, loans, a Harbour Fire and the Airship Mast bill |
| **The join flow on its own** | HEAD | A lobby room opened over the socket; one window joined by the link | Join form, empty name, ringing, taking a chair |

Each person was one off-screen, muted `playwk` window driven by `bot.js`, on ports 4300 to 4305. A recorder in every
window logged each prompt line, card, slip, hang tag and event batch. A remote-control hook paused the bot for about
9 seconds whenever a new card or quarter screen appeared, so the screenshots show what a player would see. All
processes were stopped at the end.

The machine was heavily loaded during the runs (load average about 37, with other agents' WebKit windows). That
roughly matches the "lag" the family felt, and it exposed timing bugs that a fast machine hides.

**Evidence in the family's save.** Every auction timed out on people: in AU1, Thomas and Mary were passed by the
server clock. In AU2, Thomas was passed, and so was Mary after she had bid twice. Emma bought 5 FSI shares five times
in a single turn (turn 40). JP made eight ƒ50 donations and lobbies in two turns, three of them to the same
councillor. These look like presses repeated because nothing visibly happened. Brask tabled an *Investigation of JP*
on turn 4 of the very first quarter.

---

## The top 15, ranked by harm to a family game

### 1. What the others did disappears: the prompt is the only record, and it is wiped every half-second

![](previews/ux-01-rival-turn-blank-prompt.png)
`docs/previews/ux-01-rival-turn-blank-prompt.png` (also `ux-02-rival-card-no-text.png`)

**What the player sees.** On another player's turn, the plate beside the key shows one line at a time: "Ben rolls 2
and 2." "Ben lands on Assessor's Office." "Ben is playing…" Each line replaces the last within about 0.5 to 0.7
seconds (`rivalSay` in `screens/board/index.ts`). Between lines the plate is often blank, as in the screenshot:
Ada's turn, the Hollis Trust has just drawn a card that tabled a council motion, and Ben's screen shows an empty
plate and *Waiting*. When the queue catches up (lag, or Space), the lines are skipped altogether: the log shows
"…lands on Lime Kiln Road / is playing / buys Lime Kiln Road / Your turn" all at the same timestamp.

**Why it confuses.** "Who paid whom, and why?" has no answer anywhere on the board. Nobody can look back, the pace
of the lines cannot be read by a family, and a laggy laptop shows nothing at all. The Bourse wire ("Cora bought 5 PGZ")
exists only inside the Terminal.

**Fix (facts only, in place).** Add a **Day Book**: a ruled ledger strip under the prompt plate that keeps the last
8 to 10 lines of the round, in the bureaucratic register, each with a time stamp:
"Q2 R1 · Ben — 2 and 2 → Assessor's Office · paid ƒ150 flat tax." "Q2 R1 · Cora — bought 5 PGZ at ƒ37.86."
"Q2 R1 · The Hollis Trust — Gazette: *Airship Mast Proposed*; the bill is on the Council's next agenda."
Clicking a line frames that square or opens that motion where it is. Off-turn trades and deals go in it too. The
prompt stays as it is; the Day Book is the memory.

### 2. Cards drawn by others are never shown, even when they hit you

![](previews/ux-03-gazette-infirmary-news.png)
`docs/previews/ux-03-gazette-infirmary-news.png`, `docs/previews/ux-02-rival-card-no-text.png`

**What the player sees.** "Cora lands on Gazette." Nothing more. The card was *Harbour Fire at Pier 7*: the Docks
and the Canal burned, and **Ada was sent to St. Brigid's Infirmary**. Ada's screen never said so. On her next turn
the prompt read "End your turn when you're ready" with no Roll and no reason. She found out at the close of the
quarter, from the Gazette: "Ada is taken to St. Brigid's Infirmary." In the two runs, players landed on a Gazette or
Memo square 26 times with no words.

**Why it confuses.** The moments card only turns over for your own draw (`seat === me()` in
`screens/moments/index.ts`). The event itself is not redacted: every window receives `events/cardDrawn` with its title
and text. The family sees money, buildings and turns change with no cause.

**Fix.** Show every drawn card to everyone as a smaller, face-up "copy for the file" that does not hold the queue,
with its title and text, and a Day Book line: "Gazette No. 1 · Harbour Fire at Pier 7 — The Docks and the Canal burn;
Ada is taken to St. Brigid's Infirmary." The player it touches gets the full card with a *What happened to you* box
("You are in St. Brigid's Infirmary until the close of your next turn: no roll."). On the skipped turn, the prompt
says "St. Brigid's Infirmary: no roll this turn." in place of a bare End Turn.

### 3. Landing on the Court of Chancery: an audit, jury duty or a summons happens in silence

![](previews/ux-04-court-audit-silent.png)
`docs/previews/ux-04-court-audit-silent.png`

**What the player sees.** Thomas rolled double sixes onto the Court of Chancery. The engine rolled its die and put
him under **audit** for the quarter (`events/conditionAdded kind:"audited", source:"court of chancery"`). His screen
said "You land on Court of Chancery." and then "Doubles. Roll again." Nothing else.

**Why it confuses.** The client has no handler at all for `contracts/courtSquare` (`grep` finds none). Jury duty
(skip your next desk and collect ƒ50) would put money in silently and then grey the desk. A summons would let a rival
file against you for free, with no warning. This is the "investigated with no explanation" the family reported.

**Fix.** A Court card, like the Memo card, read straight from the event's `roll`, `outcome` and `detail`:
"COURT OF CHANCERY · Die: 2 · **Audit** — the Assessor audits your books this quarter (Almanac IX: Landing on the
Court)." Others get a Day Book line: "Thomas — Court of Chancery: audit." Jury duty adds "+ƒ50 jury pay; your
next desk is closed."

### 4. A council motion against you: no letter, no line, no card

![](previews/ux-05-motion-against-you-silent.png)
`docs/previews/ux-05-motion-against-you-silent.png`, `docs/previews/ux-06-gazette-investigation.png`

**What the player sees.** Councillor Brask tabled *Investigation of Mary* (`politics/motionTabled`, target s2).
Mary's screen showed "Councillor Brask rolls 2 and 5." Her Post had no letter: `server/src/post.ts` writes none for
motions. She first heard of it in the quarter-end Gazette: "Investigation of Mary — Defeated 3–10 — Tabled by
Councillor Brask." In the family's own game the same thing happened to JP on turn 4. He found it only by opening Book
V, and changed his stance twice (actions 26 and 27).

**Why it confuses.** You can be investigated, and audited if the motion carries, without being told it was tabled.
You could have argued, lobbied or declared a stance, but you never knew.

**Fix.** A letter ("Summons to the Council: Investigation of you, tabled by Councillor Brask; to be voted at the
close of Q4"), a red Day Book line, and a small card that opens in place over the board with the motion's own
**Oppose · Neutral · Support** stance keys, pre-filled with "Oppose", and the filing facts. No advice on how it will go.

### 5. "Whose turn is it?" has no steady answer

![](previews/ux-23-first-turn.png)
`docs/previews/ux-23-first-turn.png`, `docs/previews/ux-19-app-build-waiting-no-name.png`, `docs/previews/ux-01-rival-turn-blank-prompt.png`

**What the player sees.** At the first turn the prompt is empty and the key says *Waiting*. In the family's build
(`ux-19`) the key says only *Waiting* and never names anyone. HEAD adds a small "Ada's turn" under it, but every
rival line clears it (`rivalSay` passes `sub: ""`), so it is gone most of the time (`ux-08`, `ux-15`). The only steady
marker is a 10-pixel ▸ beside a rival's chip. All three human portraits are the same top hat. The tokens are a few
pixels tall at the default zoom. On top of that, other people's off-turn trades and deals call `setActive` and
`waitingKey` with the trader's seat (`ctx.bus.on("batch")` in `board/index.ts`). In the run, Mary's prompt flipped
"Your turn. Roll the dice." → "Thomas is playing…" → "Your turn…" three times in one turn, and JP's did the same when
Thomas bought one share.

**Fix.** Make the turn a fact that only `core/turnStarted` changes. Put a turn banner on the date plate: "Q2 · Round
1 of 4 — **Ada's turn**". Light the active chip, in the player's ink, with the same name on it, and keep it lit until
the next `turnStarted`. Give each person's portrait and token their seat ink. Off-turn actions go to the Day Book and
never touch the banner, the chip or the key.

### 6. The auction clock beats families: 10 seconds, started before the card arrives, results told to one person

![](previews/ux-07-auction-clock.png)
`docs/previews/ux-07-auction-clock.png`

**What the player sees.** The Auction Room card with a ring clock. By the time Ada's card had drawn, it read
**4 sec**: "At 0:00 a pass is entered for you, Ben and Cora." In the family's save, the clock passed Thomas and Mary in
both auctions. When it passed Cora, her card stayed up for about 3 more seconds; she pressed *Drop out* four times,
and each press was refused: `PROPERTY_NO_AUCTION No English auction AU1`. Only the active player's prompt said
"The Hollis Trust wins Scholar's Gate at auction for ƒ130." Ada and Cora were never told who won.

**Why it confuses.** The opening ("Ben declined at ƒ260; bidding opens at ƒ130") is not stated. Ten seconds counts
from the server's clock, not from when the card reaches a slow laptop. Then the result vanishes.

**Fix.** Start the room clock when every bidder's window has shown the card (the client acknowledges it), or give
rooms with people a 20-second floor. Head the card with the cause: "Ben declined Scholar's Gate at ƒ260. Bidding opens
at ƒ130." When the clock passes you, close your card with a stamped "Passed at 0:00" instead of leaving live keys.
Everyone gets the result line in the Day Book: "Scholar's Gate → The Hollis Trust at ƒ130 (Ada, Ben, Cora passed)."

### 7. Cash is charged with no reason: taxes, fees, interest and fines move the plate silently

![](previews/ux-10-rent-invoice.png)
`docs/previews/ux-10-rent-invoice.png`

**What the player sees.** Only rent and the stipend have words. Every other ledger posting (land tax, interest,
filing fees, lobbying, jury pay, dividends, audit fines, loan payments) only turns the odometer
(`A.on("core/journal")` adjusts cash with no text). Even the rent invoice that does appear says "Printed rent, Lot
ƒ10 · **Charged ƒ13**" with nothing between the two lines (Thomas's said ƒ37 → ƒ54).

**Why it confuses.** "Why did I just lose ƒ50?" is the question families ask most, and the screen never answers it.
The ƒ10 → ƒ13 gap reads like a bug.

**Fix.** A paper slip for each posting to or from you, worded from the engine's journal `reason`:
"−ƒ50 · Filing fee, motion No. 6 (City Hall)." "−ƒ53.55 · Loan statement, MBP term loan." "+ƒ50 · Jury pay." At the
quarter end, a one-page **Statement of Account** before the Gazette lists every line of the close. On the invoice,
itemise the engine's factors between the printed and the charged rent: "Land value (Old Market 1.03) ×1.03 · Crime
×… · Charged ƒ13."

### 8. The cash plate shows ƒ0,000.00

![](previews/ux-08-cash-plate-zeros.png)
`docs/previews/ux-08-cash-plate-zeros.png`, `docs/previews/ux-09-cash-plate-zeros-2.png`

**What the player sees.** "YOU · CORA **ƒ0,000.00**" in the middle of normal play (her cash was ƒ1,061.05), and the
same for Ben (ƒ1,509.36). Elsewhere the reels sit half-turned: "ƒ95 0.43", "ƒ1,25 0.84", "ƒ8¹4.97".

**Why.** `setOdo` in `city.js` (line 1344): when the shape of the amount changes (ƒ2,000 → ƒ1,509.36, or crossing
ƒ1,000), it redraws every digit as **0** and relies on two `requestAnimationFrame`s to roll to the value. On a busy or
backgrounded tab, or right after the board's new pause-when-hidden rendering, those frames come late, and the player
reads ƒ0. This is very likely the "ƒ0 / 00" the family saw.

**Fix.** Draw the real value at once and animate from the old one, never through zeros. Keep one format (always
cents, or never). If an animation frame is missed, the plate still shows the true figure.

### 9. The Post badge counts every deed you were offered; the letters that matter never arrive

![](previews/ux-10-rent-invoice.png)
(the Post badge reads **16** in `ux-10`; **15** in `ux-04`)

**What the player sees.** A red badge climbing 4 → 9 → 13 → 16. Inside: "Buy or decline the deed" ×10, "An auction
is open" ×2, all unread and all long answered. `post.ts` writes a decision letter for every `core/pendingAdded`, and
answering the card does not mark it read. After a load, every past decision is filed again as unread. Meanwhile no
letter is written for a motion against you, a Court landing, an audit, a fine or the Infirmary.

**Why it confuses.** The Almanac says the Post "glows only when something needs you." It always glows, so the family
learns to ignore it.

**Fix.** Do not file a letter for a decision answered on its card (or mark it read when the decision resolves).
Do file letters for motions naming you, court outcomes, audits, fines and conditions.

### 10. Off-turn and Book actions give no confirmation, so people press again

![](previews/ux-11-bourse-terminal.png)
`docs/previews/ux-11-bourse-terminal.png`

**What the player sees.** The Bourse door opens a green-screen "B·Q·S MODEL 7 · Type a function or a ticker, then
GO" with F1–F8 keys (WEI, DES, GP, BOND, PORT, NEWS, RIVL, ORD). After GO the fill shows only on the ticket. Off
your turn the screen dims and lightens again. In the family's save: 5 FSI bought five times in one turn, and repeated
donations to the same councillor.

**Why it confuses.** It is a 1980s terminal, outside the 1930s look, and its codes mean nothing to a family. With lag,
a press that shows no stamp gets pressed again.

**Fix.** Make the Bourse door open the Book III order slip, which is 1930s paper, or restyle the Terminal as a
broker's ticker and chalkboard with plain labels ("Buy", "Sell", "Your shares"). After every order, donation or
lobby, stamp a receipt in place ("BOUGHT · 5 FSI at ƒ43.80 · ƒ219.00 + ƒ2.19 commission") and grey the key until the
receipt is down.

### 11. The action key goes blank, says "Moving" when nothing moves, or vanishes

![](previews/ux-15-blank-key-and-prompt.png)
`docs/previews/ux-15-blank-key-and-prompt.png`, `docs/previews/ux-16-memo-card.png`, `docs/previews/ux-20-hud-hidden-while-zoomed.png`

**What the player sees.** On Ada's own turn, after the loan sheet closed, the key plate had no label at all and the
prompt was empty (also Ben, `Ben_006`). With a card up, the key reads **MOVING · TOKEN WALKING** although the token has
stopped (the memo in `ux-16`, the invoice in `ux-10`). While the camera follows your own walk, the key and prompt
disappear (`ux-20`).

**Why it confuses.** "What can I do now?" The key is the one obvious next step (Almanac I), and here it says nothing,
or something false.

**Fix.** The key always carries a label from the view: with a card up, "Answer the card" (greyed, pointing at it);
while a sheet is filing, "Filing…"; never an empty plate. Keep the key and prompt on screen while the camera follows.

### 12. "You land on Debtors' Gaol." Am I in prison?

`docs/previews/ux-17-buy-deed.png` (the same prompt plate)

**What the player sees.** "You land on Debtors' Gaol." (seven times in the runs), with no "just visiting". The same
plain line is used for the Court of Chancery, the Assessor's Office (where a flat ƒ150 was charged) and the card squares.

**Fix.** Name what the square did, as a fact: "Debtors' Gaol: visiting." "Assessor's Office: you chose the flat
charge, −ƒ150." "Gazette: *Harbour Fire at Pier 7* (card below)." "Court of Chancery: die 2, audit."

### 13. Joining: "You are in the room" before you have a chair

![](previews/ux-13-join-in-room-not-seated.png)
`docs/previews/ux-13-join-in-room-not-seated.png`, `docs/previews/ux-14-join-form.png`, `docs/previews/ux-25-join-seated.png`

**What the player sees.** After *Ring the table*, the headline is **You are in the room**, the table's count leaves
you out ("Chairs 2 (1 in person)"), and the only way in is a small *Take a chair* on the dashed "Open chair" row at the
right. The line at the bottom says "Take an open chair." When a saved game is carried on, the AI plays every absent
person's chair until they sit down: in the replay it played about 12 actions for JP, Thomas and Mary.

**Why it confuses.** A guest reads "You are in the room", sits back and waits for a game that will not deal them in.

**Fix.** Headline "The table answers. Take a chair." Make the open chair the primary brass key, pre-filled with your
name. After a load, hold the absent people's chairs ("Waiting for Thomas to sit down") until the host presses Begin,
instead of letting the AI play their turns.

### 14. The loan sheet offers two unexplained amounts

![](previews/ux-12-loan-sheet.png)
`docs/previews/ux-12-loan-sheet.png`

**What the player sees.** "A term loan · Amount: **ƒ310 · ƒ150** · Term 4/8/12 qtrs · Hold to sign ƒ310." Why ƒ310?
Why not ƒ500? Nothing says. The terms preview is good ("4 payments of ƒ80.67 at 6.50% p.a. fixed").

**Fix.** State the ceiling as a fact from the engine: "The Merchant Bank lends up to ƒ310 to a BBB magnate with
nothing pledged; pledge a deed to borrow more (Almanac VI)." Allow a typed amount up to it.

### 15. Disaster and memo cards say "it strikes", then "Nothing in your accounts moved"

![](previews/ux-16-memo-card.png)
`docs/previews/ux-16-memo-card.png`

**What the player sees.** Cora's Gazette card: "HARBOUR FIRE AT PIER 7 · The Harbour Fire disaster strikes
immediately. · WHAT HAPPENED TO YOU: Nothing in your accounts moved." It never says the Docks and the Canal burned or
that Ada went to the Infirmary. Thomas's *Housing Subsidy* says "Collect ƒ25 per Terrace and Tenement", then
"Nothing in your accounts moved", without saying that he holds none.

**Fix.** `factsAfter` should list what the card did to the city and to every seat, not only your cash: "The Docks
and the Canal District burn: 3 buildings damaged (list)." "Ada is taken to St. Brigid's Infirmary." "You hold 0
Terraces or Tenements: ƒ0."

---

## Moments checked, and how each read

| Moment | Screenshot | Verdict |
|---|---|---|
| Joining | `ux-14`, `ux-13`, `ux-25`, `ux-24` | Form clear; "You are in the room" before seating (#13) |
| The first roll | `ux-23` | Empty prompt, key says only *Waiting* (#5) |
| Buying | `ux-17` | Good: price, holdings, "Cash ƒ2,000 → ƒ1,850", Buy / Auction |
| An auction | `ux-07` | Clock too short, cause and result missing (#6) |
| Paying rent | `ux-10` | Invoice good, but printed → charged gap unexplained (#7) |
| A card | `ux-16`, `ux-02` | Own cards shown; others' cards never (#2, #15) |
| The Court square | `ux-04` | Silent (#3) |
| An audit | `ux-04` | Silent (#3) |
| A council motion against you | `ux-05`, `ux-06` | Silent until the Gazette (#4) |
| The quarter end | `ux-06`, `ux-03` | The Gazette is clear and handsome, but it is where people first learn what happened to them (#2, #4) |
| Borrowing | `ux-12` | Clear terms, unexplained amounts (#14) |
| A deal | `ux-18` | Clear: terms, fee, lapse date, Counter / Sign / Decline / Later |
| Running low on money | `ux-26` | No sign at ƒ35 or ƒ12; the rescue sheet only below zero (G12) |
| The council sitting | `ux-27` | Handsome, but the tallies read 0 · 0 (G15) |
| Whose turn it is | `ux-01`, `ux-19`, `ux-23` | Weak and unstable (#5) |
| What rivals did | `ux-01`, `ux-02` | Nowhere to look (#1) |

---

## Outright glitches, with repro steps

| # | Glitch | Repro | Seen in |
|---|---|---|---|
| G1 | **Cash plate shows ƒ0,000.00** (or half-turned reels "ƒ95 0.43") | Any change that alters the amount's shape (ƒ2,000 → ƒ1,509.36; across ƒ1,000) while the tab is busy or hidden. `setOdo` writes all zeros and waits two animation frames. | `ux-08`, `ux-09` (Cora, Ben) |
| G2 | **Post badge counts answered decisions**; after a load every past decision is refiled as unread | Land on 3 unowned deeds and buy each: the badge reads 3. Load any save: the Post fills with "Buy or decline the deed" letters dated the load quarter. | `ux-10` (16), Mary's and JP's Post after the load |
| G3 | **Stale auction card after the clock passes you**; presses refused with `No English auction AU1` | Open an English auction and let 10 s run out on one window. Its card stays up about 3 s with live keys; *Drop out* is refused, showing the raw id. | Cora, fresh run, AU1 |
| G4 | **Off-turn action flips the turn display** ("Thomas is playing…" on your turn) | On JP's turn, Thomas buys one share from the Terminal. JP's prompt shows "Thomas is playing…", then "Your turn…" (`setActive` and `waitingKey` from `ctx.bus.on("batch")`). | JP log 1030.2; Mary log 853–860 (three flips) |
| G5 | **Key reads "Moving · Token walking" with a card up** and the token stopped | Land on a card square or an owned street; while the memo or invoice is up, read the key. | `ux-16`, `ux-10` |
| G6 | **Blank key plate and blank prompt on your own turn** | Open Book II, borrow through the hold-to-sign sheet, close the Book: the key plate has no label until the next view. | `ux-15` (Ada), `Ben_006_sheet_deal-ada` |
| G7 | **The "Ada's turn" sub-label is cleared by every rival line** | Watch a rival's turn: the sub appears at `turnStarted`, then `rivalSay` sets `sub: ""`. | `ux-08` vs `ux-01` |
| G8 | **Saves from the family's build do not load on HEAD**: "the replayed game does not match the save's hash" | `lien-server --load MPVC-q3-t46.json` from HEAD (engine c38a3ba) refuses; the app's own 03:23 sidecar loads it. The family cannot carry on their game after an update. | First load attempt |
| G9 | **AI plays absent people's chairs right after a load** | `--load` a save, then join one person at a time: the versions run 183 → 195 before the third person sits; the AI has rolled and bought for them. | Loaded run, start |
| G10 | **Hang tag left on the board after signing**, with mismatched quotes (”Sale of …”) | Sign a deal from its card; the tag "Sign ”Sale of Porthaven Waterworks” (registered)…" stays over the map. | `ux-22` |
| G11 | **Double full stop**: "Cora lands on Gas & Light Co.." | Any landing on Gas & Light Co.; the name ends in "." and the line adds another (9 times). | Fresh-run prompts |
| G12 | **Low cash has no warning, and a stale hang tag covers the key** | Mary at ƒ35.35 (later ƒ12.26) on her turn: nothing marks the cash plate. In the screenshot, the Terminal's "Leave the Terminal · Esc" tag stayed up after the Terminal closed and covers the prompt and the key. The rescue sheet only comes below zero (it never came in the run: an offer from Thomas refilled her). | `ux-26` |
| G13 | **Deed card up, but no Buy key for about 9 s** | Seen once, under load: JP on Canal Tramway; the card was visible, the key read "Moving", the Buy key was not found, then the card answered. | JP log 210–220 (bot STUCK) |
| G14 | **Auction result told only to the active player** | Decline a deed; let the AI win the auction: only the decliner's prompt names the winner. | Fresh run, AU1 |
| G15 | **Council chamber tallies read AYES 0 · NOES 0** while the order paper says "Lost 4–6 · 4 to 6 · 3 abstained" | Quarter-end sitting with a motion you tabled; the big numerals do not count up (or show only at the end). | `ux-27` (Ada, Q4 sitting) |
| G16 | **A card's Noted key sits under the council chamber** | Have an invoice or memo card open as the quarter closes: the chamber (`#cz-opTitle`, `#cz-opText`) covers `#moOk`; pressing Noted hits the chamber. | Ada and Cora logs 1185 (bot "occluded", pressed 3×) |
