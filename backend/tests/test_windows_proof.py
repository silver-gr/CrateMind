"""scripts/desktop/windows_proof.py, the Windows CI proof (install, start, update), read on any OS.

The proof itself runs only on a Windows runner; here its pure parts are fed by hand, the strings it waits for
are compared with the shell that writes them, and its place in windows.yml is pinned."""
from __future__ import annotations

import importlib.util
import json
import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/desktop/windows_proof.py"
SPEC = importlib.util.spec_from_file_location("windows_proof", SCRIPT)
proof = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(proof)

WORKFLOW = (ROOT / ".github/workflows/windows.yml").read_text(encoding="utf-8")
LIB_RS = (ROOT / "native/src-tauri/src/lib.rs").read_text(encoding="utf-8")
UPDATES_RS = (ROOT / "native/src-tauri/src/updates.rs").read_text(encoding="utf-8")
UPDATE_FLOW_RS = (ROOT / "native/src-tauri/src/update_flow.rs").read_text(encoding="utf-8")
QA_JS = (ROOT / "native/src-tauri/src/qa.js").read_text(encoding="utf-8")

GOOD_LOG = "\n".join([
    "2026-12-06T10:00:00Z shell CrateMind 1.0.0 start (windows x86_64)",
    "2026-12-06T10:00:01Z shell CrateMind startup phase: loading-document-ready",
    "2026-12-06T10:00:01Z shell CrateMind startup phase: backend-start",
    "2026-12-06T10:00:09Z backend Uvicorn running",
    "2026-12-06T10:00:10Z shell CrateMind startup phase: backend-ready",
    "2026-12-06T10:00:10Z shell CrateMind startup phase: cookie-confirmed",
    "2026-12-06T10:00:12Z shell CrateMind startup phase: native-qa",
]) + "\n"
GOOD_REPORT = {
    "pending": False, "ok": False, "origin": "http://127.0.0.1:51234",
    "checks": {"authenticated_fetch": {"ok": True}, "rendered_application": {"ok": True, "value": "CrateMind"},
               "library_table_controls": {"ok": False, "error": "Error: Library table adjustment controls are missing"}},
    "media": [{"codec": "wav", "ok": True}, {"codec": "opus", "ok": False, "error": "Error: Media error 4"}],
}


@pytest.mark.parametrize(("version", "expected"), [
    ("0.10.0", "0.10.1"), ("1.0.0-rc.1", "1.0.1"), ("1.0.0", "1.0.1"), ("2.9.19-beta.3", "2.9.20"),
])
def test_the_feed_version_is_the_next_patch_without_a_pre_release(version, expected):
    assert proof.next_version(version) == expected
    core = tuple(int(part) for part in version.split("-")[0].split("."))
    assert tuple(int(part) for part in expected.split(".")) > core


@pytest.mark.parametrize("version", ["1.0", "v1.0.0", "1.0.0rc1", ""])
def test_a_version_that_is_not_semver_is_refused(version):
    with pytest.raises(ValueError):
        proof.next_version(version)


def test_a_good_start_is_proven_and_the_other_probes_are_only_noted():
    assert proof.start_problems(GOOD_LOG, GOOD_REPORT) == []
    notes = proof.advisory(GOOD_REPORT)
    assert any(note.startswith("library_table_controls:") for note in notes)
    assert any(note.startswith("media opus:") for note in notes)
    assert not any("authenticated_fetch" in note or "media wav" in note for note in notes)


@pytest.mark.parametrize("phase", proof.START_PHASES)
def test_each_missing_phase_fails_the_start(phase):
    problems = proof.start_problems(GOOD_LOG.replace(phase, "something else"), GOOD_REPORT)
    assert problems == [f"cratemind.log lacks '{phase}'"]


def test_a_start_line_from_another_os_does_not_count():
    log = GOOD_LOG.replace("(windows x86_64)", "(macos aarch64)")
    assert proof.start_problems(log, GOOD_REPORT) == ["cratemind.log has no start line from the Windows shell"]


def test_an_error_on_the_splash_fails_the_start():
    log = GOOD_LOG + "2026-12-06T10:00:40Z shell CrateMind startup diagnostic: Η προβολή δεν ολοκλήρωσε τη φόρτωση\n"
    [problem] = proof.start_problems(log, GOOD_REPORT)
    assert problem.startswith("the splash showed an error:")


@pytest.mark.parametrize(("report", "expected"), [
    (None, "no native-qa-report.json from this launch"),
    ([], "no native-qa-report.json from this launch"),
    ({"ok": False, "error": "Native QA probes timed out"}, "native QA could not run: Native QA probes timed out"),
    ({"pending": True}, "native QA report is not finished"),
])
def test_a_missing_or_unfinished_report_fails_the_start(report, expected):
    assert proof.start_problems(GOOD_LOG, report) == [expected]


def test_a_failed_required_check_or_a_foreign_origin_fails_the_start():
    failed = json.loads(json.dumps(GOOD_REPORT))
    failed["checks"]["authenticated_fetch"] = {"ok": False, "error": "Error: Capabilities {\"status\":403}"}
    del failed["checks"]["rendered_application"]
    failed["origin"] = "http://tauri.localhost"
    assert proof.start_problems(GOOD_LOG, failed) == [
        "the page did not run on the backend's origin: 'http://tauri.localhost'",
        'native QA check authenticated_fetch failed: Error: Capabilities {"status":403}',
        "native QA check rendered_application did not run",
    ]


def test_the_update_log_outcomes():
    assert proof.update_outcome("", "1.0.1") is None
    assert proof.update_outcome("1 test feed C:\\feed\n2 downloading 1.0.1\n", "1.0.1") is None
    done = "1 test feed C:\\feed\n2 downloading 1.0.1\n3 downloaded 1.0.1; installs when CrateMind closes\n"
    assert proof.update_outcome(done, "1.0.1") == "downloaded"
    assert proof.update_outcome("1 up to date\n", "1.0.1") == "update check ended without a download: 1 up to date"
    assert proof.update_outcome("1 download failed: checksum\n", "1.0.1").endswith("download failed: checksum")
    for line in ("2 check stalled", "4 download stalled", "2 1.0.1-rc.1 is not a stable release; not offered"):
        assert proof.update_outcome(line + "\n", "1.0.1") == "update check ended without a download: " + line
    # Another version downloaded is not the one the feed offers.
    assert proof.update_outcome("3 downloaded 1.0.2; installs when CrateMind closes\n", "1.0.1") is None


def test_tasklist_output_is_read_for_the_app_only():
    out = ('"CrateMindPreview.exe","4120","Console","1","81,220 K"\n'
           '"cratemindpreview.exe","77","Console","1","1,000 K"\n')
    assert proof.parse_tasklist(out) == [4120, 77]
    assert proof.parse_tasklist("INFO: No tasks are running which match the specified criteria.\n") == []


def test_feed_versions_reads_only_full_packages():
    releases = {"Assets": [{"Version": "1.0.1", "Type": "Full"}, {"Version": "1.0.1", "Type": "Delta"}]}
    assert proof.feed_versions(releases) == ["1.0.1"]
    assert proof.feed_versions({}) == []


# -- the strings the proof waits for, against the code that writes them --------------------------------------

def test_the_start_phases_and_lines_are_the_shells_own():
    for phase in proof.START_PHASES:
        assert f'"CrateMind {phase}"' in LIB_RS
    assert 'format!("CrateMind {} start ({} {})"' in LIB_RS
    assert f'"CrateMind {proof.DIAGNOSTIC} {{message}}"' in LIB_RS


def test_the_update_log_lines_are_the_updaters_own():
    assert 'log(&format!("downloaded {version}; installs when CrateMind closes"))' in UPDATES_RS
    # The exit step's lines are decided in update_flow.rs (`exit_outcome`, tested with cargo test on every platform).
    assert 'format!("applying {version} on exit")' in UPDATE_FLOW_RS
    assert "update_flow::exit_outcome(restart, &stage)" in UPDATES_RS
    assert 'std::env::var_os("CRATEMIND_UPDATE_TEST_DIR")' in UPDATES_RS
    for line in proof.UPDATE_FAILURE_MARKERS:
        assert line in UPDATES_RS, line


def test_the_required_checks_are_probes_of_qa_js():
    for name in proof.REQUIRED_CHECKS:
        assert f"await probe('{name}'" in QA_JS


def test_the_pack_and_app_names_match_the_workflow_and_the_preview_config():
    command = " ".join(proof.pack_command("vpk", Path("app"), "1.0.1", Path("feed")))
    pack = re.search(r"vpk pack (.*?)--outputDir", WORKFLOW, re.S).group(1)
    for flag in ("--packId", "--runtime", "--mainExe", "--framework"):
        value = re.search(rf"{flag} (\S+)", pack).group(1)
        assert f"{flag} {value}" in command
    assert f'--packTitle "{proof.PACK_TITLE}"' in pack
    assert "--name CrateMindPreview.exe" in WORKFLOW and proof.MAIN_EXE == "CrateMindPreview.exe"
    preview = json.loads((ROOT / "native/src-tauri/tauri.preview.conf.json").read_text(encoding="utf-8"))
    assert preview["identifier"] == proof.APP_DATA_ID


# -- its place in the workflow ------------------------------------------------------------------------------

def _windows_steps() -> str:
    return WORKFLOW.split("  windows-x64:\n", 1)[1].split("\n  macos-arm64:\n", 1)[0]


def test_the_proof_runs_after_the_upload_and_blocks_the_release():
    steps = _windows_steps()
    upload = steps.index("name: cratemind-windows-x64")
    run = steps.index("python scripts/desktop/windows_proof.py")
    assert upload < run
    release = WORKFLOW.split("\n  release:\n", 1)[1]
    assert re.search(r"needs: \[[^\]]*\bwindows-x64\b", release)


def test_the_evidence_artifact_is_never_published_by_the_release():
    # The release downloads every artifact named cratemind-*; the proof's evidence and feed must not be one.
    names = re.findall(r"^\s+name: (\S+)$", _windows_steps(), re.M)
    assert "windows-proof-evidence" in names
    assert [name for name in names if name.startswith("cratemind-")] == ["cratemind-windows-x64"]
    assert "pattern: cratemind-*" in WORKFLOW


def test_every_action_is_pinned_to_a_commit():
    for line in re.findall(r"uses: (\S+)", WORKFLOW):
        if line.startswith("./"):
            continue
        assert re.fullmatch(r"[\w.-]+/[\w.-]+@[0-9a-f]{40}", line), line


def test_off_windows_the_proof_reports_unknown_and_never_passes(tmp_path):
    if sys.platform == "win32":
        pytest.skip("this test checks the refusal off Windows")
    result = subprocess.run([sys.executable, str(SCRIPT), "--setup", "x", "--exe", "x", "--version", "1.0.0",
                             "--ffmpeg", "x", "--fixture-python", "x", "--work", str(tmp_path / "work")],
                            capture_output=True, text=True, check=False, env={"PATH": ""})
    assert result.returncode == proof.UNKNOWN
    assert "UNKNOWN" in result.stdout and "runs only on Windows" in result.stdout
    assert not (tmp_path / "work").exists()
