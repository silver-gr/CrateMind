"""`/tracks/count?within=` and `/tracks/key-stats?q=`: counts scoped to the Library's search (its views)."""
from __future__ import annotations

from sqlmodel import Session

from app.db import get_engine, reindex_track
from app.models import Track, TrackDJProfile


def _seed():
    rows = [
        # (path, title, artist, key, energy)
        ("/a1.wav", "Alpha Dawn", "Astrix", "8A", 9),
        ("/a2.wav", "Alpha Night", "Astrix", "8A", 3),
        ("/a3.wav", "Beta Dawn", "Astrix", "9A", 9),
        ("/b1.wav", "Alpha Rise", "Ajja", "8A", 9),
        ("/b2.wav", "Gamma", "Ajja", "8B", None),
        ("/b3.wav", "Delta Dawn", "Ajja", None, 5),
    ]
    with Session(get_engine()) as session:
        for path, title, artist, key, energy in rows:
            track = Track(absolute_path=path, title=title, artist=artist, artist_normalized=artist.lower(),
                          key_text=key, missing=False)
            session.add(track)
            session.commit()
            session.refresh(track)
            if energy is not None:
                session.add(TrackDJProfile(track_id=track.id, energy=energy))
                session.commit()
            reindex_track(session, track.id)


def _count(client, q, within=None):
    params = {"q": q} if within is None else {"q": q, "within": within}
    response = client.get("/api/tracks/count", params=params)
    assert response.status_code == 200
    return response.json()["count"]


def _listed(client, q):
    return len(client.get("/api/tracks", params={"q": q, "limit": 0}).json())


def test_within_narrows_the_count(client):
    _seed()
    assert _count(client, "energy:9") == 3
    assert _count(client, "energy:9", 'artist:"Astrix"') == 2
    assert _count(client, "", 'artist:"Astrix"') == 3
    assert _count(client, "key:8A", "energy:9") == 2


def test_free_text_in_both_searches_is_never_mixed_up(client):
    """Each search keeps its own words (they would share one FTS bind inside one statement)."""
    _seed()
    assert _count(client, "dawn") == 3
    assert _count(client, "alpha") == 3
    assert _count(client, "dawn", "alpha") == 1
    assert _count(client, "alpha", "dawn") == 1
    assert _count(client, "-dawn", "alpha") == 2


def test_within_keeps_its_own_limit(client):
    _seed()
    # The first two tracks of `within` in its order (artist, title): Ajja · Alpha Rise, Ajja · Delta Dawn.
    assert _count(client, "", "limit:2") == 2
    assert _count(client, "energy:9", "limit:2") == 1
    assert _count(client, "energy:9", "sort:-energy limit:2") == 2
    # A sort: in `within` changes nothing without a limit.
    assert _count(client, "energy:9", "sort:title") == 3


def test_blank_within_is_the_count_of_before(client):
    _seed()
    for q in ["", "energy:9", "key:8A", "dawn", "untagged", "limit:2"]:
        before = _count(client, q)
        assert _count(client, q, "") == before
        assert _count(client, q, "   ") == before


def test_an_unknown_or_malformed_within_behaves_as_the_list_route(client):
    _seed()
    for within in ["bogus:thing", "energy:abc", "energy:9 OR", '"unclosed', "-", "OR"]:
        assert _count(client, "", within) == _listed(client, within)
    stats = client.get("/api/tracks/key-stats", params={"q": "energy:abc"}).json()
    assert stats["total"] == _listed(client, "energy:abc")


def test_key_stats_over_a_query(client):
    _seed()
    whole = client.get("/api/tracks/key-stats").json()
    assert whole["total"] == 6 and whole["counts"]["8A"] == 3
    scoped = client.get("/api/tracks/key-stats", params={"q": 'artist:"Astrix"'}).json()
    assert {k: v for k, v in scoped.items() if k != "counts"} == {
        "total": 3, "keyed": 3, "missing": 0, "unrecognized": 0,
        "manual": 0, "metadata": 3, "djay": 0, "traktor": 0, "analyzed": 0, "keynet": 0,
    }
    assert scoped["counts"]["8A"] == 2 and scoped["counts"]["9A"] == 1
    limited = client.get("/api/tracks/key-stats", params={"q": "limit:2"}).json()
    assert limited["total"] == 2 and limited["missing"] == 1 and limited["counts"]["8A"] == 1


def test_blank_key_stats_query_is_the_answer_of_before(client):
    _seed()
    with Session(get_engine()) as session:
        session.add(Track(absolute_path="/gone.wav", key_text="8A", missing=True))
        session.commit()
    before = client.get("/api/tracks/key-stats").json()
    assert before["total"] == 7     # a missing track still counts, as before
    assert client.get("/api/tracks/key-stats", params={"q": ""}).json() == before
    assert client.get("/api/tracks/key-stats", params={"q": "  "}).json() == before


def test_one_view_load_builds_its_search_once_and_a_write_is_seen_at_once(client, monkeypatch):
    """A view asks for dozens of counts within one search: the search is built for the first, the rest reuse its ids,
    until a commit reaches the library."""
    from app.services import search

    _seed()
    built = []
    real = search.ids
    monkeypatch.setattr(search, "ids", lambda session, query: built.append(query) or real(session, query))
    assert [_count(client, q, "astrix") for q in ("energy:9", "energy:3", "key:8A", "")] == [2, 1, 2, 3]
    assert built == ["astrix"]
    # Another search is another build; the first one's ids are not served for it.
    assert _count(client, "energy:9", "ajja") == 1
    assert built == ["astrix", "ajja"]
    # A write moves the library's stamp: the next count reads the search again and sees the new track.
    with Session(get_engine()) as session:
        track = Track(absolute_path="/b4.wav", title="Epsilon", artist="Ajja", artist_normalized="ajja", key_text="8A", missing=False)
        session.add(track)
        session.commit()
        session.refresh(track)
        session.add(TrackDJProfile(track_id=track.id, energy=9))
        session.commit()
        reindex_track(session, track.id)
    assert _count(client, "energy:9", "ajja") == 2
    assert built == ["astrix", "ajja", "ajja"]


def test_kept_ids_expire_because_a_search_can_read_the_clock(client, monkeypatch):
    from app.services import search

    _seed()
    built = []
    real = search.ids
    monkeypatch.setattr(search, "ids", lambda session, query: built.append(query) or real(session, query))
    assert _count(client, "energy:9", "astrix") == 2
    now = search.time.monotonic()
    monkeypatch.setattr(search.time, "monotonic", lambda: now + search.WITHIN_KEPT_S + 1)
    assert _count(client, "energy:9", "astrix") == 2
    assert built == ["astrix", "astrix"]
