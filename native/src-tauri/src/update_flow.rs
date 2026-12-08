//! The updater's one state machine, on every platform (plan .omc/plans/2026-12-08-title-bar-updates.md, section 2).
//! A platform adapter (`updates.rs` on Windows) only answers `Feed::check` and `Feed::download`; when to ask, what the
//! title bar shows and the log file live here, so `cargo test` on any runner covers them.
//!
//! Rhythm: the first check two minutes after launch, then once a day while the app stays open (an hour after a failed
//! one), read by wall-clock time on a 15-minute tick (an `Instant` stops while a Mac sleeps). After Ready, no more checks.
//! Errors never show in the title bar: the state goes back to Idle with `error` set, which Settings puts into words.
use serde::Serialize;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::AtomicBool,
        mpsc::{Receiver, RecvTimeoutError, Sender, TryRecvError},
        Mutex, OnceLock,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

/// The first check after launch. The help text and docs/PRIVACY say «δύο λεπτά» (frontend/tests/updateTwins.test.ts).
pub const CHECK_DELAY: Duration = Duration::from_secs(120);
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
}

/// The clock and the wait, injected so tests run without real waits.
pub enum Tick { Timeout, Wake, Stop }
pub trait Clock {
    /// Wall-clock seconds since the Unix epoch.
    fn now(&self) -> u64;
    /// Waits up to `limit` for a wake.
    fn wait(&self, wake: &Receiver<()>, limit: Duration) -> Tick;
    fn sleep(&self, limit: Duration);
}
pub struct SystemClock;
impl Clock for SystemClock {
    fn now(&self) -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs()) }
    fn wait(&self, wake: &Receiver<()>, limit: Duration) -> Tick {
        match wake.recv_timeout(limit) {
            Ok(()) => Tick::Wake,
            Err(RecvTimeoutError::Timeout) => Tick::Timeout,
            Err(RecvTimeoutError::Disconnected) => Tick::Stop,
        }
    }
    fn sleep(&self, limit: Duration) { std::thread::sleep(limit) }
}

// ---- Shared state ----------------------------------------------------------------------------------------------

static STATE: Mutex<Option<UpdateState>> = Mutex::new(None);
static WAKE: Mutex<Option<Sender<()>>> = Mutex::new(None);
/// «Εγκατάσταση τώρα» was pressed and the app is closing for it: the adapter's exit step installs and reopens the app.
pub static RESTART: AtomicBool = AtomicBool::new(false);
/// Set on the Mac while an install runs at exit (stage 3).
pub static INSTALLING: AtomicBool = AtomicBool::new(false);

/// A copy of the current state (the lock is released before the caller does anything with it).
pub fn current() -> UpdateState { STATE.lock().map(|s| s.clone().unwrap_or_default()).unwrap_or_default() }
fn store(state: &UpdateState) { if let Ok(mut s) = STATE.lock() { *s = Some(state.clone()); } }
/// Sets the state and returns a copy for publishing (the caller publishes after the lock is gone).
pub fn set(state: UpdateState) -> UpdateState { store(&state); state }
/// A downloaded update waits to be installed.
pub fn ready() -> bool { current().phase == Phase::Ready }
/// The page's «Έλεγχος τώρα»: wakes the loop; false when no updater runs in this session.
pub fn wake() -> bool { WAKE.lock().ok().and_then(|w| w.as_ref().map(|tx| tx.send(()).is_ok())).unwrap_or(false) }
pub fn install_wake(tx: Sender<()>) { if let Ok(mut w) = WAKE.lock() { *w = Some(tx); } }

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
    pub wake: &'a Receiver<()>,
    /// «Αυτόματες ενημερώσεις», read again at each due tick.
    pub switch: &'a dyn Fn() -> bool,
    pub publish: &'a dyn Fn(&UpdateState),
    /// A test hook is set: `-rc.N` versions count.
    pub hook: bool,
}

impl Loop<'_> {
    fn show(&self, state: UpdateState) { let state = set(state); (self.publish)(&state); }

    /// One check, and the download that follows a find. Returns the outcome for the due-time rule (time, failed) and
    /// whether an update is ready.
    fn check(&mut self) -> ((u64, bool), bool) {
        let started = self.clock.now();
        let before = current();
        self.show(UpdateState { phase: Phase::Checking, error: None, ..before.clone() });
        let idle = |error: Option<Failure>, at: u64| UpdateState { phase: Phase::Idle, version: None, percent: None, error, needs_password: false, checked_at: Some(at) };
        let found = match self.feed.check() {
            Ok(Some(version)) if stable_version(&version, self.hook) => version,
            Ok(_) => { self.show(idle(None, self.clock.now())); return ((started, false), false); }
            Err(failure) => { self.show(idle(Some(failure), self.clock.now())); return ((started, true), false); }
        };
        let base = UpdateState { phase: Phase::Found, version: Some(found.clone()), percent: None, error: None, needs_password: before.needs_password, checked_at: Some(self.clock.now()) };
        self.show(base.clone());
        self.clock.sleep(FOUND_DWELL);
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
            Ok(()) => { self.show(UpdateState { phase: Phase::Ready, percent: None, ..base }); ((started, false), true) }
            Err(failure) => { self.show(idle(Some(failure), self.clock.now())); ((started, true), false) }
        }
    }

    /// Runs until an update is ready or the clock says stop.
    pub fn run(&mut self) {
        let mut woke = match self.clock.wait(self.wake, CHECK_DELAY) { Tick::Stop => return, Tick::Wake => true, Tick::Timeout => false };
        let mut last: Option<(u64, bool)> = None;
        let mut last_start: Option<u64> = None;
        loop {
            let now = self.clock.now();
            let manual = woke && last_start.is_none_or(|s| now < s || now - s >= WAKE_GAP.as_secs());
            let automatic = !woke && is_due(now, last) && (self.switch)();
            // A wake right after the delay or a tick also lets a due automatic check run.
            let automatic = automatic || (woke && !manual && is_due(now, last) && (self.switch)());
            if manual || automatic {
                last_start = Some(now);
                let (outcome, ready) = self.check();
                last = Some(outcome);
                // Wakes that arrived during the check are answered by it.
                while self.wake.try_recv().is_ok() {}
                if ready { return; }
            }
            woke = match self.clock.wait(self.wake, TICK) { Tick::Stop => return, Tick::Wake => true, Tick::Timeout => false };
        }
    }
}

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
    struct FakeClock { now: Cell<u64>, until: u64, wakes: RefCell<VecDeque<u64>>, jumps: RefCell<VecDeque<(u64, u64)>> }
    impl FakeClock {
        fn new(until: u64) -> Self { Self { now: Cell::new(1_000_000), until, wakes: RefCell::new(VecDeque::new()), jumps: RefCell::new(VecDeque::new()) } }
        fn start(&self) -> u64 { 1_000_000 }
    }
    impl Clock for FakeClock {
        fn now(&self) -> u64 { self.now.get() }
        fn wait(&self, wake: &Receiver<()>, limit: Duration) -> Tick {
            if wake.try_recv().is_ok() { return Tick::Wake; }
            let target = self.now.get() + limit.as_secs();
            let front = self.wakes.borrow().front().copied();
            if let Some(at) = front {
                if at <= target { self.wakes.borrow_mut().pop_front(); self.now.set(at.max(self.now.get())); return if at > self.until { Tick::Stop } else { Tick::Wake }; }
            }
            self.now.set(target);
            let jump = self.jumps.borrow().front().copied();
            if let Some((at, to)) = jump { if at <= target { self.jumps.borrow_mut().pop_front(); self.now.set(to); } }
            if self.now.get() > self.until { Tick::Stop } else { Tick::Timeout }
        }
        fn sleep(&self, limit: Duration) { self.now.set(self.now.get() + limit.as_secs()); }
    }

    struct FakeFeed { answers: VecDeque<Result<Option<String>, Failure>>, download: Result<(), Failure>, checks: Vec<u64> }
    impl FakeFeed {
        fn new(answers: Vec<Result<Option<String>, Failure>>) -> Self { Self { answers: answers.into(), download: Ok(()), checks: vec![] } }
    }
    impl Feed for FakeFeed {
        fn check(&mut self) -> Result<Option<String>, Failure> { self.answers.pop_front().unwrap_or(Ok(None)) }
        fn download(&mut self, progress: &mut dyn FnMut(Option<u8>)) -> Result<(), Failure> {
            for p in [None, Some(5), Some(5), Some(50), Some(100)] { progress(p); }
            self.download
        }
    }

    // The tests share the module's static state, so they run one at a time.
    static SERIAL: Mutex<()> = Mutex::new(());

    fn run_loop(feed: &mut FakeFeed, clock: &FakeClock, switch: &dyn Fn() -> bool, hook: bool) -> Vec<UpdateState> {
        set(UpdateState::default());
        let (_tx, rx) = mpsc::channel();
        let seen = RefCell::new(Vec::new());
        let checks = RefCell::new(Vec::new());
        // A check is the moment Checking is published.
        let publish = |s: &UpdateState| { if s.phase == Phase::Checking { checks.borrow_mut().push(clock.now()); } seen.borrow_mut().push(s.clone()) };
        Loop { feed, clock, wake: &rx, switch, publish: &publish, hook }.run();
        feed.checks = checks.into_inner();
        seen.into_inner()
    }
    const DAY: u64 = 24 * 3600;

    #[test]
    fn first_check_after_two_minutes_then_daily_and_hourly_after_a_failure() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        let clock = FakeClock::new(1_000_000 + 2 * DAY);
        let mut feed = FakeFeed::new(vec![Ok(None), Err(Failure::Network), Ok(None)]);
        let states = run_loop(&mut feed, &clock, &|| true, false);
        let t0 = clock.start();
        assert_eq!(feed.checks[0], t0 + 120);
        // A day after the answer (on the 15-minute tick), then an hour after the failure.
        let first_daily = feed.checks[1];
        assert!(first_daily >= t0 + 120 + DAY && first_daily < t0 + 120 + DAY + 900, "{first_daily}");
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
        clock.wakes.borrow_mut().extend([t0 + 30, t0 + 60, t0 + 3600]);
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
        // Progress every 40 ms keeps a 120 ms limit alive for 300 ms; the result arrives after the progress stops.
        let (tx, rx) = mpsc::channel::<&str>();
        let (ptx, prx) = mpsc::channel::<i16>();
        let worker = std::thread::spawn(move || {
            for p in [10, 20, 30, 40, 50, 60, 70] { std::thread::sleep(Duration::from_millis(40)); let _ = ptx.send(p); }
            drop(ptx);
            let _ = tx.send("done");
        });
        let mut seen = vec![];
        assert_eq!(wait_with_stall(&rx, Some(&prx), Duration::from_millis(120), &mut |p| seen.push(p)), Waited::Done("done"));
        assert_eq!(seen, vec![10, 20, 30, 40, 50, 60, 70]);
        worker.join().unwrap();
        // No progress at all: the limit holds.
        let (_tx, rx) = mpsc::channel::<&str>();
        let (_ptx, prx) = mpsc::channel::<i16>();
        assert_eq!(wait_with_stall(&rx, Some(&prx), Duration::from_millis(60), &mut |_| {}), Waited::Stalled);
    }

    #[test]
    fn wake_without_an_updater_says_so() {
        let _guard = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        if let Ok(mut w) = WAKE.lock() { *w = None; }
        assert!(!wake());
        let (tx, rx) = mpsc::channel();
        install_wake(tx);
        assert!(wake());
        assert_eq!(drained(&rx).len(), 1);
        if let Ok(mut w) = WAKE.lock() { *w = None; }
    }
}
