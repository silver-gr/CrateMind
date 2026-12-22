"""File quality («Ποιότητα»): is a file what it claims to be?

One read-only pass over the decoded audio (ffmpeg decodes the whole track at its own sample rate and channel
count into 32-bit floats through a pipe; nothing is written) measures:

- the wall (`cutoff_hz`): where the spectrum, averaged over the track's loud frames, falls by 25 dB or more
  within a few hundred hertz and never comes back. Lossy encoders cut the top off this way (LAME at 128 kbps
  near 16.6 kHz, at 320 kbps near 20 kHz), and a file made from a lossy one keeps that wall whatever it
  claims to be. A full-band file and a master that simply rolls off slowly have no wall (None);
- the wall's depth (`cliff_db`): the music just below it against the level after it;
- clipping: runs of `CLIP_RUN` or more consecutive samples at or above `CLIP_LEVEL` in one channel,
  per minute of audio and per channel (`clips_per_min`), so a mono file and a stereo one read alike. The file
  is decoded at its own channel count: a mono file upmixed to stereo would lose 3 dB and never reach full scale;
- the decoder's own error lines (`errors`): a damaged stream.

The claim comes from ffprobe (codec, the audio stream's own bit rate, which leaves the cover art out,
sample rate, bit depth). `verdict()` turns the numbers into one code; its thresholds were measured on
hand-built fixtures and the owner's library on 2026-12-09 (`.omc/research/night-2026-12-09/quality/`):
re-measure there before moving one. Loudness and true peak are not measured here: they live in
services/playback_loudness.py.
"""
from __future__ import annotations

import json
import subprocess
import threading
from dataclasses import asdict, dataclass
from datetime import UTC, datetime

import numpy as np

from ..config import get_settings

# Raise when the measurement or the verdict changes: the analysis phase measures every older row again.
METHOD = 1
VERDICTS = ("ok", "transcode", "clipped", "damaged", "low", "unknown")

FRAME = 4096                 # FFT length; at 44.1 kHz one bin is 10.8 Hz
BAND_BINS = 8                # bins per band: about 86 Hz at 44.1 kHz
BLOCK_FRAMES = 32            # FFT frames per pipe read (about 3 s at 44.1 kHz)
LOUD_WITHIN_DB = 20.0        # a frame counts when its power is within this of the loud frames' (95th percentile)
SILENT_FRAME_DB = -70.0      # and above this (the frame's RMS per channel, dBFS), so silence never counts
WALL_DB = 25.0               # a wall: the level falls at least this much ...
WALL_SPAN = 4                # ... from the median of this many bands below it (about 350 Hz at 44.1 kHz) ...
WALL_GAP = 2                 # ... to the median of as many bands after this many transition bands
WALL_FROM_HZ = 5000          # walls are looked for above this
EDGE_DB = 10.0               # the wall's frequency: the last band within this of the music just below it
CLIP_LEVEL = 0.999           # |sample| at or above this is at full scale
CLIP_RUN = 4                 # this many such samples in a row, in one channel, are one clipping event
TIMEOUT_S = 300
MAX_FRAMES = 16_384          # FFT frames kept for the spectrum (about 25 min at 44.1 kHz); a longer file keeps every 2nd, 4th, …
MIN_SECONDS = 10.0           # less audio than this gives no verdict ("unknown")

# The verdict's thresholds (measured 2026-12-09: fixtures encoded with LAME 3.100 and the owner's library; the
# numbers and the method are in .omc/research/night-2026-12-09/quality/REPORT.md).
# Where LAME's low-pass puts the wall for a CBR bit rate, read from the fixtures (kbps -> Hz; 32 to 112 kbps measured
# in review pass 1, without them an honest 96 kbps file read as a transcode of a 128).
ENCODER_WALLS = {32: 5_512, 40: 6_891, 48: 7_580, 56: 10_336, 64: 11_111, 80: 13_178, 96: 15_159, 112: 15_246,
                 128: 16_624, 160: 17_313, 192: 18_691, 256: 19_380, 320: 20_069}
TRANSCODE_MARGIN_HZ = 1_500  # a lossy file whose wall is this far under its claim's was made from a smaller file
LOSSLESS_WALL_HZ = 19_000    # a lossless file with a wall under this was made from a lossy one
LOW_KBPS = 192               # a lossy file under this bit rate is honest but low
LOW_WALL_HZ = 16_000         # and so is any file whose wall stands under this
CLIPPED_PER_MIN = 100.0      # clipping events per minute and channel that make a file "clipped" (200 a minute over
                             # both channels of a stereo file, the measured threshold; review pass 2 made it per channel)
DAMAGED_ERRORS = 1           # decoder error lines that make a file "damaged"
_LOSSLESS = {"flac", "alac", "wavpack", "ape", "tta", "mlp", "truehd"}


class ToolMissing(RuntimeError):
    """ffprobe or ffmpeg is not there: nothing is stored, the next run tries again."""


class Unreadable(RuntimeError):
    """The tools ran but the file gave no audio: a file that is there and unreadable is damaged."""


@dataclass
class Claim:
    codec: str | None
    lossless: bool
    kbps: int | None             # the audio stream's own bit rate (lossy only)
    sample_rate: int | None
    bits: int | None             # bit depth (lossless only)
    channels: int | None
    duration: float | None


@dataclass
class Measurement:
    cutoff_hz: int | None        # None: no wall (a full-band file, a slow roll-off) or no music at all
    cliff_db: float | None
    clips_per_min: float
    errors: int
    seconds: float               # audio decoded
    music: bool = True           # False: no frame loud enough to read (silence): no verdict


def _float(value) -> float | None:
    """A number from ffprobe, which writes "N/A" for one it does not know."""
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if np.isfinite(number) else None


def _int(value) -> int | None:
    number = _float(value)
    return int(number) if number is not None else None


def probe(path: str) -> Claim:
    """What the file says it is. Raises RuntimeError when ffprobe is missing or cannot read the file."""
    ffprobe = get_settings().ffprobe
    if not ffprobe:
        raise ToolMissing("ffprobe unavailable")
    proc = subprocess.run([ffprobe, "-v", "quiet", "-print_format", "json", "-show_format", "-show_streams",
                           "-select_streams", "a:0", path], stdin=subprocess.DEVNULL, capture_output=True,
                          check=False, timeout=60, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if proc.returncode != 0:
        raise Unreadable(f"ffprobe exited {proc.returncode}")
    try:
        data = json.loads(proc.stdout or b"{}")
    except ValueError as error:
        raise Unreadable("ffprobe gave no JSON") from error
    streams = data.get("streams") or []
    if not streams:
        raise Unreadable("no audio stream")
    audio, fmt = streams[0], data.get("format") or {}
    codec = (audio.get("codec_name") or "").lower() or None
    lossless = bool(codec) and (codec.startswith("pcm_") or codec in _LOSSLESS)
    kbps = None
    if not lossless:
        # Ogg (Opus, Vorbis) gives no stream bit rate: the container's is the audio's when the file holds nothing else.
        rate = _int(audio.get("bit_rate")) or (_int(fmt.get("bit_rate")) if _int(fmt.get("nb_streams")) == 1 else None)
        kbps = round(rate / 1000) if rate and rate > 0 else None
    bits = None
    if lossless:
        bits = _int(audio.get("bits_per_raw_sample")) or _int(audio.get("bits_per_sample")) or None
    duration = _float(audio.get("duration")) or _float(fmt.get("duration"))
    return Claim(codec=codec, lossless=lossless, kbps=kbps, sample_rate=_int(audio.get("sample_rate")), bits=bits,
                 channels=_int(audio.get("channels")), duration=duration)


def decode_args(path: str, channels: int = 2) -> list[str]:
    # The native sample rate (never resampled: a resampler has its own low-pass), the file's own channel count
    # (never mixed: an upmix lowers the peaks, a downmix moves them), raw floats.
    return ["-nostdin", "-hide_banner", "-nostats", "-v", "error", "-i", path, "-map", "0:a:0",
            "-vn", "-sn", "-dn", "-ac", str(channels), "-f", "f32le", "-acodec", "pcm_f32le", "-"]


class _Runs:
    """Counts runs of at least CLIP_RUN samples at full scale per channel, across block boundaries."""

    def __init__(self, channels: int = 2) -> None:
        self.carry = np.zeros(channels, dtype=np.int64)    # length of the run still open at the last block's end
        self.events = 0

    def feed(self, block: np.ndarray) -> None:
        hot = np.abs(block) >= CLIP_LEVEL               # (n, channels)
        for ch in range(hot.shape[1]):
            mask = hot[:, ch]
            if not mask.any():
                if self.carry[ch] >= CLIP_RUN:
                    self.events += 1
                self.carry[ch] = 0
                continue
            edges = np.diff(np.concatenate(([0], mask.view(np.int8), [0])))
            starts, ends = np.flatnonzero(edges == 1), np.flatnonzero(edges == -1)
            lengths = ends - starts
            if starts[0] == 0:
                lengths[0] += self.carry[ch]
            elif self.carry[ch] >= CLIP_RUN:
                self.events += 1                         # the open run ended right at the block's start
            open_end = ends[-1] == len(mask)
            closed = lengths[:-1] if open_end else lengths
            self.events += int(np.count_nonzero(closed >= CLIP_RUN))
            self.carry[ch] = lengths[-1] if open_end else 0

    def close(self) -> int:
        self.events += int(np.count_nonzero(self.carry >= CLIP_RUN))
        self.carry[:] = 0
        return self.events


def _spectrum(frames: list[np.ndarray], power: list[np.ndarray]) -> np.ndarray | None:
    """Per band, the mean power (dB) over the loud frames; None when no frame is loud enough. `power` is each
    frame's mean square per channel (1.0 is a full-scale square wave, 0 dBFS)."""
    if not frames:
        return None
    bands, totals = np.concatenate(frames), np.concatenate(power)
    totals_db = 10 * np.log10(totals + 1e-30)
    loud = totals_db >= max(SILENT_FRAME_DB, float(np.percentile(totals_db, 95)) - LOUD_WITHIN_DB)
    if not loud.any():
        return None
    return 10 * np.log10(bands[loud].mean(axis=0) + 1e-30)


def cutoff(spectrum: np.ndarray, sample_rate: int) -> tuple[int | None, float | None]:
    """(the wall's frequency in Hz, its depth in dB), or (None, None) when the spectrum has no wall.

    A wall is where the band level falls by at least WALL_DB from the WALL_SPAN bands below it to the WALL_SPAN
    bands after a WALL_GAP-band transition, and nothing above it comes back within WALL_DB / 2 of the level below
    (so a dip between two loud regions is never a wall). The highest such place is the wall. A master that rolls
    off slowly has none, and neither has a full-band file: both read as "no wall"."""
    band_hz = sample_rate / FRAME * BAND_BINS
    count = len(spectrum)
    first = int(WALL_FROM_HZ / band_hz)
    last = count - WALL_GAP - WALL_SPAN
    best = None
    for index in range(last, first, -1):
        below = float(np.median(spectrum[index - WALL_SPAN:index]))
        after = spectrum[index + WALL_GAP:index + WALL_GAP + WALL_SPAN]
        drop = below - float(np.median(after))
        if drop < WALL_DB:
            continue
        if float(np.percentile(spectrum[index + WALL_GAP:], 90)) > below - WALL_DB / 2:
            continue
        # The scan stops on the first such place from the top, which lies on the wall's lower slope: the wall
        # itself is the last band still within EDGE_DB of the music about 1 kHz further down.
        # (At a very high sample rate the bands are wide and "1 kHz down" can fall under the first band: then the
        # music just below the wall stands in for it, and a negative index never wraps to the top.)
        reach = index - 12
        music = float(np.median(spectrum[max(0, reach - WALL_SPAN):reach])) if reach > 0 else below
        edge = index
        while edge + 1 < count and spectrum[edge + 1] >= music - EDGE_DB:
            edge += 1
        while edge > first and spectrum[edge] < music - EDGE_DB:
            edge -= 1
        depth = music - float(np.median(after))
        best = (int(round((edge + 1) * band_hz)), round(depth, 1))
        break
    return best if best is not None else (None, None)


def mean_square_factor(channels: int) -> float:
    """A Hann-windowed frame's one-sided power, summed over its bins and channels, to its mean square per channel
    (Parseval): 1.0 is a full-scale square wave, 0 dBFS."""
    window = np.hanning(FRAME).astype(np.float32).astype(np.float64)
    return 2.0 / (FRAME * float(np.sum(window ** 2)) * channels)


def measure_file(path: str, sample_rate: int, channels: int = 2) -> Measurement:
    """Decode the whole file once (read-only) and measure. Raises ToolMissing without ffmpeg, RuntimeError on a
    timeout (nothing is stored: the next run tries again) and Unreadable when ffmpeg gives no audio or ends with an
    error (the analysis phase tells a damaged file from one whose drive went away)."""
    ffmpeg = get_settings().ffmpeg
    if not ffmpeg:
        raise ToolMissing("ffmpeg unavailable")
    window = np.hanning(FRAME).astype(np.float32)[:, None]
    to_mean_square = mean_square_factor(channels)
    width = channels * 4
    block_bytes = FRAME * BLOCK_FRAMES * width
    frames: list[np.ndarray] = []
    power: list[np.ndarray] = []
    kept, seen, step = 0, 0, 1          # frames kept, frames read, and every step-th frame is kept
    runs = _Runs(channels)
    samples = 0
    tail = b""
    # stdin=DEVNULL: never hand ffmpeg an inherited stdin (a pipe with a pending read blocks it on Windows).
    proc = subprocess.Popen([ffmpeg, *decode_args(path, channels)], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    stderr_lines = [0]

    def count_errors() -> None:
        # Read beside stdout (a full stderr pipe would stall ffmpeg), counting lines as they come: only the count is kept.
        for line in proc.stderr:
            if line.strip():
                stderr_lines[0] += 1

    reader = threading.Thread(target=count_errors, daemon=True)
    reader.start()
    timed_out = threading.Event()

    def stop() -> None:                 # a stuck decode is ended; the event says so on every platform
        timed_out.set()
        proc.kill()

    watchdog = threading.Timer(TIMEOUT_S, stop)
    watchdog.start()
    try:
        while True:
            chunk = proc.stdout.read(block_bytes)
            if not chunk:
                break
            data = tail + chunk
            usable = len(data) - len(data) % width
            block = np.frombuffer(data[:usable], dtype="<f4").reshape(-1, channels)
            tail = data[usable:]
            if not np.isfinite(block).all():
                block = np.nan_to_num(block, nan=0.0, posinf=0.0, neginf=0.0)
            samples += len(block)
            runs.feed(block)
            whole = len(block) // FRAME
            if whole:
                spec = np.fft.rfft(block[:whole * FRAME].reshape(whole, FRAME, channels) * window, axis=1)
                bins = (spec.real ** 2 + spec.imag ** 2).sum(axis=2)[:, :FRAME // 2]   # (whole, 2048)
                keep = (seen + np.arange(whole)) % step == 0
                seen += whole
                if keep.any():
                    bins = bins[keep]
                    frames.append(bins.reshape(len(bins), -1, BAND_BINS).mean(axis=2).astype(np.float32))
                    power.append(bins.sum(axis=1) * to_mean_square)
                    kept += len(bins)
                if kept > MAX_FRAMES:   # a long file: keep every other frame of those kept, and from now on
                    frames, power = [np.concatenate(frames)[::2]], [np.concatenate(power)[::2]]
                    kept, step = len(power[0]), step * 2
        proc.wait()
        reader.join(timeout=10)
    finally:
        watchdog.cancel()
        if proc.poll() is None:
            proc.kill()
            proc.wait()
    if timed_out.is_set():
        raise RuntimeError(f"ffmpeg took longer than {TIMEOUT_S} s")               # nothing stored, tried again
    if proc.returncode != 0:
        raise Unreadable(f"ffmpeg exit {proc.returncode} after {samples} samples")  # damaged, or its drive went away
    if samples == 0:
        raise Unreadable("ffmpeg gave no audio")
    spectrum = _spectrum(frames, power)
    edge, cliff = cutoff(spectrum, sample_rate) if spectrum is not None else (None, None)
    seconds = samples / sample_rate
    clips = runs.close()
    per_min = clips / channels / (seconds / 60) if seconds else 0.0     # per channel: the same audio reads the same
    return Measurement(cutoff_hz=edge, cliff_db=cliff, clips_per_min=round(per_min, 2),
                       errors=stderr_lines[0], seconds=round(seconds, 1), music=spectrum is not None)


def measure(path: str) -> dict:
    """Probe and measure one file: a plain dict for the analysis pool (it crosses a process boundary). A read that
    gives no audio or reports decoder errors is made once more, and only the second read counts: one USB hiccup
    never stores a good file as damaged (a really damaged file fails both)."""
    try:
        result = _measure_once(path)
    except Unreadable:
        return _measure_once(path)
    if result["measurement"]["errors"] >= DAMAGED_ERRORS:
        return _measure_once(path)
    return result


def _measure_once(path: str) -> dict:
    claim = probe(path)
    if not claim.sample_rate or claim.sample_rate <= 0:
        raise Unreadable("no sample rate")
    channels = claim.channels if claim.channels and claim.channels > 0 else 2
    found = measure_file(path, claim.sample_rate, channels)
    return {"claim": asdict(claim), "measurement": asdict(found)}


def honest_wall(kbps: int) -> float:
    """The wall an honest lossy encode of `kbps` leaves, in Hz: ENCODER_WALLS, straight between its points."""
    points = sorted(ENCODER_WALLS.items())
    return float(np.interp(kbps, [k for k, _ in points], [hz for _, hz in points]))


def verdict(claim: dict, found: dict) -> str:
    """One code from VERDICTS, the worst that applies: damaged, transcode, clipped, low, else ok; unknown when the
    file gave too little music to read (silence, a few seconds)."""
    if (found.get("errors") or 0) >= DAMAGED_ERRORS:
        return "damaged"
    if (found.get("seconds") or 0) < MIN_SECONDS or found.get("music") is False:
        return "unknown"
    wall = found.get("cutoff_hz")
    kbps = claim.get("kbps")
    # A file sampled at 32 kHz or less carries nothing above half its rate: a wall there is the resampler's.
    nyquist = (claim.get("sample_rate") or 0) / 2 or None
    if wall is not None:
        if claim.get("lossless") and wall < LOSSLESS_WALL_HZ and (nyquist is None or nyquist >= LOSSLESS_WALL_HZ):
            return "transcode"
        if not claim.get("lossless") and kbps and wall < honest_wall(kbps) - TRANSCODE_MARGIN_HZ:
            return "transcode"
    if (found.get("clips_per_min") or 0) >= CLIPPED_PER_MIN:
        return "clipped"
    band = min(x for x in (wall, nyquist, float("inf")) if x is not None)
    if (not claim.get("lossless") and kbps and kbps < LOW_KBPS) or band < LOW_WALL_HZ:
        return "low"
    return "ok"


def store(track, result: dict | None) -> None:
    """Set the track's quality columns from `measure()`'s result; None stores a file that gave no audio (damaged)."""
    track.quality_method, track.quality_measured_at = METHOD, datetime.now(UTC)
    track.quality_audio = None              # the phase binds it again (audio_analysis.detect_quality)
    if result is None:
        track.quality, track.quality_cutoff_hz, track.quality_kbps = "damaged", None, None
        track.quality_clips, track.quality_errors = None, None
        return
    claim, found = result["claim"], result["measurement"]
    track.quality = verdict(claim, found)
    track.quality_cutoff_hz, track.quality_kbps = found["cutoff_hz"], claim["kbps"]
    track.quality_clips, track.quality_errors = found["clips_per_min"], found["errors"]
