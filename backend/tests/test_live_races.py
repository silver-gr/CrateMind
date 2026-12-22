"""The live connections when two things happen at once, or half of one: a disconnect or another account against every
writer, two clicks, and a crash on each side of each write of a sign-in (made-up services only, tests/live_service.py)."""
import threading

import pytest

from app.services.streaming_sync import keychain, live_match, live_run, loopback, oauth
from app.services.streaming_sync.keychain import SignIn
from app.services.streaming_sync.live_store import LiveStore
from app.services.streaming_sync.oauth import remote_user
from tests.live_service import SECRET, Gate, app, save_library, until  # noqa: F401 - `app` is a fixture

TABLES = ("lists", "list_items", "items", "links", "answers")


def ready(app):
    """Connected, pulled and compared, with an answer of his."""
    save_library(app.library, (1, "Aster", "Signal", 433.0), (2, "Nova", "Horizon", 300.0))
    s = app.service
    s.playlist("Night", s.clip(1, "Aster - Signal"), s.clip(2, "Nova - Horizon", seconds=304))
    app.launch().sign_in().pull(lists=True)
    item = next(item for item in app.store.items() if item["title"] == "Nova - Horizon")
    app.store.save_answer("youtube", conn(app), keychain.answers_key("youtube", create=True), item["id"], "local:2", "same",
                          {"quick_hash": "hash-2", "path": "/made-up/2.flac", "duration_s": 300.0})
    app.idle()
    s.calls.clear()
    return app


def conn(app, service="youtube"):
    return app.store.connections()[service]["conn"]


def kept(app):
    with app.store.reading() as db:
        return {table: db.execute(f"SELECT count(*) FROM {table}").fetchone()[0] for table in TABLES}


def names(app):
    return [row["name"] for service in app.get("/lists")["services"] for row in service["lists"]]


def another_account(app):
    """Up to the question: the sign-in of another account, begun before whatever it will meet."""
    app.service.channel = {"id": "UC-another", "title": "Another channel"}
    app.service.grant.update(access_token="access-2-NEVER", refresh_token="refresh-2-NEVER")


def ends(app, how, begun=None):
    """His disconnect, or his yes to another account."""
    if how == "disconnect":
        app.post("/youtube/disconnect")
        app.settle(oauth.CLEAN_UP_THREAD)
    else:
        app.back(begun)
        app.attempt(begun, "other_account")
        app.post(f"/connect/{begun['attempt']}/replace")
        app.attempt(begun, "done")


def nothing_of_the_old(app, how):
    app.settle(live_run.RUN_THREAD, oauth.CLEAN_UP_THREAD, oauth.SIGN_IN_THREAD)
    assert kept(app) == dict.fromkeys(TABLES, 0)
    if how == "disconnect":
        assert app.store.connections() == {} and app.vault.kept == {}
    else:
        row = app.store.connections()["youtube"]
        assert (row["state"], row["reason"], row["last_result"], row["account_name"]) == ("connected", "", "", "Another channel")
        assert keychain.read_sign_in("youtube") == SignIn("refresh-2-NEVER", row["conn"], SECRET) and app.vault.names() == ["youtube/sign-in"]
        app.service.playlists.clear()
        app.service.playlist("Theirs", app.service.clip(9))
        assert app.pull(lists=True)["services"][0]["reason"] == "done" and names(app) == ["Theirs"]


# --- Against every writer ---------------------------------------------------------------------------------------------

@pytest.mark.parametrize("how", ["disconnect", "replace"])
@pytest.mark.parametrize("what", ["channels", "playlists", "playlistItems", "videos"])
def test_a_finishing_pull_writes_nothing_more(app, how, what):
    ready(app)
    app.clock.now += 21 * 86400   # everything is read again
    begun = app.begin() if how == "replace" else None
    gate = Gate()

    def hold(asked_for, _asked):
        if asked_for == what and threading.current_thread().name == live_run.RUN_THREAD:
            gate()
    app.service.before = hold
    app.post("/youtube/pull", {"lists": True})
    until(gate.reached.is_set)
    if how == "replace":
        another_account(app)
    ends(app, how, begun)
    gate.open()
    app.settle(live_run.RUN_THREAD)
    app.service.before = lambda *_values: None
    nothing_of_the_old(app, how)


@pytest.mark.parametrize("how", ["disconnect", "replace"])
def test_a_finishing_comparison_writes_nothing_more(app, how):
    ready(app)
    begun = app.begin() if how == "replace" else None
    gate, real = Gate(), live_match.match
    app.patch.setattr(live_match, "match", lambda *values: gate() or real(*values))
    app.post("/youtube/pull", {"lists": True})
    until(gate.reached.is_set)
    if how == "replace":
        another_account(app)
    ends(app, how, begun)
    gate.open()
    app.idle()
    nothing_of_the_old(app, how)


@pytest.mark.parametrize("how", ["disconnect", "replace"])
def test_a_token_that_is_being_saved_does_not_survive(app, how):
    ready(app)
    begun = app.begin() if how == "replace" else None
    gate, plain = Gate(), app.vault.set_password
    app.live.signins._held["youtube"].fresh_until = 0
    app.service.grant.update(access_token="access-new-NEVER", refresh_token="refresh-new-NEVER")

    def slowly(*entry):
        app.vault.set_password = plain
        gate()
        plain(*entry)
    app.vault.set_password = slowly
    app.post("/youtube/pull", {"lists": True})
    until(gate.reached.is_set)   # the service has given a new token, and the store is taking it
    if how == "replace":
        another_account(app)
        app.back(begun)
        app.attempt(begun, "other_account")
        app.post(f"/connect/{begun['attempt']}/replace")
    else:
        app.post("/youtube/disconnect")
        assert app.row()["state"] == "disconnecting"   # at once, though the store is still busy
    gate.open()
    if how == "replace":
        app.attempt(begun, "done")
    nothing_of_the_old(app, how)


@pytest.mark.parametrize("how", ["disconnect", "replace"])
@pytest.mark.parametrize("while_", ["the library is read", "its key is made"])
def test_an_answer_that_is_being_given_leaves_nothing(app, how, while_):
    """Also no key in the password store, which nothing would remove any more."""
    ready(app)
    begun = app.begin() if how == "replace" else None
    item, gate, said = next(item for item in app.store.items() if item["title"] == "Nova - Horizon"), Gate(), []
    if while_ == "its key is made":
        keychain.delete_answers_key("youtube")
        plain = app.vault.set_password

        def slowly(name, *entry):
            if name.endswith("/answers"):
                app.vault.set_password = plain
                gate()
            plain(name, *entry)
        app.vault.set_password = slowly
    else:
        real = live_run.snapshot
        app.patch.setattr(live_run, "snapshot", lambda db: gate() or real(db))
    answer = threading.Thread(target=lambda: said.append(app.client.post(
        "/api/streaming/live/answers", json={"item": item["id"], "entity_id": "local:2", "decision": "different"}).json().get("code")))
    answer.start()
    until(gate.reached.is_set)
    if while_ == "its key is made":   # what removes a key waits until it is made
        threading.Timer(0.2, gate.open).start()
    if how == "replace":
        another_account(app)
    ends(app, how, begun)
    gate.open()
    answer.join(10)
    # Another account waits for the key, so the answer may still have been one of the old account's, and gone with it.
    assert said and said[0] in ("item_gone", "not_connected", *([None] if (how, while_) == ("replace", "its key is made") else []))
    nothing_of_the_old(app, how)


@pytest.mark.parametrize("known", [False, True])
def test_a_late_exchange_writes_nothing(app, known):
    if known:
        ready(app)
    else:
        app.launch()
    gate = Gate()
    app.service.before = lambda what, asked: gate() if what == "token" else None
    begun = app.begin()
    browser = threading.Thread(target=app.back, args=(begun,))
    browser.start()
    until(gate.reached.is_set)
    app.post("/youtube/disconnect")
    assert app.get(f"/connect/{begun['attempt']}")["state"] == "cancelled"
    gate.open()
    browser.join(5)
    app.settle(oauth.SIGN_IN_THREAD, oauth.CLEAN_UP_THREAD)
    assert app.vault.kept == {} and app.row()["state"] == "not_connected"
    nothing_of_the_old(app, "disconnect")   # at most the unit of the question whose account it was


def test_disconnecting_one_service_does_not_wait_for_the_other(app):
    ready(app)
    app.spotify.playlist("Second", app.spotify.track(1, "Signal", "Aster"), "local")
    app.sign_in("spotify", secret="").pull("spotify", lists=True)
    spotify = app.row("spotify")
    assert (spotify["state"], spotify["reason"], spotify["has_secret"]) == ("ready", "done", False)
    assert spotify["sign_in_ends_at"] and app.row()["reason"] == "done"
    services = app.get("/lists")["services"]
    assert [(row["service"], row["all"]["have"], row["all"]["total"]) for row in services] == [("youtube", 2, 2), ("spotify", 1, 1)]
    assert services[1]["lists"][0]["not_tracks"] == 1
    gate = Gate()
    app.clock.now += 21 * 86400
    app.service.before = lambda what, asked: gate() if what == "playlistItems" else None
    run = app.post("/youtube/pull", {"lists": True})["run"]
    until(gate.reached.is_set)
    # One pull at a time over both, but a disconnect needs no turn, and stops no other service's pull.
    assert app.post("/spotify/pull", {"likes": True}, 409)["code"] == "busy"
    app.post("/spotify/disconnect")
    app.settle(oauth.CLEAN_UP_THREAD)
    status = app.get("/status")
    assert [row["state"] for row in status["services"]] == ["running", "not_connected"] and status["run"]["id"] == run
    assert app.vault.names() == ["youtube/answers", "youtube/sign-in"] and names(app) == ["Night"]
    gate.open()
    assert app.idle()["services"][0]["reason"] == "done" and names(app) == ["Night"]


# --- Two clicks -------------------------------------------------------------------------------------------------------

def test_two_clicks_on_each_button(app):
    save_library(app.library, (1, "Aster", "Signal", 433.0))
    app.service.playlist("Night", app.service.clip(1, "Aster - Signal"))
    app.launch()

    def together(*calls):
        answers = []
        threads = [threading.Thread(target=lambda call=call: answers.append(call())) for call in calls]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(10)
        return answers

    def click(path, body=None):
        return lambda: app.client.post("/api/streaming/live" + path, json=body or {})
    # «Σύνδεση»: the later one stands, the other has ended, and one browser page brings the sign-in to its end.
    first, second = together(*[click("/connect", {"service": "youtube", "client_id": "made-up", "client_secret": SECRET, "consent": True})] * 2)
    states = [app.get(f"/connect/{begun.json()['attempt']}")["state"] for begun in (first, second)]
    assert sorted(states) == ["cancelled", "waiting"] and len(app.threads(loopback.LISTENER_THREAD)) == 1
    stands = (first, second)[states.index("waiting")].json()
    app.back(stands)
    app.back(stands)   # the browser asks twice
    app.attempt(stands, "done")
    assert app.service.cost("channels") == 1
    # «Ενημέρωση»
    gate = Gate()
    app.service.before = lambda what, asked: gate() if what == "channels" else None
    answers = together(*[click("/youtube/pull", {"lists": True})] * 2)
    assert sorted(answer.status_code for answer in answers) == [202, 409]
    run = next(answer.json()["run"] for answer in answers if answer.status_code == 202)
    # «Διακοπή»
    assert [answer.status_code for answer in together(*[click("/stop", {"run": run})] * 2)] == [202] * 2
    gate.open()
    assert app.idle()["services"][0]["reason"] == "stopped"
    assert app.pull(lists=True)["services"][0]["reason"] == "done"
    # «Όχι»: the first one makes the key, and there is one answer
    item = app.get("/items", service="youtube")["items"][0]
    answers = together(*[click("/answers", {"item": item["item"], "entity_id": "local:1", "decision": "different"})] * 2)
    assert [(answer.status_code, answer.json()["group"]) for answer in answers] == [(200, "not_found")] * 2
    assert kept(app)["answers"] == 1 and app.vault.names() == ["youtube/answers", "youtube/sign-in"]
    # «Άκυρο»
    begun = app.begin()
    assert [answer.status_code for answer in together(*[click(f"/connect/{begun['attempt']}/cancel")] * 2)] == [202] * 2
    assert app.get(f"/connect/{begun['attempt']}")["state"] == "cancelled" and app.row()["state"] == "ready"
    # «Συνέχεια» with another account
    another_account(app)
    begun = app.begin()
    app.back(begun)
    asked = app.attempt(begun, "other_account")
    assert 100 < asked["expires_in"] <= 120 and names(app) == ["Night"]
    assert [answer.status_code for answer in together(*[click(f"/connect/{begun['attempt']}/replace")] * 2)] == [202] * 2
    app.attempt(begun, "done")
    assert app.row()["account_name"] == "Another channel" and app.get("/lists")["services"] == []
    # «Αποσύνδεση»
    app.service.cost()
    assert [answer.status_code for answer in together(*[click("/youtube/disconnect")] * 2)] == [202] * 2
    until(lambda: app.row()["state"] == "not_connected")
    app.settle(oauth.CLEAN_UP_THREAD)
    assert [what for what, _ in app.service.calls] == ["revoke"] and app.vault.kept == {}


# --- A crash ----------------------------------------------------------------------------------------------------------

class Crash(BaseException):
    """The app is gone in the middle of a thread."""


WRITES = {   # of each kind of sign-in, in order
    "first": ("begin", "set", "change"), "again": ("set", "change"), "another": ("delete", "begin", "set", "change")}


@pytest.mark.filterwarnings("ignore::pytest.PytestUnhandledThreadExceptionWarning")
@pytest.mark.parametrize("side", ["before", "after"])
@pytest.mark.parametrize("kind,write", [(kind, write) for kind, writes in WRITES.items() for write in writes])
def test_a_crash_on_each_side_of_each_write_of_a_sign_in(app, kind, write, side):
    if kind == "first":
        save_library(app.library, (1, "Aster", "Signal", 433.0))
        app.launch()
    else:
        ready(app)
    old = app.store.connections()["youtube"]["remote_user"] if kind != "first" else None
    if kind == "another":
        another_account(app)
    crashed = threading.Event()

    def crashing(real, meant=lambda *_values, **_more: True):
        def call(*values, **more):
            if not meant(*values, **more):
                return real(*values, **more)
            if side == "after":
                real(*values, **more)
            crashed.set()
            raise Crash
        return call
    begun = app.begin()
    with app.patch.context() as patch:
        if write in ("begin", "change"):
            patch.setattr(LiveStore, write, crashing(getattr(LiveStore, write), lambda *values, **_more: write == "begin" or "conn" in values[3]))
        else:
            patch.setattr(app.vault, f"{write}_password", crashing(getattr(app.vault, f"{write}_password")))
        app.back(begun)
        if kind == "another":
            app.attempt(begun, "other_account")
            app.post(f"/connect/{begun['attempt']}/replace")
        assert crashed.wait(10)
        app.settle(oauth.SIGN_IN_THREAD)
        app.quit()
    app.launch()
    app.settle(oauth.CLEAN_UP_THREAD)
    row, rows = app.store.connections().get("youtube") if app.store else None, kept(app) if app.store else None
    last = write == "change" and side == "after"
    begun_over = kind == "first" or kind == "another" and (write in ("set", "change") or (write, side) == ("begin", "after"))
    if begun_over and not last:
        # Half a sign-in: nothing of it is left, and nothing of the account it had already taken the place of.
        assert row is None and (rows is None or not any(rows.values())) and app.vault.kept == {}
        app.sign_in()
        return
    assert row["state"] == "connected"
    if begun_over:
        assert row["remote_user"] == remote_user("youtube", app.service.channel["id"]) and rows["lists"] == rows["answers"] == 0
        assert keychain.read_sign_in("youtube").conn == row["conn"]
        return
    # The old account, whole: its lists and his answers never go with a sign-in that did not finish.
    assert row["remote_user"] == old and rows["lists"] == 1 and rows["answers"] == 1 and names(app) == ["Night"]
    said = app.pull(lists=True)["services"][0]
    fits = kind == "another" or (write, side) == ("set", "before") or last
    if kind == "another":
        assert said["state"] == "needs_attention" and said["reason"] == "signed_out"   # the made-up service is of the other one now
    else:
        assert (said["state"], said["reason"]) == (("ready", "done") if fits else ("needs_attention", "signed_out"))
    assert kept(app)["lists"] == kept(app)["answers"] == 1


def test_a_disconnect_that_a_crash_cut_is_finished_at_the_next_launch(app):
    ready(app)
    with app.patch.context() as patch:
        patch.setattr(oauth.SignIns, "_clean_up", lambda *_values: None)
        app.post("/youtube/disconnect")
        assert app.row()["state"] == "disconnecting" and kept(app)["lists"] == 1 and app.get("/lists")["services"] == []
        app.quit()
    app.launch()
    app.settle(oauth.CLEAN_UP_THREAD)
    assert app.store.connections() == {} and not any(kept(app).values()) and app.vault.kept == {}


def test_a_lost_store_entry_keeps_lists_and_answers(app):
    ready(app)
    before = kept(app)
    keychain.delete_sign_in("youtube")   # he removed it by hand, or the Mac lost it over an update
    app.quit()
    app.vault.events.clear()
    app.launch()
    assert app.row()["state"] == "ready" and app.vault.events == []   # nobody is asked anything at a start
    row = app.pull(lists=True)["services"][0]
    assert (row["state"], row["reason"], row["has_secret"], kept(app)) == ("needs_attention", "signed_out", False, before)
    assert names(app) == ["Night"] and app.service.calls == []
    found = {row["title"]: (row["group"], row["answered"]) for row in app.get("/items", service="youtube")["items"]}
    assert found == {"Aster - Signal": ("have", False), "Nova - Horizon": ("have", True)}
    assert app.post("/youtube/pull", {}, 409)["code"] == "not_connected"
    row = app.sign_in().row()   # the same account: everything goes on, and the first pull finishes what was asked for
    assert (row["state"], row["reason"], row["has_secret"]) == ("paused", "stopped", True) and kept(app) == before
    assert app.pull(lists=True)["services"][0]["reason"] == "done"


def test_a_store_that_could_not_look_can_be_asked_again(app):
    ready(app)
    app.quit()
    app.launch()
    app.vault.refuse = {"get"}
    row = app.pull(lists=True)["services"][0]
    assert (row["state"], row["reason"], row["has_secret"], row["want"]["lists"]) == ("needs_attention", "store_unavailable", True, True)
    app.vault.refuse = set()
    row = app.pull()["services"][0]   # no new sign-in is needed: the pull itself looks again
    assert (row["state"], row["reason"]) == ("ready", "done")
