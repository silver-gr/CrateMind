---
paths:
  - "backend/app/api/mix_debrief.py"
  - "backend/app/services/mix_score.py"
  - "backend/app/services/mix_reports.py"
  - "backend/app/services/mix_written.py"
  - "backend/app/services/mix_notes.py"
  - "frontend/src/components/MixWritten.tsx"
  - "frontend/tests/mixMetrics.test.ts"
  - "backend/tests/fixtures/twins/mix_debrief.json"
  - "backend/app/services/mix_log.py"
  - "backend/app/services/mix_backup.py"
  - "backend/tests/test_mix_debrief.py"
  - "frontend/src/lib/mixCapture.ts"
  - "frontend/src/lib/mixObservation.ts"
  - "frontend/src/lib/mixSamples.ts"
  - "frontend/src/components/MixRecordSetting.tsx"
  - "frontend/src/components/MixDebriefDialog.tsx"
  - "frontend/src/lib/mixDebrief.ts"
  - "frontend/tests/mixDebrief.test.tsx"
  - "frontend/tests/mixCapture.test.ts"
  - "backend/app/api/history.py"
  - "backend/app/api/deck_rescue.py"
  - "frontend/src/lib/usePlayHistory.ts"
  - "frontend/src/lib/playHistory.ts"
  - "frontend/src/pages/PlayHistory.tsx"
  - "frontend/src/lib/useDeckRescue.ts"
  - "frontend/src/lib/deckRescue.ts"
  - "frontend/src/lib/openWindows.ts"
  - "backend/app/services/dj_stats.py"
  - "frontend/src/pages/DjStats.tsx"
  - "frontend/src/lib/djStats.ts"
  - "backend/tests/test_dj_stats.py"
  - "frontend/tests/djStats.test.tsx"
  - "backend/tests/fixtures/desktop_parity/acceptance.json"
  - "backend/tests/fixtures/twins/play_sessions.json"
---

# Play history, deck rescue and DJ stats

- **`api/history.py`:** play history over `play_events` (`deck`, `ended_at`, `played_seconds` are set only for recorded plays; `played_at` is the start). `GET /history` pages newest first on `(julianday(played_at), id)` with a `before_id` keyset; recording a play bumps `play_count`/`last_played_at`, deleting plays lowers them again; save-as-set builds a `DJSet` in play order.

- **`api/deck_rescue.py`:** deck rescue, the decks' last state as one JSON file in the catalog's cache folder (`<catalog folder>/cache/deck-rescue.json`, replaced atomically; a file, not a table, so there is no schema change and nothing in backups or exchange bundles). GET answers null for a missing, unreadable, other-version or over-24-hour file and never deletes it; the page writes it and deletes it. `deck_playing()` reads the same file (fresh and both decks loaded) so that `analyze_all` waits between tracks while a two-deck set plays (`audio_analysis._after_decks`).

Play history: `lib/usePlayHistory.ts` (mounted in AppShell) records a play once a track has been audible on a deck for 30 s, never while `/tag` is open (pure logic in `lib/playHistory.ts`), and `pages/PlayHistory.tsx` (`/history`) lists the sessions. Deck rescue: `lib/useDeckRescue.ts` (mounted in AppShell) saves the decks and the mixer every 2 s while they change, deletes the file when both decks are ejected, and on a start that finds a snapshot offers to bring the decks back paused (pure logic in `lib/deckRescue.ts`; the question carries the restore arrow in a cyan tile, names each deck's track in the deck's colour, and waits, unanswered, while the Settings window or the command palette is open, since a toast cannot stand under a modal: `anyWindowOpen` in `lib/openWindows.ts`); the seek and the loop are applied on the deck's `loadedmetadata`, through `deckTransportOf`, with no edits in `MiniPlayer.tsx`.

- **«Στατιστικά DJ»** (since 2026-12-09, night lane; `backend/app/services/dj_stats.py`, `GET /api/history/stats` in `api/history.py`, `frontend/src/pages/DjStats.tsx`, `lib/djStats.ts`; `backend/tests/test_dj_stats.py`, `frontend/tests/djStats.test.tsx`): a Library view (id `stats`, DJ profile only, `usesQuery: false`; old-style address `/dj-stats`, a `ViewAlias`, hidden in therapy through `THERAPY_HIDDEN_ROUTES`, in the palette and the Mac «Οθόνες» menu by that address, and a screen of its own in `backend/tests/fixtures/desktop_parity/acceptance.json`) that reads the play history and writes nothing. It counts only plays a deck recorded (`play_events.deck` set; older rows logged without a deck, a set marked as played at one moment among them, are counted apart and named in the subtitle), and reads times through SQLite's `julianday`. **Sessions are the history page's rule twice** (`dj_stats.group_sessions` and `groupSessions` in `lib/playHistory.ts`: by (start, id), a new session when a play starts more than 30 minutes after the running maximum end; in the vectors a play's end is `ended_at`, else start plus `played_seconds`), fed the same vectors in `backend/tests/fixtures/twins/play_sessions.json`. **The statistics feed that rule the end of what was heard** (`dj_stats.heard_end`: never later than start plus `played_seconds`), because `ended_at` is the last moment heard (`lastHeardAt`), which after a deck was paused for hours lies hours on: on the owner's copy 39 plays did so, «Ώρες στα decks» read 79.2 h for 55.9 h heard and the longest session 9 h 12′ for three plays. So a deck paused over 30 minutes ends a session here and not on the history page (65 sessions there, 74 here), and the hours, the session lengths, the BPM curve and the energy positions count no pause (`tests/test_dj_stats.py::test_a_paused_deck_counts_no_pause`). Times are rounded to the millisecond after `julianday`, as the twin's are, or a start exactly 30 minutes after an end could fall a hair over the gap. Placeholder artists come from `artist_intelligence.PLACEHOLDER_ARTISTS` (its shown names) and `names_show.UNKNOWN_ARTIST`, never a second list. The payload: totals (hours are the sum of session spans, since two decks overlap), sessions and hours by month (the machine's own zone; a session counts in its start's month), the most played tracks, artists (the shown artist after `canonical_library.overlay`, placeholders left out) and sub-genres (the track's own, else the artist's confirmed one) for 30 days, 365 days and all, the median BPM by minute of session with its quartiles (the track heard at each minute's middle is the covering play that started last; a tempo under 95 is doubled; the view draws only minutes at least three sessions reached, `MIN_CURVE_SESSIONS`), the Camelot move between consecutive plays of a session (same, adjacent, relative, other, unknown; a track loaded again is no move), the BPM jump in 2 BPM bins clipped at ±20 (B taken at half or double only when that lands within 8% of A, so a half-time reading is no jump and a 3:4 jump stays far) with the share inside ±8%, the energy band by tenth of each session of three plays or more, and the ordered pairs played back to back at least twice. Two lists open a search with existing tokens: `status:approved,weapon never_played` and `plays:5+ sort:-plays` (their counts are `/tracks/count`; `never_played` reads `play_count`, which the deckless rows also raised). Charts are the page's own HTML and SVG (no chart library). Measured on a copy of the owner's 2026-12-08 backup (775 plays, 690 with a deck, 4,365 tracks; no identity library in the copy): one compute takes about 50 ms warm and 200 to 290 ms on the first call (imports), so there is no cache. Render-tested under bun and seen in headless Chromium on a synthetic library only; not seen in the Mac app or on the owner's real history in the app.

**Since 2026-12-14** «Πλήρης σελίδα» in the Library's «Ιστορικό» tab and the session menu's «Άνοιγμα στη σελίδα «Ιστορικό»» open the page's body in the set pane (`PlayHistoryBody embedded`), not `/history`; the page itself is unchanged. See «Full «Καλλιτέχνες» and «Ιστορικό» in the set pane» in `library-split.md`.

**Mix logging (20 December 2026).** «Καταγραφή μίξης» is off by default. The loaded preference and existing main-window dispatch arm a capture host alongside History. No new subscription, timer or write when off. Read the actual engine anchors on one clock, observe scheduled controls in the transition runner and retain the original PlayRecord identity for each load token. Do not send file names, paths, cues, audio or raw inputs. The primary file is versioned samples.jsonl under the dataset's mix-debrief folder, scoped by lineage, or a per-catalog sibling directory on web. Acknowledgements follow fsync. Durable sequence holes and incomplete tails remain visible. Never repair missing observations by holding the last value. Local backups include stable prefixes. Exchange and metadata export omit them.

**Mix measurements.** Rejoin the immutable records through acknowledged play ID, track, deck and UTC start, never through an earliest-page key. Session grouping uses actual History ends. One overlap requires both effective channel gains at or above 0.01 for at least 100 ms. Invalid positions, gaps, uncertain grids and unsupported timing paths retain their Greek reason. The digital timing gate uses independent stereo fixtures recorded through the master tap, with conservative 10 ms output bins. Recalibrate before widening timing eligibility. Only a current cached recording review on a uniquely matched pair can supply a LU value. No media read, job or probe.

**«Απολογισμός μίξης».** Both History layouts use the optional mix_logs projection from GET /history. It must not cause another background request. Resolve through a surviving member, group the complete History even on partial pages, and reuse the small closing directory of a log on a cold launch. Never delete logs when plays are deleted. The report names every affected group when confirming a physical file deletion, checks the revision again and preserves the plays. Detached logs can be removed under Settings › «Ήχος». Keep the per-session medians descriptive and expose missing reasons. The numerical report always works locally.

**«Γραπτός απολογισμός».** Only a configured provider offers this separate switch in «Μοντέλο AI». It starts off. Opening the report makes no provider request. Each send spends a five-minute server preview pinning the serialized Chat Completions body, destination, connection revision, dataset and scorecard. Send only measured numbers and display labels verified against the corresponding scanned tags on surviving play links. Omit fallback labels and path-like text. Never send a journal, media, identifiers or other sessions. Only POST /api/mix-debrief/write takes its own dataset operations before and after the network wait. Preserve web and desktop request guards. Validate the Greek exercises and their exact citations, then recheck the selected generation and journal revision inside the writer lock. Keep the labelled notes and measured snapshot together in scorecard.json, include them in local backups, exclude them from exchange and remove related entries when deleting any contributing log.
