"""«Αντίγραφο μουσικής» (services/music_mirror.py, api/music_mirror.py): a one-way copy of the music onto another drive.

Every folder is made under tmp_path, with small hand-made files named like audio (the copy never decodes them). The
"other drive" is a folder of tmp_path: `_device` is patched to tell it apart, since tmp_path is one volume.
"""
from __future__ import annotations

import errno
import os
import re
import unicodedata
from pathlib import Path

import pytest

from app.services import music_mirror as mm


@pytest.fixture(autouse=True)
def _clean():
    mm._stop.clear()
    yield
    mm.stop()
    mm.wait()
    mm._stop.clear()


def _snapshot(folder: Path) -> dict[str, tuple[bytes, int, int]]:
    """Every file below `folder` (links not followed) with its bytes, modification time and inode."""
    out = {}
    for directory, _dirs, files in os.walk(folder):
        for name in files:
            path = Path(directory) / name
            if path.is_symlink():
                continue
            st = path.stat()
            out[str(path.relative_to(folder))] = (path.read_bytes(), st.st_mtime_ns, st.st_ino)
    return out


def _write(path: Path, data: bytes, mtime: int | None = None) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    if mtime is not None:
        os.utime(path, (mtime, mtime))
    return path


NFD_DIR = unicodedata.normalize("NFD", "Ψυχεδέλεια")
NFD_FILE = unicodedata.normalize("NFD", "Τρανς ένα.mp3")


@pytest.fixture
def library(tmp_path, monkeypatch):
    music = tmp_path / "drive-a" / "Music"
    _write(music / "Psy" / "one.mp3", b"one" * 1000, 1_700_000_000)
    _write(music / "Psy" / "two.flac", b"two" * 2000, 1_700_000_100)
    _write(music / NFD_DIR / NFD_FILE, b"greek" * 500, 1_700_000_200)
    _write(music / "Psy" / "cover.jpg", b"not audio")
    _write(music / ".hidden" / "skip.mp3", b"hidden folder")
    _write(music / "Psy" / "._one.mp3", b"mac side file")
    outside = tmp_path / "elsewhere"
    _write(outside / "far.mp3", b"far away")
    (music / "Psy" / "link-out.mp3").symlink_to(outside / "far.mp3")
    (music / "Linked folder").symlink_to(outside, target_is_directory=True)
    dest = tmp_path / "drive-b" / "Copy"
    dest.mkdir(parents=True)
    drive_b = (tmp_path / "drive-b").resolve()
    monkeypatch.setattr(mm, "_device", lambda path: 2 if Path(path).resolve().is_relative_to(drive_b) else 1)
    return music, dest, [mm.Source("Music", music)]


def _files(folder: Path) -> list[str]:
    return sorted(unicodedata.normalize("NFC", str(p.relative_to(folder))) for p in folder.rglob("*") if p.is_file())


def test_a_copy_takes_every_audio_file_and_leaves_the_music_as_it_was(library):
    music, dest, found = library
    before = _snapshot(music)
    record = mm.run_copy(found, dest)
    assert record["status"] == "done", record
    assert record["copied"] == 3 and record["unchanged"] == 0 and record["failed"] == 0
    assert record["links"] == 1                             # the link that leads out of the music folder
    assert _files(dest) == sorted(["Music/Psy/one.mp3", "Music/Psy/two.flac",
                                   unicodedata.normalize("NFC", f"Music/{NFD_DIR}/{NFD_FILE}")])
    for rel in ("Psy/one.mp3", "Psy/two.flac", f"{NFD_DIR}/{NFD_FILE}"):
        source, copy = music / rel, dest / "Music" / rel
        assert copy.read_bytes() == source.read_bytes()
        assert copy.stat().st_mtime_ns == source.stat().st_mtime_ns
    assert _snapshot(music) == before                      # bytes, times and inodes of the source: untouched
    assert not list(dest.rglob(f"{mm.TEMP_PREFIX}*"))

    again = mm.run_copy(found, dest)
    assert (again["copied"], again["unchanged"], again["status"]) == (0, 3, "done")
    assert _snapshot(music) == before


def test_a_changed_file_is_copied_again_and_the_earlier_copy_is_kept(library):
    music, dest, found = library
    mm.run_copy(found, dest)
    _write(music / "Psy" / "one.mp3", b"retagged" * 600, 1_700_100_000)        # another size
    _write(music / "Psy" / "two.flac", b"TWO" * 2000, 1_700_100_000)            # same size, other bytes and time
    record = mm.run_copy(found, dest)
    assert (record["copied"], record["unchanged"]) == (2, 1), record
    assert (dest / "Music/Psy/one.mp3").read_bytes() == b"retagged" * 600
    assert (dest / "Music/Psy/two.flac").read_bytes() == b"TWO" * 2000
    kept = sorted(p.relative_to(dest / mm.PREVIOUS_DIR) for p in (dest / mm.PREVIOUS_DIR).rglob("*") if p.is_file())
    assert [str(p.relative_to(p.parts[0])) for p in kept] == ["Music/Psy/one.mp3", "Music/Psy/two.flac"]
    assert (dest / mm.PREVIOUS_DIR / kept[0]).read_bytes() == b"one" * 1000


def test_a_file_changed_while_it_was_compared_keeps_the_old_time_on_its_copy(library, monkeypatch):
    music, dest, found = library
    mm.run_copy(found, dest)
    source = music / "Psy" / "one.mp3"
    os.utime(source, (1_800_000_000, 1_800_000_000))
    copy = dest / "Music/Psy/one.mp3"
    old = copy.stat().st_mtime_ns
    real = mm.digest

    def touched(path):
        value = real(path)
        if path == copy:
            os.utime(source, (1_900_000_000, 1_900_000_000))   # retagged by another app, same size, meanwhile
        return value

    monkeypatch.setattr(mm, "digest", touched)
    record = mm.run_copy(found, dest)
    assert record["failures"] == [{"path": "Music/Psy/one.mp3", "reason": "changed"}]
    assert copy.stat().st_mtime_ns == old                   # so the next run compares it again


def test_a_copy_whose_time_cannot_be_set_is_still_unchanged(library, monkeypatch):
    music, dest, found = library
    mm.run_copy(found, dest)
    os.utime(music / "Psy" / "one.mp3", (1_800_000_000, 1_800_000_000))
    real = os.utime

    def refused(path, *args, **kw):
        if Path(path).is_relative_to(dest):
            raise OSError(errno.EINVAL, "Invalid argument")  # FAT before 1980, a read-only copy
        return real(path, *args, **kw)

    monkeypatch.setattr(mm.os, "utime", refused)
    record = mm.run_copy(found, dest)
    assert (record["unchanged"], record["failed"]) == (3, 0)


def test_same_size_and_bytes_with_another_time_is_unchanged(library):
    music, dest, found = library
    mm.run_copy(found, dest)
    os.utime(music / "Psy" / "one.mp3", (1_800_000_000, 1_800_000_000))
    record = mm.run_copy(found, dest)
    assert (record["copied"], record["unchanged"]) == (0, 3)
    assert (dest / "Music/Psy/one.mp3").stat().st_mtime_ns == (music / "Psy/one.mp3").stat().st_mtime_ns
    assert not (dest / mm.PREVIOUS_DIR).exists()


def test_a_time_shift_on_every_file_never_stops_a_copy_for_room(library, monkeypatch):
    """FAT across summer time, another time zone, music moved by a tool that drops times: same bytes, other times.
    Those files are hashed, not written, so they need no room."""
    music, dest, found = library
    mm.run_copy(found, dest)
    for path in (music / "Psy" / "one.mp3", music / "Psy" / "two.flac", music / NFD_DIR / NFD_FILE):
        st = path.stat()
        os.utime(path, ns=(st.st_atime_ns, st.st_mtime_ns + 3600 * 10**9))
    monkeypatch.setattr(mm, "_free", lambda _dest: mm.RESERVE_BYTES + 10)
    record = mm.run_copy(found, dest)
    assert (record["status"], record["copied"], record["unchanged"], record["needed"]) == ("done", 0, 3, 0)
    assert mm.run_copy(found, dest)["unchanged"] == 3    # the copies took the new times


def test_a_music_drive_pulled_in_the_middle_stops_the_run(library, monkeypatch):
    music, dest, found = library
    calls: list[int] = []
    pull = [True]

    def pull_after_the_first_file():
        calls.append(1)
        if pull[0] and len(calls) == 2:
            music.rename(music.with_name("Pulled"))

    monkeypatch.setattr(mm, "_wait_for_decks", pull_after_the_first_file)
    record = mm.run_copy(found, dest)
    assert (record["status"], record["copied"], record["failed"]) == ("music_away", 1, 0)
    music.with_name("Pulled").rename(music)
    pull[0] = False
    assert mm.run_copy(found, dest)["status"] == "done"
    calls.clear()
    pull[0] = True
    record = mm.run_verify(found, dest)
    assert (record["status"], record["matched"], record["failed"]) == ("music_away", 1, 0)
    music.with_name("Pulled").rename(music)


def test_files_only_in_the_copy_are_listed_and_never_deleted(library):
    music, dest, found = library
    mm.run_copy(found, dest)
    (music / "Psy" / "two.flac").rename(music.parent / "moved-away.flac")
    _write(dest / "Music" / "Old" / "mine.wav", b"kept")
    record = mm.run_copy(found, dest)
    assert record["only_in_copy"] == 2
    assert record["only_in_copy_list"] == ["Music/Old/mine.wav", "Music/Psy/two.flac"]
    assert (dest / "Music/Psy/two.flac").is_file() and (dest / "Music/Old/mine.wav").read_bytes() == b"kept"


def test_a_stopped_run_resumes_and_an_unfinished_temporary_file_is_cleared(library, monkeypatch):
    music, dest, found = library
    real = mm.copy_one

    def once(*args):
        real(*args)
        mm._stop.set()                                      # «Διακοπή» pressed while the first file was copied

    monkeypatch.setattr(mm, "copy_one", once)
    first = mm.run_copy(found, dest)
    assert (first["status"], first["copied"]) == ("stopped", 1)
    monkeypatch.setattr(mm, "copy_one", real)
    mm._stop.clear()
    leftover = _write(dest / "Music" / "Psy" / f"{mm.TEMP_PREFIX}abc.part", b"half a file")   # a crash's leftover
    second = mm.run_copy(found, dest)
    assert (second["status"], second["copied"], second["unchanged"]) == ("done", 2, 1)
    assert not leftover.exists()
    assert len(_files(dest)) == 3


def test_a_full_drive_stops_cleanly(library, monkeypatch):
    music, dest, found = library
    calls = []

    def full(fd):
        calls.append(fd)
        if len(calls) == 2:
            raise OSError(errno.ENOSPC, "No space left on device")
        os.fsync(fd)

    monkeypatch.setattr(mm, "_full_sync", full)
    record = mm.run_copy(found, dest)
    assert (record["status"], record["copied"]) == ("full", 1)
    assert len(_files(dest)) == 1                           # the first file whole, nothing of the second
    assert not list(dest.rglob(f"{mm.TEMP_PREFIX}*"))


def test_a_full_drive_still_stops_when_its_temporary_file_cannot_go(library, monkeypatch):
    music, dest, found = library
    real_unlink, calls = Path.unlink, []

    def stuck(self, missing_ok=False):
        if self.name.startswith(mm.TEMP_PREFIX) and self.exists():
            raise OSError(errno.EIO, "Input/output error")  # a pulled cable: the cleanup fails too
        return real_unlink(self, missing_ok=missing_ok)

    def full(fd):
        calls.append(fd)
        if len(calls) == 2:
            raise OSError(errno.ENOSPC, "No space left on device")
        os.fsync(fd)

    monkeypatch.setattr(Path, "unlink", stuck)
    monkeypatch.setattr(mm, "_full_sync", full)
    record = mm.run_copy(found, dest)
    assert (record["status"], record["copied"], record["failed"]) == ("full", 1, 0)


def test_a_leftover_that_cannot_be_removed_does_not_stop_the_run(library, monkeypatch):
    music, dest, found = library
    leftover = _write(dest / "Music" / f"{mm.TEMP_PREFIX}old.part", b"half")
    real_unlink = Path.unlink

    def locked(self, missing_ok=False):
        if self == leftover:
            raise PermissionError(errno.EPERM, "locked")
        return real_unlink(self, missing_ok=missing_ok)

    monkeypatch.setattr(Path, "unlink", locked)
    record = mm.run_copy(found, dest)
    assert (record["status"], record["copied"]) == ("done", 3) and leftover.exists()


def test_no_run_starts_when_the_files_cannot_fit(library, monkeypatch):
    music, dest, found = library
    monkeypatch.setattr(mm, "_free", lambda _dest: mm.RESERVE_BYTES + 10)
    record = mm.run_copy(found, dest)
    assert record["status"] == "no_room" and record["copied"] == 0 and record["needed"] > 10
    assert _files(dest) == []


def test_a_copy_that_reads_back_wrong_is_not_kept(library, monkeypatch):
    music, dest, found = library
    real = mm.digest
    monkeypatch.setattr(mm, "digest", lambda path: "x" if path.name.startswith(mm.TEMP_PREFIX) else real(path))
    record = mm.run_copy(found, dest)
    assert record["failed"] == 3 and record["copied"] == 0
    assert {failure["reason"] for failure in record["failures"]} == {"read_back"}
    assert _files(dest) == []


def test_a_linked_folder_in_the_copy_is_never_written_through(library, tmp_path):
    music, dest, found = library
    _write(music / "Psy" / "Deep" / "three.mp3", b"deep" * 100, 1_700_000_300)   # a folder below the link
    victim = tmp_path / "victim"
    victim.mkdir()
    (dest / "Music").mkdir()
    (dest / "Music" / "Psy").symlink_to(victim, target_is_directory=True)
    record = mm.run_copy(found, dest)
    assert record["copied"] == 1 and record["failed"] == 3
    assert {failure["reason"] for failure in record["failures"]} == {"link"}
    assert list(victim.iterdir()) == []                     # not even a «Deep» folder made through the link


def test_a_linked_file_in_the_copy_is_not_a_copy(library, tmp_path):
    music, dest, found = library
    mm.run_copy(found, dest)
    copy = dest / "Music/Psy/one.mp3"
    elsewhere = _write(tmp_path / "elsewhere-copy" / "one.mp3", copy.read_bytes())
    os.utime(elsewhere, ns=(copy.stat().st_atime_ns, copy.stat().st_mtime_ns))
    copy.unlink()
    copy.symlink_to(elsewhere)                              # a link in the copy's place, to identical bytes
    record = mm.run_copy(found, dest)
    assert record["copied"] == 1 and not copy.is_symlink() and copy.read_bytes() == b"one" * 1000
    assert elsewhere.read_bytes() == b"one" * 1000          # the link's target is left as it was
    assert next((dest / mm.PREVIOUS_DIR).rglob("one.mp3")).is_symlink()   # the link itself kept aside


def test_a_drive_pulled_in_the_middle_is_never_created_again(library, monkeypatch):
    music, dest, found = library
    real = mm.copy_one
    moved = dest.with_name("pulled")

    def then_pulled(*args):
        real(*args)
        dest.rename(moved)                                  # the destination is gone after the first file

    monkeypatch.setattr(mm, "copy_one", then_pulled)
    record = mm.run_copy(found, dest)
    assert (record["status"], record["copied"]) == ("away", 1)
    assert not dest.exists()                                # nothing made where it was


def test_a_drive_that_is_another_one_now_stops_the_run(library, monkeypatch):
    music, dest, found = library
    real, calls = mm.copy_one, []

    def then_other(*args):
        real(*args)
        calls.append(1)
        monkeypatch.setattr(mm, "_device", lambda path: 3)  # an empty mount point left on another disk, say

    monkeypatch.setattr(mm, "copy_one", then_other)
    record = mm.run_copy(found, dest)
    assert (record["status"], record["copied"], len(calls)) == ("away", 1, 1)


def test_names_match_up_to_case_and_new_files_join_the_folder_there(library):
    music, dest, found = library
    for name in ("one.mp3", "two.flac"):                    # an earlier copy of «Psy» spelled «psy»
        source = music / "Psy" / name
        copy = _write(dest / "Music" / "psy" / name, source.read_bytes())
        os.utime(copy, ns=(source.stat().st_atime_ns, source.stat().st_mtime_ns))
    _write(music / "Psy" / "three.mp3", b"three" * 10, 1_700_000_400)
    record = mm.run_copy(found, dest)
    assert (record["copied"], record["unchanged"], record["only_in_copy"]) == (2, 2, 0), record
    nfc = {unicodedata.normalize("NFC", name) for name in os.listdir(dest / "Music")}
    assert nfc == {"psy", unicodedata.normalize("NFC", NFD_DIR)}   # no second «Psy» beside «psy»
    assert (dest / "Music" / "psy" / "three.mp3").read_bytes() == b"three" * 10
    assert not (dest / mm.PREVIOUS_DIR).exists()
    assert mm.run_copy(found, dest)["copied"] == 0          # and the next run finds everything in place


def test_two_names_that_differ_only_in_capitals_are_a_clash(library, monkeypatch):
    music, dest, found = library
    real = mm._audio_files
    other = _write(music.parent / "other" / "ONE.mp3", b"capitals" * 10)

    def with_twin(root, **kw):
        files, links, unlisted = real(root, **kw)
        if root == music:
            files["psy/one.mp3"] = other                    # what a case-sensitive music drive could hold
        return files, links, unlisted

    monkeypatch.setattr(mm, "_audio_files", with_twin)
    record = mm.run_copy(found, dest)
    assert record["copied"] == 3 and record["failures"] == [{"path": "Music/psy/one.mp3", "reason": "clash"}]
    assert mm.run_copy(found, dest)["copied"] == 0          # never copied over each other run after run


def test_a_music_folder_that_cannot_be_listed_is_a_failure_not_a_pass(library):
    music, dest, found = library
    if os.name != "posix" or os.geteuid() == 0:
        pytest.skip("UNKNOWN: a folder that cannot be listed needs POSIX permissions and a user that is not root")
    mm.run_copy(found, dest)
    locked = music / "Psy"
    locked.chmod(0o000)
    try:
        record = mm.run_copy(found, dest)
        verify = mm.run_verify(found, dest)
    finally:
        locked.chmod(0o755)
    assert {"path": "Music/Psy", "reason": "unlisted"} in record["failures"]
    assert record["only_in_copy"] == 0                      # its copies are not called «only in the copy»
    assert {"path": "Music/Psy", "reason": "unlisted"} in verify["failures"] and verify["only_in_copy"] == 0


def test_a_music_folder_that_is_gone_is_a_failure(library, tmp_path):
    music, dest, found = library
    gone = [*found, mm.Source("Other", tmp_path / "unplugged")]
    record = mm.run_copy(gone, dest)
    assert {"path": "Other", "reason": "unlisted"} in record["failures"] and record["copied"] == 3


def test_a_copy_folder_that_is_a_link_into_the_music_is_never_used(library):
    music, dest, found = library
    (dest / "Music").symlink_to(music, target_is_directory=True)
    before = _snapshot(music)
    record = mm.run_copy(found, dest)
    assert (record["copied"], record["failed"], record["unchanged"]) == (0, 3, 0)
    assert {failure["reason"] for failure in record["failures"]} == {"link"}
    assert _snapshot(music) == before
    verify = mm.run_verify(found, dest)
    assert verify["matched"] == 0 and verify["failed"] == 3


def test_earlier_versions_are_never_moved_through_a_link(library, tmp_path):
    music, dest, found = library
    mm.run_copy(found, dest)
    victim = tmp_path / "victim"
    victim.mkdir()
    (dest / mm.PREVIOUS_DIR).symlink_to(victim, target_is_directory=True)
    _write(music / "Psy" / "one.mp3", b"retagged" * 600, 1_700_100_000)
    record = mm.run_copy(found, dest)
    assert record["copied"] == 0 and [f["reason"] for f in record["failures"]] == ["link"]
    assert list(victim.iterdir()) == []
    assert (dest / "Music/Psy/one.mp3").read_bytes() == b"one" * 1000     # the earlier copy stays in place


def test_an_nfc_copy_of_an_nfd_name_is_the_same_file(library):
    music, dest, found = library
    nfc = dest / "Music" / unicodedata.normalize("NFC", NFD_DIR) / unicodedata.normalize("NFC", NFD_FILE)
    source = music / NFD_DIR / NFD_FILE
    _write(nfc, source.read_bytes())
    os.utime(nfc, ns=(source.stat().st_atime_ns, source.stat().st_mtime_ns))
    record = mm.run_copy(found, dest)
    assert record["copied"] == 2 and record["unchanged"] == 1 and record["only_in_copy"] == 0


def test_verify_compares_both_sides_and_writes_nothing(library):
    music, dest, found = library
    mm.run_copy(found, dest)
    copy = dest / "Music/Psy/one.mp3"
    st = copy.stat()
    copy.write_bytes(b"ONE" * 1000)                         # damaged on the copy's drive, same size and time
    os.utime(copy, ns=(st.st_atime_ns, st.st_mtime_ns))
    (dest / "Music/Psy/two.flac").unlink()
    before_music, before_copy = _snapshot(music), _snapshot(dest)
    record = mm.run_verify(found, dest)
    assert (record["matched"], record["differs"], record["missing"]) == (1, 1, 1), record
    assert {f["reason"] for f in record["failures"]} == {"differs", "missing"}
    assert _snapshot(music) == before_music and _snapshot(dest) == before_copy


# ---- the check -----------------------------------------------------------------------------------------------

def test_the_check_refuses_music_app_data_same_drive_missing_and_unwritable(tmp_path, monkeypatch):
    music = tmp_path / "Music"
    (music / "Psy").mkdir(parents=True)
    app_data = tmp_path / "app-data"
    (app_data / "backups").mkdir(parents=True)
    same_drive = tmp_path / "Copy on the same drive"
    same_drive.mkdir()
    (tmp_path / "a-file").write_text("x")

    def check(folder):
        return mm.check(folder, music=[music], app_data=app_data)

    assert check(tmp_path / "nowhere") == mm.NOT_FOUND
    assert check(tmp_path / "a-file") == mm.NOT_FOUND
    assert check(music) == mm.IS_MUSIC
    assert check(music / "Psy") == mm.IN_MUSIC.format(music=music)
    assert check(tmp_path) == mm.HOLDS_MUSIC.format(music=music)
    assert check(app_data / "backups") == mm.IN_APP_DATA
    assert check(same_drive) == mm.SAME_VOLUME.format(music=music)   # tmp_path is one volume
    other = (tmp_path / "other").resolve()
    other.mkdir()
    monkeypatch.setattr(mm, "_device", lambda path: 2 if Path(path).resolve().is_relative_to(other) else 1)
    assert check(other) is None
    assert os.listdir(other) == []


def test_a_folder_that_cannot_be_written_is_refused_for_a_copy_but_not_for_verify(tmp_path, monkeypatch):
    if os.name != "posix" or os.geteuid() == 0:
        pytest.skip("UNKNOWN: a read-only folder needs POSIX permissions and a user that is not root")
    music = tmp_path / "Music"
    music.mkdir()
    other = (tmp_path / "other").resolve()
    other.mkdir()
    monkeypatch.setattr(mm, "_device", lambda path: 2 if Path(path).resolve().is_relative_to(other) else 1)
    other.chmod(0o500)
    try:
        assert mm.check(other, music=[music], app_data=None) == mm.NOT_WRITABLE
        assert mm.check(other, music=[music], app_data=None, writable=False) is None
    finally:
        other.chmod(0o700)
    assert os.listdir(other) == []


def test_the_install_question_knows_a_copy_runs(monkeypatch):
    from app.desktop_runtime import native_actions

    monkeypatch.setattr(mm, "_running", lambda: True)
    assert native_actions._work_running() is True


def test_waiting_for_the_decks_ends_when_they_stop(monkeypatch):
    import app.api.deck_rescue as rescue

    answers = iter([True, True, False])
    monkeypatch.setattr(rescue, "deck_playing", lambda: next(answers))
    monkeypatch.setattr(mm, "DECK_WAIT_S", 0.01)
    mm._set_progress(kind="copy", phase="copying")
    seen = []
    real_wait = mm._stop.wait
    monkeypatch.setattr(mm._stop, "wait", lambda t: (seen.append(mm._progress["waiting"]), real_wait(t))[1])
    mm._wait_for_decks()
    assert seen == [True, True] and mm._progress["waiting"] is False


def test_reasons_are_greek():
    for name in ("NOT_FOUND", "IS_MUSIC", "IN_MUSIC", "HOLDS_MUSIC", "IN_APP_DATA", "SAME_VOLUME", "NOT_WRITABLE",
                 "NO_DESTINATION", "AWAY", "NO_SOURCES", "RUNNING", "DESKTOP_ONLY", "PREVIOUS_DIR"):
        assert re.search(r"[Ͱ-Ͽ]", getattr(mm, name)), name


def test_folder_names_in_the_copy_are_unique(tmp_path, monkeypatch):
    a, b = tmp_path / "x" / "Music", tmp_path / "y" / "Music"
    a.mkdir(parents=True)
    b.mkdir(parents=True)
    import app.config as cfg

    def found_with(roots):
        monkeypatch.setenv("CRATEMIND_LIBRARY_ROOTS", ",".join(str(root) for root in roots))
        cfg.get_settings.cache_clear()
        try:
            return mm.sources()
        finally:
            cfg.get_settings.cache_clear()

    found, away = found_with([a, b, tmp_path / "gone"])
    assert [(s.name, s.path) for s in found] == [("Music", a), ("Music (2)", b)]
    assert away == [str(tmp_path / "gone")]
    unplugged = tmp_path / "z" / "Music"                    # «Music» of a drive that is away keeps its name
    found, away = found_with([unplugged, b])
    assert [(s.name, s.path) for s in found] == [("Music (2)", b)] and away == [str(unplugged)]


def test_a_folder_keeps_its_name_in_the_copy_when_another_of_the_same_name_comes_or_goes(tmp_path, monkeypatch):
    """root_keys are random: a new folder may sort before an old one. Names a run used are kept by key."""
    import json
    from types import SimpleNamespace

    from app.services import library_paths

    root = tmp_path / "app-data"
    root.mkdir()
    x, y, z = (tmp_path / side / "Music" for side in "xyz")
    for folder in (x, y, z):
        folder.mkdir(parents=True)
    mapping = lambda key, path: library_paths.LibraryRootMapping(key, str(path), "posix", str(path))  # noqa: E731
    current: list = []
    monkeypatch.setattr(library_paths, "load_path_mappings", lambda _settings: tuple(current))
    monkeypatch.setattr(mm, "_app_data", lambda _settings: root)
    settings = SimpleNamespace(roots=[])

    def names():
        found, _away, every = mm._named(settings)
        (root / mm.RECORD_FILE).write_text(json.dumps({mm.NAMES_KEY: every}))   # as `start` keeps them
        return [(source.name, source.path) for source in found]

    current[:] = [mapping("b", x)]
    assert names() == [("Music", x)]
    current[:] = [mapping("a", y), mapping("b", x)]         # «a» sorts first, but «Music» is x's
    assert names() == [("Music (2)", y), ("Music", x)]
    current[:] = [mapping("a", y), mapping("c", z)]         # x removed: y keeps its name, z never takes x's
    assert names() == [("Music (2)", y), ("Music (3)", z)]


def test_a_whole_drive_gets_a_folder_name_every_drive_takes():
    assert mm._base_name("E:\\") == "E" and mm._base_name("E:") == "E"
    assert mm._base_name("/") == "Μουσική" and mm._base_name("/Volumes/A:B?. ") == "AB"
    assert mm._base_name("/Volumes/Drive/Ψυχεδέλεια/") == "Ψυχεδέλεια"


def test_file_errors_reach_the_page_in_greek():
    import json

    from app.services import export_folder

    assert export_folder.error_text(OSError(errno.ENOSPC, "No space left on device")) == export_folder.FILES_FAILED
    assert export_folder.error_text(json.JSONDecodeError("Expecting value", "", 0)) == export_folder.FILES_FAILED
    assert export_folder.error_text(ValueError("Μη συμβατή έκδοση ρυθμίσεων.")) == "Μη συμβατή έκδοση ρυθμίσεων."
    for route in ("api/music_mirror.py", "api/export_folder.py"):
        text = (Path(mm.__file__).parents[1] / route).read_text(encoding="utf-8")
        assert "str(error)" not in text and "export_folder.error_text(error)" in text, route


# ---- through the desktop routes ------------------------------------------------------------------------------

def test_routes_choose_run_verify_and_report(tmp_path, monkeypatch):
    from tests.test_export_folder import _dataset, _launch

    root, music, _resting = _dataset(tmp_path)
    _write(music / "Psy" / "a.mp3", b"a" * 100, 1_700_000_000)
    _write(music / "Psy" / "b.wav", b"b" * 200, 1_700_000_000)
    drive_b = (tmp_path / "drive-b").resolve()
    dest = drive_b / "Backup"
    dest.mkdir(parents=True)
    monkeypatch.setattr(mm, "_device", lambda path: 2 if Path(path).resolve().is_relative_to(drive_b) else 1)
    before = _snapshot(music)
    with _launch(monkeypatch, root) as (client, shell):
        state = client.get("/api/music-mirror").json()
        assert state["destination"] is None and state["running"] is None and state["last_copy"] is None
        assert [folder["name"] for folder in state["folders"]] == ["Music"]   # the switched-off folder is not taken
        assert client.post("/api/music-mirror/run", json={"kind": "copy"}).status_code == 409   # no destination yet

        shell.picked = music / "Psy"
        refused = client.post("/api/music-mirror/destination")
        assert refused.status_code == 422 and "μουσικής" in refused.json()["detail"]
        shell.picked = None
        assert client.post("/api/music-mirror/destination").json()["canceled"] is True
        shell.picked = dest
        chosen = client.post("/api/music-mirror/destination")
        assert chosen.status_code == 200, chosen.text
        assert chosen.json()["destination"] == {"path": str(dest), "available": True}
        assert [action for action, _ in shell.calls] == ["pick_export_dir"] * 3

        assert client.post("/api/music-mirror/run", json={"kind": "copy"}).status_code == 200
        mm.wait()
        last = client.get("/api/music-mirror").json()["last_copy"]
        assert (last["status"], last["copied"], last["destination"]) == ("done", 2, str(dest))
        assert (dest / "Music/Psy/b.wav").read_bytes() == b"b" * 200

        assert client.post("/api/music-mirror/run", json={"kind": "verify"}).status_code == 200
        mm.wait()
        verify = client.get("/api/music-mirror").json()["last_verify"]
        assert (verify["status"], verify["matched"]) == ("done", 2)
        assert client.post("/api/music-mirror/run", json={"kind": "nope"}).status_code == 422
        assert client.post("/api/music-mirror/stop").status_code == 200
    assert _snapshot(music) == before
    import json
    assert "Music" in json.loads((root / mm.RECORD_FILE).read_text(encoding="utf-8"))[mm.NAMES_KEY].values()


def test_a_run_under_way_refuses_a_second_and_stops_on_request(tmp_path, monkeypatch):
    import threading

    from tests.test_export_folder import _dataset, _launch

    root, music, _resting = _dataset(tmp_path)
    _write(music / "Psy" / "a.mp3", b"a" * 100, 1_700_000_000)
    _write(music / "Psy" / "b.mp3", b"b" * 100, 1_700_000_000)
    drive_b = (tmp_path / "drive-b").resolve()
    dest, other = drive_b / "Backup", drive_b / "Other"
    dest.mkdir(parents=True)
    other.mkdir()
    monkeypatch.setattr(mm, "_device", lambda path: 2 if Path(path).resolve().is_relative_to(drive_b) else 1)
    gate, held = threading.Event(), threading.Event()

    def decks_playing():                                    # the decks hold the run before its first file
        held.set()
        gate.wait(10)

    monkeypatch.setattr(mm, "_wait_for_decks", decks_playing)
    with _launch(monkeypatch, root) as (client, shell):
        shell.picked = dest
        assert client.post("/api/music-mirror/destination").status_code == 200
        assert client.post("/api/music-mirror/run", json={"kind": "copy"}).status_code == 200
        assert held.wait(10)
        assert client.get("/api/music-mirror").json()["running"]["kind"] == "copy"
        assert client.post("/api/music-mirror/run", json={"kind": "verify"}).status_code == 409
        assert client.post("/api/music-mirror/destination").status_code == 409
        stopping = client.post("/api/music-mirror/stop").json()["running"]
        assert stopping["stopping"] is True
        gate.set()
        mm.wait()
        state = client.get("/api/music-mirror").json()
        assert state["running"] is None and (state["last_copy"]["status"], state["last_copy"]["copied"]) == ("stopped", 0)
        assert mm.stop() is False                           # a late press stops nothing
        shell.picked = other                                # the records of another folder are not shown for this one
        assert client.post("/api/music-mirror/destination").json()["last_copy"] is None
    assert not list(dest.rglob("*.mp3"))


def test_the_web_runner_answers_501(tmp_path, monkeypatch):
    from tests.test_export_folder import _dataset, _launch

    root, _music, _resting = _dataset(tmp_path)
    with _launch(monkeypatch, root, profile="web") as (client, _shell):
        assert client.get("/api/music-mirror").status_code == 501
        assert client.post("/api/music-mirror/destination").status_code == 501
        assert client.post("/api/music-mirror/run", json={"kind": "copy"}).status_code == 501
        assert client.post("/api/music-mirror/stop").status_code == 501
