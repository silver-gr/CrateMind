"""A stamp that changes whenever the catalog or the identity library is written.

`library_stamp()` reads SQLite's `PRAGMA data_version` on one read-only connection per database file, kept open for
that purpose: the value moves when ANY other connection commits a change to that file, in this process or another one
(an analysis child, the names run's own connection), so a caller that keeps a derived answer can tell "nothing was
written since" without knowing who writes what. The value is only comparable on the connection that gave it, which is
why the connections stay open; they never write and never hold a transaction.

It answers None when it cannot measure (no catalog file, an SQLite error): the caller must then not reuse anything.

`identity_stamp()` is the same for the identity library alone, for an answer that is stored and compared later, also by
another run of the app. `data_version` starts again on a reopened connection, so that stamp also names its connection
and its process.
"""
from __future__ import annotations

import itertools
import secrets
import sqlite3
import threading
from pathlib import Path

_LOCK = threading.Lock()
_PROCESS = secrets.randbits(48)  # this run of the app; a process id comes round again
_openings = itertools.count(1)
# role -> (resolved path, the file's inode, the watching connection, its number). A new path (another dataset
# generation) or a new inode (the file was replaced) gets a new connection, and with it a new stamp.
_watchers: dict[str, tuple[Path, int, sqlite3.Connection, int]] = {}


def _drop(role: str) -> None:
    held = _watchers.pop(role, None)
    if held is not None:
        try:
            held[2].close()
        except sqlite3.Error:
            pass


def _version(role: str, path: Path, required: bool) -> tuple | None:
    try:
        inode = path.stat().st_ino
    except OSError:
        _drop(role)
        # No identity library yet is a state of its own (it gets a stamp once the file exists); no catalog is unknown.
        return None if required else (str(path), None, None)
    held = _watchers.get(role)
    if held is None or held[0] != path or held[1] != inode:
        _drop(role)
        db = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, check_same_thread=False, isolation_level=None, timeout=1.0)
        _watchers[role] = held = (path, inode, db, next(_openings))
    cursor = held[2].execute("PRAGMA data_version")
    try:
        value = cursor.fetchone()[0]
    finally:
        cursor.close()
    return (str(path), inode, value)


def library_stamp() -> tuple | None:
    """Equal stamps mean no commit reached the catalog or the identity library in between; None means unknown."""
    from ..config import get_settings
    from . import identity_library

    with _LOCK:
        try:
            catalog = _version("catalog", Path(get_settings().db_file).resolve(), required=True)
            if catalog is None:
                return None
            identity = _version("identity", Path(identity_library.database_path()).resolve(), required=False)
            return (catalog, identity)
        except (sqlite3.Error, OSError, ValueError):
            close_watchers_locked()
            return None


def identity_stamp() -> tuple | None:
    """(path, inode, data_version, connection number, process number) of the identity library. Equal stamps mean that no
    commit reached it in between; None (no identity library, or an error), a restart and a reopened watcher mean
    unknown. The first two alone say whether it is still the same file. Its watcher is its own, so that an error here
    never reopens one of `library_stamp()`, whose stamps could then repeat."""
    from . import identity_library

    role = "identity_stamp"
    with _LOCK:
        try:
            version = _version(role, Path(identity_library.database_path()).resolve(), required=True)
            return version and (*version, _watchers[role][3], _PROCESS)
        except (sqlite3.Error, OSError, ValueError):
            _drop(role)
            return None


def close_watchers_locked() -> None:
    for role in list(_watchers):
        _drop(role)


def close_watchers() -> None:
    """Lets go of both files (shutdown, and tests that move their databases)."""
    with _LOCK:
        close_watchers_locked()
