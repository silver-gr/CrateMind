"""Isolated Apple Silicon process. Installs and weight preparation are separate from inference."""

from __future__ import annotations

import argparse
import gc
import hashlib
import json
import os
import resource
import subprocess
import sys
import time
from dataclasses import asdict
from importlib.metadata import version
from pathlib import Path

MODEL = "harmonix-fold0"
SEED = 42


def identity(model):
    cache = Path.home() / ".cache"
    files = [
        cache / "demucs-mlx" / f"htdemucs{suffix}" for suffix in (".safetensors", "_config.json")
    ]
    folds = [f"harmonix-fold{i}" for i in range(8)] if model == "harmonix-all" else [model]
    files += [
        cache / "all-in-one-mlx/weights" / f"{fold}_mlx.{ext}"
        for fold in folds
        for ext in ("yaml", "npz")
    ]
    digests = {}
    for path in files:
        with path.open("rb") as stream:
            digests[path.name] = hashlib.file_digest(stream, "sha256").hexdigest()
    packages = (
        "all-in-one-mlx",
        "demucs-mlx",
        "mlx",
        "mlx-metal",
        "mlx-audio-io",
        "natten-mlx",
        "numpy",
        "scipy",
        "librosa",
        "numba",
    )
    return {
        "provider": "all-in-one-mlx",
        "model": model,
        "weights": digests,
        "seed": SEED,
        "packages": {name: version(name) for name in packages},
        "python": sys.version.split()[0],
        "worker_sha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
    }


def load(model):
    import allin1_mlx
    import mlx.core as mx

    allin1_mlx.configure(force=True)
    from allin1_mlx.models import load_pretrained_model_mlx
    from demucs_mlx.api import Separator

    mx.set_memory_limit(640 * 1024**2)
    mx.set_cache_limit(16 * 1024**2)
    separator = Separator(model="htdemucs", seed=SEED, batch_size=1, progress=False)
    network = load_pretrained_model_mlx(model_name=model, ensemble_parallel=False)
    # 1.0.14's inference helper calls forward(return_embeddings=...). The individual
    # fold lacks that keyword. A one-member ensemble exposes it with identical logits.
    if model == MODEL:
        from allin1_mlx.models.ensemble_mlx import EnsembleMLX

        network = EnsembleMLX([network], parallel=False)
        network.eval()
    mx.eval(network.parameters())
    return separator, network


def _blocks(samples: int, stride: int, hop: int):
    """Align the separator overlap grid with the spectrogram clock, keeping each frame once."""
    if stride % hop:
        raise ValueError("unmatched separator and spectrogram clocks")
    width = 4 * stride
    for start in range(0, samples, width):
        end = min(start + width, samples)
        left = max(0, start - 2 * stride)
        right = min(samples, end + 2 * stride)
        yield (
            slice(left, right),
            slice((start - left) // hop, (end - left + hop - 1) // hop),
        )


def _cooldown(path, frame):
    """Pause between blocks. Let the supervisor distinguish a pause from an active stall."""
    started = time.monotonic()
    paused = path.parent / "paused"
    (path.parent / "position").write_text(str(frame))
    while (
        int(
            subprocess.check_output(
                ["sysctl", "-n", "kern.memorystatus_vm_pressure_level"], timeout=5
            )
        )
        != 1
    ):
        paused.touch()
        time.sleep(1)
    if not paused.exists():
        return 0.0
    paused.unlink()
    return time.monotonic() - started


def _spectrum(path, separator):
    import mlx.core as mx
    import mlx_audio_io
    from allin1_mlx.spectrogram import spectrogram_from_stems

    audio, rate = mlx_audio_io.load(str(path), sr=separator.samplerate, dtype="float32")
    hop = rate // 100
    window = int(rate * separator.model.models[0].segment)
    stride = int((1 - separator.overlap) * window)
    # Repeat the same seeded shift on each aligned block. Two strides of preceding
    # context and two following keep the overlap and FFT padding outside the crop.
    parts = []
    paused_s = 0.0
    for span, keep in _blocks(len(audio), stride, hop):
        paused_s += _cooldown(path, span.start // hop + keep.start)
        mix, stems = separator.separate_tensor(audio[span].T, return_mx=True)
        del mix
        block = spectrogram_from_stems(stems, sample_rate=rate, backend="mlx", return_mx=True)
        crop = mx.contiguous(block[:, keep, :])
        mx.eval(crop)
        parts.append(crop)
        del block, stems
        mx.clear_cache()
    spec = mx.concatenate(parts, axis=1)
    mx.eval(spec)
    return spec, len(audio) / rate, paused_s


def analyze(path, separator, network):
    from allin1_mlx.helpers import run_inference_mlx_spec

    spec, decoded_s, paused_s = _spectrum(path, separator)
    paused_s += _cooldown(path, spec.shape[1])
    result = run_inference_mlx_spec(
        path,
        spec,
        network,
        include_activations=False,
        include_embeddings=False,
        compile_forward=False,
    )
    # Keep the original segment intervals and labels. Do not retain source names or stems.
    return paused_s, {
        "decoded_s": decoded_s,
        "bpm": int(result.bpm) if result.bpm is not None else None,
        "segments": [asdict(segment) for segment in result.segments],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", choices=(MODEL, "harmonix-all"), default=MODEL)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--prepare", action="store_true", help="Download and verify model files only")
    mode.add_argument("--identity", action="store_true")
    args = parser.parse_args()
    if args.prepare:
        load(args.model)
        print(json.dumps(identity(args.model)))
        return
    if args.identity:
        print(json.dumps(identity(args.model)))
        return

    os.nice(10)

    # A missing checkpoint is a setup failure. Never download during a music run.
    def offline(event, args):
        if event == "socket.connect":
            raise PermissionError("offline worker")

    sys.addaudithook(offline)
    engine = None
    for line in sys.stdin:
        path = Path(json.loads(line))
        started = time.monotonic()
        try:
            import mlx.core as mx

            mx.reset_peak_memory()
            if engine is None:
                engine = load(args.model)
            ready = time.monotonic()
            paused_s, raw = analyze(path, *engine)
            mx.synchronize()
            metrics = {
                "load_s": ready - started,
                "inference_s": time.monotonic() - ready - paused_s,
                "paused_s": paused_s,
                "mlx_peak_bytes": mx.get_peak_memory(),
                "peak_rss_bytes": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
            }
            payload = json.dumps({"raw": raw, "metrics": metrics}, allow_nan=False)
            gc.collect()
            mx.clear_cache()
        except Exception as exc:  # noqa: BLE001 - preserve failure class without private paths
            payload = json.dumps({"error": type(exc).__name__})
        temp = path.parent / "result.part"
        temp.write_text(payload)
        temp.replace(path.parent / "result.json")
        if engine is None:
            break


if __name__ == "__main__":
    main()
