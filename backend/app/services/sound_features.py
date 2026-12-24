"""A track's sound as one compact vector: timbre and groove, for «Παρόμοιος ήχος» (NumPy and librosa only).

Three excerpts of EXCERPT_SECONDS each, at 30%, 50% and 70% of the track (away from the intro and the
outro), decoded read-only at 22,050 Hz mono. From each excerpt, on one STFT (1,024 points, hop 128):

- timbre: MFCC 1-19 (the loudness term c0 left out) mean and spread over the frames, spectral contrast
  (seven bands from 150 Hz) mean and spread, the log centroid, log 85% rolloff, log flatness and log bandwidth mean
  and spread, and the share of the energy in six bands (sub, bass, low mids, mids, high mids, air);
- groove: each of three bands' level in dB (low 30-150 Hz: kick and bass; mid 150-2,000 Hz; high
  5-11 kHz: hats) folded onto one beat in GROOVE_BINS bins, the beat taken from the track's BPM and
  refined inside +-1.5% on the excerpt; each profile is centred and scaled to unit spread (its shape),
  its spread in dB kept beside it (how hard it pumps), and all three are turned so the low band's peak
  (the kick) is bin 0. Without a BPM the groove block is zero and GROOVE_KNOWN is 0.

The excerpts' blocks are averaged. The layout is LAYOUT; the vector is stored as float32 bytes with
METHOD, and a change to anything here needs a new METHOD so the analysis measures every track again.
Similarity (z-scored per dimension over the library, the blocks weighed) lives in sound_similarity.py.
Measured on the owner's library and sets: .omc/research/night-2026-12-09/sounds-like/REPORT.md.
"""
from __future__ import annotations

from typing import Optional, Sequence

import numpy as np

# librosa is imported inside excerpt_features only: sound_similarity (the API process) imports this module for
# its layout, and the API and desktop-core processes never load DSP libraries (tests/test_sound_similarity.py).

METHOD = "sound-v1"
SAMPLE_RATE = 22050
N_FFT = 1024
HOP = 128
FPS = SAMPLE_RATE / HOP
EXCERPT_SECONDS = 30.0
EXCERPT_AT = (0.3, 0.5, 0.7)
MIN_SECONDS = 8.0            # an excerpt shorter than this is left out
N_MELS = 64
N_MFCC = 20                  # c0 dropped: 19 kept
GROOVE_BINS = 24             # sixteenths every 6 bins, triplets every 8
GROOVE_SEARCH = 0.015        # the BPM is refined inside +-1.5%
GROOVE_STEPS = 61
BALANCE_EDGES = (20.0, 60.0, 150.0, 500.0, 2000.0, 6000.0, 11025.0)
GROOVE_BANDS = ((30.0, 150.0), (150.0, 2000.0), (5000.0, 11000.0))

# (block, dims) in vector order
LAYOUT: tuple[tuple[str, int], ...] = (
    ("mfcc", 2 * (N_MFCC - 1)),
    ("contrast", 14),
    ("shape", 8),
    ("balance", len(BALANCE_EDGES) - 1),
    ("groove", 3 * GROOVE_BINS),
    ("depth", 3),
    ("groove_known", 1),
)
DIM = sum(n for _, n in LAYOUT)
EPS = 1e-10


def block_slices() -> dict[str, slice]:
    out, at = {}, 0
    for name, n in LAYOUT:
        out[name] = slice(at, at + n)
        at += n
    return out


def excerpt_starts(duration: Optional[float]) -> list[tuple[float, float]]:
    """(start, seconds) of each excerpt. A track of unknown length is read from 60 s on, once."""
    if not duration or duration <= 0:
        return [(60.0, EXCERPT_SECONDS)]
    if duration <= EXCERPT_SECONDS * 1.5:
        return [(0.0, duration)]
    out = []
    for at in EXCERPT_AT:
        start = max(0.0, min(duration - EXCERPT_SECONDS, duration * at - EXCERPT_SECONDS / 2))
        out.append((round(start, 3), EXCERPT_SECONDS))
    return out


def groove_bpm(bpm: Optional[float]) -> Optional[float]:
    """The BPM the groove is folded with, or None when there is none to fold with."""
    return float(bpm) if bpm and 40 <= bpm <= 300 else None


def groove_stale(stored: Optional[float], now: Optional[float]) -> bool:
    """Whether a vector whose groove was folded with `stored` no longer fits a track whose BPM is now `now`: a BPM
    gained or lost, or one that moved beyond the refinement's reach (a ×½ / ×2 octave fix, a typed BPM)."""
    a, b = groove_bpm(stored), groove_bpm(now)
    if a is None or b is None:
        return (a is None) != (b is None)
    return abs(b / a - 1.0) > GROOVE_SEARCH


def _band(freqs: np.ndarray, lo: float, hi: float) -> np.ndarray:
    return (freqs >= lo) & (freqs < hi)


def _fold(env: np.ndarray, period: float) -> np.ndarray:
    phase = (np.arange(env.size) / period) % 1.0
    bins = np.minimum((phase * GROOVE_BINS).astype(np.int64), GROOVE_BINS - 1)
    sums = np.bincount(bins, weights=env, minlength=GROOVE_BINS)
    counts = np.bincount(bins, minlength=GROOVE_BINS)
    return sums / np.maximum(counts, 1)


def _groove(envs: np.ndarray, bpm: float) -> tuple[np.ndarray, np.ndarray]:
    """(3 x GROOVE_BINS shapes, 3 depths in dB) of three band envelopes (dB, one row per band)."""
    base = FPS * 60.0 / bpm
    best, best_var = base, -1.0
    for factor in np.linspace(1 - GROOVE_SEARCH, 1 + GROOVE_SEARCH, GROOVE_STEPS):
        var = float(np.var(_fold(envs[0], base * factor)))
        if var > best_var:
            best, best_var = base * factor, var
    profiles = np.stack([_fold(row, best) for row in envs])
    shift = int(np.argmax(profiles[0]))
    profiles = np.roll(profiles, -shift, axis=1)
    centred = profiles - profiles.mean(axis=1, keepdims=True)
    depth = centred.std(axis=1)
    return centred / np.maximum(depth[:, None], 1e-6), depth


def excerpt_features(audio: np.ndarray, bpm: Optional[float]) -> np.ndarray:
    """One excerpt's vector (DIM floats) of mono audio at SAMPLE_RATE."""
    import librosa

    audio = np.asarray(audio, dtype=np.float32)
    if not np.all(np.isfinite(audio)):  # refused here, before librosa's own error (a ValueError only since 1.1.0)
        raise ValueError("non-finite samples")
    spec = np.abs(librosa.stft(audio, n_fft=N_FFT, hop_length=HOP, center=True)) ** 2
    freqs = librosa.fft_frequencies(sr=SAMPLE_RATE, n_fft=N_FFT)
    total = spec.sum(axis=0)
    loud = total > total.max() * 1e-4 if total.size else total.astype(bool)  # leave silent frames out
    if loud.sum() < 8:
        raise ValueError("silent excerpt")
    power = spec[:, loud]

    mel = librosa.feature.melspectrogram(S=power, sr=SAMPLE_RATE, n_mels=N_MELS)
    mfcc = librosa.feature.mfcc(S=librosa.power_to_db(mel + EPS), n_mfcc=N_MFCC)[1:]
    mag = np.sqrt(power)
    contrast = librosa.feature.spectral_contrast(S=mag, sr=SAMPLE_RATE, n_fft=N_FFT, fmin=150.0, n_bands=6)
    centroid = librosa.feature.spectral_centroid(S=mag, sr=SAMPLE_RATE, n_fft=N_FFT)[0]
    rolloff = librosa.feature.spectral_rolloff(S=mag, sr=SAMPLE_RATE, n_fft=N_FFT, roll_percent=0.85)[0]
    flatness = librosa.feature.spectral_flatness(S=mag)[0]
    bandwidth = librosa.feature.spectral_bandwidth(S=mag, sr=SAMPLE_RATE, n_fft=N_FFT)[0]
    shape = np.stack([np.log(centroid + 1), np.log(rolloff + 1), np.log(flatness + EPS), np.log(bandwidth + 1)])

    energy = power.sum(axis=1)
    bands = np.array([energy[_band(freqs, lo, hi)].sum() for lo, hi in zip(BALANCE_EDGES, BALANCE_EDGES[1:])])
    balance = np.log((bands + EPS) / (bands.sum() + EPS))

    if groove_bpm(bpm) is not None:
        envs = np.stack([10 * np.log10(spec[_band(freqs, lo, hi)].sum(axis=0) + EPS) for lo, hi in GROOVE_BANDS])
        shapes, depth = _groove(envs, float(bpm))
        known = 1.0
    else:
        shapes, depth, known = np.zeros((3, GROOVE_BINS)), np.zeros(3), 0.0

    vec = np.concatenate([
        mfcc.mean(axis=1), mfcc.std(axis=1),
        contrast.mean(axis=1), contrast.std(axis=1),
        shape.mean(axis=1), shape.std(axis=1),
        balance,
        shapes.ravel(), depth, [known],
    ])
    assert vec.size == DIM
    return vec


def track_vector(excerpts: Sequence[np.ndarray], bpm: Optional[float]) -> np.ndarray:
    """The track's vector (float32, DIM) from its decoded excerpts; ValueError when none is usable."""
    rows = []
    for audio in excerpts:
        if audio.size < MIN_SECONDS * SAMPLE_RATE:
            continue
        try:
            rows.append(excerpt_features(audio, bpm))
        except ValueError:
            continue
    if not rows:
        raise ValueError("no usable excerpt")
    vec = np.mean(rows, axis=0)
    if not np.all(np.isfinite(vec)):
        raise ValueError("non-finite features")
    return vec.astype(np.float32)


def to_bytes(vec: np.ndarray) -> bytes:
    return np.asarray(vec, dtype="<f4").tobytes()


def from_bytes(blob: bytes) -> Optional[np.ndarray]:
    """The stored vector, or None when its length is not this layout's or it holds a NaN or an infinity (one such
    row would turn every distance of the library into NaN)."""
    if not blob or len(blob) != DIM * 4:
        return None
    vec = np.frombuffer(blob, dtype="<f4").astype(np.float32)
    return vec if np.all(np.isfinite(vec)) else None
