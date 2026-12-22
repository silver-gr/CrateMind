"""«Ανάλυση» in parts: which parts a run does, what waits in each, and the result it leaves on the job. Hermetic: every
measurement is stubbed, so no audio is read."""
import json
import typing
from datetime import UTC, datetime

import pytest

from app.jobs import worker
from app.models import Job, Track, TrackBeatgrid, TrackSound, TrackStructure
from app.runtime_profile import RuntimeProfile, runtime_profile
from app.schemas import AnalysisPart
from app.services import analysis_pending, beatgrid_detect, sound_features, track_structure, waveform_strip
from app.services import audio_analysis as aa

DONE = datetime(2026, 11, 1, tzinfo=UTC)
PARTS = analysis_pending.PARTS
SELECTORS = {"structure": "_grid_targets", "tempo": "_key_targets", "loudness": "_loudness_targets",
             "quality": "_quality_targets", "sound": "_sound_targets", "waveforms": "_strip_targets"}


def test_the_parts_are_one_list():
    assert PARTS == typing.get_args(AnalysisPart) == ("tempo", "structure", "loudness", "quality", "sound", "waveforms")


def _track(db, name, analysed=True, **fields):
    """An analysed track that lacks every later measurement, or one never analysed."""
    track = Track(absolute_path=f"/music/{name}.mp3", file_name=f"{name}.mp3",
                  **({"analyzed_at": DONE, "bpm_analyzed": 140.0, "key_analyzed": "8A"} if analysed else {}), **fields)
    db.add(track)
    db.commit()
    return track


@pytest.fixture
def phases(monkeypatch):
    """Record which phase ran on which tracks; each stores what marks its track done."""
    ran = {}

    def first(path, **_):
        ran.setdefault("first", []).append(path)
        return aa.AnalysisResult(bpm=140.0, key="8A", key_confidence=0.9)

    def phase(part, counts):
        def run(session, track_ids, **_):
            ran[part] = list(track_ids)
            return counts(len(track_ids))
        return run

    monkeypatch.setattr(aa, "analyze_file", first)
    monkeypatch.setattr(aa, "_off_timeline_grids", lambda session, track_ids: [])
    monkeypatch.setattr(aa, "_source_path", lambda track, note=True: track.absolute_path)
    monkeypatch.setattr(aa, "_strip_targets", lambda session, **_: [1, 2])
    monkeypatch.setattr(aa, "detect_grids", phase("structure", lambda n: {
        "grids": 0, "grids_failed": 0, "structures": 0, "structures_failed": 0, "grid_tracks": n, "grid_tracks_failed": 0}))
    monkeypatch.setattr(aa, "detect_keys", phase("keys", lambda n: {"keys": n, "keys_failed": 0}))
    monkeypatch.setattr(aa, "detect_loudness", phase("loudness", lambda n: {"loudness": n, "loudness_failed": 0}))
    monkeypatch.setattr(aa, "detect_quality", phase("quality", lambda n: {"quality": n - 1, "quality_failed": 1}))
    monkeypatch.setattr(aa, "detect_sounds", phase("sound", lambda n: {"sounds": n, "sounds_failed": 0}))
    monkeypatch.setattr(aa, "detect_strips", phase("waveforms", lambda n: {"strips": n, "strips_failed": 0}))
    monkeypatch.setattr(aa, "detect_families", lambda *a, **k: ran.setdefault("families", True) and {"families": 9})
    return ran


def _run(db, parts=None, **more):
    return aa.analyze_all(db, only_unprocessed=True, local_only=True, parts=parts, **more)


def test_without_parts_every_phase_takes_what_it_took(db, phases):
    old, new = _track(db, "old"), _track(db, "new", analysed=False)
    result = _run(db)
    assert phases == {"first": ["/music/new.mp3"], "structure": [old.id, new.id], "keys": [old.id],
                      "loudness": [old.id, new.id], "quality": [old.id, new.id], "sound": [old.id, new.id],
                      "families": True, "waveforms": [1, 2]}
    assert [row["part"] for row in result["parts"]] == list(PARTS)
    assert {row["part"]: (row["asked"], row["done"], row["failed"]) for row in result["parts"]} == {
        "tempo": (2, 2, 0), "structure": (2, 2, 0), "loudness": (2, 2, 0), "quality": (2, 1, 1), "sound": (2, 2, 0),
        "waveforms": (2, 2, 0)}


@pytest.mark.parametrize("part", PARTS)
def test_one_part_alone_selects_and_runs_nothing_else(db, phases, monkeypatch, part):
    old, new = _track(db, "old"), _track(db, "new", analysed=False)
    for other, name in SELECTORS.items():
        if other != part:
            monkeypatch.setattr(aa, name, lambda *a, _name=name, **k: pytest.fail(f"{_name} ran for {part}"))
    job = Job(kind="analyze")
    db.add(job)
    db.commit()
    result = _run(db, [part], job=job)
    ran = {key: value for key, value in phases.items() if value}
    # Without «BPM και key» a grid and a groove wait for the track's BPM; the rest do not need it.
    assert ran == {"tempo": {"first": ["/music/new.mp3"], "keys": [old.id]}, "structure": {"structure": [old.id]},
                   "loudness": {"loudness": [old.id, new.id]}, "quality": {"quality": [old.id, new.id]},
                   "sound": {"sound": [old.id], "families": True}, "waveforms": {"waveforms": [1, 2]}}[part]
    assert [row["part"] for row in result["parts"]] == [part]
    assert job.total == result["parts"][0]["asked"]


def test_the_families_are_grouped_also_when_no_sound_waits(db, phases):
    assert _run(db, ["sound"])["families"] == 9 and phases["sound"] == []


def test_the_seconds_of_a_part_leave_out_the_decks(db, monkeypatch, phases):
    from app.api import deck_rescue
    _track(db, "a")
    clock = {"now": 0.0}
    playing = iter([True, True, False])

    def loudness(session, track_ids, job=None, **_):
        aa._wait_for_decks(session.get_bind(), None)            # 2 polls of 10 s
        clock["now"] += 4                                       # and 4 s of work
        return {"loudness": 1, "loudness_failed": 0}

    monkeypatch.setattr(aa, "detect_loudness", loudness)
    monkeypatch.setattr(deck_rescue, "deck_playing", lambda: next(playing))
    monkeypatch.setattr(aa.time, "monotonic", lambda: clock["now"])
    monkeypatch.setattr(aa.time, "sleep", lambda _s: clock.__setitem__("now", clock["now"] + 10))
    assert _run(db, ["loudness"])["parts"] == [{"part": "loudness", "asked": 1, "done": 1, "failed": 0, "seconds": 4.0}]


# ── the job ──────────────────────────────────────────────────────────────────────────────────────────────────────


def _job_run(db, **plan):
    path = worker.write_analysis_plan({"tempo_range": "psy", "root_ranges": {}, "track_ids": None, "scoped": False, **plan})
    job = worker.create_job(db, "analyze")
    with runtime_profile(RuntimeProfile.DESKTOP_CORE):
        worker._run_analyze(job.id, False, None, path)
    db.expire_all()
    return db.get(Job, job.id)


def test_the_job_keeps_the_result_of_each_part(db, phases):
    _track(db, "a")
    job = _job_run(db, parts=["quality", "sound"])
    assert job.status == "done" and "quality" not in phases.get("first", [])
    assert [(row["part"], row["done"], row["failed"]) for row in job.result["parts"]] == [("quality", 0, 1), ("sound", 1, 0)]
    assert (job.result["families"], job.result["unreachable"], job.result["unresolved"], job.result["stopped"]) == (9, {}, 0, False)
    json.dumps(job.result)


def test_a_stopped_run_keeps_its_result_and_a_scoped_one_has_none(db, phases, monkeypatch):
    track = _track(db, "a")
    asked = []
    monkeypatch.setattr(aa, "stop_requested", lambda: bool(asked))
    monkeypatch.setattr(aa, "detect_loudness", lambda *a, **k: asked.append(1) or {"loudness": 1, "loudness_failed": 0})
    job = _job_run(db, parts=["loudness"])
    assert job.message.startswith("Διακόπηκε στο βήμα") and job.result["stopped"] is True
    assert job.result["parts"][0]["done"] == 1
    asked.clear()
    assert _job_run(db, scoped=True, track_ids=[track.id]).result is None


# ── the request ──────────────────────────────────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("body", [{"parts": []}, {"parts": ["quality"], "force": True}, {"parts": ["quality"], "track_ids": [1]},
                                  {"parts": ["quality"], "query": ""}, {"parts": ["bpm"]}])
def test_a_request_with_parts_is_checked(client, body):
    assert client.post("/api/scan/analyze", json=body).status_code == 422


def test_parts_travel_in_the_plan_and_never_join_a_running_job(client, monkeypatch):
    from app.api import scan
    plans = []

    def launch(session, plan, force, limit):
        plans.append(plan)
        return worker.create_job(session, "analyze")

    monkeypatch.setattr(scan, "_launch_analyze", launch)
    monkeypatch.setattr(scan, "get_settings", lambda: type("S", (), {
        "ffmpeg": "ffmpeg", "getsongbpm_enabled": True, "getsongbpm_bulk_enabled": True, "getsongbpm_api_key": None,
        "cyanite_enabled": False, "cyanite_access_token": None})())
    monkeypatch.setattr(worker, "recover_orphan_jobs", lambda session: None)
    assert client.post("/api/scan/analyze", json={}).status_code == 400        # its providers need a key
    job = client.post("/api/scan/analyze", json={"parts": ["quality"]})        # this part asks no provider
    assert job.status_code == 200 and plans[0]["parts"] == ["quality"]
    monkeypatch.setattr(worker, "active_analyze_job_id", lambda: job.json()["id"])
    again = client.post("/api/scan/analyze", json={"parts": ["loudness"]})
    assert again.status_code == 409 and "Εκτελείται ήδη" in again.json()["detail"]


# ── what waits ───────────────────────────────────────────────────────────────────────────────────────────────────


def _complete(db, name, tmp_path, **fields):
    track = Track(absolute_path=f"/music/{name}.mp3", file_name=f"{name}.mp3",
                  **{**dict(file_size=1000, modified_time=1766371200.1234567, analyzed_at=DONE, bpm_analyzed=140.0, key_analyzed="8A", key_analyzed_method=analysis_pending.KEY_METHOD,
                            loudness_measured_at=DONE, quality_measured_at=DONE,
                            quality_method=analysis_pending.QUALITY_METHOD), **fields})
    db.add(track)
    db.flush()
    db.add(TrackBeatgrid(track_id=track.id, source=beatgrid_detect.SOURCE, source_version=beatgrid_detect.VERSION, bpm=140.0,
                         anchor_s=0.1, confidence=0.95, downbeat_confidence=0.7))
    db.add(TrackStructure(track_id=track.id, version=track_structure.VERSION))
    db.add(TrackSound(track_id=track.id, method=sound_features.METHOD, bpm=140.0))
    db.commit()
    # The file's own nanoseconds: the row's float cannot hold them all.
    waveform_strip._write_strip(track.id, {"size": 1000, "mtime_ns": 1766371200123456789}, (60.0, b"\1\2"))
    return track


def _waiting(db):
    return {row["part"]: (row["waiting"], row["fresh"]) for row in analysis_pending.parts(db)}


def test_each_part_counts_its_own_tracks_and_stops_counting_when_done(db, tmp_path, monkeypatch):
    monkeypatch.setattr(waveform_strip, "ffmpeg", lambda: "ffmpeg")
    _complete(db, "current", tmp_path)
    assert _waiting(db) == dict.fromkeys(PARTS, (0, 0))
    _complete(db, "no-quality", tmp_path, quality_measured_at=None)
    _complete(db, "no-lufs", tmp_path, loudness_measured_at=None)
    _complete(db, "old-key", tmp_path, key_analyzed_method="older")
    _complete(db, "retagged", tmp_path, file_size=1200)                        # its strip was made from the older file
    _complete(db, "touched", tmp_path, modified_time=1766371201.0)
    _complete(db, "very-long", tmp_path, file_size=1, duration=waveform_strip.MAX_SECONDS + 1)
    _complete(db, "gone", tmp_path, missing=True, quality_measured_at=None)
    assert _waiting(db) == {"tempo": (1, 0), "structure": (0, 0), "loudness": (1, 0), "quality": (1, 0), "sound": (0, 0),
                            "waveforms": (2, 0)}
    assert analysis_pending.pending(db) == {"new": 0, "outdated": 3}           # the top bar's count leaves the strips out
    new = _track(db, "new", analysed=False, file_size=5, modified_time=1.0)
    assert _waiting(db) == {"tempo": (2, 1), "structure": (1, 1), "loudness": (2, 1), "quality": (2, 1), "sound": (1, 1),
                            "waveforms": (3, 1)}
    new.quality_measured_at, new.quality_method = DONE, analysis_pending.QUALITY_METHOD   # «Ποιότητα» alone, then again
    db.add(new)
    db.commit()
    assert _waiting(db)["quality"] == (1, 0)
    monkeypatch.setattr(waveform_strip, "ffmpeg", lambda: None)
    assert _waiting(db)["waveforms"] == (0, 0)                                 # nothing could make them


def test_the_parts_route(client, monkeypatch):
    monkeypatch.setattr(waveform_strip, "ffmpeg", lambda: "ffmpeg")
    assert client.get("/api/scan/analysis-parts").json() == [{"part": part, "waiting": 0, "fresh": 0} for part in PARTS]


def test_a_waveforms_only_run_names_the_folder_that_is_away(db, monkeypatch):
    noted = []
    _track(db, "a")
    monkeypatch.setattr(waveform_strip, "ffmpeg", lambda: "ffmpeg")
    monkeypatch.setattr(aa, "_strip_stat", lambda path: None)
    monkeypatch.setattr(aa, "_source_path", lambda track, note=True: noted.append(track.absolute_path))
    assert aa._strip_targets(db, track_ids=None, limit=None) == [] and noted == []          # a full run: its other phases say it
    assert aa._strip_targets(db, track_ids=None, limit=None, note=True) == [] and noted == ["/music/a.mp3"]
