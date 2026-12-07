"""AIFF NAME and AUTH (services/metadata_reader.py): an .aif/.aiff file without an ID3 title or artist gives its own
text chunks instead, read-only. An ID3 frame still wins, field by field, and the raw_* columns («Καθαρά ονόματα»)
take the same values. Every file is AIFF bytes built here in tmp_path; none is a real music file."""
from __future__ import annotations

import os

import pytest
from mutagen.aiff import AIFF
from mutagen.id3 import TIT2, TPE1
from sqlmodel import select

from app.models import Track
from app.services import metadata_reader, scanner

RATE_44100 = bytes.fromhex("400EAC44000000000000")  # 44,100 as the 80-bit float of a COMM chunk


def _chunk(chunk_id: bytes, data: bytes, size: int | None = None) -> bytes:
    return chunk_id + (len(data) if size is None else size).to_bytes(4, "big") + data + (b"\0" if len(data) % 2 else b"")


def _aiff(path, *chunks: bytes, form=b"AIFF", frames=8) -> object:
    comm = _chunk(b"COMM", (1).to_bytes(2, "big") + frames.to_bytes(4, "big") + (16).to_bytes(2, "big") + RATE_44100)
    ssnd = _chunk(b"SSND", bytes(8) + bytes(frames * 2))
    body = form + comm + b"".join(chunks) + ssnd
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"FORM" + len(body).to_bytes(4, "big") + body)
    return path


def _with_id3(path, **frames):
    audio = AIFF(path)
    if audio.tags is None:
        audio.add_tags()
    for frame in frames.values():
        audio.tags.add(frame)
    audio.save()
    return path


def test_name_and_auth_stand_in_for_missing_id3(tmp_path):
    path = _aiff(tmp_path / "track01.aif", _chunk(b"NAME", b"Sunrise Ritual"), _chunk(b"AUTH", b"Ajja"))
    tags = metadata_reader.read_tags(path)
    assert (tags["title"], tags["artist"]) == ("Sunrise Ritual", "Ajja")
    assert (tags["raw_title"], tags["raw_artist"], tags["raw_state"]) == ("Sunrise Ritual", "Ajja", "ok")


def test_an_id3_frame_still_wins_field_by_field(tmp_path):
    path = _aiff(tmp_path / "x.aiff", _chunk(b"NAME", b"Chunk Title"), _chunk(b"AUTH", b"Chunk Artist"))
    _with_id3(path, title=TIT2(encoding=3, text=["Tag Title"]))
    tags = metadata_reader.read_tags(path)
    assert (tags["title"], tags["artist"]) == ("Tag Title", "Chunk Artist")
    assert (tags["raw_title"], tags["raw_artist"]) == ("Tag Title", "Chunk Artist")
    _with_id3(path, title=TIT2(encoding=3, text=["Tag Title"]), artist=TPE1(encoding=3, text=["Tag Artist"]))
    tags = metadata_reader.read_tags(path)
    assert (tags["title"], tags["artist"], tags["raw_artist"]) == ("Tag Title", "Tag Artist", "Tag Artist")


def test_odd_lengths_keep_their_pad_byte_and_text_is_trimmed(tmp_path):
    path = _aiff(tmp_path / "odd.aif", _chunk(b"NAME", b"Odd"), _chunk(b"ANNO", b"x"), _chunk(b"AUTH", b"Five\0\0"))
    assert metadata_reader._aiff_text_chunks(path) == {"title": "Odd", "artist": "Five"}


def test_text_is_utf8_when_it_is_and_mac_roman_otherwise(tmp_path):
    path = _aiff(tmp_path / "enc.aif", _chunk(b"NAME", "Ψυχεδέλεια".encode()), _chunk(b"AUTH", "Café".encode("mac_roman")))
    assert metadata_reader._aiff_text_chunks(path) == {"title": "Ψυχεδέλεια", "artist": "Café"}
    nfd = _aiff(tmp_path / "nfd.aif", _chunk(b"NAME", "Café".encode()))
    assert metadata_reader.read_tags(nfd)["raw_title"] == "Café"                 # NFC, as every raw value


@pytest.mark.parametrize("damage", [
    _chunk(b"\x00\x01\x02\x03", b"junk"),                       # not a chunk id: the table ends here
    _chunk(b"AUTH", b"", size=0xFFFFFFF0),                     # a size past the end of the file
    b"AU",                                                      # a header cut short
])
def test_a_damaged_chunk_table_keeps_what_came_before_and_never_raises(tmp_path, damage):
    path = tmp_path / "damaged.aif"
    comm = _chunk(b"COMM", (1).to_bytes(2, "big") + (0).to_bytes(4, "big") + (16).to_bytes(2, "big") + RATE_44100)
    body = b"AIFF" + comm + _chunk(b"NAME", b"Kept") + damage
    path.write_bytes(b"FORM" + len(body).to_bytes(4, "big") + body)
    assert metadata_reader._aiff_text_chunks(path) == {"title": "Kept"}
    metadata_reader.read_tags(path)                             # whatever mutagen makes of it, no exception


def test_a_big_file_is_walked_past_its_sound_without_reading_it(tmp_path, monkeypatch):
    path = tmp_path / "big.aif"
    sound = 64 * 1024 * 1024                                    # 64 MB of sound, written as a sparse file
    comm = _chunk(b"COMM", (2).to_bytes(2, "big") + (sound // 4).to_bytes(4, "big") + (16).to_bytes(2, "big") + RATE_44100)
    tail = _chunk(b"NAME", b"After The Sound") + _chunk(b"AUTH", b"Long Mixer")
    with open(path, "wb") as handle:
        head = b"AIFF" + comm + b"SSND" + (sound + 8).to_bytes(4, "big") + bytes(8)
        handle.write(b"FORM" + (len(head) + sound + len(tail)).to_bytes(4, "big") + head)
        handle.seek(sound, os.SEEK_CUR)
        handle.write(tail)
    read = []
    real_open = open

    def counting_open(*args, **kwargs):
        handle = real_open(*args, **kwargs)
        original = handle.read

        def counted(size=-1):
            data = original(size)
            read.append(len(data))
            return data

        handle.read = counted
        return handle

    monkeypatch.setattr(metadata_reader, "open", counting_open, raising=False)
    assert metadata_reader._aiff_text_chunks(path) == {"title": "After The Sound", "artist": "Long Mixer"}
    assert sum(read) < 4096


def test_an_over_long_text_chunk_and_other_forms_give_nothing(tmp_path):
    long = _aiff(tmp_path / "long.aif", _chunk(b"NAME", b"x" * (metadata_reader._AIFF_TEXT_MAX + 2)), _chunk(b"AUTH", b"Fine"))
    assert metadata_reader._aiff_text_chunks(long) == {"artist": "Fine"}
    other = tmp_path / "riff.aif"
    other.write_bytes(b"RIFF" + bytes(8))
    assert metadata_reader._aiff_text_chunks(other) == {}
    assert metadata_reader._aiff_text_chunks(tmp_path / "absent.aif") == {}
    aifc = _aiff(tmp_path / "c.aif", _chunk(b"NAME", b"Compressed Form"), form=b"AIFC")
    assert metadata_reader._aiff_text_chunks(aifc) == {"title": "Compressed Form"}


def test_only_aiff_files_are_walked(tmp_path, monkeypatch):
    from tests.conftest import make_wav

    walked = []
    monkeypatch.setattr(metadata_reader, "_aiff_text_chunks", lambda path: walked.append(path.name) or {})
    metadata_reader.read_tags(make_wav(tmp_path / "a.wav"))
    metadata_reader.read_tags(_aiff(tmp_path / "b.AIFF"))
    assert walked == ["b.AIFF"]


def test_a_scan_takes_the_names_of_an_aiff(db, tmp_path):
    lib = tmp_path / "lib"
    _aiff(lib / "Album" / "01.aif", _chunk(b"NAME", b"Night Market"), _chunk(b"AUTH", b"Ajja"))
    assert scanner.scan(db, [lib])["added"] == 1
    track = db.exec(select(Track)).one()
    assert (track.title, track.artist, track.raw_title, track.raw_artist) == ("Night Market", "Ajja", "Night Market", "Ajja")
