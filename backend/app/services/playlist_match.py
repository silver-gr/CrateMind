"""Match M3U paths against the catalog, without opening media or fetching URLs."""
from __future__ import annotations

import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass
from pathlib import PurePosixPath, PureWindowsPath
from urllib.parse import unquote, urlsplit

from sqlmodel import Session, select

from ..models import Track
from .library_paths import load_path_mappings

MAX_ENTRIES = 10_000
MAX_TEXT_BYTES = 8 * 1024 * 1024


@dataclass(frozen=True)
class Entry:
    line: int
    path: str
    track_id: int | None
    status: str


@dataclass(frozen=True)
class _Path:
    flavor: str
    value: str

    @property
    def key(self) -> tuple[str, str]:
        return self.flavor, self.value.casefold() if self.flavor == "windows" else self.value


def _file_path(value: str) -> str | None:
    """Decode file URLs only. A host denotes a UNC share, never a request."""
    try:
        url = urlsplit(value)
        if url.scheme.lower() != "file" or url.query or url.fragment:
            return None
        if re.search(r"%(?![0-9a-fA-F]{2})", value):
            return None
        path = unquote(url.path, errors="strict")
        host = unquote(url.netloc, errors="strict")
        if host and host.lower() != "localhost":
            if any(char in host for char in "/\\:@") or not path.startswith("/"):
                return None
            return "//" + host + path
        if re.match(r"^/[a-zA-Z]:/", path):
            path = path[1:]
        return path if path.startswith("/") or re.match(r"^[a-zA-Z]:/", path) else None
    except (ValueError, UnicodeError):
        return None


def _parse(value: str) -> _Path | None:
    if len(value) > 32768:
        return None
    if value.lower().startswith("file:"):
        value = _file_path(value)
        if value is None:
            return None
    elif re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", value) and not re.match(r"^[a-zA-Z]:[\\/]", value):
        return None
    if any(ord(char) < 32 or ord(char) == 127 for char in value):
        return None
    value = unicodedata.normalize("NFC", value)
    windows = bool(re.match(r"^[a-zA-Z]:[\\/]", value) or value.startswith(("\\\\", "//")))
    if windows:
        path = PureWindowsPath(value)
        if not path.is_absolute() or ".." in path.parts:
            return None
        return _Path("windows", path.as_posix())
    if value.startswith("\\"):
        return None  # A Windows root without its drive is not an absolute identity.
    path = PurePosixPath(value.replace("\\", "/"))
    parts = list(path.parts)
    if path.is_absolute():
        return None if ".." in parts else _Path("posix", str(path))
    # The upload has no parent directory. Only a remaining folder/name suffix
    # can identify a leading ../ reference; internal traversal cannot.
    first = next((i for i, part in enumerate(parts) if part != ".."), len(parts))
    parts = parts[first:]
    if not parts or ".." in parts or (first and len(parts) < 2):
        return None
    return _Path("relative", "/".join(parts))


def _catalog_paths(value: str, mappings) -> set[_Path]:
    path = _parse(value)
    if path is None or path.flavor == "relative":
        return set()
    paths = {path}
    for mapping in mappings:
        if not mapping.enabled or not mapping.local_prefix:
            continue
        prefix = _parse(mapping.logical_prefix)
        if prefix is None or prefix.flavor != path.flavor:
            continue
        key, root = path.key[1], prefix.key[1].rstrip("/")
        if not key.startswith(root + "/"):
            continue
        # Preserve the catalog's case when constructing a POSIX local alias.
        remainder = path.value.split("/")[len(prefix.value.rstrip("/").split("/")):]
        local = _parse(mapping.local_prefix.rstrip("/\\") + "/" + "/".join(remainder))
        if local is not None:
            paths.add(local)
    return paths


def match_playlist(session: Session, text: str) -> list[Entry]:
    """Keep playlist order and repeated entries; uncertainty never chooses a track."""
    try:
        size = len(text.encode("utf-8"))
    except (AttributeError, UnicodeError) as error:
        raise ValueError("Η λίστα πρέπει να είναι κείμενο UTF-8.") from error
    if size > MAX_TEXT_BYTES:
        raise ValueError("Η λίστα είναι πολύ μεγάλη (όριο 8 MiB).")
    if any(ord(char) < 32 and char not in "\r\n\t" or ord(char) == 127 for char in text):
        raise ValueError("Το αρχείο περιέχει δυαδικά δεδομένα και δεν είναι λίστα M3U.")
    lines = []
    for number, line in enumerate(text.removeprefix("\ufeff").splitlines(), 1):
        value = line.strip()
        if value.upper().startswith("#EXT-X-"):
            raise ValueError("Οι λίστες ροής HLS δεν υποστηρίζονται. Επίλεξε λίστα M3U μουσικής.")
        if not value or value.startswith("#"):
            continue
        lines.append((number, value, _parse(value)))
        if len(lines) > MAX_ENTRIES:
            raise ValueError("Η λίστα ξεπερνά το όριο των 10.000 κομματιών.")
    if not lines:
        raise ValueError("Η λίστα δεν περιέχει διαδρομές κομματιών.")

    lengths = sorted({len(path.value.split("/")) for _, _, path in lines
               if path is not None and path.flavor == "relative"})
    exact = defaultdict(set)
    suffixes = defaultdict(set)
    mappings = load_path_mappings()
    # Selecting columns avoids loading entire Track objects or touching media.
    # Do not flush unrelated pending edits merely to preview a playlist.
    with session.no_autoflush:
        rows = session.exec(select(Track.id, Track.absolute_path, Track.missing)).all()
    missing_ids = set()
    for track_id, absolute_path, missing in rows:
        if missing:
            missing_ids.add(track_id)
        for path in _catalog_paths(absolute_path, mappings):
            exact[path.key].add(track_id)
            parts = path.key[1].split("/")
            for length in lengths:
                if length >= len(parts):
                    break
                suffixes[(path.flavor, "/".join(parts[-length:]))].add(track_id)

    entries = []
    for number, value, path in lines:
        if path is None:
            entries.append(Entry(number, value, None, "unsupported"))
            continue
        if path.flavor == "relative":
            candidates = (suffixes[("posix", path.value)]
                          | suffixes[("windows", path.value.casefold())])
            status = "relative"
        else:
            candidates = exact[path.key]
            status = "exact"
        track_id = next(iter(candidates)) if len(candidates) == 1 else None
        if len(candidates) > 1:
            status = "ambiguous"
        elif track_id is None or track_id in missing_ids:
            track_id, status = None, "missing"
        entries.append(Entry(number, value, track_id, status))
    return entries
