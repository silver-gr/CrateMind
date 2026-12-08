"""The Windows update test kit (scripts/desktop/windows_test_kit.py) and its step in windows.yml."""

from __future__ import annotations

import importlib.util
import json
import re
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / "scripts/desktop"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("windows_test_kit", SCRIPTS / "windows_test_kit.py")
kit = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(kit)

WORKFLOW = (ROOT / ".github/workflows/windows.yml").read_text(encoding="utf-8")
VERSIONS = json.loads((ROOT / "backend/tests/fixtures/twins/update_versions.json").read_text(encoding="utf-8"))


def key(version: str) -> tuple:
    """SemVer order for 1.2.3 and 1.2.3-rc.N, the only forms the updater offers."""
    core, _, rc = version.partition("-rc.")
    return (*map(int, core.split(".")), int(rc) if rc else float("inf"))


@pytest.mark.parametrize(("build", "expected"), [
    ("1.0.0-rc.1", "1.0.0-rc.2"), ("1.0.0-rc.2", "1.0.0-rc.3"), ("1.2.9-rc.10", "1.2.9-rc.11"),
    ("1.0.0", "1.0.1-rc.1"), ("2.3.9", "2.3.10-rc.1"),
])
def test_the_kit_is_one_pre_release_above_the_build_and_below_the_next_release(build, expected):
    made = kit.kit_version(build)
    assert made == expected
    assert key(build) < key(made)
    # Below the next real release, so a real release still reaches an install the kit moved.
    major, minor, patch = (int(part) for part in build.split("-")[0].split("."))
    next_release = f"{major}.{minor}.{patch}" if "-rc." in build else f"{major}.{minor}.{patch + 1}"
    assert key(made) < key(next_release)


def test_the_kit_version_is_one_the_hook_lets_through():
    # The shell's own answers (update_flow.rs, through the shared vectors): every 1.2.3-rc.N is offered only while a
    # test hook is set, and a build is offered the kit made from it.
    # (rc numbers of 1 to 3 digits; rc.1000 is refused, and so is a kit that would be it.)
    rcs = [row for row in VERSIONS["vectors"] if re.fullmatch(r"\d+\.\d+\.\d+-rc\.\d{1,3}", row["version"])]
    assert rcs and all(row["with_hook"] and not row["stable"] for row in rcs)
    pairs = [row for row in VERSIONS["comparisons"] if re.fullmatch(r"\d+\.\d+\.\d+(-rc\.\d+)?", row["current"])
             and row["remote"] == kit.kit_version(row["current"])]
    assert pairs, "no shared vector compares a build with its kit"
    assert all(row["with_hook"] for row in pairs)


@pytest.mark.parametrize("bad", ["1.0", "1.0.0-beta.1", "v1.0.0", "1.0.0-rc.1.1", "", "1.0.0-rc.999"])
def test_a_version_the_updater_never_offers_is_refused(bad):
    with pytest.raises(ValueError):
        kit.kit_version(bad)


def test_the_kit_packs_with_the_proofs_own_call_and_keeps_only_the_feed():
    source = (SCRIPTS / "windows_test_kit.py").read_text(encoding="utf-8")
    assert "proof.pack_command(vpk, stage, kit, out)" in source
    assert 'out.glob("*-Setup.exe")' in source and 'out.glob("*-Portable.zip")' in source
    assert "CRATEMIND_UPDATE_TEST_DIR" in kit.STEPS and "setx" in kit.STEPS
    # The steps name the folders the proof knows: the install folder and the app data folder.
    assert kit.proof.PACK_ID in kit.STEPS and kit.proof.APP_DATA_ID in kit.STEPS and kit.proof.MAIN_EXE in kit.STEPS


def test_the_kit_runs_on_windows_build_only_after_the_proof_and_is_never_released():
    step = WORKFLOW.index("- name: Windows update test kit")
    assert WORKFLOW.index("- name: Windows proof (install, start, update)") < step < WORKFLOW.index("  macos-arm64:")
    block = WORKFLOW[step:WORKFLOW.index("  macos-arm64:")]
    assert block.count("if: github.ref == 'refs/heads/windows-build'") == 2
    assert "name: windows-update-test-kit" in block
    # The release publishes every artifact named cratemind-*; the kit must never be one of them.
    names = re.findall(r"^\s+name: (\S+)$", block, re.MULTILINE)
    assert names == ["windows-update-test-kit"]
    assert not any(name.startswith("cratemind-") for name in names)
    assert "if-no-files-found: error" in block
