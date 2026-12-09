"""«Ρώτα τη συλλογή» (frontend/src/lib/askLibrary.ts) writes queries for services/search.py. Every query of the
shared vectors (fixtures/twins/ask_library.json, which frontend/tests/askLibrary.test.ts reads phrase by phrase) must
be one the search reads as meant: each token compiles to a real criterion (a field token, an unquoted bare token,
`-untagged` included, never falls back to free text), and a small hand-built library gives the tracks each of a set
of phrases asks for."""
from __future__ import annotations

import json
from pathlib import Path

import pytest
from sqlalchemy.sql.elements import False_
from sqlmodel import Session

from app.db import reindex_track
from app.models import Track, TrackDJProfile
from app.services import search
from app.services.query_grammar import tokenize

VECTORS = json.loads((Path(__file__).parent / "fixtures" / "twins" / "ask_library.json").read_text(encoding="utf-8"))
QUERIES = [row["query"] for row in VECTORS["rows"] if row["query"]]
QUERY_OF = {row["phrase"]: row["query"] for row in VECTORS["rows"]}


def test_the_vectors_hold_enough_phrases():
    assert len(VECTORS["rows"]) >= 60
    assert len(QUERIES) >= 55


def test_every_token_compiles_to_a_real_criterion(db):
    """A field token or a bare token must compile; only a plain word may become free text."""
    wrong = []
    for query in QUERIES:
        for token in tokenize(query):
            if token.value == "OR" and not (token.neg or token.field or token.quoted):
                continue
            free: list[str] = []
            excluded: list[str] = []
            crit = search._token_criterion(db, token, free, excluded)
            label = f"{'-' if token.neg else ''}{token.field + ':' if token.field else ''}{token.value}"
            if crit is None:
                # Free text: a plain word that went to the text search, and never one the search knows as a token.
                if token.field or (not token.quoted and token.value.lower() in search._BARE_TOKENS) or "_" in token.value:
                    wrong.append((query, label, "not compiled"))
                elif token.value not in (excluded if token.neg else free):
                    wrong.append((query, label, "dropped"))
            elif isinstance(crit, False_):
                wrong.append((query, label, "matches nothing"))
    assert wrong == []


def test_a_quoted_word_is_always_text(db):
    """`"unknown"` finds the word, never the status: the reader quotes a leftover word the search would read as a
    token, and a track pick quotes a title such as «Unknown»."""
    titled = _mk(db, "/unknown-title.wav", title="Unknown", personal_status="approved")
    status = _mk(db, "/unknown-status.wav", title="Plain", personal_status="unknown")
    assert _paths(db, "unknown") == {status.absolute_path}
    assert _paths(db, '"unknown"') == {titled.absolute_path}
    assert _paths(db, '-"unknown"') == {status.absolute_path}


def _mk(db: Session, path: str, *, title: str | None = None, bpm: float | None = None, key: str | None = None,
        plays: int = 0, **profile) -> Track:
    track = Track(absolute_path=path, title=title or path.strip("/"), bpm=bpm, key_text=key, play_count=plays,
                  missing=False)
    db.add(track)
    db.commit()
    db.refresh(track)
    if profile:
        db.add(TrackDJProfile(track_id=track.id, **profile))
        db.commit()
    reindex_track(db, track.id)
    return track


def _paths(db: Session, query: str) -> set[str]:
    rows = search.search(db, query, limit=100)
    assert search.count(db, query) == len(rows)
    return {t.absolute_path for t in rows}


@pytest.fixture
def library(db):
    _mk(db, "/dark-forest.wav", bpm=151, key="8A", darkness=8, melody=2, energy=8, psy_substyle="forest",
        personal_status="weapon", set_role="peak")
    _mk(db, "/bright-morning.wav", bpm=138, key="5B", darkness=1, melody=8, energy=5, psy_substyle="full-on",
        personal_status="approved", vocal_density="vocal", plays=4)
    _mk(db, "/bright-plain.wav", bpm=140, key="9A", darkness=1, melody=2, energy=3, psy_substyle="goa",
        personal_status="testing", set_role="opener", vocal_density="samples", plays=2)
    _mk(db, "/dark-melodic.wav", bpm=146, key="9A", darkness=6, melody=9, energy=6, psy_substyle="darkpsy",
        personal_status="approved", set_role="reset", plays=1)
    _mk(db, "/unrated.wav", bpm=147)
    return db


# Each phrase's query (read from the shared vectors, so the frontend's reading is what runs) and the tracks it must give.
EXPECTED = {
    "dark forest 150+ never played": {"/dark-forest.wav"},
    "όχι πάνω από 150": {"/bright-morning.wav", "/bright-plain.wav", "/dark-melodic.wav", "/unrated.wav"},
    "όχι πρωινά": {"/dark-forest.wav", "/bright-plain.wav", "/dark-melodic.wav", "/unrated.wav"},
    "όχι πολύ σκοτεινά": {"/bright-morning.wav", "/bright-plain.wav", "/dark-melodic.wav", "/unrated.wav"},
    "όχι forest ή darkpsy": {"/bright-morning.wav", "/bright-plain.wav", "/unrated.wav"},
    "φωνητικά ή ομιλία": {"/bright-morning.wav", "/bright-plain.wav"},
    "ηρεμία ή ζέσταμα": {"/bright-plain.wav"},
    "opener or peak": {"/dark-forest.wav", "/bright-plain.wav"},
    "σε Am και Em": {"/dark-forest.wav", "/bright-plain.wav", "/dark-melodic.wav"},
    "145 - 147": {"/dark-melodic.wav", "/unrated.wav"},
    "ό,τι δεν έχει ενέργεια": {"/unrated.wav"},
    "χωρίς χαρακτηρισμό": {"/unrated.wav"},
    "never risky forest": {"/dark-forest.wav"},
    "δοκιμασμένα σκοτεινά": {"/dark-forest.wav"},
    "σκοτεινά ή μελωδικά": {"/dark-forest.wav", "/bright-morning.wav", "/dark-melodic.wav"},
    "approved or never played": {"/dark-forest.wav", "/bright-morning.wav", "/dark-melodic.wav", "/unrated.wav"},
    "πάνω από 145 και κάτω από 150": {"/dark-melodic.wav", "/unrated.wav"},
    "όχι σκοτεινά η μελωδία": {"/bright-morning.wav"},
}


@pytest.mark.parametrize("phrase", sorted(EXPECTED))
def test_a_phrase_gives_the_tracks_it_asks_for(library, phrase):
    assert phrase in QUERY_OF, f"{phrase!r} is not in the shared vectors"
    assert _paths(library, QUERY_OF[phrase]) == EXPECTED[phrase]


def test_every_query_runs(library):
    for query in QUERIES:
        search.count(library, query)
        search.search(library, query, limit=5)
