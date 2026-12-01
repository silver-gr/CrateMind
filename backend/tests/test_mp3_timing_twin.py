"""mp3_timing.lead_in_shift against the file heads its frontend twin mp3Junk.ts is fed too
(frontend/tests/mp3JunkTwin.test.ts reads the same file). Files are written to tmp_path only."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from app.services.mp3_timing import lead_in_shift

VECTORS = json.loads((Path(__file__).parent / "fixtures/twins/mp3_head_vectors.json").read_text(encoding="utf-8"))["vectors"]


def head(parts: list[dict]) -> bytes:
    return b"".join(bytes.fromhex(p["hex"]) if "hex" in p else bytes(p["zeros"]) for p in parts)


@pytest.mark.parametrize("vector", VECTORS, ids=lambda v: v["name"])
def test_the_backend_reads_each_head(vector, tmp_path):
    path = tmp_path / "twin.mp3"
    path.write_bytes(head(vector["parts"]))
    assert lead_in_shift(path) == vector["lead_in_shift"]


@pytest.mark.parametrize("vector", VECTORS, ids=lambda v: v["name"])
def test_a_shift_and_junk_never_come_together(vector):
    # The two readers agree on where the audio starts: a frame right after the tags, or not.
    assert not (vector["lead_in_shift"] and vector["junk_before_audio"])
