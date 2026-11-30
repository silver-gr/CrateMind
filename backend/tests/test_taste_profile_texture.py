"""``texture_pair`` against the vectors its frontend twin is fed too
(frontend/tests/tasteProfileTexture.test.ts reads the same JSON file)."""
import json
from pathlib import Path

from app.services import taste_profile

PAIRS = json.loads((Path(__file__).parent / "melody_texture_vectors.json").read_text(encoding="utf-8"))["pairs"]


def test_the_vectors_cover_unrated_sides_both_answers_and_the_band_edge():
    assert len(PAIRS) >= 12
    assert {expected for _a, _b, expected in PAIRS} == {True, False}
    assert any(a is None for a, _b, _e in PAIRS) and any(b is None for _a, b, _e in PAIRS)
    assert [3, 4, False] in PAIRS and [3, 3, True] in PAIRS  # the band edge: 3 is «υφή», 4 is «μοτίβα»


def test_two_melodies_are_a_texture_pair_only_when_both_are_rated_texture():
    for a, b, expected in PAIRS:
        assert taste_profile.texture_pair(a, b) is expected, (a, b)
        assert taste_profile.texture_pair(b, a) is expected, (b, a)
