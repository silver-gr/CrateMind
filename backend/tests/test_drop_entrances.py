"""Regression cases for v6, using hand-built beats and the deck's shared eligibility vectors."""

import json
from dataclasses import replace
from pathlib import Path

import numpy as np
import pytest

from app.services import drop_entrances as de
from app.services import track_structure as ts


def test_candidates_are_the_mains_unnamed_by_the_original_deck_rule():
    cases = json.loads(
        (Path(__file__).parent / "fixtures/twins/entrance_candidates.json").read_text()
    )
    assert cases
    for case in cases:
        sections = tuple(
            ts.Section(**{**s, "changes": tuple(ts.Change(**c) for c in s.get("changes", ()))})
            for s in case["sections"]
        )
        assert de._unnamed_mains(sections) == case["candidates"], case["name"]


def _beats(start=128, gap=None, highs=0.16):
    """High percussion recedes as the kick starts. Optionally interrupt an earlier bass run."""
    n = start + 96
    energy = np.full((8, n), 0.04)
    power = np.full((n, 3, 4), 0.04)
    swing = np.ones((2, n))
    quiet = slice(0 if gap is None else start - gap, start)
    energy[:2] = 0.5
    energy[:2, quiet] = 0.002
    energy[-1, quiet] = highs
    power[:, 0] = [1, 0.4, 0.3, 0.3]
    power[quiet, 0] = 0.002
    power[quiet, 2] = highs
    swing[0, quiet] = 0
    return dict(per_beat=energy, times=np.arange(n) / 2, downbeat=0, swing=swing, power=power)


@pytest.mark.parametrize(
    "start,gap,highs,marked",
    [
        (128, None, 0.16, True),  # first sustained kick with a pronounced change above the bass
        (128, None, 0.12, False),  # just below the stricter cutoff
        (160, 24, 0.16, True),  # six-bar stop and a change of kick
        (128, 16, 0.16, False),  # short pause in a continuing phrase
        (160, 32, 0.16, False),  # already a drop by the gap rule
    ],
)
def test_only_the_marker_can_change_at_an_existing_entrance(start, gap, highs, marked):
    beats = _beats(start, gap, highs)
    base = ts.structure_from_beats(**beats)
    measured = ts.structure_from_beats(**beats, grid_confidence=0.8, downbeat_confidence=0.5)
    assert base.sections[-1].start_s == start / 2
    expected = (*base.sections[:-1], replace(base.sections[-1], entrance_drop=marked))
    assert measured == replace(base, sections=expected)


def test_the_two_beat_count_move_leaves_the_drop_evidence_alone(monkeypatch):
    """The fit read anchors and phrase lines that never moved by two beats: it still gets those."""
    beats = _beats()
    beats["per_beat"][:2, 120:128] = 0.28  # a drone, the kick over it from 126, the bass on the bar line
    beats["swing"][0, 126:] = 1
    for name in ("per_beat", "swing"):
        beats[name][:, 160:176] = beats[name][:, 100:116]
    beats["power"][160:176] = beats["power"][100:116]
    given, mark = [], de.mark_entrances
    monkeypatch.setattr(de, "mark_entrances", lambda *a, **k: given.append((k["anchors"], k["phrases"])) or mark(*a, **k))
    measured = ts.structure_from_beats(**beats, grid_confidence=0.8, downbeat_confidence=0.5)
    assert measured.anchors == (64.0, 88.0) and measured.sections[1].start_s == 63.0
    monkeypatch.setattr(ts, "_on_entrance", lambda a, *_: a)
    unmoved = ts.structure_from_beats(**beats, grid_confidence=0.8, downbeat_confidence=0.5)
    assert unmoved.anchors == (63.0, 88.0)
    assert given[0] == given[1] and given[0][0] == [126, 176]
    assert [entrance.beat for entrance in measured.entrances] == [176]
    assert (measured.entrances, measured.sections) == (unmoved.entrances, unmoved.sections)


def test_scoring_matches_the_frozen_fit_on_an_artificial_entrance():
    inputs = _beats()
    start = np.array([128])
    x = de._measure(
        inputs["per_beat"], inputs["swing"], inputs["power"], start, start, start, start, start
    )
    assert x.keys() == de.WEIGHTS.keys()
    values = np.column_stack([x[name] for name in de.FEATURES])
    coef = np.asarray(list(de.WEIGHTS.values())).T[2]
    scores = de._scores(x)
    assert scores[0] == pytest.approx(0.7679003043592665, abs=1e-10)
    np.testing.assert_array_equal(scores, de.probability(de.standardized(values), de.INTERCEPT, coef))
    assert de.CUTOFF == 0.7495062344522583


@pytest.mark.parametrize("grid,bar", [(None, 1), (1, None), (0.799, 1), (1, 0.499), (1, np.nan)])
def test_missing_or_unreliable_grid_keeps_the_original_structure(grid, bar):
    beats = _beats()
    assert ts.structure_from_beats(**beats, grid_confidence=grid, downbeat_confidence=bar) == (
        ts.structure_from_beats(**beats)
    )


def test_bad_inputs_or_uncertain_bass_leave_an_otherwise_strong_entrance_alone():
    beats = _beats()
    plain = ts.structure_from_beats(**beats)
    args = dict(
        beats,
        grid_confidence=1,
        downbeat_confidence=1,
        bounds=np.array([0, 128, 224]),
        anchors=[128],
        phrases=[0, 32, 64, 96, 128, 160, 192],
        fills=[],
    )
    assert de.mark_entrances(replace(plain, quality=0.8), **args).sections[-1].entrance_drop
    weak = replace(plain, quality=0.799)
    assert de.mark_entrances(weak, **args) is weak
    assert de.mark_entrances(plain, **{**args, "power": beats["power"][:-1]}) is plain
    beats["power"][150, 1, 2] = np.nan
    assert de.mark_entrances(plain, **args) is plain


def test_only_existing_mains_with_two_bars_before_and_four_clear_bars_after():
    def candidates(start=8, length=16, bar=0, fills=()):
        sections = (ts.Section(0, start, False, 0.2), ts.Section(start / 2, length, True, 1))
        times = np.arange(start + length) / 2
        return de._candidates(
            sections, np.array([0, start, len(times)]), times, bar, fills
        ).tolist()

    assert candidates() == [1]
    assert candidates(bar=-1) == [1]
    assert candidates(bar=2) == []
    assert candidates(start=7) == []
    assert candidates(length=15) == []
    assert candidates(length=40, fills=[(23, 26)]) == []
    assert candidates(length=40, fills=[(24, 27)]) == [1]


def test_peak_selection_is_strict_and_keeps_the_earliest_tied_entrance():
    beats = np.array([8, 24, 40, 41, 80, 120])
    scores = np.array([0.8, 0.9, 0.9, 0.8, de.CUTOFF, np.nextafter(de.CUTOFF, 0)])
    assert de._peaks(beats, scores) == [1, 3, 4]


def test_texture_requires_a_persistent_change_and_full_context_on_both_sides():
    # The sixteenth pattern changes at beat 32, then only its gain changes at 64.
    bands = np.zeros((8, 96))
    power = np.zeros((96, 3, 4))
    power[:32, 2, 0] = 1
    power[32:, 2, 2] = 1
    power[64:, 2, 2] = 10
    x = de._texture(bands, power, np.array([32, 64]))
    for window in ("step", "persist4", "persist8"):
        assert x["texture_high_rhythm_" + window] == pytest.approx([np.sqrt(2), 0])
        assert not x["texture_spectrum_" + window].any()
    short = de._texture(bands[:, 16:], power[16:], np.array([16]))
    assert short["texture_high_rhythm_persist4"][0] > 0
    assert short["texture_high_rhythm_persist8"][0] == 0
