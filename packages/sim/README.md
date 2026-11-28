# @lien/sim — headless tournaments

```
npm run sim -w @lien/sim -- --blocks 180 --rival-blocks 60 --rival-seats 4,6 --minutes 11
# = esbuild src/cli.ts → dist/cli.mjs, then node with one worker thread per core
```

- `src/game.ts` plays one game with `@lien/ai` brains and records per-seat
  outcomes (final net worth, bankruptcy quarter, rent received, quarter-end
  leverage, equity share, Harbourmaster loans) plus the true phase path.
- `src/schedule.ts` builds common-random-number schedules: each seed is played
  once per rotation of the policies through the seats.
- `src/analysis.ts` computes per-policy stats, the §14.1 verdict rule, the
  phase heatmap and the §14 calibration targets; `src/report.ts` writes the
  markdown to `reports/leverage-<date>.md`.
- `--json FILE` dumps the raw outcomes; `src/rereport.ts` rebuilds a report from
  a dump.
- `src/money.ts` is the money-supply probe (ECONOMY_MATH §2.2, §14): it plays
  seeded AI games and attributes every change of M (cash of seats, companies,
  MBP and escrow) to the ledger reason it was posted under.
  `npx vite-node src/moneyprobe.ts 1..12 4 16 [leverage|rivals]` prints the
  breakdown by reason and by cycle phase; `test/money.test.ts` pins the flows
  to the spec's list and bounds the growth for a fixed seed set. Money growth
  in reports is compounded per year.

## Untimed rules (no time limit, last magnate standing)

```
npm run sim:untimed -w @lien/sim -- --minutes 12
# = esbuild src/untimed-cli.ts → dist/untimed.mjs; writes reports/untimed-<date>.md
```

- Sections: game length with the seven rivals (`--len-blocks 2:50,4:50,6:12,8:12`),
  the leverage test plus two pure Bourse traders (`--lev-blocks`), Mayor + Monopolist
  instant victories (`--iv-blocks`) and endgame-pressure variants (`--press-blocks`,
  `--pressures landTax,stipendCut,credit,all,rescale,rescaleAll`). `--cap 200` is the
  harness safety cap: a game still running there is *unfinished* (no winner).
- `src/pressure.ts` holds the sim-only rule variants. Each builds a separate Engine from
  wrapped copies of the stock modules; the engine's defaults are untouched. It also
  restricts the pure traders (`traderD`, `traderM` in `src/run.ts`), who sit as
  "human" seats driven by their AI brain so the engine's auction bidder never buys
  them a deed.
- `--json FILE` dumps the results, `--merge FILE` adds an earlier dump (to re-run a
  section or the blocks a crash dropped), `--from-json FILE` rebuilds the report.
  Jobs that throw are recorded as errors instead of killing their worker.

## Rival balance (4 seats, the client's default rules)

```
npm run sim:balance -w @lien/sim -- --minutes 20
# = esbuild src/balance-cli.ts → dist/balance.mjs; writes reports/rivals-balance-<date>.md
```

- `src/balance.ts`: schedules, stats and the report. Section 1 rotates the seven rivals
  through four seats at each difficulty (`--rivals-blocks`, `--diffs`); section 2 puts one
  personality in every seat with the four difficulties rotated (`--ladder-blocks`,
  `--ladder`); section 3 seats a human-like bot against three rivals (`--bot-blocks` for
  the client's default trio Ashgrove/Vell/Corran, `--bot-all-blocks` for all 35 trios);
  section 4 replays seeds under sim-only AI behaviour variants (`--variants`,
  `--variant-blocks`). Mayor and Monopolist are on, as in the default charter.
- `src/bots.ts`: `passive` (the client test bot: declines, passes, rolls) and `plain`
  (buys with a reserve, bids to the printed price, builds evenly, never borrows or trades).
  Bots sit in "human" seats, so the engine's auction bidder never bids for them.
- `src/variants.ts`: the proposal variants (`noCharterGifts`, `ashgroveFlatBids`,
  `ashgroveSells`, `ashgroveBoth`); the engine and `@lien/ai` defaults are untouched.
- `--json FILE` dumps results; `--from-json A,B` rebuilds the report from one or more dumps;
  `--only REGEX` schedules only the sections whose tag matches.
- Dev probes (`npx vite-node src/probe/<name>.ts ...`): `trace.ts` (per-quarter books of one
  game), `acquire.ts` (how each rival gets its deeds and charters), `repro.ts` (replay a
  job and dump the state where it stops).
