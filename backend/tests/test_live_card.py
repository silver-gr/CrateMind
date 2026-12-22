"""The track card's line for each live service (streaming_sync/live_card.py), through GET /api/tracks/{id}: a made-up
YouTube, Spotify and password store over a library that the app itself activated (tests/live_service.py)."""
import shutil
import sqlite3

import pytest
from fastapi.testclient import TestClient

from app.app_factory import create_app
from app.models import Track
from app.runtime_profile import RuntimeProfile
from app.services import library_stamp
from app.services.streaming_sync import live_match, live_run, live_store
from app.services.streaming_sync.live_store import KEEP
from tests.live_service import Gate, app, change_library, refused, until  # noqa: F401 - `app` is a fixture
from tests.test_live_store import DAY, START

WATCH = "https://www.youtube.com/watch?v="


@pytest.fixture
def cards(app, db):
    """Three tracks and «Πηγές» activated; the first is a Like and in three playlists, the second likely."""
    for n, artist, title, seconds in ((1, "Aster", "Signal", 433.0), (2, "Nova", "Horizon", 300.0), (3, "Zed", "Moon Garden", 410.0)):
        db.add(Track(id=n, absolute_path=f"/made-up/{n}.flac", file_name=f"{artist} - {title}.flac", artist=artist, title=title, duration=seconds))
    db.commit()
    app.launch()
    assert app.client.post("/api/identity/activate").json()["activated"] is True
    s = app.service
    clips = s.clip(1, "Aster - Signal"), s.clip(2, "Nova - Horizon", seconds=304)
    for key, name in (("One", "Ωμέγα"), ("Two", "άλφα"), ("Beta", "Beta")):
        s.playlist(key, *clips)
        s.playlists[f"PL{key}"]["title"] = name
    s.liked = [clips[0]]
    app.sign_in().pull()
    return app


def detail(app, track=1):
    answer = app.client.get(f"/api/tracks/{track}")
    assert answer.status_code == 200, answer.text
    return answer.json()


def answer(app, title, entity_id, decision):
    item = next(row["item"] for row in app.get("/items", service="youtube")["items"] if row["title"] == title)
    return app.post("/answers", {"item": item, "entity_id": entity_id, "decision": decision}, 200)


LINE = {"service": "youtube", "url": WATCH + "v0000000001", "liked": True, "lists": ["Beta", "άλφα", "Ωμέγα"], "expires_at": START + KEEP}


def test_a_card_has_one_line_for_each_service(cards):
    said = detail(cards)
    assert said["live"] == [LINE] and "live" not in said["canonical"] and not any(row["service"] == "youtube" for row in said["canonical"]["providers"])
    assert detail(cards, 2)["live"] == [] and detail(cards, 3)["live"] == []   # a «Ίσως» is no line, nor is nothing
    # The same track of another service is a line of its own, and two videos of one track are one line.
    cards.spotify.playlist("Forest", cards.spotify.track(1, "Signal", "Aster"))
    cards.service.liked.append(cards.service.clip(9, "Aster - Signal", uploader="Another"))
    cards.sign_in("spotify", secret="").pull("spotify", lists=True)
    cards.pull()
    youtube, spotify = detail(cards)["live"]
    assert youtube == LINE and (spotify["service"], spotify["liked"], spotify["lists"]) == ("spotify", False, ["Forest"])
    assert spotify["url"] == "https://open.spotify.com/track/t000000000000000000001"
    cards.post("/youtube/disconnect")
    assert [line["service"] for line in detail(cards)["live"]] == ["spotify"]   # at once


def test_his_answers_make_a_line_and_take_it_away(cards):
    answer(cards, "Nova - Horizon", "local:2", "same")
    assert [(line["url"], line["liked"], len(line["lists"])) for line in detail(cards, 2)["live"]] == [(WATCH + "v0000000002", False, 3)]
    answer(cards, "Nova - Horizon", "local:2", "clear")
    answer(cards, "Aster - Signal", "local:1", "different")
    assert detail(cards)["live"] == detail(cards, 2)["live"] == []
    answer(cards, "Aster - Signal", "local:3", "same")
    assert detail(cards)["live"] == [] and detail(cards, 3)["live"] == [LINE]


def test_his_answers_stand_above_an_older_comparison(cards):
    cards.patch.setattr(live_run.Live, "_compare", lambda *_values: None)
    row, item = cards.store.connections()["youtube"], cards.store.items()[0]
    cards.store.save_answer("youtube", row["conn"], b"made-up key", item["id"], "local:1", "different",
                            {"quick_hash": None, "path": "/made-up/1.flac", "duration_s": 433.0})
    assert detail(cards)["live"] == []


def test_a_like_that_is_no_music_is_no_line_of_its_own(cards):
    s = cards.service
    s.liked = [s.clip(5, "Zed - Moon Garden", seconds=410, category="24")]
    cards.pull()
    assert detail(cards, 3)["live"] == []
    s.playlist("Talks", "v0000000005")   # in a playlist it counts, and he likes it too
    cards.pull()
    line, = detail(cards, 3)["live"]
    assert (line["liked"], line["lists"]) == (True, ["Talks"])
    answer(cards, "Zed - Moon Garden", "local:3", "same")
    s.playlists["PLTalks"].update(etag="etag-2", entries=["v0000000002"])
    cards.pull()
    assert detail(cards, 3)["live"] == []   # his «Ναι» stays, but nothing that is compared holds the track now


def test_every_file_of_the_recording_has_the_line(cards):
    change_library(cards.library, "UPDATE entities SET recording_id = 'local:1' WHERE id = 'local:3'")
    cards.idle()
    assert detail(cards, 3)["live"] == detail(cards)["live"] == [LINE]


def test_the_web_runner_neither_opens_the_cache_nor_has_the_key(cards, monkeypatch):
    live = cards.live
    with TestClient(create_app(RuntimeProfile.WEB)) as web:   # beside a cache that is there, and even with the live part alive
        monkeypatch.setattr(live_run, "_live", live)
        monkeypatch.setattr(live, "store", lambda *_values, **_more: pytest.fail("the web runner opened the cache"))
        monkeypatch.setattr(live_store, "LiveStore", lambda *_values, **_more: pytest.fail("the web runner opened the cache"))
        said = web.get("/api/tracks/1").json()
        assert said["canonical"]["title"] == "Signal" and "live" not in said


def test_a_broken_cache_leaves_the_card_as_it_was(cards, caplog):
    before = detail(cards)
    del before["live"]

    def breaks(*_values, **_more):
        raise sqlite3.OperationalError("NEVER")
    for name in ("comparison", "answers", "reading"):
        with cards.patch.context() as patch:
            patch.setattr(live_store.LiveStore, name, breaks)
            assert detail(cards) == before
    assert "OperationalError" in caplog.text and "NEVER" not in caplog.text
    # A file that this version cannot read, and one that is no database: the card is there, and the second is made again.
    for content in ("newer", b"this is no database" * 500):
        cards.quit()
        if content == "newer":
            newer = sqlite3.connect(cards.cache)
            newer.execute("PRAGMA user_version = 2")
            newer.close()
        else:
            cards.cache.write_bytes(content)
        cards.launch()
        assert {key: value for key, value in detail(cards).items() if key != "live"} == before
    assert detail(cards)["live"] == []


def test_a_cache_that_breaks_under_the_card_takes_its_password_entries_along(cards):
    size = cards.cache.stat().st_size
    with cards.store._lock:
        cards.store._db.execute("PRAGMA shrink_memory")
        cards.store._db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    with cards.cache.open("r+b") as file:
        file.seek(4096)
        file.write(b"\xff" * (size - 4096))
    assert "live" not in detail(cards)
    until(lambda: cards.vault.kept == {})
    assert detail(cards)["live"] == []


def test_no_line_over_another_library_file(cards):
    """As after a restore: the marks are of the file before, whatever the records there are called."""
    gate, real = Gate(), live_match.match
    cards.patch.setattr(live_match, "match", lambda *values: gate() or real(*values))
    shutil.copyfile(cards.library, cards.folder / "restored.sqlite")
    library_stamp.close_watchers()
    (cards.folder / "restored.sqlite").replace(cards.library)
    assert detail(cards)["live"] == [] and cards.live.running() is None   # and a card starts no comparison
    cards.get("/status")
    until(gate.reached.is_set)
    assert detail(cards)["live"] == []
    gate.open()
    cards.idle()
    assert detail(cards)["live"] == [LINE]


def test_a_line_lasts_until_the_earliest_deadline_of_its_lists(cards):
    s = cards.service
    cards.clock.now += 10 * DAY
    s.playlists["PLBeta"]["etag"] = "etag-2"
    cards.pull(lists=True)   # one list and its tracks are read again, the others stand as they were
    assert detail(cards)["live"] == [LINE]
    cards.clock.now = START + KEEP - 1
    assert detail(cards)["live"] == [LINE]
    cards.clock.now += 1   # no sweep has come yet
    assert detail(cards)["live"] == [{**LINE, "liked": False, "lists": ["Beta"], "expires_at": START + 10 * DAY + KEEP}]
    cards.clock.now = START + 10 * DAY + KEEP
    assert detail(cards)["live"] == []


def test_a_list_that_is_refused_keeps_its_line_until_then(cards):
    cards.service.playlists["PLBeta"]["etag"] = "etag-2"
    cards.service.instead["playlistItems", "PLBeta"] = [refused(403, "playlistItemsNotAccessible")]
    cards.pull(lists=True)
    assert detail(cards)["live"] == [LINE]
