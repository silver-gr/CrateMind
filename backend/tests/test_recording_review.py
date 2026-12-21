"""«Αναφορά ηχογράφησης»: a finished recording measured read-only, flagged moments and transitions from the plays."""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import time
import wave
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np
import pytest
from sqlmodel import Session

from app.models import PlayEvent, Track
from app.services import recording_review as rr
from app.services.recorder import RecordingError

RATE = 48000


def _noise(seconds: float, level: float, seed: int) -> np.ndarray:
    """Stereo noise with peaks near `level` (linear), so a block's peak is known."""
    rng = np.random.default_rng(seed)
    x = rng.uniform(-1.0, 1.0, size=(int(seconds * RATE), 2))
    return x * level


def _write_wav(path: Path, audio: np.ndarray) -> None:
    ints = np.round(np.clip(audio, -1.0, 1.0) * 8388607.0).astype("<i4")
    raw = ints.reshape(-1).view(np.uint8).reshape(-1, 4)[:, :3].tobytes()
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(3)
        w.setframerate(RATE)
        w.writeframes(raw)


def synthetic_set() -> np.ndarray:
    """99 s: A, a smooth hand-over to B, a cut to a louder C (a jump), 2 s of digital zero, a clip, a pinned stretch."""
    a = _noise(36, 0.2, 1)
    b = _noise(30, 0.2, 2)
    fade = np.linspace(0, 1, 6 * RATE)[:, None]
    a[-6 * RATE:] *= np.sqrt(1 - fade)
    b[:6 * RATE] *= np.sqrt(fade)
    head = a.copy()
    head[30 * RATE:] += b[:6 * RATE]
    c = _noise(10, 0.4, 3)  # 60-70: about 6 dB louder
    zero = np.zeros((2 * RATE, 2))  # 70-72
    d = _noise(8, 0.3, 4)  # 72-80
    clip = _noise(0.5, 1.0, 5)  # 80-80.5: full scale
    clip[::7] = 1.0
    e = _noise(6.5, 0.3, 6)  # 80.5-87
    pinned = np.sign(_noise(12, 1.0, 7)) * 10 ** (-1.05 / 20)  # 87-99: held at the ceiling
    return np.concatenate([head, b[6 * RATE:], c, zero, d, clip, e, pinned])


needs_ffmpeg = pytest.mark.skipif(not (shutil.which("ffmpeg") and shutil.which("ffprobe")),
                                  reason="UNKNOWN: no ffmpeg or ffprobe on PATH, so the recording was not measured")


# --- pure parts -----------------------------------------------------------------------------------------------------


def test_blocks_find_clips_pinned_stretches_silences_and_totals():
    peaks = np.full(400, 0.2)  # 40 s at about -14 dBFS
    peaks[20:22] = 1.0  # a clip at 2.0-2.2
    peaks[100:250] = 10 ** (-1.02 / 20)  # 10-25: pinned 15 s
    peaks[300:315] = 0.0  # 30-31.5: digital zero
    peaks[350:355] = 0.0005  # 35-35.5: quiet but too short to count
    peaks[360:375] = 0.0005  # 36-37.5: quiet, not zero
    out = rr.analyse_blocks(peaks)
    assert out["clips"] == [(2.0, 2.2, 0.0)]
    assert out["pinned"] == [(10.0, 25.0, 15.0)]
    assert out["silences"] == [(30.0, 31.5, True), (36.0, 37.5, False)]
    assert out["seconds_at_ceiling"] == pytest.approx(15.2)
    assert out["seconds_over_ceiling"] == pytest.approx(0.2)
    assert out["seconds_clipped"] == pytest.approx(0.2)
    assert out["sample_peak_dbfs"] == 0.0


def test_a_short_pinned_stretch_is_not_flagged_but_counts_in_the_total():
    peaks = np.full(200, 0.1)
    peaks[20:60] = 10 ** (-1.2 / 20)  # 4 s: under PINNED_MIN_S
    out = rr.analyse_blocks(peaks)
    assert out["pinned"] == [] and out["seconds_at_ceiling"] == pytest.approx(4.0)


def test_a_stretch_says_how_long_the_limiter_held_inside_it():
    peaks = np.full(400, 0.2)
    for block in range(50, 320, 40):  # one 100 ms touch every 4 s: a 24 s stretch the limiter hardly worked in
        peaks[block] = 10 ** (-1.02 / 20)
    out = rr.analyse_blocks(peaks)
    assert out["pinned"] == [(5.0, 29.1, 0.7)] and out["seconds_at_ceiling"] == pytest.approx(0.7)
    new, = rr.moments({"seconds": 40.0, **out}, [], [])
    old, = rr.moments({"seconds": 40.0, "pinned": [[5.0, 29.1]]}, [], [])
    assert (new["at_ceiling"], old["at_ceiling"]) == (0.7, None) and new["value"] == old["value"] == 24.1


def test_curve_takes_the_short_term_value_every_three_seconds():
    lines = []
    for i in range(1, 91):  # 9 s of 100 ms frames
        t = i * 0.1 - 0.0000227
        s = "-120.7" if t < 2.95 else ("-80.0" if 5.5 < t < 6.5 else f"{-14 - i / 100:.1f}")
        lines.append(f"[Parsed_ebur128_0 @ 0x1] t: {t:.6f}  TARGET:-23 LUFS    M: -14.0 S:{s}     I: -14.0 LUFS"
                     "       LRA:   0.0 LU  FTPK: -3.0 -3.0 dBFS  TPK: -3.0 -3.0 dBFS")
    curve = rr.short_term_curve("\n".join(lines))
    assert curve == [-14.3, None, -14.9]


def test_summary_reads_integrated_range_and_true_peak():
    log = ("[Parsed_ebur128_0 @ 0x1] Summary:\n\n  Integrated loudness:\n    I:         -9.4 LUFS\n"
           "    Threshold: -19.4 LUFS\n\n  Loudness range:\n    LRA:         5.2 LU\n\n  True peak:\n"
           "    Peak:       -0.6 dBFS\n")
    assert rr.parse_summary(log) == {"integrated_lufs": -9.4, "loudness_range_lu": 5.2, "true_peak_dbtp": -0.6}
    silent = log.replace("-9.4 LUFS", "-70.0 LUFS").replace("-0.6 dBFS", "-inf dBFS")
    assert rr.parse_summary(silent) == {"integrated_lufs": None, "loudness_range_lu": 5.2, "true_peak_dbtp": None}
    with pytest.raises(ValueError):
        rr.parse_summary("no summary here")


def _span(pid, track, start, end, label=None, deck="A"):
    return rr.Span(pid, track, deck, start, end, label or f"T{track}")


def test_transitions_flag_a_jump_a_drop_and_a_dip_and_leave_a_smooth_hand_over():
    # 3 s points: 0-60 s at -10 (A), a smooth hand-over at 60-66, B at -10 to 120, a dip at 120-126 (-20), C at -10
    # to 180, a cut at 180 to D at -5 (a jump), E from 240 at -12 (a drop of 7).
    curve = [-10.0] * 20 + [-10.0, -10.0] + [-10.0] * 18 + [-20.0, -20.0] + [-10.0] * 18 + [-5.0] * 20 + [-12.0] * 20
    spans = [_span(1, 1, -20, 66), _span(2, 2, 60, 126, deck="B"), _span(3, 3, 120, 180),
             _span(4, 4, 180, 240, deck="B"), _span(5, 5, 240, 300)]
    moves = rr.transitions(spans, curve, 300.0)
    assert [(m["start"], m["end"], m["flags"]) for m in moves] == [
        (60.0, 66.0, []), (120.0, 126.0, ["dip"]), (180.0, 180.0, ["jump"]), (240.0, 240.0, ["drop"])]
    assert moves[1]["dip_lu"] == 10.0 and moves[2]["change_lu"] == 5.0 and moves[3]["change_lu"] == -7.0
    assert moves[0]["from"] == "T1" and moves[0]["to"] == "T2"


def test_transitions_say_nothing_without_enough_level_on_a_side_and_skip_a_reload():
    curve = [-10.0] * 40
    # B starts 2 s after A: no 6 s of A alone before the hand-over.
    spans = [_span(1, 1, 0, 30), _span(2, 2, 2, 60), _span(3, 2, 61, 120)]
    moves = rr.transitions(spans, curve, 120.0)
    assert len(moves) == 1 and moves[0]["before_lufs"] is None and moves[0]["flags"] == []


def test_moments_name_the_tracks_around_and_mark_the_edges():
    measured = {"seconds": 100.0, "clips": [(50.0, 50.2, -0.0)], "pinned": [(60.0, 75.0)],
                "silences": [(0.0, 3.0, True), (40.0, 41.5, False), (98.5, 100.0, True)]}
    spans = [_span(1, 1, -5, 45, "Alpha"), _span(2, 2, 42, 100, "Beta")]
    out = rr.moments(measured, spans, [])
    assert [(m["kind"], m["start"], m.get("edge")) for m in out] == [
        ("silence", 0.0, "start"), ("silence", 40.0, None), ("clip", 50.0, None), ("pinned", 60.0, None),
        ("silence", 98.5, "end")]
    assert out[1]["tracks"] == ["Alpha"] and out[2]["tracks"] == ["Beta"]
    # In an AAC recording a peak at full scale may be the encoder's: never called a clip there.
    assert [m["kind"] for m in rr.moments(measured, spans, [], lossy=True)][2] == "codec_peak"


def test_a_silent_pause_between_two_tracks_is_no_dip_but_keeps_its_jump():
    curve = [-10.0] * 10 + [None] * 2 + [-4.0] * 10 + [-4.0] * 20
    # A blend after the pause: each hand-over reads its own outgoing track's end, never the last one's.
    spans = [_span(1, 1, 0, 30), _span(2, 2, 36, 96), _span(3, 3, 90, 126)]
    moves = rr.transitions(spans, curve, 126.0, silences=[(30.0, 36.0, True)])
    assert moves[0]["gap_s"] == 6.0 and moves[0]["flags"] == ["jump"]
    assert moves[1]["gap_s"] is None and (moves[1]["start"], moves[1]["end"]) == (90.0, 96.0)


def test_a_quiet_pause_that_is_no_silence_is_a_dip():
    # A faded down to about -40 dB, B in 3 s later: a hole on the floor, but no silence under -60 dBFS.
    curve = [-10.0] * 10 + [-45.0] + [-10.0] * 10
    spans = [_span(1, 1, 0, 30), _span(2, 2, 33, 63)]
    moves = rr.transitions(spans, curve, 63.0)
    assert moves[0]["gap_s"] == 3.0 and moves[0]["dip_lu"] == 35.0 and moves[0]["flags"] == ["dip"]
    # A silence elsewhere does not excuse it; one inside the pause does.
    assert rr.transitions(spans, curve, 63.0, silences=[(50.0, 52.0, True)])[0]["flags"] == ["dip"]
    assert rr.transitions(spans, curve, 63.0, silences=[(30.5, 32.0, False)])[0]["flags"] == []


def test_only_full_scale_peaks_are_capped_and_the_rest_counted():
    clips = [(float(t), t + 0.1, -0.05) for t in range(rr.MOMENTS_MAX + 50)]
    measured = {"seconds": 1000.0, "clips": clips, "pinned": [], "silences": [(900.0, 902.0, True)]}
    moves = [{"start": 950.0, "end": 950.0, "flags": ["jump"], "change_lu": 4.0, "dip_lu": 0.0, "from": "A", "to": "B"}]
    out = rr.moments(measured, [], moves, lossy=True)
    assert sum(m["kind"] == "codec_peak" for m in out) == rr.MOMENTS_MAX
    assert [m["kind"] for m in out[-2:]] == ["silence", "jump"]  # after every peak in time, still listed
    assert rr.peaks_cut(measured) == 50


def test_the_ceiling_is_the_safety_limiters():
    # One constant in three files: the limiter worklet, the bus meter and this review's "pinned" and "over".
    root = Path(__file__).resolve().parents[2] / "frontend" / "src" / "lib" / "audio"
    core = (root / "peak-limiter-core.js").read_text(encoding="utf-8")
    bus = (root / "masterBus.ts").read_text(encoding="utf-8")
    assert f"this.ceiling = Math.pow(10, {rr.CEILING_DBFS:g} / 20);" in core
    assert f"const LIMITER_CEILING = Math.pow(10, {rr.CEILING_DBFS:g} / 20);" in bus
    assert rr.OVER_DBFS > rr.CEILING_DBFS > rr.PINNED_DBFS


def test_the_output_rate_is_always_named():
    for rate, named in ((44100, "44100"), (None, "48000")):
        command = rr.ffmpeg_command("ffmpeg", Path("x.wav"), rate)
        assert command[command.index("-ar") + 1] == named and command[-1] == "pipe:1"


# --- the start of a recording ---------------------------------------------------------------------------------------


def test_start_comes_from_a_start_file_then_the_wav_then_the_name(tmp_path):
    name = "CrateMind-recording-2026-12-08_21-30.wav"
    path = tmp_path / name
    _write_wav(path, np.zeros((RATE, 2)))
    minute = rr.name_minutes(name)[0]
    # The name alone: the WAV's last write is now, far from the name's minute.
    assert rr.recording_start(path, 1.0) == (minute, "minute")
    # The last write less the length lands inside the minute: that is the start.
    stamp = (minute + timedelta(seconds=21)).timestamp()
    os.utime(path, (stamp, stamp))
    started, known = rr.recording_start(path, 1.0)
    assert known == "file" and started == minute + timedelta(seconds=20)
    # A start file beside it wins (the format the YouTube package writes).
    exact = minute + timedelta(seconds=7, milliseconds=250)
    path.with_suffix(".json").write_text(json.dumps({"version": 1, "started_at": exact.isoformat()}))
    assert rr.recording_start(path, 1.0) == (exact, "exact")
    assert rr.name_minutes("not-a-recording.wav") == []


# --- the whole thing on a synthetic recording -----------------------------------------------------------------------


def _digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


@needs_ffmpeg
def test_a_synthetic_recording_is_measured_without_being_touched(tmp_path):
    path = tmp_path / "CrateMind-recording-2026-12-08_21-30.wav"
    _write_wav(path, synthetic_set())
    before, stat = _digest(path), path.stat()
    shares = []
    measured = rr.measure(path, shutil.which("ffmpeg"), shutil.which("ffprobe"), 99.0, shares.append)
    assert _digest(path) == before and path.stat().st_mtime_ns == stat.st_mtime_ns
    assert measured["seconds"] == pytest.approx(99.0, abs=0.01) and measured["sample_rate"] == RATE
    assert shares and all(0 < s < 1 for s in shares)
    assert len(measured["curve"]) == 33
    assert [(s, e) for s, e, _ in measured["clips"]] == [(80.0, 80.5)]
    assert measured["pinned"] == [(87.0, 99.0, 12.0)]
    assert measured["silences"] == [(70.0, 72.0, True)]
    assert measured["seconds_over_ceiling"] == pytest.approx(0.5)
    assert measured["true_peak_dbtp"] >= 0 and measured["integrated_lufs"] is not None
    # The cut to the louder C lands on the curve: about 6 LU up from B.
    curve = measured["curve"]
    assert curve[20] - curve[18] == pytest.approx(6.0, abs=1.0)  # 57-60 is B, 60-63 is C


@needs_ffmpeg
def test_a_stop_leaves_nothing_kept(tmp_path):
    path = tmp_path / "CrateMind-recording-2026-12-08_21-31.wav"
    _write_wav(path, synthetic_set())
    with pytest.raises(rr.Stopped):
        rr.measure(path, shutil.which("ffmpeg"), shutil.which("ffprobe"), 99.0, stopped=lambda: True)


# --- the routes -----------------------------------------------------------------------------------------------------


def _wait(client, seconds: float = 60.0) -> dict:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        status = client.get("/api/recordings/review-job").json()
        if status["state"] != "running":
            return status
        time.sleep(0.05)
    raise AssertionError("the review did not end")


def _plays(start: datetime) -> None:
    from app.db import get_engine

    with Session(get_engine(), expire_on_commit=False) as session:
        ids = []
        for n, title in enumerate(("Alpha", "Beta", "Gamma")):
            track = Track(absolute_path=f"/x/{title}.wav", file_name=f"{title}.wav", title=title, artist="Test")
            session.add(track)
            session.flush()
            ids.append(track.id)
        for track_id, deck, a, b in ((ids[0], "A", -10, 36), (ids[1], "B", 30, 60), (ids[2], "A", 60, 97)):
            session.add(PlayEvent(track_id=track_id, deck=deck, played_at=start + timedelta(seconds=a),
                                  ended_at=start + timedelta(seconds=b), played_seconds=b - a))
        # A play of another evening stays out.
        session.add(PlayEvent(track_id=ids[0], deck="A", played_at=start - timedelta(days=1),
                              ended_at=start - timedelta(days=1) + timedelta(seconds=60), played_seconds=60))
        session.commit()


@needs_ffmpeg
def test_routes_measure_keep_and_report_with_the_plays(client, tmp_path):
    folder = tmp_path / "out"
    folder.mkdir(exist_ok=True)
    name = "CrateMind-recording-2026-12-08_21-30.wav"
    path = folder / name
    _write_wav(path, synthetic_set())
    start = rr.name_minutes(name)[0] + timedelta(seconds=12)
    path.with_suffix(".json").write_text(json.dumps({"version": 1, "started_at": start.isoformat()}))
    _plays(start)
    digest = _digest(path)

    listed = client.get("/api/recordings/reviews").json()["recordings"]
    assert [(r["file"], r["start_known"], r["measured"]) for r in listed] == [(name, "exact", False)]
    assert client.get(f"/api/recordings/reviews/{name}").status_code == 404

    assert client.post(f"/api/recordings/reviews/{name}").json()["state"] == "running"
    assert _wait(client)["state"] == "done"
    assert _digest(path) == digest
    kept = list((rr.cache_folder()).iterdir())
    assert [p.name for p in kept] == [f"{name}.json"]
    assert client.get("/api/recordings/reviews").json()["recordings"][0]["measured"] is True

    report = client.get(f"/api/recordings/reviews/{name}").json()
    assert report["start_known"] == "exact" and report["seconds"] == pytest.approx(99.0, abs=0.01)
    assert [p["label"] for p in report["plays"]] == ["Test - Alpha", "Test - Beta", "Test - Gamma"]
    assert [p["start"] for p in report["plays"]] == [-10.0, 30.0, 60.0]
    moves = report["transitions"]
    assert [(m["start"], m["end"]) for m in moves] == [(30.0, 36.0), (60.0, 60.0)]
    assert moves[0]["flags"] == [] and moves[1]["flags"] == ["jump"] and moves[0]["gap_s"] is None
    kinds = [(m["kind"], m["start"]) for m in report["moments"]]
    assert kinds == [("jump", 60.0), ("silence", 70.0), ("clip", 80.0), ("pinned", 87.0)]
    assert report["moments"][2]["tracks"] == ["Test - Gamma"]
    assert report["silence_count"] == 1 and report["silence_seconds"] == 2.0

    # A file that changed since is measured again, never reported from the old measurement.
    with open(path, "ab") as handle:
        handle.write(b"\0" * 6)
    assert client.get(f"/api/recordings/reviews/{name}").status_code == 404


@needs_ffmpeg
def test_the_stop_route_ends_a_review_under_way_and_keeps_nothing(client, tmp_path, monkeypatch):
    from app.api import deck_rescue

    folder = tmp_path / "out"
    folder.mkdir(exist_ok=True)
    name = "CrateMind-recording-2026-12-08_21-36.wav"
    path = folder / name
    _write_wav(path, synthetic_set())
    digest = _digest(path)
    # Two decks "playing": the review starts ffmpeg, then waits between chunks, so the stop lands mid-read.
    asked = []
    monkeypatch.setattr(deck_rescue, "deck_playing", lambda: asked.append(1) or True)
    assert client.post(f"/api/recordings/reviews/{name}").json()["state"] == "running"
    deadline = time.monotonic() + 30
    while not asked and time.monotonic() < deadline:
        time.sleep(0.02)
    assert asked, "the review never reached its read"
    assert client.get("/api/recordings/review-job").json()["state"] == "running"
    status = client.delete("/api/recordings/review-job").json()
    assert status == {"state": "stopped", "file": name, "progress": 0.0, "error": None}
    folder_kept = rr.cache_folder()
    assert not folder_kept.exists() or list(folder_kept.iterdir()) == []
    assert _digest(path) == digest
    assert client.get("/api/recordings/reviews").json()["recordings"][0]["measured"] is False
    # Once the decks stop, the same file is measured to the end.
    monkeypatch.setattr(deck_rescue, "deck_playing", lambda: False)
    assert client.post(f"/api/recordings/reviews/{name}").json()["state"] == "running"
    assert _wait(client)["state"] == "done"


def test_routes_refuse_a_bad_name_a_missing_file_and_a_second_job(client, tmp_path, monkeypatch):
    folder = tmp_path / "out"
    folder.mkdir(exist_ok=True)
    assert client.post("/api/recordings/reviews/..%2Fsecret.wav").status_code in (404, 422)
    assert client.post("/api/recordings/reviews/not-a-recording.wav").status_code == 422
    assert client.post("/api/recordings/reviews/CrateMind-recording-2026-12-08_21-30.wav").status_code == 404
    name = "CrateMind-recording-2026-12-08_21-32.wav"
    _write_wav(folder / name, np.zeros((RATE, 2)))
    monkeypatch.setattr(rr, "_job", rr._Job(file="other.wav"))
    answer = client.post(f"/api/recordings/reviews/{name}")
    assert answer.status_code == 409 and answer.json()["detail"] == rr.BUSY
    assert client.get("/api/recordings/review-job").json() == {
        "state": "running", "file": "other.wav", "progress": 0.0, "error": None}


def test_a_recording_being_written_or_closed_is_refused(client, tmp_path, monkeypatch):
    from app.services import recorder

    folder = tmp_path / "out"
    folder.mkdir(exist_ok=True)
    name = "CrateMind-recording-2026-12-08_21-33.wav"
    _write_wav(folder / name, np.zeros((RATE, 2)))
    (folder / name).with_suffix(".m4a").write_bytes(b"")
    answer = client.post(f"/api/recordings/reviews/{name}")
    assert answer.status_code == 409 and answer.json()["detail"] == rr.FINISHING  # a WAV from before live AAC
    (folder / name).with_suffix(".m4a").unlink()
    monkeypatch.setattr(recorder, "live_path", lambda: (folder / name).resolve())
    answer = client.post(f"/api/recordings/reviews/{name}")
    assert answer.status_code == 409 and answer.json()["detail"] == rr.RECORDING_NOW
    assert name not in [row["file"] for row in client.get("/api/recordings/reviews").json()["recordings"]]
    monkeypatch.setattr(recorder, "live_path", lambda: None)
    monkeypatch.setattr(recorder, "_finishing", 1)
    answer = client.post(f"/api/recordings/reviews/{name}")
    assert answer.status_code == 409 and answer.json()["detail"] == rr.FINISHING


def test_without_ffmpeg_nothing_starts(client, tmp_path, monkeypatch):
    from app.config import Settings

    folder = tmp_path / "out"
    folder.mkdir(exist_ok=True)
    name = "CrateMind-recording-2026-12-08_21-34.wav"
    _write_wav(folder / name, np.zeros((RATE, 2)))
    monkeypatch.setattr(Settings, "ffmpeg", property(lambda self: None))
    answer = client.post(f"/api/recordings/reviews/{name}")
    assert answer.status_code == 409 and answer.json()["detail"] == rr.NO_FFMPEG


def test_a_failed_read_is_a_greek_failure(tmp_path):
    path = tmp_path / "CrateMind-recording-2026-12-08_21-35.wav"
    path.write_bytes(b"RIFF....WAVEnot audio")
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        pytest.skip("UNKNOWN: no ffmpeg on PATH")
    with pytest.raises(RecordingError) as error:
        rr.measure(path, ffmpeg, shutil.which("ffprobe"), None)
    assert error.value.detail == rr.FAILED


def test_a_breakdown_before_the_hand_over_is_no_jump():
    # The outgoing track's last 24 s alone are a breakdown 10 LU down; its own level is its median, so the incoming
    # track at the same level is no jump (a 30 s window before the hand-over read 9.5 LU on a stand-in set).
    curve = [-10.0] * 30 + [-20.0] * 8 + [-10.0] * 2 + [-10.0] * 30
    moves = rr.transitions([_span(1, 1, 0, 120), _span(2, 2, 114, 210)], curve, 210.0)
    assert moves[0]["before_lufs"] == -10.0 and moves[0]["after_lufs"] == -10.0 and moves[0]["flags"] == []
    assert rr.track_levels([_span(1, 1, 0, 120), _span(2, 2, 114, 210)], curve, 210.0) == [-10.0, -10.0]
