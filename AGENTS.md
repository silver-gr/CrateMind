# Repository Guidelines

CrateMind is a local-first, single-user DJ library, set builder and two-deck player. This is the shared entry point. Keep it as the sole root guide. Do not add `CLAUDE.md` or `.claude/CLAUDE.md`.

## Protect the library

Care is matched to what can be lost, never applied as a blanket (the owner, 2026-12-30: the non-destructive rule had become "way, WAY overstated", "constrictive, and also wasteful in time and resources"; "as long as backups exist … there is no need to be so extremely cautious").

- **The catalog and settings are backed up, so writing them is ordinary work.** A bulk or one-way write that replaces or deletes the user's work (a removal, a merge, an import over existing values) takes one verified backup first (`backup.backup_before_write`) and leaves an audit row. That is the whole requirement, and everyday edits need neither. A backed-up write is no reason for a rehearsal on a copy, a dry run with a confirmed count, a second confirmation or a review round, and a new feature does not copy the removal's heavier pattern unless the owner asks.
- **The real catalog may be read.** A count, a measurement or a diagnosis may read the live catalog or a backup copy, read-only, and lightly while a set plays. Automated tests stay hermetic on synthetic fixtures, and no runner or test may use retired `backend/data/*.sqlite` databases.
- **Audio files: the app changes none by itself.** Scans, analysis and imports only read, duplicates are flagged for review, and exports go to the configured output directory. A change the user starts explicitly (a tag write with its undo, a rename, moving a replaced copy aside) is a legitimate feature. Only deleting audio or overwriting its contents needs the owner's explicit word each time: CrateMind backs up its catalog, never the music.
- **Other apps' files stay read-only.** Never write, move or lock DJ-app files or change external cues or beatgrids. Only an opt-in import may read them. For djay, copy the DB and WAL privately, never the SHM, and read per-track analysis files in place. See [media files](.claude/rules/media-files.md).
- **Privacy is a separate rule and unchanged.** Keep credentials, `.env`, media paths, databases, backups, personal album names, account IDs and user names out of code, tests, docs and commits.

## Find the relevant rules

Before editing, match each repository-relative path against `paths:` in `.claude/rules/*.md`. Read the applicable portions of **every** matching rule. Include directory globs such as `frontend/src/lib/fxRack/**` and overlapping ownership. The [lookup command](docs/AGENT_REFERENCE.md#rule-lookup) handles both. For new or unmapped files, use the [area index](docs/AGENT_REFERENCE.md#rules-index) and the owning feature. Follow relevant cross-references. Find a named note with `rg -n -F 'lead-in' .claude/rules`. A later explicit replacement supersedes the older note.

Keep feature history in its rule. When a change replaces earlier behavior, rewrite the replaced paragraph in place instead of adding one that says it replaces the text above, so a rule never holds two versions of the same behavior. Give new rules focused `paths:` and update the index. Keep this file under 30,000 bytes and each rule under 30,000 characters. For tools under `tools/`, also read [their local safety rules](tools/AGENTS.md).

## Architecture and conventions

- [Runtime and setup](docs/AGENT_REFERENCE.md#runtimes) covers FastAPI on 8000, Vite on 5173 and the Tauri 2 desktop sidecar. Respect the single-app dataset lease, host and Origin guards. MIDI is desktop-only. Missing media tools must degrade gracefully.
- [Backend](docs/AGENT_REFERENCE.md#backend) uses `backend/app/api/` → `services/` → SQLModel and SQLite. Prefer focused functions, `pathlib`, structured parsing and explicit error handling. Look up settings per call. Reindex searchable writes with `reindex_track()` or `reindex_all()`. For matching, consult [identity settings](docs/AGENT_REFERENCE.md#identity-settings).
- [Frontend](docs/AGENT_REFERENCE.md#frontend) uses React function components, PascalCase pages, camelCase helpers, `frontend/src/lib/api.ts` and shared `lib/types.ts`. Internal navigation uses React Router `<Link>`. Raw anchors reload the document, stop decks and lose the list cache. Reserve `<a target="_blank">` for external windows. For decks start with [deck-engine](.claude/rules/deck-engine.md). Preserve switch-off behavior and saved preferences.
- **Quiet Void** uses near-neutral opaque surfaces, hairlines, restrained accents, no resting glow or glass and a still background by default. Before changing tokens, typography, icons or backgrounds read [DESIGN.md](DESIGN.md) §§3–5 and the [design playbook](docs/DESIGN_PLAYBOOK.md). Use the shared type scale and `lib/icons.ts`. See [UI conventions](.claude/rules/ui-conventions.md) for controls, lists and hidden scrollbars.
- **Whole pixels, without exception.** The owner's displays are 1x, where half a pixel of offset or size draws text and pictures soft in the Mac app. Every box that holds text or a picture stands on whole device pixels with a whole-pixel size at every window size, odd ones included: no unrounded half-way centring, no fractional percentage, `vh` or `rem` size, no transform left behind by an animation. Softness is a defect to fix before the change ships, never taste and never "known and left". Measure a new or changed surface in WebKit at 1x and say what was measured. [whole-pixels](.claude/rules/whole-pixels.md) is binding and says how.
- All interface copy, errors and reports are Greek. Translate internal keys and reason codes. Keep technical terms such as beatgrid, downbeat, BPM and M3U8 where appropriate. **The words for the library** are «η συλλογή» for the user's music, «Αρχεία» for `/library`, «Πηγές» for `/collections`, «λίστα» for a collection inside it and «Διαχείριση» for the third nav group. Preserve internal identifiers. See [copy and typography](docs/AGENT_REFERENCE.md#copy-and-typography) for exceptions.
- When a feature, visible label or documented limit changes, update both Greek and English user docs in the same commit. Follow [docs-and-readme](.claude/rules/docs-and-readme.md).

## Verification

- Use [the relevant commands](docs/AGENT_REFERENCE.md#build-test-and-development-commands). In `backend/` run `uv run pytest` for affected cases. Preserve the environment isolation in `tests/conftest.py` and join all database-using workers at teardown. In `frontend/` use `bun test` and `bun run build`. Reset stores and use the shared preload so file order never matters.
- After backend changes, run `python3 scripts/desktop/generate_schema_contract.py --check` and `python3 scripts/desktop/check_parity_inventory.py` at the root. Regenerate on schema changes and classify new routes. Test paired implementations or constants together using shared vectors or direct comparisons. See [test contracts](docs/AGENT_REFERENCE.md#test-contracts).
- Report missing inputs, tools or measurements as UNKNOWN, a reasoned skip or a failure. Never count them as passed. Keep lint gates meaningful and fix findings before expanding rules.

## Delivery

- Use intent-led imperative subjects. Explain user-visible impact, data safety and verification. Include screenshots for UI PRs. Claude keeps its `Co-Authored-By` and any harness-provided `Claude-Session:` trailer. Other agents add no attribution.
- After a feature or non-trivial fix, commit the session's changes. Rebuild the local macOS preview from that commit with `.omc/build-from-clean-copy.sh <commit>` only when closed. Check `pgrep -f 'cratemind-native|cratemind-backend'` first. If running, leave it running, skip the rebuild and tell the owner. See [desktop operations](docs/TAURI_DESKTOP_OPERATIONS.md).
- Preserve 1.x compatibility, shipped identifiers, preferences and the Mac updater public key. Version with `python3 scripts/version.py set X.Y.Z`. Never push a release tag without the user's OK. For releases, dependencies or bundled assets, follow [release and licensing rules](docs/AGENT_REFERENCE.md#versioning-and-releases) and [CI](.claude/rules/ci-and-releases.md). Enforce GPL-3.0-only compatibility and run `python3 scripts/third_party_licenses.py --flags` on additions.
- For [Repowise](docs/AGENT_REFERENCE.md#codebase-intelligence-repowise), read the source before editing. Run `get_risk` before touching djay import or its tests, MiniPlayer, DeckScrollWaveform or SetBuilder. Use `get_why` before refactors or pattern changes, and `get_change_risk` before multi-file commits.

<!-- REPOWISE_DISTILL:START — Do not edit below this line. Auto-generated by Repowise. -->
### Output Distillation

- Prefer `repowise distill <cmd>` for noisy commands — test runs, builds, `git status`/`log`/`diff`, searches, file listings. It runs the command unchanged (exit code preserved) and prints a compact, errors-first rendering; every error line survives.
- Output may contain a marker like `[repowise#a1b2c3d4e5f6: 230 lines omitted (~6.1k tokens); restore: repowise expand a1b2c3d4e5f6]`. The omitted content is fully preserved — run `repowise expand <ref>` to retrieve it, or `repowise expand <ref> -q <regex>` for just the matching lines.
- Never re-run a command to see omitted output; expand the marker instead.
- For structure-level questions about a large indexed file ("what's in here", "which function handles X"), `get_context(["path"], include=["skeleton"])` returns the file with bodies elided — every signature plus the bodies of the most central symbols — at a fraction of the cost of a full Read.
<!-- REPOWISE_DISTILL:END -->
