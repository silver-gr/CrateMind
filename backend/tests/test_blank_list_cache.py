"""The blank track list is built once and reused until something is written (api/tracks.py, services/library_stamp.py)."""
import sqlite3

import pytest
from sqlmodel import Session

from app.models import Track


@pytest.fixture(autouse=True)
def _clean():
    from app.api import tracks as tracks_api
    from app.services import library_stamp

    tracks_api._blank_list = None
    yield
    tracks_api._blank_list = None
    library_stamp.close_watchers()


def _seed(count=3, start=0):
    from app import db as dbmod

    with Session(dbmod.get_engine()) as session:
        for n in range(start, start + count):
            session.add(Track(absolute_path=f"/lib/{n}.mp3", artist=f"Artist {n}", title=f"Title {n}"))
        session.commit()


def _count_builds(monkeypatch):
    from app.api import tracks as tracks_api

    calls = []
    real = tracks_api._list_payload
    monkeypatch.setattr(tracks_api, "_list_payload", lambda session, tracks: calls.append(len(tracks)) or real(session, tracks))
    return calls


def test_the_blank_list_is_built_once_while_nothing_is_written(client, monkeypatch):
    _seed()
    builds = _count_builds(monkeypatch)
    first = client.get("/api/tracks?limit=10000")
    second = client.get("/api/tracks?limit=10000")
    assert first.status_code == second.status_code == 200
    assert first.headers["content-type"] == second.headers["content-type"] == "application/json"
    assert first.content == second.content
    assert len(first.json()) == 3
    assert builds == [3]


def test_reads_in_between_do_not_spend_the_stored_list(client, monkeypatch):
    _seed()
    builds = _count_builds(monkeypatch)
    client.get("/api/tracks?limit=10000")
    assert client.get("/api/tracks/count").status_code == 200
    assert client.get("/api/tracks?q=Artist").status_code == 200  # a query is built every time, and is not stored
    assert client.get("/api/sets").status_code == 200
    builds.clear()
    client.get("/api/tracks?limit=10000")
    assert builds == []


def test_a_write_through_the_app_shows_in_the_next_list(client, monkeypatch):
    _seed()
    builds = _count_builds(monkeypatch)
    rows = client.get("/api/tracks?limit=10000").json()
    track_id = rows[0]["id"]
    assert rows[0]["energy"] is None
    assert client.patch(f"/api/tracks/{track_id}/profile", json={"energy": 7}).status_code == 200
    after = client.get("/api/tracks?limit=10000").json()
    assert next(row for row in after if row["id"] == track_id)["energy"] == 7
    assert builds == [3, 3]


def test_a_write_by_another_connection_shows_in_the_next_list(client, monkeypatch):
    """An analysis child or the names run writes on a connection of its own; the stamp sees those commits too."""
    from app.config import get_settings

    _seed()
    builds = _count_builds(monkeypatch)
    rows = client.get("/api/tracks?limit=10000").json()
    other = sqlite3.connect(get_settings().db_file)
    try:
        other.execute("UPDATE tracks SET title = 'Renamed elsewhere' WHERE id = ?", (rows[0]["id"],))
        other.commit()
    finally:
        other.close()
    after = client.get("/api/tracks?limit=10000").json()
    assert next(row for row in after if row["id"] == rows[0]["id"])["title"] == "Renamed elsewhere"
    assert builds == [3, 3]


def test_a_query_a_page_and_a_cursor_are_never_taken_from_the_store(client, monkeypatch):
    _seed()
    builds = _count_builds(monkeypatch)
    first_id = client.get("/api/tracks?limit=10000").json()[0]["id"]
    builds.clear()
    for url in ("/api/tracks?limit=10000&q=Title", "/api/tracks?limit=10000&offset=1", f"/api/tracks?limit=10000&after={first_id}"):
        assert client.get(url).status_code == 200
        assert client.get(url).status_code == 200
    assert len(builds) == 6


def test_each_limit_has_its_own_answer(client):
    _seed()
    assert len(client.get("/api/tracks?limit=2").json()) == 2
    assert len(client.get("/api/tracks?limit=10000").json()) == 3
    assert len(client.get("/api/tracks?limit=2").json()) == 2


def test_nothing_is_reused_when_the_stamp_cannot_be_read(client, monkeypatch):
    from app.services import library_stamp

    _seed()
    builds = _count_builds(monkeypatch)
    monkeypatch.setattr(library_stamp, "library_stamp", lambda: None)
    client.get("/api/tracks?limit=10000")
    client.get("/api/tracks?limit=10000")
    assert builds == [3, 3]


def test_the_stamp_moves_only_on_a_commit_and_is_unknown_without_a_catalog(client, tmp_path, monkeypatch):
    from app.config import get_settings
    from app.services import library_stamp

    _seed()
    first = library_stamp.library_stamp()
    assert first is not None and first == library_stamp.library_stamp()
    client.get("/api/tracks?limit=10000")  # a read
    assert library_stamp.library_stamp() == first
    _seed(1, start=10)
    assert library_stamp.library_stamp() != first

    library_stamp.close_watchers()
    monkeypatch.setenv("CRATEMIND_DB_PATH", str(tmp_path / "nowhere" / "missing.sqlite"))
    get_settings.cache_clear()
    try:
        assert library_stamp.library_stamp() is None
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()
