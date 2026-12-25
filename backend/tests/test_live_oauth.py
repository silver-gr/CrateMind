"""oauth: a sign-in from the first click to the disconnect. The services, the store and the password store are made up;
only the listener on 127.0.0.1 is real, and the test is the browser."""
import base64
import errno
import hashlib
import http.client
import logging
import threading
import time
from urllib import error
from urllib.parse import parse_qs, parse_qsl, urlencode, urlsplit

import pytest

from app.services.streaming_sync import keychain, live_http, loopback, oauth
from app.services.streaming_sync.keychain import SignIn
from app.services.streaming_sync.live_shapes import ATTEMPT_STATES, REFUSALS, SIGN_IN_FAILURES, STATES
from app.services.streaming_sync.oauth import Account, Refused, Row, SignIns, remote_user
from tests.test_live_http import Wire
from tests.test_live_keychain import Vault

CLIENT, SECRET = "made-up-client-id", "made-up-secret-NEVER"
GOOGLE = "https://www.googleapis.com/auth/youtube.readonly"
OFFLINE = error.URLError(OSError(errno.ENETUNREACH, "NEVER"))
SOON = 30   # seconds: far more than anything here needs, so that a busy computer fails no test


class Told:
    """A service's lock that says when a thread comes to it while another one holds it."""

    def __init__(self):
        self._lock, self.came = threading.Lock(), threading.Event()

    def __enter__(self):
        if not self._lock.acquire(blocking=False):
            self.came.set()
            self._lock.acquire()

    def __exit__(self, *_error):
        self._lock.release()


class Rows:
    """The store as `oauth.Rows` describes it, in memory. `lists` stands for everything a purge takes."""

    def __init__(self, events):
        self.rows, self.lists, self.events = {}, {}, events

    def _is(self, service, conn):
        row = self.rows.get(service)
        return (row and row["conn"]) == conn and not (row and row["state"] == "disconnecting")

    def connection(self, service):
        row = self.rows.get(service)
        return row and Row(row["conn"], row["state"], row["new"].client_id, row["new"].remote_user)

    def start(self, service, conn, new):
        if not self._is(service, conn):
            return False
        self.events.append(("start", service))
        self.lists.pop(service, None)
        self.rows[service] = {"conn": new.conn, "state": "pending", "reason": "", "new": new}
        return True

    def connect(self, service, conn, new):
        if not self._is(service, conn):
            return False
        self.events.append(("connect", service))
        self.rows[service] = {"conn": new.conn, "state": "connected", "reason": "", "new": new}
        return True

    def attention(self, service, conn, state, reason):
        if not self._is(service, conn):
            return False
        self.events.append(("attention", service))
        self.rows[service].update(reason=reason, **({"state": state} if state else {}))
        return True

    def disconnecting(self, service):
        if service in self.rows:
            self.rows[service].update(state="disconnecting", reason="working")
        return service in self.rows

    def purge(self, service):
        self.events.append(("purge", service))
        self.lists.pop(service, None)

    def not_removed(self, service):
        self.rows[service]["reason"] = "not_removed"

    def remove(self, service):
        self.events.append(("remove", service))
        self.lists.pop(service, None)
        self.rows.pop(service, None)


class World:
    def __init__(self):
        self.events = []
        self.rows, self.vault, self.wire = Rows(self.events), Vault(self.events), Wire()
        self.account = Account("UC-made-up", "Made-up name")
        self.signins = SignIns(self.rows, self.who)

    def who(self, service, access):
        self.asked_with = access
        if isinstance(self.account, Exception):
            raise self.account
        return self.account

    # What the services answer.

    def grant(self, service="youtube", access="access-1-NEVER", refresh="refresh-1-NEVER", **more):
        scope = oauth.PROVIDERS[service].scope + " something.else"
        body = {"access_token": access, "refresh_token": refresh, "expires_in": 3600, "scope": scope, **more}
        return 200, {name: value for name, value in body.items() if value is not None}

    # His side.

    def begin(self, service="youtube", client=CLIENT, secret=SECRET):
        begun = self.signins.begin(service, client, secret)
        self.id, self.address = begun["attempt"], dict(parse_qsl(urlsplit(begun["authorize_url"]).query))
        return begun

    def browser(self, **answer):
        """What the browser does with the answer of the service; it returns the page."""
        where = urlsplit(self.address["redirect_uri"])
        connection = http.client.HTTPConnection(where.hostname, where.port, timeout=5)
        try:
            connection.request("GET", f"{where.path}?{urlencode({'state': self.address['state'], **(answer or {'code': 'code-NEVER'})})}")
            return connection.getresponse().read().decode()
        finally:
            connection.close()

    def until(self, *states):
        ends = time.monotonic() + SOON
        while (view := self.signins.attempt(self.id))["state"] not in states:
            assert view["state"] in ATTEMPT_STATES and time.monotonic() < ends, view
            time.sleep(0.005)
        return view

    def sign_in(self, service="youtube", *answers, client=CLIENT, secret=SECRET):
        """The whole of it: (state, code) at its end, or the question about another account."""
        self.wire.answers = list(answers) or [self.grant(service)]
        self.begin(service, client, secret)
        self.browser()
        view = self.until("done", "failed", "cancelled", "expired", "other_account")
        return view["state"], view.get("code", "")

    def connected(self, service="youtube", **grant):
        """A connection with something in its cache and an answer of his; the counters start again after it."""
        assert self.sign_in(service, self.grant(service, **grant)) == ("done", "")
        self.rows.lists[service] = "his lists and answers"
        self.key = keychain.answers_key(service, create=True)
        self.events.clear()
        self.wire.asked.clear()
        return self.rows.rows[service]["conn"]

    def restart(self):
        self.signins.close()
        self.signins = SignIns(self.rows, self.who)
        self.events.clear()

    def someone_waits(self, service="youtube"):
        """An event that is set when a thread finds the service's lock taken, so with everything done that it does before."""
        lock = self.signins._locks[service] = Told()
        return lock.came

    def expire(self, service="youtube"):
        self.signins._held[service].fresh_until = 0

    def snapshot(self):
        return {s: dict(row) for s, row in self.rows.rows.items()}, dict(self.rows.lists), dict(self.vault.kept)

    def idle(self, *names):
        ends = time.monotonic() + SOON
        for thread in threading.enumerate():
            if thread.name in names:
                thread.join(max(0, ends - time.monotonic()))
        return not [t.name for t in threading.enumerate() if t.name in names]


@pytest.fixture
def world(monkeypatch):
    made = World()
    monkeypatch.setattr(keychain, "backend", lambda: made.vault)
    monkeypatch.setattr(keychain, "supported", lambda: True)
    monkeypatch.setattr(live_http, "_open", made.wire)
    # The registered port may be in use on the computer the tests run on.
    monkeypatch.setitem(oauth.PROVIDERS, "spotify", oauth.PROVIDERS["spotify"]._replace(port=0))
    yield made
    made.signins.close()
    assert made.idle(oauth.SIGN_IN_THREAD, oauth.CLEAN_UP_THREAD, loopback.LISTENER_THREAD)


# --- The address and the exchange -------------------------------------------------------------------------------------

def test_the_authorize_address_is_made_of_fixed_parts(world):
    begun = world.begin()
    where, asked = urlsplit(begun["authorize_url"]), world.address
    assert f"{where.scheme}://{where.netloc}{where.path}" == "https://accounts.google.com/o/oauth2/v2/auth"
    assert {name: asked[name] for name in asked if name not in ("state", "code_challenge")} == {
        "client_id": CLIENT, "redirect_uri": begun["redirect_uri"], "response_type": "code", "scope": GOOGLE,
        "code_challenge_method": "S256", "access_type": "offline", "prompt": "consent"}
    assert len(base64.urlsafe_b64decode(asked["state"] + "=")) == 32 and begun["expires_in"] == 300
    assert SECRET not in str(begun)
    first = dict(asked)
    begun = world.begin("spotify", secret="")
    where, asked = urlsplit(begun["authorize_url"]), world.address
    assert f"{where.scheme}://{where.netloc}{where.path}" == "https://accounts.spotify.com/authorize"
    assert {name: asked[name] for name in asked if name not in ("state", "code_challenge")} == {
        "client_id": CLIENT, "redirect_uri": begun["redirect_uri"], "response_type": "code",
        "scope": "user-library-read playlist-read-private playlist-read-collaborative", "code_challenge_method": "S256"}
    assert asked["state"] != first["state"] and asked["code_challenge"] != first["code_challenge"]
    assert all(value == [asked[name]] for name, value in parse_qs(where.query).items())


def test_spotify_has_its_registered_port_and_no_secret():
    spotify, youtube = oauth.PROVIDERS["spotify"], oauth.PROVIDERS["youtube"]
    assert (spotify.port, spotify.secret, spotify.revoke, spotify.lasts) == (43117, False, "", 180 * 24 * 3600)
    assert (youtube.port, youtube.secret, youtube.lasts) == (0, True, None)
    for provider in (spotify, youtube):
        assert all(urlsplit(url).netloc in live_http.HOSTS for url in (provider.token, provider.revoke) if url)


def test_a_first_sign_in_exchanges_asks_who_and_saves_in_order(world):
    before = int(time.time())
    assert world.sign_in() == ("done", "")
    exchange, = world.wire.asked
    assert (exchange.method, exchange.url) == ("POST", "https://oauth2.googleapis.com/token")
    verifier = exchange.form.pop("code_verifier")
    assert exchange.form == {"grant_type": "authorization_code", "code": "code-NEVER", "client_id": CLIENT, "client_secret": SECRET,
                             "redirect_uri": world.address["redirect_uri"]}
    digest = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    assert digest == world.address["code_challenge"] and 43 <= len(verifier) <= 128
    assert world.asked_with == "access-1-NEVER"
    row = world.rows.rows["youtube"]
    assert (row["state"], row["reason"]) == ("connected", "")
    new = row["new"]
    assert (new.client_id, new.account_name, new.sign_in_ends_at) == (CLIENT, "Made-up name", None)
    assert new.remote_user == remote_user("youtube", "UC-made-up") and "UC-made-up" not in new.remote_user
    assert before <= new.signed_in_at <= time.time()
    assert keychain.read_sign_in("youtube") == SignIn("refresh-1-NEVER", row["conn"], SECRET)
    writes = [event for event in world.events if event[0] in ("start", "set", "connect")]
    assert writes == [("start", "youtube"), ("set", "youtube/sign-in"), ("connect", "youtube")]
    # The first pull needs no refresh.
    assert world.signins.token("youtube", row["conn"]) == "access-1-NEVER" and len(world.wire.asked) == 1


def test_spotify_signs_in_without_a_secret_for_180_days(world):
    assert world.sign_in("spotify", secret=SECRET) == ("done", "")
    assert "client_secret" not in world.wire.asked[0].form and SECRET not in str(world.vault.kept)
    new = world.rows.rows["spotify"]["new"]
    assert new.sign_in_ends_at == new.signed_in_at + 180 * 86400
    # Google names an end only for a project in Testing.
    assert world.sign_in("youtube", world.grant(refresh_token_expires_in=604800)) == ("done", "")
    new = world.rows.rows["youtube"]["new"]
    assert new.sign_in_ends_at == new.signed_in_at + 604800


def test_what_the_browser_brings_back(world):
    for answer, end in (({"error": "access_denied"}, ("cancelled", None)), ({"error": "server_error"}, ("failed", "unknown"))):
        world.begin()
        world.browser(**answer)
        view = world.until("cancelled", "failed")
        assert (view["state"], view.get("code")) == end
    assert world.wire.asked == [] and world.snapshot() == ({}, {}, {})


def test_nobody_answers_in_time(world, monkeypatch):
    monkeypatch.setattr(loopback, "WAIT_SECONDS", 0.05)
    world.begin()
    assert world.until("expired") == {"state": "expired", "expires_in": 0}


# --- The token table: a first sign-in, the same account again, another account ----------------------------------------

REFUSED = {   # what the token address says -> the code of the failed attempt
    "no refresh token": ((200, {"access_token": "access-2-NEVER", "expires_in": 3600, "scope": GOOGLE}), "no_refresh_token"),
    "invalid_grant": ((400, {"error": "invalid_grant", "error_description": "NEVER"}), "unknown"),
    "invalid_client": ((401, {"error": "invalid_client"}), "bad_client"),
    "unauthorized_client": ((400, {"error": "unauthorized_client"}), "bad_client"),
    "deleted_client": ((401, {"error": "deleted_client"}), "bad_client"),
    "429": ((429, {}, {"Retry-After": "30"}), "down"),
    "503": ((503, b"<html>"), "down"),
    "no network": (OFFLINE, "offline"),
    "no answer": (TimeoutError(), "down"),
    "another shape": ((200, {"token": "NEVER"}), "unknown"),
    "a token that breaks a header": ((200, {"access_token": "NEVER\nX: y", "refresh_token": "r"}), "unknown"),
    "too little granted": ((200, {"access_token": "a", "refresh_token": "r", "scope": "openid"}), "no_scope"),
}


@pytest.mark.parametrize("case", REFUSED)
@pytest.mark.parametrize("kind", ["first", "again", "another"])
def test_a_refused_sign_in_keeps_nothing_new_and_leaves_the_old_one(world, kind, case):
    answer, code = REFUSED[case]
    if kind != "first":
        world.connected()
    if kind == "another":
        world.account = Account("UC-another", "Another name")
    before = world.snapshot()
    assert world.sign_in("youtube", answer) == ("failed", code)
    assert code in SIGN_IN_FAILURES or code in STATES["needs_attention"].reasons or code in STATES["paused"].reasons
    assert world.snapshot() == before
    assert not [event for event in world.events if event[0] not in ("get",)]


@pytest.mark.parametrize("kind", ["first", "again"])
def test_an_account_that_cannot_be_used_ends_the_sign_in(world, kind):
    if kind == "again":
        world.connected()
    before = world.snapshot()
    for problem, code in ((Refused("no_channel"), "no_channel"), (Refused("slow_down"), "down"), (RuntimeError("NEVER"), "unknown")):
        world.account = problem
        assert world.sign_in() == ("failed", code)
        assert world.snapshot() == before


def test_the_same_account_again_keeps_lists_and_answers(world):
    old = world.connected()
    assert world.sign_in("youtube", world.grant(refresh="refresh-2-NEVER"), client="a-new-client", secret="its-secret-NEVER") == ("done", "")
    row = world.rows.rows["youtube"]
    assert row["conn"] != old and row["new"].client_id == "a-new-client"
    assert keychain.read_sign_in("youtube") == SignIn("refresh-2-NEVER", row["conn"], "its-secret-NEVER")
    assert world.rows.lists == {"youtube": "his lists and answers"} and keychain.answers_key("youtube") == world.key
    assert [e for e in world.events if e[0] in ("start", "set", "connect", "purge", "delete")] == [("set", "youtube/sign-in"), ("connect", "youtube")]
    with pytest.raises(Refused, match="stopped"):   # a pull of the sign-in before it
        world.signins.token("youtube", old)


def test_another_account_is_asked_about_and_then_replaces_everything(world):
    old = world.connected()
    world.account = Account("UC-another", "Another name")
    before = world.snapshot()
    assert world.sign_in("youtube", world.grant(refresh="refresh-2-NEVER")) == ("other_account", "")
    assert world.snapshot() == before and 100 < world.signins.attempt(world.id)["expires_in"] <= 120
    world.signins.replace(world.id)
    world.signins.replace(world.id)
    assert world.until("done")["state"] == "done"
    row = world.rows.rows["youtube"]
    assert row["conn"] != old and row["new"].remote_user == remote_user("youtube", "UC-another")
    assert world.rows.lists == {} and world.vault.names() == ["youtube/sign-in"]
    assert keychain.read_sign_in("youtube").conn == row["conn"]
    assert [e for e in world.events if e[0] in ("start", "set", "connect", "delete")] == [
        ("delete", "youtube/answers"), ("start", "youtube"), ("set", "youtube/sign-in"), ("connect", "youtube")]


def test_another_account_refused_or_not_answered_changes_nothing(world, monkeypatch):
    world.connected()
    world.account = Account("UC-another", "Another name")
    before = world.snapshot()
    assert world.sign_in() == ("other_account", "")
    world.signins.cancel(world.id)
    world.signins.cancel(world.id)
    world.signins.replace(world.id)   # too late
    assert world.until("cancelled")["state"] == "cancelled"
    monkeypatch.setattr(oauth, "REPLACE_SECONDS", 0.05)
    world.sign_in()
    assert world.until("expired")["state"] == "expired"
    assert world.idle(oauth.SIGN_IN_THREAD) and world.snapshot() == before


# --- The password store refuses ---------------------------------------------------------------------------------------

def test_a_refused_save_is_no_sign_in(world):
    world.vault.refuse = {"set"}
    assert world.sign_in() == ("failed", "save_refused")
    assert world.snapshot() == ({}, {}, {})


def test_a_refused_save_of_the_same_account_keeps_its_row(world):
    conn = world.connected()
    rows, lists, _kept = world.snapshot()
    world.vault.refuse = {"set"}
    assert world.sign_in() == ("failed", "save_refused")
    assert world.snapshot()[:2] == (rows, lists) and keychain.answers_key("youtube") == world.key
    # The Mac lost the old entry on the way. This run goes on with what it holds; after a restart it reads as expired.
    assert world.signins.token("youtube", conn) == "access-1-NEVER"
    world.restart()
    with pytest.raises(Refused, match="signed_out"):
        world.signins.token("youtube", conn)
    assert world.rows.lists == lists and keychain.answers_key("youtube") == world.key


def test_a_refused_removal_of_the_old_answers_key_stops_a_replacement(world):
    world.connected()
    world.account = Account("UC-another", "Another name")
    before = world.snapshot()
    assert world.sign_in() == ("other_account", "")
    world.vault.refuse = {"delete"}
    world.signins.replace(world.id)
    assert world.until("failed")["code"] == "store_unavailable" and world.snapshot() == before


def test_a_refused_save_after_a_purge_leaves_no_half_connection(world):
    world.connected()
    world.account = Account("UC-another", "Another name")
    world.sign_in()
    world.vault.refuse = {"set"}
    world.signins.replace(world.id)
    assert world.until("failed")["code"] == "save_refused" and world.snapshot() == ({}, {}, {})
    assert world.signins._held == {}   # nor the replaced account's token in memory


def test_a_system_without_a_store_refuses_before_anything_opens(world, monkeypatch):
    monkeypatch.setattr(keychain, "supported", lambda: False)
    with pytest.raises(Refused, match="store_unavailable"):
        world.begin()


# --- The stored secret ------------------------------------------------------------------------------------------------

def test_the_stored_secret_serves_its_own_client_id(world):
    world.connected()
    assert world.sign_in(secret="") == ("done", "")
    assert world.wire.asked[0].form["client_secret"] == SECRET
    assert keychain.read_sign_in("youtube").client_secret == SECRET


def test_a_changed_client_id_never_sends_the_stored_secret(world):
    world.connected()
    before = world.snapshot()
    with pytest.raises(Refused, match="bad_client"):
        world.begin(client="a-new-client", secret="")
    assert world.sign_in("youtube", (401, {"error": "invalid_client"}), client="a-new-client", secret="typed") == ("failed", "bad_client")
    assert world.wire.asked[0].form["client_secret"] == "typed"
    # A crash between the two writes of a sign-in with a new client: the entry is of the new one, the row of the old.
    keychain.save_sign_in("youtube", SignIn("refresh-2-NEVER", "another-conn", "secret-of-the-new-client-NEVER"))
    world.wire.asked.clear()
    world.begin(secret="")
    assert world.until("failed")["code"] == "bad_client" and world.wire.asked == []
    assert world.snapshot()[0] == before[0]


def test_a_missing_field_or_a_store_that_cannot_be_read_ends_it_early(world):
    for client, secret in (("", SECRET), (" ", SECRET), (CLIENT, ""), (CLIENT, " ")):
        with pytest.raises(Refused, match="bad_client"):
            world.begin(client=client, secret=secret)
    world.connected()
    world.vault.refuse = {"get"}
    world.begin(secret="")
    assert world.until("failed")["code"] == "store_unavailable" and world.wire.asked == []


# --- Two attempts, a cancel, a late exchange --------------------------------------------------------------------------

def test_a_new_attempt_ends_the_earlier_one_and_takes_its_port(world, monkeypatch):
    first = world.begin()
    port = urlsplit(first["redirect_uri"]).port
    monkeypatch.setitem(oauth.PROVIDERS, "youtube", oauth.PROVIDERS["youtube"]._replace(port=port))
    second = world.begin()
    assert second["redirect_uri"] == first["redirect_uri"] and world.signins.attempt(first["attempt"]) is None
    world.signins.cancel(first["attempt"])
    assert world.until("waiting")["expires_in"] == 300
    monkeypatch.setitem(oauth.PROVIDERS, "spotify", oauth.PROVIDERS["spotify"]._replace(port=port))
    with pytest.raises(Refused, match="port_taken"):
        world.begin("spotify")
    world.signins.cancel(second["attempt"])
    world.begin("spotify")   # free at once
    assert "port_taken" in SIGN_IN_FAILURES and "busy" in REFUSALS


def test_a_late_exchange_writes_nothing(world):
    for act in ("cancel", "disconnect"):
        world.connected()

        def late(_request, act=act):
            if act == "cancel":
                world.signins.cancel(world.id)
            else:
                world.signins.disconnect("youtube")
            return world.grant(refresh="refresh-2-NEVER")

        before = world.snapshot()
        world.wire.answers = [late, (200, {})]
        world.begin()
        world.browser()
        assert world.until("cancelled")["state"] == "cancelled"
        assert world.idle(oauth.SIGN_IN_THREAD, oauth.CLEAN_UP_THREAD)
        assert world.snapshot() == (before if act == "cancel" else ({}, {}, {}))
        assert ("set", "youtube/sign-in") not in world.events


def test_a_sign_in_that_waited_for_another_ones_save_does_not_mix_with_it(world, monkeypatch):
    world.connected()
    saving, go_on, plain = threading.Event(), threading.Event(), world.vault.set_password
    second_waits = world.someone_waits()

    def slowly(*entry):   # the system asks him something, and he starts again meanwhile
        saving.set()
        assert go_on.wait(SOON)
        plain(*entry)

    monkeypatch.setattr(world.vault, "set_password", slowly)
    world.wire.answers = [world.grant(refresh="refresh-2-NEVER"), world.grant(refresh="refresh-3-NEVER", access="access-3-NEVER")]
    for _ in range(2):
        world.begin()
        world.browser()
        assert saving.wait(SOON)
    assert second_waits.wait(SOON) and world.asked_with == "access-3-NEVER"   # at the lock, with the row as it was
    go_on.set()
    assert world.until("cancelled")["state"] == "cancelled" and world.idle(oauth.SIGN_IN_THREAD)
    entry, row = keychain.read_sign_in("youtube"), world.rows.rows["youtube"]
    assert (entry.refresh_token, entry.conn, row["state"]) == ("refresh-2-NEVER", row["conn"], "connected")


# --- The access token -------------------------------------------------------------------------------------------------

def test_a_token_is_refreshed_before_its_end_and_after_a_401(world, monkeypatch):
    conn = world.connected()
    world.wire.answers = [world.grant(access="access-2-NEVER", refresh=None), world.grant(access="access-3-NEVER", refresh=None)]
    now = time.time()
    monkeypatch.setattr(oauth.time, "time", lambda: now + 3600 - 301)
    assert world.signins.token("youtube", conn) == "access-1-NEVER"
    monkeypatch.setattr(oauth.time, "time", lambda: now + 3600 - 299)
    assert world.signins.token("youtube", conn) == "access-2-NEVER"
    assert world.signins.token("youtube", conn, stale="access-1-NEVER") == "access-2-NEVER"   # another thread's 401
    assert world.signins.token("youtube", conn, stale="access-2-NEVER") == "access-3-NEVER"
    assert [asked.form for asked in world.wire.asked] == [
        {"grant_type": "refresh_token", "refresh_token": "refresh-1-NEVER", "client_id": CLIENT, "client_secret": SECRET}] * 2
    assert ("set", "youtube/sign-in") not in world.events   # no refresh token in the answer: the stored one stays


def test_two_threads_refresh_once(world):
    conn = world.connected()
    asked, second_waits = threading.Event(), world.someone_waits()

    def slowly(_request):
        asked.set()
        assert second_waits.wait(SOON)   # no answer before the second thread is at the lock
        return world.grant(access="access-2-NEVER")

    world.wire.answers = [slowly]
    got = []
    threads = [threading.Thread(target=lambda: got.append(world.signins.token("youtube", conn, stale="access-1-NEVER"))) for _ in range(2)]
    threads[0].start()
    assert asked.wait(SOON)
    threads[1].start()
    for thread in threads:
        thread.join(SOON)
    assert got == ["access-2-NEVER"] * 2 and len(world.wire.asked) == 1


def test_a_rotated_token_is_saved_and_a_refused_save_does_not_stop_the_run(world):
    conn = world.connected("spotify")
    world.wire.answers = [world.grant("spotify", access=f"access-{n}-NEVER", refresh=f"refresh-{n}-NEVER") for n in (2, 3, 4)]
    for n in (2, 3, 4):
        world.vault.refuse = {"set"} if n == 3 else set()
        world.expire("spotify")
        assert world.signins.token("spotify", conn) == f"access-{n}-NEVER"
        assert world.wire.asked[-1].form["refresh_token"] == f"refresh-{n - 1}-NEVER"
        world.vault.refuse = set()
        entry = keychain.read_sign_in("spotify")
        assert entry == (None if n == 3 else SignIn(f"refresh-{n}-NEVER", conn, ""))
    assert world.rows.rows["spotify"]["state"] == "connected" and keychain.answers_key("spotify") == world.key


REFRESH = {   # what the token address says -> the reason, the state of the row, whether the refresh token stays
    "invalid_grant": ((400, {"error": "invalid_grant"}), "signed_out", "signed_out", False),
    "invalid_client": ((401, {"error": "invalid_client"}), "bad_client", "setup", True),
    "unauthorized_client": ((400, {"error": "unauthorized_client"}), "bad_client", "setup", True),
    "429": ((429, {}, {"Retry-After": "30"}), "slow_down", "connected", True),
    "503": ((503, {}), "down", "connected", True),
    "no network": (OFFLINE, "offline", "connected", True),
    "another shape": ((200, {}), "unknown", "connected", True),
    "another refusal": ((400, {"error": "invalid_request"}), "unknown", "connected", True),
}


@pytest.mark.parametrize("case", REFRESH)
def test_a_refused_refresh(world, case):
    answer, reason, state, stays = REFRESH[case]
    conn = world.connected()
    kept = keychain.read_sign_in("youtube")
    world.expire()
    world.wire.answers = [answer]
    with pytest.raises(Refused) as refused:
        world.signins.token("youtube", conn)
    assert refused.value.reason == reason and refused.value.retry_after == (30 if case == "429" else None)
    row = world.rows.rows["youtube"]
    assert (row["state"], row["reason"]) == (state, reason if state != "connected" else "")
    assert keychain.read_sign_in("youtube") == (kept if stays else SignIn("", conn, SECRET))
    assert world.rows.lists == {"youtube": "his lists and answers"} and keychain.answers_key("youtube") == world.key
    if stays:   # the same sign-in works again once the service does
        world.wire.answers = [world.grant(access="access-9-NEVER")]
        assert world.signins.token("youtube", conn) == "access-9-NEVER"
    else:
        with pytest.raises(Refused, match="signed_out"):
            world.signins.token("youtube", conn)
        assert len(world.wire.asked) == 1


def test_an_ended_sign_in_keeps_its_secret_for_the_same_client_only(world):
    """Google shows a secret once, and ends the sign-ins of a project in Testing every week."""
    conn = world.connected()
    world.expire()
    world.wire.answers = [(400, {"error": "invalid_grant"})]
    with pytest.raises(Refused, match="signed_out"):
        world.signins.token("youtube", conn)
    # Only the refresh token went, and that holds after a restart; an empty one is never sent.
    assert keychain.read_sign_in("youtube") == SignIn("", conn, SECRET) and world.signins.has_secret("youtube")
    world.restart()
    world.wire.asked.clear()
    with pytest.raises(Refused, match="signed_out"):
        world.signins.token("youtube", conn)
    assert world.wire.asked == [] and world.signins.has_secret("youtube")
    # Another client id never gets it.
    with pytest.raises(Refused, match="bad_client"):
        world.begin(client="a-new-client", secret="")
    assert world.wire.asked == []
    # The same one signs in again without it being typed.
    assert world.sign_in("youtube", world.grant(refresh="refresh-2-NEVER"), secret="") == ("done", "")
    exchange, = world.wire.asked
    assert exchange.form["client_secret"] == SECRET and exchange.form["client_id"] == CLIENT
    row = world.rows.rows["youtube"]
    assert keychain.read_sign_in("youtube") == SignIn("refresh-2-NEVER", row["conn"], SECRET)
    # A disconnect removes everything, also of a sign-in that had ended: there is no token left to revoke.
    world.expire()
    world.wire.answers = [(400, {"error": "invalid_grant"})]
    with pytest.raises(Refused, match="signed_out"):
        world.signins.token("youtube", row["conn"])
    world.wire.asked.clear()
    world.signins.disconnect("youtube")
    assert world.idle(oauth.CLEAN_UP_THREAD) and world.snapshot() == ({}, {}, {}) and world.wire.asked == []
    assert not world.signins.has_secret("youtube")
    # A service without a secret has nothing worth keeping.
    conn = world.connected("spotify")
    world.expire("spotify")
    world.wire.answers = [(400, {"error": "invalid_grant"})]
    with pytest.raises(Refused, match="signed_out"):
        world.signins.token("spotify", conn)
    assert keychain.read_sign_in("spotify") is None and not world.signins.has_secret("spotify")


def test_a_secret_that_is_not_there_is_asked_for(world):
    conn = world.connected()
    keychain.delete_sign_in("youtube")
    world.restart()
    assert world.signins.has_secret("youtube")   # nobody has looked, and looking may ask him something
    with pytest.raises(Refused, match="signed_out"):
        world.signins.token("youtube", conn)
    assert not world.signins.has_secret("youtube")
    world.restart()
    world.begin(secret="")
    assert world.until("failed")["code"] == "bad_client" and not world.signins.has_secret("youtube")
    assert world.sign_in() == ("done", "") and world.signins.has_secret("youtube")


def test_entries_without_a_connection_are_forgotten(world):
    world.connected("spotify")
    kept = keychain.read_sign_in("spotify")
    keychain.save_sign_in("youtube", SignIn("refresh-NEVER", "a-lost-conn", SECRET))
    keychain.answers_key("youtube", create=True)
    world.vault.refuse = {"delete"}
    assert not world.signins.forget_orphans()
    world.vault.refuse = set()
    assert world.signins.forget_orphans() and world.vault.names() == ["spotify/answers", "spotify/sign-in"]
    assert keychain.read_sign_in("spotify") == kept and world.wire.asked == []


def test_after_a_restart_the_entry_is_compared_before_any_request(world):
    conn = world.connected()
    world.restart()
    world.signins.at_launch()
    assert world.events == []   # no question of the system at every start
    world.vault.refuse = {"get"}
    with pytest.raises(Refused, match="store_unavailable"):
        world.signins.token("youtube", conn)
    row = world.rows.rows["youtube"]
    assert (row["state"], row["reason"]) == ("connected", "store_unavailable")   # nobody is signed out for that
    world.vault.refuse = set()
    world.wire.answers = [world.grant(access="access-2-NEVER")]
    assert world.signins.token("youtube", conn) == "access-2-NEVER"
    for spoil in (lambda: keychain.save_sign_in("youtube", SignIn("refresh-2-NEVER", "another-conn", SECRET)),
                  lambda: keychain.delete_sign_in("youtube")):
        world.restart()
        spoil()
        with pytest.raises(Refused, match="signed_out"):
            world.signins.token("youtube", conn)
        row = world.rows.rows["youtube"]
        assert (row["state"], row["reason"], len(world.wire.asked)) == ("signed_out", "signed_out", 1)
        assert world.rows.lists == {"youtube": "his lists and answers"} and keychain.answers_key("youtube") == world.key


# --- Disconnect -------------------------------------------------------------------------------------------------------

def test_a_disconnect_removes_his_lists_before_it_asks_the_service(world, monkeypatch):
    """The request may take long, and he may quit meanwhile."""
    world.connected()
    seen = []
    monkeypatch.setattr(live_http, "post_form", lambda *_: seen.append([e for e in world.events if e[0] == "purge"]))
    world.signins.disconnect("youtube")
    assert world.idle(oauth.CLEAN_UP_THREAD) and seen == [[("purge", "youtube")]]


def test_a_disconnect_revokes_and_removes_everything_whatever_the_service_says(world):
    for answer in ((200, {}), (400, {"error": "invalid_token"}), OFFLINE):
        for restarted in (False, True):
            world.connected()
            if restarted:
                world.restart()
            world.wire.answers = [answer]
            world.signins.disconnect("youtube")
            assert world.idle(oauth.CLEAN_UP_THREAD) and world.snapshot() == ({}, {}, {})
            asked, = world.wire.asked
            assert (asked.method, asked.url, asked.form) == ("POST", "https://oauth2.googleapis.com/revoke", {"token": "refresh-1-NEVER"})
            order = [e for e in world.events if e[0] in ("purge", "delete", "remove")]
            assert order == [("purge", "youtube"), ("delete", "youtube/sign-in"), ("delete", "youtube/answers"), ("remove", "youtube")]
            world.signins.disconnect("youtube")   # again: nothing is left to do
            assert world.idle(oauth.CLEAN_UP_THREAD)
    world.connected("spotify")
    world.signins.disconnect("spotify")
    assert world.idle(oauth.CLEAN_UP_THREAD) and world.snapshot() == ({}, {}, {}) and world.wire.asked == []


def test_an_entry_that_stays_keeps_the_row_and_can_be_tried_again(world):
    world.connected("spotify")
    world.vault.refuse = {"delete"}
    world.signins.disconnect("spotify")
    assert world.idle(oauth.CLEAN_UP_THREAD)
    row = world.rows.rows["spotify"]
    assert (row["state"], row["reason"], world.rows.lists) == ("disconnecting", "not_removed", {})
    with pytest.raises(Refused, match="busy"):
        world.begin("spotify")
    world.vault.refuse = set()
    world.restart()
    world.signins.at_launch()
    assert world.idle(oauth.CLEAN_UP_THREAD) and world.snapshot() == ({}, {}, {})


def test_a_disconnect_wins_over_a_refresh_in_flight(world):
    conn = world.connected()

    def meanwhile(_request):
        world.signins.disconnect("youtube")
        world.signins.disconnect("youtube")   # two clicks, one clean-up
        assert world.rows.rows["youtube"]["state"] == "disconnecting"   # at once, though the refresh holds the lock
        return world.grant(access="access-2-NEVER", refresh="refresh-2-NEVER")

    world.expire()
    world.wire.answers = [meanwhile, (200, {})]
    with pytest.raises(Refused, match="stopped"):
        world.signins.token("youtube", conn)
    assert world.idle(oauth.CLEAN_UP_THREAD) and world.snapshot() == ({}, {}, {})
    assert ("set", "youtube/sign-in") not in world.events and len(world.wire.asked) == 2
    with pytest.raises(Refused, match="stopped"):
        world.signins.token("youtube", conn)


def test_a_clean_up_that_comes_late_leaves_a_newer_sign_in_alone(world):
    world.connected()
    before = world.snapshot()
    world.signins._clean_up("youtube")
    assert world.snapshot() == before and world.wire.asked == []


def test_a_sign_in_that_a_crash_cut_goes_at_the_next_launch(world):
    for entry_written in (False, True):
        world.connected()
        world.rows.rows["youtube"]["state"] = "pending"
        if not entry_written:
            keychain.delete_sign_in("youtube")
        world.wire.answers = [(200, {})]
        world.restart()
        world.signins.at_launch()
        assert world.idle(oauth.CLEAN_UP_THREAD) and world.snapshot() == ({}, {}, {})


def test_closing_the_app_ends_a_waiting_attempt(world):
    assert world.begin()["expires_in"] > 5 * SOON   # by itself it would outlast every wait of this test
    world.signins.close()
    assert world.until("cancelled") and world.idle(oauth.SIGN_IN_THREAD)


# --- What is never written --------------------------------------------------------------------------------------------

def test_no_code_token_secret_or_name_is_logged_or_shown(world, caplog, capfd):
    caplog.set_level(logging.DEBUG)
    conn = world.connected()
    world.wire.answers = [(400, {"error": "NEVER", "error_description": "NEVER"})]
    world.expire()
    with pytest.raises(Refused) as refused:
        world.signins.token("youtube", conn)
    world.account = RuntimeError("NEVER")
    assert world.sign_in() == ("failed", "unknown")
    state = world.address["state"]
    world.account = Account("UC-NEVER", "name-NEVER")
    world.sign_in()
    shown = repr([refused.value, world.signins._held, world.account, world.rows.rows, world.signins.attempt(world.id)])
    world.rows.purge = lambda _service: 1 / 0   # and an error inside the clean-up, after an odd one of the revocation
    world.wire.answers = [RuntimeError("NEVER")]
    world.signins.disconnect("youtube")
    assert world.idle(oauth.CLEAN_UP_THREAD) and world.rows.rows["youtube"]["reason"] == "not_removed"
    out, err = capfd.readouterr()
    assert "NEVER" not in shown + caplog.text + out + err and state not in caplog.text + out + err
    assert "RuntimeError" in caplog.text and "ZeroDivisionError" in caplog.text
