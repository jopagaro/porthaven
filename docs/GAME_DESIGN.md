# LIEN & LEDGER
### A game of property, paper and peril in the Free City of Porthaven

> **Design document v2.** Working title. This is an original property-trading game:
> you buy a city one deed at a time, but the city also has a stock exchange, a
> banking system, a city council, regulated utilities, a loan shark, and a court
> that enforces every contract you sign.
>
> v2 keeps everything from v1 and turns each open-ended idea into concrete,
> playable rules with numbers. **Every number here is a starting value.** They
> will be tuned by the simulation harness (§21, Phase 1) before anyone plays.
>
> **Finance math:** `docs/ECONOMY_MATH.md` is the **canonical** specification for
> every financial formula: bond pricing, yields, amortisation, credit spreads, margin
> and money-conservation invariants. The finance formulas in this document are
> summaries. Where the two disagree, ECONOMY_MATH.md wins.

**Contents**
0. Design pillars · 1. Setting · 2. The board · 3. Turn structure & the Quarter Clock ·
4. Economy simulation · 5. The Bourse · 6. Debt & credit · 7. The Harbourmaster (loan shark) ·
8. Conditions, the Gaol & the Infirmary · 9. City Council · 10. Utilities in depth ·
11. Tenants, labour, crime & insurance · 12. Reputation & scandal · 13. Contracts ·
14. Court of Chancery · 15. Insolvency & liquidation · 16. Players, AI rivals & the min–max system ·
17. Cards & events · 18. The living city map · 19. Aesthetic bible · 20. Technical architecture ·
21. Roadmap · 22. Risks · 23. Open decisions

---

## 0. Design pillars

1. **The city is the board.** Every square is a real piece of Porthaven: a street, a
   utility franchise, a tram line or a ministry. Owning the city means owning its land,
   its utilities *and* its council votes.
2. **Paper is power.** Cash is only one asset. Deeds, shares, bonds, loans, liens,
   options and contracts are all first-class objects you can hold, trade, pledge and
   sue over.
3. **Debt is the engine.** Leverage is how you win big, and it is also how you lose
   everything. Interest compounds every quarter, ratings move, and creditors call in
   loans.
4. **Every promise is enforced** (if you register it). Players can write any deal. The
   engine escrows it, executes it and, if someone breaches, sends it to court.
5. **The desk is the interface.** You never see "menus". You see a civil servant's
   desk: a ledger, an in-tray, a rubber stamp, a ticker machine, a telephone and a
   typewriter.
6. **Solo first, eight seats always.** The simulation always runs with 8 seats.
   Humans fill some of them and AI magnates fill the rest. Solo play is a full game,
   and multiplayer just swaps AIs out for people.
7. **The city remembers.** *(new)* Every decision leaves a visible mark on a living
   pixel-art map: towers rise, wards blight, trams run, fires burn.

---

## 1. Setting

**The Free City of Porthaven**, a fictional harbour city-state in a 1920s–1960s
dieselpunk register. It has a Ministry of Commerce, a Bureau of Deeds, a Bourse (stock
exchange), a Central Bank (the *Exchequer*), a commercial bank (the *Merchant Bank of
Porthaven*), a 13-seat City Council, a police force of questionable loyalty, and a
harbour run at night by a man everyone calls **the Harbourmaster**.

- **Currency:** the Florin (`ƒ`). Banknotes are engraved, numbered and signed by the
  Comptroller. The engine stores all money as whole florins (`Int64`).
- **Time:** one fiscal **quarter** is a fixed number of rolls (see §3.1, the Quarter
  Clock), and four quarters make a year. Interest, dividends, earnings, elections and
  taxes run on this calendar.
- **Tone:** dry bureaucratic humour, with forms in triplicate, memos from ministries,
  newspaper headlines and the occasional scandal. Violence is period-noir and
  off-screen: a fedora, a shadow, a typed note saying *"Mr. Harbourmaster sends his
  regards."* Nothing gory, ever.

---

## 2. The board — 40 squares, 8 wards

The city is drawn as a ring of 8 wards plus the utilities and civic buildings between
them. **21 streets, 4 tram lines, 3 utility franchises on the board** (a fourth, the
Power Station, is built off-board by council bill), **6 card squares, 2 tax squares,
4 corners.**

### 2.1 Square list

This is the canonical board, shared with `docs/art-direction.html`.

| # | Square | Type | Ward |
|---|---|---|---|
| 0 | **Customs House** | Corner: Start. Collect the stipend when you pass or land. | — |
| 1 | Wharf Row | Street | 1 · The Docks |
| 2 | Gazette | Card | — |
| 3 | Chandler's Lane | Street | 1 · The Docks |
| 4 | Assessor's Office | Income tax | — |
| 5 | **Harbour Tramway** | Tram line | — |
| 6 | Tanner's Yard | Street | 2 · Tannery Hill |
| 7 | Ministry Memo | Card | — |
| 8 | Hide Street | Street | 2 · Tannery Hill |
| 9 | Lime Kiln Road | Street | 2 · Tannery Hill |
| 10 | **Debtors' Gaol** | Corner: Gaol / just visiting | — |
| 11 | Corn Exchange | Street | 3 · Old Market |
| 12 | **Porthaven Waterworks** | Utility | — |
| 13 | Fishmonger's Row | Street | 3 · Old Market |
| 14 | Guildhall Lane | Street | 3 · Old Market |
| 15 | **Market Tramway** | Tram line | — |
| 16 | Bellows Street | Street | 4 · Foundry Quarter |
| 17 | Gazette | Card | — |
| 18 | Anvil Row | Street | 4 · Foundry Quarter |
| 19 | Smelter's Way | Street | 4 · Foundry Quarter |
| 20 | **The Bourse** | Corner: free trading floor (0% commission this turn) + draw a Market Tip | — |
| 21 | Lock Street | Street | 5 · Canal District |
| 22 | Ministry Memo | Card | — |
| 23 | Barge Walk | Street | 5 · Canal District |
| 24 | **Gas & Light Co.** | Utility | — |
| 25 | **Canal Tramway** | Tram line | — |
| 26 | Scholar's Gate | Street | 6 · University Heights |
| 27 | Observatory Rise | Street | 6 · University Heights |
| 28 | **Telephone Exchange** | Utility | — |
| 29 | Lyceum Crescent | Street | 6 · University Heights |
| 30 | **Court of Chancery** | Corner: go to court (see §14.7) | — |
| 31 | Consulate Square | Street | 7 · Embassy Row |
| 32 | Legation Walk | Street | 7 · Embassy Row |
| 33 | Gazette | Card | — |
| 34 | Ambassador's Mile | Street | 7 · Embassy Row |
| 35 | **Heights Tramway** | Tram line | — |
| 36 | Ministry Memo | Card | — |
| 37 | Crown Terrace | Street | 8 · Crown Heights |
| 38 | Luxury Levy | Tax: ƒ100 + ƒ25 per Tower you own | — |
| 39 | Sovereign Parade | Street | 8 · Crown Heights |

The board totals 4 corners, 21 streets (wards 1, 5 and 8 have 2 streets; the others
have 3), 4 tram lines, 3 on-board utilities, 6 card squares and 2 tax squares.

**Off-board locations:**
- **the Power Station:** a fourth utility franchise, built at the harbour's edge
  when the council passes the Power Station Bill, then auctioned
- **the Infirmary** (§8.3)
- **the Harbourmaster's Warehouse** (§7)
- **the Council Chamber** (§9)
- **the Bureau of Deeds** (§13)

### 2.2 Prices, rents and build costs

| Ward | Tier | Streets | List price | Base rent | Build cost per level | Mortgage value |
|---|---|---|---|---|---|---|
| 1 · The Docks | industrial | 2 | ƒ60 | ƒ4 | ƒ50 | ƒ30 |
| 2 · Tannery Hill | industrial | 3 | ƒ100 | ƒ6 | ƒ50 | ƒ50 |
| 3 · Old Market | working | 3 | ƒ140 | ƒ10 | ƒ100 | ƒ70 |
| 4 · Foundry Quarter | working | 3 | ƒ180 | ƒ14 | ƒ100 | ƒ90 |
| 5 · Canal District | merchant | 2 | ƒ220 | ƒ18 | ƒ150 | ƒ110 |
| 6 · University Heights | merchant | 3 | ƒ260 | ƒ22 | ƒ150 | ƒ130 |
| 7 · Embassy Row | premium | 3 | ƒ300 | ƒ26 | ƒ200 | ƒ150 |
| 8 · Crown Heights | premium | 2 | ƒ350 | ƒ35 | ƒ200 | ƒ175 |

The **last street of each ward** (highest square number) costs **+ƒ20** and has
**+ƒ2** base rent. Mortgage value is always 50% of list price.

**Worked example — Wharf Row** (matches the deed card in the art-direction page):

| Item | Value |
|---|---|
| Price | ƒ60 |
| Rent, Lot | ƒ4 |
| Rent, Lot with Ward Charter | ƒ8 |
| Rent, Terrace | ƒ20 |
| Rent, Tenement | ƒ60 |
| Rent, Block | ƒ180 |
| Rent, Tower | ƒ320 |
| Build cost | ƒ50 per level |
| Mortgage | ƒ30 |

**Tram lines:** ƒ200 each. Landing fee is ƒ25 / ƒ50 / ƒ100 / ƒ200 for 1/2/3/4 lines
owned.

**Utilities:** ƒ150 each (see §10 for income).

### 2.3 Development ladder

| Level | Name | Build cost | Rent multiplier (× base) | Usage weight (utilities) |
|---|---|---|---|---|
| 0 | Lot | — | ×1 (×2 with Ward Charter) | 0 |
| 1 | Terrace | 1 × ward build cost | ×5 | 1 |
| 2 | Tenement | 1 × ward build cost | ×15 | 2 |
| 3 | Block | 1 × ward build cost | ×45 | 4 |
| 4 | Tower | 1 × ward build cost | ×80 | 6 |

**Rent actually charged:**
```
rent = base × devMult × cycleRentMult × LVI(ward) × rentPolicyMult × (1 − crime×0.02) × rentControlFactor
```
(all of these are defined below). It is rounded to the nearest ƒ1, with a minimum of
ƒ1. The deed card shows the *printed* rent, where every modifier is 1.0.

**Rules:**
- **Ward Charter:** you must own all streets of a ward, unmortgaged, to develop. An
  undeveloped Lot in a chartered ward pays double rent.
- **Even building:** no street may be more than one level above another in the same
  ward.
- **Construction takes one turn.** Scaffolding appears on the map, and the building
  collects rent from your next turn onward.
- **Demolition / sale back to the city:** 50% of build cost per level.
- **Zoning caps** (the highest level allowed without a council variance):

| Wards | Starting zoning cap | Flavour |
|---|---|---|
| 1–2 (Docks, Tannery) | Tenement | industrial zoning |
| 3–5 (Market, Foundry, Canal) | Block | commercial zoning |
| 6–8 (University, Embassy, Crown) | Tenement | "historic character" — the rich resist towers |

  A **Tower always requires a Zoning Variance** (§9.6), in every ward.

### 2.4 Land Value Index (LVI)

Each ward has an `LVI` that starts at **1.00**. Its range is **0.40 – 2.50**. It is
updated each quarter:
```
ΔLVI% = cycleDrift
      + 1.0 × (new building levels in ward this quarter, cap +5)
      − 3.0 × (foreclosures in ward this quarter)
      − 0.3 × crime(ward)
      − 4.0 if Blighted
      + one-off bill effects (e.g. tram extension +5, rent control −10)
```
- **Assessed value** of a property = (list price + total build spend) × LVI. This
  drives land tax, mortgage value, credit limits and liquidation reserves.
- **Blighted** (LVI < 0.70, or ≥ 2 foreclosures within 4 quarters): crime +1 per
  quarter, rents ×0.85, and boarded windows on the map.
- **Gentrified** (LVI > 1.50): crime −1 per quarter, rents ×1.10, public mood −1 per
  quarter ("displacement"), and trees and awnings on the map.

### 2.5 Utilities and tram lines (summary)
Four utility franchises: **Waterworks, Gas & Light, Telephone Exchange, Power
Station** (Power is off-board and only exists once the council passes the Power
Station Bill). Four **tram lines** form
the transit network. Utilities are regulated monopolies: their tariffs need council
approval, they carry upkeep obligations, and their franchises come up for renewal.
Full rules are in §10.

---

## 3. Turn structure & the Quarter Clock

### 3.1 The Quarter Clock (how time scales with seat count)
A quarter always contains about **16 rolls** in total, so the flow of rent and income
per quarter stays the same whatever the number of players.

```
roundsPerQuarter = clamp(round(16 / seats), 2, 8)
```
| Seats | 2 | 3 | 4 | 5 | 6 | 7 | 8 |
|---|---|---|---|---|---|---|---|
| Rounds per quarter | 8 | 5 | 4 | 3 | 3 | 2 | 2 |

The **Customs House stipend** scales so each seat's *stipend income per quarter* is
about the same:
```
stipend = ƒ300 × seats / 8      (rounded to ƒ10)
```
2 seats → ƒ80, 4 → ƒ150, 6 (solo default) → ƒ230, 8 → ƒ300.

### 3.2 Starting conditions
- **Everyone starts equal:** **ƒ2,000 in the bank and nothing else.** No deeds, no
  shares, no debts. Backgrounds (§16.3) apply only in solo games against AI.
- **Nothing is locked.** Every system (the Bourse, loans, bonds, shorting, contracts,
  the Council) is open from the first turn. Some actions have natural requirements,
  such as needing a full Ward Charter to IPO, but nothing has a time gate.
- **Credit rating:** BBB.
- **Reputation:** 50. **Scandal:** 0.
- **Economy:** starts in *Expansion*, base rate 4%.

### 3.3 A single turn
1. **Morning post (in-tray).** Contracts due, loan statements, court summons, council
   agendas, news and Harbourmaster notes.
2. **Desk phase (free actions, any order):** trade stocks; take or repay loans;
   mortgage or redeem deeds; draft, register or sign contracts; lobby councillors;
   table motions; file lawsuits; develop property; buy insurance; hire bodyguards.
   - In **multiplayer**, the Bourse and the Notary's desk stay open to everyone
     while the active seat plays its turn; everything else waits for your own
     desk (§3.7).
3. **Roll.** Two dice. Doubles roll again, and three doubles in a row sends you to the
   Gaol for "irregular accounting".
4. **Resolve the square:** buy, auction, pay rent, draw a card, pay tax, go to court,
   trade at the Bourse.
5. **Close of business:** contract triggers fire, margin calls resolve, Harbourmaster
   escalation steps, conditions tick down, and any seat with negative cash enters the
   **shortfall** procedure (§15).

### 3.4 Buying and auctions
- Land on an unowned square and you may buy it at its list price.
- **Declined purchase → English auction.** Opening bid **50% of list**, minimum
  increment ƒ10. All seats may bid, including the one who declined. Multiplayer uses a
  10-second "going, going, gone" clock that resets on each bid. No reserve.
- **AI bidding:** each AI bids up to its valuation
  ```
  V = list × LVI × 1.6 (if it completes a charter for the AI)
               × 1.3 (if it blocks a rival's charter)
               × personalityMult × min(1, cash / (3 × list))
  ```
  and stops at V or at 60% of its cash, whichever is lower.
- **Liquidation auctions** (§15) use a **sealed-bid second-price** format. Bids are
  revealed at once. The winner pays the second-highest bid. The reserve is 40% of
  assessed value.
- **Government land sale.** Deeds held by the city or the bank never sit idle. That
  covers foreclosures nobody bought, which the Merchant Bank takes, and lots the
  council compulsorily purchased. At every quarter-end, after the land values
  update, each one goes to a sealed-bid second-price auction among the remaining
  magnates. Every solvent seat may bid, including a former owner.
  - **Reserve:** assessed value for a bank-held deed, and **110% of assessed value**
    for a city-held deed. The higher city reserve equals what the city paid, so an
    owner can't profit by being bought out and buying back.
  - The proceeds go to the holder.
  - An unsold deed stays where it is and is offered again next quarter.
  - Utility squares are excluded: their franchises are re-let through the
    council's tender (§10).

### 3.5 Taxes on the board
- **Assessor's Office (square 4):** pay **ƒ150 or 8% of your net worth**, chosen
  *before* the Assessor calculates. If you choose 8% and the audit finds hidden
  handshake payments (§13), you pay a 25% penalty on top.
- **Luxury Levy (square 38):** ƒ100 + ƒ25 per Tower you own.

### 3.6 End of quarter (in this order)
1. Interest accrues and payments fall due (loans, mortgages, bonds, the Harbourmaster).
2. Land tax is charged.
3. Utilities collect usage revenue and pay upkeep.
4. Companies report earnings, then dividends are paid.
5. Stock prices make their quarterly update.
6. LVIs, crime, mood and blight update; then the government land sale (§3.4) offers every city- and bank-held deed.
7. **The Council sits** (§9).
8. The macro cycle ticks and the Exchequer moves the base rate.
9. Credit ratings are recalculated.
10. Strikes and disasters are rolled.
11. The Gazette prints the quarterly edition (a summary of everything above).

### 3.7 On other players' turns
While another seat plays its turn you watch it (Space skips ahead), and two desks
stay open to you:
- **The Bourse:** buy and sell shares and bonds, margin and short trades (opening
  and covering, margin loans against your shares, repaying them), the opening bell,
  and tendering into (or withdrawing from) a standing takeover bid.
- **The Notary's desk:** propose a contract, sign it, decline it, withdraw your
  own offer, and accept or refuse a settlement offer made to you. A counter-offer is
  a decline plus a new proposal.

Everything else is **only on your turn**: building and demolishing, mortgages,
loans and the Harbourmaster, the Council, the Court (suits, counsel, appeals, your
own settlement offers), performing or exercising contracts, insurance, rumours and
reports, and every corporate action (IPOs, bids and defences, bond issues, payout).

You always answer what is put to you, whoever's turn it is: an auction you were
invited to, a sealed bid, the Assessor's choice, a tender, a rescue offer.

Orders and deals fill at once, in the order they reach the table, also while the
active seat decides on a deed or an auction runs. Two guards keep that honest:
- Cash you have bid is not spendable: the standing English high bid is held in
  escrow, and a sealed bid you can no longer fund at the reveal is void (it can
  neither win nor set the price).
- Nothing is dealt from under the hammer: a deed in an auction or a receiver's
  sale cannot change hands by contract until the sale is over.

While the active seat closes its books, during the morning post and while the
quarter is settled (§3.6), other seats' orders and deals wait for the next desk.

---

## 4. Economy simulation

### 4.1 Macro cycle
A hidden state machine: **Recovery → Expansion → Boom → Overheating → Contraction →
Bust → Recovery …**

| Phase | Base-rate target | Credit spread × | Rent mult | LVI drift / qtr | Stock σ / qtr | Sector P/E |
|---|---|---|---|---|---|---|
| Recovery | 2% | 1.2 | 0.85 | +0.5% | 7% | 10 |
| Expansion | 4% | 1.0 | 1.00 | +1.0% | 5% | 12 |
| Boom | 5% | 0.9 | 1.20 | +3.0% | 6% | 16 |
| Overheating | 9% | 1.0 | 1.40 | +2.0% | 9% | 20 |
| Contraction | 7% | 1.3 | 0.90 | −2.0% | 10% | 9 |
| Bust | 3% | 1.6 ("credit crunch") | 0.70 | −4.0% | 14% | 6 |

- Each phase lasts **at least 2 quarters**. After that it has a **35% chance per
  quarter** to advance. Ministry Memo cards can add or subtract 15% from that chance
  for one quarter.
- The **Exchequer moves the base rate** at most **0.5 percentage points per quarter**
  toward the phase target. So rate moves are visible before the phase is
  confirmed, and reading them is the skill.
- **Signals players can see:** base-rate moves and the Exchequer minutes (a one-line
  hint), the tone of Gazette headlines, the corporate bond yield index, the volume
  meter on the ticker, and the AI default count.

### 4.2 Taxes
- **Land tax** each quarter = **council land-tax rate × assessed value**. The default
  rate is **1.0% per quarter** and the council can set it anywhere from 0.5% to 2.5%.
  Unpaid land tax becomes **tax arrears**, a senior claim (§15).
- **Income tax** at the Assessor's Office (§3.5).
- **Capital gains tax** of 15% on realised stock gains, only if the Capital Gains
  Bill passes.
- **Audits.** These are triggered by the Court square (§14.7), a Memo card or scandal
  of 75 or more:
  - Every registered contract and loan is checked against the action log. Handshake
    deals that involved money are compared with your cash flows.
  - Undeclared flows are fined at 25%, plus scandal +5. Clean books cost nothing.
    Only the Scandal-75 audit (§12.2) adds a floor of 10% of net worth.

---

## 5. The Bourse (stock market)

> Summary level. ECONOMY_MATH.md is canonical for all formulas in this section.

### 5.1 Listed companies (8 at start)
Each company has **500 shares outstanding**. Listing prices are about ƒ40–ƒ80, so a
company is worth about ƒ25,000. Majority control is a late-game ambition.

| Ticker | Company | Listing price | Fundamentals driven by |
|---|---|---|---|
| `PTC` | Porthaven Tramways Co. | ƒ50 | landings on tram squares, city buildings |
| `PWW` | Porthaven Waterworks | ƒ60 | usage (city-wide building count) |
| `GLC` | Gas & Light Co. | ƒ55 | usage, plus a winter bonus |
| `FSI` | Foundry Steel & Iron | ƒ45 | every florin spent on construction |
| `HSL` | Harbour Shipping Line | ƒ50 | trade cycle, Docks LVI |
| `MBP` | Merchant Bank of Porthaven | ƒ70 | loan book × spread, minus defaults |
| `PGZ` | The Porthaven Gazette | ƒ40 | scandals, volatility, circulation |
| `CHR` | Crown Heights Realty | ƒ80 | premium-ward assessed values |

**Operating companies vs franchise deeds.** The listed utility and tram companies
*operate* the networks. Players who own the board squares hold the **franchise**
(utilities) or the **line lease** (trams):
- The franchise holder collects landing fees, plus a **40% franchise royalty** on
  usage revenue. The company keeps the other 60%.
- So owning both the square and the stock is the full vertical play.

### 5.2 Earnings
Each company runs a quarterly P&L: `Revenue = H × driver × demand(phase) + linked`,
then costs, a 20% corporate tax, and EPS = E / 500. The drivers tie earnings to the
board:
- **PTC:** city buildings and tram landings
- **PWW / GLC:** utility usage `U = 100 + 5B`
- **FSI:** construction spend
- **HSL:** the trade cycle and the Docks' LVI
- **MBP:** its loan book and defaults
- **PGZ:** scandals and market moves
- **CHR:** premium-ward values

Constants are calibrated so that fair value equals the listing price at game start.
Growth stocks reach about 2.5–3× by year 4, and cyclicals about 1.5–1.8×. Full
formulas and the calibration table: **ECONOMY_MATH.md §8.1–8.2**.

### 5.3 Price model
**Price model.** See ECONOMY_MATH.md §8.3–8.4 for the exact form.
- P/E is derived from the live base rate: `PE = 1/(b + ERP − g)`. This reproduces the
  phase P/E table above at the target rates, and every rate move shifts valuations.
- Prices move in log space, so they can never go negative.
- Noise arrives in intra-quarter ticks (σ/4 per roll), and a quarter-end step
  pulls the price 25% of the way (in log terms) toward fair value, plus news shocks.

**Market impact (the Bourse jobber).** A market-maker fills every order.
- The impact is `0.25 × sqrt(q / sharesOutstanding)` in log terms, and the fill
  price is the exact average along that curve. Buying 1% of a company moves it
  about 2.5%, buying 10% about 8%, and buying 50% about 19%.
- 25% of the impact is permanent. The other 75% is temporary and decays 50% per
  roll.
- The half-spread is 1% and commission 1% (both 0 on the Bourse square).
- Round trips always lose money.
- Margin calls, contract conditions, options and net worth all use the **reference
  price** (excluding temporary impact), so intra-turn manipulation can't trigger
  them.

Details: ECONOMY_MATH.md §8.5–8.7.

**Anti-exploit rules.**
- **Contract price floor.** A share transfer inside a contract at a price more than
  ±25% from market is taxed as a gift: 50% of the difference goes to the Exchequer.
- **Concert-party disclosure.** Any seat holding 10% or more of a company is published
  in the Gazette.
- **Insider trading.** Trading more than 50 shares on a true Market Tip within 1 turn
  carries a 10% chance of a Bourse Commission inquiry (scandal +5).

### 5.4 Dividends
- At end of quarter, each company pays `payoutRatio × max(0, E)` to holders of record.
- AI-controlled boards default to a 40% payout.
- A **controlling holder** (more than 50%) sets the payout ratio anywhere from 0% to
  100%. Paying 0% while others hold shares lowers Reputation −2 per quarter ("minority
  oppression").

### 5.5 Instruments (all available from the first turn)

| Instrument | Requirement | Key rules |
|---|---|---|
| Equities | — | Trade from anywhere: commission 1% + half-spread 1%. **On the Bourse square: no commission, no spread, and a Market Tip** (the floor privilege, §5.6). |
| Margin | — | Initial margin 50%, maintenance 30%, interest (base + 3%)/4 per quarter. |
| Player bonds | rated BB or better (§6.3) | — |
| Short selling | shares available to borrow | See below. |
| IPO your ward | a full Ward Charter | See below. |
| Takeovers | — | See below. |
| Options | — | Player-to-player only, written as contracts (§13). |

**Margin math.**
- Your equity = market value − margin loan.
- At close of business, if equity ÷ market value is below 30%, you get a **margin
  call**. You must deposit cash or sell during your next desk phase.
- If you fail, the engine force-sells at the bid (with impact) until the ratio is back
  to 50%.
- The MBP "bank run" card temporarily raises maintenance to 40%.

**Shorting.**
- You borrow shares from MBP.
- You pay a fee of 1.5% of position value per quarter.
- You must hold 150% of the short value in cash as collateral.
- During a takeover there is a 10% chance per quarter of a **recall** (a forced buy-in
  at market).

**IPO your empire.**
- **Requirements:** you hold a full Ward Charter, Reputation is 40 or more, and you
  have had no default in the last 4 quarters.
- **Costs:** a ƒ200 filing fee plus a 5% underwriting fee on money raised, paid to
  MBP. MBP's earnings receive it.
- **Valuation:** `V = 0.8 × assessed value of the ward + 8 × average quarterly rent
  (last 4 quarters)`.
- **Shares:** 500 at `V/500`, and you pick a ticker (3 letters).
- **Float:** 20–49% to keep control, or more than 50% to cash out (and risk takeover).
- **Book-building:** AI investors subscribe according to your credit rating. If the
  issue is under-subscribed, the price falls 10% and it re-offers once.
- **After listing:** the company owns the deeds and buildings, rents go to the
  company, and you receive dividends and control its board.

**Takeovers (tender offers).**
- The bidder announces a price at least 10% above market for enough shares to pass
  50%. The offer stays open for 1 quarter.
- AI holders tender if the offer is at least their valuation (fair value × 1.0–1.2,
  depending on personality).
- **Defences** for the controlling holder:
  - *Poison pill:* issue 100 new shares to existing holders. Usable once per company.
  - *White knight:* invite a counter-bid.
  - *Injunction:* file suit, which delays the offer 1 quarter at court cost.
- **Squeeze-out:** at 90% the bidder may compulsorily buy the rest at the offer price.

### 5.6 Market Tips
- Drawn on the Bourse square or from cards. A tip is private: it names a company and
  a direction for next quarter's earnings surprise, or a macro move.
- **70% of tips are true.** The rest are *plants*, false rumours.
- Modifiers to the chance a tip is true:
  - Speculator background: 80%.
  - Controlling PGZ: +5%.
  - Harbourmaster-sourced tips: 60%, but they're juicier.

---

## 6. Debt & credit

> Summary level. ECONOMY_MATH.md is canonical for all formulas in this section.

### 6.1 Sources of credit

| Source | Rate (annual, charged ¼ per quarter) | Limit | Notes |
|---|---|---|---|
| Mortgage a deed | base + 2% | 50% of list price | Classic rule: the property earns no rent while mortgaged. Modern rule: it earns 50% rent. Chosen at setup. Mortgaged deeds can't be developed. Redeem by repaying the principal. |
| MBP term loan | base + rating spread | 40% of unpledged assessed value × rating factor | 4- to 12-quarter terms, equal amortising instalments. |
| Margin loan | base + 3% | 50% of the stock pledged | Callable (§5.5). |
| Bond issue | market yield = base + spread | rating-based | ƒ100 bonds, quarterly coupons, the principal repaid in full at maturity (4–16 quarters). |
| Player-to-player | negotiated | — | A registered contract (§13). |
| **The Harbourmaster** | **25% per quarter** | 30% of visible assets, max ƒ3,000 | See §7. |

The rating factor is 1.0 for AAA–A, 0.8 for BBB, 0.6 for BB, 0.4 for B, 0.2 for CCC
and 0 for D.

### 6.2 Payments
- Every loan statement lands in your in-tray one turn before payment is due.
- A **missed payment** adds a late fee of 5% of the instalment and a payment-history
  mark that lasts **8 quarters**.
- Each missed payment costs Reputation −3.
- **Two consecutive** missed payments on a secured loan let the lender **foreclose**
  on the collateral. Foreclosure is automatic, with no court needed.

### 6.3 Credit rating
```
score = 40 × (1 − clamp(debt / assets, 0, 1))
      + 25 × min(interestCoverage / 3, 1)        // income ÷ interest due, trailing 4q
      + 20 × (1 − min(missedPayments8q, 4) / 4)
      + 10 × reputation / 100
      −  5 × unpaidCourtJudgments
```
| Score | ≥ 90 | ≥ 80 | ≥ 70 | ≥ 60 | ≥ 50 | ≥ 40 | ≥ 25 | < 25 or in receivership |
|---|---|---|---|---|---|---|---|---|
| Rating | AAA | AA | A | BBB | BB | B | CCC | D |
| Spread | +0.5% | +1% | +1.5% | +2.5% | +4% | +6% | +9% | no lending |

Each spread is multiplied by the cycle's credit-spread multiplier.

The rating is public, printed beside your name on every contract. AIs read it: an AI
will not sign an unsecured contract with a seat rated below BB.

### 6.4 Insolvency
A short version is below. The full step-by-step is in §15.
1. **Shortfall:** at close of business your cash is below zero.
2. **Grace:** you may sell assets, borrow or negotiate during your next desk phase.
3. **Receivership:** if you are still short, a Receiver is appointed. Creditors are
   paid in seniority order through liquidation auctions that every seat can bid in.
4. **Bankruptcy** removes the seat, unless a **white knight** rescues it or the
   comeback rule applies (§15.4).

---

## 7. The Harbourmaster (loan shark)

> *"No forms. No questions. No Exchequer. Just a handshake, and a very firm one."*

### 7.0 Why anyone goes to him
He is the **lender of last resort for people the system has given up on**. Every
legitimate source of credit is gated by your credit rating (ECONOMY_MATH §6.3):
- the bank shrinks your limit, then stops lending
- the bond market closes
- AI rivals refuse unsecured deals
- loan covenants let the bank *call in* what you already owe

So the moment you need him is predictable: your rating has slid to B or CCC, a
covenant has been tripped or a big rent bill is due, and the only other way to raise
cash this turn is selling property at a fire-sale auction. He also has three
advantages no one else offers:
1. **He pays the same turn,** even mid-shortfall. The bank needs a turn to
   underwrite.
2. **He never checks** your rating.
3. **His loan is off the books.** It doesn't appear in your credit score, so it
   can hold your rating up long enough to refinance properly. That's also why an
   audit that finds it is so expensive.

### 7.1 Terms
- **Where:** a telephone number written on a matchbook. You can call him from your
  desk at any time, unless you are In Hiding or banned.
- **How much:** up to **30% of your visible assets** (cash + list value of deeds +
  market value of shares), **capped at ƒ3,000**. There is no credit check, and the
  loan is not reported to your credit rating (it is invisible to the Assessor... until
  an audit).
- **Cash arrives instantly**, even mid-turn. It is the only credit you can raise
  during a shortfall *without* the Grace phase.
- **Interest: 25% per quarter**, compounding.
- **Due:** in full at the end of the next quarter. At the due date you may **roll
  over** by paying the interest only. The rate goes up 5 points with each rollover
  (25% → 30% → 35%, capped at 40%).

### 7.2 The escalation ladder
If a payment is missed at the due date, the ladder starts. **Each further turn it
stays unpaid climbs one rung.** Paying in full at any rung stops it, and the rung
consequences already applied stay applied.

| Rung | Name | What happens |
|---|---|---|
| 1 | **A Friendly Word** | A typed note in your in-tray: *"Mr. H. trusts this is an oversight."* Late fee **+10%** of the balance. |
| 2 | **The Visit** | Two men in raincoats call on you. You are **roughed up**: you pay a **ƒ50 doctor's bill** and gain **Broken Fingers**, so you cannot draft or sign contracts for **2 turns**. You still take your turns. On the map, your office lights go out for a night. |
| 3 | **Repossession** | The collectors take your **most valuable movable asset** worth up to 150% of the overdue balance, in this order: **(a) your largest stock holding**, then **(b) your best undeveloped deed**, then **(c) furnishings**, which drops your best building **one development level**. The debt is reduced by **50% of the value taken** (fence prices). |
| 4 | **Arson** | Your most developed building is hit by a "regrettable electrical fault": it drops **2 levels** (to a minimum of Lot). **Insurance dilemma:** if you stay quiet, your fire policy pays 80% of rebuild cost. If you **complain** to the police, the insurer invokes the *criminal association exclusion* and pays nothing, but the police open a raid file on the Harbourmaster (see report, §7.3). |
| 5 | **A Long Walk Off the Pier** | You flee: **In Hiding for 2 turns** (you skip both turns; from your desk you can only make payments by telephone). The Harbourmaster **sells your debt** as a registered loan contract to the highest sealed bidder among all seats, human or AI. It is bought at a discount and charged at **15% per quarter**, and it is now court-enforceable. You are **persona non grata** with the Harbourmaster for 8 quarters. **If no seat bids,** he keeps the debt, but it stops growing: it becomes a registered note for **what you owed when you fled + 15%**, with no further interest, default interest or fees. You can clear it in one lump sum at any time. It falls due 4 quarters later, and if it then goes unpaid it counts toward receivership (§15.1). |

### 7.3 Counter-play

| Option | Cost | Effect |
|---|---|---|
| **Hire bodyguards** | ƒ75 per quarter | Blocks one Visit or Arson per quarter. The Visit becomes a "scuffle in the street" (no Broken Fingers, just a Gazette paragraph). |
| **Pay off the police chief** | ƒ200 per quarter, scandal +3 per quarter | Escalation slows to one rung per **2** turns. Audits against you are half as likely. Exposed with Reformer mayor + investigation: scandal +25. |
| **Report the Harbourmaster** | free, but risky | Police raid success chance = **40%**, +20% if you pay the chief, +10% with a Reformer mayor, −15% if any councillor is in his pocket. **Success:** your debt is erased, the Harbourmaster vanishes for 4 quarters, but your scandal goes up +10 ("consorting with criminals"). **Failure:** the ladder jumps straight to **Arson**. |
| **Sell your debt to a rival** | negotiated | Any seat may buy out your shark loan as a contract. That's a classic white-knight move, or a trap. |
| **Pay in kind** | — | Offer a deed or shares at 60% of value. The Harbourmaster accepts if the value covers the balance. |

### 7.4 Side jobs (the Harbourmaster pays too)
- **Smuggling run.** When you land on a Docks street (1 or 3), the Harbourmaster may
  offer a crate. Roll:
  - **70%:** paid **ƒ150–ƒ400**, scaled by the cycle trade factor.
  - **20%:** Customs seizes it. You pay a **ƒ200 fine** and scandal +8.
  - **10%:** you're caught red-handed. **Gaol** and scandal +15.
- **Collection work** *(v0.3)*. You collect a debt from another seat for 20% of it.
  This gives you rung-2 powers against them for one turn, and Reputation −5.
- **A favour owed.** Accepting any side job adds a hidden *Favour* token. The
  Harbourmaster may later "ask" you to vote a council motion his way, or to sell him
  a Docks deed at list price. Refusing a favour raises your next loan's rate by 10
  points, and he remembers.

---

## 8. Conditions, the Gaol & the Infirmary

### 8.1 The Conditions system
A **Condition** is a timed status on a seat. It's shown as a paper tag clipped to that
seat's ledger, and durations tick down at that seat's close of business.

| Condition | Duration | Effect |
|---|---|---|
| **Injured** | 1 turn | Skip your next roll. The desk phase is limited to cash payments and stock orders "by telephone". |
| **Broken Fingers** | 2 turns | Cannot draft, sign or register contracts. Cannot table motions. |
| **In Hiding** | 2 turns | Skip rolls. You collect no rent while away ("the rent collector can't find you"). Payments by telephone only. |
| **In Gaol** | until released (§8.2) | See below. |
| **Under Investigation** | until the council vote resolves (≤ 2 quarters) | Cannot register new contracts. Councillor dispositions toward you −10. |
| **Audited** | 1 quarter | All handshake money flows are checked (§4.2). Cannot take new Harbourmaster loans. |
| **In Receivership** | until resolved | A Receiver controls your assets. You may only accept rescue offers. |
| **Grieving Public** | 2 quarters | City-wide mood −5 after a disaster with casualties. Populists +2 to all anti-landlord motions. |
| **Celebrated** | 2 quarters | After a civic commendation: Reputation gains ×2, councillor dispositions +5. |
| **Persona Non Grata** | 8 quarters | The Harbourmaster won't deal with you. |
| **Margin Watch** | until cured | Your broker calls every turn. No new margin buys. |
| **On Strike (ward)** | 1–2 turns | *A ward condition:* that ward pays no rent (§11.2). |

### 8.2 Debtors' Gaol (square 10)

**How you get in**
- Three doubles in a row ("irregular accounting").
- Contempt of court: you ignore a court order for 1 turn.
- Audit fraud: undeclared flows over ƒ1,000.
- A smuggling bust.
- Scandal reaching 100 (indictment, 2 turns).
- A Memo or Gazette card.

**While inside, you CAN:**
- trade stocks through your lawyer, at 1% extra commission
- make loan payments
- accept, but not draft, contracts
- collect rent, **unless** a garnishment order diverts it
- pay bail

**While inside, you CANNOT:**
- develop or sell buildings
- lobby, donate or table motions (all your council influence is frozen)
- borrow from MBP (Harbourmaster loans are still available, of course)
- buy property at auction

**How you get out**

| Way out | Cost / condition |
|---|---|
| Pay bail | ƒ100 (ƒ200 if the offence was contempt or smuggling), before rolling. |
| Roll doubles | Up to 3 attempts, on your next 3 turns. |
| Serve your time | After 3 turns you're released, and must then pay bail. |
| Lawyer appeal | Pay the lawyer fee (§14.2). Success chance 30% / 45% / 60% / 75% by tier. |
| Mayor's pardon | The Mayor's disposition toward you must be 60 or more. It costs 20 influence. Once per year per seat, and scandal +5. |

### 8.3 The Infirmary (off-board)
- **St. Brigid's Infirmary** is shown as a small building at the map's edge with a
  red cross awning. Seats sent here are **Injured**.
- Entry: a tram derailment card, a riot or a harbour fire. (The Harbourmaster's
  Visit costs a doctor's bill and Broken Fingers, not a stay.)
- The stay is 1 turn. The bill is ƒ50, or ƒ0 if you hold a "Mutual Aid Society"
  insurance policy (ƒ20 per quarter).
- On the map, your token sits on a little cot. Your rivals can send flowers (ƒ10,
  Reputation +1 for the sender) or a lawyer (a contract offer delivered to your
  bedside).

---

## 9. City Council

### 9.1 Composition
- **13 seats:** 8 ward councillors and 5 at-large councillors.
- Every councillor is an NPC with:
  - a **name**
  - **1–2 traits** from *Reformer, Machine, Populist, Developer, Corrupt*
  - a **disposition** toward every seat, from −50 to +50

### 9.2 Disposition (how players earn pull)
```
disposition(c, p) =
    40 × wardValueShare(p, c.ward)        // ward councillors only: p's share of the ward's assessed value
  + 3 × sqrt(lobbySpend(p, c) / 10)       // legal lobbying, logged; diminishing returns
  + 2 × sqrt(donations(p, c) / 10)        // campaign donations, public
  + (reputation(p) − 50) / 10
  + favoursDone(p, c) × 5                 // e.g. contracts with relatives
  − 10 × antagonism(p, c)                 // you voted against or sued them
  − scandal(p) / 5 (Reformers ×2)
```
Disposition decays 10% toward 0 each quarter, so influence must be maintained.

### 9.3 Vote formula
For each councillor `c` and motion `m`:
```
S = traitBias(c, m.type)
  + moodTerm(m)                                    // public mood pressure, see §9.7
  + Σ_p stance(p, m) × disposition(c, p) / 20      // stance = +1 supports, −1 opposes, 0 neutral
  + bribesFor(c, m) − bribesAgainst(c, m)          // 1 point per ƒ50; Corrupt ×2
  + 0.5 × mayorStance(m)  (Machine trait only)
  − sponsorScandal / 10
  + N(0, 3)                                        // the human element
```
**Yes** if S > 1, **No** if S < −1, otherwise **Abstain**. A simple majority of votes
cast passes, with a quorum of 7. The Mayor breaks ties.

**Trait biases** (+ favours, − opposes):

| Motion type | Reformer | Machine | Populist | Developer | Corrupt |
|---|---|---|---|---|---|
| Zoning Variance | −1 | 0 | −1 | +4 | +1 |
| Land Tax ↑ | +2 | +1 | +3 | −3 | −1 |
| Land Tax ↓ | −1 | 0 | −3 | +3 | +1 |
| Utility Rate Case ↑ | −2 | 0 | −4 | −1 | 0 |
| Infrastructure Bill | +2 | +3 | +2 | +3 | +2 |
| Rent Control | +1 | −1 | +5 | −5 | −1 |
| Compulsory Purchase | +1 | +2 | +1 | +2 | 0 |
| Franchise Revocation | +2 | −1 | +3 | 0 | 0 |
| Investigation | +4 | −2 | +2 | −1 | −4 |
| Police Budget ↑ | +1 | +2 | 0 | +1 | +3 |
| Censure | +2 | 0 | +1 | 0 | −1 |

### 9.4 Tabling motions
- **Any seat** with Reputation 20 or more may table **one motion per quarter**. The
  filing fee is **ƒ50**, or ƒ150 for an Infrastructure Bill.
- The agenda is capped at **5 player motions** plus event motions. When it's full,
  the order is: highest filing *bid* (you may pay more than the fee to jump the
  queue), then earliest filed.
- Motions are published in the Gazette one turn before the sitting, so others can
  lobby against them.
- **Gazette editorials:** whoever controls PGZ may slant one motion's coverage per
  quarter, moving the moodTerm by ±2.

### 9.5 The Mayor
- **Election.** The council elects one of its own as Mayor in Q1 and every 4 quarters.
  Each councillor votes for the candidate with the highest disposition-weighted
  alignment, and seats can "back" candidates with donations.
- **Powers:**
  - breaks ties
  - **one veto per year** (overridable by 9 of 13 votes)
  - sets the agenda order if the filing bids tie
  - grants **pardons** (§8.2)
- The Mayor's traits colour the city:
  - **Reformer Mayor:** scandal decays faster, and raids succeed more often.
  - **Machine Mayor:** Machine councillors follow the Mayor's stance.

### 9.6 Motion types and effects

| Motion | Effect if passed |
|---|---|
| **Zoning Variance** (ward) | Raises the ward's zoning cap one level (Tower requires one). |
| **Land Tax Rate** | Sets a new rate (0.5%–2.5% per quarter). |
| **Utility Rate Case** | Changes a tariff (§10.2). |
| **Infrastructure Bill** | A public project funded by city bonds (FSI earns 10% of spend): **Tram Extension** (ward LVI +5%, tram fees +25%), **Power Station** (builds the off-board Power Station and auctions its franchise), **Harbour Expansion** (Docks LVI +10%, HSL +20% earnings), **Airship Mast** (Crown Heights LVI +10%), **Grand Library** (University LVI +8%), **Sewer Works** (crime −1 in wards 1–4, mood +3). |
| **Rent Control** (ward) | Rent policy capped at Fair, rents ×0.80, LVI −10% once, for 8 quarters. |
| **Compulsory Purchase** (lot) | The city buys one lot at 110% of assessed value for public works. The owner may appeal in court. The lot returns to the market through the government land sale (§3.4). |
| **Franchise Renewal / Revocation** | See §10.4. |
| **Investigation** (seat) | The target is *Under Investigation*. On a second vote (next quarter): audit + scandal +10, or cleared (Reputation +5). |
| **Police Budget** | ±1 crime city-wide, costs land tax +0.1%. |
| **Capital Gains Bill** | Enables 15% capital gains tax. |
| **Censure** (councillor) | Removes one councillor's influence for 1 quarter, and triggers a by-election if passed twice. |
| **Liquor & Entertainment License** (ward) | Allows a Music Hall on one lot (rent ×1.5, crime +1). |
| **Public Holiday** | No rent for one round. Mood +8. (The Populists' favourite.) |

### 9.7 Elections and public mood
- **At-large elections** every 4 quarters (Q4, Q8, …).
  - Each of the 5 seats is contested by 2 NPC candidates with visible traits.
  - Campaign spending shifts vote share:
    ```
    shift = 15% × (1 − e^(−spend / 600))
    ```
    The first ƒ600 buys about 9.5 points, and the next ƒ600 only about 3.5 more.
  - The incumbent's base share = 50% + (mood − 50)/5.
  - The winner's disposition toward their top donor: +15.
- **Ward councillors** are re-elected at the same time. The largest landowner's
  backing is worth +10% vote share.
- **Public mood** is a city-wide meter from 0 to 100, starting at 60.
  - **Down:** outages −5, strikes −3, a utility rate rise −2 per 10%, a foreclosure −1,
    a Gouging rent policy −1 per ward per quarter.
  - **Up:** an Infrastructure Bill +3, a land-tax cut +2, a boom +1 per quarter, a
    Public Holiday +8.
  - **moodTerm** for motions: `(50 − mood)/10` added to "anti-landlord" motions (Rent
    Control, Land Tax ↑, Investigation, Franchise Revocation) and subtracted from
    rate rises.
  - **Mood below 35:** Populist candidates get +10% vote share.
  - **Mood below 20:** **Riot** event. One random Blighted ward loses a level from 1d3
    buildings, and the Grieving Public condition applies.
  - **Mood above 75:** incumbents +10% vote share, and tax and bill motions get +1.

### 9.8 Bribery (yes, it exists)
- A bribe is a **secret** payment to a councillor via the telephone. It is worth
  +1 vote point per ƒ50 (×2 for Corrupt councillors).
- Every bribe raises your scandal: **+5**, or **+15** if the councillor is a Reformer
  (who may also report you immediately: 30% chance).
- The Gazette's "Exposes Councillor" card retroactively reveals every bribe to that
  councillor.

---

## 10. Utilities in depth

### 10.1 Income
(See ECONOMY_MATH.md §10.3, which is canonical.)
```
U (usage)          = 100 + 5 × B                  // households; B = weighted building count (§2.3)
usageRevenue (Rv)  = tariff × U                   // per quarter, paid by the Economy (households)
franchise holder   = 20% of Rv (royalty) + landing fees
operating company  = 80% of Rv (feeds its EPS)
landing fee        = diceTotal × 4 × tariff × (1 + 0.5 × otherUtilitiesOwnedBySameHolder)
```
| Utility | Starting tariff per unit |
|---|---|
| Waterworks | ƒ2.00 |
| Gas & Light | ƒ2.50 (×1.5 in Q4, for the winter) |
| Telephone Exchange | ƒ1.50, +ƒ0.25 per year automatically ("the march of progress") |
| Power Station | ƒ3.00, once active |

### 10.2 Rate cases, step by step
1. **File a petition** with the Bureau of Public Utilities: fee ƒ100, proposing a
   change of up to **+30%** (or any cut).
2. **Public comment period:** one turn. The Gazette prints it, a PGZ editorial may
   slant it, and rivals may lobby against it.
3. **Council vote** at the next sitting (trait biases, §9.3).
4. **Passed:** the tariff changes from next quarter, and mood −2 per 10% raised.
   **Failed:** the holder cannot refile for 2 quarters.
5. The council may also table a **rate cut** against a utility, usually after
   outages.

### 10.3 Upkeep and outages
- **Upkeep** per quarter = **25% of the holder's royalty**, minimum ƒ10. The
  franchise holder pays it.
- **Skipping upkeep:** the outage chance next quarter = **15% × consecutive skipped
  quarters**, plus 5% in Q4 for Gas.
- **Outage effects:**
  - every ward's rent falls 30% for one round
  - mood −5
  - the operating company's price −10%
  - Gazette headline
  - a **tenants' class action** is filed automatically against the holder: ƒ25 per
    affected building, capped at ƒ1,000, decided by summary judgment
  - a Waterworks outage after 2 skipped quarters draws the **Typhoid Scare** card
- Wards with an outage that quarter add 25% to their strike chance (§11.2).

### 10.4 Franchise renewal and tenders
- Every **12 quarters** each franchise comes up for a **Renewal** vote. The holder's
  record modifies its score: −3 per outage this term, −1 per 10% of rate rises, and
  +mood/20.
- **Renewed:** the franchise continues for another 12 quarters.
- **Not renewed:** an **open tender** follows.
  - Every seat submits a sealed bid: an upfront fee plus a *promised maximum tariff*
    for the next term.
  - The council scores each bid as `fee/100 − 3 × (promisedTariff − currentTariff)`
    plus the disposition of the majority bloc.
  - The best score wins.
  - The outgoing holder is compensated at **60% of list price**.
- Breaking a promised tariff cap is a **breach of public contract**. The city sues you
  with exact-clause odds.

---

### 10.5 Utilities are political assets
Utilities are the game's **safe, recession-proof holding**:
- Demand barely moves with the cycle.
- Their share prices behave like bonds: they *rise* when the Exchequer cuts rates
  in a bust.
- Their volatility is about a third of other stocks.

Their *returns* are decided by the Council. The tariff multiplier `T` changes only
through council acts, and every approved rise falls straight to profit (ECONOMY_MATH
§8.11). Over a 4-year game:

| Council | Typical utility share return |
|---|---|
| Hostile (cuts, windfall levy) | about ×1.1 |
| Neutral (routine inflation awards) | about ×2.4 |
| Friendly (rate cases granted) | about ×5 |
| Captured (maximum hikes) | about ×7 |

**Motions that move utilities:**
| Motion | Votes needed | Effect |
|---|---|---|
| Rate case (holder's petition) | simple majority | T up to +30% |
| Routine inflation award | passes unless opposed | T +2.5% a year |
| Rate cut | simple majority | T down by any amount (common after outages) |
| Rate freeze | simple majority | no rate cases for 4 quarters |
| Windfall levy | simple majority | 10–25% extra tax on utility profits for 4 quarters |
| Franchise extension / new territory | simple majority | usage +20% (Power Station Act, tram extensions) |
| **Municipalisation** | **9 of 13** | the city buys every share at 80–100% of fair value |

**Why players care:**
- The stock market prices the *expected* outcome of pending motions using the vote
  model. So lobbying a swing councillor moves the share price before the vote, and
  the result moves it only by the surprise.
- Owning a utility square (the franchise) *and* the operating company's shares
  *and* the swing councillors is the defensive empire.
- Rivals can attack it at the ballot box, with a rate freeze, a windfall levy or
  municipalisation.

## 11. Tenants, labour, crime & insurance

### 11.1 Rent policy
Every chartered ward has a **rent policy**, set by its owner from the ledger:

| Policy | Rent mult | Mood / qtr | Strike pressure |
|---|---|---|---|
| Benevolent | ×0.8 | +1 | none |
| Fair | ×1.0 | 0 | low |
| Firm | ×1.2 | 0 | medium |
| Gouging | ×1.5 | −1 | high |

### 11.2 Rent burden and tenant strikes
```
burden(ward) = rentPolicyMult × cycleRentMult / wageIndex
wageIndex    = 1.0 (Expansion), 1.1 (Boom), 1.15 (Overheat), 0.95 (Contraction), 0.8 (Bust), 0.9 (Recovery)
strikeChance = max(0, burden − 1.1) × 60%  +  25% if the ward had an outage this quarter
```
- **A strike** (rolled at end of quarter): the ward pays **no rent for 1d2 rounds**.
  Picket lines appear on the map, mood −3, and the ward counts as *On Strike*.
- **Ending a strike early:**
  - *Concede:* set the policy to Fair for 4 quarters. The strike ends at once, and
    Reputation +2.
  - *Strikebreakers:* ƒ150. 50% chance the strike ends. Scandal +5, mood −3.
  - *Wait it out.*
- The **Union Man** background's wards never strike.

### 11.3 Labour unions (companies)
- If FSI or HSL earnings are above ƒ300 for 2 quarters running, their workers
  **unionise** (40% chance). The wage bill becomes +ƒ100 per quarter.
- A controlling holder may **negotiate** (wage bill +ƒ50, no strike risk) or **lock
  out**: 50% chance of a company strike, which means 0 earnings for 1 quarter and
  mood −3.

### 11.4 Crime and police
- **Crime** is tracked per ward on a scale from 0 to 10.
  - **Starting levels:** Docks 6, Tannery 5, Old Market 4, Foundry 5, Canal 4,
    University 2, Embassy 1, Crown 1.
  - **Each quarter:** +1 if the ward is Blighted, +1 in a Bust, +1 if the Harbourmaster
    had an active rung in the ward, −1 for each Tower built, −1 if Gentrified, and ±1
    city-wide from the Police Budget.
- **Effects:**
  - rent × (1 − crime × 2%)
  - **break-ins:** each property has a `crime × 2%` chance per quarter of losing one
    round's rent, unless insured
- **Police corruption:** paying off the Chief (§7.3) also halves the chance of
  break-ins on your properties.

### 11.5 Insurance
| Policy | Premium / quarter | Covers |
|---|---|---|
| Fire & Casualty (per property) | 1% of building value × (1 + crime/10) | Pays 80% of the rebuild cost after fire, riot or flood. Excludes Harbourmaster arson if you complain (§7.2). |
| Rent Guarantee (per ward) | 3% of the ward's last-quarter rent | Pays 50% of lost rent during strikes and break-ins. |
| Mutual Aid (per seat) | ƒ20 | Infirmary bills waived. |
| Directors & Officers (per seat) | ƒ50 | Halves fines from audits and investigations. |

### 11.6 Disasters (rolled each quarter, 8% base chance, +4% per Blighted ward)
| Disaster | Effect |
|---|---|
| **Harbour Fire** | Docks & Canal: each building has a 30% chance to lose a level. HSL −15%. |
| **Great Flood** | Canal & Docks: each uninsured building has a 25% chance to lose a level. Rents ×0.5 for one round. |
| **Gas Main Explosion** | Only if Gas upkeep was skipped: one building in a random ward is destroyed, the holder is sued, and Grieving Public applies. |
| **Tram Derailment** | No tram fees for a round. One random seat is Injured. PTC −10%. |
| **Influenza Season** (Q4 only) | All seats pay a ƒ25 doctor's bill. Mood −2. |
| **Riot** | When mood is below 20 (§9.7). |

---

## 12. Reputation & scandal

### 12.1 Reputation (0–100, public)
Starts at **50**.

| Gain | Loss |
|---|---|
| +2 per registered contract fulfilled on time | −10 for a handshake deal you break (§13.2) |
| +1 per quarter with no missed payments | −15 for a breach judged against you in court |
| +5 for a white-knight rescue | −3 per missed loan payment |
| +2 for conceding a strike | −5 for a frivolous suit |
| +5 for a civic commendation | −2 per quarter of 0% dividends as controller |
| +1 for sending flowers to the Infirmary | −5 for Harbourmaster collection work |

**What Reputation does**
- **AI acceptance:** the chance an AI accepts your offer is multiplied by `0.5 +
  Rep/100`.
- **Loan spreads:** −0.5% at 80 or more, +1% at 30 or less.
- **Council:** `(Rep − 50)/10` is added to every disposition.
- **Notorious (below 20):** anyone dealing with you demands 100% collateral on
  registered contracts, and you can't table motions.
- **Pillar of the Community (above 85):** your contracts' registration fee is waived,
  and the Mayor's pardon threshold falls to 40.

### 12.2 Scandal meter (0–100, hidden until 25)
- **Sources:**
  - bribes +5 / +15
  - smuggling bust +8 / +15
  - strikebreakers +5
  - each outage +3
  - frivolous suit +5
  - police payoff +3 per quarter
  - reporting the shark +10
  - insider inquiry +5
  - Gazette exposé +10
- **Decay:** −2 per quarter (−3 under a Reformer mayor).

| Threshold | Consequence |
|---|---|
| **25** | **Gazette story.** Your scandal becomes visible to all. Reputation −5. Reformer councillors' disposition −10. |
| **50** | **Council Investigation** is tabled automatically. If it passes, you are Under Investigation, which means no new registered contracts for 1 quarter. |
| **75** | **Audit** by the Assessor: hidden flows are fined at 25% (or 10% of net worth if larger), handshake deals with councillors are revealed, and the Bourse suspends your margin and shorts for 2 quarters. |
| **100** | **Indictment:** forced resignation from all company boards (you lose control votes for 4 quarters), your Ward Charters are suspended (no development, base rent only) for 4 quarters, and **Gaol for 2 turns**. Scandal then resets to 60. |

---

## 13. Contracts — the Notary's Desk

This is the heart of player interaction.

### 13.1 Core idea
Players can agree to **anything the engine can express**. A contract is a typed
document made of **clauses**. The engine:
1. validates it (both parties can perform at signing, with no impossible terms)
2. **escrows** pledged collateral
3. **executes** each clause automatically when its trigger fires
4. detects **breach** when a party cannot or will not perform
5. routes breaches to **remedies** (automatic collateral seizure) or to the **Court
   of Chancery**

### 13.2 Registered contracts vs handshake deals

| | **Registered contract** | **Handshake deal** |
|---|---|---|
| Where | Filed at the Bureau of Deeds | A phone call or a napkin |
| Fee | ƒ10 + 1% of face value (min ƒ10, max ƒ250) | Free |
| Visibility | **Public.** Its terms are printed in the Gazette's "Notices" column. | **Private** between the parties (until an audit or exposé) |
| Enforced by the engine | **Yes:** escrow, auto-execution, court | **No.** The engine *watches* it but never forces it. |
| If broken | Remedy or lawsuit | The engine detects non-performance (when the clauses are machine-checkable) and the breaker loses **Reputation −10**. The victim can "go to the papers" to publish it (the PGZ owner may refuse to print it, for a fee). |
| Good for | Loans, options, rent deals | Votes, secrets, bluffs and anything you don't want rivals to see |

Handshake deals use the same DSL, so the engine knows whether they were honoured. It
just won't make anyone honour them.

### 13.3 Clause vocabulary (the Contract DSL)
```
Trigger  := immediately | at_quarter(n) | every_quarter(from,to)
          | on_land(party, square) | on_event(kind) | if(condition)
Action   := pay(from, to, amount)
          | transfer_deed(from, to, square)
          | transfer_shares(from, to, ticker, qty)
          | rent_share(owner, beneficiary, square, pct)
          | rent_waiver(owner, beneficiary, square)
          | option(holder, writer, asset, strike, expiry, call|put)
          | loan(lender, borrower, principal, rate, term, collateral[])
          | restrict(party, "no_build" | "no_sell" | "no_bid", target)
          | vote_with(party, other, council_items)
          | first_refusal(grantor, holder, asset, price_rule)
          | assign(contract_id, from, to)            // sell your side of a contract (e.g. the shark debt)
Penalty  := liquidated_damages(amount) | forfeit(collateral) | lien(asset)
Condition:= cash(party) < x | price(ticker) > x | owns(party, square)
          | rating(party) <= BB | quarter >= n | in_condition(party, kind)
Meta     := registered: bool | expiry_quarter | governing: "exact" | "ambiguous"
```
Every contract compiles to JSON. That JSON is what the engine runs and what the
multiplayer server stores.

**Maximum term: 40 quarters.** There is no game length to bound a contract, so the
term is a fixed design constant: a contract's `expiry_quarter`, every scheduled
trigger (`at_quarter`, `every_quarter`) and every option expiry must fall within
**40 quarters (ten years) of the quarter it is drafted in**. A loan clause's own
term is likewise 1–40 quarters. A contract with no expiry is allowed, but the Notary
warns when it has standing clauses that would bind forever.

**Exact vs ambiguous clauses.**
- `pay`, `transfer_*`, `rent_*`, `option`, `loan`, `first_refusal` and `assign` are
  **exact**: the engine can verify performance from the action log, and either
  executes them automatically or detects the breach.
- `restrict` is **mostly exact**. The engine *blocks* a restricted action when the
  contract is registered.
- `vote_with` is **exact for council votes**, because votes are logged, but it is
  **ambiguous** if it covers "support" in general.
- Free-text **gentleman's clauses** (e.g. "act in good faith toward my Canal
  holdings") are allowed only in registered contracts, flagged ambiguous, and
  enforceable only through court (§14).

### 13.4 Example deals players will actually write
- "I'll pay you ƒ300 now if you waive my rent on Wharf Row for 4 quarters."
- "Lend me ƒ1,000 at 6% per quarter over 4 quarters, secured by my 20 FSI shares."
- "If PTC trades above ƒ80 by Q8, you sell me 10 shares at ƒ60." (a call option)
- "We split rent 50/50 on Embassy Row, and neither of us develops Canal District."
- "You vote with me on the zoning variance and I give you 25% of Tower rent for
  2 years."
- "If I go bankrupt, you get first refusal on my deeds at 80% of assessed value."
- *(new)* "I'll buy your Harbourmaster debt at 70 cents on the florin. You owe me at
  10% instead." (`assign`)

### 13.5 The agentic Notary (LLM-assisted)
A Claude-powered **Notary** sits on your desk as a typewriter. Its jobs:
1. **Drafting:** you type a deal in plain English. The Notary calls a single tool,
   `draft_contract`, whose input schema *is* the DSL. The engine validates it, and the
   Notary rewrites it in period legalese on letterhead.
2. **Counsel's opinion:** before you sign, the Notary reviews the contract for
   loopholes, missing collateral, unbounded obligations and asymmetric risk ("Clause 3
   has no expiry. You would waive rent forever.").
3. **Negotiation:** AI rivals use the same tool to counter-offer, so every AI deal is
   legible DSL, never hidden logic.
4. **Arbitration:** ambiguous breaches go to an AI **Judge**. It sees the contract
   plus the engine's event log and returns a structured ruling: `{liable, damages,
   remedy, reasoning}`.

**Hard rule:** the LLM never moves money. It only produces typed contracts and
rulings. The deterministic engine validates and executes them. That keeps the game
fair, reproducible and cheat-resistant in multiplayer.

**Safety & fairness details**
- **Prompt injection:** player-typed text is passed to the model as data inside
  clearly delimited fields, never as instructions. The Judge prompt sees both
  parties' submissions in symmetric form.
- **Replays:** each ruling is stored in the action log as data, so replays never
  re-call the model.
- **Ruling limits:** the engine caps rulings. Damages can be at most 2× the contract
  face value, and remedies must come from the fixed remedy list.
- **Offline fallback:** with the Notary off, a form-based drafting desk (dropdowns of
  clause types) produces the same JSON, and ambiguous cases fall back to the
  rule-based formula in §14.3.

---

## 14. Court of Chancery

### 14.1 Filing
- **Filing fee:**
  - **ƒ100** for exact-clause claims
  - **ƒ200** for ambiguous claims
  - **ƒ400** for an appeal
- Filing immediately places a **lien** on the disputed asset or on cash equal to the
  claim. The asset can't be sold, mortgaged or pledged until judgment.

### 14.2 Counsel

| Tier | Fee per case | Ambiguous-claim modifier | Jail appeal success |
|---|---|---|---|
| Clerk-at-law | ƒ50 | +0% | 30% |
| Competent Solicitor | ƒ200 | +10% | 45% |
| Barrister | ƒ500 | +20% | 60% |
| King's Counsel ("Silk") | ƒ1,200 | +30% | 75% |

The **Barrister** background gets +20% on top and pays half fees.

### 14.3 Duration and odds
**Exact claims → summary judgment at the next end of quarter.**
- If the action log shows the breach, the **plaintiff wins 100%**.
- Lawyers only affect damages (±10% per tier difference) and costs.
- If the log shows no breach, the claim is **dismissed** and the frivolous-suit
  penalty applies.

**Ambiguous claims → 1 + docketBacklog quarters** (backlog = 0–2, 1 per 3 open cases
city-wide).

The AI Judge produces an `evidenceScore` from −0.30 to +0.30. In offline mode a rule
table produces it instead: whether a relevant event happened, the timing, and any
prior conduct. Then:
```
P(plaintiff wins) = clamp(0.50 + evidenceScore
                         + (plaintiffCounsel − defendantCounsel)
                         + (repPlaintiff − repDefendant) / 200
                         + judgeTemperament,                       // ±0.05, per assigned judge
                         0.05, 0.95)
```
**Damages:**
- Exact claims: the contract's liquidated damages, or actual loss.
- Ambiguous claims: the Judge's figure, capped at 2× face value.

### 14.4 Settlement
- Either side may send a **settlement offer** (a new contract) at any time before
  judgment.
- **Offer-to-settle rule:** if the plaintiff rejects an offer and then wins less than
  it, the plaintiff pays the defendant's legal fees. Bluff wisely.

### 14.5 Remedies

| Remedy | What the engine does |
|---|---|
| Damages | Transfers cash. Shortfall becomes a court judgment debt (senior, §15). |
| Specific performance | Forces the transfer of a deed or shares. |
| Garnishment | X% of the defendant's rent goes to the plaintiff until it's paid. |
| Injunction | Blocks an action (build, sell, bid) for N quarters. |
| Contempt | Ignore any remedy for 1 turn → Gaol. |

### 14.6 Appeals, counter-suits and frivolous suits
- **Appeal:** one per case. The fee is 2× the original, it takes 1 quarter, and it
  reverses with probability 25% + counsel difference.
- **Counter-suit:** this joins the case at the same filing fee, and the Judge rules
  on both together.
- **Frivolous suit** (dismissed with no breach and evidenceScore below −0.2): the
  plaintiff pays the defendant's fees + ƒ100, scandal +5 and Reputation −5.
- **Docket:** every case is printed in the Gazette. Reputation hits apply when the
  judgment is published.

### 14.7 Landing on the Court of Chancery (square 30)
Roll 1d6:
- **1–2: Audit** (§4.2).
- **3–4: Summons.** The richest seat with any open dispute against you may file a
  claim fee-free.
- **5: Jury duty.** Skip your next desk phase, but collect ƒ50.
- **6: Clerk's favour.** One of your pending cases jumps the docket.

---

## 15. Insolvency & liquidation

### 15.1 Step by step
1. **Shortfall** at close of business (cash below 0). Margin calls and foreclosures
   are executed first.
2. **Grace (one desk phase).** You may:
   - sell stocks or buildings
   - mortgage deeds
   - take MBP or Harbourmaster loans
   - sell contracts
   - accept a rescue
3. **Receivership** if you are still below 0. The Receiver also takes control when
   **any unsecured debt** (an MBP loan with nothing pledged, a foreclosure
   deficiency, a Harbourmaster note) has gone **unpaid at three quarter-ends in a
   row**. Secured debts are foreclosed sooner, after two missed payments (§5).
   Once the Receiver is in control:
   - Every contract with you is frozen.
   - Assets are sold in **sealed-bid second-price auctions** (§3.4), from the most
     liquid to the least: stocks, then buildings, then deeds.
4. **Distribution waterfall:**
   1. **Secured creditors** from their own collateral (mortgages, margin, secured
      contracts, foreclosed first)
   2. **Tax arrears** (land tax, Assessor)
   3. **Court judgment debts**
   4. **Unsecured registered contracts and bonds**, pro rata
   5. **The Harbourmaster.** He doesn't queue: if he's owed money at this point, his
      claim has already been sold (§7.2, rung 5), and the buyer stands in line 4.
   6. Anything left over returns to the player.
5. If all debts are covered, receivership ends. You keep any assets left over, and
   your rating starts at CCC.
6. If debts are not covered, you are **bankrupt**.

### 15.2 White-knight rescue
At any point from Grace to the final auction, any seat may offer a **Rescue
Contract**. The rescuer assumes some or all debts in exchange for assets or equity.
For example: "I pay your debts in full; you transfer me all deeds and 60% of your
future rent for 8 quarters." If accepted, receivership ends immediately. The rescuer
gets Reputation +5.

### 15.3 Bankruptcy
- Your remaining assets are auctioned, and the seat is removed from contention.
- In **solo**, if you go bankrupt the game ends. You get a **Final Report** (a printed
  dot-matrix obituary of your empire), unless the comeback rule is on.

### 15.4 Comeback rule (optional, chosen at setup)
| Option | What happens |
|---|---|
| **Off** | Eliminated. |
| **Clerk's Restart** | You restart with ƒ500, no deeds, Reputation 30 and rating B. You can still win. |
| **Councillor** | You take an at-large council seat for the rest of the game, voting as you choose and open to "lobbying". You score as *Kingmaker*: you win if the seat you backed most wins. |
| **Barrister** | You become a lawyer NPC whom other seats hire. You earn their fees, and you win if you finish with the most fees earned. |

---

## 16. Players, AI rivals & the min–max seat system

### 16.1 Seat count

| Mode | Humans | AI seats | Notes |
|---|---|---|---|
| Solo | 1 | 3–7 | Default: 1 v 5. Rival count is the difficulty lever. |
| Hot-seat | 2–8 | fill | Pass-the-desk on one computer or tablet (browser or Mac app). |
| Online | 2–8 | fill | AIs replace players who drop out, and players can reclaim seats. |

**Minimum is 1 human + 1 rival; maximum is 8 seats.** Pacing scales through the
Quarter Clock (§3.1):
- **Fewer seats:** more rounds per quarter.
- **More seats:** less per-seat liquidity, more contracts and a busier council.
- **Simultaneous desk phase** in multiplayer, so only the roll and its square are
  sequential.
- **No time limit.** A game is played **to the end**: until one magnate is left
  solvent, or someone achieves an instant victory (§16.2). A fixed game length would
  favour stock-market players, who can stay liquid and value positions at the bell,
  so the game never ends on a clock.
- **Turn timer** (online): 90 seconds per roll phase. The desk phase runs during other
  seats' rolls.

### 16.2 Victory conditions
- **Last magnate standing** (always on): everyone else is bankrupt.
- **Optional instant victories** (toggled at setup), which end the game the moment
  they are achieved:
- **Mayor of Porthaven:** control 7 of 13 council seats (disposition +30 or more) for
  2 consecutive quarters.
- **Monopolist:** hold 3 Ward Charters plus a utility, plus a majority stake in 2
  listed companies.
- **Secret objectives** (optional): each player draws a hidden agenda card ("Own every
  tram line", "Bankrupt the player to your left", "Pass three Infrastructure Bills").

### 16.3 The "min–max" character system: Backgrounds, Credentials, Vices

> **Solo only.** Backgrounds, perks and vices give variety in single-player games
> against AI magnates, and the AI rivals use them as their personalities. **In
> multiplayer every player is identical** (ƒ2,000 cash, no background), which keeps
> competition between friends fair.
**Point-buy budget: 10 points.** Backgrounds cost 3–6, perks 1–3, and vices give back
1–3. Every perk has a counter-play.

**Backgrounds (pick 1)**

| Background | Cost | Effect |
|---|---|---|
| *Old Money* | 6 | +ƒ1,000 start, AA rating start, −10% council influence ("out of touch"). |
| *Self-Made* | 3 | One build per quarter at a 25% discount. |
| *Ex-Banker* | 5 | −0.5% on all loans. Sees the Exchequer's next base-rate move. |
| *Union Man* | 4 | Your wards never strike. +10 disposition with Populists. |
| *Barrister* | 4 | +20% court odds, half filing and counsel fees. |
| *Speculator* | 4 | Sees intra-quarter ticks one tick early. Market Tips are 80% true. |
| *Party Man* | 5 | Starts with one councillor at +30 disposition. |
| *Harbour Rat* *(new)* | 3 | The Harbourmaster's rate is 15% per quarter. Smuggling busts only 5% Gaol. Reputation starts at 40. |

**Credentials (earned in play; each unlocks a choice of one perk)**

| Credential | Earned by | Example perk |
|---|---|---|
| Charter Holder | Your first Ward Charter | Zoning variances cost you ƒ0 to table. |
| Bondholder | Holding ƒ2,000+ in bonds | Your bond coupons are −1%. |
| Board Member | Controlling a company | +5% dividend payout without a Reputation hit. |
| Kingmaker | Passing 3 motions you tabled | One free re-vote per year. |
| Litigator | Winning 3 cases | Opponents' frivolous-suit threshold is stricter. |
| Fixer | 5 handshake deals honoured | Your handshakes count as registered for Reputation gains. |

**Vices (optional, give back points)**

| Vice | Points | Drawback |
|---|---|---|
| *Gambler* | +2 | Must buy at least one stock each turn. |
| *Scandal-Prone* | +2 | +50% scandal from every source. |
| *Paranoid* | +1 | Cannot sign contracts longer than 4 quarters. |
| *Spendthrift* | +2 | Must spend ƒ50 per quarter on "lifestyle" (a Luxury Levy on yourself). |
| *Feud* | +3 | One AI rival is your sworn enemy (disposition −50, it sues you on sight). |

### 16.4 AI magnates (solo opponents)
Each AI is a **utility function + personality weights**, so they behave legibly. Every
AI action is a normal engine action, and every AI deal is legible DSL.

| Rival | Style |
|---|---|
| **Baron Ashgrove** | Land hoarder. Sells a deed only at a steep premium, borrows heavily to develop. |
| **Mrs. Vell** | Value investor. Buys stocks in busts, hates debt. |
| **"Lucky" Corran** | Speculator. Margin, momentum, frequent default risk. A Harbourmaster regular. |
| **Councillor Brask** | Political. Buys influence and tables motions against the leader. |
| **The Hollis Trust** | Conservative bond-buyer. Lends to everyone at high rates. |
| **Dmitri Sol** | Litigator. Writes tricky contracts and sues often. |
| **Widow Marchetti** | Utility collector. Rate cases every year. |

**Decision model.** Each turn the AI scores candidate actions with
```
score(action) = Σ_k w_k(personality) × feature_k(state after action)
```
The features are: net worth, liquidity (cash ÷ next quarter's obligations), charter
progress, council influence, rating, scandal, how strongly the action blocks the
leader, and risk (variance of outcomes).
- **Difficulty** scales the AI's *information* (how accurately it estimates the cycle
  phase: noise on its phase belief) and its *discipline* (a softmax temperature over
  action scores), not cheats.
- AIs negotiate through the same contract DSL. In Notary mode they get LLM-written
  prose and counters (§13.5), but their *decision* to accept or reject is always the
  deterministic utility function.

---

## 17. Cards & events

### 17.1 Gazette (public news, squares 2, 17 and 33)
1. **HARBOUR FIRE AT PIER 7.** The Harbour Fire disaster (§11.6) strikes immediately.
2. **TRAMWAY WORKERS WALK OUT.** Tram squares charge nothing this round. PTC −10%.
3. **ROYAL VISIT ANNOUNCED.** Embassy Row & Crown Heights LVI +5%. Mood +5.
4. **TYPHOID SCARE IN OLD MARKET.** If Waterworks upkeep was skipped last quarter: an
   outage, and the holder is sued. Otherwise PWW +5% ("praised for clean water").
5. **FOUNDRY WINS NAVAL CONTRACT.** FSI earnings +40% next quarter.
6. **GAZETTE EXPOSES COUNCILLOR.** A random Corrupt councillor resigns, and a
   by-election follows next quarter. Anyone who bribed them: scandal +10.
7. **RUN ON THE MERCHANT BANK.** MBP −20%. Margin maintenance rises to 40% this turn.
8. **COLD SNAP GRIPS CITY.** GLC +15%. Every ward under a Gouging rent policy strikes
   at once.
9. **SPECULATIVE MANIA.** σ doubles for one quarter. All stocks +5%.
10. **UNIVERSITY RECEIVES ENDOWMENT.** University Heights LVI +8%.
11. **DOCKERS UNIONISE.** HSL wage bill +ƒ100 permanently. Docks rent policy is capped
    at Firm.
12. **AIRSHIP MAST PROPOSED.** The Airship Mast Infrastructure Bill is tabled
    automatically.
13. **TREASURER MISSING, BOOKS "MISPLACED".** The seat with the highest net worth is
    audited.
14. **CRIME WAVE IN THE FOUNDRY.** Foundry crime +2.

### 17.2 Ministry Memo (policy, squares 7, 22 and 36)
1. **Exchequer Raises Base Rate.** +1 percentage point now (outside the 0.5 cap).
2. **Exchequer Cuts Base Rate.** −1 percentage point now.
3. **Notice of Audit.** You are Audited (§8.1).
4. **Housing Subsidy.** Collect ƒ25 per Terrace and Tenement you own.
5. **Luxury Surcharge.** Pay ƒ50 per Tower you own.
6. **Public Works Tender.** A sealed auction among all seats for a city contract. The
   winner pays their bid now and receives ƒ150 per quarter for 4 quarters. FSI +5%.
7. **Capital Gains Bill Tabled.** Added to the next agenda.
8. **Census Reassessment.** Every ward's LVI is randomly adjusted ±5%, and land tax is
   recalculated.
9. **Commendation for Civic Service.** Reputation +5, scandal −10, and the Celebrated
   condition.
10. **Summons to Chancery.** Advance to the Court of Chancery (collect the stipend if
    you pass the Customs House).
11. **Import Tariff Imposed.** HSL −10%, FSI +5%.
12. **Ministry Requisition.** The Ministry compulsorily buys your cheapest undeveloped
    deed at 110% of list. You may appeal (an exact claim).
13. **Clerical Error in Your Favour.** Collect ƒ100. A registered contract is created
    automatically: you repay ƒ100 to the Ministry in 4 quarters.
14. **Cycle Advisory.** The current phase's chance of advancing ±15% for one quarter.
    Only *you* know which way.

### 17.3 Market Tip (private, drawn on the Bourse square; 70% true)
1. "PTC ridership will beat forecast." (earnings +25%)
2. "A pipe audit is coming at the Waterworks." (PWW −20%)
3. "GLC directors are quietly selling." (−15%)
4. "FSI is about to land a big order." (+30%)
5. "HSL has unreported hull losses." (−25%)
6. "MBP is sitting on bad loans." (−20%)
7. "PGZ circulation is surging." (+20%)
8. "CHR's land bank will be revalued upward." (+20%)
9. "A takeover bid for [random ticker] is being prepared." (+15% when announced)
10. "The Exchequer will surprise markets next quarter." (base rate ±1 point; the tip
    names the direction)
11. "Someone at this table is short [ticker]." (reveals whether any seat holds a
    short position in it)
12. "The Harbourmaster is buying [ticker] with dirty money." (+10%, then a 30% chance
    of a −25% crash when the police raid)

---

## 18. The living city map *(new)*

The map is **not static**. It is a pixel-art city, seen in a gentle top-down
three-quarter view, that visibly records everything that happens. The engraved
"surveyor's plat" view is one tap away (§18.7).

### 18.1 Structure
- The 40 squares form the **ring road** of Porthaven. Each street square is a **city
  block** of 1 lot in the ring, with the ward's neighbourhood art filling the space
  behind it. Corners are landmark buildings: the Customs House, the Gaol, the Bourse
  and the Court of Chancery.
- The centre of the ring holds the **Harbour**, the **Council Chamber dome**, the
  **Canal**, and the **Power Station site** at the harbour's edge, where the plant rises if its bill
  passes.
- **Art scale:**
  - base tile **16×16 px**, rendered at an integer scale (×3 on phones, ×4 on tablets and
    Mac)
  - buildings up to 16×64 px for Towers
  - nearest-neighbour filtering only

### 18.2 Development is visible
| Level | Sprite |
|---|---|
| Lot | Grass, a fence, a "FOR SALE — Apply Bureau of Deeds" sign. Once owned, the sign changes to a SOLD placard in the owner's colour. |
| *(construction)* | **Scaffolding**, a crane arm and a little cart of bricks. Workers animate. It lasts one turn. |
| Terrace | A row of 2–3 small houses with chimneys and washing lines. |
| Tenement | A 3–4 storey brick block with fire escapes and window boxes. |
| Block | A 6-storey office or apartment block with a shopfront ground floor. |
| Tower | An art-deco tower with a spire, a rooftop sign with the owner's monogram, and a blinking aircraft light at night. |

Each **ward has its own architectural vocabulary**, so the same level looks different
in each ward:

| Ward | Vocabulary |
|---|---|
| Docks | Warehouses, cranes, crates, gulls |
| Tannery Hill | Soot-stained brick, tall chimneys, drying racks |
| Old Market | Timber gables, market stalls and awnings |
| Foundry | Sawtooth roofs, smokestacks with ember glow |
| Canal | Brick lofts, lock gates, moving barges |
| University | Sandstone, spires, quads with trees |
| Embassy Row | White stucco, flags, gated gardens |
| Crown Heights | Marble, fountains, deco towers |

### 18.3 Time and weather
- **Day/night per round.** Each round of the Quarter Clock advances the time of day
  (dawn → noon → dusk → night), with a palette-swap shader. At night, windows light up
  based on occupancy, which is high in rich wards and low in Blighted ones.
- **Seasons per quarter:**
  - Q1 spring: blossoms in University and Crown
  - Q2 summer: bright, long shadows
  - Q3 autumn: leaf litter
  - Q4 winter: **snow on roofs**, steam from gas vents, braziers at tram stops
- **Weather events:** fog over the Harbour in a Bust (the city literally looks
  uncertain), and rain during Contraction.

### 18.4 State shown on the map
| Game state | Visual |
|---|---|
| Ownership | **Coloured awnings, pennants and door paint** in the owner's colour, plus a pattern (stripes, dots, chevrons) for colour-blind safety. |
| Blight | Boarded windows, litter, broken lamp posts, a stray cat. |
| Gentrified | Street trees, café awnings, a flower seller. |
| Crime | Night-time shadows, a lurking figure, police lanterns when the police budget rises. |
| Strike | **Picket lines** with placards outside the ward's buildings. Shutters closed. |
| Outage | The ward's windows go dark. A utility van with a ladder. |
| Fire / disaster | Animated flames and smoke columns, a fire engine. Burnt shells remain until rebuilt. |
| Utilities | **Water towers** grow on roofs as usage climbs. **Gas holders** (telescoping tanks) rise and fall with demand. **Telephone poles and wires** thicken. **Power lines and pylons** appear across the city when the Power Station Bill passes. |
| Trams | **Trams move along the lines** each round. A busier PTC means more trams. During a strike they sit idle in the depot. |
| Council sitting | **Crowds gather** at the Council Chamber steps at end of quarter. Placards show the top motion. |
| Economy | Pedestrian and cart density ∝ LVI × cycle. Bunting during a Boom, breadlines during a Bust. |
| The Harbourmaster | A single lit window in the warehouse on Wharf Row, and a black car that parks outside the office of whoever owes him. |
| Bankruptcy | The Receiver's notice nailed to the doors, and a FOR AUCTION sign. |

### 18.5 Moments
Big events trigger a 3–5 second **vignette**: the camera eases to the spot. A Tower
topping-out with a flag raised; a fire; a strike; the Power Station lighting up the
whole city one ward at a time. These can be skipped and turned off.

### 18.6 Interaction
- Pinch or scroll to zoom, drag to pan.
- **Tap a lot** to open its deed folder: owner, level, rent, LVI and any liens.
- Long-press for a quick ledger card.
- Tokens are pixel-art figures: a top-hatted magnate in each seat's colour. Moves
  animate along the ring road.

### 18.7 The surveyor's plat overlay
- A toggle switches the map into an **engraved plat view**: sepia linework, ward
  boundaries, lot numbers, hatching for development level, and red-ink liens and
  mortgages.
- This is the "information" view, built for planning deals.
- The transition is a paper overlay sliding over the pixel city.

---

## 19. Aesthetic bible — "Bureaucratic intaglio meets desk simulator"

The full visual direction, with rendered examples (palette, type, banknotes, deeds,
stamps, CRT ticker, desk layout and the evolving pixel map), lives in
**`docs/art-direction.html`**. Summary:

- **Engraved banknote / intaglio:** guilloche rosettes, hatching, microtext borders,
  serial numbers and seals. These are generated procedurally per serial number for
  money, deeds, share certificates and bonds.
- **Paper materials:** manila folders, carbon copies, ledger paper with red/blue
  rules, punched index cards, perforated forms.
- **Desk objects as UI:**
  - **Ledger** = balance sheet
  - **In-tray** = notifications
  - **Rubber stamps** = confirm actions
  - **Ticker + CRT** = Bourse
  - **Rotary telephone** = negotiate, the Harbourmaster and bribes
  - **Typewriter** = the Notary
  - **Pneumatic tube** = incoming contracts
  - **Adding machine** = loan calculator
  - **Wall map** = the living city
- **Early computing:** green or amber CRT panels, punch-card tables, `READY.`
  prompts, dot-matrix statements.
- **Palette:**

| Token | Hex | Token | Hex |
|---|---|---|---|
| `paper` | `#EFE6CF` | `paper-shade` | `#E2D5B5` |
| `ink` | `#2B2A26` | `intaglio-green` | `#2F4F3A` |
| `intaglio-sepia` | `#6B4A2B` | `stamp-red` | `#A3271F` |
| `carbon-blue` | `#2A3F6B` | `phosphor` | `#7CFF7A` |
| `crt-bg` | `#0E1A10` | `brass` | `#B08D3C` |
| `desk` | `#3A2A1E` | | |

- **Type:**
  - engraved headings: *IM Fell English SC* / *Cormorant SC*
  - typewriter body: *Special Elite* / *Courier Prime*
  - terminal: *VT323* / *IBM Plex Mono*

  All fonts are licensed for bundling (OFL).
- **Feel:** every confirm is a stamp (random rotation, ink bleed, a *thunk* and a
  haptic), money counts out as banknotes, ticker chatter scales with volatility, and
  the typewriter clatters and *dings*.

---

## 20. Technical architecture — one TypeScript codebase (browser + Mac)

**Decision:** one TypeScript codebase runs everywhere.
- **Browser game first,** so friends can play tonight.
- **Mac app:** a Tauri wrapper of the same web client.
- **No iOS/iPad/iPhone.** Mac and browser only (decided 2026-11-26).

The engine is UI-free, so every client runs exactly the same rules.

### 20.1 Repository layout (npm workspaces)
```
lien-and-ledger/
├─ packages/
│  ├─ engine/            pure, deterministic TypeScript. No DOM, no Node APIs, no Date/Math.random.
│  │   ├─ rng.ts           seeded PRNG (PCG32 / xoshiro128**), separate streams: dice, market, events, ai
│  │   ├─ money.ts         integer florins; rates in basis points (bp); safe integer guards
│  │   ├─ fixedmath.ts     deterministic sqrt / exp / log approximations (no engine-specific Math drift)
│  │   ├─ board.ts         squares, wards, price & rent tables (§2)
│  │   ├─ state.ts         GameState (plain JSON-serialisable objects)
│  │   ├─ actions.ts       Action union type (every player / AI / system action)
│  │   ├─ events.ts        Event union type (what happened, for UI + log)
│  │   ├─ reducer.ts       reduce(state, action) → { state, events } (throws on illegal actions)
│  │   ├─ economy.ts · market.ts · credit.ts · harbourmaster.ts
│  │   ├─ council.ts · utilities.ts · tenants.ts · court.ts
│  │   ├─ contracts/       DSL types, validator, executor, breach detector
│  │   ├─ view.ts          redact(state, seat): the hidden-information filter
│  │   └─ rules.ts         every tunable number in one place (JSON-overridable)
│  ├─ ai/                rival utility functions + personalities (emit ordinary Actions)
│  ├─ sim/               CLI: `npm run sim -- --games 10000 --seats 6 --seed 1`
│  ├─ server/            authoritative Node WebSocket game server (+ Notary proxy later)
│  └─ web/               Vite client: HTML/CSS desk UI + Canvas 2D pixel-art city map
└─ apps/
   └─ mac/               Tauri wrapper of packages/web (+ optional embedded LAN server)
```

### 20.2 Engine principles
- **Action-sourced:** `game = actions.reduce(reduce, initialState(seed, rules))`.
  Saves, replays, undo (solo), spectating and multiplayer all come from this one idea.
- **Deterministic everywhere:** the same seed + the same actions give the same state
  in Chrome, Safari, Firefox, Tauri's WebKit and Node.
  - **Money is whole florins as integers.** Rates are **integer basis points**. All
    division rounds by one documented rule (half-even, applied per transaction).
  - **No floats in game logic.** Engine-specific `Math.exp/log/pow` results are
    banned; `fixedmath.ts` provides deterministic versions.
  - `Math.random` and `Date` are banned in the engine (an ESLint rule enforces it).
- **Pure and testable:** no I/O, no timers, no globals. The AI is a separate package
  that only emits `Action`s.
- **Rules as data:** every number in this document lives in `rules.ts`, so the
  simulation can tune without code changes.
- **Finance math:** `docs/ECONOMY_MATH.md` is the **canonical** specification for
  bond pricing, yields, amortisation, credit spreads, margin and money-conservation
  invariants. Where this document and that one disagree, ECONOMY_MATH.md wins.

### 20.3 Web client (`packages/web`)
- **Vite + TypeScript.** The desk UI is plain HTML/CSS (paper, stamps, ledger, CRT
  ticker), so it is accessible and easy to theme. The **living city map** is drawn on
  **Canvas 2D** at a low native resolution and scaled up with
  `image-smoothing: off` for crisp pixels. The day/night and season palette swaps are
  done by recolouring sprites through lookup tables.
- **Layouts:**
  - **Desktop / Mac:** the full desk, with the map in the centre, the ledger on the
    left, the Bourse CRT on the top right, and the in-tray and telephone at the
    bottom.
  - **Tablet:** the same desk, touch-first.
  - **Phone:** a "pocket ledger" with the map full-screen and a bottom sheet with tabs.
- **Saves:** solo games are stored as action log + seed + rules version in
  IndexedDB, with export and import as a `.ledger` JSON file.
- **Sound:** WebAudio, with pitch-randomised samples. **Haptics:** Force Touch trackpad feedback
  in the Mac app where available.
- **Accessibility:** scalable text on all paper forms, ARIA labels for every desk
  object, colour-blind-safe ownership patterns, and a "reduce motion" switch.

### 20.4 Multiplayer server (`packages/server`)
- **Authoritative Node WebSocket server** running the *same* engine package. Clients
  send `Action`s. The server validates them with the reducer, appends them to the
  room's log and broadcasts `Event`s.
- **Room codes for friends:** create a room, get a 5-letter code (e.g. `QUILL`), and
  share it. Seats can be humans, AI or open. The host chooses the rules and the
  number of seats.
- **Hidden information:** the server keeps the full state and sends each client
  `redact(state, seat)`: no other seat's handshake deals, Market Tips or hidden
  scandal.
- **Simultaneous desk phase:** desk actions carry `(seat, turnIndex, clientSeq)`. The
  server orders them by arrival and rejects any that conflict with the current
  state.
- **Hot-seat** mode runs entirely in the browser with no server: one device passes
  round the table.
- **Reconnect:** a returning client gets the log from its last event. An AI takes over
  a disconnected seat after 2 minutes, and the player can reclaim it.
- **Persistence:** at first the room log lives in memory with snapshots to disk.
  SQLite or Postgres comes later, for async games.
- **Hosting:** any small Node host. The **Mac app can embed the server for LAN play**
  (Tauri sidecar): one Mac hosts and friends on the same Wi-Fi join from a browser.

### 20.5 The Notary (LLM) integration
- **Called only from the server.** API keys never reach a client. Solo players on the
  Mac app may run the embedded server with their own key, stored in the macOS
  Keychain.
- **Tools given to the model** (JSON Schemas generated from the engine's TypeScript
  DSL types, so they can't drift):
  - `draft_contract(dsl)`
  - `review_contract(dsl) → findings[]`
  - `counter_offer(dsl, constraints)`
  - `rule_on_dispute(contract, evidence) → {liable, evidenceScore, damages, remedy, reasoning}`
- Every output is validated by the engine. If validation fails, the model is
  re-prompted once, then falls back to the form-based desk. Rulings are stored in the
  action log as data, so replays never re-call the model.
- **Cost and latency:**
  - use a small model for drafting and the top model for rulings
  - cache prompts
  - limit each seat to N calls per quarter (the "typing ribbon" meter)
  - show the typewriter animation while waiting

### 20.6 Testing
- **Vitest** unit tests for every rule.
- **Golden replays:** stored action logs must reproduce identical final-state hashes
  in Node, Chromium and WebKit (Playwright), in CI.
- **Property tests (fast-check):**
  - money is conserved (except for defined sources and sinks; see ECONOMY_MATH.md)
  - no negative share counts
  - every contract completes, is breached or expires
- **The simulation harness:** headless AI-vs-AI games for balance reports (§21).

---

## 21. Roadmap

Sizes are relative (S/M/L/XL). Each phase ends with something playable you approve
before the next one starts.

### Phase 0 — "Tonight build": a playable browser game *(M)*
- **Goal:** friends can play in a browser tonight, either hot-seat on one machine or
  online with a room code.
- **In scope:**
  - the 40-square board (§2.1)
  - dice and movement, the Customs House stipend and the Quarter Clock
  - buying, declined-purchase auctions (a simple version) and rent
  - Ward Charters and building Terrace → Tower (zoning caps off)
  - Gazette and Memo cards (a starter set of about 8 each)
  - the Debtors' Gaol (the basic rules)
  - mortgages and **MBP bank loans** (fixed term, amortising per ECONOMY_MATH.md)
  - a simple credit rating
  - **8 listed stocks** with the quarterly price model, intra-quarter ticks, and buy
    and sell
  - **simple contracts:** cash, deed and share swaps, rent waivers and simple loans
    between players, built with a form, registered and auto-executed
  - bankruptcy (eliminated, with assets auctioned or returned to the bank)
  - the desk UI with the core aesthetic (paper, stamps, ledger, CRT ticker)
  - the pixel city map with buildings that change by level and ownership colours
  - a basic AI to fill empty seats
  - played to the last magnate standing, with no time limit (§16.1)
- **Out of scope:** council, utilities rate cases, the Harbourmaster, courts, margin
  and shorts, IPOs, the LLM Notary, and most of the animation.
- **Done when:**
  - 2–8 people can finish a game in one evening, both hot-seat and online
  - the server's state matches every client's (hash check each turn)
  - nobody needs the rules explained twice

### Phase 1 — Engine hardening + simulation harness *(L)*
- **Deliverables:**
  - engine refactor into its final shape
  - property tests and golden replays across Node, Chromium and WebKit
  - the `sim` CLI
  - a **balance report from 10,000 games**, covering:
    - how many quarters games take to reach a last magnate standing (the harness
      stops a game at a safety cap and reports it as unfinished; this is never a
      game rule)
    - bankruptcy timing
    - first-mover advantage
    - win-rate by AI personality
    - land vs stock share of net worth
    - defaults per cycle phase
  - a full ECONOMY_MATH.md implementation: bonds, yields and spreads
- **Done when:**
  - every replay is deterministic in all three runtimes
  - no AI personality wins more than 30% (6 seats)
  - most games reach a last magnate standing within ten in-game years (40 quarters)

### Phase 2 — Solo depth + Mac app *(L)*
- **Deliverables:**
  - the AI rivals with personalities (§16.4)
  - the macro cycle with visible signals
  - insurance, crime and disasters
  - the Conditions system, the full Gaol and the Infirmary
  - **the Tauri Mac app**, with offline solo and a LAN host
  - saves and replays
  - more pixel art (4 wards done) plus day/night
- **Done when:** a full solo game, played to the end, is fun, with notes from at least 5
  playtest sessions, and the Mac app is signed and runs offline.

### Phase 3 — Finance depth *(L)*
- **Deliverables:**
  - margin, shorts, player bonds, IPOs and takeovers
  - the Harbourmaster with its full escalation ladder
  - all 8 wards' art, plus seasons, trams, fires and utilities on the map
- **Done when:** the simulation is re-balanced, and the Harbourmaster is used in
  20–40% of games without being dominant.

### Phase 4 — Council, utilities, courts, full contracts *(L)*
- **Deliverables:**
  - council voting, motions, the Mayor, elections and mood
  - utility rate cases, outages and tenders
  - tenants and strikes
  - reputation and scandal
  - the full contract DSL, with registered vs handshake deals
  - the Court of Chancery (rule-based)
  - AI contract offers
- **Done when:** a politics-only win is possible in tests, and a fuzz test of
  100,000 random contracts finds no money loop.

### Phase 5 — The AI Notary *(M)*
- **Deliverables:**
  - server-side drafting, counsel's opinion and AI-negotiated counters
  - the AI Judge
  - bring-your-own-key in the Mac app
  - cost and latency telemetry
- **Done when:**
  - 95% or more of a 200-deal test set compiles to a valid DSL within two tries
  - rulings are always schema-valid
  - the average draft returns in under 6 seconds

### Phase 6 — Multiplayer polish *(L)*
- **Deliverables:**
  - accounts (optional), persistent rooms and async games
  - spectators
  - turn timers
  - AI takeover and reclaim
  - moderation basics
  - a hosted server with monitoring
- **Done when:** 8-human games run to the end with no desyncs, and a seat that drops out
  and returns resumes cleanly.

### Phase 7 — Tutorial and polish *(L)*
- **Deliverables:**
  - the tutorial *"Your First Day at the Bureau"*
  - vignettes and full sound
  - accessibility pass
  - PWA install
  - a signed and notarised Mac beta
- **Done when:** at least 80% of new players finish the tutorial unaided, and
  crash-free sessions are above 99.5%.

### Phase 8 — Launch *(M)*
- **Deliverables:**
  - a public web release
  - the Mac app (direct download, then the Mac App Store)
  - a pricing model (free web multiplayer, premium Mac app, and an optional
    Notary subscription to cover LLM costs)
- **Done when:** both platforms are live, and the first-week crash and cost
  dashboards are green.

**Later ideas:** scenario editor, custom cities, seasonal "Gazette challenges",
modding the rules JSON, and a fully native Swift client if it's ever needed (the
server protocol is plain JSON).

---

## 22. Risks & how we de-risk them

| Risk | Why it matters | De-risk |
|---|---|---|
| **Too complex to learn** | Fifteen interlocking systems, all open from turn one (§3.2) | Phase 0 ships only the core. Then the three-tier information hierarchy (GAME_UX §4.1: what needs you first, everything else on demand), a tutorial campaign, plain-language hints on every Docket line, and Counsel's-opinion explanations. Nothing is time-locked. |
| **Snowballing leader** | Classic genre problem, worse with leverage | Council Populists, AIs that target the leader, anti-landlord motions, takeovers and scandal. Measure leader-at-Q8 → winner conversion in the simulation. |
| **Games that drag on** | No time limit (§16.1): two careful magnates can stay solvent for a long time | The optional instant victories, and a simulation metric (games still unfinished at the harness's 40-quarter safety cap) to balance against. |
| **8-player games drag** | 16 rolls per quarter × many systems | The simultaneous desk phase, roll timers, auto-pay and the "auto-clerk". |
| **Contract exploits** | Players will find money loops | Gift tax on off-market transfers, contract fuzzing, money-conservation property tests (ECONOMY_MATH.md), and judge damage caps. |
| **Finance math errors** | Wrong bond and loan math feels unfair and breaks balance | A single canonical spec (ECONOMY_MATH.md), integer money, golden tests from worked examples, and invariant checks on every reduce in debug builds. |
| **Cross-runtime determinism** | V8 (Node) vs WebKit (Safari/Tauri) `Math` differences cause desyncs | Integer money, fixed-point math, seeded PRNG, an ESLint ban on `Math.random`/`Date`/float math in the engine, cross-runtime golden replays in CI, and per-turn state hashes. |
| **Cheating in the browser** | Clients can be modified | The server is authoritative and validates every action. Clients get redacted views, so secrets never leave the server. |
| **LLM cost and latency** | Notary calls in 8-player games | Server-side only, a small model for drafting, prompt caching, the ribbon meter, the offline form desk, and rulings stored, not re-run. |
| **LLM unfairness or injection** | Players may "talk" the Judge into things | Symmetric prompts, player text passed as data, schema-validated outputs, engine caps, and logged, appealable rulings. |
| **Pixel art scope** | 8 wards × 5 levels × variants × seasons | A modular sprite kit composed in code, palette-swap tables for seasons and night, and 2 wards first, then the rest. |
| **Web performance on phones** | A big animated map | A low-resolution canvas scaled up, dirty-rectangle redraws, and pausing animation when the tab is hidden. |
| **Dark themes** (loan shark, bribery) | Store ratings, tone | Kept off-screen and noir-comic, plus a "Clean City" toggle. |

---

## 23. Open decisions (for you)

1. **Working title.** Keep *Lien & Ledger*, or brainstorm alternatives?
2. **Mortgage rule:** classic (no rent while mortgaged) or modern (50% rent)? Or a
   setup option?
3. **Comeback rule default** for multiplayer: Off, Clerk's Restart, Councillor or
   Barrister?
4. **How dark is the default?** The Harbourmaster and bribery on by default, or opt-in
   ("Clean City" by default)?
5. **Default solo setup:** 1 v 5, played to the last magnate standing?
6. **Notary business model:** BYO key only, a subscription, or a bundle of a few free
   Notary calls per game?
7. **Free-text gentleman's clauses:** allow them at launch, or keep contracts purely
   machine-checkable until the Judge is proven?
8. **Platforms:** decided. Browser + Mac (Tauri) only, with no iOS.
9. **Board size:** 40 squares, 8 wards as specified, or a larger "Dynasty" board
   later?
