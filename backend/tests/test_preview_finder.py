"""«Πιθανά previews» (services/preview_finder.py): which files look like a cut of a longer track. Hand-built rows."""
from __future__ import annotations

from sqlmodel import Session

from app.models import Track, TrackDJProfile
from app.services import preview_finder
from app.services.preview_finder import clearly_shorter, name_key, reasons

URL = "/api/quality/previews"


def _t(track_id, artist, title, duration, file_name=None):
    return Track(id=track_id, absolute_path=f"/m/{track_id}.mp3", file_name=file_name or f"{artist} - {title}.mp3",
                 artist=artist, title=title, duration=duration)


def test_clearly_shorter_needs_both_the_seconds_and_the_share():
    assert clearly_shorter(150, 460)
    assert not clearly_shorter(440, 460)      # 20 s: an edit of the ending, not a cut
    assert not clearly_shorter(3400, 4000)    # 10 minutes of a long mix, but 85% of it
    assert not clearly_shorter(261, 2762)     # a 46-minute mix that carries the track's name is not its full version
    assert clearly_shorter(192, 694)          # a long track's preview still is


def test_a_long_mix_with_the_same_name_is_passed_over_for_the_real_full_version():
    found = reasons([_t(1, "Kelvaro", "Night Drift", 150), _t(2, "Kelvaro", "Night Drift", 460), _t(3, "Kelvaro", "Night Drift", 2762)], [])
    assert {track_id: reason["other_id"] for track_id, reason in found.items()} == {1: 2}


def test_the_full_version_in_the_collection_comes_first():
    found = reasons([_t(1, "Kelvaro", "Night Drift", 150), _t(2, "Kelvaro", "Night Drift (Original Mix)", 460)],
                    [("spotify", "Kelvaro", "Night Drift", 461)])
    assert found == {1: {"kind": "library", "other_seconds": 460, "service": None, "other_id": 2}}


def test_a_source_record_of_the_same_title_that_runs_longer():
    tracks = [_t(1, "Kelvaro", "Night Drift", 195), _t(2, "Dorn Akesh", "Ritual Engine", 440)]
    found = reasons(tracks, [("spotify", "Kelvaro", "Night Drift", 446), ("spotify", "Dorn Akesh", "Ritual Engine", 441)])
    assert found == {1: {"kind": "source", "other_seconds": 446, "service": "spotify", "other_id": None}}


def test_a_soundcloud_title_that_carries_the_artist_is_compared_too():
    found = reasons([_t(1, "Kelvaro", "Night Drift", 120)], [("soundcloud", "Some Label", "Kelvaro - Night Drift", 430)])
    assert found[1]["kind"] == "source" and found[1]["service"] == "soundcloud"


def test_a_record_of_the_files_own_length_means_the_file_is_whole():
    """A radio edit that a source lists too is a release, not a cut."""
    records = [("spotify", "Kelvaro", "Night Drift", 446), ("spotify", "Kelvaro", "Night Drift", 197)]
    assert reasons([_t(1, "Kelvaro", "Night Drift", 195)], records) == {}


def test_the_name_and_the_version_it_names():
    assert name_key("Kelvaro", "Night Drift (Original Mix)") == ("kelvaro night drift", "")
    assert name_key("Kelvaro", "Night Drift (Dorn Akesh Rmx) [24bit]") == ("kelvaro night drift", "dorn akesh remix")
    assert name_key("Kelvaro", "Night Drift - Dorn Akesh Remix") == ("kelvaro night drift", "dorn akesh remix")   # as Spotify writes it
    assert name_key(None, "Kelvaro - Night Drift") == ("kelvaro night drift", "")                                 # a dash that names no version
    assert name_key("Kelvaro", "Night Drift (Radio Edit)") == ("kelvaro night drift", "radio edit")


def test_another_version_is_not_a_preview_of_the_original():
    remix = _t(1, "Kelvaro", "Night Drift (Dorn Akesh Remix)", 300)
    assert reasons([remix], [("spotify", "Kelvaro", "Night Drift", 460)]) == {}
    assert reasons([remix, _t(2, "Kelvaro", "Night Drift", 460)], []) == {}
    assert reasons([remix, _t(2, "Kelvaro", "Night Drift (Vyx Remix)", 460)], []) == {}        # nor of another remix
    assert reasons([remix], [("spotify", "Kelvaro", "Night Drift - Dorn Akesh Remix", 460)])[1]["kind"] == "source"
    assert reasons([_t(1, "Kelvaro", "Night Drift (Radio Edit)", 200)], [("spotify", "Kelvaro", "Night Drift", 460)]) == {}


def test_a_word_in_the_title_or_the_file_name():
    tracks = [_t(1, "Kelvaro", "Night Drift (Preview)", 90), _t(2, "Kelvaro", "Ember", 100, "Kelvaro - Ember [teaser].mp3"),
              _t(3, "Kelvaro", "Eclipse", 400), _t(4, "Kelvaro", "Orbit [OUT NOW]", 400)]
    found = reasons(tracks, [])
    assert {track_id: reason["kind"] for track_id, reason in found.items()} == {1: "word", 2: "word"}


def test_a_short_name_says_too_little_to_compare():
    assert reasons([_t(1, "A", "B", 100), _t(2, "A", "B", 400)], [("spotify", "A", "B", 400)]) == {}


def test_the_route_lists_the_files_in_use_first_with_their_search_words(client):
    from app.db import get_engine

    with Session(get_engine(), expire_on_commit=False) as session:
        session.add_all([
            Track(absolute_path="/m/a.mp3", file_name="a.mp3", artist="Kelvaro", title="Night Drift (Preview)", duration=90.0),
            Track(absolute_path="/m/b.mp3", file_name="b.mp3", artist="Dorn Akesh", title="Ritual Engine", duration=150.0, play_count=4),
            Track(absolute_path="/m/c.flac", file_name="c.flac", artist="Dorn Akesh", title="Ritual Engine (Original Mix)", duration=460.0),
            Track(absolute_path="/m/d.mp3", file_name="d.mp3", artist="Vyx", title="Whole Track", duration=430.0),
            Track(absolute_path="/m/gone.mp3", file_name="gone.mp3", artist="Vyx", title="Gone (Preview)", duration=60.0, missing=True),
        ])
        session.flush()
        session.add(TrackDJProfile(track_id=2, personal_status="approved"))
        session.commit()
    answer = client.get(URL).json()
    rows = answer["rows"]
    assert [(row["id"], row["kind"], row["other_id"], row["priority"]) for row in rows] == [(2, "library", 3, 1), (1, "word", None, 3)]
    assert rows[0]["search"] == "Dorn Akesh Ritual Engine" and rows[0]["other_seconds"] == 460.0
    assert [store["store"] for store in answer["stores"]] == [key for key, _, _ in preview_finder.replace_list.STORES]
