"""M3U matching uses generated catalog rows, never the owner's audio files."""
from __future__ import annotations

import unicodedata
from pathlib import Path

import pytest
from sqlalchemy import event

from app.models import Track
from app.services import playlist_match as matcher
from app.services.library_paths import LibraryRootMapping


@pytest.fixture(autouse=True)
def no_device_mappings(monkeypatch):
    monkeypatch.setattr(matcher, "load_path_mappings", lambda: ())


def add(db, *paths, missing=False):
    tracks = [Track(absolute_path=path, missing=missing) for path in paths]
    db.add_all(tracks)
    db.commit()
    return [track.id for track in tracks]


def test_extended_bom_comments_lines_and_repeats_keep_order(db):
    first, second = add(db, "/Music/A.wav", "/Music/B.wav")
    result = matcher.match_playlist(db, "\ufeff#EXTM3U\r\n\r\n#EXTINF:12,Artist - B\r\n/Music/B.wav\r\n#comment\r\n/Music/A.wav\r\n/Music/B.wav")
    assert result == [
        matcher.Entry(4, "/Music/B.wav", second, "exact"),
        matcher.Entry(6, "/Music/A.wav", first, "exact"),
        matcher.Entry(7, "/Music/B.wav", second, "exact"),
    ]


@pytest.mark.parametrize("stored,entry", [
    ("/Music/Αθήνα/Τραγούδι.wav", "/Music/Αθήνα/Τραγούδι.wav"),
    ("/Music/Αθήνα/Τραγούδι.wav", unicodedata.normalize("NFD", "/Music/Αθήνα/Τραγούδι.wav")),
    ("C:\\Music\\Track.wav", "c:/MUSIC/track.wav"),
    ("\\\\Server\\Share\\Music\\Track.wav", "//server/share/music/TRACK.wav"),
    ("/Music/Artist/Track.wav", "/Music/Artist\\Track.wav"),
    ("/Music/Track #1.wav", "file:///Music/Track%20%231.wav"),
    ("/Music/Αθήνα.wav", "file://localhost/Music/%CE%91%CE%B8%CE%AE%CE%BD%CE%B1.wav"),
    ("C:\\Music\\Track 1.wav", "file:///c:/music/track%201.wav"),
    ("\\\\Server\\Share\\Music\\Track.wav", "file://server/Share/Music/Track.wav"),
])
def test_exact_path_forms(db, stored, entry):
    track_id, = add(db, stored)
    assert matcher.match_playlist(db, entry) == [matcher.Entry(1, entry, track_id, "exact")]


def test_relative_paths_require_the_entire_suffix(db):
    one, two = add(db, "/Music/Album/one.wav", "/Music/Other/two.wav")
    result = matcher.match_playlist(db, "Album/one.wav\none.wav\n./Other\\two.wav\nWrong/one.wav\n../../Album/one.wav")
    assert [(entry.track_id, entry.status) for entry in result] == [
        (one, "relative"), (one, "relative"), (two, "relative"),
        (None, "missing"), (one, "relative"),
    ]


def test_relative_windows_case_and_posix_case_are_respected(db):
    windows, _ = add(db, "D:\\Music\\Album\\Track.wav", "/Music/Album/Other.wav")
    result = matcher.match_playlist(db, "album/TRACK.WAV\nalbum/OTHER.WAV\nAlbum/Other.wav")
    assert result[0].track_id == windows
    assert [entry.status for entry in result] == ["relative", "missing", "relative"]


def test_ambiguous_names_and_suffixes_never_choose_a_track(db):
    add(db, "/One/Album/Track.wav", "/Two/Album/Track.wav", "/Three/Other/Track.wav")
    result = matcher.match_playlist(db, "Track.wav\nAlbum/Track.wav\nOther/Track.wav")
    assert [entry.status for entry in result] == ["ambiguous", "ambiguous", "relative"]
    assert all(entry.track_id is None for entry in result[:2])


def test_absolute_mismatch_does_not_fall_back_to_suffix_or_case(db):
    add(db, "/Music/Album/Track.wav")
    result = matcher.match_playlist(db, "/Other/Album/Track.wav\n/music/Album/Track.wav\nZ:\\Music\\Album\\Track.wav")
    assert [entry.status for entry in result] == ["missing"] * 3


def test_unicode_normalization_collision_is_ambiguous(db):
    path = "/Music/Αθήνα.wav"
    add(db, path, unicodedata.normalize("NFD", path))
    assert matcher.match_playlist(db, path)[0].status == "ambiguous"


def test_missing_catalog_rows_do_not_match_or_disambiguate(db):
    add(db, "/One/Album/Track.wav", missing=True)
    add(db, "/Two/Album/Track.wav")
    result = matcher.match_playlist(db, "/One/Album/Track.wav\nAlbum/Track.wav\nTrack.wav")
    assert [(entry.track_id, entry.status) for entry in result] == [
        (None, "missing"), (None, "ambiguous"), (None, "ambiguous"),
    ]


@pytest.mark.parametrize("entry", [
    "https://example.invalid/track.wav", "ftp://example.invalid/track.wav",
    "spotify:track:abc", "C:Track.wav", "\\Music\\Track.wav",
    "file:///Music/Track.wav?download=1", "file:///Music/Track.wav#fragment",
    "file://user@server/share/Track.wav", "file:///Music/%00Track.wav",
    "file:///Music/%FFTrack.wav", "file:///Music/%2Track.wav", "file:relative.wav",
    "../Track.wav", "Album/../Track.wav", "/Music/../Track.wav", ".",
])
def test_unsupported_entries_are_retained_without_matching(db, entry):
    add(db, "/Music/Track.wav")
    assert matcher.match_playlist(db, entry) == [matcher.Entry(1, entry, None, "unsupported")]


@pytest.mark.parametrize("text,message", [
    ("", "δεν περιέχει"), ("\ufeff#EXTM3U\n#EXTINF:3,title\n", "δεν περιέχει"),
    ("\x00/Track.wav", "δυαδικά"), ("/Track\x01.wav", "δυαδικά"),
    ("#EXTM3U\n#EXT-X-TARGETDURATION:10\npart.ts", "HLS"),
    ("/Track.wav\n#ext-x-stream-inf:BANDWIDTH=100", "HLS"),
    ("\ud800", "UTF-8"),
])
def test_invalid_playlists_raise_greek_errors(db, text, message):
    with pytest.raises(ValueError, match=message):
        matcher.match_playlist(db, text)


def test_entry_limit_and_size_limit(db, monkeypatch):
    add(db, "/Music/Track.wav")
    assert len(matcher.match_playlist(db, "Track.wav\n" * 10_000)) == 10_000
    with pytest.raises(ValueError, match="10.000"):
        matcher.match_playlist(db, "Track.wav\n" * 10_001)
    monkeypatch.setattr(matcher, "MAX_TEXT_BYTES", 10)
    with pytest.raises(ValueError, match="μεγάλη"):
        matcher.match_playlist(db, "Α" * 6)


def test_device_mapping_is_lexical_and_preserves_local_case(db, monkeypatch):
    track_id, = add(db, "D:\\Music\\Album\\Track.wav")
    mapping = LibraryRootMapping("root", "d:\\music", "windows", "/offline/Music")
    monkeypatch.setattr(matcher, "load_path_mappings", lambda: (mapping,))
    def no_file_access(*args, **kwargs):
        raise AssertionError("Matching must not access the media filesystem")
    for method in ("resolve", "exists", "is_file", "is_dir", "open", "iterdir", "stat"):
        monkeypatch.setattr(Path, method, no_file_access)
    result = matcher.match_playlist(db, "/offline/Music/Album/Track.wav\n/offline/Music/Album/track.wav\n/offline/Music-other/Album/Track.wav")
    assert [(entry.track_id, entry.status) for entry in result] == [
        (track_id, "exact"), (None, "missing"), (None, "missing"),
    ]


def test_disabled_and_unbound_mappings_do_not_create_aliases(db, monkeypatch):
    add(db, "/Origin/Music/Track.wav")
    monkeypatch.setattr(matcher, "load_path_mappings", lambda: (
        LibraryRootMapping("disabled", "/Origin/Music", "posix", "/local", False),
        LibraryRootMapping("unmapped", "/Other", "posix"),
    ))
    assert matcher.match_playlist(db, "/local/Track.wav")[0].status == "missing"
    assert matcher.match_playlist(db, "/Origin/Music/Track.wav")[0].status == "exact"


def test_local_alias_collision_with_catalog_path_is_ambiguous(db, monkeypatch):
    add(db, "/Origin/Track.wav", "/Local/Track.wav")
    monkeypatch.setattr(matcher, "load_path_mappings", lambda: (
        LibraryRootMapping("root", "/Origin", "posix", "/Local"),
    ))
    assert matcher.match_playlist(db, "/Local/Track.wav")[0].status == "ambiguous"


def test_matcher_only_selects_and_never_flushes_pending_catalog_changes(db):
    track_id, = add(db, "/Music/Track.wav")
    pending = Track(absolute_path="/Music/Pending.wav")
    db.add(pending)
    statements = []
    def record_statement(connection, cursor, statement, parameters, context, executemany):
        statements.append(statement)
    engine = db.get_bind()
    event.listen(engine, "before_cursor_execute", record_statement)
    try:
        result = matcher.match_playlist(db, "/Music/Track.wav\n/Music/Pending.wav")
    finally:
        event.remove(engine, "before_cursor_execute", record_statement)
    assert [entry.track_id for entry in result] == [track_id, None]
    assert pending.id is None and pending in db.new
    assert len(statements) == 1 and statements[0].startswith("SELECT")
