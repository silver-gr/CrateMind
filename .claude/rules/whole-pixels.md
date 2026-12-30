---
paths:
  - "frontend/src/index.css"
  - "frontend/src/styles/**"
  - "frontend/src/components/**"
  - "frontend/src/pages/**"
  - "native/startup/**"
  - "frontend/tests/wholePixels.test.ts"
  - "frontend/tests/dialogPixels.test.ts"
  - "scripts/desktop/webkit_shot.swift"
---

# Whole pixels

**This rule is binding for every surface the app draws, and it outranks taste, convenience and an existing pattern that breaks it.** The owner, 2026-12-20: "add a very very authoritative rules about this in the instructions files".

1. **Every box that holds text or a picture stands on whole device pixels and has a whole-pixel size, at every window size, odd widths and heights included.**
2. **Softness is a defect.** It is fixed before the change ships. It is never left as "known", and never explained as taste, as the font or as the display.
3. **A new or changed surface is measured in WebKit at 1x before it ships** («How to check» below). A check in Chromium alone proves nothing about the app.
4. **A report says what was measured.** Where a surface was not measured, the commit and the answer to the owner say so in plain words.

## Why

The owner's two displays are 2560 x 1440 at 1x: one CSS pixel is one device pixel, and no Retina grid hides half of one. The Mac app draws in the system's WebKit. In his words (2026-12-20): "some times the text is sharp and clear, other times it looks very very little blurred and I'm like what did I do to the window, how do I not lose this". The likely reason for "sometimes" (not yet measured surface by surface): a box centred by half lands on a whole pixel at one window size and on a half pixel one pixel wider, so the same panel is sharp or soft with the window's size.

Measured cases:

- **The start screen's emblem, 2026-12-20** ("splash screen one does not look sharp-crisp"): a picture 92% of a 326 px box, centred by `translate(-50%, -50%)` in a stage centred by flex. In a WKWebView at 1x it was 299.9 px wide at y 165.5, and soft. At 300 x 300 px on y 166 it is sharp.
- **The transition editor, 2026-12-10** ([sets](sets.md)): `88vh` and the shared half-way translate put a blurred, composited box at 71.88 px. Auto margins fixed it.
- **The top bar's meter, 2026-12-02** ([top-bar](top-bar.md)): `scale-125` put every edge at 1.25 px per px; text and borders were soft and 1 px gaps drew 1 or 2 px wide.
- **The coverage tiles of «Ενοποιημένη συλλογή», 2026-12-20** ([streaming-sync](streaming-sync.md)): `sm:grid-cols-3` made each tile 426.33 px wide at a 1441 px window, the second from x 542.33. Three tracks of `round(down, calc((100% - 24px) / 3), 1px)` keep every tile, label and row whole at 1440, 1441, 2300, 2301 and 1099 px; a fourth service's tile wraps to a second row.
- **The Settings window, 2026-12-22** (`styles/pages.css`): 1,050 px centred by flex stood at x 195.5 in a 1441 px window, all its text with it. A rounded left margin keeps it whole at every width.
- **The track card, 2026-12-22** (`CanonicalTrackCard.tsx`, under «Λεπτομέρειες»): what stands above a box moves it too. The shared switch was 18.4 px high (`1.15rem`, now 18 px), a line of the notes field 22.75 px (now 23) and the Library's table in a narrow window 55% of the window's height (now rounded), so every box of the card stood at y .64.
- **Settings help lines and the guide window, 2026-12-28** (`settings/SettingRow.tsx`, `FirstStepsDialog.tsx`, `ReadingContents.tsx`): `leading-relaxed` is 19.5 px at 12 px and 22.75 px at 14 px, `leading-snug` 17.875 px at 13 px. A third cell in «Βοήθεια» gave its texts two lines, the card became 160.5 px high and every section under it stood at y .5 (read in Chromium); until then two half pixels had cancelled out by luck. A row's help and a card's description are 20 px lines now, the guide's text 23 px, the readers' contents items 18 px, and the guide window's height is rounded down. After the fix, in a WKWebView at 1x: «Γενικά» whole at 1440x900, 1441x901, 2300x1300, 2301x1301 and 1099x801, the guide window on both guides at the first four.
- **«Αντικατάσταση αρχείου» and the «Διπλότυπα» view, 2026-12-30** (`components/ReplaceFileDialog.tsx`, `pages/Duplicates.tsx`, `tests/replaceFile.test.ts`): the dialog's body was 902 px wide inside its 576 px frame, because the shared dialog is a grid whose one column grows with a path that may not wrap; `grid-cols-[minmax(0,1fr)]` lets it shrink. Its count column, the length and format beside a name and its buttons were as wide as their text (fixed columns and `holdWholeWidth` now). The view itself was centred by `mx-auto`: at 2301 px every row stood at x 1121.5. A rounded left margin (`VIEW_COLUMN`, `VIEW_HEAD_COLUMN` in `lib/viewColumn.ts`, for any Library view) keeps it whole. After the fix, in a WKWebView at 1x: the dialog and every box in it whole at 1440x900, 1441x901 and 2301x1301, the view's panel, rows and buttons whole at 1441x901, 2300x1300 and 2301x1301.
- **Dialogs, 2026-12-10** (`ui/dialog.tsx`, `tests/dialogPixels.test.ts`): a dialog is a layer of its own through its backdrop blur, and on half a pixel WebKit drew its text soft.

## What puts a box on a fraction

- **Centring by half.** `left: 50%` with `translate(-50%)`, `place-items: center`, `justify-content: center`, `align-items: center`, `margin: auto`: whenever the room left over is an odd number of pixels.
- **A size that is not whole.** A percentage of a parent (92% of 326 px), `vh`, `dvh` and `vw`, a `rem` value that is not a whole number of pixels, `aspect-ratio`, a `calc()` of any of these, and text whose line heights add up to a fractional height that something else is centred against.
- **A transform that scales or shifts by a fraction.** `scale()`, `zoom`, a fractional `translate`, and an animation whose last keyframe is anything but the element's own resting style.
- **A layer of its own makes it visible.** An engine usually snaps a plain box in normal flow to the pixel grid. It does not snap a box that has a transform, an animation that fills forwards, `will-change`, a filter or a backdrop blur; that box and everything in it, text included, is drawn where the numbers put it.

## How to build it

- **Centre with rounding**, as `ui/dialog.tsx` and `styles/about.css` do: `left: round(50%, 1px); top: round(50%, 1px); translate: round(-50%, 1px) round(-50%, 1px);`. Or centre a box of whole-pixel size with `inset: 0; margin: auto` (not a box larger than its container: auto margins do not go negative, so it would hang from one edge). Or place it from a fixed edge.
- **Give a picture or a canvas a whole-pixel width and height.** Round a derived size: `width: round(calc(var(--mark) * 1.12), 1px)`.
- **Where the height of the content changes with its text, lay out from the start with fixed whole offsets**, not from the centre: the start screen's large stage starts 112 px from its top.
- **Let no animation leave a transform behind.** Keyframes end at the element's own style; a `from`-only keyframe needs no forwards fill.
- **A shared primitive carries the rounding itself**, so that its callers cannot forget it.
- **A box as wide as its text is held at the next whole pixel by `holdWholeWidth`** (`lib/wholeWidth.ts`, a ref callback that sets a `min-width` from the computed width once the box is laid out): CSS cannot round an intrinsic width. The context and dropdown menu panels and a key cap that holds a word carry it (since 2026-12-28, [ui-conventions](ui-conventions.md)); whatever stands at such a box's right edge, or centred in it, otherwise stands on its fraction.
- **A window of fixed size** (the start screen, 880 x 930 and 520 x 640) may centre a box whose size keeps the leftover even; say so beside the number, as `native/startup/index.html` does for the 514 px card.

## How to check

- Read `getBoundingClientRect()` of the box and of the text block or picture in it: x, y, width and height are whole numbers at `devicePixelRatio` 1, at an even and at an odd window width and height.
- Do it in WebKit: `scripts/desktop/webkit_shot.swift` opens a page in a WKWebView window of a given size, prints the rects of the selectors it is given, marks a FRACTIONAL one and captures the window (usage at its head; a synthetic library by default, and a capture of the real one stays out of the repo). `WEBKIT_SHOT_CLICK=<selector>` clicks an element first, for a dialog or a menu, and `WEBKIT_SHOT_STORAGE={…}` presets the page's localStorage, e.g. `{"cratemind:prefs:v1": {"libraryProfile": "dj", "profileChosen": true}}` to pass the first-launch question (both since 2026-12-30). Chromium, which the web app and `ego-browser` use, snaps boxes differently: the transition editor's box was whole there and fractional in the app.
- **Exit code 3 is UNKNOWN, never a pass.** When the page could not be seen (the screen locked or asleep, the page drawing no frames, as a hidden one does, a capture of one flat colour) the tool prints one line, `UNKNOWN: not measured, <why>. No rects and no capture.`, and leaves with 3; a picture already at that path is from an earlier run. A hidden page still answers with rects, but its entrance animations stand still, so those rects are not where the boxes end up. Report the surface as not measured and run it again with the screen on. 0 is measured, 1 is no capture, 2 is wrong usage. A window behind others is measured as usual: occlusion detection is off, and that switch belongs to the web view, not to the window. A script that calls the tool reads its exit code.
- **The tool closes audio before it exits; a copy of it must too.** A page that starts its audio engine opens the Mac's default output (a script the tool runs counts as a user gesture), and a web process killed while that output runs can stay held open inside `coreaudiod`. On 2026-12-21 the owner's Mac had 56 such leftovers from measurement runs on its USB output, each failing every cycle, with `coreaudiod` near four cores for days; only `sudo killall coreaudiod` clears them. `webkit_shot.swift` notes every `AudioContext` a page makes and closes them all in `finish()`. Build a QA kit from the current file, never from an older scratch copy, and check afterwards with `pmset -g assertions | grep -c audio-out`: the count must be what it was before the run.
- For a picture, compare a crop of the capture with the same picture drawn at a whole offset.
- Pin a fix with a test that reads the source for the rounding, as `tests/dialogPixels.test.ts` and `tests/wholePixels.test.ts` do.

## Not yet brought to this rule

No audit of every centred or transformed surface at odd window sizes has been done. Known: in a «Διπλότυπα» row the title is as wide as its text (140.16 px on the test row), so the length, BPM and format after it stand on a fraction, at whole y (measured 2026-12-30); in Settings, «Cues και βαθμολογία» (its example figure is 247.22 px high) and «Ένταση ακρόασης» (478.75 px) are a fraction high, so the rows under them in «Decks» and «Ήχος» stand off the grid, while the other five sections are whole (Chromium, 2026-12-28, 1440x900 and 1441x901); «Λεξικό όρων» and «Τι νέο» keep `h-[min(85dvh,820px)]`, a fraction at an odd window height; `leading-relaxed` stands in some sixty more places, a fraction per line at 12 and 14 px; a select sized by its text (`ui/select.tsx` triggers with `w-auto`, and every open select list, whose width is its widest option; the context and dropdown menus are held whole since 2026-12-28) is a fraction of a pixel wide, while its x, y and height are whole (measured 2026-12-20 on «Πληρότητα & ανάκτηση», «Πηγές» and «Ενοποιημένη συλλογή» at 1440 and 1441 px, animations off: «Κανονική διαθεσιμότητα» 446.14 px, «Πηγή λιστών» 144.45 px); the deck's play and Sync buttons over the cover sit on half pixels ([dock-layout](dock-layout.md)); the About window's mark is centred in a card whose width is odd in a window narrower than 768 px at an odd width; the shared page header's title is as wide as its text (`ui/PageHeader.tsx`: «Πηγές» 59.75 px, its x, y and height whole, measured 2026-12-20), while the action buttons of «Πηγές» now have fixed widths with their content from the left ([streaming-file-import](streaming-file-import.md)); in the list detail of «Πηγές» the inline links (a track, «Ανάκτηση ελλείψεων», «Πηγή ↗», a source's name in «Πηγές & ιστορικό») are as wide as their text, at whole x and y since its two columns are rounded (measured 2026-12-21). A header without a subtitle (`ui/PageHeader.tsx`: `min-h-16` keeps 39 px inside its hairline, so its 32 px icon and 28 px title sit on half pixels, as on «Ιστορικό») and the shared pager's range, as wide as its text (`components/collections/kit.tsx` `Pager`: «101–136» 46.2 px), are fixed on «Πού το έχω» and «Ζωντανές λίστες» only ([where-places](where-places.md), [live-connections](live-connections.md); measured 2026-12-21 and 2026-12-22). Fix one when its surface is next touched, and at once when the owner names it.
