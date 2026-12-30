"""Coherent application backups and compatible v2 metadata exports.

A complete backup is a directory containing manifest.json, catalog.sqlite and,
when installed, identity.sqlite. Restore only to an empty isolated directory.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import time
from contextlib import ExitStack, closing, contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from sqlmodel import Session, create_engine, select

from . import mix_backup
from ..models import (
    ArtistProfile,
    DJSet,
    Facet,
    NameDecision,
    PlayEvent,
    SetTrack,
    SetTransition,
    Tag,
    Track,
    TrackDJProfile,
    TrackPairNote,
    TrackTag,
)


def _dump(rows: list[Any]) -> list[dict]:
    return [r.model_dump(mode="json") for r in rows]


def _export_metadata(session: Session) -> dict:
    return {
        "exported_at": datetime.now(UTC).isoformat(),
        "version": 2,
        "tracks": _dump(session.exec(select(Track)).all()),
        "artist_profiles": _dump(session.exec(select(ArtistProfile)).all()),
        "profiles": _dump(session.exec(select(TrackDJProfile)).all()),
        "facets": _dump(session.exec(select(Facet)).all()),
        "tags": _dump(session.exec(select(Tag)).all()),
        "track_tags": _dump(session.exec(select(TrackTag)).all()),
        "sets": _dump(session.exec(select(DJSet)).all()),
        "set_tracks": _dump(session.exec(select(SetTrack)).all()),
        "set_transitions": _dump(session.exec(select(SetTransition)).all()),
        "pair_notes": _dump(session.exec(select(TrackPairNote)).all()),
        "play_events": _dump(session.exec(select(PlayEvent)).all()),
        # «Καθαρά ονόματα»: the owner's answers and corrections (track_names is derived and left out)
        "name_decisions": _dump(session.exec(select(NameDecision)).all()),
    }

_AUTO_IDENTITY = object()
_FILES = {"catalog": "catalog.sqlite", "identity": "identity.sqlite"}


def _connect(path: Path, mode: str = "ro") -> sqlite3.Connection:
    return sqlite3.connect(f"{path.resolve().as_uri()}?mode={mode}", uri=True, timeout=30)


def _sha256(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _integrity(path: Path) -> None:
    with closing(_connect(path)) as connection:
        result = connection.execute("PRAGMA integrity_check").fetchall()
    if result != [("ok",)]:
        raise ValueError(f"SQLite integrity check failed: {path.name}: {result[:3]}")


def _signature(path: Path) -> dict:
    # Capture WAL metadata as well: committed writes may not touch the main file.
    files = []
    for item in (path, Path(str(path) + "-wal")):
        stat = item.stat() if item.exists() else None
        files.append([stat.st_ino, stat.st_size, stat.st_mtime_ns] if stat else None)
    return {"source_token": hashlib.sha256(str(path).encode()).hexdigest(), "files": files}


def _sources(catalog: Path, identity: Path | None | object) -> dict[str, Path]:
    catalog = catalog.expanduser().resolve(strict=True)
    sources = {"catalog": catalog}
    if identity is _AUTO_IDENTITY:
        from .identity_library import database_path

        identity = database_path(catalog)
        required = bool(os.environ.get("CRATEMIND_IDENTITY_DB_PATH"))
    else:
        required = identity is not None
    if identity is not None:
        identity = Path(identity).expanduser().resolve()
        if identity.exists() or required:
            identity = identity.resolve(strict=True)
            if identity == catalog:
                raise ValueError("Catalog and identity must be distinct databases")
            sources["identity"] = identity
    return sources


@contextmanager
def quiesce_writers(catalog_path: Path, *, identity_path=_AUTO_IDENTITY):
    """Reserve both databases in fixed path order; ordinary readers remain usable.

    Use the same boundary for maintenance that must exclude concurrent writers.
    Snapshot readers MUST use separate connections: backing up a connection in
    its own active write transaction can wait forever in sqlite3.backup().
    """
    sources = _sources(Path(catalog_path), identity_path)
    with ExitStack() as stack:
        for path in sorted(sources.values()):
            connection = _connect(path, "rw")
            stack.callback(connection.close)
            connection.execute("BEGIN IMMEDIATE")
            stack.callback(connection.rollback)
        yield sources


def _check_space(directory: Path, byte_count: int) -> None:
    reserve = max(64 * 1024 * 1024, byte_count // 10)
    if shutil.disk_usage(directory).free < byte_count + reserve:
        raise OSError(f"Insufficient free space: need {byte_count + reserve} bytes for backup/restore")


def _fsync(path: Path) -> None:
    # Windows flushes only handles opened for writing (a read-only one gives EBADF); the file is ours and unchanged.
    with path.open("r+b" if os.name == "nt" else "rb") as stream:
        os.fsync(stream.fileno())


def _sync_directory(path: Path) -> None:
    # Windows directory handles cannot be fsynced through os.open. Atomic
    # publication below uses MoveFileExW WRITE_THROUGH on that platform.
    if os.name == "nt":
        return
    descriptor = os.open(path, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def _atomic_replace(staging: Path, destination: Path) -> None:
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes

        move = ctypes.WinDLL("kernel32", use_last_error=True).MoveFileExW
        move.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD]
        move.restype = wintypes.BOOL
        # REPLACE_EXISTING | WRITE_THROUGH: rename completion reaches storage
        # before advancing an exchange pointer or published baseline.
        if not move(str(staging), str(destination), 0x1 | 0x8):
            raise ctypes.WinError(ctypes.get_last_error())
    else:
        os.replace(staging, destination)
    _sync_directory(destination.parent)


def _publish(staging: Path, destination: Path) -> None:
    _atomic_replace(staging, destination)


def verify_backup(bundle: Path, *, deep: bool = True) -> dict:
    """Validate fixed filenames and complete SQLite snapshots.

    deep=True (default; restore, exchange and adoption rely on it) also checks
    SHA-256 and PRAGMA integrity_check. deep=False is a cheap structural check:
    manifest shape, filenames, regular files, sizes and no sidecars.
    """
    bundle = Path(bundle)
    manifest = json.loads((bundle / "manifest.json").read_text(encoding="utf-8"))
    if not isinstance(manifest, dict) or manifest.get("version") != 1:
        raise ValueError("Unsupported backup manifest")
    databases = manifest.get("databases")
    if not isinstance(databases, dict) or set(databases) not in ({"catalog"}, {"catalog", "identity"}):
        raise ValueError("Backup requires catalog and optional identity")
    for name, record in databases.items():
        if not isinstance(record, dict) or record.get("file") != _FILES[name]:
            raise ValueError("Unsafe or unsupported backup filename")
        path = bundle / _FILES[name]
        if path.is_symlink() or not path.is_file():
            raise ValueError("Backup database must be a regular local file")
        if path.stat().st_size != record.get("size"):
            raise ValueError(f"Backup checksum mismatch: {name}")
        if deep and _sha256(path) != record.get("sha256"):
            raise ValueError(f"Backup checksum mismatch: {name}")
        # A published snapshot must stand alone, without unaccounted WAL data.
        if any(Path(str(path) + suffix).exists() for suffix in ("-wal", "-journal")):
            raise ValueError("Backup contains unaccounted SQLite sidecar data")
        if deep:
            _integrity(path)
    if mix_backup.MEMBER in manifest:
        mix_backup.verify(bundle, manifest[mix_backup.MEMBER], deep)
    return manifest


@contextmanager
def backup_root_lock(root: Path, timeout_s: float = 120.0):
    """Exclusive cross-platform lock on root/.backup.lock (same flock/msvcrt
    primitive as DatasetLease, but blocking so writers sharing a root serialize)."""
    root = Path(root)
    root.mkdir(parents=True, exist_ok=True)
    stream = os.fdopen(os.open(root / ".backup.lock", os.O_RDWR | os.O_CREAT, 0o600), "r+b")
    try:
        deadline = time.monotonic() + timeout_s
        while True:
            try:
                if os.name == "nt":
                    import msvcrt
                    stream.seek(0, os.SEEK_END)
                    if stream.tell() == 0:
                        stream.write(b"\0")
                        stream.flush()
                    stream.seek(0)
                    msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except OSError as exc:
                if time.monotonic() >= deadline:
                    raise OSError("Backup directory is in use by another writer") from exc
                time.sleep(0.05)
        try:
            yield
        finally:
            if os.name == "nt":
                import msvcrt
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
    finally:
        stream.close()


def _remove_pending(root: Path) -> None:
    """Delete leftover staging dirs. Caller MUST hold backup_root_lock(root): the
    lock proves no live writer is staging in this root."""
    for leftover in root.glob(".cratemind-pending-*"):
        if leftover.is_dir() and not leftover.is_symlink():
            shutil.rmtree(leftover, ignore_errors=True)


# The bundle names a root's prune never deletes and never counts: the copy taken before the last restore
# (services/restore.py writes it), and, while a requested restore waits for its start, the names in "held"
# (the earlier pin and the bundle to restore). Only the launch backups' folder ever holds this file.
PIN_FILE = "pinned.json"


def pinned_bundles(root: Path) -> list[str]:
    """The pinned bundle's directory name first, then the held ones; empty without a pin. A pin file that
    cannot be read raises OSError, so a damaged file stops the prune instead of letting it delete a pinned copy."""
    path = Path(root) / PIN_FILE
    if not path.exists():
        return []
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        names = [value["bundle"], *value.get("held", [])]
        if value.get("version") != 1 or not all(isinstance(name, str) for name in names):
            raise ValueError("unsupported pin")
    except (ValueError, KeyError, TypeError, AttributeError) as exc:
        raise OSError(f"Unreadable backup pin: {path.name}") from exc
    return names


def pinned_bundle(root: Path) -> str | None:
    """The copy taken before the last restore, or None without a pin."""
    names = pinned_bundles(root)
    return names[0] if names else None


# The copies taken before a write that replaces or deletes the user's work. They are a group of their own: the newest
# `keep` of them, each for WRITE_DAYS, neither count among the launch copies nor are deleted with them, so a removal's
# copy outlives the next days' launches and no such copy pushes a launch copy out. A younger one beyond `keep` is
# deleted (kept, it would take a launch copy's place); an older one is an ordinary copy again.
WRITE_ORIGINS = frozenset({"removal", "file_import", "metadata_import", "vocabulary", "replace_file"})
WRITE_DAYS = 30


def _before_a_write(manifest: dict, now: datetime) -> bool:
    """Whether the bundle is a copy taken before such a write and still young. A date that cannot be read counts as
    young: the group is bounded by `keep` anyway."""
    if manifest.get("origin") not in WRITE_ORIGINS:
        return False
    try:
        made = datetime.fromisoformat(manifest["created_at"])
        return (now - made).total_seconds() <= WRITE_DAYS * 86400
    except (KeyError, TypeError, ValueError):
        return True


def _prune(root: Path, keep: int, protected: Path | None = None, *, now: datetime | None = None) -> None:
    """Keep the newest `keep` complete local bundles (shallow check). `protected`
    is never deleted and counts within the `keep` budget; a pinned or held bundle is never
    deleted and stays outside it, and so do the newest `keep` copies taken before a write
    (`WRITE_ORIGINS`). Caller holds the root lock."""
    protected = Path(protected).resolve() if protected is not None else None
    pinned = set(pinned_bundles(root))
    complete, writes = [], []
    # Never displace the last good companion during retention.
    if protected and verify_backup(protected, deep=False).get("mix_incomplete"):
        return
    now = now or datetime.now(UTC)
    for bundle in sorted(root.glob("cratemind-*")):
        if not bundle.is_dir() or bundle.is_symlink() or bundle.name in pinned:
            continue
        try:
            manifest = verify_backup(bundle, deep=False)
        except (OSError, ValueError, sqlite3.Error):
            continue
        (writes if _before_a_write(manifest, now) else complete).append(bundle)
    for bundle in writes[:max(0, len(writes) - max(1, keep))]:
        if bundle.resolve() != protected:
            shutil.rmtree(bundle)
    others = [bundle for bundle in complete if bundle.resolve() != protected]
    slots = max(0, max(1, keep) - (len(complete) - len(others)))
    for bundle in others[:max(0, len(others) - slots)]:
        shutil.rmtree(bundle)


def reclaim_backups(root: Path, keep: int | None, protected: Path) -> None:
    """Orphan cleanup plus shallow prune. Caller holds backup_root_lock(root)."""
    _remove_pending(root)
    if keep is not None:
        try:
            _prune(root, keep, protected)
        except OSError as exc:
            print(f"CrateMind backup prune failed: {exc}", file=sys.stderr)


def create_backup(
    catalog_path: Path, backup_dir: Path, *, identity_path=_AUTO_IDENTITY,
    keep: int | None = 10, reuse: bool = True, migration_revision: int | None = None,
    timings: dict | None = None, origin: str | None = None,
) -> Path:
    """Publish a verified catalog/identity bundle atomically; reuse unchanged state.

    No prior bundle is pruned before successful publication. Explicit identity
    paths must exist; an absent default sibling is the supported legacy mode.
    The root lock is held from staging through publish and prune. `timings`, if
    given, receives copy/verify/prune seconds. `origin` (what asked for the copy:
    "launch", "upgrade", "conversion", "removal", "pre_restore", "activation", "file_import", "metadata_import", "vocabulary",
    "replace_file") is written into a
    new bundle's manifest for Settings' list; a reused bundle keeps its own.
    """
    root = Path(backup_dir).expanduser().resolve()
    root.mkdir(parents=True, exist_ok=True)
    spent = {"copy": 0.0, "verify": 0.0, "prune": 0.0}
    with backup_root_lock(root):
        mark = time.perf_counter()
        _remove_pending(root)
        spent["prune"] += time.perf_counter() - mark
        with quiesce_writers(catalog_path, identity_path=identity_path) as sources:
            signatures = {name: _signature(path) for name, path in sources.items()}
            previous_bundles = []
            result = None
            # Compare actual log prefixes after staging for explicit backups with logs.
            try:
                has_logs = origin in mix_backup.LOCAL and any(mix_backup.mix_log.files(mix_backup.mix_log.home(sources["catalog"])))
            except (OSError, ValueError, KeyError):
                has_logs = True
            if reuse:
                mark = time.perf_counter()
                for previous in sorted(root.glob("cratemind-*"), reverse=True):
                    if not previous.is_dir() or previous.is_symlink():
                        continue
                    try:
                        manifest = verify_backup(previous, deep=False)
                        if (not has_logs and mix_backup.MEMBER not in manifest and not manifest.get("mix_incomplete")
                                and manifest.get("source_signatures") == signatures):
                            verify_backup(previous)
                            result = previous
                            break
                    except (OSError, ValueError, sqlite3.Error):
                        continue
                    previous_bundles.append((previous, manifest))
                spent["verify"] += time.perf_counter() - mark
            if result is None:
                result = _snapshot(root, sources, signatures, previous_bundles,
                                   migration_revision, spent, origin)
        mark = time.perf_counter()
        reclaim_backups(root, keep, result)
        spent["prune"] += time.perf_counter() - mark
    if timings is not None:
        timings.update(spent)
    return result


def _snapshot(root, sources, signatures, previous_bundles, migration_revision, spent, origin=None) -> Path:
    mark = time.perf_counter()
    sizes = []
    for path in sources.values():
        with closing(_connect(path)) as source:
            sizes.append(source.execute("PRAGMA page_count").fetchone()[0]
                         * source.execute("PRAGMA page_size").fetchone()[0])
    _check_space(root, sum(sizes))
    staging = Path(tempfile.mkdtemp(prefix=".cratemind-pending-", dir=root))
    try:
        databases = {}
        for name, path in sources.items():
            target = staging / _FILES[name]
            with closing(_connect(path)) as source, closing(sqlite3.connect(target)) as destination:
                source.backup(destination)
                destination.execute("PRAGMA journal_mode=DELETE")
            spent["copy"] += time.perf_counter() - mark
            mark = time.perf_counter()
            _integrity(target)
            _fsync(target)
            databases[name] = {"file": target.name, "size": target.stat().st_size,
                               "sha256": _sha256(target)}
            spent["verify"] += time.perf_counter() - mark
            mark = time.perf_counter()
        manifest = {"version": 1, "created_at": datetime.now(UTC).isoformat(),
                    "databases": databases, "source_signatures": signatures,
                    "identity_installed": "identity" in sources}
        if migration_revision is not None:
            manifest["migration_revision"] = migration_revision
        if origin is not None:
            manifest["origin"] = origin
        if origin in mix_backup.LOCAL:
            try:
                companion = mix_backup.snapshot(sources["catalog"], staging)
                if companion:
                    manifest[mix_backup.MEMBER] = companion
                    if companion.get("notes_incomplete"):
                        manifest["mix_incomplete"] = True
                        spent["backup_warning"] = "Δεν αντιγράφηκαν όλοι οι γραπτοί απολογισμοί. Οι καταγραφές μίξης διατηρήθηκαν."
            except (OSError, ValueError, KeyError):
                if origin not in ("launch", "upgrade"):
                    raise
                shutil.rmtree(staging / mix_backup.MEMBER, ignore_errors=True)
                manifest["mix_incomplete"] = True
                spent["backup_warning"] = mix_backup.WARNING
        manifest_path = staging / "manifest.json"
        manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        _fsync(manifest_path)
        spent["copy"] += time.perf_counter() - mark
        mark = time.perf_counter()
        # Every file was integrity- and SHA-checked above; this is the cheap
        # structural re-check of the finished unit.
        verify_backup(staging, deep=False)
        # WAL close/checkpoint/reopen changes file metadata without changing
        # committed content. Compare the coherent standalone snapshots before
        # publishing another large bundle; the stat signature is only a fast
        # path. The old bundle is deep-verified before it is returned; if that
        # fails, the new verified snapshot is published instead.
        for previous, previous_manifest in previous_bundles:
            if (previous_manifest["databases"] == databases and not previous_manifest.get("mix_incomplete")
                    and not manifest.get("mix_incomplete")
                    and previous_manifest.get(mix_backup.MEMBER) == manifest.get(mix_backup.MEMBER)):
                try:
                    verify_backup(previous)
                except (OSError, ValueError, sqlite3.Error):
                    continue
                spent["verify"] += time.perf_counter() - mark
                return previous
        spent["verify"] += time.perf_counter() - mark
        _sync_directory(staging)
        stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ")
        published = root / f"cratemind-{stamp}"
        _publish(staging, published)
        return published
    finally:
        if staging.exists():
            shutil.rmtree(staging)


def restore_backup(bundle: Path, destination: Path, *, local_logs: bool = False) -> Path:
    """Restore into an empty/new isolated directory. Never replace active files."""
    bundle = Path(bundle).resolve()
    destination = Path(destination).expanduser().absolute()
    if destination.is_symlink() or (destination.exists() and
                                    (not destination.is_dir() or any(destination.iterdir()))):
        raise FileExistsError("Restore destination must be a new or empty directory")
    manifest = verify_backup(bundle)
    if mix_backup.MEMBER in manifest and not local_logs:
        raise ValueError("Local mix logs cannot be included in an exchange")
    destination.parent.mkdir(parents=True, exist_ok=True)
    _check_space(destination.parent, sum(record["size"] for record in manifest["databases"].values()) + mix_backup.size(manifest))
    staging = Path(tempfile.mkdtemp(prefix=".cratemind-restore-", dir=destination.parent))
    try:
        for record in manifest["databases"].values():
            shutil.copyfile(bundle / record["file"], staging / record["file"])
            _fsync(staging / record["file"])
        if mix_backup.MEMBER in manifest:
            mix_backup.stage(bundle, staging, manifest[mix_backup.MEMBER])
        shutil.copyfile(bundle / "manifest.json", staging / "manifest.json")
        _fsync(staging / "manifest.json")
        verify_backup(staging)
        _sync_directory(staging)
        _publish(staging, destination)
    finally:
        if staging.exists():
            shutil.rmtree(staging)
    return destination


def export_json(session: Session, dest: Path, overwrite: bool = True) -> Path:
    """Export v2 lists plus a relative companion bundle for full application restore.

    The JSON alone remains a metadata export. Identity decisions are restored
    with restore_backup() from the referenced companion directory.
    """
    dest = Path(dest)
    if dest.exists() and not overwrite:
        raise FileExistsError(f"{dest} exists (pass overwrite=true to replace)")
    database = session.get_bind().url.database
    if not database or database == ":memory:":
        raise ValueError("Complete export requires a file-backed catalog")
    root = dest.with_name(dest.name + ".bundles")
    bundle = create_backup(Path(database), root, keep=None)
    engine = create_engine(f"sqlite:///{bundle / 'catalog.sqlite'}")
    try:
        with Session(engine) as snapshot:
            payload = _export_metadata(snapshot)
    finally:
        engine.dispose()
    payload["application_backup"] = {
        "directory": str(bundle.relative_to(dest.parent.resolve())),
        "format": "cratemind-sqlite-bundle-v1",
        "identity_installed": verify_backup(bundle)["identity_installed"],
        "restore": "restore_backup(companion_directory, empty_destination_directory)",
        "note": "Keep the companion directory with this JSON to restore identity decisions.",
    }
    handle, temporary_name = tempfile.mkstemp(prefix=".export-", dir=dest.parent)
    temporary = Path(temporary_name)
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as stream:
            json.dump(payload, stream, indent=2, default=str)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, dest)
        _sync_directory(dest.parent)
    finally:
        temporary.unlink(missing_ok=True)
    with backup_root_lock(root):
        reclaim_backups(root, 2, bundle)
    return dest


def main() -> None:
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    create = commands.add_parser("create")
    create.add_argument("catalog", type=Path)
    create.add_argument("backup_dir", type=Path)
    create.add_argument("--identity", type=Path, default=_AUTO_IDENTITY)
    restore = commands.add_parser("restore")
    restore.add_argument("bundle", type=Path)
    restore.add_argument("destination", type=Path)
    verify = commands.add_parser("verify")
    verify.add_argument("bundle", type=Path)
    args = parser.parse_args()
    if args.command == "create":
        print(create_backup(args.catalog, args.backup_dir, identity_path=args.identity))
    elif args.command == "restore":
        print(restore_backup(args.bundle, args.destination))
    else:
        print(json.dumps(verify_backup(args.bundle), indent=2))


if __name__ == "__main__":
    main()


class BackupRefused(RuntimeError):
    """No verified copy was made, so the write that asked for it must not start. The message is Greek."""


def backup_before_write(session: Session, origin: str) -> Path:
    """A deep-verified bundle of the open library, for a write that replaces or deletes the user's work.

    Call it before the first change: it ends the session's transaction, so that the request holds no
    connection while the copy runs, and raises BackupRefused when there is no copy to go back to.
    """
    from .. import db as dbmod
    from ..config import get_settings
    from .canonical_library import catalog_session_matches

    settings = get_settings()
    if not catalog_session_matches(session):
        raise BackupRefused("Η αλλαγή γράφεται μόνο στη συλλογή που είναι ανοιχτή. Δεν άλλαξε τίποτα.")
    session.rollback()
    try:
        # Never reuse an unchanged bundle: a reused one keeps its own origin, and only a copy that carries this one is
        # kept as a copy before a write (`WRITE_ORIGINS`).
        bundle = create_backup(settings.db_file, settings.backup_path, keep=settings.backup_keep, reuse=False,
                               migration_revision=dbmod.STARTUP_MIGRATION_REVISION, origin=origin)
        verify_backup(bundle)
    except (OSError, ValueError, sqlite3.Error) as error:
        if isinstance(error, OSError) and str(error).startswith("Insufficient free space"):
            message = "Δεν υπάρχει αρκετός ελεύθερος χώρος για αντίγραφο ασφαλείας. Δεν άλλαξε τίποτα."
        elif isinstance(error, sqlite3.OperationalError) and "locked" in str(error):
            message = ("Η συλλογή είναι απασχολημένη και το αντίγραφο ασφαλείας δεν έγινε. "
                       "Δεν άλλαξε τίποτα· δοκίμασε ξανά σε λίγο.")
        else:
            message = "Το αντίγραφο ασφαλείας δεν έγινε ή δεν επαληθεύτηκε. Δεν άλλαξε τίποτα."
        raise BackupRefused(message) from error
    return bundle
