"""services/tempo.py against the vectors its frontend twin lib/tempo.ts is fed too
(frontend/tests/tempoTwin.test.ts reads the same file)."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from app.models import Track
from app.services.tempo import bpm_source, effective_bpm

VECTORS = json.loads((Path(__file__).parent / "fixtures/twins/tempo_vectors.json").read_text(encoding="utf-8"))["vectors"]
_SPECIAL = {"nan": float("nan"), "inf": float("inf"), "-inf": float("-inf")}


def _track(fields: dict) -> Track:
    values = {key: _SPECIAL.get(value, value) if isinstance(value, str) and key != "bpm_consensus_sources" else value
              for key, value in fields.items() if key != "hint"}
    if fields.get("hint") == "title":
        values["title"] = "Song (146 BPM)"
    return Track(absolute_path="/twin.wav", **values)


def test_there_are_vectors():
    assert len(VECTORS) >= 20


@pytest.mark.parametrize("vector", VECTORS, ids=lambda v: json.dumps(v["track"], sort_keys=True))
def test_the_backend_resolves_each_vector(vector):
    track = _track(vector["track"])
    assert effective_bpm(track) == vector["bpm"]
    assert bpm_source(track) == vector["source"]
