"""«Πακέτο για YouTube»: chapters from the plays heard inside a recording, and an MP4 of the recording that copies an AAC
recording's audio packet for packet, written only as a new file in the export folder."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from sqlmodel import Session

from app.models import PlayEvent, Track
from app.services import recorder, set_video
from app.services.set_video import Chapter, chapter_text, chapters, stamp

TWINS = json.loads((Path(__file__).parent / "fixtures/twins/set_video_chapters.json").read_text(encoding="utf-8"))
FFMPEG = shutil.which("ffmpeg")
FFPROBE = shutil.which("ffprobe")
needs_ffmpeg = pytest.mark.skipif(not (FFMPEG and FFPROBE), reason="UNKNOWN: no ffmpeg/ffprobe on PATH, the render is not measured")


@pytest.fixture(autouse=True)
def _room_on_the_disk(monkeypatch):
    """The free-room checks see 10 GB: this machine's own disk decides nothing here (one test sets its own)."""
    monkeypatch.setattr(recorder, "_free_bytes", lambda _folder: 10 * 1024**3)


@pytest.fixture(autouse=True)
def _no_job_left():
    yield
    set_video.stop()
    set_video._job = None
    if recorder._session is not None:
        recorder._finish(recorder._session)
        recorder._session = None


# --- chapters (pure) -------------------------------------------------------------------------------------------------


def test_stamps_are_m_ss_under_an_hour_and_h_mm_ss_from_an_hour():
    assert [stamp(s) for s in (0, 9.9, 61, 3599, 3600, 4530.7, -3)] == ["0:00", "0:09", "1:01", "59:59", "1:00:00", "1:15:30", "0:00"]


def test_chapters_sort_clamp_merge_and_start_at_zero():
    plays = [
        (300.0, 600.0, 2, "B - Two"),
        (-40.0, 310.0, 1, "A - One"),  # started before REC: clamped, then the first chapter is at 0:00
        (590.0, 900.0, 2, "B - Two"),  # the same track again right after itself: one chapter
        (900.0, 1300.0, 3, "C - Three"),
        (-900.0, -10.0, 9, "Gone"),  # ended before the recording: not heard in it
        (5000.0, None, 8, "Later"),  # after the recording's end
    ]
    out = chapters(plays, 1800.0)
    assert [(c.seconds, c.label) for c in out] == [(0.0, "A - One"), (300.0, "B - Two"), (900.0, "C - Three")]
    assert chapter_text(out) == "0:00 A - One\n5:00 B - Two\n15:00 C - Three"


def test_a_chapter_shorter_than_ten_seconds_gives_way_to_the_next():
    plays = [(0.0, 5.0, 1, "A"), (4.0, 200.0, 2, "B"), (200.0, 400.0, 3, "C"), (205.0, 600.0, 4, "D"), (600.0, None, 5, "E")]
    out = chapters(plays, 1000.0)
    assert [(c.seconds, c.label) for c in out] == [(0.0, "B"), (205.0, "D"), (600.0, "E")]
    # A last chapter under 10 s before the end is dropped; X, Y, X with Y too short is one X.
    assert [c.label for c in chapters([(0, None, 1, "X"), (100, None, 2, "Y"), (104, None, 1, "X")], 400)] == ["X"]
    assert [c.label for c in chapters([(0, None, 1, "X"), (395, None, 2, "Y")], 400)] == ["X"]
    assert chapters([], 400) == []


def test_the_shared_vectors_with_the_page():
    """The page (frontend/tests/setVideo.test.tsx) reads the same file: it must accept every stamp written here and
    find no problem in a text that is ready for YouTube."""
    assert [stamp(seconds) for seconds, _text in TWINS["stamps"]] == [text for _seconds, text in TWINS["stamps"]]
    for vector in TWINS["chapters"]:
        out = chapters([tuple(play) for play in vector["plays"]], vector["length"])
        assert chapter_text(out) == vector["text"], vector["about"]
        assert (len(out) >= set_video.MIN_CHAPTERS) == vector["youtube_ready"], vector["about"]


def test_chapter_text_reads_hours_from_an_hour_up():
    text = chapter_text([Chapter(0, 1, "A - One"), Chapter(1830, 2, "B - Two"), Chapter(3725, 3, "C - Three")])
    assert text.splitlines() == ["0:00 A - One", "30:30 B - Two", "1:02:05 C - Three"]


# --- the tracklist from the history --------------------------------------------------------------------------------


def _track(title: str, artist: str | None) -> int:
    from app.db import get_engine

    with Session(get_engine(), expire_on_commit=False) as session:
        track = Track(absolute_path=f"/x/{title}.wav", file_name=f"{title}.wav", title=title, artist=artist)
        session.add(track)
        session.commit()
        return track.id


def _play(client, track_id, start: datetime, seconds: float, deck="A"):
    r = client.post("/api/history/plays", json={
        "track_id": track_id, "deck": deck, "started_at": start.isoformat(),
        "ended_at": (start + timedelta(seconds=seconds)).isoformat(), "played_seconds": seconds})
    assert r.status_code == 200, r.text


def _fake_wav(folder: Path, name: str, seconds: float, started: datetime | None) -> Path:
    """A WAV whose header claims `seconds` (the data itself is not needed for its length)."""
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / name
    path.write_bytes(recorder.wav_header(48000, int(seconds * 48000) * 6) + b"\x00" * 600)
    if started is not None:
        set_video.write_sidecar(path, started, 48000)
    return path


def test_tracklist_from_the_plays_heard_inside_the_recording(client, tmp_path):
    rec_start = datetime.now(UTC).replace(microsecond=0) - timedelta(hours=3)
    _fake_wav(tmp_path / "out", "CrateMind-recording-2026-12-01_21-00.wav", 2 * 3600, rec_start)
    one, two, three, four = _track("One", "A"), _track("Two", None), _track("Three", "C"), _track("Four", "D")
    _play(client, four, rec_start - timedelta(minutes=30), 600)  # over before REC
    _play(client, one, rec_start - timedelta(seconds=20), 400)
    _play(client, two, rec_start + timedelta(minutes=6), 500, deck="B")
    _play(client, two, rec_start + timedelta(minutes=14), 100, deck="B")  # loaded again: merged
    _play(client, three, rec_start + timedelta(minutes=65, seconds=3), 900)
    r = client.get("/api/recordings/files/CrateMind-recording-2026-12-01_21-00.wav/tracklist")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["approximate"] is False and body["youtube_ready"] is True and body["notes"] == []
    assert body["text"] == "0:00 A - One\n6:00 Two\n1:05:03 C - Three"
    assert [c["track_id"] for c in body["chapters"]] == [one, two, three]


def test_a_play_without_a_deck_is_not_a_chapter(client, tmp_path):
    """A play logged by hand or with a set has no deck and no end; it never names a chapter (it was not heard here)."""
    from app.db import get_engine

    rec_start = datetime.now(UTC).replace(microsecond=0) - timedelta(hours=2)
    _fake_wav(tmp_path / "out", "CrateMind-recording-2026-12-01_20-00.wav", 1800, rec_start)
    logged, one, two = _track("Logged", "L"), _track("One", "A"), _track("Two", "B")
    with Session(get_engine()) as session:
        session.add(PlayEvent(track_id=logged, played_at=rec_start - timedelta(hours=5)))
        session.add(PlayEvent(track_id=logged, played_at=rec_start + timedelta(minutes=3)))
        session.commit()
    _play(client, one, rec_start + timedelta(seconds=30), 400)
    _play(client, two, rec_start + timedelta(minutes=10), 400, deck="B")
    body = client.get("/api/recordings/files/CrateMind-recording-2026-12-01_20-00.wav/tracklist").json()
    assert body["text"] == "0:00 A - One\n10:00 B - Two"


def test_a_label_is_one_line():
    track = Track(id=5, absolute_path="/x/a.wav", file_name="a.wav")
    assert set_video._label("Art\r\nist", "Ti\ttle\n(Edit)", track) == "Art ist - Ti tle (Edit)"
    assert set_video._label(None, "  ", track) == "a"


def test_the_shown_names_follow_clean_names(client, tmp_path, monkeypatch):
    rec_start = datetime.now(UTC).replace(microsecond=0) - timedelta(hours=1)
    _fake_wav(tmp_path / "out", "CrateMind-recording-2026-12-01_22-00.wav", 600, rec_start)
    tid = _track("Raw (Original Mix)", "raw artist")
    _play(client, tid, rec_start + timedelta(seconds=5), 300)
    url = "/api/recordings/files/CrateMind-recording-2026-12-01_22-00.wav/tracklist"
    # As the lists show it (the history's own projection): the tidy title, with «Καθαρά ονόματα» off.
    assert client.get(url).json()["text"] == "0:00 raw artist - Raw"
    assert client.get("/api/history").json()["plays"][0]["track"]["title"] == "Raw"
    from app.services import canonical_library

    monkeypatch.setattr(canonical_library, "overlay",
                        lambda rows, session: [{**row, "artist": "Shown Artist", "title": "Shown Title"} for row in rows])
    body = client.get(url).json()
    assert body["text"] == "0:00 Shown Artist - Shown Title"
    assert body["youtube_ready"] is False and any("τρία" in note for note in body["notes"])


def test_a_recording_without_its_start_file_is_approximate(client, tmp_path):
    _fake_wav(tmp_path / "out", "CrateMind-recording-2026-12-01_23-00.wav", 600, None)
    body = client.get("/api/recordings/files/CrateMind-recording-2026-12-01_23-00.wav/tracklist").json()
    assert body["approximate"] is True and body["chapters"] == []
    assert any("κατά προσέγγιση" in note for note in body["notes"])


def test_an_odd_name_or_a_vanished_file_never_fails_the_list(client, tmp_path, monkeypatch):
    folder = tmp_path / "out"
    _fake_wav(folder, "CrateMind-recording-2026-12-01_21-00.wav", 60, None)
    _fake_wav(folder, "CrateMind-recording-2026-02-31_25-99.wav", 60, None)  # no such day: no start, still listed
    (folder / "CrateMind-recording-٢٠٢٦-12-01_21-00.wav").write_bytes(b"")  # not ASCII digits: not a recording
    rows = client.get("/api/recordings/files").json()
    assert [(row["file"], row["started_at"] is None) for row in rows] == [
        ("CrateMind-recording-2026-12-01_21-00.wav", False), ("CrateMind-recording-2026-02-31_25-99.wav", True)]
    real_stat = Path.stat

    def vanishing(self, *args, **kwargs):  # the WAV went (became AAC) between the listing and its size
        if self.name == "CrateMind-recording-2026-12-01_21-00.wav" and not args and not kwargs:
            raise FileNotFoundError(self)
        return real_stat(self, *args, **kwargs)

    monkeypatch.setattr(Path, "stat", vanishing)
    monkeypatch.setattr(Path, "is_file", lambda self: self.exists())
    rows = client.get("/api/recordings/files").json()
    assert [row["file"] for row in rows] == ["CrateMind-recording-2026-02-31_25-99.wav"]


def test_takes_of_one_minute_list_newest_first():
    names = ["CrateMind-recording-2026-12-01_21-00.wav", "CrateMind-recording-2026-12-01_21-00-2.m4a",
             "CrateMind-recording-2026-12-01_21-00-10.wav", "CrateMind-recording-2026-12-01_21-00-9.wav",
             "CrateMind-recording-2026-12-01_21-01.wav"]
    assert sorted(names, key=set_video._name_order, reverse=True) == [
        "CrateMind-recording-2026-12-01_21-01.wav", "CrateMind-recording-2026-12-01_21-00-10.wav",
        "CrateMind-recording-2026-12-01_21-00-9.wav", "CrateMind-recording-2026-12-01_21-00-2.m4a",
        "CrateMind-recording-2026-12-01_21-00.wav"]


def _local_zone(monkeypatch, zone: str):
    monkeypatch.setenv("TZ", zone)
    time.tzset()


@pytest.fixture
def athens(monkeypatch):
    _local_zone(monkeypatch, "Europe/Athens")
    yield
    monkeypatch.undo()
    time.tzset()


def test_a_wav_without_its_start_file_takes_its_last_write_less_its_length(tmp_path, athens):
    folder = tmp_path / "out"
    # 2026-10-25 03:30 happens twice in Athens; this take started in the second one (00:30 UTC is the first).
    path = _fake_wav(folder, "CrateMind-recording-2026-10-25_03-30.wav", 600, None)
    started = datetime(2026, 10, 25, 1, 30, 20, tzinfo=UTC)
    os.utime(path, (time.time(), (started + timedelta(seconds=600)).timestamp()))
    assert set_video.recording_start(path, 600.0) == (started, True)
    # A last write that does not fit the name's minute: the minute itself.
    os.utime(path, (time.time(), (started + timedelta(hours=5)).timestamp()))
    assert set_video.recording_start(path, 600.0) == (datetime(2026, 10, 25, 0, 30, tzinfo=UTC), True)


def test_names_and_paths_are_refused(client, tmp_path):
    (tmp_path / "out").mkdir(exist_ok=True)
    assert client.get("/api/recordings/files/notes.txt/tracklist").status_code == 422
    assert client.get("/api/recordings/files/CrateMind-recording-2026-12-01_23-00.wav/tracklist").status_code == 404
    assert client.post("/api/recordings/files/..%2Fx.wav/video").status_code in (404, 422)


def test_the_read_routes_never_make_the_folder(client, tmp_path):
    if (tmp_path / "out").exists():  # the app's start may make its own folder; the routes must not make it again
        (tmp_path / "out").rmdir()
    assert client.get("/api/recordings/files").json() == []
    assert client.get("/api/recordings/files/CrateMind-recording-2026-12-01_23-00.wav/waveform").status_code == 404
    assert not (tmp_path / "out").exists()


def test_a_take_never_reuses_a_name_an_earlier_take_of_the_minute_had(tmp_path):
    """Take 1 became AAC (its WAV is gone, its .m4a and start file stay): take 2 gets the next name, never take 1's."""
    folder = tmp_path / "out"
    folder.mkdir()
    first = folder / "CrateMind-recording-2026-12-04_21-00.wav"
    (folder / "CrateMind-recording-2026-12-04_21-00.m4a").write_bytes(b"aac")
    (folder / "CrateMind-recording-2026-12-04_21-00.json").write_text("{}")
    second = folder / "CrateMind-recording-2026-12-04_21-00-2.wav"
    status = recorder.start(iter([first, second]), 48000)
    assert status["file"] == second.name and not first.exists()
    assert json.loads(second.with_suffix(".json").read_text())["sample_rate"] == 48000


def test_a_recording_keeps_its_start_beside_it_and_is_listed(client, tmp_path):
    before = datetime.now(UTC)
    started = client.post("/api/recordings/start", json={"sample_rate": 48000}).json()
    path = Path(started["path"])
    side = json.loads(path.with_suffix(".json").read_text())
    assert before - timedelta(seconds=1) <= datetime.fromisoformat(side["started_at"]) <= datetime.now(UTC)
    assert client.post(f"/api/recordings/{started['id']}/stop").status_code == 200
    listed = client.get("/api/recordings/files").json()
    assert [(row["file"], row["approximate"], row["audio"]) for row in listed] == [(path.name, False, "wav")]


# --- the video ------------------------------------------------------------------------------------------------------


def _aac(folder: Path, name: str, seconds: int) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / name
    subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
                    f"sine=frequency=440:duration={seconds}:sample_rate=48000", "-af", "pan=stereo|c0=c0|c1=c0",
                    "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(path)], check=True)
    return path


def _png(path: Path, size="640x360") -> bytes:
    subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", f"color=c=0x203040:s={size}",
                    "-frames:v", "1", str(path)], check=True)
    return path.read_bytes()


def _wait(timeout=120):
    deadline = time.monotonic() + timeout
    while set_video.rendering() and time.monotonic() < deadline:
        time.sleep(0.1)
    return set_video.status()


def _audio_packets(path: Path) -> list[str]:
    out = subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-i", str(path), "-map", "0:a", "-c", "copy",
                          "-f", "framemd5", "-"], capture_output=True, text=True, check=True).stdout
    return [line.split(",")[-1].strip() for line in out.splitlines() if line and not line.startswith("#")]


def _probe(path: Path) -> dict:
    out = subprocess.run([FFPROBE, "-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height:format=duration",
                          "-of", "json", str(path)], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


@needs_ffmpeg
def test_an_aac_recording_becomes_an_mp4_with_its_audio_copied_byte_for_byte(tmp_path):
    folder = tmp_path / "out"
    source = _aac(folder, "CrateMind-recording-2026-12-02_20-00.m4a", 25)
    before = source.read_bytes()
    taken = folder / "CrateMind-recording-2026-12-02_20-00-youtube.mp4"
    taken.write_bytes(b"not mine")  # a file of that name is never replaced
    started = set_video.start(folder, source.name, _png(tmp_path / "still.png"), FFMPEG, FFPROBE)
    assert started["state"] == "running" and started["copy_audio"] is True
    done = _wait()
    assert done["state"] == "done", done
    out = folder / done["output"]
    assert out.name == "CrateMind-recording-2026-12-02_20-00-youtube-2.mp4"
    assert taken.read_bytes() == b"not mine" and source.read_bytes() == before
    assert not list(folder.glob("*.part.mp4"))
    info = _probe(out)
    streams = {s["codec_type"]: s for s in info["streams"]}
    assert streams["video"]["codec_name"] == "h264" and (streams["video"]["width"], streams["video"]["height"]) == (2560, 1440)
    assert streams["audio"]["codec_name"] == "aac"
    assert abs(float(info["format"]["duration"]) - 25) < 1.0
    src, dst = _audio_packets(source), _audio_packets(out)
    assert len(src) > 1000 and dst == src


@needs_ffmpeg
def test_a_wav_recording_becomes_aac_320_with_the_waveform_still(tmp_path):
    folder = tmp_path / "out"
    folder.mkdir()
    source = folder / "CrateMind-recording-2026-12-02_21-00.wav"
    subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=220:duration=12",
                    "-ac", "2", "-c:a", "pcm_s24le", str(source)], check=True)
    assert set_video.start(folder, source.name, None, FFMPEG, FFPROBE)["copy_audio"] is False
    done = _wait()
    assert done["state"] == "done", done
    out = folder / done["output"]
    info = _probe(out)
    streams = {s["codec_type"]: s for s in info["streams"]}
    assert {kind: stream["codec_name"] for kind, stream in streams.items()} == {"video": "h264", "audio": "aac"}
    assert (streams["video"]["width"], streams["video"]["height"]) == (2560, 1440)
    assert abs(float(info["format"]["duration"]) - 12) < 1.0
    audio = json.loads(subprocess.run([FFPROBE, "-v", "error", "-select_streams", "a:0", "-show_entries",
                                       "stream=bit_rate,sample_rate", "-of", "json", str(out)],
                                      capture_output=True, text=True, check=True).stdout)["streams"][0]
    assert audio["sample_rate"] == "48000"
    # A sine is easy to code: the encoder may spend less than 320 kbps, never more than a little over.
    assert 100_000 <= int(audio["bit_rate"]) <= 340_000, audio
    png = set_video.waveform_png(FFMPEG, source, 400, 100)
    assert png.startswith(b"\x89PNG")


@needs_ffmpeg
def test_a_96_khz_wav_becomes_48_khz_aac(tmp_path):
    """aac_at (macOS) takes no 88.2, 96 or 192 kHz: the WAV's sound is made 48 kHz on the way."""
    folder = tmp_path / "out"
    folder.mkdir()
    source = folder / "CrateMind-recording-2026-12-02_21-30.wav"
    subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
                    "sine=frequency=220:duration=6:sample_rate=96000", "-ac", "2", "-c:a", "pcm_s24le", str(source)], check=True)
    set_video.start(folder, source.name, None, FFMPEG, FFPROBE)
    done = _wait()
    assert done["state"] == "done", done
    rate = subprocess.run([FFPROBE, "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=sample_rate",
                           "-of", "csv=p=0", str(folder / done["output"])], capture_output=True, text=True, check=True).stdout
    assert rate.strip() == "48000"


@needs_ffmpeg
def test_the_routes_make_the_waveform_and_a_video_and_stop_it(client, tmp_path):
    folder = tmp_path / "out"
    source = _aac(folder, "CrateMind-recording-2026-12-02_19-00.m4a", 8)
    wave = client.get(f"/api/recordings/files/{source.name}/waveform")
    assert wave.status_code == 200 and wave.content.startswith(b"\x89PNG") and wave.headers["content-type"] == "image/png"
    assert client.get("/api/recordings/video").json() == {"state": "idle"}
    assert client.post(f"/api/recordings/files/{source.name}/video", content=b"\x89PNG\r\n\x1a\n" + b"x" * set_video.MAX_IMAGE_BYTES
                       ).status_code == 413
    started = client.post(f"/api/recordings/files/{source.name}/video", content=_png(tmp_path / "still.png"))
    assert started.status_code == 200 and started.json()["state"] == "running"
    done = _wait()
    assert done["state"] == "done", done
    assert client.get("/api/recordings/video").json() == done
    assert client.delete("/api/recordings/video").json() == done  # nothing to stop: the last status
    assert (folder / done["output"]).is_file()


def test_stop_ends_the_render_and_leaves_no_partial_file(tmp_path, monkeypatch):
    folder = tmp_path / "out"
    source = _fake_wav(folder, "CrateMind-recording-2026-12-02_22-00.wav", 600, None)
    monkeypatch.setattr(set_video, "video_codec", lambda ffmpeg: ["-c:v", "x"])
    monkeypatch.setattr(set_video, "_still", lambda job, workdir, path, image, ffmpeg: workdir / "still.png")

    def slow(ffmpeg, still, src, target, codec, seconds=None):  # writes its partial file, then works for a long time
        return ["/bin/sh", "-c", f"echo out_time_us=1000000; : > '{target}'; exec sleep 30"]

    monkeypatch.setattr(set_video, "video_command", slow)
    set_video.start(folder, source.name, None, "/bin/true", None)
    deadline = time.monotonic() + 10
    while not list(folder.glob("*.part.mp4")) and time.monotonic() < deadline:
        time.sleep(0.05)
    assert list(folder.glob("*.part.mp4"))
    assert set_video.status()["state"] == "running"
    deadline = time.monotonic() + 10
    while set_video.status()["done_seconds"] == 0 and time.monotonic() < deadline:
        time.sleep(0.05)
    running = set_video.status()
    assert running["done_seconds"] == 1.0 and running["share"] == pytest.approx(1 / 600)
    stopped = set_video.stop()
    assert stopped["state"] == "stopped" and stopped["message"] is None
    assert not list(folder.glob("*.mp4"))


def _fake_render(monkeypatch, script: str):
    """The render's ffmpeg replaced by a shell script; `{target}` is the partial file's path."""
    monkeypatch.setattr(set_video, "video_codec", lambda ffmpeg: ["-c:v", "x"])
    monkeypatch.setattr(set_video, "_still", lambda job, workdir, path, image, ffmpeg: workdir / "still.png")
    monkeypatch.setattr(set_video, "video_command",
                        lambda ffmpeg, still, src, target, codec, seconds=None: ["/bin/sh", "-c", script.format(target=target)])


def test_an_ffmpeg_that_ignores_sigterm_is_killed_on_stop(tmp_path, monkeypatch):
    folder = tmp_path / "out"
    source = _fake_wav(folder, "CrateMind-recording-2026-12-02_22-10.wav", 600, None)
    monkeypatch.setattr(set_video, "KILL_AFTER_S", 0.5)
    _fake_render(monkeypatch, "trap '' TERM; echo out_time_us=1000000; : > '{target}'; exec sleep 30")
    set_video.start(folder, source.name, None, "/bin/true", None)
    deadline = time.monotonic() + 10
    while not list(folder.glob("*.part.mp4")) and time.monotonic() < deadline:
        time.sleep(0.05)
    began = time.monotonic()
    assert set_video.stop()["state"] == "stopped"
    assert time.monotonic() - began < 5 and not list(folder.glob("*.mp4"))


def test_a_stalled_ffmpeg_ends_the_render(tmp_path, monkeypatch):
    folder = tmp_path / "out"
    source = _fake_wav(folder, "CrateMind-recording-2026-12-02_22-20.wav", 600, None)
    monkeypatch.setattr(set_video, "STALL_S", 1)
    _fake_render(monkeypatch, "echo out_time_us=1000000; : > '{target}'; exec sleep 30")
    set_video.start(folder, source.name, None, "/bin/true", None)
    done = _wait(20)
    assert done["state"] == "failed" and done["message"] == set_video.STALLED
    assert not list(folder.glob("*.mp4"))


def test_any_failure_ends_the_job_and_odd_progress_is_ignored(tmp_path, monkeypatch):
    """A job left "running" would refuse every later render: any error ends it as failed."""
    folder = tmp_path / "out"
    source = _fake_wav(folder, "CrateMind-recording-2026-12-02_22-30.wav", 600, None)
    _fake_render(monkeypatch, "echo out_time_us=--5; echo out_time_us=١٢; echo out_time_us=2000000; exit 1")
    set_video.start(folder, source.name, None, "/bin/true", None)
    done = _wait(20)
    assert done["state"] == "failed" and done["message"] == set_video.FAILED and done["done_seconds"] == 2.0

    def broken(*args, **kwargs):
        raise ValueError("not a RecordingError")

    monkeypatch.setattr(set_video, "video_command", broken)
    set_video.start(folder, source.name, None, "/bin/true", None)
    done = _wait(20)
    assert done["state"] == "failed" and done["message"] == set_video.FAILED and not set_video.rendering()


def test_a_stop_asked_before_ffmpeg_starts_ends_it_at_once():
    job = set_video._Job(id="x", source="s", output="o", total=None, copy_audio=False)
    job.stop.set()
    began = time.monotonic()
    process = set_video._spawn(job, ["/bin/sh", "-c", "exec sleep 30"], stdout=subprocess.DEVNULL)
    assert process.poll() is not None and time.monotonic() - began < 5


def test_the_name_is_given_by_a_link_or_else_a_checked_rename(tmp_path, monkeypatch):
    partial, target = tmp_path / "v.part.mp4", tmp_path / "v.mp4"
    partial.write_bytes(b"video")
    assert set_video._place(partial, target) and target.read_bytes() == b"video" and not partial.exists()

    def no_links(src, dst):
        raise PermissionError("this disk has no links")  # exFAT

    monkeypatch.setattr(os, "link", no_links)
    partial.write_bytes(b"second")
    (tmp_path / "w.mp4").symlink_to(tmp_path / "nowhere.mp4")  # a link that points nowhere is a name too
    assert set_video._place(partial, tmp_path / "w.mp4") is False and partial.exists()
    assert set_video._place(partial, tmp_path / "x.mp4") and (tmp_path / "x.mp4").read_bytes() == b"second"
    assert target.read_bytes() == b"video"


def test_refused_while_recording_while_busy_and_with_a_bad_image(tmp_path, monkeypatch):
    folder = tmp_path / "out"
    source = _fake_wav(folder, "CrateMind-recording-2026-12-02_23-00.wav", 60, None)
    monkeypatch.setattr(set_video, "video_codec", lambda ffmpeg: ["-c:v", "x"])
    with pytest.raises(recorder.RecordingError) as error:
        set_video.start(folder, source.name, b"GIF89a....", "/bin/true", None)
    assert error.value.status == 422
    recorder.start(iter([folder / "CrateMind-recording-2026-12-03_00-00.wav"]), 48000)
    with pytest.raises(recorder.RecordingError) as error:
        set_video.start(folder, source.name, None, "/bin/true", None)
    assert error.value.status == 409 and error.value.detail == set_video.RECORDING
    with pytest.raises(recorder.RecordingError) as error:
        set_video.start(folder, source.name, None, None, None)
    assert error.value.detail == set_video.NO_FFMPEG
    recorder._finish(recorder._session)
    recorder._session = None
    monkeypatch.setattr(recorder, "_converting", 1)
    with pytest.raises(recorder.RecordingError) as error:
        set_video.start(folder, source.name, None, "/bin/true", None)
    assert error.value.status == 409 and error.value.detail == set_video.CONVERTING
    monkeypatch.setattr(recorder, "_converting", 0)
    monkeypatch.setattr(set_video, "_still", lambda job, workdir, path, image, ffmpeg: workdir / "still.png")
    monkeypatch.setattr(set_video, "video_command",
                        lambda ffmpeg, still, src, target, codec, seconds=None: ["/bin/sh", "-c", "exec sleep 30"])
    set_video.start(folder, source.name, None, "/bin/true", None)
    with pytest.raises(recorder.RecordingError) as error:
        set_video.start(folder, source.name, None, "/bin/true", None)
    assert error.value.status == 409 and error.value.detail == set_video.BUSY
    # While its video is made, the recording's WAV is not converted (the conversion would delete it under ffmpeg),
    # and «Εγκατάσταση τώρα» counts it as work.
    with pytest.raises(recorder.RecordingError) as error:
        recorder.convert_to_aac(folder, source.name, 256, "/bin/true", None)
    assert error.value.status == 409 and source.is_file()
    from app.desktop_runtime import native_actions

    assert native_actions._work_running() is True


def test_the_owners_recipe_is_the_command(monkeypatch):
    monkeypatch.setattr(set_video, "_encoders", lambda ffmpeg: " V....D libx264  H.264\n V....D h264_mf  H.264")
    assert set_video.video_codec("ffmpeg") == ["-c:v", "libx264", "-tune", "stillimage", "-crf", "18", "-pix_fmt", "yuv420p",
                                               "-x264-params", "psy-rd=1.0,0.0"]
    monkeypatch.setattr(set_video, "_encoders", lambda ffmpeg: " V....D h264_mf  H.264 via MediaFoundation")
    assert set_video.video_codec("ffmpeg")[:2] == ["-c:v", "h264_mf"]
    monkeypatch.setattr(set_video, "_encoders", lambda ffmpeg: " A....D aac")
    assert set_video.video_codec("ffmpeg") is None
    codec = ["-c:v", "libx264", "-tune", "stillimage", "-crf", "18", "-pix_fmt", "yuv420p", "-x264-params", "psy-rd=1.0,0.0"]
    aac = set_video.video_command("ffmpeg", Path("s.png"), Path("r.m4a"), Path("o.part.mp4"), codec, 5400.0)
    joined = " ".join(aac)
    for part in ("-n -loop 1 -framerate 2 -t 5401.000 -i s.png -i r.m4a -map 0:v -map 1:a", "-tune stillimage -crf 18 -pix_fmt yuv420p",
                 "-c:a copy -shortest -movflags +faststart", "pad=2560:1440:(ow-iw)/2:(oh-ih)/2:black"):
        assert part in joined
    wav = " ".join(set_video.video_command("ffmpeg", Path("s.png"), Path("r.wav"), Path("o.part.mp4"), codec))
    assert "-c:a copy" not in wav and "-b:a 320k -ar 48000" in wav


def test_a_failed_encoder_probe_is_tried_again(monkeypatch):
    calls = []

    def run(command, **kwargs):
        calls.append(command)
        if len(calls) == 1:
            raise subprocess.TimeoutExpired(command, 20)
        return subprocess.CompletedProcess(command, 0, stdout=" V....D libx264  H.264")

    set_video._encoder_lists.clear()
    monkeypatch.setattr(set_video.subprocess, "run", run)
    assert set_video._encoders("probe-ffmpeg") == ""
    assert "libx264" in set_video._encoders("probe-ffmpeg") and "libx264" in set_video._encoders("probe-ffmpeg")
    assert len(calls) == 2
    set_video._encoder_lists.clear()


def test_a_video_that_would_crowd_out_a_recording_is_refused(tmp_path, monkeypatch):
    """A recording may start while a video is made: the video must leave the room a recording needs to start."""
    folder = tmp_path / "out"
    source = _fake_wav(folder, "CrateMind-recording-2026-12-03_20-00.wav", 3 * 3600, None)
    need = set_video.estimated_bytes(source, 3 * 3600)
    assert need >= 3 * 3600 * 320_000 // 8  # 320 kbps of audio, about 430 MB, plus the picture
    aac = folder / "CrateMind-recording-2026-12-03_21-00.m4a"
    aac.write_bytes(b"x" * 1000)
    assert set_video.estimated_bytes(aac, 60) == 1000 + 60 * set_video.VIDEO_BYTES_PER_S + set_video.VIDEO_BYTES_FIXED
    _fake_render(monkeypatch, "echo out_time_us=1000000; exec sleep 30")
    monkeypatch.setattr(recorder, "_free_bytes", lambda _folder: recorder.MIN_FREE_TO_START + need - 1)
    with pytest.raises(recorder.RecordingError) as error:
        set_video.start(folder, source.name, None, "/bin/true", None)
    assert error.value.status == 409 and error.value.detail.startswith("Δεν υπάρχει αρκετός χώρος")
    assert not set_video.rendering() and not list(folder.glob("*.mp4"))
    monkeypatch.setattr(recorder, "_free_bytes", lambda _folder: recorder.MIN_FREE_TO_START + need + 1)
    assert set_video.start(folder, source.name, None, "/bin/true", None)["state"] == "running"


def test_partial_videos_a_killed_backend_left_are_cleared(tmp_path, monkeypatch):
    folder = tmp_path / "out"
    source = _fake_wav(folder, "CrateMind-recording-2026-12-03_22-00.wav", 60, None)
    old = time.time() - set_video.STALL_S - 60
    stale = [folder / "CrateMind-recording-2026-12-03_22-00-youtube.part.mp4",
             folder / "CrateMind-recording-2026-11-01_20-00-2-youtube-3.part.mp4"]
    fresh = folder / "CrateMind-recording-2026-11-02_20-00-youtube.part.mp4"  # maybe another app's render: kept
    others = [folder / "my-youtube.part.mp4", folder / "CrateMind-recording-2026-11-03_20-00-youtube.mp4"]
    for path in [*stale, fresh, *others]:
        path.write_bytes(b"x")
    for path in [*stale, *others]:
        os.utime(path, (old, old))
    _fake_render(monkeypatch, "echo out_time_us=1000000; exec sleep 30")
    started = set_video.start(folder, source.name, None, "/bin/true", None)
    assert started["output"] == "CrateMind-recording-2026-12-03_22-00-youtube.mp4"  # its name is free again
    assert not any(path.exists() for path in stale)
    assert fresh.exists() and all(path.exists() for path in others)


def test_the_waveform_is_not_drawn_while_a_set_records(client, tmp_path, monkeypatch):
    """Decoding an older recording whole during a live set leads nowhere: the video would be refused anyway."""
    folder = tmp_path / "out"
    source = _fake_wav(folder, "CrateMind-recording-2026-12-03_23-00.wav", 60, None)

    def no_ffmpeg(*args, **kwargs):
        raise AssertionError("ffmpeg must not run while a set records")

    recorder.start(iter([folder / "CrateMind-recording-2026-12-04_00-00.wav"]), 48000)
    monkeypatch.setattr(set_video.subprocess, "Popen", no_ffmpeg)
    response = client.get(f"/api/recordings/files/{source.name}/waveform")
    assert response.status_code == 409 and response.json()["detail"] == set_video.RECORDING


def test_the_route_stops_a_running_render(client, tmp_path, monkeypatch):
    folder = tmp_path / "out"
    source = _fake_wav(folder, "CrateMind-recording-2026-12-04_01-00.wav", 600, None)
    _fake_render(monkeypatch, "echo out_time_us=1000000; : > '{target}'; exec sleep 30")
    assert client.post(f"/api/recordings/files/{source.name}/video", content=b"").json()["state"] == "running"
    deadline = time.monotonic() + 10
    while not list(folder.glob("*.part.mp4")) and time.monotonic() < deadline:
        time.sleep(0.05)
    assert list(folder.glob("*.part.mp4"))
    stopped = client.delete("/api/recordings/video")
    assert stopped.status_code == 200 and stopped.json()["state"] == "stopped"
    assert not set_video.rendering() and not list(folder.glob("*.mp4"))
