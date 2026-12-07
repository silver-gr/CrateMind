"""«Fingerprint στα νέα tracks» (Settings › «Σάρωση», on by default): the tracks a scan ADDED get their Chromaprint
fingerprint in the scan job's new-track step, after their analysis, stoppable like the rest, and never the backlog.
fpcalc may be absent: then nothing happens, quietly. Every track is a hand-built row or a tiny WAV in tmp_path."""
from __future__ import annotations

import pytest
from sqlmodel import Session, select

from app.jobs import worker
from app.models import Fingerprint, Job, Track
from app.services import fingerprint
from tests.conftest import make_wav


def _tracks(db, *names, missing=()):
    rows = [Track(absolute_path=f"/music/{name}", file_name=name, missing=name in missing) for name in names]
    db.add_all(rows)
    db.commit()
    return [row.id for row in rows]


@pytest.fixture
def fake_fpcalc(monkeypatch):
    """compute() as fpcalc would answer, without the tool: every file but «broken.wav» gets a fingerprint."""
    asked = []

    def compute(path, fpcalc):
        asked.append(str(path).rsplit("/", 1)[-1])
        return None if str(path).endswith("broken.wav") else {"chromaprint": f"AQAA{len(asked)}", "duration_seconds": 1.0}

    monkeypatch.setattr(fingerprint, "compute", compute)
    return asked


def test_only_the_given_present_tracks_without_a_fingerprint_are_taken(db, fake_fpcalc):
    old, new, gone, done, broken = _tracks(db, "old.wav", "new.wav", "gone.wav", "done.wav", "broken.wav", missing=("gone.wav",))
    db.add(Fingerprint(track_id=done, chromaprint="kept"))
    db.commit()
    job = worker.create_job(db, "scan")
    result = fingerprint.fingerprint_new(db, [new, gone, done, broken], "/usr/bin/fpcalc", job=job)
    assert result == {"fingerprints": 1}
    assert fake_fpcalc == ["new.wav", "broken.wav"]                 # never the backlog («old»), a missing or a done one
    assert db.get(Fingerprint, done).chromaprint == "kept"
    assert db.get(Fingerprint, old) is None and db.get(Fingerprint, broken) is None
    db.refresh(job)
    assert (job.message, job.processed, job.total) == ("fingerprinting 2 new tracks", 2, 2)


def test_without_fpcalc_nothing_happens(db, fake_fpcalc):
    ids = _tracks(db, "a.wav")
    job = worker.create_job(db, "scan")
    before = (job.message, job.total)
    assert fingerprint.fingerprint_new(db, ids, None, job=job) == {}
    assert fingerprint.fingerprint_new(db, [], "/usr/bin/fpcalc", job=job) == {}
    db.refresh(job)
    assert fake_fpcalc == [] and (job.message, job.total) == before


def test_a_stop_keeps_what_was_done_and_waits_come_before_each_track(db, fake_fpcalc):
    ids = _tracks(db, "a.wav", "b.wav", "c.wav")
    calls = []

    def wait():
        calls.append("wait")

    def stop():
        calls.append("stop")
        return len(fake_fpcalc) >= 2

    result = fingerprint.fingerprint_new(db, ids, "/usr/bin/fpcalc", stop=stop, wait=wait)
    assert result == {"fingerprints": 2, "fingerprints_stopped": True, "stopped": True}
    assert calls == ["wait", "stop", "wait", "stop", "wait", "stop"]
    assert len(db.exec(select(Fingerprint)).all()) == 2


def test_with_the_real_fpcalc_a_new_wav_gets_its_fingerprint(db, tmp_path):
    from app.config import get_settings

    fpcalc = get_settings().fpcalc
    if not fpcalc:
        pytest.skip("UNKNOWN: fpcalc is not installed here, so a real fingerprint cannot be made")
    path = make_wav(tmp_path / "lib" / "tone.wav", seconds=12.0, freq_seed=7)
    track = Track(absolute_path=str(path), file_name=path.name)
    db.add(track)
    db.commit()
    assert fingerprint.fingerprint_new(db, [track.id], fpcalc) == {"fingerprints": 1}
    assert db.get(Fingerprint, track.id).chromaprint


# ── In the scan job ─────────────────────────────────────────────────────────────────────────────────────────────

def _scan_job(db, monkeypatch, analyze, **run):
    monkeypatch.setattr(worker, "rebuild_artist_profiles", lambda _s: None)
    monkeypatch.setattr(worker, "_queue_names", lambda _cause: None)
    monkeypatch.setattr(worker.scanner, "scan", lambda *a, **k: {
        "scanned": 3, "added": 2, "updated": 0, "unchanged": 1, "missing": 0, "added_track_ids": [41, 42]})
    monkeypatch.setattr(worker, "_analyze_scan_additions", analyze)
    job = worker.create_job(db, "scan")
    worker._run_scan(job.id, None, **run)
    db.expire_all()
    return db.get(Job, job.id)


def test_the_switch_reaches_the_new_track_step_only_when_on(db, monkeypatch):
    seen = []

    def analyze(job_id, track_ids, *_window, **flags):
        seen.append(flags)
        return {"analyzed": 2, "failed": 0, **({"fingerprints": 2} if flags.get("fingerprint") else {})}

    on = _scan_job(db, monkeypatch, analyze, fingerprint_new=True)
    off = _scan_job(db, monkeypatch, analyze)
    assert seen == [{"fingerprint": True}, {}]                    # off: the call is the one from before the switch
    assert on.message.endswith("analyzed 2, analysis failed 0, fingerprints 2")
    assert off.message.endswith("analyzed 2, analysis failed 0")


def test_the_fingerprint_note_stands_before_the_folders_that_were_away(db, monkeypatch):
    job = _scan_job(db, monkeypatch, lambda *a, **k: {
        "analyzed": 2, "failed": 0, "grids": 2, "fingerprints": 2, "unreachable": {"/Volumes/USB": 1}}, fingerprint_new=True)
    assert ", beatgrids 2, fingerprints 2; /Volumes/USB: ο φάκελος δεν είναι διαθέσιμος" in job.message


def test_a_scan_stopped_in_its_fingerprints_says_where_and_what_finishes_them(db, monkeypatch):
    def analyze(job_id, *_args, **_flags):
        with Session(worker.get_engine()) as session:          # the progress the child had written
            row = session.get(Job, job_id)
            row.processed, row.total, row.message = 1, 2, "fingerprinting 2 new tracks"
            session.add(row)
            session.commit()
        return {"analyzed": 2, "failed": 0, "fingerprints": 1, "fingerprints_stopped": True, "stopped": True}

    job = _scan_job(db, monkeypatch, analyze, fingerprint_new=True)
    assert job.status == "done"
    assert job.message.startswith("Διακόπηκε η σάρωση στα fingerprints των νέων κομματιών (βήμα 1 από 2). "
                                  "Η ανάλυσή τους ολοκληρώθηκε και όσα fingerprints έγιναν κρατήθηκαν. "
                                  "Τα υπόλοιπα τα φτιάχνει το «Fingerprint» στις Ρυθμίσεις › «Συλλογή» › «Σάρωση» · added 2,")
    assert job.message.endswith(", fingerprints 1")


def test_a_child_terminated_in_its_fingerprints_is_a_stop_there(db, monkeypatch):
    def analyze(job_id, *_args, **_flags):
        with Session(worker.get_engine()) as session:
            row = session.get(Job, job_id)
            row.processed, row.total, row.message = 3, 9, "fingerprinting 9 new tracks"
            session.add(row)
            session.commit()
        worker._scan_stop.set()
        raise RuntimeError("analysis process exited (exit code -15) before returning results")

    job = _scan_job(db, monkeypatch, analyze, fingerprint_new=True)
    assert job.message.startswith("Διακόπηκε η σάρωση στα fingerprints των νέων κομματιών (βήμα 3 από 9).")


def test_the_child_fingerprints_after_the_analysis_and_never_after_a_stop(monkeypatch):
    sent, order = [], []

    class Pipe:
        def send(self, message):
            sent.append(message)

        def close(self):
            pass

    monkeypatch.setattr(worker, "_child_setup", lambda: None)
    monkeypatch.setattr(worker, "_fingerprint_scan_tracks", lambda job_id, ids: order.append(("fp", ids)) or {"fingerprints": len(ids)})

    def run(plan, analysis):
        monkeypatch.setattr(worker, "_analyze_scan_tracks", lambda *a: order.append("analysis") or analysis)
        path = worker.write_analysis_plan({"tempo_range": "psy", "root_ranges": {}, "track_ids": [5, 6], "scoped": False, **plan})
        worker._send_scan_analysis(Pipe(), 1, path)
        return sent.pop()

    assert run({"fingerprint": True}, {"analyzed": 2}) == {"result": {"analyzed": 2, "fingerprints": 2}}
    assert order == ["analysis", ("fp", [5, 6])]
    order.clear()
    assert run({"fingerprint": True}, {"analyzed": 1, "stopped": True}) == {"result": {"analyzed": 1, "stopped": True}}
    assert run({}, {"analyzed": 2}) == {"result": {"analyzed": 2}}
    assert order == ["analysis", "analysis"]


def test_the_plan_carries_the_switch_only_when_on(monkeypatch):
    plans = []
    monkeypatch.setattr(worker, "write_analysis_plan", lambda plan: plans.append(plan) or "/nonexistent/plan.json")

    class Stop(Exception):
        pass

    def stop(*_a, **_k):
        raise Stop

    monkeypatch.setattr(worker.mp, "get_context", stop)
    for flags in ({"fingerprint": True}, {}):
        with pytest.raises(Stop):
            worker._analyze_scan_additions(1, [5], "psy", {}, **flags)
    assert [plan.get("fingerprint") for plan in plans] == [True, None]


def test_the_child_step_is_quiet_without_fpcalc(monkeypatch):
    from types import SimpleNamespace

    monkeypatch.setattr(worker, "get_settings", lambda: SimpleNamespace(fpcalc=None))
    assert worker._fingerprint_scan_tracks(1, [5]) == {}


def test_the_route_passes_the_switch_on_only_when_the_page_asks(client, monkeypatch):
    calls = []
    monkeypatch.setattr(worker, "start_scan", lambda *args, **kwargs: calls.append(kwargs))
    assert client.post("/api/scan/start", json={"roots": ["/lib"], "fingerprint_new": True}).status_code == 200
    with Session(worker.get_engine()) as session:                  # let the next start through
        for job in session.exec(select(Job)).all():
            job.status = "done"
            session.add(job)
        session.commit()
    assert client.post("/api/scan/start", json={"roots": ["/lib"]}).status_code == 200
    assert [call.get("fingerprint") for call in calls] == [True, None]
