"""The «Καλλιτέχνες» page and the Library panel: a confirmed artist always shows its confirmed genre (also one confirmed
before findings had a research envelope), every artist with two tracks or more is under exactly one state, and the
artists with one track have their own list (owner, 2026-11-28)."""
from __future__ import annotations

import json
from datetime import UTC, datetime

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
