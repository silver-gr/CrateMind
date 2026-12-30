"""Restoring a kept backup bundle from the app. This module never imports `app.db` or reads settings.

A bundle holds the catalog and, when the library had one, the identity library: the two are a pair, and a restore
brings back exactly the pair the bundle holds (a bundle without an identity library leaves the restored library
without one). Local bundles can recover missing mix logs, without replacing current ones. Otherwise, the files beside the catalog
(waveform and artwork caches, exports and set recordings) are moved over as they are, and the settings, the music
folders and the AI connection live outside the dataset generation and are not touched. Audio files are never read.

Two steps, on purpose:

`request()` runs while the app is open. It deep-verifies the chosen bundle, takes a fresh verified bundle of the
library as it is now, pins that one (`backup.PIN_FILE`: the prune never deletes or counts it, until a later restore
moves the pin) and writes `restore-intent.json` beside `active.json`. It changes nothing in the library. Until the
swap is made the earlier pin and the chosen bundle are held too (the pin's "held" names), and a restore that is not
made puts the earlier pin back, so only a restore that happened ends the protection of the copy before it.

`carry_out_pending()` runs at the next start, under the dataset lease and before anything opens a database, so no
handle of this process is on the files (the stamp watchers, the engine) and Windows has nothing locked. It never
replaces a live file: the bundle is copied into a NEW dataset generation, checked there, and only then does the
`active.json` pointer move (one atomic replace, the step an exchange import ends in). Until that step the present
library is whole, so a failed or interrupted restore leaves it as it was; the reason is written to
`restore-outcome.json` in Greek for the app to show, and the start goes on. After the step the old generation's other
files move to the new one and its databases (now in the pinned bundle) are removed.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import sqlite3
import sys
import uuid
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

from . import mix_backup
from .active_dataset import ActiveDataset, DatasetConfigurationError, resolve_active_dataset
from .backup import (
    PIN_FILE,
    _check_space,
    _sync_directory,
    backup_root_lock,
    create_backup,
    pinned_bundle,
    restore_backup,
    verify_backup,
)

INTENT = "restore-intent.json"
OUTCOME = "restore-outcome.json"
# create_backup's own directory names: "cratemind-" and a UTC stamp to the microsecond.
BUNDLE_NAME = re.compile(r"cratemind-\d{8}T\d{12}Z")
ORIGINS = ("launch", "upgrade", "conversion", "removal", "pre_restore", "activation", "file_import", "metadata_import",
           "vocabulary", "replace_file")
# Not carried to the restored generation: the databases with their SQLite sidecars, and what belongs to them.
_NOT_CARRIED = re.compile(r"(catalog|identity|identity\.absent)\.sqlite(-wal|-shm|-journal)?|exchange-state\.json|manifest\.json")
# Derived from the library that is being replaced: the names run's record and the decks' last state.
_DROPPED_CACHE = ("names-run.json", "deck-rescue.json")

NOT_FOUND = "Το αντίγραφο ασφαλείας δεν βρέθηκε."
DAMAGED = "Το αντίγραφο αυτό είναι κατεστραμμένο ή ελλιπές και δεν μπορεί να επαναφερθεί."
NO_SPACE = "Δεν υπάρχει αρκετός ελεύθερος χώρος στον δίσκο για την επαναφορά."
NO_COPY = "Δεν έγινε το αντίγραφο ασφαλείας της σημερινής συλλογής, οπότε η επαναφορά δεν προχώρησε."
ALREADY_PENDING = "Περιμένει ήδη μια επαναφορά. Κλείσε και άνοιξε ξανά το CrateMind για να ολοκληρωθεί."
CHANGED = "Η συλλογή άλλαξε από τότε που ζήτησες την επαναφορά."
INCOMPATIBLE = "Το αντίγραφο δεν ταιριάζει με αυτή την έκδοση του CrateMind."
FAILED = "Η επαναφορά σταμάτησε από σφάλμα."


class RestoreError(Exception):
    """A refusal with its Greek sentence. Nothing in the library has changed when it is raised."""

    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


def _atomic_json(path: Path, value: dict) -> None:
    from ..library_exchange.state import atomic_json

    atomic_json(path, value)


def _read(path: Path) -> dict | None:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return value if isinstance(value, dict) and value.get("version") == 1 else None


def _backups(root: Path) -> Path:
    return root / "backups"


def _bundle(root: Path, name: object) -> Path:
    """A kept bundle by its directory name; never a path from the caller."""
    if not isinstance(name, str) or not BUNDLE_NAME.fullmatch(name):
        raise RestoreError(404, NOT_FOUND)
    bundle = _backups(root) / name
    if bundle.is_symlink() or not bundle.is_dir():
        raise RestoreError(404, NOT_FOUND)
    return bundle


def _pinned(backups: Path) -> str | None:
    try:
        return pinned_bundle(backups)
    except OSError:
        return None


def _track_count(catalog: Path) -> int | None:
    # immutable=1: SQLite creates no lock or journal file, so reading never leaves a sidecar in a bundle.
    try:
        with closing(sqlite3.connect(f"{catalog.resolve().as_uri()}?mode=ro&immutable=1", uri=True)) as db:
            return int(db.execute("SELECT count(*) FROM tracks").fetchone()[0])
    except (sqlite3.Error, OSError, TypeError, ValueError):
        return None


def list_bundles(root: Path) -> list[dict]:
    """The complete kept bundles, newest first (a shallow check each: shape, file names, sizes)."""
    backups = _backups(Path(root))
    pinned = _pinned(backups)
    found = []
    for bundle in sorted(backups.glob("cratemind-*"), reverse=True):
        if not BUNDLE_NAME.fullmatch(bundle.name) or bundle.is_symlink() or not bundle.is_dir():
            continue
        try:
            manifest = verify_backup(bundle, deep=False)
            created = datetime.fromisoformat(manifest["created_at"])
            size = sum(record["size"] for record in manifest["databases"].values()) + mix_backup.size(manifest)
        except (OSError, ValueError, KeyError, TypeError):
            continue
        origin = manifest.get("origin")
        found.append({
            "name": bundle.name, "created_at": created.isoformat(),
            "origin": origin if origin in ORIGINS else None, "size": size,
            "tracks": _track_count(bundle / "catalog.sqlite"),
            "identity": "identity" in manifest["databases"], "kept": bundle.name == pinned,
        })
    return found


def pending(root: Path) -> dict | None:
    """The restore that waits for the next start, as the app shows it."""
    intent = _read(Path(root) / INTENT)
    if intent is None:
        return None
    return {key: intent.get(key) for key in ("bundle", "bundle_created_at", "requested_at", "kept")}


def outcome(root: Path) -> dict | None:
    """What the last start did with a requested restore, until the app dismisses it."""
    value = _read(Path(root) / OUTCOME)
    if value is None or type(value.get("ok")) is not bool:
        return None
    return {key: value.get(key) for key in ("ok", "at", "bundle", "bundle_created_at", "kept", "reason", "left", "old_folder", "mix_notice")}


def clear_outcome(root: Path) -> None:
    (Path(root) / OUTCOME).unlink(missing_ok=True)


def pin_unreadable(root: Path) -> bool:
    """The pin file is damaged: no prune deletes anything until it is removed or a restore rewrites it."""
    try:
        pinned_bundle(_backups(Path(root)))
    except OSError:
        return True
    return False


def _pin(backups: Path, name: str | None, held: tuple = ()) -> None:
    """Pin `name` (None: no pin). `held` are kept from the prune as well, until the pin is next written."""
    with backup_root_lock(backups):
        if name is None:
            (backups / PIN_FILE).unlink(missing_ok=True)
            return
        also = sorted({other for other in held if isinstance(other, str) and other != name})
        _atomic_json(backups / PIN_FILE, {"version": 1, "bundle": name, "reason": "pre_restore",
                                          **({"held": also} if also else {})})


def _pin_back(backups: Path, intent: dict) -> None:
    """A restore that was not made: the pin is the one from before its request again."""
    previous = intent.get("previous_pin")
    if "previous_pin" not in intent or not (previous is None or (isinstance(previous, str) and BUNDLE_NAME.fullmatch(previous))):
        return
    try:
        _pin(backups, previous)
    except OSError as error:  # the held names then stay protected, which deletes nothing
        print(f"CrateMind restore: the pin was not put back ({type(error).__name__}).", file=sys.stderr, flush=True)


def _keep_present(root: Path, dataset: ActiveDataset, held: tuple = ()) -> Path:
    """A deep-verified bundle of the library as it is now, pinned. An unchanged library reuses its newest bundle."""
    backups = _backups(root)
    try:
        kept = create_backup(dataset.catalog_path, backups, identity_path=dataset.identity_path,
                             keep=None, reuse=True, origin="pre_restore")
        _pin(backups, kept.name, held)
    except OSError as error:
        raise RestoreError(507 if str(error).startswith("Insufficient free space") else 503,
                           NO_SPACE if str(error).startswith("Insufficient free space") else NO_COPY) from error
    except (ValueError, sqlite3.Error) as error:
        raise RestoreError(503, NO_COPY) from error
    return kept


def _verified(bundle: Path) -> dict:
    try:
        return verify_backup(bundle)
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error) as error:
        raise RestoreError(409, DAMAGED) from error


def _room(root: Path, manifest: dict) -> None:
    try:
        _check_space(root / "datasets", sum(record["size"] for record in manifest["databases"].values()) + mix_backup.size(manifest))
    except OSError as error:
        raise RestoreError(507, NO_SPACE) from error


def request(root: Path, name: str) -> dict:
    """Check the bundle, keep the present library, and leave the intent for the next start. Reads the library only."""
    root = Path(root).resolve()
    bundle = _bundle(root, name)
    if (root / INTENT).exists():
        raise RestoreError(409, ALREADY_PENDING)
    dataset = resolve_active_dataset(root)
    if (dataset.generation_dir / mix_backup.MARKER).exists():
        raise RestoreError(409, ALREADY_PENDING)
    manifest = _verified(bundle)
    _room(root, manifest)
    previous = _pinned(_backups(root))
    kept = _keep_present(root, dataset, (previous, bundle.name))
    try:
        _room(root, manifest)  # again: the copy of today took room the start-up needs for the swap
    except RestoreError:
        _pin_back(_backups(root), {"previous_pin": previous})
        raise
    _atomic_json(root / INTENT, {
        "version": 1, "bundle": bundle.name, "bundle_created_at": manifest["created_at"],
        "generation": dataset.generation, "kept": kept.name, "previous_pin": previous,
        "requested_at": datetime.now(UTC).isoformat(),
    })
    return pending(root)


def _carry_files(old: Path, new: Path) -> list[str]:
    """Move what stood beside the old databases into the restored generation. Returns the names left behind."""
    left = []
    for entry in sorted(old.iterdir()):
        if (entry.name in (mix_backup.MEMBER, mix_backup.MARKER) or _NOT_CARRIED.fullmatch(entry.name)
                or (new / entry.name).exists()):
            continue
        try:
            os.replace(entry, new / entry.name)
        except OSError:
            left.append(entry.name)
    for name in _DROPPED_CACHE:
        try:
            (new / "cache" / name).unlink(missing_ok=True)
        except OSError:
            pass
    return left


def _recover_mix(dataset: ActiveDataset) -> tuple[str | None, bool]:
    try:
        return mix_backup.recover(dataset), True
    except (OSError, ValueError, TypeError, KeyError):
        return "Εκκρεμεί η επαναφορά καταγραφών μίξης. Θα συνεχιστεί στο επόμενο άνοιγμα.", False


def _finish(root: Path, intent: dict, dataset: ActiveDataset) -> dict:
    """After the pointer moved: carry the other files over, then remove the old databases the pinned bundle holds."""
    old = root / "datasets" / str(intent.get("generation"))
    notice, recovered = _recover_mix(dataset)
    try:
        if recovered and isinstance(intent.get("kept"), str):
            _pin(_backups(root), intent["kept"])  # the restore is made: nothing else is held any more
    except OSError:
        pass  # the held names stay protected, which deletes nothing
    left: list[str] = []
    whole = False  # True once the old folder holds nothing of the user's any more
    try:
        if old.is_dir() and old.resolve() != dataset.generation_dir:
            left = _carry_files(old, dataset.generation_dir)
            try:
                verify_backup(_backups(root) / str(intent.get("kept")), deep=False)
                whole = not left
            except (OSError, ValueError, KeyError, TypeError):
                pass  # without the kept copy the old databases are the only one: they stay
            if whole:
                for entry in old.iterdir():
                    if _NOT_CARRIED.fullmatch(entry.name) and entry.is_file():
                        entry.unlink(missing_ok=True)
                try:
                    old.rmdir()
                except OSError:
                    pass  # something unexpected is still inside: it stays
        else:
            whole = True
    except OSError as error:
        # The restore itself is made (the pointer moved); only the tidying stopped. Nothing is deleted on this path.
        print(f"CrateMind restore: the old folder was not tidied ({type(error).__name__}).", file=sys.stderr, flush=True)
        whole = False
    return {"version": 1, "ok": True, "at": datetime.now(UTC).isoformat(), "bundle": intent.get("bundle"),
            "bundle_created_at": intent.get("bundle_created_at"), "kept": intent.get("kept"),
            "mix_notice": notice, "left": left, "old_folder": str(old) if left or (not whole and old.is_dir() and not _only_databases(old)) else None}


def _only_databases(folder: Path) -> bool:
    try:
        return all(_NOT_CARRIED.fullmatch(entry.name) for entry in folder.iterdir())
    except OSError:
        return False


def _carry_out(root: Path, intent: dict) -> dict:
    from ..library_exchange.operations import _pointer, _schema_initialize
    from ..library_exchange.state import load_state
    from .schema_contract import validate_schema_compatibility

    marker = root / INTENT
    try:
        dataset = resolve_active_dataset(root)
    except DatasetConfigurationError as error:
        raise RestoreError(409, CHANGED) from error
    started = intent.get("new_generation")
    if isinstance(started, str) and dataset.generation == started:
        return _finish(root, intent, dataset)  # an earlier start moved the pointer and stopped before the end
    if dataset.generation != intent.get("generation"):
        raise RestoreError(409, CHANGED)
    if isinstance(started, str) and re.fullmatch(r"[a-f0-9]{32}", started):
        shutil.rmtree(root / "datasets" / started, ignore_errors=True)  # half-built by an interrupted start
    bundle = _bundle(root, intent.get("bundle"))
    manifest = _verified(bundle)
    _room(root, manifest)
    # Again, at the last moment: whatever was written after the request is in the copy the user can go back to.
    kept = _keep_present(root, dataset, (intent.get("previous_pin"), bundle.name))
    for leftover in (root / "datasets").glob(".cratemind-restore-*"):  # the staging copy of a start that was killed
        if leftover.is_dir() and not leftover.is_symlink():
            shutil.rmtree(leftover, ignore_errors=True)
    generation = uuid.uuid4().hex
    directory = root / "datasets" / generation
    intent = {**intent, "new_generation": generation, "kept": kept.name}
    _atomic_json(marker, intent)
    try:
        try:
            if mix_backup.MEMBER in manifest:
                restore_backup(bundle, directory, local_logs=True)
                _atomic_json(directory / mix_backup.MARKER, {"version": 1, "generation": generation, "bundle": bundle.name,
                             "member": manifest[mix_backup.MEMBER], "kept": kept.name})
            else:
                restore_backup(bundle, directory)
        except OSError as error:
            raise RestoreError(507 if str(error).startswith("Insufficient free space") else 500,
                               NO_SPACE if str(error).startswith("Insufficient free space") else FAILED) from error
        catalog = directory / "catalog.sqlite"
        identity = directory / "identity.sqlite" if "identity" in manifest["databases"] else None
        try:
            # The additive upgrade an older bundle needs, on the private copy, as an exchange import does.
            _schema_initialize(catalog, identity)
            validate_schema_compatibility(catalog, identity)
        except (ValueError, sqlite3.Error) as error:
            raise RestoreError(409, INCOMPATIBLE) from error
        # The exchange history stays this library's own: lineage, last exported snapshot, music folders.
        _atomic_json(directory / "exchange-state.json", load_state(dataset.exchange_state_path))
        _sync_directory(directory)
    except BaseException:
        shutil.rmtree(directory, ignore_errors=True)
        raise
    _pointer(root, generation, identity is not None)  # the one step that changes which library is open
    _sync_directory(root)
    return _finish(root, intent, resolve_active_dataset(root))


def _pointer_moved(root: Path, marker: Path) -> bool:
    started = (_read(marker) or {}).get("new_generation")
    try:
        return isinstance(started, str) and resolve_active_dataset(root).generation == started
    except DatasetConfigurationError:
        return False


def carry_out_pending(root: Path | str) -> dict | None:
    """Carry out a requested restore. The caller holds the dataset lease and has opened no database yet.

    Never raises: a restore that cannot be made leaves the present library as it was, records why, and lets the
    start go on. Returns the outcome it wrote, or None when nothing was pending.
    """
    root = Path(root).resolve()
    marker = root / INTENT
    if not marker.exists():
        try:
            active = resolve_active_dataset(root)
            record = _read(active.generation_dir / mix_backup.MARKER)
            if record and record.get("generation") == active.generation:
                notice, recovered = _recover_mix(active)
                if recovered and BUNDLE_NAME.fullmatch(str(record.get("kept"))):
                    _pin(_backups(root), record["kept"])
                result = {"version": 1, "ok": True, "bundle": record["bundle"], "mix_notice": notice, "kept": record["kept"]}
                _atomic_json(root / OUTCOME, result)
                return result
        except (OSError, ValueError, KeyError, TypeError):
            pass
        return None
    intent = _read(marker) or {}
    try:
        if not intent:
            raise RestoreError(500, FAILED)  # the request's own file cannot be read
        result = _carry_out(root, intent)
    except RestoreError as error:
        result = {"reason": error.detail}
    except Exception as error:  # the start must go on whatever failed
        print(f"CrateMind restore failed: {type(error).__name__}: {error}", file=sys.stderr, flush=True)
        result = {"reason": FAILED}
    if "ok" not in result and _pointer_moved(root, marker):
        # Never "the library is as it was" once the restored generation is the open one.
        latest = _read(marker) or intent
        result = {"version": 1, "ok": True, "at": datetime.now(UTC).isoformat(), "bundle": latest.get("bundle"),
                  "bundle_created_at": latest.get("bundle_created_at"), "kept": latest.get("kept"), "left": [],
                  "old_folder": str(root / "datasets" / str(latest.get("generation")))}
    if "ok" not in result:
        _pin_back(_backups(root), intent)
        result = {"version": 1, "ok": False, "at": datetime.now(UTC).isoformat(), "bundle": intent.get("bundle"),
                  "bundle_created_at": intent.get("bundle_created_at"), "kept": intent.get("kept"), **result}
    try:
        _atomic_json(root / OUTCOME, result)
        marker.unlink(missing_ok=True)
        _sync_directory(root)
    except OSError as error:
        print(f"CrateMind restore: the outcome was not recorded ({type(error).__name__}).", file=sys.stderr, flush=True)
    return result
