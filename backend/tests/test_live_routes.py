"""The live routes in the desktop app, from a click to the page's answer: a made-up YouTube, password store and browser
(tests/live_service.py) and an identity library of made-up files."""
import sqlite3
import threading
import time
from collections import Counter
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from app.api import streaming_live
from app.app_factory import create_app
from app.runtime_profile import RuntimeProfile
from app.services.dataset_access import maintenance_coordinator
from app.services.streaming_sync import live_match, live_run, live_shapes, live_store, live_view, loopback, oauth
from app.services.streaming_sync.live_shapes import COUNTS, STATES, remote_key
from app.services.streaming_sync.live_store import KEEP, pacific_day
from tests.live_service import CLIENT, LIVE, SECRET, Gate, app, change_library, refused, save_library, until  # noqa: F401 - `app` is a fixture
from tests.test_live_store import DAY, START

SERVICE = {"service", "state", "reason", "until", "client_id", "has_secret", "account_name", "sign_in_ends_at", "want", "last_pull_at",
           "lists_done", "lists_total"}
NUMBERS = ("total", "have", "maybe", "not_found", "unavailable", "not_tracks", "not_music")


def numbers(row):
    return tuple(row[name] for name in NUMBERS)


def night(app):
    """Three files; a playlist and Likes in which each group of the page has something."""
    save_library(app.library, (1, "Aster", "Signal", 433.0), (2, "Nova", "Horizon", 300.0), (3, "Zed", "Moon Garden", 410.0, {"missing": 1}))
    s = app.service
    s.playlist("Night", s.clip(1, "Aster - Signal"), "private", s.clip(2, "Nova - Horizon", seconds=304), s.clip(3, "Vega - Elsewhere"))
    s.playlist("Empty")
    s.liked = [s.clip(4, "Moon Garden", uploader="Zed - Topic", seconds=410), "v0000000001", s.clip(5, "A made-up talk", category="24")]
    return s


# --- The whole way ----------------------------------------------------------------------------------------------------

def test_connecting_pulling_and_reading(app):
    night(app)
    app.launch()
    status = app.get("/status")
    assert status == {"services": [{
        "service": service, "state": "not_connected", "reason": "", "until": None, "client_id": None, "has_secret": False,
        "account_name": None, "sign_in_ends_at": None, "want": {"likes": False, "lists": False}, "last_pull_at": None, "lists_done": None,
        "lists_total": None} for service in ("youtube", "spotify")], "run": None, "compare": "ready", "next_wake": None}
    assert app.get("/lists") == {"compare": "ready", "services": []} and not app.cache.exists()

    begun = app.begin()
    assert set(begun) == {"attempt", "authorize_url", "redirect_uri", "expires_in"} and begun["expires_in"] == 300
    assert app.get(f"/connect/{begun['attempt']}") == {"state": "waiting", "expires_in": 300}
    assert not app.cache.exists()   # nothing is kept of somebody who only looks
    assert "Η σύνδεση συνεχίζεται" in app.back(begun)
    assert app.attempt(begun, "done") == {"state": "done", "expires_in": 0}
    row = app.row()
    assert set(row) == SERVICE and (row["state"], row["reason"], row["account_name"]) == ("ready", "never", "Made-up channel")
    assert (row["client_id"], row["has_secret"], row["want"]) == (CLIENT, True, {"likes": False, "lists": False})

    gate = Gate()
    app.service.before = lambda what, asked: gate() if asked.get("playlistId") == "PLNight" else None
    run = app.post("/youtube/pull", {"likes": True, "lists": True})["run"]
    until(gate.reached.is_set)
    status = app.get("/status")
    assert status["run"] == {"id": run, "service": "youtube", "phase": "lists", "done": 1, "total": 3}
    assert (status["services"][0]["state"], status["services"][0]["reason"]) == ("running", "lists")
    app.clock.now += 60
    gate.open()
    status = app.idle()
    row = status["services"][0]
    assert (row["state"], row["reason"], row["last_pull_at"], row["lists_done"], row["lists_total"]) == ("ready", "done", START + 60, 3, 3)
    assert row["want"] == {"likes": True, "lists": True} and status["compare"] == "ready" and status["next_wake"] == START + KEEP

    lists = app.get("/lists")
    assert set(lists) == {"compare", "services"} and lists["compare"] == "ready"
    service, = lists["services"]
    assert (service["service"], set(service["all"]), numbers(service["all"])) == ("youtube", set(COUNTS), (4, 2, 1, 1, 0, 0, 1))
    assert [(row["kind"], row["name"], row["state"], row["read_at"], numbers(row)) for row in service["lists"]] == [
        ("likes", "Likes", "ok", START, (2, 2, 0, 0, 0, 0, 1)), ("playlist", "Empty", "ok", START, (0,) * 7),
        ("playlist", "Night", "ok", START, (3, 1, 1, 1, 1, 0, 0))]
    assert set(service["lists"][0]) == {"id", "kind", "name", "url", "state", "read_at", *COUNTS}

    number = service["lists"][2]["id"]
    page = app.get("/items", list=number)
    assert {name: page[name] for name in ("compare", "list", "total", "offset", "limit")} == {
        "compare": "ready", "total": 3, "offset": 0, "limit": 100, "list": {
            "id": number, "service": "youtube", "kind": "playlist", "name": "Night", "url": "https://www.youtube.com/playlist?list=PLNight",
            "state": "ok", "read_at": START}}
    assert numbers(page["counts"]) == numbers(service["lists"][2])
    first, second, third = page["items"]
    assert first == {"entry": first["entry"], "item": first["item"], "title": "Aster - Signal", "by": "Nightlabel", "duration_ms": 433000,
                     "url": "https://www.youtube.com/watch?v=v0000000001", "group": "have", "why": "same_track", "answered": False,
                     "file": {"entity_id": "local:1", "title": "Signal", "artist": "Aster", "duration_ms": 433000, "missing": False}}
    assert (second["group"], second["why"], second["file"]["entity_id"]) == ("maybe", "other_length", "local:2")
    assert (third["group"], third["why"], third["file"]) == ("not_found", None, None)

    everything = app.get("/items", service="youtube")
    assert everything["list"] is None and numbers(everything["counts"]) == numbers(service["all"])
    assert [(row["entry"], row["title"], row["by"]) for row in everything["items"]] == [
        (None, "Aster - Signal", "Nightlabel"), (None, "Moon Garden", "Zed"), (None, "Nova - Horizon", "Nightlabel"),
        (None, "Vega - Elsewhere", "Nightlabel")]
    assert everything["items"][1]["file"]["missing"] is True   # his catalogue knows it and does not find it on the disk

    app.post("/youtube/disconnect")
    until(lambda: app.row()["state"] == "not_connected")
    assert app.get("/lists") == {"compare": "ready", "services": []} and app.vault.kept == {}
    assert app.service.calls[-1] == ("revoke", {"token": "refresh-1-NEVER"})


def test_the_web_runner_has_none_of_it(client, monkeypatch):
    assert client.get("/api/capabilities").json()["live_connections"] is False
    assert client.get(LIVE + "/status").status_code == client.post(LIVE + "/stop", json={}).status_code == 404
    assert live_run.current() is None


def test_the_desktop_says_that_it_has_it(app):
    assert app.launch().client.get("/api/capabilities").json()["live_connections"] is True


# --- The state of a service -------------------------------------------------------------------------------------------

def test_the_six_states_with_every_reason(app):
    save_library(app.library)
    app.service.playlist("Night", app.service.clip(1))
    app.launch()
    seen = {("not_connected", "")} if app.row()["state"] == "not_connected" else set()
    app.sign_in()
    conn, now = app.store.connections()["youtube"]["conn"], app.clock.now

    def said(until=None, **fields):
        app.store.change("youtube", conn, fields, was=live_shapes.CONNECTION_STATES)
        row = app.row()
        assert row["until"] == until
        seen.add((row["state"], row["reason"]))
        return row["state"], row["reason"]

    assert said(last_result="") == ("ready", "never")
    assert said(last_result="done", last_pull_at=now) == ("ready", "done") and said(last_result="expired") == ("ready", "expired")
    for reason in ("stopped", "offline", "down", "unknown"):
        assert said(last_result=reason, lists_done=1, lists_total=3) == ("paused", reason)
    assert said(last_result="running") == ("paused", "stopped")   # its connection was replaced under it
    for reason in ("quota", "slow_down"):
        assert said(until=now + 60, last_result=reason, paused_until=now + 60) == ("paused", reason)
        assert app.get("/status")["next_wake"] == now + 60
        app.clock.now += 60
        assert said(last_result=reason) == ("paused", "stopped")   # the pause has passed
        app.clock.now = now
    # What needs him comes before how the last pull ended.
    for state, reasons in (("signed_out", ("signed_out", "no_scope")), ("setup", ("bad_client", "api_off", "no_channel")),
                           ("connected", ("store_unavailable",))):
        for reason in reasons:
            assert said(state=state, reason=reason) == ("needs_attention", reason)
    assert len(app.get("/lists")["services"]) == 0
    said(state="connected", reason="", last_result="", paused_until=None)

    gate, compared = Gate(), Gate()
    app.service.before = lambda what, asked: gate() if what == "playlistItems" else None
    real = live_match.match
    app.patch.setattr(live_match, "match", lambda *values: compared() or real(*values))
    app.post("/youtube/pull", {"lists": True})
    for held in (gate, compared):
        until(held.reached.is_set)
        row = app.row()
        seen.add((row["state"], row["reason"]))
        held.open()
    app.idle()

    app.vault.refuse, held = {"delete"}, Gate()
    app.service.before = lambda what, asked: held()
    app.post("/youtube/disconnect")
    until(held.reached.is_set)
    row = app.row()
    seen.add((row["state"], row["reason"]))
    assert row["client_id"] is None and row["account_name"] is None and row["has_secret"] is False
    assert app.get("/lists")["services"] == []   # at once
    held.open()
    until(lambda: app.row()["reason"] == "not_removed")
    seen.add(("disconnecting", "not_removed"))
    app.vault.refuse = set()
    app.post("/youtube/disconnect")   # «Δοκίμασε ξανά»
    until(lambda: app.row()["state"] == "not_connected")
    assert seen == {(state, reason) for state, row in STATES.items() for reason in row.reasons or [""]}


def test_a_name_that_has_expired_is_left_out(app):
    save_library(app.library)
    app.service.playlist("Night", app.service.clip(1))
    app.launch().sign_in().pull(lists=True)
    app.clock.now += KEEP
    row = app.row()
    assert (row["account_name"], app.get("/lists")["services"]) == (None, [])   # the sweep has not come yet
    app.timers.set.run()
    row = app.row()
    assert (row["state"], row["reason"], row["account_name"], row["lists_done"]) == ("ready", "expired", None, None)


# --- The comparison ---------------------------------------------------------------------------------------------------

def test_numbers_are_null_without_a_comparison(app):
    night(app)
    app.library.unlink()
    app.launch().sign_in().pull()
    status, lists = app.get("/status"), app.get("/lists")
    assert status["compare"] == lists["compare"] == "no_library" and app.get("/items", service="youtube")["compare"] == "no_library"
    everything = lists["services"][0]["all"]
    assert numbers(everything) == (4, None, None, None, 0, 0, 1)
    assert all(numbers(row)[1:4] == (None,) * 3 for row in lists["services"][0]["lists"])
    page = app.get("/items", list=app.list_id("Night"))
    assert page["total"] == 3 and {(row["group"], row["why"], row["file"], row["answered"]) for row in page["items"]} == {(None, None, None, False)}
    assert app.get("/items", list=app.list_id("Night"), filter="not_found")["total"] == 0
    # He activates «Πηγές»: the first look compares.
    night(app)
    assert app.idle()["compare"] == "ready" and numbers(app.get("/lists")["services"][0]["all"]) == (4, 2, 1, 1, 0, 0, 1)
    # Another file under the same name, as after a restore: none of the old marks is shown, not even for a moment.
    gate, real = Gate(), live_match.match
    app.patch.setattr(live_match, "match", lambda *values: gate() or real(*values))
    save_library(app.folder / "other.sqlite", (1, "Quite", "Different", 100.0))
    (app.folder / "other.sqlite").replace(app.library)
    assert app.get("/lists")["compare"] == "other_library"
    until(gate.reached.is_set)
    lists, page = app.get("/lists"), app.get("/items", service="youtube")
    assert numbers(lists["services"][0]["all"])[1:4] == (None,) * 3 and page["items"][0]["file"] is None
    gate.open()
    app.idle()
    assert numbers(app.get("/lists")["services"][0]["all"]) == (4, 0, 0, 4, 0, 0, 1)


def test_a_stale_read_starts_one_comparison(app):
    night(app)
    app.launch().sign_in().pull()
    calls, gate, real = [], Gate(), live_match.match
    app.patch.setattr(live_match, "match", lambda *values: (calls.append(1), gate()) and real(*values))
    assert app.idle() and app.get("/lists")["compare"] == "ready" and calls == []   # nothing moved, nothing starts
    change_library(app.library, "UPDATE entities SET title = 'Another', metadata_json = json_set(metadata_json, '$.file_name', '') WHERE id = 'local:1'")
    for path, query in (("/lists", {}), ("/status", {}), ("/items", {"service": "youtube"})) * 2:
        said = app.get(path, **query)
        assert said["compare"] == "running"
    until(gate.reached.is_set)
    status, lists = app.get("/status"), app.get("/lists")
    assert status["run"] == {**status["run"], "service": None, "phase": "compare", "done": None, "total": None}
    assert status["services"][0]["state"] == "ready"   # it is no pull of the service
    assert numbers(lists["services"][0]["all"]) == (4, 2, 1, 1, 0, 0, 1) and len(calls) == 1   # the old result meanwhile
    gate.open()
    app.idle()
    assert numbers(app.get("/lists")["services"][0]["all"]) == (4, 1, 1, 2, 0, 0, 1) and len(calls) == 1
    # After a restart the stamp says nothing, so the first look compares once more and shows the old marks until then.
    app.quit()
    app.launch()
    app.patch.setattr(live_run.library_stamp, "_PROCESS", 5)
    assert app.get("/lists")["compare"] == "running" and app.idle() and len(calls) == 2


def test_a_comparison_that_something_overtakes_is_made_again(app):
    night(app)
    app.launch().sign_in().pull()
    calls, real = [], live_match.match

    def overtaken(*values):
        calls.append(1)
        change_library(app.library, "UPDATE entities SET status = ? WHERE id = 'local:1'", str(len(calls)))
        return real(*values)
    app.patch.setattr(live_match, "match", overtaken)
    before = app.store.comparison()
    run = live_run.Run(None)
    app.live._compare(run, app.store)
    assert len(calls) == 3 and app.store.comparison() == before   # thrown away each time; the next look starts it again
    app.patch.setattr(live_match, "match", real)
    app.live._compare(run, app.store)
    assert app.store.comparison()["stamp"] != before["stamp"]
    # A change of the cache while it computes overtakes it too, and a stop ends it.
    app.patch.setattr(live_match, "match", lambda *values: (calls.append(1), app.store.change(
        "youtube", app.store.connections()["youtube"]["conn"], {"last_result": "done"})) and real(*values))
    seen = app.store.comparison()
    app.live._compare(run, app.store)
    assert len(calls) == 6 and app.store.comparison()["compared"] == seen["compared"]
    app.patch.setattr(live_match, "match", lambda *values: (calls.append(1), run.stop.set()) and real(*values))
    app.live._compare(run, app.store)
    assert len(calls) == 7 and app.store.comparison()["compared"] == seen["compared"]


def test_a_comparison_that_fails_is_not_tried_for_ever(app, caplog):
    night(app)
    app.launch().sign_in().pull()
    calls, real = [], live_match.match

    def fails(*_values):
        calls.append(1)
        raise ValueError("Aster - Signal NEVER")
    app.patch.setattr(live_match, "match", fails)
    change_library(app.library, "UPDATE entities SET status = 'x' WHERE id = 'local:1'")
    assert app.get("/lists")["compare"] == "running"
    app.settle(live_run.RUN_THREAD)
    for _ in range(3):
        assert app.get("/status")["compare"] == "ready" and app.get("/lists")["services"][0]["all"]["have"] == 2
    assert len(calls) == 1 and "ValueError" in caplog.text and "NEVER" not in caplog.text
    app.patch.setattr(live_match, "match", real)
    change_library(app.library, "UPDATE entities SET status = 'y' WHERE id = 'local:1'")   # something else to compare
    assert app.idle()["compare"] == "ready" and app.store.comparison()["stamp"]


def test_a_comparison_that_he_stops_stays_stopped_until_something_changes(app):
    night(app)
    app.launch().sign_in()
    calls, gate, real = [], Gate(), live_match.match
    app.patch.setattr(live_match, "match", lambda *values: (calls.append(1), gate()) and real(*values))
    run = app.post("/youtube/pull", {"lists": True})["run"]
    until(gate.reached.is_set)
    assert app.get("/status")["run"]["phase"] == "compare"
    app.post("/stop", {"run": run})
    gate.open()
    app.settle(live_run.RUN_THREAD)
    for _ in range(3):
        status, lists = app.get("/status"), app.get("/lists")
        assert (status["run"], status["compare"], lists["services"][0]["all"]["have"]) == (None, "ready", None)
    assert len(calls) == 1 and status["services"][0]["reason"] == "done"   # the lists were read; only the comparison was not made
    # It is made when the library, his answers or the lists change, and by the next pull.
    change_library(app.library, "UPDATE entities SET status = 'x' WHERE id = 'local:1'")
    assert app.idle() and len(calls) == 2 and app.get("/lists")["services"][0]["all"]["have"] == 1
    gate = Gate()
    run = app.post("/youtube/pull", {"lists": True})["run"]
    until(gate.reached.is_set)
    app.post("/stop", {"run": run})
    gate.open()
    app.settle(live_run.RUN_THREAD)
    assert app.get("/status")["compare"] == "ready" and app.get("/lists")["services"][0]["all"]["have"] == 1 and len(calls) == 3   # the old marks
    assert app.pull(lists=True)["compare"] == "ready" and len(calls) == 4 and app.store.comparison()["compared"] == app.store.comparison()["revision"]


def test_a_read_asks_todays_library_and_his_answers(app):
    night(app)
    app.launch().sign_in().pull()
    number = app.list_id("Night")

    def rows():
        return [(row["group"], row["why"], row["file"] and row["file"]["entity_id"], row["answered"]) for row in app.get("/items", list=number)["items"]]

    before = [("have", "same_track", "local:1", False), ("maybe", "other_length", "local:2", False), ("not_found", None, None, False)]
    assert rows() == before
    app.patch.setattr(live_run.Live, "_compare", lambda *_values: None)   # so what is shown is what a read makes of the old links
    row, items = app.store.connections()["youtube"], {item["key"]: item["id"] for item in app.store.items()}
    video = {n: items[remote_key("youtube", "video", f"v{n:010d}")] for n in (1, 2, 3)}
    file = {n: {"quick_hash": f"hash-{n}", "path": f"/made-up/{n}.flac", "duration_s": None} for n in (1, 2, 3)}

    def answer(clip, n, decision):
        app.store.save_answer("youtube", row["conn"], b"made-up key", video[clip], f"local:{n}", decision, file[n])
    answer(1, 1, "different"), answer(2, 2, "same"), answer(3, 3, "same")
    assert rows() == [("not_found", None, None, False), ("have", "confirmed", "local:2", True), ("have", "confirmed", "local:3", True)]
    assert numbers(next(row for row in app.get("/lists")["services"][0]["lists"] if row["id"] == number)) == (3, 2, 0, 1, 1, 0, 0)
    answer(1, 1, "clear"), answer(2, 2, "clear"), answer(3, 3, "clear")
    assert rows() == before
    # The record now names another file, or none: neither the link nor the answer stands.
    answer(2, 2, "same")
    change_library(app.library, "UPDATE entities SET metadata_json = json_set(metadata_json, '$.quick_hash', 'x', '$.absolute_path', '/x') WHERE id = 'local:2'")
    change_library(app.library, "UPDATE entities SET metadata_json = json_set(metadata_json, '$.catalog_current', json('false')) WHERE id = 'local:1'")
    assert rows() == [("not_found", None, None, False), ("maybe", "other_length", "local:2", False), ("not_found", None, None, False)]


def test_answers_find_their_items_again_after_an_expiry(app):
    night(app)
    app.launch().sign_in().pull()
    item = next(item for item in app.store.items() if item["title"] == "Vega - Elsewhere")
    key = live_run.keychain.answers_key("youtube", create=True)
    file = {"quick_hash": "hash-3", "path": "/made-up/3.flac", "duration_s": 410.0}
    app.store.save_answer("youtube", app.store.connections()["youtube"]["conn"], key, item["id"], "local:3", "same", file)
    app.clock.now += KEEP
    app.timers.set.run()
    assert app.store.answers_wait() == ["youtube"]
    app.vault.refuse = {"get"}   # until the store can be read they wait untouched, and nothing else is held up
    app.pull()
    assert app.store.answers_wait() == ["youtube"] and app.get("/lists")["services"][0]["all"]["have"] == 2
    app.vault.refuse = set()
    app.pull()
    found = next(row for row in app.get("/items", service="youtube")["items"] if row["title"] == "Vega - Elsewhere")
    assert (found["group"], found["why"], found["answered"]) == ("have", "confirmed", True) and app.store.answers_wait() == []


# --- The rows of a list -----------------------------------------------------------------------------------------------

def test_filters_search_and_pages(app):
    s = app.service
    save_library(app.library, *((n, "Aster", f"Signal {n}", 433.0) for n in range(120)))
    s.playlist("Long", *(s.clip(n, uploader="Κανάλι Ήχου" if n < 5 else "Nightlabel") for n in range(250)))
    s.liked = [s.clip(300, "Talk one", category="24"), s.clip(301, "Aster - Late Signal", seconds=100), s.clip(302, "Talk two", category="24")]
    s.playlist("Other", "v0000000302")
    app.launch().sign_in().pull()
    number, likes = app.list_id("Long"), app.list_id("Likes")
    pages = [app.get("/items", list=number, offset=offset) for offset in (0, 100, 200, 900)]
    assert [(page["offset"], len(page["items"]), page["total"]) for page in pages] == [(0, 100, 250), (100, 100, 250), (200, 50, 250), (200, 50, 250)]
    titles = [row["title"] for page in pages[:3] for row in page["items"]]
    assert titles == [f"Aster - Signal {n}" for n in range(250)]   # in the list's own order
    groups = Counter()
    for chosen in ("have", "maybe", "not_found"):
        page = app.get("/items", list=number, filter=chosen)
        assert {row["group"] for row in page["items"]} <= {chosen} and page["total"] == page["counts"][chosen]
        groups[chosen] = page["total"]
    assert sum(groups.values()) == 250 and groups["have"] == 120
    # The words fold as on «Πού το έχω», over title and channel; the numbers of the filters follow them.
    page = app.get("/items", list=number, q="ηχου SIGNAL")
    assert (page["total"], page["counts"]["total"], page["counts"]["have"]) == (5, 5, 5)
    assert app.get("/items", list=number, q="signal 24", filter="not_found")["total"] == 12   # 124, 224 and 240 to 249
    assert app.get("/items", list=number, q="nothing like it")["items"] == []
    # Likes that are no music are counted and shown only when he asks; in a playlist the same video counts.
    page = app.get("/items", list=likes)
    assert ([row["title"] for row in page["items"]], page["counts"]["not_music"]) == (["Aster - Late Signal"], 2)
    page = app.get("/items", list=likes, other=1)
    assert [(row["title"], row["group"]) for row in page["items"]] == [("Talk one", "not_music"), ("Aster - Late Signal", "not_found"), ("Talk two", "not_music")]
    assert page["counts"]["total"] == 1 and page["total"] == 3
    page = app.get("/items", service="youtube", q="talk")
    assert ([row["title"] for row in page["items"]], page["counts"]["not_music"]) == (["Talk two"], 1)
    assert app.get("/items", service="youtube", q="talk", other=1)["total"] == 2
    assert app.get("/items", list=likes, other=1, filter="not_found")["total"] == 1
    assert set(live_view.FILTERS) == {"total", "have", "maybe", "not_found"}


def test_a_list_that_is_gone(app):
    night(app)
    app.launch()
    assert app.get("/items", 404, service="youtube")["code"] == "list_gone"
    app.sign_in().pull()
    number = app.list_id("Night")
    for query in ({"list": number + 100}, {"list": "x"}, {}, {"service": "other"}, {"list": number, "service": "youtube"}, {"list": "²"}):
        said = app.get("/items", 404, **query)
        assert said == {"code": "list_gone", "detail": live_shapes.REFUSALS["list_gone"][1]}
    assert app.get("/items", list=number, filter="odd", offset="odd")["total"] == 3
    app.clock.now += KEEP
    assert app.get("/items", 404, list=number)["code"] == "list_gone"


# --- One run at a time ------------------------------------------------------------------------------------------------

def test_a_late_stop_does_not_stop_a_newer_run(app):
    night(app)
    app.launch().sign_in()
    first = app.post("/youtube/pull", {"likes": True})["run"]
    app.idle()
    gate = Gate()
    app.service.before = lambda what, asked: gate() if what == "channels" else None
    second = app.post("/youtube/pull", {})["run"]
    until(gate.reached.is_set)
    for late in (first, "made-up", ""):
        app.post("/stop", {"run": late})
    app.post("/stop")
    assert app.get("/status")["run"]["id"] == second and not app.live.running().stop.is_set()
    app.post("/stop", {"run": second})
    gate.open()
    row = app.idle()["services"][0]
    assert (row["state"], row["reason"], row["lists_done"]) == ("paused", "stopped", None)
    app.post("/stop", {"run": second})


def test_a_stopped_pull_still_compares_what_it_read(app):
    s = night(app)
    app.launch().sign_in()
    s.before = lambda what, asked: app.live.running().stop.set() if asked.get("playlistId") == "PLNight" else None   # the list in hand is kept
    app.post("/youtube/pull", {"lists": True})
    app.settle(live_run.RUN_THREAD)
    compared = app.store.comparison()   # by the run itself, before anybody looks
    assert compared["compared"] == compared["revision"]
    row = app.idle()["services"][0]
    assert (row["state"], row["reason"], row["lists_done"], row["lists_total"]) == ("paused", "stopped", 1, 2)
    lists = {row["name"]: (row["state"], numbers(row)) for row in app.get("/lists")["services"][0]["lists"]}
    assert lists == {"Night": ("ok", (3, 1, 1, 1, 1, 0, 0)), "Empty": ("new", (0,) * 7)}
    s.before = lambda what, asked: None
    app.post("/youtube/pull")   # «Συνέχεια», with the ticks as he left them
    assert app.idle()["services"][0]["reason"] == "done"
    assert not any(row["kind"] == "likes" for row in app.get("/lists")["services"][0]["lists"])


def test_what_a_pull_refuses(app):
    night(app)
    app.launch()
    assert app.post("/youtube/pull", {"lists": True}, 409)["code"] == app.post("/spotify/pull", {"lists": True}, 409)["code"] == "not_connected"
    app.sign_in()
    for body in ({}, {"likes": False, "lists": False}, {"likes": "yes"}, {"likes": 5}):
        assert app.post("/youtube/pull", body, 422)["code"] == "nothing_chosen"
    gate = Gate()
    app.service.before = lambda what, asked: gate()
    app.post("/youtube/pull", {"lists": True})
    until(gate.reached.is_set)
    assert app.post("/youtube/pull", {"lists": True}, 409) == {"code": "busy", "detail": live_shapes.REFUSALS["busy"][1]}
    assert app.post("/connect", {"service": "youtube", "client_id": CLIENT, "client_secret": SECRET, "consent": True}, 409)["code"] == "busy"
    gate.open()
    app.idle()
    app.service.instead["channels"] = [refused(403, "quotaExceeded")]
    row = app.pull(lists=True)["services"][0]
    midnight = pacific_day(START)[1]
    assert (row["state"], row["reason"], row["until"]) == ("paused", "quota", midnight)
    said = app.post("/youtube/pull", {}, 409)
    assert said["code"] == "paused" and time.strftime("%H:%M", time.localtime(midnight)) in said["detail"]
    app.clock.now = midnight
    assert app.pull(lists=True)["services"][0]["reason"] == "done"
    app.store.change("youtube", app.store.connections()["youtube"]["conn"], {"state": "signed_out", "reason": "signed_out"})
    assert app.post("/youtube/pull", {}, 409)["code"] == "not_connected"


def test_a_pause_that_ends_another_day_is_refused_with_its_date():
    evening = datetime(2026, 12, 22, 21, 30)
    for ends, said in ((datetime(2026, 12, 22, 21, 40), "21:40"), (datetime(2026, 12, 23, 10, 0), "23 Δεκ, 10:00"), (datetime(2027, 5, 1, 0, 5), "1 Μαΐ, 00:05")):
        assert streaming_live._when(ends.timestamp(), evening) == said
    later = time.time() + 3 * DAY
    said = streaming_live._refusal(live_run.Refusal("paused", later)).body.decode()
    assert f"έως τις {streaming_live._when(later, evening)}." in said


def test_a_pull_takes_the_place_of_a_comparison_alone(app):
    night(app)
    app.launch().sign_in().pull()
    gate, real, order = Gate(), live_match.match, []
    app.patch.setattr(live_match, "match", lambda *values: (order.append("compare"), gate()) and real(*values))
    app.service.before = lambda what, asked: order.append(what)
    change_library(app.library, "UPDATE entities SET status = 'x' WHERE id = 'local:1'")
    app.get("/status")
    until(gate.reached.is_set)
    run = app.post("/youtube/pull", {"lists": True})["run"]
    assert app.get("/status")["run"]["id"] == run and order == ["compare"]   # it waits: one thing at a time
    gate.open()
    app.idle()
    assert order == ["compare", "channels", "playlists", "compare"] and app.row()["reason"] == "done"


def test_stop_works_during_an_activation(app):
    night(app)
    app.launch().sign_in().pull()
    gate = Gate()
    app.service.before = lambda what, asked: gate() if what == "channels" else None
    run = app.post("/youtube/pull", {})["run"]
    until(gate.reached.is_set)
    held = maintenance_coordinator.enter_maintenance(timeout_s=1)   # a pull holds nothing that it would wait for
    try:
        assert app.client.post("/api/streaming/accounts", json={"service": "spotify", "label": "x"}).json()["code"] == "dataset_busy"
        app.post("/stop", {"run": run})
        gate.open()
        until(lambda: app.get("/status")["run"] is None)
        assert app.row()["reason"] == "stopped"
        lists = app.get("/lists")
        assert lists["compare"] == "running" and numbers(lists["services"][0]["all"]) == (4, None, None, None, 0, 0, 1)
        app.post("/youtube/disconnect")
        until(lambda: app.row()["state"] == "not_connected")
    finally:
        held.release()


def test_shutdown_returns_within_two_seconds(app):
    night(app)
    app.launch().sign_in()
    gate, live = Gate(), app.live
    app.service.before = lambda what, asked: gate() if what == "playlistItems" else None
    app.begin()   # a sign-in that waits for the browser, too
    app.post("/youtube/pull", {"likes": True, "lists": True})
    until(gate.reached.is_set)
    started = time.monotonic()
    app.quit()
    app.settle(oauth.SIGN_IN_THREAD, loopback.LISTENER_THREAD, live_store.SWEEP_THREAD)
    assert time.monotonic() - started < 2 and app.threads(live_run.RUN_THREAD)   # the request is still on its way
    assert live_run.current() is None
    with pytest.raises(live_store.Closed):
        live.store().connections()
    gate.open()   # a late answer has nowhere to be written
    app.settle(live_run.RUN_THREAD)
    app.service.before = lambda what, asked: None
    row = app.launch().row()
    assert (row["state"], row["reason"]) == ("paused", "stopped") and app.get("/lists")["services"] == []


def test_a_closing_app_waits_for_the_library_to_be_read(app):
    night(app)
    app.launch().sign_in().pull()
    gate, real = Gate(), live_run.snapshot
    app.patch.setattr(live_run, "snapshot", lambda db: gate() or real(db))
    change_library(app.library, "UPDATE entities SET status = 'x' WHERE id = 'local:1'")
    app.get("/status")
    until(gate.reached.is_set)
    threading.Timer(0.1, gate.open).start()
    app.quit()
    assert "live-library-read" not in maintenance_coordinator.active_operations
    app.settle(live_run.RUN_THREAD)


# --- Launch and the file ----------------------------------------------------------------------------------------------

def test_a_file_that_cannot_be_used_now(app, caplog):
    night(app)
    app.launch().sign_in().pull()
    app.quit()
    newer = sqlite3.connect(app.cache)
    newer.execute("PRAGMA user_version = 2")
    newer.close()
    before = app.cache.read_bytes()
    app.launch()
    for path in ("/status", "/lists"):
        assert app.get(path, 409) == {"code": "newer_file", "detail": "Απαιτείται ενημέρωση του CrateMind"}
    assert app.post("/youtube/pull", {"lists": True}, 409)["code"] == "newer_file" and app.cache.read_bytes() == before
    app.quit()
    newer = sqlite3.connect(app.cache)
    newer.execute("PRAGMA user_version = 1")
    newer.close()
    # Another program holds it at the start: the app opens without it, and the next look tries again.
    app.patch.setattr(live_store, "BUSY_MS", 0)
    other = sqlite3.connect(app.cache, isolation_level=None)
    other.execute("BEGIN IMMEDIATE")
    app.launch()
    assert app.get("/status", 500) == {"code": "failed", "detail": live_shapes.REFUSALS["failed"][1]}
    other.execute("ROLLBACK")
    other.close()
    assert app.row()["reason"] == "done" and "OperationalError" in caplog.text


def test_a_corrupt_file_takes_its_password_entries_along(app):
    night(app)
    app.launch().sign_in().pull()
    app.quit()
    app.cache.write_bytes(b"this is no database" * 500)
    app.launch()
    app.settle(oauth.CLEAN_UP_THREAD)
    assert app.vault.kept == {} and app.row()["state"] == "not_connected" and not app.store.entries_orphaned()
    # Also while the app runs, whoever meets it: here the page's own look.
    app.sign_in().pull()
    size = app.cache.stat().st_size
    with app.cache.open("r+b") as file:
        file.seek(4096)
        file.write(b"\xff" * (size - 4096))
    with app.store._lock:
        app.store._db.execute("PRAGMA shrink_memory")
        app.store._db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    assert app.get("/lists", 500)["code"] == "failed"
    until(lambda: app.vault.kept == {})
    assert app.row()["state"] == "not_connected"


def test_a_damaged_page_costs_the_lists_but_not_the_sign_in_or_his_answers(app):
    s = night(app)
    s.playlist("Long", *(s.clip(n, f"Filler - Number {n}") for n in range(100, 400)))
    app.launch().sign_in().pull()
    def horizon():
        return app.get("/items", service="youtube", q="horizon")["items"][0]
    row = horizon()
    app.post("/answers", {"item": row["item"], "entity_id": row["file"]["entity_id"], "decision": "same"}, 200)
    kept = dict(app.vault.kept)
    app.quit()
    content = app.cache.read_bytes()
    with app.cache.open("r+b") as file:
        for at in range(4096, len(content), 4096):
            if b"Filler - Number" in content[at:at + 4096]:
                file.seek(at)
                file.write(b"\xff" * 4096)
    app.launch()
    app.settle(oauth.CLEAN_UP_THREAD)
    assert app.vault.kept == kept and (app.row()["state"], app.row()["reason"]) == ("ready", "never")
    app.pull()
    assert (horizon()["group"], horizon()["why"], horizon()["answered"]) == ("have", "confirmed", True)


# --- What a refused request says --------------------------------------------------------------------------------------

@pytest.mark.parametrize("body", [
    b'{"service": "youtube", "client_id": "NEVER", "client_secret": {"NEVER": 1}, "consent": true}', b'{"NEVER"', b'["NEVER"]', b'"NEVER"',
    b'{"service": "youtube", "client_id": "NEVER", "consent": true}', b'{"service": "youtube", "client_secret": "NEVER", "consent": true}',
    b'{"service": "youtube", "client_id": "NEVER", "client_secret": "NEVER"}', b'{"service": "youtube", "client_id": "NEVER", "client_secret": "NEVER", "consent": "yes"}',
    b'{"service": "NEVER", "client_id": "NEVER", "client_secret": "NEVER", "consent": true}', b"\xffNEVER", b"[" * 9000,
    b'{"service": "youtube", "client_id": "NEVER", "client_secret": "' + b"NEVER" * 4000 + b'", "consent": true}', b""])
def test_a_refused_sign_in_repeats_nothing(app, caplog, capfd, body):
    app.launch()
    answer = app.client.post(LIVE + "/connect", content=body, headers={"Content-Type": "application/json"})
    assert answer.status_code == 422 and answer.json() == {"code": "incomplete", "detail": live_shapes.REFUSALS["incomplete"][1]}
    out, err = capfd.readouterr()
    assert "NEVER" not in answer.text + caplog.text + out + err and not app.cache.exists()


def test_an_error_nobody_expected_leaves_as_a_fixed_code(app, caplog, capfd):
    app.launch()

    def breaks(*_values):
        raise RuntimeError("NEVER")
    for name in ("status", "lists", "items"):
        app.patch.setattr(live_view, name, breaks)
        assert app.get(f"/{name}", 500, service="youtube") == {"code": "failed", "detail": live_shapes.REFUSALS["failed"][1]}
    out, err = capfd.readouterr()
    assert "NEVER" not in caplog.text + out + err and "RuntimeError" in caplog.text


def test_what_a_sign_in_can_end_with(app):
    app.launch()
    app.patch.setattr(live_run.keychain, "supported", lambda: False)
    body = {"service": "youtube", "client_id": CLIENT, "client_secret": SECRET, "consent": True}
    assert app.post("/connect", body, 409) == {"code": "save_refused", "detail": live_shapes.SIGN_IN_FAILURES["save_refused"]}
    app.patch.setattr(live_run.keychain, "supported", lambda: True)
    told = (*live_shapes.SIGN_IN_FAILURES, *STATES["needs_attention"].reasons, *STATES["paused"].reasons)
    for answer, code in ((None, "no_channel"), (refused(403, "accessNotConfigured"), "api_off"), (refused(403, "insufficientPermissions"), "no_scope"),
                         (refused(403, "quotaExceeded"), "down"), (refused(500), "down"), ((200, {"items": 5}), "unknown"), (refused(429), "down")):
        app.service.instead["channels"] = [answer]
        app.service.channel = None if answer is None else {"id": "UC-made-up", "title": "x"}
        app.clock.now += DAY
        begun = app.begin()
        app.back(begun)
        assert app.attempt(begun, "failed") == {"state": "failed", "code": code, "expires_in": 0} and code in told
    assert app.row()["state"] == "not_connected" and app.vault.kept == {}
    # The unit of each of these requests was counted; a day that is full asks nothing.
    app.clock.now += DAY
    app.store.fill_day(pacific_day(app.clock.now)[0])
    app.service.cost()
    begun = app.begin()
    app.back(begun)
    assert app.attempt(begun, "failed")["code"] == "down" and app.service.cost() == 0
    # He refuses in the browser, or closes the dialog.
    begun = app.begin()
    app.back(begun, error="access_denied")
    assert app.attempt(begun, "cancelled") == {"state": "cancelled", "expires_in": 0}
    assert app.get("/connect/made-up") == {"state": "cancelled", "expires_in": 0}


def test_every_route_belongs_to_the_quiet_class():
    from app.api.streaming_live import _Route, router

    assert router.routes and all(isinstance(route, _Route) and route.methods <= {"GET", "POST"} for route in router.routes)
    assert not any(route.body_field for route in router.routes)   # no typed body, whose 422 would repeat it
    with TestClient(create_app(RuntimeProfile.DESKTOP_CORE)) as client:
        assert client.put(LIVE + "/status").status_code == 405
