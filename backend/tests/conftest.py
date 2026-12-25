"""Shared pytest fixtures. Each test gets an isolated temp SQLite DB."""
from __future__ import annotations

import os
import tempfile

# librosa's numba-jitted functions cache compiled code next to site-packages
# by default, which fails on read-only volumes. Redirect to tmp instead.
# Must execute before numba is first imported. Honors a preset value.
if not os.environ.get("NUMBA_CACHE_DIR"):
    _numba_cache = os.path.join(tempfile.gettempdir(), "cratemind-numba-cache")
    os.makedirs(_numba_cache, exist_ok=True)
    os.environ["NUMBA_CACHE_DIR"] = _numba_cache
    del _numba_cache

import struct
import wave
from pathlib import Path

# ---- Hermetic settings: tests must never see backend/.env or real data ----
# backend/.env may point CRATEMIND_DATASET_ROOT at the user's real library.
# Drop inherited CRATEMIND_* vars, disable the env file for Settings, and
# default every path to a throwaway dir. Runs before any test imports app code.
import atexit
import shutil

for _k in [k for k in os.environ if k.startswith("CRATEMIND_")]:
    del os.environ[_k]

_hermetic_root = Path(tempfile.mkdtemp(prefix="cratemind-pytest-"))
atexit.register(shutil.rmtree, _hermetic_root, ignore_errors=True)
os.environ["NO_CRATEMIND_ENV_FILE"] = "1"  # config.py skips backend/.env (also in child processes)
os.environ.update({
    "CRATEMIND_DATASET_ROOT": "",
    "CRATEMIND_SCAN_ROOTS": "[]",
    "CRATEMIND_LIBRARY_ROOTS": "",
    "CRATEMIND_DB_PATH": str(_hermetic_root / "cratemind.sqlite"),
    "CRATEMIND_BACKUP_DIR": str(_hermetic_root / "backups"),
    "CRATEMIND_OUTPUT_DIR": str(_hermetic_root / "exports"),
    # Non-existent on purpose: a default/stale resolution must never reach real djay files.
    "CRATEMIND_DJAY_LIBRARY": str(_hermetic_root / "no-djay" / "MediaLibrary.db"),
    "CRATEMIND_DJAY_METADATA": str(_hermetic_root / "no-djay" / "Metadata"),
    # The same for Traktor's collection: no test may ever resolve the real one.
    "CRATEMIND_TRAKTOR_COLLECTION": str(_hermetic_root / "no-traktor" / "collection.nml"),
    # TestClient's Host; the web guard refuses unknown hostnames (app/web_guard.py).
    "CRATEMIND_ALLOWED_HOSTS": "testserver",
})

from app.config import Settings  # noqa: E402

Settings.model_config["env_file"] = None

import threading
import time

import pytest
from sqlmodel import Session


@pytest.fixture(autouse=True)
def _keynet_off(monkeypatch):
    from app.services import analysis_pending

    monkeypatch.setattr(analysis_pending, "keynet_tools", lambda: False)


@pytest.fixture(autouse=True)
def _live_connections_stay_inside(monkeypatch):
    """No test of the live connections reaches a service or this computer's password store: their one way out to each
    refuses, and the test fails even when the code under it swallowed the refusal or ran on a thread. A test that needs
    one puts its own fake there (tests/test_live_http.py `Wire`, tests/test_live_keychain.py `Vault`). Servers a test
    opens on 127.0.0.1 are not touched."""
    from app.services.streaming_sync import keychain, live_http

    asked = []

    def refuse(what):
        def refused(*_args, **_kwargs):
            asked.append(what)
            raise RuntimeError(f"a test asked for {what}")
        return refused

    monkeypatch.setattr(live_http, "_open", refuse("a live service"))
    monkeypatch.setattr(keychain, "backend", refuse("the system's password store"))
    yield
    if asked:
        pytest.fail(f"a test asked for {', '.join(sorted(set(asked)))}")


@pytest.fixture(autouse=True)
def _background_work_ends_with_its_test():
    """The app's background work (job threads, the analysis child and the thread that waits for it, the
    «Καθαρά ονόματα» queue) runs on daemon threads that end with the app's process. Here every test shares
    one process, so work a test leaves running carries on into later tests and reaches their database
    through the shared engine: a names run written into another test's database, or `get_engine()` called
    while the `db` fixture swaps the engine, which rebuilds it on the previous test's file and leaves the
    next test with rows it never inserted. So each test ends what it started."""
    yield
    _end_background_work()


def _end_background_work(timeout: float = 30.0) -> None:
    import app.db as dbmod
    from app.api.tracks import FIRST_LIST_THREAD
    from app.jobs import worker
    from app.services import gig_copy, milkdrop_presets, names_store, recorder
    from app.services.streaming_sync import live_run, live_store, loopback, oauth
    from app.services.streaming_sync.imports import APPLY_THREAD

    recorder.shutdown()  # a set recording: no encoder child or feeder thread outlives its test
    gig_copy.forget()  # «Αντιγραφή σε φάκελο / USB»: a copy thread (it never reaches the database) and its picked folder
    milkdrop_presets.forget()  # a MilkDrop preset pack download (it never reaches the database) and its status
    live_run.close()  # the live connections: a sign-in, a pull or a comparison, the cache and its timer
    engine = dbmod._engine  # as the test's own teardown left it (None after `db` and `client`)
    for process in (worker._analysis_process, worker._scan_analysis_process):
        if process is not None and process.is_alive():
            process.terminate()  # its monitor or scan thread records the end and is joined below
    deadline = time.monotonic() + timeout
    while True:
        names_store._reset_queue()  # nothing waits, so the dispatcher's next turn ends it
        with worker.submission_lock:
            threads = list(worker._active_threads.values())
        # The analysis child's monitor, «Εισαγωγή αρχείου…» running on after its POST answered, the live connections' and
        # the desktop start's first list.
        threads += [t for t in threading.enumerate() if t.name in (
            worker.ANALYSIS_MONITOR, APPLY_THREAD, live_run.RUN_THREAD, live_store.SWEEP_THREAD, oauth.SIGN_IN_THREAD, oauth.CLEAN_UP_THREAD,
            loopback.LISTENER_THREAD, FIRST_LIST_THREAD)]
        threads.append(names_store._dispatcher)
        alive = [t for t in threads if t is not None and t.is_alive()]
        if not alive:
            break
        if time.monotonic() >= deadline:
            pytest.fail(f"background work still running {timeout:.0f} s after its test: {[t.name for t in alive]}")
        for thread in alive:  # a finished job or analysis may queue a names run: the next turn takes that too
            thread.join(max(0.0, deadline - time.monotonic()))
    if dbmod._engine is not engine:  # a joined thread made one on the finished test's database
        dbmod._engine.dispose()
        dbmod._engine = engine


@pytest.fixture
def db(tmp_path, monkeypatch):
    monkeypatch.setenv("CRATEMIND_DB_PATH", str(tmp_path / "test.sqlite"))
    monkeypatch.setenv("CRATEMIND_BACKUP_DIR", str(tmp_path / "bk"))
    monkeypatch.setenv("CRATEMIND_OUTPUT_DIR", str(tmp_path / "out"))
    monkeypatch.setenv("CRATEMIND_LIBRARY_ROOTS", str(tmp_path / "lib"))

    import app.config as cfg
    import app.db as dbmod

    cfg.get_settings.cache_clear()
    dbmod._engine = None  # force a fresh engine on the temp DB
    dbmod._settings = cfg.get_settings()
    dbmod.init_db()
    engine = dbmod.get_engine()

    with Session(engine, expire_on_commit=False) as session:
        strays = _research_threads_using(session)
        yield session
    engine.dispose()
    dbmod._engine = None
    if strays:
        pytest.fail(f"an artist research call used the test's `db` session: {strays[0]}")


def _research_threads_using(session: Session) -> list[str]:
    """A provider call runs on its own thread while the job goes on with the same session. A fake provider that
    reads an ORM object of `db` (a profile's `.id` after the job's `expire_all()`) makes the session load it on
    that thread while the job thread queries through it: two threads on one SQLite connection, which ends now and
    then in a segfault inside SQLite. Every such use is recorded here and fails the test, whether or not it crashed."""
    from sqlalchemy import event

    from app.services.artist_intelligence import RESEARCH_THREAD

    used: list[str] = []

    def check(state):
        if threading.current_thread().name == RESEARCH_THREAD:
            used.append(str(state.statement).splitlines()[0])

    event.listen(session, "do_orm_execute", check)
    return used


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("CRATEMIND_DB_PATH", str(tmp_path / "test.sqlite"))
    monkeypatch.setenv("CRATEMIND_BACKUP_DIR", str(tmp_path / "bk"))
    monkeypatch.setenv("CRATEMIND_OUTPUT_DIR", str(tmp_path / "out"))
    monkeypatch.setenv("CRATEMIND_LIBRARY_ROOTS", str(tmp_path / "lib"))

    import app.config as cfg
    import app.db as dbmod

    cfg.get_settings.cache_clear()
    dbmod._engine = None
    dbmod._settings = cfg.get_settings()
    engine = dbmod.get_engine()

    from fastapi.testclient import TestClient
    from app.main import app

    with TestClient(app) as c:  # lifespan creates tables on the temp DB
        yield c
    engine.dispose()
    dbmod._engine = None


@pytest.fixture
def low_variable_limit():
    """Cap SQLite bound variables at 100 on every new connection of the test
    engine, so a query binding one variable per track fails on 150 tracks.
    Request it after `db`/`client`."""
    import sqlite3

    from sqlalchemy import event

    import app.db as dbmod

    engine = dbmod.get_engine()

    def _limit(dbapi_connection, _record):
        dbapi_connection.setlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER, 100)

    event.listen(engine, "connect", _limit)
    engine.dispose()  # pooled connections predate the listener
    yield engine
    event.remove(engine, "connect", _limit)
    engine.dispose()


def make_wav(path: Path, seconds: float = 1.0, freq_seed: int = 0) -> Path:
    """Write a tiny valid WAV. freq_seed varies bytes so files can differ."""
    path.parent.mkdir(parents=True, exist_ok=True)
    rate = 8000
    frames = int(rate * seconds)
    with wave.open(str(path), "w") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"".join(struct.pack("<h", (i * freq_seed) % 256) for i in range(frames)))
    return path
