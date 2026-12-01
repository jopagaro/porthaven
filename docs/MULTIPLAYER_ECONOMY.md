# Multiplayer economy: a timed table where markets pay (for approval)

30 November 2026. Nothing here is built. This supersedes the single-player focus of `docs/ECONOMY_PROPOSAL.md`.

**Where the numbers come from**
- About 24,000 headless games played this week. Every seat was an AI at `master`, which has no buffs: it only removes belief noise, randomness in its choices and lapses. It reads no hidden phase, no RNG and no rival's hidden debt.
- Five audits measured today's game: equities, credit and bonds, trading costs, deals and control, and strategies.
- Three independent designs were written and scored. The best was merged into one design, **M1**.
- M1 was played in 10,334 paired games: same seeds, lineups and seat order under each rule set.
- An adversary then attacked M1 as a table of clever humans. It ran five probes against the real engine.
- Research on how other games run markets, and a review of the LAN game's flow, were folded in.

**A caveat on every number below:** AIs underplay finance. None of them times the cycle by hand, negotiates bespoke deals, or gives things away to a friend. Read the finance results as a floor and the land results as a ceiling.

---

## 1. Short answers

### Do stocks go up?
**Yes, today they do.** But they rise on a fixed timetable, and someone who buys mid-game loses.
- **Bought at listing and held to turn 200,** an equal basket of all eight companies returned a median ×1.61. Rolled city bonds returned ×1.20 and cash ×1.00.
- **Every game starts in Expansion and runs the same cycle.** The median quarter each phase is first reached:

  | Phase | Quarter |
  |---|---|
  | Boom | Q3 |
  | Overheating | Q7 |
  | Contraction | Q9 |
  | Bust | Q13 |

- **Prices peak around Q8 at +54%** and are back near listing by Q16.
- **The cause is the price/earnings ratio.** In Overheating the cyclical P/E pins at 33, then falls to about 5 in Bust, a 6.5× swing over about six quarters. That swing explains most price movement, far more than earnings do.
- **Mid-game buyers lose.** A 4-seat player has spare cash from about Q8. A basket bought then and held 8 quarters beats bonds only 23% of the time.
- **Your feeling is right for anyone who buys when players actually have money.** What a long game shows is the crash.

### Are they worth the risk?
**Not today.**
- **Volatility:** cyclical shares swing 31–35% a year, above the 12–30% the design set.
- **The cycle can be read from public prices.** Next quarter's return is 75% predictable from the gap between price and fair value.
- **Retained earnings never reach the price.** Fair value ignores company cash, and companies keep 60% of their profit.
- **Holding more stocks loses games.** Identical rivals that differ only in their stock ceiling, at 4 seats:

  | Stock ceiling | Win share | Bankrupt |
  |---|---:|---:|
  | 0% | 33% | 67% |
  | 20% | 34% | 63% |
  | 40% | 19% | 80% |
  | 60% | 11% | 87% |

- **The reason is that land pays far more.** Shares return about 20–25% a year. A florin in deeds and buildings brings in ƒ1.8–4 of rent a year.

### Is the bond market working?
**There isn't one between players.**
- **Who buys seat bonds:** every seat bond issue goes to "the public". Other players bought 3.7% of the units.
- **Defaults:** 53% of seat-issued face value defaulted, and 78% of issuers went bankrupt, at a median 3 quarters after issuing.
- **Lending to players loses.**
  - A seat told to buy bonds wins 20 points less often than its twin.
  - Notary lenders got back 59–75% of what they lent.
- **Cost of debt:** credit decides games through how much you can borrow, not what it costs. Doubling or tripling every spread moved nothing.
- **Four defects confirmed in the code:**
  1. Defaulted bonds drop out of the bankruptcy waterfall: about 73% of claims vanish.
  2. A bankrupt issuer's bonds live on as assets the dealer still buys.
  3. Nothing enforces a bond default.
  4. The Harbourmaster gets back only 89% of what he lends.

### Which strategies win?
**One: put every florin into land, and borrow to do it.**
- **Win index** (1.0 is a fair share):
  - the leveraged land developer: 2.3–3.1 under every rule set tested;
  - the stock, bond and takeover strategies: 0.0–0.6, with bankruptcy rates of 83–97%.
- **The Mayor is a real second route:** the politician won 32–36% of 4-seat games.
- **The Monopolist** never fired in 1,120 games of today's rules.
- **Takeovers** were won constantly once companies were cheap, but the takeover player still went bankrupt 95% of the time. Control earns only the dividend.

### Is ~200 turns realistic?
**Only at 4 seats, and without a fixed ending, not reliably.**
- **Game length today** (median, 90th percentile):
  - 4 seats: 192–208 turns, p90 327–340;
  - 6 seats: about 250 turns, p90 up to 435.
- **The winner is usually known by about turn 100.** From then on the eventual winner stays the richest seat.

### Should a company be worth about 1.5 wards?
**Yes. It tested as the sensible middle.** "1.5 wards" was used for three different sizes in the audits, so here is the fixed meaning:

| Size | Company value | Wards built to zoning cap | Effect in the sims |
|---|---|---|---|
| ×0.047 (1 ward) | about ƒ1,300 | 1.0 | Best for stock paths, but AIs chair companies by accident (92–100% of games) and blocking churns (11–31 block buys a game) |
| **×0.07 (1.5 wards, proposed)** | about ƒ2,000 | 1.5 | Between the two; the Bourse is about 2× a 4-seat table's starting money |
| ×0.10 (2 wards) | about ƒ2,800 | 2.15 | Shuts the Keys route |

**Today the Bourse is worth 28× all players' money. At 1.5 wards it is ƒ15,750.**

---

## 2. The proposal: M1, said at the table

Sixteen rules, plus fixes for the holes the adversary found (§4). Everything not mentioned stays as it is.

### Land
1. **Rent ceiling.** No landing costs more than the deed's printed value at its level: the street price plus its buildings. The largest possible landing is **ƒ1,170**. Today's record is ƒ4,981.
2. **Ward levy.** A fifth of every street rent goes to the company that serves that ward. The deed prints it: "Rent ƒ120, of it ƒ24 to CHR". It is the one lever measured to help shareholders, because it turns land's rent into company earnings.
3. **No printed money.** A landlord collects only what the tenant can raise, and the rest becomes a claim in the bankruptcy. Today the Exchequer writes off ƒ1,170–1,500 a bankruptcy, which is the main source of new money.

### Clock and ending
4. **The Closing Bell.** The game ends at the close of quarter 12, and the richest player wins. A quarter is always about 16 turns: rounds and lap pay follow the solvent players.
5. **The cycle opens in a random phase:** Recovery, Expansion, Boom or Contraction, announced at the start. The Bourse no longer runs on a fixed timetable.

### The Bourse
6. **Eight companies of 100 shares, ƒ14–28 a share** (1.5 wards each). 51 shares chair a company, and 25 block it.

   | | PTC | PWW | GLC | FSI | HSL | MBP | PGZ | CHR |
   |---|---:|---:|---:|---:|---:|---:|---:|---:|
   | Listing | ƒ17.50 | ƒ21.00 | ƒ19.25 | ƒ15.75 | ƒ17.50 | ƒ24.50 | ƒ14.00 | ƒ28.00 |
   | Chair (51 at 1.2×) | ƒ1,071 | ƒ1,285 | ƒ1,178 | ƒ964 | ƒ1,071 | ƒ1,499 | ƒ857 | ƒ1,714 |

7. **What a share is worth.**
   - **The formula:** its earnings times a multiple of 7 to 16, set by the cycle, plus its slice of the company's cash.
   - **How prices follow it:** the price closes a quarter of the gap to that worth each quarter.
   - **What changes from today:** the multiple no longer runs 5 to 33, and retained cash finally counts.
8. **Trading.**
   - **When:** on your own turn only.
   - **Cost:** 1% a trade, and nothing on the Bourse square.
   - **Price impact:** every ƒ100 traded at once moves the price 1%, and a quarter of that move stays.
   - **Removed:** the bid-ask spread and the trade crowd.
9. **The Chair** sets the dividend. The Chair may also borrow up to half of the company's spare cash, against their own shares, which are locked while the loan is open.
10. **Takeovers.**
    - **The offer:** at least 10% over the market price. Anyone may top it by 5%.
    - **At the quarter-end:**
      - the public sells in step with the premium, all of its shares at a 20% premium;
      - every holder gets a Tender / Hold card.

### Credit: a bond market between players
11. **Ask the table.**
    - **The request:** name a sum, a term (4 or 8 quarters) and any pledge, worth at most twice the loan.
    - **The bidding:** the others bid a rate, and the lowest bid wins.
    - **If nobody bids,** the Bank lends at its rate, within its limit.
    - **Selling on:** notes and city bonds can be sold on through the Notary.
12. **Repayment.** Every loan is repaid in equal quarterly instalments. Miss two, and the pledge is the lender's.
13. **Usury.** No player charges more than 6% a quarter. The Harbourmaster is paid first after secured lenders.
14. **City bonds** sell in ƒ100 units at the posted yield, and the Exchequer buys them back at 2% under their value.

### Winning outright
15. **Mayor.** You need six councillors who each favour you at +30 *and* by 10 points more than anyone else, at two quarter-ends running.
16. **Keys of the City.** Six Keys at two quarter-ends running wins, and this replaces the Monopolist.
    - A Ward Charter is one Key.
    - A chair is two, but only while no rival holds 25 shares of that company.

### Moved to an optional "Full Exchange" rules setting
- **Market tools:** shorts, margin, the opening bell and rumours.
- **Oversight:** the Bourse Commission and the insider rule.
- **Issues:** seat and corporate bonds, and IPOs.
- **Takeover defences:** poison pills, injunctions, white knights and squeeze-outs.
- **The Monopolist.**

Shorts and rumours were never used in about 1,100 games. Margin is how Lucky turned borrowing into shares.

---

## 3. What M1 does (4 seats, paired against today's rules)

| | Today | M1 |
|---|---:|---:|
| Game length, median / p90 turns | 192 / 327 | **187 / 191** |
| Game length at 6 seats | 250 / 435 | **210 / 215** |
| Largest landing, × starting cash, median / p90 | 1.67 / 2.72 | **0.44 / 0.58** |
| Bankruptcies a game | 2.9 | 1.3 |
| Money printed per bankruptcy | ƒ1,173 | **ƒ8** |
| Money supply change a year | +33% | −14% |
| Company total return a year (median) | 14.6% | **25.9%** |
| Share volatility a year | 26% | **19%** |
| Company-games that lose money | 13% | 8% |
| Equal basket over the game, median (p10) | ×1.77 (×1.12) | **×2.05 (×1.34)** |
| Basket beats rolled city bonds | 82% | **95%** |
| Finance strategies going bankrupt | 88% | **29%** |
| Loans funded by another player | 0 | 20% (38% at 6 seats), at about 8.5% a year |

**Win index by strategy at 4 seats** (1.0 is a fair share):

| | Today | M1 |
|---|---:|---:|
| Leveraged land | 2.21 | 1.59 |
| Land | 1.71 | 1.23 |
| Balanced | 1.75 | 1.55 |
| Politician | 1.32 | 1.04 |
| Financier | 0.61 | **1.20** |
| Lender | 0.50 | **1.02** |
| Keys (chairs) | 0.36 | 0.66 |
| Holder | 0.36 | 0.54 |
| Trader | 0.18 | 0.18 |

**Equity appetite now pays, a little.** A rival that keeps 40% in shares now does 4 points better than one keeping 20%. Today it does 12 points worse.

**How the rivals move:**
- **Corran** (equity on margin) falls from 1.40 to 0.40.
- **Hollis** (the lender) rises from 0.45 to 1.25.

**The cycle's opening phase sets the return a year:**

| Opening phase | Company return a year |
|---|---:|
| Recovery | 35% |
| Expansion | 31% |
| Contraction | 20% |
| Boom | 13% |

---

## 4. What still doesn't work

### Land still wins head-to-head
- **Head-to-head:** two copies of each finance strategy against two pure developers, where 50% would be even.

  | Strategy | Win share |
  |---|---:|
  | Holder | 12% |
  | Keys | 13% |
  | Financier | 28% |
  | Lender | 32% |
  | Balanced | 37% |

- **At 6 seats** leveraged land is still 2.6.
- **Raising the levy to 30%** gains holders and Keys about 5–14 points (inside the noise), and cuts 6-seat land from 2.63 to 1.93.
- **No rule set tested reaches parity.** Humans who time the cycle and make deals should do better than these AIs.

### The instant wins are now too rare, and they go to the leader
- **How often they fire:** 93–95% of games end at the Bell. Keys ended 0–4% and the Mayor 0–6%.
- **Who wins them:** 41 of 48 Keys wins and 37 of 40 Mayor wins went to whoever was already richest.
- **Why:** a 25-share block costs ƒ350–700, earns 26% a year, and can be sold to the raider. So it is an investment, not a cost.
- **Options to test:**
  - a blocked chair still counts 1 Key;
  - or a block needs 34 shares;
  - and a Mayor margin of 5 points, not 10.

### Holes a clever table would use
The AIs never found these. Five are **bugs in today's engine** and should be fixed whatever is decided.

| # | The hole | Status | Fix |
|---|---|---|---|
| 1 | **Untaxed gifts.** Cash and deeds pass between players for the ƒ10 + 1% registration fee alone. A probe moved ƒ1,500 and a Crown Heights deed with 0 gift tax. Under a Bell, a trailing player could hand the win to a friend in 26% of 4-seat games and 58% of 6-seat games. | Bug today (probe) | Value both sides of every deal. Outside a ±25% band, the favoured side pays half the gap. No new contracts in the last quarter. |
| 2 | **Strip the pledge.** A borrower demolishes the buildings on a pledged deed, keeps the 50% refund, and leaves the lender a bare lot. This works on Bank loans too. | Bug today (probe) | One check: a pledged deed's buildings can't be demolished. |
| 3 | **A rescue launders a pledge or gives cash away.** A friend "rescues" a seat in shortfall for ƒ10 and takes its pledged deeds, or pays ƒ1,500 for nothing. | Bug today (probe) | A rescue must be priced within 75–125% of what it takes, and a pledged deed moves only with its loan. |
| 4 | **Borrow, give it away, default.** | Bug today | At receivership, reverse transfers made below 75% of value in the last two quarters. |
| 5 | **Immunity pact.** Two landlords sign mutual rent waivers with no expiry. The top two landlords pay each other a median ƒ2,492 a game, 29% of all rent. Auction rings ("never bid against me") are enforceable too. | Allowed today (probe) | In competitive multiplayer, refuse rent waivers and no-bid clauses between active players. |
| 6 | **Hunting the second bankruptcy.** Under the "half the table bankrupt" ending, 35% of 4-seat games ended that way, and the Q8 leader won 82% of them. | M1 rule | Drop the half-table ending at 4 seats (keep it at 5–6), or arm it only from Q10. This needs a test. |
| 7 | **Bell accounting.** Buildings count at cost × land value although they sell for half. A ƒ1,000 estate deed bought at its 40% reserve books +ƒ600. City bonds count at face while they trade below it. A note in default counts as 0 to the lender but is still owed by the borrower. | M1 rule | Count buildings at cost (no land value), bonds at the Exchequer's bid, and notes the same on both sides. Raise the estate reserve to 75%. |
| 8 | **Claw-back evasion.** The landlord spends a fatal landing before the debtor's bankruptcy. | M1 rule | Collect `min(rent, cash)` and record the rest as an unpaid claim. Nothing is ever clawed back. |

**What held:**
- **The market core survived every pump, front-run and bear raid:**
  - linear price impact with no trade crowd;
  - own-turn trading;
  - the 7–16 multiple;
  - the printed rent ceiling;
  - tenders priced on the market.
- **Pumping before the Bell** gains at most about ƒ50–150 over a whole quarter.
- **A bear raid** on a rival's holding costs the raider about as much as it costs the rival.

---

## 5. LAN fairness (the flow review)

1. **The next price move leaks to every browser.**
   - Each company's pre-drawn next tick (`nextNoiseE9`) is sent to every player, and no screen shows it.
   - Anyone with the developer console can see where every stock goes next.
   - **Confirmed in `server/src/redact.ts`.**
   - **Fix:** strip it before sending, a one-line change.
2. **The slip's price isn't guaranteed.** Orders carry no price limit, yet the slip says "exact". Own-turn trading (rule 8) removes most of this. The fix is to refuse the order when the price has moved and show the new price in place.
3. **News is a race.** Whoever skips animations first trades first. Own-turn trading removes this too.
4. **The last player of a quarter closes the market.** Fix: a visible closing bell of about 12 seconds each quarter.
5. **Exact cash can be worked out from the public journal.** You decide: make cash public, or hide payment amounts.
6. **Defences disappear off-turn.** Show them greyed out instead. Tenders are public as they happen, which rewards last-moment tendering. Fix: sealed until the quarter-end.
7. **Every off-turn decision needs a clock** (sealed bids, rescues, loan bids, Tender / Hold) so nobody can stall the table.

---

## 6. Decisions for you

1. **A timed multiplayer game.** The Bell at Q12 replaces "last solvent wins". This is recommended for LAN play, and solo can stay untimed.
2. **Company size:**
   - 1.5 wards (×0.07) or 2 wards (×0.10);
   - 100 shares ("51 chairs, 25 blocks", ƒ14–28) or 500 shares (ƒ2.80–5.60, tested more).
3. **The ward levy:** 20%, 30% or none.
4. **Keys of the City** in place of the Monopolist, and how hard blocking is.
5. **The half-table ending:** off at 4 seats, or only from Q10.
6. **The rent ceiling:** printed on the deed (crisper) or at assessed value (tested earlier).
7. **Cash visibility at a LAN table:** public, or hidden properly.
8. **What moves to the optional Full Exchange.**

## 7. Proposed build order

1. **Today's bugs, whatever you decide:**
   - the noise leak;
   - pledge demolition;
   - rescue pricing;
   - deal valuation for gifts;
   - the four bond and Harbourmaster defects.
2. **Market core:**
   - the 7–16 multiple with company cash in fair value;
   - the random opening phase;
   - own-turn trading with linear impact;
   - the price check on the slip.
3. **Table shape:**
   - the Bell and the rescaled clock;
   - the rent ceiling;
   - no printed money (unpaid-claim form);
   - company resize;
   - the levy.
4. **Credit:**
   - Ask the table;
   - instalments and pledges;
   - the usury cap;
   - city bonds in ƒ100 units.
5. **Win paths:**
   - Keys and its blocking;
   - the contested Mayor;
   - Bell accounting;
   - the Full Exchange setting.
6. **A second adversary pass and a paired re-run** with all fixes in.

**Sources:**
- Reports: `/private/tmp/claude-501/-Users-johnpaulroche-coding-projects-monopoly/4cff17d3-95a5-4875-9eb2-2a511760b806/scratchpad/deep/`
  - `m1-equities.md` to `m5-strategies.md`
  - `d-exchange.md`, `d-table.md`, `d-paths.md`
  - `merged.md`, `sim-results.md`, `critique.md`
  - `x-precedents.md`, `x-lan-flow.md`
- The scratchpad is temporary. Sim code is in `packages/sim/src/mp-*.ts` (uncommitted).
