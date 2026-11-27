# Kit v2: migration guide (kit v1 → kit v2)

Kit v2 is one stylesheet and one script that **replace** kit v1. Load either v2 or v1 on a page, never both.

```html
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IM+Fell+English+SC&family=IM+Fell+English:ital@0;1&family=Libre+Caslon+Text:ital,wght@0,400;0,700;1,400&family=Special+Elite&family=VT323&family=Pinyon+Script&family=Reenie+Beanie&display=swap">
<link rel="stylesheet" href="../kit-v2.css">          <!-- was ../kit.css -->
…
<div class="ll-frame"><div class="ll-stage" data-ll-stage> … </div></div>
<script src="../kit-v2.js"></script>                   <!-- was ../kit.js, at the end of <body> -->
```

- **Gallery:** `docs/ui/kit-v2.html` shows every family in every state. Open a family directly with `kit-v2.html#cards`, `#panels` and so on.
- **Sources:** the twelve specimen sheets in this folder. Each one stays as its family's design reference.
- **The v1 files:** `kit.css`, `kit.js` and `kit.html` are untouched. Existing screens keep working on v1 until they are migrated.

## 1. What changed in one paragraph

Kit v1 is now the **foundation** of v2. Its tokens, stage, type, HUD plates, paper, the Book shell, numerals, ratings, ink swatches, phosphor panel, FX, keyboard grammar and `window.Kit` all carry forward. The twelve component families, each built and art-directed in this folder, sit on top of that foundation, and the v1 components they replace are removed.

The families used to share a lot of machinery, each with its own copy. v2 replaces the duplicates with **one** of each:

- one AudioContext
- one mute
- one calm-motion switch
- one tooltip (the hang tag)
- one keyboard-focus sound
- one printed keycap
- one token set
- one keyframe namespace

Where two families had genuinely different components under the same class name, the non-owner's version got its family prefix (see §4).

## 2. The JS entry point

`window.LL` is the v2 API. Each family is also reachable under its old global, so specimen code keeps working.

| `LL.` | old global | family |
|---|---|---|
| `LL.actions` | `PA` | primary actions (`.ll-act`) |
| `LL.buttons` | `LL2` | secondary plates, icon keys, doors, chips, links |
| `LL.nav` | `LLNav` | tabs, carriage, F-keys, crumbs, back, close, page turn |
| `LL.toggles` | `Kit.tg` | tumblers, levers, ballots, selectors, settings rows |
| `LL.num` | `LLNum` | keys, amounts, levers, faders, dial, drums, going clock |
| `LL.text` | `TX` | typewriter field, table code, Notary, rotary, catalogue, look-up |
| `LL.cards` | `LLCards` | paper, deeds, moment cards, Gazette, memo, letters, dossiers |
| `LL.stamps` | `LLStamps` | impressions, hold-to-stamp, signature, undo slip, pencil ledger |
| `LL.feedback` | `LLFeedback` | hang tag, wax seals, enamels, roundels, flags, slips, gauge, money |
| `LL.board` | `LLBoard` | dice, cup, result slip, tokens, ribbon, tiles, city camera |
| `LL.ledger` | `LLLedger` | ledger tables, sort heads, quotes, order book, empty pages |
| `LL.panels` | `LLPanels` (and `Kit.panels`) | the stack: scrim, panels, Esc, focus return, shakes, waits |

### Core services (new in v2)

| Call | What it does |
|---|---|
| `LL.audio.context()` | The one shared AudioContext. Every family's sound graph is built on it. |
| `LL.audio.setMuted(bool)` / `LL.audio.toggle()` | Mutes **every** family at once. Each family's own `setMuted` now routes here, as do `M` and `.ll-mute` / `[data-ll="mute"]` knobs. Stored under `ll-muted`. |
| `LL.setCalm(true \| false \| null)` / `LL.calm()` | Calm motion for every family. It sets `html.ll-rm`, `data-motion`, `Kit.reduced` and each family's flag, then fires `ll-calm`. `null` goes back to `prefers-reduced-motion`. The old setters (`PA.setMotion`, `LL2.setCalm`, `LLNav.setCalm`, `LLNum.setCalm`, `TX.setCalm`, `LLFeedback.setReduced`, `Kit.setReducedMotion`) all route here. |
| `LL.tag.show(el, now)` / `.hide()` / `.pin(el, o)` / `.current()` / `.refresh()` | The hang tag (feedback family) for every family. `Kit.showTag`, `PA.tag` and `LL2.tag` are shims onto it. |
| `LL.play(name, …args)` / `LL.sfx.<name>()` / `LL.sfx.room(fn)` | One sound facade. It finds the voice in the merged bank: Kit v1 voices first, then each family's. `Kit.sfx` also gained every family voice it lacked (chock, seat, kiss, knock, clack, pencil, erase, drawer, tube, flip, crack, unfold, file, spring, …). |
| `LL.quietFocus(ms)` | Silences the next keyboard-focus tick, for when a selection already made its own sound. |
| `LL.press(el, {sound, onCommit, target})` | The canonical §2.3 press cycle for anything you build yourself. Sound plays on press-down; the action commits only on release inside. |
| `LL.guard(el, ms)` · `LL.busy(el, {verb, onCancel})` · `LL.shake(el, tier, {hud})` · `LL.impress(host, kind, o)` · `LL.fmt(n)` | Canonical helpers. |
| `LL.hydrate(root)` | Wires injected markup for every auto-hydrating family: Kit, buttons, actions, toggles, cards and text. |
| `LL.buttons.tpl.sec / key / plate / door / glyph` | The markup builders for the secondary family. |

### Behaviour the core now owns

- **Keyboard focus:** a Tab or F6 move plays `tick(.5)` once and adds `.is-focus` to the target. An arrow-key move adds `.is-focus` silently. Pointer focus and hover are silent everywhere. The per-family duplicates are removed: secondary, text, toggles, tabs and the panels Tab trap used to tick two or three times per Tab.
- **The desk knock:** put `data-ll-wood` on bare wood or a blotter, and a click on it knocks at −24 dB.
- **The glyph sprite:** the `#g-*` engraved glyphs (menu, close, plus, minus, find, whole, info, back, arrow, warn, …) are injected once, so any page can use `<use href="#g-arrow"/>`.

## 3. Class mapping: v1 → v2

The v1 rules for these components are **not** in `kit-v2.css`.

| v1 | v2 | notes |
|---|---|---|
| `.ll-btn` (primary use: Roll, End Turn, Buy, Pay) | `.ll-act` (`--xl`, `--lg`, `--sm`, `--sec`, `--lever`) + `PA.build` / `PA.primary(el, phase)` | the big key and paper actions |
| `.ll-btn` (document button) | `.ll-btn` (kept) | now 48 px `--sm`, silent hover, `.is-down` / `.is-up`, §8.1 unpolished disabled, `aria-busy`, ink ring + engrave rim on paper |
| `.ll-btn--secondary` | `.ll-sec` (`--s`, `--m`, `--l`, `--danger`) | `.ll-btn--secondary` still renders for documents |
| `.ll-knob` | `.ll-ibtn` (`--s`, `--m`, `--l`, `--z`, `--knob`) | the board camera keys are `.ll-bs-knob` |
| `.ll-mute` | `.ll-ibtn--knob` with `data-ll="mute"` | `.ll-mute` still hydrates |
| `.ll-door` (v1) | `.ll-door` (`--book`, `--post`, `--bourse`) | same name, new construction; build it with `LL.buttons.tpl.door({kind})` |
| `.ll-k` (key hint) | `.ll-keycap` | also replaces `.ll-kc` and `.ll-cap` |
| `.ll-seg` | `.ll-regkeys` / `.ll-pushbank` / `.ll-rotary` | toggles family |
| `.ll-check` (checkbox / radio), `.ll-radios` | `.ll-ballot[role=checkbox \| radio]`, `.ll-ballots` | |
| `.ll-lever` (house rule) | `.ll-hlever` | v2 `.ll-lever` is the pull lever inside the Roll key |
| `.ll-field`, `.ll-input`, `.ll-input--code` | `.tx-field`, `.tx-code` | text family |
| `.ll-range`, `.ll-fader` | `.ll-slot`, `.ll-vfader` | number-inputs family |
| `.ll-stamp`, `.ll-stamped`, `Kit.stamp()` | `.ll-imp` via `LL.stamps.impress(host, kind)`; free text via `LL.cards.impress` (`.ll-impress`) | `Kit.stamp` is a shim |
| `.ll-tag`, `data-tip*`, `Kit.showTag` | `.ll-hangtag`; `data-tag`, `data-tag-v`, `-d`, `-ba`, `-key`, `-why`, `-work` | v1 `data-tip`, `-v`, `-d`, `-k` are still read |
| `.ll-unread` | `.ll-wax` (`--dot`, `--lg`, `--inline`) + `LL.feedback.seal(el, n)` | doors use `.ll-sb-seal` via `LL.buttons.seal` |
| `.ll-rival` | `.ll-chip` (HUD rail) or `.ll-cd-slip` (dossier rail, `LL.cards.tpl.slip`) | multiplayer: monogram, no portrait |
| `.ll-tile`, `.ll-ribbon`, `Kit.renderRibbon` | `.ll-tile`, `.ll-ribbon` via `LL.board.ribbon.build` | `Kit.renderRibbon` is a shim |
| `.ll-table` | `.ll-ledger` via `LL.ledger.ledger(el, spec)` | |
| `.ll-book__tabs` / `.ll-book__tab` | `.ll-chapters` / `.ll-chapter` + `LL.nav.chapters()` | the `.ll-book` shell itself is kept |
| `Kit.open` / `Kit.close` / `.ll-dim` | `LL.panels.mount(root)` → `desk.open(el, {kind, opener, mandatory})` / `desk.close()` / `.ll-scrim` | the v1 calls still work for v1 layers |
| `html.ll-rm` blanket (every animation → 1 ms) | scoped to the v1 components carried forward | families animate calm themselves (§2.7) |

### Attribute vocabulary for tags (one tag now)

| Purpose | v2 canonical | also read |
|---|---|---|
| title | `data-tag` | `data-tip`, the buttons family's `data-tag-title` (where `data-tag` is then the body) |
| value | `data-tag-v` | `data-tip-v`, `data-preview` |
| body | `data-tag-d` | `data-tip-d`, `data-tag-body` |
| before → after | `data-tag-ba="Cash\|ƒ2,000\|ƒ1,900;…"` | `data-ba` (pipe form) |
| shortcut | `data-tag-key` (+ `data-tag-keyname`) | `data-tip-k`, `data-key` |
| reason when disabled | `data-tag-why` | `data-why`, `data-reason`, `data-lock-reason` |
| working (⌥) | `data-tag-work="label\|value\n>sub\n=total"` | |
| keep clear of the main action | `data-ll-primary` on it | |

## 4. Renamed family-local classes (collisions resolved)

The owner keeps the plain name. The other family's different component gets its prefix. These are the classes to search for if you copied markup from a specimen sheet.

| Family | Was | Now | Owner of the plain name |
|---|---|---|---|
| primary actions | `.ll-kc` | `.ll-keycap` | shared |
| primary actions | `.ll-tray`, `.ll-die` | `.ll-pa-tray`, `.ll-pa-die` | board (`.ll-tray`, `.ll-die`) |
| primary actions | `.ll-slip` | `.ll-pa-slip` | feedback (notice slips) |
| primary actions | `.ll-lamp` | `.ll-pa-lamp` | cards (indicator lamp) |
| primary actions | `.ll-flag` | `.ll-pa-flag` | feedback (register flag) |
| primary actions | `.ll-seal`, `.ll-ink` | `.ll-pa-seal`, `.ll-pa-ink` | v1 `.ll-ink` (ink swatch) |
| primary actions | `.ll-tagx` | removed | the hang tag |
| buttons | `.ll-cap` | `.ll-keycap` | shared |
| buttons | `.ll-seal` (door count) | `.ll-sb-seal` | |
| buttons | `.ll-tagx` | removed | the hang tag |
| buttons, number inputs | `html.ll-calm` | `html.ll-rm` | core |
| text inputs | `html.tx-rm` | `html.ll-rm` | core |
| primary actions | `:root[data-motion="calm"]` | `html.ll-rm` | core (`data-motion` is still set) |
| board | `.ll-kc` | `.ll-keycap` | shared |
| board | `.ll-slip` (dice result) | `.ll-bs-slip` | feedback |
| board | `.ll-bkey`, `.ll-knob` | `.ll-bs-key`, `.ll-bs-knob` | number inputs (`.ll-bkey`); v1 `.ll-knob` is gone |
| cards | `.ll-slip` (rail slip) | `.ll-cd-slip` | feedback |
| cards | `.ll-chip` (ward chip) | `.ll-cd-chip` | buttons (player chip) |
| cards | `.ll-roundel`, `.ll-wax` (letter seal) | `.ll-cd-roundel`, `.ll-cd-wax` | feedback |
| cards | `.ll-ba`, `.ll-arrowplate` | `.ll-cd-ba`, `.ll-cd-arrowplate` | number inputs (`.ll-ba`), buttons (`.ll-arrowplate`) |
| stamps | `.ll-ba`, `.ll-warn`, `.ll-rimflash`, `.ll-pencil` | `.ll-st-ba`, `.ll-st-warn`, `.ll-st-rimflash`, `.ll-st-pencil` | number inputs, feedback; v1 `.ll-pencil` (pencil text) |
| panels | `.ll-slot`, `.ll-capsule` | `.ll-pm-slot`, `.ll-pm-capsule` | number inputs (`.ll-slot` lever), feedback (tube capsule) |

The family JS emits the new names, so `LL.cards.tpl.*`, `LL.board.slip.make` and the others already produce correct markup.

**Keyframes:** where two families used one name for different motion, the later one was suffixed: `ll-pop--sb`, `ll-pop--tn`, `ll-pop--pm`, `ll-blink--sb`, `ll-imp-slam--st`, `ll-rimflash--fb`, `ll-sweep--bs`. Where the bodies were identical, the duplicate was dropped.

**Tokens:** one `:root`. The v1 tokens come first, then every family token (§16 motion, brass ramp, enamels, japan, bronze, ink sets), each defined once. Conflicts were resolved to the first owner: `--japan` uses the buttons family's value, and `--f-display` and `--f-body` use v1's.

## 5. Patterns

- **Surface:** put `data-surface="paper"` or `class="ll-on-paper"` on a paper ancestor. Brass on it then gets the 2 px engrave rim and the ink focus ring; on wood it gets the brass ring.
- **Forced states for review:** `.is-hover`, `.is-focus`, `.is-down` (the buttons and number-inputs families also accept `.is-active`), `[aria-disabled="true"]` plus a reason, and `[aria-busy="true"]`. Add `inert` to frozen specimens.
- **Calm motion:** style it under `html.ll-rm …`, never under `@media (prefers-reduced-motion)` alone. The core mirrors the OS setting into the class.
- **Multiplayer first:** chips, slips and dossiers show an ink, a monogram, a token and a name. Portraits and character lines appear only in solo (`mode: "solo"`).

## 6. Still to consolidate (works, but two implementations remain)

- **Press cycles.** Each family keeps its own press implementation for its own controls (`PA.build`, `LL2.wire`, `LLNav.press`, `Kit.tg.press`, `LLNum.pressable`, `TX.pressable`, `LLCards.press`, `LLStamps.hold`, `LLBoard.press`, `LLLedger.press`). Use `LL.press` for anything new.
- **Impressions.** There are two stamp renderers: `.ll-imp` (the twelve canonical stamps) and `.ll-impress` (free-text cards).
- **Rails.** There are two player-rail components: `.ll-chip` (the HUD) and `.ll-cd-slip` (paper).
- **Document stacks.** `LLNav.docs` and `LLCards.openDoc` remain alongside `LLPanels`. Each acts only when its own stack is open; prefer `LL.panels`.
- **Dice.** The roll key's compact tray (`.ll-pa-tray`, `PA.throwDice`) and the board family's tray (`.ll-tray`, `LLBoard.dice.throw`) are separate.
- **Audio graphs.** Each family still keeps its own gain and compressor chain on the shared context. Mute is global, but the "3 sounds per 100 ms" throttle is per family.
- **Dead code.** The buttons family's old manila-tag functions are bypassed but still in the file.
