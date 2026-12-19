import io
import json

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.desktop_runtime.native_actions import router
from app.desktop_runtime.protocol import load_desktop_init


class FakeProtocol:
    def __init__(self):
        self.calls = []

    def request(self, action, arguments):
        self.calls.append((action, arguments))
        return {"canceled": False, "value": None}


def client():
    app = FastAPI()
    app.include_router(router)
    app.state.parent_protocol = FakeProtocol()
    return TestClient(app), app.state.parent_protocol


PLUGIN = "/Library/Audio/Plug-Ins/VST3/Fixture.vst3"
SLOTS = {"deck_a": None, "deck_b": None, "master": PLUGIN}
START = {"sample_rate": 48000, "slots": SLOTS}


def with_slots(**slots):
    return {**START, "slots": {**SLOTS, **slots}}


def test_master_host_actions_reach_the_native_shell_unchanged():
    c, protocol = client()
    sent = [
        ("master_host_scan", {}),
        ("master_host_stop", {}),
        ("master_host_start", START),
        # the native scan matches the extension in any case
        ("master_host_start", with_slots(deck_a="/Library/Audio/Plug-Ins/VST3/Upper.VST3", master=None)),
        ("master_host_start", with_slots(deck_a=PLUGIN, deck_b=PLUGIN)),
        ("master_host_start", {**with_slots(deck_b=PLUGIN), "sample_rate": 384000}),
    ]
    for slot in ("deck_a", "deck_b", "master"):
        sent += [("master_host_editor", {"slot": slot}),
                 ("master_host_bypass", {"slot": slot, "bypassed": True}),
                 ("master_host_bypass", {"slot": slot, "bypassed": False})]
    for action, arguments in sent:
        response = c.post("/api/desktop/native-actions", json={"action": action, "arguments": arguments})
        assert response.status_code == 200, (action, arguments, response.text)
    assert protocol.calls == sent


@pytest.mark.parametrize("arguments", [
    {},
    {"slots": SLOTS},
    {"sample_rate": 48000},
    {"path": PLUGIN, "sample_rate": 48000},  # the single-plugin shape before the slots
    {**START, "path": PLUGIN},
    {**START, "command": "sh"},
    {**START, "sample_rate": True},
    {**START, "sample_rate": 48000.0},
    {**START, "sample_rate": "48000"},
    {**START, "sample_rate": 1000},
    {**START, "sample_rate": 384001},
    {**START, "slots": None},
    {**START, "slots": [None, None, PLUGIN]},
    {**START, "slots": PLUGIN},
    {**START, "slots": {"deck_a": None, "master": PLUGIN}},
    {**START, "slots": {**SLOTS, "deck_c": None}},
    {**START, "slots": {"A": PLUGIN, "deck_b": None, "master": None}},
    with_slots(master=None),
    with_slots(deck_a=7),
    with_slots(deck_a=True),
    with_slots(deck_a=""),
    with_slots(deck_a=[PLUGIN]),
    with_slots(deck_a="/Library/Audio/Plug-Ins/Components/Fixture.component"),
    with_slots(deck_b="/x/" + "a" * 4096 + ".vst3"),
    with_slots(master="/Library/Audio/Plug-Ins/VST3/Fixture.vst3/../../../../../bin/sh"),
])
def test_master_host_start_rejects_malformed_arguments(arguments):
    c, protocol = client()
    response = c.post("/api/desktop/native-actions", json={"action": "master_host_start", "arguments": arguments})
    assert response.status_code == 422
    assert protocol.calls == []


def test_master_host_start_accepts_a_path_at_the_length_limit():
    c, protocol = client()
    longest = "/x/" + "a" * (4096 - len("/x/.vst3")) + ".vst3"
    assert len(longest) == 4096
    arguments = with_slots(deck_a=longest)
    assert c.post("/api/desktop/native-actions", json={"action": "master_host_start", "arguments": arguments}).status_code == 200
    assert protocol.calls == [("master_host_start", arguments)]


@pytest.mark.parametrize("arguments", [
    {},
    {"slot": "A"},
    {"slot": "Deck A"},
    {"slot": "DECK_A"},
    {"slot": None},
    {"slot": 0},
    {"slot": ["deck_a"]},
    {"slot": "deck_a", "path": PLUGIN},
    {"path": "/"},
])
def test_master_host_editor_rejects_a_bad_or_missing_slot(arguments):
    c, protocol = client()
    response = c.post("/api/desktop/native-actions", json={"action": "master_host_editor", "arguments": arguments})
    assert response.status_code == 422
    assert protocol.calls == []


@pytest.mark.parametrize("arguments", [
    {},
    {"slot": "deck_a"},
    {"bypassed": True},
    {"slot": "A", "bypassed": True},
    {"slot": "deck_c", "bypassed": True},
    {"slot": {"deck_a": 1}, "bypassed": True},
    {"slot": "deck_a", "bypassed": 1},
    {"slot": "deck_a", "bypassed": 0},
    {"slot": "deck_a", "bypassed": "true"},
    {"slot": "deck_a", "bypassed": None},
    {"slot": "deck_a", "bypassed": True, "extra": 1},
])
def test_master_host_bypass_rejects_malformed_arguments(arguments):
    c, protocol = client()
    response = c.post("/api/desktop/native-actions", json={"action": "master_host_bypass", "arguments": arguments})
    assert response.status_code == 422
    assert protocol.calls == []


@pytest.mark.parametrize("action", ["master_host_scan", "master_host_stop"])
def test_master_host_argument_free_actions_reject_arguments(action):
    c, protocol = client()
    for arguments in ({"path": "/"}, {"slot": "master"}):
        response = c.post("/api/desktop/native-actions", json={"action": action, "arguments": arguments})
        assert response.status_code == 422
    assert protocol.calls == []


def test_reveal_recording_resolves_only_recording_files_in_the_export_folder(tmp_path, monkeypatch):
    import app.config as cfg

    out = tmp_path / "out"
    out.mkdir()
    (out / "CrateMind-recording-2026-11-17_23-40.wav").write_bytes(b"RIFF")
    (out / "CrateMind-recording-2026-11-17_23-40-2.m4a").write_bytes(b"ftyp")
    (out / "other.wav").write_bytes(b"RIFF")
    monkeypatch.setenv("CRATEMIND_OUTPUT_DIR", str(out))
    cfg.get_settings.cache_clear()
    c, protocol = client()
    ok = c.post("/api/desktop/native-actions", json={"action": "reveal_path",
                                                      "arguments": {"recording": "CrateMind-recording-2026-11-17_23-40.wav"}})
    assert ok.status_code == 200, ok.text
    assert protocol.calls == [("reveal_path", {"path": str((out / "CrateMind-recording-2026-11-17_23-40.wav").resolve())})]
    (out / "CrateMind-recording-2026-11-17_23-41.wav").symlink_to(out / "other.wav")
    for name, status in (("other.wav", 422), ("../CrateMind-recording-2026-11-17_23-40.wav", 422),
                         ("CrateMind-recording-2026-11-17_23-40.wav\x00", 422), ("CrateMind-recording-a:b.wav", 422),
                         ("CrateMind-recording-2026-11-17_23-41.wav", 404), ("CrateMind-recording-2026-11-17_23-42-2.wav", 404),
                         (7, 422)):
        response = c.post("/api/desktop/native-actions", json={"action": "reveal_path", "arguments": {"recording": name}})
        assert response.status_code == status, (name, response.text)
    assert len(protocol.calls) == 1
    aac = c.post("/api/desktop/native-actions", json={"action": "reveal_path",
                                                       "arguments": {"recording": "CrateMind-recording-2026-11-17_23-40-2.m4a"}})
    assert aac.status_code == 200 and len(protocol.calls) == 2
    cfg.get_settings.cache_clear()


def test_unknown_master_host_action_is_refused():
    c, protocol = client()
    assert c.post("/api/desktop/native-actions", json={"action": "master_host_stats"}).status_code == 422
    assert protocol.calls == []


def init_record(tmp_path, **extra):
    tools = {}
    for name in ("ffmpeg", "ffprobe", "fpcalc"):
        tools[name] = str(tmp_path / name)
        (tmp_path / name).write_bytes(b"fixture")
    record = {"protocol_version": 1, "runtime_profile": "desktop-core", "launch_id": "a" * 32,
              "session_secret": "s" * 64, "paths": {"app_data": str(tmp_path), "resources": str(tmp_path)},
              "tools": tools, **extra}
    return io.StringIO(json.dumps(record) + "\n")


def test_init_record_master_host_port_is_optional_and_an_int_in_range(tmp_path):
    assert "master_host_port" not in load_desktop_init(init_record(tmp_path))
    assert load_desktop_init(init_record(tmp_path, master_host_port=5123))["master_host_port"] == 5123
    for bad in (True, "5123", 0, 65536, 5123.0):
        with pytest.raises(ValueError):
            load_desktop_init(init_record(tmp_path, master_host_port=bad))


def test_logs_folder_is_chosen_by_the_backend_with_the_log_selected_once_it_exists(tmp_path):
    from types import SimpleNamespace
    c, protocol = client()
    c.app.state.desktop_paths = SimpleNamespace(app_data=tmp_path)
    (tmp_path / "logs").mkdir()
    assert c.post("/api/desktop/native-actions", json={"action": "reveal_path", "arguments": {"logs": True}}).status_code == 200
    (tmp_path / "logs" / "cratemind.log").write_text("x")
    assert c.post("/api/desktop/native-actions", json={"action": "reveal_path", "arguments": {"logs": True}}).status_code == 200
    assert protocol.calls == [("reveal_path", {"path": str(tmp_path / "logs")}),
                              ("reveal_path", {"path": str(tmp_path / "logs" / "cratemind.log")})]
    for arguments in ({"logs": False}, {"logs": "/etc"}, {"logs": True, "path": "/etc"}):
        response = c.post("/api/desktop/native-actions", json={"action": "reveal_path", "arguments": arguments})
        assert response.status_code == 422, arguments
    assert len(protocol.calls) == 2


def test_menu_screens_reach_the_shell_only_as_in_app_routes_with_short_names():
    c, protocol = client()
    screens = [{"route": "library", "label": "Αρχεία"}, {"route": "energy-maps", "label": "Χάρτης συναισθήματος"}]
    ok = c.post("/api/desktop/native-actions", json={"action": "set_menu_screens", "arguments": {"screens": screens}})
    assert ok.status_code == 200
    assert protocol.calls == [("set_menu_screens", {"screens": screens})]
    for arguments in (
        {}, {"screens": "library"}, {"screens": screens, "x": 1},
        {"screens": [{"route": "/library", "label": "x"}]},
        {"screens": [{"route": "library?tab=crates", "label": "x"}]},
        {"screens": [{"route": "Library", "label": "x"}]},
        {"screens": [{"route": "library", "label": ""}]},
        {"screens": [{"route": "library", "label": "a\nb"}]},
        {"screens": [{"route": "library", "label": "x" * 65}]},
        {"screens": [{"route": "library", "label": "x", "url": "https://x"}]},
        {"screens": [{"route": "a", "label": "a"}] * 41},
    ):
        response = c.post("/api/desktop/native-actions", json={"action": "set_menu_screens", "arguments": arguments})
        assert response.status_code == 422, arguments
    assert len(protocol.calls) == 1


def test_visuals_window_takes_exactly_one_of_three_shapes():
    c, protocol = client()
    good = ({"open": True}, {"close": True}, {"fullscreen": True}, {"fullscreen": False})
    for arguments in good:
        assert c.post("/api/desktop/native-actions", json={"action": "visuals_window", "arguments": arguments}).status_code == 200, arguments
    assert protocol.calls == [("visuals_window", arguments) for arguments in good]
    bad = ({}, {"open": False}, {"close": False}, {"open": 1}, {"close": 1}, {"fullscreen": 1}, {"fullscreen": "true"}, {"fullscreen": None},
           {"open": True, "close": True}, {"open": True, "fullscreen": True}, {"open": True, "url": "http://example.com"}, {"url": "http://example.com"})
    for arguments in bad:
        response = c.post("/api/desktop/native-actions", json={"action": "visuals_window", "arguments": arguments})
        assert response.status_code == 422, arguments
    assert len(protocol.calls) == len(good)


def test_window_material_takes_one_switch_and_nothing_else():
    c, protocol = client()
    for on in (True, False):
        assert c.post("/api/desktop/native-actions", json={"action": "set_window_material", "arguments": {"sidebar": on}}).status_code == 200
    assert protocol.calls == [("set_window_material", {"sidebar": True}), ("set_window_material", {"sidebar": False})]
    for arguments in ({}, {"sidebar": 1}, {"sidebar": "true"}, {"sidebar": None}, {"sidebar": True, "material": "hud"}, {"material": "sidebar"}):
        response = c.post("/api/desktop/native-actions", json={"action": "set_window_material", "arguments": arguments})
        assert response.status_code == 422, arguments
    assert len(protocol.calls) == 2


def test_window_theme_takes_one_of_three_choices_and_nothing_else():
    c, protocol = client()
    for theme in ("light", "dark", "system"):
        assert c.post("/api/desktop/native-actions", json={"action": "set_window_theme", "arguments": {"theme": theme}}).status_code == 200
    assert protocol.calls == [("set_window_theme", {"theme": theme}) for theme in ("light", "dark", "system")]
    for arguments in ({}, {"theme": "sepia"}, {"theme": None}, {"theme": True}, {"theme": ["dark"]}, {"theme": "dark", "window": "main"}):
        response = c.post("/api/desktop/native-actions", json={"action": "set_window_theme", "arguments": arguments})
        assert response.status_code == 422, arguments
    assert len(protocol.calls) == 3


def test_reveal_export_takes_a_plain_file_name_or_the_folder_itself(tmp_path, monkeypatch):
    """v1.0 audit, should 12: the export folder opens from Settings and from an export's toast; the page never names a path."""
    import app.config as cfg

    out = tmp_path / "exports"
    monkeypatch.setenv("CRATEMIND_OUTPUT_DIR", str(out))
    cfg.get_settings.cache_clear()
    c, protocol = client()

    def reveal(value):
        return c.post("/api/desktop/native-actions", json={"action": "reveal_path", "arguments": {"export": value}})

    assert reveal(True).status_code == 200 and out.is_dir()  # the folder is made when it does not exist yet
    (out / "set-12.m3u8").write_text("#EXTM3U\n")
    (out / "sub").mkdir()
    (tmp_path / "outside.csv").write_text("x")
    (out / "link.csv").symlink_to(tmp_path / "outside.csv")
    assert reveal("set-12.m3u8").status_code == 200
    assert protocol.calls == [("reveal_path", {"path": str(out.resolve())}),
                              ("reveal_path", {"path": str(out.resolve() / "set-12.m3u8")})]
    for value, status in (("../outside.csv", 422), ("sub/x.csv", 422), ("a:b.csv", 422), ("x\x00.csv", 422), ("", 422),
                          (".", 422), ("..", 422), ("C:\\x.csv", 422), (False, 422), (7, 422), (str(tmp_path / "outside.csv"), 422),
                          ("link.csv", 404), ("sub", 404), ("missing.csv", 404)):
        response = reveal(value)
        assert response.status_code == status, (value, response.text)
    response = c.post("/api/desktop/native-actions", json={"action": "reveal_path", "arguments": {"export": True, "path": "/etc"}})
    assert response.status_code == 422
    assert len(protocol.calls) == 2
    cfg.get_settings.cache_clear()


def test_update_actions_take_nothing_from_the_page_and_install_now_waits_for_rec(monkeypatch):
    from app.desktop_runtime import native_actions
    from app.services import recorder
    c, protocol = client()
    assert c.post("/api/desktop/native-actions", json={"action": "update_check_now", "arguments": {}}).status_code == 200
    for action in ("update_check_now", "update_download_now", "update_install_now"):
        for arguments in ({"busy": False}, {"x": 1}, {"busy": True}):
            response = c.post("/api/desktop/native-actions", json={"action": action, "arguments": arguments})
            assert response.status_code == 422, (action, arguments)
            assert response.json()["detail"] == "Μη έγκυρες παράμετροι ενημέρωσης."
    # The backend adds `busy` itself: true while any work runs.
    for busy in (False, True):
        monkeypatch.setattr(native_actions, "_work_running", lambda busy=busy: busy)
        assert c.post("/api/desktop/native-actions", json={"action": "update_install_now", "arguments": {}}).status_code == 200
    assert protocol.calls == [("update_check_now", {}), ("update_install_now", {"busy": False}), ("update_install_now", {"busy": True})]
    # Downloading can run during a recording. Installing must be refused before reaching the shell.
    monkeypatch.setattr(recorder, "active", lambda: True)
    assert c.post("/api/desktop/native-actions", json={"action": "update_download_now", "arguments": {}}).status_code == 200
    assert protocol.calls[-1] == ("update_download_now", {})
    response = c.post("/api/desktop/native-actions", json={"action": "update_install_now", "arguments": {}})
    assert response.status_code == 409
    assert response.json()["detail"] == native_actions.INSTALL_WHILE_RECORDING
    assert len(protocol.calls) == 4


def test_busy_counts_jobs_names_runs_and_recording_conversions(monkeypatch):
    from sqlalchemy.exc import OperationalError
    from sqlmodel import Session
    from app.db import get_engine, init_db
    from app.desktop_runtime import native_actions
    from app.jobs import worker
    from app.models import Job
    from app.services import names_store, recorder
    init_db()
    monkeypatch.setattr(worker, "recover_orphan_jobs", lambda session: 0)
    assert native_actions._work_running() is False
    monkeypatch.setattr(recorder, "_finishing", 1)
    assert native_actions._work_running() is True
    monkeypatch.setattr(recorder, "_finishing", 0)
    monkeypatch.setattr(names_store, "run_state", lambda: {"state": "queued", "cause": "links", "job_id": None})
    assert native_actions._work_running() is True
    monkeypatch.setattr(names_store, "run_state", lambda: {"state": "idle", "cause": None, "job_id": None})
    with Session(get_engine()) as session:
        job = Job(kind="scan", status="running")
        session.add(job)
        session.commit()
        assert native_actions._work_running() is True
        job.status = "done"
        session.add(job)
        session.commit()
    assert native_actions._work_running() is False
    # A database that cannot be read counts as work, so the shell asks first instead of the button doing nothing.
    def locked(session):
        raise OperationalError("UPDATE jobs", {}, Exception("database is locked"))
    monkeypatch.setattr(worker, "recover_orphan_jobs", locked)
    assert native_actions._work_running() is True
    c, protocol = client()
    assert c.post("/api/desktop/native-actions", json={"action": "update_install_now", "arguments": {}}).status_code == 200
    assert protocol.calls == [("update_install_now", {"busy": True})]


def test_reveal_gig_copy_shows_only_the_folder_the_last_copy_made(tmp_path, monkeypatch):
    from app.services import gig_copy

    c, protocol = client()
    assert c.post("/api/desktop/native-actions", json={"action": "reveal_path",
                                                       "arguments": {"gig_copy": True}}).status_code == 404
    folder = tmp_path / "Set 2026-12-09"
    folder.mkdir()
    monkeypatch.setattr(gig_copy, "status", lambda: {"folder": str(folder)})
    for value in (False, 1, "x", str(tmp_path)):
        response = c.post("/api/desktop/native-actions", json={"action": "reveal_path", "arguments": {"gig_copy": value}})
        assert response.status_code == 422
    ok = c.post("/api/desktop/native-actions", json={"action": "reveal_path", "arguments": {"gig_copy": True}})
    assert ok.status_code == 200, ok.text
    assert protocol.calls == [("reveal_path", {"path": str(folder)})]
