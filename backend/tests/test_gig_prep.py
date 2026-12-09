"""«Προετοιμασία gig»: the set checklist's data and «Αντιγραφή σε φάκελο / USB».

Every file here is made under tmp_path: small byte strings standing in for audio (nothing decodes them). No real
music file, library or djay file is opened. The rules the page reads from this data (mix readiness, key, BPM) are
tested in frontend/tests/gigPrep.test.ts.
"""
from __future__ import annotations

import hashlib
import json
import os
import threading
import unicodedata
from pathlib import Path

import pytest
from sqlmodel import Session

from app.models import DJSet, SetTrack, Track, TrackBeatgrid, TrackCue, TrackDJProfile, TrackDownbeat, TrackStructure
from app.services import gig_copy
from app.services.gig_copy import NAME_UNITS, _units, file_names, folder_name, safe_part


def _snapshot(path: Path) -> tuple[bytes, int, int, int]:
    stat = path.stat()
    return path.read_bytes(), stat.st_size, stat.st_mtime_ns, stat.st_ino


def _library(tmp_path: Path, n: int = 3, size: int = 3000) -> list[Path]:
    lib = tmp_path / "lib"
    lib.mkdir(exist_ok=True)
    files = []
    for i in range(n):
        path = lib / f"t{i}.mp3"
        path.write_bytes(os.urandom(size + i))
        files.append(path)
    return files


def _set(files: list[Path | str], *, title: str = "Νύχτα", names=None) -> tuple[int, list[int]]:
    from app.db import get_engine

    with Session(get_engine()) as s:
        dj_set = DJSet(title=title)
        s.add(dj_set)
        tracks = []
        for i, path in enumerate(files):
            artist, track_title = (names[i] if names else (f"Artist {i}", f"Title {i}"))
            track = Track(absolute_path=str(path), file_name=Path(path).name, artist=artist, title=track_title,
                          duration=300 + i)
            s.add(track)
            tracks.append(track)
        s.commit()
        for i, track in enumerate(tracks):
            s.add(SetTrack(set_id=dj_set.id, track_id=track.id, position=i * 2))
        s.commit()
        return dj_set.id, [t.id for t in tracks]


# ---- the checklist's data -----------------------------------------------------------------------------------------

def test_the_check_reads_files_grids_downbeats_structures_and_cues_in_set_order(client, tmp_path):
    files = _library(tmp_path, 2)
    set_id, ids = _set([files[0], tmp_path / "lib" / "gone.mp3", files[1]])
    from app.db import get_engine

    with Session(get_engine()) as s:
        s.add(TrackBeatgrid(track_id=ids[0], source="cratemind", source_uuid="x", bpm=145.0, straight=True,
                            anchor_s=0.1, confidence=0.9, downbeat_confidence=0.4, source_version=99))
        s.add(TrackBeatgrid(track_id=ids[2], source="cratemind", source_uuid="x", bpm=None, straight=True,
                            anchor_s=None, confidence=None))  # measured, no grid
        s.add(TrackDownbeat(track_id=ids[0], downbeat_s=0.5))
        s.add(TrackStructure(track_id=ids[0], version=4, quality=0.8, data=json.dumps(
            {"sections": [{"start_s": 0, "beats": 64, "bass": True, "level": 1.0}], "phrases": [0.1]})))
        s.add(TrackCue(track_id=ids[0], position_ms=1000, kind="cue"))
        s.add(TrackCue(track_id=ids[0], position_ms=2000, kind="entry"))
        s.add(TrackDJProfile(track_id=ids[1], personal_status="avoid"))
        s.add(TrackDJProfile(track_id=ids[2], personal_status="approved", crowd_risk="risky"))
        s.commit()
    before = [_snapshot(path) for path in files]
    body = client.get(f"/api/sets/{set_id}/gig-check").json()
    assert [row["position"] for row in body["rows"]] == [0, 2, 4]
    assert [row["file"] for row in body["rows"]] == ["ok", "missing", "ok"]
    first, gone, last = body["rows"]
    assert first["measured"] is True and first["beatgrid"]["bpm"] == 145.0 and first["beatgrid"]["phrases"] == [0.1]
    assert first["downbeat_s"] == 0.5 and first["structure"]["quality"] == 0.8 and first["structure"]["sections"]
    assert first["cues"] == 2 and first["profile"] is None and first["floor_risk"] is False
    assert gone["measured"] is False and gone["beatgrid"] is None and gone["structure"] is None and gone["cues"] == 0
    assert gone["profile"]["personal_status"] == "avoid"
    assert last["measured"] is True and last["beatgrid"] is None and last["floor_risk"] is True
    assert first["track"]["id"] == ids[0] and first["track"]["title"] == "Title 0"
    assert body["total_duration"] == 300 + 301 + 302 and body["title"] == "Νύχτα"
    assert isinstance(body["transition_warnings"], list)
    assert [_snapshot(path) for path in files] == before  # read, never touched
    assert client.get("/api/sets/999/gig-check").status_code == 404


def test_an_unreadable_file_and_a_folder_are_told_apart_from_a_missing_one(client, tmp_path):
    if os.name != "posix" or os.geteuid() == 0:
        pytest.skip("UNKNOWN: file permissions cannot be taken away here (not POSIX, or running as root)")
    files = _library(tmp_path, 1)
    folder = tmp_path / "lib" / "dir.mp3"
    folder.mkdir()
    files[0].chmod(0o000)
    try:
        set_id, _ = _set([files[0], folder])
        assert [row["file"] for row in client.get(f"/api/sets/{set_id}/gig-check").json()["rows"]] == [
            "unreadable", "unreadable"]
    finally:
        files[0].chmod(0o644)


# ---- names ------------------------------------------------------------------------------------------------------

def test_names_lose_reserved_characters_control_characters_and_edge_dots():
    assert safe_part('AC/DC: Live? <*> "best" | mix\\') == "AC-DC- Live () 'best' - mix-"
    assert safe_part("  ..Hidden  name.. ") == "Hidden name"
    assert safe_part("tab\there\nnew\x00line") == "tab here new line"
    assert safe_part("???") == "Χωρίς τίτλο"
    assert safe_part("con") == "_con" and safe_part("LPT1.mp3") == "_LPT1.mp3" and safe_part("Console") == "Console"


def test_greek_names_come_out_nfc_whatever_the_tags_held():
    nfd = unicodedata.normalize("NFD", "Ψυχεδέλεια - Ταξίδι")
    assert nfd != unicodedata.normalize("NFC", nfd)
    assert safe_part(nfd) == unicodedata.normalize("NFC", "Ψυχεδέλεια - Ταξίδι")


def test_long_names_are_cut_by_utf16_units_without_splitting_a_character():
    name = safe_part("𝄞" * 200)  # four bytes, two UTF-16 units each
    assert _units(name) <= NAME_UNITS and name == "𝄞" * (NAME_UNITS // 2)
    decomposed = "e" + "́" * 3
    assert not unicodedata.combining(safe_part(("a" * 119) + decomposed)[-1])
    long = file_names([("A" * 300, "B" * 300, "x.flac", ".FLAC")], numbered=True)[0]
    assert long.startswith("01 - AAAA") and long.endswith(".flac") and _units(long) <= NAME_UNITS


def test_file_names_are_numbered_in_set_order_and_unique_without_regard_to_case():
    names = file_names([("Art", "Same", "a.mp3", ".mp3"), ("art", "same", "b.mp3", ".MP3"),
                        (None, None, "Raw File.wav", ".wav")], numbered=False)
    assert names == ["Art - Same.mp3", "art - same (2).mp3", "Άγνωστος καλλιτέχνης - Raw File.wav"]
    numbered = file_names([("A", "T", "a.mp3", ".mp3")] * 12, numbered=True)
    assert numbered[0] == "01 - A - T.mp3" and numbered[11] == "12 - A - T.mp3"
    assert len(set(n.casefold() for n in numbered)) == 12  # a number makes each unique
    # The set's own places: a missing second row leaves a gap, so «03» is the third row as in the tracklist.
    assert file_names([("A", "T", "a", ".mp3"), ("B", "U", "b", ".mp3")], True, places=[1, 3], total=120) == [
        "001 - A - T.mp3", "003 - B - U.mp3"]
    assert file_names([("A", "T", "a", "")], numbered=False) == ["A - T"]


def test_the_folder_is_the_set_title_and_the_day():
    from datetime import date

    assert folder_name("Goa / Night: 1", 3, date(2026, 12, 9)) == "Goa - Night- 1 2026-12-09"
    assert folder_name("", 3, date(2026, 12, 9)) == "Set 3 2026-12-09"


# ---- the copy ---------------------------------------------------------------------------------------------------

def _wait(client) -> dict:
    gig_copy.join(30)
    return client.get("/api/gig-copy").json()["job"]


def test_a_copy_makes_a_new_folder_with_verified_files_a_playlist_and_a_tracklist(client, tmp_path):
    files = _library(tmp_path, 3)
    set_id, _ = _set([files[2], tmp_path / "lib" / "gone.mp3", files[0], files[1]], title="Πρωινό set",
                     names=[("Β", "Τρία"), ("X", "Gone"), ("Α", "Ένα"), ("Γ", "Δύο")])
    before = [_snapshot(path) for path in files]
    plan = client.get(f"/api/sets/{set_id}/gig-copy/plan").json()
    out = Path(plan["parent"])
    assert out == (tmp_path / "out").resolve()
    assert [item["state"] for item in plan["items"]] == ["ok", "missing", "ok", "ok"]
    assert [item["name"] for item in plan["items"]] == ["01 - Β - Τρία.mp3", None, "03 - Α - Ένα.mp3", "04 - Γ - Δύο.mp3"]
    assert plan["total_bytes"] == sum(f.stat().st_size for f in files) and plan["enough"] is True
    assert not any(out.iterdir()) if out.exists() else True  # the plan writes nothing

    started = client.post(f"/api/sets/{set_id}/gig-copy", json={"destination": "export", "numbered": True})
    assert started.status_code == 200, started.text
    job = _wait(client)
    assert job["state"] == "done" and job["done_files"] == 3 and job["skipped"] == 1
    assert job["done_bytes"] == job["work_bytes"] == 2 * plan["total_bytes"]
    folder = Path(job["folder"])
    assert folder.parent == out and folder.name.startswith("Πρωινό set ")
    listing = sorted(p.name for p in folder.iterdir())
    assert listing == ["01 - Β - Τρία.mp3", "03 - Α - Ένα.mp3", "04 - Γ - Δύο.mp3", "tracklist.txt", "Πρωινό set.m3u8"]
    for name, source in zip(listing[:3], [files[2], files[0], files[1]]):
        assert hashlib.sha256((folder / name).read_bytes()).digest() == hashlib.sha256(source.read_bytes()).digest()
    playlist = (folder / "Πρωινό set.m3u8").read_text(encoding="utf-8").splitlines()
    assert playlist[0] == "#EXTM3U" and playlist[3] == "01 - Β - Τρία.mp3"
    assert not any(line.startswith("/") for line in playlist)  # relative paths only
    tracklist = (folder / "tracklist.txt").read_text(encoding="utf-8")
    assert "02. X - Gone  (δεν αντιγράφηκε)" in tracklist and "4 κομμάτια" in tracklist
    assert [_snapshot(path) for path in files] == before  # sources untouched

    # A second copy never reuses or overwrites the first folder.
    client.post(f"/api/sets/{set_id}/gig-copy", json={"destination": "export", "numbered": False})
    second = _wait(client)
    assert second["state"] == "done" and Path(second["folder"]).name.endswith(" (2)")
    assert sorted(p.name for p in folder.iterdir()) == listing
    assert "Β - Τρία.mp3" in os.listdir(second["folder"])


def test_a_copy_never_overwrites_an_existing_file(tmp_path):
    source = tmp_path / "a.mp3"
    source.write_bytes(b"x" * 100)
    dest = tmp_path / "dest.mp3"
    dest.write_bytes(b"mine")
    with pytest.raises(gig_copy.GigCopyError):
        gig_copy.copy_verified(source, dest, threading.Event(), lambda n: None)
    assert dest.read_bytes() == b"mine" and not (tmp_path / "dest.mp3.part").exists()
    other = tmp_path / "other.mp3.part"  # a `.part` this copy did not make is never removed
    other.write_bytes(b"theirs")
    with pytest.raises(gig_copy.GigCopyError):
        gig_copy.copy_verified(source, tmp_path / "other.mp3", threading.Event(), lambda n: None)
    assert other.read_bytes() == b"theirs" and not (tmp_path / "other.mp3").exists()


def test_a_copy_that_does_not_read_back_equal_is_refused_and_leaves_nothing(tmp_path, monkeypatch):
    source = tmp_path / "a.mp3"
    source.write_bytes(os.urandom(5000))
    real_read = os.read
    calls = {"n": 0}

    def corrupt(fd, n):
        data = real_read(fd, n)
        calls["n"] += 1
        return data[:-1] + b"\x00" if calls["n"] == 3 and data else data  # the read-back's first chunk

    monkeypatch.setattr(gig_copy.os, "read", corrupt)
    with pytest.raises(gig_copy.GigCopyError) as raised:
        gig_copy.copy_verified(source, tmp_path / "copy.mp3", threading.Event(), lambda n: None)
    assert "δεν ταιριάζει" in raised.value.detail
    assert sorted(p.name for p in tmp_path.iterdir()) == ["a.mp3"]


def test_a_stopped_copy_keeps_finished_files_and_removes_only_its_part_file(client, tmp_path, monkeypatch):
    files = _library(tmp_path, 3, size=3 * gig_copy.CHUNK)
    set_id, _ = _set(files)
    before = [_snapshot(path) for path in files]
    gate = threading.Event()
    real = gig_copy.copy_verified
    seen = []

    def slow(source, dest, stop, progress):
        seen.append(dest.name)
        if len(seen) == 2:
            gate.wait(10)  # the stop arrives while the second file is about to copy
        return real(source, dest, stop, progress)

    monkeypatch.setattr(gig_copy, "copy_verified", slow)
    client.post(f"/api/sets/{set_id}/gig-copy", json={"destination": "export"})
    while len(seen) < 2:
        threading.Event().wait(0.01)
    assert client.post("/api/gig-copy/stop").json()["job"]["state"] == "running"
    gate.set()
    job = _wait(client)
    assert job["state"] == "stopped" and job["done_files"] == 1
    assert sorted(os.listdir(job["folder"])) == [seen[0]]  # no .part, no playlist, no tracklist
    assert [_snapshot(path) for path in files] == before


def test_one_copy_at_a_time(client, tmp_path, monkeypatch):
    files = _library(tmp_path, 1)
    set_id, _ = _set(files)
    gate = threading.Event()
    real = gig_copy.copy_verified
    monkeypatch.setattr(gig_copy, "copy_verified", lambda *a: (gate.wait(10), real(*a)))
    assert client.post(f"/api/sets/{set_id}/gig-copy", json={}).status_code == 200
    busy = client.post(f"/api/sets/{set_id}/gig-copy", json={})
    assert busy.status_code == 409 and busy.json()["detail"] == gig_copy.BUSY
    gate.set()
    assert _wait(client)["state"] == "done"


def test_no_room_and_nothing_to_copy_are_refused_before_any_folder_is_made(client, tmp_path, monkeypatch):
    files = _library(tmp_path, 1)
    set_id, _ = _set(files)
    empty_id, _ = _set([tmp_path / "lib" / "gone.mp3"])
    out = tmp_path / "out"
    out.mkdir(exist_ok=True)
    nothing = client.post(f"/api/sets/{empty_id}/gig-copy", json={})
    assert nothing.status_code == 409 and nothing.json()["detail"] == gig_copy.NOTHING
    monkeypatch.setattr(gig_copy.shutil, "disk_usage", lambda path: type("U", (), {"free": 10})())
    assert client.get(f"/api/sets/{set_id}/gig-copy/plan").json()["enough"] is False
    full = client.post(f"/api/sets/{set_id}/gig-copy", json={})
    assert full.status_code == 409 and "χώρος" in full.json()["detail"]
    assert list(out.iterdir()) == []


class _Shell:
    def __init__(self, picked: Path | None):
        self.picked = picked

    def request(self, action, arguments, timeout_s=120):
        assert action == "pick_export_dir" and arguments == {}
        return {"canceled": self.picked is None, "value": None if self.picked is None else str(self.picked)}


def test_a_picked_folder_takes_the_copy_and_a_music_folder_is_refused(client, tmp_path):
    files = _library(tmp_path, 1)
    set_id, _ = _set(files)
    assert client.post("/api/gig-copy/pick").status_code == 501  # the web runner has no dialog
    stick = tmp_path / "USB"
    stick.mkdir()
    (stick / "theirs.txt").write_text("δικό τους")
    client.app.state.parent_protocol = _Shell(tmp_path / "lib")
    refused = client.post("/api/gig-copy/pick")
    assert refused.status_code == 422 and "μουσικής" in refused.json()["detail"]
    assert client.get(f"/api/sets/{set_id}/gig-copy/plan?destination=picked").status_code == 409  # nothing picked
    client.app.state.parent_protocol = _Shell(stick)
    assert client.post("/api/gig-copy/pick").json() == {"canceled": False, "picked": str(stick.resolve())}
    client.app.state.parent_protocol = _Shell(None)  # a cancelled dialog keeps the earlier choice
    assert client.post("/api/gig-copy/pick").json()["picked"] == str(stick.resolve())
    client.post(f"/api/sets/{set_id}/gig-copy", json={"destination": "picked"})
    job = _wait(client)
    assert job["state"] == "done" and Path(job["folder"]).parent == stick.resolve()
    assert (stick / "theirs.txt").read_text() == "δικό τους"


def test_sizes_read_as_the_frontend_writes_them():
    vectors = json.loads((Path(__file__).parent / "fixtures/twins/size_text.json").read_text(encoding="utf-8"))
    for size, text in vectors["vectors"]:
        assert gig_copy.size_text(size) == text, size
