"""Subfolders the scan never walks (Settings › «Συλλογή», under each music folder; services/scan_skips.py).

The rule that must hold: a skip never turns a known track into a missing one. Tracks already in the library under a
skipped folder stay exactly as they are (not marked missing, not removed, not re-read); a skipped folder that cannot
be listed never makes its root incomplete; removing the skip makes the next scan read the folder again. Every file is
a tiny WAV built here in tmp_path.
"""
from __future__ import annotations

import json

import pytest
from sqlmodel import select

from app.desktop_runtime import config as desktop_config
from app.library_exchange import operations as exchange
from app.models import Track
from app.services import scan_skips, scanner
from app.services import library_paths as paths
from tests.conftest import make_wav

PLAIN = ("plain.wav", "Album/song.wav")
SKIPPED = ("Downtempo/a.wav", "Downtempo/deep/b.wav")


@pytest.fixture(autouse=True)
def no_duplicate_skip(monkeypatch):
    monkeypatch.setattr(scanner, "_has_available_duplicate", lambda *_: False)


def _build(lib, names, seed=1):
    for offset, name in enumerate(names):
        make_wav(lib / name, freq_seed=seed + offset)


def _rows(db, **where):
    db.expire_all()
    return sorted(t.absolute_path.split("/lib/", 1)[-1] for t in db.exec(select(Track)).all()
                  if all(getattr(t, k) == v for k, v in where.items()))


def test_a_skipped_folder_is_never_walked(db, tmp_path):
    lib = tmp_path / "lib"
    _build(lib, PLAIN + SKIPPED)
    stats = scanner.scan(db, [lib], skips=[lib / "Downtempo"])
    assert (stats["added"], stats["scanned"], stats["warnings"]) == (2, 2, [])
    assert _rows(db) == ["Album/song.wav", "plain.wav"]


@pytest.mark.parametrize("mode", ["full", "delta"])
def test_known_tracks_in_a_skipped_folder_stay_as_they_are(db, tmp_path, mode):
    lib = tmp_path / "lib"
    _build(lib, PLAIN + SKIPPED)
    assert scanner.scan(db, [lib])["added"] == 4                     # the scan before the skip took them
    before = {t.absolute_path: (t.file_size, t.modified_time, t.last_scanned_at) for t in db.exec(select(Track)).all()}

    make_wav(lib / "Downtempo/a.wav", seconds=2.0, freq_seed=30)    # changed: a walk would re-read it
    (lib / "Downtempo/deep/b.wav").unlink()                         # gone: a walk would mark it missing
    make_wav(lib / "Downtempo/new.wav", freq_seed=31)               # new: a walk would add it
    stats = scanner.scan(db, [lib], mode=mode, skips=[lib / "Downtempo"])
    assert (stats["added"], stats["missing"], stats["updated"], stats["merged_moved"], stats["warnings"]) == (0, 0, 0, 0, [])
    assert _rows(db, missing=True) == [] and len(_rows(db)) == 4    # nothing removed, nothing missing
    db.expire_all()
    after = {t.absolute_path: (t.file_size, t.modified_time, t.last_scanned_at) for t in db.exec(select(Track)).all()}
    skipped = {path: value for path, value in after.items() if "/Downtempo/" in path}
    assert skipped == {path: value for path, value in before.items() if "/Downtempo/" in path}   # not re-read

    (lib / "plain.wav").unlink()                                    # outside the skip the walk is as before
    stats = scanner.scan(db, [lib], mode=mode, skips=[lib / "Downtempo"])
    assert stats["missing"] == 1 and _rows(db, missing=True) == ["plain.wav"]


def test_removing_the_skip_makes_the_next_scan_read_the_folder_again(db, tmp_path):
    lib = tmp_path / "lib"
    _build(lib, PLAIN + SKIPPED)
    scanner.scan(db, [lib])
    make_wav(lib / "Downtempo/a.wav", seconds=2.0, freq_seed=30)
    (lib / "Downtempo/deep/b.wav").unlink()
    make_wav(lib / "Downtempo/new.wav", freq_seed=31)
    scanner.scan(db, [lib], mode="delta", skips=[lib / "Downtempo"])
    stats = scanner.scan(db, [lib], mode="delta", skips=[])
    assert (stats["added"], stats["updated"], stats["missing"]) == (1, 1, 1)
    assert _rows(db, missing=True) == ["Downtempo/deep/b.wav"]


def test_a_skipped_folder_that_cannot_be_listed_keeps_the_root_complete(db, tmp_path):
    lib = tmp_path / "lib"
    _build(lib, PLAIN + SKIPPED)
    scanner.scan(db, [lib])
    locked = lib / "Downtempo"
    (lib / "plain.wav").unlink()
    locked.chmod(0)
    try:
        try:
            list(locked.iterdir())
        except PermissionError:
            pass
        else:
            pytest.skip("UNKNOWN: this user can list a folder without permissions, so the case cannot be built")
        unskipped = scanner.scan(db, [lib], mode="delta", skips=[])           # without the skip: no absence known
        assert unskipped["missing"] == 0 and any("missing-file detection skipped" in w for w in unskipped["warnings"])
        stats = scanner.scan(db, [lib], mode="delta", skips=[locked])
    finally:
        locked.chmod(0o700)
    assert stats["missing"] == 1 and stats["warnings"] == []
    assert _rows(db, missing=True) == ["plain.wav"]                          # the skipped tracks stay known


def test_a_scan_of_a_folder_inside_a_skipped_one_walks_and_marks_nothing(db, tmp_path):
    lib = tmp_path / "lib"
    _build(lib, PLAIN + SKIPPED)
    scanner.scan(db, [lib])
    (lib / "Downtempo/a.wav").unlink()
    stats = scanner.scan(db, [lib / "Downtempo"], skips=[lib / "Downtempo"])
    assert (stats["scanned"], stats["added"], stats["missing"]) == (0, 0, 0)
    assert _rows(db, missing=True) == []


def test_the_mass_missing_guard_counts_no_skipped_track(db, tmp_path):
    """Thirty known tracks the walk did not see would read as a mass loss and hold the whole folder back: skipped
    ones are not lost, so the one track that is really gone is marked, with no warning."""
    lib = tmp_path / "lib"
    _build(lib, tuple(f"Downtempo/{n:02}.wav" for n in range(30)) + ("one.wav", "two.wav"))
    scanner.scan(db, [lib])
    (lib / "one.wav").unlink()
    stats = scanner.scan(db, [lib], skips=[lib / "Downtempo"])
    assert stats["missing"] == 1 and stats["warnings"] == []
    assert _rows(db, missing=True) == ["one.wav"]


def test_a_known_hidden_track_in_a_skipped_folder_is_not_looked_up(db, tmp_path, monkeypatch):
    lib = tmp_path / "lib"
    _build(lib, ("plain.wav", "Downtempo/.stash/kept.wav"))
    with monkeypatch.context() as patch:
        patch.setattr(scanner, "_hidden", lambda name: False)
        scanner.scan(db, [lib])
    (lib / "Downtempo/.stash/kept.wav").unlink()
    stats = scanner.scan(db, [lib], skips=[lib / "Downtempo"])
    assert (stats["scanned"], stats["missing"]) == (1, 0)


# ── Kept in the folder-mapping file, read at every scan ─────────────────────────────────────────────────────────

@pytest.fixture
def mapped(tmp_path, monkeypatch):
    from app import config

    lib = tmp_path / "device" / "lib"
    target = tmp_path / "desktop-config.json"

    def write(skips):
        target.write_text(json.dumps({"version": 1, "library_roots": [{
            "root_key": "stable", "logical_prefix": "/origin/lib", "logical_flavor": "posix",
            "local_prefix": str(lib), "enabled": True}], "scan_skips": skips}))

    write({})
    monkeypatch.setenv("CRATEMIND_PATH_MAPPINGS_FILE", str(target))
    config.get_settings.cache_clear()
    paths._read_mappings.cache_clear()
    yield lib, write
    config.get_settings.cache_clear()
    paths._read_mappings.cache_clear()


def test_the_skips_come_from_the_mapping_file_relative_to_their_folder(db, mapped):
    lib, write = mapped
    _build(lib, PLAIN + SKIPPED)
    assert scan_skips.local_paths() == []
    write({"stable": ["Downtempo"], "unknown": ["x"]})
    assert scan_skips.local_paths() == [lib / "Downtempo"]        # read afresh: no restart, no cache to clear
    stats = scanner.scan(db, [lib])
    assert stats["added"] == 2
    assert sorted(t.absolute_path for t in db.exec(select(Track)).all()) == ["/origin/lib/Album/song.wav", "/origin/lib/plain.wav"]
    write({})
    assert scanner.scan(db, [lib], mode="delta")["added"] == 2   # the next scan reads the folder again


def test_a_damaged_skip_list_is_read_as_none(mapped, tmp_path):
    lib, write = mapped
    write({"stable": ["../outside", "/abs", "", "ok/sub", 7]})
    assert scan_skips.local_paths() == [lib / "ok" / "sub"]
    write("not a dict")
    assert scan_skips.local_paths() == []
    (tmp_path / "desktop-config.json").write_text("{ broken")
    assert scan_skips.local_paths() == []


def test_without_a_mapping_file_there_are_no_skips(db):
    from app import config

    assert config.get_settings().path_mappings_file == "" and scan_skips.local_paths() == []


# ── What PATCH /api/desktop/config takes ────────────────────────────────────────────────────────────────────────

def test_clean_takes_relative_paths_of_known_folders_only():
    assert scan_skips.clean({"a": ["Sub/Folder", "Sub/Folder", "Other"], "b": []}, {"a", "b"}) == {"a": ["Sub/Folder", "Other"]}
    assert scan_skips.clean({"a": ["Café"]}, {"a"}) == {"a": ["Café"]}         # NFC, as the scan compares
    for bad in (["../x"], ["/abs"], ["a//b"], [""], ["./a"], [7], "Sub"):
        with pytest.raises(ValueError):
            scan_skips.clean({"a": bad}, {"a"})
    with pytest.raises(ValueError, match="Άγνωστος φάκελος μουσικής"):
        scan_skips.clean({"z": ["x"]}, {"a"})


def test_the_skipped_view_compares_names_as_paths():
    skipped = scan_skips.Skipped(["/m/Café"])
    assert skipped.named("/m/Café") and skipped.holds("/m/Café/x/y.wav")
    assert not skipped.named("/m/Café/x") and not skipped.holds("/m/Cafe") and not skipped.holds("/m")
    assert not scan_skips.Skipped() and not scan_skips.Skipped().holds("/m")


def _desktop_root(tmp_path, music):
    root = tmp_path / "app-data"
    dataset = exchange.initialize_empty(root)
    from app.library_exchange.state import atomic_json, load_state

    descriptor = {"root_key": "R", "logical_prefix": "/Music", "logical_flavor": "posix"}
    atomic_json(dataset.exchange_state_path, {**load_state(dataset.exchange_state_path), "logical_roots": [descriptor]})
    atomic_json(root / "desktop-config.json", {"version": 1, "revision": "fixture", "library_roots": [
        {**descriptor, "local_prefix": str(music), "enabled": True}], "likes_album": "kept"})
    return root


def test_a_skips_patch_writes_the_config_and_needs_no_restart(tmp_path):
    music = tmp_path / "music"
    music.mkdir()
    root = _desktop_root(tmp_path, music)
    patch = {"scan_skips": {"R": ["Downtempo", "Old/2019"]}}
    value = desktop_config.patch_config(root, patch)
    assert desktop_config.restart_needed(patch) is False
    assert desktop_config.restart_needed({"library_roots": value["library_roots"]}) is True
    stored = json.loads((root / "desktop-config.json").read_text())
    assert stored["scan_skips"] == {"R": ["Downtempo", "Old/2019"]} and stored["likes_album"] == "kept"
    assert stored["revision"] == "fixture"                                   # the folders did not change
    assert desktop_config.view(desktop_config.read_config(root))["scan_skips"] == {"R": ["Downtempo", "Old/2019"]}

    with pytest.raises(ValueError):
        desktop_config.patch_config(root, {"scan_skips": {"other": ["x"]}})
    with pytest.raises(ValueError):
        desktop_config.patch_config(root, {"scan_skips": {"R": ["../up"]}})
    assert json.loads((root / "desktop-config.json").read_text())["scan_skips"] == {"R": ["Downtempo", "Old/2019"]}

    # A change of the folders keeps the skips; an older build's patch (folders only) keeps them too.
    value = desktop_config.patch_config(root, {"library_roots": value["library_roots"]})
    assert value["scan_skips"] == {"R": ["Downtempo", "Old/2019"]}
    assert desktop_config.patch_config(root, {"scan_skips": {}})["scan_skips"] == {}


@pytest.mark.parametrize("patch", [{"scan_skips": {"R": ["Old"]}}, "folders"])
def test_a_patch_reads_the_file_under_the_write_lock(tmp_path, monkeypatch, patch):
    """A folders PATCH that read the file before taking the lock would write a skips PATCH made meanwhile over."""
    music = tmp_path / "music"
    music.mkdir()
    root = _desktop_root(tmp_path, music)
    if patch == "folders":
        patch = {"library_roots": desktop_config.read_config(root)["library_roots"]}
    real, held = desktop_config.read_config, []
    monkeypatch.setattr(desktop_config, "read_config", lambda path: held.append(desktop_config._write_lock.locked()) or real(path))
    desktop_config.patch_config(root, patch)
    assert held == [True]


def test_the_view_shows_only_the_skips_of_the_folders_that_are_there():
    value = {"version": 1, "revision": "r", "library_roots": [{"root_key": "R"}],
             "scan_skips": {"R": ["a", "../b"], "gone": ["c"]}, "likes_album": "x"}
    assert desktop_config.view(value) == {"version": 1, "revision": "r", "library_roots": [{"root_key": "R"}],
                                          "scanned": {}, "scan_skips": {"R": ["a"]}}
    assert desktop_config.view({"version": 1, "revision": "r", "library_roots": []})["scan_skips"] == {}


def test_a_config_with_skips_still_parses_as_folder_mappings(tmp_path):
    """An older build reads the same file: the skips are a top-level key of their own, never a field of a folder."""
    value = {"version": 1, "library_roots": [{"root_key": "R", "logical_prefix": "/Music", "logical_flavor": "posix",
                                              "local_prefix": str(tmp_path), "enabled": True}], "scan_skips": {"R": ["a"]}}
    assert [m.root_key for m in paths.parse_mappings(value)] == ["R"]
