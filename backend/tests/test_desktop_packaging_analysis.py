"""Pure helpers of the desktop packaging scripts for bundled local analysis."""
from __future__ import annotations

import os
import sys
import tomllib
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture(scope="module")
def scripts():
    # The scripts import their siblings (stage_resources, verify_bundle) by name.
    sys.path.insert(0, str(ROOT / "scripts/desktop"))
    try:
        import smoke_installed
        import verify_bundle
        yield verify_bundle, smoke_installed
    finally:
        sys.path.remove(str(ROOT / "scripts/desktop"))


def test_windows_runtime_requires_vcruntime(scripts, tmp_path):
    verify_bundle, _ = scripts
    assert verify_bundle.windows_runtime_errors(tmp_path) == ["Missing MSVC runtime: vcruntime140.dll"]
    (tmp_path / "_internal").mkdir()
    (tmp_path / "_internal/VCRUNTIME140.dll").write_bytes(b"MZ")
    assert verify_bundle.windows_runtime_errors(tmp_path) == []


def test_msvcp_required_only_when_a_bundled_module_imports_it(scripts, tmp_path):
    verify_bundle, _ = scripts
    (tmp_path / "vcruntime140.dll").write_bytes(b"MZ")
    module = tmp_path / "_internal/scipy/_fake.cp313-win_amd64.pyd"
    module.parent.mkdir(parents=True)
    module.write_bytes(b"MZ\x00KERNEL32.dll\x00")
    assert verify_bundle.windows_runtime_errors(tmp_path) == []
    module.write_bytes(b"MZ\x00MSVCP140.dll\x00")
    assert verify_bundle.windows_runtime_errors(tmp_path) == [
        "Missing MSVC runtime: msvcp140.dll (imported by a bundled module)"]
    (tmp_path / "_internal/msvcp140.dll").write_bytes(b"MZ")
    assert verify_bundle.windows_runtime_errors(tmp_path) == []



def test_renamed_vendored_runtime_does_not_satisfy_a_plain_import(scripts, tmp_path):
    verify_bundle, _ = scripts
    (tmp_path / "vcruntime140.dll").write_bytes(b"MZ")
    vendored = tmp_path / "_internal/numpy.libs/msvcp140-d64049c6e3865410a7dda6a7e9f0c575.dll"
    vendored.parent.mkdir(parents=True)
    vendored.write_bytes(b"MZ\x00MSVCP140.dll\x00VCRUNTIME140_1.dll\x00")  # its own export name
    assert verify_bundle.windows_runtime_errors(tmp_path) == [
        "Missing MSVC runtime: vcruntime140_1.dll (imported by a bundled module)"]
    llvmlite = tmp_path / "_internal/llvmlite/binding/llvmlite.dll"
    llvmlite.parent.mkdir(parents=True)
    llvmlite.write_bytes(b"MZ\x00MSVCP140.dll\x00VCRUNTIME140_1.dll\x00")
    assert verify_bundle.windows_runtime_errors(tmp_path) == [
        "Missing MSVC runtime: msvcp140.dll (imported by a bundled module)",
        "Missing MSVC runtime: vcruntime140_1.dll (imported by a bundled module)"]
    (tmp_path / "_internal/msvcp140.dll").write_bytes(b"MZ")
    (tmp_path / "_internal/VCRUNTIME140_1.dll").write_bytes(b"MZ")
    assert verify_bundle.windows_runtime_errors(tmp_path) == []

def test_smoke_backend_environment_drops_overrides(scripts):
    _, smoke_installed = scripts
    source = {"HOME": "/fixture", "PATH": "/bin", "NUMBA_CACHE_DIR": "/x", "librosa_cache_dir": "/y",
              "CRATEMIND_DB_PATH": "/z", "PYTHONPATH": "/w", "DYLD_LIBRARY_PATH": "/v"}
    assert smoke_installed.backend_environment(source) == {"HOME": "/fixture", "PATH": ""}


@pytest.mark.parametrize("code_page", ["cp1253", "cp1252"])
def test_greek_crosses_the_pipes_whatever_the_code_page_of_the_pc(scripts, tmp_path, code_page):
    """The Windows proof's own Greek round trip, on the real backend with its pipes opened as Windows opens them.

    PYTHONIOENCODING stands in for the PC's code page; surrogateescape is Python's error handler there."""
    _, smoke_installed = scripts
    resources, data = tmp_path / "resources", tmp_path / smoke_installed.GREEK_FOLDER
    (resources / "frontend").mkdir(parents=True)
    (resources / "frontend/index.html").write_text("<html></html>", encoding="utf-8")
    data.mkdir()
    launcher = tmp_path / "cratemind-backend"
    launcher.write_text(f'#!/bin/sh\ncd "{ROOT / "backend"}" && PYTHONIOENCODING={code_page}:surrogateescape '
                        f'exec "{sys.executable}" -m app.desktop_runtime.bootstrap\n', encoding="utf-8")
    launcher.chmod(0o755)
    backend = smoke_installed.Backend(launcher, data, resources, dict.fromkeys(("ffmpeg", "ffprobe", "fpcalc"), sys.executable),
                                      smoke_installed.backend_environment(os.environ), str(tmp_path), [])
    try:
        backend.start()
        smoke_installed.non_ascii_round_trip(backend, data)
    finally:
        if backend.process.poll() is None:
            backend.kill_tree()


@pytest.mark.parametrize("code_page, result", [(1253, "passed"), (1252, "passed"), (65001, "UNKNOWN"), (None, "UNKNOWN")])
def test_the_greek_round_trip_is_a_pass_only_where_it_could_have_failed(scripts, code_page, result):
    _, smoke_installed = scripts
    assert smoke_installed.non_ascii_result(code_page).startswith(result)


def test_desktop_group_bundles_local_dsp_without_essentia():
    groups = tomllib.loads((ROOT / "backend/pyproject.toml").read_text())["dependency-groups"]
    desktop = " ".join(groups["desktop"])
    assert "librosa" in desktop and "scipy" in desktop and "essentia" not in desktop
    assert all(isinstance(item, str) for item in groups["desktop"])  # no include of the analysis group
