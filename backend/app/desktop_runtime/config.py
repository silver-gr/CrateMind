"""Explicit desktop configuration, never discovery of a source checkout/.env."""
from __future__ import annotations

import json
import os
import sqlite3
import sys
import threading
import uuid
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path

from .preferences import atomic_json


@dataclass(frozen=True)
class DesktopPaths:
    app_data: Path
    resources: Path
    frontend: Path
    config: Path


def read_config(root: Path) -> dict:
    path = root / "desktop-config.json"
    if not path.exists():
        value = {"version": 1, "revision": "initial", "library_roots": []}
    else:
        if path.stat().st_size > 512 * 1024:
            raise ValueError("Το αρχείο ρυθμίσεων είναι πολύ μεγάλο.")
        value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict) or value.get("version") != 1:
        raise ValueError("Μη συμβατή έκδοση ρυθμίσεων.")
    from ..services.library_paths import parse_mappings, reconcile_mappings
    scans = value.get("scan_roots", [])
    if not isinstance(scans, list) or any(not isinstance(path, str) for path in scans):
        raise ValueError("Μη έγκυροι φάκελοι σάρωσης.")
    if (root / "active.json").is_file():
        from ..services.active_dataset import resolve_active_dataset
        from ..library_exchange.state import load_state
        dataset = resolve_active_dataset(root)
        logical_roots = load_state(dataset.exchange_state_path)["logical_roots"]
        from dataclasses import asdict
        prior = list(parse_mappings(value))
        for item in value.get("inactive_library_roots", []):
            prior.extend(parse_mappings({"library_roots": [item]}))
        current = list(reconcile_mappings(prior, logical_roots))
        # Preserve previous local bindings for a deliberate generation rollback.
        inactive = [asdict(item) for item in prior if item not in current]
        value["inactive_library_roots"] = list({json.dumps(item, sort_keys=True): item for item in inactive}.values())
        value["library_roots"] = [asdict(item) for item in current]
    parse_mappings(value)
    return value


_write_lock = threading.Lock()


def restart_needed(patch: dict) -> bool:
    """The music folders are fixed in the backend's environment at process start, so a change to them restarts the
    app. The skipped subfolders (`scan_skips`) are read afresh by every scan and need none."""
    return "library_roots" in patch


def _below(path: str, root) -> bool:
    """Whether a stored path lies in this music folder (`root` is a LibraryRootMapping)."""
    from ..services.library_paths import _logical
    try:
        return _logical(path, root.logical_flavor).is_relative_to(_logical(root.logical_prefix, root.logical_flavor))
    except ValueError:
        return False


def _scanned(value: dict) -> dict[str, list[str]]:
    """Per music folder, the part of it a scan reads, as this device names it: only for a folder that `scan_roots`
    narrows (a collection that was brought over from the web app is mapped by its whole drive)."""
    from ..services.library_paths import _logical, parse_mappings
    found: dict[str, list[str]] = {}
    for root in parse_mappings(value) if value.get("scan_roots") else ():
        prefix = _logical(root.logical_prefix, root.logical_flavor)
        local = root.local_prefix or root.logical_prefix
        parts = [str(Path(local).joinpath(*_logical(path, root.logical_flavor).relative_to(prefix).parts))
                 for path in value.get("scan_roots", []) if _below(path, root)]
        if parts and parts != [local]:
            found[root.root_key] = parts
    return found


def view(value: dict) -> dict:
    """What GET and PATCH /api/desktop/config answer: the folders, what a scan reads of them where that is less, and
    the skips of the folders that are there."""
    from ..services import scan_skips
    keys = {entry["root_key"] for entry in value.get("library_roots", []) if isinstance(entry, dict)}
    return {**{key: value[key] for key in ("version", "revision", "library_roots")}, "scanned": _scanned(value),
            scan_skips.KEY: scan_skips.lenient(value.get(scan_skips.KEY), keys)}


def _forget_roots(value: dict, descriptors: dict[str, dict], catalog: Path) -> None:
    """Drop from the collection every music folder the patch left out. Only one that holds no track can go: a track
    would lose the folder that says where its file is. Changes `value` and `descriptors`; writes nothing."""
    from ..services import scan_skips
    from ..services.library_paths import LibraryRootMapping
    kept = {entry["root_key"] for entry in value["library_roots"]}
    gone = [LibraryRootMapping(**entry) for key, entry in descriptors.items() if key not in kept]
    if not gone:
        return
    with closing(sqlite3.connect(f"{catalog.resolve().as_uri()}?mode=ro", uri=True)) as db:
        paths = [row[0] for row in db.execute("SELECT absolute_path FROM tracks")]
    for root in gone:
        if held := sum(_below(path, root) for path in paths):
            raise ValueError(f"Ο φάκελος {root.logical_prefix} έχει ακόμη "
                             + ("1 κομμάτι" if held == 1 else f"{held} κομμάτια") + " στη συλλογή. Αφαίρεσέ τα πρώτα.")
        descriptors.pop(root.root_key)
        if "scan_roots" in value:
            value["scan_roots"] = [path for path in value["scan_roots"] if not _below(path, root)]
        if isinstance(value.get(scan_skips.KEY), dict):
            value[scan_skips.KEY] = {key: skips for key, skips in value[scan_skips.KEY].items() if key != root.root_key}


def patch_config(root: Path, patch: dict) -> dict:
    from ..services import scan_skips
    if set(patch) - {"library_roots", scan_skips.KEY}:
        raise ValueError("Μη αναγνωρίσιμη ρύθμιση εφαρμογής.")
    if set(patch) == {scan_skips.KEY}:
        # Only the skips: no dataset state changes, so no maintenance (a running scan would refuse it) and no restart.
        with _write_lock:
            value = read_config(root)
            keys = {entry["root_key"] for entry in value["library_roots"]}
            value[scan_skips.KEY] = scan_skips.clean(patch[scan_skips.KEY], keys)
            atomic_json(root / "desktop-config.json", value)
        return value
    from ..services.library_paths import parse_mappings
    from ..services.dataset_access import maintenance_coordinator
    from ..services.active_dataset import resolve_active_dataset
    from ..library_exchange.state import load_state
    with _write_lock, maintenance_coordinator.enter_maintenance(timeout_s=1):
        # Read under the lock, so a skips-only PATCH that lands meanwhile is not written over.
        value = {**read_config(root), **patch, "revision": uuid.uuid4().hex}
        parse_mappings(value)
        if scan_skips.KEY in patch:
            value[scan_skips.KEY] = scan_skips.clean(patch[scan_skips.KEY], {entry.root_key for entry in parse_mappings(value)})
        dataset = resolve_active_dataset(root)
        state = load_state(dataset.exchange_state_path)
        descriptors = {entry["root_key"]: entry for entry in state["logical_roots"]}
        _forget_roots(value, descriptors, dataset.catalog_path)
        for entry in value["library_roots"]:
            descriptor = {key: entry[key] for key in ("root_key", "logical_prefix", "logical_flavor")}
            if entry["root_key"] in descriptors and descriptors[entry["root_key"]] != descriptor:
                raise ValueError("Η λογική ταυτότητα υπάρχοντος φακέλου δεν μπορεί να αλλάξει.")
            if "scan_roots" in value and entry["root_key"] not in descriptors:
                value["scan_roots"].append(entry["logical_prefix"])
            descriptors[entry["root_key"]] = descriptor
        updated = list(descriptors.values())
        if updated != state["logical_roots"]:
            atomic_json(dataset.exchange_state_path, {**state, "logical_roots": updated})
        atomic_json(root / "desktop-config.json", value)
    return value


def resolve_desktop_paths(init: dict) -> DesktopPaths:
    root = Path(init["paths"]["app_data"]).resolve()
    resources = Path(init["paths"]["resources"]).resolve(strict=True)
    root.mkdir(parents=True, exist_ok=True)
    if root == resources or root.is_relative_to(resources):
        raise ValueError("Η συλλογή δεν μπορεί να αποθηκευτεί στους πόρους της εφαρμογής.")
    for name in ("logs", "backups", "exports", "exchange", "datasets"):
        (root / name).mkdir(exist_ok=True)
    return DesktopPaths(root, resources, resources / "frontend", root / "desktop-config.json")


def configure_environment(init: dict, paths: DesktopPaths) -> None:
    # Never inherit development credentials or a checkout's DB path.
    for key in list(os.environ):
        if key.startswith("CRATEMIND_"):
            del os.environ[key]
    os.environ.update({
        "CRATEMIND_RUNTIME_PROFILE": "desktop-core",
        "CRATEMIND_DATASET_ROOT": str(paths.app_data),
        "CRATEMIND_PATH_MAPPINGS_FILE": str(paths.config),
        "CRATEMIND_RECCOBEATS_ENABLED": "false",
        "CRATEMIND_GETSONGBPM_ENABLED": "false",
        "CRATEMIND_CYANITE_ENABLED": "false",
        "CRATEMIND_ESSENTIA_ENABLED": "false",
        # Spawned analysis children log here (child_diagnostics.install).
        "CRATEMIND_CHILD_LOG_DIR": str(paths.app_data / "logs"),
    })
    for name, value in init["tools"].items():
        if name in {"ffmpeg", "ffprobe", "fpcalc"}:
            os.environ[f"CRATEMIND_{name.upper()}_PATH"] = value
    # The LLM connection lives in its own user-only file (services/llm_config.py), never in
    # this config or the environment; an older config's values move there once.
    from ..services.llm_config import migrate_desktop_config
    try:
        migrate_desktop_config(paths.app_data)
    except OSError as exc:
        print(f"CrateMind: LLM settings were not moved ({type(exc).__name__}).", file=sys.stderr, flush=True)
    config = read_config(paths.app_data)
    atomic_json(paths.config, config)
    os.environ["CRATEMIND_SCAN_ROOTS"] = json.dumps(config.get("scan_roots", []))
    # Identity matching's optional Likes-download album (config.Settings.likes_album): set by hand in this file.
    if isinstance(config.get("likes_album"), str) and config["likes_album"]:
        os.environ["CRATEMIND_LIKES_ALBUM"] = config["likes_album"]
