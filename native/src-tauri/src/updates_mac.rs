//! The Mac app's own updates through tauri-plugin-updater: the adapter behind `update_flow` (which decides when to ask
//! and what the title bar shows). Plan .omc/plans/2026-12-08-title-bar-updates.md, section 4.
//!
//! The key, the endpoint (GitHub's latest release's `latest.json`) and `requireSignedVersion` come only from the
//! committed tauri.preview.conf.json; no capability grants the plugin to a page. A download is verified by the plugin
//! and kept in the app's cache folder (`<cache>/update/`, never app data, which holds the library), so a quit before the
//! install and the next launch fetch nothing again. It installs when CrateMind closes (`finish`, after the backend has
//! stopped), or at once with «Εγκατάσταση τώρα», which reopens the app. An ordinary quit never stops at a password
//! prompt: an update whose install needs the administrator's password waits for «Εγκατάσταση τώρα».
//! In app data it only writes logs/updates.log (through `update_flow::log`).
use crate::update_flow::{self, log, Failure, Feed, UpdateState};
use std::{
    ffi::CString,
    os::unix::ffi::OsStrExt,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering::SeqCst},
        mpsc,
    },
    time::Duration,
};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Error as UpdaterError, Update, Updater, UpdaterExt};

/// Test hook: an absolute https address replaces the endpoint (logged `test feed <url>`); `-rc.N` versions then count.
/// The public key and `requireSignedVersion` never change with it.
const TEST_FEED: &str = "CRATEMIND_UPDATE_TEST_FEED";
/// The plugin unpacks next to the app and the download is kept in the cache: both volumes need this much free.
pub const FREE_SPACE_MIN: u64 = 1 << 30;
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// Each read of the check or the download; bounds a stalled download (reqwest's read timeout restarts on every read).
pub const READ_TIMEOUT: Duration = Duration::from_secs(60);
/// A quit that cannot be prevented (the Dock's «Quit», a logout, a shutdown) waits this long for an install under way.
pub const EXIT_WAIT: Duration = Duration::from_secs(30);
const KEPT_DIR: &str = "update";
const KEPT_JSON: &str = "update.json";
const KEPT_ARCHIVE: &str = "update.app.tar.gz";

/// The updater plugin is registered (the build's config has `plugins.updater`: the preview config, which every
/// shipped build uses). Without it nothing here runs.
static PLUGIN: AtomicBool = AtomicBool::new(false);
static HOOK: AtomicBool = AtomicBool::new(false);
/// The update ready this session, for `finish`.
static PREPARED: std::sync::Mutex<Option<Prepared>> = std::sync::Mutex::new(None);

struct Prepared {
    app: AppHandle,
    cache: PathBuf,
    bundle: PathBuf,
}

/// Whether the build's config holds the updater's settings; called before the app is built.
pub fn configured(config: &tauri::Config) -> bool {
    let present = config.plugins.0.get("updater").is_some_and(|value| value.is_object());
    PLUGIN.store(present, SeqCst);
    present
}

/// The test hook's address: only an absolute https URL with a host counts.
pub fn test_feed_from(value: Option<&str>) -> Option<url::Url> {
    let url = url::Url::parse(value?.trim()).ok()?;
    (url.scheme() == "https" && url.host_str().is_some_and(|host| !host.is_empty())).then_some(url)
}
fn test_feed() -> Option<url::Url> { test_feed_from(std::env::var(TEST_FEED).ok().as_deref()) }

// ---- Where the app runs ----------------------------------------------------------------------------------------------

/// The `.app` folder an executable runs from: `<name>.app/Contents/MacOS/<exe>`, else None.
pub fn bundle_of(exe: &Path) -> Option<PathBuf> {
    let macos = exe.parent()?;
    let contents = macos.parent()?;
    let bundle = contents.parent()?;
    let named = |path: &Path, name: &str| path.file_name().is_some_and(|n| n == name);
    (named(macos, "MacOS") && named(contents, "Contents") && bundle.extension().is_some_and(|e| e == "app")).then(|| bundle.to_path_buf())
}

/// Why this copy cannot update itself (None: it can). `exe` is tauri's `current_exe()`, which already refuses a path
/// with a symlink in it (the plugin's install would follow it). A mounted DMG is read-only, and macOS runs a
/// quarantined app from a random translocated path until it is moved.
pub fn location_problem(exe: &Path, read_only: bool) -> Option<&'static str> {
    if exe.components().any(|part| part.as_os_str() == "AppTranslocation") { return Some("a translocated path"); }
    if bundle_of(exe).is_none() { return Some("outside an app bundle"); }
    if read_only { return Some("a read-only volume"); }
    None
}

fn c_path(path: &Path) -> Option<CString> { CString::new(path.as_os_str().as_bytes()).ok() }

/// The volume's `statvfs`: (read-only, bytes free for this user).
fn volume(path: &Path) -> Option<(bool, u64)> {
    let path = c_path(path)?;
    // SAFETY: a valid NUL-terminated path and a zeroed struct that statvfs fills.
    let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(path.as_ptr(), &mut stat) } != 0 { return None; }
    Some((stat.f_flag & libc::ST_RDONLY != 0, (stat.f_bavail as u64).saturating_mul(stat.f_frsize as u64)))
}

/// Whether this user may write `path` (`access(W_OK)`).
fn writable(path: &Path) -> bool {
    // SAFETY: a valid NUL-terminated path; access only reads it.
    c_path(path).is_some_and(|path| unsafe { libc::access(path.as_ptr(), libc::W_OK) } == 0)
}

/// The free-space rule before a download: at least `FREE_SPACE_MIN` on the app's volume (the plugin unpacks there) and
/// on the cache folder's (the download is kept there). An unknown amount counts as too little.
pub fn enough_space(app_free: Option<u64>, cache_free: Option<u64>) -> bool {
    [app_free, cache_free].iter().all(|free| free.is_some_and(|free| free >= FREE_SPACE_MIN))
}

/// An install needs the administrator's password when this user may not write the app's folder or the app itself (an
/// app in /Applications that another admin installed): the plugin then asks through AppleScript.
pub fn needs_password(folder_writable: bool, bundle_writable: bool) -> bool { !(folder_writable && bundle_writable) }

fn password_needed(bundle: &Path) -> bool {
    needs_password(bundle.parent().is_some_and(writable), writable(bundle))
}

// ---- The plugin's answers ------------------------------------------------------------------------------------------

/// The plugin's errors as the title bar's reasons; None is "nothing published": the plugin answers `ReleaseNotFound`
/// for any non-2xx reply, and until 1.0.0 GitHub's latest release is 0.10.0, which has no latest.json (a 403 or a 5xx
/// read the same and wait the usual day).
pub fn failure(error: &UpdaterError) -> Option<Failure> {
    use UpdaterError::*;
    Some(match error {
        ReleaseNotFound => return None,
        Reqwest(_) | Network(_) => Failure::Network,
        Minisign(_) | Base64(_) | SignatureUtf8(_) | SignedVersionMismatch { .. } | MissingSignedVersion => Failure::Signature,
        Io(error) => update_flow::io_failure(error.kind()),
        TempDirNotOnSameMountPoint | PreviousAppNotRestored(_) | AuthenticationFailed | PackageInstallFailed | InvalidUpdaterFormat => Failure::Install,
        _ => Failure::Other,
    })
}

/// A download's percent: received of total, None while the total is unknown.
pub fn download_percent(received: u64, total: Option<u64>) -> Option<u8> {
    let total = total.filter(|&total| total > 0)?;
    Some((received.saturating_mul(100) / total).min(100) as u8)
}

fn updater(app: &AppHandle) -> Result<Updater, UpdaterError> {
    let hook = HOOK.load(SeqCst);
    let mut builder = app
        .updater_builder()
        .version_comparator(move |current, release| update_flow::offered(&current.to_string(), &release.version.to_string(), hook))
        .configure_client(|client| client.connect_timeout(CONNECT_TIMEOUT).read_timeout(READ_TIMEOUT));
    if let Some(feed) = test_feed() {
        builder = builder.endpoints(vec![feed])?;
    }
    builder.build()
}

// ---- The kept download ------------------------------------------------------------------------------------------------

/// What a launch does with what an earlier session kept.
#[derive(Debug, PartialEq, Eq)]
pub enum Kept {
    /// Nothing kept.
    Nothing,
    /// A downloaded update of this version waits: Ready at once, no checks.
    Ready(String),
    /// Half-written, unreadable, refused by the plugin or no longer an update: delete both files.
    Discard,
}

/// The decision for the kept files. `restore` is the plugin's `restore_update` (our comparator, the signed version
/// forced), answering the version it would install.
pub fn kept_outcome(json: Option<&[u8]>, archive: bool, restore: impl FnOnce(serde_json::Value) -> Result<Option<String>, String>, hook: bool) -> Kept {
    let json = match (json, archive) {
        (None, false) => return Kept::Nothing,
        (Some(json), true) => json,
        _ => return Kept::Discard,
    };
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(json) else { return Kept::Discard };
    match restore(value) {
        Ok(Some(version)) if update_flow::stable_version(&version, hook) => Kept::Ready(version),
        _ => Kept::Discard,
    }
}

fn kept_dir(cache: &Path) -> PathBuf { cache.join(KEPT_DIR) }

fn discard(cache: &Path) {
    let dir = kept_dir(cache);
    // Also a temporary file a quit left mid-write.
    for name in [KEPT_JSON, KEPT_ARCHIVE] {
        let _ = std::fs::remove_file(dir.join(name));
        let _ = std::fs::remove_file(dir.join(format!("{name}.part")));
    }
    let _ = std::fs::remove_dir(&dir);
}

/// The archive first, then its metadata (which marks the pair whole), each through a temporary file and a rename.
fn keep(cache: &Path, update: &Update, bytes: &[u8]) -> std::io::Result<()> {
    let dir = kept_dir(cache);
    std::fs::create_dir_all(&dir)?;
    let write = |name: &str, data: &[u8]| -> std::io::Result<()> {
        let temporary = dir.join(format!("{name}.part"));
        std::fs::write(&temporary, data)?;
        std::fs::rename(&temporary, dir.join(name))
    };
    write(KEPT_ARCHIVE, bytes)?;
    write(KEPT_JSON, &serde_json::to_vec(&update.raw_json).map_err(std::io::Error::other)?)
}

/// The kept update, restored through the plugin (no request); None when there is none or it is refused.
fn restore(app: &AppHandle, cache: &Path) -> Option<(Update, Vec<u8>)> {
    let dir = kept_dir(cache);
    let json = std::fs::read(dir.join(KEPT_JSON)).ok()?;
    let update = updater(app).ok()?.restore_update(serde_json::from_slice(&json).ok()?).ok()??;
    let bytes = std::fs::read(dir.join(KEPT_ARCHIVE)).ok()?;
    Some((update, bytes))
}

fn read_kept(app: &AppHandle, cache: &Path) -> Kept {
    let dir = kept_dir(cache);
    let json = std::fs::read(dir.join(KEPT_JSON)).ok();
    let archive = dir.join(KEPT_ARCHIVE).is_file();
    kept_outcome(json.as_deref(), archive, |value| {
        let updater = updater(app).map_err(|e| e.to_string())?;
        updater.restore_update(value).map(|found| found.map(|update| update.version)).map_err(|e| e.to_string())
    }, HOOK.load(SeqCst))
}

// ---- The feed ---------------------------------------------------------------------------------------------------------

struct MacFeed {
    app: AppHandle,
    cache: PathBuf,
    bundle: PathBuf,
    update: Option<Update>,
    password: bool,
}

impl Feed for MacFeed {
    fn check(&mut self) -> Result<Option<String>, Failure> {
        let checked = updater(&self.app).and_then(|updater| tauri::async_runtime::block_on(updater.check()));
        match checked {
            Ok(Some(update)) => {
                let version = update.version.clone();
                if !update_flow::stable_version(&version, HOOK.load(SeqCst)) {
                    log(&format!("{version} is not a stable release; not offered"));
                    return Ok(None);
                }
                self.password = password_needed(&self.bundle);
                self.update = Some(update);
                Ok(Some(version))
            }
            Ok(None) => {
                log("up to date");
                Ok(None)
            }
            Err(error) => match failure(&error) {
                None => {
                    log("no update feed published yet");
                    Ok(None)
                }
                Some(reason) => {
                    log(&format!("check failed: {error}"));
                    Err(reason)
                }
            },
        }
    }

    fn download(&mut self, progress: &mut dyn FnMut(Option<u8>)) -> Result<(), Failure> {
        let Some(update) = self.update.clone() else { return Err(Failure::Other) };
        let version = update.version.clone();
        let free = |path: &Path| volume(path).map(|(_, free)| free);
        let _ = std::fs::create_dir_all(&self.cache);
        if !enough_space(self.bundle.parent().and_then(free), free(&self.cache)) {
            log(&format!("download skipped: less than {} MiB free for {version}", FREE_SPACE_MIN >> 20));
            return Err(Failure::Disk);
        }
        log(&format!("downloading {version}"));
        let mut received: u64 = 0;
        let downloaded = tauri::async_runtime::block_on(update.download(
            |chunk, total| {
                received = received.saturating_add(chunk as u64);
                progress(download_percent(received, total));
            },
            || {},
        ));
        let bytes = match downloaded {
            Ok(bytes) => bytes,
            Err(error) => {
                log(&format!("download failed: {error}"));
                return Err(failure(&error).unwrap_or(Failure::Network));
            }
        };
        let kept = keep(&self.cache, &update, &bytes);
        drop(bytes);
        if let Err(error) = kept {
            discard(&self.cache);
            log(&format!("download failed: the update could not be kept: {error}"));
            return Err(update_flow::io_failure(error.kind()));
        }
        log(&format!("downloaded {version}; {}", if self.password { "waits for «Εγκατάσταση τώρα» (needs a password)" } else { "installs when CrateMind closes" }));
        Ok(())
    }

    fn needs_password(&self) -> bool { self.password }
}

/// Starts the updater. Where the plugin is not registered or `update_flow::gate` refuses (not a release build, or a QA
/// run without a test hook), it only publishes Unavailable; where the app runs from a DMG, a translocated path or
/// outside a bundle, Unavailable with `location`, and no request is made.
pub fn start(
    app: AppHandle,
    data: &Path,
    switch: impl Fn() -> bool + Send + 'static,
    download_switch: impl Fn() -> bool + Send + 'static,
    publish: impl Fn(&UpdateState) + Send + 'static,
) {
    let hook = test_feed().is_some();
    HOOK.store(hook, SeqCst);
    let unavailable = |error: Option<Failure>| update_flow::set(UpdateState { phase: update_flow::Phase::Unavailable, error, ..UpdateState::default() });
    if !PLUGIN.load(SeqCst) || !update_flow::gate(update_flow::release_build(), hook, update_flow::qa_app_data()) {
        return publish(&unavailable(None));
    }
    let previous = update_flow::init_log(data);
    if let Some(feed) = test_feed() { log(&format!("test feed {feed}")); }
    let exe = match tauri::utils::platform::current_exe() {
        Ok(exe) => exe,
        Err(error) => {
            log(&format!("updater unavailable: {error}"));
            return publish(&unavailable(Some(Failure::Location)));
        }
    };
    let read_only = bundle_of(&exe).and_then(|bundle| volume(&bundle)).is_none_or(|(read_only, _)| read_only);
    if let Some(problem) = location_problem(&exe, read_only) {
        log(&format!("updater unavailable: CrateMind runs from {problem}"));
        return publish(&unavailable(Some(Failure::Location)));
    }
    let Some(bundle) = bundle_of(&exe) else { return publish(&unavailable(Some(Failure::Location))) };
    let cache = match app.path().app_cache_dir() {
        Ok(cache) => cache,
        Err(error) => {
            log(&format!("updater unavailable: no cache folder: {error}"));
            return publish(&unavailable(None));
        }
    };
    let (wake, woken) = mpsc::channel();
    update_flow::install_wake(wake);
    if let Ok(mut prepared) = PREPARED.lock() {
        *prepared = Some(Prepared { app: app.clone(), cache: cache.clone(), bundle: bundle.clone() });
    }
    std::thread::spawn(move || {
        // A download kept by an earlier session: ready at once, no checks.
        match read_kept(&app, &cache) {
            Kept::Ready(version) => {
                let state = UpdateState { needs_password: password_needed(&bundle), ..update_flow::ready_at_start(&version, &previous) };
                let state = update_flow::set(state);
                return publish(&state);
            }
            Kept::Discard => {
                log("kept download discarded");
                discard(&cache);
            }
            // A temporary file a quit left mid-write (no pair yet) goes too.
            Kept::Nothing => discard(&cache),
        }
        let mut feed = MacFeed { app, cache, bundle, update: None, password: false };
        update_flow::Loop {
            feed: &mut feed,
            clock: &update_flow::SystemClock,
            wake: &woken,
            switch: &switch,
            download_switch: &download_switch,
            publish: &publish,
            hook,
        }.run();
    });
}

// ---- The install at exit ------------------------------------------------------------------------------------------------

/// What `finish` does at exit.
#[derive(Debug, PartialEq, Eq)]
pub enum ExitPlan {
    /// No update is ready.
    Nothing,
    /// An ordinary quit, and the install would ask for the password: the update waits for «Εγκατάσταση τώρα».
    LeaveForPassword,
    Install,
}

pub fn exit_plan(ready: bool, restart: bool, needs_password: bool) -> ExitPlan {
    if !ready { ExitPlan::Nothing } else if needs_password && !restart { ExitPlan::LeaveForPassword } else { ExitPlan::Install }
}

/// Whether to reopen the app afterwards: only after «Εγκατάσταση τώρα», and only when the bundle is at its path (a
/// failed install that could not put the previous app back leaves it elsewhere, and `open` would find nothing).
pub fn reopen(restart: bool, bundle_present: bool) -> bool { restart && bundle_present }

/// Called by the supervisor thread after the backend has stopped and before the app exits (the event loop still runs,
/// which the password prompt needs). Installs the kept update under `INSTALLING`; returns true when the app should be
/// reopened (`AppHandle::request_restart`), false for a plain exit.
pub fn finish() -> bool {
    let restart = update_flow::RESTART.load(SeqCst);
    let Some((app, cache, bundle)) = PREPARED.lock().ok().and_then(|p| p.as_ref().map(|p| (p.app.clone(), p.cache.clone(), p.bundle.clone()))) else {
        return false;
    };
    let ready = update_flow::ready();
    match exit_plan(ready, restart, ready && password_needed(&bundle)) {
        ExitPlan::Nothing => return reopen(restart, true),
        ExitPlan::LeaveForPassword => {
            log("install needs a password; use «Εγκατάσταση τώρα»");
            return false;
        }
        ExitPlan::Install => {}
    }
    update_flow::INSTALLING.store(true, SeqCst);
    let installed = match restore(&app, &cache) {
        None => {
            log("install skipped: the kept download could not be read");
            discard(&cache);
            false
        }
        Some((update, bytes)) => {
            let version = update.version.clone();
            log(&if restart { format!("installing {version} now, then restarting") } else { format!("installing {version} on exit") });
            match update.install(&bytes) {
                Ok(()) => {
                    log(&format!("installed {version}"));
                    discard(&cache);
                    true
                }
                Err(error) => {
                    log(&format!("install failed: {error}"));
                    // A download the signature check refuses never installs: fetch it again next time.
                    if failure(&error) == Some(Failure::Signature) { discard(&cache); }
                    false
                }
            }
        }
    };
    update_flow::INSTALLING.store(false, SeqCst);
    let present = std::fs::symlink_metadata(&bundle).is_ok();
    let again = reopen(restart, present);
    if restart && !again { log(&format!("not reopened: the app is not at {}", bundle.display())); }
    if restart && again && !installed { log("update not installed; reopening CrateMind"); }
    again
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_app_in_a_writable_bundle_updates_itself() {
        let exe = Path::new("/Applications/CrateMind.app/Contents/MacOS/cratemind-native");
        assert_eq!(bundle_of(exe), Some(PathBuf::from("/Applications/CrateMind.app")));
        assert_eq!(location_problem(exe, false), None);
        assert_eq!(location_problem(Path::new("/Users/dj/Applications/CrateMind.app/Contents/MacOS/x"), false), None);
        // A mounted DMG is read-only.
        assert_eq!(location_problem(Path::new("/Volumes/CrateMind/CrateMind.app/Contents/MacOS/x"), true), Some("a read-only volume"));
        // Gatekeeper's translocation, before the app was moved.
        let translocated = Path::new("/private/var/folders/xy/T/AppTranslocation/0A1B/d/CrateMind.app/Contents/MacOS/x");
        assert_eq!(location_problem(translocated, false), Some("a translocated path"));
        // A bare binary (cargo run, a dev build) or a broken layout.
        for path in ["/Users/dj/src/target/debug/cratemind-native", "/Applications/CrateMind.app/Contents/x",
            "/Applications/CrateMind/Contents/MacOS/x", "/Applications/CrateMind.app/Resources/MacOS/x", "x"] {
            assert_eq!(location_problem(Path::new(path), false), Some("outside an app bundle"), "{path}");
        }
    }

    #[test]
    fn a_download_needs_a_gibibyte_free_on_both_volumes() {
        let gib = 1u64 << 30;
        assert!(enough_space(Some(gib), Some(gib)));
        assert!(enough_space(Some(500 * gib), Some(2 * gib)));
        assert!(!enough_space(Some(gib - 1), Some(10 * gib)));
        assert!(!enough_space(Some(10 * gib), Some(gib - 1)));
        assert!(!enough_space(None, Some(10 * gib)), "an unknown amount counts as too little");
        assert!(!enough_space(Some(10 * gib), None));
    }

    #[test]
    fn the_password_is_needed_when_the_app_or_its_folder_is_not_ours_to_write() {
        assert!(!needs_password(true, true));
        assert!(needs_password(false, true));
        assert!(needs_password(true, false));
        assert!(needs_password(false, false));
        // A folder this test can write, and one it cannot (the root of the disk, unless the tests run as root).
        let dir = std::env::temp_dir();
        assert!(writable(&dir));
        if unsafe { libc::geteuid() } != 0 { assert!(!writable(Path::new("/System"))); }
    }

    #[test]
    fn nothing_published_is_no_error_and_every_other_answer_has_its_reason() {
        assert_eq!(failure(&UpdaterError::ReleaseNotFound), None);
        assert_eq!(failure(&UpdaterError::Network("Download request failed with status: 404".into())), Some(Failure::Network));
        assert_eq!(failure(&UpdaterError::MissingSignedVersion), Some(Failure::Signature));
        assert_eq!(failure(&UpdaterError::SignedVersionMismatch { signed: "1.0.0".into(), announced: "1.0.1".into() }), Some(Failure::Signature));
        assert_eq!(failure(&UpdaterError::SignatureUtf8("x".into())), Some(Failure::Signature));
        assert_eq!(failure(&UpdaterError::Io(std::io::Error::from(std::io::ErrorKind::StorageFull))), Some(Failure::Disk));
        assert_eq!(failure(&UpdaterError::Io(std::io::Error::from(std::io::ErrorKind::ConnectionReset))), Some(Failure::Network));
        assert_eq!(failure(&UpdaterError::PreviousAppNotRestored(PathBuf::from("/tmp/x"))), Some(Failure::Install));
        assert_eq!(failure(&UpdaterError::TempDirNotOnSameMountPoint), Some(Failure::Install));
        assert_eq!(failure(&UpdaterError::TargetsNotFound(vec!["darwin-aarch64".into()])), Some(Failure::Other));
        assert_eq!(failure(&UpdaterError::EmptyEndpoints), Some(Failure::Other));
    }

    #[test]
    fn the_percent_counts_bytes_of_a_known_total() {
        assert_eq!(download_percent(0, Some(200)), Some(0));
        assert_eq!(download_percent(84, Some(200)), Some(42));
        assert_eq!(download_percent(200, Some(200)), Some(100));
        assert_eq!(download_percent(300, Some(200)), Some(100), "never past 100");
        assert_eq!(download_percent(10, None), None, "no Content-Length: the arc turns");
        assert_eq!(download_percent(10, Some(0)), None);
    }

    #[test]
    fn a_kept_download_is_ready_at_once_or_deleted() {
        let json = br#"{"version":"1.0.1"}"#;
        assert_eq!(kept_outcome(None, false, |_| unreachable!(), false), Kept::Nothing);
        assert_eq!(kept_outcome(Some(json), false, |_| unreachable!(), false), Kept::Discard, "metadata without its archive");
        assert_eq!(kept_outcome(None, true, |_| unreachable!(), false), Kept::Discard, "an archive without its metadata");
        assert_eq!(kept_outcome(Some(b"{oops"), true, |_| unreachable!(), false), Kept::Discard);
        assert_eq!(kept_outcome(Some(json), true, |value| { assert_eq!(value["version"], "1.0.1"); Ok(Some("1.0.1".into())) }, false), Kept::Ready("1.0.1".into()));
        assert_eq!(kept_outcome(Some(json), true, |_| Ok(None), false), Kept::Discard, "no longer an update (installed meanwhile)");
        assert_eq!(kept_outcome(Some(json), true, |_| Err("MissingSignedVersion".into()), false), Kept::Discard);
        assert_eq!(kept_outcome(Some(json), true, |_| Ok(Some("1.0.1-rc.3".into())), false), Kept::Discard, "a pre-release without the hook");
        assert_eq!(kept_outcome(Some(json), true, |_| Ok(Some("1.0.1-rc.3".into())), true), Kept::Ready("1.0.1-rc.3".into()));
    }

    #[test]
    fn an_ordinary_quit_never_asks_for_the_password_and_install_now_reopens_only_a_present_app() {
        assert_eq!(exit_plan(false, false, false), ExitPlan::Nothing);
        assert_eq!(exit_plan(false, true, true), ExitPlan::Nothing);
        assert_eq!(exit_plan(true, false, false), ExitPlan::Install);
        assert_eq!(exit_plan(true, false, true), ExitPlan::LeaveForPassword);
        assert_eq!(exit_plan(true, true, true), ExitPlan::Install, "«Εγκατάσταση τώρα» may ask");
        assert_eq!(exit_plan(true, true, false), ExitPlan::Install);
        assert!(reopen(true, true));
        assert!(!reopen(true, false));
        assert!(!reopen(false, true));
    }

    #[test]
    fn the_test_feed_is_an_absolute_https_address_only() {
        assert_eq!(test_feed_from(Some("https://example.org/rc3/latest.json")).map(|u| u.to_string()).as_deref(), Some("https://example.org/rc3/latest.json"));
        for bad in [None, Some(""), Some("http://example.org/latest.json"), Some("file:///tmp/latest.json"), Some("latest.json"), Some("https://")] {
            assert_eq!(test_feed_from(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn the_key_and_the_endpoint_come_from_the_committed_config_only() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.preview.conf.json")).unwrap();
        let updater = &config["plugins"]["updater"];
        assert_eq!(updater["requireSignedVersion"], true);
        assert_eq!(updater["endpoints"], serde_json::json!(["https://github.com/silver-gr/CrateMind/releases/latest/download/latest.json"]));
        // What Tauri does with it at start (`plugin.rs` deserialises `plugins.updater` into the plugin's Config, and a
        // failure there stops every Mac at launch): it must read, with the signed version required.
        let parsed: tauri_plugin_updater::Config = serde_json::from_value(updater.clone()).expect("the updater config reads");
        assert!(parsed.require_signed_version);
        assert!(!parsed.pubkey.is_empty());
        assert_eq!(parsed.endpoints.iter().map(|u| u.as_str()).collect::<Vec<_>>(), ["https://github.com/silver-gr/CrateMind/releases/latest/download/latest.json"]);
        assert!(!parsed.allow_downgrades && !parsed.dangerous_insecure_transport_protocol);
        // The key's own bytes (its end: the start is minisign's common "untrusted comment:" header) are in no source.
        let key = updater["pubkey"].as_str().unwrap();
        let tail = &key[key.len() - 40..];
        for source in [include_str!("updates_mac.rs"), include_str!("update_flow.rs"), include_str!("lib.rs"), include_str!("updates.rs")] {
            assert!(!source.contains(tail), "no second copy of the public key");
            assert!(!source.contains(concat!(".pub", "key(")), "the key is never set in code");
        }
        // The default config (builds without --preview) has no updater: the plugin is not registered there.
        let base: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert!(base["plugins"]["updater"].is_null());
    }
}
