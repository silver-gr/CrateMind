---
paths:
  - "frontend/src/one/**"
  - "frontend/src/lib/design.ts"
  - "frontend/src/lib/onePrefs.ts"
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
- **Every size comes from `geometry()`** (`one/layout.ts`), asked once per render by `OneScreen` and read with `useOneLayout()`. No part measures itself. Nothing changes size in the middle of a mix: `useDecksMode()` lets a controller that comes or goes wait, and `apply()` does it at once.
- **`OneScreen` only puts parts in their places.** Its wrapper has no box (`display: contents`) and carries `data-one`, the look and its values; the main box is `role="main"`, not `<main>`, because the first `<main>` in the document stays Classic's for what watches it. Every part stands in a `OneRegion`, an absolute box with an error boundary of its own.
- **Pop-ups** open with `openPop` in the one `PopHost`: `role="group"`, so Space, the pads and the controller go on; One's own list keys ask `isPopOpen()`. An opener carries `{...opens(id, …)}` and no `aria-haspopup`; in a row the id names the row too (`fit:<track id>`), or a press on another row only closes the first. A word that opens a menu is a `WordMenu`: its menu holds the keys while it is open, as every menu of the app, and after a pointer the focus does not stay on the word.
- **Whole pixels** ([whole-pixels](whole-pixels.md)): `Word`, `Fit` and `KeyHint` round their width up; a pop-up has no animation.
- CSS stands in `one/*.css`, and every selector begins with `[data-one`, `.one-` or `:root[data-one-glass]`, so that nothing reaches Classic.

## Before it ships: Classic is the same

After any change that touches both designs, and at the end of every stage: 21 of Classic's screens from two builds, the base and the new one, equal in every node, stored preference and pixel, and 17 of them again after a visit to One and back. The scripts and how to run them: `.omc/research/two-designs-2026-12-23/trial/README.md` (local, not in the repository). A picture that is missing is UNKNOWN, never a pass. Then `git diff -- frontend/src ':!frontend/src/one'` read line by line. One's own surfaces are measured in WebKit at 1x at even and odd sizes.

**Taking One out:** delete `frontend/src/one/`, `lib/design.ts`, `lib/onePrefs.ts`, `components/DesignRow.tsx`, `components/layout/OneMount.tsx`, their tests and the lines that name them. Stored `design` and `one` are then unknown keys, which the app carries and ignores. The plan: `.omc/plans/2026-12-23-one-screen-beside.md`.
