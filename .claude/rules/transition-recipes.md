---
paths:
  - "frontend/src/lib/transitions/recipePlacement.ts"
  - "frontend/src/lib/transitions/presetGuide.ts"
  - "frontend/src/components/transitions/TransitionGuideCard.tsx"
  - "frontend/src/components/transitions/TransitionPresets.tsx"
  - "frontend/src/lib/transitions/presetGroups.ts"
  - "frontend/src/lib/transitions/presets.ts"
  - "frontend/src/lib/transitions/presets.json"
  - "frontend/src/lib/transitions/curves.ts"
  - "frontend/tests/presetGuide.test.ts"
  - "frontend/tests/recipePlacement.test.ts"
---

# Transition recipes and their guidance

Since 2026-12-22 (the owner: "κάνε και τα 3, παράλληλα"; plan `.omc/plans/2026-12-22-transition-recipes.md`). Seven types made for this music, each with its own place in the two tracks and its own length: `RECIPES` in `lib/transitions/types.ts` («Αλλαγή μπάσου» `bass_swap`, «Ταξίδι» `journey`, «Ξένο drop» `borrowed_drop`, «Πρίμα πρώτα» `top_first`, «Κοφτό στο «1»» `cut_on_one`, «Έξοδος με echo» `echo_tail`, «Ηρεμία και drop» `short_lull`). «Αυτόματο» resolves to `bass_swap`, `cut_on_one` or `echo_tail`, or to `fade` without a BPM (`PRESETS`, mirrored by the backend's table; `swapBars` by its `swap_bars`). The rest are the DJ's (`HAND_RECIPES`).

## Why

Measured on 39 real pairs of the owner's library: «Ανάμειξη», Auto's usual pick until then, sank about 9 dB in the middle with 5 s without bass; the recipes lose the bass for 0.2 s. Placed by the planner on the same pairs, `bass_swap` dips 0.4 dB at the median (8.8 before) and 4 of 39 pairs lose more than 1 s of bass, 4.8 s at worst, where the tracks themselves pause it. Bars before the first bass: 32 at 130 to 141 BPM, 16 at 145 to 162 and from 175, and under 16 in almost half the tracks. Those numbers set the lengths by tempo and the verdicts below.

## Invariants

1. **A saved row plans and plays as it was saved**, sample for sample, whatever its type (`transitionPlannerGolden.test.ts`). The curves of the older types are not edited, and the old intro search keeps its 32-bar limit; recipes and the length controls reach `BARS_MAX` 64.
2. **A saved «Αυτόματο» row with an anchor plays the bars, curves, loop and tempo match stored in it.** Only unsaved pairs and Auto rows without anchors use the new resolver.
3. The incoming start is never negative, and the runner has no new way to leave both decks silent.
4. The editor's band, lanes and height do not change for them; every box stands on whole pixels.
5. Only `set_transitions` and `audit_log` are written.

## Placement (`recipeWindow`, pure)

It returns the start in each track, the bars, the bar of the change and reasons, or null: then the caller's default window counts (before the sound's end, the incoming track from its first bar line). Bars are the outgoing track's. **S** is the latest outgoing phrase line at or before the bass stop, in the second half; S1 the line before it. **I** is the incoming entrance (`bassEntryS`, the line of `entrance` in `structurePlacement.ts`): where the bass comes in to stay. That is the first bass, or the first real drop after it when the first bass is a teaser: it stays under `TEASER_BARS` (16) bars, then 4 bars or more pass without bass, then a `realDrops` part starts in the track's first half; a teaser from the first bar counts too. The owner, 2026-12-23, of a 215 BPM track with 3.5 bars of bass, an 11-bar break and its drop at bar 19, where the card said «μόνο 4 bars χωρίς μπάσο»: "in many cases the drop should be the reference"; he chose 16 bars over 8. The card then counts the intro up to the drop (`introEnd` "drop") and the lane's mark reads «Πρώτο drop». On his library the entrance moved on 437 of 4,518 sure tracks with an intro and on 27 of 189 with bass from the first bar, mostly from 173 BPM. The older and simple types' structure timing reads the same entrance; none of his three saved rows without a window pointed at such a track, and a saved window never moves. Bass from the start that stays (an intro under 2 bars) is a fact, not missing data. The start is counted back from I, so the bass keeps its beat. The intro is counted from `firstBarLine`: a bar line up to `EARLY_BAR_S` (30 ms, the detector's `_EARLY_S`) before 0:00 is the track's first. 2,462 of the owner's 4,717 steady grids start there (median 2 ms), and taking the next bar line (`snapToBar(grid, 0, "up")`, until 2026-12-23) cost each a bar of intro, so the card said 15 or 31 bars and a type lost a whole phrase of its window. Such a track starts on 0:00 and the window as much later, so the beats stay together. The older and simple types' default start is still the first bar line at or after 0:00 (`gapTransitionsPlanner.test.ts` pins it; there it costs one bar).

- `bass_swap`: the longest of the asked bars, 48, 32, 24, 16 whose lead (`leadBars`) fits the intro, on S then S1; then 8 and 4. Bass from the start: at most 24 bars from the first bar line, the bass held by the EQ until the swap.
- `journey`: the outro rings 16, 8 or 4 bars after S and the bass comes a breath of 8 to 32 bars after it; the choice costs a skipped bar of intro, a breath that is not 16 and a short tail. The gap without bass is its point, and the card says how long it is. A short intro: 16, 8 or 4 bars as `bass_swap` places them, reason `no_intro`.
- `top_first`: 16, 8 or 4 bars that end on S with I on the end.
- `cut_on_one` (2 bars), `short_lull` (4) and `borrowed_drop` (8) end on S with I on the end. `borrowed_drop` takes the outgoing track's last real drop (`realDrops`) in its second half; without one the usual S and `no_drop`. The silent beat before the change belongs to the first two only.
- `echo_tail`: I and S at the window's middle, each track at its own tempo.
- **A recipe away from its place is short** (`mixSession.ts`, `UNPLACED_BARS` 8): while the next deck loads, or 48 asked bars counted back from the track's end would call that deck late and cut; and on a «Παράλειψη», which asks for the next track now. A default window that starts behind the playhead halves until it is ahead instead of ending as a cut (`fitWindow`).
- An entry or exit cue keeps its side: the exit cue is the window's start, and an entry cue counts only when a window can start on it with the bass on the change; otherwise the default window keeps the asked bars. A recipe picked by hand reads the structure whatever «Χρονισμός από τη δομή» says; Auto follows the switch.

## In the editor

- **One fitted window:** while the draft has no anchors, the planner's window (`fitted`) gives the start, the entry and the bars to the lanes, the curve editing, the preview, `ensureAnchors` and the save.
- **Picking a recipe** freezes the window on screen first, then makes one `preset` edit with `outBpm` and `place`, and resets the view: one undo goes back. A simple type picked after a recipe gets the planner's place too, since the first bars of a 48-bar window are no place for a fade; between simple and older types the place stays.
- «Εισαγωγή» is hidden while the type, or Auto's own, is a recipe.

## Guidance (`presetGuide.ts`, words in `GUIDE_COPY`)

For a DJ who learns alone, by looking. Every type but «Γενικά» has a verdict for the pair on screen and one sentence with the measured number behind it. **Nothing is claimed that is not known:** without a sure structure and phrase lines on both sides (`PairFacts.unknown`: missing, unsure, or no lines on the grid) the types that read it are `unknown`, and the sentence says what to do. A term is explained in a few words where a card uses it.

| Type | Good | Ok | Avoid |
|---|---|---|---|
| `bass_swap` | 8 bars of intro | 4 | less, or bass from the start |
| `journey` | 16 bars of intro, 4 of outro | 9 | less, or no outro |
| `borrowed_drop` | a real drop in the outgoing second half | | none |
| `top_first` | 16 bars of intro and keys that fit | 4, bass from the start, or an unsure key | a key clash |
| `cut_on_one` | from 145 BPM | from 143 | below: abrupt in slow progressive |
| `echo_tail` | tempos over 8% apart, or a key clash | else, «δεν το χρειάζεσαι εδώ» | |
| `short_lull` | the next track opens with a drop after a build-up | else | |
| `fade` | no bass in its window on either side | on one side | on both |
| `afterglow` | | always | |

Exactly one is «Προτείνεται» (`suggestedPreset`): `echo_tail` when the tempos are over 8% apart; else the first good one in the outgoing tempo's order (under 143: `bass_swap`, `journey`, `borrowed_drop`; to 172: `bass_swap`, `borrowed_drop`, `top_first`, `cut_on_one`; from 173: `bass_swap`, `cut_on_one`, `top_first`); else the first ok in that order, then `short_lull`, then `afterglow`. The BPM rules read the rounded number the sentence shows.

**«Πού» follows the window on screen**, not the recipe's ideal: `swapOffsetBars` reads the type's own curves, so a moved window gives the true time, and «εκεί που σταματά το μπάσο», «N bars πριν» or «N bars αφού» is said only from a sure structure.

## The picker and the card

Five columns of at most three types (`PRESET_COLUMNS`), each a 52 px button: the name over its verdict, one shape and one word per verdict (`VerdictMark`), never a sparkles icon. The picker is as tall as the options column (`PRESET_PICKER_HEIGHT` = `OPTIONS_HEIGHT`, 222). `TransitionGuideCard` stands to its right, 560 px wide from an editor of 1,700 px and 340 px from 1,400; under 1,400 five names and a card do not fit beside the options, so it opens from «Οδηγίες». The sketches show from 1,700 px. The longest card leaves 24 px free at 340 px: keep a sentence under about 100 characters. An older type still plays and is named in the heading with «παλιός τύπος»; no cell is pressed, and its card names the suggested type.

Measured in WebKit at 1x on a throwaway library (2026-12-22; 2300 × 1300, 2301 × 1301, 1440 × 900, 1441 × 901 and 1280 × 800; dark and light): every box of the picker, the card and the options stands on whole pixels; only runs of text are as wide as their text. The editor itself stood at x 190.5 in a 2,301 px window before its left margin was rounded. Not seen: the Mac app, real tracks, how a recipe sounds, and the mark «Πρώτο drop» (text painted on the lane's canvas, checked through the engine on the owner's pair, not in a browser).
