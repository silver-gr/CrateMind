"""A list's mini waveform («Κυματομορφή»): about 120 columns of level and colour.

A strip comes from the analysis phase's strip file (`make_strip_file`, `<id>-strip-v{STRIP_VERSION}.bin` in the waveform
cache: a 32-byte header and the strip, valid while the audio file keeps the size and modified time it was made from),
else from the CMWD v2 file the detail route keeps in the waveform cache (`waveform_detail.get_or_compute_detail`,
written the first time a deck loads the track). Nothing is decoded on the route. The stored detail file counts only
while it still belongs to the track's audio file: its digest must equal the one the file has now (stat and, for an MP3,
the lead-in header), exactly as the detail route checks it, so a track whose file is away, changed, or whose id was
given to another file answers none.

The phase decodes a track once, in memory, keeps only the strip and never writes a detail file. A strip's bytes depend
on the method as well as the file, but the phase compares only size and modified time: a change to `compact`, to the
detail analysis or to any value in `STRIP_INPUTS` needs `STRIP_VERSION + 1`.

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
import os
import struct
import tempfile
from functools import lru_cache
from pathlib import Path

import numpy as np

from ..config import get_settings
from . import waveform_detail as wd
from .waveform import RATE, _signature

COLUMNS = 120
HUE_STEPS = 32
SAT_STEPS = 7
MAX_IDS = 300
STRIP_MAGIC = b'CMWS'
STRIP_VERSION = 1
# magic, version, columns, duration, the audio file's size and mtime_ns (signed: a date before 1970 is negative)
STRIP_HEADER = struct.Struct('<4sHHdQq')
assert STRIP_HEADER.size == 32
# Everything a strip's bytes depend on besides the audio file. A change to one of them, to compact() or to
# waveform_color's analysis needs STRIP_VERSION + 1 (the phase compares only size and mtime), then this tuple.
STRIP_INPUTS = (2, 40, 40, 44100, 'playback-zero-v1', 120, 32, 7)
MAX_SECONDS = (wd.MAX_BYTES - wd.HEADER.size) / 5 * wd.HOP / RATE   # about 3 h 23 min: longer, the detail analysis refuses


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


def ffmpeg() -> str | None:
    """The decoder the phase uses (tests replace this function)."""
    return get_settings().ffmpeg


def _strip_file(track_id: int) -> Path:
    """The phase's strip file of the track, beside the detail file (never creates the folder)."""
    return _cache_file(track_id).parent / f'{track_id}-strip-v{STRIP_VERSION}.bin'


def _read_strip(track_id: int) -> tuple[float, int, int, bytes] | None:
    """(duration, source size, source mtime_ns, strip) of the stored strip file; None when there is none or it is
    not a whole file of this version. Never cached, so a passing read error is not kept."""
    file = _strip_file(track_id)
    try:
        size = file.stat().st_size        # first: a missing file is never read
        if not STRIP_HEADER.size <= size <= STRIP_HEADER.size + 2 * COLUMNS:
            return None
        raw = file.read_bytes()
    except OSError:
        return None
    if len(raw) < STRIP_HEADER.size:
        return None
    magic, version, columns, duration, source_size, source_mtime = STRIP_HEADER.unpack_from(raw)
    if magic != STRIP_MAGIC or version != STRIP_VERSION or columns > COLUMNS:
        return None
    if len(raw) != STRIP_HEADER.size + 2 * columns:
        return None
    if columns > 0 and not (math.isfinite(duration) and duration > 0):
        return None
    return duration, source_size, source_mtime, raw[STRIP_HEADER.size:]


def current(track_id: int, size: int, mtime_ns: int) -> bool:
    """Whether the track has a strip file made from an audio file of this size and modified time."""
    found = _read_strip(track_id)
    return found is not None and (found[1], found[2]) == (size, mtime_ns)


def made_from(track_id: int, size: int | None, modified: float | None) -> bool:
    """Whether the strip file was made from the audio file the row describes: its size, and its modified time in the
    row's float seconds, which cannot hold every nanosecond."""
    found = _read_strip(track_id)
    return (found is not None and modified is not None and found[1] == size
            and abs(found[2] / 1e9 - modified) < 1e-6)


def follow(track_id: int, size: int | None, modified: float | None, stat: os.stat_result) -> None:
    """The file's tags changed and its audio did not: a strip made from the file as the row knew it (`size`,
    `modified`) is the strip of the file as it is now (`stat`)."""
    if made_from(track_id, size, modified) and (found := _read_strip(track_id)):
        _write_strip(track_id, {'size': stat.st_size, 'mtime_ns': stat.st_mtime_ns},
                     (found[0], found[3]) if found[3] else None)


def _write_strip(track_id: int, signature: dict, found: tuple[float, bytes] | None) -> None:
    """Replace the track's strip file atomically; `found` None writes the empty marker (measured, nothing to draw)."""
    duration, strip = found or (0.0, b'')
    data = STRIP_HEADER.pack(STRIP_MAGIC, STRIP_VERSION, len(strip) // 2, duration,
                             signature['size'], signature['mtime_ns']) + strip
    folder = _strip_file(track_id).parent
    folder.mkdir(parents=True, exist_ok=True)
    temp = None
    try:
        with tempfile.NamedTemporaryFile(dir=folder, delete=False) as f:
            temp = f.name
            f.write(data)
        os.replace(temp, _strip_file(track_id))
    finally:
        if temp and os.path.exists(temp):
            os.unlink(temp)


def make_strip_file(track_id: int, path: str) -> bool:
    """One track's strip file, on an analysis pool thread. The audio file is only read. True: written for the file as
    it is now. False: nothing written (no decoder, or the file changed while it was read; the next run tries again).
    Raises (OSError, ValueError, subprocess errors) when the file cannot be read or decoded: nothing is written."""
    src = Path(path)
    signature = _signature(src)
    lead_in = wd._lead_in(src, signature)
    digest = wd._digest(signature, lead_in)
    found = None
    reused = False
    detail = _cache_file(track_id)
    try:
        if wd.HEADER.size <= detail.stat().st_size <= wd.MAX_BYTES:
            blob = detail.read_bytes()
            if wd._valid(blob, digest):
                found = compact(blob)
                reused = found is not None
    except OSError:
        pass
    if not reused:
        binary = ffmpeg()
        if not binary:
            return False
        blob = wd._decode(src, binary, digest, lead_in)   # kept in memory, never written
        found = compact(blob) if blob else None
    if _signature(src) != signature:
        return False
    _write_strip(track_id, signature, found)
    return True


def strip_for(track_id: int, absolute_path: str | None) -> dict | None:
    """The track's strip, or None: the phase's strip file for the file as it is, else the stored detail waveform;
    None when neither matches the file as it is. The stored files are looked at first, so a track without one costs
    one or two local stats and never touches the music volume."""
    if not absolute_path:
        return None
    made = _read_strip(track_id)
    cache = _cache_file(track_id)
    try:
        stat = cache.stat()
        if not wd.HEADER.size <= stat.st_size <= wd.MAX_BYTES:
            stat = None
    except OSError:
        stat = None
    if made is None and stat is None:
        return None                      # nothing stored: one or two local stats, the music volume is never touched
    path = wd._resolve(absolute_path)    # keep this exact call: a test replaces wd._resolve
    if path is None:
        return None
    try:
        signature = _signature(path)
        if made is not None and (made[1], made[2]) == (signature['size'], signature['mtime_ns']):
            found = (made[0], made[3]) if made[3] else None     # nothing to draw: no fallback to the detail file
        elif stat is None:
            return None
        else:
            digest = wd._digest(signature, wd._lead_in(path, signature))
            found = _stored(str(cache), stat.st_mtime_ns, stat.st_size, digest)
    except OSError:
        return None
    if found is None:
        return None
    duration, strip = found
    return {'duration': round(duration, 3), 'strip': base64.b64encode(strip).decode('ascii')}
