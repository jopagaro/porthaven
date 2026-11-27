# @lien/ai — the AI magnates

Utility-function rivals for Lien & Ledger (GAME_DESIGN §16.4). Every AI action
is an ordinary engine action taken from the Docket (`engine.docket` /
`legalActions`), occasionally re-sized (a loan amount, a share quantity), and
the engine referees it.

```ts
import { createAiDriver, rivalBrain } from "@lien/ai";
const driver = createAiDriver(engine, { s1: rivalBrain("ashgrove", "hard"), s2: rivalBrain("vell") });
const r = driver.step(state);            // decides + applies one action for whoever must act (null: a human's turn)
decide(engine, state, "s1", brain, memo) // a decision without applying it
```

## Decision model
`score(action) = Σ w_k(personality) × Δfeature_k`, in florin-equivalents, with
the §16.4 features: net worth over the planning horizon, liquidity (cash below
a buffer of scheduled obligations plus a reserve against the worst rival rent),
charter progress, council influence, rating, scandal, blocking the leader and
risk. Precedence: a pending decision (financed first if needed) → emergencies
(negative cash, margin calls, the Harbourmaster) → deleveraging above L* → the
best optional desk action by softmax → roll / close the books.

Covered: buying and the §3.4 auction valuation (`auctionLimit`; the engine's own
English-auction bidder serves `kind: "ai"` seats, this one serves AI-driven
human seats and receivership sealed bids), building, charter trades (buy or swap
the last street of a ward through a registered contract), borrowing to a target
leverage (MBP term loans → margin → bonds → mortgages that no charter needs →
the Harbourmaster for regulars), deleveraging, shares (value, momentum, utility
or diversified), bonds, loans offered to other seats, council stances,
lobbying, tabling, suing, settling and counsel.

## Personalities (`RIVALS`)
| Id | Rival | Key settings |
|---|---|---|
| ashgrove | Baron Ashgrove | L* 70%, charter ×1.8, never sells deeds, tables zoning variances |
| vell | Mrs. Vell | L* 0, value stocks (more in Contraction/Bust), liquidity-minded |
| corran | "Lucky" Corran | max leverage, momentum + margin, Harbourmaster regular, thin buffer |
| brask | Councillor Brask | lobbies swing councillors, tables motions against the leader |
| hollis | The Hollis Trust | L* 10%, buys bonds, offers loans at MBP + 4% |
| sol | Dmitri Sol | sues every breach, nuisance suits against the leader, secured "bridging" loans |
| marchetti | Widow Marchetti | utility shares, rate cases, franchise tenders, utility bid ×1.4 |

`leveragePolicy(id)` builds the ECONOMY_MATH §14.1 test policies (`L0` … `L80`,
`Lmax`, `cycle`) from one neutral `standardPersonality`.

## Difficulty
Scales information and discipline only, never cheats: `beliefNoise` blends
noise into the public posterior over the hidden cycle phase (macro/belief),
`temperature` is the softmax temperature, `lapseBp` the chance of skipping a
desk action, `horizonQuarters` the planning horizon. The AI reads only public
state and its own books; tests check that it ignores the true phase and the
pre-drawn market noise.

## Determinism
Randomness comes only from the `"ai"` stream, forked per decision from the game
seed and a decision key (`rng.ts`); the engine's own streams are never touched.
`decide` is pure, so the same seed and actions replay the same AI choices
(`test/determinism.test.ts`). Floating-point exponentials go through `detExp`.
