"""Where one copy of a recording sits inside another: the time shift between two files of the same track.

`measure` decodes both files (ffmpeg, read-only, mono at RATE, each from the deck's time zero) and looks for three
pieces of the shorter one inside the longer one by normalised cross-correlation. All three must land at the same
shift, clearly ahead of the next best place: a loop that repeats in a track gives one piece several good places, and
only the real shift is good for all three. The answer is the seconds to add to a time in `old` to reach the same
moment in `new`, or None when the files do not line up (another master or speed, too short, a file that will not
decode). Used by services/replace_file.py to carry cues and other timed work to a file of another length.
"""
from __future__ import annotations

import subprocess

import numpy as np

RATE = 8000                 # Hz: enough of the mids to tell one bar from the next, small enough for a whole track
PIECE_SECONDS = 20.0
MIN_PIECE_SECONDS = 5.0     # a shorter piece of music lines up in too many places
MAX_SECONDS = 20 * 60       # longer than this is a mix, not a track
MIN_SCORE = 0.5             # the three pieces' mean normalised correlation at the shift (1.0 = the same audio)
MIN_LEAD = 0.08             # how far the best shift must stand ahead of the next best place
_NEAR = int(0.05 * RATE)    # places closer than this are one place
_SILENT = 1e-4              # a window with less than this share of the piece's energy holds nothing to compare


def _places(long: np.ndarray, piece: np.ndarray) -> np.ndarray:
    """The normalised correlation of `piece` at every start inside `long`, whatever the two files' levels."""
    from scipy.signal import fftconvolve

    n = len(piece)
    own = float(np.dot(piece, piece))
    raw = fftconvolve(long, piece[::-1], mode="valid")
    energy = np.cumsum(np.concatenate(([0.0], long.astype(np.float64) ** 2)))
    window = energy[n:] - energy[:-n]
    return np.where(window > _SILENT * own, raw / np.sqrt(np.maximum(window * own, 1e-30)), 0.0).astype(np.float32)


def shift(short: np.ndarray, long: np.ndarray, rate: int = RATE) -> float | None:
    """Seconds into `long` at which `short` starts (negative: it starts before), or None when unclear."""
    if len(short) > len(long):
        raise ValueError("short must not be longer than long")
    n = int(min(PIECE_SECONDS * rate, len(short) // 4))
    if n < MIN_PIECE_SECONDS * rate:
        return None
    starts = [int(len(short) * part) - n // 2 for part in (0.25, 0.5, 0.75)]
    pieces = [short[s:s + n].astype(np.float32) for s in starts]
    if min(float(np.dot(p, p)) for p in pieces) <= 1e-9 * n:
        return None                                   # a silent piece lines up nowhere
    scores = [_places(long.astype(np.float32), piece) for piece in pieces]
    # scores[i][k] belongs to the shift k - starts[i]; line the three up on the same shift.
    span = len(scores[0]) - (starts[2] - starts[0])
    if span <= 0:
        return None
    total = sum(score[s - starts[0]:s - starts[0] + span] for score, s in zip(scores, starts)) / 3
    best = int(np.argmax(total))
    rest = total.copy()
    rest[max(0, best - _NEAR):best + _NEAR + 1] = -1.0
    if total[best] < MIN_SCORE or total[best] - float(rest.max(initial=-1.0)) < MIN_LEAD:
        return None
    return (best - starts[0]) / rate


def _decode(path: str) -> np.ndarray:
    from . import audio_analysis, mp3_timing

    return audio_analysis.decode_audio(path, seconds=MAX_SECONDS + 1, lead_in=mp3_timing.lead_in_shift(path), rate=RATE)


def measure(old_path: str, new_path: str) -> float | None:
    """Seconds to add to a time in the old file to reach the same moment in the new one, or None."""
    try:
        old, new = _decode(old_path), _decode(new_path)
    except (OSError, RuntimeError, subprocess.TimeoutExpired):
        return None
    if max(len(old), len(new)) > MAX_SECONDS * RATE:
        return None
    if len(old) <= len(new):
        found = shift(old, new)
        return None if found is None else round(found, 4)
    found = shift(new, old)
    return None if found is None else round(-found, 4)
