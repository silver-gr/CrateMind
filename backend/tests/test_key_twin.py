"""musical_key.resolve_key, recommender.key_weight and the SQL key (search's `key:`) against the vectors its
frontend twin lib/camelot.ts is fed too (frontend/tests/keyTwin.test.ts reads the same file)."""
from __future__ import annotations

import importlib.util
import itertools
import json
from pathlib import Path

import pytest
from sqlmodel import select

from app.models import Track
from app.services import recommender, search
from app.services.musical_key import resolve_key, to_camelot

TWINS = Path(__file__).parent / "fixtures/twins"
VECTORS = json.loads((TWINS / "key_vectors.json").read_text(encoding="utf-8"))["vectors"]


def _make_key_vectors():
    spec = importlib.util.spec_from_file_location("make_key_vectors", TWINS / "make_key_vectors.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _resolve(fields, keynet=True):
    return resolve_key(fields["key_text"], fields["key_djay"], fields["key_analyzed"],
                       fields["key_analyzed_confidence"], fields["key_analyzed_method"], fields["key_traktor"],
                       fields.get("key_manual"), fields.get("key_keynet") if keynet else None)


def test_the_vector_file_is_what_its_script_writes():
    module = _make_key_vectors()
    assert module.render() == (TWINS / "key_vectors.json").read_text(encoding="utf-8")
    assert len(VECTORS) >= 500
    assert sum("key_manual" in vector["track"] for vector in VECTORS) >= 200
    assert sum("key_keynet" in vector["track"] for vector in VECTORS) >= 200
    # The rows from before KeyNet come first and carry no key_keynet field (their values never change).
    first = next(i for i, vector in enumerate(VECTORS) if "key_keynet" in vector["track"])
    assert first == 845 and all("key_keynet" in vector["track"] for vector in VECTORS[first:])


def test_without_a_keynet_key_every_vector_is_the_rule_of_2026_12_01():
    """KeyNet's key absent, every row resolves as the rule before it (make_key_vectors.expect without KeyNet)."""
    module = _make_key_vectors()
    for vector in VECTORS:
        f = vector["track"]
        key, uncertain, _weight, agree = module.expect(f["key_text"], f["key_analyzed"], f["key_analyzed_confidence"],
                                                       f["key_analyzed_method"], f["key_djay"], f["key_traktor"],
                                                       f.get("key_manual"))
        shown = _resolve(f, keynet=False)
        assert (shown.key, shown.uncertain, list(shown.agree)) == (key, uncertain, agree)
        if "key_keynet" not in f:
            assert (key, uncertain, agree) == (vector["key"], vector["uncertain"], vector["agree"])


def test_the_agreement_loop_gives_the_most_votes_and_the_own_pair_on_a_tie():
    """With four analyses the agreement loop is "most votes; a 2-2 tie to the pair holding CrateMind's key", over
    every way four keys (or their absence) can fall on three Camelot codes."""
    spellings = {"8A": ("A minor", "Am", " 8A ", "A minor"), "9A": ("E minor", "E minor", "Em", "E minor"),
                 "8B": ("C major", "C", "8B", "C major")}
    names = ("analyzed", "djay", "traktor", "keynet")
    checked = 0
    for codes in itertools.product((None, "8A", "9A", "8B"), repeat=4):
        if codes[0] is None:
            continue
        values = [None if code is None else spellings[code][i] for i, code in enumerate(codes)]
        shown = resolve_key(None, values[1], values[0], None, None, values[2], None, values[3])
        votes = {}
        for name, code in zip(names, codes):
            if code is not None:
                votes.setdefault(code, []).append(name)
        most = max(len(holders) for holders in votes.values())
        if most < 2:
            continue
        winners = [code for code, holders in votes.items() if len(holders) == most]
        assert len(winners) == 1 or codes[0] in winners
        winner = winners[0] if len(winners) == 1 else codes[0]
        assert (shown.uncertain, to_camelot(shown.key), shown.agree) == (False, winner, tuple(votes[winner]))
        checked += 1
    assert checked > 100


@pytest.mark.parametrize("vector", VECTORS, ids=lambda v: json.dumps(v["track"], sort_keys=True))
def test_the_backend_resolves_each_vector(vector):
    fields = vector["track"]
    shown = _resolve(fields)
    assert (shown.key, shown.uncertain) == (vector["key"], vector["uncertain"])
    assert shown.agree == tuple(vector["agree"])
    assert shown.source == (vector["agree"][0] if vector["agree"] else None)
    track = Track(absolute_path="/twin.wav", **fields)
    assert recommender.effective_key(track) == vector["key"]
    assert recommender.key_weight(track) == pytest.approx(vector["key_weight"])


def test_the_sql_key_is_the_python_rule_on_every_vector(db):
    tracks = [Track(absolute_path=f"/twin/{i}.wav", **vector["track"]) for i, vector in enumerate(VECTORS)]
    db.add_all(tracks)
    db.commit()
    expected = {f"/twin/{i}.wav": to_camelot(vector["key"]) for i, vector in enumerate(VECTORS)}
    rows = dict(db.exec(select(Track.absolute_path, search._key_col())).all())
    assert rows == expected
    for code in {code for code in expected.values() if code}:
        found = {t.absolute_path for t in search.search(db, f"key:{code}", limit=10_000)}
        assert found == {path for path, value in expected.items() if value == code}
