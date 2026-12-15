import hashlib
import json
import subprocess
import sys
import wave
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from app.config import get_settings
from app.services import key_keynet as kn

FORWARD_FIXTURE = Path(__file__).with_name("fixtures") / "keynet_forward.json"
ARCHIVE_SHA256 = "a7f757bbdee5cbe2b9b0abd7a30fe689ea8c1738a8a33121ea8ef8ebc0f98c58"


def test_weights_match_measured_checkpoint():
    assert kn.METHOD == "keynet-mtg-f16-v1"
    assert hashlib.sha256(kn._WEIGHTS_PATH.read_bytes()).hexdigest() == ARCHIVE_SHA256
    shapes = [
        (20, 1, 5, 5), (20, 20, 3, 3), (40, 20, 3, 3), (40, 40, 3, 3),
        (80, 40, 3, 3), (80, 80, 3, 3), (160, 80, 3, 3), (160, 160, 3, 3),
        (24, 160, 1, 1),
    ]
    with np.load(kn._WEIGHTS_PATH, allow_pickle=False) as archive:
        assert len(archive.files) == 19
        assert archive["source"].dtype.kind == "U"
        assert "c3c4d4f9" in archive["source"].item()
        for i, shape in enumerate(shapes, 1):
            weight, bias = archive[f"w{i}"], archive[f"b{i}"]
            assert weight.shape == shape and bias.shape == shape[:1]
            assert weight.dtype == bias.dtype == np.float16
    assert all(weight.dtype == bias.dtype == np.float32 for weight, bias in kn._weights())


def test_forward_matches_independent_fixture():
    recipe = json.loads(FORWARD_FIXTURE.read_text())["spectrogram"]
    spec = np.random.default_rng(recipe["seed"]).random(recipe["shape"], dtype=np.float32)
    np.testing.assert_allclose(kn._forward(spec), recipe["scores"], atol=1e-4, rtol=0)


def test_key_of_synthetic_triad():
    recipe = json.loads(FORWARD_FIXTURE.read_text())["triad"]
    time = np.arange(recipe["seconds"] * kn.SAMPLE_RATE) / kn.SAMPLE_RATE
    audio = sum(np.sin(2 * np.pi * f * time) for f in recipe["frequencies"])
    assert kn.key_of_audio((audio * recipe["amplitude"]).astype(np.float32)) == recipe["key"]


@pytest.mark.parametrize(("seconds", "level", "error"), [(9, 0.1, "too short"), (10, 0.0, "silent")])
def test_rejects_short_or_silent_audio(seconds, level, error):
    with pytest.raises(RuntimeError, match=error):
        kn.key_of_audio(np.full(seconds * kn.SAMPLE_RATE, level, dtype=np.float32))


def test_rejects_nonfinite_scores(monkeypatch):
    monkeypatch.setattr(kn, "_forward", lambda spec: np.full(24, np.nan, dtype=np.float32))
    with pytest.raises(RuntimeError, match="non-finite"):
        kn.key_of_audio(np.full(10 * kn.SAMPLE_RATE, 0.1, dtype=np.float32))


@pytest.fixture
def ffmpeg():
    settings = get_settings()
    if not settings.ffmpeg or not settings.ffprobe:
        pytest.skip("KeyNet decode tests need both ffmpeg and ffprobe")
    return settings.ffmpeg


def _write_wav(path, samples):
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(samples.shape[1])
        wav.setsampwidth(2)
        wav.setframerate(kn.SAMPLE_RATE)
        wav.writeframes(samples.astype("<i2").tobytes())


@pytest.mark.parametrize("frames", [2048, 10 * kn.SAMPLE_RATE + 2048])
def test_decode_stereo_uses_plain_mean_across_chunks(tmp_path, ffmpeg, frames):
    left = (np.arange(frames) % 2048 - 1024) * 2
    samples = np.column_stack((left, -left // 2))
    path = tmp_path / "stereo.wav"
    _write_wav(path, samples)
    decoded = kn.decode(str(path))
    assert decoded.dtype == np.float32
    np.testing.assert_allclose(decoded, samples.mean(axis=1) / 32768, atol=1e-6, rtol=0)


def test_decode_selects_first_audio_stream(tmp_path, ffmpeg):
    first, second, container = (tmp_path / name for name in ("first.wav", "second.wav", "two.mka"))
    _write_wav(first, np.full((8192, 1), 1024))
    _write_wav(second, np.full((8192, 2), -2048))
    subprocess.run(
        [ffmpeg, "-nostdin", "-v", "error", "-i", str(first), "-i", str(second),
         "-map", "0:a", "-map", "1:a", "-c:a", "pcm_s16le", "-disposition:a:0", "0",
         "-disposition:a:1", "default", str(container)],
        stdin=subprocess.DEVNULL, check=True, timeout=30,
    )
    np.testing.assert_array_equal(kn.decode(str(container)), np.full(8192, 1024 / 32768))


def test_decode_timeout_kills_and_reaps_process(monkeypatch):
    popen = subprocess.Popen
    started = []

    def blocked_decode(_cmd, **kwargs):
        proc = popen([sys.executable, "-c", "import time; time.sleep(20)"], **kwargs)
        started.append(proc)
        return proc

    monkeypatch.setattr(kn, "get_settings", lambda: SimpleNamespace(ffmpeg="ffmpeg", ffprobe="ffprobe"))
    monkeypatch.setattr(kn, "_channels", lambda *_: 2)
    monkeypatch.setattr(kn, "_DECODE_TIMEOUT", 0.25)
    monkeypatch.setattr(kn.subprocess, "Popen", blocked_decode)
    with pytest.raises(subprocess.TimeoutExpired):
        kn.decode("unused")
    assert started[0].returncode is not None
