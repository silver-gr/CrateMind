"""track_structure.tempo_factor against the vectors the deck's foldPeriod (lib/beatGrid.ts) is fed too
(frontend/tests/octaveFoldTwin.test.ts reads the same file)."""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import pytest

from app.services.track_structure import fold_beats, tempo_factor

VECTORS = json.loads((Path(__file__).parent / "fixtures/twins/octave_fold_vectors.json").read_text(encoding="utf-8"))["vectors"]
_SPECIAL = {"nan": float("nan"), "inf": float("inf")}


@pytest.mark.parametrize("vector", VECTORS, ids=lambda v: f"{v['grid_bpm']}@{v['bpm']}")
def test_the_structure_folds_each_vector(vector):
    bpm = _SPECIAL.get(vector["bpm"], vector["bpm"])
    assert vector["grid_bpm"] * tempo_factor(vector["grid_bpm"], bpm) == pytest.approx(vector["structure_tempo"], abs=1e-9)


@pytest.mark.parametrize("vector", VECTORS, ids=lambda v: f"{v['grid_bpm']}@{v['bpm']}")
def test_within_one_octave_the_structure_and_the_deck_agree(vector):
    ratio = vector["deck_tempo"] / vector["grid_bpm"]
    if 0.5 - 1e-9 <= ratio <= 2 + 1e-9:
        assert vector["structure_tempo"] == pytest.approx(vector["deck_tempo"], abs=1e-9)
    else:
        assert vector["structure_tempo"] == vector["grid_bpm"]  # the structure folds one octave at most


def test_fold_beats_moves_the_beats_by_the_factor():
    times = np.arange(8) * 0.5
    halved, down = fold_beats(times, 1, 0.5)
    assert list(halved) == [0.5, 1.5, 2.5, 3.5] and down == 0
    doubled, down = fold_beats(times, 1, 2.0)
    assert math.isclose(doubled[1] - doubled[0], 0.25) and len(doubled) == 15 and down == 2
