# Tauri desktop operations

The desktop uses the existing React interface and shared Python services. Its bundled Python runtime, NumPy, librosa/SciPy, ffmpeg, ffprobe and fpcalc run locally. Desktop computes BPM/key locally, without providers, after a scan adds tracks and from Settings. The BPM review (provider comparison), Essentia and SoundCloud/Spotify acquisition, matching and provider review remain in the web application. Stored results remain available on desktop, and since 2026-11-30 a local file can be linked there by hand (and the link rejected or undone) with a SoundCloud or Spotify record already stored in the identity library: no provider request is made, and a link between two remote records stays in the web application. Optional artist enrichment still requires its configured service.

Window chrome differs per platform. On macOS the main window uses the native overlay title bar (traffic lights over the page's 32 px drag strip, moved down to its middle line) and the native app menu. On Windows the main window is borderless: the page draws the same strip with its own minimise, maximise/restore and close buttons, and there is no native menu (the sidebar and command palette cover its screens). The page may only drag the window, toggle maximise by double-click and, on Windows, minimise, maximise or close it (`native/src-tauri/src/security.rs`).

The legacy Deno application and its `desktop/` source were retired on 2026-10-29.
The supported Tauri host is in `native/`. Existing Deno databases, music and
backups remain in their original locations, including
`~/Library/Application Support/CrateMind`; source retirement does not migrate or
delete that data. The bounded Python importer below remains available. Its
schema evidence lives in `backend/tests/fixtures/deno_legacy/`; historical source
paths in the shipped contract identify those original bytes. Do not run two
writers against the same catalog. Implementation verification uses generated
fixtures, never a scan or conversion of the user's live library.

## Build and local verification

Run commands from the repository root unless a working directory is shown. Keep expensive commands sequential on machines with limited memory.

```sh
cd backend
UV_PROJECT_ENVIRONMENT=.venv-desktop uv sync --locked --python 3.13.18 --no-default-groups --group desktop
cd ../frontend
bun install --frozen-lockfile
bun test tests
bun run build:desktop
cd ..
python3 scripts/desktop/build_backend.py --self-test
python3 scripts/desktop/stage_resources.py --ffmpeg /absolute/path/to/ffmpeg --ffprobe /absolute/path/to/ffprobe --fpcalc /absolute/path/to/fpcalc
python3 scripts/desktop/verify_bundle.py --artifact native/src-tauri/resources
python3 scripts/desktop/smoke_installed.py --artifact native/src-tauri/resources
cd native
bun install --frozen-lockfile
CARGO_BUILD_JOBS=1 bun run build:preview
```

The build wrapper preserves the complete Python onedir, including framework symlinks that the macOS bundler would otherwise dereference. Local macOS builds use ad-hoc signatures for executable integrity; this is not Developer ID signing or notarization. The selected media binaries and their dependent libraries determine the supported OS floor. The currently inspected macOS resources require macOS 15. A preview is a local development artifact, not a signed public release.

Backend and host checks:

```sh
cd backend
uv run pytest
cd ../frontend
bun test tests
bun run build
bun run build:desktop
cd ..
CARGO_BUILD_JOBS=1 cargo clippy --locked --manifest-path native/src-tauri/Cargo.toml --all-targets -- -D warnings
CARGO_BUILD_JOBS=1 cargo test --locked --manifest-path native/src-tauri/Cargo.toml
backend/.venv/bin/python scripts/desktop/check_parity_inventory.py --runtime desktop-core
backend/.venv/bin/python scripts/desktop/generate_schema_contract.py --check
```

Native WebView checks use `scripts/desktop/native_qa.md`. `create_qa_fixture.py` creates only new temporary data and generated tones. Its separate provenance manifest records source hashes/mtimes. The installed artifact must be tested again after backend/frontend or bundled-resource changes.

## Windows installer and updates

`.github/workflows/windows.yml` builds the unsigned Windows x64 installer with [Velopack](https://docs.velopack.io). On Windows, `build_native.py` stops at the release exe (`tauri build --no-bundle`), so local packaging is three steps after the resources are staged as above (needs the .NET 8 SDK):

```sh
cd native && bun install --frozen-lockfile && bun run build:preview && cd ..
dotnet tool install -g vpk --version 1.2.161
python scripts/desktop/velopack_stage.py --exe native/src-tauri/target/release/cratemind-native.exe --name CrateMindPreview.exe --out build/velopack/app
vpk pack --packId CrateMind.Preview --packVersion "$(python scripts/version.py show)" --runtime win-x64 --packDir build/velopack/app --mainExe CrateMindPreview.exe --packTitle "CrateMind" --icon native/src-tauri/icons/icon.ico --splashImage native/installer/splash.png --framework webview2 --outputDir build/velopack/out
mv build/velopack/out/CrateMind.Preview-win-Setup.exe build/velopack/out/CrateMind-win-Setup.exe
python scripts/desktop/check_hidden_ids.py feed build/velopack/out/releases.win.json
```

**The name «CrateMind» and the hidden ids** (since 2026-12-06): users see «CrateMind» (`--packTitle`: the shortcuts and the Apps list; the installer file `CrateMind-win-Setup.exe`, renamed after `vpk pack`, which names it after the package id). Everything an installed app depends on keeps the preview's name: the package id `CrateMind.Preview` (the install folder `%LocalAppData%\CrateMind.Preview`, the `CrateMind.Preview-<version>-full.nupkg` files and the `PackageId` in `releases.win.json`, which installed apps match when they update) and the main exe `CrateMindPreview.exe` (the shortcuts point at it). `check_hidden_ids.py feed` fails the job when the feed names another package.

`velopack_stage.py` mirrors `tauri.conf.json`'s `bundle.resources` next to the exe, which is where `resource_dir()` points on Windows. Keep `vpk` and the `velopack` crate on the same version. `native/installer/splash.png` is rendered from `splash.html` (the command is in its header).

- **Install:** `Setup.exe` is one click, per user, with no admin prompt. It installs into `%LocalAppData%\CrateMind.Preview` (`current\` holds the app, next to `Update.exe` and `packages\`), adds Start Menu and Desktop shortcuts, and installs WebView2 only if it's missing. Uninstall from Settings → Apps. Install, update and uninstall never touch app data (`%AppData%\gr.x3lixi.cratemind.preview`) or the dataset.
- **Updates:** about two minutes after launch, the app checks the latest GitHub Release (`releases.win.json`; prereleases are ignored) and downloads a newer full package in the background. It installs only when CrateMind closes, after the backend has stopped; Velopack shows its progress window and doesn't restart the app. Startup auto-apply is off, so a second launch can't replace files under a running session. Before installing, the app re-extracts `Update.exe` from the verified package, because Velopack writes it in place and an interrupted write would break updates and uninstall.
- **Diagnostics:** `<app data>\logs\updates.log` covers the current launch, with lines like up to date / downloading / downloaded / repaired Update.exe / applying … on exit / deferred. At each launch the previous file moves to `updates.prev.log`, so the last session's exit outcome stays readable.
- **Relaunching during an install:** while Velopack's progress window is showing after a close, wait for it to finish before reopening CrateMind. The updater replaces `current\` and may stop a copy that was started from it in the meantime.
- **Testing an update without a release:** pack a second build with a higher `--packVersion` into its own folder. Then start the installed exe from one PowerShell session with `$env:CRATEMIND_UPDATE_TEST_DIR` set to that folder; only an existing absolute folder is honoured, so never set it with `setx`. Add `--qa-app-data <fixture>` so the test never opens the real library.
- **The proof in CI** (since 2026-12-06): the Windows job ends with `scripts/desktop/windows_proof.py`, which does exactly that on the runner. It installs the `Setup.exe` it just built with `--silent`, makes a fixture with `create_qa_fixture.py`, packs the same app as the next patch version (with a marker file) into a local feed, and starts `current\CrateMindPreview.exe --qa-app-data <fixture> --qa-run --qa-stay-open` with `CRATEMIND_UPDATE_TEST_DIR` on that feed. The start counts as proven when the fixture's `logs\cratemind.log` holds the Windows start line and the phases `backend-ready`, `cookie-confirmed` and `native-qa` (noted only after the main window loaded the backend's page), no `startup diagnostic`, and `native-qa-report.json` passes `authenticated_fetch` and `rendered_application` on `http://127.0.0.1:<port>`; the report's other probes are listed in the job summary but decide nothing. The update counts when `updates.log` says `downloaded <next>`, the app closes on WM_CLOSE, `current\` then holds the marker and a `sq.version` naming the next version, and the log says `applying <next> on exit`; the updated app is then started once more and must prove its start again. It refuses (UNKNOWN, exit 2, which fails the job too) off Windows, where CrateMind is installed or has app data (Roaming or Local), and when an input or `vpk` is missing. Its logs and report are the `windows-proof-evidence` artifact. The release job needs the Windows job, so a tag whose Windows build is not proven publishes nothing.

## macOS release DMG

The same workflow builds `CrateMind-mac-arm64.dmg` (the app `CrateMind.app`, the volume «CrateMind») on a `macos-15` runner (the same recipe as the Windows job, then `build:preview`, then `check_hidden_ids.py plist`, which fails the job unless the built `Info.plist` still says `gr.x3lixi.cratemind.preview` and `cratemind-native` and names the app «CrateMind» in `CFBundleName` and `CFBundleDisplayName`, then `hdiutil`) and the tag release uploads it next to the Windows files. With a Developer ID certificate in the job, `build_native.py` signs every nested binary, framework and the app with that identity, a secure timestamp and the hardened runtime (`native/src-tauri/macos-entitlements.plist` adds JIT and library-loading exceptions for the PyInstaller backend's numba/llvmlite). The DMG is then signed, notarized with `notarytool`, stapled and checked with `spctl`. Without the secrets, a push to `windows-build` still produces an ad-hoc DMG for a dry run; a `v*` tag fails instead of shipping it.

Repository secrets (Settings → Secrets and variables → Actions):

- `MACOS_CERTIFICATE_P12`: base64 of a `.p12` export of the **Developer ID Application** certificate with its private key (`base64 -i cert.p12 | gh secret set MACOS_CERTIFICATE_P12`). An «Apple Development» certificate can't be notarized.
- `MACOS_CERTIFICATE_PASSWORD`: the `.p12` export password.
- `APPLE_ID`, `APPLE_APP_PASSWORD` (an app-specific password from account.apple.com) and `APPLE_TEAM_ID`: for `notarytool`.

Locally, `CRATEMIND_MACOS_SIGN_IDENTITY="Developer ID Application: … (TEAMID)" bun run build:preview` produces the same signature; without it the build stays ad-hoc. macOS has no auto-update: users replace the app from a newer DMG, and app data and the library stay where they are. The Mac app only says that a newer release exists (a daily check with an off switch, `backend/app/services/update_check.py`, `frontend/src/lib/updateCheck.ts`).

## Bring existing web data into desktop

Enrollment is an explicit, stopped-source operation. Stop the source backend and all provider/reconciliation jobs first. Old Deno/source binaries cannot honor the new ownership lease. Never copy a live SQLite file without its WAL or replace databases underneath a running service.

```sh
cd backend
uv run python -m app.library_exchange.cli enroll \
  --catalog /absolute/path/to/original-catalog.sqlite \
  --identity /absolute/path/to/paired-identity.sqlite \
  --data-dir /absolute/path/to/web-replica
```

Omit `--identity` when that library has no identity partner. Enrollment copies the original DB/WAL files to private staging, verifies and initializes a new generation, and produces the initial `.cmexchange` archive. It preserves original database bytes and leaves a small enrollment marker beside them. Interrupted marker/pointer publication can be recovered by repeating the same enrollment command. Do not delete the source files or markers as an improvised retry.

Use the returned `CRATEMIND_DATASET_ROOT` and `CRATEMIND_PATH_MAPPINGS_FILE` for the normal web runner:

```sh
CRATEMIND_DATASET_ROOT=/absolute/path/to/web-replica \
CRATEMIND_PATH_MAPPINGS_FILE=/absolute/path/to/web-replica/web-path-mappings.json \
uv run uvicorn app.main:app --port 8000
```

Remove conflicting explicit `CRATEMIND_DB_PATH`/`CRATEMIND_IDENTITY_DB_PATH` environment overrides. The active pointer selects the exact paired generation. The source runner acquires an OS-backed ownership lease before importing database routes and holds it while jobs can still write.

In desktop Settings, import the initial `.cmexchange` and map its logical roots to this machine's music folders. The archive includes all library state, not audio. Source audio stays in its existing locations. Local mapping and display preferences remain per device.

The older JSON metadata import is a separate desktop-only adapter. It matches existing scanned tracks by path or unique hash, reports unmatched/ambiguous items, and preserves existing manual BPM choices. It does not replace complete library exchange or create/move audio files.

For a Deno-only library, the bounded adapter recognizes the shipped legacy schema,
copies only stopped source DB/WAL files into private staging, preserves IDs and
durable values in a new shared-schema generation, and produces a `.cmexchange`.
Unknown schemas/columns are refused. Original files are never opened for writing.

```sh
uv run python -m app.library_exchange.cli inspect-deno --source /absolute/path/to/deno/cratemind.sqlite
uv run python -m app.library_exchange.cli adopt-deno --source /absolute/path/to/deno/cratemind.sqlite --data-dir /new/isolated/deno-replica --require-stopped
```

The packaged executable offers the same explicit operator commands through
`--exchange-cli`, without an installed Python. On macOS its path is
`CrateMind.app/Contents/Resources/backend/cratemind-backend`; pass, for
example, `--exchange-cli adopt-deno` followed by the arguments above. This operator
entry is not exposed to webpage commands. Import the resulting archive in Settings.

## Serial two-way handoff

1. Finish edits/jobs in the active replica and export a complete `.cmexchange`.
2. Import into the other replica after previewing the lineage and local changes. Desktop supervises its own stop, fixed import helper and restart.
3. For the source web runner, stop the service and import through the shared CLI, then restart the same normal command.

```sh
uv run python -m app.library_exchange.cli export --data-dir /absolute/path/to/web-replica --output /safe/export/new-state.cmexchange
uv run python -m app.library_exchange.cli inspect --data-dir /absolute/path/to/web-replica --bundle /safe/export/returned-state.cmexchange
uv run python -m app.library_exchange.cli import --data-dir /absolute/path/to/web-replica --bundle /safe/export/returned-state.cmexchange --require-stopped
```

An idle running service still blocks CLI imports/previews. Keep exports outside music roots and internal dataset directories. Re-exporting unchanged state reuses the immutable snapshot identity and bytes. New revisions require a fresh destination if a file already exists with different content.

This protocol detects divergent edits; it does not merge simultaneous branches. Desktop's explicit “Αντικατάσταση με την εισερχόμενη έκδοση” first archives the complete local branch and keeps its rollback generation. The CLI equivalent requires `--replace-incoming --confirm-local-digest <digest-from-fresh-preview>`. Stale previews, incompatible schemas, changed archives and invalid lineage cannot be bypassed by confirmation.

Tags, cues, profiles, sets, play history, analysis/provider state, canonical decisions and collection edits travel together. Play logging and scans that write timestamps count as revisions. Pure reads and remapping an existing root do not. Desktop scans analyse the BPM/key of the tracks they add. Tracks that arrive through an import are not analysed automatically on either runtime; run “Μόνο νέα” BPM/key analysis for any that still lack values.

## Locations, recovery and rollback

Tauri supplies an app-owned data root. Python alone owns `active.json`, the active `datasets/<generation>/` pair and `exchange-state.json`. Per-device settings live in `desktop-config.json` and `preferences.json`. Media caches are scoped to the active generation. Bundled resources are read-only inputs.

The exchange directory retains immutable archives, previews and interrupted publication records. Normal archive retention is ten; the active baseline and conflict archives are protected. Generation directories are retained for rollback. Low-space errors preserve existing data. Do not manually replace active DB/WAL files or edit snapshot lineage to silence a conflict.

Recovery runs under the dataset lease before writers start. A failed import preserves the old active generation. For rollback, stop enrolled services and use an isolated verified previous copy; do not restart the retired original concurrently and call it synchronized. A manual active-pointer or retired-marker recovery requires an explicit data-recovery procedure and backup.

**Restoring a kept backup (in-app).** Settings › «Σύστημα» › «Αντίγραφα ασφαλείας» lists the bundles in `backups/` and offers «Επαναφορά…» on each. The request (`POST /api/backups/{name}/restore`, `backend/app/services/restore.py`) deep-verifies the bundle, takes a fresh verified bundle of the present library, pins it in `backups/pinned.json` (the prune never deletes or counts the pinned bundle; a later restore moves the pin) and writes `restore-intent.json` beside `active.json`; it then asks the shell for the same service restart the folder settings use. The next service start carries the intent out under the dataset lease, before `initialize_empty` and before any database is opened: the bundle is copied into a new `datasets/<generation>/`, upgraded and validated there as an exchange import is, the old generation's `exchange-state.json` is copied, and `active.json` moves to it. Only then are the other files of the old generation (`cache/`, `exports/`) moved over and its databases removed. Any failure before the pointer moves leaves the present generation untouched; the reason is in `restore-outcome.json` and the app shows it on its next start. A bundle holds the catalog and, when the library had one, the identity library, and exactly that pair is restored. Refused while a job, a names run or a recording is active; the web runner answers 501 but carries out a waiting intent when it opens the dataset.

The 2026-10-29 source retirement is separate from live-user cutover: existing
databases and installed copies are preserved. Implementation tests do not adopt
the user's live library. Windows, Linux, Intel Mac, distribution signing/notarization and clean-machine OS support require their own actual installer runs before being advertised as verified. The workflow file prepares validation; its presence is not evidence that CI ran.


## Playback leveling and limiting

Auto Gain and Audio Limiter are optional per-device preferences; Auto Gain is on by default since 2026-11-30, the Limiter is off by default. They are available in Settings → «Ήχος» and the player audio-settings popover. Both web and desktop use the same implementation. These controls change playback only; source audio files and tags are unchanged.

Auto Gain uses the track's integrated loudness and true peak, measured once with the existing FFmpeg tool (`ebur128` filter, read-only) and stored on the track (`loudness_lufs`, `loudness_peak_db`, `loudness_measured_at`; also the Library «LUFS» column and the `lufs:` search field). The analysis job's last phase measures every unmeasured track; a track played before that is measured on demand. A rescan that finds a different duration clears the measurement (a tag edit never changes it). The JSON files of earlier versions in `cache/playback-loudness` are no longer read. The target is −18 LUFS, gain is bounded to −24…+12 dB and capped by −1 dB true-peak headroom; a true peak above +6 dBTP is not believed and is ignored, a track at or below the −18 LUFS target is never turned down, and a measurement above 0 LUFS is served as unavailable (0 dB). Silence is never boosted. One measurement runs at a time; stale selected-track requests are canceled in the renderer and responses cannot change a newer track's gain.

The playback graph is source → steady normalization gain → optional stereo-linked sample-peak limiter → master volume. The limiter uses 5 ms lookahead, a −1 dBFS sample ceiling and 60 ms release. This is not a claim of reconstructed analog true-peak limiting. Disabling effects preserves the connected audible bypass. If worklet loading stalls for 1.5 seconds, is unsupported, or its processor fails, the player switches to a compatibility processor using the same stereo-linked DSP core. Readiness is reported only after an audio block has been processed. The compatibility path uses 1024-frame callbacks and adds buffering latency; native AudioWorklet remains preferred. Only failure of both paths displays an unavailable message and leaves the audible bypass operational.

Validation on 2026-10-27: native WKWebView loaded and processed the actual worklet; generated input peaks of 8 were limited to 0.891250908, with zero measured stereo ratio error. Six generated codec fixtures returned cached loudness measurements, with all seven source fixtures byte/mtime unchanged. Browser interaction checks verified Auto Gain gain/RMS, volume/mute, seeking, source-switch gain reset and bypass. The Ego Chromium test environment stalled AudioWorklet module loading. The compatibility processor was then verified in the actual browser: generated input peak 3.184810 was limited to 0.891250908; disabling restored the original level and re-enabling/seek preserved limiting. The shared core is tested identically for both processing paths. No heard-audio claim is made by these automated checks. Evidence is under local `build/desktop/audio-validation/`.


## DJ workspace controls

Space pauses/resumes the current deck, including after waveform seeking and cue-pad clicks. Number keys 1–8 jump to the matching pad; an empty number key never creates a cue. Text editing, open menus and dialogs keep their own keyboard behavior. In «Χαρακτηρισμός tracks» (`/tag`), 1–8 are reserved for the current player while a track is selected; rating controls remain available onscreen.

Eight pads are displayed as two rows of four. Click an empty pad to capture the current playhead, click an assigned pad to seek, and use its cog to edit its time/type/label or assign an existing cue. Clearing a pad assignment does not delete the cue. Pad numbers and colors are shared with the waveform and full cue list. Extra cues remain in that list. Assignments are device-local preferences referencing cue IDs; the actual cue records remain in the shared catalog/exchange. Timestamp edits do not reshuffle pads.

Set selection and New/Copy/Save/Export actions now live in the right sidebar; Save still writes a JSON backup and ordinary edits remain automatically saved. The background selection and the theme toggle sit in the top bar, right of the centre before the clock (also in the command palette and Settings > «Εμφάνιση»); the audio settings («Ένταση ακρόασης») open from the bar's centre. Quiet Void, a still CSS background, is the default since 2026-12-03 (before it Grainient · Neon Aurora for part of that day, Balatro, and Soft Aurora until 2026-11-27; a stored earlier default, saved with every other preference, moves to the new one once), and the list also holds Quiet Void · Drift, Balatro, Soft Aurora, Scanner, the Grainient, Iridescence and Prismatic Burst variants, Threads, Aurora, Prism, Waves, Heatwave and Line Spiral. Every renderer runs at most 30 frames a second. Motion respects both OS and app preferences, pauses while hidden, and falls back to static decoration after context loss. Only one background renderer is mounted. Upstream background notices ship in `frontend/licenses/react-bits.txt`.

2026-10-28 validation: 139 frontend tests, both frontend builds, browser pixel checks for all14 background/theme combinations and native WKWebView checks for the same14. Browser checks covered keyboard/editor guards, persistent pad time edits, overflow assignment, two-deck ownership, table/header geometry, all set actions and 1440px player layout. Native checks also verified persisted cue-pad layout and generated-codec playback. Test-only source files stayed unchanged. Evidence: local `build/desktop/dj-workspace-validation/`.


## Experimental VST3 plugin slots (Deck A, Deck B, Master)

A prototype with three VST3 plugin slots, one per deck and one on the master, for the macOS desktop app only. It is off at every launch and works in two-deck mode only. Each slot holds one plugin or none («Κανένα»); there are no plugin chains. The route is: each deck's output (after its fader and FX rack) → its own deck input on the master bus → a 4-channel tap AudioWorklet (Deck A and Deck B as two stereo inputs) → a shared 4-channel ring (SharedArrayBuffer, 65,536 frames, 1 MiB) → worker → WebSocket on `127.0.0.1` → the native 4-channel ring → the Deck A and Deck B slots, aligned to a common delay → their sum at unity gain → the Master slot → the default output device (cpal). The shared ring needs a cross-origin isolated page: whenever the shell runs the host, the backend sends `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. The tap falls back to a MessagePort to the worker when the page is not isolated, `Atomics.waitAsync` is missing, or the tap does not accept the ring within 1 second; «Μετρήσεις» → «Διαδρομή ήχου» shows which path is running. While it runs, the WebView's own output is disconnected. Auto Gain and the deck limiter still apply before a deck slot. The Maximizer (personal builds only) is taken out of the path while the slots run (the Master slot takes its place) and comes back after «Διακοπή».

How to try it: install VST3 plugins in `/Library/Audio/Plug-Ins/VST3` or `~/Library/Audio/Plug-Ins/VST3` (only `*.vst3` bundles directly inside those folders are listed; the scan reads file headers only and never loads a plugin to check). Plugins that cannot load are left out of the list and named under the slots in «Plugins που δεν υποστηρίζονται (N)»: Windows plugins (a `*.vst3` file, or a folder without `Contents/MacOS`), Intel-only bundles (no arm64 slice), and VST2 `*.vst` plugins in the `Plug-Ins/VST` folders. Then open the app in two-deck mode, then go to Settings → «Ήχος», group «Ένταση ακρόασης», section «Plugins VST3 στα decks και στο master (πειραματικό)». Pick a plugin (or «Κανένα») for each slot, at least one, and press «Έναρξη». Each slot's row has a Bypass switch, a «Παράθυρο plugin» button for its editor, its latency and a badge («Bypass», «Σφάλμα», «Αργό», «Επαναφόρτωση», or «Άδειο» for a slot whose plugin did not load). «Μετρήσεις» shows the estimated added latency, the deck alignment («Ευθυγράμμιση decks (PDC)»), the audio load («Φόρτος ήχου»), the device buffer, underruns and the sample rate. To change a plugin, press «Διακοπή», change it and press «Έναρξη» again: the plugins are fixed while they run. «Διακοπή», leaving two-deck mode, a reload or an app restart stops them. The plugin chosen for the earlier single master host becomes the Master slot's plugin; the deck slots start at «Κανένα».

Plugin settings: each slot's plugin state is saved when the slots stop and restored at the next start, in the app data folder under `master-host/` (Master, the same files as the earlier single host), `master-host/deck-a/` and `master-host/deck-b/`. The same plugin on Deck A and Deck B keeps two separate states.

Deck alignment (PDC): each deck slot's output is delayed to the larger latency of the two deck slots, so a look-ahead plugin on one deck does not flam against the other deck. A bypassed, empty or failed slot passes its input through the same delay, so a bypass changes the sound but not the timing. The alignment only grows during a session; stop and start again to reset it. The combined deck alignment plus the Master slot's latency is capped at 16,384 frames or a quarter of a second, whichever is smaller: a plugin that would exceed it is refused at start («Η καθυστέρηση του plugin είναι πολύ μεγάλη για ευθυγράμμιση.»), and a plugin whose latency rises past it while running is bypassed with an error (one you had bypassed yourself stays bypassed without an error, and its un-bypass is refused with that message). A plugin you bypass keeps processing in the background (its output unused, so it costs the same CPU), which keeps its delay in step: un-bypass replays nothing old. A plugin bypassed by a fault is not fed and restarts when you un-bypass it, so it starts with up to its latency of silence. The deck visuals are shifted by the measured total added latency (capped at 500 ms); nothing that feeds audio or sync reads it.

Security: the page still has no Tauri invoke. Control goes through the fixed native-action whitelist (`master_host_scan`, `master_host_start`, `master_host_bypass`, `master_host_editor`, `master_host_stop`). The backend accepts exactly these arguments and refuses anything else: `master_host_start` takes `{sample_rate, slots: {deck_a, deck_b, master}}`, with an integer rate of 8,000–384,000 and each slot either `null` or a `*.vst3` path of at most 4,096 characters, at least one not `null`; `master_host_bypass` takes `{slot, bypassed}` with a boolean; `master_host_editor` takes `{slot}`; the slot is one of `deck_a`, `deck_b` or `master`. Rust re-validates every path and accepts only a `*.vst3` directory directly inside one of the two folders. The loopback listener is bound once per app run; its port reaches the backend in the init record, and the CSP adds exactly `ws://127.0.0.1:<port>` to `connect-src`. Each start makes a random token; the socket accepts one client whose path is `/<token>` and whose `Origin` equals the current backend origin.

Fail-safes: a slot that fails to load at start stays empty and the others start (the start fails only when every chosen slot fails). While running, a slot whose plugin returns 8 processing errors in a row, is too slow for real time, or asks to be reloaded is put in bypass with a toast, and the other slots keep playing; a reload request needs «Διακοπή» and «Έναρξη». If the socket closes or the host's output stops advancing for about a second, the page puts the sound back on the WebView output at once and shows a toast. The host stops itself if no client connects within 5 seconds, on a device error, or when the backend stops. A plugin that crashes still ends the app (plugins run in-process).

Set recording: a set recording and the plugin slots refuse each other. While a recording runs (including while it is being saved), «Έναρξη» is disabled; while the slots run, REC shows a message instead of starting. Stop one before starting the other.

Known limits: the start is refused when the output device's sample rate differs from the WebView's. There is no drift correction. The main window freezes while the plugins load (loading runs on the main thread, with one 60-second budget for the whole start). No live plugin swap: change a plugin with «Διακοπή», change, «Έναρξη». Tempo is not passed to plugins yet: until then, tempo-synced plugins run at 120 BPM and see "playing" even on a paused deck. Opening one slot's window closes another slot's window of the same plugin, because both would have the same title. Not verified yet in the installed app: the shared ring (the expected path) and its MessagePort fallback between the worklet and the worker in WKWebView, the worker's WebSocket under the real CSP, the plugin editor windows inside the Tauri run loop, and paid or iLok-protected plugins.
