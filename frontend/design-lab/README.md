# CrateMind Design Lab

Run `bun run lab` from `frontend` and open http://127.0.0.1:5186/. Check types with `bun x tsc -p design-lab`. The app and backend can stay closed. Only the lab server supplies the entry flag, temporary preference store and fixture responses. No production router or build entry imports this directory.

[Compare all six viewports](http://127.0.0.1:5186/compare.html) or open the [component gallery](http://127.0.0.1:5186/#gallery). Each comparison frame is an independent instance at 1440 × 900 or 1024 × 768. Use the top switch within one instance to keep the current search and deck while comparing.

Press `/` to search. Press Enter in the field to focus the list. Use J/K or the arrows to select, Enter to audition and Space to pause or resume. Clicking a waveform seeks to that point. Clicking the player title reveals its row, clearing filters only if necessary.

## Inventory before composition

| Source under frontend/src | Reusable surface | Boundaries |
| --- | --- | --- |
| pages/Library.tsx, components/library/ | PinnedCrateChipsView accepts saved searches and onApply. ViewHead, SmartChip and Kbd provide labels and controls. | The chip query editor lives inline. Use SearchField with a local text match and fixture filters. No history, saved edits or backend query parser. |
| components/TrackTable.tsx, lib/tableLook.ts, lib/tablePreferences.ts | Full virtual table with tracks, selectedId, onSelect, onPlay, onPlayAt, playedIds, matchKey and controlled sorting. Row heights 44, 52 and 64 px. The compact candidate variant is a different three-column table. | No controlled column widths, density or now-playing row prop. The lab seeds isolated preferences and keeps a separate current-track control. EmptyLibraryGate would read library state, so use EmptyState directly. |
| components/WaveStripCell.tsx, components/ui/Artwork.tsx | The real cells request covers, strips and section summaries. StatusBadge, SubstylePill, KeyPill and BandMeter render the DJ profile. | Serve only synthetic covers and waveform samples for the fixtures. No analysis, track detail or media routes. |
| components/MiniPlayer.tsx, components/ui/TrackWaveform.tsx, components/PlayerCues.tsx | Single-deck artwork, status, spectral overview, playhead, cue flags, seek range and remaining time. Use SpectralOverview with DetailWaveform, CueMarkers with TrackCue[], and lib/deckFacts.ts timing helpers. | No controlled MiniPlayer, detached transport or read-only rating strip. The lab composes display parts around a silent clock. No PlayerProvider, engine, MIDI, cue edits or audio files. |
| index.css, styles/deck.css, styles/primitives.css | Night/Solar Void surface, ink, action, status, meter and substyle variables. title-display, micro-label, micro-caption, font-mono, cm-overview-seek, cm-eq-bar. | Gallery swatches resolve live CSS values. --cm-bg, --cm-bg-2, --cm-panel, --cm-panel-2 and --cm-border separate surfaces. --cm-text, --cm-muted and --cm-faint set emphasis. --cm-cyan marks selection, playback and actions. --cm-blue, --cm-chartreuse, --cm-amber and --cm-rose mark status, history and the final 30 seconds. --cm-meter-ramp1, --cm-meter-ramp2 and --cm-substyle-ink feed the meters and substyle glyphs. Key and waveform colours come from lib/camelot.ts and lib/wavePalette.ts. |

The three layouts share search, filters, ordering, selection, transport and fixture data. The gallery shows independent specimens. Reload to restore the initial comparison.
