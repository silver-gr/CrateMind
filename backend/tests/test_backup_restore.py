"""Restoring a kept backup from the app: the request, the start-up swap, the pinned copy and the routes.

Every dataset here is built by hand under tmp_path (`initialize_empty`, rows written with sqlite3); no audio file,
no real library and no djay file is opened.
"""
from __future__ import annotations

import json
import shutil
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.config as cfg
import app.db as dbmod
from app.library_exchange import operations as exchange
from app.services import backup, restore
from app.services.active_dataset import resolve_active_dataset
from app.services.schema_contract import load_schema_contract


# ---- hand-built datasets --------------------------------------------------------------------------------------

def _tags(catalog: Path) -> set[str]:
    with closing(sqlite3.connect(catalog)) as db:
        return {name for (name,) in db.execute("SELECT name FROM tags")}


def _add_tag(root: Path, name: str) -> None:
    with closing(sqlite3.connect(resolve_active_dataset(root).catalog_path)) as db, db:
        db.execute("INSERT INTO tags(name) VALUES(?)", (name,))


def _bundle(root: Path, origin: str = "launch") -> Path:
    dataset = resolve_active_dataset(root)
    return backup.create_backup(dataset.catalog_path, root / "backups", identity_path=dataset.identity_path,
                                keep=None, reuse=False, origin=origin)


def _bundles(root: Path) -> list[str]:
    return sorted(path.name for path in (root / "backups").glob("cratemind-*"))


@pytest.fixture
def library(tmp_path):
    """A dataset with the tag «πριν», one bundle of that state, then the tag «μετά» and files beside the catalog."""
    root = tmp_path / "app-data"
    dataset = exchange.initialize_empty(root)
    _add_tag(root, "πριν")
    old = _bundle(root)
    _add_tag(root, "μετά")
    beside = dataset.generation_dir
    (beside / "cache" / "waveforms").mkdir(parents=True)
    (beside / "cache" / "waveforms" / "1-detail-v2.bin").write_bytes(b"wave")
    (beside / "cache" / "names-run.json").write_text("{}")
    (beside / "cache" / "deck-rescue.json").write_text("{}")
    (beside / "exports").mkdir()
    (beside / "exports" / "CrateMind set.wav").write_bytes(b"RIFF")
    return root, old


def _generations(root: Path) -> list[str]:
    return sorted(path.name for path in (root / "datasets").iterdir())


# ---- the request ----------------------------------------------------------------------------------------------

def test_request_checks_keeps_and_changes_nothing(library):
    root, old = library
    before = resolve_active_dataset(root)
    waiting = restore.request(root, old.name)
    assert waiting["bundle"] == old.name and restore.pending(root) == waiting
    # The library is exactly as it was: same generation, same rows.
    assert resolve_active_dataset(root) == before and _tags(before.catalog_path) == {"πριν", "μετά"}
    # A fresh, deep-verified bundle of the present state exists and is the pinned one.
    kept = root / "backups" / waiting["kept"]
    assert kept != old and backup.verify_backup(kept)["origin"] == "pre_restore"
    assert _tags(kept / "catalog.sqlite") == {"πριν", "μετά"}
    assert backup.pinned_bundle(root / "backups") == kept.name


def test_an_unchanged_library_pins_the_bundle_it_already_has(tmp_path):
    root = tmp_path / "app-data"
    exchange.initialize_empty(root)
    _add_tag(root, "πριν")
    only = _bundle(root)
    waiting = restore.request(root, only.name)
    assert waiting["kept"] == only.name and _bundles(root) == [only.name]  # no second copy of the same state


@pytest.mark.parametrize("name", ["cratemind-2020", "../cratemind-20200101T000000000000Z", "manifest.json", ""])
def test_request_takes_only_a_kept_bundle_name(library, name):
    root, _old = library
    with pytest.raises(restore.RestoreError) as refused:
        restore.request(root, name)
    assert refused.value.status == 404 and refused.value.detail == restore.NOT_FOUND
    assert restore.pending(root) is None


def _damage(bundle: Path) -> None:
    """Same size, other bytes: only the deep check (SHA-256, integrity) can tell."""
    catalog = bundle / "catalog.sqlite"
    data = bytearray(catalog.read_bytes())
    middle = len(data) // 2
    data[middle:middle + 64] = bytes(64) if any(data[middle:middle + 64]) else b"\x01" * 64
    catalog.write_bytes(bytes(data))


def test_a_damaged_bundle_is_refused_and_changes_nothing(library):
    root, old = library
    before, bundles = resolve_active_dataset(root), _bundles(root)
    _damage(old)
    with pytest.raises(restore.RestoreError) as refused:
        restore.request(root, old.name)
    assert refused.value.status == 409 and refused.value.detail == restore.DAMAGED
    assert restore.pending(root) is None and not (root / restore.INTENT).exists()
    assert _bundles(root) == bundles  # not even the copy of the present library was taken
    assert resolve_active_dataset(root) == before and _tags(before.catalog_path) == {"πριν", "μετά"}


def test_a_second_request_while_one_waits_is_refused(library):
    root, old = library
    other = _bundle(root)
    first = restore.request(root, old.name)
    with pytest.raises(restore.RestoreError) as refused:
        restore.request(root, other.name)
    assert refused.value.status == 409 and refused.value.detail == restore.ALREADY_PENDING
    assert restore.pending(root) == first  # the waiting one is untouched


# ---- the start-up swap ----------------------------------------------------------------------------------------

def test_restore_brings_back_the_old_rows_and_clears_the_marker(library):
    root, old = library
    before = resolve_active_dataset(root)
    state = json.loads(before.exchange_state_path.read_text())
    waiting = restore.request(root, old.name)

    result = restore.carry_out_pending(root)

    after = resolve_active_dataset(root)
    assert result["ok"] is True and result["left"] == [] and result["old_folder"] is None
    assert after.generation != before.generation
    assert _tags(after.catalog_path) == {"πριν"}  # the rows of the bundle, and only those
    assert not (root / restore.INTENT).exists() and restore.pending(root) is None
    assert restore.outcome(root)["ok"] is True and restore.outcome(root)["bundle"] == old.name
    # The present library is in the pinned bundle the request made.
    assert restore.outcome(root)["kept"] == waiting["kept"]
    assert _tags(root / "backups" / waiting["kept"] / "catalog.sqlite") == {"πριν", "μετά"}
    # What stood beside the catalog came along; what was derived from the replaced library did not.
    beside = after.generation_dir
    assert (beside / "cache" / "waveforms" / "1-detail-v2.bin").read_bytes() == b"wave"
    assert (beside / "exports" / "CrateMind set.wav").read_bytes() == b"RIFF"
    assert not (beside / "cache" / "names-run.json").exists() and not (beside / "cache" / "deck-rescue.json").exists()
    # The exchange history is this library's own, and the old generation is gone.
    assert json.loads(after.exchange_state_path.read_text()) == state
    assert _generations(root) == [after.generation]
    # Nothing is pending any more: a second start does nothing.
    assert restore.carry_out_pending(root) is None
    restore.clear_outcome(root)
    assert restore.outcome(root) is None


def test_a_bundle_damaged_after_the_request_fails_at_start_and_changes_nothing(library):
    root, old = library
    before = resolve_active_dataset(root)
    restore.request(root, old.name)
    _damage(old)
    result = restore.carry_out_pending(root)
    assert result["ok"] is False and result["reason"] == restore.DAMAGED
    assert resolve_active_dataset(root) == before and _tags(before.catalog_path) == {"πριν", "μετά"}
    assert _generations(root) == [before.generation]
    assert not (root / restore.INTENT).exists()  # the marker is cleared: the next start does not try again
    assert restore.outcome(root)["reason"] == restore.DAMAGED
    assert (before.generation_dir / "exports" / "CrateMind set.wav").is_file()


def test_writes_after_the_request_are_in_the_kept_copy(library):
    root, old = library
    first = restore.request(root, old.name)
    _add_tag(root, "αργότερα")  # written between the request and the restart
    result = restore.carry_out_pending(root)
    assert result["ok"] is True and result["kept"] != first["kept"]
    kept = root / "backups" / result["kept"]
    assert _tags(kept / "catalog.sqlite") == {"πριν", "μετά", "αργότερα"}
    assert backup.pinned_bundle(root / "backups") == kept.name
    assert _tags(resolve_active_dataset(root).catalog_path) == {"πριν"}


class _Crash(BaseException):
    """The process died here: nothing catches it, as nothing would catch a kill."""


def test_a_start_that_died_before_the_pointer_moved_is_redone(library, monkeypatch):
    root, old = library
    before = resolve_active_dataset(root)
    restore.request(root, old.name)

    def die(*_args):
        raise _Crash
    monkeypatch.setattr(exchange, "_pointer", die)
    with pytest.raises(_Crash):
        restore.carry_out_pending(root)
    # The present library is whole and still the open one; a finished copy waits beside it.
    assert resolve_active_dataset(root) == before and _tags(before.catalog_path) == {"πριν", "μετά"}
    assert len(_generations(root)) == 2 and (root / restore.INTENT).exists()
    monkeypatch.undo()

    result = restore.carry_out_pending(root)
    after = resolve_active_dataset(root)
    assert result["ok"] is True and _tags(after.catalog_path) == {"πριν"}
    assert _generations(root) == [after.generation]  # neither the old one nor the abandoned copy stayed
    assert not (root / restore.INTENT).exists()


def test_a_start_that_died_after_the_pointer_moved_is_finished(library, monkeypatch):
    root, old = library
    restore.request(root, old.name)

    def die(*_args):
        raise _Crash
    monkeypatch.setattr(restore, "_finish", die)
    with pytest.raises(_Crash):
        restore.carry_out_pending(root)
    moved = resolve_active_dataset(root)
    assert _tags(moved.catalog_path) == {"πριν"} and (root / restore.INTENT).exists()
    assert not (moved.generation_dir / "exports").exists()  # the other files were not carried yet
    monkeypatch.undo()

    result = restore.carry_out_pending(root)
    assert result["ok"] is True and resolve_active_dataset(root) == moved  # no second swap
    assert (moved.generation_dir / "exports" / "CrateMind set.wav").is_file()
    assert _generations(root) == [moved.generation] and not (root / restore.INTENT).exists()


def test_a_library_that_changed_since_the_request_is_left_alone(library):
    root, old = library
    restore.request(root, old.name)
    # Another generation became the open one in between (an exchange import does this).
    current = resolve_active_dataset(root)
    other = root / "datasets" / ("b" * 32)
    shutil.copytree(current.generation_dir, other)
    exchange._pointer(root, other.name, False)
    result = restore.carry_out_pending(root)
    assert result["ok"] is False and result["reason"] == restore.CHANGED
    assert restore.outcome(root)["reason"] == restore.CHANGED
    assert resolve_active_dataset(root).generation == other.name and not (root / restore.INTENT).exists()


def test_an_unreadable_marker_fails_closed(library):
    root, _old = library
    before = resolve_active_dataset(root)
    (root / restore.INTENT).write_text("{not json", encoding="utf-8")
    result = restore.carry_out_pending(root)
    assert result["ok"] is False and result["reason"] == restore.FAILED
    assert resolve_active_dataset(root) == before and not (root / restore.INTENT).exists()


def test_a_file_that_cannot_be_moved_keeps_the_old_folder_whole(library, monkeypatch):
    root, old = library
    before = resolve_active_dataset(root)
    restore.request(root, old.name)
    real = restore.os.replace

    def stubborn(source, target):
        if Path(source).name == "exports":
            raise PermissionError("in use")
        real(source, target)
    monkeypatch.setattr(restore.os, "replace", stubborn)
    result = restore.carry_out_pending(root)
    assert result["ok"] is True and result["left"] == ["exports"] and result["old_folder"] == str(before.generation_dir)
    # Nothing in the old folder was deleted, so the recording is still where the outcome says.
    assert (before.generation_dir / "exports" / "CrateMind set.wav").is_file()
    assert before.catalog_path.is_file()
    assert _tags(resolve_active_dataset(root).catalog_path) == {"πριν"}


def test_a_bundle_put_back_into_the_folder_is_listed_and_restores(library, tmp_path):
    """A copy the user kept elsewhere (the JSON export's `.bundles` folder holds the same kind of bundle)."""
    root, _old = library
    dataset = resolve_active_dataset(root)
    elsewhere = backup.create_backup(dataset.catalog_path, tmp_path / "export.json.bundles", identity_path=None, keep=None)
    _add_tag(root, "τρίτο")
    shutil.copytree(elsewhere, root / "backups" / elsewhere.name)
    assert elsewhere.name in [item["name"] for item in restore.list_bundles(root)]
    restore.request(root, elsewhere.name)
    assert restore.carry_out_pending(root)["ok"] is True
    assert _tags(resolve_active_dataset(root).catalog_path) == {"πριν", "μετά"}


def test_a_failure_after_the_pointer_moved_is_never_reported_as_unchanged(library, monkeypatch):
    root, old = library
    before = resolve_active_dataset(root)
    restore.request(root, old.name)

    def broken(*_args):
        raise RuntimeError("unexpected")
    monkeypatch.setattr(restore, "_finish", broken)
    result = restore.carry_out_pending(root)
    # The restored library is the open one, so the outcome says so and points at the folder that was not tidied.
    assert result["ok"] is True and result["old_folder"] == str(before.generation_dir)
    assert _tags(resolve_active_dataset(root).catalog_path) == {"πριν"}
    assert (before.generation_dir / "exports" / "CrateMind set.wav").is_file() and before.catalog_path.is_file()
    assert not (root / restore.INTENT).exists()


def test_a_bundle_from_before_an_upgrade_is_upgraded_on_its_private_copy(tmp_path):
    root = tmp_path / "app-data"
    dataset = exchange.initialize_empty(root)
    _add_tag(root, "πριν")
    with closing(sqlite3.connect(dataset.catalog_path)) as db, db:
        db.execute("DROP TABLE track_cues")  # the library as an older build left it
    older = _bundle(root, origin="upgrade")
    exchange._schema_initialize(dataset.catalog_path, None)  # today's build upgraded the open library
    _add_tag(root, "μετά")

    restore.request(root, older.name)
    assert restore.carry_out_pending(root)["ok"] is True
    after = resolve_active_dataset(root)
    with closing(sqlite3.connect(after.catalog_path)) as db:
        assert db.execute("SELECT count(*) FROM track_cues").fetchone()[0] == 0  # the table is there again
    assert _tags(after.catalog_path) == {"πριν"}
    # The bundle itself was not written to: it still passes its own checksum.
    backup.verify_backup(older)


def test_no_room_on_the_disk_refuses_before_anything_is_written(library, monkeypatch):
    from collections import namedtuple

    root, old = library
    bundles = _bundles(root)
    usage = namedtuple("usage", "total used free")
    monkeypatch.setattr(backup.shutil, "disk_usage", lambda _path: usage(10**9, 10**9, 1024))
    with pytest.raises(restore.RestoreError) as refused:
        restore.request(root, old.name)
    assert refused.value.status == 507 and refused.value.detail == restore.NO_SPACE
    assert _bundles(root) == bundles and restore.pending(root) is None
    # The same at start-up, for a disk that filled after the request.
    monkeypatch.undo()
    before = resolve_active_dataset(root)
    restore.request(root, old.name)
    monkeypatch.setattr(backup.shutil, "disk_usage", lambda _path: usage(10**9, 10**9, 1024))
    result = restore.carry_out_pending(root)
    assert result["ok"] is False and result["reason"] == restore.NO_SPACE
    assert resolve_active_dataset(root) == before and _generations(root) == [before.generation]


def _folder_bytes(folder: Path) -> int:
    return sum(path.stat().st_size for path in folder.rglob("*") if path.is_file())


def test_the_copy_of_today_must_leave_room_for_the_swap(library, monkeypatch):
    """Room for the bundle alone is not enough: the copy of today is written first, and the start needs room after it."""
    from collections import namedtuple

    root, old = library
    bundles = _bundles(root)
    usage = namedtuple("usage", "total used free")
    size = sum(record["size"] for record in backup.verify_backup(old)["databases"].values())
    # A disk with just over (bundle + reserve) free, on which every byte written to the backups folder is spent.
    start = _folder_bytes(root / "backups") + size + 64 * 1024 * 1024 + 16384
    monkeypatch.setattr(backup.shutil, "disk_usage",
                        lambda _path: usage(10**12, 0, start - _folder_bytes(root / "backups")))
    with pytest.raises(restore.RestoreError) as refused:
        restore.request(root, old.name)
    assert refused.value.status == 507 and refused.value.detail == restore.NO_SPACE
    assert len(_bundles(root)) == len(bundles) + 1  # the copy was made: the refusal is the check after it
    assert restore.pending(root) is None and restore.carry_out_pending(root) is None
    assert backup.pinned_bundle(root / "backups") is None  # and that copy is an ordinary bundle again
    assert _tags(resolve_active_dataset(root).catalog_path) == {"πριν", "μετά"}


def test_a_restore_that_is_not_made_keeps_the_earlier_kept_copy(library, monkeypatch):
    from collections import namedtuple

    root, old = library
    first = restore.request(root, old.name)["kept"]
    assert restore.carry_out_pending(root)["ok"] is True
    _add_tag(root, "ξανά")
    second = restore.request(root, old.name)["kept"]
    assert second != first and backup.pinned_bundles(root / "backups") == [second, *sorted({first, old.name})]
    usage = namedtuple("usage", "total used free")
    monkeypatch.setattr(backup.shutil, "disk_usage", lambda _path: usage(10**9, 10**9, 1024))
    assert restore.carry_out_pending(root)["ok"] is False
    monkeypatch.undo()
    assert backup.pinned_bundles(root / "backups") == [first]  # the last restore that happened is still the first
    dataset = resolve_active_dataset(root)
    _add_tag(root, "μέρα")
    newest = backup.create_backup(dataset.catalog_path, root / "backups", identity_path=None, keep=1, reuse=False)
    assert _bundles(root) == sorted([first, newest.name])


def test_the_bundle_to_restore_is_held_until_the_start(library):
    root, old = library
    kept = restore.request(root, old.name)["kept"]
    dataset = resolve_active_dataset(root)
    _add_tag(root, "ενδιάμεσα")  # a conversion before the restart: its own bundle, pruned down to one
    backup.create_backup(dataset.catalog_path, root / "backups", identity_path=None, keep=1, reuse=False)
    assert {old.name, kept} <= set(_bundles(root))
    result = restore.carry_out_pending(root)
    assert result["ok"] is True and _tags(resolve_active_dataset(root).catalog_path) == {"πριν"}
    assert backup.pinned_bundles(root / "backups") == [result["kept"]]  # made: nothing else is held


def test_a_killed_start_leaves_no_staging_copy_behind(library):
    root, old = library
    staging = root / "datasets" / ".cratemind-restore-killed"
    staging.mkdir()
    (staging / "catalog.sqlite").write_bytes(b"half a copy")
    restore.request(root, old.name)
    assert restore.carry_out_pending(root)["ok"] is True
    assert _generations(root) == [resolve_active_dataset(root).generation]


def test_an_unreadable_pin_is_reported(library):
    root, _old = library
    assert restore.pin_unreadable(root) is False
    (root / "backups" / backup.PIN_FILE).write_text("{not json", encoding="utf-8")
    assert restore.pin_unreadable(root) is True
    (root / "backups" / backup.PIN_FILE).write_text('{"version": 1, "bundle": "x", "held": [3]}', encoding="utf-8")
    assert restore.pin_unreadable(root) is True


# ---- the pair: catalog and identity library -------------------------------------------------------------------

def _install_identity(root: Path, recording: str) -> None:
    dataset = resolve_active_dataset(root)
    identity = dataset.generation_dir / "identity.sqlite"
    with closing(sqlite3.connect(identity)) as db, db:
        for sql in load_schema_contract()["initialization_sql"]["identity"]:
            db.execute(sql)
        db.execute("INSERT INTO recordings VALUES(?,'Track','ACCEPTED')", (recording,))
    exchange._pointer(root, dataset.generation, True)


def _recordings(identity: Path) -> set[str]:
    with closing(sqlite3.connect(identity)) as db:
        return {row[0] for row in db.execute("SELECT * FROM recordings")}


def test_the_identity_library_goes_back_with_its_catalog(tmp_path):
    root = tmp_path / "app-data"
    exchange.initialize_empty(root)
    _add_tag(root, "πριν")
    _install_identity(root, "old-link")
    paired = _bundle(root)
    with closing(sqlite3.connect(resolve_active_dataset(root).identity_path)) as db, db:
        db.execute("INSERT INTO recordings VALUES('new-link','Track','ACCEPTED')")
    _add_tag(root, "μετά")
    assert restore.list_bundles(root)[0]["identity"] is True

    restore.request(root, paired.name)
    assert restore.carry_out_pending(root)["ok"] is True
    after = resolve_active_dataset(root)
    assert _tags(after.catalog_path) == {"πριν"} and _recordings(after.identity_path) == {"old-link"}
    kept = root / "backups" / restore.outcome(root)["kept"]
    assert _recordings(kept / "identity.sqlite") == {"old-link", "new-link"}


def test_a_bundle_without_an_identity_library_restores_without_one(tmp_path):
    """Never half a pair: the newer identity library does not stay beside the older catalog."""
    root = tmp_path / "app-data"
    exchange.initialize_empty(root)
    _add_tag(root, "πριν")
    alone = _bundle(root)
    _install_identity(root, "later-link")
    assert restore.list_bundles(root)[0]["identity"] is False

    restore.request(root, alone.name)
    assert restore.carry_out_pending(root)["ok"] is True
    after = resolve_active_dataset(root)
    assert after.identity_path is None and not (after.generation_dir / "identity.sqlite").exists()
    kept = root / "backups" / restore.outcome(root)["kept"]
    assert _recordings(kept / "identity.sqlite") == {"later-link"}  # the pair of today is kept whole


# ---- the kept copy and the prune ------------------------------------------------------------------------------

def test_the_copy_of_the_present_library_survives_pruning(library):
    root, old = library
    kept = restore.request(root, old.name)["kept"]
    assert restore.carry_out_pending(root)["ok"] is True
    dataset = resolve_active_dataset(root)
    # Days of launches with «1 ημέρα» kept: every launch makes a new bundle and prunes down to one.
    for day in range(4):
        _add_tag(root, f"ημέρα {day}")
        newest = backup.create_backup(dataset.catalog_path, root / "backups", identity_path=None,
                                      keep=1, reuse=False, origin="launch")
        assert _bundles(root) == sorted([kept, newest.name])  # one ordinary bundle, and the pinned one beside it
    assert backup.verify_backup(root / "backups" / kept)["databases"]["catalog"]["size"] > 0
    listed = {item["name"]: item for item in restore.list_bundles(root)}
    assert listed[kept]["kept"] is True and listed[newest.name]["kept"] is False


def test_a_later_restore_moves_the_pin(library):
    root, old = library
    first = restore.request(root, old.name)["kept"]
    restore.carry_out_pending(root)
    _add_tag(root, "ξανά")
    second = restore.request(root, first)["kept"]  # going back to how it was before the first restore
    assert second != first and backup.pinned_bundle(root / "backups") == second
    assert restore.carry_out_pending(root)["ok"] is True
    assert _tags(resolve_active_dataset(root).catalog_path) == {"πριν", "μετά"}


def test_an_unreadable_pin_stops_the_prune(library):
    root, _old = library
    dataset = resolve_active_dataset(root)
    for index in range(3):
        _add_tag(root, f"κι άλλο {index}")
        _bundle(root)
    before = _bundles(root)
    (root / "backups" / backup.PIN_FILE).write_text("{not json", encoding="utf-8")
    with pytest.raises(OSError):
        backup.pinned_bundle(root / "backups")
    _add_tag(root, "τελευταίο")
    newest = backup.create_backup(dataset.catalog_path, root / "backups", identity_path=None, keep=1, reuse=False)
    assert _bundles(root) == sorted(before + [newest.name])  # nothing was deleted


def test_a_root_without_a_pin_prunes_as_before(library):
    root, _old = library
    dataset = resolve_active_dataset(root)
    assert backup.pinned_bundle(root / "backups") is None
    _add_tag(root, "νέο")
    newest = backup.create_backup(dataset.catalog_path, root / "backups", identity_path=None, keep=1, reuse=False)
    assert _bundles(root) == [newest.name]


# ---- the list -------------------------------------------------------------------------------------------------

def test_list_is_newest_first_with_cause_size_and_track_count(library):
    root, old = library
    with closing(sqlite3.connect(resolve_active_dataset(root).catalog_path)) as db, db:
        # One hand-built track row: every NOT NULL column without a default gets a plain value of its type.
        required = {row[1]: ("/lib/a.wav" if "CHAR" in row[2] or "TEXT" in row[2] else 0)
                    for row in db.execute("PRAGMA table_info(tracks)") if row[3] and row[4] is None and not row[5]}
        db.execute(f"INSERT INTO tracks({', '.join(required)}) VALUES({', '.join('?' for _ in required)})",
                   list(required.values()))
    newer = _bundle(root, origin="conversion")
    unknown = _bundle(root, origin="something else")
    (root / "backups" / "my-copy").mkdir()
    broken = root / "backups" / "cratemind-20990101T000000000000Z"
    shutil.copytree(old, broken)
    (broken / "manifest.json").write_text("{}", encoding="utf-8")

    listed = restore.list_bundles(root)
    assert [item["name"] for item in listed] == [unknown.name, newer.name, old.name]  # no broken bundle, no other folder
    assert [item["origin"] for item in listed] == [None, "conversion", "launch"]     # an unknown cause says nothing
    assert [item["tracks"] for item in listed] == [1, 1, 0]
    assert all(item["size"] == (root / "backups" / item["name"] / "catalog.sqlite").stat().st_size for item in listed)
    assert all(item["kept"] is False and item["identity"] is False for item in listed)
    # Reading the counts left no SQLite sidecar in a bundle: every one still passes the deep check.
    for item in listed:
        backup.verify_backup(root / "backups" / item["name"])


# ---- the routes, through the real start-up --------------------------------------------------------------------

@contextmanager
def _launch(monkeypatch, root: Path, profile: str = "desktop-core"):
    """TestClient(create_app()) on a dataset root: the lease, a waiting restore, the launch backup, init_db."""
    from app.app_factory import create_app

    for name in ("CRATEMIND_DB_PATH", "CRATEMIND_BACKUP_DIR", "CRATEMIND_OUTPUT_DIR", "CRATEMIND_IDENTITY_DB_PATH"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("CRATEMIND_DATASET_ROOT", str(root))
    monkeypatch.setenv("CRATEMIND_RUNTIME_PROFILE", profile)
    cfg.get_settings.cache_clear()
    app = create_app()  # a waiting restore is carried out here, before the settings name a catalog
    monkeypatch.setattr(dbmod, "_engine", None)
    monkeypatch.setattr(dbmod, "_settings", cfg.get_settings())
    try:
        with TestClient(app) as client:
            yield client
    finally:
        dbmod.get_engine().dispose()
        monkeypatch.setattr(dbmod, "_engine", None)
        cfg.get_settings.cache_clear()
        from app.services.library_stamp import close_watchers
        close_watchers()


def _names(client) -> set[str]:
    return {tag["name"] for tag in client.get("/api/tags").json()}


def test_backup_routes_list_request_restore_and_report(tmp_path, monkeypatch):
    root = tmp_path / "app-data"
    exchange.initialize_empty(root)
    with _launch(monkeypatch, root) as client:
        assert client.post("/api/tags", json={"name": "πριν"}).status_code == 200
    old = _bundle(root)
    with _launch(monkeypatch, root) as client:
        assert client.post("/api/tags", json={"name": "μετά"}).status_code == 200
        listed = client.get("/api/backups").json()
        assert listed["pending"] is None and listed["outcome"] is None and listed["identity"] is False
        assert listed["pin_unreadable"] is False
        assert listed["folder"] == str(root / "backups")
        assert old.name in [item["name"] for item in listed["backups"]]
        assert {"name", "created_at", "origin", "size", "tracks", "identity", "kept"} == set(listed["backups"][0])

        assert client.post("/api/backups/cratemind-20200101T000000000000Z/restore").status_code == 404
        asked = client.post(f"/api/backups/{old.name}/restore")
        assert asked.status_code == 200, asked.text
        # No shell stands behind a TestClient, so the user is asked to close and open the app.
        assert asked.json()["restart"] == "manual" and asked.json()["pending"]["bundle"] == old.name
        assert client.get("/api/backups").json()["pending"]["bundle"] == old.name
        again = client.post(f"/api/backups/{old.name}/restore")
        assert again.status_code == 409 and again.json()["detail"] == restore.ALREADY_PENDING
        assert _names(client) == {"πριν", "μετά"}  # nothing changed while the app is open

    with _launch(monkeypatch, root) as client:  # the next start makes the swap before the catalog is opened
        assert _names(client) == {"πριν"}
        after = client.get("/api/backups").json()
        assert after["pending"] is None and after["outcome"]["ok"] is True and after["outcome"]["bundle"] == old.name
        kept = [item for item in after["backups"] if item["kept"]]
        assert [item["name"] for item in kept] == [after["outcome"]["kept"]]
        assert client.delete("/api/backups/outcome").json() == {"ok": True}
        assert client.get("/api/backups").json()["outcome"] is None

    # Going back to the copy that was kept before the restore gives the newer rows again.
    with _launch(monkeypatch, root) as client:
        assert client.post(f"/api/backups/{kept[0]['name']}/restore").status_code == 200
    with _launch(monkeypatch, root) as client:
        assert _names(client) == {"πριν", "μετά"}


def test_restore_is_refused_while_work_is_running(tmp_path, monkeypatch):
    from app.api import backups as route
    from app.services import names_store, recorder

    root = tmp_path / "app-data"
    exchange.initialize_empty(root)
    _add_tag(root, "πριν")
    old = _bundle(root)
    with _launch(monkeypatch, root) as client:
        def refused(expected: str) -> bool:
            response = client.post(f"/api/backups/{old.name}/restore")
            return (response.status_code == 409 and response.json()["detail"] == expected
                    and not (root / restore.INTENT).exists())

        with monkeypatch.context() as patch:  # a scan, an analysis or any other job
            patch.setattr(route, "_active_job", lambda _session: object())
            assert refused(route.BUSY_JOB)
        with monkeypatch.context() as patch:
            patch.setattr(names_store, "run_state", lambda: {"state": "queued", "cause": "launch", "job_id": None})
            assert refused(route.BUSY_NAMES)
        with monkeypatch.context() as patch:
            patch.setattr(recorder, "_session", object())
            assert recorder.active() and refused(route.BUSY_RECORDING)
        assert not recorder.active()
        with monkeypatch.context() as patch:  # a stopped recording's file still being closed
            patch.setattr(recorder, "_finishing", 1)
            assert recorder.finishing() and refused(route.BUSY_RECORDING)
        with monkeypatch.context() as patch:  # a set video under way («Πακέτο για YouTube»)
            patch.setattr(route.set_video, "rendering", lambda: True)
            assert refused(route.BUSY_VIDEO)
        with monkeypatch.context() as patch:  # a set copied to a folder
            patch.setattr(route.gig_copy, "running", lambda: True)
            assert refused(route.BUSY_GIG_COPY)
        with monkeypatch.context() as patch:  # «Αντίγραφο μουσικής» copying or checking
            patch.setattr(route.music_mirror, "_running", lambda: True)
            assert refused(route.BUSY_MUSIC_COPY)
        assert client.post(f"/api/backups/{old.name}/restore").status_code == 200


def test_a_real_running_job_row_counts_as_work(tmp_path, monkeypatch):
    """`_active_job` is the scan routes' own check: a job this process owns blocks the restore."""
    from app.jobs import worker
    from app.models import Job
    from sqlmodel import Session

    root = tmp_path / "app-data"
    exchange.initialize_empty(root)
    old = _bundle(root)
    with _launch(monkeypatch, root) as client:
        with Session(dbmod.get_engine()) as session:
            job = worker.create_job(session, "scan")  # pending, and owned for the start grace period
            response = client.post(f"/api/backups/{old.name}/restore")
            assert response.status_code == 409 and not (root / restore.INTENT).exists()
            stored = session.get(Job, job.id)
            stored.status = "done"
            session.add(stored)
            session.commit()
        assert client.post(f"/api/backups/{old.name}/restore").status_code == 200


def test_the_web_runner_answers_501(tmp_path, monkeypatch, client):
    assert client.get("/api/backups").status_code == 501  # a plain catalog, no dataset
    root = tmp_path / "app-data"
    exchange.initialize_empty(root)
    old = _bundle(root)
    with _launch(monkeypatch, root, profile="web") as shared:  # the web runner on the desktop dataset
        for response in (shared.get("/api/backups"), shared.post(f"/api/backups/{old.name}/restore"),
                         shared.delete("/api/backups/outcome")):
            assert response.status_code == 501 and response.json()["detail"] == "Η επαναφορά αντιγράφου ασφαλείας γίνεται μόνο από την εφαρμογή desktop."
    assert not (root / restore.INTENT).exists()


def test_a_waiting_restore_is_made_by_the_web_runner_too(tmp_path, monkeypatch):
    root = tmp_path / "app-data"
    exchange.initialize_empty(root)
    _add_tag(root, "πριν")
    old = _bundle(root)
    _add_tag(root, "μετά")
    restore.request(root, old.name)
    with _launch(monkeypatch, root, profile="web") as shared:
        assert _names(shared) == {"πριν"}
    assert restore.outcome(root)["ok"] is True  # still there for the desktop app to show


def test_reveal_takes_a_bundle_name_never_a_path(tmp_path, monkeypatch):
    root = tmp_path / "app-data"
    exchange.initialize_empty(root)
    old = _bundle(root)
    asked = []

    class Shell:
        def request(self, action, arguments):
            asked.append((action, arguments))
            return {"canceled": False, "value": None}

    from app.desktop_runtime.native_actions import router
    with _launch(monkeypatch, root) as client:
        client.app.include_router(router)
        client.app.state.parent_protocol = Shell()

        def reveal(arguments):
            return client.post("/api/desktop/native-actions", json={"action": "reveal_path", "arguments": arguments})

        assert reveal({"backup": old.name}).status_code == 200
        assert asked == [("reveal_path", {"path": str((root / "backups" / old.name).resolve())})]
        assert reveal({"backup": "../" + old.name}).status_code == 422
        assert reveal({"backup": "cratemind-20200101T000000000000Z"}).status_code == 404
        assert reveal({"backup": old.name, "path": "/etc"}).status_code == 422
        assert len(asked) == 1


# ---- the packaged service: the real bootstrap and its restart notice ------------------------------------------

def test_the_desktop_service_asks_for_its_restart_and_the_next_start_restores(tmp_path):
    import re

    from tests.test_desktop_bootstrap import desktop

    resources = tmp_path / "resources"
    (resources / "frontend").mkdir(parents=True)
    (resources / "frontend/index.html").write_text('<html lang="el"><body>Δοκιμή</body></html>')
    root = tmp_path / "desktop"
    exchange.initialize_empty(root)
    _add_tag(root, "πριν")
    old = _bundle(root)
    with desktop(root, resources) as process:
        assert process.request("POST", "/api/tags", {"name": "μετά"})[0] == 200
        status, body = process.request("POST", f"/api/backups/{old.name}/restore")
        assert status == 200 and body["restart"] == "automatic", body
        # The shell restarts the service on this notice, the one the folder settings send (native lib.rs).
        notice = process.events.get(timeout=5)
        assert notice["type"] == "NATIVE_REQUEST" and notice["action"] == "restart_for_config"
        assert set(notice["arguments"]) == {"revision"}
        assert re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,127}", notice["arguments"]["revision"])
        assert {tag["name"] for tag in process.request("GET", "/api/tags")[1]} == {"πριν", "μετά"}
        process.stop()
        assert process.process.returncode == 0, process.errors
    with desktop(root, resources) as restarted:  # run_server makes the swap before it opens the catalog
        assert {tag["name"] for tag in restarted.request("GET", "/api/tags")[1]} == {"πριν"}
        status, listed = restarted.request("GET", "/api/backups")
        assert status == 200 and listed["outcome"]["ok"] is True and listed["pending"] is None
    assert restarted.process.returncode == 0, restarted.errors


# ---- what made a bundle ---------------------------------------------------------------------------------------

def test_launch_backups_say_what_made_them(db, tmp_path, monkeypatch):
    monkeypatch.setitem(dbmod._settings.__dict__, "backup_dir", str(tmp_path / "bk"))
    first = dbmod.backup_on_launch()
    assert backup.verify_backup(first)["origin"] == "launch"
    with dbmod.get_engine().connect() as connection:
        connection.exec_driver_sql("DROP TABLE track_cues")  # a table the next start would add
        connection.commit()
    dbmod.get_engine().dispose()
    second = dbmod.backup_on_launch()
    assert second != first and dbmod.launch_phase["backup"] == "new:schema_pending"
    assert backup.verify_backup(second)["origin"] == "upgrade"
