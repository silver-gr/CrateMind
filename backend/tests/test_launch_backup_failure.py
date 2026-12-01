"""Decision 11 of the v1.0 audit: a launch backup that cannot be made opens the library with a warning, except before a
library upgrade or with a damaged library file, where the start is refused with the reason in words."""
from __future__ import annotations

import errno
import sqlite3
from collections import namedtuple
from contextlib import contextmanager
from pathlib import Path

import pytest

from app.library_exchange.operations import initialize_empty

PROFILES = ["web", "desktop-core"]


class FakeParent:
    def __init__(self):
        self.records = []

    def emit(self, kind, **values):
        self.records.append((kind, values))


@contextmanager
def _launch(monkeypatch, dataset_root: Path, profile: str, parent: FakeParent | None = None):
    """TestClient(create_app()) on a dataset folder; yields (client, launch_phase copy, backup root)."""
    from fastapi.testclient import TestClient

    import app.config as cfg
    import app.db as dbmod
    from app.app_factory import create_app

    for name in ("CRATEMIND_DB_PATH", "CRATEMIND_BACKUP_DIR", "CRATEMIND_OUTPUT_DIR", "CRATEMIND_IDENTITY_DB_PATH"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("CRATEMIND_DATASET_ROOT", str(dataset_root))
    monkeypatch.setenv("CRATEMIND_RUNTIME_PROFILE", profile)
    cfg.get_settings.cache_clear()
    monkeypatch.setattr(dbmod, "_engine", None)
    monkeypatch.setattr(dbmod, "_settings", cfg.get_settings())
    try:
        app = create_app()
        if parent is not None:
            app.state.parent_protocol = parent
        with TestClient(app) as client:
            yield client, dict(dbmod.launch_phase), Path(cfg.get_settings().backup_path).expanduser().resolve()
    finally:
        dbmod.get_engine().dispose()
        monkeypatch.setattr(dbmod, "_engine", None)
        cfg.get_settings.cache_clear()


def _little_space(monkeypatch, free=1024 * 1024):
    """The backup module sees a nearly full disk; nothing else does."""
    import app.services.backup as backup
    usage = namedtuple("usage", "total used free")
    monkeypatch.setattr(backup.shutil, "disk_usage", lambda path: usage(10**12, 10**12 - free, free))


def _bundles(root: Path) -> list[Path]:
    return sorted(p for p in root.glob("cratemind-*") if p.is_dir())


@pytest.mark.parametrize("profile", PROFILES)
def test_a_full_disk_opens_the_library_and_says_why(tmp_path, monkeypatch, profile):
    dataset = initialize_empty(tmp_path / "data")
    with _launch(monkeypatch, dataset.dataset_root, profile) as (client, _, root):
        assert client.get("/api/health").json()["launch_backup_warning"] is None  # a normal launch: nothing to say
        first = _bundles(root)
    assert len(first) == 1
    # The next day the disk is nearly full.
    import json
    manifest = first[0] / "manifest.json"
    data = json.loads(manifest.read_text())
    data["created_at"] = "2020-01-01T00:00:00+00:00"
    manifest.write_text(json.dumps(data))
    _little_space(monkeypatch)
    with _launch(monkeypatch, dataset.dataset_root, profile) as (client, phase, root):
        warning = client.get("/api/health").json()["launch_backup_warning"]
        assert client.get("/api/tracks/count").status_code == 200  # the library works
    assert phase["backup"] == "failed:stale"
    assert warning.startswith("Ο δίσκος δεν έχει αρκετό ελεύθερο χώρο (χρειάζονται περίπου 64 MB).")
    assert "Η βιβλιοθήκη άνοιξε κανονικά" in warning and "Τα προηγούμενα αντίγραφα μένουν όπως ήταν." in warning
    assert _bundles(root) == first  # nothing published, nothing pruned


def test_a_first_launch_without_space_is_refused_since_no_backup_exists_yet(tmp_path, monkeypatch):
    # With no bundle nothing records which startup migration the library last ran under, so an upgrade can't be ruled out.
    import app.db as dbmod
    dataset = initialize_empty(tmp_path / "data")
    _little_space(monkeypatch)
    parent = FakeParent()
    with pytest.raises(dbmod.LaunchRefused) as refused:
        with _launch(monkeypatch, dataset.dataset_root, "desktop-core", parent) as (_, _, root):
            pass
    message = str(refused.value)
    assert message.startswith("Η βιβλιοθήκη δεν άνοιξε: δεν υπάρχει ακόμη κανένα αντίγραφο ασφαλείας της, και το πρώτο "
                              "δεν έγινε: ο δίσκος δεν έχει αρκετό ελεύθερο χώρο")
    assert message.endswith("Ελευθέρωσε χώρο και πάτησε «Επανάληψη εκκίνησης».")
    assert parent.records == [("START_FAILED", {"message": message})]


def _stale_bundle(monkeypatch, dataset_root: Path) -> Path:
    """One good launch, then its bundle made a day old: the next launch must make a new one."""
    import json
    with _launch(monkeypatch, dataset_root, "web") as (_, _, root):
        pass
    manifest = _bundles(root)[0] / "manifest.json"
    data = json.loads(manifest.read_text())
    data["created_at"] = "2020-01-01T00:00:00+00:00"
    manifest.write_text(json.dumps(data))
    return root


@pytest.mark.parametrize("error", [sqlite3.OperationalError("disk I/O error"),
                                   sqlite3.OperationalError("unable to open database file"),
                                   RuntimeError("something new")])
def test_an_unknown_cause_is_refused_and_never_blamed_on_the_backup_folder(tmp_path, monkeypatch, error):
    import app.db as dbmod
    dataset = initialize_empty(tmp_path / "data")
    _stale_bundle(monkeypatch, dataset.dataset_root)

    def fails(*args, **kwargs):
        raise error
    monkeypatch.setattr("app.services.backup.create_backup", fails)
    parent = FakeParent()
    with pytest.raises(dbmod.LaunchRefused) as refused:
        with _launch(monkeypatch, dataset.dataset_root, "desktop-core", parent):
            pass
    message = str(refused.value)
    assert message.startswith("Η βιβλιοθήκη δεν άνοιξε: το αντίγραφο ασφαλείας της εκκίνησης δεν έγινε")
    assert "Η αιτία είναι γραμμένη στο αρχείο καταγραφής." in message and "φάκελος" not in message
    assert parent.records == [("START_FAILED", {"message": message})]


def test_an_unwritable_backup_folder_opens_with_its_reason(tmp_path, monkeypatch):
    dataset = initialize_empty(tmp_path / "data")
    root = _stale_bundle(monkeypatch, dataset.dataset_root)

    def unwritable(*args, **kwargs):
        raise PermissionError(errno.EACCES, "Permission denied", str(root / ".cratemind-pending-x"))
    monkeypatch.setattr("app.services.backup.create_backup", unwritable)
    with _launch(monkeypatch, dataset.dataset_root, "web") as (client, phase, _):
        warning = client.get("/api/health").json()["launch_backup_warning"]
    assert phase["backup"] == "failed:stale"
    assert warning.startswith("Ο φάκελος των αντιγράφων ασφαλείας δεν ήταν διαθέσιμος για εγγραφή. Η βιβλιοθήκη άνοιξε")


@pytest.mark.parametrize("profile", PROFILES)
def test_a_pending_upgrade_never_runs_without_its_backup(tmp_path, monkeypatch, profile):
    import app.db as dbmod
    dataset = initialize_empty(tmp_path / "data")
    _stale_bundle(monkeypatch, dataset.dataset_root)
    _little_space(monkeypatch)
    monkeypatch.setattr(dbmod, "schema_pending", lambda *a: True)
    parent = FakeParent()
    with pytest.raises(dbmod.LaunchRefused) as refused:
        with _launch(monkeypatch, dataset.dataset_root, profile, parent):
            pass
    message = str(refused.value)
    assert message.startswith("Η βιβλιοθήκη χρειάζεται αναβάθμιση για αυτή την έκδοση")
    assert "ο δίσκος δεν έχει αρκετό ελεύθερο χώρο" in message and "Ελευθέρωσε χώρο και πάτησε «Επανάληψη εκκίνησης»." in message
    assert parent.records == [("START_FAILED", {"message": message})]


def test_a_bundle_from_an_older_revision_counts_as_an_upgrade_even_when_stale(tmp_path, monkeypatch):
    import json
    import app.db as dbmod
    dataset = initialize_empty(tmp_path / "data")
    with _launch(monkeypatch, dataset.dataset_root, "web") as (_, _, root):
        pass
    manifest = _bundles(root)[0] / "manifest.json"
    data = json.loads(manifest.read_text())
    data.update(created_at="2020-01-01T00:00:00+00:00", migration_revision=dbmod.STARTUP_MIGRATION_REVISION - 1)
    manifest.write_text(json.dumps(data))
    _little_space(monkeypatch)
    with pytest.raises(dbmod.LaunchRefused, match="αναβάθμιση"):
        with _launch(monkeypatch, dataset.dataset_root, "web"):
            pass


def test_a_damaged_library_is_refused_with_the_reason(tmp_path, monkeypatch):
    import app.db as dbmod
    dataset = initialize_empty(tmp_path / "data")

    def damaged(*args, **kwargs):
        raise ValueError("SQLite integrity check failed: catalog.sqlite: [('row 3 missing from index',)]")
    monkeypatch.setattr("app.services.backup.create_backup", damaged)
    parent = FakeParent()
    with pytest.raises(dbmod.LaunchRefused) as refused:
        with _launch(monkeypatch, dataset.dataset_root, "desktop-core", parent):
            pass
    assert str(refused.value).startswith("Η βιβλιοθήκη δεν άνοιξε: το αρχείο της βιβλιοθήκης φαίνεται κατεστραμμένο.")
    assert parent.records[0][0] == "START_FAILED"


def test_the_owner_can_turn_the_rule_back_to_refusing(tmp_path, monkeypatch):
    import app.db as dbmod
    dataset = initialize_empty(tmp_path / "data")
    _stale_bundle(monkeypatch, dataset.dataset_root)
    _little_space(monkeypatch)
    monkeypatch.setattr(dbmod, "OPEN_WITHOUT_DAILY_BACKUP", False)
    with pytest.raises(dbmod.LaunchRefused, match="^Το σημερινό αντίγραφο ασφαλείας δεν έγινε: ο δίσκος"):
        with _launch(monkeypatch, dataset.dataset_root, "web"):
            pass


@pytest.mark.parametrize("cause, kind", [
    (OSError("Insufficient free space: need 104857600 bytes for backup/restore"), "space"),
    (OSError(errno.ENOSPC, "No space left on device"), "space"),
    (sqlite3.OperationalError("database or disk is full"), "space"),
    (sqlite3.DatabaseError("database disk image is malformed"), "damaged"),
    (sqlite3.DatabaseError("file is not a database"), "damaged"),
    (ValueError("SQLite integrity check failed: identity.sqlite: []"), "damaged"),
    (OSError("Backup directory is in use by another writer"), "busy"),
    (PermissionError(errno.EACCES, "Permission denied", "ROOT/.cratemind-pending-1"), "backup_root"),
    (OSError(errno.EROFS, "Read-only file system", "ROOT/.backup.lock"), "backup_root"),
    (PermissionError(errno.EACCES, "Permission denied", "ELSEWHERE/catalog.sqlite"), "unknown"),
    (PermissionError(errno.EACCES, "Permission denied"), "unknown"),
    (sqlite3.OperationalError("disk I/O error"), "unknown"),
    (sqlite3.OperationalError("unable to open database file"), "unknown"),
    (sqlite3.OperationalError("database is locked"), "unknown"),
    (FileNotFoundError(errno.ENOENT, "No such file or directory", "ROOT/x"), "unknown"),
])
def test_causes_are_told_apart_in_greek(tmp_path, cause, kind):
    import app.db as dbmod
    root = tmp_path / "backups"
    if isinstance(cause, OSError) and cause.filename:
        cause.filename = cause.filename.replace("ROOT", str(root)).replace("ELSEWHERE", str(tmp_path / "data"))
    found, phrase = dbmod._launch_backup_cause(cause, root.resolve())
    assert found == kind
    assert all(not ch.isascii() or not ch.isalpha() or ch in "MB" for ch in phrase), phrase  # Greek only
    if "104857600" in str(cause):
        assert phrase.endswith("(χρειάζονται περίπου 100 MB)")


@pytest.mark.parametrize("error, shown", [
    (ValueError("Η βιβλιοθήκη χρησιμοποιείται ήδη από άλλη εφαρμογή."),
     "Η υπηρεσία CrateMind δεν ξεκίνησε: Η βιβλιοθήκη χρησιμοποιείται ήδη από άλλη εφαρμογή."),
    (OSError(errno.ENOSPC, "No space left on device"), "Η υπηρεσία CrateMind δεν ξεκίνησε: ο δίσκος είναι γεμάτος."),
    (RuntimeError("socket bind failed"), "Η υπηρεσία CrateMind δεν ξεκίνησε. Η αιτία είναι γραμμένη στο αρχείο καταγραφής."),
])
def test_a_failed_desktop_start_tells_the_shell_why_in_greek(monkeypatch, capsys, error, shown):
    import io
    import json
    from app.desktop_runtime import bootstrap, std_handles
    out = io.StringIO()
    monkeypatch.setattr(bootstrap, "load_desktop_init", lambda _stream: {"launch_id": "x"})
    monkeypatch.setattr(std_handles, "isolate_child_std_handles", lambda: True)
    monkeypatch.setattr(bootstrap.sys, "stdout", out)

    def fail(_init, _protocol):
        raise error
    monkeypatch.setattr(bootstrap, "run_server", fail)
    assert bootstrap.main([]) == 1
    records = [json.loads(line) for line in out.getvalue().splitlines()]
    assert records == [{"type": "START_FAILED", "protocol_version": 1, "message": shown}]
    assert "Η υπηρεσία CrateMind δεν ξεκίνησε: " + str(error) in capsys.readouterr().err  # the log keeps the raw text
