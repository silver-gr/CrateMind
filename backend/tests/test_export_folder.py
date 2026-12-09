"""Choosing the export folder (Settings › «Σύστημα» › «Διαδρομές»): where exports and set recordings land.

Every folder here is made under tmp_path (`initialize_empty` for the dataset, plain folders for the music and the
export folders, an empty file as a "track"); no audio file, real library or djay file is opened.
"""
from __future__ import annotations

import json
import os
import re
import threading
from contextlib import contextmanager
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.config as cfg
import app.db as dbmod
from app.desktop_runtime.config import patch_config, read_config
from app.library_exchange import operations as exchange
from app.services import export_folder, library_paths, recorder

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture(autouse=True)
def _clean():
    yield
    if recorder._session is not None:
        recorder._finish(recorder._session)
        recorder._session = None
    cfg.get_settings.cache_clear()
    library_paths._read_mappings.cache_clear()


def _listing(folder: Path) -> dict[str, tuple[int, int]]:
    """Every file under `folder` (hidden ones too) with its size and modification time."""
    return {str(path.relative_to(folder)): (path.stat().st_size, path.stat().st_mtime_ns)
            for path in folder.rglob("*") if path.is_file()}


# ---- the check, on plain folders ------------------------------------------------------------------------------

def test_the_check_refuses_music_app_data_missing_and_unwritable_folders(tmp_path):
    music = tmp_path / "Music"
    (music / "Psy").mkdir(parents=True)
    app_data = tmp_path / "app-data"
    (app_data / "backups").mkdir(parents=True)
    (tmp_path / "a-file").write_text("x")
    (tmp_path / "into-music").symlink_to(music / "Psy")
    good = tmp_path / "Exports"
    good.mkdir()
    (good / "mine.txt").write_text("δικό μου")

    def check(folder):
        return export_folder.check(folder, music=[music], app_data=app_data)

    assert check(tmp_path / "nowhere") == export_folder.NOT_FOUND
    assert check(tmp_path / "a-file") == export_folder.NOT_FOUND
    assert check(Path("relative/folder")) == export_folder.NOT_FOUND
    assert check(music) == export_folder.IS_MUSIC
    assert check(music / "Psy") == export_folder.IN_MUSIC.format(music=music)
    assert check(tmp_path / "into-music") == export_folder.IN_MUSIC.format(music=music)  # through a link too
    assert check(tmp_path) == export_folder.HOLDS_MUSIC.format(music=music)
    assert check(app_data) == export_folder.IN_APP_DATA
    assert check(app_data / "backups") == export_folder.IN_APP_DATA
    before = _listing(good)
    assert check(good) is None
    assert _listing(good) == before and sorted(os.listdir(good)) == ["mine.txt"]  # the write check leaves nothing


def test_an_unwritable_folder_is_refused(tmp_path):
    if os.name != "posix" or os.geteuid() == 0:
        pytest.skip("UNKNOWN: folder permissions cannot be taken away here (not POSIX, or running as root)")
    locked = tmp_path / "locked"
    locked.mkdir()
    locked.chmod(0o500)
    try:
        assert export_folder.check(locked, music=[], app_data=None) == export_folder.NOT_WRITABLE
    finally:
        locked.chmod(0o700)


def test_reasons_are_greek():
    for name in ("NOT_FOUND", "IS_MUSIC", "IN_MUSIC", "HOLDS_MUSIC", "IN_APP_DATA", "NOT_WRITABLE", "AWAY",
                 "DESKTOP_ONLY"):
        assert re.search(r"[Ͱ-Ͽ]", getattr(export_folder, name)), name


# ---- through the real desktop start-up ------------------------------------------------------------------------

class Shell:
    """The native shell: the folder dialog answers `picked` (None: cancelled); every request is kept."""

    def __init__(self):
        self.picked: Path | None = None
        self.calls: list[tuple[str, dict]] = []

    def request(self, action, arguments, timeout_s=120):
        self.calls.append((action, arguments))
        if action == "pick_export_dir":
            return {"canceled": self.picked is None, "value": None if self.picked is None else str(self.picked)}
        return {"canceled": False, "value": None}

    def notify(self, action, arguments):
        self.calls.append((action, arguments))


def _dataset(tmp_path) -> tuple[Path, Path, Path]:
    """A dataset with two music folders on this device, one switched off."""
    root = tmp_path / "app-data"
    exchange.initialize_empty(root)
    music, resting = tmp_path / "Music", tmp_path / "Old music"
    (music / "Psy").mkdir(parents=True)
    resting.mkdir()
    patch_config(root, {"library_roots": [
        {"root_key": "on", "logical_prefix": str(music), "logical_flavor": "posix", "local_prefix": str(music),
         "enabled": True},
        {"root_key": "off", "logical_prefix": str(resting), "logical_flavor": "posix", "local_prefix": str(resting),
         "enabled": False},
    ]})
    return root, music, resting


@contextmanager
def _launch(monkeypatch, root: Path, profile: str = "desktop-core"):
    """TestClient(create_app()) on a dataset root, as the desktop shell starts it, with a stand-in shell."""
    from app.app_factory import create_app
    from app.desktop_runtime.native_actions import router

    for name in ("CRATEMIND_DB_PATH", "CRATEMIND_BACKUP_DIR", "CRATEMIND_OUTPUT_DIR", "CRATEMIND_IDENTITY_DB_PATH",
                 "CRATEMIND_LIBRARY_ROOTS"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("CRATEMIND_DATASET_ROOT", str(root))
    monkeypatch.setenv("CRATEMIND_PATH_MAPPINGS_FILE", str(root / "desktop-config.json"))
    monkeypatch.setenv("CRATEMIND_RUNTIME_PROFILE", profile)
    cfg.get_settings.cache_clear()
    library_paths._read_mappings.cache_clear()
    app = create_app()
    app.include_router(router)
    shell = Shell()
    app.state.parent_protocol = shell
    monkeypatch.setattr(dbmod, "_engine", None)
    monkeypatch.setattr(dbmod, "_settings", cfg.get_settings())
    try:
        with TestClient(app) as client:
            yield client, shell
    finally:
        dbmod.get_engine().dispose()
        monkeypatch.setattr(dbmod, "_engine", None)
        cfg.get_settings.cache_clear()
        library_paths._read_mappings.cache_clear()
        from app.services.library_stamp import close_watchers
        close_watchers()


def _json_export(client) -> Path:
    response = client.post("/api/export/json-backup", json={"overwrite": True})
    assert response.status_code == 200, response.text
    return Path(response.json()["path"])


def _reveal(client, value):
    return client.post("/api/desktop/native-actions", json={"action": "reveal_path", "arguments": {"export": value}})


def test_routes_show_choose_and_reset_the_folder(tmp_path, monkeypatch):
    root, music, resting = _dataset(tmp_path)
    chosen = tmp_path / "Set exports"
    chosen.mkdir()
    (chosen / "mine.txt").write_text("δεν το αγγίζει")
    with _launch(monkeypatch, root) as (client, shell):
        default = Path(client.get("/api/export-folder").json()["default_path"])
        assert default == (root / "datasets").resolve() / default.parent.name / "exports"
        assert client.get("/api/export-folder").json() == {
            "path": str(default), "default_path": str(default), "chosen": False, "available": True}
        first = _json_export(client)
        assert first.parent == default
        kept = _listing(default)

        # A cancelled dialog changes nothing.
        cancelled = client.post("/api/export-folder")
        assert cancelled.status_code == 200 and cancelled.json()["canceled"] is True
        assert cancelled.json()["chosen"] is False

        shell.picked = chosen
        picked = client.post("/api/export-folder")
        assert picked.status_code == 200, picked.text
        assert picked.json() == {"canceled": False, "path": str(chosen.resolve()), "default_path": str(default),
                                 "chosen": True, "available": True}
        # Read on every call: no restart is asked for, and the next export lands in the new folder.
        assert [action for action, _ in shell.calls] == ["pick_export_dir", "pick_export_dir"]
        assert client.get("/api/settings").json()["output_dir"] == str(chosen.resolve())
        second = _json_export(client)
        assert second.parent == chosen.resolve()
        assert (chosen / "mine.txt").read_text() == "δεν το αγγίζει"
        assert _listing(default) == kept  # the earlier export stays where it was written

        # «Άνοιγμα φακέλου» and «Εμφάνιση στον φάκελο» follow it.
        assert _reveal(client, True).status_code == 200
        assert _reveal(client, second.name).status_code == 200
        assert shell.calls[-2:] == [("reveal_path", {"path": str(chosen.resolve())}),
                                    ("reveal_path", {"path": str(second)})]

        # A set recording goes there too and keeps it: no change while one runs, and no dialog for it.
        monkeypatch.setattr(recorder, "_free_bytes", lambda _folder: 10 * 1024**3)
        started = client.post("/api/recordings/start", json={"sample_rate": 48000})
        assert started.status_code == 200, started.text
        assert Path(started.json()["path"]).parent == chosen.resolve()
        asked = len(shell.calls)
        for response in (client.post("/api/export-folder"), client.delete("/api/export-folder")):
            assert response.status_code == 409 and response.json()["detail"].startswith("Γίνεται εγγραφή")
        assert len(shell.calls) == asked
        stopped = client.post(f"/api/recordings/{started.json()['id']}/stop")
        assert stopped.status_code == 200 and Path(stopped.json()["path"]).parent == chosen.resolve()
        recording = stopped.json()["file"]
        reveal = client.post("/api/desktop/native-actions",
                             json={"action": "reveal_path", "arguments": {"recording": recording}})
        assert reveal.status_code == 200

        # Folders that may not take exports, with the reason in Greek; the choice stays as it was.
        for folder, reason in ((music, export_folder.IS_MUSIC),
                               (music / "Psy", export_folder.IN_MUSIC.format(music=music)),
                               (resting, export_folder.IS_MUSIC),  # a switched-off music folder too
                               (tmp_path, export_folder.HOLDS_MUSIC.format(music=music)),
                               (root / "backups", export_folder.IN_APP_DATA),
                               (tmp_path / "gone", export_folder.NOT_FOUND)):
            shell.picked = folder
            refused = client.post("/api/export-folder")
            assert refused.status_code == 422 and refused.json()["detail"] == reason, folder
        assert client.get("/api/export-folder").json()["path"] == str(chosen.resolve())

        # The app's own folder picked in the dialog is the same as going back to it.
        shell.picked = default
        assert client.post("/api/export-folder").json()["chosen"] is False
        shell.picked = chosen
        assert client.post("/api/export-folder").json()["chosen"] is True

        # Back to the app's own folder: nothing moves, the chosen folder keeps its files.
        before = _listing(chosen)
        back = client.delete("/api/export-folder")
        assert back.status_code == 200 and back.json()["chosen"] is False and back.json()["path"] == str(default)
        assert _listing(chosen) == before
        assert _json_export(client).parent == default
        assert client.get("/api/settings").json()["output_dir"] == str(default)

    # The choice is one key of desktop-config.json; the music folders beside it are as they were.
    config = read_config(root)
    assert export_folder.CONFIG_KEY not in config
    assert [item["root_key"] for item in config["library_roots"]] == ["on", "off"]


def test_a_chosen_folder_that_is_away_is_never_made_again(tmp_path, monkeypatch):
    root, _music, _resting = _dataset(tmp_path)
    drive = tmp_path / "Drive" / "Exports"
    drive.mkdir(parents=True)
    with _launch(monkeypatch, root) as (client, shell):
        shell.picked = drive
        assert client.post("/api/export-folder").status_code == 200
        drive.rename(tmp_path / "Drive" / "elsewhere")  # the drive was unplugged
        assert client.get("/api/export-folder").json()["available"] is False
        away = export_folder.AWAY.format(folder=drive.resolve())
        for response in (client.post("/api/export/json-backup", json={"overwrite": True}), _reveal(client, True),
                         client.post("/api/recordings/start", json={"sample_rate": 48000})):
            assert response.status_code == 409 and response.json()["detail"] == away
        assert not drive.exists()  # no folder was made where the drive was
        assert recorder._session is None


def test_a_music_folder_added_inside_the_chosen_folder_stops_exports_there(tmp_path, monkeypatch):
    root, music, _resting = _dataset(tmp_path)
    outside = tmp_path / "Exports"
    outside.mkdir()
    with _launch(monkeypatch, root) as (client, shell):
        shell.picked = outside
        assert client.post("/api/export-folder").status_code == 200
    (outside / "New music").mkdir()
    config = read_config(root)
    patch_config(root, {"library_roots": config["library_roots"] + [
        {"root_key": "new", "logical_prefix": str(outside / "New music"), "logical_flavor": "posix",
         "local_prefix": str(outside / "New music"), "enabled": True}]})
    with _launch(monkeypatch, root) as (client, _shell):
        refused = client.post("/api/export/json-backup", json={"overwrite": True})
        assert refused.status_code == 422
        assert refused.json()["detail"] == export_folder.HOLDS_MUSIC.format(music=outside / "New music")
        assert sorted(os.listdir(outside)) == ["New music"]


def test_every_writer_of_the_desktop_config_reads_and_writes_it_under_one_lock(tmp_path, monkeypatch):
    """A choice made while the music folders change never drops their change, nor they the choice: the export folder
    and patch_config both read and write desktop-config.json under desktop_runtime.config._write_lock."""
    import app.desktop_runtime.config as desktop_config

    root, _music, _resting = _dataset(tmp_path)
    chosen = tmp_path / "Exports"
    chosen.mkdir()
    real = desktop_config.read_config
    with _launch(monkeypatch, root) as (_client, _shell):
        settings = cfg.get_settings()

        # The choice waits while another writer holds the lock, and writes once it is free.
        answer: dict = {}
        choosing = threading.Thread(target=lambda: answer.update(export_folder.choose(chosen, settings)))
        with desktop_config._write_lock:
            choosing.start()
            choosing.join(0.3)
            assert choosing.is_alive()
            assert export_folder.CONFIG_KEY not in json.loads((root / "desktop-config.json").read_text())
        choosing.join(10)
        assert not choosing.is_alive() and answer["chosen"] is True

        # Each writer reads the file it rewrites under the lock (a read before it could write back a stale copy).
        held: list[bool] = []

        def spy(where):
            held.append(desktop_config._write_lock.locked())
            return real(where)

        monkeypatch.setattr(desktop_config, "read_config", spy)
        patch_config(root, {"library_roots": real(root)["library_roots"]})
        assert held == [True]
        assert real(root)[export_folder.CONFIG_KEY] == str(chosen.resolve())  # the folders' change kept the choice
        held.clear()
        export_folder.reset(settings)
        assert held == [True]
        assert export_folder.CONFIG_KEY not in real(root)
        assert [item["root_key"] for item in real(root)["library_roots"]] == ["on", "off"]


def test_the_web_runner_keeps_its_own_folder(tmp_path, monkeypatch):
    root, _music, _resting = _dataset(tmp_path)
    elsewhere = tmp_path / "Exports"
    elsewhere.mkdir()
    config = read_config(root)
    (root / "desktop-config.json").write_text(json.dumps({**config, export_folder.CONFIG_KEY: str(elsewhere)}))
    with _launch(monkeypatch, root, profile="web") as (client, shell):
        for response in (client.get("/api/export-folder"), client.post("/api/export-folder"),
                         client.delete("/api/export-folder")):
            assert response.status_code == 501 and response.json()["detail"] == export_folder.DESKTOP_ONLY
        assert shell.calls == []
        output = Path(client.get("/api/settings").json()["output_dir"])
        assert output.name == "exports" and output.is_relative_to(root.resolve() / "datasets")
        assert _json_export(client).parent == output
    assert os.listdir(elsewhere) == []
    assert json.loads((root / "desktop-config.json").read_text())[export_folder.CONFIG_KEY] == str(elsewhere)


def test_a_stored_value_that_is_not_a_folder_path_counts_as_no_choice(tmp_path, monkeypatch):
    root, _music, _resting = _dataset(tmp_path)
    config = read_config(root)
    with _launch(monkeypatch, root) as (client, _shell):
        default = client.get("/api/export-folder").json()["default_path"]
        for value in ("", "relative/exports", 7, None, ["/tmp"]):
            (root / "desktop-config.json").write_text(json.dumps({**config, export_folder.CONFIG_KEY: value}))
            assert client.get("/api/export-folder").json() == {
                "path": default, "default_path": default, "chosen": False, "available": True}, value


def test_every_export_path_reads_the_folder_through_the_one_module():
    """No exporter, recording or reveal may go back to the default folder on its own."""
    sources = {path: (ROOT / "backend/app" / path).read_text(encoding="utf-8") for path in (
        "api/export.py", "api/recordings.py", "api/artists.py", "desktop_runtime/native_actions.py", "app_factory.py",
        "api/now_playing.py", "services/now_playing.py")}
    for path, text in sources.items():
        assert "output_path" not in text, path
    assert "export_folder.for_writing" in sources["api/export.py"]
    assert "from .export import _dest" in sources["api/recordings.py"]
    assert "export_folder.for_writing" in sources["services/now_playing.py"]
