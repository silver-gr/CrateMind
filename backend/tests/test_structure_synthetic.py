"""Structure regression checks on synthetic psytrance (plan `.omc/plans/2026-12-15-synthetic-psytrance-structure.md`,
sections 6 and 7). Each case in `psy_arrangements.CASES` is rendered in memory, measured through the production
path (`detect_with_bands`, the fold, `detect_structure`) and compared with the truth its arrangement states.

The assertions are musical truth, not a snapshot of today's output: a detector change that moves a section, an
anchor, a phrase line or a fill on a CI case fails here, and the test id names the case. A case that disagrees is
diagnosed (generator, truth or detector), never loosened or edited to match in silence (section 7).
"""
from __future__ import annotations

import functools

import numpy as np
import pytest

from app.services import beatgrid_detect as bd
from tests import psy_synth as ps
from tests.psy_arrangements import CASES, Case, Part

_BY_NAME = {case.name: case for case in CASES}
_IDS = [case.name for case in CASES]


@functools.cache
def _measured(name: str) -> tuple[ps.Truth, ps.Measured, dict]:
    """One render and one measurement per case. The audio itself is never kept, only facts about it."""
    audio, truth = ps.render(_BY_NAME[name])
    facts = {
        "dtype": audio.dtype,
        "ndim": audio.ndim,
        "finite": bool(np.isfinite(audio).all()),
        "peak": float(np.abs(audio).max()),
        "seconds": audio.size / ps.SR,
    }
    return truth, ps.measure(audio, hint_bpm=truth.bpm), facts


def _where(beat: int, truth: ps.Truth) -> str:
    """'bar 23 beat 1, inside groove bars 17-80' for a beat index, counted from the first downbeat."""
    offset = beat - truth.first_downbeat
    text = f"bar {offset // 4 + 1} beat {offset % 4 + 1} (index {beat})"
    for name, start, length in truth.parts:
        if start <= beat < start + length:
            first_bar = (start - truth.first_downbeat) // 4 + 1
            last_bar = (start + length - 1 - truth.first_downbeat) // 4 + 1
            return f"{text}, inside {name} bars {first_bar}-{last_bar}"
    return f"{text}, outside the arrangement"


def _diff(what: str, measured: list[int], expected: list[int], truth: ps.Truth) -> str:
    extra = sorted(set(measured) - set(expected))
    missing = sorted(set(expected) - set(measured))
    lines = [f"{truth.case}: {what} differ from the truth"]
    lines += [f"  {_where(b, truth)}: {what} measured; truth has none" for b in extra]
    lines += [f"  {_where(b, truth)}: {what} in the truth; none measured" for b in missing]
    if not extra and not missing:
        lines.append(f"  same beats, different order or count: measured {measured}, truth {expected}")
    return "\n".join(lines)


def _structure(name: str) -> tuple[ps.Truth, object]:
    truth, m, _ = _measured(name)
    s = m.structure
    assert s is not None, f"{name}: no structure measured (grid {m.grid})"
    return truth, s


def test_roster_is_not_empty() -> None:
    # An empty roster would parametrize to nothing and pass quietly.
    assert CASES, "psy_arrangements.CASES is empty: no synthetic structure case runs"
    assert len(_BY_NAME) == len(CASES), "case names repeat"


@pytest.mark.parametrize("name", _IDS)
def test_render(name: str) -> None:
    _, _, facts = _measured(name)
    assert facts["dtype"] == np.float32 and facts["ndim"] == 1
    assert ps.SR == 22_050
    assert facts["finite"], f"{name}: the render holds NaN or inf"
    assert facts["peak"] <= 1.0, f"{name}: peak {facts['peak']:.4f} over full scale"
    assert 30.0 <= facts["seconds"] <= 20 * 60, f"{name}: {facts['seconds']:.1f} s long"


@pytest.mark.parametrize("name", _IDS)
def test_grid(name: str) -> None:
    truth, m, _ = _measured(name)
    g = m.grid
    assert g is not None, f"{name}: no grid"
    assert g.beats is None, f"{name}: a beat list, not one steady grid"
    assert g.confidence >= bd.MIN_CONFIDENCE, f"{name}: grid confidence {g.confidence:.3f}"
    assert abs(g.bpm - truth.bpm) <= 0.05, f"{name}: {g.bpm:.3f} BPM, truth {truth.bpm}"
    first = ps.on_beats([g.anchor_s], truth)
    assert first == [truth.first_downbeat], (
        f"{name}: the grid starts at {_where(first[0], truth)}, "
        f"truth at {_where(truth.first_downbeat, truth)}")
    assert g.downbeat_confidence >= bd.BAR_LINE_SURE, (
        f"{name}: downbeat confidence {g.downbeat_confidence:.3f}")


@pytest.mark.parametrize("name", _IDS)
def test_sections(name: str) -> None:
    truth, s = _structure(name)
    assert s.quality >= 0.8, f"{name}: quality {s.quality:.3f} (0.1 over the method's 0.7 line)"
    starts = ps.on_beats([x.start_s for x in s.sections], truth)
    expected = [b for b, _, _, _ in truth.sections]
    assert starts == expected, _diff("section boundaries", starts, expected, truth)
    measured = [(b, x.bass, x.kind) for b, x in zip(starts, s.sections)]
    wanted = [(b, bass, kind) for b, _, bass, kind in truth.sections]
    wrong = [f"  {_where(b, truth)}: measured bass={mb} kind={mk!r}, truth bass={tb} kind={tk!r}"
             for (b, mb, mk), (_, tb, tk) in zip(measured, wanted) if (mb, mk) != (tb, tk)]
    assert not wrong, f"{name}: section kinds differ\n" + "\n".join(wrong)
    lengths = [x.beats for x in s.sections][:-1]       # the last section runs into the 1 s tail
    assert lengths == [n for _, n, _, _ in truth.sections][:-1], (
        f"{name}: section lengths {lengths}, truth {[n for _, n, _, _ in truth.sections][:-1]}")


@pytest.mark.parametrize("name", _IDS)
def test_anchors(name: str) -> None:
    truth, s = _structure(name)
    anchors = sorted(set(ps.on_beats(s.anchors, truth)))
    returns = {b + n for b, n in truth.fills}         # the bass coming back after each fill
    expected = sorted(set(truth.anchors) | returns)   # every drop and every return (each after 6+ bars of bass)
    assert anchors == expected, _diff("anchors", anchors, expected, truth)


@pytest.mark.parametrize("name", _IDS)
def test_phrases(name: str) -> None:
    truth, s = _structure(name)
    lines = [p for p in ps.on_beats(s.phrases, truth) if p < truth.end_beat]
    assert lines == list(truth.phrases), _diff("phrase lines", lines, list(truth.phrases), truth)


@pytest.mark.parametrize("name", _IDS)
def test_fills(name: str) -> None:
    truth, s = _structure(name)
    fills = list(zip(ps.on_beats([f.start_s for f in s.fills], truth), (f.beats for f in s.fills)))
    starts = [b for b, _ in fills]
    assert starts == [b for b, _ in truth.fills], (
        _diff("fills", starts, [b for b, _ in truth.fills], truth))
    off = [f"  {_where(b, truth)}: fill of {n} beats, truth {t}"
           for (b, n), (_, t) in zip(fills, truth.fills) if abs(n - t) > 1]
    assert not off, f"{name}: fill lengths differ by more than a beat\n" + "\n".join(off)


def test_where_names_bars_and_parts() -> None:
    # The failure messages speak in bars, beats and parts, not seconds (plan section 6).
    truth = ps.truth_of(Case("where", "fullon", 145.0, 1, 1.2, (Part("intro", 64), Part("groove", 128, "F"))))
    assert truth.first_downbeat == 2
    assert _where(2, truth) == "bar 1 beat 1 (index 2), inside intro bars 1-16"
    assert _where(2 + 89, truth) == "bar 23 beat 2 (index 91), inside groove bars 17-48"
