"""One pull of one service, from the account check to the last length: what is alike for every service.

Plan `.omc/plans/2026-12-22-connections-pull-and-compare.md` §5 (slice L4). The service's own calls and shapes are in its
`Reader` (youtube.py, spotify.py). This module decides what is read, believes an answer only when it is whole, waits and
stops as `live_shapes.OUTCOMES` says, and writes each list in one transaction of the store.

There is no state of a run anywhere: the work comes from the cache, so a pull that was cut goes on by starting again.
No line here logs or raises anything of a request or an answer.
"""
from __future__ import annotations

import re
import threading
import time
from collections.abc import Callable, Collection, Iterator, Mapping
from datetime import datetime
from typing import Protocol

from . import live_http
from .live_shapes import STATES, outcome, remote_key
from .live_store import LiveStore, pacific_day
from .oauth import Account, Refused, SignIns, remote_user

DOWN_WAITS = (1, 3)               # seconds before a request that got no answer is sent again
SLOW_WAITS = (10, 30, 60)         # the same after "slow down" without a Retry-After; three in a whole run
LONGEST_WAIT = 60                 # a longer one is a pause: the run ends and says until when
SLOW_PAUSE = 600                  # after the third "slow down"
QUOTA_PAUSE = 3600                # a service without a day of units that names no time
LONGEST_PAUSE = 48 * 3600         # whatever a service names: only a disconnect, and so his answers, would end a longer one
ODD_LISTS = 3                     # so many answers in one run that stay odd say that the service has changed
SMALL_LIST = 10                   # a list of more entries than these comes back empty only when it says so twice


class Ended(Exception):
    """The pull is over. `reason` is the connection's `last_result`: `done`, or a reason of `paused` in STATES. A
    connection that needs attention ends as `stopped`, with what it needs in its row."""

    def __init__(self, reason: str, until: int | None = None):
        super().__init__(reason)
        self.reason, self.until = reason, until


class Gone(Exception):
    """The connection is no longer the one this pull began with: nothing more may be asked or written."""


class Odd(Exception):
    """An answer nobody understands: another shape, a page cursor that comes twice, a refusal we do not know."""


class Unclear(Exception):
    """Odd also when it was asked for once more."""


class Unreadable(Exception):
    """The service refuses this one list."""


# What the readers take an answer apart with.

_HALF = re.compile("[\ud800-\udfff]")   # half of an emoji, which no file can hold


def field(value, *path):
    """`value["a"]["b"]…`, or None where a step is missing or no object. A text or a number is one that SQLite takes."""
    for name in path:
        value = value.get(name) if isinstance(value, dict) else None
    if type(value) is int and abs(value) >= 2 ** 63:
        return None
    return _HALF.sub("\ufffd", value) if isinstance(value, str) else value


def need(kind: type, value, *path):
    """A field that every whole answer has."""
    value = field(value, *path)
    if type(value) is not kind:
        raise Odd
    return value


def key_of(service: str, kind: str, remote_id: str) -> str:
    """`remote_key` of an id that a service gave."""
    try:
        return remote_key(service, kind, remote_id)
    except ValueError:
        raise Odd from None


class Reader(Protocol):
    """The calls of one service, made for one pull. `ask(url, params, on_list=False)` gives the body of a good answer
    and raises everything else; a reader raises Odd for a body that lacks what it must have."""
    units: bool                    # whether each request takes one of the day's units
    spacing: float                 # seconds from one request to the next, at least
    details_at_once: int           # items asked for together; 0 where an entry already carries everything (no `details`)
    likes_list: Mapping            # `key`, `name` and `url` of the Likes

    def account(self) -> Account | None: ...           # first of all; None when there is no channel
    def likes(self) -> list[dict]: ...                 # the Likes, as one list for `save_lists`
    def playlists(self) -> list[dict]: ...
    def entries(self, key: str) -> Iterator[list[tuple[str, dict | None]]]: ...   # a list, page by page, for `save_list`
    def details(self, keys: list[str]) -> tuple[list[dict], list[str]]: ...       # for `save_details`


def _end_of(day: str) -> int:
    """When the Pacific day named ends: at 20:00 UTC it is noon or one o'clock there."""
    return pacific_day(datetime.fromisoformat(f"{day}T20:00:00+00:00").timestamp())[1]


class Pull:
    """`run()` once, on the run's thread, inside `store.pulling()`. `stop` ends it between two requests and inside a
    wait; `closing` says that the app is going, and is always followed by `stop`. `progress(done, total)` is told after
    each list. `clock` measures the spacing of the requests alone; every time that is kept is the store's."""

    def __init__(self, store: LiveStore, signins: SignIns, reader: type[Reader], service: str, conn: str,
                 kinds: Collection[str], stop: threading.Event, closing: threading.Event, progress,
                 clock: Callable[[], float] = time.monotonic):
        self._store, self._signins, self._reader = store, signins, reader(self.ask)
        self._service, self._conn, self._kinds = service, conn, kinds
        self._stop, self._closing, self._progress = stop, closing, progress
        self._began = store.now()          # of every list this run reads (LiveStore.save_list)
        self._clock, self._next = clock, clock()   # when the next request may go out
        self._slowed = self._odd = 0
        self._asked: set[str] = set()      # items whose details this run has, or waits to ask for
        self._waiting: list[str] = []
        self.units = self.lists = 0        # for the log

    def run(self) -> Ended:
        """All of it; how it ended. Gone and the store's own errors go through."""
        try:
            self._account()
            total = self._find()
            todo = self._store.lists_to_read(self._service, self._kinds)
            for done, row in enumerate(todo, total - len(todo)):
                self._progress(done, total)
                self._or_next(self._list, row)
            self._progress(total, total)
            for keys in self._without_details():
                self._or_next(self._details, keys)
        except (Ended, Unclear) as why:
            ended = why if isinstance(why, Ended) else Ended("unknown")
            stopped = self._stop.is_set() and not self._closing.is_set()
            if stopped or ended.reason == "unknown":   # it can still ask: the lists it completed get their lengths
                self._stop = self._closing
                try:
                    for keys in self._without_details()[:1]:
                        self._details(keys)
                except (Ended, Unclear):
                    pass   # why it stopped before is what he is told
            return ended
        return Ended("unknown" if self._odd else "done")

    def _or_next(self, step, what) -> None:
        """An answer that stays odd costs its own list or batch, never those behind it: the next run would meet it at the
        same place, for ever. That list keeps its old rows and is asked for again next time."""
        try:
            step(what)
        except Unclear:
            self._odd += 1
            if self._odd == ODD_LISTS:
                raise

    # --- One request --------------------------------------------------------------------------------------------------

    def ask(self, url: str, params: Mapping[str, str | int], on_list: bool = False) -> dict:
        """The body of a good answer. Whatever else comes back is dealt with here, by the table of outcomes: the token
        is renewed once, a wait is waited, and the rest is raised."""
        stale, renewed, repeats = "", False, 0
        while True:
            day = None
            try:
                token = self._signins.token(self._service, self._conn, stale)
            except Refused as refused:
                if refused.reason == "stopped":
                    raise Gone from None
                if refused.reason in STATES["needs_attention"].reasons:   # SignIns has written it in the row
                    raise Ended("stopped") from None
                reason, retry_after = refused.reason, refused.retry_after
                name = "down" if reason == "offline" else reason
            else:
                self._pace()
                if self._reader.units:
                    day = self._unit()
                answer = live_http.get(url, token, params)
                if answer.status == 200 and answer.data is not None:
                    return answer.data
                _, _, _, _, name, reason = outcome(self._service, answer.status, answer.said, on_list)
                retry_after = answer.retry_after
                if name == "sign_in" and answer.status == 401 and not renewed:
                    stale, renewed = token, True
                    continue
            if retry_after is not None:
                retry_after = min(retry_after, LONGEST_PAUSE)
            if name in ("sign_in", "setup"):
                self._attention("signed_out" if name == "sign_in" else "setup", reason)
            if name == "one_list" and on_list:
                raise Unreadable
            if name in ("one_list", "unknown"):
                raise Odd
            if name == "quota":
                if day:   # the unit was of this day, also when the next one has begun meanwhile
                    self._store.fill_day(day)
                    raise Ended("quota", _end_of(day))
                raise Ended("quota", self._store.now() + round(retry_after or QUOTA_PAUSE))
            if name == "slow_down":
                if retry_after is not None and retry_after > LONGEST_WAIT:
                    raise Ended("slow_down", self._store.now() + round(retry_after))
                if self._slowed == len(SLOW_WAITS):
                    raise Ended("slow_down", self._store.now() + SLOW_PAUSE)
                self._wait(SLOW_WAITS[self._slowed] if retry_after is None else retry_after)
                self._slowed += 1
            else:   # down
                if repeats == len(DOWN_WAITS):
                    raise Ended(reason)
                self._wait(DOWN_WAITS[repeats])
                repeats += 1

    def _unit(self) -> str:
        """Counted and committed before the request goes out (§5)."""
        day = self._store.take_unit()
        if day is None:
            raise Ended("quota", pacific_day(self._store.now())[1])
        self.units += 1
        return day

    def _pace(self) -> None:
        if (early := self._next - self._clock()) > 0:
            self._stop.wait(early)
        self._go_on()
        self._next = self._clock() + self._reader.spacing

    def _go_on(self) -> None:
        if self._stop.is_set():
            raise Ended("stopped")

    def _wait(self, seconds: float) -> None:
        self._stop.wait(seconds)
        self._go_on()

    def _attention(self, state: str, reason: str) -> None:
        self._store.change(self._service, self._conn, {"state": state, "reason": reason})
        raise Ended("stopped")

    @staticmethod
    def _twice(step, *values):
        """What is not understood is asked for once more, from its start."""
        try:
            return step(*values)
        except Odd:
            pass
        try:
            return step(*values)
        except Odd:
            raise Unclear from None

    # --- The steps ----------------------------------------------------------------------------------------------------

    def _account(self) -> None:
        """Whose lists these are. Only those of the stored account may take the place of what is here, or remove it."""
        account = self._twice(self._reader.account)
        if account is None:
            self._attention("setup", "no_channel")
        row = self._store.connections().get(self._service)
        if row is None or row["conn"] != self._conn:
            raise Gone
        if row["remote_user"] != remote_user(self._service, account.remote_id):
            self._attention("signed_out", "signed_out")
        self._store.change(self._service, self._conn, {"account_name": account.name})

    def _find(self) -> int:
        """All pages of every kind he ticked before anything changes; how many lists there are."""
        total = 0
        for kind in ("likes", "playlist"):
            if kind not in self._kinds:
                continue
            if kind == "likes":
                try:
                    found = self._twice(self._reader.likes)
                except Unreadable:   # stays in the table, and reading it says so
                    found = [{**self._reader.likes_list, "seen_count": None, "seen_mark": None}]
            else:
                found = self._twice(self._reader.playlists)
                if not found and self._had(kind):   # that all of them are gone is believed when it is said twice
                    found = self._twice(self._reader.playlists)
            self._store.save_lists(self._service, self._conn, kind, found)
            total += len({row["key"] for row in found})
        return total

    def _had(self, kind: str) -> bool:
        with self._store.reading() as db:
            return bool(db.execute("SELECT count(*) FROM visible_lists WHERE service = ? AND kind = ?",
                                   (self._service, kind)).fetchone()[0])

    def _list(self, row: Mapping) -> None:
        try:
            entries = self._twice(self._read, row["key"])
            if not entries and row["stored"] > SMALL_LIST:
                entries = self._twice(self._read, row["key"])
        except Unreadable:
            self._store.list_unreadable(self._service, self._conn, row["id"])
            return
        self._store.save_list(self._service, self._conn, row["id"], entries, read_mark=row["seen_mark"],
                              read_at=self._began, whole_items=not self._reader.details_at_once)
        self.lists += 1

    def _read(self, key: str) -> list[tuple[str, dict | None]]:
        entries, at_once = [], self._reader.details_at_once
        for page in self._reader.entries(key):
            entries += page
            if at_once:
                new = dict.fromkeys(item["key"] for state, item in page if state == "ok" and item["key"] not in self._asked)
                self._asked.update(new)
                self._waiting += new
                while len(self._waiting) >= at_once:
                    keys, self._waiting = self._waiting[:at_once], self._waiting[at_once:]
                    self._details(keys)
        return entries

    def _without_details(self) -> list[list[str]]:
        """The items of completed lists that this run, or one before it, left without details, as they are asked for."""
        at_once = self._reader.details_at_once
        keys = self._store.items_to_detail(self._service, self._kinds) if at_once else []
        return [keys[n:n + at_once] for n in range(0, len(keys), at_once or 1)]

    def _details(self, keys: list[str]) -> None:
        items, left_out = self._twice(self._reader.details, keys)
        self._store.save_details(self._service, self._conn, items, left_out)
