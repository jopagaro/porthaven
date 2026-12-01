# Lien & Ledger: playtest report

*2026-11-28. Headless AI and bot games on the engine and AI from the working tree. No rules, engine or AI code was changed.*

## 1. How I tested

**Harness.** A scratchpad script plays complete games on `@lien/engine` with the `@lien/ai`
rivals and the sim package's `plain` bot. It records every engine event, every action, the
Docket at the start of every turn, all pending decisions, the journal postings (money in and
out of seats by ledger reason) and a net-worth and cash snapshot at every quarter end. The
scripts are in the session scratchpad (`playtest/play.ts`, `run.ts`, `analyze.mjs`). Nothing
under `packages/` was edited.

**Rules.** Everyone starts with ƒ2,000. There is no time limit: a game ends at last magnate
standing, or at Mayor or Monopolist where those are switched on. Harbourmaster and bribery
are on and mortgages are modern, as in the client's default charter. The harness stops a game
at **Q120 (30 in-game years)** and counts it as *unfinished*. That cap is a harness limit, not
a rule.

| Config | What sits at the table | Instant victories | Games |
|---|---|---|---:|
| **solo4** (the client default) | 1 `plain` bot ("you") + Baron Ashgrove, Mrs. Vell, "Lucky" Corran at Broker | Mayor + Monopolist | 230 |
| **rivals4** | 4 different random rivals, all at one difficulty (Clerk, Broker, Magnate and Tycoon in rotation) | Mayor + Monopolist | 230 |
| **rivals3** | 3 random rivals, as above | Mayor + Monopolist | 220 |
| **mixed3** | 1 `plain` + 2 random rivals (Broker) | Mayor + Monopolist | 120 |
| **mixed4** | 2 `plain` + 2 random rivals (Broker) | Mayor + Monopolist | 100 |
| **family4 / family3** | 4 or 3 `plain` bots: a hot-seat family | Mayor + Monopolist | 100 / 100 |
| family4-noiv | 4 `plain`, no instant victories | none | 20 |
| family4/3 under sim-only pressure variants (`sim/src/pressure.ts`) | 4 or 3 `plain` | Mayor + Monopolist | 160 |

That makes **1,280 distinct games** (1,120 under the stock rules and 160 under the variants),
plus 342 replays of the same seeds with heavier logging. The replays matched exactly: 240 of
240 were identical, so the games are deterministic. The total run time was about 8 minutes
on 9 threads. An AI-only game takes 1 to 2 s; a 120-quarter family game takes about 4 s.

**What the `plain` bot is.** It stands in for a cautious family player who has not read the
Almanac. It buys what it lands on if it keeps a cash reserve, bids up to the printed price,
builds evenly on a full ward, mortgages to cover a hole and pays bail. It **never proposes or
signs deals, borrows, trades shares or plays politics.** The family numbers are therefore
"what happens when nobody trades". Real families will trade some of the time. The rivals at
Clerk are the best proxy here for "players who trade".

**Time estimates** use 30 seconds per seat turn, which is about right for a person at a table.

---

## 2. Headline findings (ranked by impact)

### 1. If nobody makes deals, the game does not end
| | Finished by Q120 | Median length (finished games) | Games still running after 4 h at 30 s/turn |
|---|---:|---|---:|
| family4 | **21%** | 26 Q, 336 turns (2.8 h) | **85%** |
| family3 | 48% | 22 Q, 278 turns (2.3 h) | 65% |
| mixed4 (2 plain + 2 AI) | 60% | 20 Q, 254 turns | 55% |
| solo4 | 93% | 16 Q, 202 turns (1.7 h) | 9% |
| rivals4 / rivals3 | 99% / 100% | 15 Q, 193 turns / 11 Q, 142 turns | 3% / 1% |

- **Why: the bank pays everyone more than rent takes away.** In family4, per seat per
  quarter: stipend ƒ107 + utility royalties ƒ78 = **ƒ185 in, against ƒ87 of rent paid**. Every
  seat's net worth rises for the whole game. Among unfinished games the leader's net worth
  rises 2.7× from Q60 to Q120.
- **Without trades, Ward Charters hardly form.** A family4 game has a median of 1 to 2 charter
  changes in 120 quarters, against 14 per rivals4 game. Without a charter nobody can build, so
  rent stays tiny: **ƒ45 per landing on average** (ƒ238 in rivals4). The highest rent in a
  family game had a median of ƒ747; in an AI game it was ƒ3,014.
- **Charters decide whether a game ends.** In solo4, games with 6 or more charter changes
  finished 96% of the time. The 10 games with 5 or fewer finished 10% of the time.
- **Age-based pressure does not rescue it.** These are the sim-only variants on the same 40
  seeds; the family4 baseline is 9 of 41 finished.
  - `landTax`: 28% finished.
  - `stipendCut`: 63% finished, median 41 Q.
  - `all` (all three): 93% finished, but the **median is 78 quarters / 957 turns (about 8 h)**.

  These options make the game end, but slowly. They do not make it good.

### 2. A cautious human almost never beats the default rivals
- In **solo4 the `plain` bot won 2 of 230 games (1%)**. Its fair share is 25%. It went
  bankrupt in 94% of games, at a median of Q11, and was ranked 2.5 on average out of 4 (1 = richest).
- Against 2 random rivals (mixed3) it won 8% (fair 33%). In mixed4 the two plain seats won 5%
  per seat (fair 25%).

### 3. Baron Ashgrove still runs away with it, and difficulty barely matters
| Rival | 4 seats: win (fair 25%) | 3 seats: win (fair 33%) | Bankrupt (4 seats) |
|---|---:|---:|---:|
| **Ashgrove** | **57%** | **50%** | 43% |
| Corran | 31% | 44% | 69% |
| Sol | 20% | 44% | 79% |
| Brask | 18% | 18% | 82% |
| Vell | 16% | 14% | 84% |
| Marchetti | 13% | 30% | 86% |
| Hollis | 11% | 38% | 88% |

- In solo4 he wins 58%. When Ashgrove is seated at 4 seats he wins 67% of games at Clerk
  (28/42) and 42% at Tycoon (14/33), so **the difficulty name does not order the strength**.
  The 2026-11-27 balance report gave the cause: the other rivals sell him the last street of a
  ward, and he never sells one back.

### 4. Bankruptcy is final, and the first player out waits a long time
- **82% of shortfalls end in bankruptcy.** 558 of 3,087 shortfalls were cured, and only 9% of
  seats in receivership survived it. The **white-knight rescue was never offered** in 1,120
  games.
- **The first player out watches** a median of 28% of a 4-seat AI game (53 turns, about
  25 min), 32% of a 3-seat family game (1.4 h) and **57% of a 4-seat family game (588 turns,
  about 4.9 h)**.
- **The end is usually decided early.** At 4 seats the richest seat at the second bankruptcy
  went on to win **90%** of the time (rivals4 and solo4), and the game then ran a median 27
  turns more. At 3 seats, the richest seat at the first bankruptcy won 88 to 95% of the time.

### 5. The Docket is very large
- **On turn 1, before you own anything, a player is offered 95 lines:**
  - 50 Politics
  - 33 Bourse, including 8 "Short 10 X" lines and 2 rumours
  - 4 Bonds, including "Issue 10 × ƒ100 bonds"
  - 3 Harbourmaster loans
  - 4 Money (insurance and the standing Assessor order)
  - Roll
- **At a typical turn start a player is offered 125 to 160 lines** (maximum seen: 292). Of
  these, **75 to 100 are Politics**: about 58 "Table: …" motions and 13 councillors × (Lobby,
  Donate, Back), plus 26 Campaign lines.
- Off-turn, a player is offered 34 lines (Bourse and Bonds).
- The AI rivals use **1.1 to 1.3 desk actions per turn** and none at all on 51 to 68% of their
  turns.
- These counts are engine Docket lines. The client groups them into screens, but each one is
  still a choice the rules put in front of the player.

### 6. Much of the rulebook never happens in play
These were used **0 times in 1,120 games** by any rival or bot. The percentage is the share of
AI turn starts at which the Docket offered the line.
- **Bourse:** short selling (78%), rumours (88%), floating a ward / IPO (36%), takeover bids
  (11%).
- **Council:** donations (91%), campaigns (40%), bribery (29%), backing the Mayor (19%),
  skipping utility upkeep (60%).
- **Property and Money:** insurance (98%), rent policy (54%), the standing Assessor order
  (100%).
- **Courts and Gaol:** counsel, appeals, the lawyer's appeal from the Gaol, the Mayor's pardon.
- **Harbourmaster:** pay in kind, reporting him, paying off the police chief.
- **Other:** flowers.

No riots, indictments, municipalisations, white-knight rescues or **Monopolist victories (0 of
1,120)** occurred either. **Audits happen about 0.3 times a quarter and fined no one**: 0 fines in the 1,440 audits
logged in detail. Nobody hides any money flows (handshake payments) for an audit to find. The banking side of the audit
found something 9 times in 102 games (off-book Harbourmaster loans). So the rivals never show a
human what these systems do, and the sim cannot say whether they are balanced.

### 7. After year 1, a non-trading player has nothing to decide on most turns
| Share of turns on which the player whose turn it is makes any choice | Q1–4 | Q5–8 | Q9–16 | Q17–40 | Q41+ |
|---|---:|---:|---:|---:|---:|
| family4 (`plain`) | 38% | 12% | 8% | 7% | 6% |
| the `plain` seat in solo4 | 40% | 15% | 11% | 8% | 7% |
| AI seats (rivals4) | 69% | 59% | 58% | 42% | 33% |

Once the deeds are sold (about Q4), about 9 turns in 10 of a plain player's turns are "roll,
move, maybe pay, end turn".

### 8. The city produces a lot of news
In a 4-seat game, each quarter (16 rolls) brings about:
- 2.8 council elections
- 1.2 to 1.7 motions. Three in four are city items; utility "inflation awards" pass 89% of the time, almost all on the consent agenda
- 1.1 base-rate decisions
- 1.5 to 3.4 break-ins
- 2.2 cards
- 3 land-tax bills
- 2.5 utility royalty payments
- 7.5 dividends

That is 30 to 32 engine events per turn. A Mayor is elected about once a year.

### 9. Family games snowball; AI games swing
- The eventual winner led on net worth at Q8 in **86% of family4 games**, against 61 to 67% in
  solo4 and rivals4.
- At Q8 the leader holds 31% of the table's net worth in family4 and 48% in rivals4.
- AI games have a median of 3 lead changes, and the Q4 leader wins only 29 to 32% of 4-seat
  AI games. The early game is not decisive when deals happen.

### 10. Money grows without limit, but rents do not
- The money supply M grows 2 to 2.6× from Q4 to the end of a 15-quarter AI game, and **14×
  over a 120-quarter family game**. Most of that is company operations (`bourse:operations`,
  about ƒ680k per family4 game). Seat cash grows 13×.
- Printed rents and the 2.5 cap on the Land Value Index do not grow with it, so late-game rent
  becomes small change.

### 11. Stability is excellent
- **There were 0 crashes, 0 deadlocks and 0 stuck turns in 1,280 games.**
- The two engine bugs in the 2026-11-27 reports did not recur: the Harbourmaster debt that
  compounded until it overflowed, and the receivership sealed-bid deadlock.
- Every action the rules refused was one the AI made up. None was a Docket line (checked on
  80 games; see §6).

---

## 3. Where it is too complex

- **Too many lines at once.** There are 95 to 160 Docket lines a turn. Most come from
  combinations, not real choices: every motion for every ward and utility, three lines for
  each of 13 councillors, and two buy sizes plus a short for each of 8 tickers. A family will
  look at City Hall, see 58 motions they can table, and close it.
- **Too many systems to learn.** The Almanac runs to **16,800 words** (the design document is
  another 17,400). A first game asks people to keep track of:
  - credit rating, base rate and the economic cycle
  - Land Value Index, blight and gentrification
  - scandal and reputation
  - 13 councillors' disposition
  - conditions (Injured, Gaol, jury duty, Broken Fingers, In Hiding)
  - the Harbourmaster's five-rung ladder
  - margin, shorts and bonds
  - contracts and court

  The rivals use only about half of these, so watching them does not teach the rest.
- **Interruptions belong to other people's turns.**
  - Every franchise tender asks **3.7 seats on average** to answer (about 0.07 tenders a
    quarter; 8.8 a game over 120 quarters).
  - Each English auction asks 2.7 to 2.9 seats in family games (1.9 to 3.4 a game). In AI
    games the engine bids for the rivals.
  - The Assessor's choice comes up **40 times in a long family game**. On nearly all of them
    the flat ƒ150 is the cheaper payment. A standing order exists but nobody sets it.
  - In family games there are 6.7 to 8.4 pending decisions per 100 turns; with AI rivals there
    are 13 to 25.
- **Bankruptcy has many steps.** Shortfall, grace, receivership and sealed-bid lot sales have
  many moving parts (about 8 sealed lot sales per bankruptcy), but the result is almost always
  the same: you are out.
- **Two victory conditions are hard to read.**
  - "Mayor of Porthaven" is mostly a land-share win. A ward councillor's disposition starts at
    40 × your share of that ward's value, so owning about 75% of 7 wards is enough. Four
    family games were won as Mayor by a bot that never lobbied or declared a single stance
    (§6). The rules call it a council victory, so the players will not see it coming.
  - Monopolist has never fired.

## 4. What works well

- **AI-against-AI games are a good length and end cleanly.** At 3 seats the median is 11
  quarters / 142 turns (about 1.2 h at 30 s/turn); at 4 seats it is 15 Q / 193 turns (about
  1.6 h). 99 to 100% finish, and only 1 to 3% run past 4 h. With one human and three AIs
  (solo4), the human plays about 50 turns.
- **The early lead is not decisive when deals happen.** The Q4 leader wins only about 30% of
  4-seat AI games, there are about 3 lead changes, and the first bankruptcy comes around Q9.
- **Debt has real risk and real use.**
  - MBP term loans: 20 to 25 a game.
  - Mortgages: about 20 a game.
  - Missed payments: about 12 a game, in 90% of AI games.
  - Credit-rating moves: 15 to 23 a game.
  - Harbourmaster loans: in 58 to 95% of AI games, with the ladder reached in a quarter to a
    third of them.

  The finance core is clearly alive and drives the endings.
- **The Gaol stays light.** Seats go in only for three doubles or a smuggling bust, about 1
  visit per 4-seat game (0.4 to 0.6 per 100 seat-turns). AI seats leave by bail (40 to 60%),
  doubles (about 20%) or serving their time (20 to 38%). `plain` seats pay bail 95% of the time. It never stalls a game.
- **Auctions and the government land sale recycle deeds.** There are about 10 English auctions
  in a 4-seat AI game. Unsold lots come back through the quarter-end land sale (2 to 4 a game).
- **Cards are well spread.** Both decks (28 cards) are drawn evenly, about 2.6 times per card
  per game in the 102-game sample.
- **Determinism and robustness are both very good.** Same seed, same game, every time. No
  illegal-state crashes in about 1.57 million actions.

## 5. Balance and economy

- **Money in and out of seats, per game.** "Faucets" are money the bank pays into seats;
  "sinks" are money seats pay out of play.

  | Config | Faucets | Sinks |
  |---|---|---|
  | family4 (120 Q) | stipend +ƒ43,100, utility royalties +ƒ31,800 | utility upkeep −ƒ8,000, purchases −ƒ7,500, Assessor −ƒ6,000, land tax −ƒ4,700, Luxury Levy −ƒ4,100, building −ƒ2,400 |
  | rivals4 (about 15 Q) | stipend +ƒ6,300, MBP loans net +ƒ2,800, Harbourmaster +ƒ3,000, written-off debt +ƒ3,400 | building −ƒ7,300, purchases −ƒ5,400, debt service and repayment −ƒ7,700 |

  In family4 the faucets are about 3× the sinks. Rent moves money between players, so it is
  neither.
- **Utility royalties are a big, quiet faucet.** They pay ƒ78 per seat per quarter in family
  games, almost as much as the stipend. Upkeep takes back only about a quarter of that.
- **Personality balance** is in §2 finding 3. Mrs. Vell (in the default trio) wins 13 to 16%
  and is bankrupt 84% of the time. Hollis and Marchetti are similarly weak at 4 seats.
- **Instant victories.** Mayor fired in 2 to 8% of games:

  | Config | Mayor wins | Quarters |
  |---|---:|---|
  | solo4 | 11 of 230 (all Ashgrove) | Q9–Q60 |
  | mixed4 | 8 of 100 | late |
  | family3 / family4 | 2 of 100 each | Q54–Q86 |

  Monopolist fired 0 of 1,120. In a stalled family game, Mayor is the only thing that ever
  ends it.
- **Gaol, the Infirmary and disasters are minor money effects.** The Infirmary costs about
  ƒ1,400 over a 120-quarter game. Break-ins cost about ƒ1,400 in total.

## 6. Bugs and oddities

Seats are numbered `s0..sN`. The configs are as in §1: for example, solo4 = `[plain, ashgrove, vell, corran]`
at Broker with Mayor and Monopolist on. To replay a game, build `makeConfig({ seed, seatCount, seats,
instantVictories: ["mayor","monopolist"] })` with `rivalBrain(id, difficulty)` for the AI seats and
`sim/src/bots.ts` `plain` for the rest. It is deterministic.

1. **"Zombie" seats: solvent with negative net worth for many quarters.** This happened 29
   times in 620 games, mostly with Corran. Bankruptcy is triggered only by negative cash, so a
   seat that is insolvent on paper keeps playing and collecting.
   - **solo4, seed 507924:** s3 (Corran) has net worth below zero at Q15–23, Q30–34 and Q47–50
     (turn 224 onwards), with low but positive cash. It goes bankrupt only at Q51.
   - **rivals4 at Tycoon, seed 618792** (`[vell, corran, sol, ashgrove]`): s1 (Corran) goes
     from −ƒ1,840 at Q18 (turn ~199) to −ƒ9,938 at Q23, and is bankrupt at Q24.
   - **mixed3, seed 729657** (`[plain, corran, brask]`): s1 is negative at Q14–22.

   This is not a crash, and it may be intended. But it extends games, and the Harbourmaster
   bug fixed earlier had the same shape.
2. **A Mayor victory for a player who never touched the Council.** Four cases:
   - family4, seed 587116: s2 wins at Q54 (turn ~540).
   - family3, seed 729658: s0 wins at Q63 (turn ~929).
   - family3, seed 8458602: s1 wins at Q55.
   - family4, seed 8616982: s1 wins at Q86 (turn ~1,227).

   In all four the winner declared 0 stances and lobbied 0 times. The cause is the
   ward-value-share term in `politics/council.ts` `disposition()`. This is probably working as
   coded, but it is not what the rules text or the victory's name lead a player to expect.
3. **Audits never fine anyone.** All 1,440 audits logged in detail (Court of Chancery rolls
   of 1–2, "Notice of Audit" cards, investigations) fined no one, in every config. There are
   about 13,850 audits across all 1,120 games. This follows from commit c38a3ba
   ("Audits fine hidden flows only"): with no handshake deals, every audit comes back clean,
   so to a family it is a card that does nothing.
4. **Tables freeze even with AI rivals.** 90 of 1,120 games had every seat solvent at Q120,
   including 2 solo4 games with three AIs:
   - seed 539600: final net worth ƒ24.7k, ƒ9.7k, ƒ22.7k and ƒ38.9k.
   - seed 571276.

   7% of solo4 games were unfinished at Q120.
5. **The AI tries actions the rules forbid** (an AI bug; the engine is right). There were
   3,252 refusals in 1,120 games, about 2.9 a game, all retried successfully:
   - contracts drafted while Notorious without the collateral, Injured, on jury duty, or in
     the Gaol. Example: solo4 seed 24296600, turn 136 (Q9), s3: "is in the Debtors' Gaol and
     may accept, but not draft, contracts".
   - sales of shares pledged to an MBP margin loan. Example: solo4 seed 24264924, turn 76
     (Q5), s3: "19 of your 38 PTC are pledged to an MBP margin loan".

   No refused action matched a Docket line.
6. **Shortfall is very rarely survived.** 18% of shortfalls are cured, receivership is
   survived 9% of the time, and rescue offers never happen. This is not a bug, but the rescue
   machinery is effectively dead.
7. A small note: the `bourse/openingBell` action is used (380 times) but no event of that name
   is emitted. Opening-bell trades show up as ordinary trades, so anything listening for that
   event will never hear it.

## 7. Suggested changes (concrete and small; to be tested in the sim before adopting)

1. **Fix the faucet before anything else** (findings 1 and 10). Try one at a time in
   `sim/src/pressure.ts`:
   - (a) stop or halve the Customs House stipend once every ownable deed has an owner (about
     Q4);
   - (b) cap utility royalties at the franchise's upkeep plus a fixed margin;
   - (c) pay part of the rent on two of three streets of a ward (×1.5, like holding two tram
     lines).

   Aim for family4 finishing ≥80% by Q40 without making AI games shorter than about Q10.
2. **Make deed trading the obvious move for families.** The deal sheet already opens
   pre-filled with a deed. Let the rivals offer a human a fair swap or sale that completes the
   human's charter as often as they offer each other one. Measure how many charters humans
   complete with and without this.
3. **Fix the charter-gift pricing** (proposal P1 in the 2026-11-27 balance report). Ashgrove
   is still at 57%. Re-run this report afterwards. Consider leaving Mrs. Vell out of the
   default solo trio; she wins 13 to 16% of games.
4. **Trim the Docket, not the rules.**
   - Offer "Table: …" only for wards and utilities where the seat holds a deed or a share
     (about 58 lines → about 10).
   - Merge Lobby, Donate and Back into one line per councillor that opens in place (39 → 13).
   - Hide Short, Issue bonds and Rumour lines until the player holds shares or deeds.

   These lines are 40 to 60% of every Docket and were used 0 times.
5. **A "Family" charter preset** next to Clean City. It would turn off the systems no one uses
   in play: shorts and margin, rumours, IPOs and takeovers, bribery, campaigns and donations,
   insurance, and the handshake/audit pair. It would set the Assessor standing order to "flat
   ƒ150" at the start, which removes about 40 interruptions in a long game.
6. **An optional early finish for 3 to 4 players.** "The game ends at the k-th bankruptcy and
   the richest wins" (k = 2 at 4 seats, 1 at 3 seats). The richest seat at that point is the
   eventual winner 88 to 96% of the time, and it saves 21 to 81 turns. This is a house-rule
   toggle; it does not change the default.
7. **Name the Mayor victory for what it is** (finding 2 above): either "own the wards and their councillors
   follow", or have the 40 × ward-share term count only for a seat that has lobbied that
   councillor.
8. **Monopolist:** loosen it (for example, two controlling stakes *or* a third charter) or
   leave it off the default charter. It has never fired.
9. **Zombie seats:** start the shortfall review when liquidation net worth stays below zero
   for two quarter-ends, not only when cash is negative.
10. **Batch the city's routine news.** One Gazette line per quarter for elections, consent-agenda
    awards and break-ins, instead of about 8 separate notices.
11. **AI hygiene** (in `@lien/ai`): check conditions (Gaol, Injured, jury duty, Notorious)
    before drafting a contract, and subtract pledged shares before sizing a sale.

---

*Raw data: 1,120 stock-rule game records, plus 160 variant and 342 logged-replay records, in
the session scratchpad (`playtest/*.jsonl`). Analysis scripts: `playtest/analyze.mjs`,
`extra.mjs` and `deep.mjs`. Every number in this report comes from those files.*
