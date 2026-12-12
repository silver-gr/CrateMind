"""Fixed imported-crate membership: search, lifecycle and additive catalog upgrades."""
from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from app.db import init_db, reindex_track, schema_pending
from app.library_exchange import operations as exchange
from app.library_exchange.operations import _schema_initialize
from app.models import PlaylistTrack, SavedSearch, Track
from app.services import facets, relink, scanner, search
from app.services.schema_contract import canonical_database_values, validate_schema_compatibility


def _crate(db, tracks):
    crate = SavedSearch(name="Imported", query="")
    db.add(crate)
    db.flush()
    crate.query = f"playlist:{crate.id}"
    db.add_all([PlaylistTrack(search_id=crate.id, track_id=track.id) for track in tracks])
    db.commit()
    return crate


def _tracks(db):
    tracks = [Track(absolute_path=f"/music/{name}.mp3", title=name, bpm=bpm)
              for name, bpm in (("fast", 150), ("slow", 120), ("outside", 150))]
    db.add_all(tracks)
    db.commit()
    for track in tracks:
        reindex_track(db, track.id)
    return tracks


def test_fixed_membership_filters_counts_and_negation(db):
    fast, slow, outside = _tracks(db)
    crate = _crate(db, [fast, slow])
    assert set(search.ids(db, crate.query)) == {fast.id, slow.id}
    assert search.ids(db, f"{crate.query} bpm:140+") == [fast.id]
    assert search.ids(db, f"{crate.query} fast") == [fast.id]
    assert search.count(db, crate.query) == 2
    assert search.count(db, "bpm:140+", within=crate.query) == 1
    assert search.ids(db, f"-{crate.query}") == [outside.id]
    assert search.ids(db, "playlist:9223372036854775807") == []
    assert "playlist" in facets.reserved_keys()


@pytest.mark.parametrize("value", ["", '""', "0", "-1", "+1", "1,2", "1.0", "bad", "١", "9" * 100])
def test_invalid_playlist_never_broadens_even_when_negated(db, value):
    track = _tracks(db)[0]
    track.title = "playlist"
    db.add(track)
    db.commit()
    reindex_track(db, track.id)
    for prefix in ("", "-"):
        assert search.ids(db, f"{prefix}playlist:{value}") == []
        assert search.count(db, f"{prefix}playlist:{value}") == 0


def test_quoted_playlist_word_remains_free_text(db):
    track = _tracks(db)[0]
    track.title = "playlist"
    db.add(track)
    db.commit()
    reindex_track(db, track.id)
    assert search.ids(db, '"playlist:"') == [track.id]


def test_membership_endpoint_and_counts_include_imported_crates(client):
    from app.db import get_engine

    with Session(get_engine(), expire_on_commit=False) as session:
        tracks = _tracks(session)
        crate = _crate(session, tracks[:2])
    rows = client.get("/api/searches/membership").json()
    imported = next(row for row in rows if row["id"] == crate.id)
    assert set(imported["track_ids"]) == {track.id for track in tracks[:2]}
    assert client.get("/api/tracks/count", params={"q": crate.query}).json()["count"] == 2


def test_membership_is_unique_and_both_parent_deletes_cascade(db):
    first, second, _ = _tracks(db)
    crate = _crate(db, [first, second])
    crate_id, first_id, second_id = crate.id, first.id, second.id
    with pytest.raises(IntegrityError), db.begin_nested():
        db.execute(text("INSERT INTO playlist_tracks VALUES (:crate, :track)"),
                   {"crate": crate_id, "track": first_id})
    db.execute(text("DELETE FROM tracks WHERE id=:id"), {"id": first_id})
    db.commit()
    assert db.exec(select(PlaylistTrack.track_id)).all() == [second_id]
    db.execute(text("DELETE FROM saved_searches WHERE id=:id"), {"id": crate_id})
    db.commit()
    assert db.exec(select(PlaylistTrack)).all() == []
    assert search.ids(db, f"playlist:{crate_id}") == []
    assert db.get(Track, second_id) is not None


def test_track_merge_preserves_all_crates_and_coalesces_shared_membership(db):
    old, new, other = _tracks(db)
    first = _crate(db, [old, other])
    shared = _crate(db, [old, new])
    assert relink.taste_track_ids(db) == {old.id, new.id, other.id}
    old_id, new_id = old.id, new.id
    assert scanner.merge_tracks(db, [(old_id, new_id)]) == 1
    db.commit()
    assert set(search.ids(db, first.query)) == {new_id, other.id}
    assert search.ids(db, shared.query) == [new_id]
    assert db.execute(text("PRAGMA foreign_key_check")).all() == []


def test_old_catalog_adds_empty_membership_without_changing_durable_values(db, tmp_path):
    tracks = _tracks(db)
    _crate(db, [])
    db.execute(text("DROP TABLE playlist_tracks"))
    db.commit()
    path = db.bind.url.database
    before = canonical_database_values(path)
    validate_schema_compatibility(path)
    assert schema_pending(Path(path), None)
    # Both startup and private exchange/restore initialization accept the older catalog.
    imported = tmp_path / "old.sqlite"
    with sqlite3.connect(path) as source, sqlite3.connect(imported) as destination:
        source.backup(destination)
    _schema_initialize(imported, None)
    init_db()
    assert canonical_database_values(path) == canonical_database_values(imported) == before
    validate_schema_compatibility(path)
    validate_schema_compatibility(imported)
    assert not schema_pending(Path(path), None)
    crate = _crate(db, tracks[:1])
    assert canonical_database_values(path)["playlist_tracks"] == [{"search_id": crate.id, "track_id": tracks[0].id}]


def test_exchange_roundtrip_preserves_imported_crate_membership(db, tmp_path):
    tracks = _tracks(db)
    crate = _crate(db, tracks[:2])
    source_root = tmp_path / "source"
    source = exchange.initialize_empty(source_root)
    with sqlite3.connect(db.bind.url.database) as fixture, sqlite3.connect(source.catalog_path) as destination:
        fixture.backup(destination)
    archive = exchange.export_exchange(source_root, tmp_path / "crate.cmexchange")
    target_root = tmp_path / "target"
    imported = exchange.apply_import(exchange.prepare_import(archive.path, target_root), target_root)
    values = canonical_database_values(imported.dataset.catalog_path)
    assert values["playlist_tracks"] == [
        {"search_id": crate.id, "track_id": track.id} for track in tracks[:2]
    ]
    assert values["saved_searches"][0]["query"] == crate.query
