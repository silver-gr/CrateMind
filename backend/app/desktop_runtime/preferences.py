"""Per-device preferences outside the exchanged datasets."""
from __future__ import annotations

import json
import os
import tempfile
import threading
from datetime import UTC, datetime
from pathlib import Path

_lock = threading.RLock()

# Launch copies of preferences.json kept in <backups>/preferences/ (about 12 KB each). Not the bundles' 1 to 7:
# a copy is taken at every launch that finds the file changed, so a few relaunches must not push out a good one.
PREFERENCE_COPIES = 30


def atomic_json(path: Path, value: dict) -> None:
    atomic_bytes(path, json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False).encode("utf-8"))


def atomic_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, staging = tempfile.mkstemp(prefix="." + path.name, dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(staging, path)
        from ..services.backup import _sync_directory
        _sync_directory(path.parent)
    finally:
        Path(staging).unlink(missing_ok=True)


def keep_preferences_copy(root: Path, backups: Path, keep: int = PREFERENCE_COPIES) -> Path | None:
    """At launch, before the page can save anything: copy `root`/preferences.json, byte for byte, into
    `backups`/preferences/ when it differs from the newest copy there, and keep the newest `keep`. None without
    the file. (2026-12-14: a startup race saved the defaults over the settings, and no copy of them existed.)"""
    source = root / "preferences.json"
    with _lock:
        if not source.is_file():
            return None
        data = source.read_bytes()
    folder = backups / "preferences"
    copies = sorted(folder.glob("preferences-*.json")) if folder.is_dir() else []
    if copies and copies[-1].read_bytes() == data:
        newest = copies[-1]
    else:
        newest = folder / f"preferences-{datetime.now(UTC).strftime('%Y%m%dT%H%M%S%fZ')}.json"
        atomic_bytes(newest, data)
        copies.append(newest)
    for old in copies[:-max(1, keep)]:
        old.unlink(missing_ok=True)
    return newest


def read_preferences(root: Path) -> dict[str, str]:
    path = root / "preferences.json"
    with _lock:
        if not path.exists():
            return {}
        if path.stat().st_size > 512 * 1024:
            raise ValueError("Το αρχείο προτιμήσεων είναι πολύ μεγάλο.")
        values = json.loads(path.read_text(encoding="utf-8"))
        return validate_preferences(values)


def validate_preferences(values: dict) -> dict[str, str]:
    if not isinstance(values, dict) or len(values) > 128:
        raise ValueError("Μη έγκυρες προτιμήσεις.")
    for key, value in values.items():
        if not isinstance(key, str) or not key.startswith(("cratemind", "cm:")):
            raise ValueError("Μη έγκυρο όνομα προτίμησης.")
        if value is not None and (not isinstance(value, str) or len(value) > 32768):
            raise ValueError("Μη έγκυρη τιμή προτίμησης.")
    return values


def patch_preferences(root: Path, patch: dict) -> dict[str, str]:
    validate_preferences(patch)
    with _lock:
        values = read_preferences(root)
        for key, value in patch.items():
            if value is None:
                values.pop(key, None)
            else:
                values[key] = value
        validate_preferences(values)
        atomic_json(root / "preferences.json", values)
        return values
