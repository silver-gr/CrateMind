"""«Οπτικά» › MilkDrop (services/milkdrop_presets.py, api/milkdrop.py): the presets folder, a preset's bytes, the
favourites, categories and the pack downloads. Every archive here is built by hand in memory; no test reaches the network."""
from __future__ import annotations

import dataclasses
import http.client
import io
import json
import os
import tarfile
import threading
import time
import urllib.parse
from pathlib import Path
from urllib import error as urlerror

import pytest

from app.services import milkdrop_presets as mp

GIB = 1 << 30


@pytest.fixture(autouse=True)
def _room(monkeypatch):
    """Plenty of free room unless a test says otherwise (the real disk may be nearly full)."""
    monkeypatch.setattr(mp, "_free_bytes", lambda folder: 1 << 50)


@pytest.fixture
def data(tmp_path, monkeypatch):
    """CrateMind's data folder for the service calls; the presets folder is `data / "milkdrop"`."""
    folder = tmp_path / "data"
    folder.mkdir()
    monkeypatch.setattr(mp.llm_config, "data_dir", lambda settings=None: folder)
    return folder


def _write(folder: Path, name: str, data: bytes = b"[preset00]\nzoom=1\n") -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / name
    path.write_bytes(data)
    return path


# ---- names, the list and a preset's bytes ------------------------------------------------------------------------

@pytest.mark.parametrize("name", [
    "a.milk", "A.MILK", "Geiss - Cosmic.Milk", " lead space.milk", "x + y's & $ #2 % .milk", "Έλα.milk",
    "CONSOLE.milk", "com10.milk", "a" * 250 + ".milk",
])
def test_eligible_names(name):
    assert mp.eligible_name(name)


@pytest.mark.parametrize("name", [
    "", ".milk", ".hidden.milk", ".", "..", "a.txt", "a.milk.txt", "a/b.milk", "a\\b.milk", "../a.milk", "a:b.milk",
    "a\x00.milk", "a\x1f.milk", "a\x7f.milk", "a?.milk", "a*.milk", 'a".milk', "a<b>.milk", "a|b.milk",
    "CON.milk", "con.milk", "Nul.milk", "COM1.milk", "lpt9.milk", "AUX .milk", "PRN.x.milk",
    "α" * 126 + ".milk",  # 252 + 5 bytes of UTF-8
    "bad\udcff.milk",     # a name the file system gave back undecoded
    None, 7,
])
def test_names_that_are_never_presets(name):
    assert not mp.eligible_name(name)


def test_the_list_keeps_regular_milk_files_only_sorted_without_regard_to_case(data):
    root = data / "milkdrop"
    assert mp.names() == [] and not root.exists()  # a missing folder is empty and is not made by a read
    for name in ("beta.milk", "Alpha 2.milk", "alpha.milk", "Zed.MILK", ".hidden.milk", "notes.txt", "CON.milk"):
        _write(root, name)
    _write(root, "big.milk", b"x" * (mp.MAX_PRESET_BYTES + 1))
    _write(root, "edge.milk", b"x" * mp.MAX_PRESET_BYTES)
    (root / "folder.milk").mkdir()
    target = _write(data, "outside.milk")
    (root / "link.milk").symlink_to(target)
    os.mkfifo(root / "pipe.milk")
    assert mp.names() == ["Alpha 2.milk", "alpha.milk", "beta.milk", "edge.milk", "Zed.MILK"]


def test_a_preset_is_its_raw_bytes(data):
    raw = b"[preset00]\r\nname=caf\xe9\r\n\xff\x00tail"  # not UTF-8: never decoded
    _write(data / "milkdrop", "raw.milk", raw)
    assert mp.read_preset("raw.milk") == raw


@pytest.mark.parametrize("name", ["../outside.milk", "sub/inner.milk", "..\\outside.milk", "/etc/hosts", "nope.milk",
                                  "big.milk", "link.milk", "dir.milk", "pipe.milk"])
def test_a_read_refuses_paths_links_large_files_and_anything_odd(data, name):
    root = data / "milkdrop"
    _write(data, "outside.milk")
    _write(root / "sub", "inner.milk")
    _write(root, "big.milk", b"x" * (mp.MAX_PRESET_BYTES + 1))
    (root / "link.milk").symlink_to(data / "outside.milk")
    (root / "dir.milk").mkdir()
    os.mkfifo(root / "pipe.milk")
    with pytest.raises(mp.MilkdropError) as caught:
        mp.read_preset(name)
    assert (caught.value.status, caught.value.detail) == (404, mp.NOT_FOUND)


def test_an_entry_replaced_by_a_link_after_the_list_is_refused(data):
    root = data / "milkdrop"
    _write(root, "swap.milk")
    assert mp.names() == ["swap.milk"]
    (root / "swap.milk").unlink()
    (root / "swap.milk").symlink_to(_write(data, "secret.milk", b"not yours"))
    with pytest.raises(mp.MilkdropError):
        mp.read_preset("swap.milk")
    assert mp.names() == []


@pytest.mark.parametrize("kind", ["link", "file"])
def test_a_presets_folder_that_is_a_link_or_a_file_is_refused_everywhere(data, kind):
    root = data / "milkdrop"
    if kind == "link":
        elsewhere = data / "elsewhere"
        _write(elsewhere, "a.milk")
        root.symlink_to(elsewhere, target_is_directory=True)
    else:
        root.write_text("not a folder")
    calls = (mp.names, mp.catalog, mp.describe, mp.favourites, mp.ensure_root, lambda: mp.read_preset("a.milk"),
             lambda: mp.set_favourite("a.milk", True), lambda: mp.start("original"))
    for call in calls:
        with pytest.raises(mp.MilkdropError) as caught:
            call()
        assert (caught.value.status, caught.value.detail) == (409, mp.BAD_ROOT)
    assert not mp.running()


# ---- favourites ---------------------------------------------------------------------------------------------------

def test_favourites_toggle_survive_a_missing_file_and_are_written_atomically(data):
    _write(data / "milkdrop", "kept.milk")
    assert mp.favourites() == []
    assert mp.set_favourite("kept.milk", True) == ["kept.milk"]
    assert mp.set_favourite("gone.milk", True) == ["gone.milk", "kept.milk"]  # no file: kept anyway
    assert mp.set_favourite("kept.milk", True) == ["gone.milk", "kept.milk"]
    assert mp.set_favourite("kept.milk", False) == ["gone.milk"]
    stored = json.loads((data / mp.FAVOURITES_FILE).read_text(encoding="utf-8"))
    assert stored == {"version": 1, "favourites": ["gone.milk"]}
    assert sorted(p.name for p in data.iterdir()) == ["milkdrop", mp.FAVOURITES_FILE]  # no temporary file left
    with pytest.raises(mp.MilkdropError) as caught:
        mp.set_favourite("../x.milk", True)
    assert (caught.value.status, caught.value.detail) == (422, mp.BAD_NAME)
    (data / mp.FAVOURITES_FILE).write_text("{broken")
    assert mp.favourites() == []  # an unreadable file reads as none, and the next write replaces it
    assert mp.set_favourite("kept.milk", True) == ["kept.milk"]


def test_describe_counts_eligible_favourites_from_a_single_preset_scan(data, monkeypatch):
    root = data / "milkdrop"
    _write(root, "kept.milk")
    _write(root, "unstarred.milk")
    (root / "folder.milk").mkdir()
    for name in ("folder.milk", "gone.milk", "kept.milk"):
        mp.set_favourite(name, True)

    scandir = os.scandir
    preset_scans = 0

    def count_preset_scans(path):
        nonlocal preset_scans
        if path in (root, str(root)):
            preset_scans += 1
        return scandir(path)

    with monkeypatch.context() as patch:
        patch.setattr(os, "scandir", count_preset_scans)
        overview = mp.describe()

    assert preset_scans == 1
    assert overview["count"] == 2
    assert overview["favourites"] == ["folder.milk", "gone.milk", "kept.milk"]
    assert overview["eligible_favourite_count"] == 1


def test_two_overlapping_favourite_writes_are_both_kept(data, monkeypatch):
    from app.desktop_runtime import preferences
    real = preferences.atomic_json
    entered = threading.Event()

    def slow(path, value):  # the first write holds the lock while the second one is sent
        entered.set()
        time.sleep(0.2)
        real(path, value)

    monkeypatch.setattr(preferences, "atomic_json", slow)
    first = threading.Thread(target=mp.set_favourite, args=("one.milk", True))
    first.start()
    assert entered.wait(5)
    mp.set_favourite("two.milk", True)
    first.join(5)
    assert mp.favourites() == ["one.milk", "two.milk"]


# ---- the download -------------------------------------------------------------------------------------------------

def _tar(members: list[tuple]) -> bytes:
    """A .tar.gz from (name, bytes) regular files and (name, kind, linkname) specials, under one top folder."""
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as archive:
        top = tarfile.TarInfo("pack-abc123")
        top.type = tarfile.DIRTYPE
        archive.addfile(top)
        for member in members:
            if len(member) == 2:
                name, body = member
                info = tarfile.TarInfo(name)
                info.size = len(body)
                archive.addfile(info, io.BytesIO(body))
            else:
                name, kind, link = member
                info = tarfile.TarInfo(name)
                info.type = kind
                info.linkname = link
                archive.addfile(info)
    return buffer.getvalue()


GOOD = [
    ("pack-abc123/b/Second.milk", b"[preset00]\nb\n"),
    ("pack-abc123/a/First.milk", b"[preset00]\na\n"),
    ("pack-abc123/z/first.milk", b"[preset00]\nz, a later copy of a name already met\n"),
    ("pack-abc123/c/x + y's & $ #2 % .milk", b"[preset00]\nc\n"),
    ("pack-abc123/README.md", b"not a preset"),
    ("pack-abc123/c/textures.jpg", b"\xff\xd8"),
    ("pack-abc123/../escape.milk", b"[preset00]\nevil\n"),
    ("/abs.milk", b"[preset00]\nevil\n"),
    ("pack-abc123/c/..\\win.milk", b"[preset00]\nevil\n"),
    ("pack-abc123/c/link.milk", tarfile.SYMTYPE, "/etc/hosts"),
    ("pack-abc123/c/hard.milk", tarfile.LNKTYPE, "pack-abc123/a/First.milk"),
    ("pack-abc123/c/dev.milk", tarfile.CHRTYPE, ""),
    ("pack-abc123/c/.hidden.milk", b"[preset00]\nhidden\n"),
    ("pack-abc123/c/CON.milk", b"[preset00]\ndevice name\n"),
    ("pack-abc123/c/huge.milk", b"x" * (mp.MAX_PRESET_BYTES + 1)),
]
GOOD_NAMES = {"First.milk": b"[preset00]\na\n", "Second.milk": b"[preset00]\nb\n",
              "x + y's & $ #2 % .milk": b"[preset00]\nc\n"}


class FakeResponse:
    def __init__(self, body: bytes, *, length: bool = True, on_read=None):
        self.stream = io.BytesIO(body)
        self.headers = {"Content-Length": str(len(body))} if length else {}
        self.on_read = on_read

    def read(self, size):
        if self.on_read is not None:
            self.on_read()
        return self.stream.read(size)

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


def _pack(body: bytes, *, pack_id="original", **changes) -> mp.Pack:
    """A pack whose pinned values are the measured ones of `body` (a cap or digest changed by `changes`)."""
    generous = dataclasses.replace(mp.PACKS[pack_id], max_entries=10**6, max_milk_bytes=10**9,
                                   max_archive_bytes=10**9)
    found = mp.scan_archive(io.BytesIO(body), generous, None)
    pack = dataclasses.replace(generous, digest=found["digest"], members=len(found["kept"]),
                               milk_bytes=found["milk_bytes"], archive_bytes=len(body),
                               max_archive_bytes=2 * len(body), max_entries=2 * found["entries"],
                               max_milk_bytes=2 * found["milk_bytes"])
    return dataclasses.replace(pack, **changes)


def _serve(monkeypatch, body: bytes, pack: mp.Pack | None = None, *, pack_id="original", **response):
    pack = pack or _pack(body, pack_id=pack_id)
    monkeypatch.setitem(mp.PACKS, pack_id, pack)
    urls = []

    def fake(url, timeout):
        urls.append((url, timeout))
        return FakeResponse(body, **response)

    monkeypatch.setattr(mp, "_open_url", fake)
    return urls


def _run(pack_id="original") -> dict:
    mp.start(pack_id)
    mp.wait(30)
    assert not mp.running()
    return mp.status()


def _folder_files(root: Path) -> dict[str, bytes]:
    return {p.name: p.read_bytes() for p in root.iterdir()}


def test_a_download_publishes_only_safe_milk_files_and_leaves_no_temporary_folder(data, monkeypatch):
    body = _tar(GOOD)
    urls = _serve(monkeypatch, body)
    job = _run()
    assert job == {"pack": "original", "state": "done", "phase": None, "published": 3, "skipped": 0,
                   "bytes": len(body), "expected": len(body), "message": "Προστέθηκαν 3 presets."}
    assert urls == [(mp.PACKS["original"].url, mp.TIMEOUT_S)]
    assert _folder_files(data / "milkdrop") == GOOD_NAMES  # the first «first.milk» in path order, nothing else
    assert not (data / "escape.milk").exists()
    assert mp.names() == ["First.milk", "Second.milk", "x + y's & $ #2 % .milk"]


def test_a_temporary_folder_a_killed_backend_left_goes_with_the_next_start(data, monkeypatch):
    root = data / "milkdrop"
    _write(root / (mp.TEMP_PREFIX + "old"), "0.milk")
    _write(root, mp.TEMP_PREFIX + "file.milk")  # not a folder: not this module's, left alone
    _serve(monkeypatch, _tar(GOOD))
    assert _run()["state"] == "done"
    assert sorted(p.name for p in root.iterdir()) == sorted([*GOOD_NAMES, mp.TEMP_PREFIX + "file.milk"])


def test_the_pinned_address_is_a_commit_and_redirects_are_never_followed():
    for pack in mp.PACKS.values():
        assert pack.url == f"https://codeload.github.com/projectM-visualizer/{pack.repo}/tar.gz/{pack.commit}"
        assert len(pack.commit) == 40 and int(pack.commit, 16) >= 0
        assert pack.max_archive_bytes >= 2 * pack.archive_bytes - 1 and pack.max_milk_bytes >= 2 * pack.milk_bytes
    assert mp._NoRedirect().redirect_request(None, None, 302, "Found", {}, "https://elsewhere.example/") is None


def test_a_mismatched_manifest_publishes_nothing(data, monkeypatch):
    _write(data / "milkdrop", "mine.milk", b"his own")
    _serve(monkeypatch, _tar(GOOD), _pack(_tar(GOOD), digest="0" * 64))
    job = _run()
    assert (job["state"], job["message"], job["published"]) == ("failed", mp.INTEGRITY, 0)
    assert _folder_files(data / "milkdrop") == {"mine.milk": b"his own"}
    assert not (data / mp.CATEGORIES_FILE).exists()


@pytest.mark.parametrize("cap", ["max_archive_bytes", "max_entries", "max_milk_bytes"])
@pytest.mark.parametrize("length", [True, False])
def test_an_archive_over_a_cap_publishes_nothing(data, monkeypatch, cap, length):
    body = _tar(GOOD)
    _serve(monkeypatch, body, _pack(body, **{cap: 3}), length=length)
    job = _run()
    assert (job["state"], job["message"], job["published"]) == ("failed", mp.TOO_LARGE, 0)
    assert _folder_files(data / "milkdrop") == {}


def test_a_damaged_archive_publishes_nothing(data, monkeypatch):
    body = _tar(GOOD)
    _serve(monkeypatch, body[: len(body) // 2], _pack(body))
    job = _run()
    assert (job["state"], job["message"]) == ("failed", mp.DAMAGED)
    assert _folder_files(data / "milkdrop") == {}


def test_a_file_put_in_the_folder_during_the_download_is_never_replaced(data, monkeypatch):
    root = data / "milkdrop"

    def drop_one():
        if not (root / "Second.milk").exists():
            _write(root, "Second.milk", b"dropped in meanwhile")

    _serve(monkeypatch, _tar(GOOD), on_read=drop_one)
    job = _run()
    assert (job["state"], job["published"], job["skipped"]) == ("done", 2, 1)
    assert job["message"] == "Προστέθηκαν 2 presets. 1 υπήρχαν ήδη."
    assert _folder_files(root) == {**GOOD_NAMES, "Second.milk": b"dropped in meanwhile"}


def test_without_links_a_file_is_copied_and_still_never_replaces_one(data, monkeypatch):
    _write(data / "milkdrop", "First.milk", b"his")

    def no_links(source, dest):
        raise OSError(1, "Operation not permitted")

    monkeypatch.setattr(os, "link", no_links)
    _serve(monkeypatch, _tar(GOOD))
    job = _run()
    assert (job["state"], job["published"], job["skipped"]) == ("done", 2, 1)
    assert _folder_files(data / "milkdrop") == {**GOOD_NAMES, "First.milk": b"his"}


def test_a_stop_keeps_what_was_published_and_removes_the_temporary_folder(data, monkeypatch):
    root = data / "milkdrop"
    _serve(monkeypatch, _tar(GOOD))
    real = mp._publish

    def publish_then_stop(source, dest):
        done = real(source, dest)
        mp.stop()
        return done

    monkeypatch.setattr(mp, "_publish", publish_then_stop)
    job = _run()
    assert (job["state"], job["published"]) == ("stopped", 1)
    assert job["message"] == "Η λήψη σταμάτησε. Προστέθηκαν 1 presets."
    assert _folder_files(root) == {"First.milk": GOOD_NAMES["First.milk"]}
    assert mp.catalog()["categories"] == {"First.milk": "Αρχικά MilkDrop/a"}
    monkeypatch.setattr(mp, "_publish", real)
    again = _run()  # a retry skips what the stopped run published
    assert (again["state"], again["published"], again["skipped"]) == ("done", 2, 1)
    assert _folder_files(root) == GOOD_NAMES


def test_a_stop_during_the_fetch_publishes_nothing(data, monkeypatch):
    gate = threading.Event()
    _serve(monkeypatch, _tar(GOOD), on_read=lambda: gate.wait(5))
    mp.start("original")
    assert mp.running()
    assert mp.stop()["state"] == "running"
    gate.set()
    mp.wait(30)
    job = mp.status()
    assert (job["state"], job["published"]) == ("stopped", 0)
    assert _folder_files(data / "milkdrop") == {}


def test_one_download_at_a_time(data, monkeypatch):
    gate = threading.Event()
    _serve(monkeypatch, _tar(GOOD), on_read=lambda: gate.wait(5))
    mp.start("original")
    with pytest.raises(mp.MilkdropError) as caught:
        mp.start("original")
    assert (caught.value.status, caught.value.detail) == (409, mp.BUSY)
    gate.set()
    mp.wait(30)
    with pytest.raises(mp.MilkdropError) as unknown:
        mp.start("everything")
    assert (unknown.value.status, unknown.value.detail) == (422, mp.UNKNOWN_PACK)


def test_no_room_refuses_the_start_and_stops_a_running_download(data, monkeypatch):
    body = _tar(GOOD)
    pack = _pack(body)
    _serve(monkeypatch, body, pack)
    need = pack.archive_bytes + pack.milk_bytes
    monkeypatch.setattr(mp, "_free_bytes", lambda folder: mp.recorder.MIN_FREE_TO_START + need - 1)
    with pytest.raises(mp.MilkdropError) as caught:
        mp.start("original")
    assert (caught.value.status, caught.value.detail) == (409, mp.NO_ROOM)
    assert not (data / "milkdrop").exists() and mp.status() is None
    room = [mp.recorder.MIN_FREE_TO_START + need]  # enough to start, then the disk fills up
    monkeypatch.setattr(mp, "_free_bytes", lambda folder: room[0])
    _serve(monkeypatch, body, pack, on_read=lambda: room.__setitem__(0, GIB))
    job = _run()
    assert (job["state"], job["message"], job["published"]) == ("failed", mp.NO_ROOM, 0)
    assert _folder_files(data / "milkdrop") == {}


@pytest.mark.parametrize("failure, message", [
    (urlerror.HTTPError("u", 302, "Found", {"Location": "https://elsewhere.example/"}, None),
     mp.HTTP_FAILED.format(code=302)),
    (urlerror.HTTPError("u", 404, "Not Found", {}, None), mp.HTTP_FAILED.format(code=404)),
    (urlerror.URLError(OSError("no route")), mp.NO_NETWORK),
    (urlerror.URLError(TimeoutError()), mp.TIMED_OUT),
    (TimeoutError("read"), mp.TIMED_OUT),
    (ConnectionResetError(), mp.NO_NETWORK),
    (http.client.IncompleteRead(b""), mp.NO_NETWORK),
])
def test_network_failures_end_with_a_greek_reason(data, monkeypatch, failure, message):
    monkeypatch.setitem(mp.PACKS, "original", _pack(_tar(GOOD)))

    def fail(url, timeout):
        raise failure

    monkeypatch.setattr(mp, "_open_url", fail)
    job = _run()
    assert (job["state"], job["message"]) == ("failed", message)
    assert _folder_files(data / "milkdrop") == {}


def test_the_work_check_and_the_tests_teardown_see_the_download(data, monkeypatch):
    import sys
    conftest = next(module for module in sys.modules.values()
                    if Path(getattr(module, "__file__", "") or "").resolve() == Path(__file__).with_name("conftest.py"))
    from app.desktop_runtime import native_actions
    gate = threading.Event()
    _serve(monkeypatch, _tar(GOOD), on_read=lambda: gate.wait(10))
    mp.start("original")
    assert native_actions._work_running() is True
    threading.Timer(0.2, gate.set).start()  # the read returns a moment after the stop was asked
    conftest._end_background_work()
    assert not mp.running() and mp.status() is None
    assert [p for p in (data / "milkdrop").iterdir()] == []


def test_nothing_restarts_the_service_while_a_pack_downloads(monkeypatch):
    """A restore, a music-folder change and a library import all ask this one function
    (test_backup_restore.py, test_desktop_bootstrap.py)."""
    from app.api import backups
    assert backups.work_a_restart_cuts() is None
    monkeypatch.setattr(mp, "running", lambda: True)
    assert backups.work_a_restart_cuts() == backups.BUSY_MILKDROP


# ---- categories ---------------------------------------------------------------------------------------------------

def _stored_categories(data: Path) -> dict:
    return json.loads((data / mp.CATEGORIES_FILE).read_text(encoding="utf-8"))


def test_original_drops_its_wrapper_and_roots_the_presets(data, monkeypatch):
    _serve(monkeypatch, _tar([
        ("pack-abc123/Milkdrop-Original/one.milk", b"one"),
        ("pack-abc123/Milkdrop-Original/Extras/two.milk", b"two"),
    ]))
    assert _run()["state"] == "done"
    assert _stored_categories(data) == {"version": 1, "categories": {
        "one.milk": ["original", "Αρχικά MilkDrop"], "two.milk": ["original", "Αρχικά MilkDrop/Extras"],
    }}


def test_rerun_checks_existing_presets_and_records_nested_categories(data, monkeypatch):
    from app.desktop_runtime import preferences

    root = data / "milkdrop"
    _write(root, "one.milk", b"one")
    _write(root, "two.milk", b"two")
    body = _tar([
        ("pack-abc123/ Dancer / Aurore\u0301 /one.milk", b"one"),
        ("pack-abc123/Dancer/two.milk", b"two"),
    ])
    _serve(monkeypatch, body, pack_id="cream")
    write = preferences.atomic_json
    writes = []

    def remember_write(path, value):
        writes.append((path, value))
        write(path, value)

    monkeypatch.setattr(preferences, "atomic_json", remember_write)
    job = _run("cream")
    assert (job["state"], job["published"], job["skipped"]) == ("done", 0, 2)
    assert _folder_files(root) == {"one.milk": b"one", "two.milk": b"two"}
    assert len(writes) == 1 and writes[0][0] == data / mp.CATEGORIES_FILE
    assert mp.catalog()["categories"] == {"one.milk": "Dancer/Auroré", "two.milk": "Dancer"}
    assert _stored_categories(data)["categories"]["one.milk"] == ["cream", "Dancer/Auroré"]


def test_a_skipped_preset_with_different_bytes_keeps_its_category_or_none(data, monkeypatch):
    _serve(monkeypatch, _tar([("pack-abc123/Milkdrop-Original/shared.milk", b"original")]))
    assert _run()["state"] == "done"
    _write(data / "milkdrop", "mine.milk", b"mine")
    _serve(monkeypatch, _tar([
        ("pack-abc123/Dancer/shared.milk", b"cream"), ("pack-abc123/Dancer/mine.milk", b"also cream"),
    ]), pack_id="cream")
    job = _run("cream")
    assert (job["state"], job["published"], job["skipped"]) == ("done", 0, 2)
    assert _folder_files(data / "milkdrop") == {"shared.milk": b"original", "mine.milk": b"mine"}
    assert mp.catalog()["categories"] == {"shared.milk": "Αρχικά MilkDrop"}


@pytest.mark.parametrize("order", [("original", "cream"), ("cream", "original")])
def test_cream_wins_identical_overlaps_in_either_download_order(data, monkeypatch, order):
    folders = {"original": "Milkdrop-Original", "cream": "Dancer/Aurora"}
    for index, pack in enumerate(order):
        _serve(monkeypatch, _tar([(f"pack-abc123/{folders[pack]}/shared.milk", b"same")]), pack_id=pack)
        job = _run(pack)
        assert (job["state"], job["published"], job["skipped"]) == ("done", 1 - index, index)
    assert _stored_categories(data)["categories"] == {"shared.milk": ["cream", "Dancer/Aurora"]}


def test_a_skipped_preset_is_recorded_with_its_spelling_on_disk(data, monkeypatch):
    root = data / "milkdrop"
    disk = _write(root, "ONE.MILK", b"one")
    alias = root / "one.milk"
    if not alias.exists():  # exercise case-insensitive lookups on a case-sensitive test volume too
        publish, read, lstat = mp._publish, mp._read, Path.lstat
        monkeypatch.setattr(mp, "_publish", lambda source, dest: publish(source, disk if dest == alias else dest))
        monkeypatch.setattr(mp, "_read", lambda folder, name, *args: read(
            folder, disk.name if folder / name == alias else name, *args))
        monkeypatch.setattr(Path, "lstat", lambda path: lstat(disk if path == alias else path))
    _serve(monkeypatch, _tar([("pack-abc123/Dancer/one.milk", b"one")]), pack_id="cream")
    job = _run("cream")
    assert (job["state"], job["published"], job["skipped"]) == ("done", 0, 1)
    assert mp.catalog() == {"names": ["ONE.MILK"], "categories": {"ONE.MILK": "Dancer"}}
    assert _stored_categories(data)["categories"] == {"ONE.MILK": ["cream", "Dancer"]}


def test_a_stop_between_file_checks_keeps_the_matches_already_checked(data, monkeypatch):
    for name in ("one.milk", "two.milk"):
        _write(data / "milkdrop", name, name.encode())
    _serve(monkeypatch, _tar([(f"pack-abc123/Dancer/{name}", name.encode()) for name in ("one.milk", "two.milk")]),
           pack_id="cream")
    read = mp._read
    checked = []

    def read_then_stop(folder, name, *args):
        if folder == data / "milkdrop":
            job = mp.status()
            checked.append((name, job["phase"], job["message"], threading.current_thread()))
            mp.stop()
        return read(folder, name, *args)

    monkeypatch.setattr(mp, "_read", read_then_stop)
    job = _run("cream")
    assert (job["state"], job["published"], job["skipped"]) == ("stopped", 0, 2)
    assert checked == [("one.milk", "check", "Έλεγχος αρχείων…", mp._thread)]
    assert mp._thread is not threading.current_thread()
    assert mp.catalog()["categories"] == {"one.milk": "Dancer"}


def test_a_publish_failure_keeps_categories_for_files_already_published(data, monkeypatch):
    _serve(monkeypatch, _tar(GOOD))
    publish = mp._publish

    def fail_second(source, dest):
        if dest.name == "Second.milk":
            raise OSError("disk write failed")
        return publish(source, dest)

    monkeypatch.setattr(mp, "_publish", fail_second)
    job = _run()
    assert (job["state"], job["published"]) == ("failed", 1)
    assert mp.catalog() == {"names": ["First.milk"], "categories": {"First.milk": "Αρχικά MilkDrop/a"}}


def test_invalid_archive_categories_are_never_written(data, monkeypatch):
    _serve(monkeypatch, _tar([
        ("pack-abc123/Dancer/one.milk", b"one"),
        ("pack-abc123/Danc\x7fer/two.milk", b"two"),
        ("pack-abc123/A/B/C/D/E/F/G/three.milk", b"three"),
        ("pack-abc123/root.milk", b"root"),
    ]), pack_id="cream")
    assert _run("cream")["published"] == 4
    assert _stored_categories(data)["categories"] == {"one.milk": ["cream", "Dancer"]}


@pytest.mark.parametrize("contents", [
    b"{broken", b"\xff", b"[]", b'{"version":true,"categories":{"one.milk":["cream","Dancer"]}}',
    b'{"version":2,"categories":{"one.milk":["cream","Dancer"]}}', b"[" * 10_000,
])
def test_an_invalid_categories_file_reads_as_no_categories(data, contents):
    _write(data / "milkdrop", "one.milk")
    _write(data, mp.CATEGORIES_FILE, contents)
    assert mp.catalog() == {"names": ["one.milk"], "categories": {}}


def test_an_oversized_categories_file_reads_as_no_categories(data):
    _write(data / "milkdrop", "one.milk")
    content = b'{"version":1,"categories":{"one.milk":["cream","Dancer"]}}'
    _write(data, mp.CATEGORIES_FILE, content.ljust(mp.MAX_CATEGORIES_BYTES + 1))
    assert mp.catalog()["categories"] == {}


@pytest.mark.parametrize("entry", [
    "Dancer", ["cream"], ["cream", 12], ["unknown", "Dancer"], ["textures", "Dancer"], [{}, "Dancer"],
    ["cream", ""], ["cream", "A//B"], ["cream", "A/./B"], ["cream", "A/../B"], ["cream", "A /B"],
    ["cream", "A\x7fB"], ["cream", "A\u0085B"], ["cream", "A\udcffB"], ["cream", "A\u0301"],
    ["cream", "x" * 121], ["cream", "/".join(["x" * 120] * 5)], ["cream", "A/B/C/D/E/F/G"],
])
def test_a_bad_category_entry_is_dropped(data, entry):
    _write(data / "milkdrop", "good.milk")
    _write(data / "milkdrop", "bad.milk")
    content = {"version": 1, "categories": {"good.milk": ["cream", "Dancer"], "bad.milk": entry}}
    _write(data, mp.CATEGORIES_FILE, json.dumps(content).encode())
    assert mp.catalog() == {"names": ["bad.milk", "good.milk"], "categories": {"good.milk": "Dancer"}}


@pytest.mark.parametrize("failure", ["cap", "write"])
def test_an_unsaved_category_merge_leaves_the_previous_sidecar_and_download_intact(data, monkeypatch, failure):
    from app.desktop_runtime import preferences

    _serve(monkeypatch, _tar([("pack-abc123/Σκηνή/one.milk", b"one")]), pack_id="cream")
    assert _run("cream")["state"] == "done"
    path = data / mp.CATEGORIES_FILE
    previous = path.read_bytes()
    _serve(monkeypatch, _tar([("pack-abc123/Σκηνή/two.milk", b"two")]), pack_id="cream")
    attempted = []

    def fail_write(path, value):
        attempted.append(path)
        raise OSError("sidecar write failed")

    if failure == "cap":
        merged = json.loads(previous)
        merged["categories"]["two.milk"] = ["cream", "Σκηνή"]
        monkeypatch.setattr(mp, "MAX_CATEGORIES_BYTES", len(json.dumps(merged, ensure_ascii=False, indent=2).encode()) - 1)
    monkeypatch.setattr(preferences, "atomic_json", fail_write)
    job = _run("cream")
    assert (job["state"], job["published"]) == ("done", 1)
    assert attempted == ([path] if failure == "write" else [])
    assert path.read_bytes() == previous
    assert mp.catalog() == {"names": ["one.milk", "two.milk"], "categories": {"one.milk": "Σκηνή"}}


# ---- textures -----------------------------------------------------------------------------------------------------

TEXTURE_TAR = [
    ("pack-abc123/textures/Worms.jpg", b"worms"),
    ("pack-abc123/textures/sky.PNG", b"sky"),
    ("pack-abc123/README.md", b"not an image"),
    ("pack-abc123/a.milk", b"[preset00]\n"),
    ("pack-abc123/../up.jpg", b"evil"),
    ("pack-abc123/textures/link.jpg", tarfile.SYMTYPE, "/etc/hosts"),
    ("pack-abc123/textures/huge.jpg", b"x" * (mp.MAX_TEXTURE_BYTES + 1)),
]


def _texture_pack(body: bytes) -> mp.Pack:
    generous = dataclasses.replace(mp.PACKS["textures"], max_entries=10**6, max_milk_bytes=10**9,
                                   max_archive_bytes=10**9)
    return dataclasses.replace(generous, digest=mp.scan_archive(io.BytesIO(body), generous, None)["digest"])


def test_the_texture_pack_fills_its_own_folder_and_never_replaces_an_image(data, monkeypatch):
    root = data / "milkdrop"
    _write(root, "mine.milk")
    _write(root / "textures", "sky.PNG", b"his own")
    body = _tar(TEXTURE_TAR)
    monkeypatch.setitem(mp.PACKS, "textures", _texture_pack(body))
    monkeypatch.setattr(mp, "_open_url", lambda url, timeout: FakeResponse(body))
    job = _run("textures")
    assert (job["state"], job["published"], job["skipped"]) == ("done", 1, 1)
    assert job["message"] == "Προστέθηκαν 1 εικόνες. 1 υπήρχαν ήδη."
    assert _folder_files(root / "textures") == {"Worms.jpg": b"worms", "sky.PNG": b"his own"}
    assert sorted(p.name for p in root.iterdir()) == ["mine.milk", "textures"]
    assert mp.names() == ["mine.milk"] and mp.textures() == ["sky.PNG", "Worms.jpg"]
    assert not (data / mp.CATEGORIES_FILE).exists()


def test_textures_take_images_only_within_the_total_cap(data, monkeypatch):
    folder = data / "milkdrop" / "textures"
    assert mp.textures() == [] and not folder.exists()
    for name in ("b.jpg", "a.jpg", "c.jpg", "notes.txt", "x.milk", ".hidden.png", "CON.png"):
        _write(folder, name, b"x" * 10)
    (folder / "link.jpg").symlink_to(_write(data, "outside.jpg"))
    assert mp.textures() == ["a.jpg", "b.jpg", "c.jpg"]
    monkeypatch.setattr(mp, "MAX_TEXTURES_BYTES", 25)
    assert mp.textures() == ["a.jpg", "b.jpg"]
    for name in ("link.jpg", "../outside.jpg", "x.milk", "nope.jpg"):
        with pytest.raises(mp.MilkdropError) as caught:
            mp.read_texture(name)
        assert (caught.value.status, caught.value.detail) == (404, mp.TEXTURE_NOT_FOUND)


def test_a_textures_folder_that_is_a_link_is_refused_and_never_filled(data, monkeypatch):
    root = data / "milkdrop"
    root.mkdir()
    elsewhere = data / "elsewhere"
    elsewhere.mkdir()
    (root / "textures").symlink_to(elsewhere, target_is_directory=True)
    with pytest.raises(mp.MilkdropError):
        mp.textures()
    body = _tar(TEXTURE_TAR)
    monkeypatch.setitem(mp.PACKS, "textures", _texture_pack(body))
    monkeypatch.setattr(mp, "_open_url", lambda url, timeout: FakeResponse(body))
    job = _run("textures")
    assert (job["state"], job["message"]) == ("failed", mp.BAD_ROOT)
    assert list(elsewhere.iterdir()) == []


def test_texture_routes_list_and_read(client, tmp_path):
    assert client.get("/api/milkdrop/textures").json() == {"names": []}
    _write(tmp_path / "milkdrop" / "textures", "worms.jpg", b"\xff\xd8")
    assert client.get("/api/milkdrop/textures").json() == {"names": ["worms.jpg"]}
    response = client.get("/api/milkdrop/textures/worms.jpg")
    assert (response.status_code, response.content) == (200, b"\xff\xd8")
    assert client.get("/api/milkdrop/textures/nope.jpg").json() == {"detail": mp.TEXTURE_NOT_FOUND}
    assert client.get("/api/milkdrop").json()["textures"] == 1


# ---- the routes ---------------------------------------------------------------------------------------------------

def test_routes_describe_list_read_and_favourite(client, tmp_path):
    root = tmp_path / "milkdrop"  # the web runner's data folder is its database's folder
    assert client.get("/api/milkdrop").json() == {"folder": str(root), "count": 0, "textures": 0,
                                                  "favourites": [], "eligible_favourite_count": 0, "job": None}
    assert client.get("/api/milkdrop/presets").json() == {"names": [], "categories": {}}
    _write(root, "b.milk", b"bee")
    _write(root, "A.milk", b"ay")
    assert client.get("/api/milkdrop/presets").json() == {"names": ["A.milk", "b.milk"], "categories": {}}
    response = client.get("/api/milkdrop/presets/b.milk")
    assert (response.status_code, response.content) == (200, b"bee")
    assert response.headers["content-type"] == "application/octet-stream"
    assert client.get("/api/milkdrop/presets/missing.milk").json() == {"detail": mp.NOT_FOUND}
    assert client.get("/api/milkdrop/presets/..%2F..%2Fetc%2Fhosts").status_code == 404
    favourite = client.post("/api/milkdrop/favourites", json={"name": "b.milk", "favourite": True})
    assert favourite.json() == {"favourites": ["b.milk"]}
    bad = client.post("/api/milkdrop/favourites", json={"name": "b.txt", "favourite": True})
    assert (bad.status_code, bad.json()["detail"]) == (422, mp.BAD_NAME)
    assert client.post("/api/milkdrop/favourites", json={"name": "b.milk", "favourite": "yes"}).status_code == 422
    assert client.get("/api/milkdrop").json() == {"folder": str(root), "count": 2, "textures": 0,
                                                  "favourites": ["b.milk"], "eligible_favourite_count": 1,
                                                  "job": None}


def test_the_catalog_route_only_returns_categories_for_listed_presets(client, tmp_path):
    root = tmp_path / "milkdrop"
    _write(root, "mine.milk")
    gone = _write(root, "one.milk")
    sidecar = _write(tmp_path, mp.CATEGORIES_FILE, json.dumps({"version": 1, "categories": {
        "one.milk": ["cream", "Dancer/Aurora"], "never-here.milk": ["original", "Αρχικά MilkDrop"],
    }}).encode())
    assert client.get("/api/milkdrop/presets").json() == {
        "names": ["mine.milk", "one.milk"], "categories": {"one.milk": "Dancer/Aurora"},
    }
    gone.unlink()
    assert client.get("/api/milkdrop/presets").json() == {"names": ["mine.milk"], "categories": {}}
    assert "one.milk" in json.loads(sidecar.read_bytes())["categories"]


def test_a_name_with_url_characters_survives_the_round_trip(client, tmp_path):
    name = " Geiss + Rovastar's & $ #2 % 50% mix.milk"
    _write(tmp_path / "milkdrop", name, b"exact bytes \xff")
    assert client.get("/api/milkdrop/presets").json() == {"names": [name], "categories": {}}
    response = client.get("/api/milkdrop/presets/" + urllib.parse.quote(name, safe=""))
    assert (response.status_code, response.content) == (200, b"exact bytes \xff")


def test_download_routes_start_follow_and_stop(client, tmp_path, monkeypatch):
    unknown = client.post("/api/milkdrop/download", json={"pack": "all"})
    assert (unknown.status_code, unknown.json()["detail"]) == (422, mp.UNKNOWN_PACK)
    assert client.get("/api/milkdrop/job").json() is None
    gate = threading.Event()
    _serve(monkeypatch, _tar(GOOD), on_read=lambda: gate.wait(5))
    started = client.post("/api/milkdrop/download", json={"pack": "original"})
    assert started.status_code == 200 and started.json()["state"] == "running"
    busy = client.post("/api/milkdrop/download", json={"pack": "original"})
    assert (busy.status_code, busy.json()["detail"]) == (409, mp.BUSY)
    assert client.get("/api/milkdrop").json()["job"]["state"] == "running"
    assert client.delete("/api/milkdrop/job").json()["pack"] == "original"
    gate.set()
    mp.wait(30)
    assert client.get("/api/milkdrop/job").json()["state"] == "stopped"
    _serve(monkeypatch, _tar(GOOD))
    assert client.post("/api/milkdrop/download", json={"pack": "original"}).status_code == 200
    mp.wait(30)
    assert client.get("/api/milkdrop/job").json()["state"] == "done"
    assert client.get("/api/milkdrop/presets").json()["names"] == sorted(GOOD_NAMES, key=str.casefold)


def test_every_milkdrop_route_is_classified_in_the_parity_inventory():
    import importlib.util
    from app.main import app
    script = Path(__file__).resolve().parents[2] / "scripts/desktop/check_parity_inventory.py"
    spec = importlib.util.spec_from_file_location("check_parity_inventory", script)
    inventory = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(inventory)
    classified = {(r["method"], r["path"]) for r in inventory.FOLLOWUP_ROUTES if r["verification_owner"] == "milkdrop"}
    served = set()
    for route in app.routes:  # included routers keep their routes lazily (as the checker's own discovery reads them)
        contexts = getattr(route, "effective_route_contexts", None)
        pairs = ((c.path, c.original_route) for c in contexts()) if contexts else [(getattr(route, "path", ""), route)]
        served |= {(method, path) for path, candidate in pairs if path.startswith("/api/milkdrop")
                   for method in getattr(candidate, "methods", set())}
    assert served == classified and len(served) == 9


# ---- the desktop shell: «Άνοιγμα φακέλου» and the engine files' types ---------------------------------------------

def test_reveal_opens_the_presets_folder_and_makes_it(data):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app.desktop_runtime.native_actions import router

    calls = []

    class Protocol:
        def request(self, action, arguments):
            calls.append((action, arguments))
            return {"ok": True}

    app = FastAPI()
    app.include_router(router)
    app.state.parent_protocol = Protocol()
    c = TestClient(app)
    response = c.post("/api/desktop/native-actions", json={"action": "reveal_path", "arguments": {"milkdrop": True}})
    assert response.status_code == 200
    assert calls == [("reveal_path", {"path": str(data / "milkdrop")})] and (data / "milkdrop").is_dir()
    assert c.post("/api/desktop/native-actions",
                  json={"action": "reveal_path", "arguments": {"milkdrop": "/etc"}}).status_code == 422
    (data / "milkdrop").rmdir()
    (data / "milkdrop").symlink_to(data, target_is_directory=True)
    refused = c.post("/api/desktop/native-actions", json={"action": "reveal_path", "arguments": {"milkdrop": True}})
    assert (refused.status_code, refused.json()["detail"]) == (409, mp.BAD_ROOT)
    assert len(calls) == 1


def test_the_desktop_app_serves_the_engine_files_by_type_and_the_presets(tmp_path):
    import importlib.util
    spec = importlib.util.spec_from_file_location("desktop_bootstrap_helpers",
                                                  Path(__file__).with_name("test_desktop_bootstrap.py"))
    helpers = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(helpers)
    desktop = helpers.desktop

    resources = tmp_path / "resources"
    engine = resources / "frontend/projectm/4.1.8-1"
    engine.mkdir(parents=True)
    (resources / "frontend/index.html").write_text('<html lang="el"><body>Δοκιμή</body></html>')
    (engine / "projectm.wasm").write_bytes(b"\x00asm\x01\x00\x00\x00")
    (engine / "projectm.js").write_text("var CrateMindProjectM;")
    (engine / "projectm-worker.js").write_text("self.onmessage = () => {};")
    app_data = tmp_path / "desktop"
    with desktop(app_data, resources) as process:
        cookie = {"Cookie": f"cratemind_{process.init['launch_id']}={process.init['session_secret']}"}
        types = {}
        for name in ("projectm.wasm", "projectm.js", "projectm-worker.js"):
            connection = http.client.HTTPConnection("127.0.0.1", process.port, timeout=15)
            try:
                connection.request("GET", "/projectm/4.1.8-1/" + name, headers=cookie)
                response = connection.getresponse()
                body = response.read()
                types[name] = (response.status, response.getheader("content-type", "").split(";")[0], len(body) > 0)
            finally:
                connection.close()
        assert types == {"projectm.wasm": (200, "application/wasm", True),
                         "projectm.js": (200, "text/javascript", True),
                         "projectm-worker.js": (200, "text/javascript", True)}
        _write(app_data / "milkdrop", "desk.milk", b"desk")
        status, value = process.request("GET", "/api/milkdrop/presets")
        assert (status, value) == (200, {"names": ["desk.milk"], "categories": {}})
        status, value = process.request("GET", "/api/milkdrop")
        assert status == 200 and value["folder"] == str(app_data / "milkdrop") and value["count"] == 1
