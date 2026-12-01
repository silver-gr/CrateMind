"""«Εισαγωγή από Traktor · key»: Traktor's keys read from a private copy of a hand-written collection.nml."""
from __future__ import annotations

import os
import unicodedata
from pathlib import Path
from types import SimpleNamespace

import pytest
from sqlmodel import Session, select

from app.models import Track
from app.services import djay_import, traktor_import
from app.services.traktor_import import TraktorImportError, entry_paths, resolve_collection, run_import, traktor_key


def _entry(volume: str, directory: str, file: str, key: int | None) -> str:
    key_xml = f'<MUSICAL_KEY VALUE="{key}"></MUSICAL_KEY>' if key is not None else ""
    return (f'<ENTRY TITLE="t" ARTIST="a"><LOCATION DIR="{directory}" FILE="{file}" VOLUME="{volume}" '
            f'VOLUMEID="{volume}"></LOCATION><INFO KEY="x"></INFO>{key_xml}</ENTRY>\n')


def _collection(path: Path, *entries: str) -> Path:
    path.write_text('<?xml version="1.0" encoding="UTF-8" standalone="no" ?>\n<NML VERSION="20"><HEAD '
                    'PROGRAM="Traktor Pro 4"></HEAD>\n<COLLECTION ENTRIES="9">\n' + "".join(entries)
                    + '</COLLECTION>\n<PLAYLISTS></PLAYLISTS></NML>\n', encoding="utf-8")
    return path


def test_key_values_follow_traktors_order_in_djays_notation():
    assert [traktor_key(v) for v in (0, 1, 11, 12, 15, 21, 23)] == [
        "C major", "C# major", "B major", "C minor", "D# minor", "A minor", "B minor"]
    assert [traktor_key(v) for v in (None, -1, 24, "x", "")] == [None] * 5
    assert traktor_key("21") == djay_import.djay_key(1) == "A minor"      # one notation for both apps
    assert traktor_key(4) == djay_import.djay_key(8) == "E major"


def test_a_location_names_the_boot_volume_path_first_then_the_mounted_one():
    assert entry_paths("Macintosh HD", "/:Users/:dj/:Music/:", "a.mp3") == [
        "/Users/dj/Music/a.mp3", "/Volumes/Macintosh HD/Users/dj/Music/a.mp3"]
    assert entry_paths("Drive", "/:Media - Music/:Music/:", "b.mp3")[1] == "/Volumes/Drive/Media - Music/Music/b.mp3"
    decomposed = unicodedata.normalize("NFD", "Καλλιτέχνης é.mp3")
    assert entry_paths("Drive", "/:", decomposed)[1] == unicodedata.normalize("NFC", "/Volumes/Drive/Καλλιτέχνης é.mp3")
    assert entry_paths("C:", "/:Music/:", "c.mp3")[0] == "C:\\Music\\c.mp3"


def _library(db):
    rows = {
        "external": Track(absolute_path="/Volumes/Drive/Music/One.mp3"),
        "boot": Track(absolute_path="/Users/dj/Music/Two.mp3"),
        "accents": Track(absolute_path=unicodedata.normalize("NFC", "/Volumes/Drive/Music/Café.mp3")),
        "kept": Track(absolute_path="/Volumes/Drive/Music/Gone.mp3", key_traktor="E minor"),
        "no_key": Track(absolute_path="/Volumes/Drive/Music/NoKey.mp3", key_traktor="C major"),
        "changed": Track(absolute_path="/Volumes/Drive/Music/Changed.mp3", key_traktor="C major"),
        "same": Track(absolute_path="/Volumes/Drive/Music/Same.mp3", key_traktor="A minor"),
    }
    db.add_all(rows.values())
    db.commit()
    return rows


def test_import_writes_only_keys_it_reads_and_never_touches_the_collection(db, tmp_path):
    rows = _library(db)
    nml = _collection(
        tmp_path / "collection.nml",
        _entry("Drive", "/:Music/:", "One.mp3", 21),
        _entry("Macintosh HD", "/:Users/:dj/:Music/:", "Two.mp3", 2),
        _entry("Drive", "/:Music/:", unicodedata.normalize("NFD", "Café.mp3"), 13),
        _entry("Drive", "/:Music/:", "NoKey.mp3", None),
        _entry("Drive", "/:Music/:", "Changed.mp3", 9),
        _entry("Drive", "/:Music/:", "Same.mp3", 21),
        _entry("Drive", "/:Music/:", "NotInLibrary.mp3", 5),
    )
    before = (nml.read_bytes(), os.stat(nml).st_mtime_ns)
    report = run_import(db, collection=nml)
    assert (nml.read_bytes(), os.stat(nml).st_mtime_ns) == before
    assert {k: report[k] for k in traktor_import.COUNTS} == {
        "entries": 7, "matched": 6, "added": 3, "updated": 1, "unchanged": 1, "without_key": 1, "no_entry": 1}
    db.expire_all()
    keys = {name: db.get(Track, row.id).key_traktor for name, row in rows.items()}
    assert keys == {"external": "A minor", "boot": "D major", "accents": "C# minor", "kept": "E minor",
                    "no_key": "C major", "changed": "A major", "same": "A minor"}
    again = run_import(db, collection=nml)
    assert (again["added"], again["updated"], again["unchanged"]) == (0, 0, 5)


@pytest.mark.parametrize("body", [None, "<NML><COLLECTION><ENTRY>", "not xml at all"])
def test_a_missing_or_broken_collection_changes_nothing(db, tmp_path, body):
    rows = _library(db)
    nml = tmp_path / "collection.nml"
    if body is not None:
        nml.write_text(body, encoding="utf-8")
    with pytest.raises(TraktorImportError) as error:
        run_import(db, collection=nml)
    assert "Traktor" in str(error.value)
    db.expire_all()
    assert db.get(Track, rows["external"].id).key_traktor is None
    assert db.get(Track, rows["changed"].id).key_traktor == "C major"


def test_the_collection_is_the_setting_else_the_newest_traktor_folder(tmp_path, monkeypatch):
    assert resolve_collection(SimpleNamespace(traktor_collection=str(tmp_path / "x.nml"))) == tmp_path / "x.nml"
    root = tmp_path / "Native Instruments"
    monkeypatch.setattr(traktor_import, "DEFAULT_ROOT", root)
    unset = SimpleNamespace(traktor_collection="")
    assert resolve_collection(unset) == root / "Traktor" / "collection.nml"          # no folder at all
    for name in ("Traktor 3.11.1", "Traktor 4.2.0", "Traktor 10.0", "Traktor Kontrol S2", "Traktor 9.9"):
        (root / name).mkdir(parents=True)
    assert resolve_collection(unset) == root / "Traktor 10.0" / "collection.nml"     # numbers, not text
    for name in ("Traktor 3.11.1", "Traktor 4.2.0"):
        (root / name / "collection.nml").write_text("<NML/>")
    assert resolve_collection(unset) == root / "Traktor 4.2.0" / "collection.nml"    # the newest that has one


def test_the_hermetic_setting_never_reaches_a_real_collection():
    from app.config import get_settings

    get_settings.cache_clear()
    path = resolve_collection(get_settings())
    assert "no-traktor" in str(path) and not path.exists()


def test_route_imports_keys_and_is_refused_while_busy(client, tmp_path, monkeypatch):
    from app.config import get_settings
    from app.db import get_engine
    from app.jobs import worker
    from app.models import AuditLog

    assert client.get("/api/import/traktor").json() == {"report": None, "report_at": None, "keys": 0}
    missing = client.post("/api/import/traktor")
    assert missing.status_code == 400 and "Δεν βρέθηκε η συλλογή του Traktor" in missing.json()["detail"]
    nml = _collection(tmp_path / "collection.nml", _entry("Drive", "/:Music/:", "One.mp3", 21))
    monkeypatch.setenv("CRATEMIND_TRAKTOR_COLLECTION", str(nml))
    get_settings.cache_clear()
    with Session(get_engine()) as session:
        session.add(Track(absolute_path="/Volumes/Drive/Music/One.mp3"))
        session.commit()
        busy = worker.create_job(session, "scan")
        assert client.post("/api/import/traktor").status_code == 409
        busy.status = "done"
        session.add(busy)
        session.commit()
        worker._starting_jobs.clear()
    report = client.post("/api/import/traktor").json()
    assert (report["matched"], report["added"], report["collection"]) == (1, 1, str(nml))
    status = client.get("/api/import/traktor").json()
    assert (status["report"], status["keys"], bool(status["report_at"])) == (report, 1, True)
    with Session(get_engine()) as session:
        assert session.exec(select(Track.key_traktor)).one() == "A minor"
        assert session.exec(select(AuditLog.action).where(AuditLog.action == "traktor_import")).one()
    shown = client.get("/api/tracks/search", params={"q": "key:8A"}).json()
    assert [row["key_traktor"] for row in shown] == ["A minor"]


def test_a_folder_whose_local_prefix_differs_from_its_logical_one_is_matched(db, tmp_path, monkeypatch):
    import json

    from app import config
    from app.services import library_paths

    local = tmp_path / "NewName" / "Music"
    local.mkdir(parents=True)
    mapping = tmp_path / "mapping.json"
    mapping.write_text(json.dumps({"version": 1, "library_roots": [{
        "root_key": "music", "logical_prefix": "/Volumes/OldName/Music", "logical_flavor": "posix",
        "local_prefix": str(local), "enabled": True}]}))
    monkeypatch.setenv("CRATEMIND_PATH_MAPPINGS_FILE", str(mapping))
    config.get_settings.cache_clear()
    library_paths._read_mappings.cache_clear()
    track = Track(absolute_path="/Volumes/OldName/Music/One.mp3")
    db.add(track)
    db.commit()
    directory = "".join(f"/:{part}" for part in local.parts[1:]) + "/:"
    nml = _collection(tmp_path / "collection.nml", _entry("Macintosh HD", directory, "One.mp3", 21))
    try:
        report = run_import(db, collection=nml)
    finally:
        library_paths._read_mappings.cache_clear()
    assert (report["matched"], report["added"], report["no_entry"]) == (1, 1, 0)
    db.expire_all()
    assert db.get(Track, track.id).key_traktor == "A minor"


@pytest.mark.skipif(os.name != "posix" or os.geteuid() == 0, reason="needs a folder the user cannot read")
@pytest.mark.parametrize("platform", ["darwin", "win32"])
def test_an_unreadable_traktor_folder_says_so_and_never_reports_it_missing(db, tmp_path, monkeypatch, platform):
    import sys

    monkeypatch.setattr(sys, "platform", platform)
    root = tmp_path / "Native Instruments"
    (root / "Traktor 4.2.0").mkdir(parents=True)
    (root / "Traktor 4.2.0" / "collection.nml").write_text("<NML/>")
    monkeypatch.setattr(traktor_import, "DEFAULT_ROOT", root)
    root.chmod(0)
    try:
        with pytest.raises(TraktorImportError) as listing:      # the folder list is refused
            resolve_collection(SimpleNamespace(traktor_collection=""))
        with pytest.raises(TraktorImportError) as reading:      # the file's own check is refused
            run_import(db, collection=root / "Traktor 4.2.0" / "collection.nml")
    finally:
        root.chmod(0o755)
    for error in (listing, reading):
        assert "Δεν επιτρέπεται" in str(error.value) and "Δεν βρέθηκε" not in str(error.value)
        assert ("Ρυθμίσεις συστήματος" in str(error.value)) == (platform == "darwin")
