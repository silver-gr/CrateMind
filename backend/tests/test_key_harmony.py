"""Harmonic counts and filters share the effective, normalized musical key."""
from __future__ import annotations

import pytest
from sqlmodel import Session

from app.db import get_engine
from app.models import Track
from app.services import recommender, search


@pytest.mark.parametrize(("raw", "expected"), [
    ("8A", "8a"), (" 8 a ", "8a"), ("A minor", "8a"),
    ("A min", "8a"), ("Am", "8a"), ("A moll", "8a"),
    ("G♯ minor", "1a"), ("A♭m", "1a"), ("B# major", "8b"),
    ("C♭", "1b"), ("F♭ major", "12b"), ("F♯ dur", "2b"),
    ("AM", "11b"), ("A MAJOR", "11b"), ("C-sharp minor", "12a"),
    ("D flat major", "3b"), ("F♯ minor", "11a"), ("G♭m", "11a"),
    ("1m", "8a"), ("1d", "8b"), ("6m", "1a"), ("12d", "7b"),
    ("0A", None), ("13B", None), ("99A", None), ("unknown", None),
    ("Am7", None), ("C dorian", None), ("C diminished", None),
    ("", None), (None, None),
])
def test_normalization(raw, expected):
    assert recommender.to_camelot(raw) == expected


def _seed(session):
    rows = [
        Track(absolute_path="/tag.wav", key_text="A minor", key_analyzed="C major"),
        Track(absolute_path="/camelot.wav", key_text="8a"),
        Track(absolute_path="/analyzed.wav", key_analyzed="A minor"),
        Track(absolute_path="/djay.wav", key_djay="E minor", key_analyzed="C major"),
        Track(absolute_path="/whitespace.wav", key_text=" \t ", key_analyzed="C major"),
        Track(absolute_path="/unicode.wav", key_text="A♭m"),
        Track(absolute_path="/unknown.wav", key_text="unknown", key_analyzed="A minor"),
        Track(absolute_path="/invalid.wav", key_analyzed="13A"),
        Track(absolute_path="/empty.wav", key_text=" ", key_analyzed="\t"),
        Track(absolute_path="/null.wav"),
    ]
    session.add_all(rows)
    session.commit()


def test_key_filter_normalizes_and_uses_analyzed_fallback(db):
    _seed(db)
    expected = {"/tag.wav", "/camelot.wav", "/analyzed.wav"}
    for query in ['key:8A', 'key:am', 'key:"A minor"']:
        assert {t.absolute_path for t in search.search(db, query)} == expected
        assert search.count(db, query) == len(expected)
    assert {t.absolute_path for t in search.search(db, "key:8B")} == {"/whitespace.wav"}
    assert {t.absolute_path for t in search.search(db, "key:1A")} == {"/unicode.wav"}
    assert {t.absolute_path for t in search.search(db, "key:9A")} == {"/djay.wav"}


def test_negative_key_filter_includes_unknown_and_missing(db):
    _seed(db)
    assert {t.absolute_path for t in search.search(db, "-key:8A")} == {
        "/whitespace.wav", "/unicode.wav", "/unknown.wav", "/invalid.wav", "/empty.wav", "/null.wav", "/djay.wav",
    }
    assert search.count(db, "key:13A") == 0
    assert search.count(db, "-key:13A") == 10


def test_key_stats_endpoint_and_library_filters_agree(client):
    with Session(get_engine()) as session:
        _seed(session)
    response = client.get("/api/tracks/key-stats")
    assert response.status_code == 200
    stats = response.json()
    assert {k: v for k, v in stats.items() if k != "counts"} == {
        "total": 10, "keyed": 6, "missing": 2, "unrecognized": 2,
        "manual": 0, "metadata": 3, "djay": 1, "traktor": 0, "analyzed": 2, "keynet": 0,
    }
    assert len(stats["counts"]) == 24
    assert stats["counts"]["8A"] == 3
    assert stats["counts"]["9A"] == 1
    assert stats["counts"]["8B"] == 1
    assert stats["counts"]["1A"] == 1
    assert sum(stats["counts"].values()) == stats["keyed"]
    for code, expected in stats["counts"].items():
        assert client.get("/api/tracks/count", params={"q": f"key:{code}"}).json()["count"] == expected
        rows = client.get("/api/tracks/search", params={"q": f"key:{code}"}).json()
        assert len(rows) == expected


def test_scoped_key_stats_and_scoped_counts_agree(client):
    """A view's key wheel over the Library's search counts what that search's `key:` filter finds."""
    with Session(get_engine()) as session:
        _seed(session)
    for query in ["-key:9A", "key:8A OR key:8B", "limit:4", "-missing", "key:8A limit:2"]:
        stats = client.get("/api/tracks/key-stats", params={"q": query}).json()
        assert stats["total"] == client.get("/api/tracks/count", params={"q": query}).json()["count"]
        assert sum(stats["counts"].values()) == stats["keyed"]
        for code, expected in stats["counts"].items():
            scoped = client.get("/api/tracks/count", params={"q": f"key:{code}", "within": query}).json()["count"]
            assert scoped == expected, (query, code)


def test_key_stats_groups_tracks_by_their_keynet_key_too(db):
    """Two tracks alike in everything but KeyNet's key fall in separate groups, each counted by its own source:
    with no app and CrateMind's key not sure, an agreeing KeyNet key leaves CrateMind's key shown, a differing one
    is shown (marked) in its place."""
    from app.services import musical_key

    alike = dict(key_analyzed="A minor", key_analyzed_confidence=0.5, key_analyzed_method="cqt-octave-trained-v2")
    db.add_all([Track(absolute_path="/agree.wav", key_keynet="A minor", **alike),
                Track(absolute_path="/apart.wav", key_keynet="E minor", **alike)])
    db.commit()
    stats = musical_key.key_stats(db)
    assert (stats["total"], stats["keyed"], stats["analyzed"], stats["keynet"]) == (2, 2, 1, 1)
    assert (stats["counts"]["8A"], stats["counts"]["9A"]) == (1, 1)
    assert {t.absolute_path for t in search.search(db, "key:9A")} == {"/apart.wav"}


def test_empty_key_stats_is_success_with_zero_counts(client):
    response = client.get("/api/tracks/key-stats")
    assert response.status_code == 200
    stats = response.json()
    assert stats["total"] == stats["keyed"] == stats["missing"] == stats["unrecognized"] == 0
    assert stats["metadata"] == stats["analyzed"] == 0
    assert len(stats["counts"]) == 24 and set(stats["counts"].values()) == {0}


def test_stats_failure_propagates_instead_of_becoming_empty_library(client, monkeypatch):
    from app.services import musical_key

    def fail(_session, _q=""):
        raise RuntimeError("database unavailable")

    monkeypatch.setattr(musical_key, "key_stats", fail)
    with pytest.raises(RuntimeError, match="database unavailable"):
        client.get("/api/tracks/key-stats")


def test_whitespace_metadata_uses_analyzed_key_in_recommender(db):
    track = Track(absolute_path="/fallback.wav", key_text=" \t", key_analyzed="A minor")
    assert recommender.effective_key(track) == "A minor"


def test_key_precedence_is_tag_then_djay_then_analyzed(db):
    assert recommender.effective_key(Track(absolute_path="/1", key_text="Am", key_djay="E minor", key_analyzed="C major")) == "Am"
    assert recommender.effective_key(Track(absolute_path="/2", key_djay="E minor", key_analyzed="C major")) == "E minor"
    assert recommender.effective_key(Track(absolute_path="/3", key_djay=" ", key_analyzed="C major")) == "C major"


def _own(path, confidence, method, **fields):
    return Track(absolute_path=path, key_djay="E minor", key_analyzed="C major",
                 key_analyzed_confidence=confidence, key_analyzed_method=method, **fields)


def test_a_confident_own_key_goes_ahead_of_djay_but_never_ahead_of_a_tag(db):
    from app.services import key_detect, musical_key

    method = key_detect.METHOD
    assert method in musical_key.CALIBRATED_KEY_METHODS     # a new method must have its confidence measured first
    limit = musical_key.OWN_KEY_MIN_CONFIDENCE
    assert recommender.effective_key(_own("/a", limit, method)) == "C major"
    assert recommender.effective_key(_own("/b", limit - 0.01, method)) == "E minor"
    assert recommender.effective_key(_own("/c", 0.99, None)) == "E minor"            # an older method's confidence means nothing
    assert recommender.effective_key(_own("/d", 0.99, "something-else")) == "E minor"
    assert recommender.effective_key(_own("/e", 0.99, method, key_text="Am")) == "Am"

    db.add_all([_own("/sure.wav", 0.9, method), _own("/unsure.wav", 0.5, method)])
    db.commit()
    assert {t.absolute_path for t in search.search(db, "key:8B")} == {"/sure.wav"}
    assert {t.absolute_path for t in search.search(db, "key:9A")} == {"/unsure.wav"}
    stats = musical_key.key_stats(db)
    assert (stats["analyzed"], stats["djay"], stats["counts"]["8B"], stats["counts"]["9A"]) == (1, 1, 1, 1)


def test_two_analyses_that_agree_outrank_a_sure_own_key(db):
    """djay and Traktor agree, so their key is shown over a confident own key, everywhere a key is read."""
    from app.services import key_detect, musical_key

    track = _own("/agree.wav", 0.95, key_detect.METHOD, key_traktor="E minor")
    db.add_all([track, _own("/alone.wav", 0.95, key_detect.METHOD)])
    db.commit()
    assert recommender.effective_key(track) == "E minor" and recommender.key_weight(track) == 1.0
    assert {t.absolute_path for t in search.search(db, "key:9A")} == {"/agree.wav"}
    assert {t.absolute_path for t in search.search(db, "key:8B")} == {"/alone.wav"}
    stats = musical_key.key_stats(db)
    assert (stats["djay"], stats["analyzed"], stats["traktor"]) == (1, 1, 0)
