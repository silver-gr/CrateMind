#!/usr/bin/env python3
"""CI guard: the app shipped as «CrateMind» keeps the preview's hidden ids.

    check_hidden_ids.py plist <CrateMind.app>/Contents/Info.plist
    check_hidden_ids.py feed <velopack out>/releases.win.json

The bundle identifier is the app-data folder, so the library: another one opens an empty library. The
Velopack package id is the Windows install folder and the update chain: another one installs a second
app beside the first and stops updates. Only the visible name changed (2026-12-06); these must not.
The plist check also asks that the visible name is «CrateMind» (2026-12-07): Tauri writes productName
into both CFBundleName and CFBundleDisplayName, and a missing one is UNKNOWN.

Exit codes: 0 every id as expected, 1 an id differs, 2 UNKNOWN (the file is missing or unreadable, or
lists nothing to check). The CI step fails on 1 and on 2.
"""
from __future__ import annotations

import argparse
import json
import plistlib
import sys
from pathlib import Path

# native/src-tauri/tauri.preview.conf.json; tests/test_check_hidden_ids.py compares them.
IDENTIFIER = "gr.x3lixi.cratemind.preview"
# The Cargo package name: the macOS executable and what `pgrep -f cratemind-native` looks for.
EXECUTABLE = "cratemind-native"
# `vpk pack --packId` in .github/workflows/windows.yml and scripts/desktop/windows_proof.py.
PACKAGE_ID = "CrateMind.Preview"
# productName in native/src-tauri/tauri.preview.conf.json: the name in Finder, the Dock and the menu bar.
VISIBLE_NAME = "CrateMind"
NAME_KEYS = ("CFBundleName", "CFBundleDisplayName")
UNKNOWN = 2


class CannotMeasure(Exception):
    """Nothing to check: never a pass."""


def plist_problems(info: object) -> list[str]:
    if not isinstance(info, dict) or not info:
        raise CannotMeasure("the Info.plist holds no keys")
    missing = [key for key in NAME_KEYS if key not in info]
    if missing:
        raise CannotMeasure(f"the Info.plist has no {', '.join(missing)}")
    problems = []
    if info.get("CFBundleIdentifier") != IDENTIFIER:
        problems.append(f"CFBundleIdentifier is {info.get('CFBundleIdentifier')!r}, expected {IDENTIFIER!r}")
    if info.get("CFBundleExecutable") != EXECUTABLE:
        problems.append(f"CFBundleExecutable is {info.get('CFBundleExecutable')!r}, expected {EXECUTABLE!r}")
    for key in NAME_KEYS:
        if info[key] != VISIBLE_NAME:
            problems.append(f"{key} is {info[key]!r}, expected {VISIBLE_NAME!r}")
    return problems


def feed_problems(releases: object) -> list[str]:
    assets = releases.get("Assets") if isinstance(releases, dict) else None
    if not isinstance(assets, list) or not assets:
        raise CannotMeasure("releases.win.json lists no assets")
    problems = []
    for asset in assets:
        if not isinstance(asset, dict):
            problems.append(f"an asset is not an object: {asset!r}")
            continue
        if asset.get("PackageId") != PACKAGE_ID:
            problems.append(f"PackageId is {asset.get('PackageId')!r}, expected {PACKAGE_ID!r}")
        name = asset.get("FileName")
        if not isinstance(name, str) or not name.startswith(PACKAGE_ID + "-"):
            problems.append(f"FileName {name!r} does not start with {PACKAGE_ID + '-'!r}")
    return problems


def check(kind: str, path: Path) -> list[str]:
    try:
        raw = path.read_bytes()
    except OSError as error:
        raise CannotMeasure(f"cannot read {path}: {error}") from error
    try:
        data = plistlib.loads(raw) if kind == "plist" else json.loads(raw)
    except Exception as error:
        raise CannotMeasure(f"cannot parse {path}: {error}") from error
    return plist_problems(data) if kind == "plist" else feed_problems(data)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("kind", choices=("plist", "feed"))
    parser.add_argument("path", type=Path)
    args = parser.parse_args(argv)
    try:
        problems = check(args.kind, args.path)
    except CannotMeasure as error:
        print(f"UNKNOWN: {error}", file=sys.stderr)
        return UNKNOWN
    for problem in problems:
        print(f"::error::{args.path}: {problem}", file=sys.stderr)
    if problems:
        return 1
    print(f"{args.path}: hidden ids unchanged" + (f", visible name {VISIBLE_NAME}" if args.kind == "plist" else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
