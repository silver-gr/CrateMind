"""«Ανάλυση στη φόρτωση»: one track a deck holds, analysed only for what it lacks, without waiting for the decks."""
from __future__ import annotations

import inspect
import json
from datetime import UTC, datetime
from pathlib import Path

import pytest
from sqlmodel import Session, select

import app.api.scan
import app.config as cfg
from app.api import deck_rescue
from app.db import reindex_track
from app.jobs import worker
from app.models import Job, Track, TrackBeatgrid
from app.services import audio_analysis

BUSY = "Εκτελείται ήδη άλλη εργασία"
NONE_MATCHED = "Δεν βρέθηκαν κομμάτια για ανάλυση"
ALREADY = {"detail": "Το κομμάτι είναι ήδη αναλυμένο.", "code": "already_analyzed"}


@pytest.fixture(autouse=True)
def fresh_settings():
    yield
    cfg.get_settings.cache_clear()  # after monkeypatch restores the environment


@pytest.fixture
def ffmpeg(monkeypatch):
    monkeypatch.setenv("CRATEMIND_FFMPEG_PATH", "/opt/cratemind/ffmpeg")
    cfg.get_settings.cache_clear()


@pytest.fixture
def captured(monkeypatch):
    calls = []

    def start(job_id, force=False, limit=None, plan_path=None):
        calls.append((job_id, force, limit, plan_path))
        return True

    monkeypatch.setattr(worker, "start_analyze", start)
    yield calls
    for call in calls:
        if call[3]:
            Path(call[3]).unlink(missing_ok=True)


def _engine():
    import app.db as dbmod
    return dbmod.get_engine()


def _tracks(*rows: dict) -> list[int]:
    with Session(_engine()) as session:
        tracks = [Track(**row) for row in rows]
        session.add_all(tracks)
        session.commit()
        for track in tracks:
            reindex_track(session, track.id, commit=False)
        session.commit()
        return [track.id for track in tracks]


def _grid(track_id: int, source: str) -> None:
    with Session(_engine()) as session:
        session.add(TrackBeatgrid(track_id=track_id, source=source))
        session.commit()


def _plan(path: str) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def _jobs() -> list[Job]:
    with Session(_engine()) as session:
        return list(session.exec(select(Job)).all())


def _finish_jobs() -> None:
    with Session(_engine()) as session:
        for job in session.exec(select(Job)).all():
            job.status = "done"
            session.add(job)
        session.commit()


def _record_analyze_all(monkeypatch, result=None) -> dict:
    received: dict = {}

    def analyze_all(session, **kwargs):
        received.update(kwargs)
        return result or {"analyzed": 0, "failed": 0}

    monkeypatch.setattr(audio_analysis, "analyze_all", analyze_all)
    return received


def _on_load(client, track_id: int):
    return client.post("/api/scan/analyze", json={"track_ids": [track_id], "on_load": True})


def test_on_load_takes_exactly_one_track(client):
    for body in ({"track_ids": [1, 2], "on_load": True}, {"query": "", "on_load": True}, {"on_load": True},
                 {"track_ids": [1], "on_load": True, "dry_run": True}):
        assert client.post("/api/scan/analyze", json=body).status_code == 422, body


def test_on_load_plan_carries_the_flag_and_the_folder_windows(client, ffmpeg, captured, monkeypatch):
    monkeypatch.setattr(audio_analysis, "_decks_wait", True)
    (track_id,) = _tracks({"absolute_path": "/z/1.mp3"})
    response = client.post("/api/scan/analyze", json={
        "track_ids": [track_id], "on_load": True, "tempo_range": "mixed", "root_ranges": {"/z": "slow"},
    })
    assert response.status_code == 200, response.text
    ((job_id, force, limit, plan_path),) = captured
    assert (job_id, force, limit) == (response.json()["id"], False, None)
    assert _plan(plan_path) == {"tempo_range": "mixed", "root_ranges": {"/z": "slow"}, "track_ids": [track_id],
                                "scoped": True, "on_load": True}

    # Without the flag a scoped plan is today's, byte for byte.
    _finish_jobs()
    response = client.post("/api/scan/analyze", json={
        "track_ids": [track_id], "tempo_range": "mixed", "root_ranges": {"/z": "slow"},
    })
    assert response.status_code == 200, response.text
    assert _plan(captured[1][3]) == {"tempo_range": "mixed", "root_ranges": {}, "track_ids": [track_id],
                                     "scoped": True}


def test_an_analysed_track_with_our_grid_waits_for_nothing(client, ffmpeg, captured):
    (track_id,) = _tracks({"absolute_path": "/z/1.mp3", "analyzed_at": datetime.now(UTC)})
    _grid(track_id, "cratemind")
    response = _on_load(client, track_id)
    assert response.status_code == 409
    assert response.json() == ALREADY
    assert _jobs() == [] and captured == []


def test_an_analysed_track_without_a_grid_row_waits(client, ffmpeg, captured):
    (track_id,) = _tracks({"absolute_path": "/z/1.mp3", "analyzed_at": datetime.now(UTC)})
    response = _on_load(client, track_id)
    assert response.status_code == 200, response.text
    assert len(captured) == 1


def test_a_track_that_never_decodes_waits_for_nothing(client, ffmpeg, captured):
    (track_id,) = _tracks({"absolute_path": "/z/1.mp3", "analyzed_at": datetime.now(UTC),
                           "analysis_error": "decode: x"})
    response = _on_load(client, track_id)
    assert response.status_code == 409
    assert response.json() == ALREADY
    assert _jobs() == [] and captured == []


def test_a_djay_grid_alone_still_waits(client, ffmpeg, captured):
    (track_id,) = _tracks({"absolute_path": "/z/1.mp3", "analyzed_at": datetime.now(UTC)})
    _grid(track_id, "djay")
    response = _on_load(client, track_id)
    assert response.status_code == 200, response.text
    assert len(captured) == 1


def test_a_missing_track_is_not_found(client, ffmpeg, captured):
    (track_id,) = _tracks({"absolute_path": "/z/1.mp3", "missing": True})
    response = _on_load(client, track_id)
    assert response.status_code == 400
    assert response.json()["detail"] == NONE_MATCHED
    assert _jobs() == [] and captured == []


def test_busy_answers_without_a_code_but_settles_an_analysed_track(client, ffmpeg, captured):
    waiting, done = _tracks({"absolute_path": "/z/1.mp3"},
                            {"absolute_path": "/z/2.mp3", "analyzed_at": datetime.now(UTC)})
    _grid(done, "cratemind")
    with Session(_engine()) as session:
        worker.create_job(session, "scan")
    response = _on_load(client, waiting)
    assert response.status_code == 409
    body = response.json()
    assert "code" not in body
    assert body["detail"].startswith(BUSY)
    assert [job.kind for job in _jobs()] == ["scan"]
    assert captured == []

    response = _on_load(client, done)
    assert response.status_code == 409
    assert response.json() == ALREADY


def test_no_ffmpeg_refuses(client, captured, monkeypatch):
    monkeypatch.setattr(cfg.shutil, "which", lambda name: None)
    cfg.get_settings.cache_clear()
    (track_id,) = _tracks({"absolute_path": "/z/1.mp3"})
    response = _on_load(client, track_id)
    assert response.status_code == 400
    assert "ffmpeg" in response.json()["detail"]
    assert _jobs() == [] and captured == []


def test_the_child_fills_in_only_what_the_track_lacks(db, monkeypatch):
    monkeypatch.setattr(audio_analysis, "_decks_wait", True)
    received = _record_analyze_all(monkeypatch)
    plan_path = worker.write_analysis_plan(
        {"tempo_range": "mixed", "root_ranges": {"/z": "slow"}, "track_ids": [7], "scoped": True, "on_load": True})
    job = worker.create_job(db, "analyze")
    worker._run_analyze(job.id, False, None, plan_path)
    assert received["force"] is False and received["only_unprocessed"] is True
    assert received["local_only"] is True and received["limit"] is None
    assert received["track_ids"] == [7]
    assert received["root_ranges"] == {"/z": "slow"}
    assert audio_analysis._decks_wait is False

    # A scoped plan without the flag is forced and keeps waiting for the decks.
    monkeypatch.setattr(audio_analysis, "_decks_wait", True)
    received.clear()
    plan_path = worker.write_analysis_plan(
        {"tempo_range": "mixed", "root_ranges": {}, "track_ids": [7], "scoped": True})
    job = worker.create_job(db, "analyze")
    worker._run_analyze(job.id, False, None, plan_path)
    assert received["force"] is True
    assert audio_analysis._decks_wait is True


def test_wait_for_decks_returns_at_once_after_ignore_decks(db, monkeypatch):
    monkeypatch.setattr(audio_analysis, "_decks_wait", True)
    monkeypatch.setattr(audio_analysis, "PLAYBACK_POLL_S", 0)
    answers = iter([True, False])
    asked = []

    def playing():
        asked.append(True)
        return next(answers)

    monkeypatch.setattr(deck_rescue, "deck_playing", playing)
    job = Job(kind="analyze", status="running", message="analyzing 1 new track")
    db.add(job)
    db.commit()
    audio_analysis._wait_for_decks(db.get_bind(), job.id)
    assert len(asked) == 2
    db.refresh(job)
    assert job.message == "analyzing 1 new track"

    audio_analysis.ignore_decks()
    asked.clear()

    def always():
        asked.append(True)
        return True

    monkeypatch.setattr(deck_rescue, "deck_playing", always)
    audio_analysis._wait_for_decks(db.get_bind(), job.id)
    assert asked == []
    db.refresh(job)
    assert job.message == "analyzing 1 new track"


def test_an_on_load_child_never_regroups_the_families(db, monkeypatch):
    monkeypatch.setattr(audio_analysis, "_decks_wait", True)
    calls = []

    def families(session, **kwargs):
        calls.append(kwargs)
        return {"families": 0}

    monkeypatch.setattr(audio_analysis, "detect_families", families)
    audio_analysis.analyze_all(db, local_only=True, only_unprocessed=True)
    assert len(calls) == 1

    audio_analysis.ignore_decks()
    result = audio_analysis.analyze_all(db, local_only=True, only_unprocessed=True)
    assert len(calls) == 1
    assert "families" not in result


def test_an_on_load_child_makes_no_list_waveforms(db, monkeypatch):
    monkeypatch.setattr(audio_analysis, "_decks_wait", True)
    asked = []

    def targets(session, **kwargs):
        asked.append(kwargs)
        return []

    monkeypatch.setattr(audio_analysis, "_strip_targets", targets)
    audio_analysis.analyze_all(db, local_only=True, only_unprocessed=True)
    assert len(asked) == 1

    audio_analysis.ignore_decks()
    result = audio_analysis.analyze_all(db, local_only=True, only_unprocessed=True)
    assert len(asked) == 1  # the selection is not even asked, so job.total counts no strip
    assert result["strips"] == 0


def test_the_api_process_never_imports_the_analysis():
    assert "audio_analysis" not in inspect.getsource(app.api.scan)
