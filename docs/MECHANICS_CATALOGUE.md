# Lien & Ledger: catalogue of the non-money mechanics

This is a read-only review. I edited, committed and opened nothing. My sources were the code at HEAD (3c67683), `docs/PLAYTEST_REPORT.md` (2026-11-28, 1,280 games), `packages/sim/reports/rivals-balance-2026-11-27.md`, `packages/sim/reports/untimed-2026-11-27.md` and `docs/UX_REVIEW.md`.

- **Confirmed** means I read it in the code, or a report measured it.
- **Suspected** means I derived it from formulas, or the sims cannot show it because no bot tries it.
- File paths are relative to `packages/` unless they start with `docs/`.

---

## A. The turn and its flow

### A1. Dice, doubles and movement
**How it works now.** Two d6 from a dedicated "dice" stream. Doubles give another roll, and three doubles send you to the Gaol (`engine/src/core/turn.ts` doRoll). Passing the Customs House pays the stipend. The turn runs morningPost → desk → roll → move → resolve → closeOfBusiness.

**Problems**
- **Confirmed: the Gaol corner almost never matters.** There is no "Go to Jail" corner; the Court of Chancery takes square 30. The main way in is three doubles: (1/6)³ = 0.46% a turn, about 1 visit per 4-seat game (playtest §4). "Just visiting" is the normal case, but the prompt says only "You land on Debtors' Gaol." (UX_REVIEW #12).
- **Confirmed: after Q4 most turns are mechanical.** About 9 in 10 of a non-trading player's turns are "roll, move, maybe pay, end turn". Turns with any choice drop to 12% at Q5–8 and 6–8% after Q17 (playtest §2.7).
- **Confirmed: your own roll is slow.** The reel spin takes 1.8 s with animations on or off (commit 9afc913). Then the token walks at 220 ms a square, so a normal roll takes about 3–3.5 s before anything resolves. A rival's turn takes about 2–3 s at "normal" pace.

**Solutions**
1. Say the square's outcome as a fact: "Debtors' Gaol: visiting." This is a tiny text change; it touches the prompt only.
2. Make the 1.8 s spin a setting, or shorten it when animations are off. About 1 s is saved per roll, and the feel is kept with animations on.
3. A "speed tram": landing on a tram line lets you pay its fee to ride to the next tram line before resolving. This adds a small choice to many turns and fits the period. It changes landing odds, so tram rent would need re-checking.
4. Choice cards on more squares (see B). This is the real fix for "nothing to decide", without changing the dice.
5. Bold: a third "Ministry die" (a 1930s speed die). It shortens games and adds a choice when it shows the Ministry face. It changes every landing probability, and the sims would need re-running.

**My pick.** 1 + 2 now. Solve the lack of decisions with choice cards and with charters actually forming (C, E), not with dice.

### A2. Debtors' Gaol, appeals and the pardon
**How it works now** (`engine/src/modules/events/constants.ts` and `logic.ts`):
- Bail is ƒ100, or ƒ200 for contempt or smuggling, paid before rolling.
- Up to 3 rolls for doubles.
- After 3 turns you are released at close of business and **charged bail anyway**: `releaseFromGaol(..., "served", g.bail, true)`, as an obligation that may go negative.
- Four lawyer tiers can appeal, at ƒ50–1,200 for a 30–75% chance.
- The Mayor's pardon needs disposition +30.
- Inside, the engine lists 8 restrictions.

**Problems**
- **Confirmed: it is rare.** About 0.4–0.6 visits per 100 seat-turns (playtest §4).
- **Confirmed: most of the machinery is unused.** Appeals, the lawyer's appeal and the pardon were used 0 times in 1,120 games. The `plain` bot pays bail 95% of the time.
- **Confirmed: serving your time is penalised twice.** You lose three moves *and* pay bail. Monopoly charges bail on the third failed roll, but you then move.
- **Confirmed: there is a lot to learn for a rare event.** Eight restriction rules and four appeal tiers for something that happens about once a game.

**Solutions**
1. Drop the bail charge after serving 3 turns. This is a one-line rule fix and makes waiting a real option.
2. Collapse the 4 appeal tiers into one line: "Appeal through your counsel (ƒ200, 45%)". The Barrister background keeps its bonus. This removes 3 Docket lines and a table.
3. Make the Gaol a safe harbour: rent is still collected and you are not on the board. This is already mostly true, so state it in the rules. It restores the classic late-game choice to stay inside.
4. Shrink the restrictions to one sentence: "In the Gaol you may only pay, trade shares through your lawyer and accept deals." That is easy to explain to a family.
5. Give the Court square a second way in: on a die of 1 the result is "Contempt: to the Gaol". This restores Monopoly's tension at a known corner. It interacts with E2 below.

**My pick.** 1 + 2 + 4. Keep the Gaol light, but make it simple and fair.

### A3. Landing on the Court of Chancery (square 30)
**How it works now** (`engine/src/modules/contracts/court.ts:917`). Roll 1d6:
- 1–2: an audit of handshake flows.
- 3–4: a summons, so a disputant may file against you for free.
- 5: jury duty, ƒ50 and your next desk is skipped.
- 6: one of your cases jumps the docket.

**Problems**
- **Confirmed: in practice about 83% of landings do nothing.** Audits fine no one: 0 fines in 1,440 audits, because nobody makes handshake deals (playtest §6.3). A summons needs an open dispute. "Clerk's favour" needs a case.
- **Confirmed: what does happen is silent.** There is still no client handler for `contracts/courtSquare` (grep finds none in `client/src` or `server/src`), so an audit or jury duty happens with no explanation (UX_REVIEW #3).

**Solutions**
1. Add a Court card in place, read from the event's roll, outcome and detail, plus a log line for everyone. This is pure UI.
2. A clean audit gives "Books certified: Reputation +2". The roll then always does something, honest play is rewarded, and the audit mechanic gets a reason to exist.
3. Replace the faces that do nothing with ones that always do something: 3–4 "Court costs: pay ƒ50 or file your own suit fee-free this quarter"; 6 "Clerk's favour: one free filing, or ƒ50".
4. Make it the Gaol's doorway (A2 option 5): 1 = Contempt, Gaol.
5. Bold: make square 30 the Law corner. Landing gives a free consultation: any one Court action you take this turn costs nothing.

**My pick.** 1 (it is a bug as things stand) + 2 + 3. One die, and every face has a visible effect.

### A4. The Quarter Clock
**How it works now.**
- `roundsPerQuarter = clamp(round(16/seats), 2, 8)` (`engine/src/core/config.ts`).
- It is set **once** at game start (`engine/src/core/reducer.ts:91`).
- The stipend uses `config.seats.length`, the starting seat count (`engine/src/core/turn.ts` payStipend).

**Problems**
- **Confirmed: the clock does not shrink as seats fall.** Two survivors of a 6-seat game get 3 rounds a quarter (6 turns) and the 6-seat stipend (ƒ230 against ƒ80). Nothing pushes them toward ruin.
- **Confirmed: big tables mostly do not end.** By Q200, 41% of 6-seat games and 16% of 8-seat games finish (untimed §1).
- **Confirmed: rescaling works best of everything tested.** Rescaling the rounds and stipend to the *solvent* seats cut 4-seat p90 from 68 to 36 quarters and stalls from 27% to 11%, and cut unfinished 6-seat games from 57% to 17% (untimed §4).

**Solutions**
1. Rescale rounds and stipend to the solvent seats at each quarter start. Sim-proven; it changes nothing early in the game.
2. Cap the default table at 4 seats and label 6–8 as "long table". This is a setup change (see I1).
3. "The Exchequer's austerity": each bankruptcy cuts the stipend by one seat's share. Period-plausible, and it interacts with the money side.
4. Shorter quarters late on (16 → 12 rolls after year 3). This speeds up quarter-end pressure, but makes quarter-ends more frequent relative to turns.
5. Bold: drop the stipend's link to seat count altogether and make it a fixed ƒ150. This is simpler to explain, but breaks per-quarter parity across table sizes. That belongs to the money researcher.

**My pick.** 1 + 2. The data supports them, they need one sentence each, and they are invisible early in the game.

### A5. Pacing, interruptions and waiting on others
**How it works now.**
- About 30–32 engine events per turn.
- Pending decisions land on other people's turns: English auctions, sealed bids, franchise and public-works tenders, and the Assessor's choice.
- LAN clocks are 10 s for an English auction, 45 s for sealed bids, and the turn clock is off (`server/src/protocol.ts:74`).
- AI rivals act only when they are the active seat or on a pending decision (`ai/src/controller.ts` actor()).

**Problems**
- **Confirmed: other people's decisions interrupt you a lot** (playtest §3):
  - a tender asks 3.7 seats;
  - an English auction asks 2.7–2.9 seats in family games;
  - the Assessor's choice comes up 40 times in a long family game, and the flat ƒ150 is nearly always cheaper (8% of net worth beats ƒ150 only below ƒ1,875);
  - there are 13–25 pending decisions per 100 turns with AI rivals.
- **Confirmed: the auction clock beats families.** The 10 s clock starts before the card arrives on a slow laptop. In the family save, players were passed in every auction (UX_REVIEW #6).
- **Confirmed: one slow person can stall the table.** The turn clock is off. The AI only takes over after a 2-minute *disconnect*, not idleness (`docs/BETA_GUIDE.md`).
- **Suspected: a deal you offer an AI waits for that AI's next turn.** It may be several rival turns away, and the AI then only signs or declines silently (`ai/src/planner.ts:913`).
- **Confirmed: routine news drowns the real news.** Per quarter: about 2.8 elections, 1.5–3.4 break-ins, 3 land-tax bills, 7.5 dividends (playtest §2.8).

**Solutions**
1. **Commission bids.** You leave a maximum with the auctioneer, once, on the auction card or as a standing order per deed colour, and the house bids for you up to it. This is period-correct (the London salerooms' "commission bid") and puts humans on equal terms with the engine's AI bidder. It removes the auction-clock problem and most of the interruptions. Trade-off: less live drama, so keep live bidding as an option.
2. Make the Assessor standing order "flat ƒ150" by default, with "ask me" as an option. Removes about 40 interruptions. Or redesign the square: the Assessor charges ƒ150 flat, and 8% only when you are Audited.
3. Ask only seats that can take part in a tender: they hold the cash, and for a franchise they are eligible. Replace the 7 fixed bid lines with one typed sealed amount.
4. The room clock starts when every bidder's window has shown the card, with a 20 s floor for rooms with people.
5. A gentle turn clock: after N seconds a bell rings and a "the table is waiting on Ada" plate appears for everyone. It never plays for you. Social pressure, no robot.
6. The AI answers offers addressed to it within the same batch, off-turn. Signing is already an off-turn action (`engine/src/core/turnRules.ts`), so the controller would treat an offer as a pending item for the AI.
7. Batch routine news into one quarterly Gazette paragraph: elections, consent awards, break-ins, land tax.

**My pick.** 1 + 2 + 6 + 7. Commission bids and the Assessor default remove most interruptions at a stroke. Item 6 makes deals with rivals feel alive.

### A6. Elimination and the long tail
**How it works now.** Bankruptcy is final. Comeback (a "Clerk's Restart" with ƒ500, rating B and Reputation 30) exists in the engine (`engine/src/modules/banking/insolvency.ts:534`), but the client never passes it: there is no toggle in `docs/title.html`, and `client/src/game/charter.ts` drops it.

**Problems**
- **Confirmed: the first player out waits a long time.** A median of 28% of a 4-seat AI game (about 25 min) and **57% of a 4-seat family game (about 4.9 h)**.
- **Confirmed: the winner is known early.** At 4 seats, the richest seat at the second bankruptcy wins 90% of the time; at 3 seats, the richest at the first bankruptcy wins 88–95%.
- **Confirmed: the comeback rule cannot be reached from the client.** It is implemented but not offered.
- **Confirmed: the other comeback variants do not exist.** "Councillor" and "Barrister" (`docs/GAME_DESIGN.md` §15.4) are unimplemented.

**Solutions**
1. Expose Clerk's Restart in Form III. It is already in the engine, so this is a client wire-up.
2. **The Closing Bell (house rule):** "When the second magnate falls (the first at 3 seats), the Exchange rings the bell at the next quarter-end; the richest by *liquidation* value wins." Pricing shares at bid after price impact, and deeds at assessed value, answers §16.1's worry that a clock rewards staying liquid. Data: 88–96% the same winner, saving 21–81 turns.
3. The **Councillor** comeback: the fallen player takes an at-large seat, votes, can be lobbied, and wins if the seat they backed wins. Keeps them playing the table.
4. Bold: **the fallen run the Harbourmaster.** The first player out takes his chair: sets his rates within limits, decides when the Visit comes, and keeps his fees. They score on fees collected. It brings the shark to life as a character.
5. Give the receiver's sale an "estate" stake: the fallen player gets 10% of auction proceeds above the reserve as a pension. A small consolation only.

**My pick.** 2 as a default-on "Family" toggle, plus 1. Item 3 is a good next step. Item 4 is the boldest and the most fun, but it is a project.

---

## B. Card decks (Gazette, Ministry Memo, Market Tip)

**How it works now** (`engine/src/modules/events/cards.ts`):
- Gazette: 14 city-wide news cards (fires, strikes, stock shocks, the Airship Mast bill, "Treasurer Missing" audits the richest seat).
- Memo: 14 personal cards (base rate ±1, Notice of Audit, Housing Subsidy, Luxury Surcharge, Public Works Tender, Capital Gains Bill, Census, Commendation, Summons to Chancery, Import Tariff, Ministry Requisition, Clerical Error, Cycle Advisory).
- Market Tips on square 20, 70% true.
- Each card is drawn about 2.6 times a game.

**Problems**
- **Confirmed: other players' cards are never shown**, even when they hit you. The client filters on `seat === me()` (`client/src/screens/moments/index.ts:1794`). Ada was sent to the Infirmary with no word (UX_REVIEW #2, #15).
- **Confirmed: several cards often do nothing.**
  - Notice of Audit and Treasurer Missing fine no one without handshake flows.
  - Housing Subsidy gives ƒ0 to a seat with no Terraces or Tenements.
  - Typhoid only bites if Waterworks upkeep was skipped, which nobody does.
  - Capital Gains Bill only tables a motion.
  - The card then reads "Nothing in your accounts moved".
- **Confirmed: the Gazette ignores who drew it.** Its cards never touch the drawer, so the draw is a trigger, not a moment.
- **Confirmed: no card offers a choice.** Every card in both decks resolves on its own. The one exception, the requisition appeal, is a separate court action.

**Solutions**
1. Show every drawn card to everyone as a smaller face-up "copy for the file" that does not hold the queue. Whoever it touches gets "What happened to you", listing city-wide effects as well as cash. Pure UI.
2. **Choice cards** for the Memo deck. Replace the cards that do nothing with two-option cards that give a quiet turn a decision. They state terms only, never advice. Examples:
   - Tenant Petition: "Freeze rent in one ward for 2 quarters for Reputation +3, or refuse."
   - Ministry Contract: "Pay ƒ200 now for ƒ80 a quarter for 3 quarters, or pass."
   - The Mayor's Ball: "Pay ƒ100 for +5 disposition with the Mayor, or decline."
3. **The early edition.** Whoever draws a Gazette reads it first and may place one Bourse order at the pre-news price before the effect lands. It is period-plausible, links the deck to the Bourse, and gives the drawer a stake. Trade-off: an information edge, though a fair one, because it comes from landing.
4. Every card gets a fallback so it always does something. Notice of Audit: "clean books: Reputation +2" (see A3). Housing Subsidy: "or ƒ25 if you hold none".
5. Fold the Market Tip into the Memo deck and cut square 20's private draw. Fewer systems; the Bourse corner keeps its 0% commission. It loses some Bourse flavour.

**My pick.** 1 (a must), then 2 + 4. Item 3 is a good small bonus if Bourse play is meant to be a path to winning.

---

## C. City events

### C1. Disasters and fires
**How it works now.** Each quarter: 8% chance plus 4% per Blighted ward. Harbour Fire, Flood, Gas Main, Tram Derailment (a random seat is Injured and loses a roll), Influenza in Q4. Riot when mood is below 20.

**Problems**
- **Confirmed: the turn lost to the Infirmary is unexplained.** The prompt shows only "End your turn" (UX_REVIEW #2).
- **Confirmed: riots never happened** in 1,120 games.
- **Confirmed: the money effect is small.** The Infirmary costs about ƒ1,400 over 120 quarters (playtest §5).

**Solutions**
1. Use event markers on the map and a "you" line for whoever is hit. UI only.
2. Make Fire & Casualty insurance part of each disaster card's wording ("insured buildings rebuild at 80%"), so the insurance lines have a visible reason. Insurance itself is the money researcher's area.
3. Lower the riot threshold to 25, or let mood fall faster under Gouging (C2), so riots actually happen.
4. Cut Influenza, which is noise.

**My pick.** 1 + 3.

### C2. Strikes and rent policy
**How it works now.** Rent policy multiplies rent: Benevolent 0.8, Fair 1.0, Firm 1.2, Gouging 1.5. `strikeChance = max(0, burden − 1.1) × 60%`.

**Problems**
- **Suspected: Gouging nearly dominates.** In Expansion its burden is 1.5, so the strike chance is 24% a quarter. Losing 1d2 of 4 rounds on that chance makes the expected multiplier about 1.5 × (1 − 0.24 × 1.5/4) ≈ ×1.37, against ×1.0 for Fair. The only check is −1 mood per ward per quarter and the risk of a Rent Control motion.
- **Confirmed: nobody uses it.** Rent policy was used 0 times (playtest §6), so the sims cannot show whether it is balanced.

**Solutions**
1. A steeper strike curve, `(burden − 1.0) × 80%`, and strikes run until settled rather than 1d2 rounds. Gouging then becomes a real gamble.
2. Gouging also adds +1 crime and counts toward Blight. It ties into the city's systems.
3. Drop rent policy from the family preset (Fair is fixed).
4. Bold: tenants petition the Council. A ward under Gouging for 2 quarters auto-tables Rent Control. That is politics with no player effort, and period-right (1930s rent strikes).

**My pick.** 4 + 1. Cause and effect a family can see.

### C3. Crime and break-ins
**How it works now.** Each property has a crime × 2% chance a quarter of losing one round's rent. Separately, rent is multiplied by (1 − crime × 2%).

**Problems**
- **Confirmed: lots of news, little effect.** 1.5–3.4 break-ins a quarter as separate news, costing about ƒ1,400 over 120 quarters.
- **The penalty is counted twice.** Crime is already a rent multiplier, so break-ins add noise rather than a decision.

**Solutions**
1. Cut break-ins; crime acts only through the rent multiplier. Simplest.
2. Keep break-ins but put them only in the quarterly Gazette paragraph, never as separate notices.
3. Make crime something you can act on: "Hire a night watchman, ƒ20 a quarter per ward: no break-ins." Lighter than insurance.

**My pick.** 1. It is dead weight as news, and the rent multiplier already does the job.

### C4. Ministry Requisition and the Public Works Tender
**How it works now.**
- Requisition: the Ministry buys your cheapest undeveloped, unmortgaged deed at 110% of list (`engine/src/modules/events/effects.ts:203`).
- Public Works Tender: a sealed bid from every seat, through 7 Docket lines from ƒ0 to ƒ600, for ƒ150 a quarter over 4 quarters.

**Problems**
- **Suspected: a requisition can break a charter.** The target filter does not exclude a level-0 lot in a ward you have chartered but not yet built on. One card can then cancel the biggest win of a family game.
- **Confirmed: the tender asks everyone and has a dull winning answer.** It interrupts 3.7 seats. With a ƒ600 face value, it is a "bid ƒ550" puzzle.

**Solutions**
1. Exclude chartered wards from requisition. One line.
2. Requisition becomes a choice: "sell at 110%, or appeal", with the appeal as an in-place court line. The appeal exists already; surface it.
3. Turn the tender into an English auction among the seats that opt in, run with commission bids (A5 option 1).
4. Cut the tender card and replace it with a choice card (B option 2).

**My pick.** 1 + 4.

---

## D. Politics

### D1. The Council, motions and the Docket
**How it works now.**
- 13 councillors, each with traits.
- Motions are voted at quarter end with the formula `S = bias + mood + Σ stance × disposition/20 + bribes + N(0,3)`.
- Any seat with Reputation ≥ 20 may table one motion a quarter for ƒ50.

**Problems**
- **Confirmed: the Docket is huge.** 75–100 of 125–160 lines at turn start are Politics: about 58 "Table:" lines, 13 × (Lobby, Donate, Back) and 26 Campaign lines (playtest §2.5). The client's City Hall groups them, but the choice space is still enormous.
- **Confirmed: the Council runs itself.** 3 in 4 motions are city items, and inflation awards pass 89% of the time on the consent agenda.
- **Confirmed: much of it is unused.** Donations, campaigns, bribery and backing the Mayor: 0 uses.
- **Confirmed: motions against you arrive with no warning.** Brask tabled "Investigation of JP" on turn 4 of Q1. Neither that nor "Investigation of Mary" produced a letter: `server/src/post.ts` writes none for motions (UX_REVIEW #4).

**Solutions**
1. **Relevance filter.** Offer "Table" only for wards and utilities where you hold a deed or a share (about 58 → about 10 lines). Merge Lobby, Donate and Back into one control on the councillor's file. Hide Campaign except in election quarters.
2. **A summons letter** plus an in-place card with Oppose · Neutral · Support for any motion naming you, its stance pre-filled "Oppose" because it is your own position, not advice.
3. Hold a rival's Investigation back until year 2, or require the target to be Visible-scandal (25+). An Investigation of a clean newcomer is a nuisance, not politics.
4. **The ward meeting.** Each quarter only the motions touching wards where you hold land appear on your page. The full agenda stays in the Gazette.
5. Bold: cut the motion list to 6 types for the family preset: Zoning, Land Tax, Rent Control, Infrastructure, Compulsory Purchase, Investigation.

**My pick.** 1 + 2 + 3. This is the playtest's "trim the Docket, not the rules", and it closes the unfair early Investigation.

### D2. Disposition, lobbying and the Mayor victory
**How it works now** (`engine/src/modules/politics/council.ts:91-114`):
- `disposition = 40 × wardValueShare + 3√(lobby/10) + 2√(donations/10) + (Rep − 50)/10 − scandal/5 ...`
- The Mayor victory needs 7 councillors at +30 or more for 2 quarter-ends running (`engine/src/modules/politics/constants.ts`, `engine/src/modules/politics/index.ts:535`).

**Problems**
- **Confirmed: Mayor is mostly a land win.** Owning about 75% of 7 wards' value is enough. Four family games were won as Mayor by bots that never lobbied or declared a stance (playtest §6.2). The name does not tell players that.
- **Suspected, and serious: the Mayor victory can be bought cheaply and cannot be blocked.**
  - Lobbying alone gives +30 at ƒ1,000 per councillor. The best lobby/donation split reaches +30 at about ƒ690.
  - Seven councillors cost about ƒ4,850, plus about ƒ1,100 to top up against the 10% decay before the second quarter-end: **about ƒ6,000 in all**.
  - Disposition is per seat and not zero-sum, so a rival's own lobbying cannot lower yours. Only an Investigation (−10), Censure or scandal can.
  - The AI never tries it (lobby caps are ƒ150–300), so the sims cannot show it. A human who reads the Almanac could win by about Q5–Q8.
- **Confirmed: disposition is opaque.** Families see 13 numbers moving for reasons they cannot trace.

**Solutions**
1. **Influence is zero-sum ("a councillor sits in one pocket").** The money term is your share of all lobbying and donations to that councillor × 30. Rivals then contest the same councillor, Mayor becomes blockable, and a bidding war replaces a purchase. Period-perfect for Tammany-style politics.
2. Cap the money term at +15 per councillor, so control needs land, reputation *and* money. Smaller, but it keeps the Mayor victory a land win.
3. Rename and reword the victory to what it is: "**Boss of the Council**: 7 councillors firmly in your camp (+30) at two quarter-ends." The Almanac then lists the three sources of that standing: land in their ward, reputation and lobbying.
4. Count the 40 × ward-share term only for a seat that has lobbied that councillor at least once (the playtest's suggestion). Mayor then needs politics.
5. Show each councillor's standing toward *you* as a broken-down fact on their file ("land +24, lobbying +6, reputation +1, scandal −2"). These are facts, not a forecast, and they make it learnable.

**My pick.** 1 + 3 + 5. It fixes the exploit, makes the Council a contest between players, and makes it understandable. Re-simulate whether Ashgrove's land-based Mayor wins drop.

### D3. Mayor elections and the pardon
**How it works now.** The council elects a Mayor in Q1 and every 4 quarters. The pardon needs disposition +30 with the Mayor, costs 20 influence and adds 5 scandal.

**Problems**
- **Confirmed: the pardon was used 0 times.**
- **Confirmed: two different "Mayors".** The elected NPC Mayor and the "Mayor of Porthaven" victory share a name, which confuses players.

**Solutions**
1. Rename the victory (D2 option 3).
2. Cut the pardon; keep the Gaol simple (A2).
3. Make the Mayor's powers visible as a single plate: "Mayor: Cllr. X (Reformer): breaks ties, one veto a year."

**My pick.** 1 + 2 + 3.

### D4. Reputation, scandal and bribery
**How it works now.**
- Reputation runs 0–100.
- Scandal is hidden below 25, with thresholds at 25, 50, 75 and 100.
- A bribe buys 1 vote point per ƒ50 (×2 for Corrupt councillors) and costs 5 scandal (15 if the councillor is a Reformer).

**Problems**
- **Confirmed: bribery was used 0 times.**
- **Confirmed: the AI ignores reputation.** The design says AI acceptance is multiplied by (0.5 + Rep/100), but `ai/src/planner.ts` draftValue never reads the proposer's reputation; it gates only on rating below BB. Reputation therefore barely matters in solo.
- **Confirmed: families never reach the scandal thresholds.**

**Solutions**
1. Wire the AI's acceptance to reputation as designed. One factor in draftValue, and it gives Reputation a felt use.
2. Fold bribery into lobbying as "the envelope": the same control, a hidden version of lobbying (×2 effect, +scandal). One fewer system.
3. Keep bribery off in the family preset (Clean City already does this).
4. Show reputation's effects as facts on the reputation page: "+0.0% on loans; councillors +1; deals accepted at your standing".

**My pick.** 1 + 2.

### D5. Utility franchises and tenders
**How it works now.** Renewal votes every 12 quarters. When a franchise is not renewed, it goes to a sealed tender scored on fee and promised tariff. Rate cases, freezes, levies and municipalisation exist.

**Problems**
- **Confirmed: tenders interrupt everyone.** Each asks 3.7 seats (8.8 a game over 120 quarters).
- **Confirmed: much of the machinery never runs.** Municipalisation never happened, and skipping upkeep was used 0 times.
- **Confirmed: royalties are a big faucet.** About ƒ78 per seat per quarter in family games. That is the money researcher's area, but it is political: inflation awards pass 89% of the time.

**Solutions**
1. Tender only among seats that opt in from the franchise file (act in place). Remove the global pending decision.
2. Put inflation awards to a real vote instead of the consent agenda, so the Council actually checks the faucet.
3. Cut municipalisation from the family preset.

**My pick.** 1 + 2.

---

## E. Contracts, deals and the Court

### E1. Deals between players
**How it works now.** A rich clause DSL (`engine/src/modules/contracts/dsl.ts`), registered or handshake. The composer opens pre-filled from a deed.

**Problems**
- **Confirmed: without trades, games freeze.** A family4 game has a median of 1–2 charter changes in 120 quarters, against 14 in rivals4. Games with 5 or fewer finished 10% of the time; with 6 or more, 96% (playtest §2.1).
- **Confirmed: the AI rejects most of the DSL.** Options, restrictions, vote pledges and gentleman's clauses return `-Infinity` ("too clever by half", `ai/src/planner.ts` around lines 739–781). In solo, most of what the Notary can write cannot be sold to a rival.
- **Confirmed: the AI never counters.** It signs or declines silently (planner.ts:913).
- **Suspected: replies are slow.** It answers only on its own next action (A5).
- **Confirmed: handshake deals are unused,** so audits have nothing to find.

**Solutions**
1. **The Ward Consolidation Petition (one rule, many fixes).** "If you own every street of a ward but one, you may petition the Council to compel the holdout to sell to you at 150% of assessed value." It reuses the existing Compulsory Purchase motion and the vote model.
   - Charters form without trades, which ends family stalls.
   - Families gain a reason to visit City Hall.
   - The holdout gets counterplay: lobby against it, or sell first at their own price.
   - It is period-plausible: slum-clearance and consolidation acts.
   - Trade-off: it can speed up the rich-get-richer effect; the premium and the vote temper it. Measure it in `sim/src/pressure.ts` against "family4 finishes ≥ 80% by Q40".
2. **Rivals offer humans swaps and sales as often as they offer each other.** The `deedDeals` channel already targets any seller. Make sure the offer reaches the human as an in-place card with Counter · Sign · Decline.
3. **AI counter-offers.** When the AI declines, it returns the terms it would sign: a price, or a swap of street for street. These are terms, not advice, so they fit the information rule. Turns "No" into a negotiation.
4. Let the AI accept options and first-refusal clauses by valuing them (it already prices deeds and shares). Vote pledges should stay out.
5. Bold: **Exchange Day.** Each Q1 the Bureau of Deeds holds an exchange: every seat may list deeds for swap, and equal-assessed swaps register free. A ritual that makes families trade.

**My pick.** 1 + 2 + 3. Item 1 is the single most valuable non-money rule in this whole review, because it attacks the playtest's number-one finding.

### E2. The Court of Chancery (suits, counsel, appeals)
**How it works now.** Exact claims get summary judgment; ambiguous claims are judged on evidence. Four counsel tiers, appeals, counter-suits and a frivolous-suit penalty.

**Problems**
- **Confirmed: much of it is unused.** Counsel and appeals: 0 uses.
- **Confirmed: Dmitri Sol's suits are minor.** He files ƒ100 nuisance suits against the leader once a year; families see filings that rarely matter.
- **Confirmed: the system is wide but shallow in play.** Four counsel tiers, appeals, counter-suits and frivolous-suit rules, but nearly all suits are exact claims that resolve automatically.

**Solutions**
1. Collapse counsel to two tiers, "Solicitor" and "King's Counsel".
2. Make exact breaches self-enforcing (the remedy is applied with no suit), keeping the Court for ambiguous claims only. That removes most filings.
3. Show every case as a docket card in place, with the hearing quarter as a fact.

**My pick.** 1 + 2.

---

## F. Smuggling and the Harbourmaster as a character

**How it works now.**
- Loans by telephone, a 5-rung ladder (Friendly Word → Visit → Repossession → Arson → Long Walk).
- Counter-play: bodyguards, paying off the police chief, reporting him, paying in kind.
- Smuggling: when you land on Docks squares 1 or 3, you are offered a crate. 70% pays ƒ150–400; 20% a ƒ200 fine; 10% Gaol. Each run adds a favour (`engine/src/modules/banking/harbourmaster.ts:462-499`).

**Problems**
- **Confirmed: favours are half-built.** The Harbourmaster never *asks* a favour; nothing in the engine creates a request. The only line is "Refuse the Harbourmaster's favour" (`engine/src/modules/banking/docket.ts:177`), which is a pure penalty (+10 points on your next loan) with nothing to refuse. Dead weight that misleads.
- **Confirmed: collection work (v0.3) is not implemented.**
- **Confirmed: the counter-play is unused.** Reporting him, paying in kind and paying off the police: 0 uses.
- **Confirmed: he has no presence beyond loans.** His appearances are rows on the loan ledger and a typed note; only Corran uses him regularly.
- **Suspected: smuggling's expected value is clearly positive** (about +ƒ150 a run before scandal). Only Corran's personality takes it, so its balance is unmeasured.

**Solutions**
1. **Implement the ask.** Once you owe favours, a moment card: "Mr. H. asks you to vote against motion X / sell him Chandler's Lane at list. Oblige or refuse." Refusing then means something. It gives him personality and links him to the Council.
2. Remove favours and the refuse line until (1) is built.
3. Fold bodyguards and the police chief into one "Protection, ƒ75 a quarter" line. Fewer lines, same idea.
4. Bold: the eliminated player runs the Harbourmaster (A6 option 4).
5. Make him a visible character: a raincoat figure on the quays when he is active, a letter style of his own, and rung notices as moments.

**My pick.** 2 now; 1 + 5 as the real design. He is the game's most distinctive character and should talk to you.

---

## G. The AI rivals

**How they work now** (`ai/src/personalities.ts`, `ai/src/planner.ts`).
- They score Docket actions with personality weights.
- Difficulty changes only belief noise, softmax temperature, lapses (Clerk lapses 20% of the time) and horizon (4/6/8/8 quarters).
- The engine runs English auctions for the AIs from a fixed `PERSONALITY_BID_MULT` table, the same at every difficulty.

**Problems**
- **Confirmed: Ashgrove still runs away with it.** He wins 57% at 4 seats and 50% at 3 (playtest §2.3), down from 74–80% after the deed-loss pricing and `sellsDeeds: true, deedPremium: 2`. Still more than twice his fair share.
- **Confirmed: a cautious human almost never wins against the default trio.**
  - The `plain` bot wins 1% (solo4) and 0–2.5% (balance report).
  - Mrs. Vell, who is in the default trio, wins 13–16%.
- **Confirmed: difficulty barely matters.** Broker, Magnate and Tycoon are indistinguishable (24.8 / 26.5 / 25.2% pooled), and Ashgrove wins 67% at Clerk against 42% at Tycoon.
- **Confirmed: the rivals are hostile early and never negotiate.** Brask tables an Investigation of a human in Q1. The AI never counters (E1). It ignores reputation (D4).
- **Confirmed: AI hygiene.** About 2.9 refused actions a game: contracts drafted while in the Gaol, Injured or Notorious, and sales of pledged shares (playtest §6.5). Harmless, but untidy.
- **Confirmed: rivals never demonstrate systems.** 51–68% of AI turns use no desk action, and many systems are used 0 times, so watching them teaches nothing.

**Solutions**
1. **Change the default line-up.** Corran, Sol and Marchetti, per the balance report P6, until Ashgrove and Vell are rebalanced. A client constant.
2. **Difficulty means strategy, not noise** (P5).
   - Clerk and Broker sell charter-completing streets and lapse.
   - Magnate and Tycoon guard charters, plan further ahead, and bid with the planner's own limit instead of the fixed table.
3. **Ashgrove:** bid multiplier 1.3 → 1.1 (P2). Re-run with the deed-loss fix now in. Then decide whether he should refuse to sell a deed to the table leader.
4. **Rivals with tells.** Each rival's dossier lists their standing habits as facts ("Ashgrove: has never sold a deed this game; bids above list at auction"). These are public facts, not forecasts, and they make the rivals readable and beatable.
5. **Demonstration personalities.** Give each rival one signature system to use visibly:
   - Vell: insurance and bonds.
   - Brask: tables one motion a year *for* the city.
   - Sol: one registered option deal a game.
   - Marchetti: a rate case every Q1.
   - Corran: the Harbourmaster.
   Players then learn by watching.
6. The AI hygiene fixes: check conditions before drafting; subtract pledged shares before selling.

**My pick.** 1 + 2 + 5, with 3 and 6 as housekeeping. The default experience has to give the human a fair share; today it gives about 1%.

---

## H. Victory conditions

**How they work now.** Last magnate standing is always on. Mayor and Monopolist are optional instant wins and are on by default (`client/src/play.ts` DEFAULT_CHARTER, `docs/title.html:2103`). "Secret objectives" is a rules toggle.

**Problems**
- **Confirmed: Monopolist has never fired** (0 of 1,120, 0 of 189, and none in the balance runs). Three charters plus a utility plus more than 50% of 2 companies (about ƒ25–40k of shares) is out of reach.
- **Confirmed: Mayor does not save stalled games.** It fires in 2–8% of games, and on the same seeds every Mayor win came in a game that would have ended anyway (untimed §3). In stalled family games it is the *only* thing that ends them, late (Q54–Q86).
- **Suspected: the Mayor win is cheap to buy** (D2).
- **Confirmed: secret objectives do not exist.** The toggle is in `engine/src/core/config.ts` and `server/src/protocol.ts`, but there is no implementation.
- **Confirmed: the Charter Office text is wrong.** It says the game runs "until every rival sits in the Debtors' Gaol" (`docs/title.html:2356`); bankruptcy is not the Gaol.

**Solutions**
1. **Monopolist, loosened:** "3 Ward Charters, *or* 2 charters plus a utility plus control of 1 company." Or cut it from the default charter.
2. **Replace Monopolist with "Ward Boss":** hold 4 Ward Charters at two quarter-ends. Reachable, legible, and it pairs with consolidation (E1).
3. The Mayor victory is renamed and made contestable (D2).
4. The Closing Bell toggle (A6 option 2) as the third way to end.
5. Remove the secret-objectives toggle until it is built, and fix the title text.

**My pick.** 2 (replacing Monopolist) + 3 + 5. Two instant wins a family can read, and both can be contested.

---

## I. Table setup

### I1. Seats and default line-up
**How it works now.** The Charter Office starts at **6 chairs (1 against 5)**, with Corran and Sol at Magnate (`docs/title.html:2102, 2329`). `play.ts` DEFAULT_CHARTER (4 seats) applies only when no charter is passed.

**Problems**
- **Confirmed: the default table is the size that stalls.** The sims show 6-seat games finish only 41% of the time by Q200, and 61% run past 4 hours (untimed §1). The playtest's "client default" solo4 is not what the title screen deals.
- **Confirmed: doc drift.** GAME_DESIGN §16.1 says the default is 1 against 5.

**Solutions**
1. Default to 4 chairs, and label 6–8 "long game".
2. Pair the default with rescaling (A4).
3. Default rivals Corran, Sol and Marchetti (G option 1).

**My pick.** All three. They are the cheapest high-impact change in this review.

### I2. Backgrounds, perks and vices
**How they work now.** A 10-point budget.
- Backgrounds cost 3–6 and are all implemented.
- Perks: 5 kinds, costing 1–3.
- Vices: 5 kinds, giving back 1–3.

**Problems**
- **Confirmed: no perk works.** `client/src/game/charter.ts` says "Perks have no engine rule yet and are not passed on". "Spare Florins" adds ƒ250 to the purse shown (`docs/title.html:2111`), but the engine pays only Old Money's bonus. **The screen states a purse the game does not pay.**
- **Confirmed: three of five vices are not implemented.** Gambler, Spendthrift and Feud do nothing (grep finds nothing in `engine/src`); only Paranoid and Scandal-Prone work. So vices are free points.
- **Confirmed: the budget never binds.** The dearest background costs 6 and the budget is 10, so the point-buy limits nothing.
- **Confirmed: credentials are only partly started.** There are Kingmaker and Fixer counters, but nothing is earned.

**Solutions**
1. Hide perks and the three broken vices until they are built, and fix the purse display. Honest and quick.
2. Implement the perks with existing hooks (Good Tailor: Reputation 55; Spare Florins: +ƒ250 start; Notary's Nephew: no registration fee) and cut the two harder ones (Gazette spike, sure tip).
3. Replace the point-buy with "pick a background and optionally one vice for one perk". Simpler to explain.
4. Bold: drop perks and vices; the backgrounds alone give enough variety for solo.

**My pick.** 1 now, then 3.

### I3. Rule toggles and presets
**How they work now.** Harbourmaster, bribery, mortgage rule, and the Clean City preset (no shark, no envelopes, no vices). Comeback is not offered (A6).

**Problems**
- **Confirmed: Clean City removes too little.** It leaves the unused systems the playtest lists: shorts and margin, rumours, IPOs, campaigns, insurance, handshakes and audits, the Assessor's choice, rent policy.

**Solutions**
1. **A "Family Table" preset.** Clean City, plus Assessor flat by default, the D1 relevance filter, no handshakes, the Closing Bell on, rescaling on, commission bids on, Ward Consolidation on. One sentence: "Fewer papers, same city."
2. Expose Comeback (Clerk's Restart) as a lever.
3. Cut the secret-objectives toggle.

**My pick.** 1 + 2 + 3.

---

## J. Multiplayer and the LAN flow

**How it works now.** The host Mac runs a lobby; guests join by link or code. Off your turn you may use the Bourse and the Notary. There is one AI difficulty for the whole room. The AI takes a chair after a 2-minute disconnect. Saves are kept on the host.

**Problems** (UX_REVIEW, checked at HEAD where possible)
- **Confirmed: the auction clock** (A5).
- **Confirmed: the turn banner flips** to whoever trades off-turn (G4/#5).
- **Confirmed: the AI plays absent people's chairs right after a load** (G9).
- **Confirmed: saves do not load across builds** (G8: replay-hash mismatch).
- **Confirmed: joining is confusing.** "You are in the room" appears before you have a chair (#13).
- **Confirmed: the turn clock is off** (A5).
- **Confirmed: one difficulty applies to all rivals.**

**Solutions**
1. Only `core/turnStarted` changes the turn banner; off-turn actions go to the log.
2. After a load, hold absent chairs: "Waiting for Thomas to sit down".
3. Version saves by engine and migrate the replay log, or store a state snapshot as well as the log, so an update does not orphan a family's game.
4. Make the open chair the primary key on joining.
5. Difficulty per rival chair, as in solo.
6. Commission bids and an acknowledgement-started clock (A5).

**My pick.** 1 + 2 + 3 + 6. Item 3 protects multi-evening games, which the no-time-limit design depends on.

---

## K. Teaching and discoverability (facts only, act in place)

**How it works now.** The Almanac (16,800 words) is wired, with in-place term links. Book chapters group the Docket. The Gaol card (7e11d7f) and controls for every feature (861b95b) act in place.

**Problems**
- **Confirmed: the Clerk's memos are written but not wired.** 52 memos in `docs/content/clerk-memos.json` (first-time, fire-once, linked to the Almanac); no client code reads them, they are only copied into `dist`.
- **Confirmed: there is no tutorial.** The scripted first game in GAME_UX §7 does not exist (no code found).
- **Confirmed: there is no log of what others did.** No Day Book: the prompt is wiped every 0.5 s (UX_REVIEW #1).
- **Confirmed: important events are silent or hidden.**
  - Court landings are silent.
  - Others' cards are hidden.
  - Motions against you send no letter.
  - Non-rent cash postings show no reason (#7).
  - The Post badge counts decisions already answered (#9).
- **Confirmed: the rules are large.** The Almanac plus the design document come to about 34,000 words. A first game asks people to track about 10 systems, and the rivals use about half of them (playtest §3).
- **Confirmed: doc drift against the information rule.**
  - INGAME_UI §4 asks for "the 3 best ways out ranked".
  - GAME_UX §6 asks for "one hint about the cycle" in the Gazette.
  The client follows the rule (`client/src/screens/quarter/edition.ts:8`, `client/src/screens/moments/index.ts:21` "unranked"), but the docs would mislead a future builder.

**Solutions**
1. **The Day Book:** a ruled strip of the last 8–10 lines (who rolled, paid, bought, drew, or was tabled against). Clicking a line frames the square or opens the item in place. This is the base for everything else.
2. **Wire the Clerk's memos** as they are specified (fire once, never modal, linked to the Almanac). The content exists already.
3. **One posting slip per cash movement**, worded from the journal reason, plus an itemised printed-to-charged rent invoice.
4. **Show cards, Court results and motions to everyone** (A3, B option 1, D1 option 2).
5. Fix the Post: no letters for decisions already answered on their card; do send letters for motions, court results, audits, fines and conditions.
6. **Introduce systems one at a time through the rivals** (G option 5). The Clerk's memo fires when a rival first uses a system near you.
7. Clean up the docs (INGAME_UI §4, GAME_UX §6, §16.1's default seat count, the title's "Debtors' Gaol" line).

**My pick.** 1 + 2 + 4 + 5. The Day Book and the wired memos teach the game without adding a single forecast.

---

## The 5 changes outside money that would most improve the game

1. **Ward Consolidation Petition, plus rivals offering humans swaps and counter-offers (E1).** It attacks the number-one finding: without trades, charters never form and games never end. It gives families a reason to use the Council and turns the AI's silent "No" into negotiation. Test it in `sim/src/pressure.ts` against "family4 ≥ 80% finished by Q40".
2. **A table that ends:**
   - 4 chairs by default instead of 6 (I1);
   - the clock and stipend rescaled to solvent seats (A4, sim-proven: p90 68 → 36 quarters);
   - an optional Closing Bell at the second bankruptcy (A6, 88–96% the same winner).
   Together these also shorten the first player-out's wait, which reaches 4.9 h in family games.
3. **A fair default opponent:** Corran, Sol and Marchetti as the default trio, difficulty that means strategy, and rivals that each demonstrate one system (G). Today a cautious human wins about 1% against the default trio.
4. **Information parity in place:**
   - the Day Book;
   - everyone sees every card, Court result and motion;
   - a summons letter with in-place stance keys;
   - posting slips;
   - the 52 Clerk's memos wired up (K).
   Families currently learn what happened to them from the quarterly Gazette.
5. **A contestable, legible Council and fewer interruptions:**
   - zero-sum influence and a renamed "Boss of the Council" win, which closes the suspected ƒ6,000 Mayor purchase (D2);
   - a relevance-filtered Docket (about 160 → about 40 lines);
   - commission bids for auctions and the Assessor defaulting to flat, which removes about 40 interruptions a game and the 10-second auction problem (A5).

## Dead weight: rarely used, confusing, or never fires

**Victories and setup**
- **Monopolist victory:** never fired in any run (0 of 1,120, 0 of 189).
- **Secret-objectives toggle:** in the config and the protocol, with no implementation.
- **Perks:** 5 shown with point costs, none implemented. "Spare Florins" misstates the purse by ƒ250.
- **Vices Gambler, Spendthrift and Feud:** free points that do nothing.
- **The 10-point budget:** never binds.
- **Comeback rule:** implemented but unreachable from the client. The Councillor and Barrister variants are unimplemented.

**Courts, Gaol and audits**
- **Audits and handshake deals:** 13,850 audits and 0 fines. That makes the Court's 1–2 result, the Notice of Audit card and the Treasurer Missing card effectively empty.
- **Court square results 3–4 and 6:** a no-op unless disputes or cases exist.
- **Gaol:** four lawyer tiers for appeal, the Mayor's pardon, and bail charged after serving your time (0 uses for appeals and the pardon).

**Harbourmaster**
- **Favours:** never asked. "Refuse the Harbourmaster's favour" is a pure penalty.
- **Collection work:** unbuilt.
- **Counter-play:** reporting him, paying off the police and paying in kind were used 0 times.

**Council**
- Donations, campaigns, bribery and backing the Mayor: 0 uses.
- About 58 "Table:" lines a turn.
- Riots and municipalisation: never occurred.

**City events and decisions**
- Break-ins: separate news worth about ƒ1,400 over 120 quarters; the crime rent factor already covers them.
- Influenza season.
- Rent policy: 0 uses, and Gouging is suspected to dominate.
- Flowers: 0 uses.
- The Assessor's 8% option: nearly always the worse choice.

**Money side, listed here only because they never fired** (the money researcher's area): insurance (98% of turns offered, 0 used), the white-knight rescue (never offered), shorts, rumours, IPOs and takeovers. Also the `bourse/openingBell` action: it is used, but no event of that name is emitted.

**Doc drift**
- Broken Fingers: 2 turns in the design, but the events DURATION table says 1. The Harbourmaster's own tracker uses 2, so there are two counters.
- GAME_DESIGN §16.1 gives a 90 s turn timer and a 1-against-5 default.
- INGAME_UI §4 asks for a "ranked" rescue sheet; GAME_UX §6 asks for a "cycle hint" in the Gazette.
- `docs/title.html`'s "every rival sits in the Debtors' Gaol".

## Key files

- **Engine core:** `/Users/johnpaulroche/coding projects/monopoly/packages/engine/src/core/turn.ts`, `core/config.ts`, `core/reducer.ts:91`
- **Gaol, cards, events:** `/Users/johnpaulroche/coding projects/monopoly/packages/engine/src/modules/events/constants.ts`, `logic.ts`, `cards.ts`, `effects.ts:203`, `docket.ts`
- **Court:** `/Users/johnpaulroche/coding projects/monopoly/packages/engine/src/modules/contracts/court.ts:917`
- **Harbourmaster:** `/Users/johnpaulroche/coding projects/monopoly/packages/engine/src/modules/banking/harbourmaster.ts:462`, `banking/docket.ts:177`
- **Comeback:** `/Users/johnpaulroche/coding projects/monopoly/packages/engine/src/modules/banking/insolvency.ts:534`
- **Politics:** `/Users/johnpaulroche/coding projects/monopoly/packages/engine/src/modules/politics/council.ts:91-114`, `politics/constants.ts`, `politics/index.ts:535`
- **Monopolist:** `/Users/johnpaulroche/coding projects/monopoly/packages/engine/src/modules/property/index.ts:446`
- **AI:** `/Users/johnpaulroche/coding projects/monopoly/packages/ai/src/personalities.ts`, `planner.ts` (draftValue around lines 739–781, deedLoss line 816, contracts() line 908), `controller.ts` (actor)
- **Client:** `/Users/johnpaulroche/coding projects/monopoly/packages/client/src/game/charter.ts`, `client/src/play.ts`, `client/src/screens/moments/index.ts:1794`
- **Setup screen:** `/Users/johnpaulroche/coding projects/monopoly/docs/title.html` (lines 2081–2111, 2329, 2356)
- **Server clocks:** `/Users/johnpaulroche/coding projects/monopoly/packages/server/src/protocol.ts:74`
- **Clerk's memos:** `/Users/johnpaulroche/coding projects/monopoly/docs/content/clerk-memos.json`
