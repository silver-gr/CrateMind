"""«Οπτικά» › MilkDrop: CrateMind's own presets folder, the owner's favourites and the two preset downloads.

The folder is `milkdrop/` in CrateMind's per-user data folder (`llm_config.data_dir`: the desktop app-data folder, or
the web runner's database folder), looked up on every call and made on the first write only. It holds plain `.milk`
files, flat: the owner drops his own in (Settings' «Άνοιγμα φακέλου»), or fetches one of two packs. projectM reads
a preset's bytes itself, so nothing here decodes one. A folder that is a link, a Windows junction or reparse point,
or not a directory is refused by every call (`BAD_ROOT`).

Its subfolder `textures/` holds the images presets may name (`sampler_worms` → `worms.jpg`): the third download fills
it and the owner may drop his own in. A preset whose image is missing still plays, with a blank in its place. The same
rules hold there (`eligible_texture`, `MAX_TEXTURE_BYTES`), and one scene gets at most `MAX_TEXTURES_BYTES` of them.

One rule, `eligible_name`, says which names count, for the list, the read and a download alike; a file counts when
`lstat` says it is a regular file (never a link) of at most `MAX_PRESET_BYTES`.

Favourites are `milkdrop-favourites.json` beside the folder (never in the preference blob): a list of names, kept
when the file is gone, written atomically under one lock.
Categories are `milkdrop-categories.json` beside it: the pack and category of presets verified by a download.

The download is the only job, service-local like `music_mirror` (no table, no job row): one pack at a time, the
pack's GitHub archive at a pinned commit, no redirects, capped in size and members, streamed into a hidden temporary
folder inside the presets folder, checked against a pinned manifest digest before anything is published, and
published with `os.link` (or an exclusive create), so a file already there is never replaced. It leaves the
volume `recorder.MIN_FREE_TO_START` free, as a set recording needs to start. The temporary folder goes in every
outcome; files already published survive a stop and a retry skips them.
"""
from __future__ import annotations

import errno
import hashlib
import http.client
import json
import os
import re
import shutil
import stat
import tarfile
import tempfile
import threading
import unicodedata
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from urllib import error as urlerror
from urllib import request

from . import llm_config, recorder

FOLDER = "milkdrop"
FAVOURITES_FILE = "milkdrop-favourites.json"
CATEGORIES_FILE = "milkdrop-categories.json"
MAX_PRESET_BYTES = 1 << 20          # 1 MiB; the largest of the owner's 10,184 presets is 168 KB
TEXTURES = "textures"
TEXTURE_SUFFIXES = (".jpg", ".jpeg", ".png", ".tga", ".bmp", ".dds", ".dib")  # what projectM looks for
MAX_TEXTURE_BYTES = 4 << 20         # the pack's largest is 0.9 MB
MAX_TEXTURES_BYTES = 64 << 20       # every texture goes into each of the scene's two workers
MAX_NAME_BYTES = 255                # UTF-8, the usual file-system limit
MAX_FAVOURITES_BYTES = 4 << 20
MAX_CATEGORIES_BYTES = 8 << 20
TEMP_PREFIX = ".cratemind-download-"
TIMEOUT_S = 30                      # connect and each read
CHUNK = 256 << 10
BINARY = getattr(os, "O_BINARY", 0)  # Windows: without it os.open is text mode
NOFOLLOW = getattr(os, "O_NOFOLLOW", 0)
NONBLOCK = getattr(os, "O_NONBLOCK", 0)  # a FIFO in the folder never blocks the open (fstat then refuses it)
DEVICES = {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(1, 10)), *(f"LPT{i}" for i in range(1, 10))}
# Control characters, and the characters Windows refuses in a name (so the folder stays usable on both systems).
_BAD_CHARS = re.compile(r'[\x00-\x1f\x7f/\\:<>"|?*]')
_REPARSE_POINT = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)


@dataclass(frozen=True)
class Pack:
    repo: str            # github.com/projectM-visualizer/<repo>
    commit: str          # the pinned commit; the archive is fetched by it, never by a branch
    digest: str          # SHA-256 over the kept members' "relative path NUL sha256 LF" lines, sorted by path
    members: int         # kept `.milk` members (measured)
    milk_bytes: int      # their total size (measured)
    archive_bytes: int   # the compressed archive (measured; GitHub may recompress, so it is never pinned exactly)
    max_archive_bytes: int
    max_entries: int     # every entry of the archive, about twice the measured count
    max_milk_bytes: int
    textures: bool = False  # images for `textures/` instead of presets
    category_root: str | None = None
    category_rank: int = 0

    @property
    def url(self) -> str:
        return f"https://codeload.github.com/projectM-visualizer/{self.repo}/tar.gz/{self.commit}"


# Pinned 2026-12-10: the default-branch HEAD of each repository (`git ls-remote … HEAD`), its codeload archive
# downloaded once and measured with this module's own `scan_archive` (kept members, their bytes, the manifest
# digest, the archive size, every entry). The caps are about twice the measured values.
PACKS: dict[str, Pack] = {
    "original": Pack(
        repo="presets-milkdrop-original",
        commit="e03b83e3338d8f1ed6cbcf908c719f249ef24288",
        digest="4219518af60cd11f1f6c1185f2379d71df4cb9b73af6d5f88fe9ce23f5248466",
        members=552, milk_bytes=4_777_905, archive_bytes=634_660,           # 555 entries, largest preset 30 KB
        max_archive_bytes=1_300_000, max_entries=1_200, max_milk_bytes=10_000_000, category_root="Αρχικά MilkDrop",
    ),
    "cream": Pack(
        repo="presets-cream-of-the-crop",
        commit="0180df21f5e0bd39b9060cc5de420ed2f1f9e509",
        digest="917b6e5dae420b1aae5520fc52066e6d54538b8da6c8fbb3f4abec74bed5f8ea",
        members=9_795, milk_bytes=116_691_558, archive_bytes=10_847_153,    # 9,992 entries, largest preset 168 KB
        max_archive_bytes=22_000_000, max_entries=20_000, max_milk_bytes=234_000_000, category_rank=1,
    ),
    "textures": Pack(
        repo="presets-milkdrop-texture-pack",
        commit="6368812f27bc747b517218fbf89d21d59afce4d9",
        digest="f6fe813bbebe8196fe4bfa9262e6a8514df2939942401e19d00ac2201f32b627",
        members=67, milk_bytes=3_705_230, archive_bytes=3_465_841,             # 70 entries, no licence file
        max_archive_bytes=7_000_000, max_entries=200, max_milk_bytes=7_410_460, textures=True,
    ),
}

# Greek reasons (the page shows them as they are).
BAD_ROOT = ("Ο φάκελος των presets δεν είναι κανονικός φάκελος (είναι σύνδεσμος ή αρχείο). "
            "Διόρθωσέ τον και δοκίμασε ξανά.")
NOT_FOUND = "Δεν βρέθηκε το preset."
BAD_NAME = "Μη έγκυρο όνομα preset."
UNKNOWN_PACK = "Άγνωστο πακέτο presets."
BUSY = "Γίνεται ήδη λήψη. Περίμενε να τελειώσει ή σταμάτησέ την."
NO_ROOM = ("Δεν υπάρχει αρκετός ελεύθερος χώρος στον δίσκο. Η λήψη αφήνει πάντα 2 GB ελεύθερα για τη συλλογή "
           "και τις εγγραφές.")
NO_NETWORK = "Δεν ήταν δυνατή η σύνδεση για τη λήψη. Έλεγξε τη σύνδεση στο διαδίκτυο και δοκίμασε ξανά."
TIMED_OUT = "Η λήψη άργησε πολύ να απαντήσει και σταμάτησε. Δοκίμασε ξανά."
HTTP_FAILED = "Ο διακομιστής της λήψης απάντησε με σφάλμα ({code}). Δοκίμασε ξανά αργότερα."
TOO_LARGE = "Η λήψη είναι μεγαλύτερη από το αναμενόμενο και δεν χρησιμοποιήθηκε. Δεν προστέθηκε τίποτα."
INTEGRITY = "Τα αρχεία της λήψης δεν είναι αυτά που περιμέναμε. Δεν προστέθηκε τίποτα."
DAMAGED = "Το αρχείο της λήψης είναι κατεστραμμένο. Δεν προστέθηκε τίποτα."
FAILED = "Η λήψη απέτυχε. Δοκίμασε ξανά."
FAVOURITE_FAILED = "Δεν αποθηκεύτηκε το αγαπημένο."
TEXTURE_NOT_FOUND = "Δεν βρέθηκε η εικόνα."
PHASE_TEXT = {"download": "Λήψη…", "extract": "Αποσυμπίεση…", "publish": "Προσθήκη στον φάκελο…",
              "check": "Έλεγχος αρχείων…"}

_lock = threading.Lock()             # the job slot and its status
_favourites_lock = threading.Lock()
_categories_lock = threading.Lock()
_stop = threading.Event()
_thread: threading.Thread | None = None
_job: dict | None = None


class MilkdropError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status, self.detail = status, detail


class _Fail(Exception):
    """Ends a download with a Greek reason."""


class _Stopped(Exception):
    pass


# ---- the folder ---------------------------------------------------------------------------------------------------

def root(settings=None) -> Path:
    return llm_config.data_dir(settings) / FOLDER


def favourites_path(settings=None) -> Path:
    return llm_config.data_dir(settings) / FAVOURITES_FILE


def _odd(path: Path) -> bool:
    """A link, a Windows junction or reparse point, or anything but a directory. A missing folder is not odd."""
    try:
        info = os.lstat(path)
    except FileNotFoundError:
        return False
    if stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode):
        return True
    if getattr(info, "st_file_attributes", 0) & _REPARSE_POINT:
        return True
    isjunction = getattr(os.path, "isjunction", None)
    return bool(isjunction and isjunction(path))


def checked_root(settings=None) -> Path:
    folder = root(settings)
    if _odd(folder):
        raise MilkdropError(409, BAD_ROOT)
    return folder


def textures_root(settings=None) -> Path:
    folder = checked_root(settings) / TEXTURES
    if _odd(folder):
        raise MilkdropError(409, BAD_ROOT)
    return folder


def ensure_root(settings=None) -> Path:
    """The folder, made if missing (the reveal and a download)."""
    folder = checked_root(settings)
    folder.mkdir(parents=True, exist_ok=True)
    if _odd(folder):  # made by someone else as a link meanwhile
        raise MilkdropError(409, BAD_ROOT)
    return folder


def _bare_name(name, suffixes: tuple[str, ...]) -> bool:
    """A bare file name with one of `suffixes` that a folder may hold: no path, no control character, no leading dot, at most
    `MAX_NAME_BYTES` in UTF-8, no Windows device name or character Windows refuses. Spaces and `+ ' & $ # %` stay."""
    if type(name) is not str or not name or name.startswith(".") or _BAD_CHARS.search(name):
        return False
    if not name.lower().endswith(suffixes):
        return False
    try:
        if len(name.encode("utf-8")) > MAX_NAME_BYTES:  # a name the file system gave back undecoded fails here
            return False
    except UnicodeEncodeError:
        return False
    return name.split(".", 1)[0].rstrip(" ").upper() not in DEVICES


def eligible_name(name) -> bool:
    return _bare_name(name, (".milk",))


def eligible_texture(name) -> bool:
    return _bare_name(name, TEXTURE_SUFFIXES)


def _sort_key(name: str) -> tuple[str, str]:
    return name.casefold(), name


def names(settings=None) -> list[str]:
    """The eligible presets, sorted without regard to case, then exactly. Read afresh on every call (for
    10,184 files: 86 ms the first time, 30 ms after; measured 2026-12-10 on the owner's Spotifast folder, read-only)."""
    return [name for name, _ in _listed(checked_root(settings), eligible_name, MAX_PRESET_BYTES)]


def textures(settings=None) -> list[str]:
    """The eligible images in the same order, as many as fit in `MAX_TEXTURES_BYTES`."""
    out: list[str] = []
    total = 0
    for name, size in _listed(textures_root(settings), eligible_texture, MAX_TEXTURE_BYTES):
        if total + size <= MAX_TEXTURES_BYTES:
            total += size
            out.append(name)
    return out


def _listed(folder: Path, eligible, limit: int) -> list[tuple[str, int]]:
    """(name, size) of the regular files in `folder` that `eligible` takes and that hold at most `limit` bytes."""
    found: list[tuple[str, int]] = []
    try:
        entries = os.scandir(folder)
    except FileNotFoundError:
        return []
    with entries:
        for entry in entries:
            if not eligible(entry.name):
                continue
            try:
                info = entry.stat(follow_symlinks=False)
            except OSError:
                continue
            if stat.S_ISREG(info.st_mode) and info.st_size <= limit:
                found.append((entry.name, info.st_size))
    return sorted(found, key=lambda item: _sort_key(item[0]))


def read_preset(name: str, settings=None) -> bytes:
    """A preset's raw bytes. The name must pass `eligible_name`; the file is opened without following a link and the
    opened file itself must be a regular file of at most `MAX_PRESET_BYTES`."""
    return _read(checked_root(settings), name, eligible_name(name), MAX_PRESET_BYTES, NOT_FOUND)


def read_texture(name: str, settings=None) -> bytes:
    return _read(textures_root(settings), name, eligible_texture(name), MAX_TEXTURE_BYTES, TEXTURE_NOT_FOUND)


def _read(folder: Path, name: str, eligible: bool, limit: int, missing: str) -> bytes:
    if not eligible:
        raise MilkdropError(404, missing)
    try:
        fd = os.open(folder / name, os.O_RDONLY | BINARY | NOFOLLOW | NONBLOCK)
    except OSError as error:
        raise MilkdropError(404, missing) from error
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size > limit:
            raise MilkdropError(404, missing)
        if NOFOLLOW == 0 and os.path.islink(folder / name):  # no O_NOFOLLOW (Windows): refuse a link after the open
            raise MilkdropError(404, missing)
        with os.fdopen(fd, "rb", closefd=False) as stream:
            data = stream.read(limit + 1)
    finally:
        os.close(fd)
    if len(data) > limit:
        raise MilkdropError(404, missing)
    return data


# ---- favourites ---------------------------------------------------------------------------------------------------

def _read_favourites(path: Path) -> list[str]:
    try:
        if path.stat().st_size > MAX_FAVOURITES_BYTES:
            return []
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    items = value.get("favourites") if isinstance(value, dict) else None
    if not isinstance(items, list):
        return []
    return sorted({item for item in items if eligible_name(item)}, key=_sort_key)


def favourites(settings=None) -> list[str]:
    checked_root(settings)
    with _favourites_lock:
        return _read_favourites(favourites_path(settings))


def set_favourite(name, favourite: bool, settings=None) -> list[str]:
    """Add or remove one name; the new list. A name stays a favourite when its file is gone."""
    checked_root(settings)
    if not eligible_name(name):
        raise MilkdropError(422, BAD_NAME)
    path = favourites_path(settings)
    with _favourites_lock:
        current = set(_read_favourites(path))
        updated = (current | {name}) if favourite else (current - {name})
        if updated != current:
            from ..desktop_runtime.preferences import atomic_json
            try:
                atomic_json(path, {"version": 1, "favourites": sorted(updated, key=_sort_key)})
            except OSError as error:
                raise MilkdropError(503, FAVOURITE_FAILED) from error
        return sorted(updated, key=_sort_key)


# ---- categories ---------------------------------------------------------------------------------------------------

def _valid_category(category) -> bool:
    if not isinstance(category, str) or len(category) > 512:
        return False
    parts = category.split("/")
    return (len(parts) <= 6
            and all(1 <= len(part) <= 120 and part not in {".", ".."} and part == part.strip() for part in parts)
            and unicodedata.is_normalized("NFC", category)
            and not any(unicodedata.category(char) in {"Cc", "Cs"} for char in category))


def _category(pack: Pack, rel: str) -> str | None:
    parts = rel.split("/")[:-1]
    if pack.category_root is not None:
        if parts and parts[0] == "Milkdrop-Original":
            parts.pop(0)
        parts.insert(0, pack.category_root)
    category = "/".join(unicodedata.normalize("NFC", part.strip()) for part in parts)
    return category if _valid_category(category) else None


def _read_categories(path: Path) -> dict[str, tuple[str, str]]:
    try:
        raw = _read(path.parent, path.name, True, MAX_CATEGORIES_BYTES, NOT_FOUND)
        value = json.loads(raw.decode("utf-8"))
    except (MilkdropError, OSError, ValueError, RecursionError):
        return {}
    if not isinstance(value, dict) or type(value.get("version")) is not int or value["version"] != 1:
        return {}
    items = value.get("categories")
    if not isinstance(items, dict):
        return {}
    categories = {}
    for name, entry in items.items():
        if not eligible_name(name) or not isinstance(entry, list) or len(entry) != 2:
            continue
        pack, category = entry
        if isinstance(pack, str) and pack in PACKS and not PACKS[pack].textures and _valid_category(category):
            categories[name] = (pack, category)
    return categories


def catalog(settings=None) -> dict:
    folder = checked_root(settings)
    listed = [name for name, _ in _listed(folder, eligible_name, MAX_PRESET_BYTES)]
    with _categories_lock:
        recorded = _read_categories(folder.parent / CATEGORIES_FILE) if listed else {}
    return {"names": listed, "categories": {name: recorded[name][1] for name in listed if name in recorded}}


def _disk_spellings(folder: Path, verified: dict[str, str]) -> dict[str, str]:
    """Use the directory's spelling when a case- or normalization-insensitive lookup found the file."""
    names = {name for name in os.listdir(folder) if eligible_name(name)}
    exact = {name: category for name, category in verified.items() if name in names}
    aliases = {_same(name): name for name in verified.keys() - names}
    if aliases:
        for name in names:
            requested = aliases.get(_same(name))
            if requested is None:
                continue
            try:
                if os.path.samestat((folder / requested).lstat(), (folder / name).lstat()):
                    exact[name] = verified[requested]
            except FileNotFoundError:
                continue
    return exact


def _save_categories(folder: Path, pack_id: str, verified: dict[str, str]) -> None:
    if not verified or _odd(folder):
        return
    from ..desktop_runtime.preferences import atomic_json

    path = folder.parent / CATEGORIES_FILE
    spellings = _disk_spellings(folder, verified)
    with _categories_lock:
        previous = _read_categories(path)
        current = previous.copy()
        for name, category in spellings.items():
            old = previous.get(name)
            if old is None or PACKS[pack_id].category_rank >= PACKS[old[0]].category_rank:
                current[name] = (pack_id, category)
        if current == previous:
            return
        value = {"version": 1, "categories": current}
        # Match atomic_json's UTF-8 output so the reader accepts every file we write.
        if len(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False).encode("utf-8")) <= MAX_CATEGORIES_BYTES:
            atomic_json(path, value)


# ---- the download -------------------------------------------------------------------------------------------------

def _free_bytes(folder: Path) -> int:
    return shutil.disk_usage(folder).free


def _existing(folder: Path) -> Path:
    while not folder.exists() and folder.parent != folder:
        folder = folder.parent
    return folder


def _check_room(folder: Path, remaining: int) -> None:
    if _free_bytes(_existing(folder)) - max(0, remaining) < recorder.MIN_FREE_TO_START:
        raise _Fail(NO_ROOM)


class _NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # a redirect becomes an HTTPError: the pinned address is the only one fetched


_OPENER = request.build_opener(_NoRedirect)


def _open_url(url: str, timeout: float):
    """The one outbound request (tests replace it with a local archive)."""
    req = request.Request(url, headers={"User-Agent": "CrateMind", "Accept-Encoding": "identity"})
    return _OPENER.open(req, timeout=timeout)


def _set(**values) -> None:
    with _lock:
        if _job is not None:
            _job.update(values)


def _checkpoint() -> None:
    if _stop.is_set():
        raise _Stopped


def _fetch(pack: Pack, folder: Path, target: Path) -> None:
    """The archive into `target`, never more than `pack.max_archive_bytes`."""
    written = 0
    try:
        with _open_url(pack.url, TIMEOUT_S) as response:
            length = response.headers.get("Content-Length") if getattr(response, "headers", None) else None
            if length and length.isdigit() and int(length) > pack.max_archive_bytes:
                raise _Fail(TOO_LARGE)
            fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL | BINARY, 0o600)
            with os.fdopen(fd, "wb") as out:
                while True:
                    _checkpoint()
                    _check_room(folder, pack.archive_bytes - written + pack.milk_bytes)
                    chunk = response.read(CHUNK)
                    if not chunk:
                        break
                    written += len(chunk)
                    if written > pack.max_archive_bytes:
                        raise _Fail(TOO_LARGE)
                    out.write(chunk)
                    _set(bytes=written)
    except urlerror.HTTPError as error:
        raise _Fail(HTTP_FAILED.format(code=error.code)) from error
    except TimeoutError as error:
        raise _Fail(TIMED_OUT) from error
    except urlerror.URLError as error:
        if isinstance(error.reason, TimeoutError):
            raise _Fail(TIMED_OUT) from error
        raise _Fail(NO_NETWORK) from error
    except OSError as error:  # a dropped connection, or the disk refusing the archive
        raise _Fail(NO_ROOM if _full(error) else NO_NETWORK) from error
    except http.client.HTTPException as error:  # a response cut short
        raise _Fail(NO_NETWORK) from error


def _full(error: OSError) -> bool:
    return error.errno in {errno.ENOSPC, getattr(errno, "EDQUOT", -1)}


def _limit(pack: Pack) -> int:
    return MAX_TEXTURE_BYTES if pack.textures else MAX_PRESET_BYTES


def _member_path(member: tarfile.TarInfo, pack: Pack) -> tuple[str, str] | None:
    """(relative path below the archive's top folder, bare name) for a member that may be kept, else None. The path
    is checked before the name is taken: no absolute path, no drive, no backslash, no `..` part; regular files only."""
    if not member.isreg():
        return None
    raw = member.name
    if not raw or raw.startswith("/") or "\\" in raw or "\x00" in raw or re.match(r"^[A-Za-z]:", raw):
        return None
    if ".." in raw.split("/"):
        return None
    parts = PurePosixPath(raw).parts
    if len(parts) < 2:
        return None
    name = parts[-1]
    if not (eligible_texture if pack.textures else eligible_name)(name) or member.size > _limit(pack):
        return None
    return "/".join(parts[1:]), name


def _same(name: str) -> str:
    return unicodedata.normalize("NFC", name).casefold()


def scan_archive(stream, pack: Pack, out: Path | None, on_progress=None, folder: Path | None = None) -> dict:
    """Read a pack archive once, in order. Each kept `.milk` member is hashed and, with `out`, written there as
    `<index>.milk`. A name met twice keeps the first in sorted path order (names compared NFC and without regard to
    case, so the folder holds the same set on every file system). Returns the kept members (sorted by path), the
    bytes of every `.milk` member read (what the temporary folder holds; the cap's measure), every entry counted, and
    the manifest digest. Raises `_Fail` past a cap."""
    entries = 0
    total = 0
    seen: list[dict] = []
    try:
        with tarfile.open(fileobj=stream, mode="r|gz") as archive:
            for member in archive:
                _checkpoint()
                entries += 1
                if entries > pack.max_entries:
                    raise _Fail(TOO_LARGE)
                found = _member_path(member, pack)
                if found is None:
                    continue
                rel, name = found
                source = archive.extractfile(member)
                if source is None:
                    continue
                data = source.read(_limit(pack) + 1)
                if len(data) > _limit(pack):
                    continue
                total += len(data)
                if total > pack.max_milk_bytes:
                    raise _Fail(TOO_LARGE)
                item = {"rel": rel, "name": name, "sha": hashlib.sha256(data).hexdigest(), "size": len(data),
                        "tmp": None}
                if out is not None:
                    if folder is not None:
                        _check_room(folder, pack.milk_bytes - total)
                    tmp = out / f"{len(seen)}.milk"
                    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | BINARY, 0o644)
                    with os.fdopen(fd, "wb") as stream_out:
                        stream_out.write(data)
                    item["tmp"] = tmp
                seen.append(item)
                if on_progress is not None:
                    on_progress(len(seen))
    except (tarfile.TarError, EOFError, OSError, ValueError) as error:
        if isinstance(error, OSError) and _full(error):
            raise _Fail(NO_ROOM) from error
        raise _Fail(DAMAGED) from error
    seen.sort(key=lambda item: item["rel"])
    kept: list[dict] = []
    names_taken: set[str] = set()
    for item in seen:
        key = _same(item["name"])
        if key in names_taken:
            continue
        names_taken.add(key)
        kept.append(item)
    manifest = hashlib.sha256()
    for item in kept:
        manifest.update(f"{item['rel']}\x00{item['sha']}\n".encode("utf-8"))
    return {"kept": kept, "milk_bytes": total, "entries": entries,
            "digest": manifest.hexdigest()}


def _publish(source: Path, dest: Path) -> bool:
    """`source` as `dest`, never replacing anything there. True when published, False when the name was taken."""
    try:
        os.link(source, dest)
        return True
    except FileExistsError:
        return False
    except (OSError, NotImplementedError, AttributeError):  # no links on this volume: an exclusive copy
        pass
    try:
        fd = os.open(dest, os.O_WRONLY | os.O_CREAT | os.O_EXCL | BINARY, 0o644)
    except FileExistsError:
        return False
    try:
        with os.fdopen(fd, "wb") as out, open(source, "rb") as src:
            shutil.copyfileobj(src, out, CHUNK)
            out.flush()
            os.fsync(out.fileno())
    except BaseException:
        dest.unlink(missing_ok=True)  # the file this call created, half written
        raise
    return True


def _run(pack_id: str, pack: Pack, folder: Path, temp: Path) -> None:
    state, message = "failed", FAILED
    published = skipped = 0
    verified: dict[str, str] = {}
    to_check: list[tuple[str, str, str]] = []
    things = "εικόνες" if pack.textures else "presets"
    try:
        archive_path = temp / "pack.tar.gz"
        _fetch(pack, folder, archive_path)
        _checkpoint()
        _set(phase="extract", message=PHASE_TEXT["extract"])
        out = temp / "files"
        out.mkdir()
        with open(archive_path, "rb") as stream:
            result = scan_archive(stream, pack, out, folder=folder)
        archive_path.unlink(missing_ok=True)
        if result["digest"] != pack.digest:
            raise _Fail(INTEGRITY)
        _set(phase="publish", message=PHASE_TEXT["publish"])
        target = folder
        if pack.textures:
            target = folder / TEXTURES
            if not _odd(target):
                target.mkdir(exist_ok=True)
        for item in result["kept"]:
            _checkpoint()
            if _odd(folder) or _odd(target):
                raise _Fail(BAD_ROOT)
            name = item["name"]
            category = None if pack.textures else _category(pack, item["rel"])
            if _publish(item["tmp"], target / name):
                published += 1
                if category is not None:
                    verified[name] = category
            else:
                skipped += 1
                if category is not None:
                    to_check.append((name, category, item["sha"]))
            _set(published=published, skipped=skipped)
        if to_check:
            _set(phase="check", message=PHASE_TEXT["check"])
            for name, category, digest in to_check:
                _checkpoint()
                if _odd(folder):
                    raise _Fail(BAD_ROOT)
                try:
                    data = _read(folder, name, True, MAX_PRESET_BYTES, NOT_FOUND)
                except (MilkdropError, OSError):
                    continue
                if hashlib.sha256(data).hexdigest() == digest:
                    verified[name] = category
            _checkpoint()
        state = "done"
        message = f"Προστέθηκαν {published} {things}." + (f" {skipped} υπήρχαν ήδη." if skipped else "")
    except _Stopped:
        state = "stopped"
        message = f"Η λήψη σταμάτησε. Προστέθηκαν {published} {things}."
    except _Fail as reason:
        message = str(reason)
    except OSError as error:
        message = NO_ROOM if _full(error) else FAILED
    except Exception:  # noqa: BLE001  (the card says it failed; the thread must end with a terminal state)
        message = FAILED
    finally:
        try:
            _save_categories(folder, pack_id, verified)
        except Exception:  # noqa: BLE001  (a sidecar write never changes the job's outcome)
            pass
        shutil.rmtree(temp, ignore_errors=True)
        with _lock:  # the end and its status at once; a stop asked for this run never reaches the next one
            if _job is not None:
                _job.update(state=state, phase=None, published=published, skipped=skipped, message=message)
            _stop.clear()


def _remove_stale_temps(folder: Path) -> None:
    """A temporary folder a killed backend left (only this module's own names; nothing runs while it is called)."""
    with os.scandir(folder) as entries:
        stale = [Path(entry.path) for entry in entries
                 if entry.name.startswith(TEMP_PREFIX) and entry.is_dir(follow_symlinks=False)]
    for path in stale:
        shutil.rmtree(path, ignore_errors=True)


def running() -> bool:
    return _thread is not None and _thread.is_alive()


def status() -> dict | None:
    with _lock:
        return None if _job is None else dict(_job)


def start(pack_id: str, settings=None) -> dict:
    """Start one pack's download on its own thread. One at a time; refused without room."""
    global _thread, _job
    pack = PACKS.get(pack_id) if isinstance(pack_id, str) else None
    if pack is None:
        raise MilkdropError(422, UNKNOWN_PACK)
    folder = checked_root(settings)
    with _lock:
        if running():
            raise MilkdropError(409, BUSY)
        try:
            _check_room(folder, pack.archive_bytes + pack.milk_bytes)
        except _Fail as error:
            raise MilkdropError(409, NO_ROOM) from error
        folder = ensure_root(settings)
        _remove_stale_temps(folder)
        temp = Path(tempfile.mkdtemp(prefix=TEMP_PREFIX, dir=folder))
        _stop.clear()
        _job = {"pack": pack_id, "state": "running", "phase": "download", "published": 0, "skipped": 0,
                "bytes": 0, "expected": pack.archive_bytes, "message": PHASE_TEXT["download"]}
        _thread = threading.Thread(target=_run, args=(pack_id, pack, folder, temp), name="milkdrop-download", daemon=True)
        _thread.start()
        return dict(_job)


def stop() -> dict | None:
    """«Διακοπή»: the download ends between chunks, members or files."""
    with _lock:
        if running():
            _stop.set()
        return None if _job is None else dict(_job)


def wait(timeout: float = 30.0) -> None:
    """For tests: until the download thread ends."""
    thread = _thread
    if thread is not None:
        thread.join(timeout)


def forget() -> None:
    """Tests: stop a download, wait for it and forget its status."""
    global _thread, _job
    _stop.set()
    wait()
    with _lock:
        _thread = None
        _job = None
    _stop.clear()


def describe(settings=None) -> dict:
    folder = checked_root(settings)
    preset_names = names(settings)
    texture_count = len(textures(settings))
    saved_favourites = favourites(settings)
    return {
        "folder": str(folder),
        "count": len(preset_names),
        "textures": texture_count,
        "favourites": saved_favourites,
        "eligible_favourite_count": len(set(saved_favourites).intersection(preset_names)),
        "job": status(),
    }
