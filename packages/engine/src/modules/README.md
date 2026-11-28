# Engine modules

Each folder here is one subsystem plugged into the core through the `EngineModule`
interface (`src/core/module.ts`). The core owns the turn machine, the ledger and the
shared ownership tables. A module owns its own state, actions, events and hooks.

```
modules/<name>/
  state.ts    export interface <Name>State { ... }       → GameState.modules.<name>
  actions.ts  export type <Name>Action = ...;  export type <Name>Event = ...;
  index.ts    export const <name>Module = defineModule({ name: "<name>", ... })
```
The registry (`src/core/registry.ts`) already imports all seven modules, and
`src/core/types.ts` already folds every `state.ts` / `actions.ts` type into
`GameState`, `Action` and `GameEvent`. **You never edit core files.** You only edit
your own folder. Put helpers, tests and data in your folder or under
`test/modules/<name>/`.

## Rules every module follows
- Money is integer cents. Rates are integer bp p.a. Round with `roundHalfEven`
  once, at the posting. Indices such as LVI are stored as integer millis.
- No `Math.random`, `Date`, IO or DOM. No `Math.exp`, `Math.log` or `Math.pow` in
  state-affecting code: use `detExp`, `detLn`, `detPow` and `detPowInt` from
  `math/det`. For finance, reuse `finance/finance.ts`.
- Randomness: `ctx.rng("<stream>")` with `nextInt`, `nextFloat` or `nextNormal`
  from `math/rng`. Never touch `"dice"`. Standard streams are `market`, `events`,
  `ai`, `cards` and `court`. You may also use your own named stream, such as
  `"politics"` or `"macro"`. It is created from the seed on first use and persists
  in `state.rng`.
- State is plain JSON. Do not use classes, Maps, Sets, `undefined` values, NaN or
  Infinity. Use `null` for "none". The invariant checker rejects
  undefined/non-finite values.
- Handlers mutate the draft `state` they are given. The reducer has already cloned
  it. Never keep references across calls.
- Never write another module's state. Read it with `ctx.read("bourse")`, or through
  `state.modules.x` in the read-only hooks. To make another module do something,
  `ctx.dispatch({ type: "bourse/...", ... })`.

## Adding actions
1. In `actions.ts`, replace `never` with a union. Every `type` starts with
   `"<name>/"`, which is how the reducer routes it. Player actions carry
   `seat: SeatId`:
   ```ts
   export type PropertyAction =
     | { type: "property/buy"; seat: SeatId; square: number }
     | { type: "property/bid"; seat: SeatId; cents: Cents };
   export type PropertyEvent =
     | { type: "property/bought"; seat: SeatId; square: number; price: Cents };
   ```
2. In `index.ts`, implement `handle(state, action, ctx)`. Switch on `action.type`,
   **validate first** (throw with `ctx.fail("CODE", msg)`, which raises an
   `EngineError`), then mutate. A throw anywhere rolls back the whole action. The
   core has already checked that `seat` exists and is not bankrupt. Your handler
   checks everything else: turn and phase (`state.turn.active`,
   `state.turn.phase`), funds, ownership and conditions. Use core codes (`NOT_YOUR_TURN`,
   `WRONG_PHASE`, `INSUFFICIENT_FUNDS`, `ILLEGAL_ACTION`, `INVALID_ARGUMENT`) or
   your own `"PROPERTY_..."` codes.
3. Actions only other modules may send (such as `"bourse/shock"`) go in
   `internalActions: ["bourse/shock"]`. Players cannot submit those. Only
   `ctx.dispatch` can.
4. **Whose turn** (GAME_DESIGN §3.7, `src/core/turnRules.ts`): every player action is
   own-turn (only the active seat) unless the module lists it in `offTurnActions` (any
   seat, during another seat's desk: Bourse orders, contract deals) or `answerActions`
   (a reply to something put to the seat: auction bids, a pending choice, a rescue).
   The core enforces this in apply() before your handler runs, and greys or drops the
   Docket lines it refuses ("Only on your turn"); gate your own docket export with
   `greyByTurn` so it agrees.
5. List currently legal concrete actions in `availableActions(state, seat)` as
   `DocketItem`s (`{ action, label, group, cost?, hint? }`). This feeds the in-game
   Docket and the AI, and it must only list actions that apply without error.

## State
Fill `state.ts` with your interface and return the initial value from
`initState(config, rng)`. `rng(stream)` gives the persistent stream, so draws made
here are kept. Anything that needs postings at start, such as company starting
cash, goes in `onGameStart(state, ctx)`. Key per-seat data by `SeatId`.

## Hooks (all optional)
| Hook | When | Typical owner |
|---|---|---|
| `onGameStart(state, ctx)` | after all initState + starting cash, before turn 1 | bourse (company cash), politics (Party Man) |
| `onTurnStart(state, seat, ctx)` | morning post of each turn | contracts (dues), banking (statements), events (conditions) |
| `interceptRoll(state, roll, ctx)` → `{move:false}` / `{move:true, extraRoll?:false}` / void | dice thrown, before moving (not on the 3rd double) | events (Gaol, Infirmary, In Hiding) |
| `onThreeDoubles(state, seat, ctx)` | 3rd consecutive double; the token has not moved | **events**: `ctx.moveTo(seat, 10, {collectStipend:false, land:false})` + gaol condition |
| `onLand(state, seat, square, ctx)` | token arrives (dice, or moveTo/moveBy with `land`) | property (streets/trams/utilities), events (cards 2,7,17,22,33,36; taxes 4,38), bourse (20), contracts (court 30) |
| `onCloseOfBusiness(state, seat, step, ctx)` | after `core/endTurn`, steps `contracts → margin → harbourmaster → conditions → shortfall` | contracts / bourse / banking / events / banking |
| `onTurnEnd(state, seat, ctx)` | after close of business | property (finish construction), anything per-turn |
| `onQuarterEnd(state, step, ctx)` | every step of §3.6, in order (below) | see the table below |
| `netWorthContribution(state, entity)` | net worth queries, game end | see below |
| `availableActions(state, seat)` | Docket / AI (`engine.docket`, `engine.legalActions`) | everyone |
| `docketLines(state, seat)` | the UI Docket (`engine.fullDocket`): every line, greyed ones with `available: false` and a `reason` | property, banking, bourse, contracts, politics, events |
| `victoryCheck(state)` → `{winner, reason}` / null | after every quarter | politics (`mayor`), property/bourse (`monopolist`). **Return null unless yours is in `state.config.instantVictories`.** There is no game length: otherwise the game ends only when one solvent seat is left. |

Every module is called for every step and must `switch (step)` and ignore the rest.
Modules run in registry order: macro, property, banking, bourse, contracts, politics,
events.

**Quarter steps** (`QUARTER_STEPS`, GAME_DESIGN §3.6):

| # | step | expected owner |
|---|---|---|
| 1 | `debtService` | banking (loans, mortgages, Harbourmaster, bond coupons/maturities) |
| 2 | `landTax` | property |
| 3 | `utilities` | property (franchise royalty, upkeep; reads politics tariffs) |
| 4 | `earningsDividends` | bourse |
| 5 | `stockPrices` | bourse |
| 6 | `cityIndices` | property (LVI, blight), events (crime), politics (mood) |
| 7 | `council` | politics |
| 8 | `macro` | macro (cycle, base rate) |
| 9 | `creditRatings` | banking |
| 10 | `strikesDisasters` | events |
| 11 | `gazette` | events (quarterly edition; `state.ledger.quarterFlows` has the quarter's flows by reason, and is reset right after) |

## Pending decisions (anything that waits for a player)
`ctx.addPending({ kind, seats, data })` returns an id. While **any** decision is
pending, nobody can `core/roll` or `core/endTurn`, and close of business and the
quarter pipeline pause. Your action that settles it calls `ctx.resolvePending(id)`.
The core then resumes automatically, in the same `apply`. Examples are
buy-or-auction after landing, an auction, the Assessor's choice, a shortfall, or a
council vote. Find your own with `ctx.myPending()`, and change its seats or data
with `ctx.updatePending(id, { seats?, data? })` (e.g. bidders dropping out). List
the answering actions in `availableActions`.

## Other context services
- `ctx.netWorth(entity)`: liquidation-basis net worth across every registered
  module (cash + Σ `netWorthContribution`).
- `ctx.hasModule(name)`: whether a module is registered; use it before
  dispatching to an optional partner.
- `state.ledger.entityFlows[entity][reason] = { in, out }`: each entity's flows
  this quarter (reset with `quarterFlows` after the Gazette). Banking's interest
  coverage reads it.

## Ownership decisions made at integration
- **Deed mortgages**: property (`property/mortgage`). `banking/mortgage` refuses
  when property is registered; property applies banking's D-rating gate and CCC
  surcharge.
- **MBP refinancing**: banking's Exchequer line (`fundMBP`); the bourse draws on it
  when banking is registered.
- **Company shortfall loans**: the bourse (`companyLoan` positions).
- **Market Tips**: events owns the deck; the bourse draws only without events.
- **Crime, riots, Grieving Public**: events (politics reads `isGrievingPublic`).
- **Contracts**: property reports rent (`contracts/rentCollected`), building and
  bids (`contracts/performed`) and checks `isBlocked` and contract pledges; the
  bourse keeps contract-pledged shares off the market, checks `no_sell` and
  reports sales; politics reports stances (`contracts/voteCast`). The receiver
  settles contracts and events positions with `<module>/settleClaim`.

## Money: the ledger (`core/ledger.ts`)
- `ctx.post(postings, reason, opts?)` posts a balanced, atomic journal entry and
  emits `core/journal`. `ctx.transfer(from, to, cents, reason, opts?)` does the same
  for one posting. Reasons are `"<module>:<what>"`, such as `"property:rent"`.
- By default a payer other than a sector cannot go below 0
  (`INSUFFICIENT_FUNDS`). Use this for voluntary acts. Pass `{allowNegative: true}`
  for obligations (rent, tax, interest). The seat then enters the shortfall step at
  close of business.
- Accounts: seats `s0`..`s7`, companies by ticker (`PTC PWW GLC FSI HSL MBP PGZ CHR`,
  where `MBP` is also the bank), `EXCHEQUER`, `ECONOMY`, `HARBOURMASTER` (a
  sub-account of the Economy) and `ESCROW`. Only the first three of the sectors may
  go negative. Open new accounts with `openAccount(state, id)`. `listCompany` does
  this for you.
- Never change `state.ledger.cash` directly. Invariant M (Σ cash = 0) is checked
  after every action.

## Shared tables (`core/tables.ts`): read freely, write through helpers
- **Lots** `state.lots[0..39]`: `{owner, level 0–4, mortgaged, underConstruction,
  buildSpend}`. Helpers are `setLotOwner`, `setLotLevel`, `setLotMortgaged`,
  `setLotUnderConstruction`, `addLotBuildSpend`, `getLot` and `lotsOwnedBy`.
  Property owns the rules. Banking (foreclosure) and contracts (deed transfers)
  also use the helpers.
- **Shares** `state.shares`: `outstanding[ticker]` and `holdings[entity][ticker]`. All
  shares start with `ECONOMY` (the public). Helpers are `transferShares` (with
  `{allowShort}`), `issueShares`, `retireShares`, `listCompany`, `sharesOf` and
  `shareholders`. Post the cash leg separately in the same action. Invariant S is
  checked.
- **Bonds** `state.bonds`: `createBondIssue`, `transferBonds`, `redeemBonds`,
  `bondsOf`, `bondholders` and `getBond`. Invariant B is checked. Only the issuing
  `module` changes an issue's status.
- **Positions** `state.positions`: two-sided claims (loans, mortgages, Harbourmaster
  debts, options, shorts, margin, liens, contract obligations). Use
  `openPosition({kind, module, creditor, debtor, principal, collateral?, seniority?,
  terms?})`, `getPosition`, `positionsOf(state, entity, side, {kind, module})` and
  `closePosition`. One object serves both sides (invariant L). Only `module`
  mutates it. Keep module-specific fields in `terms` (JSON). The insolvency
  waterfall reads `seniority` and `collateral`.
- Ids: `ctx.nextId("X")` gives `"X1"`, `"X2"`, and so on, deterministically.

## Movement and turn helpers (on ctx)
- `ctx.moveTo(seat, square, {collectStipend?, land?})` moves the seat forward. It
  pays the Customs House stipend when it passes or lands on 0, unless
  `collectStipend:false`.
- `ctx.moveBy(seat, steps, opts)` moves backwards when `steps` is negative, and
  then never pays the stipend.
- `ctx.forfeitRoll(seat)` means the active seat skips its roll this turn.
  `ctx.declareBankrupt(seat)` makes the seat skip all future turns, and the game
  ends when one seat is left.
- Read-only: `ctx.quarterFraction()` (τ, ECONOMY_MATH §3), `state.clock`
  (`quarter`, `quarterOfYear`, `year`, `round`, `roundsPerQuarter`) and `state.turn`
  (`active`, `phase`, `lastRoll`, `doublesThisTurn`).
- Board data is in `core/board.ts`: `BOARD`, `square(i)`, `WARDS`, `DEV_LEVELS`,
  `printedRent`, `tramFee`, `UTILITIES` and the tax constants. Config constants
  (`LISTED_COMPANIES`, `stipendCents`, `roundsPerQuarter`) are in `core/config.ts`.

## Net worth (ECONOMY_MATH §11)
`netWorth(state, entity)` = cash (core) + Σ `netWorthContribution`. To avoid
double counting, each thing is priced by exactly one module:
- **property**: deeds at assessed value, including developments.
- **bourse**: shares at liquidation value, and bonds held and bonds owed.
- **the module in `position.module`**: that position, for **both** sides (+ for the
  creditor, − for the debtor).
- **contracts**: escrowed collateral due back, and contract receivables and
  payables.

Return cents for `entity`, or 0 if you have nothing for it. Companies and sectors
are entities too.

Net-worth rules settled by the final audit (`test/audit/audit.test.ts`):
- **No receivable is worth more than the debtor's payoff.** A contract loan's lender
  holds min(PV of the schedule, the borrower's prepayment amount), so a usurious rate
  between two seats cannot conjure net worth.
- **What a bankrupt seat owes is worth 0** to its creditors (contracts receivables).
- **A seat's own trades don't mark up its own book.** Shares (and shorts) are valued
  without the permanent impact the holder's own trades put into `P_ref` this quarter.
- **Scaffolding counts at cost.** A level under construction adds its build spend,
  not spend × LVI, until it is finished.

## Conditions bind every module
The events module's `restrictions(state, seat)` (GAME_DESIGN §8.1) is the rule table.
In Receivership a seat may only accept rescue offers; In Hiding (and Injured, for
contracts and the council) it works by telephone. The Bourse refuses orders
(`tradingRestriction`), contracts refuse drafting and signing (`signingBar`), and the
council refuses lobbying and tabling; property and banking apply their own rows.

## Testing
Put tests in `test/modules/<name>/`. To test hooks in isolation, build an engine
with test doubles: `createEngine(MODULES.map(m => m.name === "events" ? myDouble :
m))`. `test/core/helpers.ts` builds the core-only engine (every module a no-op
double; `engineWith` swaps some in). Whole-engine behaviour (the 200-game smoke
simulation, replay, cross-module wiring, quarter order) lives in
`test/integration/`. Every action must keep
`checkInvariants(state)` empty. The reducer asserts this after each `apply`. Add a
fast-check fuzz that picks random entries from `legalActions`.
