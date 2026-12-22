"""Method 7 persists the declared feature rows beside the byte-identical method 6 structure."""

import json
from dataclasses import replace
from pathlib import Path

import numpy as np
import pytest
from sqlalchemy import text
from sqlmodel import select

from app.db import init_db, schema_pending
from app.models import Track, TrackStructure
from app.services import drop_entrances as de
from app.services import track_structure as ts
from app.services.audio_analysis import _store_structure
from app.services.schema_contract import validate_schema_compatibility
from tests.test_drop_entrances import _beats


# Captured from the method 6 writer for _two_entrances(0.16).
V6_DATA = (
    '{"sections":[{"start_s":0.0,"beats":128,"bass":false,"level":0.294},'
    '{"start_s":64.0,"beats":32,"bass":true,"level":1.0,"role":"groove","entrance_drop":true},'
    '{"start_s":80.0,"beats":16,"bass":false,"level":0.261},'
    '{"start_s":88.0,"beats":48,"bass":true,"level":1.0,"role":"drop"}],'
    '"anchors":[64.0,88.0],"phrases":[0.0,16.0,32.0,48.0,64.0,80.0,88.0,104.0],"fills":[],"bpm":null}'
)


def _two_entrances(highs):
    beats = _beats(highs=highs)
    # A second, quieter stop and return inside the track.
    for name in ("per_beat", "swing"):
        beats[name][:, 160:176] = beats[name][:, 112:128]
    beats["power"][160:176] = beats["power"][112:128]
    beats["power"][160:176, 2] = 0.12
    beats["per_beat"][-1, 160:176] = 0.12
    return beats


def _track_id(db):
    track = Track(absolute_path="/synthetic/entrances.wav")
    db.add(track)
    db.flush()
    return track.id


def _write_and_read(db, track_id, structure):
    _store_structure(db, track_id, structure)
    db.commit()
    db.expire_all()
    return db.exec(select(TrackStructure).where(TrackStructure.track_id == track_id)).one()


@pytest.mark.parametrize("highs, marked", [(0.16, [1]), (0.12, [])])
def test_round_trip_keeps_every_candidate_at_full_precision(db, highs, marked):
    beats = _two_entrances(highs)
    structure = ts.structure_from_beats(**beats, grid_confidence=0.8, downbeat_confidence=0.5)
    row = _write_and_read(db, _track_id(db), structure)
    assert row.version == ts.VERSION == 8
    if marked:
        assert row.data == V6_DATA
    payload = json.loads(row.entrances)
    assert payload["set"] == de.FEATURE_SET == 1
    candidates = payload["rows"]
    assert [(item["i"], item["beat"]) for item in candidates] == [(1, 128), (3, 176)]
    assert len(de.FEATURES) == 57
    assert all(len(item["x"]) == len(de.FEATURES) for item in candidates)
    assert all(type(value) is float for item in candidates for value in item["x"])

    starts = np.array([128, 176])
    original = de._measure(
        beats["per_beat"], beats["swing"], beats["power"], starts, np.array([128, 16]), starts,
        np.array([128, 176]), np.array([0, 32, 64, 96, 128, 160, 176, 208]),
    )
    expected = np.column_stack([original[name] for name in de.FEATURES])
    values = np.asarray([item["x"] for item in candidates])
    np.testing.assert_array_equal(values, expected)
    coef = np.asarray(list(de.WEIGHTS.values())).T[2]
    scores = de.probability(de.standardized(values), de.INTERCEPT, coef)
    np.testing.assert_array_equal(scores, de._scores(original))
    assert [candidates[i]["i"] for i in de._peaks(starts, scores)] == marked
    assert [i for i, section in enumerate(structure.sections) if section.entrance_drop] == marked
    assert [i for i, section in enumerate(json.loads(row.data)["sections"]) if section.get("entrance_drop")] == marked


def test_guarded_empty_rows_and_no_structure_have_distinct_storage(db):
    track_id = _track_id(db)
    beats = _beats()
    measured = ts.structure_from_beats(**beats, grid_confidence=0.8, downbeat_confidence=0.5)
    assert json.loads(_write_and_read(db, track_id, measured).entrances)["rows"]

    guarded = ts.structure_from_beats(**beats, grid_confidence=0.799, downbeat_confidence=0.5)
    row = _write_and_read(db, track_id, guarded)
    assert row.data is not None
    assert json.loads(row.entrances) == {"set": de.FEATURE_SET, "rows": []}

    row = _write_and_read(db, track_id, None)
    assert row.data is None and row.entrances is None


def test_malformed_feature_rows_are_ignored_when_storing(db):
    structure = ts.structure_from_beats(**_beats(), grid_confidence=0.8, downbeat_confidence=0.5)
    (entrance,) = structure.entrances
    bad_length = replace(entrance, x=entrance.x[:-1])
    bad_value = replace(entrance, x=(float("nan"), *entrance.x[1:]))
    row = _write_and_read(db, _track_id(db), replace(structure, entrances=(bad_length, bad_value, entrance)))
    assert json.loads(row.entrances)["rows"] == [{"i": entrance.section, "beat": entrance.beat, "x": list(entrance.x)}]


def test_v6_catalog_signals_pending_upgrade_and_preserves_its_structure(db):
    track_id = _track_id(db)
    db.add(TrackStructure(track_id=track_id, version=6, data=V6_DATA))
    db.commit()
    db.execute(text("ALTER TABLE track_structures DROP COLUMN entrances"))
    db.execute(text("DROP TABLE drop_verdicts"))
    db.execute(text("DROP TABLE drop_models"))
    db.commit()
    catalog = Path(db.bind.url.database)
    validate_schema_compatibility(catalog)
    assert schema_pending(catalog, None)

    init_db()
    assert not schema_pending(catalog, None)
    validate_schema_compatibility(catalog)
    db.expire_all()
    row = db.exec(select(TrackStructure).where(TrackStructure.track_id == track_id)).one()
    assert (row.version, row.data, row.entrances) == (6, V6_DATA, None)
