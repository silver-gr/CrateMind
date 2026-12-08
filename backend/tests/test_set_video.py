"""«Πακέτο για YouTube»: chapters from the plays heard inside a recording, and an MP4 of the recording that copies an AAC
recording's audio packet for packet, written only as a new file in the export folder."""
from __future__ import annotations

import json
import shutil
import subprocess
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from sqlmodel import Session

from app.models import Track
from app.services import recorder, set_video
from app.services.set_video import Chapter, chapter_text, chapters, stamp

FFMPEG = shutil.which("ffmpeg")
FFPROBE = shutil.which("ffprobe")
needs_ffmpeg = pytest.mark.skipif(not (FFMPEG and FFPROBE), reason="UNKNOWN: no ffmpeg/ffprobe on PATH, the render is not measured")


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


def test_names_and_paths_are_refused(client, tmp_path):
    (tmp_path / "out").mkdir(exist_ok=True)
    assert client.get("/api/recordings/files/notes.txt/tracklist").status_code == 422
    assert client.get("/api/recordings/files/CrateMind-recording-2026-12-01_23-00.wav/tracklist").status_code == 404
    assert client.post("/api/recordings/files/..%2Fx.wav/video").status_code in (404, 422)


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
    info = _probe(folder / done["output"])
    assert {s["codec_type"]: s["codec_name"] for s in info["streams"]} == {"video": "h264", "audio": "aac"}
    png = set_video.waveform_png(FFMPEG, source, 400, 100)
    assert png.startswith(b"\x89PNG")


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
    stopped = set_video.stop()
    assert stopped["state"] == "stopped" and stopped["message"] is None
    assert not list(folder.glob("*.mp4"))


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


def test_the_owners_recipe_is_the_command(monkeypatch):
    monkeypatch.setattr(set_video, "_encoders", lambda ffmpeg: " V....D libx264  H.264\n V....D h264_mf  H.264")
    assert set_video.video_codec("ffmpeg")[:8] == ["-c:v", "libx264", "-tune", "stillimage", "-crf", "18", "-pix_fmt", "yuv420p"]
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
    assert "-c:a copy" not in wav and "-b:a 320k" in wav
