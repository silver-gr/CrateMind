"""«Αντιγραφή σε φάκελο / USB»: a set's audio files, in set order, copied into a NEW folder (Set Builder ›
«Προετοιμασία gig…»).

Copy only. A source file is opened read-only and never written, moved, renamed or retagged. The copies go into a
folder this module creates (`<set title> <date>`, or with « (2)» … when that name is taken) inside the export folder
or a folder the user picked through the system dialog; that folder is refused when it is, holds or lies inside a
music folder, or lies inside the app's own data (`export_folder.check`). Nothing is ever overwritten: every file is
created with exclusive mode, first as `<name>.part`, and renamed only after it was read back and found equal to the
source in size and SHA-256 (on macOS the copy and the read-back bypass the system's cache, so the read-back reads
the disk). A copy that is stopped, or fails, removes only its own `.part` file; finished files stay, and the
playlist (`<set>.m3u8`, relative paths) and `tracklist.txt` are written only when every file was copied.

Names are made safe for FAT32 and exFAT USB sticks (and Windows): NFC, none of `<>:"/\\|?*` or control characters,
no leading or trailing dots or spaces, no Windows device names, at most `NAME_UNITS` UTF-16 code units, unique
without regard to case. One copy runs at a time, on a daemon thread that never touches the database.
"""
from __future__ import annotations

import hashlib
import os
import shutil
import sys
import threading
import unicodedata
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

from sqlmodel import Session

from ..config import get_settings
from ..models import DJSet, Track
from . import export_folder, export_names
from .gig_prep import file_state, ordered_rows

NAME_UNITS = 120      # a file name with its extension (FAT32/exFAT allow 255; Windows paths stop at 260)
FOLDER_UNITS = 80
CHUNK = 1 << 20
MARGIN = 64 << 20     # free space kept beyond the copies, playlist and tracklist
# On the volume of the catalog or of a music folder the copy leaves what a set recording needs to start
# (recorder.MIN_FREE_TO_START), so the library, its backups and a REC never meet a full disk.
SHARED_FLOOR = 2 * 1024**3
BINARY = getattr(os, "O_BINARY", 0)  # Windows: without it os.open is text mode (CRLF and 0x1A are rewritten)
FAT32_MAX = (4 << 30) - 1
TRACKLIST = "tracklist.txt"
DEVICES = {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(1, 10)), *(f"LPT{i}" for i in range(1, 10))}
_REPLACE = {"/": "-", "\\": "-", "|": "-", ":": "-", '"': "'", "<": "(", ">": ")", "?": "", "*": ""}

# Greek reasons (the page shows them as they are).
NO_PICK = "Η επιλογή φακέλου γίνεται μόνο από την εφαρμογή desktop. Διάλεξε τον φάκελο εξαγωγών."
NOT_PICKED = "Δεν έχει επιλεγεί φάκελος. Πάτησε «Επιλογή φακέλου…»."
BUSY = "Γίνεται ήδη μια αντιγραφή. Περίμενε να τελειώσει ή σταμάτησέ την."
NOTHING = "Κανένα αρχείο του set δεν μπορεί να αντιγραφεί: λείπουν ή δεν είναι συνδεδεμένα."
NO_ROOM = "Δεν υπάρχει αρκετός χώρος στον φάκελο: χρειάζονται {need}, ελεύθερα {free}."
NO_FOLDER = "Δεν ήταν δυνατή η δημιουργία νέου φακέλου στον προορισμό."
CHANGED = "Το αρχείο «{name}» άλλαξε όσο αντιγραφόταν. Η αντιγραφή σταμάτησε."
MISMATCH = "Το αντίγραφο του «{name}» δεν ταιριάζει με το αρχείο της συλλογής. Η αντιγραφή σταμάτησε."
EXISTS = "Το «{name}» υπάρχει ήδη στον φάκελο προορισμού: δεν αντικαθίσταται ποτέ. Η αντιγραφή σταμάτησε."
FAILED = "Η αντιγραφή του «{name}» απέτυχε: {error}"
UNKNOWN_TITLE = "Χωρίς τίτλο"


class GigCopyError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


class _Stopped(Exception):
    pass


# ---- names ------------------------------------------------------------------------------------------------------

def _units(text: str) -> int:
    return sum(2 if ord(c) > 0xFFFF else 1 for c in text)


def _cut(text: str, limit: int) -> str:
    """At most `limit` UTF-16 code units, never between a letter and its combining mark."""
    out, used = [], 0
    for ch in text:
        size = 2 if ord(ch) > 0xFFFF else 1
        if used + size > limit:
            break
        out.append(ch)
        used += size
    while out and unicodedata.combining(out[-1]):
        out.pop()
    return "".join(out)


def safe_part(text: str | None, limit: int = NAME_UNITS, fallback: str = UNKNOWN_TITLE) -> str:
    """One name, or one part of a name, safe on FAT32, exFAT, NTFS, APFS and HFS+."""
    text = unicodedata.normalize("NFC", text or "")
    chars = []
    for ch in text:
        if ch in _REPLACE:
            chars.append(_REPLACE[ch])
        elif unicodedata.category(ch) in ("Cc", "Zl", "Zp") or ch == "\x7f":
            chars.append(" ")
        else:
            chars.append(ch)
    clean = " ".join("".join(chars).split())
    clean = _cut(clean.strip(" ."), limit).strip(" .")
    if not clean:
        clean = _cut(fallback, limit)
    if clean.split(".")[0].upper() in DEVICES:
        clean = _cut("_" + clean, limit)
    return clean


def file_names(entries: list[tuple[str | None, str | None, str, str]], numbered: bool,
               places: list[int] | None = None, total: int | None = None) -> list[str]:
    """One file name per (artist, title, original file name, extension), in set order and unique without regard to
    case: «01 - Artist - Title.mp3» when `numbered`, else «Artist - Title.mp3». `places` are the rows' places in the
    set (1-based; default 1, 2, 3 …) and `total` the set's length, so a number matches the set and the tracklist even
    when a missing file leaves a gap."""
    places = places or list(range(1, len(entries) + 1))
    width = max(2, len(str(total or len(entries))))
    names, seen = [], set()
    for index, (artist, title, original, ext) in zip(places, entries, strict=True):
        ext = safe_part(ext.lower(), 10, "") if ext else ""
        ext = "." + ext.lstrip(".") if ext.strip(".") else ""
        room = NAME_UNITS - _units(ext) - 5  # « (99)» stays possible
        number = f"{index:0{width}d} - " if numbered else ""
        title = title or Path(original).stem
        stem = safe_part(f"{number}{safe_part(artist, fallback=export_names.UNKNOWN_ARTIST)} - {safe_part(title)}", room)
        name, n = stem + ext, 2
        while name.casefold() in seen:
            name, n = f"{stem} ({n}){ext}", n + 1
        seen.add(name.casefold())
        names.append(name)
    return names


def folder_name(title: str | None, set_id: int, day: date) -> str:
    return safe_part(f"{(title or '').strip() or f'Set {set_id}'} {day.isoformat()}", FOLDER_UNITS)


def size_text(size: int) -> str:
    """«1,2 GB», «840,0 MB»: powers of 1000 as a file manager shows them, one decimal cut down (never rounded up),
    with the Greek comma. Twin of `sizeText` in frontend/src/lib/gigPrep.ts (fixtures/twins/size_text.json)."""
    for unit, scale in (("GB", 10**9), ("MB", 10**6), ("KB", 10**3)):
        if size >= scale:
            tenths = size * 10 // scale
            return f"{tenths // 10},{tenths % 10} {unit}"
    return f"{size} B"


# ---- the plan ---------------------------------------------------------------------------------------------------

_lock = threading.Lock()
_picked: Path | None = None
_job: _Job | None = None
_thread: threading.Thread | None = None


def pick(protocol) -> dict:
    """«Επιλογή φακέλου…»: the shell's folder dialog. The folder is kept here (the page never names a path) once the
    checks allow it; a cancelled dialog keeps the earlier choice."""
    global _picked
    if protocol is None:
        raise GigCopyError(501, NO_PICK)
    picked = protocol.request("pick_export_dir", {})
    value = picked.get("value")
    if picked.get("canceled") or not isinstance(value, str) or not value:
        return {"canceled": True, "picked": str(_picked) if _picked else None}
    folder = Path(value)
    _parent_check(folder)
    with _lock:
        _picked = folder.resolve()
    return {"canceled": False, "picked": str(_picked)}


def picked() -> Path | None:
    return _picked


def _parent_check(folder: Path, settings=None) -> Path:
    settings = settings or get_settings()
    try:
        default = settings.output_path.resolve()
        resolved = folder.resolve(strict=True)
    except OSError:
        resolved = None
    if resolved is not None and resolved == default:  # the app's own export folder lives in its data: allowed
        if reason := export_folder.music_conflict(default, export_folder.music_folders(settings)):
            raise GigCopyError(422, reason)
        return default
    root = export_folder._desktop_root(settings)
    if reason := export_folder.check(folder, music=export_folder.music_folders(settings), app_data=root):
        raise GigCopyError(422, reason)
    return folder.resolve()


def _floor(parent: Path, settings=None) -> int:
    """Free space a copy into `parent` must leave: `SHARED_FLOOR` on the volume of the catalog or of a music
    folder, else `MARGIN` (a USB stick of its own may be filled)."""
    settings = settings or get_settings()
    try:
        device = parent.stat().st_dev
    except OSError:
        return SHARED_FLOOR
    for other in (settings.db_file.parent, *export_folder.music_folders(settings)):
        try:
            if other.stat().st_dev == device:
                return SHARED_FLOOR
        except OSError:
            continue
    return MARGIN


def running() -> bool:
    """A copy is under way (the app must not close or restart under it without asking)."""
    return _job is not None and _job.state == "running"


def _parent(destination: str) -> Path:
    if destination == "export":
        try:
            return export_folder.for_writing()
        except export_folder.ExportFolderError as error:
            raise GigCopyError(error.status, error.detail) from error
    if destination == "picked":
        if _picked is None:
            raise GigCopyError(409, NOT_PICKED)
        return _parent_check(_picked)
    raise GigCopyError(422, "Άγνωστος προορισμός.")


@dataclass
class _Item:
    position: int
    track_id: int
    label: str
    duration: float | None
    state: str
    source: Path | None
    size: int
    name: str | None


def _items(session: Session, set_id: int, numbered: bool) -> tuple[DJSet, list[_Item]]:
    dj_set = session.get(DJSet, set_id)
    if dj_set is None:
        raise GigCopyError(404, "Το set δεν βρέθηκε.")
    rows = ordered_rows(session, set_id)
    tracks: list[Track] = [track for _, track in rows]
    names = export_names.shown(session, tracks)
    found = []
    for link, track in rows:
        state, path = file_state(track)
        size = 0
        if path is not None:
            try:
                size = path.stat().st_size
            except OSError:
                state, path = "unreadable", None
        artist, title = export_names.of(track, names)
        found.append((link, track, state, path, size, artist, title))
    ok = [(place, f) for place, f in enumerate(found, start=1) if f[2] == "ok"]
    named = iter(file_names([(f[5], f[6], f[1].file_name or "", (f[3].suffix if f[3] else "")) for _, f in ok], numbered,
                            places=[place for place, _ in ok], total=len(found)))
    items = []
    for link, track, state, path, size, artist, title in found:
        label = f"{artist or export_names.UNKNOWN_ARTIST} - {title or track.file_name}"
        items.append(_Item(link.position, track.id, label, track.duration, state, path, size,
                           next(named) if state == "ok" else None))
    return dj_set, items


def _free_folder(parent: Path, base: str) -> str:
    for n in range(1, 100):
        name = base if n == 1 else f"{_cut(base, FOLDER_UNITS - 5)} ({n})"
        if not (parent / name).exists():
            return name
    raise GigCopyError(409, NO_FOLDER)


def plan(session: Session, set_id: int, destination: str, numbered: bool) -> dict:
    """What a copy would do: the destination, the new folder's name, every row's file name or why it is left out,
    the bytes needed and free. Writes nothing."""
    parent = _parent(destination)
    dj_set, items = _items(session, set_id, numbered)
    total = sum(item.size for item in items if item.state == "ok")
    free = shutil.disk_usage(parent).free
    floor = _floor(parent)
    return {
        "destination": destination, "parent": str(parent),
        "folder": _free_folder(parent, folder_name(dj_set.title, set_id, date.today())),
        "numbered": numbered,
        "items": [{"position": i.position, "track_id": i.track_id, "label": i.label, "state": i.state,
                   "name": i.name, "size": i.size} for i in items],
        "total_bytes": total, "free_bytes": free, "enough": free >= total + floor,
        "over_fat32": sum(1 for i in items if i.state == "ok" and i.size > FAT32_MAX),
        "picked": str(_picked) if _picked else None,
    }


# ---- the copy ---------------------------------------------------------------------------------------------------

@dataclass
class _Job:
    id: int
    set_id: int
    folder: Path
    total_files: int
    total_bytes: int
    state: str = "running"          # running, done, stopped, error
    done_files: int = 0
    done_bytes: int = 0             # copied plus read back: the work is twice the bytes
    current: str | None = None
    message: str | None = None
    skipped: int = 0
    stop: threading.Event = field(default_factory=threading.Event)

    def public(self) -> dict:
        return {"id": self.id, "set_id": self.set_id, "state": self.state, "folder": str(self.folder),
                "done_files": self.done_files, "total_files": self.total_files, "done_bytes": self.done_bytes,
                "work_bytes": 2 * self.total_bytes, "current": self.current, "message": self.message,
                "skipped": self.skipped}


def _no_cache(fd: int) -> None:
    """macOS: the copy's writes and its read-back skip the unified buffer cache, so the read-back reads the disk."""
    if sys.platform == "darwin":
        import fcntl
        try:
            fcntl.fcntl(fd, getattr(fcntl, "F_NOCACHE", 48), 1)
        except OSError:
            pass


def copy_verified(source: Path, dest: Path, stop: threading.Event, progress) -> None:
    """Copies `source` to `dest` (which must not exist) through `dest.part`, then reads the copy back and compares
    size and SHA-256. The source is only read. On any failure or stop the `.part` file is removed."""
    part = dest.with_name(dest.name + ".part")
    if dest.exists() or part.exists():
        raise GigCopyError(409, EXISTS.format(name=dest.name))
    digest = hashlib.sha256()
    created = False  # only a `.part` this call created is ever removed
    try:
        src = os.open(source, os.O_RDONLY | BINARY)
        try:
            before = os.fstat(src)
            out = os.open(part, os.O_WRONLY | os.O_CREAT | os.O_EXCL | BINARY, 0o644)
            created = True
            try:
                _no_cache(out)
                while chunk := os.read(src, CHUNK):
                    if stop.is_set():
                        raise _Stopped
                    digest.update(chunk)
                    view = memoryview(chunk)
                    while view:
                        view = view[os.write(out, view):]
                    progress(len(chunk))
                os.fsync(out)
            finally:
                os.close(out)
            after = os.fstat(src)
        finally:
            os.close(src)
        if (after.st_size, after.st_mtime_ns) != (before.st_size, before.st_mtime_ns):
            raise GigCopyError(409, CHANGED.format(name=dest.name))
        check = hashlib.sha256()
        size = 0
        back = os.open(part, os.O_RDONLY | BINARY)
        try:
            _no_cache(back)
            while chunk := os.read(back, CHUNK):
                if stop.is_set():
                    raise _Stopped
                check.update(chunk)
                size += len(chunk)
                progress(len(chunk))
        finally:
            os.close(back)
        if size != before.st_size or check.digest() != digest.digest():
            raise GigCopyError(409, MISMATCH.format(name=dest.name))
        if dest.exists():
            raise GigCopyError(409, EXISTS.format(name=dest.name))
        os.rename(part, dest)
    except BaseException:
        if created:
            try:
                part.unlink()
            except FileNotFoundError:
                pass
        raise


def _playlist(title: str, items: list[_Item]) -> str:
    lines = ["#EXTM3U", f"#PLAYLIST:{' '.join(title.split())}"]
    for item in items:
        lines.append(f"#EXTINF:{int(item.duration) if item.duration else -1},{' '.join(item.label.split())}")
        lines.append(f"./{item.name}" if item.name.startswith("#") else item.name)  # «#…» would read as a comment
    return "\n".join(lines) + "\n"


def _duration_text(seconds: float) -> str:
    total = int(round(seconds))
    h, rest = divmod(total, 3600)
    return f"{h}:{rest // 60:02d}:{rest % 60:02d}" if h else f"{rest // 60}:{rest % 60:02d}"


def _tracklist(title: str, items: list[_Item], day: date) -> str:
    length = sum(item.duration or 0 for item in items)
    lines = [title, f"{day.isoformat()} · {len(items)} κομμάτια · {_duration_text(length)}", ""]
    width = max(2, len(str(len(items))))
    for index, item in enumerate(items, start=1):
        note = "" if item.state == "ok" else "  (δεν αντιγράφηκε)"
        lines.append(f"{index:0{width}d}. {' '.join(item.label.split())}{note}")
    return "\n".join(lines) + "\n"


def _write_new(path: Path, text: str) -> None:
    with open(path, "x", encoding="utf-8", newline="\n") as handle:
        handle.write(text)
        handle.flush()
        os.fsync(handle.fileno())


def _run(job: _Job, items: list[_Item], title: str, playlist_name: str) -> None:
    def progress(n: int) -> None:
        job.done_bytes += n

    try:
        for item in items:
            if item.state != "ok":
                continue
            if job.stop.is_set():
                raise _Stopped
            job.current = item.name
            copy_verified(item.source, job.folder / item.name, job.stop, progress)
            job.done_files += 1
        job.current = None
        _write_new(job.folder / playlist_name, _playlist(title, [i for i in items if i.state == "ok"]))
        _write_new(job.folder / TRACKLIST, _tracklist(title, items, date.today()))
        job.state = "done"
    except _Stopped:
        job.state, job.current = "stopped", None
    except GigCopyError as error:
        job.state, job.message = "error", error.detail
    except OSError as error:
        job.state, job.message = "error", FAILED.format(name=job.current or "", error=error.strerror or error)
    except Exception as error:  # noqa: BLE001 - a job thread must always end in a terminal state
        job.state, job.message = "error", FAILED.format(name=job.current or "", error=error)


def start(session: Session, set_id: int, destination: str, numbered: bool) -> dict:
    """Starts the copy after the checks: one at a time, a free-space check, a new folder."""
    global _job, _thread
    with _lock:
        if _job is not None and _job.state == "running":
            raise GigCopyError(409, BUSY)
        parent = _parent(destination)
        dj_set, items = _items(session, set_id, numbered)
        copy = [item for item in items if item.state == "ok"]
        if not copy:
            raise GigCopyError(409, NOTHING)
        total = sum(item.size for item in copy)
        free = shutil.disk_usage(parent).free
        floor = _floor(parent)
        if free < total + floor:
            raise GigCopyError(409, NO_ROOM.format(need=size_text(total + floor), free=size_text(free)))
        title = dj_set.title or f"Set {set_id}"
        name = _free_folder(parent, folder_name(dj_set.title, set_id, date.today()))
        folder = parent / name
        try:
            folder.mkdir()
        except OSError as error:
            raise GigCopyError(409, NO_FOLDER) from error
        _job = _Job(id=(_job.id + 1 if _job else 1), set_id=set_id, folder=folder, total_files=len(copy),
                    total_bytes=total, skipped=len(items) - len(copy))
        playlist = safe_part(title, NAME_UNITS - 6, f"Set {set_id}") + ".m3u8"
        _thread = threading.Thread(target=_run, args=(_job, items, title, playlist), daemon=True,
                                   name=f"gig-copy-{_job.id}")
        _thread.start()
        return _job.public()


def status() -> dict | None:
    return _job.public() if _job is not None else None


def stop() -> dict | None:
    """«Διακοπή»: the file being copied is dropped (its `.part` removed); files already copied stay."""
    if _job is not None and _job.state == "running":
        _job.stop.set()
    return status()


def join(timeout: float | None = None) -> None:
    """Waits for the copy thread (tests)."""
    if _thread is not None:
        _thread.join(timeout)


def forget() -> None:
    """Drops the job and the picked folder (tests)."""
    global _job, _thread, _picked
    stop()
    join(30)
    with _lock:
        _job, _thread, _picked = None, None, None
