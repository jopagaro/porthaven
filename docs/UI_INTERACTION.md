# UI_INTERACTION: the interaction design system for Lien & Ledger

> **What this is.** The canonical spec for how every control in the game looks, moves,
> sounds and responds, in every state. Twelve designers build screens in parallel from
> this file. If two of you read the same section, you must produce the same control.
>
> **Precedence.**
> - `art-direction.html` owns the palette and the faces.
> - `GAME_UX.md` owns the stage, the flow and the materials rule.
> - `INGAME_UI.md` owns the in-game layout.
> - **This file owns interaction:** states, motion, sound, sizes, keyboard, confirmation
>   and accessibility. Where an older page (`title.html`, `ingame.html`, `desk-ux.html`,
>   `ui/kit.*`) disagrees with this file, this file wins. §13 lists the migrations.
>
> **The standard to match.** The main-menu plaques in `title.html` (approved) are the
> best-finished control in the project. Every brass control should feel like it was
> made in the same workshop as those plaques.
>
> **Units.** All sizes are **logical px on the 1920 × 1080 stage** (GAME_UX §1). The
> stage scales uniformly, and most Mac players see it at about **0.77×** (MacBook Air
> fullscreen 1470 × 956) and at **0.667×** in the minimum 1280 × 720 window. Review every
> screen at 1470 × 956 first.

---

## Contents
0. [The new direction, in UI terms](#0-the-new-direction-in-ui-terms)
1. [Cross-cutting laws](#1-cross-cutting-laws)
2. [Motion language](#2-motion-language)
3. [Sound language](#3-sound-language)
4. [Shared construction: brass, engraving, rings, cursors](#4-shared-construction)
5. [Confirmation, undo and money safety](#5-confirmation-undo-and-money-safety)
6. [Keyboard, pointer and focus](#6-keyboard-pointer-and-focus)
7. [Accessibility floors](#7-accessibility-floors)
8. [Component families: controls](#8-component-families-controls)
9. [Component families: paper, ink and information](#9-component-families-paper-ink-and-information)
10. [Component families: the board and the game](#10-component-families-the-board-and-the-game)
11. [Component families: multiplayer, deals, Bourse, auction](#11-component-families-multiplayer-deals-bourse-auction)
12. [Words on controls](#12-words-on-controls)
13. [Retire and migrate](#13-retire-and-migrate)
14. [Who builds what (12 designers)](#14-who-builds-what)
15. [QA script and definition of done](#15-qa-script-and-definition-of-done)
16. [Appendix: drop-in tokens and the press helper](#16-appendix-drop-in-tokens-and-the-press-helper)

---

## 0. The new direction, in UI terms
The user has set these rules for the game. Every control must agree with them.

1. **Competitive from the first click.** Nothing unlocks. Every door, chapter, tab and
   system is open from turn one.
   - **No padlocks** anywhere except a *preset* lock (for example "Locked by the Clean
     City preset"), and that one says why in words.
   - **No "Opens Q3" or "Opens Year 2"** anywhere.
2. **Everyone starts equal:** **ƒ2,000 in the bank and nothing else.**
   - Early pages are empty by design, so empty states (§9.10) are a first-class
     component, not an afterthought.
3. **No characters in multiplayer.** Backgrounds, perks, vices, AI dossiers and the
   difficulty dial are **solo only**.
   - When a friend is seated, those controls are not greyed out. They are **absent**,
     and the layout closes up around them.
   - In multiplayer a player is an ink, a monogram, a token and a name. Nothing else.
4. **Played to the end, never on a clock.**
   - No game-length selector.
   - No "richest at the final bell" victory.
   - No countdown to the end of the game anywhere in the UI.
   - Two short clocks remain, and they are not game length:
     - the auction's "going, going, gone" (10 s, resets on each bid)
     - the online roll-phase clock (90 s; shown only in its last 30 s, §10.1)
5. **The Bourse is central, not a stop on the way.**
   - You can trade from anywhere at any time. Trading remotely costs **1% commission
     + 1% half-spread**.
   - Standing on the Bourse square gives the **floor privilege**: no commission, no
     spread, and a Market Tip.
   - The UI must make this a visible, felt choice. Every order ticket shows both
     figures side by side (§11.3).
   - The Bourse door is never dimmed, never smaller than the other doors, and never
     looks locked.

---

## 1. Cross-cutting laws
These ten laws apply to every control. If a design breaks one, the design is wrong.

### L1. The materials rule: if it is brass, you can press it
| Material | Meaning | Pointer | Pressing it… |
|---|---|---|---|
| **Polished brass** (raised, specular, plinth shadow) | an action | `pointer` | does something |
| **Paper** (cream, onionskin, card, manila) | information | `default` | selects or inspects, never commits |
| **Ink stamps** | decisions already made, or about to be | — | stamps are struck *with* a brass handle (§9.4) |
| **Phosphor** | live data | `default` | nothing (Terminal keys are brass keycaps, §8.13) |
| **Wood** | the frame | `default` | nothing, except an "empty click" knock (§3.4) |
| **Pixel world** | the city and the board | `grab` / `pointer` over a lot | selects or inspects a lot or marker |

The rule has three corollaries.

1. **Static frames are never polished brass.**
   - A plate that only *shows* something (the date plate, the prompt, a document's
     frame) uses **bronze framing**:
     - a flat rim in `#6e5a30 → #3d2b0e`
     - no specular band and no plinth shadow, sitting flush (`inset 0 1px 2px rgba(0,0,0,.45)`)
     - matte screw heads
   - Players learn "shiny and raised = press". See §4.6.
2. **Key hints are not brass.** A shortcut legend is a printed keycap: an ivory chip
   `#efe6cf` with an engraved-ink outline, flat, with no shadow (§8.14).
3. **A paper item that leads somewhere carries a small brass arrow plate** on its
   right end (§9.8). The row selects; the plate acts.

### L2. One focal point per screen
At most **one** thing breathes (the `ready` rim glow) at any moment. The ready glow
belongs to the next action the player must take: ROLL on your turn, the stamp on a
moment card, or Post when a decision is waiting.
- If two things glow, one is wrong.
- Badges and counts may *pop* once when they change. They never loop.

### L3. Answer within one frame, on press-down
- On `pointerdown` (or `keydown` for Space or Return), the control shows its pressed
  state and plays its press sound within **16 ms**.
- The action **commits on `pointerup` only if the pointer is still inside**. Otherwise
  it is a cancel (§2.3).
- Stamps are the one exception: they commit when the hold completes (§9.4).

### L4. Interrupt, never restart
- State changes use CSS **transitions** from the current value. Never use `@keyframes`
  for hover or press.
- `@keyframes` is reserved for one-shot effects: the sweep, a stamp slam, a shake, a
  badge pop.
- Animate **only `transform`, `opacity` and `filter`**. Never animate `top`, `left`,
  `width` or `height`.

### L5. Scale the juice to the stakes
| Stakes | Example | Motion | Sound | Extras |
|---|---|---|---|---|
| Routine | tab, toggle, select | seat 60 ms | tick or click | — |
| Commit | buy, pay, send | seat + settle | clunk / chock + bell if money moves | number rolls |
| Decision | sign, accept, approve | stamp slam | stamp | ink impression stays |
| Catastrophe | rent > 50% of cash, downgrade, margin call, bankruptcy | slam + hitstop + target shake | thud + sting | red flash, ledger entry |

### L6. Every channel stands alone
Motion, sound, number and text each carry the full meaning on their own. Muting sound or
turning on reduced motion must never hide an outcome.

### L7. Show why
- Every disabled control names its reason in a tag on hover or focus ("Needs ƒ320
  more", "Not your turn: Vell is rolling").
- Every number can show its working (§9.6).

### L8. Preview before you commit
- Every action that moves money shows a **before → after** line in its button's tag,
  and on its document if it has one: "Cash ƒ1,200 → ƒ450".
- Every Bourse order shows the remote and floor costs side by side (§11.3).

### L9. Leave a trace
Decisions leave permanent marks:
- the stamp impression stays on the deed
- the carbon copy goes into the Book's ledger
- a pencil tick marks what changed since your last turn

Nothing important happens only as an animation.

### L10. One control, one look, everywhere
- One button radius (**4 px**).
- One plate radius (**8 px**).
- One height scale (§8.1).
- One focus ring per surface (§4.5).
- One tooltip system (§9.6).
- One sound per action type.

If a page needs a variant, it gets added to this file first.

---

## 2. Motion language

### 2.1 Durations
| Token | Value | Use |
|---|---|---|
| `--m-instant` | 0 ms | focus ring appearing, warm tooltips, closing tooltips |
| `--m-press` | 60 ms | the pressed seat on pointerdown |
| `--m-hover` | 140 ms | hover lift and face brighten (= kit `--t-fast`) |
| `--m-release` | 180 ms | spring back after a commit |
| `--m-cancel` | 150 ms | return to idle after a cancelled press |
| `--m-small` | 220 ms | tabs, toggles, segments, small panels (= kit `--t-ui`) |
| `--m-medium` | 300 ms | paper arriving, drawers, page turns (= kit `--t-doc`) |
| `--m-large` | 420 ms | the Book opening, a moment card arriving, board slide-ins |
| `--m-sweep` | 550 ms | the one-shot specular sweep (approved title value; it never blocks input) |
| `--m-moment` | ≤ 600 ms total | any effect sequence. A click skips it, and the skipping click is swallowed |

**Never block input for more than 400 ms.** A document that is still arriving can
already be clicked.

### 2.2 Easings
| Token | Curve | Use |
|---|---|---|
| `--e-out` | `cubic-bezier(.2,.8,.2,1)` | hover, press, most UI (= kit `--ease-out`) |
| `--e-std` | `cubic-bezier(.4,0,.2,1)` | moving between two rest positions |
| `--e-enter` | `cubic-bezier(0,0,.2,1)` | paper arriving (decelerates) |
| `--e-exit` | `cubic-bezier(.4,0,1,1)` | paper leaving (accelerates). Exits run **25% shorter** than enters |
| `--e-settle` | `cubic-bezier(.34,1.32,.64,1)` | brass spring-back: about 3% overshoot, one rebound |
| `--e-impact` | `cubic-bezier(.55,0,1,.45)` | stamp slam, deed landing: accelerates into a hard stop |
| `--e-snap` | `steps(1,end)` after a 30 ms hold | tumbler switches (over-centre spring, no glide) |
| `--e-back` | `cubic-bezier(.3,1.45,.5,1)` | **playful moments only** (dice slip, Gazette). Never on money controls |

### 2.3 The press cycle for every brass control
| Phase | Trigger | Transform | Face / shadow | Time / ease | Sound |
|---|---|---|---|---|---|
| idle | — | `translateY(0)` | `--brass-face`, `--sh-btn` | — | — |
| hover | `pointerenter` | `translateY(-2px)` | `--brass-face-hi`, `--sh-btn-hi`, one sweep | 140 ms `--e-out`; sweep 550 ms once | silent (§3.3) |
| focus-visible | keyboard focus | `translateY(-2px)` | as hover **plus the ring** (§4.5) | ring 0 ms; lift 140 ms | `tick(.5)` at nav volume |
| pressed | `pointerdown` / keydown Space or Return | `translateY(2px)` | `--brass-face-dn`, `--sh-btn-dn`, inner hairline turns into a dark inset | **60 ms** `--e-out`, starting within 1 frame | the family's press sound (§3.4) |
| commit | `pointerup` inside / keyup | back to `translateY(-2px)` if still hovered, else 0 | back to hover face | 180 ms `--e-settle` | optional release sound (bell only if money moves) |
| cancel | `pointerup` outside / `pointercancel` / Esc while held | back to 0 | idle | 150 ms `--e-out` | none |
| refused | click on a disabled control | `translateX` shake ±5 px, 3 oscillations, decaying | — | 300 ms | `denied()` (dull, never harsh) |

- **No `scale()` on text-bearing plates.** Scaling blurs the engraving.
- Round knobs and keycaps may add `scale(.97)` on press.
- **Travel:** 4 px from hover to pressed (−2 → +2). This matches the approved plaques.

### 2.4 Anticipation, impact, follow-through
- **Anticipation** is at most 20% of the gesture.
  - A stamp lifts 5 px and grows to `scale(1.03)` over 70 ms before it slams.
  - The roll lever eases back 4° before it throws.
- **Impact.** The stamp slams in 90 ms on `--e-impact`. Then it **holds for 40 ms**
  (hitstop) and settles over 200 ms with a random tilt of −4° to +3° (kit `Kit.stamp`
  already randomises it).
  - Hitstop is used only for Tier-3 stamps (§5) and catastrophes.
- **Follow-through.** Paper lands, then its corner settles 60 ms later (rotate
  0.6° → 0), then its shadow softens over 120 ms.
- **Stagger.** Items in a group follow the first by **40 ms each**, with the whole
  stagger capped at **300 ms**.

### 2.5 Shake: shake the thing that was hit, never the screen for routine events
| Tier | When | Amplitude | Duration | Target |
|---|---|---|---|---|
| small | a refused click | ±5 px x | 300 ms | the control |
| medium | a payment of 25–50% of your cash | ±4 px x, ±2 px y | 300 ms | the invoice card |
| large | a payment over 50%, a downgrade, a margin call | ±8 px and ±1° | 500 ms | the card, **plus** ±2 px on the HUD layer only |

- This **replaces** GAME_UX §5's "120 ms screen shake": the shake moves to the invoice
  card.
- Always decay on an ease-out curve. Never shake while the player must read
  something.
- **Under reduced motion there is no shake at all.** Replace it with a 2-pulse red
  rim flash at 2 Hz.

### 2.6 Numbers that move
- **Odometers** (`Kit.odometer`) roll in **300–600 ms however big the change**.
  - Each wheel ticks as it turns, with ticks throttled to 25 per second.
  - A gain ends on a till bell, a loss on a counting flutter.
- **The floating delta** (`Kit.floatNum`) is at least 32 px, stays on screen for at
  least **1.5 s**, and is also written to the ledger.
- **Merge repeated income.** Payments that land within 250 ms of each other play
  **one** cash sound and one roll-up, with the summed delta.

### 2.7 Reduced motion (`prefers-reduced-motion: reduce`, or Settings → Motion: Calm)
| Normal | Reduced |
|---|---|
| lift, seat | kept, but at 1 px and 0 ms (a state change, not motion) |
| sweep, ready breathing, overshoot, parallax | removed. The ready state becomes a static 2 px `--brass-hi` rim |
| shake | removed. A 2-pulse red rim flash at 2 Hz or less |
| paper flying in or out | a cross-fade of 150 ms or less |
| stamp slam | the impression appears at full size over 80 ms |
| odometer | snaps to the new value, and the floating delta still shows |
| dice tumble | the dice appear showing their result, with the clack sound |
| camera glides | cuts |

**Sounds and numbers always stay.**

### 2.8 Flashing
Nothing flashes more than **3 times a second** (WCAG 2.3.1). Alarm pulses run at
2 Hz or less, and at most 2 pulses.

---

## 3. Sound language

### 3.1 Principles
1. **Sound mirrors material.** Each material has its own family:
   - brass rings and clunks
   - Bakelite snaps dry
   - paper whispers and riffles
   - rubber stamps thump
   - glass and bells ting
   - phosphor beeps softly
   - wood knocks
2. **Same action, same sound, everywhere.** Each sound gets anti-fatigue variation
   only: pitch ±4% and gain ±1.5 dB on every hit, plus 2–3 variants for frequent sounds.
3. **The sound plays on the same frame as the visual.** Press sounds fire on
   `pointerdown`. A gap of more than 25 ms breaks the link between the two.
4. **Direction carries emotion:**
   - rising or consonant = gain, open, accept
   - falling or inharmonic = loss, close, refuse
   - "locking into place" = satisfying
5. **Bells are reserved for money and turn changes.** If a bell rings, money moved
   or a turn changed.
6. **Never punish chance.** A bad roll or a failed tip loses its success layers. It
   does not gain a punishment sound.
7. **Audio starts on the first input** (kit.js already does this). Build buffers
   before they are needed.

### 3.2 Loudness hierarchy (relative to the stamp at 0 dB)
| Class | Level | Examples |
|---|---|---|
| hover | silent (or −36 dB on the main-menu plaques only) | pointer passing over brass |
| navigation | −18 dB | focus moving, tab change, detent tick |
| commit | −8 dB | a brass key, a toggle snap |
| decision | 0 dB | a stamp, a card filed |
| alert | +2 dB, 1–5 kHz content | an offer arriving, a margin call, your turn starting |
| catastrophe | +4 dB | bankruptcy, a big rent hit, a downgrade |

- The master bus peaks at about −18 dBFS through the kit compressor.
- There are separate sliders for **Music, Ambience, Effects and Alerts**.
- Alerts never drop below an audible floor unless they are explicitly muted.

### 3.3 Hover is silent
The main-menu plaques keep their approved soft click on hover and focus, because the
directory board is a navigation instrument. **Everywhere else hover is silent.**
Keyboard focus moving plays `tick(.5)`.

> Kit change request: `kit.js` currently plays `click(.6)` on `pointerenter` for
> `.ll-btn`. That should become silent for pointer hover and keep the tick for keyboard
> focus.

### 3.4 The sound map
Names in `code` already exist in `Kit.sfx`. Names in *italics* are new voices to add
(recipes in §3.5). Until a new voice lands, use the fallback named in brackets.

| Action | Material | Sound |
|---|---|---|
| Primary brass key press (BUY, PAY, ROLL plate) | brass | *chock* [`clunk`] |
| Money committed on release (BUY, PAY, a filled order) | glass and brass | `bell(.08)` 90 ms after the chock |
| Standard brass button press | brass | `clunk` |
| Secondary (japanned) button press | iron and brass | `click` |
| Small knob or square icon button | brass | `click` |
| Keyboard focus moves | — | `tick(.5)` |
| Tab or chapter change | leather and paper | `paper` + a 3 ms brass tick |
| Tumbler toggle on / off | Bakelite | *snap* [`lever`]. OFF is pitched 6% lower |
| House-rule lever throw | brass | `lever` |
| Segmented selector | brass | `click` |
| Slider or stepper detent | brass | `dial`; every 5th step is heavier |
| Slider release | brass | *seat* [`click`] |
| Typing in a field | typewriter | `tick` per key (Space duller, Backspace swept down) |
| Submitting a field | typewriter | `ding` + 6 ratchet ticks. Sparingly: names and room codes only |
| Picker turns one step | brass drum | `dial` |
| Picker chooses | dating press | `stamp` at 60% volume |
| Selecting a card, row or tile | paper | `paper` (short) |
| Selecting a ledger row | pencil | *pencil* [`tick`] |
| Tooltip opens | — | silent (show working: a −36 dB paper whisper) |
| Toast slip arrives | paper | `slide` at 50% |
| Document arrives at the bank wicket | wood and bell | `slide` + `bell(.05)` |
| Notice or offer arrives by tube | air and leather | *tube* [`whoosh` + `clunk`] |
| Reference document opens (Almanac, rules) | steel clip | *clip* [`click`] + `paper` |
| Document closes or files away | paper | `slide` reversed (falling) |
| Book opens | leather | `thud` at 30% + `paper` |
| Post drawer opens | wood | *drawer* [`slide`] |
| Stamp struck | rubber | `stamp` |
| Stamp hold starts | ink pad | *kiss* [none] |
| Stamp hold cancelled | — | `tick(.4)` |
| Dice | ivory, felt | `rattle` while held, `dice` on the throw |
| Doubles | glass | `bell(.1)` |
| Cash in | paper and coin | `paper` → `coins` → `bell(.06)` (kit `Kit.cash`) |
| Cash out | paper | `flutter` |
| Big hit | — | `thud` + `sting` |
| Refused click | — | `denied` |
| Click on empty wood | wood | *knock* [none]: a −24 dB desk knock, so even "nothing" answers |
| Your turn begins | bell | `bell(.12)` |
| An opponent acts | (anything) | the same voice through the **next-room filter** (§3.6) |
| Auction bid | brass paddle | `click` + the odometer tick |
| Auction going / gone | wood | `gavel` (one knock, then two) |
| Gazette | press | `press` |
| Player joins a seat | switchboard | *plug* [`click`] + lamp `tick` |
| End turn | register drawer | `lever` + `bell(.06)` |

### 3.5 Recipes for the new voices (Web Audio, synthesized)
| Voice | Recipe |
|---|---|
| **chock** | bandpassed noise at 2.5 kHz, Q 5, 8 ms; plus a sine at 140 Hz falling to 90 Hz over 40 ms; exponential decay |
| **snap** | bandpassed noise 1.8–4 kHz, 4 ms, with a sharp attack; 15 ms later a 6 kHz sine "tink" at −30 dB, 20 ms |
| **seat** | a sine at 300 Hz, 15 ms, plus lowpassed noise below 900 Hz, 10 ms |
| **pencil** | bandpassed noise 2–5 kHz, 40 ms, with a quick 4 kHz → 3 kHz pitch blip |
| **clip** | highpassed noise above 2.2 kHz, 6 ms, plus a 1.1 kHz sine at 20 ms |
| **tube** | noise through a bandpass that sweeps 300 → 2000 Hz over 350 ms, then a 150 Hz thunk over 60 ms, then two 3 kHz ticks 70 ms apart |
| **drawer** | lowpassed noise below 800 Hz, 200 ms, with friction amplitude wobble at 18 Hz, then a 120 Hz stop knock |
| **kiss** | lowpassed noise below 400 Hz, 25 ms, soft attack |
| **knock** | a 180 Hz triangle over 50 ms plus lowpassed noise below 600 Hz, 20 ms, at −24 dB |
| **plug** | a 1.6 kHz metallic tone, 15 ms, plus a 30 ms noise scrape, then a lamp relay tick at 3 kHz |

### 3.6 Opponent sounds: the next-room filter
In multiplayer and against AI, an opponent's action plays the **same** voice as yours,
changed in four ways:
- lowpassed at 1.5 kHz
- −9 dB
- 30 ms later
- with a short room reverb (40 ms, 15% wet)

This way you hear "they did X" apart from "I did X" without looking. Your own actions
are always dry and close.

### 3.7 Throttles
- No sound may repeat faster than every **35 ms** (kit `click` already does this).
- Detents are capped at 25 per second.
- Cash sounds are merged per 250 ms window.
- At most **3** sounds may start in the same 100 ms. Extra ones are dropped, the
  quietest first.

---

## 4. Shared construction

### 4.1 The brass ramp (extends kit tokens; add these to your page until the kit has them)
| Token | Hex | Use |
|---|---|---|
| `--brass-spec` | `#f6e7b4` | the specular band, the polished thumb-spot |
| `--brass-hi` | `#e8cd83` | the top rim, the bright ring |
| `--brass-face-c` | `#c9a24c` | flat face colour (for SVG fills) |
| `--brass` | `#b08d3c` | base |
| `--brass-lo` | `#7a5c22` | the lower rim, knurling |
| `--brass-dk` | `#3d2b0e` | the deepest shadow, screw slots |
| `--tarnish` | `#6e5a30` | recesses, disabled tint, bronze framing |
| `--verdigris` | `#5f7f6a` | only deep in corners and screw slots, at 10–20% opacity |
| `--plinth` | `#2a1c08` | the hard 3 px "plinth" shadow under raised brass |
| `--lacquer` | `#1d140a` | black fill inside engraved letters |
| `--lacquer-red` | `#8a2a1f` | red fill inside engraving, for danger only |

Use the kit gradients (`--brass-face`, `--brass-face-hi`, `--brass-face-dn`,
`--brass-rim`) unchanged. **Do not invent new brass gradients.**

### 4.2 Engraving (all lettering on brass)
- The letters are V-cut and filled with lacquer, with light from above. In CSS:
  ```css
  color: var(--engrave);                 /* #2a1c0a */
  text-shadow: 0 1px 0 rgba(255,238,185,.6), 0 -1px 0 rgba(60,40,10,.35);
  ```
- **Danger** controls use `--lacquer-red` as the letter fill. Only the fill changes:
  the face stays brass, never red.
- Engraved numerals use tabular figures. Where the face lacks them, give each digit a
  fixed-width box.

### 4.3 Wear: the cheapest strong cue that something is real
- **Thumb polish.** Add a soft brighter spot where hands press, on the most-used
  controls (ROLL / END TURN, the three doors, PAY, BUY):
  ```css
  background-image: radial-gradient(60% 70% at 42% 38%, rgba(255,246,214,.22), transparent 62%), var(--brass-face);
  ```
- **Rim tarnish** on every brass plate: `inset 0 0 18px rgba(61,43,14,.22)`.
- Never show scratches, dents or grime on controls. Wear means polish, not damage.

### 4.4 Fixings and ornament
- **Screws.**
  - Slotted, **9 px**, highlight crescent at the top-left: `radial-gradient(circle at 35% 30%, #f5e2a8, #8d6a26 70%)`.
  - The slot is a 1 px `#3d2b0e` line.
  - Plates in the top bar, the Book and the bank wicket are bank-grade fittings, so
    their slots are **all horizontal**.
  - Menu plaques and desk tools may have random slot angles. This is the approved
    title look.
- **Ornament: Art Deco and Amsterdam School on every control.**
  - corners chamfered at 45° in two steps
  - reeding at a 3 px pitch, 4% opacity, on the outer 12 px only
  - chevrons, low-relief sunbursts, wave and ship motifs for the harbour
  - **Art Nouveau** whiplash curves appear only on documents dated before 1914 and in
    Old Town, so age becomes readable.
- **Guilloche** goes on anything that carries money or authority: the cash plate,
  deeds, the bank wicket and the primary button's face.
  - It is a hypotrochoid SVG rosette with `R=1`, `r=0.27–0.33`, `d=0.6–0.9`, 0.5 px
    strokes and 2–3 phase-offset layers.
  - On brass it sits at **6% opacity**. On paper it sits at 10–14%, in carbon blue
    `#2a3f6b`, sepia `#6b4a2b` or money green `#2f6b3f`.
  - Keep it at **6% luminance variation or less inside any text box**.
- **Microtext** is a 5 px repeating `LIEN·EN·LEDGER·PORTHAVEN·` set along a
  `textPath` on deed and cheque borders. It is decoration only.

### 4.5 Focus rings
**There is one ring per surface.** The ring is **never the same as hover**: hover
lifts, and focus lifts *and* rings.

| Surface | Ring | CSS |
|---|---|---|
| On wood, dark or brass (HUD, desk, boards) | **brass ring:** a 3 px dark band, then a 3 px brass outline | `box-shadow: <existing>, 0 0 0 3px #12191c; outline: 3px solid var(--brass-hi); outline-offset: 3px;` |
| On paper (documents, cards, the Book, forms) | **ink ring:** a 3 px paper band, then a 3 px carbon-blue outline | `box-shadow: <existing>, 0 0 0 3px var(--paper); outline: 3px solid var(--blue); outline-offset: 3px;` |
| On phosphor (Terminal) | **amber ring** | `outline: 3px solid var(--amber); outline-offset: 2px;` |

- Use `:focus-visible` only, so a mouse click never shows the ring.
- The ring appears in 0 ms.
- The ring follows `border-radius`. Safari 16.4 and later draws outlines round.
- The ring is never clipped by `overflow:hidden`. Give focusable children 6 px of
  inner padding, or let the ring sit on a wrapper.
- A focused element is scrolled into view inside its frame. It is never hidden under
  the top plates (72 px) or the ribbon and doors (the bottom 132 px).
- **Optional document flourish:** registration-mark corners, four 3 px blue L-brackets
  14 px long, can **add to** the ink ring on deeds. They never replace it.
- This **replaces** the kit `--ring-paper` (2 + 2 px), which renders as 1.3 px at
  0.667×.

### 4.6 Bronze framing (static plates that look official but are not pressable)
- Rim: `linear-gradient(160deg,#8d7a4e,#6e5a30 40%,#3d2b0e)`.
- No specular band. Shadow: `inset 0 1px 2px rgba(0,0,0,.45), 0 1px 0 rgba(255,240,200,.08)`.
- Screws are matte: `radial-gradient(circle at 40% 35%,#9c8a62,#4a3a1a 70%)`.
- No lift and no cursor change.

Use it for:
- the date plate
- the prompt plate
- document frames
- the dice tray rim
- the static ribbon frame

### 4.7 Cursors
| Over | Cursor |
|---|---|
| brass | `pointer` |
| disabled brass | `not-allowed` |
| paper, wood | `default` |
| text fields | `text` |
| the map | `grab`, and `grabbing` while panning |
| a lot or a marker | `pointer` |
| a drag handle | `grab` |

Custom cursor images may be used, but only at **32 × 32 or smaller**, with a keyword
fallback.

---

## 5. Confirmation, undo and money safety

### 5.1 The policy: PENCIL, then INK
The ledger fiction does the work. Private, reversible actions are written in pencil.
They become ink the moment another player could observe them.

| Tier | What | How it commits | Undo |
|---|---|---|---|
| **1. Pencil** (private, reversible) | rearranging deeds, drafting an offer, planning builds, mortgaging or redeeming during your own desk phase, setting an order before you send it | instantly; drawn in the ledger in **graphite** `#5a5a58`, Reenie Beanie margin note | ⌘Z / ⇧⌘Z without limit until inked. A chit shows for 6 s: "Undo · Mortgaged Wharf Row · ⌘Z" |
| **2. Routine money** | buying a deed at list price, paying rent, a standard loan, a remote Bourse order up to 50% of your cash | **one press**, with a before → after preview in the control's tag. No dialog | while still pencil (solo); otherwise none |
| **3. Stamp** (irreversible or high-stakes) | accepting a trade, signing a contract, paying a judgment, selling an entire holding, a voluntary payment over 50% of cash, declaring bankruptcy, leaving or conceding a multiplayer table, the host removing a player | **hold to stamp**, 800 ms (§9.4) | none: the ink is permanent |

**When pencil becomes ink:** pencil is inked at the first event another player can
observe:
- rolling
- END TURN
- sending an offer
- an order executing
- the auction opening

In multiplayer, other seats see only inked state.

> Engine note: solo undo already exists (the engine is action-sourced). In multiplayer,
> pencil is held as local pending actions that the server confirms. If the server
> rejects one, the pencil line is **struck through with a one-line reason**. Money never
> silently reverts.

**Tier-3 actions should be rare:** about one per turn at most in normal play, or
players learn to click through them.

### 5.2 Never "Are you sure?"
- Buttons are a **verb plus an amount or object**: "PAY ƒ1,575 TO ASHGROVE" / "KEEP
  CASH".
- In a destructive choice, the **safe option has default focus**. Return triggers the
  destructive option only if it has focus.
- The destructive option uses red-lacquer engraving (§8.3). It never sits where the
  previous primary action was.

### 5.3 Making mistakes impossible
1. **Clamp, don't scold.**
   - Amount inputs clamp to `[0, max]`, and the maximum shows beside the field ("max
     ƒ1,240").
   - Never show an error after submit for something the field could have blocked.
2. **Amount entry = stepper + typed field + quick chips** (25% · 50% · All, or "Exact
   amount owed"). A slider never stands alone.
3. **Full figures in decisions.**
   - Decision documents always show ƒ1,575, never "1.6k".
   - Abbreviations such as ƒ12.4k appear only in HUD glances, with the full figure
     in the tag.
4. **The before → after strip** appears on every money document. It shows Cash, Net
   worth, Rating and Margin, each as "old → new ▲/▼".
   - A figure that crosses a threshold (a downgrade, a margin call) is flagged inline
     in red ink with a glyph *before* the stamp is armed.
5. **Soft warnings are inline, not modal.** An amount over 50% of cash, or more than
   3× your usual, adds one red line ("Leaves ƒ40 for rent next lap") and moves the
   action to Tier 3.
6. **Double-activation guard.** When the primary action changes meaning (ROLL →
   END TURN, or a moment's BUY appearing), it ignores pointer and key input for
   **350 ms** while the new label fades in. All action keys ignore `event.repeat`.
7. **Trades are protected against bait-and-switch.** Any edit by either side:
   - clears both signatures
   - highlights the changed lines for 2 s with a margin tick and a manila underlay
   - disables the ACCEPT stamp for 1.0 s (§11.2)

---

## 6. Keyboard, pointer and focus

### 6.1 Regions and roving focus
- The stage has **six regions**. Each is **one** Tab stop, and the arrow keys move
  inside it (roving `tabindex`):
  1. top plates
  2. rival and player chips
  3. the board (the ribbon; 40 tiles, one stop)
  4. the action and its prompt
  5. the doors
  6. the open document, if there is one
- **F6 / ⇧F6** cycles regions. Home and End jump to the first and last item.
- **The open document traps focus** until it is closed. When it closes, focus returns
  to the control that opened it.
- Safari skips buttons on Tab by default, so **every action must also be reachable by
  its shortcut or by arrow keys**.

### 6.2 The grammar
This updates GAME_UX §4.3.

| Key | Meaning | Rule |
|---|---|---|
| Space / Return | the **primary action**, *only* when focus is on the stage, the board or nothing | When a brass control has focus, Space or Return activates **that** control, and its ring shows this. `event.repeat` is ignored |
| Esc | close the top document; with nothing open, the pause menu | The browser may take Esc to leave fullscreen, so the pause menu is also on the visible ☰ knob and on ⌘. (next row) |
| ⌘. | pause menu (Mac); Ctrl+. elsewhere | — |
| Right-click | back / close the top document | Prevent the browser's context menu on the stage only |
| B / P / T | Book / Post / Bourse | Suspended while a text field has focus |
| [ / ] | previous / next item in Post | Replaces "Tab cycles the in-tray". Tab is never taken over |
| ← / → inside the Book | previous / next chapter | Within the tablist; wraps |
| ⌘Z / ⇧⌘Z | undo / redo pencil | Solo, and pencil in multiplayer |
| ? or holding ⌘ for 600 ms | the key-map card over the desk, grouped by region | — |
| M | mute | — |
| ⌥ (held) | show working on the hovered or focused number | Also a click toggle in the tag (§9.6) |

- **Never bind reserved keys:**
  - ⌘W ⌘Q ⌘T ⌘N ⌘L ⌘R ⌘H ⌘M
  - ⌘1–9
  - ⌘←/→
  - ⌘Space
  - ⌃ + arrows
  - ⌃⌘F
- In the Mac app, honour **⌘,** (Settings), ⌘W (close the top document) and ⌘Q.
- **Remapping.** Every single-letter shortcut can be remapped or turned off in
  Settings → Controls (WCAG 2.1.4).
- **Platform glyphs.** Show ⌘ ⌥ ⇧ ⌃ on Mac and Ctrl / Alt / Shift elsewhere.

### 6.3 Pointer
- **Drag** starts only after **5 px** of movement, so a trackpad click never becomes
  a drag.
  - While a drag is live, drop targets grow to `scale(1.04)` and show a brass hairline.
  - The snap radius is 24 px.
  - **Every drag has a click or keyboard alternative** (select, then press a brass
    action).
- **Pinch** on a Mac trackpad arrives as `wheel` with `ctrlKey`. Handle it as map zoom
  and call `preventDefault`, so the page never zooms.
- **Touch** has no hover, so the pressed state carries the full meaning on its own.
  Long-press opens the tag.

### 6.4 Shortcut discoverability (in layers)
1. Every brass plate with a shortcut shows its **printed keycap** (§8.14), at 16 px or
   more.
2. Its tooltip repeats the shortcut ("Mortgage · M").
3. `?` shows the full key map.
4. First-session hint chips fade out after the key has been used 3 times.

---

## 7. Accessibility floors

### 7.1 Hit targets (logical px)
| Control | Minimum |
|---|---|
| Any pressable thing | **36 × 36** (24 CSS px at 0.667×, the WCAG 2.5.8 AA line) |
| A standard brass control | **48 tall, 48 wide** |
| The primary action | **96 × 64**; the in-game one is 300 × 104 |
| Small glyph buttons (close ×, info ⓘ, sort arrows) | a **44 × 44** hit box even with a 20 px glyph |
| Gap between targets | 8 px minimum; 24 px between brass groups |

- The hit area may be larger than the drawing: use a transparent `::before` with an
  `inset` of −6 to −12 px. Hit areas must never overlap.

### 7.2 Text
| Role | Minimum |
|---|---|
| Body (Libre Caslon) | 20 px; 22 in documents |
| HUD figures and labels | **18** |
| Caps micro-labels (Special Elite, tracked, 3 words or fewer) | **16**: the floor on any control |
| IM Fell English and IM Fell English SC | **22** (they run small and rough) |
| VT323 | 22 |
| Timed or animated text (floating deltas, moment bands) | 32, on screen for at least 1.5 s |
| Pinyon Script, Reenie Beanie | decoration and margin notes only; never a number or an instruction |

- The kit's 14 px `.ll-k`, `.ll-kbd` and subtitles move up to 16.
- The kit's 11–13 px texts ("TAKEN", "LOCKED", "CHOSEN") move up to 16.

### 7.3 Contrast (measured on the palette)
| Rule | Detail |
|---|---|
| Informational text | 4.5:1 or better. Age comes from texture, never from washed-out ink |
| Banned for text | `--ink-faint` on paper (3.07:1). Use `--ink-soft` (6.05:1) |
| Text on manila | must be `--ink`, because `--ink-soft` on manila is 4.45:1 |
| Brass mounted on paper | needs a **2 px engrave rim** (`0 0 0 2px rgba(42,28,10,.85)`), because brass on paper is only 2.51:1 |
| Phosphor | `--phos-faint` is never used for data |
| Disabled labels | still 3:1 or better |

### 7.4 Colour-blind-safe state (never colour alone)
- **Money:** `+ƒ230 ▲` / `−ƒ320 ▼`. Use a true minus (U+2212). Ledgers also use
  parentheses: `(ƒ320)`.
- **Stamps differ by shape and word:**
  - PAID and APPROVED: a round seal with a double rim
  - DENIED and VOID: a rectangle with a diagonal strike bar
  - LIEN: a notched hexagon
  - GRANTED: an oval with a double rim
- **Terminal:** rising = ▲, falling = ▼. Amber means "attention", never "down".
- **Wards** each get a numeral plate (I–VIII) plus an **engraving hatch**:

  | Ward | Hatch |
  |---|---|
  | I | horizontal lines |
  | II | vertical lines |
  | III | 45° hatch |
  | IV | cross-hatch |
  | V | stipple |
  | VI | dot grid |
  | VII | wavy lines |
  | VIII | solid with an engraved border |

- **Players** each have an ink, a pattern (already in the kit `[data-ink]`), a monogram
  and a token silhouette.
- **Gauge danger zones** are a hatched red band plus a tick label ("MARGIN").

### 7.5 System preferences
| Preference | What changes |
|---|---|
| `prefers-reduced-motion` | §2.7 |
| `prefers-contrast: more` | no paper grain or guilloche behind text; full `--ink`; 4 px rings |
| `prefers-reduced-transparency` | onionskin becomes opaque `#f3eedf` |
| Settings → Print size | Standard / Large (+20%) / Largest (+40%), applied to **document bodies only** (they scroll inside their frames, so nothing reflows) |
| Settings → Ink set | Standard / Deuteranopia / Protanopia / Tritanopia. For example, it moves `--gain` toward `#2a5f8f` |
| Settings → Hold to stamp | On / Off. When Off, a stamp takes two presses: one press raises it, a second press within 5 s strikes it |

---

## 8. Component families: controls
Each family lists its **period model, anatomy, sizes, states, keyboard behaviour,
sound and dos and don'ts**. A state not listed uses the brass press cycle in §2.3.

### 8.1 Brass button: the primary plate (bank-counter plate, cash-register key action)
- **Period model.** An engraved brass counter plate, with the key travel of an NCR
  cash register. A primary action "raises a flag": its result appears as a
  register-flag figure (§9.7).
- **Anatomy, outside in:**
  1. the plinth shadow
  2. the rim (5 px, `--brass-rim`)
  3. the face (`--brass-face` + guilloche at 6% + reeding on the outer 12 px)
  4. an inner engraved hairline inset 5 px: `1px solid rgba(70,48,12,.38)`, with a
     `0 1px 0 rgba(255,240,190,.4)` highlight under it
  5. an optional icon (26 px SVG, engraved)
  6. the label
  7. an optional printed keycap

  The corner radius is **4 px**. The corners of large plates may be chamfered instead
  of rounded.
- **Height scale. Only these heights exist:**

  | Size | Height | Padding | Label | Use |
  |---|---|---|---|---|
  | `sm` | 48 | 0 20 | Fell SC 22 | inside documents, toolbars |
  | `md` | 58 | 0 30 | Fell SC 26 | the default |
  | `lg` | 72 | 0 44 | Fell SC 32 | moment-card actions, form submit |
  | `xl` | 104 | — | Fell SC 44 | the primary action only (§10.1) |

  The kit's 42 px `--sm` rises to 48 to meet the hit-target floor.
- **States:**

  | State | Spec |
  |---|---|
  | idle | `--brass-face`, `--sh-btn` |
  | hover | −2 px, `--brass-face-hi`, `--sh-btn-hi`, one sweep (`linear-gradient(90deg,transparent,rgba(255,250,225,.7),transparent)`, skewX −22°, 550 ms) |
  | focus-visible | as hover + brass ring (§4.5) |
  | pressed | +2 px, `--brass-face-dn`, `--sh-btn-dn`; the inner hairline darkens to `rgba(40,26,6,.6)` |
  | ready (the one focal point) | rim-only breathing: `0 0 28px 4px rgba(255,214,120,.38)` at its peak, 2.4 s ease-in-out, looping; stops on hover and focus. **Never on the face** |
  | busy / pending | stays seated (pressed look, no plinth). After 300 ms, three phosphor-amber dots pulse in the keycap slot (1.4 s cycle). After 1 s the label becomes the verb in progress ("Clearing…"). After 10 s a secondary "Cancel" appears. `aria-busy="true"` |
  | disabled | unpolished: `filter:saturate(.35) brightness(.82)` + a `rgba(110,90,48,.30)` overlay; no sweep, no lift, no plinth (`0 1px 0 #2a1c08`); engraving fill at 70%. Label contrast still 3:1 or better. A reason tag opens on hover or focus. Use `aria-disabled="true"`, **not** `disabled`, so it stays focusable and can explain itself |
  | refused | the small shake + `denied` + the reason tag |
  | success | a register flag (§9.7) or an ink stamp lands *on the document*, not on the button |

- **Keyboard.** Space or Return. The pressed state shows on keydown, and the action
  commits on keyup (Space) or keydown (Return), as native buttons do.
- **Sound.** *chock* on press. `bell(.08)` on release if money moved.
- **Do:**
  - one primary per screen
  - icon on the left, label, then keycap on the right
- **Don't:**
  - two primaries side by side (make the second one secondary)
  - Unicode glyphs as icons (⚄ ↻ fall back to system fonts), so draw SVG
  - ellipsis in a label (the label must fit; shorten the words)

### 8.2 Secondary button (japanned plate with brass inlay)
- **Period model.** A black-japanned iron plate with an engraved brass border inlay,
  as on the fascia of a Brunsviga calculator.
- **Anatomy:**
  - face `linear-gradient(180deg,#1c140e,#2a1e15)` with lacquer crackle (noise at 3%)
  - a 2 px brass inlay border (`--brass-face` as `border-box`)
  - label in `--brass-hi`, Special Elite 18 px caps (or Fell SC 22), shadow
    `0 -1px 0 #000`, so it reads as an inlay
  - the same heights as §8.1
- **States:**
  - hover: −2 px; the inlay brightens to `--brass-face-hi`; the label goes `#fbe9b0` with a glow of `0 0 10px rgba(232,205,131,.12)`
  - pressed: +2 px; `inset 0 2px 5px rgba(0,0,0,.7)`
  - focus: brass ring
  - disabled: inlay `--tarnish`, label at 55%
- **On paper.** A secondary on a paper document keeps the japanned face and adds the
  2 px engrave rim (§7.3), so it holds its 3:1 boundary.
- **Sound:** `click`. No bell, ever.
- **Use for:** the alternative in a pair (AUCTION beside BUY; "Raise funds" beside
  PAY), Cancel, Back.

### 8.3 Danger variant
- **Primary or secondary construction**, with these changes:
  - the **engraving filled with `--lacquer-red`**
  - the inner hairline `rgba(163,39,31,.55)`
  - a small engraved ⚠ chevron mark on the left
- The face never turns red. In the period, red fill marked fire alarms and emergency
  stops.
- A danger action that is Tier 3 is a **stamp** (§9.4), not a button.

### 8.4 Knob and square icon buttons (menu ☰, close ×, mute, zoom)
- **Period model.** A turned brass knob (round) or a small square instrument key.
- **Sizes:**
  - a 52 px round knob with a 44 px or larger hit area
  - square keys 52 × 52
  - zoom keys 48 × 48 stacked with a 4 px gap
- **Anatomy:**
  - a knurled edge: `repeating-conic-gradient(#7a5c22 0 4deg,#c9a24c 4deg 8deg)` masked to a 4 px ring
  - a domed face `radial-gradient(circle at 38% 32%,#fae7a8,#c9a24c 55%,#7a5c22)`
  - an **SVG engraved glyph** (2.5 px stroke, `--engrave`) centred optically, never with
    margin hacks
- **States:** as §2.3, plus `scale(.97)` on press.
- **Toggle knobs** (mute) carry `aria-pressed`. When pressed, the knob rotates 90° and
  shows the alternate glyph.
- **The zoom group** shows the zoom level in a small paper window under it ("1:1").
  "Whole board" never appears or vanishes: it is always there, disabled at the default
  zoom.
- **Close (×)** appears on **every** document, card and drawer, top-right, inset 16 px.

### 8.5 Menu plaques (directory board) — APPROVED, reference only
These are the plaques in `title.html`. Keep them exactly as they are. Two small
corrections:
- the subtitles go from 14 px at opacity .78 to **16 px at opacity .9**
- in the new order, **Play with Friends** is the second plaque, after Continue (or
  first when there is no save)

Other boards (the pause menu, the lobby actions) reuse this construction at 64 px tall.

### 8.6 Tabs (ledger thumb-index with brass edge guards)
- **Period model.** The leather tabs of a bank ledger, with a metal guard on each
  edge. The **brass U-guard is the pressable signal**.
- **Anatomy (Book chapters, along the top edge of the Book):**
  - a leather body, `--leather` when inactive and `--leather-2` when active, with gilt
    tooling lines at 50%
  - a roman-numeral boss
  - the chapter name stamped in gilt (Fell SC 22)
  - a 3 px brass U-guard on the outer edge
  - a thumb-wear patch `#6b3424`
  - size: 64 tall, 180 wide or more
- **States:**

  | State | Spec |
  |---|---|
  | inactive | 4 px lower, shaded by the page above (`inset 0 -6px 8px rgba(0,0,0,.35)`) |
  | hover | rises 3 px; guard brightens |
  | pressed | seats 1 px |
  | **selected** | comes forward (z +1), joins the page seamlessly, leather lightens, gilt brightens. It differs from hover in **depth and joining**, not only colour |
  | focus | brass ring around the tab |
  | unread | a 10 px red seal in the corner (`.ll-unread--dot`) |
  | ~~locked~~ | **removed** (§0) |

- **Keyboard.**
  - `role="tablist"` on the container, `role="tab"` plus `aria-controls` on each tab.
  - ←/→ move **and** select (automatic activation, because pages are cheap). Home and
    End jump to the ends.
- **Sound:** `paper` plus a 3 ms brass tick.
- **Vertical variant** (the Almanac, and Book detail pages): paper tabs with a coloured
  spine. The selected tab slides out 10 px. ↑/↓.
- **Progress tabs** (Charter I · II · III):
  - a future step is drawn as an *unwritten form*, a blank paper tab with a dotted
    outline, not a broken one
  - a done step shows a red pencil ✓
  - an earlier step can be clicked to go back

### 8.7 Toggles: the house-rule lever and the tumbler switch
**A. The house-rule lever** (Charter III, Settings → gameplay)
- **Model.** A switchboard key on a walnut plate: a brass bat lever that throws 180°.
- **The problem with the current lever:** OFF and ON look alike at a glance. Fix it:
  - an **enamel window** under the lever reads **ON** (white on green `#2e6b3e`) or
    **OFF** (white on black `#1a1816`)
  - the label of the active side is engraved bright, the other side is dimmed to 50%
  - the arm points at the active label
- **Motion.** The throw takes 220 ms on `--e-settle`, with a 4° anticipation.
- **Sound:** `lever`.

**B. The tumbler switch** (Settings: binary display and audio options)
- **Model.** A Crabtree-style tumbler: a round, chamfered **Bakelite** rose with a
  **brass dolly**.
  - Walnut Bakelite: base `#3b2416`, mottle `#5a3620` at 15%, rim highlight `#8a5a36`,
    one sharp glossy streak `rgba(255,255,255,.35)`.
  - Black Bakelite: `#141110`.
- **Anatomy:**
  - a 56 px rose
  - a 10 × 26 brass dolly with a polished ball tip
  - two clocked screws at 12 and 6 o'clock
  - an enamel ON / OFF window beside it
  - the label to the left
- **Motion.** Hold 30 ms, then jump in 40 ms with a 1° overshoot. **No glide.**
- **Sound:** *snap*; OFF is pitched 6% lower.
- **Both A and B:**
  - `role="switch"` + `aria-checked`, toggled by Space or Return
  - the whole row (label included) is the hit area
  - disabled: the dolly or arm goes `--tarnish`, with a preset reason line in 16 px
    ("Locked by the Clean City preset")

### 8.8 Segmented selector (one of 2–5)
- **Model.** A row of brass register keys in a sunken japanned well. The selected key
  stays **latched down**.
- **Anatomy:**
  - well `#141110` with `inset 0 2px 4px #000`
  - keys 52 tall (raised from 46), Special Elite 18 caps
  - 2 px gaps
- **States:**
  - unselected: raised brass (pressable)
  - selected: latched (`--brass-face-dn`, a dark inset, the label engraved bright, a 3 px red index line under it)
  - hover: lifts 1 px
  - disabled segment: tarnish + reason tag
- **Unselected is never desaturated.** Desaturated means disabled.
- **Keyboard:** `role="radiogroup"`, arrows move and select.
- **Sound:** `click`.

### 8.9 Slider and fader (calculating-machine setting lever)
- **Model.** The setting levers of a Brunsviga or Odhner pinwheel calculator, moving
  in slots.
- **Anatomy:**
  - **Track:** a slot cut into japanned plate, `inset 0 2px 3px #000`.
  - **Fill:** a red-to-gold fill (`--v`) under the slot lip.
  - **Scale strip:** a brass strip with engraved numerals, Special Elite 16.
  - **Thumb:** a 30 × 48 brass cap with knurling (1 px diagonal hatch at ±45° in
    `--brass-lo`) and a **red index line** `#a3271f`.
  - **Readout:** a phosphor amber VT323 window, 24 px.
- **Behaviour:**
  - Values snap to detents. Money values snap to ƒ10 / ƒ50 / ƒ100. Volume is
    continuous, with a tick every 10.
  - Vertical faders (audio console) use the title.html custom fader. It is the
    reference.
- **States:** hover (the thumb brightens), dragging (the thumb is seated, with a
  shadow of 1 px), focus (brass ring on the thumb), disabled (tarnish).
- **Keyboard:** ←/→ ±1 step, ⇧ ±10, Home / End, PageUp / PageDown ±10%.
  `role="slider"` with `aria-valuetext` ("ƒ450").
- **Sound:** `dial` per detent (heavier every 5th), *seat* on release, capped at
  25 per second.
- **Don't:**
  - use a slider alone for money (pair it with §8.10)
  - rely on native `input[type=range]` styling in the Mac app without testing WebKit

### 8.10 Stepper and number entry (cash-register key rows)
- **Model.** Cash-register amount keys: glass-top, nickel-ringed keys like a period
  typewriter's.
- **Anatomy:**
  - **Readout:** a paper window in a brass bezel, figures in Libre Caslon 28 tabular,
    ƒ prefix, right-aligned. It can be typed into.
  - **Keys:** on either side, **−** and **+** keys, 48 × 48, built as nickel ring
    `#d9d9d2 → #9c9c94 → #5a5a55` around a glass dome (a white ellipse at 35% opacity,
    top-left) over a white card legend.
  - **Quick chips** below, small brass `sm` buttons: `25%` `50%` `All`, or `Owed ƒ1,575`.
  - **Limit line:** "max ƒ1,240", Special Elite 16, ink-soft.
- **Behaviour:**
  - Holding a key auto-repeats after 400 ms at 8 per second, accelerating to 20.
  - Values clamp at the limits. Reaching a limit plays `denied` softly, and the limit
    line flashes ink once.
- **Keyboard:**
  - ↑/↓ ±ƒ10
  - ⇧ ±ƒ100
  - ⌥ ±ƒ1
  - Home = 0
  - End = max
  - Return = commit
  - Esc = revert
- **Sound:** `dial` per step, `click` on a chip.
- This replaces every native `<input type=number>` spinner.

### 8.11 Text field (a form blank on the platen, in a brass card-holder)
- **Model.** A printed bureau form wound into a typewriter.
- **Anatomy:**
  - **Field:** paper `#f3eedf`, framed by a 3 px brass card-holder frame (the
    pressable signal).
  - **Label:** a printed small-caps label above, Libre Caslon 16 caps, `--sepia`.
  - **Rule:** a dotted fill-in rule, `rgba(107,74,43,.45)`.
  - **Typed text:** Special Elite 24 in `--ink` (names: 36 in `--blue`, as approved),
    with per-glyph opacity jitter between .85 and 1 and a 0.3 px baseline jitter.
- **States:**

  | State | Spec |
  |---|---|
  | idle | frame `--brass` |
  | hover | frame brightens to `--brass-hi` |
  | focus | frame bright; a typewriter alignment scale (brass ticks every 8 px) appears under the line; the caret is a **red underscore** `#a3271f` blinking at 1.1 s |
  | filled | as idle with the text |
  | invalid | a red pencil underline (Reenie Beanie note, 20 px) + a 3 px × 2 shake over 180 ms + `aria-invalid` + the message linked by `aria-describedby` |
  | disabled | paper `--paper-2`, frame `--tarnish`, text `--ink-soft` |

- **Hint text** uses `--ink-soft`. Never `--ink-faint`.
- **Sound:** `tick` per key, a duller tick on Space, a swept tick on Backspace, and
  `ding` on submitting a name or a room code only.
- **The room code** is **six separate cells** (64 × 80, VT323 44 or Special Elite
  40):
  - it accepts a pasted code
  - it auto-advances, and Backspace steps back
  - it shows a connecting state (§9.11)
- **The host code display** has a brass **COPY** key. After copying, a pencil "✓
  copied" shows for 2 s.

### 8.12 Picker / dropdown (rotary selector with a drum window)
- **Model.** A Bakelite pointer knob, with a cash register's number drum turning
  behind glass.
- **Closed:**
  - a japanned plate holding a 48 px tall window
  - a brass bezel around a paper drum showing the current value (Libre Caslon 20)
  - a diagonal glass reflection at 12%
  - to the right, a 40 px knurled brass knob with a 16-flute skirt
    (`repeating-conic-gradient`)
  - the whole plate is the hit area
- **Open:**
  - the options drop as a stack of **Edmondson ticket cards** in a brass rack, at a
    2.25:1 ratio and 48 px tall
  - hover pulls a card out 6 px
  - the selected card has a punched hole and a red ✓
  - at most 7 cards show; longer lists scroll inside the rack
- **Keyboard:**
  - ↑/↓ turn the drum one step **without opening**
  - Space or Return opens the rack
  - typing a letter jumps to the first match
  - Esc closes and reverts
  - pattern: `role="combobox"` + `listbox`
- **Sound:** `dial` per step, a paper flutter on wrap-around, and a 60% `stamp`
  (the dating press) on choosing.
- **This replaces every native `<select>`.** Never let the OS popup appear.

### 8.13 Terminal keys (brass keycaps with phosphor legends)
- **The materials-rule resolution.** Phosphor is data, so a pressable Terminal key is a
  **brass-ringed keycap** whose glass top shows a phosphor legend.
- **Anatomy:**
  - 48 tall or more
  - a ring in `--brass-rim`
  - glass `#0b160d`
  - a VT323 22 legend in `--amber`
- **States:**
  - hover: the legend glows (`0 0 6px rgba(255,179,71,.6)`)
  - pressed: seats 2 px and the legend inverts
  - focus: amber ring
  - `aria-pressed` (F-keys): the legend is lit solid
- **The command line** (`#cmd`) has a visible focus state: an amber block caret and a
  1 px amber underline. It never has `outline:none` with nothing in its place.

### 8.14 Printed keycaps (shortcut legends, not pressable)
- **Look:**
  - an ivory chip `#efe6cf` with a 1 px engrave outline `rgba(42,28,10,.6)`
  - radius 3
  - Special Elite **16** caps, tracking .1em
  - flat, with no shadow and no hover
  - minimum 26 × 26
- On a brass plate, the chip is **inset** (`inset 0 1px 2px rgba(0,0,0,.3)`), like a
  card legend under glass.
- One style everywhere. It replaces the title's brass `#hints kbd`, the in-game dark
  `.kbd` and the kit's outlined `.ll-k`.

### 8.15 Checkbox and radio (ballot boxes on paper)
- **Model.** A ballot or form box ticked in carbon-blue pen.
- **Anatomy:**
  - a 28 px box with a 2 px ink rule
  - the mark is a hand-drawn blue ✕ (checkbox) or a filled blue dot (radio)
  - the label is Libre Caslon 20
  - **the row is the hit area**, 48 tall or more
- **States:**
  - hover: manila underlay at 20%
  - pressed: the box insets 1 px
  - checked: the mark draws itself in over 120 ms as a stroke-dashoffset
  - focus: ink ring on the row
  - disabled: struck through in pencil + a reason
- **Keyboard:** Space toggles. Radio groups rove with the arrow keys.
- **Sound:** `tick(1.4)`.
- **They sit on paper, so they are selection.** The commitment happens later, with a
  brass or stamp control.

---

## 9. Component families: paper, ink and information

### 9.1 Plates in the HUD
| Plate | Pressable? | Construction |
|---|---|---|
| **You plate** (name, ink, cash odometer, rating) | yes: opens Book → Money | **polished brass rim** 8 px radius + paper face + 4 screws (horizontal slots). States: hover (−2 px), pressed (+1 px, rim `--brass-face-dn`), focus ring. It carries a tiny brass arrow plate at its right edge so it reads as pressable |
| **Date plate** (date, round, barometer) | no | **bronze framing** (§4.6). The barometer has a tag. Wording: "Round 2 of the quarter", never "Turn 2/4" (reads as a game limit) |
| **Prompt plate** | no | bronze framing, Fell 24 sentence case |
| **Player chips** | yes: opens the dossier and "Propose a deal" | §11.1 |

- **Cash flashes:**
  - money in: `--gain` underline with ▲
  - money out: `--owe` underline with ▼, 1.2 s, then fades
  - the odometer rolls (§2.6)

### 9.2 Doors (Book, Post, Bourse)
- **Model.** Tall brass office-door push plates with an engraved pictogram.
- **Anatomy:**
  - 136 × 92 (raised from 120 × 84)
  - SVG pictogram 36 px above the label
  - label Fell SC 24
  - printed keycap (§8.14) bottom-right
  - thumb polish (§4.3)
  - 4 screws
- **The three doors are identical in size and construction.**
  - **Book** (B): no extra marks.
  - **Post** (P): a red enamel unread seal, top-right.
    - The seal **pops once** when its count rises: `scale(1.35) → 1` over 220 ms on `--e-back`.
    - The seal never loops.
    - Post takes the ready glow (L2) only when a decision in it blocks play.
  - **Bourse** (T): a small live **phosphor tape window** inside the door (28 px tall,
    VT323 22, scrolling 24 px/s, showing your holdings first). It is information, set
    into the brass.
    - When your token is on the Bourse square, an enamel **FLOOR** badge (green
      `#2e6b3e`, white caps) appears on the door.
    - The door's tag then says "On the floor: no commission, no spread".
    - **The Bourse door is never dimmed.**
- **Placement.** Keep Book bottom-left. Put **the Bourse at bottom centre**, beside the
  primary action and above the ribbon. Put Post bottom-right.
  - This makes "you can trade from anywhere" literal.
  - The HUD owner confirms the exact coordinates against `ingame.html`. Doors keep a
    24 px gutter from the action.
- **States:** the brass press cycle (§2.3).
- **Sound:** `clunk`, then the opening sound of whatever the door opens.

### 9.3 Cards and selectable paper (deeds, letters, tickets)
- **Model.** Edmondson pasteboard tickets for small cards; engraved share certificates
  and deeds for large ones.
- **Anatomy:**
  - **Card:** `#fbf6e6`, with the edge darkening to `#cdbb92` over 3 px, 2 px rounded
    corners and grain (feTurbulence at 4%).
  - **Header band:** in the ward ink, plus the ward numeral and hatch (§7.4).
  - **Border:** a guilloche frame with a microtext rule.
  - **Serial:** red Special Elite 16 serial, top-right.
  - **Price tier tint** under the price, after the colour-coded tram tickets:

    | Tier | Tint |
    |---|---|
    | 1 | buff `#e8d6a8` |
    | 2 | pale green `#b9cfa8` |
    | 3 | salmon `#e6b7a9` |
    | 4 | lilac `#c9bcd8` |
    | 5 | grey-blue `#b4c2cc` |

- **States** (paper, so these are select and inspect):

  | State | Spec |
  |---|---|
  | idle | `--sh-card` |
  | hover | lifts 4 px, rotates up to 0.4°, `--sh-lift`, 140 ms. No sweep: sweeps are for brass |
  | pressed | seats to 1 px lift |
  | selected | 6 px lift + a 3 px ink-ring underlay + a red pencil ✓ in the margin; `aria-pressed` or `aria-selected` |
  | owned | the owner's ink stamp at −4° to +6°, ink 70–95% with a patchy feTurbulence mask and a faint 1 px rubber halo |
  | mortgaged | a red diagonal band "MORTGAGED" + the paper desaturated 30% |
  | muted / unavailable | 60% opacity + a pencil reason |
  | focus | ink ring |

- **Sound:** a short `paper` on select, `slide` on moving.

### 9.4 Stamps and stamp-to-confirm (decisions)
- **Model.** A rubber stamp on a **brass handle**. You press and hold to ink it; it
  strikes when full. This is the decision instrument for every **Tier-3** action
  (§5.1).
- **Anatomy:**
  - **Handle:** a brass ferrule and knob (pressable), 72 × 72 or more, with a hit area
    covering the whole stamp.
  - **Face:** shows the impression-to-be (APPROVED, PAID, SIGNED, ACCEPTED, VOID…) in
    outline.
  - **Label:** under it, the verb and amount in Special Elite 18: "HOLD TO PAY ƒ1,575".
  - **Target:** a dotted target box on the document.
- **States:**

  | State | Spec |
  |---|---|
  | idle | the handle is raised brass; the face is an ink outline at 40% |
  | hover | the handle lifts 2 px; the target box brightens |
  | holding (0 → 800 ms) | *kiss* sound; the stamp lifts 5 px (anticipation, 70 ms), then **ink fills the face from the bottom**, linear over 800 ms; a 2 px progress arc runs round the handle; `aria-valuenow` updates |
  | released early | the ink drains over 200 ms, the stamp settles over 150 ms, `tick(.4)`. Nothing happens |
  | strike | slam 90 ms on `--e-impact` → hitstop 40 ms → `stamp` sound → the impression stays on the document (permanence) → the handle returns over 200 ms |
  | disabled (an edit is still being cleared, or the conditions are unmet) | handle tarnish, face empty, reason tag ("Changes just made: wait") |

- **Impression shapes** follow §7.4.
- **Impression colours:**

  | Colour | Hex | Stamps |
  |---|---|---|
  | green | `#2f6b3f` | PAID, APPROVED, ACCEPTED |
  | red | `#a3271f` | GRANTED (approved title look), LIEN, DENIED |
  | carbon blue | `#2a3f6b` | SIGNED, FILED |
  | violet aniline | `#5a3f7a` | official notices (Council, Court) |
  | black | — | VOID |

- **Keyboard.** Focus the stamp and hold Space or Return for 800 ms. With Settings →
  Hold to stamp: Off, it takes two presses within 5 s.
- **Pairs.** ACCEPT (stamp) and DECLINE (a secondary button that strikes a VOID mark)
  are never mirror-symmetric twins. The safe one has default focus.
- **Moment stamps for Tier 2** (BUY, PAY) are **one press**. The brass button commits,
  then the impression lands on the card (as built in `ingame.html`), with no hold.
- **Don't:**
  - use hold-to-stamp for routine actions
  - make the hold longer than 800 ms (XAG 107)

### 9.5 Moment cards (deed, invoice, rescue, auction, Gazette card)
- **Model.** A document delivered to the counter (§9.9 b).
- **Anatomy, top to bottom:**
  1. file number (red, top-right)
  2. the **verdict sentence**, Fell 28, which comes first ("You owe ƒ1,575 rent to
     Baron Ashgrove.")
  3. 3–5 key lines
  4. the before → after strip (§5.3)
  5. the action row: primary `lg` + secondary `lg`, with a 24 px gap
- **Width:** 560 wide, height as needed up to 760; the contents scroll inside.
- **Motion:**
  - arrive from the right: 420 ms on `--e-enter`, the corner settling 60 ms later
  - leave: 320 ms on `--e-exit`, toward where it is filed (the Book or Post)
- **Rules:**
  - The relevant lot is spotlit behind the card. The HUD goes quiet (opacity .55),
    except the You plate.
  - The card's primary action is the **one focal point**, so the bottom-right primary
    action is hidden while a moment is open.
  - The card always has a close (×) **unless** the decision is mandatory. For a
    mandatory decision, the × is replaced by a printed line "This must be settled to
    continue", so the player never hunts for an exit.
- **Rescue sheet:**
  - the 3 best ways out as ranked ledger rows (§9.8), each with its consequence in
    plain words and a brass arrow plate
  - then "More options…"
  - the PAY button stays disabled with "Short ƒ449" until the shortfall is covered

### 9.6 Tooltips and show working (one system: the manila tag)
- **Model.** A manila parcel tag with a brass eyelet on a waxed string.
- **Anatomy:**
  - manila `#dcc590` with 45° clipped corners
  - an 8 px brass eyelet on the trigger side
  - a 1 px string `#8a7650` curving to the trigger
  - title in Fell 22, body Special Elite 17 in `--ink`
  - 280–420 wide
  - shadow `0 3px 6px rgba(0,0,0,.35)`
- **Timing:**

  | Event | Time |
  |---|---|
  | open after a dwell | **300 ms** |
  | keyboard focus | 0 ms |
  | warm window: next tag after one closes | **instant** for 400 ms |
  | stays after the pointer leaves | 400 ms grace (and stays while the pointer is on the tag) |
  | closes | 0 ms after the grace |
  | Esc | closes without moving focus |
  | enter animation | fade 120 ms + swing −3° → 0 over 160 ms; warm tags have no animation |

- **Placement.** Prefer above the trigger. The tag never covers its own trigger or the
  primary action.
- **Content order:**
  1. what it is
  2. its value
  3. the before → after (if it is an action)
  4. its shortcut
  5. its disabled reason (if any)
- **Show working:**
  - Hold ⌥, or click the "workings" toggle in the tag, to unfold an **onionskin**
    section: `#f3eedf` at 92%, carbon-blue figures, a figure column with dot leaders,
    and a double rule under the total.
  - Terms in the working can open their own tag, **two levels deep at most**, with a
    12 px grace margin so the chain does not collapse.
  - Under `prefers-reduced-transparency`, the onionskin is opaque.
- **Nothing essential lives only in a tag.** The summary is always visible.
- **Sound:** silent; the show-working unfold plays a −36 dB paper whisper.
- **Retire:** the onionskin `.tag` with an arrow in `ingame.html`, the `.maptag`,
  `.htag` and `[data-w]::after` in `desk-ux.html`. Use the kit `.ll-tag`.

### 9.7 Badges, seals and register flags
- **Enamel badges** (permanent status: ward, rank, FLOOR, READY, CHAIR):
  - a flat glassy field (Paris blue `#23408e` / green `#2e6b3e` / black `#1a1816`)
    with white caps `#f4f1e8`, Special Elite 16
  - a 25% white top-40% highlight and a domed edge
  - silent
- **Ink roundels** (events: NEW, OVERDUE, PAID):
  - a double-ring circle with text on a circular path
  - they land with `scale(1.15) → 1` and opacity `.6 → .9` over 120 ms
- **Unread seal:** the kit's `.ll-unread`. It pops once; it never loops.
- **Credit rating:** **one design**, the kit's `.ll-rating` enamel seal per grade.
  - Downgrade: a red rating stamp slams onto the You plate, `A → BBB` floats up, and
    the `thud` and `sting` play.
  - Its tag gives the grade, what the grade allows, and the next threshold.
- **Register flags** (the result of a primary action):
  - a white flag `#f4f1e8` in a brass frame pops up 24 px from the You plate's cash
    window, showing the amount in red (out) or black (in)
  - it holds 1.2 s, then drops
  - this is the NCR pop-up flag

### 9.8 Ledger rows and tables
- **Model.** A bank ledger page: feint blue rules `#a9bdd6`, a red money-column rule
  `#c0504a`, and double red rules under totals.
- **Anatomy:**
  - rows **44 tall** (36 minimum), with a hairline every row and a heavier rule every
    5 rows (no zebra stripes)
  - date column in Special Elite 16
  - description in Libre Caslon 20
  - amounts right-aligned in tabular figures with sign and glyph
  - a sticky header inside the scrolling frame
- **States:**

  | State | Spec |
  |---|---|
  | hover | a **brass line-finder ruler** (bevelled edges, 1 mm ticks) slides under the row along the left margin, 140 ms `--e-out` |
  | selected | a red pencil ✓ (Reenie Beanie) + a manila underlay at 25% |
  | focus | ink ring on the row |
  | changed since your last turn | a pencil tick in the margin + a 1.5 s ink bloom (a static tick under reduced motion) |
  | struck (rejected pencil, unavailable option) | a graphite strike-through + a one-line reason |

- **Pressable rows** end with a **brass arrow plate** (32 × 32 drawn, 44 hit), which is
  the action. The row itself only selects.
- **Keyboard:** ↑/↓ move, Return activates the arrow plate, Space selects.
- **Sound:** a −34 dB friction for the ruler, *pencil* on select.
- **Never truncate a number.** Truncate labels, with the full text in the tag. At most
  7 visible columns.

### 9.9 Documents, modals and their arrivals
**(a) By pneumatic tube:** notices and offers into Post.
- A leather-and-brass capsule (leather `#4a2117`, brass end caps, felt band `#6a5a48`)
  drops into the receiver **at the Post door**, not in the middle of the screen.
- The Post seal pops.
- The letter waits in Post. It never interrupts unless it is a blocking decision.
- Sound: *tube*.

**(b) At the bank wicket:** confirmations, moments, payments.
- The document slides up through a Deco brass counter grille (vertical bars, a
  sunburst fan) over 420 ms.
- Sound: `slide` + `bell(.05)`.

**(c) On a bulldog clip:** reference (the Almanac, rules, Settings).
- A paper sheet on a brass clip, rotated −0.3° (the approved title panel).
- Sound: *clip*.

**Rules shared by all documents:**
- The world behind dims (`.ll-dim`, `rgba(10,7,4,.55)` at its peak).
- Every document has a red file number and a visible **close ×** (§8.4).
- **Esc and right-click close.** The document slides away toward where it is filed,
  over 320 ms. It never just fades (except under reduced motion).
- Focus is trapped while it is open and returned when it closes. Use `role="dialog"`
  + `aria-modal="true"` + `aria-labelledby`.
- One document at a time. Opening a second one files the first.

**The Book:**
- Opens in 420 ms: it rises 24 px and the cover settles.
- Chapters change with a **page turn**: the page curls over 300 ms on `--e-std`
  (`rotateY` with a shadow sweep). Under reduced motion it cross-fades.
- Summary pages come first. Every chapter is open.
- Detail pages are reached from `.ll-index` rows with dot leaders. The current page is
  marked with a red dot; visited pages are ink-soft.

**The Post drawer:**
- **Opens like a drawer:** it slides out from below over 300 ms on `--e-enter`, with
  the *drawer* sound and a brass pull.
- Letters are envelope rows (wax seal, sender, one-line subject, NEW roundel).
- Pressing a row opens the letter. Each row's arrow plate offers **Archive** or
  **Reply**.
- [ and ] step through the letters.

**The pause menu:** a small plaque board (§8.5 at 64 px) with Resume, Save, Settings,
the Almanac, **Leave the table** (Tier-3 stamp in multiplayer) and Main menu (Tier 2
in solo, because it autosaves).

### 9.10 Empty states (everyone starts with nothing)
- **Every list and chapter has a designed empty state:**
  - a small engraved vignette (80–120 px, line art at 40%)
  - one sentence saying what is missing and why
  - **one** suggestion, as a brass `sm` button or a paper link
- Examples:
  - Estate: "You own no deeds yet. Land on an unowned lot to buy one."
  - Market: "No shares yet. You can trade from anywhere: commission is 1%, or ƒ0 on the
    Bourse floor." with a button "Open the Bourse · T"
- Empty states are **calm**. They never glow and never pulse.

### 9.11 Loading, progress, waiting
| Elapsed | Show |
|---|---|
| under 300 ms | nothing |
| 300 ms – 1 s | the control seated + three amber dots |
| 1 s – 10 s | words: "Ringing the exchange…" / "Setting type…" with a brass progress bar (a reeded brass fill in a japanned slot) if progress is known |
| over 10 s | a **Cancel** secondary + the reason if one is known |

- The Gazette load keeps its approved spin-in. Add a real progress strip, the press's
  paper feed, if loading takes over 1 s.

### 9.12 Toast slips
- **Model.** A torn onionskin slip pushed under the top plates.
- **Severities:**

  | Severity | Look |
  |---|---|
  | info | onionskin, ink |
  | gain | a `--gain` left rule + ▲ |
  | owe | an `--owe` left rule + ▼ |
  | warning | manila + a red pencil note |
  | opponent | onionskin at 85%, with the opponent's ink dot |

- **Position:** top-centre, under the plates, 520 wide or less.
- **Stacking:** at most 3; the oldest folds away.
- **Timing:** each stays **at least 4 s**, plus 60 ms per word. Hover pauses it.
- **Every slip is also in the ledger.**
- Slips are never used for "this isn't built yet". Dead ends are not allowed in
  shipped screens.
- **Sound:** `slide` at 50%, opponent slips through the next-room filter.

### 9.13 Scroll wells
- Long content scrolls **inside** its frame, with `overscroll-behavior: contain`.
- **Scrollbar:** a 10 px brass-faced thumb (kit `.ll-scroll`) on a recessed japanned
  track 12 px wide, with a 3 px inner shadow.
- **Edges:** a 24 px paper fade at the top and bottom when there is more to scroll.
- Wheel and trackpad scroll content. Arrow keys scroll only when the well has focus.

---

## 10. Component families: the board and the game

### 10.1 The primary action: the roll key, cup and lever
- **Model.** A large NCR register key with a leather dice cup set into it, and a short
  brass **throw lever** on its right edge. Pressing it pulls the lever; releasing it
  throws.
- **Anatomy:**
  - an `xl` plate, 300 × 104, **8 px radius** (one plate radius; `ingame.html`'s 16 px
    migrates)
  - thumb polish
  - on the left, the cup SVG (70 × 80)
  - the label in Fell SC 44, and the printed keycap SPACE under it
  - the lever arm: a 12 × 64 brass bar with a red Bakelite knob `#8a2a1f`, pivoting at
    its base
- **Phases and states:**

  | Phase | Label | Look | Input |
  |---|---|---|---|
  | your turn, desk | **ROLL** | **ready** rim glow (the focal point), cup still | press = the cup starts to rattle (`rattle`, looping while held, up to 1.5 s); the lever eases back 4° then pulls 22° down over 120 ms |
  | throw | — | release → the lever snaps back on `--e-settle`, the dice leave the cup (§10.4), the plate is **seated and unlit** (busy) | ignored until the dice settle (≤ 900 ms) |
  | moving | MOVING | seated, unlit, `aria-disabled`, tag "Your token is walking" | ignored |
  | moment open | — | **hidden** (the card owns the focus) | — |
  | close of business | **END TURN** | the cup is replaced by an engraved **register-drawer** pictogram; no glow unless nothing else is left to do (then it glows) | press → `lever` + `bell(.06)`; inks all pencil |
  | quarter end | **READ THE GAZETTE** | the cup becomes a folded-paper pictogram, ready glow | — |
  | **another player's turn** (multiplayer, AI) | **WAITING** | bronze-looking (unpolished), unlit; a small **lamp** in the ink of whoever is acting; the prompt says "Vell is rolling…" | disabled with a reason. **Your desk stays open**: the Book, the Bourse and Post all work |
  | disconnected opponent | WAITING | the lamp blinks amber at 1 Hz; the prompt says "Vell lost the line · seat held 2:00" | — |
  | **online roll clock** | (as the phase) | invisible for the first 60 s; in the last 30 s an amber arc drains round the rim; the last 5 s play a soft `tick` per second | at 0: auto-roll, the documented rule |

- **Guard.** 350 ms of ignored input whenever the label changes (§5.3). Key repeat is
  ignored.
- **Don't:**
  - put a second glowing thing on screen during ROLL
  - make END TURN look the same as ROLL (the pictogram must change)

### 10.2 Route Ribbon tiles
- **Model.** A strip of tram-ticket tiles, one per square, in order.
- **Anatomy** (the kit `.ll-tile`, 42 × 62):
  - the square number in Special Elite 16 (required)
  - a ward band with the ward hatch
  - a glyph
  - the owner flag in ink and pattern
  - level pips
  - tokens
  - the **hit area is the full cell**, at least 44 × 64, with no gaps between tiles
- **States:**

  | State | Spec |
  |---|---|
  | hover | lifts 3 px + a gold hairline; lights its lot in the city (and the reverse) |
  | pressed | seats 1 px |
  | focus | ink ring; same highlight as hover |
  | **selected** | a manila underlay + a red ✓ notch; persists until another tile is chosen |
  | **you are here** | your ink caret (▼) above the tile + a 2 px ink underline |
  | landed this turn | a pencil circle round the number |
  | event on this lot | a 14 px marker glyph in the top corner (§10.3) |
  | owned | the owner flag with pattern; mortgaged = red diagonal hatch + "M" |
  | Bourse square | a small enamel "FLOOR" chip; its tag explains the floor privilege |

- **Behaviour.**
  - Click flies the camera there and opens the lot's tag. A second click (or Return)
    opens the deed.
  - **Keyboard:** one Tab stop, ←/→ move, Home / End, Return as above.
- **Tokens** that share a tile fan out by 6 px each, so they never overlap completely.
- **Sound:** short `paper` on select.

### 10.3 The world, lots and event markers
- **Hovering a lot** shows a tag with its name, owner, rent and level, and highlights
  its ribbon tile. The `pointer` cursor appears over lots.
- **Clicking a lot** flies the camera there over 420 ms on `--e-std`, and keeps the lot
  **selected**: a brass-free selection, a pulsing 2 px ink outline on the plinth
  (1.6 s, 2 pulses, then steady).
- **Event markers** (strike, fire, outage, blight, crane, riot, red cross, raincoat):
  - 32 px pixel-art sprites bobbing 2 px at 0.5 Hz, with a 44 px hit area
  - hover shows a tag; click zooms into the street view
  - they can be reached by keyboard through their ribbon tile
- **Street view** has a persistent **"← Back to the city"** brass `md` button,
  top-left in the safe area, plus Esc.
- **"Find my token":** a knob in the zoom group. It is the third key.

### 10.4 Dice
- **Model.** Ivory dice with red and black pips, thrown from a leather cup onto
  **green felt** in a bronze-framed tray that appears above the action plate.
- **Motion:** they leave the cup at 30°, bounce 3 times (gaps shrinking ×0.6), spin
  and settle in 900 ms or less.
- **Result:** a perforated slip stamps the total ("Rolled 7"). The slip is Special
  Elite 18, with the stamp at 22 or more.
- **Doubles:** the slip stamps a round **DOUBLES** and `bell(.1)` plays.
- **Under reduced motion:** the dice appear with their faces showing, and the clacks
  still play.
- **After 1.2 s** the tray slides away and the slip stays in the turn log.

### 10.5 Tokens
- Each token is a distinct silhouette per player (ship, key, quill, anchor, lamp,
  bell, crown, gull), filled with the player's ink and edged in their pattern.
- They hop square to square at 140 ms per square on `--e-out`, with a 2 px landing
  squash.
- The camera follows, and the player can skip it.

---

## 11. Component families: multiplayer, deals, Bourse, auction

### 11.1 Player chips (the rail)
- **Model.** Small onionskin dossier slips pinned in a column. They are paper, because
  they inspect. Each has a brass arrow plate for "Propose a deal".
- **Anatomy:**
  - 340 × 84
  - a 6 px ink stripe with the pattern
  - a **monogram roundel** in multiplayer, or the portrait only in solo vs AI
  - the name (Fell 22)
  - a cash band shown as a range (Special Elite 18)
  - a rating seal
  - a presence lamp
- **States:**

  | State | Spec |
  |---|---|
  | hover | lifts 3 px |
  | selected (dossier open) | `aria-pressed`, ink ring underlay |
  | **acting** | shifts 12 px right, with a brass pointer ◀ at the rail edge; their lamp is lit |
  | thinking (AI, or a human in a document) | three ink dots |
  | offer pending to you | a red NEW roundel |
  | disconnected | the **doll's-eye drop falls** (a small black-and-white flap turns over) + an amber blinking lamp + "Reconnecting…" |
  | AFK (over 2 min idle in a desk phase) | the lamp dims, and a pencil note says "away" |
  | **bankrupt / out** | a black VOID strike across the slip, the slip at 55%, dropped to the bottom of the rail |

- **Multiplayer chips have no personality line, background or portrait.** Those are
  solo only (§0).

### 11.2 Deal builder (the Notary)
- **Model.** Two portfolios on the notary's desk, with a ruled contract between them.
- **Anatomy:**
  - **Columns:** "You give" (left) and "You get" (right), each a ledger list of deeds,
    shares, bonds and cash.
  - **Moving items:** you can **drag items across**, or select an item and press the
    brass ⇄ arrow plate.
  - **Cash** is a stepper (§8.10) on each side.
  - **Footer:** the market value of each side and the **net to each player**, as
    before → after.
- **Actions:**
  - **SEND BY TUBE** (primary brass `lg`): it inks your offer and sends it by tube
    (§9.9 a).
  - **Counter** (secondary).
  - **Decline** (secondary that strikes a VOID mark).
  - **ACCEPT** (a Tier-3 stamp, §9.4).
- **Edits:** any edit by either side:
  - clears both signatures
  - marks the changed lines (a margin tick + a manila underlay for 2 s or more)
  - disables ACCEPT for 1.0 s, with the reason "Terms just changed"
- **Simple trades** (deed for cash, shares for cash) never show legal text. The
  contract text is collapsed under "Read the full contract".
- **Opponent side:** while they edit, their column shows their ink cursor dot and
  "Vell is amending…".

### 11.3 Bourse order ticket (commission vs the floor)
- **Model.** A broker's order slip in a brass ticket clip, with a phosphor quote window
  at the top.
- **Anatomy, top to bottom:**
  1. **Quote window** (phosphor): the ticker, mid price, ▲/▼ change, and a small
     sparkline.
  2. **Side:** a segmented BUY / SELL (§8.8).
  3. **Quantity:** a stepper (§8.10) with chips (10 · 50 · 100 · Max).
  4. **The cost ledger:**
     ```
     Notional        40 × ƒ31.20        ƒ1,248.00
     Half-spread     1%                    ƒ12.48
     Commission      1%                    ƒ12.48
     ─────────────────────────────────────────────
     Total                              ƒ1,272.96
     On the Bourse floor you'd pay     ƒ1,248.00   (save ƒ24.96)
     ```
     **The floor line is always shown.** It makes the choice visible.
  5. Before → after: Cash, holdings, margin.
  6. **Action:** PLACE ORDER · ƒ1,272.96 (primary `lg`). Over 50% of cash, it becomes a
     Tier-3 stamp.
- **On the floor** (your token is on the Bourse square this turn):
  - an enamel **FLOOR PRIVILEGE** badge (green `#2e6b3e`) appears at the top of the
    ticket
  - the half-spread and commission lines show **ƒ0.00** with the old figures **struck
    through in pencil**
  - a **Market Tip** card sits face-down beside the ticket: click it to turn it over
    (paper flip, 300 ms)
  - the action reads "PLACE ORDER · FLOOR · ƒ1,248.00"
- **Fills.**
  - The ticket gets a carbon-blue FILLED roundel.
  - A register flag (§9.7) shows the cash change.
  - `bell(.08)` plays.
  - The fill is recorded in the ledger.
- **Multiplayer.** Orders execute at once, so they ink immediately. There is no
  pencil for sent orders.

### 11.4 Auction card
- **Model.** An auction-room card: the lot, an odometer bid board, and bidders'
  paddles.
- **Anatomy:**
  - **Current bid:** an odometer, Fell 52 tabular.
  - **Leader:** shown by ink and monogram.
  - **Paddles:** a row of bidders' paddles (paper, with ink and monogram). A paddle
    rises 8 px when its bidder bids.
  - **Your bid keys:** brass `md` plates **+ƒ10 · +ƒ50 · +ƒ100**, each with its
    resulting bid in the tag, plus a stepper for a custom bid.
  - **Pass:** a secondary button.
- **The going clock:**
  - a brass bezel ring round the gavel, which drains over **10 s** and **resets on
    each bid**
  - at 3 s: "Going…" + one `gavel` knock
  - at 1 s: "Going…" + a second knock
  - at 0: "GONE" + the stamp, and the winner's flag on the lot
- **Bids:**
  - opening bid 50% of list, step at least ƒ10
  - bid keys over your cash are disabled with "Needs ƒX more"
  - a bid over 50% of your cash shows the soft warning line (it is not a stamp, because
    of the clock)
- **Liquidation auctions** (sealed, second-price): a sealed envelope you fill with a
  stepper and SEAL BID (secondary). A Tier-3 stamp is not used, because the bid is
  revocable until the reveal.

### 11.5 Lobby (the telephone switchboard)
- **Model.** A switchboard: each seat is a jack with a lamp and a doll's-eye drop.
- **Anatomy:**
  - 2–8 jacks in a walnut panel
  - each with a brass ferrule, a lamp (amber `#ffb347`, green `#7cff7a` or red), an
    enamel number plate, the player's ink bottle, name and token
  - joining a seat **plugs in a cord** (braided cloth `#5e2b1e`, brass plug)
- **Seat states:**

  | State | Spec |
  |---|---|
  | open | dark jack, "OPEN SEAT" enamel |
  | ringing (joining) | amber lamp blinking at 1 Hz |
  | seated | steady lamp + ink + name |
  | **ready** | green lamp + READY enamel (the player throws a tumbler, §8.7 B) |
  | host | a CHAIR enamel |
  | disconnected | the drop falls + red lamp |
  | AI stand-in | for a dropped seat online: "CLERK SITTING IN" enamel; the human can reclaim the seat |

- **The host's controls:**
  - **START THE GAME** (primary `lg`): enabled when there are 2 or more seats and
    everyone is ready; until then it is disabled with "Waiting for 2 players to be
    ready".
  - **Remove from table:** a Tier-3 stamp per seat.
  - The room code with COPY (§8.11).
- **The ink bottles** (identity):
  - choosing one is a radio group
  - a bottle another player has taken shows a "TAKEN" paper label (16 px), is struck,
    and is skipped by the arrow keys
- **Setup in multiplayer:** only the house rules, the seed and the optional instant
  victories. **No backgrounds, perks, vices, dossiers, difficulty or game length.**
- **Sound:** *plug* on joining, a lamp `tick` on ready, `bell(.12)` when the game
  starts.

### 11.6 Council vote paddles
- **Model.** Paddles raised one by one: a paper card on a brass handle.
- **Your vote:** three `lg` paddles (AYE · ABSTAIN · NAY), 96 × 120. Each has a
  word **and** a shape:
  - AYE: round
  - ABSTAIN: a bar
  - NAY: a cross
- Your choice raises the paddle 16 px with `--e-settle`.
- **Tally:** a running count shown as paddles in each column, then `gavel`.

---

## 12. Words on controls
1. **Verbs plus objects.** Write "PAY ƒ1,575", "BUY WHARF ROW · ƒ100", "SEND BY
   TUBE", "LEAVE THE TABLE". Never "OK", "Yes" or "Submit".
2. **Capitals only for labels of 3 words or fewer,** tracked +0.06 to +0.12 em.
   Sentences go in sentence case.
3. **Money format:**
   - ƒ1,575, with a thousands comma
   - rates to 2 dp ("4.50%")
   - a true minus (U+2212)
   - full figures in decisions, abbreviations only in glances
4. **Disabled reasons** are specific and actionable: "Needs ƒ320 more · see Raise
   options", "Not your turn: Vell is rolling".
5. **Wording that reads as a limit is not allowed:** "Turn 2/4", "Opens…", "Unlocks
   at…", "Final bell".
6. **The opponent is named,** never "Rival 2". In multiplayer use their chosen name;
   in solo use the AI's name.

---

## 13. Retire and migrate
| Where | What | Action |
|---|---|---|
| `ingame.html` | `#doorBourse` padlock "Opens Q3", desaturation filter | remove; Bourse door per §9.2 |
| `ingame.html` | `.btab.locked` (III–V padlocks) | remove; every chapter is open |
| `ingame.html` | `land(20)` "Trading opens with the Bourse" | the floor privilege (§11.3) |
| `ingame.html` | radii 12 / 16 px on brass | 4 px buttons, 8 px plates |
| `ingame.html` | `#datePlate`, `#prompt` polished brass rims | bronze framing (§4.6) |
| `ingame.html` | ribbon tiles 26 × 42, 40 tab stops | kit tiles, at least 44 × 64 hit, one roving stop |
| `ingame.html` | `.tag` onionskin arrow tips, instant | manila `.ll-tag`, 300 ms (§9.6) |
| `ingame.html` | `.kbd` 13 px, `.btab small` 13 px | printed keycaps at 16 (§8.14) |
| `ingame.html` | Post, letter and moment cards with no close | a × on every document (§8.4) |
| `ingame.html` | dead-end "section N" slips | build the target or remove the button |
| `ingame.html` | `#mSound` text toggle | mute knob or tumbler |
| `title.html` | Form III `.lenc` game length (Sprint / Term / Dynasty) | remove |
| `title.html` | victory "Net Worth: richest at the final bell" | remove; Last Magnate Standing is always on, the instant victories are optional |
| `title.html` | Form I backgrounds, perks and vices; Form II dossiers and the dial; Settings "Rival Pace" | solo only, absent when friends are seated |
| `title.html` | Friends: a room code only | the switchboard lobby (§11.5) |
| `title.html` | menu order | Play with Friends second (§8.5) |
| `title.html` | 13–14 px labels ("CHOSEN", "LOCKED", plaque subtitles) | 16 px |
| `ui/kit.*` (owner only) | `.ll-locked`, `.ll-lock[data-opens]`, `.ll-padlock` "opens" usage, `.ll-door[aria-disabled]` locked, `.ll-book__tab[aria-disabled]` "Opens Year 2", "Opened Q3" text, Sprint / Term radios | retire (keep the padlock only for preset locks with a reason) |
| `ui/kit.*` (owner only) | `--ring-paper` 2 + 2 px; hover = focus | §4.5 rings |
| `ui/kit.*` (owner only) | `.ll-btn--sm` 42 px; `.ll-k` 14 px; `.ll-field__hint` in ink-faint | 48 px; 16 px; ink-soft |
| `ui/kit.*` (owner only) | `click(.6)` on pointer hover | silent hover (§3.3) |
| `ui/kit.*` (owner only) | `.ll-book__tab` with no `role=tab`/`tablist` | add the roles + arrow keys |
| `desk-ux.html` | native `<select>` and number inputs; `.sbtn` coloured dots; dashed outlines | superseded; reference only |

Other designers: **do not edit `kit.css`, `kit.js`, `kit.html` or anyone's
`docs/ui/<screen>.html`.** Inline the tokens from §16 in your own page and note any kit
change request at the top of your file.

---

## 14. Who builds what
Twelve designers in parallel. Each owns one family set, builds it in **every state**,
and borrows everything else from this file.

| # | Owner of | Sections | Must also show |
|---|---|---|---|
| 1 | Primary action, dice, tokens | §10.1, §10.4, §10.5 | every phase in §10.1, incl. WAITING and the roll clock |
| 2 | Brass buttons and knobs | §8.1–8.5, §8.14 | the full state matrix per size, on wood **and** on paper |
| 3 | HUD plates, doors, player chips | §9.1, §9.2, §11.1 | the Bourse door FLOOR state; every presence state |
| 4 | Route Ribbon, lots, event markers, street-view back | §10.2, §10.3 | roving keyboard; the here / landed / event / selected states |
| 5 | Moment cards, stamps, rescue sheet | §9.4, §9.5 | hold-to-stamp with progress, early release, two-step mode |
| 6 | The Book | §8.6, §9.8, §9.9 (Book), §9.10 | page turn, every empty state, show working |
| 7 | Post drawer, letters, tube, Notary deals | §9.9 (a, Post), §11.2 | edit-clears-signature, opponent amending |
| 8 | Bourse ticket and Terminal | §11.3, §8.13 | remote vs floor, Market Tip flip, fills |
| 9 | Tooltips, show working, badges, toasts, loading | §9.6, §9.7, §9.11, §9.12 | the warm window, two-level nesting, every severity |
| 10 | Lobby, Charter (multiplayer and solo), menus | §11.5, §8.5, §8.6 progress tabs | the same Charter with and without friends seated |
| 11 | Form controls and Settings | §8.7–8.12, §8.15, §9.13 | every control in Settings (incl. Print size, Ink set, Hold to stamp, Controls remap) |
| 12 | Auction and Council | §11.4, §11.6 | the going clock, sealed bids, paddle tally |

**Coherence checks before you hand off:**
1. Put your control next to a title.html plaque. Same brass, same engraving, same
   lift? If not, fix yours.
2. Count the glowing things on your screen. There must be one or none.
3. Turn on reduced motion, mute the sound and switch to greyscale. Can you still tell
   every state apart?

---

## 15. QA script and definition of done
A control or screen is **done** only when all of these pass:
1. **Scale.** Render at 1470 × 956 and at 1280 × 720.
   - no text under 12 CSS px
   - no target under 24 CSS px
   - nothing essential outside the 48 px safe area
2. **Every state shown.**
   - idle, hover, focus, pressed, disabled with a reason, and busy where it applies,
     plus each family's own states
   - in the page, a state gallery or the `is-hover` / `is-focus` / `is-active` classes
     make them reviewable
3. **Keyboard only, in Chrome and in Safari with default settings.** Everything can be
   reached and used. Focus is always visible, different from hover, and never under the
   bars.
4. **Press timing.** The pressed state shows on pointerdown. Dragging off before
   release cancels. Nothing blocks input for more than 400 ms.
5. **Sound.** The right voice from §3.4. Silent on hover. Audio starts only after the
   first input. No sound repeats under 35 ms.
6. **Colour blindness.** Greyscale, deuteranopia and protanopia emulation: every state
   still reads (shape, word, glyph).
7. **Contrast.** Every text colour checked against its real background, texture
   included.
8. **Try to lose money by accident.** Double-click, hold Space, type 99999, edit a
   trade while accepting. Nothing succeeds silently.
9. **Reduced motion.** No shake, no flying, nothing over 150 ms except state changes.
10. **The new direction.** No padlocks or time gates, no game-length wording, no
    solo-only control with friends seated, and the Bourse door is never dimmed.
11. **Page hygiene.**
    - no `alert`, `confirm` or `prompt`
    - stable ids on every control
    - Google Fonts are the only external resource
    - no external images (CSS, SVG or canvas only)

---

## 16. Appendix: drop-in tokens and the press helper
Paste these into your page until the kit adopts them. The names do not clash with kit
tokens.

```css
:root{
  /* motion */
  --m-press:60ms; --m-hover:140ms; --m-release:180ms; --m-cancel:150ms;
  --m-small:220ms; --m-medium:300ms; --m-large:420ms; --m-sweep:550ms;
  --e-out:cubic-bezier(.2,.8,.2,1); --e-std:cubic-bezier(.4,0,.2,1);
  --e-enter:cubic-bezier(0,0,.2,1); --e-exit:cubic-bezier(.4,0,1,1);
  --e-settle:cubic-bezier(.34,1.32,.64,1); --e-impact:cubic-bezier(.55,0,1,.45);
  /* brass ramp extension */
  --brass-spec:#f6e7b4; --brass-face-c:#c9a24c; --tarnish:#6e5a30; --verdigris:#5f7f6a;
  --plinth:#2a1c08; --lacquer:#1d140a; --lacquer-red:#8a2a1f;
  /* enamel + misc */
  --enamel-green:#2e6b3e; --enamel-blue:#23408e; --enamel-black:#1a1816; --enamel-white:#f4f1e8;
  --graphite:#5a5a58; --aniline:#5a3f7a; --ledger-rule:#a9bdd6; --ledger-red:#c0504a;
  /* bronze framing (static, never pressable) */
  --bronze-rim:linear-gradient(160deg,#8d7a4e,#6e5a30 40%,#3d2b0e);
}
/* rings (§4.5) */
.r-brass:focus-visible{outline:3px solid var(--brass-hi); outline-offset:3px; box-shadow:var(--sh-btn-hi), 0 0 0 3px #12191c}
.r-paper:focus-visible{outline:3px solid var(--blue); outline-offset:3px; box-shadow:0 0 0 3px var(--paper)}
/* the press cycle (§2.3) */
.press{transition:transform var(--m-hover) var(--e-out), box-shadow var(--m-hover) var(--e-out), filter var(--m-hover)}
.press.is-down{transform:translateY(2px)!important; transition-duration:var(--m-press)}
.press.is-up{transition:transform var(--m-release) var(--e-settle)}
@media (prefers-reduced-motion: reduce){
  .press,.press.is-down,.press.is-up{transition-duration:0ms}
  /* one-shot effects (sweep, shake, slam, ready breathing): swap per §2.7, do not just speed them up */
  .press::after{animation:none!important}
}
```

```js
/* Press helper: seat on pointerdown, commit on pointerup inside, cancel otherwise.
   Sound fires on DOWN. Works for mouse, pen, touch and Space/Return. */
function pressable(el, {onCommit, downSound = () => Kit.sfx.clunk()} = {}) {
  let armed = false;
  const blocked = () => el.getAttribute("aria-disabled") === "true" || el.dataset.guard === "1";
  const down = () => { if (blocked()) { Kit.sfx.denied(); el.animate?.([{transform:"translateX(0)"},{transform:"translateX(-5px)"},{transform:"translateX(4px)"},{transform:"translateX(-2px)"},{transform:"translateX(0)"}],{duration:300}); return; }
    armed = true; el.classList.remove("is-up"); el.classList.add("is-down"); downSound(); };
  const up = (commit) => { if (!armed) return; armed = false; el.classList.remove("is-down"); el.classList.add("is-up");
    if (commit) onCommit?.(); };
  el.addEventListener("pointerdown", e => { if (e.button === 0) { el.setPointerCapture(e.pointerId); down(); } });
  el.addEventListener("pointerup", e => { const r = el.getBoundingClientRect();
    up(e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom); });
  el.addEventListener("pointercancel", () => up(false));
  el.addEventListener("keydown", e => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); down(); if (e.key === "Enter") up(true); } });
  el.addEventListener("keyup", e => { if (e.key === " ") up(true); });
  el.addEventListener("click", e => e.preventDefault()); /* commit is handled above */
}
/* Meaning change guard (§5.3): call when a control's label/action changes. */
function guard(el, ms = 350){ el.dataset.guard = "1"; setTimeout(() => { delete el.dataset.guard; }, ms); }
```

> `getBoundingClientRect` already includes the stage's scale transform, so the inside
> test is correct at any window size.

---

*Sources behind the numbers: Nielsen's response-time limits; Swink, Game Feel; WCAG 2.2
(2.4.7, 2.4.11, 2.4.13, 2.5.8, 2.1.4, 2.3.1, 3.3.4); NN/g timing for hidden content and
confirmation dialogs; Xbox Accessibility Guidelines 101, 102, 107, 116; Audiokinetic,
"Approaching UI Audio from a UI Design Perspective"; Paradox Victoria 3 Dev Diary #29;
Lucas Pope's Papers, Please devlogs; Hearthstone GDC 2015; Vlambeer, "The Art of
Screenshake"; Material motion; Apple, "Designing Fluid Interfaces". Period models come
from museum and archive records of NCR registers, Brunsviga calculators, Crabtree
switches, Edmondson tickets, the Berlin and Paris pneumatic posts, switchboards, enamel
signs and Enschedé banknotes. The period hexes and the synthesized sound recipes are
design estimates. Tune them by playtest.*
