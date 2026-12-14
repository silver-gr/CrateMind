import json
from copy import deepcopy
from pathlib import Path

import pytest

from scripts.research.hybrid_analysis.native import beat_at, events


def _record(sections, *, duration=130.0, grid=None, anchors=None, fills=None, phrases=None):
    return {
        "id": 1,
        "duration_s": duration,
        "beat_times_s": [] if grid is None else grid,
        "structure": {
            "track_id": 1,
            "version": 6,
            "quality": 0.9,
            "sections": sections,
            "anchors": [] if anchors is None else anchors,
            "fills": [] if fills is None else fills,
            "phrases": [] if phrases is None else phrases,
            "bpm": 120.0,
        },
    }


def _section(start, beats, bass, **values):
    return {"start_s": start, "beats": beats, "bass": bass, "level": 0.8 if bass else 0.3, **values}


def test_beat_at_interpolates_a_measured_grid_and_has_a_bounded_edge():
    grid = [0.2, 0.7, 1.3, 1.9]
    assert beat_at(grid, 1.0) == pytest.approx(1.5)
    assert beat_at(grid, 1.9) == pytest.approx(3.0)
    assert beat_at(grid, 0.0) == pytest.approx(-0.4)
    assert beat_at(grid, 2.5) == pytest.approx(4.0)
    assert beat_at(grid, 2.501) is None
    assert beat_at(grid, -0.301) is None
    assert beat_at([0.2], 0.2) is None
    assert beat_at(grid, float("nan")) is None


def test_legacy_drop_rule_matches_shared_v6_entrance_vectors():
    repo = Path(__file__).resolve().parents[4]
    path = repo / "backend/tests/fixtures/twins/entrance_candidates.json"
    vectors = json.loads(path.read_text(encoding="utf-8"))
    assert vectors
    for vector in vectors:
        sections = vector["sections"]
        section_events = [e for e in events(_record(sections)) if e["kind"] == "section"]
        candidates = [
            i for i, (section, event) in enumerate(zip(sections, section_events, strict=True))
            if section["bass"] and section.get("kind") != "buildup" and event["label"] != "drop"
        ]
        assert candidates == vector["candidates"], vector["name"]


@pytest.mark.parametrize("mark", [False, "true", 1, None])
def test_only_a_literal_true_marks_an_entrance(mark):
    sections = [
        _section(0, 40, False, entrance_drop=True),
        _section(20, 32, True, entrance_drop=mark, role="drop"),
        _section(36, 12, False),
        _section(42, 32, True, entrance_drop=True, role="groove"),
    ]
    assert [e["label"] for e in events(_record(sections))] == ["intro", "groove", "break", "drop"]


def test_operational_anchors_and_visual_events_keep_their_own_scope():
    section = _section(-0.004, 8, True, role="drop", changes=[
        {"start_s": 1.8, "offset_beats": 3, "kind": "high_up", "role": "drop"},
    ])
    grid = [-0.004, 0.5, 1.15, 1.8, 2.01, 2.7, 3.2, 3.8, 4.4]
    record = _record([section], duration=4.5, grid=grid, anchors=[-0.004], phrases=[-0.004, 3.2],
                     fills=[{"start_s": 1.15, "beats": 2}])
    before = deepcopy(record)
    projected = events(record)
    assert record == before
    assert [(e["time_s"], e["kind"], e["label"]) for e in projected] == [
        (0.0, "anchor", "bass_anchor"),
        (0.0, "section", "groove"),
        (1.15, "fill_start", "bass_fill"),
        (1.8, "change", "groove"),
        (2.01, "fill_end", "bass_fill"),
    ]
    assert [e["beat"] for e in projected] == pytest.approx([0.004 / 0.504, 0.004 / 0.504, 2, 3, 4])


def test_unknown_clock_keeps_timed_observations_and_the_raw_fill_length():
    record = _record([], fills=[{"start_s": 4.0, "beats": 2}])
    assert events(record) == [{"time_s": 4.0, "kind": "fill_start", "label": "bass_fill", "beat": None}]
    assert record["structure"]["fills"] == [{"start_s": 4.0, "beats": 2}]


def test_version_track_and_time_validation_rejects_mismatched_inputs():
    record = _record([], duration=20, anchors=[20.01])
    with pytest.raises(ValueError, match="anchor time"):
        events(record)
    record["structure"]["version"] = 5
    with pytest.raises(ValueError, match="version must be 6"):
        events(record)
    record["structure"]["version"] = 6
    record["structure"]["track_id"] = 2
    with pytest.raises(ValueError, match="track_id must match"):
        events(record)
    with pytest.raises(ValueError, match="strictly increasing"):
        events(_record([], grid=[0.1, 0.1]))
    with pytest.raises(ValueError, match="section time"):
        events(_record([_section(-0.01, 16, False)]))
    with pytest.raises(ValueError, match="within their parent section"):
        events(_record([
            _section(0, 24, True, changes=[{"start_s": 14, "kind": "pattern", "offset_beats": 4}]),
            _section(12, 24, False),
        ]))
