"""«Ρώτα τη συλλογή» (frontend/src/lib/askLibrary.ts) writes queries for services/search.py. Every query of the
shared vectors (fixtures/twins/ask_library.json, which frontend/tests/askLibrary.test.ts reads phrase by phrase) must
be one the search reads as meant: each `field:` token has a compiler, each bare word is a bare token or one of the
words the reader kept as free text, and the search runs."""
from __future__ import annotations

import json
from pathlib import Path

from app.services import search
from app.services.query_grammar import tokenize

VECTORS = json.loads((Path(__file__).parent / "fixtures" / "twins" / "ask_library.json").read_text(encoding="utf-8"))
QUERIES = [row["query"] for row in VECTORS["rows"] if row["query"]]


def test_the_vectors_hold_enough_phrases():
    assert len(VECTORS["rows"]) >= 60
    assert len(QUERIES) >= 55


def test_every_token_is_one_the_search_knows():
    unknown = []
    for query in QUERIES:
        for token in tokenize(query):
            if token.field:
                if token.field.lower() not in search._FIELD_COMPILERS:
                    unknown.append((query, f"{token.field}:{token.value}"))
            elif token.value != "OR" and token.value.lower() not in search._BARE_TOKENS and "_" in token.value:
                unknown.append((query, token.value))
    assert unknown == []


def test_every_query_runs(db):
    for query in QUERIES:
        assert search.count(db, query) == 0
        search.search(db, query, limit=5)
