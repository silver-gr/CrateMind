#!/usr/bin/env python3
"""Windows proof for CI: install the Setup.exe just built, start the installed app, update it once.

1. Runs `Setup.exe --silent` (one click, per user, no app launch) on a machine with no CrateMind.
2. Starts the installed `current\\CrateMindPreview.exe` on a generated fixture (`create_qa_fixture.py`)
   with the shell's own QA seam (`--qa-app-data <fixture> --qa-run`) and reads what the app already
   writes: `<fixture>\\logs\\cratemind.log` (the startup phases: backend ready, cookie confirmed, and
   `native-qa`, which the shell notes only after the main window loaded the backend's page) and
   `<fixture>\\native-qa-report.json` (the page's own probes: an authenticated fetch and a rendered app).
3. Packs the same app with the next patch version and a marker file into a local feed, points the
   running app at it (`CRATEMIND_UPDATE_TEST_DIR`, the existing test hook in updates.rs), waits for
   `downloaded <next>` in `<fixture>\\logs\\updates.log`, closes the app with WM_CLOSE and requires the
   newer files in `current\\` (the marker, `sq.version`) and `applying <next> on exit` in the log.
4. Starts the updated app once more and checks the same start proof.

Exit codes: 0 proven, 1 a check failed, 2 UNKNOWN (cannot measure here: not Windows, not a clean
machine, a tool missing). Never touches a real library: it refuses to run where CrateMind is already
installed or has app data, and the app only ever opens the generated fixture. Nothing here downloads
anything; the throwaway feed version is never published.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
# Must match the `vpk pack` call in .github/workflows/windows.yml (tests/test_windows_proof.py compares them).
PACK_ID = "CrateMind.Preview"
MAIN_EXE = "CrateMindPreview.exe"
PACK_TITLE = "CrateMind"
# tauri.conf.json's identifier: the real app data folder under %AppData%, which this script never opens.
APP_DATA_ID = "gr.x3lixi.cratemind.preview"
MARKER = "ci-update-marker.txt"
# Lines the shell writes to <app data>/logs/cratemind.log (native/src-tauri/src/lib.rs).
START_PHASES = ("startup phase: backend-ready", "startup phase: cookie-confirmed", "startup phase: native-qa")
DIAGNOSTIC = "startup diagnostic:"
# The page's own probes that say the backend answered through the webview and the app rendered.
REQUIRED_CHECKS = ("authenticated_fetch", "rendered_application")
UNKNOWN = 2


class ProofFailed(Exception):
    """A check ran and failed."""


class CannotMeasure(Exception):
    """The proof cannot run here; the result is UNKNOWN, never a pass."""


def next_version(version: str) -> str:
    """The throwaway feed version: the next patch, without a pre-release part, so it is newer than both
    `1.2.3` and `1.2.3-rc.4` and no pre-release filter can hide it."""
    match = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?", version)
    if not match:
        raise ValueError(f"Not a SemVer version: {version!r}")
    major, minor, patch = (int(part) for part in match.groups())
    return f"{major}.{minor}.{patch + 1}"


def pack_command(vpk: str, pack_dir: Path, version: str, out: Path) -> list[str]:
    """The workflow's own `vpk pack` call, for the throwaway feed."""
    tauri = ROOT / "native/src-tauri"
    return [vpk, "pack", "--packId", PACK_ID, "--packVersion", version, "--runtime", "win-x64",
            "--packDir", str(pack_dir), "--mainExe", MAIN_EXE, "--packTitle", PACK_TITLE,
            "--icon", str(tauri / "icons/icon.ico"), "--splashImage", str(ROOT / "native/installer/splash.png"),
            "--framework", "webview2", "--outputDir", str(out)]


def feed_versions(releases: dict) -> list[str]:
    """Full-package versions listed in a releases.win.json."""
    return [asset.get("Version") for asset in releases.get("Assets", []) if asset.get("Type") == "Full"]


def start_problems(log_segment: str, report: object) -> list[str]:
    """What is missing for "the backend answered and the page loaded" in one launch's log lines and its
    native QA report. Empty means proven."""
    problems = []
    if not re.search(r"CrateMind \S+ start \(windows ", log_segment):
        problems.append("cratemind.log has no start line from the Windows shell")
    for phase in START_PHASES:
        if phase not in log_segment:
            problems.append(f"cratemind.log lacks '{phase}'")
    for line in log_segment.splitlines():
        if DIAGNOSTIC in line:
            problems.append("the splash showed an error: " + line.strip()[:300])
    if not isinstance(report, dict):
        problems.append("no native-qa-report.json from this launch")
        return problems
    if report.get("pending") is not False:
        if "error" in report:
            problems.append(f"native QA could not run: {str(report['error'])[:300]}")
        else:
            problems.append("native QA report is not finished")
        return problems
    if not str(report.get("origin", "")).startswith("http://127.0.0.1:"):
        problems.append(f"the page did not run on the backend's origin: {report.get('origin')!r}")
    checks = report.get("checks") if isinstance(report.get("checks"), dict) else {}
    for name in REQUIRED_CHECKS:
        check = checks.get(name)
        if not isinstance(check, dict):
            problems.append(f"native QA check {name} did not run")
        elif check.get("ok") is not True:
            problems.append(f"native QA check {name} failed: {str(check.get('error'))[:300]}")
    return problems


def advisory(report: object) -> list[str]:
    """The other native QA probes that failed: shown in the summary, never part of the verdict (several
    probe screens that change often; they are not what this job proves)."""
    if not isinstance(report, dict):
        return []
    checks = report.get("checks") if isinstance(report.get("checks"), dict) else {}
    notes = [f"{name}: {str(check.get('error'))[:160]}" for name, check in checks.items()
             if name not in REQUIRED_CHECKS and isinstance(check, dict) and check.get("ok") is not True]
    media = report.get("media") if isinstance(report.get("media"), list) else []
    notes += [f"media {item.get('codec')}: {str(item.get('error'))[:160]}" for item in media
              if isinstance(item, dict) and item.get("ok") is not True]
    return notes


# Every way a check or download in updates.rs ends without a download: the proof fails on the line at once rather
# than waiting out its timeout (tests/test_windows_proof.py checks each is in updates.rs).
UPDATE_FAILURE_MARKERS = (
    "check failed", "download failed", "download skipped", "no update feed published yet", "up to date",
    "check stalled", "download stalled", "is not a stable release; not offered", "refused: an earlier stalled request",
    "updater unavailable",
)


def update_outcome(log: str, version: str) -> str | None:
    """"downloaded" once updates.log says the feed version is ready to install, a failure text when the
    check ended any other way, None while it has not finished yet."""
    if f"downloaded {version};" in log:
        return "downloaded"
    for marker in UPDATE_FAILURE_MARKERS:
        for line in log.splitlines():
            if marker in line:
                return "update check ended without a download: " + line.strip()[:300]
    return None


def read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def read_json(path: Path) -> object:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def wait_for(what: str, probe, timeout: float, process: subprocess.Popen | None = None, interval: float = 1.0):
    """Polls `probe` until it returns something truthy; fails when the time runs out or the app exits
    (after one last look, since the app may have written what we wait for just before it exited)."""
    deadline = time.monotonic() + timeout
    while True:
        value = probe()
        if value:
            return value
        if process is not None and process.poll() is not None:
            value = probe()
            if value:
                return value
            raise ProofFailed(f"the app exited (code {process.returncode}) while waiting for {what}")
        if time.monotonic() > deadline:
            raise ProofFailed(f"timed out after {int(timeout)} s waiting for {what}")
        time.sleep(interval)


def parse_tasklist(out: str) -> list[int]:
    """The app's process ids in `tasklist /FO CSV /NH` output ("INFO: No tasks …" when there are none)."""
    pids = []
    for line in out.splitlines():
        parts = [part.strip('"') for part in line.split('","')]
        if len(parts) > 1 and parts[0].lower() == MAIN_EXE.lower() and parts[1].isdigit():
            pids.append(int(parts[1]))
    return pids


def running_app_pids() -> list[int]:
    return parse_tasklist(subprocess.run(["tasklist", "/FI", f"IMAGENAME eq {MAIN_EXE}", "/FO", "CSV", "/NH"],
                                         capture_output=True, text=True, check=False).stdout)


def force_stop(pid: int) -> None:
    subprocess.run(["taskkill", "/F", "/T", "/PID", str(pid)], capture_output=True, check=False)


class Proof:
    def __init__(self, args: argparse.Namespace):
        if sys.platform != "win32":
            raise CannotMeasure("runs only on Windows")
        self.args = args
        self.work: Path = args.work.resolve()
        self.evidence = self.work / "evidence"
        local = os.environ.get("LOCALAPPDATA")
        roaming = os.environ.get("APPDATA")
        if not local or not roaming:
            raise CannotMeasure("LOCALAPPDATA or APPDATA is not set")
        self.install = Path(local) / PACK_ID
        # The app data folder (Roaming) and Tauri's local folder, where WebView2 keeps its profile: the QA
        # seam moves only the first, so a machine with either is not clean.
        self.real_data = (Path(roaming) / APP_DATA_ID, Path(local) / APP_DATA_ID)
        self.current = self.install / "current"
        self.exe = self.current / MAIN_EXE
        self.version = args.version
        self.next = next_version(args.version)
        self.fixture: Path | None = None
        self.feed = self.work / "feed"
        self.results: list[tuple[str, str]] = []
        self.notes: list[str] = []

    # -- steps --------------------------------------------------------------------------------------
    def preflight(self) -> None:
        for path in (self.install, *self.real_data):
            if path.exists():
                raise CannotMeasure(f"not a clean machine: {path} already exists; this proof never runs beside a real CrateMind")
        if running_app_pids():
            raise CannotMeasure(f"{MAIN_EXE} is already running")
        for path in (self.args.setup, self.args.exe, self.args.ffmpeg, self.args.fixture_python):
            if not path.is_file():
                raise CannotMeasure(f"missing input: {path}")
        self.vpk = shutil.which(self.args.vpk)
        if not self.vpk:
            raise CannotMeasure(f"vpk not found on PATH ({self.args.vpk})")
        if self.work.exists() and any(self.work.iterdir()):
            raise CannotMeasure(f"the work folder {self.work} is not empty")
        self.evidence.mkdir(parents=True)

    def install_setup(self) -> None:
        log = self.evidence / "setup.log"
        # No pipes: a process Setup.exe starts would inherit them and keep this call waiting.
        result = subprocess.run([str(self.args.setup.resolve()), "--silent", "--log", str(log)],
                                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                timeout=900, check=False)
        if result.returncode != 0:
            raise ProofFailed(f"Setup.exe --silent exited {result.returncode}; setup.log ends: {read_text(log)[-800:]}")
        if not self.exe.is_file():
            raise ProofFailed(f"Setup.exe finished but {self.exe} is missing")
        installed = read_text(self.current / "sq.version")
        if self.version not in installed:
            raise ProofFailed(f"current\\sq.version does not name {self.version}: {installed[:300]!r}")
        # --silent is documented to skip the first launch; a launched copy would hold the single-instance lock.
        stray = running_app_pids()
        if stray:
            self.notes.append(f"Setup.exe --silent left {MAIN_EXE} running ({stray}); stopped it")
            for pid in stray:
                force_stop(pid)
        self.results.append(("Install", f"Setup.exe --silent installed {self.version} in {self.install}"))

    def make_fixture(self) -> None:
        environment = dict(os.environ, NO_CRATEMIND_ENV_FILE="1", TEMP=str(self.work), TMP=str(self.work))
        environment = {key: value for key, value in environment.items() if not key.upper().startswith("CRATEMIND_")}
        result = subprocess.run([str(self.args.fixture_python), str(ROOT / "scripts/desktop/create_qa_fixture.py"),
                                 "--ffmpeg", str(self.args.ffmpeg.resolve())],
                                capture_output=True, text=True, timeout=300, env=environment, check=False)
        if result.returncode != 0:
            raise CannotMeasure(f"create_qa_fixture.py failed: {result.stderr[-800:]}")
        made = json.loads(result.stdout.strip().splitlines()[-1])
        self.fixture = Path(made["app_data"])
        if not (self.fixture / ".cratemind-qa-fixture").is_file():
            raise CannotMeasure("the fixture has no .cratemind-qa-fixture marker")

    def make_feed(self) -> None:
        stage = self.work / "next-app"
        subprocess.run([sys.executable, str(ROOT / "scripts/desktop/velopack_stage.py"), "--exe", str(self.args.exe),
                        "--name", MAIN_EXE, "--out", str(stage)], check=True, timeout=900)
        (stage / MARKER).write_text(self.next + "\n", encoding="utf-8")
        result = subprocess.run(pack_command(self.vpk, stage, self.next, self.feed),
                                capture_output=True, text=True, timeout=1800, check=False)
        if result.returncode != 0:
            raise CannotMeasure(f"vpk pack {self.next} failed: {(result.stdout + result.stderr)[-800:]}")
        listed = feed_versions(read_json(self.feed / "releases.win.json") or {})
        if listed != [self.next]:
            raise CannotMeasure(f"the throwaway feed lists {listed}, expected [{self.next}]")
        shutil.rmtree(stage, ignore_errors=True)

    def launch(self, feed: Path, stay_open: bool) -> subprocess.Popen:
        environment = {key: value for key, value in os.environ.items() if not key.upper().startswith("CRATEMIND_")}
        # The existing test hook (updates.rs): an existing absolute folder replaces the GitHub feed.
        environment["CRATEMIND_UPDATE_TEST_DIR"] = str(feed)
        command = [str(self.exe), "--qa-app-data", str(self.fixture), "--qa-run"] + (["--qa-stay-open"] if stay_open else [])
        # No inherited handles: the app's own children (backend, WebView2) must not hold this step's console.
        return subprocess.Popen(command, cwd=str(self.work), env=environment,
                                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def check_start(self, label: str, log_offset: int, report_before: float, process: subprocess.Popen) -> None:
        log_path = self.fixture / "logs/cratemind.log"
        report_path = self.fixture / "native-qa-report.json"

        def finished_report():
            if not report_path.is_file() or report_path.stat().st_mtime <= report_before:
                return None
            report = read_json(report_path)
            # qa.rs writes the report once, finished, or {"ok": false, "error": …} when the probes could not run.
            if isinstance(report, dict) and (report.get("pending") is False or "error" in report):
                return report
            return None

        # Backend start (up to 300 s in the shell), then the probes' own 120 s budget.
        report = wait_for(f"the native QA report ({label})", finished_report, 540, process)
        problems = start_problems(read_text(log_path)[log_offset:], report)
        if problems:
            raise ProofFailed(f"{label}: the app did not prove its start: " + "; ".join(problems))
        self.notes += [f"{label}, probe outside the proof: {note}" for note in advisory(report)]
        self.results.append((label, f"the backend answered and the page loaded ({report.get('origin')})"))

    def close(self, process: subprocess.Popen) -> None:
        # WM_CLOSE, as the window's close button: the shell stops the backend, then on_exit hands the update over.
        subprocess.run(["taskkill", "/PID", str(process.pid)], capture_output=True, check=False)
        try:
            process.wait(timeout=120)
        except subprocess.TimeoutExpired as error:
            force_stop(process.pid)
            raise ProofFailed("the app did not close on WM_CLOSE within 120 s") from error

    def run(self) -> None:
        self.preflight()
        self.install_setup()
        self.make_fixture()
        self.make_feed()
        log_path = self.fixture / "logs/cratemind.log"
        updates_log = self.fixture / "logs/updates.log"

        # Launch 1: start proof, then the update from the throwaway feed.
        started = time.time()
        process = self.launch(self.feed, stay_open=True)
        try:
            self.check_start("First start", 0, 0.0, process)
            outcome = wait_for(f"updates.log to say 'downloaded {self.next}'",
                               lambda: update_outcome(read_text(updates_log), self.next), 720, process)
            if outcome != "downloaded":
                raise ProofFailed(outcome)
            self.close(process)
        finally:
            if process.poll() is None:
                force_stop(process.pid)

        def updated():
            marker = read_text(self.current / MARKER).strip()
            return marker == self.next and self.next in read_text(self.current / "sq.version")

        wait_for(f"current\\ to hold {self.next} (Update.exe after the close)", updated, 600)
        if f"applying {self.next} on exit" not in read_text(updates_log):
            raise ProofFailed(f"updates.log lacks 'applying {self.next} on exit'")
        self.results.append(("Update", f"{self.version} -> {self.next} on close, "
                             f"{int(time.time() - started)} s after the start"))

        # Launch 2: the updated install starts too (the feed now offers nothing newer).
        offset = len(read_text(log_path))
        report_before = (self.fixture / "native-qa-report.json").stat().st_mtime
        time.sleep(1.5)  # a coarse file clock must still see the new report as newer
        process = self.launch(self.feed, stay_open=False)
        try:
            self.check_start("Start after the update", offset, report_before, process)
            process.wait(timeout=180)
        except subprocess.TimeoutExpired as error:
            raise ProofFailed("the updated app did not exit after its QA run") from error
        finally:
            if process.poll() is None:
                force_stop(process.pid)

    # -- report -------------------------------------------------------------------------------------
    def keep_evidence(self) -> None:
        if not self.evidence.is_dir():
            return
        copies = []
        if self.fixture:
            copies += [self.fixture / "logs" / name for name in ("cratemind.log", "cratemind.1.log", "updates.log", "updates.prev.log")]
            copies.append(self.fixture / "native-qa-report.json")
        copies += [self.current / "sq.version", self.feed / "releases.win.json"]
        copies += list(self.install.glob("*.log")) if self.install.is_dir() else []
        for path in copies:
            if path.is_file():
                shutil.copy2(path, self.evidence / path.name)


def summary(verdict: str, results: list[tuple[str, str]], notes: list[str], reason: str = "") -> str:
    lines = [f"### Windows: {verdict}", ""]
    if reason:
        lines += [reason, ""]
    lines += [f"- **{step}:** {text}" for step, text in results]
    if notes:
        lines += ["", "Outside the proof:"] + [f"- {note}" for note in notes]
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--setup", type=Path, required=True, help="the Setup.exe this run built")
    parser.add_argument("--exe", type=Path, required=True, help="the built cratemind-native.exe, packed again as the newer version")
    parser.add_argument("--version", required=True, help="the version the Setup.exe installs (scripts/version.py show)")
    parser.add_argument("--ffmpeg", type=Path, required=True, help="ffmpeg.exe for the generated fixture")
    parser.add_argument("--fixture-python", type=Path, required=True, help="the desktop environment's python.exe")
    parser.add_argument("--vpk", default="vpk")
    parser.add_argument("--work", type=Path, default=Path(tempfile.gettempdir()) / "cratemind-windows-proof")
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    proof = None
    code, verdict, reason = 0, "proven", ""
    try:
        proof = Proof(args)
        proof.run()
    except CannotMeasure as error:
        code, verdict, reason = UNKNOWN, "UNKNOWN (not measured)", str(error)
    except Exception as error:  # noqa: BLE001 - every other end is a failure, with its reason in the summary
        code, verdict, reason = 1, "failed", f"{type(error).__name__}: {error}"
    finally:
        if proof:
            proof.keep_evidence()
    text = summary(verdict, proof.results if proof else [], proof.notes if proof else [], reason)
    print(text)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as handle:
            handle.write(text)
    if code:
        print(f"::error::Windows proof {'UNKNOWN' if code == UNKNOWN else 'failed'}: {reason}")
    return code


if __name__ == "__main__":
    raise SystemExit(main())
