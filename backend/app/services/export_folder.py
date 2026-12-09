"""The export folder: where exports (M3U8, CSV, Markdown, JSON) and set recordings land.

The desktop app's own folder is the active dataset's `exports/` (`config.Settings.output_path`). In Settings ›
«Σύστημα» › «Διαδρομές» the user may choose another one: it is the `export_dir` key of `desktop-config.json`, read
on every call, so a change takes effect with the next export and needs no restart. The web runner never reads the
key and keeps its configured folder (`CRATEMIND_OUTPUT_DIR`, or its dataset's own).

A folder is refused when it is, lies inside or holds a music folder (exports never land in the source library), lies
inside the app's own data (other than its own export folder, which is the way back), does not exist, or cannot be
written to. Nothing here moves, copies or deletes a file of either folder: earlier exports stay where they were
written. Besides the config key, a choice writes only a hidden check file in the new folder, removed at once (the
macOS privacy prompt, if any, then comes at the choice and not at the first export).
"""
from __future__ import annotations

import json
import tempfile
import threading
from pathlib import Path

from ..config import get_settings
from ..runtime_profile import RuntimeProfile, get_runtime_profile

CONFIG_FILE = "desktop-config.json"
CONFIG_KEY = "export_dir"

NOT_FOUND = "Ο φάκελος δεν βρέθηκε. Διάλεξε έναν φάκελο που υπάρχει."
IS_MUSIC = "Αυτός είναι φάκελος μουσικής της συλλογής. Οι εξαγωγές δεν γράφονται ποτέ στη μουσική σου· διάλεξε άλλον φάκελο."
IN_MUSIC = "Ο φάκελος βρίσκεται μέσα στον φάκελο μουσικής «{music}». Οι εξαγωγές δεν γράφονται ποτέ στη μουσική σου· διάλεξε φάκελο εκτός της συλλογής."
HOLDS_MUSIC = "Ο φάκελος περιέχει τον φάκελο μουσικής «{music}». Διάλεξε φάκελο που δεν περιέχει μουσική της συλλογής."
IN_APP_DATA = "Ο φάκελος ανήκει στα δεδομένα της εφαρμογής (βάση, αντίγραφα ασφαλείας). Διάλεξε άλλον, ή «Προεπιλεγμένος φάκελος» για τον φάκελο εξαγωγών της εφαρμογής."
NOT_WRITABLE = "Η εφαρμογή δεν μπορεί να γράψει σε αυτόν τον φάκελο. Διάλεξε άλλον ή έλεγξε τα δικαιώματά του."
AWAY = ("Ο φάκελος εξαγωγών δεν βρέθηκε: {folder}. Σύνδεσε τον δίσκο του ή διάλεξε άλλον στις Ρυθμίσεις › «Σύστημα» › "
        "«Διαδρομές».")
DESKTOP_ONLY = "Ο φάκελος εξαγωγών αλλάζει μόνο από την εφαρμογή desktop."
FILES_FAILED = ("Η ενέργεια δεν ολοκληρώθηκε: ένα αρχείο ή ένας φάκελος δεν διαβάστηκε ή δεν γράφτηκε. Έλεγξε ότι ο "
                "δίσκος είναι συνδεδεμένος και έχει ελεύθερο χώρο, και δοκίμασε ξανά.")
DIALOG_FAILED = "Το παράθυρο επιλογής φακέλου δεν άνοιξε. Δοκίμασε ξανά."

_lock = threading.Lock()


class ExportFolderError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


def error_text(error: Exception) -> str:
    """A route's words for an OSError or ValueError: the error's own text only when it is already Greek (the desktop
    config's own refusals), else FILES_FAILED, never Python's English («[Errno 28] No space left on device: …»)."""
    text = str(error) if isinstance(error, ValueError) else ""
    return text if any("\u0370" <= ch <= "\u03ff" for ch in text) else FILES_FAILED


def _desktop_root(settings) -> Path | None:
    """The desktop app's data folder (where `desktop-config.json` lives); None for the web runner."""
    if get_runtime_profile() is not RuntimeProfile.DESKTOP_CORE or not settings.dataset_root:
        return None
    return Path(settings.dataset_root).expanduser()


def chosen(settings=None) -> Path | None:
    """The folder chosen in Settings, as stored; None while the app's own folder is in use (and always on the web
    runner). A file that cannot be read, or a value that is not an absolute path, counts as no choice."""
    settings = settings or get_settings()
    root = _desktop_root(settings)
    if root is None:
        return None
    path = root / CONFIG_FILE
    try:
        if not path.is_file() or path.stat().st_size > 512 * 1024:
            return None
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    raw = value.get(CONFIG_KEY) if isinstance(value, dict) else None
    if not isinstance(raw, str) or not raw or len(raw) > 4096 or "\x00" in raw:
        return None
    folder = Path(raw)
    return folder if folder.is_absolute() else None


def current(settings=None) -> Path:
    """The folder exports and recordings go to now: the chosen one, else the configured default."""
    settings = settings or get_settings()
    return chosen(settings) or settings.output_path


def music_folders(settings) -> list[Path]:
    """Every music folder of this device: the connected ones, and each mapped folder whether it is switched on,
    connected or not (a switched-off folder is still the user's music)."""
    from .library_paths import load_path_mappings

    folders = list(settings.roots)
    folders += [Path(mapping.local_prefix) for mapping in load_path_mappings(settings) if mapping.local_prefix]
    return folders


def music_conflict(folder: Path, music: list[Path]) -> str | None:
    """Why `folder` (resolved) may not take exports because of the music folders, in Greek; None when it may."""
    for item in music:
        source = item.resolve()
        if folder == source:
            return IS_MUSIC
        if folder.is_relative_to(source):
            return IN_MUSIC.format(music=item)
        if source.is_relative_to(folder):
            return HOLDS_MUSIC.format(music=item)
    return None


def _writable(folder: Path) -> bool:
    """A hidden file created in the folder and removed at once (never a file that was there)."""
    try:
        with tempfile.TemporaryFile(prefix=".cratemind-check-", dir=folder):
            return True
    except OSError:
        return False


def check(folder: Path, *, music: list[Path], app_data: Path | None) -> str | None:
    """Why `folder` cannot be the export folder, in Greek; None when it can. `folder` is resolved first."""
    if not folder.is_absolute():
        return NOT_FOUND
    try:
        folder = folder.resolve(strict=True)
    except OSError:
        return NOT_FOUND
    if not folder.is_dir():
        return NOT_FOUND
    if reason := music_conflict(folder, music):
        return reason
    if app_data is not None:
        data = app_data.resolve()
        if folder == data or folder.is_relative_to(data):
            return IN_APP_DATA
    if not _writable(folder):
        return NOT_WRITABLE
    return None


def describe(settings=None) -> dict:
    """What Settings shows: the folder in use, the app's own one, whether the user chose it and whether it is there."""
    settings = settings or get_settings()
    custom = chosen(settings)
    default = settings.output_path
    return {"path": str(custom or default), "default_path": str(default), "chosen": custom is not None,
            "available": custom is None or custom.is_dir()}


def _store(root: Path, value: str | None) -> None:
    from ..desktop_runtime.config import _write_lock, read_config
    from ..desktop_runtime.preferences import atomic_json

    # The one lock of every desktop-config.json writer (desktop_runtime/config.patch_config takes it too), so a choice
    # made while the music folders change never drops their change, nor they this key. Order: `_lock`, then this one.
    with _write_lock:
        config = read_config(root)
        if value is None:
            config.pop(CONFIG_KEY, None)
        else:
            config[CONFIG_KEY] = value
        atomic_json(root / CONFIG_FILE, config)


def refuse_while_recording() -> None:
    from . import recorder

    if recorder.active():
        raise ExportFolderError(409, "Γίνεται εγγραφή. Σταμάτησέ την πρώτα και δοκίμασε ξανά.")


def choose(folder: Path, settings=None) -> dict:
    """Keeps `folder` as the export folder after `check`; the app's own folder is stored as no choice. Moves nothing."""
    settings = settings or get_settings()
    root = _desktop_root(settings)
    if root is None:
        raise ExportFolderError(501, DESKTOP_ONLY)
    with _lock:
        refuse_while_recording()
        default = settings.output_path.resolve()
        try:
            resolved = folder.resolve(strict=True) if folder.is_absolute() else None
        except OSError:
            resolved = None
        if resolved is not None and resolved == default:
            _store(root, None)
            return describe(settings)
        if reason := check(folder, music=music_folders(settings), app_data=root):
            raise ExportFolderError(422, reason)
        _store(root, str(folder.resolve()))
    return describe(settings)


def reset(settings=None) -> dict:
    """Back to the app's own folder. Moves nothing: what the chosen folder holds stays there."""
    settings = settings or get_settings()
    root = _desktop_root(settings)
    if root is None:
        raise ExportFolderError(501, DESKTOP_ONLY)
    with _lock:
        refuse_while_recording()
        if chosen(settings) is not None:
            _store(root, None)
    return describe(settings)


def for_reading(settings=None) -> Path:
    """The folder exports and recordings are in now, resolved, for a route that only reads it: nothing is made (the
    app's own folder may not exist yet), and a chosen folder that is away is a 409, never an empty list."""
    settings = settings or get_settings()
    custom = chosen(settings)
    if custom is not None and not custom.is_dir():
        raise ExportFolderError(409, AWAY.format(folder=custom))
    folder = current(settings).resolve()
    if reason := music_conflict(folder, music_folders(settings)):
        raise ExportFolderError(422, reason)
    return folder


def for_writing(settings=None) -> Path:
    """The folder an export or a recording writes into now, resolved. The app's own folder is made when it is not
    there yet; a chosen one never is (a disconnected drive's path must not become a folder on the system disk)."""
    settings = settings or get_settings()
    custom = chosen(settings)
    if custom is not None and not custom.is_dir():
        raise ExportFolderError(409, AWAY.format(folder=custom))
    folder = (custom or settings.output_path).resolve()
    if reason := music_conflict(folder, music_folders(settings)):
        raise ExportFolderError(422, reason)
    if custom is None:
        folder.mkdir(parents=True, exist_ok=True)
    return folder
