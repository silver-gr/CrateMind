"""Sustained changes inside a section, independent of bass entrances and phrase counting."""
from __future__ import annotations

from dataclasses import dataclass, replace
from typing import TYPE_CHECKING

import numpy as np

if TYPE_CHECKING:
    from .track_structure import Section

_BARS = 4                        # full bars on each side of a change
_LEVEL = 0.5                     # natural log of power, about 2.2 dB
_PATTERN = 0.45                  # distance between two unit-length bar profiles
_FLOOR = 0.0005                  # relative to a loud bar, suppress near-silent bands


@dataclass(frozen=True)
class Change:
    start_s: float
    offset_beats: int            # from the start of the containing section
    kind: str                    # high_up, high_down, mid_up, mid_down or pattern
    role: str = ""               # a display label only


def beat_power(bands: np.ndarray, edges: np.ndarray) -> np.ndarray:
    """Power in each sixteenth, from the grid detector's existing log-energy frames. No second FFT."""
    width = np.diff(edges)
    cuts = edges[:-1, None] + width[:, None] * np.arange(5) // 4
    power = []
    for group in (bands[:3], bands[3:6], bands[6:]):
        sums = np.concatenate([[0.0], np.cumsum(np.expm1(group).sum(axis=0), dtype=float)])
        power.append(np.diff(sums[cuts]) / np.maximum(1, np.diff(cuts)))
    return np.stack(power, axis=1)  # beat x (low, mids, highs) x sixteenth


def _steps(features: np.ndarray, minimum: float) -> tuple[np.ndarray, np.ndarray]:
    """Compare four bars on either side of every bar line. Each row is a level or a rhythm vector.
    Project bars onto the direction of change. Both sides must be stable along that direction,
    including their outer bars, and the step must happen right here (reject a gradual sweep)."""
    windows = np.lib.stride_tricks.sliding_window_view(features, 2 * _BARS, axis=0)
    left, right = windows[..., :_BARS], windows[..., _BARS:]
    delta = right.mean(axis=-1) - left.mean(axis=-1)
    distance = np.linalg.norm(delta, axis=-1)
    direction = delta / np.maximum(distance[..., None], 1e-12)
    projection = (windows * direction[..., None]).sum(axis=-2)
    before, after = projection[..., :_BARS], projection[..., _BARS:]
    gap = after.min(axis=-1) - before.max(axis=-1)
    sharp = after[..., 0] - before[..., -1] >= 0.55 * distance
    score = np.where(sharp & (gap >= 0.25 * distance) & (distance >= minimum), gap / minimum, 0)
    return score, delta


def _candidates(bars: np.ndarray, floor: float) -> tuple[np.ndarray, np.ndarray]:
    """Bar-aligned candidates. Compare both raw and relative levels so turning up the entire mix
    or changing just the bass doesn't count. A change of pattern can keep the same bar energy."""
    total = bars.mean(axis=-1).sum(axis=1)
    upper = bars[:, 1:]
    levels = np.log(upper.mean(axis=-1) + floor)
    raw, delta = _steps(levels[..., None], _LEVEL)
    # Apply the same relative floor to every bar for this comparison and the rhythm profile:
    # boosting quiet bars must not turn a previously buried rhythm into an apparent new one.
    relative_power = upper / np.maximum(total[:, None, None], floor)
    relative, shift = _steps(np.log(relative_power.mean(axis=-1) + _FLOOR)[..., None], _LEVEL)
    level = np.where(delta[..., 0] * shift[..., 0] > 0, np.minimum(raw, relative), 0)

    # Square-root power keeps quiet hits visible. Normalising each band removes its overall gain.
    profile = np.sqrt(relative_power + _FLOOR)
    profile /= np.linalg.norm(profile, axis=-1, keepdims=True)
    pattern, _ = _steps(profile, _PATTERN)
    strength = np.maximum(level.max(axis=1), pattern.max(axis=1))
    level_wins = level.max(axis=1) > 0
    high = level[:, 1] > level[:, 0]
    kinds = np.where(high, np.where(delta[:, 1, 0] > 0, "high_up", "high_down"),
                     np.where(delta[:, 0, 0] > 0, "mid_up", "mid_down"))
    return strength, np.where(level_wins, kinds, "pattern")


def _rise(level: np.ndarray) -> int | None:
    """Start of a sustained treble build before the kick returns, in bars from the end of the break.
    Require increasing treble relative to the mids too: a simple volume fade is no build-up."""
    for length in (16, 8, 4):
        if len(level) < length + _BARS:
            continue
        mid, high = level[-length:].T
        if high[-1] - high[0] < 1.2 or (high - mid)[-1] - (high - mid)[0] < 0.8:
            continue
        if np.corrcoef(np.arange(length), high)[0, 1] > 0.94:
            return length
    return None


def arrange(sections: tuple[Section, ...], times: np.ndarray, power: np.ndarray, downbeat: int) -> tuple[Section, ...]:
    """Add display roles and internal changes to existing sections, retaining every mix boundary."""
    start = downbeat % 4
    count = (len(power) - start) // 4
    bars = power[start:start + 4 * count].reshape(count, 4, 3, -1).transpose(0, 2, 1, 3).reshape(count, 3, -1)
    total = bars.mean(axis=-1).sum(axis=1)
    floor = max(float(np.percentile(total, 90)) * _FLOOR, 1e-12)
    levels = np.log(bars[:, 1:].mean(axis=-1) + floor)
    strength, kinds = _candidates(bars, floor)
    result = []
    a = 0
    heard_bass = False
    for section in sections:
        b = a + section.beats
        # Only complete bars inside this section can supply evidence. A nearby bass boundary
        # cannot win a peak search and suppress a genuine change four bars later.
        first, end = (a - start + 3) // 4, (b - start) // 4
        role = ""
        if section.bass:
            role = section.kind or ("drop" if heard_bass else "groove")
        inside_break = not section.bass and heard_bass and b < len(times)
        local = levels[first:max(first, end)]
        if inside_break and len(local) >= 8 and first >= _BARS and end + _BARS <= count:
            # The kick is gone. Call a longer break a breakdown only if the upper mix recedes too.
            sides = np.minimum(levels[first-_BARS:first].mean(0), levels[end:end+_BARS].mean(0))
            if np.mean(sides - np.median(local, axis=0)) > 0.7:
                role = "breakdown"

        chosen = {}
        rise = _rise(local) if inside_break else None
        if rise:
            chosen[end - rise] = ("high_up", "buildup")
        candidates = strength[first:max(first, end - 2 * _BARS + 1)]
        for i in np.argsort(-candidates, kind="stable"):
            if not candidates[i]:
                break
            bar = int(first + _BARS + i)
            if (rise and bar >= end - rise) or any(abs(bar - k) < _BARS for k in chosen):
                continue
            kind = str(kinds[bar - _BARS])
            chosen[bar] = (kind, "groove" if section.bass and not section.kind else "")

        # A stripped-back passage over the same kick: both mids and highs withdraw, then both
        # return. A single hat or lead changing is detail, never sufficient to announce a drop.
        ordered = sorted(chosen)
        if section.bass and not section.kind:
            for x, y in zip(ordered, ordered[1:]):
                if not chosen[x][0].endswith("_down") or not chosen[y][0].endswith("_up"):
                    continue
                sides = np.minimum(levels[x-_BARS:x].mean(0), levels[y:y+_BARS].mean(0))
                if np.all(sides - np.median(levels[x:y], axis=0) > 0.7):
                    chosen[x] = (chosen[x][0], "breakdown")
                    chosen[y] = (chosen[y][0], "drop")
        changes = tuple(Change(round(float(times[start + 4*k]), 3), start + 4*k - a, *chosen[k]) for k in ordered)
        result.append(replace(section, role=role, changes=changes))
        heard_bass |= section.bass
        a = b
    return tuple(result)
