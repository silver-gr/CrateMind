"""Signing in to a service with his own client id (Authorization Code with PKCE), and the life of that connection: the
access token, its refresh, the disconnect and what a crash left.

`SignIns` does all of it, one object for the app. It knows neither the cache nor the services' data: `Rows` is what it
needs of the store, and `who` asks a service whose account a new token is for. Plan
`.omc/plans/2026-12-22-connections-pull-and-compare.md` §4 and §8.

Where things live: the access token only in memory; the refresh token, Google's secret and `conn` in the password store
(keychain.py); everything else in the connection's row. The row and the entry belong together while their `conn` is the
same. One lock per service covers every write of the entry together with its row, so a refresh, a sign-in and a
disconnect never mix; each looks at the row again once it has the lock.

A sign-in that has ended (`invalid_grant`) loses only its refresh token: Google shows a client's secret once, and a
project in Testing ends every sign-in after a week. A disconnect removes the secret too.

No log line, exception or `repr` here holds a code, a token, a secret, an address or an account.
"""
from __future__ import annotations

import base64
import contextlib
import hashlib
import logging
import re
import secrets
import threading
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import NamedTuple, Protocol
from urllib.parse import urlencode

from . import keychain, live_http, loopback
from .live_shapes import SERVICES, new_conn

logger = logging.getLogger(__name__)
REPLACE_SECONDS = 120.0       # to answer «Αυτός είναι άλλος λογαριασμός»
EARLY_SECONDS = 300           # a token is refreshed this long before its end
SIGN_IN_THREAD = "live-sign-in"
CLEAN_UP_THREAD = "live-disconnect"


class Provider(NamedTuple):
    authorize: str
    token: str
    revoke: str              # '' where the service has no such call
    scope: str
    extra: dict[str, str]    # fixed parts of the authorize address
    port: int                # of the redirect address; 0 is any free one
    secret: bool             # whether its client has a secret
    lasts: int | None        # seconds a sign-in lasts whatever we do


PROVIDERS = {
    "youtube": Provider(
        "https://accounts.google.com/o/oauth2/v2/auth", "https://oauth2.googleapis.com/token",
        "https://oauth2.googleapis.com/revoke", "https://www.googleapis.com/auth/youtube.readonly",
        {"access_type": "offline", "prompt": "consent"}, 0, True, None),
    "spotify": Provider(
        "https://accounts.spotify.com/authorize", "https://accounts.spotify.com/api/token", "",
        "user-library-read playlist-read-private playlist-read-collaborative", {}, 43117, False, 180 * 86400),
}


class Refused(Exception):
    """`reason` is a code of live_shapes (SIGN_IN_FAILURES, a reason of `needs_attention` or of `paused`, `busy`)."""

    def __init__(self, reason: str, retry_after: float | None = None):
        super().__init__(reason)
        self.reason, self.retry_after = reason, retry_after


# --- What the store gives and takes -----------------------------------------------------------------------------------

class Row(NamedTuple):
    """The part of a `connections` row that sign-in reads."""
    conn: str
    state: str          # CONNECTION_STATES
    client_id: str
    remote_user: str


@dataclass(frozen=True)
class NewRow:
    """What a finished sign-in writes in the row."""
    conn: str
    client_id: str
    remote_user: str
    account_name: str | None = field(repr=False)
    signed_in_at: int              # UTC seconds; also `consent_at` and `account_seen_at`
    sign_in_ends_at: int | None


class Rows(Protocol):
    """The store, as sign-in uses it: each call is one transaction. A call with `conn` changes nothing and answers
    False when the row has another `conn` or is `disconnecting`; for `start`, `conn` None means that there must be no
    row."""

    def connection(self, service: str) -> Row | None: ...
    def start(self, service: str, conn: str | None, new: NewRow) -> bool:
        """Purges the service's lists, entries, items, links and answers, and writes `new` as `pending`."""
    def connect(self, service: str, conn: str, new: NewRow) -> bool:
        """Writes `new` over the row as `connected` without a reason. Lists and answers stay."""
    def attention(self, service: str, conn: str, state: str | None, reason: str) -> bool:
        """The reason he is asked for something; `state` None leaves the state as it is."""
    def disconnecting(self, service: str) -> bool:
        """Whatever the row's state, `disconnecting` with `working`. False when there is no row."""
    def purge(self, service: str) -> None:
        """Lists, entries, items, links and answers of the service; the row stays."""
    def not_removed(self, service: str) -> None:
        """The `disconnecting` row's reason becomes `not_removed`."""
    def remove(self, service: str) -> None:
        """The row goes, with anything `purge` would take."""


@dataclass(frozen=True)
class Account:
    remote_id: str = field(repr=False)      # YouTube's channel id, Spotify's account_id
    name: str | None = field(repr=False)    # None when the service names none


Who = Callable[[str, str], Account]   # (service, access token); raises Refused, `no_channel` among its reasons


def remote_user(service: str, remote_id: str) -> str:
    """`connections.remote_user`: recognises the account without naming it."""
    return hashlib.sha256(f"{service}:{remote_id}".encode()).hexdigest()


# --- The token address ------------------------------------------------------------------------------------------------

_TOKEN = re.compile(r"[\x21-\x7e]+")   # so that none can break a header, whose error would repeat it


@dataclass(frozen=True)
class _Tokens:
    access: str = field(repr=False)
    refresh: str = field(repr=False)     # '' when the answer has none
    scope: str | None                    # None when the answer names none, which means the one we asked for
    fresh_until: float                   # by the clock of the wall, which runs on while the computer sleeps
    refresh_lasts: int | None            # seconds, when the service says so


_BAD_CLIENT = {"invalid_client", "unauthorized_client", "deleted_client", "disabled_client"}


def _reason(answer: live_http.Answer) -> str:
    """Why the token address gave no token: a code of live_shapes, or `invalid_grant`, which each caller reads its own
    way."""
    if _BAD_CLIENT & set(answer.said):
        return "bad_client"
    for said in ("invalid_grant", "offline"):
        if said in answer.said:
            return said
    if answer.status == 429:
        return "slow_down"
    return "down" if answer.status == 0 or answer.status >= 500 else "unknown"


def _ask(service: str, client_id: str, secret: str, **form: str) -> _Tokens:
    """One request to the token address. Refused with what `_reason` says, or unknown for an answer without a usable
    token."""
    form["client_id"] = client_id
    if secret:
        form["client_secret"] = secret
    answer = live_http.post_form(PROVIDERS[service].token, form)
    if answer.status != 200:
        raise Refused(_reason(answer), answer.retry_after)
    data = answer.data or {}
    access, refresh, scope = data.get("access_token"), data.get("refresh_token") or "", data.get("scope")
    if not all(isinstance(token, str) and _TOKEN.fullmatch(token) for token in (access, refresh or "none")):
        raise Refused("unknown")
    lasts, ends = data.get("expires_in"), data.get("refresh_token_expires_in")
    return _Tokens(access, refresh, scope if isinstance(scope, str) else None,
                   time.time() + (lasts if type(lasts) is int else 3600) - EARLY_SECONDS,
                   ends if type(ends) is int else None)


def authorize_url(service: str, client_id: str, redirect_uri: str, state: str, verifier: str) -> str:
    provider = PROVIDERS[service]
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return provider.authorize + "?" + urlencode({
        "client_id": client_id, "redirect_uri": redirect_uri, "response_type": "code", "scope": provider.scope,
        "state": state, "code_challenge": challenge, "code_challenge_method": "S256", **provider.extra})


# --- One sign-in ------------------------------------------------------------------------------------------------------

class _Attempt:
    """A sign-in in progress, only in memory. `state` is one of ATTEMPT_STATES. The first end wins; once the save has
    begun, nothing else can end it."""

    def __init__(self, service: str, listener: loopback.Listener):
        self.id, self.service = uuid.uuid4().hex, service
        self.state, self.code = "waiting", ""
        self._listener = listener
        self._lock = threading.Lock()
        self._decided = threading.Event()   # an answer to «άλλος λογαριασμός», or a cancel
        self._question_ends = 0.0
        self._saving = False

    def view(self) -> dict:
        with self._lock:
            left = (self._listener.left() if self.state == "waiting"
                    else self._question_ends - time.monotonic() if self.state == "other_account" else 0)
            return {"state": self.state, **({"code": self.code} if self.code else {}), "expires_in": max(0, round(left))}

    def move(self, state: str, code: str = "") -> bool:
        """To another state, unless the attempt has ended."""
        with self._lock:
            if self.state not in ("waiting", "checking", "other_account"):
                return False
            self.state, self.code = state, code
            return True

    def cancel(self) -> None:
        """Ends the attempt unless it has ended or is being saved. Its port is free afterwards in any case."""
        with self._lock:
            if not self._saving and self.state in ("waiting", "checking", "other_account"):
                self.state = "cancelled"
                self._decided.set()
        self._listener.close()

    def replace(self) -> None:
        with self._lock:
            if self.state != "other_account":
                return
            self.state = "checking"
        self._decided.set()

    def ask_replace(self) -> bool:
        """Asks whether another account may take the place of the stored one."""
        self._question_ends = time.monotonic() + REPLACE_SECONDS
        if not self.move("other_account"):
            return False
        self._decided.wait(REPLACE_SECONDS)
        with self._lock:
            if self.state == "other_account":
                self.state = "expired"
            return self.state == "checking"

    def begin_save(self) -> bool:
        with self._lock:
            self._saving = self.state == "checking"
            return self._saving


# --- Everything about the connections ---------------------------------------------------------------------------------

@dataclass
class _Held:
    """A service's sign-in as this run of the app holds it."""
    conn: str
    client_id: str
    refresh: str = field(repr=False)
    secret: str = field(repr=False)
    access: str = field(default="", repr=False)
    fresh_until: float = 0.0


class SignIns:
    def __init__(self, rows: Rows, who: Who):
        self._rows, self._who = rows, who
        self._locks = {service: threading.Lock() for service in SERVICES}
        self._held: dict[str, _Held] = {}             # under the service's lock
        self._attempts: dict[str, _Attempt] = {}      # the latest of each service; under _turn, as the next
        self._clean_ups: dict[str, threading.Thread] = {}
        self._no_secret: set[str] = set()             # services whose stored secret was looked for and is not there
        self._turn = threading.Lock()

    # Signing in (§4, steps 1 to 5).

    def begin(self, service: str, client_id: str, client_secret: str = "") -> dict:
        """Starts a sign-in and ends an earlier one of the service. The caller has checked the tick and that no pull of
        the service runs. Refused with busy (a disconnect is not over), store_unavailable (no store on this system),
        bad_client (a field is empty) or port_taken; nothing has started then."""
        provider, client_id, client_secret = PROVIDERS[service], client_id.strip(), client_secret.strip()
        if not keychain.supported():
            raise Refused("store_unavailable")
        row = self._rows.connection(service)
        if row and row.state == "disconnecting":
            raise Refused("busy")
        # The stored secret belongs to the stored client id and goes nowhere else.
        stored = provider.secret and not client_secret and row is not None and row.client_id == client_id
        if not client_id or provider.secret and not client_secret and not stored:
            raise Refused("bad_client")
        state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(64)
        with self._turn:
            if earlier := self._attempts.pop(service, None):
                earlier.cancel()   # frees the fixed port
            try:
                listener = loopback.Listener(provider.port, state)
            except OSError:
                raise Refused("port_taken") from None
            attempt = self._attempts[service] = _Attempt(service, listener)
        threading.Thread(
            target=self._sign_in, daemon=True, name=SIGN_IN_THREAD,
            args=(attempt, listener, client_id, client_secret if provider.secret else "", row.conn if stored else None,
                  verifier)).start()
        return {"attempt": attempt.id, "redirect_uri": listener.redirect_uri, "expires_in": round(listener.left()),
                "authorize_url": authorize_url(service, client_id, listener.redirect_uri, state, verifier)}

    def has_secret(self, service: str) -> bool:
        """Whether a new sign-in with the stored client id needs no secret typed: as far as is known without asking the
        password store, which may ask him in turn."""
        row = self._rows.connection(service)
        return (PROVIDERS[service].secret and row is not None and row.state not in ("pending", "disconnecting")
                and service not in self._no_secret)

    def attempt(self, attempt_id: str) -> dict | None:
        """`{state, code?, expires_in}`, or None for an attempt that is not the latest of its service."""
        found = self._find(attempt_id)
        return found and found.view()

    def cancel(self, attempt_id: str) -> None:
        if found := self._find(attempt_id):
            found.cancel()

    def replace(self, attempt_id: str) -> None:
        if found := self._find(attempt_id):
            found.replace()

    def _find(self, attempt_id: str) -> _Attempt | None:
        with self._turn:
            return next((attempt for attempt in self._attempts.values() if attempt.id == attempt_id), None)

    def _sign_in(self, attempt: _Attempt, listener: loopback.Listener, client_id: str, secret: str,
                 stored: str | None, verifier: str) -> None:
        """The thread of one attempt. `stored` is the `conn` whose secret is to be used."""
        try:
            if stored:   # at once, so that a question of the system comes right after his click
                entry = self._entry(attempt.service)
                if entry is None or entry.conn != stored or not entry.client_secret:
                    self._no_secret.add(attempt.service)
                    raise Refused("bad_client")
                secret = entry.client_secret
            callback = listener.wait()
            if callback.end != "code":
                attempt.move(callback.end, "unknown" if callback.end == "failed" else "")
            elif attempt.move("checking"):
                self._finish(attempt, listener, client_id, secret, callback.code, verifier)
        except Refused as refused:
            # invalid_grant is a code that came too late or twice; a service that asks for patience is not there now.
            attempt.move("failed", {"invalid_grant": "unknown", "slow_down": "down"}.get(refused.reason, refused.reason))
        except Exception as exc:  # noqa: BLE001 - its text may hold what must not be written
            logger.error("live sign-in failed: %s", type(exc).__name__)
            attempt.move("failed", "unknown")
        finally:
            listener.close()

    def _finish(self, attempt: _Attempt, listener: loopback.Listener, client_id: str, secret: str, code: str,
                verifier: str) -> None:
        service, provider = attempt.service, PROVIDERS[attempt.service]
        tokens = _ask(service, client_id, secret, grant_type="authorization_code", code=code, code_verifier=verifier,
                      redirect_uri=listener.redirect_uri)
        if tokens.scope is not None and not set(provider.scope.split()) <= set(tokens.scope.split()):
            raise Refused("no_scope")
        if not tokens.refresh:
            raise Refused("no_refresh_token")
        account = self._who(service, tokens.access)
        listener.close()   # the question below may take two minutes, and the port is not needed for it
        row, user = self._rows.connection(service), remote_user(service, account.remote_id)
        if row and row.remote_user != user and not attempt.ask_replace():
            return
        now, lasts = int(time.time()), provider.lasts or tokens.refresh_lasts
        new = NewRow(new_conn(), client_id, user, account.name, now, now + lasts if lasts else None)
        with self._locks[service]:
            if not attempt.begin_save():
                return
            if self._save(service, row, new, keychain.SignIn(tokens.refresh, new.conn, secret)):
                self._held[service] = _Held(new.conn, client_id, tokens.refresh, secret, tokens.access, tokens.fresh_until)
                attempt.move("done")
            else:
                attempt.move("cancelled")   # a disconnect or another sign-in came first

    def _save(self, service: str, row: Row | None, new: NewRow, entry: keychain.SignIn) -> bool:
        """Step 5, under the service's lock. False when the row is no longer the one that was compared."""
        now = self._rows.connection(service)
        if (now and now.conn) != (row and row.conn) or now and now.state == "disconnecting":
            return False
        if row and row.remote_user == new.remote_user:   # the same account again: whatever fails, its row stays
            self._store(service, entry)
            return self._rows.connect(service, row.conn, new)
        if row:
            try:
                keychain.delete_answers_key(service)
            except keychain.KeychainError:
                raise Refused("store_unavailable") from None
        if not self._rows.start(service, row and row.conn, new):
            return False
        self._held.pop(service, None)   # the replaced account's
        try:
            self._store(service, entry)
        except Refused:
            with contextlib.suppress(keychain.KeychainError):
                keychain.delete_sign_in(service)   # what the store kept of it, or the replaced account's
            self._rows.remove(service)
            raise
        return self._rows.connect(service, new.conn, new)

    def _store(self, service: str, entry: keychain.SignIn) -> None:
        try:
            keychain.save_sign_in(service, entry)
        except keychain.KeychainError:
            raise Refused("save_refused") from None
        self._no_secret.discard(service)

    @staticmethod
    def _entry(service: str) -> keychain.SignIn | None:
        try:
            return keychain.read_sign_in(service)
        except keychain.KeychainError:
            raise Refused("store_unavailable") from None

    # The access token.

    def token(self, service: str, conn: str, stale: str = "") -> str:
        """An access token of the sign-in `conn`, refreshed when it is about to end or when it is `stale`, the one a
        401 came back for; a second thread with the same stale one gets the token the first one fetched.

        Refused with signed_out, bad_client or store_unavailable, which are then in the row too; with slow_down, down,
        offline or unknown, where the sign-in stays; or with stopped, when the row is no longer this sign-in's."""
        with self._locks[service]:
            row = self._current(service, conn)
            held = self._held.get(service)
            if held is None or held.conn != conn:
                held = self._held[service] = self._from_store(service, row)
            if not held.access or held.access == stale or time.time() >= held.fresh_until:
                self._refresh(service, held)
            return held.access

    def _current(self, service: str, conn: str) -> Row:
        row = self._rows.connection(service)
        if row is None or row.conn != conn or row.state in ("pending", "disconnecting"):
            raise Refused("stopped")
        return row

    def _from_store(self, service: str, row: Row) -> _Held:
        try:
            entry = self._entry(service)
        except Refused as refused:
            self._rows.attention(service, row.conn, None, refused.reason)
            raise
        lost = entry is None or entry.conn != row.conn
        if lost:
            self._no_secret.add(service)
        if lost or not entry.refresh_token:
            self._rows.attention(service, row.conn, "signed_out", "signed_out")
            raise Refused("signed_out")
        return _Held(row.conn, row.client_id, entry.refresh_token, entry.client_secret)

    def _refresh(self, service: str, held: _Held) -> None:
        held.access = ""
        try:
            tokens = _ask(service, held.client_id, held.secret, grant_type="refresh_token", refresh_token=held.refresh)
        except Refused as refused:
            self._current(service, held.conn)
            if refused.reason == "bad_client":
                self._rows.attention(service, held.conn, "setup", "bad_client")
            elif refused.reason == "invalid_grant":
                del self._held[service]
                with contextlib.suppress(keychain.KeychainError):   # the key of his answers stays in any case
                    if held.secret:
                        keychain.save_sign_in(service, keychain.SignIn("", held.conn, held.secret))
                    else:
                        keychain.delete_sign_in(service)
                self._rows.attention(service, held.conn, "signed_out", "signed_out")
                raise Refused("signed_out") from None
            raise
        self._current(service, held.conn)   # a disconnect during the request wins: nothing is kept
        if tokens.refresh and tokens.refresh != held.refresh:
            held.refresh = tokens.refresh
            with contextlib.suppress(keychain.KeychainError):   # then this run goes on with the one in memory
                keychain.save_sign_in(service, keychain.SignIn(held.refresh, held.conn, held.secret))
        held.access, held.fresh_until = tokens.access, tokens.fresh_until

    def answers_key(self, service: str, conn: str, create: bool) -> bytes | None:
        """The key of his answers, None when there is none and none is to be made. Under the lock of what removes it, so
        that none is made for a connection that is going. Refused with stopped when the row is no longer this
        sign-in's, or with store_unavailable when the password store could not look: then no key is made either."""
        with self._locks[service]:
            self._current(service, conn)
            try:
                return keychain.answers_key(service, create)
            except keychain.KeychainError:
                raise Refused("store_unavailable") from None

    # The end of a connection.

    def disconnect(self, service: str) -> None:
        """Hides the service at once and cleans up on a thread of its own. Asked again while that runs, it does
        nothing; after a clean-up that could not finish, it tries again."""
        with self._turn:
            if attempt := self._attempts.get(service):
                attempt.cancel()
            running = self._clean_ups.get(service)
            if running is not None and running.is_alive() or not self._rows.disconnecting(service):
                return
            thread = self._clean_ups[service] = threading.Thread(
                target=self._clean_up, args=(service,), daemon=True, name=CLEAN_UP_THREAD)
            thread.start()

    def at_launch(self) -> None:
        """Ends what a crash or a refusing store left: a sign-in that was never finished (`pending`) goes with
        everything that belongs to it, and a disconnect is tried again. Asks the store nothing for any other row."""
        for service in SERVICES:
            row = self._rows.connection(service)
            if row and row.state in ("pending", "disconnecting"):
                self.disconnect(service)

    def forget_orphans(self) -> bool:
        """After the cache was lost: removes the entries of every service that has no connection any more, as nothing
        else would. False when one stays."""
        gone = True
        for service in SERVICES:
            with self._locks[service]:
                if self._rows.connection(service) is None:
                    self._held.pop(service, None)
                    for delete in (keychain.delete_sign_in, keychain.delete_answers_key):
                        try:
                            delete(service)
                        except keychain.KeychainError:
                            gone = False
        return gone

    def close(self) -> None:
        """The app is closing: no attempt goes on waiting. Nothing here waits for a request."""
        with self._turn:
            attempts = list(self._attempts.values())
        for attempt in attempts:
            attempt.cancel()

    def _clean_up(self, service: str) -> None:
        try:
            with self._locks[service]:
                row = self._rows.connection(service)
                if row is None or row.state != "disconnecting":
                    return
                self._rows.purge(service)   # before the request, which may take long: he may quit meanwhile
                self._revoke(service, self._held.pop(service, None))
                kept = False
                for delete in (keychain.delete_sign_in, keychain.delete_answers_key):
                    try:
                        delete(service)
                    except keychain.KeychainError:
                        kept = True
                (self._rows.not_removed if kept else self._rows.remove)(service)
        except Exception as exc:  # noqa: BLE001 - as in _sign_in
            logger.error("live disconnect failed: %s", type(exc).__name__)
            with contextlib.suppress(Exception):
                self._rows.not_removed(service)

    def _revoke(self, service: str, held: _Held | None) -> None:
        """Tells the service, where it can be told. Whatever comes of it, everything here goes."""
        if not PROVIDERS[service].revoke:
            return
        with contextlib.suppress(Exception):
            refresh = held.refresh if held else getattr(self._entry(service), "refresh_token", "")
            if refresh:
                live_http.post_form(PROVIDERS[service].revoke, {"token": refresh})
