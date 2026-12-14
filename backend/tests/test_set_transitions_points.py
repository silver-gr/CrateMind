"""Stored curves and the validation vectors shared with the frontend."""
from __future__ import annotations

import json
from pathlib import Path

import pytest
from sqlmodel import Session, select

from app import db as database
from app.models import AuditLog, DJSet, SetTransition, Track
from app.services.backup import export_json
from app.services.legacy_import import import_metadata
from app.services.set_transitions import curve_points_error
from tests.test_set_transitions import _body, _engine, _list, _set, _track

_FIXTURE = Path(__file__).parent / "fixtures/twins/curve_points_vectors.json"
_SPECIAL = {token: float(token) for token in ("nan", "inf", "-inf")}
_SHAPE = {"eq_lo": {"in": [[0, -1], [0.5, -0.5], [1, 0]]}, "filter": {"out": [[0, -1], [1, 1]]}}


def _read_vectors():
    if not _FIXTURE.is_file():
        raise RuntimeError(f"UNKNOWN: missing curve points vectors at {_FIXTURE}")
    vectors = json.loads(_FIXTURE.read_text(encoding="utf-8"))["vectors"]
    if not vectors:
        raise RuntimeError("UNKNOWN: empty curve points vectors")
    return vectors


_VECTORS = _read_vectors()


def _decode_points(value):
    def decode_line(line):
        if not isinstance(line, list):
            return line
        return [[_SPECIAL.get(part, part) if isinstance(part, str) else part for part in point]
                if isinstance(point, list) else point for point in line]

    if not isinstance(value, dict):
        return value
    return {family: {side: decode_line(line) for side, line in lines.items()}
            if isinstance(lines, dict) else lines for family, lines in value.items()}


@pytest.fixture
def pair(client):
    a = _track(bpm=140.0, key_text="9A", duration=300.0)
    b = _track(bpm=141.0, key_text="9A", duration=280.0)
    return _set(client, [a, b]), a, b


def _post(client, set_id, body):
    # TestClient's json= rejects NaN and infinities before sending the request.
    return client.post(f"/api/sets/{set_id}/transitions", content=json.dumps(body),
                       headers={"Content-Type": "application/json"})


@pytest.mark.parametrize("vector", _VECTORS, ids=lambda vector: vector["name"])
def test_curve_points_validation_vectors(vector):
    value = _decode_points(vector["value"])
    problem = curve_points_error(value, vector["preset"], *vector["anchors"])
    assert (problem is None) is vector["valid"]


@pytest.mark.parametrize("vector", _VECTORS, ids=lambda vector: vector["name"])
def test_curve_points_route_vectors(client, pair, vector):
    set_id, a, b = pair
    out, into = vector["anchors"]
    value = _decode_points(vector["value"])
    preset = vector["preset"]
    response = _post(client, set_id, _body(a, b, preset=preset, out_anchor_s=out, in_anchor_s=into,
                                          curve_points=value))
    if vector["valid"]:
        assert response.status_code == 200, response.text
        assert response.json()["curve_points"] == (value or None)
    else:
        assert response.status_code == 422, response.text
        assert response.json() == {"detail": curve_points_error(value, preset, out, into)}
        assert _list(client, set_id)[0]["persisted"] is False


def test_bare_nan_returns_a_json_error(client, pair):
    set_id, a, b = pair
    response = _post(client, set_id, _body(a, b, preset="custom", curve_points=float("nan"),
                                          out_anchor_s=120, in_anchor_s=0))
    assert response.status_code == 422
    assert response.json() == {"detail": "Τα σημεία καμπύλης πρέπει να δίνονται ως αντικείμενο."}


@pytest.mark.parametrize("replacement", [{"preset": "auto"}, {"preset": "custom", "curve_points": {}},
                                         {"preset": "custom", "curve_points": None}])
def test_shape_round_trip_and_clear_to_sql_null(client, pair, replacement):
    set_id, a, b = pair
    common = _body(a, b, out_anchor_s=120, in_anchor_s=0)
    [unsaved] = _list(client, set_id)
    assert unsaved["preset"] == "auto" and unsaved["curve_points"] is None
    saved = _post(client, set_id, {**common, "preset": "custom", "curve_points": _SHAPE})
    assert saved.status_code == 200, saved.text
    assert saved.json()["curve_points"] == _SHAPE
    assert _list(client, set_id) == [saved.json()]

    cleared = _post(client, set_id, {**common, **replacement})
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["id"] == saved.json()["id"]
    assert cleared.json()["curve_points"] is None and _list(client, set_id) == [cleared.json()]
    with _engine().connect() as conn:
        assert conn.exec_driver_sql("SELECT typeof(curve_points) FROM set_transitions").scalar_one() == "null"


def test_reset_to_auto_keeps_points_in_delete_audit(client, pair):
    set_id, a, b = pair
    response = _post(client, set_id, _body(a, b, preset="custom", curve_points=_SHAPE,
                                          out_anchor_s=120, in_anchor_s=0))
    assert response.status_code == 200, response.text
    assert client.delete(f"/api/sets/{set_id}/transitions/{a}/{b}").json() == {"removed": True}
    [row] = _list(client, set_id)
    assert row["preset"] == "auto" and row["curve_points"] is None and row["persisted"] is False
    with Session(_engine()) as session:
        audit = session.exec(select(AuditLog).where(AuditLog.action == "set_transition_delete")).one()
        assert json.loads(audit.before_json)["curve_points"] == _SHAPE


@pytest.mark.parametrize("preset", ["blend", "auto"])
def test_dormant_points_are_hidden_on_list_and_elsewhere(client, pair, preset):
    source, a, b = pair
    target = _set(client, [a, b], "Προορισμός")
    response = _post(client, source, _body(a, b, preset=preset, out_anchor_s=120, in_anchor_s=0))
    assert response.status_code == 200, response.text
    with _engine().begin() as conn:
        conn.exec_driver_sql("UPDATE set_transitions SET curve_points = ?", (json.dumps(_SHAPE),))
    [listed] = _list(client, source)
    assert listed["preset"] == preset and listed["curve_points"] is None
    offered = client.get(f"/api/sets/{target}/transitions/elsewhere")
    assert offered.status_code == 200, offered.text
    [pair_offer] = offered.json()["pairs"]
    assert pair_offer["transition"]["preset"] == preset and pair_offer["transition"]["curve_points"] is None
    with Session(_engine()) as session:
        assert session.exec(select(SetTransition)).one().curve_points == _SHAPE


def test_metadata_export_and_import_keep_valid_points_and_skip_invalid(client, pair, tmp_path):
    set_id, a, b = pair
    response = _post(client, set_id, _body(a, b, preset="custom", curve_points=_SHAPE,
                                          out_anchor_s=120, in_anchor_s=0))
    assert response.status_code == 200, response.text
    with Session(_engine()) as session:
        export = export_json(session, tmp_path / "metadata.json")
    payload = json.loads(export.read_text(encoding="utf-8"))
    [valid] = payload["set_transitions"]
    assert valid["curve_points"] == _SHAPE

    payload["sets"][0]["title"] = "Εισαγωγή"
    payload["set_transitions"] = [
        {**valid, "curve_points": {"volume": {"out": [[0, float("nan")], [1, 0]]}}},
        {**valid, "preset": "blend"},
        {**valid, "in_anchor_s": None},
        valid,
        {**valid, "from_track_id": b, "to_track_id": a, "preset": "blend", "curve_points": {}},
    ]
    with Session(_engine()) as session:
        result = import_metadata(session, payload)
        assert result["sets"] == 1 and result["set_transitions"] == 2
        assert result["skipped_set_transitions"] == 3
        imported = session.exec(select(DJSet).where(DJSet.title == "Εισαγωγή")).one()
        rows = session.exec(select(SetTransition).where(SetTransition.set_id == imported.id)).all()
        assert {(r.from_track_id, r.to_track_id): r.curve_points for r in rows} == {(a, b): _SHAPE, (b, a): None}
        assert _list(client, imported.id)[0]["curve_points"] == _SHAPE


def test_init_db_adds_a_nullable_json_column_without_rewriting_old_rows(db):
    left = Track(absolute_path="/fixture/left.wav")
    right = Track(absolute_path="/fixture/right.wav")
    dj_set = DJSet(title="Παλιό set")
    db.add_all([left, right, dj_set])
    db.commit()
    with _engine().begin() as conn:
        conn.exec_driver_sql("ALTER TABLE set_transitions DROP COLUMN curve_points")
        conn.exec_driver_sql(
            "INSERT INTO set_transitions (set_id, from_track_id, to_track_id, preset, bars, "
            "volume_curve, eq_curve, filter_curve, tempo_match, updated_at) "
            "VALUES (?, ?, ?, 'blend', 8, 'overlap', 'three_band', 'none', 1, '2026-01-01 00:00:00')",
            (dj_set.id, left.id, right.id),
        )
        before = tuple(conn.exec_driver_sql("SELECT * FROM set_transitions").one())
    database.init_db()
    database.init_db()
    with _engine().connect() as conn:
        points_column = [col for col in conn.exec_driver_sql("PRAGMA table_info(set_transitions)")
                         if col[1] == "curve_points"]
        assert len(points_column) == 1 and tuple(points_column[0][2:5]) == ("JSON", 0, None)
        assert tuple(conn.exec_driver_sql("SELECT * FROM set_transitions").one()) == (*before, None)
