# CrateMind Design Lab

Run `bun run lab` from `frontend` and open http://127.0.0.1:5186/. Check types with `bun x tsc -p design-lab`. The app and backend can stay closed. Only the lab server supplies the entry flag, temporary preference store and fixture responses. No production router or build entry imports this directory.

[Compare all six viewports](http://127.0.0.1:5186/compare.html) or open the [component gallery](http://127.0.0.1:5186/#gallery). Each comparison frame is an independent instance at 1440 × 900 or 1024 × 768. Use the top switch within one instance to keep the current search and deck while comparing.

Press `/` to search. Press Enter in the field to focus the list. Use J/K or the arrows to select, Enter to audition and Space to pause or resume. Clicking a waveform seeks to that point. Clicking the player title reveals its row, clearing filters only if necessary.

Press `?` for the working lab shortcuts and `1` through `4` to jump to a cue. Try the Deck A match above the floating search, or group by substyle on the vertical bar. Substyle groups start folded, largest first. The list button returns to the flat table.

## Inventory after the December 12 layout changes

Compared with the first lab at `af6aef77`, using the app through `b241856f`. The table and single-deck controls compose the three experiments. The scrolling two-deck lanes, mixer, native window material and application navigation stay outside the lab.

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
