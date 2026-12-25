"""Live AAC recording (services/recorder.py): an ffmpeg child encodes while the set plays; the chunk route never
waits on it, and a dead, stalled or lingering encoder never ends the recording or loses what was handed over.

Fake encoders are small Python children (stdin → their last argument, the output path); the real-ffmpeg tests skip
with UNKNOWN where ffmpeg (or ffprobe) is missing. Every file is written under tmp_path."""
from __future__ import annotations

import json
import os
import shutil
import struct
import subprocess
import sys
import threading
import time
import wave
from datetime import datetime
from pathlib import Path

import numpy as np
import pytest

from app.services import recorder, recording_review, set_video

RATE = 48000
CHUNK = RATE // 10  # 0.1 s
FFMPEG = shutil.which("ffmpeg")
FFPROBE = shutil.which("ffprobe")
needs_ffmpeg = pytest.mark.skipif(FFMPEG is None, reason="UNKNOWN: needs ffmpeg with an AAC encoder")
needs_ffprobe = pytest.mark.skipif(FFPROBE is None, reason="UNKNOWN: needs ffprobe")

_PY = [sys.executable, "-c"]
COPY = _PY + ["import sys\no = open(sys.argv[1], 'wb', buffering=0)\nwhile True:\n"
              "    b = sys.stdin.buffer.read1(65536)\n    if not b: break\n    o.write(b)"]
STALL = _PY + ["import sys, time\nopen(sys.argv[1], 'wb', buffering=0).write(b'FAKE')\ntime.sleep(60)"]
LINGER = _PY + ["import sys, time\no = open(sys.argv[1], 'wb', buffering=0)\nwhile True:\n"
                "    b = sys.stdin.buffer.read1(65536)\n    if not b: break\n    o.write(b)\ntime.sleep(60)"]
EXIT0_EMPTY = _PY + ["pass"]


def DIE(n: int) -> list[str]:
    return _PY + [f"import sys\no = open(sys.argv[1], 'wb', buffering=0)\nleft = {n}\nwhile left:\n"
                  "    b = sys.stdin.buffer.read(left)\n    if not b: break\n    o.write(b)\n    left -= len(b)\n"
                  "sys.exit(1)"]


@pytest.fixture(autouse=True)
def _closed():
    yield
    recorder.shutdown()


def fakes(monkeypatch, *commands):
    """Each spawn takes the next fake; it ignores the encoder and the flags."""
    queue = iter(commands)
    monkeypatch.setattr(recorder, "_encoder_command", lambda ffmpeg, path, rate, encoder, hybrid: [*next(queue), str(path)])


def tone(frames: int, start: int = 0, rate: int = RATE) -> np.ndarray:
    t = (np.arange(frames) + start) / rate
    left = 0.4 * np.sin(2 * np.pi * 440 * t)
    return np.stack([left, -left], axis=1).reshape(-1).astype("<f4")


def start_aac(folder: Path, rate: int = RATE, ffmpeg: str | None = None) -> dict:
    return recorder.start(folder, rate, "aac", ffmpeg or str(folder / "dummy-ffmpeg"))


def notes(status: dict) -> list[tuple[str, str]]:
    return [(n["text"], n["level"]) for n in status["notes"]]


def side(path: Path) -> dict:
    return json.loads(path.with_name(path.stem + ".json").read_text())


def offset_frames(first: Path, later: Path, rate: int = RATE) -> int:
    a = datetime.fromisoformat(side(first)["started_at"])
    b = datetime.fromisoformat(side(later)["started_at"])
    return round((b - a).total_seconds() * rate)


def read_wav(path: Path) -> np.ndarray:
    with wave.open(str(path), "rb") as w:
        raw = w.readframes(w.getnframes())
    b = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3)
    ints = (b[:, 0].astype(np.int32) | (b[:, 1].astype(np.int32) << 8) | (b[:, 2].astype(np.int32) << 16))
    return np.where(ints >= 1 << 23, ints - (1 << 24), ints) / 8388607.0


def until(condition, seconds: float = 5.0) -> bool:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if condition():
            return True
        time.sleep(0.02)
    return condition()


# --- fake encoders ---------------------------------------------------------------------------------------------------


def test_chunks_go_to_the_encoder_without_waiting_and_the_file_holds_them(tmp_path, monkeypatch):
    fakes(monkeypatch, COPY)
    started = start_aac(tmp_path)
    assert started["format"] == "aac" and started["file"].endswith(".m4a")
    sent = []
    for seq in range(20):
        data = tone(CHUNK, seq * CHUNK)
        if seq == 3:
            data[:4] = [1.5, -2.0, np.nan, 0.5]
        mark = time.monotonic()
        status = recorder.append(started["id"], seq, data.tobytes())
        assert time.monotonic() - mark < 0.5
        sent.append(np.clip(np.nan_to_num(data), -1, 1).astype("<f4"))
    done = recorder.stop(started["id"])
    path = tmp_path / started["file"]
    assert path.read_bytes() == np.concatenate(sent).tobytes()
    assert (done["format"], done["files"], status["clipped"], done["clipped"]) == ("aac", [path.name], 2, 2)
    assert path.with_suffix(".json").is_file() and list(tmp_path.glob("*.m4a")) == [path]
    assert not list(tmp_path.glob("*.wav"))


def test_a_stalled_encoder_hands_over_at_once_through_the_route(client, tmp_path, monkeypatch):
    import app.config as cfg

    monkeypatch.setenv("CRATEMIND_FFMPEG_PATH", str(tmp_path / "dummy-ffmpeg"))
    cfg.get_settings.cache_clear()
    monkeypatch.setattr(recorder, "ENCODER_STALL_S", 0.3)
    fakes(monkeypatch, STALL, COPY)
    started = client.post("/api/recordings/start", json={"sample_rate": RATE, "format": "aac"}).json()
    stalled = recorder._session.part
    assert until(lambda: stalled.path.stat().st_size, 30)  # it runs and has written: from here on it only stalls
    sent, seq, status = [], 0, started
    deadline = time.monotonic() + 30
    while status["format"] == "aac" and len(status["files"]) == 1 and time.monotonic() < deadline:
        data = tone(CHUNK, seq * CHUNK)
        mark = time.monotonic()
        answer = client.post(f"/api/recordings/{started['id']}/chunk?seq={seq}", content=data.tobytes())
        assert answer.status_code == 200 and time.monotonic() - mark < 30  # who waits for this encoder waits for 60 s
        status, seq = answer.json(), seq + 1
        sent.append(data)
        if seq == 1:  # the pipe has room for one chunk: once it is in, the next one is the one that gets stuck
            assert until(lambda: stalled.tail, 30)
        time.sleep(0.1)
    assert len(status["files"]) == 2 and until(lambda: stalled.process.poll() is not None, 30)
    # The second encoder does not stall: however slowly this computer starts it, it is waited for.
    monkeypatch.setattr(recorder, "ENCODER_STALL_S", 30)
    monkeypatch.setattr(recorder, "ENCODER_CLOSE_S", 30)
    for more in range(3):
        data = tone(CHUNK, (seq + more) * CHUNK)
        assert client.post(f"/api/recordings/{started['id']}/chunk?seq={seq + more}", content=data.tobytes()).status_code == 200
        sent.append(data)
    done = client.post(f"/api/recordings/{started['id']}/stop").json()
    first, second = (tmp_path / "out" / name for name in done["files"])
    assert first.read_bytes() == b"FAKE"  # kept: it is not empty
    assert offset_frames(first, second) == 0
    assert second.read_bytes() == np.concatenate(sent).tobytes()
    assert 0 < side(second)["overlap_s"] <= recorder.OVERLAP_S and side(second)["follows"] == first.name
    assert len(notes(done)) == 1
    assert notes(done)[0][0].startswith(recorder.NOTE_AAC_AGAIN.format(name=second.name)) and notes(done)[0][1] == "warning"


def test_two_deaths_end_in_a_wav_and_lose_nothing(tmp_path, monkeypatch):
    block = CHUNK * 8
    n = 2 * block + 1000
    fakes(monkeypatch, DIE(n), DIE(n))
    started = start_aac(tmp_path)
    sent, status, seq = [], started, 0
    deadline = time.monotonic() + 10
    while status["format"] == "aac" and time.monotonic() < deadline:
        data = tone(CHUNK, seq * CHUNK)
        status = recorder.append(started["id"], seq, data.tobytes())
        sent.append(data)
        seq += 1
        time.sleep(0.05)
    for more in range(3):
        data = tone(CHUNK, seq * CHUNK)
        recorder.append(started["id"], seq, data.tobytes())
        sent.append(data)
        seq += 1
    done = recorder.stop(started["id"])
    paths = [tmp_path / name for name in done["files"]]
    assert [p.suffix for p in paths] == [".m4a", ".m4a", ".wav"]
    second_start = offset_frames(paths[0], paths[1])
    third_start = offset_frames(paths[0], paths[2])
    assert third_start <= second_start + n // 8  # no later than the last sample a dead fake consumed
    everything = np.concatenate(sent)
    assert np.allclose(read_wav(paths[2]), everything[third_start * 2:], atol=1e-6)
    assert all(side(p).get("overlap_s", 0) <= recorder.OVERLAP_S for p in paths)
    assert [level for _, level in notes(done)] == ["warning", "warning"]
    assert notes(done)[0][0].startswith(recorder.NOTE_AAC_AGAIN.format(name=paths[1].name))
    assert notes(done)[1][0].startswith(recorder.NOTE_AAC_TO_WAV.format(name=paths[2].name))


def _empty_then_copy(tmp_path, monkeypatch):
    fakes(monkeypatch, EXIT0_EMPTY, COPY)
    started = start_aac(tmp_path)
    dead = tmp_path / started["file"]
    recorder._session.part.process.wait(5)
    sent = [tone(CHUNK, seq * CHUNK) for seq in range(5)]
    answers = [recorder.append(started["id"], seq, data.tobytes()) for seq, data in enumerate(sent)]
    return started, dead, sent, answers


def test_an_empty_dead_part_goes_with_its_start_file(tmp_path, monkeypatch):
    started, dead, sent, answers = _empty_then_copy(tmp_path, monkeypatch)
    done = recorder.stop(started["id"])
    # The empty file and its start file went, so the next part may take the same free name again.
    assert len(list(tmp_path.glob("*.m4a"))) == 1 and len(list(tmp_path.glob("*.json"))) == 1
    assert len(done["files"]) == 1 and done["file"] == done["files"][0]
    assert [level for _, level in notes(done)] == ["warning"]
    only = tmp_path / done["files"][0]
    assert "follows" not in side(only)
    assert only.read_bytes() == np.concatenate(sent).tobytes()


def test_an_empty_dead_part_that_cannot_be_deleted_stays_named(tmp_path, monkeypatch):
    import os

    real = os.unlink
    names = []

    def refuse(path, *args, **kwargs):
        if Path(path).name.startswith("CrateMind-recording-") and Path(path) == Path(names[0]):
            raise PermissionError(13, "in use")
        return real(path, *args, **kwargs)

    fakes(monkeypatch, EXIT0_EMPTY, COPY)
    started = start_aac(tmp_path)
    names.append(str(tmp_path / started["file"]))
    recorder._session.part.process.wait(5)
    monkeypatch.setattr(os, "unlink", refuse)
    sent = [tone(CHUNK, seq * CHUNK) for seq in range(5)]
    for seq, data in enumerate(sent):
        assert recorder.append(started["id"], seq, data.tobytes())["seconds"] == pytest.approx((seq + 1) * 0.1)
    done = recorder.stop(started["id"])
    dead = Path(names[0])
    assert dead.exists() and dead.stat().st_size == 0 and done["files"][0] == dead.name and len(done["files"]) == 2
    assert (tmp_path / done["files"][1]).read_bytes() == np.concatenate(sent).tobytes()


def test_an_encoder_that_will_not_finish_hands_its_tail_to_a_wav(tmp_path, monkeypatch):
    monkeypatch.setattr(recorder, "ENCODER_CLOSE_S", 0.5)
    fakes(monkeypatch, LINGER)
    started = start_aac(tmp_path)
    part = recorder._session.part
    sent = [tone(CHUNK, seq * CHUNK) for seq in range(10)]
    for seq, data in enumerate(sent):
        recorder.append(started["id"], seq, data.tobytes())
    result = {}
    stopper = threading.Thread(target=lambda: result.update(recorder.stop(started["id"])))
    mark = time.monotonic()
    stopper.start()
    assert until(recorder.finishing, 1.0)
    stopper.join(5)
    assert time.monotonic() - mark < 2.0 and not recorder.finishing()
    assert part.process.poll() is not None
    wav = tmp_path / result["files"][-1]
    assert wav.suffix == ".wav" and result["format"] == "wav"
    tail = read_wav(wav)
    assert np.allclose(tail, np.concatenate(sent)[-len(tail):], atol=1e-6) and len(tail) == 20 * CHUNK
    assert notes(result)[0][0].startswith(recorder.NOTE_END_TO_WAV.format(old=started["file"], name=wav.name))


def test_shutdown_and_a_new_start_finish_an_open_aac_part(tmp_path, monkeypatch):
    fakes(monkeypatch, COPY, COPY, COPY)
    first = start_aac(tmp_path)
    part = recorder._session.part
    recorder.append(first["id"], 0, tone(CHUNK).tobytes())
    recorder.shutdown()
    assert part.process.poll() is not None and not recorder.active()
    assert (tmp_path / first["file"]).read_bytes() == tone(CHUNK).tobytes()
    monkeypatch.setattr(recorder, "_now", lambda: datetime(2026, 12, 10, 4, 1))
    second = start_aac(tmp_path)
    part = recorder._session.part
    recorder.append(second["id"], 0, tone(CHUNK, 7).tobytes())
    third = start_aac(tmp_path)
    assert part.process.poll() is not None and third["file"] != second["file"]
    assert (tmp_path / second["file"]).read_bytes() == tone(CHUNK, 7).tobytes()


def test_the_app_closing_finishes_an_open_aac_recording(tmp_path, monkeypatch):
    import app.config as cfg
    import app.db as dbmod

    for key, value in (("CRATEMIND_DB_PATH", tmp_path / "test.sqlite"), ("CRATEMIND_BACKUP_DIR", tmp_path / "bk"),
                       ("CRATEMIND_OUTPUT_DIR", tmp_path / "out"), ("CRATEMIND_LIBRARY_ROOTS", tmp_path / "lib"),
                       ("CRATEMIND_FFMPEG_PATH", tmp_path / "dummy-ffmpeg")):
        monkeypatch.setenv(key, str(value))
    cfg.get_settings.cache_clear()
    dbmod._engine = None
    dbmod._settings = cfg.get_settings()
    engine = dbmod.get_engine()
    fakes(monkeypatch, COPY)
    from fastapi.testclient import TestClient
    from app.main import app

    try:
        with TestClient(app) as client:
            started = client.post("/api/recordings/start", json={"sample_rate": RATE, "format": "aac"}).json()
            part = recorder._session.part
            assert client.post(f"/api/recordings/{started['id']}/chunk?seq=0", content=tone(CHUNK).tobytes()).status_code == 200
        assert not recorder.active() and part.process.poll() is not None
        assert (tmp_path / "out" / started["file"]).read_bytes() == tone(CHUNK).tobytes()
    finally:
        engine.dispose()
        dbmod._engine = None


def test_a_file_being_closed_counts_as_work_and_refuses_a_review(client, tmp_path, monkeypatch):
    from app.desktop_runtime import native_actions

    folder = tmp_path / "out"
    folder.mkdir(exist_ok=True)
    name = "CrateMind-recording-2026-12-08_21-33.m4a"
    (folder / name).write_bytes(b"x")
    assert native_actions._work_running() is False
    monkeypatch.setattr(recorder, "_finishing", 1)
    assert native_actions._work_running() is True
    with pytest.raises(recorder.RecordingError) as error:
        recording_review.start(folder, name, "ffmpeg", None)
    assert error.value.detail == recording_review.FINISHING


def test_a_full_disk_ends_an_aac_recording_with_every_accepted_chunk(tmp_path, monkeypatch):
    fakes(monkeypatch, COPY)
    started = start_aac(tmp_path)
    part = recorder._session.part
    sent = [tone(CHUNK, seq * CHUNK) for seq in range(3)]
    for seq, data in enumerate(sent):
        recorder.append(started["id"], seq, data.tobytes())
    monkeypatch.setattr(recorder, "_free_bytes", lambda _folder: recorder.MIN_FREE_WHILE_RECORDING - 1)
    with pytest.raises(recorder.RecordingError) as error:
        recorder.append(started["id"], 3, tone(CHUNK, 3 * CHUNK).tobytes())
    assert (error.value.status, error.value.detail) == (409, recorder.DISK_FULL)
    assert part.process.poll() is not None and not recorder.active()
    assert (tmp_path / started["file"]).read_bytes() == np.concatenate(sent).tobytes()


# --- the real ffmpeg -------------------------------------------------------------------------------------------------


def _boxes(path: Path) -> list[str]:
    out, data, at = [], path.read_bytes(), 0
    while at + 8 <= len(data):
        size, kind = struct.unpack(">I4s", data[at:at + 8])
        if size == 1:
            size = struct.unpack(">Q", data[at + 8:at + 16])[0]
        elif size == 0:
            size = len(data) - at
        out.append(kind.decode("latin-1"))
        at += size
    return out


def _probe(path: Path, entry: str = "format=duration") -> str:
    return subprocess.run([FFPROBE, "-v", "error", "-show_entries", entry, "-of", "csv=p=0", str(path)],
                          capture_output=True, text=True, timeout=30).stdout.strip()


def _seconds(path: Path) -> float:
    try:
        return float(_probe(path).split(",")[0])
    except ValueError:
        return 0.0


def _decoded_seconds(path: Path) -> float:
    pcm = subprocess.run([FFMPEG, "-v", "error", "-i", str(path), "-f", "f32le", "-ac", "2", "-ar", "48000", "-"],
                         capture_output=True, timeout=60).stdout
    return len(pcm) / 8 / 48000


def _flags(monkeypatch, hybrid: bool) -> None:
    if hybrid:
        if not recorder._hybrid(FFMPEG):
            pytest.skip("UNKNOWN: this ffmpeg has no hybrid_fragmented")
    else:
        monkeypatch.setattr(recorder, "_hybrid", lambda ffmpeg: False)


@needs_ffmpeg
@needs_ffprobe
@pytest.mark.parametrize("hybrid", [True, False])
@pytest.mark.parametrize("rate", [48000, 44100, 96000])
def test_real_ffmpeg_writes_a_playable_file_while_recording(tmp_path, monkeypatch, hybrid, rate):
    _flags(monkeypatch, hybrid)
    started = start_aac(tmp_path, rate, FFMPEG)
    assert started["format"] == "aac"
    for seq in range(4):
        recorder.append(started["id"], seq, tone(rate, seq * rate, rate).tobytes())
    path = tmp_path / started["file"]
    assert until(lambda: _seconds(path) >= 1.0, 5.0)  # playable while it is written
    done = recorder.stop(started["id"])
    assert done["files"] == [path.name] and done["notes"] == []
    assert _seconds(path) == pytest.approx(4.0, abs=0.1)
    assert int(_probe(path, "stream=sample_rate")) == (rate if rate in recorder.AAC_RATES else 48000)
    assert not list(tmp_path.glob("*.wav"))
    boxes = _boxes(path)
    if hybrid:
        assert "moof" not in boxes and "moov" in boxes
    else:
        assert boxes[-1] == "mfra"


def _killed_mid_set(tmp_path, monkeypatch, hybrid):
    _flags(monkeypatch, hybrid)
    started = start_aac(tmp_path, RATE, FFMPEG)
    for seq in range(6):
        recorder.append(started["id"], seq, tone(RATE, seq * RATE).tobytes())
    first = tmp_path / started["file"]
    assert until(lambda: _seconds(first) >= 3.0, 10.0)
    recorder._session.part.process.kill()
    recorder._session.part.process.wait(5)
    for seq in range(6, 9):
        recorder.append(started["id"], seq, tone(RATE, seq * RATE).tobytes())
    return started, first


@needs_ffmpeg
@needs_ffprobe
@pytest.mark.parametrize("hybrid", [True, False])
def test_a_killed_encoder_leaves_a_playable_file_and_the_set_goes_on(tmp_path, monkeypatch, hybrid):
    started, first = _killed_mid_set(tmp_path, monkeypatch, hybrid)
    done = recorder.stop(started["id"])
    paths = [tmp_path / name for name in done["files"]]
    assert [p.suffix for p in paths] == [".m4a", ".m4a"] and paths[0] == first
    assert side(paths[1])["follows"] == first.name
    one, two = _decoded_seconds(paths[0]), _decoded_seconds(paths[1])
    assert one >= 3.0 and one + two >= 9.0
    if not hybrid:
        copy = tmp_path / "copy.mp4"
        made = subprocess.run([FFMPEG, "-v", "error", "-i", str(first), "-c:a", "copy", str(copy)], capture_output=True)
        assert made.returncode == 0 and _seconds(copy) >= 3.0


@needs_ffmpeg
@needs_ffprobe
def test_the_youtube_package_and_the_review_read_recorder_made_files(tmp_path, monkeypatch):
    started, first = _killed_mid_set(tmp_path, monkeypatch, True if recorder._hybrid(FFMPEG) else False)
    live = recorder.live_path()
    assert live is not None and live != first
    for listing in (set_video.list_recordings(tmp_path, FFPROBE), recording_review.list_recordings(tmp_path, FFPROBE)):
        assert [row["file"] for row in listing] == [first.name]
    done = recorder.stop(started["id"])
    second = tmp_path / done["files"][1]
    rows = set_video.list_recordings(tmp_path, FFPROBE)
    assert sorted(row["file"] for row in rows) == sorted([first.name, second.name])
    for row in rows:
        path = tmp_path / row["file"]
        assert (row["audio"], row["approximate"]) == ("aac", False)
        assert datetime.fromisoformat(row["started_at"]) == datetime.fromisoformat(side(path)["started_at"])
    assert sorted(row["file"] for row in recording_review.list_recordings(tmp_path, FFPROBE)) == sorted([first.name, second.name])
    assert all(row["start_known"] == "exact" for row in recording_review.list_recordings(tmp_path, FFPROBE))
    started_at, approximate = set_video.recording_start(second, None)
    assert started_at == datetime.fromisoformat(side(second)["started_at"]) and approximate is False
    measured = recording_review.measure(first, FFMPEG, FFPROBE)
    assert measured["seconds"] == pytest.approx(_seconds(first), abs=0.1)
    still = tmp_path / "still.png"
    subprocess.run([FFMPEG, "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=64x36", "-frames:v", "1", str(still)],
                   check=True)
    command = set_video.mux_command(FFMPEG, tmp_path / "timeline.txt", first, tmp_path / "video.mp4", True)
    assert "-c:a" in command and command[command.index("-c:a") + 1] == "copy"
    video = tmp_path / "video.mp4"
    made = subprocess.run([FFMPEG, "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=64x36:r=2", "-i", str(first),
                           "-map", "0:v", "-map", "1:a", "-c:v", "mpeg4", "-c:a", "copy", "-shortest", str(video)],
                          capture_output=True)
    assert made.returncode == 0, made.stderr

    def md5(path: Path) -> str:
        return subprocess.run([FFMPEG, "-v", "error", "-i", str(path), "-map", "0:a", "-c", "copy", "-f", "md5", "-"],
                              capture_output=True, text=True).stdout.strip()

    assert md5(video) == md5(first) and md5(first).startswith("MD5=")


def test_wav_parts_are_read_by_both_consumers(tmp_path, monkeypatch):
    monkeypatch.setattr(recorder, "MAX_DATA_BYTES", RATE * 6)  # one second a part
    started = recorder.start(tmp_path, RATE)
    for seq in range(3):
        recorder.append(started["id"], seq, tone(RATE, seq * RATE).tobytes())
    done = recorder.stop(started["id"])
    assert len(done["files"]) == 3
    for name in done["files"]:
        path = tmp_path / name
        assert set_video._wav_seconds(path) == pytest.approx(1.0)
        assert recording_review.recording_seconds(path, None) == pytest.approx(1.0)
    starts = [set_video.recording_start(tmp_path / name, 1.0)[0] for name in done["files"]]
    assert [round((s - starts[0]).total_seconds(), 3) for s in starts] == [0.0, 1.0, 2.0]


# --- review fixes ------------------------------------------------------------------------------------------------------

EXIT_UNWRITTEN = _PY + ["import time, sys; time.sleep(0.3); sys.exit(1)"]


@pytest.mark.parametrize("refuse", ["create", "write"])
def test_a_tail_the_disk_refuses_ends_the_stop_with_an_error(tmp_path, monkeypatch, refuse):
    """Review finding 1: a stop whose WAV tail cannot be written never reports a success."""
    monkeypatch.setattr(recorder, "ENCODER_CLOSE_S", 0.5)
    fakes(monkeypatch, STALL)
    started = start_aac(tmp_path)
    for seq in range(5):
        recorder.append(started["id"], seq, tone(CHUNK, seq * CHUNK).tobytes())
    if refuse == "create":
        real = recorder._create

        def no_wav(folder, ext):
            if ext == ".wav":
                raise OSError(28, "No space left on device")
            return real(folder, ext)

        monkeypatch.setattr(recorder, "_create", no_wav)
    else:
        def full(self, pcm):
            raise OSError(28, "No space left on device")

        monkeypatch.setattr(recorder._WavPart, "write", full)
    with pytest.raises(recorder.RecordingError) as error:
        recorder.stop(started["id"])
    assert (error.value.status, error.value.detail) == (409, recorder.TAIL_LOST)
    assert not recorder.active() and not recorder.finishing()


def test_shutdown_and_a_new_start_hand_a_stalled_encoders_queue_to_a_wav(tmp_path, monkeypatch):
    """Review finding 2: a start over an open session and the app closing lose nothing a stalled encoder held."""
    monkeypatch.setattr(recorder, "SHUTDOWN_CLOSE_S", 0.5)
    fakes(monkeypatch, STALL, STALL)
    first = start_aac(tmp_path)
    sent = [tone(CHUNK, seq * CHUNK) for seq in range(10)]
    for seq, data in enumerate(sent):
        recorder.append(first["id"], seq, data.tobytes())
    second = start_aac(tmp_path)
    tails = list(tmp_path.glob("*.wav"))
    assert len(tails) == 1 and np.allclose(read_wav(tails[0]), np.concatenate(sent), atol=1e-6)
    more = [tone(CHUNK, 7 + seq * CHUNK) for seq in range(4)]
    for seq, data in enumerate(more):
        recorder.append(second["id"], seq, data.tobytes())
    recorder.shutdown()
    tail = [p for p in tmp_path.glob("*.wav") if p != tails[0]]
    assert len(tail) == 1 and np.allclose(read_wav(tail[0]), np.concatenate(more), atol=1e-6)


def test_a_wav_part_that_cannot_follow_ends_with_a_disk_error(tmp_path, monkeypatch):
    """Review finding 7: a failed WAV rollover is the disk-error ending, never an unhandled error."""
    monkeypatch.setattr(recorder, "MAX_DATA_BYTES", RATE * 6)
    real = recorder._create
    calls = []

    def second_fails(folder, ext):
        calls.append(ext)
        if len(calls) == 2:
            raise OSError(5, "EIO")
        return real(folder, ext)

    monkeypatch.setattr(recorder, "_create", second_fails)
    started = recorder.start(tmp_path, RATE, "wav")
    recorder.append(started["id"], 0, tone(RATE).tobytes())
    with pytest.raises(recorder.RecordingError) as error:
        recorder.append(started["id"], 1, tone(RATE, RATE).tobytes())
    assert (error.value.status, error.value.detail) == (409, recorder.DISK_ERROR)
    assert not recorder.active()
    assert len(read_wav(tmp_path / started["file"])) == 2 * RATE


def test_an_encoder_that_wrote_nothing_before_a_stop_leaves_only_the_wav(tmp_path, monkeypatch):
    """Review finding 9: the stop's buttons never point at an empty file."""
    fakes(monkeypatch, EXIT_UNWRITTEN)
    started = start_aac(tmp_path)
    data = tone(CHUNK)
    recorder.append(started["id"], 0, data.tobytes())
    assert until(lambda: recorder._session.part.process.poll() is not None)
    done = recorder.stop(started["id"])
    assert len(done["files"]) == 1 and done["files"][0].endswith(".wav") and done["file"] == done["files"][0]
    assert not list(tmp_path.glob("*.m4a")) and len(list(tmp_path.glob("*.json"))) == 1
    assert np.allclose(read_wav(tmp_path / done["file"]), data, atol=1e-6)
    assert notes(done) == [(recorder.NOTE_NO_ENCODER, "warning")]
    assert "overlap_s" not in side(tmp_path / done["file"])


def _replace_an_unwritten_encoder(tmp_path, monkeypatch) -> tuple[dict, Path]:
    fakes(monkeypatch, EXIT_UNWRITTEN, COPY)
    started = start_aac(tmp_path)
    recorder.append(started["id"], 0, tone(CHUNK).tobytes())
    first = recorder._session.part
    assert until(lambda: first.process.poll() is not None)
    recorder.append(started["id"], 1, tone(CHUNK, CHUNK).tobytes())
    assert recorder._session.part is not first
    return started, first.path


def test_an_unwritten_encoder_replaced_mid_recording_claims_no_overlap(tmp_path, monkeypatch):
    """Review pass 2, P2-1: the dropped empty file was the only one, so nothing is heard in two files."""
    started, _ = _replace_an_unwritten_encoder(tmp_path, monkeypatch)
    done = recorder.stop(started["id"])
    assert len(done["files"]) == 1 and done["files"][0].endswith(".m4a")
    assert "overlap_s" not in side(tmp_path / done["files"][0])
    assert notes(done) == [(recorder.NOTE_AAC_AGAIN.format(name=done["files"][0]), "warning")]


def test_an_empty_file_windows_will_not_delete_keeps_its_start_file(tmp_path, monkeypatch):
    """Review pass 2, P2-2: the start file goes only once the empty audio file is gone."""
    real = os.unlink

    def held(path, *args, **kwargs):
        if str(path).endswith(".m4a"):
            raise PermissionError(13, "held")
        return real(path, *args, **kwargs)

    monkeypatch.setattr(os, "unlink", held)
    started, first = _replace_an_unwritten_encoder(tmp_path, monkeypatch)
    monkeypatch.setattr(os, "unlink", real)
    done = recorder.stop(started["id"])
    assert done["files"][0] == first.name and side(first)["started_at"]
    assert side(tmp_path / done["files"][1])["follows"] == first.name
