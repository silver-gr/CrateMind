# CrateMind performance and simplification implementation plan

**Goal** — Make large libraries, sets and bulk edits respond faster while removing duplicated code and preserving the DJ’s results.

**Architecture** — Reuse existing ordered reads and search filters first. Keep display work proportional to the rows or frames that actually changed. Keep calculation, rendering, storage and event lifetimes separate where they have different semantics.

**Stack** — Python ≥3.12, FastAPI, SQLModel, SQLite FTS5, React 19, TypeScript, Bun, Tauri 2 and Rust.

**Spec** — [Measurements, fixtures and acceptance criteria](../specs/2026-12-13-performance-and-simplification.md) at `1a6f7ac8`. P1–P16 refer to that document. S1–S16 refer to the November 14 – December 13 simplification review, mapped below. These are proposed changes. Nothing in this checklist has been implemented.

## Global constraints

- Only temporary fixture databases, generated audio and mock network responses. Use the existing pytest isolation. Never open the live dataset or DJ application files. Keep source audio untouched. No new dependencies, personal values, telemetry, migrations or releases.
- Preserve the 20,000-row cap, stable ordering, Greek copy, DJ and therapy behavior, app IDs and update policy. Keep desktop and web routes in parity. Leave concurrent Design Lab work alone.
- Before implementation recheck the branch, relevant repository guidance and affected files. Run the repository risk check before touching a listed hotspot. Keep work on separate files parallel. Serialize changes in shared files, especially `api.ts`, `Library.tsx` and `profileUpdates.ts`.
- For each item first add or run its characterization tests. Show the unnecessary work on the old path, make one change, rerun the same checks and inspect the diff. Use independent review and a separate Lore commit with before/after evidence for each accepted change. A behavior-only test can already be green before a cleanup.
- Paths in the tables are relative to the repository. Run named Python suites from `backend` with `uv run pytest tests/<file>` and frontend suites from `frontend` with `bun test tests/<file>`. Test names in the tables omit the common `tests/` directory.

## Review focus

| Failure mode | Required proof |
| --- | --- |
| Missing key, manual override, equal tempos or identical titles | P1 preserves every row reference and both sort directions. P3 preserves the eighth-place cutoff. |
| Two occurrences of the same track carry different notes | P2 retains both positions and notes, including through export and transitions. |
| A rating is undone after someone changed a note or removed a track | P4 restores only eligible fields and keeps search exact. P5 never resurrects a removed track or stale selection. |
| An old response lands after 501 changes or an earlier job observer wins | P5 covers both cached and displayed rows. P6 sends one completion and the right toast. |
| A background surface is hidden or its audio source changes | P12–P16 preserve visibility, redraw invalidation, meter lifetimes and audio continuity. |

## First delivery

P1 and P2 can run independently. P4 can start alongside them. P5 needs its own review because bulk profile events reach the decks, the editor and multiple lists. P3 and P6 are independent of these changes.

### P1 · Sort musical keys once per row

- [ ] In `frontend/tests/trackSort.test.ts` compare both directions with the existing comparator over a seeded fixture. Cover manual overrides, analyzed disagreement, missing key and BPM, exact ties and repeated objects. Assert `result[i] === expected[i]`, unchanged input, and `sortTracks(rows, null) === rows`.
- [ ] In `frontend/src/lib/trackSort.ts` keep `sortTracks(tracks: Track[], sort: SortState | null): Track[]`. Specialize only `key === "key"`. Compute `keyOrder(track)` and `effectiveBpm(track)` once per row, sort those values and return the original track references. Direction applies to key groups only. Tempo stays ascending even in the unknown-key group, with missing values last. No long-lived cache.
- [ ] Run `bun test tests/trackSort.test.ts tests/libraryGrouping.test.ts`. Check the 5k and 20k fixtures from the spec and compare all positions. Confirm the Library still prioritizes sound and server ordering, and keyboard navigation matches the table.

### P2 / S1 · Share ordered set reads

- [ ] Add `backend/tests/test_set_rows.py` with empty, repeated, sparse-position and orphan fixtures. Use a fresh session per read. Measure only the reader’s SELECTs. Assert each `(link.position, track.id, link.note)` matches the expected occurrence in order, with one query for empty and at most two for 100 distinct tracks.
- [ ] Move `ordered_rows(session: Session, set_id: int) -> list[tuple[SetTrack, Track]]` from `backend/app/services/gig_prep.py` to `backend/app/services/set_rows.py`. Use it in `gig_prep.py`, `gig_copy.py`, `backend/app/api/sets.py`, `set_reorder.py`, `set_transitions.py` and only the set branch of `export.py`. Drop the private router-to-router import. Keep `ids_in`, existing 404s, explicit selections and all-library name sorting.
- [ ] Run `uv run pytest tests/test_set_rows.py tests/test_gig_prep.py tests/test_set_order_proposal.py tests/test_set_transitions.py tests/test_sets_effective.py tests/test_export_names.py tests/test_export_rekordbox.py`. Compare ordered outputs and report any remaining endpoint queries separately.

### P3 · Fetch only the eight recent plays

- [ ] Extend `frontend/tests/deckHistory.test.ts` and backend search tests with more than eight tracks. Compare the selected IDs to the current full response after client sorting. Include a newest track last alphabetically, ties across positions 8–9, timestamps within a millisecond, null and expired plays, and an exact 30-day cutoff under a fixed clock.
- [ ] In `frontend/src/lib/deckHistory.ts` share limit 8 and use `played_recently:30 sort:-played`. Pass the HTTP limit in `frontend/src/components/library/ContinuePanel.tsx`. Keep the separate recent deck loads, deleted-track handling, refresh on analysis and error states. SQL uses queue order for equal timestamps. If sub-millisecond ordering differs from JS, resolve the boundary before shipping a cap.
- [ ] Run `bun test tests/deckHistory.test.ts` and the search ordering suite. Require the same ordered IDs, at most eight rows for the normal case and a response size proportional to those rows.

### P4 · Skip unchanged full-text indexes

- [ ] Extend `backend/tests/test_bulk_tagging.py` and `test_bulk_undo.py` with a counter on `dbmod.reindex_track`. Assert zero calls for an energy-only batch, dry run and no-op. Assert one per affected track when notes clear, tags change, or both change. Verify real FTS matches before and after undo, including a partial undo.
- [ ] In `backend/app/services/bulk_edit.py`, make `run_batch` test the actual notes delta or `diff.changed`. In `undo_batch` check restored notes or actual link/unlink lists. Test key presence so a clear to null counts. Preserve transaction boundaries, flushes, audit ranges, conflicts, removed-ID protection and changed counts.
- [ ] Run `uv run pytest tests/test_bulk_tagging.py tests/test_bulk_undo.py`. Count statements on 500 preindexed tracks in each direction and verify all 1,500 redundant index operations per leg are gone. Never remove search assertions to meet the count.

### P5 · Apply a batch to each Library list in one pass

- [ ] Add ordered event and identity fixtures in `frontend/tests/profileAnnounce.test.ts`, `bulkUndo.test.ts` and `libraryListCache.test.ts`. Test the same ID twice, null restoration, absent IDs, dry runs, tags only, failure, a selected row, a removed track and a fetch already in progress at 499, 500 and 501 patches. Assert legacy event detail and order, no new readback, original array on no match, unchanged row identities, and fresh values in both cache and visible list.
- [ ] In `frontend/src/lib/profileUpdates.ts` add `announceProfiles(changes: readonly ProfileUpdatedDetail[]): void`. In `api.ts` send ordered changes once for apply and undo. Preserve single-row events and exact detail for existing consumers. Distinguish legacy events already handled by batch-aware listeners on the event object, outside its detail. Do not rely on a global flag across nested dispatch. Preserve the separate tag notification.
- [ ] In `libraryListCache.ts` and `frontend/src/pages/Library.tsx` apply the patches in per-ID order via `patchTrackProfile`, copying each list at most once. Keep the selected detail’s full profile merge. Preserve scroll offset, total and stale metadata on both single and batch updates. Record the last 500 individual changes, preserving ticket order. Replay retained edits in one pass. Avoid storing 500 entire batches.
- [ ] If a pending fetch predates discarded changes, do not install its partially replayed return value in the visible Library. Retain the current rows and schedule a single fresh read for the still-active blank query. Cover superseded queries and unmounts. Recheck the existing caller at `Library.tsx:335–336`.
- [ ] Run `bun test tests/profileAnnounce.test.ts tests/libraryListCache.test.ts tests/bulkUndo.test.ts tests/bulkTagBar.test.tsx tests/taggingSplit.test.tsx`. Repeat P5 with the cache alone, the mounted Library and the tagging split. Inspect `TaggingQueue.tsx` separately for per-event maps. Measure deck and set updates, including repeated set occurrences, before claiming a UI-wide improvement.

### P6 / S2 · Give a background job one completion poll

- [ ] In `frontend/tests/bpmUpdates.test.ts` and `scanUpkeep.test.tsx` fake a running result then done. Expect two keyed reads total, one finish event and exactly one completion toast in addition to the existing start toast. Cover observer-first, dialog-first, late running replay, already-terminal starts, network retry, error, quiet on-load and Settings closing.
- [ ] In `frontend/src/lib/bpmUpdates.ts`, let `followAnalysisJob` return the active `Promise<Job | null>` when available. Share it per job ID and clear it on settlement. Keep one-time announcement ownership distinct from active promises. In `jobRun.ts` use the result for the toast. Handle a terminal starter explicitly. Preserve `claimAnalysisJob`, `JOB_STARTED`, quiet jobs and the existing toast ID. Keep unkeyed discovery, abortable page progress and the dialog’s completion callback independent. Sharing individual requests while leaving two timers running would still duplicate polls.
- [ ] Run `bun test tests/bpmUpdates.test.ts tests/jobPolling.test.ts tests/scanUpkeep.test.tsx tests/analyzeOnLoad.test.ts tests/tempoRanges.test.ts tests/libraryListCache.test.ts`. Count job-specific calls separately from the top bar’s latest-job discovery.

## Next independent changes

Each row is a separate task. Capture the old count or output first and rerun the named tests after the change. Use `backend/app/` for Python paths and `frontend/src/` for TypeScript paths in the tables.

| Task | Change and boundary | Acceptance check |
| --- | --- | --- |
| [ ] P7 · Moved tracks | In `services/relink.py` start `candidates` with a missing-track ID existence check. Return the existing four-field empty response when no track is missing. Leave matching and merge revalidation alone. | In `test_relink.py` expect one existence check, no fingerprints or full tracks for an all-present fixture. Verify missing-with-data, bad fingerprints, ±3 seconds, ambiguity and merge recheck. |
| [ ] P8 · Duplicate groups | In `api/duplicates.py` fetch links by group IDs and tracks by distinct IDs with `ids_in`. Assemble groups in descending ID order. Keep the existing taste lookup, member roles, absent references, empty groups, quality rules and canonical overlay. | In `test_duplicate_detector.py` compare complete payloads. Increasing from 1 to 250 groups must add no group-specific SQL round trips. No automatic selections or file actions. |
| [ ] P9 · Pinned chips | Add an optional pinned projection to the existing GET in `api/searches.py`. Return ID, name, query, pinned and sort order without counts. Type the projection separately in `lib/api.ts` and use it in `components/library/PinnedCrateChips.tsx`. | Extend saved-search tests and `pinnedCrates.test.tsx`. Expect one query and zero calls to `search.count` for zero or three pins. Default callers retain live counts. Preserve local name collation, ties, stale response handling and revision refresh. |
| [ ] P10 · Palette | In `components/CommandPalette.tsx` memoize only local track matching and ID lookup by rows, entries, trimmed text, open state, action page and local eligibility. | In `paletteCommands.test.tsx` and a mounted fixture, move the highlight 20 times without recomputing matches. Recompute on a fresh array or query. Keep duplicates, current deck guards, Greek matching and 200 ms fallback. |
| [ ] P11 · Energy Maps | In `pages/EnergyMaps.tsx` check the request ID before the 25 grid calls as well as after. Profile the remaining calls. Only pursue a scoped aggregate if it improves measured latency enough to justify an API change. | Supersede a deferred first batch and observe no stale grid calls. For an aggregate compare every cell against `test_count_within.py` and `energyMapAxes.test.ts` for both profiles, DJ zero, missing roles, untagged and scoped limits. Classify any new route. |
| [ ] P12 · Hidden Library views | Pass visibility through `components/library/LibraryViewHost.tsx` to `pages/CollectionGaps.tsx` and `pages/PhraseFinder.tsx`. Gate view-owned requests while keeping `lib/libraryViewKeep.ts` invalidations active. | Extend `libraryViewKeep.test.ts` with mounted request spies. Expect no new view-owned fetches while hidden, one normal refresh on stale return and no refresh on an unchanged return. Check focus, scroll, expiry and standalone use. |

## Playback experiments

Use generated fixtures, a browser trace and an isolated desktop preview when available. Run each experiment separately. Save allocation counts or frame times alongside output comparisons. Do not retain new cache state without evidence.

- [ ] **P13 · Static overview.** In `components/ui/SpectralOverview.tsx` draw the bitmap on rebuild, resize or invalidation. In `components/MiniPlayer.tsx` keep the moving DOM playhead and the fallback waveform’s progress behavior. Extend `overviewParts.test.tsx`. After the first draw, simulate 120 progress-only ticks and expect zero extra bitmap copies. Check seek, cue clicks, data revision, palette, theme, part changes, DPI and canvas restoration.
- [ ] **P14 · Meter reads.** In `components/MasterMeter.tsx` and `lib/audio/masterBus.ts` share raw peaks per active bus and animation timestamp. Preserve per-meter hold, decay, limiter display and cleanup. Extend `masterBus.test.ts` to require four analyzer reads instead of eight for two live meters with limiter, plus fresh values after sink, graph, context or timestamp changes.
- [ ] **P15 · EQ sweep.** Trace `lib/waveEq.ts` and `lib/waveEqTile.ts` before editing. If justified, precompute invariant band weights lazily per tile. Charge them to the lane budget. In `waveEq.test.ts` require byte equality across flat, kill, quiet and palette cases. Check tile eviction, zoom and revision changes. Drop the cache if frame time stays within run-to-run variation.
- [ ] **P16 · Optional FILTER rack.** Pass a filter-only construction option from `lib/fxRackHost.ts` through `lib/fxRack/fx-rack.worklet.js` to `lib/fxRack/core.ts`. Only omit capture and slicer state for a rack restricted to insert-free presets. Keep main capture through bypass and guard every reset, seek and preset path. Exercise `filterFx.test.tsx`, `fxRackHost.test.ts` and DSP tests at 44.1, 48 and 96 kHz. Require identical samples through Echo, Reverb, tails, stop and restart. Confirm zero extra rings on both filter nodes and unchanged main-rack pre-trigger behavior.

## Simplification work independent of performance

S1 and S2 are covered by P2 and P6. Each remaining row can ship separately. The first three rows are the smallest review units to run alongside the performance tasks. Avoid mixing mechanical edits into a benchmark comparison.

| Task | Files and intended change | Behavior to pin |
| --- | --- | --- |
| [ ] S3 · Route inventory | In `scripts/desktop/check_parity_inventory.py` use a constructor for method, path, owner and test reference. Derive shared profiles and method guard. | Compare all 140 ordered dictionaries to the baseline before deleting boilerplate. Keep independent validation, safety comments and the historical capture. Run `test_desktop_contract_inventory.py`. |
| [ ] S4 · Seven dialogs | Extract `useCloseOnNavigation(setOpen)` for About, FirstSteps, Glossary, ReleaseHistory, Settings, SetVideo and WhatsNew dialogs in `components/`. | Initial mount stays open, PUSH and POP close, REPLACE records the new key without closing. Test the actual transitions alongside `readingWindows.test.ts`. Keep Prep’s alias exception separate. |
| [ ] S5–S6 · Set Builder | In `pages/SetBuilder.tsx` replace the single-kind dialog with a boolean, drop the selection source tag and retire `setBuilderModal` in `lib/transitions/editorState.ts`. Separately reuse `lib/activeSet.ts` at all three fallbacks. | Replace the synthetic modal case with close-before-open coverage. Preserve saving guard, first-selection focus, matching set ID, URL precedence and deletion of the open set only. Run `setColumn.test.tsx`, `transitionEditorState.test.ts` and `activeSet.test.ts`. |
| [ ] S7 · Section colors | Use `partColour(kind, theme)` from `lib/sectionSpans.ts` in `components/WaveStripCell.tsx` and delete the local cache. | Both themes, unavailable CSS at first draw and unsupported color fallback in `waveStrip.test.ts` and `sectionStrip.test.tsx`. |
| [ ] S8 · Unused code | Recheck consumers of `lib/aggregate.ts`, the unused MiniPlayer and SetBuilder imports and `collectionAccountLabel`’s service argument. Remove dead callers’ argument calculations too. | Type check and run collection tests. Avoid unrelated old diagnostics and design-system exports. |
| [ ] S9 · Play sessions | Reuse the grouping rule of `services/dj_stats.py` in `services/collection_gaps.py`. Keep the readers’ different end times and deck rules. | Both fixture suites must agree at exactly 30 minutes and through overlapping plays. |
| [ ] S10–S11 · Desktop | Share the preference reader in `native/src-tauri/src/lib.rs`. Simplify `update_flow.rs` to manual or due-and-enabled with short circuiting. Independently remove the redundant preview branches in `scripts/desktop/build_native.py`. | Check manual throttling, switch reads, log suppression, platform gates, repair-only and wrong bundle ID. Run Rust tests and `test_build_native_identifier.py`. |
| [ ] S12 · Mix guard | In `lib/mix/mixSession.ts` combine set mode and `live`. Use the predicate in Next Up, Flow Finder, palette, Set Builder and track menu. | Read fresh state before and after asynchronous loads. Include null-ID Automix, exclude preview and stopping. Keep Sync’s wider rule. |
| [ ] S13 · Sound caches | Share the one-entry policy in `services/library_stamp.py` for similarity, hints and families. | One lock **per consumer** because hints call similarity. Preserve cached nulls, foreign database bypass and stamp-before-build. Run the three sound and rating suites. |
| [ ] S14 · Transactions | Share the immediate transaction wrapper across the three history writers, playlist import, plan creation, reorder copy and set deletion. | Reserve before reading, audit inside, roll back and re-raise on `BaseException`, refresh after commit. Inject a failed write. Keep custom busy handling out of the helper. |
| [ ] S15 · Recordings | Share discovery and local-minute conversion in `services/recording_review.py` and `services/set_video.py`. | Preserve both daylight-saving folds, active and symlink exclusions, legacy AAC fallback, numeric take order, distinct errors and response fields. |
| [ ] S16 · Deck samples | Share a snapshot reader for `lib/useNowPlaying.ts`, `usePlayHistory.ts` and `useSetClockDrift.ts`. | Keep independent timers, slot and playback IDs, null vs zero time, single-deck gain, tagging suppression, retries and hold thresholds. |

## Completion checks for implementation

- [ ] Run affected tests after every task. For the integrated branch run `uv run pytest` and `uv run ruff check` in `backend`, then `bun test`, `bun run build` and `bun run lint:js` in `frontend`. Keep the timing history if a test is variable.
- [ ] For backend changes run `python3 scripts/desktop/generate_schema_contract.py --check` and `python3 scripts/desktop/check_parity_inventory.py` from the root. For Rust changes run `cargo test` and `cargo clippy --all-targets -- -D warnings` in `native/src-tauri`. Mark unavailable platforms explicitly.
- [ ] Compare results against the spec, review changes independently, record exactly which checks ran and keep each accepted change reversible. No release, tag, push or live-library QA is part of this plan.
