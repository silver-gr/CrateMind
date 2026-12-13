//! Windows auto-update through Velopack: the adapter behind `update_flow` (which decides when to ask and what the title
//! bar shows). Checks GitHub Releases, downloads in the background, and installs a downloaded update only when CrateMind
//! closes, after the backend has stopped; «Εγκατάσταση τώρα» closes the app for that and reopens it. Changes only the
//! Velopack install folder (%LocalAppData%\CrateMind.Preview); in app data it only writes logs/updates.log (and keeps the
//! previous session's copy as updates.prev.log), through `update_flow::log`.
use crate::update_flow::{self, log, ExitStage, Failure, Feed, UpdateState, Waited};
use std::{
    ffi::OsString,
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering::SeqCst},
        mpsc, Arc,
    },
};
use velopack::{
    bundle,
    locator::{self, LocationContext, VelopackLocator},
    sources::{FileSource, GithubSource, NoneSource, UpdateSource},
    UpdateCheck, UpdateInfo, UpdateManager,
};

const FEED: &str = "https://github.com/silver-gr/CrateMind";
// Admission handshake, SeqCst store-then-load on both sides: a step that can write Update.exe runs
// only inside `busy`, never starts once `on_exit` has begun, and `on_exit` never overlaps one.
static BUSY: AtomicBool = AtomicBool::new(false);
static EXITING: AtomicBool = AtomicBool::new(false);
/// A test hook is set for this session (`-rc.N` versions count, and a QA run may update).
static HOOK: AtomicBool = AtomicBool::new(false);

fn test_dir() -> Option<PathBuf> {
    // Test hook: only an existing local folder replaces the GitHub feed (never set it with setx).
    std::env::var_os("CRATEMIND_UPDATE_TEST_DIR").map(PathBuf::from).filter(|dir| dir.is_absolute() && dir.is_dir())
}

fn source() -> Box<dyn UpdateSource> {
    match test_dir() {
        Some(dir) => {
            log(&format!("test feed {}", dir.display()));
            Box::new(FileSource::new(dir))
        }
        _ => Box::new(GithubSource::new(FEED, None, false)),
    }
}

fn busy<T>(step: impl FnOnce() -> T) -> Option<T> {
    BUSY.store(true, SeqCst);
    if EXITING.load(SeqCst) {
        BUSY.store(false, SeqCst);
        return None;
    }
    let result = step();
    BUSY.store(false, SeqCst);
    Some(result)
}

/// The newest downloaded full package that is newer than the installed version, and its version. A version that is not
/// a stable release (`update_flow::stable_version`) is never installed.
fn pending() -> Option<(VelopackLocator, PathBuf, String)> {
    let locator = locator::auto_locate_app_manifest(LocationContext::FromCurrentExe).ok()?;
    let (package, manifest) = locator::find_latest_full_package(&locator.get_packages_dir())?;
    let version = manifest.version.to_string();
    (manifest.version > locator.get_manifest_version() && update_flow::stable_version(&version, HOOK.load(SeqCst)))
        .then_some((locator, package, version))
}

/// Velopack overwrites Update.exe in place after a download, so a process exit mid-write leaves it
/// broken. The package was checksum-verified before its rename, so its copy is intact: extract it
/// to a sibling temp file, check it, and rename it over Update.exe (atomic on one volume).
fn repair_updater(locator: &VelopackLocator, package: &Path) -> bool {
    let target = locator.get_update_path();
    let temp = target.with_extension("exe.repair");
    let result = (|| -> Result<(), String> {
        let bundle = bundle::load_bundle_from_file(package).map_err(|e| e.to_string())?;
        bundle
            .extract_zip_predicate_to_path(|name| name.ends_with("Squirrel.exe"), &temp)
            .map_err(|e| e.to_string())?;
        let mut header = [0u8; 2];
        fs::File::open(&temp)
            .and_then(|mut file| file.read_exact(&mut header))
            .map_err(|e| e.to_string())?;
        if &header != b"MZ" {
            return Err("extracted file is not an executable".into());
        }
        fs::rename(&temp, &target).map_err(|e| e.to_string())
    })();
    match result {
        Ok(()) => {
            log("repaired Update.exe");
            true
        }
        Err(error) => {
            let _ = fs::remove_file(&temp);
            log(&format!("updater repair failed: {error}"));
            false
        }
    }
}

/// Velopack's errors as the title bar's reasons.
fn failure(error: &velopack::Error) -> Failure {
    match error {
        velopack::Error::Network(_) => Failure::Network,
        velopack::Error::Io(error) => update_flow::io_failure(error.kind()),
        velopack::Error::ChecksumInvalid(..) | velopack::Error::SizeInvalid(..) => Failure::Signature,
        _ => Failure::Other,
    }
}

/// Velopack sets no timeout on its GitHub requests, so each call runs on a worker thread and is given up when it stalls
/// (`update_flow::wait_with_stall`). A stalled worker may still hold `busy` (so `on_exit` defers), and no later call
/// starts while it runs (`worker`, cleared when it ends).
struct WindowsFeed {
    manager: Arc<UpdateManager>,
    info: Option<UpdateInfo>,
    worker: Arc<AtomicBool>,
}

impl WindowsFeed {
    /// A worker given up as stalled still runs: refuse, with a line in the log.
    fn refused(&self, what: &str) -> bool {
        let running = self.worker.load(SeqCst);
        if running {
            log(&format!("{what} refused: an earlier stalled request is still running"));
        }
        running
    }
}

impl Feed for WindowsFeed {
    fn check(&mut self) -> Result<Option<String>, Failure> {
        if self.refused("check") {
            return Err(Failure::Network);
        }
        let manager = self.manager.clone();
        let rx = update_flow::spawn_worker(&self.worker, move || manager.check_for_updates());
        match update_flow::wait_with_stall(&rx, None, update_flow::CHECK_STALL, &mut |_| {}) {
            Waited::Done(Ok(UpdateCheck::UpdateAvailable(info))) => {
                let version = info.TargetFullRelease.Version.clone();
                if !update_flow::stable_version(&version, HOOK.load(SeqCst)) {
                    log(&format!("{version} is not a stable release; not offered"));
                    return Ok(None);
                }
                self.info = Some(*info);
                Ok(Some(version))
            }
            Waited::Done(Ok(UpdateCheck::NoUpdateAvailable)) => {
                log("up to date");
                Ok(None)
            }
            Waited::Done(Ok(UpdateCheck::RemoteIsEmpty)) => {
                log("no update feed published yet");
                Ok(None)
            }
            Waited::Done(Err(error)) => {
                log(&format!("check failed: {error}"));
                Err(failure(&error))
            }
            Waited::Stalled => {
                log("check stalled");
                Err(Failure::Network)
            }
            Waited::Lost => {
                log("check failed: the check ended without an answer");
                Err(Failure::Other)
            }
        }
    }

    fn download(&mut self, progress: &mut dyn FnMut(Option<u8>)) -> Result<(), Failure> {
        let Some(info) = self.info.clone() else { return Err(Failure::Other) };
        if self.refused("download") {
            return Err(Failure::Network);
        }
        let version = info.TargetFullRelease.Version.clone();
        log(&format!("downloading {version}"));
        let (steps, reports) = mpsc::channel::<i16>();
        let manager = self.manager.clone();
        // The sender moves into the call and drops when it returns.
        let rx = update_flow::spawn_worker(&self.worker, move || busy(|| manager.download_updates(&info, Some(steps))));
        match update_flow::wait_with_stall(&rx, Some(&reports), update_flow::DOWNLOAD_STALL, &mut |value| progress(update_flow::percent(value))) {
            Waited::Done(Some(Ok(()))) => {
                log(&format!("downloaded {version}; installs when CrateMind closes"));
                Ok(())
            }
            Waited::Done(Some(Err(error))) => {
                log(&format!("download failed: {error}"));
                Err(failure(&error))
            }
            Waited::Done(None) => {
                log("download skipped: CrateMind is closing");
                Err(Failure::Other)
            }
            Waited::Stalled => {
                log("download stalled");
                Err(Failure::Network)
            }
            Waited::Lost => {
                log("download failed: the download ended without an answer");
                Err(Failure::Other)
            }
        }
    }
}

/// Starts the updater. Outside a Velopack install (dev runs, CI), or where `update_flow::gate` refuses (not a release
/// build, or a QA run without a test hook), it only publishes Unavailable.
pub fn start(
    data: &Path,
    switch: impl Fn() -> bool + Send + 'static,
    download_switch: impl Fn() -> bool + Send + 'static,
    publish: impl Fn(&UpdateState) + Send + 'static,
) {
    let hook = test_dir().is_some();
    HOOK.store(hook, SeqCst);
    let installed = locator::auto_locate_app_manifest(LocationContext::FromCurrentExe).is_ok();
    if !installed || !update_flow::gate(update_flow::release_build(), hook, update_flow::qa_app_data()) {
        let state = update_flow::set(UpdateState { phase: update_flow::Phase::Unavailable, ..UpdateState::default() });
        return publish(&state);
    }
    let previous = update_flow::init_log(data);
    std::thread::spawn(move || {
        // A package downloaded in an earlier session: ready at once, no checks.
        if let Some((locator, package, version)) = pending() {
            busy(|| repair_updater(&locator, &package));
            let state = update_flow::set(update_flow::ready_at_start(&version, &previous));
            return publish(&state);
        }
        let manager = match UpdateManager::new_boxed(source(), None, None) {
            Ok(manager) => Arc::new(manager),
            Err(error) => {
                // Settings then says this install does not update itself, and offers no «Έλεγχος τώρα» that could not act.
                log(&format!("updater unavailable: {error}"));
                let state = update_flow::set(UpdateState { phase: update_flow::Phase::Unavailable, ..UpdateState::default() });
                return publish(&state);
            }
        };
        let (wake, woken) = mpsc::channel();
        update_flow::install_wake(wake);
        let mut feed = WindowsFeed { manager, info: None, worker: Arc::new(AtomicBool::new(false)) };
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

/// After a hand-over that did not happen while «Εγκατάσταση τώρα» closed the app: start it again with the same
/// arguments (single-instance has already released its mutex: plugins get `RunEvent::Exit` first).
// The process exits right after this, so the child is never waited for.
#[allow(clippy::zombie_processes)]
fn reopen(args: &[OsString], why: &str) {
    log(&format!("{why}; reopening CrateMind"));
    if let Err(error) = std::env::current_exe().and_then(|exe| std::process::Command::new(exe).args(args).spawn()) {
        log(&format!("reopen failed: {error}"));
    }
}

/// Called from `RunEvent::Exit`, after the backend has stopped: hands a downloaded update to Update.exe, which waits for
/// this process to exit and then installs it. With «Εγκατάσταση τώρα» (`update_flow::RESTART`) it reopens the app
/// afterwards, with this process's arguments (so a QA run reopens on its fixture); an ordinary close passes none. What it
/// logs and when it reopens is `update_flow::exit_outcome`, tested on every platform.
pub fn on_exit() {
    EXITING.store(true, SeqCst);
    let restart = update_flow::RESTART.load(SeqCst);
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    let stage = if BUSY.load(SeqCst) {
        ExitStage::Busy
    } else {
        match pending() {
            None => ExitStage::NothingPending,
            // Velopack launches Update.exe without checking it, so a failed repair must block the apply.
            Some((locator, package, _)) if !repair_updater(&locator, &package) => ExitStage::RepairFailed,
            Some(_) => {
                let applied = UpdateManager::new_boxed(Box::new(NoneSource {}), None, None).and_then(|manager| {
                    let Some(asset) = manager.get_update_pending_restart() else { return Ok(None) };
                    manager.wait_exit_then_apply_updates(&asset, false, restart, update_flow::apply_args(restart, &args))?;
                    Ok(Some(asset.Version))
                });
                match applied {
                    Ok(version) => ExitStage::Applied(version),
                    Err(error) => ExitStage::ApplyFailed(error.to_string()),
                }
            }
        }
    };
    let (line, why) = update_flow::exit_outcome(restart, &stage);
    if let Some(line) = line {
        log(&line);
    }
    if let Some(why) = why {
        reopen(&args, why);
    }
}
