"""Read-only import of djay Pro's keys, tempos and beatgrids into CrateMind's own table.

The key and the tempo come from djay's database. The beat positions come from the per-track files djay 5
wrote: djay 6 encrypts its own (never decrypted here), so a track without a djay 5 file gets a row with
its key and tempo and no grid.

Data safety: djay's files are never written, moved or locked. The YapDatabase
(`MediaLibrary.db`) is only ever read from a private copy (db + `-wal`, never
`-shm`); the live file is never opened because even a read-only WAL reader
writes read-marks into djay's `-shm`. The per-track `.djayMetadata` plists are
read in place with a plain `open(path, "rb")`.
"""
from __future__ import annotations

import json
import logging
import math
import os
import plistlib
import shutil
import sqlite3
import struct
import sys
import tempfile
import time
import unicodedata
import zlib
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
from sqlmodel import Session, select

from ..models import Track, TrackBeatgrid

logger = logging.getLogger(__name__)

SOURCE = "djay"
DEFAULT_LIBRARY = Path("~/Music/djay/djay Media Library.djayMediaLibrary/MediaLibrary.db")
DEFAULT_METADATA = Path("~/Library/Group Containers/VJXTL73S8G.com.algoriddim.userdata"
                        "/Library/Application Support/Algoriddim/Metadata")
SUPPORTED_VERSION = 8
SUPPORTED_TIME_SIGNATURE = 4
# Median |beat - grid| for a djay-straight grid. The median, not p95: on real tracks ~18% of beats wander in
# breakdowns without a kick while the typical beat sits ~3 ms off, and djay itself draws those grids straight.
RESIDUAL_GATE_MS = 10.0
MANUAL_BPM_TOLERANCE = 0.002
DURATION_TOLERANCE_S = 1.0
COPY_ATTEMPTS = 3
_RETRY_PAUSE_S = 0.5
SAMPLE_LIMIT = 10

BUSY_MESSAGE = "Το djay γράφει τη συλλογή — κλείσε το djay και ξαναδοκίμασε"


class DjayImportError(Exception):
    """Fatal for the whole import; the message is user-facing Greek."""


class TransientSourceError(Exception):
    """A per-track read problem; the stored grid (if any) is kept."""

    def __init__(self, reason: str, *, denied: bool = False):
        super().__init__(reason)
        self.reason, self.denied = reason, denied


class UnsupportedAnalysis(Exception):
    """djay's analysis exists but is not one this importer understands."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


# ---- sources ---------------------------------------------------------------

def responsible_app() -> str:
    """The app macOS attributes file-access prompts to."""
    from ..runtime_profile import RuntimeProfile, get_runtime_profile

    if get_runtime_profile() is RuntimeProfile.DESKTOP_CORE:
        return "CrateMind"  # productName in native/src-tauri/tauri.preview.conf.json
    term = os.environ.get("TERM_PROGRAM", "")
    return {"Apple_Terminal": "Terminal", "iTerm.app": "iTerm"}.get(term, term or "την εφαρμογή τερματικού")


def denied_message() -> str:
    return (f"Το macOS δεν επιτρέπει στο «{responsible_app()}» να διαβάσει τα αρχεία του djay. "
            "Επίτρεψε την πρόσβαση στις Ρυθμίσεις συστήματος ▸ Απόρρητο και ασφάλεια και ξαναδοκίμασε.")


def resolve_sources(settings) -> tuple[Path, Path]:
    """(library db, metadata root). Desktop reads `desktop-config.json` because
    the supervisor strips CRATEMIND_* env vars; web uses the Settings env."""
    library, metadata = settings.djay_library, settings.djay_metadata
    from ..runtime_profile import RuntimeProfile, get_runtime_profile

    if get_runtime_profile() is RuntimeProfile.DESKTOP_CORE and settings.dataset_root:
        config = Path(settings.dataset_root) / "desktop-config.json"
        try:
            if config.is_file() and config.stat().st_size <= 512 * 1024:
                value = json.loads(config.read_text(encoding="utf-8"))
                if isinstance(value, dict):
                    if isinstance(value.get("djay_library"), str) and value["djay_library"]:
                        library = value["djay_library"]
                    if isinstance(value.get("djay_metadata"), str) and value["djay_metadata"]:
                        metadata = value["djay_metadata"]
        except (OSError, ValueError):
            pass
    return (Path(library or DEFAULT_LIBRARY).expanduser(),
            Path(metadata or DEFAULT_METADATA).expanduser())


def mac_only(library: Path, metadata: Path, platform: str = sys.platform) -> bool:
    """True where there is nothing to import from: the default places are a Mac's, so on another system, with no
    folder set by hand, the Settings card says so instead of showing two Mac paths and an import that finds nothing."""
    return platform != "darwin" and (library, metadata) == (DEFAULT_LIBRARY.expanduser(), DEFAULT_METADATA.expanduser())


# ---- private copy of the library database ----------------------------------

def _signature(path: Path):
    try:
        status = path.stat()
    except FileNotFoundError:
        return None
    return status.st_ino, status.st_size, status.st_mtime_ns


def copy_library(library: Path, workdir: Path) -> Path:
    """Copy db + `-wal` into `workdir`, retrying while the source changes.

    The source is only stat()ed and byte-copied here, never opened by SQLite.
    A WAL that appears, disappears, is truncated or is rewritten counts as a
    change. After the last failed attempt nothing has been imported yet.
    """
    wal = Path(str(library) + "-wal")
    target = workdir / "MediaLibrary.db"
    for attempt in range(COPY_ATTEMPTS):
        try:
            before = (_signature(library), _signature(wal))
            if before[0] is None:
                raise DjayImportError(f"Δεν βρέθηκε η βιβλιοθήκη του djay: {library}")
            shutil.copyfile(library, target)
            if before[1] is not None:
                shutil.copyfile(wal, workdir / "MediaLibrary.db-wal")
            else:
                (workdir / "MediaLibrary.db-wal").unlink(missing_ok=True)
            after = (_signature(library), _signature(wal))
        except PermissionError as error:
            raise DjayImportError(denied_message()) from error
        except FileNotFoundError:
            after = None  # the file vanished mid-copy: treat as a change
        if after == before:
            return target
        if attempt + 1 < COPY_ATTEMPTS:
            time.sleep(_RETRY_PAUSE_S)
    raise DjayImportError(BUSY_MESSAGE)


# ---- parsers -----------------------------------------------------------------

def tsaf_field(blob: bytes, name: str) -> float | None:
    """A float32 field of a TSAF blob. Scalars are stored VALUE-then-NAME: `<f32 LE> 08 <name> 00`.
    The bytes before the value vary in djay's real blobs (often `13 00 00 00`, but not always), so only
    the value is read. A null field has `2e` right before the name."""
    token = b"\x08" + name.encode("ascii") + b"\x00"
    index = blob.find(token)
    if index < 4 or blob[index - 1] == 0x2E:
        return None
    value = struct.unpack("<f", blob[index - 4:index])[0]
    return value if math.isfinite(value) else None


def _tsaf_is_set(blob: bytes, name: str) -> bool:
    """True when a (non-float or float) field is present, non-null and non-zero."""
    index = blob.find(b"\x08" + name.encode("ascii") + b"\x00")
    if index < 5 or blob[index - 1] == 0x2E:
        return False
    return any(blob[index - 4:index])


_OTHER_EDIT_FIELDS = ("nrOfBeatShift", "fractionalBeatShift", "downbeatMarkers",
                      "firstGridSegmentTempoExponent", "lastGridSegmentTempoExponent")


def tsaf_beatgrid_edits(blob: bytes) -> tuple[float | None, bool]:
    """(firstDownbeatPosition or None, any other grid edit present)."""
    if b"ADCBeatGridEdits" not in blob:
        return None, False
    position = tsaf_field(blob, "firstDownbeatPosition")  # None for a null field; 0.0 is a real edit
    return position, any(_tsaf_is_set(blob, name) for name in _OTHER_EDIT_FIELDS)


def bookmark_path(blob: bytes) -> str | None:
    """Absolute path from a macOS bookmark ('book'). Its path components start at the filesystem
    root (an external file is `Volumes/<disk>/...`), so they are joined under `/`, not under the volume path."""
    start = blob.find(b"book")
    while start >= 0:  # "book" can occur earlier, e.g. inside a file name like "Notebook.mp3"
        path = _bookmark_at(blob, start)
        if path is not None:
            return path
        start = blob.find(b"book", start + 1)
    return None


def _bookmark_at(blob: bytes, start: int) -> str | None:
    try:
        magic, size, _version, header = struct.unpack("<4sIII", blob[start:start + 16])
        body = blob[start:start + size][header:]
        toc = struct.unpack("<I", body[:4])[0]
        count = struct.unpack("<I", body[toc + 16:toc + 20])[0]
        entries = {}
        for i in range(count):
            key, offset, _ = struct.unpack("<III", body[toc + 20 + 12 * i:toc + 32 + 12 * i])
            entries[key] = offset

        def item(offset: int):
            length, kind = struct.unpack("<II", body[offset:offset + 8])
            return kind, body[offset + 8:offset + 8 + length]

        def string(offset: int) -> str:
            kind, payload = item(offset)
            if kind != 0x101:
                raise ValueError("not a string")
            return payload.decode("utf-8")

        kind, payload = item(entries[0x1004])
        if kind != 0x601:
            return None
        parts = [string(struct.unpack("<I", payload[i:i + 4])[0]) for i in range(0, len(payload), 4)]
    except (struct.error, KeyError, ValueError, UnicodeDecodeError, IndexError):
        return None
    if not parts:
        return None
    return str(Path("/", *parts))


@dataclass
class Analysis:
    beats: np.ndarray
    first_down: int
    straight_grid: bool
    straight_bpm: float
    bpm: float
    confidence: float | None
    version: int


def read_analysis(path: Path) -> Analysis:
    """Read one `.djayMetadata` in place. Raises TransientSourceError for a
    read problem and UnsupportedAnalysis for a format we do not understand."""
    try:
        with open(path, "rb") as handle:
            plist = plistlib.load(handle)
    except PermissionError as error:
        raise TransientSourceError("denied", denied=True) from error
    except FileNotFoundError as error:
        raise TransientSourceError("missing") from error
    except (OSError, ValueError, plistlib.InvalidFileException) as error:
        raise TransientSourceError("unreadable") from error
    except Exception as error:  # expat / OverflowError from a half-written file
        raise TransientSourceError("unreadable") from error
    info = plist.get("deepBeatTrackerInfo") if isinstance(plist, dict) else None
    if not isinstance(info, dict):
        raise UnsupportedAnalysis("no_beat_info")
    if info.get("version") != SUPPORTED_VERSION:
        raise UnsupportedAnalysis("version")
    if info.get("timeSignatureIndex") != SUPPORTED_TIME_SIGNATURE:
        raise UnsupportedAnalysis("time_signature")
    try:
        raw = zlib.decompress(info["compressedBeats"])
        beats = np.frombuffer(raw[:len(raw) // 4 * 4], dtype=">f4").astype(np.float64)
        first_down = int(info["firstDownBeatIndex"])
        straight_bpm = float(info.get("straightBPM") or info.get("bpm") or 0.0)
        bpm = float(info.get("bpm") or straight_bpm)
        confidence = info.get("bpmConfidence")
        confidence = float(confidence) if isinstance(confidence, (int, float)) else None
    except (KeyError, TypeError, ValueError, zlib.error) as error:
        raise UnsupportedAnalysis("beats") from error
    if (len(beats) < 8 or not np.all(np.isfinite(beats)) or np.any(np.diff(beats) <= 0)
            or not 0 <= first_down < len(beats) or not straight_bpm > 0):
        raise UnsupportedAnalysis("beats")
    return Analysis(beats, first_down, bool(info.get("straightGrid")), straight_bpm,
                    bpm, confidence, SUPPORTED_VERSION)


# ---- grid model ----------------------------------------------------------------

@dataclass
class GridFit:
    straight: bool
    bpm: float | None
    anchor_s: float | None
    first_downbeat_index: int | None
    beats: np.ndarray | None
    residual_ms: float | None
    edited: bool = False


def _manual_factor(native_bpm: float, manual_bpm: float) -> float | None:
    for factor in (1.0, 2.0, 0.5):
        if abs(manual_bpm - native_bpm * factor) <= native_bpm * factor * MANUAL_BPM_TOLERANCE:
            return factor
    return None


def _beat_list(analysis: Analysis, factor: float | None, first_downbeat: float | None) -> GridFit:
    """djay's raw beats as they are, or with one more between every two when djay counts twice as fast now. For any
    other factor there are no positions to give (`edited`): half of a list could start on either beat."""
    beats, index = analysis.beats, analysis.first_down
    if factor == 2.0:
        beats, index = np.interp(np.arange(2 * len(beats) - 1) / 2, np.arange(len(beats)), beats), index * 2
    elif factor != 1.0:
        return GridFit(False, None, None, index, None, None, edited=True)
    bpm = analysis.bpm * factor
    if first_downbeat is not None:
        nearest = int(np.argmin(np.abs(beats - first_downbeat)))
        if abs(beats[nearest] - first_downbeat) <= 30.0 / max(bpm, 1.0):
            index = nearest
    return GridFit(False, bpm, float(beats[index]), index, beats, None)


def fit_grid(analysis: Analysis, manual_bpm: float | None, first_downbeat: float | None,
             other_edits: bool) -> GridFit:
    """Fit at the native tempo first; apply x2/x1/2 afterwards. `manual_bpm` is the tempo the positions are moved to
    (`DjayItem.tempo`, or None for the file's own): any other factor means the file's beats do not fit it (`edited`,
    no positions). `_song_row` keeps that answer for a tempo set by hand and takes the file's own grid for one djay
    measured itself."""
    beats = analysis.beats
    if other_edits:
        return GridFit(False, None, None, analysis.first_down, None, None, edited=True)

    def factor(native_bpm: float) -> float | None:
        return _manual_factor(native_bpm, manual_bpm) if manual_bpm is not None and manual_bpm > 0 else 1.0

    if not analysis.straight_grid:  # djay's own flag wins: dynamic grids keep their raw beats
        return _beat_list(analysis, factor(analysis.bpm), first_downbeat)
    period = 60.0 / analysis.straight_bpm
    t0 = beats[analysis.first_down]
    numbers = np.round((beats - t0) / period)
    anchor = float(np.median(beats - numbers * period))
    residual = np.abs(beats - (anchor + numbers * period))
    typical_ms = float(np.median(residual) * 1000.0)
    if first_downbeat is not None:
        anchor = first_downbeat
    if typical_ms > RESIDUAL_GATE_MS:
        fit = _beat_list(analysis, factor(analysis.bpm), first_downbeat)
        fit.residual_ms = typical_ms
        if not fit.edited:
            fit.anchor_s = anchor
        return fit
    steady = factor(analysis.straight_bpm)
    if steady is None:
        return GridFit(False, None, None, analysis.first_down, None, typical_ms, edited=True)
    # keeps the downbeat timestamp (anchor)
    return GridFit(True, analysis.straight_bpm * steady, anchor, analysis.first_down, None, typical_ms)


# ---- library database ----------------------------------------------------------

@dataclass
class DjayItem:
    uuid: str
    file_name: str
    duration: float | None
    path: str | None
    bpm: float | None = None
    manual_bpm: float | None = None
    key_index: int | None = None
    first_downbeat: float | None = None
    other_edits: bool = False
    in_library: bool = False  # still a song in djay's library; its database also keeps those that left
    earlier: tuple[str, ...] = ()  # leftover ids of the same track (a renamed song gets a new id): set by match_items

    @property
    def tempo(self) -> float | None:
        """The tempo djay has for the song now: the one set by hand, else its latest measurement."""
        return next((value for value in (self.manual_bpm, self.bpm) if value is not None and value > 0), None)


def _location_duration(blob: bytes) -> float | None:
    value = tsaf_field(blob, "duration")
    return value if value is not None and value > 0 else None


def read_library(copy: Path) -> dict[str, DjayItem]:
    """Open the PRIVATE copy normally (replaying its WAL) and read the indexes."""
    try:
        connection = sqlite3.connect(str(copy))
    except sqlite3.Error as error:
        raise DjayImportError("Η βιβλιοθήκη του djay δεν διαβάζεται.") from error
    try:
        if connection.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            raise DjayImportError(BUSY_MESSAGE)
        items: dict[str, DjayItem] = {}
        for key, name, blob in connection.execute(
            "SELECT d.key, l.fileName, d.data FROM secondaryIndex_mediaItemLocationIndex l "
            "JOIN database2 d ON d.rowid = l.rowid WHERE d.collection = 'localMediaItemLocations'"
        ):
            blob = blob or b""
            items[key] = DjayItem(key, name or "", _location_duration(blob), bookmark_path(blob))
        for key, bpm, manual, key_index in connection.execute(
            "SELECT d.key, a.bpm, a.manualBPM, a.keySignatureIndex "
            "FROM secondaryIndex_mediaItemAnalyzedDataIndex a "
            "JOIN database2 d ON d.rowid = a.rowid WHERE d.collection = 'mediaItemAnalyzedData'"
        ):
            if key in items:
                items[key].bpm, items[key].manual_bpm, items[key].key_index = bpm, manual, key_index
        for key, blob in connection.execute(
            "SELECT key, data FROM database2 WHERE collection = 'mediaItemUserData' "
            "AND instr(data, ?) > 0", (b"ADCBeatGridEdits",)
        ):
            if key in items:
                items[key].first_downbeat, items[key].other_edits = tsaf_beatgrid_edits(blob)
        for (key,) in connection.execute("SELECT key FROM database2 WHERE collection = 'mediaItems'"):
            if key in items:
                items[key].in_library = True
        return items
    except sqlite3.Error as error:
        raise DjayImportError("Η βιβλιοθήκη του djay έχει μη αναγνωρίσιμη μορφή.") from error
    finally:
        connection.close()


def index_metadata(root: Path) -> dict[str, Path]:
    """uuid -> `.djayMetadata` path. The shard rule is not relied upon. Empty without the folder: a Mac that
    only ever had djay 6 has no such files, and the keys and tempos are in the database."""
    found: dict[str, Path] = {}
    try:
        with os.scandir(root) as shards:
            for shard in shards:
                if not shard.is_dir():
                    continue
                with os.scandir(shard.path) as files:
                    for entry in files:
                        if entry.name.endswith(".djayMetadata"):
                            found[entry.name[:-len(".djayMetadata")]] = Path(entry.path)
    except PermissionError as error:
        raise DjayImportError(denied_message()) from error
    except FileNotFoundError:
        pass
    return found


# ---- matching --------------------------------------------------------------------

def _norm_name(name: str) -> str:
    return unicodedata.normalize("NFC", name).casefold()


def _tail(path: str) -> tuple[str, ...]:
    """Artist folder, album folder and file name: what stays the same when the music folder moves."""
    return tuple(_norm_name(part) for part in path.split("/")[-3:])


def match_items(items: dict[str, DjayItem], tracks: list[tuple]) -> tuple[dict[str, int], dict[str, str]]:
    """(uuid -> track id, uuid -> skip reason). `tracks` rows are
    (id, absolute_path, file_name, duration). One uuid maps to at most one track
    and one track to at most one uuid. A uuid is matched by its file's path, else by the path's last three
    parts and the duration (djay keeps the old path of a music folder that moved), else by name and duration.
    Of several uuids for one track, one found by its place goes before one found by name, then a song of
    djay's library before a leftover of its database (kept in `earlier`); equals are all skipped."""
    from .library_paths import logical_source_path

    by_path: dict[str, int] = {}
    by_tail: dict[tuple[str, ...], list[tuple[int, float | None]]] = defaultdict(list)
    by_name: dict[str, list[tuple[int, float | None]]] = defaultdict(list)
    for track_id, path, name, duration in tracks:
        if path:
            by_path[unicodedata.normalize("NFC", path)] = track_id
            by_tail[_tail(path)].append((track_id, duration))
        by_name[_norm_name(name or "")].append((track_id, duration))

    def same_length(options: list[tuple[int, float | None]], item: DjayItem) -> set[int]:
        return {track_id for track_id, duration in options if duration is not None and item.duration is not None
                and abs(duration - item.duration) <= DURATION_TOLERANCE_S}

    candidate: dict[str, tuple[int, bool]] = {}  # uuid -> (track id, found by its name only)
    reasons: dict[str, str] = {}
    for uuid, item in items.items():
        track_id = None
        if item.path:
            try:
                track_id = by_path.get(unicodedata.normalize("NFC", logical_source_path(item.path)))
            except Exception:  # unmapped / invalid: fall through to the other rules
                pass
            if track_id is None:
                same_place = same_length(by_tail.get(_tail(item.path), []), item)
                track_id = next(iter(same_place)) if len(same_place) == 1 else None
        if track_id is not None:
            candidate[uuid] = track_id, False
            continue
        options = same_length(by_name.get(_norm_name(item.file_name), []), item)
        if len(options) == 1:
            candidate[uuid] = next(iter(options)), True
        else:
            reasons[uuid] = "ambiguous" if options else "unmatched"
    owners: dict[int, list[str]] = defaultdict(list)
    for uuid, (track_id, _by_name) in candidate.items():
        owners[track_id].append(uuid)
    matched: dict[str, int] = {}
    for track_id, uuids in owners.items():
        rank = {uuid: (candidate[uuid][1], not items[uuid].in_library) for uuid in uuids}
        first = [uuid for uuid in uuids if rank[uuid] == min(rank.values())]
        if len(first) == 1:
            matched[first[0]] = track_id
            items[first[0]].earlier = tuple(uuid for uuid in uuids if uuid != first[0])
        for uuid in uuids:
            if uuid not in matched:
                reasons[uuid] = "ambiguous" if len(first) > 1 else "superseded"
    return matched, reasons


# ---- storage ---------------------------------------------------------------------

_CONTENT_FIELDS = ("source_uuid", "bpm", "straight", "anchor_s", "first_downbeat_index", "beats",
                   "residual_ms", "confidence", "edited", "key_index", "source_version")


def _upsert(session: Session, track_id: int, content: dict) -> str:
    """'added' | 'updated' | 'unchanged'. imported_at moves only on a change."""
    for stale in session.exec(select(TrackBeatgrid).where(
            TrackBeatgrid.source == SOURCE, TrackBeatgrid.source_uuid == content["source_uuid"],
            TrackBeatgrid.track_id != track_id)).all():
        session.delete(stale)  # the uuid's match moved to another track
    row = _row(session, track_id)
    if row is None:
        session.add(TrackBeatgrid(track_id=track_id, source=SOURCE, **content))
        return "added"
    if all(getattr(row, field) == content[field] for field in _CONTENT_FIELDS):
        return "unchanged"
    for field in _CONTENT_FIELDS:
        setattr(row, field, content[field])
    row.imported_at = datetime.now(UTC)
    session.add(row)
    return "updated"


def _row(session: Session, track_id: int) -> TrackBeatgrid | None:
    return session.exec(select(TrackBeatgrid).where(
        TrackBeatgrid.track_id == track_id, TrackBeatgrid.source == SOURCE)).first()


def _delete_row(session: Session, track_id: int) -> bool:
    row = _row(session, track_id)
    if row is not None:
        session.delete(row)
    return row is not None


def _without_grid(item: DjayItem) -> dict | None:
    """The row of a song whose beat positions cannot be read: its key and tempo alone. No deck uses it as a grid
    (served_grid.choose). None when djay has neither."""
    if item.key_index is None and item.tempo is None:
        return None
    return {**dict.fromkeys(_CONTENT_FIELDS), "source_uuid": item.uuid, "bpm": item.tempo, "straight": False,
            "edited": False, "key_index": item.key_index}


_KEY_PITCHES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")


def djay_key(index: int | None) -> str | None:
    """djay's key index as a key name ("A minor"). 2i is the major key on pitch i (0 = C major), 2i + 1
    its relative minor (1 = A minor, 3 = A# minor). Mapping measured on 2026-11-18 against Traktor's and
    Serato's keys for the same 3,551 tracks."""
    if index is None or not 0 <= index < 24:
        return None
    minor = index % 2 == 1
    return f"{_KEY_PITCHES[(index // 2 + (9 if minor else 0)) % 12]} {'minor' if minor else 'major'}"


_KEY_OF_ROW = ("(SELECT CASE g.key_index " + " ".join(f"WHEN {i} THEN '{djay_key(i)}'" for i in range(24))
               + f" END FROM track_beatgrids g WHERE g.track_id = tracks.id AND g.source = '{SOURCE}')")
_SYNC_KEYS_SQL = f"UPDATE tracks SET key_djay = {_KEY_OF_ROW} WHERE key_djay IS NOT {_KEY_OF_ROW}"


def sync_djay_keys(connection) -> None:
    """Make every track's `key_djay` match its djay row (None without one). Touches only rows that
    differ, so it is free when nothing changed. `connection` has `exec_driver_sql` (a session's
    connection after a flush, or the startup connection)."""
    connection.exec_driver_sql(_SYNC_KEYS_SQL)


def remove_djay_beatgrids(session: Session) -> int:
    rows = session.exec(select(TrackBeatgrid).where(TrackBeatgrid.source == SOURCE)).all()
    for row in rows:
        session.delete(row)
    session.flush()
    sync_djay_keys(session.connection())
    session.commit()
    return len(rows)


# ---- the import ----------------------------------------------------------------------

def _song_row(item: DjayItem, files: dict[str, Path], kept: TrackBeatgrid | None) -> tuple[dict | None, str, str]:
    """What the import stores for one matched song: (its row or None, the report's counter or "", the reason).
    `kept` is the row the track has from an earlier import."""
    try:
        path = next((files[key] for key in (item.uuid, *item.earlier) if key in files), None)
        if path is None:
            raise TransientSourceError("missing")
        analysis = read_analysis(path)
    except TransientSourceError as error:
        gone = error.reason == "missing"
        if kept is not None and kept.anchor_s is not None:  # an imported grid outlives a file that is gone
            content = {field: getattr(kept, field) for field in _CONTENT_FIELDS}
            if item.key_index is not None:
                content["key_index"] = item.key_index
            return content, "denied" if error.denied else "transient", "kept" if gone else error.reason
        content = _without_grid(item)
        if content is None:
            return None, "denied" if error.denied else "transient", "not_analyzed" if gone else error.reason
        return content, "denied" if error.denied else "key_only", error.reason
    except UnsupportedAnalysis as error:
        return _without_grid(item), "unknown_version", error.reason
    fit = fit_grid(analysis, item.tempo, item.first_downbeat, item.other_edits)
    if fit.edited and not (item.manual_bpm or item.other_edits):
        # djay itself has measured another tempo since, one the file's beats cannot be moved to. The file's own grid
        # stays as it is: such a track is mostly a mix or a promo with several tempos, which its beat list follows.
        fit = fit_grid(analysis, None, item.first_downbeat, False)
    content = {
        "source_uuid": item.uuid, "bpm": fit.bpm, "straight": fit.straight, "anchor_s": fit.anchor_s,
        "first_downbeat_index": fit.first_downbeat_index,
        "beats": fit.beats.astype("<f4").tobytes() if fit.beats is not None else None,
        "residual_ms": fit.residual_ms, "confidence": analysis.confidence, "edited": fit.edited,
        "key_index": item.key_index, "source_version": analysis.version,
    }
    if fit.edited:
        return content, "edited", ""
    if not fit.straight:
        return content, "non_straight", "residual" if analysis.straight_grid else "dynamic"
    return content, "", ""


# `key_only`: matched songs that brought a key and a tempo but no beat positions. `superseded`: leftovers of djay's
# database whose track another song already has.
_COUNTERS = ("matched", "ambiguous", "unmatched", "superseded", "key_only", "edited", "non_straight",
             "unknown_version", "denied", "transient", "added", "updated", "unchanged", "removed")


def run_import(session: Session, job=None, *, settings=None, library: Path | None = None,
               metadata: Path | None = None) -> dict:
    """Read, match, upsert; returns the report. Aborts before any upsert when
    the source library cannot be copied consistently."""
    from ..config import get_settings

    settings = settings or get_settings()
    default_library, default_metadata = resolve_sources(settings)
    library, metadata = library or default_library, metadata or default_metadata
    report: dict = {"library": str(library), "metadata": str(metadata), "items": 0,
                    **{name: 0 for name in _COUNTERS}, "samples": defaultdict(list)}

    def note(kind: str, item: DjayItem, reason: str = "") -> None:
        if len(report["samples"][kind]) < SAMPLE_LIMIT:
            report["samples"][kind].append(
                {"uuid": item.uuid, "file_name": item.file_name, "reason": reason})

    with tempfile.TemporaryDirectory(prefix="cratemind-djay-") as directory:
        copy = copy_library(library, Path(directory))
        items = read_library(copy)
    files = index_metadata(metadata)
    tracks = list(session.exec(select(Track.id, Track.absolute_path, Track.file_name, Track.duration)).all())
    matched, reasons = match_items(items, [tuple(row) for row in tracks])
    report["items"] = len(items)
    for uuid, reason in reasons.items():
        report[reason] += 1
        note(reason, items[uuid])
    if job is not None:
        job.total, job.processed = len(matched), 0
        session.add(job)
        session.commit()

    for number, (uuid, track_id) in enumerate(matched.items(), 1):
        item = items[uuid]
        for old in (items[key] for key in item.earlier):  # not analysed again since its name changed
            item.key_index = old.key_index if item.key_index is None else item.key_index
            item.bpm = old.bpm if item.bpm is None else item.bpm
        report["matched"] += 1
        content, counter, reason = _song_row(item, files, _row(session, track_id))
        if counter:
            report[counter] += 1
            note(counter, item, reason)
        if content is None:
            if counter == "unknown_version":
                report["removed"] += _delete_row(session, track_id)  # authoritative
            continue
        report[_upsert(session, track_id, content)] += 1
        if number % 200 == 0:
            session.commit()
            if job is not None:
                job.processed = number
                session.add(job)
                session.commit()
    if job is not None:
        job.processed = len(matched)
        session.add(job)
    session.flush()
    sync_djay_keys(session.connection())
    session.commit()
    report["samples"] = dict(report["samples"])
    return report
