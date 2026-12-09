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
name beside its place, synced to the drive (F_FULLFSYNC on macOS), read back and compared by SHA-256 with what was
read from the source, given the source's modification time and only then renamed into place. That read-back mostly
comes from the system's cache, so it proves the write call, not the drive's surface: «Επαλήθευση» after the drive was
unplugged and plugged in again reads the drive itself, and the card says so. A stop (between files), a crash or a full
drive leaves every file either whole in place or not there, so the next run resumes where this one ended.

«Επαλήθευση» reads both sides again (read-only on both) and compares their hashes.

Each music folder's folder in the copy is named once, from its own name, and kept (`names` in `music-mirror.json`, by
`root_key`): adding, removing or plugging in another folder of the same name never renames it, so two folders' copies
never mix.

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
import re
import stat
import tempfile
import threading
import time
import unicodedata
from contextlib import suppress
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
NAMES_KEY = "names"                        # music-mirror.json: root_key → its folder in the copy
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


class DestinationAway(Exception):
    """The destination folder is no longer there, or no longer on the drive it was on when the run began."""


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
    state: str               # "new", "changed" (other size), "check" (same size, other time), "same", or one of
                             # PROBLEM_STATES, which is also the failure's reason code


# An item in one of these states is not copied or compared: it is a failure whose reason is its state. "read": the
# file could not be stat'ed; "link": its folder in the copy is a link; "clash": another file of the music folder has
# the same name up to capitals (a drive that ignores case keeps one of the two); "unlisted": a folder of the music
# that could not be listed (rel is the folder; "" for the music folder itself); "unlisted_copy": the same in the copy.
PROBLEM_STATES = ("read", "link", "clash", "unlisted", "unlisted_copy")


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


def _mounted(folder: Path) -> bool:
    """False for a folder under /Volumes/<name> whose drive is not mounted: macOS can leave the empty mount point
    behind on the system disk, where a copy must never be written."""
    try:
        _require_mounted_volume(folder)
    except OSError:
        return False
    return True


def available(folder: Path) -> bool:
    """The chosen folder is there, on its own drive (not a mount point left behind by an ejected one)."""
    return _mounted(folder) and folder.is_dir()


def check(folder: Path, *, music: list[Path], app_data: Path | None, writable: bool = True) -> str | None:
    """Why `folder` cannot take the copy, in Greek; None when it can. Music folders that are not there (a drive
    that is away) count for every rule but the volume one. `writable=False` (for «Επαλήθευση», which only reads)
    leaves out the write test, the one check that creates something (a hidden file, gone at once)."""
    if not folder.is_absolute():
        return NOT_FOUND
    try:
        folder = folder.resolve(strict=True)
    except OSError:
        return NOT_FOUND
    if not _mounted(folder):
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
    if writable and not export_folder._writable(folder):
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

_UNSAFE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


def _safe(name: object) -> str | None:
    """`name` as a folder name every drive takes (Windows refuses `<>:"/\\|?*`, control characters and a trailing dot
    or space), or None when nothing is left."""
    if not isinstance(name, str) or len(name) > 255:
        return None
    clean = _UNSAFE.sub("", _nfc(name)).strip(" .")
    return clean or None


def _base_name(prefix: str) -> str:
    """The last part of a music folder's path, made safe: a whole drive on Windows («E:\\») is «E»."""
    return _safe(re.split(r"[\\/]", prefix.rstrip("\\/"))[-1]) or "Μουσική"


def _named(settings) -> tuple[list[Source], list[str], dict[str, str]]:
    """`sources`, and every folder's name by its key (the kept ones and those given now), for `start` to keep."""
    from .library_paths import PathResolutionError, _connected, load_path_mappings

    root = _app_data(settings)
    kept = _records(root).get(NAMES_KEY) if root is not None else None
    kept = kept if isinstance(kept, dict) else {}
    mappings = load_path_mappings(settings)
    every: list[tuple[str, str, Path | None, str | None]] = []   # (key, base name, the connected path, or why not)
    if mappings:
        for mapping in sorted(mappings, key=lambda m: m.root_key):
            prefix = mapping.local_prefix or mapping.logical_prefix
            try:
                every.append((mapping.root_key, _base_name(prefix), _connected(mapping), None))
            except PathResolutionError as error:
                every.append((mapping.root_key, _base_name(prefix), None, None if error.state == "disabled" else prefix))
    else:
        for root_path in settings.roots:
            key, base = str(root_path), _base_name(str(root_path))
            every.append((key, base, root_path, None) if root_path.is_dir() else (key, base, None, str(root_path)))
    names: dict[str, str] = {}
    used = {_nfc(PREVIOUS_DIR).casefold()}
    for key in sorted(kept):                                # a kept name stays, also for a folder no longer listed,
        name = _safe(kept[key])                             # whose copy is still there
        if isinstance(key, str) and name is not None and name == kept[key] and name.casefold() not in used:
            names[key] = name
            used.add(name.casefold())
    for key, base, _path, _gone in every:
        if key in names:
            continue
        name, n = base, 1
        while name.casefold() in used:
            n += 1
            name = f"{base} ({n})"
        names[key] = name
        used.add(name.casefold())
    named = [Source(names[key], path) for key, _base, path, _gone in every if path is not None]
    away = [gone for _key, _base, path, gone in every if path is None and gone is not None]
    return named, away, names


def sources(settings=None) -> tuple[list[Source], list[str]]:
    """The switched-on music folders that are connected, each with its folder's name in the copy, and the switched-on
    ones that are away. A folder's name is its own (« (2)» … when another has it) and, once a run has used it, kept by
    its key in `music-mirror.json`, so adding, removing or unplugging another folder of the same name never renames
    it and one folder's files never land in another's copy. New names are given over every configured folder,
    connected, away or switched off, sorted by key, after the kept ones."""
    named, away, _names = _named(settings or get_settings())
    return named, away


def _key(rel: str) -> str:
    """How a drive that ignores case and Unicode form tells two names apart (most do: APFS, HFS+, exFAT, NTFS)."""
    return _nfc(rel).casefold()


def _audio_files(root: Path, *, temps: list[Path] | None = None, copy: bool = False
                 ) -> tuple[dict[str, Path], int, list[str]]:
    """Every audio file below `root` by its NFC relative path, never entering a hidden or system folder or a linked
    one, and leaving out a linked file that points out of `root` (in the copy, `copy=True`, every linked file: a link
    is not a copy); how many links were left out; and the folders that could not be listed, relative to `root` ("" for
    `root` itself). With `temps`, the copy's own unfinished temporary files are gathered there."""
    out: dict[str, Path] = {}
    links = 0
    errors: list[OSError] = []
    real = root.resolve()
    for directory, dirs, files in os.walk(root, onerror=errors.append):   # followlinks=False: a linked folder is
        here = Path(directory)                                               # listed, not entered
        dirs[:] = sorted(name for name in dirs if not _hidden(name) and not (here / name).is_symlink())
        for name in sorted(files):
            if temps is not None and name.startswith(TEMP_PREFIX):
                temps.append(here / name)
                continue
            if _hidden(name) or Path(name).suffix.lower() not in AUDIO_EXTS:
                continue
            path = here / name
            if path.is_symlink():
                if copy:
                    continue
                try:
                    inside = path.resolve(strict=True).is_relative_to(real)
                except OSError:
                    inside = False
                if not inside:
                    links += 1
                    continue
            out[_nfc(path.relative_to(root).as_posix())] = path
    unlisted = []
    for error in errors:
        try:
            rel = Path(error.filename).relative_to(root).as_posix()
        except (TypeError, ValueError):
            rel = ""
        unlisted.append("" if rel == "." else _nfc(rel))
    return out, links, sorted(set(unlisted))


def _under(rel: str, folders: list[str]) -> bool:
    """`rel` lies in one of `folders` (relative paths; "" is the whole folder), up to case and Unicode form."""
    key = _key(rel)
    return any(not folder or key.startswith(_key(folder) + "/") for folder in folders)


def plan(found: list[Source], dest: Path) -> dict:
    """What a copy would do, reading only (stat and directory listings on both sides): the items, the bytes to
    write, the files only in the copy and the destination's free room. Pure: the dry run of the measurements.

    A file of the music matches its copy by name up to case and Unicode form, as most drives compare names: an exact
    match first, else the copy whose name differs only in that. A folder that could not be listed, on either side,
    is a problem item, and no file under it is called new, missing or only in the copy."""
    items: list[Item] = []
    only: list[str] = []
    temps: list[Path] = []
    links = 0
    real = dest.resolve()
    for source in found:
        folder = dest / source.name
        if not available(source.path):                     # the music drive was pulled or its folder is gone
            items.append(Item(source.name, "", source.path, folder, 0, "unlisted"))
            continue
        files, left, unlisted = _audio_files(source.path)
        links += left
        items += [Item(source.name, rel, source.path / rel, folder, 0, "unlisted") for rel in unlisted]
        blocked = folder.is_symlink() or (folder.exists() and folder.resolve() != real / source.name)
        copies: dict[str, Path] = {}
        unlisted_copy: list[str] = []
        if not blocked and folder.is_dir():
            copies, _, unlisted_copy = _audio_files(folder, temps=temps, copy=True)
            items += [Item(source.name, rel, source.path / rel, folder / rel, 0, "unlisted_copy")
                      for rel in unlisted_copy]
        folded: dict[str, list[str]] = {}
        for rel in sorted(copies):
            folded.setdefault(_key(rel), []).append(rel)
        matched: set[str] = set()
        seen: set[str] = set()
        for rel, path in sorted(files.items()):
            try:
                st = path.stat()
            except OSError:
                items.append(Item(source.name, rel, path, folder, 0, "read"))
                continue
            if blocked:
                items.append(Item(source.name, rel, path, folder, st.st_size, "link"))
                continue
            key = _key(rel)
            if key in seen:                                 # «Psy/A.mp3» beside «Psy/a.mp3»: one place in the copy
                items.append(Item(source.name, rel, path, folder, st.st_size, "clash"))
                continue
            seen.add(key)
            if _under(rel, unlisted_copy):
                continue                                    # its folder in the copy is the problem item
            twin = rel if rel in copies else next(iter(folded.get(key, [])), None)
            if twin is None:
                items.append(Item(source.name, rel, path, folder.joinpath(*path.relative_to(source.path).parts),
                                  st.st_size, "new"))
                continue
            matched.add(twin)
            target = copies[twin]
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
        only += [f"{source.name}/{rel}" for rel in sorted(set(copies) - matched) if not _under(rel, unlisted)]
    pending = [item for item in items if item.state in {"new", "changed", "check"}]
    # «check» items are hashed first and copied only when they differ (a full drive then stops the run cleanly), so
    # they are not counted as room needed: a time shift on every file (FAT across summer time, another time zone,
    # music moved to a new drive by a tool that drops times) must never make every run «δεν χωράει».
    return {"items": items, "needed": sum(item.size for item in pending if item.state != "check"),
            "to_check": sum(item.size for item in pending if item.state == "check"), "files": len(items),
            "pending": len(pending), "only_in_copy": only, "links": links, "temps": temps, "free": _free(dest)}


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


def _twin(folder: Path, name: str) -> str | None:
    """An entry of `folder` named `name` up to case and Unicode form, on a drive that tells them apart."""
    key = _key(name)
    try:
        return next((entry for entry in sorted(os.listdir(folder)) if _key(entry) == key), None)
    except OSError:
        return None


def _folder_in(dest: Path, parts: tuple[str, ...]) -> Path:
    """The folder dest/parts…, made one level at a time below `dest`, which must already be there: `dest` itself is
    never made, so a pulled drive is never re-created on another disk. An existing folder whose name differs only in
    case or Unicode form is used in place of a new one. A part that is a link raises FileFailed("link") before
    anything is made through it, and one that is a file FileFailed("write"); other errors are the OSError."""
    here = dest
    for part in parts:
        step = here / part
        try:
            st = os.lstat(step)
        except FileNotFoundError:
            if (twin := _twin(here, part)) is not None:
                step = here / twin
            else:
                with suppress(FileExistsError):
                    os.mkdir(step)
            st = os.lstat(step)
        if stat.S_ISLNK(st.st_mode):
            raise FileFailed("link")                        # a folder of the copy is a link that leads elsewhere
        if not stat.S_ISDIR(st.st_mode):
            raise FileFailed("write")
        here = step
    return here


def _destination_here(dest: Path, device: int) -> bool:
    """`dest` is still the folder the run began on: there, not a link, on the same drive."""
    try:
        return available(dest) and not dest.is_symlink() and _device(dest) == device
    except OSError:
        return False


def copy_one(item: Item, dest: Path, previous: Path) -> None:
    """Copies one file into place as the module docstring says. The source is opened "rb" and stat'ed, nothing
    else. Raises FileFailed with a reason code, DestinationFull or DestinationAway. `previous` is this run's folder
    of earlier versions (dest/PREVIOUS_DIR/<run>)."""
    try:
        before = item.source.stat()
    except OSError as error:
        raise FileFailed("read") from error
    if not available(dest) or dest.is_symlink():
        raise DestinationAway
    parts = item.target.relative_to(dest / item.source_name).parts   # its own spelling for a copy already there
    try:
        parent = _folder_in(dest, (item.source_name, *parts[:-1]))
    except OSError as error:
        if _full(error):
            raise DestinationFull from error
        raise FileFailed("write") from error
    target = parent / parts[-1]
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
        with suppress(OSError):                             # a drive without permissions (exFAT) keeps its own
            os.chmod(temp, stat.S_IMODE(before.st_mode) | stat.S_IRUSR | stat.S_IWUSR)
        with suppress(OSError):                             # FAT refuses a time before 1980: the copy is still whole
            os.utime(temp, ns=(before.st_atime_ns, before.st_mtime_ns))
        try:
            if os.path.lexists(target):                     # keep the earlier copy: nothing in the copy is ever lost
                folder = _folder_in(dest, (previous.parent.name, previous.name, item.source_name, *parts[:-1]))
                kept, n = folder / parts[-1], 1
                while os.path.lexists(kept):                # two runs in one second, or a clock set back
                    n += 1
                    kept = folder / f"{Path(parts[-1]).stem} ({n}){Path(parts[-1]).suffix}"
                os.rename(target, kept)
            os.replace(temp, target)
        except OSError as error:
            if _full(error):
                raise DestinationFull from error
            raise FileFailed("write") from error
        _sync_dir(parent)
    finally:
        with suppress(OSError):                             # never hides why the copy failed (a pulled drive, EROFS)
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


def _music_gone(item: Item, found: list[Source]) -> bool:
    """The music folder of `item` is no longer there (its drive was pulled): every next file of it would fail too."""
    root = next((source.path for source in found if source.name == item.source_name), None)
    return root is not None and not available(root)


def _failure(failures: list, item: Item, reason: str) -> None:
    if len(failures) < LIST_MAX:
        failures.append({"path": f"{item.source_name}/{item.rel}".rstrip("/"), "reason": reason})


def _problems(record: dict, items: list[Item]) -> None:
    """Counts the plan's problem items (PROBLEM_STATES) as failures, each with its state as the reason."""
    for item in items:
        if item.state in PROBLEM_STATES:
            record["failed"] += 1
            _failure(record["failures"], item, item.state)


def _same_unchanged(item: Item) -> bool:
    """«check»: same size, another time. True when both sides hash alike and the source did not change meanwhile;
    the copy then takes the source's time (when its drive allows), so the next run need not hash it again."""
    before = item.source.stat()
    if digest(item.source) != digest(item.target):
        return False
    after = item.source.stat()
    if (after.st_size, after.st_mtime_ns) != (before.st_size, before.st_mtime_ns):
        raise FileFailed("changed")
    with suppress(OSError):
        os.utime(item.target, ns=(after.st_atime_ns, after.st_mtime_ns))
    return True


def run_copy(found: list[Source], dest: Path, away: list[str] | None = None) -> dict:
    """One copy run, on the calling thread; the record it ends with. `_stop` stops it between files."""
    started = _now()
    record = {"kind": "copy", "destination": str(dest), "started_at": started, "status": "done", "copied": 0,
              "copied_bytes": 0, "unchanged": 0, "failed": 0, "failures": [], "only_in_copy": 0,
              "only_in_copy_list": [], "links": 0, "away": list(away or []), "needed": 0, "free": None,
              "reserve": RESERVE_BYTES}
    _set_progress(kind="copy", phase="planning")
    try:
        device = _device(dest)
    except OSError:
        record["status"] = "away"
        return _finished(record)
    found_plan = plan(found, dest)
    for temp in found_plan["temps"]:                      # our own unfinished files from a run that never ended
        with suppress(OSError):                             # one that cannot go stays for the next run
            temp.unlink(missing_ok=True)
    free = _free(dest) if found_plan["temps"] else found_plan["free"]   # with the room those files held
    record.update(only_in_copy=len(found_plan["only_in_copy"]), only_in_copy_list=found_plan["only_in_copy"][:LIST_MAX],
                  links=found_plan["links"], needed=found_plan["needed"], free=free)
    items = found_plan["items"]
    record["unchanged"] = sum(1 for item in items if item.state == "same")
    _problems(record, items)
    pending = [item for item in items if item.state in {"new", "changed", "check"}]
    if free is not None and found_plan["needed"] > max(0, free - RESERVE_BYTES):
        record["status"] = "no_room"
        return _finished(record)
    _set_progress(kind="copy", phase="copying", files_total=len(pending),
                  bytes_total=found_plan["needed"] + found_plan["to_check"])
    previous = dest / PREVIOUS_DIR / datetime.now().strftime("%Y-%m-%d %H.%M.%S")
    for item in pending:
        _wait_for_decks()
        if _stop.is_set():
            record["status"] = "stopped"
            break
        if not _destination_here(dest, device):
            record["status"] = "away"                       # the drive was pulled: every next file would fail
            break
        _progress["current"] = f"{item.source_name}/{item.rel}"
        try:
            if item.state == "check" and _same_unchanged(item):
                record["unchanged"] += 1
            else:
                copy_one(item, dest, previous)
                record["copied"] += 1
                record["copied_bytes"] += item.size
        except DestinationFull:
            record["status"] = "full"
            break
        except DestinationAway:
            record["status"] = "away"
            break
        except (FileFailed, OSError) as failure:
            if _music_gone(item, found):
                record["status"] = "music_away"             # the music drive was pulled: nothing more can be read
                break
            record["failed"] += 1
            _failure(record["failures"], item, failure.reason if isinstance(failure, FileFailed) else "read")
        _progress["files_done"] += 1
        _progress["bytes_done"] += item.size
    else:
        if record["status"] == "done" and not _destination_here(dest, device):
            record["status"] = "away"
    return _finished(record)


def run_verify(found: list[Source], dest: Path, away: list[str] | None = None) -> dict:
    """«Επαλήθευση»: every file of the music against its copy, by hash, read-only on both sides."""
    record = {"kind": "verify", "destination": str(dest), "started_at": _now(), "status": "done", "matched": 0,
              "differs": 0, "missing": 0, "failed": 0, "failures": [], "only_in_copy": 0, "only_in_copy_list": [],
              "away": list(away or [])}
    _set_progress(kind="verify", phase="planning")
    try:
        device = _device(dest)
    except OSError:
        record["status"] = "away"
        return _finished(record)
    found_plan = plan(found, dest)
    items = [item for item in found_plan["items"] if item.state not in PROBLEM_STATES]
    record.update(only_in_copy=len(found_plan["only_in_copy"]), only_in_copy_list=found_plan["only_in_copy"][:LIST_MAX])
    _problems(record, found_plan["items"])
    _set_progress(kind="verify", phase="verifying", files_total=len(items), bytes_total=sum(i.size for i in items))
    for item in items:
        _wait_for_decks()
        if _stop.is_set():
            record["status"] = "stopped"
            break
        if not _destination_here(dest, device):
            record["status"] = "away"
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
                if _music_gone(item, found):
                    record["status"] = "music_away"
                    break
                record["failed"] += 1
                _failure(record["failures"], item, "read")
        _progress["files_done"] += 1
        _progress["bytes_done"] += item.size
    else:
        if record["status"] == "done" and not _destination_here(dest, device):
            record["status"] = "away"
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
    """Called with `_lock` held, so a reader never sees a run that ended without its record."""
    from ..desktop_runtime.preferences import atomic_json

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
        if not available(dest):
            raise MirrorError(409, AWAY.format(folder=dest))
        if reason := check(dest, music=export_folder.music_folders(settings), app_data=root, writable=kind == "copy"):
            raise MirrorError(422, reason)
        found, away, names = _named(settings)
        if not found:
            raise MirrorError(409, NO_SOURCES)
        records = _records(root)
        if records.get(NAMES_KEY) != names:                 # the names this run uses are kept before it writes
            from ..desktop_runtime.preferences import atomic_json
            records[NAMES_KEY] = names
            atomic_json(root / RECORD_FILE, records)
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
            with _lock:                                     # the record and the end of the run, at once
                try:
                    _keep(root, record)
                finally:
                    _progress = None

        _thread = threading.Thread(target=work, name="music-mirror", daemon=True)
        _thread.start()
    return describe(settings)


def stop() -> bool:
    """«Διακοπή»: the run ends after the file it is on (which is finished whole or not kept). Under the lock, so a
    late press never stops a run started after it."""
    with _lock:
        if not _running() or _progress is None:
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
    with _lock:                                             # the run under way and the records, as of one moment
        progress = dict(_progress) if _running() and _progress is not None else None
        if progress is not None:
            progress["stopping"] = _stop.is_set()
        records = _records(root) if root is not None else {}

    def mine(record):                                       # a run on another folder says nothing about this one
        return record if isinstance(record, dict) and dest is not None and record.get("destination") == str(dest) \
            else None

    return {
        "destination": None if dest is None else {"path": str(dest), "available": available(dest)},
        "folders": [{"name": source.name, "path": str(source.path)} for source in found],
        "away": away,
        "running": progress,
        "last_copy": mine(records.get("copy")),
        "last_verify": mine(records.get("verify")),
    }
