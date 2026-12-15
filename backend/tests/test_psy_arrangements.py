"""Invariants of the synthetic psytrance arrangements: the grammar, the CI roster and the margin rule
(plan `.omc/plans/2026-12-15-synthetic-psytrance-structure.md`, sections 4 and 12). No audio here, and
no import of psy_synth: these checks hold the data alone."""
from __future__ import annotations

import ast
from pathlib import Path

import pytest

from tests import psy_arrangements as pa
from tests.psy_arrangements import CASES, KNOWN_GAPS, STYLES, Case, template

NAMES = {"intro", "groove", "breakdown", "break", "buildup", "stop", "drop", "outro"}
LOWS = {"F", "W", "K", "D", "-"}
TOPS = {"hats", "perc", "pad", "lead", "riser", "roll"}
DRAWS = 100
PHRASE = 32


def _draws() -> list[Case]:
    return [template(style, seed) for style in STYLES for seed in range(DRAWS)]


TEMPLATES = _draws()


def _starts(case: Case) -> list[int]:
    out, beat = [], 0
    for p in case.parts:
        out.append(beat)
        beat += p.beats
    return out


def _total(case: Case) -> int:
    return sum(p.beats for p in case.parts)


def _anchors(case: Case) -> list[int]:
    """Truth anchors from the parts alone: the first beat of every F/W part after a part that is
    neither, and of every `restart` part."""
    out, bass_before = [], False
    for start, p in zip(_starts(case), case.parts):
        bass = p.low in ("F", "W")
        if p.restart or (bass and not bass_before):
            out.append(start)
        bass_before = bass
    return out


def _margin(case: Case, *, extra: int = 0) -> list[str]:
    """What puts a case near a line the method draws (plan section 4, «The margin rule»); empty when
    clear. `extra`: the beats over whole phrases a stretch between anchors may hold (templates: 16)."""
    bad = []
    parts = case.parts
    for i, p in enumerate(parts):
        nxt = parts[i + 1] if i + 1 < len(parts) else None
        where = f"{case.name} part {i} ({p.name})"
        if p.beats % 4:
            bad.append(f"{where}: {p.beats} beats is not whole bars")
        if p.low == "K":
            bad.append(f"{where}: kick-only low end")
        if p.ramp is not None:
            bad.append(f"{where}: gain ramp {p.ramp}")
        if p.low == "W" and not 0.60 <= p.gain <= 0.70:
            bad.append(f"{where}: W gain {p.gain} outside 0.60-0.70")
        if p.name == "buildup" and p.low != "W":
            bad.append(f"{where}: build-up low end {p.low!r}, not W")
        if p.gaps != (0, 0):
            every, stop = p.gaps
            if stop not in (4, 8):
                bad.append(f"{where}: gap stop of {stop} beats")
            if every - stop < 24:
                bad.append(f"{where}: gap stop after {every - stop} beats of bass, under 6 bars")
            if every % PHRASE or p.beats % every:
                bad.append(f"{where}: gaps {p.gaps} do not tile {p.beats} beats in phrases")
        if p.name in ("break", "breakdown") and p.beats < 16:
            bad.append(f"{where}: {p.beats}-beat {p.name}")
        if p.dip and not (p.name == "buildup" and p.dip <= 2 and nxt is not None and nxt.restart):
            bad.append(f"{where}: dip of {p.dip} beats not at a build-up's end before its drop")
        if p.name == "buildup":
            ends = (nxt is not None and nxt.name == "stop") or p.dip > 0
            if not ends:
                bad.append(f"{where}: build-up with neither a stop nor a dip before its drop")
        if p.name == "stop":
            if not (i > 0 and parts[i - 1].name == "buildup" and nxt is not None and nxt.restart):
                bad.append(f"{where}: stop not between a build-up and its drop")
            if not 0 < p.beats <= 8:
                bad.append(f"{where}: {p.beats}-beat stop")
    anchors = _anchors(case)
    for a, b in zip(anchors, anchors[1:]):
        if (b - a) % PHRASE not in {0, extra}:
            bad.append(f"{case.name}: {b - a} beats between anchors {a} and {b}")
    return bad


# --- the CI roster ----------------------------------------------------------------------------

def test_ci_roster_is_the_plan_table():
    assert [c.name for c in CASES] == [
        "fullon_basic", "gap_1bar_every_8", "gap_2bar_every_8", "buildup_stop_drop",
        "buildup_dip_drop", "drone_and_notes", "progressive_offbeat", "darkforest_short"]
    assert [c.seed for c in CASES] == list(range(9001, 9009))
    assert {c.lead_in_s for c in CASES} == {0.0, 0.3, 1.2}


# name: (style, bpm, lead-in, pattern, total beats, anchors, gapped parts' (start, gaps))
LITERAL = {
    "fullon_basic": ("fullon", 145.0, 0.3, "KBBB", 448, [64, 256], []),
    "gap_1bar_every_8": ("fullon", 147.0, 0.0, "KBBB", 384, [64], [(64, (32, 4))]),
    "gap_2bar_every_8": ("fullon", 145.0, 1.2, "KBBB", 384, [64], [(64, (32, 8))]),
    "buildup_stop_drop": ("fullon", 145.0, 0.3, "KBBB", 480, [64, 256, 320], []),
    "buildup_dip_drop": ("fullon", 145.0, 0.3, "KBBB", 480, [64, 256, 320], []),
    "drone_and_notes": ("fullon", 145.0, 0.3, "KBBB", 448, [64, 256], []),
    "progressive_offbeat": ("progressive", 138.0, 0.3, "OFF", 512, [128, 320], []),
    "darkforest_short": ("darkforest", 158.0, 0.3, "KBBB", 448, [64, 224, 256], [(256, (32, 4))]),
}


@pytest.mark.parametrize("case", CASES, ids=lambda c: c.name)
def test_ci_case_literal(case: Case):
    style, bpm, lead_in, pattern, total, anchors, gapped = LITERAL[case.name]
    assert (case.style, case.bpm, case.lead_in_s, case.pattern) == (style, bpm, lead_in, pattern)
    assert _total(case) == total
    assert _anchors(case) == anchors
    assert [(s, p.gaps) for s, p in zip(_starts(case), case.parts) if p.gaps != (0, 0)] == gapped


def test_ci_buildup_endings():
    by = {c.name: c for c in CASES}
    stop = by["buildup_stop_drop"].parts
    assert [(p.name, p.beats, p.low, p.gain) for p in stop[3:5]] == [
        ("buildup", 60, "W", 0.6), ("stop", 4, "-", 1.0)]
    dip = by["buildup_dip_drop"].parts
    assert (dip[3].name, dip[3].beats, dip[3].dip, dip[4].restart) == ("buildup", 64, 2, True)
    dark = by["darkforest_short"].parts
    assert [(p.name, p.beats) for p in dark[2:5]] == [("break", 32), ("buildup", 28), ("stop", 4)]
    drone = by["drone_and_notes"].parts
    assert (drone[2].name, drone[2].low, drone[1].notes_every) == ("breakdown", "D", 4)


@pytest.mark.parametrize("case", CASES, ids=lambda c: c.name)
def test_ci_case_inside_the_margin(case: Case):
    assert case.edge == ""
    assert _margin(case) == []


# --- known gaps -------------------------------------------------------------------------------

def test_known_gaps_are_labelled_and_outside_the_margin():
    assert len(KNOWN_GAPS) == 7
    edges = [c.edge for c in KNOWN_GAPS]
    assert all(edges) and len(set(edges)) == len(edges)
    assert set(edges) == {
        "short_stop_groove", "repeated_long_pauses", "fade_in_buildup", "filter_opening",
        "buildup_full_kick", "buildup_gain_edge", "kick_only_edges"}
    for case in KNOWN_GAPS:   # a case near a line or on a known gap never sits in CI
        assert _margin(case), case.name


def test_names_and_seeds_unique():
    fixed = CASES + KNOWN_GAPS
    assert len({c.name for c in fixed}) == len(fixed)
    assert len({c.seed for c in fixed}) == len(fixed)
    names = {c.name for c in TEMPLATES}
    assert len(names) == len(TEMPLATES) and not names & {c.name for c in fixed}


# --- vocabulary, ranges -----------------------------------------------------------------------

@pytest.mark.parametrize("case", CASES + KNOWN_GAPS + tuple(TEMPLATES[::25]), ids=lambda c: c.name)
def test_vocabulary(case: Case):
    assert case.style in STYLES and case.pattern in pa.PATTERNS
    lo, hi = STYLES[case.style]
    assert lo <= case.bpm <= hi
    assert 0.0 <= case.lead_in_s <= 1.2
    assert case.parts
    for p in case.parts:
        assert p.name in NAMES and p.low in LOWS and p.top <= TOPS, p
        assert p.beats > 0 and 0 <= p.dip < p.beats and p.notes_every >= 0, p
        every, stop = p.gaps
        assert (every, stop) == (0, 0) or 0 < stop < every, p
        assert p.ramp is None or p.low == "W", p


def test_all_vocabulary_used():
    every = CASES + KNOWN_GAPS + tuple(TEMPLATES)
    assert {p.name for c in every for p in c.parts} == NAMES
    assert {p.low for c in every for p in c.parts} == LOWS
    assert set().union(*(p.top for c in every for p in c.parts)) == TOPS


# --- templates --------------------------------------------------------------------------------

@pytest.mark.parametrize("style", sorted(STYLES))
def test_templates_inside_the_margin(style: str):
    bad = [e for c in TEMPLATES if c.style == style for e in _margin(c, extra=16)]
    assert bad == []


def test_templates_unlabelled_in_range_and_sized():
    for c in TEMPLATES:
        lo, hi = STYLES[c.style]
        assert c.edge == "" and lo <= c.bpm <= hi and 0.0 <= c.lead_in_s <= 1.2, c.name
        beats = _total(c)
        assert beats >= 64 and c.lead_in_s + beats * 60.0 / c.bpm <= 20 * 60, c.name
        assert {"bpm", "gaps", "pattern", "second_drop", "drone", "buildup_end", "gain"} <= set(
            c.choices), c.name
        assert all(isinstance(v, str) for v in c.choices.values()), c.name
        assert c.choices["pattern"] == c.pattern


def test_templates_follow_each_style():
    for c in TEMPLATES:
        names = [p.name for p in c.parts]
        assert names[0] == "intro" and names[-1] == "outro" and "drop" in names, c.name
        assert names.count("drop") == (2 if c.choices["second_drop"] == "yes" else 1), c.name
        if c.style == "fullon":
            assert c.pattern == "KBBB"
        elif c.style == "progressive":
            assert c.pattern in ("OFF", "GALLOP") and c.parts[0].beats == 128
            assert c.choices["gaps"] in ("none", "1bar/16")
        else:
            assert c.pattern in ("KBBB", "GALLOP") and "break" in names
            assert c.choices["buildup_end"] == "stop4"


def test_templates_cover_their_choices():
    seen: dict[str, set[str]] = {}
    for c in TEMPLATES:
        for k, v in c.choices.items():
            seen.setdefault(k, set()).add(v)
    assert seen["gaps"] == {"none", "1bar/8", "1bar/16", "2bar/8"}
    assert seen["buildup_end"] == {"stop4", "stop8", "dip2"}
    assert seen["pattern"] == {"KBBB", "OFF", "GALLOP"}
    assert seen["second_drop"] == {"yes", "no"} and seen["drone"] == {"yes", "no"}
    assert seen["gain"] == {"0.60-0.65", "0.65-0.70"}
    assert seen["bpm"] == {"whole", "half", "decimal"}


def test_template_is_deterministic():
    for style in STYLES:
        for seed in (0, 7, 1_000_000):
            a, b = template(style, seed), template(style, seed)
            assert a == b and a.choices == b.choices
        assert len({template(style, s).parts for s in range(20)}) > 5


def test_template_refuses_an_unknown_style():
    with pytest.raises(ValueError):
        template("goa", 1)


def test_module_is_pure_data():
    tree = ast.parse(Path(pa.__file__).read_text(encoding="utf-8"))
    imported = {a.name.split(".")[0] for n in ast.walk(tree) if isinstance(n, ast.Import)
                for a in n.names}
    imported |= {n.module.split(".")[0] for n in ast.walk(tree)
                 if isinstance(n, ast.ImportFrom) and n.module}
    assert imported <= {"__future__", "dataclasses", "random"}
