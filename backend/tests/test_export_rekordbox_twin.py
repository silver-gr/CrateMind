"""The Rekordbox export copies three choices of the decks: the pads' colours (`cueColor`, compared below with
frontend/src/index.css), the grid they build from a stored beat grid
(`buildBeatGrid`, frontend/src/lib/beatGrid.ts) and the cue on each pad (`loadCuePadSlots`, lib/cuePads.ts).
Both sides read fixtures/twins/deck_grid_vectors.json (frontend/tests/deckGridTwin.test.ts is the other side)."""
from __future__ import annotations

import json
import math
import re
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.services.exporter_rekordbox import PAD_RGB, deck_grid, pad_slots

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


REPO = Path(__file__).resolve().parents[2]


def _srgb(lightness: float, chroma: float, hue: float) -> tuple[int, int, int]:
    """CSS oklch() in 8-bit sRGB (Björn Ottosson's OKLab matrices, clipped to the gamut)."""
    a, b = chroma * math.cos(math.radians(hue)), chroma * math.sin(math.radians(hue))
    l_ = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
    m_ = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
    s_ = (lightness - 0.0894841775 * a - 1.2914855480 * b) ** 3
    linear = (4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
              -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
              -0.0041960863 * l_ - 0.7034186147 * m_ + 1.7076147010 * s_)

    def encode(x: float) -> int:
        x = min(1.0, max(0.0, x))
        return round(255 * (12.92 * x if x <= 0.0031308 else 1.055 * x ** (1 / 2.4) - 0.055))
    return tuple(encode(x) for x in linear)


def test_the_hot_cues_take_the_pads_colours():
    cues = (REPO / "frontend/src/components/PlayerCues.tsx").read_text(encoding="utf-8")
    block = cues[cues.index("const cuePointColors"):cues.index("export function cueColor")]
    tokens = re.findall(r"var\(--color-cm-([a-z]+)\)", block)
    assert len(tokens) == len(PAD_RGB)
    css = (REPO / "frontend/src/index.css").read_text(encoding="utf-8")
    dark = css[css.index(":root,\n[data-theme=\"dark\"]"):]
    for token, rgb in zip(tokens, PAD_RGB):
        found = re.search(rf"--cm-{token}: oklch\(([\d.]+) ([\d.]+) ([\d.]+)\);", dark)
        assert found, token
        assert _srgb(*map(float, found.groups())) == rgb, token
