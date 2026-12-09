"""«Now playing» for streams (OBS): two small files in the export folder that name the track heard on the master.

Settings › «Σύστημα» › «Now playing για streams» is a switch of the page (`Prefs.nowPlaying`, off by default); while it
is on, the page (`lib/useNowPlaying.ts`) follows the deck that is heard and calls `POST /api/now-playing` once the
track heard on the master changes. This module writes, into the export folder (`export_folder.for_writing`, so never a
music folder):

- `now-playing.txt`: one line, «Artist - Title», with the names the lists show (`canonical_library.overlay`, so
  «Καθαρά ονόματα» is followed when it is on), and the title alone when there is no artist;
- `now-playing.json`: artist, title, BPM, key (a Camelot code), deck and started_at.

Each file is written whole into a hidden temporary file beside it and renamed over the old one, so a reader (OBS polls
the file) never sees half a line. Writes are at most one a second (`MIN_GAP_S`); a write asked for sooner is refused
and the page sends it again on its next tick. Nothing here reads audio, opens a network connection or deletes a file.
"""
from __future__ import annotations

import json
import os
import tempfile
import threading
import time
from datetime import UTC, datetime
from pathlib import Path

from sqlmodel import Session

from ..models import Track
from . import export_folder

TXT_FILE = "now-playing.txt"
JSON_FILE = "now-playing.json"
MIN_GAP_S = 1.0
# Windows refuses to rename over a file another program holds open without delete sharing (OBS reading the line, an
# antivirus or the indexer looking at the new file) with PermissionError; such a hold lasts milliseconds, so the rename
# is tried again this many times, `REPLACE_WAIT_S` apart (about 100 ms in all), before the write fails.
REPLACE_TRIES = 6
REPLACE_WAIT_S = 0.02

_lock = threading.Lock()
_last_write: float | None = None


def files(settings=None) -> dict:
    """What Settings shows: the export folder in use and the two files' paths there (nothing is created)."""
    folder = export_folder.current(settings)
    return {"folder": str(folder), "txt": str(folder / TXT_FILE), "json": str(folder / JSON_FILE)}


def line(artist: str | None, title: str | None) -> str:
    """«Artist - Title» on one line (a line break or tab inside a tag becomes a space); one of the two alone when the
    other is empty."""
    artist, title = " ".join((artist or "").split()), " ".join((title or "").split())
    if artist and title:
        return f"{artist} - {title}"
    return title or artist


def describe(session: Session, track: Track, deck: str, started_at: datetime) -> dict:
    """The JSON file's content for `track`: the shown names, the shown BPM and key, the deck and the start."""
    from .canonical_library import overlay
    from .musical_key import to_camelot
    from .recommender import shown_key
    from .tempo import effective_bpm

    row = overlay([track.model_dump(mode="json")], session)[0]
    artist = (row.get("artist") or "").strip() or None
    title = (row.get("title") or "").strip() or Path(track.file_name or "").stem or None
    bpm = effective_bpm(track)
    key = shown_key(track).key
    start = started_at if started_at.tzinfo else started_at.replace(tzinfo=UTC)
    return {
        "artist": artist,
        "title": title,
        "bpm": round(bpm, 1) if bpm else None,
        "key": (to_camelot(key) or key) if key else None,
        "deck": deck,
        "started_at": start.astimezone(UTC).isoformat().replace("+00:00", "Z"),
    }


def _atomic(path: Path, text: str) -> None:
    """`text` into a hidden temporary file in `path`'s folder, then renamed over `path` in one step."""
    fd, temporary = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(temporary, 0o644)
        _replace(temporary, path)
    except BaseException:
        try:
            os.unlink(temporary)
        except OSError:
            pass
        raise


def _replace(source: str, path: Path, *, sleep=time.sleep) -> None:
    """`os.replace`, tried again on PermissionError (a reader holding `path` open on Windows); any other error at once."""
    for attempt in range(REPLACE_TRIES):
        try:
            os.replace(source, path)
            return
        except PermissionError:
            if attempt == REPLACE_TRIES - 1:
                raise
            sleep(REPLACE_WAIT_S)


def write(folder: Path, payload: dict, *, clock=time.monotonic) -> bool:
    """Writes both files into `folder`; False (nothing written) within `MIN_GAP_S` of the last write."""
    global _last_write
    with _lock:
        now = clock()
        if _last_write is not None and 0 <= now - _last_write < MIN_GAP_S:
            return False
        _atomic(folder / JSON_FILE, json.dumps(payload, ensure_ascii=False, indent=2) + "\n")
        _atomic(folder / TXT_FILE, line(payload.get("artist"), payload.get("title")))
        _last_write = now
        return True


def reset_rate_limit() -> None:
    """Tests only: forget the last write's time."""
    global _last_write
    with _lock:
        _last_write = None


def destination(settings=None) -> Path:
    """The folder to write into now (`export_folder.for_writing`: outside every music folder; a chosen folder that is
    away raises `ExportFolderError`)."""
    return export_folder.for_writing(settings)
