# @lien/notary

The Notary for Lien & Ledger, the M4 groundwork. It turns a player's plain words into one
contract the engine accepts, and writes counsel's opinion on a contract. It runs on the server
only, because it reads an API key. Its UI is the typewriter on the deal sheet (see Status).

**The model writes paper. The engine moves money.** Nothing here dispatches an engine action. A
drafted contract enters the game only when a seat sends `contracts/propose` itself, and the
reducer validates it again at that point.

> NOTARY.md describes the Notary on the Claude API. This package uses the OpenAI Responses API
> instead, as the M4 task asks. The pipeline is the one NOTARY.md §8.1 describes: one strict
> call, the engine's validators, one repair, no invalid output.

## How it works

### `draftFromWords({ text, proposer, parties, view }, options?)` → `DraftResult`

1. **Check the request.** The text must be 1 to 1,200 characters. `view.seat` must equal
   `proposer`, so the digest is the proposer's own. Every deal-sheet party must be seated in
   the game.
2. **Find the key** (see [The API key](#the-api-key)). If there is none, the result is
   `status: "not_configured"` with the message "Notary not configured: …", and no request is
   made.
3. **Make one Responses API call** with `text.format = { type: "json_schema", strict: true }`.
   - The schema is generated from the engine's own `CONTRACT_DRAFT_SCHEMA`
     (`src/schema.ts`), so it cannot drift from the DSL. The wrapper is
     `{ outcome, contract | null, assumptions[], questions[], unsupported[] }`.
   - The player's words go in as JSON-encoded data inside `<player_text>`, with `< > &`
     escaped, next to a seat-scoped `<digest>`. The digest holds the proposer's own cash and
     holdings, and only public facts about everyone else.
   - The request sets `store: false`.
4. **Run the engine's validators:** `draftShapeIssues`, then
   `draftIssues(state, draft, proposer, false)`, which are the same checks the reducer runs on
   `contracts/propose`. Then the Notary's party policy runs: a party the player did not name,
   in the words or on the deal sheet, blocks the draft.
5. **Repair once.** If there are issues, the model's own answer and the engine's issues go back
   in one repair turn. If the second answer also fails, the result is
   `status: "rejected"`, `draft: null`, and the issues are listed in `problems`.
6. **Non-blocking extras on success:**
   - `atSigning`: what would block signing right now, such as cash, free shares or ownership.
   - `engineReview`: the engine's `reviewDraft` warnings.
   - `notes`: the numbers audit. If the player said "ƒ300" and the contract carries no
     ƒ300, it gets a note.

`draft` is non-null only when the engine accepts it at proposal time. **The result never
carries an invalid draft.**

Possible `status` values:

| Status | Meaning |
|---|---|
| `drafted` | The engine accepted the draft. |
| `needs_clarification` | The model returned `questions` (also copied into `problems`). |
| `inexpressible` | The model listed what the DSL cannot hold in `unsupported`. |
| `rejected` | The request failed the checks, or the engine refused the draft twice. |
| `not_configured` | No API key was found. |
| `failed` | An HTTP error, a timeout, a refusal or an incomplete response. |

### `counselOpinion(draft, view, options?, { originalText? })` → `CounselResult`

This is a second call that returns **facts about the contract's terms**: loopholes, missing
or short collateral, promises with no end, handshake terms the engine will not enforce,
ambiguous terms, the gift tax, cash needed at signing, and gaps between the reader's words and
the contract.

It never says whether the deal is good. Three things keep it that way:

- The output schema has **no verdict field**. It holds only `{ summary, findings[{ clause, code, text }] }`.
- The instructions forbid advice and forecasts.
- `isAdvice()` drops any finding that reads as advice ("you should", "recommend", "fair deal",
  "probably", …). An advisory summary is replaced with a plain description of the terms.

The engine's own `reviewDraft` notes are returned first, in `engine`, and repeats of them are
dropped. A malformed draft is refused before any call is made.

### Server entry point (`src/server.ts`)

```ts
import { createNotary, notaryDraftedMessage, notaryOpinionMessage } from "@lien/notary";
const notary = createNotary();                    // once at start-up; options optional

// client → server  { type: "notary/draft", requestId, text, counterparties }
const result = await notary.draft({ text, proposer: seat, parties: counterparties ?? [], view: { state: room.state, seat } });
send(seat, notaryDraftedMessage(requestId, result));   // only to the requesting seat

// client → server  { type: "notary/review", requestId, draft, originalText }
const opinion = await notary.counsel(draft, { state: room.state, seat }, { originalText });
send(seat, notaryOpinionMessage(requestId, opinion));

// for the desk's status light (never returns the key)
await notary.status();   // { mode: "hosted" | "byok" | "off", model }
```

**Wiring into packages/server (done, 2026-12-01).** `packages/server/src/notary.ts` (the
`NotaryDesk`) does it, for both the room WebSocket and the solo Notary-only service:
- The server depends on `"@lien/notary": "0.1.0"`; the sidecar bundle carries it (the build
  refuses a bundle without it).
- It routes `notary/draft`, `notary/review` and `notary/status` (the wire sends `t`, the
  builders' `type`, as every room message does). Answers go to the asking seat alone.
- Limits, per seat: one request in flight; 40 drafts and 40 reviews per game
  (`NOTARY_LIMITS`); words up to 1,200 characters. A request that the checks turn away, or that
  finds no key, does not count. A refusal is `notary/refused` with a plain sentence.
- `result.usage` is never forwarded (the builders leave it out). The server logs only the
  outcome (`notary draft for s0: drafted`), never the words, the key or the model's output.
- The Notary reads the state (`{ state, seat }`) and never mutates it or applies an action.

### Options (`NotaryOptions`)

| Option | Default | |
|---|---|---|
| `model` | env `NOTARY_OPENAI_MODEL`, else `gpt-6.2-astra` | `gpt-6.2-sol` is the cheaper middle option |
| `reasoningEffort` | `"low"` | `null` omits `reasoning` from the request |
| `timeoutMs` | 45,000 | |
| `maxOutputTokens` | 8,000 | reasoning tokens count against this |
| `fetch`, `key`, `url`, `signal` | | injection points for tests and proxies |

## The API key

The key is never in code, files or logs.

- **On the host Mac** it lives in the login Keychain as a generic password with service
  `lien-ledger-openai`. Set it up once with:

  ```sh
  security add-generic-password -a "$USER" -s "lien-ledger-openai" -w
  ```

  With nothing after `-w`, `security` prompts for the value, so the key stays out of shell
  history. To replace a stored key, add `-U`, or delete the old one first with
  `security delete-generic-password -s lien-ledger-openai`.

- The Notary runs `/usr/bin/security find-generic-password -s lien-ledger-openai -w` through
  `child_process.execFile`. It does this **only when a call is about to be made**, and it does
  not cache the result.
- **CI and hosted servers:** set `OPENAI_API_KEY`. It overrides the Keychain.
- The key is sent only in the `Authorization` header. Every error string passes through
  `redactSecrets`, which removes the key itself and anything shaped like `sk-…` or `Bearer …`.
  The tests check that a 401 echoing the key does not leak it.

## Why the Responses API, and the docs this follows

- OpenAI's migration guide says: "While Chat Completions remains supported, Responses is
  recommended for all new projects."
  <https://developers.openai.com/api/docs/guides/migrate-to-responses>
- Structured Outputs with `text.format: { type: "json_schema", strict: true }`, and the
  supported-schema subset, come from
  <https://developers.openai.com/api/docs/guides/structured-outputs>.
  - The root must be an object, not `anyOf`.
  - Every property is `required`, and every object sets `additionalProperties: false`.
  - `anyOf`, `$defs` and recursion are supported. `allOf`, `not` and `if/then/else` are not.
  - The limits are 5,000 properties, 10 nesting levels and 1,000 enum values.
  - Refusals arrive as a `refusal` content item.
- The default model is `gpt-6.2-astra`. The models page says "If you're not sure where to
  start, use GPT-6.2 Astra", and every example in the structured-outputs guide uses it
  (<https://developers.openai.com/api/docs/models>, checked 2026-11-27).

**What the schema transform does.** It changes `oneOf` to `anyOf` and `const` to a one-value
`enum`. It drops `minLength`, `maxLength`, `uniqueItems`, `$schema`, `$id` and `title`. It keeps
`pattern`, `minimum`, `maximum`, `minItems` and `maxItems`, which are in the supported subset.
The engine still enforces every range, so dropping a keyword never drops a check.

`lintStrictSchema()` checks the generated schema against those rules in the unit tests. The
drafter schema comes to about 14 KB, with 145 properties and 311 enum values.

## Cost per call (estimate)

**The live smoke test did not run to completion** (see Status). These figures are estimates
from measured request sizes, not from API token counts. Replace them with the numbers that
`npm run smoke` prints once the key works.

Measured request sizes for the first golden example:

| Part | Size | Tokens (estimate) |
|---|---|---|
| Instructions | 6,781 characters | about 1.9k |
| Envelope (digest and words) | 1,435 characters | about 0.5k |
| Strict schema | 14.3 KB | about 4k, if it is billed as input |
| Answer | about 530 characters | about 0.2k |
| Reasoning at `low` | | about 0.2k to 1k |

Estimated cost per call:

| Model | Price per 1M tokens (input / output) | Estimated cost per call |
|---|---|---|
| gpt-6.2-astra | $8 / $40 | about $0.04 to $0.10 per draft call; a repair turn roughly doubles it |
| gpt-6.2-sol | $2 / $10 | about $0.01 to $0.025 |
| gpt-6.1-terra | $1 / $5 | about half of the gpt-6.2-sol cost |

Counsel calls are similar. Their schema is smaller (0.9 KB), but the contract JSON is in the
envelope. The instructions and schema are static, so OpenAI's prompt caching should cut the
repeated input cost. Check `usage.cachedInputTokens`.

## Tests

- **Offline (every run):** `npx vitest run`. It uses a mocked `fetch` that answers like the
  Responses API, on a real game with all engine modules.
  - The golden examples:
    - "I'll pay Vell ƒ200 now for Wharf Row"
    - "lend Corran ƒ1,000 at 8% a year over 4 quarters secured by 20 FSI shares"
    - "half my Lock Street rent to Ashgrove for 6 quarters"
    - a nonsense request (become Mayor, take everyone's money)
    - an illegal contract that the model insists on
  - The repair turn.
  - The party policy, clarification, not configured, Keychain versus env, a 401 with the key
    redacted, and a refusal.
  - The request checks, the model and effort options, name matching and the numbers audit.
  - The schema lint and schema generation, counsel's advice filter, and the seat-scoped digest.
- **Live (manual, one call):** `npm run smoke`, which sets `NOTARY_LIVE=1`. It drafts the
  first golden example with the Keychain or env key and logs one line:
  `NOTARY_SMOKE {pass, status, model, calls, token counts, why-if-failed}`. It never logs the
  key or the model's output.

## Status (2026-11-27)

- `npx tsc --noEmit` is clean, and `npx vitest run` passes 29 tests (the live test is
  skipped).
- **Live smoke: failed with HTTP 401 `invalid_api_key`.**
  - The Keychain item `lien-ledger-openai` exists and holds a well-formed value: 128
    characters, `sk-proj-` prefix, no whitespace or quotes.
  - OpenAI rejects that key on `GET /v1/models` too, so the fault is the key itself (revoked,
    mistyped or from another project), not this package's request.
  - Store a working key with the `security add-generic-password … -U` command above, then run
    `npm run smoke`.
  - Until then, **it is unconfirmed whether the strict schema is accepted live** (the local lint
    passes) and whether `reasoning.effort: "low"` is accepted for the default model.
- **Wired in (2026-12-01): the typewriter.**
  - **Room games:** `packages/server` routes `notary/draft`, `notary/review` and
    `notary/status` from seated players (see "Wiring into packages/server" above).
  - **Solo games on the Mac:** `lien-server --notary-only` (`packages/server/src/notary-http.ts`)
    answers the same requests over HTTP on 127.0.0.1 behind a random bearer token. The Mac
    app starts it with `invoke("notary_start")` (`packages/mac/src-tauri/src/notary.rs`).
  - **The deal sheet:** the typewriter strip (`packages/client/src/screens/deals/typewriter.ts`)
    sends the words, lays a drafted contract on the real sheet (`sheetFromDraft`), and shows
    "Read it over" as facts. The player sends with Send by tube as before.
  - In a plain browser, a solo game has no Notary. The strip says "The Notary is not set up
    on this machine."
  - Every test uses a mocked fetch; no live call was made for this work, and the live smoke
    test above is still the last word on the key.
- **Not done yet:**
  - The digest has no council agenda or bond list, so a `vote_with` naming item ids, or bond
    collateral, cannot be drafted from words yet.
  - There is no Typist (legalese), negotiator or judge.
  - There is no ribbon (NOTARY.md §12); the per-seat caps above stand in for it.
  - `replyTo` (drafting a counter to a named offer) is not in `DraftRequest`; a counter-offer
    sheet uses the typewriter like any other, and Send still declines the offer first.
  - There is no `notary/cancel`.
