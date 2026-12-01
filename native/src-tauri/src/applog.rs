//! The app's log, a file a stranger can send: `<app data>/logs/cratemind.log`. It holds the shell's own startup lines
//! and diagnostics and every line the backend writes to stderr (startup reasons, tracebacks, warnings; the launch's
//! session secret is already redacted by the supervisor). Never inside a dataset or its backups. Capped: past
//! `MAX_LOG_BYTES` the file becomes `cratemind.1.log` (replacing the one before) and a new file starts, so the folder
//! holds at most twice the cap for this log. Writing never fails the app: a full disk just loses lines.
use std::{
    fs::{self, File, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

pub const LOG_NAME: &str = "cratemind.log";
pub const OLD_LOG_NAME: &str = "cratemind.1.log";
pub const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;

struct Writer {
    path: PathBuf,
    file: File,
    size: u64,
    cap: u64,
}
impl Writer {
    fn open(dir: &Path, cap: u64) -> std::io::Result<Self> {
        fs::create_dir_all(dir)?;
        let path = dir.join(LOG_NAME);
        let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        let mut writer = Writer { file: OpenOptions::new().create(true).append(true).open(&path)?, path, size, cap };
        if writer.size >= cap {
            writer.rotate()?;
        }
        Ok(writer)
    }
    fn rotate(&mut self) -> std::io::Result<()> {
        // Rust opens files with FILE_SHARE_DELETE on Windows, so the open file can be renamed there too.
        fs::rename(&self.path, self.path.with_file_name(OLD_LOG_NAME))?;
        self.file = OpenOptions::new().create(true).append(true).open(&self.path)?;
        self.size = 0;
        Ok(())
    }
    fn write(&mut self, entry: &str) {
        if self.size > 0 && self.size + entry.len() as u64 > self.cap && self.rotate().is_err() {
            return;
        }
        if self.file.write_all(entry.as_bytes()).is_ok() {
            self.size += entry.len() as u64;
        }
    }
}

static LOG: Mutex<Option<Writer>> = Mutex::new(None);

/// The log file's path for an app data folder (shown on the splash when a start fails).
pub fn path(app_data: &Path) -> PathBuf {
    app_data.join("logs").join(LOG_NAME)
}

/// Opens the log once at app start; without it every `line` is a no-op.
pub fn init(app_data: &Path) {
    if let Ok(writer) = Writer::open(&app_data.join("logs"), MAX_LOG_BYTES) {
        *LOG.lock().unwrap_or_else(|e| e.into_inner()) = Some(writer);
    }
}

/// One entry: a UTC time, where it came from ("shell" or "backend"), the text (one line per text line).
pub fn line(source: &str, text: &str) {
    let entry = entry(SystemTime::now(), source, text);
    if let Some(writer) = LOG.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        writer.write(&entry);
    }
}

/// A shell line: to stderr as before (a terminal launch still sees it) and to the log.
pub fn note(text: &str) {
    eprintln!("{text}");
    line("shell", text);
}

fn entry(now: SystemTime, source: &str, text: &str) -> String {
    let stamp = utc_stamp(now.duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0));
    text.trim_end_matches(['\n', '\r']).lines().map(|l| format!("{stamp} {source} {l}\n")).collect()
}

/// "2026-12-01T13:45:12Z" from Unix seconds (Howard Hinnant's civil-from-days; no date crate needed).
fn utc_stamp(seconds: u64) -> String {
    let days = (seconds / 86_400) as i64;
    let rest = seconds % 86_400;
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z", rest / 3600, rest % 3600 / 60, rest % 60)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn stamps_are_utc_dates() {
        assert_eq!(utc_stamp(0), "1970-01-01T00:00:00Z");
        assert_eq!(utc_stamp(951_782_400), "2000-02-29T00:00:00Z");
        assert_eq!(utc_stamp(1_764_596_712), "2025-12-01T13:45:12Z");
        assert_eq!(utc_stamp(4_102_444_799), "2099-12-31T23:59:59Z");
    }

    #[test]
    fn every_text_line_gets_its_own_stamp() {
        let at = UNIX_EPOCH + Duration::from_secs(61);
        assert_eq!(entry(at, "backend", "Traceback\n  File x\n"), "1970-01-01T00:01:01Z backend Traceback\n1970-01-01T00:01:01Z backend   File x\n");
        assert_eq!(entry(at, "shell", ""), "");
    }

    #[test]
    fn the_log_rolls_over_at_its_cap_and_keeps_one_older_file() {
        let dir = std::env::temp_dir().join(format!("cratemind-applog-{}", uuid::Uuid::new_v4().simple()));
        let mut writer = Writer::open(&dir, 100).unwrap();
        for _ in 0..5 {
            writer.write(&"x".repeat(39));
            writer.write("\n");
        }
        let current = fs::metadata(dir.join(LOG_NAME)).unwrap().len();
        let older = fs::metadata(dir.join(OLD_LOG_NAME)).unwrap().len();
        // 200 bytes written: two rollovers; the oldest 80 are gone, the last 120 kept in two files under the cap.
        assert_eq!((current, older), (40, 80));
        // A file already over the cap at start rolls over before the first write.
        fs::write(dir.join(LOG_NAME), "y".repeat(150)).unwrap();
        let reopened = Writer::open(&dir, 100).unwrap();
        assert_eq!(reopened.size, 0);
        assert_eq!(fs::metadata(dir.join(OLD_LOG_NAME)).unwrap().len(), 150);
        drop(reopened);
        fs::remove_dir_all(&dir).unwrap();
    }
}
