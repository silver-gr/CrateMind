"""A list's mini waveform («Κυματομορφή»): about 120 columns of level and colour, made from the stored detail waveform.

Nothing is decoded here. The source of a strip is the CMWD v2 file the detail route keeps in the waveform cache
(`waveform_detail.get_or_compute_detail`, written the first time a deck loads the track); a track without that file has
no strip. The stored file counts only while it still belongs to the track's audio file: its digest must equal the one the
file has now (stat and, for an MP3, the lead-in header), exactly as the detail route checks it, so a track whose file is
away, changed, or whose id was given to another file answers none.

Each column holds two bytes (so a strip is at most 240 bytes):
  level  the column's RMS on the stored scale (the track's highest peak is 255), mean-square pooled;
  colour the column's hue in the high five bits (32 steps round the wheel) and its saturation in the low three (0..7),
         read from the stored colours after taking back the grey the detail analysis mixes into quiet frames, pooled with
         the frames' RMS as weights. This is the pooling `frontend/src/lib/overviewWaveform.ts` uses for the deck's seek
         overview; the value is left out, because a renderer takes it from the level.
"""
from __future__ import annotations

import base64
import math
from functools import lru_cache
from pathlib import Path

import numpy as np

from ..config import get_settings
from . import waveform_detail as wd
from .waveform import _signature

COLUMNS = 120
HUE_STEPS = 32
SAT_STEPS = 7
MAX_IDS = 300


def compact(blob: bytes, columns: int = COLUMNS) -> tuple[float, bytes] | None:
    """(duration, strip bytes) of a CMWD v2 blob; None for a blob that is not one or holds no frames."""
    if len(blob) < wd.HEADER.size:
        return None
    magic, version, _, _rate, _hop, _win, frames, duration, _digest = wd.HEADER.unpack_from(blob)
    if magic != wd.MAGIC or version != wd.VERSION or frames <= 0 or len(blob) != wd.HEADER.size + 5 * frames:
        return None
    if not (math.isfinite(duration) and duration > 0):   # NaN or Inf would fail the whole batch's JSON
        return None
    planes = np.frombuffer(blob, np.uint8, offset=wd.HEADER.size).reshape(5, frames).astype(np.float32) / np.float32(255)   # float32: the same bytes on real waveforms, half the time
    rms, red, green, blue = planes[0], planes[2], planes[3], planes[4]
    # Take back the grey the analysis blends into quiet frames (`waveform_color.analyze`: level * hue + .2 * (1 - level));
    # where too little level is left to tell the hue, the frame counts as white, as on the overview.
    maximum = np.maximum(np.maximum(red, green), blue)
    minimum = np.minimum(np.minimum(red, green), blue)
    level = np.clip((maximum - .2) / .8, 0, 1)
    known = (level >= .05) & (maximum - minimum > 2 / 255)
    safe = np.where(known, level, 1)
    hue_rgb = [np.where(known, np.clip((c - .2 * (1 - level)) / safe, 0, 1), 1.0) for c in (red, green, blue)]
    count = min(columns, frames)
    edges = (np.arange(count) * frames) // count
    sizes = np.diff(np.append(edges, frames))
    energy = np.add.reduceat(rms * rms, edges) / sizes
    weighted = [np.add.reduceat(rms * c, edges) for c in hue_rgb]
    r, g, b = weighted
    top = np.maximum(np.maximum(r, g), b)
    delta = top - np.minimum(np.minimum(r, g), b)
    with np.errstate(divide='ignore', invalid='ignore'):
        sat = np.where(top > 1e-9, delta / top, 0)
        span = np.where(delta > 1e-9, delta, 1)
        hue = np.where(top == r, (g - b) / span, np.where(top == g, (b - r) / span + 2, (r - g) / span + 4))
    hue = np.mod(hue / 6, 1)
    hue_step = np.round(hue * HUE_STEPS).astype(np.int64) % HUE_STEPS
    sat_step = np.where(delta > 1e-9, np.round(np.clip(sat, 0, 1) * SAT_STEPS), 0).astype(np.int64)
    out = np.empty(2 * count, np.uint8)
    out[0::2] = np.clip(np.round(np.sqrt(energy) * 255), 0, 255).astype(np.uint8)
    out[1::2] = ((hue_step << 3) | sat_step).astype(np.uint8)
    return float(duration), out.tobytes()


def _cache_file(track_id: int) -> Path:
    """Where the detail route stores the track's waveform (`waveform._cache_dir`, without creating the folder: this is a
    read-only route)."""
    return get_settings().db_file.parent / 'cache' / 'waveforms' / f'{track_id}-detail-v{wd.VERSION}.bin'


@lru_cache(maxsize=4096)
def _stored(cache_path: str, mtime_ns: int, size: int, digest: bytes) -> tuple[float, bytes] | None:
    """One stored file version, read and reduced once (a strip is a few hundred bytes; the file a few megabytes).
    A read error is raised, never cached, so a passing failure does not keep the strip blank."""
    blob = Path(cache_path).read_bytes()
    if not wd._valid(blob, digest):
        return None
    return compact(blob)


def strip_for(track_id: int, absolute_path: str | None) -> dict | None:
    """The track's strip, or None: no stored detail waveform, or one that no longer matches the file as it is.
    The stored file is looked at first, so a track without one (most of a library) costs one local stat and never
    touches the music volume."""
    if not absolute_path:
        return None
    cache = _cache_file(track_id)
    try:
        stat = cache.stat()
    except OSError:
        return None
    if not wd.HEADER.size <= stat.st_size <= wd.MAX_BYTES:
        return None
    path = wd._resolve(absolute_path)
    if path is None:
        return None
    try:
        signature = _signature(path)
        digest = wd._digest(signature, wd._lead_in(path, signature))
        found = _stored(str(cache), stat.st_mtime_ns, stat.st_size, digest)
    except OSError:
        return None
    if found is None:
        return None
    duration, strip = found
    return {'duration': round(duration, 3), 'strip': base64.b64encode(strip).decode('ascii')}
