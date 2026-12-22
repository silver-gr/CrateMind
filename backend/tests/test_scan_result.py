"""The result a scan leaves on its job (`jobs.result`) for the window that shows it: what the walk found, what each part
of the new tracks' analysis did, their fingerprints, and what the DJ should know. The message stays as it was."""
import json

import pytest

from app.jobs import worker
from app.models import Job
from tests.conftest import make_wav

PARTS = [{"part": "tempo", "asked": 2, "done": 2, "failed": 0, "seconds": 1.5}]
ANALYSIS = {"analyzed": 2, "failed": 0, "parts": PARTS, "families": 12, "unreachable": {}, "unresolved": 0}


@pytest.fixture
def scan(db, monkeypatch):
    """Run one scan job over a stubbed walk; `analyze` stands for the child that analyses the new tracks."""
    monkeypatch.setattr(worker, "rebuild_artist_profiles", lambda _s: None)
    monkeypatch.setattr(worker, "_queue_names", lambda _cause: None)

    def run(stats=None, analyze=lambda *a, **k: ANALYSIS, **options):
        found = {"scanned": 421, "added": 2, "updated": 3, "unchanged": 351, "missing": 1, "skipped_duplicates": 65,
                 "merged_moved": 0, "added_track_ids": [41, 42], "warnings": [], **(stats or {})}
        monkeypatch.setattr(worker.scanner, "scan", lambda *a, **k: found)
        monkeypatch.setattr(worker, "_analyze_scan_additions", analyze)
        job = worker.create_job(db, "scan")
        worker._run_scan(job.id, None, **options)
        db.expire_all()
        return db.get(Job, job.id)

    return run


def test_a_scan_keeps_its_counts_and_what_its_analysis_did(scan):
    job = scan(mode="delta")
    walk = job.result["scan"]
    assert walk.pop("seconds") >= 0
    assert walk == {"mode": "delta", "scanned": 421, "added": 2, "updated": 3, "unchanged": 351, "missing": 1,
                    "duplicates": 65, "moved": 0, "warnings": [], "note": None, "failed": []}
    assert (job.result["parts"], job.result["families"], job.result["stopped"]) == (PARTS, 12, False)
    assert job.result["fingerprints"] is None
    assert job.message.startswith("added 2, updated 3, unchanged 351, missing 1, skipped duplicates 65, analyzed 2")
    json.dumps(job.result)


def test_a_moved_file_is_counted_once(db, tmp_path):
    lib = tmp_path / "lib"
    here = make_wav(lib / "a.wav", seconds=1.0, freq_seed=1)
    make_wav(lib / "b.wav", seconds=1.0, freq_seed=2)
    gone = make_wav(lib / "c.wav", seconds=1.0, freq_seed=3)
    worker.scanner.scan(db, [lib])
    (lib / "sub").mkdir()
    here.rename(lib / "sub" / "a.wav")
    gone.unlink()
    stats = worker.scanner.scan(db, [lib], mode="delta")
    assert (stats["added"], stats["missing"], stats["merged_moved"], stats["left_missing"]) == (1, 2, 1, 1)
    walk = worker._scan_result(stats, {}, mode="delta", seconds=0, note="", failed=[])["scan"]
    assert (walk["added"], walk["missing"], walk["moved"], walk["unchanged"]) == (0, 1, 1, 1)
    # A later scan that finds the same file still gone does not count it again.
    assert worker.scanner.scan(db, [lib], mode="delta")["left_missing"] == 0


def test_the_fingerprints_of_the_new_tracks_are_a_part_of_their_own(scan):
    job = scan(analyze=lambda *a, **k: {**ANALYSIS, "fingerprints": 1, "fingerprints_asked": 2, "fingerprints_seconds": 0.8},
               fingerprint_new=True)
    assert job.result["fingerprints"] == {"asked": 2, "done": 1, "failed": 1, "seconds": 0.8}


def test_a_scan_that_found_nothing_new_has_a_result_without_an_analysis(scan):
    job = scan({"added": 0, "added_track_ids": []})
    assert job.result["scan"]["added"] == 0
    assert (job.result["parts"], job.result["families"], job.result["fingerprints"]) == ([], 0, None)


def test_a_stopped_scan_says_where_in_words(scan):
    job = scan({"stopped": True})
    assert job.result["stopped"] is True and job.result["parts"] == []
    assert job.result["scan"]["note"].startswith("Διακόπηκε η σάρωση στα 421 αρχεία.")
    # Stopped in the fingerprints: what was left is not a failure.
    job = scan(analyze=lambda *a, **k: {**ANALYSIS, "stopped": True, "fingerprints": 1, "fingerprints_asked": 2,
                                        "fingerprints_seconds": 0.4, "fingerprints_stopped": True})
    assert job.result["fingerprints"] == {"asked": 2, "done": 1, "failed": 0, "seconds": 0.4}
    assert job.result["stopped"] is True and "fingerprints" in job.result["scan"]["note"]


def test_a_later_step_that_broke_is_named_and_the_warnings_stay_whole(scan, monkeypatch):
    def broken(*_a, **_k):
        raise RuntimeError("child died")

    def no_profiles(_session):
        raise RuntimeError("no such column")

    monkeypatch.setattr(worker, "rebuild_artist_profiles", no_profiles)
    job = scan({"warnings": ["/Volumes/X: δεν σημειώθηκε κανένα ότι λείπει"]}, analyze=broken)
    assert job.status == "done"
    assert job.result["scan"]["failed"] == ["artists", "analysis"]
    assert job.result["scan"]["warnings"] == ["/Volumes/X: δεν σημειώθηκε κανένα ότι λείπει"]
    assert job.result["parts"] == [] and job.result["stopped"] is False


def test_a_scan_that_failed_has_no_result(db, scan, monkeypatch):
    monkeypatch.setattr(worker.scanner, "scan", None)

    def boom(*_a, **_k):
        raise RuntimeError("disk")

    monkeypatch.setattr(worker.scanner, "scan", boom)
    job = worker.create_job(db, "scan")
    worker._run_scan(job.id, None)
    db.expire_all()
    job = db.get(Job, job.id)
    assert (job.status, job.result) == ("error", None)
