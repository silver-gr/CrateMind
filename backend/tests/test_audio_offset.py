"""Where one copy of a recording sits inside another (services/audio_offset.py). Synthetic audio only."""
from __future__ import annotations

import shutil
import wave

import numpy as np
import pytest

from app.services import audio_offset
from app.services.audio_offset import RATE, shift


def _music(seconds: float, seed: int = 1, loop_only: bool = False) -> np.ndarray:
    """A kick on every beat that is the same in every bar, under a line that never repeats: what makes one bar of
    a psytrance track look like the next, and what tells them apart."""
    rng = np.random.default_rng(seed)
    n = int(seconds * RATE)
    beat = int(0.4 * RATE)
    kick = np.exp(-np.arange(beat) / (0.03 * RATE)) * np.sin(2 * np.pi * 60 * np.arange(beat) / RATE)
    out = np.tile(kick, n // beat + 1)[:n].astype(np.float32)
    if not loop_only:
        line = np.convolve(rng.standard_normal(n), np.ones(8) / 8, mode="same")
        out += 0.6 * line.astype(np.float32)
    return out


def test_a_piece_cut_from_the_middle_is_found_where_it_was_cut():
    full = _music(150)
    cut = full[int(40.25 * RATE):int(100 * RATE)]
    quieter = 0.4 * cut + 0.05 * np.random.default_rng(7).standard_normal(len(cut)).astype(np.float32)  # another encode
    assert shift(quieter, full) == pytest.approx(40.25, abs=0.001)


def test_a_preview_that_is_the_start_of_the_track_sits_at_zero():
    full = _music(120)
    assert shift(full[:int(60 * RATE)], full) == pytest.approx(0.0, abs=0.001)


def test_the_shorter_file_may_start_before_the_longer_one():
    full = _music(120)
    assert shift(full[:int(60 * RATE)], full[int(5 * RATE):]) == pytest.approx(-5.0, abs=0.001)
    # Its middle half must lie inside the longer file: a start further out than its first piece is not looked for.
    assert shift(full[:int(60 * RATE)], full[int(10 * RATE):]) is None


def test_a_loop_that_only_repeats_gives_no_answer():
    full = _music(120, loop_only=True)
    assert shift(full[int(30 * RATE):int(80 * RATE)], full) is None


def test_other_audio_gives_no_answer():
    assert shift(_music(50, seed=2)[int(5 * RATE):], _music(120, seed=3)) is None


def test_too_short_or_silent_gives_no_answer():
    full = _music(120)
    assert shift(full[:int(15 * RATE)], full) is None            # its three pieces would be under 5 s each
    assert shift(np.zeros(int(60 * RATE), dtype=np.float32), full) is None


def _wav(path, samples: np.ndarray):
    with wave.open(str(path), "w") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes((np.clip(samples, -1, 1) * 20000).astype("<i2").tobytes())
    return str(path)


def test_measure_reads_two_files_and_answers_from_old_to_new(tmp_path):
    if not shutil.which("ffmpeg"):
        pytest.skip("UNKNOWN: no ffmpeg on PATH, so no file is decoded")
    full = 0.5 * _music(90)
    preview = _wav(tmp_path / "preview.wav", full[int(30 * RATE):int(75 * RATE)])
    whole = _wav(tmp_path / "full.wav", full)
    assert audio_offset.measure(preview, whole) == pytest.approx(30.0, abs=0.002)    # the preview begins at 0:30
    assert audio_offset.measure(whole, preview) == pytest.approx(-30.0, abs=0.002)   # and the other way round
    assert audio_offset.measure(str(tmp_path / "gone.wav"), whole) is None
