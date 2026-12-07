"""The bare search token `risky` and the CSV's two profile columns."""
from __future__ import annotations

import csv

from app.models import Track, TrackDJProfile
from app.services import search, taste_profile
from app.services.exporter_csv import _COLUMNS, HEADERS, export_csv

PROFILES = {
    "switch-on": {"crowd_risk": "risky"},
    "old-weird": {"weirdness": 7},
    "switch-off": {"weirdness": 9, "crowd_risk": "ok"},
    "mild": {"weirdness": 6},
    "retired": {"personal_status": "retired"},
    "old-word": {"weirdness": 8, "crowd_risk": "high"},
    "no-profile": None,
}
RISKY = {"switch-on", "old-weird", "old-word"}


def _library(db) -> None:
    for name, profile in PROFILES.items():
        track = Track(absolute_path=f"/{name}.wav", title=name)
        db.add(track)
        db.commit()
        if profile is not None:
            db.add(TrackDJProfile(track_id=track.id, **profile))
    db.commit()


def test_risky_finds_the_switch_and_an_old_weirdness_never_overruled(db):
    _library(db)
    assert {row.title for row in search.search(db, "risky")} == RISKY
    assert search.count(db, "risky") == len(RISKY)


def test_not_risky_keeps_the_rest_and_tracks_without_a_profile(db):
    _library(db)
    assert {row.title for row in search.search(db, "-risky")} == set(PROFILES) - RISKY


def test_the_search_agrees_with_the_rule_for_one_profile(db):
    _library(db)
    found = {row.title for row in search.search(db, "risky")}
    for name, profile in PROFILES.items():
        prof = TrackDJProfile(track_id=1, **profile) if profile is not None else None
        assert taste_profile.floor_risk(prof) is (name in found), name


def test_status_is_not_part_of_risky(db):
    _library(db)
    assert {row.title for row in search.search(db, "status:retired")} == {"retired"}
    assert "retired" not in {row.title for row in search.search(db, "risky")}


def test_the_csv_adds_voice_and_floor_risk_after_the_older_columns_and_moves_none(db, tmp_path):
    # The shown key joined after them on 2026-12-06 and its source on 2026-12-07 (tests/test_export_greek.py);
    # columns are only ever added last.
    assert _COLUMNS[-4:] == ["vocal_density", "crowd_risk", "effective_key", "key_source"]
    assert _COLUMNS[-5] == "bpm_source"
    assert "chaos_level" not in _COLUMNS
    track = Track(absolute_path="/a.wav", title="A")
    plain = Track(absolute_path="/b.wav", title="B")
    db.add_all([track, plain])
    db.commit()
    db.add(TrackDJProfile(track_id=track.id, vocal_density="vocal", crowd_risk="risky"))
    db.commit()
    exported = export_csv(db, [track, plain], tmp_path / "tracks.csv")
    with exported.open(encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle, delimiter=";")
        rows = list(reader)
    assert reader.fieldnames[: len(_COLUMNS)] == [HEADERS[c] for c in _COLUMNS]
    voice, risk = HEADERS["vocal_density"], HEADERS["crowd_risk"]
    assert (rows[0][voice], rows[0][risk]) == ("vocal", "risky")
    assert (rows[1][voice], rows[1][risk]) == ("", "")
