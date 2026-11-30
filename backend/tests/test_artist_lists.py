"""The «Καλλιτέχνες» page and the Library panel: a confirmed artist always shows its confirmed genre (also one confirmed
before findings had a research envelope), every artist with two tracks or more is under exactly one state, and the
artists with one track have their own list (owner, 2026-11-28)."""
from __future__ import annotations

import json
from datetime import UTC, datetime

import pytest

from app.models import ArtistProfile, ArtistReview

# The shape of the owner's September confirmations: no "research" envelope anywhere.
OLD_CANDIDATE = json.dumps({"canonical_name": "Fele", "scene_cluster": "hi-tech", "primary_subgenre": "hi-tech",
                            "secondary_subgenres_json": "[]", "confidence_label": "medium"})


def _artist(db, name, tracks=3, genre=None, state=None, candidate=None, confirmed_at=None):
    row = ArtistProfile(normalized_name=name.lower(), canonical_name=name, track_count=tracks, primary_subgenre=genre,
                        raw_llm_json='{"legacy": true}' if genre else None)
    db.add(row); db.commit()
    if state:
        db.add(ArtistReview(artist_id=row.id, baseline_json="{}", state=state, candidate_json=candidate,
                            confirmed_at=confirmed_at, confirmed_choice="candidate" if state == "confirmed" else None))
        db.commit()
    return row


def test_a_confirmed_artist_without_a_research_envelope_shows_its_genre(client, db):
    september = datetime(2026, 9, 12, tzinfo=UTC)
    _artist(db, "Fele", genre="hi-tech", state="confirmed", candidate=OLD_CANDIDATE, confirmed_at=september)
    _artist(db, "Mandragora", genre="Hi-Tech", state="confirmed", candidate=OLD_CANDIDATE, confirmed_at=september)
    _artist(db, "Outside", genre="Futureprog", state="confirmed", candidate=OLD_CANDIDATE, confirmed_at=september)
    _artist(db, "Bare", state="confirmed", confirmed_at=september)
    _artist(db, "Waiting", genre="Forest", state="ready", candidate=OLD_CANDIDATE)
    _artist(db, "Fresh")
    rows = {a["canonical_name"]: a for a in client.get("/api/artists", params={"min_track_count": 2}).json()}
    assert rows["Fele"]["research"] is None  # why the page and the panel showed no genre: no envelope to read it from
    assert (rows["Fele"]["confirmed"], rows["Fele"]["confirmed_genre"]) == (True, "Hi-Tech")
    assert rows["Mandragora"]["confirmed_genre"] == "Hi-Tech"
    assert rows["Outside"]["confirmed_genre"] == "Futureprog"
    assert (rows["Bare"]["confirmed"], rows["Bare"]["confirmed_genre"]) == (True, None)
    for name in ("Waiting", "Fresh"):
        assert (rows[name]["confirmed"], rows[name]["confirmed_genre"]) == (False, None)
    # The stored spelling is not rewritten.
    db.expire_all()
    assert db.get(ArtistProfile, rows["Fele"]["id"]).primary_subgenre == "hi-tech"
    assert client.get(f"/api/artists/{rows['Fele']['id']}").json()["confirmed_genre"] == "Hi-Tech"


def test_the_one_track_list_holds_only_artists_with_one_track_and_stays_out_of_research(client, db, monkeypatch):
    from app.services import artist_genre_research, artist_intelligence

    _artist(db, "Two", tracks=2)
    once = _artist(db, "Once", tracks=1, genre="forest", state="confirmed", confirmed_at=datetime(2026, 9, 1, tzinfo=UTC))
    _artist(db, "Plain Once", tracks=1)
    _artist(db, "Gone", tracks=0)  # the inactive key set of «Καθαρά ονόματα»
    single = client.get("/api/artists", params={"min_track_count": 1, "max_track_count": 1, "limit": 5000}).json()
    assert sorted(a["canonical_name"] for a in single) == ["Once", "Plain Once"]
    assert {a["canonical_name"]: a["confirmed_genre"] for a in single} == {"Once": "Forest", "Plain Once": None}
    assert [a["canonical_name"] for a in client.get("/api/artists", params={"min_track_count": 2}).json()] == ["Two"]
    assert client.get("/api/artists", params={"q": "plain", "min_track_count": 1, "max_track_count": 1}).json()[0]["canonical_name"] == "Plain Once"
    stats = client.get("/api/artists/stats").json()
    assert stats["total_artists"] == 1 and stats["unenriched_artists"] == 1
    seen = []
    monkeypatch.setattr(artist_genre_research, "research_artist", lambda a: seen.append(a["id"]) or pytest.fail("fake"))
    artist_intelligence.enrich_artist_profiles(db, profile_ids=[once.id])
    assert seen == []


def test_names_route_lists_every_artist_with_a_track_most_first(client, db):
    many = _artist(db, "Many", tracks=9, genre="forest", state="ready", candidate=OLD_CANDIDATE)
    _artist(db, "Two", tracks=2)
    _artist(db, "Ajja & Cosmo", tracks=2)
    _artist(db, "Once", tracks=1)
    _artist(db, "Gone", tracks=0)  # the inactive key set of «Καθαρά ονόματα»
    assert client.get("/api/artists/names").json() == [
        {"name": "Many", "track_count": 9}, {"name": "Ajja & Cosmo", "track_count": 2},
        {"name": "Two", "track_count": 2}, {"name": "Once", "track_count": 1}]
    # The route is declared before /{artist_id}, which still answers.
    one = client.get(f"/api/artists/{many.id}")
    assert one.status_code == 200 and one.json()["canonical_name"] == "Many"
