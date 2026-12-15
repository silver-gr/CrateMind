"""Recognize additional drops only at bass entrances already measured by track_structure.

The classifier never splits a section or interprets a fill as a new entrance.
All positions here are indices on the folded beat grid, before rounding to seconds.
"""

from __future__ import annotations

from dataclasses import replace
from typing import TYPE_CHECKING

import numpy as np
from numpy.lib.stride_tricks import sliding_window_view

from .beatgrid_detect import BAR_LINE_SURE, MIN_CONFIDENCE
from .drop_weights import CUTOFF, INTERCEPT, WEIGHTS
from .track_structure import Entrance

if TYPE_CHECKING:
    from .track_structure import Section, Structure

FEATURE_SET = 1
FEATURES = tuple(WEIGHTS)
_MEAN, _SCALE, _COEF = np.asarray(list(WEIGHTS.values())).T


def _unnamed_mains(sections: tuple[Section, ...]) -> list[int]:
    """Complement of the original 8-bar realDrops rule on main sections (shared fixture)."""
    candidates = []
    seen = built = False
    gap = 0
    for i, section in enumerate(sections):
        if section.kind == "buildup":
            built = True
            gap = 0
        elif section.bass:
            if not built and (not seen or gap < 32):
                candidates.append(i)
            seen = True
            built = False
            gap = 0
        else:
            gap += section.beats
            built |= section.role == "buildup" or any(c.role == "buildup" for c in section.changes)
    return candidates


def _candidates(sections, bounds, times, downbeat, fills) -> np.ndarray:
    """Allow a beat either side of the bar line and require four uninterrupted bars."""
    filled = np.zeros(len(times), dtype=bool)
    for start, end in fills:
        filled[start:end] = True
    candidates = []
    for i in _unnamed_mains(sections):
        beat = bounds[i]
        if (
            beat >= 8
            and times[beat] >= 0
            and (beat - downbeat) % 4 != 2
            and sections[i].beats >= 16
            and not filled[beat : beat + 16].any()
        ):
            candidates.append(i)
    return np.asarray(candidates, dtype=int)


_NAMES = ("spectrum", "mid_balance", "mid_rhythm", "high_rhythm")
_SCORES = ("step", "persist4", "persist8")


def _sqrt_share(power):
    total = power.sum(axis=-1, keepdims=True)
    share = np.divide(power, total, out=np.zeros_like(power), where=total > 0)
    return np.sqrt(share)


def _bar_balance(log_power):
    # expm1(log_power) / exp(max(log_power)), without overflowing for large input.
    shifted = log_power - log_power.max(axis=1, keepdims=True)
    shape = _sqrt_share(np.exp(shifted) * -np.expm1(-log_power))
    return (shape[:-3] + shape[1:-2] + shape[2:-1] + shape[3:]) / 4


def _bar_rhythm(power):
    peak = power.max(axis=1, keepdims=True)
    scaled = np.divide(power, peak, out=np.zeros_like(power), where=peak > 0)
    shape = _sqrt_share(scaled)
    bars = sliding_window_view(shape, 4, axis=0)
    # Retain all four beat phases. The scaling gives a complete bar unit norm.
    return bars.reshape(len(bars), 16) / 2


def _contrast(bars, starts, available):
    context = bars[starts]
    local = context[:, 8:10].mean(axis=1) - context[:, 6:8].mean(axis=1)
    distance = np.linalg.norm(local, axis=1)
    direction = np.divide(
        local, distance[:, None], out=np.zeros_like(local), where=distance[:, None] > 0
    )
    # Comparing two-bar means spans twice the distance of each one-bar slope.
    # The sum of both slope lengths estimates the drift across a uniform sweep.
    pre_drift = np.linalg.norm(context[:, 7] - context[:, 6], axis=1)
    post_drift = np.linalg.norm(context[:, 9] - context[:, 8], axis=1)
    step = np.maximum(0.0, distance - pre_drift - post_drift)

    near = context[:, 10:12].mean(axis=1) - context[:, 4:6].mean(axis=1)
    far = context[:, 12:16].mean(axis=1) - context[:, :4].mean(axis=1)
    persist4 = np.clip(np.sum(near * direction, axis=1), 0.0, step)
    persist8 = np.clip(np.sum(far * direction, axis=1), 0.0, persist4)
    return (
        np.where(available >= 2, step, 0.0),
        np.where(available >= 4, persist4, 0.0),
        np.where(available >= 8, persist8, 0.0),
    )


def _texture(per_beat, power, beats) -> dict[str, np.ndarray]:
    """Changes in relative spectrum and rhythm sustained for two, four or eight bars."""
    count = per_beat.shape[1]
    available = np.minimum(beats, count - beats) // 4
    # Edge indexes are clipped for lookup only. Each score is masked at its
    # required context length, so clipped bars can never support a detection.
    starts = np.clip(beats[:, None] + 4 * np.arange(-8, 8), 0, count - 4)
    signatures = (
        _bar_balance(per_beat[2:].T),
        _bar_balance(per_beat[3:7].T),
        _bar_rhythm(power[:, 1]),
        _bar_rhythm(power[:, 2]),
    )
    return {
        f"texture_{name}_{score}": values
        for name, bars in zip(_NAMES, signatures, strict=True)
        for score, values in zip(_SCORES, _contrast(bars, starts, available), strict=True)
    }


def _measure(
    per_beat, swing, power, beats, pauses, mains, anchors, phrases
) -> dict[str, np.ndarray]:
    """One column per feature, one row per eligible entrance."""
    n = per_beat.shape[1]
    bands = np.maximum(power, 0.0)
    mean_power = bands.mean(axis=2)
    total = mean_power.sum(axis=1)
    floor = max(np.percentile(total, 90) * 0.0005, 1e-10)
    norm = max(np.percentile(swing[0], 75), 1e-8)
    pulse = np.maximum(swing[0], 0) / norm
    log_power = np.log(mean_power + floor)
    low_share = mean_power[:, 0] / np.maximum(total, floor)
    # Beat-synchronous low-end attack, direction of change and apparent thinning.
    attack = bands[:, 0, :] / (bands[:, 0, :].sum(axis=1, keepdims=True) + floor)
    x = _texture(per_beat, bands, beats)

    def take(v, start, stop):
        return v[np.clip(beats[:, None] + np.arange(start, stop), 0, n - 1)]

    def mid(v, start, stop):
        return np.median(take(v, start, stop), axis=1)

    level = np.log(total + floor)
    for name, v in {
        "pulse": np.log(pulse + 0.03),
        "low": log_power[:, 0],
        "mid": log_power[:, 1],
        "high": log_power[:, 2],
        "share": low_share,
        "level": level,
    }.items():
        left = mid(v, -16, 0)
        early = mid(v, 0, 8)
        late = mid(v, 8, 16)
        x[name + "_step"] = (early + late) / 2 - left
        x[name + "_abrupt"] = mid(v, 0, 4) - mid(v, -4, 0)
        x[name + "_spread"] = abs(early - late)
        x[name + "_approach"] = mid(v, -8, 0) - mid(v, -32, -8)
    x["pulse_landing"] = mid(pulse, 0, 16)
    x["pulse_before"] = mid(pulse, -16, 0)
    x["pulse_min"] = take(pulse, -4, 0).min(axis=1)
    x["low_dropout"] = take(pulse < 0.30, -16, 0).mean(axis=1)
    x["pulse_hold"] = take(pulse > 0.45, 0, 16).mean(axis=1)
    x["pulse_tail"] = take(pulse > 0.45, 16, 32).mean(axis=1)
    x["attack_change"] = np.linalg.norm(mid(attack, 0, 16) - mid(attack, -16, 0), axis=1)
    x["kick_front"] = mid(attack, 0, 16)[:, 0]
    x["rhythm_reset"] = np.linalg.norm(mid(attack, -32, -16) - mid(attack, 0, 16), axis=1)
    # Localized peaks, instead of treating every bar of a sweep as an onset.
    x["volume_peak"] = np.maximum(0, mid(level, 0, 8) - mid(level, -8, 0)) - np.abs(
        mid(level, 8, 16) - mid(level, 0, 8)
    )

    # Skip a snapped anchor within one beat of the entrance itself. The sentinel
    # for no prior event is a whole number of phrases beyond the lag cap.
    for name, events in (("anchor", anchors), ("main", mains)):
        prev = np.searchsorted(events, beats - 1) - 1
        lag = np.where(prev >= 0, beats - events[np.maximum(0, prev)], 256)
        x["since_" + name] = np.minimum(lag, 128) / 128.0
        x["on16_" + name] = np.abs((lag + 32) % 64 - 32) <= 1
    x["near_phrase"] = (abs(beats[:, None] - phrases) <= 1).any(axis=1)
    x["near_anchor"] = (abs(beats[:, None] - anchors) <= 1).any(axis=1)
    x["pauseBeats"] = np.minimum(pauses, 128)
    x["opening"] = beats == mains[0]

    # Compare against the bass before the stop as well as against the stop itself.
    prev = beats - pauses
    before = np.clip(prev[:, None] + np.arange(-16, 0), 0, n - 1)
    for name, v in (("pulse", pulse), ("high", log_power[:, 2]), ("level", level)):
        x["preStop_" + name] = np.where(prev >= 8, mid(v, 0, 16) - np.median(v[before], axis=1), 0)
    return x


def standardized(x: np.ndarray) -> np.ndarray:
    return np.clip((x - _MEAN) / _SCALE, -4, 4)


def probability(z: np.ndarray, intercept: float, coef: np.ndarray) -> np.ndarray:
    return 1 / (1 + np.exp(-(intercept + z @ coef)))


def _scores(features: dict[str, np.ndarray]) -> np.ndarray:
    values = np.column_stack([features[name] for name in FEATURES])
    return probability(standardized(values), INTERCEPT, _COEF)


def _peaks(beats: np.ndarray, scores: np.ndarray) -> list[int]:
    """Keep the strongest entrance within four bars, earliest on ties."""
    chosen = []
    for j in np.argsort(-scores, kind="stable"):
        if scores[j] >= CUTOFF and all(abs(beats[j] - beats[k]) > 16 for k in chosen):
            chosen.append(j)
    return chosen


def mark_entrances(
    structure: Structure,
    per_beat: np.ndarray,
    times: np.ndarray,
    downbeat: int,
    swing: np.ndarray,
    power: np.ndarray,
    grid_confidence: float,
    downbeat_confidence: float,
    *,
    bounds: np.ndarray,
    anchors: list[int],
    phrases: list[int],
    fills: list[tuple[int, int]],
) -> Structure:
    """Add evidence to existing main sections only, preserving all timing and display roles."""
    if not (
        0.8 <= structure.quality <= 1
        and MIN_CONFIDENCE <= grid_confidence <= 1
        and BAR_LINE_SURE <= downbeat_confidence <= 1
    ):
        return structure
    n = len(times)
    if not anchors or per_beat.shape != (8, n) or swing.shape != (2, n) or power.shape != (n, 3, 4):
        return structure

    sections = structure.sections
    indices = _candidates(sections, bounds, times, downbeat, fills)
    if not indices.size or not all(np.isfinite(v).all() for v in (per_beat, swing, power, times)):
        return structure
    beats = bounds[indices]
    mains = np.array([bounds[i] for i, s in enumerate(sections) if s.bass and s.kind != "buildup"])
    pauses = beats - bounds[indices - 1]  # The eight-beat lead guard excludes section zero.
    features = _measure(
        per_beat, swing, power, beats, pauses, mains, np.asarray(anchors), np.asarray(phrases)
    )
    entrances = tuple(
        Entrance(int(i), int(beat), tuple(float(features[name][row]) for name in FEATURES))
        for row, (i, beat) in enumerate(zip(indices, beats, strict=True))
    )
    structure = replace(structure, entrances=entrances)
    selected = _peaks(beats, _scores(features))
    if not selected:
        return structure
    marked = list(sections)
    for i in indices[selected]:
        marked[i] = replace(sections[i], entrance_drop=True)
    return replace(structure, sections=tuple(marked))
