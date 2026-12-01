"""List sizes (v1 readiness, 2026-12-01): the track list's bound is one named number the Library shares, and the artist
lists can be asked for whole, so no artist past the 5,000th is left out without a word."""
from __future__ import annotations

from sqlmodel import select

from app.api import tracks as tracks_api
from app.models import ArtistProfile, ArtistReview


def test_the_track_list_takes_its_bound_and_refuses_one_more(client):
    assert client.get("/api/tracks", params={"limit": tracks_api.LIST_LIMIT_MAX}).status_code == 200
    assert client.get("/api/tracks", params={"limit": tracks_api.LIST_LIMIT_MAX + 1}).status_code == 422
    # Unbounded stays what it was: the tagging queue and the Dashboard's short queries use it.
    assert client.get("/api/tracks", params={"limit": 0}).status_code == 200


def test_the_artist_list_is_whole_for_limit_zero_and_keeps_its_reviews(client, db):
    # More than the review lookup's id-list size, so the whole-table read is the path under test.
    for i in range(520):
        db.add(ArtistProfile(normalized_name=f"artist {i:04d}", canonical_name=f"Artist {i:04d}", track_count=2 + i % 3))
    db.add(ArtistProfile(normalized_name="single", canonical_name="Single", track_count=1))
    db.commit()
    reviewed = db.exec(select(ArtistProfile).where(ArtistProfile.normalized_name == "artist 0519")).one()
    db.add(ArtistReview(artist_id=reviewed.id, baseline_json="{}", state="confirmed", confirmed_choice="baseline"))
    db.commit()

    capped = client.get("/api/artists", params={"min_track_count": 2, "limit": 200}).json()
    assert len(capped) == 200
    whole = client.get("/api/artists", params={"min_track_count": 2, "limit": 0}).json()
    assert len(whole) == 520
    assert [a["track_count"] for a in whole] == sorted((a["track_count"] for a in whole), reverse=True)
    by_name = {a["canonical_name"]: a for a in whole}
    assert by_name["Artist 0519"]["confirmed"] is True and by_name["Artist 0519"]["review"]["state"] == "confirmed"
    assert by_name["Artist 0000"]["confirmed"] is False and "review" not in by_name["Artist 0000"]
    # The small-list path gives the same rows for the same artist.
    one = client.get("/api/artists", params={"q": "Artist 0519", "limit": 0}).json()
    assert one == [by_name["Artist 0519"]]
    assert len(client.get("/api/artists", params={"min_track_count": 1, "max_track_count": 1, "limit": 0}).json()) == 1
