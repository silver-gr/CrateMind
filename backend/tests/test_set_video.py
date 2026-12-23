"""«Πακέτο για YouTube»: chapters from the plays heard inside a recording, and an MP4 of the recording that copies an AAC
recording's audio packet for packet, written only as a new file in the export folder."""
from __future__ import annotations

import hashlib
import json
import math
import os
import shutil
import struct
import subprocess
import time
import zlib
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from sqlmodel import Session

from app.models import PlayEvent, Track
from app.services import recorder, set_video, set_video_art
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
    recorder.shutdown()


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
    invalid_day = _fake_wav(folder, "CrateMind-recording-2026-02-31_25-99.wav", 60, None)
    arabic_digits = _fake_wav(folder, "CrateMind-recording-٢٠٢٦-12-01_21-00.wav", 60, None)
    monkeypatch.setattr(set_video, "_birth_time", lambda _path: None)
    rows = {row["file"]: row["start_source"] for row in client.get("/api/recordings/files").json()}
    assert rows.keys() == {"CrateMind-recording-2026-12-01_21-00.wav", invalid_day.name, arabic_digits.name}
    assert rows["CrateMind-recording-2026-12-01_21-00.wav"] == "name"
    assert all(rows[name] in (None, "written") for name in (invalid_day.name, arabic_digits.name))
    for path in (invalid_day, arabic_digits):
        body = client.get(f"/api/recordings/files/{path.name}/tracklist").json()
        assert body["start_source"] == "written"
    real_stat = Path.stat

    def vanishing(self, *args, **kwargs):  # the WAV went (became AAC) between the listing and its size
        if self.name == "CrateMind-recording-2026-12-01_21-00.wav":
            raise FileNotFoundError(self)
        return real_stat(self, *args, **kwargs)

    monkeypatch.setattr(Path, "stat", vanishing)
    rows = client.get("/api/recordings/files").json()
    assert {row["file"] for row in rows} == {invalid_day.name, arabic_digits.name}


def _mtime(path: Path, when: datetime) -> None:
    os.utime(path, (when.timestamp(), when.timestamp()))


def test_the_list_finds_renamed_files_without_probing_aac(client, tmp_path, monkeypatch):
    folder = tmp_path / "out"
    when = datetime(2026, 12, 4, 12, tzinfo=UTC)
    old = _fake_wav(folder, "Δοκιμή σετ.WAV", 60, when)
    (folder / "Δοκιμή σετ.m4a").touch()
    renamed = folder / "παλιό σετ.M4A"
    renamed.touch()
    _mtime(renamed, when - timedelta(days=1))
    for number in range(201):
        (folder / f"Set {number}.m4a").touch()
    for name in ("._x.m4a", ".hidden.WAV", "x.mp4", "x:y.wav", "x\ty.wav", "x\\y.wav"):
        (folder / name).touch()
    subfolder = folder / "directory.m4a"
    subfolder.mkdir()
    (subfolder / "nested.m4a").touch()
    (folder / "linked.wav").symlink_to(old)
    live = folder / "live.m4a"
    live.touch()
    monkeypatch.setattr(recorder, "live_path", lambda: live)

    def forbid_probe(*args):
        pytest.fail("listing should not probe the duration of AAC audio")

    monkeypatch.setattr(recorder, "_probe_seconds", forbid_probe)
    rows = client.get("/api/recordings/files").json()
    names = [row["file"] for row in rows]
    assert len(names) == len(set(names)) == 204
    assert names.index(old.name) >= 201
    assert names[-1] == renamed.name
    assert {"Δοκιμή σετ.WAV", "Δοκιμή σετ.m4a", renamed.name} <= set(names)
    assert all(row["seconds"] is None for row in rows if row["audio"] == "aac")
    assert client.get(f"/api/recordings/files/{live.name}/tracklist").status_code in (404, 409)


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
    assert set_video.resolve_start(path, 600.0)[1] == "name"


START = datetime(2026, 12, 4, 12, tzinfo=UTC)


@pytest.mark.parametrize("bad_metadata", [
    {"started_at": START.isoformat()},
    {"version": 99, "sample_rate": 48000, "started_at": START.isoformat()},
    {"version": 1, "sample_rate": 0, "started_at": START.isoformat()},
    {"version": 1, "sample_rate": 48000, "started_at": START.replace(tzinfo=None).isoformat()},
])
def test_unrelated_or_invalid_same_stem_json_never_supplies_the_start(tmp_path, monkeypatch, bad_metadata):
    source = _fake_wav(tmp_path, "Σετ.wav", 400, None)
    latest = START + timedelta(seconds=20)
    _mtime(source, latest + timedelta(seconds=400))
    data = source.with_suffix(".json")
    data.write_text(json.dumps(bad_metadata))
    monkeypatch.setattr(set_video, "_birth_time", lambda _path: None)
    assert set_video.resolve_start(source, 400) == (latest, "written")
    assert set_video.resolve_start(source, None) == (None, None)


def test_a_linked_sidecar_cannot_supply_a_start(tmp_path, monkeypatch):
    folder = tmp_path / "out"
    source = _fake_wav(folder, "Σετ.wav", 600, None)
    outside = _fake_wav(tmp_path, "outside.wav", 600, START)
    source.with_suffix(".json").symlink_to(outside.with_suffix(".json"))
    heard = START + timedelta(minutes=3)
    _mtime(source, heard + timedelta(seconds=600))
    monkeypatch.setattr(set_video, "_birth_time", lambda _path: None)
    assert set_video.resolve_start(source, 600) == (heard, "written")


@pytest.mark.parametrize("birth_seconds,written,expected", [
    (0, 100, (0, "birth")),
    (0, 126, (26, "written")),
    (0, -1, (-101, "written")),
    (None, 110, (10, "written")),
])
def test_birth_time_has_to_fit_the_length(tmp_path, monkeypatch, birth_seconds, written, expected):
    source = _fake_wav(tmp_path, "Αντίγραφο.WAV", 100, None)
    _mtime(source, START + timedelta(seconds=written))
    birth = None if birth_seconds is None else START.timestamp() + birth_seconds
    monkeypatch.setattr(set_video, "_birth_time", lambda _path: birth)
    offset, kind = expected
    assert set_video.resolve_start(source, 100) == (START + timedelta(seconds=offset), kind)


def _orphan(folder: Path, minute: int, started: datetime = START) -> Path:
    path = folder / f"CrateMind-recording-2026-12-04_12-{minute:02}.wav"
    set_video.write_sidecar(path, started, 48000)
    return path


@pytest.mark.parametrize("with_birth", [True, False])
def test_a_renamed_recording_requires_a_mutually_unique_orphan_match(tmp_path, monkeypatch, with_birth):
    source = _fake_wav(tmp_path, "Σετ.wav", 600, None)
    first = _orphan(tmp_path, 0)
    _mtime(source, START + timedelta(seconds=620))
    birth = START.timestamp() + 2 if with_birth else None
    monkeypatch.setattr(set_video, "_birth_time", lambda _path: birth)
    assert set_video.resolve_start(source, 600) == (START, "matched")

    other_side = _orphan(tmp_path, 1, START + timedelta(seconds=1))
    assert set_video.resolve_start(source, 600)[1] == ("birth" if with_birth else "written")
    other_side.with_suffix(".json").unlink()
    competitor = _fake_wav(tmp_path, "Δεύτερο.wav", 600, None)
    _mtime(competitor, START + timedelta(seconds=630))
    assert set_video.resolve_start(source, 600)[1] == ("birth" if with_birth else "written")

    # The second copy has a known start of its own, so it leaves the comparison.
    set_video.write_sidecar(competitor, START + timedelta(hours=1), 48000)
    assert set_video.resolve_start(source, 600) == (START, "matched")

    # This sidecar now has its own audio and no longer supplies an orphan match.
    first.write_bytes(source.read_bytes())
    assert set_video.resolve_start(source, 600)[1] == ("birth" if with_birth else "written")


def test_orphan_matching_bounds_probes_and_ignores_files_written_before_the_start(tmp_path, monkeypatch):
    source = _fake_wav(tmp_path, "Σετ.wav", 60, None)
    _mtime(source, START + timedelta(seconds=65))
    _orphan(tmp_path, 0)
    old = tmp_path / "old.m4a"
    old.touch()
    _mtime(old, START - timedelta(seconds=1))
    recent = [tmp_path / f"recent {i}.m4a" for i in range(2)]
    for path in recent:
        path.touch()
        _mtime(path, START + timedelta(hours=4))
    monkeypatch.setattr(set_video, "_birth_time", lambda _path: None)
    probes = []

    def short_recording(path, ffprobe):
        probes.append(path)
        return 50

    monkeypatch.setattr(set_video, "recording_seconds", short_recording)
    monkeypatch.setattr(set_video, "_MATCH_PROBES", 1)
    assert set_video.resolve_start(source, 60)[1] == "written"
    assert len(probes) == 1 and probes[0] in recent
    probes.clear()
    monkeypatch.setattr(set_video, "_MATCH_PROBES", 2)
    assert set_video.resolve_start(source, 60)[1] == "matched"
    assert set(probes) == set(recent)


def test_a_cut_inherits_the_original_start_but_uses_its_own_length(client, tmp_path, monkeypatch):
    folder = tmp_path / "out"
    original = _fake_wav(folder, "Σετ.WAV", 600, None)
    cut = _fake_wav(folder, "Σετ-cut.wav", 100, None)
    _mtime(original, START + timedelta(seconds=630))
    _mtime(cut, START + timedelta(seconds=805))
    monkeypatch.setattr(set_video, "_birth_time", lambda _path: None)
    url = f"/api/recordings/files/{cut.name}/tracklist"
    first = _track("First", None)
    outside = _track("Outside", None)
    _play(client, first, START + timedelta(seconds=35), 60)
    _play(client, outside, START + timedelta(seconds=155), 90)
    body = client.get(url).json()
    assert (body["start_source"], body["seconds"], body["text"]) == ("cut", 100, "0:00 First")
    assert datetime.fromisoformat(body["started_at"]) == START + timedelta(seconds=30)
    assert any("Μετατόπιση" in note for note in body["notes"])

    competing_original = folder / "Σετ.m4a"
    competing_original.touch()
    assert client.get(url).json()["start_source"] == "written"
    competing_original.unlink()
    set_video.write_sidecar(cut, START + timedelta(seconds=50), 48000)
    direct = client.get(url).json()
    assert direct["start_source"] == "sidecar" and direct["approximate"] is False
    assert datetime.fromisoformat(direct["started_at"]) == START + timedelta(seconds=50)


@pytest.mark.parametrize("shift,expected", [
    (20, "0:00 Long\n0:25 Lead\n1:10 Middle"),
    (-20, "0:00 Lead\n0:30 Middle\n1:25 Late"),
])
def test_shift_moves_both_query_bounds_and_the_chapter_clock(client, tmp_path, shift, expected):
    rec = _fake_wav(tmp_path / "out", "Νέο σετ.wav", 120, START)
    one_day = 24 * 3600
    for label, offset, length in [
        ("Long", -one_day - 10, one_day + 45),
        ("Lead", 5, 65),
        ("Middle", 50, 25),
        ("Late", 105, 50),
        ("Too Late", 140, 50),
    ]:
        _play(client, _track(label, None), START + timedelta(seconds=offset), length)
    url = f"/api/recordings/files/{rec.name}/tracklist"
    r = client.get(url, params={"shift": shift})
    assert r.status_code == 200, r.text
    body = r.json()
    assert datetime.fromisoformat(body["started_at"]) == START
    assert body["text"] == expected
    assert client.get(url).json()["text"] == "0:00 Lead\n0:50 Middle\n1:45 Late"


@pytest.mark.parametrize("shift", ["3600.01", "-3601", "nan", "inf", "abc", ""])
def test_an_invalid_shift_returns_a_greek_422(client, tmp_path, shift):
    file = _fake_wav(tmp_path / "out", "A.wav", 60, START)
    response = client.get(f"/api/recordings/files/{file.name}/tracklist", params={"shift": shift})
    assert response.status_code == 422 and "μετατόπιση" in response.json()["detail"].lower()


def test_names_and_paths_are_refused(client, tmp_path):
    folder = tmp_path / "out"
    folder.mkdir(exist_ok=True)
    assert client.get("/api/recordings/files/notes.txt/tracklist").status_code == 422
    assert client.get("/api/recordings/files/CrateMind-recording-2026-12-01_23-00.wav/tracklist").status_code == 404
    assert client.post("/api/recordings/files/..%2Fx.wav/video").status_code in (404, 422)
    for name in ("../x.wav", "out/x.wav", "out\\x.wav", "x:y.wav", "x\x00.wav", "x\x01.wav", "._x.wav"):
        with pytest.raises(recorder.RecordingError) as error:
            set_video.recording_file(folder, name)
        assert error.value.status == 422
    outside = _fake_wav(tmp_path, "outside.wav", 60, None)
    linked = folder / "linked.wav"
    linked.symlink_to(outside)
    assert client.get(f"/api/recordings/files/{linked.name}/tracklist").status_code == 404


def test_the_read_routes_never_make_the_folder(client, tmp_path):
    if (tmp_path / "out").exists():  # the app's start may make its own folder; the routes must not make it again
        (tmp_path / "out").rmdir()
    assert client.get("/api/recordings/files").json() == []
    assert client.get("/api/recordings/files/CrateMind-recording-2026-12-01_23-00.wav/envelope").status_code == 404
    assert not (tmp_path / "out").exists()


def _at_minute(monkeypatch, text: str) -> None:
    """The recorder names its files by the local minute `text` ("2026-12-04_21-00")."""
    monkeypatch.setattr(recorder, "_now", lambda: datetime.strptime(text, "%Y-%m-%d_%H-%M"))


def test_a_take_never_reuses_a_name_an_earlier_take_of_the_minute_had(tmp_path, monkeypatch):
    """Take 1 was AAC (its .m4a and start file stay): take 2 gets the next name, never take 1's."""
    folder = tmp_path / "out"
    folder.mkdir()
    first = folder / "CrateMind-recording-2026-12-04_21-00.wav"
    (folder / "CrateMind-recording-2026-12-04_21-00.m4a").write_bytes(b"aac")
    (folder / "CrateMind-recording-2026-12-04_21-00.json").write_text("{}")
    second = folder / "CrateMind-recording-2026-12-04_21-00-2.wav"
    _at_minute(monkeypatch, "2026-12-04_21-00")
    status = recorder.start(folder, 48000)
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


def _ffmpeg(*args):
    subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", *map(str, args)], check=True, timeout=120)


def _aac(folder: Path, name: str, seconds: float, *, quiet=False) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / name
    tone = "anullsrc=r=8000:cl=mono" if quiet else "sine=frequency=440:sample_rate=48000"
    _ffmpeg("-f", "lavfi", "-i", tone, "-t", seconds, "-c:a", "aac", "-b:a", "32k" if quiet else "192k",
            "-movflags", "+faststart", "-f", "mp4", path)
    return path


def _wav(folder: Path, name: str, seconds: float, rate=48000) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / name
    _ffmpeg("-f", "lavfi", "-i", f"sine=frequency=220:duration={seconds}:sample_rate={rate}",
            "-ac", "2", "-c:a", "pcm_s24le", path)
    return path


def _png(width=32, height=18, rgba=b"\x20\x30\x40\xff") -> bytes:
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress((b"\0" + rgba * width) * height)) + chunk(b"IEND", b""))


def _wait_for(check, timeout=10):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = check()
        if result:
            return result
        time.sleep(0.05)
    pytest.fail(f"condition not met within {timeout}s: {set_video.status()}")


def _wait(timeout=120):
    _wait_for(lambda: not set_video.rendering(), timeout)
    return set_video.status()


def _probe(path: Path, *args) -> dict:
    out = subprocess.run([FFPROBE, "-v", "error", *args, "-of", "json", str(path)], capture_output=True,
                         check=True, timeout=120).stdout
    return json.loads(out)


def _audio_packets(path: Path) -> list:
    info = _probe(path, "-select_streams", "a:0", "-show_packets", "-show_data_hash", "md5")
    return [(packet["pts"], packet["dts"], packet["duration"], packet["data_hash"]) for packet in info["packets"]]


def _assert_video(path: Path, size: tuple[int, int], seconds: float, *, audio_tolerance: float) -> None:
    streams = {s["codec_type"]: s for s in _probe(path, "-show_streams")["streams"]}
    video = streams["video"]
    audio = streams["audio"]
    frames = math.ceil(seconds * 30)
    assert video["codec_name"] == "h264" and video["has_b_frames"] == 0
    assert (video["width"], video["height"]) == size
    assert video["r_frame_rate"] == video["avg_frame_rate"] == "30/1"
    assert video["time_base"] == "1/15360" and int(video["duration_ts"]) == frames * 512
    assert int(video["nb_frames"]) == frames and int(video["start_pts"]) == 0
    assert video["color_space"] == video["color_transfer"] == video["color_primaries"] == "bt709"
    assert audio["codec_name"] == "aac" and float(audio["duration"]) == pytest.approx(seconds, abs=audio_tolerance)
    assert abs(float(audio["start_time"])) <= audio_tolerance
    _ffmpeg("-xerror", "-i", path, "-map", "0:v:0", "-map", "0:a:0", "-f", "null", "-")

    # Check every packet while keeping the memory overhead modest for the 4.5-hour fixture.
    with subprocess.Popen([FFPROBE, "-v", "error", "-select_streams", "v:0", "-show_packets", "-show_entries",
                           "packet=pts,dts,duration,flags", "-of", "csv=p=0", str(path)],
                          stdout=subprocess.PIPE, text=True) as probe:
        count = 0
        try:
            for line in probe.stdout:
                pts, dts, duration, key = line.strip().split(",")
                assert int(pts) == int(dts) == count * 512
                assert int(duration) == 512
                if count == 0:
                    assert "K" in key
                count += 1
        except BaseException:
            probe.kill()
            raise
        assert probe.wait(timeout=10) == 0
    assert count == frames


@needs_ffmpeg
def test_an_aac_recording_becomes_an_mp4_with_its_audio_copied_byte_for_byte(client, tmp_path):
    folder = tmp_path / "out"
    source = _aac(folder, "Δοκιμή σετ.M4A", 1.241)
    before = source.read_bytes()
    taken = folder / "Δοκιμή σετ-youtube.mp4"
    taken.write_bytes(b"already here")
    route = f"/api/recordings/files/{source.name}/video"
    posted = client.post(route, content=_png(), headers={"content-type": "image/png"})
    assert posted.status_code == 200 and posted.json()["state"] == "running" and posted.json()["copy_audio"] is True
    done = _wait()
    assert done["state"] == "done" and done["share"] == 1 and done["phase"] == "video", done
    assert done["expected_bytes"] > 0
    assert client.get("/api/recordings/video").json() == done
    assert client.delete("/api/recordings/video").json() == done
    out = folder / done["output"]
    assert out.name == "Δοκιμή σετ-youtube-2.mp4"
    assert taken.read_bytes() == b"already here" and source.read_bytes() == before
    assert not list(folder.glob("*.part.mp4"))
    _assert_video(out, (2560, 1440), 1.241, audio_tolerance=0.001)
    assert len(_audio_packets(source)) >= 50
    assert _audio_packets(out) == _audio_packets(source)


@needs_ffmpeg
def test_a_fractional_96_khz_wav_becomes_48_khz_aac(tmp_path, monkeypatch):
    folder = tmp_path / "out"
    source = _wav(folder, "Συνθετικό σετ.WAV", 1.041, rate=96000)
    monkeypatch.setattr(set_video, "VIDEO_W", 64)
    monkeypatch.setattr(set_video, "VIDEO_H", 36)
    assert set_video.start(folder, source.name, _png(), FFMPEG, FFPROBE)["copy_audio"] is False
    done = _wait()
    assert done["state"] == "done", done
    out = folder / done["output"]
    _assert_video(out, (64, 36), 1.041, audio_tolerance=0.05)
    audio = _probe(out, "-select_streams", "a:0", "-show_streams")["streams"][0]
    assert audio["sample_rate"] == "48000"
    assert 80_000 <= int(audio["bit_rate"]) <= 340_000, audio


@needs_ffmpeg
def test_an_m4a_with_alac_audio_is_transcoded(tmp_path, monkeypatch):
    source = tmp_path / "Lossless.m4a"
    seconds = 0.781
    _ffmpeg("-f", "lavfi", "-i", f"sine=frequency=220:duration={seconds}", "-c:a", "alac", source)
    _small_pieces(monkeypatch)
    started = set_video.start(tmp_path, source.name, _png(), FFMPEG, FFPROBE)
    assert started["copy_audio"] is False
    done = _wait()
    assert done["state"] == "done", done
    _assert_video(tmp_path / done["output"], (64, 36), seconds, audio_tolerance=0.05)


@pytest.mark.parametrize("every", [120, 300])
def test_the_89_minute_plan_covers_every_frame_with_exact_recurrences(every):
    total = 89 * 60 * 30
    assert set_video.piece_frames(288, 72) == {"A": 288, "S": 360}
    plan = set_video.loop_plan(total, ground_frames=288, box_frames=72, every=every)
    assert plan[:7] == [("A", 288)] * 6 + [("A", 72)]
    seek = 0
    recurrences = []
    for kind, frames in plan:
        assert 0 < frames <= (288 if kind == "A" else 360)
        if kind == "A" and seek >= 1800:
            recurrences.append(seek)
        seek += frames
    assert recurrences == list(range(every * 30, total, every * 30))
    assert seek == total and plan[-1][0] == "S" and plan[-1][1] < 360


@pytest.mark.parametrize("ground,corner,total,every,expected", [
    (0, 0, 3631, 300, [("S", 1800), ("S", 1800), ("S", 31)]),
    (0, 72, 741, 120, [("S", 360), ("S", 360), ("S", 21)]),
    (288, 0, 185, 300, [("A", 185)]),
    (288, 72, 9017, 300, [("A", 17)]),
])
def test_still_corner_and_trimmed_animated_ends(ground, corner, total, every, expected):
    plan = set_video.loop_plan(total, ground_frames=ground, box_frames=corner, every=every)
    assert plan[-len(expected):] == expected
    assert sum(frames for _kind, frames in plan) == total


def test_box_fitting_preserves_aspect_and_centers_the_loop():
    x, y, w, h = set_video.fit_box((100, 200, 320, 240), 640, 320)
    assert (x, y, w, h) == (100, 240, 320, 160)
    assert set_video.fit_box((100, 200, 320, 240), 240, 480) == (200, 200, 120, 240)


def test_the_piece_and_mux_commands_use_the_stream_copy_recipe(monkeypatch, tmp_path):
    monkeypatch.setattr(set_video, "_encoders", lambda _: " V....D libx264  H.264\n V....D h264_mf  H.264")
    codec = set_video.video_codec("ffmpeg")
    assert codec == ["-c:v", "libx264"]
    target = tmp_path / "S.mp4"
    still = tmp_path / "still.png"
    command = set_video.piece_command("ffmpeg", target, codec, 1800, still=still)
    pairs = dict(zip(command, command[1:]))
    for flag, value in {
        "-framerate": "30", "-frames:v": "1800", "-preset": "slow", "-profile:v": "high", "-level:v": "5.1",
        "-pix_fmt": "yuv420p", "-bf": "0", "-r": "30", "-fps_mode": "cfr", "-video_track_timescale": "15360",
        "-tune": "stillimage", "-crf": "20", "-g": "1800", "-progress": "pipe:1", "-f": "mp4",
    }.items():
        assert pairs[flag] == value
    assert "psy-rd=1.0,0.0" in pairs["-x264-params"]
    assert "-an" in command
    corner = set_video_art.LoopArt(tmp_path / "corner.mp4", tmp_path / "poster.png",
                                   seconds=2.4, width=320, height=320, frames=72, fps=30, alpha=False)
    moving = set_video.piece_command("ffmpeg", target, codec, 360, back=still, front=still, box=corner,
                                     box_rect=(100, 200, 320, 240))
    assert moving[moving.index("-g") + 1] == "300" and "-tune" not in moving  # a corner loop moves: its piece is not a still
    timeline, source = tmp_path / "timeline.ffconcat", tmp_path / "source.M4A"
    for copy_audio in (True, False):
        mux = set_video.mux_command("ffmpeg", timeline, source, target, copy_audio)
        assert [mux[i + 1] for i, flag in enumerate(mux) if flag == "-map"] == ["0:v", "1:a:0"]
        switches = dict(zip(mux, mux[1:]))
        assert switches["-c:v"] == "copy" and switches["-movflags"] == "+faststart"
        assert "-n" in mux and "-shortest" not in mux
        if copy_audio:
            assert switches["-c:a"] == "copy"
        else:
            assert switches["-c:a"] in {"aac", "aac_at"} and switches["-b:a"] == "320k" and switches["-ar"] == "48000"


@pytest.mark.parametrize("encoder", ["h264_videotoolbox", "h264_mf", "libopenh264"])
def test_fallback_encoders_use_fixed_rates(monkeypatch, encoder, tmp_path):
    monkeypatch.setattr(set_video, "_encoders", lambda _: f" V....D {encoder}  H.264")
    codec = set_video.video_codec("ffmpeg")
    assert codec == ["-c:v", encoder]
    command = set_video.piece_command("ffmpeg", tmp_path / "S.mp4", codec, 300, still=tmp_path / "p.png")
    flags = dict(zip(command, command[1:]))
    assert flags["-b:v"] == "2M" and flags["-r"] == "30" and flags["-bf"] == "0"
    assert "-crf" not in command and "-x264-params" not in command
    ground = set_video_art.LoopArt(tmp_path / "ground.mp4", tmp_path / "poster.png",
                                  seconds=9.6, width=1920, height=1080, frames=576, fps=60, alpha=False)
    command = set_video.piece_command("ffmpeg", tmp_path / "A.mp4", codec, 288, back=tmp_path / "back.png",
                                      front=tmp_path / "front.png", ground=ground, animated=True)
    flags = dict(zip(command, command[1:]))
    assert flags["-b:v"] == "16M" and flags["-g"] == "60"
    assert flags["-enable_drefs"] == "0" and flags["-stream_loop"] == "-1"
    monkeypatch.setattr(set_video, "_encoders", lambda _: " A....D aac")
    assert set_video.video_codec("ffmpeg") is None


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


@needs_ffmpeg
def test_envelope_reads_without_writing_to_export_folder(client, tmp_path, monkeypatch):
    folder = tmp_path / "out"
    folder.mkdir(exist_ok=True)
    source = folder / "Δείγμα.wav"
    _ffmpeg("-f", "lavfi", "-i", r"aevalsrc=if(lt(t\,0.2)\,0.65\,0.05)*sin(2*PI*440*t):d=0.4",
            "-c:a", "pcm_s24le", source)
    source_stamp = source.stat().st_mtime_ns
    source_bytes = source.read_bytes()
    url = f"/api/recordings/files/{source.name}/envelope"
    r = client.get(url)
    assert r.status_code == 200 and r.headers["content-type"] == "application/json", r.text
    first = r.json()
    assert first["seconds"] == pytest.approx(0.4, abs=0.001)
    assert len(first["rms"]) == len(first["peak"]) == 1400
    assert min(first["rms"][40:400]) > 0.4 and max(first["rms"][1000:1300]) < 0.06
    assert min(first["peak"][40:400]) > 0.6 and max(first["peak"][1000:1300]) < 0.07
    assert all(value == round(value, 4) and 0 <= value <= 1 for value in first["rms"] + first["peak"])
    assert source.stat().st_mtime_ns == source_stamp and source.read_bytes() == source_bytes
    assert list(folder.iterdir()) == [source]
    key = hashlib.sha256(os.fsencode(source.resolve())).hexdigest()
    cached = tmp_path / "cache" / "set-video-envelopes" / f"{key}.json"
    assert cached.is_file()
    cache_stamp = cached.stat().st_mtime_ns

    def prohibit_decode(*args, **kwargs):
        pytest.fail("the envelope cache hit started a decoder")

    with monkeypatch.context() as patch:
        patch.setattr(set_video.subprocess, "Popen", prohibit_decode)
        patch.setattr(recorder, "active", lambda: True)
        assert client.get(url).json() == first
    assert cached.stat().st_mtime_ns == cache_stamp

    _ffmpeg("-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", "0.4", "-c:a", "pcm_s24le", source)
    assert source.stat().st_size == len(source_bytes)
    os.utime(source, ns=(source_stamp, source_stamp + 1_000_000))
    silent = client.get(url).json()
    assert silent == {"seconds": 0.4, "rms": [0.0] * 1400, "peak": [0.0] * 1400}

    modified = source.stat().st_mtime_ns
    with source.open("ab") as recording:
        recording.write(b"\0" * 8)
    os.utime(source, ns=(modified, modified))
    assert client.get(url).json() == silent
    assert json.loads(cached.read_text())["size"] == source.stat().st_size
    assert list(folder.iterdir()) == [source]


@needs_ffmpeg
def test_an_envelope_link_cannot_pass_as_a_cached_measurement(client, tmp_path):
    source = _wav(tmp_path / "out", "Sample.wav", 0.3)
    url = f"/api/recordings/files/{source.name}/envelope"
    first = client.get(url).json()
    directory = tmp_path / "cache" / "set-video-envelopes"
    (cached,) = directory.glob("*.json")
    outside = tmp_path / "outside-envelope.json"
    untrusted = json.loads(cached.read_text())
    untrusted["envelope"]["rms"] = [0.0] * 1400
    untrusted["envelope"]["peak"] = [0.0] * 1400
    outside.write_text(json.dumps(untrusted))
    outside_bytes = outside.read_bytes()
    cached.unlink()
    cached.symlink_to(outside)
    assert client.get(url).json() == first
    assert outside.read_bytes() == outside_bytes


@needs_ffmpeg
def test_an_empty_recording_has_a_zero_envelope(client, tmp_path):
    import wave

    folder = tmp_path / "out"
    folder.mkdir(exist_ok=True)
    source = folder / "Empty.wav"
    with wave.open(str(source), "wb") as stream:
        stream.setparams((1, 2, 48000, 0, "NONE", "not compressed"))
    response = client.get(f"/api/recordings/files/{source.name}/envelope")
    assert response.status_code == 200 and response.json() == {"seconds": 0.0, "rms": [0.0] * 1400, "peak": [0.0] * 1400}


@pytest.mark.parametrize("closing", [False, True])
def test_an_envelope_cache_miss_is_refused_during_recording_and_finalisation(client, tmp_path, monkeypatch, closing):
    folder = tmp_path / "out"
    source = _fake_wav(folder, "Older.wav", 60, None)
    if closing:
        monkeypatch.setattr(recorder, "_finishing", 1)
    else:
        _at_minute(monkeypatch, "2026-12-04_00-00")
        recorder.start(folder, 48000)

    def no_ffmpeg(*args, **kwargs):
        pytest.fail("ffmpeg started during recording or finalisation")

    monkeypatch.setattr(set_video.subprocess, "Popen", no_ffmpeg)
    response = client.get(f"/api/recordings/files/{source.name}/envelope")
    assert response.status_code == 409 and response.json()["detail"] == (set_video.FINISHING if closing else set_video.RECORDING)


def _small_pieces(monkeypatch):
    monkeypatch.setattr(set_video, "VIDEO_W", 64)
    monkeypatch.setattr(set_video, "VIDEO_H", 36)


def _fake_render(monkeypatch, script: str, *, stage: str = "piece_command"):
    """Drive the real progress reader and reaper with a process controlled by the test."""
    monkeypatch.setattr(set_video, "video_codec", lambda _: ["-c:v", "libx264"])
    if stage == "piece_command":
        monkeypatch.setattr(set_video, stage, lambda ffmpeg, target, *args, **kw: [
            "/bin/sh", "-c", script.format(target=target)])
    else:
        monkeypatch.setattr(set_video, stage, lambda ffmpeg, timeline, source, target, *args, **kw: [
            "/bin/sh", "-c", script.format(target=target)])


@needs_ffmpeg
def test_the_route_stops_a_running_render(client, tmp_path, monkeypatch):
    folder = tmp_path / "out"
    source = _fake_wav(folder, "Σετ.wav", 600, None)
    _fake_render(monkeypatch, "echo out_time_us=1000000; exec sleep 30")
    assert client.get("/api/recordings/video").json() == {"state": "idle"}
    response = client.post(f"/api/recordings/files/{source.name}/video", content=_png())
    assert response.status_code == 200 and response.json()["state"] == "running", response.text
    assert response.json()["phase"] == "pieces"

    def status_when_progress():
        running = client.get("/api/recordings/video").json()
        return running if running["done_seconds"] else None

    running = _wait_for(status_when_progress)
    assert running["phase"] == "pieces" and running["share"] == pytest.approx(set_video.FRAMERATE / set_video.STILL_FRAMES)
    assert not list(folder.glob("*.part.mp4"))
    stopped = client.delete("/api/recordings/video")
    assert stopped.status_code == 200 and stopped.json()["state"] == "stopped"
    assert not set_video.rendering() and not list(folder.glob("*.mp4"))


@needs_ffmpeg
def test_stop_during_assembly_reaps_a_process_that_ignores_sigterm(tmp_path, monkeypatch):
    folder = tmp_path / "out"
    source = _wav(folder, "Σετ.wav", 6)
    _small_pieces(monkeypatch)
    monkeypatch.setattr(set_video, "KILL_AFTER_S", 0.3)
    _fake_render(monkeypatch, "trap '' TERM; echo out_time_us=1000000; : > '{target}'; exec sleep 30",
                 stage="mux_command")
    set_video.start(folder, source.name, _png(), FFMPEG, FFPROBE)
    (partial,) = _wait_for(lambda: list(folder.glob("*.part.mp4")))
    assert partial.name.startswith(".cratemind-set-video-")
    _wait_for(lambda: set_video.status()["done_seconds"] == 1.0)
    running = set_video.status()
    assert running["phase"] == "video" and running["share"] == pytest.approx(1 / 6)
    assert running["expected_bytes"] > 0
    began = time.monotonic()
    stopped = set_video.stop()
    assert stopped["state"] == "stopped" and stopped["message"] is None
    assert time.monotonic() - began < 5 and not list(folder.glob("*.mp4"))


def test_a_stalled_ffmpeg_ends_the_render(tmp_path, monkeypatch):
    source = _fake_wav(tmp_path, "Σετ.wav", 60, None)
    monkeypatch.setattr(set_video, "STALL_S", 1)
    _fake_render(monkeypatch, "echo out_time_us=1000000; exec sleep 30")
    set_video.start(tmp_path, source.name, _png(), "/usr/bin/true", "/usr/bin/true")
    done = _wait(20)
    assert done["state"] == "failed" and done["message"] == set_video.STALLED
    assert not list(tmp_path.glob("*.mp4"))


def test_any_failure_ends_the_job_and_odd_progress_is_ignored(tmp_path, monkeypatch):
    source = _fake_wav(tmp_path, "Σετ.wav", 60, None)
    _fake_render(monkeypatch, "echo out_time_us=--5; echo out_time_us=١٢; echo out_time_us=2000000; exit 1")
    set_video.start(tmp_path, source.name, _png(), "/usr/bin/true", "/usr/bin/true")
    done = _wait(20)
    assert done["state"] == "failed" and done["message"] == set_video.FAILED and done["done_seconds"] == 2.0

    def broken(*args, **kwargs):
        raise ValueError("not a RecordingError")

    monkeypatch.setattr(set_video, "piece_command", broken)
    set_video.start(tmp_path, source.name, _png(), "/usr/bin/true", "/usr/bin/true")
    done = _wait(20)
    assert done["state"] == "failed" and done["message"] == set_video.FAILED and not set_video.rendering()


def test_a_failed_render_says_why_in_the_log(tmp_path, monkeypatch, caplog):
    source = _fake_wav(tmp_path, "Σετ.wav", 60, None)
    _fake_render(monkeypatch, "echo out_time_us=1000000; echo 'No space left on device' >&2; exit 1")
    set_video.start(tmp_path, source.name, _png(), "/usr/bin/true", "/usr/bin/true")
    assert _wait(20)["message"] == set_video.FAILED
    assert "set_video_ffmpeg_failed" in caplog.text and "No space left on device" in caplog.text

    def broken(*args, **kwargs):
        raise ValueError("not a RecordingError")

    caplog.clear()
    monkeypatch.setattr(set_video, "piece_command", broken)
    set_video.start(tmp_path, source.name, _png(), "/usr/bin/true", "/usr/bin/true")
    assert _wait(20)["message"] == set_video.FAILED
    assert "set_video_failed" in caplog.text and "not a RecordingError" in caplog.text

    caplog.clear()  # a stop is his own doing, and a stall has its own message: neither is a fault to log
    _fake_render(monkeypatch, "echo out_time_us=1000000; exec sleep 30")
    set_video.start(tmp_path, source.name, _png(), "/usr/bin/true", "/usr/bin/true")
    _wait_for(lambda: set_video.status()["done_seconds"] == 1.0)
    assert set_video.stop()["state"] == "stopped" and "set_video" not in caplog.text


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
        raise PermissionError("this disk has no links")

    monkeypatch.setattr(os, "link", no_links)
    partial.write_bytes(b"second")
    (tmp_path / "w.mp4").symlink_to(tmp_path / "nowhere.mp4")
    assert set_video._place(partial, tmp_path / "w.mp4") is False and partial.exists()
    assert set_video._place(partial, tmp_path / "x.mp4") and (tmp_path / "x.mp4").read_bytes() == b"second"
    assert target.read_bytes() == b"video"


def test_video_stems_fit_even_with_a_retry_suffix(tmp_path):
    source = _fake_wav(tmp_path, "α" * 123 + ".wav", 60, None)
    for n, suffix in [(1, "-youtube.mp4"), (2, "-youtube-2.mp4"), (99, "-youtube-99.mp4")]:
        name = set_video.video_name(source, n)
        assert name.endswith(suffix) and len(name.encode("utf-8")) <= 255
        assert source.stem.startswith(name.removesuffix(suffix))
        target = tmp_path / name
        target.touch()
    assert set_video._free_name(tmp_path, source) == set_video.video_name(source, 3)


def test_refused_while_recording_while_busy_and_with_a_bad_image(tmp_path, monkeypatch):
    source = _fake_wav(tmp_path, "Σετ.wav", 60, None)
    _fake_render(monkeypatch, "exec sleep 30")
    with pytest.raises(recorder.RecordingError) as error:
        set_video.start(tmp_path, source.name, b"GIF89a....", "/usr/bin/true", "/usr/bin/true")
    assert error.value.status == 422
    _at_minute(monkeypatch, "2026-12-03_00-00")
    recorder.start(tmp_path, 48000)
    with pytest.raises(recorder.RecordingError) as error:
        set_video.start(tmp_path, source.name, _png(), "/usr/bin/true", "/usr/bin/true")
    assert error.value.status == 409 and error.value.detail == set_video.RECORDING
    recorder.shutdown()
    with pytest.raises(recorder.RecordingError) as error:
        set_video.start(tmp_path, source.name, _png(), None, None)
    assert error.value.detail == set_video.NO_FFMPEG
    monkeypatch.setattr(recorder, "_finishing", 1)
    with pytest.raises(recorder.RecordingError) as error:
        set_video.start(tmp_path, source.name, _png(), "/usr/bin/true", "/usr/bin/true")
    assert error.value.status == 409 and error.value.detail == set_video.FINISHING
    monkeypatch.setattr(recorder, "_finishing", 0)
    set_video.start(tmp_path, source.name, _png(), "/usr/bin/true", "/usr/bin/true")
    with pytest.raises(recorder.RecordingError) as error:
        set_video.start(tmp_path, source.name, _png(), "/usr/bin/true", "/usr/bin/true")
    assert error.value.status == 409 and error.value.detail == set_video.BUSY
    from app.desktop_runtime import native_actions

    assert native_actions._work_running() is True


@needs_ffmpeg
def test_unreadable_audio_has_no_usable_duration(client, tmp_path, monkeypatch):
    path = tmp_path / "out" / "Broken.m4a"
    path.parent.mkdir(exist_ok=True)
    path.write_bytes(b"no audio")
    _fake_render(monkeypatch, "exit 0")
    result = client.post(f"/api/recordings/files/{path.name}/video", content=_png())
    assert result.status_code in {409, 422} and "διάρκεια" in result.json()["detail"]
    assert client.get("/api/recordings/video").json() == {"state": "idle"}
    assert not list(path.parent.glob("*.mp4"))


def test_a_video_that_would_crowd_out_a_recording_is_refused(tmp_path, monkeypatch):
    source = _fake_wav(tmp_path, "Σετ.wav", 3 * 3600, None)
    _fake_render(monkeypatch, "exec sleep 30")
    available = recorder.MIN_FREE_TO_START + (3 * 3600 * 320_000 // 8) - 1
    monkeypatch.setattr(recorder, "_free_bytes", lambda _folder: available)
    with pytest.raises(recorder.RecordingError) as error:
        set_video.start(tmp_path, source.name, _png(), "/usr/bin/true", "/usr/bin/true")
    assert error.value.status == 409 and error.value.detail.startswith("Δεν υπάρχει αρκετός χώρος")
    assert not set_video.rendering() and not list(tmp_path.glob("*.mp4"))


@needs_ffmpeg
def test_room_is_checked_again_after_encoding_before_creating_a_partial(tmp_path, monkeypatch):
    source = _wav(tmp_path, "Σετ.wav", 1)
    _small_pieces(monkeypatch)
    available = iter((10 * 1024**3, recorder.MIN_FREE_TO_START))
    monkeypatch.setattr(recorder, "_free_bytes", lambda _folder: next(available))

    def no_mux(*args, **kwargs):
        pytest.fail("assembly started despite running out of disk room")

    monkeypatch.setattr(set_video, "mux_command", no_mux)
    set_video.start(tmp_path, source.name, _png(), FFMPEG, FFPROBE)
    done = _wait()
    assert done["state"] == "failed" and done["message"].startswith("Δεν υπάρχει αρκετός χώρος")
    assert list(tmp_path.iterdir()) == [source]


def test_stale_uuid_parts_are_deleted_but_unrelated_parts_and_links_are_kept(tmp_path, monkeypatch):
    source = _fake_wav(tmp_path, "CrateMind-recording-2026-12-03_22-00.wav", 60, None)
    old = time.time() - set_video.STALL_S - 60

    def part(letter):
        return tmp_path / (".cratemind-set-video-" + letter * 32 + ".part.mp4")

    stale, fresh, linked = part("a"), part("b"), part("c")
    others = [tmp_path / (source.stem + "-youtube.part.mp4"), part("G")]
    for path in [stale, fresh, *others]:
        path.touch()
    for path in [stale, *others]:
        os.utime(path, (old, old))
    linked.symlink_to(others[0])
    os.utime(linked, (old, old), follow_symlinks=False)
    _fake_render(monkeypatch, "exec sleep 30")
    started = set_video.start(tmp_path, source.name, _png(), "/usr/bin/true", "/usr/bin/true")
    assert started["output"] == source.stem + "-youtube.mp4"
    assert not stale.exists() and all(path.exists() for path in [fresh, linked, *others])


def _post_art(client, path: Path) -> str:
    posted = client.post("/api/recordings/art", params={"name": path.name}, content=path.read_bytes())
    assert posted.status_code == 200, posted.text
    return posted.json()["id"]


def _ground_loop(client, tmp_path) -> str:
    path = tmp_path / "synthetic.mp4"
    _ffmpeg("-f", "lavfi", "-i", "testsrc2=s=64x36:r=60:d=0.3", "-c:v", "libx264", "-pix_fmt", "yuv420p", path)
    return _post_art(client, path)


def _corner_loop(client, tmp_path) -> str:
    # Vary the frame delays explicitly. A GIF's nominal fps alone cannot recover its playable length.
    path = tmp_path / "synthetic.gif"
    (tmp_path / "first.png").write_bytes(_png(24, 16, b"\xe0\x00\x20\xff"))
    (tmp_path / "second.png").write_bytes(_png(24, 16, b"\x00\x20\xe0\xff"))
    images = tmp_path / "gif.ffconcat"
    images.write_text("ffconcat version 1.0\nfile first.png\nduration 0.08\nfile second.png\n")
    _ffmpeg("-f", "concat", "-i", images, "-fps_mode", "vfr", "-final_delay", "15", path)
    delays = [packet["duration"] for packet in _probe(path, "-show_packets")["packets"]]
    assert len(delays) == 2 and len(set(delays)) == 2
    return _post_art(client, path)


def _anim_layers(opaque=False):
    back = _png(64, 36, b"\x20\x30\x40\xff" if opaque else b"\0\0\0\0")
    front = _png(64, 36, b"\0\0\0\0")
    return {"back": ("back.png", back, "image/png"), "front": ("front.png", front, "image/png")}


@pytest.mark.parametrize("variant", ["ground", "corner", "both"])
@needs_ffmpeg
def test_short_animated_renders_reach_both_joins(client, tmp_path, monkeypatch, record_property, variant):
    _small_pieces(monkeypatch)
    monkeypatch.setattr(set_video, "INTRO_FRAMES", 13)
    original_plan = set_video.loop_plan
    monkeypatch.setattr(set_video, "loop_plan", lambda total_frames, ground_frames, box_frames, every: original_plan(
        total_frames, ground_frames, box_frames, every=1))
    layers = _anim_layers(opaque=variant == "corner")
    fields = {}
    if variant in {"ground", "both"}:
        fields.update(ground=_ground_loop(client, tmp_path), every="120")
    if variant in {"corner", "both"}:
        fields.update(box=_corner_loop(client, tmp_path), box_rect="30,2,32,32")
    seconds = 1.241
    source = _aac(tmp_path / "out", "Συνθετικό σετ.m4a", seconds)
    start = time.monotonic()
    posted = client.post(f"/api/recordings/files/{source.name}/video", files=layers, data=fields)
    assert posted.status_code == 200, posted.text
    done = _wait()
    elapsed = time.monotonic() - start
    assert done["state"] == "done", done
    out = source.parent / done["output"]
    record_property(f"{variant}_render_seconds", round(elapsed, 3))
    record_property(f"{variant}_mp4_bytes", out.stat().st_size)
    _assert_video(out, (64, 36), seconds, audio_tolerance=0.001)
    assert _audio_packets(source) == _audio_packets(out)
    packets = _probe(out, "-select_streams", "v:0", "-show_packets")["packets"]
    keys = {index for index, packet in enumerate(packets) if "K" in packet["flags"]}
    assert ({0} if variant == "corner" else {0, 9, 13, 30}) <= keys
    if variant != "ground":
        # A pixel in the corner changes from red to blue within the still stretch, including with a ground loop.
        sample = subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-i", str(out), "-an",
                                 "-vf", "crop=2:2:40:18,format=rgb24", "-f", "rawvideo", "-"],
                                capture_output=True, check=True, timeout=20).stdout
        colour_difference = [sample[i] - sample[i + 2] for i in range(13 * 12, 30 * 12, 12)]
        assert min(colour_difference) < -80 and max(colour_difference) > 80


@needs_ffmpeg
def test_4_5_hour_tiny_assembly_keeps_all_video_timestamps_and_the_audio_endpoint(client, tmp_path, monkeypatch, record_property):
    _small_pieces(monkeypatch)
    seconds = 4.5 * 3600 + 0.241
    source = _aac(tmp_path / "out", "Long synthetic set.m4a", seconds, quiet=True)
    fields = {"ground": _ground_loop(client, tmp_path), "every": "300", "box": _corner_loop(client, tmp_path),
              "box_rect": "30,2,32,32"}
    began = time.monotonic()
    posted = client.post(f"/api/recordings/files/{source.name}/video", files=_anim_layers(), data=fields)
    assert posted.status_code == 200, posted.text
    done = _wait(120)
    assert done["state"] == "done", done
    out = source.parent / done["output"]
    record_property("long_render_seconds", round(time.monotonic() - began, 3))
    record_property("long_mp4_bytes", out.stat().st_size)
    _assert_video(out, (64, 36), seconds, audio_tolerance=0.001)
    assert _audio_packets(source) == _audio_packets(out)


@pytest.mark.parametrize("mismatch", ["avcc", "keyframe", "timestamp"])
@needs_ffmpeg
def test_encoded_piece_validation_rejects_an_incompatible_element(tmp_path, monkeypatch, mismatch):
    _small_pieces(monkeypatch)
    still = tmp_path / "still.png"
    still.write_bytes(_png())
    first, second = tmp_path / "A.mp4", tmp_path / "S.mp4"
    for target in (first, second):
        command = set_video.piece_command(FFMPEG, target, set_video.video_codec(FFMPEG), 13, still=still)
        subprocess.run(command, check=True, stdout=subprocess.DEVNULL, timeout=30)
    pieces = {first: 13, second: 13}
    set_video.validate_pieces(FFPROBE, pieces)
    original_probe = set_video._probe

    def broken_probe(ffprobe, path, args, input_args=None):
        data = original_probe(ffprobe, path, args, input_args)
        if path == second:
            if mismatch == "avcc" and "streams" in data:
                data["streams"][0]["extradata"] += "00"
            if "packets" in data:
                if mismatch == "keyframe":
                    data["packets"][0]["flags"] = "___"
                if mismatch == "timestamp":
                    data["packets"][2]["dts"] -= 1
        return data

    monkeypatch.setattr(set_video, "_probe", broken_probe)
    with pytest.raises(recorder.RecordingError) as error:
        set_video.validate_pieces(FFPROBE, pieces)
    assert error.value.status == 409 and error.value.detail == set_video.BAD_PIECES


@needs_ffmpeg
def test_a_large_still_and_an_empty_body_are_refused_before_render(client, tmp_path, monkeypatch):
    folder = tmp_path / "out"
    source = _fake_wav(folder, "Σετ.wav", 60, None)
    url = f"/api/recordings/files/{source.name}/video"
    _fake_render(monkeypatch, "exit 1")
    empty = client.post(url)
    assert empty.status_code == 422 and "εικόνα" in empty.json()["detail"]
    assert client.post(url, content=_png(8193, 1)).status_code == 422
    assert client.get("/api/recordings/video").json() == {"state": "idle"}
    assert list(folder.iterdir()) == [source]


def _multipart(fields, boundary="fixture") -> bytes:
    parts = []
    for field, value in fields:
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{field}"\r\n\r\n'.encode() + value + b"\r\n")
    return b"".join(parts) + f"--{boundary}--\r\n".encode()


@pytest.mark.parametrize("fields", [
    [("ground", b"a" * 16)],  # missing interval
    [("ground", b"a" * 16), ("every", b"30")],
    [("box", b"a" * 16)],  # missing rectangle
    [("box", b"a" * 16), ("box_rect", b"0,0,foo,32")],
    [("box", b"not-an-id"), ("box_rect", b"0,0,32,32")],
    [("ghost", b"x")],
    [("ground", b"a" * 16), ("ground", b"b" * 16), ("every", b"120")],
    [("front", b"extra")],
])
def test_malformed_multipart_fields_are_refused(client, tmp_path, fields):
    source = _fake_wav(tmp_path / "out", "Σετ.wav", 60, None)
    data = _multipart([("back", _png()), ("front", _png()), *fields])
    url = f"/api/recordings/files/{source.name}/video"
    response = client.post(url, content=data, headers={"content-type": "multipart/form-data; boundary=fixture"})
    assert response.status_code == 422 and "βίντεο" in response.json()["detail"]
    assert client.get("/api/recordings/video").json() == {"state": "idle"}


@needs_ffmpeg
def test_a_still_art_id_cannot_be_used_as_an_animation(client, tmp_path, monkeypatch):
    _small_pieces(monkeypatch)
    source = _fake_wav(tmp_path / "out", "Σετ.wav", 60, None)
    still = tmp_path / "fixture.png"
    still.write_bytes(_png())
    image = _post_art(client, still)
    response = client.post(f"/api/recordings/files/{source.name}/video", files=_anim_layers(),
                           data={"ground": image, "every": "300"})
    assert response.status_code == 422 and isinstance(response.json()["detail"], str)
    assert client.get("/api/recordings/video").json() == {"state": "idle"}


@pytest.mark.parametrize("claimed_length", [None, "1"])
@pytest.mark.parametrize("bound", ["raw", "image part", "scalar", "aggregate"])
def test_video_upload_checks_the_body_even_without_a_trustworthy_content_length(client, tmp_path, monkeypatch,
                                                                              bound, claimed_length):
    from app.api import recordings

    source = _fake_wav(tmp_path / "out", "Σετ.wav", 60, None)
    route = f"/api/recordings/files/{source.name}/video"
    headers = {"content-length": claimed_length} if claimed_length else {}
    if bound == "raw":
        monkeypatch.setattr(set_video, "MAX_IMAGE_BYTES", 30)
        body = _png()
    else:
        headers["content-type"] = "multipart/form-data; boundary=fixture"
        choices = [("back", _png()), ("front", _png()), ("ground", b"a" * 16), ("every", b"300")]
        if bound == "image part":
            monkeypatch.setattr(set_video, "MAX_IMAGE_BYTES", 30)
        if bound == "scalar":
            monkeypatch.setattr(recordings, "MAX_VIDEO_FIELD_BYTES", 12)
        body = _multipart(choices)
        if bound == "aggregate":
            monkeypatch.setattr(recordings, "MAX_VIDEO_MULTIPART_BYTES", len(body) - 1)
    chunks = (body[at:at + 19] for at in range(0, len(body), 19))
    result = client.post(route, content=chunks, headers=headers)
    assert result.status_code == 413 and isinstance(result.json()["detail"], str), result.text
    assert list(source.parent.iterdir()) == [source]
    assert client.get("/api/recordings/video").json() == {"state": "idle"}


def test_upload_checks_declared_size_and_a_truncated_form(client, tmp_path):
    source = _fake_wav(tmp_path / "out", "Σετ.wav", 60, None)
    route = f"/api/recordings/files/{source.name}/video"
    too_large = client.post(route, content=_png(), headers={"content-length": str(set_video.MAX_IMAGE_BYTES + 1)})
    assert too_large.status_code == 413
    data = _multipart([("back", _png()), ("front", _png()), ("ground", b"a" * 16), ("every", b"300")])
    truncated = client.post(route, content=data[:-17], headers={"content-type": "multipart/form-data; boundary=fixture"})
    assert truncated.status_code == 422
