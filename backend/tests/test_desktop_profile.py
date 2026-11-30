"""Desktop uses the same handlers while deferring only agreed workflows."""
import os
import subprocess
import sys

import pytest
from fastapi.testclient import TestClient

from app.runtime_profile import DEFERRED_ROUTES, RuntimeProfile


def test_desktop_import_has_no_dsp_or_provider_clients(tmp_path):
    script = '''
import sys
from app.config import get_settings, Settings
get_settings.cache_clear()
import app.config
app.config.get_settings = lambda: Settings(_env_file=None)
from app.app_factory import create_app
app = create_app("desktop-core")
for name in ("scipy", "librosa", "essentia", "app.services.audio_analysis", "app.api.analysis", "app.api.soundcloud"):
    assert name not in sys.modules, name
'''
    env = {k: v for k, v in os.environ.items() if not k.startswith("CRATEMIND_")}
    env.update(CRATEMIND_DB_PATH=str(tmp_path / "catalog.sqlite"),
               CRATEMIND_BACKUP_DIR=str(tmp_path / "backups"),
               CRATEMIND_OUTPUT_DIR=str(tmp_path / "out"), CRATEMIND_RUNTIME_PROFILE="desktop-core")
    result = subprocess.run([sys.executable, "-c", script], env=env, capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    assert not (tmp_path / "catalog.sqlite").exists()


@pytest.mark.parametrize("method,path", DEFERRED_ROUTES)
def test_agreed_deferred_routes_are_structured_without_work(db, method, path):
    from app.app_factory import create_app
    path = path.replace("{track_id}", "1").replace("{soundcloud_track_id}", "2")
    with TestClient(create_app(RuntimeProfile.DESKTOP_CORE)) as client:
        response = client.request(method, path, json={})
        assert response.status_code == 501
        assert isinstance(response.json()["detail"], str)
        assert response.json()["code"] == "web_workflow_required"


GUARD_ROUTES = ["confirm-identity", "reject-identity", "undo-identity", "canonical/revoke-identity"]


@pytest.mark.parametrize("route", GUARD_ROUTES)
def test_provider_pair_guard_resolves_real_services(db, tmp_path, monkeypatch, route):
    import sqlite3
    from app.app_factory import create_app
    authority = tmp_path / "guard-identity.sqlite"
    with sqlite3.connect(authority) as conn:
        conn.execute("CREATE TABLE entities(id TEXT PRIMARY KEY,service TEXT)")
        # Misleading prefixes deliberately prove we use actual service rows.
        conn.executemany("INSERT INTO entities VALUES (?,?)", [
            ("local:1", "spotify"), ("local:2", "local"), ("local:3", "soundcloud")])
    monkeypatch.setenv("CRATEMIND_IDENTITY_DB_PATH", str(authority))

    def refused(left, right):
        response = client.post("/api/identity/" + route, json={"left_id": left, "right_id": right, "token": "x"})
        return response.status_code == 501 and response.json()["code"] == "web_workflow_required"

    # The stub library has no other table, so a request that passes the guard fails in the service (never a 501).
    with TestClient(create_app(RuntimeProfile.DESKTOP_CORE), raise_server_exceptions=False) as client:
        # Two remote records behind local-looking ids, and an id the library does not hold.
        assert refused("local:1", "local:3")
        assert refused("local:2", "local:404") and refused("local:404", "local:405")
        if route == "canonical/revoke-identity":
            # Revoke takes two local files only: one local side is not enough.
            assert refused("local:1", "local:2")
        else:
            # One id twice is not a pair; a local file with a stored remote record passes the guard.
            assert refused("local:2", "local:2")
            assert not refused("local:1", "local:2")


def test_local_side_rule_matches_the_shared_cases():
    import json
    from pathlib import Path
    from app.api.identity import local_side_allowed
    cases = json.loads((Path(__file__).parent / "fixtures/identity_local_side.json").read_text())["cases"]
    assert len(cases) >= 10
    for case in cases:
        assert local_side_allowed(case["services"]) is case["allowed"], case
    assert local_side_allowed(iter(["soundcloud", "local"])) is True


def test_desktop_links_a_local_file_with_a_stored_remote_record(db, tmp_path, monkeypatch):
    import socket
    import sqlite3
    from sqlmodel import select
    from app.app_factory import create_app
    from app.models import Track, TrackSoundCloudMatch
    from tests.test_auto_link import A, add, make_db, sc

    source = make_db()
    add(source, "local:1", absolute_path="/library/1.mp3"); add(source, sc(1)); add(source, A); add(source, sc(2))
    source.commit()
    path = tmp_path / "identity.sqlite"
    with sqlite3.connect(path) as destination:
        source.backup(destination)
    monkeypatch.setenv("CRATEMIND_IDENTITY_DB_PATH", str(path))
    db.add(Track(id=1, title="Moon Garden", artist="Alpha Beta", duration=300, absolute_path="/library/1.mp3", file_name="1.mp3"))
    db.commit()
    dialled = []

    def no_network(self, address, *args):
        dialled.append(address)
        raise OSError("the desktop profile reaches no provider")
    monkeypatch.setattr(socket.socket, "connect", no_network)
    monkeypatch.setattr(socket.socket, "connect_ex", no_network)

    def groups():
        with sqlite3.connect(path) as conn:
            return dict(conn.execute("SELECT id,recording_id FROM entities"))

    def mirror():
        db.expire_all()
        return [(m.track_id, m.soundcloud_track_id, m.method) for m in db.exec(select(TrackSoundCloudMatch)).all()]

    with TestClient(create_app(RuntimeProfile.DESKTOP_CORE)) as client:
        def compare(left, right):
            response = client.get("/api/identity/compare-identity", params={"left_id": left, "right_id": right})
            assert response.status_code == 200
            return response.json()

        def decide(route, left, right, **extra):
            return client.post("/api/identity/" + route, json={"left_id": left, "right_id": right, **extra})

        def web_only(response):
            return response.status_code == 501 and response.json()["code"] == "web_workflow_required"

        # Link the file with its SoundCloud record: the groups join and the catalog mirror row follows.
        preview = compare("local:1", sc(1))
        linked = decide("confirm-identity", "local:1", sc(1), token=preview["token"], metadata_from="local:1")
        assert linked.status_code == 200 and linked.json() == {"recording_id": "local:1", "already_accepted": False}
        assert groups()[sc(1)] == groups()["local:1"] == "local:1"
        assert mirror() == [(1, 1, "manual_review")]
        # Revoke is for two local files, even for a pair that is now linked.
        assert web_only(decide("canonical/revoke-identity", "local:1", sc(1)))
        assert groups()[sc(1)] == "local:1"

        # Undo: the records part and the mirror row goes.
        undone = decide("undo-identity", "local:1", sc(1))
        assert undone.status_code == 200 and undone.json()["still_connected"] is False
        assert groups()[sc(1)] == sc(1) and groups()["local:1"] == "local:1"
        assert mirror() == []

        # Reject: no catalog write, and the pair can no longer be linked.
        preview = compare("local:1", sc(1))
        assert decide("reject-identity", "local:1", sc(1), token=preview["token"]).status_code == 200
        preview = compare("local:1", sc(1))
        assert any(block["conflict"] == "human_rejection" for block in preview["hard_block_details"])
        again = decide("confirm-identity", "local:1", sc(1), token=preview["token"], metadata_from="local:1")
        assert again.status_code == 400 and groups()[sc(1)] == sc(1) and mirror() == []

        # A Spotify record has no catalog mirror: only the identity library changes.
        preview = compare("local:1", A)
        assert decide("confirm-identity", "local:1", A, token=preview["token"], metadata_from="local:1").status_code == 200
        assert groups()[A] == "local:1" and mirror() == []

        # Two remote records stay with the web app, for every decision.
        before = groups()
        token = compare(sc(2), A)["token"]
        assert web_only(decide("confirm-identity", sc(2), A, token=token, metadata_from=sc(2)))
        assert web_only(decide("reject-identity", sc(2), A, token=token))
        assert web_only(decide("undo-identity", sc(2), A))
        assert groups() == before
    assert dialled == []


def test_core_capabilities_keep_stored_results_and_optional_enrichment(db):
    from app.app_factory import create_app
    with TestClient(create_app(RuntimeProfile.DESKTOP_CORE)) as client:
        caps = client.get("/api/capabilities").json()
        assert caps["analysis"] is True and caps["provider_workflows"] is False
        assert caps["native_dialogs"] is True and caps["artist_enrichment"] is True
        assert client.get("/api/tracks/key-stats").status_code == 200
