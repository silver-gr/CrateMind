"""scripts/desktop/check_hidden_ids.py, the CI guard that the app shipped as «CrateMind» keeps the preview's
hidden ids (app-data folder, executable, Velopack package) and, since 2026-12-07, the visible name
«CrateMind» in the Info.plist, fed hand-built files; and the visible names in windows.yml, which changed on
2026-12-06 while those ids stayed."""
from __future__ import annotations

import importlib.util
import json
import plistlib
import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/desktop/check_hidden_ids.py"
SPEC = importlib.util.spec_from_file_location("check_hidden_ids", SCRIPT)
guard = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(guard)

PROOF_SPEC = importlib.util.spec_from_file_location("windows_proof_for_ids", ROOT / "scripts/desktop/windows_proof.py")
proof = importlib.util.module_from_spec(PROOF_SPEC)
PROOF_SPEC.loader.exec_module(proof)

WORKFLOW = (ROOT / ".github/workflows/windows.yml").read_text(encoding="utf-8")
PREVIEW_CONF = json.loads((ROOT / "native/src-tauri/tauri.preview.conf.json").read_text(encoding="utf-8"))
CARGO = (ROOT / "native/src-tauri/Cargo.toml").read_text(encoding="utf-8")

GOOD_PLIST = {"CFBundleIdentifier": "gr.x3lixi.cratemind.preview", "CFBundleExecutable": "cratemind-native",
              "CFBundleName": "CrateMind", "CFBundleDisplayName": "CrateMind"}
GOOD_FEED = {"Assets": [{"PackageId": "CrateMind.Preview", "Version": "1.0.0", "Type": "Full",
                         "FileName": "CrateMind.Preview-1.0.0-full.nupkg"}]}


def run(kind: str, path: Path) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, str(SCRIPT), kind, str(path)], capture_output=True, text=True, check=False)


# -- the guard ----------------------------------------------------------------------------------------------

def test_the_guard_passes_the_ids_that_ship(tmp_path):
    plist = tmp_path / "Info.plist"
    plist.write_bytes(plistlib.dumps(GOOD_PLIST))
    feed = tmp_path / "releases.win.json"
    feed.write_text(json.dumps(GOOD_FEED), encoding="utf-8")
    assert run("plist", plist).returncode == 0
    assert run("feed", feed).returncode == 0


@pytest.mark.parametrize("key,value", [("CFBundleIdentifier", "gr.x3lixi.cratemind"),
                                       ("CFBundleExecutable", "CrateMind")])
def test_another_bundle_id_fails(tmp_path, key, value):
    plist = tmp_path / "Info.plist"
    plist.write_bytes(plistlib.dumps({**GOOD_PLIST, key: value}))
    result = run("plist", plist)
    assert result.returncode == 1
    assert key in result.stderr


@pytest.mark.parametrize("key,value", [("CFBundleName", "CrateMind Preview"),
                                       ("CFBundleDisplayName", "CrateMind Preview"),
                                       ("CFBundleDisplayName", "")])
def test_another_visible_name_fails(tmp_path, key, value):
    plist = tmp_path / "Info.plist"
    plist.write_bytes(plistlib.dumps({**GOOD_PLIST, key: value}))
    result = run("plist", plist)
    assert result.returncode == 1
    assert key in result.stderr


@pytest.mark.parametrize("key", guard.NAME_KEYS)
def test_a_missing_name_key_is_unknown_never_a_pass(tmp_path, key):
    plist = tmp_path / "Info.plist"
    plist.write_bytes(plistlib.dumps({k: v for k, v in GOOD_PLIST.items() if k != key}))
    result = run("plist", plist)
    assert result.returncode == guard.UNKNOWN
    assert "UNKNOWN" in result.stderr and key in result.stderr


@pytest.mark.parametrize("change", [{"PackageId": "CrateMind"}, {"FileName": "CrateMind-1.0.0-full.nupkg"}])
def test_another_package_id_or_file_name_fails(tmp_path, change):
    feed = tmp_path / "releases.win.json"
    second = {**GOOD_FEED["Assets"][0], **change}
    feed.write_text(json.dumps({"Assets": [GOOD_FEED["Assets"][0], second]}), encoding="utf-8")
    assert run("feed", feed).returncode == 1


@pytest.mark.parametrize("kind,content", [("feed", None), ("feed", "{}"), ("feed", '{"Assets": []}'),
                                          ("feed", "not json"), ("plist", None), ("plist", "not a plist")])
def test_nothing_to_check_is_unknown_never_a_pass(tmp_path, kind, content):
    path = tmp_path / "input"
    if content is not None:
        path.write_text(content, encoding="utf-8")
    result = run(kind, path)
    assert result.returncode == guard.UNKNOWN
    assert "UNKNOWN" in result.stderr


# -- the ids agree everywhere they are written ---------------------------------------------------------------

def test_the_guard_s_ids_are_the_shipped_config_s_and_the_proof_s():
    assert PREVIEW_CONF["identifier"] == guard.IDENTIFIER == proof.APP_DATA_ID
    assert re.search(rf'^name = "{guard.EXECUTABLE}"$', CARGO, re.M)
    assert guard.PACKAGE_ID == proof.PACK_ID
    assert f"--packId {guard.PACKAGE_ID} " in WORKFLOW


def test_only_the_visible_name_is_crate_mind():
    assert PREVIEW_CONF["productName"] == "CrateMind" == proof.PACK_TITLE == guard.VISIBLE_NAME
    assert '--packTitle "CrateMind"' in WORKFLOW
    # The hidden Windows names stay the preview's: the exe existing shortcuts point at, the package.
    assert proof.MAIN_EXE == "CrateMindPreview.exe" and proof.PACK_ID == "CrateMind.Preview"


# -- both guards run in CI, after the build they check -------------------------------------------------------

def _job(name: str, following: str) -> str:
    return WORKFLOW.split(f"  {name}:\n", 1)[1].split(f"\n  {following}:\n", 1)[0]


def test_the_windows_job_renames_the_installer_and_checks_the_feed():
    job = _job("windows-x64", "macos-arm64")
    pack = job.index("vpk pack ")
    rename = job.index("mv build/velopack/out/CrateMind.Preview-win-Setup.exe build/velopack/out/CrateMind-win-Setup.exe")
    feed = job.index("python scripts/desktop/check_hidden_ids.py feed build/velopack/out/releases.win.json")
    upload = job.index("name: cratemind-windows-x64")
    assert pack < rename < upload and pack < feed < upload


def test_the_mac_job_checks_the_built_bundle_and_names_the_dmg():
    job = _job("macos-arm64", "release")
    build = job.index("bun run build:preview")
    app = "native/src-tauri/target/release/bundle/macos/CrateMind.app"
    check = job.index(f'python3 scripts/desktop/check_hidden_ids.py plist "{app}/Contents/Info.plist"')
    dmg = job.index('"$RUNNER_TEMP/dmgbuild/bin/dmgbuild" -s scripts/desktop/dmg/settings.py')
    assert build < check < dmg
    assert "CrateMind Preview" not in job and "CrateMind.Preview" not in job
    # dmgbuild's volume name and file (2026-12-12; `hdiutil create -volname "CrateMind"` before), the mount that
    # checks it, the signing step and the upload.
    assert "\n            CrateMind build/CrateMind-mac-arm64.dmg\n" in job and job.count("build/CrateMind-mac-arm64.dmg") == 4


def test_the_dmg_settings_name_files_that_exist():
    """The DMG window's background (1x and 2x) is committed, and settings.py points at it and lays out the two icons."""
    folder = ROOT / "scripts/desktop/dmg"
    settings = (folder / "settings.py").read_text()
    assert 'background = "scripts/desktop/dmg/background.png"' in settings
    assert (folder / "background.png").is_file() and (folder / "background@2x.png").is_file()
    assert 'symlinks = {"Applications": "/Applications"}' in settings
    assert 'icon_locations = {app_name: (180, 218), "Applications": (500, 218)}' in settings
    assert "--require-hashes -r scripts/desktop/dmg/requirements.txt" in WORKFLOW
    assert "dmgbuild==" in (folder / "requirements.txt").read_text()
