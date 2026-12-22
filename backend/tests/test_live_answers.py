"""His answers on a «Ίσως» row, from a press to the row that follows it (POST /answers), over a made-up YouTube, password
store and library (tests/live_service.py)."""
import pytest

from app.services.streaming_sync import keychain, live_match, live_run, live_shapes
from app.services.streaming_sync.live_store import KEEP
from tests.live_service import LIVE, Gate, app, change_library, save_library, until  # noqa: F401 - `app` is a fixture

NOT_FOUND = ("not_found", None, None, False)
REFUSALS = live_shapes.REFUSALS


def night(app):
    """«Nova - Horizon» is 4 s from one file and 4.5 s from another; «Aster - Signal» is two files alike, apart in the
    library; nothing is like «Vega - Elsewhere»."""
    save_library(app.library, (1, "Nova", "Horizon", 300.0), (2, "Nova", "Horizon", 308.5), (3, "Aster", "Signal", 433.0),
                 (4, "Aster", "Signal", 433.5))
    s = app.service
    s.playlist("Night", s.clip(1, "Nova - Horizon", seconds=304), s.clip(2, "Aster - Signal"), s.clip(3, "Vega - Elsewhere"))
    return app.launch().sign_in()


def shown(row):
    return row["group"], row["why"], row["file"] and row["file"]["entity_id"], row["answered"]


def rows(app):
    return {row["title"]: row for row in app.get("/items", service="youtube")["items"]}


def press(app, row, decision, entity_id=None, status=200):
    return app.post("/answers", {"item": row["item"], "entity_id": entity_id or row["file"]["entity_id"], "decision": decision}, status)


def test_yes_no_a_second_no_and_undo(app):
    night(app).pull(lists=True)
    row = rows(app)["Nova - Horizon"]
    assert shown(row) == ("maybe", "other_length", "local:1", False) and app.vault.names() == ["youtube/sign-in"]
    row = press(app, row, "same")
    assert shown(row) == ("have", "confirmed", "local:1", True) and row == rows(app)["Nova - Horizon"]   # the row as /items gives it
    assert app.vault.names() == ["youtube/answers", "youtube/sign-in"]
    assert [row["have"] for row in app.get("/lists")["services"][0]["lists"]] == [1]
    row = press(app, row, "clear")   # «Αναίρεση»
    assert shown(row) == ("maybe", "other_length", "local:1", False)
    row = press(app, row, "different")   # the next likely file is there at once
    assert shown(row) == ("maybe", "other_length", "local:2", False)
    row = press(app, row, "different")   # and the two refusals stand together
    assert shown(row) == shown(rows(app)["Nova - Horizon"]) == NOT_FOUND
    assert shown(press(app, row, "clear", "local:1")) == ("maybe", "other_length", "local:1", False)
    assert shown(press(app, row, "same", "local:2")) == ("have", "confirmed", "local:2", True)   # a no that he takes back


def test_a_no_that_settles_two_files(app):
    night(app).pull(lists=True)
    row = rows(app)["Aster - Signal"]
    assert shown(row) == ("maybe", "two_files", "local:3", False)
    assert shown(press(app, row, "different")) == ("have", "same_track", "local:4", False)   # a ✓ of the match, not of his


def test_an_answer_moves_its_own_row_and_starts_no_comparison(app):
    night(app).pull(lists=True)
    calls, real = [], live_match.match
    app.patch.setattr(live_match, "match", lambda items, *more: calls.append(len(items)) or real(items, *more))
    press(app, rows(app)["Nova - Horizon"], "different")
    press(app, rows(app)["Aster - Signal"], "same")
    seen = app.store.comparison()
    assert app.idle()["compare"] == "ready" and calls == [1, 1] and seen["compared"] == seen["revision"]
    shows = {title: shown(row) for title, row in rows(app).items()}
    # A whole comparison would say the same of every row.
    change_library(app.library, "UPDATE entities SET status = 'x' WHERE id = 'local:1'")
    assert app.idle()["compare"] == "ready" and calls == [1, 1, 3] and {title: shown(row) for title, row in rows(app).items()} == shows
    # Over an older comparison an answer leaves the new one to be made.
    row = rows(app)["Aster - Signal"]
    app.store.change("youtube", app.store.connections()["youtube"]["conn"], {"last_result": "done"})
    press(app, row, "clear")
    assert app.idle() and calls[3:] == [1, 3]


def test_a_similar_title_is_asked_of_all_the_entries(app):
    """A file is a lead for its closest entry only, also right after an answer."""
    save_library(app.library, (1, "Aster", "Broken Signal", 433.0), (2, "Aster", "Broken Signals", 437.0))
    s = app.service
    s.playlist("Night", s.clip(1, "Aster - Broken Signal"), s.clip(2, "Aster - Broken Signals"))
    app.launch().sign_in().pull(lists=True)
    found = rows(app)["Aster - Broken Signals"]
    assert shown(found)[1:3] == ("other_length", "local:2")
    calls, real = [], live_match.match

    def noted(items, *more):
        links = real(items, *more)
        calls.append((len(items), [link["why"] for link in links]))
        return links
    app.patch.setattr(live_match, "match", noted)
    assert shown(press(app, found, "different")) == NOT_FOUND
    assert calls == [(1, ["similar_title"]), (2, ["same_track"])]   # alone it would have the other entry's file for a lead


def test_what_is_not_there_any_more(app):
    app.launch()
    body = {"item": 1, "entity_id": "local:1", "decision": "same"}
    assert app.post("/answers", body, 404) == {"code": "item_gone", "detail": REFUSALS["item_gone"][1]}   # nothing was ever connected
    night(app).pull(lists=True)
    row = rows(app)["Nova - Horizon"]
    assert press(app, row, "same", "local:99", 404) == {"code": "file_gone", "detail": REFUSALS["file_gone"][1]}
    assert press(app, {**row, "item": 99}, "same", status=404)["code"] == "item_gone"
    for bad in ({"item": "1"}, {"item": True}, {"item": 2 ** 70}, {"item": None}, {"entity_id": 5}, {"decision": "maybe"}, {"decision": ["NEVER"]}):
        said = app.post("/answers", {"item": row["item"], "entity_id": "local:1", "decision": "same", **bad}, 422)
        assert said == {"code": "incomplete", "detail": REFUSALS["incomplete"][1]}
    # The list was read again without it, or its thirty days are over.
    app.service.playlists["PLNight"].update(etag="etag-2", entries=["v0000000002"])
    app.pull()
    assert press(app, row, "same", status=404)["code"] == "item_gone"
    app.clock.now += KEEP
    assert press(app, {**row, "item": row["item"] + 1}, "same", status=404)["code"] == "item_gone"
    assert app.vault.names() == ["youtube/sign-in"]   # a refused answer makes no key


def test_a_store_that_could_not_look_keeps_nothing_and_makes_no_key(app):
    night(app).pull(lists=True)
    row, before = rows(app)["Nova - Horizon"], app.store.comparison()
    app.vault.refuse, app.vault.events = {"get"}, []
    said = press(app, row, "different", status=409)
    assert said == {"code": "store_unavailable", "detail": "Η απάντηση δεν αποθηκεύτηκε: ο χώρος κωδικών του υπολογιστή δεν είναι διαθέσιμος."}
    assert app.vault.events == [("get", "youtube/answers")] and app.store.comparison() == before
    app.vault.refuse = {"set"}   # it says that there is none, and does not take one
    assert press(app, row, "different", status=409)["code"] == "store_unavailable"
    app.vault.refuse = set()
    assert app.vault.names() == ["youtube/sign-in"] and shown(rows(app)["Nova - Horizon"]) == shown(row)
    assert shown(press(app, row, "clear")) == shown(row) and app.vault.names() == ["youtube/sign-in"]   # nothing to take back, no key for it
    assert shown(press(app, row, "different"))[2] == "local:2"


def test_an_answer_is_tied_again_after_an_expiry(app):
    night(app).pull(lists=True)
    press(app, rows(app)["Nova - Horizon"], "same")
    press(app, rows(app)["Aster - Signal"], "different")
    app.clock.now += KEEP
    app.timers.set.run()
    assert app.get("/lists")["services"] == [] and app.store.answers_wait() == ["youtube"]
    app.pull()
    found = {title: shown(row) for title, row in rows(app).items()}
    assert found["Nova - Horizon"] == ("have", "confirmed", "local:1", True) and found["Aster - Signal"] == ("have", "same_track", "local:4", False)


def test_an_answer_can_be_taken_back_after_its_key_was_lost(app):
    night(app).pull(lists=True)
    row = press(app, rows(app)["Nova - Horizon"], "same")
    keychain.delete_answers_key("youtube")   # by hand, in the computer's own store
    assert shown(press(app, row, "clear")) == ("maybe", "other_length", "local:1", False)


def test_nothing_is_written_while_the_library_is_held(app):
    night(app).pull(lists=True)
    row, before = rows(app)["Nova - Horizon"], app.store.comparison()
    held = live_run.maintenance_coordinator.enter_maintenance(timeout_s=1)
    try:
        assert press(app, row, "same", status=500)["code"] == "failed"
    finally:
        held.release()
    assert app.store.comparison() == before and app.vault.names() == ["youtube/sign-in"]


@pytest.mark.parametrize("signed_out", [True, False])
def test_an_answer_needs_no_sign_in(app, signed_out):
    """Lists that were read stay, and can be answered, until they expire."""
    night(app).pull(lists=True)
    app.store.change("youtube", app.store.connections()["youtube"]["conn"],
                     {"state": "signed_out" if signed_out else "setup", "reason": "signed_out" if signed_out else "api_off"})
    app.idle()
    assert shown(press(app, rows(app)["Nova - Horizon"], "same")) == ("have", "confirmed", "local:1", True)


def test_an_answer_during_a_comparison_is_in_the_next_one(app):
    night(app).pull(lists=True)
    row, gate, real = rows(app)["Nova - Horizon"], Gate(), live_match.match

    def held(items, *more):
        if len(list(items)) > 1:
            gate()
        return real(items, *more)
    app.patch.setattr(live_match, "match", held)
    change_library(app.library, "UPDATE entities SET status = 'x' WHERE id = 'local:1'")
    app.get("/status")
    until(gate.reached.is_set)
    assert shown(press(app, row, "same")) == ("have", "confirmed", "local:1", True)   # it does not wait for it
    gate.open()
    assert app.idle()["compare"] == "ready" and shown(rows(app)["Nova - Horizon"]) == ("have", "confirmed", "local:1", True)
    seen = app.store.comparison()
    assert seen["compared"] == seen["revision"]


def test_the_web_runner_takes_no_answer(client):
    assert client.post(LIVE + "/answers", json={"item": 1, "entity_id": "local:1", "decision": "same"}).status_code == 404
