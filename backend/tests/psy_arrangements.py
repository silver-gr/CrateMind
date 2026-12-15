"""Arrangements for the synthetic psytrance structure checks: pure data, no numpy. See psy_synth.py for the
generator and its attribution (adapted in part from Interlude's tools/beat-eval, GPL-3.0-or-later)."""
from __future__ import annotations

import random
from dataclasses import dataclass, field

STYLES = {"fullon": (143.0, 148.0), "progressive": (134.0, 140.0), "darkforest": (148.0, 160.0)}
PATTERNS = {"KBBB": (1, 2, 3), "OFF": (2,), "GALLOP": (2, 3)}   # bass sixteenths after the kick


@dataclass(frozen=True)
class Part:
    name: str                          # intro | groove | breakdown | break | buildup | stop | drop | outro
    beats: int                         # length in beats
    low: str = "-"                     # F kick+bass · W both at `gain` · K kick only · D sub drone · - none
    gain: float = 1.0                  # W: kick and bass gain
    ramp: tuple[float, float] | None = None   # W: gain from → to across the part (a fade-in, a filter opening)
    gaps: tuple[int, int] = (0, 0)     # (every beats, stop beats): kick and bass stop for the last `stop` of every `every`
    dip: int = 0                       # beats of no low end at the very end of the part
    restart: bool = False              # the 8-bar count restarts on this part's first beat (a drop)
    top: frozenset[str] = frozenset()  # hats, perc, pad, lead, riser, roll
    notes_every: int = 4               # bars per bass root (0: one root)


@dataclass(frozen=True)
class Case:
    name: str
    style: str
    bpm: float
    seed: int
    lead_in_s: float
    parts: tuple[Part, ...]
    pattern: str = "KBBB"
    edge: str = ""                     # the one KNOWN_GAPS label; CI cases and template tracks have none
    choices: dict[str, str] = field(default_factory=dict, compare=False)


# Top layers per part kind. They sit above 250 Hz, which the structure does not read, so they are
# texture for the grid and the ear, never structure.
_TOP = {
    "intro": frozenset({"perc", "pad"}),
    "groove": frozenset({"hats", "perc"}),
    "breakdown": frozenset({"pad", "lead"}),
    "break": frozenset({"pad"}),
    "buildup": frozenset({"hats", "riser", "roll"}),
    "stop": frozenset({"riser"}),
    "drop": frozenset({"hats", "perc", "lead"}),
    "outro": frozenset({"hats", "perc"}),
}

# Gap styles inside a bass part, as (every beats, stop beats): style, not structure.
_GAPS = {"none": (0, 0), "1bar/8": (32, 4), "1bar/16": (64, 4), "2bar/8": (32, 8)}


def _part(name: str, bars: int, low: str = "-", **kw) -> Part:
    return Part(name, bars * 4, low, top=_TOP[name], **kw)


def _stop(beats: int) -> Part:
    return Part("stop", beats, "-", top=_TOP["stop"])


def _drop(bars: int, gaps: tuple[int, int] = (0, 0)) -> Part:
    return _part("drop", bars, "F", gaps=gaps, restart=True)


# The CI cases of the plan's section 4 table (`.omc/plans/2026-12-15-synthetic-psytrance-structure.md`).
CASES: tuple[Case, ...] = (
    Case("fullon_basic", "fullon", 145.0, 9001, 0.3, (
        _part("intro", 16), _part("groove", 32, "F"), _part("breakdown", 16), _drop(32),
        _part("outro", 16))),
    Case("gap_1bar_every_8", "fullon", 147.0, 9002, 0.0, (
        _part("intro", 16), _part("groove", 64, "F", gaps=(32, 4)), _part("outro", 16))),
    Case("gap_2bar_every_8", "fullon", 145.0, 9003, 1.2, (
        _part("intro", 16), _part("groove", 64, "F", gaps=(32, 8)), _part("outro", 16))),
    Case("buildup_stop_drop", "fullon", 145.0, 9004, 0.3, (
        _part("intro", 16), _part("groove", 32, "F"), _part("breakdown", 16),
        _part("buildup", 15, "W", gain=0.6), _stop(4), _drop(32), _part("outro", 8))),
    Case("buildup_dip_drop", "fullon", 145.0, 9005, 0.3, (
        _part("intro", 16), _part("groove", 32, "F"), _part("breakdown", 16),
        _part("buildup", 16, "W", gain=0.6, dip=2), _drop(32), _part("outro", 8))),
    Case("drone_and_notes", "fullon", 145.0, 9006, 0.3, (
        _part("intro", 16), _part("groove", 32, "F", notes_every=4), _part("breakdown", 16, "D"),
        _drop(32), _part("outro", 16))),
    Case("progressive_offbeat", "progressive", 138.0, 9007, 0.3, (
        _part("intro", 32), _part("groove", 32, "F"), _part("breakdown", 16), _drop(32),
        _part("outro", 16)), pattern="OFF"),
    Case("darkforest_short", "darkforest", 158.0, 9008, 0.3, (
        _part("intro", 16), _part("groove", 32, "F"), _part("break", 8),
        _part("buildup", 7, "W", gain=0.6), _stop(4), _drop(32, gaps=(32, 4)), _part("outro", 16))),
)


def _known(name: str, seed: int, parts: tuple[Part, ...]) -> Case:
    return Case(name, "fullon", 145.0, seed, 0.3, parts, edge=name)


def _with_buildup(buildup: Part) -> tuple[Part, ...]:
    """buildup_stop_drop with its build-up replaced: the one factor of a build-up known gap."""
    return (_part("intro", 16), _part("groove", 32, "F"), _part("breakdown", 16), buildup, _stop(4),
            _drop(32), _part("outro", 8))


# Known gaps and threshold edges (harness only, `--cases`): one factor each, labelled by `edge`.
KNOWN_GAPS: tuple[Case, ...] = (
    # 2 bars on, 1 bar off after the intro: the count restarts at the first return (beat 76, not 64).
    _known("short_stop_groove", 9101, (
        _part("intro", 16), _part("groove", 32, "F", gaps=(12, 4)), _part("breakdown", 16),
        _drop(32), _part("outro", 16))),
    # 3-bar stops every 8 bars: style to the owner (fills in the truth), sections to the method.
    _known("repeated_long_pauses", 9102, (
        _part("intro", 16), _part("groove", 64, "F", gaps=(32, 12)), _part("outro", 16))),
    # A build-up that fades in: its section starts late.
    _known("fade_in_buildup", 9103, _with_buildup(_part("buildup", 15, "W", ramp=(0.2, 0.7)))),
    # A groove opening from 0.3 to 1.0 over 8 bars: step 5 sets no anchor on a fade-in.
    _known("filter_opening", 9104, (
        _part("intro", 16), _part("groove", 8, "W", ramp=(0.3, 1.0)), _part("groove", 24, "F"),
        _part("breakdown", 16), _drop(32), _part("outro", 16))),
    # Kick and bass at full level, the build-up marked only by its riser and roll.
    _known("buildup_full_kick", 9105, _with_buildup(_part("buildup", 15, "F"))),
    # A build-up at 0.45: the loud/quiet threshold edge (it read as a break on the probe).
    _known("buildup_gain_edge", 9106, _with_buildup(_part("buildup", 15, "W", gain=0.45))),
    # A kick-only intro and outro: unscored until the owner decides (plan section 13, question 1).
    _known("kick_only_edges", 9107, (
        _part("intro", 16, "K"), _part("groove", 32, "F"), _part("breakdown", 16), _drop(32),
        _part("outro", 16, "K"))),
)


def _bpm(rng: random.Random, lo: float, hi: float) -> tuple[float, str]:
    """60% whole numbers, 30% halves, the rest two decimals, as Interlude draws tempos."""
    r = rng.random()
    if r < 0.6:
        return float(rng.randint(int(lo), int(hi))), "whole"
    if r < 0.9:
        return lo + 0.5 * rng.randint(0, int(2 * (hi - lo))), "half"
    return round(rng.uniform(lo, hi), 2), "decimal"


def _pick(rng: random.Random, weights: dict[str, float]) -> str:
    return rng.choices(list(weights), weights=list(weights.values()))[0]


def _buildup(rng: random.Random, bars: int, choices: dict[str, str], suffix: str,
             ends: tuple[str, ...] = ("stop4", "stop8", "dip2")) -> list[Part]:
    """A build-up of `bars` at gain U(0.60, 0.70); its stated length includes its stop or dip."""
    gain = round(rng.uniform(0.60, 0.70), 3)
    end = rng.choice(ends)
    choices["buildup" + suffix] = str(bars)
    choices["buildup_end" + suffix] = end
    choices["gain" + suffix] = "0.60-0.65" if gain < 0.65 else "0.65-0.70"
    if end == "dip2":
        return [_part("buildup", bars, "W", gain=gain, dip=2)]
    stop = int(end.removeprefix("stop"))
    return [Part("buildup", bars * 4 - stop, "W", gain=gain, top=_TOP["buildup"]), _stop(stop)]


def _fullon(rng: random.Random, choices: dict[str, str]) -> tuple[list[Part], str]:
    gap = _pick(rng, {"none": 40, "1bar/8": 30, "1bar/16": 15, "2bar/8": 15})
    choices["gaps"] = gap
    parts = [_part("intro", rng.choice((16, 32))),
             _part("groove", rng.choice((32, 48, 64)), "F", gaps=_GAPS[gap])]
    second = rng.random() < 0.4
    choices["second_drop"] = "yes" if second else "no"
    for suffix in ("", "_2") if second else ("",):
        drone = rng.random() < 0.25
        choices["drone" + suffix] = "yes" if drone else "no"
        parts.append(_part("breakdown", rng.choice((16, 32)), "D" if drone else "-"))
        parts += _buildup(rng, rng.choice((8, 16)), choices, suffix)
        parts.append(_drop(rng.choice((32, 64)), _GAPS[gap]))
    parts.append(_part("outro", rng.choice((16, 32))))
    return parts, "KBBB"


def _progressive(rng: random.Random, choices: dict[str, str]) -> tuple[list[Part], str]:
    gap = _pick(rng, {"none": 80, "1bar/16": 20})
    pattern = rng.choice(("OFF", "GALLOP"))
    choices.update(gaps=gap, second_drop="no", drone="no")
    parts = [_part("intro", 32), _part("groove", 64, "F", gaps=_GAPS[gap]),
             _part("breakdown", rng.choice((16, 32)))]
    parts += _buildup(rng, rng.choice((8, 16)), choices, "")
    parts += [_drop(64, _GAPS[gap]), _part("outro", 32)]
    return parts, pattern


def _darkforest(rng: random.Random, choices: dict[str, str]) -> tuple[list[Part], str]:
    gap = _pick(rng, {"none": 30, "1bar/8": 50, "2bar/8": 20})
    pattern = rng.choice(("KBBB", "GALLOP"))
    brk = rng.choice((4, 8))
    choices.update(gaps=gap, second_drop="no", drone="no")
    choices["break"] = str(brk)
    parts = [_part("intro", 16), _part("groove", rng.choice((32, 48)), "F", gaps=_GAPS[gap]),
             _part("break", brk)]
    parts += _buildup(rng, 8, choices, "", ends=("stop4",))     # 7 bars plus a 4-beat stop
    parts += [_drop(rng.choice((32, 64)), _GAPS[gap]), _part("outro", 16)]
    return parts, pattern


_GRAMMARS = {"fullon": _fullon, "progressive": _progressive, "darkforest": _darkforest}


def template(style: str, seed: int) -> Case:
    """One seeded track of a style's grammar: unlabelled and inside the margin rule (plan section 4).
    Every random choice is recorded in `choices`, so the harness can slice by it."""
    if style not in _GRAMMARS:
        raise ValueError(f"unknown style {style!r}; expected one of {sorted(_GRAMMARS)}")
    rng = random.Random(f"psy-{style}-{seed}")
    lo, hi = STYLES[style]
    bpm, bpm_kind = _bpm(rng, lo, hi)
    lead_in = round(rng.uniform(0.0, 1.2), 2)
    choices = {"bpm": bpm_kind}
    parts, pattern = _GRAMMARS[style](rng, choices)
    choices["pattern"] = pattern
    return Case(f"{style}_{seed}", style, bpm, seed, lead_in, tuple(parts), pattern=pattern,
                choices=choices)
