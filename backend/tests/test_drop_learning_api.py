"""The drop-learning routes (api/drop_learning.py) and `drops=learned` on the two structure routes."""
from __future__ import annotations

import json
import os
import subprocess
import sys

from sqlalchemy.exc import OperationalError
from sqlmodel import Session, select

from app.models import AuditLog, DropModel, DropVerdict, Track, TrackStructure
from app.services import drop_learning as dl
from app.services.drop_entrances import FEATURE_SET
from tests.test_drop_learning import add_verdict, leaning, make_track


def _session() -> Session:
    from app.db import get_engine

    return Session(get_engine(), expire_on_commit=False)


def _track(xs, **kw) -> tuple[int, list[dict]]:
    with _session() as session:
        return make_track(session, xs, **kw)


def _library(tracks: int, per: int = 2) -> list[tuple[int, float, bool]]:
    """Tracks whose candidates lean «ναι» and «όχι» in turn; one (track, start, the base's own call) per main."""
    targets = []
    for t in range(tracks):
        calls = [(t + k) % 2 == 0 for k in range(per)]
        track_id, sections = _track([leaning(c, 0.03 * t) for c in calls], name=f"lib{t}")
        mains = [s for s in sections if s["bass"]]
        targets += [(track_id, mains[k]["start_s"], calls[k]) for k in range(per)]
    return targets


def _answer(client, track_id: int, start_s: float, verdict: bool):
    response = client.post(f"/api/tracks/{track_id}/drop-verdict", json={"start_s": start_s, "verdict": verdict})
    assert response.status_code == 200, response.text
    return response.json()


def _status(client) -> dict:
    response = client.get("/api/drop-learning")
    assert response.status_code == 200, response.text
    return response.json()


def _rows(model) -> list:
    with _session() as session:
        return list(session.exec(select(model).order_by(model.id)).all())


def _propose(client, targets) -> dict:
    """Answer the first 25 targets as the base calls them; the 25th answer's round."""
    rounds = [_answer(client, *target)["training"] for target in targets[:25]]
    assert rounds[:24] == [None] * 24
    assert rounds[24] is not None
    return rounds[24]


# --- the answer ----------------------------------------------------------------------------------------

def test_an_answer_is_stored_replaced_and_served(client):
    track_id, sections = _track([leaning(True), leaning(False)])
    plain = client.get(f"/api/tracks/{track_id}/structure")
    assert plain.status_code == 200
    with _session() as session:
        row = session.exec(select(TrackStructure).where(TrackStructure.track_id == track_id)).one()
        assert plain.json() == {"track_id": track_id, "version": row.version, "quality": row.quality,
                                **json.loads(row.data)}
    learned = client.get(f"/api/tracks/{track_id}/structure?drops=learned")
    assert learned.json() == plain.json()                       # no model, no answers: the same

    first = _answer(client, track_id, sections[1]["start_s"] + 0.1, True)
    assert first == {"verdict": {"start_s": sections[1]["start_s"], "verdict": True, "counts_as": "trainable"},
                     "training": None}
    served = client.get(f"/api/tracks/{track_id}/structure?drops=learned").json()["sections"]
    assert [s.get("drop_verdict") for s in served] == [None, True, None, None, None]
    assert [s["start_s"] for s in served] == [s["start_s"] for s in sections]

    second = _answer(client, track_id, sections[1]["start_s"], False)
    assert second["verdict"]["verdict"] is False
    verdicts = _rows(DropVerdict)
    assert len(verdicts) == 1 and verdicts[0].verdict is False and verdicts[0].revision == 2
    assert verdicts[0].feature_set == FEATURE_SET and len(json.loads(verdicts[0].features)) == 57
    served = client.get(f"/api/tracks/{track_id}/structure?drops=learned").json()["sections"]
    assert served[1]["drop_verdict"] is False
    assert client.get(f"/api/tracks/{track_id}/structure").content == plain.content   # without it: today's bytes


def test_delete_removes_every_match_within_half_a_beat(client):
    track_id, sections = _track([leaning(True)])
    start = sections[1]["start_s"]
    with _session() as session:                                  # two answers on one entrance, as after a merge
        add_verdict(session, track_id, start + 0.2, False, leaning(True), revision=1)
        add_verdict(session, track_id, start, True, leaning(True), revision=2)
    status = _status(client)
    assert (status["verdicts"], status["trainable"]) == (1, 1)
    served = client.get(f"/api/tracks/{track_id}/structure?drops=learned").json()["sections"]
    assert served[1]["drop_verdict"] is True                     # the newer wins
    gone = client.delete(f"/api/tracks/{track_id}/drop-verdict", params={"start_s": start})
    assert gone.status_code == 200 and gone.json() == {"removed": True}
    assert _rows(DropVerdict) == []
    again = client.delete(f"/api/tracks/{track_id}/drop-verdict", params={"start_s": start})
    assert again.json() == {"removed": False}


def test_a_second_answer_on_a_merged_entrance_replaces_both(client):
    track_id, sections = _track([leaning(True)])
    start = sections[1]["start_s"]
    with _session() as session:
        add_verdict(session, track_id, start + 0.2, False, leaning(True), revision=1)
        add_verdict(session, track_id, start, True, leaning(True), revision=2)
    _answer(client, track_id, start, False)
    assert [(v.verdict, v.revision) for v in _rows(DropVerdict)] == [(False, 3)]


def test_override_only_answers_never_count(client):
    track_id, sections = _track([], mains=2)                     # measured with method 7, no candidate
    result = _answer(client, track_id, sections[3]["start_s"], True)
    assert result["verdict"]["counts_as"] == "override_only"
    status = _status(client)
    assert (status["verdicts"], status["trainable"], status["override_only"], status["since_last"]) == (1, 0, 1, 0)
    served = client.get(f"/api/tracks/{track_id}/structure?drops=learned").json()["sections"]
    assert served[3]["drop_verdict"] is True


# --- rounds --------------------------------------------------------------------------------------------

def test_24_answers_train_nothing_and_the_25th_trains_once(client):
    targets = _library(14)
    for target in targets[:24]:
        assert _answer(client, *target)["training"] is None
    assert _status(client)["since_last"] == 24
    training = _answer(client, *targets[24])["training"]
    assert training["state"] == "proposed" and training["verdicts"] == 25 and training["tracks"] == 13
    with _session() as session:
        assert dl.maybe_train(session) is None                    # a second check right after makes no round
    assert len(_rows(DropModel)) == 1
    status = _status(client)
    assert (status["since_last"], status["proposed"]["id"], status["history"][0]["id"]) == (0, training["id"],
                                                                                            training["id"])


def test_deleting_the_top_revision_and_answering_again_counts_as_new(client):
    targets = _library(14)
    training = _propose(client, targets)
    top = max(v.revision for v in _rows(DropVerdict))
    assert training["trained_through"] == top
    track_id, start, call = targets[24]
    assert client.delete(f"/api/tracks/{track_id}/drop-verdict", params={"start_s": start}).json()["removed"]
    _answer(client, track_id, start, call)
    assert max(v.revision for v in _rows(DropVerdict)) == top + 1
    assert _status(client)["since_last"] == 1


def test_a_changed_answer_counts_as_new(client):
    targets = _library(14)
    _propose(client, targets)
    track_id, start, call = targets[3]
    _answer(client, track_id, start, not call)
    status = _status(client)
    assert (status["verdicts"], status["since_last"]) == (25, 1)


def test_waiting_answers_count_after_the_re_read(client):
    old_id, old_sections = _track(None, mains=2)                 # measured before method 7
    result = _answer(client, old_id, old_sections[1]["start_s"], True)
    assert result["verdict"]["counts_as"] == "waiting"
    _answer(client, old_id, old_sections[3]["start_s"], False)
    status = _status(client)
    assert (status["verdicts"], status["trainable"], status["waiting"], status["since_last"]) == (2, 0, 2, 0)

    targets = _library(14)
    training = _propose(client, targets)                        # Round 1, without them
    assert training["verdicts"] == 25

    with _session() as session:                                  # «Ανάλυση · μόνο νέα» re-reads the old track
        row = session.exec(select(TrackStructure).where(TrackStructure.track_id == old_id)).one()
        row.entrances = json.dumps({"set": FEATURE_SET, "rows": [
            {"i": 1, "beat": 32, "x": leaning(True)}, {"i": 3, "beat": 80, "x": leaning(False)}]})
        session.add(row)
        session.commit()
    before = [(v.id, v.revision, v.features) for v in _rows(DropVerdict)]
    status = _status(client)                                     # counted before the fill, and nothing written
    assert (status["trainable"], status["waiting"], status["since_last"]) == (27, 0, 2)
    assert [(v.id, v.revision, v.features) for v in _rows(DropVerdict)] == before

    _answer(client, *targets[25])                                # the next answer fills them
    filled = {v.start_s: v for v in _rows(DropVerdict) if v.track_id == old_id}
    assert all(v.features is not None and v.revision > training["trained_through"] for v in filled.values())
    assert _status(client)["since_last"] == 3


def test_a_newer_round_supersedes_an_unused_proposal(client):
    targets = _library(28)
    first = _propose(client, targets)
    second = _propose(client, targets[25:])
    assert second["state"] == "proposed"
    states = {row.id: (row.state, row.reason) for row in _rows(DropModel)}
    assert states[first["id"]] == ("not_adopted", "superseded")
    refused = client.post("/api/drop-learning/adopt", json={"id": first["id"]})
    assert refused.status_code == 409 and refused.json()["detail"] == "Υπάρχει νεότερη μάθηση."


def test_adopt_takes_only_the_latest_proposal(client):
    targets = _library(14)
    training = _propose(client, targets)
    adopted = client.post("/api/drop-learning/adopt", json={"id": training["id"]})
    assert adopted.status_code == 200, adopted.text
    status = adopted.json()
    assert status["active"]["id"] == training["id"] and status["active"]["adopted"] is True
    assert status["previous"] is None and status["proposed"] is None
    again = client.post("/api/drop-learning/adopt", json={"id": training["id"]})
    assert again.status_code == 409 and again.json()["detail"] == "Υπάρχει νεότερη μάθηση."
    with _session() as session:
        logs = session.exec(select(AuditLog).where(AuditLog.action == "drop_model_adopt")).all()
    assert [(log.entity_type, log.entity_id) for log in logs] == [("drop_model", training["id"])]


def test_revert_swaps_through_the_base(client):
    nothing = client.post("/api/drop-learning/revert")
    assert nothing.status_code == 409 and nothing.json()["detail"] == "Δεν υπάρχει προηγούμενο μοντέλο."
    targets = _library(28)
    training = _propose(client, targets)
    client.post("/api/drop-learning/adopt", json={"id": training["id"]})
    back = client.post("/api/drop-learning/revert").json()
    assert back["active"] is None and back["previous"]["id"] == training["id"]
    forth = client.post("/api/drop-learning/revert").json()
    assert forth["active"]["id"] == training["id"] and forth["previous"] is None

    waiting = _propose(client, targets[25:])                     # a proposal scored against the model in use
    assert waiting["state"] == "proposed"
    swapped = client.post("/api/drop-learning/revert").json()
    assert swapped["proposed"] is None and swapped["active"] is None
    assert {row.id: row.reason for row in _rows(DropModel)}[waiting["id"]] == "superseded"
    refused = client.post("/api/drop-learning/adopt", json={"id": waiting["id"]})
    assert refused.status_code == 409
    with _session() as session:
        logs = session.exec(select(AuditLog).where(AuditLog.action == "drop_model_revert")).all()
    assert len(logs) == 3


# --- reads ---------------------------------------------------------------------------------------------

def test_the_status_writes_nothing(client):
    assert _status(client) == {"verdicts": 0, "trainable": 0, "waiting": 0, "override_only": 0, "since_last": 0,
                               "every": 25, "active": None, "previous": None, "proposed": None, "history": []}
    track_id, sections = _track([leaning(True)])
    with _session() as session:                                   # an answer a POST would fill
        add_verdict(session, track_id, sections[1]["start_s"], True, None)

    def snapshot():
        return [[row.model_dump() for row in _rows(model)] for model in (DropVerdict, DropModel, AuditLog)]

    before = snapshot()
    status = _status(client)
    assert (status["trainable"], status["since_last"]) == (1, 1)
    assert snapshot() == before


def test_the_batch_route_serves_answers_with_each_rows_bpm(client):
    fast, fast_sections = _track([leaning(True)], bpm=120.0)
    slow, slow_sections = _track([leaning(True)], bpm=60.0)
    plain_id, _ = _track([leaning(False)])
    with _session() as session:                                   # 0.4 s off: within half a beat only at 60 BPM
        add_verdict(session, fast, fast_sections[1]["start_s"] + 0.4, True, None)
        add_verdict(session, slow, slow_sections[1]["start_s"] + 0.4, False, None)
    ids = f"{fast},{slow},{plain_id}"
    plain = client.get(f"/api/tracks/structures?ids={ids}")
    learned = client.get(f"/api/tracks/structures?ids={ids}&drops=learned").json()
    assert "drop_verdict" not in learned[str(fast)]["sections"][1]
    assert learned[str(slow)]["sections"][1]["drop_verdict"] is False
    assert learned[str(plain_id)] == plain.json()[str(plain_id)]
    with _session() as session:
        rows = session.exec(select(TrackStructure)).all()
        assert plain.json() == {str(r.track_id): {"quality": r.quality, "sections": json.loads(r.data)["sections"]}
                                for r in rows}
    assert client.get(f"/api/tracks/structures?ids={ids}&drops=other").status_code == 422


def test_an_adopted_model_renames_candidates_on_both_routes(client):
    track_id, _ = _track([leaning(False), leaning(False)], marks=True)
    with _session() as session:
        session.add(DropModel(feature_set=FEATURE_SET, trained_through=0, verdicts=0, tracks=0, state="active",
                              adopted=True, weights=json.dumps({"intercept": 50.0, "coef": dict(zip(
                                  dl.FEATURES, dl._COEF.tolist()))})))
        session.commit()
    one = client.get(f"/api/tracks/{track_id}/structure?drops=learned").json()["sections"]
    many = client.get(f"/api/tracks/structures?ids={track_id}&drops=learned").json()[str(track_id)]["sections"]
    assert one == many
    assert [i for i, s in enumerate(one) if s.get("entrance_drop")] == [1, 3]
    plain = client.get(f"/api/tracks/{track_id}/structure").json()["sections"]
    assert not any(s.get("entrance_drop") for s in plain)


# --- refusals ------------------------------------------------------------------------------------------

def test_greek_refusals(client, monkeypatch):
    track_id, sections = _track([leaning(True)])
    with _session() as session:
        bare = Track(absolute_path="/x/bare.wav", file_name="bare.wav")
        session.add(bare)
        session.commit()
        bare_id = bare.id
    for tid in (bare_id, 99999):
        missing = client.post(f"/api/tracks/{tid}/drop-verdict", json={"start_s": 1.0, "verdict": True})
        assert missing.status_code == 404 and missing.json()["detail"] == "Το track δεν έχει μετρημένη δομή."
    no_bass = client.post(f"/api/tracks/{track_id}/drop-verdict", json={"start_s": sections[2]["start_s"],
                                                                        "verdict": True})
    assert no_bass.status_code == 422 and no_bass.json()["detail"] == "Δεν μπαίνει μπάσο σε αυτό το σημείο."
    negative = client.post(f"/api/tracks/{track_id}/drop-verdict", json={"start_s": -1, "verdict": True})
    assert negative.status_code == 422 and negative.json()["detail"] == dl_api_time()
    for bad in ("-1", "inf", "nan"):
        response = client.delete(f"/api/tracks/{track_id}/drop-verdict", params={"start_s": bad})
        assert response.status_code == 422 and response.json()["detail"] == dl_api_time(), bad

    def locked(_session):
        raise OperationalError("BEGIN IMMEDIATE", {}, Exception("database is locked"))

    monkeypatch.setattr(dl, "_lock", locked)
    busy = client.post(f"/api/tracks/{track_id}/drop-verdict", json={"start_s": sections[1]["start_s"],
                                                                     "verdict": True})
    assert busy.status_code == 503
    assert busy.json()["detail"] == "Η συλλογή είναι απασχολημένη. Δεν άλλαξε τίποτα· δοκίμασε ξανά σε λίγο."
    assert client.post("/api/drop-learning/revert").status_code == 503
    assert _rows(DropVerdict) == []


def dl_api_time() -> str:
    from app.api.drop_learning import BAD_TIME

    return BAD_TIME


# --- desktop-core ----------------------------------------------------------------------------------------

def test_desktop_core_routes_without_dsp(tmp_path):
    script = '''
import sys
from app.config import get_settings, Settings
get_settings.cache_clear()
import app.config
app.config.get_settings = lambda: Settings(_env_file=None)
from fastapi.testclient import TestClient
from app.app_factory import create_app
app = create_app("desktop-core")
with TestClient(app) as client:
    from app.db import get_engine
    from sqlmodel import Session
    from tests.test_drop_learning import leaning, make_track
    with Session(get_engine(), expire_on_commit=False) as session:
        track_id, sections = make_track(session, [leaning(True)])
    up = client.post(f"/api/tracks/{track_id}/drop-verdict", json={"start_s": sections[1]["start_s"], "verdict": True})
    assert up.status_code == 200, up.text
    assert up.json()["verdict"]["counts_as"] == "trainable", up.json()
    status = client.get("/api/drop-learning")
    assert status.status_code == 200 and status.json()["verdicts"] == 1, status.text
    revert = client.post("/api/drop-learning/revert")
    assert revert.status_code == 409, revert.text
    served = client.get(f"/api/tracks/{track_id}/structure?drops=learned")
    assert served.json()["sections"][1]["drop_verdict"] is True, served.text
for name in ("scipy", "librosa", "essentia", "app.services.audio_analysis", "app.api.analysis"):
    assert name not in sys.modules, name
'''
    env = {k: v for k, v in os.environ.items() if not k.startswith("CRATEMIND_")}
    env.update(CRATEMIND_DB_PATH=str(tmp_path / "catalog.sqlite"),
               CRATEMIND_BACKUP_DIR=str(tmp_path / "backups"),
               CRATEMIND_OUTPUT_DIR=str(tmp_path / "out"),
               CRATEMIND_LIBRARY_ROOTS=str(tmp_path / "lib"),
               CRATEMIND_RUNTIME_PROFILE="desktop-core")
    result = subprocess.run([sys.executable, "-c", script], env=env, capture_output=True, text=True,
                            cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    assert result.returncode == 0, result.stderr
