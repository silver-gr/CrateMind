"""In-memory psytrance audio and arrangement truth for structure tests.

The sixteenth-note sequencer, kick, sample placement, FFT filter, saw and
master bus adapt Interlude's tools/beat-eval/synth.py:
https://github.com/zain-merchant/interlude/blob/c9473227d1b72f7ab5983869e47ec71598eaaf67/tools/beat-eval/synth.py
Copyright the Interlude authors, GPL-3.0-or-later, used under GPL-3.0 as part of CrateMind.
Adapted for fixed tempo, NumPy-only psytrance sounds, kick/bass articulation,
and CrateMind's section and phrase truth.
"""
from __future__ import annotations

import math
from collections.abc import Iterable
from dataclasses import dataclass, replace
from itertools import groupby

import numpy as np

from app.services import beatgrid_detect as bd
from app.services import track_structure as ts
from tests.psy_arrangements import PATTERNS, Case, Part

SR = bd.SAMPLE_RATE
GENERATOR_VERSION = 1
_BASS = frozenset({"F", "W"})
_PHRASE = 32
_LATE_LINE = 8
_ROOTS = (43.65, 48.99, 41.20, 55.0)


class OffBeat(ValueError):
    """A measured time lies outside the tolerance of the true beat map."""


@dataclass(frozen=True)
class Truth:
    case: str
    style: str
    seed: int
    bpm: float
    lead_in_s: float
    pattern: str
    seconds: float
    beats_s: np.ndarray
    first_downbeat: int
    end_beat: int
    low_end: str
    parts: tuple[tuple[str, int, int], ...]
    sections: tuple[tuple[int, int, bool, str], ...]
    anchors: tuple[int, ...]
    phrases: tuple[int, ...]
    fills: tuple[tuple[int, int], ...]
    ambiguous: tuple[tuple[int, int], ...]
    edge: str
    choices: dict[str, str]

    def to_json(self) -> dict:
        if self.edge:
            split = "known_gap"
        elif self.seed >= 2_000_000:
            split = "holdout"
        elif self.seed >= 1_000_000:
            split = "dev"
        else:
            split = "ci"
        return {
            "format": "cratemind-psy-synth",
            "format_version": 1,
            "generator_version": GENERATOR_VERSION,
            "case": self.case,
            "style": self.style,
            "seed": self.seed,
            "set": split,
            "sample_rate": SR,
            "seconds": self.seconds,
            "bpm": self.bpm,
            "lead_in_s": self.lead_in_s,
            "pattern": self.pattern,
            "beats_s": self.beats_s.tolist(),
            "first_downbeat": self.first_downbeat,
            "end_beat": self.end_beat,
            "low_end": self.low_end,
            "parts": [list(part) for part in self.parts],
            "sections": [list(section) for section in self.sections],
            "anchors": list(self.anchors),
            "phrases": list(self.phrases),
            "fills": [list(fill) for fill in self.fills],
            "ambiguous": [list(span) for span in self.ambiguous],
            "edge": self.edge,
            "choices": dict(self.choices),
        }


@dataclass(frozen=True)
class Measured:
    grid: bd.GridResult | None
    structure: ts.Structure | None


def _phrases(anchors: list[int], first: int, end: int) -> tuple[int, ...]:
    if not anchors:
        return tuple(range(first, end, _PHRASE))
    lines = list(range(anchors[0] - _PHRASE, first - 1, -_PHRASE))[::-1]
    for anchor, next_anchor in zip(anchors, anchors[1:] + [end + _LATE_LINE]):
        lines.append(anchor)
        limit = min(end, next_anchor - _LATE_LINE + 1)
        lines.extend(range(anchor + _PHRASE, limit, _PHRASE))
    return tuple(lines)


def truth_of(case: Case) -> Truth:
    """Build the authored beat map and events directly from the arrangement."""
    period = 60.0 / case.bpm
    first = math.floor(case.lead_in_s / period)
    position = first
    parts = []
    for part in case.parts:
        parts.append((part.name, position, part.beats))
        position += part.beats
    end = position
    seconds = round((case.lead_in_s + (end - first) * period + 1) * SR) / SR
    beat_count = first + math.ceil((seconds - case.lead_in_s) / period)
    beats = case.lead_in_s + np.arange(-first, beat_count - first) * period

    low = ["-"] * beat_count
    labels = [(False, "")] * end
    anchors = []
    ambiguous = []
    gaps = []
    fills = []
    for index, (part, (_, start, length)) in enumerate(zip(case.parts, parts)):
        stop = start + length
        bass = part.low in _BASS
        kind = "buildup" if bass and part.name == "buildup" else ""
        previous = case.parts[index - 1] if index else None
        next_part = case.parts[index + 1] if index + 1 < len(parts) else None
        if part.restart or (bass and (previous is None or previous.low not in _BASS)):
            anchors.append(start)
        if part.low == "K":
            left = max(0, start - 4)
            ambiguous.append((left, min(beat_count, stop + 4) - left))
        if (part.name == "stop" and previous is not None and previous.name == "buildup"
                and previous.low in _BASS and next_part is not None
                and next_part.name == "drop" and next_part.low in _BASS):
            bass, kind = True, "buildup"
            fills.append((start, length))
        labels[start:stop] = [(bass, kind)] * length
        low[start:stop] = [part.low] * length
        every, gap = part.gaps
        if every and gap:
            for left in range(start + every - gap, stop, every):
                right = min(left + gap, stop)
                low[left:right] = ["-"] * (right - left)
                gaps.append((left, right))

    for left, right in gaps:
        if first < left and low[left - 1] in _BASS and low[right] in _BASS:
            fills.append((left, right - left))
        else:
            labels[left:right] = [(False, "")] * (right - left)

    sections = []
    start = first
    for (bass, kind), run in groupby(labels[first:]):
        length = sum(1 for _ in run)
        sections.append((start, length, bass, kind))
        start += length
    return Truth(
        case.name, case.style, case.seed, case.bpm, case.lead_in_s, case.pattern, seconds,
        beats, first, end, "".join(low), tuple(parts), tuple(sections), tuple(anchors),
        _phrases(anchors, first, end), tuple(sorted(fills)), tuple(ambiguous),
        case.edge, dict(case.choices),
    )


def _time(seconds: float) -> np.ndarray:
    return np.arange(round(seconds * SR)) / SR


def _kick(rng: np.random.Generator) -> np.ndarray:
    t = _time(0.16)
    freq = 48 + 132 * np.exp(-t / 0.018)
    body = np.sin(math.tau * np.cumsum(freq) / SR) * np.exp(-t / 0.07)
    knock = 0.8 * np.sin(math.tau * 1200 * t) * np.exp(-t / 0.004)
    click = 0.18 * rng.standard_normal(t.size) * np.exp(-t / 0.003)
    return (body + knock + click).astype(np.float32)


def _highpass(audio: np.ndarray) -> np.ndarray:
    freq = np.fft.rfftfreq(audio.size, 1 / SR)
    weight = freq**4 / (300**4 + freq**4)
    return np.fft.irfft(np.fft.rfft(audio) * weight, n=audio.size).astype(np.float32)


def _bass(root: float, length: float) -> np.ndarray:
    t = _time(length)
    phase = math.tau * root * t
    tone = sum(np.sin(harmonic * phase) / harmonic**1.5 for harmonic in range(1, 5))
    envelope = np.minimum(t / 0.004, 1) * np.exp(-t / 0.04)
    envelope *= np.minimum((length - t) / 0.005, 1)
    return (0.66 * tone * envelope).astype(np.float32)


def _noise(rng: np.random.Generator, length: int) -> np.ndarray:
    return (np.diff(rng.standard_normal(length + 2), n=2) / math.sqrt(6)).astype(np.float32)


def _cymbal(rng: np.random.Generator, seconds: float, decay: float) -> np.ndarray:
    t = _time(seconds)
    return (_noise(rng, t.size) * np.exp(-t / decay)).astype(np.float32)


def _tones(root: float, t: np.ndarray) -> np.ndarray:
    return sum(np.sin(math.tau * root * ratio * t) for ratio in (1, 1.2, 1.5)) / 3


def _place(bus: np.ndarray, sample: np.ndarray, seconds: float, gain: float = 1.0) -> None:
    start = round(seconds * SR)
    end = min(start + sample.size, bus.size)
    bus[start:end] += sample[:end - start] * gain


def _top_samples(rng: np.random.Generator, period: float) -> dict[str, np.ndarray]:
    t = _time(period)
    pad = _tones(330, t) * np.minimum(t / 0.05, 1) * np.minimum((period - t) / 0.05, 1)
    t = _time(0.08)
    perc = np.sin(math.tau * (615 * t + 3 * (1 - np.exp(-t / 0.012)))) * np.exp(-t / 0.016)
    lead = _tones(660, t) * np.minimum(t / 0.006, 1) * np.exp(-t / 0.032)
    return {
        "closed": _cymbal(rng, 0.038, 0.012),
        "open": _cymbal(rng, 0.08, 0.025),
        "perc": perc.astype(np.float32),
        "pad": pad.astype(np.float32),
        "lead": lead.astype(np.float32),
        "clap": _cymbal(rng, 0.06, 0.014),
    }


def _play_top(
    bus: np.ndarray, samples: dict[str, np.ndarray], part: Part, beat: int,
    start: float, period: float, rng: np.random.Generator,
) -> None:
    if "hats" in part.top:
        _place(bus, samples["closed"], start + period / 4, 0.055)
        _place(bus, samples["open"], start + period / 2, 0.075)
        _place(bus, samples["closed"], start + 3 * period / 4, 0.055)
    if "perc" in part.top and beat % 4 == 0:
        _place(bus, samples["perc"], start, 0.16)
    if "pad" in part.top:
        _place(bus, samples["pad"], start, 0.09)
    if "lead" in part.top:
        _place(bus, samples["lead"], start + period / 2, 0.095)
    if "riser" in part.top:
        n = round(period * SR)
        progress = (beat + np.arange(n) / n) / part.beats
        _place(bus, _noise(rng, n) * progress.astype(np.float32)**2, start, 0.065)
    if "roll" in part.top and beat >= part.beats - 8:
        steps = (0, 2) if beat < part.beats - 4 else (0, 1, 2, 3)
        for step in steps:
            _place(bus, samples["clap"], start + step * period / 4, 0.14)


def render(case: Case) -> tuple[np.ndarray, Truth]:
    """Render a seeded mono arrangement at the detector's sample rate."""
    truth = truth_of(case)
    rng = np.random.default_rng(case.seed)
    period = 60.0 / case.bpm
    bus = np.zeros(round(truth.seconds * SR), dtype=np.float32)
    kick = _kick(rng)
    filtered_kick = _highpass(kick)
    notes = tuple(_bass(root, period / 4) for root in _ROOTS)
    steps = PATTERNS[case.pattern]
    tops = _top_samples(rng, period)
    for part, (_, start, length) in zip(case.parts, truth.parts):
        if part.low == "D":
            t = _time(length * period)
            drone = np.sin(math.tau * _ROOTS[0] * t)
            drone *= np.minimum(t / 0.03, 1) * np.minimum((length * period - t) / 0.03, 1)
            _place(bus, drone.astype(np.float32), truth.beats_s[start], 0.17)
        for beat, low in enumerate(truth.low_end[start:start + length]):
            time = truth.beats_s[start + beat]
            if (low in _BASS or low == "K") and beat < length - part.dip:
                gain = part.gain if low == "W" else 1.0
                if low == "W" and part.ramp is not None:
                    initial, final = part.ramp
                    gain = initial + (final - initial) * beat / max(1, length - 1)
                _place(bus, kick, time, gain)
                if low in _BASS:
                    root = beat // (4 * part.notes_every) if part.notes_every else 0
                    for step in steps:
                        _place(bus, notes[root % len(notes)], time + step * period / 4, gain)
            elif part.low in {"-", "D"} and part.name != "stop":
                # The filtered kick carries the beat across bass-free parts.
                _place(bus, filtered_kick, time, 0.8)
            _play_top(bus, tops, part, beat, time, period, rng)

    level = float(np.quantile(np.abs(bus), 0.995))
    if level:
        bus *= 0.9 / level
        np.tanh(bus, out=bus)
        bus *= 0.9
    bus += 0.001 * rng.standard_normal(bus.size, dtype=np.float32)
    return bus, truth


def measure(audio: np.ndarray, hint_bpm: float) -> Measured:
    """Measure a steady grid and its structure with the production detector."""
    grid, bands = bd.detect_with_bands(audio, hint_bpm)
    if (grid is None or grid.beats is not None or bands is None or not grid.bpm
            or grid.anchor_s is None or grid.confidence < bd.MIN_CONFIDENCE):
        return Measured(grid, None)
    # Keep this steady-grid path in step with audio_analysis._structure_of without loading settings.
    seconds = audio.size / SR
    count = max(0, math.ceil((seconds - grid.anchor_s) * grid.bpm / 60.0))
    beats = grid.anchor_s + np.arange(count) * 60.0 / grid.bpm
    factor = ts.tempo_factor(grid.bpm, hint_bpm)
    beats, downbeat = ts.fold_beats(beats, 0, factor)
    structure = ts.detect_structure(
        bands, beats, downbeat, grid_confidence=grid.confidence,
        downbeat_confidence=grid.downbeat_confidence,
    )
    if structure is not None:
        structure = replace(structure, bpm=round(grid.bpm * factor, 2))
    return Measured(grid, structure)


def on_beats(times: Iterable[float], truth: Truth, tolerance_s: float = 0.015) -> list[int]:
    """Map times onto the nearest true beat, including lead-in and tail beats."""
    beats = truth.beats_s
    indices = []
    for time in times:
        right = min(int(np.searchsorted(beats, time)), len(beats) - 1)
        left = max(0, right - 1)
        index = min((left, right), key=lambda beat: abs(time - beats[beat]))
        nearest = beats[index]
        if not nearest - tolerance_s <= time <= nearest + tolerance_s:
            distance = abs(time - nearest)
            raise OffBeat(
                f"{truth.case}: {time:.6f}s is {distance * 1000:.1f} ms from beat {index} "
                f"({tolerance_s * 1000:g} ms limit)"
            )
        indices.append(index)
    return indices
