"""«Ενεργοποίηση» of «Πηγές»: the app creates the identity library of a library that has none.

Every library here is made up under tmp_path (`initialize_empty`, rows written through the app's own models); no audio
file, no real library and no djay file is opened.
"""
from __future__ import annotations

import hashlib
import json
import sqlite3
import threading
from contextlib import closing, contextmanager
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

import app.config as cfg
import app.db as dbmod
from app.library_exchange import operations as exchange
from app.models import SoundCloudMatchCandidate, SoundCloudTrack, Track, TrackSoundCloudMatch
from app.services import identity_activation, names_store
from app.services.active_dataset import resolve_active_dataset
from app.services.backup import verify_backup
from app.services.identity_schema import POLICY

NOW = "2026-12-20T10:00:00+00:00"


@contextmanager
def _launch(monkeypatch, root: Path, profile: str = "desktop-core"):
    """TestClient(create_app()) on a dataset root, as the desktop app starts."""
    from app.app_factory import create_app

    for name in ("CRATEMIND_DB_PATH", "CRATEMIND_BACKUP_DIR", "CRATEMIND_OUTPUT_DIR", "CRATEMIND_IDENTITY_DB_PATH"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("CRATEMIND_DATASET_ROOT", str(root))
    monkeypatch.setenv("CRATEMIND_RUNTIME_PROFILE", profile)
    cfg.get_settings.cache_clear()
    app = create_app()
    monkeypatch.setattr(dbmod, "_engine", None)
    monkeypatch.setattr(dbmod, "_settings", cfg.get_settings())
    try:
        with TestClient(app) as client:
            yield client
    finally:
        dbmod.get_engine().dispose()
        monkeypatch.setattr(dbmod, "_engine", None)
        cfg.get_settings.cache_clear()
        from app.services.library_stamp import close_watchers
        close_watchers()


def _tracks(count: int = 3) -> list[int]:
    with Session(dbmod.get_engine()) as session:
        rows = [Track(absolute_path=f"/made-up/music/{i}.mp3", file_name=f"{i}.mp3", artist=f"Artist {i}",
                      title=f"Title {i}", duration=300.0 + i) for i in range(1, count + 1)]
        session.add_all(rows)
        session.commit()
        return [row.id for row in rows]


def _identity(client) -> bool:
    return client.get("/api/capabilities").json()["identity"]


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


@pytest.fixture
def requested(monkeypatch):
    calls = []
    monkeypatch.setattr(names_store, "request_run", lambda cause, **_: calls.append(cause) or True)
    return calls


def test_a_fresh_dataset_activates_and_the_sources_routes_answer(tmp_path, monkeypatch, requested):
    root = tmp_path / "app-data"
    before = exchange.initialize_empty(root)
    with _launch(monkeypatch, root) as client:
        _tracks(3)
        assert _identity(client) is False
        assert client.get("/api/identity/collection-browser").status_code == 503

        response = client.post("/api/identity/activate")
        assert response.status_code == 200, response.text
        result = response.json()
        assert result["activated"] is True and result["tracks"] == 3 and result["rejections"] == 0
        assert requested == ["links"]

        # Without a reload: the capability, the «Πηγές» routes and the other identity routes answer.
        assert _identity(client) is True
        assert client.get("/api/identity/collection-browser").json()["total"] == 0
        assert client.get("/api/identity/collections").json() == []
        assert client.get("/api/identity/items").json()["total"] == 3
        assert client.get("/api/identity/summary").json()["entities"] == 3

    after = resolve_active_dataset(root)
    assert after.generation == before.generation and after.identity_path == after.generation_dir / "identity.sqlite"
    assert json.loads((root / "active.json").read_text())["identity"] == "identity.sqlite"
    assert not (after.generation_dir / identity_activation.STAGING).exists()
    # The verified bundle of the library before it: the catalog alone, written for this cause.
    manifest = verify_backup(root / "backups" / result["backup"])
    assert manifest["origin"] == "activation" and set(manifest["databases"]) == {"catalog"}
    with closing(sqlite3.connect(after.identity_path)) as db:
        # The offline builder's policy row byte for byte; one current local record and one recording per track, no
        # candidate, no collection.
        assert db.execute("SELECT value FROM metadata WHERE key='policy'").fetchone()[0] == json.dumps(
            POLICY, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        assert db.execute("SELECT count(*), count(DISTINCT recording_id) FROM entities WHERE service='local'").fetchone() == (3, 3)
        assert {row[0] for row in db.execute("SELECT status FROM entities")} == {"NO_CANDIDATE"}
        assert db.execute("SELECT count(*) FROM candidates").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM collections").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM canonical_recordings").fetchone()[0] == 3
        assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"


def test_a_second_activation_changes_nothing(tmp_path, monkeypatch, requested):
    root = tmp_path / "app-data"
    exchange.initialize_empty(root)
    with _launch(monkeypatch, root) as client:
        _tracks(2)
        assert client.post("/api/identity/activate").json()["activated"] is True
        identity = resolve_active_dataset(root).identity_path
        state, bundles = _sha(identity), sorted((root / "backups").glob("cratemind-*"))
        again = client.post("/api/identity/activate")
        assert again.status_code == 200 and again.json() == {"activated": False}
        assert _sha(identity) == state and sorted((root / "backups").glob("cratemind-*")) == bundles
        assert requested == ["links"]


def test_a_rejection_made_before_the_activation_stays_rejected(client, tmp_path, requested):
    """The web runner without a dataset root writes the sibling file. The catalog's SoundCloud decisions come along:
    a confirmed match is linked, a rejected candidate becomes a block, so the pair is never proposed again."""
    from app.services import canonical_library, identity_library, manual_identity
    from app.services.identity_sync import ensure_soundcloud, refresh_candidates

    with Session(dbmod.get_engine()) as session:
        rejected = Track(absolute_path="/made-up/music/a.mp3", artist="Same Artist", title="Same Title", duration=360.0)
        linked = Track(absolute_path="/made-up/music/b.mp3", artist="Other Artist", title="Other Title", duration=400.0)
        session.add_all([rejected, linked])
        session.commit()
        for remote_id, track in ((5, rejected), (6, linked)):
            session.add(SoundCloudTrack(soundcloud_track_id=remote_id, title=track.title, uploader_username=track.artist,
                                        duration_ms=int(track.duration * 1000), permalink_url=f"https://soundcloud.example/{remote_id}",
                                        raw_json="{}", fetched_at=NOW))
        session.commit()
        session.add(SoundCloudMatchCandidate(track_id=rejected.id, soundcloud_track_id=5, score=99, reasons_json="{}",
                                             status="rejected", evaluated_at=NOW, decided_at=NOW))
        session.add(TrackSoundCloudMatch(track_id=linked.id, soundcloud_track_id=6, confidence=99, method="manual_review",
                                         reasons_json="[]", matched_at=NOW, confirmed_at=NOW))
        session.commit()
        ids = rejected.id, linked.id

    response = client.post("/api/identity/activate")
    assert response.status_code == 200, response.text
    assert response.json()["rejections"] == 1 and response.json()["source_links"] == 1
    path = tmp_path / "identity.sqlite"
    assert identity_library.database_path() == path and path.is_file()

    left, other = f"local:{ids[0]}", f"local:{ids[1]}"
    with canonical_library.connect(path) as db:
        assert db.execute("SELECT reason FROM canonical_blocks WHERE left_id=? AND right_id=?",
                          (left, "soundcloud:tracks:5")).fetchone()[0] == "historical_rejection"
        # The confirmed match: one recording, one ledger row.
        assert db.execute("SELECT count(DISTINCT recording_id) FROM entities WHERE id IN (?,?)", (other, "soundcloud:tracks:6")).fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM identity_acceptances WHERE revoked_at IS NULL").fetchone()[0] == 1
        # The rejected record arrives later (a file import, say) with the very same title, artist and length: it is a
        # conflict, never a proposal, and a hand link is refused.
        with closing(sqlite3.connect(tmp_path / "test.sqlite")) as catalog:
            catalog.row_factory = sqlite3.Row
            remote = ensure_soundcloud(db, catalog.execute("SELECT * FROM soundcloud_tracks WHERE soundcloud_track_id=5").fetchone())
        refresh_candidates(db, [remote])
        candidate = db.execute("SELECT class,evidence_json FROM candidates WHERE (left_id=? AND right_id=?) OR (left_id=? AND right_id=?)",
                               (left, remote, remote, left)).fetchone()
        assert candidate is not None and candidate["class"] == "CONFLICT"
        assert "previously_rejected" in json.loads(candidate["evidence_json"])["conflicts"]
        preview = manual_identity.comparison(db, left, remote)
        assert any(block.endswith("historical_rejection") for block in preview["hard_blocks"])

    # The next scan's sync over the activated library keeps the rejection: the pair stays apart and blocked.
    from app.services.identity_sync import sync_catalog
    sync_catalog(tmp_path / "test.sqlite", path)
    with canonical_library.connect(path) as db:
        assert db.execute("SELECT reason FROM canonical_blocks WHERE left_id=? AND right_id=?",
                          (left, "soundcloud:tracks:5")).fetchone()[0] == "historical_rejection"
        assert db.execute("SELECT count(DISTINCT recording_id) FROM entities WHERE id IN (?,?)",
                          (left, "soundcloud:tracks:5")).fetchone()[0] == 2
        candidate = db.execute("SELECT class FROM candidates WHERE (left_id=? AND right_id=?) OR (left_id=? AND right_id=?)",
                               (left, "soundcloud:tracks:5", "soundcloud:tracks:5", left)).fetchone()
        assert candidate is not None and candidate["class"] == "CONFLICT"


def test_the_build_writes_what_the_scans_sync_writes(client, tmp_path):
    """The local records are the scan's (`sync_local_rows`), not the offline builder's: an artist profile's aliases,
    which `build_identity.identity_items` adds to every local item, do not enter them."""
    from app.models import ArtistProfile
    from app.services import canonical_library
    from app.services.identity_matching import normalized_item
    from app.services.identity_schema import SCHEMA
    from app.services.identity_sync import sync_local_rows
    from app.services.schema_contract import initialize_known_identity_schema

    with Session(dbmod.get_engine()) as session:
        session.add(Track(absolute_path="/made-up/music/smith.mp3", file_name="smith.mp3", artist="A. Smith",
                          artist_normalized="a smith", title="Made Up Title", duration=320.0))
        session.add(ArtistProfile(normalized_name="a smith", canonical_name="Alice Smith", aliases_json='["Ali Smith"]'))
        session.commit()
    catalog, activated, scanned = tmp_path / "test.sqlite", tmp_path / "activated.sqlite", tmp_path / "scanned.sqlite"
    identity_activation.build(activated, catalog)
    with closing(sqlite3.connect(scanned)) as db:
        db.executescript(SCHEMA)
        initialize_known_identity_schema(db)
        db.commit()
    with closing(sqlite3.connect(catalog)) as source, canonical_library.connect(scanned) as db:
        source.row_factory = sqlite3.Row
        db.execute("BEGIN IMMEDIATE")
        sync_local_rows(db, source.execute("SELECT * FROM tracks").fetchall(), full_snapshot=True)

    def local(path: Path) -> list[tuple]:
        with closing(sqlite3.connect(path)) as db:
            return db.execute("SELECT id,recording_id,title,artist,duration_ms,local_track_id,metadata_json,normalized_json "
                              "FROM entities WHERE service='local' ORDER BY id").fetchall()
    rows = local(activated)
    assert len(rows) == 1 and rows == local(scanned)
    assert json.loads(rows[0][6])["catalog_current"] is True
    variants = json.loads(rows[0][7])["artist_variants"]
    assert variants and all(variant["basis"] != "artist_profile_alias" for variant in variants)
    assert "artist_aliases" not in json.loads(rows[0][7])
    # The builder's item for the same track would score the alias as an artist.
    builder = normalized_item({"artist": "A. Smith", "artist_aliases": ["Alice Smith"]})["artist_variants"]
    assert {"text": "alice smith", "basis": "artist_profile_alias"} in builder


def test_the_activation_is_refused_while_work_is_running(tmp_path, monkeypatch, requested):
    from app.api import backups as words, identity as route
    from app.services import recorder
    from app.services.dataset_access import maintenance_coordinator

    root = tmp_path / "app-data"
    exchange.initialize_empty(root)
    with _launch(monkeypatch, root) as client:
        _tracks(1)
        bundles = sorted((root / "backups").glob("cratemind-*"))  # the launch backup

        def refused(expected: str) -> bool:
            response = client.post("/api/identity/activate")
            return (response.status_code == 409 and response.json()["detail"] == expected
                    and resolve_active_dataset(root).identity_path is None
                    and sorted((root / "backups").glob("cratemind-*")) == bundles)

        with monkeypatch.context() as patch:  # a scan, an analysis or any other job
            patch.setattr("app.api.scan._active_job", lambda _session: object())
            assert refused(words.BUSY_JOB)
        with monkeypatch.context() as patch:
            patch.setattr(names_store, "run_state", lambda: {"state": "running", "cause": "launch", "job_id": 4})
            assert refused(words.BUSY_NAMES)
        with monkeypatch.context() as patch:
            patch.setattr(recorder, "_session", object())
            assert recorder.active() and refused(words.BUSY_RECORDING)
        held, done = threading.Event(), threading.Event()

        def hold():  # another maintenance holds the library, on a thread of its own as the exchange's would
            with maintenance_coordinator.enter_maintenance(timeout_s=1):
                held.set()
                done.wait(10)
        holder = threading.Thread(target=hold)
        holder.start()
        try:
            assert held.wait(5) and refused(route.ACTIVATION_BUSY)
        finally:
            done.set()
            holder.join()
        assert requested == []
        assert client.post("/api/identity/activate").json()["activated"] is True


def _fail_before_the_pointer(patch):
    def stop(*_args):
        raise OSError("stopped before active.json moved")
    patch.setattr(identity_activation, "_point_to", stop)


def _fail_while_building(patch):
    from app.services import identity_library

    def stop(_db):
        raise sqlite3.OperationalError("stopped in the middle of the build")
    patch.setattr(identity_library, "summary", stop)


@pytest.mark.parametrize("interrupt", [_fail_before_the_pointer, _fail_while_building])
def test_an_interrupted_activation_leaves_no_identity_library_and_can_be_repeated(tmp_path, monkeypatch, requested, interrupt):
    root = tmp_path / "app-data"
    exchange.initialize_empty(root)
    with _launch(monkeypatch, root) as client:
        _tracks(2)
        generation = resolve_active_dataset(root).generation_dir
        with monkeypatch.context() as patch:
            interrupt(patch)
            failed = client.post("/api/identity/activate")
        assert failed.status_code == 500 and failed.json()["detail"] == identity_activation.FAILED
        assert _identity(client) is False and resolve_active_dataset(root).identity_path is None
        assert json.loads((root / "active.json").read_text())["identity"] is None
        assert client.get("/api/identity/collection-browser").status_code == 503
        assert not (generation / identity_activation.STAGING).exists() and requested == []

        # What a crash in the middle would leave: a half-written staging file and a stray sidecar beside the target.
        (generation / identity_activation.STAGING).write_bytes(b"half a database")
        (generation / "identity.sqlite-wal").write_bytes(b"not this library's log")
        again = client.post("/api/identity/activate")
        assert again.status_code == 200, again.text
        assert again.json()["activated"] is True and _identity(client) is True
        assert client.get("/api/identity/items").json()["total"] == 2
        assert not (generation / "identity.sqlite-wal").exists() and not (generation / identity_activation.STAGING).exists()
        assert requested == ["links"]
