"""scripts/desktop/build_native.py signs bundle/macos/CrateMind.app for both configs (both name the app
«CrateMind» since 2026-12-06), so it first checks that the bundle there carries the identifier the build
asked for. Fed hand-built Info.plists in tmp_path; no app is built."""
from __future__ import annotations

import importlib.util
import json
import plistlib
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DESKTOP = ROOT / "scripts/desktop"
sys.path.insert(0, str(DESKTOP))
try:
    SPEC = importlib.util.spec_from_file_location("build_native_for_ids", DESKTOP / "build_native.py")
    build = importlib.util.module_from_spec(SPEC)
    SPEC.loader.exec_module(build)
finally:
    sys.path.remove(str(DESKTOP))

PREVIEW = json.loads((ROOT / "native/src-tauri/tauri.preview.conf.json").read_text(encoding="utf-8"))["identifier"]
BASE = json.loads((ROOT / "native/src-tauri/tauri.conf.json").read_text(encoding="utf-8"))["identifier"]


def _app(tmp_path: Path, identifier: str) -> Path:
    app = tmp_path / "CrateMind.app"
    (app / "Contents").mkdir(parents=True)
    (app / "Contents/Info.plist").write_bytes(plistlib.dumps({"CFBundleIdentifier": identifier}))
    return app


def test_the_two_configs_differ_only_by_identifier_in_the_bundle_path():
    assert PREVIEW == "gr.x3lixi.cratemind.preview"
    assert BASE != PREVIEW


def test_a_matching_bundle_passes(tmp_path):
    assert build.identifier_problem(_app(tmp_path, PREVIEW), preview=True) is None
    assert build.identifier_problem(_app(tmp_path / "base", BASE), preview=False) is None


def test_repair_with_preview_refuses_a_bundle_built_without_it(tmp_path):
    problem = build.identifier_problem(_app(tmp_path, BASE), preview=True)
    assert problem and BASE in problem and PREVIEW in problem


def test_a_build_without_preview_refuses_the_shipped_bundle(tmp_path):
    problem = build.identifier_problem(_app(tmp_path, PREVIEW), preview=False)
    assert problem and "without --preview" in problem


def test_a_missing_info_plist_is_a_problem_never_a_pass(tmp_path):
    problem = build.identifier_problem(tmp_path / "CrateMind.app", preview=True)
    assert problem and "cannot read" in problem
