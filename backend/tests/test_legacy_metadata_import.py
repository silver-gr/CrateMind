import json
import sqlite3
from contextlib import closing

import pytest
from fastapi import HTTPException
from sqlmodel import select

from app.api.legacy_import import import_json_backup
from app.models import ArtistProfile, AuditLog, DJSet, PlayEvent, Tag, Track, TrackDJProfile, TrackTag
from app.services import backup, bulk_edit, facets
from app.services.legacy_import import import_metadata


def test_legacy_matches_safely_and_preserves_manual_tempo_and_paths(db):
    tracks = [Track(absolute_path="/local/a.wav", full_hash="a", bpm_consensus=140, bpm_consensus_sources="manual:metadata"),
              Track(absolute_path="/local/b.wav", quick_hash="ambiguous"),
              Track(absolute_path="/local/c.wav", quick_hash="ambiguous")]
    db.add_all(tracks)
    db.commit()
    payload = {"version": 2, "tracks": [
        {"id": 50, "absolute_path": "/old/a.wav", "full_hash": "a", "bpm_consensus": 130, "bpm_consensus_sources": "manual:local", "key_text": "Am"},
        {"id": 51, "absolute_path": "/old/b.wav", "quick_hash": "ambiguous"},
        {"id": 52, "absolute_path": "/old/missing.wav"},
    ], "profiles": [{"track_id": 50, "energy": 7}], "tags": [{"id": 40, "name": "peak"}],
        "track_tags": [{"track_id": 50, "tag_id": 40}], "sets": [{"id": 30, "title": "Imported"}],
        "set_tracks": [{"set_id": 30, "track_id": 50, "position": 0}],
        "play_events": [{"track_id": 50, "played_at": "2026-10-01T10:00:00", "set_id": 30}]}
    first = import_metadata(db, payload)
    assert first["matched_tracks"] == 1 and first["ambiguous_track_ids"] == [51]
    assert first["unmatched_track_ids"] == [52]
    db.expire_all()
    current = db.get(Track, tracks[0].id)
    assert current.absolute_path == "/local/a.wav" and current.bpm_consensus == 140
    assert current.key_text == "Am" and current.play_count == 1
    assert db.get(TrackDJProfile, current.id).energy == 7
    second = import_metadata(db, payload)
    assert second["tags"] == second["sets"] == second["play_events"] == 0
    assert len(db.exec(select(Track)).all()) == 3
    assert len(db.exec(select(Tag)).all()) == len(db.exec(select(DJSet)).all()) == len(db.exec(select(PlayEvent)).all()) == 1


def test_legacy_invalid_payload_never_creates_tracks(db):
    with pytest.raises(ValueError):
        import_metadata(db, {"version": 99, "tracks": []})
    assert db.exec(select(Track)).all() == []


# --- the ratings the file replaces: a backup first, a record of each, a way back ---

@pytest.fixture
def rated(db):
    """A track and an artist with ratings of their own, and a file that says something else about both."""
    track = Track(absolute_path="/local/a.wav", full_hash="a", bpm=145)
    untouched = Track(absolute_path="/local/b.wav", full_hash="b")
    artist = ArtistProfile(normalized_name="someone", canonical_name="Someone", notes="δικά μου")
    db.add_all([track, untouched, artist])
    db.commit()
    mood = facets.create_facet(db, "Διάθεση", False, key="mood")
    calm, wild = (facets.add_value(db, mood.id, value) for value in ("ήρεμο", "άγριο"))
    db.add(TrackDJProfile(track_id=track.id, energy=3, darkness=4, personal_status="favorite", notes="το κρατάω"))
    db.add(TrackTag(track_id=track.id, tag_id=calm.id))
    db.commit()
    payload = {
        "version": 2,
        "tracks": [{"id": 50, "absolute_path": "/old/a.wav", "full_hash": "a", "bpm": 99, "key_text": "Am"},
                   {"id": 51, "absolute_path": "/old/b.wav", "full_hash": "b"}],
        "profiles": [{"track_id": 50, "energy": 9, "darkness": 4}],
        "tags": [{"id": 40, "name": "mood:άγριο"}], "track_tags": [{"track_id": 50, "tag_id": 40}],
        "artist_profiles": [{"normalized_name": "someone", "canonical_name": "Someone", "notes": "του αρχείου"}],
    }
    return {"track": track.id, "untouched": untouched.id, "artist": artist.id, "calm": calm.id, "wild": wild.id, "payload": payload}


def _dump(db) -> dict:
    db.rollback()
    names = [row[0] for row in db.connection().exec_driver_sql(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()]
    return {name: sorted(map(repr, db.connection().exec_driver_sql(f'SELECT * FROM "{name}"').all())) for name in names}


def test_a_verified_backup_holds_the_ratings_as_they_were_before_the_import(db, rated, tmp_path):
    result = import_metadata(db, rated["payload"])
    [bundle] = (tmp_path / "bk").glob("cratemind-*")
    assert backup.verify_backup(bundle)["origin"] == "metadata_import"
    with closing(sqlite3.connect(f"file:{bundle / 'catalog.sqlite'}?immutable=1", uri=True)) as kept:
        assert kept.execute("SELECT energy, personal_status, notes FROM track_dj_profile").fetchall() == [(3, "favorite", "το κρατάω")]
        assert kept.execute("SELECT tag_id FROM track_tags").fetchall() == [(rated["calm"],)]
        assert kept.execute("SELECT notes FROM artist_profiles").fetchall() == [("δικά μου",)]
    db.expire_all()
    assert db.get(TrackDJProfile, rated["track"]).energy == 9
    assert json.loads(db.get(AuditLog, result["batch_id"]).after_json)["backup"] == str(bundle)


@pytest.mark.parametrize("step, error, words", [
    ("create_backup", OSError("Insufficient free space: need 9 bytes for backup/restore"), "ελεύθερος χώρος"),
    ("create_backup", sqlite3.OperationalError("database is locked"), "απασχολημένη"),
    ("verify_backup", ValueError("Backup checksum mismatch"), "δεν επαληθεύτηκε"),
])
def test_without_a_verified_backup_the_import_changes_nothing_and_says_why(db, rated, monkeypatch, step, error, words):
    def fail(*_args, **_kwargs):
        raise error

    before = _dump(db)
    monkeypatch.setattr(backup, step, fail)
    with pytest.raises(HTTPException) as refused:
        import_json_backup(rated["payload"], db)
    assert refused.value.status_code == 503
    assert words in refused.value.detail and "Δεν άλλαξε τίποτα" in refused.value.detail
    assert str(error) not in refused.value.detail
    assert _dump(db) == before


def test_the_audit_rows_say_what_each_track_and_artist_had(db, rated):
    result = import_metadata(db, rated["payload"])
    header = db.get(AuditLog, result["batch_id"])
    assert (header.action, header.entity_type) == ("metadata_import", "bulk_edit")
    written = json.loads(header.after_json)
    assert written["imported"]["profiles"] == 1
    rows = db.exec(select(AuditLog).where(AuditLog.id > header.id, AuditLog.id <= written["last"])).all()
    assert len(rows) == written["count"]
    assert {(row.entity_type, row.entity_id): (json.loads(row.before_json), json.loads(row.after_json)) for row in rows} == {
        # bpm 145 stays, darkness is the same in both: neither is a change. The track the file says nothing new about has no row.
        ("track", rated["track"]): (
            {"key_text": None, "energy": 3, "personal_status": "favorite", "notes": "το κρατάω", "tags_removed": [rated["calm"]]},
            {"key_text": "Am", "energy": 9, "personal_status": "unknown", "notes": None, "tags_added": [rated["wild"]]}),
        ("artist_profile", rated["artist"]): ({"notes": "δικά μου"}, {"notes": "του αρχείου"}),
    }


def test_the_undo_of_a_bulk_edit_brings_the_tracks_ratings_and_tags_back(db, rated):
    batch_id = import_metadata(db, rated["payload"])["batch_id"]
    undone = bulk_edit.undo_batch(db, batch_id)
    assert (undone["restored"], undone["kept"]) == (1, 0)
    db.expire_all()
    profile = db.get(TrackDJProfile, rated["track"])
    assert (profile.energy, profile.darkness, profile.personal_status, profile.notes) == (3, 4, "favorite", "το κρατάω")
    assert db.exec(select(TrackTag.tag_id).where(TrackTag.track_id == rated["track"])).all() == [rated["calm"]]
    # Not the undo's: what the import filled in, and the artists' profiles. The backup has both.
    assert db.get(Track, rated["track"]).key_text == "Am"
    assert db.get(ArtistProfile, rated["artist"]).notes == "του αρχείου"


def test_the_answer_keeps_every_key_its_callers_read(db, rated):
    result = import_metadata(db, rated["payload"])
    assert set(result) == {
        "analysis_tracks", "profiles", "tags", "track_tags", "artist_profiles", "sets", "set_tracks", "set_transitions",
        "skipped_set_transitions", "pair_notes", "play_events", "skipped_facets", "skipped_facet_links",
        "replaced_facet_values", "matched_tracks", "skipped_tracks", "unmatched_track_ids", "ambiguous_track_ids",
        "conflicts", "batch_id",
    }
    assert (result["matched_tracks"], result["profiles"], result["replaced_facet_values"]) == (2, 1, 1)
