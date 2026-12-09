"""Writes wave_strip_vectors.json: CMWD v2 blobs and the mini waveform («Κυματομορφή») each must give, for the backend's
`waveform_strip.compact` (encode) and the frontend's `decodeStrip` (decode), plus the level brightness both painters use.
Run from anywhere: python3 make_wave_strip_vectors.py. Each case's level, hue step and saturation step per column are
written by hand from the format's description (waveform_strip.py's docstring), not from the code, and the expected strip
bytes are packed here from them (two bytes a column: the level, then the hue step in the high five bits and the
saturation step in the low three). backend/tests/test_waveform_strip.py checks compact against them and that this script
still writes the committed file; frontend/tests/waveStrip.test.ts decodes the strips and compares brightness.
"""
from __future__ import annotations

import base64
import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[2]))
from app.services import waveform_color, waveform_detail  # noqa: E402

RED, GREEN, BLUE, MAGENTA, YELLOW = (255, 0, 0), (0, 255, 0), (0, 0, 255), (255, 0, 255), (255, 255, 0)


def part(frames, rms, colour):
    return [(rms, colour)] * frames


def case(name, duration, frames, columns):
    """frames: (rms, (r, g, b)) per frame; columns: (level, hue step, saturation step) per column, by hand."""
    rms = [f[0] for f in frames]
    planes = np.array([rms, rms, *zip(*[f[1] for f in frames])], np.uint8).reshape(5, len(frames))
    blob = waveform_detail.encode(len(frames), duration, b'\0' * 16, planes)
    strip = bytes(b for level, hue, sat in columns for b in (level, (hue << 3) | sat))
    return {
        'name': name, 'duration': duration, 'blob': base64.b64encode(blob).decode('ascii'),
        'strip': base64.b64encode(strip).decode('ascii'),
        'level': [c[0] for c in columns], 'hue': [c[1] for c in columns], 'sat': [c[2] for c in columns],
    }


CASES = [
    # 1200 frames in 120 columns of 10; four parts of 30 columns. Silence has no hue and no saturation; green is a third
    # of the wheel (round(32 / 3) = 11), blue two thirds (21), magenta five sixths (27).
    case('four steady parts', 61.5,
         part(300, 0, RED) + part(300, 64, GREEN) + part(300, 128, BLUE) + part(300, 255, MAGENTA),
         [(0, 0, 0)] * 30 + [(64, 11, 7)] * 30 + [(128, 21, 7)] * 30 + [(255, 27, 7)] * 30),
    # Fewer frames than columns: one column per frame. Yellow is a sixth of the wheel (round(32 / 6) = 5).
    case('a short track', 0.25, part(1, 10, YELLOW) + part(1, 20, YELLOW) + part(1, 30, YELLOW),
         [(10, 5, 7), (20, 5, 7), (30, 5, 7)]),
    # Two frames a column, RMS 0 and 200: the level is the mean square's root, round(sqrt(200² / 2)) = 141.
    case('mean square', 7.0, [(0, RED), (200, RED)] * 120, [(141, 0, 7)] * 120),
]
BRIGHTNESS_RMS = [0.0, 1e-4, 0.001, 0.003162, 0.01, 0.0158, 0.05, 0.1, 0.25, 0.5, 0.75, 1.0]


def render() -> str:
    brightness = [[r, float(waveform_color.brightness(np.array([r]))[0])] for r in BRIGHTNESS_RMS]
    return json.dumps({'cases': CASES, 'brightness': brightness}, indent=1) + '\n'


if __name__ == '__main__':
    (HERE / 'wave_strip_vectors.json').write_text(render(), encoding='utf-8')
