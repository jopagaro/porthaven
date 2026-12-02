# The Mayoralty: the recommended design (for approval)

1 December 2026. Built as rules edition 3 (the default for new games) on 1 December, with the changes recorded in §7. It follows your answers of 30 November and 1 December.

**Sources**
- About 19,000 simulated games with every seat an AI, and 0 errors:
  - an audit of today's politics (3,128 games);
  - the Mayoralty built as sim-only patches (6,475 games);
  - five human-style attacks on it (2,520 games);
  - a tuning pass (7,247 games).
- Six companion studies:
  - historical and board-game precedents;
  - crises;
  - LAN privacy;
  - the rivals' political brain;
  - screens;
  - vote arithmetic.

No game file was changed. The sim code is new files under `packages/sim/src/mp-mayor-*`.

**Labels**
- **[measured]**: counted in games.
- **[derived]**: arithmetic on code or measurements.
- **[untested]**: a proposal no game has checked yet.

---

## 1. In brief

**The recommended rules (§2) work as a game ending** [measured]:

The middle column was measured with a Q12 pacing guard that was removed on 1 December (§2.3). The right-hand column is edition 3 as built: no guard, 7 votes at every election, players first standing at Q8 and the §4.1 mood (§7, 1 December).

| | Today | Recommended, with the Q12 guard (removed) | Edition 3, as built |
|---|---|---|---|
| How games end | 6% Mayor, 91% last solvent, 3% unfinished | 80% Mayor, 20% last solvent, 0% unfinished | Mayor in 34–36% of games (measured without the guard) |
| Length at 4 seats (median / slowest 10%) | 182 / 313 turns | 186 / 191 turns | slowest 10% past 300 turns (measured without the guard) |
| Length at 6 seats | 233 / 386 turns | 210 / 215 turns | not re-measured |
| Over before turn 120 | 8% | 6.5% | **0.3%** of 4-seat games (21.7% without the guard, before the later start) |
| Over by Q4 (4 seats) | not measured | not measured | **0%** (11.3% without the guard, before the later start) |
| Snap elections (No Confidence) | 0% of Mayor wins | 10% (17–18% in some line-ups) | not re-measured; none before quarter 8 |
| The one-cent donor exploit | the attacker wins 81% (fair share 25%) | **23%: dead** | the same money rules |
| The gang-up on the leader (Q12+ elections with no winner) | 23% (5% without the gang-up) | 23% (5% without the gang-up) | not re-measured; with no plurality, an election without 7 votes leaves the chair with the Council |

**Three things the §2 rules did not fix on their own:**
1. **The richest player still takes 72% of Mayor wins.** The target was 60% or less. Today it is 91%.
2. **The city never got angry.** Under today's mood rules it sits at 65–67 and never falls below 35, so strikes, fires and riots barely matter to the vote. The §4.1 mood as built (1 December) takes it below 35 in about 40% of games that reach Q12, with riots in about 5% [measured].
3. **Of the chair levers, only the Gazette's endorsement decides votes** (96% of the votes that levers decide).

§4 is the second package aimed at all three.

**Your three steps (land → market → politics)** [measured; 1.00 = a fair share of wins at 4 seats]:

| | Today | Recommended |
|---|---|---|
| The full arc, played as "boss", head to head against pure land | 25% | **48%** |
| Pure market | 0.00 | 0.43 |
| Pure politics | 1.32 | 0.64 |
| Pure land | 1.67 | 1.29 |
| Leveraged land | 1.93 | 1.46 |

- The arc goes from hopeless to even with land.
- It is not yet the best plan.
- A player who only buys shares, or only campaigns, still loses.

---

## 2. The recommended rules, as read at the table

Everything not listed here is M1's money side as in `docs/MULTIPLAYER_ECONOMY.md`.

### 2.1 Two ways to win
- **Become Mayor.**
- **Be the last solvent player.**

Nothing else ends the game: no Bell, no Keys, no Monopolist, no richest-wins ending.

### 2.2 Mayor elections
- **When:**
  - at every fourth quarter-end (Q4, Q8, Q12 …);
  - after a passed Motion of No Confidence;
  - if the chair falls vacant.
- **Players first stand at the Q8 election.** The Q4 election is the council's own: the councillors elect one of themselves, and no player is on the ballot. The same holds for an election to a vacant chair before quarter 8.
- **Who stands, from Q8:** every solvent player with Reputation 20 or more at the start of the quarter who is not under indictment.
  - It is automatic: you don't have to do anything.
  - Gaol does not stop you standing.
- **How each councillor votes:**
  - for the player he favours most, if that is +10 or more;
  - otherwise for the council's own candidate (an NPC).
  - A councillor tied exactly between two players votes for the council's candidate.
- **Public mood moves the bar:**

  | Mood | The bar |
  |---|---|
  | above 75 | +15 |
  | 35 to 75 | +10 |
  | below 35 | +5 |
  | below 20 | 0 |

- **Ward holdings are frozen for the vote.** In a quarter that ends in an election, each ward councillor counts the ward shares as they stood at the start of that quarter. Deeds that change hands during it do not move his vote.
- **Seven votes wins the office, and the game.**

### 2.3 No pacing guard: the game is a marathon (decided 1 December)

- **Every Mayor election needs 7 votes, however late in the game.** There is no Q12 plurality rule and no other clock.
- **The game runs as long as that takes.** The simulations without a guard measured Mayor wins in 34–36% of games, with the slowest tenth of 4-seat games past 300 turns. That is the intended shape: a long game in which the office falls only when someone has won the council.
- **The only calendar rule is a late start.** Players first stand at the Q8 election, and no Motion of No Confidence may be tabled before quarter 8 (§2.2, §2.4). Under the old rules 11% of 4-seat games ended by Q4; with these two rules, none do.
- **The pacing comes from the city instead of the calendar.** Hard Times (§4.1) follows the business cycle. A slump sours the city and lowers the election bar, which opens a window for a challenger. A boom calms it again.

### 2.4 Motion of No Confidence
- **Who may table it:** a player with 3 councillors at +20 or more.
- **The rules for tabling:**
  - the fee is ƒ150;
  - not before quarter 8;
  - not in a fourth quarter;
  - one on the agenda at a time;
  - none for 2 quarters after any No Confidence vote.
- **The vote:** as on any motion, with quorum 7, a simple majority, and a tie failing.
  - **Mood counts:** each councillor leans (75 − mood) ÷ 10 toward the motion, and 1 more against it when mood is above 75.
  - **Councillors' traits lean:** Reformer +1, Populist +2, Developer 0, Corrupt −1, Machine −3.
  - The Mayor votes his own leaning. He has no forced No and no veto.
  - The Gazette may not slant this motion.
- **If it passes,** the council elects a Mayor at that quarter-end, and 7 votes are needed.

### 2.5 Acclamation
- Seven councillors at +30 at two quarter-ends running, as today.
- It is kept, but it decided 0–1% of games [measured].

### 2.6 Money and favours
- **A cap:** lobbying, donations and Mayoral backing together are at most **ƒ200 per councillor, per player, per quarter**.
- **The top-donor bonus (+15)** goes only to a gift of ƒ100 or more, and you may give to only one side of a council race.
- **Councillors resent only a stance you declared** (−10). Sponsoring a motion counts as declaring for it.
  - Nobody is resented for being the subject of a motion, such as the target of an Investigation.
- **Bribes:** scandal +5 for each ƒ250 or part of it, and +15 for each ƒ250 to a Reformer.

### 2.7 The chairs: one lever a quarter each, used on your own turn, always public

| Company | Lever |
|---|---|
| PGZ, the Gazette | Endorse **yourself** at this quarter's election (+3 with every councillor; you must have held the chair since the quarter began), **or** slant a motion (±2), **or** print a story on a rival whose scandal is public (his Reputation −5) |
| PWW, Waterworks; GLC, Gas & Light | Defer upkeep in one ward: 30% chance of an outage there (mood −5, that ward's rent ×0.7 for a round, strike chance +25%). The chair may also petition for a rate change. |
| PTC, Tramways | Free fares for a quarter: the company forgoes its fares, mood +2, Populist councillors +5 toward you |
| FSI, Foundry; HSL, Shipping | Lock out the workers (50% chance they strike; a struck company earns nothing that quarter; mood −3), **or** settle a tenants' strike in your ward for ƒ100 of the company's cash (it ends now; mood +3; your Reputation +2) |
| MBP, the Bank | Underwrite an Infrastructure Bill: Machine and Developer councillors +2 on it; the bank earns 2% of the spend if it passes |
| CHR, Crown Heights Realty | Host the Crown Club: one at-large councillor +7 toward you this quarter |

### 2.8 The dark tools: on the telephone, on your own turn, secret unless exposed

| Call | Cost | What it does | Chance it comes out | If it comes out |
|---|---|---|---|---|
| The Mission (stir a strike) | ƒ100 | +40 points on a ward's strike chance at this close | 25% | The Gazette names you, scandal +10, and an Investigation |
| H. (arson) | ƒ200 | One level off a rival's building. His insurance pays if it was in force. | 35% | Scandal +20 and an Investigation; Gaol 2 turns if it is upheld |
| The Chief (police) | ƒ150 | Break-ins on your lots halved; the first Investigation vote against you this quarter fails | 15% | Scandal +15 and an Investigation |

- Each call can be made once a quarter.
- A rival's lot can be burnt only once a quarter, whoever pays.
- **The exposure roll is made when you call, and kept hidden from everyone, you included, until the Gazette at the quarter-end.**

---

## 3. What the simulations found, in short

**Today's politics** [measured]:
- **Land elects the Mayor.** 92–100% of councillors at +30 come from ward ownership. Money alone never got a councillor there.
- **The richest took 88–91% of Mayor wins.**
- **The biggest term in a councillor's opinion of you is negative: resentment.** Rivals lose 370–960 points a game, mostly from stances they declare as if they were free.
- **Never used by any rival:** bribes, campaigns, editorials, police payoffs, deferred upkeep, and any rent policy but Fair.
- **The city only gets happier.** Mood goes from 60 to about 75. In 2,408 games it never fell below 43, so riots never happened.

**The attacks a clever table would make** [measured]:

| Attack | Effect before the fixes | After |
|---|---|---|
| One-cent gifts to both sides of every council race | Wins 78% of games in a median 63 turns, for 38 cents | Dead (23% against a fair 25–27%) |
| Every trailing player tables motions against the leader | Stalled 35% of Q12+ elections; changed the winner in 36% of games | Stalled 23%, measured with the Q12 guard. The guard is gone (§2.3): every election needs 7 votes and there is no plurality for a gang-up to deny. Not re-measured. |
| An ally signs his ward deeds over before the vote | +8 / −0 flipped games | Gifts in the election quarter don't count. Gifts the quarter before still do (§7). |
| Secret acts read from the screens | A hidden ƒ500 bribe moved a rival's "pass odds" from 23% to 1%, and the city's bribe total showed exactly ƒ500 | Needs the LAN fixes (§6) |
| The last seat spends at the last moment | No effect from the AI sniper. 15% of wins are by one vote, which a human could exploit. | The ƒ200 cap limits it. Unproven with humans. |

---

## 4. The city gets angry, and every chair matters (approved 1 December; being built)

You approved building §2 and this section, and running a new simulation after. "The richest takes the office" is kept as natural, so the tenants' vote is dropped.

### 4.1 Mood
- **Back toward 60:** at each quarter-end mood moves a twentieth of the way back to 60, rounded (changed 1 December from a tenth).
- **Landlords move it:** each chartered ward on Gouging −1 a quarter, each on Benevolent +1.
- **Hard Times follows the business cycle** (changed 1 December, replacing a calendar schedule; figures raised the same day from −1 / −2 / −4): mood −2 at each quarter-end in a Recovery, −3 in a Contraction and −6 in a Bust; nothing in an Expansion, Boom or Overheating, where the existing boom term already lifts mood.
  - The city reads the slump from the bond market, never the hidden phase: Hard Times and the boom term follow the credit-spread multiplier already published in every quoted yield and the corporate bond yield index (×1.2 −2, ×1.3 −3, ×1.6 −6, ×0.9 the boom's +1, ×1.0 nothing), so the term tells no one more than the yields already do.
  - The mood ledger folds these terms and the pull back to 60 into one line, "the city's temper".
  - With the pull back to 60, a long slump settles the city near 20–40 before any strike, fire or outage; a boom brings it back.
- **Blame follows the landlord:** a tenants' strike that runs to its end costs the ward's charter holder −3 with every Populist councillor.
- **Riots** (mood below 20) no longer feed themselves.
- **Targets for the simulation:**
  - mood below 35 at some quarter-end in 30–60% of games that reach Q12;
  - riots in 5–25% of games;
  - median mood at Q12 between 40 and 55.
- **Measured with the figures above (1 December):** mood below 35 in about 40% of games that reach Q12, and riots in about 5%. The first figures (a tenth, and −1 / −2 / −4) were raised so that the city can turn angry.

### 4.2 Crisis cards and the council's answer
- **The card:** a strike, fire, riot, outage, Investigation or exposure that touches you opens one card.
  - It has up to three answers, each with its exact terms.
  - You answer on your own turn. Off your turn, the card waits in the Post.
- **If nobody answers by the deadline,** the crisis puts an automatic motion on the next agenda: Rent Control, a Relief Bill or a Police Budget.
  - Any player may adopt it for the filing fee and takes the credit if it passes.
- **The Relief Bill (new):** the city pays half the uninsured rebuild after a disaster or riot. It recovers that from landowners by land value, over two quarters.
  - If it passes: mood +3, and the sponsor gets Populists +5 and Machine +5.
  - If it fails: mood −2.

### 4.3 The chairs: each lever earns favour with someone

| Lever | Change |
|---|---|
| Gazette endorsement | Yourself only; you must have held the chair since the quarter began. **+5 with one at-large councillor of the chair's choosing** (changed 1 December from all five). Ward councillors answer to their wards. |
| Free fares (PTC) | Mood +2, and Populists +5 toward the chair |
| Settle a strike (FSI, HSL) | Mood +3, Reputation +2, and Populists +5 toward the chair |
| Lock out (FSI, HSL) | 50% strike, mood −3, and Developers +3 toward the chair |
| Defer upkeep (PWW, GLC) | 30% outage in that ward, mood −5. If the outage happens, the chair's Reputation −3. This is the brake on the "mood bomb". |
| Underwrite (MBP) | Machine and Developer +2 on the bill. If it passes, the bank earns 2% and Machine +5 toward the chair. |
| Crown Club (CHR) | One at-large councillor +7 (changed 1 December from +5) |

**Target:** no lever decides more than half the votes that levers decide, and each lever is used in at least 5% of games where its chair is held.

### 4.4 Rivals who play politics
- Each rival gets a political temper and a plan for the office:
  - Corran stirs unrest to force a snap election;
  - Sol uses Investigations;
  - Hollis defends the sitting Mayor;
  - Brask runs the machine.
- They value a chair by its lever, so they buy the utilities, trams and employers, not only the Gazette.
- They price their stances.

### 4.5 The defaults taken for §7
- **The Q12 guard:** no. The game is a marathon (§2.3).
- **The money fixes:** all.
- **The telephone:** prints its fixed chances.
- **Free fares:** credit Populists.
- **Ward nomination:** name the challenger and his traits.
- **The bugs:** fixed now.
- **New rules are a new rules edition (3).** Saved games from earlier editions replay under their own rules.

---

## 5. The screens (sketches)

These follow the house rules:
- facts and terms only;
- no forecasts, rankings or advice;
- actions open where you click them.

### 5.1 City Hall, the Mayoralty (new spread, pp. 53–54)

```
┌ CITY HALL · THE MAYORALTY ───────────────── p.53 ┐┌ THE BALLOT ────────────────────────────── p.54 ┐
│ Mayor Augustus Pemberton                          ││ Election of a Mayor · close of Q4 · Year 3      │
│ Ward III · Old Market · Machine, Developer        ││ ───────────────────────────────────────────────│
│ Elected at the close of Q4 · Year 2               ││ The Council's candidate  Mayor Pemberton        │
│ ───────────────────────────────────────────────── ││ You                      Reputation 58          │
│ Next Mayor election ......... close of Q4 · Yr 3  ││ Mr Brask                 Reputation 61 ·        │
│ No Confidence ............... may be tabled now   ││                          endorsed by the Gazette│
│ Public mood ................. 44 of 100           ││ Mrs Vell                 not on the ballot:     │
│ ───────────────────────────────────────────────── ││                          Reputation below 20    │
│ YOUR FIGURES WITH THE THIRTEEN   Disp.   Election ││ ───────────────────────────────────────────────│
│  I    Cllr. Hask     Populist     +31      +31    ││ Seats to win ............... 7 of 13            │
│  II   Cllr. Oduya    Reformer      −4       −4    ││                                                 │
│  III  Cllr. Marr     Developer    +12      +12    ││ Bar at today's mood (44) ... +10                │
│  …                                                ││ The Crown Club ............. You, Cllr. Vane    │
│  AL   Cllr. Vane     Corrupt      +12      +17 Club│ ───────────────────────────────────────────────│
│ ───────────────────────────────────────────────── ││ [Table a Motion of No Confidence · ƒ150]        │
│ At +30 or more toward you ......... 5 of 13       ││ [Name a challenger · Ward IV]                   │
└───────────────────────────────────────────────────┘└─────────────────────────────────────────────────┘
```

- You see only your own scores.
  - A rival's score includes his sealed scandal and secret bribes, so showing it would leak them.
  - No "votes you would get" count: that would be a forecast.
- If you chair the Gazette, your own ballot line carries an **Endorse** key.
- If you chair Crown Heights Realty, a **Host the Crown Club** line opens a picker of the five at-large councillors.

### 5.2 The telephone (dark tools)

It opens from a rival's street card, a ward, the Scandal page or an Investigation, with the right call pre-selected.

```
┌ THE TELEPHONE ─────────────────────────────── off the books ┐
│  ☎  Porthaven Central. Number, please.                         │
│  Calling about: Crane Street, Foundry Quarter (Mr Brask · Block)│
│ ──────────────────────────────────────────────────────────────│
│ (•) Ask for H. · PH-0013                              ƒ200     │
│     Burn one level off Crane Street. Insurance pays the owner  │
│     if his policy was in force before this quarter.            │
│     Chance it comes out: 35%.                                  │
│ ( ) Ask for the Mission · Docks 44                    ƒ100     │
│     Stir the tenants of the Foundry Quarter: +40 points on     │
│     its strike chance at this close. Chance it comes out: 25%. │
│ ( ) Ask for the Chief · Central 1                     ƒ150     │
│     Break-ins on your lots halved this quarter. The first      │
│     Investigation vote against you this quarter fails.         │
│     Chance it comes out: 15%.                                  │
│ ──────────────────────────────────────────────────────────────│
│ If it comes out: the Gazette names you at this quarter's       │
│ close, your scandal rises (+20) and the Council opens an       │
│ Investigation.                 [■■■■■ Hold to place the call]  │
└────────────────────────────────────────────────────────────────┘
```

- "Chance it comes out" is the fixed rule chance, like the strikebreakers' 50% today. It is never a calculated figure.
- After the call the sheet turns over to a receipt: "Paid ƒ200, on your Day Book only".

### 5.3 A crisis card (on the ward, and in the Post if it comes off your turn)

```
┌ TENANTS' STRIKE · Foundry Quarter · since round 2 of Q3 · Year 2 ─────────┐
│ The tenants of the Foundry Quarter are on strike.                          │
│ Your deeds here: Crane Street, Smelter Row. Rent Guarantee: in force.      │
│ ─────────────────────────────────────────────────────────────────────────  │
│ [Concede]                      Rent policy Fair for 4 quarters.            │
│                                The strike ends now. Reputation +2.         │
│ [Hire strikebreakers · ƒ150]   Chance the strike ends: 50%.                │
│                                Scandal +5. Mood −3.                        │
│ [Settle · ƒ100 from FSI]       The strike ends now. Mood +3.               │
│                                Your Reputation +2.        [Let it run  Esc]│
└────────────────────────────────────────────────────────────────────────────┘
```

### 5.4 Election night (the Council chamber scene gains three phases)

The phases run "Order, order" → the motions → **The wards** → **The ballot** → **The vote** → **The return**.

```
┌ ORDER PAPER · Election of a Mayor ─┐ ┌ THE RETURN ─────┐
│ Close of Q4 · Year 3                │ │ You ........ 7  │
│ Seats to win: 7 of 13               │ │ Mr Brask ... 2  │
│ ▮▮▮▮▮▮▮▮▮▮▮▮▮  (13 pips, by ink)   │ │ The Council  4  │
│ I    Cllr. Hask .......... You      │ │                 │
│ II   Cllr. Oduya ......... Council  │ │    ELECTED      │
│ III  Cllr. Marr .......... Mr Brask │ │                 │
└─────────────────────────────────────┘ └─────────────────┘
  You have 7 votes of 13. You are Mayor of Porthaven.
```

- With animations off (the default), each phase draws at once and Space moves on: three presses, no waits.
- The final Gazette's deck line names the route:
  - "Elected 7–6 at the close of Q4";
  - "after a Motion of No Confidence";
  - "by acclamation".

---

## 6. Bugs found in today's game

These need fixing whatever you decide about the Mayoralty.

| # | Bug | Where | Severity |
|---|---|---|---|
| 1 | A one-cent campaign gift makes you top donor: +15 with the winning councillor | `politics/council.ts:453` | High |
| 2 | Councillors resent players for stances they never declared, and the target of an Investigation is hit twice | `politics/motions.ts:474` | High |
| 3 | One Police Budget vote takes crime to 0 for good | `politics/motions.ts:394`, `sync.ts:90` | Medium |
| 4 | A fire policy makes a building immune to floods | `events/logic.ts:913` | Medium |
| 5 | Conceding a strike costs nothing and earns Reputation | events | Medium |
| 6 | A bribe's scandal is +5 whatever its size | `politics/index.ts:187` | Medium |
| 7 | Gouging's mood −1 a ward is not implemented, and mood never drifts back | `politics/index.ts:360` | Medium |
| 8 | Rivals declare stances as if they were free; Brask lobbies the least friendly councillor first (an ascending sort) | `ai/planner.ts:652`, `:696` | Medium |
| 9 | The donor bonus decays in the step it is paid; the Mayor tally counts bankrupt seats | politics | Low |

**At a LAN table: 18 politics leaks** (`x-politics-lan.md`). The worst:
- a motion's pass odds move when a rival bribes in secret;
- the city's bribe and payoff totals are public;
- police payoffs are visible to every player;
- the reasons for scandal are visible;
- the computer rivals read secret bribes and hidden scandal (`ai/planner.ts:683`).

**Every new secret act needs the same treatment:**
- its cost recorded under a private reason;
- the new race state stripped from other players' views;
- each player shown only his own ballot scores;
- a hired fire burning at the victim's close of business, not during the arsonist's turn, which would name him.

---

## 7. Decisions for you

1. **The Q12 pacing guard** (§2.3). Decided 1 December: no guard. Every election needs 7 votes, there is no plurality, and the game is a marathon.
2. **The fixes in §2.6–2.8** that change today's rules:
   - the ƒ200 cap;
   - the ƒ100 donor floor;
   - declared-stance resentment;
   - bribe scandal by size;
   - self-only endorsement at +3.
3. **Printing a fixed chance on the telephone** ("Chance it comes out: 35%"). It is a rule term, not a forecast, but it is new on a politics line.
4. **Free fares crediting Populists +5 to the chair.** Without it, no player has a reason to pull the lever.
5. **Ward Charter nomination** was read as "name the challenger for your ward's council seat and choose his traits". Is that what you meant?
6. **Whether to simulate the second package (§4)** before building anything, or build §2 first and add §4 after.
7. **When to fix the bugs in §6.** They apply to today's solo game too.

**1 December: a later start and an angrier city** (rules edition 3, in the engine):
- **Players first stand for Mayor at the Q8 election** (`PLAYERS_FIRST_STAND_QUARTER = 8`). The Q4 election is the council's own: the councillors elect one of themselves, and no player is on the ballot. Elections to a vacant chair before quarter 8 are the council's own too. Acclamation is unchanged.
- **No Motion of No Confidence before quarter 8** (`NO_CONFIDENCE_FROM_QUARTER = 8`). Its other rules are unchanged: 3 councillors at +20, the ƒ150 fee, not in a fourth quarter, the 2-quarter lock after a vote.
- **Mood** (§4.1): the pull back to 60 is a twentieth a quarter (was a tenth), and Hard Times is Recovery −2, Contraction −3, Bust −6 (was −1 / −2 / −4), so the city can turn angry.
- **Why:** the game is a marathon. Under the old rules 11% of 4-seat games ended by Q4.
- **Results** [measured, 420 games on the engine as built]: games over by Q4 11.3% → 0% of 4-seat games; games finished under 120 turns 21.7% → 0%; mood below 35 in 42% (4 seats) and 69% (6 seats) of games that reach Q12; riots in 5% and 23%.
- **The cost, accepted:** an angry city lowers the vote bar, so games are shorter. The median fell from 240 to 205 turns at 4 seats and from 419 to 306 at 6; the longest tenth still runs past 364 and 576. Decided 1 December: leave it as is.

**1 December, evening: the endorsement and the Crown Club** (rules edition 3):
- **The Gazette's endorsement reaches one at-large councillor of the chair's choosing, at +5** (it reached all five). **The Crown Club is +7** (it was +5). Both are now the same shape: one councillor each.
- **Why:** the endorsement decided 86% of the ballots that levers decide (target about half), because it reached five councillors and the Club one. Ten options were simulated; this is the only one at parity: endorsement 102 ballots, Club 103 (50.2%) [measured, 260 paired games]. Endings and length unchanged (Mayor / last solvent 84.6% / 14.6%; median 224 turns); the Gazette holder's win index 1.40 → 1.16; snap share of Mayor wins 48% → 56%.
- **On screen:** the endorse control lists the at-large councillors, as the Crown Club does.
- **Confirmed on the engine as built, with the improved rivals** (260 games): endorsement 92 ballots, Club 101 (top lever 52.3%, parity within sampling noise); no game over before turn 120; Mayor / last solvent 83% / 15%; median 208 turns at 4 seats, 360 at 6 [measured].

## 8. Build order, once approved

1. The §6 bugs and the LAN leaks.
2. The election, No Confidence and the money rules (§2.2–2.6), with the City Hall spread and election night.
3. The chair levers and the Boardroom page (§2.7).
4. The telephone and the dark tools (§2.8), with their privacy rules.
5. The second package (§4), if the simulation supports it.
6. The rivals' political brain.

The engine sites for each rule are listed in the scratch reports (`b-mayor-spec.md` §11, `e-recommendation.md` §9).
