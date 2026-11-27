# ECONOMY_MATH — the canonical financial specification

> **Precedence.** This file is the single source of truth for every formula that
> moves money, prices a security or computes a rating. Where `GAME_DESIGN.md`
> disagrees, this file wins. §15 lists every reconciliation against GAME_DESIGN v2.
> All worked examples were computed numerically (scripts in the repo's
> `tools/calibration/`, to be added with the engine), not by hand.

---

## 0. Goals

1. **Correct.** The formulas are standard finance (annuities, discounting, yield
   curves, credit spreads, margin), applied consistently.
2. **Conserved.** Money and securities are never created or destroyed by accident.
   Every flow has a named source and sink, and the books always balance.
3. **Deterministic.** The same seed and the same actions give the same game, down to
   the cent, on Node (the server), WebKit (the Mac app) and Chromium (browsers).
4. **Unexploitable.** No sequence of legal actions makes risk-free money. Where a
   loophole could exist (round-trip trading, price manipulation to trigger contracts,
   end-of-game pumping), the spec closes it explicitly.
5. **Legible.** Every number shown to a player can be explained on a "show working"
   card.

---

## 1. Units, rounding and determinism

### 1.1 Units
| Quantity | Stored as | Display |
|---|---|---|
| Money | **integer cents** (ƒ1 = 100¢), JS `number`, asserted `Number.isSafeInteger` | `ƒ1,234` on the board, `ƒ62.40` for securities |
| Interest rates, spreads, yields | **integer basis points per annum** (1 bp = 0.01%) | `8.00% p.a.` |
| Quarterly rate | derived: `i = bp / 40000` | `2.00% / qtr` |
| Share counts, bond units | integers | — |
| Prices of securities | integer cents per share, or cents per ƒ100 face | `62.40`, `96.34` |
| Indices (LVI, multipliers) | integer **millis** (1.000 = 1000) | `1.000` |

### 1.2 Rounding
- Every amount that is **posted** (actually moves between accounts) is rounded
  **once**, to the cent, using **round-half-even** (banker's rounding), which has no
  systematic bias.
- Intermediate calculations may use float64, but a float **never** lands in state.
  The only exceptions are cached display values.
- Schedules (loans, bonds) round each period's amount independently, and the **final
  period absorbs the residual** so the totals are exact (see §5.2).

### 1.3 Determinism across JS engines
IEEE-754 guarantees correctly rounded `+ − × ÷` and `sqrt`, so those are identical on
every engine. `Math.exp`, `Math.log`, `Math.pow`, `Math.sin` and similar are **not**
guaranteed identical across V8 and JavaScriptCore. Therefore:
- The engine ships its own `detExp`, `detLn` and `detPow(x, n)`. `detPow` handles
  integer `n` by repeated squaring and real `n` via `detExp(n·detLn(x))`. They are
  built only from `+ − × ÷`, using range reduction plus fixed-length polynomial or
  series evaluation. Golden tests compare them against high-precision reference
  values to 1e-15 relative error.
- **Gaussian draws** use the **Marsaglia polar method**, which needs only `detLn` and
  `sqrt`, never `sin` or `cos`.
- **RNG:** `sfc32` (128-bit state) seeded from the game seed. There is one
  **independent stream per subsystem**: `dice`, `market`, `events`, `ai`, `cards`
  and `court`. Adding a feature that draws market numbers can never change the dice.
- Iterative solvers (yield-to-maturity) run a **fixed** iteration budget with a
  deterministic stopping rule (§7.4).

---

## 2. The accounting model (double-entry)

### 2.1 Entities
| Entity | Role | May go negative? |
|---|---|---|
| **Seats** (1–8) | Players and AIs | No. Negative cash triggers the shortfall procedure. |
| **Companies** (8 listed + IPOs) | Have cash, earnings and shares | No. A shortfall triggers a company loan from MBP, then default. |
| **MBP** | The bank (also a listed company): lends, takes deposits, runs the Bourse jobber book | No. Its refinancing comes from the Exchequer. |
| **Exchequer** | Central bank + city treasury: issues money, receives taxes, pays stipends, issues city bonds | **Yes.** Its negative balance *is* the money it has created. |
| **Economy** | The households and outside world of Porthaven: buys utility services, rides trams, works for companies, is "the public" that holds unowned shares and bonds | **Yes.** It is the exogenous sector. |
| **Bureau escrow** | Holds contract collateral and deposits | No |

### 2.2 The journal
Every state change that moves money is a **journal entry**: a list of postings
`(fromAccount, toAccount, cents, reason, ref)`. The rules are:
- Postings are applied atomically.
- **Invariant M:** `Σ cash over all entities = 0`, exactly, after every action.
- **Invariant S:** for every company, `Σ shares held over all entities = shares
  outstanding`.
- **Invariant B:** for every bond issue, `Σ units held = units outstanding`.
- **Invariant L:** for every loan, `lender's receivable = borrower's liability`. Both
  are the same object referenced twice, not two numbers.
- **Money supply** `M = Σ cash of seats + companies + MBP + escrow =
  −(Exchequer + Economy)`. Tracked per quarter on the Gazette's back page, so
  inflationary flows are visible and tunable.

### 2.3 Where every florin comes from
| Flow | From → To |
|---|---|
| Stipend at the Customs House | Exchequer → Seat |
| Rent | Seat → Seat |
| Purchase of an unowned deed, build costs, levies, land tax, fines, court fees | Seat → Exchequer |
| Utility usage revenue and tram ridership | Economy → Company (and the royalty Company → franchise Seat) |
| Company operating costs (wages, suppliers) | Company → Economy |
| Corporate tax | Company → Exchequer |
| Dividends, coupons | Company/issuer → holder |
| Bank loans | MBP → Seat. MBP refinances from the Exchequer at the base rate. |
| Interest | Borrower → lender |
| Harbourmaster loans | "Harbourmaster" sub-account of the Economy → Seat |
| Share and bond trades with the public | Economy ↔ Seat, at the jobber's prices |

---

## 3. Time

- **A quarter** is the accrual period. It contains `R = 16` rolls whatever the seat
  count (GAME_DESIGN §3.1).
- **Intra-quarter fraction** `τ = rollsElapsedThisQuarter / R`, with τ ∈ [0, 1).
  It is used for accrued interest on prepayments and bond trades.
- **Quoted rates are annual nominal, compounded quarterly.** The quarterly rate is
  `i = r/4`, and the effective annual rate is `(1 + r/4)^4 − 1`. Both are shown on
  every loan document, because borrowers deserve to see the true cost.
  - Example: 8% p.a. is 2% per quarter, which is **8.24% effective**.
  - The Harbourmaster's 25% per quarter is **144.14% effective**. The loan document
    prints that in red.

---

## 4. The Exchequer: base rate and the yield curve

### 4.1 Macro phases (from GAME_DESIGN §4.1)
A Markov chain over the six phases. A phase lasts at least 2 quarters, then advances
with probability `p = 0.35` per quarter (±0.15 from Memo cards for one quarter).

### 4.2 Base-rate rule
```
b_{t+1} = round25( b_t + clamp(target(phase_{t+1}) − b_t, −50bp, +50bp) )
```
`round25` snaps to the 25 bp grid. The bounds are 0 bp ≤ b ≤ 2000 bp.

### 4.3 Expected rate path (exact)
The state `(phase, ageInPhase ∈ {1, 2, 3+}, b on the 25 bp grid)` has 6 × 3 × 81 =
1,458 states. Each quarter the engine propagates the **probability distribution**
over these states forward 16 quarters. That is a sparse matrix-vector product, about
5k operations per step. This gives the **exact** `E[b_{t+k}]` for k = 1…16 under the
game's own rules, so the market's expectations are rational by construction. A
player who reads the cycle correctly beats the curve. A player who just follows the
curve breaks even.

### 4.4 The risk-free curve (city bonds)
```
y_rf(n) = (1/n) · Σ_{k=1..n} E[b_{t+k}]  +  TP(n)        // n in quarters, annual rate
TP(n)   = 75bp × min(n, 16) / 16                          // term premium
DF(n)   = (1 + y_rf(n)/4)^(−n)                            // discount factor
```
**Example.** Expansion with the base rate at 4.00% and the phase aged 3+: the
expected path drifts toward the next phase's 5% target with probability 0.35 per
quarter, so the 8-quarter yield is about 4.6% + 0.375% ≈ 5.0%. The engine prints the
exact figure on the Bourse terminal's curve page.

---

## 5. Loans

### 5.1 Types
| Type | Rate | Schedule | Prepayment |
|---|---|---|---|
| **MBP term loan** | **fixed** at origination: `b + spread(rating) × cycleMult` | Level-payment annuity over 4–12 quarters | Any time. Pay principal + accrued `bal × i × τ`, no penalty. |
| **Mortgage** (deed-secured) | **floating**: `b + 200bp`, reset each quarter | Interest-only. Principal is due on redemption or sale. | Any time, at par + accrued. |
| **Margin loan** | floating: `b + 300bp` | Interest-only, callable | Any time |
| **Harbourmaster** | 25% / quarter, capitalised | Bullet. The full balance is due each quarter-end, or it rolls over and escalates. | Any time |
| **Player-to-player** | whatever the contract says | Whatever the contract says (the engine supports annuity, interest-only, bullet and custom tables) | As written |

### 5.2 Level-payment annuity (exact)
For principal `L`, quarterly rate `i` and `n` quarters:
```
A = L · i / (1 − (1 + i)^(−n))          // exact
Apay = roundHalfEven(A)                 // posted payment, cents
each period k:
  interest_k  = roundHalfEven(bal_{k−1} × i)
  payment_k   = Apay            (k < n)
              = bal_{n−1} + interest_n   (k = n, absorbs the residual)
  principal_k = payment_k − interest_k
  bal_k       = bal_{k−1} − principal_k
```
**Worked example.** ƒ1,000 at 8% p.a. (i = 2%) over 4 quarters. The exact A is
262.6237…, so the posted payment is **ƒ262.62**.

| Qtr | Interest | Payment | Principal | Balance |
|---|---|---|---|---|
| 1 | 20.00 | 262.62 | 242.62 | 757.38 |
| 2 | 15.15 | 262.62 | 247.47 | 509.91 |
| 3 | 10.20 | 262.62 | 252.42 | 257.49 |
| 4 | 5.15 | **262.64** | 257.49 | **0.00** |

Σ principal = 1,000.00 exactly. Σ interest = 50.50.

### 5.3 Missed payments
- An unpaid instalment becomes **arrears**. Arrears accrue at the **contract rate +
  200 bp default interest**.
- A **late fee of 5% of the instalment** is added to arrears.
- A payment-history mark lasts 8 quarters, and Reputation drops 3.
- Two consecutive misses on a secured loan → **automatic foreclosure** (§12.2).
- Payments are applied **fees → arrears interest → arrears principal → current
  interest → current principal**. This is the standard order, and it's printed on
  the statement.

### 5.4 Credit limits
```
MBP term-loan capacity = 40% × Σ assessed value of unpledged deeds × ratingFactor − existing MBP debt
Mortgage capacity per deed = 50% × list price          (GAME_DESIGN §2.2; list, not assessed)
Harbourmaster capacity = min(30% × visible assets, ƒ3,000)
```

### 5.5 Harbourmaster compounding
The balance is multiplied by 1.25 at each quarter-end it isn't cleared. It is posted
rounded half-even.

| Quarters unpaid | 0 | 1 | 2 | 3 | 4 |
|---|---|---|---|---|---|
| Balance on ƒ1,000 | 1,000.00 | 1,250.00 | 1,562.50 | 1,953.13 | 2,441.41 |

(Q3 is 1,953.125, which rounds half-even to 1,953.12. The table shows the posted
value, **1,953.12**. The engine uses the posted value going forward.)

---

## 6. Credit risk

### 6.1 Definitions used by the score (GAME_DESIGN §6.3)
- **debt** = Σ outstanding principal + arrears + accrued interest, over all loans,
  mortgages, margin loans, Harbourmaster debt, own bonds at face, and the PV of
  contract payables (§11).
- **assets** = net-worth assets on the liquidation basis (§11) *before* subtracting
  liabilities.
- **interestCoverage** = trailing-4-quarter (rent + dividends + royalties + coupons
  received + contract receipts) ÷ trailing-4-quarter interest due.
  - If the interest due is 0, coverage counts as ≥ 3, the maximum credit.
- The score is computed at quarter-end step 9, and also on demand when a loan is
  requested. It uses the same function both times.

### 6.2 Rating → spread → default probability (consistency check)
Each rating has a hidden per-quarter **probability of default (PD)**. It is used by
AI lenders, MBP provisioning and bond pricing. Spreads must cover the expected loss
plus a risk premium. LGD (loss given default) is 50% unsecured and 20% secured.

| Rating | Spread p.a. | PD / qtr | PD / yr | Expected loss / yr (LGD 50%) | Risk premium |
|---|---|---|---|---|---|
| AAA | 0.50% | 0.02% | 0.08% | 0.04% | 0.46% |
| AA | 1.00% | 0.05% | 0.20% | 0.10% | 0.90% |
| A | 1.50% | 0.10% | 0.40% | 0.20% | 1.30% |
| BBB | 2.50% | 0.25% | 1.00% | 0.50% | 2.00% |
| BB | 4.00% | 0.60% | 2.38% | 1.19% | 2.81% |
| B | 6.00% | 1.20% | 4.71% | 2.36% | 3.64% |
| CCC | 9.00% | 3.00% | 11.47% | 5.74% | 3.26% |

Every spread exceeds its expected loss, so lending at the posted spreads is
profitable on average and MBP's business model holds. Spreads are multiplied by the
cycle's `creditSpread×` (GAME_DESIGN §4.1). The Bust's ×1.6 is the credit crunch.

---

### 6.3 How credit falls, and what it shuts off
The rating is recomputed at every quarter-end, and **immediately** on any missed
payment, court judgment, foreclosure or a fall of 10% or more in your assets. Each
grade gates access to credit:

| Rating | MBP new lending | Mortgages | Bond market | AI unsecured deals | Existing MBP loans |
|---|---|---|---|---|---|
| AAA–A | 100% of capacity | yes | open | yes | — |
| BBB | 80% | yes | open | yes | — |
| BB | 60% | yes | open (last grade) | yes (last grade) | — |
| B | 40%, secured only | yes | **closed** | **refused** | covenant: may be repriced to the new spread |
| CCC | 20%, secured only | new mortgages at +4% | closed | refused | **covenant breach: MBP may call the loan, due in 2 quarters** |
| D / receivership | none | none | closed | refused | accelerated |

- **Downgrades are mechanical, and you can see them coming.** Two signals: a
  **negative outlook** is printed beside your name when the on-demand score is
  within 3 points of the next grade down, and the Gazette's credit column names
  watch-listed seats.
- **Upgrades** need two consecutive quarter-ends at the higher score, so you can't
  game them with a single cash injection.

**Worked example: a slide from BBB to CCC.** At the end of the Boom, a seat has
assets ƒ10,000, debt ƒ4,500, interest coverage 2.0, no missed payments and
Reputation 50:
```
40 × (1 − 0.45) + 25 × (2.0/3) + 20 × 1 + 10 × 0.50 = 22.0 + 16.7 + 20 + 5.0 = 63.7 → BBB
```
The Bust arrives:
- LVI falls 20%, so assets are ƒ8,000.
- Rents fall, so coverage drops to 1.2.
- One payment is missed, and Reputation falls to 47.
```
40 × (1 − 0.5625) + 25 × 0.4 + 20 × 0.75 + 10 × 0.47 = 17.5 + 10.0 + 15.0 + 4.7 = 47.2 → B
```
Now the bond market and AI unsecured deals are closed, and new MBP lending is
secured-only at 40%. Then a second missed payment and one unpaid court judgment:
```
17.5 + 10.0 + 20 × 0.5 + 4.7 − 5 = 37.2 → CCC
```
MBP may now **call** the existing term loan. That leaves three options: sell assets
at auction, find a white knight, or ring **the Harbourmaster**. He doesn't check,
pays the same turn, and his loan stays off the score, which is exactly why players
go to him (GAME_DESIGN §7.0). If an audit later finds it, the hidden debt is added to
the score at once, along with a fraud mark (−10).

## 7. Bonds

### 7.1 The instrument
- Face ƒ100 per unit, coupon rate `c` in bp p.a., paid quarterly.
- Coupon per unit = `roundHalfEven(10000¢ × c / 40000)`. At 6%, that's **ƒ1.50**.
- Maturity: `n` quarters, from 4 to 16. The principal is repaid at the final
  coupon date.
- Issuers:
  - **City:** the Exchequer, risk-free curve.
  - **Corporate:** listed companies.
  - **Player:** a seat rated BB or better.

### 7.2 The yield for an issuer
```
y(n) = y_rf(n) + spread(rating) × cycleMult + liquidityPremium
liquidityPremium = 0 (city), 25bp (corporate), 50bp (player)
```

### 7.3 Price at a coupon date (clean = dirty there)
```
P = Σ_{k=1..n} C / (1 + y/4)^k  +  100 / (1 + y/4)^n
```
**Worked example.** Coupon 6% (C = 1.50), 8 quarters, yield 8%:
- **P = 96.3373**
- Macaulay duration = 7.589 quarters (1.90 years)
- Modified duration = 7.440 per unit of quarterly yield

**Par check:** with the coupon equal to the yield (8%, C = 2.00), P = 100.0000.

### 7.4 Between coupon dates (accrued interest)
```
dirty(τ) = P_at_last_coupon_date_on_remaining_flows × (1 + y/4)^τ
accrued  = C × τ
clean    = dirty − accrued
```
Same bond, halfway through a quarter (τ = 0.5): dirty 97.2959, accrued 0.7500,
**clean 96.5459**. The buyer pays **dirty**. The seller gets the coupon share they
earned, and the holder of record at quarter-end receives the full coupon.

**Yield-to-maturity solve.** Newton's method on `P(y) − price` with an analytic
derivative, starting from the current-yield guess. It is bracketed in
`[−500bp, 20000bp]` and falls back to bisection whenever a Newton step leaves the
bracket. It runs exactly **60 iterations** or stops when `|ΔP| < 1e-10`, whichever
comes first, so it's deterministic. Test: it recovers 8.0000% from 96.3373.

### 7.5 Issuance
1. The coupon is set at the issuer's current `y(n)` **rounded up to the next 25
   bp**, so the issue price is ≥ par.
2. Size cap: total face ≤ 50% of the issuer's liquidation net worth (seats), or ≤
   book equity (companies).
3. **Proceeds** = units × issue price − **2% underwriting fee** (to MBP).
4. The public (the Economy) absorbs any unsold units at the fair price, so issues
   always clear. The cost is the coupon, not a failed sale.

### 7.6 Secondary trading
The MBP dealer quotes `fair ± 0.50%` of price (±1.00% in Bust).
- Trades over ƒ2,000 face pay an extra 0.5% of price per additional ƒ1,000 face, as
  a size discount.
- Bonds have no permanent price impact: bond prices are fully determined by the
  curve and the issuer's rating.

### 7.7 Default
1. A missed coupon is an **event of default**, and all of that issuer's bonds
   **accelerate** (they're due immediately at face + accrued).
2. Holders become **unsecured creditors** in the waterfall (§12).
3. The bonds then trade at their expected recovery (the receiver's estimate) until
   the waterfall settles.

---

## 8. Equities

### 8.1 Company profit and loss (every quarter)
```
Revenue  = H × driver(state) × demand(phase) + linked(state)
Costs    = F + v × Revenue
EBT      = Revenue − Costs − interest on company debt
Tax      = 20% × max(0, EBT − lossCarryForward)      → Exchequer
E        = EBT − Tax
EPS      = E / sharesOutstanding                      (500 at listing)
```
`demand(phase)`: Recovery 0.90, Expansion 1.00, Boom 1.15, Overheating 1.25,
Contraction 0.90, Bust 0.75. It doesn't apply to MBP's linked term or to FSI's
linked term. Losses carry forward until they're used up.

### 8.2 Company parameters (calibrated)
`H` is solved so that at game start (B = 0, Expansion, base 4%), the fair value
equals the listing price exactly. `B` is the city's weighted building count
(Terrace 1, Tenement 2, Block 4, Tower 6). `U = 100 + 5B` is utility usage.

| Ticker | List ƒ | H | driver | linked(state) | v | F |
|---|---|---|---|---|---|---|
| PTC | 50 | 1,168 | 1 + B/60 | 40 × tramLandings | 0.35 | 150 |
| PWW | 60 | — | regulated: see §8.11 | — | — | — |
| GLC | 55 | — | regulated: see §8.11 | — | — | — |
| FSI | 45 | 1,635 | 1 | 0.60 × buildSpend + 0.40 × publicWorksSpend | 0.55 | 150 |
| HSL | 50 | 1,418 | 0.8 + 0.2 × LVI_docks + B/200 | 0 (uses tradeFactor instead of demand) | 0.40 | 200 |
| MBP | 70 | 1,516 | 1 + B/150 | Σ loanBalance × spread / 4 − 0.5 × principalDefaulted | 0.30 | 150 |
| PGZ | 40 | 1,005 | 1 + B/100 | 80 × scandalStories + 30 × bigMovers | 0.40 | 100 |
| CHR | 80 | 1,777 | avg LVI of wards 7–8 | 0.04 × assessed value of wards 7–8 | 0.35 | 150 |

**Calibration check** (fair value at P/E 12, ƒ per share; mid = year 2, B ≈ 40;
late = year 4, B ≈ 100):

| | PTC | FSI | HSL | MBP | PGZ | CHR |
|---|---|---|---|---|---|---|
| Start | 50.00 | 45.00 | 50.00 | 70.00 | 40.00 | 80.00 |
| Mid | 88.88 | 62.28 | 64.38 | 90.80 | 63.59 | 106.01 |
| Late | 147.21 | 69.19 | 85.29 | 119.31 | 95.05 | 147.69 |
| Late / start | ×2.9 | ×1.5 | ×1.7 | ×1.7 | ×2.4 | ×1.8 |

The utilities (PWW, GLC) follow a separate, political model (§8.11). With a neutral
council they reach about ×2.4, and anywhere from ×1.1 to ×7 depending on politics.

**What this means for players.** Trams and the realty company are "growth stocks"
that ride the city's development. Your rivals' building sprees make you money if you own
them. Steel and shipping are cyclical, the bank is levered to rates and defaults,
and the utilities are **political bond-proxies** (§8.11).

### 8.3 Valuation: P/E comes from interest rates
```
PE = 1 / max(3%, b + ERP(phase) − g(phase))
fairValue = max(ƒ1, 4 × EPS_4q × PE)        // EPS_4q = trailing 4-quarter average quarterly EPS
```
| Phase | Target b | ERP | g | P/E at target b |
|---|---|---|---|---|
| Recovery | 2% | 11.0% | 3.00% | 10 |
| Expansion | 4% | 6.0% | 1.67% | 12 |
| Boom | 5% | 3.5% | 2.25% | 16 |
| Overheating | 9% | −1.0% (euphoria) | 3.00% | 20 |
| Contraction | 7% | 6.0% | 1.89% | 9 |
| Bust | 3% | 15.0% (fear) | 1.33% | 6 |

These reproduce GAME_DESIGN's P/E table exactly at the target rates. Because P/E
uses the *actual* base rate, every 50 bp step moves valuations smoothly, so **rate
sensitivity is real and learnable**.

### 8.4 Price dynamics (log space, so prices can never go negative)
Noise is delivered by intra-quarter ticks, and drift by the quarter-end update:
```
per roll (R = 16 per quarter):
  ln P ← ln P + (σ_phase / 4) · ε − (σ_phase² / 32)      // ε ~ N(0,1); variance over a quarter = σ²
  temporary impact decays: T ← T × 0.5
quarter-end:
  ln P ← ln P + κ · ln(fairValue / P) + newsShock          // κ = 0.25
  ex-dividend: P ← P − DPS
```
- `σ_phase` per quarter is Recovery 7%, Expansion 5%, Boom 6%, Overheating 9%,
  Contraction 10%, Bust 14%. Annualised that's 10–28%, a realistic equity range.
- The `−σ²/2`-style correction keeps the *expected* price unbiased.
- **The crowd (sentiment).** Each stock carries a crowd drift `S` (log per roll).
  The public chases moves:
  ```
  after any trade with permanent impact p:  S += η · p · (1 − ρ) / 0.25 … (see §8.12)
  each roll:                                ln P += S;  S ← ρ · S        // ρ = 0.8
  ```
  Here `η` is drawn per episode, lognormal with mean 1.4 and dispersion 1.0: some
  crowds stampede, most shrug. The cumulative crowd drift is capped at ±60% (log).
  News, planted rumours and Gazette stories add to S directly. The quarter-end pull
  toward fair value is what eventually punishes whoever bought the hype.
- **Reference price** `P_ref` = the price excluding temporary impact. P_ref is what
  margin, contract conditions, option settlement and net worth use (§8.7).

### 8.5 Trading: jobber, spread and impact
Every trade fills against the Bourse jobber, which stands for the public (the
Economy). For a buy of `q` shares (sign flipped for sells) out of a float
`N = sharesOutstanding`:
```
a          = c / sqrt(N),   c = 0.25
I(q)       = a · sqrt(q)                         // total log-impact of the order
avgMult    = (2/(a² q)) · [ e^{a√q}(a√q − 1) + 1 ]   // exact average of e^{a√x} over x ∈ [0, q]
fillPrice  = P_mid × avgMult × (1 + halfSpread)  // halfSpread = 1% (0 on the Bourse square)
commission = 1% of notional (0 on the Bourse square)
after:  P_mid ← P_mid × e^{I}; of I, 25% is permanent and 75% temporary (decays 50% per roll)
```
| Order | Share of float | Final impact | Average fill vs mid | Immediate round-trip loss per share* |
|---|---|---|---|---|
| 5 sh | 1% | +2.53% | +1.68% | −0.84% |
| 25 sh | 5% | +5.75% | +3.81% | −1.92% |
| 50 sh | 10% | +8.23% | +5.43% | −2.74% |
| 250 sh | 50% | +19.34% | +12.60% | −6.44% |

\* Before spread and commission. These add a further ~4% round trip off the Bourse
square.

**No-arbitrage.** A buy followed by a sell always loses at least the impact
asymmetry, plus the spread and commission. Splitting an order *within* a turn costs
more, not less, because each slice starts from the price the previous slice raised.
Splitting *across* turns lets the temporary impact decay, which is realistic and
rewards patience. Property test: for any `q` and any sequence of trades within one
turn that ends flat, `P&L < 0`.

### 8.6 Dividends
- Declared at quarter-end step 4: `D = payout × max(0, E)`.
- Paid only if the company keeps cash ≥ D + ƒ500. Otherwise D is reduced to fit.
- `DPS = floor(D / shares)` cents. The remainder stays in the company.

### 8.7 Manipulation: possible, costly, risky (why `P_ref` exists)
The user's design brief is that **pump-and-dumps and bear raids must be real weapons
for getting rich or hurting rivals, but never a money machine.** The engine
guarantees the "never a machine" half like this:
- **Temporary impact never counts.** Margin calls, contract conditions (`price(T) >
  x`), option settlement and net worth use `P_ref`, which excludes temporary
  impact. Only the 25% permanent impact you actually paid for, plus whatever the
  crowd does next, moves `P_ref`. So you can't trigger a rival's margin call by
  flashing a big order. You can by **running a real raid** (§8.12).
- **Net worth uses liquidation value** (§11). Pumping on the last turn doesn't raise
  your score, because your own position is valued as if you dumped it into your own
  impact.
- **The Bourse Commission** (§8.12) investigates profitable round trips, and does so
  more often when they're large, fast or rumour-assisted.

### 8.8 Margin
- **Initial margin** m₀ = 50% and **maintenance** m = 30%.
- Equity ratio = `(P_ref × q − loan) / (P_ref × q)`.
- The call is triggered when `P_ref < loan / ((1 − m) × q)`.
- **Example.** Buy 40 shares at ƒ50 with ƒ1,000 borrowed. The call triggers below
  **ƒ35.71**. At ƒ33 the ratio is 24.2%. Forced liquidation sells the smallest whole
  number of shares (with impact) that restores 50%, which is **21 shares** at ƒ33
  before impact. The engine iterates including impact.

### 8.9 Short selling
- Borrow from MBP.
- Collateral: 150% of the short value, held in escrow, marked to `P_ref` each close
  of business.
- Fee: 1.5% of position value per quarter.
- The short pays the dividends on the borrowed shares.
- Shares available to borrow: the shares the public holds, minus the shares already
  lent. If none are left, there are no new shorts.
- A buy-in at recall uses the normal impact model. That's where squeezes come from.

### 8.10 IPO and takeover math
- **IPO valuation** (GAME_DESIGN §5.5): `V = 0.8 × assessed + 8 × avg quarterly
  rent`. Shares 500, offer price `V/500` rounded down to the cent.
- **Tender offers:** the bidder pays the offer price to tendering holders,
  through Bureau escrow. Tenders are irrevocable once the offer closes.
- **Squeeze-out at 90%:** the remaining shares are bought at the offer price.
  Invariant S is preserved throughout.

---

### 8.11 Regulated utilities: defensive, political (PWW, GLC)
A utility is a **safe, recession-proof holding that earns less, whose upside or
downside is decided by politics.**
```
Usage      U = 100 + 0.8 B                  // households; grows modestly with the city
Tariff     T = political multiplier (1.00 at start), changed only by council acts (§10.3)
Revenue    = T × k × U × demandUtil(phase)  // demandUtil ∈ [0.97, 1.03]: people heat homes in a bust
Costs      = F + v × k × U                  // costs scale with usage, NOT tariff
E          = (Revenue − Costs) × (1 − 0.20 − windfallLevy)
k: PWW 13.81, GLC 12.88   v = 0.45   F = 150   (GLC revenue ×1.5 in Q4, costs ×1.2)
```
Because costs don't depend on the tariff, **every approved rate rise falls straight
to profit.** That's the political leverage.

**Valuation is bond-like, not cyclical:**
```
PE_util = 1 / max(4%, b + 3.5% − 1%)        // constant ERP: no fear or euphoria
σ_util  = 2.5% per quarter in every phase   // vs 5–14% for cyclicals
```
| Phase | Base rate | Utility P/E | Cyclical P/E |
|---|---|---|---|
| Recovery | 2% | 22.2 | 10.0 |
| Expansion | 4% | 15.4 | 12.0 |
| Boom | 5% | 13.3 | 16.0 |
| Overheating | 9% | 8.7 | 20.0 |
| Contraction | 7% | 10.5 | 9.0 |
| Bust | 3% | 18.2 | 6.0 |

So in a crash the Exchequer cuts rates and **utility P/Es rise while cyclicals
collapse.** That's the recession-proof hold. Their enemy is high rates (Overheating)
and a hostile council.

**What politics does to a utility by year 4** (calibrated: start = list price):
| Council over the game | Tariff path | PWW fair value | Multiple |
|---|---|---|---|
| Hostile: cuts plus a windfall levy | ×0.85, levy 15% | ƒ67.53 | **×1.1** |
| Neutral: routine inflation awards | ×1.10 | ƒ144.29 | **×2.4** |
| Friendly: rate cases granted | ×1.80 | ƒ315.57 | **×5.3** |
| Captured: maximum hikes every chance | ×2.20 | ƒ413.45 | **×6.9** |

**The market prices politics forward.** Fair value uses the *expected* tariff:
```
T_expected = T × Π over pending motions (1 + Δ_m × P_pass(m))
P_pass(m)  = the council vote model's probability (GAME_DESIGN §9.3), with the noise integrated out
```
So **lobbying moves the stock before the vote**, and the vote itself moves it only
by the surprise. A player who knows how a councillor will vote (a bribe, a `vote_with`
contract) knows more than the market. That's legal(ish) insider trading on
politics.

**Political tail risks**, each a council motion (GAME_DESIGN §10.5):
- Rate freeze (4 quarters).
- Windfall levy (extra tax of 10–25% on utility profits).
- **Municipalisation:** a 9/13 supermajority makes the city buy every share at 80–100%
  of fair value, in cash. That caps your upside, and is a political weapon against
  a rival who holds the stock.
- Franchise extension or new territory (U +20%).

### 8.12 Pump-and-dumps, rumours, bear raids and the Bourse Commission
**Mechanics:**
- **Pump:** buy a large block. The permanent impact plus the crowd's response lifts
  `P_ref`.
- **Rumour:** pay the Gazette or a tipster. The cost is ƒ100 plus scandal +3. It's
  believed 70% of the time, adding a lognormal crowd drift with a mean of about +8%.
  If you control PGZ it's cheaper and more believable.
- **Crowd absorption:** while the crowd is still buying, it soaks up your selling.
  The sell impact coefficient becomes `c × max(0.3, 1 − 4 × remainingCrowdDrift)`.
  Dump *into* the mania, not after it.
- **Timing:** trading on the **Bourse square** is commission- and spread-free, so a
  pump planned around landing there has far better odds.
- **Bear raid:** short a block (borrow fee + collateral). The permanent impact plus
  a crowd panic lowers `P_ref`. That can push a leveraged rival below their margin
  line. The forced sale then hits the price again, and a **margin cascade** can
  follow. The risks: the crowd doesn't panic, the rival meets the call, a recall
  squeezes you, or a takeover bid arrives.

**Calibrated odds** (Monte Carlo, 100,000 runs each, Expansion σ, holding 4 rolls):
| Play | Expected return | σ | Win rate |
|---|---|---|---|
| Naive pump of 10% of the float, off the Bourse square | −4.2% | 20.9% | 17% |
| Naive pump of 10%, on the Bourse square | −0.3% | 21.7% | 30% |
| Pump + rumour, on the Bourse square | **+4.6%** | 13.6% | 61% |
| …the same, after Commission risk | **+2.0%** | 12.9% | 46% |
| Big pump of 20% + rumour + Commission risk | +1.7% | very fat tail (capped) | 36% |
| Small punt of 2%, off-square | −4.4% | 5.1% | 11% |

Bear raid, expected `P_ref` drop from shorting:
| Short | Expected drop |
|---|---|
| 10% of the float | ≈5.8% |
| 20% | ≈8.0% |
| 30% | ≈9.8% |

A rival levered 2:1 is called after a 28.6% fall, so **raids work against the
overextended, or when combined with bad news**. They don't work on a whim.

**What this means:**
- A skilled, well-timed, information-backed manipulation has a small positive edge
  with big variance.
- An unplanned one is a losing gamble.
- Nothing is risk-free, and the victims are whoever bought the hype or was
  over-levered.

**The Bourse Commission:**
```
P(inquiry | profitable round trip within 8 rolls) = min(60%, 5% + 2 × (q / N) + 15% if rumour + 10% if PGZ controlled)
on inquiry: disgorge 100% of the profit + fine 50% of the profit + scandal +10; Gazette headline
```
- Wash trades between colluding seats (contract-routed share swaps) count as
  rumour-assisted.
- Any seat may **report** a suspected pump, at a cost of ƒ50. That doubles the
  inquiry chance for that episode.

**Property test (replaces "round trip always loses"):**
- With zero crowd and no rumour, every round trip loses (§13.4).
- The expected return of an unassisted pump is negative across every phase's σ.
  This is checked by a simulation test with a fixed seed.

## 9. Options (player contracts)
- Settlement uses **P_ref at expiry**. Exercise is physical or cash, as written.
- **Fair-value hint** (shown by the Notary, and used by the AI): Black-Scholes with
  time in quarters, σ = σ_phase, and r = base/4. Φ uses an erf approximation built
  from `detExp` (absolute error < 1.5e-7).
- **Example.** Call, S = 50, K = 55, T = 4 quarters, σ = 5%/quarter, r = 1%/quarter
  → **ƒ0.93**.

---

## 10. Property economics

### 10.1 Rent
```
rent = roundHalfEven( base × devMult × cycleRentMult × LVI × policyMult × (1 − 0.02 × crime) × rentControl ),  minimum ƒ1
```
The rent is rounded to whole florins (cents = 0), because board money is
whole-florin.

### 10.2 Expected yield (why leverage is rational, and dangerous)
A given square is landed on about 16/40 = 0.4 times per quarter, so about 0.333
landings by *rivals* with 6 seats. (The engine computes the exact stationary
distribution of the board, including the Gaol and card moves, and uses that.)

| Wharf Row | Cost to here | Rent | Expected / qtr | Yield / qtr |
|---|---|---|---|---|
| Lot | 60 | 4 | 1.3 | 2.2% |
| Lot + charter | 60 | 8 | 2.7 | 4.4% |
| Terrace | 110 | 20 | 6.7 | 6.1% |
| Tenement | 160 | 60 | 20.0 | 12.5% |
| Block | 210 | 180 | 60.0 | 28.6% |
| Tower | 260 | 320 | 106.7 | 41.0% |

| Crown Terrace | Cost to here | Rent | Expected / qtr | Yield / qtr |
|---|---|---|---|---|
| Lot + charter | 350 | 70 | 23.3 | 6.7% |
| Tenement | 750 | 525 | 175.0 | 23.3% |
| Block | 950 | 1,575 | 525.0 | 55.3% |
| Tower | 1,150 | 2,800 | 933.3 | 81.2% |

Developed property yields far more than the 1–2% per quarter cost of borrowing. So
**borrowing to build is rational**, exactly as in the genre. The danger is
**liquidity, not cost**:
- Rent arrives as rare, lumpy landings.
- Interest and land tax arrive every quarter, with certainty.
- One rival Tower landing can cost ƒ2,800.

The finance layer turns that variance into decisions: insure, hedge with stocks,
keep a cash buffer, or borrow and pray. **Flag for simulation:** if sims show
debt is "always correct", raise `TP`, mortgage spreads or the land-tax rate rather
than lowering rents.

### 10.3 Assessed value, land tax and utilities
- `assessed = (list + buildSpend) × LVI`. Land tax = `round(assessed ×
  landTaxRate)` per quarter, default 1.0%.
- **Utilities** (also §8.11):
  - Usage `U = 100 + 0.8 B` (households, paid by the Economy).
  - Base tariffs per unit (T = 1.00): Water ƒ2.00, Gas ƒ2.50 (×1.5 in Q4),
    Telephone ƒ1.50, Power ƒ3.00. Each is multiplied by its political tariff
    multiplier T.
  - **Rate cases** change T by up to +30% per approved petition, and rate cuts by
    any amount. A routine "inflation award" of +2.5% a year passes unless opposed.
  - Usage revenue `Rv = tariff × T × U`. **The franchise holder's royalty is 20% of
    Rv**, so square owners also care about politics. The operating company's
    revenue model is in §8.11.
  - Holder's upkeep = 25% of the royalty, minimum ƒ10.
  - Landing fee = dice total × 4 × tariff × T.

---

## 11. Net worth (victory, credit and AI decisions)
```
NetWorth = cash
         + Σ deeds:      assessed value  (mortgaged deeds: assessed − mortgage balance is handled via liabilities)
         + Σ shares:     liquidation value of the whole position at P_ref, with impact, after spread
         + Σ bonds:      dealer bid (clean) + accrued
         + Σ receivables: PV of scheduled contract/loan inflows, discounted at y_rf(n) + counterparty spread
         + escrowed collateral you will get back (contract-scheduled)
         − Σ liabilities: outstanding principal + arrears + accrued interest (all loans, Harbourmaster, margin)
         − Σ own bonds:  face + accrued
         − Σ payables:   PV of scheduled contract outflows, discounted at y_rf(n) (no own-spread benefit)
```
Payables are discounted at the risk-free rate, never your own spread. Otherwise
worsening your own credit would *raise* your net worth, which is a classic
accounting paradox.

---

## 12. Insolvency mathematics

### 12.1 Waterfall (the receiver's distribution)
1. **Secured claims**, each against its own collateral's sale proceeds, up to the
   claim. Any deficiency becomes unsecured.
2. **Tax arrears** (Exchequer).
3. **Court judgments and costs.**
4. **Unsecured:** bonds, unsecured loans, contract claims, deficiencies. These are
   paid **pro rata** by the largest-remainder method: each claim first gets
   `floor(remaining × claim_j / Σclaims)` (exact integer arithmetic), and the few
   leftover cents go one each to the largest remainders (ties to the larger claim,
   then the earlier one). Every share is non-negative, never exceeds its claim, and
   the shares sum exactly to `min(remaining, Σclaims)`.
5. **Subordinated** (if any contract says so).
6. Any **residual** goes to the seat (or to the shareholders, for a company).

### 12.2 Foreclosure
- Automatic after two missed secured instalments.
- The collateral goes to a sealed second-price auction, with a reserve of 40% of
  assessed value.
- The lender receives min(proceeds, claim). Any surplus goes back to the borrower,
  and any deficiency becomes an unsecured claim.

---

## 13. Invariants and the test plan

**Property-based tests** (fast-check) on random action sequences:
1. **M, S, B, L** (§2.2) hold after every action.
2. **Annuity:** Σ principal = L exactly, the final balance is 0, and every payment
   except the last equals Apay.
3. **Bond:** price(coupon = yield) = 100 ± 1e-9. YTM(price(y)) = y ± 1e-9. Clean +
   accrued = dirty.
4. **Trading:** any within-turn trade sequence that ends flat has P&L < 0. Impact
   is monotone in q. avgMult closed form = numeric integral ± 1e-12.
5. **Margin:** after forced liquidation the ratio is ≥ 50%, or the position is
   fully closed.
6. **Waterfall:** distributions ≤ claims, Σ distributed = proceeds, and seniority is
   respected.
7. **Determinism:** replaying the action log reproduces the state hash on Node and
   in WebKit (run the engine in a Tauri webview in CI).
8. **Rounding:** no float in serialized state. Every cents value is a safe integer.
9. **Net worth:** a pure last-turn buy doesn't raise net worth (liquidation basis).

**Golden tests:** the worked examples in §5.2, §5.5, §7.3, §7.4, §8.5, §8.8 and §9
are encoded verbatim.

## 14. Simulation calibration targets (sim harness, 10,000 games)
| Metric | Target band |
|---|---|
| Game length (no time limit; played to the last magnate standing) | most games decided within 40 quarters; the sim harness stops a game at a safety cap and reports it as unfinished |
| Stock annualised volatility | 12–30% by phase |
| Share of games where the winner used > 30% leverage | 40–70% (debt matters but isn't mandatory) |
| MBP loan default rate | 2–8% per year |
| Money-supply growth | < 15% per year in Expansion |
| Equity share of winner's net worth | 15–40% |

### 14.1 The leverage test: "is debt always the right call?"
This is how the sim answers the balance question, rather than by opinion.

1. **Policies.** Each bot follows the same buy/build/trade logic, but with a
   different **target leverage** `L* ∈ {0%, 20%, 40%, 60%, 80%, max}` (debt ÷
   assets). It borrows up to L* whenever it can build, and deleverages above it.
   There are also two adaptive policies:
   - *cycle-reader:* raises L* in Recovery/Expansion and cuts it in
     Overheating/Contraction.
   - *optimiser:* a black-box search (CMA-ES over about 12 strategy weights) that
     finds the best policy it can. This keeps the result from being biased by
     hand-written bots.
2. **Tournaments.** 10,000 games per configuration (2, 4, 6 and 8 seats). Seats are
   assigned policies in rotation, and **common random numbers** are used (the same
   seeds across policies), so differences come from strategy rather than dice.
3. **Measured per policy:**
   - win rate
   - mean and median final net worth
   - bankruptcy rate
   - the quarter of bankruptcy
   - the share of wins coming from the top decile of luck (dice rent received)
4. **Verdict rule.** Debt is **"always right"** (a balance bug) if the win rate is
   monotonically increasing in L*, and `max` wins at least 20% more often than the
   best moderate policy with no worse bankruptcy rate. We **want**:
   - an interior optimum, around 40–60%
   - `max` to have the highest variance: both the most wins *and* the most
     bankruptcies
   - the cycle-reader to beat every fixed policy (rewarding skill)
   - the optimiser not to converge on "always max leverage"
5. **If debt dominates,** turn the dials in this order, re-running after each:
   - mortgage spread
   - land-tax rate
   - covenant strictness (§6.3)
   - MBP capacity factor
   - term premium

   Rents are cut only as a last resort, because they're the genre's core fun.
6. The results are written to `sim/reports/leverage-<date>.md` with a heatmap of
   win rate by L* × seat count × cycle phase at game start, so every balance change
   comes with evidence.

## 15. Reconciliation with GAME_DESIGN v2
| GAME_DESIGN | Change here | Why |
|---|---|---|
| §5.2 earnings formulas | Replaced by §8.1–8.2 | The old formulas produced negative earnings at start (PTC ≈ −ƒ236/qtr), which would crash prices to the floor, and they created money with no source. |
| §5.3 additive price update | Log-space update, noise via ticks, P/E from rates | Prevents negative prices, avoids double-counting variance, makes rate sensitivity real. |
| §5.3 impact `3% × sqrt(q/50)` | `0.25 × sqrt(q/N)` with exact average fill | Impact is now relative to float (buying 10% of a company costs ~8%), and the fill is exactly integrated rather than "midpoint". |
| §10.1 tariffs ƒ4/5/3/6 and `U = 10 + B`, 40% royalty | Per-unit tariffs ƒ2/2.5/1.5/3, `U = 100 + 5B`, 20% royalty | Usage revenue was ƒ40/qtr (too small to matter), while the royalty share made squares absurdly strong once fixed. |
| §10.3 upkeep = 25% of usage revenue | 25% of the *royalty*, min ƒ10 | The old rule charged the holder more than the holder earned. |
| (missing) | Corporate tax 20% + loss carry-forward. Exchequer and Economy sectors. | Closes the money system. |
| (missing) | `P_ref`, liquidation-basis net worth | Closes the free-money loopholes. |
| §10.1 utilities as growth stocks | Regulated, defensive, political (§8.11): `U = 100 + 0.8B`, tariff multiplier T set by the council, bond-like P/E | Design brief: a safe, recession-proof hold whose return (×1 to ×7) is decided by politics. |
| (missing) | Crowd sentiment, rumours, bear raids, Bourse Commission (§8.4, §8.12) | Design brief: manipulation must be a real, risky weapon, never risk-free. |
| (missing) | Deterministic math library | Server (V8) and Mac app (JavaScriptCore) must agree to the cent. |
