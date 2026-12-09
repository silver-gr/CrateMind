"""«Now playing» for streams: now-playing.txt and now-playing.json in the export folder, written whole (a temporary file
renamed over the old one), at most once a second, with the names the lists show. Tracks are built by hand; no audio
file is opened."""
from __future__ import annotations

import json
import os
from pathlib import Path

import pytest
from sqlmodel import Session

from app.models import Track
from app.services import now_playing


@pytest.fixture(autouse=True)
def _fresh_rate_limit():
    now_playing.reset_rate_limit()
    yield
    now_playing.reset_rate_limit()


def _make(name: str = "a", **values) -> int:
    from app.db import get_engine

    with Session(get_engine(), expire_on_commit=False) as session:
        track = Track(absolute_path=f"/x/{name}.wav", file_name=f"{name}.wav", **values)
        session.add(track)
        session.commit()
        return track.id


def _post(client, track_id, deck="A", started_at="2026-12-09T01:02:03+02:00"):
    return client.post("/api/now-playing", json={"track_id": track_id, "deck": deck, "started_at": started_at})


def test_line_joins_artist_and_title():
    assert now_playing.line("Artist", "Title") == "Artist - Title"
    assert now_playing.line(None, "Title") == "Title"
    assert now_playing.line("  ", " Title ") == "Title"
    assert now_playing.line("Artist", "") == "Artist"
    assert now_playing.line(None, None) == ""


def test_write_replaces_whole_files_and_leaves_no_temporary(tmp_path, monkeypatch):
    (tmp_path / now_playing.TXT_FILE).write_text("old line")
    old_inode = (tmp_path / now_playing.TXT_FILE).stat().st_ino
    renames: list[tuple[Path, Path, str]] = []
    real_replace = os.replace

    def spy(src, dst):
        # At the rename the temporary file is already complete, hidden and beside its destination.
        renames.append((Path(src), Path(dst), Path(src).read_text(encoding="utf-8")))
        real_replace(src, dst)

    monkeypatch.setattr(now_playing.os, "replace", spy)
    payload = {"artist": "Άρτιστ", "title": "Τίτλος", "bpm": 145.0, "key": "8A", "deck": "B",
               "started_at": "2026-12-08T23:02:03Z"}
    assert now_playing.write(tmp_path, payload, clock=lambda: 10.0)
    assert [(src.parent, src.name.startswith("."), dst.name) for src, dst, _ in renames] == [
        (tmp_path, True, now_playing.JSON_FILE), (tmp_path, True, now_playing.TXT_FILE)]
    assert renames[1][2] == "Άρτιστ - Τίτλος"
    assert (tmp_path / now_playing.TXT_FILE).read_text(encoding="utf-8") == "Άρτιστ - Τίτλος"
    assert (tmp_path / now_playing.TXT_FILE).stat().st_ino != old_inode
    assert json.loads((tmp_path / now_playing.JSON_FILE).read_text(encoding="utf-8")) == payload
    assert sorted(p.name for p in tmp_path.iterdir()) == [now_playing.JSON_FILE, now_playing.TXT_FILE]


def test_a_failed_write_keeps_the_old_file_and_removes_its_temporary(tmp_path, monkeypatch):
    (tmp_path / now_playing.JSON_FILE).write_text("{}")

    def broken(_src, _dst):
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(now_playing.os, "replace", broken)
    with pytest.raises(OSError):
        now_playing.write(tmp_path, {"artist": "a", "title": "b"}, clock=lambda: 1.0)
    assert (tmp_path / now_playing.JSON_FILE).read_text() == "{}"
    assert [p.name for p in tmp_path.iterdir()] == [now_playing.JSON_FILE]


def test_at_most_one_write_a_second(tmp_path):
    times = iter([100.0, 100.5, 100.99, 101.0, 101.2])
    clock = lambda: next(times)  # noqa: E731
    written = [now_playing.write(tmp_path, {"artist": "a", "title": str(i)}, clock=clock) for i in range(5)]
    assert written == [True, False, False, True, False]
    assert (tmp_path / now_playing.TXT_FILE).read_text() == "a - 3"


def test_route_writes_both_files_into_the_export_folder(client, tmp_path):
    track_id = _make(artist="Some Artist", title="Some Title", bpm=145.0, key_text="Am")
    response = _post(client, track_id, deck="B")
    assert response.status_code == 200, response.text
    out = (tmp_path / "out").resolve()
    assert response.json() == {"written": True, "txt": str(out / "now-playing.txt"),
                               "json": str(out / "now-playing.json"), "line": "Some Artist - Some Title"}
    assert (out / "now-playing.txt").read_text(encoding="utf-8") == "Some Artist - Some Title"
    assert json.loads((out / "now-playing.json").read_text(encoding="utf-8")) == {
        "artist": "Some Artist", "title": "Some Title", "bpm": 145.0, "key": "8A", "deck": "B",
        "started_at": "2026-12-08T23:02:03Z"}
    # The library folder (the music) holds nothing new.
    assert not (tmp_path / "lib").exists() or list((tmp_path / "lib").iterdir()) == []


def test_route_refuses_a_second_write_within_a_second(client, tmp_path):
    first, second = _make("one", title="One"), _make("two", title="Two")
    assert _post(client, first).status_code == 200
    response = _post(client, second)
    assert response.status_code == 429 and "δευτερόλεπτο" in response.json()["detail"]
    assert (tmp_path / "out" / "now-playing.txt").read_text(encoding="utf-8") == "One"
    now_playing.reset_rate_limit()
    assert _post(client, second).status_code == 200
    assert (tmp_path / "out" / "now-playing.txt").read_text(encoding="utf-8") == "Two"


def test_route_writes_the_names_the_lists_show(client, tmp_path, monkeypatch):
    from app.services import canonical_library

    track_id = _make(artist="stored artist", title="stored title")
    monkeypatch.setattr(canonical_library, "overlay",
                        lambda rows, session=None: [{**row, "artist": "Shown", "title": "Name"} for row in rows])
    assert _post(client, track_id).status_code == 200
    assert (tmp_path / "out" / "now-playing.txt").read_text(encoding="utf-8") == "Shown - Name"


def test_a_track_without_names_is_named_by_its_file(client, tmp_path):
    track_id = _make()
    assert _post(client, track_id).status_code == 200
    assert (tmp_path / "out" / "now-playing.txt").read_text(encoding="utf-8") == "a"
    data = json.loads((tmp_path / "out" / "now-playing.json").read_text(encoding="utf-8"))
    assert data["artist"] is None and data["bpm"] is None and data["key"] is None


def test_route_answers_404_for_an_unknown_track_and_writes_nothing(client, tmp_path):
    assert _post(client, 999).status_code == 404
    assert not (tmp_path / "out" / "now-playing.txt").exists()


def test_never_writes_into_a_music_folder(client, tmp_path, monkeypatch):
    import app.config as cfg

    music = tmp_path / "lib"
    (music / "out").mkdir(parents=True)
    monkeypatch.setenv("CRATEMIND_OUTPUT_DIR", str(music / "out"))
    cfg.get_settings.cache_clear()
    track_id = _make(title="x")
    response = _post(client, track_id)
    assert response.status_code == 422
    assert list((music / "out").iterdir()) == []


def test_get_names_the_two_files_without_creating_anything(client, tmp_path):
    body = client.get("/api/now-playing").json()
    out = tmp_path / "out"
    assert Path(body["txt"]).name == "now-playing.txt" and Path(body["json"]).name == "now-playing.json"
    assert Path(body["folder"]).resolve() == out.resolve() or Path(body["folder"]) == out
    assert not (out / "now-playing.txt").exists()
