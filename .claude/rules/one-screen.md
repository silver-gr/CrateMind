---
paths:
  - "frontend/src/one/**"
  - "frontend/src/lib/design.ts"
  - "frontend/src/lib/onePrefs.ts"
  - "frontend/src/lib/deckFace.ts"
  - "frontend/src/components/DesignRow.tsx"
  - "frontend/src/components/layout/OneMount.tsx"
  - "frontend/src/components/layout/AppShell.tsx"
  - "frontend/src/components/DeckDock.tsx"
  - "frontend/tests/design.test.tsx"
  - "frontend/tests/one*.test.*"
---

# «Μία οθόνη» beside today's design

**A trial, not a replacement.** The owner asked for the app as one screen (2026-12-22) and then: "I do have a commitmet issue with complete redesign. How possible is it to keep the legacy design and also to have this one?" (2026-12-23). So today's design stays the default and is not changed; the new one is built beside it and is chosen with a switch. **Classic** (today's) and **One** (the new one) are the names in code and here; the app says «Σχεδιασμός», «Κλασικός», «Μία οθόνη». Until he opens the trial the switch shows only with «Εργαλεία δοκιμών» on, or while One is on.

**From the day the trial opens Classic gets fixes only.** One draws its own decks, list, title bar and set, so a feature added to a Classic screen has to be made twice. What both designs need belongs in `lib/` or in a shared component.

## One shell, two designs

- **`AppShell` is the only shell and One is no copy of it.** With One on, the grid gets the `hidden` attribute (`hidden={one}`) and `<OneMount />` stands beside it. Boxes stay and only their content goes: in the first trial the page's boxes were taken out, and five see-through values came back wrong.
- **`DeckDock` and `MixConductor` stay where they are in the tree, under no condition, no `key` and no new parent.** They hold the playing `<audio>`, the engines and the mix driver. A remount stops the music. `tests/oneSwitch.test.tsx` reads the shell for it; the visit in the Classic check (below) shows it.
- Left out while One is on: `SoftAuroraBackground`, `TopBar`, `TourCoach`, both `DeckViewSlot`s and the routed page. The same instances under both designs: every window (Settings stays open through a switch), `WindowControls`, `NativeMenu`, the palette, `MixAnnouncer`, the toasts.
- **Two answers to «two decks».** `const decks = useTwoDeck()` is what sounds (`useMasterHostWatcher`, `useFxRack`); `const twoDeck = decks && !one` is what the shell lays out. A new use in `AppShell` picks one of them knowingly.
- `bare` on `DeckDock` and `MiniPlayer` leaves out the mixer and the display that stands in the dock itself, so that no hidden meter runs.

## Which design is in force, and when a switch waits (`lib/design.ts`)

- **Derived, never stored:** One only if he chose it, the profile is DJ, the profile question is answered and the first run is closed. The choice (`Prefs.design`) is not rewritten for any of that. Ask `useDesign()` or `currentDesign()`, never the preference.
- **He may switch while music plays and while a set is recorded, and a switch is never heard.** Classic plays a lone deck in another way than two (its own volume, no pitch, EQ or loop). So `useDecksFollow` lets the «two decks» state follow the design only when no deck plays alone: until deck A stops, deck B gets a track or a controller comes, the deck goes on as it began, in both directions and also when One breaks.
- A deck A that was loaded paused and never played moves to the engine on the way to One (`player.tsx`). A deck that has played is never loaded again for a switch: that would split its play in the history.
- **Four reasons to wait**, first match wins (`designBusy`): a change between two tracks is armed or runs, or the tempo still glides after it; something waits for the end of a part; a window, a menu or «Οπτικά» is open (Settings alone is none); on the way to One, a window under 1280 × 720. A recording is no reason. The way out on One's error page is forced.
- A press in a menu or the palette calls `toggle()`, which waits 300 ms for the menu to leave the page and then asks the rule; a press outside one calls `switchDesign(to)`.

## Addresses

- **While One is on, the browser stands on one entry that reads `/library`.** One's lists have addresses of their own (`one/address.ts`) in a store of their own (`one/steps.ts`), so nothing he looks for in One reaches Classic's history. Only `one/routes.ts` uses the router: it takes back what today's menus, toasts and «Οθόνες» push and answers it (a list, the set, a window, or «ακόμα μόνο στον κλασικό» with «Άνοιγμα εκεί»). `<OneRoutes />` stands in `OneScreen` outside every region.
- **The way back** (`useClassicReturn`): Classic's page mounts only when its own address stands again. One step per address, because `history.go` answers later while a `replace` acts at once and would write on the wrong entry. `/sets` comes back with the set that is active now.

## What is hidden is not inert

A listener, a timer or a portal of something hidden goes on. **Whoever adds one to the dock, the sidebar or the shell answers what it does while One is on**, and adds it here.

| Kept by | In One |
|---|---|
| Deck commands and keys on `window`; Sync lock, bend, scrub; the mix driver, the endless feed and the «Αυτόματη μίξη» window (`MiniPlayer`, `MixConductor`) | they are the decks: kept |
| The effect list on Shift + BEATS (`FxRackPicker`), a portal | stays closed while its button stands inside a `[hidden]` box; a folded dock is a class, so there it opens as before |
| The nav bar at the right, at the bottom or hiding by itself (`Sidebar`, `NavBar`), a portal | `Sidebar` draws nothing and still fills the Mac menu «Οθόνες» |
| VU meters, mixer measuring, lanes, facts, overview | `bare`, and no slot to draw in |
| One frame callback per playing deck, jump pads' places, shape watchers, the page mark's tour | harmless: written into the hidden box, or 0 px |
| Every running scan and analysis is followed to its end by the title bar (`useRunningJobChips`) | One calls the same hook |

## Inside `src/one/`

- **The border is a test** (`tests/oneBoundaries.test.ts`), and its messages say what to do instead: outside the folder only `OneMount.tsx` names it; inside it only `routes.ts` uses the router; no `localStorage`, no `useResizable`, none of the controls that write how Classic looks, no page of Classic.
- **One remembers for itself** in one object, `Prefs.one`, through `useOne()` and `setOne(patch)`. A preference shared on purpose, because it belongs to the library or to the sound, stands in `SHARED` of that test.
- **Every size comes from `geometry()`** (`one/layout.ts`), asked once per render by `OneScreen` and read with `useOneLayout()`. No part measures itself. Nothing changes size in the middle of a mix: `useDecksMode()` lets a controller that comes or goes wait, and `apply()` does it at once. With a controller the decks and the mixer only show; «Όλα τα κουμπιά» in the menu of its name (`Prefs.one.controls`) keeps their buttons, also at once.
- **`OneScreen` only puts parts in their places.** Its wrapper has no box (`display: contents`) and carries `data-one`, the look and its values; the main box is `role="main"`, not `<main>`, because the first `<main>` in the document stays Classic's for what watches it. Every part stands in a `OneRegion`, an absolute box with an error boundary of its own.
- **Pop-ups** open with `openPop` in the one `PopHost`: `role="group"`, so Space, the pads and the controller go on; One's own list keys ask `isPopOpen()`. An opener carries `{...opens(id, …)}` and no `aria-haspopup`; in a row the id names the row too (`fit:<track id>`), or a press on another row only closes the first. A word that opens a menu is a `WordMenu`: its menu holds the keys while it is open, as every menu of the app, and after a pointer the focus does not stay on the word.
- **Whole pixels** ([whole-pixels](whole-pixels.md)): `Word`, `Fit` and `KeyHint` round their width up, `WordMenu` and `useWholeMenu` a menu, `WholeParts` the strip of a track's parts; a pop-up has no animation. The set's column is today's: its pills, BPM and keys are as wide as their text, so sideways they stand on a fraction (y and height are whole; measured in WebKit on 2026-12-23 at 2300, 2301, 1440 and 1441 px, where every other box of the screen was whole). They are sharp because nothing there is a layer of its own: give none one.
- **One pane has the keys** (`one/keys.ts`): the one with the browse focus of `lib/browseTarget.ts` while it is registered, else the list. `useCurrentRow()` is its row, and ⌘1, ⌘2, a rating key, the controller's knob and the preview on an empty deck all mean that row. A pane registers once for as long as it is open, with functions that read what is current, and calls `paneChanged()` when its row changes. A closed set is unmounted, so nothing lands on it. The toasts take no key of their own (`NO_TOAST_KEY` in `AppShell`, since 2026-12-25): sonner's default ⌥T unfolded the pile, took the focus and stopped the toasts' clocks, and ⌥T is «δοκιμή» here while a deck holds a track.
- **Every load and «Αφαίρεση» goes through `one/loadDeck.ts`**, which refuses a missing file, a playing deck, a deck in a transition and any live mix or preview, at the moment it acts. The controller's LOAD, the palette and the deck's own menu load as in Classic.
- **The decks** (`one/decks/`) draw what the hidden players publish (`lib/deckFace.ts`, four times a second) and read the place of a playing deck from `deckTransportOf(deck)` in the one frame loop (`frames.ts`), which stands still while nothing plays. Every box comes from `cells.ts` and counts from the corner of the box that holds it: `style={place(box)}`. Buttons send the controller's commands (`sendDeck`), pitch and seeks go through `pitchDeck` and `seekDeck`, so a deck that a transition holds refuses the mouse as it refuses the controller. No React state per frame, and a knob or fader renders itself alone.
- **Whatever is held lets go** on up, cancel, blur, lost capture and when the window loses the focus: CUE, FX, the bend.
- **After the mouse the keys are the pane's again.** On a button that opens something, on a knob or on a fader J, K, the ratings, I, O, C and the arrows would rest, so what is let go or closed after a press gives the focus to `activePane()`: `WordMenu` (`back`), `letGo` and `toPane` (`one/decks/controls.tsx`), `inPop` (`list/SourcePop.tsx`), `usePaneAfterMouse` round today's set column. After a key the focus stays. The pitch fader keeps it, since its arrows are finer than the mouse; letters and ratings pass there (`PITCH` in `keys.ts`), Home and End are still the list's, and Page Up and Page Down do nothing: Radix would throw a playing deck's tempo to the end of its range with them.
- **A fader's cap goes with the pointer from where it was grabbed** (`Fader`): Radix puts its middle under the pointer at the first move, and on a way as short as the pitch's that is up to 2 % of the tempo.
- **A canvas that draws while a deck plays has a layer of its own** (`OneMeter`). WebKit paints a small one into the page, and with it every number of the decks, at each step: 5 points of the main thread.
- **The list** (`one/list/`): `useListRows` takes an address and gives everything that shows, `arrange.ts` orders it (no rating moves a row that shows), `cursor.ts` keeps the current row. Of two playing decks «Μετά» counts from the one that started last, but only once it has played for 2 s (`STAYS_MS` in `fit.ts`): a tap on CUE is a start too, and each change asks for the numbers of the whole list. Listening on a row (`listen.ts`) sounds outside the decks and the recording, is never a play in the history, and ends when a deck plays.
- **In WebKit every row has a layer of its own** (`[data-one-line]` in `one.css`). Without it the Mac app paints all rows again at each step of a scroll and both waves wait: 50 ms a frame with 17 rows against 14. A row must therefore stand on whole pixels.
- **The search field** (`list/FindField.tsx`) shows a search in two parts: its filters as Greek chips, its words as text (`splitSearch`). The address keeps today's search text, so every filter of the Library works here.
- **The set is today's column** (`one/set/OneSet.tsx` round `SetSplitColumn`), and it writes what it writes in Classic. `addToSet()` runs one addition after the other, each to the set that was active at the press: the shared hook drops a second one silently while the first is out. While the column is closed an addition hands a running mix its new order itself.
- **The title bar** (`one/bar/OneBar.tsx`) lies over the window's strip and takes the pointer on its buttons only. Every place counts from an edge of the window. REC grows to the left inside a place of its own, so nothing moves and the second press lands on the stop. It asks for the running jobs, which are followed to their end from there.
- **Tests share one made-up page**, `tests/onePage.ts` (tree, selectors, focus, travelling events, frames, sizes). React was loaded before there was a page, so it hears a field when a key comes up in it: `at.type()`.
- CSS stands in `one/*.css`, and every selector begins with `[data-one`, `.one-` or `:root[data-one-glass]`, so that nothing reaches Classic.

## The see-through look (`one/look/`)

"I really tried hard for the transparency and the background... I love that style", and "I still want the solid as-is" (the owner, 2026-12-22): so there are two looks, and «Φόντο» in the title bar chooses. The see-through one was drawn for the dark theme; on the light one the screen stays solid.

- **Until he chooses, it takes after Classic** (`firstLook`): its background when that is one of the nine calm ones (`SCENES`), else Scanner, and as much see-through as its page has. The first choice stores the whole look in `Prefs.one.look`; from then on neither design changes the other's.
- **One value, `lv`, moves every surface** (`levels.ts`): `THROUGH` is what each lets through, `DIMS` how dark the scene is made under what is read there, and nowhere else. They reach the CSS as `--one-fill-…` and `--one-dim-…`; a ground in `look.css` takes no other strength. The Mac's material makes white behind the window a grey of 160 and nothing brighter (FullScreenUI, dark, measured on 2026-12-23: 33 and half of what is behind). Over that every quiet word keeps 4.5 to 1 up to `WHITE_FROM`, where «Φόντο» begins to warn; `tests/oneLook.test.tsx` works it out from the numbers and the inks.
- **From back to front:** the material; the ground of each pane (`Grounds`, only with the material: under the last row it keeps as little as under the head); one background of the app; the emblem; the panes with their dims; the lit edges; what is open. The panes are flat, and only what is open blurs.
- **`<html data-one-glass>`** stands while the look does, with `desktop` when the material is there, and then the body has no ground. Classic's `data-see-through` steps aside meanwhile (`useSeeThroughAside`), so none of its masks and thin fills act here.
- **Colours are set on the zones, never on the wrapper**, or today's set column would lose its own.
- **The scene is Classic's component, no copy:** `still` holds Scanner and Threads at their picture (the others show their still one), and `mood` gives Threads the colour and the height of the part that is heard, over 1.6 s, and every scene its brightness (`moodOf`). The part is that of the deck the list counts from. Classic passes neither.
- **The deck that plays is lit** (`DeckEdges.tsx`): A along the top of the decks, B along their foot. A canvas 64 px high draws at every second frame of the deck's loop, and of the light around it only the opacity moves.

## Before it ships: Classic is the same

After any change that touches both designs, and at the end of every stage: 21 of Classic's screens from two builds, the base and the new one, equal in every node, stored preference and pixel, and 17 of them again after a visit to One and back. The scripts and how to run them: `.omc/research/two-designs-2026-12-23/trial/README.md` (local, not in the repository). A picture that is missing is UNKNOWN, never a pass. Then `git diff -- frontend/src ':!frontend/src/one'` read line by line. One's own surfaces are measured in WebKit at 1x at even and odd sizes.

**Taking One out:** delete `frontend/src/one/`, `lib/design.ts`, `lib/onePrefs.ts`, `components/DesignRow.tsx`, `components/layout/OneMount.tsx`, their tests and the lines that name them. Stored `design` and `one` are then unknown keys, which the app carries and ignores. The plan: `.omc/plans/2026-12-23-one-screen-beside.md`.
