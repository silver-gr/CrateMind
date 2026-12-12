# CrateMind Design Lab

Run `bun run lab` from `frontend` and open http://127.0.0.1:5186/. Check types with `bun x tsc -p design-lab`. The app and backend can stay closed. Only the lab server supplies the entry flag, temporary preference store and fixture responses. No production router or build entry imports this directory.

## Connected mockups · December 13

[Open the screen map](http://127.0.0.1:5186/#studio/map) or [compare a screen at both widths](http://127.0.0.1:5186/compare.html#studio/library). The header in each original experiment now links to the map. The original layouts remain available at `#dense`, `#audition` and `#balanced`.

The map groups 47 clickable destinations by task. It covers the page destinations in `src/app/App.tsx`, all ten views from `src/lib/libraryViews.ts`, first run and major tools that normally appear in panels or dialogs. Redirects lead to their current destination. Both profile and provider-specific screens are available in the lab so they can be reviewed together. It does not reproduce each nested field, confirmation or platform-specific state.

| Start | Try | Design question |
| --- | --- | --- |
| [Αρχεία](http://127.0.0.1:5186/#studio/library) | Search with `/`, press Enter, move with J/K, then press Enter again. | Can you distinguish the selection from the playing track while the last rows stay readable? |
| [Αρμονία](http://127.0.0.1:5186/#studio/key) | Turn on neighbouring keys, open the six matches in the Library and add a track to the set. | Does a visual filter lead to the exact same results? |
| [Χτίσιμο set](http://127.0.0.1:5186/#studio/sets) | Rename the set, open a transition between tracks, save a new length, then return. | Can you find the same pair without reconstructing the selection? |
| [Προετοιμασία gig](http://127.0.0.1:5186/#studio/gig) | Check the first track in Prep, confirm cues and return to see the checklist change. | Can you fix a problem where it belongs and resume the original task? |
| [Ρυθμίσεις](http://127.0.0.1:5186/#studio/settings) | Change density, theme or waveform colours and return to the table. | Can you see what the setting changes without leaving the example? |

Cmd+K or Ctrl+K finds screens and tracks. Use the split icon for independent live previews at 1440 × 900 and 1024 × 768. Each frame has its own in-memory session. The comparison page changes both screens when you choose a new destination in its toolbar. Navigation inside a frame acts only on that frame.

### Implementation and limitations

- `studio.ts` holds the destinations and shared props. `StudioShell.tsx` owns the selection, playing track, silent clock, session ratings, prep confirmations and working sets. Hash links use the lab entry only. Leaving the studio or reloading resets the working session.
- The example screens reuse TrackTable, the search and key helpers, KeyWheel, BandMeter, SpectralOverview, the reorder view, playlist counts, chapter validation, settings sections, glossary entries and release history. The left menu groups related screens to keep the full inventory out of the way.
- The Library search supports fixture fields and the discovery views can pass exact result IDs. The sample planner uses energy, and reorder considers a single swap with pins and tempo/key checks. Neither uses backend scores. Sources, links, duplication, recovery, timing and file quality are illustrative. Decisions local to individual review panels can reset on navigation.
- Device setup, scanning, DJ-app access, mixing, REC, video, backup restore, USB and exports are previews. No media or native bridge is connected. MilkDrop uses still illustrations. The Settings mockup shows representative controls and links in each section.
- Run `bun test tests/designLab.test.ts` for fixture, route coverage and reorder checks. The lab typecheck is separate from the app build. Keep the fixture-only server, in-memory preference alias and Tailwind source boundary intact.

## Original layout experiments

[Compare all six viewports](http://127.0.0.1:5186/compare.html) or open the [component gallery](http://127.0.0.1:5186/#gallery). Each comparison frame is an independent instance at 1440 × 900 or 1024 × 768. Use the top switch within one instance to keep the current search and deck while comparing.

Press `/` to search. Press Enter in the field to focus the list. Use J/K or the arrows to select, Enter to audition and Space to pause or resume. Clicking a waveform seeks to that point. Clicking the player title reveals its row, clearing filters only if necessary.

Press `?` for the working lab shortcuts and `1` through `4` to jump to a cue. Try the Deck A match above the floating search, or group by substyle on the vertical bar. Substyle groups start folded, largest first. The list button returns to the flat table.

## Inventory after the December 12 layout changes

Compared with the first lab at `af6aef77`, using the app through `b241856f`. The table and single-deck controls compose the three experiments. The original experiments focus on one deck. The connected screens include a separate mixer preview. Native window material is outside the preview.

| Source under frontend/src | Reusable surface | Boundaries |
| --- | --- | --- |
| pages/Library.tsx, components/library/ | Floating Input, parseQueryChips, SmartChip, libraryPresets, PinnedCrateChipsView, deckMatchTerms and toggleTerms. | The inline form and player-connected DeckMatchFabs have no standalone view. The lab keeps the field visible, offers a fixture-backed subset of presets and omits scan and save. |
| components/TasteFilters.tsx, library/PanelTabs.tsx | StatusFilter, RoleFilter and BandFilter use the live ChoicePill, STATUS_LOOK and ROLE_LOOK. | The lab uses local query text. It never writes ratings. |
| components/library/LibraryViewSwitch.tsx, lib/libraryGrouping.ts | Vertical ChoiceSwitch, BarIcon and useIconPlay, groupTracks, initialFolding, foldedOf and flattenGroups. | The full switch requires app views. Only fixture groupings and supported panels appear on this rail. |
| components/library/LibrarySplitColumn.tsx, SetSplitActions.tsx | Real resizable frame, header, SetSelect, splitSetMenuEntries, SetStatsLine and compact TrackTable. | Available from 1040 px (560 + 480). Create, duplicate and rename are temporary until the panel unmounts. No arrangement, preparation, exports, deletion or mixing. |
| components/ShortcutsDialog.tsx, components/ui/KeyboardHint.tsx | ShortcutsDialogContent, TipWithKey and TipKeys use --cm-tip-overlay, --cm-tip-key, --cm-tip-text and --cm-tip-shadow. | Only shortcuts implemented in this workspace are listed. |
| components/TrackTable.tsx, lib/tableLook.ts, lib/tablePreferences.ts | Full virtual table with tracks, selectedId, onSelect, onPlay, onPlayAt, playedIds, matchKey and controlled sorting. Row heights 44, 52 and 64 px. The compact candidate variant is a different three-column table. | No controlled column widths, density or now-playing row prop. The lab seeds isolated preferences and keeps a separate current-track control. The lab supplies the fixture count via refreshLibraryState before mounting, so the real onClearSearch state needs no settings or catalog requests. |
| components/WaveStripCell.tsx, components/ui/Artwork.tsx | The real cells request covers, strips and section summaries. StatusBadge, SubstylePill, KeyPill and BandMeter render the DJ profile. | Serve only synthetic covers and waveform samples for the fixtures. No analysis, track detail or media routes. |
| components/MiniPlayer.tsx, components/ui/TrackWaveform.tsx, components/PlayerCues.tsx | Single-deck artwork, status, spectral overview, playhead, cue flags, seek range and remaining time. Use SpectralOverview with DetailWaveform, CueMarkers with TrackCue[], and lib/deckFacts.ts timing helpers. | No controlled MiniPlayer, detached transport or read-only rating strip. The lab composes display parts around a silent clock. No PlayerProvider, engine, MIDI, cue edits or audio files. |
| index.css, styles/deck.css, styles/primitives.css | Night/Solar Void surface, ink, action, status, meter and substyle variables. title-display, micro-label, micro-caption, font-mono, cm-overview-seek, cm-eq-bar. | Gallery swatches resolve live CSS values. --cm-bg, --cm-bg-2, --cm-panel, --cm-panel-2 and --cm-border separate surfaces. --cm-text, --cm-muted and --cm-faint set emphasis. --cm-cyan marks selection, playback and actions. --cm-blue, --cm-chartreuse, --cm-amber and --cm-rose mark status, history and the final 30 seconds. --cm-meter-ramp1, --cm-meter-ramp2 and --cm-substyle-ink feed the meters and substyle glyphs. Key and waveform colours come from lib/camelot.ts and lib/wavePalette.ts. |

The three layouts share search, filters, ordering, selection, transport and fixture data. The gallery shows independent specimens. Reload to restore the initial comparison. Run `bun test tests/designLab.test.ts` from `frontend` to verify the fixture filters.
