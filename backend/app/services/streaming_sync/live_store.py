"""The expiring cache of the live connections, `<data folder>/cache/streaming.sqlite`: what the services answered, for
30 days, and beside it his answers, the day's units and the connections' own rows. Only this module opens the file.

Plan `.omc/plans/2026-12-22-connections-pull-and-compare.md` (slice L1; §n below is a section of it). It knows
nothing about the network, the password store or the library: whoever needs two of them joins them.

One connection, one lock. Every public call takes the lock for its own short transaction, so no request of ours ever
finds the file busy, and after `close()` a late answer has nowhere to be written (`Closed`).
"""
from __future__ import annotations

import hashlib
import hmac
import logging
import os
import sqlite3
import threading
import time
from collections.abc import Callable, Collection, Iterable, Iterator, Mapping
from contextlib import contextmanager, suppress
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import TypedDict
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .. import llm_config
from .live_shapes import CONNECTION_STATES, DECISIONS, ENTRY_STATES, SERVICES, Item, Link

logger = logging.getLogger(__name__)

SCHEMA_VERSION = 1
KEEP = 30 * 86400          # seconds that what a service answered is kept, and served, after it was read
REREAD = 20 * 86400        # a list older than this is read again even when nothing says that it changed
UNITS_A_DAY = 10_000       # YouTube's quota for a project
BUSY_MS = 5_000            # how long SQLite itself tries again when another program holds the file
TIMER_LIMIT = 3600         # a Mac's timers may stand still while it sleeps, so none is set further ahead
RETRY = 60                 # after a turn that was skipped or failed, and while a checkpoint is owed
VISIBLE = ("connected", "signed_out", "setup")   # the states whose lists are shown and can be answered
SWEEP_THREAD = "cratemind-live-sweep"

_CORRUPT = (sqlite3.SQLITE_CORRUPT, sqlite3.SQLITE_NOTADB)

# What an item holds of the service's answer. `id`, `key` and the three times are the store's own.
_FIELDS = ("alt_key", "title", "artist", "uploader", "album", "duration_ms", "isrc", "url", "music")

# The columns `change` may set. `service` is the row's name, `remote_user` belongs to a new connection alone, and
# `account_seen_at` follows `account_name`.
_CHANGEABLE = frozenset((
    "conn", "state", "reason", "client_id", "account_name", "consent_at", "sign_in_ends_at", "want_likes", "want_lists",
    "paused_until", "last_result", "last_pull_at", "lists_done", "lists_total"))

_SCHEMA = f"""
CREATE TABLE connections(
  service TEXT PRIMARY KEY, conn TEXT NOT NULL, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', client_id TEXT,
  remote_user TEXT, account_name TEXT, account_seen_at INTEGER, consent_at INTEGER, sign_in_ends_at INTEGER,
  want_likes INTEGER NOT NULL DEFAULT 0, want_lists INTEGER NOT NULL DEFAULT 0, paused_until INTEGER,
  last_result TEXT NOT NULL DEFAULT '', last_pull_at INTEGER, lists_done INTEGER, lists_total INTEGER);
CREATE TABLE lists(
  id INTEGER PRIMARY KEY AUTOINCREMENT, service TEXT NOT NULL, key TEXT NOT NULL UNIQUE, kind TEXT NOT NULL,
  name TEXT, url TEXT, seen_count INTEGER, seen_mark TEXT, last_seen INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'new', read_mark TEXT, read_at INTEGER);
CREATE TABLE items(
  id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, alt_key TEXT, title TEXT, artist TEXT, uploader TEXT,
  album TEXT, duration_ms INTEGER, isrc TEXT, url TEXT, music INTEGER, read_at INTEGER NOT NULL, details_at INTEGER,
  expires_at INTEGER NOT NULL GENERATED ALWAYS AS (min(read_at, coalesce(details_at, read_at)) + {KEEP}) STORED);
CREATE TABLE list_items(
  id INTEGER PRIMARY KEY, list_id INTEGER NOT NULL REFERENCES lists ON DELETE CASCADE, position INTEGER NOT NULL,
  item_id INTEGER REFERENCES items ON DELETE CASCADE, state TEXT NOT NULL, UNIQUE(list_id, position));
CREATE TABLE links(
  item_id INTEGER NOT NULL REFERENCES items ON DELETE CASCADE, entity_id TEXT NOT NULL, sure INTEGER NOT NULL,
  why TEXT NOT NULL, delta REAL, PRIMARY KEY(item_id, entity_id)) WITHOUT ROWID;
CREATE TABLE answers(
  service TEXT NOT NULL, remote_key TEXT NOT NULL, entity_id TEXT NOT NULL, decision TEXT NOT NULL,
  decided_at INTEGER NOT NULL, file_hash TEXT, path_hash TEXT, duration_s REAL,
  item_id INTEGER REFERENCES items ON DELETE SET NULL, PRIMARY KEY(service, remote_key, entity_id)) WITHOUT ROWID;
CREATE TABLE quota(day TEXT PRIMARY KEY, used INTEGER NOT NULL);
CREATE TABLE meta(key TEXT PRIMARY KEY, value);
CREATE INDEX list_items_item ON list_items(item_id);
CREATE INDEX links_entity ON links(entity_id, sure);
CREATE INDEX answers_item ON answers(item_id);
CREATE INDEX items_expiry ON items(expires_at);
CREATE INDEX lists_service ON lists(service);
"""

# The only source of every reader (§3). They belong to the connection, not to the file, because `now_utc` does.
#   visible_lists    one row a list. `state` and `read_at` are already those of a list whose entries have expired.
#   visible_entries  one row an entry, with its list's `service`, `kind`, `list_name`, `list_url` and `list_read_at` and
#                    every field of its item (`read_at` is the item's), all empty when it names none. `leaves_at` is the
#                    earliest deadline of the entry, its list and its item.
_VIEWS = f"""
CREATE TEMP VIEW visible_lists AS
  SELECT l.id, l.service, l.key, l.kind, l.name, l.url, l.seen_count, l.last_seen,
         CASE WHEN l.state = 'ok' AND l.read_at + {KEEP} <= now_utc() THEN 'new' ELSE l.state END AS state,
         CASE WHEN l.read_at + {KEEP} > now_utc() THEN l.read_at END AS read_at
  FROM lists l JOIN connections c ON c.service = l.service
  WHERE c.state IN {VISIBLE} AND l.last_seen + {KEEP} > now_utc();
CREATE TEMP VIEW visible_entries AS
  SELECT e.id AS entry_id, e.list_id, e.position, e.state, l.service, l.kind, l.name AS list_name, l.url AS list_url,
         l.read_at AS list_read_at, e.item_id, i.key, {', '.join(f'i.{field}' for field in _FIELDS)},
         i.read_at, i.details_at, i.expires_at,
         min(l.read_at + {KEEP}, l.last_seen + {KEEP}, coalesce(i.expires_at, l.read_at + {KEEP})) AS leaves_at
  FROM visible_lists l JOIN list_items e ON e.list_id = l.id LEFT JOIN items i ON i.id = e.item_id
  WHERE l.read_at IS NOT NULL AND (e.item_id IS NULL OR i.expires_at > now_utc());
"""

_NEXT_EXPIRY = f"""SELECT min(due) FROM (
  SELECT min(expires_at) AS due FROM items WHERE expires_at > now_utc()
  UNION ALL SELECT min(read_at) + {KEEP} FROM lists WHERE read_at + {KEEP} > now_utc()
  UNION ALL SELECT min(last_seen) + {KEEP} FROM lists WHERE last_seen + {KEEP} > now_utc()
  UNION ALL SELECT min(account_seen_at) + {KEEP} FROM connections WHERE account_seen_at + {KEEP} > now_utc())"""

# An entry list gives what it has: an unknown field never blanks a known one.
_SAW_ITEM = f"""INSERT INTO items(key, {', '.join(_FIELDS)}, read_at) VALUES({', '.join('?' * (len(_FIELDS) + 2))})
  ON CONFLICT(key) DO UPDATE SET {', '.join(f'{field} = coalesce(excluded.{field}, {field})' for field in _FIELDS)},
  read_at = max(read_at, excluded.read_at)"""

# The details are the whole of an item: they rewrite every field.
_READ_ITEM = f"""INSERT INTO items(key, {', '.join(_FIELDS)}, read_at, details_at)
  VALUES({', '.join('?' * (len(_FIELDS) + 3))})
  ON CONFLICT(key) DO UPDATE SET {', '.join(f'{field} = excluded.{field}' for field in _FIELDS)},
  read_at = max(read_at, excluded.read_at), details_at = max(coalesce(details_at, 0), excluded.details_at)"""


# What a corrupt file hands to the one made in its place: the connections, without anything of their pulls, and his
# answers, which no pull brings back. They wait there for their items, as after an expiry.
_KEPT = {
    "connections": "service, conn, state, reason, client_id, remote_user, account_name, account_seen_at, consent_at, "
                   "sign_in_ends_at, want_likes, want_lists",
    "answers": "service, remote_key, entity_id, decision, decided_at, file_hash, path_hash, duration_s"}


class Refused(Exception):
    """Nothing was written. `code` is one of live_shapes.REFUSALS: `newer_file` (a later CrateMind made this file),
    `not_connected` (the connection is no longer the one the writer began with), `list_gone`, `item_gone`."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class Closed(Exception):
    """The app is closing: the store takes and gives nothing any more."""


class File(TypedDict):
    """Today's facts of a file of his, by which an answer recognises it (all from the catalogue)."""
    quick_hash: str | None
    path: str | None
    duration_s: float | None


# --- Pure helpers -----------------------------------------------------------------------------------------------------

def cache_path() -> Path:
    """Beside the dataset generations, never inside one, so no backup, export or restore of CrateMind carries it."""
    return llm_config.data_dir() / "cache" / "streaming.sqlite"


def answer_key(key: bytes, item_key: str) -> str:
    """`answers.remote_key`. `key` is the answers key of the password store: without it nobody can tell which track an
    answer that has outlived its item was about."""
    return hmac.new(key, item_key.encode(), hashlib.sha256).hexdigest()


def _path_hash(path: str | None) -> str | None:
    return hashlib.sha256(path.encode("utf-8", "surrogatepass")).hexdigest() if path else None


def _same_file(answer: Mapping, file: File) -> bool:
    """Whether the file is the one he answered about. The hash alone is not enough: it covers the first and last
    256 KiB, so writing a tag changes it. The record's id is not either: another library may use it for another file."""
    if answer["file_hash"] and answer["file_hash"] == file["quick_hash"]:
        return True
    then, now = answer["duration_s"], file["duration_s"]
    return (answer["path_hash"] is not None and answer["path_hash"] == _path_hash(file["path"])
            and then is not None and now is not None and abs(then - now) <= 1)


def _sunday(year: int, month: int, nth: int, hour: int) -> datetime:
    first = datetime(year, month, 1, hour, tzinfo=UTC)
    return first + timedelta(days=(6 - first.weekday()) % 7 + 7 * (nth - 1))


def _pacific_offset(at: datetime) -> timedelta:
    summer = _sunday(at.year, 3, 2, 10) <= at < _sunday(at.year, 11, 1, 9)
    return timedelta(hours=-7 if summer else -8)


def _pacific_by_rule(now: float) -> tuple[str, int]:
    at = datetime.fromtimestamp(now, UTC)
    day = (at + _pacific_offset(at)).date()
    midnight = datetime.combine(day + timedelta(days=1), datetime.min.time(), UTC)   # its wall clock, not yet its instant
    # The clocks change at 2 in the morning, so the offset an hour or less after that midnight is midnight's own.
    return day.isoformat(), int((midnight - _pacific_offset(midnight + timedelta(hours=8))).timestamp())


def pacific_day(now: float) -> tuple[str, int]:
    """The day YouTube counts units in, and the instant (UTC seconds) the next one begins. By the system's time zone
    data where there is any; Windows has none, and the rule in force since 2007 gives the same."""
    try:
        zone = ZoneInfo("America/Los_Angeles")
    except (ZoneInfoNotFoundError, OSError, ValueError):
        return _pacific_by_rule(now)
    day = datetime.fromtimestamp(now, zone).date()
    return day.isoformat(), int(datetime.combine(day + timedelta(days=1), datetime.min.time(), zone).timestamp())


# --- The file ---------------------------------------------------------------------------------------------------------

def _is_corrupt(error: sqlite3.Error) -> bool:
    return getattr(error, "sqlite_errorcode", 0) & 0xFF in _CORRUPT   # the low byte: extended codes name the kind


def _confirmed_corrupt(path: Path) -> bool:
    """Asks the file itself. Any other trouble on the way (busy, no permission, a read error) confirms nothing."""
    try:
        db = sqlite3.connect(path, timeout=0)
        try:
            return [row[0] for row in db.execute("PRAGMA quick_check")] != ["ok"]
        finally:
            db.close()
    except sqlite3.Error as error:
        return _is_corrupt(error)


def _still_readable(path: Path) -> dict[str, list[tuple]]:
    """The rows of `_KEPT` that a corrupt file still gives, each table up to its first damaged page."""
    kept: dict[str, list[tuple]] = {table: [] for table in _KEPT}
    with suppress(sqlite3.Error):
        db = sqlite3.connect(path, timeout=0)
        try:
            if db.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION:
                for table, columns in _KEPT.items():
                    with suppress(sqlite3.Error):
                        for row in db.execute(f"SELECT {columns} FROM {table}"):
                            kept[table].append(row)
        finally:
            db.close()
    return kept


def _put_back(db: sqlite3.Connection, kept: Mapping[str, list[tuple]]) -> None:
    """Into the new file, inside its first transaction. A row that no longer makes sense is left out."""
    for table, columns in _KEPT.items():
        db.executemany(f"INSERT OR IGNORE INTO {table}({columns}) VALUES({', '.join('?' * (columns.count(',') + 1))})",
                       kept[table])
    db.execute(f"DELETE FROM connections WHERE state NOT IN {CONNECTION_STATES} OR service NOT IN {tuple(SERVICES)}")
    db.execute("DELETE FROM answers WHERE service NOT IN (SELECT service FROM connections)")


@contextmanager
def _transaction(db: sqlite3.Connection) -> Iterator[None]:
    db.execute("BEGIN IMMEDIATE")
    try:
        yield
        db.execute("COMMIT")
    except BaseException:
        if db.in_transaction:   # SQLite has already rolled back after some errors, a full disk among them
            db.execute("ROLLBACK")
        raise


def _daemon_timer(seconds: float, run: Callable[[], None]) -> threading.Timer:
    timer = threading.Timer(seconds, run)
    timer.name, timer.daemon = SWEEP_THREAD, True
    timer.start()
    return timer


class LiveStore:
    """Opens the file, or makes it, sweeps it once and sets the timer. One for the whole app.

    Raises Refused("newer_file") for a file of a later CrateMind, and sqlite3.Error or OSError when the file cannot be
    used now (busy, no permission, a read error, a full disk): in each case the file stays as it is. Only a file that
    SQLite calls corrupt, and that `quick_check` confirms, is removed and made again, now or during any later call,
    with the connections and answers that could still be read; `entries_orphaned` then says so.

    `clock` gives UTC seconds; `timer(seconds, run)` starts a timer and returns something with `cancel()`."""

    def __init__(self, path: Path, *, clock: Callable[[], float] = time.time,
                 timer: Callable[[float, Callable[[], None]], object] = _daemon_timer):
        self.path = Path(path)
        self._clock, self._new_timer = clock, timer
        self._lock = threading.RLock()
        self._db: sqlite3.Connection | None = None
        self._timer = None
        self._pulling = False
        with self._lock:
            try:
                self._start()
            except sqlite3.DatabaseError as error:
                if (kept := self._remove_if_corrupt(error)) is None:
                    raise
                self._start(kept)

    def _start(self, kept: Mapping[str, list[tuple]] | None = None) -> None:
        self.path.parent.mkdir(mode=0o700, exist_ok=True)
        os.close(os.open(self.path, os.O_RDWR | os.O_CREAT, 0o600))   # user-only from its first byte; -wal and -shm copy it
        db = sqlite3.connect(self.path, timeout=BUSY_MS / 1000, isolation_level=None, check_same_thread=False)
        try:
            db.row_factory = sqlite3.Row
            version = db.execute("PRAGMA user_version").fetchone()[0]
            if version > SCHEMA_VERSION:
                raise Refused("newer_file")
            # `deterministic` holds within one statement, which is all SQLite asks: one statement sees one instant.
            db.create_function("now_utc", 0, self.now, deterministic=True)
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("PRAGMA secure_delete=ON")
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("PRAGMA temp_store=MEMORY")   # no temporary file ever holds a title
            if version == 0:
                with _transaction(db):
                    for statement in filter(str.strip, _SCHEMA.split(";")):
                        db.execute(statement)
                    db.executemany("INSERT INTO meta VALUES(?, ?)", [
                        ("revision", 1), ("compared", 0), ("stamp", None), ("wal_pending", 0), ("orphaned", int(kept is not None))])
                    if kept is not None:
                        _put_back(db, kept)
                    db.execute(f"PRAGMA user_version={SCHEMA_VERSION}")
            for statement in filter(str.strip, _VIEWS.split(";")):
                db.execute(statement)
            db.execute("UPDATE connections SET last_result = 'stopped' WHERE last_result = 'running'")
            self._db = db
            self._sweep()
        except BaseException:
            self._db = None
            db.close()
            raise

    def _remove_if_corrupt(self, error: sqlite3.Error) -> dict[str, list[tuple]] | None:
        """What could still be read of the file that was removed; None when it stays."""
        if not _is_corrupt(error) or not _confirmed_corrupt(self.path):
            return None
        logger.error("the live cache was corrupt and is made again")
        if self._db is not None:
            self._db.close()
            self._db = None
        kept = _still_readable(self.path)
        for suffix in ("-wal", "-shm", ""):   # the file last: stopped half-way, the next start finds it corrupt again
            Path(f"{self.path}{suffix}").unlink(missing_ok=True)
        return kept

    def close(self) -> None:
        """At shutdown: the timer goes, the file is closed. Twice is fine."""
        with self._lock:
            if self._timer is not None:
                self._timer.cancel()
                self._timer = None
            if self._db is not None:
                self._db.close()
                self._db = None

    def now(self) -> int:
        return int(self._clock())

    @contextmanager
    def _session(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            if self._db is None:
                raise Closed
            try:
                yield self._db
            except sqlite3.DatabaseError as error:
                if (kept := self._remove_if_corrupt(error)) is not None:
                    self._start(kept)
                raise

    @contextmanager
    def _write(self, service: str | None = None, conn: str | None = None,
               was: Collection[str] = ("connected",)) -> Iterator[sqlite3.Connection]:
        """One transaction. With a service, only while its connection is still `conn` and in one of the states `was`;
        the check stands inside the transaction, so a disconnect or a replacement always wins. A transaction that
        changed a row raises `revision`."""
        with self._session() as db, _transaction(db):
            if service is not None:
                row = db.execute("SELECT conn, state FROM connections WHERE service = ?", (service,)).fetchone()
                if row is None or row["conn"] != conn or row["state"] not in was:
                    raise Refused("not_connected")
            before = db.total_changes
            yield db
            if db.total_changes != before:
                db.execute("UPDATE meta SET value = value + 1 WHERE key = 'revision'")

    @contextmanager
    def reading(self) -> Iterator[sqlite3.Connection]:
        """The connection, read-only, for one short read; fetch the rows and leave, because everything else waits.
        What is shown, matched or sent comes from `visible_lists` and `visible_entries` alone (and `links`, joined to
        them), never from the tables under them, which may still hold an expired row."""
        with self._session() as db:
            db.execute("PRAGMA query_only=ON")
            try:
                yield db
            finally:
                db.execute("PRAGMA query_only=OFF")

    # --- Expiry -------------------------------------------------------------------------------------------------------

    def next_expiry(self) -> int | None:
        """The next instant at which something leaves the views, for the page's `next_wake`."""
        with self._session() as db:
            return db.execute(_NEXT_EXPIRY).fetchone()[0]

    def sweep(self) -> None:
        """Deletes what has expired and what no list names any more. While a pull writes it only sets the timer again:
        the details of a list still being read have no entry yet."""
        with self._session():
            if self._pulling:
                self._arm(RETRY)
            else:
                self._sweep()

    @contextmanager
    def pulling(self) -> Iterator[None]:
        """Around the whole of a pull, details included: sweeps at its start and its end, and holds the timer's own
        sweeps back in between."""
        with self._session():
            self._sweep()
            self._pulling = True
        try:
            yield
        finally:
            with self._lock:
                self._pulling = False
                if self._db is not None:
                    self.sweep()

    def _sweep(self) -> None:
        db = self._db
        before = db.total_changes
        with _transaction(db):
            had = {row[0] for row in db.execute("SELECT DISTINCT service FROM lists")}
            expired = f"<= {self.now() - KEEP}"
            # Entry sets. A list the service refuses keeps saying so.
            db.execute(f"DELETE FROM list_items WHERE list_id IN (SELECT id FROM lists WHERE read_at {expired})")
            db.execute("UPDATE lists SET read_at = NULL, read_mark = NULL, "
                       f"state = CASE state WHEN 'ok' THEN 'new' ELSE state END WHERE read_at {expired}")
            db.execute(f"DELETE FROM lists WHERE last_seen {expired}")
            # An item that goes before its list takes its entries along, so that list has to be read again.
            db.execute("UPDATE lists SET read_mark = NULL WHERE read_mark IS NOT NULL AND id IN (SELECT e.list_id "
                       "FROM items i JOIN list_items e ON e.item_id = i.id WHERE i.expires_at <= now_utc())")
            db.execute("DELETE FROM items WHERE expires_at <= now_utc()")
            db.execute("DELETE FROM items WHERE NOT EXISTS (SELECT 1 FROM list_items WHERE item_id = items.id)")
            db.execute(f"UPDATE connections SET account_name = NULL, account_seen_at = NULL WHERE account_seen_at {expired}")
            for service in had - {row[0] for row in db.execute("SELECT DISTINCT service FROM lists")}:
                db.execute("UPDATE connections SET last_result = 'expired', lists_done = NULL, lists_total = NULL "
                           "WHERE service = ?", (service,))
            removed = db.total_changes != before
            if removed:
                db.execute("UPDATE meta SET value = value + 1 WHERE key = 'revision'")
        self._settle(removed)

    def _settle(self, removed: bool) -> None:
        """After a deletion: nothing of it stays in the file or in the -wal. `secure_delete` alone leaves a few old
        copies of rows that had moved between pages (3 of 17,100 when tried), so the file is written anew. Then the
        next turn of the timer."""
        db = self._db
        db.execute("UPDATE meta SET value = 0 WHERE key = 'wal_pending' AND value")
        db.execute("PRAGMA busy_timeout=0")   # never wait here for a reader: everything else would wait too
        try:
            if removed:
                db.execute("VACUUM")
            blocked = db.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()[0]
        except sqlite3.OperationalError:   # another program's lock, a full disk
            blocked = True
        finally:
            db.execute(f"PRAGMA busy_timeout={BUSY_MS}")
        if blocked:
            db.execute("UPDATE meta SET value = 1 WHERE key = 'wal_pending'")
            self._arm(RETRY)
        else:
            due = db.execute(_NEXT_EXPIRY).fetchone()[0]
            self._arm(TIMER_LIMIT if due is None else min(due - self.now(), TIMER_LIMIT))

    def _arm(self, seconds: float) -> None:
        if self._timer is not None:
            self._timer.cancel()
        self._timer = self._new_timer(seconds, self._tick)

    def _tick(self) -> None:
        try:
            self.sweep()
        except Closed:
            pass
        except Exception as error:   # a thread of its own: nobody else would hear of it
            logger.error("the live cache could not be swept: %s", type(error).__name__)
            with self._lock:
                if self._db is not None:
                    self._arm(RETRY)

    # --- Connections --------------------------------------------------------------------------------------------------

    def connections(self) -> dict[str, dict]:
        """Every connection's row by service, in whatever state; an expired account name reads as None."""
        with self._session() as db:
            rows = [dict(row) for row in db.execute("SELECT * FROM connections")]
            for row in rows:
                if row["account_seen_at"] is not None and row["account_seen_at"] + KEEP <= self.now():
                    row["account_name"] = row["account_seen_at"] = None
            return {row["service"]: row for row in rows}

    def begin(self, service: str, conn: str, replaces: str | None, *, client_id: str, remote_user: str,
              account_name: str | None, sign_in_ends_at: int | None = None) -> None:
        """A first sign-in, or one of another account: the old account's rows and answers go and the new row stands as
        `pending`, in one transaction. `replaces` is the `conn` of the row that was there when the sign-in began, None
        for none. The same account again is a `change`."""
        with self._session() as db:
            with self._write():
                row = db.execute("SELECT conn, state FROM connections WHERE service = ?", (service,)).fetchone()
                if (row["conn"] if row else None) != replaces or (row and row["state"] == "disconnecting"):
                    raise Refused("not_connected")
                self._delete_account(db, service)
                db.execute("DELETE FROM connections WHERE service = ?", (service,))
                now = self.now()
                db.execute(
                    "INSERT INTO connections(service, conn, state, client_id, remote_user, account_name, account_seen_at, "
                    "consent_at, sign_in_ends_at) VALUES(?, ?, 'pending', ?, ?, ?, ?, ?, ?)",
                    (service, conn, client_id, remote_user, account_name, now if account_name else None, now, sign_in_ends_at))
            self._settle(removed=True)

    def change(self, service: str, conn: str, fields: Mapping[str, object], was: Collection[str] = ("connected",)) -> None:
        """Sets columns of a connection that is still `conn` and in one of the states `was`: a new state with its
        reason, a new `conn` (the same account again), the ticks, a pause, the result and the counts of a pull. Setting
        `account_name` starts its 30 days."""
        if not fields or fields.keys() - _CHANGEABLE or fields.get("state", "connected") not in CONNECTION_STATES:
            raise ValueError("not a change of a connection")
        if "account_name" in fields:
            fields = {**fields, "account_seen_at": self.now() if fields["account_name"] else None}
        with self._write(service, conn, was) as db:
            db.execute(f"UPDATE connections SET {', '.join(f'{name} = ?' for name in fields)} WHERE service = ?",
                       (*fields.values(), service))

    def purge(self, service: str, conn: str, *, row: bool = False) -> None:
        """Everything of a connection that is `disconnecting` or `pending`: lists, entries, items, links, answers and
        what its row says of the account. The row itself stays, so that a crash leaves a trace, until the caller has
        removed the entries of the password store and asks again with row=True."""
        with self._session() as db:
            with self._write(service, conn, ("disconnecting", "pending")):
                self._delete_account(db, service)
                if row:
                    db.execute("DELETE FROM connections WHERE service = ?", (service,))
                else:
                    db.execute("UPDATE connections SET client_id = NULL, remote_user = NULL, account_name = NULL, "
                               "account_seen_at = NULL, paused_until = NULL, last_result = '', last_pull_at = NULL, "
                               "lists_done = NULL, lists_total = NULL WHERE service = ?", (service,))
            self._settle(removed=True)

    @staticmethod
    def _delete_account(db: sqlite3.Connection, service: str) -> None:
        db.execute("DELETE FROM lists WHERE service = ?", (service,))
        db.execute("DELETE FROM items WHERE key GLOB ?", (f"{service}:*",))
        db.execute("DELETE FROM answers WHERE service = ?", (service,))

    def entries_orphaned(self) -> bool:
        """True after a corrupt file was made again: entries of the password store may be left with no connection to
        remove them by, where its row could not be read. The caller removes them, then calls `entries_removed`."""
        with self._session() as db:
            return bool(db.execute("SELECT value FROM meta WHERE key = 'orphaned'").fetchone()[0])

    def entries_removed(self) -> None:
        with self._session() as db:
            db.execute("UPDATE meta SET value = 0 WHERE key = 'orphaned'")

    # --- A pull -------------------------------------------------------------------------------------------------------

    def save_lists(self, service: str, conn: str, kind: str, found: Iterable[Mapping]) -> None:
        """A complete enumeration of one kind (`likes` or `playlist`): each `{key, name, url, seen_count, seen_mark}`.
        A stored list of that kind that is not among them goes, with its entries, so the caller believes an empty
        answer only after asking twice."""
        with self._write(service, conn) as db:
            now, found = self.now(), list(found)
            db.executemany(
                "INSERT INTO lists(service, kind, key, name, url, seen_count, seen_mark, last_seen) "
                "VALUES(?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET name = excluded.name, url = excluded.url, "
                "seen_count = excluded.seen_count, seen_mark = excluded.seen_mark, last_seen = excluded.last_seen",
                [(service, kind, *(row[name] for name in ("key", "name", "url", "seen_count", "seen_mark")), now)
                 for row in found])
            stored = db.execute("SELECT key FROM lists WHERE service = ? AND kind = ?", (service, kind)).fetchall()
            db.executemany("DELETE FROM lists WHERE key = ?",
                           [(key,) for key in {row[0] for row in stored} - {row["key"] for row in found}])

    def lists_to_read(self, service: str, kinds: Collection[str]) -> list[dict]:
        """The lists a pull still has to read: their mark differs from the last complete read's, they are 20 days old,
        or the service refused them. `stored` is how many entries they have now."""
        with self._session() as db:
            return [dict(row) for row in db.execute(
                "SELECT id, key, kind, seen_count, seen_mark, "
                "(SELECT count(*) FROM list_items WHERE list_id = lists.id) AS stored "
                f"FROM lists WHERE service = ? AND kind IN ({', '.join('?' * len(kinds))}) AND (seen_mark IS NOT read_mark "
                f"OR read_at IS NULL OR read_at + {REREAD} <= now_utc() OR state = 'unreadable') ORDER BY id", (service, *kinds))]

    def save_list(self, service: str, conn: str, list_id: int, entries: Iterable[tuple[str, Mapping | None]], *,
                  read_mark: str | None, read_at: int, whole_items: bool = False) -> None:
        """A list read to its end, replaced whole, in the order given: `(state, item)`, a state of ENTRY_STATES and the
        item's `key` with whatever of Item's fields the answer had (None when the entry names nothing usable).

        `read_mark` is the list's `seen_mark` from before the read. `read_at` is when this *run* began, not now: the
        details that came between the pages, or with an earlier list, must not look older than the list, or the next
        pull would ask for them again. `whole_items` says that the items carry every field (Spotify), so they need no
        `save_details`."""
        with self._write(service, conn) as db:
            if not db.execute("UPDATE lists SET state = 'ok', read_mark = ?, read_at = ? WHERE id = ? AND service = ?",
                              (read_mark, read_at, list_id, service)).rowcount:
                raise Refused("list_gone")
            db.execute("DELETE FROM list_items WHERE list_id = ?", (list_id,))
            for position, (state, item) in enumerate(entries):
                if state not in ENTRY_STATES:
                    raise ValueError("not a state of an entry")
                if item is not None:
                    self._put_item(db, item, read_at, whole_items)
                db.execute("INSERT INTO list_items(list_id, position, state, item_id) "
                           "VALUES(?, ?, ?, (SELECT id FROM items WHERE key = ?))",
                           (list_id, position, state, item["key"] if item else None))

    @staticmethod
    def _put_item(db: sqlite3.Connection, item: Mapping, at: int, whole: bool) -> None:
        values = (item["key"], *(item.get(field) for field in _FIELDS), at)
        db.execute(_READ_ITEM if whole else _SAW_ITEM, (*values, at) if whole else values)

    def list_unreadable(self, service: str, conn: str, list_id: int) -> None:
        """The service refused this list. What was read of it stays until it expires."""
        with self._write(service, conn) as db:
            if not db.execute("UPDATE lists SET state = 'unreadable' WHERE id = ? AND service = ?",
                              (list_id, service)).rowcount:
                raise Refused("list_gone")

    def items_to_detail(self, service: str, kinds: Collection[str]) -> list[str]:
        """The keys of the items whose details are missing or older than a list that holds them."""
        with self._session() as db:
            return [row[0] for row in db.execute(
                "SELECT DISTINCT i.key FROM lists l JOIN list_items e ON e.list_id = l.id JOIN items i ON i.id = e.item_id "
                f"WHERE l.service = ? AND l.kind IN ({', '.join('?' * len(kinds))}) AND e.state = 'ok' "
                "AND (i.details_at IS NULL OR i.details_at < l.read_at) ORDER BY i.id", (service, *kinds))]

    def save_details(self, service: str, conn: str, items: Iterable[Mapping], left_out: Iterable[str] = ()) -> None:
        """One batch of details: every field of each item, so a field that is missing becomes unknown. An item may come
        before the list that names it. `left_out` are the keys the service gave no answer for: asked, length unknown."""
        with self._write(service, conn) as db:
            now = self.now()
            for item in items:
                self._put_item(db, item, now, whole=True)
            db.executemany("UPDATE items SET details_at = ?, duration_ms = NULL WHERE key = ?",
                           [(now, key) for key in left_out])

    # --- The comparison -----------------------------------------------------------------------------------------------

    def items(self, item_id: int | None = None) -> list[Item]:
        """What may be compared with the library: every item that a visible list names and still offers, except one that
        only Likes name and that is not music. With `item_id`, that item alone, or nothing."""
        one = "" if item_id is None else "AND item_id = ?"
        with self._session() as db:
            return [dict(row) for row in db.execute(
                f"SELECT DISTINCT item_id AS id, key, {', '.join(_FIELDS)}, read_at, details_at, expires_at "
                "FROM visible_entries WHERE state = 'ok' AND item_id IS NOT NULL "
                f"AND (kind <> 'likes' OR music IS NOT 0) {one} ORDER BY item_id",
                () if item_id is None else (item_id,))]

    def comparison(self) -> dict:
        """`revision` as it is now, and of the last comparison: the revision it was made from (`compared`, 0 before the
        first) and the library's `stamp`, as `publish` was given it."""
        with self._session() as db:
            return dict(db.execute("SELECT key, value FROM meta WHERE key IN ('revision', 'compared', 'stamp')").fetchall())

    def publish(self, links: Iterable[Link], revision: int, stamp: str) -> bool:
        """Replaces every link, unless `revision` has moved since the items were read: then nothing is written and the
        answer is False. `stamp` is the library's from before it was read, as text; a library that has moved since
        simply makes this comparison an old one. It does not raise `revision`."""
        with self._session() as db, _transaction(db):
            if db.execute("SELECT value FROM meta WHERE key = 'revision'").fetchone()[0] != revision:
                return False
            db.execute("DELETE FROM links")
            db.executemany("INSERT INTO links VALUES(:item_id, :entity_id, :sure, :why, :delta)", links)
            db.executemany("UPDATE meta SET value = ? WHERE key = ?", [(revision, "compared"), (stamp, "stamp")])
            return True

    def replace_link(self, item_id: int, link: Link | None, over: int) -> None:
        """The link of one item, matched again after an answer. `over` is the revision from before that answer: a
        comparison made from it stays the current one, because an answer moves the row of its own item alone."""
        with self._session() as db, _transaction(db):
            if not db.execute("SELECT 1 FROM items WHERE id = ?", (item_id,)).fetchone():
                raise Refused("item_gone")
            db.execute("DELETE FROM links WHERE item_id = ?", (item_id,))
            if link is not None:
                db.execute("INSERT INTO links VALUES(:item_id, :entity_id, :sure, :why, :delta)", link)
            db.execute("UPDATE meta SET value = ?1 WHERE key = 'compared' AND value = ?2 "
                       "AND (SELECT value FROM meta WHERE key = 'revision') = ?1", (over + 1, over))

    # --- His answers --------------------------------------------------------------------------------------------------

    def save_answer(self, service: str, conn: str, key: bytes, item_id: int, entity_id: str, decision: str,
                    file: File) -> None:
        """«Ναι» (`same`), «Όχι» (`different`) or «Αναίρεση» (`clear`) for one item and one file. A second answer to the
        same pair takes the first one's place, also one made with a key that the password store has lost since; answers
        about other files stand beside it."""
        if decision not in DECISIONS:
            raise ValueError("not an answer")
        with self._write(service, conn, VISIBLE) as db:
            item = db.execute("SELECT key FROM visible_entries WHERE item_id = ? AND service = ? AND state = 'ok'",
                              (item_id, service)).fetchone()
            if item is None:
                raise Refused("item_gone")
            remote = answer_key(key, item["key"])
            db.execute("DELETE FROM answers WHERE service = ? AND entity_id = ? AND (remote_key = ? OR item_id = ?)",
                       (service, entity_id, remote, item_id))
            if decision != "clear":
                db.execute("INSERT INTO answers VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)",
                           (service, remote, entity_id, decision, self.now(), file["quick_hash"],
                            _path_hash(file["path"]), file["duration_s"], item_id))

    def answers(self, files: Mapping[str, File], item_id: int | None = None) -> dict[tuple[int, str], str]:
        """The answers that count, as the matcher takes them: `{(item id, entity_id): "same" or "different"}`. `files`
        are the current files of the library by entity_id; an answer about none of them, or about an id that now names
        another file, waits in silence. With `item_id`, only that item's."""
        one = "IS NOT NULL" if item_id is None else "= ?"
        with self._session() as db:
            rows = db.execute(f"SELECT * FROM answers WHERE item_id {one}", () if item_id is None else (item_id,)).fetchall()
        return {(row["item_id"], row["entity_id"]): row["decision"] for row in rows
                if row["entity_id"] in files and _same_file(row, files[row["entity_id"]])}

    def answers_wait(self) -> list[str]:
        """The services with an answer that has outlived its item: `tie_answers`, and so the password store, is needed
        for these alone."""
        with self._session() as db:
            return [row[0] for row in db.execute("SELECT DISTINCT service FROM answers WHERE item_id IS NULL")]

    def tie_answers(self, service: str, conn: str, key: bytes) -> int:
        """Gives the answers that outlived their item back to it when it is here again; the number of items that got
        theirs. Raises `revision` only then."""
        with self._write(service, conn, VISIBLE) as db:
            waiting = {row[0] for row in db.execute(
                "SELECT DISTINCT remote_key FROM answers WHERE item_id IS NULL AND service = ?", (service,))}
            if not waiting:
                return 0
            items = db.execute("SELECT id, key FROM items WHERE key GLOB ?", (f"{service}:*",)).fetchall()
            back = [(row["id"], service, remote) for row in items if (remote := answer_key(key, row["key"])) in waiting]
            db.executemany("UPDATE answers SET item_id = ? WHERE service = ? AND remote_key = ?", back)
            return len(back)

    # --- YouTube's units ----------------------------------------------------------------------------------------------

    def take_unit(self) -> str | None:
        """Counts one unit, committed when this returns, and only then may the request go out. Gives the Pacific day it
        was taken from, or None when that day is full. A file that stays locked is an error (sqlite3.OperationalError,
        after SQLite has tried again for five seconds), never a full day."""
        with self._session() as db, _transaction(db):
            day = pacific_day(self.now())[0]
            return day if db.execute(
                "INSERT INTO quota VALUES(?, 1) ON CONFLICT(day) DO UPDATE SET used = used + 1 "
                f"WHERE used < {UNITS_A_DAY} RETURNING used", (day,)).fetchall() else None

    def fill_day(self, day: str) -> None:
        """YouTube says the quota is used up: the day `take_unit` gave for that request is full, also when midnight has
        passed since."""
        with self._session() as db:
            db.execute(f"INSERT INTO quota VALUES(?, {UNITS_A_DAY}) ON CONFLICT(day) DO UPDATE SET used = excluded.used",
                       (day,))
