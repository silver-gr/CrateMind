"""Real subprocess HTTP/stdio lifecycle and complete handoff on generated data."""
import http.client
import json
import os
import queue
import subprocess
import sys
import threading
import time
import uuid
from contextlib import contextmanager
from pathlib import Path

import pytest

from app.library_exchange import operations as exchange
from app.services.active_dataset import resolve_active_dataset

BACKEND = Path(__file__).resolve().parents[1]


class DesktopProcess:
    def __init__(self, root, resources):
        self.root = root
        self.init = {"protocol_version": 1, "launch_id": uuid.uuid4().hex,
            "session_secret": uuid.uuid4().hex + uuid.uuid4().hex,
            "paths": {"app_data": str(root), "resources": str(resources)},
            "tools": {name: sys.executable for name in ("ffmpeg", "ffprobe", "fpcalc")},
            "runtime_profile": "desktop-core"}
        self.events, self.errors = queue.Queue(), []
        env = {k: v for k, v in os.environ.items() if not k.startswith("CRATEMIND_")}
        self.process = subprocess.Popen([sys.executable, "-m", "app.desktop_runtime.bootstrap"],
            cwd=BACKEND, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        def stdout():
            for line in self.process.stdout:
                self.events.put(json.loads(line))
        def stderr():
            for line in self.process.stderr:
                self.errors.append(line)
        threading.Thread(target=stdout, daemon=True).start()
        threading.Thread(target=stderr, daemon=True).start()
        self.send(self.init)
        try:
            record = self.events.get(timeout=15)
            assert record["type"] == "BOUND", record
            self.port = record["port"]
            deadline = time.monotonic() + 15
            while time.monotonic() < deadline:
                try:
                    if self.request("GET", "/api/desktop/health", native=True)[0] == 200:
                        break
                except OSError:
                    pass
                time.sleep(.05)
            else:
                raise AssertionError("Health timeout: " + "".join(self.errors))
        except BaseException:
            self.stop()
            raise

    def send(self, value):
        self.process.stdin.write(json.dumps(value) + "\n")
        self.process.stdin.flush()

    def request(self, method, path, body=None, *, native=False, upload=None, authenticated=True):
        headers = {}
        if authenticated:
            headers = {"Cookie": f"cratemind_{self.init['launch_id']}={self.init['session_secret']}",
                       "Origin": f"http://127.0.0.1:{self.port}"}
        if native:
            headers = {"X-CrateMind-Desktop-Secret": self.init["session_secret"]}
        if body is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(body).encode()
        if upload is not None:
            boundary = uuid.uuid4().hex
            headers["Content-Type"] = "multipart/form-data; boundary=" + boundary
            body = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="state.cmexchange"\r\n'
                    'Content-Type: application/octet-stream\r\n\r\n').encode() + upload.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=15)
        try:
            connection.request(method, path, body, headers)
            response = connection.getresponse()
            value = response.read()
            if response.getheader("content-type", "").startswith("application/json"):
                value = json.loads(value)
            return response.status, value
        finally:
            connection.close()

    def stop(self):
        if self.process.poll() is None:
            if not self.process.stdin.closed:
                self.process.stdin.close()
            try:
                self.process.wait(timeout=8)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()
        for stream in (self.process.stdout, self.process.stderr):
            stream.close()


@contextmanager
def desktop(root, resources):
    process = DesktopProcess(root, resources)
    try:
        yield process
    finally:
        process.stop()


def test_real_desktop_handoff_helper_and_restart_preserve_all_state(tmp_path):
    import sqlite3
    resources = tmp_path / "resources"
    (resources / "frontend").mkdir(parents=True)
    (resources / "frontend/index.html").write_text('<html lang="el"><body>Δοκιμή</body></html>', encoding="utf-8")
    a, b = tmp_path / "web", tmp_path / "desktop"
    original = exchange.initialize_empty(a)
    with sqlite3.connect(original.catalog_path) as db:
        db.execute("INSERT INTO tags(name) VALUES('web tag')")
    baseline = exchange.export_exchange(a, tmp_path / "S0.cmexchange")
    exchange.apply_import(exchange.prepare_import(baseline.path, b), b)
    with desktop(b, resources) as process:
        assert process.request("GET", "/api/capabilities", authenticated=False)[0] == 403
        status, caps = process.request("GET", "/api/capabilities")
        assert status == 200 and caps["analysis"] is True
        assert process.request("GET", "/api/unknown")[0] == 404
        assert process.request("PATCH", "/api/desktop/preferences", {"cratemind-theme": "light"})[0] == 200
        assert process.request("POST", "/api/tags", {"name": "desktop tag"})[0] == 200
        status, exported = process.request("POST", "/api/exchange/export", {})
        assert status == 200, exported
        sent = Path(exported["path"])
        exchange.apply_import(exchange.prepare_import(sent, a), a)
        with sqlite3.connect(resolve_active_dataset(a).catalog_path) as db:
            assert db.execute("SELECT count(*) FROM tags").fetchone()[0] == 2
            db.execute("INSERT INTO tags(name) VALUES('web return')")
        returned = exchange.export_exchange(a, tmp_path / "S2.cmexchange")
        status, preview = process.request("POST", "/api/exchange/inspect", upload=returned.path)
        assert status == 200 and preview["status"] == "ready", preview
        record = process.events.get(timeout=5)
        assert record["type"] == "EXCHANGE_PREPARED"
        status, body = process.request("POST", "/api/desktop/exchange/commit",
                                       {"preview_id": preview["preview_id"], "decision": "import"})
        assert status == 202, body
        assert process.events.get(timeout=5)["action"] == "apply_exchange"
        # Admission stays closed between the completed 202 and intentional exit.
        assert process.request("POST", "/api/tags", {"name": "must not write"})[0] == 409
        process.stop()
        assert process.process.returncode == 0, process.errors
        helper = subprocess.run([sys.executable, "-m", "app.desktop_runtime.bootstrap",
                                 "--desktop-helper", "apply-exchange", "--preview-id", preview["preview_id"],
                                 "--decision", "import"], input=json.dumps(process.init) + "\n",
                                cwd=BACKEND, capture_output=True, text=True, timeout=15)
        assert helper.returncode == 0, helper.stderr
        assert json.loads(helper.stdout)["ok"]
    with desktop(b, resources) as restarted:
        assert restarted.request("GET", "/api/desktop/preferences")[1]["cratemind-theme"] == "light"
        assert {row["name"] for row in restarted.request("GET", "/api/tags")[1]} == {"web tag", "desktop tag", "web return"}
    assert restarted.process.returncode == 0


def test_nothing_a_restart_would_cut_lets_the_folders_change_or_an_import_go_ahead(tmp_path, monkeypatch):
    """A changed music folder restarts the service and an applied import closes it: both are refused while a set
    records or a file is being written, and nothing is changed. The skipped subfolders need no restart."""
    from types import SimpleNamespace

    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app import app_factory
    from app.api import backups
    from app.desktop_runtime import exchange_control, server
    from app.services import recorder

    monkeypatch.setattr(app_factory, "create_app", lambda *_args, **_kwargs: FastAPI())
    monkeypatch.setattr(server, "DesktopAuth", lambda app, *_args, **_kwargs: app)
    changed, asked = [], []

    def patch_config(_root, patch):
        changed.append(patch)
        return {"version": 1, "revision": "r", "library_roots": []}

    monkeypatch.setattr(server, "patch_config", patch_config)
    monkeypatch.setattr(exchange_control, "load_import_preview", lambda *_args: asked.append("preview"))
    shell = SimpleNamespace(notify=lambda action, _arguments: asked.append(action), emit=lambda *_a, **_k: None)
    paths = SimpleNamespace(app_data=tmp_path, frontend=tmp_path)
    app = server.create_desktop_app({"launch_id": "x", "session_secret": "s" * 43}, paths, shell, None, 1)
    folders = {"library_roots": []}
    commit = {"preview_id": "p" * 32, "decision": "import"}
    with TestClient(app) as client:
        cases = ((recorder, "_session", object(), backups.BUSY_RECORDING),
                 (recorder, "_finishing", 1, backups.BUSY_RECORDING),
                 (backups.set_video, "rendering", lambda: True, backups.BUSY_VIDEO),
                 (backups.gig_copy, "running", lambda: True, backups.BUSY_GIG_COPY),
                 (backups.music_mirror, "_running", lambda: True, backups.BUSY_MUSIC_COPY),
                 (backups.milkdrop_presets, "running", lambda: True, backups.BUSY_MILKDROP))
        for module, name, value, reason in cases:
            with monkeypatch.context() as patch:
                patch.setattr(module, name, value)
                for response in (client.patch("/api/desktop/config", json=folders),
                                 client.post("/api/desktop/exchange/commit", json=commit)):
                    assert (response.status_code, response.json()["detail"]) == (409, reason), (name, response.text)
                assert client.patch("/api/desktop/config", json={"scan_skips": {}}).status_code == 200
        assert changed == [{"scan_skips": {}}] * len(cases) and asked == []
        assert client.patch("/api/desktop/config", json=folders).status_code == 200
        assert changed[-1] == folders and asked == ["restart_for_config"]


@pytest.fixture
def preferences_client(tmp_path, monkeypatch):
    from types import SimpleNamespace

    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app import app_factory
    from app.desktop_runtime import server

    monkeypatch.setattr(app_factory, "create_app", lambda *_args, **_kwargs: FastAPI())
    paths = SimpleNamespace(app_data=tmp_path, frontend=tmp_path)
    init = {"launch_id": "test", "session_secret": "s" * 43}
    app = server.create_desktop_app(init, paths, None, None, 1)
    with TestClient(app, base_url="http://127.0.0.1:1", cookies={"cratemind_test": init["session_secret"]},
                    headers={"Origin": "http://127.0.0.1:1"}) as client:
        yield client


def test_preference_limits_refuse_only_the_reported_key_without_writing(tmp_path, preferences_client):
    path = tmp_path / "preferences.json"
    client = preferences_client
    url = "/api/desktop/preferences"
    key = "cm:cue-pads:v1:15"
    # Fifteen full ASCII buckets and a small setting fit. One more bucket would exceed 512 KiB.
    original = {f"cm:cue-pads:v1:{i}": "0" * 32768 for i in range(15)}
    assert client.patch(url, json=original).status_code == 200
    before = path.read_bytes()
    for value in ("0" * 32769, "α" * 32768):
        response = client.patch(url, json={key: value, "cratemind-theme": "light"})
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "PREFERENCE_REFUSED"
        assert response.json()["detail"]["key"] == key
        assert path.read_bytes() == before
    assert client.patch(url, json={"cratemind-theme": "light"}).status_code == 200
    assert client.get(url).json() == {**original, "cratemind-theme": "light"}


@pytest.mark.parametrize("with_good_copy", [True, False])
def test_oversize_preferences_do_not_block_the_desktop_page(tmp_path, with_good_copy, preferences_client):
    from app.desktop_runtime import preferences

    (tmp_path / "index.html").write_text('<html lang="el"><body>Δοκιμή</body></html>', encoding="utf-8")
    copies = tmp_path / "backups/preferences"
    copies.mkdir(parents=True)
    oversized = json.dumps({f"cm:cue-pads:v1:{i}": "0" * 32768 for i in range(16)}).encode()
    (tmp_path / "preferences.json").write_bytes(oversized)
    good = {"cratemind-theme": "light"} if with_good_copy else {}
    if with_good_copy:
        (copies / "preferences-2001.json").write_text('{"cratemind-theme": "dark"}')
        (copies / "preferences-2002.json").write_text(json.dumps(good))
    (copies / "preferences-2003.json").write_bytes(oversized)
    (copies / "preferences-2004.json").write_text('{"cratemind-theme": null}')
    preferences.recover_oversize_preferences(tmp_path)
    client = preferences_client
    assert client.get("/api/desktop/preferences").json() == good
    response = client.get("/")
    theme = good.get("cratemind-theme", "dark")
    assert response.status_code == 200 and f'class="{theme}"' in response.text
    assert [p.read_bytes() for p in copies.glob("oversize-*.json")] == [oversized]
    assert client.patch("/api/desktop/preferences", json={"cm:test": "kept"}).status_code == 200


@pytest.mark.parametrize("failing_write", [1, 2])
def test_a_full_disk_during_the_recovery_loses_no_settings(tmp_path, monkeypatch, failing_write):
    from app.desktop_runtime import preferences

    path = tmp_path / "preferences.json"
    copies = tmp_path / "backups/preferences"
    copies.mkdir(parents=True)
    (copies / "preferences-2002.json").write_text('{"cratemind-theme": "light"}')
    oversized = json.dumps({f"cm:cue-pads:v1:{i}": "0" * 32768 for i in range(16)}).encode()
    path.write_bytes(oversized)
    write, writes = preferences.atomic_bytes, []

    def filling_up(target, data):
        writes.append(target)
        if len(writes) == failing_write:
            raise OSError(28, "No space left on device")
        write(target, data)

    monkeypatch.setattr(preferences, "atomic_bytes", filling_up)
    with pytest.raises(OSError):
        preferences.recover_oversize_preferences(tmp_path)
    assert path.read_bytes() == oversized
    monkeypatch.setattr(preferences, "atomic_bytes", write)
    preferences.recover_oversize_preferences(tmp_path)  # the next start, with room again
    assert preferences.read_preferences(tmp_path) == {"cratemind-theme": "light"}
    assert oversized in [p.read_bytes() for p in copies.glob("oversize-*.json")]
