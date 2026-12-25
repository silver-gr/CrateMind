"""YouTube chapters and local MP4 exports of finished recordings."""
from __future__ import annotations

import contextlib
import hashlib
import json
import logging
import math
import os
import re
import stat
import subprocess
import tempfile
import threading
import time
import uuid
import wave
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from fractions import Fraction
from pathlib import Path

from . import recorder, set_video_art
from .recorder import RECORDING_NAME, RecordingError

logger = logging.getLogger(__name__)

SIDECAR_VERSION = 1
VIDEO_W, VIDEO_H = 2560, 1440
FRAMERATE = 30
VIDEO_TIMESCALE = 15360
INTRO_FRAMES = 1800
STILL_FRAMES = 1800  # a piece where nothing moves: one full picture a minute (at 300 they were most of the file)
CORNER_FRAMES = 300  # the still piece under a corner loop, which does move
WAV_AAC_KBPS = 320
MIN_CHAPTER_S = 10  # YouTube: every chapter at least 10 s
MIN_CHAPTERS = 3  # YouTube shows chapters only from three
MAX_IMAGE_BYTES = 25 * 1024 * 1024
STALL_S = 120  # no progress line from ffmpeg this long: the render is given up
STILL_TIMEOUT_S = 10 * 60  # deadline for decoding the recording envelope
KILL_AFTER_S = 5  # an ffmpeg that does not end on SIGTERM this long is killed
FFMPEG_SAID_BYTES = 4000  # of what an ffmpeg that failed said, this much of the end goes to the log
WAV_AUDIO_RATE = 48000  # match the video export audio rate for every transcode
NAME_FALLBACK_SLACK_S = 65  # a WAV's last write less its length must fall inside its name's minute (plus slack)

NOT_FOUND = "Δεν βρέθηκε το αρχείο της εγγραφής."
BAD_NAME = "Μη έγκυρο όνομα εγγραφής."
NO_FFMPEG = "Δεν βρέθηκε το ffmpeg· το βίντεο δεν φτιάχνεται χωρίς αυτό."
NO_H264 = "Το ffmpeg αυτής της εγκατάστασης δεν έχει κωδικοποιητή H.264· το βίντεο δεν φτιάχνεται."
RECORDING = "Γίνεται εγγραφή. Το βίντεο φτιάχνεται όταν τελειώσει."
FINISHING = "Μια εγγραφή κλείνει ακόμα. Δοκίμασε ξανά σε λίγα δευτερόλεπτα."
BUSY = "Φτιάχνεται ήδη ένα βίντεο. Περίμενε να τελειώσει ή σταμάτησέ το."
BAD_IMAGE = "Διάλεξε μια έγκυρη εικόνα PNG ή JPEG έως 25 MB και έως 8192 εικονοστοιχεία ανά πλευρά."
BAD_ANIMATION = "Οι εικόνες της κίνησης ή οι επιλογές της δεν είναι έγκυρες."
BAD_SHIFT = "Η μετατόπιση πρέπει να είναι αριθμός από −3600 έως 3600 δευτερόλεπτα."
BAD_AUDIO = "Δεν βρέθηκε αναγνώσιμη διάρκεια για τον ήχο της εγγραφής."
BAD_PIECES = "Τα κομμάτια του βίντεο δεν ενώθηκαν σωστά. Δοκίμασε ξανά."
ENVELOPE_FAILED = "Δεν μπόρεσε να διαβαστεί η κυματομορφή της εγγραφής."
FAILED = "Το βίντεο δεν φτιάχτηκε· η εγγραφή έμεινε όπως ήταν."
STALLED = "Το ffmpeg σταμάτησε να προχωρά· το βίντεο δεν φτιάχτηκε."
NO_ROOM = ("Δεν υπάρχει αρκετός χώρος στον δίσκο για το βίντεο: χρειάζεται περίπου {need} MB και να μένουν "
           "ελεύθερα 2 GB για τις εγγραφές.")
VIDEO_BYTES_PER_S = 64 * 1024  # a still cover: 47 KB a second in the app's render of a detailed 1440p one
VIDEO_BYTES_FIXED = 64 * 1024**2
_STALE_PART = re.compile(r"\.cratemind-set-video-[0-9a-f]{32}\.part\.mp4")
_BAD_RECORDING_CHAR = re.compile(r"[\\/:\x00-\x1f\x7f-\x9f\ud800-\udfff]")
_MAX_SIDECAR = 8192
_MAX_ENVELOPE = 64 * 1024
_MATCH_PROBES = 24
_ENVELOPE_BUCKETS = 1400
_ENVELOPE_RATE = 11025


def sidecar_path(recording: Path) -> Path:
    """`CrateMind-recording-….json` beside the recording: one per file of a recording (a later part of the same
    recording adds `follows` and `overlap_s`)."""
    return recording.with_name(recording.stem + ".json")


def write_sidecar(recording: Path, started_at: datetime, sample_rate: int, follows: str | None = None,
                  overlap_s: float | None = None) -> None:
    """A new file (exclusive create) beside a recording's file that has just started; a failure only costs exact
    chapter times. A later part names the file it `follows` and the seconds it repeats from it (`overlap_s`, after an
    encoder that stopped); readers read `started_at` only."""
    data = {"version": SIDECAR_VERSION, "started_at": started_at.astimezone(UTC).isoformat(timespec="milliseconds"),
            "sample_rate": sample_rate}
    if follows is not None:
        data["follows"] = follows
    if overlap_s is not None:
        data["overlap_s"] = overlap_s
    try:
        with open(sidecar_path(recording), "x", encoding="utf-8") as handle:
            json.dump(data, handle)
    except OSError:
        pass


_NAME_PARTS = re.compile(r"(CrateMind-recording-([0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{2}-[0-9]{2}))(?:-([0-9]+))?\.", re.ASCII)


def _name_minutes(name: str) -> list[datetime]:
    """The local minute a recording's name carries, as UTC: two candidates in the hour a clock goes back (the same
    local minute happens twice), none for a name whose date does not exist."""
    match = _NAME_PARTS.match(name)
    if not match:
        return []
    out: list[datetime] = []
    try:
        local = datetime.strptime(match.group(2), "%Y-%m-%d_%H-%M")
        for fold in (0, 1):
            moment = local.replace(fold=fold).astimezone().astimezone(UTC)
            if moment not in out:
                out.append(moment)
    except (ValueError, OSError, OverflowError):
        return []
    return out


def _name_order(name: str) -> tuple[str, int, str]:
    """Newest last: the minute, then the take (`-2` after the plain name, `-10` after `-9`)."""
    match = _NAME_PARTS.match(name)
    if not match:
        return (name, 0, name)
    return (match.group(1), int(match.group(3) or 1), name)


def _reparse(info: os.stat_result) -> bool:
    return bool(getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def _regular(path: Path) -> os.stat_result:
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or _reparse(info):
        raise OSError("Expected a regular file")
    return info


@contextlib.contextmanager
def _open_regular(path: Path):
    info = _regular(path)
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_BINARY", 0)
    if os.open in os.supports_dir_fd:
        parent = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | getattr(os, "O_NOFOLLOW", 0))
        try:
            fd = os.open(path.name, flags, dir_fd=parent)
        finally:
            os.close(parent)
    else:
        fd = os.open(path, flags)
    with os.fdopen(fd, "rb") as stream:
        opened = os.fstat(stream.fileno())
        if not stat.S_ISREG(opened.st_mode) or _reparse(opened) or not os.path.samestat(info, opened):
            raise OSError("File changed before opening")
        yield stream


@contextlib.contextmanager
def _media_input(path: Path):
    # A seekable inherited descriptor prevents a path swap between our check and ffmpeg's open.
    # Windows lacks pass_fds, so it uses the checked path.
    with _open_regular(path) as stream:
        if os.name == "posix" and Path("/dev/fd").is_dir():
            fd = stream.fileno()
            yield f"/dev/fd/{fd}", {"pass_fds": (fd,)}
        else:
            yield str(path), {}


def _read_json(path: Path, limit: int):
    with _open_regular(path) as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise ValueError("JSON too large")
    return json.loads(data)


def _wav_seconds(path: Path) -> float | None:
    try:
        with _open_regular(path) as stream, wave.open(stream, "rb") as w:
            return w.getnframes() / w.getframerate()
    except (OSError, wave.Error, EOFError, ZeroDivisionError):
        return None


def _audio_input(path: Path) -> list[str]:
    pin = ["-protocol_whitelist", "file"]
    if path.suffix.lower() == ".wav":
        return pin + ["-f", "wav"]
    return pin + ["-f", "mov", "-enable_drefs", "0"]


def recording_seconds(path: Path, ffprobe: str | None) -> float | None:
    try:
        return audio_info(path, ffprobe).seconds
    except RecordingError:
        return None


def _direct_start(sidecar: Path) -> datetime | None:
    try:
        data = _read_json(sidecar, _MAX_SIDECAR)
        if (type(data["version"]) is int and data["version"] == SIDECAR_VERSION
                and type(data["sample_rate"]) is int and data["sample_rate"] > 0):
            started = datetime.fromisoformat(data["started_at"])
            if started.tzinfo is not None:
                return started.astimezone(UTC)
    except (OSError, ValueError, KeyError, TypeError, RecursionError, OverflowError):
        pass
    return None


def _birth_time(path: Path) -> float | None:
    return getattr(_regular(path), "st_birthtime", None)


def _valid_name(name: str) -> bool:
    return (bool(name) and not name.startswith(".") and Path(name).suffix.lower() in {".wav", ".m4a"}
            and _BAD_RECORDING_CHAR.search(name) is None)


def _recording_entries(folder: Path) -> list[tuple[Path, os.stat_result]]:
    try:
        entries = list(folder.iterdir())
    except OSError:
        return []
    live = recorder.live_path()
    out = []
    for path in entries:
        if _valid_name(path.name) and not _is_live(path, live):
            with contextlib.suppress(OSError):
                out.append((path, _regular(path)))
    return out


def _is_live(path: Path, live: Path | None) -> bool:
    return live is not None and live.name == path.name and live.parent.resolve() == path.parent.resolve()


def recording_file(folder: Path, name: str) -> Path:
    if type(name) is not str or not _valid_name(name):
        raise RecordingError(422, BAD_NAME)
    path = folder / name
    try:
        _regular(path)
        if _is_live(path, recorder.live_path()):
            raise OSError("Live recording")
    except OSError as error:
        raise RecordingError(404, NOT_FOUND) from error
    return path


def _cut_original(path: Path, by_stem: dict[str, list[Path]]) -> Path | None:
    if path.stem.lower().endswith("-cut"):
        originals = by_stem.get(path.stem[:-4], [])
        if len(originals) == 1:
            return originals[0]
    return None


def _orphan_start(path: Path, seconds: float | None, ffprobe: str | None,
                  entries: list[tuple[Path, os.stat_result]], by_stem: dict[str, list[Path]]) -> datetime | None:
    try:
        siblings = list(path.parent.iterdir())
    except OSError:
        return None
    audio_stems = {entry.stem for entry in siblings if entry.suffix.lower() in {".wav", ".m4a"}}
    orphans = []
    for sidecar in siblings:
        if sidecar.suffix != ".json" or not RECORDING_NAME.fullmatch(sidecar.stem + ".wav"):
            continue
        # A live part is excluded from discovery but its sidecar is still in use.
        if sidecar.stem in audio_stems:
            continue
        if (started := _direct_start(sidecar)) is not None:
            orphans.append(started)
    if not orphans or _cut_original(path, by_stem) is not None:
        return None

    def close(started: datetime, birth: float | None, mtime: float, length: float | None) -> bool:
        start = started.timestamp()
        if birth is not None:
            return abs(start - birth) <= 3
        return length is not None and mtime >= start and abs(start + length - mtime) <= 90

    try:
        birth = _birth_time(path)
        mtime = _regular(path).st_mtime
    except OSError:
        return None
    matches = [started for started in orphans if close(started, birth, mtime, seconds)]
    if len(matches) != 1:
        return None
    match = matches[0]
    probes = 0
    for other, info in entries:
        if other == path or _cut_original(other, by_stem) is not None or _direct_start(sidecar_path(other)):
            continue
        try:
            birth = _birth_time(other)
        except OSError:
            return None
        length = None
        if birth is None and info.st_mtime >= match.timestamp():
            if probes >= _MATCH_PROBES:
                return None
            probes += 1
            length = recording_seconds(other, ffprobe)
            if length is None:
                # The candidate could match; its load budget or missing probe prevents proving uniqueness.
                return None
        if close(match, birth, info.st_mtime, length):
            return None
    return match


def _by_stem(entries: list[tuple[Path, os.stat_result]]) -> dict[str, list[Path]]:
    found: dict[str, list[Path]] = {}
    for entry, _ in entries:
        found.setdefault(entry.stem, []).append(entry)
    return found


def _name_start(path: Path, seconds: float | None, mtime: float) -> datetime | None:
    minutes = _name_minutes(path.name)
    if not minutes:
        return None
    if path.suffix.lower() == ".wav" and seconds:
        guess = datetime.fromtimestamp(mtime, UTC) - timedelta(seconds=seconds)
        for minute in minutes:
            if minute - timedelta(seconds=5) <= guess <= minute + timedelta(seconds=NAME_FALLBACK_SLACK_S):
                return guess
    return minutes[0]


def resolve_start(path: Path, seconds: float | None, ffprobe: str | None = None, *, follow_cut=True
                  ) -> tuple[datetime | None, str | None]:
    if (started := _direct_start(sidecar_path(path))) is not None:
        return started, "sidecar"
    entries = _recording_entries(path.parent)
    by_stem = _by_stem(entries)
    if follow_cut and (original := _cut_original(path, by_stem)) is not None:
        started, _ = resolve_start(original, recording_seconds(original, ffprobe), ffprobe, follow_cut=False)
        if started is not None:
            return started, "cut"
    if (started := _orphan_start(path, seconds, ffprobe, entries, by_stem)) is not None:
        return started, "matched"
    try:
        mtime = _regular(path).st_mtime
        birth = _birth_time(path)
        if seconds and birth is not None and mtime >= birth:
            if abs(mtime - birth - seconds) <= min(120, 0.25 * seconds):
                return datetime.fromtimestamp(birth, UTC), "birth"
        if (started := _name_start(path, seconds, mtime)) is not None:
            return started, "name"
        if seconds:
            return datetime.fromtimestamp(mtime, UTC) - timedelta(seconds=seconds), "written"
    except (OSError, OverflowError, ValueError):
        pass
    return None, None


def recording_start(path: Path, seconds: float | None) -> tuple[datetime | None, bool]:
    started, source = resolve_start(path, seconds)
    return started, source != "sidecar"


def list_recordings(folder: Path, ffprobe: str | None) -> list[dict]:
    """Use cheap metadata for discovery, leaving AAC duration probing for the selected item."""
    entries = _recording_entries(folder)
    by_stem = _by_stem(entries)
    rows = []
    for path, info in entries:
        wav = path.suffix.lower() == ".wav"
        seconds = _wav_seconds(path) if wav else None
        start = _direct_start(sidecar_path(path))
        source = "sidecar" if start else None
        if not start and (original := _cut_original(path, by_stem)) is not None:
            start = _direct_start(sidecar_path(original))
            source = "cut" if start else None
        if not start:
            with contextlib.suppress(ValueError, OverflowError, OSError):
                start = _name_start(path, seconds, info.st_mtime)
                source = "name" if start else None
        rows.append((start.timestamp() if start else info.st_mtime, _name_order(path.name), {
            "file": path.name, "seconds": seconds, "started_at": start.isoformat() if start else None,
            "start_source": source, "approximate": source != "sidecar", "audio": "wav" if wav else "aac",
            "bytes": info.st_size,
        }))
    return [row for _, _, row in sorted(rows, key=lambda row: row[:2], reverse=True)]


# --- the tracklist ---------------------------------------------------------------------------------------------------


@dataclass
class Chapter:
    seconds: float
    track_id: int
    label: str


def stamp(seconds: float) -> str:
    """YouTube's stamps: m:ss under an hour, h:mm:ss from an hour up."""
    whole = max(0, int(seconds))
    hours, rest = divmod(whole, 3600)
    minutes, secs = divmod(rest, 60)
    return f"{hours}:{minutes:02d}:{secs:02d}" if hours else f"{minutes}:{secs:02d}"


def chapters(plays: list[tuple[float, float | None, int, str]], length: float | None) -> list[Chapter]:
    """Chapters from plays as (start, end, track id, label), times in seconds from the recording's start.

    A play counts when it was heard inside the recording (it ends after the start, or, with no end, starts inside it;
    and starts before the end). Sorted by start, then clamped at 0, so of two tracks that both started before REC the
    later one opens the video; the same track twice in a row is one chapter; a chapter shorter than `MIN_CHAPTER_S`
    gives way to the next one; the first starts at 0:00 (YouTube needs it there)."""
    heard = sorted(
        (start, track_id, label) for start, end, track_id, label in plays
        if (end > 0 if end is not None else start >= 0) and (length is None or start < length))
    out: list[Chapter] = []
    for start, track_id, label in heard:
        start = max(0.0, start)
        if out and out[-1].track_id == track_id:
            continue
        if out and start - out[-1].seconds < MIN_CHAPTER_S:
            out.pop()
            if out and out[-1].track_id == track_id:
                continue
        out.append(Chapter(start, track_id, label))
    if length is not None and len(out) > 1 and length - out[-1].seconds < MIN_CHAPTER_S:
        out.pop()
    if out:
        out[0].seconds = 0.0
    return out


def chapter_text(items: list[Chapter]) -> str:
    return "\n".join(f"{stamp(item.seconds)} {item.label}" for item in items)


def _utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _label(artist: str | None, title: str | None, track) -> str:
    """One line («Artist - Title»): a line break or tab inside a tag would split the chapter."""
    title = " ".join((title or "").split()) or " ".join(Path(track.absolute_path or "").stem.split()) or f"#{track.id}"
    artist = " ".join((artist or "").split())
    return f"{artist} - {title}" if artist else title


def tracklist(session, folder: Path, name: str, ffprobe: str | None, shift: float = 0) -> dict:
    from sqlalchemy import func
    from sqlmodel import select

    from ..models import PlayEvent, Track
    from .canonical_library import overlay

    path = recording_file(folder, name)
    seconds = recording_seconds(path, ffprobe)
    if not math.isfinite(shift) or not -3600 <= shift <= 3600:
        raise RecordingError(422, BAD_SHIFT)
    started, source = resolve_start(path, seconds, ffprobe)
    approximate = source != "sidecar"
    notes: list[str] = []
    items: list[Chapter] = []
    if started is not None:
        effective = started - timedelta(seconds=shift)
        end = effective + timedelta(seconds=seconds if seconds is not None else 24 * 3600)
        day = timedelta(days=1)
        played = func.julianday(PlayEvent.played_at)
        rows = session.exec(
            select(PlayEvent, Track).join(Track, Track.id == PlayEvent.track_id)
            # Plays the decks recorded (a deck); a play logged by hand or with a set has no deck and no end.
            .where(PlayEvent.deck.is_not(None))
            .where(played >= func.julianday((effective - day).strftime("%Y-%m-%d %H:%M:%S.%f")),
                   played <= func.julianday(end.strftime("%Y-%m-%d %H:%M:%S.%f")))
        ).all()
        # The names the lists show (the history page's own projection): «Καθαρά ονόματα» when it is on, and the tidy
        # titles («(Original Mix)» hidden) in any case. An export keeps stored names; a YouTube description is a list.
        shown = overlay([track.model_dump(mode="json") for track in {t.id: t for _e, t in rows}.values()], session)
        names = {row["id"]: (row.get("artist"), row.get("title")) for row in shown}
        plays = []
        for event, track in rows:
            begin = _utc(event.played_at)
            if begin is None:
                continue
            finish = _utc(event.ended_at)
            artist, title = names.get(track.id, (track.artist, track.title))
            plays.append(((begin - effective).total_seconds(),
                          (finish - effective).total_seconds() if finish is not None else None,
                          track.id, _label(artist, title, track)))
        items = chapters(plays, seconds)
    source_note = {
        "cut": "Αντίγραφο με κομμένη σιωπή: οι χρόνοι μετρούν από την αρχή της αρχικής εγγραφής. Αν κόπηκε "
               "σιωπή στην αρχή, γράψε στη «Μετατόπιση» πόσα δευτερόλεπτα, με μείον.",
        "matched": "Η ώρα έναρξης εκτιμήθηκε από ένα συνοδευτικό αρχείο που ταιριάζει στην εγγραφή.",
        "birth": "Η ώρα έναρξης εκτιμήθηκε από την ώρα δημιουργίας του αρχείου.",
        "name": "Η ώρα έναρξης εκτιμήθηκε από το όνομα του αρχείου και οι χρόνοι είναι κατά προσέγγιση.",
        "written": "Η ώρα έναρξης εκτιμήθηκε από την τελευταία εγγραφή του αρχείου και τη διάρκειά του.",
        None: "Δεν βρέθηκε ώρα έναρξης για την εγγραφή.",
    }.get(source)
    if source_note:
        notes.append(source_note)
    if not items:
        notes.append("Δεν βρέθηκαν κομμάτια του «Ιστορικού» μέσα στην εγγραφή. Γράψε τη λίστα με το χέρι.")
    elif len(items) < MIN_CHAPTERS:
        notes.append("Το YouTube δείχνει κεφάλαια μόνο με τρία ή περισσότερα· εδώ είναι λιγότερα.")
    return {"file": name, "seconds": seconds, "started_at": started.isoformat() if started else None,
            "start_source": source, "approximate": approximate, "chapters": [{"seconds": c.seconds, "track_id": c.track_id, "label": c.label}
                                                     for c in items],
            "text": chapter_text(items), "youtube_ready": len(items) >= MIN_CHAPTERS, "notes": notes}


# --- audio timing and waveform envelope -----------------------------------------------------------------------------


@dataclass(frozen=True)
class AudioInfo:
    seconds: float
    copy_audio: bool
    start: float = 0


def _probe(ffprobe: str, path: Path, args: list[str], input_args: list[str] | None = None) -> dict:
    with _media_input(path) as (source, descriptor):
        result = subprocess.run([ffprobe, "-v", "error", *(input_args or ["-protocol_whitelist", "file"]),
                                 *args, "-of", "json", source], stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, timeout=20, check=True, creationflags=_LOW_PRIORITY,
                                **descriptor)
    if result.stderr:
        raise ValueError("Invalid media")
    return json.loads(result.stdout)


def _stream_time(stream: dict, ticks: str, fallback: str) -> float:
    try:
        return float(int(stream[ticks]) * Fraction(stream["time_base"]))
    except (KeyError, ValueError):
        return float(stream[fallback])


def audio_info(path: Path, ffprobe: str | None) -> AudioInfo:
    try:
        _regular(path)
        if path.suffix.lower() == ".wav" and (seconds := _wav_seconds(path)):
            return AudioInfo(seconds, False)
        if ffprobe:
            stream, = _probe(ffprobe, path, ["-select_streams", "a:0", "-show_streams"], _audio_input(path))["streams"]
            seconds = _stream_time(stream, "duration_ts", "duration")
            start = _stream_time(stream, "start_pts", "start_time") if path.suffix.lower() != ".wav" else 0
            if math.isfinite(seconds) and math.isfinite(start) and seconds > 0 and stream["codec_name"] != "unknown":
                return AudioInfo(seconds, stream["codec_name"] == "aac", start)
    except (KeyError, ValueError, TypeError, ArithmeticError, OSError, subprocess.SubprocessError):
        pass
    raise RecordingError(409, BAD_AUDIO)


def _cache_path(parent: Path, path: Path) -> Path:
    root = parent.resolve()
    cache = root / "cache"
    folder = cache / "set-video-envelopes"
    for entry in (cache, folder):
        if os.path.lexists(entry):
            info = entry.lstat()
            if not stat.S_ISDIR(info.st_mode) or _reparse(info) or entry.resolve() != entry:
                raise OSError("Unconfined envelope cache")
    key = hashlib.sha256(os.fsencode(path.resolve(strict=True))).hexdigest()
    return folder / f"{key}.json"


def _cached_envelope(cache: Path, size: int, modified: int) -> dict | None:
    try:
        data = _read_json(cache, _MAX_ENVELOPE)
        result = data["envelope"]
        if (data["size"] == size and data["mtime_ns"] == modified and math.isfinite(result["seconds"])
                and result["seconds"] >= 0 and all(
                    len(result[key]) == _ENVELOPE_BUCKETS and all(math.isfinite(x) and x >= 0 for x in result[key])
                    for key in ("rms", "peak"))):
            return result
    except (OSError, ValueError, KeyError, TypeError, RecursionError, OverflowError):
        pass
    return None


def _envelope_values(samples, squares, peaks) -> dict:
    import numpy as np

    total = sum(samples)
    seconds = round(total / _ENVELOPE_RATE, 4)
    if not len(samples):
        zeros = [0.0] * _ENVELOPE_BUCKETS
        return {"seconds": seconds, "rms": zeros, "peak": zeros}
    edges = np.r_[0, np.cumsum(samples)]
    if len(samples) < _ENVELOPE_BUCKETS:
        centers = (edges[:-1] + edges[1:]) / 2
        targets = (np.arange(_ENVELOPE_BUCKETS) + 0.5) * total / _ENVELOPE_BUCKETS
        rms = np.interp(targets, centers, np.sqrt(np.asarray(squares) / samples))
        peak = np.interp(targets, centers, peaks)
    else:
        buckets = np.linspace(0, total, _ENVELOPE_BUCKETS + 1)
        energy = np.interp(buckets, edges, np.r_[0, np.cumsum(squares)])
        rms = np.sqrt(np.maximum(0, np.diff(energy)) / np.diff(buckets))
        starts = np.searchsorted(edges[1:], buckets[:-1], side="right")
        stops = np.searchsorted(edges[:-1], buckets[1:], side="left")
        peak = np.array([max(peaks[left:right]) for left, right in zip(starts, stops, strict=True)])
    return {"seconds": seconds, "rms": rms.round(4).tolist(), "peak": peak.round(4).tolist()}


def _decode_envelope(ffmpeg: str, path: Path) -> dict:
    import numpy as np

    command = [ffmpeg, "-hide_banner", "-nostdin", "-v", "error", *_audio_input(path), "-i", str(path),
               "-map", "0:a:0", "-ac", "1", "-ar", str(_ENVELOPE_RATE), "-f", "f32le", "pipe:1"]
    with _media_input(path) as (source, descriptor):
        command[command.index("-i") + 1] = source
        process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                   stderr=subprocess.DEVNULL, creationflags=_LOW_PRIORITY, **descriptor)
    _lower(process)
    timed_out = threading.Event()

    def cancel():
        timed_out.set()
        _reap(process)

    timer = threading.Timer(STILL_TIMEOUT_S, cancel)
    timer.daemon = True
    timer.start()
    counts, squares, peaks = [], [], []
    try:
        assert process.stdout is not None
        # 50 ms at 11,025 Hz alternates between 551 and 552 samples. Read batches of whole blocks.
        batch = _ENVELOPE_RATE
        edges = np.arange(21) * batch // 20
        while raw := process.stdout.read(batch * 4):
            data = np.frombuffer(raw, dtype="<f4")
            if not np.isfinite(data).all():
                raise ValueError("Non-finite audio samples")
            starts = edges[:-1][edges[:-1] < len(data)]
            lengths = np.diff(np.r_[starts, len(data)])
            counts.extend(lengths.tolist())
            squared = np.square(data, dtype=np.float64)
            squares.extend(np.add.reduceat(squared, starts).tolist())
            peaks.extend(np.maximum.reduceat(np.abs(data), starts).tolist())
        if process.wait() or timed_out.is_set():
            raise RecordingError(409, ENVELOPE_FAILED)
    finally:
        timer.cancel()
        _reap(process)
        timer.join()
        if process.stdout is not None:
            process.stdout.close()
    return _envelope_values(counts, squares, peaks)


def envelope(ffmpeg: str | None, path: Path, cache_parent: Path) -> dict:
    try:
        info = _regular(path)
    except OSError as error:
        raise RecordingError(404, NOT_FOUND) from error
    cache = None
    with contextlib.suppress(OSError):
        cache = _cache_path(cache_parent, path)
        if (cached := _cached_envelope(cache, info.st_size, info.st_mtime_ns)) is not None:
            return cached
    if recorder.active():
        raise RecordingError(409, RECORDING)
    if recorder.finishing():
        raise RecordingError(409, FINISHING)
    if not ffmpeg:
        raise RecordingError(409, NO_FFMPEG)
    try:
        result = _decode_envelope(ffmpeg, path)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        raise RecordingError(409, ENVELOPE_FAILED) from error
    if cache is not None:
        with contextlib.suppress(OSError):
            current = _regular(path)
            if (info.st_size, info.st_mtime_ns) == (current.st_size, current.st_mtime_ns):
                cache.parent.mkdir(parents=True, exist_ok=True)
                if cache == _cache_path(cache_parent, path):
                    temp = cache.with_name(f".{uuid.uuid4().hex}.tmp")
                    try:
                        with temp.open("x", encoding="utf-8") as handle:
                            json.dump({"size": info.st_size, "mtime_ns": info.st_mtime_ns, "envelope": result}, handle)
                        os.replace(temp, cache)
                    finally:
                        temp.unlink(missing_ok=True)
    return result


# --- video images and encoders --------------------------------------------------------------------------------------


def image_kind(data: bytes) -> str | None:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    return None


def _image_dimensions(data: bytes, kind: str) -> tuple[int, int]:
    if kind == "png":
        if len(data) < 33 or data[8:16] != b"\x00\x00\x00\x0dIHDR":
            return 0, 0
        return int.from_bytes(data[16:20]), int.from_bytes(data[20:24])
    offset = 2
    while offset + 8 < len(data) and data[offset] == 0xff:
        offset += 1
        marker = data[offset]
        if marker == 0xff:
            continue
        if marker in {0xd9, 0xda}:
            break
        size = int.from_bytes(data[offset + 1:offset + 3])
        if size < 2:
            break
        if marker in {0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf}:
            return int.from_bytes(data[offset + 6:offset + 8]), int.from_bytes(data[offset + 4:offset + 6])
        offset += size + 1
    return 0, 0


def _validate_image(data: bytes, ffmpeg: str, *, layer: bool = False) -> None:
    error = BAD_ANIMATION if layer else BAD_IMAGE
    kind = image_kind(data)
    if not kind or len(data) > MAX_IMAGE_BYTES:
        raise RecordingError(422, error)
    width, height = _image_dimensions(data, kind)
    if (not 0 < width <= 8192 or not 0 < height <= 8192
            or (layer and (kind != "png" or (width, height) != (VIDEO_W, VIDEO_H)))):
        raise RecordingError(422, error)
    try:
        demuxer = "png_pipe" if kind == "png" else "jpeg_pipe"
        subprocess.run([ffmpeg, "-v", "error", "-xerror", "-protocol_whitelist", "pipe", "-f", demuxer,
                        "-threads", "2", "-max_pixels", str(8192**2), "-i", "pipe:0", "-frames:v", "1", "-f", "null", "-"],
                       input=data, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                       timeout=20, check=True, creationflags=_LOW_PRIORITY)
    except (OSError, subprocess.SubprocessError) as exc:
        raise RecordingError(422, error) from exc


_encoder_lists: dict[str, str] = {}


def _encoders(ffmpeg: str) -> str:
    """This ffmpeg's encoder list, kept once read; a probe that failed (a timeout) is tried again next time."""
    if ffmpeg not in _encoder_lists:
        try:
            listed = subprocess.run([ffmpeg, "-hide_banner", "-encoders"], capture_output=True, encoding="utf-8",
                                    errors="replace", timeout=20).stdout
        except (OSError, subprocess.SubprocessError):
            return ""
        _encoder_lists[ffmpeg] = listed
    return _encoder_lists[ffmpeg]


def video_codec(ffmpeg: str) -> list[str] | None:
    listed = _encoders(ffmpeg)
    for name in ("libx264", "h264_videotoolbox", "h264_mf", "libopenh264"):
        if re.search(rf"\b{name}\b", listed):
            return ["-c:v", name]
    return None


@dataclass(frozen=True)
class Animation:
    back: bytes
    front: bytes
    ground: str | None = None
    box: str | None = None
    box_rect: tuple[int, int, int, int] | None = None
    every: int | None = None


def piece_frames(ground_frames: int, box_frames: int) -> dict[str, int]:
    still = box_frames * math.ceil(CORNER_FRAMES / box_frames) if box_frames else STILL_FRAMES
    return {"A": ground_frames, "S": still}


def loop_plan(total_frames: int, ground_frames: int = 0, box_frames: int = 0,
              every: int = 300) -> list[tuple[str, int]]:
    """Full cycles and their trimmed prefixes, expressed in frames at 30 fps."""
    capacities = piece_frames(ground_frames, box_frames)
    plan: list[tuple[str, int]] = []

    def add(piece: str, length: int) -> None:
        full, prefix = divmod(length, capacities[piece])
        plan.extend([(piece, capacities[piece])] * full)
        if prefix:
            plan.append((piece, prefix))

    if not ground_frames:
        add("S", total_frames)
        return plan
    cursor = min(total_frames, INTRO_FRAMES)
    add("A", cursor)
    for recurrence in range(every * FRAMERATE, total_frames, every * FRAMERATE):
        if recurrence < cursor:
            continue
        add("S", recurrence - cursor)
        count = min(ground_frames, total_frames - recurrence)
        add("A", count)
        cursor = recurrence + count
    add("S", total_frames - cursor)
    return plan


def fit_box(rect: tuple[int, int, int, int], width: int, height: int) -> tuple[int, int, int, int]:
    x, y, w, h = rect
    if w < 32 or h < 32 or x < 0 or y < 0 or x + w > VIDEO_W or y + h > VIDEO_H:
        raise RecordingError(422, BAD_ANIMATION)
    scale = min(w / width, h / height)
    fitted_w, fitted_h = max(1, round(width * scale)), max(1, round(height * scale))
    return x + (w - fitted_w) // 2, y + (h - fitted_h) // 2, fitted_w, fitted_h


def _still_input(path: Path) -> list[str]:
    decoder = "png" if path.suffix.lower() == ".png" else "mjpeg"
    return ["-protocol_whitelist", "file", "-f", "image2", "-c:v", decoder, "-pattern_type", "none", "-loop", "1",
            "-framerate", str(FRAMERATE), "-i", str(path)]


def _loop_input(art: set_video_art.LoopArt) -> list[str]:
    return [*art.input_args, "-stream_loop", "-1", "-i", str(art.path)]


def _ffmpeg(ffmpeg: str) -> list[str]:
    return [ffmpeg, "-hide_banner", "-nostdin", "-loglevel", "error", "-xerror", "-n"]


_PROGRESS = ["-progress", "pipe:1", "-nostats"]


def piece_command(ffmpeg: str, target: Path, codec: list[str], frames: int, *, still: Path | None = None,
                  back: Path | None = None, front: Path | None = None, ground: set_video_art.LoopArt | None = None,
                  box: set_video_art.LoopArt | None = None, box_rect: tuple[int, int, int, int] | None = None,
                  animated: bool = False) -> list[str]:
    args = _ffmpeg(ffmpeg) + ["-filter_complex_threads", "2"]
    graph = []
    rate = f"fps={FRAMERATE}"
    to_yuv = ("setsar=1,scale=out_color_matrix=bt709,format=yuv420p,"
              "setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709,setpts=PTS-STARTPTS")
    if still is not None:
        args += _still_input(still)
        graph.append(f"[0:v]scale={VIDEO_W}:{VIDEO_H}:force_original_aspect_ratio=decrease:flags=lanczos,"
                     f"pad={VIDEO_W}:{VIDEO_H}:(ow-iw)/2:(oh-ih)/2:black,{to_yuv}[v]")
    else:
        assert back is not None and front is not None
        index = 0
        if ground is not None:
            args += _loop_input(ground) if animated else _still_input(ground.poster)
            args += _still_input(back)
            graph.append(f"[0:{'V:0' if animated else 'v'}]{rate},scale={VIDEO_W}:{VIDEO_H}:force_original_aspect_ratio=increase:flags=lanczos,"
                         f"crop={VIDEO_W}:{VIDEO_H},setsar=1,format=rgba[ground]")
            graph.append("[ground][1:v]overlay=0:0:format=rgb[base]")
            base = "base"
            index = 2
        else:
            args += _still_input(back)
            base = "0:v"
            index = 1
        if box is not None and box_rect is not None:
            x, y, w, h = fit_box(box_rect, box.width, box.height)
            args += _loop_input(box)
            graph.append(f"[{index}:V:0]{rate},scale={w}:{h}:flags=lanczos,setsar=1,format=rgba[box]")
            graph.append(f"[{base}][box]overlay={x}:{y}:format=rgb[mid]")
            base = "mid"
            index += 1
        args += _still_input(front)
        graph.append(f"[{base}][{index}:v]overlay=0:0:format=rgb,{to_yuv}[v]")
    gop = 60 if animated else min(STILL_FRAMES if box is None else CORNER_FRAMES, frames)
    args += ["-filter_complex", ";".join(graph), "-map", "[v]", "-frames:v", str(frames), *codec,
             "-pix_fmt", "yuv420p", "-bf", "0", "-r", str(FRAMERATE), "-fps_mode", "cfr", "-g", str(gop),
             "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv",
             "-video_track_timescale", str(VIDEO_TIMESCALE), "-an"]
    if codec[-1] == "libx264":
        args += ["-preset", "slow", "-profile:v", "high", "-level:v", "5.1", "-flags", "+cgop", "-crf", "20"]
        if animated:
            args += ["-maxrate", "16M", "-bufsize", "32M"]
        else:
            args += ["-x264-params", "psy-rd=1.0,0.0"]
            if box is None:
                args += ["-tune", "stillimage"]
    else:
        args += ["-b:v", "16M" if animated else "2M"]
        if codec[-1] in {"h264_mf", "h264_videotoolbox"}:
            args += ["-profile:v", "high"]
    return args + _PROGRESS + ["-f", "mp4", str(target)]


def mux_command(ffmpeg: str, timeline: Path, source: Path, target: Path, copy_audio: bool,
                audio_start: float = 0) -> list[str]:
    audio = ["-c:a", "copy"] if copy_audio else ["-c:a", "aac", "-b:a", f"{WAV_AAC_KBPS}k",
                                               "-ar", str(WAV_AUDIO_RATE)]
    offset = ["-itsoffset", f"{-audio_start:.9f}"] if audio_start else []
    return (_ffmpeg(ffmpeg) + ["-copyts", "-f", "concat", "-safe", "1", "-i", str(timeline), *offset,
                               *_audio_input(source), "-i", str(source), "-map", "0:v", "-map", "1:a:0",
                               "-c:v", "copy", *audio, "-avoid_negative_ts", "disabled",
                               "-video_track_timescale", str(VIDEO_TIMESCALE), "-movflags", "+faststart"]
            + _PROGRESS + ["-f", "mp4", str(target)])


def write_timeline(path: Path, entries: list[tuple[Path, int]]) -> None:
    """Round cumulative boundaries, so rounding cannot accumulate at each piece join."""
    frames, previous_us = 0, 0
    with path.open("x", encoding="ascii") as handle:
        handle.write("ffconcat version 1.0\n")
        for piece, count in entries:
            frames += count
            boundary_us = round(Fraction(frames * 1_000_000, FRAMERATE))
            seconds, micros = divmod(boundary_us - previous_us, 1_000_000)
            handle.write(f"file {piece.name}\nduration {seconds}.{micros:06d}\n")
            previous_us = boundary_us


def _video_parameters(stream: dict, frames: int) -> None:
    if (stream["codec_name"] != "h264" or stream["width"] != VIDEO_W or stream["height"] != VIDEO_H
            or stream["pix_fmt"] != "yuv420p" or Fraction(stream["time_base"]) != Fraction(1, VIDEO_TIMESCALE)
            or int(stream["nb_frames"]) != frames or int(stream["start_pts"]) != 0
            or int(stream["duration_ts"]) != frames * (VIDEO_TIMESCALE // FRAMERATE)
            or int(stream["has_b_frames"]) != 0 or Fraction(stream["avg_frame_rate"]) != FRAMERATE):
        raise ValueError("Video stream differs from the timeline")


def validate_pieces(ffprobe: str, pieces: dict[Path, int]) -> None:
    shared = None
    try:
        for path, frames in pieces.items():
            stream, = _probe(ffprobe, path, ["-select_streams", "v:0", "-show_streams", "-show_data"])["streams"]
            _video_parameters(stream, frames)
            parameters = tuple(stream.get(key) for key in ("extradata", "profile", "level", "color_space", "color_transfer",
                                                        "color_primaries", "color_range", "sample_aspect_ratio"))
            if not parameters[0] or (shared is not None and shared != parameters):
                raise ValueError("Incompatible piece parameters")
            shared = parameters
            packets = _probe(ffprobe, path, ["-select_streams", "v:0", "-show_packets",
                                             "-show_entries", "packet=pts,dts,duration,flags"])["packets"]
            if len(packets) != frames or "K" not in packets[0]["flags"]:
                raise ValueError("Piece does not start on a keyframe")
            ticks = VIDEO_TIMESCALE // FRAMERATE
            if any(int(p["pts"]) != i * ticks or int(p["dts"]) != i * ticks or int(p["duration"]) != ticks
                   for i, p in enumerate(packets)):
                raise ValueError("Piece frame timestamps are not consecutive")
    except (OSError, ValueError, TypeError, KeyError, ArithmeticError, subprocess.SubprocessError) as error:
        raise RecordingError(409, BAD_PIECES) from error


def _validate_video(ffprobe: str, partial: Path, frames: int, audio: AudioInfo) -> None:
    try:
        streams = _probe(ffprobe, partial, ["-show_streams"])["streams"]
        video, = [stream for stream in streams if stream["codec_type"] == "video"]
        sound, = [stream for stream in streams if stream["codec_type"] == "audio"]
        _video_parameters(video, frames)
        start = _stream_time(sound, "start_pts", "start_time")
        end = start + _stream_time(sound, "duration_ts", "duration")
        # A muxed AAC edit list can round an endpoint and an encoder can add priming or one padded packet.
        slack = 2048 / int(sound["sample_rate"]) + 0.002
        if sound["codec_name"] != "aac" or abs(start) > slack or abs(end - audio.seconds) > slack:
            raise ValueError("Audio stream differs from the recording")
    except (OSError, ValueError, TypeError, KeyError, ArithmeticError, subprocess.SubprocessError) as error:
        raise RecordingError(409, BAD_PIECES) from error


def video_name(recording: Path, n: int) -> str:
    suffix = f"-youtube{'' if n < 2 else f'-{n}'}.mp4"
    try:
        limit = os.pathconf(recording.parent, "PC_NAME_MAX")
    except (OSError, AttributeError, ValueError):
        limit = 255
    if limit < 1:
        limit = 255
    stem = recording.stem.encode("utf-8")[:limit - len(suffix)].decode("utf-8", errors="ignore")
    return stem + suffix


@dataclass
class _Job:
    id: str
    source: str
    output: str
    total: float | None
    copy_audio: bool
    phase: str = "pieces"
    phase_seconds: float | None = None
    media_paths: tuple[Path, ...] = ()
    expected_bytes: int | None = None
    progress_base: float = 0.0
    state: str = "running"  # running, done, failed, stopped
    done_seconds: float = 0.0
    message: str | None = None
    process: subprocess.Popen | None = None
    stop: threading.Event = field(default_factory=threading.Event)
    thread: threading.Thread | None = None


_lock = threading.Lock()
_job: _Job | None = None


def rendering() -> bool:
    """Is a set video being made right now? «Εγκατάσταση τώρα» and «Επαναφορά» ask before they close the app."""
    job = _job
    return job is not None and job.state == "running"


def _status(job: _Job | None) -> dict:
    if job is None:
        return {"state": "idle"}
    share = None
    duration = job.phase_seconds or job.total
    if duration:
        share = 1.0 if job.state == "done" else min(0.99, job.done_seconds / duration)
    return {"state": job.state, "id": job.id, "source": job.source, "output": job.output, "seconds": job.total,
            "done_seconds": job.done_seconds, "share": share, "copy_audio": job.copy_audio, "message": job.message,
            "phase": job.phase, "expected_bytes": job.expected_bytes}


def status() -> dict:
    with _lock:  # a job's end state and its message change together under the lock
        return _status(_job)


def _audio_bytes(path: Path, audio: AudioInfo) -> int:
    if audio.copy_audio:
        return _regular(path).st_size
    return math.ceil(audio.seconds * WAV_AAC_KBPS * 1000 / 8)


def _check_room(folder: Path, need: int) -> None:
    try:
        free = recorder._free_bytes(folder)
    except OSError as error:
        raise RecordingError(409, NO_ROOM.format(need=max(1, round(need / 1024**2)))) from error
    if free - need < recorder.MIN_FREE_TO_START:
        raise RecordingError(409, NO_ROOM.format(need=max(1, round(need / 1024**2))))


def _drop_stale_parts(folder: Path) -> None:
    """Deletes the partial videos a killed backend left (never while a render of this process runs: the caller holds
    the lock and has checked). Each one is CrateMind's own name and untouched for longer than `STALL_S`."""
    try:
        entries = list(folder.iterdir())
    except OSError:
        return
    now = time.time()
    for entry in entries:
        if not _STALE_PART.fullmatch(entry.name):
            continue
        with contextlib.suppress(OSError):
            info = entry.lstat()
            if stat.S_ISREG(info.st_mode) and not _reparse(info) and now - info.st_mtime > STALL_S:
                entry.unlink()


def _free_name(folder: Path, recording: Path) -> str:
    for n in range(1, 100):
        name = video_name(recording, n)
        if not os.path.lexists(folder / name):
            return name
    raise RecordingError(409, "Δεν βρέθηκε ελεύθερο όνομα αρχείου για το βίντεο.")


def _check_recording() -> None:
    if recorder.active():
        raise RecordingError(409, RECORDING)
    if recorder.finishing():
        raise RecordingError(409, FINISHING)


def start(folder: Path, name: str, image: bytes | Animation, ffmpeg: str | None, ffprobe: str | None) -> dict:
    """Register one render while holding the same artwork lock used by deletion."""
    global _job

    _check_recording()
    path = recording_file(folder, name)
    if not image:
        raise RecordingError(422, BAD_IMAGE)
    if not ffmpeg or not ffprobe:
        raise RecordingError(409, NO_FFMPEG)
    if isinstance(image, Animation):
        if (not (image.ground or image.box) or (image.ground and image.every not in {120, 300})
                or (image.box and image.box_rect is None) or (image.every is not None and not image.ground)
                or (image.box_rect is not None and not image.box)):
            raise RecordingError(422, BAD_ANIMATION)
        _validate_image(image.back, ffmpeg, layer=True)
        _validate_image(image.front, ffmpeg, layer=True)
    else:
        _validate_image(image, ffmpeg)
    codec = video_codec(ffmpeg)
    if codec is None:
        raise RecordingError(409, NO_H264)
    audio = audio_info(path, ffprobe)
    audio_bytes = _audio_bytes(path, audio)
    estimate = VIDEO_BYTES_FIXED
    if not isinstance(image, Animation):
        estimate += math.ceil(audio.seconds * VIDEO_BYTES_PER_S)
    with set_video_art.lock, _lock:
        if rendering():
            raise RecordingError(409, BUSY)
        _check_recording()
        ground = box = None
        if isinstance(image, Animation):
            ground = set_video_art.loop(image.ground) if image.ground else None
            box = set_video_art.loop(image.box) if image.box else None
            if box is not None and image.box_rect is not None:
                fit_box(image.box_rect, box.width, box.height)
        _drop_stale_parts(folder)
        _check_room(folder, audio_bytes + estimate)
        ground_frames = max(1, round(ground.seconds * FRAMERATE)) if ground else 0
        box_frames = max(1, round(box.seconds * FRAMERATE)) if box else 0
        frames = math.ceil(round(audio.seconds * FRAMERATE, 9))
        every = (image.every or 300) if isinstance(image, Animation) else 300
        timeline = loop_plan(frames, ground_frames, box_frames, every)
        sizes = piece_frames(ground_frames, box_frames)
        # For a short recording or a cut at a join, encode only the longest prefix actually needed.
        sizes = {key: min(sizes[key], max(count for each, count in timeline if each == key))
                 for key in dict.fromkeys(each for each, _ in timeline)}
        media_paths = (path,) + tuple(item for art in (ground, box) if art for item in (art.path, art.poster))
        job = _Job(id=uuid.uuid4().hex, source=name, output=_free_name(folder, path), total=audio.seconds,
                   copy_audio=audio.copy_audio, phase_seconds=sum(sizes.values()) / FRAMERATE, media_paths=media_paths)
        job.thread = threading.Thread(target=_run, args=(job, folder, path, image, ffmpeg, ffprobe, codec, audio,
                                                        audio_bytes, timeline, sizes, ground, box, frames),
                                      name="set-video", daemon=True)
        job.thread.start()
        _job = job
        return _status(job)


def stop() -> dict:
    """Stops a render under way; its partial file is deleted. Nothing to stop answers the last status."""
    with _lock:
        job = _job
        running = job is not None and job.state == "running"
        if running:
            job.stop.set()
    if running:
        process = job.process  # read after the flag: `_spawn` sets the process before it reads the flag
        if process is not None and process.poll() is None:
            with contextlib.suppress(OSError):
                process.terminate()
        if job.thread is not None:
            job.thread.join(timeout=STOP_JOIN_S)
    return status()


STOP_JOIN_S = 15
_LOW_PRIORITY = getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0) if os.name == "nt" else 0


def _lower(process: subprocess.Popen) -> None:
    """Nice 10 where the system has it (Windows takes `_LOW_PRIORITY` at the start instead)."""
    if hasattr(os, "setpriority"):
        with contextlib.suppress(OSError):
            os.setpriority(os.PRIO_PROCESS, process.pid, 10)


def _spawn(job: _Job, command: list[str], **kwargs) -> subprocess.Popen:
    """Starts an ffmpeg of the job at a lower priority than the app (the decks and a recording come first); a stop
    asked meanwhile ends it at once."""
    with contextlib.ExitStack() as stack:
        resolved = {}
        descriptors = []
        for path in dict.fromkeys(job.media_paths):
            original = str(path)
            if original in command:
                source, options = stack.enter_context(_media_input(path))
                resolved[original] = source
                descriptors.extend(options.get("pass_fds", ()))
        argv = [resolved.get(argument, argument) for argument in command]
        if descriptors:
            kwargs["pass_fds"] = tuple(descriptors)
        process = subprocess.Popen(argv, stdin=subprocess.DEVNULL, creationflags=_LOW_PRIORITY, **kwargs)
    _lower(process)
    job.process = process
    if job.stop.is_set():
        _reap(process)
    return process


def _reap(process: subprocess.Popen) -> None:
    """Ends an ffmpeg: SIGTERM, then a kill when it has not gone `KILL_AFTER_S` later."""
    if process.poll() is not None:
        return
    with contextlib.suppress(OSError):
        process.terminate()
    try:
        process.wait(timeout=KILL_AFTER_S)
    except subprocess.TimeoutExpired:
        with contextlib.suppress(OSError):
            process.kill()
        with contextlib.suppress(subprocess.SubprocessError):
            process.wait(timeout=KILL_AFTER_S)


def _encode(job: _Job, command: list[str]) -> bool:
    """Runs ffmpeg, reading its progress lines; False when stopped or stalled. What an ffmpeg that failed by itself
    said goes to the log, since the window says only that the video was not made."""
    with tempfile.TemporaryFile() as said:
        process = _spawn(job, command, stdout=subprocess.PIPE, stderr=said, encoding="utf-8", errors="replace", bufsize=1)
        last = [time.monotonic()]

        def watch():
            while process.poll() is None:
                if job.stop.is_set() or time.monotonic() - last[0] > STALL_S:
                    if not job.stop.is_set():
                        job.message = STALLED
                    _reap(process)  # its stdout then closes, which ends the reading loop below
                    return
                time.sleep(0.5)

        watcher = threading.Thread(target=watch, daemon=True)
        watcher.start()
        assert process.stdout is not None
        for line in process.stdout:
            last[0] = time.monotonic()
            key, _, value = line.strip().partition("=")
            if key == "out_time_us" and re.fullmatch(r"-?[0-9]{1,15}", value):
                with _lock:
                    progress = job.progress_base + int(value) / 1e6
                    if job.phase_seconds is not None:
                        progress = min(progress, job.phase_seconds)
                    job.done_seconds = max(job.done_seconds, progress)
        process.stdout.close()
        process.wait()
        watcher.join(timeout=2)
        if process.returncode != 0 and not job.stop.is_set() and job.message is None:
            said.seek(max(0, said.seek(0, os.SEEK_END) - FFMPEG_SAID_BYTES))
            logger.error("set_video_ffmpeg_failed job_id=%s phase=%s exit=%s: %s", job.id, job.phase,
                         process.returncode, said.read().decode("utf-8", "replace").strip())
    return process.returncode == 0 and not job.stop.is_set() and job.message is None


def _place(partial: Path, target: Path) -> bool:
    """Gives the finished file its name, never over a file that has it: a hard link where the disk has them, else a
    rename after a check (exFAT, say, has no links)."""
    try:
        os.link(partial, target)
    except FileExistsError:
        return False
    except OSError:
        if os.path.lexists(target):  # a link that points nowhere is a name too
            return False
        try:
            os.rename(partial, target)
        except FileExistsError:  # Windows: taken meanwhile; the next name is tried
            return False
        return True
    with contextlib.suppress(OSError):  # the video is published; a .part.mp4 left beside it is only clutter
        partial.unlink()
    return True


def _encode_or_raise(job: _Job, command: list[str]) -> None:
    if job.stop.is_set() or not _encode(job, command):
        raise RecordingError(409, job.message or FAILED)


def _render_pieces(job: _Job, workdir: Path, ffmpeg: str, ffprobe: str, codec: list[str], sizes: dict[str, int],
                   image: bytes | Animation, ground: set_video_art.LoopArt | None,
                   box: set_video_art.LoopArt | None) -> dict[Path, int]:
    if isinstance(image, Animation):
        back, front = workdir / "back.png", workdir / "front.png"
        back.write_bytes(image.back)
        front.write_bytes(image.front)
        inputs = {"back": back, "front": front, "ground": ground, "box": box, "box_rect": image.box_rect}
    else:
        still = workdir / f"still.{image_kind(image)}"
        still.write_bytes(image)
        inputs = {"still": still}
    pieces = {}
    for key, count in sizes.items():
        path = workdir / f"{key}.mp4"
        _encode_or_raise(job, piece_command(ffmpeg, path, codec, count, animated=key == "A", **inputs))
        with _lock:
            job.progress_base += count / FRAMERATE
            job.done_seconds = job.progress_base
        pieces[path] = count
    validate_pieces(ffprobe, pieces)
    return pieces


def _prefixes(job: _Job, workdir: Path, ffmpeg: str, pieces: dict[Path, int],
              schedule: list[tuple[str, int]]) -> list[tuple[Path, int]]:
    by_key = {path.stem: path for path in pieces}
    result = []
    prefixes = {}
    for key, count in schedule:
        path = by_key[key]
        if count != pieces[path]:
            prefix = prefixes.get((key, count))
            if prefix is None:
                prefix = workdir / f"{key}-{count}.mp4"
                _encode_or_raise(job, _ffmpeg(ffmpeg) + ["-i", str(path), "-c:v", "copy", "-frames:v", str(count),
                                                       "-video_track_timescale", str(VIDEO_TIMESCALE), "-an",
                                                       *_PROGRESS, "-f", "mp4", str(prefix)])
                prefixes[key, count] = prefix
            path = prefix
        result.append((path, count))
    return result


def _run(job: _Job, folder: Path, path: Path, image: bytes | Animation, ffmpeg: str, ffprobe: str, codec: list[str],
         audio: AudioInfo, audio_bytes: int, schedule: list[tuple[str, int]], sizes: dict[str, int],
         ground: set_video_art.LoopArt | None, box: set_video_art.LoopArt | None, frames: int) -> None:
    partial = folder / f".cratemind-set-video-{job.id}.part.mp4"
    try:
        with tempfile.TemporaryDirectory(prefix="cratemind-set-video-") as tmp:
            workdir = Path(tmp)
            pieces = _render_pieces(job, workdir, ffmpeg, ffprobe, codec, sizes, image, ground, box)
            entries = _prefixes(job, workdir, ffmpeg, pieces, schedule)
            sizes_on_disk = {piece: piece.stat().st_size for piece, _ in set(entries)}
            expected = math.ceil((sum(sizes_on_disk[piece] for piece, _ in entries) + audio_bytes) * 1.01)
            _check_room(folder, expected)
            timeline = workdir / "timeline.ffconcat"
            write_timeline(timeline, entries)
            with _lock:
                job.phase, job.done_seconds, job.phase_seconds = "video", 0.0, audio.seconds
                job.expected_bytes, job.progress_base = expected, 0.0
            _regular(path)
            audio_args = (audio.start,) if audio.start else ()
            _encode_or_raise(job, mux_command(ffmpeg, timeline, path, partial, audio.copy_audio, *audio_args))
            _validate_video(ffprobe, partial, frames, audio)
        with _lock:
            if job.stop.is_set():
                raise RecordingError(409, FAILED)
            for n in range(1, 100):
                target = folder / video_name(path, n)
                if _place(partial, target):
                    job.output = target.name
                    break
            else:
                raise RecordingError(409, FAILED)
            job.done_seconds, job.state = audio.seconds, "done"
    except Exception as error:  # every failure clears the job, so another render can start
        with contextlib.suppress(OSError):
            partial.unlink(missing_ok=True)
        if not job.stop.is_set():  # before the state changes, so whoever sees «failed» finds the reason in the log
            logger.exception("set_video_failed job_id=%s phase=%s", job.id, job.phase)
        with _lock:
            if job.stop.is_set():
                job.state, job.message = "stopped", None
            else:
                job.state, job.message = "failed", error.detail if isinstance(error, RecordingError) else FAILED
    finally:
        job.process = None
