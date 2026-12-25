"""The live connections while the app runs: the one store, the sign-ins, and the one thing at a time that pulls lists or
compares them with the library.

Plan `.omc/plans/2026-12-22-connections-pull-and-compare.md` §4, §5 "Threads" and §6 E (slice L4). `launch()` makes the
one `Live` of the app and `close()` ends it; the routes and the readers reach it through `current()`. This is where the
parts meet that do not know each other: LiveStore, SignIns, a service's Reader, the matcher and the identity library.

- The cache file is made at the first sign-in, never for somebody who does not connect.
- A run is a pull with its comparison, or a comparison alone, over both services one at a time, on its own daemon thread
  with its own stop event. Whoever starts one gets an answer at once and asks the status for the rest.
- The identity library is only read: in one read-only transaction, under a short admission, never across a request.
- A thread ends with a fixed code and one log line with the type of the error. Counts are the only thing said of a pull.
"""
from __future__ import annotations

import json
import logging
import sqlite3
import sys
import threading
import uuid
from collections.abc import Iterator
from contextlib import contextmanager

from .. import auto_link, identity_library, library_stamp
from ..dataset_access import DatasetBusyError, maintenance_coordinator
from . import keychain, live_http, live_match, live_pull, live_store, oauth, spotify, youtube
from .live_shapes import CONNECTION_STATES, outcome
from .live_store import VISIBLE, Closed, LiveStore

logger = logging.getLogger(__name__)
RUN_THREAD = "live-run"
ATTEMPTS = 3                       # comparisons in a row that something may overtake; the next reader starts again
READ_SECONDS = 1.5                 # how long a closing app waits for a snapshot of the library to end
# The services that can be connected.
READERS: dict[str, type[live_pull.Reader]] = {"youtube": youtube.Reader, "spotify": spotify.Reader}


class Refusal(Exception):
    """A request that is refused; `code` is one of live_shapes.REFUSALS or SIGN_IN_FAILURES."""

    def __init__(self, code: str, until: int | None = None):
        super().__init__(code)
        self.code, self.until = code, until


# --- The identity library, read only ----------------------------------------------------------------------------------

@contextmanager
def library() -> Iterator[sqlite3.Connection]:
    """One read-only transaction of the identity library, admitted like any other work on the dataset: raises
    DatasetBusyError while an activation, a restore or an import has it. Keep it short."""
    with maintenance_coordinator.operation("live-library-read"), identity_library.connect() as db:
        db.execute("BEGIN")   # ends with the connection
        yield db


def current_files(db: sqlite3.Connection, recording_id: str | None = None) -> dict[str, dict]:
    """Today's files by record id, of the library or of one recording: what a row shows of one, and the live_store.File
    by which an answer knows it."""
    one = "" if recording_id is None else " AND e.recording_id = ?"
    return {row["id"]: {**row, "duration_s": row["duration_ms"] / 1000 if row["duration_ms"] else None}
            for row in map(dict, db.execute(
                "SELECT e.id, e.recording_id, e.title, e.artist, e.duration_ms, json_extract(e.metadata_json, '$.quick_hash') AS quick_hash, "
                "json_extract(e.metadata_json, '$.absolute_path') AS path, json_extract(e.metadata_json, '$.file_name') AS file_name, "
                "json_extract(e.metadata_json, '$.missing') AS missing FROM entities e WHERE " + identity_library.current_local_predicate() + one,
                () if recording_id is None else (recording_id,)))}


def snapshot(db: sqlite3.Connection) -> live_match.Library:
    """What the matcher takes of the library. The refusals are those auto_link._Recordings reads."""
    pairs = ("SELECT left_id, right_id FROM canonical_blocks WHERE reason IN ('human_rejection', 'historical_rejection')",
             "SELECT left_id, right_id FROM identity_acceptances WHERE revoked_at IS NOT NULL")
    refused = {tuple(row) for sql in pairs for row in db.execute(sql)}
    refused |= {(left, right) for left, right, evidence in db.execute(
        "SELECT left_id, right_id, evidence_json FROM candidates WHERE evidence_json LIKE '%previously_rejected%'")
        if "previously_rejected" in json.loads(evidence).get("conflicts", [])}
    by_hand = {tuple(row) for row in db.execute("SELECT left_id, right_id FROM identity_acceptances "
                                                "WHERE method = 'manual_identity_confirmation' AND revoked_at IS NULL")}
    return live_match.Library(auto_link.load(db), refused, by_hand)


# --- The store, as sign-in uses it ------------------------------------------------------------------------------------

class _Rows:
    """oauth.Rows over the store."""

    def __init__(self, store):
        self._store = store   # Live.store

    def connection(self, service: str) -> oauth.Row | None:
        store = self._store()
        row = store.connections().get(service) if store else None
        return row and oauth.Row(row["conn"], row["state"], row["client_id"] or "", row["remote_user"] or "")

    def start(self, service: str, conn: str | None, new: oauth.NewRow) -> bool:
        return self._done(lambda: self._store(create=True).begin(
            service, new.conn, conn, client_id=new.client_id, remote_user=new.remote_user, account_name=new.account_name,
            sign_in_ends_at=new.sign_in_ends_at))

    def connect(self, service: str, conn: str, new: oauth.NewRow) -> bool:
        return self._change(service, conn, {
            "conn": new.conn, "state": "connected", "reason": "", "client_id": new.client_id, "account_name": new.account_name,
            "consent_at": new.signed_in_at, "sign_in_ends_at": new.sign_in_ends_at, "paused_until": None}, ("pending", *VISIBLE))

    def attention(self, service: str, conn: str, state: str | None, reason: str) -> bool:
        return self._change(service, conn, {"reason": reason, **({"state": state} if state else {})}, VISIBLE)

    def disconnecting(self, service: str) -> bool:
        while row := self.connection(service):   # another sign-in may give the row a new `conn` in between
            if self._change(service, row.conn, {"state": "disconnecting", "reason": "working"}, CONNECTION_STATES):
                return True
        return False

    def purge(self, service: str) -> None:
        if row := self.connection(service):
            self._store().purge(service, row.conn)

    def not_removed(self, service: str) -> None:
        if row := self.connection(service):
            self._change(service, row.conn, {"reason": "not_removed"}, ("disconnecting",))

    def remove(self, service: str) -> None:
        if row := self.connection(service):
            self._store().purge(service, row.conn, row=True)

    def _change(self, service: str, conn: str, fields: dict, was) -> bool:
        store = self._store()
        return store is not None and self._done(lambda: store.change(service, conn, fields, was=was))

    @staticmethod
    def _done(write) -> bool:
        try:
            write()
        except live_store.Refused as refused:
            if refused.code != "not_connected":
                raise
            return False
        return True


# --- One run at a time ------------------------------------------------------------------------------------------------

class Run:
    def __init__(self, service: str | None):
        self.id, self.service = uuid.uuid4().hex, service      # no service: a comparison alone
        self.phase = "lists" if service else "compare"         # a reason of STATES["running"]
        self.done: int | None = None                           # of the lists; None until they are counted
        self.total: int | None = None
        self.stop = threading.Event()
        self.thread: threading.Thread | None = None

    def view(self) -> dict:
        return {"id": self.id, "service": self.service, "phase": self.phase, "done": self.done, "total": self.total}


class Live:
    def __init__(self):
        self._store: LiveStore | None = None
        self._opening = threading.Lock()
        self._launched = False
        self._lock = threading.Lock()          # which run is on, and what is not to be compared again
        self._run: Run | None = None
        self._given_up: tuple | None = None    # (revision, stamp) of a comparison that failed or that he stopped
        self._reading = threading.Lock()       # held while a comparison reads the library
        self._closing = threading.Event()
        self.signins = oauth.SignIns(_Rows(self.store), self._who)

    # The store.

    def store(self, create: bool = False) -> LiveStore | None:
        """The one store, opened at its first use; None while there is no file and none is to be made. Raises what
        LiveStore raises, and is tried again at the next call."""
        with self._opening:
            if self._store is None and not self._closing.is_set() and (create or live_store.cache_path().exists()):
                self._store = LiveStore(live_store.cache_path())
                self.after_database_error()
            return self._store

    def after_database_error(self) -> None:
        """A corrupt cache has been made again: what the password store keeps for a connection that was lost goes too."""
        store = self._store
        try:
            if store is None or not store.entries_orphaned():
                return
        except (sqlite3.Error, Closed):
            return

        def forget() -> None:
            try:
                if self.signins.forget_orphans():
                    store.entries_removed()
            except Closed:
                pass
            except Exception as exc:  # noqa: BLE001 - nothing of it may be written; the next launch tries again
                logger.error("live clean-up failed: %s", type(exc).__name__)
        threading.Thread(target=forget, daemon=True, name=oauth.CLEAN_UP_THREAD).start()

    def at_launch(self) -> None:
        """Before anything else, and only for a file that is there: opening it sweeps it, sets its timer and reads a pull
        that a crash cut as stopped; what a crash left of a sign-in or a disconnect goes, on a thread of its own. Where
        the file could not be opened, whoever comes next tries again."""
        if not self._launched:
            if self.store() is not None:
                self.signins.at_launch()
            self._launched = True

    def close(self) -> None:
        """The app is closing. A request on its way is not waited for: its answer finds a closed store."""
        self._closing.set()
        with self._lock:
            if self._run:
                self._run.stop.set()
        self.signins.close()
        if self._reading.acquire(timeout=READ_SECONDS):   # its admission would make the app leave in a hurry
            self._reading.release()
        with self._opening:
            if self._store:
                self._store.close()

    # Signing in.

    def connect(self, service: str, client_id: str, client_secret: str) -> dict:
        with self._lock:
            if self._run and self._run.service == service:
                raise Refusal("busy")
        try:
            return self.signins.begin(service, client_id, client_secret)
        except oauth.Refused as refused:
            # Before anything was asked, `bad_client` is a field that is empty, and the store's absence prevents saving.
            raise Refusal({"bad_client": "incomplete", "store_unavailable": "save_refused"}.get(refused.reason, refused.reason)) from None

    def _who(self, service: str, access_token: str) -> oauth.Account:
        """Whose account a new sign-in is for: one request, tried once."""
        def ask(url, params, on_list=False):
            store = self.store(create=True)
            day = None
            if READERS[service].units and (day := store.take_unit()) is None:
                raise oauth.Refused("down")
            answer = live_http.get(url, access_token, params)
            if answer.status == 200 and answer.data is not None:
                return answer.data
            what = outcome(service, answer.status, answer.said, on_list)
            if what.name == "quota" and day:
                store.fill_day(day)
            raise oauth.Refused("down" if what.name in ("quota", "slow_down") else what.reason)
        try:
            account = READERS[service](ask).account()
        except live_pull.Odd:
            raise oauth.Refused("unknown") from None
        if account is None:
            raise oauth.Refused("no_channel")
        return account

    def disconnect(self, service: str) -> None:
        """At once: the service shows nothing any more and its pull is told to stop. The rest is done on a thread."""
        self.signins.disconnect(service)
        with self._lock:
            if self._run and self._run.service == service:
                self._run.stop.set()

    # Runs.

    def running(self) -> Run | None:
        with self._lock:
            return self._run

    def stop(self, run_id: str) -> None:
        """Only that run: a click that comes late stops no newer one. A comparison that he stops does not start again by
        itself over the same lists, answers and library."""
        with self._lock:
            if self._run and self._run.id == run_id:
                self._run.stop.set()
                if self._run.phase == "compare":
                    self._given_up = (self._store.comparison()["revision"], library_stamp.identity_stamp())

    def pull(self, service: str, likes: bool | None, lists: bool | None) -> str:
        """Starts a pull and gives its id. Without any tick (both None) it takes them as he last left them."""
        store = self.store()
        row = store.connections().get(service) if store else None
        if row is None or row["state"] != "connected":
            raise Refusal("not_connected")
        if likes is None and lists is None:
            likes, lists = row["want_likes"], row["want_lists"]
        if not likes and not lists:
            raise Refusal("nothing_chosen")
        if row["last_result"] in ("quota", "slow_down") and (row["paused_until"] or 0) > store.now():
            raise Refusal("paused", row["paused_until"])
        kinds = [kind for kind, wanted in (("likes", likes), ("playlist", lists)) if wanted]
        run = Run(service)

        def begin() -> None:
            store.change(service, row["conn"], {
                "want_likes": int(likes or 0), "want_lists": int(lists or 0), "last_result": "running", "reason": "", "paused_until": None,
                "lists_done": None, "lists_total": None})
        if not self._start(run, lambda: self._pull(run, store, row["conn"], kinds), begin):
            raise Refusal("busy")
        return run.id

    def _start(self, run: Run, work, begin=lambda: None) -> bool:
        """One run at a time. A comparison alone gives way to a pull, which waits for its end and compares again."""
        with self._lock:
            earlier = self._run
            if self._closing.is_set() or earlier and (earlier.service or not run.service):
                return False
            begin()
            if earlier:
                earlier.stop.set()
            run.thread = threading.Thread(target=self._work, args=(run, earlier, work), daemon=True, name=RUN_THREAD)
            self._run = run
            run.thread.start()
            return True

    def _work(self, run: Run, earlier: Run | None, work) -> None:
        try:
            if earlier:
                earlier.thread.join()
            work()
        except Closed:
            pass
        except Exception as exc:  # noqa: BLE001 - its text may hold what must not be written
            logger.error("live run failed: %s", type(exc).__name__)
        finally:
            self.after_database_error()   # also when the writer that met it was only told that its connection is gone
            with self._lock:
                if self._run is run:
                    self._run = None

    def _pull(self, run: Run, store: LiveStore, conn: str, kinds: list[str]) -> None:
        def progress(done: int, total: int) -> None:
            run.done, run.total = done, total
            store.change(run.service, conn, {"lists_done": done, "lists_total": total})

        pull = live_pull.Pull(store, self.signins, READERS[run.service], run.service, conn, kinds, run.stop, self._closing, progress)
        said = "failed"
        try:
            with store.pulling():
                ended = live_pull.Ended("stopped")   # as an error that nobody expected leaves it
                try:
                    ended = pull.run()
                    said = ended.reason
                finally:   # before the comparison, because each change makes one older
                    store.change(run.service, conn, {
                        "last_result": ended.reason, "paused_until": ended.until,
                        **({"last_pull_at": store.now()} if ended.reason == "done" else {})}, was=VISIBLE)
        except (live_pull.Gone, live_store.Refused) as gone:
            if getattr(gone, "code", "not_connected") != "not_connected":
                raise
            said = "gone"
            return   # another sign-in, or a disconnect: nothing of this pull is written any more
        finally:
            print(f"CrateMind live pull: service={run.service} lists={pull.lists} units={pull.units} outcome={said}",
                  file=sys.stderr, flush=True)
        with self._lock:
            run.phase = "compare"
            if not self._closing.is_set():
                run.stop.clear()   # what he stopped was the reading; what was read is still compared
        self._compare(run, store)

    # The comparison.

    def look(self, store: LiveStore) -> tuple[str, bool]:
        """(`compare` of the routes, whether the links in the cache are of today's library). Starts a comparison when
        the last one is older than the lists, the answers or the library, unless a run is on."""
        stamp = library_stamp.identity_stamp()
        if stamp is None:
            return "no_library", False
        seen = store.comparison()
        then = json.loads(seen["stamp"]) if seen["stamp"] else None
        same_file = then is not None and then[:2] == list(stamp[:2])
        if then == list(stamp) and seen["compared"] == seen["revision"]:
            return "ready", True
        run = Run(None)
        with self._lock:
            given_up = self._given_up == (seen["revision"], stamp)
        if not given_up:   # else it would only fail, or be stopped, again every time somebody looks
            self._start(run, lambda: self._compare(run, store))
        if given_up and self.running() is None:
            return "ready", same_file
        return ("running" if same_file or then is None else "other_library"), same_file

    def _compare(self, run: Run, store: LiveStore) -> None:
        for _ in range(ATTEMPTS):
            if run.stop.is_set():
                return
            self._tie(store)   # may raise the revision, so before it is read
            seen, stamp = store.comparison()["revision"], library_stamp.identity_stamp()
            if stamp is None:
                return
            try:
                items, links = store.items(), []
                if items:
                    with self._reading:
                        if self._closing.is_set():
                            return
                        with library() as db:
                            records, files = snapshot(db), current_files(db)
                    links = live_match.match(items, records, store.answers(files))
            except DatasetBusyError:
                return   # the next reader starts again
            except Exception:
                with self._lock:
                    self._given_up = (seen, stamp)
                raise
            if run.stop.is_set():
                return
            if library_stamp.identity_stamp() == stamp and store.publish(links, seen, json.dumps(stamp)):
                return

    # His answers.

    def answer(self, item_id: int, entity_id: str, decision: str) -> None:
        """«Ναι», «Όχι» or «Αναίρεση» for one track and one file, and that track matched again before this returns, so
        that its row has the next likely file, or the ✓ that a refusal of the other of two leaves. Nothing is written
        when the track, the file or the password store is not there."""
        store = self.store()
        rows = store.connections() if store else {}   # before anything else: another sign-in from here on refuses the answer
        items = store.items(item_id) if store else []
        service = items[0]["key"].split(":", 1)[0] if items else ""
        if service not in rows:
            raise Refusal("item_gone")
        with library() as db:
            records, files = snapshot(db), current_files(db)
        if entity_id not in files:
            raise Refusal("file_gone")
        conn = rows[service]["conn"]
        try:
            key = self.signins.answers_key(service, conn, create=decision != "clear")
        except oauth.Refused as refused:
            raise Refusal("not_connected" if refused.reason == "stopped" else refused.reason) from None
        over = store.comparison()["revision"]
        store.save_answer(service, conn, key or b"", item_id, entity_id, decision, files[entity_id])
        links = live_match.match(items, records, store.answers(files, item_id))
        if links and links[0]["why"] == "similar_title":   # its file may be closer to another entry, as only all of them tell
            links = live_match.match(store.items(), records, store.answers(files))
        store.replace_link(item_id, next((link for link in links if link["item_id"] == item_id), None), over)

    @staticmethod
    def _tie(store: LiveStore) -> None:
        """Answers that outlived their item, for the items that are here again. Without the password store they wait."""
        for service in store.answers_wait():
            row = store.connections().get(service)
            if row is None or row["state"] not in VISIBLE:
                continue
            try:
                if key := keychain.answers_key(service):
                    store.tie_answers(service, row["conn"], key)
            except (keychain.KeychainError, live_store.Refused):
                pass


# --- The app's one ----------------------------------------------------------------------------------------------------

_live: Live | None = None


def launch() -> None:
    """At start, on the desktop only. A cache that cannot be opened now stops nothing: whoever needs it tries again."""
    global _live
    _live = live = Live()
    try:
        live.at_launch()
    except live_store.Refused:
        pass   # made by a later CrateMind; the page says so
    except Exception as exc:  # noqa: BLE001 - the app opens without it
        logger.error("live connections could not be opened: %s", type(exc).__name__)


def current() -> Live | None:
    return _live


def close() -> None:
    global _live
    live, _live = _live, None
    if live:
        live.close()
