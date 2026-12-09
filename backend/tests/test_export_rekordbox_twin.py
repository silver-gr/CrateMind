"""The Rekordbox export copies two choices of the decks: the grid they build from a stored beat grid
(`buildBeatGrid`, frontend/src/lib/beatGrid.ts) and the cue on each pad (`loadCuePadSlots`, lib/cuePads.ts).
Both sides read fixtures/twins/deck_grid_vectors.json (frontend/tests/deckGridTwin.test.ts is the other side)."""
from __future__ import annotations

import json
import math
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.services.exporter_rekordbox import deck_grid, pad_slots

VECTORS = Path(__file__).parent / "fixtures" / "twins" / "deck_grid_vectors.json"
if not VECTORS.exists():
    pytest.fail(f"UNKNOWN: the shared vectors file is missing ({VECTORS}); the twin cannot be compared",
                pytrace=False)
DATA = json.loads(VECTORS.read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", DATA["grids"], ids=[c["name"] for c in DATA["grids"]])
def test_the_decks_grid(case):
    dto = case["dto"]
    grid = deck_grid(dto.get("source") or "", dto["bpm"], dto["straight"], dto["anchor_s"],
                     dto["first_downbeat_index"], dto["beats"], case["bpm"], case["downbeat"])
    expected = case["expected"]
    if expected is None:
        assert grid is None
        return
    assert grid is not None and grid.kind == expected["kind"]
    if grid.kind == "straight":
        assert math.isclose(grid.anchor, expected["anchor"], abs_tol=1e-9)
        assert math.isclose(grid.period, expected["period"], abs_tol=1e-12)
    else:
        assert grid.down == expected["down"]
        assert len(grid.times) == len(expected["times"])
        assert all(math.isclose(a, b, abs_tol=1e-9) for a, b in zip(grid.times, expected["times"]))


def test_there_are_vectors():
    assert len(DATA["grids"]) >= 20 and len(DATA["pads"]) >= 8


@pytest.mark.parametrize("case", DATA["pads"], ids=[c["name"] for c in DATA["pads"]])
def test_the_pads(case):
    cues = [SimpleNamespace(**cue) for cue in case["cues"]]
    assert pad_slots(cues, case["saved"]) == case["expected"]
