# CrateMind native host

Tauri 2 shell around the shared frozen Python desktop-core. Rust never reads or writes `active.json` or a library database. Backend/tool/front-end resources must be staged first; development has no executable environment fallback.

Pinned Tauri crate 2.12.5, tauri-build 2.7.4, single-instance 2.5.4, JavaScript CLI 2.12.6. Rust 1.100.1 is pinned in `rust-toolchain.toml` and in CI, and the local build uses it through rustup on macOS arm64. Homebrew `rust` comes back as a build dependency of other formulae; keep `~/.cargo/bin` ahead of `/opt/homebrew/bin` on PATH, or its `cargo`/`rustc` ignore the pin. The repo-root `.cargo/config.toml` sets a 7-day dependency cooldown, and `bunfig.toml` here keeps the same for the CLI.

```sh
cargo test --manifest-path native/src-tauri/Cargo.toml
cargo build --manifest-path native/src-tauri/Cargo.toml --release --features custom-protocol
cd native
bun install --frozen-lockfile
bun run build:preview
```

The build scripts currently support macOS arm64 and produce an ad-hoc `.app`.
They restore the full staged backend after Tauri copies resources, preserving
PyInstaller's symlink tree, then sign nested code/frameworks and the final app.
Direct `tauri build` output has not completed these steps. Validate the final app
with `scripts/desktop/verify_bundle.py` and `scripts/desktop/smoke_installed.py`.
Build one heavy process at a time; the wrapper sets `CARGO_BUILD_JOBS=1`.

The shipped app is built with `bun run build:preview` (`tauri.preview.conf.json`): it is named «CrateMind» and keeps the identifier `gr.x3lixi.cratemind.preview`, which is its app-data folder and so the user's library. `gr.x3lixi.cratemind` in `tauri.conf.json` has never shipped: that file is the base the preview config is layered over, and on its own it makes a `CrateMind.app` that looks the same but opens an empty library elsewhere. That route is retired (2026-12-07): `build_native.py` refuses to run without `--preview` and `package.json` has no `build` script any more. It still reads the built bundle's identifier before it signs and refuses a bundle whose identifier is not the preview's, so `--repair-only` never signs one made by a direct `tauri build`. A fixture-only installed-artifact launch may use `--qa-app-data /absolute/temp/fixture`; the directory must already contain `.cratemind-qa-fixture`. Never launch acceptance against personal app data.

Initialization and subsequent parent controls use bounded newline JSON on stdin. The secret is never an argument, URL, frontend state, or public IPC command. The HTTP frontend has no registered invoke handler or remote capabilities. Native menus own navigation and standard Edit actions; Python requests the fixed native-action whitelist over the private child pipe.

The host creates the backend's Unix process group or Windows kill-on-close Job before execution, drains pipes, requires authenticated health after matching BOUND, installs and reads back the HttpOnly cookie off the UI thread, and navigates the hidden main WebView. Normal stop gives Python seven seconds, then terminates/reaps the owned tree within the eighth second. Python's EOF watchdog handles host death on Unix.

The experimental VST3 master host (`master_host.rs`, macOS only) is the one exception to "no page channel into Rust": a WebSocket on a loopback listener bound once per run. Its port reaches Python in the init record (`master_host_port`), and the CSP admits exactly that `ws://127.0.0.1:<port>`. Each start uses a fresh random path token; the socket takes one client whose `Origin` matches the current backend origin. It carries only audio frames in and stats out. Control stays on the native-action whitelist, and Rust re-validates the plugin path itself. See `docs/TAURI_DESKTOP_OPERATIONS.md`.

`EXCHANGE_PREPARED` registers a bounded, expiring preview and decision. Rust accepts only that preview, stops Python, runs the fixed packaged exchange helper, then restarts with a fresh secret/origin. Python alone verifies staging and changes active data.

Local Rust tests and executable compilation do not establish installed WebView cookie delivery, codec playback, clean-machine independence, Windows/Linux behavior, OS support floors, release signing, notarization, or license-complete redistribution. Those remain separate acceptance gates. `tauri.conf.json`'s macOS deployment metadata is provisional until target package dependencies are checked on clean machines.
