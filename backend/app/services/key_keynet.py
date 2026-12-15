"""KeyNet inference with MusicalKeyCNN's folded weights and openkeyscan's log-CQT."""
from __future__ import annotations

import json
import subprocess
from functools import lru_cache
from pathlib import Path
from threading import Lock, Timer

import librosa
import numpy as np

from ..config import get_settings
from . import key_detect

METHOD = "keynet-mtg-f16-v1"
SAMPLE_RATE = 44100
MAX_SECONDS = key_detect.MAX_SECONDS
_BINS = 105
_HOP = 8820
_DECODE_TIMEOUT = 300
_CHUNK_SECONDS = 10
_CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
_WEIGHTS_PATH = Path(__file__).with_name("keynet_weights.npz")
_WEIGHTS_LOCK = Lock()


def _channels(ffprobe: str, path: str) -> int:
    probe = subprocess.run(
        [ffprobe, "-v", "error", "-select_streams", "a:0", "-show_entries",
         "stream=channels", "-of", "json", path],
        stdin=subprocess.DEVNULL, capture_output=True, check=False, timeout=60,
        creationflags=_CREATE_NO_WINDOW,
    )
    if probe.returncode:
        raise RuntimeError(probe.stderr.decode("utf-8", "replace").strip() or "ffprobe failed")
    streams = json.loads(probe.stdout).get("streams", [])
    channels = streams[0].get("channels", 0) if streams else 0
    if channels < 1:
        raise RuntimeError("no audio channels in the first stream")
    return channels


def decode(path: str) -> np.ndarray:
    """Decode the first audio stream to mono float32 at 44.1 kHz."""
    settings = get_settings()
    ffmpeg, ffprobe = settings.ffmpeg, settings.ffprobe
    if not ffmpeg or not ffprobe:
        raise RuntimeError("KeyNet needs ffmpeg and ffprobe")
    channels = _channels(ffprobe, path)
    frame_bytes = channels * 4
    chunk_bytes = _CHUNK_SECONDS * SAMPLE_RATE * frame_bytes
    cmd = [ffmpeg, "-nostdin", "-v", "error", "-i", path, "-map", "0:a:0",
           "-ar", str(SAMPLE_RATE), "-t", str(MAX_SECONDS), "-f", "f32le", "-"]
    chunks = []
    with subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, creationflags=_CREATE_NO_WINDOW) as proc:
        # A blocking pipe read needs a watchdog on both Windows and POSIX.
        timed_out = False

        def kill_on_timeout():
            nonlocal timed_out
            timed_out = True
            proc.kill()

        timer = Timer(_DECODE_TIMEOUT, kill_on_timeout)
        timer.start()
        incomplete_frame = False
        try:
            while data := proc.stdout.read(chunk_bytes):
                if len(data) % frame_bytes:
                    incomplete_frame = True
                    break
                samples = np.frombuffer(data, dtype="<f4")
                if channels == 1:
                    chunks.append(samples)
                else:
                    # Preserve the measured channel mean and its input level.
                    chunks.append(samples.reshape(-1, channels).mean(axis=1))
                del data, samples
            status = proc.wait()
        finally:
            timer.cancel()
            timer.join()
            if proc.poll() is None:
                proc.kill()
    if timed_out:
        raise subprocess.TimeoutExpired(cmd, _DECODE_TIMEOUT)
    if status:
        raise RuntimeError(f"ffmpeg decode failed (exit code {status})")
    if incomplete_frame:
        raise RuntimeError("ffmpeg returned an incomplete audio frame")
    if not chunks:
        raise RuntimeError("decoded audio was empty")
    return np.concatenate(chunks, dtype=np.float32)


@lru_cache(maxsize=1)
def _weights() -> tuple[tuple[np.ndarray, np.ndarray], ...]:
    with np.load(_WEIGHTS_PATH, allow_pickle=False) as archive:
        return tuple((archive[f"w{i}"].astype(np.float32), archive[f"b{i}"].astype(np.float32))
                     for i in range(1, 10))


def _conv_elu(x: np.ndarray, weight: np.ndarray, bias: np.ndarray) -> np.ndarray:
    """Same-padded convolution, bias, and ELU on [channels, bins, frames]."""
    outputs, channels, kernel, _ = weight.shape
    _, height, frames = x.shape
    pad = kernel // 2
    padded = np.pad(x, ((0, 0), (pad, pad), (pad, pad))) if pad else x
    out = np.zeros((outputs, height * frames), dtype=np.float32)
    for dy in range(kernel):
        for dx in range(kernel):
            patch = np.ascontiguousarray(padded[:, dy:dy + height, dx:dx + frames])
            out += weight[:, :, dy, dx] @ patch.reshape(channels, height * frames)
    out += bias[:, None]
    np.expm1(out, out=out, where=out < 0)
    return out.reshape(outputs, height, frames)


def _pool(x: np.ndarray) -> np.ndarray:
    channels, height, frames = x.shape
    rows, cols = height // 2, frames // 2
    return x[:, :rows * 2, :cols * 2].reshape(channels, rows, 2, cols, 2).max(axis=(2, 4))


def _forward(spec: np.ndarray) -> np.ndarray:
    # Concurrent workers can reach the first cache miss together.
    with _WEIGHTS_LOCK:
        layers = _weights()
    x = spec[None].astype(np.float32)
    for layer, (weight, bias) in enumerate(layers, start=1):
        x = _conv_elu(x, weight, bias)
        if layer in (2, 4, 6):
            x = _pool(x)
    return x.mean(axis=(1, 2))


def _spectrogram(audio: np.ndarray) -> np.ndarray:
    if audio.size < SAMPLE_RATE * key_detect.MIN_SECONDS:
        raise RuntimeError("audio too short for KeyNet")
    if max(float(audio.max()), -float(audio.min())) <= 1e-12:
        raise RuntimeError("silent audio")
    cqt = librosa.cqt(audio, sr=SAMPLE_RATE, hop_length=_HOP, n_bins=_BINS, bins_per_octave=24, fmin=65)
    return np.log1p(np.abs(cqt))[:, :-2].astype(np.float32)


def _key_of_spec(spec: np.ndarray) -> str:
    scores = _forward(spec)
    if not np.isfinite(scores).all():
        raise RuntimeError("non-finite KeyNet scores")
    best = int(scores.argmax())
    # Classes 0–11 are Camelot 1A–12A, then 12–23 are 1B–12B.
    major = ((best % 12) * 7 + 11) % 12
    pitch = (major + 9) % 12 if best < 12 else major
    return f"{key_detect.PITCHES[pitch]} {'minor' if best < 12 else 'major'}"


def key_of_audio(audio: np.ndarray) -> str:
    """Estimate the key of a mono float32 clip at SAMPLE_RATE."""
    return _key_of_spec(_spectrogram(audio))


def estimate(path: str) -> str:
    """Release the decoded PCM before running the network."""
    return _key_of_spec(_spectrogram(decode(path)))
