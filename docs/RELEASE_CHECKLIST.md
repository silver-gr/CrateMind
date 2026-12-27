# Release checklist

The gate used for 0.10.0, written down, plus the optional release-candidate step. A push or a tag needs the owner's OK every time.

**A release candidate is optional** (the owner, 2026-12-17). The default is a final release (section 2) after the local gates and green CI. Suggest a candidate only when a release brings many features that could break things and the owner has not tried them enough himself; nobody else uses the app today, so even then it is his call. Without a candidate, the release notes name what is untried, and fixes follow as a patch release (1.1.1 after 1.1.0).

## 0. Before

- When there is a release candidate: nothing new goes in after it, fixes only.
- Read the owner's to-validate list (below) and say which items are still untried; the changelog names them.
- When dating a version in `CHANGELOG.md`, add its Greek in-app highlights to `frontend/src/lib/releaseHistory.ts` with the same version and date. The frontend test compares both histories in release order.
- The weekly vulnerability scan (`Dependency vulnerabilities`) is green, or each finding in its summary is explained. The exceptions are in `native/src-tauri/osv-scanner.toml`, each with its reason and a review date: either the crate is not built into the app, or (the eight `zip` 8.6.0 advisories, which come with velopack 1.2.161 in the Windows app until a velopack on zip 9 ships) the functions the advisory names are never called. The `zip` entries end on 2027-03-01, sooner than the others.
- The Developer ID certificate expires on 2027-12-07: renew it before that date, or tags stop building.
- The updater secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` exist in the repository (since 2026-12-08): a `v*` tag fails in «Signing secrets present» without them, since it would publish a release no Mac app can install. The private key itself stays with the owner; losing it means no installed Mac app can update again (`docs/TAURI_DESKTOP_OPERATIONS.md` › «macOS updater»).

## 1. Release candidate (`X.Y.Z-rc.N`), only when one is chosen

1. `python3 scripts/version.py set 1.0.0-rc.1` (the Python files get `1.0.0rc1`, the rest `1.0.0-rc.1`).
2. `CHANGELOG.md`: a `## [1.0.0-rc.1] - YYYY-MM-DD — headline` entry (the tag check and the release notes read it).
3. Commit `Release 1.0.0-rc.1`, run the local gates (section 3) on that commit.
4. Push `main`, then start the desktop workflow on it by hand (`gh workflow run windows.yml --ref main`); wait until both runs are green (`Tests and contracts`, and `Desktop builds`, which runs the same checks again and ends the Windows job with the Windows proof: install, start, one update; its summary says "proven", and its logs are the `windows-proof-evidence` artifact). If the proof fails and cannot be fixed, the Windows build is not supported: the release notes then say «Windows: προεπισκόπηση, αδοκίμαστο», and the tag cannot publish until the workflow is changed on purpose.
5. Annotated tag: `git tag -a v1.0.0-rc.1 -m "CrateMind 1.0.0-rc.1"`; push the tag. The tag run publishes a **GitHub pre-release** only after its checks job and both builds pass.
6. Check on the release page: it says «Pre-release», and «Latest» still points at the previous stable release.
   Attach the projectM source (LGPL-2.1 §§4, 6: the app ships its binary): `projectm-4.1.8-source.tar.gz`, from the GitHub Actions run `frontend/projectm-source/README.md` names (`gh run download <run> -n projectm-wasm`, then check it against `SHA256SUMS`; the artifact is kept 90 days, after that run the workflow again or `frontend/projectm-source/build.sh`): `gh release upload v1.0.0-rc.N projectm-4.1.8-source.tar.gz`. Every release that ships `frontend/public/projectm/` needs it.
7. Why installed apps do not take it, on either platform: on Windows `native/src-tauri/src/updates.rs` reads the feed with `GithubSource::new(FEED, None, false)`; with `false` Velopack drops every release marked as a pre-release before it reads any `releases.win.json`. On the Mac the updater reads `releases/latest/download/latest.json`, and «Latest» is never a pre-release. Both also refuse any version that is not a plain `X.Y.Z` (`update_flow::stable_version`, and `update_flow::offered` on the Mac) unless a test hook is set. So an rc is installed by hand, from its DMG or `Setup.exe`. Never edit an rc release into a full release: every install would take it on its next check.
8. Velopack reads only the 10 newest releases. Keep the rcs between two stable releases to a few, or the stable feed falls out of that window and installed apps see no update.
9. Replace the notes with the Greek version (`gh release edit v1.0.0-rc.1 --notes-file …`, laid out like the stable notes, with a first line saying it is a candidate for testing).
10. Try the candidate (section 4) for a few days. A fix means a new rc (`-rc.2`), through the same steps.

## 2. Final release (`X.Y.Z`)

1. `python3 scripts/version.py set 1.0.0`; `CHANGELOG.md`: `## [1.0.0] - YYYY-MM-DD — headline`. Set `WORDMARK_VERSION_OVERRIDE` in `frontend/src/lib/appInfo.ts` to `null` (the «v1.0 RC1» shown for the screenshots; `tests/wordmarkVersion.test.ts` fails until it is).
   Point the README's download link back at `/releases/latest` (during the rc.1 week it points at `/releases`, where the candidate stands first, because «Latest» is still 0.10.0).
2. Commit `Release 1.0.0`, run the local gates on that commit.
3. Push `main`, then start the desktop workflow on it by hand (`gh workflow run windows.yml --ref main`); both runs green. A run started this way publishes nothing. The branch `windows-build` is only for the Windows update test kit: it stands at 1.0.0-rc.2 and has diverged from `main`, so a plain push of `main` to it is refused.
4. `git tag -a v1.0.0 -m "CrateMind 1.0.0"`; push the tag; the tag run is green.
5. On the release page: not a pre-release, marked «Latest», with the DMG, the Setup.exe, the full `.nupkg`, `releases.win.json`, the Mac updater archive `CrateMind-mac-arm64.app.tar.gz` and `latest.json` (the `.sig` is never an asset: its text is inside `latest.json`). `https://github.com/silver-gr/CrateMind/releases/latest/download/latest.json` now names this version: from here on every installed Mac app on 1.0.0-rc.2 or later reads it.
6. Attach the projectM source tarball, as for an rc (section 1, step 6).
7. Replace the notes with the Greek version (`gh release edit v1.0.0 --notes-file …`): summary, update notes, «Νέα» / «Αλλαγές» / «Διορθώσεις», «Αρχεία». Never mark it as a pre-release afterwards: installed Windows apps would stop seeing it.
8. Rebuild the owner's Mac app from the tag (app closed, no job running).

## 3. Local gates (on the release commit, in a clean worktree)

```sh
cd backend
uv run pytest
uv run ruff check app tests
uv run python ../scripts/desktop/generate_schema_contract.py --check
uv run python ../scripts/desktop/check_parity_inventory.py
cd ../frontend
bun test
bun run build
bun run lint:js
cd ../native/src-tauri
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cd ../..
python3 scripts/third_party_licenses.py --check
python3 scripts/version.py check v1.0.0      # the tag about to be made
```

CI runs all of these again, but the local run is the one that can still change the commit.

## 4. What to try before the final tag (with a candidate), or soon after it (without one)

On the files strangers download, not on a local build:

- Mac: download the DMG from the release page, drag the app to Applications, open it (Gatekeeper must not warn beyond the usual first-open prompt), add a test folder, visit every page in the sidebar, play two decks, close and open again.
- Windows (if a Windows tester is available): install `Setup.exe` on a machine with no CrateMind, open it, add a folder, close it, open it again; then check `%AppData%\gr.x3lixi.cratemind.preview\logs\updates.log`.
- For a release that changes the updater (from 2026-12-08, the list of stage 5 in `.omc/plans/2026-12-08-title-bar-updates.md`; every item untried until the owner runs it):
  - Windows: use `CRATEMIND_UPDATE_TEST_DIR` with a locally packed next version. Verify the chip and Settings with automatic download on and off. Click the Found chip or «Λήψη και εγκατάσταση» when the find rests, and the Ready chip or «Εγκατάσταση τώρα» after automatic download. Check idle decks (reopens on the new version), a loaded deck or unreadable deck status (asks first), and active REC at install time (refused).
  - Mac: quit the owner's own app (a link into the build folder, which never updates itself), drag the rc DMG's app into `~/Applications` and start it from Terminal with `CRATEMIND_UPDATE_TEST_FEED` set to the next rc's `latest.json`: try the Found chip with automatic download off and the Ready chip with it on. The app reopens as the next rc and single-instance allows the relaunch. A quit while Ready makes the next launch the new version. Also an app in `/Applications` that another admin installed (starting installation from the chip or Settings asks for the password, and an ordinary quit leaves the update Ready at the next launch), a copy run straight from the DMG (the Settings line), a Dock «Quit» during an install, whether macOS asks about «App Management», and the memory used while downloading.
  - Both: the title bar at 1,440 px and at the narrowest window, with a job chip and the update chip, in both themes.
- The owner's to-validate list: the items marked untried for this release (controller pads and jog nudge, the screens seen only in a browser, Cmd+. and full screen, the light theme's meters, «Μεταφορά πλήρους συλλογής» on a copy, artist research with a public provider key).
- The library opens with everything in place after the update (ratings, cues, sets), and a backup bundle was made before any schema change.
- Once, for the first release named «CrateMind» (since 2026-12-06; the hidden ids kept the preview's names): on a Mac that had «CrateMind Preview», the DMG is `CrateMind-mac-arm64.dmg`, the menu bar, the Dock and the djay or Traktor access prompt say «CrateMind», and the new app opens the same library with no new folder prompt; on Windows the installer is `CrateMind-win-Setup.exe`, and a PC with an older install takes the update and keeps its library (note what its shortcuts and the Apps list are called afterwards). An rc cannot show the Windows update from the real feed (installed apps skip pre-releases), so that half is first seen with the final tag.

## 5. After

- Note the release in the project's release record: what shipped untried, what is open.
- Watch the issues and the next weekly vulnerability run.
