"""musical_key.resolve_key, recommender.key_weight and the SQL key (search's `key:`) against the vectors its
frontend twin lib/camelot.ts is fed too (frontend/tests/keyTwin.test.ts reads the same file)."""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import pytest
from sqlmodel import select

from app.models import Track
from app.services import recommender, search
from app.services.musical_key import resolve_key, to_camelot

TWINS = Path(__file__).parent / "fixtures/twins"
VECTORS = json.loads((TWINS / "key_vectors.json").read_text(encoding="utf-8"))["vectors"]


def test_the_vector_file_is_what_its_script_writes():
    spec = importlib.util.spec_from_file_location("make_key_vectors", TWINS / "make_key_vectors.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert module.render() == (TWINS / "key_vectors.json").read_text(encoding="utf-8")
    assert len(VECTORS) >= 500
    assert sum("key_manual" in vector["track"] for vector in VECTORS) >= 200


@pytest.mark.parametrize("vector", VECTORS, ids=lambda v: json.dumps(v["track"], sort_keys=True))
def test_the_backend_resolves_each_vector(vector):
    fields = vector["track"]
    shown = resolve_key(fields["key_text"], fields["key_djay"], fields["key_analyzed"],
                        fields["key_analyzed_confidence"], fields["key_analyzed_method"], fields["key_traktor"],
                        fields.get("key_manual"))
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
