# Lien & Ledger

A game of property, paper and peril in the Free City of Porthaven: a property-trading
board game with a working stock market, bonds and debt, a city council, regulated
utilities, enforceable player contracts, courts, and an AI Notary. It's for 1–8
players (AI rivals fill the empty seats), and runs in the browser and as a Mac app.

## Documents
- [`docs/GAME_DESIGN.md`](docs/GAME_DESIGN.md): the full rules and design.
- [`docs/ECONOMY_MATH.md`](docs/ECONOMY_MATH.md): the canonical financial maths
  (loans, bonds, equities, credit, utilities, manipulation, net worth).
- [`docs/art-direction.html`](docs/art-direction.html): the art direction, with
  working samples.
- [`docs/porthaven-map.html`](docs/porthaven-map.html): the isometric city map
  (work in progress).
- [`docs/PROMPT_FOR_OTHER_AIS.md`](docs/PROMPT_FOR_OTHER_AIS.md): a brief for getting
  outside design opinions.

## Code
One TypeScript codebase (npm workspaces).
- `packages/engine`: the deterministic game engine. It uses integer cents and
  basis-point rates, with its own exp and log so it is identical across JS engines.

```bash
npm install
npm test
```
