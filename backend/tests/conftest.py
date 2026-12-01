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

import pytest
from sqlmodel import Session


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
        yield session
    engine.dispose()
    dbmod._engine = None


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
