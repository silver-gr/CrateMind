"""«Αντίγραφο μουσικής»: a one-way copy of the music onto another drive (Settings › «Συλλογή», desktop app only).

The owner's music lives on one drive with no second copy. This copies every audio file of the switched-on music
folders that are connected into a destination folder he picks, one folder per music folder, keeping the folders
below it. The subfolders the scan skips are copied too: they are his music as much as the rest.

What it never does:
- change anything in a music folder: a source file is only ever opened for reading ("rb") and stat'ed;
- delete in the destination: a file that is no longer in the music is listed as «Μόνο στο αντίγραφο» and stays,
  and a copy that a changed file replaces is first moved to «Προηγούμενες εκδοχές (CrateMind)/<run>/…», so no
  earlier copy is ever lost. The one exception is its own unfinished temporary files (`TEMP_PREFIX`), left by a
  run that was stopped by a crash or a pulled cable, which the next run removes;
- follow a link out of a music folder or out of the destination.

Each run takes only new and changed files: same size and modification time (within `MTIME_SLACK_NS`, for drives that
keep coarse times) is unchanged; same size with another time is compared by hash. A file is copied to a temporary
name beside its place, synced to the drive, read back and compared by SHA-256 with what was read from the source,
given the source's modification time and only then renamed into place. A stop (between files), a crash or a full
drive leaves every file either whole in place or not there, so the next run resumes where this one ended.

«Επαλήθευση» reads both sides again (read-only on both) and compares their hashes.

The destination is the `mirror_dir` key of `desktop-config.json` (written under the file's one lock, as every
writer of that file); the last run of each kind is `music-mirror.json` beside it, in the app's data folder. Nothing
here touches the catalog: no job row (a first copy takes hours, and a job row would hold back every scan, analysis
and removal meanwhile), no table, no schema change. One run at a time, on its own thread; it waits between files
while two decks play (api/deck_rescue.deck_playing), as the analysis does, so a set never competes with it for the
music drive.
"""
from __future__ import annotations

import errno
import hashlib
import os
import stat
import tempfile
import threading
import time
import unicodedata
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from ..config import get_settings
from . import export_folder
from .scanner import AUDIO_EXTS, _hidden, _require_mounted_volume

CONFIG_KEY = "mirror_dir"
RECORD_FILE = "music-mirror.json"
TEMP_PREFIX = ".cratemind-copy-"
PREVIOUS_DIR = "Προηγούμενες εκδοχές (CrateMind)"
RESERVE_BYTES = 512 * 1024 * 1024          # left free on the destination drive
MTIME_SLACK_NS = 2_000_000_000             # FAT keeps two-second times; exFAT and APFS finer
CHUNK = 1024 * 1024
LIST_MAX = 200                             # paths kept in a record per list (the counts are whole)
DECK_WAIT_S = 2.0

NOT_FOUND = export_folder.NOT_FOUND
IS_MUSIC = "Αυτός είναι φάκελος μουσικής της συλλογής. Διάλεξε φάκελο σε άλλον δίσκο για το αντίγραφο."
IN_MUSIC = "Ο φάκελος βρίσκεται μέσα στον φάκελο μουσικής «{music}». Διάλεξε φάκελο σε άλλον δίσκο για το αντίγραφο."
HOLDS_MUSIC = "Ο φάκελος περιέχει τον φάκελο μουσικής «{music}». Διάλεξε φάκελο σε άλλον δίσκο για το αντίγραφο."
IN_APP_DATA = "Ο φάκελος ανήκει στα δεδομένα της εφαρμογής. Διάλεξε φάκελο σε άλλον δίσκο για το αντίγραφο."
SAME_VOLUME = ("Ο φάκελος βρίσκεται στον ίδιο δίσκο με τον φάκελο μουσικής «{music}». Ένα αντίγραφο στον ίδιο δίσκο "
               "δεν σε προστατεύει: αν χαλάσει ή χαθεί ο δίσκος, χάνονται και τα δύο. Διάλεξε φάκελο σε άλλον δίσκο.")
NOT_WRITABLE = "Η εφαρμογή δεν μπορεί να γράψει σε αυτόν τον φάκελο. Διάλεξε άλλον ή έλεγξε τα δικαιώματά του."
NO_DESTINATION = "Διάλεξε πρώτα τον φάκελο του αντιγράφου."
AWAY = "Ο φάκελος του αντιγράφου δεν βρέθηκε: {folder}. Σύνδεσε τον δίσκο του ή διάλεξε άλλον."
NO_SOURCES = "Κανένας ενεργός φάκελος μουσικής δεν είναι συνδεδεμένος αυτή τη στιγμή."
RUNNING = "Τρέχει ήδη αντιγραφή ή επαλήθευση. Περίμενε να τελειώσει ή σταμάτησέ την."
DESKTOP_ONLY = "Το αντίγραφο μουσικής γίνεται μόνο από την εφαρμογή desktop."

_lock = threading.Lock()
_stop = threading.Event()
_thread: threading.Thread | None = None
_progress: dict | None = None


class MirrorError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


class DestinationFull(Exception):
    """The destination drive ran out of room in the middle of a file (that file's temporary copy is gone)."""


class FileFailed(Exception):
    """One file could not be copied or checked; `reason` is a code the page puts into Greek (lib/musicMirror.ts)."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True)
class Source:
    name: str       # its folder in the copy
    path: Path      # the music folder on this device


@dataclass
class Item:
    source_name: str
    rel: str                 # relative to the music folder, NFC, "/" between the parts
    source: Path
    target: Path             # where the copy is (or goes): an existing copy keeps its own spelling of the name
    size: int
    state: str               # "new", "changed" (other size), "check" (same size, other time), "same", "blocked"
                             # (its folder in the copy is a link), "unreadable" (could not be stat'ed)


# ---- the destination ---------------------------------------------------------------------------------------------

def _nfc(text: str) -> str:
    return unicodedata.normalize("NFC", text)


def _app_data(settings) -> Path | None:
    return export_folder._desktop_root(settings)


def chosen(settings=None) -> Path | None:
    """The destination as stored; None when none was chosen (and always on the web runner)."""
    settings = settings or get_settings()
    root = _app_data(settings)
    if root is None:
        return None
    try:
        from ..desktop_runtime.config import read_config
        raw = read_config(root).get(CONFIG_KEY)
    except (OSError, ValueError):
        return None
    if not isinstance(raw, str) or not raw or len(raw) > 4096 or "\x00" in raw:
        return None
    folder = Path(raw)
    return folder if folder.is_absolute() else None


def _device(path: Path) -> int:
    return os.stat(path).st_dev


def check(folder: Path, *, music: list[Path], app_data: Path | None) -> str | None:
    """Why `folder` cannot take the copy, in Greek; None when it can. Music folders that are not there (a drive
    that is away) count for every rule but the volume one."""
    if not folder.is_absolute():
        return NOT_FOUND
    try:
        folder = folder.resolve(strict=True)
    except OSError:
        return NOT_FOUND
    if not folder.is_dir():
        return NOT_FOUND
    for item in music:
        source = item.resolve()
        if folder == source:
            return IS_MUSIC
        if folder.is_relative_to(source):
            return IN_MUSIC.format(music=item)
        if source.is_relative_to(folder):
            return HOLDS_MUSIC.format(music=item)
    if app_data is not None:
        data = app_data.resolve()
        if folder == data or folder.is_relative_to(data):
            return IN_APP_DATA
    here = _device(folder)
    for item in music:
        try:
            _require_mounted_volume(item)                   # an ejected drive's empty /Volumes/<name> says nothing
            if _device(item) == here:
                return SAME_VOLUME.format(music=item)
        except OSError:
            continue
    if not export_folder._writable(folder):
        return NOT_WRITABLE
    return None


def _store(root: Path, value: str) -> None:
    from ..desktop_runtime.config import _write_lock, read_config
    from ..desktop_runtime.preferences import atomic_json

    with _write_lock:  # the one lock of every desktop-config.json writer (export_folder._store takes it too)
        config = read_config(root)
        config[CONFIG_KEY] = value
        atomic_json(root / export_folder.CONFIG_FILE, config)


def choose(folder: Path, settings=None) -> dict:
    """Keeps `folder` as the destination once `check` allows it. Writes nothing in it but the check's hidden file."""
    settings = settings or get_settings()
    root = _app_data(settings)
    if root is None:
        raise MirrorError(501, DESKTOP_ONLY)
    with _lock:
        if _running():
            raise MirrorError(409, RUNNING)
        if reason := check(folder, music=export_folder.music_folders(settings), app_data=root):
            raise MirrorError(422, reason)
        _store(root, str(folder.resolve()))
    return describe(settings)


# ---- what is copied ----------------------------------------------------------------------------------------------

def sources(settings=None) -> tuple[list[Source], list[str]]:
    """The switched-on music folders that are connected, each with its folder's name in the copy (its own name, with
    « (2)» … when two share one), and the switched-on ones that are away. Sorted by key, so names stay put."""
    settings = settings or get_settings()
    from .library_paths import PathResolutionError, _connected, load_path_mappings

    mappings = load_path_mappings(settings)
    found: list[Path] = []
    away: list[str] = []
    if mappings:
        for mapping in sorted(mappings, key=lambda m: m.root_key):
            try:
                found.append(_connected(mapping))
            except PathResolutionError as error:
                if error.state != "disabled":
                    away.append(mapping.local_prefix or mapping.logical_prefix)
    else:
        for root in settings.roots:
            if root.is_dir():
                found.append(root)
            else:
                away.append(str(root))
    named: list[Source] = []
    used = {_nfc(PREVIOUS_DIR).casefold()}
    for path in found:
        base = _nfc(path.name) or "Μουσική"
        name, n = base, 1
        while name.casefold() in used:
            n += 1
            name = f"{base} ({n})"
        used.add(name.casefold())
        named.append(Source(name, path))
    return named, away


def _audio_files(root: Path, *, temps: list[Path] | None = None) -> tuple[dict[str, Path], int]:
    """Every audio file below `root` by its NFC relative path, never entering a hidden or system folder or a linked
    one, and leaving out a linked file that points out of `root`; and how many links were left out. With `temps`,
    the copy's own unfinished temporary files are gathered there."""
    out: dict[str, Path] = {}
    links = 0
    real = root.resolve()
    for directory, dirs, files in os.walk(root):           # followlinks=False: a linked folder is listed, not entered
        here = Path(directory)
        dirs[:] = sorted(name for name in dirs if not _hidden(name) and not (here / name).is_symlink())
        for name in sorted(files):
            if temps is not None and name.startswith(TEMP_PREFIX):
                temps.append(here / name)
                continue
            if _hidden(name) or Path(name).suffix.lower() not in AUDIO_EXTS:
                continue
            path = here / name
            if path.is_symlink():
                try:
                    inside = path.resolve(strict=True).is_relative_to(real)
                except OSError:
                    inside = False
                if not inside:
                    links += 1
                    continue
            out[_nfc(path.relative_to(root).as_posix())] = path
    return out, links


def plan(found: list[Source], dest: Path) -> dict:
    """What a copy would do, reading only (stat and directory listings on both sides): the items, the bytes to
    write, the files only in the copy and the destination's free room. Pure: the dry run of the measurements."""
    items: list[Item] = []
    only: list[str] = []
    temps: list[Path] = []
    unreadable: list[Item] = []
    blocked: set[str] = set()
    links = 0
    real = dest.resolve()
    for source in found:
        files, left = _audio_files(source.path)
        links += left
        folder = dest / source.name
        if folder.is_symlink() or (folder.exists() and folder.resolve() != real / source.name):
            blocked.add(source.name)                        # a link in its place: nothing is read or written there
            copies = {}
        else:
            copies, _ = _audio_files(folder, temps=temps) if folder.is_dir() else ({}, 0)
        for rel, path in files.items():
            try:
                st = path.stat()
            except OSError:
                unreadable.append(Item(source.name, rel, path, folder, 0, "unreadable"))
                continue
            if source.name in blocked:
                items.append(Item(source.name, rel, path, folder, st.st_size, "blocked"))
                continue
            target = copies.get(rel)
            if target is None:
                items.append(Item(source.name, rel, path, folder.joinpath(*path.relative_to(source.path).parts),
                                  st.st_size, "new"))
                continue
            try:
                there = target.stat()
            except OSError:
                there = None
            if there is None or there.st_size != st.st_size:
                state = "changed"
            elif abs(there.st_mtime_ns - st.st_mtime_ns) <= MTIME_SLACK_NS:
                state = "same"
            else:
                state = "check"
            items.append(Item(source.name, rel, path, target, st.st_size, state))
        only += [f"{source.name}/{rel}" for rel in sorted(set(copies) - set(files))]
    pending = [item for item in items if item.state in {"new", "changed", "check"}]
    return {"items": items, "needed": sum(item.size for item in pending), "files": len(items) + len(unreadable),
            "pending": len(pending), "only_in_copy": only, "links": links, "temps": temps,
            "unreadable": unreadable, "free": _free(dest)}


def _free(dest: Path) -> int | None:
    try:
        import shutil
        return shutil.disk_usage(dest).free
    except OSError:
        return None


# ---- one file ----------------------------------------------------------------------------------------------------

def _full_sync(fd: int) -> None:
    try:
        import fcntl
        fcntl.fcntl(fd, fcntl.F_FULLFSYNC)                  # macOS: through the drive's own cache
    except (ImportError, AttributeError, OSError):
        os.fsync(fd)


def _sync_dir(path: Path) -> None:
    if os.name == "nt":
        return
    try:
        fd = os.open(path, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(fd)
    except OSError:
        pass
    finally:
        os.close(fd)


def digest(path: Path) -> str:
    """SHA-256 of a file, opened for reading only."""
    h = hashlib.sha256()
    with open(path, "rb") as stream:
        while chunk := stream.read(CHUNK):
            h.update(chunk)
    return h.hexdigest()


def _full(error: OSError) -> bool:
    return error.errno in {errno.ENOSPC, getattr(errno, "EDQUOT", -1)}


def copy_one(item: Item, dest: Path, previous: Path) -> None:
    """Copies one file into place as the module docstring says. The source is opened "rb" and stat'ed, nothing
    else. Raises FileFailed with a reason code, or DestinationFull."""
    try:
        before = item.source.stat()
    except OSError as error:
        raise FileFailed("read") from error
    parent = item.target.parent
    try:
        parent.mkdir(parents=True, exist_ok=True)
        real = dest.resolve(strict=True)
        inside = parent.resolve(strict=True).is_relative_to(real / item.source_name)
    except OSError as error:
        if _full(error):
            raise DestinationFull from error
        raise FileFailed("write") from error
    if not inside:
        raise FileFailed("link")                            # a folder of the copy is a link that leads elsewhere
    try:
        fd, temp_name = tempfile.mkstemp(prefix=TEMP_PREFIX, suffix=".part", dir=parent)
    except OSError as error:
        if _full(error):
            raise DestinationFull from error
        raise FileFailed("write") from error
    temp = Path(temp_name)
    try:
        h = hashlib.sha256()
        written = 0
        with os.fdopen(fd, "wb") as out:
            try:
                source = open(item.source, "rb")
            except OSError as error:
                raise FileFailed("read") from error
            with source:
                while True:
                    try:
                        chunk = source.read(CHUNK)
                    except OSError as error:
                        raise FileFailed("read") from error
                    if not chunk:
                        break
                    h.update(chunk)
                    try:
                        out.write(chunk)
                    except OSError as error:
                        if _full(error):
                            raise DestinationFull from error
                        raise FileFailed("write") from error
                    written += len(chunk)
            try:
                out.flush()
                _full_sync(out.fileno())
            except OSError as error:
                if _full(error):
                    raise DestinationFull from error
                raise FileFailed("write") from error
        try:
            after = item.source.stat()
        except OSError as error:
            raise FileFailed("read") from error
        if (after.st_size, after.st_mtime_ns) != (before.st_size, before.st_mtime_ns) or written != before.st_size:
            raise FileFailed("changed")                     # changed while it was read: the next run takes it
        try:
            same = digest(temp) == h.hexdigest()
        except OSError as error:
            raise FileFailed("read_back") from error
        if not same:
            raise FileFailed("read_back")
        try:
            os.chmod(temp, stat.S_IMODE(before.st_mode) | stat.S_IRUSR | stat.S_IWUSR)
        except OSError:
            pass                                            # a drive without permissions (exFAT) keeps its own
        try:
            os.utime(temp, ns=(before.st_atime_ns, before.st_mtime_ns))
            if os.path.lexists(item.target):                # keep the earlier copy: nothing in the copy is ever lost
                kept = previous / item.source_name / Path(item.rel)
                top = previous.parent                       # «Προηγούμενες εκδοχές (CrateMind)» itself
                if top.is_symlink() or (top.exists() and top.resolve() != real / PREVIOUS_DIR):
                    raise FileFailed("link")                # checked before a folder is made through it
                kept.parent.mkdir(parents=True, exist_ok=True)
                if not kept.parent.resolve(strict=True).is_relative_to(real / PREVIOUS_DIR):
                    raise FileFailed("link")
                if os.path.lexists(kept):
                    raise FileFailed("write")
                os.rename(item.target, kept)
            os.replace(temp, item.target)
        except OSError as error:
            if _full(error):
                raise DestinationFull from error
            raise FileFailed("write") from error
        _sync_dir(parent)
    finally:
        temp.unlink(missing_ok=True)


# ---- runs --------------------------------------------------------------------------------------------------------

def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _running() -> bool:
    return _thread is not None and _thread.is_alive()


def _wait_for_decks() -> None:
    from ..api.deck_rescue import deck_playing

    waited = False
    while not _stop.is_set():
        try:
            playing = deck_playing()
        except Exception:  # noqa: BLE001  (no catalog, no settings: never stop the copy for it)
            playing = False
        if not playing:
            break
        if not waited and _progress is not None:
            _progress["waiting"] = True
            waited = True
        _stop.wait(DECK_WAIT_S)
    if _progress is not None:
        _progress["waiting"] = False


def _failure(failures: list, item: Item, reason: str) -> None:
    if len(failures) < LIST_MAX:
        failures.append({"path": f"{item.source_name}/{item.rel}", "reason": reason})


def run_copy(found: list[Source], dest: Path, away: list[str] | None = None) -> dict:
    """One copy run, on the calling thread; the record it ends with. `_stop` stops it between files."""
    started = _now()
    record = {"kind": "copy", "destination": str(dest), "started_at": started, "status": "done", "copied": 0,
              "copied_bytes": 0, "unchanged": 0, "failed": 0, "failures": [], "only_in_copy": 0,
              "only_in_copy_list": [], "links": 0, "away": list(away or []), "needed": 0, "free": None}
    _set_progress(kind="copy", phase="planning")
    found_plan = plan(found, dest)
    for temp in found_plan["temps"]:                      # our own unfinished files from a run that never ended
        temp.unlink(missing_ok=True)
    record.update(only_in_copy=len(found_plan["only_in_copy"]), only_in_copy_list=found_plan["only_in_copy"][:LIST_MAX],
                  links=found_plan["links"], needed=found_plan["needed"], free=found_plan["free"])
    items = found_plan["items"]
    record["unchanged"] = sum(1 for item in items if item.state == "same")
    for item in found_plan["unreadable"]:
        record["failed"] += 1
        _failure(record["failures"], item, "read")
    for item in items:
        if item.state == "blocked":
            record["failed"] += 1
            _failure(record["failures"], item, "link")
    pending = [item for item in items if item.state in {"new", "changed", "check"}]
    free = found_plan["free"]
    if free is not None and found_plan["needed"] > max(0, free - RESERVE_BYTES):
        record["status"] = "no_room"
        return _finished(record)
    _set_progress(kind="copy", phase="copying", files_total=len(pending), bytes_total=found_plan["needed"])
    previous = dest / PREVIOUS_DIR / datetime.now().strftime("%Y-%m-%d %H.%M.%S")
    for item in pending:
        _wait_for_decks()
        if _stop.is_set():
            record["status"] = "stopped"
            break
        _progress["current"] = f"{item.source_name}/{item.rel}"
        try:
            if item.state == "check" and digest(item.source) == digest(item.target):
                st = item.source.stat()
                os.utime(item.target, ns=(st.st_atime_ns, st.st_mtime_ns))  # the time only, so no hash next run
                record["unchanged"] += 1
            else:
                copy_one(item, dest, previous)
                record["copied"] += 1
                record["copied_bytes"] += item.size
        except DestinationFull:
            record["status"] = "full"
            break
        except FileFailed as failure:
            record["failed"] += 1
            _failure(record["failures"], item, failure.reason)
        except OSError:
            record["failed"] += 1
            _failure(record["failures"], item, "read")
        if not dest.is_dir():
            record["status"] = "away"                       # the drive was pulled: every next file would fail
            break
        _progress["files_done"] += 1
        _progress["bytes_done"] += item.size
    return _finished(record)


def run_verify(found: list[Source], dest: Path, away: list[str] | None = None) -> dict:
    """«Επαλήθευση»: every file of the music against its copy, by hash, read-only on both sides."""
    record = {"kind": "verify", "destination": str(dest), "started_at": _now(), "status": "done", "matched": 0,
              "differs": 0, "missing": 0, "failed": 0, "failures": [], "only_in_copy": 0, "only_in_copy_list": [],
              "away": list(away or [])}
    _set_progress(kind="verify", phase="planning")
    found_plan = plan(found, dest)
    items = [item for item in found_plan["items"] if item.state != "blocked"]
    record.update(only_in_copy=len(found_plan["only_in_copy"]), only_in_copy_list=found_plan["only_in_copy"][:LIST_MAX])
    for item in found_plan["unreadable"]:
        record["failed"] += 1
        _failure(record["failures"], item, "read")
    for item in found_plan["items"]:
        if item.state == "blocked":
            record["failed"] += 1
            _failure(record["failures"], item, "link")
    _set_progress(kind="verify", phase="verifying", files_total=len(items), bytes_total=sum(i.size for i in items))
    for item in items:
        _wait_for_decks()
        if _stop.is_set():
            record["status"] = "stopped"
            break
        _progress["current"] = f"{item.source_name}/{item.rel}"
        if item.state == "new":
            record["missing"] += 1
            _failure(record["failures"], item, "missing")
        else:
            try:
                if digest(item.source) == digest(item.target):
                    record["matched"] += 1
                else:
                    record["differs"] += 1
                    _failure(record["failures"], item, "differs")
            except OSError:
                record["failed"] += 1
                _failure(record["failures"], item, "read")
        if not dest.is_dir():
            record["status"] = "away"
            break
        _progress["files_done"] += 1
        _progress["bytes_done"] += item.size
    return _finished(record)


def _set_progress(**values) -> None:
    global _progress
    if _progress is None:
        _progress = {}
    _progress.update({"files_done": 0, "files_total": 0, "bytes_done": 0, "bytes_total": 0, "current": None,
                      "waiting": False, **values})


def _finished(record: dict) -> dict:
    record["finished_at"] = _now()
    return record


def _records(root: Path) -> dict:
    import json

    path = root / RECORD_FILE
    try:
        if path.stat().st_size > 2 * 1024 * 1024:
            return {}
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


def _keep(root: Path, record: dict) -> None:
    from ..desktop_runtime.preferences import atomic_json

    with _lock:
        records = _records(root)
        records[record["kind"]] = record
        atomic_json(root / RECORD_FILE, records)


def start(kind: str, settings=None) -> dict:
    """«Αντιγραφή τώρα» / «Επαλήθευση»: checks the destination again and starts the run on its own thread."""
    global _thread, _progress
    if kind not in {"copy", "verify"}:
        raise MirrorError(422, "Άγνωστη εργασία.")
    settings = settings or get_settings()
    root = _app_data(settings)
    if root is None:
        raise MirrorError(501, DESKTOP_ONLY)
    with _lock:
        if _running():
            raise MirrorError(409, RUNNING)
        dest = chosen(settings)
        if dest is None:
            raise MirrorError(409, NO_DESTINATION)
        if not dest.is_dir():
            raise MirrorError(409, AWAY.format(folder=dest))
        if reason := check(dest, music=export_folder.music_folders(settings), app_data=root):
            raise MirrorError(422, reason)
        found, away = sources(settings)
        if not found:
            raise MirrorError(409, NO_SOURCES)
        _stop.clear()
        _progress = None
        _set_progress(kind=kind, phase="planning")
        runner = run_copy if kind == "copy" else run_verify

        def work():
            global _progress
            try:
                record = runner(found, dest, away)
            except Exception as error:  # noqa: BLE001  (recorded, so the card says it failed)
                record = {"kind": kind, "destination": str(dest), "started_at": _now(), "finished_at": _now(),
                          "status": "failed", "error": type(error).__name__}
            try:
                _keep(root, record)
            finally:
                _progress = None

        _thread = threading.Thread(target=work, name="music-mirror", daemon=True)
        _thread.start()
    return describe(settings)


def stop() -> bool:
    """«Διακοπή»: the run ends after the file it is on (which is finished whole or not kept)."""
    if not _running():
        return False
    _stop.set()
    return True


def wait(timeout: float = 30.0) -> None:
    """For tests: until the run thread ends."""
    thread = _thread
    if thread is not None:
        thread.join(timeout)


def describe(settings=None) -> dict:
    """What the card shows: the destination, the folders that would be copied, a run under way, the last runs."""
    settings = settings or get_settings()
    root = _app_data(settings)
    dest = chosen(settings)
    found, away = sources(settings)
    records = _records(root) if root is not None else {}
    progress = dict(_progress) if _running() and _progress is not None else None
    if progress is not None:
        progress["stopping"] = _stop.is_set()
    return {
        "destination": None if dest is None else {"path": str(dest), "available": dest.is_dir()},
        "folders": [{"name": source.name, "path": str(source.path)} for source in found],
        "away": away,
        "running": progress,
        "last_copy": records.get("copy"),
        "last_verify": records.get("verify"),
    }
