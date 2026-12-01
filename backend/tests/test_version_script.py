"""scripts/version.py on a copy of the version files: a release candidate is written in every location,
in the PEP 440 spelling in the two Python packaging files and the SemVer spelling elsewhere."""
from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/version.py"
FILES = [
    "frontend/package.json",
    "native/package.json",
    "native/src-tauri/tauri.conf.json",
    "native/src-tauri/Cargo.toml",
    "native/src-tauri/Cargo.lock",
    "backend/pyproject.toml",
    "backend/uv.lock",
    "backend/app/app_factory.py",
    "native/startup/index.html",
]


def run(root: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run([sys.executable, str(SCRIPT), "--root", str(root), *args],
                          capture_output=True, text=True, check=False)


@pytest.fixture
def copy(tmp_path: Path) -> Path:
    for rel in FILES:
        (tmp_path / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / rel, tmp_path / rel)
    (tmp_path / "CHANGELOG.md").write_text("# Changelog\n\n## [1.0.0-rc.1] - 2027-01-01 — candidate\n\nText.\n", encoding="utf-8")
    return tmp_path


def test_the_files_agree_today():
    shown = subprocess.run([sys.executable, str(SCRIPT), "show"], capture_output=True, text=True, check=False)
    assert shown.returncode == 0, shown.stderr


def test_a_release_candidate_is_written_everywhere(copy: Path):
    result = run(copy, "set", "1.0.0-rc.1")
    assert result.returncode == 0, result.stderr
    assert run(copy, "show").stdout.strip() == "1.0.0-rc.1"
    assert 'version = "1.0.0rc1"' in (copy / "backend/pyproject.toml").read_text(encoding="utf-8")
    assert 'name = "cratemind-backend"\nversion = "1.0.0rc1"' in (copy / "backend/uv.lock").read_text(encoding="utf-8")
    for rel in FILES:
        if not rel.startswith("backend/") or rel.endswith(".py"):
            assert "1.0.0-rc.1" in (copy / rel).read_text(encoding="utf-8"), rel
    checked = run(copy, "check", "v1.0.0-rc.1")
    assert checked.returncode == 0, checked.stderr
    assert run(copy, "notes", "1.0.0-rc.1").stdout.strip() == "Text."


def test_the_final_release_replaces_the_candidate(copy: Path):
    assert run(copy, "set", "1.0.0-rc.2").returncode == 0
    assert run(copy, "set", "1.0.0").returncode == 0
    assert run(copy, "show").stdout.strip() == "1.0.0"
    assert 'version = "1.0.0"' in (copy / "backend/pyproject.toml").read_text(encoding="utf-8")
    # The changelog has no 1.0.0 heading yet, so the tag check refuses.
    assert run(copy, "check", "v1.0.0").returncode == 1


@pytest.mark.parametrize("bad", ["1.0", "1.0.0-rc1", "1.0.0rc1", "1.0.0-preview.1", "v1.0.0"])
def test_other_spellings_are_refused_and_nothing_is_written(copy: Path, bad: str):
    before = {rel: (copy / rel).read_bytes() for rel in FILES}
    assert run(copy, "set", bad).returncode == 1
    assert {rel: (copy / rel).read_bytes() for rel in FILES} == before
