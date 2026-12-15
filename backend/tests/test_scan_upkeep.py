"""Scan upkeep: hidden and system names are left out without ever turning a known track into a missing one,
«Διακοπή» on a scan keeps what was read, a music folder that is away is named, and the Library's count of tracks
that wait for «Ανάλυση · μόνο νέα». Every file is a tiny WAV built here in tmp_path; analysis is stubbed."""
from __future__ import annotations

import json
import threading
import time
from datetime import UTC, datetime

import pytest
from sqlmodel import Session, select

from app.jobs import worker
from app.models import Job, Track, TrackBeatgrid, TrackSound, TrackStructure
from app.services import analysis_pending, beatgrid_detect, scanner, sound_features, track_structure
from app.services import library_paths as paths
from tests.conftest import make_wav

# What a scan from before the rule took: side files, a drive's trash, the two Windows system folders, a dot folder.
HIDDEN = ("._side.wav", ".Trashes/501/trashed.wav", "$RECYCLE.BIN/binned.wav",
          "System Volume Information/sys.wav", ".stash/deep/kept.wav", "Album/.hidden.wav")
PLAIN = ("plain.wav", "Album/song.wav")


@pytest.fixture(autouse=True)
def no_duplicate_skip(monkeypatch):
    monkeypatch.setattr(scanner, "_has_available_duplicate", lambda *_: False)


def _build(lib, names, seed=1):
    for offset, name in enumerate(names):
        make_wav(lib / name, freq_seed=seed + offset)


def _old_scan(db, lib, monkeypatch):
    """The scanner as it was before the rule: every audio file becomes a row."""
    with monkeypatch.context() as patch:
        patch.setattr(scanner, "_hidden", lambda name: False)
        return scanner.scan(db, [lib])


def _names(db, **where):
    rows = db.exec(select(Track)).all()
    return sorted(t.absolute_path.rsplit("/", 1)[-1] for t in rows if all(getattr(t, k) == v for k, v in where.items()))


def test_hidden_and_system_names_are_left_out(db, tmp_path):
    lib = tmp_path / "lib"
    _build(lib, PLAIN + HIDDEN)
    stats = scanner.scan(db, [lib])
    assert (stats["added"], stats["scanned"], stats["warnings"]) == (2, 2, [])
    assert _names(db) == ["plain.wav", "song.wav"]
    assert [scanner._hidden(name) for name in (".Trashes", "._a.mp3", "$Recycle.Bin", "SYSTEM VOLUME INFORMATION",
                                               "Album", "a.mp3", "$uicideboy$")] == [True] * 4 + [False] * 3


@pytest.mark.parametrize("mode", ["full", "delta"])
def test_a_known_track_in_a_hidden_place_is_never_newly_missing(db, tmp_path, monkeypatch, mode):
    lib = tmp_path / "lib"
    _build(lib, PLAIN + HIDDEN)
    assert _old_scan(db, lib, monkeypatch)["added"] == len(PLAIN + HIDDEN)

    stats = scanner.scan(db, [lib], mode=mode)             # the first scan with the rule
    assert (stats["missing"], stats["added"], stats["merged_moved"], stats["warnings"]) == (0, 0, 0, [])
    assert stats["scanned"] == len(PLAIN + HIDDEN)          # each known row was looked up and found
    db.expire_all()
    assert _names(db, missing=True) == [] and len(_names(db)) == len(PLAIN + HIDDEN)

    make_wav(lib / ".stash" / "new.wav", freq_seed=40)     # a new file in a hidden place is not taken
    make_wav(lib / "._new.wav", freq_seed=41)
    stats = scanner.scan(db, [lib], mode=mode)
    assert (stats["added"], stats["missing"]) == (0, 0)

    (lib / ".stash" / "deep" / "kept.wav").unlink()        # really gone: missing like any other track, and only it
    stats = scanner.scan(db, [lib], mode=mode)
    assert stats["missing"] == 1
    db.expire_all()
    assert _names(db, missing=True) == ["kept.wav"]


def test_an_unreadable_hidden_place_of_a_known_track_marks_nothing_missing(db, tmp_path, monkeypatch):
    lib = tmp_path / "lib"
    _build(lib, PLAIN + (".stash/kept.wav",))
    _old_scan(db, lib, monkeypatch)
    real = scanner.Path.lstat

    def lstat(self):
        if self.name == "kept.wav":
            raise PermissionError("not permitted")
        return real(self)

    (lib / "plain.wav").unlink()
    monkeypatch.setattr(scanner.Path, "lstat", lstat)
    stats = scanner.scan(db, [lib])
    assert stats["missing"] == 0 and len(stats["warnings"]) == 1   # the root could not establish any absence


def test_a_known_hidden_track_stays_known_through_folder_mappings(db, tmp_path, monkeypatch):
    from app import config

    lib = tmp_path / "device"
    _build(lib, ("plain.wav", ".stash/kept.wav"))
    target = tmp_path / "mapping.json"
    target.write_text(json.dumps({"version": 1, "library_roots": [{
        "root_key": "stable", "logical_prefix": "/origin/Music", "logical_flavor": "posix",
        "local_prefix": str(lib), "enabled": True}]}))
    monkeypatch.setenv("CRATEMIND_PATH_MAPPINGS_FILE", str(target))
    config.get_settings.cache_clear()
    paths._read_mappings.cache_clear()
    try:
        assert _old_scan(db, lib, monkeypatch)["added"] == 2
        stats = scanner.scan(db, [lib], mode="delta")
        assert (stats["missing"], stats["unchanged"], stats["added"]) == (0, 2, 0)
        assert sorted(t.absolute_path for t in db.exec(select(Track)).all()) == [
            "/origin/Music/.stash/kept.wav", "/origin/Music/plain.wav"]
    finally:
        config.get_settings.cache_clear()
        paths._read_mappings.cache_clear()


def test_the_mass_missing_guard_still_counts_hidden_known_tracks(db, tmp_path, monkeypatch):
    """The guard is as it was: a root that loses most of its known tracks loses none, hidden ones included."""
    lib = tmp_path / "lib"
    names = tuple(f".stash/{n:02}.wav" for n in range(24))
    _build(lib, names + ("plain.wav",))
    _old_scan(db, lib, monkeypatch)
    for name in names:
        (lib / name).unlink()
    stats = scanner.scan(db, [lib])
    assert stats["missing"] == 0 and scanner.MASS_MISSING_NOTE in stats["warnings"][0]


# ── «Διακοπή» on a scan ─────────────────────────────────────────────────────────────────────────────────────────

def test_a_hidden_folder_that_cannot_be_listed_no_longer_holds_back_the_missing_check(db, tmp_path, monkeypatch):
    """A behaviour change for libraries from before the rule: the walk used to enter .Spotlight-V100 or «System
    Volume Information», fail to list it, and so never check that root for missing files. Both sides are pinned."""
    lib = tmp_path / "lib"
    _build(lib, ["a.wav", "b.wav"])
    scanner.scan(db, [lib])
    locked = lib / ".Spotlight-V100"
    locked.mkdir()
    (lib / "a.wav").unlink()
    locked.chmod(0)
    try:
        try:
            list(locked.iterdir())
        except PermissionError:
            pass
        else:
            pytest.skip("UNKNOWN: this user can list a folder without permissions, so the case cannot be built")
        with monkeypatch.context() as patch:                # the walk as it was: the root establishes no absence
            patch.setattr(scanner, "_hidden", lambda name: False)
            old = scanner.scan(db, [lib], mode="delta")
        assert old["missing"] == 0 and any("missing-file detection skipped" in w for w in old["warnings"])
        stats = scanner.scan(db, [lib], mode="delta")
    finally:
        locked.chmod(0o700)
    assert stats["missing"] == 1 and stats["warnings"] == []
    db.expire_all()
    assert _names(db, missing=True) == ["a.wav"] and _names(db, missing=False) == ["b.wav"]


def test_a_stopped_full_scan_re_derives_no_unchanged_identity(db, tmp_path, monkeypatch):
    from app.services import identity_sync

    lib = tmp_path / "lib"
    _build(lib, ["a.wav", "b.wav"])
    asked = []
    monkeypatch.setattr(identity_sync, "sync_session", lambda _s, **kwargs: asked.append(kwargs["rederive_unchanged"]) or {})
    monkeypatch.setattr(identity_sync, "replay_mirror_intents", lambda _s: None)
    scanner.scan(db, [lib], mode="full")
    scanner.scan(db, [lib], mode="full", stop=lambda: True)
    scanner.scan(db, [lib], mode="delta")
    assert asked == [True, False, False]


def test_a_stopped_walk_keeps_what_it_read_and_marks_nothing_missing(db, tmp_path):
    lib = tmp_path / "lib"
    _build(lib, [f"{n:02}.wav" for n in range(6)])
    scanner.scan(db, [lib])
    (lib / "00.wav").unlink()                              # gone, but a stopped walk cannot know
    _build(lib, [f"new-{n}.wav" for n in range(4)], seed=20)
    asked = []

    def stop():
        asked.append(1)
        return len(asked) > 3                              # «Διακοπή» before the fourth file

    stats = scanner.scan(db, [lib], mode="delta", stop=stop)
    assert stats["stopped"] is True and stats["scanned"] == 3
    assert stats["missing"] == 0 and stats["merged_moved"] == 0
    db.expire_all()
    assert _names(db, missing=True) == []
    assert len(_names(db)) == 6 + stats["added"]           # what it added before the stop is saved

    stats = scanner.scan(db, [lib], mode="delta")          # the next whole scan finishes the job
    assert "stopped" not in stats and stats["missing"] == 1
    assert len(_names(db)) == 10


def _scan_job(db, monkeypatch, stats, analyze=None):
    monkeypatch.setattr(worker, "rebuild_artist_profiles", lambda _s: None)
    monkeypatch.setattr(worker, "_queue_names", lambda _cause: None)
    seen = {}

    def scan(*_args, **kwargs):
        seen.update(kwargs)
        return stats(kwargs) if callable(stats) else stats

    monkeypatch.setattr(worker.scanner, "scan", scan)
    if analyze is not None:
        monkeypatch.setattr(worker, "_analyze_scan_additions", analyze)
    job = worker.create_job(db, "scan")
    worker._run_scan(job.id, None)
    db.expire_all()
    return db.get(Job, job.id), seen


BASE = {"scanned": 7, "added": 2, "updated": 0, "unchanged": 5, "missing": 0, "added_track_ids": [41, 42]}


def test_a_scan_stopped_in_its_walk_skips_the_analysis_and_says_so(db, monkeypatch):
    def never(*_args):
        raise AssertionError("the analysis ran after the stop")

    job, seen = _scan_job(db, monkeypatch, {**BASE, "stopped": True}, never)
    assert job.status == "done" and job.error is None
    assert job.message.startswith("Διακόπηκε η σάρωση στα 7 αρχεία. Όσα διαβάστηκαν κρατήθηκαν")
    # the next scan analyses only what it adds itself: the tracks this walk added wait for «μόνο νέα»
    assert "Τρέξε ξανά τη σάρωση για τα υπόλοιπα. Ό,τι έμεινε από την ανάλυση το συμπληρώνει η «Ανάλυση · μόνο νέα» · " in job.message
    assert " · added 2, updated 0, unchanged 5, missing 0, skipped duplicates 0" in job.message
    assert callable(seen["stop"]) and seen["stop"]() is False      # the flag is cleared when the job ends


def test_a_stop_during_the_walk_reaches_the_scanner_and_only_the_running_scan(db, monkeypatch):
    def stats(kwargs):
        assert worker.request_scan_stop(job_id + 1) is False        # another job id is refused
        assert kwargs["stop"]() is False
        assert worker.request_scan_stop(job_id) is True
        assert kwargs["stop"]() is True
        return {**BASE, "added": 0, "added_track_ids": [], "stopped": True}

    job_id = db.exec(select(Job.id).order_by(Job.id.desc())).first() or 0
    job_id += 1                                                     # the id _scan_job is about to create
    job, _seen = _scan_job(db, monkeypatch, stats)
    assert job.id == job_id and job.message.startswith(worker.SCAN_STOPPED)
    assert worker.request_scan_stop(job_id) is False                # finished: nothing to stop


def test_a_scan_stopped_in_its_analysis_keeps_the_analysed_tracks_and_says_where(db, monkeypatch, tmp_path):
    plan_path = str(tmp_path / "plan.json")

    class Child:
        terminated = 0

        def is_alive(self):
            return True

        def join(self, timeout=None):
            pass

        def terminate(self):
            self.terminated += 1

    child = Child()

    def analyze(job_id, track_ids, *_window):
        monkeypatch.setattr(worker, "_scan_analysis_process", child)
        monkeypatch.setattr(worker, "_scan_plan_path", plan_path)
        monkeypatch.setattr(worker, "STOP_GRACE_S", 0)
        assert worker.request_scan_stop(job_id) is True
        assert worker.stop_file(plan_path).exists()        # the child's analysis phases read this file
        deadline = time.monotonic() + 2
        while not child.terminated and time.monotonic() < deadline:
            time.sleep(0.01)
        assert child.terminated == 1                       # still running after the grace period
        with Session(worker.get_engine()) as session:      # the progress the child had written
            row = session.get(Job, job_id)
            row.processed, row.total = 3, 8
            session.add(row)
            session.commit()
        return {"analyzed": 1, "failed": 0, "stopped": True}

    job, _seen = _scan_job(db, monkeypatch, dict(BASE), analyze)
    assert job.status == "done"
    assert job.message.startswith("Διακόπηκε η σάρωση στην ανάλυση των νέων κομματιών (βήμα 3 από 8). Όσα αναλύθηκαν κρατήθηκαν.")
    assert "«Ανάλυση · μόνο νέα» · added 2," in job.message and ", analyzed 1, analysis failed 0" in job.message


def test_a_scan_analysis_child_terminated_by_the_stop_is_a_stop_not_a_failure(db, monkeypatch):
    def analyze(job_id, _ids, *_window):
        worker._scan_stop.set()
        raise RuntimeError("analysis process exited (exit code -15) before returning results")

    job, _seen = _scan_job(db, monkeypatch, dict(BASE), analyze)
    assert job.status == "done" and job.message.startswith(worker.SCAN_STOPPED)
    assert "new-track analysis failed" not in job.message
    assert not worker._scan_stop.is_set()


def test_the_scan_child_reads_its_stop_file(monkeypatch, tmp_path):
    from app.services import audio_analysis as aa

    plan_path = worker.write_analysis_plan({"tempo_range": "psy", "root_ranges": {}, "track_ids": [1], "scoped": False})
    monkeypatch.setattr(aa, "_stop_file", None)
    monkeypatch.setattr(worker, "_child_setup", lambda: None)
    sent = []

    class Pipe:
        def send(self, message):
            sent.append(message)

        def close(self):
            pass

    def analyze(job_id, track_ids, *_window):
        assert aa.stop_requested() is False
        worker.stop_file(plan_path).touch()
        return {"stopped": aa.stop_requested()}

    monkeypatch.setattr(worker, "_analyze_scan_tracks", analyze)
    try:
        worker._send_scan_analysis(Pipe(), 1, plan_path)
    finally:
        worker.stop_file(plan_path).unlink(missing_ok=True)
        monkeypatch.setattr(aa, "_stop_file", None)
    assert sent == [{"result": {"stopped": True}}]


def test_stop_route_asks_only_the_running_scan_to_stop(client, monkeypatch):
    asked = []

    def request(job_id):
        asked.append(job_id)
        return job_id == scan_id

    monkeypatch.setattr(worker, "request_scan_stop", request)
    with Session(worker.get_engine()) as session:
        scan_id = worker.create_job(session, "scan").id
        analysis_id = worker.create_job(session, "analyze").id

    response = client.post(f"/api/scan/{scan_id}/stop")
    assert response.status_code == 200 and response.json()["id"] == scan_id
    response = client.post(f"/api/scan/{analysis_id}/stop")
    assert response.status_code == 409
    assert response.json()["detail"] == "Αυτή η εργασία δεν είναι σάρωση σε εξέλιξη."
    assert client.post("/api/scan/999/stop").status_code == 404
    assert asked == [scan_id]                              # an analysis job is never asked here


# ── A music folder that is away ─────────────────────────────────────────────────────────────────────────────────

def test_the_end_of_an_analysis_names_the_folders_that_were_away():
    assert worker._away_note({}) == "" and worker._away_note({"unreachable": {}}) == ""
    note = worker._away_note({"unreachable": {"/Volumes/USB": 12, "/Music/one": 1}})
    assert note == ("; /Volumes/USB: ο φάκελος δεν είναι διαθέσιμος και 12 κομμάτια έμειναν χωρίς ανάλυση"
                    " (σύνδεσε τον δίσκο και τρέξε «Ανάλυση · μόνο νέα»)"
                    "; /Music/one: ο φάκελος δεν είναι διαθέσιμος και 1 κομμάτι έμεινε χωρίς ανάλυση"
                    " (σύνδεσε τον δίσκο και τρέξε «Ανάλυση · μόνο νέα»)")
    many = worker._away_note({"unreachable": {f"/f{n}": n + 1 for n in range(5)}})
    assert many.count("; ") == 4 and many.endswith("; άλλοι 2 φάκελοι δεν είναι διαθέσιμοι (3 κομμάτια χωρίς ανάλυση)")
    assert all("; " not in part for part in many.split("; "))
    odd = worker._away_note({"unreachable": {"/Volumes/USB": 2}, "unresolved": 3})
    assert odd.endswith("; 3 κομμάτια έμειναν χωρίς ανάλυση γιατί η διαδρομή του αρχείου δεν βρέθηκε μέσα στους"
                        " φακέλους μουσικής (δες τους στις Ρυθμίσεις)") and odd.count("σύνδεσε τον δίσκο") == 1
    assert worker._away_note({"unresolved": 1}).startswith("; 1 κομμάτι έμεινε χωρίς ανάλυση γιατί")


@pytest.mark.parametrize("state, logical, away", [
    ("disconnected", "/Volumes/USB", True), ("unmapped", "/Volumes/USB", True),      # a whole music folder is away
    ("ambiguous_case", "/Volumes/USB/a/Track.mp3", False), ("outside_root", "/Volumes/USB/a/Track.mp3", False),
    ("unmapped", "/Volumes/USB/a/Track.mp3", False), ("disabled", "/Volumes/USB", None),
])
def test_only_a_folder_that_is_away_is_named_as_away(monkeypatch, state, logical, away):
    from types import SimpleNamespace

    from app.services import audio_analysis

    def resolve(path, mappings=None):
        raise paths.PathResolutionError(logical, state)

    monkeypatch.setattr(paths, "resolve_source_path", resolve)
    monkeypatch.setattr(audio_analysis, "_away", {})
    monkeypatch.setattr(audio_analysis, "_unresolved", set())
    assert audio_analysis._source_path(SimpleNamespace(id=7, absolute_path="/Volumes/USB/a/Track.mp3")) is None
    assert audio_analysis._away == ({"/Volumes/USB": {7}} if away else {})
    assert audio_analysis._unresolved == ({7} if away is False else set())


def test_an_analysis_job_ends_with_the_folder_that_was_away(db, monkeypatch):
    from app.runtime_profile import RuntimeProfile, runtime_profile
    from app.services import audio_analysis

    monkeypatch.setattr(audio_analysis, "analyze_all",
                        lambda session, **_: {"analyzed": 3, "failed": 0, "unreachable": {"/Volumes/USB": 2}})
    job = worker.create_job(db, "analyze")
    with runtime_profile(RuntimeProfile.DESKTOP_CORE):
        worker._run_analyze(job.id, False, None)
    db.expire_all()
    assert db.get(Job, job.id).message.startswith("analyzed 3, failed 0; /Volumes/USB: ο φάκελος δεν είναι διαθέσιμος και 2 κομμάτια")


def _map(tmp_path, monkeypatch, *entries):
    from app import config

    target = tmp_path / "mapping.json"
    target.write_text(json.dumps({"version": 1, "library_roots": [
        {"root_key": key, "logical_prefix": logical, "logical_flavor": "posix",
         "local_prefix": None if local is None else str(local), "enabled": enabled}
        for key, logical, local, enabled in entries]}))
    monkeypatch.setenv("CRATEMIND_PATH_MAPPINGS_FILE", str(target))
    config.get_settings.cache_clear()
    paths._read_mappings.cache_clear()
    return config.get_settings()


@pytest.fixture
def clean_mappings():
    from app import config

    yield
    config.get_settings.cache_clear()
    paths._read_mappings.cache_clear()


def test_away_roots_are_the_switched_on_folders_that_cannot_be_reached(db, tmp_path, monkeypatch, clean_mappings):
    here = tmp_path / "here"
    here.mkdir()
    settings = _map(tmp_path, monkeypatch,
                    ("a", "/origin/Here", here, True), ("b", "/origin/Usb", tmp_path / "usb", True),
                    ("c", "/origin/Off", tmp_path / "off", False), ("d", "/origin/Unset", None, True))
    assert settings.roots == [here]
    assert settings.away_roots == [str(tmp_path / "usb"), "/origin/Unset"]   # never the switched-off one


def test_away_roots_are_empty_without_folder_mappings(db):
    from app import config

    assert config.get_settings().away_roots == []           # the scanner reports such a folder itself


def test_a_scan_names_the_folder_that_was_not_connected(db, tmp_path, monkeypatch, clean_mappings):
    here = tmp_path / "here"
    here.mkdir()
    _map(tmp_path, monkeypatch, ("a", "/origin/Here", here, True), ("b", "/origin/Usb", tmp_path / "usb", True))
    stats = {**BASE, "added": 0, "added_track_ids": [], "warnings": ["x: λείπουν 30 από τα 40 κομμάτια"]}
    job, _seen = _scan_job(db, monkeypatch, stats)
    assert job.message.endswith(f"; {tmp_path / 'usb'}: ο φάκελος δεν είναι συνδεδεμένος και δεν σαρώθηκε; x: λείπουν 30 από τα 40 κομμάτια")


def test_scan_start_names_the_folders_when_none_is_connected(client, tmp_path, monkeypatch, clean_mappings):
    _map(tmp_path, monkeypatch, ("b", "/origin/Usb", tmp_path / "usb", True))
    response = client.post("/api/scan/start", json={"mode": "delta"})
    assert response.status_code == 400
    assert response.json()["detail"] == (f"Κανένας φάκελος μουσικής δεν είναι συνδεδεμένος: {tmp_path / 'usb'}. "
                                         "Σύνδεσε τον δίσκο και δοκίμασε ξανά.")


# ── Tracks that wait for «Ανάλυση · μόνο νέα» ─────────────────────────────────────────────────────────────────

DONE = datetime(2026, 11, 1, tzinfo=UTC)


def _analysed(db, name, grid=True, structure=True, sound=True, **fields):
    """A track with everything «μόνο νέα» makes, unless a field says otherwise."""
    values = dict(analyzed_at=DONE, bpm_analyzed=140.0, key_analyzed="8A", key_analyzed_method=analysis_pending.KEY_METHOD,
                  loudness_measured_at=DONE, quality_measured_at=DONE, quality_method=analysis_pending.QUALITY_METHOD)
    track = Track(absolute_path=f"/music/{name}", file_name=name, **{**values, **fields})
    db.add(track)
    db.flush()
    if grid is not None:
        version = beatgrid_detect.VERSION if grid is True else grid
        db.add(TrackBeatgrid(track_id=track.id, source=beatgrid_detect.SOURCE, source_version=version, bpm=140.0,
                             anchor_s=0.1, confidence=0.95, downbeat_confidence=0.7))
    if structure is not None:
        db.add(TrackStructure(track_id=track.id, version=track_structure.VERSION if structure is True else structure))
    if sound is not None:
        db.add(TrackSound(track_id=track.id, method=sound_features.METHOD if sound is True else sound,
                          bpm=140.0, vector=b"\0" * (sound_features.DIM * 4)))
    return track


def test_the_key_method_twin_matches_the_detector():
    from app.services import key_detect

    assert analysis_pending.KEY_METHOD == key_detect.METHOD


def test_the_keynet_method_twin_matches_the_detector():
    from app.services import key_keynet

    assert analysis_pending.KEYNET_METHOD == key_keynet.METHOD


def test_pending_counts_only_own_keys_due_for_keynet_when_tools_are_available(db, monkeypatch):
    method = analysis_pending.KEYNET_METHOD
    _analysed(db, "missing-keynet.mp3")
    _analysed(db, "old-keynet.mp3", key_keynet="8A", key_keynet_method="old")
    _analysed(db, "no-keynet-method.mp3", key_keynet="8A")
    _analysed(db, "null-keynet.mp3", key_keynet_method=method)
    _analysed(db, "current-keynet.mp3", key_keynet="8A", key_keynet_method=method)
    _analysed(db, "no-own.mp3", key_analyzed=None)
    db.commit()
    assert analysis_pending.pending(db) == {"new": 0, "outdated": 0}

    monkeypatch.setattr(analysis_pending, "keynet_tools", lambda: True)
    assert analysis_pending.pending(db) == {"new": 0, "outdated": 4}


def test_the_quality_method_twin_matches_the_measurement():
    from app.services import audio_quality

    assert analysis_pending.QUALITY_METHOD == audio_quality.METHOD


def test_pending_counts_new_and_outdated_tracks_and_nothing_else(db):
    assert analysis_pending.pending(db) == {"new": 0, "outdated": 0}       # an empty library
    _analysed(db, "current.mp3")
    _analysed(db, "no-structure-row.mp3", structure=None)                  # a grid with no structure row: not counted
    _analysed(db, "gone.mp3", grid=None, missing=True, loudness_measured_at=None)
    _analysed(db, "broken.mp3", grid=None, structure=None, loudness_measured_at=None,
              bpm_analyzed=None, key_analyzed=None, analysis_error="decode: ffmpeg exited 1")  # no run could clear it
    db.commit()
    assert analysis_pending.pending(db) == {"new": 0, "outdated": 0}

    db.add(Track(absolute_path="/music/new.mp3", file_name="new.mp3"))
    db.add(Track(absolute_path="/music/new-away.mp3", file_name="new-away.mp3", analysis_error="decode: no such file"))
    db.add(Track(absolute_path="/music/new-missing.mp3", file_name="new-missing.mp3", missing=True))
    _analysed(db, "old-key.mp3", key_analyzed_method="older-method")
    _analysed(db, "no-key-method.mp3", key_analyzed_method=None)
    _analysed(db, "old-grid.mp3", grid=beatgrid_detect.VERSION - 1)
    _analysed(db, "no-grid.mp3", grid=None, structure=None)                # a run stopped before its grid phase
    _analysed(db, "old-structure.mp3", structure=track_structure.VERSION - 1)
    _analysed(db, "no-lufs.mp3", loudness_measured_at=None)
    _analysed(db, "no-sound.mp3", sound=None)                              # «Παρόμοιος ήχος» not measured yet
    _analysed(db, "old-sound.mp3", sound="sound-v0")
    _analysed(db, "several.mp3", grid=None, loudness_measured_at=None, key_analyzed_method="older-method")  # one track
    _analysed(db, "no-quality.mp3", quality_measured_at=None)
    _analysed(db, "old-quality.mp3", quality_method=analysis_pending.QUALITY_METHOD - 1)
    unscored = _analysed(db, "unscored.mp3")
    row = db.exec(select(TrackBeatgrid).where(TrackBeatgrid.track_id == unscored.id)).one()
    row.downbeat_confidence = None
    db.add(row)
    db.commit()
    assert analysis_pending.pending(db) == {"new": 2, "outdated": 12}


def test_pending_agrees_with_the_runs_own_selections(db, monkeypatch):
    """The count is a floor of what the only-new run selects: every track it counts is one the run would take."""
    from app.services import audio_analysis as aa

    monkeypatch.setattr(aa, "_off_timeline_grids", lambda session, track_ids: [])
    db.add(Track(absolute_path="/music/new.mp3", file_name="new.mp3"))
    _analysed(db, "current.mp3")
    _analysed(db, "old-key.mp3", key_analyzed_method="older-method")
    _analysed(db, "old-grid.mp3", grid=beatgrid_detect.VERSION - 1)
    _analysed(db, "old-structure.mp3", structure=track_structure.VERSION - 1)
    _analysed(db, "no-lufs.mp3", loudness_measured_at=None)
    _analysed(db, "no-quality.mp3", quality_measured_at=None)
    _analysed(db, "old-sound.mp3", sound="sound-v0")
    db.commit()
    new = set(db.exec(select(Track.id).where(Track.analyzed_at.is_(None))).all())
    selected = (set(aa._grid_targets(db, force=False, track_ids=None, limit=None))
                | set(aa._key_targets(db, skip=set(), track_ids=None, limit=None))
                | set(aa._loudness_targets(db, force=False, track_ids=None, limit=None))
                | set(aa._quality_targets(db, force=False, track_ids=None, limit=None))
                | set(aa._sound_targets(db, force=False, track_ids=None, limit=None))) - new
    counts = analysis_pending.pending(db)
    assert counts == {"new": len(new), "outdated": len(selected)} == {"new": 1, "outdated": 6}


def test_pending_leaves_out_a_switched_off_folder(db, tmp_path, monkeypatch, clean_mappings):
    here = tmp_path / "here"
    here.mkdir()
    _map(tmp_path, monkeypatch, ("a", "/music", here, True), ("b", "/music-off", tmp_path / "off", False),
         ("c", "/usb", tmp_path / "usb", True))
    for path in ("/music/a.mp3", "/music-off/b.mp3", "/usb/c.mp3"):
        db.add(Track(absolute_path=path, file_name=path.rsplit("/", 1)[-1]))
    db.commit()
    assert analysis_pending.pending(db) == {"new": 2, "outdated": 0}       # the drive that is away still waits


def test_pending_route_and_its_cost_on_a_large_library(client):
    with Session(worker.get_engine()) as session:
        for n in range(5000):
            track = Track(absolute_path=f"/music/{n}.mp3", file_name=f"{n}.mp3",
                          **({} if n % 10 == 0 else dict(analyzed_at=DONE, key_analyzed="8A", loudness_measured_at=DONE,
                                                         key_analyzed_method=analysis_pending.KEY_METHOD,
                                                         quality_measured_at=DONE,
                                                         quality_method=analysis_pending.QUALITY_METHOD)))
            session.add(track)
            session.flush()
            if n % 10:
                session.add(TrackBeatgrid(track_id=track.id, source=beatgrid_detect.SOURCE, bpm=140.0, anchor_s=0.1,
                                          source_version=beatgrid_detect.VERSION - (n % 7 == 0), confidence=0.9,
                                          downbeat_confidence=0.6))
                session.add(TrackStructure(track_id=track.id, version=track_structure.VERSION))
                session.add(TrackSound(track_id=track.id, method=sound_features.METHOD))
        session.commit()
    expected = {"new": 500, "outdated": sum(1 for n in range(5000) if n % 10 and n % 7 == 0)}
    assert client.get("/api/scan/analysis-pending").json() == expected
    started = time.perf_counter()
    for _ in range(5):
        client.get("/api/scan/analysis-pending")
    per_call = (time.perf_counter() - started) / 5
    print(f"analysis-pending on 5,000 tracks: {per_call * 1000:.1f} ms per call")
    assert per_call < 0.5                                   # a count, not a scan: generous for a busy machine


def test_the_stop_flag_is_one_event_shared_by_request_and_walk():
    assert isinstance(worker._scan_stop, threading.Event)
