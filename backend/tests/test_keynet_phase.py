"""First-pass and backfill behaviour with both key estimators stubbed."""
import os
import subprocess
import sys
import weakref
from datetime import UTC, datetime
from unittest.mock import Mock, call

import numpy as np
import pytest

from app.config import Settings
from app.models import Track
from app.services import analysis_pending, audio_analysis as aa, key_detect, key_keynet


@pytest.fixture
def detectors(monkeypatch):
    monkeypatch.setattr(analysis_pending, "keynet_tools", lambda: True)
    monkeypatch.setattr(aa, "decode_audio", Mock(side_effect=lambda *a, **k: np.zeros(1, np.float32)))
    monkeypatch.setattr(aa, "estimate_file_bpm", Mock(return_value=(140.0, 140.0, 0.9, aa.BPM_METHOD)))
    monkeypatch.setattr(aa, "estimate_key", Mock(return_value=("A minor", 0.8)))
    monkeypatch.setattr(key_keynet, "estimate", Mock(return_value="C major"))
    monkeypatch.setattr(aa, "_source_path", lambda track: track.absolute_path)
    for phase in ("grid", "loudness", "quality", "sound", "strip"):
        monkeypatch.setattr(aa, f"_{phase}_targets", lambda *a, **k: [])
    monkeypatch.setattr(aa, "detect_families", lambda *a, **k: {})


def _track(db, name="track.wav", **fields):
    track = Track(absolute_path=f"/music/{name}", file_name=name, **fields)
    db.add(track)
    db.commit()
    return track


def _analysed(db, name="track.wav", **fields):
    values = dict(analyzed_at=datetime.now(UTC), bpm_analyzed=145.0, key_analyzed="E minor",
                  key_analyzed_method=key_detect.METHOD, key_analyzed_confidence=0.6)
    return _track(db, name, **(values | fields))


def _own_key(track):
    return track.key_analyzed, track.key_analyzed_confidence, track.key_analyzed_method


def _keynet_key(track):
    return track.key_keynet, track.key_keynet_method


@pytest.mark.parametrize("bpm_failure", [None, "no clear tempo", "error"])
def test_first_pass_persists_both_keys(db, detectors, bpm_failure):
    track = _track(db)
    if bpm_failure == "no clear tempo":
        aa.estimate_file_bpm.side_effect = aa.NoClearTempo(0.1)
    elif bpm_failure == "error":
        aa.estimate_file_bpm.side_effect = RuntimeError("tempo failed")

    result = aa.analyze_all(db, only_unprocessed=True, local_only=True,
                            tempo_range="therapy" if bpm_failure == "no clear tempo" else "psy")
    db.refresh(track)
    assert (result["analyzed"], result["keys"], result["keys_failed"]) == (1, 0, 0)
    assert _own_key(track) == ("A minor", 0.8, key_detect.METHOD)
    assert _keynet_key(track) == ("C major", key_keynet.METHOD)
    assert track.bpm_analyzed == (140.0 if bpm_failure is None else None)
    assert track.analysis_error == ("bpm: tempo failed" if bpm_failure == "error" else None)
    key_keynet.estimate.assert_called_once_with(track.absolute_path)


def test_first_pass_releases_the_own_decode_before_keynet(monkeypatch, detectors):
    def decode(*args, **kwargs):
        nonlocal own_buffer
        audio = np.zeros(1, np.float32)
        own_buffer = weakref.ref(audio)
        return audio

    def keynet(path):
        assert own_buffer() is None
        return "C major"

    own_buffer = None
    # Plain functions here so the mocks don't keep the decoded array as a recorded argument.
    monkeypatch.setattr(aa, "decode_audio", decode)
    monkeypatch.setattr(aa, "estimate_file_bpm", lambda *a: (140.0, 140.0, 0.9, aa.BPM_METHOD))
    monkeypatch.setattr(aa, "estimate_key", lambda audio: ("A minor", 0.8))
    monkeypatch.setattr(key_keynet, "estimate", keynet)
    assert aa.analyze_file("/music/track.wav", run_essentia=False).key_keynet == "C major"


@pytest.mark.parametrize("bpm_error", [False, True])
def test_keynet_failure_in_first_pass_preserves_its_old_vote_and_retries(db, detectors, bpm_error):
    track = _analysed(db, key_keynet="G minor", key_keynet_method="old-keynet")
    if bpm_error:
        aa.estimate_file_bpm.side_effect = RuntimeError("tempo failed")
    key_keynet.estimate.side_effect = RuntimeError("keynet failed")

    aa.analyze_all(db, force=True, local_only=True)
    db.refresh(track)
    assert _own_key(track) == ("A minor", 0.8, key_detect.METHOD)
    assert _keynet_key(track) == ("G minor", "old-keynet")
    assert track.analysis_error == ("bpm: tempo failed" if bpm_error else None)

    key_keynet.estimate.side_effect = None
    key_keynet.estimate.reset_mock()
    aa.estimate_key.reset_mock()
    aa.decode_audio.reset_mock()
    assert aa.analyze_all(db, only_unprocessed=True, local_only=True)["keys"] == 1
    db.refresh(track)
    assert _keynet_key(track) == ("C major", key_keynet.METHOD)
    key_keynet.estimate.assert_called_once_with(track.absolute_path)
    aa.estimate_key.assert_not_called()
    aa.decode_audio.assert_not_called()


def test_own_key_failure_in_first_pass_leaves_the_previous_keynet_vote(db, detectors):
    track = _analysed(db, key_keynet="G minor", key_keynet_method="old-keynet")
    aa.estimate_key.side_effect = RuntimeError("own key failed")

    aa.analyze_all(db, force=True, local_only=True)
    db.refresh(track)
    assert track.key_analyzed is None
    assert track.analysis_error == "key: own key failed"
    assert _keynet_key(track) == ("G minor", "old-keynet")
    key_keynet.estimate.assert_not_called()
    assert aa._key_targets(db, skip=set(), track_ids=None, limit=None) == []


def test_key_phase_runs_only_stale_detectors(db, detectors):
    old_keynet = _analysed(db, "old-keynet.wav", key_keynet="G minor", key_keynet_method="old-keynet")
    old_own = _analysed(db, "old-own.wav", key_analyzed_method="old-own",
                        key_keynet="G minor", key_keynet_method=key_keynet.METHOD)
    null_keynet = _analysed(db, "null-keynet.wav", key_keynet_method=key_keynet.METHOD)
    no_own = _analysed(db, "no-own.wav", key_analyzed=None)

    result = aa.analyze_all(db, only_unprocessed=True, local_only=True)
    assert (result["analyzed"], result["keys"], result["keys_failed"]) == (0, 3, 0)
    assert _own_key(old_keynet) == _own_key(null_keynet) == ("E minor", 0.6, key_detect.METHOD)
    assert _keynet_key(old_keynet) == _keynet_key(null_keynet) == ("C major", key_keynet.METHOD)
    assert _own_key(old_own) == ("A minor", 0.8, key_detect.METHOD)
    assert _keynet_key(old_own) == ("G minor", key_keynet.METHOD)
    assert _keynet_key(no_own) == (None, None)
    assert all(track.bpm_analyzed == 145.0 for track in (old_keynet, old_own, null_keynet, no_own))
    aa.estimate_file_bpm.assert_not_called()
    aa.decode_audio.assert_called_once_with(old_own.absolute_path, seconds=key_detect.MAX_SECONDS)
    key_keynet.estimate.assert_has_calls([call(old_keynet.absolute_path), call(null_keynet.absolute_path)],
                                         any_order=True)
    assert key_keynet.estimate.call_count == 2
    assert aa._key_targets(db, skip=set(), track_ids=None, limit=None) == []


@pytest.mark.parametrize("failed_detector", ["own", "keynet", "both"])
def test_key_phase_keeps_partial_success_and_retries_only_failures(db, detectors, failed_detector):
    track = _analysed(db, key_analyzed_method="old-own", key_keynet="G minor", key_keynet_method="old-keynet")
    own_failed = failed_detector in ("own", "both")
    keynet_failed = failed_detector in ("keynet", "both")
    if own_failed:
        aa.estimate_key.side_effect = RuntimeError("own key failed")
    if keynet_failed:
        key_keynet.estimate.side_effect = RuntimeError("keynet failed")

    note_gone = Mock()
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(aa, "_note_gone", note_gone)
        assert aa.detect_keys(db, [track.id]) == {"keys": 0, "keys_failed": 1}
    note_gone.assert_called_once_with(track.id, track.absolute_path)
    db.refresh(track)
    assert _own_key(track) == (("E minor", 0.6, "old-own") if own_failed else ("A minor", 0.8, key_detect.METHOD))
    assert _keynet_key(track) == (("G minor", "old-keynet") if keynet_failed else ("C major", key_keynet.METHOD))
    assert track.analysis_error is None

    aa.estimate_key.side_effect = key_keynet.estimate.side_effect = None
    aa.estimate_key.reset_mock()
    key_keynet.estimate.reset_mock()
    assert aa.detect_keys(db, [track.id]) == {"keys": 1, "keys_failed": 0}
    assert aa.estimate_key.call_count == int(own_failed)
    assert key_keynet.estimate.call_count == int(keynet_failed)
    db.refresh(track)
    assert _own_key(track) == ("A minor", 0.8, key_detect.METHOD)
    assert _keynet_key(track) == ("C major", key_keynet.METHOD)


@pytest.mark.parametrize("on_load", [False, True])
def test_keynet_is_skipped_when_tools_are_missing_or_on_load(db, detectors, monkeypatch, on_load):
    new = _track(db, "new.wav")
    old_own = _analysed(db, "old.wav", key_analyzed_method="old-own")
    backlog = _analysed(db, "backlog.wav")
    if on_load:
        monkeypatch.setattr(aa, "_decks_wait", True)  # restored after ignore_decks mutates the flag
        aa.ignore_decks()
    else:
        monkeypatch.setattr(analysis_pending, "keynet_tools", lambda: False)

    result = aa.analyze_all(db, only_unprocessed=True, local_only=True)
    assert (result["analyzed"], result["keys"], result["keys_failed"]) == (1, 1, 0)
    assert _own_key(new) == _own_key(old_own) == ("A minor", 0.8, key_detect.METHOD)
    assert all(_keynet_key(track) == (None, None) for track in (new, old_own, backlog))
    key_keynet.estimate.assert_not_called()
    assert aa._key_targets(db, skip=set(), track_ids=None, limit=None) == []


@pytest.mark.parametrize("missing", [None, "ffmpeg", "ffprobe"])
def test_keynet_requires_both_media_tools(monkeypatch, missing):
    monkeypatch.undo()  # use the real tool check for this test
    monkeypatch.setattr(analysis_pending, "get_settings", lambda: Settings(ffmpeg_path="", ffprobe_path=""))
    monkeypatch.setattr("app.config.shutil.which", lambda name: None if name == missing else sys.executable)
    assert analysis_pending.keynet_tools() is (missing is None)


def test_stop_between_tracks_keeps_the_completed_keynet_vote(db, detectors, monkeypatch, tmp_path):
    first = _analysed(db, "first.wav")
    second = _analysed(db, "second.wav")
    stop_file = tmp_path / "stop"
    monkeypatch.setattr(aa, "_workers", lambda: 1)
    monkeypatch.setattr(aa, "_stop_file", stop_file)

    def estimate(path):
        stop_file.touch()
        return "C major"

    key_keynet.estimate.side_effect = estimate
    assert aa.detect_keys(db, [first.id, second.id]) == {"keys": 1, "keys_failed": 0}
    key_keynet.estimate.assert_called_once()
    measured_path = key_keynet.estimate.call_args.args[0]
    db.expire_all()
    for track in (first, second):
        expected = ("C major", key_keynet.METHOD) if track.absolute_path == measured_path else (None, None)
        assert _keynet_key(track) == expected


def test_desktop_core_pending_route_counts_keynet_without_loading_dsp(tmp_path):
    script = """
import sys
from datetime import UTC, datetime
from fastapi.testclient import TestClient
from sqlmodel import Session
from app.app_factory import create_app
from app.db import get_engine
from app.models import Track
from app.services import analysis_pending

assert analysis_pending.keynet_tools()
with TestClient(create_app("desktop-core")) as client:
    with Session(get_engine()) as session:
        now = datetime.now(UTC)
        session.add(Track(absolute_path="/fixture/track.wav", analyzed_at=now,
                          analysis_error="decode: fixture", quality_measured_at=now,
                          quality_method=analysis_pending.QUALITY_METHOD, key_analyzed="A minor",
                          key_analyzed_method=analysis_pending.KEY_METHOD))
        session.commit()
    response = client.get("/api/scan/analysis-pending")
    assert response.status_code == 200, response.text
    assert response.json() == {"new": 0, "outdated": 1}, response.json()
for module in ("scipy", "librosa", "essentia", "app.services.audio_analysis", "app.services.key_keynet"):
    assert module not in sys.modules, module
"""
    env = {name: value for name, value in os.environ.items() if not name.startswith("CRATEMIND_")}
    env.update(NO_CRATEMIND_ENV_FILE="1",
               CRATEMIND_DB_PATH=str(tmp_path / "catalog.sqlite"),
               CRATEMIND_BACKUP_DIR=str(tmp_path / "backups"),
               CRATEMIND_OUTPUT_DIR=str(tmp_path / "exports"),
               CRATEMIND_LIBRARY_ROOTS=str(tmp_path / "library"),
               CRATEMIND_DJAY_LIBRARY=str(tmp_path / "absent-djay.db"),
               CRATEMIND_DJAY_METADATA=str(tmp_path / "absent-metadata"),
               CRATEMIND_TRAKTOR_COLLECTION=str(tmp_path / "absent-collection.nml"),
               CRATEMIND_RUNTIME_PROFILE="desktop-core",
               CRATEMIND_FFMPEG_PATH=sys.executable, CRATEMIND_FFPROBE_PATH=sys.executable)
    result = subprocess.run([sys.executable, "-c", script], env=env, capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stderr
