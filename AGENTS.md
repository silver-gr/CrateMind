# Repository Guidelines

Guidance for every coding agent working in this repository. Claude Code loads `AGENTS.md` itself when a project has no `CLAUDE.md`, so this is the only entry file: do not add a `CLAUDE.md` or `.claude/CLAUDE.md` beside it (other agents then ignore it and warn).

**Where the detail lives.** This file holds what applies everywhere. Everything about one feature or one part of the code is in a rule file, `.claude/rules/<area>.md` (the index is below), whose `paths:` frontmatter lists the files it covers. Claude Code loads a rule by itself when it reads or edits one of those files. Every other agent (Codex, Gemini, …): before editing a file, run `rg -l '<file name>' .claude/rules` and read each rule it lists. A «see X» names a bold lead-in; `rg -n 'X' .claude/rules` finds it. Inside a rule, a later paragraph that says it replaces an earlier one wins.

**Keeping it small.** A new feature note goes into the rule whose `paths:` cover its files, or into a new rule with its own `paths:` (and a line in the index), never into this file. This file stays under 30,000 bytes (Codex reads only the first 32 KiB of it) and each rule under 30,000 characters. When a change replaces earlier behavior, rewrite the replaced paragraph in place instead of adding one that says it replaces the text above, so a rule never holds two versions of the same behavior.

## What this is

CrateMind is a local-first, single-user DJ intelligence layer. It scans a music library, lets the user attach **taste metadata** (energy/intensity/darkness/set role/status/substyle/…), finds duplicates, builds sets with a transparent recommender, plays two decks with a djay-style mixer and a Numark Mixtrack Platinum FX or Pioneer DJ DDJ-FLX4 controller (the FLX4 untried on the hardware), and exports artifacts (M3U8 / CSV / JSON metadata / Markdown).

**Data-safety invariant (the product's reason for existing):** CrateMind owns *taste metadata only*. It must never delete, move, or retag source audio, and never touches beatgrids or cue points in DJ apps, and never writes to, moves or locks DJ-app files. An opt-in import may read them: the library database from a private copy, and per-track analysis files in place, read-only. Scans are read-only; exports write to the configured output dir, never the source library. Duplicate detection flags groups for review and never auto-deletes. Treat any task that implies mutating the music library as a bug unless the user explicitly asks. Tests and QA must never touch real user data (the live dataset or djay files).

## Runtimes

- **Web (development):** FastAPI backend on `:8000` plus the Vite frontend on `:5173` (proxies `/api`). Both must run together. The web backend answers only to its own hostnames and refuses writes whose `Origin` is foreign (`app/web_guard.py`; `CRATEMIND_ALLOWED_HOSTS` adds exact hostnames). The Vite `/api` proxy vouches for pages it serves by rewriting their `Origin` (the public names in `CRATEMIND_DEV_FRONTS`, read from the environment or `frontend/.env.local` by `vite.config.ts`, `lib/devProxyOrigin.ts`).
- **Desktop:** Tauri 2 shell in `native/` with the backend frozen by PyInstaller as a sidecar (`backend/packaging/desktop.spec`, which bundles librosa/SciPy/numba for local BPM/key analysis; Essentia and provider jobs stay web-only). MIDI (the controller) is handled by the native shell and exists only in the desktop app. macOS preview build: see `docs/TAURI_DESKTOP_OPERATIONS.md`. An unsigned Windows x64 one-click installer (Velopack `Setup.exe`, per-user, no admin) and its update feed are built by `.github/workflows/windows.yml` on pushes to `windows-build` and on `v*` tags (tags also publish a GitHub Release). The updater: `desktop-shell.md`; hand links on desktop: `names-and-identity.md`; the CI builds and the signed DMG: `ci-and-releases.md`.
- **Shared library:** the web runner can use the desktop dataset folder via `CRATEMIND_DATASET_ROOT`; a dataset lease then allows only one app at a time.

## Build, Test, and Development Commands

Backend (FastAPI, Python ≥ 3.12, uv):

```bash
cd backend
uv sync
cp ../.env.example .env                            # set CRATEMIND_LIBRARY_ROOTS
uv run uvicorn app.main:app --reload --port 8000   # API docs at /docs
uv run pytest                                      # all tests
uv run pytest tests/test_search.py::test_name      # one test; -k <keyword> by keyword
```

Backend tests are hermetic: `tests/conftest.py` clears `CRATEMIND_*`, sets `NO_CRATEMIND_ENV_FILE=1` and points every data path (including djay sources) at throwaway temp paths. Keep it that way; never let a test resolve the developer `.env`, the live dataset or djay files. Its autouse `_background_work_ends_with_its_test` ends each test's background work before the next (it terminates the analysis children, empties the names queue and joins the job threads, the analysis monitor and the names dispatcher): work left running reached the next tests' databases through the shared engine and failed them now and then on rows they never inserted. A new kind of background thread that reaches the database must be joined there too.

Frontend (React 19, TypeScript, Vite 8, Tailwind v4, bun):

```bash
cd frontend
bun install
bun run dev          # :5173
bun test             # unit tests in frontend/tests
bun run build        # tsc --noEmit && vite build (also the type check)
```

Desktop schema/route checks after backend changes:

```bash
python3 scripts/desktop/generate_schema_contract.py --check   # regenerate without --check after a schema change
python3 scripts/desktop/check_parity_inventory.py             # every new route must be classified here
```

`.github/workflows/checks.yml` runs the backend tests, ruff, the two checks above, the frontend tests, the build, oxlint, the licence gate and the desktop shell's `cargo clippy` and `cargo test` on pushes to `main` and on pull requests, and a tag publishes nothing unless every check passes on the tagged commit. Do not widen ruff's or oxlint's rule sets without fixing what they find first. Pinned actions, media-tool hashes, the licence allowlist, the OSV scanner, the Windows proof and the update test kit: `ci-and-releases.md`.

## Architecture

### Backend (`backend/app/`)
Layered: `api/` routers → `services/` logic → `models.py` (SQLModel) + `db.py` (engine, FTS, backup). Routers mount under `/api` in `main.py`/`app_factory.py`. `config.py` is env-driven (`pydantic-settings`, `CRATEMIND_*` vars, `lru_cache`d settings; look settings up per call, never bind them at import).

- **`db.py`:** SQLite in WAL mode. `init_db()` is idempotent (tables, pragmas, the `track_search` FTS5 table). `backup_on_launch()` snapshots the database at most once per rolling 24 hours, and always before a pending schema upgrade when the library lives in a dataset folder; it keeps `backup_keep` bundles (default 3; on desktop the `cratemind-backup-keep` preference, exactly "1" to "7", set in Settings and read at launch by `config._apply_desktop_backup_keep`). When that daily snapshot fails for a full disk or a busy or unwritable backup folder, the library still opens with a warning; every other failure refuses the launch (see «When something goes wrong»). FTS is kept in sync manually via `reindex_track()` / `reindex_all()`: call these after any write that changes searchable columns.
- **`models.py`:** `Track` is the spine (`id` primary key, unique `absolute_path`); `quick_hash`/`full_hash`/Chromaprint `Fingerprint` give content identity. `TrackDJProfile` (1:1) holds the taste axes. Other tables: `Tag`/`TrackTag`, `DuplicateGroup(+Track)`, `DJSet`/`SetTrack`, `TrackPairNote` (transition memory), `PlayEvent`, `AuditLog`, `Job`, `SavedSearch` (Memory Crate), `track_cues`, `TrackBeatgrid` (one row per source: the djay import, and CrateMind's own detected grid), `TrackDownbeat` (user downbeat), `TrackStructure` (sections and phrase lines), `TagWrite` (`tag_writes`: the tag writer's record and undo bytes; `track_id` nullable, `ON DELETE SET NULL`). Any schema change needs the regenerated schema contract.
- Other single-purpose services: `scanner`, `metadata_reader` (mutagen), `ffprobe_reader`, `fingerprint`, `duplicate_detector` (exact hash, artist/title, and an audio pass through `fingerprint_match`: a NumPy Chromaprint decoder and same-recording match, thresholds measured in `.omc/research/duplicate-audit-2026-11-18`), `hashing`, `exporter_{m3u,csv,markdown}`, `backup`, `streaming`, `audit`, `audio_analysis` (BPM/key, run in a spawned child process; local-only on desktop).

Every other service, route and feature of the backend has its notes in a rule (see the index).

### Frontend (`frontend/src/`)
React + react-router. `app/App.tsx` maps the routes to `pages/` (Library `/library`, the start page; Artists `/artists`; «Χαρακτηρισμός tracks» `/tag` (the tagging page, `pages/TaggingQueue.tsx`); Set Builder `/sets`; play history `/history`; plus capability-gated collection pages). The retired pages' addresses redirect into the Library (most to a Library view through `ViewAlias`, `/dashboard` to its status drawer), and `/settings`, `/glossary`, the changelog and `/prep` open their windows over it. `lib/api.ts` is the single typed fetch wrapper (`req<T>`); `lib/types.ts` holds shared route-level types. A link to a page of the app is react-router's `<Link>`, never `<a href="/…">`: a raw anchor is a document load, which starts the frontend again, stops the decks and drops the Library list cache. An `<a>` is only for what opens outside the app's window and carries `target="_blank"` (`tests/inAppLinks.test.ts` fails on any other); the identity calibration report (a raw HTML page of the backend) is one, and is not offered on desktop, where the backend answers only the app's own webview. Tailwind v4 via the Vite plugin (config in `src/index.css`). `components/ui/` is the glass design system; `components/layout/` is the shell and sidebar.

Deck and mixer rules added on 2026-11-26 (with a switch off the decks must behave exactly as before; each was off by default until 2026-11-30, when the owner turned five defaults on in `DEFAULT_PREFS`: Auto Gain, «Η κυματομορφή ακολουθεί το EQ», «Προτεινόμενα cues από τη δομή», «Jog nudge όταν παίζει το deck» and «Τα κουμπιά FX διαλέγουν εφέ». A default reaches only an install that never saved its preferences, since any change saves the whole blob; a test of the off position must set the switch off itself): the deck rules in the index (`deck-engine.md` first).

Deck settings added on 2026-11-29 (Settings › Decks, `frontend/tests/deckSettings.test.ts`; each one's default is the behaviour before it, and must stay so): `deck-engine.md`.

### External tools
`ffprobe` (duration/codec/bitrate), `fpcalc`/Chromaprint (fingerprints) and `ffmpeg` (BPM/key analysis) are auto-detected on `PATH` and must degrade gracefully when absent; the desktop app bundles them.

## Rules index

Each file is `.claude/rules/<name>.md`.

- **Desktop and release:** `desktop-shell` (updater, quit-dialog icon, native QA probes) · `ci-and-releases` (checks.yml, Windows proof and test kit, hidden ids, release candidates, Mac updater archive and key, master_me, DMG window) · `docs-and-readme` (README, «Πρώτα βήματα», the Greek and English pairs)
- **Backend data:** `names-and-identity` («Καθαρά ονόματα», hand links, auto-link, exports and names) · `backups-and-errors` (restore, error handling, launch backup) · `artists` (artist key, collaboration EPs, genre research, LLM settings, genres by hand) · `taste-and-recommender` (recommender, «Αυτόματο» resolver, bands, old-field conversions) · `media-files` (tag writer, djay import, covers, AIFF) · `library-writes` (removal from the collection, bulk edit undo, bulk edit by field)
- **Analysis:** `beatgrid-key-structure` (grid, key, hand key, Traktor keys, structure, LUFS, MP3 timing) · `scan-and-analysis` (job worker, scan upkeep, skipped subfolders, fingerprints, relink, analysis on load) · `file-quality` (quality check, replace list) · `sound-similarity` (similar sound, rating hints, sound families) · `waveforms` (detail waveform, follow EQ, loop band, the list's mini waveform)
- **Sets and output:** `sets` (sets API, auto set, better order, set story, one active set) · `automix-and-set-mix` (automix, the Automix toggle, the split's mix bar) · `set-recording` (recording, YouTube package, recording review, deck log) · `play-history-and-stats` (history, deck rescue, DJ stats) · `exports-and-copies` (export folder, Rekordbox XML, music mirror, M3U import) · `gig-tools` (gig preparation, set clock, now playing, OSC out) · `search-and-lists` (search language, blank list, list cache and sizes, suggestions, «Ρώτα τη συλλογή»)
- **Decks:** `deck-engine` (stretch engine, master bus and limiter, quantize, key shift, pure play, crossfader, pitch, load settings, scrubbing and jog, meters, REC refusal) · `fx-rack` (rack, presets, sliders, FX buttons, FILTER with an effect) · `cues-and-prep` (preset cues, «Γρήγορη προετοιμασία») · `phrase-tools` (loop on a part, phrase sync, end-of-part actions, mix point helper, phrase meter) · `controller-and-pads` (pad modes, fast rating, held-back presses) · `deck-panel` (facts row, lanes' edges, knob, seek markers, deck menus, next-up strip) · `deck-structure-visuals` (lane view options, phrase blocks and part colours) · `dock-layout` (dock, its constants and placement, side columns, showing and hiding)
- **Shell and UI:** `top-bar` (every top-bar paragraph, update chip, theme switch) · `nav-bar-and-backgrounds` (nav bar, auto-hide, nav icons, page mark, backgrounds, About) · `see-through` (the Mac window material and its shapes) · `ui-conventions` (captions, boxes, search fields, insets, key caps and tooltips, dialogs, loading, status rings, sliding choices, list motion, scrollbars) · `ui-behaviours` (Escape, right-click, one action per click, WebKit quirks, animated numbers) · `windows-and-help` (first run, Settings window, «Πρώτα βήματα», help windows, «Τι νέο», glossary, shortcuts) · `transition-editor` · `command-palette` · `visuals` («Οπτικά», ProjectM background, separate window) · `milkdrop` (projectM engine, presets and their list)
- **Library:** `inspector-and-rating` (track card, rating panel, measured facts, offered statuses) · `library-views` (views, screen names, collection gaps, the Library bar) · `library-table` (rows, table look, sizes, play columns, reveal in the collection) · `library-panels` (floating controls, side panels, crates and sets, filters, drawers) · `library-split` (the set beside «Αρχεία», the rating part, split heads)

## Coding Style & Naming Conventions

Python: simple modules with focused service functions and FastAPI routers. Prefer `pathlib`, structured parsing, SQLModel models and explicit error handling. Keep side effects obvious, especially around scanning, exports and file access.

TypeScript React function components. Page components use PascalCase filenames, shared helpers use camelCase, and route-level data types belong in `frontend/src/lib/types.ts` unless they are local to one component.

The look is **Quiet Void** (since 2026-12-03; `DESIGN.md` §3–5 has the tokens and the rules, and `docs/DESIGN_PLAYBOOK.md` has the reasons behind each choice, the method for the next design change and the traps already found, so read it before changing tokens, type, icons or backgrounds): near-neutral opaque surfaces with hairlines, no glow and no glass at rest, the accents kept for action, selection and status, and a still CSS background by default. Type is three families with one job each (IBM Plex Sans for the interface, Literata only through `title-display` on page and window titles, JetBrains Mono for search tokens and deck readouts) on one scale written as classes: `text-2xs` 11, `text-xs` 12, `text-ui` 13, `text-sm` 14, `text-base` 16, then Tailwind's own; `text-legend` (10 px) is for instrument legends only (deck hardware, the transition editor, Gauge rings, the Energy map axes). Never write `text-[Npx]` outside the deck hardware files listed in `frontend/tests/typeScale.test.ts`, which also pins where `text-legend` may appear, the families and that icons (Tabler, outline, stroke 1.5 from `index.css` unless an icon is given its own `strokeWidth`) are imported only through `lib/icons.ts`. `cn()` knows the added steps are sizes (`lib/cn.ts`).

Captions, nested boxes, buttons, search fields, page insets, tooltips, dialogs, loading lines, status rings, sliding choices and list motion: `ui-conventions.md`.

All user-facing UI copy must be in Greek: labels, buttons, headings, tooltips, toasts, error messages and report text. Use English only when no Greek word is a good match, such as `beatgrid`, `downbeat`, `BPM`, `M3U8`, `tag` or `export`. Never show internal keys or English reason codes (`non_straight`, `missing`) to the user; map them to Greek text. **The words for the library** (the owner's, 2026-12-04; code names, routes and ids keep `library` and `collection`): the user's music as a whole is «η συλλογή» («Αφαίρεση από τη συλλογή», Settings › «Συλλογή», «Στήλες συλλογής»), never «βιβλιοθήκη»; the Library page (`/library`) is «Αρχεία» (neuter plural: «στα Αρχεία», «των Αρχείων»), found in the palette and the Settings search by its old name too; the Collections page (`/collections`) is «Πηγές», and an imported or CrateMind-made collection inside it is a «λίστα» («Νέα λίστα CrateMind», «Προέλευση λιστών»); the nav's third group is «Διαχείριση». Kept as the other apps say them: «η συλλογή του Traktor», «η βιβλιοθήκη του djay». The name engine's «συλλογή» for a compilation album also stays.

## Testing Guidelines

Backend: `pytest`, files named `test_*.py` in `backend/tests/`. Add tests for scanner idempotency, parser behaviour, duplicate safety, recommender scoring, exports, data-safety guarantees and API regressions; build fixtures by hand, never from personal data. Frontend: `bun test` for pure helpers in `frontend/tests/`, and `bun run build` for type/build validation. `tests/setup.ts` (the preload in `bunfig.toml`, since 2026-12-10) fakes Vite's worklet, worker and virtual imports for every file: bun runs the files in the file system's order, which differs between machines, and a CI run failed because five files relied on another file having faked them first. A test must not rely on what another file left in a store (a mix session, the last playing deck): it sets or resets it itself.

A check that cannot measure reports UNKNOWN, never a pass: a test, harness, QA script or CI gate that finds no input, no tool or no data says so (a skip with its reason, a non-zero exit, «UNKNOWN» in the report) instead of passing quietly, and a report never counts it as checked. Every pair this file says must stay in step (a backend function and its frontend twin, such as `services/tempo.py` and `lib/tempo.ts` or `musical_key.py` and `camelot.ts`, or one constant in two files) gets a test that feeds both sides the same vectors or compares the two values, so a change to one side fails until the other follows; add it with the pair. Shared vectors for twins live in `backend/tests/fixtures/twins/` (tempo, octave fold, MP3 heads); the recommender's golden file feeds the reason translation, `midi.rs` is read as text for the telemetry keys, and `test_search_docs_twin.py` keeps `docs/SEARCH_SYNTAX.md` and `search.py` in step (its `NOT_YET_DOCUMENTED` list only shrinks).

## Commit & Pull Request Guidelines

History uses imperative, intent-style subjects such as `Add CrateMind v1.1...` with concise bodies explaining backend/frontend impact, data-safety and tests. Follow that pattern; include constraints, rejected alternatives and tested/not-tested notes when useful. PRs should summarise user-visible behaviour, data-safety impact, commands run, and screenshots for UI changes.

**Attribution:** a commit made by Claude keeps its `Co-Authored-By: Claude … <noreply@anthropic.com>` trailer, and the `Claude-Session:` line when the harness gives one: the owner uses it to tell Claude's work from other agents' (his rule, confirmed 2026-12-03). Other agents add no attribution line of their own.

**Post-feature commit & desktop rebuild:** After completing a feature or non-trivial fix (not minor tweaks), commit the session's changes and rebuild the local macOS preview app from that commit via `.omc/build-from-clean-copy.sh <commit>` — **only if CrateMind is not currently running** (check `pgrep -f 'cratemind-native|cratemind-backend'` first; the script also refuses to overwrite a running app and exits 3/4 if open). If the app is running, leave the rebuild to the user and mention it.

## Versioning & Releases

- SemVer (minor = features, patch = fixes). Since 1.0.0 (2026-12-13) `docs/COMPATIBILITY.md` says what every 1.x keeps.
- **Never change the hidden ids** the shipped app keeps (the identifier `gr.x3lixi.cratemind.preview`, Velopack's `CrateMind.Preview`, `CrateMindPreview.exe`, the executables and the preference keys) **or the Mac updater's public key**: either change strands every installed app. The full list, its CI check, release candidates and the updater archive: `ci-and-releases.md`.
- `CHANGELOG.md` follows the x3lixi format (Keep a Changelog): `## [X.Y.Z] - YYYY-MM-DD — headline`, a summary, then Added/Changed/Fixed with bold lead-ins, `---` between versions. User-facing English, with Greek UI labels in «».
- Bump every version location with `python3 scripts/version.py set X.Y.Z`, never by hand (`show` and `check X.Y.Z` verify).
- Release = commit "Release X.Y.Z" containing the changelog entry, then an annotated tag `vX.Y.Z`. Push the tag only with the user's OK: CI builds the Windows installer, the Mac DMG and the Mac updater archive and publishes a GitHub Release with that changelog section as notes (public download, no login). The release notes and README must be in Greek: once CI has published, replace the notes with a Greek version of the section (`gh release edit vX.Y.Z --notes-file …`, laid out like v0.5.1: summary, update notes, «Νέα» / «Αλλαγές» / «Διορθώσεις», «Αρχεία»). That release's `releases.win.json` and full `.nupkg` are the Windows update feed and its `latest.json` and `CrateMind-mac-arm64.app.tar.gz` the Mac's, so every installed app picks the release up; never mark a release as a prerelease unless it should stay hidden from updates.
- Licence: GPL-3.0-only (`LICENSE`, since 2026-11-24). Every new package, vendored file, font and media tool must be GPL-3 compatible: run `python3 scripts/third_party_licenses.py --flags` after adding one. `stage_resources.py` writes the bundle's `NOTICES.txt` and `licenses/` (all licence texts, source links of the media tools). React Bits components are used with their author's permission (`frontend/public/licenses/react-bits-permission.txt`). projectM (LGPL-2.1, the MilkDrop engine, a vendored WASM in `frontend/public/projectm/`) keeps its LGPL and needs its source tarball attached to every release that ships it (see «MilkDrop στα «Οπτικά»»).
- The Maximizer's engine (master_me, GPL-3) ships in the app since 1.0; where it lives and how it is rebuilt: `ci-and-releases.md`.

## Safety & Configuration

Configure library roots in `backend/.env` from `.env.example`; keep local databases, backups, `.env` files and media paths out of commits. Never point a runner or a test at the retired `backend/data/*.sqlite` databases.

**Personal values stay out of the tree** (since 2026-12-07, question 40; `tests/test_likes_album.py`): never write a personal album name, account id or user name into code, tests or docs. The identity matcher's 2-point provenance bonus (`identity_matching.score_candidate`) is given only when a local file's album tag equals the setting `CRATEMIND_LIKES_ALBUM` (`config.likes_album()`, looked up per call; empty by default, which means no bonus) and the other side is a SoundCloud record. The web runner and the reconciliation scripts read it from `backend/.env`; the desktop backend reads no .env, so there it is the optional `"likes_album"` key of `desktop-config.json`, which `desktop_runtime/config.configure_environment` passes on (set by hand, no Settings control). `reconciliation/clean_working_library.py` takes `--likes-album` and `reconciliation/preview.py` takes `--soundcloud-account-id` (or the same environment variables), and each refuses to run without its value. An empty setting moves only suggestions on the next scan, never accepted links or ledger rows. A test that measures the bonus sets the variable itself (conftest clears it) and clears `get_settings`. Git history still holds the old text.

**Docs:** the README, «Πρώτα βήματα», `docs/FEATURES.md` and the other user-facing documents come in Greek and English pairs, and a change to a feature, a Greek label or a limit they name updates both in the same commit: `docs-and-readme.md`.

## Codebase Intelligence (Repowise)

The repo is indexed by Repowise (MCP tools plus the `repowise` CLI; a post-commit hook runs `repowise update`). Its generated `.claude/CLAUDE.md` is switched off with `editor_files.claude_md: false` in the local `.repowise/config.yaml`; this section carries the guidance that file held.

- **Entry points:** `backend/app/main.py`, `backend/app/desktop_runtime/bootstrap.py` and `server.py`, `backend/app/library_exchange/cli.py`, `frontend/src/main.tsx`, `frontend/src/app/App.tsx`.
- **Hotspots** (bug-fix history and churn): `backend/app/services/djay_import.py` and `tests/test_djay_import.py`, `frontend/src/components/MiniPlayer.tsx`, `frontend/src/components/DeckScrollWaveform.tsx`, `frontend/src/pages/SetBuilder.tsx`. Run `get_risk` before editing them.
- **Which tool:** `get_answer` for one how/where/why question; `get_context` for a triage card on files, modules or symbols (`include=["skeleton"]` for a whole file, `["callers"]` or `["decisions"]` for depth); `get_symbol` only as a follow-up for an id a prior response named; `search_codebase` for identifiers (a hit whose `sources` are `[fts]` only has no semantic agreement, so verify it); `get_why` before a refactor or a pattern divergence; `get_change_risk` before committing a multi-file change; `get_health` to self-check the files you touched; `get_overview` once, in an unfamiliar area.
- **Pre-edit, not instead-of-edit:** the tools decide which files to read; still Read a file before editing it. Bytes marked `verified: true` need no re-read. An empty `callers`/`used_by` comes with a `*_basis`; read it before concluding nothing calls a symbol.
- **Record a decision you reasoned out:** `repowise decision add --agent <your slug> --title T --decision D --rationale '<why>' --affects <path>` (it lands as a candidate; accept with `repowise decision confirm <id> --agent <your slug> --evidence <commit|file>`).

<!-- REPOWISE_DISTILL:START — Do not edit below this line. Auto-generated by Repowise. -->
### Output Distillation

- Prefer `repowise distill <cmd>` for noisy commands — test runs, builds, `git status`/`log`/`diff`, searches, file listings. It runs the command unchanged (exit code preserved) and prints a compact, errors-first rendering; every error line survives.
- Output may contain a marker like `[repowise#a1b2c3d4e5f6: 230 lines omitted (~6.1k tokens); restore: repowise expand a1b2c3d4e5f6]`. The omitted content is fully preserved — run `repowise expand <ref>` to retrieve it, or `repowise expand <ref> -q <regex>` for just the matching lines.
- Never re-run a command to see omitted output; expand the marker instead.
- For structure-level questions about a large indexed file ("what's in here", "which function handles X"), `get_context(["path"], include=["skeleton"])` returns the file with bodies elided — every signature plus the bodies of the most central symbols — at a fraction of the cost of a full Read.
<!-- REPOWISE_DISTILL:END -->
