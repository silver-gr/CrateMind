"""A retag keeps the file quality and the list waveform: both are bound to the audio without its tags. Synthetic files only."""
import os
from datetime import UTC, datetime

import pytest
from mutagen.apev2 import APEv2
from mutagen.id3 import ID3, TIT2, TXXX
from sqlmodel import select

from app.models import Track
from app.services import audio_analysis as aa
from app.services import audio_quality as aq
from app.services import hashing, scanner, waveform_strip

FRAME = b"\xff\xfb\x90\x00" + bytes(range(256)) + b"\x55" * 157      # one MPEG-1 Layer III frame's length at 128 kbps


def _mp3(path, seed=0, frames=60):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"".join(FRAME[:4] + bytes((b + seed + n) % 256 for b in FRAME[4:]) for n in range(frames)))
    return path


def _tag(path, title, padding=0):
    tags = ID3()
    tags.add(TIT2(encoding=3, text=title))
    tags.add(TXXX(encoding=3, desc="pad", text="x" * padding))
    tags.save(path, v1=2)


def test_the_hash_reads_the_audio_and_not_the_tags(tmp_path):
    path = _mp3(tmp_path / "a.mp3")
    plain = hashing.mp3_audio_hash(path)
    assert plain
    _tag(path, "One")
    size = path.stat().st_size
    assert hashing.mp3_audio_hash(path) == plain
    _tag(path, "Another title", padding=20_000)                             # the tag grows and the audio moves
    assert path.stat().st_size > size and hashing.mp3_audio_hash(path) == plain
    ape = APEv2()
    ape["Title"] = "Three"
    ape.save(path)
    assert b"APETAGEX" in path.read_bytes() and hashing.mp3_audio_hash(path) == plain
    data = bytearray(path.read_bytes())
    data[data.index(FRAME[:4]) + 5_000] ^= 1                                # one bit of the audio
    path.write_bytes(data)
    assert hashing.mp3_audio_hash(path) not in (None, plain)


@pytest.mark.parametrize("content", [
    b"", b"\0" * 5000, b"ID3\x04\x00\x00\x00\x00\x00\x05hello", b"ID3\x04\x00\x00\x7f\x7f\x7f\x7f" + FRAME * 3,
    b"ID3\x04\x00\x00\xff\x00\x00\x05" + FRAME * 3, b"RIFF" + FRAME * 3, b"\xff\xf1\x50\x80" + b"\1" * 4000,  # ADTS AAC
    FRAME * 3 + b"APETAGEX" + b"\xd0\x07\0\0" + b"\xff\xff\xff\x7f" + b"\0" * 16,
])
def test_anything_odd_has_no_hash(tmp_path, content):
    path = tmp_path / "odd.mp3"
    path.write_bytes(content)
    assert hashing.mp3_audio_hash(path) is None


def test_other_formats_and_missing_files_have_no_hash(tmp_path):
    assert hashing.mp3_audio_hash(_mp3(tmp_path / "a.m4a")) is None
    assert hashing.mp3_audio_hash(tmp_path / "gone.mp3") is None


# ── the quality phase and the scan ───────────────────────────────────────────────────────────────────────────────


def _measure(monkeypatch, cutoff=20_000, before=None):
    def measure(path):
        if before:
            before()
        return {"claim": {"codec": "mp3", "kbps": 320, "lossless": False, "sample_rate": 44100},
                "measurement": {"cutoff_hz": cutoff, "clips_per_min": 0.0, "errors": 0, "seconds": 300.0, "music": True}}
    monkeypatch.setattr(aa.audio_quality, "measure", measure)


@pytest.fixture
def library(db, tmp_path, monkeypatch):
    """A scanned MP3 whose quality and list waveform are made. The fake file has no duration, so it is given one."""
    read = scanner._read_file_record
    monkeypatch.setattr(scanner, "_read_file_record", lambda *a: {**read(*a), "duration": 300.0})
    lib = tmp_path / "lib"
    path = _mp3(lib / "a.mp3")
    scanner.scan(db, [lib])
    row = db.exec(select(Track)).one()
    row.analyzed_at = row.loudness_measured_at = datetime.now(UTC)
    row.loudness_lufs = -8.0
    db.add(row)
    db.commit()
    stat = path.stat()
    waveform_strip._write_strip(row.id, {"size": stat.st_size, "mtime_ns": stat.st_mtime_ns}, (300.0, b"\1\2\3\4"))
    return lib, path, row


def _change(path, change):
    stat = path.stat()
    change()
    os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns + 5_123_456_789))


def _strip_is_current(row, path):
    return waveform_strip.current(row.id, path.stat().st_size, path.stat().st_mtime_ns)


def test_a_retag_keeps_the_quality_and_the_waveform(db, library, monkeypatch):
    lib, path, row = library
    _measure(monkeypatch)
    assert aa.detect_quality(db, [row.id]) == {"quality": 1, "quality_failed": 0}
    measured_at = row.quality_measured_at
    _change(path, lambda: _tag(path, "New title", padding=9000))
    assert scanner.scan(db, [lib])["updated"] == 1
    db.expire_all()
    assert (row.quality, row.quality_cutoff_hz, row.title) == ("ok", 20_000, "New title")
    assert row.quality_before_change is None
    assert row.quality_measured_at == measured_at.replace(tzinfo=None) or row.quality_measured_at == measured_at
    assert _strip_is_current(row, path) and waveform_strip._read_strip(row.id)[3] == b"\1\2\3\4"
    _change(path, lambda: _tag(path, "And again"))                          # the hash still stands after a retag
    scanner.scan(db, [lib])
    db.expire_all()
    assert row.quality == "ok" and _strip_is_current(row, path)


def test_new_audio_of_the_same_length_forgets_everything_measured_from_it(db, library, monkeypatch):
    lib, path, row = library
    _measure(monkeypatch, cutoff=16_000)
    aa.detect_quality(db, [row.id])
    row.quality_ignored_at = datetime.now(UTC)                              # «Αγνόησε» on the bad copy
    db.add(row)
    db.commit()
    _change(path, lambda: _mp3(path, seed=9))
    scanner.scan(db, [lib])
    db.expire_all()
    assert (row.quality, row.quality_before_change, row.quality_audio, row.quality_ignored_at) == (None, "transcode", None, None)
    assert row.loudness_lufs is None
    assert not _strip_is_current(row, path)


def test_a_measurement_without_a_hash_is_forgotten_as_before(db, library, monkeypatch):
    lib, path, row = library
    row.quality, row.quality_method, row.quality_measured_at = "ok", aq.METHOD, datetime.now(UTC)   # an older version's
    row.quality_ignored_at = datetime.now(UTC)
    db.add(row)
    db.commit()
    _change(path, lambda: _tag(path, "New"))
    scanner.scan(db, [lib])
    db.expire_all()
    assert (row.quality, row.quality_before_change, row.loudness_lufs) == (None, "ok", -8.0)
    assert row.quality_ignored_at is not None and not _strip_is_current(row, path)


def test_the_hash_of_another_measurement_does_not_count(db, library, monkeypatch):
    lib, path, row = library
    _measure(monkeypatch)
    aa.detect_quality(db, [row.id])
    row.quality, row.quality_measured_at = "low", datetime.now(UTC)         # an older app measured and left the column
    db.add(row)
    db.commit()
    _change(path, lambda: _tag(path, "New"))
    scanner.scan(db, [lib])
    db.expire_all()
    assert row.quality is None


@pytest.mark.parametrize("when", ["before", "during"])
def test_a_file_that_is_not_the_rows_stores_no_hash(db, library, monkeypatch, when):
    lib, path, row = library

    def replace():
        _change(path, lambda: _mp3(path, seed=3))

    if when == "before":
        replace()
    _measure(monkeypatch, before=replace if when == "during" else None)
    aa.detect_quality(db, [row.id])
    assert row.quality == "ok" and row.quality_audio is None


def test_a_damaged_verdict_stores_no_hash(db, library, monkeypatch):
    _lib, _path, row = library
    monkeypatch.setattr(aa.audio_quality, "measure", lambda path: {
        "claim": {"codec": "mp3", "kbps": 320, "lossless": False, "sample_rate": 44100},
        "measurement": {"cutoff_hz": None, "clips_per_min": 0.0, "errors": 99, "seconds": 300.0, "music": True}})
    aa.detect_quality(db, [row.id])
    assert row.quality == "damaged" and row.quality_audio is None


def test_the_hash_stays_out_of_the_answers():
    assert "quality_audio" not in Track(absolute_path="/a.mp3", quality_audio="x").model_dump()
    assert "quality_audio" in scanner.QUALITY_COLUMNS
