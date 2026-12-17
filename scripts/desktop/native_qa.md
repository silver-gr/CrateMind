# Native WebView acceptance

Use a built preview `.app`, never personal app data. `scripts/desktop/smoke_installed.py` is a packaged HTTP/lifecycle check; it does not operate WKWebView.

1. Create a disposable absolute fixture directory containing `.cratemind-qa-fixture`, seeded paired data and source-root mappings. Audio fixtures must be generated or redistributable, with original hashes recorded.
2. Add `native-qa-fixtures.json`: `{"tracks":[{"id":1,"codec":"mp3"}]}`. Allowed codecs: mp3, flac, wav, m4a, ogg, opus, aiff. IDs must refer to the fixture catalog. Include all formats; an AIFF fixture must play like the others (the audio route serves it as WAV). No supplied scripts, URLs, commands or audio paths are accepted by the QA surface.
3. Launch the preview executable with `--qa-app-data /absolute/fixture --qa-run`. Add `--qa-stay-open` only when screenshots/manual interactions are needed. The marker and explicit QA flags gate fixed compiled probes; there is no HTTP/Tauri QA command.
4. Read `native-qa-report.json`. It contains user agent/origin, authenticated fetch, inaccessible HttpOnly cookie, Greek Settings/library rendering, media 206/416, metadata/native decode/play/seek and preferences evidence. Missing fixtures do not prove codec support. A failed probe remains a failure.
5. Launch the same fixture again. The next report checks the previous saved marker across a new ephemeral origin and records the applied theme. Preserve both reports for provenance.
6. Manually verify native folder dialogs, menu/focus, copy/paste/selection, typing shortcut guards, cue persistence, close during a scan, accessibility/reduced-motion, image/artwork and heard playback. Record screenshots and per-platform codec limits. The fixed muted decode probe is not heard-audio evidence.

macOS arm64 is the only local native route. Windows/Linux and offline clean-machine installs need actual separate runners; preparing CI or compiling source does not establish those gates. Unsigned/ad-hoc builds are development artifacts; signing, notarization and redistribution-license obligations remain release gates.

## MAX meter and Library navigation on macOS

Run from the repository root with `backend/.venv`, `uv`, `ffmpeg`, the macOS Swift toolchain, and an unlocked display that can show a 2304 × 1334 CSS viewport. For `--ref`, also install Bun. Keep the fixture window visible throughout. Compare runs on the same Mac, screen, viewport, and device pixel ratio.

```sh
reports="$(mktemp -d)"
backend/.venv/bin/python scripts/desktop/test_library_nav_max.py \
  --ref 3593fe23060dd94da11485ecb13a204bdbf3574a --report "$reports/baseline.json"

# With the current desktop frontend already built using bun run build:desktop:
backend/.venv/bin/python scripts/desktop/test_library_nav_max.py \
  --dist frontend/dist-desktop --report "$reports/current.json"
```

`--ref` builds a Git archive with the frozen Bun lockfile. `--dist` copies the supplied build and uses the backend from an archive of HEAD. The report includes the commit, asset digest, relevant working-tree diff summary for `--dist`, and fixture and runtime evidence. Build preparation can use registries and local package caches. During the scenario the server only uses loopback, the browser uses a nonpersistent WKWebView, and the 4,512 tracks, 150-track set, preferences, and measured WAV live in a disposable fixture. Playback is muted at the fixture's final output.

The scenario times DOM click dispatch to DOM commit on the actual Tracks and Energy view buttons. It records both directions with MAX on and off, playback and meter evidence, and separate functional checks. Exit `0` is `PASS`, `1` is `FAIL`, and `2` is `UNKNOWN` when the run could not establish its prerequisites. An unsuccessful baseline is evidence of the regression only if the report shows timing failures with MAX on, a passing MAX-off control, and valid fixture and visibility checks. Native Tauri window compositing and human input latency are separate checks.
