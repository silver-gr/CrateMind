"""Per-device preferences outside the exchanged datasets."""
from __future__ import annotations

import json
import logging
import os
import tempfile
import threading
from datetime import UTC, datetime
from pathlib import Path

_lock = threading.RLock()

# Launch copies of preferences.json kept in <backups>/preferences/ (about 12 KB each). Not the bundles' 1 to 7:
# a copy is taken at every launch that finds the file changed, so a few relaunches must not push out a good one.
PREFERENCE_COPIES = 30
MAX_PREFERENCES_BYTES = 512 * 1024
PREFERENCES_TOO_LARGE = "Το αρχείο προτιμήσεων είναι πολύ μεγάλο."


class PreferenceRefused(ValueError):
    def __init__(self, key: str, message: str):
        super().__init__(message)
        self.key = key


def _json_bytes(values: dict) -> bytes:
    return json.dumps(values, ensure_ascii=False, indent=2, allow_nan=False).encode("utf-8")


def atomic_json(path: Path, value: dict) -> None:
    atomic_bytes(path, _json_bytes(value))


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


def recover_oversize_preferences(root: Path) -> None:
    """Under the desktop dataset lease, before the first settings or page read."""
    path = root / "preferences.json"
    with _lock:
        if not path.is_file() or path.stat().st_size <= MAX_PREFERENCES_BYTES:
            return
        folder = root / "backups" / "preferences"
        folder.mkdir(parents=True, exist_ok=True)
        data = b"{}"
        for copy in sorted(folder.glob("preferences-*.json"), reverse=True):
            try:
                if not copy.is_file() or copy.stat().st_size > MAX_PREFERENCES_BYTES:
                    continue
                candidate = copy.read_bytes()
                values = validate_preferences(json.loads(candidate.decode("utf-8")))
                if len(candidate) <= MAX_PREFERENCES_BYTES and all(value is not None for value in values.values()):
                    data = candidate
                    break
            except (OSError, ValueError):
                continue
        stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ")
        # A separate name keeps the original out of the regular preference-copy rotation. Copied, never moved: if the disk is
        # full at either write, preferences.json is still there and the next start recovers it, instead of finding none.
        atomic_bytes(folder / f"oversize-{stamp}.json", path.read_bytes())
        atomic_bytes(path, data)
        logging.getLogger(__name__).warning("Oversize preferences archived; loaded %s",
                                            "a backup copy" if data != b"{}" else "defaults")


def read_preferences(root: Path) -> dict[str, str]:
    path = root / "preferences.json"
    with _lock:
        if not path.exists():
            return {}
        if path.stat().st_size > MAX_PREFERENCES_BYTES:
            raise ValueError(PREFERENCES_TOO_LARGE)
        values = json.loads(path.read_text(encoding="utf-8"))
        return validate_preferences(values)


def validate_preferences(values: dict) -> dict[str, str]:
    if not isinstance(values, dict):
        raise ValueError("Μη έγκυρες προτιμήσεις.")
    if len(values) > 128:
        raise PreferenceRefused(next(reversed(values)), "Το αρχείο προτιμήσεων έχει πάρα πολλές καταχωρίσεις.")
    for key, value in values.items():
        if not isinstance(key, str) or not key.startswith(("cratemind", "cm:")):
            raise PreferenceRefused(key, "Μη έγκυρο όνομα προτίμησης.")
        if value is not None and (not isinstance(value, str) or len(value) > 32768):
            raise PreferenceRefused(key, "Μη έγκυρη τιμή προτίμησης.")
    return values


def patch_preferences(root: Path, patch: dict) -> dict[str, str]:
    validate_preferences(patch)
    with _lock:
        previous = read_preferences(root)
        values = {key: value for key, value in (previous | patch).items() if value is not None}
        validate_preferences(values)
        data = _json_bytes(values)
        if len(data) > MAX_PREFERENCES_BYTES:
            # Attribute the refusal to the largest addition, so small changes can still fit.
            key = max(patch, key=lambda key: len(_json_bytes({key: values[key]} if key in values else {}))
                      - len(_json_bytes({key: previous[key]} if key in previous else {})), default=None)
            if key is None:
                raise ValueError(PREFERENCES_TOO_LARGE)
            raise PreferenceRefused(key, PREFERENCES_TOO_LARGE)
        atomic_bytes(root / "preferences.json", data)
        return values
