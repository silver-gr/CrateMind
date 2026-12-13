//! The updater's one state machine, on every platform (plan .omc/plans/2026-12-08-title-bar-updates.md, section 2).
//! A platform adapter (`updates.rs` on Windows, `updates_mac.rs` on the Mac) only answers `Feed::check` and `Feed::download`; when to ask, what the
//! title bar shows and the log file live here, so `cargo test` on any runner covers them.
//!
//! Rhythm: the first check ten seconds after launch, then once a day while the app stays open (an hour after a failed
//! one), read by wall-clock time on a 15-minute tick (an `Instant` stops while a Mac sleeps). A find waiting for the
//! user's download request, and a Ready update, suspend checks.
//! Errors never show in the title bar: the state goes back to Idle with `error` set, which Settings puts into words.
use serde::Serialize;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering::SeqCst},
        mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

/// The first check after launch: only the grace for the backend's start and its launch backup, so a download does not
/// land on them (two minutes until 2026-12-08, the owner's: "absolute bare minimum"). The help text, docs/PRIVACY and the
/// README say «δέκα δευτερόλεπτα» (frontend/tests/updateTwins.test.ts).
pub const CHECK_DELAY: Duration = Duration::from_secs(10);
/// How often the loop wakes to see whether a check is due.
pub const TICK: Duration = Duration::from_secs(15 * 60);
/// After an answer. The help says «μία φορά τη μέρα».
pub const RECHECK_EVERY: Duration = Duration::from_secs(24 * 60 * 60);
/// After a failed check or download.
pub const RETRY_AFTER: Duration = Duration::from_secs(60 * 60);
/// «Βρέθηκε ενημέρωση» stays at least this long before the download starts.
pub const FOUND_DWELL: Duration = Duration::from_secs(3);
/// «Έλεγχος τώρα» is ignored within this time of the last check's start (GitHub allows 60 requests an hour per IP).
pub const WAKE_GAP: Duration = Duration::from_secs(60);
/// A check may take this long before it counts as stalled.
pub const CHECK_STALL: Duration = Duration::from_secs(2 * 60);
/// A download stalls when this long passes with no progress report (a no-progress limit, never a total one).
pub const DOWNLOAD_STALL: Duration = Duration::from_secs(10 * 60);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase { Idle, Checking, Found, Downloading, Ready, Unavailable }

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Failure { Network, Signature, Disk, Install, Location, Other }

/// What the page is told (`window.__cratemindUpdate`, event `cm:update`; frontend lib/appUpdate.ts parses it strictly).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct UpdateState {
    pub phase: Phase,
    pub version: Option<String>,
    pub percent: Option<u8>,
    pub error: Option<Failure>,
    pub needs_password: bool,
    pub checked_at: Option<u64>,
}
impl Default for UpdateState {
    fn default() -> Self { Self { phase: Phase::Idle, version: None, percent: None, error: None, needs_password: false, checked_at: None } }
}

/// One platform's updater. `Ok(None)` is "up to date", and also "no update published": an answer, never a failure.
pub trait Feed {
    fn check(&mut self) -> Result<Option<String>, Failure>;
    fn download(&mut self, progress: &mut dyn FnMut(Option<u8>)) -> Result<(), Failure>;
    /// After a find: whether installing it will need the administrator's password (the Mac, when this user may not
    /// write the app or its folder). Such an update waits for «Εγκατάσταση τώρα»; Windows never needs one.
    fn needs_password(&self) -> bool { false }
}

/// The clock and the wait, injected so tests run without real waits.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ask { Check, Download }
pub enum Tick { Timeout, Wake(Ask), Stop }
pub trait Clock {
    /// Wall-clock seconds since the Unix epoch.
    fn now(&self) -> u64;
    /// Waits up to `limit` for a wake.
    fn wait(&self, wake: &Receiver<Ask>, limit: Duration) -> Tick;
    fn sleep(&self, limit: Duration);
}
pub struct SystemClock;
impl Clock for SystemClock {
    fn now(&self) -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs()) }
    fn wait(&self, wake: &Receiver<Ask>, limit: Duration) -> Tick {
        match wake.recv_timeout(limit) {
            Ok(ask) => Tick::Wake(ask),
            Err(RecvTimeoutError::Timeout) => Tick::Timeout,
            Err(RecvTimeoutError::Disconnected) => Tick::Stop,
        }
    }
    fn sleep(&self, limit: Duration) { std::thread::sleep(limit) }
}

// ---- Shared state ----------------------------------------------------------------------------------------------

static STATE: Mutex<Option<UpdateState>> = Mutex::new(None);
static WAKE: Mutex<Option<Sender<Ask>>> = Mutex::new(None);
/// «Εγκατάσταση τώρα» was pressed and the app is closing for it: the adapter's exit step installs and reopens the app.
pub static RESTART: AtomicBool = AtomicBool::new(false);
/// Set on the Mac while an install runs at exit (`updates_mac::finish`): a quit that cannot be prevented (the Dock's
/// «Quit», a logout) waits for it, at most `wait_flag`'s limit.
pub static INSTALLING: AtomicBool = AtomicBool::new(false);

/// Waits while `flag` is set, at most `limit`. True when it cleared in time (or was never set).
pub fn wait_flag(flag: &AtomicBool, limit: Duration) -> bool {
    let deadline = Instant::now() + limit;
    while flag.load(SeqCst) {
        if Instant::now() >= deadline { return false; }
        std::thread::sleep(Duration::from_millis(50).min(limit));
    }
    true
}

/// A copy of the current state (the lock is released before the caller does anything with it).
pub fn current() -> UpdateState { STATE.lock().map(|s| s.clone().unwrap_or_default()).unwrap_or_default() }
fn store(state: &UpdateState) { if let Ok(mut s) = STATE.lock() { *s = Some(state.clone()); } }
/// Sets the state and returns a copy for publishing (the caller publishes after the lock is gone).
pub fn set(state: UpdateState) -> UpdateState { store(&state); state }
/// A downloaded update waits to be installed.
pub fn ready() -> bool { current().phase == Phase::Ready }
/// The page's «Έλεγχος τώρα»: wakes the loop; false when no updater runs in this session.
pub fn wake() -> bool { WAKE.lock().ok().and_then(|w| w.as_ref().map(|tx| tx.send(Ask::Check).is_ok())).unwrap_or(false) }
pub fn install_wake(tx: Sender<Ask>) { if let Ok(mut w) = WAKE.lock() { *w = Some(tx); } }

pub fn download_now() -> Result<(), &'static str> {
    const UNAVAILABLE: &str = "Αυτή η εγκατάσταση δεν ενημερώνεται μόνη της.";
    // Keep the phase stable through the send. Leaving Found must come after any accepted ask,
    // so the drain for this check can consume it before a later check finds another update.
    let state = STATE.lock().map_err(|_| UNAVAILABLE)?;
    let phase = state.as_ref().map_or(Phase::Idle, |s| s.phase);
    if matches!(phase, Phase::Downloading | Phase::Ready) { return Ok(()); }
    let wake = WAKE.lock().map_err(|_| UNAVAILABLE)?;
    let tx = wake.as_ref().ok_or(UNAVAILABLE)?;
    if phase == Phase::Found {
        tx.send(Ask::Download).map_err(|_| UNAVAILABLE)
    } else {
        Err("Δεν υπάρχει ενημέρωση για λήψη.")
    }
}

/// The script that tells the page: fixed text around serde's JSON (no other interpolation).
pub fn page_script(state: &UpdateState) -> String {
    let json = serde_json::to_string(state).unwrap_or_else(|_| "null".into());
    format!("window.__cratemindUpdate={json};window.dispatchEvent(new CustomEvent('cm:update',{{detail:{json}}}))")
}

// ---- Versions ----------------------------------------------------------------------------------------------------

/// Only `1.2.3` (each part 1-4 digits) is ever offered; `1.2.3-rc.N` too while a test hook is set.
/// Shared vectors: backend/tests/fixtures/twins/update_versions.json.
pub fn stable_version(version: &str, hook: bool) -> bool {
    let digits = |s: &str, max: usize| !s.is_empty() && s.len() <= max && s.bytes().all(|b| b.is_ascii_digit());
    let (core, pre) = match version.split_once('-') { Some((core, pre)) => (core, Some(pre)), None => (version, None) };
    let parts: Vec<&str> = core.split('.').collect();
    let core_ok = parts.len() == 3 && parts.iter().all(|p| digits(p, 4));
    core_ok && match pre {
        None => true,
        Some(pre) => hook && pre.strip_prefix("rc.").is_some_and(|n| digits(n, 3)),
    }
}

/// `1.2.3` or `1.2.3-rc.N` as numbers (the forms `stable_version` lets through with a hook).
fn version_parts(version: &str) -> Option<([u32; 3], Option<u32>)> {
    if !stable_version(version, true) { return None; }
    let (core, pre) = match version.split_once('-') { Some((core, pre)) => (core, Some(pre)), None => (version, None) };
    let mut parts = core.split('.').map(|p| p.parse::<u32>().ok());
    let core = [parts.next()??, parts.next()??, parts.next()??];
    let pre = match pre { Some(pre) => Some(pre.strip_prefix("rc.")?.parse::<u32>().ok()?), None => None };
    Some((core, pre))
}

/// Whether `remote` is offered over the running `current` version: it must pass `stable_version` (so a pre-release
/// only with a test hook) and be newer, by semver's order for these forms (1.0.0 is newer than 1.0.0-rc.3, rc.10 than
/// rc.9). A current version this cannot read is offered nothing. The Mac's version comparator; shared vectors in
/// backend/tests/fixtures/twins/update_versions.json (`comparisons`).
pub fn offered(current: &str, remote: &str, hook: bool) -> bool {
    if !stable_version(remote, hook) { return false; }
    let (Some((remote_core, remote_pre)), Some((current_core, current_pre))) = (version_parts(remote), version_parts(current)) else { return false };
    match remote_core.cmp(&current_core) {
        std::cmp::Ordering::Greater => true,
        std::cmp::Ordering::Less => false,
        std::cmp::Ordering::Equal => match (remote_pre, current_pre) {
            (None, Some(_)) => true,
            (Some(remote), Some(current)) => remote > current,
            _ => false,
        },
    }
}

/// The short name the title bar and the install question use: «v1.0» for 1.0.0, «v1.0.1», «v1.0-rc.2»; "" for a version
/// the page would refuse (frontend lib/appUpdate.ts `updateVersionText`, same vectors).
pub fn version_text(version: &str) -> String {
    if !stable_version(version, true) { return String::new(); }
    let (core, pre) = match version.split_once('-') { Some((core, pre)) => (core, Some(pre)), None => (version, None) };
    let parts: Vec<&str> = core.split('.').collect();
    let mut text = format!("v{}.{}", parts[0], parts[1]);
    if parts[2] != "0" { text.push('.'); text.push_str(parts[2]); }
    if let Some(pre) = pre { text.push('-'); text.push_str(pre); }
    text
}

/// An I/O error's kind as the title bar's reason: a connection that drops mid-stream is the network's, a full disk the
/// disk's (Velopack hands both over as `Io`).
pub fn io_failure(kind: std::io::ErrorKind) -> Failure {
    use std::io::ErrorKind::*;
    match kind {
        ConnectionReset | ConnectionAborted | TimedOut | UnexpectedEof => Failure::Network,
        StorageFull => Failure::Disk,
        _ => Failure::Other,
    }
}

/// Velopack reports 0-100 in steps; anything else is clamped.
pub fn percent(value: i16) -> Option<u8> { Some(value.clamp(0, 100) as u8) }

// ---- When an updater runs at all ---------------------------------------------------------------------------------

/// Only a build made by the release workflow (CRATEMIND_RELEASE_BUILD=1 at compile time) or a session with a test hook
/// updates itself, and never a QA run (`--qa-app-data`) without a hook: a local build must never be replaced by a release.
pub fn gate(release_build: bool, hook: bool, qa_app_data: bool) -> bool { hook || (release_build && !qa_app_data) }
pub fn release_build() -> bool { option_env!("CRATEMIND_RELEASE_BUILD") == Some("1") }
pub fn qa_app_data() -> bool { std::env::args().any(|arg| arg == "--qa-app-data") }

// ---- The log ------------------------------------------------------------------------------------------------------

static LOG: OnceLock<PathBuf> = OnceLock::new();

/// `logs/updates.log` for this session; the previous session's is kept as `updates.prev.log`. Returns that file's
/// text, which holds the previous session's hand-over line.
pub fn init_log(data: &Path) -> String {
    let logs = data.join("logs");
    let _ = fs::create_dir_all(&logs);
    let path = logs.join("updates.log");
    let previous = logs.join("updates.prev.log");
    let _ = fs::rename(&path, &previous);
    let _ = LOG.set(path);
    fs::read(&previous).ok().filter(|b| b.len() <= 1024 * 1024).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default()
}

pub fn log(message: &str) {
    let Some(path) = LOG.get() else { return };
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "{now} {message}");
    }
}

/// Did the previous session hand `version` over for installing (`applying <v> …` on Windows, `installing <v> …` on the
/// Mac)? If that version is pending again, the install failed.
pub fn handed_over(previous_log: &str, version: &str) -> bool {
    previous_log.lines().filter_map(|line| line.split_once(' ').map(|(_, message)| message)).any(|message| {
        [format!("applying {version} "), format!("installing {version} ")].iter().any(|start| message.starts_with(start.as_str()))
    })
}

/// The state for an update already downloaded at launch.
pub fn ready_at_start(version: &str, previous_log: &str) -> UpdateState {
    UpdateState { phase: Phase::Ready, version: Some(version.into()), error: handed_over(previous_log, version).then_some(Failure::Install), ..UpdateState::default() }
}

// ---- Waiting on a worker -----------------------------------------------------------------------------------------

#[derive(Debug, PartialEq, Eq)]
pub enum Waited<T> { Done(T), Stalled, Lost }

/// Clears the worker's flag when the worker ends, also by a panic.
struct Alive(Arc<AtomicBool>);
impl Drop for Alive { fn drop(&mut self) { self.0.store(false, SeqCst); } }

/// Runs `work` on a worker thread and returns where its result arrives. `alive` is set until the worker ends (cleared
/// before the result is sent), so a caller that gave a stalled worker up refuses new calls only while it still runs.
pub fn spawn_worker<T: Send + 'static>(alive: &Arc<AtomicBool>, work: impl FnOnce() -> T + Send + 'static) -> Receiver<T> {
    let (tx, rx) = mpsc::channel();
    alive.store(true, SeqCst);
    let guard = Alive(alive.clone());
    std::thread::spawn(move || {
        let result = work();
        drop(guard);
        let _ = tx.send(result);
    });
    rx
}

/// Logs `message` only when it is not the last one logged through `memo`; `None` forgets it (a reason that would repeat
/// on every tick, such as an unreadable switch, is logged once until it changes or goes away). True when it logged.
pub fn log_changed(memo: &Mutex<Option<String>>, message: Option<&str>) -> bool {
    let Ok(mut last) = memo.lock() else { return false };
    match message {
        None => { *last = None; false }
        Some(message) if last.as_deref() == Some(message) => false,
        Some(message) => { *last = Some(message.to_string()); drop(last); log(message); true }
    }
}

/// Waits for a worker's result. `limit` runs from the start and again from each progress report, so with progress it is
/// a no-progress limit. A worker that ends without a result (a panic) is `Lost`.
pub fn wait_with_stall<T>(result: &Receiver<T>, progress: Option<&Receiver<i16>>, limit: Duration, on_progress: &mut dyn FnMut(i16)) -> Waited<T> {
    let poll = Duration::from_millis(100).min(limit);
    let mut deadline = Instant::now() + limit;
    let mut drain = |deadline: &mut Instant| {
        if let Some(progress) = progress {
            while let Ok(value) = progress.try_recv() { on_progress(value); *deadline = Instant::now() + limit; }
        }
    };
    loop {
        drain(&mut deadline);
        match result.recv_timeout(poll) {
            Ok(value) => { drain(&mut deadline); return Waited::Done(value); }
            Err(RecvTimeoutError::Disconnected) => return Waited::Lost,
            Err(RecvTimeoutError::Timeout) => if Instant::now() >= deadline { drain(&mut deadline); if Instant::now() >= deadline { return Waited::Stalled; } },
        }
    }
}

// ---- The loop -----------------------------------------------------------------------------------------------------

/// Is an automatic check due? Never checked this session; a day after an answer; an hour after a failure; or the clock
/// went back.
pub fn is_due(now: u64, last: Option<(u64, bool)>) -> bool {
    match last {
        None => true,
        Some((at, failed)) => now < at || now - at >= if failed { RETRY_AFTER } else { RECHECK_EVERY }.as_secs(),
    }
}

pub struct Loop<'a> {
    pub feed: &'a mut dyn Feed,
    pub clock: &'a dyn Clock,
    pub wake: &'a Receiver<Ask>,
    /// «Αυτόματος έλεγχος για ενημερώσεις», read again at each due tick.
    pub switch: &'a dyn Fn() -> bool,
    /// «Αυτόματη λήψη ενημερώσεων», read when a check finds an update.
    pub download_switch: &'a dyn Fn() -> bool,
    pub publish: &'a dyn Fn(&UpdateState),
    /// A test hook is set: `-rc.N` versions count.
    pub hook: bool,
}

impl Loop<'_> {
    fn show(&self, state: UpdateState) -> UpdateState {
        let state = set(state);
        (self.publish)(&state);
        state
    }

    fn idle(&self, error: Option<Failure>) -> UpdateState {
        self.show(UpdateState { error, checked_at: Some(self.clock.now()), ..UpdateState::default() })
    }

    fn check(&mut self, before: UpdateState) -> UpdateState {
        self.show(UpdateState { phase: Phase::Checking, error: None, ..before });
        let version = match self.feed.check() {
            Ok(Some(version)) if stable_version(&version, self.hook) => version,
            Ok(_) => return self.idle(None),
            Err(failure) => return self.idle(Some(failure)),
        };
        let found = UpdateState {
            phase: Phase::Found,
            version: Some(version),
            needs_password: self.feed.needs_password(),
            checked_at: Some(self.clock.now()),
            ..UpdateState::default()
        };
        let automatic = (self.download_switch)();
        let found = self.show(found);
        if !automatic {
            log("found, waiting for the user");
            return found;
        }
        self.clock.sleep(FOUND_DWELL);
        self.download(found)
    }

    fn download(&mut self, base: UpdateState) -> UpdateState {
        self.show(UpdateState { phase: Phase::Downloading, ..base.clone() });
        let mut last: Option<u8> = None;
        let publish = self.publish;
        let result = self.feed.download(&mut |value| {
            if value.is_some() && value != last {
                last = value;
                let state = set(UpdateState { phase: Phase::Downloading, percent: value, ..base.clone() });
                publish(&state);
            }
        });
        match result {
            Ok(()) => self.show(UpdateState { phase: Phase::Ready, ..base }),
            Err(failure) => self.idle(Some(failure)),
        }
    }

    /// Runs until an update is ready or the clock says stop.
    pub fn run(&mut self) {
        let mut state = UpdateState::default();
        let mut limit = CHECK_DELAY;
        let mut last = None;
        let mut last_start: Option<u64> = None;
        loop {
            let tick = self.clock.wait(self.wake, limit);
            limit = TICK;
            let download_asked = match tick {
                Tick::Stop => return,
                Tick::Wake(Ask::Download) => true,
                _ if state.phase == Phase::Found => false,
                Tick::Timeout | Tick::Wake(Ask::Check) => {
                    let now = self.clock.now();
                    let manual = matches!(tick, Tick::Wake(Ask::Check))
                        && last_start.is_none_or(|s| now < s || now - s >= WAKE_GAP.as_secs());
                    if !(manual || is_due(now, last) && (self.switch)()) { continue; }
                    last_start = Some(now);
                    let started = self.clock.now();
                    state = self.check(state);
                    last = Some((started, state.error.is_some()));
                    // This check answers queued checks. Coalesce queued downloads for this find only,
                    // including any sent during Found's publication or the automatic dwell.
                    let mut asked = false;
                    while let Ok(ask) = self.wake.try_recv() { asked |= ask == Ask::Download; }
                    asked
                }
            };
            if download_asked && state.phase == Phase::Found {
                log("download asked by the user");
                state = self.download(state);
                // Anything queued before the download finished was about the update just handled.
                while self.wake.try_recv().is_ok() {}
                if state.error.is_some() {
                    last = state.checked_at.map(|at| (at, true));
                }
            }
            if state.phase == Phase::Ready { return; }
        }
    }
}

// ---- The exit hand-over ---------------------------------------------------------------------------------------------

/// How far the adapter's exit step got (Windows `updates::on_exit`; the steps themselves log their own lines).
#[derive(Debug, PartialEq, Eq)]
pub enum ExitStage {
    /// A download or a repair still runs.
    Busy,
    /// No downloaded update newer than the installed version.
    NothingPending,
    /// Update.exe could not be restored from the package.
    RepairFailed,
    /// Update.exe was started with this version, or there was no asset to hand over (None).
    Applied(Option<String>),
    /// Starting Update.exe failed.
    ApplyFailed(String),
}

/// What the exit step logs and whether it reopens the app (only after «Εγκατάσταση τώρα», `restart`, and only when no
/// hand-over happened). The Windows proof reads `applying <v> on exit`.
pub fn exit_outcome(restart: bool, stage: &ExitStage) -> (Option<String>, Option<&'static str>) {
    let reopen = |why: &'static str| restart.then_some(why);
    match stage {
        ExitStage::Busy => (Some("update deferred: a download or repair is still running".into()), reopen("update not installed")),
        ExitStage::NothingPending | ExitStage::Applied(None) => (None, reopen("no update to install")),
        ExitStage::RepairFailed => (Some("update deferred: updater repair failed".into()), reopen("update not installed")),
        ExitStage::Applied(Some(version)) if restart => (Some(format!("applying {version} now, then restarting")), None),
        ExitStage::Applied(Some(version)) => (Some(format!("applying {version} on exit")), None),
        ExitStage::ApplyFailed(error) => (Some(format!("apply failed: {error}")), reopen("update not installed")),
    }
}

/// The arguments Update.exe restarts the app with: this process's only after «Εγκατάσταση τώρα»; an ordinary close
/// passes none, as before (the hand-over the Windows proof covers).
pub fn apply_args<T: Clone>(restart: bool, args: &[T]) -> Vec<T> { if restart { args.to_vec() } else { Vec::new() } }

/// Drains a channel without blocking (for tests and the adapter).
pub fn drained<T>(rx: &Receiver<T>) -> Vec<T> {
    let mut out = Vec::new();
    loop { match rx.try_recv() { Ok(v) => out.push(v), Err(TryRecvError::Empty | TryRecvError::Disconnected) => return out } }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::{Cell, RefCell}, collections::VecDeque, sync::mpsc};

    /// A clock that advances on every wait; scripted wakes arrive at given times; stops after `until`.
    struct FakeClock { now: Cell<u64>, until: u64, wakes: RefCell<VecDeque<(u64, Ask)>>, jumps: RefCell<VecDeque<(u64, u64)>> }
    impl FakeClock {
        fn new(until: u64) -> Self { Self { now: Cell::new(1_000_000), until, wakes: RefCell::new(VecDeque::new()), jumps: RefCell::new(VecDeque::new()) } }
        fn start(&self) -> u64 { 1_000_000 }
    }
    impl Clock for FakeClock {
        fn now(&self) -> u64 { self.now.get() }
        fn wait(&self, wake: &Receiver<Ask>, limit: Duration) -> Tick {
            if let Ok(ask) = wake.try_recv() { return Tick::Wake(ask); }
            let target = self.now.get() + limit.as_secs();
            let front = self.wakes.borrow().front().copied();
            if let Some((at, ask)) = front {
                if at <= target { self.wakes.borrow_mut().pop_front(); self.now.set(at.max(self.now.get())); return if at > self.until { Tick::Stop } else { Tick::Wake(ask) }; }
            }
            self.now.set(target);
            let jump = self.jumps.borrow().front().copied();
            if let Some((at, to)) = jump { if at <= target { self.jumps.borrow_mut().pop_front(); self.now.set(to); } }
            if self.now.get() > self.until { Tick::Stop } else { Tick::Timeout }
        }
        fn sleep(&self, limit: Duration) { self.now.set(self.now.get() + limit.as_secs()); }
    }

    struct FakeFeed { answers: VecDeque<Result<Option<String>, Failure>>, download: Result<(), Failure>, checks: Vec<u64>, downloads: usize }
    impl FakeFeed {
        fn new(answers: Vec<Result<Option<String>, Failure>>) -> Self { Self { answers: answers.into(), download: Ok(()), checks: vec![], downloads: 0 } }
    }
    impl Feed for FakeFeed {
        fn check(&mut self) -> Result<Option<String>, Failure> { self.answers.pop_front().unwrap_or(Ok(None)) }
        fn download(&mut self, progress: &mut dyn FnMut(Option<u8>)) -> Result<(), Failure> {
            self.downloads += 1;
            for p in [None, Some(5), Some(5), Some(50), Some(100)] { progress(p); }
            self.download
        }
    }

    // The tests share the module's static state, so they run one at a time.
    static SERIAL: Mutex<()> = Mutex::new(());

    fn run_loop(feed: &mut FakeFeed, clock: &FakeClock, switch: &dyn Fn() -> bool, hook: bool) -> Vec<UpdateState> {
        run_loop_with_download_switch(feed, clock, switch, &|| true, hook)
    }

    fn run_loop_with_download_switch(
        feed: &mut FakeFeed, clock: &FakeClock, switch: &dyn Fn() -> bool, download_switch: &dyn Fn() -> bool, hook: bool,
    ) -> Vec<UpdateState> {
        set(UpdateState::default());
        let (_tx, rx) = mpsc::channel();
        let seen = RefCell::new(Vec::new());
        let checks = RefCell::new(Vec::new());
        // A check is the moment Checking is published.
        let publish = |s: &UpdateState| { if s.phase == Phase::Checking { checks.borrow_mut().push(clock.now()); } seen.borrow_mut().push(s.clone()) };
        Loop { feed, clock, wake: &rx, switch, download_switch, publish: &publish, hook }.run();
        feed.checks = checks.into_inner();
        seen.into_inner()
    }
    const DAY: u64 = 24 * 3600;

    #[test]
    fn first_check_after_the_launch_delay_then_daily_and_hourly_after_a_failure() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let clock = FakeClock::new(1_000_000 + 2 * DAY);
        let mut feed = FakeFeed::new(vec![Ok(None), Err(Failure::Network), Ok(None)]);
        let states = run_loop(&mut feed, &clock, &|| true, false);
        let t0 = clock.start();
        assert_eq!(feed.checks[0], t0 + CHECK_DELAY.as_secs());
        // A day after the answer (on the 15-minute tick), then an hour after the failure.
        let first_daily = feed.checks[1];
        let first = t0 + CHECK_DELAY.as_secs();
        assert!(first_daily >= first + DAY && first_daily < first + DAY + 900, "{first_daily}");
        assert!(feed.checks[2] >= first_daily + 3600 && feed.checks[2] < first_daily + 3600 + 900);
        assert!(states.iter().any(|s| s.phase == Phase::Idle && s.error == Some(Failure::Network)));
        assert!(states.iter().all(|s| s.phase != Phase::Found));
    }

    #[test]
    fn no_automatic_check_with_the_switch_off_and_the_switch_is_read_at_each_tick() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let clock = FakeClock::new(1_000_000 + DAY);
        let mut feed = FakeFeed::new(vec![]);
        run_loop(&mut feed, &clock, &|| false, false);
        assert!(feed.checks.is_empty());
        let clock = FakeClock::new(1_000_000 + 3 * 3600);
        let on_after = clock.start() + 3600;
        let mut feed = FakeFeed::new(vec![]);
        let clock_ref = &clock;
        run_loop(&mut feed, &clock, &move || clock_ref.now() >= on_after, false);
        assert_eq!(feed.checks.len(), 1);
        assert!(feed.checks[0] >= on_after && feed.checks[0] < on_after + 900);
    }

    #[test]
    fn found_pauses_then_downloads_with_percent_steps_then_ready_and_stops() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let clock = FakeClock::new(1_000_000 + 3 * DAY);
        let mut feed = FakeFeed::new(vec![Ok(Some("1.0.1".into())), Ok(None)]);
        let states = run_loop(&mut feed, &clock, &|| true, false);
        assert_eq!(feed.checks.len(), 1, "no check after Ready");
        let phases: Vec<(Phase, Option<u8>)> = states.iter().map(|s| (s.phase, s.percent)).collect();
        assert_eq!(phases, vec![
            (Phase::Checking, None), (Phase::Found, None), (Phase::Downloading, None),
            (Phase::Downloading, Some(5)), (Phase::Downloading, Some(50)), (Phase::Downloading, Some(100)), (Phase::Ready, None),
        ]);
        assert!(ready());
        assert_eq!(states.last().unwrap().version.as_deref(), Some("1.0.1"));
        let found = states.iter().position(|s| s.phase == Phase::Found).unwrap();
        assert!(states[found].checked_at.is_some());
        set(UpdateState::default());
    }

    #[test]
    fn a_failed_download_goes_back_to_idle_with_its_reason_and_retries_in_an_hour() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let clock = FakeClock::new(1_000_000 + 3 * 3600);
        let mut feed = FakeFeed::new(vec![Ok(Some("1.0.1".into()))]);
        feed.download = Err(Failure::Disk);
        let states = run_loop(&mut feed, &clock, &|| true, false);
        let last = states.iter().find(|s| s.phase == Phase::Idle).unwrap();
        assert_eq!(last.error, Some(Failure::Disk));
        assert_eq!(last.version, None);
        assert!(feed.checks.len() >= 2 && feed.checks[1] - feed.checks[0] >= 3600 && feed.checks[1] - feed.checks[0] < 3600 + 900 + 3);
        assert!(!ready());
    }

    #[test]
    fn a_find_reads_the_download_switch_once_and_rests_until_a_restart_or_download() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let clock = FakeClock::new(1_000_000 + 2 * DAY);
        let first = clock.start() + CHECK_DELAY.as_secs();
        clock.wakes.borrow_mut().push_back((first + 120, Ask::Check));
        let mut feed = FakeFeed::new(vec![Ok(Some("1.0.1".into())), Ok(None)]);
        let reads = RefCell::new(Vec::new());
        // Off at Found, even though it would have read as on at launch and at a later check.
        let states = run_loop_with_download_switch(&mut feed, &clock, &|| true, &|| {
            reads.borrow_mut().push(clock.now());
            clock.now() != first
        }, false);
        assert_eq!(*reads.borrow(), [first]);
        assert_eq!(feed.checks, [first], "neither the manual request nor the daily tick rechecks");
        assert_eq!(feed.downloads, 0);
        assert_eq!(states.iter().map(|s| s.phase).collect::<Vec<_>>(), [Phase::Checking, Phase::Found]);

        let clock = FakeClock::new(1_000_000 + 600);
        let mut feed = FakeFeed::new(vec![Ok(None)]);
        let states = run_loop(&mut feed, &clock, &|| true, false);
        assert_eq!(feed.checks, [first]);
        assert_eq!(states[0].checked_at, None);
        assert!(states.iter().all(|s| s.version.is_none()));
    }

    #[test]
    fn a_download_request_in_idle_never_starts_a_check_at_either_wait() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        for after_launch in [false, true] {
            let at = if after_launch { 20 } else { 5 };
            let clock = FakeClock::new(1_000_000 + at + 1);
            let asked_at = clock.start() + at;
            clock.wakes.borrow_mut().push_back((asked_at, Ask::Download));
            let mut feed = FakeFeed::new(vec![]);
            run_loop(&mut feed, &clock, &|| clock.now() >= asked_at, false);
            assert!(feed.checks.is_empty());
        }
    }

    #[test]
    fn an_asked_download_runs_immediately_even_during_the_check_cooldown() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let first = 1_000_000 + CHECK_DELAY.as_secs();
        let clock = FakeClock::new(first + 1);
        clock.wakes.borrow_mut().push_back((first + 1, Ask::Download));
        let mut feed = FakeFeed::new(vec![Ok(Some("1.0.1".into()))]);
        let states = run_loop_with_download_switch(&mut feed, &clock, &|| true, &|| false, false);
        assert_eq!(clock.now(), first + 1, "there is no dwell for an asked download");
        assert_eq!(feed.checks, [first]);
        assert_eq!(feed.downloads, 1);
        assert_eq!(states[1].phase, Phase::Found);
        assert_eq!(states[2].phase, Phase::Downloading);
        assert_eq!(states.last().unwrap().phase, Phase::Ready);
        assert!(!RESTART.load(SeqCst), "downloading never requests an install");
    }

    #[test]
    fn an_asked_download_failure_starts_a_new_retry_interval_and_respects_the_check_switch() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        for check_on in [true, false] {
            let failure_at = 1_000_000 + 4 * 3600;
            let retry_at = failure_at + RETRY_AFTER.as_secs();
            let clock = FakeClock::new(retry_at + TICK.as_secs());
            let first = clock.start() + CHECK_DELAY.as_secs();
            if !check_on { clock.wakes.borrow_mut().push_back((first, Ask::Check)); }
            clock.wakes.borrow_mut().push_back((failure_at, Ask::Download));
            let mut feed = FakeFeed::new(vec![Ok(Some("1.0.1".into()))]);
            feed.download = Err(Failure::Disk);
            let states = run_loop_with_download_switch(&mut feed, &clock, &|| check_on, &|| false, false);
            assert_eq!(feed.downloads, 1);
            let failed = states.iter().find(|state| state.error.is_some()).unwrap();
            assert_eq!(*failed, UpdateState { error: Some(Failure::Disk), checked_at: Some(failure_at), ..UpdateState::default() });
            let expected = if check_on { vec![first, retry_at] } else { vec![first] };
            assert_eq!(feed.checks, expected);
        }
    }

    #[test]
    fn a_check_drains_queued_downloads_only_for_its_own_find() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        for (automatic, result, expected) in [
            (false, Err(Failure::Disk), Phase::Found),
            (true, Ok(()), Phase::Ready),
            (true, Err(Failure::Disk), Phase::Found),
        ] {
            let clock = FakeClock::new(1_000_000 + 2 * 3600);
            let (tx, rx) = mpsc::channel();
            install_wake(tx);
            let mut feed = FakeFeed::new(vec![Ok(Some("1.0.1".into())), Ok(Some("1.0.2".into()))]);
            feed.download = result;
            let automatic = Cell::new(automatic);
            let download_switch = || automatic.replace(false);
            let first_download_at = Cell::new(None);
            let publish = |state: &UpdateState| {
                if state.phase == Phase::Found && state.version.as_deref() == Some("1.0.1") {
                    assert_eq!(download_now(), Ok(()));
                    assert_eq!(download_now(), Ok(()));
                }
                if state.phase == Phase::Downloading && state.percent.is_none() {
                    first_download_at.set(Some(clock.now()));
                    assert_eq!(download_now(), Ok(()));
                }
            };
            let dwell = if automatic.get() { FOUND_DWELL.as_secs() } else { 0 };
            Loop { feed: &mut feed, clock: &clock, wake: &rx, switch: &|| true, download_switch: &download_switch, publish: &publish, hook: false }.run();
            *WAKE.lock().unwrap() = None;
            assert_eq!(feed.downloads, 1, "duplicate and stale requests never download the later find");
            assert_eq!(first_download_at.get(), Some(clock.start() + CHECK_DELAY.as_secs() + dwell));
            assert_eq!(current().phase, expected);
            assert_eq!(current().version.as_deref(), Some(if expected == Phase::Found { "1.0.2" } else { "1.0.1" }));
        }
    }

    #[test]
    fn an_asked_download_discards_duplicates_before_another_check() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let clock = FakeClock::new(1_000_000 + 1200);
        let ask_at = clock.start() + 300;
        clock.wakes.borrow_mut().extend([(ask_at, Ask::Download), (ask_at + 120, Ask::Check)]);
        let (tx, rx) = mpsc::channel();
        let mut feed = FakeFeed::new(vec![Ok(Some("1.0.1".into())), Ok(Some("1.0.2".into()))]);
        feed.download = Err(Failure::Disk);
        let publish = |state: &UpdateState| {
            if state.phase == Phase::Downloading && state.percent.is_none() {
                // Simulate older messages sitting behind the first request picked by the wait.
                tx.send(Ask::Check).unwrap();
                tx.send(Ask::Download).unwrap();
            }
        };
        Loop { feed: &mut feed, clock: &clock, wake: &rx, switch: &|| true, download_switch: &|| false, publish: &publish, hook: false }.run();
        assert_eq!(feed.downloads, 1);
        assert_eq!(current().phase, Phase::Found);
        assert_eq!(current().version.as_deref(), Some("1.0.2"));
        assert_eq!(current().checked_at, Some(ask_at + 120));
    }

    #[test]
    fn a_pre_release_is_no_update_without_a_hook() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let clock = FakeClock::new(1_000_000 + 600);
        let mut feed = FakeFeed::new(vec![Ok(Some("1.0.0-rc.3".into()))]);
        let states = run_loop(&mut feed, &clock, &|| true, false);
        assert!(states.iter().all(|s| s.phase != Phase::Found));
        assert_eq!(states.last().unwrap(), &UpdateState { checked_at: states.last().unwrap().checked_at, ..UpdateState::default() });
        let clock = FakeClock::new(1_000_000 + 600);
        let mut feed = FakeFeed::new(vec![Ok(Some("1.0.0-rc.3".into()))]);
        let states = run_loop(&mut feed, &clock, &|| true, true);
        assert_eq!(states.last().unwrap().phase, Phase::Ready);
        set(UpdateState::default());
    }

    #[test]
    fn a_clock_that_jumps_forward_or_back_makes_a_check_due() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        // Forward, as after a sleep: the tick after the jump checks.
        let clock = FakeClock::new(1_000_000 + 3 * DAY);
        clock.jumps.borrow_mut().push_back((1_000_000 + 1800, 1_000_000 + 2 * DAY));
        let mut feed = FakeFeed::new(vec![]);
        run_loop(&mut feed, &clock, &|| true, false);
        assert_eq!(feed.checks[1], 1_000_000 + 2 * DAY);
        // Back: due at once.
        let clock = FakeClock::new(1_000_000 + 2 * 3600);
        clock.jumps.borrow_mut().push_back((1_000_000 + 1800, 1_000_000 - 3600));
        let mut feed = FakeFeed::new(vec![]);
        run_loop(&mut feed, &clock, &|| true, false);
        assert_eq!(feed.checks[1], 1_000_000 - 3600);
        assert!(is_due(10, Some((20, false))));
        assert!(!is_due(20 + 3599, Some((20, true))) && is_due(20 + 3600, Some((20, true))));
        assert!(!is_due(20 + DAY - 1, Some((20, false))) && is_due(20 + DAY, Some((20, false))));
    }

    #[test]
    fn check_now_works_with_the_switch_off_but_not_within_a_minute() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let clock = FakeClock::new(1_000_000 + 4 * 3600);
        let t0 = clock.start();
        clock.wakes.borrow_mut().extend([t0 + 30, t0 + 60, t0 + 3600].map(|at| (at, Ask::Check)));
        let mut feed = FakeFeed::new(vec![]);
        run_loop(&mut feed, &clock, &|| false, false);
        assert_eq!(feed.checks, vec![t0 + 30, t0 + 3600], "the wake 30 s after a check is ignored");
    }

    #[test]
    fn versions_follow_the_shared_vectors() {
        let file: serde_json::Value = serde_json::from_str(include_str!("../../../backend/tests/fixtures/twins/update_versions.json")).unwrap();
        let vectors = file["vectors"].as_array().unwrap();
        assert!(vectors.len() >= 10);
        for v in vectors {
            let version = v["version"].as_str().unwrap();
            assert_eq!(stable_version(version, false), v["stable"].as_bool().unwrap(), "{version:?}");
            assert_eq!(stable_version(version, true), v["with_hook"].as_bool().unwrap(), "{version:?} with hook");
            assert_eq!(version_text(version), v["text"].as_str().unwrap(), "{version:?} text");
        }
        assert_eq!(percent(-1), Some(0));
        assert_eq!(percent(55), Some(55));
        assert_eq!(percent(250), Some(100));
        use std::io::ErrorKind::*;
        for kind in [ConnectionReset, ConnectionAborted, TimedOut, UnexpectedEof] { assert_eq!(io_failure(kind), Failure::Network); }
        assert_eq!(io_failure(StorageFull), Failure::Disk);
        assert_eq!(io_failure(PermissionDenied), Failure::Other);
    }

    #[test]
    fn the_comparator_follows_the_shared_vectors() {
        let file: serde_json::Value = serde_json::from_str(include_str!("../../../backend/tests/fixtures/twins/update_versions.json")).unwrap();
        let cases = file["comparisons"].as_array().unwrap();
        assert!(cases.len() >= 10);
        for case in cases {
            let (current, remote) = (case["current"].as_str().unwrap(), case["remote"].as_str().unwrap());
            assert_eq!(offered(current, remote, false), case["offered"].as_bool().unwrap(), "{current} -> {remote}");
            assert_eq!(offered(current, remote, true), case["with_hook"].as_bool().unwrap(), "{current} -> {remote} with hook");
        }
        // Every version the vectors refuse is never offered, whatever the running version.
        for v in file["vectors"].as_array().unwrap() {
            let version = v["version"].as_str().unwrap();
            if !v["with_hook"].as_bool().unwrap() { assert!(!offered("0.0.1", version, true), "{version:?}"); }
        }
    }

    /// A feed that finds an update whose install needs the password.
    struct PasswordFeed;
    impl Feed for PasswordFeed {
        fn check(&mut self) -> Result<Option<String>, Failure> { Ok(Some("1.0.1".into())) }
        fn download(&mut self, _: &mut dyn FnMut(Option<u8>)) -> Result<(), Failure> { Ok(()) }
        fn needs_password(&self) -> bool { true }
    }

    #[test]
    fn a_find_carries_whether_its_install_needs_the_password() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        for automatic in [false, true] {
            let clock = FakeClock::new(1_000_000 + 600);
            if !automatic { clock.wakes.borrow_mut().push_back((clock.start() + 100, Ask::Download)); }
            let (_tx, rx) = mpsc::channel();
            let seen = RefCell::new(Vec::new());
            let publish = |s: &UpdateState| seen.borrow_mut().push(s.clone());
            Loop {
                feed: &mut PasswordFeed,
                clock: &clock,
                wake: &rx,
                switch: &|| true,
                download_switch: &|| automatic,
                publish: &publish,
                hook: false,
            }.run();
            let seen = seen.into_inner();
            assert_eq!(seen[1].phase, Phase::Found);
            assert!(seen[1..].iter().all(|s| s.needs_password));
            assert_eq!(seen.last().unwrap().phase, Phase::Ready);
        }
        // The default (Windows) never needs one.
        assert!(!FakeFeed::new(vec![]).needs_password());
        set(UpdateState::default());
    }

    #[test]
    fn a_quit_waits_for_an_install_only_up_to_its_limit() {
        let flag = Arc::new(AtomicBool::new(false));
        assert!(wait_flag(&flag, Duration::from_millis(10)), "nothing to wait for");
        flag.store(true, SeqCst);
        let start = Instant::now();
        assert!(!wait_flag(&flag, Duration::from_millis(120)), "an install that does not end is given up");
        assert!(start.elapsed() >= Duration::from_millis(120) && start.elapsed() < Duration::from_secs(5));
        let clear = flag.clone();
        let worker = std::thread::spawn(move || { std::thread::sleep(Duration::from_millis(80)); clear.store(false, SeqCst); });
        let start = Instant::now();
        assert!(wait_flag(&flag, Duration::from_secs(10)), "an install that ends releases the quit");
        assert!(start.elapsed() < Duration::from_secs(5));
        worker.join().unwrap();
    }

    #[test]
    fn the_page_script_is_fixed_text_around_json() {
        let state = UpdateState { phase: Phase::Downloading, version: Some("1.0.1".into()), percent: Some(42), error: None, needs_password: false, checked_at: Some(7) };
        let json = r#"{"phase":"downloading","version":"1.0.1","percent":42,"error":null,"needs_password":false,"checked_at":7}"#;
        assert_eq!(page_script(&state), format!("window.__cratemindUpdate={json};window.dispatchEvent(new CustomEvent('cm:update',{{detail:{json}}}))"));
        let failed = UpdateState { error: Some(Failure::Signature), ..UpdateState::default() };
        assert!(page_script(&failed).contains(r#""error":"signature""#));
        assert!(page_script(&UpdateState { phase: Phase::Unavailable, error: Some(Failure::Location), ..UpdateState::default() }).contains(r#""phase":"unavailable","version":null,"percent":null,"error":"location""#));
    }

    #[test]
    fn the_previous_log_tells_a_failed_install() {
        let log = "100 downloaded 1.0.1; installs when CrateMind closes\n200 applying 1.0.1 on exit\n";
        assert!(handed_over(log, "1.0.1"));
        assert!(!handed_over(log, "1.0.10"));
        assert!(!handed_over(log, "1.0"));
        assert!(handed_over("5 applying 1.0.2 now, then restarting", "1.0.2"));
        assert!(handed_over("5 installing 1.0.2 on exit", "1.0.2"));
        assert_eq!(ready_at_start("1.0.1", log).error, Some(Failure::Install));
        assert_eq!(ready_at_start("1.0.1", "").error, None);
        assert_eq!(ready_at_start("1.0.1", "").phase, Phase::Ready);
    }

    #[test]
    fn only_a_release_build_or_a_hook_updates_and_never_a_qa_run_without_a_hook() {
        assert!(gate(true, false, false));
        assert!(!gate(true, false, true));
        assert!(!gate(false, false, false));
        assert!(gate(false, true, true));
        assert!(gate(false, true, false));
        assert!(!release_build(), "local and test builds are never release builds");
    }

    #[test]
    fn a_stalled_worker_is_given_up_and_progress_resets_the_limit() {
        let (tx, rx) = mpsc::channel::<u8>();
        let start = Instant::now();
        assert_eq!(wait_with_stall(&rx, None, Duration::from_millis(80), &mut |_| {}), Waited::Stalled);
        assert!(start.elapsed() >= Duration::from_millis(80));
        drop(tx);
        assert_eq!(wait_with_stall(&rx, None, Duration::from_millis(80), &mut |_| {}), Waited::Lost);
        // Progress every 20 ms keeps a 600 ms limit alive for 800 ms; the result arrives after the progress stops. The wide
        // margin (580 ms of scheduler delay before a false stall) keeps the test steady on a loaded runner.
        let (tx, rx) = mpsc::channel::<&str>();
        let (ptx, prx) = mpsc::channel::<i16>();
        let worker = std::thread::spawn(move || {
            for p in 1..=40 { std::thread::sleep(Duration::from_millis(20)); let _ = ptx.send(p); }
            drop(ptx);
            let _ = tx.send("done");
        });
        let mut seen = vec![];
        let start = Instant::now();
        assert_eq!(wait_with_stall(&rx, Some(&prx), Duration::from_millis(600), &mut |p| seen.push(p)), Waited::Done("done"));
        assert!(start.elapsed() >= Duration::from_millis(600), "the progress outlasted the limit");
        assert_eq!(seen, (1..=40).collect::<Vec<i16>>());
        worker.join().unwrap();
        // No progress at all: the limit holds.
        let (_tx, rx) = mpsc::channel::<&str>();
        let (_ptx, prx) = mpsc::channel::<i16>();
        let start = Instant::now();
        assert_eq!(wait_with_stall(&rx, Some(&prx), Duration::from_millis(100), &mut |_| {}), Waited::Stalled);
        assert!(start.elapsed() >= Duration::from_millis(100));
    }

    /// A feed whose check takes 90 s of the fake clock; the first receives two «Έλεγχος τώρα» meanwhile.
    struct SlowFeed<'a> { clock: &'a FakeClock, wake: Sender<Ask>, checks: usize }
    impl Feed for SlowFeed<'_> {
        fn check(&mut self) -> Result<Option<String>, Failure> {
            self.checks += 1;
            if self.checks == 1 { let _ = self.wake.send(Ask::Check); let _ = self.wake.send(Ask::Check); }
            self.clock.now.set(self.clock.now.get() + 90);
            Ok(None)
        }
        fn download(&mut self, _: &mut dyn FnMut(Option<u8>)) -> Result<(), Failure> { Ok(()) }
    }

    #[test]
    fn wakes_that_arrive_during_a_check_are_answered_by_it() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        set(UpdateState::default());
        let clock = FakeClock::new(1_000_000 + 3600);
        let (tx, rx) = mpsc::channel();
        let mut feed = SlowFeed { clock: &clock, wake: tx, checks: 0 };
        // Left in the channel, they would start a second check right away: the first took longer than WAKE_GAP.
        Loop { feed: &mut feed, clock: &clock, wake: &rx, switch: &|| true, download_switch: &|| true, publish: &|_| {}, hook: false }.run();
        assert_eq!(feed.checks, 1);
    }

    #[test]
    fn found_stays_its_dwell_before_the_download() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        set(UpdateState::default());
        assert!(FOUND_DWELL >= Duration::from_secs(3));
        let clock = FakeClock::new(1_000_000 + 600);
        let mut feed = FakeFeed::new(vec![Ok(Some("1.0.1".into()))]);
        let (_tx, rx) = mpsc::channel();
        let seen = RefCell::new(Vec::new());
        let publish = |s: &UpdateState| seen.borrow_mut().push((s.phase, clock.now()));
        Loop { feed: &mut feed, clock: &clock, wake: &rx, switch: &|| true, download_switch: &|| true, publish: &publish, hook: false }.run();
        let seen = seen.into_inner();
        let at = |phase: Phase| seen.iter().find(|(p, _)| *p == phase).map(|(_, t)| *t).unwrap();
        assert_eq!(at(Phase::Downloading) - at(Phase::Found), FOUND_DWELL.as_secs());
        set(UpdateState::default());
    }

    #[test]
    fn a_worker_is_alive_until_it_ends_and_a_panic_ends_it_too() {
        let alive = Arc::new(AtomicBool::new(false));
        let (go, wait) = mpsc::channel::<()>();
        let result = spawn_worker(&alive, move || { let _ = wait.recv(); 7 });
        assert!(alive.load(SeqCst), "set before the worker runs");
        go.send(()).unwrap();
        assert_eq!(result.recv(), Ok(7));
        assert!(!alive.load(SeqCst), "cleared before the result is sent");
        let result = spawn_worker(&alive, || -> u8 { panic!("worker failed") });
        assert!(result.recv().is_err(), "a panic sends nothing");
        assert!(!alive.load(SeqCst));
    }

    #[test]
    fn a_repeated_reason_is_logged_once() {
        let memo = Mutex::new(None);
        assert!(log_changed(&memo, Some("automatic checks off: unreadable")));
        assert!(!log_changed(&memo, Some("automatic checks off: unreadable")));
        assert!(log_changed(&memo, Some("automatic checks off: other")));
        assert!(!log_changed(&memo, None));
        assert!(log_changed(&memo, Some("automatic checks off: other")), "logged again after it went away");
    }

    #[test]
    fn the_exit_step_logs_and_reopens_only_after_install_now() {
        let v = || Some("1.0.1".to_string());
        // An ordinary close: the proof's line, nothing reopened, no arguments for Update.exe.
        assert_eq!(exit_outcome(false, &ExitStage::Applied(v())), (Some("applying 1.0.1 on exit".into()), None));
        assert_eq!(exit_outcome(true, &ExitStage::Applied(v())), (Some("applying 1.0.1 now, then restarting".into()), None));
        assert_eq!(exit_outcome(false, &ExitStage::Applied(None)), (None, None));
        assert_eq!(exit_outcome(true, &ExitStage::Applied(None)), (None, Some("no update to install")));
        assert_eq!(exit_outcome(false, &ExitStage::NothingPending), (None, None));
        assert_eq!(exit_outcome(true, &ExitStage::NothingPending), (None, Some("no update to install")));
        let busy = Some("update deferred: a download or repair is still running".to_string());
        assert_eq!(exit_outcome(false, &ExitStage::Busy), (busy.clone(), None));
        assert_eq!(exit_outcome(true, &ExitStage::Busy), (busy, Some("update not installed")));
        let repair = Some("update deferred: updater repair failed".to_string());
        assert_eq!(exit_outcome(false, &ExitStage::RepairFailed), (repair.clone(), None));
        assert_eq!(exit_outcome(true, &ExitStage::RepairFailed), (repair, Some("update not installed")));
        let failed = ExitStage::ApplyFailed("access denied".into());
        assert_eq!(exit_outcome(false, &failed), (Some("apply failed: access denied".into()), None));
        assert_eq!(exit_outcome(true, &failed), (Some("apply failed: access denied".into()), Some("update not installed")));
        let args = ["--qa-app-data", "C:\\qa", "--qa-run"];
        assert!(apply_args(false, &args).is_empty());
        assert_eq!(apply_args(true, &args), args.to_vec());
    }

    #[test]
    fn wake_without_an_updater_says_so() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        if let Ok(mut w) = WAKE.lock() { *w = None; }
        assert!(!wake());
        let (tx, rx) = mpsc::channel();
        install_wake(tx);
        assert!(wake());
        assert_eq!(drained(&rx), vec![Ask::Check]);
        if let Ok(mut w) = WAKE.lock() { *w = None; }
    }

    #[test]
    fn download_now_only_sends_an_ask_in_found_and_leaves_restored_ready_alone() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        *WAKE.lock().unwrap() = None;
        set(UpdateState { phase: Phase::Unavailable, ..UpdateState::default() });
        let unavailable = Err("Αυτή η εγκατάσταση δεν ενημερώνεται μόνη της.");
        let no_update = Err("Δεν υπάρχει ενημέρωση για λήψη.");
        assert_eq!(download_now(), unavailable);

        let (tx, rx) = mpsc::channel();
        install_wake(tx);
        for phase in [Phase::Idle, Phase::Checking, Phase::Unavailable, Phase::Downloading, Phase::Ready] {
            set(UpdateState { phase, ..UpdateState::default() });
            let expected = if matches!(phase, Phase::Downloading | Phase::Ready) { Ok(()) } else { no_update };
            assert_eq!(download_now(), expected);
        }
        assert!(drained(&rx).is_empty());
        set(UpdateState { phase: Phase::Found, ..UpdateState::default() });
        assert_eq!(download_now(), Ok(()));
        assert_eq!(drained(&rx), vec![Ask::Download]);
        drop(rx);
        assert_eq!(download_now(), unavailable);

        *WAKE.lock().unwrap() = None;
        let restored = set(ready_at_start("1.0.1", ""));
        assert_eq!(download_now(), Ok(()));
        assert_eq!(current(), restored);
        assert_eq!(restored.checked_at, None);
        assert!(!RESTART.load(SeqCst));
        set(UpdateState::default());
    }
}
