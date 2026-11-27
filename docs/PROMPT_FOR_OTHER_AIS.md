# Prompt: "How would you design and build this game?"

Copy everything below the line into another AI (ChatGPT, Gemini, Claude, etc.).
It is written to get an independent, detailed design, not to confirm ideas
we already have.

---

You are a senior game designer, economist and software architect working
together as one team. I want your honest, detailed plan for how you would design
and build the game described below. Think it through as if you were going to
lead the project. Push back where my ideas are weak, and suggest things I
haven't thought of.

## The vision

An **original** property-trading board game in the classic roll-and-move genre
(think of the family of games where you buy property, collect rent and
bankrupt your opponents). It must be our own IP: its own city, names, board
and art, not a copy of any existing game. On top of that genre it adds:

1. **Owning a city.** The board is one fictional city divided into wards
   (neighbourhoods), with streets, utilities (water, gas, power, telephone),
   transit lines and civic buildings. You are trying to own the city, not just
   squares.
2. **A City Council.** Councillors vote on zoning and building limits, property
   tax rates, utility price increases, rent control, infrastructure projects,
   taking land for public use, and investigations into players. Players can
   influence the council (lobbying, campaign money, maybe bribery with scandal
   risk).
3. **Utilities as regulated monopolies.** They earn more as the city grows, but
   owners must ask the council to raise prices, must pay upkeep, and suffer
   outages and lawsuits if they don't.
4. **A working stock market.** Listed companies whose earnings are tied to what
   happens on the board, with prices that move on fundamentals, noise, news and
   player trading. Possibly margin, short selling, options, bonds, takeovers,
   and letting players take their own property empire public.
5. **Real debt.** Mortgages, bank loans with interest that depends on a credit
   rating, bonds, a loan shark, missed payments, margin calls, receivership,
   creditor priority, liquidation auctions and bankruptcy.
6. **Player-written contracts that the game enforces.** Players can write deals
   with each other ("I'll pay you 300 now if you waive my rent for a year",
   "lend me 1,000 at 6% secured by my shares", "vote with me on the zoning
   bill and I'll give you 25% of the rent"). The game holds collateral, carries
   out obligations automatically, and detects breaches. Breaches can lead to
   **lawsuits** in an in-game court with lawyers, settlements, judgments, liens
   and appeals.
7. **An agentic AI tool for contracts.** An LLM-powered "notary" that turns
   plain-English deals into structured contracts the game engine can execute.
   It writes them up as period legal documents, warns players about loopholes,
   lets AI opponents negotiate, and possibly acts as a judge for ambiguous
   disputes.
8. **Players:** solo against AI rivals first, eventually **multiplayer for up
   to 8 people**. Minimum 1 human. I'm also interested in a "min–max" character
   build system (backgrounds, perks, drawbacks) for players who like to
   optimise.
9. **Goal:** the deepest, most complex, most fun version of this game possible,
   while still being learnable.

## Art direction

The style should be like the game *Boom and Bust: A Minister's Dilemma*: a
**retro bureaucratic, engraved-banknote aesthetic** (intaglio engraving,
guilloche patterns, seals, serial numbers, deeds and share certificates),
combined with **tactile desk-simulation** (a desk with a ledger, in-tray,
rubber stamps, telephone, typewriter, folders) and **early-computing UI**
(green or amber CRT terminals, ticker tape, punch cards, dot-matrix
printouts). Keep the visual style inspired by that game, never copied.

## Platform

Browser first is fine. A **Mac app** is acceptable if the design genuinely
needs more than a browser can do. Tell me if and why.

---

## What I want from you

Please answer in these sections. Be concrete: give numbers, formulas,
schemas, examples and trade-offs, not just lists of buzzwords.

### 1. Your take on the concept
- What is the single most fun thing about this game? What is the biggest risk
  of it being un-fun, too slow or too complicated?
- What would you cut, merge or change? What's missing?

### 2. Core loop and pacing
- Should rolling and moving stay the heartbeat, or would you change it?
- How do turns relate to time (for example, one lap = one fiscal quarter)?
- What happens on a single turn, at the end of each quarter and at the end of
  the game?
- How do you stop 8-player games from dragging (simultaneous actions, timers,
  async play)?
- Game length options and victory conditions.

### 3. The city, council and utilities
- Board layout: how many squares and wards, and which special squares.
- How development, zoning and land values work.
- How the council works mechanically: seats, how influence is earned,
  councillor personalities, the voting algorithm, what can be voted on, and
  elections.
- How utilities earn money, how price increases (rate cases) work, upkeep,
  outages and franchise renewal.
- How corruption and scandal work, if at all.

### 4. Economy and stock market
- The macro economic cycle (boom/bust) and what it affects.
- List of companies and exactly how board activity feeds their earnings.
- A **price formula** for stocks, including how player trades move prices.
- Which financial instruments to include at launch vs later, and why.
- How to prevent exploits such as players manipulating prices, or infinite
  money loops between cooperating players.

### 5. Debt and bankruptcy
- Every source of credit, how interest rates are set, and how the credit
  rating is calculated (give a formula).
- The full insolvency process, step by step.
- Should bankruptcy eliminate a player? What comeback or rescue mechanics
  would you add?

### 6. Contracts, enforcement and courts (most important)
- Design a **contract language/DSL**: the list of clause types, triggers,
  conditions, penalties and collateral. Show it as a JSON schema or TypeScript
  types, and give 5+ example contracts encoded in it.
- How the engine validates, escrows, executes and detects breach.
- How the court system works: filing, lawyers, odds, duration, settlement,
  remedies, appeals, and penalties for frivolous suits.
- Where do you draw the line between what the game enforces exactly and what
  needs human or AI judgment? Should players be allowed free-text clauses?

### 7. The agentic AI notary/judge
- Architecture: how the LLM, the game engine and the players interact.
- Tool definitions/schemas you'd give the LLM (for example `draft_contract`,
  `review_contract`, `counter_offer`, `rule_on_dispute`).
- How you'd keep it **fair and cheat-proof**: the LLM must never be able to
  move money directly, and outputs must be validated. Also cover prompt
  injection by players, determinism and replays.
- Cost and latency management, and where API keys live.
- How AI rival players should negotiate with humans using the same system.

### 8. AI rivals for solo play
- How you would build AI opponents: utility functions, personalities,
  difficulty levels, and how they decide on buying, trading, borrowing,
  lobbying and suing.
- Give 6–8 distinct rival personalities.
- Which parts should use a classic game AI and which (if any) should use an LLM.

### 9. Players, scaling and the min–max system
- How the game scales from 1 to 8 players (economy tuning, AI seat-filling,
  drop-in/drop-out).
- A character build system: backgrounds, perks, drawbacks and point-buy
  costs, balanced so there is no single dominant build.

### 10. Aesthetics and UX
- How the desk metaphor maps onto every game function (what object = what
  feature).
- Palette (hex codes), typography (specific fonts), motion and sound design.
- How you'd generate engraved banknote and certificate art (procedural SVG
  guilloche?).
- How to keep a very complex game readable: onboarding, tutorials, progressive
  unlocking of systems, information hierarchy.

### 11. Technical architecture
- Recommended stack, and browser vs Mac app (Tauri, Electron, Swift/SpriteKit,
  Godot, Unity…) with reasons.
- Engine design: deterministic, seeded RNG, action-sourced or event-sourced
  state, and save/replay.
- Multiplayer architecture: an authoritative server, sync model, anti-cheat,
  reconnection and hidden information.
- Folder structure and key modules/types.
- Testing strategy, including automated balance simulation (bots playing
  thousands of games).

### 12. Balancing
- How you'd tune rents, prices, interest rates and stock volatility.
- Which metrics you'd track from simulated games.
- Known degenerate strategies and how to stop them.

### 13. Build plan
- An MVP / vertical slice for **solo play** that proves the game is fun. What's
  in and what's out?
- A phased roadmap to the full 8-player version with the AI notary.
- The 3 riskiest technical or design problems, and how you'd de-risk each
  early.

### 14. Your best wild ideas
Give 10+ original feature ideas that would make this game more memorable,
dramatic, funny or strategic (events, mechanics, social dynamics, emergent
stories).

### 15. Questions for me
End with the most important questions you'd need me to answer before building.
