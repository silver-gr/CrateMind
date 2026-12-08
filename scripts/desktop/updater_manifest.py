#!/usr/bin/env python3
"""Write latest.json, the manifest the Mac app's updater reads (tauri-plugin-updater 2.14.1, static format).

    updater_manifest.py --version 1.0.0 --signature build/updater/CrateMind-mac-arm64.app.tar.gz.sig \
        --out build/upload/latest.json [--repository silver-gr/CrateMind] [--pub-date 2026-12-08T10:00:00Z]

The app reads it from https://github.com/<repository>/releases/latest/download/latest.json (the
endpoint in native/src-tauri/tauri.preview.conf.json), which never points at a pre-release. The
manifest names the archive this release publishes and carries the `.sig` text that `tauri signer sign
--app-version` wrote (base64 of a minisign signature). With `requireSignedVersion` the app installs the
archive only when the version in the signature's trusted comment equals this manifest's `version`;
scripts/desktop/check_updater_archive.py proves that in CI before anything is uploaded.

Exit codes: 0 written, 1 a bad value (version, date, a signature that is not a minisign signature),
2 UNKNOWN (the signature file is missing or unreadable). The CI step fails on 1 and on 2.
"""
from __future__ import annotations

import argparse
import base64
import binascii
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

# The same versions scripts/version.py writes (tests/test_updater_archive.py compares the two).
SEMVER = r"\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)\.\d+)?"
# The release asset the Mac job builds; the target key tauri-plugin-updater looks up on Apple silicon.
ARCHIVE = "CrateMind-mac-arm64.app.tar.gz"
TARGET = "darwin-aarch64"
REPOSITORY = "silver-gr/CrateMind"
UNKNOWN = 2


class BadValue(Exception):
    """A value the app would refuse or misread."""


class CannotMeasure(Exception):
    """No input: never a pass."""


def archive_url(repository: str, version: str) -> str:
    return f"https://github.com/{repository}/releases/download/v{version}/{ARCHIVE}"


def signature_text(raw: str) -> str:
    """The `.sig` file's text, checked to be base64 of a minisign signature (what the plugin decodes)."""
    text = raw.strip()
    try:
        decoded = base64.b64decode(text, validate=True).decode("utf-8")
    except (binascii.Error, UnicodeDecodeError) as error:
        raise BadValue(f"the signature is not base64 text: {error}") from error
    lines = decoded.splitlines()
    if len(lines) < 4 or not lines[0].startswith("untrusted comment:") or not lines[2].startswith("trusted comment:"):
        raise BadValue("the signature does not decode to a minisign signature")
    return text


def rfc3339(value: str | None) -> str:
    if value is None:
        return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    # The plugin parses with time's Rfc3339, stricter than fromisoformat: a full date, "T", seconds and a zone.
    if not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)", value):
        if re.fullmatch(r"\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d(\.\d+)?)?", value):
            raise BadValue(f"pub_date {value!r} has no time zone (RFC 3339 needs one)")
        raise BadValue(f"pub_date {value!r} is not RFC 3339 (YYYY-MM-DDTHH:MM:SS with Z or an offset)")
    try:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise BadValue(f"pub_date {value!r} is not RFC 3339: {error}") from error
    return value


def manifest(version: str, signature: str, repository: str = REPOSITORY, pub_date: str | None = None) -> dict:
    if not re.fullmatch(SEMVER, version):
        raise BadValue(f"version {version!r} is not one scripts/version.py writes")
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository):
        raise BadValue(f"repository {repository!r} is not owner/name")
    return {
        "version": version,
        "pub_date": rfc3339(pub_date),
        "platforms": {TARGET: {"signature": signature_text(signature), "url": archive_url(repository, version)}},
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--version", required=True)
    parser.add_argument("--signature", required=True, type=Path, help="the .sig file tauri signer sign wrote")
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--repository", default=REPOSITORY)
    parser.add_argument("--pub-date", default=None, help="RFC 3339; now (UTC) when left out")
    args = parser.parse_args(argv)
    try:
        try:
            raw = args.signature.read_text(encoding="utf-8")
        except OSError as error:
            raise CannotMeasure(f"cannot read {args.signature}: {error}") from error
        data = manifest(args.version, raw, args.repository, args.pub_date)
    except CannotMeasure as error:
        print(f"UNKNOWN: {error}", file=sys.stderr)
        return UNKNOWN
    except BadValue as error:
        print(f"::error::{error}", file=sys.stderr)
        return 1
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    print(f"{args.out}: version {data['version']}, {TARGET} -> {data['platforms'][TARGET]['url']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
