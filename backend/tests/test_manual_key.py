"""A key picked by hand (`tracks.key_manual`): stored only in CrateMind, shown before the key tag and the three
analyses, and written by nothing but its two routes. Hand-built rows and tmp_path files only."""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
from sqlmodel import Session, select

from app.models import AuditLog, Track
from app.services import musical_key, recommender, scanner, search
from tests.conftest import make_wav

APP = Path(__file__).resolve().parents[1] / "app"
VECTORS = json.loads((Path(__file__).parent / "fixtures/twins/key_vectors.json").read_text(encoding="utf-8"))["vectors"]
# A tag and three analyses that all say something else than the hand key of these tests.
OTHER = {"key_text": "Am", "key_djay": "E minor", "key_traktor": "Bb minor", "key_analyzed": "C major",
         "key_analyzed_confidence": 0.95, "key_analyzed_method": "cqt-octave-trained-v2"}


def _session() -> Session:
    from app.db import get_engine

    return Session(get_engine(), expire_on_commit=False)


def _make(name: str = "a", **values) -> int:
    with _session() as session:
        track = Track(absolute_path=f"/x/{name}.wav", file_name=f"{name}.wav", **values)
        session.add(track)
        session.commit()
        return track.id


def _row(track_id: int) -> Track:
    with _session() as session:
        return session.get(Track, track_id)


def _audits() -> list[AuditLog]:
    with _session() as session:
        return list(session.exec(select(AuditLog).where(AuditLog.action == "key_manual_update")
                                 .order_by(AuditLog.id)).all())


@pytest.mark.parametrize("typed,code", [("5A", "5A"), (" 5a ", "5A"), ("Cm", "5A"), ("C minor", "5A"), ("10m", "5A"),
                                        ("E♭ major", "5B"), ("F#", "2B"), ("12d", "7B")])
def test_a_pick_is_stored_as_its_camelot_code_whatever_the_notation(client, typed, code):
    tid = _make(**OTHER)
    response = client.post(f"/api/tracks/{tid}/key", json={"value": typed})
    assert response.status_code == 200, response.text
    assert response.json() == {"track_id": tid, "key_manual": code, "effective_key": code}
    row = _row(tid)
    assert row.key_manual == code
    # Only the one column moved: the tag and the analyses are as they were.
    assert {name: getattr(row, name) for name in OTHER} == OTHER
    audits = _audits()
    assert [(a.entity_type, a.entity_id) for a in audits] == [("track", tid)]
    assert (json.loads(audits[0].before_json), json.loads(audits[0].after_json)) == ({"key_manual": None},
                                                                                     {"key_manual": code})


def test_every_slice_of_the_wheel_is_a_key_the_route_takes_as_it_is(client):
    """The picker sends the wheel's 24 Camelot codes (frontend ALL_CAMELOT: 1-12 with A and B)."""
    tid = _make()
    assert len(set(musical_key.ALL_CAMELOT)) == 24
    for code in musical_key.ALL_CAMELOT:
        assert client.post(f"/api/tracks/{tid}/key", json={"value": code}).json()["key_manual"] == code
        assert client.get("/api/tracks/count", params={"q": f"key:{code}"}).json()["count"] == 1


def test_a_hand_key_outranks_the_tag_and_the_analyses_wherever_a_key_is_read(client):
    tid, other = _make(**OTHER), _make("b", **OTHER)
    assert client.post(f"/api/tracks/{tid}/key", json={"value": "5A"}).status_code == 200
    detail = client.get(f"/api/tracks/{tid}").json()["track"]
    assert (detail["key_manual"], detail["key_text"]) == ("5A", "Am")
    listed = {row["id"]: row["key_manual"] for row in client.get("/api/tracks").json()}
    assert listed == {tid: "5A", other: None}
    with _session() as session:
        assert [t.id for t in search.search(session, "key:5A")] == [tid]
        assert [t.id for t in search.search(session, "key:8A")] == [other]
        assert [t.id for t in search.search(session, "sort:key")] == [tid, other]
        row = session.get(Track, tid)
        shown = musical_key.resolve_key(row.key_text, row.key_djay, row.key_analyzed, row.key_analyzed_confidence,
                                        row.key_analyzed_method, row.key_traktor, row.key_manual)
        assert (shown.key, shown.source, shown.uncertain) == ("5A", "manual", False)
        assert recommender.effective_key(row) == "5A" and recommender.key_weight(row) == 1.0
    stats = client.get("/api/tracks/key-stats").json()
    assert (stats["manual"], stats["metadata"], stats["counts"]["5A"], stats["counts"]["8A"]) == (1, 1, 1, 1)
    assert client.get("/api/tracks/count", params={"q": "key:5A"}).json()["count"] == 1


def test_a_marked_key_counts_fully_once_it_is_picked_by_hand(client):
    """Three analyses that differ show Traktor's key with the mark and a weight of 0.4; the pick has neither."""
    tid = _make(**{**OTHER, "key_text": None})
    before = _row(tid)
    assert recommender.key_weight(before) == musical_key.APP_KEY_WEIGHT
    client.post(f"/api/tracks/{tid}/key", json={"value": "3A"})
    after = _row(tid)
    assert recommender.effective_key(after) == "3A" and recommender.key_weight(after) == 1.0


@pytest.mark.parametrize("body", [{"value": "weird"}, {"value": ""}, {"value": "13A"}, {"value": "H minor"},
                                  {"value": None}, {}, {"value": 8}])
def test_what_is_not_a_key_is_refused_and_nothing_is_written(client, body):
    tid = _make(**OTHER)
    response = client.post(f"/api/tracks/{tid}/key", json=body)
    assert response.status_code == 422
    if isinstance(body.get("value"), str):
        assert response.json()["detail"] == "Αυτό δεν είναι key"
    assert _row(tid).key_manual is None and _audits() == []


def test_an_unknown_track_is_a_404(client):
    assert client.post("/api/tracks/999/key", json={"value": "8A"}).status_code == 404
    assert client.delete("/api/tracks/999/key").status_code == 404


def test_the_same_key_again_writes_no_second_audit_row_and_another_key_records_the_old_one(client):
    tid = _make()
    for value in ("8A", "Am", "9B"):
        assert client.post(f"/api/tracks/{tid}/key", json={"value": value}).status_code == 200
    assert [(json.loads(a.before_json)["key_manual"], json.loads(a.after_json)["key_manual"]) for a in _audits()] == [
        (None, "8A"), ("8A", "9B")]


def test_a_reset_empties_only_the_column_and_the_automatic_rule_decides_again(client):
    tid = _make(**OTHER)
    client.post(f"/api/tracks/{tid}/key", json={"value": "5A"})
    response = client.delete(f"/api/tracks/{tid}/key")
    assert response.status_code == 200
    assert response.json() == {"track_id": tid, "key_manual": None, "effective_key": "Am"}
    row = _row(tid)
    assert row.key_manual is None and {name: getattr(row, name) for name in OTHER} == OTHER
    assert [json.loads(a.after_json)["key_manual"] for a in _audits()] == ["5A", None]
    # A second reset, and a reset of a track that never had a hand key, write nothing.
    assert client.delete(f"/api/tracks/{tid}/key").json()["key_manual"] is None
    assert client.delete(f"/api/tracks/{_make('b')}/key").json() == {
        "track_id": tid + 1, "key_manual": None, "effective_key": None}
    assert len(_audits()) == 2


def test_a_blank_or_absent_hand_key_resolves_exactly_as_the_rule_without_it():
    """The column starts empty: for every vector from before the hand key, the answer is the six-argument rule's."""
    older = [vector for vector in VECTORS if "key_manual" not in vector["track"] and "key_keynet" not in vector["track"]]
    assert len(older) == 629
    for vector in older:
        f = vector["track"]
        args = (f["key_text"], f["key_djay"], f["key_analyzed"], f["key_analyzed_confidence"], f["key_analyzed_method"],
                f["key_traktor"])
        plain = musical_key.resolve_key(*args)
        assert (plain.key, plain.uncertain) == (vector["key"], vector["uncertain"])
        for blank in (None, "", "   "):
            assert musical_key.resolve_key(*args, blank) == plain
            assert musical_key.normalized_effective_key(*args, blank) == musical_key.to_camelot(vector["key"])


@pytest.mark.parametrize("mode", ["full", "delta"])
def test_a_scan_never_writes_or_clears_a_hand_key(db, tmp_path, monkeypatch, mode):
    monkeypatch.setattr(scanner, "_has_available_duplicate", lambda *_: False)
    lib = tmp_path / "lib"
    make_wav(lib / "picked.wav", freq_seed=1)
    make_wav(lib / "plain.wav", freq_seed=2)
    scanner.scan(db, [lib])
    assert db.exec(select(Track.key_manual)).all() == [None, None]
    picked = db.exec(select(Track).where(Track.file_name == "picked.wav")).one()
    picked.key_manual = "5A"
    db.add(picked)
    db.commit()
    scanner.scan(db, [lib], mode=mode)                     # the file as it was
    make_wav(lib / "picked.wav", freq_seed=3)               # the file changed on disk
    make_wav(lib / "plain.wav", freq_seed=4)
    scanner.scan(db, [lib], mode=mode)
    db.expire_all()
    assert dict(db.exec(select(Track.file_name, Track.key_manual)).all()) == {"picked.wav": "5A", "plain.wav": None}


@pytest.mark.parametrize("old,new,kept", [("5A", None, "5A"), ("5A", "9B", "9B"), (None, "9B", "9B"), (None, None, None)])
def test_a_moved_file_merge_keeps_the_survivors_hand_key_and_else_carries_the_old_rows(db, old, new, kept):
    a = Track(absolute_path="/lib/old.wav", file_name="old.wav", missing=True, key_manual=old)
    b = Track(absolute_path="/lib/new.wav", file_name="new.wav", key_manual=new)
    db.add_all([a, b])
    db.commit()
    old_id, new_id = a.id, b.id
    assert scanner.merge_tracks(db, [(old_id, new_id)]) == 1
    db.commit()
    db.expire_all()
    assert db.get(Track, old_id) is None and db.get(Track, new_id).key_manual == kept


def test_only_the_two_routes_write_the_column():
    """Scans, analyses and the djay and Traktor imports never write or clear it: no file of the app but the route's
    assigns `key_manual`, and the three readers only pass it on."""
    mentions = {str(path.relative_to(APP)) for path in APP.rglob("*.py") if "key_manual" in path.read_text(encoding="utf-8")}
    # replace_file names the column only to say the merge carries it; it assigns nothing.
    assert mentions == {"models.py", "db.py", "api/tracks.py", "services/musical_key.py", "services/search.py",
                        "services/recommender.py", "services/replace_file.py"}
    writers = {name for name in mentions
               if any(mark in (APP / name).read_text(encoding="utf-8") for mark in ("key_manual =", "SET key_manual"))}
    assert writers == {"api/tracks.py"}


def test_desktop_core_key_routes_without_dsp(tmp_path):
    script = '''
import sys
from app.config import get_settings, Settings
get_settings.cache_clear()
import app.config
app.config.get_settings = lambda: Settings(_env_file=None)
from fastapi.testclient import TestClient
from sqlmodel import Session
from app.app_factory import create_app
from app.models import Track
app = create_app("desktop-core")
with TestClient(app) as client:
    from app.db import get_engine
    with Session(get_engine(), expire_on_commit=False) as session:
        track = Track(absolute_path="/x/d.wav", file_name="d.wav", key_text="Am")
        session.add(track)
        session.commit()
    up = client.post(f"/api/tracks/{track.id}/key", json={"value": "C minor"})
    assert up.status_code == 200, up.text
    assert up.json() == {"track_id": track.id, "key_manual": "5A", "effective_key": "5A"}, up.json()
    down = client.delete(f"/api/tracks/{track.id}/key")
    assert down.status_code == 200, down.text
    assert down.json() == {"track_id": track.id, "key_manual": None, "effective_key": "Am"}, down.json()
for name in ("scipy", "librosa", "essentia", "app.services.audio_analysis", "app.api.analysis"):
    assert name not in sys.modules, name
'''
    env = {k: v for k, v in os.environ.items() if not k.startswith("CRATEMIND_")}
    env.update(CRATEMIND_DB_PATH=str(tmp_path / "catalog.sqlite"),
               CRATEMIND_BACKUP_DIR=str(tmp_path / "backups"),
               CRATEMIND_OUTPUT_DIR=str(tmp_path / "out"),
               CRATEMIND_LIBRARY_ROOTS=str(tmp_path / "lib"),
               CRATEMIND_RUNTIME_PROFILE="desktop-core")
    result = subprocess.run([sys.executable, "-c", script], env=env, capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
