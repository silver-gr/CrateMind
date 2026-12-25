"""The desktop start builds the Library's first list itself (api/tracks.py build_first_list, app_factory.lifespan)."""
import logging
import threading

import pytest
from fastapi.testclient import TestClient

from app.api import tracks as tracks_api
from app.app_factory import create_app
from app.models import Track
from app.runtime_profile import RuntimeProfile
from app.services import library_stamp

LIBRARY_LIST = f"/api/tracks?limit={tracks_api.LIST_LIMIT_MAX}"  # what the page asks for (frontend LIBRARY_LIST_CAP)
WAIT = 20


@pytest.fixture(autouse=True)
def _clean():
    tracks_api._blank_list = None
    yield
    tracks_api._blank_list = None
    library_stamp.close_watchers()


@pytest.fixture
def library(db):
    for n in range(3):
        db.add(Track(absolute_path=f"/lib/{n}.mp3", file_name=f"{n}.mp3", artist=f"Artist {n}", title=f"Title {n} (Original Mix)"))
    db.commit()
    return db


class Builds:
    """Every list build, by the thread that made it. `hold()` keeps the start's own build waiting until `go`."""

    def __init__(self, monkeypatch):
        self.by, self.begun, self.go = [], threading.Event(), threading.Event()
        self.go.set()
        real = tracks_api._list_payload

        def payload(session, tracks):
            name = threading.current_thread().name
            self.by.append(name)
            self.begun.set()
            if name == tracks_api.FIRST_LIST_THREAD:
                assert self.go.wait(WAIT)
            return real(session, tracks)

        monkeypatch.setattr(tracks_api, "_list_payload", payload)

    def of_the_start(self):
        return self.by.count(tracks_api.FIRST_LIST_THREAD)


@pytest.fixture
def builds(monkeypatch):
    return Builds(monkeypatch)


def _desktop():
    return TestClient(create_app(RuntimeProfile.DESKTOP_CORE))


def _first_list_threads():
    return [t for t in threading.enumerate() if t.name == tracks_api.FIRST_LIST_THREAD]


def test_the_first_request_takes_the_list_the_start_built_and_it_is_the_routes_own_answer(library, builds, capfd):
    with _desktop() as client:
        first = client.get(LIBRARY_LIST)
        assert builds.by == [tracks_api.FIRST_LIST_THREAD]  # the page's request built nothing
        tracks_api._blank_list = None  # as an app without the build at the start: the request makes its own
        own = client.get(LIBRARY_LIST)
        assert len(builds.by) == 2 and builds.of_the_start() == 1
    assert first.status_code == own.status_code == 200
    assert first.headers["content-type"] == own.headers["content-type"] == "application/json"
    assert first.content == own.content
    assert [row["title"] for row in first.json()] == ["Title 0", "Title 1", "Title 2"]
    assert "CrateMind backend phase: first_list=" in capfd.readouterr().err


def test_requests_during_the_build_wait_for_it_and_take_its_bytes(library, builds, monkeypatch):
    stamps = []
    real = library_stamp.library_stamp
    monkeypatch.setattr(library_stamp, "library_stamp", lambda: stamps.append(1) or real())
    builds.go.clear()
    answers = []
    with _desktop() as client:
        assert builds.begun.wait(WAIT)
        asking = [threading.Thread(target=lambda: answers.append(client.get(LIBRARY_LIST))) for _ in range(2)]
        for thread in asking:
            thread.start()
        while len(stamps) < 3 and any(t.is_alive() for t in asking):  # the start's build and both requests have their stamp
            threading.Event().wait(0.01)
        assert client.get("/api/health").status_code == 200  # everything else answers meanwhile
        assert client.get("/api/tracks?q=Title&limit=50").status_code == 200
        assert answers == []
        builds.go.set()
        for thread in asking:
            thread.join(WAIT)
            assert not thread.is_alive()
    assert builds.of_the_start() == 1 and len(builds.by) == 2  # the search, and nothing for the two list requests
    assert [a.status_code for a in answers] == [200, 200] and answers[0].content == answers[1].content
    assert len(answers[0].json()) == 3


def test_a_write_during_the_build_shows_in_the_next_list(library, builds):
    builds.go.clear()
    with _desktop() as client:
        assert builds.begun.wait(WAIT)
        assert client.patch("/api/tracks/2/profile", json={"energy": 7}).status_code == 200
        builds.go.set()
        rows = client.get(LIBRARY_LIST).json()
    assert {row["id"]: row["energy"] for row in rows} == {1: None, 2: 7, 3: None}
    assert len(builds.by) == 2


def test_closing_the_app_waits_for_the_build(library, builds):
    builds.go.clear()
    with _desktop():
        assert builds.begun.wait(WAIT) and _first_list_threads()
        threading.Timer(0.2, builds.go.set).start()
    assert _first_list_threads() == []


def test_the_web_runner_builds_only_what_it_is_asked_for(library, builds):
    with TestClient(create_app(RuntimeProfile.WEB)) as client:
        assert client.get("/api/health").status_code == 200
        assert _first_list_threads() == [] and builds.by == []
        assert len(client.get(LIBRARY_LIST).json()) == 3
    assert builds.of_the_start() == 0


def test_a_build_that_fails_at_the_start_costs_only_the_wait(library, monkeypatch, caplog):
    real = tracks_api._list_payload

    def payload(session, tracks):
        if threading.current_thread().name == tracks_api.FIRST_LIST_THREAD:
            raise RuntimeError("made up")
        return real(session, tracks)

    monkeypatch.setattr(tracks_api, "_list_payload", payload)
    with caplog.at_level(logging.ERROR, logger=tracks_api.__name__), _desktop() as client:
        assert len(client.get(LIBRARY_LIST).json()) == 3
    assert "first_list_failed" in caplog.text
