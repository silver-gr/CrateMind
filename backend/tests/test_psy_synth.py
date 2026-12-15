"""Tests for the synth engine, using arrangements with hand-written truth."""
from dataclasses import replace

import numpy as np
import pytest

from tests import psy_synth as synth
from tests.psy_arrangements import Case, Part


def _case(*parts: Part, lead_in_s: float = 0.0) -> Case:
    return Case("engine_test", "fullon", 145.0, 77, lead_in_s, parts)


def test_render_is_seeded():
    case = _case(Part("intro", 8), Part("groove", 8, "F", top=frozenset({"hats", "lead"})))
    first, truth = synth.render(case)
    repeat, repeat_truth = synth.render(case)
    other, _ = synth.render(replace(case, seed=case.seed + 1))

    assert first.dtype == np.float32
    assert first.shape == (round(truth.seconds * synth.SR),)
    assert np.isfinite(first).all() and 0.0 < np.abs(first).max() <= 1.0
    np.testing.assert_array_equal(first, repeat)
    assert not np.array_equal(first, other)
    assert truth.to_json() == repeat_truth.to_json()


def test_truth_keeps_inner_gap_and_extends_outro_over_terminal_gap():
    case = _case(
        Part("intro", 32, "K"),
        Part("groove", 64, "F", gaps=(32, 4)),
        Part("outro", 16),
        lead_in_s=1.2,
    )
    truth = synth.truth_of(case)

    assert truth.first_downbeat == 2
    assert truth.end_beat == 114
    assert truth.beats_s[2] == 1.2
    assert truth.beats_s[0] == pytest.approx(0.3724137931)
    assert truth.beats_s[114] == pytest.approx(47.5448275862)
    assert truth.beats_s[-1] < truth.seconds
    assert truth.parts == (("intro", 2, 32), ("groove", 34, 64), ("outro", 98, 16))
    assert truth.sections == ((2, 32, False, ""), (34, 60, True, ""), (94, 20, False, ""))
    assert truth.anchors == (34,)
    assert truth.phrases == (2, 34, 66, 98)
    assert truth.fills == ((62, 4),)
    assert truth.ambiguous == ((0, 38),)
    assert truth.low_end[:114] == "--" + "K" * 32 + ("F" * 28 + "----") * 2 + "-" * 16
    assert truth.low_end[114:] == "---"


@pytest.mark.parametrize("with_stop", [True, False], ids=["stop", "dip"])
def test_buildup_stop_and_dip_truth(with_stop):
    build = (
        (Part("buildup", 28, "W", gain=0.6), Part("stop", 4))
        if with_stop
        else (Part("buildup", 32, "W", gain=0.6, dip=2),)
    )
    truth = synth.truth_of(_case(
        Part("intro", 32), *build, Part("drop", 32, "F", restart=True), Part("outro", 16),
    ))

    assert truth.sections == (
        (0, 32, False, ""), (32, 32, True, "buildup"), (64, 32, True, ""), (96, 16, False, ""),
    )
    assert truth.anchors == (32, 64)
    assert truth.phrases == (0, 32, 64, 96)
    assert truth.fills == (((60, 4),) if with_stop else ())
    assert truth.low_end[60:65] == ("----F" if with_stop else "WWWWF")


def test_phrase_line_at_eight_beats_stays_and_at_four_gives_way():
    truth = synth.truth_of(_case(
        Part("groove", 40, "F"),
        Part("drop", 36, "F", restart=True),
        Part("drop", 32, "F", restart=True),
    ))

    assert truth.anchors == (0, 40, 76)
    assert truth.phrases == (0, 32, 40, 76)


def test_beat_mapping_checks_distance_including_an_early_first_onset():
    truth = synth.truth_of(_case(Part("groove", 16, "F")))
    beat = truth.beats_s[4]

    assert synth.on_beats([-0.005, beat + 0.014, beat + 0.015], truth) == [0, 4, 4]
    with pytest.raises(synth.OffBeat, match=r"16\.0 ms from beat 4"):
        synth.on_beats([beat + 0.016], truth)
    with pytest.raises(synth.OffBeat):
        synth.on_beats([beat + 30.0 / truth.bpm], truth)


def test_beat_list_is_returned_without_structure(monkeypatch):
    grid = synth.bd.GridResult(145.0, 0.0, 1.0, None, 1.0, beats=np.array([0.0, 0.4]))
    monkeypatch.setattr(synth.bd, "detect_with_bands", lambda audio, hint: (grid, np.empty((8, 0))))

    measurement = synth.measure(np.empty(0, dtype=np.float32), hint_bpm=145.0)

    assert measurement.grid is grid
    assert measurement.structure is None


def test_steady_measurement_matches_production_structure(monkeypatch):
    from app.services.audio_analysis import _structure_of

    case = _case(
        Part("intro", 64, top=frozenset({"pad", "perc"})),
        Part("groove", 128, "F", top=frozenset({"hats", "lead"})),
        Part("outro", 64, top=frozenset({"perc"})),
        lead_in_s=0.3,
    )
    audio, truth = synth.render(case)
    detect_with_bands = synth.bd.detect_with_bands
    bands = None

    def capture_bands(samples, hint):
        nonlocal bands
        grid, bands = detect_with_bands(samples, hint)
        return grid, bands

    monkeypatch.setattr(synth.bd, "detect_with_bands", capture_bands)
    measured = synth.measure(audio, hint_bpm=truth.bpm)
    grid = measured.grid
    assert grid is not None and grid.beats is None
    assert measured.structure is not None
    assert measured.structure == _structure_of(
        bands, grid.bpm, grid.anchor_s, None, grid.confidence,
        audio.size / synth.SR, 0, truth.bpm, downbeat_confidence=grid.downbeat_confidence,
    )
