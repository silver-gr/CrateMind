"""Subfolders of a music folder that the scan never walks (Settings › «Συλλογή», under each music folder).

Kept in the folder-mapping file the backend already reads (`CRATEMIND_PATH_MAPPINGS_FILE`: `desktop-config.json` on
desktop) under the top-level key `scan_skips`: {root_key: ["Sub/Folder", …]}, each path relative to its music folder
with "/" between the parts, so a folder mapped anew on this device or another keeps its skips. Read afresh at every
scan, so a change needs no restart. A plain web runner (`CRATEMIND_LIBRARY_ROOTS`, no mapping file) has none.

Tracks already in the library under a skipped folder are left exactly as they are (never re-read, never marked
missing, never removed): the scanner only stops walking there (services/scanner.py).
"""
from __future__ import annotations

import json
import unicodedata
from pathlib import Path, PurePosixPath

KEY = "scan_skips"
MAX_PER_ROOT = 200
MAX_LENGTH = 1024


def _nfc(value: str) -> str:
    return unicodedata.normalize("NFC", value)


def _parts(value) -> tuple[str, ...]:
    """The parts of one stored skip, or ValueError: a relative path below the music folder, "/" between the parts."""
    if not isinstance(value, str) or not value or len(value) > MAX_LENGTH or "\x00" in value:
        raise ValueError("Μη έγκυρος υποφάκελος.")
    parts = tuple(_nfc(value).split("/"))
    if any(part in {"", ".", ".."} for part in parts) or PurePosixPath(value).is_absolute():
        raise ValueError("Ο υποφάκελος πρέπει να βρίσκεται μέσα στον φάκελο μουσικής.")
    return parts


def clean(value, root_keys: set[str]) -> dict[str, list[str]]:
    """A `scan_skips` value checked strictly, as PATCH /api/desktop/config takes it: each key a music folder of the
    config, each path relative to it. Repeats are dropped and a root with none is left out."""
    if not isinstance(value, dict):
        raise ValueError("Μη έγκυροι υποφάκελοι που παραλείπονται.")  # noqa: TRY004
    out: dict[str, list[str]] = {}
    for key, paths in value.items():
        if key not in root_keys:
            raise ValueError("Άγνωστος φάκελος μουσικής.")
        if not isinstance(paths, list) or len(paths) > MAX_PER_ROOT:
            raise ValueError("Μη έγκυροι υποφάκελοι που παραλείπονται.")
        kept: list[str] = []
        for path in paths:
            text = "/".join(_parts(path))
            if text not in kept:
                kept.append(text)
        if kept:
            out[key] = kept
    return out


def lenient(value, root_keys: set[str] | None = None) -> dict[str, list[str]]:
    """What a stored value holds that can be used, never raising (a hand-edited or damaged file drops what is wrong):
    only the music folders in `root_keys`, when given."""
    if not isinstance(value, dict):
        return {}
    out: dict[str, list[str]] = {}
    for key, paths in value.items():
        if not isinstance(key, str) or (root_keys is not None and key not in root_keys) or not isinstance(paths, list):
            continue
        kept: list[str] = []
        for path in paths[:MAX_PER_ROOT]:
            try:
                text = "/".join(_parts(path))
            except ValueError:
                continue
            if text not in kept:
                kept.append(text)
        if kept:
            out[key] = kept
    return out


def _read(path: str) -> dict[str, list[str]]:
    try:
        source = Path(path).expanduser()
        if not source.is_file() or source.stat().st_size > 512 * 1024:
            return {}
        data = json.loads(source.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return lenient(data.get(KEY) if isinstance(data, dict) else None)


def local_paths(settings=None) -> list[Path]:
    """The skipped folders as this device names them, read now (never cached): each music folder that has a folder on
    this device, joined with its skips. A folder that is away or switched off is listed too; the scan walks no root
    of it anyway, and a track there is kept as it is either way."""
    if settings is None:
        from ..config import get_settings
        settings = get_settings()
    if not settings.path_mappings_file:
        return []
    skips = _read(settings.path_mappings_file)
    if not skips:
        return []
    from .library_paths import load_path_mappings
    out: list[Path] = []
    for mapping in load_path_mappings(settings):
        if mapping.local_prefix is None:
            continue
        root = Path(mapping.local_prefix)
        for skip in skips.get(mapping.root_key, ()):
            folder = root.joinpath(*skip.split("/"))
            if folder != root and folder.is_relative_to(root):    # a part a drive letter would re-anchor stays out
                out.append(folder)
    return out


class Skipped:
    """The scanner's view of the skipped folders: `named(path)` for a folder the walk is about to enter, `holds(path)`
    for anything at or below one. Compared NFC-normalised (a name may reach us decomposed), as `Path`s (so a Windows
    path compares without case)."""

    def __init__(self, paths=()):
        self.paths = tuple(Path(_nfc(str(path))) for path in paths)
        self._exact = frozenset(self.paths)

    def __bool__(self) -> bool:
        return bool(self.paths)

    def named(self, path: str | Path) -> bool:
        return bool(self.paths) and Path(_nfc(str(path))) in self._exact

    def holds(self, path: str | Path) -> bool:
        if not self.paths:
            return False
        target = Path(_nfc(str(path)))
        return any(target.is_relative_to(skip) for skip in self.paths)
