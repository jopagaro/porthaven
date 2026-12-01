# Economy proposal — cheaper shares, no knockout landings (for approval)

30 November 2026. Nothing here is built yet. Sources: a replay of the last solo game, two catalogues of every mechanic,
and 8,148 simulated games (`packages/sim/reports/rescale-2026-11-30.md`). The full catalogue of non-money mechanics is in
`docs/MECHANICS_CATALOGUE.md`.

## 1. How "Lucky" Corran got so rich

The last game ran to turn 155, Q11. At the end:

| Seat | Net worth |
|---|---|
| Lucky | ƒ16,613 |
| You | bankrupt (−ƒ1,529) |
| Vell | bankrupt |
| Ashgrove | bankrupt since turn 111 |

- **What won the game was Crown Heights, not stocks.**
  - Lucky picked up Crown Terrace (37) when Ashgrove went bankrupt and bought Sovereign Parade (39).
  - He built both streets to Tower by turn 148, paying for it partly with borrowed money: ƒ2.8k of margin loans, ƒ1.4k of bonds and a term loan.
  - Crown Terrace's rent was ƒ35 base × 80 (Tower) × 1.4 (overheating) × 1.2 (land value) = **ƒ4,712 a landing**. Sovereign Parade's was ƒ4,981.
  - A lap of the board pays ƒ150, so one landing cost about 31 laps.
- **Two landings ended it.** Vell landed on Crown Terrace on turn 150 and you on turn 152. Both were bankrupt by turn 154.
- **Over half that windfall was money the bank created.** A seat that goes bankrupt mid-rent still pays the full rent: the Exchequer fills the hole (`banking/insolvency.ts`, `banking:writeOff`).
  - Vell could not cover ƒ3,646 of the ƒ4,712, and you ended ƒ1,839 short.
  - So about ƒ5.5k of Lucky's ƒ9.4k windfall came from the bank.
- **His shares were where the money went, not where it came from.**
  - He bought about ƒ13k of shares, including 69 MBP at about ƒ107 in the last two turns.
  - At the end they were worth roughly what he paid, and dividends totalled ƒ245.
  - Shares were still two-thirds of his assets, because his AI personality buys stocks up to **80% of net worth** and borrows to do it (`packages/ai/src/planner.ts`).
- **Scale today:**
  - Shares cost ƒ40–110, with 500 per company. The market is worth about ƒ225k, 28 times all the players' money.
  - Lots cost ƒ60–370, and the whole board costs ƒ5.6k.
  - One share costs about as much as a Docks street.

## 2. The proposal: four rules

Each rule was tested alone and in combination on paired seeds. All figures below are for 4 seats with Magnate rivals.

| | Today | With all four rules |
|---|---|---|
| Biggest rent in a game (median / p90) | 1.7× / 3.0× starting cash | 0.8× / 1.0× |
| Games whose last bankruptcy followed a rent ≥ ƒ2,000 | 60% | 4% |
| Stocks as a share of a seat's assets | 22% | 13% |
| Money supply growth a year | 33% | 4% |
| Median game (p90) | 17 quarters (28), 215 turns | 18 quarters (28), 267 turns |
| Stalled / unfinished | 7% / 0% | 8% / 0% |

At 6 seats, unfinished games fall from 7% to 0% and stalls from 18% to 0%, though only 28 games were played per row. The leverage profile still holds: "no debt" is the worst policy, and debt is not "always right".

### Rule 1. A landing never costs more than the property is worth
- **The rule:** rent per landing is capped at the deed's assessed value (land + buildings at today's land value). Below the cap, everything works as now: the ladder, the cycle, rent policy.
- **Your game:** Crown Terrace would have charged about **ƒ1,380** rather than ƒ4,712.
- **The deed would show it plainly:** "Rent ƒ1,380 (capped at the deed's value)".
- **Why 1× and not more:** a cap at 1.5× or 2× still preceded half of all game-ending bankruptcies. Only 1× removes the knockout.
- **Its catch:** on its own, this cap makes games drag (stalls rise from 7% to 21%). Rule 4 fixes that.
- **To decide:** the cap rides on land value, so long or 6-seat games loosen it, and landings of ƒ2,400–2,900 appeared after Q40. Capping on what was paid (land + buildings) *without* land value is simpler and tighter, but it hasn't been simulated yet.

### Rule 2. Porthaven's companies are town-sized: a share costs a few florins
- **The rule:** every company is one tenth its present size (earnings, cash and linked revenues ÷10), with the same 500 shares.
  - Shares become **ƒ4–11**, so MBP is about ƒ10.70 and 10 shares cost about ƒ50.
  - A company is worth about ƒ2–5k, the size of a ward.
- **It also nearly stops the money supply growing:** 33% a year falls to 4%. The companies' growing cash was the main source of new money.
- **A plain 10-for-1 split was tested too:** it changes only the price tag, and every result stayed the same as today.
- **To decide:** control of a company now costs about **ƒ1,400** instead of about ƒ17k.
  - That makes takeovers and the Monopolist victory reachable, which today never happen.
  - It is a real change to the game and needs a look before it ships. Manipulation also becomes cheaper, so the Bourse Commission must bite.

### Rule 3. Rivals keep shares to about a third of their worth
- **The rule:** the AI's equity ceiling falls from 80% of net worth to 35%. A human can still hold as much as they like.
- **Why it's needed:** this is the lever that actually shrinks portfolios. Cheap shares alone barely did, because the AIs simply bought more of each company.

### Rule 4. The quarter clock and the lap pay follow the players still in the game
- **The rule:** rounds per quarter = 16 ÷ solvent seats (2–8), and lap pay = ƒ300 × solvent seats ÷ 8.
- **Why it's needed:** it was the best option in the earlier stall study, and it is what keeps Rule 1 from dragging games out.
- **The current rule:** the clock and lap pay stay sized to the starting seat count after bankruptcies.

### Tested and rejected
- **Clamping the market multipliers** (cycle × land value × policy etc. to 0.6–1.5): ƒ4,200 landings were still possible. The ×80 ladder is the problem, not the multipliers.
- **A flatter ladder** (Tower ×45 or ×30): it also cut ordinary rents. Games dragged, with stalls rising to 20–31%.
- **A ƒ200 lap:** more stalls and bigger winners, with the knockout rent unchanged.

## 3. Recommended next, not yet simulated

- **No bank-created money on bankruptcy.** What a bankrupt seat owns goes to the creditor they couldn't pay, after the lenders take their security (the Monopoly rule). The unpaid part is lost, not printed.
  - This removes the ƒ5.5k Lucky was handed, most of the sealed lot sales after each bankruptcy, and a deadlock bug.
- **Receivership on negative net worth at two quarter-ends.** This ends "zombie" seats that are broke on paper but still play.
- **Cap rule 1 on land + buildings at cost** (no land value), as above.
- **A ward where you hold 2 of its 3 streets pays rent ×1.5.** Today, without trading between players, wards rarely complete in family games, and only 21% of them finish by Q120.
- **No opening bell or margin in the default rules,** and shorts and rumours moved to an optional "Full Bourse" rules setting.
  - Shorts and rumours were never used in about 1,100 simulated games.
  - Margin is the channel that turned Lucky's borrowing into shares.

## 4. The rest of the money mechanics: what each researcher would pick

One line per mechanic; problems and alternatives are in the catalogue.

**Land and rent**
- **Auctions:** AI bids should value a deed on the rent it will earn. Rivals happily sell Ashgrove a ward's last street, and he wins 57–75% of games.
- **Charters:** rent ×1.5 on 2 of 3 streets. A "ground rent" deal template lets the seller of a ward's last street keep 10% of its rent.
- **Building and zoning:** a zoning variance for a fee (one extra build cost) instead of a council vote. Stalled survivors sit at the zoning caps, Tenement or Block.
- **Land value:** each quarter, land value drifts back toward normal (5% of the gap). This stops the runaway rises and the blight that never lifts. Drop the gentrified ×1.1, which counts land value twice.
- **Land tax:** "rates" on rental value (assessed value + 4 × current rent).
  - A Crown Tower pays about ƒ200 a quarter, not ƒ14.
  - The Assessor's choice becomes 8% of net worth, minimum ƒ150.
- **Trams:** fares follow the cycle, as rent does. Low priority.
- **Utilities:** the operating company pays the royalty, cut to 10%. Today it is new money, about as much as the lap pay.

**Credit**
- **Mortgages:** a 10% redemption fee, and the spread follows the cycle.
- **Loans and ratings:** fix the yields first; then the covenant should bite at BB.
- **Harbourmaster:**
  - an unpaid final note sends you into receivership;
  - a smuggling crate pays ƒ50–150 (today ƒ150–400, more than 40 landings on a Docks lot).
- **Bonds:** fold seat bond issues into the MBP loan desk; seats stop buying bonds in the default rules.

**Bourse**
- **Dividends:** one Gazette line a quarter instead of about 7 notices.
- **Takeovers:** under rule 2, takeovers become reachable with no other change. A floated ward (IPO) becomes a "ward debenture": the public buys a share of a ward's rent for some quarters.

**Endings**
- **Victory:** when half the table is bankrupt, the richest wins. This matches the eventual winner 88–96% of the time. It needs deeds valued at the greater of their assessed value and one visit's rent.

## 5. Outside money: the five that matter most

Full catalogue: `docs/MECHANICS_CATALOGUE.md`.

1. **Trading that happens.**
   - A Ward Consolidation Petition through the Council.
   - Rivals offering humans swaps and counter-offers instead of a silent "No".
2. **A table that ends.**
   - 4 chairs by default.
   - Rule 4.
   - An optional Closing Bell at the second bankruptcy (88–96% the same winner).
3. **A fair default opponent.** A cautious human wins about 1% against the default trio.
4. **Everyone sees what happened.**
   - The Day Book.
   - Cards, Court results and motions shown to all.
   - The Clerk's 52 memos wired up.
5. **A Council a family can follow.**
   - A filtered Docket: about 160 lines down to about 40.
   - Commission bids for auctions.
   - The Assessor defaults to the flat fee, which removes about 40 interruptions a game.

**Never fires today:**
- the Monopolist victory;
- the perks (none are implemented);
- insurance;
- Gaol appeals and the pardon;
- the Harbourmaster's favours;
- the rent policy;
- shorts, rumours, IPOs and takeovers.
